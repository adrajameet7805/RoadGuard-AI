import { useEffect, useState } from "react";
import { Download, Monitor, Moon, RotateCcw, Search, Send, Sun, Trash2, X } from "lucide-react";
import { Card, CardHeader, CardTitle } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { ErrorState } from "@/components/ui/ErrorState";
import { Modal } from "@/components/ui/Modal";
import { PageHeader } from "@/components/ui/PageHeader";
import { Skeleton } from "@/components/ui/Skeleton";
import { useToast } from "@/components/ui/Toast";
import { CameraManager } from "@/components/settings/CameraManager";
import { useFeatureFlags } from "@/hooks/useFeatureFlags";
import { useTheme, type ThemePreference } from "@/hooks/useTheme";
import {
  type ConfigSpec,
  type ConfigValues,
  extractErrorMessage,
  extractFieldErrors,
  useConfigSettings,
} from "@/hooks/useConfigSettings";
import { api, downloadUrl } from "@/lib/api";

const ALL_FORMATS = [".mp4", ".avi", ".mov", ".mkv", ".webm"] as const;
const field =
  "h-10 rounded-sm border border-line-strong bg-card px-3 text-sm text-fg placeholder:text-muted focus:border-primary focus:outline-none";

function specFor(specs: ConfigSpec[], key: string): ConfigSpec | undefined {
  return specs.find((s) => s.key === key);
}

export function Settings() {
  const { config, loading, error, refetch, saveConfig } = useConfigSettings();
  const { flags } = useFeatureFlags();
  const { setPreference } = useTheme();
  const toast = useToast();

  const [draft, setDraft] = useState<ConfigValues | null>(null);
  const [tokenInput, setTokenInput] = useState("");
  const [clearToken, setClearToken] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  const [testingTelegram, setTestingTelegram] = useState(false);
  const [telegramStatus, setTelegramStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [testingDiscord, setTestingDiscord] = useState(false);
  const [discordStatus, setDiscordStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [discordEnv, setDiscordEnv] = useState<{ configured: boolean; masked_webhook: string | null } | null>(null);
  const [secondaryHealth, setSecondaryHealth] = useState<{ loaded: boolean; path?: string; error?: string | null } | null>(null);
  const [purgingPlates, setPurgingPlates] = useState(false);
  const [purgeStatus, setPurgeStatus] = useState<{ ok: boolean; text: string } | null>(null);

  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const [clearingDemo, setClearingDemo] = useState(false);
  const [clearResult, setClearResult] = useState<string | null>(null);
  const [sectionQuery, setSectionQuery] = useState("");

  useEffect(() => {
    if (!config) return;
    setDraft(config.values);
    setTokenInput("");
    setClearToken(false);
  }, [config]);

  useEffect(() => {
    if (!flags.discord_alerts?.enabled) return;
    let alive = true;
    api
      .get<{ configured: boolean; masked_webhook: string | null }>("/api/discord/status")
      .then((res) => {
        if (alive && res && typeof res.configured === "boolean") setDiscordEnv(res);
      })
      .catch(() => { /* optional status check */ });
    return () => {
      alive = false;
    };
  }, [flags.discord_alerts?.enabled]);

  useEffect(() => {
    if (!flags.dual_detector?.enabled) return;
    let alive = true;
    api
      .get<{ secondary_model?: { loaded: boolean; path?: string; error?: string | null } }>("/api/system/health")
      .then((res) => {
        if (alive && res?.secondary_model) setSecondaryHealth(res.secondary_model);
      })
      .catch(() => { /* optional health check */ });
    return () => {
      alive = false;
    };
  }, [flags.dual_detector?.enabled]);

  if (loading && !draft) {
    return (
      <div className="mx-auto flex max-w-4xl flex-col gap-6" aria-busy="true" aria-label="Loading settings">
        <PageHeader
          title="Settings"
          description="Detection rules, upload limits, cameras, notifications, and data tools."
        />
        <Skeleton className="h-56" />
        <Skeleton className="h-44" />
        <Skeleton className="h-44" />
      </div>
    );
  }

  if (error && !draft) {
    return (
      <div className="mx-auto flex max-w-4xl flex-col gap-6">
        <PageHeader title="Settings" />
        <ErrorState
          title="Settings could not be loaded"
          reason={`${error}. Check that the backend is running on port 8000.`}
          onRetry={() => void refetch()}
          retryLabel="Try again"
        />
      </div>
    );
  }

  if (!draft || !config) return null;

  const specs = config.specs;
  const qNorm = sectionQuery.trim().toLowerCase();
  const showSection = (terms: string[]) => !qNorm || terms.some((t) => t.toLowerCase().includes(qNorm));
  const isDirty = Boolean(
    clearToken ||
    tokenInput.trim() ||
    JSON.stringify(draft) !== JSON.stringify(config.values)
  );

  const toggleExt = (ext: string) => {
    setDraft((prev) => {
      if (!prev) return prev;
      const has = prev.allowed_extensions.includes(ext);
      const next = has
        ? prev.allowed_extensions.filter((x) => x !== ext)
        : [...prev.allowed_extensions, ext];
      return { ...prev, allowed_extensions: next };
    });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFieldErrors({});
    setSaving(true);
    const payload: Record<string, unknown> = {
      sensitivity: Number(draft.sensitivity),
      persistence_frames: Number(draft.persistence_frames),
      cooldown_seconds: Number(draft.cooldown_seconds),
      min_signals: Number(draft.min_signals),
      process_every_nth_frame: Number(draft.process_every_nth_frame),
      resize_width: Number(draft.resize_width),
      false_alarm_countdown_seconds: Number(draft.false_alarm_countdown_seconds),
      max_upload_mb: Number(draft.max_upload_mb),
      allowed_extensions: draft.allowed_extensions,
      notification_sound: draft.notification_sound,
      theme: draft.theme,
      telegram_enabled: draft.telegram_enabled,
      telegram_chat_id: draft.telegram_chat_id,
    };
    if (typeof draft.discord_enabled === "boolean") {
      payload.discord_enabled = draft.discord_enabled;
    }
    if (typeof draft.dual_detector_enabled === "boolean") {
      payload.dual_detector_enabled = draft.dual_detector_enabled;
    }
    if (typeof draft.dual_detector_weight === "number") {
      payload.dual_detector_weight = Number(draft.dual_detector_weight);
    }
    if (typeof draft.anpr_enabled === "boolean") {
      payload.anpr_enabled = draft.anpr_enabled;
    }
    if (typeof draft.anpr_confidence_threshold === "number") {
      payload.anpr_confidence_threshold = Number(draft.anpr_confidence_threshold);
    }
    if (typeof draft.anpr_retention_days === "number") {
      payload.anpr_retention_days = Number(draft.anpr_retention_days);
    }
    if (typeof draft.anpr_include_in_alerts === "boolean") {
      payload.anpr_include_in_alerts = draft.anpr_include_in_alerts;
    }
    if (clearToken) {
      payload.telegram_bot_token = "";
    } else if (tokenInput.trim()) {
      payload.telegram_bot_token = tokenInput.trim();
    }

    try {
      const updated = await saveConfig(payload);
      setPreference(updated.values.theme);
      toast.push({ tone: "success", title: "Settings saved", description: "New values apply immediately to upcoming jobs." });
    } catch (err) {
      const errs = extractFieldErrors(err);
      if (Object.keys(errs).length > 0) {
        setFieldErrors(errs);
        toast.push({ tone: "danger", title: "Fix highlighted fields", description: "Nothing was saved." });
      } else {
        toast.push({ tone: "danger", title: "Save failed", description: extractErrorMessage(err, "Could not save settings") });
      }
    } finally {
      setSaving(false);
    }
  };

  const sendTelegramTest = async () => {
    setTestingTelegram(true);
    setTelegramStatus(null);
    try {
      const res = await api.post<{ ok: boolean; message: string }>("/api/telegram/test", {
        bot_token: tokenInput.trim() || undefined,
        chat_id: draft.telegram_chat_id.trim() || undefined,
      });
      setTelegramStatus({ ok: true, text: res.message });
    } catch (err) {
      setTelegramStatus({ ok: false, text: extractErrorMessage(err, "Could not send test message") });
    } finally {
      setTestingTelegram(false);
    }
  };

  const sendDiscordTest = async () => {
    setTestingDiscord(true);
    setDiscordStatus(null);
    try {
      const res = await api.post<{ ok: boolean; message: string }>("/api/discord/test", {});
      setDiscordStatus({ ok: true, text: res.message });
    } catch (err) {
      setDiscordStatus({ ok: false, text: extractErrorMessage(err, "Could not send Discord test alert") });
    } finally {
      setTestingDiscord(false);
    }
  };

  const purgeAllPlates = async () => {
    setPurgingPlates(true);
    setPurgeStatus(null);
    try {
      const res = await api.post<{ ok: boolean; purged_count: number }>("/api/anpr/purge", {});
      setPurgeStatus({ ok: true, text: `Purged stored plate data from ${res.purged_count} incident(s).` });
    } catch (err) {
      setPurgeStatus({ ok: false, text: extractErrorMessage(err, "Could not purge plate records") });
    } finally {
      setPurgingPlates(false);
    }
  };

  const handleClearDemo = async () => {
    setClearingDemo(true);
    try {
      const res = await api.post<{
        deleted_incidents: number;
        deleted_uploads: number;
        deleted_cameras: number;
        deleted_files: number;
      }>("/api/system/clear-demo-data", { confirm: true });
      const msg = `Removed ${res.deleted_incidents} sample incident(s), ${res.deleted_uploads} demo upload(s), ${res.deleted_cameras} sample camera(s), and ${res.deleted_files} file(s).`;
      setClearResult(msg);
      setConfirmClearOpen(false);
      toast.push({ tone: "info", title: "Demo data cleared", description: msg });
    } catch (err) {
      toast.push({ tone: "danger", title: "Could not clear demo data", description: extractErrorMessage(err, "Request failed") });
    } finally {
      setClearingDemo(false);
    }
  };

  const numField = (key: keyof ConfigValues, step = 1) => {
    const spec = specFor(specs, key);
    const val = draft[key] as number;
    const err = fieldErrors[key];
    return (
      <div key={key}>
        <label htmlFor={`cfg-${key}`} className="mb-1 block text-xs font-medium text-fg-2">
          {spec?.label ?? key}
        </label>
        <input
          id={`cfg-${key}`}
          type="number"
          step={step}
          min={spec?.min}
          max={spec?.max}
          value={Number.isNaN(val) ? "" : val}
          onChange={(e) => setDraft((d) => (d ? { ...d, [key]: e.target.value === "" ? NaN : Number(e.target.value) } : d))}
          aria-invalid={Boolean(err)}
          className={`${field} w-full`}
        />
        {spec?.help && <p className="mt-1 text-xs text-muted">{spec.help}</p>}
        {err && <p role="alert" className="mt-1 text-xs text-danger-text">{err}</p>}
      </div>
    );
  };

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-6">
      <PageHeader
        title="Settings"
        description="Configure rule thresholds, upload limits, saved cameras, Telegram alerts, and local data tools."
        actions={
          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-muted" aria-hidden="true" />
            <input
              type="search"
              aria-label="Filter settings sections"
              value={sectionQuery}
              onChange={(e) => setSectionQuery(e.target.value)}
              placeholder="Filter sections..."
              className="h-9 w-full rounded-sm border border-line-strong bg-card pl-8 pr-8 text-sm text-fg placeholder:text-muted focus:border-primary focus:outline-none"
            />
            {sectionQuery && (
              <button
                type="button"
                aria-label="Clear section filter"
                onClick={() => setSectionQuery("")}
                className="absolute right-2 top-2 rounded-sm p-0.5 text-muted hover:text-fg"
              >
                <X className="size-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
        }
      />

      <form onSubmit={handleSave} className="flex flex-col gap-6">
        {showSection(["detection", "review", "rules", "sensitivity", "persistence", "cooldown", "signals", "frame", "width"]) && (
        <Card>
          <CardHeader>
            <CardTitle>Detection &amp; review rules</CardTitle>
          </CardHeader>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="cfg-sensitivity" className="mb-1 block text-xs font-medium text-fg-2">
                {specFor(specs, "sensitivity")?.label ?? "Detection sensitivity"} ({Number(draft.sensitivity).toFixed(1)}x)
              </label>
              <input
                id="cfg-sensitivity"
                type="range"
                min={0.2}
                max={2.0}
                step={0.1}
                value={draft.sensitivity}
                onChange={(e) => setDraft((d) => (d ? { ...d, sensitivity: Number(e.target.value) } : d))}
                className="mt-2 w-full accent-primary"
              />
              <p className="mt-1 text-xs text-muted">
                {specFor(specs, "sensitivity")?.help}
              </p>
              {fieldErrors.sensitivity && (
                <p role="alert" className="mt-1 text-xs text-danger-text">{fieldErrors.sensitivity}</p>
              )}
            </div>
            {numField("persistence_frames")}
            {numField("cooldown_seconds", 0.5)}
            {numField("min_signals")}
            {numField("process_every_nth_frame")}
            {numField("resize_width", 10)}
            {numField("false_alarm_countdown_seconds")}
          </div>
        </Card>
        )}

        {showSection(["upload", "limits", "formats", "video", "extensions", "mb"]) && (
        <Card>
          <CardHeader>
            <CardTitle>Upload limits &amp; formats</CardTitle>
          </CardHeader>
          <div className="grid gap-4 sm:grid-cols-2">
            {numField("max_upload_mb")}
            <div>
              <span className="mb-1 block text-xs font-medium text-fg-2">
                {specFor(specs, "allowed_extensions")?.label ?? "Allowed video formats"}
              </span>
              <div className="mt-2 flex flex-wrap gap-3">
                {ALL_FORMATS.map((ext) => (
                  <label key={ext} className="flex cursor-pointer items-center gap-1.5 text-sm text-fg">
                    <input
                      type="checkbox"
                      className="size-4"
                      checked={draft.allowed_extensions.includes(ext)}
                      onChange={() => toggleExt(ext)}
                    />
                    <span className="font-mono text-xs">{ext}</span>
                  </label>
                ))}
              </div>
              <p className="mt-1 text-xs text-muted">{specFor(specs, "allowed_extensions")?.help}</p>
              {fieldErrors.allowed_extensions && (
                <p role="alert" className="mt-1 text-xs text-danger-text">{fieldErrors.allowed_extensions}</p>
              )}
            </div>
          </div>
        </Card>
        )}

        {showSection(["appearance", "theme", "dark", "light", "sound", "notification"]) && (
        <Card>
          <CardHeader>
            <CardTitle>Appearance &amp; sound</CardTitle>
          </CardHeader>
          <div className="flex flex-col gap-4">
            <div>
              <span className="mb-2 block text-xs font-medium text-fg-2">Theme</span>
              <div role="radiogroup" aria-label="Default theme" className="flex flex-wrap gap-2">
                {(
                  [
                    { id: "dark", label: "Dark", icon: Moon },
                    { id: "light", label: "Light", icon: Sun },
                    { id: "system", label: "System", icon: Monitor },
                  ] as const
                ).map(({ id, label, icon: Icon }) => {
                  const active = draft.theme === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => {
                        setDraft((d) => (d ? { ...d, theme: id as ThemePreference } : d));
                        setPreference(id);
                      }}
                      className={`inline-flex h-9 items-center gap-1.5 rounded-sm border px-3 text-sm ${
                        active
                          ? "border-primary bg-primary/15 text-primary-text"
                          : "border-line-strong bg-card text-fg-2 hover:bg-hover"
                      }`}
                    >
                      <Icon className="size-4" aria-hidden="true" /> {label}
                    </button>
                  );
                })}
              </div>
            </div>

            <label className="flex cursor-pointer items-center gap-2.5 text-sm text-fg">
              <input
                type="checkbox"
                className="size-4"
                checked={draft.notification_sound}
                onChange={(e) => setDraft((d) => (d ? { ...d, notification_sound: e.target.checked } : d))}
              />
              <span>Play notification sound when a new incident is detected</span>
            </label>
          </div>
        </Card>
        )}

        {showSection(["telegram", "alerts", "notifications", "bot", "token", "chat"]) && (
        <Card>
          <CardHeader>
            <CardTitle>Telegram alerts</CardTitle>
          </CardHeader>
          <div className="flex flex-col gap-4">
            <label className="flex cursor-pointer items-center gap-2.5 text-sm text-fg">
              <input
                type="checkbox"
                className="size-4"
                checked={draft.telegram_enabled}
                onChange={(e) => setDraft((d) => (d ? { ...d, telegram_enabled: e.target.checked } : d))}
              />
              <span>Send Telegram alerts when incidents are detected</span>
            </label>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="cfg-tg-token" className="mb-1 block text-xs font-medium text-fg-2">
                  Telegram bot token
                </label>
                <input
                  id="cfg-tg-token"
                  type="password"
                  autoComplete="new-password"
                  className={`${field} w-full`}
                  value={tokenInput}
                  onChange={(e) => {
                    setTokenInput(e.target.value);
                    setClearToken(false);
                  }}
                  placeholder={
                    draft.telegram_bot_token_is_set && !clearToken
                      ? "Saved on server (leave blank to keep)"
                      : "Paste token from @BotFather"
                  }
                />
                <div className="mt-1 flex items-center justify-between gap-2 text-xs text-muted">
                  <span>
                    {clearToken
                      ? "Token will be cleared when you save."
                      : draft.telegram_bot_token_is_set
                      ? "Token is stored on the server and never sent back."
                      : "No token saved yet."}
                  </span>
                  {draft.telegram_bot_token_is_set && !clearToken && (
                    <button
                      type="button"
                      className="text-danger-text underline"
                      onClick={() => {
                        setTokenInput("");
                        setClearToken(true);
                      }}
                    >
                      Clear token
                    </button>
                  )}
                </div>
              </div>

              <div>
                <label htmlFor="cfg-tg-chat" className="mb-1 block text-xs font-medium text-fg-2">
                  Telegram chat ID
                </label>
                <input
                  id="cfg-tg-chat"
                  type="text"
                  className={`${field} w-full`}
                  value={draft.telegram_chat_id}
                  onChange={(e) => setDraft((d) => (d ? { ...d, telegram_chat_id: e.target.value } : d))}
                  placeholder="e.g. 123456789"
                />
                <p className="mt-1 text-xs text-muted">Message your bot once, then paste your numeric chat ID.</p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={testingTelegram}
                onClick={() => void sendTelegramTest()}
              >
                <Send className="size-4" aria-hidden="true" />
                {testingTelegram ? "Sending..." : "Send test message"}
              </Button>
              {telegramStatus && (
                <p
                  role="status"
                  className={`text-sm ${telegramStatus.ok ? "text-success-text" : "text-danger-text"}`}
                >
                  {telegramStatus.text}
                </p>
              )}
            </div>
          </div>
        </Card>
        )}

        {flags.discord_alerts?.enabled && showSection(["discord", "alerts", "notifications", "webhook"]) && (
          <Card>
            <CardHeader>
              <CardTitle>Discord alerts</CardTitle>
            </CardHeader>
            <div className="flex flex-col gap-4">
              <label className="flex cursor-pointer items-center gap-2.5 text-sm text-fg">
                <input
                  type="checkbox"
                  className="size-4"
                  checked={Boolean(draft.discord_enabled)}
                  onChange={(e) => setDraft((d) => (d ? { ...d, discord_enabled: e.target.checked } : d))}
                />
                <span>Send Discord alerts when incidents are detected</span>
              </label>

              <p className="text-xs text-muted">
                Webhook URL is read from the server environment variable <code>DISCORD_WEBHOOK_URL</code> only (never saved in SQLite or sent to browsers).{" "}
                {discordEnv?.configured
                  ? `Configured (${discordEnv.masked_webhook ?? "masked"}).`
                  : discordEnv
                  ? "Not configured yet on the server."
                  : ""}
              </p>

              <div className="flex flex-wrap items-center gap-3">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={testingDiscord}
                  onClick={() => void sendDiscordTest()}
                >
                  <Send className="size-4" aria-hidden="true" />
                  {testingDiscord ? "Sending..." : "Send test Discord alert"}
                </Button>
                {discordStatus && (
                  <p
                    role="status"
                    className={`text-sm ${discordStatus.ok ? "text-success-text" : "text-danger-text"}`}
                  >
                    {discordStatus.text}
                  </p>
                )}
              </div>
            </div>
          </Card>
        )}

        {flags.dual_detector?.enabled && showSection(["dual", "detector", "model", "yolo", "weights"]) && (
          <Card>
            <CardHeader>
              <CardTitle>Dual-detector model</CardTitle>
            </CardHeader>
            <div className="flex flex-col gap-4">
              <label className="flex cursor-pointer items-center gap-2.5 text-sm text-fg">
                <input
                  type="checkbox"
                  className="size-4"
                  checked={Boolean(draft.dual_detector_enabled)}
                  onChange={(e) => setDraft((d) => (d ? { ...d, dual_detector_enabled: e.target.checked } : d))}
                />
                <span>Use secondary fine-tuned accident model alongside YOLOv8n rules</span>
              </label>

              {numField("dual_detector_weight", 0.1)}

              <p className="text-xs text-muted">
                Secondary weights status:{" "}
                {secondaryHealth?.loaded
                  ? `Loaded (${secondaryHealth.path ?? "local weights"})`
                  : secondaryHealth
                  ? `Not available — falling back to single YOLOv8n + rules (${secondaryHealth.error ?? "file missing"}).`
                  : "Checking server status..."}
              </p>
            </div>
          </Card>
        )}

        {flags.anpr_privacy?.enabled && showSection(["anpr", "privacy", "plate", "retention", "purge"]) && (
          <Card>
            <CardHeader>
              <CardTitle>ANPR &amp; privacy controls</CardTitle>
            </CardHeader>
            <div className="flex flex-col gap-4">
              <label className="flex cursor-pointer items-center gap-2.5 text-sm text-fg">
                <input
                  type="checkbox"
                  className="size-4"
                  checked={Boolean(draft.anpr_enabled)}
                  onChange={(e) => setDraft((d) => (d ? { ...d, anpr_enabled: e.target.checked } : d))}
                />
                <span>Enable local ANPR on confirmed accidents only</span>
              </label>

              <div className="grid gap-4 sm:grid-cols-2">
                {numField("anpr_confidence_threshold", 0.05)}
                {numField("anpr_retention_days", 1)}
              </div>

              <label className="flex cursor-pointer items-center gap-2.5 text-sm text-fg">
                <input
                  type="checkbox"
                  className="size-4"
                  checked={Boolean(draft.anpr_include_in_alerts)}
                  onChange={(e) => setDraft((d) => (d ? { ...d, anpr_include_in_alerts: e.target.checked } : d))}
                />
                <span>Include plate in alert messages (off by default)</span>
              </label>

              <div className="flex flex-wrap items-center gap-3">
                <Button
                  type="button"
                  variant="danger"
                  size="sm"
                  disabled={purgingPlates}
                  onClick={() => void purgeAllPlates()}
                >
                  <Trash2 className="size-4" aria-hidden="true" />
                  {purgingPlates ? "Purging..." : "Purge all stored plates"}
                </Button>
                {purgeStatus && (
                  <p role="status" className={`text-sm ${purgeStatus.ok ? "text-success-text" : "text-danger-text"}`}>
                    {purgeStatus.text}
                  </p>
                )}
              </div>
            </div>
          </Card>
        )}

        <div
          role="region"
          aria-label="Save settings bar"
          className={`sticky bottom-3 z-10 flex flex-wrap items-center justify-between gap-3 rounded-md border px-4 py-3 shadow-md backdrop-blur ${
            isDirty ? "border-warning/50 bg-card/95" : "border-line bg-card/95"
          }`}
        >
          <span className={`text-xs ${isDirty ? "font-medium text-warning-text" : "text-muted"}`}>
            {isDirty ? "You have unsaved changes." : "All settings match saved server configuration."}
          </span>
          <div className="flex items-center gap-2">
            {isDirty && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={saving}
                onClick={() => {
                  setDraft(config.values);
                  setTokenInput("");
                  setClearToken(false);
                  setFieldErrors({});
                  setPreference(config.values.theme);
                }}
              >
                <RotateCcw className="size-3.5" aria-hidden="true" /> Discard
              </Button>
            )}
            <Button type="submit" disabled={saving}>
              {saving ? "Saving settings..." : "Save settings"}
            </Button>
          </div>
        </div>
      </form>

      {showSection(["camera", "cameras", "calibration", "speed", "gps"]) && <CameraManager />}

      {showSection(["data", "management", "demo", "clear", "export", "sqlite", "database", "backup"]) && (
      <Card>
        <CardHeader>
          <CardTitle>Data management</CardTitle>
        </CardHeader>
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-sm font-medium text-fg">Clear simulated demo data</p>
              <p className="text-xs text-muted">
                Deletes only rows marked as &ldquo;Sample data&rdquo; and their video/snapshot files. Real detections are untouched.
              </p>
            </div>
            <Button variant="danger" size="sm" onClick={() => setConfirmClearOpen(true)}>
              <Trash2 className="size-4" aria-hidden="true" /> Clear demo data
            </Button>
          </div>

          {clearResult && (
            <p role="status" className="rounded-sm border border-line bg-elevated px-3 py-2 text-xs text-fg-2">
              {clearResult}
            </p>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
            <div>
              <p className="text-sm font-medium text-fg">Export SQLite database</p>
              <p className="text-xs text-muted">
                Download a consistent backup snapshot of all incidents, cameras, settings, and report history.
              </p>
            </div>
            <a
              href={downloadUrl("/api/system/export-db")}
              download="roadguard-backup.db"
              className="inline-flex h-9 items-center gap-1.5 rounded-sm border border-line-strong bg-elevated px-3 text-sm font-medium text-fg hover:bg-hover"
            >
              <Download className="size-4" aria-hidden="true" /> Export database
            </a>
          </div>
        </div>
      </Card>
      )}

      {Object.keys(flags).length > 0 && showSection(["flags", "experimental", "feature", "env"]) && (
        <Card>
          <CardHeader>
            <CardTitle>Experimental feature flags (env-controlled)</CardTitle>
          </CardHeader>
          <p className="mb-3 text-xs text-muted">
            All Phase 10+ flags are OFF by default and controlled via server environment variables.
          </p>
          <ul className="divide-y divide-line text-sm">
            {Object.values(flags).map((f) => (
              <li key={f.key} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <div className="min-w-0 flex-1">
                  <p className="font-medium text-fg">
                    {f.label}{" "}
                    <code className="ml-1 text-[11px] text-muted">{f.env_var}</code>
                  </p>
                  <p className="text-xs text-muted">{f.description}</p>
                </div>
                <span
                  className={`rounded px-2 py-0.5 text-xs font-medium ${
                    f.enabled ? "bg-success/15 text-success-text" : "bg-elevated text-muted"
                  }`}
                >
                  {f.enabled ? "ON" : "OFF"}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Modal
        open={confirmClearOpen}
        onClose={() => setConfirmClearOpen(false)}
        title="Clear all demo data?"
      >
        <p className="text-sm text-fg-2">
          This permanently deletes all simulated demo incidents, demo uploads, sample cameras, and their saved clips/snapshots. Real uploaded videos and detections are not affected.
        </p>
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setConfirmClearOpen(false)}>
            Cancel
          </Button>
          <Button variant="danger" disabled={clearingDemo} onClick={() => void handleClearDemo()}>
            {clearingDemo ? "Clearing..." : "Confirm clear demo data"}
          </Button>
        </div>
      </Modal>
    </div>
  );
}
