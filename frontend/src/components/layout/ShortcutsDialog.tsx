import { X } from "lucide-react";
import { ModalLayer } from "@/components/ui/ModalLayer";
import { SHORTCUTS } from "@/lib/shortcuts";

export function ShortcutsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <ModalLayer open={open} onClose={onClose} label="Keyboard shortcuts" className="max-w-md">
      <div className="flex items-center justify-between border-b border-line px-5 py-4">
        <h2 className="text-base font-semibold">Keyboard shortcuts</h2>
        <button type="button" onClick={onClose} aria-label="Close keyboard shortcuts" className="rounded-sm p-1 text-muted hover:bg-hover hover:text-fg">
          <X className="size-4" aria-hidden="true" />
        </button>
      </div>
      <dl className="max-h-[60vh] divide-y divide-line overflow-y-auto px-5">
        {SHORTCUTS.map((s) => (
          <div key={s.id} className="flex items-center justify-between gap-4 py-2.5">
            <dt className="text-sm text-fg-2">{s.description}</dt>
            <dd><kbd className="rounded-sm border border-line-strong bg-elevated px-2 py-0.5 font-sans text-xs text-fg">{s.keys}</kbd></dd>
          </div>
        ))}
      </dl>
    </ModalLayer>
  );
}
