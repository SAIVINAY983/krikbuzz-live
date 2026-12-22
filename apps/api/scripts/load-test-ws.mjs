import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import jwt from "jsonwebtoken";
import { WebSocket } from "ws";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const apiDir = path.resolve(__dirname, "..");

function readJwtSecret() {
  const envPath = path.join(apiDir, ".env");
  const raw = fs.readFileSync(envPath, "utf8");
  for (const line of raw.split(/\r?\n/)) {
    if (line.startsWith("JWT_SECRET=")) {
      return line.slice("JWT_SECRET=".length).trim();
    }
  }
  throw new Error("JWT_SECRET not found in apps/api/.env");
}

const PORT = 4031;
const TOTAL_CLIENTS = 50;
const LIVE_BALL_COUNT = 5;
const RECONNECT_BALL_COUNT = 2;

const adminToken = jwt.sign(
  { sub: "loadtest-admin", email: "loadtest-admin@local", role: "ADMIN" },
  readJwtSecret(),
  { expiresIn: "10m" },
);

const serverProc = spawn("node", ["dist/server.js"], {
  cwd: apiDir,
  env: {
    ...process.env,
    PORT: String(PORT),
    INSTANCE_ID: "loadtest-1",
    ENABLE_DEMO_SIMULATOR: "false",
  },
  stdio: "pipe",
});

try {
  // Wait for server health
  for (let i = 0; i < 30; i++) {
    try {
      const res = await fetch(`http://localhost:${PORT}/api/health`);
      if (res.ok) break;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 250));
  }

  const ballsRes = await fetch(`http://localhost:${PORT}/api/matches/demo/balls?since=0`);
  const { balls } = await ballsRes.json();
  const baseSeq = balls.length ? balls[balls.length - 1].sequence : 0;

  const clientStates = [];
  const errors = [];
  let unexpectedDisconnects = 0;

  // Connect 50 simultaneous WebSocket clients
  await Promise.all(
    Array.from({ length: TOTAL_CLIENTS }, (_, idx) => {
      return new Promise((resolve, reject) => {
        const ws = new WebSocket(`ws://localhost:${PORT}/ws?matchId=demo&since=${baseSeq}`);
        const state = {
          idx,
          ws,
          intentionalClose: false,
          seqs: [],
          receivedAtBySeq: new Map(),
        };
        clientStates.push(state);

        const timer = setTimeout(() => reject(new Error(`Client ${idx} ack timeout`)), 10000);
        ws.on("message", (raw) => {
          const msg = JSON.parse(raw.toString());
          if (msg.type === "connection.ack") {
            clearTimeout(timer);
            resolve();
          } else if (msg.type === "ball") {
            state.seqs.push(msg.seq);
            if (!state.receivedAtBySeq.has(msg.seq)) {
              state.receivedAtBySeq.set(msg.seq, Date.now());
            }
          }
        });
        ws.on("close", () => {
          if (!state.intentionalClose) {
            unexpectedDisconnects += 1;
          }
        });
        ws.on("error", (err) => {
          errors.push(`client-${idx}: ${err.message}`);
          clearTimeout(timer);
          reject(err);
        });
      });
    }),
  );

  // Trigger LIVE_BALL_COUNT deliveries and measure fan-out latency
  const publishTimeBySeq = new Map();
  const expectedLiveSeqs = [];

  for (let i = 0; i < LIVE_BALL_COUNT; i++) {
    const t0 = Date.now();
    const simRes = await fetch(`http://localhost:${PORT}/api/matches/demo/simulate`, {
      method: "POST",
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    if (!simRes.ok) {
      throw new Error(`Simulate failed: ${simRes.status}`);
    }
    const simData = await simRes.json();
    const seq = simData.ball.sequence;
    publishTimeBySeq.set(seq, t0);
    expectedLiveSeqs.push(seq);
    await new Promise((r) => setTimeout(r, 150));
  }

  await new Promise((r) => setTimeout(r, 300));

  // Disconnect first 5 clients, trigger 2 more balls, then reconnect with since=<lastSeq>
  const reconnectClients = clientStates.slice(0, 5);
  const reconnectSinceByIdx = new Map();
  for (const c of reconnectClients) {
    c.intentionalClose = true;
    reconnectSinceByIdx.set(c.idx, c.seqs[c.seqs.length - 1] ?? baseSeq);
    c.ws.close();
  }

  const reconnectMissedSeqs = [];
  for (let i = 0; i < RECONNECT_BALL_COUNT; i++) {
    const simRes = await fetch(`http://localhost:${PORT}/api/matches/demo/simulate`, {
      method: "POST",
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    const simData = await simRes.json();
    reconnectMissedSeqs.push(simData.ball.sequence);
    await new Promise((r) => setTimeout(r, 100));
  }

  // Reconnect the 5 clients and verify they replay the missed balls in order
  const reconnectedResults = await Promise.all(
    reconnectClients.map((c) => {
      const since = reconnectSinceByIdx.get(c.idx);
      return new Promise((resolve, reject) => {
        const ws = new WebSocket(`ws://localhost:${PORT}/ws?matchId=demo&since=${since}`);
        const replayed = [];
        const timer = setTimeout(() => {
          ws.close();
          reject(new Error(`Reconnect timeout for client ${c.idx}`));
        }, 5000);
        ws.on("message", (raw) => {
          const msg = JSON.parse(raw.toString());
          if (msg.type === "ball") {
            replayed.push(msg.seq);
            if (replayed.length >= RECONNECT_BALL_COUNT) {
              clearTimeout(timer);
              ws.close();
              resolve(replayed);
            }
          }
        });
        ws.on("error", reject);
      });
    }),
  );

  // Close remaining 45 clients cleanly
  for (const c of clientStates.slice(5)) {
    c.intentionalClose = true;
    c.ws.close();
  }

  // Compute metrics across all 50 clients for the 5 live balls
  let successfulDeliveries = 0;
  let missingEvents = 0;
  let duplicateEvents = 0;
  let outOfOrderEvents = 0;
  const latenciesMs = [];

  for (const c of clientStates) {
    const seen = new Set();
    let prev = -1;
    for (const seq of c.seqs) {
      if (seen.has(seq)) duplicateEvents += 1;
      seen.add(seq);
      if (seq <= prev) outOfOrderEvents += 1;
      prev = seq;
    }

    for (const expectedSeq of expectedLiveSeqs) {
      const rxAt = c.receivedAtBySeq.get(expectedSeq);
      if (rxAt !== undefined) {
        successfulDeliveries += 1;
        latenciesMs.push(Math.max(0, rxAt - publishTimeBySeq.get(expectedSeq)));
      } else {
        missingEvents += 1;
      }
    }
  }

  latenciesMs.sort((a, b) => a - b);
  const avgLatencyMs =
    latenciesMs.length > 0
      ? Number((latenciesMs.reduce((a, b) => a + b, 0) / latenciesMs.length).toFixed(2))
      : 0;
  const p95LatencyMs =
    latenciesMs.length > 0
      ? latenciesMs[Math.min(latenciesMs.length - 1, Math.floor(latenciesMs.length * 0.95))]
      : 0;
  const maxLatencyMs = latenciesMs.length > 0 ? latenciesMs[latenciesMs.length - 1] : 0;

  const healthRes = await fetch(`http://localhost:${PORT}/api/health`);
  const healthBody = await healthRes.json();

  console.log(
    JSON.stringify(
      {
        totalClients: TOTAL_CLIENTS,
        totalLiveEventsPublished: LIVE_BALL_COUNT,
        expectedDeliveries: TOTAL_CLIENTS * LIVE_BALL_COUNT,
        successfulDeliveries,
        missingEvents,
        duplicateEvents,
        outOfOrderEvents,
        avgLatencyMs,
        p95LatencyMs,
        maxLatencyMs,
        reconnectedClientsVerified: reconnectedResults.filter(
          (seqs) => JSON.stringify(seqs) === JSON.stringify(reconnectMissedSeqs),
        ).length,
        errorsCount: errors.length,
        unexpectedDisconnects,
        serverHealth: healthBody,
      },
      null,
      2,
    ),
  );
} finally {
  serverProc.kill();
}
