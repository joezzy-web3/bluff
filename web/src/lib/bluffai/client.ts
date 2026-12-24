"use client";

import { useQuery } from "@tanstack/react-query";
import type { PublicClient } from "viem";

import { VAULT_ABI } from "@/lib/vault";

export type BluffAiInfo = { enabled: boolean; guardian?: `0x${string}`; contact?: `0x${string}`; bot: string };

/** Whether Bluff AI runs on this site, and the two public addresses a vault adds to use it. */
export function useBluffAi() {
  return useQuery({
    queryKey: ["bluff-ai-info"],
    staleTime: 10 * 60_000,
    queryFn: async (): Promise<BluffAiInfo> => {
      const res = await fetch("/api/bluff-ai/info");
      if (!res.ok) return { enabled: false, bot: "" };
      return (await res.json()) as BluffAiInfo;
    },
  }).data;
}

/** On for a vault when Bluff AI's contact address is one of its alert contacts. */
export function useBluffAiOn(vault: `0x${string}`, pc: PublicClient | undefined, enabled: boolean): boolean {
  const ai = useBluffAi();
  const contact = ai?.enabled ? ai.contact : undefined;
  return (
    useQuery({
      queryKey: ["bluff-ai-on", vault, contact],
      enabled: Boolean(enabled && pc && contact),
      queryFn: () => pc!.readContract({ address: vault, abi: VAULT_ABI, functionName: "isContact", args: [contact!] }),
    }).data === true
  );
}

/** Told after every send, real or fake, so Bluff AI checks the vault. Same call either way. */
export function pingBluffAi(vault: string) {
  void fetch("/api/bluff-ai/check", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ vault }),
    keepalive: true,
  }).catch(() => undefined);
}
