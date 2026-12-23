# Krikbuzz Live — Architecture

## 1. High-Level Architecture

```mermaid
flowchart LR
  Web["apps/web (React + Vite + Tailwind)"] -->|REST /api/*| Api["apps/api (Express + Prisma)"]
  Web -->|WebSocket /ws?matchId=...&since=...| Ws["WebSocket Server & Hub"]
  Api --> Pg[("PostgreSQL (Source of Truth)")]
  Api --> Redis[("Redis (Pub/Sub + Rate Limits)")]
  Ws <--> Redis
  Api --> Orch["AiProviderOrchestrator"]
  Orch -->|1. Primary| Groq["Groq (openai/gpt-oss-20b)"]
  Orch -->|2. Secondary| Cf["Cloudflare Workers AI (@cf/meta/llama-3.1-8b-instruct)"]
  Orch -->|3. Optional Tertiary| Gem["Google Gemini (gemini-3.8-flash)"]
```

---

## 2. Component Responsibilities

- **`apps/web` (`@krikbuzz/web`)**: Responsive dark cricket dashboard (`Live`, `Predictions`, `Leaderboard`, `Fan Zone`), JWT session persistence, WebSocket client with automatic `since=<lastSeq>` reconnect, and explicit loading/empty/error states.
- **`apps/api` (`@krikbuzz/api`)**:
  - **REST API**: Auth, match state, predictions, leaderboard, moderated chat, Ask the Match, and Innings Summary.
  - **Cricket Engine & Simulator**: Computes legal deliveries, extras (`WIDE`, `NO_BALL`, `BYE`, `LEG_BYE`), wickets, overs, run rate, and over-completion prediction scoring.
  - **WebSocket Server (`ws-server.ts` & `match-ws-hub.ts`)**: Handles `/ws` upgrade, batched PostgreSQL replay, live event buffering, and client fan-out.
- **PostgreSQL**: Authoritative persistence for users, matches, innings, ball deliveries, predictions, chat messages, and match events.
- **Redis (`ioredis`)**: Cross-instance Pub/Sub for `ball`, `commentary`, and `chat` events, plus atomic sliding/fixed-window rate limiting (`chat`: 5/10s, `ask`: 10/60s).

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

## 5. Database Entities & Relationships

- `User` 1→N `Prediction`, 1→N `ChatMessage` (`role`: `FAN` | `ADMIN`).
- `Match` 1→N `Innings`, 1→N `BallDelivery`, 1→N `Prediction`, 1→N `ChatMessage`, 1→N `MatchEvent`.
- `BallDelivery`: Unique constraint `(matchId, sequence)` guarantees strictly increasing, duplicate-free sequence numbers per match. Stores `commentaryStatus`, `commentarySource`, `aiCommentary`, and `commentaryAttempts`.
- `Prediction`: Unique constraint `(userId, matchId, inningsNumber, overNumber)` enforces one prediction per user per over even under concurrent requests.

---

## 6. Scaling Considerations & Known Limitations

- **Multi-Instance Fan-Out**: Tested across two live API processes via Redis Pub/Sub and at 50 concurrent local WebSocket clients (`maxLatencyMs: 32 ms`). Larger production deployments (thousands of concurrent connections) would require horizontal scaling behind a WebSocket-aware load balancer and connection limits per node.
- **Redis Degradation**: If Redis disconnects, `match-ws-hub.ts` falls back to local in-process delivery and rate limiters fall back to per-instance memory until Redis reconnects.
- **In-Process Simulator**: Only one instance should run `ENABLE_DEMO_SIMULATOR=true` to avoid duplicate simulated deliveries across instances.
