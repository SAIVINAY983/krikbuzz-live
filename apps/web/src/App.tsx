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
import { LandingPage } from "./components/LandingPage";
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
import {
  createMatchWsManager,
  extractLatestCycleBalls,
  isNewMatchCycle,
  isStaleOrOutOfOrderBall,
  mergeUniqueBall,
  nextReconnectSeq,
  type MatchWsManager,
} from "./lib/ws-reconnect";
import {
  pushViewHistory,
  resolveViewModeFromSearch,
  type AppViewMode,
} from "./lib/view-history";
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

function getInitialViewMode(): AppViewMode {
  if (typeof window === "undefined") return "landing";
  return resolveViewModeFromSearch(window.location.search);
}

export function App() {
  const [viewMode, setViewMode] = useState<AppViewMode>(getInitialViewMode);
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
  const lastBallRef = useRef<BallDeliveryDto | null>(null);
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
          const sliced = extractLatestCycleBalls(balls, 18);
          const now = Date.now();
          lastSeqRef.current =
            balls.length > 0 ? balls[balls.length - 1]!.sequence : 0;
          lastBallRef.current = sliced[sliced.length - 1] ?? null;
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
          lastBallRef.current =
            cached.recentBalls[cached.recentBalls.length - 1] ?? null;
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
    const handlePopState = () => {
      setViewMode(resolveViewModeFromSearch(window.location.search));
    };
    window.addEventListener("popstate", handlePopState);
    return () => {
      window.removeEventListener("popstate", handlePopState);
    };
  }, []);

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
            const prevBall = lastBallRef.current ?? undefined;
            if (prevBall && isStaleOrOutOfOrderBall(prevBall, ball)) {
              return;
            }
            const rolledOver = prevBall ? isNewMatchCycle(prevBall, ball) : false;
            setRecentBalls((prev) => mergeUniqueBall(prev, ball, 18));
            lastSeqRef.current = nextReconnectSeq(lastSeqRef.current, ball, prevBall);
            lastBallRef.current = ball;
            if (innings) {
              setDemoMatch((prev) => {
                if (!prev) return prev;
                if (rolledOver || (prev.currentInnings === 2 && innings.inningsNumber === 1)) {
                  return {
                    ...prev,
                    currentInnings: innings.inningsNumber,
                    innings: [innings],
                  };
                }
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

  if (viewMode === "landing") {
    return (
      <LandingPage
        demoMatch={demoMatch}
        recentBalls={recentBalls}
        apiStatus={apiStatus}
        errorMessage={errorMessage}
        isOffline={isOffline || showingOfflineCache}
        onEnterMatchCentre={(section = "live") => {
          setActiveSection(section);
          setViewMode("match");
          pushViewHistory("match");
          window.scrollTo({ top: 0, behavior: "smooth" });
        }}
        onRetryConnection={() => setCheckNonce((n) => n + 1)}
      />
    );
  }

  return (
    <div className="flex min-h-screen flex-col bg-[#f7f5ef] text-[#070e1b]">
      <Header
        activeSection={activeSection}
        onSelectSection={setActiveSection}
        apiStatus={apiStatus}
        onGoHome={() => {
          setViewMode("landing");
          pushViewHistory("landing");
        }}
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
                className="flex flex-wrap items-center justify-between gap-3 border border-amber-700/30 bg-amber-50 px-4 py-2.5 text-xs text-amber-900"
              >
                <div className="flex items-center gap-2">
                  <WifiOff className="h-4 w-4 shrink-0 text-amber-700" />
                  <span>
                    <strong>Offline mode:</strong> Live updates are unavailable offline. Showing last saved scorecard
                    {lastUpdatedAt ? ` (last updated ${new Date(lastUpdatedAt).toLocaleTimeString()})` : ""}.
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setCheckNonce((n) => n + 1)}
                  className="border border-amber-700/40 bg-white px-3 py-1 font-bold text-amber-900 transition hover:bg-amber-100"
                >
                  Retry connection
                </button>
              </div>
            )}
            {!isOffline && !showingOfflineCache && !wsConnected && (
              <div
                role="status"
                aria-live="polite"
                className="flex flex-wrap items-center justify-between gap-3 border border-amber-700/30 bg-amber-50 px-4 py-2.5 text-xs text-amber-900"
              >
                <div className="flex items-center gap-2">
                  <WifiOff className="h-4 w-4 shrink-0 text-amber-700" />
                  <span>Live WebSocket disconnected. Reconnecting automatically...</span>
                </div>
                <button
                  type="button"
                  onClick={() => wsManagerRef.current?.reconnectNow()}
                  className="border border-amber-700/40 bg-white px-3 py-1 font-bold text-amber-900 transition hover:bg-amber-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#070e1b]"
                >
                  Reconnect now
                </button>
              </div>
            )}
            <section
              aria-label="Live Match Scoreboard"
              className="border border-[#1b2942] border-t-4 border-t-[#facc15] bg-[#0a1222] shadow-lg"
            >
              <div className="flex flex-col justify-between gap-4 border-b border-[#1b2942] p-4 sm:p-5 lg:flex-row lg:items-center">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2.5 font-mono text-[11px] font-bold tracking-wider uppercase">
                    <span className="inline-flex items-center gap-1.5 bg-[#facc15] px-2 py-0.5 text-[#070e1b]">
                      {demoMatch.status}
                    </span>
                    <span className="text-[#facc15]">{demoMatch.format}</span>
                    <span className="text-slate-400">
                      {demoMatch.teamAShort} vs {demoMatch.teamBShort}
                    </span>
                  </div>
                  <h1 className="font-display mt-2 text-2xl font-extrabold tracking-tight text-white uppercase sm:text-3xl">
                    {demoMatch.title}
                  </h1>
                  <p className="text-xs text-slate-400">{demoMatch.venue}</p>
                  <div className="mt-3">
                    <NotificationOptIn matchId={demoMatch.id} token={token} />
                  </div>
                </div>

                {activeInnings && (
                  <div className="grid grid-cols-3 divide-x divide-[#1b2942] border border-[#1b2942] bg-[#070e1b]">
                    <div className="col-span-2 px-4 py-3 sm:px-5">
                      <div className="font-mono text-[10px] font-bold tracking-wider text-[#facc15] uppercase">
                        {activeInnings.battingTeam} &bull; Inn {activeInnings.inningsNumber}
                      </div>
                      <div className="font-display mt-0.5 text-4xl font-extrabold leading-none tabular-nums text-white sm:text-5xl">
                        {activeInnings.runs}
                        <span className="text-[#facc15]">/{activeInnings.wickets}</span>
                      </div>
                    </div>
                    <div className="flex flex-col justify-center space-y-1 px-4 py-3 font-mono text-xs tabular-nums">
                      <div className="text-slate-200">
                        OV <strong className="text-white">{activeInnings.overs}</strong>
                      </div>
                      <div className="text-[#fde047]">
                        CRR <strong>{activeInnings.runRate.toFixed(2)}</strong>
                      </div>
                      {activeInnings.targetRuns !== null && (
                        <div className="text-sky-300">
                          TGT <strong>{activeInnings.targetRuns}</strong>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {recentBalls.length > 0 && (() => {
                const latest = recentBalls[recentBalls.length - 1]!;
                return (
                  <div className="flex flex-wrap items-center gap-4 border-b border-[#1b2942] bg-[#070e1b] px-4 py-2.5 text-xs sm:px-5">
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono text-[10px] font-bold tracking-wider text-slate-400 uppercase">
                        Batter
                      </span>
                      <span className="font-bold text-white">{latest.batterName}</span>
                    </div>
                    <span className="text-slate-600">|</span>
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono text-[10px] font-bold tracking-wider text-slate-400 uppercase">
                        Bowler
                      </span>
                      <span className="font-bold text-[#facc15]">{latest.bowlerName}</span>
                    </div>
                  </div>
                );
              })()}

              {activeSection === "live" && recentBalls.length > 0 && (
                <div className="p-4 sm:p-5">
                  <div className="flex items-center justify-between">
                    <h2 className="font-mono text-[11px] font-bold tracking-widest text-slate-400 uppercase">
                      Ball-by-Ball Feed
                    </h2>
                    <span className="font-mono text-[11px] text-slate-500">Latest 8</span>
                  </div>
                  <ul className="mt-3 divide-y divide-[#172642] border-y border-[#172642]">
                    {recentBalls
                      .slice(-8)
                      .reverse()
                      .map((ball, idx, arr) => {
                        const prev = arr[idx - 1];
                        const showOverBreak = prev && prev.overNumber !== ball.overNumber;
                        const badgeLabel = ball.isWicket
                          ? "W"
                          : ball.extraType === "WIDE"
                            ? `${ball.totalRuns}WD`
                            : ball.extraType === "NO_BALL"
                              ? `${ball.totalRuns}NB`
                              : ball.extraType === "BYE"
                                ? `${ball.totalRuns}B`
                                : ball.extraType === "LEG_BYE"
                                  ? `${ball.totalRuns}LB`
                                  : `${ball.totalRuns}`;

                        const badgeStyle = ball.isWicket
                          ? "bg-rose-500 text-white"
                          : ball.batterRuns === 6
                            ? "bg-[#facc15] text-[#070e1b]"
                            : ball.batterRuns === 4
                              ? "bg-sky-500 text-slate-950"
                              : ball.extraType !== "NONE"
                                ? "bg-amber-500/20 text-amber-200"
                                : "bg-[#101d35] text-slate-200";

                        return (
                          <li key={ball.id}>
                            {showOverBreak && (
                              <div className="bg-[#070e1b] px-3 py-1 font-mono text-[10px] font-bold tracking-widest text-[#facc15] uppercase">
                                End of Over {ball.overNumber + 1}
                              </div>
                            )}
                            <div className="flex items-center justify-between gap-3 py-2.5 text-xs">
                              <div className="flex min-w-0 items-center gap-3">
                                <span className="shrink-0 font-mono font-bold tabular-nums text-[#facc15]">
                                  {ball.overNumber}.{ball.ballNumber}
                                </span>
                                <span className="break-words text-slate-200">{ball.commentary}</span>
                              </div>
                              <span
                                className={`shrink-0 px-2 py-0.5 font-mono text-[11px] font-extrabold tabular-nums ${badgeStyle}`}
                              >
                                {badgeLabel}
                              </span>
                            </div>
                          </li>
                        );
                      })}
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

      <footer className="border-t border-[#070e1b]/15 bg-[#f7f5ef] py-4 text-center font-mono text-xs text-[#070e1b]/60">
        Krikbuzz Live &bull; Native WebSocket Match Centre
      </footer>
    </div>
  );
}

export default App;
