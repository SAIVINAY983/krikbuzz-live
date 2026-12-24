import type {
  BallBroadcastPayload,
  ChatMessageDto,
  CommentaryBroadcastPayload,
  WsChatMessage,
  WsCommentaryMessage,
  WsServerMessage,
} from "@krikbuzz/shared";
import { WebSocket } from "ws";
import { env } from "../config/env.js";
import { redisPubSubBus, type RedisMatchEnvelope } from "../lib/redis-pubsub.js";

interface MatchClientConnection {
  ws: WebSocket;
  matchId: string;
  isReplaying: boolean;
  lastSentSeq: number;
  liveBuffer: WsServerMessage<BallBroadcastPayload>[];
  chatBuffer: WsChatMessage[];
  commentaryBuffer: WsCommentaryMessage[];
}

const MAX_SEEN_EVENT_IDS = 2000;
// 512 KB per-client send queue cap: accommodates ~250-1000 buffered JSON frames
// during transient network stalls while disconnecting genuinely stalled consumers.
export const DEFAULT_MAX_BUFFERED_AMOUNT_BYTES = 512 * 1024;
// Maximum live events buffered per replaying client before treating it as stalled.
export const DEFAULT_MAX_REPLAY_BUFFER_EVENTS = 1000;

export interface MatchWsHubOptions {
  maxBufferedAmountBytes?: number;
  maxReplayBufferEvents?: number;
}

export class MatchWsHub {
  private readonly clientsByMatch = new Map<string, Set<MatchClientConnection>>();
  private readonly seenEventIds = new Set<string>();
  private readonly seenEventOrder: string[] = [];
  private readonly maxBufferedAmountBytes: number;
  private readonly maxReplayBufferEvents: number;

  constructor(options: MatchWsHubOptions = {}) {
    this.maxBufferedAmountBytes =
      options.maxBufferedAmountBytes ?? DEFAULT_MAX_BUFFERED_AMOUNT_BYTES;
    this.maxReplayBufferEvents =
      options.maxReplayBufferEvents ?? DEFAULT_MAX_REPLAY_BUFFER_EVENTS;
    redisPubSubBus.onMatchEnvelope((envelope) => {
      this.handleRemoteEnvelope(envelope);
    });
  }

  private markEventSeen(eventId: string): boolean {
    if (this.seenEventIds.has(eventId)) {
      return false;
    }
    this.seenEventIds.add(eventId);
    this.seenEventOrder.push(eventId);
    if (this.seenEventOrder.length > MAX_SEEN_EVENT_IDS) {
      const oldest = this.seenEventOrder.shift();
      if (oldest) {
        this.seenEventIds.delete(oldest);
      }
    }
    return true;
  }

  public handleRemoteEnvelope(envelope: RedisMatchEnvelope): void {
    if (!this.markEventSeen(envelope.eventId)) {
      return;
    }

    if (envelope.kind === "ball") {
      this.dispatchBallLocal(envelope.matchId, envelope.payload as BallBroadcastPayload);
      return;
    }

    if (envelope.kind === "commentary") {
      this.dispatchCommentaryLocal(
        envelope.matchId,
        envelope.payload as CommentaryBroadcastPayload,
      );
      return;
    }

    if (envelope.kind === "chat") {
      this.dispatchChatLocal(envelope.matchId, envelope.payload as ChatMessageDto);
    }
  }

  public registerReplayingClient(
    ws: WebSocket,
    matchId: string,
    since: number,
  ): MatchClientConnection {
    const client: MatchClientConnection = {
      ws,
      matchId,
      isReplaying: true,
      lastSentSeq: since,
      liveBuffer: [],
      chatBuffer: [],
      commentaryBuffer: [],
    };

    let set = this.clientsByMatch.get(matchId);
    if (!set) {
      set = new Set();
      this.clientsByMatch.set(matchId, set);
    }
    set.add(client);

    return client;
  }

  private disconnectSlowClient(client: MatchClientConnection, reason: string): void {
    this.removeClient(client);
    client.liveBuffer = [];
    client.commentaryBuffer = [];
    client.chatBuffer = [];
    if (
      client.ws.readyState === WebSocket.OPEN ||
      client.ws.readyState === WebSocket.CONNECTING
    ) {
      try {
        client.ws.close(1008, reason);
      } catch {
        // Ignore close errors on stalled sockets
      }
    }
  }

  private isReplayBufferFull(client: MatchClientConnection): boolean {
    const total =
      client.liveBuffer.length +
      client.commentaryBuffer.length +
      client.chatBuffer.length;
    return total >= this.maxReplayBufferEvents;
  }

  public sendToClient(
    client: MatchClientConnection,
    message: WsServerMessage<unknown> | WsChatMessage | WsCommentaryMessage,
  ): boolean {
    if (client.ws.readyState !== WebSocket.OPEN) {
      return false;
    }
    if (client.ws.bufferedAmount > this.maxBufferedAmountBytes) {
      this.disconnectSlowClient(client, "Slow consumer backpressure");
      return false;
    }
    try {
      client.ws.send(JSON.stringify(message));
      return true;
    } catch {
      this.disconnectSlowClient(client, "WebSocket send failed");
      return false;
    }
  }

  public finishReplay(client: MatchClientConnection, replayedLastSeq: number): void {
    client.lastSentSeq = Math.max(client.lastSentSeq, replayedLastSeq);

    for (const buffered of client.liveBuffer) {
      if (buffered.seq > client.lastSentSeq) {
        if (!this.sendToClient(client, buffered)) {
          return;
        }
        client.lastSentSeq = buffered.seq;
      }
    }

    for (const commentaryMsg of client.commentaryBuffer) {
      if (!this.sendToClient(client, commentaryMsg)) {
        return;
      }
    }

    for (const chatMsg of client.chatBuffer) {
      if (!this.sendToClient(client, chatMsg)) {
        return;
      }
    }

    client.liveBuffer = [];
    client.commentaryBuffer = [];
    client.chatBuffer = [];
    client.isReplaying = false;
  }

  public removeClient(client: MatchClientConnection): void {
    const set = this.clientsByMatch.get(client.matchId);
    if (!set) return;
    set.delete(client);
    client.liveBuffer = [];
    client.commentaryBuffer = [];
    client.chatBuffer = [];
    if (set.size === 0) {
      this.clientsByMatch.delete(client.matchId);
    }
  }

  private dispatchBallLocal(matchId: string, payload: BallBroadcastPayload): void {
    const set = this.clientsByMatch.get(matchId);
    if (!set || set.size === 0) return;

    const message: WsServerMessage<BallBroadcastPayload> = {
      type: "ball",
      matchId,
      seq: payload.ball.sequence,
      timestamp: payload.ball.createdAt,
      payload,
    };

    for (const client of Array.from(set)) {
      if (client.ws.readyState !== WebSocket.OPEN) {
        this.removeClient(client);
        continue;
      }

      if (client.isReplaying) {
        if (this.isReplayBufferFull(client)) {
          this.disconnectSlowClient(client, "Replay buffer limit exceeded");
          continue;
        }
        client.liveBuffer.push(message);
        continue;
      }

      if (message.seq > client.lastSentSeq) {
        if (this.sendToClient(client, message)) {
          client.lastSentSeq = message.seq;
        }
      }
    }
  }

  private dispatchCommentaryLocal(
    matchId: string,
    payload: CommentaryBroadcastPayload,
  ): void {
    const set = this.clientsByMatch.get(matchId);
    if (!set || set.size === 0) return;

    const event: WsCommentaryMessage = {
      type: "commentary",
      matchId,
      seq: payload.seq,
      timestamp: new Date().toISOString(),
      payload,
    };

    for (const client of Array.from(set)) {
      if (client.ws.readyState !== WebSocket.OPEN) {
        this.removeClient(client);
        continue;
      }

      if (client.isReplaying) {
        if (this.isReplayBufferFull(client)) {
          this.disconnectSlowClient(client, "Replay buffer limit exceeded");
          continue;
        }
        client.commentaryBuffer.push(event);
        continue;
      }

      this.sendToClient(client, event);
    }
  }

  private dispatchChatLocal(matchId: string, chatMessage: ChatMessageDto): void {
    const set = this.clientsByMatch.get(matchId);
    if (!set || set.size === 0) return;

    const event: WsChatMessage = {
      type: "chat",
      matchId,
      timestamp: chatMessage.createdAt,
      payload: {
        message: chatMessage,
      },
    };

    for (const client of Array.from(set)) {
      if (client.ws.readyState !== WebSocket.OPEN) {
        this.removeClient(client);
        continue;
      }

      if (client.isReplaying) {
        if (this.isReplayBufferFull(client)) {
          this.disconnectSlowClient(client, "Replay buffer limit exceeded");
          continue;
        }
        client.chatBuffer.push(event);
        continue;
      }

      this.sendToClient(client, event);
    }
  }

  public broadcastBall(matchId: string, payload: BallBroadcastPayload): void {
    const eventId = `ball:${matchId}:${payload.ball.id}:${payload.ball.sequence}`;
    this.markEventSeen(eventId);

    this.dispatchBallLocal(matchId, payload);
    void redisPubSubBus.publishMatchEvent({
      eventId,
      originInstanceId: env.INSTANCE_ID,
      matchId,
      kind: "ball",
      payload,
    });
  }

  public broadcastCommentary(
    matchId: string,
    payload: CommentaryBroadcastPayload,
  ): void {
    const eventId = `commentary:${payload.ballId}:${payload.status}:${payload.source ?? "none"}`;
    this.markEventSeen(eventId);

    this.dispatchCommentaryLocal(matchId, payload);
    void redisPubSubBus.publishMatchEvent({
      eventId,
      originInstanceId: env.INSTANCE_ID,
      matchId,
      kind: "commentary",
      payload,
    });
  }

  public broadcastChat(matchId: string, chatMessage: ChatMessageDto): void {
    const eventId = `chat:${chatMessage.id}`;
    this.markEventSeen(eventId);

    this.dispatchChatLocal(matchId, chatMessage);
    void redisPubSubBus.publishMatchEvent({
      eventId,
      originInstanceId: env.INSTANCE_ID,
      matchId,
      kind: "chat",
      payload: chatMessage,
    });
  }
}

export const matchWsHub = new MatchWsHub();
