import {
  healthResponseSchema,
  type ApiErrorResponse,
  type AskMatchResponse,
  type AuthResponse,
  type BallDeliveryDto,
  type ChatMessageDto,
  type CreatePredictionInput,
  type HealthResponse,
  type InningsSummaryDto,
  type LeaderboardEntryDto,
  type LoginInput,
  type MatchSummaryDto,
  type PredictionDto,
  type PushPublicKeyResponse,
  type PushSubscriptionDto,
  type PushSubscriptionInput,
  type SignupInput,
} from "@krikbuzz/shared";

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL ?? "").replace(/\/$/, "");
const WS_BASE_URL = (import.meta.env.VITE_WS_BASE_URL ?? "").replace(/\/$/, "");

export class ApiClientError extends Error {
  public readonly status: number;
  public readonly code: string;

  constructor(message: string, status: number, code: string) {
    super(message);
    this.name = "ApiClientError";
    this.status = status;
    this.code = code;
  }
}

function buildUrl(path: string): string {
  return API_BASE_URL ? `${API_BASE_URL}${path}` : path;
}

export function buildMatchWsUrl(matchId: string, since: number): string {
  if (WS_BASE_URL) {
    return `${WS_BASE_URL}/ws?matchId=${encodeURIComponent(matchId)}&since=${since}`;
  }
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${protocol}//${window.location.host}/ws?matchId=${encodeURIComponent(matchId)}&since=${since}`;
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(buildUrl(path), {
    ...init,
    headers: {
      Accept: "application/json",
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...init?.headers,
    },
  });

  const data: unknown = await response.json().catch(() => null);

  if (!response.ok) {
    const errPayload = data as ApiErrorResponse | null;
    const message =
      errPayload?.error?.message ?? `Request failed with status ${response.status}`;
    const code = errPayload?.error?.code ?? "REQUEST_FAILED";
    throw new ApiClientError(message, response.status, code);
  }

  return data as T;
}

export async function fetchApiHealth(signal?: AbortSignal): Promise<HealthResponse> {
  const data = await requestJson<unknown>("/api/health", { method: "GET", signal });
  return healthResponseSchema.parse(data);
}

export async function fetchMatches(signal?: AbortSignal): Promise<MatchSummaryDto[]> {
  const data = await requestJson<{ matches: MatchSummaryDto[] }>("/api/matches", {
    method: "GET",
    signal,
  });
  return data.matches;
}

export async function fetchMatchBalls(
  matchId: string,
  since = 0,
  signal?: AbortSignal,
): Promise<BallDeliveryDto[]> {
  const data = await requestJson<{ balls: BallDeliveryDto[] }>(
    `/api/matches/${encodeURIComponent(matchId)}/balls?since=${since}`,
    { method: "GET", signal },
  );
  return data.balls;
}

export async function signupUser(input: SignupInput): Promise<AuthResponse> {
  return requestJson<AuthResponse>("/api/auth/signup", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export async function loginUser(input: LoginInput): Promise<AuthResponse> {
  return requestJson<AuthResponse>("/api/auth/login", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export async function submitPrediction(
  matchId: string,
  token: string,
  input: CreatePredictionInput,
): Promise<PredictionDto> {
  const data = await requestJson<{ prediction: PredictionDto }>(
    `/api/matches/${encodeURIComponent(matchId)}/predictions`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify(input),
    },
  );
  return data.prediction;
}

export async function fetchMyPredictions(
  matchId: string,
  token: string,
  signal?: AbortSignal,
): Promise<PredictionDto[]> {
  const data = await requestJson<{ predictions: PredictionDto[] }>(
    `/api/matches/${encodeURIComponent(matchId)}/predictions/me`,
    {
      method: "GET",
      headers: { Authorization: `Bearer ${token}` },
      signal,
    },
  );
  return data.predictions;
}

export async function fetchLeaderboard(
  matchId: string,
  signal?: AbortSignal,
): Promise<LeaderboardEntryDto[]> {
  const data = await requestJson<{ entries: LeaderboardEntryDto[] }>(
    `/api/matches/${encodeURIComponent(matchId)}/leaderboard`,
    { method: "GET", signal },
  );
  return data.entries;
}

export async function fetchChatMessages(
  matchId: string,
  signal?: AbortSignal,
): Promise<ChatMessageDto[]> {
  const data = await requestJson<{ messages: ChatMessageDto[] }>(
    `/api/matches/${encodeURIComponent(matchId)}/chat`,
    { method: "GET", signal },
  );
  return data.messages;
}

export async function sendChatMessage(
  matchId: string,
  token: string,
  text: string,
): Promise<ChatMessageDto> {
  const data = await requestJson<{ message: ChatMessageDto }>(
    `/api/matches/${encodeURIComponent(matchId)}/chat`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({ text }),
    },
  );
  return data.message;
}

export async function askMatchQuestion(
  matchId: string,
  token: string,
  question: string,
): Promise<AskMatchResponse> {
  return requestJson<AskMatchResponse>(
    `/api/matches/${encodeURIComponent(matchId)}/ask`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({ question }),
    },
  );
}

export async function fetchInningsSummary(
  matchId: string,
  innings?: number,
  signal?: AbortSignal,
): Promise<InningsSummaryDto> {
  const query = innings !== undefined ? `?innings=${innings}` : "";
  const data = await requestJson<{ summary: InningsSummaryDto }>(
    `/api/matches/${encodeURIComponent(matchId)}/summary${query}`,
    { method: "GET", signal },
  );
  return data.summary;
}

export async function fetchVapidPublicKey(
  token: string,
): Promise<PushPublicKeyResponse> {
  return requestJson<PushPublicKeyResponse>("/api/push/vapid-public-key", {
    method: "GET",
    headers: { Authorization: `Bearer ${token}` },
  });
}

export async function registerPushSubscription(
  token: string,
  input: PushSubscriptionInput,
): Promise<PushSubscriptionDto> {
  const data = await requestJson<{ subscription: PushSubscriptionDto }>(
    "/api/push/subscribe",
    {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify(input),
    },
  );
  return data.subscription;
}

export async function removePushSubscription(
  token: string,
  endpoint: string,
): Promise<{ removed: boolean }> {
  return requestJson<{ removed: boolean }>("/api/push/subscribe", {
    method: "DELETE",
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({ endpoint }),
  });
}
