import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { network } from 'hardhat';

const REAL = 111111111111111111111111111111n;
const DURESS = 222222222222222222222222222222n;
const H = 3600;

void describe('BluffVault v0', async function () {
  const { fhevm, viem } = await network.create();
  const [owner, guardian, bob] = await viem.getWalletClients();
  const publicClient = await viem.getPublicClient();
  const testClient = await viem.getTestClient();

  async function deployFunded(balance = 1000n) {
    const token = await viem.deployContract('MockConfidentialToken');
    const vault = await viem.deployContract('BluffVault', [
      token.address,
      owner.account.address,
      [guardian.account.address],
    ]);
    const v = await fhevm.helpers.encryptUint256({
      value: REAL,
      contractAddress: vault.address,
      userAddress: owner.account.address,
    });
    await vault.write.setup([v.externalEuint256, v.inputProof]);
    await token.write.mint([vault.address, balance]);
    return { token, vault };
  }

  type Vault = Awaited<ReturnType<typeof deployFunded>>['vault'];

  async function request(vault: Vault, to: `0x${string}`, amount: bigint, secret: bigint) {
    const a = await fhevm.helpers.encryptUint64({
      value: amount,
      contractAddress: vault.address,
      userAddress: owner.account.address,
    });
    const s = await fhevm.helpers.encryptUint256({
      value: secret,
      contractAddress: vault.address,
      userAddress: owner.account.address,
    });
    const hash = await vault.write.request([to, a.externalEuint64, a.inputProof, s.externalEuint256, s.inputProof]);
    return publicClient.waitForTransactionReceipt({ hash });
  }

  async function latchAsGuardian(vault: Vault) {
    return fhevm.helpers.decryptBool({
      ebool: await vault.read.latchHandle(),
      contractAddress: vault.address,
      userAddress: guardian.account.address,
    });
  }

  async function pendingAsOwner(vault: Vault) {
    return fhevm.helpers.decryptUint64({
      euint64: await vault.read.pendingHandle(),
      contractAddress: vault.address,
      userAddress: owner.account.address,
    });
  }

  async function wait(seconds: number) {
    await testClient.increaseTime({ seconds });
    await testClient.mine({ blocks: 1 });
  }

  void it('real passphrase: payout reserved, alarm stays off', async function () {
    const { vault } = await deployFunded();
    await request(vault, bob.account.address, 300n, REAL);
    assert.equal(await pendingAsOwner(vault), 300n);
    assert.equal(await latchAsGuardian(vault), false);
  });

  void it('duress passphrase: same payout, alarm on', async function () {
    const { vault } = await deployFunded();
    await request(vault, bob.account.address, 300n, DURESS);
    assert.equal(await pendingAsOwner(vault), 300n);
    assert.equal(await latchAsGuardian(vault), true);
  });

  void it('real and duress requests run identical FHE work and event layout', async function () {
    // Local gas is NOT compared: the local mock stores cleartext values, so writing "alarm on"
    // costs more storage gas there. On BSC testnet only ciphertext handles exist; gas is
    // compared there with a paired testnet run. HCU counts FHE operations, independent of values.
    const a = await deployFunded();
    const b = await deployFunded();
    const realTx = await request(a.vault, bob.account.address, 300n, REAL);
    const duressTx = await request(b.vault, bob.account.address, 300n, DURESS);
    const realHcu = await fhevm.computeTransactionHCU(realTx.transactionHash);
    const duressHcu = await fhevm.computeTransactionHCU(duressTx.transactionHash);
    assert.equal(realHcu.globalHCU, duressHcu.globalHCU);
    assert.equal(realHcu.maxHCUDepth, duressHcu.maxHCUDepth);
    assert.equal(realTx.logs.length, duressTx.logs.length);
    assert.deepEqual(
      realTx.logs.map((l) => l.topics.length),
      duressTx.logs.map((l) => l.topics.length),
    );
  });

  void it('owner cannot decrypt the alarm', async function () {
    const { vault } = await deployFunded();
    await request(vault, bob.account.address, 300n, DURESS);
    await assert.rejects(
      fhevm.helpers.decryptBool({
        ebool: await vault.read.latchHandle(),
        contractAddress: vault.address,
        userAddress: owner.account.address,
      }),
    );
  });

  void it('alarm stays on after a later real passphrase', async function () {
    const { vault } = await deployFunded();
    await request(vault, bob.account.address, 100n, DURESS);
    await wait(48 * H);
    await vault.write.release();
    await request(vault, bob.account.address, 100n, REAL);
    assert.equal(await latchAsGuardian(vault), true);
  });

  void it('payout is clamped to the vault balance', async function () {
    const { vault } = await deployFunded(1000n);
    await request(vault, bob.account.address, 5000n, REAL);
    assert.equal(await pendingAsOwner(vault), 1000n);
  });

  void it('one pending request at a time', async function () {
    const { vault } = await deployFunded();
    await request(vault, bob.account.address, 100n, REAL);
    await assert.rejects(request(vault, bob.account.address, 100n, REAL));
  });

  void it('hold: release refused early, then pays the recipient', async function () {
    const { token, vault } = await deployFunded();
    await request(vault, bob.account.address, 300n, DURESS);
    await assert.rejects(vault.write.release());
    await wait(48 * H);
    await vault.write.release();
    const bobBalance = await fhevm.helpers.decryptUint64({
      euint64: await token.read.confidentialBalanceOf([bob.account.address]),
      contractAddress: token.address,
      userAddress: bob.account.address,
    });
    assert.equal(bobBalance, 300n);
    assert.equal(await vault.read.hasPending(), false);
  });

  void it('seasoned recipient gets the short hold after 7 days', async function () {
    const { vault } = await deployFunded();
    await request(vault, bob.account.address, 10n, REAL);
    await wait(7 * 24 * H);
    await vault.write.release();
    await request(vault, bob.account.address, 10n, REAL);
    await assert.rejects(vault.write.release());
    await wait(6 * H);
    await vault.write.release();
  });

  void it('only the owner can request', async function () {
    const { vault } = await deployFunded();
    const a = await fhevm.helpers.encryptUint64({
      value: 1n,
      contractAddress: vault.address,
      userAddress: bob.account.address,
    });
    const s = await fhevm.helpers.encryptUint256({
      value: REAL,
      contractAddress: vault.address,
      userAddress: bob.account.address,
    });
    await assert.rejects(
      vault.write.request([bob.account.address, a.externalEuint64, a.inputProof, s.externalEuint256, s.inputProof], {
        account: bob.account,
      }),
    );
  });
});
