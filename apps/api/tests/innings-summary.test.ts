import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const matches = new Map<string, Record<string, unknown>>();
const inningsList: Array<Record<string, unknown>> = [];
const ballsList: Array<Record<string, unknown>> = [];

const mockPrisma = {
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
    findMany: vi.fn(async ({ where }: { where: { matchId: string; inningsNumber?: number } }) => {
      return ballsList.filter(
        (b) =>
          b.matchId === where.matchId &&
          (where.inningsNumber === undefined || b.inningsNumber === where.inningsNumber),
      );
    }),
  },
  $disconnect: vi.fn(async () => undefined),
};

vi.mock("../src/lib/prisma.js", () => ({
  prisma: mockPrisma,
}));

let createApp: typeof import("../src/app.js").createApp;
let setInningsSummaryProvider: typeof import("../src/services/innings-summary.service.js").setInningsSummaryProvider;
let resetInningsSummaryProvider: typeof import("../src/services/innings-summary.service.js").resetInningsSummaryProvider;
let calculateBowlerConcededRuns: typeof import("../src/services/innings-summary.service.js").calculateBowlerConcededRuns;
let isBowlerWicket: typeof import("../src/services/innings-summary.service.js").isBowlerWicket;

beforeAll(async () => {
  process.env.JWT_SECRET = "vitest-secret-key-for-innings-summary-tests";
  ({ createApp } = await import("../src/app.js"));
  ({
    setInningsSummaryProvider,
    resetInningsSummaryProvider,
    calculateBowlerConcededRuns,
    isBowlerWicket,
  } = await import("../src/services/innings-summary.service.js"));
});

afterAll(() => {
  resetInningsSummaryProvider();
});

beforeEach(() => {
  matches.clear();
  inningsList.length = 0;
  ballsList.length = 0;
  resetInningsSummaryProvider();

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
    startsAt: new Date(),
  });
});

describe("Innings Summary API & Service", () => {
  it("returns INSUFFICIENT_DATA when no deliveries exist", async () => {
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
      isCompleted: false,
    });

    const app = createApp();
    const res = await request(app).get("/api/matches/demo/summary");
    expect(res.status).toBe(200);
    expect(res.body.summary.status).toBe("INSUFFICIENT_DATA");
    expect(res.body.summary.highlights).toEqual([]);
  });

  it("handles incomplete innings with 3 grounded highlights", async () => {
    inningsList.push({
      id: "inn_1",
      matchId: "demo",
      inningsNumber: 1,
      battingTeam: "IND",
      bowlingTeam: "AUS",
      runs: 10,
      wickets: 1,
      legalBalls: 2,
      overs: "0.2",
      runRate: 30,
      isCompleted: false,
    });
    ballsList.push(
      {
        id: "b1",
        matchId: "demo",
        inningsNumber: 1,
        sequence: 1,
        batterRuns: 6,
        extraRuns: 0,
        extraType: "NONE",
        totalRuns: 6,
        isWicket: false,
        batterName: "R. Sharma",
        bowlerName: "M. Starc",
      },
      {
        id: "b2",
        matchId: "demo",
        inningsNumber: 1,
        sequence: 2,
        batterRuns: 4,
        extraRuns: 0,
        extraType: "NONE",
        totalRuns: 4,
        isWicket: true,
        batterName: "Y. Jaiswal",
        bowlerName: "M. Starc",
      },
    );

    const app = createApp();
    const res = await request(app).get("/api/matches/demo/summary");
    expect(res.status).toBe(200);
    expect(res.body.summary.status).toBe("IN_PROGRESS");
    expect(res.body.summary.highlights).toHaveLength(3);
    expect(res.body.summary.topBatter).toEqual({
      name: "R. Sharma",
      runs: 6,
      ballsFaced: 1,
    });
    expect(res.body.summary.topBowler).toEqual({
      name: "M. Starc",
      wickets: 1,
      runsConceded: 10,
    });
  });

  it("generates AI summary with 3 highlights for completed innings and falls back cleanly when AI fails", async () => {
    inningsList.push({
      id: "inn_1",
      matchId: "demo",
      inningsNumber: 1,
      battingTeam: "IND",
      bowlingTeam: "AUS",
      runs: 16,
      wickets: 1,
      legalBalls: 6,
      overs: "1.0",
      runRate: 16,
      isCompleted: true,
    });
    ballsList.push({
      id: "b1",
      matchId: "demo",
      inningsNumber: 1,
      sequence: 1,
      batterRuns: 6,
      extraRuns: 0,
      extraType: "NONE",
      totalRuns: 6,
      isWicket: false,
      batterName: "V. Kohli",
      bowlerName: "P. Cummins",
    });

    setInningsSummaryProvider({
      summarize: async (facts) => ({
        headline: `${facts.battingTeam} finish on ${facts.runs}/${facts.wickets}`,
        highlights: [
          `Posted ${facts.runs} runs in ${facts.overs} overs.`,
          `Hit ${facts.sixes} sixes.`,
          `Top scorer: ${facts.topBatter?.name}.`,
        ],
      }),
    });

    const app = createApp();
    const aiRes = await request(app).get("/api/matches/demo/summary");
    expect(aiRes.status).toBe(200);
    expect(aiRes.body.summary.status).toBe("COMPLETED");
    expect(aiRes.body.summary.source).toBe("AI");
    expect(aiRes.body.summary.highlights).toHaveLength(3);

    // AI unavailable -> deterministic FALLBACK
    setInningsSummaryProvider({
      summarize: async () => {
        throw new Error("Gemini 429");
      },
    });
    const fbRes = await request(app).get("/api/matches/demo/summary");
    expect(fbRes.status).toBe(200);
    expect(fbRes.body.summary.status).toBe("COMPLETED");
    expect(fbRes.body.summary.source).toBe("FALLBACK");
    expect(fbRes.body.summary.highlights).toHaveLength(3);
    expect(fbRes.body.summary.highlights[0]).toContain("16/1");

    const missingRes = await request(app).get("/api/matches/unknown/summary");
    expect(missingRes.status).toBe(404);
  });

  it("excludes byes, leg-byes, and run-outs from bowler figures", async () => {
    expect(calculateBowlerConcededRuns({ batterRuns: 4, extraRuns: 0, extraType: "NONE" })).toBe(4);
    expect(calculateBowlerConcededRuns({ batterRuns: 0, extraRuns: 1, extraType: "WIDE" })).toBe(1);
    expect(calculateBowlerConcededRuns({ batterRuns: 4, extraRuns: 1, extraType: "NO_BALL" })).toBe(5);
    expect(calculateBowlerConcededRuns({ batterRuns: 0, extraRuns: 2, extraType: "BYE" })).toBe(0);
    expect(calculateBowlerConcededRuns({ batterRuns: 0, extraRuns: 1, extraType: "LEG_BYE" })).toBe(0);

    expect(isBowlerWicket({ isWicket: true, wicketType: "bowled" })).toBe(true);
    expect(isBowlerWicket({ isWicket: true, wicketType: "caught" })).toBe(true);
    expect(isBowlerWicket({ isWicket: true, wicketType: "lbw" })).toBe(true);
    expect(isBowlerWicket({ isWicket: true, wicketType: "run_out" })).toBe(false);
    expect(isBowlerWicket({ isWicket: true, wicketType: "run out" })).toBe(false);

    inningsList.push({
      id: "inn_1",
      matchId: "demo",
      inningsNumber: 1,
      battingTeam: "IND",
      bowlingTeam: "AUS",
      runs: 11,
      wickets: 2,
      legalBalls: 6,
      overs: "1.0",
      runRate: 11,
      isCompleted: false,
    });

    ballsList.push(
      { matchId: "demo", inningsNumber: 1, sequence: 1, overNumber: 0, batterRuns: 4, extraRuns: 0, extraType: "NONE", totalRuns: 4, isWicket: false, wicketType: null, batterName: "R. Sharma", bowlerName: "M. Starc" },
      { matchId: "demo", inningsNumber: 1, sequence: 2, overNumber: 0, batterRuns: 0, extraRuns: 1, extraType: "WIDE", totalRuns: 1, isWicket: false, wicketType: null, batterName: "R. Sharma", bowlerName: "M. Starc" },
      { matchId: "demo", inningsNumber: 1, sequence: 3, overNumber: 0, batterRuns: 1, extraRuns: 1, extraType: "NO_BALL", totalRuns: 2, isWicket: false, wicketType: null, batterName: "R. Sharma", bowlerName: "M. Starc" },
      { matchId: "demo", inningsNumber: 1, sequence: 4, overNumber: 0, batterRuns: 0, extraRuns: 2, extraType: "BYE", totalRuns: 2, isWicket: false, wicketType: null, batterName: "Y. Jaiswal", bowlerName: "M. Starc" },
      { matchId: "demo", inningsNumber: 1, sequence: 5, overNumber: 0, batterRuns: 0, extraRuns: 1, extraType: "LEG_BYE", totalRuns: 1, isWicket: false, wicketType: null, batterName: "Y. Jaiswal", bowlerName: "M. Starc" },
      { matchId: "demo", inningsNumber: 1, sequence: 6, overNumber: 0, batterRuns: 1, extraRuns: 0, extraType: "NONE", totalRuns: 1, isWicket: true, wicketType: "run_out", batterName: "Y. Jaiswal", bowlerName: "M. Starc" },
      { matchId: "demo", inningsNumber: 1, sequence: 7, overNumber: 0, batterRuns: 0, extraRuns: 0, extraType: "NONE", totalRuns: 0, isWicket: true, wicketType: "bowled", batterName: "V. Kohli", bowlerName: "M. Starc" },
    );

    const app = createApp();
    const res = await request(app).get("/api/matches/demo/summary");
    expect(res.status).toBe(200);
    // Conceded = 4 (bat) + 1 (wide) + 2 (no-ball+1) + 1 (run_out ball) = 8 (excludes 2 byes + 1 leg-bye)
    // Wickets = 1 (bowled only; run_out excluded)
    expect(res.body.summary.topBowler).toEqual({
      name: "M. Starc",
      wickets: 1,
      runsConceded: 8,
    });
  });

  it("isolates demo reset when legalBalls=0 so previous-cycle highlights do not leak", async () => {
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
      isCompleted: false,
    });

    ballsList.push({
      matchId: "demo",
      inningsNumber: 1,
      sequence: 100,
      overNumber: 19,
      batterRuns: 6,
      extraRuns: 0,
      extraType: "NONE",
      totalRuns: 6,
      isWicket: false,
      wicketType: null,
      batterName: "H. Pandya",
      bowlerName: "M. Starc",
    });

    const app = createApp();
    const res = await request(app).get("/api/matches/demo/summary");
    expect(res.status).toBe(200);
    expect(res.body.summary.status).toBe("INSUFFICIENT_DATA");
    expect(res.body.summary.score).toEqual({
      runs: 0,
      wickets: 0,
      overs: "0.0",
      runRate: 0,
    });
    expect(res.body.summary.highlights).toEqual([]);
  });
});
