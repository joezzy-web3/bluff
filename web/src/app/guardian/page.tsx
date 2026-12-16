import type { Metadata } from "next";

import { GuardianApp } from "@/components/GuardianApp";
import { Providers } from "@/components/Providers";

export const metadata: Metadata = { title: "Bluff · Guardian" };

export default function Guardian() {
  return (
    <Providers>
      <GuardianApp />
    </Providers>
  );
}
