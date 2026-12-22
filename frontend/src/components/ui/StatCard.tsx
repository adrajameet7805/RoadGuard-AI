import { useEffect, useRef, useState } from "react";
import { LucideIcon } from "lucide-react";
import { Card } from "./Card";
import { cn } from "@/lib/cn";

interface StatCardProps {
  label: string;
  value: number;
  suffix?: string;
  icon: LucideIcon;
  tone?: "neutral" | "danger" | "success";
  loading?: boolean;
}

/** Animates from 0 to `value` once, on mount/update — the one deliberate
 * motion moment on the dashboard, not a hover-transition on every card. */
function useCountUp(target: number, durationMs = 700) {
  const [value, setValue] = useState(0);
  const startRef = useRef<number | null>(null);

  useEffect(() => {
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

const toneClasses = {
  neutral: "text-text-primary",
  danger: "text-danger-text",
  success: "text-success-text",
};

export function StatCard({ label, value, suffix = "", icon: Icon, tone = "neutral", loading }: StatCardProps) {
  const animated = useCountUp(value);

  if (loading) {
    return (
      <Card>
        <div className="h-4 w-24 rounded bg-ink-700 animate-pulse mb-3" />
        <div className="h-9 w-16 rounded bg-ink-700 animate-pulse" />
      </Card>
    );
  }

  return (
    <Card>
      <div className="flex items-start justify-between">
        <span className="text-sm text-text-secondary">{label}</span>
        <Icon className="size-4 text-text-muted" aria-hidden="true" />
      </div>
      <div className={cn("numeric mt-2 text-2xl font-semibold", toneClasses[tone])}>
        {Math.round(animated).toLocaleString()}
        {suffix}
      </div>
    </Card>
  );
}
