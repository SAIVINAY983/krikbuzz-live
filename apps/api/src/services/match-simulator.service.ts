import type {
  BallDeliveryDto,
  InningsDto,
  MatchSummaryDto,
} from "@krikbuzz/shared";
import type { BallDelivery, Innings, Match } from "@prisma/client";
import { AppError } from "../errors/app-error.js";
import { prisma } from "../lib/prisma.js";
import { runSerializedForMatch } from "../utils/match-lock.js";
import { matchWsHub } from "../ws/match-ws-hub.js";
import {
  recoverPendingCommentaryJobs,
  triggerAsyncBallCommentary,
} from "./commentary.service.js";
import {
  applyDeliveryToInningsState,
  generateRealisticDeliveryOutcome,
  resolveActiveBattersFromCycleBalls,
} from "./cricket-engine.js";
import { scoreCompletedOver } from "./prediction.service.js";
import { triggerAsyncWicketPush } from "./push.service.js";

export const DEMO_MATCH_ID = "demo";

function toInningsDto(innings: Innings): InningsDto {
  return {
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
  };
}

export function toBallDeliveryDto(ball: BallDelivery): BallDeliveryDto {
  return {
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
  };
}

function toMatchSummaryDto(match: Match & { innings: Innings[] }): MatchSummaryDto {
  return {
    id: match.id,
    slug: match.slug,
    title: match.title,
    venue: match.venue,
    format: match.format,
    status: match.status,
    teamAName: match.teamAName,
    teamAShort: match.teamAShort,
    teamBName: match.teamBName,
    teamBShort: match.teamBShort,
    totalOvers: match.totalOvers,
    currentInnings: match.currentInnings,
    startsAt: match.startsAt.toISOString(),
    innings: match.innings
      .slice()
      .sort((a, b) => a.inningsNumber - b.inningsNumber)
      .map(toInningsDto),
  };
}

export async function ensureDemoMatch(): Promise<MatchSummaryDto> {
  const existing = await prisma.match.findUnique({
    where: { id: DEMO_MATCH_ID },
    include: { innings: true },
  });

  if (existing) {
    if (existing.innings.length === 0) {
      await prisma.innings.create({
        data: {
          matchId: existing.id,
          inningsNumber: 1,
          battingTeam: existing.teamAShort,
          bowlingTeam: existing.teamBShort,
        },
      });
      const refreshed = await prisma.match.findUniqueOrThrow({
        where: { id: DEMO_MATCH_ID },
        include: { innings: true },
      });
      return toMatchSummaryDto(refreshed);
    }
    return toMatchSummaryDto(existing);
  }

  const created = await prisma.match.create({
    data: {
      id: DEMO_MATCH_ID,
      slug: DEMO_MATCH_ID,
      title: "India vs Australia — T20 Clash",
      venue: "Wankhede Stadium, Mumbai",
      format: "T20",
      status: "LIVE",
      teamAName: "India",
      teamAShort: "IND",
      teamBName: "Australia",
      teamBShort: "AUS",
      totalOvers: 20,
      currentInnings: 1,
      startsAt: new Date(),
      innings: {
        create: {
          inningsNumber: 1,
          battingTeam: "IND",
          bowlingTeam: "AUS",
        },
      },
    },
    include: { innings: true },
  });

  return toMatchSummaryDto(created);
}

export async function listMatches(): Promise<MatchSummaryDto[]> {
  const matches = await prisma.match.findMany({
    include: { innings: true },
    orderBy: { createdAt: "desc" },
  });
  return matches.map(toMatchSummaryDto);
}

export async function getMatchBallsSince(
  matchId: string,
  since: number,
): Promise<BallDeliveryDto[]> {
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: { id: true },
  });

  if (!match) {
    throw new AppError(`Match '${matchId}' not found`, 404, "MATCH_NOT_FOUND");
  }

  const balls = await prisma.ballDelivery.findMany({
    where: {
      matchId,
      sequence: { gt: since },
    },
    orderBy: { sequence: "asc" },
  });

  return balls.map(toBallDeliveryDto);
}

export async function recordAndBroadcastNextDelivery(
  matchId: string,
): Promise<{ ball: BallDeliveryDto; innings: InningsDto }> {
  const result = await runSerializedForMatch(matchId, async () => {
    return prisma.$transaction(async (tx) => {
      const match = await tx.match.findUnique({
        where: { id: matchId },
        include: { innings: true },
      });

      if (!match) {
        throw new AppError(`Match '${matchId}' not found`, 404, "MATCH_NOT_FOUND");
      }

      if (match.status === "COMPLETED" && match.id !== DEMO_MATCH_ID) {
        throw new AppError(`Match '${matchId}' has already completed`, 409, "MATCH_COMPLETED");
      }

      let activeInnings = match.innings.find(
        (inn) => inn.inningsNumber === match.currentInnings,
      );

      if (!activeInnings) {
        activeInnings = await tx.innings.create({
          data: {
            matchId: match.id,
            inningsNumber: 1,
            battingTeam: match.teamAShort,
            bowlingTeam: match.teamBShort,
          },
        });
      }

      if (activeInnings.isCompleted) {
        if (activeInnings.inningsNumber === 1) {
          const targetRuns = activeInnings.runs + 1;
          const existingSecond = match.innings.find((inn) => inn.inningsNumber === 2);
          if (existingSecond) {
            activeInnings = await tx.innings.update({
              where: { id: existingSecond.id },
              data: {
                runs: 0,
                wickets: 0,
                legalBalls: 0,
                overs: "0.0",
                runRate: 0,
                targetRuns,
                isCompleted: false,
              },
            });
          } else {
            activeInnings = await tx.innings.create({
              data: {
                matchId: match.id,
                inningsNumber: 2,
                battingTeam: match.teamBShort,
                bowlingTeam: match.teamAShort,
                targetRuns,
              },
            });
          }
          await tx.match.update({
            where: { id: match.id },
            data: { currentInnings: 2, status: "LIVE" },
          });
        } else if (match.id === DEMO_MATCH_ID) {
          // Reset demo innings so the always-live demo match continues indefinitely
          // while preserving monotonically increasing BallDelivery.sequence numbers.
          await tx.innings.updateMany({
            where: { matchId: match.id },
            data: {
              runs: 0,
              wickets: 0,
              legalBalls: 0,
              overs: "0.0",
              runRate: 0,
              targetRuns: null,
              isCompleted: false,
            },
          });
          await tx.match.update({
            where: { id: match.id },
            data: { currentInnings: 1, status: "LIVE" },
          });
          activeInnings = await tx.innings.findUniqueOrThrow({
            where: {
              matchId_inningsNumber: {
                matchId: match.id,
                inningsNumber: 1,
              },
            },
          });
        } else {
          await tx.match.update({
            where: { id: match.id },
            data: { status: "COMPLETED" },
          });
          throw new AppError(`Match '${matchId}' has already completed`, 409, "MATCH_COMPLETED");
        }
      }

      const maxSeqAgg = await tx.ballDelivery.aggregate({
        where: { matchId: match.id },
        _max: { sequence: true },
      });
      const nextSequence = (maxSeqAgg._max.sequence ?? 0) + 1;

      let cycleBalls: Array<{
        overNumber: number;
        batterRuns: number;
        extraRuns: number;
        extraType: "NONE" | "WIDE" | "NO_BALL" | "BYE" | "LEG_BYE";
        isWicket: boolean;
        dismissedPlayer: string | null;
        isLegalDelivery: boolean;
      }> = [];

      if (
        !(
          activeInnings.legalBalls === 0 &&
          activeInnings.runs === 0 &&
          activeInnings.wickets === 0
        )
      ) {
        const allInningsBalls = await tx.ballDelivery.findMany({
          where: {
            matchId: match.id,
            inningsNumber: activeInnings.inningsNumber,
          },
          orderBy: { sequence: "asc" },
          select: {
            overNumber: true,
            batterRuns: true,
            extraRuns: true,
            extraType: true,
            isWicket: true,
            dismissedPlayer: true,
            isLegalDelivery: true,
          },
        });
        let cycleStart = 0;
        for (let i = allInningsBalls.length - 1; i > 0; i--) {
          if (allInningsBalls[i]!.overNumber < allInningsBalls[i - 1]!.overNumber) {
            cycleStart = i;
            break;
          }
        }
        cycleBalls = allInningsBalls.slice(cycleStart);
      }

      const { strikerName } = resolveActiveBattersFromCycleBalls(
        activeInnings.battingTeam,
        cycleBalls,
      );

      const outcome = generateRealisticDeliveryOutcome(
        activeInnings.battingTeam,
        activeInnings.wickets,
        activeInnings.legalBalls,
        Math.random,
        strikerName,
      );

      const computed = applyDeliveryToInningsState(
        {
          runs: activeInnings.runs,
          wickets: activeInnings.wickets,
          legalBalls: activeInnings.legalBalls,
          totalOvers: match.totalOvers,
          targetRuns: activeInnings.targetRuns,
        },
        outcome,
      );

      const persistedBall = await tx.ballDelivery.create({
        data: {
          matchId: match.id,
          inningsNumber: activeInnings.inningsNumber,
          sequence: nextSequence,
          overNumber: computed.overNumber,
          ballNumber: computed.ballNumber,
          batterRuns: outcome.batterRuns,
          extraRuns: outcome.extraRuns,
          extraType: outcome.extraType,
          isWicket: outcome.isWicket,
          wicketType: outcome.wicketType,
          dismissedPlayer: outcome.dismissedPlayer,
          totalRuns: computed.totalRuns,
          isLegalDelivery: computed.isLegalDelivery,
          batterName: outcome.batterName,
          bowlerName: outcome.bowlerName,
          commentary: outcome.commentary,
        },
      });

      const updatedInnings = await tx.innings.update({
        where: { id: activeInnings.id },
        data: {
          runs: computed.runs,
          wickets: computed.wickets,
          legalBalls: computed.legalBalls,
          overs: computed.overs,
          runRate: computed.runRate,
          isCompleted: computed.isCompleted,
        },
      });

      if (
        computed.isCompleted &&
        activeInnings.inningsNumber === 2 &&
        match.id !== DEMO_MATCH_ID
      ) {
        await tx.match.update({
          where: { id: match.id },
          data: { status: "COMPLETED" },
        });
      }

      if (computed.isLegalDelivery && computed.legalBalls % 6 === 0) {
        await scoreCompletedOver(
          tx,
          match.id,
          activeInnings.inningsNumber,
          computed.overNumber,
        );
      }

      return {
        ball: toBallDeliveryDto(persistedBall),
        innings: toInningsDto(updatedInnings),
      };
    });
  });

  // Broadcast ONLY after DB transaction commits successfully.
  matchWsHub.broadcastBall(matchId, result);
  // Trigger AI commentary and wicket push asynchronously without blocking live ball delivery.
  triggerAsyncBallCommentary(result.ball, result.innings);
  triggerAsyncWicketPush(result.ball, result.innings);
  return result;
}

export class LiveMatchSimulator {
  private timer: NodeJS.Timeout | null = null;
  private isTickRunning = false;

  public async startDemoLoop(intervalMs = 3000): Promise<void> {
    if (this.timer) return;

    await ensureDemoMatch();
    await recoverPendingCommentaryJobs().catch((err) => {
      console.error("Failed to recover pending commentary jobs:", err);
    });

    this.timer = setInterval(() => {
      if (this.isTickRunning) return;
      this.isTickRunning = true;
      void recordAndBroadcastNextDelivery(DEMO_MATCH_ID)
        .catch((err) => {
          console.error("Demo match simulator tick failed:", err);
        })
        .finally(() => {
          this.isTickRunning = false;
        });
    }, intervalMs);
  }

  public stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}

export const liveMatchSimulator = new LiveMatchSimulator();
