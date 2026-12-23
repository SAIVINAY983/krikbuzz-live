import { env } from "../../config/env.js";
import { parseRetryAfterMs } from "../../utils/gemini-coordinator.js";
import {
  AiProviderError,
  normalizeHttpStatusToAiError,
  type AiGenerateTextRequest,
  type AiGenerateTextResult,
  type AiProvider,
} from "./ai-provider.types.js";

export interface GroqProviderConfig {
  apiKey?: string;
  modelName?: string;
  timeoutMs?: number;
  fetchFn?: typeof fetch;
}

export class GroqAiProvider implements AiProvider {
  public readonly name = "groq" as const;
  public readonly modelName: string;
  private readonly apiKey?: string;
  private readonly defaultTimeoutMs: number;
  private readonly fetchFn: typeof fetch;

  constructor(config: GroqProviderConfig = {}) {
    this.apiKey = config.apiKey ?? env.GROQ_API_KEY;
    this.modelName = config.modelName ?? env.GROQ_MODEL;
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
        "Groq API key is not configured",
        { statusCode: 500, retryable: false },
      );
    }

    const messages: Array<{ role: "system" | "user"; content: string }> = [];
    if (request.systemPrompt) {
      messages.push({ role: "system", content: request.systemPrompt });
    }
    messages.push({ role: "user", content: request.prompt });

    const timeoutMs = request.timeoutMs ?? this.defaultTimeoutMs;
    let response: Response;
    try {
      response = await this.fetchFn("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify({
          model: this.modelName,
          messages,
          temperature: request.temperature ?? 0.2,
          ...(request.maxTokens !== undefined ? { max_tokens: request.maxTokens } : {}),
          ...(request.jsonMode ? { response_format: { type: "json_object" } } : {}),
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
          `groq request timed out after ${timeoutMs}ms`,
          { statusCode: 503, retryable: true },
        );
      }
      throw new AiProviderError(
        this.name,
        "UPSTREAM_ERROR",
        "groq network request failed",
        { statusCode: 503, retryable: true },
      );
    }

    if (!response.ok) {
      const retryAfterMs = parseRetryAfterMs(response.headers.get("retry-after"));
      throw normalizeHttpStatusToAiError(this.name, response.status, retryAfterMs);
    }

    const data = (await response.json().catch(() => null)) as {
      choices?: Array<{ message?: { content?: string } }>;
    } | null;

    const text = data?.choices?.[0]?.message?.content?.trim();
    if (!text) {
      throw new AiProviderError(
        this.name,
        "INVALID_RESPONSE",
        "groq returned an empty response",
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
