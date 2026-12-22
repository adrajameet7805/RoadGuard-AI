/** Shown briefly while a lazy-loaded page chunk downloads. Reserves the
 * same vertical rhythm as real page content so it doesn't cause layout
 * shift when the real page swaps in. */
export function RouteLoadingFallback() {
  return (
    <div className="flex flex-col gap-6" aria-busy="true" aria-live="polite">
      <div className="h-6 w-48 animate-pulse rounded bg-ink-700" />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[...Array(4)].map((_, i) => (
          <div key={i} className="h-24 animate-pulse rounded-md border border-ink-border bg-ink-800" />
        ))}
      </div>
      <div className="h-64 animate-pulse rounded-md border border-ink-border bg-ink-800" />
    </div>
  );
}
