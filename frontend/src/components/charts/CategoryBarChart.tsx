import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Cell } from "recharts";
import { useChartColors } from "@/hooks/useChartColors";

export interface CategoryBarDatum {
  label: string;
  count: number;
  tone?: "primary" | "warning" | "danger" | "success" | "muted";
}

interface CategoryBarChartProps {
  data: CategoryBarDatum[];
  unitLabel?: string;
}

export function CategoryBarChart({ data, unitLabel = "Incidents" }: CategoryBarChartProps) {
  const c = useChartColors();
  const toneColor: Record<NonNullable<CategoryBarDatum["tone"]>, string> = {
    primary: c.primary,
    warning: c.warning,
    danger: c.danger,
    success: c.success,
    muted: c.axis,
  };

  return (
    <div className="h-56">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: -20 }}>
          <CartesianGrid stroke={c.grid} vertical={false} />
          <XAxis dataKey="label" stroke={c.axis} fontSize={11} tickLine={false} axisLine={false} />
          <YAxis stroke={c.axis} fontSize={12} tickLine={false} axisLine={false} allowDecimals={false} />
          <Tooltip
            contentStyle={{ background: c.tooltipBg, border: `1px solid ${c.tooltipBorder}`, borderRadius: 8, fontSize: 12 }}
            labelStyle={{ color: c.tooltipMuted }}
            itemStyle={{ color: c.tooltipText }}
          />
          <Bar dataKey="count" name={unitLabel} radius={[4, 4, 0, 0]}>
            {data.map((entry) => (
              <Cell key={entry.label} fill={toneColor[entry.tone ?? "primary"]} />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
