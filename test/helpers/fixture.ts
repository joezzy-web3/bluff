import { network } from 'hardhat';

export const REAL = 111111111111111111111111111111n;
export const DURESS = 222222222222222222222222222222n;
export const H = 3600;
export const DAY = 86_400n;

/** One fresh local chain plus the helpers every Bluff test uses. */
export async function createFixture() {
  const { fhevm, viem } = await network.create();
  const [owner, guardian, bob] = await viem.getWalletClients();
  const publicClient = await viem.getPublicClient();
  const testClient = await viem.getTestClient();

  async function deployFunded(balance = 1000n, capDay = 1_000_000n, capWindow = 10_000_000n) {
    const token = await viem.deployContract('MockConfidentialToken');
    const vault = await viem.deployContract('BluffVault', [
      token.address,
      owner.account.address,
      [guardian.account.address],
    ]);
    const who = { contractAddress: vault.address, userAddress: owner.account.address };
    const v = await fhevm.helpers.encryptUint256({ value: REAL, ...who });
    const x = await fhevm.helpers.encryptUint64({ value: capDay, ...who });
    const p = await fhevm.helpers.encryptUint64({ value: capWindow, ...who });
    await vault.write.setup([
      v.externalEuint256,
      v.inputProof,
      x.externalEuint64,
      x.inputProof,
      p.externalEuint64,
      p.inputProof,
    ]);
    await token.write.mint([vault.address, balance]);
    return { token, vault };
  }

  type Vault = Awaited<ReturnType<typeof deployFunded>>['vault'];

  async function request(vault: Vault, to: `0x${string}`, amount: bigint, secret: bigint) {
    const who = { contractAddress: vault.address, userAddress: owner.account.address };
    const a = await fhevm.helpers.encryptUint64({ value: amount, ...who });
    const s = await fhevm.helpers.encryptUint256({ value: secret, ...who });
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

  /** Next transaction lands exactly at `ts` (unix seconds). */
  async function at(ts: bigint) {
    await testClient.setNextBlockTimestamp({ timestamp: ts });
  }

  /** UTC midnight a few days ahead: a clean day boundary to build tests on. */
  async function freshDay(daysAhead = 3n) {
    const now = (await publicClient.getBlock()).timestamp;
    return (now / DAY + daysAhead) * DAY;
  }

  /** Makes bob a seasoned recipient (6 h hold); uses 1 unit of the window. */
  async function seasonBob(vault: Vault) {
    await request(vault, bob.account.address, 1n, REAL);
    await wait(7 * 24 * H);
    await vault.write.release();
  }

  return {
    fhevm,
    owner,
    guardian,
    bob,
    deployFunded,
    request,
    latchAsGuardian,
    pendingAsOwner,
    wait,
    at,
    freshDay,
    seasonBob,
  };
}
