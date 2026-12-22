import { HTMLAttributes } from "react";
import { cn } from "@/lib/cn";

interface CardProps extends HTMLAttributes<HTMLDivElement> {
  interactive?: boolean;
}

/** The base surface for every panel in the app. Deliberately a hairline
 * border, not a drop shadow — the "SaaS card kit" look (identical soft
 * shadow under every card) is what we're avoiding. Shadow is reserved for
 * things that actually float above content: modals, popovers, toasts. */
export function Card({ className, interactive, children, ...props }: CardProps) {
  return (
    <div
      className={cn(
        "surface-card rounded-md border border-ink-border bg-ink-800 p-5",
        interactive && "transition-colors hover:border-ink-600 cursor-pointer",
        className
      )}
      {...props}
    >
      {children}
    </div>
  );
}

export function CardHeader({ className, children, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={cn("flex items-center justify-between mb-4", className)} {...props}>
      {children}
    </div>
  );
}

export function CardTitle({ className, children, ...props }: HTMLAttributes<HTMLHeadingElement>) {
  return (
    <h3 className={cn("text-base font-medium text-text-primary", className)} {...props}>
      {children}
    </h3>
  );
}
