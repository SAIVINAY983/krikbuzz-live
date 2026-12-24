import type { LeaderboardEntryDto } from "@krikbuzz/shared";
import { RefreshCw, Trophy } from "lucide-react";

interface LeaderboardPanelProps {
  entries: LeaderboardEntryDto[];
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
}

export function LeaderboardPanel({
  entries,
  loading,
  error,
  onRefresh,
}: LeaderboardPanelProps) {
  return (
    <section
      aria-label="Live Leaderboard"
      className="border border-[#070e1b]/15 bg-white p-4 sm:p-5"
    >
      <div className="flex items-center justify-between gap-2 border-b border-[#070e1b]/10 pb-3">
        <div className="flex items-center gap-2">
          <Trophy className="h-5 w-5 text-[#070e1b]" />
          <h2 className="font-display text-lg font-extrabold tracking-wide text-[#070e1b] uppercase">
            Live Leaderboard
          </h2>
        </div>
        <button
          type="button"
          onClick={onRefresh}
          aria-label="Refresh leaderboard"
          className="inline-flex items-center gap-1.5 border border-[#070e1b]/20 bg-[#f7f5ef] px-2.5 py-1 text-xs font-bold text-[#070e1b] transition hover:border-[#070e1b]"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          Refresh
        </button>
      </div>

      {error ? (
        <p role="alert" className="mt-4 text-xs font-semibold text-rose-700">
          {error}
        </p>
      ) : entries.length === 0 ? (
        <p className="mt-4 border border-dashed border-[#070e1b]/20 bg-[#f7f5ef] px-4 py-6 text-center text-xs text-[#070e1b]/70">
          No predictions scored yet. Lock in a prediction for the next over to enter the standings.
        </p>
      ) : (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[#070e1b]/15 font-mono text-[11px] tracking-wider text-[#070e1b]/60 uppercase">
                <th className="py-2 pr-3 font-bold">Rank</th>
                <th className="py-2 pr-3 font-bold">Fan</th>
                <th className="py-2 pr-3 text-right font-bold">Picks</th>
                <th className="py-2 text-right font-bold">Pts</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#070e1b]/10">
              {entries.map((entry) => (
                <tr key={entry.userId} className="text-[#070e1b] transition hover:bg-[#f7f5ef]">
                  <td className="py-2.5 pr-3">
                    <span
                      className={`inline-flex min-w-[26px] items-center justify-center px-1.5 py-0.5 font-mono text-[11px] font-extrabold ${
                        entry.rank === 1
                          ? "bg-[#facc15] text-[#070e1b]"
                          : entry.rank <= 3
                            ? "bg-[#070e1b] text-[#facc15]"
                            : "text-[#070e1b]/60"
                      }`}
                    >
                      #{entry.rank}
                    </span>
                  </td>
                  <td className="py-2.5 pr-3 font-bold text-[#070e1b]">{entry.displayName}</td>
                  <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-[#070e1b]/65">
                    {entry.predictionCount}
                  </td>
                  <td className="py-2.5 text-right font-mono font-extrabold tabular-nums text-[#070e1b]">
                    {entry.totalPoints}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
