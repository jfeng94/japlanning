/**
 * Japlan, the day timetable (M8b, docs/proposals/m8b-day-timetable.md): one
 * day at a time, like a calendar app's day view. The date with ‹ › and
 * Today; a band for where we sleep that night and for events in another
 * time zone; an hour grid of timed blocks in the day's own local time.
 * Tapping an event opens its info card here, with buttons on to the
 * place's card or the map (Jerry, 2026-12-01), so a quick look never
 * leaves the calendar.
 */
import { zoneLabel, airports } from "../config/airports.ts";
import type { Place } from "../data/types.ts";
import { elsewhereLabel, flightName, openingDate, type Day, type Itinerary, type PlanEvent } from "../plan/days.ts";
import type { Flight, Stay } from "../plan/parse.ts";
import { addDays, dayLabel, durationLabel, localAt, minutesOf, phoneToday, type LocalTime } from "../plan/time.ts";
import checkinIcon from "./icons/checkin.webp";

export interface JaplanSource {
  itinerary: Itinerary;
  place(id: string): Place | undefined;
}

export interface JaplanHandlers {
  /** The current itinerary, with or without your check-ins, or undefined while nothing has loaded. */
  source(withCheckins: boolean): JaplanSource | undefined;
  /** A check-in's block was tapped: its own sheet is its card (docs/proposals/check-ins.md). */
  onCheckin(checkinId: string): void;
  /** Leave Japlan for the place's card. */
  onPlaceCard(placeId: string): void;
  /** Leave Japlan for the place on the map. */
  onShowOnMap(placeId: string): void;
  /** The sheet's head button: Back to the day while a card is open (`back`), else close. */
  setBack(back: (() => void) | undefined, label?: string): void;
}

export interface Japlan {
  /** Draw the current day (the sheet opened, or the data changed). */
  render(): void;
}

/** Height of one hour on the grid, in px. */
const HOUR = 56;
/** The shortest a block is drawn, in minutes, so its text fits. */
const MIN_BLOCK = 40;

type Card = { kind: "event"; event: PlanEvent } | { kind: "stay"; stay: Stay };

/** The day as an hour grid, or as a short list of its events (Jerry, 2026-12-01); remembered on the device. */
type View = "hours" | "list";
const VIEW_KEY = "japlan-view";

function readView(): View {
  try {
    return localStorage.getItem(VIEW_KEY) === "list" ? "list" : "hours";
  } catch {
    return "hours";
  }
}

function saveView(view: View): void {
  try {
    localStorage.setItem(VIEW_KEY, view);
  } catch {
    /* private mode: the choice lasts this session */
  }
}

/** Check-ins shown among the plans, or hidden to see only what was booked (Jerry, 2026-12-01); remembered. */
const CHECKINS_KEY = "japlan-checkins";

function readCheckinsShown(): boolean {
  try {
    return localStorage.getItem(CHECKINS_KEY) !== "hidden";
  } catch {
    return true;
  }
}

function saveCheckinsShown(shown: boolean): void {
  try {
    localStorage.setItem(CHECKINS_KEY, shown ? "shown" : "hidden");
  } catch {
    /* private mode: the choice lasts this session */
  }
}

const LIST_ICON = `<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4.5" cy="6" r="1" fill="currentColor"/><circle cx="4.5" cy="12" r="1" fill="currentColor"/><circle cx="4.5" cy="18" r="1" fill="currentColor"/></svg>`;
const HOURS_ICON = `<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="3.5" y="3.5" width="17" height="17" rx="2"/><path d="M3.5 9h17M3.5 14.5h17M8.5 3.5v17"/></svg>`;

export function mountJaplan(body: HTMLElement, h: JaplanHandlers): Japlan {
  const root = document.createElement("div");
  root.className = "japlan";
  body.append(root);
  // The date and its tools sit in a footer under the scroll, in thumb's reach (Jerry, 2026-12-03), outside the
  // body so they stay put while the hours scroll; hidden while an event's card is open, which has Back.
  const foot = document.createElement("div");
  foot.className = "japlan-foot";
  foot.hidden = true;
  body.parentElement?.append(foot);

  /** The day on show, kept across opens so the sheet comes back where it was. */
  let date: string | undefined;
  let card: Card | undefined;
  let view: View = readView();
  let checkinsShown = readCheckinsShown();
  const source = () => h.source(checkinsShown);
  /** An event's tap: a check-in opens its own sheet, anything else its card here. */
  const tap = (event: PlanEvent) => (event.checkinId ? h.onCheckin(event.checkinId) : openCard({ kind: "event", event }));

  // Swipe left for the next day, right for the previous; on a card, right goes back to the day.
  // Only a clearly sideways, quick stroke counts, so scrolling the hours never changes the day.
  let touch: { x: number; y: number; t: number } | undefined;
  body.addEventListener(
    "touchstart",
    (e) => {
      const t = e.touches[0];
      touch = e.touches.length === 1 && t ? { x: t.clientX, y: t.clientY, t: Date.now() } : undefined;
    },
    { passive: true },
  );
  body.addEventListener(
    "touchend",
    (e) => {
      const start = touch;
      touch = undefined;
      const t = e.changedTouches[0];
      if (!start || !t) return;
      const dx = t.clientX - start.x;
      const dy = t.clientY - start.y;
      if (Math.abs(dx) < 60 || Math.abs(dx) < 1.5 * Math.abs(dy) || Date.now() - start.t > 1000) return;
      if (card) {
        if (dx > 0) backToDay();
        return;
      }
      step(dx < 0 ? 1 : -1);
    },
    { passive: true },
  );

  /** One day on or back, within the trip, sliding in from the side it comes from. */
  function step(delta: 1 | -1): void {
    const itinerary = source()?.itinerary;
    if (!itinerary || !date) return;
    const to = addDays(date, delta);
    if (!itinerary.byDate.has(to)) return;
    go(to);
    root.classList.remove("slide-next", "slide-prev");
    void root.offsetWidth; // restart the animation
    root.classList.add(delta > 0 ? "slide-next" : "slide-prev");
  }

  function backToDay(): void {
    card = undefined;
    render();
    scrollToFirst();
  }

  function render(): void {
    const src = source();
    root.replaceChildren();
    foot.replaceChildren();
    foot.hidden = true;
    if (!src || src.itinerary.days.length === 0) {
      h.setBack(undefined);
      root.append(note(src ? "No plans yet. Flights, reservations, hotel stays and your check-ins show here." : "Loading…"));
      return;
    }
    const { itinerary } = src;
    if (date === undefined || !itinerary.byDate.has(date)) date = openingDate(itinerary, phoneToday());
    const day = itinerary.byDate.get(date!)!;
    if (card) {
      h.setBack(backToDay, `Back to ${dayLabel(day.date)}`);
      renderCard(src, card);
    } else {
      h.setBack(undefined);
      renderDay(src, day);
    }
  }

  function go(to: string | undefined): void {
    if (!to) return;
    date = to;
    card = undefined;
    render();
    scrollToFirst();
  }

  function renderDay(src: JaplanSource, day: Day): void {
    const { itinerary } = src;
    const first = itinerary.days[0]!.date;
    const last = itinerary.days[itinerary.days.length - 1]!.date;

    const nav = el("div", "japlan-nav");
    const prev = button("japlan-step", "‹", "Previous day", () => step(-1));
    const next = button("japlan-step", "›", "Next day", () => step(1));
    prev.disabled = day.date <= first;
    next.disabled = day.date >= last;
    const title = el("div", "japlan-date");
    title.append(el("strong", undefined, dayLabel(day.date)), el("span", undefined, day.zone ? zoneLabel(day.zone) : ""));
    const today = button("chip japlan-today", "Today", "Go to today", () => go(openingDate(itinerary, phoneToday())));
    const toggle = button("japlan-view", "", view === "list" ? "Show by the hour" : "Show as a list", () => {
      view = view === "list" ? "hours" : "list";
      saveView(view);
      render();
      scrollToFirst();
    });
    toggle.innerHTML = view === "list" ? HOURS_ICON : LIST_ICON;
    toggle.setAttribute("aria-pressed", String(view === "list"));
    const checkins = button("japlan-view japlan-checkins", "", checkinsShown ? "Hide check-ins" : "Show check-ins", () => {
      checkinsShown = !checkinsShown;
      saveCheckinsShown(checkinsShown);
      render();
      scrollToFirst();
    });
    const flag = el("img");
    flag.src = checkinIcon;
    flag.alt = "";
    flag.draggable = false;
    checkins.append(flag);
    checkins.setAttribute("aria-pressed", String(checkinsShown));
    nav.append(prev, title, next, today, checkins, toggle);

    const band = el("div", "japlan-band");
    if (day.stay) {
      const stay = day.stay;
      band.append(chip("japlan-chip is-stay", `Night · ${placeLabel(src, stay.placeId)}`, () => openCard({ kind: "stay", stay })));
    }
    for (const e of day.elsewhere) band.append(chip(`japlan-chip is-${e.kind}`, elsewhereLabel(e), () => tap(e)));
    if (!day.stay && day.elsewhere.length === 0 && day.grid.length === 0) band.append(el("span", "japlan-quiet", "Nothing planned"));

    // The date and its tools in the footer; the band stays pinned above the grid as it scrolls.
    foot.append(nav);
    foot.hidden = false;
    if (band.childElementCount > 0) {
      const top = el("div", "japlan-top");
      top.append(band);
      root.append(top);
    }
    root.append(view === "list" ? list(day) : grid(day));
  }

  /** The day's timed events as one row each, in order; on today, a marker where now falls. */
  function list(day: Day): HTMLElement {
    const ol = el("ol", "japlan-list");
    const now = day.zone ? localAt(Date.now(), day.zone) : undefined;
    let nowShown = now?.date !== day.date;
    for (const event of day.grid) {
      if (!nowShown && now && event.when.time > now.time) {
        ol.append(el("li", "japlan-list-now", `Now · ${now.time}`));
        nowShown = true;
      }
      const li = el("li");
      const row = button(`japlan-row is-${event.kind}`, "", `${event.when.time} ${event.title}`, () => tap(event));
      const ends = event.plan?.endMinutes !== undefined ? `–${event.end}` : "";
      const main = el("span", "japlan-row-main");
      main.append(el("span", "japlan-row-title", event.title));
      if (event.detail) main.append(el("span", "japlan-row-detail", event.detail));
      row.append(el("span", "japlan-row-time", `${event.when.time}${ends}`), main);
      if (now && now.date === day.date && event.when.time <= now.time) row.classList.add("is-past");
      li.append(row);
      ol.append(li);
    }
    if (!nowShown && now && day.grid.length > 0) ol.append(el("li", "japlan-list-now", `Now · ${now.time}`));
    return ol;
  }

  function grid(day: Day): HTMLElement {
    const g = el("div", "japlan-grid");
    g.style.height = `${24 * HOUR}px`;
    for (let hr = 0; hr < 24; hr++) {
      const line = el("div", "japlan-hour");
      line.style.top = `${hr * HOUR}px`;
      line.append(el("span", undefined, `${String(hr).padStart(2, "0")}:00`));
      g.append(line);
    }
    for (const { event, column, columns } of layout(day.grid)) {
      const start = minutesOf(event.when.time) ?? 0;
      const end = Math.max(minutesOf(event.end) ?? start, start + MIN_BLOCK);
      const b = button(`japlan-block is-${event.kind}`, "", `${event.when.time} ${event.title}`, () => tap(event));
      b.style.top = `${(start / 60) * HOUR}px`;
      b.style.height = `${((Math.min(end, 1440) - start) / 60) * HOUR - 2}px`;
      b.style.left = `calc(3.2rem + (100% - 3.6rem) * ${column / columns})`;
      b.style.width = `calc((100% - 3.6rem) / ${columns} - 3px)`;
      b.append(el("span", "japlan-block-time", event.when.time), el("span", "japlan-block-title", event.title));
      if (event.detail) b.append(el("span", "japlan-block-detail", event.detail));
      g.append(b);
    }
    // Now, on today's page, in the day's own zone.
    if (day.zone) {
      const now = localAt(Date.now(), day.zone);
      if (now.date === day.date) {
        const line = el("div", "japlan-now");
        line.style.top = `${((minutesOf(now.time) ?? 0) / 60) * HOUR}px`;
        g.append(line);
      }
    }
    return g;
  }

  /** Bring the day's first event (or 08:00) to just under the pinned date and band. */
  function scrollToFirst(): void {
    if (view === "list") {
      body.scrollTop = 0; // a short list starts at the top
      return;
    }
    const g = root.querySelector<HTMLElement>(".japlan-grid");
    // The band pinned above the grid, when the day has one.
    const top = root.querySelector<HTMLElement>(".japlan-top");
    if (!g) return;
    const day = date ? source()?.itinerary.byDate.get(date) : undefined;
    const first = day?.grid[0] ? (minutesOf(day.grid[0].when.time) ?? 480) : 480;
    body.scrollTop = 0;
    // Where the grid starts in the scrolled content, measured rather than assumed (the band's height varies).
    const gridTop = g.getBoundingClientRect().top - body.getBoundingClientRect().top;
    const below = top ? top.getBoundingClientRect().bottom - body.getBoundingClientRect().top : 0;
    body.scrollTop = Math.max(0, gridTop + ((first - 30) / 60) * HOUR - below);
  }

  function openCard(c: Card): void {
    card = c;
    render();
    body.scrollTop = 0;
  }

  function renderCard(src: JaplanSource, c: Card): void {
    const box = el("article", "japlan-card");
    const rows: [string, string][] = [];
    const actions = el("div", "japlan-actions");
    let kind: string;
    let title: string;
    if (c.kind === "event" && c.event.flight) {
      const f = c.event.flight;
      kind = "Flight";
      title = flightName(f);
      rows.push(["Departs", `${when(f.departs)}\n${airportLine(f.from, f.terminalFrom)}`]);
      rows.push(["Arrives", `${when(f.arrives)}\n${airportLine(f.to, f.terminalTo)}`]);
      rows.push(["Flight time", durationLabel(f.arrives.at - f.departs.at)]);
      if (f.notes) rows.push(["Notes", f.notes]);
      actions.append(link("Live status", statusUrl(f)));
    } else {
      const stay = c.kind === "stay" ? c.stay : c.event.stay;
      const placeId = c.kind === "stay" ? c.stay.placeId : c.event.placeId!;
      const place = src.place(placeId);
      if (stay) {
        kind = "Hotel";
        title = placeLabel(src, placeId);
        rows.push(["Check in", when(stay.checkIn)]);
        rows.push(["Check out", when(stay.checkOut)]);
        const nights = Math.round((Date.parse(stay.checkOut.date) - Date.parse(stay.checkIn.date)) / 86_400_000);
        rows.push(["Nights", String(nights)]);
      } else {
        const p = c.kind === "event" ? c.event.plan! : undefined;
        kind = p?.kind === "transit" ? "Transit" : "Reservation";
        title = c.kind === "event" ? c.event.title : placeLabel(src, placeId);
        if (p) {
          rows.push(["When", `${when(p.starts)}${p.endMinutes !== undefined ? ` to ${c.kind === "event" ? c.event.end : ""}` : ""}`]);
          if (p.party) rows.push(["Party", `${p.party} ${p.party === 1 ? "person" : "people"}`]);
          if (p.notes) rows.push(["Notes", p.notes]);
        }
      }
      if (place?.address) rows.push(["Address", `${place.addressApproximate ? "~" : ""}${place.address}`]);
      if (place?.notes) rows.push(["About", place.notes]);
      if (place) {
        actions.append(
          button("japlan-action", "Place card", "Open the place's card", () => h.onPlaceCard(placeId)),
          button("japlan-action", "Show on map", "Show the place on the map", () => h.onShowOnMap(placeId)),
        );
      }
    }
    box.append(el("p", "japlan-kind", kind), el("h3", undefined, title));
    const dl = el("dl");
    for (const [k, v] of rows) dl.append(el("dt", undefined, k), el("dd", undefined, v));
    box.append(dl, actions);
    root.append(box);
  }

  return {
    render() {
      render();
      if (!card) scrollToFirst();
    },
  };
}

/** Columns for overlapping blocks: each event's column and its cluster's width. */
function layout(events: PlanEvent[]): { event: PlanEvent; column: number; columns: number }[] {
  const span = (e: PlanEvent) => {
    const s = minutesOf(e.when.time) ?? 0;
    return [s, Math.max(minutesOf(e.end) ?? s, s + MIN_BLOCK)] as const;
  };
  const out: { event: PlanEvent; column: number; columns: number }[] = [];
  let cluster: typeof out = [];
  let clusterEnd = -1;
  const flush = () => {
    const columns = Math.max(1, ...cluster.map((c) => c.column + 1));
    for (const c of cluster) c.columns = columns;
    out.push(...cluster);
    cluster = [];
  };
  for (const event of events) {
    const [s, e] = span(event);
    if (s >= clusterEnd) {
      flush();
      clusterEnd = -1;
    }
    const busy = new Set(cluster.filter((c) => span(c.event)[1] > s).map((c) => c.column));
    let column = 0;
    while (busy.has(column)) column++;
    cluster.push({ event, column, columns: 1 });
    clusterEnd = Math.max(clusterEnd, e);
  }
  flush();
  return out;
}

function placeLabel(src: JaplanSource, id: string): string {
  const p = src.place(id);
  if (!p) return "A place no longer listed";
  return p.branch ? `${p.name} · ${p.branch}` : p.name;
}

function when(t: LocalTime): string {
  return `${dayLabel(t.date)} · ${t.time} ${zoneLabel(t.zone)}`;
}

function airportLine(code: string, terminal?: string): string {
  return `${code} ${airports[code]?.name ?? ""}${terminal ? `, terminal ${terminal}` : ""}`;
}

/** Google's live status card for the flight number: needs the network, like any link out. */
function statusUrl(f: Flight): string {
  return `https://www.google.com/search?q=${encodeURIComponent(`${f.flight} flight status`)}`;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}

function note(text: string): HTMLElement {
  return el("p", "japlan-note", text);
}

function button(className: string, text: string, label: string, onClick: () => void): HTMLButtonElement {
  const b = el("button", className, text || undefined);
  b.type = "button";
  b.setAttribute("aria-label", label);
  b.addEventListener("click", onClick);
  return b;
}

function chip(className: string, text: string, onClick: () => void): HTMLButtonElement {
  return button(className, text, text, onClick);
}

function link(text: string, href: string): HTMLAnchorElement {
  const a = el("a", "japlan-action", text);
  a.href = href;
  a.target = "_blank";
  a.rel = "noopener";
  return a;
}
