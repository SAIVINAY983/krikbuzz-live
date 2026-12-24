import { createRequire } from "node:module";
import type {
  BallDeliveryDto,
  InningsDto,
  PushPublicKeyResponse,
  PushSubscriptionDto,
  PushSubscriptionInput,
} from "@krikbuzz/shared";
import { Prisma } from "@prisma/client";
import type webpushType from "web-push";
import { env } from "../config/env.js";

const require = createRequire(import.meta.url);
const webpush = require("web-push") as typeof webpushType;
import { AppError } from "../errors/app-error.js";
import { prisma } from "../lib/prisma.js";

export interface PushTargetSubscription {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface PushTransport {
  isConfigured(): boolean;
  sendNotification(
    subscription: PushTargetSubscription,
    payload: string,
  ): Promise<void>;
}

class WebPushTransport implements PushTransport {
  private configuredForKey: string | null = null;

  public isConfigured(): boolean {
    return Boolean(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY);
  }

  public async sendNotification(
    subscription: PushTargetSubscription,
    payload: string,
  ): Promise<void> {
    if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) {
      return;
    }

    const keySig = `${env.VAPID_SUBJECT}|${env.VAPID_PUBLIC_KEY}`;
    if (this.configuredForKey !== keySig) {
      webpush.setVapidDetails(
        env.VAPID_SUBJECT,
        env.VAPID_PUBLIC_KEY,
        env.VAPID_PRIVATE_KEY,
      );
      this.configuredForKey = keySig;
    }

    await webpush.sendNotification(
      {
        endpoint: subscription.endpoint,
        keys: {
          p256dh: subscription.p256dh,
          auth: subscription.auth,
        },
      },
      payload,
      { TTL: 60 },
    );
  }
}

let activeTransport: PushTransport = new WebPushTransport();
const dispatchedWicketKeys = new Set<string>();
const MAX_DISPATCH_KEYS = 2000;

export function setPushTransport(transport: PushTransport): void {
  activeTransport = transport;
}

export function resetPushTransport(): void {
  activeTransport = new WebPushTransport();
}

export function clearPushDeduplicationCache(): void {
  dispatchedWicketKeys.clear();
}

function rememberDispatchedKey(key: string): boolean {
  if (dispatchedWicketKeys.has(key)) {
    return false;
  }
  dispatchedWicketKeys.add(key);
  if (dispatchedWicketKeys.size > MAX_DISPATCH_KEYS) {
    const oldest = dispatchedWicketKeys.values().next().value;
    if (oldest) {
      dispatchedWicketKeys.delete(oldest);
    }
  }
  return true;
}

export function getVapidPublicKey(): PushPublicKeyResponse {
  return {
    configured: Boolean(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY),
    publicKey: env.VAPID_PUBLIC_KEY ?? null,
  };
}

export async function registerPushSubscription(
  userId: string,
  input: PushSubscriptionInput,
): Promise<PushSubscriptionDto> {
  const match = await prisma.match.findUnique({
    where: { id: input.matchId },
    select: { id: true },
  });

  if (!match) {
    throw new AppError(`Match '${input.matchId}' not found`, 404, "MATCH_NOT_FOUND");
  }

  const saved = await prisma.pushSubscription.upsert({
    where: { endpoint: input.endpoint },
    create: {
      userId,
      matchId: input.matchId,
      endpoint: input.endpoint,
      p256dh: input.keys.p256dh,
      auth: input.keys.auth,
    },
    update: {
      userId,
      matchId: input.matchId,
      p256dh: input.keys.p256dh,
      auth: input.keys.auth,
    },
  });

  return {
    id: saved.id,
    matchId: saved.matchId,
    endpoint: saved.endpoint,
    createdAt: saved.createdAt.toISOString(),
  };
}

export async function removePushSubscription(
  userId: string,
  endpoint: string,
): Promise<{ removed: boolean }> {
  const result = await prisma.pushSubscription.deleteMany({
    where: {
      userId,
      endpoint,
    },
  });

  return { removed: result.count > 0 };
}

export function buildWicketNotificationPayload(
  ball: BallDeliveryDto,
  innings: InningsDto,
): string {
  const outPlayer = ball.dismissedPlayer ?? ball.batterName;
  const dismissal = ball.wicketType ? ` (${ball.wicketType})` : "";
  return JSON.stringify({
    title: `WICKET! ${innings.battingTeam} ${innings.runs}/${innings.wickets}`,
    body: `${outPlayer} out${dismissal} off ${ball.bowlerName} • Over ${ball.overNumber}.${ball.ballNumber}`,
    tag: `wicket-${ball.matchId}-${ball.inningsNumber}-${ball.sequence}`,
    url: `/?matchId=${encodeURIComponent(ball.matchId)}&section=live`,
    matchId: ball.matchId,
    inningsNumber: ball.inningsNumber,
    sequence: ball.sequence,
  });
}

function isPermanentSubscriptionError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const statusCode = (err as { statusCode?: unknown }).statusCode;
  return statusCode === 404 || statusCode === 410;
}

export async function dispatchWicketPushNotification(
  ball: BallDeliveryDto,
  innings: InningsDto,
): Promise<number> {
  if (!ball.isWicket) {
    return 0;
  }

  if (!activeTransport.isConfigured()) {
    return 0;
  }

  const dedupKey = `${ball.matchId}:${ball.inningsNumber}:${ball.sequence}`;
  if (!rememberDispatchedKey(dedupKey)) {
    return 0;
  }

  if (typeof prisma.pushNotificationLog?.create === "function") {
    try {
      await prisma.pushNotificationLog.create({
        data: {
          matchId: ball.matchId,
          inningsNumber: ball.inningsNumber,
          sequence: ball.sequence,
        },
      });
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === "P2002"
      ) {
        return 0;
      }
      // Log non-duplicate DB log error but do not crash scoring
      console.warn("Push notification log write failed:", err);
    }
  }

  const subscriptions = await prisma.pushSubscription.findMany({
    where: { matchId: ball.matchId },
    select: {
      id: true,
      endpoint: true,
      p256dh: true,
      auth: true,
    },
  });

  if (subscriptions.length === 0) {
    return 0;
  }

  const payload = buildWicketNotificationPayload(ball, innings);
  let sentCount = 0;

  await Promise.allSettled(
    subscriptions.map(async (sub) => {
      try {
        await activeTransport.sendNotification(sub, payload);
        sentCount += 1;
      } catch (err) {
        if (isPermanentSubscriptionError(err)) {
          await prisma.pushSubscription
            .delete({ where: { id: sub.id } })
            .catch(() => {});
        } else {
          console.warn("Web push delivery failed:", err);
        }
      }
    }),
  );

  return sentCount;
}

export function triggerAsyncWicketPush(
  ball: BallDeliveryDto,
  innings: InningsDto,
): void {
  if (!ball.isWicket) {
    return;
  }
  void dispatchWicketPushNotification(ball, innings).catch((err) => {
    console.warn("Async wicket push error:", err);
  });
}
