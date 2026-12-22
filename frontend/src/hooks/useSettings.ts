import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api";
import { AppSettings } from "@/lib/types";

export function useSettings() {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const load = useCallback(() => {
    setLoading(true);
    api.get<AppSettings>("/api/settings").then(setSettings).finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const update = useCallback(async (patch: Partial<AppSettings>) => {
    setSaving(true);
    try {
      const updated = await api.put<AppSettings>("/api/settings", patch);
      setSettings(updated);
      return updated;
    } finally {
      setSaving(false);
    }
  }, []);

  return { settings, loading, saving, update };
}
