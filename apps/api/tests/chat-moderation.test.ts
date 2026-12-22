import http from "node:http";
import type { AddressInfo } from "node:net";
import bcrypt from "bcrypt";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { WebSocket } from "ws";

interface MockUser {
  id: string;
  name: string;
  email: string;
  passwordHash: string;
  role: "FAN" | "ADMIN";
  createdAt: Date;
  updatedAt: Date;
}

interface MockMatch {
  id: string;
  slug: string;
  title: string;
  venue: string;
  format: string;
  status: "UPCOMING" | "LIVE" | "COMPLETED";
  teamAName: string;
  teamAShort: string;
  teamBName: string;
  teamBShort: string;
  totalOvers: number;
  currentInnings: number;
  startsAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

interface MockChatMessage {
  id: string;
  matchId: string;
  userId: string;
  text: string;
  moderationStatus: "APPROVED" | "REJECTED";
  createdAt: Date;
}

const users = new Map<string, MockUser>();
const matches = new Map<string, MockMatch>();
const chatMessages: MockChatMessage[] = [];
let seqId = 1;

const mockPrisma = {
  user: {
    findUnique: vi.fn(async ({ where }: { where: { email?: string; id?: string } }) => {
      if (where.email) {
        for (const u of users.values()) {
          if (u.email === where.email) return u;
        }
      }
      if (where.id) return users.get(where.id) ?? null;
      return null;
    }),
    create: vi.fn(async ({ data }: { data: Omit<MockUser, "id" | "createdAt" | "updatedAt"> }) => {
      const now = new Date();
      const user: MockUser = {
        id: `user_${seqId++}`,
        ...data,
        createdAt: now,
        updatedAt: now,
      };
      users.set(user.id, user);
      return user;
    }),
  },
  match: {
    findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
      const m = matches.get(where.id);
      return m ? { ...m, innings: [] } : null;
    }),
  },
  ballDelivery: {
    findMany: vi.fn(async () => []),
  },
  chatMessage: {
    findMany: vi.fn(async ({ where }: { where: { matchId: string; moderationStatus: string } }) => {
      return chatMessages
        .filter(
          (m) => m.matchId === where.matchId && m.moderationStatus === where.moderationStatus,
        )
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        .map((m) => ({
          ...m,
          user: { name: users.get(m.userId)?.name ?? "Unknown" },
        }));
    }),
    create: vi.fn(
      async ({
        data,
      }: {
        data: {
          matchId: string;
          userId: string;
          text: string;
          moderationStatus: "APPROVED" | "REJECTED";
        };
      }) => {
        const msg: MockChatMessage = {
          id: `chat_${seqId++}`,
          matchId: data.matchId,
          userId: data.userId,
          text: data.text,
          moderationStatus: data.moderationStatus,
          createdAt: new Date(),
        };
        chatMessages.push(msg);
        return {
          ...msg,
          user: { name: users.get(msg.userId)?.name ?? "Unknown" },
        };
      },
    ),
  },
  $disconnect: vi.fn(async () => undefined),
};

vi.mock("../src/lib/prisma.js", () => ({
  prisma: mockPrisma,
}));

let createApp: typeof import("../src/app.js").createApp;
let createWebSocketServer: typeof import("../src/ws/ws-server.js").createWebSocketServer;
let matchWsHub: typeof import("../src/ws/match-ws-hub.js").matchWsHub;
let setModerationProvider: typeof import("../src/services/moderation.service.js").setModerationProvider;
let resetModerationProvider: typeof import("../src/services/moderation.service.js").resetModerationProvider;
let chatRateLimiter: typeof import("../src/utils/rate-limiter.js").chatRateLimiter;
let SlidingWindowRateLimiter: typeof import("../src/utils/rate-limiter.js").SlidingWindowRateLimiter;

let server: http.Server;
let baseWsUrl: string;

beforeAll(async () => {
  process.env.JWT_SECRET = "vitest-secret-key-for-chat-moderation-tests";
  process.env.BCRYPT_SALT_ROUNDS = "4";
  ({ createApp } = await import("../src/app.js"));
  ({ createWebSocketServer } = await import("../src/ws/ws-server.js"));
  ({ matchWsHub } = await import("../src/ws/match-ws-hub.js"));
  ({ setModerationProvider, resetModerationProvider } = await import(
    "../src/services/moderation.service.js"
  ));
  ({ chatRateLimiter, SlidingWindowRateLimiter } = await import(
    "../src/utils/rate-limiter.js"
  ));

  const app = createApp();
  server = http.createServer(app);
  createWebSocketServer(server);

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const addr = server.address() as AddressInfo;
  baseWsUrl = `ws://127.0.0.1:${addr.port}`;
});

afterAll(async () => {
  resetModerationProvider();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(() => {
  users.clear();
  matches.clear();
  chatMessages.length = 0;
  chatRateLimiter.reset();
  seqId = 1;

  const now = new Date();
  matches.set("demo", {
    id: "demo",
    slug: "demo",
    title: "India vs Australia",
    venue: "Wankhede",
    format: "T20",
    status: "LIVE",
    teamAName: "India",
    teamAShort: "IND",
    teamBName: "Australia",
    teamBShort: "AUS",
    totalOvers: 20,
    currentInnings: 1,
    startsAt: now,
    createdAt: now,
    updatedAt: now,
  });

  setModerationProvider({
    moderate: async (text: string) => {
      if (text.toLowerCase().includes("abusive")) {
        return { allowed: false, reason: "Abusive language is not allowed" };
      }
      return { allowed: true };
    },
  });
});

async function signupFan(app: ReturnType<typeof createApp>, name: string, email: string) {
  const res = await request(app).post("/api/auth/signup").send({
    name,
    email,
    password: "Password123!",
  });
  expect(res.status).toBe(201);
  return res.body as { token: string; user: { id: string; name: string } };
}

describe("Real-Time Fan Chat & AI Moderation", () => {
  it("enforces FAN authentication and validates empty and oversized messages", async () => {
    const app = createApp();

    const unauth = await request(app).post("/api/matches/demo/chat").send({ text: "Go India!" });
    expect(unauth.status).toBe(401);

    const adminHash = await bcrypt.hash("AdminPass123!", 4);
    const now = new Date();
    users.set("admin_1", {
      id: "admin_1",
      name: "Admin",
      email: "admin@example.com",
      passwordHash: adminHash,
      role: "ADMIN",
      createdAt: now,
      updatedAt: now,
    });
    const adminLogin = await request(app).post("/api/auth/login").send({
      email: "admin@example.com",
      password: "AdminPass123!",
    });
    const adminRes = await request(app)
      .post("/api/matches/demo/chat")
      .set("Authorization", `Bearer ${adminLogin.body.token}`)
      .send({ text: "Admin message" });
    expect(adminRes.status).toBe(403);

    const fan = await signupFan(app, "Fan One", "fan1@example.com");

    const emptyRes = await request(app)
      .post("/api/matches/demo/chat")
      .set("Authorization", `Bearer ${fan.token}`)
      .send({ text: "   " });
    expect(emptyRes.status).toBe(400);

    const oversizedRes = await request(app)
      .post("/api/matches/demo/chat")
      .set("Authorization", `Bearer ${fan.token}`)
      .send({ text: "x".repeat(281) });
    expect(oversizedRes.status).toBe(400);
  });

  it("enforces 5 messages per 10 seconds rate limit and resets after the window", async () => {
    const app = createApp();
    const fan = await signupFan(app, "Fast Fan", "fast@example.com");

    for (let i = 1; i <= 5; i++) {
      const res = await request(app)
        .post("/api/matches/demo/chat")
        .set("Authorization", `Bearer ${fan.token}`)
        .send({ text: `Cheer ${i}` });
      expect(res.status).toBe(201);
    }

    const sixth = await request(app)
      .post("/api/matches/demo/chat")
      .set("Authorization", `Bearer ${fan.token}`)
      .send({ text: "Cheer 6" });
    expect(sixth.status).toBe(429);
    expect(sixth.body.error.code).toBe("RATE_LIMIT_EXCEEDED");

    // Verify sliding window resets cleanly after 10 seconds
    const limiter = new SlidingWindowRateLimiter(5, 10_000, "test");
    const t0 = 1_000_000;
    for (let i = 0; i < 5; i++) {
      expect((await limiter.consume("u1", t0 + i * 100)).allowed).toBe(true);
    }
    expect((await limiter.consume("u1", t0 + 1000)).allowed).toBe(false);
    expect((await limiter.consume("u1", t0 + 10_001)).allowed).toBe(true);
  });

  it("rejects abusive messages with 422 without saving or broadcasting, and broadcasts approved messages via WebSocket alongside ball events", async () => {
    const app = createApp();
    const fan = await signupFan(app, "Chat Fan", "chat@example.com");

    const ws = new WebSocket(`${baseWsUrl}/ws?matchId=demo&since=0`);
    const received: Array<{ type: string; seq?: number; payload: Record<string, unknown> }> = [];

    await new Promise<void>((resolve, reject) => {
      ws.on("message", (raw) => {
        const parsed = JSON.parse(raw.toString());
        received.push(parsed);
        if (parsed.type === "connection.ack") resolve();
      });
      ws.on("error", reject);
    });

    // Abusive message -> 422, not saved, not broadcast
    const rejectedRes = await request(app)
      .post("/api/matches/demo/chat")
      .set("Authorization", `Bearer ${fan.token}`)
      .send({ text: "This is an abusive message" });
    expect(rejectedRes.status).toBe(422);
    expect(rejectedRes.body.error.code).toBe("MODERATION_REJECTED");
    expect(chatMessages).toHaveLength(0);

    // Approved message -> 201, persisted, broadcast as type="chat"
    const approvedRes = await request(app)
      .post("/api/matches/demo/chat")
      .set("Authorization", `Bearer ${fan.token}`)
      .send({ text: "What a six by Kohli!" });
    expect(approvedRes.status).toBe(201);
    expect(approvedRes.body.message).toMatchObject({
      matchId: "demo",
      userId: fan.user.id,
      senderName: "Chat Fan",
      text: "What a six by Kohli!",
      moderationStatus: "APPROVED",
    });
    expect(chatMessages).toHaveLength(1);

    // Wait briefly for chat WS event, then also emit a ball event
    await new Promise((r) => setTimeout(r, 50));
    matchWsHub.broadcastBall("demo", {
      ball: {
        id: "b1",
        matchId: "demo",
        inningsNumber: 1,
        sequence: 1,
        overNumber: 0,
        ballNumber: 1,
        batterRuns: 4,
        extraRuns: 0,
        extraType: "NONE",
        isWicket: false,
        wicketType: null,
        dismissedPlayer: null,
        totalRuns: 4,
        isLegalDelivery: true,
        batterName: "R. Sharma",
        bowlerName: "M. Starc",
        commentary: "Four!",
        createdAt: new Date().toISOString(),
      },
      innings: {
        id: "inn_1",
        matchId: "demo",
        inningsNumber: 1,
        battingTeam: "IND",
        bowlingTeam: "AUS",
        runs: 4,
        wickets: 0,
        legalBalls: 1,
        overs: "0.1",
        runRate: 24,
        targetRuns: null,
        isCompleted: false,
      },
    });

    await new Promise((r) => setTimeout(r, 50));

    const chatEvents = received.filter((m) => m.type === "chat");
    expect(chatEvents).toHaveLength(1);
    expect(chatEvents[0]?.payload).toMatchObject({
      message: {
        senderName: "Chat Fan",
        text: "What a six by Kohli!",
      },
    });

    const ballEvents = received.filter((m) => m.type === "ball");
    expect(ballEvents).toHaveLength(1);
    expect(ballEvents[0]?.seq).toBe(1);

    ws.close();
  });
});
