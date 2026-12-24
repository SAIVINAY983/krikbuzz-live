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
      className="border border-[#070e1b]/15 bg-white p-4 sm:p-5"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="flex h-6 w-6 items-center justify-center bg-[#070e1b] text-[#facc15]">
            <Mic className="h-3.5 w-3.5" />
          </span>
          <h2 className="text-base font-bold text-[#070e1b]">Ball Commentary</h2>
        </div>
        {latestBall && (
          <div className="flex items-center gap-1.5">
            {latestBall.commentarySource && (
              <span
                className={`border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${
                  latestBall.commentarySource === "AI"
                    ? "border-[#070e1b] bg-[#070e1b] text-[#facc15]"
                    : "border-amber-600/30 bg-amber-50 text-amber-900"
                }`}
              >
                {latestBall.commentarySource}
              </span>
            )}
            <span className="border border-[#070e1b]/20 bg-[#f7f5ef] px-2.5 py-0.5 font-mono text-xs font-semibold text-[#070e1b]">
              Over {latestBall.overNumber}.{latestBall.ballNumber}
            </span>
          </div>
        )}
      </div>

      {isOffline && (
        <p className="mt-2 border border-amber-600/30 bg-amber-50 px-2.5 py-1.5 text-[11px] font-medium text-amber-900">
          Previously generated commentary (cached
          {lastUpdatedAt ? ` at ${new Date(lastUpdatedAt).toLocaleTimeString()}` : ""}). Live AI commentary is unavailable offline.
        </p>
      )}

      {!latestBall ? (
        cachedCommentary ? (
          <div className="mt-4 border border-[#070e1b]/15 bg-[#f7f5ef] p-4">
            <div className="flex items-center justify-between text-xs text-[#070e1b]/65">
              <span>
                {cachedCommentary.bowlerName} to {cachedCommentary.batterName}
              </span>
              <span className="font-mono font-semibold text-[#070e1b]">
                Over {cachedCommentary.overNumber}.{cachedCommentary.ballNumber}
              </span>
            </div>
            <p className="mt-2 text-sm leading-relaxed text-[#070e1b]">
              {cachedCommentary.commentary}
            </p>
          </div>
        ) : (
          <p className="mt-4 border border-dashed border-[#070e1b]/20 bg-[#f7f5ef] px-4 py-6 text-center text-xs text-[#070e1b]/65">
            Waiting for the next delivery to generate AI commentary...
          </p>
        )
      ) : (
        <div className="mt-4 space-y-3">
          <div
            aria-live="polite"
            className="border border-[#070e1b]/15 bg-[#f7f5ef] p-4"
          >
            <div className="flex items-center justify-between text-xs text-[#070e1b]/65">
              <span>
                {latestBall.bowlerName} to {latestBall.batterName}
              </span>
              <span className="font-mono font-bold text-[#070e1b]">
                {latestBall.isWicket ? "WICKET" : `${latestBall.totalRuns} run(s)`}
              </span>
            </div>

            {latestBall.commentaryStatus === "PENDING" && !isOffline && (
              <div className="mt-2.5 flex items-center gap-2 text-xs font-medium text-[#070e1b]/75">
                <Loader2 className="h-4 w-4 animate-spin text-[#070e1b]" />
                <span>Generating AI commentary...</span>
              </div>
            )}

            {latestBall.commentaryStatus === "PENDING" && isOffline && (
              <p className="mt-2 text-sm leading-relaxed text-[#070e1b]">
                {cachedCommentary?.commentary ?? latestBall.commentary}
              </p>
            )}

            {latestBall.commentaryStatus === "COMPLETED" && latestBall.aiCommentary && (
              <p className="mt-2 text-sm leading-relaxed text-[#070e1b]">
                {latestBall.aiCommentary}
              </p>
            )}

            {latestBall.commentaryStatus === "FAILED" && (
              <div className="mt-2 space-y-1.5">
                <div className="flex items-center gap-1.5 text-xs font-medium text-rose-800">
                  <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                  <span>
                    AI commentary unavailable
                    {latestBall.commentaryError ? `: ${latestBall.commentaryError}` : "."}
                  </span>
                </div>
                <p className="text-xs text-[#070e1b]/80">{latestBall.commentary}</p>
              </div>
            )}
          </div>

          {historicalBalls.length > 0 && (
            <div>
              <h3 className="text-xs font-bold tracking-wide text-[#070e1b]/60 uppercase">
                Previous Commentary
              </h3>
              <ul className="mt-2 space-y-1.5">
                {historicalBalls.map((ball) => (
                  <li
                    key={ball.id}
                    className="border border-[#070e1b]/10 bg-[#f7f5ef] px-3 py-2 text-xs text-[#070e1b]/85"
                  >
                    <span className="mr-2 font-mono font-bold text-[#070e1b]">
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
