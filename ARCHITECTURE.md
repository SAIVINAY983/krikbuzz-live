# Krikbuzz Live — Architecture

## 1. High-Level System Architecture

```mermaid
flowchart LR
  User["Browser / PWA Client"] -->|"HTTPS"| Web["Vercel: apps/web (React 19 + Vite)"]
  Web -->|"REST /api/*"| Api["Render: apps/api (Express + Prisma)"]
  Web <-->|"WebSocket /ws + ping/pong"| Ws["WebSocket Server & MatchWsHub"]
  Sw["Service Worker (/sw.js v2) + Offline Store"] <--> Web
  Api -->|"Prisma (Pooled + Direct)"| Neon[("Neon PostgreSQL")]
  Api -->|"ioredis (TLS rediss://)"| Redis[("Upstash Redis (Pub/Sub + Rate Limits)")]
  Ws <--> Redis
  Api -->|"Async Wicket Push (VAPID)"| Push["Web Push"]
  Push --> Sw
  Api --> Orch["AiProviderOrchestrator"]
  Orch -->|"1. Primary"| Groq["Groq (openai/gpt-oss-20b)"]
  Orch -->|"2. Secondary"| Cf["Cloudflare Workers AI (@cf/meta/llama-3.1-8b-instruct)"]
  Orch -->|"3. Optional Tertiary"| Gem["Google Gemini (gemini-3.8-flash)"]
```

---

## 2. Monorepo Package Structure

- **`apps/web` (`@krikbuzz/web`):** React 19 + Vite 6 + Tailwind CSS v4 frontend, URL/history sync (`view-history.ts`), WebSocket reconnect & rollover manager (`ws-reconnect.ts`), offline PWA (`sw.js`, `offline-scorecard.ts`), and Voice Ask (`voice.ts`).
- **`apps/api` (`@krikbuzz/api`):** Express REST API, JWT/bcrypt auth & RBAC middleware, Prisma ORM (`prisma/schema.prisma`), cricket engine & simulator, native `ws` server & `MatchWsHub`, `RedisPubSubBus`, sliding-window rate limiters, AI provider orchestrator, and Web Push service.
- **`packages/shared` (`@krikbuzz/shared`):** Shared TypeScript DTOs, WebSocket message types, and Zod validation schemas shared between `apps/api` and `apps/web`.

---

## 3. Database Entity Relationship Diagram (Prisma)

```mermaid
erDiagram
  User ||--o{ Prediction : submits
  User ||--o{ ChatMessage : sends
  User ||--o{ PushSubscription : registers
  Match ||--o{ Innings : has
  Match ||--o{ BallDelivery : records
  Match ||--o{ Prediction : receives
  Match ||--o{ ChatMessage : hosts
  Match ||--o{ MatchEvent : logs
  Match ||--o{ PushSubscription : notifies
  Match ||--o{ PushNotificationLog : deduplicates
```

- **`User`** (`role`: `FAN` | `ADMIN`): Unique `email`, `passwordHash` (`bcrypt`).
- **`Innings`**: Unique `(matchId, inningsNumber)`.
- **`BallDelivery`**: Unique `(matchId, sequence)` guarantees strictly monotonic, duplicate-free sequence numbers per match, plus `commentaryStatus`, `commentarySource`, `aiCommentary`, and `commentaryAttempts`.
- **`Prediction`**: Unique `(userId, matchId, inningsNumber, overNumber)` enforces one prediction per user per over even under concurrent submissions.
- **`PushSubscription` & `PushNotificationLog`**: Unique `endpoint` on `PushSubscription`; unique `(matchId, inningsNumber, sequence)` on `PushNotificationLog`.

---

## 4. Authentication & Authorization Flow

1. **Public Signup (`POST /api/auth/signup`):** Validates input with `signupSchema`, hashes password with `bcrypt` (`BCRYPT_SALT_ROUNDS`), and forces `role: "FAN"` server-side regardless of any client-supplied fields.
2. **Login (`POST /api/auth/login`):** Verifies `bcrypt` hash and returns `{ token, user }` (omitting `passwordHash`).
3. **Middleware (`auth.middleware.ts`):** `authenticateJwt` verifies `Authorization: Bearer <token>` and attaches `req.user`; `requireRole("FAN" | "ADMIN")` enforces role authorization (`401` unauthenticated, `403` wrong role).

---

## 5. WebSocket Live Delivery, Reconnect & Replay Flow

```mermaid
sequenceDiagram
  participant C as Client (ws-reconnect.ts)
  participant WS as ws-server.ts
  participant Hub as MatchWsHub
  participant DB as PostgreSQL (Prisma)
  participant R as Redis Pub/Sub

  C->>WS: Connect /ws?matchId=demo&since=N
  WS->>Hub: registerReplayingClient(ws, matchId, N)
  WS->>C: connection.ack (seq: N)
  loop Batches of 250 rows
    WS->>DB: SELECT BallDelivery WHERE sequence > N ORDER BY sequence ASC
    WS->>C: type: "ball", seq: k
  end
  Note over Hub: Concurrent live events buffered (max 1,000)
  WS->>Hub: finishReplay(client, cursorSeq)
  Hub->>C: Flush buffered events > cursorSeq, switch to live
  C->>WS: {"type":"ping"} (every 25s)
  WS->>C: {"type":"pong"} (10s timeout on client)
  Hub-->>R: Publish RedisMatchEnvelope (ball / commentary / chat)
```

- **Backpressure:** Clients exceeding `512 KB` in `ws.bufferedAmount` are disconnected (`1008`) without blocking healthy clients.
- **Client Resilience (`ws-reconnect.ts`):** Jittered exponential backoff (`1s–8s`), `25s`/`10s` heartbeat, `online`/`visibilitychange` recovery, `isNewMatchCycle` rollover isolation, and `isStaleOrOutOfOrderBall` rejection of delayed old-cycle/out-of-order deliveries.

---

## 6. Redis Pub/Sub Architecture & Fallback

- **`RedisPubSubBus` (`apps/api/src/lib/redis-pubsub.ts`):** Uses dual `ioredis` clients (`pub` and `sub`) over `REDIS_URL` (`rediss://` TLS in production), subscribing to `krikbuzz:match:*` on `ready` and automatically re-subscribing on reconnect.
- **Deduplication:** `MatchWsHub` tracks bounded `seenEventIds` (`MAX_SEEN_EVENT_IDS = 2000`) and skips events originating from the same `INSTANCE_ID` (`originInstanceId`).
- **Graceful Local Fallback:** If `REDIS_URL` is unset or Redis disconnects, `MatchWsHub` dispatches locally in-process and `SlidingWindowRateLimiter` (`apps/api/src/utils/rate-limiter.ts`) falls back to an in-memory `Map` sliding window without crashing API instances.

---

## 7. Predictions, Chat Moderation & AI Grounding

- **Prediction Locking & Settlement (`prediction.service.ts`):** Inside a Prisma transaction, `submitPrediction` verifies the match/innings is not completed and no delivery exists for `overNumber >= input.over`, returning `409` on locked overs or duplicate predictions. On over completion, `scoreCompletedOver` atomically updates rows where `points: null` (`10` exact, `3` adjacent, `0` miss) so double-scoring cannot occur.
- **Chat Moderation (`chat.service.ts` & `moderation.service.ts`):** Enforces `280`-char validation and `5` messages / `10s` via `chatRateLimiter` (`429`), then classifies via `AiProviderOrchestrator`. Rejected messages return HTTP `422` and are never broadcast or saved as approved; AI failures fail closed (`502`/`503`).
- **AI Orchestration & Fallbacks (`ai-orchestrator.ts`, `commentary.service.ts`, `ask-match.service.ts`, `innings-summary.service.ts`):**
  - Provider chain: **Groq (`openai/gpt-oss-20b`) → Cloudflare Workers AI (`@cf/meta/llama-3.1-8b-instruct`) → optional Gemini (`gemini-3.8-flash`)**.
  - **Commentary:** Asynchronous paced queue (`COMMENTARY_MIN_INTERVAL_MS`), startup recovery (`recoverPendingCommentaryJobs`), and deterministic `FALLBACK` text on outage.
  - **Ask the Match:** Queries the latest innings cycle in PostgreSQL, refuses unsupported questions, and returns `503` on AI outage without fabricating stats.
  - **Innings Summary:** Computes all statistics deterministically in SQL/TS; uses AI only to polish 3 highlights on `COMPLETED` innings, otherwise returning deterministic `FALLBACK` highlights.

---

## 8. Wicket Push Notifications & Offline PWA

- **Wicket Push (`push.service.ts`):** After `recordAndBroadcastNextDelivery` persists a wicket (`isWicket: true`), `triggerAsyncWicketPush` sends VAPID Web Push notifications asynchronously, deduplicates via `PushNotificationLog`, and deletes `404`/`410` expired subscriptions.
- **Offline PWA (`sw.js`, `offline-scorecard.ts`):** `/sw.js` (`krikbuzz-static-v2`) caches static app-shell assets only (never `/api/`, `/ws`, or Vite dev modules). `offline-scorecard.ts` caches public scorecard + latest completed AI commentary/summary with stale-overwrite protection and disables Ask the Match offline.

---

## 9. Deployment Architecture, Trade-Offs & Known Limitations

- **Deployment:** Frontend on **Vercel** (`https://krikbuzz-live-livid.vercel.app`, `apps/web`), backend on **Render Free** (`https://krikbuzz-live-api-m0w2.onrender.com`, persistent Node/`ws`), **Neon PostgreSQL** (`DATABASE_URL` pooled + `DIRECT_URL` direct), and **Upstash Redis** (`rediss://`).
- **Trade-Offs & Limitations:**
  - **Single Render Instance:** Avoids duplicate simulator loops without a distributed leader lock (`ENABLE_DEMO_SIMULATOR=true` on 1 instance only). Cross-instance Redis Pub/Sub is verified in automated Vitest tests, not across 2 live Render nodes.
  - **50-Client Load & Cold Replay:** Live broadcast fan-out across 50 simultaneous Render clients (`since=2320`) achieved `p95 = 524 ms` / `max = 753 ms` spread (`0` missing, `0` dups), whereas 50 simultaneous `since=0` historical replays (~1,100+ rows each) saturate the 0.1-CPU Render Free instance. WAN end-to-end latency vs. `ball.createdAt` (`p50 = 1,569 ms`) reflects cross-continent RTT and clock offset.
  - **Browser Voice Support:** `SpeechRecognition` (`en-IN`) is browser-dependent; unsupported browsers fall back to text-only Ask the Match.
