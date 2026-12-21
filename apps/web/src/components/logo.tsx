import { useId } from "react";

/**
 * Bildmarke "iX" der ix investment GmbH (aus dem Logo des Design-Canvas,
 * ohne den Stier). Verläufe wie im Original: Silber für i und den
 * Grundstrich des X, Gold für den Gegenstrich.
 */
export function IxMark({ className = "h-8 w-auto" }: { className?: string }) {
  const id = useId().replace(/:/g, "");
  const silver = `${id}-s`;
  const silverGold = `${id}-sg`;
  const gold = `${id}-g`;
  return (
    <svg viewBox="716 56 220 184" className={className} aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={silver} x1="0" y1="77" x2="0" y2="233" gradientUnits="userSpaceOnUse">
          <stop offset="0" style={{ stopColor: "var(--color-logo-hi)" }} />
          <stop offset="1" style={{ stopColor: "var(--color-logo-lo)" }} />
        </linearGradient>
        <linearGradient
          id={silverGold}
          x1="763"
          y1="77"
          x2="918"
          y2="233"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0" style={{ stopColor: "var(--color-logo-hi)" }} />
          <stop offset=".45" style={{ stopColor: "var(--color-logo-mid)" }} />
          <stop offset="1" stopColor="#B88A45" />
        </linearGradient>
        <linearGradient id={gold} x1="761" y1="233" x2="929" y2="63" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#B8893F" />
          <stop offset=".55" stopColor="#E2C48A" />
          <stop offset="1" stopColor="#C39754" />
        </linearGradient>
      </defs>
      <polygon points="723,77 751,77 751,100 723,100" fill={`url(#${silver})`} />
      <polygon points="723,113 751,113 751,233 723,233" fill={`url(#${silver})`} />
      <polygon points="763,77 803,77 918,233 880,233" fill={`url(#${silverGold})`} />
      <polygon points="761,233 795,233 831,186 818,166" fill={`url(#${gold})`} />
      <polygon points="855,138 864,149 899,107 889,103" fill={`url(#${gold})`} />
      <polygon points="838,107 929,63 906,96 852,109" fill={`url(#${gold})`} />
    </svg>
  );
}

/** Logo mit Wortmarke und Produktname darunter (linke Navigation, Anmeldung). */
export function IxLogo({ product = "Visual Trading Journal" }: { product?: string }) {
  return (
    <div role="img" aria-label={`ix investment GmbH – ${product}`}>
      <IxMark className="h-9 w-auto" />
      <div className="mt-2.5 font-display leading-tight" aria-hidden="true">
        <div className="text-[15px] whitespace-nowrap text-ink">
          <span className="font-semibold">ix investment</span>{" "}
          <span className="font-normal text-muted">GmbH</span>
        </div>
        <div className="mt-1 text-[9px] font-semibold uppercase tracking-[0.18em] whitespace-nowrap text-gold-text">
          {product}
        </div>
      </div>
    </div>
  );
}
