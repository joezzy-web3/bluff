import type { Metadata } from "next";

import { FundApp } from "@/components/FundApp";
import { Providers } from "@/components/Providers";

export const metadata: Metadata = { title: "Bluff · Pay in", robots: { index: false }, referrer: "no-referrer" };

export default function Fund() {
  return (
    <Providers>
      <FundApp />
    </Providers>
  );
}
