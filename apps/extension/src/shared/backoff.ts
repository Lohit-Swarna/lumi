// Exponential backoff with full-range jitter for WebSocket reconnects.

export interface BackoffOptions {
  baseMs: number;
  maxMs: number;
  factor: number;
  /** 0..1: fraction of the delay that is randomised (0 = deterministic). */
  jitter: number;
}

export const DEFAULT_BACKOFF: BackoffOptions = { baseMs: 500, maxMs: 10_000, factor: 2, jitter: 0.3 };

/** Delay before reconnect attempt `attempt` (0-based). `rand` returns a number in [0, 1). */
export function backoffDelay(attempt: number, opts: BackoffOptions = DEFAULT_BACKOFF, rand: () => number = Math.random): number {
  const a = Math.max(0, Math.floor(attempt));
  const raw = Math.min(opts.maxMs, opts.baseMs * Math.pow(opts.factor, a));
  const spread = raw * opts.jitter;
  const delay = raw - spread + rand() * spread;
  return Math.max(0, Math.round(Math.min(opts.maxMs, delay)));
}

/** Tracks attempts; reset after a connection has been stable for `stableMs`. */
export class Backoff {
  private attempt = 0;
  constructor(
    private opts: BackoffOptions = DEFAULT_BACKOFF,
    private rand: () => number = Math.random,
  ) {}
  next(): number {
    const d = backoffDelay(this.attempt, this.opts, this.rand);
    this.attempt++;
    return d;
  }
  get attempts(): number {
    return this.attempt;
  }
  reset(): void {
    this.attempt = 0;
  }
}
