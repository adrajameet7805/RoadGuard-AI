import { ReactNode, useEffect, useId, useRef, useState } from "react";
import { cn } from "@/lib/cn";

interface PopoverProps {
  /** Accessible name of the panel. */
  label: string;
  /** Accessible name of the trigger button (icon-only triggers need one). */
  triggerLabel: string;
  trigger: ReactNode;
  children: ReactNode | ((close: () => void) => ReactNode);
  align?: "left" | "right";
  triggerClassName?: string;
  panelClassName?: string;
  onOpenChange?: (open: boolean) => void;
}

/** A small, keyboard-accessible disclosure popover.
 *  Esc closes it and returns focus to the trigger; a click outside or tabbing
 *  out of it closes it. The panel follows the trigger in the DOM, so Tab walks
 *  straight into it. */
export function Popover({
  label, triggerLabel, trigger, children, align = "right", triggerClassName, panelClassName, onOpenChange,
}: PopoverProps) {
  const [open, setOpenState] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelId = useId();

  const setOpen = (next: boolean) => { setOpenState(next); onOpenChange?.(next); };
  const close = () => setOpen(false);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (!wrapRef.current?.contains(e.target as Node)) close(); };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  return (
    <div
      ref={wrapRef}
      className="relative"
      onKeyDown={(e) => { if (open && e.key === "Escape") { e.stopPropagation(); close(); triggerRef.current?.focus(); } }}
      onBlur={(e) => { if (open && !wrapRef.current?.contains(e.relatedTarget as Node | null) && e.relatedTarget) close(); }}
    >
      <button
        ref={triggerRef}
        type="button"
        aria-label={triggerLabel}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => setOpen(!open)}
        className={triggerClassName}
      >
        {trigger}
      </button>
      {open && (
        <div
          id={panelId}
          role="dialog"
          aria-label={label}
          className={cn(
            "absolute top-full z-40 mt-2 rounded-md border border-line bg-elevated shadow-elevate",
            align === "right" ? "right-0" : "left-0",
            panelClassName
          )}
        >
          {typeof children === "function" ? children(close) : children}
        </div>
      )}
    </div>
  );
}
