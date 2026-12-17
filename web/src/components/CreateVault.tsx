"use client";

import { Check, Loader2, Sparkles } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { isAddress, type PublicClient } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

import { Button, Frame, line, Row, short, SubHeader } from "@/components/walletUi";
import { deriveSecret, duressProblem, packNote, pinProblem } from "@/lib/credential";
import { getFhevm } from "@/lib/fhe";
import { CHAIN, FEES, REGISTRY, TOKEN, VAULT_ABI } from "@/lib/vault";
import { VAULT_ARTIFACT_ABI, VAULT_BYTECODE } from "@/lib/vaultArtifact";

// Creates a vault from the browser: deploy, then setup (encrypted PIN secret and limits), then the
// encrypted SOS note. The same three steps as the setup script, signed by the connected wallet.

type Step = "people" | "rules" | "pins" | "note" | "run";
type Wallet = {
  deployContract: (args: never) => Promise<`0x${string}`>;
  writeContract: (args: never) => Promise<`0x${string}`>;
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
  const [step, setStep] = useState<Step>("people");
  const [people, setPeople] = useState<string[]>(["", "", "", "", ""]);
  const [helperKeys, setHelperKeys] = useState<string[]>();
  const [capDay, setCapDay] = useState("100");
  const [capWindow, setCapWindow] = useState("500");
  const [holdNewH, setHoldNewH] = useState("24");
  const [holdKnownH, setHoldKnownH] = useState("1");
  const [seasonDays, setSeasonDays] = useState("1");
  const [real, setReal] = useState("");
  const [real2, setReal2] = useState("");
  const [duress, setDuress] = useState("");
  const [duress2, setDuress2] = useState("");
  const [note, setNote] = useState("");
  const [name, setName] = useState("My wallet");
  const [done, setDone] = useState(0); // steps finished: 0..3
  const [running, setRunning] = useState(false);

  /* ---- validation ---- */
  const lower = people.map((p) => p.toLowerCase());
  const peopleErrors = people.map((p, i) => {
    if (!p) return undefined;
    if (!isAddress(p)) return "Not an address";
    if (p.toLowerCase() === owner.toLowerCase()) return "Can't be your own wallet";
    if (lower.indexOf(lower[i]) !== i) return "Each person needs a different address";
    return undefined;
  });
  const peopleOk = people.every((p) => p) && peopleErrors.every((e) => !e);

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

  const realErr = real.length === 6 ? pinProblem(real) : undefined;
  const real2Err = real2.length === 6 && real2 !== real ? "Doesn't match" : undefined;
  const duressErr = duress.length === 6 ? duressProblem(real, duress) : undefined;
  const duress2Err = duress2.length === 6 && duress2 !== duress ? "Doesn't match" : undefined;
  const pinsOk =
    real.length === 6 &&
    !realErr &&
    real2 === real &&
    duress.length === 6 &&
    !duressErr &&
    duress2 === duress;
  const noteBytes = new TextEncoder().encode(note).length;
  const noteOk = note.length > 0 && noteBytes <= 128 && name.length > 0;

  const fillHelpers = () => {
    const keys = makeHelpers();
    setHelperKeys(keys);
    setPeople(keys.map((k) => privateKeyToAccount(k as `0x${string}`).address));
  };

  /* ---- the three transactions ---- */
  const run = async () => {
    setStep("run");
    setRunning(true);
    try {
      const [g1, g2, g3, contact, recovery] = people as `0x${string}`[];
      const hours = (h: string) => BigInt(num(h) * 3600);
      const deployHash = await walletClient.deployContract({
        abi: VAULT_ARTIFACT_ABI,
        bytecode: VAULT_BYTECODE,
        args: [
          TOKEN,
          owner,
          [g1, g2, g3],
          recovery,
          hours(holdNewH),
          hours(holdKnownH),
          BigInt(num(seasonDays) * 86_400),
          [contact],
          REGISTRY,
        ],
        chain: CHAIN,
        ...FEES,
      } as never);
      const receipt = await publicClient.waitForTransactionReceipt({ hash: deployHash });
      const vault = receipt.contractAddress;
      if (!vault) throw new Error("The vault didn't deploy");
      if (helperKeys) saveHelpers(vault, helperKeys);
      setDone(1);

      const fhevm = await getFhevm(publicClient);
      const secret = await deriveSecret(real, CHAIN.id, vault);
      setReal("");
      setReal2("");
      setDuress("");
      setDuress2("");
      const enc = await fhevm.encryptValues({
        values: [
          { type: "euint256", value: secret },
          { type: "euint64", value: BigInt(num(capDay)) * 1_000_000n },
          { type: "euint64", value: BigInt(num(capWindow)) * 1_000_000n },
        ],
        contractAddress: vault,
        userAddress: owner,
      });
      const [v, x, p] = enc.encryptedValues as unknown as `0x${string}`[];
      const proof = enc.inputProof as unknown as `0x${string}`;
      const setupHash = await walletClient.writeContract({
        address: vault,
        abi: VAULT_ABI_SETUP,
        functionName: "setup",
        args: [v, proof, x, proof, p, proof],
        chain: CHAIN,
        ...FEES,
      } as never);
      await publicClient.waitForTransactionReceipt({ hash: setupHash });
      setDone(2);

      const encNote = await fhevm.encryptValues({
        values: packNote(note).map((value) => ({ type: "euint256" as const, value })),
        contractAddress: vault,
        userAddress: owner,
      });
      const handles = encNote.encryptedValues as unknown as `0x${string}`[];
      const nproof = encNote.inputProof as unknown as `0x${string}`;
      const noteHash = await walletClient.writeContract({
        address: vault,
        abi: VAULT_ABI_SETUP,
        functionName: "setNote",
        args: [handles, [nproof, nproof, nproof, nproof]],
        chain: CHAIN,
        ...FEES,
      } as never);
      await publicClient.waitForTransactionReceipt({ hash: noteHash });
      setDone(3);
      toast.success("Your wallet is ready");
      onDone(vault, name);
    } catch (e) {
      console.error("[create]", e);
      const msg = (e as Error).message.split("\n")[0] ?? "Something went wrong";
      toast.error(/rejected|denied/iu.test(msg) ? "Cancelled in wallet" : msg.slice(0, 160));
    } finally {
      setRunning(false);
    }
  };

  /* ---- screens ---- */
  const back = (to: Step | "cancel") => () => (to === "cancel" ? onCancel() : setStep(to));
  const progress = (n: number) => (
    <div className="grid grid-cols-4 gap-1.5" aria-label={`Step ${n} of 4`}>
      {[1, 2, 3, 4].map((i) => (
        <span key={i} className={`h-1 rounded-full ${i <= n ? "bg-chalk" : "bg-chalk/15"}`} />
      ))}
    </div>
  );

  if (step === "people") {
    return (
      <Frame header={<SubHeader title="New wallet" onBack={back("cancel")} />}>
        {progress(1)}
        <div className="flex flex-col gap-1.5">
          <span className="text-xl font-semibold">Who has your back?</span>
          <span className="text-sm text-dim">
            Guardians can stop a transfer. Your alert contact gets the silent SOS. Recovery is a cold address
            for emergencies.
          </span>
        </div>
        <button
          type="button"
          onClick={fillHelpers}
          className={`flex items-center gap-3 rounded-2xl border ${line} p-3.5 text-left hover:border-chalk/40`}
        >
          <Sparkles className="size-5 shrink-0 text-gold" aria-hidden="true" />
          <span className="flex flex-col gap-0.5">
            <span className="text-sm font-semibold">Fill with demo helpers</span>
            <span className="text-xs text-dim">Test keys kept on this device. Use real people on mainnet.</span>
          </span>
        </button>
        <div className="flex flex-col gap-3">
          {ROLES.map((role, i) => (
            <Field
              key={role}
              label={role}
              value={people[i]}
              placeholder="0x…"
              error={peopleErrors[i]}
              onChange={(v) => {
                setHelperKeys(undefined);
                setPeople((p) => p.map((x, j) => (j === i ? v : x)));
              }}
            />
          ))}
        </div>
        <div className="mt-auto pt-2">
          <Button onClick={() => setStep("rules")} disabled={!peopleOk}>
            Next
          </Button>
        </div>
      </Frame>
    );
  }

  if (step === "rules") {
    return (
      <Frame header={<SubHeader title="New wallet" onBack={back("people")} />}>
        {progress(2)}
        <div className="flex flex-col gap-1.5">
          <span className="text-xl font-semibold">Set your limits.</span>
          <span className="text-sm text-dim">Even under pressure, nobody can take more than this.</span>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Daily limit (cUSDC)" value={capDay} onChange={setCapDay} inputMode="numeric" />
          <Field label="30-day limit" value={capWindow} onChange={setCapWindow} inputMode="numeric" />
          <Field label="New address wait (h)" value={holdNewH} onChange={setHoldNewH} inputMode="numeric" />
          <Field label="Known address wait (h)" value={holdKnownH} onChange={setHoldKnownH} inputMode="numeric" />
          <Field label="Known after (days)" value={seasonDays} onChange={setSeasonDays} inputMode="numeric" />
        </div>
        {rulesError && <p className="text-sm text-alarm">{rulesError}</p>}
        <p className="text-xs leading-relaxed text-dim">
          Limits are encrypted on-chain. The wait gives your guardians time to stop a forced transfer.
        </p>
        <div className="mt-auto">
          <Button onClick={() => setStep("pins")} disabled={Boolean(rulesError)}>
            Next
          </Button>
        </div>
      </Frame>
    );
  }

  if (step === "pins") {
    return (
      <Frame header={<SubHeader title="New wallet" onBack={back("rules")} />}>
        {progress(3)}
        <div className="flex flex-col gap-1.5">
          <span className="text-xl font-semibold">Choose two PINs.</span>
          <span className="text-sm text-dim">
            Both send money. Only the fake one quietly calls for help. Nobody can tell them apart.
          </span>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Real PIN" type="password" inputMode="numeric" value={real} onChange={setReal} error={realErr} />
          <Field label="Again" type="password" inputMode="numeric" value={real2} onChange={setReal2} error={real2Err} />
          <Field
            label="Fake PIN"
            type="password"
            inputMode="numeric"
            value={duress}
            onChange={setDuress}
            error={duressErr}
          />
          <Field
            label="Again"
            type="password"
            inputMode="numeric"
            value={duress2}
            onChange={setDuress2}
            error={duress2Err}
          />
        </div>
        <p className="text-xs leading-relaxed text-dim">
          6 digits each. Write them down: they are never stored, only an encrypted check of the real one.
        </p>
        <div className="mt-auto">
          <Button onClick={() => setStep("note")} disabled={!pinsOk}>
            Next
          </Button>
        </div>
      </Frame>
    );
  }

  if (step === "note") {
    return (
      <Frame header={<SubHeader title="New wallet" onBack={back("pins")} />}>
        {progress(4)}
        <div className="flex flex-col gap-1.5">
          <span className="text-xl font-semibold">Your silent SOS.</span>
          <span className="text-sm text-dim">Only your alert contact can read it, and only after a fake PIN.</span>
        </div>
        <label className="flex flex-col gap-1.5">
          <span className="font-mono text-[11px] tracking-[.08em] text-dim">SOS NOTE</span>
          <textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={3}
            placeholder="I'm being forced to pay. Call the police. Check my home first."
            className={`resize-none rounded-xl border-[1.5px] ${line} bg-transparent px-3.5 py-3 text-sm outline-none focus:border-chalk/60`}
          />
          <span className={`text-right font-mono text-[11px] ${noteBytes > 128 ? "text-alarm" : "text-dim"}`}>
            {noteBytes} / 128
          </span>
        </label>
        <Field label="Name on this device" value={name} onChange={setName} />
        <div className="flex flex-col">
          <Row k="Guardians" v={people.slice(0, 3).map(short).join(", ")} />
          <Row k="Limits" v={`${capDay} a day · ${capWindow} a month`} />
          <Row k="Waits" v={`${holdNewH} h new · ${holdKnownH} h known`} />
        </div>
        <div className="mt-auto">
          <Button onClick={run} disabled={!noteOk}>
            Create wallet · 3 confirmations
          </Button>
        </div>
      </Frame>
    );
  }

  const items = ["Creating your wallet", "Locking in your PINs and limits", "Saving your SOS note"];
  return (
    <Frame header={<SubHeader title="Creating" onBack={running ? undefined : back("note")} />}>
      <div className="flex flex-1 flex-col justify-center gap-5">
        {items.map((label, i) => {
          const state = i < done ? "done" : i === done && running ? "now" : "wait";
          return (
            <div key={label} className="flex items-center gap-3.5">
              <span
                className={`grid size-9 place-items-center rounded-full border ${
                  state === "done" ? "border-chalk bg-chalk text-void" : line
                }`}
              >
                {state === "done" ? (
                  <Check className="size-4" aria-hidden="true" />
                ) : state === "now" ? (
                  <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                ) : (
                  <span className="font-mono text-xs text-dim">{i + 1}</span>
                )}
              </span>
              <span className={state === "wait" ? "text-dim" : ""}>{label}</span>
            </div>
          );
        })}
        <p className="pt-2 text-center font-mono text-xs text-dim" role="status">
          {running ? "Confirm each step in your wallet." : done < 3 ? "Stopped. Go back to try again." : "Done."}
        </p>
      </div>
    </Frame>
  );
}

/** setup and setNote, typed loosely: their inputs are encrypted handles and proofs. */
const VAULT_ABI_SETUP = [
  ...VAULT_ABI,
  {
    type: "function",
    name: "setup",
    stateMutability: "nonpayable",
    inputs: [
      { name: "encVerifier", type: "bytes32" },
      { name: "verifierProof", type: "bytes" },
      { name: "encCapDay", type: "bytes32" },
      { name: "capDayProof", type: "bytes" },
      { name: "encCapWindow", type: "bytes32" },
      { name: "capWindowProof", type: "bytes" },
    ],
    outputs: [],
  },
  {
    type: "function",
    name: "setNote",
    stateMutability: "nonpayable",
    inputs: [
      { name: "encWords", type: "bytes32[4]" },
      { name: "proofs", type: "bytes[4]" },
    ],
    outputs: [],
  },
] as const;
