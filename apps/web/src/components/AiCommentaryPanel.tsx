import type { BallDeliveryDto } from "@krikbuzz/shared";
import { AlertCircle, Loader2, Mic } from "lucide-react";
import type { CachedAiCommentary } from "../lib/offline-scorecard";

interface AiCommentaryPanelProps {
  recentBalls: BallDeliveryDto[];
  isOffline?: boolean;
  cachedCommentary?: CachedAiCommentary | null;
  lastUpdatedAt?: number | null;
}

export function AiCommentaryPanel({
  recentBalls,
  isOffline = false,
  cachedCommentary = null,
  lastUpdatedAt = null,
}: AiCommentaryPanelProps) {
  const latestBall = recentBalls[recentBalls.length - 1] ?? null;
  const historicalBalls = recentBalls.slice(-6, -1).reverse();

  return (
    <section
      aria-label="AI Ball Commentary"
      className="rounded-2xl border border-slate-800/90 bg-slate-900/75 p-5 shadow-lg"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Mic className="h-5 w-5 text-emerald-400" />
          <h2 className="text-base font-semibold text-white">Ball Commentary</h2>
        </div>
        {latestBall && (
          <div className="flex items-center gap-1.5">
            {latestBall.commentarySource && (
              <span
                className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase ${
                  latestBall.commentarySource === "AI"
                    ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                    : "border-amber-500/30 bg-amber-500/10 text-amber-300"
                }`}
              >
                {latestBall.commentarySource}
              </span>
            )}
            <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 font-mono text-xs font-medium text-emerald-300">
              Over {latestBall.overNumber}.{latestBall.ballNumber}
            </span>
          </div>
        )}
      </div>

      {isOffline && (
        <p className="mt-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-200">
          Previously generated commentary (cached
          {lastUpdatedAt ? ` at ${new Date(lastUpdatedAt).toLocaleTimeString()}` : ""}). Live AI commentary is unavailable offline.
        </p>
      )}

      {!latestBall ? (
        cachedCommentary ? (
          <div className="mt-4 rounded-xl border border-slate-800 bg-slate-950/75 p-4">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>
                {cachedCommentary.bowlerName} to {cachedCommentary.batterName}
              </span>
              <span className="font-mono text-emerald-300">
                Over {cachedCommentary.overNumber}.{cachedCommentary.ballNumber}
              </span>
            </div>
            <p className="mt-2 text-sm leading-relaxed text-white">
              {cachedCommentary.commentary}
            </p>
          </div>
        ) : (
          <p className="mt-4 rounded-xl border border-dashed border-slate-800 bg-slate-950/50 px-4 py-6 text-center text-xs text-slate-400">
            Waiting for the next delivery to generate AI commentary...
          </p>
        )
      ) : (
        <div className="mt-4 space-y-3">
          <div
            aria-live="polite"
            className="rounded-xl border border-slate-800 bg-slate-950/75 p-4"
          >
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>
                {latestBall.bowlerName} to {latestBall.batterName}
              </span>
              <span className="font-mono font-semibold text-emerald-300">
                {latestBall.isWicket ? "WICKET" : `${latestBall.totalRuns} run(s)`}
              </span>
            </div>

            {latestBall.commentaryStatus === "PENDING" && !isOffline && (
              <div className="mt-2.5 flex items-center gap-2 text-xs text-amber-300">
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>Generating Gemini AI commentary...</span>
              </div>
            )}

            {latestBall.commentaryStatus === "PENDING" && isOffline && (
              <p className="mt-2 text-sm leading-relaxed text-slate-200">
                {cachedCommentary?.commentary ?? latestBall.commentary}
              </p>
            )}

            {latestBall.commentaryStatus === "COMPLETED" && latestBall.aiCommentary && (
              <p className="mt-2 text-sm leading-relaxed text-white">
                {latestBall.aiCommentary}
              </p>
            )}

            {latestBall.commentaryStatus === "FAILED" && (
              <div className="mt-2 space-y-1.5">
                <div className="flex items-center gap-1.5 text-xs text-rose-300">
                  <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                  <span>
                    AI commentary unavailable
                    {latestBall.commentaryError ? `: ${latestBall.commentaryError}` : "."}
                  </span>
                </div>
                <p className="text-xs text-slate-300">{latestBall.commentary}</p>
              </div>
            )}
          </div>

          {historicalBalls.length > 0 && (
            <div>
              <h3 className="text-xs font-semibold tracking-wide text-slate-400 uppercase">
                Previous Commentary
              </h3>
              <ul className="mt-2 space-y-1.5">
                {historicalBalls.map((ball) => (
                  <li
                    key={ball.id}
                    className="rounded-lg bg-slate-950/50 px-3 py-2 text-xs text-slate-300"
                  >
                    <span className="mr-2 font-mono font-semibold text-emerald-400">
                      {ball.overNumber}.{ball.ballNumber}
                    </span>
                    <span>
                      {ball.commentaryStatus === "COMPLETED" && ball.aiCommentary
                        ? ball.aiCommentary
                        : ball.commentary}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
