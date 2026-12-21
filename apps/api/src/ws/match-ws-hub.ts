import type {
  BallBroadcastPayload,
  ChatMessageDto,
  WsChatMessage,
  WsServerMessage,
} from "@krikbuzz/shared";
import { WebSocket } from "ws";

interface MatchClientConnection {
  ws: WebSocket;
  matchId: string;
  isReplaying: boolean;
  lastSentSeq: number;
  liveBuffer: WsServerMessage<BallBroadcastPayload>[];
  chatBuffer: WsChatMessage[];
}

export class MatchWsHub {
  private readonly clientsByMatch = new Map<string, Set<MatchClientConnection>>();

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
    message: WsServerMessage<unknown> | WsChatMessage,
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

    for (const chatMsg of client.chatBuffer) {
      this.sendToClient(client, chatMsg);
    }

    client.liveBuffer = [];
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

  public broadcastBall(matchId: string, payload: BallBroadcastPayload): void {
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

  public broadcastChat(matchId: string, chatMessage: ChatMessageDto): void {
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
}

export const matchWsHub = new MatchWsHub();
