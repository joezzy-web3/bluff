import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseEventLogs } from 'viem';

import { createFixture, DURESS, POCKET, REAL } from './helpers/fixture.js';

// v0.7: reading the balance takes a credential, and the contract decides what to show for it.
const GUESS = 555555555555555555555555555555n;
const JUNK_BOUND = 2n ** 28n;

void describe('Pocket balance', async function () {
  const f = await createFixture();
  const { fhevm, viem, owner, guardian, mallory, contact, contact2, bob, publicClient } = f;
  const { deployFunded, makeVault, request, latchAsGuardian } = f;
  type Vault = Awaited<ReturnType<typeof deployFunded>>['vault'];
  const reader = contact2.account.address; // stands in for the open tab's throwaway key: no role on the vault

  async function peek(vault: Vault, secret: bigint) {
    const who = { contractAddress: vault.address, userAddress: owner.account.address };
    const s = await fhevm.helpers.encryptUint256({ value: secret, ...who });
    const hash = await vault.write.peek([s.externalEuint256, s.inputProof, reader]);
    const receipt = await publicClient.waitForTransactionReceipt({ hash });
    const [log] = parseEventLogs({ abi: vault.abi, logs: receipt.logs, eventName: 'Peeked' });
    return { receipt, handle: log.args.shown, input: s };
  }
  const read = (vault: Vault, handle: `0x${string}`, user: `0x${string}`) =>
    fhevm.helpers.decryptUint64({ euint64: handle, contractAddress: vault.address, userAddress: user });
  const shown = async (vault: Vault, secret: bigint) => read(vault, (await peek(vault, secret)).handle, reader);

  void it('real PIN shows the balance, fake PIN shows the pocket, every time', async function () {
    const { vault } = await deployFunded(5_000_000_000n);
    for (let i = 0; i < 2; i++) {
      assert.equal(await shown(vault, REAL), 5_000_000_000n);
      assert.equal(await shown(vault, DURESS), POCKET);
    }
  });

  void it('any other PIN shows a new random amount each time', async function () {
    const { vault } = await deployFunded(5_000_000_000n);
    const seen = new Set<bigint>();
    for (let i = 0; i < 5; i++) {
      const amount = await shown(vault, GUESS);
      assert.ok(amount < JUNK_BOUND);
      seen.add(amount);
    }
    assert.ok(seen.size >= 4, 'random amounts repeat');
    assert.ok(!seen.has(POCKET) && !seen.has(5_000_000_000n));
  });

  void it('looks the same on-chain for all three, and never raises the alarm', async function () {
    const { vault } = await deployFunded(5_000_000_000n);
    const shape = async (secret: bigint) => {
      const { receipt } = await peek(vault, secret);
      return receipt.logs.map(
        (l) => `${l.address}:${l.topics[0] ?? ''}:${String(l.topics.length)}:${String(l.data.length)}`,
      );
    };
    const real = await shape(REAL);
    assert.deepEqual(await shape(DURESS), real);
    assert.deepEqual(await shape(GUESS), real);
    await request(vault, bob.account.address, 1n, REAL); // the alarm is readable after a send
    assert.equal(await latchAsGuardian(vault), false);
  });

  void it('only the throwaway reader can open the answer: not the owner, guardians, contacts or strangers', async function () {
    const { vault, token } = await deployFunded(5_000_000_000n);
    const { handle } = await peek(vault, REAL);
    for (const who of [owner, guardian, contact, mallory]) {
      await assert.rejects(read(vault, handle, who.account.address));
    }
    // The owner's key holds no right to the token balance itself either.
    const balance = await token.read.confidentialBalanceOf([vault.address]);
    await assert.rejects(
      fhevm.helpers.decryptUint64({
        euint64: balance,
        contractAddress: token.address,
        userAddress: owner.account.address,
      }),
    );
  });

  void it("an old real-PIN ciphertext copied from the chain can't be used to look", async function () {
    const { vault } = await deployFunded(5_000_000_000n);
    const { input } = await peek(vault, REAL);
    const again = [input.externalEuint256, input.inputProof, reader] as const;
    await assert.rejects(vault.write.peek(again), /ReplayedInput/);

    const who = { contractAddress: vault.address, userAddress: owner.account.address };
    const s = await fhevm.helpers.encryptUint256({ value: REAL, ...who });
    const a = await fhevm.helpers.encryptUint64({ value: 1n, ...who });
    const l = await fhevm.helpers.encryptUint64({ value: 0n, ...who });
    await vault.write.request([
      bob.account.address,
      a.externalEuint64,
      a.inputProof,
      s.externalEuint256,
      s.inputProof,
      l.externalEuint64,
      l.inputProof,
    ]);
    await assert.rejects(vault.write.peek([s.externalEuint256, s.inputProof, reader]), /ReplayedInput/); // from a send
    await assert.rejects(vault.write.peek([s.externalEuint256, '0x', reader])); // nor without its proof
  });

  void it('only the owner can look, and an empty vault shows zero for the real PIN', async function () {
    const token = await viem.deployContract('MockConfidentialToken');
    const { vault } = await makeVault(token.address);
    assert.equal(await shown(vault, REAL), 0n);
    assert.equal(await shown(vault, DURESS), POCKET);
    const as = { contractAddress: vault.address, userAddress: mallory.account.address };
    const s = await fhevm.helpers.encryptUint256({ value: REAL, ...as });
    const args = [s.externalEuint256, s.inputProof, reader] as const;
    await assert.rejects(vault.write.peek(args, { account: mallory.account }), /NotOwner/);
  });

  void it('reports what a look costs', async function () {
    const { vault } = await deployFunded(5_000_000_000n);
    const { receipt } = await peek(vault, REAL);
    const hcu = await fhevm.computeTransactionHCU(receipt.transactionHash);
    console.log(`      peek: ${String(receipt.gasUsed)} gas, ${String(hcu.globalHCU)} HCU`);
    assert.ok(hcu.globalHCU < 20_000_000);
  });
});
