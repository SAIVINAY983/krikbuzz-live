# Krikbuzz Live

A real-time cricket match centre built as a strict TypeScript npm workspaces monorepo (`apps/web`, `apps/api`, `packages/shared`). It delivers live ball-by-ball updates over native WebSockets (`ws`), over-by-over fan predictions with a live leaderboard, AI-moderated fan chat, asynchronous AI ball commentary, grounded **Ask the Match** Q&A, **Innings Summary** insights, **Voice Ask the Match**, **Wicket Push Notifications**, and **Offline PWA** support.

---

## Live Deployments

- **Frontend (Vercel):** https://krikbuzz-live-livid.vercel.app
- **Backend API (Render):** https://krikbuzz-live-api-m0w2.onrender.com
- **Health Check:** https://krikbuzz-live-api-m0w2.onrender.com/api/health
- **Live WebSocket:** `wss://krikbuzz-live-api-m0w2.onrender.com/ws?matchId=demo&since=0`

> **Note:** The public demo runs on free-tier hosting (Vercel Hobby + Render Free + Neon `development` branch + Upstash Redis). Render Free spins down after ~15 minutes of inactivity and may take ~30–50 seconds to wake on the first request.

---

## Features & Verification Status

| Feature | Local Status | Production Status | Notes |
| :--- | :--- | :--- | :--- |
| **Live Match Centre & Simulator** | Implemented & Tested | Verified Live | 3s delivery cadence, legal balls, wides/no-balls/byes/leg-byes, wickets, overs, CRR |
| **Native WebSocket Feed & Replay** | Implemented & Tested | Verified Live | `/ws?matchId=demo&since=<seq>`, `250`-row batched replay, `25s`/`10s` ping/pong heartbeat |
| **Auth & RBAC (`FAN` / `ADMIN`)** | Implemented & Tested | Verified Live (`FAN`) | `bcrypt` hashing, JWT Bearer auth, public signup locked to `FAN` |
| **Predictions & Live Leaderboard** | Implemented & Tested | Verified Live | `0-5`, `6-10`, `11+`, over-start locking, transactional `10`/`3`/`0` pt scoring |
| **Moderated Fan Zone Chat** | Implemented & Tested | Verified Live | `280`-char max, `5` msgs / `10s` rate limit (`429`), AI moderation (`422`), fail-closed |
| **AI Commentary & Innings Summary** | Implemented & Tested | Verified Live | Async paced queue, `Groq → Cloudflare → Gemini` failover, deterministic `FALLBACK` |
| **Ask the Match (+ Voice Input/TTS)** | Implemented & Tested | Verified Live (Text) | Grounded in latest DB cycle; browser `SpeechRecognition` (`en-IN`) + `speechSynthesis` |
| **Redis Pub/Sub & Rate Limiting** | Implemented & Tested | Connected (1 Instance) | Upstash `rediss://` connected on Render; 2-instance Pub/Sub tested locally in Vitest |
| **Wicket Push Notifications (PWA)** | Implemented & Tested | Not E2E Verified in Prod | VAPID Web Push + `PushSubscription` persistence + `410` cleanup (tested locally) |
| **Offline PWA Scorecard & AI Cache** | Implemented & Tested | Verified Assets | `/sw.js` (`krikbuzz-static-v2`), offline banner, cached commentary/summary |

---

## Technology Stack

- **Frontend (`apps/web`):** React 19, Vite 6, TypeScript, Tailwind CSS v4, Lucide icons.
- **Backend (`apps/api`):** Node.js (`v22+`), Express, TypeScript, Prisma ORM (`6.19.3`), native WebSocket (`ws`).
- **Database & Cache:** PostgreSQL (`16+` / Neon Serverless Postgres in production), Redis (`ioredis` / Upstash TLS `rediss://` in production).
- **Auth & Validation:** `jsonwebtoken`, `bcrypt`, `zod`.
- **AI Providers:** Groq (`openai/gpt-oss-20b`), Cloudflare Workers AI (`@cf/meta/llama-3.1-8b-instruct`), Google Gemini (`gemini-3.8-flash` optional tertiary).
- **Shared (`packages/shared`):** Shared TypeScript DTOs and Zod validation schemas.
- **Testing:** Vitest and Supertest.

---

## Local Setup

### Prerequisites

- Node.js `v22+` and npm `10+`
- PostgreSQL `16+` (or Neon PostgreSQL)
- Redis `7+` (optional for single-instance local dev; required for multi-instance Pub/Sub and shared rate limiting)

### 1. Install Dependencies

```bash
npm install
```

### 2. Environment Templates (`.env.example`)

Copy the template files before running locally (never commit `.env` files — they are excluded by `.gitignore`):

```bash
cp .env.example .env
cp apps/api/.env.example apps/api/.env
cp apps/web/.env.example apps/web/.env
```

#### Backend Environment Variables (`apps/api/.env`)

| Variable | Required | Description | Example / Default |
| :--- | :--- | :--- | :--- |
| `NODE_ENV` | Yes | Runtime environment (`development`, `test`, `production`) | `development` |
| `PORT` | Optional | API HTTP/WS port | `4000` |
| `CLIENT_ORIGIN` | Yes | Allowed CORS origin (frontend URL) | `http://localhost:5173` |
| `DATABASE_URL` | Yes | Pooled PostgreSQL connection string (`sslmode=require` on Neon) | `postgresql://postgres:postgres@localhost:5432/krikbuzz_live?schema=public` |
| `DIRECT_URL` | Yes (Neon) | Direct PostgreSQL connection string for `prisma migrate` | `postgresql://postgres:postgres@localhost:5432/krikbuzz_live?schema=public` |
| `JWT_SECRET` | Yes | JWT signing secret (min 16 chars) | `replace-with-a-strong-random-secret` |
| `JWT_EXPIRES_IN` | Optional | JWT lifetime | `7d` |
| `BCRYPT_SALT_ROUNDS` | Optional | `bcrypt` cost factor (`4`–`15`) | `12` |
| `REDIS_URL` | Optional | Redis TCP URL (`redis://` local or `rediss://` TLS); omits for single-instance local fallback | `redis://localhost:6379` |
| `ENABLE_DEMO_SIMULATOR` | Optional | Auto-start `demo` match loop (`true` on **1** instance only) | `true` |
| `AI_PRIMARY_PROVIDER` | Optional | Primary AI provider (`groq`, `cloudflare`, `gemini`) | `groq` |
| `AI_FALLBACK_PROVIDER` | Optional | Secondary AI provider | `cloudflare` |
| `AI_TERTIARY_PROVIDER` | Optional | Optional tertiary AI provider | `gemini` |
| `GROQ_API_KEY` | AI Feature | Groq API key | *(empty placeholder)* |
| `GROQ_MODEL` | Optional | Groq model ID | `openai/gpt-oss-20b` |
| `CLOUDFLARE_ACCOUNT_ID` | AI Feature | Cloudflare account ID | *(empty placeholder)* |
| `CLOUDFLARE_API_TOKEN` | AI Feature | Cloudflare Workers AI token | *(empty placeholder)* |
| `CLOUDFLARE_MODEL` | Optional | Cloudflare model ID | `@cf/meta/llama-3.1-8b-instruct` |
| `GEMINI_API_KEY` | AI Feature | Google Gemini API key (optional tertiary) | `replace-with-your-gemini-api-key` |
| `GEMINI_MODEL` | Optional | Gemini model ID | `gemini-3.8-flash` |
| `AI_REQUEST_TIMEOUT_MS` | Optional | Default AI request timeout (ms) | `25000` |
| `COMMENTARY_MIN_INTERVAL_MS` | Optional | Minimum interval between commentary jobs (ms) | `4500` |
| `COMMENTARY_MAX_RETRIES` | Optional | Max commentary retry attempts on `429`/`503` | `3` |
| `COMMENTARY_RETRY_BASE_MS` | Optional | Base exponential backoff delay (ms) | `1500` |
| `COMMENTARY_TIMEOUT_MS` | Optional | Commentary request timeout (ms) | `25000` |
| `ASK_MATCH_TIMEOUT_MS` | Optional | Ask the Match timeout (ms) | `25000` |
| `VAPID_PUBLIC_KEY` | Push Feature | Web Push public VAPID key | *(empty placeholder)* |
| `VAPID_PRIVATE_KEY` | Push Feature | Web Push private VAPID key | *(empty placeholder)* |
| `VAPID_SUBJECT` | Push Feature | Web Push contact URI | `mailto:admin@krikbuzz.local` |

#### Frontend Environment Variables (`apps/web/.env`)

| Variable | Required | Description | Example / Default |
| :--- | :--- | :--- | :--- |
| `VITE_API_BASE_URL` | Prod / Cross-origin | Backend REST API base URL | `http://localhost:4000` |
| `VITE_WS_BASE_URL` | Prod / Cross-origin | Backend WebSocket base URL (`wss://` in prod) | `ws://localhost:4000` |

Generate VAPID keys if enabling push notifications:

```bash
npx web-push generate-vapid-keys
```

### 3. Database & Redis Setup

Start Redis locally (optional for single-instance dev):

```bash
docker run -d --name krikbuzz-redis -p 6379:6379 redis:7-alpine
```

Generate Prisma Client and apply migrations:

```bash
npm --workspace=@krikbuzz/api run prisma:generate
npm --workspace=@krikbuzz/api run prisma:migrate
```

For non-interactive/production or Neon migrations (never use `migrate reset` or `db push` on shared DBs):

```bash
npm --workspace=@krikbuzz/api exec -- prisma migrate deploy
```

### 4. Run the Application

```bash
npm run dev
```

Or run individually:

```bash
npm run dev:api   # http://localhost:4000
npm run dev:web   # http://localhost:5173
```

---

## Safe Local `FAN` / `ADMIN` Provisioning & Test Login

- **Public `FAN` Signup (`POST /api/auth/signup`):** Always creates a `FAN` account (`ADMIN` cannot be requested via public signup; any client-supplied `role` is ignored).
- **Test `FAN` Signup & Login Example (safe placeholder values only):**

```bash
# 1. Register a local FAN test user
curl -X POST http://localhost:4000/api/auth/signup \
  -H "Content-Type: application/json" \
  -d '{"name":"Example Fan","email":"fan.example@krikbuzz.local","password":"ExamplePassword123!"}'

# 2. Log in to obtain a Bearer JWT
curl -X POST http://localhost:4000/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"fan.example@krikbuzz.local","password":"ExamplePassword123!"}'
```

- **Local `ADMIN` Provisioning (for testing `POST /api/matches/:id/simulate`):** No default `ADMIN` credentials are hardcoded or committed. To test `ADMIN`-only routes locally, sign up a user via `/api/auth/signup` and promote that local user in your database (or Prisma Studio) by setting `role = 'ADMIN'` on that `User` row, then log in via `POST /api/auth/login`.

---

## REST API Endpoints

| Method | Endpoint | Auth | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/health` | Public | Returns `{"status":"ok"}` (`200`). |
| `POST` | `/api/auth/signup` | Public | Register a `FAN` user and return `{ token, user }`. |
| `POST` | `/api/auth/login` | Public | Authenticate user and return `{ token, user }`. |
| `GET` | `/api/auth/me` | JWT | Return current authenticated user (`{ user }`). |
| `GET` | `/api/matches` | Public | List matches and current innings state (`{ matches }`). |
| `GET` | `/api/matches/:id/balls?since=0` | Public | Return persisted balls with `sequence > since` in ascending order. |
| `POST` | `/api/matches/:id/predictions` | JWT (`FAN`) | Submit prediction (`0-5`, `6-10`, `11+`) for an upcoming over. |
| `GET` | `/api/matches/:id/predictions/me` | JWT | List current user's predictions for the match. |
| `GET` | `/api/matches/:id/leaderboard` | Public | Ranked fan leaderboard (`{ matchId, entries }`). |
| `GET` | `/api/matches/:id/chat` | Public | Recent `APPROVED` chat messages. |
| `POST` | `/api/matches/:id/chat` | JWT (`FAN`) | Submit chat message (`429` rate limit, `422` moderation reject). |
| `POST` | `/api/matches/:id/ask` | JWT (`FAN`) | Ask a match question grounded in DB stats (`{ answer }`). |
| `GET` | `/api/matches/:id/summary?innings=1` | Public | Innings summary with 3 grounded highlights. |
| `POST` | `/api/matches/:id/simulate` | JWT (`ADMIN`) | Trigger next simulated ball delivery (`401`/`403` otherwise). |
| `GET` | `/api/push/vapid-public-key` | JWT | Retrieve public VAPID key and configuration status. |
| `POST` | `/api/push/subscribe` | JWT | Register or update a device push subscription. |
| `DELETE` | `/api/push/subscribe` | JWT | Remove an existing device push subscription. |

---

## WebSocket Contract, Heartbeat & Reliability

- **Endpoint:** `/ws?matchId=<id>&since=<seq>` (e.g., `/ws?matchId=demo&since=0`)
- **Handshake:** Server sends `type: "connection.ack"` with `seq: since`.
- **Ball Events:** Every delivery event uses `type: "ball"` with an integer `seq` field and `payload: { ball, innings }`.
- **Heartbeat:** Client sends `{"type":"ping"}` every `25s` and expects `{"type":"pong"}` within `10s`; missing `pong` triggers reconnect with jittered exponential backoff (`1s–8s`) and `online`/`visibilitychange` recovery.
- **Replay & Buffering:** Server replays persisted deliveries (`sequence > since`) in batches of `250`, buffers concurrent live events during replay (capped at `1,000` events), deduplicates by `seq`, and streams live events in ascending order. Slow clients exceeding `512 KB` in `ws.bufferedAmount` are disconnected (`1008`).
- **Frontend Rollover & Stale-Message Protection:** `ws-reconnect.ts` isolates demo match rollovers (`Innings 2 → Innings 1` or sequence restart at `0.1`) and discards delayed old-cycle or out-of-order deliveries so the feed and reconnect cursor remain consistent.

---

## Domain Rules & Features

- **Cricket Scoring:** Legal balls advance overs (`0.1`–`0.6`); wides and no-balls add penalty extras without advancing legal balls; byes and leg-byes advance legal balls and team total without charging batter or bowler runs; `run_out` dismissals are excluded from bowler wickets. `demo` loops continuously while non-demo matches set `targetRuns = innings1.runs + 1` and complete after innings 2.
- **Predictions & Leaderboard:** Valid buckets are `"0-5"`, `"6-10"`, `"11+"`. Unique `(userId, matchId, inningsNumber, overNumber)` rejects duplicates with HTTP `409`. Predictions lock inside a database transaction once the target over begins. Completed overs award `10` pts (exact), `3` pts (adjacent), or `0` pts (non-adjacent) exactly once (`points: null -> pts`).
- **Fan Chat & Moderation:** Messages are capped at `280` characters and `5` messages per `10` seconds per user (`429`). AI moderation fails closed: abusive/hateful/threatening messages return HTTP `422` and are never broadcast or saved as approved; AI outage returns `502`/`503`.
- **AI Commentary & Ask the Match:** Commentary runs asynchronously in a paced queue (`COMMENTARY_MIN_INTERVAL_MS`) so live ball persistence and WebSocket delivery are never blocked, falling back to deterministic DB-grounded commentary (`source: "FALLBACK"`). Ask the Match builds context strictly from the latest innings cycle in PostgreSQL, refuses unrelated questions, and returns `503` rather than inventing statistics if AI is unavailable.
- **Voice Ask, Push Notifications & Offline PWA:**
  - **Voice Ask:** Web Speech API (`SpeechRecognition` / `webkitSpeechRecognition`, `en-IN`) starts only on user click, populates an editable input, and uses `speechSynthesis` (**Read Aloud**, **Replay**, **Stop Speaking**) on API answers only. Falls back to text-only when unsupported.
  - **Wicket Push:** VAPID Web Push triggers asynchronously only on persisted `isWicket: true` deliveries, deduplicates via `PushNotificationLog`, and deletes expired `404`/`410` subscriptions.
  - **Offline PWA:** Service worker (`/sw.js`, cache `krikbuzz-static-v2`) caches static app-shell assets only (skipping `/api/`, `/ws`, and Vite dev modules). `offline-scorecard.ts` caches public scorecard + latest completed AI commentary/summary with stale-overwrite protection and disables Ask the Match offline.

---

## AI Usage Log

| Feature | Service File | Primary Provider & Model | Fallback Chain | Guardrails & Fallback Behavior |
| :--- | :--- | :--- | :--- | :--- |
| **Chat Moderation** | `apps/api/src/services/moderation.service.ts` | Groq (`openai/gpt-oss-20b`) | Cloudflare (`@cf/meta/llama-3.1-8b-instruct`) → optional Gemini (`gemini-3.8-flash`) | Strict JSON classification; **fail-closed** (`422` reject, `502`/`503` on provider failure) |
| **Ball Commentary** | `apps/api/src/services/commentary.service.ts` | Groq (`openai/gpt-oss-20b`) | Cloudflare → optional Gemini | Paced async queue with retry/backoff (`429`/`503`); deterministic `FALLBACK` text on outage |
| **Ask the Match** | `apps/api/src/services/ask-match.service.ts` | Groq (`openai/gpt-oss-20b`) | Cloudflare → optional Gemini | Scoped strictly to latest DB innings cycle; refuses off-topic queries; `503` on outage (no fabricated stats) |
| **Innings Summary** | `apps/api/src/services/innings-summary.service.ts` | Groq (`openai/gpt-oss-20b`) | Cloudflare → optional Gemini | Core stats computed deterministically in SQL/TS; AI polishes 3 highlights on `COMPLETED` innings, else deterministic `FALLBACK` |

---

## Build, Typecheck & Automated Tests

```bash
npm run build
npm run typecheck
npm test
```

- **`npm run build`:** **PASS** (`@krikbuzz/shared`, `@krikbuzz/api`, `@krikbuzz/web` built cleanly).
- **`npm run typecheck`:** **PASS** (`0` TypeScript errors across all 3 workspaces).
- **`npm test`:** **PASS** (**`17/17` Vitest test files, `78/78` tests passed, `0` failures**), covering auth, cricket scoring, strike rotation, bowler stats, WebSocket replay/backpressure/heartbeat, frontend reconnect/rollover/history, Redis Pub/Sub & recovery, predictions, moderated chat, AI commentary, Ask Match, innings summary, Voice Ask helpers, push notifications (mocked transport), and offline PWA caching.

---

## Production Testing Evidence

Verified against `https://krikbuzz-live-livid.vercel.app` and `https://krikbuzz-live-api-m0w2.onrender.com` (Neon `development` + Upstash Redis):

- **End-to-End Browser Flow:** Verified `/` landing page, `/?view=match` live scoreboard updates without refresh, FAN login, prediction submission + settlement, Live Leaderboard, Fan Zone chat, Ask the Match (`0` console/CORS/WS errors).
- **50-Client Production WebSocket Acceptance Test (`since=2320`):**
  - `50/50` simultaneous clients connected (`connection.ack`).
  - `10` new live deliveries (`seq 2321–2330`) → **`500/500`** deliveries received, **`0` missing**, **`0` duplicates**, **`0` out-of-order**.
  - **Client fan-out spread latency:** `p50 = 22 ms`, **`p95 = 524 ms`**, `p99 = 686 ms`, **`max = 753 ms`** (`0` deliveries `> 1,000 ms`).
  - **5-client reconnect replay (`since=2330 → 2334`):** All `5` clients recovered `4/4` missed balls in order (`0` missing, `0` duplicates, `101–535 ms`).
- **Upstash Redis:** Verified `Redis Pub/Sub connected` on the deployed Render instance.

---

## Known Limitations & Trade-Offs

- **Fan-Out Spread vs. End-to-End Latency:** Production fan-out spread across 50 clients is `<= 753 ms`, whereas client-observed `recvTs - ball.createdAt` (`p50 = 1,569 ms`, `max = 4,225 ms`) includes cross-continent WAN RTT, Render Free container scheduling, and client/server clock offset, so strict `< 1,000 ms` end-to-end WAN latency is not claimed.
- **Cold `50× since=0` Replay Load:** Connecting 50 clients simultaneously at `since=0` when >1,000 historical balls exist saturates a single Render Free (`0.1 CPU`) instance. Production clients should connect using a recent sequence cursor (`since=<latestSeq>`).
- **Single-Instance Production Scope:** Production currently runs **1** Render Free instance (`ENABLE_DEMO_SIMULATOR=true`). Multi-instance Redis Pub/Sub is verified in automated Vitest tests, not across two live Render nodes; scaling beyond 1 API instance requires setting `ENABLE_DEMO_SIMULATOR=false` on additional instances (no distributed simulator leader lock is implemented).
- **Render Free Spin-Down & Browser Voice/Push:** Render Free spins down after ~15 minutes of inactivity; browser `SpeechRecognition` is limited to supporting browsers (Chromium/Edge); Web Push requires explicit browser permission.
