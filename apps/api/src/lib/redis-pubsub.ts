import { Redis } from "ioredis";
import { env } from "../config/env.js";

export interface RedisMatchEnvelope {
  eventId: string;
  originInstanceId: string;
  matchId: string;
  kind: "ball" | "commentary" | "chat";
  payload: unknown;
}

export type MatchEnvelopeHandler = (envelope: RedisMatchEnvelope) => void;

const CHANNEL_PREFIX = "krikbuzz:match:";

export class RedisPubSubBus {
  private pub: Redis | null = null;
  private sub: Redis | null = null;
  private isReady = false;
  private hasSubscribed = false;
  private subscribeInFlight: Promise<void> | null = null;
  private handler: MatchEnvelopeHandler | null = null;

  public onMatchEnvelope(handler: MatchEnvelopeHandler): void {
    this.handler = handler;
  }

  public getPublisher(): Redis | null {
    return this.pub && this.pub.status === "ready" ? this.pub : null;
  }

  public get connected(): boolean {
    return (
      this.isReady &&
      this.hasSubscribed &&
      this.pub?.status === "ready" &&
      this.sub?.status === "ready"
    );
  }

  private async ensurePatternSubscribed(sub: Redis): Promise<void> {
    if (this.hasSubscribed) {
      return;
    }
    if (!this.subscribeInFlight) {
      this.subscribeInFlight = sub
        .psubscribe(`${CHANNEL_PREFIX}*`)
        .then(() => {
          this.hasSubscribed = true;
        })
        .finally(() => {
          this.subscribeInFlight = null;
        });
    }
    await this.subscribeInFlight;
  }

  private syncReadyState(): void {
    this.isReady =
      this.hasSubscribed &&
      this.pub?.status === "ready" &&
      this.sub?.status === "ready";
  }

  public async connect(redisUrl = env.REDIS_URL): Promise<boolean> {
    if (!redisUrl) {
      return false;
    }

    if (this.pub && this.sub) {
      return this.connected;
    }

    this.hasSubscribed = false;
    this.isReady = false;

    const commonOpts = {
      maxRetriesPerRequest: 1,
      enableReadyCheck: false,
      disableClientInfo: true,
      lazyConnect: true,
      retryStrategy: (times: number) => Math.min(times * 500, 5000),
    };

    const pub = new Redis(redisUrl, commonOpts);
    const sub = new Redis(redisUrl, commonOpts);

    pub.on("ready", () => {
      this.syncReadyState();
    });
    sub.on("ready", () => {
      void (async () => {
        try {
          await this.ensurePatternSubscribed(sub);
          this.syncReadyState();
        } catch (err) {
          this.isReady = false;
          console.warn(
            "Redis psubscribe on ready failed:",
            err instanceof Error ? err.message : err,
          );
        }
      })();
    });

    pub.on("error", (err) => {
      this.isReady = false;
      console.warn("Redis pub error:", err.message);
    });
    sub.on("error", (err) => {
      this.isReady = false;
      console.warn("Redis sub error:", err.message);
    });
    pub.on("close", () => {
      this.isReady = false;
    });
    sub.on("close", () => {
      this.isReady = false;
    });

    sub.on("pmessage", (_pattern, _channel, rawMessage) => {
      try {
        const envelope = JSON.parse(rawMessage) as RedisMatchEnvelope;
        if (envelope && envelope.eventId && envelope.matchId && envelope.kind) {
          this.handler?.(envelope);
        }
      } catch (err) {
        console.warn("Invalid Redis Pub/Sub payload:", err);
      }
    });

    this.pub = pub;
    this.sub = sub;

    try {
      await Promise.all([pub.connect(), sub.connect()]);
      await this.ensurePatternSubscribed(sub);
      this.syncReadyState();
      return this.connected;
    } catch (err) {
      this.isReady = false;
      console.warn(
        "Redis connection failed; falling back to local in-process delivery:",
        err instanceof Error ? err.message : err,
      );
      return false;
    }
  }

  public async publishMatchEvent(envelope: RedisMatchEnvelope): Promise<boolean> {
    if (!this.pub || this.pub.status !== "ready") {
      return false;
    }
    try {
      await this.pub.publish(
        `${CHANNEL_PREFIX}${envelope.matchId}`,
        JSON.stringify(envelope),
      );
      return true;
    } catch (err) {
      console.warn(
        "Redis publish failed:",
        err instanceof Error ? err.message : err,
      );
      return false;
    }
  }

  public async disconnect(): Promise<void> {
    this.isReady = false;
    this.hasSubscribed = false;
    this.subscribeInFlight = null;
    const clients = [this.pub, this.sub].filter((c): c is Redis => c !== null);
    this.pub = null;
    this.sub = null;
    await Promise.allSettled(clients.map((c) => c.quit()));
  }
}

export const redisPubSubBus = new RedisPubSubBus();
