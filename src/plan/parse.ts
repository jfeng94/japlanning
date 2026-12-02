/**
 * Japlan's sources (docs/proposals/m8b-day-timetable.md): data/flights.csv,
 * data/plans.csv, and the Check-in and Check-out columns of data/lodging.csv.
 * Like the place files, columns are found by header, and every problem is a
 * warning the snapshot fails on, so a bad row never reaches the site.
 *
 * All public: no names, confirmation codes, prices or allergies go in these
 * files (Jerry, 2026-12-01).
 */
import Papa from "papaparse";
import { airports } from "../config/airports.ts";
import { regionById } from "../config/regions.ts";
import type { Place } from "../data/types.ts";
import { minutesOf, parseLocal, type LocalTime } from "./time.ts";

export interface PlanWarning {
  file: string;
  /** 1-based data row (the header is row 0). */
  row?: number;
  message: string;
}

export interface Flight {
  id: string;
  /** "ZG025". */
  flight: string;
  airline?: string;
  /** IATA codes, each in src/config/airports.ts. */
  from: string;
  to: string;
  departs: LocalTime;
  arrives: LocalTime;
  terminalFrom?: string;
  terminalTo?: string;
  notes?: string;
}

/**
 * What a plan is, from its Kind column (2026-12-02): a reservation (the
 * default, blank), or getting from one place to another, which Japlan draws
 * in the flights' blue.
 */
export type PlanKind = "reservation" | "transit";
const PLAN_KINDS: Record<string, PlanKind> = { reservation: "reservation", transit: "transit" };

/** A reservation or other fixed point at a place. */
export interface Plan {
  id: string;
  kind: PlanKind;
  /** A place's id ("food:163"); its region gives the zone. */
  placeId: string;
  starts: LocalTime;
  /** Minutes since midnight on the start's date; past midnight reads as the end of the day. */
  endMinutes?: number;
  title?: string;
  party?: number;
  notes?: string;
}

/** A hotel stay, from a lodging place's Check-in and Check-out columns. */
export interface Stay {
  placeId: string;
  checkIn: LocalTime;
  checkOut: LocalTime;
}

type Row = Record<string, string | undefined>;

function rows(text: string): { rows: Row[]; fields: string[] } {
  const parsed = Papa.parse<Row>(text.replace(/^﻿/, ""), { header: true, skipEmptyLines: "greedy", transformHeader: (h) => h.trim() });
  return { rows: parsed.data, fields: parsed.meta.fields ?? [] };
}

const cell = (row: Row, column: string): string | undefined => {
  const v = row[column]?.trim();
  return v === undefined || v === "" ? undefined : v;
};

function requireColumns(file: string, fields: string[], columns: string[], warn: (w: PlanWarning) => void): boolean {
  const missing = columns.filter((c) => !fields.includes(c));
  if (missing.length > 0) warn({ file, message: `missing column(s): ${missing.join(", ")}` });
  return missing.length === 0;
}

/** IDs: whole numbers, unique in the file, as in the place files. */
function checkId(file: string, row: Row, i: number, seen: Set<string>, warn: (w: PlanWarning) => void): string | undefined {
  const id = cell(row, "ID");
  if (!id || !/^\d+$/.test(id)) {
    warn({ file, row: i + 1, message: `ID "${id ?? ""}" is not a whole number; row skipped` });
    return undefined;
  }
  if (seen.has(id)) {
    warn({ file, row: i + 1, message: `ID ${id} is repeated; row skipped` });
    return undefined;
  }
  seen.add(id);
  return id;
}

export function parseFlights(text: string): { flights: Flight[]; warnings: PlanWarning[] } {
  const file = "flights.csv";
  const warnings: PlanWarning[] = [];
  const warn = (w: PlanWarning) => warnings.push(w);
  const { rows: data, fields } = rows(text);
  if (!requireColumns(file, fields, ["ID", "Flight", "From", "To", "Departs", "Arrives"], warn)) return { flights: [], warnings };
  const seen = new Set<string>();
  const flights: Flight[] = [];
  data.forEach((row, i) => {
    const id = checkId(file, row, i, seen, warn);
    if (!id) return;
    const at = (message: string) => warn({ file, row: i + 1, message: `${cell(row, "Flight") ?? `ID ${id}`}: ${message}; row skipped` });
    const flight = cell(row, "Flight");
    const from = cell(row, "From")?.toUpperCase();
    const to = cell(row, "To")?.toUpperCase();
    if (!flight) return at("Flight is blank");
    if (!from || !airports[from]) return at(`From "${from ?? ""}" is not in src/config/airports.ts`);
    if (!to || !airports[to]) return at(`To "${to ?? ""}" is not in src/config/airports.ts`);
    const departs = parseLocal(cell(row, "Departs") ?? "", airports[from].zone);
    const arrives = parseLocal(cell(row, "Arrives") ?? "", airports[to].zone);
    if (!departs) return at(`Departs "${cell(row, "Departs") ?? ""}" is not YYYY-MM-DD HH:MM`);
    if (!arrives) return at(`Arrives "${cell(row, "Arrives") ?? ""}" is not YYYY-MM-DD HH:MM`);
    if (arrives.at <= departs.at) return at("lands before it departs (check the dates: each is local to its airport)");
    flights.push({
      id,
      flight: flight.replace(/\s+/g, ""),
      airline: cell(row, "Airline"),
      from,
      to,
      departs,
      arrives,
      terminalFrom: cell(row, "Terminal from"),
      terminalTo: cell(row, "Terminal to"),
      notes: cell(row, "Notes"),
    });
  });
  return { flights, warnings };
}

/** `places` are every place, closed ones included (the snapshot's view); a plan must name an open one. */
export function parsePlans(text: string, places: readonly Place[]): { plans: Plan[]; warnings: PlanWarning[] } {
  const file = "plans.csv";
  const warnings: PlanWarning[] = [];
  const warn = (w: PlanWarning) => warnings.push(w);
  const { rows: data, fields } = rows(text);
  if (!requireColumns(file, fields, ["ID", "Place", "Starts"], warn)) return { plans: [], warnings };
  const byId = new Map(places.map((p) => [p.id, p]));
  const seen = new Set<string>();
  const plans: Plan[] = [];
  data.forEach((row, i) => {
    const id = checkId(file, row, i, seen, warn);
    if (!id) return;
    const at = (message: string) => warn({ file, row: i + 1, message: `plan ${id}: ${message}; row skipped` });
    const placeId = cell(row, "Place");
    const place = placeId ? byId.get(placeId) : undefined;
    if (!placeId || !place) return at(`Place "${placeId ?? ""}" is not a place's id (like food:163)`);
    if (place.closed) return at(`${place.name} is marked Permanently closed`);
    const starts = parseLocal(cell(row, "Starts") ?? "", regionById(place.region).timeZone);
    if (!starts) return at(`Starts "${cell(row, "Starts") ?? ""}" is not YYYY-MM-DD HH:MM`);
    let endMinutes: number | undefined;
    const ends = cell(row, "Ends");
    if (ends) {
      endMinutes = minutesOf(ends);
      if (endMinutes === undefined || endMinutes <= minutesOf(starts.time)!) return at(`Ends "${ends}" is not an HH:MM after Starts`);
    }
    const partyText = cell(row, "Party");
    const party = partyText ? Number(partyText) : undefined;
    if (party !== undefined && !(Number.isInteger(party) && party > 0)) return at(`Party "${partyText}" is not a number of people`);
    const kindText = cell(row, "Kind");
    const kind = kindText ? PLAN_KINDS[kindText.toLowerCase()] : "reservation";
    if (!kind) return at(`Kind "${kindText}" is not Reservation or Transit`);
    plans.push({ id, kind, placeId, starts, endMinutes, title: cell(row, "Title"), party, notes: cell(row, "Notes") });
  });
  return { plans, warnings };
}

/** Lodging places with both Check-in and Check-out; one with only one, or with them out of order, warns. */
export function staysFrom(places: readonly Place[]): { stays: Stay[]; warnings: PlanWarning[] } {
  const file = "lodging.csv";
  const warnings: PlanWarning[] = [];
  const stays: Stay[] = [];
  for (const p of places) {
    if (p.layerId !== "lodging" || p.closed) continue;
    const inText = p.extra["Check-in"];
    const outText = p.extra["Check-out"];
    if (!inText && !outText) continue;
    const zone = regionById(p.region).timeZone;
    const checkIn = inText ? parseLocal(inText, zone) : undefined;
    const checkOut = outText ? parseLocal(outText, zone) : undefined;
    const message = !checkIn
      ? `Check-in "${inText ?? ""}" is not YYYY-MM-DD HH:MM`
      : !checkOut
        ? `Check-out "${outText ?? ""}" is not YYYY-MM-DD HH:MM`
        : checkOut.at <= checkIn.at
          ? "Check-out is not after Check-in"
          : undefined;
    if (message) warnings.push({ file, message: `${p.name}: ${message}; stay left out` });
    else stays.push({ placeId: p.id, checkIn: checkIn!, checkOut: checkOut! });
  }
  return { stays, warnings };
}
