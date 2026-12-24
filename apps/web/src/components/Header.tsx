import type { NavSection } from "@krikbuzz/shared";
import { Menu, MessageSquare, Radio, Target, Trophy, X } from "lucide-react";
import { useState, type ComponentType } from "react";

export interface NavItem {
  id: NavSection;
  label: string;
  shortLabel: string;
  icon: ComponentType<{ className?: string }>;
}

export const NAV_ITEMS: NavItem[] = [
  { id: "live", label: "Live", shortLabel: "Live", icon: Radio },
  { id: "predictions", label: "Predictions", shortLabel: "Predict", icon: Target },
  { id: "leaderboard", label: "Leaderboard", shortLabel: "Ranks", icon: Trophy },
  { id: "fan-zone", label: "Fan Zone", shortLabel: "Chat", icon: MessageSquare },
];

export type ApiStatus = "loading" | "online" | "error";

interface HeaderProps {
  activeSection: NavSection;
  onSelectSection: (section: NavSection) => void;
  apiStatus: ApiStatus;
  onGoHome?: () => void;
}

export function Header({
  activeSection,
  onSelectSection,
  apiStatus,
  onGoHome,
}: HeaderProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  return (
    <header className="sticky top-0 z-30 border-t-4 border-[#facc15] border-b border-b-[#070e1b]/15 bg-[#f7f5ef]">
      <div className="mx-auto flex max-w-6xl flex-col gap-2 px-3 py-2.5 sm:px-6 sm:py-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex min-w-0 items-center justify-between gap-2">
          <button
            type="button"
            onClick={onGoHome}
            className="flex min-w-0 items-center gap-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#070e1b]"
          >
            <div className="flex h-9 w-9 shrink-0 items-center justify-center bg-[#070e1b] font-mono text-sm font-black tracking-tighter text-[#facc15] sm:h-10 sm:w-10">
              KB
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="font-display truncate text-lg font-extrabold tracking-wide text-[#070e1b] uppercase sm:text-xl">
                  Krikbuzz <span className="bg-[#facc15] px-1">Live</span>
                </span>
              </div>
              <p className="hidden truncate text-[11px] font-medium text-[#070e1b]/65 sm:block">
                Ball-by-Ball Match Centre
              </p>
            </div>
          </button>

          <div className="flex shrink-0 items-center gap-2 lg:hidden">
            <div className="flex items-center gap-1.5 border border-[#070e1b]/20 bg-white px-2.5 py-1 text-[11px] font-bold">
              <StatusIndicator status={apiStatus} />
            </div>
            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              aria-expanded={mobileMenuOpen}
              aria-label={mobileMenuOpen ? "Close navigation menu" : "Open navigation menu"}
              className="inline-flex h-9 w-9 items-center justify-center border border-[#070e1b]/20 bg-white text-[#070e1b] transition hover:border-[#070e1b] sm:hidden"
            >
              {mobileMenuOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
            </button>
          </div>
        </div>

        <nav
          aria-label="Primary"
          className={`${
            mobileMenuOpen ? "grid" : "hidden sm:flex"
          } grid-cols-2 gap-1.5 pt-1 sm:items-center sm:gap-1.5 sm:pt-0`}
        >
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  onSelectSection(item.id);
                  setMobileMenuOpen(false);
                }}
                aria-current={isActive ? "page" : undefined}
                className={`inline-flex min-h-[40px] items-center justify-center gap-1.5 px-3 py-2 text-xs font-bold tracking-wide uppercase transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#070e1b] sm:text-xs ${
                  isActive
                    ? "bg-[#070e1b] text-[#facc15]"
                    : "border border-[#070e1b]/15 bg-white text-[#070e1b]/80 hover:border-[#070e1b] hover:text-[#070e1b] sm:border-transparent sm:bg-transparent"
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        {!mobileMenuOpen && (
          <nav aria-label="Quick section tabs" className="grid grid-cols-4 gap-1 sm:hidden">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive = activeSection === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectSection(item.id)}
                  aria-current={isActive ? "page" : undefined}
                  className={`inline-flex min-h-[36px] items-center justify-center gap-1 px-1.5 py-1 text-[11px] font-bold uppercase transition ${
                    isActive
                      ? "bg-[#070e1b] text-[#facc15]"
                      : "border border-[#070e1b]/15 bg-white text-[#070e1b]"
                  }`}
                >
                  <Icon className="h-3 w-3 shrink-0" />
                  <span>{item.shortLabel}</span>
                </button>
              );
            })}
          </nav>
        )}

        <div className="hidden items-center gap-2 border border-[#070e1b]/20 bg-white px-3 py-1.5 text-xs font-bold lg:flex">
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
        <span className="h-2 w-2 animate-pulse bg-[#facc15]" />
        <span className="text-[#070e1b]">Connecting</span>
      </>
    );
  }

  if (status === "error") {
    return (
      <>
        <span className="h-2 w-2 bg-rose-600" />
        <span className="text-rose-700">API Offline</span>
      </>
    );
  }

  return (
    <>
      <span className="h-2 w-2 bg-emerald-600" />
      <span className="text-[#070e1b]">API Online</span>
    </>
  );
}
