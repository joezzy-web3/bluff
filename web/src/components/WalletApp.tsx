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
  LogIn,
  LogOut,
  Plus,
  ScanSearch,
  Settings,
  ShieldCheck,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { formatUnits, isAddress, parseEventLogs, parseUnits, type PublicClient } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import {
  useAccount,
  useBalance,
  useConnect,
  useDisconnect,
  usePublicClient,
  useReadContracts,
  useSwitchChain,
  useWalletClient,
} from "wagmi";

import { AddressAvatar } from "@/components/AddressAvatar";
import { CreateVault } from "@/components/CreateVault";
import { Logo } from "@/components/Logo";
import { AmountPicker, usePayIn } from "@/components/PayIn";
import { openWalletPicker } from "@/components/Providers";
import { Button, Frame, line, Pill, Row, short, SubHeader } from "@/components/walletUi";
import { pingBluffAi } from "@/lib/bluffai/client";
import { bindSecret, currentLocation, deriveSecret, PIN_DIGITS } from "@/lib/credential";
import { warmLocation } from "@/lib/location";
import { type Fhevm, getFhevm, userDecrypt } from "@/lib/fhe";
import { collectGas, joinPool, overdue, POOL, POOL_ABI, POOL_AMOUNTS, poolOn } from "@/lib/pool/pool";
import { CHAIN, DECIMALS, FEES, REGISTRY_ABI, TEST_FUNDS, TEST_FUNDS_ABI, VAULT as DEFAULT_VAULT, VAULT_ABI } from "@/lib/vault";
import { activeOf, saveActive, saveVaults, type SavedVault, vaultsOf } from "@/lib/vaultList";

// This screen is what an attacker watches over your shoulder. It looks like an ordinary wallet,
// never mentions a second PIN, and behaves identically for every PIN typed.
// Layout patterns (balance reveal, action row, add-funds panel, review step) follow Senza (MIT).

type Screen = "home" | "peek" | "peeking" | "add" | "amount" | "review" | "pin" | "sending" | "sent" | "activity" | "detail" | "settings" | "create" | "import";

const EXPLORER = "https://testnet.bscscan.com";

function useVault(vault: `0x${string}`) {
  const { data, refetch, isLoading } = useReadContracts({
    contracts: (
      ["owner", "isSetup", "hasPending", "pendingTo", "releaseAt", "token", "registry"] as const
    ).map((fn) => ({ address: vault, abi: VAULT_ABI, functionName: fn, chainId: CHAIN.id })),
    query: { refetchInterval: 15_000 },
  });
  const [owner, isSetup, hasPending, pendingTo, releaseAt, token, registry] = (data ?? []).map(
    (r) => r.result,
  );
  return {
    loading: isLoading,
    refetch,
    owner: owner as `0x${string}` | undefined,
    older: isSetup !== undefined, // made before v0.7: it sends, but can't show a balance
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

/* ---------- Building blocks ---------- */

type Tab = "home" | "amount" | "activity" | "settings";

/* ---------- Sends, as the person typed them ---------- */

// Each send is kept on this device as typed: Activity and the balance show these amounts, never the
// capped on-chain one, so a fake-PIN send looks exactly like a real one on a second look.
type SentRecord = { hash: string; to: string; amount: string; at: number };
const SENT = "bluff.sent.v1";

function loadSent(vault: string): SentRecord[] {
  try {
    const all = JSON.parse(window.localStorage.getItem(SENT) ?? "{}") as Record<string, SentRecord[]>;
    return all[vault.toLowerCase()] ?? [];
  } catch {
    return [];
  }
}

function saveSent(vault: string, list: SentRecord[]) {
  try {
    const all = JSON.parse(window.localStorage.getItem(SENT) ?? "{}") as Record<string, SentRecord[]>;
    all[vault.toLowerCase()] = list.slice(0, 50);
    window.localStorage.setItem(SENT, JSON.stringify(all));
  } catch {
    // storage blocked: Activity shows this visit's sends only
  }
}

function when(at: number) {
  if (!at) return "";
  const d = new Date(at);
  const time = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return d.toDateString() === new Date().toDateString()
    ? `Today, ${time}`
    : `${d.toLocaleDateString([], { day: "numeric", month: "short" })}, ${time}`;
}

function BottomNav({ active, onGo }: { active: Tab; onGo: (t: Tab) => void }) {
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
        return (
          <button
            key={id}
            type="button"
            onClick={() => onGo(id)}
            aria-current={on ? "page" : undefined}
            className={`flex flex-col items-center gap-1 rounded-xl py-1.5 text-[11px] transition ${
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

/** Always two decimals, rounded down. The vault answers a mistyped PIN with a random amount, and six
 * decimals would give that away. */
function money(v: bigint) {
  const [whole, cents = ""] = formatUnits(v, DECIMALS).split(".");
  return `${whole}.${cents.padEnd(2, "0").slice(0, 2)}`;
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
      <div className="flex justify-center gap-3.5 py-2" role="status" aria-label={`${value.length} of ${PIN_DIGITS} digits entered`}>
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

const FAUCET_BOT = "https://t.me/faucet_trade_bot";

async function copyAddress(address: string) {
  try {
    await navigator.clipboard.writeText(address);
    toast.success("Address copied");
  } catch {
    toast.error("Couldn't copy");
  }
}

/** The connected wallet, like a wallet app's header: tap to copy the full address. Shows its tBNB too. */
function MyAddress({ address, gas }: { address: `0x${string}`; gas?: bigint }) {
  return (
    <button
      type="button"
      onClick={() => void copyAddress(address)}
      aria-label={`Copy your address ${address}`}
      className={`flex items-center gap-2.5 rounded-full border ${line} py-1.5 pr-3.5 pl-1.5 hover:border-chalk/40`}
    >
      <AddressAvatar address={address} size={26} />
      <span className="flex flex-col items-start leading-tight">
        <span className="flex items-center gap-1.5 text-[13px]">
          My wallet · <span className="font-mono">{short(address)}</span>
          <Copy className="size-3.5 text-dim" aria-hidden="true" />
        </span>
        <span className="font-mono text-[11px] text-dim">
          {gas === undefined ? "…" : Number(formatUnits(gas, 18)).toFixed(4)} tBNB
        </span>
      </span>
    </button>
  );
}

/** Shown when the connected wallet has no tBNB for gas (common for new email wallets). */
function FaucetHint({ address }: { address: `0x${string}` }) {
  return (
    <div className={`flex flex-col gap-3 rounded-2xl border-[1.5px] ${line} p-4 text-center`}>
      <span className="flex flex-col gap-1">
        <span className="text-base font-semibold text-gold">Get test BNB</span>
        <span className="text-xs text-dim">Copy your address, then paste it in the bot.</span>
      </span>
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => void copyAddress(address)}
          className={`flex h-11 items-center justify-center gap-2 rounded-xl border-[1.5px] ${line} text-sm font-semibold hover:border-chalk/40`}
        >
          <Copy className="size-4" aria-hidden="true" />
          Copy address
        </button>
        <a
          href={FAUCET_BOT}
          target="_blank"
          rel="noopener noreferrer"
          className="flex h-11 items-center justify-center rounded-xl bg-gold text-sm font-semibold text-void hover:brightness-105"
        >
          Open Telegram
        </a>
      </div>
    </div>
  );
}

/* ---------- The app ---------- */

export function WalletApp() {
  const { address, chainId, isConnected } = useAccount();
  const { isPending: connecting } = useConnect();
  const { data: gas } = useBalance({ address, chainId: CHAIN.id, query: { refetchInterval: 15_000 } });
  const { disconnect } = useDisconnect();
  const { switchChain } = useSwitchChain();
  const publicClient = usePublicClient({ chainId: CHAIN.id });
  const { data: walletClient } = useWalletClient();
  const [vaults, setVaults] = useState<SavedVault[]>([]);
  const [loadedFor, setLoadedFor] = useState<string>();
  const [active, setActive] = useState<`0x${string}`>();
  const vaultAddr = active ?? DEFAULT_VAULT;
  const vault = useVault(vaultAddr);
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
  const [rawBalance, setBalance] = useState<bigint>();
  const [sentTick, setSentTick] = useState(0);
  const [detail, setDetail] = useState<string>();
  const [verified, setVerified] = useState<boolean>();
  const [addAmount, setAddAmount] = useState("100");
  const [importAddr, setImportAddr] = useState("");
  const [importName, setImportName] = useState("My wallet");
  const [renaming, setRenaming] = useState<`0x${string}`>();

  const isOwner = address !== undefined && vault.owner?.toLowerCase() === address.toLowerCase();


  // eslint-disable-next-line react-hooks/exhaustive-deps -- sentTick re-reads storage after a send
  const sentLog = useMemo(() => loadSent(vaultAddr), [vaultAddr, sentTick]);
  // The send still waiting in the vault, as typed. Without a record (sent from another device) it
  // still shows in Activity, just without an amount.
  const current: SentRecord | undefined =
    vault.hasPending && vault.pendingTo
      ? (sentLog.find((r) => r.to.toLowerCase() === vault.pendingTo!.toLowerCase()) ?? {
          hash: "",
          to: vault.pendingTo,
          amount: "",
          at: 0,
        })
      : undefined;
  const activity = current && !current.hash ? [current, ...sentLog] : sentLog;
  // Until it finishes, the balance shows the typed amount as gone, so a second Reveal looks like a normal wallet.
  const balance =
    rawBalance === undefined || !current?.amount
      ? rawBalance
      : (() => {
          const left = rawBalance - parseUnits(current.amount, DECIMALS);
          return left > 0n ? left : 0n;
        })();
  // One transfer at a time on-chain; a second one gets a dull, ordinary-looking message instead of a greyed button.
  const openSend = () => (vault.hasPending ? toast("Network busy, try again later") : setScreen("amount"));
  const pc = publicClient as PublicClient | undefined;

  // Load this account's vaults from the device.
  useEffect(() => {
    if (!address) return;
    const t = setTimeout(() => {
      const list = vaultsOf(address);
      const saved = activeOf(address);
      setVaults(list);
      setActive(list.find((v) => v.address === saved)?.address ?? list[0]?.address);
      setBalance(undefined);
      setLoadedFor(address);
    }, 0);
    return () => clearTimeout(t);
  }, [address]);

  const switchVault = (v: `0x${string}`) => {
    if (!address) return;
    setActive(v);
    saveActive(address, v);
    setBalance(undefined);
    setScreen("home");
  };
  const addVault = (v: `0x${string}`, name: string) => {
    if (!address) return;
    const next = [...vaults.filter((x) => x.address.toLowerCase() !== v.toLowerCase()), { address: v, name }];
    setVaults(next);
    saveVaults(address, next);
    switchVault(v);
  };
  const renameVault = (v: `0x${string}`, name: string) => {
    if (!address) return;
    const next = vaults.map((x) => (x.address === v ? { ...x, name } : x));
    setVaults(next);
    saveVaults(address, next);
  };
  const listReady = loadedFor !== undefined && loadedFor === address;
  const activeName = vaults.find((v) => v.address === active)?.name ?? "Wallet";

  // Warm up encryption while the user looks around, so sending feels quick.
  useEffect(() => {
    if (isOwner && pc) void getFhevm(pc).catch(() => undefined);
  }, [isOwner, pc]);

  // Find the phone's place early, and again whenever the wallet comes back into view.
  useEffect(() => {
    if (!isOwner) return;
    const warm = () => {
      if (document.visibilityState === "visible") void warmLocation();
    };
    warm();
    document.addEventListener("visibilitychange", warm);
    return () => document.removeEventListener("visibilitychange", warm);
  }, [isOwner]);

  // The pool's helper collects for every wallet at once, so each one signs up on opening, not on paying in.
  useEffect(() => {
    if (isOwner && active && !vault.older) joinPool(active);
  }, [isOwner, active, vault.older]);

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

  const amountTyped = /^\d+(\.\d{1,6})?$/u.test(amount) && Number(amount) > 0;
  // Like any wallet: with a balance on screen, no more than that. The same rule whichever PIN showed it.
  const tooMuch = amountTyped && balance !== undefined && parseUnits(amount, DECIMALS) > balance;
  const amountOk = amountTyped && !tooMuch;
  const toOk =
    isAddress(to) && ![vaultAddr, vault.token ?? ""].some((a) => a.toLowerCase() === to.toLowerCase());
  const credential = usePhrase ? phrase : pin;
  const credentialOk = usePhrase ? phrase.trim().split(/\s+/u).length >= 2 : pin.length === PIN_DIGITS;
  const errorText = (e: unknown, fallback: string) => {
    const msg = (e as Error).message.split("\n")[0] ?? fallback;
    if (/rejected|denied/iu.test(msg)) return "Cancelled in wallet";
    if (/relayer|not ready|gateway/iu.test(msg)) return "Still syncing. Try again in a few minutes.";
    return msg.slice(0, 140);
  };

  /** Encrypts values for this vault under one proof. */
  const seal = async (fhevm: Fhevm, values: { type: "euint64" | "euint256"; value: bigint }[]) => {
    const enc = await fhevm.encryptValues({ values, contractAddress: vaultAddr, userAddress: address! });
    const proof = enc.inputProof as unknown as `0x${string}`;
    return (enc.encryptedValues as unknown as `0x${string}`[]).map((handle) => ({ handle, proof }));
  };

  /** The eye button. Showing asks for a PIN every time; hiding doesn't. */
  const toggleBalance = () => {
    if (balance !== undefined) return setBalance(undefined);
    if (vault.older) return toast("This is an older wallet. Make a new one in Settings.");
    setPin("");
    setPhrase("");
    setScreen("peek");
  };

  /**
   * Asks the vault what to show for this PIN. The app never learns which PIN it was: the contract picks
   * the answer inside the encryption, and only a key made here, for this one look, can open it. The
   * fake PIN also raises the alarm there, so every look carries a location and pings Bluff AI.
   */
  const reveal = async () => {
    if (!pc || !walletClient || !address) return;
    setScreen("peeking");
    try {
      setProgress("Checking");
      const left = await pc.readContract({ address: vaultAddr, abi: VAULT_ABI, functionName: "looksLeft" });
      if (left === 0) throw new Error("Too many tries. Try again tomorrow.");
      const [secret, location] = await Promise.all([deriveSecret(credential, CHAIN.id, vaultAddr), currentLocation()]);
      setPin("");
      setPhrase("");
      const reader = privateKeyToAccount(generatePrivateKey());
      const fhevm = await getFhevm(pc);
      const [place] = await seal(fhevm, [{ type: "euint64", value: location }]);
      const [credentialIn] = await seal(fhevm, [
        { type: "euint256", value: bindSecret(secret, vaultAddr, "look", reader.address, { location: place.handle }) },
      ]);
      setProgress("Confirm in your wallet");
      const hash = await walletClient.writeContract({
        address: vaultAddr,
        abi: VAULT_ABI,
        functionName: "peek",
        args: [credentialIn.handle, credentialIn.proof, place.handle, place.proof, reader.address],
        chain: CHAIN,
        ...FEES,
      });
      setProgress("Decrypting");
      const receipt = await pc.waitForTransactionReceipt({ hash });
      const [log] = parseEventLogs({ abi: VAULT_ABI, logs: receipt.logs, eventName: "Peeked" });
      if (!log) throw new Error("Couldn't show the balance");
      pingBluffAi(vaultAddr); // before decrypting, which can take a while
      const signer = {
        account: { address: reader.address },
        signTypedData: (d: never) => reader.signTypedData(d),
      };
      // A fresh answer takes a moment to reach Zama's gateway.
      const [value] = await userDecrypt(fhevm, [log.args.shown], vaultAddr, signer, { waitMs: 90_000 });
      setBalance(BigInt(value as bigint));
      setScreen("home");
    } catch (e) {
      console.error("[reveal]", e);
      toast.error(errorText(e, "Couldn't show the balance"));
      setScreen("home");
    } finally {
      setProgress("");
    }
  };

  /** Test money, minted and wrapped straight into the vault by the TestFunds helper: one signature. */
  const addFunds = async () => {
    if (!pc || !walletClient || !vault.token) return;
    setBusy(true);
    try {
      setProgress("Confirm in your wallet");
      const hash = await walletClient.writeContract({
        address: TEST_FUNDS,
        abi: TEST_FUNDS_ABI,
        functionName: "add",
        args: [vault.token, vaultAddr, parseUnits(addAmount, DECIMALS)],
        chain: CHAIN,
        ...FEES,
      });
      setProgress("Adding");
      const receipt = await pc.waitForTransactionReceipt({ hash });
      if (receipt.status !== "success") throw new Error("Couldn't add funds");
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

  const payIn = usePayIn(pc, walletClient as never, address);
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (screen !== "add" || !poolOn || !pc || vault.older) return;
    overdue(pc, vaultAddr).then(setLate, () => setLate(false));
  }, [screen, pc, vault.older, vaultAddr]);
  const addPrivately = async () => {
    if (!(await payIn.pay(vaultAddr))) return;
    toast.success("On its way. It arrives in about 5 minutes.");
    setBalance(undefined);
    setScreen("home");
  };
  const copyFundLink = async () => {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/fund#${vaultAddr}`);
      toast.success("Link copied. Open it where your other wallet is.");
    } catch {
      toast.error("Couldn't copy");
    }
  };
  /** The helper normally does this for everyone; anyone can always do it alone. */
  const collectNow = async () => {
    if (!pc || !walletClient) return;
    setBusy(true);
    try {
      const [from, to] = await pc.readContract({ address: POOL, abi: POOL_ABI, functionName: "nextFor", args: [vaultAddr] });
      if (from === to) return void toast("Everything has been collected");
      const hash = await walletClient.writeContract({
        address: POOL,
        abi: POOL_ABI,
        functionName: "collect",
        args: [vaultAddr],
        gas: collectGas(Number(to - from)),
        chain: CHAIN,
        ...FEES,
      });
      const receipt = await pc.waitForTransactionReceipt({ hash });
      if (receipt.status !== "success") throw new Error("Didn't go through. Try again.");
      setBalance(undefined);
      setLate(false);
      toast.success("Collected");
    } catch (e) {
      toast.error(errorText(e, "Couldn't collect"));
    } finally {
      setBusy(false);
    }
  };

  const send = async () => {
    if (!pc || !walletClient || !address) return;
    setScreen("sending");
    try {
      setProgress("Checking");
      const [secret, location] = await Promise.all([deriveSecret(credential, CHAIN.id, vaultAddr), currentLocation()]);
      setPin("");
      setPhrase("");
      setProgress("Securing");
      const fhevm = await getFhevm(pc);
      const [money, place] = await seal(fhevm, [
        { type: "euint64", value: parseUnits(amount, DECIMALS) },
        { type: "euint64", value: location },
      ]);
      // The PIN goes last: it is tied to the encrypted amount and location, so a copy is no use to anyone.
      const beside = { amount: money.handle, location: place.handle };
      const [credentialIn] = await seal(fhevm, [
        { type: "euint256", value: bindSecret(secret, vaultAddr, "send", to as `0x${string}`, beside) },
      ]);
      setProgress("Confirm in your wallet");
      const hash = await walletClient.writeContract({
        address: vaultAddr,
        abi: VAULT_ABI,
        functionName: "request",
        args: [
          to as `0x${string}`,
          money.handle,
          money.proof,
          credentialIn.handle,
          credentialIn.proof,
          place.handle,
          place.proof,
        ],
        chain: CHAIN,
        ...FEES,
      });
      setProgress("Sending");
      const receipt = await pc.waitForTransactionReceipt({ hash });
      if (receipt.status !== "success") throw new Error("Didn't go through. Try again.");
      setSentHash(hash);
      const next = [{ hash, to, amount, at: Date.now() }, ...loadSent(vaultAddr)];
      saveSent(vaultAddr, next);
      setSentTick((t) => t + 1);
      pingBluffAi(vaultAddr);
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
        address: vaultAddr,
        abi: VAULT_ABI,
        functionName: "release",
        chain: CHAIN,
        ...FEES,
      });
      const receipt = await pc.waitForTransactionReceipt({ hash });
      if (receipt.status !== "success") throw new Error("Release failed");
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
      <LogOut className="size-[15px] text-alarm" aria-hidden="true" />
      <span className="sr-only">Disconnect</span>
    </Pill>
  );

  /* ---- Gates ---- */
  const gate = (body: React.ReactNode, title = "Your wallet, with a poker face.", mine?: React.ReactNode) => (
    <Frame header={homeHeader}>
      <div className="flex flex-1 flex-col items-center justify-center gap-5 text-center">
        <span className="relative grid size-36 place-items-center">
          <span className="absolute inset-0 rounded-full bg-gold/10 blur-2xl" aria-hidden="true" />
          <Logo size={112} wordmark={false} className="relative" />
        </span>
        <h1 className="max-w-[16ch] text-[28px] leading-tight font-semibold tracking-[-.03em]">{title}</h1>
        <p className="max-w-[30ch] text-sm leading-relaxed text-dim">
          Private balance. Simple sends.
        </p>
        {mine}
      </div>
      <div className="flex flex-col gap-3">{body}</div>
    </Frame>
  );
  if (!isConnected) {
    return gate(
      <>
        <Button onClick={openWalletPicker} disabled={connecting}>
          {connecting ? (
            "Connecting…"
          ) : (
            <span className="inline-flex items-center justify-center gap-2">
              <LogIn className="size-[18px] text-[#16a34a]" aria-hidden="true" />
              Connect wallet
            </span>
          )}
        </Button>
        {/* Only before sign-in: the unlocked wallet never points at the alarm. */}
        <div className="flex justify-center gap-6 pt-1 text-sm text-dim">
          <Link href="/verify" className="flex items-center gap-1.5 py-2 hover:text-chalk">
            <ScanSearch className="size-4" aria-hidden="true" />
            Spot the fake
          </Link>
          <Link href="/guardian" className="flex items-center gap-1.5 py-2 hover:text-chalk">
            <ShieldCheck className="size-4" aria-hidden="true" />
            I&apos;m a guardian
          </Link>
        </div>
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
  if (!listReady) return gate(<p className="text-center font-mono text-sm text-dim">Loading…</p>, "Opening your wallet…");

  if (screen === "create" && address && pc && walletClient) {
    return (
      <CreateVault
        owner={address}
        publicClient={pc}
        walletClient={walletClient as never}
        onCancel={() => setScreen("home")}
        onDone={(v, name) => addVault(v, name)}
      />
    );
  }

  if (screen === "import") {
    const addExisting = async () => {
      if (!pc || !address) return;
      if (!isAddress(importAddr)) return toast.error("That isn't an address");
      setBusy(true);
      try {
        const [owner, older] = await Promise.all([
          pc.readContract({ address: importAddr, abi: VAULT_ABI, functionName: "owner" }),
          pc.readContract({ address: importAddr, abi: VAULT_ABI, functionName: "isSetup" }).catch(() => false),
        ]);
        if (owner.toLowerCase() !== address.toLowerCase()) return toast.error("This wallet isn't yours");
        if (older) return toast.error("That wallet is from an older version. Make a new one instead.");
        addVault(importAddr, importName || "My wallet");
        setImportAddr("");
        toast.success("Wallet added");
      } catch {
        toast.error("No Bluff wallet at that address");
      } finally {
        setBusy(false);
      }
    };
    return (
      <Frame header={<SubHeader title="Add existing" onBack={() => setScreen(vaults.length ? "settings" : "home")} />}>
        <div className="flex flex-col gap-1.5">
          <span className="text-xl font-semibold">Add a wallet you already own.</span>
          <span className="text-sm text-dim">Paste its address. Only wallets your account owns can be added.</span>
        </div>
        <label className="flex flex-col gap-1.5">
          <span className="font-mono text-[11px] tracking-[.08em] text-dim">WALLET ADDRESS</span>
          <input
            value={importAddr}
            onChange={(e) => setImportAddr(e.target.value.trim())}
            placeholder="0x…"
            spellCheck={false}
            className={`rounded-xl border-[1.5px] ${line} bg-transparent px-3.5 py-3 font-mono text-sm outline-none focus:border-chalk/60`}
          />
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="font-mono text-[11px] tracking-[.08em] text-dim">NAME ON THIS DEVICE</span>
          <input
            value={importName}
            onChange={(e) => setImportName(e.target.value)}
            className={`rounded-xl border-[1.5px] ${line} bg-transparent px-3.5 py-3 text-sm outline-none focus:border-chalk/60`}
          />
        </label>
        <div className="mt-auto">
          <Button onClick={() => void addExisting()} disabled={busy || !importAddr}>
            {busy ? "Checking…" : "Add wallet"}
          </Button>
        </div>
      </Frame>
    );
  }

  if (vaults.length === 0)
    return gate(
      <>
        {gas?.value === BigInt(0) && address && <FaucetHint address={address} />}
        <Button onClick={() => setScreen("create")}>Create wallet</Button>
        <Button ghost onClick={() => setScreen("import")}>
          Add existing
        </Button>
      </>,
      "Let's set up your wallet.",
      address && <MyAddress address={address} gas={gas?.value} />,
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
  const pendingLeft = vault.releaseAt === undefined ? 0 : vault.releaseAt - Math.floor(now / 1000);

  const nav = (active: Tab) => (
    <BottomNav active={active} onGo={(t) => (t === "amount" ? openSend() : setScreen(t))} />
  );

  // The same keypad for looking and for sending.
  const credentialEntry = usePhrase ? (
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
  );
  const credentialSwitch = (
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
  );

  /* ---- Screens ---- */
  if (screen === "peek") {
    return (
      <Frame header={<SubHeader title="Balance" onBack={() => setScreen("home")} />}>
        <div className="flex flex-col items-center gap-5 pt-1">
          <span className="text-sm text-dim">{activeName}</span>
          <span className="text-xl font-semibold">{usePhrase ? "Enter your phrase" : "Enter PIN"}</span>
        </div>
        {credentialEntry}
        <div className="mt-auto flex flex-col gap-3">
          <Button onClick={() => void reveal()} disabled={!credentialOk}>
            Show balance
          </Button>
          {credentialSwitch}
        </div>
      </Frame>
    );
  }

  if (screen === "add" && poolOn && !vault.older) {
    const working = busy || Boolean(payIn.progress);
    return (
      <Frame header={<SubHeader title="Add funds" onBack={working ? undefined : () => setScreen("home")} />}>
        <div className={`flex flex-col gap-4 rounded-3xl border ${line} p-5`}>
          <div className="flex flex-col gap-1">
            <span className="text-xl font-semibold">From another wallet</span>
            <span className="text-sm text-dim">Most private. It goes through a shared pool, so nobody sees it was for you.</span>
          </div>
          <Button onClick={() => void copyFundLink()} disabled={working}>
            <span className="inline-flex items-center justify-center gap-2">
              <Copy className="size-[18px]" aria-hidden="true" />
              Copy private link
            </span>
          </Button>
        </div>
        <div className={`flex flex-col gap-4 rounded-3xl border ${line} p-5`}>
          <div className="flex flex-col gap-1">
            <span className="text-xl font-semibold">From this one</span>
            <span className="text-sm text-dim">Quicker, but people can see this wallet paid into the pool.</span>
          </div>
          <AmountPicker size={payIn.size} onPick={payIn.setSize} disabled={working} />
          <Button ghost onClick={() => void addPrivately()} disabled={working}>
            {payIn.progress ? `${payIn.progress}…` : `Pay in ${POOL_AMOUNTS[payIn.size].toLocaleString("en-US")} USDC`}
          </Button>
          <span className="text-center text-xs text-dim">Test USDC · free on testnet · 1 confirmation</span>
        </div>
        <div className="mt-auto flex flex-col gap-3 text-center">
          <span className="text-sm text-dim">Arrives in about 5 minutes.</span>
          {late && (
            <button
              type="button"
              onClick={() => void collectNow()}
              disabled={working}
              className="py-1 text-sm font-semibold text-teal hover:text-chalk disabled:opacity-40"
            >
              {busy ? "Collecting…" : "Something is late. Collect it yourself"}
            </button>
          )}
        </div>
      </Frame>
    );
  }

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
          <Row k="Network fee" v="≈ 0.0001 tBNB" sub="1 confirmation" />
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
    const paste = async () => {
      try {
        setTo((await navigator.clipboard.readText()).trim());
      } catch {
        toast.error("Couldn't read the clipboard");
      }
    };
    return (
      <Frame header={<SubHeader title="Send" onBack={() => setScreen("home")} />}>
        <div className="flex flex-col items-center gap-2.5 pt-2">
          <Coin confidential size={56} />
          <span className="font-semibold">cUSDC</span>
        </div>
        <label className="flex flex-col gap-2">
          <span className="font-semibold">To</span>
          <span className={`flex items-center gap-2 rounded-2xl border-[1.5px] ${line} px-4 focus-within:border-chalk/60`}>
            <input
              value={to}
              onChange={(e) => setTo(e.target.value.trim())}
              placeholder="Paste an address (0x…)"
              spellCheck={false}
              className="min-w-0 flex-1 bg-transparent py-4 font-mono text-sm outline-none placeholder:font-sans placeholder:text-dim"
            />
            <button type="button" onClick={paste} className="shrink-0 font-mono text-xs text-teal hover:text-chalk">
              PASTE
            </button>
          </span>
          {to !== "" && !toOk && <span className="text-xs text-alarm">That isn&apos;t a valid address.</span>}
        </label>
        <label className="flex flex-col gap-2">
          <span className="font-semibold">Amount</span>
          <span className={`flex items-center gap-2 rounded-2xl border-[1.5px] ${line} px-4 focus-within:border-chalk/60`}>
            <input
              inputMode="decimal"
              value={amount}
              placeholder="0"
              onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/gu, ""))}
              className="min-w-0 flex-1 bg-transparent py-4 text-lg outline-none placeholder:text-dim"
            />
            <span className="shrink-0 font-semibold">cUSDC</span>
          </span>
          <span className="flex items-center justify-between text-sm text-dim">
            {tooMuch ? (
              <span className="text-xs text-alarm">Not enough balance</span>
            ) : (
              <span className="font-mono text-xs">Amount stays encrypted</span>
            )}
            {balance === undefined ? (
              <span>Balance hidden</span>
            ) : (
              <span>
                {money(balance)} available{" "}
                <button
                  type="button"
                  onClick={() => setAmount(money(balance))}
                  className="font-semibold text-teal hover:text-chalk"
                >
                  Max
                </button>
              </span>
            )}
          </span>
        </label>
        <div className="mt-auto">
          <Button onClick={() => setScreen("review")} disabled={!amountOk || !toOk}>
            Continue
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
          <Row k="Amount on-chain" v="Encrypted" />
          <Row k="Network" v="BNB Smart Chain testnet" />
          <Row k="Network fee" v="≈ 0.0002 tBNB" sub="estimate" />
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
        {credentialEntry}
        <div className="mt-auto flex flex-col gap-3">
          <Button onClick={send} disabled={!credentialOk}>
            Send
          </Button>
          {credentialSwitch}
        </div>
      </Frame>
    );
  }

  if (screen === "sending" || screen === "peeking") {
    return (
      <Frame header={<SubHeader title={screen === "sending" ? "Sending" : "Balance"} />}>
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

  if (screen === "detail") {
    const r = activity.find((x) => (x.hash || "pending") === detail);
    const isCurrent = r !== undefined && r === current;
    return (
      <Frame header={<SubHeader title="Sent" onBack={() => setScreen("activity")} />}>
        {r ? (
          <>
            <div className="flex flex-col items-center gap-1.5 pt-2">
              <span className={`grid size-12 place-items-center rounded-full border ${line}`}>
                <ArrowUpRight className="size-5" aria-hidden="true" />
              </span>
              <span className="pt-2 text-4xl font-semibold tracking-[-.03em]">
                {r.amount ? `${r.amount} cUSDC` : "cUSDC"}
              </span>
            </div>
            <div className="flex flex-col">
              <Row k="To" v={short(r.to)} />
              {r.at > 0 && <Row k="Date" v={when(r.at)} />}
              {/* No timer on purpose: the app never says how long a transfer waits (README: design choices). */}
              <Row k="Status" v={isCurrent ? (pendingLeft > 0 ? "Processing" : "Ready to release") : "Completed"} />
              <Row k="Network" v="BNB Smart Chain testnet" />
            </div>
            {r.hash && (
              <a className="font-mono text-sm underline-offset-4 hover:underline" href={`${EXPLORER}/tx/${r.hash}`}>
                View transaction →
              </a>
            )}
            {isCurrent && pendingLeft <= 0 && (
              <div className="mt-auto">
                <Button onClick={release} disabled={busy}>
                  {busy ? "Releasing…" : "Release now"}
                </Button>
              </div>
            )}
          </>
        ) : (
          <p className="text-sm text-dim">Not found on this device.</p>
        )}
      </Frame>
    );
  }

  if (screen === "settings") {
    return (
      <Frame header={<SubHeader title="Settings" />} nav={nav("settings")}>
        <div className="flex flex-col">
          <span className="pb-1 font-mono text-[11px] tracking-[.08em] text-dim">WALLETS</span>
          {vaults.map((v) => (
            <div key={v.address} className={`flex items-center gap-3 border-b ${line} py-3`}>
              <AddressAvatar address={v.address} size={28} />
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                {renaming === v.address ? (
                  <input
                    autoFocus
                    defaultValue={v.name}
                    aria-label="Wallet name"
                    onBlur={(e) => {
                      renameVault(v.address, e.target.value.trim() || v.name);
                      setRenaming(undefined);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                    }}
                    className="rounded-md border border-chalk/30 bg-transparent px-2 py-0.5 text-sm outline-none"
                  />
                ) : (
                  <button
                    type="button"
                    onClick={() => setRenaming(v.address)}
                    className="truncate text-left text-sm font-semibold hover:underline"
                    title="Rename"
                  >
                    {v.name}
                  </button>
                )}
                <span className="font-mono text-[11px] text-dim">{short(v.address)}</span>
              </div>
              {v.address === vaultAddr ? (
                <span className="flex items-center gap-1 text-xs text-teal">
                  <Check className="size-3.5" aria-hidden="true" />
                  In use
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => switchVault(v.address)}
                  className={`rounded-full border ${line} px-3 py-1 text-xs hover:border-chalk/40`}
                >
                  Use
                </button>
              )}
            </div>
          ))}
          <div className="grid grid-cols-2 gap-2 pt-3">
            <Button ghost onClick={() => setScreen("create")}>
              New wallet
            </Button>
            <Button ghost onClick={() => setScreen("import")}>
              Add existing
            </Button>
          </div>
          <span className="pt-2 text-[11px] text-dim">Names stay on this device. Tap a name to rename it.</span>
        </div>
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
                  void navigator.clipboard.writeText(vaultAddr).then(() => toast.success("Address copied"));
                }}
                className="flex items-center gap-1.5 font-mono hover:text-chalk/80"
              >
                {short(vaultAddr)} <Copy className="size-3.5" aria-hidden="true" />
              </button>
            }
          />
          <Row
            k="Explorer"
            v={
              <a className="hover:underline" href={`${EXPLORER}/address/${vaultAddr}`} target="_blank" rel="noreferrer">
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
        {activity.length === 0 ? (
          <p className="text-sm text-dim">No activity yet.</p>
        ) : (
          <div className="flex flex-col">
            {activity.map((r) => (
              <button
                key={r.hash || "pending"}
                type="button"
                onClick={() => {
                  setDetail(r.hash || "pending");
                  setScreen("detail");
                }}
                className={`flex items-center gap-3 border-b ${line} py-3.5 text-left hover:bg-chalk/[.03]`}
              >
                <span className={`grid size-10 shrink-0 place-items-center rounded-full border ${line}`}>
                  <ArrowUpRight className="size-[18px]" aria-hidden="true" />
                </span>
                <span className="flex flex-1 flex-col gap-0.5">
                  <span className="font-semibold">Sent</span>
                  <span className="font-mono text-xs text-dim">to {short(r.to)}</span>
                </span>
                <span className="flex flex-col items-end gap-0.5">
                  <span className="font-semibold">{r.amount ? `−${r.amount} cUSDC` : "cUSDC"}</span>
                  <span className="text-xs text-dim">{when(r.at)}</span>
                </span>
              </button>
            ))}
          </div>
        )}
        <a
          className={`rounded-2xl border ${line} p-4 text-sm hover:border-chalk/40`}
          href={`${EXPLORER}/address/${vaultAddr}`}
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
      openSend,
      false,
    ],
    ["Add funds", <Plus key="a" className="size-[22px]" aria-hidden="true" />, () => setScreen("add"), false],
    ["Activity", <ListFilter key="l" className="size-[22px]" aria-hidden="true" />, () => setScreen("activity"), false],
  ];
  return (
    <Frame header={homeHeader} nav={nav("home")}>
      <div className="flex flex-col gap-2 pt-1">
        <div className="flex items-center justify-between pb-2">
          <button
            type="button"
            onClick={() => setScreen("settings")}
            className="flex items-center gap-1.5 text-sm text-dim hover:text-chalk"
            title="Switch wallet"
          >
            <span className="font-semibold text-chalk">{activeName}</span> · Balance
          </button>
          {accountChip}
        </div>
        <div className="flex items-center gap-3.5">
          <span
            className={`leading-none font-semibold ${
              balance === undefined ? "text-[30px] leading-[44px] tracking-[.12em]" : "text-[44px] tracking-[-.03em]"
            }`}
          >
            {balance === undefined ? "●●●●●●" : money(balance)}
          </span>
          <Pill onClick={toggleBalance} title={balance === undefined ? "Reveal balance" : "Hide balance"}>
            {balance === undefined ? (
              <Eye className="size-[15px]" aria-hidden="true" />
            ) : (
              <EyeOff className="size-[15px]" aria-hidden="true" />
            )}
            {balance === undefined ? "Reveal" : "Hide"}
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
              {balance === undefined ? "••••" : money(balance)}
            </span>
            <span className="text-[11px] text-dim">{balance === undefined ? "Hidden" : "cUSDC"}</span>
          </div>
        </div>
      </div>
    </Frame>
  );
}
