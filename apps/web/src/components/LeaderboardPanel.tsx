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
    <div className="rounded-2xl border border-slate-800/90 bg-slate-900/75 p-5 shadow-lg">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Trophy className="h-5 w-5 text-amber-400" />
          <h2 className="text-base font-semibold text-white">Live Leaderboard</h2>
        </div>
        <button
          type="button"
          onClick={onRefresh}
          aria-label="Refresh leaderboard"
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs font-medium text-slate-200 transition hover:bg-slate-700"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          Refresh
        </button>
      </div>

      {error ? (
        <p role="alert" className="mt-4 text-xs text-rose-300">
          {error}
        </p>
      ) : entries.length === 0 ? (
        <p className="mt-4 rounded-xl border border-dashed border-slate-800 bg-slate-950/50 px-4 py-6 text-center text-xs text-slate-400">
          No predictions scored yet. Submit a prediction for the next over to enter the standings.
        </p>
      ) : (
        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-800 text-slate-400">
                <th className="py-2 pr-3 font-medium">Rank</th>
                <th className="py-2 pr-3 font-medium">Fan</th>
                <th className="py-2 pr-3 text-right font-medium">Predictions</th>
                <th className="py-2 text-right font-medium">Points</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {entries.map((entry) => (
                <tr key={entry.userId} className="text-slate-200">
                  <td className="py-2.5 pr-3 font-mono font-semibold text-emerald-300">
                    #{entry.rank}
                  </td>
                  <td className="py-2.5 pr-3 font-medium text-white">{entry.displayName}</td>
                  <td className="py-2.5 pr-3 text-right font-mono text-slate-400">
                    {entry.predictionCount}
                  </td>
                  <td className="py-2.5 text-right font-mono font-bold text-amber-300">
                    {entry.totalPoints}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
