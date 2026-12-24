# Krikbuzz Live — Architecture

## 1. High-Level Architecture

```mermaid
flowchart LR
  Web["apps/web (React + PWA + Voice Ask)"] -->|REST /api/*| Api["apps/api (Express + Prisma)"]
  Web -->|WebSocket /ws + ping/pong| Ws["WebSocket Server & Hub (512KB / 1k caps)"]
  Sw["Service Worker (/sw.js) + Offline Store"] <--> Web
  Api --> Pg[("PostgreSQL (Source of Truth)")]
  Api --> Redis[("Redis (Pub/Sub + Rate Limits)")]
  Ws <--> Redis
  Api -->|Async Wicket Push| Push["Web Push (VAPID)"]
  Push --> Sw
  Api --> Orch["AiProviderOrchestrator"]
  Orch -->|1. Primary| Groq["Groq (openai/gpt-oss-20b)"]
  Orch -->|2. Secondary| Cf["Cloudflare Workers AI (@cf/meta/llama-3.1-8b-instruct)"]
  Orch -->|3. Optional Tertiary| Gem["Google Gemini (gemini-3.8-flash)"]
```

---

## 2. Component Responsibilities

- **`apps/web` (`@krikbuzz/web`)**: Responsive dark cricket dashboard (`Live`, `Predictions`, `Leaderboard`, `Fan Zone`), JWT session persistence, `createMatchWsManager` (`1s–8s` jittered backoff, `25s`/`10s` `ping`/`pong` heartbeat, `online`/`visibilitychange` recovery, `lastSeqRef` deduplication), and **Voice Ask the Match** (Web Speech API `en-IN` input + `speechSynthesis` Read Aloud/Replay/Stop with text-only fallback).
- **`apps/api` (`@krikbuzz/api`)**:
  - **REST API**: Auth, match state, predictions, leaderboard, moderated chat, Ask the Match, and Innings Summary.
  - **Cricket Engine & Simulator**: Computes legal deliveries, extras (`WIDE`, `NO_BALL`, `BYE`, `LEG_BYE`), strike rotation, wickets, overs, run rate, innings 2 `targetRuns = runs + 1`, `demo` looping vs non-demo `COMPLETED` transitions, and over-completion prediction scoring.
  - **WebSocket Server (`ws-server.ts` & `match-ws-hub.ts`)**: Handles `/ws` upgrade, `{"type":"ping"}` → `{"type":"pong"}` heartbeat, batched PostgreSQL replay (`250` rows), live event buffering (`1,000`-event cap), and `512 KB` slow-client backpressure.
- **PostgreSQL**: Authoritative persistence for users, matches, innings, ball deliveries, predictions, chat messages, and match events.
- **Redis (`ioredis`)**: Cross-instance Pub/Sub for `ball`, `commentary`, and `chat` events (with `ready`-event subscription recovery), plus atomic sliding/fixed-window rate limiting (`chat`: 5/10s, `ask`: 10/60s).

---

## 3. WebSocket Event Flow & Reconnect Replay

1. Client connects to `/ws?matchId=<id>&since=<seq>`.
2. `matchWsHub.registerReplayingClient` puts the socket in `REPLAYING` state so any concurrent live events are buffered instead of dropped or sent out of order.
3. Server validates the match in PostgreSQL and sends `type: "connection.ack"`.
4. Server queries `BallDelivery` in ascending `sequence` batches (`REPLAY_BATCH_SIZE = 250`) where `sequence > since`, streaming each as `type: "ball"` with integer `seq`.
5. `matchWsHub.finishReplay(client, cursorSeq)` flushes only buffered events with `seq > cursorSeq` (preventing duplicates and replay/live races) and transitions the socket to live delivery.
6. `commentary` and `chat` events are broadcast on separate `type: "commentary"` and `type: "chat"` envelopes without altering ball sequence numbers.

---

## 4. AI Orchestration & Deterministic Fallbacks

`AiProviderOrchestrator` (`apps/api/src/services/ai/ai-orchestrator.ts`) unifies all four AI features:

1. **Chat Moderation (`moderation.service.ts`)**: Strict JSON classification (`{"allowed": boolean, "reason": string}`). **Fail-closed**: if all AI providers fail, chat submission returns HTTP `502`/`503` and the message is neither saved as approved nor broadcast.
2. **Ball Commentary (`commentary.service.ts`)**: Asynchronous paced queue (`COMMENTARY_MIN_INTERVAL_MS`, exponential backoff on 429/503, startup recovery for `PENDING` jobs). Never blocks ball persistence or WebSocket broadcast. Falls back to `buildDeterministicFallbackCommentary` (`source: "FALLBACK"`) when AI is unavailable.
3. **Ask the Match (`ask-match.service.ts`)**: Builds factual context scoped to the latest innings cycle from PostgreSQL (`BallDelivery` + `Innings`), refuses unsupported/unrelated questions, and returns HTTP `503` without fabricating stats when AI is unavailable.
4. **Innings Summary (`innings-summary.service.ts`)**: Computes exact score, wickets, overs, run rate, extras, boundaries, top batter, and top bowler deterministically in TypeScript/SQL. Uses AI only to polish the 3 highlights on `COMPLETED` innings, falling back to `FALLBACK` deterministic highlights for `IN_PROGRESS` innings or AI outage.

---

## 5. Wicket Push Notifications (Phase 9A)

1. **Data Model**: `PushSubscription` stores per-device `endpoint`, `p256dh`, and `auth` linked to `User` (`userId`) and `Match` (`matchId`), supporting multiple devices per user. `PushNotificationLog` enforces uniqueness on `(matchId, inningsNumber, sequence)`.
2. **Async Event Flow**: After `recordAndBroadcastNextDelivery` commits a delivery and broadcasts it over WebSocket, `triggerAsyncWicketPush` checks `ball.isWicket`. Non-wicket deliveries exit immediately; scoring and WebSocket delivery never wait on push providers.
3. **Deduplication & Cleanup**: `dispatchWicketPushNotification` deduplicates using both an in-memory bounded `Set` and `PushNotificationLog` unique constraint `(matchId, inningsNumber, sequence)` so demo-match loops or retries never send duplicates. On HTTP `404` or `410` from a push provider, the expired `PushSubscription` row is deleted automatically.

---

## 6. Offline PWA & Service Worker Architecture (Phase 9B)

1. **Service Worker (`/sw.js`)**: Pre-caches the app shell (`/`, `/index.html`, `/manifest.webmanifest`, `/icons/icon-192.png`, `/icons/icon-512.png`) under versioned cache `krikbuzz-static-v1`, deletes obsolete caches on `activate`, and handles `push` + `notificationclick` navigation.
2. **Cache Safety**: `/sw.js` skips non-`GET` requests, `/api/*` endpoints, and `/ws` upgrades so authentication, mutations, and live WebSockets are never intercepted or cached.
3. **Offline Scorecard & AI Persistence (`offline-scorecard.ts`)**: Stores only public `MatchSummaryDto`, recent `BallDeliveryDto[]`, `latestAiCommentary`, and `inningsSummary` (3 highlights) in `localStorage` — never auth tokens, passwords, or private user data.
4. **Stale-Data Protection & Refresh**: Rejects snapshots with older `updatedAt` or lower `lastSequence`, preserves completed AI commentary/summaries across subsequent `PENDING` balls or `INSUFFICIENT_DATA` responses, disables **Ask the Match** offline, and automatically re-fetches live data when `online` fires.

---

## 7. Database Entities & Relationships

- `User` 1→N `Prediction`, 1→N `ChatMessage`, 1→N `PushSubscription` (`role`: `FAN` | `ADMIN`).
- `Match` 1→N `Innings`, 1→N `BallDelivery`, 1→N `Prediction`, 1→N `ChatMessage`, 1→N `MatchEvent`, 1→N `PushSubscription`, 1→N `PushNotificationLog`.
- `BallDelivery`: Unique constraint `(matchId, sequence)` guarantees strictly increasing, duplicate-free sequence numbers per match. Stores `commentaryStatus`, `commentarySource`, `aiCommentary`, and `commentaryAttempts`.
- `Prediction`: Unique constraint `(userId, matchId, inningsNumber, overNumber)` enforces one prediction per user per over even under concurrent requests.
- `PushSubscription` & `PushNotificationLog`: `endpoint` unique on `PushSubscription`; `(matchId, inningsNumber, sequence)` unique on `PushNotificationLog`.

---

## 8. Scaling Considerations & Known Limitations

- **Multi-Instance Fan-Out & Load Scope**: Tested across two live API processes via Pub/Sub and at `50` concurrent local WebSocket clients (`18.68 ms` avg, `42 ms` p95, `46 ms` max latency in the integrated test; `0` missing/duplicate/out-of-order events). This validates 50-client local concurrency, not 100k-user scale; larger deployments require horizontal scaling behind a WebSocket-aware load balancer.
- **Redis Degradation & Recovery**: If Redis disconnects or is unavailable at startup, `match-ws-hub.ts` falls back to local in-process delivery and rate limiters fall back to per-instance memory. When Redis becomes ready, `RedisPubSubBus` restores pattern subscriptions and cross-instance delivery without restarting API instances.
- **In-Process Simulator**: Only one instance should run `ENABLE_DEMO_SIMULATOR=true` to avoid duplicate simulated deliveries across instances.
- **Browser Voice Compatibility**: Web Speech API (`SpeechRecognition`) is supported in Chromium/Edge; unsupported browsers (e.g., Firefox) automatically fall back to text-only Ask the Match.
