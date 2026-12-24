// Where the phone is, for the alarm. The browser may only ask for permission while the owner is calm: in
// setup, or on the owner's Guardian page. A send or a balance look never brings up that question, because
// somebody may be standing over them. The place stays in this tab until a look or a send encrypts it.

export type Place = { lat: number; lon: number };
export type LocationStatus = "on" | "off" | "blocked" | "no-signal";

const CHOICE = "bluff.place.v1";
/** "on-unsure": allowed, in a browser (some wallet apps) whose permission check doesn't say so. */
type Choice = "on" | "on-unsure" | "off";
const KEEP_MS = 30 * 60_000; // a place this old still beats none

let last: (Place & { at: number }) | undefined;
let finding: Promise<Place> | undefined;

function choice(): Choice | undefined {
  try {
    return (window.localStorage.getItem(CHOICE) as Choice | null) ?? undefined;
  } catch {
    return undefined;
  }
}
function choose(c: Choice) {
  try {
    window.localStorage.setItem(CHOICE, c);
  } catch {
    // storage blocked: the browser's own permission still counts
  }
}

async function permission(): Promise<PermissionState | undefined> {
  try {
    return (await navigator.permissions.query({ name: "geolocation" })).state;
  } catch {
    return undefined;
  }
}

/** True when asking for the place can't bring up a question. */
async function allowed(): Promise<boolean> {
  if (typeof navigator === "undefined" || !("geolocation" in navigator)) return false;
  const c = choice();
  if (c === "off") return false;
  return c === "on-unsure" || (await permission()) === "granted";
}

/** One search at a time: a send joins the one that started when the wallet opened. */
function find(): Promise<Place> {
  finding ??= new Promise<Place>((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        last = { lat: coords.latitude, lon: coords.longitude, at: Date.now() };
        resolve(last);
      },
      reject,
      { timeout: 30_000, maximumAge: 60_000 },
    );
  }).finally(() => {
    finding = undefined;
  });
  return finding;
}

/** Called when the wallet opens or comes back into view, so the place is ready before it's needed. */
export async function warmLocation(): Promise<void> {
  if (await allowed()) await find().catch(() => undefined);
}

/** The place now, or the last one from the past half hour if the phone is slow, or none. Never asks. */
export async function locate(waitMs = 4500): Promise<Place | undefined> {
  if (!(await allowed())) return undefined;
  const slow = new Promise<undefined>((r) => setTimeout(r, waitMs));
  const now = await Promise.race([find().catch(() => undefined), slow]);
  if (now) return { lat: now.lat, lon: now.lon };
  return last && Date.now() - last.at < KEEP_MS ? { lat: last.lat, lon: last.lon } : undefined;
}

/** From a tap, at a calm moment: the browser asks here. */
export async function turnOnLocation(): Promise<LocationStatus> {
  if (typeof navigator === "undefined" || !("geolocation" in navigator)) return "blocked";
  const outcome = await find().then(
    () => "on" as const,
    (e: { code?: number }) => (e.code === 1 ? ("blocked" as const) : ("no-signal" as const)),
  );
  if (outcome !== "blocked") choose((await permission()) === "granted" ? "on" : "on-unsure");
  return outcome;
}

export function turnOffLocation(): LocationStatus {
  choose("off");
  last = undefined;
  return "off";
}

export async function locationStatus(): Promise<LocationStatus> {
  if (await allowed()) return "on";
  return choice() !== "off" && (await permission()) === "denied" ? "blocked" : "off";
}
