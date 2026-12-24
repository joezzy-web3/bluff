import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import hre from 'hardhat';
import { keccak256, toHex } from 'viem';

import { createFixture, DAY, DURESS, HOUR, REAL } from './helpers/fixture.js';

// BluffFactory: one small call makes a vault, owned by the caller, checked against a fixed registry.
const HOLDS = [48n * HOUR, 6n * HOUR, 7n * DAY] as const;
const ZERO = '0x0000000000000000000000000000000000000000';
const SIZE_LIMIT = 24_576; // EIP-170

void describe('BluffFactory', async function () {
  const f = await createFixture();
  const { fhevm, viem, owner, guardian, guardian2, guardian3, guardians, bob, rescue, mallory } = f;
  const { factory, makeVault, sealed, config, request, latchAsGuardian } = f;
  const g = guardians.map((x) => x.account.address);
  const lower = (a: string) => a.toLowerCase();

  // Coverage adds tracking code to every contract, so sizes mean nothing there.
  void it('fits under the contract size limit', { skip: hre.globalOptions.coverage }, function () {
    for (const name of ['BluffFactory', 'BluffVault']) {
      const art = JSON.parse(readFileSync(`artifacts/contracts/${name}.sol/${name}.json`, 'utf8')) as {
        deployedBytecode: string;
      };
      const size = (art.deployedBytecode.length - 2) / 2;
      console.log(`      ${name}: ${String(size)} of ${String(SIZE_LIMIT)} bytes`);
      assert.ok(size < SIZE_LIMIT, `${name} is ${String(size)} bytes`);
    }
  });

  void it('makes a vault owned by the caller, with every role and hold as given', async function () {
    const token = await viem.deployContract('MockConfidentialToken');
    const made = await makeVault(token.address);

    const { vault } = made;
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
    const made = await makeVault(token.address, { from: bob });
    const { vault } = made;
    assert.equal(lower(await vault.read.owner()), lower(bob.account.address));
    assert.notEqual(lower(await vault.read.owner()), lower(owner.account.address));
  });

  void it("keeps the vault's own checks: distinct roles and hold ranges", async function () {
    const token = await viem.deployContract('MockConfidentialToken');
    const dupe = [g[0], g[0], g[2]];
    await assert.rejects(makeVault(token.address, { guardians: dupe }), /BadConfig/);
    const ownerAsGuardian = [owner.account.address, g[1], g[2]];
    await assert.rejects(makeVault(token.address, { guardians: ownerAsGuardian }), /BadConfig/);
    await assert.rejects(makeVault(token.address, { contacts: [g[0]] }), /BadConfig/);
    await assert.rejects(makeVault(token.address, { holds: [1n, 1n, 1n] }));
  });

  void it('checks the token against the registry fixed at deploy', async function () {
    const token = await viem.deployContract('MockConfidentialToken');
    const registry = await viem.deployContract('MockWrapperRegistry');
    const via = await viem.deployContract('BluffFactory', [registry.address]);
    assert.equal(lower(await via.read.registry()), lower(registry.address));
    await assert.rejects(makeVault(token.address, { via }), /UnregisteredToken/); // not listed
    await registry.write.setValid([token.address, true]);
    const made = await makeVault(token.address, { via });
    const { vault } = made;
    assert.equal(lower(await vault.read.registry()), lower(registry.address));
    await registry.write.setValid([token.address, false]); // revoked
    await assert.rejects(makeVault(token.address, { via }), /UnregisteredToken/);
  });

  void it('makes a vault that works end to end: real PIN sends quietly, fake PIN raises the alarm', async function () {
    const token = await viem.deployContract('MockConfidentialToken');
    const made = await makeVault(token.address);
    const { vault } = made;
    await token.write.mint([vault.address, 1000n]);

    await request(vault, bob.account.address, 5n, REAL);
    assert.equal(await latchAsGuardian(vault as never), false);
    await vault.write.proposeAction([0], { account: guardian.account }); // cancel, so a new request fits
    await vault.write.approve([(await vault.read.proposalCount()) - 1n], { account: guardian2.account });

    await request(vault, mallory.account.address, 5n, DURESS);
    assert.equal(await latchAsGuardian(vault as never), true);
  });

  void it("a copied create transaction can't take someone's vault or reuse their secrets", async function () {
    const token = await viem.deployContract('MockConfidentialToken');
    const salt = keccak256(toHex('copied'));
    const mine = await factory.read.vaultOf([owner.account.address, salt]);
    const args = [config(token.address), await sealed(mine, factory.address), salt] as const;
    assert.notEqual(lower(await factory.read.vaultOf([mallory.account.address, salt])), lower(mine));
    await assert.rejects(factory.write.create(args, { account: mallory.account })); // the proof is for my vault
    await factory.write.create(args);
    const vault = await viem.getContractAt('BluffVault', mine);
    assert.equal(lower(await vault.read.owner()), lower(owner.account.address));
    await assert.rejects(factory.write.create(args)); // and only once
  });

  void it('reports what a new vault costs', async function () {
    const token = await viem.deployContract('MockConfidentialToken');
    const { receipt } = await makeVault(token.address);
    const hcu = await fhevm.computeTransactionHCU(receipt.transactionHash);
    console.log(`      create and set up: ${String(receipt.gasUsed)} gas, ${String(hcu.globalHCU)} HCU`);
    assert.ok(hcu.globalHCU < 20_000_000);
  });

  void it('[audit] every vault is exactly a clone of the implementation, which is how Bluff AI knows it', async function () {
    const { vault } = await f.deployFunded();
    const implementation = await f.factory.read.implementation();
    assert.equal(
      (await f.publicClient.getCode({ address: vault.address }))?.toLowerCase(),
      `0x363d3d373d3d3d363d73${implementation.slice(2)}5af43d82803e903d91602b57fd5bf3`.toLowerCase(),
    );
  });
});
