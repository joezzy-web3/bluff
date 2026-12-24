import "server-only";

import { bluffAi } from "./config";
import { memoryStore } from "./memory";

// Bluff AI's small memory: which vaults it watches, which family chats to message, invite codes,
// and which alarms it has already handled. Upstash Redis over REST when configured; otherwise a
// per-instance map, which is enough for a local demo but forgets on every cold start.

/** `from`: told about alarms that start after this time (ms). `held`: waits for a guardian first. `tag`: what others answer the bot to remove them. */
export type Member = { chatId: string; from: number; tag: string; name?: string; held?: boolean };

type Cmd = (string | number)[];
const memory = memoryStore();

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
  return memory(cmd) as T;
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

const paceKey = () => `pool:pace:${Math.floor(Date.now() / 86_400_000)}`;

export const store = {
  /** The funding pool's helper: every wallet it collects for, and today's pace. */
  joinPool: (vault: string) => redis(["SADD", "pool:vaults", v(vault)]),
  poolVaults: () => redis<string[]>(["SMEMBERS", "pool:vaults"]),
  poolPace: async () =>
    JSON.parse((await redis<string | null>(["GET", paceKey()])) ?? '{"rounds":0,"last":0}') as { rounds: number; last: number },
  setPoolPace: (pace: { rounds: number; last: number }) => redis(["SET", paceKey(), JSON.stringify(pace), "EX", 2 * 86_400]),

  watch: (vault: string) => redis(["SADD", "bai:vaults", v(vault)]),
  unwatch: (vault: string) => redis(["SREM", "bai:vaults", v(vault)]),
  /** Held for one check, and for 20 seconds after it, so nobody can keep a vault's checks running non-stop. */
  lock: async (vault: string) => (await redis<string | null>(["SET", `bai:lock:${v(vault)}`, "1", "NX", "EX", 305])) === "OK",
  unlock: (vault: string) => redis(["SET", `bai:lock:${v(vault)}`, "1", "EX", 20]),
  /** The one place behind a running check. */
  queue: async (vault: string) => (await redis<string | null>(["SET", `bai:queue:${v(vault)}`, "1", "NX", "EX", 300])) === "OK",
  leaveQueue: (vault: string) => redis(["DEL", `bai:queue:${v(vault)}`]),
  /** Checks that failed in a row, and a pause for the timer when there were many. */
  tries: async (vault: string) => Number((await redis<string | null>(["GET", `bai:tries:${v(vault)}`])) ?? 0),
  setTries: (vault: string, n: number) => redis(["SET", `bai:tries:${v(vault)}`, String(n), "EX", 86_400]),
  resting: async (vault: string) => (await redis<string | null>(["GET", `bai:rest:${v(vault)}`])) !== null,
  rest: (vault: string, seconds: number) =>
    redis(seconds > 0 ? ["SET", `bai:rest:${v(vault)}`, "1", "EX", seconds] : ["DEL", `bai:rest:${v(vault)}`]),
  watched: () => redis<string[]>(["SMEMBERS", "bai:vaults"]),

  /** Someone joined via the bot. Their chat is kept sealed, with the time from which they are told things. */
  async addChat(vault: string, member: Member) {
    await redis(["SADD", `bai:chats:${v(vault)}`, await seal(JSON.stringify(member))]);
  },
  async members(vault: string): Promise<Member[]> {
    const sealed = await redis<string[]>(["SMEMBERS", `bai:chats:${v(vault)}`]);
    const all = (await Promise.all(sealed.map(open))).filter((x): x is string => Boolean(x));
    const byChat = new Map<string, Member>();
    for (const text of all) {
      const m = text.startsWith("{") ? (JSON.parse(text) as Member) : { chatId: text, from: 0, tag: "" };
      const had = byChat.get(m.chatId);
      if (!had || m.from < had.from) byChat.set(m.chatId, m); // joining again never makes anyone wait longer
    }
    return [...byChat.values()];
  },
  /** A guardian vouched for this person: they hear about alarms from now on. */
  async confirmMember(vault: string, tag: string) {
    const member = (await store.members(vault)).find((m) => m.tag === tag && m.held);
    if (!member || !(await store.removeMember(vault, tag))) return false;
    await store.addChat(vault, { ...member, held: false, from: Date.now() });
    return true;
  },
  /** Takes everyone with this tag off the list. True if someone was. */
  async removeMember(vault: string, tag: string) {
    const key = `bai:chats:${v(vault)}`;
    const sealed = await redis<string[]>(["SMEMBERS", key]);
    const texts = await Promise.all(sealed.map(open));
    const hits = sealed.filter((_, i) => texts[i]?.startsWith("{") && (JSON.parse(texts[i]) as Member).tag === tag);
    for (const h of hits) await redis(["SREM", key, h]);
    return hits.length > 0;
  },
  /** The vault a removal tag belongs to, so an existing member can answer the bot with it. */
  saveTag: (tag: string, vault: string) => redis(["SET", `bai:tag:${tag}`, v(vault), "EX", 4 * 86_400]),
  tagVault: (tag: string) => redis<string | null>(["GET", `bai:tag:${tag}`]),

  /** Invite codes from the owner's signed request: one day, five people. */
  saveInvite: (code: string, vault: string) => redis(["SET", `bai:invite:${code}`, v(vault), "EX", 86_400]),
  inviteVault: (code: string) => redis<string | null>(["GET", `bai:invite:${code}`]),
  /** Uses up one of the link's five places. */
  async takePlace(code: string): Promise<boolean> {
    for (let i = 0; i < 5; i++) {
      if ((await redis<string | null>(["SET", `bai:invite:${code}:${i}`, "1", "NX", "EX", 2 * 86_400])) === "OK") return true;
    }
    return false;
  },
  /** One join at a time per person, so tapping Start ten times at once still counts as one. */
  claimJoin: async (vault: string, chatId: string) =>
    (await redis<string | null>(["SET", await sentKey(vault, "join", chatId), "1", "NX", "EX", 30])) === "OK",

  /** True up to `max` times a day for one vault and one kind of spending. */
  async budget(vault: string, kind: string, max: number): Promise<boolean> {
    const day = Math.floor(Date.now() / 86_400_000);
    for (let i = 0; i < max; i++) {
      const slot = `bai:spend:${v(vault)}:${kind}:${day}:${i}`;
      if ((await redis<string | null>(["SET", slot, "1", "NX", "EX", 2 * 86_400])) === "OK") return true;
    }
    return false;
  },

  /** Takes the right to tell one person about one alarm. It lapses in 5 minutes unless settled. */
  async claimAlert(vault: string, event: string, chatId: string) {
    return (await redis<string | null>(["SET", await sentKey(vault, event, chatId), "sending", "NX", "EX", 305])) === "OK";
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
