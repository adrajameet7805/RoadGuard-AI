import { useState } from "react";
import { Card, CardHeader, CardTitle } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { useSettings } from "@/hooks/useSettings";
import { useTheme } from "@/hooks/useTheme";
import { useToast } from "@/components/ui/Toast";
import { Sun, Moon } from "lucide-react";

function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${checked ? "bg-primary-solid" : "bg-ink-600"}`}
    >
      <span
        className={`absolute top-0.5 size-5 rounded-full bg-white transition-transform ${
          checked ? "translate-x-5" : "translate-x-0.5"
        }`}
      />
    </button>
  );
}

export function Settings() {
  const { settings, update, saving } = useSettings();
  const { theme, setTheme } = useTheme();
  const { push } = useToast();
  const [localSensitivity, setLocalSensitivity] = useState<number | null>(null);

  if (!settings) {
    return <div className="h-40 animate-pulse rounded bg-ink-700" />;
  }

  const sensitivity = localSensitivity ?? settings.sensitivity;

  const commitSensitivity = async () => {
    if (localSensitivity === null) return;
    await update({ sensitivity: localSensitivity });
    push({ tone: "success", title: "Sensitivity updated", description: `New uploads will use ${localSensitivity.toFixed(1)}x sensitivity.` });
  };

  const toggleTelegram = async (value: boolean) => {
    await update({ telegram_enabled: value });
    push({ tone: "info", title: value ? "Telegram alerts enabled" : "Telegram alerts disabled" });
  };

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-6">
      <div>
        <h1 className="text-xl font-semibold">Settings</h1>
        <p className="mt-1 text-sm text-text-secondary">Tune how sensitive detection is, and how you get notified.</p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Detection sensitivity</CardTitle>
        </CardHeader>
        <p className="mb-4 text-sm text-text-secondary">
          Higher sensitivity triggers alerts more easily (more false positives, fewer missed events).
          Lower sensitivity is stricter. Applies to new uploads.
        </p>
        <input
          type="range"
          min={0.2}
          max={2}
          step={0.1}
          value={sensitivity}
          onChange={(e) => setLocalSensitivity(parseFloat(e.target.value))}
          onMouseUp={commitSensitivity}
          onTouchEnd={commitSensitivity}
          className="w-full accent-signal-blue"
          aria-label="Detection sensitivity"
        />
        <div className="mt-1 flex justify-between text-xs text-text-muted">
          <span>Strict (0.2x)</span>
          <span className="numeric text-text-primary">{sensitivity.toFixed(1)}x</span>
          <span>Sensitive (2.0x)</span>
        </div>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Telegram alerts</CardTitle>
        </CardHeader>
        <div className="flex items-center justify-between">
          <div>
            <p className="text-sm text-text-primary">Send confirmed accidents to Telegram</p>
            <p className="mt-0.5 text-xs text-text-muted">
              {settings.telegram_configured
                ? "Bot token detected on the server."
                : "No bot token configured on the server — set TELEGRAM_BOT_TOKEN to enable this."}
            </p>
          </div>
          <Toggle checked={settings.telegram_enabled} onChange={toggleTelegram} label="Toggle Telegram alerts" />
        </div>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Appearance</CardTitle>
        </CardHeader>
        <div className="flex gap-2">
          <Button
            variant={theme === "dark" ? "primary" : "secondary"}
            size="sm"
            onClick={() => setTheme("dark")}
          >
            <Moon className="size-4" /> Dark
          </Button>
          <Button
            variant={theme === "light" ? "primary" : "secondary"}
            size="sm"
            onClick={() => setTheme("light")}
          >
            <Sun className="size-4" /> Light
          </Button>
        </div>
      </Card>

      {saving && <p className="text-xs text-text-muted">Saving...</p>}
    </div>
  );
}
