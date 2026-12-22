import http from "node:http";
import type { AddressInfo } from "node:net";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { WebSocket } from "ws";
import { GeminiHttpError, geminiCoordinator } from "../src/utils/gemini-coordinator.js";

interface MockBall {
  id: string;
  matchId: string;
  inningsNumber: number;
  sequence: number;
  overNumber: number;
  ballNumber: number;
  batterRuns: number;
  extraRuns: number;
  extraType: "NONE" | "WIDE" | "NO_BALL" | "BYE" | "LEG_BYE";
  isWicket: boolean;
  wicketType: string | null;
  dismissedPlayer: string | null;
  totalRuns: number;
  isLegalDelivery: boolean;
  batterName: string;
  bowlerName: string;
  commentary: string;
  aiCommentary: string | null;
  commentaryStatus: "PENDING" | "COMPLETED" | "FAILED";
  commentarySource: "AI" | "FALLBACK" | null;
  commentaryAttempts: number;
  commentaryError: string | null;
  commentaryUpdatedAt: Date | null;
  createdAt: Date;
}

const matchesMap = new Map<string, Record<string, unknown>>();
const inningsList: Array<Record<string, unknown>> = [];
const ballsList: MockBall[] = [];
let seqId = 1;

const mockPrisma = {
  match: {
    findUnique: vi.fn(async ({ where, include }: { where: { id: string }; include?: { innings?: boolean } }) => {
      const m = matchesMap.get(where.id);
      if (!m) return null;
      if (include?.innings) {
        return { ...m, innings: inningsList.filter((i) => i.matchId === m.id) };
      }
      return m;
    }),
    update: vi.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
      const m = matchesMap.get(where.id);
      if (!m) throw new Error("Match not found");
      Object.assign(m, data);
      return m;
    }),
  },
  innings: {
    findUnique: vi.fn(
      async ({
        where,
      }: {
        where: { matchId_inningsNumber: { matchId: string; inningsNumber: number } };
      }) => {
        return (
          inningsList.find(
            (i) =>
              i.matchId === where.matchId_inningsNumber.matchId &&
              i.inningsNumber === where.matchId_inningsNumber.inningsNumber,
          ) ?? null
        );
      },
    ),
    update: vi.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
      const inn = inningsList.find((i) => i.id === where.id);
      if (!inn) throw new Error("Innings not found");
      Object.assign(inn, data);
      return inn;
    }),
  },
  ballDelivery: {
    aggregate: vi.fn(async ({ where }: { where: { matchId: string } }) => {
      const mBalls = ballsList.filter((b) => b.matchId === where.matchId);
      const maxSeq = mBalls.reduce((max, b) => Math.max(max, b.sequence), 0);
      return { _max: { sequence: mBalls.length > 0 ? maxSeq : null } };
    }),
    create: vi.fn(
      async ({
        data,
      }: {
        data: Omit<
          MockBall,
          | "id"
          | "createdAt"
          | "aiCommentary"
          | "commentaryStatus"
          | "commentarySource"
          | "commentaryAttempts"
          | "commentaryError"
          | "commentaryUpdatedAt"
        >;
      }) => {
        const ball: MockBall = {
          ...data,
          id: `ball_${seqId++}`,
          aiCommentary: null,
          commentaryStatus: "PENDING",
          commentarySource: null,
          commentaryAttempts: 0,
          commentaryError: null,
          commentaryUpdatedAt: null,
          createdAt: new Date(),
        };
        ballsList.push(ball);
        return ball;
      },
    ),
    findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
      return ballsList.find((b) => b.id === where.id) ?? null;
    }),
    findMany: vi.fn(
      async ({
        where,
      }: {
        where: { matchId?: string; sequence?: { gt: number }; commentaryStatus?: string };
      }) => {
        return ballsList
          .filter((b) => {
            if (where.matchId && b.matchId !== where.matchId) return false;
            if (where.sequence && !(b.sequence > where.sequence.gt)) return false;
            if (where.commentaryStatus && b.commentaryStatus !== where.commentaryStatus)
              return false;
            return true;
          })
          .sort((a, b) => a.sequence - b.sequence);
      },
    ),
    updateMany: vi.fn(
      async ({
        where,
        data,
      }: {
        where: { id: string; commentaryStatus?: { not: string } };
        data: Partial<MockBall>;
      }) => {
        const ball = ballsList.find(
          (b) =>
            b.id === where.id &&
            (!where.commentaryStatus || b.commentaryStatus !== where.commentaryStatus.not),
        );
        if (!ball) return { count: 0 };
        Object.assign(ball, data);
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
let createWebSocketServer: typeof import("../src/ws/ws-server.js").createWebSocketServer;
let wss: ReturnType<typeof createWebSocketServer>;
let recordAndBroadcastNextDelivery: typeof import("../src/services/match-simulator.service.js").recordAndBroadcastNextDelivery;
let generateAndPersistCommentary: typeof import("../src/services/commentary.service.js").generateAndPersistCommentary;
let recoverPendingCommentaryJobs: typeof import("../src/services/commentary.service.js").recoverPendingCommentaryJobs;
let waitForCommentaryQueueIdle: typeof import("../src/services/commentary.service.js").waitForCommentaryQueueIdle;
let clearCommentaryQueue: typeof import("../src/services/commentary.service.js").clearCommentaryQueue;
let setCommentaryProvider: typeof import("../src/services/commentary.service.js").setCommentaryProvider;
let resetCommentaryProvider: typeof import("../src/services/commentary.service.js").resetCommentaryProvider;
let setCommentaryQueueConfig: typeof import("../src/services/commentary.service.js").setCommentaryQueueConfig;
let resetCommentaryQueueConfig: typeof import("../src/services/commentary.service.js").resetCommentaryQueueConfig;

let server: http.Server;
let baseWsUrl: string;

beforeAll(async () => {
  process.env.JWT_SECRET = "vitest-secret-key-for-ai-commentary-tests";
  ({ createApp } = await import("../src/app.js"));
  ({ createWebSocketServer } = await import("../src/ws/ws-server.js"));
  ({ recordAndBroadcastNextDelivery } = await import(
    "../src/services/match-simulator.service.js"
  ));
  ({
    generateAndPersistCommentary,
    recoverPendingCommentaryJobs,
    waitForCommentaryQueueIdle,
    clearCommentaryQueue,
    setCommentaryProvider,
    resetCommentaryProvider,
    setCommentaryQueueConfig,
    resetCommentaryQueueConfig,
  } = await import("../src/services/commentary.service.js"));

  const app = createApp();
  server = http.createServer(app);
  wss = createWebSocketServer(server);

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const addr = server.address() as AddressInfo;
  baseWsUrl = `ws://127.0.0.1:${addr.port}`;
});

afterAll(async () => {
  resetCommentaryProvider();
  resetCommentaryQueueConfig();
  wss?.close();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(async () => {
  clearCommentaryQueue();
  await waitForCommentaryQueueIdle();
  geminiCoordinator.reset();
  setCommentaryQueueConfig({
    minIntervalMs: 10,
    maxRetries: 2,
    retryBaseMs: 15,
    timeoutMs: 2000,
  });

  matchesMap.clear();
  inningsList.length = 0;
  ballsList.length = 0;
  seqId = 1;

  const now = new Date();
  matchesMap.set("demo", {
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

describe("AI Commentary Queue, Retries, Recovery & Fallback", () => {
  it("processes rapid deliveries sequentially in sequence order without blocking ball broadcasts", async () => {
    const processedOrder: number[] = [];
    let concurrentCalls = 0;
    let maxConcurrent = 0;

    setCommentaryProvider({
      generate: async ({ ball }) => {
        concurrentCalls += 1;
        maxConcurrent = Math.max(maxConcurrent, concurrentCalls);
        processedOrder.push(ball.sequence);
        await new Promise((r) => setTimeout(r, 25));
        concurrentCalls -= 1;
        return `AI line for seq ${ball.sequence}`;
      },
    });

    const ws = new WebSocket(`${baseWsUrl}/ws?matchId=demo&since=0`);
    const received: Array<{ type: string; seq?: number; payload: Record<string, unknown> }> = [];
    await new Promise<void>((resolve, reject) => {
      ws.on("message", (raw) => {
        const msg = JSON.parse(raw.toString());
        received.push(msg);
        if (msg.type === "connection.ack") resolve();
      });
      ws.on("error", reject);
    });

    try {
      const t0 = Date.now();
      await recordAndBroadcastNextDelivery("demo");
      await recordAndBroadcastNextDelivery("demo");
      await recordAndBroadcastNextDelivery("demo");
      const elapsedMs = Date.now() - t0;

      // 3 deliveries must not wait for 3 * 25ms Gemini calls
      expect(elapsedMs).toBeLessThan(70);

      await waitForCommentaryQueueIdle();
      await new Promise((r) => setTimeout(r, 40));

      expect(maxConcurrent).toBe(1);
      expect(processedOrder).toEqual([1, 2, 3]);

      const commentaryEvents = received.filter((m) => m.type === "commentary");
      expect(commentaryEvents.map((e) => e.seq)).toEqual([1, 2, 3]);
      expect(commentaryEvents.every((e) => e.payload.source === "AI")).toBe(true);

      // Recover commentary via REST
      const app = createApp();
      const restRes = await request(app).get("/api/matches/demo/balls?since=0");
      expect(restRes.status).toBe(200);
      expect(restRes.body.balls[0].commentarySource).toBe("AI");
    } finally {
      ws.close();
    }
  });

  it("retries HTTP 429 and 503 and succeeds when Gemini recovers", async () => {
    let callCount = 0;
    setCommentaryProvider({
      generate: async ({ ball }) => {
        callCount += 1;
        if (callCount === 1) {
          throw new GeminiHttpError("Rate limited", 429, 15);
        }
        if (callCount === 2) {
          throw new GeminiHttpError("Service unavailable", 503);
        }
        return `Recovered AI commentary for seq ${ball.sequence}`;
      },
    });

    await recordAndBroadcastNextDelivery("demo");
    await waitForCommentaryQueueIdle();

    expect(callCount).toBe(3);
    expect(ballsList[0]?.commentaryStatus).toBe("COMPLETED");
    expect(ballsList[0]?.commentarySource).toBe("AI");
    expect(ballsList[0]?.commentaryAttempts).toBe(3);
    expect(ballsList[0]?.aiCommentary).toBe("Recovered AI commentary for seq 1");
  });

  it("falls back to deterministic FALLBACK commentary when Gemini remains unavailable after retries", async () => {
    setCommentaryProvider({
      generate: async () => {
        throw new GeminiHttpError("Rate limited", 429, 10);
      },
    });

    const delivery = await recordAndBroadcastNextDelivery("demo");
    await waitForCommentaryQueueIdle();

    expect(ballsList[0]?.commentaryStatus).toBe("COMPLETED");
    expect(ballsList[0]?.commentarySource).toBe("FALLBACK");
    expect(ballsList[0]?.commentaryAttempts).toBe(3); // 1 initial + 2 retries
    expect(ballsList[0]?.aiCommentary).toContain(delivery.ball.batterName);
    expect(ballsList[0]?.aiCommentary).toContain(delivery.ball.bowlerName);
  });

  it("recovers PENDING commentary jobs after an API restart in sequence order", async () => {
    const now = new Date();
    ballsList.push(
      {
        id: "ball_pending_2",
        matchId: "demo",
        inningsNumber: 1,
        sequence: 2,
        overNumber: 0,
        ballNumber: 2,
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
        aiCommentary: null,
        commentaryStatus: "PENDING",
        commentarySource: null,
        commentaryAttempts: 0,
        commentaryError: null,
        commentaryUpdatedAt: null,
        createdAt: now,
      },
      {
        id: "ball_pending_1",
        matchId: "demo",
        inningsNumber: 1,
        sequence: 1,
        overNumber: 0,
        ballNumber: 1,
        batterRuns: 1,
        extraRuns: 0,
        extraType: "NONE",
        isWicket: false,
        wicketType: null,
        dismissedPlayer: null,
        totalRuns: 1,
        isLegalDelivery: true,
        batterName: "R. Sharma",
        bowlerName: "M. Starc",
        commentary: "One run.",
        aiCommentary: null,
        commentaryStatus: "PENDING",
        commentarySource: null,
        commentaryAttempts: 0,
        commentaryError: null,
        commentaryUpdatedAt: null,
        createdAt: now,
      },
    );

    const recoveredOrder: number[] = [];
    setCommentaryProvider({
      generate: async ({ ball }) => {
        recoveredOrder.push(ball.sequence);
        return `Recovered seq ${ball.sequence}`;
      },
    });

    const count = await recoverPendingCommentaryJobs();
    expect(count).toBe(2);
    await waitForCommentaryQueueIdle();

    expect(recoveredOrder).toEqual([1, 2]);
    expect(ballsList.every((b) => b.commentaryStatus === "COMPLETED")).toBe(true);
  });

  it("prevents duplicate commentary generation and gives interactive Ask Match priority over queued commentary", async () => {
    const generateSpy = vi.fn(async () => "Generated once");
    setCommentaryProvider({ generate: generateSpy });

    const delivery = await recordAndBroadcastNextDelivery("demo");
    await waitForCommentaryQueueIdle();
    await generateAndPersistCommentary(delivery.ball, delivery.innings);
    expect(generateSpy).toHaveBeenCalledTimes(1);

    // Verify interactive Ask Match pauses background commentary slot until Ask Match completes
    const events: string[] = [];
    const interactivePromise = geminiCoordinator.runInteractive(async () => {
      events.push("ask:start");
      await new Promise((r) => setTimeout(r, 40));
      events.push("ask:end");
      return "done";
    });

    const bgPromise = geminiCoordinator.waitForBackgroundSlot(0).then(() => {
      events.push("commentary:slot");
    });

    await Promise.all([interactivePromise, bgPromise]);
    expect(events).toEqual(["ask:start", "ask:end", "commentary:slot"]);
  });
});
