import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { layers } from "../config/layers.ts";
import { regionOptions } from "../config/regions.ts";
import { parseLayerCsv } from "../data/parse.ts";
import type { Place } from "../data/types.ts";
import { buildItinerary, elsewhereLabel, flightName, openingDate } from "./days.ts";
import { parseFlights, parsePlans, staysFrom } from "./parse.ts";
import { addDays, dayLabel, durationLabel, localAt, parseLocal, phoneToday, zoneOffset } from "./time.ts";

const ROOT = path.resolve(import.meta.dirname, "../..");
const read = (file: string) => readFileSync(path.join(ROOT, "data", file), "utf8");
const places: Place[] = layers.flatMap((l) => parseLayerCsv(read(`${l.id}.csv`), l, regionOptions()).places);

describe("time", () => {
  it("reads a booking's wall-clock time in its own zone", () => {
    expect(parseLocal("2026-12-12 15:35", "America/Los_Angeles")!.at).toBe(Date.UTC(2026, 11, 12, 23, 35));
    expect(parseLocal("2026-12-13 19:55", "Asia/Tokyo")!.at).toBe(Date.UTC(2026, 11, 13, 10, 55));
    expect(zoneOffset("Asia/Tokyo", Date.UTC(2026, 11, 13))).toBe(540);
    expect(zoneOffset("America/Los_Angeles", Date.UTC(2026, 11, 13))).toBe(-480);
  });

  it("settles a daylight-saving morning, and refuses dates that don't exist", () => {
    // New York springs forward at 02:00 on 2026-03-08: 03:30 is EDT, UTC-4.
    expect(parseLocal("2026-03-08 03:30", "America/New_York")!.at).toBe(Date.UTC(2026, 2, 8, 7, 30));
    expect(parseLocal("2026-02-30 10:00", "Asia/Tokyo")).toBeUndefined();
    expect(parseLocal("2026/12/12 15:35", "Asia/Tokyo")).toBeUndefined();
    expect(parseLocal("2026-12-12 24:00", "Asia/Tokyo")).toBeUndefined();
  });

  it("goes back from an instant to the local date and time", () => {
    expect(localAt(Date.UTC(2026, 11, 23, 21, 35), "America/Los_Angeles")).toMatchObject({ date: "2026-12-23", time: "13:35" });
    expect(localAt(Date.UTC(2026, 11, 23, 21, 35), "Asia/Tokyo")).toMatchObject({ date: "2026-12-24", time: "06:35" });
  });

  it("labels days and spans", () => {
    expect(dayLabel("2026-12-18")).toBe("Fri, Dec 18");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(durationLabel((11 * 60 + 20) * 60_000)).toBe("11 h 20 min");
    expect(phoneToday(new Date(2026, 11, 13, 1, 0))).toBe("2026-12-13");
  });
});

describe("the data files", () => {
  it("parse with no warnings: Jerry's two flights, fourteen plans, four hotel stays", () => {
    const f = parseFlights(read("flights.csv"));
    const p = parsePlans(read("plans.csv"), places);
    const s = staysFrom(places);
    expect([...f.warnings, ...p.warnings, ...s.warnings]).toEqual([]);
    expect(f.flights.map((x) => `${x.flight} ${x.from}-${x.to}`)).toEqual(["ZG025 SFO-NRT", "ZG026 NRT-SFO"]);
    expect(f.flights.map((x) => durationLabel(x.arrives.at - x.departs.at))).toEqual(["11 h 20 min", "9 h 10 min"]);
    expect(flightName(f.flights[0]!)).toBe("ZIPAIR ZG025");
    expect(p.plans).toHaveLength(14);
    expect(s.stays.map((x) => x.placeId)).toEqual(["lodging:3", "lodging:4", "lodging:5", "lodging:6"]);
  });
});

describe("parse warnings", () => {
  it("flights: an unknown airport, a bad time, landing before departing", () => {
    const csv = [
      "ID,Flight,From,To,Departs,Arrives",
      "1,XX1,SFO,ZZZ,2026-12-12 10:00,2026-12-13 10:00",
      "2,XX2,SFO,NRT,2026-12-12 25:00,2026-12-13 10:00",
      "3,XX3,NRT,SFO,2026-12-23 21:25,2026-12-23 04:00",
      "3,XX4,NRT,SFO,2026-12-23 21:25,2026-12-23 13:35",
    ].join("\n");
    const { flights, warnings } = parseFlights(csv);
    expect(flights).toEqual([]);
    expect(warnings.map((w) => w.row)).toEqual([1, 2, 3, 4]);
  });

  it("plans: a Kind of Transit or Reservation, blank meaning a reservation, anything else refused", () => {
    const csv = ["ID,Place,Kind,Starts", "1,food:163,Transit,2026-12-18 18:30", "2,food:163,,2026-12-18 18:30", "3,food:163,reservation,2026-12-18 18:30", "4,food:163,Taxi,2026-12-18 18:30"].join("\n");
    const { plans, warnings } = parsePlans(csv, places);
    expect(plans.map((p) => p.kind)).toEqual(["transit", "reservation", "reservation"]);
    expect(warnings.map((w) => w.row)).toEqual([4]);
  });

  it("plans: a place that isn't one, a closed one, an end before the start", () => {
    const closed = places.find((p) => p.closed)!;
    const csv = [
      "ID,Place,Starts,Ends,Party",
      "1,food:9999,2026-12-18 18:30,,",
      `2,${closed.id},2026-12-18 18:30,,`,
      "3,food:163,2026-12-18 18:30,17:00,",
      "4,food:163,2026-12-18 18:30,,many",
    ].join("\n");
    const { plans, warnings } = parsePlans(csv, places);
    expect(plans).toEqual([]);
    expect(warnings.map((w) => w.row)).toEqual([1, 2, 3, 4]);
  });
});

describe("the itinerary (docs/proposals/m8b-day-timetable.md)", () => {
  const byId = new Map(places.map((p) => [p.id, p]));
  const it_ = buildItinerary({
    flights: parseFlights(read("flights.csv")).flights,
    plans: parsePlans(read("plans.csv"), places).plans,
    stays: staysFrom(places).stays,
    placeName: (id) => {
      const p = byId.get(id);
      return p && (p.branch ? `${p.name} · ${p.branch}` : p.name);
    },
  });
  const day = (date: string) => it_.byDate.get(date)!;
  const grid = (date: string) => day(date).grid.map((e) => `${e.when.time} ${e.title}`);

  it("covers every day from the first flight to the last, empty ones included", () => {
    expect(it_.days[0]!.date).toBe("2026-12-12");
    expect(it_.days.at(-1)!.date).toBe("2026-12-23");
    expect(it_.days).toHaveLength(12);
  });

  it("Sat Dec 12: San Francisco time, the departure, saying when it lands", () => {
    expect(day("2026-12-12").zone).toBe("America/Los_Angeles");
    expect(grid("2026-12-12")).toEqual(["15:35 ZG025 to Tokyo Narita"]);
    expect(day("2026-12-12").grid[0]!.detail).toBe("lands Sun 19:55 Japan time");
  });

  it("Sun Dec 13: Japan time, check-in and the landing; the night at BOOK HOTEL", () => {
    expect(day("2026-12-13").zone).toBe("Asia/Tokyo");
    expect(day("2026-12-13").stay?.placeId).toBe("lodging:3");
    expect(grid("2026-12-13")).toEqual(["15:00 Check in · BOOK HOTEL · Jimbocho", "19:55 ZG025 from San Francisco"]);
    expect(day("2026-12-13").grid[1]!.detail).toBe("left Sat 15:35 San Francisco time");
  });

  it("Fri Dec 18: both Kishin seatings and dinner at Mashita, in Kyoto", () => {
    expect(day("2026-12-18").stay?.placeId).toBe("lodging:4");
    expect(grid("2026-12-18")).toEqual([
      "07:30 Choshoku Kishin · Kyoto",
      "09:00 Choshoku Kishin · Kyoto",
      "18:30 Oryori Mashita",
    ]);
    expect(day("2026-12-18").grid.map((e) => e.detail)).toEqual(["4 people", "5 people", "9 people"]);
  });

  it("Wed Dec 23: Japan time; the landing in San Francisco goes in the band", () => {
    const d = day("2026-12-23");
    expect(d.zone).toBe("Asia/Tokyo");
    expect(d.stay).toBeUndefined();
    expect(grid("2026-12-23")).toEqual(["11:00 Check out · lyf · Ginza", "21:25 ZG026 to San Francisco"]);
    expect(d.elsewhere.map(elsewhereLabel)).toEqual(["ZG026 from Tokyo Narita · 13:35 San Francisco time"]);
    expect(d.grid[1]!.detail).toBe("lands Wed 13:35 San Francisco time");
  });

  it("Mon Dec 14: coffee at Glitch, then both teamLabs", () => {
    expect(day("2026-12-14").stay?.placeId).toBe("lodging:3");
    expect(day("2026-12-14").grid.map((e) => `${e.when.time}–${e.end} ${e.title}`)).toEqual([
      "08:00–09:00 Coffee at Glitch (optional)",
      "09:30–12:00 teamLab Borderless",
      "15:00–17:00 teamLab Planets TOKYO",
      "19:00–21:00 Yakiniku Ushio · Ginza",
    ]);
  });

  it("the takkyubin sends sit at their hotels, before the bags must go", () => {
    expect(grid("2026-12-15")).toEqual(["09:00 Ship suitcases to Kyoto (takkyubin)", "15:00 Koffee Mameya Kakeru", "20:00 Sushi Eto"]);
    expect(grid("2026-12-20")).toEqual(["10:00 Ship suitcases to lyf Ginza (takkyubin)", "11:00 Check out · Wayfarer Hotel · Shijo", "15:00 Check in · Mizunoto"]);
  });

  it("Wed Dec 16: check out, the trip to Kyoto, check in", () => {
    expect(day("2026-12-16").grid.map((e) => `${e.when.time}–${e.end} ${e.title}`)).toEqual([
      "10:00–10:30 Check out · BOOK HOTEL · Jimbocho",
      "10:30–14:00 Tokyo → Kyoto by subway and Shinkansen",
      "15:00–15:30 Check in · Wayfarer Hotel · Shijo",
    ]);
    // Transit draws in the flights' blue, not the reservations' accent.
    expect(day("2026-12-16").grid.map((e) => e.kind)).toEqual(["check-out", "transit", "check-in"]);
  });

  it("Mon Dec 21: kaiseki dinner at Mizunoto, the night's inn", () => {
    expect(day("2026-12-21").stay?.placeId).toBe("lodging:5");
    expect(day("2026-12-21").grid.map((e) => `${e.when.time}–${e.end} ${e.title} (${e.detail})`)).toEqual(["17:30–19:30 Kaiseki dinner at Mizunoto (8 people)"]);
  });

  it("Thu Dec 17: teamLab Biovortex in the evening, 9 of us", () => {
    expect(day("2026-12-17").grid.map((e) => `${e.when.time}–${e.end} ${e.title} (${e.detail})`)).toEqual(["18:00–20:00 teamLab Biovortex Kyoto (9 people)"]);
  });

  it("a quiet day keeps its night's hotel and nothing else", () => {
    expect(day("2026-12-19").stay?.placeId).toBe("lodging:4");
    expect(day("2026-12-19").grid).toEqual([]);
  });

  it("check-ins join their day at their local time, and can widen the span", () => {
    const withCheckins = buildItinerary({
      flights: parseFlights(read("flights.csv")).flights,
      plans: [],
      stays: staysFrom(places).stays,
      checkins: [
        { id: "a", when: parseLocal("2026-12-18 08:41", "Asia/Tokyo")!, title: "Choshoku Kishin · Kyoto", detail: "the tamagoyaki", placeId: "food:162" },
        { id: "b", when: parseLocal("2026-12-02 12:05", "America/New_York")!, title: "Near Flushing" },
      ],
      placeName: () => undefined,
    });
    const dec18 = withCheckins.byDate.get("2026-12-18")!;
    expect(dec18.grid.map((e) => `${e.when.time} ${e.kind} ${e.title}`)).toEqual(["08:41 checkin Choshoku Kishin · Kyoto"]);
    expect(dec18.grid[0]!.checkinId).toBe("a");
    expect(withCheckins.days[0]!.date).toBe("2026-12-02");
    expect(withCheckins.byDate.get("2026-12-02")!.zone).toBe("America/New_York");
  });

  it("opens on today during the trip, on the first day before it, the last after", () => {
    expect(openingDate(it_, "2026-12-01")).toBe("2026-12-12");
    expect(openingDate(it_, "2026-12-18")).toBe("2026-12-18");
    expect(openingDate(it_, "2027-01-05")).toBe("2026-12-23");
  });
});
