import { useEffect } from "react";
import { useMap } from "react-leaflet";
import L from "leaflet";
import "leaflet.heat";

interface HeatmapLayerProps {
  points: Array<[number, number, number?]>; // [lat, lng, intensity]
}

/** leaflet.heat has no React wrapper, so we drop down to the imperative
 * Leaflet API via useMap() — this is the standard escape hatch react-leaflet
 * expects for plugins that predate React. */
export function HeatmapLayer({ points }: HeatmapLayerProps) {
  const map = useMap();

  useEffect(() => {
    if (points.length === 0) return;
    const layer = L.heatLayer(points, { radius: 28, blur: 22, maxZoom: 14 });
    layer.addTo(map);
    return () => {
      map.removeLayer(layer);
    };
  }, [map, points]);

  return null;
}
