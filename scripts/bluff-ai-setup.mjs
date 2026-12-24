// Makes Bluff AI's secrets on this machine and prints only what is safe to share.
//   node scripts/bluff-ai-setup.mjs          create ~/.bluff-ai.env (once) and print the public addresses
//   node scripts/bluff-ai-setup.mjs vercel   print the commands that copy each secret into Vercel
// The file is readable only by you. Its values never appear on screen.
import { randomBytes } from 'node:crypto';
import { appendFileSync, chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';

const FILE = join(homedir(), '.bluff-ai.env');
const SECRETS = [
  'BLUFF_AI_GUARDIAN_KEY',
  'BLUFF_AI_CONTACT_KEY',
  'BLUFF_AI_STORE_KEY',
  'BLUFF_AI_CRON_SECRET',
  'BLUFF_AI_WEBHOOK_SECRET',
  'POOL_HELPER_KEY',
];

function load() {
  const out = {};
  for (const line of readFileSync(FILE, 'utf8').split('\n')) {
    const i = line.indexOf('=');
    if (i > 0) out[line.slice(0, i)] = line.slice(i + 1);
  }
  return out;
}

if (!existsSync(FILE)) {
  const hex = (n) => randomBytes(n).toString('hex');
  const env = {
    BLUFF_AI_GUARDIAN_KEY: generatePrivateKey(),
    BLUFF_AI_CONTACT_KEY: generatePrivateKey(),
    BLUFF_AI_STORE_KEY: randomBytes(32).toString('base64'),
    BLUFF_AI_CRON_SECRET: hex(24),
    BLUFF_AI_WEBHOOK_SECRET: hex(24),
  };
  writeFileSync(
    FILE,
    Object.entries(env)
      .map(([k, v]) => `${k}=${v}`)
      .join('\n') + '\n',
    { mode: 0o600 },
  );
  chmodSync(FILE, 0o600);
  console.log(`Created ${FILE} (only you can read it).`);
}

// The funding pool's helper came later: its own wallet, so its gas is never Bluff AI's.
if (!load().POOL_HELPER_KEY) {
  appendFileSync(FILE, `POOL_HELPER_KEY=${generatePrivateKey()}\n`);
  console.log(`Added the pool helper's key to ${FILE}.`);
}

const env = load();
if (process.argv[2] === 'vercel') {
  console.log('# Run these in ~/bluff/web (after `npx vercel link`). Values are piped, never shown:');
  for (const k of SECRETS) {
    console.log(`grep '^${k}=' ~/.bluff-ai.env | cut -d= -f2- | tr -d '\\n' | npx vercel env add ${k} production`);
  }
  console.log('# The GitHub sweep needs the same cron secret (repo Settings > Secrets > Actions):');
  console.log(`grep '^BLUFF_AI_CRON_SECRET=' ~/.bluff-ai.env | cut -d= -f2- | gh secret set BLUFF_AI_CRON_SECRET`);
} else {
  console.log('Public addresses (safe to share):');
  console.log(
    `  Bluff AI guardian: ${privateKeyToAccount(env.BLUFF_AI_GUARDIAN_KEY).address}  <- send it a little tBNB for gas`,
  );
  console.log(`  Bluff AI contact:  ${privateKeyToAccount(env.BLUFF_AI_CONTACT_KEY).address}`);
  console.log(
    `  Pool helper:       ${privateKeyToAccount(env.POOL_HELPER_KEY).address}  <- send it a little tBNB for gas`,
  );
}
