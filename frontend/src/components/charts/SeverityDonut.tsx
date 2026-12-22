import { PieChart, Pie, Cell, ResponsiveContainer, Tooltip } from "recharts";
import { Severity } from "@/lib/types";
import { useChartColors } from "@/hooks/useChartColors";

interface SeverityDonutProps {
  data: Record<Severity, number>;
}

export function SeverityDonut({ data }: SeverityDonutProps) {
  const c = useChartColors();
  // Fixed meaning everywhere: green = low, amber = medium, red = high.
  const COLORS: Record<Severity, string> = { Low: c.success, Medium: c.warning, High: c.danger };
  const entries = (["Low", "Medium", "High"] as Severity[]).map((severity) => ({
    name: severity,
    value: data[severity] ?? 0,
  }));
  const total = entries.reduce((sum, e) => sum + e.value, 0);

  if (total === 0) {
    return (
      <div className="flex h-48 items-center justify-center text-sm text-text-muted">
        No incidents to summarize yet
      </div>
    );
  }

  return (
    <div className="relative h-48">
      <ResponsiveContainer width="100%" height="100%">
        <PieChart>
          <Pie data={entries} dataKey="value" nameKey="name" innerRadius={55} outerRadius={78} paddingAngle={3} stroke="none">
            {entries.map((entry) => (
              <Cell key={entry.name} fill={COLORS[entry.name as Severity]} />
            ))}
          </Pie>
          <Tooltip
            contentStyle={{ background: c.tooltipBg, border: `1px solid ${c.tooltipBorder}`, borderRadius: 8, fontSize: 12 }}
            itemStyle={{ color: c.tooltipText }}
          />
        </PieChart>
      </ResponsiveContainer>
      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
        <span className="numeric text-2xl font-semibold text-text-primary">{total}</span>
        <span className="text-xs text-text-secondary">total</span>
      </div>
    </div>
  );
}
