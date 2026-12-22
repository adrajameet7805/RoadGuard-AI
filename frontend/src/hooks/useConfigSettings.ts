import { useCallback, useEffect, useState } from "react";
import { ApiError, api } from "@/lib/api";

export interface ConfigSpec {
  key: string;
  type: "int" | "float" | "bool" | "str" | "ext_list";
  default: unknown;
  label: string;
  help: string;
  min?: number;
  max?: number;
  choices?: string[];
  secret?: boolean;
  max_len?: number;
}

export interface ConfigValues {
  sensitivity: number;
  persistence_frames: number;
  cooldown_seconds: number;
  min_signals: number;
  process_every_nth_frame: number;
  resize_width: number;
  false_alarm_countdown_seconds: number;
  max_upload_mb: number;
  allowed_extensions: string[];
  notification_sound: boolean;
  theme: "dark" | "light" | "system";
  telegram_enabled: boolean;
  telegram_bot_token: string;
  telegram_bot_token_is_set: boolean;
  telegram_chat_id: string;
  discord_enabled?: boolean;
  dual_detector_enabled?: boolean;
  dual_detector_weight?: number;
  anpr_enabled?: boolean;
  anpr_confidence_threshold?: number;
  anpr_retention_days?: number;
  anpr_include_in_alerts?: boolean;
}

export interface ConfigResponse {
  values: ConfigValues;
  specs: ConfigSpec[];
}

export function extractFieldErrors(err: unknown): Record<string, string> {
  if (!(err instanceof ApiError)) return {};
  try {
    const parsed = JSON.parse(err.message);
    if (parsed?.detail?.errors && typeof parsed.detail.errors === "object") {
      return parsed.detail.errors as Record<string, string>;
    }
  } catch {
    /* ignore non-JSON error */
  }
  return {};
}

export function extractErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof ApiError) {
    try {
      const parsed = JSON.parse(err.message);
      if (typeof parsed?.detail === "string") return parsed.detail;
    } catch {
      /* ignore */
    }
    return err.message || fallback;
  }
  return err instanceof Error ? err.message : fallback;
}

export function useConfigSettings() {
  const [config, setConfig] = useState<ConfigResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refetch = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setConfig(await api.get<ConfigResponse>("/api/config"));
    } catch (e) {
      setError(extractErrorMessage(e, "Could not load settings"));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refetch();
  }, [refetch]);

  const saveConfig = async (payload: Record<string, unknown>) => {
    const updated = await api.put<ConfigResponse>("/api/config", payload);
    setConfig(updated);
    return updated;
  };

  return { config, loading, error, refetch, saveConfig };
}
