import type { BallDeliveryDto, MatchSummaryDto, NavSection } from "@krikbuzz/shared";
import { ArrowRight, Loader2, RefreshCw } from "lucide-react";
import type { ApiStatus } from "./Header";

interface LandingPageProps {
  demoMatch: MatchSummaryDto | null;
  recentBalls: BallDeliveryDto[];
  apiStatus: ApiStatus;
  errorMessage: string | null;
  isOffline: boolean;
  onEnterMatchCentre: (section?: NavSection) => void;
  onRetryConnection: () => void;
}

const CAPABILITIES = [
  {
    num: "01",
    title: "Live Ball-by-Ball Updates",
    tag: "WebSocket Feed",
    description:
      "Every legal delivery, wide, no-ball, bye, leg-bye, and wicket streams in strict sequence order with automatic reconnect replay.",
  },
  {
    num: "02",
    title: "Match Predictions & Leaderboard",
    tag: "Over-by-Over",
    description:
      "Call 0–5, 6–10, or 11+ runs before the first ball of the over is bowled. Score 10 points for exact calls and 3 for adjacent.",
  },
  {
    num: "03",
    title: "Fan Zone Chat",
    tag: "AI Moderated",
    description:
      "Real-time matchday conversation with server-enforced rate limits and automated moderation that keeps the stand clean.",
  },
  {
    num: "04",
    title: "Ask Match AI",
    tag: "DB-Grounded",
    description:
      "Ask about current score, top batters, sixes, or the last over. Answers are grounded strictly in persisted match deliveries.",
  },
  {
    num: "05",
    title: "Voice Ask Match",
    tag: "en-IN Speech",
    description:
      "Speak your question using browser speech recognition, edit the transcript if needed, and listen to answers read aloud.",
  },
  {
    num: "06",
    title: "Offline PWA Support",
    tag: "Installable",
    description:
      "Review your last saved scorecard, previously generated AI commentary, and innings summary even when connectivity drops.",
  },
];

const WORKFLOW = [
  {
    step: "01",
    title: "Follow a live match",
    copy: "Watch runs, wickets, overs, and current run rate update delivery by delivery.",
  },
  {
    step: "02",
    title: "Predict the next over",
    copy: "Lock in your run bucket before the over begins and track points live.",
  },
  {
    step: "03",
    title: "Interact with cricket fans",
    copy: "React to boundaries and wickets in the live Fan Zone conversation.",
  },
  {
    step: "04",
    title: "Ask AI about the match",
    copy: "Type or speak a cricket question for instant stats-backed answers.",
  },
];

export function LandingPage({
  demoMatch,
  recentBalls,
  apiStatus,
  errorMessage,
  isOffline,
  onEnterMatchCentre,
  onRetryConnection,
}: LandingPageProps) {
  const activeInnings = demoMatch?.innings.find(
    (i) => i.inningsNumber === demoMatch.currentInnings,
  );
  const latestBall = recentBalls[recentBalls.length - 1] ?? null;

  return (
    <div className="min-h-screen bg-[#f7f5ef] text-[#070e1b]">
      {/* Masthead */}
      <header className="border-t-4 border-[#facc15] border-b border-b-[#070e1b]/15 bg-[#f7f5ef]">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3.5 sm:px-6">
          <div className="flex items-center gap-3">
            <span className="flex h-8 w-8 items-center justify-center bg-[#070e1b] font-mono text-xs font-extrabold tracking-tighter text-[#facc15]">
              KB
            </span>
            <span className="font-display text-xl font-extrabold tracking-wide text-[#070e1b] uppercase">
              Krikbuzz{" "}
              <span className="bg-[#facc15] px-1.5 py-0.5 text-[#070e1b]">Live</span>
            </span>
          </div>

          <nav
            aria-label="Landing navigation"
            className="hidden items-center gap-7 text-xs font-bold tracking-wider text-[#070e1b]/75 uppercase md:flex"
          >
            <a href="#live-preview" className="transition hover:text-[#070e1b]">
              Scoreboard
            </a>
            <a href="#features" className="transition hover:text-[#070e1b]">
              Features
            </a>
            <a href="#how-it-works" className="transition hover:text-[#070e1b]">
              How It Works
            </a>
          </nav>

          <button
            type="button"
            onClick={() => onEnterMatchCentre("live")}
            className="inline-flex items-center gap-2 bg-[#070e1b] px-4 py-2 text-xs font-extrabold tracking-wider text-[#facc15] uppercase transition hover:bg-[#101d35] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#070e1b]"
          >
            Watch Live
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </header>

      {/* Editorial Hero + Dark Navy Broadcast Scoreboard Graphic */}
      <section id="live-preview" className="border-b border-[#070e1b]/15 bg-[#f7f5ef]">
        <div className="mx-auto grid max-w-6xl gap-10 px-4 py-12 sm:px-6 sm:py-16 lg:grid-cols-12 lg:items-end lg:py-20">
          <div className="lg:col-span-7">
            <p className="font-mono text-xs font-bold tracking-[0.2em] text-[#070e1b]/70 uppercase">
              Live Match Centre &bull; T20 Broadcast Telemetry
            </p>
            <h1 className="font-display mt-3 text-4xl font-extrabold tracking-tight text-[#070e1b] uppercase sm:text-6xl lg:text-7xl lg:leading-[0.95]">
              Every Ball.
              <br />
              Every Moment.
              <br />
              <span className="inline-block bg-[#facc15] px-2 text-[#070e1b]">Live.</span>
            </h1>
            <p className="mt-5 max-w-lg text-sm leading-relaxed text-[#070e1b]/80 sm:text-base">
              Your cricket live centre for real-time scores, predictions, fan conversations and
              AI-powered match insights.
            </p>

            <div className="mt-8 flex flex-wrap items-center gap-5">
              <button
                type="button"
                onClick={() => onEnterMatchCentre("live")}
                className="inline-flex min-h-[46px] items-center gap-2.5 bg-[#facc15] px-6 py-3 text-xs font-extrabold tracking-wider text-[#070e1b] uppercase shadow-sm transition hover:bg-[#fde047] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#070e1b]"
              >
                Watch Live
                <ArrowRight className="h-4 w-4" />
              </button>
              <a
                href="#features"
                className="border-b-2 border-[#070e1b] pb-0.5 text-xs font-extrabold tracking-wider text-[#070e1b] uppercase transition hover:opacity-70"
              >
                Explore Features
              </a>
            </div>
          </div>

          {/* Broadcast Lower-Third / Scoreboard Graphic (Real API Data) */}
          <div className="lg:col-span-5">
            <div className="border border-[#070e1b] bg-[#070e1b] text-white shadow-lg">
              <div className="flex items-center justify-between border-b border-[#1b2942] bg-[#050a14] px-4 py-2.5">
                <span className="font-mono text-[11px] font-bold tracking-widest text-[#facc15] uppercase">
                  Demo Match Feed
                </span>
                {isOffline ? (
                  <span className="font-mono text-[10px] font-bold tracking-wider text-amber-300 uppercase">
                    Offline Cache
                  </span>
                ) : demoMatch ? (
                  <span className="flex items-center gap-1.5 font-mono text-[10px] font-bold tracking-wider text-emerald-300 uppercase">
                    <span className="h-1.5 w-1.5 bg-emerald-400" />
                    {demoMatch.status}
                  </span>
                ) : null}
              </div>

              {apiStatus === "loading" && (
                <div className="flex items-center gap-3 px-4 py-10 text-xs text-slate-300">
                  <Loader2 className="h-4 w-4 animate-spin text-[#facc15]" />
                  <span>Connecting to live demo feed...</span>
                </div>
              )}

              {apiStatus === "error" && (
                <div role="alert" className="px-4 py-6">
                  <p className="text-xs font-bold text-rose-300 uppercase">
                    Demo match feed unavailable
                  </p>
                  <p className="mt-1 text-xs text-slate-300">
                    {errorMessage ?? "Unable to reach the match API."}
                  </p>
                  <button
                    type="button"
                    onClick={onRetryConnection}
                    className="mt-3 inline-flex items-center gap-1.5 border border-[#2a3f66] px-3 py-1.5 text-xs font-bold text-slate-200 transition hover:border-[#facc15] hover:text-[#facc15]"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    Retry
                  </button>
                </div>
              )}

              {apiStatus === "online" && !demoMatch && (
                <p className="px-4 py-8 text-xs text-slate-300">
                  No active demo match found. Enter the Match Centre to inspect status.
                </p>
              )}

              {apiStatus === "online" && demoMatch && (
                <div>
                  <div className="border-b border-[#1b2942] px-4 py-3">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="font-display text-lg font-bold tracking-wide text-white uppercase">
                        {demoMatch.teamAShort} vs {demoMatch.teamBShort}
                      </span>
                      <span className="font-mono text-[11px] text-slate-400">
                        {demoMatch.format}
                      </span>
                    </div>
                    <p className="text-xs text-slate-400">{demoMatch.venue}</p>
                  </div>

                  {activeInnings && (
                    <div className="grid grid-cols-3 divide-x divide-[#1b2942] border-b border-[#1b2942]">
                      <div className="col-span-2 bg-[#0b1528] px-4 py-3.5">
                        <div className="font-mono text-[10px] font-bold tracking-wider text-[#facc15] uppercase">
                          {activeInnings.battingTeam} &bull; Inn {activeInnings.inningsNumber}
                        </div>
                        <div className="font-display mt-0.5 text-4xl font-extrabold leading-none tabular-nums text-white">
                          {activeInnings.runs}
                          <span className="text-[#facc15]">/{activeInnings.wickets}</span>
                        </div>
                      </div>
                      <div className="flex flex-col justify-center gap-1 px-4 py-3.5 font-mono text-xs tabular-nums">
                        <div>
                          <span className="text-slate-400">OV </span>
                          <strong className="text-white">{activeInnings.overs}</strong>
                        </div>
                        <div>
                          <span className="text-slate-400">CRR </span>
                          <strong className="text-[#facc15]">
                            {activeInnings.runRate.toFixed(2)}
                          </strong>
                        </div>
                      </div>
                    </div>
                  )}

                  {latestBall && (
                    <div className="border-b border-[#1b2942] px-4 py-3 text-xs">
                      <span className="font-mono font-bold text-[#facc15]">
                        {latestBall.overNumber}.{latestBall.ballNumber}
                      </span>{" "}
                      <span className="text-slate-200">{latestBall.commentary}</span>
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={() => onEnterMatchCentre("live")}
                    className="flex w-full items-center justify-between bg-[#facc15] px-4 py-3 text-xs font-extrabold tracking-wider text-[#070e1b] uppercase transition hover:bg-[#fde047]"
                  >
                    <span>Open Live Match Centre</span>
                    <ArrowRight className="h-4 w-4" />
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Asymmetric Ruled Feature Index */}
      <section id="features" className="mx-auto max-w-6xl px-4 py-14 sm:px-6 sm:py-20">
        <div className="grid gap-10 lg:grid-cols-12">
          <div className="lg:col-span-4">
            <p className="font-mono text-xs font-bold tracking-[0.2em] text-[#070e1b]/70 uppercase">
              Matchday Architecture
            </p>
            <h2 className="font-display mt-2 text-3xl font-extrabold tracking-tight text-[#070e1b] uppercase sm:text-4xl">
              Built for the over in progress.
            </h2>
            <p className="mt-3 text-sm leading-relaxed text-[#070e1b]/75">
              No static refresh buttons or delayed recaps. Every score, prediction, fan message,
              and AI insight updates as the ball is bowled.
            </p>
          </div>

          <div className="divide-y divide-[#070e1b]/15 border-y border-[#070e1b]/15 lg:col-span-8">
            {CAPABILITIES.map((item) => (
              <div
                key={item.num}
                className="grid gap-2 py-4 sm:grid-cols-12 sm:items-baseline sm:gap-4 sm:py-5"
              >
                <div className="flex items-center gap-3 sm:col-span-5">
                  <span className="bg-[#070e1b] px-1.5 py-0.5 font-mono text-[11px] font-bold text-[#facc15]">
                    {item.num}
                  </span>
                  <h3 className="text-sm font-extrabold text-[#070e1b] sm:text-base">
                    {item.title}
                  </h3>
                </div>
                <p className="text-xs leading-relaxed text-[#070e1b]/80 sm:col-span-5 sm:text-sm">
                  {item.description}
                </p>
                <div className="font-mono text-[10px] font-bold tracking-wider text-[#070e1b]/60 uppercase sm:col-span-2 sm:text-right">
                  {item.tag}
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* How It Works */}
      <section id="how-it-works" className="border-t border-[#070e1b]/15 bg-[#f7f5ef]">
        <div className="mx-auto max-w-6xl px-4 py-14 sm:px-6 sm:py-16">
          <div className="flex flex-col justify-between gap-4 border-b border-[#070e1b]/15 pb-6 sm:flex-row sm:items-end">
            <div>
              <p className="font-mono text-xs font-bold tracking-[0.2em] text-[#070e1b]/70 uppercase">
                How It Works
              </p>
              <h2 className="font-display mt-1 text-3xl font-extrabold tracking-tight uppercase sm:text-4xl">
                Four steps on matchday
              </h2>
            </div>
            <button
              type="button"
              onClick={() => onEnterMatchCentre("predictions")}
              className="self-start border-b-2 border-[#070e1b] pb-0.5 text-xs font-extrabold tracking-wider uppercase transition hover:opacity-70 sm:self-auto"
            >
              Jump to Predictions &rarr;
            </button>
          </div>

          <div className="grid divide-y divide-[#070e1b]/15 sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-4 lg:divide-x">
            {WORKFLOW.map((item) => (
              <div key={item.step} className="py-6 sm:px-5 first:sm:pl-0 last:sm:pr-0">
                <span className="inline-block bg-[#070e1b] px-2 py-0.5 font-mono text-xs font-extrabold text-[#facc15]">
                  {item.step}
                </span>
                <h3 className="mt-3 text-base font-extrabold text-[#070e1b]">{item.title}</h3>
                <p className="mt-1.5 text-xs leading-relaxed text-[#070e1b]/80 sm:text-sm">
                  {item.copy}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Final Editorial CTA (Deep Navy Contrast Block) */}
      <section className="bg-[#070e1b] text-white">
        <div className="mx-auto flex max-w-6xl flex-col items-start justify-between gap-6 px-4 py-14 sm:flex-row sm:items-center sm:px-6 sm:py-16">
          <div>
            <h2 className="font-display text-3xl font-extrabold tracking-tight text-white uppercase sm:text-4xl">
              Don&apos;t just watch cricket.{" "}
              <span className="text-[#facc15]">Experience every ball.</span>
            </h2>
          </div>
          <button
            type="button"
            onClick={() => onEnterMatchCentre("live")}
            className="inline-flex shrink-0 items-center gap-2.5 bg-[#facc15] px-6 py-3.5 text-xs font-extrabold tracking-wider text-[#070e1b] uppercase transition hover:bg-[#fde047]"
          >
            Enter Match Centre
            <ArrowRight className="h-4 w-4" />
          </button>
        </div>
      </section>

      {/* Footer */}
      <footer className="border-t border-[#070e1b]/15 bg-[#f7f5ef] py-7 text-[#070e1b]">
        <div className="mx-auto flex max-w-6xl flex-col gap-4 px-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <div className="flex items-center gap-2.5">
            <span className="flex h-7 w-7 items-center justify-center bg-[#070e1b] font-mono text-[11px] font-extrabold text-[#facc15]">
              KB
            </span>
            <span className="font-display text-base font-extrabold tracking-wide uppercase">
              Krikbuzz <span className="bg-[#facc15] px-1">Live</span>
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-5 text-xs font-bold tracking-wider text-[#070e1b]/75 uppercase">
            <button
              type="button"
              onClick={() => onEnterMatchCentre("live")}
              className="transition hover:text-[#070e1b]"
            >
              Watch Live
            </button>
            <button
              type="button"
              onClick={() => onEnterMatchCentre("predictions")}
              className="transition hover:text-[#070e1b]"
            >
              Predictions
            </button>
            <button
              type="button"
              onClick={() => onEnterMatchCentre("leaderboard")}
              className="transition hover:text-[#070e1b]"
            >
              Leaderboard
            </button>
            <button
              type="button"
              onClick={() => onEnterMatchCentre("fan-zone")}
              className="transition hover:text-[#070e1b]"
            >
              Fan Zone
            </button>
          </div>

          <p className="font-mono text-[11px] text-[#070e1b]/60">
            &copy; {new Date().getFullYear()} Krikbuzz Live
          </p>
        </div>
      </footer>
    </div>
  );
}
