/**
 * Check-ins (docs/proposals/check-ins.md): the pure parts. Where a spot is,
 * which known places are close enough to offer, what a check-in is called.
 */
import { distanceM, inBbox, type LatLng } from "../geo/distance.ts";
import type { Place, RegionConfig } from "../data/types.ts";
import type { CheckinRecord } from "./store.ts";

/** How close a known place must be for the sheet to offer it ("At Koffee Mameya?"). */
export const OFFER_M = 50;
/** At most this many places are offered: a station mall can hold a dozen within reach. */
export const OFFER_MAX = 3;
/** A fix this recent stands in for a new one (underground, the last one from the street). */
export const FRESH_FIX_MS = 5 * 60_000;

/** A short random id, unique enough for one person's check-ins; its first 8 characters name photos later. */
export function newCheckinId(random: () => number = Math.random): string {
  let id = "";
  for (let i = 0; i < 12; i++) id += Math.floor(random() * 36).toString(36);
  return id;
}

/** The region whose map box holds the spot, if any. */
export function regionAt(spot: LatLng, regions: readonly RegionConfig[]): RegionConfig | undefined {
  return regions.find((r) => r.bbox && inBbox(spot, r.bbox));
}

/** The phone's own time zone, for a check-in outside every region. */
export function phoneZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}

/**
 * Known places close enough to the spot to offer, nearest first. A fix's
 * own uncertainty widens the reach a little, up to twice the base.
 */
export function placesNear(
  spot: LatLng & { accuracy?: number },
  places: readonly Place[],
  reachM: number = OFFER_M,
  max: number = OFFER_MAX,
): { place: Place; m: number }[] {
  const reach = Math.min(reachM * 2, Math.max(reachM, spot.accuracy ?? 0));
  return places
    .filter((p) => !p.closed)
    .map((place) => ({ place, m: distanceM(spot, place) }))
    .filter((x) => x.m <= reach)
    .sort((a, b) => a.m - b.m)
    .slice(0, max);
}

/** A place's name as titles show it: "BOOK HOTEL · Jimbocho". */
export function placeTitle(p: Pick<Place, "name" | "branch">): string {
  return p.branch ? `${p.name} · ${p.branch}` : p.name;
}

/**
 * What a check-in is called in lists and Japlan: its place, else the name
 * you gave it, else the area at its spot ("Near Gion"), else where it is
 * at all.
 */
export function checkinTitle(c: Pick<CheckinRecord, "placeId" | "spot" | "name">, place: Pick<Place, "name" | "branch"> | undefined, area: string | undefined, region: RegionConfig | undefined): string {
  if (place) return placeTitle(place);
  if (c.name) return c.name;
  if (c.placeId) return "A place no longer listed";
  if (area) return `Near ${area}`;
  if (c.spot && region) return `In ${region.label}`;
  return "Checked in";
}

/** The note's first line, cut to fit a block or row. */
export function noteLine(note: string | undefined, max = 60): string | undefined {
  const line = note?.trim().split("\n")[0]?.trim();
  if (!line) return undefined;
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
}
