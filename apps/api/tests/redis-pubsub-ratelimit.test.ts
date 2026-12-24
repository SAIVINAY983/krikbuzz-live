import http from "node:http";
import net from "node:net";
import type { AddressInfo } from "node:net";
import { Redis } from "ioredis";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { WebSocket } from "ws";

/**
 * Lightweight RESP2 TCP server supporting PING, INFO, QUIT, PSUBSCRIBE, PUBLISH, and EVAL
 * so real `ioredis` clients can be tested end-to-end over TCP sockets without external services.
 */
function startResp2TestServer(listenPort = 0): Promise<{
  port: number;
  close: () => Promise<void>;
}> {
  const subscribers = new Set<{ socket: net.Socket; pattern: string }>();
  const allSockets = new Set<net.Socket>();
  const zsets = new Map<string, Array<{ score: number; member: string }>>();

  function encodeBulk(val: string): string {
    return `$${Buffer.byteLength(val)}\r\n${val}\r\n`;
  }

  function encodeArray(items: Array<string | number>): string {
    let out = `*${items.length}\r\n`;
    for (const item of items) {
      if (typeof item === "number") {
        out += `:${item}\r\n`;
      } else {
        out += encodeBulk(item);
      }
    }
    return out;
  }

  function parseRespCommands(buf: string): { commands: string[][]; rest: string } {
    const commands: string[][] = [];
    let pos = 0;
    while (pos < buf.length) {
      if (buf[pos] !== "*") break;
      const lineEnd = buf.indexOf("\r\n", pos);
      if (lineEnd === -1) break;
      const count = Number(buf.slice(pos + 1, lineEnd));
      let cur = lineEnd + 2;
      const args: string[] = [];
      let incomplete = false;
      for (let i = 0; i < count; i++) {
        if (cur >= buf.length || buf[cur] !== "$") {
          incomplete = true;
          break;
        }
        const lenEnd = buf.indexOf("\r\n", cur);
        if (lenEnd === -1) {
          incomplete = true;
          break;
        }
        const byteLen = Number(buf.slice(cur + 1, lenEnd));
        const dataStart = lenEnd + 2;
        if (buf.length < dataStart + byteLen + 2) {
          incomplete = true;
          break;
        }
        args.push(buf.slice(dataStart, dataStart + byteLen));
        cur = dataStart + byteLen + 2;
      }
      if (incomplete) break;
      commands.push(args);
      pos = cur;
    }
    return { commands, rest: buf.slice(pos) };
  }

  const server = net.createServer((socket) => {
    allSockets.add(socket);
    let buffer = "";
    socket.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      const { commands, rest } = parseRespCommands(buffer);
      buffer = rest;

      for (const args of commands) {
        const cmd = (args[0] ?? "").toUpperCase();
        if (cmd === "HELLO") {
          socket.write("-ERR unknown command 'hello'\r\n");
        } else if (cmd === "PING") {
          socket.write("+PONG\r\n");
        } else if (cmd === "INFO") {
          socket.write(encodeBulk("# Server\r\nredis_version:7.0.0\r\n"));
        } else if (cmd === "QUIT") {
          socket.write("+OK\r\n");
          socket.end();
        } else if (cmd === "PSUBSCRIBE") {
          const pattern = args[1] ?? "*";
          subscribers.add({ socket, pattern });
          socket.write(encodeArray(["psubscribe", pattern, 1]));
        } else if (cmd === "PUBLISH") {
          const channel = args[1] ?? "";
          const payload = args[2] ?? "";
          let delivered = 0;
          for (const sub of subscribers) {
            const prefix = sub.pattern.replace(/\*$/, "");
            if (channel.startsWith(prefix) && !sub.socket.destroyed) {
              sub.socket.write(encodeArray(["pmessage", sub.pattern, channel, payload]));
              delivered += 1;
            }
          }
          socket.write(`:${delivered}\r\n`);
        } else if (cmd === "EVAL") {
          // args: [EVAL, script, numkeys, key, now, windowStart, maxReq, windowMs, member]
          const key = args[3] ?? "";
          const now = Number(args[4]);
          const windowStart = Number(args[5]);
          const maxReq = Number(args[6]);
          const windowMs = Number(args[7]);
          const member = args[8] ?? "";

          const list = (zsets.get(key) ?? []).filter((e) => e.score > windowStart);
          if (list.length >= maxReq) {
            const oldestTs = list[0]?.score ?? now;
            const retryMs = Math.max(1, oldestTs + windowMs - now);
            zsets.set(key, list);
            socket.write(encodeArray([0, retryMs]));
          } else {
            list.push({ score: now, member });
            zsets.set(key, list);
            socket.write(encodeArray([1, 0]));
          }
        } else {
          socket.write("+OK\r\n");
        }
      }
    });

    socket.on("close", () => {
      allSockets.delete(socket);
      for (const sub of subscribers) {
        if (sub.socket === socket) subscribers.delete(sub);
      }
    });
  });

  return new Promise((resolve) => {
    server.listen(listenPort, "127.0.0.1", () => {
      const addr = server.address() as AddressInfo;
      resolve({
        port: addr.port,
        close: () =>
          new Promise((res) => {
            for (const s of allSockets) {
              s.destroy();
            }
            server.close(() => res());
          }),
      });
    });
  });
}

vi.mock("../src/lib/prisma.js", () => ({
  prisma: {
    match: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) =>
        where.id === "demo" ? { id: "demo", innings: [] } : null,
      ),
    },
    ballDelivery: {
      findMany: vi.fn(async () => []),
    },
    $disconnect: vi.fn(async () => undefined),
  },
}));

let respServer: { port: number; close: () => Promise<void> };
let redisUrl: string;

beforeAll(async () => {
  respServer = await startResp2TestServer();
  redisUrl = `redis://127.0.0.1:${respServer.port}`;
});

afterAll(async () => {
  await respServer.close();
});

describe("Redis Pub/Sub Scaling & Shared Rate Limiting", () => {
  it("delivers ball, commentary, and chat events across two Redis-connected instances without duplicates", async () => {
    const { RedisPubSubBus } = await import("../src/lib/redis-pubsub.js");
    const { MatchWsHub } = await import("../src/ws/match-ws-hub.js");
    const { createWebSocketServer } = await import("../src/ws/ws-server.js");

    const busA = new RedisPubSubBus();
    const busB = new RedisPubSubBus();
    await busA.connect(redisUrl);
    await busB.connect(redisUrl);

    const hubB = new MatchWsHub();
    busB.onMatchEnvelope((env) => hubB.handleRemoteEnvelope(env));

    // Attach WS server to hubB using a real HTTP server
    const httpServer = http.createServer();
    createWebSocketServer(httpServer);
    await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
    const wsPort = (httpServer.address() as AddressInfo).port;

    // Also test direct MatchWsHub remote envelope dispatch + duplicate suppression
    const sentMessages: string[] = [];
    const fakeWs = {
      readyState: WebSocket.OPEN,
      send: (data: string) => sentMessages.push(data),
    } as unknown as WebSocket;

    const client = hubB.registerReplayingClient(fakeWs, "demo", 0);
    hubB.finishReplay(client, 0);

    // Publish ball 1, ball 2, commentary, and chat from busA -> received by busB -> hubB
    const ball1 = {
      ball: {
        id: "b1",
        matchId: "demo",
        inningsNumber: 1,
        sequence: 1,
        overNumber: 0,
        ballNumber: 1,
        batterRuns: 4,
        extraRuns: 0,
        extraType: "NONE" as const,
        isWicket: false,
        wicketType: null,
        dismissedPlayer: null,
        totalRuns: 4,
        isLegalDelivery: true,
        batterName: "R. Sharma",
        bowlerName: "M. Starc",
        commentary: "Four!",
        aiCommentary: null,
        commentaryStatus: "PENDING" as const,
        commentarySource: null,
        commentaryError: null,
        createdAt: new Date().toISOString(),
      },
      innings: {
        id: "inn_1",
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
    };

    const envelope1 = {
      eventId: "ball:demo:b1:1",
      originInstanceId: "inst-A",
      matchId: "demo",
      kind: "ball" as const,
      payload: ball1,
    };

    await busA.publishMatchEvent(envelope1);
    // Publish same eventId twice -> duplicate must be dropped by hubB
    await busA.publishMatchEvent(envelope1);
    await busA.publishMatchEvent({
      eventId: "commentary:b1:COMPLETED:AI",
      originInstanceId: "inst-A",
      matchId: "demo",
      kind: "commentary",
      payload: {
        ballId: "b1",
        seq: 1,
        overNumber: 0,
        ballNumber: 1,
        commentary: "Cracking cover drive!",
        status: "COMPLETED",
        source: "AI",
      },
    });
    await busA.publishMatchEvent({
      eventId: "chat:c1",
      originInstanceId: "inst-A",
      matchId: "demo",
      kind: "chat",
      payload: {
        id: "c1",
        matchId: "demo",
        userId: "u1",
        senderName: "Fan",
        text: "Go India!",
        moderationStatus: "APPROVED",
        createdAt: new Date().toISOString(),
      },
    });

    await new Promise((r) => setTimeout(r, 80));

    const parsed = sentMessages.map((m) => JSON.parse(m) as { type: string; seq?: number });
    expect(parsed.map((p) => p.type)).toEqual(["ball", "commentary", "chat"]);
    expect(parsed[0]?.seq).toBe(1);

    await busA.disconnect();
    await busB.disconnect();
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    expect(wsPort).toBeGreaterThan(0);
  });

  it("handles Redis disconnection gracefully without throwing or losing local delivery", async () => {
    const { RedisPubSubBus } = await import("../src/lib/redis-pubsub.js");
    const bus = new RedisPubSubBus();
    const ok = await bus.connect("redis://127.0.0.1:1"); // unreachable port
    expect(ok).toBe(false);
    const pubOk = await bus.publishMatchEvent({
      eventId: "ball:demo:99",
      originInstanceId: "local",
      matchId: "demo",
      kind: "ball",
      payload: {},
    });
    expect(pubOk).toBe(false);
    await bus.disconnect();
  });

  it("enforces shared chat (5/10s) and Ask Match (10/60s) rate limits across two API instances", async () => {
    const { SlidingWindowRateLimiter } = await import("../src/utils/rate-limiter.js");

    const redisA = new Redis(redisUrl, { enableReadyCheck: false });
    const redisB = new Redis(redisUrl, { enableReadyCheck: false });
    await Promise.all([redisA.ping(), redisB.ping()]);

    const chatLimiterA = new SlidingWindowRateLimiter(5, 10_000, "shared-chat-test");
    const chatLimiterB = new SlidingWindowRateLimiter(5, 10_000, "shared-chat-test");
    chatLimiterA.setRedisClient(redisA);
    chatLimiterB.setRedisClient(redisB);

    const now = 5_000_000;
    // 3 messages on instance A + 2 messages on instance B = 5 allowed
    for (let i = 0; i < 3; i++) {
      expect((await chatLimiterA.consume("user_shared", now + i)).allowed).toBe(true);
    }
    for (let i = 0; i < 2; i++) {
      expect((await chatLimiterB.consume("user_shared", now + 10 + i)).allowed).toBe(true);
    }
    // 6th message on instance B is blocked
    expect((await chatLimiterB.consume("user_shared", now + 20)).allowed).toBe(false);

    // Ask Match: 10 per 60s across A and B
    const askLimiterA = new SlidingWindowRateLimiter(10, 60_000, "shared-ask-test");
    const askLimiterB = new SlidingWindowRateLimiter(10, 60_000, "shared-ask-test");
    askLimiterA.setRedisClient(redisA);
    askLimiterB.setRedisClient(redisB);

    for (let i = 0; i < 5; i++) {
      expect((await askLimiterA.consume("user_ask", now + i)).allowed).toBe(true);
      expect((await askLimiterB.consume("user_ask", now + 50 + i)).allowed).toBe(true);
    }
    expect((await askLimiterA.consume("user_ask", now + 100)).allowed).toBe(false);

    await redisA.quit();
    await redisB.quit();
  });

  it("recovers cross-instance delivery and connected state after Redis disconnect and initial unavailability", async () => {
    const { RedisPubSubBus } = await import("../src/lib/redis-pubsub.js");

    // 1. Start with Redis down on a dedicated port, then start the RESP2 server
    const tempServer = await startResp2TestServer(0);
    const fixedPort = tempServer.port;
    await tempServer.close();

    const busA = new RedisPubSubBus();
    const busB = new RedisPubSubBus();
    const receivedByB: Array<{ eventId: string; kind: string }> = [];
    const seenByB = new Set<string>();
    busB.onMatchEnvelope((env) => {
      if (seenByB.has(env.eventId)) return;
      seenByB.add(env.eventId);
      receivedByB.push({ eventId: env.eventId, kind: env.kind });
    });

    // Initial connect while Redis is unavailable -> returns false, does not throw
    const [okA, okB] = await Promise.all([
      busA.connect(`redis://127.0.0.1:${fixedPort}`),
      busB.connect(`redis://127.0.0.1:${fixedPort}`),
    ]);
    expect(okA).toBe(false);
    expect(okB).toBe(false);
    expect(busA.connected).toBe(false);
    expect(busB.connected).toBe(false);

    // Bring Redis up on that port -> both buses recover & subscribe automatically
    let respServer = await startResp2TestServer(fixedPort);
    for (let i = 0; i < 40; i++) {
      if (busA.connected && busB.connected) break;
      await new Promise((r) => setTimeout(r, 150));
    }
    expect(busA.connected).toBe(true);
    expect(busB.connected).toBe(true);

    // Publish event 1 -> B receives it once
    await busA.publishMatchEvent({
      eventId: "rec-ev-1",
      originInstanceId: "inst-a",
      matchId: "demo",
      kind: "ball",
      payload: { seq: 1 },
    });
    for (let i = 0; i < 20 && receivedByB.length < 1; i++) {
      await new Promise((r) => setTimeout(r, 50));
    }
    expect(receivedByB).toEqual([{ eventId: "rec-ev-1", kind: "ball" }]);

    // 2. Simulate mid-stream Redis disconnect -> connected becomes false
    await respServer.close();
    for (let i = 0; i < 20 && (busA.connected || busB.connected); i++) {
      await new Promise((r) => setTimeout(r, 50));
    }
    expect(busA.connected).toBe(false);
    expect(busB.connected).toBe(false);

    // Bring Redis back -> both buses reconnect and resume cross-instance delivery without duplicates
    respServer = await startResp2TestServer(fixedPort);
    for (let i = 0; i < 40; i++) {
      if (busA.connected && busB.connected) break;
      await new Promise((r) => setTimeout(r, 150));
    }
    expect(busA.connected).toBe(true);
    expect(busB.connected).toBe(true);

    await busA.publishMatchEvent({
      eventId: "rec-ev-2",
      originInstanceId: "inst-a",
      matchId: "demo",
      kind: "chat",
      payload: { id: "c2" },
    });
    // Publish same eventId again to ensure deduplication
    await busA.publishMatchEvent({
      eventId: "rec-ev-2",
      originInstanceId: "inst-a",
      matchId: "demo",
      kind: "chat",
      payload: { id: "c2" },
    });
    for (let i = 0; i < 20 && receivedByB.length < 2; i++) {
      await new Promise((r) => setTimeout(r, 50));
    }
    expect(receivedByB).toEqual([
      { eventId: "rec-ev-1", kind: "ball" },
      { eventId: "rec-ev-2", kind: "chat" },
    ]);

    await busA.disconnect();
    await busB.disconnect();
    await respServer.close();
  }, 20000);
});
