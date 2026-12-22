import { confidenceText } from "@/lib/live";
import { Badge } from "@/components/ui/Badge";

export interface TrackRowData { id: number; cls: string; confidence: number | null; flagged: boolean }

export function TrackedObjects({ rows, simulated, max = 8 }: { rows: TrackRowData[]; simulated?: boolean; max?: number }) {
  if (rows.length === 0) return <p role="status" className="px-1 py-4 text-center text-sm text-muted">No vehicles in view at this moment.</p>;
  const shown = [...rows].sort((a, b) => Number(b.flagged) - Number(a.flagged) || a.id - b.id).slice(0, max);
  return (
    <div>
      <table className="w-full text-left text-sm">
        <caption className="sr-only">Objects tracked in the current frame</caption>
        <thead><tr className="text-xs text-muted"><th scope="col" className="py-1 font-medium">ID</th><th scope="col" className="py-1 font-medium">Class</th><th scope="col" className="py-1 font-medium">Confidence</th><th scope="col" className="py-1 font-medium">State</th></tr></thead>
        <tbody className="divide-y divide-line">
          {shown.map((r) => (
            <tr key={r.id}>
              <td className="numeric py-1.5">#{r.id}</td>
              <td className="py-1.5 capitalize">{r.cls}</td>
              <td className="numeric py-1.5">{confidenceText(r.confidence)}</td>
              <td className="py-1.5">{r.flagged ? <Badge severity="High">Flagged</Badge> : <span className="text-muted">Tracking</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length > max && <p className="mt-1 text-xs text-muted">+{rows.length - max} more not shown</p>}
      {simulated && <p className="mt-2 text-xs text-muted">Simulated detections have no model confidence, so none is shown.</p>}
    </div>
  );
}
