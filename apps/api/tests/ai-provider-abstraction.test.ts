import { describe, expect, it, vi } from "vitest";
import { AiProviderOrchestrator } from "../src/services/ai/ai-orchestrator.js";
import { AiProviderError } from "../src/services/ai/ai-provider.types.js";
import { CloudflareAiProvider } from "../src/services/ai/cloudflare.provider.js";
import { GeminiAiProvider } from "../src/services/ai/gemini.provider.js";
import { GroqAiProvider } from "../src/services/ai/groq.provider.js";

function makeJsonResponse(status: number, body: unknown, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

describe("AI Provider Abstraction (Groq, Cloudflare, Gemini, Orchestrator)", () => {
  it("returns normalized result on Groq success", async () => {
    const fetchMock = vi.fn(async () =>
      makeJsonResponse(200, {
        choices: [{ message: { content: "Groq cricket insight" } }],
      }),
    );

    const groq = new GroqAiProvider({
      apiKey: "gsk_test_secret_123",
      modelName: "openai/gpt-oss-20b",
      fetchFn: fetchMock as unknown as typeof fetch,
    });

    expect(groq.isAvailable()).toBe(true);
    const res = await groq.generateText({ prompt: "Summarize innings" });
    expect(res).toEqual({
      text: "Groq cricket insight",
      provider: "groq",
      model: "openai/gpt-oss-20b",
    });
  });

  it("returns normalized result on Cloudflare Workers AI success", async () => {
    const fetchMock = vi.fn(async () =>
      makeJsonResponse(200, {
        success: true,
        result: { response: "Cloudflare cricket insight" },
      }),
    );

    const cf = new CloudflareAiProvider({
      accountId: "cf_acc_test",
      apiToken: "cf_tok_secret_123",
      modelName: "@cf/meta/llama-3.2-3b-instruct",
      fetchFn: fetchMock as unknown as typeof fetch,
    });

    expect(cf.isAvailable()).toBe(true);
    const res = await cf.generateText({ prompt: "Summarize innings" });
    expect(res).toEqual({
      text: "Cloudflare cricket insight",
      provider: "cloudflare",
      model: "@cf/meta/llama-3.2-3b-instruct",
    });

    const cfJsonObj = new CloudflareAiProvider({
      accountId: "acc_1",
      apiToken: "cf_token",
      fetchFn: vi.fn(async () =>
        makeJsonResponse(200, {
          success: true,
          result: { response: { allowed: true, reason: "ok" } },
        }),
      ) as unknown as typeof fetch,
    });
    const jsonRes = await cfJsonObj.generateText({ prompt: "Moderate", jsonMode: true });
    expect(jsonRes.text).toBe('{"allowed":true,"reason":"ok"}');
  });

  it("falls back to secondary provider on retryable HTTP 429 or 503 failure without leaking secrets in logs", async () => {
    const logs: string[] = [];
    const secretGroqKey = "gsk_super_secret_do_not_log";
    const secretCfToken = "cf_super_secret_do_not_log";
    const sensitivePrompt = "SENSITIVE_PROMPT_TEXT";

    const groq = new GroqAiProvider({
      apiKey: secretGroqKey,
      fetchFn: vi.fn(async () =>
        makeJsonResponse(429, { error: "rate limit" }, { "retry-after": "3" }),
      ) as unknown as typeof fetch,
    });

    const cloudflare = new CloudflareAiProvider({
      accountId: "acc_1",
      apiToken: secretCfToken,
      fetchFn: vi.fn(async () =>
        makeJsonResponse(200, {
          success: true,
          result: { response: "Fallback from Cloudflare" },
        }),
      ) as unknown as typeof fetch,
    });

    const gemini = new GeminiAiProvider({ apiKey: "gem_test" });

    const orchestrator = new AiProviderOrchestrator({
      primary: "groq",
      fallback: "cloudflare",
      providers: { groq, cloudflare, gemini },
      logFn: (msg) => logs.push(msg),
    });

    const res = await orchestrator.generateText({ prompt: sensitivePrompt });
    expect(res).toEqual({
      text: "Fallback from Cloudflare",
      provider: "cloudflare",
      model: "@cf/meta/llama-3.1-8b-instruct",
    });

    expect(logs).toHaveLength(2);
    expect(logs[0]).toContain("provider=groq");
    expect(logs[0]).toContain("category=RATE_LIMIT");
    expect(logs[1]).toContain("provider=cloudflare");
    expect(logs[1]).toContain("outcome=success");
    for (const line of logs) {
      expect(line).not.toContain(secretGroqKey);
      expect(line).not.toContain(secretCfToken);
      expect(line).not.toContain(sensitivePrompt);
    }
  });

  it("throws normalized UNAVAILABLE error when both primary and fallback fail with retryable errors", async () => {
    const logs: string[] = [];
    const groq = new GroqAiProvider({
      apiKey: "gsk_test",
      fetchFn: vi.fn(async () => makeJsonResponse(503, {})) as unknown as typeof fetch,
    });
    const cloudflare = new CloudflareAiProvider({
      accountId: "acc_1",
      apiToken: "cf_test",
      fetchFn: vi.fn(async () => makeJsonResponse(502, {})) as unknown as typeof fetch,
    });
    const gemini = new GeminiAiProvider({ apiKey: "gem_test" });

    const orchestrator = new AiProviderOrchestrator({
      primary: "groq",
      fallback: "cloudflare",
      providers: { groq, cloudflare, gemini },
      logFn: (msg) => logs.push(msg),
    });

    await expect(orchestrator.generateText({ prompt: "Hello" })).rejects.toMatchObject({
      name: "AiProviderError",
      provider: "orchestrator",
      category: "UNAVAILABLE",
      statusCode: 503,
    });
    expect(logs).toHaveLength(2);
  });

  it("does not hide permanent configuration or authentication errors (missing key / HTTP 401)", async () => {
    const unconfiguredGroq = new GroqAiProvider({ apiKey: "" });
    expect(unconfiguredGroq.isAvailable()).toBe(false);

    const cloudflare = new CloudflareAiProvider({
      accountId: "acc_1",
      apiToken: "cf_test",
      fetchFn: vi.fn(async () =>
        makeJsonResponse(200, { result: { response: "Should not be reached" } }),
      ) as unknown as typeof fetch,
    });
    const gemini = new GeminiAiProvider({ apiKey: "gem_test" });

    const orchestratorMissing = new AiProviderOrchestrator({
      primary: "groq",
      fallback: "cloudflare",
      providers: { groq: unconfiguredGroq, cloudflare, gemini },
      logFn: vi.fn(),
    });

    await expect(
      orchestratorMissing.generateText({ prompt: "Hello" }),
    ).rejects.toMatchObject({
      provider: "groq",
      category: "CONFIG_ERROR",
      retryable: false,
    });

    const invalidKeyGroq = new GroqAiProvider({
      apiKey: "bad_key",
      fetchFn: vi.fn(async () => makeJsonResponse(401, {})) as unknown as typeof fetch,
    });

    const orchestratorAuth = new AiProviderOrchestrator({
      primary: "groq",
      fallback: "cloudflare",
      providers: { groq: invalidKeyGroq, cloudflare, gemini },
      logFn: vi.fn(),
    });

    await expect(orchestratorAuth.generateText({ prompt: "Hello" })).rejects.toMatchObject({
      provider: "groq",
      category: "AUTH_ERROR",
      httpStatus: 401,
      retryable: false,
    });
  });

  it("normalizes timeout errors and falls back to secondary provider", async () => {
    const timeoutErr = new Error("The operation timed out");
    timeoutErr.name = "TimeoutError";

    const groq = new GroqAiProvider({
      apiKey: "gsk_test",
      timeoutMs: 100,
      fetchFn: vi.fn(async () => {
        throw timeoutErr;
      }) as unknown as typeof fetch,
    });

    const cloudflare = new CloudflareAiProvider({
      accountId: "acc_1",
      apiToken: "cf_test",
      fetchFn: vi.fn(async () =>
        makeJsonResponse(200, { result: { response: "CF after timeout" } }),
      ) as unknown as typeof fetch,
    });
    const gemini = new GeminiAiProvider({ apiKey: "gem_test" });

    const orchestrator = new AiProviderOrchestrator({
      primary: "groq",
      fallback: "cloudflare",
      providers: { groq, cloudflare, gemini },
      logFn: vi.fn(),
    });

    const res = await orchestrator.generateText({ prompt: "Score?" });
    expect(res.provider).toBe("cloudflare");
    expect(res.text).toBe("CF after timeout");

    // Verify direct HTTP 429 Retry-After parsing on GroqAiProvider
    const rateLimitedGroq = new GroqAiProvider({
      apiKey: "gsk_test",
      fetchFn: vi.fn(async () =>
        makeJsonResponse(429, {}, { "retry-after": "7" }),
      ) as unknown as typeof fetch,
    });

    try {
      await rateLimitedGroq.generateText({ prompt: "Score?" });
      expect.unreachable("Expected AiProviderError");
    } catch (err) {
      expect(err).toBeInstanceOf(AiProviderError);
      const aiErr = err as AiProviderError;
      expect(aiErr.category).toBe("RATE_LIMIT");
      expect(aiErr.retryAfterMs).toBe(7000);
      expect(aiErr.retryable).toBe(true);
    }
  });

  it("supports ordered primary -> secondary -> tertiary fallback (groq -> cloudflare -> gemini) and reports all failures", async () => {
    const logs: string[] = [];
    const groq = new GroqAiProvider({
      apiKey: "gsk_test",
      fetchFn: vi.fn(async () => makeJsonResponse(429, {})) as unknown as typeof fetch,
    });
    const cloudflare = new CloudflareAiProvider({
      accountId: "acc_1",
      apiToken: "cf_test",
      fetchFn: vi.fn(async () => makeJsonResponse(503, {})) as unknown as typeof fetch,
    });
    const gemini = new GeminiAiProvider({
      apiKey: "gem_test",
      fetchFn: vi.fn(async () =>
        makeJsonResponse(200, {
          candidates: [{ content: { parts: [{ text: "Gemini tertiary answer" }] } }],
        }),
      ) as unknown as typeof fetch,
    });

    const orchestrator = new AiProviderOrchestrator({
      primary: "groq",
      fallbacks: ["cloudflare", "gemini"],
      providers: { groq, cloudflare, gemini },
      logFn: (msg) => logs.push(msg),
    });

    const res = await orchestrator.generateText({ prompt: "Score?" });
    expect(res).toEqual({
      text: "Gemini tertiary answer",
      provider: "gemini",
      model: "gemini-3.8-flash",
    });
    expect(logs.map((l) => l.match(/provider=(\w+)/)?.[1])).toEqual([
      "groq",
      "cloudflare",
      "gemini",
    ]);

    // When all 3 fail with retryable errors, normalized UNAVAILABLE preserves all 3 categories
    const failingGemini = new GeminiAiProvider({
      apiKey: "gem_test",
      fetchFn: vi.fn(async () => makeJsonResponse(502, {})) as unknown as typeof fetch,
    });
    const allFail = new AiProviderOrchestrator({
      primary: "groq",
      fallbacks: ["cloudflare", "gemini"],
      providers: { groq, cloudflare, gemini: failingGemini },
      logFn: vi.fn(),
    });

    await expect(allFail.generateText({ prompt: "Score?" })).rejects.toMatchObject({
      provider: "orchestrator",
      category: "UNAVAILABLE",
      statusCode: 503,
      message: expect.stringContaining("groq: RATE_LIMIT/429, cloudflare: UPSTREAM_ERROR/503, gemini: UPSTREAM_ERROR/502"),
    });
  });
});
