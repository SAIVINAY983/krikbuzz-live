import { z } from "zod";
import { env } from "../config/env.js";
import { AppError } from "../errors/app-error.js";
import { aiOrchestrator } from "./ai/ai-orchestrator.js";
import { AiProviderError } from "./ai/ai-provider.types.js";

export interface ModerationDecision {
  allowed: boolean;
  reason?: string;
}

export interface ModerationProvider {
  moderate(text: string): Promise<ModerationDecision>;
}

const moderationDecisionSchema = z.object({
  allowed: z.boolean(),
  reason: z.string().optional(),
});

function extractJsonString(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  const candidate = fenced?.[1]?.trim() ?? trimmed;
  if (candidate.startsWith("{")) {
    return candidate;
  }
  const objMatch = candidate.match(/\{[\s\S]*\}/);
  return objMatch?.[0]?.trim() ?? candidate;
}

export class OrchestratedModerationProvider implements ModerationProvider {
  public async moderate(text: string): Promise<ModerationDecision> {
    const prompt = [
      "You are a strict content moderation classifier for a live cricket fan chat.",
      "Reject messages that contain abusive language, hate speech, harassment, threats, slurs, or severely inappropriate content.",
      "Allow normal cricket banter, excitement, cheering, and sports opinions.",
      'Respond ONLY with JSON: {"allowed": boolean, "reason": string}.',
      `Message: ${JSON.stringify(text)}`,
    ].join("\n");

    let rawText: string;
    try {
      const result = await aiOrchestrator.generateText({
        prompt,
        temperature: 0,
        jsonMode: true,
        timeoutMs: env.AI_REQUEST_TIMEOUT_MS,
      });
      rawText = result.text;
    } catch (err) {
      if (err instanceof AiProviderError) {
        if (err.category === "CONFIG_ERROR") {
          throw new AppError(
            "AI moderation service is not configured",
            503,
            "MODERATION_UNAVAILABLE",
          );
        }
        throw new AppError(
          err.message,
          502,
          "MODERATION_PROVIDER_ERROR",
        );
      }
      throw new AppError(
        "AI moderation provider request failed",
        502,
        "MODERATION_PROVIDER_ERROR",
      );
    }

    try {
      return moderationDecisionSchema.parse(
        JSON.parse(extractJsonString(rawText)),
      );
    } catch {
      throw new AppError(
        "AI moderation provider returned an invalid response",
        502,
        "MODERATION_PROVIDER_ERROR",
      );
    }
  }
}

let activeProvider: ModerationProvider = new OrchestratedModerationProvider();

export function setModerationProvider(provider: ModerationProvider): void {
  activeProvider = provider;
}

export function resetModerationProvider(): void {
  activeProvider = new OrchestratedModerationProvider();
}

export async function moderateChatMessage(text: string): Promise<ModerationDecision> {
  return activeProvider.moderate(text);
}
