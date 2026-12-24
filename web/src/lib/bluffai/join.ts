// Who joins the family list, with every outside call passed in so it can be tested alone.
//
// Whoever holds the owner's phone can make an invite, so a new name isn't trusted at once: except on a
// wallet's first day, it waits three days, only ever hears about alarms that start after that, and
// everyone already on the list is told and can remove it. If nobody trusted is on the list to be told, a
// guardian has to confirm the newcomer on the Guardian page. The answer never depends on the alarm.

const DAY = 86_400_000;
export const JOIN_WAIT = 3 * DAY;

type Member = { chatId: string; from: number; tag: string; name?: string; held?: boolean };

export type JoinDeps = {
  inviteVault: (code: string) => Promise<string | null>;
  /** Uses up one of the link's places; false when none are left. */
  takePlace: (code: string) => Promise<boolean>;
  claimJoin: (vault: string, chatId: string) => Promise<boolean>;
  createdAt: (vault: string) => Promise<number>; // ms
  members: (vault: string) => Promise<Member[]>;
  addChat: (vault: string, member: Member) => Promise<unknown>;
  saveTag: (tag: string, vault: string) => Promise<unknown>;
  tagVault: (tag: string) => Promise<string | null>;
  removeMember: (vault: string, tag: string) => Promise<boolean>;
  send: (chatId: string, text: string) => Promise<unknown>;
  newTag: () => string;
  now: () => number;
};

const short = (vault: string) => `${vault.slice(0, 6)}…${vault.slice(-4)}`;

export async function handleMessage(chatId: string, name: string, text: string, d: JoinDeps): Promise<void> {
  const tag = /^\/remove_([a-z0-9]{8,16})/u.exec(text)?.[1];
  if (tag) return remove(chatId, tag, d);

  const code = /^\/start\s+([\w-]{8,32})$/u.exec(text)?.[1];
  const vault = code ? await d.inviteVault(code) : null;
  const stale = () => d.send(chatId, "This bot needs a fresh invite link from a friend who uses Bluff.");
  if (!code || !vault) return void (await stale());

  // Tapping Start again changes nothing: no place used up, no second entry, no new waiting time.
  if (!(await d.claimJoin(vault, chatId))) return;
  const others = await d.members(vault);
  if (others.some((m) => m.chatId === chatId)) return void (await d.send(chatId, "You're already on the list."));
  if (!(await d.takePlace(code))) return void (await stale());

  const now = d.now();
  const firstDay = now - (await d.createdAt(vault)) < DAY;
  const held = !firstDay && !others.some((m) => !m.held && m.from <= now);
  const from = held ? Number.MAX_SAFE_INTEGER : firstDay ? now : now + JOIN_WAIT;
  const member = { chatId, from, tag: d.newTag(), name, held };
  await d.saveTag(member.tag, vault);
  await d.addChat(vault, member);
  await d.send(
    chatId,
    "You're on the list. Bluff AI will message you here only if your friend is ever forced to pay. " +
      (held
        ? "One of their guardians has to confirm you first, on the Guardian page. "
        : firstDay
          ? ""
          : "For their safety, your alerts start in 3 days. ") +
      "Keep this chat; you don't need to do anything else.",
  );
  await Promise.all(
    others.map((m) =>
      d.send(
        m.chatId,
        `${name || "Someone"} joined the family list for wallet ${short(vault)}. ` +
          `If your friend didn't invite them, tap /remove_${member.tag}`,
      ),
    ),
  );
}

/** Someone already trusted can remove a newcomer who is still waiting. Nobody can remove anyone else. */
async function remove(chatId: string, tag: string, d: JoinDeps) {
  const vault = await d.tagVault(tag);
  const members = vault ? await d.members(vault) : [];
  const me = members.find((m) => m.chatId === chatId);
  const them = members.find((m) => m.tag === tag);
  const allowed = vault && me && them && me.from <= d.now() && them.from > d.now();
  if (!allowed || !(await d.removeMember(vault, tag))) {
    return void (await d.send(chatId, "That can't be undone here. Tell your friend's guardians if you're worried."));
  }
  await d.send(chatId, "Removed. Check on your friend: someone may have used their phone.");
}
