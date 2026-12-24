import { ScanSearch, ShieldCheck, Wallet } from "lucide-react";
import Link from "next/link";

// The same three doors on every public page. The unlocked wallet leaves them out on purpose: someone
// standing over the owner should see an ordinary wallet, not a way to its alarm.
const LINKS = [
  { href: "/app", label: "Wallet", Icon: Wallet },
  { href: "/verify", label: "Spot the fake", Icon: ScanSearch },
  { href: "/guardian", label: "Guardian", Icon: ShieldCheck },
] as const;

export type Door = (typeof LINKS)[number]["href"];

export function SiteLinks({ current, className = "" }: { current?: Door; className?: string }) {
  return (
    <div className={`flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[13px] sm:gap-x-6 sm:text-[14px] ${className}`}>
      {LINKS.map(({ href, label, Icon }) => (
        <Link
          key={href}
          href={href}
          aria-current={href === current ? "page" : undefined}
          className={`flex items-center gap-1.5 py-2 hover:text-gold ${href === current ? "text-gold" : ""}`}
        >
          <Icon className="size-4" aria-hidden="true" />
          {label}
        </Link>
      ))}
    </div>
  );
}
