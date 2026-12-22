import type { Incident, Severity } from "./types";
import type { SourceType } from "./live";

export interface UploadView {
  id: string; original_filename: string; status: "queued" | "processing" | "completed" | "failed" | "cancelled";
  stage: string | null; source_type: SourceType | null; is_sample: boolean;
  location_lat: number | null; location_lng: number | null; location_label: string | null;
  frames_total: number | null; frames_processed: number | null; detections_count: number | null;
  incidents_found: number | null; avg_fps: number | null; error_message: string | null;
  created_at: string | null; completed_at: string | null;
  stages: StageView[]; live: ProgressMessage | null; queue_position: number | null; retryable: boolean;
}

export interface StageView { key: string; label: string; status: "pending" | "active" | "done" | "failed" | "cancelled"; detail: string }

/** The "progress" message of /ws/jobs/{id} — every number is a counter or a measured rate. */
export interface ProgressMessage {
  type: "progress"; phase: string; stages: StageView[];
  frames_total: number | null; frames_read: number; frames_processed: number; detections: number; incidents: number;
  fps: number | null; fps_avg: number | null; percent: number | null; eta_seconds: number | null;
  elapsed_seconds: number; queue_position: number | null; warnings: string[];
}

export interface OverviewResponse {
  include_sample: boolean;
  kpis: { total_incidents: number; high_severity: number; videos_processed: number; avg_confidence: number | null; avg_confidence_note: string };
  severity: Record<Severity, number>;
  status: Record<string, number>;
  trend: { date: string; count: number }[];
  hourly: { hour: number; count: number }[];
  hourly_basis: string;
  recent: Incident[];
  performance: {
    videos_analysed: number; frames_analysed: number; detections: number;
    avg_fps: number | null; avg_fps_note: string | null; incidents_per_video: number | null;
    accuracy: { available: boolean; reason?: string; [k: string]: unknown };
  };
  sample: { incidents: number; uploads: number };
  latest_upload: UploadView | null;
}
