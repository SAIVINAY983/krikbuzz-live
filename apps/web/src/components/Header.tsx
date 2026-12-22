import type { NavSection } from "@krikbuzz/shared";
import { Flame, MessageSquare, Radio, Target, Trophy } from "lucide-react";
import type { ComponentType } from "react";

export interface NavItem {
  id: NavSection;
  label: string;
  icon: ComponentType<{ className?: string }>;
}

export const NAV_ITEMS: NavItem[] = [
  { id: "live", label: "Live", icon: Radio },
  { id: "predictions", label: "Predictions", icon: Target },
  { id: "leaderboard", label: "Leaderboard", icon: Trophy },
  { id: "fan-zone", label: "Fan Zone", icon: MessageSquare },
];

export type ApiStatus = "loading" | "online" | "error";

interface HeaderProps {
  activeSection: NavSection;
  onSelectSection: (section: NavSection) => void;
  apiStatus: ApiStatus;
}

export function Header({ activeSection, onSelectSection, apiStatus }: HeaderProps) {
  return (
    <header className="sticky top-0 z-30 border-b border-slate-800/80 bg-slate-950/85 backdrop-blur-md">
      <div className="mx-auto flex max-w-6xl flex-col gap-2.5 px-3 py-3 sm:gap-3 sm:px-6 sm:py-3.5 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex min-w-0 items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2 sm:gap-3">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-400 to-teal-600 text-slate-950 shadow-lg shadow-emerald-500/20 sm:h-10 sm:w-10">
              <Flame className="h-4 w-4 sm:h-5 sm:w-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="truncate text-sm font-bold tracking-tight text-white sm:text-lg">
                  Krikbuzz <span className="text-emerald-400">Live</span>
                </span>
                <span className="hidden rounded border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-semibold tracking-wider text-emerald-300 uppercase sm:inline-block">
                  Match Centre
                </span>
              </div>
              <p className="hidden truncate text-xs text-slate-400 sm:block">
                Real-Time Cricket Telemetry &amp; Fan Hub
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5 rounded-full border border-slate-800 bg-slate-900/90 px-2.5 py-1 text-[11px] font-medium sm:text-xs lg:hidden">
            <StatusIndicator status={apiStatus} />
          </div>
        </div>

        <nav aria-label="Primary" className="grid grid-cols-4 gap-1 sm:flex sm:items-center sm:gap-1.5">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectSection(item.id)}
                aria-current={isActive ? "page" : undefined}
                className={`inline-flex min-h-[40px] items-center justify-center gap-1 rounded-lg px-1.5 py-1.5 text-[11px] font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 sm:shrink-0 sm:gap-2 sm:px-3.5 sm:py-2 sm:text-sm ${
                  isActive
                    ? "bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/40"
                    : "text-slate-400 hover:bg-slate-900 hover:text-slate-100"
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0 sm:h-4 sm:w-4" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="hidden items-center gap-2 rounded-full border border-slate-800 bg-slate-900/90 px-3 py-1.5 text-xs font-medium lg:flex">
          <StatusIndicator status={apiStatus} />
        </div>
      </div>
    </header>
  );
}

function StatusIndicator({ status }: { status: ApiStatus }) {
  if (status === "loading") {
    return (
      <>
        <span className="h-2 w-2 animate-pulse rounded-full bg-amber-400" />
        <span className="text-amber-300">Checking API</span>
      </>
    );
  }

  if (status === "error") {
    return (
      <>
        <span className="h-2 w-2 rounded-full bg-rose-500" />
        <span className="text-rose-300">API Offline</span>
      </>
    );
  }

  return (
    <>
      <span className="h-2 w-2 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.8)]" />
      <span className="text-emerald-300">API Online</span>
    </>
  );
}
