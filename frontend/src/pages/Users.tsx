import { useCallback, useEffect, useState, type FormEvent } from "react";
import { KeyRound, Shield, UserPlus, Users as UsersIcon } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardHeader, CardTitle } from "@/components/ui/Card";
import { Modal } from "@/components/ui/Modal";
import { Skeleton } from "@/components/ui/Skeleton";
import { useToast } from "@/components/ui/Toast";
import { useAuth } from "@/hooks/useAuth";
import { extractErrorMessage } from "@/hooks/useConfigSettings";
import { api } from "@/lib/api";
import type { AuthUser, UserRole } from "@/lib/auth";

interface AuditEntry {
  id: number;
  event: string;
  actor_username: string | null;
  target_username: string | null;
  ip_address: string | null;
  detail: string | null;
  created_at: string | null;
}

const field =
  "h-10 rounded-sm border border-line-strong bg-card px-3 text-sm text-fg placeholder:text-muted focus:border-primary focus:outline-none";

const ROLE_TONE: Record<UserRole, string> = {
  admin: "border-primary/40 bg-primary/15 text-primary-text",
  operator: "border-success/40 bg-success/15 text-success-text",
  viewer: "border-line-strong bg-elevated text-fg-2",
};

export function Users() {
  const { user: me } = useAuth();
  const toast = useToast();

  const [users, setUsers] = useState<AuthUser[]>([]);
  const [audit, setAudit] = useState<AuditEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [newUsername, setNewUsername] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [newRole, setNewRole] = useState<UserRole>("operator");
  const [creating, setCreating] = useState(false);

  const [resetTarget, setResetTarget] = useState<AuthUser | null>(null);
  const [resetPw, setResetPw] = useState("");
  const [resetting, setResetting] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [uRes, aRes] = await Promise.all([
        api.get<{ items: AuthUser[] }>("/api/auth/users"),
        api.get<{ items: AuditEntry[] }>("/api/auth/audit?limit=40"),
      ]);
      setUsers(uRes.items);
      setAudit(aRes.items);
    } catch (e) {
      setError(extractErrorMessage(e, "Could not load users"));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    setCreating(true);
    try {
      await api.post("/api/auth/users", {
        username: newUsername.trim(),
        password: newPassword,
        role: newRole,
      });
      toast.push({ tone: "success", title: "User created", description: `Created account '${newUsername.trim().toLowerCase()}'.` });
      setNewUsername("");
      setNewPassword("");
      setNewRole("operator");
      await loadAll();
    } catch (err) {
      toast.push({ tone: "danger", title: "Could not create user", description: extractErrorMessage(err, "Check username and password length (min 8 chars).") });
    } finally {
      setCreating(false);
    }
  };

  const handleUpdate = async (u: AuthUser, patch: { role?: UserRole; is_active?: boolean }) => {
    try {
      await api.patch(`/api/auth/users/${u.id}`, patch);
      toast.push({ tone: "success", title: "User updated", description: `Updated '${u.username}'.` });
      await loadAll();
    } catch (err) {
      toast.push({ tone: "danger", title: "Update rejected", description: extractErrorMessage(err, "Could not update user.") });
    }
  };

  const handleResetPassword = async (e: FormEvent) => {
    e.preventDefault();
    if (!resetTarget) return;
    setResetting(true);
    try {
      await api.post(`/api/auth/users/${resetTarget.id}/reset-password`, { new_password: resetPw });
      toast.push({ tone: "success", title: "Password reset", description: `Updated password for '${resetTarget.username}'.` });
      setResetTarget(null);
      setResetPw("");
      await loadAll();
    } catch (err) {
      toast.push({ tone: "danger", title: "Reset failed", description: extractErrorMessage(err, "Password must be at least 8 characters.") });
    } finally {
      setResetting(false);
    }
  };

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-6">
      <div>
        <h1 className="text-xl font-semibold text-fg">Users &amp; Access Control</h1>
        <p className="mt-1 text-sm text-fg-2">
          Create operator/viewer accounts, assign roles, reset passwords, and audit sign-ins.
        </p>
      </div>

      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <UserPlus className="size-4 text-primary-text" aria-hidden="true" />
            <CardTitle>Create user</CardTitle>
          </div>
        </CardHeader>
        <form onSubmit={handleCreate} className="grid gap-3 sm:grid-cols-4 sm:items-end">
          <div>
            <label htmlFor="new-user-name" className="mb-1 block text-xs text-fg-2">Username</label>
            <input
              id="new-user-name"
              type="text"
              required
              className={`${field} w-full`}
              placeholder="operator2"
              value={newUsername}
              onChange={(e) => setNewUsername(e.target.value)}
            />
          </div>
          <div>
            <label htmlFor="new-user-pw" className="mb-1 block text-xs text-fg-2">Temporary password (min 8 chars)</label>
            <input
              id="new-user-pw"
              type="password"
              required
              minLength={8}
              className={`${field} w-full`}
              placeholder="••••••••"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
            />
          </div>
          <div>
            <label htmlFor="new-user-role" className="mb-1 block text-xs text-fg-2">Role</label>
            <select
              id="new-user-role"
              className={`${field} w-full`}
              value={newRole}
              onChange={(e) => setNewRole(e.target.value as UserRole)}
            >
              <option value="viewer">viewer (read-only)</option>
              <option value="operator">operator (review &amp; upload)</option>
              <option value="admin">admin (full access)</option>
            </select>
          </div>
          <Button type="submit" loading={creating} disabled={creating}>
            Add user
          </Button>
        </form>
      </Card>

      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <UsersIcon className="size-4 text-primary-text" aria-hidden="true" />
            <CardTitle>Accounts ({users.length})</CardTitle>
          </div>
        </CardHeader>

        {loading && users.length === 0 ? (
          <Skeleton className="h-40" />
        ) : error ? (
          <p role="alert" className="text-sm text-danger-text">{error}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-line text-xs text-muted">
                <tr>
                  <th className="py-2 pr-3">Username</th>
                  <th className="py-2 pr-3">Role</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 pr-3">Last login</th>
                  <th className="py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {users.map((u) => (
                  <tr key={u.id}>
                    <td className="py-2.5 pr-3 font-medium text-fg">
                      {u.username} {me?.id === u.id && <span className="text-xs text-muted">(you)</span>}
                    </td>
                    <td className="py-2.5 pr-3">
                      <select
                        aria-label={`Role for ${u.username}`}
                        className="h-8 rounded-sm border border-line-strong bg-elevated px-2 text-xs text-fg"
                        value={u.role}
                        onChange={(e) => void handleUpdate(u, { role: e.target.value as UserRole })}
                      >
                        <option value="viewer">viewer</option>
                        <option value="operator">operator</option>
                        <option value="admin">admin</option>
                      </select>
                    </td>
                    <td className="py-2.5 pr-3">
                      <Badge className={u.is_active ? ROLE_TONE[u.role] : "border-danger/40 bg-danger/10 text-danger-text"}>
                        {u.is_active ? "Active" : "Disabled"}
                      </Badge>
                    </td>
                    <td className="py-2.5 pr-3 text-xs text-muted">
                      {u.last_login_at ? new Date(u.last_login_at).toLocaleString() : "Never"}
                    </td>
                    <td className="flex justify-end gap-2 py-2.5">
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => {
                          setResetTarget(u);
                          setResetPw("");
                        }}
                      >
                        <KeyRound className="size-3.5" aria-hidden="true" /> Reset password
                      </Button>
                      <Button
                        type="button"
                        variant={u.is_active ? "danger" : "secondary"}
                        size="sm"
                        onClick={() => void handleUpdate(u, { is_active: !u.is_active })}
                      >
                        {u.is_active ? "Disable" : "Enable"}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <Shield className="size-4 text-primary-text" aria-hidden="true" />
            <CardTitle>Recent security audit log</CardTitle>
          </div>
        </CardHeader>
        {audit.length === 0 ? (
          <p className="text-sm text-muted">No authentication events recorded yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-line text-muted">
                <tr>
                  <th className="py-2 pr-3">When</th>
                  <th className="py-2 pr-3">Event</th>
                  <th className="py-2 pr-3">Actor</th>
                  <th className="py-2 pr-3">Target</th>
                  <th className="py-2 pr-3">IP</th>
                  <th className="py-2">Detail</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {audit.map((a) => (
                  <tr key={a.id}>
                    <td className="py-1.5 pr-3 text-muted">{a.created_at ? new Date(a.created_at).toLocaleString() : "—"}</td>
                    <td className="py-1.5 pr-3 font-mono text-fg">{a.event}</td>
                    <td className="py-1.5 pr-3 text-fg-2">{a.actor_username ?? "—"}</td>
                    <td className="py-1.5 pr-3 text-fg-2">{a.target_username ?? "—"}</td>
                    <td className="py-1.5 pr-3 font-mono text-muted">{a.ip_address ?? "—"}</td>
                    <td className="py-1.5 text-fg-2">{a.detail ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Modal open={resetTarget !== null} onClose={() => setResetTarget(null)} title={`Reset password for ${resetTarget?.username ?? ""}`}>
        <form onSubmit={handleResetPassword} className="flex flex-col gap-4">
          <div>
            <label htmlFor="reset-user-pw" className="mb-1 block text-xs text-fg-2">New password (min 8 chars)</label>
            <input
              id="reset-user-pw"
              type="password"
              required
              minLength={8}
              className={`${field} w-full`}
              value={resetPw}
              onChange={(e) => setResetPw(e.target.value)}
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setResetTarget(null)}>Cancel</Button>
            <Button type="submit" loading={resetting} disabled={resetting}>Save new password</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
