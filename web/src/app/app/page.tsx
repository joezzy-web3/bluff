import type { Metadata } from "next";

import { Providers } from "@/components/Providers";
import { WalletApp } from "@/components/WalletApp";

export const metadata: Metadata = { title: "Wallet" };

export default function OwnerApp() {
  return (
    <Providers>
      <WalletApp />
    </Providers>
  );
}
