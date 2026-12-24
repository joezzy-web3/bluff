import { network } from 'hardhat';
import { keccak256, toHex, zeroAddress } from 'viem';

import { bindSecret } from '../../lib/credential.js';

export const REAL = 111111111111111111111111111111n;
export const DURESS = 222222222222222222222222222222n;
export const POCKET = 137_420_000n;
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

  // One factory for the whole fixture: every vault below is made the way the app makes them.
  const factory = await viem.deployContract('BluffFactory', [zeroAddress]);
  let salts = 0n;

  type Setup = {
    guardians?: `0x${string}`[];
    recovery?: `0x${string}`;
    holds?: readonly [bigint, bigint, bigint];
    contacts?: readonly `0x${string}`[];
    capDay?: bigint;
    capWindow?: bigint;
    pocket?: bigint;
    note?: string;
    from?: typeof owner;
    via?: typeof factory;
  };

  /** The nine secrets of a vault under one proof, encrypted for the factory as the sender. */
  async function sealed(vault: `0x${string}`, sender: `0x${string}`, o: Setup = {}) {
    const enc = await fhevm.client.encryptValues({
      values: [
        { type: 'euint256', value: REAL },
        { type: 'euint256', value: DURESS },
        { type: 'euint64', value: o.pocket ?? POCKET },
        { type: 'euint64', value: o.capDay ?? 1_000_000n },
        { type: 'euint64', value: o.capWindow ?? 10_000_000n },
        ...noteWords(o.note ?? DEFAULT_SOS).map((value) => ({ type: 'euint256' as const, value })),
      ],
      contractAddress: vault,
      userAddress: sender,
    });
    const [verifier, decoyVerifier, pocket, capDay, capWindow, ...note] =
      enc.encryptedValues as unknown as `0x${string}`[];
    return {
      verifier,
      decoyVerifier,
      pocket,
      capDay,
      capWindow,
      note: note as unknown as readonly [`0x${string}`, `0x${string}`, `0x${string}`, `0x${string}`],
      proof: enc.inputProof as unknown as `0x${string}`,
    };
  }

  const config = (token: `0x${string}`, o: Setup = {}) => {
    const [holdNew, holdSeasoned, seasoning] = o.holds ?? [48n * HOUR, 6n * HOUR, 7n * DAY];
    return {
      token,
      owner: zeroAddress, // the factory fills in the caller and its own registry
      guardians: o.guardians ?? guardians.map((g) => g.account.address),
      recovery: o.recovery ?? rescue.account.address,
      holdNew,
      holdSeasoned,
      seasoning,
      contacts: o.contacts ?? [contact.account.address],
      registry: zeroAddress,
    };
  };

  /** Makes and sets up a vault in one transaction. */
  async function makeVault(token: `0x${string}`, o: Setup = {}) {
    const [from, via] = [o.from ?? owner, o.via ?? factory];
    const salt = keccak256(toHex(++salts));
    const address = await via.read.vaultOf([from.account.address, salt]);
    const secrets = await sealed(address, via.address, o);
    const hash = await via.write.create([config(token, o), secrets, salt], { account: from.account });
    const receipt = await publicClient.waitForTransactionReceipt({ hash });
    return { vault: await viem.getContractAt('BluffVault', address), receipt };
  }

  async function deployFunded(
    balance = 1000n,
    capDay = 1_000_000n,
    capWindow = 10_000_000n,
    holds: readonly [bigint, bigint, bigint] = [48n * HOUR, 6n * HOUR, 7n * DAY],
    contactList: readonly `0x${string}`[] = [contact.account.address],
    note = DEFAULT_SOS,
  ) {
    const token = await viem.deployContract('MockConfidentialToken');
    const { vault } = await makeVault(token.address, { capDay, capWindow, holds, contacts: contactList, note });
    await token.write.mint([vault.address, balance]);
    return { token, vault };
  }

  type Vault = Awaited<ReturnType<typeof deployFunded>>['vault'];

  async function request(vault: Vault, to: `0x${string}`, amount: bigint, secret: bigint, location = LAGOS) {
    const who = { contractAddress: vault.address, userAddress: owner.account.address };
    const a = await fhevm.helpers.encryptUint64({ value: amount, ...who });
    const l = await fhevm.helpers.encryptUint64({ value: location, ...who });
    const beside = { amount: a.externalEuint64, location: l.externalEuint64 };
    const s = await fhevm.helpers.encryptUint256({
      value: bindSecret(secret, vault.address, 'send', to, beside),
      ...who,
    });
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

  async function latchAsGuardian(vault: Vault) {
    return fhevm.helpers.decryptBool({
      ebool: await vault.read.latchHandle(),
      contractAddress: vault.address,
      userAddress: guardian.account.address,
    });
  }

  /** The clamped payout. Nobody is granted it, so tests read it from the local chain's own store. */
  async function pendingAmount(vault: Vault) {
    return fhevm.cleartextDb.readUint64({ euint64: await vault.read.pendingHandle() });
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
    factory,
    makeVault,
    sealed,
    config,
    publicClient,
    deployFunded,
    request,
    latchAsGuardian,
    pendingAmount,
    wait,
    at,
    freshDay,
    seasonBob,
  };
}
