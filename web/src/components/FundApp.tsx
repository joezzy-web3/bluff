"use client";

import { useQuery } from "@tanstack/react-query";
import { Check } from "lucide-react";
import { useEffect, useState } from "react";
import { isAddress, type PublicClient } from "viem";
import { useAccount, useDisconnect, usePublicClient, useReadContract, useSwitchChain, useWalletClient } from "wagmi";

import { Logo } from "@/components/Logo";
import { AmountPicker, usePayIn } from "@/components/PayIn";
import { openWalletPicker } from "@/components/Providers";
import { Button, Frame, Row, short } from "@/components/walletUi";
import { isClone } from "@/lib/clone";
import { POOL_AMOUNTS, poolOn } from "@/lib/pool/pool";
import { CHAIN, VAULT_ABI } from "@/lib/vault";

/**
 * Pays into a Bluff wallet from any other wallet. The receiver is in the part of the link after #, which
 * browsers never send to a server, and goes on-chain encrypted.
 */
export function FundApp() {
  const [vault, setVault] = useState<`0x${string}` | null>();
  useEffect(() => {
    const read = () => {
      const to = window.location.hash.slice(1);
      setVault(isAddress(to) ? to : null);
    };
    const t = setTimeout(read, 0);
    window.addEventListener("hashchange", read);
    return () => {
      clearTimeout(t);
      window.removeEventListener("hashchange", read);
    };
  }, []);
  const { address, chainId, isConnected } = useAccount();
  const { disconnect } = useDisconnect();
  const { switchChain } = useSwitchChain();
  const pc = usePublicClient({ chainId: CHAIN.id }) as PublicClient | undefined;
  const { data: wallet } = useWalletClient();
  const { data: owner } = useReadContract({
    address: vault ?? undefined,
    abi: VAULT_ABI,
    functionName: "owner",
    chainId: CHAIN.id,
    query: { enabled: Boolean(vault) },
  });
  // Money paid in for anything else could never be collected, so check before offering to pay.
  const { data: real } = useQuery({
    queryKey: ["is-clone", vault],
    enabled: Boolean(vault && pc),
    queryFn: async () => (await isClone(pc!, vault!)) === true,
  });
  const { size, setSize, progress, pay } = usePayIn(pc, wallet as never, address);
  const [paid, setPaid] = useState(false);
  const own = Boolean(address && owner && owner.toLowerCase() === address.toLowerCase());

  const page = (title: string, sub: string, body?: React.ReactNode, action?: React.ReactNode) => (
    <Frame header={<Logo size={32} />}>
      <div className="flex flex-col gap-2 pt-4">
        <h1 className="text-[28px] leading-tight font-semibold tracking-[-.03em]">{title}</h1>
        <p className="text-sm leading-relaxed text-dim">{sub}</p>
      </div>
      {body}
      <div className="mt-auto flex flex-col gap-3">{action}</div>
    </Frame>
  );

  if (vault === undefined || (vault && poolOn && real === undefined)) return page("One moment…", "");
  if (vault === null || !poolOn || !real) return page("This link doesn't work.", "Ask for a new one from Add funds.");
  if (paid) {
    return page(
      "Paid in.",
      "It arrives in about 5 minutes. Nobody can see which wallet it's for.",
      <span className="mx-auto grid size-20 place-items-center rounded-full bg-teal text-void">
        <Check className="size-10" aria-hidden="true" />
      </span>,
      <Button ghost onClick={() => setPaid(false)}>
        Pay in again
      </Button>,
    );
  }
  if (!isConnected || !address) {
    return page(
      "Pay in privately.",
      "Use any wallet except the one that owns it.",
      undefined,
      <Button onClick={openWalletPicker}>Connect wallet</Button>,
    );
  }
  if (chainId !== CHAIN.id) {
    return page(
      "One switch first.",
      "This runs on BNB Smart Chain testnet.",
      undefined,
      <Button onClick={() => switchChain({ chainId: CHAIN.id })}>Switch network</Button>,
    );
  }
  return page(
    "Pay in privately.",
    "People see you pay into a shared pool. Nobody sees who it's for.",
    <>
      <AmountPicker size={size} onPick={setSize} disabled={Boolean(progress)} />
      <div>
        <Row k="From" v={short(address)} sub="visible" />
        <Row k="To" v="Encrypted" sub="only the pool can match it" />
      </div>
      {own && (
        <p className="rounded-2xl border border-gold/40 p-4 text-sm text-gold">
          This wallet owns the one you&apos;re filling. Use another for more privacy.
        </p>
      )}
    </>,
    <>
      <Button onClick={() => void pay(vault).then((ok) => ok && setPaid(true))} disabled={Boolean(progress) || !wallet}>
        {progress ? `${progress}…` : `Pay in ${POOL_AMOUNTS[size].toLocaleString("en-US")} USDC`}
      </Button>
      <button type="button" onClick={() => disconnect()} className="py-1 text-sm text-dim hover:text-chalk">
        Use another wallet
      </button>
    </>,
  );
}
