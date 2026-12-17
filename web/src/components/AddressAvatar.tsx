// A deterministic avatar for an address, in the spirit of wallet identicons: the same address
// always draws the same colours and shapes, so accounts are recognisable at a glance.
// Pure SVG from the address bytes; no network, no library.

const PALETTE = ["#f0b90b", "#2dd4bf", "#e5483c", "#8b5cf6", "#3b82f6", "#22c55e", "#f97316", "#ec4899", "#14b8a6", "#eab308"];

function bytesOf(address: string) {
  const hex = address.toLowerCase().replace(/^0x/u, "").padEnd(40, "0");
  return Array.from({ length: 20 }, (_, i) => parseInt(hex.slice(i * 2, i * 2 + 2), 16));
}

export function AddressAvatar({ address, size = 20 }: { address: string; size?: number }) {
  const b = bytesOf(address);
  const bg = PALETTE[b[0] % PALETTE.length];
  const fg = PALETTE[(b[1] + 3) % PALETTE.length] === bg ? PALETTE[(b[1] + 5) % PALETTE.length] : PALETTE[(b[1] + 3) % PALETTE.length];
  const accent = "#f2efe8";
  // Four quadrants, each a triangle pointing one of four ways, chosen from the address.
  const tri = (q: number, dir: number) => {
    const x = (q % 2) * 12;
    const y = Math.floor(q / 2) * 12;
    const c = [
      [x, y],
      [x + 12, y],
      [x + 12, y + 12],
      [x, y + 12],
    ];
    const pts = [c[dir], c[(dir + 1) % 4], c[(dir + 2) % 4]].map((p) => p.join(",")).join(" ");
    return <polygon key={q} points={pts} fill={q === b[2] % 4 ? accent : fg} opacity={q === b[2] % 4 ? 0.9 : 1} />;
  };
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" className="shrink-0 rounded-[6px]">
      <rect width="24" height="24" fill={bg} />
      {[0, 1, 2, 3].map((q) => tri(q, b[3 + q] % 4))}
    </svg>
  );
}
