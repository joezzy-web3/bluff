import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { VerifyApp } from "@/components/VerifyApp";
import { PAIRS } from "@/lib/verify";

export const metadata: Metadata = {
  title: "Bluff · Spot the fake",
  description: "Two real testnet transfers. One used the fake PIN. Try to tell which.",
};

export default function Verify() {
  if (PAIRS === 0) notFound(); // the page opens once the first pair is on record
  return <VerifyApp />;
}
