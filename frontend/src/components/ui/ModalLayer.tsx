import { ReactNode, useRef } from "react";
import { createPortal } from "react-dom";
import { useFocusTrap } from "@/hooks/useFocusTrap";
import { cn } from "@/lib/cn";

interface Props {
  open: boolean;
  onClose: () => void;
  label: string;
  children: ReactNode;
  /** "top" suits a search palette, "center" a dialog. */
  position?: "top" | "center";
  className?: string;
}

/** Bare modal layer (scrim + trapped focus + Esc + focus restore). No animation
 * on purpose: it appears the moment it is asked for. */
export function ModalLayer({ open, onClose, label, children, position = "center", className }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  useFocusTrap(ref, open, { onEscape: onClose });
  if (!open) return null;
  return createPortal(
    <div className={cn("fixed inset-0 z-50 flex justify-center p-4", position === "top" ? "items-start pt-[12vh]" : "items-center")}>
      <div className="absolute inset-0 bg-overlay/60" onClick={onClose} aria-hidden="true" />
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        className={cn("relative w-full max-w-xl rounded-lg border border-line bg-card shadow-elevate", className)}
      >
        {children}
      </div>
    </div>,
    document.body
  );
}
