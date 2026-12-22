import type { ChatMessageDto } from "@krikbuzz/shared";
import { AppError } from "../errors/app-error.js";
import { prisma } from "../lib/prisma.js";
import { chatRateLimiter } from "../utils/rate-limiter.js";
import { matchWsHub } from "../ws/match-ws-hub.js";
import { moderateChatMessage } from "./moderation.service.js";

export async function listMatchChatMessages(
  matchId: string,
  limit = 50,
): Promise<ChatMessageDto[]> {
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: { id: true },
  });

  if (!match) {
    throw new AppError(`Match '${matchId}' not found`, 404, "MATCH_NOT_FOUND");
  }

  const rows = await prisma.chatMessage.findMany({
    where: {
      matchId,
      moderationStatus: "APPROVED",
    },
    include: {
      user: {
        select: { name: true },
      },
    },
    orderBy: { createdAt: "desc" },
    take: limit,
  });

  return rows.reverse().map((row) => ({
    id: row.id,
    matchId: row.matchId,
    userId: row.userId,
    senderName: row.user.name,
    text: row.text,
    moderationStatus: row.moderationStatus,
    createdAt: row.createdAt.toISOString(),
  }));
}

export async function submitChatMessage(
  userId: string,
  matchId: string,
  text: string,
): Promise<ChatMessageDto> {
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: { id: true },
  });

  if (!match) {
    throw new AppError(`Match '${matchId}' not found`, 404, "MATCH_NOT_FOUND");
  }

  const rateLimit = await chatRateLimiter.consume(userId);
  if (!rateLimit.allowed) {
    throw new AppError(
      `Rate limit exceeded. Try again in ${rateLimit.retryAfterSeconds}s.`,
      429,
      "RATE_LIMIT_EXCEEDED",
      { retryAfterSeconds: rateLimit.retryAfterSeconds },
    );
  }

  const moderation = await moderateChatMessage(text);
  if (!moderation.allowed) {
    throw new AppError(
      moderation.reason ?? "Message rejected by AI moderation",
      422,
      "MODERATION_REJECTED",
    );
  }

  const saved = await prisma.chatMessage.create({
    data: {
      matchId,
      userId,
      text,
      moderationStatus: "APPROVED",
    },
    include: {
      user: {
        select: { name: true },
      },
    },
  });

  const dto: ChatMessageDto = {
    id: saved.id,
    matchId: saved.matchId,
    userId: saved.userId,
    senderName: saved.user.name,
    text: saved.text,
    moderationStatus: saved.moderationStatus,
    createdAt: saved.createdAt.toISOString(),
  };

  // Broadcast ONLY after moderation approval and DB persistence succeed.
  matchWsHub.broadcastChat(matchId, dto);
  return dto;
}
