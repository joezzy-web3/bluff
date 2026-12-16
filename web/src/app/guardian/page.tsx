import Link from "next/link";

export default function GuardianApp() {
  return (
    <main className="grid min-h-dvh place-items-center px-6">
      <div className="flex max-w-sm flex-col items-center gap-4 text-center">
        <span className="font-extrabold tracking-[.16em]">BLUFF <span className="text-dim">GUARDIAN</span></span>
        <p className="text-dim">The guardian watcher is being built: alarm, SOS note, location.</p>
        <Link className="text-gold hover:text-chalk" href="/">Back</Link>
      </div>
    </main>
  );
}
