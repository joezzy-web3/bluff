import type { Metadata } from "next";

import { Providers } from "@/components/Providers";
import { WalletApp } from "@/components/WalletApp";

// Branded for the demo. A "Disguise app" setting (planned) will switch the tab and screens to a
// plain wallet look for real use; public/wallet.svg is kept for it.
export const metadata: Metadata = { title: "Bluff · Wallet" };

export default function OwnerApp() {
  return (
    <Providers>
      <WalletApp />
    </Providers>
  );
}
