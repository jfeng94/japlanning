import type { LayerConfig, Place } from "../data/types.ts";
import type { LatLng } from "../geo/distance.ts";
import { openStatus } from "../hours/open.ts";
import { tag } from "./chips.ts";
import { detailFields, summaryLine, type DetailRow } from "./detail-fields.ts";
import bookmarkIcon from "./icons/bookmark.webp";
import centerIcon from "./icons/center.webp";
import directionsIcon from "./icons/directions.webp";
import linkIcon from "./icons/link.webp";
import copyLinkIcon from "./icons/copy-link.webp";
import starIcon from "./icons/star.webp";
import { googleMapsUrl, linkLabel, shareUrl } from "./links.ts";
import { showToast } from "./toast.ts";

export interface DetailHandlers {
  /** `location.origin`, for share links. */
  origin: string;
  /** Open at's wall-clock moment to evaluate hours at; undefined means now. */
  at?: Date;
  /** The place's city's time zone, for "now". */
  timeZone: string;
  /** Ease the map back to this place (after panning away). */
  onShowOnMap: () => void;
  /** Your check-ins here, newest first, as "Fri, Dec 18 · 07:41", the note's first line and the photos' ids. */
  checkins?: { id: string; when: string; note?: string; photos?: string[] }[];
  onOpenCheckin?: (id: string) => void;
  /** A photo's thumbnail as a URL an <img> can show. */
  thumbUrl?: (photoId: string) => Promise<string | undefined>;
}

const FLAG_TEXT = { approximate: "approximate", unverified: "unverified", unknown: "" } as const;

/** Monotonic token so a slow open-status lookup can't overwrite a newer card. */
let renderToken = 0;

/**
 * The selected place in the panel body: the rating snapshot, the notes,
 * actions, the street-corner essentials (visible at half height), then
 * everything else. The name with its kind, area and distance, Bookmark
 * and Directions live in the panel's header, Back in its footer
 * (renderDetailStrip and the app).
 */
export function renderDetail(body: HTMLElement, place: Place, layer: LayerConfig | undefined, h: DetailHandlers): void {
  const token = ++renderToken;
  const fields = detailFields(place, layer);
  body.replaceChildren();

  // ---- actions (Directions lives in the strip above the card): copy link, website, show on map ----
  const actions = document.createElement("div");
  actions.className = "detail-actions";
  // Share copies the place's link, nothing else: no OS share sheet, no name prefix.
  actions.append(iconButton("Copy link to this place", copyLinkIcon, () => copyToClipboard(shareUrl(place, h.origin), "Link copied")));
  // Always present so the row keeps its shape; greyed and inert when the sheet has no link.
  if (place.link) {
    actions.append(iconAnchor(linkLabel(place.link), linkIcon, place.link));
  } else {
    const none = iconButton("No link in the sheet", linkIcon, () => showToast("No link for this place"));
    none.classList.add("is-disabled");
    none.setAttribute("aria-disabled", "true");
    actions.append(none);
  }
  // Show on map: back to the pin after panning away; the map eases, the card stays.
  actions.append(iconButton("Show on map", centerIcon, h.onShowOnMap));

  // ---- essentials ----
  const essentials = document.createElement("dl");
  essentials.className = "detail-rows detail-essentials";
  for (const row of fields.essentials) {
    const [dt, dd] = rowNodes(row);
    if (row.label === "Address" && place.address) {
      // Tapping the address copies it (the brief's "copy address" use, without a button).
      const address = place.address;
      dd.classList.add("copyable");
      dd.setAttribute("role", "button");
      dd.tabIndex = 0;
      dd.title = "Tap to copy";
      dd.addEventListener("click", () => copyToClipboard(address, "Address copied"));
    }
    essentials.append(dt, dd);
    if (row.label === "Hours" && place.hoursOsm) {
      const status = document.createElement("span");
      status.className = "open-status";
      dd.append(" ", status);
      void openStatus(place.hoursOsm, h.timeZone, h.at, h.at === undefined).then((s) => {
        if (token !== renderToken) return;
        // Just the state ("Open", "Closed today"); the "until 18:00" / "opens 9:00" tail is noise next to the hours.
        status.textContent = s.label.split(" · ")[0] ?? s.label;
        status.dataset["state"] = s.state;
      });
    }
  }

  const chips = document.createElement("div");
  chips.className = "place-chips";
  for (const c of fields.chips) chips.append(tag(c));

  // ---- rating and notes first: the quickest read of what a place is like ----
  if (fields.rating) {
    const r = document.createElement("p");
    r.className = "detail-rating";
    r.textContent = fields.rating.count ? `★ ${fields.rating.value} (${formatCount(fields.rating.count)})` : `★ ${fields.rating.value}`;
    r.title = fields.rating.on ? `Google, as of ${fields.rating.on}` : "Google";
    body.append(r);
  }
  if (fields.notes) {
    const notes = document.createElement("p");
    notes.className = "detail-notes detail-notes--top";
    notes.textContent = fields.notes;
    body.append(notes);
  }

  body.append(actions, essentials);
  if (fields.chips.length > 0) body.append(chips);

  // ---- your check-ins here (docs/proposals/check-ins.md): on this phone only ----
  if (h.checkins && h.checkins.length > 0) {
    const sec = document.createElement("section");
    sec.className = "detail-section detail-checkins";
    const heading = document.createElement("h3");
    heading.textContent = h.checkins.length === 1 ? "Your check-in" : `Your check-ins (${h.checkins.length})`;
    const ul = document.createElement("ul");
    for (const c of h.checkins) {
      const li = document.createElement("li");
      const b = document.createElement("button");
      b.type = "button";
      b.className = "detail-checkin";
      const when = document.createElement("span");
      when.className = "detail-checkin-when";
      when.textContent = c.when;
      b.append(when);
      if (c.note) {
        const n = document.createElement("span");
        n.className = "detail-checkin-note";
        n.textContent = c.note;
        b.append(n);
      }
      if (c.photos && c.photos.length > 0 && h.thumbUrl) {
        // A strip of the first few, filled in as they load; the sheet has them all.
        const strip = document.createElement("span");
        strip.className = "detail-checkin-photos";
        for (const photoId of c.photos.slice(0, 4)) {
          const img = document.createElement("img");
          img.alt = "";
          img.draggable = false;
          void h.thumbUrl(photoId).then((u) => {
            if (u && token === renderToken) img.src = u;
          });
          strip.append(img);
        }
        if (c.photos.length > 4) {
          const more = document.createElement("span");
          more.className = "detail-checkin-more";
          more.textContent = `+${c.photos.length - 4}`;
          strip.append(more);
        }
        b.append(strip);
      }
      b.addEventListener("click", () => h.onOpenCheckin?.(c.id));
      li.append(b);
      ul.append(li);
    }
    sec.append(heading, ul);
    body.append(sec);
  }

  // ---- details (full height) ----
  for (const section of fields.details) {
    const sec = document.createElement("section");
    sec.className = "detail-section";
    if (section.title) {
      const heading = document.createElement("h3");
      heading.textContent = section.title;
      sec.append(heading);
    }
    const notes = section.rows.length === 1 && section.rows[0]!.label === "";
    if (notes) {
      const p = document.createElement("p");
      p.className = "detail-notes";
      p.textContent = section.rows[0]!.value;
      sec.append(p);
    } else {
      const dl = document.createElement("dl");
      dl.className = "detail-rows";
      for (const row of section.rows) dl.append(...rowNodes(row));
      sec.append(dl);
    }
    body.append(sec);
  }
}

export interface DetailStripHandlers {
  isBookmarked: (id: string) => boolean;
  onToggleBookmark: (id: string) => void;
  /** The panel's open/collapse chevron, last in the row (Panel.toggleButton). */
  toggle: HTMLElement;
  /** The place's layer, named under the title when the place has no kinds. */
  layer?: LayerConfig;
  /** The device's position, for "1.2 km away" under the title. */
  from?: LatLng;
}

/**
 * The panel header while a place is selected: Bookmark, then the name
 * (star, brand) with a small line under it on the left; Directions and
 * the panel's chevron on the right. Bookmark sits apart from Directions
 * so neither is tapped for the other (2026-11-10).
 */
export function renderDetailStrip(strip: HTMLElement, place: Place, h: DetailStripHandlers): void {
  strip.replaceChildren();
  // Bookmark: the seal in colour when set, greyscale when not.
  const bookmarked = h.isBookmarked(place.id);
  const bookmark = iconButton(bookmarked ? "Remove bookmark" : "Bookmark this place", bookmarkIcon, () => h.onToggleBookmark(place.id));
  bookmark.className = "icon-button bookmark-button strip-bookmark";
  bookmark.setAttribute("aria-pressed", String(bookmarked));

  const title = document.createElement("h2");
  title.className = "strip-title";
  if (place.starred) {
    const star = document.createElement("img");
    star.className = "row-mark row-mark--star";
    star.src = starIcon;
    star.alt = "Key branch";
    star.title = "Key branch";
    star.draggable = false;
    title.append(star);
  }
  title.append(place.name);

  const head = document.createElement("div");
  head.className = "strip-head";
  head.append(title);
  const line = summaryLine(place, h.layer, h.from);
  if (line) {
    const sub = document.createElement("p");
    sub.className = "strip-sub";
    sub.textContent = line;
    head.append(sub);
  }

  const lead = document.createElement("div");
  lead.className = "strip-lead";
  lead.append(bookmark, head);

  const actions = document.createElement("div");
  actions.className = "strip-actions";
  const directions = iconAnchor("Open in Google Maps", directionsIcon, googleMapsUrl(place));
  directions.className = "icon-button";
  actions.append(directions, h.toggle);
  strip.append(lead, actions);
}

function rowNodes(row: DetailRow): [HTMLElement, HTMLElement] {
  const dt = document.createElement("dt");
  dt.textContent = row.label;
  const dd = document.createElement("dd");
  dd.textContent = row.value;
  if (row.flag) {
    dd.dataset["flag"] = row.flag;
    const text = FLAG_TEXT[row.flag];
    if (text) dd.append(" ", tag(text, "tag tag--flag"));
  }
  return [dt, dd];
}

/** "1173" → "1,173" for the review count. */
function formatCount(raw: string): string {
  const n = Number(raw);
  return Number.isFinite(n) ? n.toLocaleString("en-US") : raw;
}

function icon(src: string): HTMLImageElement {
  const img = document.createElement("img");
  img.src = src;
  img.alt = "";
  img.draggable = false;
  return img;
}

export function iconButton(label: string, src: string, onClick: () => void): HTMLButtonElement {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "icon-button icon-button--action";
  b.setAttribute("aria-label", label);
  b.title = label;
  b.append(icon(src));
  b.addEventListener("click", onClick);
  return b;
}

export function iconAnchor(label: string, src: string, href: string): HTMLAnchorElement {
  const a = document.createElement("a");
  a.className = "icon-button icon-button--action";
  a.setAttribute("aria-label", label);
  a.title = label;
  a.href = href;
  a.target = "_blank";
  a.rel = "noopener";
  a.append(icon(src));
  return a;
}

/**
 * Clipboard writes need HTTPS and must start inside the tap handler;
 * iOS refuses them after an await, so nothing is awaited before this call.
 */
function copyToClipboard(text: string, done: string): void {
  if (!navigator.clipboard?.writeText) {
    showToast("Clipboard unavailable");
    return;
  }
  navigator.clipboard.writeText(text).then(
    () => showToast(done),
    () => showToast("Couldn't copy"),
  );
}

