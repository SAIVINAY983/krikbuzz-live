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
      <div className="mx-auto flex max-w-6xl flex-col gap-3 px-4 py-3.5 sm:px-6 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-400 to-teal-600 text-slate-950 shadow-lg shadow-emerald-500/20">
              <Flame className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-lg font-bold tracking-tight text-white">
                  Krikbuzz <span className="text-emerald-400">Live</span>
                </span>
                <span className="rounded border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-semibold tracking-wider text-emerald-300 uppercase">
                  Match Centre
                </span>
              </div>
              <p className="text-xs text-slate-400">Real-Time Cricket Telemetry &amp; Fan Hub</p>
            </div>
          </div>

          <div className="flex items-center gap-2 rounded-full border border-slate-800 bg-slate-900/90 px-3 py-1 text-xs font-medium lg:hidden">
            <StatusIndicator status={apiStatus} />
          </div>
        </div>

        <nav aria-label="Primary" className="flex items-center gap-1.5 overflow-x-auto pb-0.5 lg:pb-0">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectSection(item.id)}
                aria-current={isActive ? "page" : undefined}
                className={`inline-flex shrink-0 items-center gap-2 rounded-lg px-3.5 py-2 text-sm font-medium transition ${
                  isActive
                    ? "bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/40"
                    : "text-slate-400 hover:bg-slate-900 hover:text-slate-100"
                }`}
              >
                <Icon className="h-4 w-4" />
                <span>{item.label}</span>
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
