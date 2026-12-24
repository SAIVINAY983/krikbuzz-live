import type {
  BallBroadcastPayload,
  BallDeliveryDto,
  ChatMessageDto,
  InningsSummaryDto,
  LeaderboardEntryDto,
  MatchSummaryDto,
  NavSection,
  PredictionDto,
  PublicUser,
  WsChatMessage,
  WsCommentaryMessage,
  WsServerMessage,
} from "@krikbuzz/shared";
import { Radio, WifiOff } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { AiCommentaryPanel } from "./components/AiCommentaryPanel";
import { AskMatchPanel } from "./components/AskMatchPanel";
import { AuthBar } from "./components/AuthBar";
import { FanZoneChat } from "./components/FanZoneChat";
import { Header, type ApiStatus } from "./components/Header";
import { InningsSummaryPanel } from "./components/InningsSummaryPanel";
import { LeaderboardPanel } from "./components/LeaderboardPanel";
import { NotificationOptIn } from "./components/NotificationOptIn";
import { PredictionPanel } from "./components/PredictionPanel";
import { EmptyState, ErrorState, LoadingState } from "./components/StateViews";
import {
  buildMatchWsUrl,
  fetchApiHealth,
  fetchChatMessages,
  fetchInningsSummary,
  fetchLeaderboard,
  fetchMatchBalls,
  fetchMatches,
  fetchMyPredictions,
} from "./lib/api";
import { createMatchWsManager, mergeUniqueBall, type MatchWsManager } from "./lib/ws-reconnect";
import {
  extractLatestCompletedCommentary,
  loadOfflineScorecard,
  saveOfflineScorecard,
  type CachedAiCommentary,
} from "./lib/offline-scorecard";

const TOKEN_STORAGE_KEY = "krikbuzz_auth_token";
const USER_STORAGE_KEY = "krikbuzz_auth_user";

function loadStoredAuth(): { token: string | null; user: PublicUser | null } {
  try {
    const token = localStorage.getItem(TOKEN_STORAGE_KEY);
    const rawUser = localStorage.getItem(USER_STORAGE_KEY);
    if (!token || !rawUser) return { token: null, user: null };
    return { token, user: JSON.parse(rawUser) as PublicUser };
  } catch {
    return { token: null, user: null };
  }
}

export function App() {
  const [activeSection, setActiveSection] = useState<NavSection>("live");
  const [apiStatus, setApiStatus] = useState<ApiStatus>("loading");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [checkNonce, setCheckNonce] = useState(0);

  const initialAuth = useRef(loadStoredAuth());
  const [token, setToken] = useState<string | null>(initialAuth.current.token);
  const [user, setUser] = useState<PublicUser | null>(initialAuth.current.user);

  const [demoMatch, setDemoMatch] = useState<MatchSummaryDto | null>(null);
  const [recentBalls, setRecentBalls] = useState<BallDeliveryDto[]>([]);
  const [chatMessages, setChatMessages] = useState<ChatMessageDto[]>([]);
  const [wsConnected, setWsConnected] = useState(false);
  const [isOffline, setIsOffline] = useState(() =>
    typeof navigator !== "undefined" ? !navigator.onLine : false,
  );
  const [showingOfflineCache, setShowingOfflineCache] = useState(false);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<number | null>(null);
  const [cachedAiCommentary, setCachedAiCommentary] =
    useState<CachedAiCommentary | null>(null);
  const wsManagerRef = useRef<MatchWsManager | null>(null);
  const [myPredictions, setMyPredictions] = useState<PredictionDto[]>([]);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntryDto[]>([]);
  const [leaderboardLoading, setLeaderboardLoading] = useState(false);
  const [leaderboardError, setLeaderboardError] = useState<string | null>(null);
  const [inningsSummary, setInningsSummary] = useState<InningsSummaryDto | null>(null);
  const [summaryLoading, setSummaryLoading] = useState(false);
  const [summaryError, setSummaryError] = useState<string | null>(null);

  const lastSeqRef = useRef(0);
  const tokenRef = useRef(token);
  tokenRef.current = token;

  const refreshLeaderboard = useCallback(async (matchId: string) => {
    setLeaderboardLoading(true);
    setLeaderboardError(null);
    try {
      const entries = await fetchLeaderboard(matchId);
      setLeaderboard(entries);
    } catch (err) {
      setLeaderboardError(
        err instanceof Error ? err.message : "Failed to load leaderboard",
      );
    } finally {
      setLeaderboardLoading(false);
    }
  }, []);

  const refreshMyPredictions = useCallback(async (matchId: string, authToken: string) => {
    try {
      const preds = await fetchMyPredictions(matchId, authToken);
      setMyPredictions(preds);
    } catch {
      // Ignore transient prediction list fetch failure
    }
  }, []);

  const refreshInningsSummary = useCallback(async (matchId: string) => {
    setSummaryLoading(true);
    setSummaryError(null);
    try {
      const summary = await fetchInningsSummary(matchId);
      setInningsSummary(summary);
    } catch (err) {
      setSummaryError(
        err instanceof Error ? err.message : "Failed to load innings summary",
      );
    } finally {
      setSummaryLoading(false);
    }
  }, []);

  const initializeMatchCentre = useCallback(
    async (signal?: AbortSignal) => {
      setApiStatus("loading");
      setErrorMessage(null);
      try {
        const result = await fetchApiHealth(signal);
        if (result.status !== "ok") {
          setApiStatus("error");
          setErrorMessage("Unexpected health payload received from API.");
          return;
        }
        setApiStatus("online");

        const matches = await fetchMatches(signal);
        const demo = matches.find((m) => m.id === "demo") ?? matches[0] ?? null;

        if (demo) {
          const [balls, entries, messages, summary] = await Promise.all([
            fetchMatchBalls(demo.id, 0, signal),
            fetchLeaderboard(demo.id, signal),
            fetchChatMessages(demo.id, signal),
            fetchInningsSummary(demo.id, undefined, signal).catch(() => null),
          ]);
          const sliced = balls.slice(-18);
          const now = Date.now();
          lastSeqRef.current =
            balls.length > 0 ? balls[balls.length - 1]!.sequence : 0;
          setRecentBalls(sliced);
          setLeaderboard(entries);
          setChatMessages(messages);
          setInningsSummary(summary);
          setIsOffline(false);
          setShowingOfflineCache(false);
          setLastUpdatedAt(now);
          setCachedAiCommentary(extractLatestCompletedCommentary(sliced, now));
          saveOfflineScorecard(demo, sliced, now, undefined, { inningsSummary: summary });
        }
        setDemoMatch(demo);
      } catch (err) {
        if (signal?.aborted) return;
        const cached = loadOfflineScorecard("demo");
        if (cached) {
          setDemoMatch(cached.match);
          setRecentBalls(cached.recentBalls);
          setInningsSummary(cached.inningsSummary ?? null);
          setCachedAiCommentary(cached.latestAiCommentary ?? null);
          setLastUpdatedAt(cached.updatedAt);
          lastSeqRef.current = cached.lastSequence;
          setShowingOfflineCache(true);
          setIsOffline(true);
          setApiStatus("online");
          return;
        }
        setApiStatus("error");
        setErrorMessage(
          err instanceof Error
            ? err.message
            : "Unable to reach the Krikbuzz Live backend service.",
        );
      }
    },
    [],
  );

  useEffect(() => {
    const handleOnline = () => {
      setIsOffline(false);
      setCheckNonce((n) => n + 1);
    };
    const handleOffline = () => {
      setIsOffline(true);
    };
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void initializeMatchCentre(controller.signal);
    return () => controller.abort();
  }, [initializeMatchCentre, checkNonce]);

  useEffect(() => {
    if (!demoMatch || !token) {
      setMyPredictions([]);
      return;
    }
    void refreshMyPredictions(demoMatch.id, token);
  }, [demoMatch?.id, token, refreshMyPredictions]);

  useEffect(() => {
    if (!demoMatch || showingOfflineCache) return;
    const now = Date.now();
    setLastUpdatedAt(now);
    const latestComm = extractLatestCompletedCommentary(recentBalls, now);
    if (latestComm) {
      setCachedAiCommentary(latestComm);
    }
    saveOfflineScorecard(demoMatch, recentBalls, now, undefined, { inningsSummary });
  }, [demoMatch, recentBalls, inningsSummary, showingOfflineCache]);

  useEffect(() => {
    if (!demoMatch || apiStatus !== "online" || showingOfflineCache) return;
    const matchId = demoMatch.id;

    const manager = createMatchWsManager({
      getUrl: () => buildMatchWsUrl(matchId, lastSeqRef.current),
      onOpen: () => setWsConnected(true),
      onDisconnect: () => setWsConnected(false),
      onMessage: (data) => {
        try {
          const raw = JSON.parse(String(data)) as
            | WsServerMessage<BallBroadcastPayload>
            | WsChatMessage
            | WsCommentaryMessage
            | { type: "pong" }
            | { type: "connection.ack" };

          if (raw.type === "pong" || raw.type === "connection.ack") {
            return;
          }

          if (raw.type === "commentary" && raw.payload && "ballId" in raw.payload) {
            const comm = raw.payload;
            setRecentBalls((prev) =>
              prev.map((b) =>
                b.id === comm.ballId || b.sequence === comm.seq
                  ? {
                      ...b,
                      aiCommentary: comm.commentary,
                      commentaryStatus: comm.status,
                      commentarySource: comm.source,
                      commentaryError: comm.error ?? null,
                    }
                  : b,
              ),
            );
            return;
          }

          if (raw.type === "chat" && raw.payload && "message" in raw.payload) {
            const chatMsg = raw.payload.message;
            setChatMessages((prev) => {
              if (prev.some((m) => m.id === chatMsg.id)) return prev;
              return [...prev, chatMsg].slice(-50);
            });
            return;
          }

          const msg = raw as WsServerMessage<BallBroadcastPayload>;
          if (msg.type === "ball" && msg.payload?.ball) {
            const { ball, innings } = msg.payload;
            setRecentBalls((prev) => mergeUniqueBall(prev, ball, 18));
            lastSeqRef.current = Math.max(lastSeqRef.current, ball.sequence);
            if (innings) {
              setDemoMatch((prev) => {
                if (!prev) return prev;
                const updatedInnings = prev.innings.some(
                  (i) => i.inningsNumber === innings.inningsNumber,
                )
                  ? prev.innings.map((i) =>
                      i.inningsNumber === innings.inningsNumber ? innings : i,
                    )
                  : [...prev.innings, innings];
                return {
                  ...prev,
                  currentInnings: innings.inningsNumber,
                  innings: updatedInnings,
                };
              });

              if (ball.isLegalDelivery && innings.legalBalls % 6 === 0) {
                void refreshLeaderboard(matchId);
                if (tokenRef.current) {
                  void refreshMyPredictions(matchId, tokenRef.current);
                }
              }
            }
          }
        } catch {
          // Ignore malformed WS frames
        }
      },
    });

    wsManagerRef.current = manager;
    manager.start();

    return () => {
      manager.dispose();
      if (wsManagerRef.current === manager) {
        wsManagerRef.current = null;
      }
    };
  }, [demoMatch?.id, apiStatus, showingOfflineCache, refreshLeaderboard, refreshMyPredictions]);

  function handleAuthenticated(newToken: string, newUser: PublicUser) {
    localStorage.setItem(TOKEN_STORAGE_KEY, newToken);
    localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(newUser));
    setToken(newToken);
    setUser(newUser);
  }

  function handleLogout() {
    localStorage.removeItem(TOKEN_STORAGE_KEY);
    localStorage.removeItem(USER_STORAGE_KEY);
    setToken(null);
    setUser(null);
    setMyPredictions([]);
  }

  const activeInnings = demoMatch?.innings.find(
    (i) => i.inningsNumber === demoMatch.currentInnings,
  );

  return (
    <div className="flex min-h-screen flex-col">
      <Header
        activeSection={activeSection}
        onSelectSection={setActiveSection}
        apiStatus={apiStatus}
      />

      <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-6 px-4 py-6 sm:px-6">
        <AuthBar
          user={user}
          onAuthenticated={handleAuthenticated}
          onLogout={handleLogout}
        />

        {apiStatus === "loading" && <LoadingState />}
        {apiStatus === "error" && (
          <ErrorState
            message={errorMessage ?? "Unable to connect to backend API."}
            onRetry={() => setCheckNonce((n) => n + 1)}
          />
        )}

        {apiStatus === "online" && !demoMatch && (
          <EmptyState
            icon={<Radio className="h-6 w-6" />}
            badge="Live Feed Ready"
            title="No active match found"
            description="Start the backend simulator to stream the live demo match."
          />
        )}

        {apiStatus === "online" && demoMatch && (
          <>
            {(isOffline || showingOfflineCache) && (
              <div
                role="status"
                aria-live="polite"
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/40 bg-amber-500/15 px-4 py-2.5 text-xs text-amber-100"
              >
                <div className="flex items-center gap-2">
                  <WifiOff className="h-4 w-4 shrink-0 text-amber-300" />
                  <span>
                    <strong>Offline mode:</strong> Live updates are unavailable offline. Showing last saved scorecard
                    {lastUpdatedAt ? ` (last updated ${new Date(lastUpdatedAt).toLocaleTimeString()})` : ""}.
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setCheckNonce((n) => n + 1)}
                  className="rounded-lg border border-amber-400/30 bg-amber-500/20 px-3 py-1 font-medium text-amber-100 transition hover:bg-amber-500/30"
                >
                  Retry connection
                </button>
              </div>
            )}
            {!isOffline && !showingOfflineCache && !wsConnected && (
              <div
                role="status"
                aria-live="polite"
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200"
              >
                <div className="flex items-center gap-2">
                  <WifiOff className="h-4 w-4 shrink-0 text-amber-400" />
                  <span>Live WebSocket disconnected. Reconnecting automatically...</span>
                </div>
                <button
                  type="button"
                  onClick={() => wsManagerRef.current?.reconnectNow()}
                  className="rounded-lg border border-amber-400/30 bg-amber-500/15 px-3 py-1 font-medium text-amber-100 transition hover:bg-amber-500/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
                >
                  Reconnect now
                </button>
              </div>
            )}
            <section className="rounded-2xl border border-slate-800/90 bg-gradient-to-br from-slate-900/95 via-slate-900/80 to-emerald-950/30 p-4 shadow-xl sm:p-6">
              <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <div className="inline-flex items-center gap-2 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-xs font-semibold text-emerald-300">
                    <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
                    {demoMatch.status} &bull; {demoMatch.format}
                  </div>
                  <h1 className="mt-2 text-xl font-bold tracking-tight text-white sm:text-2xl">
                    {demoMatch.title}
                  </h1>
                  <p className="mt-0.5 text-xs text-slate-400">{demoMatch.venue}</p>
                  <div className="mt-3">
                    <NotificationOptIn matchId={demoMatch.id} token={token} />
                  </div>
                </div>

                {activeInnings && (
                  <div className="flex items-center gap-5 rounded-xl border border-slate-800 bg-slate-950/75 px-4 py-3">
                    <div>
                      <div className="text-xs font-medium text-slate-400">
                        {activeInnings.battingTeam} (Inn {activeInnings.inningsNumber})
                      </div>
                      <div className="font-mono text-2xl font-bold text-white">
                        {activeInnings.runs}/{activeInnings.wickets}
                      </div>
                    </div>
                    <div className="h-9 w-px bg-slate-800" />
                    <div className="text-right font-mono text-xs">
                      <div className="text-slate-200">Overs: {activeInnings.overs}</div>
                      <div className="mt-0.5 text-emerald-300">
                        CRR: {activeInnings.runRate.toFixed(2)}
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {activeSection === "live" && recentBalls.length > 0 && (
                <div className="mt-5 border-t border-slate-800/80 pt-4">
                  <h2 className="text-xs font-semibold tracking-wide text-slate-400 uppercase">
                    Recent Deliveries
                  </h2>
                  <ul className="mt-2.5 space-y-1.5">
                    {recentBalls
                      .slice(-5)
                      .reverse()
                      .map((ball) => (
                        <li
                          key={ball.id}
                          className="flex items-center justify-between gap-3 rounded-lg bg-slate-950/60 px-3 py-2 text-xs"
                        >
                          <div className="flex min-w-0 items-center gap-2.5">
                            <span className="shrink-0 font-mono font-semibold text-emerald-300">
                              {ball.overNumber}.{ball.ballNumber}
                            </span>
                            <span className="break-words text-slate-200">{ball.commentary}</span>
                          </div>
                          <span
                            className={`shrink-0 rounded px-2 py-0.5 font-mono font-bold ${
                              ball.isWicket
                                ? "bg-rose-500/20 text-rose-300"
                                : ball.totalRuns >= 4
                                  ? "bg-emerald-500/20 text-emerald-300"
                                  : "bg-slate-800 text-slate-200"
                            }`}
                          >
                            {ball.isWicket ? "W" : `${ball.totalRuns}`}
                          </span>
                        </li>
                      ))}
                  </ul>
                </div>
              )}
            </section>

            <div className="grid gap-6 lg:grid-cols-2">
              {(activeSection === "live" || activeSection === "predictions") && (
                <PredictionPanel
                  match={demoMatch}
                  activeInnings={activeInnings}
                  recentBalls={recentBalls}
                  token={token}
                  user={user}
                  myPredictions={myPredictions}
                  onPredictionCreated={(pred) => {
                    setMyPredictions((prev) => [...prev, pred]);
                    void refreshLeaderboard(demoMatch.id);
                  }}
                />
              )}

              {(activeSection === "live" || activeSection === "leaderboard") && (
                <LeaderboardPanel
                  entries={leaderboard}
                  loading={leaderboardLoading}
                  error={leaderboardError}
                  onRefresh={() => void refreshLeaderboard(demoMatch.id)}
                />
              )}
            </div>

            {activeSection === "live" && (
              <>
                <div className="grid gap-6 lg:grid-cols-2">
                  <AiCommentaryPanel
                    recentBalls={recentBalls}
                    isOffline={isOffline || showingOfflineCache}
                    cachedCommentary={cachedAiCommentary}
                    lastUpdatedAt={lastUpdatedAt}
                  />
                  <AskMatchPanel
                    matchId={demoMatch.id}
                    token={token}
                    user={user}
                    isOffline={isOffline || showingOfflineCache}
                  />
                </div>
                <InningsSummaryPanel
                  summary={inningsSummary}
                  loading={summaryLoading}
                  error={summaryError}
                  onRefresh={() => void refreshInningsSummary(demoMatch.id)}
                  isOffline={isOffline || showingOfflineCache}
                  lastUpdatedAt={lastUpdatedAt}
                />
              </>
            )}

            {activeSection === "fan-zone" && (
              <FanZoneChat
                matchId={demoMatch.id}
                messages={chatMessages}
                token={token}
                user={user}
                wsConnected={wsConnected}
                onMessageSent={(saved) => {
                  setChatMessages((prev) => {
                    if (prev.some((m) => m.id === saved.id)) return prev;
                    return [...prev, saved].slice(-50);
                  });
                }}
              />
            )}
          </>
        )}
      </main>

      <footer className="border-t border-slate-900 bg-slate-950/60 py-4 text-center text-xs text-slate-500">
        Krikbuzz Live &bull; Native WebSocket Match Centre
      </footer>
    </div>
  );
}

export default App;
