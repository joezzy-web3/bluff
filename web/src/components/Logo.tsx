// Bluff mark (G2): two identical cards; the gold one carries a striped B whose full stop is the
// red alarm dot. Generated from the brand board (bluff-design/brand/gen_final.py); the B is a path,
// so it renders the same without the web font.
const MARK = `<g transform="rotate(-14 60 60)"><rect x="20" y="16" width="68" height="96" rx="12" fill="none" stroke="currentColor" stroke-width="4"/></g><g transform="rotate(8 60 60)"><rect x="34" y="12" width="68" height="96" rx="12" fill="#f0b90b"/><clipPath id="bluffB2"><path transform="translate(42.09 84) scale(0.0660 -0.0660)" d="M46 0V116H138V584H46V700H406Q470 700 517.5 678.5Q565 657 591.5 617.5Q618 578 618 523V513Q618 465 600.0 434.5Q582 404 557.5 387.5Q533 371 511 364V346Q533 340 559.0 323.5Q585 307 603.5 276.0Q622 245 622 195V185Q622 127 595.0 85.5Q568 44 520.5 22.0Q473 0 410 0ZM270 120H394Q437 120 463.5 141.0Q490 162 490 201V211Q490 250 464.0 271.0Q438 292 394 292H270ZM270 412H392Q433 412 459.5 433.0Q486 454 486 491V501Q486 539 460.0 559.5Q434 580 392 580H270Z"/></clipPath><g clip-path="url(#bluffB2)" fill="#05070d"><rect x="0" y="0" width="120" height="62"/><rect x="0" y="62.00" width="120" height="2.71"/><rect x="0" y="66.71" width="120" height="2.71"/><rect x="0" y="71.43" width="120" height="2.71"/><rect x="0" y="76.14" width="120" height="2.71"/><rect x="0" y="80.86" width="120" height="2.71"/><rect x="0" y="85.57" width="120" height="2.71"/><rect x="0" y="90.29" width="120" height="2.71"/><rect x="0" y="95.00" width="120" height="2.71"/><rect x="0" y="99.71" width="120" height="2.71"/><rect x="0" y="104.43" width="120" height="2.71"/><rect x="0" y="109.14" width="120" height="2.71"/><rect x="0" y="113.86" width="120" height="2.71"/></g><rect x="84" y="76" width="8" height="8" fill="#e5483c"/></g>`;

export function Logo({
  size = 40,
  className = "",
  wordmark = true,
  textClass = "text-[30px]",
}: {
  size?: number;
  className?: string;
  wordmark?: boolean;
  textClass?: string;
}) {
  return (
    <span className={`inline-flex items-center gap-2.5 ${className}`}>
      <svg
        width={size}
        height={size}
        viewBox="0 0 120 120"
        aria-hidden={wordmark ? "true" : undefined}
        role={wordmark ? undefined : "img"}
        aria-label={wordmark ? undefined : "Bluff"}
        className="text-chalk"
        dangerouslySetInnerHTML={{ __html: MARK }}
      />
      {wordmark && <span className={`${textClass} font-semibold tracking-[-.03em]`}>BLUFF®</span>}
    </span>
  );
}
