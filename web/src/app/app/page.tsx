import Link from "next/link";

export default function OwnerApp() {
  return (
    <main className="grid min-h-dvh place-items-center px-6">
      <div className="flex max-w-sm flex-col items-center gap-4 text-center">
        <span className="font-semibold">Wallet</span>
        <p className="text-soft">The owner app is being built: amount, PIN, send.</p>
        <Link className="text-gold hover:text-paper" href="/">Back</Link>
      </div>
    </main>
  );
}
