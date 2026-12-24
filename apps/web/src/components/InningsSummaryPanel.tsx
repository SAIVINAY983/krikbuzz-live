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
      className="border border-[#070e1b]/15 bg-white p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#070e1b]/10 pb-3">
        <div className="flex items-center gap-2">
          <FileText className="h-5 w-5 text-[#070e1b]" />
          <h2 className="font-display text-lg font-extrabold tracking-wide text-[#070e1b] uppercase">
            Innings Summary
          </h2>
        </div>

        <div className="flex items-center gap-2">
          {summary && (
            <span
              className={`px-2 py-0.5 font-mono text-[10px] font-extrabold uppercase ${
                summary.status === "COMPLETED"
                  ? "bg-[#facc15] text-[#070e1b]"
                  : summary.status === "IN_PROGRESS"
                    ? "bg-[#070e1b] text-[#facc15]"
                    : "border border-[#070e1b]/20 bg-[#f7f5ef] text-[#070e1b]"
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
            className="inline-flex items-center gap-1.5 border border-[#070e1b]/20 bg-[#f7f5ef] px-2.5 py-1 text-xs font-bold text-[#070e1b] transition hover:border-[#070e1b] disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </div>
      </div>

      {isOffline && summary && summary.status !== "INSUFFICIENT_DATA" && (
        <p className="mt-3 border border-amber-700/30 bg-amber-50 px-2.5 py-1.5 text-[11px] font-medium text-amber-900">
          Previously generated summary (cached
          {lastUpdatedAt ? ` at ${new Date(lastUpdatedAt).toLocaleTimeString()}` : ""}). Live refresh is unavailable offline.
        </p>
      )}

      {loading && !summary ? (
        <div className="mt-4 flex items-center gap-2 text-xs text-[#070e1b]/65">
          <Loader2 className="h-4 w-4 animate-spin text-[#070e1b]" />
          <span>Loading innings summary...</span>
        </div>
      ) : error ? (
        <div
          role="alert"
          className="mt-4 flex flex-wrap items-center justify-between gap-2 border border-rose-700/30 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-900"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={onRefresh}
            className="border border-rose-700/40 px-2 py-0.5 font-bold hover:bg-rose-100"
          >
            Retry
          </button>
        </div>
      ) : !summary || summary.status === "INSUFFICIENT_DATA" ? (
        <p className="mt-4 border border-dashed border-[#070e1b]/20 bg-[#f7f5ef] px-4 py-6 text-center text-xs text-[#070e1b]/65">
          {summary?.headline ?? "No innings summary available yet."}
        </p>
      ) : (
        <div className="mt-4 space-y-3">
          <p className="text-sm font-extrabold text-[#070e1b]">{summary.headline}</p>
          <ul className="space-y-2">
            {summary.highlights.map((item, idx) => (
              <li
                key={idx}
                className="flex items-start gap-2.5 border border-[#070e1b]/10 bg-[#f7f5ef] px-3.5 py-2.5 text-xs text-[#070e1b]"
              >
                <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center bg-[#070e1b] font-mono text-[11px] font-extrabold text-[#facc15]">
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
