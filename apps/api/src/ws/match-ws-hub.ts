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

export class MatchWsHub {
  private readonly clientsByMatch = new Map<string, Set<MatchClientConnection>>();
  private readonly seenEventIds = new Set<string>();
  private readonly seenEventOrder: string[] = [];

  constructor() {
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

  public sendToClient(
    client: MatchClientConnection,
    message: WsServerMessage<unknown> | WsChatMessage | WsCommentaryMessage,
  ): boolean {
    if (client.ws.readyState !== WebSocket.OPEN) {
      return false;
    }
    client.ws.send(JSON.stringify(message));
    return true;
  }

  public finishReplay(client: MatchClientConnection, replayedLastSeq: number): void {
    client.lastSentSeq = Math.max(client.lastSentSeq, replayedLastSeq);

    for (const buffered of client.liveBuffer) {
      if (buffered.seq > client.lastSentSeq) {
        if (this.sendToClient(client, buffered)) {
          client.lastSentSeq = buffered.seq;
        }
      }
    }

    for (const commentaryMsg of client.commentaryBuffer) {
      this.sendToClient(client, commentaryMsg);
    }

    for (const chatMsg of client.chatBuffer) {
      this.sendToClient(client, chatMsg);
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

    for (const client of set) {
      if (client.ws.readyState !== WebSocket.OPEN) {
        this.removeClient(client);
        continue;
      }

      if (client.isReplaying) {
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

    for (const client of set) {
      if (client.ws.readyState !== WebSocket.OPEN) {
        this.removeClient(client);
        continue;
      }

      if (client.isReplaying) {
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

    for (const client of set) {
      if (client.ws.readyState !== WebSocket.OPEN) {
        this.removeClient(client);
        continue;
      }

      if (client.isReplaying) {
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
