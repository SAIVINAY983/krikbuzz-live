import type { InningsSummaryDto } from "@krikbuzz/shared";
import { z } from "zod";
import { env } from "../config/env.js";
import { AppError } from "../errors/app-error.js";
import { prisma } from "../lib/prisma.js";

export interface InningsSummaryFacts {
  matchId: string;
  inningsNumber: number;
  isCompleted: boolean;
  battingTeam: string;
  bowlingTeam: string;
  runs: number;
  wickets: number;
  overs: string;
  runRate: number;
  fours: number;
  sixes: number;
  extras: number;
  totalDeliveries: number;
  topBatter: { name: string; runs: number; ballsFaced: number } | null;
  topBowler: { name: string; wickets: number; runsConceded: number } | null;
}

export interface InningsSummaryProvider {
  summarize(
    facts: InningsSummaryFacts,
  ): Promise<{ headline: string; highlights: [string, string, string] }>;
}

const geminiSummarySchema = z.object({
  headline: z.string().trim().min(1),
  highlights: z.array(z.string().trim().min(1)).length(3),
});

export class GeminiInningsSummaryProvider implements InningsSummaryProvider {
  public async summarize(
    facts: InningsSummaryFacts,
  ): Promise<{ headline: string; highlights: [string, string, string] }> {
    const apiKey = env.GEMINI_API_KEY;
    if (!apiKey) {
      throw new Error("GEMINI_API_KEY not configured");
    }

    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      env.GEMINI_MODEL,
    )}:generateContent?key=${encodeURIComponent(apiKey)}`;

    const prompt = [
      "You are a cricket match analyst.",
      "Generate a concise innings summary headline and EXACTLY 3 highlights using ONLY the provided JSON facts.",
      "Never invent any player names, scores, wickets, overs, or statistics not in the JSON.",
      'Respond ONLY with JSON: {"headline": string, "highlights": [string, string, string]}.',
      `Facts: ${JSON.stringify(facts)}`,
    ].join("\n");

    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: 0.2,
          responseMimeType: "application/json",
          maxOutputTokens: 250,
        },
      }),
      signal: AbortSignal.timeout(env.ASK_MATCH_TIMEOUT_MS),
    });

    if (!response.ok) {
      throw new Error(`Gemini summary returned status ${response.status}`);
    }

    const rawJson = (await response.json()) as {
      candidates?: Array<{
        content?: { parts?: Array<{ text?: string }> };
      }>;
    };
    const rawText = rawJson.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!rawText) {
      throw new Error("Empty summary response");
    }

    const parsed = geminiSummarySchema.parse(JSON.parse(rawText));
    return {
      headline: parsed.headline,
      highlights: [parsed.highlights[0]!, parsed.highlights[1]!, parsed.highlights[2]!],
    };
  }
}

export function buildDeterministicInningsSummary(
  facts: InningsSummaryFacts,
): { headline: string; highlights: [string, string, string] } {
  const statusLabel = facts.isCompleted ? "completed" : "in progress";
  const headline = `${facts.battingTeam} ${facts.runs}/${facts.wickets} (${facts.overs} ov, RR ${facts.runRate.toFixed(2)}) — ${statusLabel}`;

  const h1 = facts.isCompleted
    ? `${facts.battingTeam} finished on ${facts.runs}/${facts.wickets} in ${facts.overs} overs at a run rate of ${facts.runRate.toFixed(2)}.`
    : `${facts.battingTeam} are ${facts.runs}/${facts.wickets} after ${facts.overs} overs (run rate ${facts.runRate.toFixed(2)}).`;

  const h2 = `Boundary tally: ${facts.fours} four(s) and ${facts.sixes} six(es), with ${facts.extras} extra run(s) conceded by ${facts.bowlingTeam}.`;

  let h3 = `Total deliveries bowled so far: ${facts.totalDeliveries}.`;
  if (facts.topBatter && facts.topBowler) {
    h3 = `Top batter: ${facts.topBatter.name} (${facts.topBatter.runs} off ${facts.topBatter.ballsFaced} balls); top bowler: ${facts.topBowler.name} (${facts.topBowler.wickets}/${facts.topBowler.runsConceded}).`;
  } else if (facts.topBatter) {
    h3 = `Leading scorer: ${facts.topBatter.name} with ${facts.topBatter.runs} run(s) off ${facts.topBatter.ballsFaced} ball(s).`;
  }

  return { headline, highlights: [h1, h2, h3] };
}

let activeSummaryProvider: InningsSummaryProvider = new GeminiInningsSummaryProvider();

export function setInningsSummaryProvider(provider: InningsSummaryProvider): void {
  activeSummaryProvider = provider;
}

export function resetInningsSummaryProvider(): void {
  activeSummaryProvider = new GeminiInningsSummaryProvider();
}

export async function getInningsSummary(
  matchId: string,
  requestedInnings?: number,
): Promise<InningsSummaryDto> {
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    include: { innings: true },
  });

  if (!match) {
    throw new AppError(`Match '${matchId}' not found`, 404, "MATCH_NOT_FOUND");
  }

  const targetInningsNumber =
    requestedInnings ??
    match.innings
      .filter((i) => i.isCompleted)
      .sort((a, b) => b.inningsNumber - a.inningsNumber)[0]?.inningsNumber ??
    match.currentInnings;

  const innings = match.innings.find((i) => i.inningsNumber === targetInningsNumber);

  if (!innings) {
    return {
      matchId,
      inningsNumber: targetInningsNumber,
      status: "INSUFFICIENT_DATA",
      source: "FALLBACK",
      battingTeam: match.teamAShort,
      bowlingTeam: match.teamBShort,
      score: { runs: 0, wickets: 0, overs: "0.0", runRate: 0 },
      headline: "Insufficient match data to summarize this innings yet.",
      highlights: [],
      topBatter: null,
      topBowler: null,
    };
  }

  const allBalls = await prisma.ballDelivery.findMany({
    where: { matchId, inningsNumber: targetInningsNumber },
    orderBy: { sequence: "asc" },
  });

  // For the always-live demo match that cycles across multiple innings resets,
  // slice from the start of the latest innings cycle (where overNumber resets to 0).
  let cycleStartIndex = 0;
  for (let i = allBalls.length - 1; i > 0; i--) {
    if (allBalls[i]!.overNumber < allBalls[i - 1]!.overNumber) {
      cycleStartIndex = i;
      break;
    }
  }
  const balls = allBalls.slice(cycleStartIndex);

  if (balls.length === 0) {
    return {
      matchId,
      inningsNumber: innings.inningsNumber,
      status: "INSUFFICIENT_DATA",
      source: "FALLBACK",
      battingTeam: innings.battingTeam,
      bowlingTeam: innings.bowlingTeam,
      score: {
        runs: innings.runs,
        wickets: innings.wickets,
        overs: innings.overs,
        runRate: innings.runRate,
      },
      headline: "Insufficient match data to summarize this innings yet.",
      highlights: [],
      topBatter: null,
      topBowler: null,
    };
  }

  const batterMap = new Map<string, { name: string; runs: number; ballsFaced: number }>();
  const bowlerMap = new Map<string, { name: string; wickets: number; runsConceded: number }>();
  let fours = 0;
  let sixes = 0;
  let extras = 0;

  for (const b of balls) {
    if (b.batterRuns === 4) fours += 1;
    if (b.batterRuns === 6) sixes += 1;
    extras += b.extraRuns;

    const bat = batterMap.get(b.batterName) ?? {
      name: b.batterName,
      runs: 0,
      ballsFaced: 0,
    };
    bat.runs += b.batterRuns;
    if (b.extraType !== "WIDE") bat.ballsFaced += 1;
    batterMap.set(b.batterName, bat);

    const bowl = bowlerMap.get(b.bowlerName) ?? {
      name: b.bowlerName,
      wickets: 0,
      runsConceded: 0,
    };
    bowl.runsConceded += b.totalRuns;
    if (b.isWicket) bowl.wickets += 1;
    bowlerMap.set(b.bowlerName, bowl);
  }

  const topBatter =
    Array.from(batterMap.values()).sort(
      (a, b) => b.runs - a.runs || a.ballsFaced - b.ballsFaced,
    )[0] ?? null;

  const topBowler =
    Array.from(bowlerMap.values())
      .filter((b) => b.wickets > 0)
      .sort((a, b) => b.wickets - a.wickets || a.runsConceded - b.runsConceded)[0] ??
    null;

  const facts: InningsSummaryFacts = {
    matchId,
    inningsNumber: innings.inningsNumber,
    isCompleted: innings.isCompleted,
    battingTeam: innings.battingTeam,
    bowlingTeam: innings.bowlingTeam,
    runs: innings.runs,
    wickets: innings.wickets,
    overs: innings.overs,
    runRate: innings.runRate,
    fours,
    sixes,
    extras,
    totalDeliveries: balls.length,
    topBatter,
    topBowler,
  };

  let source: "AI" | "FALLBACK" = "FALLBACK";
  let summary = buildDeterministicInningsSummary(facts);

  if (innings.isCompleted) {
    try {
      summary = await activeSummaryProvider.summarize(facts);
      source = "AI";
    } catch {
      source = "FALLBACK";
      summary = buildDeterministicInningsSummary(facts);
    }
  }

  return {
    matchId,
    inningsNumber: innings.inningsNumber,
    status: innings.isCompleted ? "COMPLETED" : "IN_PROGRESS",
    source,
    battingTeam: innings.battingTeam,
    bowlingTeam: innings.bowlingTeam,
    score: {
      runs: innings.runs,
      wickets: innings.wickets,
      overs: innings.overs,
      runRate: innings.runRate,
    },
    headline: summary.headline,
    highlights: summary.highlights,
    topBatter,
    topBowler,
  };
}
