import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from "recharts";
import type { TimeseriesPoint } from "@/lib/types";
import { useChartColors } from "@/hooks/useChartColors";

interface IncidentsOverTimeBarProps {
  data: TimeseriesPoint[];
}

/** Discrete daily bars (not a smoothed curve) so integer incident counts are never interpolated. */
export function IncidentsOverTimeBar({ data }: IncidentsOverTimeBarProps) {
  const c = useChartColors();
  if (data.length === 0) {
    return (
      <div className="flex h-56 items-center justify-center text-sm text-muted">
        No incident history in this window yet
      </div>
    );
  }

  const formatted = data.map((d) => ({
    ...d,
    // Parse at local noon so ISO YYYY-MM-DD never shifts backward in negative UTC offsets.
    label: new Date(`${d.date}T12:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" }),
  }));

  return (
    <div className="h-56">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={formatted} margin={{ top: 8, right: 8, bottom: 0, left: -20 }}>
          <CartesianGrid stroke={c.grid} vertical={false} />
          <XAxis dataKey="label" stroke={c.axis} fontSize={11} tickLine={false} axisLine={false} />
          <YAxis stroke={c.axis} fontSize={12} tickLine={false} axisLine={false} allowDecimals={false} />
          <Tooltip
            contentStyle={{ background: c.tooltipBg, border: `1px solid ${c.tooltipBorder}`, borderRadius: 8, fontSize: 12 }}
            labelStyle={{ color: c.tooltipMuted }}
            itemStyle={{ color: c.tooltipText }}
          />
          <Bar dataKey="count" name="Incidents" fill={c.primary} radius={[4, 4, 0, 0]} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
