import type { InningsSummaryDto } from "@krikbuzz/shared";
import { FileText, Loader2, RefreshCw } from "lucide-react";

interface InningsSummaryPanelProps {
  summary: InningsSummaryDto | null;
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
  isOffline?: boolean;
  lastUpdatedAt?: number | null;
}

export function InningsSummaryPanel({
  summary,
  loading,
  error,
  onRefresh,
  isOffline = false,
  lastUpdatedAt = null,
}: InningsSummaryPanelProps) {
  return (
    <section
      aria-label="Innings Summary"
      className="rounded-2xl border border-slate-800/90 bg-slate-900/75 p-5 shadow-lg"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <FileText className="h-5 w-5 text-emerald-400" />
          <h2 className="text-base font-semibold text-white">Innings Summary</h2>
        </div>

        <div className="flex items-center gap-2">
          {summary && (
            <span
              className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase ${
                summary.status === "COMPLETED"
                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                  : summary.status === "IN_PROGRESS"
                    ? "border-sky-500/30 bg-sky-500/10 text-sky-300"
                    : "border-slate-700 bg-slate-800 text-slate-300"
              }`}
            >
              {summary.status.replace("_", " ")} &bull; {summary.source}
            </span>
          )}
          <button
            type="button"
            onClick={onRefresh}
            disabled={loading || isOffline}
            aria-label="Refresh innings summary"
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs font-medium text-slate-200 transition hover:bg-slate-700 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </div>
      </div>

      {isOffline && summary && summary.status !== "INSUFFICIENT_DATA" && (
        <p className="mt-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-200">
          Previously generated summary (cached
          {lastUpdatedAt ? ` at ${new Date(lastUpdatedAt).toLocaleTimeString()}` : ""}). Live refresh is unavailable offline.
        </p>
      )}

      {loading && !summary ? (
        <div className="mt-4 flex items-center gap-2 text-xs text-slate-400">
          <Loader2 className="h-4 w-4 animate-spin text-emerald-400" />
          <span>Loading innings summary...</span>
        </div>
      ) : error ? (
        <div
          role="alert"
          className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={onRefresh}
            className="rounded border border-rose-400/30 px-2 py-0.5 font-medium hover:bg-rose-500/20"
          >
            Retry
          </button>
        </div>
      ) : !summary || summary.status === "INSUFFICIENT_DATA" ? (
        <p className="mt-4 rounded-xl border border-dashed border-slate-800 bg-slate-950/50 px-4 py-6 text-center text-xs text-slate-400">
          {summary?.headline ?? "No innings summary available yet."}
        </p>
      ) : (
        <div className="mt-4 space-y-3">
          <p className="text-sm font-medium text-emerald-200">{summary.headline}</p>
          <ul className="space-y-2">
            {summary.highlights.map((item, idx) => (
              <li
                key={idx}
                className="flex items-start gap-2.5 rounded-xl border border-slate-800/80 bg-slate-950/60 px-3.5 py-2.5 text-xs text-slate-200"
              >
                <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-500/15 font-mono text-[11px] font-bold text-emerald-300">
                  {idx + 1}
                </span>
                <span className="leading-relaxed">{item}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
