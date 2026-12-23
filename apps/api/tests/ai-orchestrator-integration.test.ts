import { afterEach, describe, expect, it, vi } from "vitest";
import { aiOrchestrator, AiProviderOrchestrator } from "../src/services/ai/ai-orchestrator.js";
import { AiProviderError } from "../src/services/ai/ai-provider.types.js";
import { CloudflareAiProvider } from "../src/services/ai/cloudflare.provider.js";
import { GeminiAiProvider } from "../src/services/ai/gemini.provider.js";
import { GroqAiProvider } from "../src/services/ai/groq.provider.js";
import { OrchestratedAskMatchProvider } from "../src/services/ask-match.service.js";
import { OrchestratedCommentaryProvider } from "../src/services/commentary.service.js";
import { OrchestratedInningsSummaryProvider } from "../src/services/innings-summary.service.js";
import { OrchestratedModerationProvider } from "../src/services/moderation.service.js";

function makeJsonResponse(status: number, body: unknown, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

describe("Orchestrated AI Services Integration", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("logs provider, model, durationMs, and error category without exposing keys or prompts", async () => {
    const logs: string[] = [];
    const secretGroqKey = "gsk_secret_value_never_log";
    const secretGeminiKey = "AIza_secret_value_never_log";
    const secretPrompt = "SECRET_USER_PROMPT_PAYLOAD";

    const groq = new GroqAiProvider({
      apiKey: secretGroqKey,
      modelName: "openai/gpt-oss-20b",
      fetchFn: vi.fn(async () =>
        makeJsonResponse(429, {}, { "retry-after": "2" }),
      ) as unknown as typeof fetch,
    });
    const gemini = new GeminiAiProvider({
      apiKey: secretGeminiKey,
      modelName: "gemini-3.8-flash",
      fetchFn: vi.fn(async () =>
        makeJsonResponse(200, {
          candidates: [{ content: { parts: [{ text: "Gemini fallback answer" }] } }],
        }),
      ) as unknown as typeof fetch,
    });
    const cloudflare = new CloudflareAiProvider({ accountId: "", apiToken: "" });

    const orchestrator = new AiProviderOrchestrator({
      primary: "groq",
      fallback: "gemini",
      providers: { groq, cloudflare, gemini },
      logFn: (msg) => logs.push(msg),
    });

    const result = await orchestrator.generateText({ prompt: secretPrompt });
    expect(result.provider).toBe("gemini");
    expect(result.text).toBe("Gemini fallback answer");

    expect(logs).toHaveLength(2);
    expect(logs[0]).toMatch(
      /provider=groq model=openai\/gpt-oss-20b durationMs=\d+ category=RATE_LIMIT status=429/,
    );
    expect(logs[1]).toMatch(
      /provider=gemini model=gemini-3\.8-flash durationMs=\d+ outcome=success/,
    );
    for (const line of logs) {
      expect(line).not.toContain(secretGroqKey);
      expect(line).not.toContain(secretGeminiKey);
      expect(line).not.toContain(secretPrompt);
    }
  });

  it("wires moderation, commentary, Ask Match, and innings summary through aiOrchestrator on primary success", async () => {
    const spy = vi.spyOn(aiOrchestrator, "generateText");

    spy.mockResolvedValueOnce({
      text: '{"allowed":true,"reason":"Clean cricket cheer"}',
      provider: "groq",
      model: "openai/gpt-oss-20b",
    });
    const mod = await new OrchestratedModerationProvider().moderate("Go India!");
    expect(mod).toEqual({ allowed: true, reason: "Clean cricket cheer" });

    spy.mockResolvedValueOnce({
      text: "Starc bowls full, Sharma drives for four!",
      provider: "groq",
      model: "openai/gpt-oss-20b",
    });
    const comm = await new OrchestratedCommentaryProvider().generate({
      ball: {
        id: "b1",
        matchId: "demo",
        inningsNumber: 1,
        sequence: 1,
        overNumber: 0,
        ballNumber: 1,
        batterRuns: 4,
        extraRuns: 0,
        extraType: "NONE",
        isWicket: false,
        wicketType: null,
        dismissedPlayer: null,
        totalRuns: 4,
        isLegalDelivery: true,
        batterName: "R. Sharma",
        bowlerName: "M. Starc",
        commentary: "Four",
        aiCommentary: null,
        commentaryStatus: "PENDING",
        commentarySource: null,
        commentaryError: null,
        createdAt: new Date().toISOString(),
      },
      innings: {
        id: "i1",
        matchId: "demo",
        inningsNumber: 1,
        battingTeam: "IND",
        bowlingTeam: "AUS",
        runs: 4,
        wickets: 0,
        legalBalls: 1,
        overs: "0.1",
        runRate: 24,
        targetRuns: null,
        isCompleted: false,
      },
    });
    expect(comm).toBe("Starc bowls full, Sharma drives for four!");

    spy.mockResolvedValueOnce({
      text: "IND are 4/0 in 0.1 overs.",
      provider: "groq",
      model: "openai/gpt-oss-20b",
    });
    const ask = await new OrchestratedAskMatchProvider().answerQuestion(
      {
        matchId: "demo",
        title: "IND vs AUS",
        venue: "Wankhede",
        format: "T20",
        status: "LIVE",
        currentInningsNumber: 1,
        activeInnings: {
          inningsNumber: 1,
          battingTeam: "IND",
          bowlingTeam: "AUS",
          runs: 4,
          wickets: 0,
          overs: "0.1",
          runRate: 24,
          targetRuns: null,
        },
        latestDelivery: null,
        totalFours: 1,
        totalSixes: 0,
        topScorers: [],
        batterScorecard: [],
        lastOverSummary: null,
      },
      "What is the current score?",
    );
    expect(ask).toBe("IND are 4/0 in 0.1 overs.");

    spy.mockResolvedValueOnce({
      text: '{"headline":"IND post 160/5","highlights":["H1","H2","H3"]}',
      provider: "groq",
      model: "openai/gpt-oss-20b",
    });
    const summary = await new OrchestratedInningsSummaryProvider().summarize({
      matchId: "demo",
      inningsNumber: 1,
      isCompleted: true,
      battingTeam: "IND",
      bowlingTeam: "AUS",
      runs: 160,
      wickets: 5,
      overs: "20.0",
      runRate: 8,
      fours: 12,
      sixes: 5,
      extras: 6,
      totalDeliveries: 120,
      topBatter: { name: "R. Sharma", runs: 64, ballsFaced: 40 },
      topBowler: { name: "M. Starc", wickets: 2, runsConceded: 30 },
    });
    expect(summary).toEqual({
      headline: "IND post 160/5",
      highlights: ["H1", "H2", "H3"],
    });
  });

  it("preserves fail-closed behavior and surfaces errors when both providers fail", async () => {
    const spy = vi.spyOn(aiOrchestrator, "generateText");

    spy.mockRejectedValue(
      new AiProviderError(
        "orchestrator",
        "UNAVAILABLE",
        "All configured AI providers failed (groq: RATE_LIMIT/429, gemini: RATE_LIMIT/429)",
        { statusCode: 503, retryable: false },
      ),
    );

    await expect(
      new OrchestratedModerationProvider().moderate("Go India!"),
    ).rejects.toMatchObject({
      statusCode: 502,
      code: "MODERATION_PROVIDER_ERROR",
    });

    await expect(
      new OrchestratedAskMatchProvider().answerQuestion(
        {
          matchId: "demo",
          title: "IND vs AUS",
          venue: "Wankhede",
          format: "T20",
          status: "LIVE",
          currentInningsNumber: 1,
          activeInnings: null,
          latestDelivery: null,
          totalFours: 0,
          totalSixes: 0,
          topScorers: [],
          batterScorecard: [],
          lastOverSummary: null,
        },
        "Score?",
      ),
    ).rejects.toMatchObject({
      statusCode: 503,
      code: "ASK_MATCH_TEMPORARILY_UNAVAILABLE",
    });
  });
});
