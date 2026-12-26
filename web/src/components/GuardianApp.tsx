"use client";

import { useQuery } from "@tanstack/react-query";
import { Copy, LogIn, LogOut, Send } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { formatUnits, isAddress, type PublicClient, parseEventLogs } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import {
  useAccount,
  useConnect,
  useDisconnect,
  usePublicClient,
  useReadContracts,
  useSwitchChain,
  useWalletClient,
} from "wagmi";

import { useFamilyInvite } from "@/components/FamilyInvite";
import { FamilyWaiting } from "@/components/FamilyWaiting";
import { Logo } from "@/components/Logo";
import { openWalletPicker } from "@/components/Providers";
import { SiteLinks } from "@/components/SiteLinks";
import { useBluffAiOn } from "@/lib/bluffai/client";
import { unpackLocation, unpackNote } from "@/lib/credential";
import { CANCEL, limitChanges, type MoveState, ownerChanges, readMoveState, readStopState, type StopState, SWEEP, untouched } from "@/lib/stop";
import { getFhevm, userDecrypt } from "@/lib/fhe";
import { type LocationStatus, locationStatus, turnOnLocation } from "@/lib/location";
import { CHAIN, DECIMALS, FEES, VAULT, VAULT_ABI } from "@/lib/vault";
import { activeOf, type SavedVault, vaultsOf } from "@/lib/vaultList";

// The guardian watch. Guardians decrypt the alarm only; alert contacts also get the SOS note and
// both locations. Everything is decrypted in this tab after a gas-free signature.

const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const ZERO = /^0x0*$/u;
const EXPLORER = "https://testnet.bscscan.com";

type Alert = { note?: string; first?: { lat: number; lon: number }; latest?: { lat: number; lon: number } };

function Hud({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={`rounded-xl border-[1.5px] border-chalk/70 bg-void font-mono text-[13px] tracking-[.04em] ${className}`}>
      {children}
    </div>
  );
}

function Button({
  children,
  onClick,
  disabled,
  ghost,
  danger,
}: {
  children: React.ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  ghost?: boolean;
  danger?: boolean;
}) {
  const look = ghost
    ? "border-[1.5px] border-chalk/40 text-chalk hover:border-chalk"
    : danger
      ? "bg-alarm text-void hover:brightness-110"
      : "bg-gold text-void hover:brightness-110";
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`w-full px-6 py-4 font-mono text-[15px] font-bold tracking-[.04em] transition disabled:cursor-not-allowed disabled:opacity-40 ${look}`}
    >
      {children}
    </button>
  );
}

function Shell({ children, right }: { children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <main className="min-h-dvh bg-void px-6 lg:px-28">
      <nav className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 py-8" aria-label="Site">
        <Link href="/" aria-label="Bluff home">
          <Logo size={36} />
        </Link>
        <SiteLinks current="/guardian" className={right ? "order-last w-full md:order-none md:w-auto" : ""} />
        {right}
      </nav>
      <div className="mx-auto flex max-w-[720px] flex-col gap-5 pt-6 pb-24">{children}</div>
    </main>
  );
}

function useStopState(publicClient: PublicClient | undefined, hasPending: boolean, vault: `0x${string}`) {
  return useQuery({
    queryKey: ["stop-state", vault, hasPending],
    enabled: Boolean(publicClient) && hasPending,
    refetchInterval: 8_000,
    queryFn: () => readStopState(publicClient!, vault),
  });
}

function Approvals({ label, count }: { label: string; count: number }) {
  return (
    <>
      <div className="flex items-center justify-between">
        <span>{label}</span>
        <span className={count > 0 ? "text-gold" : "text-dim"}>{count} / 2</span>
      </div>
      <div className="grid grid-cols-2 gap-2" aria-hidden="true">
        {[0, 1].map((i) => (
          <div key={i} className="h-2.5 overflow-hidden bg-chalk/10">
            <div
              className={`h-full bg-gold transition-[width] duration-700 ease-out ${
                i < count ? "w-full" : i === count && count > 0 ? "stop-waiting w-full" : "w-0"
              }`}
            />
          </div>
        ))}
      </div>
    </>
  );
}

function StopProgress({ state, me }: { state: StopState; me?: string }) {
  const count = state.open ? state.open.approved.filter(Boolean).length : 0;
  return (
    <div className="flex flex-col gap-4">
      <Approvals label="STOP APPROVALS" count={count} />
      <ul className="flex flex-col gap-2">
        {state.guardians.map((g, i) => {
          const done = state.open?.approved[i] ?? false;
          const isMe = me !== undefined && g.toLowerCase() === me.toLowerCase();
          return (
            <li key={g} className="flex items-center justify-between gap-3">
              <span className={isMe ? "text-chalk" : "text-dim"}>
                Guardian {i + 1} · {short(g)}
                {isMe ? " (you)" : ""}
              </span>
              {done ? (
                <span className="text-gold">APPROVED ✓</span>
              ) : state.open ? (
                <span className="text-dim">
                  WAITING<span className="blink">…</span>
                </span>
              ) : (
                <span className="text-dim/60">—</span>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/**
 * Everything but the waiting payment, moved to the owner's recovery address by two guardians. The card
 * keeps its height, so "Not now" lands where the first button was and a double tap can't move money.
 */
function RestOfMoney({
  state,
  alarm,
  hasPending,
  readOnly,
  busy,
  checking,
  hash,
  onCheck,
  onMove,
}: {
  state: MoveState;
  alarm?: boolean;
  hasPending: boolean;
  readOnly: boolean;
  busy: boolean;
  checking: boolean;
  hash?: `0x${string}`;
  onCheck: () => void;
  onMove: () => Promise<void>;
}) {
  const [sure, setSure] = useState(false);
  const { open, movedAt, recovery } = state;
  const asked = open && !open.mine;
  const moved = !open && movedAt !== undefined;
  const asking = sure && !open;
  const move = () => void onMove().then(() => setSure(false));
  const title = asked
    ? "A guardian asked to move it"
    : open
      ? "Waiting for one more"
      : asking
        ? "Move it all?"
        : moved
          ? `Moved on ${new Date(movedAt * 1000).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}`
          : "Still in the wallet";
  return (
    <Hud className={`flex flex-col p-6 ${readOnly ? "" : "min-h-[368px]"}`}>
      <span>REST OF THE MONEY:</span>
      <div className="mt-2 font-sans text-2xl font-medium">{title}</div>
      <p className="mt-3 text-dim">To their recovery address</p>
      <p className="mt-1 text-[14px] leading-relaxed break-all">{recovery}</p>
      {(asked || asking) && <p className="mt-2 text-alarm">This can&apos;t be undone.</p>}
      {moved && !asking && (
        <>
          <p className="mt-2 text-dim">
            {hasPending ? "The waiting payment is separate. Stop it above." : "A stopped payment or new money stays in the wallet."}
          </p>
          {hash && (
            <a className="mt-3 self-start underline underline-offset-4" href={`${EXPLORER}/tx/${hash}`} target="_blank" rel="noreferrer">
              View transaction →
            </a>
          )}
        </>
      )}
      <div className="mt-auto flex w-full max-w-sm flex-col gap-3 pt-5">
        {open && (
          <div className="flex flex-col gap-4 pb-2">
            <Approvals label="MOVE APPROVALS" count={1} />
          </div>
        )}
        {readOnly ? (
          <p className="text-dim">Demo helpers hold no gas. Connect a guardian wallet to move it.</p>
        ) : asked && alarm === undefined ? (
          <Button onClick={onCheck} disabled={checking}>
            {checking ? "DECRYPTING…" : "CHECK THE ALARM FIRST"}
          </Button>
        ) : asked ? (
          <Button onClick={move} disabled={busy}>
            {busy ? "CONFIRM IN WALLET…" : "APPROVE THE MOVE (2 / 2)"}
          </Button>
        ) : open ? null : asking ? (
          <>
            <Button onClick={move} disabled={busy}>
              {busy ? "CONFIRM IN WALLET…" : "YES, MOVE IT (1 / 2)"}
            </Button>
            <Button ghost onClick={() => setSure(false)} disabled={busy}>
              NOT NOW
            </Button>
          </>
        ) : (
          <Button ghost={moved} onClick={() => setSure(true)}>
            {moved ? "MOVE WHAT'S LEFT" : "MOVE THE REST TO SAFETY"}
          </Button>
        )}
      </div>
    </Hud>
  );
}

function LocationCard({ label, loc }: { label: string; loc?: { lat: number; lon: number } }) {
  // 0, 0 means the phone didn't share a location that time (permission blocked or timed out).
  const shared = loc !== undefined && !(Math.abs(loc.lat) < 1e-4 && Math.abs(loc.lon) < 1e-4);
  return (
    <div className="flex flex-col gap-3">
      <span className="text-dim">{label}</span>
      {shared ? (
        <>
          <iframe
            title={label}
            src={`https://maps.google.com/maps?q=${loc.lat},${loc.lon}&z=16&output=embed`}
            className="h-[280px] w-full rounded-lg border-[1.5px] border-chalk/30"
            loading="lazy"
            referrerPolicy="no-referrer"
          />
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-dim">
              {loc.lat.toFixed(5)}, {loc.lon.toFixed(5)}
            </span>
            <a
              className="bg-gold px-4 py-2.5 font-bold text-void hover:brightness-110"
              href={`https://www.google.com/maps/search/?api=1&query=${loc.lat},${loc.lon}`}
              target="_blank"
              rel="noreferrer"
            >
              OPEN IN GOOGLE MAPS →
            </a>
          </div>
        </>
      ) : (
        <span className="text-lg">Not shared that time</span>
      )}
    </div>
  );
}

const holdText = (s: number) => (s % 3600 === 0 ? `${s / 3600} h` : `${Math.round(s / 60)} min`);

/** For the vault's owner. It lives here, not in the wallet, so the wallet never hints at guardians. */
function ShareWithPeople({
  vault,
  owner,
  wallet,
  publicClient,
  mine,
  onPick,
}: {
  vault: `0x${string}`;
  owner: `0x${string}`;
  wallet?: { signMessage: (args: never) => Promise<`0x${string}`> };
  publicClient?: PublicClient;
  mine: SavedVault[];
  onPick: (vault: `0x${string}`) => void;
}) {
  const aiOn = useBluffAiOn(vault, publicClient, true);
  const invite = useFamilyInvite(vault, owner, wallet);
  const { data: rules } = useReadContracts({
    contracts: (["holdNew", "holdSeasoned", "seasoning"] as const).map((functionName) => ({
      address: vault,
      abi: VAULT_ABI,
      functionName,
      chainId: CHAIN.id,
    })),
  });
  const [holdNew, holdSeasoned, seasoning] = (rules ?? []).map((r) =>
    r.result === undefined ? "…" : holdText(Number(r.result)),
  );
  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/guardian?vault=${vault}`);
      toast.success("Guardian link copied");
    } catch {
      toast.error("Couldn't copy");
    }
  };
  return (
    <>
      <h1 className="text-5xl leading-[.95] font-semibold tracking-[-.045em] sm:text-7xl">Share with your people.</h1>
      <p className="max-w-md font-mono text-dim">
        Your guardians and alert contact open this link to watch your vault. Do this when you&apos;re alone: your wallet
        never shows it.
      </p>
      {mine.length > 1 && (
        <div className="flex flex-wrap gap-2 font-mono text-sm" role="group" aria-label="Which wallet">
          {mine.map((v) => (
            <button
              key={v.address}
              type="button"
              aria-pressed={v.address === vault}
              onClick={() => onPick(v.address)}
              className={`border-[1.5px] px-3 py-2 ${v.address === vault ? "border-gold text-gold" : "border-chalk/40 hover:border-chalk"}`}
            >
              {v.name}
            </button>
          ))}
        </div>
      )}
      <div className="flex max-w-sm flex-col gap-3">
        <Button onClick={() => void copyLink()}>
          <span className="inline-flex items-center justify-center gap-2">
            <Copy className="size-[18px]" aria-hidden="true" />
            COPY GUARDIAN LINK
          </span>
        </Button>
        {aiOn && (
          <Button ghost onClick={invite.press} disabled={invite.busy}>
            <span className="inline-flex items-center justify-center gap-2">
              <Send className="size-[18px]" aria-hidden="true" />
              {invite.busy ? "SIGN IN YOUR WALLET…" : invite.ready ? "SHARE THE INVITE" : "INVITE FAMILY ON TELEGRAM"}
            </span>
          </Button>
        )}
      </div>
      <dl className="flex max-w-sm flex-col gap-2.5 border-t-2 border-dashed border-chalk/40 pt-5 font-mono text-sm">
        {[
          ["Vault", short(vault)],
          ["New addresses wait", holdNew ?? "…"],
          ["Become known after", seasoning ?? "…"],
          ["Known addresses wait", holdSeasoned ?? "…"],
        ].map(([k, v]) => (
          <div key={k} className="flex justify-between gap-4">
            <dt className="text-dim">{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
        <LocationRow />
      </dl>
    </>
  );
}

/** Whether this phone will put the owner's place in an alarm. Here, not in the wallet, for the same reason. */
function LocationRow() {
  const [place, setPlace] = useState<LocationStatus>();
  const [asking, setAsking] = useState(false);
  useEffect(() => {
    void locationStatus().then(setPlace);
  }, []);
  const turnOn = async () => {
    setAsking(true);
    const now = await turnOnLocation();
    setPlace(now === "no-signal" ? "on" : now);
    setAsking(false);
    if (now === "blocked") toast.error("Allow location for this site in your browser or phone settings.");
    if (now === "no-signal") toast("Location is on, but your phone has no signal for it yet.");
  };
  return (
    <div className="flex justify-between gap-4">
      <dt className="text-dim">Location in an alarm</dt>
      <dd>
        {place === undefined ? (
          "…"
        ) : place === "on" ? (
          "On"
        ) : (
          <button
            type="button"
            onClick={() => void turnOn()}
            disabled={asking}
            className="-my-2 py-2 text-gold underline underline-offset-4 disabled:opacity-60"
          >
            {asking ? "Finding you…" : place === "blocked" ? "Blocked. Try again" : "Off. Turn on"}
          </button>
        )}
      </dd>
    </div>
  );
}

export function GuardianApp() {
  const { address, chainId, isConnected } = useAccount();
  const { isPending: connecting } = useConnect();
  const { disconnect } = useDisconnect();
  const { switchChain } = useSwitchChain();
  const publicClient = usePublicClient({ chainId: CHAIN.id });
  const { data: walletClient } = useWalletClient();

  // Which vault: ?vault=0x… in the link, else the connected owner's own vault on this device, else the
  // default. Demo helpers (test keys a new vault was created with) live on this device and can stand
  // in for a guardian or contact to decrypt.
  const [linked, setLinked] = useState<`0x${string}`>();
  const [mine, setMine] = useState<{ owner: string; vaults: SavedVault[]; active?: `0x${string}` }>();
  const own = mine && mine.owner === address ? mine : undefined;
  const vaultAddr = linked ?? own?.active ?? own?.vaults[0]?.address ?? VAULT;
  const [helperKeys, setHelperKeys] = useState<string[]>([]);
  const [helperIdx, setHelperIdx] = useState<number>();
  useEffect(() => {
    const t = setTimeout(() => {
      const q = new URLSearchParams(window.location.search).get("vault");
      if (q && isAddress(q)) setLinked(q);
    }, 0);
    return () => clearTimeout(t);
  }, []);
  useEffect(() => {
    const t = setTimeout(() => {
      if (address) setMine({ owner: address, vaults: vaultsOf(address), active: activeOf(address) });
      try {
        const all = JSON.parse(window.localStorage.getItem("bluff.helpers.v1") ?? "{}") as Record<string, string[]>;
        setHelperKeys(all[vaultAddr.toLowerCase()] ?? []);
      } catch {
        setHelperKeys([]);
      }
    }, 0);
    return () => clearTimeout(t);
  }, [address, vaultAddr]);
  const helper = useMemo(
    () => (helperIdx === undefined ? undefined : privateKeyToAccount(helperKeys[helperIdx] as `0x${string}`)),
    [helperIdx, helperKeys],
  );
  const HELPER_ROLES = ["Guardian 1", "Guardian 2", "Guardian 3", "Alert contact"];

  const me = helper?.address ?? address ?? "0x0000000000000000000000000000000000000000";
  const { data, refetch, isLoading } = useReadContracts({
    contracts: [
      { address: vaultAddr, abi: VAULT_ABI, functionName: "isGuardian", args: [me], chainId: CHAIN.id },
      { address: vaultAddr, abi: VAULT_ABI, functionName: "isContact", args: [me], chainId: CHAIN.id },
      { address: vaultAddr, abi: VAULT_ABI, functionName: "hasPending", chainId: CHAIN.id },
      { address: vaultAddr, abi: VAULT_ABI, functionName: "pendingTo", chainId: CHAIN.id },
      { address: vaultAddr, abi: VAULT_ABI, functionName: "releaseAt", chainId: CHAIN.id },
      { address: vaultAddr, abi: VAULT_ABI, functionName: "owner", chainId: CHAIN.id },
    ],
    query: { enabled: Boolean(helper ?? address), refetchInterval: 15_000 },
  });
  const [g, c, hp, pt, ra, ow] = (data ?? []).map((r) => r.result);
  const isGuardian = Boolean(g);
  const isContact = Boolean(c);
  const hasPending = Boolean(hp);
  const pendingTo = pt as `0x${string}` | undefined;
  const releaseAt = ra === undefined ? undefined : Number(ra as bigint);
  const owner = ow as `0x${string}` | undefined;

  const [checking, setChecking] = useState(false);
  const [alarm, setAlarm] = useState<boolean>();
  const [alert, setAlert] = useState<Alert>();
  /** Whether the latest payment used a wrong PIN. The alarm stays on after an incident; this doesn't. */
  const [forced, setForced] = useState<boolean>();
  const [stopping, setStopping] = useState(false);
  const [now, setNow] = useState(0);
  useEffect(() => {
    const tick = () => setNow(Math.floor(Date.now() / 1000));
    const first = setTimeout(tick, 0);
    const t = setInterval(tick, 30_000);
    return () => {
      clearTimeout(first);
      clearInterval(t);
    };
  }, []);

  // Start the large key download early.
  useEffect(() => {
    if ((isGuardian || isContact) && publicClient) void getFhevm(publicClient as PublicClient).catch(() => undefined);
  }, [isGuardian, isContact, publicClient]);

  const check = async () => {
    if (!publicClient || (!walletClient && !helper)) return;
    setChecking(true);
    try {
      if (await untouched(publicClient as PublicClient, vaultAddr)) {
        setAlarm(false);
        setForced(false);
        setAlert(undefined);
        return;
      }
      const fhevm = await getFhevm(publicClient as PublicClient);
      const latch = await publicClient.readContract({ address: vaultAddr, abi: VAULT_ABI, functionName: "latchHandle" });
      const payment = await publicClient
        .readContract({ address: vaultAddr, abi: VAULT_ABI, functionName: "pendingForcedHandle" })
        .catch(() => undefined); // vaults from before v0.7
      const handles: `0x${string}`[] = [latch];
      let alertHandles: readonly [readonly `0x${string}`[], `0x${string}`, `0x${string}`] | undefined;
      if (isContact) {
        alertHandles = await publicClient.readContract({ address: vaultAddr, abi: VAULT_ABI, functionName: "alertHandles" });
        const [note, first, latest] = alertHandles;
        if (![...note, first, latest].some((h) => ZERO.test(h))) handles.push(...note, first, latest);
      }
      const signer = helper
        ? { account: { address: helper.address }, signTypedData: (d: never) => helper.signTypedData(d) }
        : walletClient;
      const values = await userDecrypt(fhevm, payment ? [...handles, payment] : handles, vaultAddr, signer as never);
      setForced(payment ? values.pop() === true : undefined);
      const raised = values[0] === true;
      setAlarm(raised);
      if (raised && values.length === 7) {
        const words = values.slice(1, 5).map((v) => BigInt(v as bigint));
        setAlert({
          note: unpackNote(words) || undefined,
          first: unpackLocation(BigInt(values[5] as bigint)),
          latest: unpackLocation(BigInt(values[6] as bigint)),
        });
      } else setAlert(undefined);
    } catch (e) {
      const msg = (e as Error).message.split("\n")[0] ?? "Check failed";
      toast.error(/rejected|denied/iu.test(msg) ? "Signature cancelled" : msg.slice(0, 140));
    } finally {
      setChecking(false);
    }
  };

  const stopState = useStopState(publicClient as PublicClient | undefined, hasPending, vaultAddr);
  const myIndex = stopState.data?.guardians.findIndex((x) => x.toLowerCase() === address?.toLowerCase()) ?? -1;
  const iApproved = myIndex >= 0 && (stopState.data?.open?.approved[myIndex] ?? false);

  /** Approves the open cancel if there is one, otherwise starts it. Never starts a second one. */
  const stop = async () => {
    if (!publicClient || !walletClient || !address || iApproved) return;
    setStopping(true);
    try {
      const fresh = (await stopState.refetch()).data;
      const open = fresh?.open;
      const idx = fresh?.guardians.findIndex((x) => x.toLowerCase() === address.toLowerCase()) ?? -1;
      if (open && idx >= 0 && open.approved[idx]) {
        toast("You already approved. Waiting for another guardian.");
        return;
      }
      const hash = open
        ? await walletClient.writeContract({ address: vaultAddr, abi: VAULT_ABI, functionName: "approve", args: [open.id], chain: CHAIN, ...FEES })
        : await walletClient.writeContract({ address: vaultAddr, abi: VAULT_ABI, functionName: "proposeAction", args: [CANCEL], chain: CHAIN, ...FEES });
      const receipt = await publicClient.waitForTransactionReceipt({ hash });
      await refetch();
      await stopState.refetch();
      const stopped = parseEventLogs({ abi: VAULT_ABI, logs: receipt.logs, eventName: "Cancelled" }).length > 0;
      if (receipt.status !== "success") toast.error("That didn't go through. The payment may have left already.");
      else toast.success(stopped ? "Transfer stopped" : "Your approval is in. Waiting for one more guardian.");
    } catch (e) {
      const msg = (e as Error).message.split("\n")[0] ?? "Failed";
      toast.error(/rejected|denied/iu.test(msg) ? "Cancelled in wallet" : msg.slice(0, 140));
    } finally {
      setStopping(false);
    }
  };

  const moves = useQuery({
    queryKey: ["move-state", vaultAddr, me],
    enabled: Boolean(publicClient) && isGuardian,
    refetchInterval: 8_000,
    queryFn: () => readMoveState(publicClient as PublicClient, vaultAddr, me as `0x${string}`),
  });
  const [moving, setMoving] = useState(false);
  const [moveHash, setMoveHash] = useState<`0x${string}`>();
  /** Approves a move another guardian asked for, otherwise asks for one. */
  const moveRest = async () => {
    if (!publicClient || !walletClient || !moves.data) return;
    setMoving(true);
    try {
      const fresh = (await moves.refetch({ throwOnError: true })).data!;
      if (fresh.recovery !== moves.data.recovery) {
        toast.error("The recovery address just changed. Check it again.");
        return;
      }
      if (fresh.open?.mine) {
        toast("You already approved. Waiting for another guardian.");
        return;
      }
      const hash = fresh.open
        ? await walletClient.writeContract({ address: vaultAddr, abi: VAULT_ABI, functionName: "approve", args: [fresh.open.id], chain: CHAIN, ...FEES })
        : await walletClient.writeContract({ address: vaultAddr, abi: VAULT_ABI, functionName: "proposeAction", args: [SWEEP], chain: CHAIN, ...FEES });
      const receipt = await publicClient.waitForTransactionReceipt({ hash });
      const done = parseEventLogs({ abi: VAULT_ABI, logs: receipt.logs, eventName: "Swept" }).length > 0;
      if (receipt.status !== "success") toast.error("That didn't go through. Nothing was moved.");
      else {
        setMoveHash(done ? hash : undefined);
        toast.success(done ? "Moved to the recovery address" : "Your approval is in. Waiting for one more guardian.");
      }
      await moves.refetch();
    } catch (e) {
      const msg = (e as Error).message.split("\n")[0] ?? "Failed";
      toast.error(/rejected|denied/iu.test(msg) ? "Cancelled in wallet" : msg.slice(0, 140));
    } finally {
      setMoving(false);
    }
  };

  const changes = useQuery({
    queryKey: ["owner-changes", vaultAddr],
    enabled: Boolean(publicClient) && isGuardian,
    refetchInterval: 60_000,
    queryFn: async () => {
      const pc = publicClient as PublicClient;
      const count = await pc.readContract({ address: vaultAddr, abi: VAULT_ABI, functionName: "proposalCount" });
      const from = count > 30n ? count - 30n : 0n;
      const [owners, limits] = await Promise.all([
        ownerChanges(pc, vaultAddr, from, count),
        limitChanges(pc, vaultAddr, me as `0x${string}`, from, count),
      ]);
      const objected = await Promise.all(
        owners.map(({ id }) =>
          pc.readContract({ address: vaultAddr, abi: VAULT_ABI, functionName: "vetoedBy", args: [id, me as `0x${string}`] }),
        ),
      );
      return { owners: owners.map((c, i) => ({ ...c, mine: objected[i] })), limits };
    },
  });
  const familyQuery = useQuery({
    queryKey: ["family", vaultAddr],
    enabled: isGuardian,
    queryFn: async () => {
      const res = await fetch(`/api/bluff-ai/family?vault=${vaultAddr}`);
      return (res.ok ? await res.json() : {}) as { people?: number; waiting?: number; held?: number };
    },
  });
  const family = familyQuery.data;

  /** The limits in a proposal, once this guardian has opened them. */
  const [opened, setOpened] = useState<Record<string, [string, string]>>({});
  const openLimits = async (id: bigint) => {
    if (!publicClient || (!walletClient && !helper)) return;
    setStopping(true);
    try {
      const pc = publicClient as PublicClient;
      const caps = await pc.readContract({ address: vaultAddr, abi: VAULT_ABI, functionName: "proposedCaps", args: [id] });
      const signer = helper
        ? { account: { address: helper.address }, signTypedData: (d: never) => helper.signTypedData(d) }
        : walletClient;
      const values = await userDecrypt(await getFhevm(pc), [...caps], vaultAddr, signer as never);
      const [day, month] = values.map((v) => formatUnits(BigInt(v as bigint), DECIMALS));
      setOpened((all) => ({ ...all, [String(id)]: [day, month] }));
    } catch (e) {
      const msg = (e as Error).message.split("\n")[0] ?? "Couldn't open them";
      toast.error(/rejected|denied/iu.test(msg) ? "Signature cancelled" : msg.slice(0, 140));
    } finally {
      setStopping(false);
    }
  };
  /** Objects to a guardian change, or approves new limits. */
  const answer = async (functionName: "veto" | "approve", id: bigint) => {
    if (!publicClient || !walletClient) return;
    setStopping(true);
    try {
      const hash = await walletClient.writeContract({ address: vaultAddr, abi: VAULT_ABI, functionName, args: [id], chain: CHAIN, ...FEES });
      const receipt = await publicClient.waitForTransactionReceipt({ hash });
      if (receipt.status === "success") toast.success(functionName === "veto" ? "Your objection is in" : "Approved. It starts in 72 hours.");
      else toast.error("That didn't go through");
      await changes.refetch();
    } catch (e) {
      const msg = (e as Error).message.split("\n")[0] ?? "Failed";
      toast.error(/rejected|denied/iu.test(msg) ? "Cancelled in wallet" : msg.slice(0, 140));
    } finally {
      setStopping(false);
    }
  };

  const chip = helper ? (
    <button
      type="button"
      onClick={() => setHelperIdx(undefined)}
      title="Stop viewing as demo helper"
      className="border-[1.5px] border-gold/60 px-3 py-1.5 font-mono text-xs text-gold hover:border-gold"
    >
      DEMO · {HELPER_ROLES[helperIdx ?? 0].toUpperCase()} · EXIT
    </button>
  ) : address ? (
    <button
      type="button"
      onClick={() => disconnect()}
      title="Disconnect"
      className="flex items-center gap-2 border-[1.5px] border-chalk/40 px-3 py-1.5 font-mono text-xs hover:border-chalk"
    >
      {short(address)}
      <LogOut className="size-3.5 text-alarm" aria-hidden="true" />
      <span className="sr-only">Disconnect</span>
    </button>
  ) : null;

  if (!isConnected && !helper) {
    return (
      <Shell>
        <h1 className="text-6xl leading-[.9] font-semibold tracking-[-.05em] sm:text-8xl">Watch over a friend.</h1>
        <p className="max-w-md font-mono text-dim">Connect the wallet they listed as a guardian or alert contact.</p>
        <div className="max-w-sm">
          <Button onClick={openWalletPicker} disabled={connecting}>
            {connecting ? (
              "CONNECTING…"
            ) : (
              <span className="inline-flex items-center justify-center gap-2">
                <LogIn className="size-[18px] text-[#166534]" aria-hidden="true" />
                CONNECT WALLET
              </span>
            )}
          </Button>
        </div>
        {helperKeys.length > 0 && (
          <div className="flex max-w-sm flex-col gap-3 pt-4">
            <p className="font-mono text-sm text-dim">Or view as one of this vault&apos;s demo helpers (test keys on this device):</p>
            <div className="grid grid-cols-2 gap-2">
              {HELPER_ROLES.map((r, i) => (
                <Button key={r} ghost onClick={() => setHelperIdx(i)}>
                  {r.toUpperCase()}
                </Button>
              ))}
            </div>
          </div>
        )}
      </Shell>
    );
  }
  if (!helper && chainId !== CHAIN.id) {
    return (
      <Shell right={chip}>
        <p className="font-mono text-dim">Switch to BNB Smart Chain testnet.</p>
        <div className="max-w-sm">
          <Button onClick={() => switchChain({ chainId: CHAIN.id })}>SWITCH NETWORK</Button>
        </div>
      </Shell>
    );
  }
  if (isLoading) {
    return (
      <Shell right={chip}>
        <p className="font-mono text-dim">Loading…</p>
      </Shell>
    );
  }
  if (!isGuardian && !isContact) {
    const isOwner = address !== undefined && owner?.toLowerCase() === address.toLowerCase();
    return (
      <Shell right={chip}>
        {isOwner ? (
          <ShareWithPeople
            vault={vaultAddr}
            owner={address}
            wallet={walletClient as never}
            publicClient={publicClient as PublicClient | undefined}
            mine={own?.vaults ?? []}
            onPick={setLinked}
          />
        ) : (
          <>
            <p className="font-mono text-dim">This wallet isn&apos;t a guardian or alert contact on this vault.</p>
            <div className="max-w-sm">
              <Button ghost onClick={() => disconnect()}>DISCONNECT</Button>
            </div>
          </>
        )}
        {helperKeys.length > 0 && (
          <div className="flex max-w-sm flex-col gap-3 pt-4">
            <p className="font-mono text-sm text-dim">Or view as one of this vault&apos;s demo helpers:</p>
            <div className="grid grid-cols-2 gap-2">
              {HELPER_ROLES.map((r, i) => (
                <Button key={r} ghost onClick={() => setHelperIdx(i)}>
                  {r.toUpperCase()}
                </Button>
              ))}
            </div>
          </div>
        )}
      </Shell>
    );
  }

  const role = [isGuardian && "GUARDIAN", isContact && "ALERT CONTACT"].filter(Boolean).join(" + ");
  const left = releaseAt === undefined ? 0 : releaseAt - now;
  const h = Math.max(0, Math.floor(left / 3600));
  const m = Math.max(0, Math.floor((left % 3600) / 60));

  return (
    <Shell right={chip}>
      <span className="font-mono text-sm tracking-[.08em] text-gold">YOU ARE: {role}</span>
      {owner && <span className="-mt-3 font-mono text-sm text-dim">Watching vault of {short(owner)}</span>}

      <Hud className="p-6">
        <span>ALARM:</span>
        <div
          className={`mt-1 font-sans text-6xl font-medium tracking-[-.04em] ${
            alarm === true ? "text-alarm" : alarm === false ? "text-chalk" : "text-dim"
          }`}
        >
          {alarm === undefined ? "ENCRYPTED" : alarm ? "RAISED" : "QUIET"}
          {alarm === undefined && <span className="blink text-gold">_</span>}
        </div>
        <div className="mt-3 mb-4 border-t-2 border-dashed border-chalk/50" />
        <p className="text-dim">
          {alarm === undefined
            ? "Only you can read this. Your wallet signs a free permit; nothing goes on-chain."
            : alarm
              ? "They typed their fake PIN. They may be under threat right now. Don't call their phone; call the police."
              : "No fake PIN has been used."}
        </p>
        <div className="mt-5 max-w-xs">
          <Button onClick={check} disabled={checking} ghost={alarm !== undefined}>
            {checking ? "DECRYPTING…" : alarm === undefined ? "CHECK ALARM" : "CHECK AGAIN"}
          </Button>
        </div>
      </Hud>

      {alarm && alert && (
        <Hud className="flex flex-col gap-5 border-alarm p-6">
          <span className="text-alarm">SOS NOTE</span>
          <p className="font-sans text-2xl leading-snug font-medium">{alert.note ?? "(no note)"}</p>
          <div className="border-t-2 border-dashed border-chalk/50" />
          <LocationCard label="LOCATION AT FIRST ALARM" loc={alert.first} />
          <div className="border-t-2 border-dashed border-chalk/50" />
          <LocationCard label="LATEST LOCATION (WHEN THEY LAST USED THE WALLET)" loc={alert.latest} />
        </Hud>
      )}

      <Hud className="p-6">
        <span>PENDING TRANSFER:</span>
        {hasPending && pendingTo ? (
          <>
            <div className="mt-2 font-sans text-2xl font-medium">To {short(pendingTo)}</div>
            <div className="mt-1 text-dim">{left > 0 ? `Arrives in ${h} h ${m} m` : "Can be released now"}</div>
            {forced !== undefined && (
              <div className={`mt-2 font-bold ${forced ? "text-alarm" : "text-chalk"}`}>
                {forced ? "SENT WITH A WRONG PIN" : "SENT WITH THE REAL PIN"}
              </div>
            )}
            <div className="mt-5 mb-5 border-t-2 border-dashed border-chalk/50" />
            {stopState.data ? <StopProgress state={stopState.data} me={address} /> : <span className="text-dim">Loading approvals…</span>}
            {isGuardian && helper && (
              <p className="mt-5 text-dim">Demo helpers hold no gas. Connect a guardian wallet to stop a transfer.</p>
            )}
            {isGuardian && !helper && (
              <div className="mt-6 flex flex-col gap-3">
                {!iApproved && (
                  <p className="text-dim">Don&apos;t call their phone; call the police. Stopping it on-chain is visible too.</p>
                )}
                <div className="max-w-sm">
                  {iApproved ? (
                    <Button ghost disabled>
                      WAITING FOR ANOTHER GUARDIAN
                    </Button>
                  ) : (
                    <Button danger onClick={stop} disabled={stopping || !stopState.data}>
                      {stopping ? "CONFIRM IN WALLET…" : stopState.data?.open ? "APPROVE STOP (2 / 2)" : "STOP IT (1 / 2)"}
                    </Button>
                  )}
                </div>
              </div>
            )}
          </>
        ) : (
          <div className="mt-2 font-sans text-2xl font-medium text-dim">None</div>
        )}
      </Hud>

      {isGuardian && moves.data && (alarm || moves.data.open) && (
        <RestOfMoney
          key={vaultAddr}
          state={moves.data}
          alarm={alarm}
          hasPending={hasPending}
          readOnly={Boolean(helper)}
          busy={moving}
          checking={checking}
          hash={moveHash}
          onCheck={() => void check()}
          onMove={moveRest}
        />
      )}

      {(changes.data?.owners ?? []).map((c) => (
        <Hud key={String(c.id)} className="border-gold p-6">
          <span className="text-gold">GUARDIAN CHANGE ASKED FOR</span>
          <div className="mt-2 font-sans text-2xl font-medium">New guardian {short(c.newGuardian)}</div>
          <p className="mt-1 text-dim">Ask your friend in person. If it wasn&apos;t them, their key may be stolen.</p>
          <p className="mt-1 text-dim">Objections: {c.vetoes} / 2</p>
          {!helper && (
            <div className="mt-5 max-w-sm">
              <Button danger={!c.mine} ghost={c.mine} onClick={() => void answer("veto", c.id)} disabled={c.mine || stopping}>
                {c.mine ? "YOU OBJECTED" : "OBJECT"}
              </Button>
            </div>
          )}
        </Hud>
      ))}

      {(changes.data?.limits ?? []).map((c) => {
        const seen = opened[String(c.id)];
        return (
          <Hud key={String(c.id)} className="border-gold p-6">
            <span className="text-gold">NEW LIMITS ASKED FOR</span>
            <div className="mt-2 font-sans text-2xl font-medium">{seen ? `${seen[0]} a day` : "Encrypted"}</div>
            <p className="mt-1 text-dim">
              {seen ? `${seen[1]} over 30 days. Check with your friend in person.` : "Only guardians can open them."}
            </p>
            <div className="mt-5 max-w-sm">
              {!seen ? (
                <Button ghost onClick={() => void openLimits(c.id)} disabled={stopping}>
                  SHOW THE NUMBERS
                </Button>
              ) : (
                !helper && (
                  <Button onClick={() => void answer("approve", c.id)} disabled={c.mine || stopping}>
                    {c.mine ? "WAITING FOR ANOTHER GUARDIAN" : "APPROVE THESE LIMITS"}
                  </Button>
                )
              )}
            </div>
          </Hud>
        );
      })}

      {Boolean(family?.held) && (
        <FamilyWaiting
          vault={vaultAddr}
          guardian={me as `0x${string}`}
          signer={(helper ?? walletClient) as never}
          count={family?.held ?? 0}
          onChange={() => void familyQuery.refetch()}
        />
      )}
      {family?.people !== undefined && (
        <p className="font-mono text-sm text-dim">
          Bluff AI tells {family.people} {family.people === 1 ? "person" : "people"} in the family.
          {family.waiting ? ` ${family.waiting} joined in the last 3 days: check your friend invited them.` : ""}
        </p>
      )}
    </Shell>
  );
}
