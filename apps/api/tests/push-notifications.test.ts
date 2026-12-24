import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { signAuthToken } from "../src/utils/jwt.js";

const usersMap = new Map<string, { id: string; email: string; role: "FAN" | "ADMIN" }>();
const matchesMap = new Map<string, { id: string }>();
const subscriptions = new Map<
  string,
  { id: string; userId: string; matchId: string; endpoint: string; p256dh: string; auth: string; createdAt: Date; updatedAt: Date }
>();
const pushLogs = new Set<string>();
let subSeq = 1;

const mockPrisma = {
  match: {
    findUnique: vi.fn(async ({ where }: { where: { id: string } }) => matchesMap.get(where.id) ?? null),
  },
  pushSubscription: {
    upsert: vi.fn(
      async ({
        where,
        create,
        update,
      }: {
        where: { endpoint: string };
        create: { userId: string; matchId: string; endpoint: string; p256dh: string; auth: string };
        update: { userId: string; matchId: string; p256dh: string; auth: string };
      }) => {
        const existing = Array.from(subscriptions.values()).find(
          (s) => s.endpoint === where.endpoint,
        );
        const now = new Date();
        if (existing) {
          Object.assign(existing, update, { updatedAt: now });
          return existing;
        }
        const row = {
          id: `sub_${subSeq++}`,
          ...create,
          createdAt: now,
          updatedAt: now,
        };
        subscriptions.set(row.id, row);
        return row;
      },
    ),
    deleteMany: vi.fn(async ({ where }: { where: { userId: string; endpoint: string } }) => {
      let count = 0;
      for (const [id, s] of subscriptions) {
        if (s.userId === where.userId && s.endpoint === where.endpoint) {
          subscriptions.delete(id);
          count++;
        }
      }
      return { count };
    }),
    findMany: vi.fn(async ({ where }: { where: { matchId: string } }) => {
      return Array.from(subscriptions.values()).filter((s) => s.matchId === where.matchId);
    }),
    delete: vi.fn(async ({ where }: { where: { id: string } }) => {
      subscriptions.delete(where.id);
      return { id: where.id };
    }),
  },
  pushNotificationLog: {
    create: vi.fn(
      async ({ data }: { data: { matchId: string; inningsNumber: number; sequence: number } }) => {
        const key = `${data.matchId}:${data.inningsNumber}:${data.sequence}`;
        if (pushLogs.has(key)) {
          const err = new Error("Unique constraint") as Error & { code: string };
          err.code = "P2002";
          throw err;
        }
        pushLogs.add(key);
        return { id: `log_${key}`, ...data, createdAt: new Date() };
      },
    ),
  },
  $disconnect: vi.fn(async () => undefined),
};

vi.mock("../src/lib/prisma.js", () => ({
  prisma: mockPrisma,
}));

let createApp: typeof import("../src/app.js").createApp;
let setPushTransport: typeof import("../src/services/push.service.js").setPushTransport;
let resetPushTransport: typeof import("../src/services/push.service.js").resetPushTransport;
let clearPushDeduplicationCache: typeof import("../src/services/push.service.js").clearPushDeduplicationCache;
let dispatchWicketPushNotification: typeof import("../src/services/push.service.js").dispatchWicketPushNotification;
let triggerAsyncWicketPush: typeof import("../src/services/push.service.js").triggerAsyncWicketPush;

beforeAll(async () => {
  process.env.JWT_SECRET = "vitest-secret-key-for-push-tests";
  ({ createApp } = await import("../src/app.js"));
  ({
    setPushTransport,
    resetPushTransport,
    clearPushDeduplicationCache,
    dispatchWicketPushNotification,
    triggerAsyncWicketPush,
  } = await import("../src/services/push.service.js"));
});

afterAll(() => {
  resetPushTransport();
});

beforeEach(() => {
  usersMap.clear();
  matchesMap.clear();
  subscriptions.clear();
  pushLogs.clear();
  clearPushDeduplicationCache();
  resetPushTransport();
  matchesMap.set("demo", { id: "demo" });
});

function makeBall(isWicket: boolean, sequence = 10) {
  return {
    id: `ball_${sequence}`,
    matchId: "demo",
    inningsNumber: 1,
    sequence,
    overNumber: 1,
    ballNumber: 4,
    batterRuns: 0,
    extraRuns: 0,
    extraType: "NONE" as const,
    isWicket,
    wicketType: isWicket ? "bowled" : null,
    dismissedPlayer: isWicket ? "R. Sharma" : null,
    totalRuns: 0,
    isLegalDelivery: true,
    batterName: "R. Sharma",
    bowlerName: "M. Starc",
    commentary: isWicket ? "OUT!" : "Dot ball",
    aiCommentary: null,
    commentaryStatus: "PENDING" as const,
    commentarySource: null,
    commentaryError: null,
    createdAt: new Date().toISOString(),
  };
}

const sampleInnings = {
  id: "inn_1",
  matchId: "demo",
  inningsNumber: 1,
  battingTeam: "IND",
  bowlingTeam: "AUS",
  runs: 25,
  wickets: 1,
  legalBalls: 10,
  overs: "1.4",
  runRate: 15,
  targetRuns: null,
  isCompleted: false,
};

describe("Push Notifications for Wickets", () => {
  it("registers and removes valid subscriptions for authenticated users and rejects invalid/unauthenticated requests", async () => {
    const app = createApp();
    const fanToken = signAuthToken({ sub: "fan_1", email: "fan1@example.com", role: "FAN" });

    // Unauthenticated rejected
    const unauth = await request(app).post("/api/push/subscribe").send({
      matchId: "demo",
      endpoint: "https://push.example.com/sub/1",
      keys: { p256dh: "p256", auth: "auth" },
    });
    expect(unauth.status).toBe(401);

    // Invalid payload rejected
    const invalid = await request(app)
      .post("/api/push/subscribe")
      .set("Authorization", `Bearer ${fanToken}`)
      .send({ matchId: "demo", endpoint: "not-a-url", keys: { p256dh: "", auth: "" } });
    expect(invalid.status).toBe(400);

    // Valid multi-device registration for same user
    const res1 = await request(app)
      .post("/api/push/subscribe")
      .set("Authorization", `Bearer ${fanToken}`)
      .send({
        matchId: "demo",
        endpoint: "https://push.example.com/sub/device-1",
        keys: { p256dh: "key1", auth: "auth1" },
      });
    expect(res1.status).toBe(201);
    expect(res1.body.subscription.endpoint).toBe("https://push.example.com/sub/device-1");

    const res2 = await request(app)
      .post("/api/push/subscribe")
      .set("Authorization", `Bearer ${fanToken}`)
      .send({
        matchId: "demo",
        endpoint: "https://push.example.com/sub/device-2",
        keys: { p256dh: "key2", auth: "auth2" },
      });
    expect(res2.status).toBe(201);
    expect(subscriptions.size).toBe(2);

    // Delete device-1
    const delRes = await request(app)
      .delete("/api/push/subscribe")
      .set("Authorization", `Bearer ${fanToken}`)
      .send({ endpoint: "https://push.example.com/sub/device-1" });
    expect(delRes.status).toBe(200);
    expect(delRes.body.removed).toBe(true);
    expect(subscriptions.size).toBe(1);
  });

  it("sends wicket notification once, skips non-wickets, prevents duplicates, and cleans up expired 410 subscriptions", async () => {
    const app = createApp();
    const fanToken = signAuthToken({ sub: "fan_1", email: "fan1@example.com", role: "FAN" });

    await request(app)
      .post("/api/push/subscribe")
      .set("Authorization", `Bearer ${fanToken}`)
      .send({
        matchId: "demo",
        endpoint: "https://push.example.com/sub/healthy",
        keys: { p256dh: "k1", auth: "a1" },
      });

    await request(app)
      .post("/api/push/subscribe")
      .set("Authorization", `Bearer ${fanToken}`)
      .send({
        matchId: "demo",
        endpoint: "https://push.example.com/sub/expired",
        keys: { p256dh: "k2", auth: "a2" },
      });

    const delivered: Array<{ endpoint: string; payload: Record<string, unknown> }> = [];
    setPushTransport({
      isConfigured: () => true,
      sendNotification: async (sub, payload) => {
        if (sub.endpoint.endsWith("/expired")) {
          const err = new Error("Gone") as Error & { statusCode: number };
          err.statusCode = 410;
          throw err;
        }
        delivered.push({ endpoint: sub.endpoint, payload: JSON.parse(payload) });
      },
    });

    // Non-wicket -> 0 notifications
    const nonWicketSent = await dispatchWicketPushNotification(makeBall(false, 9), sampleInnings);
    expect(nonWicketSent).toBe(0);
    expect(delivered).toHaveLength(0);

    // Wicket -> sent once to healthy, expired 410 removed
    const sent = await dispatchWicketPushNotification(makeBall(true, 10), sampleInnings);
    expect(sent).toBe(1);
    expect(delivered).toHaveLength(1);
    expect(delivered[0]?.payload.title).toContain("WICKET!");
    expect(delivered[0]?.payload.url).toContain("matchId=demo");
    expect(subscriptions.size).toBe(1);

    // Duplicate call for same match + innings + sequence -> prevented
    const dupSent = await dispatchWicketPushNotification(makeBall(true, 10), sampleInnings);
    expect(dupSent).toBe(0);
    expect(delivered).toHaveLength(1);
  });

  it("does not throw or block caller when push provider fails", async () => {
    subscriptions.set("sub_fail", {
      id: "sub_fail",
      userId: "fan_1",
      matchId: "demo",
      endpoint: "https://push.example.com/sub/fail",
      p256dh: "k",
      auth: "a",
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    setPushTransport({
      isConfigured: () => true,
      sendNotification: async () => {
        throw new Error("Push provider 500");
      },
    });

    expect(() => triggerAsyncWicketPush(makeBall(true, 99), sampleInnings)).not.toThrow();
    await new Promise((r) => setTimeout(r, 30));
    expect(subscriptions.has("sub_fail")).toBe(true); // transient 500 does not delete subscription
  });
});
