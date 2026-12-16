import type { Metadata } from "next";
import "@fontsource-variable/space-grotesk";
import "@fontsource-variable/bricolage-grotesque";
import "@fontsource/space-mono/400.css";
import "@fontsource/space-mono/700.css";
import "./globals.css";

export const metadata: Metadata = {
  title: "Bluff · a crypto vault with a panic PIN",
  description:
    "Forced to send your crypto? Type your fake PIN. The transfer looks normal. Your trusted people get a silent SOS. Built on Zama FHE on BNB Chain.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en">
      <body className="min-h-dvh bg-void text-chalk">{children}</body>
    </html>
  );
}
