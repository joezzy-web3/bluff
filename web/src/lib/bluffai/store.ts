import "server-only";

import { bluffAi } from "./config";

// Bluff AI's small memory: which vaults it watches, which family chats to message, invite codes,
// and which alarms it has already handled. Upstash Redis over REST when configured; otherwise a
// per-instance map, which is enough for a local demo but forgets on every cold start.

type Cmd = (string | number)[];
const memory = new Map<string, string | Set<string>>();

async function redis<T>(cmd: Cmd): Promise<T> {
  if (bluffAi.storeUrl && bluffAi.storeToken) {
    const res = await fetch(bluffAi.storeUrl, {
      method: "POST",
      headers: { Authorization: `Bearer ${bluffAi.storeToken}`, "Content-Type": "application/json" },
      body: JSON.stringify(cmd),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) throw new Error(`store ${String(cmd[0])} failed`);
    return ((await res.json()) as { result: T }).result;
  }
  const [op, key, ...rest] = cmd.map(String);
  const set = () => {
    const v = memory.get(key);
    if (v instanceof Set) return v;
    const s = new Set<string>();
    memory.set(key, s);
    return s;
  };
  switch (op) {
    case "SADD":
      rest.forEach((m) => set().add(m));
      return 1 as T;
    case "SREM":
      rest.forEach((m) => set().delete(m));
      return 1 as T;
    case "SMEMBERS":
      return [...set()] as T;
    case "SET":
      // NX: only if absent; returns null when it already existed (Redis semantics).
      if (rest.includes("NX") && memory.has(key)) return null as T;
      memory.set(key, rest[0]);
      return "OK" as T;
    case "GET":
      return ((memory.get(key) as string | undefined) ?? null) as T;
    case "DEL":
      memory.delete(key);
      return 1 as T;
    default:
      throw new Error(`unsupported ${op}`);
  }
}

/* ---- chat IDs are encrypted at rest (AES-GCM) ---- */

async function aesKey() {
  if (!bluffAi.storeKey) return undefined;
  const raw = Uint8Array.from(atob(bluffAi.storeKey), (c) => c.charCodeAt(0));
  return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
}

async function seal(text: string) {
  const key = await aesKey();
  if (!key) return `plain:${text}`;
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(text)));
  return `gcm:${btoa(String.fromCharCode(...iv, ...ct))}`;
}

async function open(sealed: string) {
  if (sealed.startsWith("plain:")) return sealed.slice(6);
  const key = await aesKey();
  if (!key) return undefined;
  const bytes = Uint8Array.from(atob(sealed.slice(4)), (c) => c.charCodeAt(0));
  try {
    const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes.slice(0, 12) }, key, bytes.slice(12));
    return new TextDecoder().decode(pt);
  } catch {
    return undefined;
  }
}

const v = (vault: string) => vault.toLowerCase();

/** One key per person and alarm. The chat id goes in keyed and hashed, so the store never shows it. */
async function sentKey(vault: string, event: string, chatId: string) {
  const text = new TextEncoder().encode(`${bluffAi.storeKey ?? ""}:${chatId}`);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", text));
  const id = [...hash.slice(0, 12)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `bai:sent:${v(vault)}:${event}:${id}`;
}

export const store = {
  watch: (vault: string) => redis(["SADD", "bai:vaults", v(vault)]),
  unwatch: (vault: string) => redis(["SREM", "bai:vaults", v(vault)]),
  /** Held for one check; lapses by itself if that check dies. */
  lock: async (vault: string) => (await redis<string | null>(["SET", `bai:lock:${v(vault)}`, "1", "NX", "EX", 65])) === "OK",
  unlock: (vault: string) => redis(["DEL", `bai:lock:${v(vault)}`]),
  watched: () => redis<string[]>(["SMEMBERS", "bai:vaults"]),

  /** A family member joined via the bot: keep their chat (sealed) and the plain id hash for removal. */
  async addChat(vault: string, chatId: string) {
    await redis(["SADD", `bai:chats:${v(vault)}`, await seal(chatId)]);
  },
  async chats(vault: string) {
    const sealed = await redis<string[]>(["SMEMBERS", `bai:chats:${v(vault)}`]);
    const ids = await Promise.all(sealed.map(open));
    return [...new Set(ids.filter((x): x is string => Boolean(x)))];
  },

  /** Invite codes from the owner's signed request; a week to use. */
  saveInvite: (code: string, vault: string) => redis(["SET", `bai:invite:${code}`, v(vault), "EX", 7 * 86_400]),
  inviteVault: (code: string) => redis<string | null>(["GET", `bai:invite:${code}`]),

  /** Takes the right to tell one person about one alarm. It lapses in 2 minutes unless settled. */
  async claimAlert(vault: string, event: string, chatId: string) {
    return (await redis<string | null>(["SET", await sentKey(vault, event, chatId), "sending", "NX", "EX", 120])) === "OK";
  },
  /** Sent: never tell them again. Not sent: free it for the next check. */
  async settleAlert(vault: string, event: string, chatId: string, sent: boolean) {
    const key = await sentKey(vault, event, chatId);
    await redis(sent ? ["SET", key, "sent", "EX", 30 * 86_400] : ["DEL", key]);
  },
  /** What the last alarm handle said. The handle is public; the answer is sealed like the chat ids. */
  async known(vault: string, latch: string) {
    const sealed = await redis<string | null>(["GET", `bai:latch:${v(vault)}`]);
    const [handle, raised, forced] = ((sealed && (await open(sealed))) ?? "").split("|");
    return handle === latch ? { raised: raised === "1", forced: forced === "1" } : undefined;
  },
  remember: async (vault: string, latch: string, raised: boolean, forced: boolean) =>
    redis(["SET", `bai:latch:${v(vault)}`, await seal(`${latch}|${raised ? 1 : 0}|${forced ? 1 : 0}`), "EX", 90 * 86_400]),
  /** How many of the vault's proposals have been looked at. */
  cursor: async (vault: string) => BigInt((await redis<string | null>(["GET", `bai:props:${v(vault)}`])) ?? 0),
  setCursor: (vault: string, count: bigint) => redis(["SET", `bai:props:${v(vault)}`, String(count)]),
  /** When this alarm was first seen. The first call sets it. */
  async incident(vault: string) {
    const key = `bai:incident:${v(vault)}`;
    await redis(["SET", key, String(Date.now()), "NX"]);
    return Number(await redis<string | null>(["GET", key]));
  },
  endIncident: (vault: string) => redis(["DEL", `bai:incident:${v(vault)}`]),
  /** When this payment was first seen, for the late auto-Stop. The first call sets it. */
  async firstSeen(vault: string, releaseAt: number) {
    const key = `bai:seen:${v(vault)}:${releaseAt}`;
    await redis(["SET", key, String(Date.now()), "NX", "EX", 30 * 86_400]);
    const at = await redis<string | null>(["GET", key]);
    return at ? Number(at) : undefined;
  },
};
