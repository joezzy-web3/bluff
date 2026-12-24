// Bluff AI's helper on Cloudflare. Two jobs:
//   1. A small store: answers the few Redis commands Bluff AI uses, in Upstash's REST format, so
//      the site needs no change (UPSTASH_REDIS_REST_URL points here).
//   2. A timer: every 5 minutes it asks the site to check the vaults it watches.
// It holds no wallet key and can't read alarms. Family chat IDs reach it already encrypted.
import { DurableObject } from 'cloudflare:workers';

/** One object holds everything, so commands run one at a time: a "first time only" claim is safe. */
export class Store extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL, expires INTEGER)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS members (key TEXT, member TEXT, PRIMARY KEY (key, member))');
  }

  run([name, ...args]) {
    const now = Date.now();
    const [key, value, ...options] = args.map(String);
    const q = (text, ...values) => this.sql.exec(text, ...values).toArray();
    q('DELETE FROM kv WHERE expires <= ?', now);
    switch (String(name).toUpperCase()) {
      case 'PING':
        return 'PONG';
      case 'GET':
        return q('SELECT value FROM kv WHERE key = ?', key)[0]?.value ?? null;
      case 'SET': {
        const flags = options.map((o) => o.toUpperCase());
        const seconds = flags.includes('EX') ? Number(options[flags.indexOf('EX') + 1]) : undefined;
        if (seconds !== undefined && !(seconds > 0)) throw new Error('bad EX');
        if (flags.includes('NX') && q('SELECT 1 FROM kv WHERE key = ?', key).length > 0) return null;
        q('INSERT OR REPLACE INTO kv VALUES (?, ?, ?)', key, value, seconds ? now + seconds * 1000 : null);
        return 'OK';
      }
      case 'DEL': {
        const found = q('DELETE FROM kv WHERE key = ? RETURNING key', key).length;
        return found + (q('DELETE FROM members WHERE key = ? RETURNING key', key).length > 0 ? 1 : 0);
      }
      case 'SADD':
        return [value, ...options].filter(
          (m) => q('INSERT OR IGNORE INTO members VALUES (?, ?) RETURNING member', key, m).length > 0,
        ).length;
      case 'SREM':
        return [value, ...options].filter(
          (m) => q('DELETE FROM members WHERE key = ? AND member = ? RETURNING member', key, m).length > 0,
        ).length;
      case 'SMEMBERS':
        return q('SELECT member FROM members WHERE key = ?', key).map((r) => r.member);
      default:
        throw new Error('unsupported command');
    }
  }
}

/** Compares secrets without leaking, through timing, how much of a guess was right. */
async function matches(given, secret) {
  if (!secret) return false;
  const hash = (text) => crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return crypto.subtle.timingSafeEqual(await hash(given), await hash(secret));
}

export default {
  async fetch(request, env) {
    if (!(await matches(request.headers.get('authorization') ?? '', env.STORE_TOKEN && `Bearer ${env.STORE_TOKEN}`)))
      return Response.json({ error: 'unauthorized' }, { status: 401 });
    const command = await request.json().catch(() => undefined);
    if (request.method !== 'POST' || !Array.isArray(command) || command.length === 0)
      return Response.json({ error: 'send one command as a JSON array' }, { status: 400 });
    try {
      return Response.json({ result: await env.STORE.getByName('bluff-ai').run(command) });
    } catch (e) {
      return Response.json({ error: e.message }, { status: 400 });
    }
  },

  async scheduled(_event, env) {
    const res = await fetch(`${env.SITE}/api/bluff-ai/sweep`, {
      headers: { authorization: `Bearer ${env.CRON_SECRET}` },
      signal: AbortSignal.timeout(90_000),
    });
    console.log('sweep', res.status, await res.text());
    if (!res.ok) throw new Error(`sweep answered ${String(res.status)}`);
  },
};
