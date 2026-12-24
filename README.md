# Krikbuzz Live

A real-time cricket match centre built as a strict TypeScript npm workspaces monorepo. It delivers live ball-by-ball updates over native WebSockets, over-by-over fan predictions with a live leaderboard, AI-moderated fan chat, asynchronous AI ball commentary, grounded **Ask the Match** Q&A, and **Innings Summary** insights.

---

## Features

- **Live Match Centre & Simulator**: Ball-by-ball progression with legal-delivery tracking, wides/no-balls/byes/leg-byes, wickets, overs, and run rate.
- **Native WebSocket Delivery**: Real-time `ball`, `commentary`, and `chat` events over `/ws?matchId=<id>&since=<seq>` with batched sequence replay on reconnect.
- **Authentication & RBAC**: JWT authentication with `bcrypt` password hashing and `FAN` / `ADMIN` role-based authorization (`FAN` default on public signup).
- **Predictions & Live Leaderboard**: One prediction per user per over (`0-5`, `6-10`, `11+`), locked once the over begins, scored automatically (10 exact / 3 adjacent / 0 non-adjacent).
- **Moderated Fan Zone Chat**: 280-character limit, 5 messages per 10 seconds per user, and fail-closed AI moderation.
- **AI Commentary, Ask the Match & Innings Summary**: Multi-provider AI orchestration (**Groq → Cloudflare Workers AI → Gemini**) with strict database grounding and deterministic fallbacks.
- **Multi-Instance Scaling**: Redis Pub/Sub cross-instance WebSocket broadcasting and atomic Redis shared rate limiting.

---

## Technology Stack

- **Frontend (`apps/web`)**: React 19, Vite, TypeScript, Tailwind CSS, Lucide icons.
- **Backend (`apps/api`)**: Node.js (`v22+`), Express, TypeScript, Prisma ORM, native WebSocket (`ws`).
- **Database & Cache**: PostgreSQL `16+`, Redis `7+` (`ioredis`).
- **Auth & Validation**: `jsonwebtoken`, `bcrypt`, `zod`.
- **AI Providers**: Groq (`openai/gpt-oss-20b`), Cloudflare Workers AI (`@cf/meta/llama-3.1-8b-instruct`), Google Gemini (`gemini-3.8-flash` optional tertiary).
- **Shared (`packages/shared`)**: Shared TypeScript DTOs and Zod schemas.
- **Testing**: Vitest and Supertest.

---

## Local Setup

### Prerequisites

- Node.js `v22+` and npm `10+`
- PostgreSQL `16+`
- Redis `7+` (optional for single-instance local dev, required for multi-instance Pub/Sub and shared rate limiting)

### 1. Install Dependencies

```bash
npm install
```

### 2. Configure Environment Variables

Copy the example templates (never commit `.env` files):

```bash
cp .env.example .env
cp apps/api/.env.example apps/api/.env
cp apps/web/.env.example apps/web/.env
```

Update `apps/api/.env` with your local PostgreSQL, Redis, JWT, and AI provider credentials:

| Variable | Description | Default / Example |
| :--- | :--- | :--- |
| `PORT` | API server port | `4000` |
| `CLIENT_ORIGIN` | Allowed CORS origin | `http://localhost:5173` |
| `DATABASE_URL` | PostgreSQL connection string | `postgresql://postgres:postgres@localhost:5432/krikbuzz_live?schema=public` |
| `REDIS_URL` | Redis connection string | `redis://localhost:6379` |
| `JWT_SECRET` | Secret key (min 16 chars) | `replace-with-a-strong-random-secret` |
| `AI_PRIMARY_PROVIDER` | Primary AI provider | `groq` |
| `AI_FALLBACK_PROVIDER` | Secondary AI provider | `cloudflare` |
| `AI_TERTIARY_PROVIDER` | Optional tertiary provider | `gemini` |
| `GROQ_API_KEY` | Groq API key | *(empty placeholder)* |
| `GROQ_MODEL` | Groq model ID | `openai/gpt-oss-20b` |
| `CLOUDFLARE_ACCOUNT_ID` | Cloudflare account ID | *(empty placeholder)* |
| `CLOUDFLARE_API_TOKEN` | Cloudflare Workers AI token | *(empty placeholder)* |
| `CLOUDFLARE_MODEL` | Cloudflare model ID | `@cf/meta/llama-3.1-8b-instruct` |
| `GEMINI_API_KEY` | Google Gemini API key | *(empty placeholder)* |
| `GEMINI_MODEL` | Gemini model ID | `gemini-3.8-flash` |
| `VAPID_PUBLIC_KEY` | Web Push public VAPID key | *(empty placeholder)* |
| `VAPID_PRIVATE_KEY` | Web Push private VAPID key (never expose) | *(empty placeholder)* |
| `VAPID_SUBJECT` | Web Push VAPID contact URI | `mailto:admin@krikbuzz.local` |
| `ENABLE_DEMO_SIMULATOR` | Auto-start `demo` match simulator | `true` |

Generate VAPID keys for Web Push notifications:

```bash
npx web-push generate-vapid-keys
```

### 3. PostgreSQL & Redis Setup

Start Redis locally (example using Docker):

```bash
docker run -d --name krikbuzz-redis -p 6379:6379 redis:7-alpine
```

Generate Prisma Client and run migrations:

```bash
npm --workspace=@krikbuzz/api run prisma:generate
npm --workspace=@krikbuzz/api run prisma:migrate
```

### 4. Run the Application

Start both API (`http://localhost:4000`) and frontend (`http://localhost:5173`):

```bash
npm run dev
```

Or run individually:

```bash
npm run dev:api
npm run dev:web
```

---

## Authentication & Example Accounts

- **Public Signup (`POST /api/auth/signup`)**: Always creates a `FAN` account (`ADMIN` cannot be requested via public signup).
- **Example Test Request Payload (do not use real credentials in docs)**:

```json
{
  "name": "Test Fan",
  "email": "fan.example@krikbuzz.local",
  "password": "ExamplePassword123!"
}
```

- `ADMIN` accounts are provisioned via database/seed only and are required for `POST /api/matches/:id/simulate`.

---

## API Endpoints

| Method | Endpoint | Auth | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/health` | Public | Returns `{"status":"ok"}`. |
| `POST` | `/api/auth/signup` | Public | Register a `FAN` user and return JWT. |
| `POST` | `/api/auth/login` | Public | Authenticate user and return JWT. |
| `GET` | `/api/auth/me` | JWT | Return current authenticated user. |
| `GET` | `/api/matches` | Public | List matches and current innings state. |
| `GET` | `/api/matches/:id/balls?since=0` | Public | Return persisted balls with `sequence > since`. |
| `POST` | `/api/matches/:id/predictions` | JWT (`FAN`) | Submit prediction (`0-5`, `6-10`, `11+`) for upcoming over. |
| `GET` | `/api/matches/:id/predictions/me` | JWT | List current user's predictions for match. |
| `GET` | `/api/matches/:id/leaderboard` | Public | Ranked fan leaderboard for match. |
| `GET` | `/api/matches/:id/chat` | Public | Recent `APPROVED` chat messages. |
| `POST` | `/api/matches/:id/chat` | JWT (`FAN`) | Submit chat message (moderated, rate-limited). |
| `POST` | `/api/matches/:id/ask` | JWT (`FAN`) | Ask a match question grounded in DB stats. |
| `GET` | `/api/matches/:id/summary?innings=1` | Public | Innings summary with 3 grounded highlights. |
| `POST` | `/api/matches/:id/simulate` | JWT (`ADMIN`) | Trigger next simulated ball delivery. |
| `GET` | `/api/push/vapid-public-key` | JWT | Retrieve public VAPID key and configuration status. |
| `POST` | `/api/push/subscribe` | JWT | Register or update a device push subscription for a match. |
| `DELETE` | `/api/push/subscribe` | JWT | Remove an existing device push subscription. |

---

## WebSocket Contract, Heartbeat & Reliability

- **Endpoint**: `ws://localhost:4000/ws?matchId=demo&since=0`
- **Handshake**: Server emits `type: "connection.ack"` with `since`.
- **Heartbeat**: Client sends `{"type":"ping"}` every `25s` and expects `{"type":"pong"}` within `10s`; missing `pong` closes the stale socket and triggers reconnection. Heartbeat frames are never persisted, broadcast, or counted toward `seq`.
- **Replay & Live Buffering**: Server replays persisted deliveries where `sequence > since` in batches of `250`, buffers concurrent live events during replay (capped at `1,000` events per replaying client), deduplicates by `seq`, and streams live events in ascending order.
- **Backpressure**: Slow clients exceeding `512 KB` in `ws.bufferedAmount` are disconnected (`1008`) without blocking healthy clients.
- **Frontend Reconnect**: Exponential backoff (`1s → 8s`) with randomized jitter (`75%–100%`), `online` and `visibilitychange` recovery, and `lastSeqRef` deduplication.
- **Redis Recovery**: `RedisPubSubBus` restores `connected` state and pattern subscriptions automatically after initial unavailability or mid-stream Redis disconnect; local delivery continues during outages.
- **Event Types**:
  - `type: "ball"` with integer `seq` and `payload: { ball, innings }`
  - `type: "commentary"` with `seq`, `commentary`, `status`, and `source` (`"AI"` | `"FALLBACK"`)
  - `type: "chat"` with `payload: { message }`
  - `type: "pong"` (client-only heartbeat reply)

---

## Cricket Scoring, Voice Ask the Match, Predictions & AI

- **Cricket Scoring Accuracy**:
  - **Strike Rotation**: Replays the current innings cycle to track striker/non-striker across odd/even batter runs, byes/leg-byes, end-of-over rotation, and striker/non-striker dismissals.
  - **Extras & Bowler Figures**: Byes and leg-byes advance legal balls and team score without charging batter runs or bowler conceded runs; wides and no-balls do not advance legal balls and count against the bowler. `run_out` dismissals are excluded from bowler wickets.
  - **Match Lifecycle**: `demo` loops continuously across innings while preserving monotonic `sequence` numbers; non-demo matches set `targetRuns = innings1.runs + 1` for innings 2 and transition to `COMPLETED` once innings 2 finishes.
- **Voice Ask the Match**:
  - Uses the browser **Web Speech API** (`SpeechRecognition` / `webkitSpeechRecognition`, default `en-IN`) triggered only on explicit user click, placing recognized speech into an editable input before submitting to `POST /api/matches/:id/ask`.
  - Uses browser `speechSynthesis` for **Read Aloud**, **Replay**, and **Stop Speaking** on API-returned answers only.
  - Falls back cleanly to text-only Ask the Match when speech recognition or synthesis is unsupported; microphone capture is browser-only (Chromium/Edge support `SpeechRecognition`; Firefox/some WebViews fall back to text).
- **Predictions**: Valid buckets are `"0-5"`, `"6-10"`, `"11+"`. Duplicate `(userId, matchId, inningsNumber, overNumber)` submissions return HTTP `409`. Predictions lock when the first ball of the target over is persisted. Scoring: `10` pts (exact), `3` pts (adjacent), `0` pts (non-adjacent).
- **Chat Moderation & Rate Limits**: Messages are limited to `280` characters and `5` messages per `10` seconds per user (HTTP `429`). AI moderation fails closed: rejected messages return HTTP `422` and are never broadcast.
- **AI Provider Failover**: Requests route through `AiProviderOrchestrator` (**Groq → Cloudflare Workers AI → optional Gemini**). On `RATE_LIMIT` (`429`), `TIMEOUT`, or `5xx` upstream errors, the orchestrator fails over cleanly without exposing secrets. Commentary and Innings Summary fall back to deterministic database-grounded output (`source: "FALLBACK"`) if all AI providers are unavailable.

---

## Wicket Push Notifications & Offline PWA

- **Wicket Push Notifications (Phase 9A)**:
  - Uses VAPID Web Push (`web-push`) triggered asynchronously after a wicket delivery (`isWicket: true`) is committed to PostgreSQL. Non-wicket deliveries do not trigger push notifications.
  - Supports multiple device subscriptions per authenticated user via `POST /api/push/subscribe` and `DELETE /api/push/subscribe`.
  - Browser permission (`Notification.requestPermission()`) is requested only after an explicit click on **Enable Wicket Alerts**; if denied or unsupported, the UI explains the state and never re-prompts automatically.
  - Clicking a wicket notification focuses or opens the match view (`/?matchId=<id>&section=live`).
- **Offline PWA Scorecard & Cached AI (Phase 9B)**:
  - Includes a web app manifest (`/manifest.webmanifest`), PNG icons (`192x192`, `512x512`), and a service worker (`/sw.js`) using versioned cache `krikbuzz-static-v1` so the app is installable on supported browsers.
  - Caches the app shell and static assets only; never caches `/api/` responses, `/ws` traffic, `POST` requests, auth tokens, or private user data.
  - Persists the latest public match scorecard, recent deliveries, previously generated AI commentary, and innings summary (with 3 highlights) locally with stale-overwrite protection.
  - **Offline Limitations**: Offline mode displays a clear **Offline mode** banner with the last successful update timestamp and labels cached commentary/summary as *previously generated*. Live WebSocket updates are unavailable offline, and **Ask the Match** is disabled offline without generating fake AI answers. When connectivity returns, cached scorecard and AI data refresh automatically.

---

## Build, Typecheck, Tests & Load Test

```bash
npm run build
npm run typecheck
npm test
node apps/api/scripts/load-test-ws.mjs
```

- **Verified Suite**: `17/17` Vitest files (`75/75` tests) covering auth, cricket scoring, strike rotation, bowler stats, WebSocket replay/backpressure/heartbeat, frontend reconnect, Redis Pub/Sub & recovery, predictions, moderated chat, AI commentary, Ask Match, innings summary, Voice Ask helpers, push notifications (mocked transport), and offline PWA caching.
- **Push Testing & Limitations**: Automated tests in `apps/api/tests/push-notifications.test.ts` use a mocked `PushTransport` to verify single-delivery dispatch, deduplication, and `410` cleanup, while live API tests verified PostgreSQL `PushSubscription` persistence. Real browser FCM push delivery requires granting Chrome's native permission dialog in an interactive browser session.
- **Load Test Scope**: `load-test-ws.mjs` and the integrated multi-instance test verified `50` concurrent local WebSocket clients (`maxLatencyMs <= 46 ms`, `0` missing/duplicate/out-of-order events); this validates 50-client local behavior, not 100k-user scale.
