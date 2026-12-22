import { Link } from "react-router-dom";
import { Keyboard, LifeBuoy, Settings } from "lucide-react";
import { Popover } from "@/components/ui/Popover";

/** RoadGuard AI is a single-user, local install with no sign-in, so this menu
 * says so plainly instead of pretending there is an account. */
export function ProfileMenu({ onShowShortcuts }: { onShowShortcuts: () => void }) {
  const item = "flex w-full items-center gap-2.5 rounded-sm px-2.5 py-2 text-sm text-fg-2 hover:bg-hover hover:text-fg";
  return (
    <Popover
      label="Profile"
      triggerLabel="Profile menu"
      triggerClassName="flex size-9 items-center justify-center rounded-full bg-hover text-xs font-semibold text-fg hover:bg-line-strong/40"
      trigger={<span aria-hidden="true">OP</span>}
      panelClassName="w-64 p-1"
    >
      {(close) => (
        <>
          <div className="px-2.5 py-2.5">
            <p className="text-sm font-medium text-fg">Local operator</p>
            <p className="text-xs text-muted">Single-user install on this computer. There is no sign-in.</p>
          </div>
          <div className="border-t border-line pt-1">
            <Link to="/settings" onClick={close} className={item}><Settings className="size-4" aria-hidden="true" /> Settings</Link>
            <Link to="/about" onClick={close} className={item}><LifeBuoy className="size-4" aria-hidden="true" /> Help &amp; Documentation</Link>
            <button type="button" onClick={() => { close(); onShowShortcuts(); }} className={item}>
              <Keyboard className="size-4" aria-hidden="true" /> Keyboard shortcuts
            </button>
          </div>
        </>
      )}
    </Popover>
  );
}
