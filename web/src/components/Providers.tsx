"use client";

import { WagmiAdapter } from "@reown/appkit-adapter-wagmi";
import { createAppKit } from "@reown/appkit/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { reconnect } from "@wagmi/core";
import { useState } from "react";
import { Toaster } from "sonner";
import { http, WagmiProvider } from "wagmi";

import { CHAIN } from "@/lib/vault";

// WalletConnect (Reown) project ID. It is public by design: it only identifies the app to the relay.
const PROJECT_ID = process.env.NEXT_PUBLIC_REOWN_PROJECT_ID ?? "da34a9c60c78ab315ec54a938caa624c";

const networks: [typeof CHAIN] = [CHAIN];

const adapter = new WagmiAdapter({
  networks,
  projectId: PROJECT_ID,
  ssr: true,
  transports: {
    [CHAIN.id]: http(process.env.NEXT_PUBLIC_BSC_RPC_URL ?? "https://data-seed-prebsc-1-s1.bnbchain.org:8545"),
  },
});

// One sheet with browser wallets, mobile wallets and a WalletConnect QR. BSC testnet only;
// social logins, swaps and on-ramp are off.
// Browser only: the sheet is never needed while pages prerender.
const appKit =
  typeof window === "undefined"
    ? undefined
    : createAppKit({
        adapters: [adapter],
        networks,
        defaultNetwork: CHAIN,
        projectId: PROJECT_ID,
        allowUnsupportedChain: false,
        metadata: {
          name: "Bluff",
          description: "Your wallet, with a poker face.",
          url: "https://bluffvault.vercel.app",
          icons: ["https://bluffvault.vercel.app/apple-icon.png"],
        },
        // Email sign-in only (one-time code to the inbox); no social logins. Shown above the wallet list.
        // Plain accounts (EOA), not smart accounts, so Zama's decrypt signatures verify.
        defaultAccountTypes: { eip155: "eoa" },
        features: {
          analytics: false,
          email: true,
          connectMethodsOrder: ["email", "wallet"],
          socials: false,
          swaps: false,
          onramp: false,
          send: false,
          receive: false,
          history: false,
        },
        themeMode: "dark",
        themeVariables: {
          "--w3m-accent": "#f0b90b",
          "--w3m-color-mix": "#05070d",
          "--w3m-color-mix-strength": 40,
          "--w3m-border-radius-master": "2px",
        },
      });

/** Opens the wallet picker sheet (browser wallets, phone wallets, WalletConnect QR). */
export function openWalletPicker() {
  void (async () => {
    // Only shown while the app has no wallet. If the picker still believes one is connected (a dropped
    // network can leave it that way), pick that wallet back up, or clear it so the list opens.
    if (appKit?.getIsConnectedState()) {
      const found = await reconnect(adapter.wagmiConfig).catch(() => []);
      if (found.length > 0) return;
      await appKit.disconnect().catch(() => undefined);
    }
    await appKit?.open();
  })();
}

export function Providers({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(() => new QueryClient());
  return (
    <WagmiProvider config={adapter.wagmiConfig}>
      <QueryClientProvider client={queryClient}>
        {children}
        <Toaster theme="dark" position="top-center" toastOptions={{ style: { fontFamily: "var(--font-mono)" } }} />
      </QueryClientProvider>
    </WagmiProvider>
  );
}
