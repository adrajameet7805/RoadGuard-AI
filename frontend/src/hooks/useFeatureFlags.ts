import { useEffect, useState } from "react";
import { api } from "@/lib/api";

export interface FeatureFlagInfo {
  key: string;
  enabled: boolean;
  default: boolean;
  env_var: string;
  source: "env" | "default";
  label: string;
  description: string;
}

export function useFeatureFlags() {
  const [flags, setFlags] = useState<Record<string, FeatureFlagInfo>>({});
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let alive = true;
    api
      .get<{ flags: Record<string, FeatureFlagInfo> }>("/api/flags")
      .then((res) => {
        if (alive && res?.flags) setFlags(res.flags);
      })
      .catch(() => {
        /* optional endpoint when backend offline or mocked */
      })
      .finally(() => {
        if (alive) setLoaded(true);
      });
    return () => {
      alive = false;
    };
  }, []);

  return { flags, loaded };
}
