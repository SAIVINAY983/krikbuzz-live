export type AppViewMode = "landing" | "match";

export function resolveViewModeFromSearch(search: string): AppViewMode {
  try {
    const params = new URLSearchParams(search);
    if (params.has("matchId") || params.get("view") === "match") {
      return "match";
    }
  } catch {
    // Ignore URL parse error
  }
  return "landing";
}

export function buildViewUrl(currentHref: string, target: AppViewMode): string {
  try {
    const url = new URL(currentHref, "http://localhost");
    if (target === "match") {
      if (!url.searchParams.has("matchId")) {
        url.searchParams.set("view", "match");
      }
    } else {
      url.searchParams.delete("view");
      url.searchParams.delete("matchId");
    }
    const query = url.searchParams.toString();
    return `${url.pathname}${query ? `?${query}` : ""}${url.hash}`;
  } catch {
    return target === "match" ? "/?view=match" : "/";
  }
}

export function pushViewHistory(
  target: AppViewMode,
  historyObj: Pick<History, "pushState"> | undefined = typeof window !== "undefined"
    ? window.history
    : undefined,
  locationObj: Pick<Location, "href" | "pathname" | "search" | "hash"> | undefined =
    typeof window !== "undefined" ? window.location : undefined,
): void {
  if (!historyObj || !locationObj) return;
  const nextUrl = buildViewUrl(locationObj.href, target);
  const currentUrl = `${locationObj.pathname}${locationObj.search}${locationObj.hash}`;
  if (nextUrl !== currentUrl) {
    historyObj.pushState({ view: target }, "", nextUrl);
  }
}
