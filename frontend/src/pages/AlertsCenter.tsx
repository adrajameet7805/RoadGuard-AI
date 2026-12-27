import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Bell, CheckCircle2, Info, MessageSquare, RefreshCw, Send, XCircle } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Card, CardHeader, CardTitle } from "@/components/ui/Card";
import { DataTable, type DataColumn } from "@/components/ui/DataTable";
import { ErrorState } from "@/components/ui/ErrorState";
import { PageHeader } from "@/components/ui/PageHeader";
import { Skeleton } from "@/components/ui/Skeleton";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { useToast } from "@/components/ui/Toast";
import { useAuth } from "@/hooks/useAuth";
import { useFeatureFlags } from "@/hooks/useFeatureFlags";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { timeAgo } from "@/lib/time";

interface TelegramStatus {
  configured: boolean;
  enabled: boolean;
}

interface DiscordStatus {
  flag_enabled: boolean;
  configured: boolean;
  enabled: boolean;
  masked_webhook: string | null;
}

interface DeliveryRow {
  id: number;
  incident_id: string;
  action: string;
  channel: "telegram" | "discord";
  outcome: "sent" | "failed";
  note: string | null;
  created_at: string | null;
}

export function AlertsCenter() {
  const toast = useToast();
  const { authEnabled, hasRole } = useAuth();
  const { flags } = useFeatureFlags();
  const isAdmin = !authEnabled || hasRole("admin");

  const [tg, setTg] = useState<TelegramStatus | null>(null);
  const [dc, setDc] = useState<DiscordStatus | null>(null);
  const [history, setHistory] = useState<DeliveryRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [testingTg, setTestingTg] = useState(false);
  const [testingDc, setTestingDc] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [tgRes, dcRes, histRes] = await Promise.all([
        api.get<TelegramStatus>("/api/telegram/status"),
        api.get<DiscordStatus>("/api/discord/status"),
        api.get<{ items: DeliveryRow[] }>("/api/ops/alerts-history?limit=50"),
      ]);
      setTg(tgRes);
      setDc(dcRes);
      setHistory(histRes.items ?? []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load alert channels.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const sendTest = async (channel: "telegram" | "discord") => {
    if (!isAdmin) return;
    if (channel === "telegram") setTestingTg(true);
    else setTestingDc(true);
    try {
      await api.post(`/api/${channel}/test`, {});
      toast.push({
        tone: "success",
        title: `${channel === "telegram" ? "Telegram" : "Discord"} test sent`,
        description: "Delivered using configured server credentials.",
      });
    } catch (e) {
      toast.push({
        tone: "danger",
        title: `${channel === "telegram" ? "Telegram" : "Discord"} test failed`,
        description: e instanceof Error ? e.message : "Check server credentials.",
      });
    } finally {
      if (channel === "telegram") setTestingTg(false);
      else setTestingDc(false);
    }
  };

  const columns: DataColumn<DeliveryRow>[] = [
    {
      key: "channel",
      header: "Channel",
      sortValue: (r) => r.channel,
      render: (r) => <span className="capitalize font-medium text-fg">{r.channel}</span>,
    },
    {
      key: "outcome",
      header: "Outcome",
      sortValue: (r) => r.outcome,
      render: (r) => (
        <span className={cn("inline-flex items-center gap-1 text-xs font-medium", r.outcome === "sent" ? "text-success-text" : "text-danger-text")}>
          {r.outcome === "sent" ? <CheckCircle2 className="size-3.5" aria-hidden="true" /> : <XCircle className="size-3.5" aria-hidden="true" />}
          {r.outcome === "sent" ? "Sent" : "Failed"}
        </span>
      ),
    },
    {
      key: "incident",
      header: "Incident",
      render: (r) => (
        <Link to={`/incidents?open=${encodeURIComponent(r.incident_id)}`} className="font-mono text-xs text-primary-text hover:underline">
          {r.incident_id.slice(0, 10)}
        </Link>
      ),
    },
    {
      key: "note",
      header: "Details (secrets masked)",
      render: (r) => <span className="text-xs text-fg-2">{r.note || "—"}</span>,
    },
    {
      key: "created_at",
      header: "Time",
      sortValue: (r) => r.created_at ?? "",
      render: (r) => <span className="text-xs text-muted">{r.created_at ? timeAgo(r.created_at) : "—"}</span>,
    },
  ];

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-6">
      <PageHeader
        title="Alerts Center"
        description="Channel readiness (secrets stay masked on the server), real test dispatchers, and delivery history."
        breadcrumbs={[{ label: "Manage" }, { label: "Alerts Center" }]}
        actions={
          <Button variant="secondary" size="sm" onClick={() => void load()} disabled={loading}>
            <RefreshCw className={cn("size-3.5", loading && "animate-spin")} aria-hidden="true" /> Refresh
          </Button>
        }
      />

      <div className="flex items-start gap-2 rounded-sm border border-line bg-elevated/70 px-3 py-2 text-xs text-fg-2">
        <Info className="mt-0.5 size-3.5 shrink-0 text-info-text" aria-hidden="true" />
        <span>
          Near-miss events never trigger Telegram or Discord alerts by default. License plates remain excluded from alert payloads unless explicitly enabled.
        </span>
      </div>

      {loading ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2" aria-busy="true">
          <Skeleton className="h-44" />
          <Skeleton className="h-44" />
        </div>
      ) : error ? (
        <ErrorState title="Could not load alert status" reason={error} onRetry={() => void load()} />
      ) : (
        <>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <MessageSquare className="size-4 text-primary-text" aria-hidden="true" />
                  Telegram Alerts
                </CardTitle>
                <StatusBadge kind={tg?.enabled ? "flag_on" : "flag_off"} label={tg?.enabled ? "Toggle ON" : "Toggle OFF"} />
              </CardHeader>
              <p className="text-sm text-fg-2">
                Credentials: <strong>{tg?.configured ? "Configured (masked)" : "Not configured"}</strong>
              </p>
              <p className="mt-1 text-xs text-muted">
                Configure <code>TELEGRAM_BOT_TOKEN</code> &amp; <code>TELEGRAM_CHAT_ID</code> in <code>backend/.env</code> or Settings.
              </p>
              <div className="mt-4 flex flex-wrap gap-2">
                <Button
                  type="button"
                  size="sm"
                  loading={testingTg}
                  disabled={!isAdmin || !tg?.configured}
                  onClick={() => void sendTest("telegram")}
                >
                  <Send className="size-3.5" aria-hidden="true" /> Send test Telegram
                </Button>
                <Link to="/settings" className="inline-flex h-8 items-center rounded-sm border border-line px-3 text-xs text-fg-2 hover:bg-hover">
                  Configure in Settings
                </Link>
              </div>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Bell className="size-4 text-info-text" aria-hidden="true" />
                  Discord Webhook Alerts
                </CardTitle>
                <StatusBadge
                  kind={dc?.flag_enabled && dc?.enabled ? "flag_on" : "flag_off"}
                  label={dc?.flag_enabled ? (dc?.enabled ? "Enabled" : "Toggle OFF") : "Flag OFF"}
                />
              </CardHeader>
              <p className="text-sm text-fg-2">
                Webhook: <strong>{dc?.configured ? (dc.masked_webhook ?? "Configured") : "Empty"}</strong>
              </p>
              {!dc?.flag_enabled && !flags.discord_alerts?.enabled && (
                <p className="mt-1 text-xs text-warning-text">
                  Enable <code>ROADGUARD_FLAG_DISCORD_ALERTS=true</code> in <code>backend/.env</code>.
                </p>
              )}
              <div className="mt-4 flex flex-wrap gap-2">
                <Button
                  type="button"
                  size="sm"
                  loading={testingDc}
                  disabled={!isAdmin || !dc?.flag_enabled || !dc?.configured}
                  onClick={() => void sendTest("discord")}
                >
                  <Send className="size-3.5" aria-hidden="true" /> Send test Discord
                </Button>
              </div>
            </Card>
          </div>

          <DataTable
            rows={history}
            columns={columns}
            rowKey={(r) => String(r.id)}
            caption="Recent alert delivery log"
            emptyTitle="No alert deliveries recorded yet"
            emptyDescription="When confirmed/detected incidents trigger Telegram or Discord notifications, delivery outcomes appear here."
            mobileCard={(r) => (
              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <span className="capitalize font-medium text-fg">{r.channel}</span>
                  <span className={r.outcome === "sent" ? "text-xs text-success-text" : "text-xs text-danger-text"}>{r.outcome}</span>
                </div>
                <p className="text-xs text-fg-2">{r.note || "—"}</p>
              </div>
            )}
          />
        </>
      )}
    </div>
  );
}
