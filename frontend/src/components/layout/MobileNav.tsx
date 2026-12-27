import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { useLocation } from "react-router-dom";
import { X } from "lucide-react";
import { Brand } from "./Sidebar";
import { NavList } from "./NavList";
import { useFocusTrap } from "@/hooks/useFocusTrap";
import { cn } from "@/lib/cn";

interface Props { open: boolean; onClose: () => void }

/** Slide-in navigation for screens narrower than md. */
export function MobileNav({ open, onClose }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const { pathname } = useLocation();
  useFocusTrap(ref, open, { onEscape: onClose });
  useEffect(() => { if (open) onClose(); /* close after navigating */ }, [pathname]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!open) return null;
  return createPortal(
    <div className="fixed inset-0 z-50 md:hidden">
      <div className="absolute inset-0 bg-overlay/60" onClick={onClose} aria-hidden="true" />
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label="Navigation menu"
        className={cn("absolute inset-y-0 left-0 flex w-72 max-w-[85vw] flex-col border-r border-line bg-sidebar px-3 py-4 shadow-elevate animate-fade-in")}
      >
        <div className="flex items-center justify-between pb-6">
          <Brand />
          <button type="button" onClick={onClose} aria-label="Close navigation menu" className="rounded-sm p-2 text-muted hover:bg-hover hover:text-fg">
            <X className="size-4" aria-hidden="true" />
          </button>
        </div>
        <nav aria-label="Mobile navigation" className="flex flex-1 flex-col gap-5 overflow-y-auto">
          <NavList groups={["Monitor", "Review", "Analyze", "Manage", "System"]} onNavigate={onClose} />
        </nav>
      </div>
    </div>,
    document.body
  );
}
