import { env } from "../../config/env.js";
import {
  AiProviderError,
  type AiGenerateTextRequest,
  type AiGenerateTextResult,
  type AiProvider,
  type AiProviderName,
} from "./ai-provider.types.js";
import { CloudflareAiProvider } from "./cloudflare.provider.js";
import { GeminiAiProvider } from "./gemini.provider.js";
import { GroqAiProvider } from "./groq.provider.js";

export interface AiOrchestratorOptions {
  primary: AiProviderName;
  fallback?: AiProviderName;
  fallbacks?: AiProviderName[];
  providers: Record<AiProviderName, AiProvider>;
  logFn?: (message: string) => void;
}

export class AiProviderOrchestrator {
  private readonly primaryName: AiProviderName;
  private readonly fallbackChain: AiProviderName[];
  private readonly providers: Record<AiProviderName, AiProvider>;
  private readonly logFn: (message: string) => void;

  constructor(options: AiOrchestratorOptions) {
    this.primaryName = options.primary;
    const rawFallbacks =
      options.fallbacks ?? (options.fallback ? [options.fallback] : []);
    this.fallbackChain = Array.from(new Set(rawFallbacks)).filter(
      (name) => name !== this.primaryName,
    );
    this.providers = options.providers;
    this.logFn = options.logFn ?? ((msg) => console.info(msg));
  }

  private logSuccess(
    provider: AiProviderName,
    model: string,
    durationMs: number,
  ): void {
    this.logFn(
      `[AI] provider=${provider} model=${model} durationMs=${durationMs} outcome=success`,
    );
  }

  private logSafeError(
    provider: AiProviderName,
    model: string,
    durationMs: number,
    err: AiProviderError,
  ): void {
    // Log only provider, model, duration, error category, and HTTP status — never credentials or prompts.
    this.logFn(
      `[AI] provider=${provider} model=${model} durationMs=${durationMs} category=${err.category} status=${err.httpStatus ?? "n/a"}`,
    );
  }

  public async generateText(
    request: AiGenerateTextRequest,
  ): Promise<AiGenerateTextResult> {
    const primary = this.providers[this.primaryName];
    const failures: string[] = [];

    let primaryError: AiProviderError | null = null;
    const tPrimary = Date.now();

    try {
      const result = await primary.generateText(request);
      this.logSuccess(this.primaryName, result.model, Date.now() - tPrimary);
      return result;
    } catch (err) {
      primaryError =
        err instanceof AiProviderError
          ? err
          : new AiProviderError(
              this.primaryName,
              "UPSTREAM_ERROR",
              `${this.primaryName} failed unexpectedly`,
              { statusCode: 503, retryable: true },
            );

      this.logSafeError(
        this.primaryName,
        primary.modelName,
        Date.now() - tPrimary,
        primaryError,
      );
      failures.push(
        `${this.primaryName}: ${primaryError.category}/${primaryError.httpStatus ?? "n/a"}`,
      );

      // Do not hide permanent configuration or authentication errors behind fallback.
      if (!primaryError.retryable) {
        throw primaryError;
      }
    }

    if (this.fallbackChain.length === 0) {
      throw new AiProviderError(
        "orchestrator",
        "UNAVAILABLE",
        `Primary AI provider (${this.primaryName}) failed with ${primaryError.category}`,
        { statusCode: 503, retryable: false, httpStatus: primaryError.httpStatus },
      );
    }

    for (let i = 0; i < this.fallbackChain.length; i++) {
      const fbName = this.fallbackChain[i]!;
      const fbProvider = this.providers[fbName];
      const hasLaterConfigured = this.fallbackChain
        .slice(i + 1)
        .some((laterName) => this.providers[laterName].isAvailable());

      // If this fallback isn't configured and a later fallback is available, skip to the next one.
      if (!fbProvider.isAvailable() && hasLaterConfigured) {
        continue;
      }

      const tFb = Date.now();
      try {
        const result = await fbProvider.generateText(request);
        this.logSuccess(fbName, result.model, Date.now() - tFb);
        return result;
      } catch (err) {
        const fbError =
          err instanceof AiProviderError
            ? err
            : new AiProviderError(
                fbName,
                "UPSTREAM_ERROR",
                `${fbName} failed unexpectedly`,
                { statusCode: 503, retryable: true },
              );

        this.logSafeError(fbName, fbProvider.modelName, Date.now() - tFb, fbError);
        failures.push(
          `${fbName}: ${fbError.category}/${fbError.httpStatus ?? "n/a"}`,
        );

        // Surface permanent config/auth errors if no further fallback can run or on AUTH_ERROR.
        if (
          fbError.category === "AUTH_ERROR" ||
          (fbError.category === "CONFIG_ERROR" && !hasLaterConfigured)
        ) {
          throw new AiProviderError(
            fbError.provider,
            fbError.category,
            `${this.primaryName} failed (${primaryError.category}); fallback ${fbError.message}`,
            {
              statusCode: fbError.statusCode,
              retryable: false,
              httpStatus: fbError.httpStatus,
            },
          );
        }
      }
    }

    throw new AiProviderError(
      "orchestrator",
      "UNAVAILABLE",
      `All configured AI providers failed (${failures.join(", ")})`,
      { statusCode: 503, retryable: false },
    );
  }
}

export function createDefaultAiOrchestrator(): AiProviderOrchestrator {
  const fallbacks: AiProviderName[] = [env.AI_FALLBACK_PROVIDER];
  if (env.AI_TERTIARY_PROVIDER) {
    fallbacks.push(env.AI_TERTIARY_PROVIDER);
  }

  return new AiProviderOrchestrator({
    primary: env.AI_PRIMARY_PROVIDER,
    fallbacks,
    providers: {
      groq: new GroqAiProvider(),
      cloudflare: new CloudflareAiProvider(),
      gemini: new GeminiAiProvider(),
    },
  });
}

export const aiOrchestrator = createDefaultAiOrchestrator();
