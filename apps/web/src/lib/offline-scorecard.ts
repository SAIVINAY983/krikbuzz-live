import type {
  BallDeliveryDto,
  CommentarySource,
  InningsSummaryDto,
  MatchSummaryDto,
} from "@krikbuzz/shared";

const STORAGE_PREFIX = "krikbuzz_offline_scorecard_v1:";

export interface CachedAiCommentary {
  ballId: string;
  sequence: number;
  overNumber: number;
  ballNumber: number;
  batterName: string;
  bowlerName: string;
  commentary: string;
  source: CommentarySource | null;
  updatedAt: number;
}

export interface CachedScorecardSnapshot {
  match: MatchSummaryDto;
  recentBalls: BallDeliveryDto[];
  lastSequence: number;
  updatedAt: number;
  latestAiCommentary?: CachedAiCommentary | null;
  inningsSummary?: InningsSummaryDto | null;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function getDefaultStorage(): StorageLike | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

function getMaxSequence(balls: readonly BallDeliveryDto[]): number {
  let maxSeq = 0;
  for (const ball of balls) {
    if (ball.sequence > maxSeq) maxSeq = ball.sequence;
  }
  return maxSeq;
}

export function extractLatestCompletedCommentary(
  balls: readonly BallDeliveryDto[],
  updatedAt = Date.now(),
): CachedAiCommentary | null {
  for (let i = balls.length - 1; i >= 0; i--) {
    const b = balls[i];
    if (b && b.commentaryStatus === "COMPLETED" && b.aiCommentary) {
      return {
        ballId: b.id,
        sequence: b.sequence,
        overNumber: b.overNumber,
        ballNumber: b.ballNumber,
        batterName: b.batterName,
        bowlerName: b.bowlerName,
        commentary: b.aiCommentary,
        source: b.commentarySource ?? "AI",
        updatedAt,
      };
    }
  }
  return null;
}

/**
 * Persists only public match summary, recent deliveries, and previously generated
 * AI commentary/summary for offline viewing. Never stores auth tokens or private user data.
 * Prevents stale snapshots from overwriting newer sequence numbers or timestamps.
 */
export function saveOfflineScorecard(
  match: MatchSummaryDto,
  recentBalls: readonly BallDeliveryDto[],
  updatedAt = Date.now(),
  storage: StorageLike | null = getDefaultStorage(),
  extra?: { inningsSummary?: InningsSummaryDto | null },
): boolean {
  if (!storage) return false;

  const key = `${STORAGE_PREFIX}${match.id}`;
  const incomingMaxSeq = getMaxSequence(recentBalls);
  const existing = loadOfflineScorecard(match.id, storage);

  if (existing) {
    if (updatedAt < existing.updatedAt) {
      return false;
    }
    if (
      incomingMaxSeq > 0 &&
      existing.lastSequence > incomingMaxSeq &&
      updatedAt <= existing.updatedAt
    ) {
      return false;
    }
  }

  const incomingComm = extractLatestCompletedCommentary(recentBalls, updatedAt);
  const existingComm = existing?.latestAiCommentary ?? null;
  const latestAiCommentary =
    incomingComm && (!existingComm || incomingComm.sequence >= existingComm.sequence)
      ? incomingComm
      : existingComm;

  const incomingSummary = extra?.inningsSummary ?? null;
  const existingSummary = existing?.inningsSummary ?? null;
  const inningsSummary =
    incomingSummary && incomingSummary.status !== "INSUFFICIENT_DATA"
      ? incomingSummary
      : existingSummary ?? incomingSummary;

  const snapshot: CachedScorecardSnapshot = {
    match,
    recentBalls: recentBalls.slice(-18),
    lastSequence: Math.max(incomingMaxSeq, existing?.lastSequence ?? 0),
    updatedAt,
    latestAiCommentary,
    inningsSummary,
  };

  try {
    storage.setItem(key, JSON.stringify(snapshot));
    return true;
  } catch {
    return false;
  }
}

export function loadOfflineScorecard(
  matchId: string,
  storage: StorageLike | null = getDefaultStorage(),
): CachedScorecardSnapshot | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(`${STORAGE_PREFIX}${matchId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedScorecardSnapshot;
    if (!parsed || !parsed.match || !Array.isArray(parsed.recentBalls)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}
