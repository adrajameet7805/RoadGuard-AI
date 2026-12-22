/** The API stores UTC. Older responses were naive ("2026-12-16T10:00:00"), which
 * browsers read as LOCAL time. This makes both forms mean UTC. */
export function parseServerDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const hasZone = /(Z|[+-]\d{2}:?\d{2})$/.test(value);
  const d = new Date(hasZone ? value : value + "Z");
  return Number.isNaN(d.getTime()) ? null : d;
}

export function timeAgo(value: string | null | undefined, now: number = Date.now()): string {
  const d = parseServerDate(value);
  if (!d) return "Not available";
  const s = Math.max(0, Math.round((now - d.getTime()) / 1000));
  if (s < 10) return "just now";
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}
