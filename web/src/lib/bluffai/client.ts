"use client";

import { useQuery } from "@tanstack/react-query";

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

/** Told after every send, real or fake, so Bluff AI checks the vault. Same call either way. */
export function pingBluffAi(vault: string) {
  void fetch("/api/bluff-ai/check", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ vault }),
    keepalive: true,
  }).catch(() => undefined);
}
