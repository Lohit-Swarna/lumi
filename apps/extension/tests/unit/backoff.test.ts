import { describe, expect, it } from "vitest";
import { Backoff, backoffDelay } from "../../src/shared/backoff";

describe("backoff", () => {
  const opts = { baseMs: 500, maxMs: 10_000, factor: 2, jitter: 0 };
  it("grows exponentially up to the cap", () => {
    expect([0, 1, 2, 3, 4, 5, 6].map((a) => backoffDelay(a, opts))).toEqual([500, 1000, 2000, 4000, 8000, 10_000, 10_000]);
  });
  it("jitter stays within [raw * (1 - jitter), raw]", () => {
    const j = { ...opts, jitter: 0.3 };
    expect(backoffDelay(2, j, () => 0)).toBe(1400);
    expect(backoffDelay(2, j, () => 0.999999)).toBe(2000);
  });
  it("counts attempts and resets", () => {
    const b = new Backoff(opts);
    expect([b.next(), b.next(), b.next()]).toEqual([500, 1000, 2000]);
    expect(b.attempts).toBe(3);
    b.reset();
    expect(b.next()).toBe(500);
  });
});
