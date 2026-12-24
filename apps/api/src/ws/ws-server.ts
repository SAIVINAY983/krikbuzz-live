import type { IncomingMessage, Server } from "node:http";
import type { Duplex } from "node:stream";
import { wsConnectionQuerySchema, type InningsDto } from "@krikbuzz/shared";
import { WebSocket, WebSocketServer } from "ws";
import { prisma } from "../lib/prisma.js";
import { toBallDeliveryDto } from "../services/match-simulator.service.js";
import { matchWsHub } from "./match-ws-hub.js";

export interface MatchWebSocketContext {
  matchId: string;
  since: number;
}

const REPLAY_BATCH_SIZE = 250;

export function createWebSocketServer(httpServer: Server): WebSocketServer {
  const wss = new WebSocketServer({ noServer: true });

  httpServer.on("upgrade", (request: IncomingMessage, socket: Duplex, head: Buffer) => {
    const requestUrl = new URL(request.url ?? "/", "http://localhost");

    if (requestUrl.pathname !== "/ws") {
      socket.write("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }

    const parsedQuery = wsConnectionQuerySchema.safeParse({
      matchId: requestUrl.searchParams.get("matchId"),
      since: requestUrl.searchParams.get("since") ?? "0",
    });

    if (!parsedQuery.success) {
      socket.write("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }

    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit("connection", ws, request, parsedQuery.data);
    });
  });

  wss.on(
    "connection",
    (ws: WebSocket, _request: IncomingMessage, context: MatchWebSocketContext) => {
      const client = matchWsHub.registerReplayingClient(ws, context.matchId, context.since);

      ws.on("close", () => {
        matchWsHub.removeClient(client);
      });

      ws.on("error", (err) => {
        console.error(`WebSocket error for match ${context.matchId}:`, err);
        matchWsHub.removeClient(client);
      });

      ws.on("message", (rawData) => {
        try {
          const text = typeof rawData === "string" ? rawData : rawData.toString("utf8");
          if (text.length > 1024) return;
          const parsed = JSON.parse(text) as { type?: unknown };
          if (parsed && parsed.type === "ping" && ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: "pong" }));
          }
        } catch {
          // Ignore malformed client frames without interrupting replay or delivery
        }
      });

      void (async () => {
        try {
          const match = await prisma.match.findUnique({
            where: { id: context.matchId },
            include: { innings: true },
          });

          if (!match) {
            matchWsHub.sendToClient(client, {
              type: "error",
              matchId: context.matchId,
              seq: context.since,
              timestamp: new Date().toISOString(),
              payload: {
                code: "MATCH_NOT_FOUND",
                message: `Match '${context.matchId}' not found`,
              },
            });
            matchWsHub.removeClient(client);
            if (ws.readyState === WebSocket.OPEN) {
              ws.close(1008, "Match not found");
            }
            return;
          }

          matchWsHub.sendToClient(client, {
            type: "connection.ack",
            matchId: context.matchId,
            seq: context.since,
            timestamp: new Date().toISOString(),
            payload: {
              status: "connected",
              since: context.since,
            },
          });

          const inningsByNumber = new Map<number, InningsDto>();
          for (const inn of match.innings) {
            inningsByNumber.set(inn.inningsNumber, {
              id: inn.id,
              matchId: inn.matchId,
              inningsNumber: inn.inningsNumber,
              battingTeam: inn.battingTeam,
              bowlingTeam: inn.bowlingTeam,
              runs: inn.runs,
              wickets: inn.wickets,
              legalBalls: inn.legalBalls,
              overs: inn.overs,
              runRate: inn.runRate,
              targetRuns: inn.targetRuns,
              isCompleted: inn.isCompleted,
            });
          }

          let cursorSeq = context.since;
          while (true) {
            if (ws.readyState !== WebSocket.OPEN) {
              matchWsHub.removeClient(client);
              return;
            }

            const batch = await prisma.ballDelivery.findMany({
              where: {
                matchId: context.matchId,
                sequence: { gt: cursorSeq },
              },
              orderBy: { sequence: "asc" },
              take: REPLAY_BATCH_SIZE,
            });

            if (batch.length === 0) {
              break;
            }

            for (const ball of batch) {
              const ballDto = toBallDeliveryDto(ball);
              const inningsDto = inningsByNumber.get(ball.inningsNumber);
              const sent = matchWsHub.sendToClient(client, {
                type: "ball",
                matchId: context.matchId,
                seq: ballDto.sequence,
                timestamp: ballDto.createdAt,
                payload: {
                  ball: ballDto,
                  innings: inningsDto,
                },
              });
              if (!sent) {
                matchWsHub.removeClient(client);
                return;
              }
              cursorSeq = ballDto.sequence;
            }

            if (batch.length < REPLAY_BATCH_SIZE) {
              break;
            }
          }

          matchWsHub.finishReplay(client, cursorSeq);
        } catch (err) {
          console.error(`WebSocket replay failed for match ${context.matchId}:`, err);
          matchWsHub.removeClient(client);
          if (ws.readyState === WebSocket.OPEN) {
            ws.close(1011, "Internal server error");
          }
        }
      })();
    },
  );

  return wss;
}
