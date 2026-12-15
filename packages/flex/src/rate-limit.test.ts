import { describe, expect, it } from "vitest";
import { IBKR_FLEX_POLICY, InMemoryRateLimiter, waitTimeMs } from "./rate-limit.ts";

describe("Drosselung je Token", () => {
  it("hält Mindestabstand und Minutenlimit ein", () => {
    const p = IBKR_FLEX_POLICY;
    expect(waitTimeMs([], 0, p)).toBe(0);
    expect(waitTimeMs([1000], 1500, p)).toBe(700);
    const ten = Array.from({ length: 10 }, (_, i) => i * 2000);
    expect(waitTimeMs(ten, 20_000, p)).toBe(41_000);
  });

  it("verteilt Anfragen über die Zeit, getrennt je Schlüssel", async () => {
    let now = 0;
    const times: Record<string, number[]> = { a: [], b: [] };
    const limiter = new InMemoryRateLimiter(
      IBKR_FLEX_POLICY,
      () => now,
      async (ms) => {
        now += ms;
      },
    );
    for (let i = 0; i < 12; i++) {
      await limiter.acquire("a");
      times.a?.push(now);
    }
    await limiter.acquire("b");
    times.b?.push(now);

    const a = times.a as number[];
    for (let i = 1; i < a.length; i++)
      expect((a[i] as number) - (a[i - 1] as number)).toBeGreaterThanOrEqual(1_200);
    for (let i = 10; i < a.length; i++)
      expect((a[i] as number) - (a[i - 10] as number)).toBeGreaterThanOrEqual(61_000);
    expect(times.b?.[0]).toBe(now);
  });
});
