export interface RateLimitResult {
  allowed: boolean;
  retryAfterSeconds: number;
}

/**
 * In-memory sliding-window rate limiter.
 * Note: For multi-instance horizontal scaling, replace the internal Map store
 * with a shared Redis sorted-set/Lua backend.
 */
export class SlidingWindowRateLimiter {
  private readonly hitsByKey = new Map<string, number[]>();

  constructor(
    private readonly maxRequests: number,
    private readonly windowMs: number,
  ) {}

  public consume(key: string, nowMs = Date.now()): RateLimitResult {
    const windowStart = nowMs - this.windowMs;
    const existing = this.hitsByKey.get(key) ?? [];
    const recent = existing.filter((ts) => ts > windowStart);

    if (recent.length >= this.maxRequests) {
      const oldestInWindow = recent[0] ?? nowMs;
      const retryAfterMs = Math.max(1, oldestInWindow + this.windowMs - nowMs);
      this.hitsByKey.set(key, recent);
      return {
        allowed: false,
        retryAfterSeconds: Math.ceil(retryAfterMs / 1000),
      };
    }

    recent.push(nowMs);
    this.hitsByKey.set(key, recent);
    return {
      allowed: true,
      retryAfterSeconds: 0,
    };
  }

  public reset(): void {
    this.hitsByKey.clear();
  }
}

export const chatRateLimiter = new SlidingWindowRateLimiter(5, 10_000);
