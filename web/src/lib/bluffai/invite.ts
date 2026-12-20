/** The message an owner signs (no gas) to get a family invite link. Shared by the app and the server. */
export const inviteMessage = (vault: string, issuedAt: number) =>
  `Bluff AI: invite family to watch ${vault.toLowerCase()} (${String(issuedAt)})`;
