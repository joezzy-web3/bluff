import type { Metadata } from "next";

import { Providers } from "@/components/Providers";
import { WalletApp } from "@/components/WalletApp";

// Camouflage: the owner app's tab shows a generic wallet, never the Bluff mark.
export const metadata: Metadata = {
  title: "Wallet",
  description: "Wallet",
  icons: { icon: "/wallet.svg", apple: "/wallet.svg" },
};

export default function OwnerApp() {
  return (
    <Providers>
      <WalletApp />
    </Providers>
  );
}
