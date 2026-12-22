// leaflet.heat has no official type definitions. This augments (not
// replaces) the real @types/leaflet module with just the one function
// the plugin adds, so MapContainer/TileLayer/Marker's real prop types
// stay intact.
import "leaflet";

declare module "leaflet" {
  function heatLayer(
    latlngs: Array<[number, number, number?]>,
    options?: Record<string, unknown>
  ): any;
}

declare module "leaflet.heat";
