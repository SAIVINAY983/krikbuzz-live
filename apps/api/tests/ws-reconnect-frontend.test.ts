import type { BallDeliveryDto } from "@krikbuzz/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  computeReconnectDelayMs,
  createMatchWsManager,
  extractLatestCycleBalls,
  isNewMatchCycle,
  isStaleOrOutOfOrderBall,
  mergeUniqueBall,
  nextReconnectSeq,
  type ReconnectWebSocketLike,
} from "../../web/src/lib/ws-reconnect.js";
import {
  buildViewUrl,
  pushViewHistory,
  resolveViewModeFromSearch,
} from "../../web/src/lib/view-history.js";

function makeFakeWindowAndDoc() {
  const winListeners = new Map<string, Set<() => void>>();
  const docListeners = new Map<string, Set<() => void>>();
  let visibilityState: DocumentVisibilityState = "visible";

  return {
    windowTarget: {
      addEventListener: vi.fn((type: string, fn: EventListenerOrEventListenerObject) => {
        const set = winListeners.get(type) ?? new Set();
        set.add(fn as () => void);
        winListeners.set(type, set);
      }),
      removeEventListener: vi.fn((type: string, fn: EventListenerOrEventListenerObject) => {
        winListeners.get(type)?.delete(fn as () => void);
      }),
    },
    documentTarget: {
      get visibilityState() {
        return visibilityState;
      },
      setVisibility(state: DocumentVisibilityState) {
        visibilityState = state;
      },
      addEventListener: vi.fn((type: string, fn: EventListenerOrEventListenerObject) => {
        const set = docListeners.get(type) ?? new Set();
        set.add(fn as () => void);
        docListeners.set(type, set);
      }),
      removeEventListener: vi.fn((type: string, fn: EventListenerOrEventListenerObject) => {
        docListeners.get(type)?.delete(fn as () => void);
      }),
    },
    emitWindow(type: string) {
      for (const fn of winListeners.get(type) ?? []) fn();
    },
    emitDoc(type: string) {
      for (const fn of docListeners.get(type) ?? []) fn();
    },
    winListeners,
    docListeners,
  };
}

class FakeSocket implements ReconnectWebSocketLike {
  public readyState = 0; // CONNECTING
  public onopen: ((ev: unknown) => void) | null = null;
  public onclose: ((ev: unknown) => void) | null = null;
  public onerror: ((ev: unknown) => void) | null = null;
  public onmessage: ((ev: { data: unknown }) => void) | null = null;
  public sent: string[] = [];
  public closed = false;

  public send(data: string) {
    this.sent.push(data);
  }

  public triggerOpen() {
    this.readyState = 1;
    this.onopen?.({});
  }

  public triggerClose() {
    this.readyState = 3;
    this.onclose?.({});
  }

  public triggerMessage(data: unknown) {
    this.onmessage?.({ data });
  }

  public close() {
    this.closed = true;
    this.readyState = 3;
  }
}

function makeBall(sequence: number): BallDeliveryDto {
  return {
    id: `b_${sequence}`,
    matchId: "demo",
    inningsNumber: 1,
    sequence,
    overNumber: 0,
    ballNumber: sequence,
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
  };
}

describe("Frontend WebSocket Reconnection Hardening", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("computes exponential backoff (1s-8s) with randomized jitter", () => {
    expect(computeReconnectDelayMs(0, () => 0)).toBe(750);
    expect(computeReconnectDelayMs(0, () => 1)).toBe(1000);
    expect(computeReconnectDelayMs(1, () => 0.5)).toBe(1750);
    expect(computeReconnectDelayMs(2, () => 1)).toBe(4000);
    expect(computeReconnectDelayMs(3, () => 1)).toBe(8000);
    expect(computeReconnectDelayMs(6, () => 0)).toBe(6000);
  });

  it("deduplicates ball deliveries by sequence while preserving order", () => {
    const b1 = makeBall(1);
    const b2 = makeBall(2);
    const b3 = makeBall(3);

    let list = mergeUniqueBall([], b1);
    list = mergeUniqueBall(list, b2);
    list = mergeUniqueBall(list, b2); // duplicate ignored
    list = mergeUniqueBall(list, b3);

    expect(list.map((b) => b.sequence)).toEqual([1, 2, 3]);
  });

  it("recovers on online and visibilitychange without creating duplicate sockets", () => {
    vi.useFakeTimers();
    const env = makeFakeWindowAndDoc();
    const sockets: FakeSocket[] = [];
    let lastSeq = 0;

    const manager = createMatchWsManager({
      getUrl: () => `ws://localhost:4000/ws?matchId=demo&since=${lastSeq}`,
      createSocket: () => {
        const s = new FakeSocket();
        sockets.push(s);
        return s;
      },
      onMessage: (raw) => {
        const parsed = JSON.parse(String(raw)) as { seq: number };
        lastSeq = Math.max(lastSeq, parsed.seq);
      },
      windowTarget: env.windowTarget,
      documentTarget: env.documentTarget,
      setTimeoutFn: (cb, ms) => globalThis.setTimeout(cb, ms) as unknown as number,
      clearTimeoutFn: (id) => globalThis.clearTimeout(id),
      rng: () => 0.5,
    });

    manager.start();
    expect(sockets).toHaveLength(1);
    sockets[0]!.triggerOpen();
    sockets[0]!.triggerMessage(JSON.stringify({ seq: 5 }));
    expect(lastSeq).toBe(5);

    // Simulate disconnect -> reconnect timer scheduled
    sockets[0]!.triggerClose();

    // Multiple recovery events fire together (online + visibilitychange)
    env.documentTarget.setVisibility("visible");
    env.emitWindow("online");
    env.emitDoc("visibilitychange");

    // Only ONE new socket created, using since=5
    expect(sockets).toHaveLength(2);

    // Firing online again while CONNECTING does not create a duplicate socket
    env.emitWindow("online");
    expect(sockets).toHaveLength(2);

    // Manual reconnect closes current socket and opens one fresh socket
    manager.reconnectNow();
    expect(sockets).toHaveLength(3);
    expect(sockets[1]!.closed).toBe(true);

    // Unmount cleans up timers, listeners, and closes socket
    manager.dispose();
    expect(sockets[2]!.closed).toBe(true);
    expect(env.winListeners.get("online")?.size ?? 0).toBe(0);
    expect(env.docListeners.get("visibilitychange")?.size ?? 0).toBe(0);
  });

  it("ignores stale socket events after manual reconnect or dispose", () => {
    vi.useFakeTimers();
    const env = makeFakeWindowAndDoc();
    const sockets: FakeSocket[] = [];
    const onDisconnect = vi.fn();

    const manager = createMatchWsManager({
      getUrl: () => "ws://localhost:4000/ws?matchId=demo&since=0",
      createSocket: () => {
        const s = new FakeSocket();
        sockets.push(s);
        return s;
      },
      onDisconnect,
      onMessage: vi.fn(),
      windowTarget: env.windowTarget,
      documentTarget: env.documentTarget,
      setTimeoutFn: (cb, ms) => globalThis.setTimeout(cb, ms) as unknown as number,
      clearTimeoutFn: (id) => globalThis.clearTimeout(id),
    });

    manager.start();
    const first = sockets[0]!;
    manager.reconnectNow();
    first.triggerClose(); // stale handler detached
    expect(onDisconnect).not.toHaveBeenCalled();

    manager.dispose();
  });

  it("keeps healthy heartbeat alive, ignores pong for sequence tracking, and reconnects on missing pong", () => {
    vi.useFakeTimers();
    const env = makeFakeWindowAndDoc();
    const sockets: FakeSocket[] = [];
    const onDisconnect = vi.fn();
    const onMessage = vi.fn();
    let lastSeq = 3;

    const manager = createMatchWsManager({
      getUrl: () => `ws://localhost:4000/ws?matchId=demo&since=${lastSeq}`,
      createSocket: () => {
        const s = new FakeSocket();
        sockets.push(s);
        return s;
      },
      onDisconnect,
      onMessage: (data) => {
        onMessage(data);
        const parsed = JSON.parse(String(data)) as { seq?: number };
        if (typeof parsed.seq === "number") {
          lastSeq = Math.max(lastSeq, parsed.seq);
        }
      },
      windowTarget: env.windowTarget,
      documentTarget: env.documentTarget,
      setTimeoutFn: (cb, ms) => globalThis.setTimeout(cb, ms) as unknown as number,
      clearTimeoutFn: (id) => globalThis.clearTimeout(id),
      setIntervalFn: (cb, ms) => globalThis.setInterval(cb, ms) as unknown as number,
      clearIntervalFn: (id) => globalThis.clearInterval(id),
      heartbeatIntervalMs: 25_000,
      heartbeatTimeoutMs: 10_000,
      rng: () => 1,
    });

    manager.start();
    const first = sockets[0]!;
    first.triggerOpen();

    // 25s elapses -> ping sent
    vi.advanceTimersByTime(25_000);
    expect(first.sent).toEqual([JSON.stringify({ type: "ping" })]);

    // Pong arrives within 10s -> connection stays healthy, pong not forwarded to onMessage, lastSeq unchanged
    vi.advanceTimersByTime(2_000);
    first.triggerMessage(JSON.stringify({ type: "pong" }));
    vi.advanceTimersByTime(9_000);
    expect(first.closed).toBe(false);
    expect(onDisconnect).not.toHaveBeenCalled();
    expect(onMessage).not.toHaveBeenCalled();
    expect(lastSeq).toBe(3);

    // Next ping fires at 50s (36s + 14s = 50s) -> no pong within 10s -> stale socket closed and reconnect scheduled
    vi.advanceTimersByTime(14_000);
    expect(first.sent).toHaveLength(2);
    vi.advanceTimersByTime(10_000);
    expect(first.closed).toBe(true);
    expect(onDisconnect).toHaveBeenCalledTimes(1);

    // Late pong on obsolete socket does not revive it or trigger onMessage
    first.triggerMessage(JSON.stringify({ type: "pong" }));
    expect(sockets).toHaveLength(1);

    // Backoff timer fires (1s when rng=1) -> reconnects with since=3
    vi.advanceTimersByTime(1_000);
    expect(sockets).toHaveLength(2);

    // Dispose cleans up all heartbeat timers (no further pings after 60s)
    manager.dispose();
    vi.advanceTimersByTime(60_000);
    expect(sockets[1]!.sent).toHaveLength(0);
  });

  it("isolates demo cycle rollover deliveries and resets reconnect cursor when sequence restarts", () => {
    const inn1End = { ...makeBall(120), inningsNumber: 1, overNumber: 19, ballNumber: 6 };
    const inn2Start = { ...makeBall(121), inningsNumber: 2, overNumber: 0, ballNumber: 1 };
    const inn2End = { ...makeBall(240), inningsNumber: 2, overNumber: 19, ballNumber: 6 };

    // Normal Innings 1 -> Innings 2 transition preserves sequence and feed
    let list = mergeUniqueBall([inn1End], inn2Start);
    expect(list.map((b) => b.sequence)).toEqual([120, 121]);
    expect(nextReconnectSeq(120, inn2Start, inn1End)).toBe(121);

    // Demo rollover with monotonic sequence (Innings 2 -> Innings 1) clears prior cycle balls
    const rolloverMonotonic = { ...makeBall(241), inningsNumber: 1, overNumber: 0, ballNumber: 1 };
    expect(isNewMatchCycle(inn2End, rolloverMonotonic)).toBe(true);
    list = mergeUniqueBall([inn2Start, inn2End], rolloverMonotonic);
    expect(list.map((b) => b.sequence)).toEqual([241]);
    expect(nextReconnectSeq(240, rolloverMonotonic, inn2End)).toBe(241);

    // Demo rollover where sequence resets back to 1 clears feed and resets reconnect cursor
    const rolloverSeqReset = { ...makeBall(1), inningsNumber: 1, overNumber: 0, ballNumber: 1 };
    expect(isNewMatchCycle(inn2End, rolloverSeqReset)).toBe(true);
    list = mergeUniqueBall([inn2Start, inn2End], rolloverSeqReset);
    expect(list.map((b) => b.sequence)).toEqual([1]);
    expect(nextReconnectSeq(240, rolloverSeqReset, inn2End)).toBe(1);

    // Initial load extraction keeps only the latest cycle
    const extracted = extractLatestCycleBalls([inn1End, inn2Start, inn2End, rolloverMonotonic]);
    expect(extracted.map((b) => b.sequence)).toEqual([241]);
  });

  it("ignores delayed old-cycle (seq 239) and out-of-order (seq 4) messages after new cycle advances to seq 5", () => {
    const old240 = {
      ...makeBall(240),
      inningsNumber: 2,
      overNumber: 19,
      ballNumber: 6,
      createdAt: "2026-12-24T12:00:00.000Z",
    };
    const new1 = {
      ...makeBall(1),
      inningsNumber: 1,
      overNumber: 0,
      ballNumber: 1,
      createdAt: "2026-12-24T12:00:05.000Z",
    };
    const new5 = {
      ...makeBall(5),
      inningsNumber: 1,
      overNumber: 0,
      ballNumber: 5,
      createdAt: "2026-12-24T12:00:20.000Z",
    };
    const delayedOld239 = {
      ...makeBall(239),
      inningsNumber: 2,
      overNumber: 19,
      ballNumber: 5,
      createdAt: "2026-12-24T11:59:57.000Z",
    };
    const delayedOld239SameTimestamp = {
      ...delayedOld239,
      createdAt: new5.createdAt,
    };
    const outOfOrderNew4 = {
      ...makeBall(4),
      inningsNumber: 1,
      overNumber: 0,
      ballNumber: 4,
      createdAt: "2026-12-24T12:00:16.000Z",
    };

    // 1. Old cycle reaches 240, new cycle starts at 1 and advances to 5
    let feed = mergeUniqueBall([old240], new1);
    let cursor = nextReconnectSeq(240, new1, old240);
    expect(feed.map((b) => b.sequence)).toEqual([1]);
    expect(cursor).toBe(1);

    feed = mergeUniqueBall(feed, new5);
    cursor = nextReconnectSeq(cursor, new5, new1);
    expect(feed.map((b) => b.sequence)).toEqual([1, 5]);
    expect(cursor).toBe(5);

    // 2. Delayed old-cycle seq 239 (older timestamp OR same timestamp) must not reset feed or corrupt cursor
    expect(isStaleOrOutOfOrderBall(new5, delayedOld239)).toBe(true);
    expect(isNewMatchCycle(new5, delayedOld239)).toBe(false);
    expect(mergeUniqueBall(feed, delayedOld239).map((b) => b.sequence)).toEqual([1, 5]);
    expect(nextReconnectSeq(cursor, delayedOld239, new5)).toBe(5);

    expect(isStaleOrOutOfOrderBall(new5, delayedOld239SameTimestamp)).toBe(true);
    expect(mergeUniqueBall(feed, delayedOld239SameTimestamp).map((b) => b.sequence)).toEqual([1, 5]);
    expect(nextReconnectSeq(cursor, delayedOld239SameTimestamp, new5)).toBe(5);

    // 3. Delayed out-of-order current-cycle seq 4 must not reset feed or regress cursor
    expect(isStaleOrOutOfOrderBall(new5, outOfOrderNew4)).toBe(true);
    expect(isNewMatchCycle(new5, outOfOrderNew4)).toBe(false);
    expect(mergeUniqueBall(feed, outOfOrderNew4).map((b) => b.sequence)).toEqual([1, 5]);
    expect(nextReconnectSeq(cursor, outOfOrderNew4, new5)).toBe(5);
  });

  it("synchronizes URL search params and browser history between landing and match views", () => {
    expect(resolveViewModeFromSearch("")).toBe("landing");
    expect(resolveViewModeFromSearch("?view=match")).toBe("match");
    expect(resolveViewModeFromSearch("?matchId=demo")).toBe("match");

    expect(buildViewUrl("http://localhost:5173/", "match")).toBe("/?view=match");
    expect(buildViewUrl("http://localhost:5173/?matchId=demo", "match")).toBe("/?matchId=demo");
    expect(buildViewUrl("http://localhost:5173/?view=match", "landing")).toBe("/");
    expect(buildViewUrl("http://localhost:5173/?matchId=demo", "landing")).toBe("/");

    const pushState = vi.fn();
    pushViewHistory(
      "match",
      { pushState },
      { href: "http://localhost:5173/", pathname: "/", search: "", hash: "" },
    );
    expect(pushState).toHaveBeenCalledWith({ view: "match" }, "", "/?view=match");

    // No duplicate pushState when already on target URL
    pushState.mockClear();
    pushViewHistory(
      "match",
      { pushState },
      { href: "http://localhost:5173/?view=match", pathname: "/", search: "?view=match", hash: "" },
    );
    expect(pushState).not.toHaveBeenCalled();

    pushViewHistory(
      "landing",
      { pushState },
      { href: "http://localhost:5173/?view=match", pathname: "/", search: "?view=match", hash: "" },
    );
    expect(pushState).toHaveBeenCalledWith({ view: "landing" }, "", "/");
  });
});
