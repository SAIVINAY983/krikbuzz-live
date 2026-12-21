const matchLocks = new Map<string, Promise<unknown>>();

export function runSerializedForMatch<T>(matchId: string, task: () => Promise<T>): Promise<T> {
  const prev = matchLocks.get(matchId) ?? Promise.resolve();
  const next = prev.catch(() => undefined).then(task);
  matchLocks.set(matchId, next);
  return next.finally(() => {
    if (matchLocks.get(matchId) === next) {
      matchLocks.delete(matchId);
    }
  });
}
