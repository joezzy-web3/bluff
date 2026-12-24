import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import hre from 'hardhat';
import { parseEventLogs } from 'viem';

import { createFixture, DAY, DURESS, HOUR, REAL } from './helpers/fixture.js';

// BluffFactory: one small call makes a vault, owned by the caller, checked against a fixed registry.
const HOLDS = [48n * HOUR, 6n * HOUR, 7n * DAY] as const;
const ZERO = '0x0000000000000000000000000000000000000000';
const SIZE_LIMIT = 24_576; // EIP-170

void describe('BluffFactory', async function () {
  const f = await createFixture();
  const { fhevm, viem, publicClient, owner, guardian, guardian2, guardian3, guardians, bob, rescue, mallory, contact } =
    f;
  const { request, latchAsGuardian, setNote } = f;
  const g = guardians.map((x) => x.account.address);
  const lower = (a: string) => a.toLowerCase();

  /** Calls create as `from` and returns the new vault's address from the VaultCreated event. */
  async function create(
    factory: { address: `0x${string}`; write: { create: (...a: never[]) => Promise<`0x${string}`> } },
    token: `0x${string}`,
    from = owner,
    people: { guardians?: `0x${string}`[]; recovery?: `0x${string}`; contacts?: `0x${string}`[] } = {},
    holds: readonly [bigint, bigint, bigint] = HOLDS,
  ) {
    const hash = await factory.write.create(
      [
        token,
        people.guardians ?? g,
        people.recovery ?? rescue.account.address,
        ...holds,
        people.contacts ?? [contact.account.address],
      ] as never,
      { account: from.account } as never,
    );
    const receipt = await publicClient.waitForTransactionReceipt({ hash });
    const abi = (await viem.getContractAt('BluffFactory', factory.address)).abi;
    const [log] = parseEventLogs({ abi, logs: receipt.logs, eventName: 'VaultCreated' });
    return { vault: log.args.vault, owner: log.args.owner, receipt };
  }

  async function setUp(vault: Awaited<ReturnType<typeof viem.getContractAt<'BluffVault'>>>) {
    const who = { contractAddress: vault.address, userAddress: owner.account.address };
    const v = await fhevm.helpers.encryptUint256({ value: REAL, ...who });
    const x = await fhevm.helpers.encryptUint64({ value: 1_000_000n, ...who });
    const p = await fhevm.helpers.encryptUint64({ value: 10_000_000n, ...who });
    await vault.write.setup([
      v.externalEuint256,
      v.inputProof,
      x.externalEuint64,
      x.inputProof,
      p.externalEuint64,
      p.inputProof,
    ]);
  }

  // Coverage adds tracking code to every contract, so sizes mean nothing there.
  void it('fits under the contract size limit', { skip: hre.globalOptions.coverage }, function () {
    const art = JSON.parse(readFileSync('artifacts/contracts/BluffFactory.sol/BluffFactory.json', 'utf8')) as {
      deployedBytecode: string;
    };
    const size = (art.deployedBytecode.length - 2) / 2;
    console.log(`      factory runtime: ${String(size)} of ${String(SIZE_LIMIT)} bytes`);
    assert.ok(size < SIZE_LIMIT, `factory is ${String(size)} bytes`);
  });

  void it('makes a vault owned by the caller, with every role and hold as given', async function () {
    const token = await viem.deployContract('MockConfidentialToken');
    const factory = await viem.deployContract('BluffFactory', [ZERO]);
    const made = await create(factory, token.address);
    assert.equal(lower(made.owner), lower(owner.account.address));

    const vault = await viem.getContractAt('BluffVault', made.vault);
    assert.equal(lower(await vault.read.owner()), lower(owner.account.address));
    assert.equal(lower(await vault.read.token()), lower(token.address));
    assert.equal(lower(await vault.read.recovery()), lower(rescue.account.address));
    assert.equal(await vault.read.registry(), ZERO);
    for (const [i, x] of [guardian, guardian2, guardian3].entries()) {
      assert.equal(await vault.read.isGuardian([x.account.address]), true, `guardian ${String(i + 1)}`);
    }
    assert.equal(await vault.read.holdNew(), HOLDS[0]);
    assert.equal(await vault.read.holdSeasoned(), HOLDS[1]);
    assert.equal(await vault.read.seasoning(), HOLDS[2]);
  });

  void it('makes the caller the owner whoever calls, so nobody can make a vault in your name', async function () {
    const token = await viem.deployContract('MockConfidentialToken');
    const factory = await viem.deployContract('BluffFactory', [ZERO]);
    const made = await create(factory, token.address, bob);
    const vault = await viem.getContractAt('BluffVault', made.vault);
    assert.equal(lower(await vault.read.owner()), lower(bob.account.address));
    assert.notEqual(lower(await vault.read.owner()), lower(owner.account.address));
  });

  void it("keeps the vault's own checks: distinct roles and hold ranges", async function () {
    const token = await viem.deployContract('MockConfidentialToken');
    const factory = await viem.deployContract('BluffFactory', [ZERO]);
    const dupe = [g[0], g[0], g[2]];
    await assert.rejects(create(factory, token.address, owner, { guardians: dupe }), /BadConfig/);
    const ownerAsGuardian = [owner.account.address, g[1], g[2]];
    await assert.rejects(create(factory, token.address, owner, { guardians: ownerAsGuardian }), /BadConfig/);
    await assert.rejects(create(factory, token.address, owner, { contacts: [g[0]] }), /BadConfig/);
    await assert.rejects(create(factory, token.address, owner, {}, [1n, 1n, 1n]));
  });

  void it('checks the token against the registry fixed at deploy', async function () {
    const token = await viem.deployContract('MockConfidentialToken');
    const registry = await viem.deployContract('MockWrapperRegistry');
    const factory = await viem.deployContract('BluffFactory', [registry.address]);
    assert.equal(lower(await factory.read.registry()), lower(registry.address));
    await assert.rejects(create(factory, token.address), /UnregisteredToken/); // not listed
    await registry.write.setValid([token.address, true]);
    const made = await create(factory, token.address);
    const vault = await viem.getContractAt('BluffVault', made.vault);
    assert.equal(lower(await vault.read.registry()), lower(registry.address));
    await registry.write.setValid([token.address, false]); // revoked
    await assert.rejects(create(factory, token.address), /UnregisteredToken/);
  });

  void it('makes a vault that works end to end: real PIN sends quietly, fake PIN raises the alarm', async function () {
    const token = await viem.deployContract('MockConfidentialToken');
    const factory = await viem.deployContract('BluffFactory', [ZERO]);
    const made = await create(factory, token.address);
    const vault = await viem.getContractAt('BluffVault', made.vault);
    await setUp(vault);
    await setNote(vault, 'Call the police.');
    await token.write.mint([vault.address, 1000n]);

    await request(vault, bob.account.address, 5n, REAL);
    assert.equal(await latchAsGuardian(vault as never), false);
    await vault.write.proposeAction([0], { account: guardian.account }); // cancel, so a new request fits
    await vault.write.approve([(await vault.read.proposalCount()) - 1n], { account: guardian2.account });

    await request(vault, mallory.account.address, 5n, DURESS);
    assert.equal(await latchAsGuardian(vault as never), true);
  });
});
