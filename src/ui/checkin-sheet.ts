/**
 * A check-in's sheet (docs/proposals/check-ins.md): where and when, a
 * note, and the way on to its place or the map. It opens right after the
 * flag is tapped, and again from a place's card, a flag on the map or
 * Japlan. Everything saves as you go; there is no Save button.
 */
import { zoneLabel } from "../config/airports.ts";
import type { Place } from "../data/types.ts";
import { formatDistance } from "../geo/distance.ts";
import { placeTitle } from "../journal/checkins.ts";
import type { CheckinRecord } from "../journal/store.ts";
import { dayLabel, localAt, parseLocal } from "../plan/time.ts";

/** Where an unlinked check-in without a spot stands with the location. */
export type Locating = "finding" | "off" | "failed";

export interface CheckinView {
  record: CheckinRecord;
  /** Its place, if it's at one that is still listed. */
  place?: Place;
  /** The area at its spot ("Gion"), for one away from places. */
  area?: string;
  /** The region holding its spot ("Kyoto"). */
  regionLabel?: string;
  /** Known places near its spot to link it to, nearest first; only while it has none. */
  nearby: { place: Place; m: number }[];
  locating?: Locating;
  /** Its photos' ids, in the order they were added. */
  photos: string[];
  /** Photos still being shrunk and saved. */
  adding: number;
  /** Not saved yet (Jerry, 2026-12-10): a check-in made with the flag waits for Save. */
  draft: boolean;
}

export interface CheckinSheetHandlers {
  view(id: string): CheckinView | undefined;
  onTime(id: string, at: number): void;
  onNote(id: string, note: string): void;
  /** A name for a check-in away from places; empty clears it. */
  onName(id: string, name: string): void;
  /** Link to a place, or with undefined unlink (back to its spot). */
  onLink(id: string, placeId: string | undefined): void;
  /** Ask for the location again ("Use my location"). */
  onLocate(id: string): void;
  /** Save a draft: it becomes a check-in. */
  onSave(id: string): void;
  onDelete(id: string): void;
  onPlaceCard(placeId: string): void;
  onShowOnMap(id: string): void;
  /** A photo's thumbnail as a URL an <img> can show. */
  thumbUrl(photoId: string): Promise<string | undefined>;
  /** Photos taken with the Camera button or picked with Photos. */
  onAddPhotos(id: string, files: File[], source: "camera" | "library"): void;
  onOpenPhoto(id: string, photoId: string): void;
}

export interface CheckinSheet {
  /** Fill the sheet for this check-in. */
  show(id: string): void;
  /** Its record changed (a fix arrived, a link): redraw all but what's being typed. */
  refresh(): void;
  /** Write a note still waiting on its pause. */
  flush(): void;
  /** The check-in on show. */
  current(): string | undefined;
  /** Ask before throwing away a draft that has something in it; `discard` runs on yes. */
  askDiscard(discard: () => void): void;
}

/** A pause in typing this long saves the note or the name. */
const SAVE_MS = 500;

/** Save a field as it's typed: after a pause, and when it loses focus. */
function autosave(input: HTMLInputElement | HTMLTextAreaElement, save: (value: string) => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const flush = () => {
    if (timer === undefined) return;
    clearTimeout(timer);
    timer = undefined;
    save(input.value);
  };
  input.addEventListener("input", () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(flush, SAVE_MS);
  });
  input.addEventListener("blur", flush);
  return {
    flush,
    cancel() {
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
    },
    /** Typed but not saved yet: the record's copy is behind the field. */
    pending: () => timer !== undefined,
  };
}

export function mountCheckinSheet(body: HTMLElement, h: CheckinSheetHandlers): CheckinSheet {
  const root = el("div", "checkin");
  body.append(root);

  // Where: a place's name, or for a check-in away from places a name of your own, typed over the heading
  // (Jerry, 2026-12-02); its placeholder is what it's called otherwise ("Near Kiyosumi"). Built once and only
  // shown or hidden, so a save while typing never replaces the field under the thumb.
  const where = el("div", "checkin-where");
  const heading = el("h3");
  const nameInput = document.createElement("input");
  nameInput.type = "text";
  nameInput.className = "checkin-name";
  nameInput.maxLength = 80;
  nameInput.enterKeyHint = "done";
  nameInput.setAttribute("aria-label", "Name this check-in");
  nameInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") nameInput.blur();
  });
  const whereInfo = el("div", "checkin-where-info");
  where.append(heading, nameInput, whereInfo);
  const whenRow = el("label", "checkin-when");
  const whenInput = document.createElement("input");
  whenInput.type = "datetime-local";
  whenInput.className = "checkin-time";
  const zone = el("span", "checkin-zone");
  whenRow.append(el("span", "checkin-label", "When"), whenInput, zone);
  const noteInput = document.createElement("textarea");
  noteInput.className = "checkin-note";
  noteInput.rows = 4;
  noteInput.placeholder = "A note: what you had, who was there, what to remember";
  noteInput.setAttribute("aria-label", "Note");
  const actions = el("div", "checkin-actions");
  const del = button("checkin-delete", "Delete check-in", () => onDeleteTap());

  // Photos: iOS's own camera screen, or its photo picker (several at once). Each button is a label wrapping
  // a hidden file input, the dependable way to open the picker from a tap on iOS.
  const photos = el("div", "checkin-photos");
  const thumbs = el("div", "checkin-thumbs");
  const photoButtons = el("div", "checkin-photo-buttons");
  const picker = (label: string, source: "camera" | "library") => {
    const wrap = el("label", "chip checkin-photo-button");
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/*";
    if (source === "camera") input.setAttribute("capture", "environment");
    else input.multiple = true;
    // Not display:none: a label opens a hidden file input on iOS only while it is still in the layout.
    input.className = "file-input";
    input.addEventListener("change", () => {
      const files = [...(input.files ?? [])];
      input.value = ""; // the same photo can be picked again
      if (id !== undefined && files.length > 0) h.onAddPhotos(id, files, source);
    });
    wrap.append(input, label);
    return wrap;
  };
  photoButtons.append(picker("Camera", "camera"), picker("Photos", "library"));
  photos.append(thumbs, photoButtons);
  // A draft (2026-12-10): Save makes it a check-in; closing throws it away, asking first if it holds anything.
  const save = button("checkin-save", "Save check-in", () => {
    if (id === undefined) return;
    flush();
    h.onSave(id);
  });
  const discardBar = el("div", "checkin-discard");
  discardBar.hidden = true;
  const discardText = el("p", undefined, "Discard this check-in? It isn't saved, so its note and photos go with it.");
  const discardYes = button("checkin-discard-yes", "Discard", () => undefined);
  const discardNo = button("checkin-discard-no", "Keep editing", () => (discardBar.hidden = true));
  const discardButtons = el("div", "checkin-discard-buttons");
  discardButtons.append(discardNo, discardYes);
  discardBar.append(discardText, discardButtons);
  root.append(discardBar, where, whenRow, noteInput, photos, actions, save, del);
  /** The photos the thumbnails were drawn for, so a note's save doesn't redraw them. */
  let thumbsKey = "";

  let id: string | undefined;
  let armed: ReturnType<typeof setTimeout> | undefined;

  const note = autosave(noteInput, (value) => id !== undefined && h.onNote(id, value));
  const name = autosave(nameInput, (value) => id !== undefined && h.onName(id, value));
  const flush = () => {
    note.flush();
    name.flush();
  };

  whenInput.addEventListener("change", () => {
    const v = id && h.view(id);
    if (!v || !whenInput.value) return;
    const t = parseLocal(whenInput.value.replace("T", " ").slice(0, 16), v.record.zone);
    if (t) h.onTime(v.record.id, t.at);
  });

  function onDeleteTap(): void {
    if (id === undefined) return;
    if (armed === undefined) {
      // Two taps, so a stray one never loses a note.
      del.textContent = "Tap again to delete";
      del.classList.add("is-armed");
      armed = setTimeout(disarm, 4000);
      return;
    }
    disarm();
    note.cancel();
    name.cancel();
    h.onDelete(id);
  }
  function disarm(): void {
    if (armed !== undefined) clearTimeout(armed);
    armed = undefined;
    del.textContent = "Delete check-in";
    del.classList.remove("is-armed");
  }

  function refresh(): void {
    const v = id && h.view(id);
    if (!v) return;
    const r = v.record;
    drawWhere(v);

    const local = localAt(r.at, r.zone);
    if (document.activeElement !== whenInput) whenInput.value = `${local.date}T${local.time}`;
    whenInput.setAttribute("aria-label", `When: ${dayLabel(local.date)}, ${local.time}`);
    zone.textContent = zoneLabel(r.zone);
    if (document.activeElement !== noteInput && !note.pending() && noteInput.value !== (r.note ?? "")) noteInput.value = r.note ?? "";
    drawThumbs(v);

    // A draft saves or is thrown away; only a saved check-in leads on to its place or the map, or deletes.
    save.hidden = !v.draft;
    del.hidden = v.draft;
    actions.replaceChildren();
    if (v.draft) return;
    if (v.place) {
      const placeId = v.place.id;
      actions.append(button("checkin-action", "Place card", () => h.onPlaceCard(placeId)));
    }
    if (v.place || r.spot) actions.append(button("checkin-action", "Show on map", () => h.onShowOnMap(r.id)));
  }

  function drawThumbs(v: CheckinView): void {
    const key = `${v.record.id}|${v.photos.join(",")}|${v.adding}`;
    if (key === thumbsKey) return;
    thumbsKey = key;
    thumbs.replaceChildren();
    v.photos.forEach((photoId, i) => {
      const b = button("checkin-thumb", "", () => h.onOpenPhoto(v.record.id, photoId));
      b.setAttribute("aria-label", `Photo ${i + 1} of ${v.photos.length}`);
      const img = el("img");
      img.alt = "";
      img.draggable = false;
      b.append(img);
      void h.thumbUrl(photoId).then((u) => {
        if (u) img.src = u;
      });
      thumbs.append(b);
    });
    for (let i = 0; i < v.adding; i++) thumbs.append(el("span", "checkin-thumb is-adding", "Adding…"));
  }

  function drawWhere(v: CheckinView): void {
    const r = v.record;
    const where = whereInfo;
    where.replaceChildren();
    // A place's check-in has the place's name; any other can be named.
    const named = !r.placeId;
    heading.hidden = named;
    nameInput.hidden = !named;
    if (named) {
      nameInput.placeholder = v.area ? `Near ${v.area}` : v.regionLabel ? `In ${v.regionLabel}` : r.spot ? "Where you were" : "Where you are";
      if (document.activeElement !== nameInput && !name.pending() && nameInput.value !== (r.name ?? "")) nameInput.value = r.name ?? "";
    }
    if (v.place) {
      heading.textContent = placeTitle(v.place);
      const sub = [v.place.area, v.regionLabel].filter(Boolean).join(" · ");
      if (sub) where.append(el("p", "checkin-sub", sub));
      // Linked from the offer: it can go back to being where you stood.
      if (r.spot) where.append(button("checkin-unlink", "Not here", () => h.onLink(r.id, undefined)));
      return;
    }
    if (r.placeId) {
      heading.textContent = "A place no longer listed";
      return;
    }
    if (r.spot) {
      const sub = [r.name && v.area ? `Near ${v.area}` : undefined, `your location to about ${formatDistance(r.spot.accuracy) || `${Math.round(r.spot.accuracy)} m`}`].filter(Boolean).join(" · ");
      where.append(el("p", "checkin-sub", sub.charAt(0).toUpperCase() + sub.slice(1)));
      if (v.nearby.length > 0) {
        const offers = el("div", "checkin-offers");
        offers.append(el("span", "checkin-label", "At one of these?"));
        for (const { place, m } of v.nearby) {
          const b = button("chip checkin-offer", "", () => h.onLink(r.id, place.id));
          b.append(el("span", undefined, placeTitle(place)), el("span", "checkin-offer-m", formatDistance(m)));
          b.setAttribute("aria-label", `At ${placeTitle(place)}, ${formatDistance(m)} away`);
          offers.append(b);
        }
        where.append(offers);
      }
      return;
    }
    const line = el("p", "checkin-sub");
    if (v.locating === "finding") {
      line.textContent = "Finding your location…";
      where.append(line);
      return;
    }
    line.textContent = v.locating === "off" ? "Location is off in Settings, so this check-in has no spot yet." : "Couldn't get your location, so this check-in has no spot yet.";
    where.append(line, button("chip checkin-locate", "Use my location", () => h.onLocate(r.id)));
  }

  return {
    show(next) {
      flush();
      disarm();
      discardBar.hidden = true;
      id = next;
      thumbsKey = "";
      noteInput.value = h.view(next)?.record.note ?? "";
      nameInput.value = h.view(next)?.record.name ?? "";
      refresh();
    },
    refresh,
    flush,
    current: () => id,
    askDiscard(discard) {
      discardYes.onclick = () => {
        discardBar.hidden = true;
        discard();
      };
      discardBar.hidden = false;
      body.scrollTop = 0;
    },
  };
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}

function button(className: string, text: string, onClick: () => void): HTMLButtonElement {
  const b = el("button", className, text || undefined);
  b.type = "button";
  b.addEventListener("click", onClick);
  return b;
}
