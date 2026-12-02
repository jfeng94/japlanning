/**
 * Japlan's days (docs/proposals/m8b-day-timetable.md): every flight, plan and
 * hotel stay laid out by the local date where it happens.
 *
 * Each day's hour grid uses one zone: where we sleep that night, else the
 * zone of the day's first event, else none (an empty day). An event in
 * another zone goes in the band at the top, with its zone named, so a flight
 * that lands "before" it took off by the clocks never sits above its own
 * departure.
 */
import { airlines, airports, zoneLabel } from "../config/airports.ts";
import type { Flight, Plan, Stay } from "./parse.ts";
import { addDays, dayLabel, minutesOf, timeOf, type LocalTime } from "./time.ts";

export type EventKind = "departure" | "arrival" | "plan" | "transit" | "check-in" | "check-out" | "checkin";

export interface PlanEvent {
  /** Stable within an itinerary: "flight:1:departure", "plan:3", "stay:lodging:3:check-in", "checkin:k3x9…". */
  key: string;
  kind: EventKind;
  /** Where and when, local. */
  when: LocalTime;
  /** The block's end on the grid, HH:MM on the same date (at most "24:00"). */
  end: string;
  title: string;
  /** A short second line: a flight's other end ("lands Sun 19:55 Japan time"), "9 people". */
  detail?: string;
  placeId?: string;
  flight?: Flight;
  plan?: Plan;
  stay?: Stay;
  /** A check-in's id (kind "checkin"): what happened, beside what was booked. */
  checkinId?: string;
}

/** A check-in as Japlan shows it; the app names it (its place, or "Near Gion") and gives its note's first line. */
export interface CheckinInput {
  id: string;
  when: LocalTime;
  title: string;
  detail?: string;
  placeId?: string;
}

export interface Day {
  date: string;
  /** The grid's zone; undefined on a day with nothing on it. */
  zone?: string;
  /** Where we sleep this night. */
  stay?: Stay;
  /** Timed events in `zone`, in order. */
  grid: PlanEvent[];
  /** Timed events in other zones, in order: shown in the band with their zone. */
  elsewhere: PlanEvent[];
}

export interface Itinerary {
  /** Every date from the first event to the last, empty days included, in order. */
  days: Day[];
  byDate: Map<string, Day>;
}

/** Default block lengths, in minutes, when the source gives no end. */
const BLOCK = { flight: 60, plan: 60, stay: 30, checkin: 30 } as const;

export interface ItineraryInput {
  flights: readonly Flight[];
  plans: readonly Plan[];
  stays: readonly Stay[];
  /** Check-ins (docs/proposals/check-ins.md); left out when Japlan's toggle hides them. */
  checkins?: readonly CheckinInput[];
  /** A place's name (and branch) for titles: "BOOK HOTEL · Jimbocho". */
  placeName: (placeId: string) => string | undefined;
}

export function buildItinerary({ flights, plans, stays, checkins = [], placeName }: ItineraryInput): Itinerary {
  const events: PlanEvent[] = [];
  const name = (id: string) => placeName(id) ?? "A place no longer listed";
  for (const f of flights) {
    const toCity = airports[f.to]!.name;
    const fromCity = airports[f.from]!.name;
    events.push({
      key: `flight:${f.id}:departure`,
      kind: "departure",
      when: f.departs,
      end: endAfter(f.departs.time, BLOCK.flight),
      title: `${f.flight} to ${toCity}`,
      // Each end names the other (Jerry, 2026-12-01), so the departure day says when it lands.
      detail: `lands ${otherEnd(f.arrives)}`,
      flight: f,
    });
    events.push({
      key: `flight:${f.id}:arrival`,
      kind: "arrival",
      when: f.arrives,
      end: endAfter(f.arrives.time, BLOCK.flight),
      title: `${f.flight} from ${fromCity}`,
      detail: `left ${otherEnd(f.departs)}`,
      flight: f,
    });
  }
  for (const p of plans) {
    events.push({
      key: `plan:${p.id}`,
      // A trip between places draws in the flights' blue; a reservation in the accent.
      kind: p.kind === "transit" ? "transit" : "plan",
      when: p.starts,
      end: p.endMinutes !== undefined ? timeOf(p.endMinutes) : endAfter(p.starts.time, BLOCK.plan),
      title: p.title ?? name(p.placeId),
      detail: p.party ? `${p.party} ${p.party === 1 ? "person" : "people"}` : undefined,
      placeId: p.placeId,
      plan: p,
    });
  }
  for (const s of stays) {
    for (const kind of ["check-in", "check-out"] as const) {
      const when = kind === "check-in" ? s.checkIn : s.checkOut;
      events.push({
        key: `stay:${s.placeId}:${kind}`,
        kind,
        when,
        end: endAfter(when.time, BLOCK.stay),
        title: `${kind === "check-in" ? "Check in" : "Check out"} · ${name(s.placeId)}`,
        placeId: s.placeId,
        stay: s,
      });
    }
  }
  for (const c of checkins) {
    events.push({
      key: `checkin:${c.id}`,
      kind: "checkin",
      when: c.when,
      end: endAfter(c.when.time, BLOCK.checkin),
      title: c.title,
      detail: c.detail,
      placeId: c.placeId,
      checkinId: c.id,
    });
  }
  events.sort((a, b) => a.when.at - b.when.at || a.key.localeCompare(b.key));

  // Every date that has an event or a night's stay, then the whole span between the first and last.
  const dates = new Set(events.map((e) => e.when.date));
  const nightOf = new Map<string, Stay>();
  for (const s of stays) {
    for (let d = s.checkIn.date; d < s.checkOut.date; d = addDays(d, 1)) {
      nightOf.set(d, s);
      dates.add(d);
    }
  }
  const sorted = [...dates].sort();
  const days: Day[] = [];
  if (sorted.length > 0) {
    for (let d = sorted[0]!; d <= sorted[sorted.length - 1]!; d = addDays(d, 1)) {
      const todays = events.filter((e) => e.when.date === d);
      const stay = nightOf.get(d);
      const zone = stay?.checkIn.zone ?? todays[0]?.when.zone;
      days.push({
        date: d,
        zone,
        stay,
        grid: todays.filter((e) => e.when.zone === zone).sort((a, b) => a.when.time.localeCompare(b.when.time) || a.when.at - b.when.at),
        elsewhere: todays.filter((e) => e.when.zone !== zone),
      });
    }
  }
  return { days, byDate: new Map(days.map((d) => [d.date, d])) };
}

/** The day Japlan opens on: today if the trip covers it, else its first day before it, its last after. */
export function openingDate(itinerary: Itinerary, today: string): string | undefined {
  const { days } = itinerary;
  if (days.length === 0) return undefined;
  if (itinerary.byDate.has(today)) return today;
  return today < days[0]!.date ? days[0]!.date : days[days.length - 1]!.date;
}

/** An event's band label when it's in another zone than the grid: "lands SFO 13:35 San Francisco time". */
export function elsewhereLabel(e: PlanEvent): string {
  return `${e.title} · ${e.when.time} ${zoneLabel(e.when.zone)}`;
}

/** "ZIPAIR ZG025", from the file's Airline or the code's first two letters. */
export function flightName(f: Flight): string {
  const airline = f.airline ?? airlines[f.flight.slice(0, 2)];
  return airline ? `${airline} ${f.flight}` : f.flight;
}

/** "Sun 19:55 Japan time": the weekday, the time and the zone of a flight's other end. */
function otherEnd(t: LocalTime): string {
  return `${dayLabel(t.date).split(",")[0]} ${t.time} ${zoneLabel(t.zone)}`;
}

function endAfter(time: string, minutes: number): string {
  return timeOf((minutesOf(time) ?? 0) + minutes);
}
