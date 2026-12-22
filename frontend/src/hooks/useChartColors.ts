import { useEffect, useState } from "react";
import { useTheme } from "./useTheme";

export interface ChartColors {
  grid: string; axis: string; tooltipBg: string; tooltipBorder: string; tooltipText: string;
  tooltipMuted: string; primary: string; warning: string; danger: string; success: string;
}

function css(name: string): string {
  const raw = getComputedStyle(document.documentElement).getPropertyValue(`--c-${name}`).trim();
  return `rgb(${raw.split(/\s+/).join(", ")})`;
}

export function readChartColors(): ChartColors {
  return {
    grid: css("border"), axis: css("muted"), tooltipBg: css("elevated"), tooltipBorder: css("border"),
    tooltipText: css("text"), tooltipMuted: css("text-2"), primary: css("primary"),
    warning: css("warning"), danger: css("danger"), success: css("success"),
  };
}

/** SVG charts need real colour strings, so read the CSS variables again whenever the theme flips. */
export function useChartColors(): ChartColors {
  const { theme } = useTheme();
  const [colors, setColors] = useState<ChartColors>(readChartColors);
  useEffect(() => setColors(readChartColors()), [theme]);
  return colors;
}
