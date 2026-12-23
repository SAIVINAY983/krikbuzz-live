import { env } from "../../config/env.js";
import { parseRetryAfterMs } from "../../utils/gemini-coordinator.js";
import {
  AiProviderError,
  normalizeHttpStatusToAiError,
  type AiGenerateTextRequest,
  type AiGenerateTextResult,
  type AiProvider,
} from "./ai-provider.types.js";

export interface CloudflareProviderConfig {
  accountId?: string;
  apiToken?: string;
  modelName?: string;
  timeoutMs?: number;
  fetchFn?: typeof fetch;
}

export class CloudflareAiProvider implements AiProvider {
  public readonly name = "cloudflare" as const;
  public readonly modelName: string;
  private readonly accountId?: string;
  private readonly apiToken?: string;
  private readonly defaultTimeoutMs: number;
  private readonly fetchFn: typeof fetch;

  constructor(config: CloudflareProviderConfig = {}) {
    this.accountId = config.accountId ?? env.CLOUDFLARE_ACCOUNT_ID;
    this.apiToken = config.apiToken ?? env.CLOUDFLARE_API_TOKEN;
    this.modelName = config.modelName ?? env.CLOUDFLARE_MODEL;
    this.defaultTimeoutMs = config.timeoutMs ?? env.AI_REQUEST_TIMEOUT_MS;
    this.fetchFn = config.fetchFn ?? fetch;
  }

  public isAvailable(): boolean {
    return Boolean(
      this.accountId &&
        this.accountId.trim().length > 0 &&
        this.apiToken &&
        this.apiToken.trim().length > 0,
    );
  }

  public async generateText(
    request: AiGenerateTextRequest,
  ): Promise<AiGenerateTextResult> {
    if (!this.isAvailable()) {
      throw new AiProviderError(
        this.name,
        "CONFIG_ERROR",
        "Cloudflare Workers AI credentials are not configured",
        { statusCode: 500, retryable: false },
      );
    }

    const endpoint = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(
      this.accountId!,
    )}/ai/run/${this.modelName}`;

    const messages: Array<{ role: "system" | "user"; content: string }> = [];
    if (request.systemPrompt) {
      messages.push({ role: "system", content: request.systemPrompt });
    }
    messages.push({ role: "user", content: request.prompt });

    const timeoutMs = request.timeoutMs ?? this.defaultTimeoutMs;
    let response: Response;
    try {
      response = await this.fetchFn(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${this.apiToken}`,
        },
        body: JSON.stringify({
          messages,
          temperature: request.temperature ?? 0.2,
          ...(request.maxTokens !== undefined ? { max_tokens: request.maxTokens } : {}),
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      if (
        err instanceof Error &&
        (err.name === "TimeoutError" || err.name === "AbortError")
      ) {
        throw new AiProviderError(
          this.name,
          "TIMEOUT",
          `cloudflare request timed out after ${timeoutMs}ms`,
          { statusCode: 503, retryable: true },
        );
      }
      throw new AiProviderError(
        this.name,
        "UPSTREAM_ERROR",
        "cloudflare network request failed",
        { statusCode: 503, retryable: true },
      );
    }

    if (!response.ok) {
      const retryAfterMs = parseRetryAfterMs(response.headers.get("retry-after"));
      throw normalizeHttpStatusToAiError(this.name, response.status, retryAfterMs);
    }

    const data = (await response.json().catch(() => null)) as {
      success?: boolean;
      result?: {
        response?: unknown;
        choices?: Array<{ message?: { content?: unknown } }>;
      };
    } | null;

    const rawOutput =
      data?.result?.response ?? data?.result?.choices?.[0]?.message?.content;

    const text =
      typeof rawOutput === "string"
        ? rawOutput.trim()
        : rawOutput !== null && rawOutput !== undefined && typeof rawOutput === "object"
          ? JSON.stringify(rawOutput)
          : undefined;

    if (!text) {
      throw new AiProviderError(
        this.name,
        "INVALID_RESPONSE",
        "cloudflare returned an empty response",
        { statusCode: 502, retryable: true },
      );
    }

    return {
      text,
      provider: this.name,
      model: this.modelName,
    };
  }
}
