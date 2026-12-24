import type { BallBroadcastPayload } from "@krikbuzz/shared";
import { describe, expect, it, vi } from "vitest";
import { WebSocket } from "ws";
import { MatchWsHub } from "../src/ws/match-ws-hub.js";

function makeBallPayload(sequence: number): BallBroadcastPayload {
  return {
    ball: {
      id: `ball_${sequence}`,
      matchId: "demo",
      inningsNumber: 1,
      sequence,
      overNumber: Math.floor((sequence - 1) / 6),
      ballNumber: ((sequence - 1) % 6) + 1,
      batterRuns: 1,
      extraRuns: 0,
      extraType: "NONE",
      isWicket: false,
      wicketType: null,
      dismissedPlayer: null,
      totalRuns: 1,
      isLegalDelivery: true,
      batterName: "R. Sharma",
      bowlerName: "M. Starc",
      commentary: "1 run",
      aiCommentary: null,
      commentaryStatus: "PENDING",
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
      runs: sequence,
      wickets: 0,
      legalBalls: sequence,
      overs: `0.${sequence}`,
      runRate: 6,
      targetRuns: null,
      isCompleted: false,
    },
  };
}

function createMockSocket(bufferedAmount = 0) {
  const sent: string[] = [];
  const close = vi.fn();
  const socket = {
    readyState: WebSocket.OPEN,
    bufferedAmount,
    send: vi.fn((data: string) => {
      sent.push(data);
    }),
    close,
  };
  return { socket: socket as unknown as WebSocket, raw: socket, sent, close };
}

describe("WebSocket Slow-Client Backpressure & Replay Buffer Limits", () => {
  it("disconnects a slow client exceeding maxBufferedAmountBytes while keeping healthy clients unaffected", () => {
    const hub = new MatchWsHub({ maxBufferedAmountBytes: 100 });

    const slow = createMockSocket(250);
    const healthy = createMockSocket(0);

    const slowClient = hub.registerReplayingClient(slow.socket, "demo", 0);
    const healthyClient = hub.registerReplayingClient(healthy.socket, "demo", 0);
    hub.finishReplay(slowClient, 0);
    hub.finishReplay(healthyClient, 0);

    hub.broadcastBall("demo", makeBallPayload(1));
    hub.broadcastBall("demo", makeBallPayload(2));

    expect(slow.close).toHaveBeenCalledWith(1008, "Slow consumer backpressure");
    expect(slow.sent).toHaveLength(0);

    const healthySeqs = healthy.sent.map((raw) => JSON.parse(raw).seq);
    expect(healthySeqs).toEqual([1, 2]);
  });

  it("enforces maxReplayBufferEvents for stalled replaying clients without affecting normal replay", () => {
    const hub = new MatchWsHub({ maxReplayBufferEvents: 2 });

    const stalledReplay = createMockSocket(0);
    const normalReplay = createMockSocket(0);

    const stalledClient = hub.registerReplayingClient(stalledReplay.socket, "demo", 0);
    const normalClient = hub.registerReplayingClient(normalReplay.socket, "demo", 0);

    // 2 live balls arrive during replay -> both fit within limit (2)
    hub.broadcastBall("demo", makeBallPayload(1));
    hub.broadcastBall("demo", makeBallPayload(2));

    // Normal client finishes replay before 3rd event -> receives 1 & 2 in order
    hub.finishReplay(normalClient, 0);
    expect(normalReplay.sent.map((raw) => JSON.parse(raw).seq)).toEqual([1, 2]);

    // Stalled client stays in replay and receives 3rd event -> exceeds limit (2) and is disconnected
    hub.broadcastBall("demo", makeBallPayload(3));
    expect(stalledReplay.close).toHaveBeenCalledWith(1008, "Replay buffer limit exceeded");
    expect(stalledClient.liveBuffer).toEqual([]);

    // Normal client still receives ball 3 cleanly
    expect(normalReplay.sent.map((raw) => JSON.parse(raw).seq)).toEqual([1, 2, 3]);
  });
});
