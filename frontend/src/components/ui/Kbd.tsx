import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

export function Kbd({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <kbd
      className={cn(
        "inline-flex items-center justify-center rounded-xs border border-line bg-elevated px-1.5 py-0.5 font-sans text-xs font-medium text-fg-2",
        className
      )}
    >
      {children}
    </kbd>
  );
}
