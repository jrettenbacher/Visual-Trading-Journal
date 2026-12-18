/**
 * IBKR erlaubt je Token höchstens 1 Anfrage pro Sekunde und 10 pro Minute.
 * Jede Anfrage an den Flex Web Service (SendRequest und GetStatement) holt
 * vorher eine Freigabe. Der Worker nutzt eine Postgres-Variante, die über
 * Prozesse hinweg gilt; diese hier dient Tests und Skripten.
 */
export interface RateLimiter {
  acquire(key: string): Promise<void>;
}

export interface RateLimitPolicy {
  /** Mindestabstand zwischen zwei Anfragen in Millisekunden. */
  minIntervalMs: number;
  /** Höchstzahl Anfragen je Fenster. */
  maxPerWindow: number;
  windowMs: number;
}

/** Etwas Puffer gegenüber den IBKR-Grenzen, damit Uhrenabweichungen nicht zu Fehler 1018 führen. */
export const IBKR_FLEX_POLICY: RateLimitPolicy = {
  minIntervalMs: 1_200,
  maxPerWindow: 10,
  windowMs: 61_000,
};

/**
 * Wie lange muss die nächste Anfrage warten? `history` sind die Zeitpunkte
 * bisheriger Anfragen (Millisekunden), beliebig sortiert.
 */
export function waitTimeMs(
  history: readonly number[],
  now: number,
  policy: RateLimitPolicy,
): number {
  const recent = history.filter((t) => t > now - policy.windowMs).sort((a, b) => a - b);
  let wait = 0;
  const last = recent.at(-1);
  if (last !== undefined) wait = Math.max(wait, last + policy.minIntervalMs - now);
  if (recent.length >= policy.maxPerWindow) {
    const oldestThatMustExpire = recent[recent.length - policy.maxPerWindow] as number;
    wait = Math.max(wait, oldestThatMustExpire + policy.windowMs - now);
  }
  return Math.max(0, wait);
}

export type Sleep = (ms: number) => Promise<void>;
export const realSleep: Sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class InMemoryRateLimiter implements RateLimiter {
  private readonly history = new Map<string, number[]>();
  private readonly queues = new Map<string, Promise<void>>();

  constructor(
    private readonly policy: RateLimitPolicy = IBKR_FLEX_POLICY,
    private readonly now: () => number = Date.now,
    private readonly sleep: Sleep = realSleep,
  ) {}

  acquire(key: string): Promise<void> {
    const prev = this.queues.get(key) ?? Promise.resolve();
    const next = prev.then(async () => {
      for (;;) {
        const list = this.history.get(key) ?? [];
        const wait = waitTimeMs(list, this.now(), this.policy);
        if (wait <= 0) {
          const t = this.now();
          this.history.set(key, [...list.filter((x) => x > t - this.policy.windowMs), t]);
          return;
        }
        await this.sleep(wait);
      }
    });
    this.queues.set(
      key,
      next.catch(() => {}),
    );
    return next;
  }
}
