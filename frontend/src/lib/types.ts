export type Severity = "Low" | "Medium" | "High";
export type IncidentStatus = "pending_review" | "confirmed" | "false_alarm" | "unverified";

export interface Incident {
  id: string;
  created_at: string;
  confidence: number;
  severity: Severity;
  triggered_rules: string[];
  explanation: string | null;
  track_ids: number[];
  class_names: string[] | null;
  video_source: string | null;
  frame_index: number | null;
  video_timestamp_seconds: number | null;
  location_lat: number | null;
  location_lng: number | null;
  location_label: string | null;
  snapshot_path: string | null;
  clip_path: string | null;
  status: IncidentStatus;
  reviewed_at: string | null;
  // --- added by the Phase 1/2 backend (null/absent for incidents created before) ---
  plain_explanation?: string | null;
  short_label?: string | null;
  signals?: Record<string, Record<string, number>> | null;
  persistence_frames?: number | null;
  onset_timestamp_seconds?: number | null;
  camera_id?: string | null;
  upload_id?: string | null;
  source_type?: "webcam" | "uploaded_video" | "simulated_demo" | null;
  is_sample?: boolean;
  snapshot_url?: string | null;
  clip_url?: string | null;
  probable_causes?: string[] | null;
  is_near_miss?: boolean;
  rule_confidence?: number | null;
  model_confidence?: number | null;
  detector_mode?: string | null;
  estimated_speed_kmh?: number | null;
  speed_error_kmh?: number | null;
  speed_note?: string | null;
  plate_number?: string | null;
  plate_masked?: string | null;
  plate_confidence?: number | null;
  plate_status?: string | null;
  plate_note?: string | null;
  plate_detected_at?: string | null;
  plate_detector_used?: string | null;
}

export interface CameraCalibration {
  mode: "two_point" | "homography";
  points: [number, number][];
  distance_m?: number;
  width_m?: number;
  length_m?: number;
  reference_width_px?: number;
}

export interface Camera {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
  source_type: "webcam" | "uploaded_video" | "simulated_demo";
  notes: string | null;
  is_sample: boolean;
  calibrated?: boolean;
  calibration?: CameraCalibration | null;
}

export interface IncidentListResponse {
  items: Incident[];
  total: number;
  page: number;
  page_size: number;
}

export interface AnalyticsSummary {
  total_incidents: number;
  by_severity: Record<Severity, number>;
  by_status: Record<IncidentStatus, number>;
  average_confidence: number | null;
  confidence_note?: string;
  average_response_time_seconds: number | null;
  active_sources: number;
  sample_incidents?: number;
  include_sample?: boolean;
}

export interface TimeseriesPoint {
  date: string;
  count: number;
}

export interface PeakHourPoint {
  hour: number;
  count: number;
}

export interface HotspotLocation {
  lat: number;
  lng: number;
  label: string | null;
  count: number;
  cluster_id?: number | null;
}

export interface NoisePoint {
  lat: number;
  lng: number;
  label: string | null;
  count: number;
  incident_id?: string | null;
}

export interface IncidentMapResponse {
  located: Incident[];
  unlocated: Incident[];
  total_count: number;
  located_count: number;
  unlocated_count: number;
  hotspots: HotspotLocation[];
  noise?: NoisePoint[];
  noise_count?: number;
  clustering_method?: string;
  fallback_reason?: string | null;
  eps_meters?: number | null;
  min_samples?: number | null;
}

export interface AnalyticsDistributions {
  vehicle_classes: { name: string; count: number }[];
  vehicle_classes_basis: string;
  confidence_buckets: { range: string; count: number }[];
  confidence_note: string;
}

export interface EvaluationModeMetrics {
  available?: boolean;
  status?: string;
  reason?: string;
  how_to_train?: string;
  accuracy?: number | null;
  precision?: number | null;
  recall?: number | null;
  f1_score?: number | null;
  false_alarms_per_hour?: number | null;
  confusion_matrix?: { tp: number; fp: number; fn: number; tn: number };
}

export interface EvaluationResult {
  available: boolean;
  reason?: string;
  message?: string;
  dataset_name?: string;
  run_date?: string;
  evaluated_at?: string;
  accuracy?: number | null;
  precision?: number | null;
  recall?: number | null;
  f1_score?: number | null;
  false_alarms_per_hour?: number | null;
  confusion_matrix?: { tp: number; fp: number; fn: number; tn: number };
  sample_size?: number;
  comparison?: {
    rules_only?: EvaluationModeMetrics;
    rules_plus_finetuned?: EvaluationModeMetrics;
  };
  by_mode?: Record<string, EvaluationModeMetrics>;
}

export interface AppSettings {
  sensitivity: number;
  telegram_enabled: boolean;
  dark_mode_default: boolean;
  telegram_configured: boolean;
}

export interface UploadJobResponse {
  job_id: string;
  status: string;
  message: string;
}

export interface JobStatus {
  job_id: string;
  status: "queued" | "processing" | "completed" | "error";
  progress: number;
  current_frame: number;
  total_frames: number;
  incidents_found: number;
  error: string | null;
}

export type WsMessage =
  | { type: "frame"; frame_index: number; total_frames: number; progress: number; frame_hex: string | null }
  | { type: "incident"; incident_id: string; severity: Severity; confidence: number; explanation: string; snapshot_path: string }
  | { type: "clip_ready"; incident_id: string; clip_path: string }
  | { type: "done"; incidents_found: number }
  | { type: "error"; message: string };
