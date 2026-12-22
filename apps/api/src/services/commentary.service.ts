import type { BallDeliveryDto, InningsDto } from "@krikbuzz/shared";
import { env } from "../config/env.js";
import { prisma } from "../lib/prisma.js";
import {
  GeminiHttpError,
  geminiCoordinator,
  parseRetryAfterMs,
} from "../utils/gemini-coordinator.js";
import { matchWsHub } from "../ws/match-ws-hub.js";

export interface CommentaryContextInput {
  ball: BallDeliveryDto;
  innings: InningsDto;
}

export interface CommentaryProvider {
  generate(input: CommentaryContextInput): Promise<string>;
}

export interface CommentaryQueueConfig {
  minIntervalMs: number;
  maxRetries: number;
  retryBaseMs: number;
  timeoutMs: number;
}

export class GeminiCommentaryProvider implements CommentaryProvider {
  public async generate(input: CommentaryContextInput): Promise<string> {
    const apiKey = env.GEMINI_API_KEY;
    if (!apiKey) {
      throw new Error("AI commentary unavailable: GEMINI_API_KEY is not configured");
    }

    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      env.GEMINI_MODEL,
    )}:generateContent?key=${encodeURIComponent(apiKey)}`;

    const { ball, innings } = input;
    const deliveryFacts = {
      inningsNumber: ball.inningsNumber,
      battingTeam: innings.battingTeam,
      bowlingTeam: innings.bowlingTeam,
      inningsScore: `${innings.runs}/${innings.wickets}`,
      overAndBall: `${ball.overNumber}.${ball.ballNumber}`,
      batterName: ball.batterName,
      bowlerName: ball.bowlerName,
      batterRuns: ball.batterRuns,
      extraRuns: ball.extraRuns,
      extraType: ball.extraType,
      totalRunsOnBall: ball.totalRuns,
      isWicket: ball.isWicket,
      wicketType: ball.wicketType,
      dismissedPlayer: ball.dismissedPlayer,
    };

    const prompt = [
      "You are a live cricket TV commentator.",
      "Write ONE concise, natural, energetic cricket commentary sentence (max 30 words) for this single ball.",
      "Use ONLY the provided JSON facts. Never invent any player names, scores, wickets, or match context not in the JSON.",
      `Facts: ${JSON.stringify(deliveryFacts)}`,
    ].join("\n");

    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: 0.4,
          maxOutputTokens: 100,
        },
      }),
      signal: AbortSignal.timeout(queueConfig.timeoutMs),
    });

    if (!response.ok) {
      const retryAfterMs = parseRetryAfterMs(response.headers.get("retry-after"));
      throw new GeminiHttpError(
        `Gemini commentary provider returned status ${response.status}`,
        response.status,
        retryAfterMs,
      );
    }

    const rawJson = (await response.json()) as {
      candidates?: Array<{
        content?: { parts?: Array<{ text?: string }> };
      }>;
    };

    const text = rawJson.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
    if (!text) {
      throw new Error("Gemini commentary provider returned an empty response");
    }

    return text;
  }
}

export function buildDeterministicFallbackCommentary(
  ball: BallDeliveryDto,
  innings: InningsDto,
): string {
  const prefix = `Over ${ball.overNumber}.${ball.ballNumber}`;
  const score = `${innings.battingTeam} ${innings.runs}/${innings.wickets}`;

  if (ball.isWicket) {
    const dismissal = ball.wicketType ? ` (${ball.wicketType})` : "";
    const outPlayer = ball.dismissedPlayer ?? ball.batterName;
    return `${prefix}: WICKET! ${ball.bowlerName} removes ${outPlayer}${dismissal}. (${score})`;
  }

  if (ball.extraType === "WIDE" || ball.extraType === "NO_BALL") {
    const extraLabel = ball.extraType === "WIDE" ? "wide" : "no-ball";
    return `${prefix}: ${ball.bowlerName} to ${ball.batterName}, ${extraLabel} — ${ball.totalRuns} run(s) added. (${score})`;
  }

  if (ball.batterRuns === 4 || ball.batterRuns === 6) {
    const boundary = ball.batterRuns === 6 ? "SIX" : "FOUR";
    return `${prefix}: ${ball.bowlerName} to ${ball.batterName}, ${boundary}! (${score})`;
  }

  const runWord = ball.totalRuns === 1 ? "1 run" : `${ball.totalRuns} runs`;
  return `${prefix}: ${ball.bowlerName} to ${ball.batterName}, ${runWord}. (${score})`;
}

function isRetryableError(err: unknown): { retryable: boolean; retryAfterMs?: number } {
  if (err instanceof GeminiHttpError) {
    if (err.status === 429 || err.status === 503) {
      return { retryable: true, retryAfterMs: err.retryAfterMs };
    }
    return { retryable: false };
  }
  if (err instanceof Error) {
    if (err.name === "TimeoutError" || err.name === "AbortError") {
      return { retryable: true };
    }
  }
  return { retryable: false };
}

let activeCommentaryProvider: CommentaryProvider = new GeminiCommentaryProvider();
let queueConfig: CommentaryQueueConfig = {
  minIntervalMs: env.COMMENTARY_MIN_INTERVAL_MS,
  maxRetries: env.COMMENTARY_MAX_RETRIES,
  retryBaseMs: env.COMMENTARY_RETRY_BASE_MS,
  timeoutMs: env.COMMENTARY_TIMEOUT_MS,
};

interface QueuedCommentaryJob {
  ball: BallDeliveryDto;
  innings: InningsDto;
}

const pendingQueue: QueuedCommentaryJob[] = [];
let inFlightBallId: string | null = null;
let isDraining = false;
const drainWaiters: Array<() => void> = [];

export function setCommentaryProvider(provider: CommentaryProvider): void {
  activeCommentaryProvider = provider;
}

export function resetCommentaryProvider(): void {
  activeCommentaryProvider = new GeminiCommentaryProvider();
}

export function setCommentaryQueueConfig(overrides: Partial<CommentaryQueueConfig>): void {
  queueConfig = { ...queueConfig, ...overrides };
}

export function resetCommentaryQueueConfig(): void {
  queueConfig = {
    minIntervalMs: env.COMMENTARY_MIN_INTERVAL_MS,
    maxRetries: env.COMMENTARY_MAX_RETRIES,
    retryBaseMs: env.COMMENTARY_RETRY_BASE_MS,
    timeoutMs: env.COMMENTARY_TIMEOUT_MS,
  };
}

export function clearCommentaryQueue(): void {
  pendingQueue.length = 0;
}

export function getCommentaryQueueSnapshot(): {
  queuedSeqs: number[];
  inFlightBallId: string | null;
} {
  return {
    queuedSeqs: pendingQueue.map((j) => j.ball.sequence),
    inFlightBallId,
  };
}

export async function waitForCommentaryQueueIdle(): Promise<void> {
  if (!isDraining && pendingQueue.length === 0) {
    return;
  }
  await new Promise<void>((resolve) => {
    drainWaiters.push(resolve);
  });
}

async function processCommentaryJob(
  ball: BallDeliveryDto,
  innings: InningsDto,
): Promise<void> {
  const existing = await prisma.ballDelivery.findUnique({
    where: { id: ball.id },
    select: { commentaryStatus: true },
  });

  if (!existing || existing.commentaryStatus === "COMPLETED") {
    return;
  }

  let attempts = 0;
  let lastErrorMessage = "AI commentary unavailable";

  for (let attempt = 0; attempt <= queueConfig.maxRetries; attempt++) {
    attempts = attempt + 1;
    try {
      await geminiCoordinator.waitForBackgroundSlot(queueConfig.minIntervalMs);

      const generatedText = await activeCommentaryProvider.generate({ ball, innings });

      const updated = await prisma.ballDelivery.updateMany({
        where: {
          id: ball.id,
          commentaryStatus: { not: "COMPLETED" },
        },
        data: {
          aiCommentary: generatedText,
          commentaryStatus: "COMPLETED",
          commentarySource: "AI",
          commentaryAttempts: attempts,
          commentaryError: null,
          commentaryUpdatedAt: new Date(),
        },
      });

      if (updated.count > 0) {
        matchWsHub.broadcastCommentary(ball.matchId, {
          ballId: ball.id,
          seq: ball.sequence,
          overNumber: ball.overNumber,
          ballNumber: ball.ballNumber,
          commentary: generatedText,
          status: "COMPLETED",
          source: "AI",
          error: null,
        });
      }
      return;
    } catch (err) {
      lastErrorMessage =
        err instanceof Error ? err.message : "AI commentary generation failed";

      const { retryable, retryAfterMs } = isRetryableError(err);
      if (!retryable || attempt >= queueConfig.maxRetries) {
        break;
      }

      const backoffMs =
        retryAfterMs ?? queueConfig.retryBaseMs * Math.pow(2, attempt);
      await new Promise<void>((resolve) => setTimeout(resolve, backoffMs));
    }
  }

  // Deterministic fallback using actual stored ball & innings data.
  const fallbackText = buildDeterministicFallbackCommentary(ball, innings);

  const updatedFallback = await prisma.ballDelivery
    .updateMany({
      where: {
        id: ball.id,
        commentaryStatus: { not: "COMPLETED" },
      },
      data: {
        aiCommentary: fallbackText,
        commentaryStatus: "COMPLETED",
        commentarySource: "FALLBACK",
        commentaryAttempts: attempts,
        commentaryError: lastErrorMessage,
        commentaryUpdatedAt: new Date(),
      },
    })
    .catch(() => ({ count: 0 }));

  if (updatedFallback.count > 0) {
    matchWsHub.broadcastCommentary(ball.matchId, {
      ballId: ball.id,
      seq: ball.sequence,
      overNumber: ball.overNumber,
      ballNumber: ball.ballNumber,
      commentary: fallbackText,
      status: "COMPLETED",
      source: "FALLBACK",
      error: lastErrorMessage,
    });
  }
}

async function drainCommentaryQueue(): Promise<void> {
  if (isDraining) return;
  isDraining = true;

  try {
    while (pendingQueue.length > 0) {
      const nextJob = pendingQueue.shift();
      if (!nextJob) break;
      inFlightBallId = nextJob.ball.id;
      try {
        await processCommentaryJob(nextJob.ball, nextJob.innings);
      } finally {
        inFlightBallId = null;
      }
    }
  } finally {
    isDraining = false;
    const waiters = drainWaiters.splice(0);
    for (const wake of waiters) {
      wake();
    }
  }
}

export function enqueueCommentaryJob(
  ball: BallDeliveryDto,
  innings: InningsDto,
): void {
  if (
    inFlightBallId === ball.id ||
    pendingQueue.some((j) => j.ball.id === ball.id)
  ) {
    return;
  }

  pendingQueue.push({ ball, innings });
  pendingQueue.sort((a, b) => a.ball.sequence - b.ball.sequence);
  void drainCommentaryQueue();
}

export async function generateAndPersistCommentary(
  ball: BallDeliveryDto,
  innings: InningsDto,
): Promise<void> {
  enqueueCommentaryJob(ball, innings);
  await waitForCommentaryQueueIdle();
}

export function triggerAsyncBallCommentary(
  ball: BallDeliveryDto,
  innings: InningsDto,
): void {
  enqueueCommentaryJob(ball, innings);
}

export async function recoverPendingCommentaryJobs(): Promise<number> {
  const pendingBalls = await prisma.ballDelivery.findMany({
    where: { commentaryStatus: "PENDING" },
    orderBy: { sequence: "asc" },
    take: 50,
  });

  if (pendingBalls.length === 0) {
    return 0;
  }

  let recovered = 0;
  for (const ball of pendingBalls) {
    const innings = await prisma.innings.findUnique({
      where: {
        matchId_inningsNumber: {
          matchId: ball.matchId,
          inningsNumber: ball.inningsNumber,
        },
      },
    });
    if (!innings) continue;

    enqueueCommentaryJob(
      {
        id: ball.id,
        matchId: ball.matchId,
        inningsNumber: ball.inningsNumber,
        sequence: ball.sequence,
        overNumber: ball.overNumber,
        ballNumber: ball.ballNumber,
        batterRuns: ball.batterRuns,
        extraRuns: ball.extraRuns,
        extraType: ball.extraType,
        isWicket: ball.isWicket,
        wicketType: ball.wicketType,
        dismissedPlayer: ball.dismissedPlayer,
        totalRuns: ball.totalRuns,
        isLegalDelivery: ball.isLegalDelivery,
        batterName: ball.batterName,
        bowlerName: ball.bowlerName,
        commentary: ball.commentary,
        aiCommentary: ball.aiCommentary,
        commentaryStatus: ball.commentaryStatus,
        commentarySource: ball.commentarySource,
        commentaryError: ball.commentaryError,
        createdAt: ball.createdAt.toISOString(),
      },
      {
        id: innings.id,
        matchId: innings.matchId,
        inningsNumber: innings.inningsNumber,
        battingTeam: innings.battingTeam,
        bowlingTeam: innings.bowlingTeam,
        runs: innings.runs,
        wickets: innings.wickets,
        legalBalls: innings.legalBalls,
        overs: innings.overs,
        runRate: innings.runRate,
        targetRuns: innings.targetRuns,
        isCompleted: innings.isCompleted,
      },
    );
    recovered += 1;
  }

  return recovered;
}
