import Link from "next/link";

export default function GuardianApp() {
  return (
    <main className="grid min-h-dvh place-items-center px-6">
      <div className="flex max-w-sm flex-col items-center gap-4 text-center">
        <span className="font-extrabold tracking-[.16em]">BLUFF <span className="text-soft">GUARDIAN</span></span>
        <p className="text-soft">The guardian watcher is being built: alarm, SOS note, location.</p>
        <Link className="text-gold hover:text-paper" href="/">Back</Link>
      </div>
    </main>
  );
}
