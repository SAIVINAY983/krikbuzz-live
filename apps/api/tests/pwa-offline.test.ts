import fs from "node:fs";
import path from "node:path";
import type {
  BallDeliveryDto,
  InningsSummaryDto,
  MatchSummaryDto,
} from "@krikbuzz/shared";
import { describe, expect, it } from "vitest";
import {
  loadOfflineScorecard,
  saveOfflineScorecard,
  type StorageLike,
} from "../../web/src/lib/offline-scorecard.js";
import { isServiceWorkerSupported } from "../../web/src/lib/pwa.js";

function createMemoryStorage(): StorageLike & { store: Map<string, string> } {
  const store = new Map<string, string>();
  return {
    store,
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => {
      store.set(k, v);
    },
    removeItem: (k) => {
      store.delete(k);
    },
  };
}

function makeMatch(runs: number): MatchSummaryDto {
  return {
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
    startsAt: "2026-12-24T00:00:00.000Z",
    innings: [
      {
        id: "inn_1",
        matchId: "demo",
        inningsNumber: 1,
        battingTeam: "IND",
        bowlingTeam: "AUS",
        runs,
        wickets: 1,
        legalBalls: 10,
        overs: "1.4",
        runRate: 15,
        targetRuns: null,
        isCompleted: false,
      },
    ],
  };
}

function makeBall(sequence: number): BallDeliveryDto {
  return {
    id: `b_${sequence}`,
    matchId: "demo",
    inningsNumber: 1,
    sequence,
    overNumber: 0,
    ballNumber: sequence,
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
    commentary: "Four",
    aiCommentary: null,
    commentaryStatus: "PENDING",
    commentarySource: null,
    commentaryError: null,
    createdAt: new Date().toISOString(),
  };
}

describe("Offline PWA Scorecard & Assets", () => {
  it("provides a valid web app manifest and static-only service worker", () => {
    const webDir = path.resolve(process.cwd(), "../web/public");
    const manifestRaw = fs.readFileSync(path.join(webDir, "manifest.webmanifest"), "utf8");
    const manifest = JSON.parse(manifestRaw) as {
      name: string;
      short_name: string;
      display: string;
      theme_color: string;
      icons: Array<{ src: string; sizes: string; type: string }>;
    };

    expect(manifest.name).toBe("Krikbuzz Live");
    expect(manifest.short_name).toBe("Krikbuzz");
    expect(manifest.display).toBe("standalone");
    expect(manifest.theme_color).toBe("#10b981");
    expect(manifest.icons.some((i) => i.sizes === "192x192")).toBe(true);
    expect(manifest.icons.some((i) => i.sizes === "512x512")).toBe(true);

    const sw = fs.readFileSync(path.join(webDir, "sw.js"), "utf8");
    expect(sw).toContain('CACHE_VERSION = "krikbuzz-static-v2"');
    expect(sw).toContain('url.pathname.startsWith("/api/")');
    expect(sw).toContain('url.pathname.startsWith("/ws")');
    expect(sw).toContain('request.method !== "GET"');
    expect(sw).toContain("caches.delete");
    expect(sw).toContain('addEventListener("push"');
    expect(sw).toContain('addEventListener("notificationclick"');
    expect(isServiceWorkerSupported()).toBe(false); // Node test env
  });

  it("persists latest scorecard offline without storing auth secrets and prevents stale overwrites", () => {
    const storage = createMemoryStorage();

    // Save newer snapshot at t=2000, seq=12
    expect(saveOfflineScorecard(makeMatch(48), [makeBall(12)], 2000, storage)).toBe(true);

    // Attempt stale overwrite at t=1000, seq=5 -> rejected
    expect(saveOfflineScorecard(makeMatch(20), [makeBall(5)], 1000, storage)).toBe(false);

    const loaded = loadOfflineScorecard("demo", storage);
    expect(loaded).not.toBeNull();
    expect(loaded?.match.innings[0]?.runs).toBe(48);
    expect(loaded?.lastSequence).toBe(12);
    expect(loaded?.updatedAt).toBe(2000);

    const rawJson = storage.store.get("krikbuzz_offline_scorecard_v1:demo") ?? "";
    expect(rawJson).not.toContain("token");
    expect(rawJson).not.toContain("password");
  });

  it("caches latest AI commentary and innings summary with 3 highlights, preserves them across PENDING balls, and refreshes online", () => {
    const storage = createMemoryStorage();
    const completedBall: BallDeliveryDto = {
      ...makeBall(10),
      commentaryStatus: "COMPLETED",
      commentarySource: "AI",
      aiCommentary: "Sharma cracks a crisp four through the covers!",
    };
    const pendingNextBall: BallDeliveryDto = {
      ...makeBall(11),
      commentaryStatus: "PENDING",
      commentarySource: null,
      aiCommentary: null,
    };
    const aiSummary: InningsSummaryDto = {
      matchId: "demo",
      inningsNumber: 1,
      status: "COMPLETED",
      source: "AI",
      battingTeam: "IND",
      bowlingTeam: "AUS",
      score: { runs: 160, wickets: 4, overs: "20.0", runRate: 8 },
      headline: "IND post 160/4 in 20 overs",
      highlights: [
        "IND finished on 160/4 at 8.00 RPO.",
        "14 fours and 6 sixes hit.",
        "Top batter: R. Sharma (68 off 42).",
      ],
      topBatter: { name: "R. Sharma", runs: 68, ballsFaced: 42 },
      topBowler: { name: "M. Starc", wickets: 2, runsConceded: 31 },
    };

    // 1. Save completed AI commentary + AI innings summary
    expect(
      saveOfflineScorecard(makeMatch(160), [completedBall], 5000, storage, {
        inningsSummary: aiSummary,
      }),
    ).toBe(true);

    // 2. Subsequent PENDING ball and INSUFFICIENT_DATA summary do not erase cached AI commentary or summary
    expect(
      saveOfflineScorecard(makeMatch(164), [completedBall, pendingNextBall], 6000, storage, {
        inningsSummary: { ...aiSummary, status: "INSUFFICIENT_DATA", highlights: [] },
      }),
    ).toBe(true);

    let loaded = loadOfflineScorecard("demo", storage);
    expect(loaded?.latestAiCommentary?.commentary).toBe(
      "Sharma cracks a crisp four through the covers!",
    );
    expect(loaded?.latestAiCommentary?.sequence).toBe(10);
    expect(loaded?.inningsSummary?.highlights).toHaveLength(3);
    expect(loaded?.inningsSummary?.source).toBe("AI");

    // 3. Online refresh with newer completed AI commentary updates cache
    const refreshedBall: BallDeliveryDto = {
      ...pendingNextBall,
      commentaryStatus: "COMPLETED",
      commentarySource: "AI",
      aiCommentary: "Follows up with a lofted boundary over mid-off!",
    };
    expect(
      saveOfflineScorecard(makeMatch(168), [refreshedBall], 7000, storage, {
        inningsSummary: aiSummary,
      }),
    ).toBe(true);

    loaded = loadOfflineScorecard("demo", storage);
    expect(loaded?.latestAiCommentary?.sequence).toBe(11);
    expect(loaded?.latestAiCommentary?.commentary).toBe(
      "Follows up with a lofted boundary over mid-off!",
    );
  });
});
