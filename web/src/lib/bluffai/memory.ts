// The few Redis commands Bluff AI uses, kept in this process. For a developer's machine only: it forgets on
// a restart, and two servers wouldn't share it. Same rules as the real store, expiry included.

export function memoryStore(now: () => number = Date.now) {
  const data = new Map<string, { value: string | Set<string>; until?: number }>();
  const live = (key: string) => {
    const entry = data.get(key);
    if (entry?.until !== undefined && entry.until <= now()) {
      data.delete(key);
      return undefined;
    }
    return entry;
  };
  const members = (key: string) => {
    const value = live(key)?.value;
    if (value instanceof Set) return value;
    const set = new Set<string>();
    data.set(key, { value: set });
    return set;
  };

  return (cmd: readonly (string | number)[]): unknown => {
    const [op, key, ...rest] = cmd.map(String);
    switch (op) {
      case "SADD":
        rest.forEach((m) => members(key).add(m));
        return 1;
      case "SREM":
        rest.forEach((m) => members(key).delete(m));
        return 1;
      case "SMEMBERS":
        return [...members(key)];
      case "SET": {
        // NX: only if absent; returns null when it already existed.
        if (rest.includes("NX", 1) && live(key)) return null;
        const ex = rest.indexOf("EX", 1);
        data.set(key, { value: rest[0], until: ex > 0 ? now() + Number(rest[ex + 1]) * 1000 : undefined });
        return "OK";
      }
      case "GET": {
        const value = live(key)?.value;
        return typeof value === "string" ? value : null;
      }
      case "DEL":
        return live(key) && data.delete(key) ? 1 : 0;
      default:
        throw new Error(`unsupported ${op}`);
    }
  };
}
