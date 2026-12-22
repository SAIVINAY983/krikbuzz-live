import bcrypt from "bcrypt";
import request from "supertest";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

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

interface MockInnings {
  id: string;
  matchId: string;
  inningsNumber: number;
  battingTeam: string;
  bowlingTeam: string;
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  targetRuns: number | null;
  isCompleted: boolean;
}

interface MockBall {
  id: string;
  matchId: string;
  inningsNumber: number;
  sequence: number;
  overNumber: number;
  ballNumber: number;
  totalRuns: number;
  isLegalDelivery: boolean;
}

interface MockPrediction {
  id: string;
  userId: string;
  matchId: string;
  inningsNumber: number;
  overNumber: number;
  bucket: string;
  points: number | null;
  scoredAt: Date | null;
  createdAt: Date;
}

const users = new Map<string, MockUser>();
const matches = new Map<string, MockMatch>();
const inningsList: MockInnings[] = [];
const ballsList: MockBall[] = [];
const predictionsList: MockPrediction[] = [];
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
    findFirst: vi.fn(
      async ({
        where,
        orderBy,
      }: {
        where: { matchId: string; inningsNumber: number; overNumber?: number };
        orderBy?: { sequence?: "asc" | "desc" };
      }) => {
        const filtered = ballsList.filter(
          (b) =>
            b.matchId === where.matchId &&
            b.inningsNumber === where.inningsNumber &&
            (where.overNumber === undefined || b.overNumber === where.overNumber),
        );
        if (orderBy?.sequence === "desc") {
          filtered.sort((a, b) => b.sequence - a.sequence);
        }
        return filtered[0] ?? null;
      },
    ),
    findMany: vi.fn(
      async ({
        where,
      }: {
        where: { matchId: string; inningsNumber: number; overNumber: number };
      }) => {
        return ballsList.filter(
          (b) =>
            b.matchId === where.matchId &&
            b.inningsNumber === where.inningsNumber &&
            b.overNumber === where.overNumber,
        );
      },
    ),
  },
  prediction: {
    findUnique: vi.fn(
      async ({
        where,
      }: {
        where: {
          userId_matchId_inningsNumber_overNumber: {
            userId: string;
            matchId: string;
            inningsNumber: number;
            overNumber: number;
          };
        };
      }) => {
        const key = where.userId_matchId_inningsNumber_overNumber;
        return (
          predictionsList.find(
            (p) =>
              p.userId === key.userId &&
              p.matchId === key.matchId &&
              p.inningsNumber === key.inningsNumber &&
              p.overNumber === key.overNumber,
          ) ?? null
        );
      },
    ),
    create: vi.fn(async ({ data }: { data: Omit<MockPrediction, "id" | "createdAt" | "scoredAt"> }) => {
      const duplicate = predictionsList.some(
        (p) =>
          p.userId === data.userId &&
          p.matchId === data.matchId &&
          p.inningsNumber === data.inningsNumber &&
          p.overNumber === data.overNumber,
      );
      if (duplicate) {
        throw new Error("Duplicate prediction");
      }
      const pred: MockPrediction = {
        id: `pred_${seqId++}`,
        userId: data.userId,
        matchId: data.matchId,
        inningsNumber: data.inningsNumber,
        overNumber: data.overNumber,
        bucket: data.bucket,
        points: data.points,
        scoredAt: null,
        createdAt: new Date(),
      };
      predictionsList.push(pred);
      return pred;
    }),
    findMany: vi.fn(async ({ where }: { where: Record<string, unknown> }) => {
      return predictionsList
        .filter((p) => {
          if (where.matchId && p.matchId !== where.matchId) return false;
          if (where.userId && p.userId !== where.userId) return false;
          if (where.inningsNumber !== undefined && p.inningsNumber !== where.inningsNumber)
            return false;
          if (where.overNumber !== undefined && p.overNumber !== where.overNumber) return false;
          if (where.points === null && p.points !== null) return false;
          return true;
        })
        .map((p) => {
          const u = users.get(p.userId);
          return {
            ...p,
            user: u ? { id: u.id, name: u.name } : { id: p.userId, name: "Unknown" },
          };
        });
    }),
    updateMany: vi.fn(
      async ({
        where,
        data,
      }: {
        where: { id: string; points: null };
        data: { points: number; scoredAt: Date };
      }) => {
        const pred = predictionsList.find((p) => p.id === where.id && p.points === null);
        if (!pred) return { count: 0 };
        pred.points = data.points;
        pred.scoredAt = data.scoredAt;
        return { count: 1 };
      },
    ),
  },
  $transaction: vi.fn(async <T>(cb: (tx: typeof mockPrisma) => Promise<T>): Promise<T> => {
    return cb(mockPrisma);
  }),
  $disconnect: vi.fn(async () => undefined),
};

vi.mock("../src/lib/prisma.js", () => ({
  prisma: mockPrisma,
}));

let createApp: typeof import("../src/app.js").createApp;
let mapRunsToBucket: typeof import("../src/services/prediction.service.js").mapRunsToBucket;
let scorePredictionBucket: typeof import("../src/services/prediction.service.js").scorePredictionBucket;
let scoreCompletedOver: typeof import("../src/services/prediction.service.js").scoreCompletedOver;

beforeAll(async () => {
  process.env.JWT_SECRET = "vitest-secret-key-for-prediction-tests";
  process.env.BCRYPT_SALT_ROUNDS = "4";
  ({ createApp } = await import("../src/app.js"));
  ({ mapRunsToBucket, scorePredictionBucket, scoreCompletedOver } = await import(
    "../src/services/prediction.service.js"
  ));
});

beforeEach(() => {
  users.clear();
  matches.clear();
  inningsList.length = 0;
  ballsList.length = 0;
  predictionsList.length = 0;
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
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    overs: "0.0",
    runRate: 0,
    targetRuns: null,
    isCompleted: false,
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

describe("Predictions & Live Leaderboard", () => {
  it("allows FAN to submit a valid prediction and rejects unauthenticated, ADMIN, and invalid buckets", async () => {
    const app = createApp();

    const unauth = await request(app).post("/api/matches/demo/predictions").send({
      innings: 1,
      over: 0,
      bucket: "6-10",
    });
    expect(unauth.status).toBe(401);

    const adminHash = await bcrypt.hash("AdminPass123!", 4);
    const now = new Date();
    users.set("admin_1", {
      id: "admin_1",
      name: "Admin User",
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
      .post("/api/matches/demo/predictions")
      .set("Authorization", `Bearer ${adminLogin.body.token}`)
      .send({ innings: 1, over: 0, bucket: "6-10" });
    expect(adminRes.status).toBe(403);

    const fan = await signupFan(app, "Fan One", "fan1@example.com");

    const badBucket = await request(app)
      .post("/api/matches/demo/predictions")
      .set("Authorization", `Bearer ${fan.token}`)
      .send({ innings: 1, over: 0, bucket: "99+" });
    expect(badBucket.status).toBe(400);

    const validRes = await request(app)
      .post("/api/matches/demo/predictions")
      .set("Authorization", `Bearer ${fan.token}`)
      .send({ innings: 1, over: 0, bucket: "6-10" });
    expect(validRes.status).toBe(201);
    expect(validRes.body.prediction).toMatchObject({
      userId: fan.user.id,
      matchId: "demo",
      inningsNumber: 1,
      overNumber: 0,
      bucket: "6-10",
      points: null,
    });
  });

  it("rejects duplicate predictions with 409 and rejects predictions once the over has started", async () => {
    const app = createApp();
    const fan = await signupFan(app, "Fan One", "fan1@example.com");

    const first = await request(app)
      .post("/api/matches/demo/predictions")
      .set("Authorization", `Bearer ${fan.token}`)
      .send({ innings: 1, over: 1, bucket: "0-5" });
    expect(first.status).toBe(201);

    const dup = await request(app)
      .post("/api/matches/demo/predictions")
      .set("Authorization", `Bearer ${fan.token}`)
      .send({ innings: 1, over: 1, bucket: "11+" });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe("DUPLICATE_PREDICTION");

    // Simulate first delivery of over 0 (even a WIDE) -> over 0 is now locked
    ballsList.push({
      id: "b_1",
      matchId: "demo",
      inningsNumber: 1,
      sequence: 1,
      overNumber: 0,
      ballNumber: 1,
      totalRuns: 1,
      isLegalDelivery: false,
    });

    const locked = await request(app)
      .post("/api/matches/demo/predictions")
      .set("Authorization", `Bearer ${fan.token}`)
      .send({ innings: 1, over: 0, bucket: "0-5" });
    expect(locked.status).toBe(409);
    expect(locked.body.error.code).toBe("OVER_LOCKED");
  });

  it("scores exact (10), adjacent (3), and non-adjacent (0) predictions including extras, ignores incomplete overs, and never scores twice", async () => {
    expect(mapRunsToBucket(0)).toBe("0-5");
    expect(mapRunsToBucket(5)).toBe("0-5");
    expect(mapRunsToBucket(6)).toBe("6-10");
    expect(mapRunsToBucket(10)).toBe("6-10");
    expect(mapRunsToBucket(11)).toBe("11+");

    expect(scorePredictionBucket("6-10", "6-10")).toBe(10);
    expect(scorePredictionBucket("0-5", "6-10")).toBe(3);
    expect(scorePredictionBucket("11+", "6-10")).toBe(3);
    expect(scorePredictionBucket("0-5", "11+")).toBe(0);
    expect(scorePredictionBucket("11+", "0-5")).toBe(0);

    const app = createApp();
    const fanExact = await signupFan(app, "Exact Fan", "exact@example.com");
    const fanAdj = await signupFan(app, "Adj Fan", "adj@example.com");
    const fanMiss = await signupFan(app, "Miss Fan", "miss@example.com");

    // Over 0 predictions
    await request(app)
      .post("/api/matches/demo/predictions")
      .set("Authorization", `Bearer ${fanExact.token}`)
      .send({ innings: 1, over: 0, bucket: "11+" });
    await request(app)
      .post("/api/matches/demo/predictions")
      .set("Authorization", `Bearer ${fanAdj.token}`)
      .send({ innings: 1, over: 0, bucket: "6-10" });
    await request(app)
      .post("/api/matches/demo/predictions")
      .set("Authorization", `Bearer ${fanMiss.token}`)
      .send({ innings: 1, over: 0, bucket: "0-5" });

    // Add 5 legal balls totaling 9 runs -> incomplete over, must NOT be scored
    for (let i = 1; i <= 5; i++) {
      ballsList.push({
        id: `b_${i}`,
        matchId: "demo",
        inningsNumber: 1,
        sequence: i,
        overNumber: 0,
        ballNumber: i,
        totalRuns: i === 1 ? 5 : 1,
        isLegalDelivery: true,
      });
    }
    const incompleteScored = await scoreCompletedOver(mockPrisma as never, "demo", 1, 0);
    expect(incompleteScored).toBe(0);
    expect(predictionsList.every((p) => p.points === null)).toBe(true);

    // Add a wide (2 runs, illegal) + 6th legal ball (1 run) -> total = 12 runs ("11+")
    ballsList.push({
      id: "b_wide",
      matchId: "demo",
      inningsNumber: 1,
      sequence: 6,
      overNumber: 0,
      ballNumber: 6,
      totalRuns: 2,
      isLegalDelivery: false,
    });
    ballsList.push({
      id: "b_6",
      matchId: "demo",
      inningsNumber: 1,
      sequence: 7,
      overNumber: 0,
      ballNumber: 6,
      totalRuns: 1,
      isLegalDelivery: true,
    });

    const firstScoreCount = await scoreCompletedOver(mockPrisma as never, "demo", 1, 0);
    expect(firstScoreCount).toBe(3);

    // Calling scoreCompletedOver again must NOT double-score
    const secondScoreCount = await scoreCompletedOver(mockPrisma as never, "demo", 1, 0);
    expect(secondScoreCount).toBe(0);

    const lbRes = await request(app).get("/api/matches/demo/leaderboard");
    expect(lbRes.status).toBe(200);
    expect(lbRes.body.entries).toEqual([
      {
        rank: 1,
        userId: fanExact.user.id,
        displayName: "Exact Fan",
        totalPoints: 10,
        predictionCount: 1,
      },
      {
        rank: 2,
        userId: fanAdj.user.id,
        displayName: "Adj Fan",
        totalPoints: 3,
        predictionCount: 1,
      },
      {
        rank: 3,
        userId: fanMiss.user.id,
        displayName: "Miss Fan",
        totalPoints: 0,
        predictionCount: 1,
      },
    ]);

    // Ensure no sensitive fields are exposed
    const rawJson = JSON.stringify(lbRes.body);
    expect(rawJson).not.toContain("exact@example.com");
    expect(rawJson).not.toContain("passwordHash");
  });

  it("ranks leaderboard with deterministic tie-breaking", async () => {
    const app = createApp();
    const fanB = await signupFan(app, "Bravo Fan", "bravo@example.com");
    const fanA = await signupFan(app, "Alpha Fan", "alpha@example.com");

    // Both earn 3 points, but Alpha Fan has 1 prediction and Bravo Fan has 2 predictions -> Alpha ranks #1
    predictionsList.push(
      {
        id: "p1",
        userId: fanB.user.id,
        matchId: "demo",
        inningsNumber: 1,
        overNumber: 0,
        bucket: "6-10",
        points: 3,
        scoredAt: new Date(),
        createdAt: new Date(),
      },
      {
        id: "p2",
        userId: fanB.user.id,
        matchId: "demo",
        inningsNumber: 1,
        overNumber: 1,
        bucket: "0-5",
        points: 0,
        scoredAt: new Date(),
        createdAt: new Date(),
      },
      {
        id: "p3",
        userId: fanA.user.id,
        matchId: "demo",
        inningsNumber: 1,
        overNumber: 0,
        bucket: "6-10",
        points: 3,
        scoredAt: new Date(),
        createdAt: new Date(),
      },
    );

    const lbRes = await request(app).get("/api/matches/demo/leaderboard");
    expect(lbRes.status).toBe(200);
    expect(lbRes.body.entries.map((e: { displayName: string; rank: number }) => [e.rank, e.displayName])).toEqual([
      [1, "Alpha Fan"],
      [2, "Bravo Fan"],
    ]);
  });
});
