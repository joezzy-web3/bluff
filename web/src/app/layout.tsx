import type { Metadata } from "next";
import "@fontsource-variable/inter";
import "@fontsource/roboto-mono/400.css";
import "@fontsource/roboto-mono/500.css";
import "./globals.css";

export const metadata: Metadata = {
  title: "Bluff · the vault with a poker face",
  description:
    "A vault where the attacker can't tell you raised the alarm. Two PINs, same payout. Built on Zama FHE on BNB Chain.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en">
      <body className="min-h-dvh bg-ink text-paper">{children}</body>
    </html>
  );
}
