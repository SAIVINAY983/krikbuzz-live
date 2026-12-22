import bcrypt from "bcrypt";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AppError } from "../src/errors/app-error.js";

const users = new Map<string, Record<string, unknown>>();
const matches = new Map<string, Record<string, unknown>>();
const inningsList: Array<Record<string, unknown>> = [];
const ballsList: Array<Record<string, unknown>> = [];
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
    create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
      const now = new Date();
      const user = { id: `user_${seqId++}`, ...data, createdAt: now, updatedAt: now };
      users.set(user.id, user);
      return user;
    }),
  },
  match: {
    findUnique: vi.fn(async ({ where, include }: { where: { id: string }; include?: { innings?: boolean } }) => {
      const m = matches.get(where.id);
      if (!m) return null;
      if (include?.innings) {
        return { ...m, innings: inningsList.filter((i) => i.matchId === m.id) };
      }
      return m;
    }),
  },
  ballDelivery: {
    findMany: vi.fn(async ({ where }: { where: { matchId: string } }) => {
      return ballsList.filter((b) => b.matchId === where.matchId);
    }),
  },
  $disconnect: vi.fn(async () => undefined),
};

vi.mock("../src/lib/prisma.js", () => ({
  prisma: mockPrisma,
}));

let createApp: typeof import("../src/app.js").createApp;
let setAskMatchProvider: typeof import("../src/services/ask-match.service.js").setAskMatchProvider;
let resetAskMatchProvider: typeof import("../src/services/ask-match.service.js").resetAskMatchProvider;
let askMatchRateLimiter: typeof import("../src/services/ask-match.service.js").askMatchRateLimiter;

beforeAll(async () => {
  process.env.JWT_SECRET = "vitest-secret-key-for-ask-match-tests";
  process.env.BCRYPT_SALT_ROUNDS = "4";
  ({ createApp } = await import("../src/app.js"));
  ({ setAskMatchProvider, resetAskMatchProvider, askMatchRateLimiter } = await import(
    "../src/services/ask-match.service.js"
  ));
});

afterAll(() => {
  resetAskMatchProvider();
});

beforeEach(() => {
  users.clear();
  matches.clear();
  inningsList.length = 0;
  ballsList.length = 0;
  askMatchRateLimiter.reset();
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

  inningsList.push({
    id: "inn_1",
    matchId: "demo",
    inningsNumber: 1,
    battingTeam: "IND",
    bowlingTeam: "AUS",
    runs: 10,
    wickets: 0,
    legalBalls: 2,
    overs: "0.2",
    runRate: 30,
    targetRuns: null,
    isCompleted: false,
  });

  ballsList.push(
    {
      id: "b1",
      matchId: "demo",
      inningsNumber: 1,
      sequence: 1,
      overNumber: 0,
      ballNumber: 1,
      batterRuns: 6,
      extraRuns: 0,
      extraType: "NONE",
      isWicket: false,
      totalRuns: 6,
      isLegalDelivery: true,
      batterName: "R. Sharma",
      bowlerName: "M. Starc",
      commentary: "Six!",
      aiCommentary: null,
    },
    {
      id: "b2",
      matchId: "demo",
      inningsNumber: 1,
      sequence: 2,
      overNumber: 0,
      ballNumber: 2,
      batterRuns: 4,
      extraRuns: 0,
      extraType: "NONE",
      isWicket: false,
      totalRuns: 4,
      isLegalDelivery: true,
      batterName: "R. Sharma",
      bowlerName: "M. Starc",
      commentary: "Four!",
      aiCommentary: null,
    },
  );

  setAskMatchProvider({
    answerQuestion: async (context, question) => {
      const q = question.toLowerCase();
      if (q.includes("recipe") || q.includes("weather in london")) {
        return "Ask the Match only answers questions about the current match.";
      }
      if (q.includes("toss")) {
        return "I don't have enough match data to answer that question.";
      }
      if (q.includes("sixes")) {
        return `There have been ${context.totalSixes} sixes hit so far.`;
      }
      return `IND are ${context.activeInnings?.runs}/${context.activeInnings?.wickets}.`;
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
  return res.body as { token: string };
}

describe("Ask the Match", () => {
  it("requires authenticated FAN, validates question length, and handles missing matches", async () => {
    const app = createApp();

    const unauth = await request(app)
      .post("/api/matches/demo/ask")
      .send({ question: "What is the score?" });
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
      .post("/api/matches/demo/ask")
      .set("Authorization", `Bearer ${adminLogin.body.token}`)
      .send({ question: "What is the score?" });
    expect(adminRes.status).toBe(403);

    const fan = await signupFan(app, "Ask Fan", "ask@example.com");

    const shortQ = await request(app)
      .post("/api/matches/demo/ask")
      .set("Authorization", `Bearer ${fan.token}`)
      .send({ question: "Hi" });
    expect(shortQ.status).toBe(400);

    const longQ = await request(app)
      .post("/api/matches/demo/ask")
      .set("Authorization", `Bearer ${fan.token}`)
      .send({ question: "x".repeat(301) });
    expect(longQ.status).toBe(400);

    const missingMatch = await request(app)
      .post("/api/matches/unknown/ask")
      .set("Authorization", `Bearer ${fan.token}`)
      .send({ question: "What is the score?" });
    expect(missingMatch.status).toBe(404);
  });

  it("returns grounded answers and refuses unsupported or unrelated questions", async () => {
    const app = createApp();
    const fan = await signupFan(app, "Ask Fan", "ask2@example.com");

    const sixesRes = await request(app)
      .post("/api/matches/demo/ask")
      .set("Authorization", `Bearer ${fan.token}`)
      .send({ question: "How many sixes have been hit?" });
    expect(sixesRes.status).toBe(200);
    expect(sixesRes.body.answer).toBe("There have been 1 sixes hit so far.");

    const unsupportedRes = await request(app)
      .post("/api/matches/demo/ask")
      .set("Authorization", `Bearer ${fan.token}`)
      .send({ question: "Who won the toss?" });
    expect(unsupportedRes.status).toBe(200);
    expect(unsupportedRes.body.answer).toBe(
      "I don't have enough match data to answer that question.",
    );

    const unrelatedRes = await request(app)
      .post("/api/matches/demo/ask")
      .set("Authorization", `Bearer ${fan.token}`)
      .send({ question: "Give me a pasta recipe" });
    expect(unrelatedRes.status).toBe(200);
    expect(unrelatedRes.body.answer).toBe(
      "Ask the Match only answers questions about the current match.",
    );
  });

  it("fails closed when Gemini fails and enforces rate limiting", async () => {
    const app = createApp();
    const fan = await signupFan(app, "Rate Fan", "rate@example.com");

    setAskMatchProvider({
      answerQuestion: async () => {
        throw new AppError("Gemini failed", 502, "ASK_MATCH_PROVIDER_ERROR");
      },
    });

    const failRes = await request(app)
      .post("/api/matches/demo/ask")
      .set("Authorization", `Bearer ${fan.token}`)
      .send({ question: "What is the score?" });
    expect(failRes.status).toBe(502);
    expect(failRes.body.answer).toBeUndefined();

    // Reset provider to fast success and exhaust 10-request window (1st failed after consuming)
    setAskMatchProvider({ answerQuestion: async () => "IND are 10/0." });
    for (let i = 0; i < 9; i++) {
      const ok = await request(app)
        .post("/api/matches/demo/ask")
        .set("Authorization", `Bearer ${fan.token}`)
        .send({ question: "What is the score?" });
      expect(ok.status).toBe(200);
    }

    const limited = await request(app)
      .post("/api/matches/demo/ask")
      .set("Authorization", `Bearer ${fan.token}`)
      .send({ question: "What is the score?" });
    expect(limited.status).toBe(429);
    expect(limited.body.error.code).toBe("RATE_LIMIT_EXCEEDED");
  });

  it("scopes Ask the Match context to the latest innings cycle across demo resets", async () => {
    const { buildMatchAskContext } = await import("../src/services/ask-match.service.js");
    const match = matches.get("demo") as never;
    const innings = inningsList as never;

    // Prepend an earlier demo cycle (over 5) before the current cycle (over 0)
    const multiCycleBalls = [
      {
        id: "old_1",
        matchId: "demo",
        inningsNumber: 1,
        sequence: 1,
        overNumber: 5,
        ballNumber: 6,
        batterRuns: 6,
        extraRuns: 0,
        extraType: "NONE",
        isWicket: false,
        totalRuns: 6,
        isLegalDelivery: true,
        batterName: "Old Batter",
        bowlerName: "Old Bowler",
        commentary: "Old six!",
        aiCommentary: null,
      },
      ...ballsList.map((b, idx) => ({ ...b, sequence: idx + 2 })),
    ] as never;

    const ctx = buildMatchAskContext({ ...(match as object), innings } as never, multiCycleBalls);
    expect(ctx.totalSixes).toBe(1);
    expect(ctx.totalFours).toBe(1);
    expect(ctx.topScorers).toEqual([
      { batterName: "R. Sharma", runs: 10, ballsFaced: 2, fours: 1, sixes: 1 },
    ]);
    expect(ctx.batterScorecard.some((b) => b.batterName === "Old Batter")).toBe(false);
  });
});
