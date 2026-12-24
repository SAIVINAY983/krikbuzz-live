import { randomUUID } from "node:crypto";
import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

const currentDir = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(currentDir, "../../.env") });
dotenv.config({ path: path.resolve(currentDir, "../../../../.env") });

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(4000),
  CLIENT_ORIGIN: z.string().url().default("http://localhost:5173"),
  DATABASE_URL: z.string().min(1).optional(),
  JWT_SECRET: z.string().min(16).optional(),
  JWT_EXPIRES_IN: z.string().min(1).default("7d"),
  BCRYPT_SALT_ROUNDS: z.coerce.number().int().min(4).max(15).default(12),
  GEMINI_API_KEY: z.string().min(1).optional(),
  GEMINI_MODEL: z.string().min(1).default("gemini-3.8-flash"),
  AI_PRIMARY_PROVIDER: z.enum(["groq", "cloudflare", "gemini"]).default("groq"),
  AI_FALLBACK_PROVIDER: z.enum(["groq", "cloudflare", "gemini"]).default("cloudflare"),
  AI_TERTIARY_PROVIDER: z.enum(["groq", "cloudflare", "gemini"]).optional(),
  GROQ_API_KEY: z.string().optional().transform((v) => (v && v.trim().length > 0 ? v.trim() : undefined)),
  GROQ_MODEL: z.string().min(1).default("openai/gpt-oss-20b"),
  CLOUDFLARE_ACCOUNT_ID: z.string().optional().transform((v) => (v && v.trim().length > 0 ? v.trim() : undefined)),
  CLOUDFLARE_API_TOKEN: z.string().optional().transform((v) => (v && v.trim().length > 0 ? v.trim() : undefined)),
  CLOUDFLARE_MODEL: z.string().min(1).default("@cf/meta/llama-3.1-8b-instruct"),
  AI_REQUEST_TIMEOUT_MS: z.coerce.number().int().min(1000).default(25000),
  COMMENTARY_MIN_INTERVAL_MS: z.coerce.number().int().min(0).default(4500),
  COMMENTARY_MAX_RETRIES: z.coerce.number().int().min(0).max(10).default(3),
  COMMENTARY_RETRY_BASE_MS: z.coerce.number().int().min(100).default(1500),
  COMMENTARY_TIMEOUT_MS: z.coerce.number().int().min(1000).default(25000),
  ASK_MATCH_TIMEOUT_MS: z.coerce.number().int().min(1000).default(25000),
  REDIS_URL: z.string().min(1).optional(),
  VAPID_PUBLIC_KEY: z.string().optional().transform((v) => (v && v.trim().length > 0 ? v.trim() : undefined)),
  VAPID_PRIVATE_KEY: z.string().optional().transform((v) => (v && v.trim().length > 0 ? v.trim() : undefined)),
  VAPID_SUBJECT: z.string().min(1).default("mailto:admin@krikbuzz.local"),
  INSTANCE_ID: z.string().min(1).default(() => randomUUID()),
  ENABLE_DEMO_SIMULATOR: z
    .enum(["true", "false"])
    .default("true")
    .transform((v) => v === "true"),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error("Invalid environment configuration:", parsed.error.flatten().fieldErrors);
  throw new Error("Invalid environment configuration");
}

export const env = parsed.data;
