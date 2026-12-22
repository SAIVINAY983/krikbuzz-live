import type { AskMatchResponse } from "@krikbuzz/shared";
import type { BallDelivery, Innings, Match } from "@prisma/client";
import { env } from "../config/env.js";
import { AppError } from "../errors/app-error.js";
import { prisma } from "../lib/prisma.js";
import { geminiCoordinator } from "../utils/gemini-coordinator.js";
import { SlidingWindowRateLimiter } from "../utils/rate-limiter.js";

export interface BatterStats {
  batterName: string;
  runs: number;
  ballsFaced: number;
  fours: number;
  sixes: number;
}

export interface MatchAskContext {
  matchId: string;
  title: string;
  venue: string;
  format: string;
  status: string;
  currentInningsNumber: number;
  activeInnings: {
    inningsNumber: number;
    battingTeam: string;
    bowlingTeam: string;
    runs: number;
    wickets: number;
    overs: string;
    runRate: number;
    targetRuns: number | null;
  } | null;
  latestDelivery: {
    overAndBall: string;
    batterName: string;
    bowlerName: string;
    totalRuns: number;
    isWicket: boolean;
    commentary: string;
  } | null;
  totalFours: number;
  totalSixes: number;
  topScorers: BatterStats[];
  batterScorecard: BatterStats[];
  lastOverSummary: {
    overNumber: number;
    runs: number;
    wickets: number;
    deliveries: string[];
  } | null;
}

export interface AskMatchProvider {
  answerQuestion(context: MatchAskContext, question: string): Promise<string>;
}

export class GeminiAskMatchProvider implements AskMatchProvider {
  public async answerQuestion(
    context: MatchAskContext,
    question: string,
  ): Promise<string> {
    const apiKey = env.GEMINI_API_KEY;
    if (!apiKey) {
      throw new AppError(
        "Ask the Match AI service is not configured (GEMINI_API_KEY is missing)",
        503,
        "ASK_MATCH_UNAVAILABLE",
      );
    }

    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      env.GEMINI_MODEL,
    )}:generateContent?key=${encodeURIComponent(apiKey)}`;

    const prompt = [
      "You are 'Ask the Match', a factual cricket match assistant for Krikbuzz Live.",
      "Answer the user's question concisely using ONLY the provided MATCH_CONTEXT JSON.",
      "Rules:",
      "1. Never invent or guess any player names, statistics, scores, or facts not present in MATCH_CONTEXT.",
      '2. If the question asks about cricket/match details not available in MATCH_CONTEXT, reply exactly: "I don\'t have enough match data to answer that question."',
      '3. If the question is unrelated to this cricket match, reply politely: "Ask the Match only answers questions about the current match."',
      `MATCH_CONTEXT: ${JSON.stringify(context)}`,
      `USER_QUESTION: ${JSON.stringify(question)}`,
    ].join("\n");

    let response: Response;
    try {
      response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0.1,
            maxOutputTokens: 200,
          },
        }),
        signal: AbortSignal.timeout(env.ASK_MATCH_TIMEOUT_MS),
      });
    } catch (err) {
      if (err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError")) {
        throw new AppError(
          "Ask the Match is temporarily unavailable due to AI timeout. Please try again shortly.",
          503,
          "ASK_MATCH_TEMPORARILY_UNAVAILABLE",
        );
      }
      throw new AppError(
        "Ask the Match AI provider request failed",
        502,
        "ASK_MATCH_PROVIDER_ERROR",
      );
    }

    if (response.status === 429 || response.status === 503) {
      throw new AppError(
        "Ask the Match is temporarily unavailable due to high AI demand. Please try again shortly.",
        503,
        "ASK_MATCH_TEMPORARILY_UNAVAILABLE",
      );
    }

    if (!response.ok) {
      throw new AppError(
        `Ask the Match AI provider returned status ${response.status}`,
        502,
        "ASK_MATCH_PROVIDER_ERROR",
      );
    }

    const rawJson = (await response.json().catch(() => null)) as {
      candidates?: Array<{
        content?: { parts?: Array<{ text?: string }> };
      }>;
    } | null;

    const answer = rawJson?.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
    if (!answer) {
      throw new AppError(
        "Ask the Match AI provider returned an empty response",
        502,
        "ASK_MATCH_PROVIDER_ERROR",
      );
    }

    return answer;
  }
}

let activeAskProvider: AskMatchProvider = new GeminiAskMatchProvider();
export const askMatchRateLimiter = new SlidingWindowRateLimiter(10, 60_000, "ask");

export function setAskMatchProvider(provider: AskMatchProvider): void {
  activeAskProvider = provider;
}

export function resetAskMatchProvider(): void {
  activeAskProvider = new GeminiAskMatchProvider();
}

export function buildMatchAskContext(
  match: Match & { innings: Innings[] },
  balls: BallDelivery[],
): MatchAskContext {
  const activeInn =
    match.innings.find((inn) => inn.inningsNumber === match.currentInnings) ?? null;

  const allCurrentInningsBalls = balls.filter(
    (b) => b.inningsNumber === match.currentInnings,
  );

  // Scope statistics to the latest innings cycle (matching innings-summary.service.ts)
  // so historical demo resets never contaminate current fours, sixes, or scorecards.
  let currentInningsBalls: BallDelivery[];
  if (
    activeInn &&
    activeInn.legalBalls === 0 &&
    allCurrentInningsBalls.length > 0 &&
    allCurrentInningsBalls[allCurrentInningsBalls.length - 1]!.overNumber > 0
  ) {
    currentInningsBalls = [];
  } else {
    let cycleStartIndex = 0;
    for (let i = allCurrentInningsBalls.length - 1; i > 0; i--) {
      if (allCurrentInningsBalls[i]!.overNumber < allCurrentInningsBalls[i - 1]!.overNumber) {
        cycleStartIndex = i;
        break;
      }
    }
    currentInningsBalls = allCurrentInningsBalls.slice(cycleStartIndex);
  }

  const batterMap = new Map<string, BatterStats>();
  let totalFours = 0;
  let totalSixes = 0;

  for (const ball of currentInningsBalls) {
    if (ball.batterRuns === 4) totalFours += 1;
    if (ball.batterRuns === 6) totalSixes += 1;

    const existing = batterMap.get(ball.batterName) ?? {
      batterName: ball.batterName,
      runs: 0,
      ballsFaced: 0,
      fours: 0,
      sixes: 0,
    };

    existing.runs += ball.batterRuns;
    if (ball.extraType !== "WIDE") {
      existing.ballsFaced += 1;
    }
    if (ball.batterRuns === 4) existing.fours += 1;
    if (ball.batterRuns === 6) existing.sixes += 1;
    batterMap.set(ball.batterName, existing);
  }

  const batterScorecard = Array.from(batterMap.values()).sort(
    (a, b) => b.runs - a.runs || a.ballsFaced - b.ballsFaced,
  );
  const topRuns = batterScorecard[0]?.runs ?? 0;
  const topScorers =
    batterScorecard.length > 0
      ? batterScorecard.filter((b) => b.runs === topRuns)
      : [];

  const latest = currentInningsBalls[currentInningsBalls.length - 1] ?? null;

  let lastOverSummary: MatchAskContext["lastOverSummary"] = null;
  if (latest) {
    const targetOver =
      activeInn && activeInn.legalBalls > 0 && activeInn.legalBalls % 6 === 0
        ? latest.overNumber
        : Math.max(0, latest.overNumber - (latest.overNumber > 0 ? 1 : 0));

    const overBalls = currentInningsBalls.filter((b) => b.overNumber === targetOver);
    if (overBalls.length > 0) {
      lastOverSummary = {
        overNumber: targetOver + 1,
        runs: overBalls.reduce((sum, b) => sum + b.totalRuns, 0),
        wickets: overBalls.filter((b) => b.isWicket).length,
        deliveries: overBalls.map(
          (b) => `${b.overNumber}.${b.ballNumber}: ${b.commentary}`,
        ),
      };
    }
  }

  return {
    matchId: match.id,
    title: match.title,
    venue: match.venue,
    format: match.format,
    status: match.status,
    currentInningsNumber: match.currentInnings,
    activeInnings: activeInn
      ? {
          inningsNumber: activeInn.inningsNumber,
          battingTeam: activeInn.battingTeam,
          bowlingTeam: activeInn.bowlingTeam,
          runs: activeInn.runs,
          wickets: activeInn.wickets,
          overs: activeInn.overs,
          runRate: activeInn.runRate,
          targetRuns: activeInn.targetRuns,
        }
      : null,
    latestDelivery: latest
      ? {
          overAndBall: `${latest.overNumber}.${latest.ballNumber}`,
          batterName: latest.batterName,
          bowlerName: latest.bowlerName,
          totalRuns: latest.totalRuns,
          isWicket: latest.isWicket,
          commentary: latest.aiCommentary ?? latest.commentary,
        }
      : null,
    totalFours,
    totalSixes,
    topScorers,
    batterScorecard,
    lastOverSummary,
  };
}

export async function askTheMatch(
  userId: string,
  matchId: string,
  question: string,
): Promise<AskMatchResponse> {
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    include: { innings: true },
  });

  if (!match) {
    throw new AppError(`Match '${matchId}' not found`, 404, "MATCH_NOT_FOUND");
  }

  const rateLimit = await askMatchRateLimiter.consume(userId);
  if (!rateLimit.allowed) {
    throw new AppError(
      `Ask the Match rate limit exceeded. Try again in ${rateLimit.retryAfterSeconds}s.`,
      429,
      "RATE_LIMIT_EXCEEDED",
      { retryAfterSeconds: rateLimit.retryAfterSeconds },
    );
  }

  const balls = await prisma.ballDelivery.findMany({
    where: { matchId },
    orderBy: { sequence: "asc" },
  });

  const context = buildMatchAskContext(match, balls);
  const answer = await geminiCoordinator.runInteractive(() =>
    activeAskProvider.answerQuestion(context, question),
  );

  return { answer };
}
