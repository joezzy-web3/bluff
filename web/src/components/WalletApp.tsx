"use client";

import {
  ArrowDown,
  ArrowUpRight,
  Check,
  ChevronLeft,
  Copy,
  Delete,
  Eye,
  EyeOff,
  History,
  House,
  ListFilter,
  Plus,
  Settings,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { formatUnits, isAddress, parseUnits, type PublicClient } from "viem";
import {
  useAccount,
  useConnect,
  useDisconnect,
  usePublicClient,
  useReadContracts,
  useSwitchChain,
  useWalletClient,
} from "wagmi";

import { AddressAvatar } from "@/components/AddressAvatar";
import { Logo } from "@/components/Logo";
import { currentLocation, deriveSecret, PIN_DIGITS } from "@/lib/credential";
import { getFhevm, userDecrypt } from "@/lib/fhe";
import { ACL, ACL_ABI, CHAIN, DECIMALS, ERC20_ABI, FEES, REGISTRY_ABI, TOKEN_ABI, VAULT, VAULT_ABI } from "@/lib/vault";

// This screen is what an attacker watches over your shoulder. It looks like an ordinary wallet,
// never mentions a second PIN, and behaves identically for every PIN typed.
// Layout patterns (balance reveal, action row, add-funds panel, review step) follow Senza (MIT).

type Screen = "home" | "add" | "amount" | "review" | "pin" | "sending" | "sent" | "activity" | "settings";

const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const EXPLORER = "https://testnet.bscscan.com";
const ZERO_HANDLE = /^0x0*$/u;
const line = "border-chalk/15";

function useVault() {
  const { data, refetch, isLoading } = useReadContracts({
    contracts: (
      ["owner", "isSetup", "noteSet", "hasPending", "pendingTo", "releaseAt", "token", "registry"] as const
    ).map((fn) => ({ address: VAULT, abi: VAULT_ABI, functionName: fn, chainId: CHAIN.id })),
    query: { refetchInterval: 15_000 },
  });
  const [owner, isSetup, noteSet, hasPending, pendingTo, releaseAt, token, registry] = (data ?? []).map(
    (r) => r.result,
  );
  return {
    loading: isLoading,
    refetch,
    owner: owner as `0x${string}` | undefined,
    ready: Boolean(isSetup) && Boolean(noteSet),
    hasPending: Boolean(hasPending),
    pendingTo: pendingTo as `0x${string}` | undefined,
    releaseAt: releaseAt === undefined ? undefined : Number(releaseAt as bigint),
    token: token as `0x${string}` | undefined,
    registry: registry as `0x${string}` | undefined,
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

const holdText = (s: number) => (s % 3600 === 0 ? `${s / 3600} h` : `${Math.round(s / 60)} min`);

/* ---------- Building blocks ---------- */

function Frame({
  header,
  children,
  nav,
}: {
  header: React.ReactNode;
  children: React.ReactNode;
  nav?: React.ReactNode;
}) {
  return (
    <main className="grid min-h-dvh place-items-center bg-void px-3 py-6">
      <div className="flex min-h-[780px] w-full max-w-[400px] flex-col overflow-hidden rounded-[34px] border-[1.5px] border-chalk/15 bg-void-2 shadow-[0_40px_80px_rgba(0,0,0,.5)]">
        <div className="flex flex-1 flex-col gap-6 p-5">
          {header}
          {children}
        </div>
        {nav}
      </div>
    </main>
  );
}

type Tab = "home" | "amount" | "activity" | "settings";

function BottomNav({ active, onGo, sendDisabled }: { active: Tab; onGo: (t: Tab) => void; sendDisabled: boolean }) {
  const items: [Tab, string, React.ReactNode][] = [
    ["home", "Home", <House key="h" className="size-[22px]" aria-hidden="true" />],
    ["amount", "Send", <ArrowUpRight key="s" className="size-[22px]" aria-hidden="true" />],
    ["activity", "Activity", <History key="a" className="size-[22px]" aria-hidden="true" />],
    ["settings", "Settings", <Settings key="g" className="size-[22px]" aria-hidden="true" />],
  ];
  return (
    <nav className={`grid grid-cols-4 border-t ${line} bg-void/60 px-2 pt-2.5 pb-3`} aria-label="Main">
      {items.map(([id, label, icon]) => {
        const on = active === id;
        const disabled = id === "amount" && sendDisabled;
        return (
          <button
            key={id}
            type="button"
            onClick={() => onGo(id)}
            disabled={disabled}
            aria-current={on ? "page" : undefined}
            title={disabled ? "One transfer at a time" : undefined}
            className={`flex flex-col items-center gap-1 rounded-xl py-1.5 text-[11px] transition disabled:opacity-30 ${
              on ? "text-chalk" : "text-dim hover:text-chalk"
            }`}
          >
            {icon}
            <span className={on ? "font-semibold" : ""}>{label}</span>
          </button>
        );
      })}
    </nav>
  );
}

function Pill({ children, onClick, title }: { children: React.ReactNode; onClick?: () => void; title?: string }) {
  const cls = `flex items-center gap-2 rounded-full border ${line} px-3 py-1.5 text-xs`;
  return onClick ? (
    <button type="button" onClick={onClick} title={title} className={`${cls} hover:border-chalk/40`}>
      {children}
    </button>
  ) : (
    <span className={cls}>{children}</span>
  );
}

function SubHeader({ title, onBack }: { title: string; onBack?: () => void }) {
  return (
    <div className="flex items-center justify-between">
      {onBack ? (
        <button
          type="button"
          onClick={onBack}
          aria-label="Back"
          className={`grid size-9 place-items-center rounded-full border ${line} hover:border-chalk/40`}
        >
          <ChevronLeft className="size-[18px]" aria-hidden="true" />
        </button>
      ) : (
        <span className="size-9" />
      )}
      <span className="text-[17px] font-semibold">{title}</span>
      <span className="size-9" />
    </div>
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
      className={`w-full rounded-2xl py-4 text-base font-semibold transition disabled:cursor-not-allowed disabled:opacity-40 ${
        ghost ? `border-[1.5px] ${line} text-chalk hover:border-chalk/40` : "bg-chalk text-void hover:brightness-95"
      }`}
    >
      {children}
    </button>
  );
}

function Row({ k, v, sub }: { k: string; v: React.ReactNode; sub?: string }) {
  return (
    <div className={`flex items-start justify-between gap-4 border-b ${line} py-3.5`}>
      <span className="text-sm text-dim">{k}</span>
      <span className="flex flex-col items-end gap-1 text-right text-sm font-medium">
        {v}
        {sub && <span className="font-mono text-[11px] text-dim">{sub}</span>}
      </span>
    </div>
  );
}

/** Token icon: the official USDC mark; cUSDC adds Zama's Z badge, as wallets show wrapped tokens. */
function Coin({ confidential = false, size = 36 }: { confidential?: boolean; size?: number }) {
  const badge = Math.round(size * 0.42);
  return (
    <span className="relative inline-block shrink-0" style={{ width: size, height: size }}>
      {/* Official marks: USDC (Circle brand kit), Z (Zama brand kit). */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/partners/usdc.svg" alt={confidential ? "cUSDC" : "USDC"} width={size} height={size} />
      {confidential && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src="/partners/zama-z-black.svg"
          alt=""
          width={badge}
          height={badge}
          className="absolute -right-0.5 -bottom-0.5 rounded-[4px] ring-2 ring-void-2"
        />
      )}
    </span>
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
    <div className="flex flex-1 flex-col gap-6">
      <div className="flex justify-center gap-3.5 py-2" aria-label={`${value.length} of ${PIN_DIGITS} digits entered`}>
        {Array.from({ length: PIN_DIGITS }, (_, i) => (
          <span
            key={i}
            className={`size-3.5 rounded-full border-[1.5px] border-chalk/60 transition ${i < value.length ? "bg-chalk" : ""}`}
          />
        ))}
      </div>
      <div className="mt-auto grid grid-cols-3 gap-1.5">
        {["1", "2", "3", "4", "5", "6", "7", "8", "9", "C", "0", "⌫"].map((k) => (
          <button
            key={k}
            type="button"
            onClick={() => press(k)}
            aria-label={k === "⌫" ? "Delete" : k === "C" ? "Clear" : k}
            className="flex h-14 items-center justify-center rounded-2xl text-2xl font-medium hover:bg-chalk/5 active:bg-chalk/10"
          >
            {k === "⌫" ? (
              <Delete className="size-6" aria-hidden="true" />
            ) : k === "C" ? (
              <span className="text-base text-dim">C</span>
            ) : (
              k
            )}
          </button>
        ))}
      </div>
    </div>
  );
}

/* ---------- The app ---------- */

export function WalletApp() {
  const { address, chainId, isConnected } = useAccount();
  const { connect, connectors, isPending: connecting } = useConnect();
  const { disconnect } = useDisconnect();
  const { switchChain } = useSwitchChain();
  const publicClient = usePublicClient({ chainId: CHAIN.id });
  const { data: walletClient } = useWalletClient();
  const vault = useVault();
  const now = useNow();

  const [screen, setScreen] = useState<Screen>("home");
  const [amount, setAmount] = useState("50");
  const [to, setTo] = useState("");
  const [usePhrase, setUsePhrase] = useState(false);
  const [pin, setPin] = useState("");
  const [phrase, setPhrase] = useState("");
  const [progress, setProgress] = useState("");
  const [sentHash, setSentHash] = useState<`0x${string}`>();
  const [busy, setBusy] = useState(false);
  const [balance, setBalance] = useState<bigint>();
  const [verified, setVerified] = useState<boolean>();
  const [addAmount, setAddAmount] = useState("100");
  const [arrives, setArrives] = useState<{ hold: number; known: boolean }>();
  const [holds, setHolds] = useState<{ holdNew: number; holdSeasoned: number; seasoning: number }>();

  const isOwner = address !== undefined && vault.owner?.toLowerCase() === address.toLowerCase();
  const pc = publicClient as PublicClient | undefined;

  // Warm up encryption while the user looks around, so sending feels quick.
  useEffect(() => {
    if (isOwner && pc) void getFhevm(pc).catch(() => undefined);
  }, [isOwner, pc]);

  // The asset shows as Verified only if Zama's wrapper registry lists it right now.
  useEffect(() => {
    if (!pc || !vault.token || !vault.registry || /^0x0+$/u.test(vault.registry)) return;
    pc.readContract({
      address: vault.registry,
      abi: REGISTRY_ABI,
      functionName: "isConfidentialTokenValid",
      args: [vault.token],
    })
      .then(setVerified)
      .catch(() => setVerified(undefined));
  }, [pc, vault.token, vault.registry]);

  // Settings shows the vault's hold rules, read once from the contract.
  useEffect(() => {
    if (screen !== "settings" || holds || !pc) return;
    const read = (functionName: "holdNew" | "holdSeasoned" | "seasoning") =>
      pc.readContract({ address: VAULT, abi: VAULT_ABI, functionName }) as Promise<bigint>;
    Promise.all([read("holdNew"), read("holdSeasoned"), read("seasoning")])
      .then(([n, k, sz]) => setHolds({ holdNew: Number(n), holdSeasoned: Number(k), seasoning: Number(sz) }))
      .catch(() => undefined);
  }, [screen, holds, pc]);

  const amountOk = /^\d+(\.\d{1,6})?$/u.test(amount) && Number(amount) > 0;
  const toOk = isAddress(to) && to.toLowerCase() !== VAULT.toLowerCase();
  const credential = usePhrase ? phrase : pin;
  const credentialOk = usePhrase ? phrase.trim().split(/\s+/u).length >= 2 : pin.length === PIN_DIGITS;
  const errorText = (e: unknown, fallback: string) => {
    const msg = (e as Error).message.split("\n")[0] ?? fallback;
    return /rejected|denied/iu.test(msg) ? "Cancelled in wallet" : msg.slice(0, 140);
  };

  /** Decrypts the vault balance for the owner. Asks the vault for a fresh grant only when needed. */
  const reveal = async () => {
    if (!pc || !walletClient || !vault.token) return;
    if (balance !== undefined) {
      setBalance(undefined);
      return;
    }
    setBusy(true);
    try {
      const handle = await pc.readContract({
        address: vault.token,
        abi: TOKEN_ABI,
        functionName: "confidentialBalanceOf",
        args: [VAULT],
      });
      if (ZERO_HANDLE.test(handle)) {
        setBalance(0n);
        return;
      }
      const fhevm = await getFhevm(pc);
      // Ask the vault to share the balance only if the owner has no grant on this exact handle yet.
      const allowed = await pc.readContract({
        address: ACL,
        abi: ACL_ABI,
        functionName: "persistAllowed",
        args: [handle, address!],
      });
      let waitMs = 15_000;
      if (!allowed) {
        setProgress("Allow in your wallet");
        const hash = await walletClient.writeContract({
          address: VAULT,
          abi: VAULT_ABI,
          functionName: "shareBalance",
          chain: CHAIN,
          ...FEES,
        });
        await pc.waitForTransactionReceipt({ hash });
        waitMs = 90_000; // a fresh grant takes a moment to reach Zama's gateway
      }
      setProgress("Decrypting");
      const [value] = await userDecrypt(fhevm, [handle], vault.token, walletClient as never, { waitMs });
      setBalance(BigInt(value as bigint));
    } catch (e) {
      console.error("[reveal]", e);
      toast.error(errorText(e, "Couldn't reveal the balance"));
    } finally {
      setBusy(false);
      setProgress("");
    }
  };

  /** Mints test USDC, approves the wrapper, and wraps it straight into the vault as cUSDC. */
  const addFunds = async () => {
    if (!pc || !walletClient || !address || !vault.token) return;
    const token = vault.token;
    setBusy(true);
    try {
      const value = parseUnits(addAmount, DECIMALS);
      const usdc = await pc.readContract({ address: token, abi: TOKEN_ABI, functionName: "underlying" });
      const steps: [string, () => Promise<`0x${string}`>][] = [
        [
          "1/3 Getting test USDC",
          () =>
            walletClient.writeContract({
              address: usdc,
              abi: ERC20_ABI,
              functionName: "mint",
              args: [address, value],
              chain: CHAIN,
              ...FEES,
            }),
        ],
        [
          "2/3 Approving",
          () =>
            walletClient.writeContract({
              address: usdc,
              abi: ERC20_ABI,
              functionName: "approve",
              args: [token, value],
              chain: CHAIN,
              ...FEES,
            }),
        ],
        [
          "3/3 Adding to your wallet",
          () =>
            walletClient.writeContract({
              address: token,
              abi: TOKEN_ABI,
              functionName: "wrap",
              args: [VAULT, value],
              chain: CHAIN,
              ...FEES,
            }),
        ],
      ];
      for (const [label, run] of steps) {
        setProgress(label);
        await pc.waitForTransactionReceipt({ hash: await run() });
      }
      setBalance(undefined);
      toast.success(`Added ${addAmount} cUSDC`);
      setScreen("home");
    } catch (e) {
      toast.error(errorText(e, "Couldn't add funds"));
    } finally {
      setBusy(false);
      setProgress("");
    }
  };

  /** Reads how long this recipient waits: a new address waits holdNew, a known one holdSeasoned. */
  const toReview = async () => {
    setArrives(undefined);
    setScreen("review");
    if (!pc) return;
    try {
      const read = <T,>(functionName: string, args: readonly unknown[] = []) =>
        pc.readContract({ address: VAULT, abi: VAULT_ABI, functionName, args } as never) as Promise<T>;
      const [seen, seasoning, holdNew, holdSeasoned] = await Promise.all([
        read<bigint>("firstSeen", [to]),
        read<bigint>("seasoning"),
        read<bigint>("holdNew"),
        read<bigint>("holdSeasoned"),
      ]);
      const known = seen !== 0n && BigInt(Math.floor(Date.now() / 1000)) - seen >= seasoning;
      setArrives({ hold: Number(known ? holdSeasoned : holdNew), known });
    } catch {
      setArrives(undefined);
    }
  };

  const send = async () => {
    if (!pc || !walletClient || !address) return;
    setScreen("sending");
    try {
      setProgress("Checking");
      const [secret, location] = await Promise.all([deriveSecret(credential, CHAIN.id, VAULT), currentLocation()]);
      setPin("");
      setPhrase("");
      setProgress("Securing");
      const fhevm = await getFhevm(pc);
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
      await pc.waitForTransactionReceipt({ hash });
      setSentHash(hash);
      setBalance(undefined);
      await vault.refetch();
      setScreen("sent");
    } catch (e) {
      toast.error(errorText(e, "Something went wrong"));
      setScreen("pin");
    }
  };

  const release = async () => {
    if (!pc || !walletClient) return;
    setBusy(true);
    try {
      const hash = await walletClient.writeContract({
        address: VAULT,
        abi: VAULT_ABI,
        functionName: "release",
        chain: CHAIN,
        ...FEES,
      });
      await pc.waitForTransactionReceipt({ hash });
      toast.success("Released");
      setBalance(undefined);
      await vault.refetch();
    } catch (e) {
      toast.error(errorText(e, "Release failed"));
    } finally {
      setBusy(false);
    }
  };

  const homeHeader = (
    <div className="flex items-center justify-between gap-2">
      <div className="flex items-center gap-2.5">
        <Link
          href="/"
          aria-label="Back to the Bluff site"
          className={`grid size-9 place-items-center rounded-full border ${line} hover:border-chalk/40`}
        >
          <ChevronLeft className="size-[18px]" aria-hidden="true" />
        </Link>
        <Logo size={32} wordmark={false} />
      </div>
      <Pill>
        {/* Official mark from the BNB Chain brand kit. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/partners/bnb-chain-symbol-yellow.svg" alt="" width={16} height={16} />
        <span className="font-mono text-[11px]">BNB Testnet</span>
      </Pill>
    </div>
  );

  const accountChip = address && (
    <Pill onClick={() => disconnect()} title="Disconnect">
      <AddressAvatar address={address} />
      <span className="font-mono">{short(address)}</span>
      <span className="text-dim">· Disconnect</span>
    </Pill>
  );

  /* ---- Gates ---- */
  const gate = (body: React.ReactNode, title = "Your wallet, with a poker face.") => (
    <Frame header={homeHeader}>
      <div className="flex flex-1 flex-col items-center justify-center gap-5 text-center">
        <span className="relative grid size-36 place-items-center">
          <span className="absolute inset-0 rounded-full bg-gold/10 blur-2xl" aria-hidden="true" />
          <Logo size={112} wordmark={false} className="relative" />
        </span>
        <h1 className="max-w-[16ch] text-[28px] leading-tight font-semibold tracking-[-.03em]">{title}</h1>
        <p className="max-w-[30ch] text-sm leading-relaxed text-dim">
          Encrypted balance, held transfers, and a silent SOS only your people can read.
        </p>
      </div>
      <div className="flex flex-col gap-3">{body}</div>
    </Frame>
  );
  if (!isConnected) {
    const list = connectors.length > 1 ? connectors.filter((c) => c.id !== "injected") : connectors;
    return gate(
      <>
        {list.length === 0 ? (
          <p className="font-mono text-sm text-dim">No browser wallet found. Install MetaMask to continue.</p>
        ) : (
          list.map((c) => (
            <Button key={c.uid} onClick={() => connect({ connector: c })} disabled={connecting}>
              {connecting ? "Connecting…" : c.id === "injected" ? "Connect wallet" : `Connect ${c.name}`}
            </Button>
          ))
        )}
      </>,
    );
  }
  if (chainId !== CHAIN.id)
    return gate(
      <>
        <Button onClick={() => switchChain({ chainId: CHAIN.id })}>Switch to BNB Testnet</Button>
      </>,
      "One switch first.",
    );
  if (vault.loading) return gate(<p className="text-center font-mono text-sm text-dim">Loading…</p>, "Opening your wallet…");
  if (!isOwner)
    return gate(
      <>
        {vault.owner && (
          <p className="text-center font-mono text-xs text-dim">This vault belongs to {short(vault.owner)}</p>
        )}
        <Button ghost onClick={() => disconnect()}>
          Use another wallet
        </Button>
      </>,
      "Wrong wallet connected.",
    );
  if (!vault.ready)
    return gate(<p className="text-center font-mono text-sm text-dim">Setup isn&apos;t finished yet.</p>, "Almost ready.");

  const pendingLeft = vault.releaseAt === undefined ? 0 : vault.releaseAt - Math.floor(now / 1000);

  const nav = (active: Tab) => (
    <BottomNav active={active} onGo={(t) => setScreen(t)} sendDisabled={vault.hasPending} />
  );

  /* ---- Screens ---- */
  if (screen === "add") {
    return (
      <Frame header={<SubHeader title="Add funds" onBack={busy ? undefined : () => setScreen("home")} />}>
        <div className={`flex flex-col gap-3 rounded-3xl border ${line} p-4`}>
          <span className="font-mono text-[11px] tracking-[.06em] text-dim">YOU ADD</span>
          <div className="flex items-center justify-between gap-3">
            <input
              inputMode="decimal"
              aria-label="Amount to add"
              value={addAmount}
              onChange={(e) => setAddAmount(e.target.value.replace(/[^\d.]/gu, ""))}
              className="w-full min-w-0 bg-transparent text-4xl font-semibold outline-none"
            />
            <Pill>
              <Coin size={24} />
              <b>USDC</b>
            </Pill>
          </div>
          <span className="text-xs text-dim">Test USDC · free on testnet</span>
        </div>
        <div className="-my-4 grid place-items-center">
          <span className={`grid size-9 place-items-center rounded-full border ${line} bg-void-2`}>
            <ArrowDown className="size-4" aria-hidden="true" />
          </span>
        </div>
        <div className={`flex flex-col gap-3 rounded-3xl border ${line} p-4`}>
          <div className="flex justify-between font-mono text-[11px] tracking-[.06em]">
            <span className="text-dim">YOUR WALLET RECEIVES</span>
            <span className="text-teal">Encrypted</span>
          </div>
          <div className="flex items-center justify-between gap-3">
            <span className="text-4xl font-semibold">{addAmount || "0"}</span>
            <Pill>
              <Coin size={24} confidential />
              <b>cUSDC</b>
            </Pill>
          </div>
        </div>
        <div className="flex flex-col">
          <Row k="Rate" v="1 USDC = 1 cUSDC" />
          <Row k="Steps" v="Mint · Approve · Wrap" sub="3 confirmations" />
        </div>
        <div className="mt-auto">
          <Button onClick={addFunds} disabled={busy || !(Number(addAmount) > 0)}>
            {busy ? `${progress}…` : "Add funds"}
          </Button>
        </div>
      </Frame>
    );
  }

  if (screen === "amount") {
    return (
      <Frame header={<SubHeader title="Send" onBack={() => setScreen("home")} />}>
        <label className="flex flex-col items-center gap-2 pt-8">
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
                amount === v ? "border-chalk" : `${line} hover:border-chalk/40`
              }`}
            >
              {v}
            </button>
          ))}
        </div>
        <label className="mt-4 flex flex-col gap-2">
          <span className="font-mono text-xs tracking-[.08em] text-dim">TO</span>
          <input
            value={to}
            onChange={(e) => setTo(e.target.value.trim())}
            placeholder="0x…"
            spellCheck={false}
            className={`rounded-2xl border-[1.5px] ${line} bg-transparent px-4 py-4 font-mono text-sm outline-none focus:border-chalk/60`}
          />
        </label>
        <div className="mt-auto">
          <Button onClick={toReview} disabled={!amountOk || !toOk}>
            Review
          </Button>
        </div>
      </Frame>
    );
  }

  if (screen === "review") {
    return (
      <Frame header={<SubHeader title="Review send" onBack={() => setScreen("amount")} />}>
        <div className="flex flex-col items-center gap-1.5 pt-2">
          <span className="text-sm text-dim">You send</span>
          <span className="text-5xl font-semibold tracking-[-.03em]">{amount} cUSDC</span>
        </div>
        <div className="flex flex-col">
          <Row k="To" v={short(to)} />
          <Row
            k="Arrives"
            v={arrives ? `in ${holdText(arrives.hold)}` : "…"}
            sub={arrives ? (arrives.known ? "Known address" : "New address") : undefined}
          />
          <Row k="Amount on-chain" v="Encrypted" />
          <Row k="Network" v="BNB Smart Chain testnet" />
          <Row k="Network fee" v="≈ 0.0003 tBNB" sub="estimate" />
        </div>
        <div className="mt-auto flex flex-col gap-2.5">
          <Button onClick={() => setScreen("pin")}>Continue</Button>
          <Button ghost onClick={() => setScreen("home")}>
            Cancel
          </Button>
        </div>
      </Frame>
    );
  }

  if (screen === "pin") {
    return (
      <Frame header={<SubHeader title="Confirm" onBack={() => setScreen("review")} />}>
        <div className="flex flex-col items-center gap-5 pt-1">
          <span className="text-sm text-dim">
            {amount} cUSDC to {short(to)}
          </span>
          <span className="text-xl font-semibold">{usePhrase ? "Enter your phrase" : "Enter PIN"}</span>
        </div>
        {usePhrase ? (
          <input
            type="password"
            autoComplete="off"
            autoFocus
            value={phrase}
            onChange={(e) => setPhrase(e.target.value)}
            placeholder="six words"
            className={`rounded-2xl border-[1.5px] ${line} bg-transparent px-4 py-4 font-mono outline-none focus:border-chalk/60`}
          />
        ) : (
          <PinPad value={pin} onChange={setPin} />
        )}
        <div className="mt-auto flex flex-col gap-3">
          <Button onClick={send} disabled={!credentialOk}>
            Send
          </Button>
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
        </div>
      </Frame>
    );
  }

  if (screen === "sending") {
    return (
      <Frame header={<SubHeader title="Sending" />}>
        <div className="flex flex-1 flex-col items-center justify-center gap-6 text-center">
          <span
            className="size-10 animate-spin rounded-full border-2 border-chalk/20 border-t-chalk"
            aria-hidden="true"
          />
          <span className="font-mono text-sm" role="status">
            {progress}…
          </span>
        </div>
      </Frame>
    );
  }

  if (screen === "sent") {
    return (
      <Frame header={<SubHeader title="Sent" />}>
        <div className="flex flex-1 flex-col items-center justify-center gap-4 text-center">
          <span className={`grid size-14 place-items-center rounded-full border ${line}`}>
            <Check className="size-7" aria-hidden="true" />
          </span>
          <span className="text-5xl font-semibold tracking-[-.04em]">{amount} cUSDC</span>
          <span className="font-mono text-sm text-dim">to {short(to)}</span>
          {vault.releaseAt !== undefined && (
            <span className="font-mono text-sm text-dim">Arrives in {countdown(pendingLeft)}</span>
          )}
          {sentHash && (
            <a className="font-mono text-sm underline-offset-4 hover:underline" href={`${EXPLORER}/tx/${sentHash}`}>
              View transaction →
            </a>
          )}
        </div>
        <Button
          ghost
          onClick={() => {
            setScreen("home");
            setSentHash(undefined);
          }}
        >
          Done
        </Button>
      </Frame>
    );
  }

  const pendingCard = vault.hasPending && vault.pendingTo && (
    <div className={`flex flex-col gap-3 rounded-2xl border ${line} p-4`}>
      <div className="flex items-center justify-between text-sm">
        <span className="text-dim">Pending transfer</span>
        <span className="font-mono text-xs">to {short(vault.pendingTo)}</span>
      </div>
      <span className="text-lg font-semibold">
        {pendingLeft > 0 ? `Arrives in ${countdown(pendingLeft)}` : "Ready to release"}
      </span>
      <Button onClick={release} disabled={pendingLeft > 0 || busy}>
        {busy ? "Releasing…" : pendingLeft > 0 ? "Waiting" : "Release now"}
      </Button>
    </div>
  );

  if (screen === "settings") {
    return (
      <Frame header={<SubHeader title="Settings" />} nav={nav("settings")}>
        <div className="flex flex-col">
          <span className="pb-1 font-mono text-[11px] tracking-[.08em] text-dim">ACCOUNT</span>
          <Row
            k="Signed in"
            v={
              <span className="flex items-center gap-2">
                {address && <AddressAvatar address={address} />}
                <span className="font-mono">{address ? short(address) : ""}</span>
              </span>
            }
          />
          <Row k="Network" v="BNB Smart Chain testnet" />
        </div>
        <div className="flex flex-col">
          <span className="pb-1 font-mono text-[11px] tracking-[.08em] text-dim">WALLET</span>
          <Row
            k="Vault"
            v={
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard.writeText(VAULT).then(() => toast.success("Address copied"));
                }}
                className="flex items-center gap-1.5 font-mono hover:text-chalk/80"
              >
                {short(VAULT)} <Copy className="size-3.5" aria-hidden="true" />
              </button>
            }
          />
          <Row
            k="New addresses wait"
            v={holds ? holdText(holds.holdNew) : "…"}
            sub={holds ? `known after ${holdText(holds.seasoning)}` : undefined}
          />
          <Row k="Known addresses wait" v={holds ? holdText(holds.holdSeasoned) : "…"} />
          <Row
            k="Explorer"
            v={
              <a className="hover:underline" href={`${EXPLORER}/address/${VAULT}`} target="_blank" rel="noreferrer">
                BscScan →
              </a>
            }
          />
        </div>
        <div className="mt-auto">
          <Button ghost onClick={() => disconnect()}>
            Disconnect
          </Button>
        </div>
      </Frame>
    );
  }

  if (screen === "activity") {
    return (
      <Frame header={<SubHeader title="Activity" />} nav={nav("activity")}>
        {pendingCard || <p className="text-sm text-dim">No pending transfer.</p>}
        <a
          className={`rounded-2xl border ${line} p-4 text-sm hover:border-chalk/40`}
          href={`${EXPLORER}/address/${VAULT}`}
          target="_blank"
          rel="noreferrer"
        >
          Full history on BscScan →
        </a>
      </Frame>
    );
  }

  /* ---- Home ---- */
  const actions: [string, React.ReactNode, () => void, boolean][] = [
    [
      "Send",
      <ArrowUpRight key="s" className="size-[22px]" aria-hidden="true" />,
      () => setScreen("amount"),
      vault.hasPending,
    ],
    ["Add funds", <Plus key="a" className="size-[22px]" aria-hidden="true" />, () => setScreen("add"), false],
    ["Activity", <ListFilter key="l" className="size-[22px]" aria-hidden="true" />, () => setScreen("activity"), false],
  ];
  return (
    <Frame header={homeHeader} nav={nav("home")}>
      <div className="flex flex-col gap-2 pt-1">
        <div className="flex items-center justify-between pb-2">
          <span className="text-sm text-dim">Balance</span>
          {accountChip}
        </div>
        <div className="flex items-center gap-3.5">
          <span
            className={`text-[44px] leading-none font-semibold ${
              balance === undefined ? "tracking-[.12em]" : "tracking-[-.03em]"
            }`}
          >
            {balance === undefined ? "●●●●●●" : formatUnits(balance, DECIMALS)}
          </span>
          <Pill onClick={reveal} title={balance === undefined ? "Reveal balance" : "Hide balance"}>
            {balance === undefined ? (
              <Eye className="size-[15px]" aria-hidden="true" />
            ) : (
              <EyeOff className="size-[15px]" aria-hidden="true" />
            )}
            {busy ? `${progress || "…"}` : balance === undefined ? "Reveal" : "Hide"}
          </Pill>
        </div>
        <span className="font-mono text-xs text-dim">
          {balance === undefined ? "Encrypted. Only you can reveal it." : "cUSDC · visible only to you"}
        </span>
      </div>

      <div className="grid grid-cols-3 gap-2.5">
        {actions.map(([label, icon, onClick, disabled]) => (
          <button
            key={label}
            type="button"
            onClick={onClick}
            disabled={disabled}
            title={disabled ? "One transfer at a time" : undefined}
            className="group flex flex-col items-center gap-2 disabled:opacity-40"
          >
            <span
              className={`grid size-14 place-items-center rounded-full border ${line} bg-[#1c1f27] group-hover:border-chalk/40`}
            >
              {icon}
            </span>
            <span className="text-[13px]">{label}</span>
          </button>
        ))}
      </div>

      {pendingCard}

      <div className="flex flex-col">
        <div className="flex justify-between pb-1.5">
          <span className="font-semibold">Assets</span>
          <span className="font-mono text-[11px] text-dim">1 supported</span>
        </div>
        <div className={`flex items-center gap-3 border-t ${line} py-3`}>
          <Coin confidential />
          <div className="flex flex-1 flex-col gap-1">
            <span className="font-semibold">cUSDC</span>
            <span className="flex items-center gap-1.5 text-xs text-dim">
              Confidential USDC
              {verified && (
                <span className="inline-flex items-center gap-0.5 text-teal" title="Listed in Zama's official registry">
                  <Check className="size-3" aria-hidden="true" />
                  Verified
                </span>
              )}
            </span>
          </div>
          <div className="flex flex-col items-end gap-1">
            <span className={balance === undefined ? "tracking-[.1em]" : ""}>
              {balance === undefined ? "••••" : formatUnits(balance, DECIMALS)}
            </span>
            <span className="text-[11px] text-dim">{balance === undefined ? "Hidden" : "cUSDC"}</span>
          </div>
        </div>
      </div>
    </Frame>
  );
}
