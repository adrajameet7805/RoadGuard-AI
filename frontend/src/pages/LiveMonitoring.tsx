import { useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { JobMonitor } from "@/components/live/JobMonitor";
import { SourceDialog } from "@/components/live/SourceDialog";
import { SourcePicker } from "@/components/live/SourcePicker";
import { WebcamMonitor } from "@/components/live/WebcamMonitor";
import { useWebcam } from "@/hooks/useWebcam";
import { api } from "@/lib/api";
import type { LocationPayload } from "@/lib/alerts";

/** Live Monitoring has three modes: a running/finished video (?job=ID), the webcam, or the source picker. */
export function LiveMonitoring() {
  const [params] = useSearchParams();
  const jobId = params.get("job");
  const navigate = useNavigate();
  const videoRef = useRef<HTMLVideoElement>(null);
  const webcam = useWebcam(videoRef);
  const [dialog, setDialog] = useState<"webcam" | "demo" | null>(null);

  const startWebcam = async (loc: LocationPayload) => {
    await webcam.start({
      cameraId: "camera_id" in loc ? loc.camera_id : undefined,
      lat: "location_lat" in loc ? loc.location_lat : undefined,
      lng: "location_lng" in loc ? loc.location_lng : undefined,
      label: loc.location_label,
    });
  };
  const startDemo = async (loc: LocationPayload) => {
    const r = await api.post<{ job_id: string }>("/api/demo/run", loc);
    navigate(`/live?job=${r.job_id}`);
  };

  const dialogs = (
    <>
      <SourceDialog open={dialog === "webcam"} onClose={() => setDialog(null)} title="Use your webcam"
        description="Frames are sent to the RoadGuard server running on this computer. Tell it where the camera is, so incidents can be mapped."
        submitLabel="Start webcam" onSubmit={startWebcam} />
      <SourceDialog open={dialog === "demo"} onClose={() => setDialog(null)} title="Run the simulated demo"
        description="A computer-drawn scenario with ordinary traffic, one collision and one swerve. It is analysed by the real pipeline and clearly labelled as sample data. Where should its incidents appear on the map?"
        submitLabel="Run demo" onSubmit={startDemo} />
    </>
  );

  if (webcam.state.status !== "idle") return <><WebcamMonitor state={webcam.state} videoRef={videoRef} onStop={webcam.stop} />{dialogs}</>;
  if (jobId) return <><JobMonitor key={jobId} jobId={jobId} />{dialogs}</>;
  return <><SourcePicker onWebcam={() => setDialog("webcam")} onDemo={() => setDialog("demo")} />{dialogs}</>;
}
