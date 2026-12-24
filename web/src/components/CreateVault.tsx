"use client";

import { Bot, Check, ChevronLeft, Copy, Delete, EyeOff, Lock, MapPin, MessageSquareWarning, ShieldAlert, Sparkles, Users } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { isAddress, parseUnits, type PublicClient, zeroAddress } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

import { line, short } from "@/components/walletUi";
import { deriveSecret, duressProblem, packNote, pinProblem } from "@/lib/credential";
import { getFhevm } from "@/lib/fhe";
import { type LocationStatus, locationStatus, turnOffLocation, turnOnLocation } from "@/lib/location";
import { CHAIN, DECIMALS, FACTORY, FEES, TOKEN } from "@/lib/vault";
import { useFamilyInvite } from "@/components/FamilyInvite";
import { useBluffAi } from "@/lib/bluffai/client";
import { saveVaults, vaultsOf } from "@/lib/vaultList";
import { FACTORY_ABI } from "@/lib/factoryArtifact";

// Creates a vault from the browser with one signature. The vault's address is known beforehand, so both
// PINs, the pocket balance, the limits and the SOS note are encrypted for it here, and BluffFactory
// makes the vault and hands them over in the same transaction.
// One question per screen: real PIN, fake PIN and what it shows, people, limits, SOS.

type Step = "real" | "real2" | "fake" | "fake2" | "pocket" | "people" | "rules" | "note" | "run" | "ready";
type Wallet = {
  writeContract: (args: never) => Promise<`0x${string}`>;
  signMessage: (args: never) => Promise<`0x${string}`>;
};

const ROLES = ["Guardian 1", "Guardian 2", "Guardian 3", "Alert contact", "Recovery"] as const;
const HELPERS = "bluff.helpers.v1";

/** Testnet-only helper keys for a quick demo, kept on this device and never sent anywhere. */
function makeHelpers() {
  return ROLES.map(() => generatePrivateKey());
}

function saveHelpers(vault: string, keys: string[]) {
  try {
    const all = JSON.parse(window.localStorage.getItem(HELPERS) ?? "{}") as Record<string, string[]>;
    all[vault.toLowerCase()] = keys;
    window.localStorage.setItem(HELPERS, JSON.stringify(all));
  } catch {
    // storage blocked: the demo helpers last for this visit only
  }
}

function Field({
  label,
  value,
  onChange,
  error,
  placeholder,
  type = "text",
  inputMode,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  error?: string;
  placeholder?: string;
  type?: string;
  inputMode?: "numeric" | "decimal" | "text";
}) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="font-mono text-[11px] tracking-[.08em] text-dim">{label.toUpperCase()}</span>
      <input
        type={type}
        inputMode={inputMode}
        value={value}
        onChange={(e) => onChange(e.target.value.trim())}
        placeholder={placeholder}
        spellCheck={false}
        autoComplete="off"
        className={`rounded-xl border-[1.5px] bg-transparent px-3.5 py-3 font-mono text-sm outline-none ${
          error ? "border-alarm/70" : `${line} focus:border-chalk/60`
        }`}
      />
      {error && <span className="text-xs text-alarm">{error}</span>}
    </label>
  );
}

/* ---------- setup look: one question per screen ---------- */

function SetupFrame({
  children,
  onBack,
  step,
  tint = "felt",
}: {
  children: React.ReactNode;
  onBack?: () => void;
  step?: number;
  tint?: "felt" | "alarm";
}) {
  const glow = tint === "alarm" ? "rgb(229 72 60 / 0.22)" : "rgb(45 212 191 / 0.16)";
  return (
    <main className="grid min-h-dvh place-items-center bg-void px-3 py-6">
      <div
        className="flex min-h-[780px] w-full max-w-[400px] flex-col overflow-hidden rounded-[34px] border-[1.5px] border-chalk/15 bg-void-2 shadow-[0_40px_80px_rgba(0,0,0,.5)]"
        style={{ backgroundImage: `radial-gradient(120% 45% at 50% 0%, ${glow}, transparent 62%)` }}
      >
        <div className="flex flex-1 flex-col p-5 pb-6">
          {(onBack || step) && (
            <div className="flex items-center gap-3">
              {onBack ? (
                <button
                  type="button"
                  onClick={onBack}
                  aria-label="Back"
                  className="-ml-2 grid size-11 place-items-center rounded-full hover:bg-chalk/5"
                >
                  <ChevronLeft className="size-[22px]" aria-hidden="true" />
                </button>
              ) : (
                <span className="size-11" />
              )}
              {step && (
                <div className="mr-9 grid flex-1 grid-cols-5 gap-1.5" role="img" aria-label={`Step ${step} of 5`}>
                  {[1, 2, 3, 4, 5].map((i) => (
                    <span key={i} className={`h-1 rounded-full ${i <= step ? "bg-chalk" : "bg-chalk/15"}`} />
                  ))}
                </div>
              )}
            </div>
          )}
          {children}
        </div>
      </div>
    </main>
  );
}

function Title({ icon, title, sub }: { icon?: React.ReactNode; title: string; sub: string }) {
  return (
    <div className="flex flex-col items-center gap-2.5 pt-8 text-center">
      {icon}
      <h1 className="font-card text-[28px] leading-tight font-bold">{title}</h1>
      <p className="max-w-[330px] text-[15px] leading-relaxed text-dim">{sub}</p>
    </div>
  );
}

function Badge({ children, color, dot }: { children: React.ReactNode; color: string; dot?: boolean }) {
  return (
    <span className={`relative grid size-14 place-items-center rounded-[18px] text-void ${color}`} aria-hidden="true">
      {children}
      {dot && <span className="absolute -top-1 -right-1 size-3.5 rounded-full border-[3px] border-void-2 bg-alarm" />}
    </span>
  );
}

function GoldButton({ children, onClick, disabled }: { children: React.ReactNode; onClick?: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="h-14 w-full rounded-full bg-gold text-[17px] font-semibold text-void transition hover:brightness-105 disabled:cursor-not-allowed disabled:opacity-40"
    >
      {children}
    </button>
  );
}

/** The Bluff card: gold, striped B, red dot. */
function BluffCard({ className = "" }: { className?: string }) {
  return (
    <div
      className={`relative grid h-[134px] w-24 place-items-center rounded-[14px] bg-gold shadow-[0_20px_50px_rgba(240,185,11,.3)] ${className}`}
      aria-hidden="true"
    >
      <span className="striped-dark font-card text-[86px] leading-none font-bold">B</span>
      <span className="absolute right-3 bottom-3.5 size-2.5 rounded-full bg-alarm" />
    </div>
  );
}

/** Six dots and a keypad. Physical keyboards work too. */
function PinPad({ value, onChange, error }: { value: string; onChange: (v: string) => void; error?: string }) {
  const press = useCallback(
    (k: string) => {
      if (k === "del") onChange(value.slice(0, -1));
      else if (value.length < 6) onChange(value + k);
    },
    [value, onChange],
  );
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (/^\d$/u.test(e.key)) press(e.key);
      else if (e.key === "Backspace") press("del");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [press]);
  return (
    <>
      <div
        className={`flex justify-center gap-4 pt-9 ${error ? "pin-shake" : ""}`}
        aria-label={`${value.length} of 6 digits entered`}
        role="status"
      >
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <span
            key={i}
            className={`size-3.5 rounded-full ${
              i < value.length ? (error ? "bg-alarm" : "bg-chalk") : "border-[1.5px] border-chalk/35"
            }`}
          />
        ))}
      </div>
      <p className="h-6 pt-3 text-center text-sm text-alarm">{error}</p>
      <div className="mt-auto grid grid-cols-3 gap-x-3 gap-y-2 pt-4">
        {["1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", "del"].map((k, i) =>
          k === "" ? (
            <span key={i} />
          ) : (
            <button
              key={k}
              type="button"
              onClick={() => press(k)}
              aria-label={k === "del" ? "Delete" : k}
              className="grid h-16 place-items-center rounded-2xl text-[28px] font-medium hover:bg-chalk/5 active:bg-chalk/10"
            >
              {k === "del" ? <Delete className="size-6" aria-hidden="true" /> : k}
            </button>
          ),
        )}
      </div>
    </>
  );
}

const TAGS = ["Check my home", "I'm at work", "Call my family", "Track my phone"];
const DAY_PICKS = [50, 100, 250];

/** Three random amounts, small, middling and larger. The code is public, so fixed ones would give a fake balance away. */
function pocketPicks(): string[] {
  const random = crypto.getRandomValues(new Uint32Array(3));
  return [2000, 7000, 13_000].map((from, i) => {
    const cents = from + (random[i] % (i === 0 ? 4000 : i === 1 ? 5000 : 10_000));
    return (cents / 100).toFixed(2);
  });
}

export function CreateVault({
  owner,
  publicClient,
  walletClient,
  onDone,
  onCancel,
}: {
  owner: `0x${string}`;
  publicClient: PublicClient;
  walletClient: Wallet;
  onDone: (vault: `0x${string}`, name: string) => void;
  onCancel: () => void;
}) {
  const [step, setStep] = useState<Step>("real");
  const [people, setPeople] = useState<string[]>(["", "", "", "", ""]);
  const [helperKeys, setHelperKeys] = useState<string[]>();
  const [who, setWho] = useState<"demo" | "own">();
  const ai = useBluffAi();
  const [aiOff, setAiOff] = useState(false);
  // Bluff AI takes the Guardian 3 seat and joins as a second alert contact.
  const useAi = Boolean(ai?.enabled && ai.guardian && ai.contact) && !aiOff;
  const [capDay, setCapDay] = useState("100");
  const [capWindow, setCapWindow] = useState("500");
  const [customDay, setCustomDay] = useState(false);
  const [editWaits, setEditWaits] = useState(false);
  const [holdNewH, setHoldNewH] = useState("24");
  const [holdKnownH, setHoldKnownH] = useState("1");
  const [seasonDays, setSeasonDays] = useState("1");
  const [real, setReal] = useState("");
  const [real2, setReal2] = useState("");
  const [duress, setDuress] = useState("");
  const [duress2, setDuress2] = useState("");
  const [picks] = useState(pocketPicks);
  const [pocket, setPocket] = useState(picks[1]);
  const [customPocket, setCustomPocket] = useState(false);
  const [pinError, setPinError] = useState<string>();
  const [note, setNote] = useState("I'm being forced to pay. Call the police.");
  const [name, setName] = useState("My wallet");
  const [place, setPlace] = useState<LocationStatus>("off");
  const [asking, setAsking] = useState(false);
  useEffect(() => {
    if (step === "note") void locationStatus().then(setPlace);
  }, [step]);
  const [done, setDone] = useState(0); // steps finished: 0..2
  const [running, setRunning] = useState(false);
  const [vaultAddr, setVaultAddr] = useState<`0x${string}`>();
  const invite = useFamilyInvite(vaultAddr, owner, walletClient);

  /* ---- validation ---- */
  const roles = useAi ? people.map((p, i) => (i === 2 ? ai!.guardian! : p)) : people;
  const lower = [...roles, ...(useAi ? [ai!.contact!] : [])].map((p) => p.toLowerCase());
  const peopleErrors = roles.map((p, i) => {
    if (!p) return undefined;
    if (!isAddress(p)) return "Not an address";
    if (p.toLowerCase() === owner.toLowerCase()) return "Can't be your own wallet";
    if (lower.indexOf(lower[i]) !== i) return "Each person needs a different address";
    return undefined;
  });
  const peopleOk = roles.every((p) => p) && peopleErrors.every((e) => !e);

  const num = (v: string) => (/^\d+$/u.test(v) ? Number(v) : NaN);
  const rulesError = (() => {
    const [d, w, n, k, s] = [capDay, capWindow, holdNewH, holdKnownH, seasonDays].map(num);
    if (![d, w, n, k, s].every((x) => Number.isFinite(x) && x > 0)) return "Use whole numbers above zero.";
    if (w < d) return "The 30-day limit can't be below the daily limit.";
    if (n < 24 || n > 168) return "New addresses wait 24 to 168 hours.";
    if (k < 1 || k > n) return "Known addresses wait at least 1 hour, and no longer than new ones.";
    if (s < 1 || s > 90) return "An address becomes known after 1 to 90 days.";
    return undefined;
  })();

  // The vault answers a mistyped PIN with a random amount under 268.43, so the pocket stays in that range.
  const pocketOk = /^\d{1,3}(\.\d{1,2})?$/u.test(pocket) && Number(pocket) > 0 && Number(pocket) <= 250;

  const placeOn = place === "on" || place === "no-signal";
  const noteBytes = new TextEncoder().encode(note).length;
  const noteOk = note.trim().length > 0 && noteBytes <= 128 && name.length > 0;

  const fillHelpers = () => {
    const keys = makeHelpers();
    setHelperKeys(keys);
    setPeople(keys.map((k) => privateKeyToAccount(k as `0x${string}`).address));
  };
  const pickWho = (w: "demo" | "own") => {
    setWho(w);
    if (w === "demo") fillHelpers();
    else {
      setHelperKeys(undefined);
      setPeople(["", "", "", "", ""]);
    }
  };
  const pickDay = (d: number) => {
    setCustomDay(false);
    setCapDay(String(d));
    setCapWindow(String(d * 5));
  };

  /* ---- PIN steps: each moves on by itself at six digits ---- */
  const typePin = (v: string) => {
    setPinError(undefined);
    const later = (fn: () => void) => window.setTimeout(fn, 160);
    if (step === "real") {
      setReal(v);
      if (v.length === 6) {
        const p = pinProblem(v);
        if (p) return later(() => (setPinError(`Try another: ${p}.`), setReal("")));
        later(() => setStep("real2"));
      }
    } else if (step === "real2") {
      setReal2(v);
      if (v.length === 6) {
        if (v !== real) return later(() => (setPinError("Doesn't match. Try again."), setReal2("")));
        later(() => setStep("fake"));
      }
    } else if (step === "fake") {
      setDuress(v);
      if (v.length === 6) {
        const p = duressProblem(real, v);
        if (p) return later(() => (setPinError(`Try another: ${p}.`), setDuress("")));
        later(() => setStep("fake2"));
      }
    } else if (step === "fake2") {
      setDuress2(v);
      if (v.length === 6) {
        if (v !== duress) return later(() => (setPinError("Doesn't match. Try again."), setDuress2("")));
        later(() => setStep("pocket"));
      }
    }
  };

  /* ---- one transaction ---- */
  const run = async () => {
    setStep("run");
    setRunning(true);
    setDone(0);
    try {
      const [g1, g2, g3, contact, recovery] = roles as `0x${string}`[];
      const hours = (h: string) => BigInt(num(h) * 3600);
      const usd = (v: string) => parseUnits(v, DECIMALS);
      const salt = generatePrivateKey(); // any 32 random bytes
      const vault = await publicClient.readContract({
        address: FACTORY,
        abi: FACTORY_ABI,
        functionName: "vaultOf",
        args: [owner, salt],
      });
      const fhevm = await getFhevm(publicClient);
      const enc = await fhevm.encryptValues({
        values: [
          { type: "euint256", value: await deriveSecret(real, CHAIN.id, vault) },
          { type: "euint256", value: await deriveSecret(duress, CHAIN.id, vault) },
          { type: "euint64", value: usd(pocket) },
          { type: "euint64", value: usd(capDay) },
          { type: "euint64", value: usd(capWindow) },
          ...packNote(note).map((value) => ({ type: "euint256" as const, value })),
        ],
        contractAddress: vault,
        userAddress: FACTORY, // the factory is the one that hands them to the vault
      });
      const [verifier, decoyVerifier, pocketIn, capDayIn, capWindowIn, ...words] =
        enc.encryptedValues as unknown as `0x${string}`[];
      setDone(1);

      const hash = await walletClient.writeContract({
        address: FACTORY,
        abi: FACTORY_ABI,
        functionName: "create",
        args: [
          {
            token: TOKEN,
            owner: zeroAddress, // filled in by the factory, like the registry
            guardians: [g1, g2, g3],
            recovery,
            holdNew: hours(holdNewH),
            holdSeasoned: hours(holdKnownH),
            seasoning: BigInt(num(seasonDays) * 86_400),
            contacts: useAi ? [contact, ai!.contact!] : [contact],
            registry: zeroAddress,
          },
          {
            verifier,
            decoyVerifier,
            pocket: pocketIn,
            capDay: capDayIn,
            capWindow: capWindowIn,
            note: words,
            proof: enc.inputProof,
          },
          salt,
        ],
        chain: CHAIN,
        ...FEES,
      } as never);
      const receipt = await publicClient.waitForTransactionReceipt({ hash });
      if (receipt.status !== "success") throw new Error("The wallet wasn't created");
      if (helperKeys) saveHelpers(vault, helperKeys);
      for (const clear of [setReal, setReal2, setDuress, setDuress2]) clear("");
      setVaultAddr(vault);
      setDone(2);
      // Keep it in this device's list now, so leaving the ready screen loses nothing.
      saveVaults(owner, [...vaultsOf(owner).filter((x) => x.address.toLowerCase() !== vault.toLowerCase()), { address: vault, name }]);
      setStep("ready");
    } catch (e) {
      console.error("[create]", e);
      const msg = (e as Error).message.split("\n")[0] ?? "Something went wrong";
      toast.error(/rejected|denied/iu.test(msg) ? "Cancelled in wallet" : msg.slice(0, 160));
    } finally {
      setRunning(false);
    }
  };

  /* ---- screens ---- */
  const go = (to: Step) => () => {
    setPinError(undefined);
    setStep(to);
  };

  if (step === "real" || step === "real2" || step === "fake" || step === "fake2") {
    const isFake = step === "fake" || step === "fake2";
    const again = step === "real2" || step === "fake2";
    const value = { real, real2, fake: duress, fake2: duress2 }[step];
    const backTo: Record<typeof step, () => void> = {
      real: onCancel,
      real2: () => (setReal(""), setReal2(""), go("real")()),
      fake: () => (setReal(""), setReal2(""), go("real")()),
      fake2: () => (setDuress(""), setDuress2(""), go("fake")()),
    };
    return (
      <SetupFrame onBack={backTo[step]} step={isFake ? 2 : 1} tint={isFake ? "alarm" : "felt"}>
        <Title
          icon={
            isFake ? (
              <Badge color="bg-gold" dot>
                <ShieldAlert className="size-6" />
              </Badge>
            ) : (
              <Badge color="bg-chalk">
                <Lock className="size-6" />
              </Badge>
            )
          }
          title={again ? "Enter it again" : isFake ? "Now a fake PIN" : "Set your real PIN"}
          sub={
            again
              ? "Just to be sure."
              : isFake
                ? "If you're ever forced to pay, type this one. It sends money and silently alerts your people."
                : "The one you use every day. Never stored on your phone."
          }
        />
        <PinPad value={value} onChange={typePin} error={pinError} />
        {isFake && !again && (
          <p className="pt-2 text-center font-mono text-[11px] text-dim">Looks the same on-chain as your real PIN</p>
        )}
      </SetupFrame>
    );
  }

  if (step === "pocket") {
    const pick = (on: boolean) =>
      `h-11 rounded-full border-[1.5px] text-[15px] font-semibold ${
        on ? "border-gold bg-gold text-void" : "border-chalk/15 hover:border-chalk/35"
      }`;
    return (
      <SetupFrame onBack={() => (setDuress(""), setDuress2(""), go("fake")())} step={2} tint="alarm">
        <Title
          icon={
            <Badge color="bg-gold" dot>
              <EyeOff className="size-6" />
            </Badge>
          }
          title="What should it show?"
          sub="If someone makes you open your balance, your fake PIN shows this instead and raises your alarm."
        />
        <div className="flex flex-col items-center gap-1 pt-9">
          <span className="font-card text-[64px] leading-none font-bold tracking-tight text-gold">{pocket || "0"}</span>
          <span className="font-mono text-[13px] text-dim">cUSDC, with the fake PIN</span>
        </div>
        <div className="grid grid-cols-4 gap-2 pt-8">
          {picks.map((v) => (
            <button
              key={v}
              type="button"
              onClick={() => (setCustomPocket(false), setPocket(v))}
              aria-pressed={!customPocket && pocket === v}
              className={pick(!customPocket && pocket === v)}
            >
              {v}
            </button>
          ))}
          <button
            type="button"
            onClick={() => setCustomPocket(true)}
            aria-pressed={customPocket}
            className={pick(customPocket)}
          >
            Custom
          </button>
        </div>
        {customPocket && (
          <div className="pt-4">
            <Field
              label="Amount"
              value={pocket}
              onChange={setPocket}
              inputMode="decimal"
              error={pocketOk ? undefined : "Up to 250, like 84.20"}
            />
          </div>
        )}
        <p className="pt-5 text-center text-sm text-dim">Believable, and less than you plan to keep here.</p>
        <div className="mt-auto pt-6">
          <GoldButton onClick={go("people")} disabled={!pocketOk}>
            Next
          </GoldButton>
        </div>
      </SetupFrame>
    );
  }

  if (step === "people") {
    const option = (w: "demo" | "own", icon: React.ReactNode, title: string, sub: string) => (
      <button
        type="button"
        onClick={() => pickWho(w)}
        aria-pressed={who === w}
        className={`flex w-full items-center gap-3.5 rounded-[20px] border-2 bg-void p-4 text-left ${
          who === w ? "border-gold" : "border-chalk/10 hover:border-chalk/25"
        }`}
      >
        <span className="grid size-11 shrink-0 place-items-center rounded-[14px] bg-chalk/5" aria-hidden="true">
          {icon}
        </span>
        <span className="flex flex-1 flex-col gap-0.5">
          <span className="font-semibold">{title}</span>
          <span className="text-[13px] text-dim">{sub}</span>
        </span>
        <span
          className={`size-[22px] shrink-0 rounded-full ${who === w ? "border-[7px] border-gold" : "border-2 border-chalk/35"}`}
          aria-hidden="true"
        />
      </button>
    );
    return (
      <SetupFrame onBack={go("pocket")} step={3}>
        <div className="relative mx-auto mt-6 h-[110px] w-[200px]" aria-hidden="true">
          <span className="absolute top-1 left-[76px] h-[64px] w-[46px] rotate-6 rounded-[9px] bg-gold" />
          {[
            ["G1", "left-2.5 top-[52px] bg-teal"],
            ["G2", "left-[77px] top-[64px] bg-chalk"],
            ["G3", "left-[144px] top-[52px] bg-teal"],
          ].map(([g, c]) => (
            <span
              key={g}
              className={`absolute grid size-[46px] place-items-center rounded-full border-4 border-void-2 font-mono text-sm font-bold text-void ${c}`}
            >
              {g}
            </span>
          ))}
        </div>
        <Title title="Who has your back?" sub="2 of 3 guardians can freeze a forced send." />
        <div className="flex flex-col gap-3 pt-6">
          {option(
            "demo",
            <Sparkles className="size-[22px] text-gold" />,
            "Demo helpers",
            "For trying it out. Anyone with this phone can see the alarm.",
          )}
          {option("own", <Users className="size-[22px] text-teal" />, "My own people", "3 guardians, 1 alert contact, 1 recovery.")}
          {who === "own" && (
            <div className="flex flex-col gap-3 pt-1">
              <p className="px-1 font-mono text-[11px] leading-relaxed text-dim">
                Pick people who&apos;d be out of reach if you&apos;re forced.
              </p>
              {ROLES.map((role, i) =>
                useAi && i === 2 ? (
                  <p key={role} className="px-1 text-sm text-dim">
                    Guardian 3 · <span className="text-chalk">Bluff AI</span>
                  </p>
                ) : (
                  <Field
                    key={role}
                    label={role}
                    value={people[i]}
                    placeholder="0x…"
                    error={peopleErrors[i]}
                    onChange={(v) => setPeople((p) => p.map((x, j) => (j === i ? v : x)))}
                  />
                ),
              )}
            </div>
          )}
        </div>
        {ai?.enabled && (
          <button
            type="button"
            role="switch"
            aria-checked={useAi}
            onClick={() => setAiOff((o) => !o)}
            className={`mt-3 flex w-full items-center gap-3.5 rounded-[20px] border-2 bg-void p-4 text-left ${
              useAi ? "border-teal/60" : "border-chalk/10 hover:border-chalk/25"
            }`}
          >
            <span className="grid size-11 shrink-0 place-items-center rounded-[14px] bg-chalk/5" aria-hidden="true">
              <Bot className="size-[22px] text-teal" />
            </span>
            <span className="flex flex-1 flex-col gap-0.5">
              <span className="font-semibold">Bluff AI</span>
              <span className="text-[13px] text-dim">Texts your family if you&apos;re forced. Never moves money.</span>
            </span>
            <span className={`relative h-7 w-12 shrink-0 rounded-full transition ${useAi ? "bg-teal" : "bg-chalk/15"}`} aria-hidden="true">
              <span className={`absolute top-1 size-5 rounded-full bg-void transition-all ${useAi ? "left-6" : "left-1"}`} />
            </span>
          </button>
        )}
        <div className="mt-auto pt-6">
          <GoldButton onClick={go("rules")} disabled={!peopleOk}>
            Next
          </GoldButton>
        </div>
      </SetupFrame>
    );
  }

  if (step === "rules") {
    const summary = (k: string, v: string, last?: boolean) => (
      <div className={`flex h-12 items-center justify-between ${last ? "" : `border-b ${line}`}`}>
        <span className="text-[15px] text-dim">{k}</span>
        <span className="font-semibold">{v}</span>
      </div>
    );
    return (
      <SetupFrame onBack={go("people")} step={4}>
        <Title title="Set your daily limit" sub="Even under pressure, nobody can take more." />
        <div className="flex flex-col items-center gap-1 pt-8">
          <span className="font-card text-[72px] leading-none font-bold tracking-tight text-gold">{capDay || "0"}</span>
          <span className="font-mono text-[13px] text-dim">cUSDC per day</span>
        </div>
        <div className="grid grid-cols-4 gap-2 pt-7">
          {DAY_PICKS.map((d) => {
            const on = !customDay && capDay === String(d);
            return (
              <button
                key={d}
                type="button"
                onClick={() => pickDay(d)}
                aria-pressed={on}
                className={`h-11 rounded-full border-[1.5px] text-[15px] font-semibold ${
                  on ? "border-gold bg-gold text-void" : "border-chalk/15 hover:border-chalk/35"
                }`}
              >
                {d}
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => setCustomDay(true)}
            aria-pressed={customDay}
            className={`h-11 rounded-full border-[1.5px] text-[15px] font-semibold ${
              customDay ? "border-gold text-gold" : "border-chalk/15 hover:border-chalk/35"
            }`}
          >
            Custom
          </button>
        </div>
        {customDay && (
          <div className="grid grid-cols-2 gap-3 pt-4">
            <Field label="Daily limit" value={capDay} onChange={setCapDay} inputMode="numeric" />
            <Field label="30-day limit" value={capWindow} onChange={setCapWindow} inputMode="numeric" />
          </div>
        )}
        {editWaits ? (
          <div className="grid grid-cols-2 gap-3 pt-5">
            <Field label="New address wait (h)" value={holdNewH} onChange={setHoldNewH} inputMode="numeric" />
            <Field label="Known address wait (h)" value={holdKnownH} onChange={setHoldKnownH} inputMode="numeric" />
            <Field label="Known after (days)" value={seasonDays} onChange={setSeasonDays} inputMode="numeric" />
          </div>
        ) : (
          <>
            <div className="mt-6 rounded-[20px] bg-void px-4 py-1">
              {summary("30-day limit", `${capWindow || "0"} cUSDC`)}
              {summary("New address waits", `${holdNewH} h`)}
              {summary("Known address waits", `${holdKnownH} h`, true)}
            </div>
            <button
              type="button"
              onClick={() => setEditWaits(true)}
              className="self-center p-3 text-sm text-dim underline underline-offset-4 hover:text-chalk"
            >
              Change waits
            </button>
          </>
        )}
        {rulesError && <p className="pt-3 text-center text-sm text-alarm">{rulesError}</p>}
        <div className="mt-auto pt-6">
          <GoldButton onClick={go("note")} disabled={Boolean(rulesError)}>
            Next
          </GoldButton>
        </div>
      </SetupFrame>
    );
  }

  if (step === "note") {
    return (
      <SetupFrame onBack={go("rules")} step={5} tint="alarm">
        <Title
          icon={
            <Badge color="bg-alarm">
              <MessageSquareWarning className="size-6" />
            </Badge>
          }
          title="Your silent SOS"
          sub="Sent with the alarm. Only your alert contact can read it."
        />
        <label className="flex flex-col gap-2 pt-7">
          <span className="font-mono text-[11px] tracking-[.08em] text-dim">MESSAGE</span>
          <textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={3}
            className={`resize-none rounded-[18px] border-[1.5px] bg-void px-4 py-3.5 text-base leading-relaxed outline-none ${
              noteBytes > 128 ? "border-alarm/70" : `${line} focus:border-chalk/60`
            }`}
          />
          <span className={`text-right font-mono text-[11px] ${noteBytes > 128 ? "text-alarm" : "text-dim"}`}>
            {noteBytes}/128
          </span>
        </label>
        <div className="flex flex-wrap gap-2">
          {TAGS.map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setNote((n) => `${n.trim()} ${t}.`.trim())}
              className="h-10 rounded-full border-[1.5px] border-chalk/15 px-3.5 text-sm font-medium hover:border-gold"
            >
              + {t}
            </button>
          ))}
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={placeOn}
          disabled={asking}
          onClick={() => {
            if (placeOn) return setPlace(turnOffLocation());
            setAsking(true);
            void turnOnLocation()
              .then(setPlace)
              .finally(() => setAsking(false));
          }}
          className={`mt-5 flex w-full items-center gap-3.5 rounded-[20px] border-2 bg-void p-4 text-left ${
            placeOn ? "border-teal/60" : "border-chalk/10 hover:border-chalk/25"
          }`}
        >
          <span className="grid size-11 shrink-0 place-items-center rounded-[14px] bg-chalk/5" aria-hidden="true">
            <MapPin className="size-[22px] text-teal" />
          </span>
          <span className="flex flex-1 flex-col gap-0.5">
            <span className="font-semibold">Send my location</span>
            <span className={`min-h-[39px] text-[13px] ${place === "blocked" && !asking ? "text-alarm" : "text-dim"}`} aria-live="polite">
              {asking
                ? "Finding you…"
                : place === "blocked"
                  ? "Blocked. Allow it in your browser."
                  : place === "no-signal"
                    ? "Allowed, but no signal yet."
                    : placeOn
                      ? "On. It won't ask again."
                      : "Allow it now, so it never asks when you're forced."}
            </span>
          </span>
          <span className={`relative h-7 w-12 shrink-0 rounded-full transition ${placeOn ? "bg-teal" : "bg-chalk/15"}`} aria-hidden="true">
            <span className={`absolute top-1 size-5 rounded-full bg-void transition-all ${placeOn ? "left-6" : "left-1"}`} />
          </span>
        </button>
        <div className="pt-5">
          <Field label="Name on this device" value={name} onChange={setName} />
        </div>
        <div className="mt-auto pt-6">
          <GoldButton onClick={run} disabled={!noteOk}>
            Create wallet
          </GoldButton>
        </div>
      </SetupFrame>
    );
  }

  if (step === "ready" && vaultAddr) {
    const link = `${window.location.origin}/guardian?vault=${vaultAddr}`;
    const copy = async (text: string, msg: string) => {
      try {
        await navigator.clipboard.writeText(text);
        toast.success(msg);
      } catch {
        toast.error("Couldn't copy");
      }
    };
    const stat = (v: string, k: string, teal?: boolean) => (
      <div className="flex flex-col items-center gap-1 rounded-2xl bg-void px-1.5 py-3.5">
        <span className={`text-[17px] font-semibold ${teal ? "text-teal" : ""}`}>{v}</span>
        <span className="text-xs text-dim">{k}</span>
      </div>
    );
    return (
      <SetupFrame>
        <div className="flex flex-1 flex-col justify-center pt-6">
          <h1 className="text-center font-card text-[34px] leading-[1.08] font-bold">
            Your poker face
            <br />
            is ready.
          </h1>
          <div className="flex flex-col items-center gap-2.5 pt-9">
            <div className="setup-pop relative h-[120px] w-[120px]" aria-hidden="true">
              <span className="absolute top-2.5 left-[22px] h-[90px] w-16 -rotate-[10deg] rounded-[11px] bg-chalk" />
              <span className="absolute top-2.5 left-[38px] grid h-[90px] w-16 rotate-[8deg] place-items-center rounded-[11px] bg-gold font-card text-[40px] font-bold text-void">
                B
              </span>
              <span className="absolute -bottom-1 left-[44px] grid size-[34px] place-items-center rounded-full border-4 border-void-2 bg-teal text-void">
                <Check className="size-4" strokeWidth={3} />
              </span>
            </div>
            <span className="pt-2 text-[22px] font-semibold">{name}</span>
            <button
              type="button"
              onClick={() => copy(vaultAddr, "Address copied")}
              aria-label={`Copy address ${short(vaultAddr)}`}
              className="flex h-9 items-center gap-2 rounded-full bg-void px-3.5 font-mono text-[13px] text-dim hover:text-chalk"
            >
              {short(vaultAddr)}
              <Copy className="size-3.5" aria-hidden="true" />
            </button>
          </div>
          <div className="grid grid-cols-3 gap-2 pt-7">
            {stat(capDay, "per day")}
            {stat("3", "guardians")}
            {stat("Sealed", "SOS", true)}
          </div>
        </div>
        <div className="flex flex-col gap-2.5 pt-6">
          <GoldButton onClick={() => onDone(vaultAddr, name)}>Open wallet</GoldButton>
          <button
            type="button"
            onClick={() => copy(link, "Guardian link copied")}
            className="h-14 w-full rounded-full bg-void font-semibold hover:bg-chalk/5"
          >
            Copy guardian link
          </button>
          {useAi && (
            <button
              type="button"
              onClick={invite.press}
              disabled={invite.busy}
              className="h-14 w-full rounded-full bg-void font-semibold hover:bg-chalk/5 disabled:opacity-50"
            >
              {invite.busy ? "Sign in your wallet…" : invite.ready ? "Share the Telegram invite" : "Invite family on Telegram"}
            </button>
          )}
          <p className="pt-1 text-center text-xs text-dim">Your wallet won&apos;t show these. Find them later on the Guardian page.</p>
        </div>
      </SetupFrame>
    );
  }

  const items = ["Seal your secrets", "Create your wallet"];
  return (
    <SetupFrame>
      <div className="flex flex-1 items-center justify-center pt-6" aria-hidden="true">
        <div className="relative grid size-[240px] place-items-center">
          <span className="setup-ring absolute inset-0 rounded-[64px] border-2 border-teal/45" />
          <span className="setup-ring setup-ring-2 absolute inset-0 rounded-[64px] border-2 border-teal/45" />
          <span className="setup-ring setup-ring-3 absolute inset-0 rounded-[64px] border-2 border-gold/40" />
          <span className="absolute inset-10 rounded-[44px] border-2 border-teal/30" />
          <BluffCard className={running ? "setup-deal" : ""} />
        </div>
      </div>
      <div className="flex flex-col items-center gap-2 text-center">
        <h1 className="font-card text-[30px] font-bold">{running ? "Dealing your wallet…" : "Paused"}</h1>
        <p className="text-[15px] text-dim">
          {running ? "One confirmation in your wallet app." : "Nothing was created. Your answers are still here."}
        </p>
      </div>
      <div className="mt-7 flex flex-col gap-3.5 rounded-[20px] bg-void p-4" role="status">
        {items.map((label, i) => {
          const state = i < done ? "done" : i === done && running ? "now" : "wait";
          return (
            <div key={label} className="flex items-center gap-3.5">
              {state === "done" ? (
                <span className="grid size-[30px] place-items-center rounded-full bg-teal text-void">
                  <Check className="size-4" strokeWidth={3} aria-hidden="true" />
                </span>
              ) : state === "now" ? (
                <span className="size-[30px] animate-spin rounded-full border-[3px] border-chalk/15 border-t-gold" />
              ) : (
                <span className="grid size-[30px] place-items-center rounded-full border-[1.5px] border-chalk/15 font-mono text-xs text-dim">
                  {i + 1}
                </span>
              )}
              <span className={`flex-1 ${state === "wait" ? "text-dim" : state === "now" ? "font-semibold" : ""}`}>{label}</span>
              {state === "done" && <span className="font-mono text-xs text-dim">Done</span>}
              {state === "now" && <span className="font-mono text-xs text-gold">{i + 1} / 2</span>}
            </div>
          );
        })}
      </div>
      {!running && done < 2 && (
        <div className="flex flex-col gap-2.5 pt-5">
          <GoldButton onClick={run}>Try again</GoldButton>
          <button type="button" onClick={go("note")} className="h-12 text-sm text-dim hover:text-chalk">
            Back
          </button>
        </div>
      )}
    </SetupFrame>
  );
}
