// Two small, generic helpers shared by any screen that (a) re-fetches on a changing filter (a period,
// a tab) and must never show a slow older request's answer over a newer one, or (b) pages through a
// keyset-ordered RPC (filled_at desc, id desc) via a `before` cursor. No imports, so `node --test`
// runs this directly.

/**
 * Keeps whichever of `current` / `arriving` has the higher-or-equal id. `>=`, not `>`, on purpose: one
 * request id legitimately dispatches more than once in sequence (its own "loading" update, then its
 * real result) and the later of those two must always win — only a STRICTLY LOWER id (a slower,
 * genuinely older request) is ever rejected. Call this every time a request's state changes, regardless
 * of arrival order: a slow request for an old filter (period, tab, station) can never replace what a
 * newer, faster request already showed.
 */
export function latestResult<T>(
  current: { id: number; value: T } | undefined,
  arriving: { id: number; value: T },
): { id: number; value: T } {
  return !current || arriving.id >= current.id ? arriving : current;
}

/** The `before` cursor for the next page, from the last row of the current one (filled_at/id keyset). */
export function nextKeysetCursor(rows: { at: string; id: string }[]): { beforeAt: string; beforeId: string } | undefined {
  const last = rows.at(-1);
  return last ? { beforeAt: last.at, beforeId: last.id } : undefined;
}
