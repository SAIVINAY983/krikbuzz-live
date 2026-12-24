import type { BallDeliveryDto } from "@krikbuzz/shared";

export interface ReconnectWebSocketLike {
  readonly readyState: number;
  onopen: ((ev: unknown) => void) | null;
  onclose: ((ev: unknown) => void) | null;
  onerror: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  send?(data: string): void;
  close(): void;
}

const WS_OPEN = 1;
const WS_CONNECTING = 0;

/**
 * Computes exponential backoff from 1s to 8s with randomized jitter (75%-100% of base)
 * to prevent synchronized reconnect storms across clients.
 */
export function computeReconnectDelayMs(
  attempt: number,
  rng: () => number = Math.random,
): number {
  const safeAttempt = Math.max(0, attempt);
  const baseMs = Math.min(8000, 1000 * Math.pow(2, safeAttempt));
  const jitterFactor = 0.75 + 0.25 * Math.min(1, Math.max(0, rng()));
  return Math.round(baseMs * jitterFactor);
}

/**
 * Appends a ball delivery only if its sequence has not already been processed.
 */
export function mergeUniqueBall(
  prev: readonly BallDeliveryDto[],
  incoming: BallDeliveryDto,
  maxItems = 18,
): BallDeliveryDto[] {
  if (prev.some((b) => b.sequence === incoming.sequence)) {
    return [...prev];
  }
  return [...prev, incoming].slice(-maxItems);
}

export interface MatchWsManagerOptions {
  getUrl: () => string;
  createSocket?: (url: string) => ReconnectWebSocketLike;
  onOpen?: () => void;
  onDisconnect?: () => void;
  onMessage: (data: unknown) => void;
  rng?: () => number;
  stableConnectionMs?: number;
  heartbeatIntervalMs?: number;
  heartbeatTimeoutMs?: number;
  windowTarget?: Pick<Window, "addEventListener" | "removeEventListener">;
  documentTarget?: Pick<Document, "addEventListener" | "removeEventListener" | "visibilityState">;
  setTimeoutFn?: (cb: () => void, ms: number) => number;
  clearTimeoutFn?: (id: number) => void;
  setIntervalFn?: (cb: () => void, ms: number) => number;
  clearIntervalFn?: (id: number) => void;
}

export interface MatchWsManager {
  start(): void;
  reconnectNow(): void;
  dispose(): void;
}

export function createMatchWsManager(options: MatchWsManagerOptions): MatchWsManager {
  const createSocket =
    options.createSocket ??
    ((url: string) => new WebSocket(url) as unknown as ReconnectWebSocketLike);
  const setTimeoutFn =
    options.setTimeoutFn ??
    ((cb, ms) => globalThis.setTimeout(cb, ms) as unknown as number);
  const clearTimeoutFn =
    options.clearTimeoutFn ??
    ((id) => globalThis.clearTimeout(id as unknown as ReturnType<typeof setTimeout>));
  const setIntervalFn =
    options.setIntervalFn ??
    ((cb, ms) => globalThis.setInterval(cb, ms) as unknown as number);
  const clearIntervalFn =
    options.clearIntervalFn ??
    ((id) => globalThis.clearInterval(id as unknown as ReturnType<typeof setInterval>));
  const stableConnectionMs = options.stableConnectionMs ?? 2000;
  const heartbeatIntervalMs = options.heartbeatIntervalMs ?? 25_000;
  const heartbeatTimeoutMs = options.heartbeatTimeoutMs ?? 10_000;
  const windowTarget =
    options.windowTarget ?? (typeof window !== "undefined" ? window : undefined);
  const documentTarget =
    options.documentTarget ?? (typeof document !== "undefined" ? document : undefined);

  let disposed = false;
  let attempt = 0;
  let activeWs: ReconnectWebSocketLike | null = null;
  let reconnectTimer: number | undefined;
  let stabilityTimer: number | undefined;
  let heartbeatIntervalTimer: number | undefined;
  let pongTimeoutTimer: number | undefined;

  const clearReconnectTimer = () => {
    if (reconnectTimer !== undefined) {
      clearTimeoutFn(reconnectTimer);
      reconnectTimer = undefined;
    }
  };

  const clearStabilityTimer = () => {
    if (stabilityTimer !== undefined) {
      clearTimeoutFn(stabilityTimer);
      stabilityTimer = undefined;
    }
  };

  const clearPongTimeout = () => {
    if (pongTimeoutTimer !== undefined) {
      clearTimeoutFn(pongTimeoutTimer);
      pongTimeoutTimer = undefined;
    }
  };

  const clearHeartbeatTimers = () => {
    if (heartbeatIntervalTimer !== undefined) {
      clearIntervalFn(heartbeatIntervalTimer);
      heartbeatIntervalTimer = undefined;
    }
    clearPongTimeout();
  };

  const isPongFrame = (data: unknown): boolean => {
    try {
      const parsed = JSON.parse(String(data)) as { type?: unknown };
      return Boolean(parsed && parsed.type === "pong");
    } catch {
      return false;
    }
  };

  const startHeartbeat = (ws: ReconnectWebSocketLike) => {
    clearHeartbeatTimers();
    if (heartbeatIntervalMs <= 0) return;

    heartbeatIntervalTimer = setIntervalFn(() => {
      if (disposed || ws !== activeWs || ws.readyState !== WS_OPEN) {
        clearHeartbeatTimers();
        return;
      }
      if (pongTimeoutTimer !== undefined) {
        return;
      }
      try {
        ws.send?.(JSON.stringify({ type: "ping" }));
      } catch {
        clearHeartbeatTimers();
        activeWs = null;
        detachAndCloseSocket(ws);
        options.onDisconnect?.();
        scheduleReconnect();
        return;
      }

      pongTimeoutTimer = setTimeoutFn(() => {
        pongTimeoutTimer = undefined;
        if (disposed || ws !== activeWs) return;
        clearHeartbeatTimers();
        activeWs = null;
        detachAndCloseSocket(ws);
        options.onDisconnect?.();
        scheduleReconnect();
      }, heartbeatTimeoutMs);
    }, heartbeatIntervalMs);
  };

  const detachAndCloseSocket = (ws: ReconnectWebSocketLike | null) => {
    if (!ws) return;
    ws.onopen = null;
    ws.onclose = null;
    ws.onerror = null;
    ws.onmessage = null;
    try {
      ws.close();
    } catch {
      // Ignore close errors on stale sockets
    }
  };

  const scheduleReconnect = () => {
    if (disposed || reconnectTimer !== undefined) return;
    const delayMs = computeReconnectDelayMs(attempt, options.rng);
    attempt += 1;
    reconnectTimer = setTimeoutFn(() => {
      reconnectTimer = undefined;
      connect();
    }, delayMs);
  };

  const connect = () => {
    if (disposed) return;
    if (
      activeWs &&
      (activeWs.readyState === WS_OPEN || activeWs.readyState === WS_CONNECTING)
    ) {
      return;
    }

    clearReconnectTimer();
    detachAndCloseSocket(activeWs);

    const ws = createSocket(options.getUrl());
    activeWs = ws;

    ws.onopen = () => {
      if (disposed || ws !== activeWs) return;
      clearStabilityTimer();
      stabilityTimer = setTimeoutFn(() => {
        if (!disposed && ws === activeWs && ws.readyState === WS_OPEN) {
          attempt = 0;
        }
      }, stableConnectionMs);
      startHeartbeat(ws);
      options.onOpen?.();
    };

    ws.onclose = () => {
      if (disposed || ws !== activeWs) return;
      clearStabilityTimer();
      clearHeartbeatTimers();
      activeWs = null;
      options.onDisconnect?.();
      scheduleReconnect();
    };

    ws.onerror = () => {
      if (disposed || ws !== activeWs) return;
      options.onDisconnect?.();
    };

    ws.onmessage = (event) => {
      if (disposed || ws !== activeWs) return;
      if (isPongFrame(event.data)) {
        clearPongTimeout();
        return;
      }
      options.onMessage(event.data);
    };
  };

  const recoverIfDisconnected = () => {
    if (disposed) return;
    if (
      activeWs &&
      (activeWs.readyState === WS_OPEN || activeWs.readyState === WS_CONNECTING)
    ) {
      return;
    }
    clearReconnectTimer();
    connect();
  };

  const handleOnline = () => {
    recoverIfDisconnected();
  };

  const handleVisibilityChange = () => {
    if (documentTarget?.visibilityState === "visible") {
      recoverIfDisconnected();
    }
  };

  return {
    start() {
      if (disposed) return;
      windowTarget?.addEventListener("online", handleOnline);
      documentTarget?.addEventListener("visibilitychange", handleVisibilityChange);
      connect();
    },
    reconnectNow() {
      if (disposed) return;
      clearReconnectTimer();
      clearStabilityTimer();
      clearHeartbeatTimers();
      const prev = activeWs;
      activeWs = null;
      detachAndCloseSocket(prev);
      attempt = 0;
      connect();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      clearReconnectTimer();
      clearStabilityTimer();
      clearHeartbeatTimers();
      windowTarget?.removeEventListener("online", handleOnline);
      documentTarget?.removeEventListener("visibilitychange", handleVisibilityChange);
      const prev = activeWs;
      activeWs = null;
      detachAndCloseSocket(prev);
    },
  };
}
