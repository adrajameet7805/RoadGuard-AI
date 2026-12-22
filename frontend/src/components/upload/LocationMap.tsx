import { useEffect } from "react";
import { MapContainer, Marker, TileLayer, useMap, useMapEvents } from "react-leaflet";
import "leaflet/dist/leaflet.css";
import L from "leaflet";

const pin = L.divIcon({
  className: "",
  html: `<span style="display:block;width:18px;height:18px;border-radius:50% 50% 50% 0;background:#3B82F6;transform:rotate(-45deg);border:2px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.5)"></span>`,
  iconSize: [18, 18], iconAnchor: [9, 18],
});

function Clicks({ onPick }: { onPick: (lat: number, lng: number) => void }) {
  useMapEvents({ click: (e) => onPick(Number(e.latlng.lat.toFixed(6)), Number(e.latlng.lng.toFixed(6))) });
  return null;
}

/** Keeps the view on the chosen point when it is typed in rather than clicked. */
function Follow({ position }: { position: [number, number] | null }) {
  const map = useMap();
  useEffect(() => {
    if (!position) return;
    const c = map.getCenter();
    if (Math.abs(c.lat - position[0]) > 1e-4 || Math.abs(c.lng - position[1]) > 1e-4) map.setView(position, Math.max(map.getZoom(), 13));
  }, [position, map]);
  return null;
}

/** A world map with NO location pre-selected: the app never guesses where a camera is. */
export default function LocationMap({ position, onPick }: { position: [number, number] | null; onPick: (lat: number, lng: number) => void }) {
  return (
    <MapContainer center={position ?? [20, 0]} zoom={position ? 13 : 2} minZoom={2} worldCopyJump className="h-full w-full">
      <TileLayer attribution="&copy; OpenStreetMap contributors" url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
      <Clicks onPick={onPick} />
      <Follow position={position} />
      {position && <Marker position={position} icon={pin} />}
    </MapContainer>
  );
}
