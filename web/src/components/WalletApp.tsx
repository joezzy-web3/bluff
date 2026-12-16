"use client";

import { Delete } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { isAddress, parseUnits, type PublicClient } from "viem";
import {
  useAccount,
  useConnect,
  useDisconnect,
  usePublicClient,
  useReadContracts,
  useSwitchChain,
  useWalletClient,
} from "wagmi";

import { currentLocation, deriveSecret, PIN_DIGITS } from "@/lib/credential";
import { getFhevm } from "@/lib/fhe";
import { CHAIN, DECIMALS, FEES, VAULT, VAULT_ABI } from "@/lib/vault";

// Camouflage: this screen is what an attacker watches over your shoulder. It says "Wallet",
// never mentions a second PIN, and behaves identically for every PIN you type.

type Step = "amount" | "pin" | "sending" | "sent";

const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const EXPLORER = "https://testnet.bscscan.com";

function useVault() {
  const { data, refetch, isLoading } = useReadContracts({
    contracts: (["owner", "isSetup", "noteSet", "hasPending", "pendingTo", "releaseAt"] as const).map((fn) => ({
      address: VAULT,
      abi: VAULT_ABI,
      functionName: fn,
      chainId: CHAIN.id,
    })),
    query: { refetchInterval: 15_000 },
  });
  const [owner, isSetup, noteSet, hasPending, pendingTo, releaseAt] = (data ?? []).map((r) => r.result);
  return {
    loading: isLoading,
    refetch,
    owner: owner as `0x${string}` | undefined,
    ready: Boolean(isSetup) && Boolean(noteSet),
    hasPending: Boolean(hasPending),
    pendingTo: pendingTo as `0x${string}` | undefined,
    releaseAt: releaseAt === undefined ? undefined : Number(releaseAt as bigint),
  };
}

function useNow(ms = 1000) {
  // Starts at 0 so the server render has no clock; the first tick sets the real time.
  const [now, setNow] = useState(0);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const first = setTimeout(tick, 0);
    const t = setInterval(tick, ms);
    return () => {
      clearTimeout(first);
      clearInterval(t);
    };
  }, [ms]);
  return now;
}

function countdown(seconds: number) {
  if (seconds <= 0) return "now";
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return h > 0 ? `${h} h ${m} m` : `${m} m ${seconds % 60} s`;
}

function Shell({ children, right }: { children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <main className="grid min-h-dvh place-items-center bg-void px-4 py-8">
      <div className="flex min-h-[760px] w-full max-w-[400px] flex-col rounded-[28px] border-[1.5px] border-chalk/25 bg-void-2 p-6 shadow-[0_40px_80px_rgba(0,0,0,.5)]">
        <header className="flex items-center justify-between pb-6">
          <span className="text-xl font-semibold tracking-[-.02em]">Wallet</span>
          {right}
        </header>
        {children}
      </div>
    </main>
  );
}

function Button({
  children,
  onClick,
  disabled,
  ghost,
}: {
  children: React.ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  ghost?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`w-full rounded-2xl py-4 font-mono text-[15px] font-bold tracking-[.04em] transition disabled:cursor-not-allowed disabled:opacity-40 ${
        ghost ? "border-[1.5px] border-chalk/30 text-chalk hover:border-chalk/60" : "bg-gold text-void hover:brightness-110"
      }`}
    >
      {children}
    </button>
  );
}

function PinPad({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const press = useCallback(
    (k: string) => {
      if (k === "C") onChange("");
      else if (k === "⌫") onChange(value.slice(0, -1));
      else if (value.length < PIN_DIGITS) onChange(value + k);
    },
    [value, onChange],
  );
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (/^\d$/u.test(e.key)) press(e.key);
      else if (e.key === "Backspace") press("⌫");
      else if (e.key === "Escape") press("C");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [press]);
  return (
    <div className="flex flex-col gap-6">
      <div className="flex justify-center gap-3" aria-label={`${value.length} of ${PIN_DIGITS} digits entered`}>
        {Array.from({ length: PIN_DIGITS }, (_, i) => (
          <span
            key={i}
            className={`size-3.5 rounded-full border-[1.5px] border-chalk/60 transition ${i < value.length ? "bg-chalk" : ""}`}
          />
        ))}
      </div>
      <div className="grid grid-cols-3 gap-2">
        {["1", "2", "3", "4", "5", "6", "7", "8", "9", "C", "0", "⌫"].map((k) => (
          <button
            key={k}
            type="button"
            onClick={() => press(k)}
            aria-label={k === "⌫" ? "Delete" : k === "C" ? "Clear" : k}
            className="flex h-16 items-center justify-center rounded-2xl text-2xl font-medium hover:bg-chalk/5 active:bg-chalk/10"
          >
            {k === "⌫" ? <Delete className="size-6" aria-hidden="true" /> : k}
          </button>
        ))}
      </div>
    </div>
  );
}

export function WalletApp() {
  const { address, chainId, isConnected } = useAccount();
  const { connect, connectors, isPending: connecting } = useConnect();
  const { disconnect } = useDisconnect();
  const { switchChain } = useSwitchChain();
  const publicClient = usePublicClient({ chainId: CHAIN.id });
  const { data: walletClient } = useWalletClient();
  const vault = useVault();
  const now = useNow();

  const [step, setStep] = useState<Step>("amount");
  const [amount, setAmount] = useState("50");
  const [to, setTo] = useState("");
  const [usePhrase, setUsePhrase] = useState(false);
  const [pin, setPin] = useState("");
  const [phrase, setPhrase] = useState("");
  const [progress, setProgress] = useState("");
  const [sentHash, setSentHash] = useState<`0x${string}`>();
  const [releasing, setReleasing] = useState(false);

  const isOwner = address !== undefined && vault.owner?.toLowerCase() === address.toLowerCase();

  // Warm up encryption while the user types, so sending feels quick.
  useEffect(() => {
    if (isOwner && publicClient) void getFhevm(publicClient as PublicClient).catch(() => undefined);
  }, [isOwner, publicClient]);

  const amountOk = /^\d+(\.\d{1,6})?$/u.test(amount) && Number(amount) > 0;
  const toOk = isAddress(to) && to.toLowerCase() !== VAULT.toLowerCase();
  const credential = usePhrase ? phrase : pin;
  const credentialOk = usePhrase ? phrase.trim().split(/\s+/u).length >= 2 : pin.length === PIN_DIGITS;

  const send = async () => {
    if (!publicClient || !walletClient || !address) return;
    setStep("sending");
    try {
      setProgress("Checking");
      const [secret, location] = await Promise.all([
        deriveSecret(credential, CHAIN.id, VAULT),
        currentLocation(),
      ]);
      setPin("");
      setPhrase("");
      setProgress("Securing");
      const fhevm = await getFhevm(publicClient as PublicClient);
      const enc = await fhevm.encryptValues({
        values: [
          { type: "euint64", value: parseUnits(amount, DECIMALS) },
          { type: "euint256", value: secret },
          { type: "euint64", value: location },
        ],
        contractAddress: VAULT,
        userAddress: address,
      });
      const [a, s, l] = enc.encryptedValues as unknown as `0x${string}`[];
      const proof = enc.inputProof as unknown as `0x${string}`;
      setProgress("Confirm in your wallet");
      const hash = await walletClient.writeContract({
        address: VAULT,
        abi: VAULT_ABI,
        functionName: "request",
        args: [to as `0x${string}`, a, proof, s, proof, l, proof],
        chain: CHAIN,
        ...FEES,
      });
      setProgress("Sending");
      await publicClient.waitForTransactionReceipt({ hash });
      setSentHash(hash);
      await vault.refetch();
      setStep("sent");
    } catch (e) {
      const msg = (e as Error).message.split("\n")[0] ?? "Something went wrong";
      toast.error(/rejected|denied/iu.test(msg) ? "Cancelled in wallet" : msg.slice(0, 140));
      setStep("pin");
    }
  };

  const release = async () => {
    if (!publicClient || !walletClient) return;
    setReleasing(true);
    try {
      const hash = await walletClient.writeContract({
        address: VAULT,
        abi: VAULT_ABI,
        functionName: "release",
        chain: CHAIN,
        ...FEES,
      });
      await publicClient.waitForTransactionReceipt({ hash });
      toast.success("Released");
      await vault.refetch();
    } catch (e) {
      toast.error((e as Error).message.split("\n")[0]?.slice(0, 140) ?? "Release failed");
    } finally {
      setReleasing(false);
    }
  };

  const accountChip = address ? (
    <button
      type="button"
      onClick={() => disconnect()}
      title="Disconnect"
      className="rounded-full border border-chalk/25 px-3 py-1.5 font-mono text-xs hover:border-chalk/60"
    >
      {short(address)}
    </button>
  ) : null;

  // ---- Gates ----
  if (!isConnected) {
    return (
      <Shell>
        <div className="flex flex-1 flex-col justify-end gap-3">
          <p className="pb-4 text-dim">Connect the wallet that owns your vault.</p>
          {connectors.length === 0 ? (
            <p className="font-mono text-sm text-dim">No browser wallet found. Install MetaMask to continue.</p>
          ) : (
            // Named wallets (MetaMask, Rabby…) announce themselves; the generic one is a fallback.
            (connectors.length > 1 ? connectors.filter((c) => c.id !== "injected") : connectors).map((c) => (
              <Button key={c.uid} onClick={() => connect({ connector: c })} disabled={connecting}>
                {connecting ? "CONNECTING…" : c.id === "injected" ? "CONNECT WALLET" : `CONNECT ${c.name.toUpperCase()}`}
              </Button>
            ))
          )}
        </div>
      </Shell>
    );
  }
  if (chainId !== CHAIN.id) {
    return (
      <Shell right={accountChip}>
        <div className="flex flex-1 flex-col justify-end gap-3">
          <p className="pb-4 text-dim">Switch to BNB Smart Chain testnet.</p>
          <Button onClick={() => switchChain({ chainId: CHAIN.id })}>SWITCH NETWORK</Button>
        </div>
      </Shell>
    );
  }
  if (vault.loading) {
    return (
      <Shell right={accountChip}>
        <p className="font-mono text-sm text-dim">Loading…</p>
      </Shell>
    );
  }
  if (!isOwner) {
    return (
      <Shell right={accountChip}>
        <div className="flex flex-1 flex-col justify-end gap-3">
          <p className="text-dim">This wallet doesn&apos;t own this vault.</p>
          {vault.owner && <p className="pb-4 font-mono text-sm text-dim">Owner: {short(vault.owner)}</p>}
          <Button ghost onClick={() => disconnect()}>DISCONNECT</Button>
        </div>
      </Shell>
    );
  }
  if (!vault.ready) {
    return (
      <Shell right={accountChip}>
        <p className="text-dim">This vault isn&apos;t set up yet. Run the setup script first.</p>
      </Shell>
    );
  }

  // ---- Pending payout ----
  if (vault.hasPending && step !== "sent" && vault.releaseAt !== undefined) {
    const left = vault.releaseAt - Math.floor(now / 1000);
    return (
      <Shell right={accountChip}>
        <div className="flex flex-1 flex-col gap-5">
          <div className="rounded-2xl border-[1.5px] border-chalk/25 p-5 font-mono text-sm">
            <span className="text-dim">PENDING TRANSFER</span>
            <div className="mt-3 text-lg">To {vault.pendingTo ? short(vault.pendingTo) : "…"}</div>
            <div className="mt-1 text-dim">{left > 0 ? `Arrives in ${countdown(left)}` : "Ready to release"}</div>
          </div>
          <p className="text-sm text-dim">One transfer at a time. The next one can start after this arrives.</p>
          <div className="mt-auto">
            <Button onClick={release} disabled={left > 0 || releasing}>
              {releasing ? "RELEASING…" : left > 0 ? `WAIT ${countdown(left).toUpperCase()}` : "RELEASE NOW"}
            </Button>
          </div>
        </div>
      </Shell>
    );
  }

  // ---- Send flow ----
  if (step === "sent") {
    return (
      <Shell right={accountChip}>
        <div className="flex flex-1 flex-col justify-center gap-4 text-center">
          <span className="font-mono text-sm tracking-[.08em] text-gold">SENT</span>
          <span className="text-5xl font-semibold tracking-[-.04em]">{amount} cUSDC</span>
          <span className="font-mono text-sm text-dim">to {short(to)}</span>
          {vault.releaseAt !== undefined && (
            <span className="font-mono text-sm text-dim">
              Arrives in {countdown(vault.releaseAt - Math.floor(now / 1000))}
            </span>
          )}
          {sentHash && (
            <a className="font-mono text-sm text-gold hover:underline" href={`${EXPLORER}/tx/${sentHash}`}>
              View transaction →
            </a>
          )}
        </div>
        <Button
          ghost
          onClick={() => {
            setStep("amount");
            setSentHash(undefined);
          }}
        >
          DONE
        </Button>
      </Shell>
    );
  }

  if (step === "sending") {
    return (
      <Shell right={accountChip}>
        <div className="flex flex-1 flex-col items-center justify-center gap-6 text-center">
          <span className="size-10 animate-spin rounded-full border-2 border-chalk/20 border-t-gold" aria-hidden="true" />
          <span className="font-mono text-sm" role="status">{progress}…</span>
        </div>
      </Shell>
    );
  }

  if (step === "pin") {
    return (
      <Shell right={accountChip}>
        <div className="flex flex-1 flex-col gap-6">
          <button
            type="button"
            onClick={() => setStep("amount")}
            className="self-start font-mono text-sm text-dim hover:text-chalk"
          >
            ← {amount} cUSDC to {short(to)}
          </button>
          <span className="text-center text-dim">{usePhrase ? "Enter your phrase" : "Enter PIN"}</span>
          {usePhrase ? (
            <input
              type="password"
              autoComplete="off"
              autoFocus
              value={phrase}
              onChange={(e) => setPhrase(e.target.value)}
              placeholder="six words"
              className="rounded-2xl border-[1.5px] border-chalk/25 bg-transparent px-4 py-4 font-mono outline-none focus:border-gold"
            />
          ) : (
            <PinPad value={pin} onChange={setPin} />
          )}
          <button
            type="button"
            onClick={() => {
              setUsePhrase((p) => !p);
              setPin("");
              setPhrase("");
            }}
            className="self-center font-mono text-xs text-dim hover:text-chalk"
          >
            {usePhrase ? "Use PIN instead" : "Use phrase instead"}
          </button>
          <div className="mt-auto">
            <Button onClick={send} disabled={!credentialOk}>SEND</Button>
          </div>
        </div>
      </Shell>
    );
  }

  return (
    <Shell right={accountChip}>
      <div className="flex flex-1 flex-col gap-6">
        <label className="flex flex-col items-center gap-2 pt-10">
          <span className="sr-only">Amount</span>
          <input
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/gu, ""))}
            className="w-full bg-transparent text-center text-7xl font-semibold tracking-[-.05em] outline-none"
          />
          <span className="font-mono text-sm text-dim">cUSDC</span>
        </label>
        <div className="grid grid-cols-3 gap-2">
          {["10", "50", "100"].map((v) => (
            <button
              key={v}
              type="button"
              onClick={() => setAmount(v)}
              className={`rounded-full border-[1.5px] py-2.5 font-mono text-sm ${
                amount === v ? "border-gold text-gold" : "border-chalk/25 hover:border-chalk/60"
              }`}
            >
              {v}
            </button>
          ))}
        </div>
        <label className="mt-6 flex flex-col gap-2">
          <span className="font-mono text-xs tracking-[.08em] text-dim">TO</span>
          <input
            value={to}
            onChange={(e) => setTo(e.target.value.trim())}
            placeholder="0x…"
            spellCheck={false}
            className="rounded-2xl border-[1.5px] border-chalk/25 bg-transparent px-4 py-4 font-mono text-sm outline-none focus:border-gold"
          />
        </label>
        <p className="font-mono text-xs text-dim">
          Daily limits apply. New addresses wait a day before funds arrive.
        </p>
        <div className="mt-auto">
          <Button onClick={() => setStep("pin")} disabled={!amountOk || !toOk}>CONTINUE</Button>
        </div>
      </div>
    </Shell>
  );
}

