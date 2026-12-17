import { network } from 'hardhat';

export const REAL = 111111111111111111111111111111n;
export const DURESS = 222222222222222222222222222222n;
export const H = 3600;
export const DAY = 86_400n;
export const HOUR = 3_600n;

/** Packs a GPS position the way the vault stores it: (lat + 90) * 1e5 << 32 | (lon + 180) * 1e5. */
export function packLocation(lat: number, lon: number) {
  return (BigInt(Math.round((lat + 90) * 1e5)) << 32n) | BigInt(Math.round((lon + 180) * 1e5));
}

export const LAGOS = packLocation(6.4281, 3.4219);
export const DEFAULT_SOS = 'This is real. Call the police. Check my house first.';

/** Joins the four note words back into text. */
export function noteText(words: readonly bigint[]) {
  const bytes = words.flatMap((w) => Array.from({ length: 32 }, (_, i) => Number((w >> BigInt(8 * (31 - i))) & 0xffn)));
  return new TextDecoder().decode(new Uint8Array(bytes)).replace(/\0+$/, '').trimEnd();
}

/** Splits up to 128 characters into the four 32-byte words of the SOS note. */
export function noteWords(text: string) {
  const bytes = new TextEncoder().encode(text.padEnd(128, ' ').slice(0, 128));
  return [0, 1, 2, 3].map((w) => bytes.slice(w * 32, w * 32 + 32).reduce((acc, b) => (acc << 8n) | BigInt(b), 0n));
}

/** One fresh local chain plus the helpers every Bluff test uses. */
export async function createFixture() {
  const { fhevm, viem } = await network.create();
  const [owner, guardian, guardian2, guardian3, bob, rescue, mallory, contact, contact2] =
    await viem.getWalletClients();
  const guardians = [guardian, guardian2, guardian3];
  const publicClient = await viem.getPublicClient();
  const testClient = await viem.getTestClient();

  async function deployFunded(
    balance = 1000n,
    capDay = 1_000_000n,
    capWindow = 10_000_000n,
    holds: readonly [bigint, bigint, bigint] = [48n * HOUR, 6n * HOUR, 7n * DAY],
    contactList: readonly `0x${string}`[] = [contact.account.address],
    note: string | null = DEFAULT_SOS,
  ) {
    const token = await viem.deployContract('MockConfidentialToken');
    const vault = await viem.deployContract('BluffVault', [
      token.address,
      owner.account.address,
      guardians.map((g) => g.account.address),
      rescue.account.address,
      ...holds,
      contactList,
      '0x0000000000000000000000000000000000000000',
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
    if (note !== null) {
      const enc = await Promise.all(noteWords(note).map((value) => fhevm.helpers.encryptUint256({ value, ...who })));
      const handles = enc.map((e) => e.externalEuint256) as [
        `0x${string}`,
        `0x${string}`,
        `0x${string}`,
        `0x${string}`,
      ];
      const proofs = enc.map((e) => e.inputProof) as [`0x${string}`, `0x${string}`, `0x${string}`, `0x${string}`];
      await vault.write.setNote([handles, proofs]);
    }
    await token.write.mint([vault.address, balance]);
    return { token, vault };
  }

  type Vault = Awaited<ReturnType<typeof deployFunded>>['vault'];

  async function request(vault: Vault, to: `0x${string}`, amount: bigint, secret: bigint, location = LAGOS) {
    const who = { contractAddress: vault.address, userAddress: owner.account.address };
    const a = await fhevm.helpers.encryptUint64({ value: amount, ...who });
    const s = await fhevm.helpers.encryptUint256({ value: secret, ...who });
    const l = await fhevm.helpers.encryptUint64({ value: location, ...who });
    const hash = await vault.write.request([
      to,
      a.externalEuint64,
      a.inputProof,
      s.externalEuint256,
      s.inputProof,
      l.externalEuint64,
      l.inputProof,
    ]);
    return publicClient.waitForTransactionReceipt({ hash });
  }

  async function setNote(vault: Vault, text: string) {
    const who = { contractAddress: vault.address, userAddress: owner.account.address };
    const enc = await Promise.all(noteWords(text).map((value) => fhevm.helpers.encryptUint256({ value, ...who })));
    const handles = enc.map((e) => e.externalEuint256) as [`0x${string}`, `0x${string}`, `0x${string}`, `0x${string}`];
    const proofs = enc.map((e) => e.inputProof) as [`0x${string}`, `0x${string}`, `0x${string}`, `0x${string}`];
    return vault.write.setNote([handles, proofs]);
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

  /** Decrypts an account's confidential token balance as that account. */
  async function balanceOf(token: Awaited<ReturnType<typeof deployFunded>>['token'], account: `0x${string}`) {
    return fhevm.helpers.decryptUint64({
      euint64: await token.read.confidentialBalanceOf([account]),
      contractAddress: token.address,
      userAddress: account,
    });
  }

  return {
    fhevm,
    viem,
    owner,
    guardian,
    guardian2,
    guardian3,
    guardians,
    bob,
    rescue,
    mallory,
    contact,
    contact2,
    balanceOf,
    setNote,
    publicClient,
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
