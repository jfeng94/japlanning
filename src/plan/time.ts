/**
 * Wall-clock times in a named zone, for Japlan (docs/proposals/m8b-day-timetable.md).
 * Each event is kept as the date and time printed on its booking, in the zone where it
 * happens, plus the instant that is, so events in different zones can be ordered and a
 * flight's duration measured. Intl does the zone arithmetic, so it's right wherever the
 * phone is (gotcha 1).
 */

/** A booking's local date and time, its zone, and the instant (ms since the epoch). */
export interface LocalTime {
  /** YYYY-MM-DD, in `zone`. */
  date: string;
  /** HH:MM, 24-hour, in `zone`. */
  time: string;
  zone: string;
  at: number;
}

const DATE_TIME = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})$/;
const TIME = /^(\d{1,2}):(\d{2})$/;

const formatters = new Map<string, Intl.DateTimeFormat>();
function formatter(zone: string): Intl.DateTimeFormat {
  let f = formatters.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    formatters.set(zone, f);
  }
  return f;
}

/** The wall-clock fields `zone` shows at `instant`. */
function fieldsAt(zone: string, instant: number): { y: number; mo: number; d: number; h: number; mi: number; s: number } {
  const parts = formatter(zone).formatToParts(new Date(instant));
  const get = (type: string) => Number(parts.find((p) => p.type === type)!.value);
  return { y: get("year"), mo: get("month"), d: get("day"), h: get("hour") % 24, mi: get("minute"), s: get("second") };
}

/** Minutes `zone` is ahead of UTC at `instant` (Tokyo: 540; San Francisco in December: -480). */
export function zoneOffset(zone: string, instant: number): number {
  const f = fieldsAt(zone, instant);
  return (Date.UTC(f.y, f.mo - 1, f.d, f.h, f.mi, f.s) - Math.floor(instant / 1000) * 1000) / 60_000;
}

/** True if `zone` is a zone this browser knows. */
export function isZone(zone: string): boolean {
  try {
    formatter(zone);
    return true;
  } catch {
    return false;
  }
}

/** "2026-12-12 15:35" in `zone`, or undefined if it isn't a real date and time. */
export function parseLocal(text: string, zone: string): LocalTime | undefined {
  const m = DATE_TIME.exec(text.trim());
  if (!m) return undefined;
  const [y, mo, d, h, mi] = m.slice(1).map(Number) as [number, number, number, number, number];
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59) return undefined;
  const naive = Date.UTC(y, mo - 1, d, h, mi);
  if (new Date(naive).getUTCDate() !== d) return undefined; // Feb 30 and friends
  // The offset at the guess, then again at the corrected instant, settles daylight-saving edges.
  let at = naive - zoneOffset(zone, naive) * 60_000;
  at = naive - zoneOffset(zone, at) * 60_000;
  return { date: `${m[1]}-${m[2]}-${m[3]}`, time: `${pad(h)}:${pad(mi)}`, zone, at };
}

/** The local date and time in `zone` at `instant`. */
export function localAt(instant: number, zone: string): LocalTime {
  const f = fieldsAt(zone, instant);
  return { date: `${f.y}-${pad(f.mo)}-${pad(f.d)}`, time: `${pad(f.h)}:${pad(f.mi)}`, zone, at: instant };
}

/** "HH:MM" as minutes since midnight, or undefined. */
export function minutesOf(time: string): number | undefined {
  const m = TIME.exec(time.trim());
  if (!m) return undefined;
  const h = Number(m[1]);
  const mi = Number(m[2]);
  return h <= 23 && mi <= 59 ? h * 60 + mi : undefined;
}

/** Minutes since midnight as "HH:MM"; 1440 and over read "24:00". */
export function timeOf(minutes: number): string {
  const m = Math.max(0, Math.min(minutes, 1440));
  return `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
}

/** The phone's own date today, YYYY-MM-DD: Japlan's "today" (local time, Jerry 2026-12-01). */
export function phoneToday(now: Date = new Date()): string {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** YYYY-MM-DD plus `days`. */
export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const t = new Date(Date.UTC(y, m - 1, d + days));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "Fri, Dec 18" for 2026-12-18, whatever the phone's zone. */
export function dayLabel(date: string): string {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const t = new Date(Date.UTC(y, m - 1, d));
  return `${WEEKDAYS[t.getUTCDay()]}, ${MONTHS[m - 1]} ${d}`;
}

/** "11 h 20 min" for a span in ms. */
export function durationLabel(ms: number): string {
  const total = Math.round(ms / 60_000);
  const h = Math.floor(total / 60);
  const m = total % 60;
  return h === 0 ? `${m} min` : m === 0 ? `${h} h` : `${h} h ${m} min`;
}

function pad(n: number): string {
  return String(n).padStart(2, "0");
}
