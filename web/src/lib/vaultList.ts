// The owner's vaults and their names live only on this device. Names never go on-chain: a public
// label like "Savings" would tell an attacker which vault to target.

export type SavedVault = { address: `0x${string}`; name: string };

const LIST = "bluff.vaults.v1";
const ACTIVE = "bluff.active.v1";

function load<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function save(key: string, value: unknown) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // storage blocked: the list simply lasts for this visit
  }
}

export function vaultsOf(owner: string): SavedVault[] {
  return load<Record<string, SavedVault[]>>(LIST, {})[owner.toLowerCase()] ?? [];
}

export function saveVaults(owner: string, vaults: SavedVault[]) {
  const all = load<Record<string, SavedVault[]>>(LIST, {});
  all[owner.toLowerCase()] = vaults;
  save(LIST, all);
}

export function activeOf(owner: string): `0x${string}` | undefined {
  return load<Record<string, `0x${string}`>>(ACTIVE, {})[owner.toLowerCase()];
}

export function saveActive(owner: string, vault: `0x${string}`) {
  const all = load<Record<string, `0x${string}`>>(ACTIVE, {});
  all[owner.toLowerCase()] = vault;
  save(ACTIVE, all);
}
