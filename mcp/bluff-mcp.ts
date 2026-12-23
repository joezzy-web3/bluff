// Bluff MCP: lets any AI agent you run act as one of your vault's guardians or alert contacts.
// It can read the alarm, read the SOS note and location, and help stop a forced transfer.
// By design there is no tool that sends money. Keys come from your own MCP client's settings:
//   BLUFF_MCP_CONTACT_KEY   an alert contact's key (reads alarm, note, location)
//   BLUFF_MCP_GUARDIAN_KEY  a guardian's key (confirms or starts a Stop; needs a little tBNB)
// Run: npx tsx mcp/bluff-mcp.ts   (after `npx hardhat build`, from the repo root)
import fs from 'node:fs';

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createPublicClient, createWalletClient, http, isAddress, type PublicClient } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { bscTestnet } from 'viem/chains';
import { z } from 'zod';

import { unpackLocation, unpackNote } from '../lib/credential.js';
import { createTestnetFhevm, FEES, userDecrypt } from '../lib/testnet.js';

const RPC = process.env.BSC_RPC_URL ?? 'https://data-seed-prebsc-1-s1.bnbchain.org:8545';
const ABI = (
  JSON.parse(fs.readFileSync('artifacts/contracts/BluffVault.sol/BluffVault.json', 'utf8')) as { abi: unknown[] }
).abi;
const CANCEL = 0;
const ZERO = /^0x0{64}$/u;

const pc = createPublicClient({ chain: bscTestnet, transport: http(RPC, { retryCount: 3 }) }) as PublicClient;
const key = (name: string) => process.env[name] as `0x${string}` | undefined;
const contact = key('BLUFF_MCP_CONTACT_KEY') ? privateKeyToAccount(key('BLUFF_MCP_CONTACT_KEY')!) : undefined;
const guardian = key('BLUFF_MCP_GUARDIAN_KEY') ? privateKeyToAccount(key('BLUFF_MCP_GUARDIAN_KEY')!) : undefined;

const read = <T>(vault: `0x${string}`, functionName: string, args: readonly unknown[] = []) =>
  pc.readContract({ address: vault, abi: ABI, functionName, args } as never) as Promise<T>;
const text = (data: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }] });
const fail = (message: string) => ({ isError: true, content: [{ type: 'text' as const, text: message }] });
const vaultArg = { vault: z.string().describe('The Bluff vault address (0x…)') };

let fhevm: Awaited<ReturnType<typeof createTestnetFhevm>> | undefined;
async function decrypt(vault: `0x${string}`, handle: `0x${string}`, as: NonNullable<typeof contact>) {
  fhevm ??= await createTestnetFhevm(pc);
  const signer = { account: { address: as.address }, signTypedData: (d: never) => as.signTypedData(d) };
  return userDecrypt(fhevm, handle, vault, signer as never);
}

/** The alarm, read with whichever key this agent holds (contacts and guardians both may). */
async function alarmOn(vault: `0x${string}`) {
  const latch = await read<`0x${string}`>(vault, 'latchHandle');
  if (ZERO.test(latch)) return false;
  const who = contact ?? guardian;
  if (!who) throw new Error('No key set: add BLUFF_MCP_CONTACT_KEY or BLUFF_MCP_GUARDIAN_KEY');
  return (await decrypt(vault, latch, who)) === true;
}

/** The open Stop for the current transfer, if any, and whether this guardian already approved it. */
async function openStop(vault: `0x${string}`) {
  const count = await read<bigint>(vault, 'proposalCount');
  const now = BigInt(Math.floor(Date.now() / 1000));
  for (let id = count - 1n; id >= 0n && id >= count - 6n; id--) {
    const [action, , , approvals, executed] = await read<[number, bigint, bigint, number, boolean]>(
      vault,
      'proposalInfo',
      [id],
    );
    if (action !== CANCEL || executed || approvals === 0) continue;
    const [, expiresAt] = await read<[bigint, bigint]>(vault, 'proposalTimes', [id]);
    if (expiresAt <= now) continue;
    const mine = guardian ? await read<boolean>(vault, 'approvedBy', [id, guardian.address]) : false;
    return { id, mine };
  }
  return undefined;
}

const server = new McpServer({ name: 'bluff', version: '0.1.0' });

server.registerTool(
  'vault_status',
  {
    title: 'Vault status',
    description:
      "Public facts about a Bluff vault: whether a transfer is pending, when it can be released, and this agent's roles. No keys needed.",
    inputSchema: vaultArg,
  },
  async ({ vault }) => {
    if (!isAddress(vault)) return fail('Not an address');
    const [hasPending, releaseAt, pendingTo] = await Promise.all([
      read<boolean>(vault, 'hasPending'),
      read<bigint>(vault, 'releaseAt'),
      read<`0x${string}`>(vault, 'pendingTo'),
    ]);
    return text({
      hasPending,
      pendingTo: hasPending ? pendingTo : null,
      releaseAt: hasPending ? new Date(Number(releaseAt) * 1000).toISOString() : null,
      thisAgent: {
        contact: contact ? await read<boolean>(vault, 'isContact', [contact.address]) : false,
        guardian: guardian ? await read<boolean>(vault, 'isGuardian', [guardian.address]) : false,
      },
    });
  },
);

server.registerTool(
  'check_alarm',
  {
    title: 'Check the silent alarm',
    description:
      "Decrypts the vault's alarm. True means the owner used the fake PIN: they may be under duress right now. Do not contact the owner's phone.",
    inputSchema: vaultArg,
  },
  async ({ vault }) => {
    if (!isAddress(vault)) return fail('Not an address');
    return text({ alarm: await alarmOn(vault) });
  },
);

server.registerTool(
  'read_sos',
  {
    title: 'Read the SOS note and location',
    description:
      "Decrypts the owner's SOS note and their location at the first alarm and latest transfer. Needs an alert contact's key. Share only with the owner's trusted people.",
    inputSchema: vaultArg,
  },
  async ({ vault }) => {
    if (!isAddress(vault)) return fail('Not an address');
    if (!contact) return fail('Set BLUFF_MCP_CONTACT_KEY (an alert contact) to read the SOS.');
    if (!(await alarmOn(vault))) return text({ alarm: false });
    const [note, first, latest] = await read<readonly [readonly `0x${string}`[], `0x${string}`, `0x${string}`]>(
      vault,
      'alertHandles',
    );
    const words = await Promise.all(note.map((h) => decrypt(vault, h, contact)));
    const place = async (h: `0x${string}`) =>
      ZERO.test(h) ? undefined : unpackLocation(BigInt((await decrypt(vault, h, contact)) as bigint));
    const map = (l?: { lat: number; lon: number }) =>
      l ? `https://www.google.com/maps/search/?api=1&query=${String(l.lat)},${String(l.lon)}` : null;
    const [f, l] = await Promise.all([place(first), place(latest)]);
    return text({
      alarm: true,
      note: unpackNote(words.map((w) => BigInt(w as bigint))) || null,
      firstAlarm: map(f),
      latest: map(l),
    });
  },
);

async function guardianWrite(
  vault: `0x${string}`,
  functionName: 'approve' | 'proposeAction',
  args: readonly unknown[],
) {
  const wallet = createWalletClient({ account: guardian!, chain: bscTestnet, transport: http(RPC) });
  const hash = await wallet.writeContract({ address: vault, abi: ABI, functionName, args, ...FEES } as never);
  await pc.waitForTransactionReceipt({ hash });
  return hash;
}

server.registerTool(
  'confirm_stop',
  {
    title: 'Confirm a Stop',
    description:
      "Adds this guardian's approval to a Stop another guardian started. Two of three stop the pending transfer. Never moves money.",
    inputSchema: vaultArg,
  },
  async ({ vault }) => {
    if (!isAddress(vault)) return fail('Not an address');
    if (!guardian) return fail('Set BLUFF_MCP_GUARDIAN_KEY (a guardian) to confirm a Stop.');
    const open = await openStop(vault);
    if (!open) return fail('No Stop is open. Use start_stop only if the alarm is on.');
    if (open.mine) return text({ alreadyApproved: true, proposal: String(open.id) });
    return text({ approved: true, proposal: String(open.id), tx: await guardianWrite(vault, 'approve', [open.id]) });
  },
);

server.registerTool(
  'start_stop',
  {
    title: 'Start a Stop',
    description:
      'Starts a Stop of the pending transfer, only while the silent alarm is on. A second guardian must confirm. The Stop is visible on-chain, so prefer letting a human guardian decide the timing. Never moves money.',
    inputSchema: vaultArg,
  },
  async ({ vault }) => {
    if (!isAddress(vault)) return fail('Not an address');
    if (!guardian) return fail('Set BLUFF_MCP_GUARDIAN_KEY (a guardian) to start a Stop.');
    if (!(await read<boolean>(vault, 'hasPending'))) return fail('Nothing is pending.');
    if (!(await alarmOn(vault))) return fail('The alarm is off: refusing to stop a normal transfer.');
    if (await openStop(vault)) return fail('A Stop is already open: use confirm_stop.');
    return text({ started: true, tx: await guardianWrite(vault, 'proposeAction', [CANCEL]) });
  },
);

await server.connect(new StdioServerTransport());
