import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { KeyRound, Keyboard, LifeBuoy, LogOut, Settings, Users } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { Popover } from "@/components/ui/Popover";
import { useToast } from "@/components/ui/Toast";
import { useAuth } from "@/hooks/useAuth";
import { extractErrorMessage } from "@/hooks/useConfigSettings";
import { api } from "@/lib/api";

export function ProfileMenu({ onShowShortcuts }: { onShowShortcuts: () => void }) {
  const { authEnabled, user, logout } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();

  const [pwOpen, setPwOpen] = useState(false);
  const [curPw, setCurPw] = useState("");
  const [newPw, setNewPw] = useState("");
  const [savingPw, setSavingPw] = useState(false);

  const item = "flex w-full items-center gap-2.5 rounded-sm px-2.5 py-2 text-sm text-fg-2 hover:bg-hover hover:text-fg";
  const initials = authEnabled && user ? user.username.slice(0, 2).toUpperCase() : "OP";

  const handleSignOut = async (close: () => void) => {
    close();
    await logout();
    navigate("/login", { replace: true });
  };

  const handleChangePw = async (e: FormEvent) => {
    e.preventDefault();
    setSavingPw(true);
    try {
      await api.post("/api/auth/change-password", { current_password: curPw, new_password: newPw });
      toast.push({ tone: "success", title: "Password updated" });
      setPwOpen(false);
      setCurPw("");
      setNewPw("");
    } catch (err) {
      toast.push({ tone: "danger", title: "Could not update password", description: extractErrorMessage(err, "Check current password and new length (min 8 chars).") });
    } finally {
      setSavingPw(false);
    }
  };

  return (
    <>
      <Popover
        label="Profile"
        triggerLabel="Profile menu"
        triggerClassName="flex size-9 items-center justify-center rounded-full bg-hover text-xs font-semibold text-fg hover:bg-line-strong/40"
        trigger={<span aria-hidden="true">{initials}</span>}
        panelClassName="w-64 p-1"
      >
        {(close) => (
          <>
            {authEnabled && user ? (
              <div className="px-2.5 py-2.5">
                <div className="flex items-center justify-between gap-2">
                  <p className="truncate text-sm font-medium text-fg">{user.username}</p>
                  <Badge className="text-[11px] uppercase">{user.role}</Badge>
                </div>
                <p className="mt-0.5 text-xs text-muted">Signed-in session</p>
              </div>
            ) : (
              <div className="px-2.5 py-2.5">
                <p className="text-sm font-medium text-fg">Local operator</p>
                <p className="text-xs text-muted">Single-user install on this computer. There is no sign-in.</p>
              </div>
            )}
            <div className="border-t border-line pt-1">
              {authEnabled && user?.role === "admin" && (
                <Link to="/users" onClick={close} className={item}>
                  <Users className="size-4" aria-hidden="true" /> Users &amp; roles
                </Link>
              )}
              {authEnabled && user && (
                <button type="button" onClick={() => { close(); setPwOpen(true); }} className={item}>
                  <KeyRound className="size-4" aria-hidden="true" /> Change password
                </button>
              )}
              <Link to="/settings" onClick={close} className={item}><Settings className="size-4" aria-hidden="true" /> Settings</Link>
              <Link to="/about" onClick={close} className={item}><LifeBuoy className="size-4" aria-hidden="true" /> Help &amp; Documentation</Link>
              <button type="button" onClick={() => { close(); onShowShortcuts(); }} className={item}>
                <Keyboard className="size-4" aria-hidden="true" /> Keyboard shortcuts
              </button>
              {authEnabled && user && (
                <button type="button" onClick={() => void handleSignOut(close)} className={`${item} text-danger-text`}>
                  <LogOut className="size-4" aria-hidden="true" /> Sign out
                </button>
              )}
            </div>
          </>
        )}
      </Popover>

      <Modal open={pwOpen} onClose={() => setPwOpen(false)} title="Change password">
        <form onSubmit={handleChangePw} className="flex flex-col gap-3">
          <div>
            <label htmlFor="self-cur-pw" className="mb-1 block text-xs text-fg-2">Current password</label>
            <input
              id="self-cur-pw"
              type="password"
              required
              className="h-10 w-full rounded-sm border border-line-strong bg-card px-3 text-sm text-fg"
              value={curPw}
              onChange={(e) => setCurPw(e.target.value)}
            />
          </div>
          <div>
            <label htmlFor="self-new-pw" className="mb-1 block text-xs text-fg-2">New password (min 8 chars)</label>
            <input
              id="self-new-pw"
              type="password"
              required
              minLength={8}
              className="h-10 w-full rounded-sm border border-line-strong bg-card px-3 text-sm text-fg"
              value={newPw}
              onChange={(e) => setNewPw(e.target.value)}
            />
          </div>
          <div className="mt-2 flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setPwOpen(false)}>Cancel</Button>
            <Button type="submit" loading={savingPw} disabled={savingPw}>Update password</Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
