export class GeminiHttpError extends Error {
  public readonly status: number;
  public readonly retryAfterMs?: number;

  constructor(message: string, status: number, retryAfterMs?: number) {
    super(message);
    this.name = "GeminiHttpError";
    this.status = status;
    this.retryAfterMs = retryAfterMs;
  }
}

export function parseRetryAfterMs(headerValue: string | null): number | undefined {
  if (!headerValue) return undefined;
  const trimmed = headerValue.trim();
  const seconds = Number(trimmed);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.ceil(seconds * 1000);
  }
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) {
    return Math.max(0, dateMs - Date.now());
  }
  return undefined;
}

export class GeminiCoordinator {
  private interactiveInFlight = 0;
  private lastBackgroundRequestAt = 0;
  private interactiveWaiters: Array<() => void> = [];

  public get activeInteractiveCount(): number {
    return this.interactiveInFlight;
  }

  public async runInteractive<T>(fn: () => Promise<T>): Promise<T> {
    this.interactiveInFlight += 1;
    try {
      return await fn();
    } finally {
      this.interactiveInFlight -= 1;
      if (this.interactiveInFlight === 0) {
        const waiters = this.interactiveWaiters.splice(0);
        for (const wake of waiters) {
          wake();
        }
      }
    }
  }

  public async waitForBackgroundSlot(minIntervalMs: number): Promise<void> {
    while (true) {
      if (this.interactiveInFlight > 0) {
        await new Promise<void>((resolve) => {
          this.interactiveWaiters.push(resolve);
        });
        continue;
      }

      const elapsed = Date.now() - this.lastBackgroundRequestAt;
      if (this.lastBackgroundRequestAt > 0 && elapsed < minIntervalMs) {
        await new Promise<void>((resolve) =>
          setTimeout(resolve, minIntervalMs - elapsed),
        );
        continue;
      }

      this.lastBackgroundRequestAt = Date.now();
      return;
    }
  }

  public reset(): void {
    this.interactiveInFlight = 0;
    this.lastBackgroundRequestAt = 0;
    const waiters = this.interactiveWaiters.splice(0);
    for (const wake of waiters) {
      wake();
    }
  }
}

export const geminiCoordinator = new GeminiCoordinator();
