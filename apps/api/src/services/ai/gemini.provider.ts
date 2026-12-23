import { env } from "../../config/env.js";
import { parseRetryAfterMs } from "../../utils/gemini-coordinator.js";
import {
  AiProviderError,
  normalizeHttpStatusToAiError,
  type AiGenerateTextRequest,
  type AiGenerateTextResult,
  type AiProvider,
} from "./ai-provider.types.js";

export interface GeminiProviderConfig {
  apiKey?: string;
  modelName?: string;
  timeoutMs?: number;
  fetchFn?: typeof fetch;
}

export class GeminiAiProvider implements AiProvider {
  public readonly name = "gemini" as const;
  public readonly modelName: string;
  private readonly apiKey?: string;
  private readonly defaultTimeoutMs: number;
  private readonly fetchFn: typeof fetch;

  constructor(config: GeminiProviderConfig = {}) {
    this.apiKey = config.apiKey ?? env.GEMINI_API_KEY;
    this.modelName = config.modelName ?? env.GEMINI_MODEL;
    this.defaultTimeoutMs = config.timeoutMs ?? env.AI_REQUEST_TIMEOUT_MS;
    this.fetchFn = config.fetchFn ?? fetch;
  }

  public isAvailable(): boolean {
    return Boolean(this.apiKey && this.apiKey.trim().length > 0);
  }

  public async generateText(
    request: AiGenerateTextRequest,
  ): Promise<AiGenerateTextResult> {
    if (!this.isAvailable()) {
      throw new AiProviderError(
        this.name,
        "CONFIG_ERROR",
        "Gemini API key is not configured",
        { statusCode: 500, retryable: false },
      );
    }

    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      this.modelName,
    )}:generateContent?key=${encodeURIComponent(this.apiKey!)}`;

    const combinedPrompt = request.systemPrompt
      ? `${request.systemPrompt}\n${request.prompt}`
      : request.prompt;

    const timeoutMs = request.timeoutMs ?? this.defaultTimeoutMs;
    let response: Response;
    try {
      response = await this.fetchFn(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts: [{ text: combinedPrompt }] }],
          generationConfig: {
            temperature: request.temperature ?? 0.2,
            ...(request.maxTokens !== undefined ? { maxOutputTokens: request.maxTokens } : {}),
            ...(request.jsonMode ? { responseMimeType: "application/json" } : {}),
          },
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
          `gemini request timed out after ${timeoutMs}ms`,
          { statusCode: 503, retryable: true },
        );
      }
      throw new AiProviderError(
        this.name,
        "UPSTREAM_ERROR",
        "gemini network request failed",
        { statusCode: 503, retryable: true },
      );
    }

    if (!response.ok) {
      const retryAfterMs = parseRetryAfterMs(response.headers.get("retry-after"));
      throw normalizeHttpStatusToAiError(this.name, response.status, retryAfterMs);
    }

    const data = (await response.json().catch(() => null)) as {
      candidates?: Array<{
        content?: { parts?: Array<{ text?: string }> };
      }>;
    } | null;

    const text = data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
    if (!text) {
      throw new AiProviderError(
        this.name,
        "INVALID_RESPONSE",
        "gemini returned an empty response",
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
