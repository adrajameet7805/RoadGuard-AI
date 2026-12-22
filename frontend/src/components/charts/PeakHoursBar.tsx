import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Cell } from "recharts";
import { PeakHourPoint } from "@/lib/types";
import { useChartColors } from "@/hooks/useChartColors";

interface PeakHoursBarProps {
  data: PeakHourPoint[];
}

export function PeakHoursBar({ data }: PeakHoursBarProps) {
  const c = useChartColors();
  const maxCount = Math.max(1, ...data.map((d) => d.count));

  return (
    <div className="h-64">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: -20 }}>
          <CartesianGrid stroke={c.grid} vertical={false} />
          <XAxis
            dataKey="hour"
            stroke={c.axis}
            fontSize={11}
            tickLine={false}
            axisLine={false}
            tickFormatter={(h: number) => `${h}`}
            interval={1}
          />
          <YAxis stroke={c.axis} fontSize={12} tickLine={false} axisLine={false} allowDecimals={false} />
          <Tooltip
            contentStyle={{ background: c.tooltipBg, border: `1px solid ${c.tooltipBorder}`, borderRadius: 8, fontSize: 12 }}
            labelFormatter={(h) => `${h}:00 - ${h}:59`}
            itemStyle={{ color: c.tooltipText }}
          />
          <Bar dataKey="count" radius={[4, 4, 0, 0]}>
            {data.map((entry) => (
              <Cell
                key={entry.hour}
                fill={entry.count === maxCount && entry.count > 0 ? c.warning : c.primary}
              />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
