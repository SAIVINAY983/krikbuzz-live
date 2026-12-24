import { AlertTriangle, Inbox, Loader2, RefreshCw } from "lucide-react";
import type { ReactNode } from "react";

interface LoadingStateProps {
  title?: string;
  description?: string;
}

export function LoadingState({
  title = "Connecting to stadium feed",
  description = "Loading live scorecard, ball-by-ball commentary, and fan arena...",
}: LoadingStateProps) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="border border-[#070e1b]/15 bg-white p-6 sm:p-10"
    >
      <div className="flex flex-col items-center text-center">
        <div className="mb-4 flex h-12 w-12 items-center justify-center bg-[#070e1b] text-[#facc15]">
          <Loader2 className="h-6 w-6 animate-spin" />
        </div>
        <h2 className="font-display text-xl font-extrabold text-[#070e1b] uppercase">{title}</h2>
        <p className="mt-1 max-w-md text-sm text-[#070e1b]/70">{description}</p>
      </div>
      <div className="mt-8 grid gap-3 sm:grid-cols-3">
        <div className="h-20 animate-pulse bg-[#f7f5ef]" />
        <div className="h-20 animate-pulse bg-[#f7f5ef]" />
        <div className="h-20 animate-pulse bg-[#f7f5ef]" />
      </div>
    </div>
  );
}

interface ErrorStateProps {
  title?: string;
  message: string;
  onRetry?: () => void;
}

export function ErrorState({
  title = "Match Centre Offline",
  message,
  onRetry,
}: ErrorStateProps) {
  return (
    <div
      role="alert"
      className="flex flex-col items-center justify-center border border-rose-700/30 bg-white px-6 py-14 text-center"
    >
      <div className="mb-4 flex h-12 w-12 items-center justify-center bg-rose-600 text-white">
        <AlertTriangle className="h-6 w-6" />
      </div>
      <h2 className="font-display text-xl font-extrabold text-[#070e1b] uppercase">{title}</h2>
      <p className="mt-1.5 max-w-md text-sm text-[#070e1b]/75">{message}</p>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="mt-6 inline-flex items-center gap-2 bg-[#facc15] px-4 py-2 text-sm font-extrabold text-[#070e1b] uppercase transition hover:bg-[#fde047]"
        >
          <RefreshCw className="h-4 w-4" />
          Retry connection
        </button>
      )}
    </div>
  );
}

interface EmptyStateProps {
  icon?: ReactNode;
  title: string;
  description: string;
  badge?: string;
}

export function EmptyState({ icon, title, description, badge }: EmptyStateProps) {
  return (
    <div className="flex flex-col items-center justify-center border border-dashed border-[#070e1b]/25 bg-white px-6 py-14 text-center">
      <div className="mb-4 flex h-12 w-12 items-center justify-center bg-[#070e1b] text-[#facc15]">
        {icon ?? <Inbox className="h-6 w-6" />}
      </div>
      {badge && (
        <span className="mb-3 inline-flex items-center bg-[#facc15] px-2.5 py-0.5 font-mono text-xs font-extrabold tracking-wide text-[#070e1b] uppercase">
          {badge}
        </span>
      )}
      <h2 className="font-display text-xl font-extrabold text-[#070e1b] uppercase">{title}</h2>
      <p className="mt-1.5 max-w-md text-sm text-[#070e1b]/75">{description}</p>
    </div>
  );
}
