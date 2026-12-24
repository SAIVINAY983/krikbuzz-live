import http from "node:http";
import type { AddressInfo } from "node:net";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { WebSocket } from "ws";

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
  createdAt: Date;
  updatedAt: Date;
}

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
  createdAt: Date;
}

const matchesMap = new Map<string, MockMatch>();
const inningsList: MockInnings[] = [];
const ballsList: MockBall[] = [];
let shouldFailPersistence = false;
let idSeq = 1;

const mockPrisma = {
  match: {
    findUnique: vi.fn(async ({ where, include }: { where: { id: string }; include?: { innings?: boolean } }) => {
      const match = matchesMap.get(where.id);
      if (!match) return null;
      if (include?.innings) {
        return {
          ...match,
          innings: inningsList.filter((inn) => inn.matchId === match.id),
        };
      }
      return match;
    }),
    findMany: vi.fn(async () => {
      return Array.from(matchesMap.values()).map((match) => ({
        ...match,
        innings: inningsList.filter((inn) => inn.matchId === match.id),
      }));
    }),
    create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
      const now = new Date();
      const match: MockMatch = {
        id: String(data.id ?? `match_${idSeq++}`),
        slug: String(data.slug),
        title: String(data.title),
        venue: String(data.venue),
        format: String(data.format),
        status: (data.status as MockMatch["status"]) ?? "LIVE",
        teamAName: String(data.teamAName),
        teamAShort: String(data.teamAShort),
        teamBName: String(data.teamBName),
        teamBShort: String(data.teamBShort),
        totalOvers: Number(data.totalOvers ?? 20),
        currentInnings: Number(data.currentInnings ?? 1),
        startsAt: (data.startsAt as Date) ?? now,
        createdAt: now,
        updatedAt: now,
      };
      matchesMap.set(match.id, match);

      const nestedInnings = (data.innings as { create?: Record<string, unknown> } | undefined)?.create;
      if (nestedInnings) {
        const inn: MockInnings = {
          id: `inn_${idSeq++}`,
          matchId: match.id,
          inningsNumber: Number(nestedInnings.inningsNumber ?? 1),
          battingTeam: String(nestedInnings.battingTeam),
          bowlingTeam: String(nestedInnings.bowlingTeam),
          runs: 0,
          wickets: 0,
          legalBalls: 0,
          overs: "0.0",
          runRate: 0,
          targetRuns: null,
          isCompleted: false,
          createdAt: now,
          updatedAt: now,
        };
        inningsList.push(inn);
      }
      return {
        ...match,
        innings: inningsList.filter((inn) => inn.matchId === match.id),
      };
    }),
    update: vi.fn(async ({ where, data }: { where: { id: string }; data: Partial<MockMatch> }) => {
      const match = matchesMap.get(where.id);
      if (!match) throw new Error("Match not found");
      Object.assign(match, data, { updatedAt: new Date() });
      return match;
    }),
  },
  innings: {
    create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
      const now = new Date();
      const inn: MockInnings = {
        id: `inn_${idSeq++}`,
        matchId: String(data.matchId),
        inningsNumber: Number(data.inningsNumber),
        battingTeam: String(data.battingTeam),
        bowlingTeam: String(data.bowlingTeam),
        runs: 0,
        wickets: 0,
        legalBalls: 0,
        overs: "0.0",
        runRate: 0,
        targetRuns: (data.targetRuns as number | null) ?? null,
        isCompleted: false,
        createdAt: now,
        updatedAt: now,
      };
      inningsList.push(inn);
      return inn;
    }),
    update: vi.fn(async ({ where, data }: { where: { id: string }; data: Partial<MockInnings> }) => {
      const inn = inningsList.find((item) => item.id === where.id);
      if (!inn) throw new Error("Innings not found");
      Object.assign(inn, data, { updatedAt: new Date() });
      return inn;
    }),
    updateMany: vi.fn(async ({ where, data }: { where: { matchId: string }; data: Partial<MockInnings> }) => {
      for (const inn of inningsList) {
        if (inn.matchId === where.matchId) {
          Object.assign(inn, data, { updatedAt: new Date() });
        }
      }
      return { count: 1 };
    }),
    findUniqueOrThrow: vi.fn(async ({ where }: { where: { matchId_inningsNumber: { matchId: string; inningsNumber: number } } }) => {
      const inn = inningsList.find(
        (item) =>
          item.matchId === where.matchId_inningsNumber.matchId &&
          item.inningsNumber === where.matchId_inningsNumber.inningsNumber,
      );
      if (!inn) throw new Error("Innings not found");
      return inn;
    }),
  },
  ballDelivery: {
    aggregate: vi.fn(async ({ where }: { where: { matchId: string } }) => {
      const matchBalls = ballsList.filter((b) => b.matchId === where.matchId);
      const maxSeq = matchBalls.reduce((max, b) => Math.max(max, b.sequence), 0);
      return { _max: { sequence: matchBalls.length > 0 ? maxSeq : null } };
    }),
    create: vi.fn(async ({ data }: { data: Omit<MockBall, "id" | "createdAt"> }) => {
      if (shouldFailPersistence) {
        throw new Error("Simulated DB persistence failure");
      }
      const duplicate = ballsList.some(
        (b) => b.matchId === data.matchId && b.sequence === data.sequence,
      );
      if (duplicate) {
        throw new Error("Unique constraint failed on (matchId, sequence)");
      }
      const ball: MockBall = {
        ...data,
        id: `ball_${idSeq++}`,
        createdAt: new Date(),
      };
      ballsList.push(ball);
      return ball;
    }),
    findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
      return ballsList.find((b) => b.id === where.id) ?? null;
    }),
    updateMany: vi.fn(async () => ({ count: 0 })),
    findMany: vi.fn(
      async ({
        where,
        take,
      }: {
        where: { matchId: string; inningsNumber?: number; sequence?: { gt: number } };
        take?: number;
      }) => {
        const sorted = ballsList
          .filter(
            (b) =>
              b.matchId === where.matchId &&
              (where.inningsNumber === undefined || b.inningsNumber === where.inningsNumber) &&
              (where.sequence?.gt === undefined || b.sequence > where.sequence.gt),
          )
          .sort((a, b) => a.sequence - b.sequence);
        return take !== undefined ? sorted.slice(0, take) : sorted;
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
let ensureDemoMatch: typeof import("../src/services/match-simulator.service.js").ensureDemoMatch;
let recordAndBroadcastNextDelivery: typeof import("../src/services/match-simulator.service.js").recordAndBroadcastNextDelivery;

let server: http.Server;
let baseWsUrl: string;

beforeAll(async () => {
  process.env.JWT_SECRET = "vitest-secret-key-for-live-match-tests";
  ({ createApp } = await import("../src/app.js"));
  ({ createWebSocketServer } = await import("../src/ws/ws-server.js"));
  ({ ensureDemoMatch, recordAndBroadcastNextDelivery } = await import(
    "../src/services/match-simulator.service.js"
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
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(async () => {
  matchesMap.clear();
  inningsList.length = 0;
  ballsList.length = 0;
  shouldFailPersistence = false;
  idSeq = 1;
  await ensureDemoMatch();
});

function collectWsMessages(
  ws: WebSocket,
  expectedCount: number,
  timeoutMs = 3000,
): Promise<Array<{ type: string; matchId: string; seq: number; timestamp: string; payload: Record<string, unknown> }>> {
  return new Promise((resolve, reject) => {
    const messages: Array<{
      type: string;
      matchId: string;
      seq: number;
      timestamp: string;
      payload: Record<string, unknown>;
    }> = [];
    const timer = setTimeout(() => {
      reject(new Error(`Timed out waiting for ${expectedCount} WS messages; got ${messages.length}`));
    }, timeoutMs);

    ws.on("message", (raw) => {
      messages.push(JSON.parse(raw.toString()));
      if (messages.length >= expectedCount) {
        clearTimeout(timer);
        resolve(messages);
      }
    });

    ws.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

describe("Live Cricket Engine, REST APIs, and WebSocket Delivery", () => {
  it("persists deliveries with strictly increasing sequence numbers and serves REST endpoints", async () => {
    const d1 = await recordAndBroadcastNextDelivery("demo");
    const d2 = await recordAndBroadcastNextDelivery("demo");
    const d3 = await recordAndBroadcastNextDelivery("demo");

    expect(d1.ball.sequence).toBe(1);
    expect(d2.ball.sequence).toBe(2);
    expect(d3.ball.sequence).toBe(3);

    const app = createApp();
    const matchesRes = await request(app).get("/api/matches");
    expect(matchesRes.status).toBe(200);
    expect(matchesRes.body.matches).toHaveLength(1);
    expect(matchesRes.body.matches[0].id).toBe("demo");

    const ballsRes = await request(app).get("/api/matches/demo/balls?since=1");
    expect(ballsRes.status).toBe(200);
    expect(ballsRes.body.balls.map((b: { sequence: number }) => b.sequence)).toEqual([2, 3]);

    const missingMatchRes = await request(app).get("/api/matches/unknown/balls?since=0");
    expect(missingMatchRes.status).toBe(404);
    expect(missingMatchRes.body.error.code).toBe("MATCH_NOT_FOUND");
  });

  it("broadcasts live deliveries over WebSocket only after successful DB persistence", async () => {
    const ws = new WebSocket(`${baseWsUrl}/ws?matchId=demo&since=0`);
    const ackPromise = collectWsMessages(ws, 1);
    const ackMsgs = await ackPromise;
    expect(ackMsgs[0]?.type).toBe("connection.ack");

    // Failed persistence must NOT broadcast
    shouldFailPersistence = true;
    await expect(recordAndBroadcastNextDelivery("demo")).rejects.toThrow(
      "Simulated DB persistence failure",
    );
    shouldFailPersistence = false;

    const livePromise = collectWsMessages(ws, 1);
    const persisted = await recordAndBroadcastNextDelivery("demo");
    const liveMsgs = await livePromise;

    expect(liveMsgs[0]?.type).toBe("ball");
    expect(Number.isInteger(liveMsgs[0]?.seq)).toBe(true);
    expect(liveMsgs[0]?.seq).toBe(persisted.ball.sequence);
    expect(liveMsgs[0]?.seq).toBe(1);

    ws.close();
  });

  it("replays missed balls on reconnect using since and continues with live balls without gaps or duplicates", async () => {
    await recordAndBroadcastNextDelivery("demo"); // seq 1
    await recordAndBroadcastNextDelivery("demo"); // seq 2
    await recordAndBroadcastNextDelivery("demo"); // seq 3

    // Client reconnects with since=1 -> expects ack + ball 2 + ball 3
    const ws = new WebSocket(`${baseWsUrl}/ws?matchId=demo&since=1`);
    const replayMsgs = await collectWsMessages(ws, 3);

    expect(replayMsgs[0]?.type).toBe("connection.ack");
    expect(replayMsgs[0]?.seq).toBe(1);
    expect(replayMsgs[1]?.type).toBe("ball");
    expect(replayMsgs[1]?.seq).toBe(2);
    expect(replayMsgs[2]?.type).toBe("ball");
    expect(replayMsgs[2]?.seq).toBe(3);

    // Live balls 4 and 5 arrive in strictly increasing seq order
    const livePromise = collectWsMessages(ws, 2);
    await recordAndBroadcastNextDelivery("demo");
    await recordAndBroadcastNextDelivery("demo");
    const liveMsgs = await livePromise;

    expect(liveMsgs.map((m) => m.type)).toEqual(["ball", "ball"]);
    expect(liveMsgs.map((m) => m.seq)).toEqual([4, 5]);
    expect(liveMsgs.every((m) => Number.isInteger(m.seq))).toBe(true);

    ws.close();
  });

  it("rejects invalid match IDs cleanly over WebSocket", async () => {
    const ws = new WebSocket(`${baseWsUrl}/ws?matchId=nonexistent&since=0`);
    const msgs = await collectWsMessages(ws, 1);
    expect(msgs[0]?.type).toBe("error");
    expect(msgs[0]?.payload.code).toBe("MATCH_NOT_FOUND");
  });

  it("replays >250 missed balls across multiple paginated DB batches in sequence order", async () => {
    const now = new Date();
    for (let s = 1; s <= 260; s++) {
      ballsList.push({
        id: `batch_ball_${s}`,
        matchId: "demo",
        inningsNumber: 1,
        sequence: s,
        overNumber: Math.floor((s - 1) / 6),
        ballNumber: ((s - 1) % 6) + 1,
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
        commentary: "1 run",
        createdAt: now,
      });
    }

    const ws = new WebSocket(`${baseWsUrl}/ws?matchId=demo&since=0`);
    const msgs = await collectWsMessages(ws, 261, 5000);
    expect(msgs[0]?.type).toBe("connection.ack");
    const ballSeqs = msgs.slice(1).map((m) => m.seq);
    expect(ballSeqs).toHaveLength(260);
    expect(ballSeqs[0]).toBe(1);
    expect(ballSeqs[259]).toBe(260);
    ws.close();
  });

  it("loops demo match after innings 2 while keeping monotonic sequences, and marks non-demo matches COMPLETED", async () => {
    // 1. Demo match with completed innings 2 resets to innings 1 and keeps sequence monotonic
    inningsList.push({
      id: "inn_demo_2",
      matchId: "demo",
      inningsNumber: 2,
      battingTeam: "AUS",
      bowlingTeam: "IND",
      runs: 150,
      wickets: 10,
      legalBalls: 100,
      overs: "16.4",
      runRate: 9,
      targetRuns: 160,
      isCompleted: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const demoMatch = matchesMap.get("demo")!;
    demoMatch.currentInnings = 2;

    ballsList.push({
      id: "b_prev",
      matchId: "demo",
      inningsNumber: 2,
      sequence: 50,
      overNumber: 16,
      ballNumber: 4,
      batterRuns: 0,
      extraRuns: 0,
      extraType: "NONE",
      isWicket: true,
      wicketType: "bowled",
      dismissedPlayer: "M. Starc",
      totalRuns: 0,
      isLegalDelivery: true,
      batterName: "M. Starc",
      bowlerName: "J. Bumrah",
      commentary: "Out",
      createdAt: new Date(),
    });

    const resetBall = await recordAndBroadcastNextDelivery("demo");
    expect(resetBall.ball.inningsNumber).toBe(1);
    expect(resetBall.ball.sequence).toBe(51);

    // 2. Non-demo match with completed innings 2 transitions to COMPLETED and rejects further deliveries
    const customNow = new Date();
    matchesMap.set("custom-match", {
      id: "custom-match",
      slug: "custom-match",
      title: "Custom Match",
      venue: "MCG",
      format: "T20",
      status: "LIVE",
      teamAName: "India",
      teamAShort: "IND",
      teamBName: "Australia",
      teamBShort: "AUS",
      totalOvers: 20,
      currentInnings: 2,
      startsAt: customNow,
      createdAt: customNow,
      updatedAt: customNow,
    });
    inningsList.push({
      id: "inn_custom_2",
      matchId: "custom-match",
      inningsNumber: 2,
      battingTeam: "AUS",
      bowlingTeam: "IND",
      runs: 140,
      wickets: 10,
      legalBalls: 90,
      overs: "15.0",
      runRate: 9.33,
      targetRuns: 160,
      isCompleted: true,
      createdAt: customNow,
      updatedAt: customNow,
    });

    await expect(recordAndBroadcastNextDelivery("custom-match")).rejects.toMatchObject({
      statusCode: 409,
      code: "MATCH_COMPLETED",
    });
    expect(matchesMap.get("custom-match")?.status).toBe("COMPLETED");
  });

  it("transitions from completed innings 1 to innings 2 with targetRuns = previousRuns + 1 and currentInnings = 2", async () => {
    const now = new Date();
    matchesMap.set("inn-transition-match", {
      id: "inn-transition-match",
      slug: "inn-transition-match",
      title: "Transition Match",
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
      id: "inn_trans_1",
      matchId: "inn-transition-match",
      inningsNumber: 1,
      battingTeam: "IND",
      bowlingTeam: "AUS",
      runs: 159,
      wickets: 10,
      legalBalls: 112,
      overs: "18.4",
      runRate: 8.52,
      targetRuns: null,
      isCompleted: true,
      createdAt: now,
      updatedAt: now,
    });

    const result = await recordAndBroadcastNextDelivery("inn-transition-match");
    expect(result.ball.inningsNumber).toBe(2);
    expect(result.innings.inningsNumber).toBe(2);
    expect(result.innings.targetRuns).toBe(160);
    expect(matchesMap.get("inn-transition-match")?.currentInnings).toBe(2);
  });

  it("responds to client ping with pong without broadcasting to other clients or altering sequence", async () => {
    const ws1 = new WebSocket(`${baseWsUrl}/ws?matchId=demo&since=0`);
    const ws2 = new WebSocket(`${baseWsUrl}/ws?matchId=demo&since=0`);

    const ack1 = await collectWsMessages(ws1, 1);
    const ack2 = await collectWsMessages(ws2, 1);
    expect(ack1[0]?.type).toBe("connection.ack");
    expect(ack2[0]?.type).toBe("connection.ack");

    const ws1Next = collectWsMessages(ws1, 1, 1000);
    const ws2Received: Array<{ type: string }> = [];
    ws2.on("message", (raw) => {
      ws2Received.push(JSON.parse(raw.toString()) as { type: string });
    });

    ws1.send(JSON.stringify({ type: "ping" }));
    const pongMsgs = await ws1Next;
    expect(pongMsgs).toEqual([{ type: "pong" }]);

    await new Promise((r) => setTimeout(r, 100));
    expect(ws2Received).toHaveLength(0);

    ws1.close();
    ws2.close();
  });
});
