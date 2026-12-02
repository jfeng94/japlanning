import type { FeatureCollection } from "geojson";
import type { GeoJSONSource, Map as MapLibreMap } from "maplibre-gl";
import flagIcon from "../ui/icons/checkin.webp";
import type { MapView } from "./map.ts";

const SOURCE = "checkin-flags";
const IMAGE = "checkin-flag";
/** Drawn this many CSS px across: a little smaller than a pin, so it reads as a mark, not a place. */
const FLAG_PX = 26;

export interface FlagPoint {
  /** The check-in's id. */
  id: string;
  lat: number;
  lng: number;
}

export interface CheckinFlags {
  /** The check-ins away from known places, each a small flag at its spot. */
  set(flags: readonly FlagPoint[]): void;
  /** Hidden on the Area page, whose map is about areas. */
  setVisible(on: boolean): void;
  /** The check-in whose flag is under `point` (screen px), nearest first. */
  flagAt(point: { x: number; y: number }, slop: number): string | undefined;
}

/**
 * Check-ins that aren't at a place in the data, on the map as the flag
 * Jerry picked (docs/proposals/check-ins.md; one at a place marks its pin
 * instead). A symbol layer, re-added after every style load; taps come
 * through the pins' map click (flagAt), like stations.
 */
export function createCheckinFlags(view: MapView): CheckinFlags {
  let flags: readonly FlagPoint[] = [];
  let visible = true;
  let art: Promise<ImageBitmap | undefined> | undefined;

  const data = (): FeatureCollection => ({
    type: "FeatureCollection",
    features: flags.map((f) => ({ type: "Feature", properties: { id: f.id }, geometry: { type: "Point", coordinates: [f.lng, f.lat] } })),
  });
  // Decoded once; WebKit decodes WebP into an ImageBitmap since iOS 14.
  const loadArt = () =>
    (art ??= fetch(flagIcon)
      .then((r) => r.blob())
      .then((b) => createImageBitmap(b))
      .catch((e: unknown) => {
        console.warn("check-in flag art failed", e);
        return undefined;
      }));

  const add = (m: MapLibreMap): void => {
    if (!m.getSource(SOURCE)) m.addSource(SOURCE, { type: "geojson", data: data() });
    void loadArt().then((bitmap) => {
      if (!bitmap || !m.getSource(SOURCE)) return;
      if (!m.hasImage(IMAGE)) m.addImage(IMAGE, bitmap, { pixelRatio: bitmap.width / FLAG_PX });
      if (m.getLayer(SOURCE)) return;
      m.addLayer({
        id: SOURCE,
        type: "symbol",
        source: SOURCE,
        layout: {
          "icon-image": IMAGE,
          // The mountain's foot on the spot.
          "icon-anchor": "bottom",
          "icon-allow-overlap": true,
          "icon-ignore-placement": true,
          visibility: visible ? "visible" : "none",
        },
      });
    });
  };
  view.onStyleLoad(add);

  return {
    set(next) {
      flags = next;
      (view.map.getSource(SOURCE) as GeoJSONSource | undefined)?.setData(data());
    },
    setVisible(on) {
      if (on === visible) return;
      visible = on;
      if (view.map.getLayer(SOURCE)) view.map.setLayoutProperty(SOURCE, "visibility", on ? "visible" : "none");
    },
    flagAt(point, slop) {
      const m = view.map;
      if (!visible || !m.getLayer(SOURCE)) return undefined;
      // The art stands above its spot, so the box reaches up a flag's height.
      const hits = m.queryRenderedFeatures(
        [
          [point.x - slop - FLAG_PX / 2, point.y - slop - FLAG_PX],
          [point.x + slop + FLAG_PX / 2, point.y + slop],
        ],
        { layers: [SOURCE] },
      );
      let best: string | undefined;
      let bestD = Infinity;
      for (const f of hits) {
        if (f.geometry.type !== "Point") continue;
        const p = m.project(f.geometry.coordinates as [number, number]);
        const d = Math.hypot(p.x - point.x, p.y - FLAG_PX / 2 - point.y);
        if (d < bestD) {
          bestD = d;
          best = String(f.properties?.["id"]);
        }
      }
      return best;
    },
  };
}
