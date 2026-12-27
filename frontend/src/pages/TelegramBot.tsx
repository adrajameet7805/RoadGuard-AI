import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Bot, RefreshCw, Send, ShieldAlert, Trash2, UserPlus } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardHeader, CardTitle } from "@/components/ui/Card";
import { Skeleton } from "@/components/ui/Skeleton";
import { useToast } from "@/components/ui/Toast";
import { extractErrorMessage } from "@/hooks/useConfigSettings";
import { ApiError, api } from "@/lib/api";

type BotRole = "subscriber" | "reviewer" | "admin";

interface BotStatusResponse {
  flag_enabled: boolean;
  token_configured: boolean;
  poller: {
    running: boolean;
    owner_id: string | null;
    outbound_pending: number;
    last_error: string | null;
  };
  last_poll_at: string | null;
  last_update_id: number;
  last_error: string | null;
}

interface BotUserRow {
  user_ref: string;
  chat_id_masked: string;
  role: BotRole;
  display_label: string | null;
  lang: string;
  subscribed: boolean;
  digest: boolean;
  blocked: boolean;
  muted_until: string | null;
  created_at: string | null;
}

interface BotReportRow {
  id: string;
  media_type: string;
  location_lat: number | null;
  location_lng: number | null;
  summary: string | null;
  status: string;
  created_at: string | null;
}

interface BotAuditRow {
  id: number;
  event: string;
  chat_id_masked: string | null;
  actor_role: string | null;
  target_id: string | null;
  detail: string | null;
  created_at: string | null;
}

const field =
  "h-10 rounded-sm border border-line-strong bg-card px-3 text-sm text-fg placeholder:text-muted focus:border-primary focus:outline-none";

export function TelegramBot() {
  const toast = useToast();

  const [loading, setLoading] = useState(true);
  const [disabledFlag, setDisabledFlag] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [status, setStatus] = useState<BotStatusResponse | null>(null);
  const [users, setUsers] = useState<BotUserRow[]>([]);
  const [reports, setReports] = useState<BotReportRow[]>([]);
  const [audit, setAudit] = useState<BotAuditRow[]>([]);

  const [chatId, setChatId] = useState("");
  const [label, setLabel] = useState("");
  const [role, setRole] = useState<BotRole>("subscriber");
  const [subscribed, setSubscribed] = useState(true);
  const [saving, setSaving] = useState(false);
  const [sendingTest, setSendingTest] = useState(false);
  const [purging, setPurging] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    setDisabledFlag(false);
    try {
      const s = await api.get<BotStatusResponse>("/api/telegram-bot/status");
      const [uRes, rRes, aRes] = await Promise.all([
        api.get<{ users: BotUserRow[] }>("/api/telegram-bot/users"),
        api.get<{ reports: BotReportRow[] }>("/api/telegram-bot/reports"),
        api.get<{ entries: BotAuditRow[] }>("/api/telegram-bot/audit"),
      ]);
      setStatus(s);
      setUsers(uRes.users);
      setReports(rRes.reports);
      setAudit(aRes.entries);
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) {
        setDisabledFlag(true);
      } else {
        setError(extractErrorMessage(e, "Could not load Telegram Bot status"));
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleAddUser = async (e: FormEvent) => {
    e.preventDefault();
    if (!chatId.trim()) return;
    setSaving(true);
    try {
      await api.post("/api/telegram-bot/users", {
        chat_id: chatId.trim(),
        role,
        display_label: label.trim() || null,
        subscribed,
      });
      toast.push({ tone: "success", title: "User saved", description: "Approved Telegram chat saved with selected role." });
      setChatId("");
      setLabel("");
      setRole("subscriber");
      setSubscribed(true);
      await loadAll();
    } catch (err) {
      toast.push({ tone: "danger", title: "Could not save user", description: extractErrorMessage(err, "Check chat ID input.") });
    } finally {
      setSaving(false);
    }
  };

  const handlePatchUser = async (u: BotUserRow, patch: { role?: BotRole; blocked?: boolean }) => {
    try {
      await api.patch(`/api/telegram-bot/users/${encodeURIComponent(u.user_ref)}`, patch);
      toast.push({ tone: "success", title: "User updated" });
      await loadAll();
    } catch (err) {
      toast.push({ tone: "danger", title: "Update failed", description: extractErrorMessage(err, "Request failed.") });
    }
  };

  const handleDeleteUser = async (u: BotUserRow) => {
    try {
      await api.delete(`/api/telegram-bot/users/${encodeURIComponent(u.user_ref)}`);
      toast.push({ tone: "success", title: "User removed" });
      await loadAll();
    } catch (err) {
      toast.push({ tone: "danger", title: "Remove failed", description: extractErrorMessage(err, "Request failed.") });
    }
  };

  const handleSendTest = async () => {
    setSendingTest(true);
    try {
      await api.post("/api/telegram-bot/test-message", {});
      toast.push({ tone: "success", title: "Test message sent", description: "Check the configured primary Telegram chat." });
    } catch (err) {
      toast.push({ tone: "danger", title: "Test send failed", description: extractErrorMessage(err, "Check bot token and chat ID.") });
    } finally {
      setSendingTest(false);
    }
  };

  const handlePurge = async () => {
    setPurging(true);
    try {
      const res = await api.post<{ media_deleted: number; states_cleared: number }>("/api/telegram-bot/purge", {});
      toast.push({
        tone: "success",
        title: "Personal data purged",
        description: `Deleted ${res.media_deleted} media file(s) and cleared ${res.states_cleared} active flow(s).`,
      });
      await loadAll();
    } catch (err) {
      toast.push({ tone: "danger", title: "Purge failed", description: extractErrorMessage(err, "Request failed.") });
    } finally {
      setPurging(false);
    }
  };

  if (loading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-28 w-full" />
        <Skeleton className="h-48 w-full" />
      </div>
    );
  }

  if (disabledFlag) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Bot className="size-4 text-muted" aria-hidden="true" />
            Two-Way Telegram Bot is OFF
          </CardTitle>
          <Button variant="secondary" size="sm" onClick={() => void loadAll()}>
            <RefreshCw className="size-3.5" /> Refresh
          </Button>
        </CardHeader>
        <p className="text-sm text-text-secondary leading-relaxed">
          <code>ROADGUARD_FLAG_TELEGRAM_BOT</code> is currently disabled (default OFF). All core detection pipelines and existing one-way alerts behave as in Phase 9.
        </p>
        <p className="text-sm text-muted mt-2">
          To enable interactive two-way commands, set <code>ROADGUARD_FLAG_TELEGRAM_BOT=true</code> in <code>backend/.env</code> and restart the backend server.
        </p>
      </Card>
    );
  }

  if (error) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-danger-text">
            <ShieldAlert className="size-4" aria-hidden="true" />
            Could not load Telegram Bot panel
          </CardTitle>
          <Button variant="secondary" size="sm" onClick={() => void loadAll()}>
            <RefreshCw className="size-3.5" /> Retry
          </Button>
        </CardHeader>
        <p className="text-sm text-text-secondary">{error}</p>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      {/* Status card */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Bot className="size-4 text-primary-text" aria-hidden="true" />
            Two-Way Telegram Bot Status
          </CardTitle>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" size="sm" onClick={() => void loadAll()}>
              <RefreshCw className="size-3.5" /> Refresh
            </Button>
            <Button variant="primary" size="sm" loading={sendingTest} onClick={() => void handleSendTest()}>
              <Send className="size-3.5" /> Send test message
            </Button>
            <Button variant="danger" size="sm" loading={purging} onClick={() => void handlePurge()}>
              <Trash2 className="size-3.5" /> Purge personal data
            </Button>
          </div>
        </CardHeader>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-sm">
          <div>
            <div className="text-xs text-muted uppercase">Flag Status</div>
            <div className="mt-1 font-medium">{status?.flag_enabled ? "ON (Isolated add-on active)" : "OFF"}</div>
          </div>
          <div>
            <div className="text-xs text-muted uppercase">Long Poller</div>
            <div className="mt-1 flex items-center gap-2">
              <Badge>{status?.poller?.running ? "Running" : "Stopped"}</Badge>
              <span className="text-xs text-muted">Token: {status?.token_configured ? "SET" : "EMPTY"}</span>
            </div>
          </div>
          <div>
            <div className="text-xs text-muted uppercase">Last Update / Poll</div>
            <div className="mt-1 font-mono text-xs text-text-secondary">
              #{status?.last_update_id ?? 0} · {status?.last_poll_at ?? "Not available"}
            </div>
          </div>
          <div>
            <div className="text-xs text-muted uppercase">Last Error</div>
            <div className="mt-1 text-xs text-text-secondary">{status?.last_error || "None"}</div>
          </div>
        </div>
      </Card>

      {/* Approve / Add User */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <UserPlus className="size-4 text-primary-text" aria-hidden="true" />
            Approve or Update Telegram User
          </CardTitle>
        </CardHeader>
        <form onSubmit={handleAddUser} className="grid grid-cols-1 md:grid-cols-5 gap-3 items-end">
          <div>
            <label htmlFor="tg-chat-id" className="block text-xs text-muted mb-1">Telegram Chat ID</label>
            <input
              id="tg-chat-id"
              type="text"
              required
              placeholder="e.g. 123456789"
              value={chatId}
              onChange={(e) => setChatId(e.target.value)}
              className={`${field} w-full`}
            />
          </div>
          <div>
            <label htmlFor="tg-label" className="block text-xs text-muted mb-1">Label (optional)</label>
            <input
              id="tg-label"
              type="text"
              placeholder="Shift Operator"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              className={`${field} w-full`}
            />
          </div>
          <div>
            <label htmlFor="tg-role" className="block text-xs text-muted mb-1">Role</label>
            <select
              id="tg-role"
              value={role}
              onChange={(e) => setRole(e.target.value as BotRole)}
              className={`${field} w-full`}
            >
              <option value="subscriber">subscriber (read-only)</option>
              <option value="reviewer">reviewer (confirm/dismiss)</option>
              <option value="admin">admin</option>
            </select>
          </div>
          <label className="flex items-center gap-2 text-sm text-text-secondary h-10">
            <input
              type="checkbox"
              checked={subscribed}
              onChange={(e) => setSubscribed(e.target.checked)}
            />
            Subscribed to alerts
          </label>
          <Button type="submit" loading={saving}>Save User</Button>
        </form>
      </Card>

      {/* Users Table */}
      <Card>
        <CardHeader>
          <CardTitle>Approved Bot Users ({users.length})</CardTitle>
        </CardHeader>
        {users.length === 0 ? (
          <p className="text-sm text-muted">No Telegram users approved yet. Ask a user to send /start to get their chat ID.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left border-collapse">
              <thead>
                <tr className="border-b border-ink-border text-xs text-muted uppercase">
                  <th className="py-2 pr-3">Chat ID</th>
                  <th className="py-2 pr-3">Label</th>
                  <th className="py-2 pr-3">Role</th>
                  <th className="py-2 pr-3">Feeds</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {users.map((u) => (
                  <tr key={u.user_ref} className="border-b border-ink-border/60">
                    <td className="py-2.5 pr-3 font-mono text-xs">{u.chat_id_masked}</td>
                    <td className="py-2.5 pr-3">{u.display_label || "—"}</td>
                    <td className="py-2.5 pr-3">
                      <select
                        aria-label={`Role for ${u.chat_id_masked}`}
                        value={u.role}
                        onChange={(e) => void handlePatchUser(u, { role: e.target.value as BotRole })}
                        className="rounded-sm border border-line-strong bg-card px-2 py-1 text-xs text-fg"
                      >
                        <option value="subscriber">subscriber</option>
                        <option value="reviewer">reviewer</option>
                        <option value="admin">admin</option>
                      </select>
                    </td>
                    <td className="py-2.5 pr-3 text-xs text-text-secondary">
                      {u.subscribed ? "Alerts" : "Off"} · {u.digest ? "Digest" : "No digest"} · {u.lang}
                    </td>
                    <td className="py-2.5 pr-3">
                      <Badge>{u.blocked ? "Blocked" : "Active"}</Badge>
                    </td>
                    <td className="py-2.5 text-right space-x-2">
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => void handlePatchUser(u, { blocked: !u.blocked })}
                      >
                        {u.blocked ? "Unblock" : "Block"}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => void handleDeleteUser(u)}
                      >
                        Remove
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* User Reports Queue */}
      <Card>
        <CardHeader>
          <CardTitle>User-Submitted Reports Queue ({reports.length})</CardTitle>
        </CardHeader>
        {reports.length === 0 ? (
          <p className="text-sm text-muted">No user-submitted reports yet. Submissions remain strictly separate from confirmed accidents.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left border-collapse">
              <thead>
                <tr className="border-b border-ink-border text-xs text-muted uppercase">
                  <th className="py-2 pr-3">Report ID</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 pr-3">Type</th>
                  <th className="py-2 pr-3">Location</th>
                  <th className="py-2 pr-3">Summary</th>
                  <th className="py-2">Time</th>
                </tr>
              </thead>
              <tbody>
                {reports.map((r) => (
                  <tr key={r.id} className="border-b border-ink-border/60">
                    <td className="py-2.5 pr-3 font-mono text-xs">{r.id}</td>
                    <td className="py-2.5 pr-3"><Badge status="unverified">{r.status}</Badge></td>
                    <td className="py-2.5 pr-3">{r.media_type}</td>
                    <td className="py-2.5 pr-3 text-xs">
                      {r.location_lat != null && r.location_lng != null
                        ? `${r.location_lat.toFixed(4)}, ${r.location_lng.toFixed(4)}`
                        : "Not on the map"}
                    </td>
                    <td className="py-2.5 pr-3 text-xs text-text-secondary">{r.summary || "—"}</td>
                    <td className="py-2.5 text-xs text-muted">{r.created_at || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* Audit Log */}
      <Card>
        <CardHeader>
          <CardTitle>Bot Audit Log (Masked)</CardTitle>
        </CardHeader>
        {audit.length === 0 ? (
          <p className="text-sm text-muted">No bot audit events recorded yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="border-b border-ink-border text-muted uppercase">
                  <th className="py-2 pr-3">Event</th>
                  <th className="py-2 pr-3">Chat</th>
                  <th className="py-2 pr-3">Role</th>
                  <th className="py-2 pr-3">Target</th>
                  <th className="py-2 pr-3">Detail</th>
                  <th className="py-2">Time</th>
                </tr>
              </thead>
              <tbody>
                {audit.map((a) => (
                  <tr key={a.id} className="border-b border-ink-border/60">
                    <td className="py-2 pr-3 font-mono">{a.event}</td>
                    <td className="py-2 pr-3 font-mono">{a.chat_id_masked || "—"}</td>
                    <td className="py-2 pr-3">{a.actor_role || "—"}</td>
                    <td className="py-2 pr-3 font-mono">{a.target_id || "—"}</td>
                    <td className="py-2 pr-3 text-text-secondary">{a.detail || "—"}</td>
                    <td className="py-2 text-muted">{a.created_at || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
