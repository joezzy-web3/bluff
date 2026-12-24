/** The message an owner signs (no gas) to get a family invite link. Shared by the app and the server. */
export const inviteMessage = (vault: string, issuedAt: number) =>
  `Bluff AI: invite family to watch ${vault.toLowerCase()} (${String(issuedAt)})`;

/** The message a guardian signs (no gas) to see and answer the people waiting to join the family list. */
export const familyMessage = (vault: string, issuedAt: number) =>
  `Bluff AI: show me who wants to watch ${vault.toLowerCase()} (${String(issuedAt)})`;
