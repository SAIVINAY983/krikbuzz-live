import { randomUUID } from "node:crypto";
import type { Redis } from "ioredis";
import { redisPubSubBus } from "../lib/redis-pubsub.js";

export interface RateLimitResult {
  allowed: boolean;
  retryAfterSeconds: number;
}

const SLIDING_WINDOW_LUA = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local windowStart = tonumber(ARGV[2])
local maxReq = tonumber(ARGV[3])
local windowMs = tonumber(ARGV[4])
local member = ARGV[5]

redis.call('ZREMRANGEBYSCORE', key, '-inf', windowStart)
local count = redis.call('ZCARD', key)
if count >= maxReq then
  local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
  local oldestTs = tonumber(oldest[2]) or now
  local retryMs = math.max(1, oldestTs + windowMs - now)
  return {0, retryMs}
end

redis.call('ZADD', key, now, member)
redis.call('PEXPIRE', key, windowMs)
return {1, 0}
`;

export class SlidingWindowRateLimiter {
  private readonly hitsByKey = new Map<string, number[]>();
  private customRedis: Redis | null = null;

  constructor(
    private readonly maxRequests: number,
    private readonly windowMs: number,
    private readonly scope = "default",
  ) {}

  public setRedisClient(client: Redis | null): void {
    this.customRedis = client;
  }

  public async consume(key: string, nowMs = Date.now()): Promise<RateLimitResult> {
    const redis = this.customRedis ?? redisPubSubBus.getPublisher();
    if (redis && redis.status === "ready") {
      try {
        const redisKey = `ratelimit:${this.scope}:${key}`;
        const windowStart = nowMs - this.windowMs;
        const member = `${nowMs}:${randomUUID()}`;
        const raw = (await redis.eval(
          SLIDING_WINDOW_LUA,
          1,
          redisKey,
          nowMs,
          windowStart,
          this.maxRequests,
          this.windowMs,
          member,
        )) as [number, number];

        const allowed = Number(raw[0]) === 1;
        const retryMs = Number(raw[1]) || 0;
        return {
          allowed,
          retryAfterSeconds: allowed ? 0 : Math.ceil(retryMs / 1000),
        };
      } catch (err) {
        console.warn(
          `Redis rate limiter error (${this.scope}), falling back to local:`,
          err instanceof Error ? err.message : err,
        );
      }
    }

    return this.consumeLocal(key, nowMs);
  }

  public consumeLocal(key: string, nowMs = Date.now()): RateLimitResult {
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

export const chatRateLimiter = new SlidingWindowRateLimiter(5, 10_000, "chat");
