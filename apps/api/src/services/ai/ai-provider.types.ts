export type AiProviderName = "groq" | "cloudflare" | "gemini";

export type AiErrorCategory =
  | "CONFIG_ERROR"
  | "AUTH_ERROR"
  | "RATE_LIMIT"
  | "TIMEOUT"
  | "UPSTREAM_ERROR"
  | "INVALID_RESPONSE"
  | "UNAVAILABLE";

export interface AiProviderErrorOptions {
  statusCode?: number;
  retryable: boolean;
  httpStatus?: number;
  retryAfterMs?: number;
}

export class AiProviderError extends Error {
  public readonly provider: AiProviderName | "orchestrator";
  public readonly category: AiErrorCategory;
  public readonly statusCode: number;
  public readonly retryable: boolean;
  public readonly httpStatus?: number;
  public readonly retryAfterMs?: number;

  constructor(
    provider: AiProviderName | "orchestrator",
    category: AiErrorCategory,
    message: string,
    options: AiProviderErrorOptions,
  ) {
    super(message);
    this.name = "AiProviderError";
    this.provider = provider;
    this.category = category;
    this.statusCode = options.statusCode ?? 503;
    this.retryable = options.retryable;
    this.httpStatus = options.httpStatus;
    this.retryAfterMs = options.retryAfterMs;
  }
}

export interface AiGenerateTextRequest {
  prompt: string;
  systemPrompt?: string;
  temperature?: number;
  maxTokens?: number;
  jsonMode?: boolean;
  timeoutMs?: number;
}

export interface AiGenerateTextResult {
  text: string;
  provider: AiProviderName;
  model: string;
}

export interface AiProvider {
  readonly name: AiProviderName;
  readonly modelName: string;
  isAvailable(): boolean;
  generateText(request: AiGenerateTextRequest): Promise<AiGenerateTextResult>;
}

export function normalizeHttpStatusToAiError(
  provider: AiProviderName,
  status: number,
  retryAfterMs?: number,
): AiProviderError {
  if (status === 401 || status === 403) {
    return new AiProviderError(
      provider,
      "AUTH_ERROR",
      `${provider} authentication failed (HTTP ${status})`,
      { statusCode: 500, retryable: false, httpStatus: status },
    );
  }

  if (status === 429) {
    return new AiProviderError(
      provider,
      "RATE_LIMIT",
      `${provider} rate limit exceeded (HTTP 429)`,
      { statusCode: 503, retryable: true, httpStatus: status, retryAfterMs },
    );
  }

  if (status === 500 || status === 502 || status === 503 || status === 504) {
    return new AiProviderError(
      provider,
      "UPSTREAM_ERROR",
      `${provider} upstream error (HTTP ${status})`,
      { statusCode: 503, retryable: true, httpStatus: status, retryAfterMs },
    );
  }

  return new AiProviderError(
    provider,
    "UPSTREAM_ERROR",
    `${provider} request failed (HTTP ${status})`,
    { statusCode: 502, retryable: false, httpStatus: status },
  );
}
