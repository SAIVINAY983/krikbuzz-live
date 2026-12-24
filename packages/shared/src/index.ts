import { z } from "zod";

export const healthResponseSchema = z.object({
  status: z.literal("ok"),
});

export type HealthResponse = z.infer<typeof healthResponseSchema>;

export interface ApiErrorResponse {
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}

export type NavSection = "live" | "predictions" | "leaderboard" | "fan-zone";

export const wsConnectionQuerySchema = z.object({
  matchId: z.string().trim().min(1, "matchId is required"),
  since: z.coerce.number().int().min(0).default(0),
});

export type WsConnectionQuery = z.infer<typeof wsConnectionQuerySchema>;

export interface WsServerMessage<TPayload = unknown> {
  type: string;
  matchId: string;
  seq: number;
  timestamp: string;
  payload: TPayload;
}

export const userRoleSchema = z.enum(["FAN", "ADMIN"]);
export type UserRole = z.infer<typeof userRoleSchema>;

export const signupSchema = z.object({
  name: z.string().trim().min(2, "Name must be at least 2 characters").max(80),
  email: z
    .string()
    .trim()
    .email("Valid email is required")
    .transform((value) => value.toLowerCase()),
  password: z
    .string()
    .min(8, "Password must be at least 8 characters")
    .max(128, "Password must be at most 128 characters"),
});

export type SignupInput = z.infer<typeof signupSchema>;

export const loginSchema = z.object({
  email: z
    .string()
    .trim()
    .email("Valid email is required")
    .transform((value) => value.toLowerCase()),
  password: z.string().min(1, "Password is required"),
});

export type LoginInput = z.infer<typeof loginSchema>;

export interface PublicUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  createdAt: string;
  updatedAt: string;
}

export interface AuthResponse {
  token: string;
  user: PublicUser;
}

export const matchStatusSchema = z.enum(["UPCOMING", "LIVE", "COMPLETED"]);
export type MatchStatus = z.infer<typeof matchStatusSchema>;

export const extraTypeSchema = z.enum(["NONE", "WIDE", "NO_BALL", "BYE", "LEG_BYE"]);
export type ExtraType = z.infer<typeof extraTypeSchema>;

export const ballsQuerySchema = z.object({
  since: z.coerce.number().int().min(0).default(0),
});

export type BallsQuery = z.infer<typeof ballsQuerySchema>;

export interface InningsDto {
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
}

export interface MatchSummaryDto {
  id: string;
  slug: string;
  title: string;
  venue: string;
  format: string;
  status: MatchStatus;
  teamAName: string;
  teamAShort: string;
  teamBName: string;
  teamBShort: string;
  totalOvers: number;
  currentInnings: number;
  startsAt: string;
  innings: InningsDto[];
}

export const commentaryStatusSchema = z.enum(["PENDING", "COMPLETED", "FAILED"]);
export type CommentaryStatus = z.infer<typeof commentaryStatusSchema>;

export const commentarySourceSchema = z.enum(["AI", "FALLBACK"]);
export type CommentarySource = z.infer<typeof commentarySourceSchema>;

export interface BallDeliveryDto {
  id: string;
  matchId: string;
  inningsNumber: number;
  sequence: number;
  overNumber: number;
  ballNumber: number;
  batterRuns: number;
  extraRuns: number;
  extraType: ExtraType;
  isWicket: boolean;
  wicketType: string | null;
  dismissedPlayer: string | null;
  totalRuns: number;
  isLegalDelivery: boolean;
  batterName: string;
  bowlerName: string;
  commentary: string;
  aiCommentary: string | null;
  commentaryStatus: CommentaryStatus;
  commentarySource: CommentarySource | null;
  commentaryError: string | null;
  createdAt: string;
}

export interface BallBroadcastPayload {
  ball: BallDeliveryDto;
  innings: InningsDto;
}

export const predictionBucketSchema = z.enum(["0-5", "6-10", "11+"]);
export type PredictionBucket = z.infer<typeof predictionBucketSchema>;

export const createPredictionSchema = z.object({
  innings: z.number().int().min(1).max(2),
  over: z.number().int().min(0),
  bucket: predictionBucketSchema,
});

export type CreatePredictionInput = z.infer<typeof createPredictionSchema>;

export interface PredictionDto {
  id: string;
  userId: string;
  matchId: string;
  inningsNumber: number;
  overNumber: number;
  bucket: PredictionBucket;
  points: number | null;
  scoredAt: string | null;
  createdAt: string;
}

export interface LeaderboardEntryDto {
  rank: number;
  userId: string;
  displayName: string;
  totalPoints: number;
  predictionCount: number;
}

export interface LeaderboardResponse {
  matchId: string;
  entries: LeaderboardEntryDto[];
}

export const CHAT_MESSAGE_MAX_LENGTH = 280;

export const moderationStatusSchema = z.enum(["APPROVED", "REJECTED"]);
export type ModerationStatus = z.infer<typeof moderationStatusSchema>;

export const createChatMessageSchema = z.object({
  text: z
    .string()
    .trim()
    .min(1, "Message cannot be empty")
    .max(
      CHAT_MESSAGE_MAX_LENGTH,
      `Message cannot exceed ${CHAT_MESSAGE_MAX_LENGTH} characters`,
    ),
});

export type CreateChatMessageInput = z.infer<typeof createChatMessageSchema>;

export interface ChatMessageDto {
  id: string;
  matchId: string;
  userId: string;
  senderName: string;
  text: string;
  moderationStatus: ModerationStatus;
  createdAt: string;
}

export interface WsChatMessage {
  type: "chat";
  matchId: string;
  timestamp: string;
  payload: {
    message: ChatMessageDto;
  };
}

export interface CommentaryBroadcastPayload {
  ballId: string;
  seq: number;
  overNumber: number;
  ballNumber: number;
  commentary: string | null;
  status: CommentaryStatus;
  source: CommentarySource | null;
  error?: string | null;
}

export interface WsCommentaryMessage {
  type: "commentary";
  matchId: string;
  seq: number;
  timestamp: string;
  payload: CommentaryBroadcastPayload;
}

export const ASK_QUESTION_MAX_LENGTH = 300;

export const askMatchSchema = z.object({
  question: z
    .string()
    .trim()
    .min(3, "Question must be at least 3 characters")
    .max(
      ASK_QUESTION_MAX_LENGTH,
      `Question cannot exceed ${ASK_QUESTION_MAX_LENGTH} characters`,
    ),
});

export type AskMatchInput = z.infer<typeof askMatchSchema>;

export interface AskMatchResponse {
  answer: string;
}

export const inningsSummaryStatusSchema = z.enum([
  "COMPLETED",
  "IN_PROGRESS",
  "INSUFFICIENT_DATA",
]);
export type InningsSummaryStatus = z.infer<typeof inningsSummaryStatusSchema>;

export interface InningsSummaryDto {
  matchId: string;
  inningsNumber: number;
  status: InningsSummaryStatus;
  source: CommentarySource;
  battingTeam: string;
  bowlingTeam: string;
  score: {
    runs: number;
    wickets: number;
    overs: string;
    runRate: number;
  };
  headline: string;
  highlights: string[];
  topBatter: { name: string; runs: number; ballsFaced: number } | null;
  topBowler: { name: string; wickets: number; runsConceded: number } | null;
}

export const pushSubscriptionSchema = z.object({
  matchId: z.string().trim().min(1).default("demo"),
  endpoint: z.string().trim().url("Valid push endpoint URL is required"),
  keys: z.object({
    p256dh: z.string().trim().min(1, "p256dh key is required"),
    auth: z.string().trim().min(1, "auth key is required"),
  }),
});

export type PushSubscriptionInput = z.infer<typeof pushSubscriptionSchema>;

export const pushUnsubscribeSchema = z.object({
  endpoint: z.string().trim().url("Valid push endpoint URL is required"),
});

export interface PushPublicKeyResponse {
  configured: boolean;
  publicKey: string | null;
}

export interface PushSubscriptionDto {
  id: string;
  matchId: string;
  endpoint: string;
  createdAt: string;
}
