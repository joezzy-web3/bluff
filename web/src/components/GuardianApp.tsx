"use client";

import { useQuery } from "@tanstack/react-query";
import { LogIn, LogOut } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { isAddress, type PublicClient } from "viem";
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

import { Logo } from "@/components/Logo";
import { openWalletPicker } from "@/components/Providers";
import { unpackLocation, unpackNote } from "@/lib/credential";
import { getFhevm, userDecrypt } from "@/lib/fhe";
import { CHAIN, FEES, VAULT, VAULT_ABI } from "@/lib/vault";

// The guardian watch. Guardians decrypt the alarm only; alert contacts also get the SOS note and
// both locations. Everything is decrypted in this tab after a gas-free signature.

const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const ZERO = /^0x0*$/u;
const CANCEL = 0;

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
      ? "bg-alarm text-chalk hover:brightness-110"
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
      <nav className="flex items-center justify-between gap-6 py-8">
        <span className="flex items-center gap-3">
          <Logo size={36} />
          <span className="font-mono text-sm tracking-[.08em] text-gold">GUARDIAN</span>
        </span>
        {right}
      </nav>
      <div className="mx-auto flex max-w-[720px] flex-col gap-5 pt-6 pb-24">{children}</div>
    </main>
  );
}

type StopState = {
  guardians: `0x${string}`[];
  /** The live cancel for the current transfer, if one is open. */
  open?: { id: bigint; approved: boolean[] };
};

/**
 * Finds the cancel proposal that belongs to the pending transfer. A proposal made for an earlier
 * transfer is stale; we check by simulating an approval from a guardian who hasn't approved yet.
 */
function useStopState(publicClient: PublicClient | undefined, hasPending: boolean, vault: `0x${string}`) {
  return useQuery({
    queryKey: ["stop-state", vault, hasPending],
    enabled: Boolean(publicClient) && hasPending,
    refetchInterval: 8_000,
    queryFn: async (): Promise<StopState> => {
      const pc = publicClient!;
      const read = <T,>(functionName: string, args: readonly unknown[] = []) =>
        pc.readContract({ address: vault, abi: VAULT_ABI, functionName, args } as never) as Promise<T>;
      const guardians = await read<`0x${string}`[]>("guardians");
      const count = await read<bigint>("proposalCount");
      const now = BigInt(Math.floor(Date.now() / 1000));
      for (let id = count - 1n; id >= 0n && id >= count - 6n; id--) {
        const [action, , , approvals, executed] = await read<[number, bigint, bigint, number, boolean, string]>("proposalInfo", [id]);
        if (action !== CANCEL || executed || approvals === 0) continue;
        const [, expiresAt] = await read<[bigint, bigint, number, boolean]>("proposalTimes", [id]);
        if (expiresAt <= now) continue;
        const approved = await Promise.all(guardians.map((g) => read<boolean>("approvedBy", [id, g])));
        const tester = guardians.find((_, i) => !approved[i]);
        if (!tester) continue;
        try {
          await pc.simulateContract({ address: vault, abi: VAULT_ABI, functionName: "approve", args: [id], account: tester });
        } catch {
          continue; // stale: made for an earlier transfer
        }
        return { guardians, open: { id, approved } };
      }
      return { guardians };
    },
  });
}

function StopProgress({ state, me }: { state: StopState; me?: string }) {
  const count = state.open ? state.open.approved.filter(Boolean).length : 0;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between">
        <span>STOP APPROVALS</span>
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

function LocationCard({ label, loc }: { label: string; loc?: { lat: number; lon: number } }) {
  // 0, 0 means the phone didn't share a location on that transfer (permission blocked or timed out).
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
        <span className="text-lg">Not shared on that transfer</span>
      )}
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

  // Which vault: ?vault=0x… in the link, else the default. Demo helpers (test keys a new vault was
  // created with) live on this device and can stand in for a guardian or contact to decrypt.
  const [vaultAddr, setVaultAddr] = useState<`0x${string}`>(VAULT);
  const [helperKeys, setHelperKeys] = useState<string[]>([]);
  const [helperIdx, setHelperIdx] = useState<number>();
  useEffect(() => {
    const t = setTimeout(() => {
      const q = new URLSearchParams(window.location.search).get("vault");
      const v = q && isAddress(q) ? (q as `0x${string}`) : VAULT;
      setVaultAddr(v);
      try {
        const all = JSON.parse(window.localStorage.getItem("bluff.helpers.v1") ?? "{}") as Record<string, string[]>;
        setHelperKeys(all[v.toLowerCase()] ?? []);
      } catch {
        setHelperKeys([]);
      }
    }, 0);
    return () => clearTimeout(t);
  }, []);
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
      const fhevm = await getFhevm(publicClient as PublicClient);
      const latch = await publicClient.readContract({ address: vaultAddr, abi: VAULT_ABI, functionName: "latchHandle" });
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
      const values = await userDecrypt(fhevm, handles, vaultAddr, signer as never);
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
      await publicClient.waitForTransactionReceipt({ hash });
      const { data: after } = await refetch();
      await stopState.refetch();
      const stillPending = Boolean(after?.[2]?.result);
      toast.success(stillPending ? "Your approval is in. Waiting for one more guardian." : "Transfer stopped");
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
    return (
      <Shell right={chip}>
        <p className="font-mono text-dim">This wallet isn&apos;t a guardian or alert contact on this vault.</p>
        <div className="max-w-sm">
          <Button ghost onClick={() => disconnect()}>DISCONNECT</Button>
        </div>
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
              ? "They typed their fake PIN. They may be under threat right now."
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
          <LocationCard label="LATEST LOCATION (FROM THEIR MOST RECENT TRANSFER)" loc={alert.latest} />
        </Hud>
      )}

      <Hud className="p-6">
        <span>PENDING TRANSFER:</span>
        {hasPending && pendingTo ? (
          <>
            <div className="mt-2 font-sans text-2xl font-medium">To {short(pendingTo)}</div>
            <div className="mt-1 text-dim">{left > 0 ? `Arrives in ${h} h ${m} m` : "Can be released now"}</div>
            <div className="mt-5 mb-5 border-t-2 border-dashed border-chalk/50" />
            {stopState.data ? <StopProgress state={stopState.data} me={address} /> : <span className="text-dim">Loading approvals…</span>}
            {isGuardian && helper && (
              <p className="mt-5 text-dim">Demo helpers hold no gas. Connect a guardian wallet to stop a transfer.</p>
            )}
            {isGuardian && !helper && (
              <div className="mt-6 flex flex-col gap-3">
                {!iApproved && (
                  <p className="text-dim">Call them first. Stopping it on-chain is visible and could tip off an attacker.</p>
                )}
                <div className="max-w-sm">
                  {iApproved ? (
                    <Button ghost disabled>
                      WAITING FOR ANOTHER GUARDIAN
                    </Button>
                  ) : (
                    <Button danger onClick={stop} disabled={stopping || !stopState.data}>
                      {stopping ? "CONFIRM IN WALLET…" : stopState.data?.open ? "APPROVE STOP (2 / 2)" : "STOP THIS TRANSFER (1 / 2)"}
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
    </Shell>
  );
}
