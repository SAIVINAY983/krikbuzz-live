import type {
  CreatePredictionInput,
  LeaderboardEntryDto,
  PredictionBucket,
  PredictionDto,
} from "@krikbuzz/shared";
import { Prisma, type Prediction } from "@prisma/client";
import { AppError } from "../errors/app-error.js";
import { prisma } from "../lib/prisma.js";
import { runSerializedForMatch } from "../utils/match-lock.js";

const BUCKET_ORDER: Record<PredictionBucket, number> = {
  "0-5": 0,
  "6-10": 1,
  "11+": 2,
};

export function mapRunsToBucket(totalRuns: number): PredictionBucket {
  if (totalRuns <= 5) return "0-5";
  if (totalRuns <= 10) return "6-10";
  return "11+";
}

export function scorePredictionBucket(
  predicted: PredictionBucket,
  actual: PredictionBucket,
): number {
  const diff = Math.abs(BUCKET_ORDER[predicted] - BUCKET_ORDER[actual]);
  if (diff === 0) return 10;
  if (diff === 1) return 3;
  return 0;
}

function toPredictionDto(pred: Prediction): PredictionDto {
  return {
    id: pred.id,
    userId: pred.userId,
    matchId: pred.matchId,
    inningsNumber: pred.inningsNumber,
    overNumber: pred.overNumber,
    bucket: pred.bucket as PredictionBucket,
    points: pred.points,
    scoredAt: pred.scoredAt ? pred.scoredAt.toISOString() : null,
    createdAt: pred.createdAt.toISOString(),
  };
}

export async function submitPrediction(
  userId: string,
  matchId: string,
  input: CreatePredictionInput,
): Promise<PredictionDto> {
  return runSerializedForMatch(matchId, async () => {
    try {
      const created = await prisma.$transaction(async (tx) => {
        const match = await tx.match.findUnique({
          where: { id: matchId },
          include: { innings: true },
        });

        if (!match) {
          throw new AppError(`Match '${matchId}' not found`, 404, "MATCH_NOT_FOUND");
        }

        if (input.over >= match.totalOvers) {
          throw new AppError(
            `Over ${input.over} exceeds match total overs (${match.totalOvers})`,
            400,
            "INVALID_OVER",
          );
        }

        if (input.innings < match.currentInnings) {
          throw new AppError(
            `Innings ${input.innings} has already completed`,
            409,
            "OVER_LOCKED",
          );
        }

        if (input.innings === match.currentInnings) {
          const currentInnings = match.innings.find(
            (inn) => inn.inningsNumber === input.innings,
          );

          if (currentInnings?.isCompleted) {
            throw new AppError(
              `Innings ${input.innings} has already completed`,
              409,
              "OVER_LOCKED",
            );
          }

          if (currentInnings) {
            const currentOver = Math.floor(currentInnings.legalBalls / 6);
            if (input.over < currentOver) {
              throw new AppError(
                `Over ${input.over} has already completed`,
                409,
                "OVER_LOCKED",
              );
            }

            if (input.over === currentOver) {
              if (currentInnings.legalBalls % 6 > 0) {
                throw new AppError(
                  `Predictions for over ${input.over} are locked because the over has already started`,
                  409,
                  "OVER_LOCKED",
                );
              }

              const latestBall = await tx.ballDelivery.findFirst({
                where: {
                  matchId,
                  inningsNumber: input.innings,
                },
                orderBy: { sequence: "desc" },
                select: { overNumber: true, isLegalDelivery: true },
              });

              if (
                latestBall &&
                latestBall.overNumber === currentOver &&
                !latestBall.isLegalDelivery
              ) {
                throw new AppError(
                  `Predictions for over ${input.over} are locked because the over has already started`,
                  409,
                  "OVER_LOCKED",
                );
              }
            }
          }
        }

        const existing = await tx.prediction.findUnique({
          where: {
            userId_matchId_inningsNumber_overNumber: {
              userId,
              matchId,
              inningsNumber: input.innings,
              overNumber: input.over,
            },
          },
          select: { id: true },
        });

        if (existing) {
          throw new AppError(
            "You have already submitted a prediction for this over",
            409,
            "DUPLICATE_PREDICTION",
          );
        }

        return tx.prediction.create({
          data: {
            userId,
            matchId,
            inningsNumber: input.innings,
            overNumber: input.over,
            bucket: input.bucket,
            points: null,
          },
        });
      });

      return toPredictionDto(created);
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === "P2002"
      ) {
        throw new AppError(
          "You have already submitted a prediction for this over",
          409,
          "DUPLICATE_PREDICTION",
        );
      }
      throw err;
    }
  });
}

export async function scoreCompletedOver(
  tx: Prisma.TransactionClient,
  matchId: string,
  inningsNumber: number,
  overNumber: number,
): Promise<number> {
  const deliveries = await tx.ballDelivery.findMany({
    where: {
      matchId,
      inningsNumber,
      overNumber,
    },
    select: {
      totalRuns: true,
      isLegalDelivery: true,
    },
  });

  const legalCount = deliveries.filter((d) => d.isLegalDelivery).length;
  if (legalCount < 6) {
    // Partial/incomplete overs must never be scored.
    return 0;
  }

  const overTotalRuns = deliveries.reduce((sum, d) => sum + d.totalRuns, 0);
  const actualBucket = mapRunsToBucket(overTotalRuns);

  const unscoredPredictions = await tx.prediction.findMany({
    where: {
      matchId,
      inningsNumber,
      overNumber,
      points: null,
    },
  });

  let scoredCount = 0;
  const now = new Date();
  for (const pred of unscoredPredictions) {
    const pts = scorePredictionBucket(pred.bucket as PredictionBucket, actualBucket);
    const updated = await tx.prediction.updateMany({
      where: {
        id: pred.id,
        points: null,
      },
      data: {
        points: pts,
        scoredAt: now,
      },
    });
    scoredCount += updated.count;
  }

  return scoredCount;
}

export async function getUserPredictionsForMatch(
  userId: string,
  matchId: string,
): Promise<PredictionDto[]> {
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: { id: true },
  });

  if (!match) {
    throw new AppError(`Match '${matchId}' not found`, 404, "MATCH_NOT_FOUND");
  }

  const predictions = await prisma.prediction.findMany({
    where: { userId, matchId },
    orderBy: [{ inningsNumber: "asc" }, { overNumber: "asc" }],
  });

  return predictions.map(toPredictionDto);
}

export async function getMatchLeaderboard(matchId: string): Promise<LeaderboardEntryDto[]> {
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: { id: true },
  });

  if (!match) {
    throw new AppError(`Match '${matchId}' not found`, 404, "MATCH_NOT_FOUND");
  }

  const predictions = await prisma.prediction.findMany({
    where: { matchId },
    select: {
      userId: true,
      points: true,
      user: {
        select: {
          id: true,
          name: true,
        },
      },
    },
  });

  const statsByUser = new Map<
    string,
    { userId: string; displayName: string; totalPoints: number; predictionCount: number }
  >();

  for (const pred of predictions) {
    const existing = statsByUser.get(pred.userId);
    const earned = pred.points ?? 0;
    if (existing) {
      existing.totalPoints += earned;
      existing.predictionCount += 1;
    } else {
      statsByUser.set(pred.userId, {
        userId: pred.userId,
        displayName: pred.user.name,
        totalPoints: earned,
        predictionCount: 1,
      });
    }
  }

  // Deterministic tie-breaking:
  // 1. totalPoints DESC
  // 2. predictionCount ASC (fewer predictions for same points ranks higher)
  // 3. displayName ASC
  // 4. userId ASC
  const sorted = Array.from(statsByUser.values()).sort((a, b) => {
    if (b.totalPoints !== a.totalPoints) return b.totalPoints - a.totalPoints;
    if (a.predictionCount !== b.predictionCount) return a.predictionCount - b.predictionCount;
    const nameCmp = a.displayName.localeCompare(b.displayName);
    if (nameCmp !== 0) return nameCmp;
    return a.userId.localeCompare(b.userId);
  });

  return sorted.map((entry, index) => ({
    rank: index + 1,
    userId: entry.userId,
    displayName: entry.displayName,
    totalPoints: entry.totalPoints,
    predictionCount: entry.predictionCount,
  }));
}
