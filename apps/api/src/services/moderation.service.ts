import { z } from "zod";
import { env } from "../config/env.js";
import { AppError } from "../errors/app-error.js";

export interface ModerationDecision {
  allowed: boolean;
  reason?: string;
}

export interface ModerationProvider {
  moderate(text: string): Promise<ModerationDecision>;
}

const geminiDecisionSchema = z.object({
  allowed: z.boolean(),
  reason: z.string().optional(),
});

export class GeminiModerationProvider implements ModerationProvider {
  public async moderate(text: string): Promise<ModerationDecision> {
    const apiKey = env.GEMINI_API_KEY;
    if (!apiKey) {
      throw new AppError(
        "AI moderation service is not configured (GEMINI_API_KEY is missing)",
        503,
        "MODERATION_UNAVAILABLE",
      );
    }

    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      env.GEMINI_MODEL,
    )}:generateContent?key=${encodeURIComponent(apiKey)}`;

    const prompt = [
      "You are a strict content moderation classifier for a live cricket fan chat.",
      "Reject messages that contain abusive language, hate speech, harassment, threats, slurs, or severely inappropriate content.",
      "Allow normal cricket banter, excitement, cheering, and sports opinions.",
      'Respond ONLY with JSON: {"allowed": boolean, "reason": string}.',
      `Message: ${JSON.stringify(text)}`,
    ].join("\n");

    let response: Response;
    try {
      response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0,
            responseMimeType: "application/json",
          },
        }),
        signal: AbortSignal.timeout(25000),
      });
    } catch {
      throw new AppError(
        "AI moderation provider request failed",
        502,
        "MODERATION_PROVIDER_ERROR",
      );
    }

    if (!response.ok) {
      throw new AppError(
        `AI moderation provider returned status ${response.status}`,
        502,
        "MODERATION_PROVIDER_ERROR",
      );
    }

    try {
      const rawJson = (await response.json()) as {
        candidates?: Array<{
          content?: { parts?: Array<{ text?: string }> };
        }>;
      };
      const rawText = rawJson.candidates?.[0]?.content?.parts?.[0]?.text;
      if (!rawText) {
        throw new Error("Empty moderation response");
      }
      const parsed = geminiDecisionSchema.parse(JSON.parse(rawText));
      return parsed;
    } catch {
      throw new AppError(
        "AI moderation provider returned an invalid response",
        502,
        "MODERATION_PROVIDER_ERROR",
      );
    }
  }
}

let activeProvider: ModerationProvider = new GeminiModerationProvider();

export function setModerationProvider(provider: ModerationProvider): void {
  activeProvider = provider;
}

export function resetModerationProvider(): void {
  activeProvider = new GeminiModerationProvider();
}

export async function moderateChatMessage(text: string): Promise<ModerationDecision> {
  return activeProvider.moderate(text);
}
