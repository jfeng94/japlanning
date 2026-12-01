/**
 * Airports the trip's flights use (data/flights.csv; docs/proposals/m8b-day-timetable.md):
 * the name shown in Japlan and the time zone its local times are in. A flight naming an
 * airport not listed here fails the snapshot.
 */
export interface Airport {
  /** As a traveller says it: "Tokyo Narita". */
  name: string;
  /** IANA zone: the flight's times at this airport are wall-clock times in it. */
  zone: string;
}

export const airports: Record<string, Airport> = {
  // The group's flights, December 2026.
  SFO: { name: "San Francisco", zone: "America/Los_Angeles" },
  SEA: { name: "Seattle", zone: "America/Los_Angeles" },
  BOS: { name: "Boston", zone: "America/New_York" },
  EWR: { name: "Newark", zone: "America/New_York" },
  RDU: { name: "Raleigh-Durham", zone: "America/New_York" },
  DTW: { name: "Detroit", zone: "America/Detroit" },
  MSP: { name: "Minneapolis", zone: "America/Chicago" },
  ORD: { name: "Chicago O'Hare", zone: "America/Chicago" },
  NRT: { name: "Tokyo Narita", zone: "Asia/Tokyo" },
  HND: { name: "Tokyo Haneda", zone: "Asia/Tokyo" },
  KIX: { name: "Osaka Kansai", zone: "Asia/Tokyo" },
  PVG: { name: "Shanghai Pudong", zone: "Asia/Shanghai" },
};

/** Airline names by IATA code, for the flight card ("ZG025" is ZIPAIR's). */
export const airlines: Record<string, string> = {
  ZG: "ZIPAIR",
  DL: "Delta",
  UA: "United",
  AA: "American",
  JL: "JAL",
  NH: "ANA",
};

/** How Japlan names a zone under the date: the city we'd think of, not "GMT+9". */
const ZONE_LABELS: Record<string, string> = {
  "Asia/Tokyo": "Japan time",
  "America/Los_Angeles": "San Francisco time",
  "America/New_York": "New York time",
  "America/Chicago": "Chicago time",
  "America/Detroit": "Detroit time",
  "Asia/Shanghai": "Shanghai time",
};

export function zoneLabel(zone: string): string {
  return ZONE_LABELS[zone] ?? `${zone.split("/").pop()!.replace(/_/g, " ")} time`;
}
