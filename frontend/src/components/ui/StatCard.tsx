import { useEffect, useRef, useState } from "react";
import { LucideIcon } from "lucide-react";
import { Card } from "./Card";
import { cn } from "@/lib/cn";

export interface StatTrend {
  label: string;
  tone?: "up" | "down" | "neutral";
}

interface StatCardProps {
  label: string;
  value: number | null | undefined;
  suffix?: string;
  icon: LucideIcon;
  tone?: "neutral" | "danger" | "warning" | "success" | "info";
  loading?: boolean;
  /** Optional honest reason displayed when `value` is null/undefined. */
  unavailableReason?: string;
  hint?: string;
  trend?: StatTrend;
}

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || !window.matchMedia) return true;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** Animates from 0 to `value` once on mount/update unless prefers-reduced-motion is set. */
function useCountUp(target: number, durationMs = 240) {
  const [value, setValue] = useState(() => (prefersReducedMotion() ? target : 0));
  const startRef = useRef<number | null>(null);

  useEffect(() => {
    if (prefersReducedMotion()) {
      setValue(target);
      return;
    }
    let frame: number;
    startRef.current = null;

    const step = (timestamp: number) => {
      if (startRef.current === null) startRef.current = timestamp;
      const progress = Math.min(1, (timestamp - startRef.current) / durationMs);
      const eased = 1 - Math.pow(1 - progress, 3);
      setValue(target * eased);
      if (progress < 1) frame = requestAnimationFrame(step);
    };

    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [target, durationMs]);

  return value;
}

const toneClasses: Record<NonNullable<StatCardProps["tone"]>, string> = {
  neutral: "text-text-primary",
  danger: "text-danger-text",
  warning: "text-warning-text",
  success: "text-success-text",
  info: "text-info-text",
};

const trendToneClasses = {
  up: "text-success-text",
  down: "text-danger-text",
  neutral: "text-muted",
};

export function StatCard({
  label,
  value,
  suffix = "",
  icon: Icon,
  tone = "neutral",
  loading,
  unavailableReason,
  hint,
  trend,
}: StatCardProps) {
  const isMissing = value === null || value === undefined || Number.isNaN(value);
  const animated = useCountUp(isMissing ? 0 : value);

  if (loading) {
    return (
      <Card aria-busy="true">
        <div className="mb-3 h-4 w-24 rounded bg-ink-700 animate-pulse" />
        <div className="h-9 w-20 rounded bg-ink-700 animate-pulse" />
        {hint !== undefined && <div className="mt-2 h-3 w-28 rounded bg-ink-700 animate-pulse" />}
      </Card>
    );
  }

  return (
    <Card>
      <div className="flex items-start justify-between gap-2">
        <span className="text-sm text-text-secondary">{label}</span>
        <Icon className="size-4 shrink-0 text-text-muted" aria-hidden="true" />
      </div>
      {isMissing ? (
        <>
          <div className="mt-2 text-base font-medium text-muted">Not available</div>
          {unavailableReason && <p className="mt-1 text-xs text-muted">{unavailableReason}</p>}
        </>
      ) : (
        <>
          <div className="mt-2 flex items-baseline justify-between gap-2">
            <div className={cn("numeric text-2xl font-semibold", toneClasses[tone])}>
              {Math.round(animated).toLocaleString()}
              {suffix}
            </div>
            {trend && (
              <span className={cn("text-xs font-medium", trendToneClasses[trend.tone ?? "neutral"])}>
                {trend.label}
              </span>
            )}
          </div>
          {hint && <p className="mt-1 text-xs text-muted">{hint}</p>}
        </>
      )}
    </Card>
  );
}
