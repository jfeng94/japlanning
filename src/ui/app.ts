import { regionColours, type RegionColours } from "../config/area-colors.ts";
import { layers } from "../config/layers.ts";
import { pinRendererKind } from "../config/map.ts";
import { areasOf, regionById, regions } from "../config/regions.ts";
import { settings, updateSettings, type Settings } from "../config/settings.ts";
import { createBookmarks, idbLegacyBookmarks } from "../data/bookmarks.ts";
import { createIdbJournalStorage, createJournal, type CheckinRecord, type PhotoRecord, type Spot } from "../journal/store.ts";
import { checkinTitle, FRESH_FIX_MS, newCheckinId, noteLine, phoneZone, placesNear, regionAt } from "../journal/checkins.ts";
import { createCheckinFlags } from "../map/checkin-flags.ts";
import { mountCheckinSheet, type CheckinView, type Locating } from "./checkin-sheet.ts";
import { createIdbPhotoBlobs, orphanPhotos, photoFileName, preparePhoto } from "../journal/photos.ts";
import { createBackupSection } from "./backup-section.ts";
import { readExifGps } from "../journal/exif.ts";
import { mountPhotoViewer } from "./photo-viewer.ts";
import { dayLabel, localAt } from "../plan/time.ts";
import { loadAreaShapes, nearestChip, shapesBounds, type AreaShapes } from "../data/area-shapes.ts";
import {
  findStation,
  isStationSelection,
  lineNeighbours,
  loadStations,
  loadTransit,
  STATION_SELECTION,
  stationRegion,
  type StationsFile,
  type TransitData,
} from "../data/transit.ts";
import { TRANSIT_LINES } from "../config/transit.ts";
import { areaAt } from "../data/areas.ts";
import { browserDeps } from "../data/browser.ts";
import { loadAllLayersStaged, loadFileStaged } from "../data/load.ts";
import { buildItinerary } from "../plan/days.ts";
import { parseFlights, parsePlans, staysFrom } from "../plan/parse.ts";
import { mountJaplan, type JaplanSource } from "./japlan.ts";
import type { LoadResult, Place, RegionId } from "../data/types.ts";
import { applyFilters, areaLook, areaScope, areaScopeKey, sinkUnknownHours, tapArea, type ApplyOptions, type AreaLook, type HoursInput } from "../filter/apply.ts";
import { inBbox, sortByDistance } from "../geo/distance.ts";
import { formatRadius } from "../geo/nearby.ts";
import { markFor, type Mark } from "../data/marks.ts";
import { evaluateAll, momentFor, type HoursState } from "../hours/evaluate-all.ts";
import { loadParser, parseWallClock, type OpeningHoursCtor } from "../hours/open.ts";
import { categoriesPresent, defaultState, hasActiveFilters, hasGroupSelection, layersInPlay, layersInRegion, reduce, type FilterState } from "../filter/state.ts";
import { createStore } from "../filter/store.ts";
import { fromSearchParams, toSearchParams, type UrlContext } from "../filter/url.ts";
import { createWatch, permissionState, type LocateError, type Position } from "../geo/locate.ts";
import { basemapUrl, ensureProtocol, mountMap, watchFlavor } from "../map/map.ts";
import { createAreaLayers, type AreaDrawing } from "../map/area-layers.ts";
import { createTransitLayers } from "../map/transit-layers.ts";
import { createNearbyCircle } from "../map/nearby-circle.ts";
import { createIdbBasemapStore, registerStoredBasemaps, unregisterStoredBasemap } from "../offline/basemap.ts";
import { createDownloadManager } from "../offline/downloads.ts";
import { appUsage, formatMb } from "../offline/usage.ts";
import { placesToPins, type PinRenderer } from "../map/pins.ts";
import { createDomPinRenderer } from "../map/pins-dom.ts";
import { createRasterPinRenderer } from "../map/pins-raster.ts";
import { mountFpsMeter } from "./fps-meter.ts";
import { chip } from "./chips.ts";
import { renderDetail, renderDetailStrip } from "./detail.ts";
import { mountDiagnostics } from "./diagnostics.ts";
import { renderAreaPage, renderFiltersPage, renderPageStrip, resetAreaSearch, type FilterPage, type PageContext, type PositionChip } from "./filter-pages.ts";
import { renderFilterSummary } from "./filter-summary.ts";
import { CHEVRON_LEFT, mountHeader, SEARCH_ICON } from "./header.ts";
import areaIcon from "./icons/area.webp";
import filtersIcon from "./icons/filters.webp";
import nextIcon from "./icons/next.webp";
import prevIcon from "./icons/prev.webp";
import { createLinesControl } from "./lines-control.ts";
import { renderList, sortByName } from "./list.ts";
import { renderOfflineSection } from "./offline-section.ts";
import { mountPanel, type PanelHeight } from "./panel.ts";
import { renderSettingsSheet } from "./settings-sheet.ts";
import { createSheet } from "./sheet.ts";
import { renderStationCard, renderStationStrip, type StationCard } from "./station-card.ts";
import { showToast } from "./toast.ts";

const REGION_KEY = "japlanning.region";
const SELECTED_PARAM = "s";
/** How far outside an area a tap on the Area page's map still counts as on it, in screen pixels. */
const AREA_TAP_SLOP_PX = 12;
/** How far from a station's dot or name a tap that missed every pin still opens the station, in screen pixels. */
const STATION_TAP_SLOP_PX = 12;

interface UiState {
  selectedId?: string;
  /** A filter page in the strip. It hides the card, which comes back when the page closes. */
  page?: FilterPage;
}
type UiAction =
  /** Show a card; any page closes. */
  | { type: "select"; id: string }
  | { type: "deselect" }
  | { type: "openPage"; page: FilterPage }
  /** The page closes and the card under it, if any, shows again. */
  | { type: "closePage" }
  /** No page, no card: the list. */
  | { type: "reset" };

function uiReduce(state: UiState, action: UiAction): UiState {
  switch (action.type) {
    case "select":
      return state.selectedId === action.id && state.page === undefined ? state : { selectedId: action.id };
    case "deselect":
      if (state.selectedId === undefined) return state;
      return state.page === undefined ? {} : { page: state.page };
    case "openPage":
      return state.page === action.page ? state : { ...state, page: action.page };
    case "closePage":
      if (state.page === undefined) return state;
      return state.selectedId === undefined ? {} : { selectedId: state.selectedId };
    case "reset":
      return state.selectedId === undefined && state.page === undefined ? state : {};
  }
}

/** Our history entries: a card (s) and/or a filter page (p) over the list, always one entry, so Back means "to the list". */
type HistoryState = { s?: string; p?: FilterPage } | null;

/** What the rest of the page (the service worker's registration) can ask of the app. */
export interface AppHandle {
  /** A new build is waiting: offer it as the header's update button. */
  offerUpdate(apply: () => void): void;
}

export function mountApp(root: HTMLElement): AppHandle {
  const ctx: UrlContext = { regions, layers, defaultRegion: regions[0]!.id };
  const startParams = new URLSearchParams(location.search);
  const filters = createStore(initialState(startParams, ctx), reduce);
  const ui = createStore<UiState, UiAction>({}, uiReduce);
  const journal = createJournal(createIdbJournalStorage());
  const bookmarks = createBookmarks(journal, idbLegacyBookmarks());

  let places: Place[] = [];
  let results: LoadResult[] = [];
  let loading = true;
  /** The list's scroll position, kept while the card is open so Back returns to it. */
  let listScrollTop = 0;
  let shownMode: "list" | "detail" | "page" = "list";
  let shownDetailId: string | undefined;
  /** Set for the one render that returns to the list, so the closed place's row can flash. */
  let flashId: string | undefined;
  /** Where the open card came from: a list row keeps the list's position on return; anything else scrolls to the row. */
  let openedFrom: "list" | "elsewhere" = "list";

  // ---- hours (open now) ----
  const layersWithHours = new Set<string>(layers.filter((l) => l.hasHours).map((l) => l.id));
  let parser: OpeningHoursCtor | undefined;
  let hoursStates: Map<string, HoursState> | undefined;
  let hoursTimer: ReturnType<typeof setInterval> | undefined;

  /** Open at's wall-clock moment, in the city on screen; undefined means now, in each place's own zone. */
  const hoursAt = (state: FilterState): Date | undefined => parseWallClock(state.openAt);
  const zoneOf = (p: Place): string => regionById(p.region).timeZone;
  const hoursInput = (): HoursInput | undefined => (hoursStates ? { states: hoursStates, layersWithHours } : undefined);

  /**
   * Recompute every place's open state (the filter, the card and the
   * closed/unknown marks all read it); load the parser first if needed;
   * keep a minute timer so the marks stay current. Always on, not only
   * while the filter is: the closed mark only has a job when the filter
   * is off.
   */
  function refreshHours(): void {
    const state = filters.get();
    if (!parser) {
      void loadParser().then((p) => {
        parser = p;
        refreshHours();
        render();
      });
      return;
    }
    hoursStates = evaluateAll(parser, places, momentFor(hoursAt(state), zoneOf));
    hoursTimer ??= setInterval(() => {
      refreshHours();
      render();
    }, 60_000);
  }
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      refreshHours();
      render();
    }
  });
  /** A place or station id from the URL to select once its data has loaded. */
  let pendingSelection: string | undefined = startParams.get(SELECTED_PARAM) ?? undefined;
  {
    // A station from the URL belongs to the region its id names (the default region leaves no r= in the URL).
    const start = pendingSelection;
    const region = isStationSelection(start) ? regions.find((r) => r.id === stationRegion(start))?.id : undefined;
    if (region && region !== filters.get().region) filters.dispatch({ type: "setRegion", region });
  }
  let fittedOnce = false;

  // Layout: header row, the map pane filling the rest, the panel over it, sheets over everything.
  root.innerHTML = `
    <main class="panes">
      <section class="map-pane" aria-label="Map"></section>
      <a class="osm-credit" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap</a>
    </main>
  `;
  const diagSheet = createSheet(root, "Diagnostics", () => diagnostics.refreshCapabilities());
  const settingsSheet = createSheet(root, "Settings", () =>
    renderSettingsSheet(settingsSheet.body, {
      onChange: onSettingsChanged,
      onDiagnostics: () => diagSheet.open(),
      renderBackup: (container) => backupSection.render(container),
      renderOffline: (container) =>
        renderOfflineSection(container, {
          regions,
          basemaps,
          downloads,
          urlFor: basemapUrl,
          // Removed: drop the Blob-backed PMTiles, so the region's next tiles come from the maps site.
          onRemoved: (region) => unregisterStoredBasemap(ensureProtocol(), basemapUrl(region)),
          dataSynced: () => {
            if (results.length === 0) return undefined;
            const at = results.map((r) => r.fetchedAt).filter((d): d is Date => d !== undefined).sort((a, b) => b.getTime() - a.getTime())[0];
            return { places: places.length, ...(at ? { at } : {}) };
          },
          buildSha: __BUILD_SHA__,
        }),
    }),
  );
  // Japlan, the day timetable (M8b, docs/proposals/m8b-day-timetable.md): a sheet over everything.
  const japlanSheet = createSheet(root, "Japlan", () => japlan.render());
  japlanSheet.body.parentElement!.classList.add("japlan-sheet");
  const japlan = mountJaplan(japlanSheet.body, {
    source: japlanSource,
    onCheckin: (id) => openCheckin(id, true),
    onPlaceCard: (id) => {
      japlanSheet.close();
      openPlaceById(id);
    },
    setBack: (back, label) => japlanSheet.setBack(back, label),
    onShowOnMap: (id) => {
      japlanSheet.close();
      showPlaceOnMap(id);
    },
  });
  /** Japlan's files as last loaded (data/flights.csv, data/plans.csv); the stays come from the lodging places. */
  const planTexts: { flights?: string; plans?: string } = {};
  let japlanMemo: { key: unknown[]; source: JaplanSource } | undefined;
  function japlanSource(withCheckins: boolean): JaplanSource | undefined {
    if (planTexts.flights === undefined && planTexts.plans === undefined && places.length === 0) return undefined;
    const key = [planTexts.flights, planTexts.plans, places, withCheckins ? checkinsVersion : -1];
    if (japlanMemo && japlanMemo.key.every((k, i) => k === key[i])) return japlanMemo.source;
    const byId = new Map(places.map((p) => [p.id, p]));
    const itinerary = buildItinerary({
      flights: planTexts.flights ? parseFlights(planTexts.flights).flights : [],
      plans: planTexts.plans ? parsePlans(planTexts.plans, places).plans : [],
      stays: staysFrom(places).stays,
      checkins: withCheckins
        ? journal.list("checkin").map((r) => {
            const place = r.placeId ? byId.get(r.placeId) : undefined;
            const n = photosOf(r.id).length;
            const detail = noteLine(r.note) ?? (n > 0 ? `${n} photo${n === 1 ? "" : "s"}` : undefined);
            return { id: r.id, when: localAt(r.at, r.zone), title: titleOf(r, place), detail, placeId: place?.id };
          })
        : [],
      placeName: (id) => {
        const p = byId.get(id);
        return p && (p.branch ? `${p.name} · ${p.branch}` : p.name);
      },
    });
    japlanMemo = { key, source: { itinerary, place: (id) => byId.get(id) } };
    return japlanMemo.source;
  }
  /** Redraw Japlan if it's open (its data changed). */
  function refreshJaplan(): void {
    if (japlanSheet.isOpen()) japlan.render();
  }

  // ---- check-ins (docs/proposals/check-ins.md): kept in the journal, on this phone only ----
  /** Bumped on every check-in change, so Japlan's memo knows to rebuild. */
  let checkinsVersion = 0;
  /** Where each check-in without a spot stands with the location, while this session lasts. */
  const locating = new Map<string, Locating>();
  /**
   * A check-in made with the flag and not saved yet (Jerry, 2026-12-10:
   * "checking in should require a save"). It lives here, with its photos'
   * records, until Save puts them in the journal; closing the sheet throws
   * it away. Its photos' copies are stored as they're added (they're big),
   * and deleted with the draft.
   */
  let draft: { checkin: CheckinRecord; photos: PhotoRecord[] } | undefined;
  const isDraft = (id: string) => draft?.checkin.id === id;
  /** A check-in, saved or the draft. */
  const getCheckin = (id: string): CheckinRecord | undefined => (isDraft(id) ? draft!.checkin : journal.get("checkin", id));
  /** A photo's record, saved or in the draft. */
  const getPhoto = (id: string): PhotoRecord | undefined => draft?.photos.find((p) => p.id === id) ?? journal.get("photo", id);

  const checkinSheet = createSheet(root, "Check-in", undefined, () => {
    checkinPanel.flush();
    // Closed with nothing worth asking about (the guard let it go): the draft goes.
    if (draft) discardDraft();
  });
  checkinSheet.body.parentElement!.classList.add("checkin-sheet");
  // Closing a draft that holds a note, a name or photos asks first.
  checkinSheet.setCloseGuard(() => {
    checkinPanel.flush();
    const d = draft;
    if (!d || (!d.checkin.note && !d.checkin.name && d.photos.length === 0 && (adding.get(d.checkin.id) ?? 0) === 0)) return true;
    checkinPanel.askDiscard(() => {
      discardDraft();
      checkinSheet.close();
    });
    return false;
  });
  const checkinPanel = mountCheckinSheet(checkinSheet.body, {
    view: checkinView,
    onTime: (id, at) => updateCheckin(id, { at }),
    onNote: (id, text) => updateCheckin(id, { note: text.trim() === "" ? undefined : text }),
    onName: (id, text) => updateCheckin(id, { name: text.trim() === "" ? undefined : text.trim() }),
    onLink(id, placeId) {
      const place = placeId ? places.find((p) => p.id === placeId) : undefined;
      const spot = getCheckin(id)?.spot;
      updateCheckin(id, place ? { placeId: place.id, zone: zoneOf(place) } : { placeId: undefined, zone: spotZone(spot) });
    },
    onLocate: (id) => locateCheckin(id, true),
    onSave(id) {
      const d = draft;
      if (!d || d.checkin.id !== id) return;
      draft = undefined;
      const { changedAt: _c, ...checkin } = d.checkin;
      journal.put(checkin);
      for (const { changedAt: _p, ...photo } of d.photos) journal.put(photo);
      checkinSheet.close();
      const place = checkin.placeId ? places.find((p) => p.id === checkin.placeId) : undefined;
      showToast(place ? `Checked in at ${place.name}` : "Checked in");
    },
    onDelete(id) {
      for (const photoId of photosOf(id)) deletePhoto(photoId);
      journal.remove("checkin", id);
      checkinSheet.close();
      showToast("Check-in deleted");
    },
    thumbUrl,
    onAddPhotos: (id, files, source) => void addPhotos(id, files, source),
    onOpenPhoto: (id, photoId) => {
      const ids = photosOf(id);
      photoViewer.open(ids, Math.max(0, ids.indexOf(photoId)));
    },
    onPlaceCard(placeId) {
      checkinSheet.close();
      openPlaceById(placeId);
    },
    onShowOnMap(id) {
      const r = getCheckin(id);
      checkinSheet.close();
      if (!r) return;
      const place = r.placeId ? places.find((p) => p.id === r.placeId) : undefined;
      if (place) return showPlaceOnMap(place.id);
      const spot = r.spot;
      if (!spot) return;
      const go = () => {
        if (regionAt(spot, regions)?.id !== filters.get().region) {
          const region = regionAt(spot, regions);
          if (region) filters.dispatch({ type: "setRegion", region: region.id });
        }
        panel.setHeight("strip");
        view.focus(spot.lng, spot.lat, 16);
      };
      // An open card closes first (through history, so a moment later), then the map moves.
      if (ui.get().selectedId !== undefined) {
        deselect();
        setTimeout(go, 150);
      } else go();
    },
  });

  // ---- check-in photos (step 3): three copies each in their own database, the record in the journal ----
  const photoBlobs = createIdbPhotoBlobs();
  /** Thumbnail URLs made so far, kept for the session (a few dozen KB each). */
  const thumbUrls = new Map<string, Promise<string | undefined>>();
  /** Photos being shrunk and saved, by check-in. */
  const adding = new Map<string, number>();
  const photoViewer = mountPhotoViewer(root, {
    load: (id, variant) => photoBlobs.get(id, variant),
    fileName(id) {
      const p = getPhoto(id);
      return p ? photoName(p) : `japlan-${id}.jpg`;
    },
    onDelete(id) {
      deletePhoto(id);
      showToast("Photo deleted");
    },
  });

  /** A check-in's live photos' ids (the draft's, for the draft), in the order they were added. */
  function photosOf(checkinId: string): string[] {
    return (isDraft(checkinId) ? draft!.photos : journal.list("photo").filter((p) => p.checkinId === checkinId))
      .slice()
      .sort((a, b) => a.addedAt - b.addedAt || a.id.localeCompare(b.id))
      .map((p) => p.id);
  }

  /** Throw the draft away, with its photos' stored copies. */
  function discardDraft(): void {
    const d = draft;
    draft = undefined;
    if (!d) return;
    for (const p of d.photos) dropPhotoCopies(p.id);
  }

  function thumbUrl(photoId: string): Promise<string | undefined> {
    let u = thumbUrls.get(photoId);
    if (!u) {
      u = photoBlobs.get(photoId, "thumb").then(
        (b) => (b ? URL.createObjectURL(b) : undefined),
        () => undefined,
      );
      thumbUrls.set(photoId, u);
      // Not there (yet: a restore may bring it): ask again next time.
      void u.then((url) => url === undefined && thumbUrls.get(photoId) === u && thumbUrls.delete(photoId));
    }
    return u;
  }

  /** A photo's name outside the app: its check-in's local date and time, and a short id. */
  function photoName(p: PhotoRecord): string {
    const c = getCheckin(p.checkinId) ?? journal.dump().find((r) => r.kind === "checkin" && r.id === p.checkinId);
    return c && c.kind === "checkin" && !c.deleted ? photoFileName(p.id, c.at, c.zone, p.type) : photoFileName(p.id, p.addedAt, phoneZone(), p.type);
  }

  // Copies of photos from a draft the app closed on (never saved or thrown away) are deleted at launch. Only once the
  // journal has loaded something: a failed load is empty, and must never read as "no photo is known".
  void journal.ready.then(async () => {
    const records = journal.dump();
    if (records.length === 0) return;
    const known = new Set(records.filter((r) => r.kind === "photo").map((r) => r.id));
    for (const p of draft?.photos ?? []) known.add(p.id);
    for (const id of orphanPhotos(await photoBlobs.ids(), known)) await photoBlobs.remove(id);
  }).catch((e: unknown) => console.warn("photo cleanup failed", e));

  // Settings → Backup (step 4): to Files through the share sheet, and back.
  const backupSection = createBackupSection({
    journal,
    blobs: photoBlobs,
    nameOf: photoName,
    prepare: preparePhoto,
    onRestored: () => {
      thumbUrls.clear();
      checkinsVersion++;
      render();
      refreshJaplan();
    },
  });

  function deletePhoto(photoId: string): void {
    if (draft?.photos.some((p) => p.id === photoId)) {
      draft.photos = draft.photos.filter((p) => p.id !== photoId);
      checkinPanel.refresh();
    } else {
      journal.remove("photo", photoId);
    }
    dropPhotoCopies(photoId);
  }

  function dropPhotoCopies(photoId: string): void {
    void photoBlobs.remove(photoId).catch((e: unknown) => console.warn("photo delete failed", e));
    void thumbUrls.get(photoId)?.then((u) => u && URL.revokeObjectURL(u));
    thumbUrls.delete(photoId);
  }

  /**
   * Shrink and keep each photo, one at a time (a 12-megapixel decode is
   * about 50 MB of memory). A camera photo takes the phone's position; a
   * picked one its own GPS tag, if iOS left it in.
   */
  async function addPhotos(checkinId: string, files: File[], source: "camera" | "library"): Promise<void> {
    adding.set(checkinId, (adding.get(checkinId) ?? 0) + files.length);
    checkinPanel.refresh();
    void navigator.storage?.persist?.().catch(() => undefined);
    let failed = 0;
    for (const file of files) {
      try {
        const prepared = await preparePhoto(file);
        const gps = source === "library" ? await readExifGps(file) : undefined;
        const id = newCheckinId();
        await photoBlobs.put(id, "full", prepared.full);
        await photoBlobs.put(id, "display", prepared.display);
        await photoBlobs.put(id, "thumb", prepared.thumb);
        const photo = {
          kind: "photo" as const,
          id,
          checkinId,
          addedAt: Date.now(),
          source,
          width: prepared.width,
          height: prepared.height,
          type: prepared.full.type || "image/jpeg",
          bytes: prepared.full.size + prepared.display.size + prepared.thumb.size,
          ...(gps ? { spot: { lat: gps.lat, lng: gps.lng, accuracy: Math.round(gps.accuracy ?? 20) } } : {}),
        };
        if (isDraft(checkinId)) draft!.photos.push({ ...photo, changedAt: Date.now() });
        else if (journal.get("checkin", checkinId)) journal.put(photo);
        // The draft was thrown away while this one was being shrunk: its copies go too.
        else dropPhotoCopies(id);
        if (source === "camera") {
          spotForPhoto(id);
          offerSaveToPhotos(prepared.full, id);
        }
      } catch (e) {
        console.warn("photo failed", e);
        failed++;
      } finally {
        adding.set(checkinId, (adding.get(checkinId) ?? 1) - 1);
        checkinPanel.refresh();
      }
    }
    if (failed > 0) showToast(failed === 1 ? "Couldn't add a photo" : `Couldn't add ${failed} photos`, 3000);
  }

  /**
   * A Camera-button photo lives only in the app until it's backed up, so
   * offer a copy to the camera roll (and with it iCloud Photos) right away:
   * the toast's tap opens the share sheet, whose Save Image does it.
   */
  function offerSaveToPhotos(full: Blob, photoId: string): void {
    const p = getPhoto(photoId);
    if (!p || typeof navigator.canShare !== "function") return;
    const file = new File([full], photoName(p), { type: full.type || "image/jpeg" });
    if (!navigator.canShare({ files: [file] })) return;
    showToast("Photo added. Tap to save a copy to Photos.", 6000, {
      onClick: () => void navigator.share({ files: [file] }).catch(() => undefined),
    });
  }

  /** Where a camera photo was taken: the phone's position now (a fix under two minutes old, else a new one). */
  function spotForPhoto(photoId: string): void {
    const apply = (p: Spot) => {
      const spot = { lat: p.lat, lng: p.lng, accuracy: Math.round(p.accuracy) };
      const inDraft = draft?.photos.find((x) => x.id === photoId);
      if (inDraft) inDraft.spot = spot;
      const photo = inDraft ?? journal.patch("photo", photoId, { spot });
      // A check-in still without a spot (no fix at the time) takes its first photo's.
      const c = photo && getCheckin(photo.checkinId);
      if (c && !c.placeId && !c.spot) setSpot(c.id, spot);
    };
    const fresh = position && Date.now() - position.at < 2 * 60_000 ? position : undefined;
    if (fresh) return apply(fresh);
    if (!settings().location || !navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition(
      (p) => apply({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }),
      () => undefined,
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 60_000 },
    );
  }

  /**
   * The header's flag: with a place's card open, check in there; otherwise
   * where you are, from the last fix if it's recent, else a new one.
   */
  function checkIn(): void {
    const { selectedId, page } = ui.get();
    const place = page === undefined && selectedId && !isStationSelection(selectedId) ? places.find((p) => p.id === selectedId) : undefined;
    const now = Date.now();
    const id = newCheckinId();
    // A draft until Save (2026-12-10); a draft still open is replaced (its sheet was open, so this can't happen from a tap).
    discardDraft();
    draft = { checkin: { kind: "checkin", id, changedAt: now, at: now, createdAt: now, zone: place ? zoneOf(place) : phoneZone(), ...(place ? { placeId: place.id } : {}) }, photos: [] };
    // Ask once more that WebKit keep the app's storage (M7 asks before the first map download).
    void navigator.storage?.persist?.().catch(() => undefined);
    if (!place) locateCheckin(id, false);
    openCheckin(id);
  }

  function openCheckin(id: string, fromJaplan = false): void {
    checkinSheet.setTitle(isDraft(id) ? "New check-in" : "Check-in");
    checkinPanel.show(id);
    // From Japlan, the head button goes back to the day it came from.
    checkinSheet.setBack(
      fromJaplan
        ? () => {
            checkinSheet.close();
            japlanSheet.open();
          }
        : undefined,
      "Back to Japlan",
    );
    checkinSheet.open();
  }

  /** A spot for a check-in away from places: the last fix if it's recent, else one asked for now. */
  function locateCheckin(id: string, asked: boolean): void {
    const fresh = position && Date.now() - position.at < FRESH_FIX_MS ? position : undefined;
    if (fresh) return setSpot(id, fresh);
    // With Location off in Settings, the app only looks when asked ("Use my location").
    if (!asked && !settings().location) {
      locating.set(id, "off");
      return checkinPanel.refresh();
    }
    const geo = navigator.geolocation;
    if (!geo) {
      locating.set(id, "failed");
      return checkinPanel.refresh();
    }
    locating.set(id, "finding");
    checkinPanel.refresh();
    geo.getCurrentPosition(
      (p) => {
        locating.delete(id);
        setSpot(id, { lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy });
      },
      (e) => {
        locating.set(id, "failed");
        checkinPanel.refresh();
        if (e.code === 1) showToast("The phone is blocking location for this app. Tap for the fix.", 8000, { onClick: () => diagSheet.open() });
      },
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: FRESH_FIX_MS },
    );
  }

  function setSpot(id: string, p: Spot): void {
    const r = getCheckin(id);
    if (!r || r.placeId) return; // linked to a place meanwhile
    const spot = { lat: p.lat, lng: p.lng, accuracy: Math.round(p.accuracy) };
    updateCheckin(id, { spot, zone: spotZone(spot) });
  }

  /** The zone a spot's time is shown in: its region's, else the phone's. */
  function spotZone(spot: Spot | undefined): string {
    return (spot && regionAt(spot, regions)?.timeZone) ?? phoneZone();
  }

  /** Change some of a check-in's fields (the draft's, before Save); one set to undefined is dropped. */
  function updateCheckin(id: string, patch: Partial<Omit<CheckinRecord, "kind" | "id" | "changedAt" | "deleted">>): void {
    if (!isDraft(id)) {
      journal.patch("checkin", id, patch);
      return;
    }
    const next: Record<string, unknown> = { ...draft!.checkin, ...patch };
    for (const k of Object.keys(next)) if (next[k] === undefined) delete next[k];
    draft!.checkin = next as unknown as CheckinRecord;
    checkinPanel.refresh();
  }

  /** The area at a check-in's spot, as Here names it ("Gion"). */
  function areaOfSpot(spot: Spot): string | undefined {
    const region = regionAt(spot, regions);
    if (!region) return undefined;
    return areaAt(areasOf(region.id), places.filter((p) => p.region === region.id), spot, { ...(region.bbox ? { bbox: region.bbox } : {}), shapes: shapes.get(region.id) });
  }

  function titleOf(r: CheckinRecord, place: Place | undefined): string {
    return checkinTitle(r, place, r.spot && !r.placeId ? areaOfSpot(r.spot) : undefined, r.spot ? regionAt(r.spot, regions) : undefined);
  }

  function checkinView(id: string): CheckinView | undefined {
    const r = getCheckin(id);
    if (!r) return undefined;
    const place = r.placeId ? places.find((p) => p.id === r.placeId) : undefined;
    const region = place ? regionById(place.region) : r.spot ? regionAt(r.spot, regions) : undefined;
    return {
      record: r,
      ...(place ? { place } : {}),
      ...(!r.placeId && r.spot ? { area: areaOfSpot(r.spot), nearby: placesNear(r.spot, places) } : { nearby: [] }),
      ...(region ? { regionLabel: region.label } : {}),
      ...(locating.has(id) ? { locating: locating.get(id) } : {}),
      photos: photosOf(id),
      adding: adding.get(id) ?? 0,
      draft: isDraft(id),
    };
  }

  /** A place's check-ins for its card, newest first. */
  function checkinsAt(placeId: string): { id: string; when: string; note?: string; photos?: string[] }[] {
    return journal
      .list("checkin")
      .filter((r) => r.placeId === placeId)
      .sort((a, b) => b.at - a.at)
      .map((r) => {
        const t = localAt(r.at, r.zone);
        return { id: r.id, when: `${dayLabel(t.date)} · ${t.time}`, ...(r.note ? { note: noteLine(r.note, 90) } : {}), photos: photosOf(r.id) };
      });
  }

  /** Leave a sheet for a place on the map: its card, dropped to the strip, the map on its pin. */
  function showPlaceOnMap(id: string): void {
    if (!openPlaceById(id)) return;
    // The card opens at half; for the map, drop it to its strip once the selection has presented.
    const place = places.find((p) => p.id === id);
    setTimeout(() => {
      panel.setHeight("strip");
      if (place) view.focus(place.lng, place.lat);
    }, 0);
  }

  const diagnostics = mountDiagnostics(diagSheet.body, () => void reload(), async () => {
    const u = await appUsage(basemaps, regions);
    // Photos (check-ins, step 3): their records say how big their copies are.
    const photos = journal.list("photo").reduce((sum, p) => sum + p.bytes, 0);
    const photoPart = photos > 0 ? `, photos ${formatMb(photos)}` : "";
    return [{ label: "Stored by this app", value: `${formatMb(u.maps + u.shell + photos)}: maps ${formatMb(u.maps)}${u.regions.length ? ` (${u.regions.join(", ")})` : ""}, app ${formatMb(u.shell)}${photoPart}`, ok: null }];
  });

  const header = mountHeader(root, regions, {
    onRegion: (region) => filters.dispatch({ type: "setRegion", region }),
    onSearch: (text) => filters.dispatch({ type: "setText", text }),
    onSearchOpen: () => {
      // Searching is a list activity: close an open card and give the list the screen. The card
      // closes through history (async) and then restores the list's height, so make that height full.
      if (ui.get().selectedId !== undefined) {
        listHeight = "full";
        deselect();
      }
      panel.setHeight("full");
    },
    // The keyboard closed with a query in the field: show the map with the results still filtered.
    onSearchBlur: () => {
      if (panel.getHeight() === "full") panel.setHeight("half");
    },
    onSharedLink: (id) => openPlaceById(id),
    onSettings: settingsSheet.open,
    onJaplan: japlanSheet.open,
    onCheckin: checkIn,
  });

  /** Offline basemaps (M7): downloaded whole, kept as Blobs in IndexedDB. */
  const basemaps = createIdbBasemapStore();
  const downloads = createDownloadManager(
    basemaps,
    basemapUrl,
    // Stored: point the protocol at the Blob; the next tiles read it.
    (region) => void registerStoredBasemaps(ensureProtocol(), basemaps, [region], basemapUrl),
    (region, message) => showToast(`${region.label} map download failed: ${message}`, 3000),
  );
  /** Online launch: fetch any region's map that is missing or outdated, current region first, one at a time. */
  async function autoDownloadMaps(): Promise<void> {
    if (!settings().autoDownloadMaps || !navigator.onLine) return;
    const current = filters.get().region;
    const ordered = [...regions].sort((a, b) => Number(b.id === current) - Number(a.id === current));
    for (const region of ordered) {
      if (!region.bbox) continue;
      const status = await basemaps.status(region);
      if (status.kind !== "ready") void downloads.start(region);
    }
  }
  const panel = mountPanel(root, (_h, px) => view.setBottomPadding(px));
  const view = mountMap(
    root.querySelector<HTMLElement>(".map-pane")!,
    regions.find((r) => r.id === filters.get().region)!,
    watchFlavor((flavor) => view.setFlavor(flavor)),
    {
      onFit: onFitButton,
      onLocateRequest: () => watch.start(),
      // Stored archives first, so an offline launch never asks the network for tiles it has.
      prepareBasemaps: (protocol) => registerStoredBasemaps(protocol, basemaps, regions, basemapUrl).then(() => undefined),
    },
  );
  view.setBottomPadding(panel.heightPx());
  if (startParams.get("fps") === "1") mountFpsMeter(view.map);
  const nearbyCircle = createNearbyCircle(view);
  const areaLayers = createAreaLayers(view);
  // The subway lines in their colours (docs/proposals/m8-transit.md), above the area shapes and under the pins;
  // the Lines button under fit and locate hides or shows them one by one, remembered on this device.
  const transitLayers = createTransitLayers(view);
  // Check-ins away from known places, as small flags (docs/proposals/check-ins.md).
  const checkinFlags = createCheckinFlags(view);
  let hiddenLines = loadHiddenLines();
  const applyHiddenLines = (hidden: Set<string>) => {
    hiddenLines = hidden;
    saveHiddenLines(hidden);
    transitLayers.setHidden(hidden);
  };
  const linesControl = createLinesControl(applyHiddenLines);
  view.map.addControl(linesControl, "top-left");
  transitLayers.setHidden(hiddenLines);
  linesControl.setHidden(hiddenLines);
  /** Following a hidden line on a station's card shows it again (Jerry, 2026-11-11). */
  function showLine(lineId: string): void {
    if (!hiddenLines.has(lineId)) return;
    const next = new Set(hiddenLines);
    next.delete(lineId);
    applyHiddenLines(next);
    linesControl.setHidden(next);
  }
  let pins: PinRenderer = createPinRenderer();
  pins.onSelect(onPinSelect);
  // A tap on the Area page's map picks or drops the area under it, as its chip does; the pins there are inert.
  view.map.on("click", (e) => {
    if (ui.get().page !== "area") return;
    const regionShapes = shapes.get(filters.get().region);
    if (!regionShapes) return;
    const at = { lat: e.lngLat.lat, lng: e.lngLat.lng };
    const chip = nearestChip(regionShapes, at, AREA_TAP_SLOP_PX * metresPerPixel(view.map.getZoom(), at.lat));
    if (chip) onAreaTap(chip);
  });

  /**
   * A pin tapped on the map (2026-11-10): the first tap selects the place
   * and leaves the map and the panel's height alone, since the user may be
   * browsing the area; a second tap on the selected pin presents it. A tap
   * that missed every pin but landed on a station's dot or name does the
   * same for the station; anywhere else closes the card. On the Area page
   * taps pick areas, so stations can't be tapped there.
   */
  function onPinSelect(pinId: string | undefined, at?: { x: number; y: number }): void {
    const { selectedId, page } = ui.get();
    // A check-in's flag, drawn over the stations, opens its sheet.
    const flag = pinId === undefined && at && page === undefined ? checkinFlags.flagAt(at, STATION_TAP_SLOP_PX) : undefined;
    if (flag !== undefined) return openCheckin(flag);
    const station = pinId === undefined && at && page !== "area" ? transitLayers.stationAt(at, STATION_TAP_SLOP_PX) : undefined;
    const id = pinId ?? (station !== undefined ? STATION_SELECTION + station : undefined);
    // A station opened from the map starts on its first line; the arrows keep theirs (step).
    if (station !== undefined && id !== selectedId) followLine = undefined;
    if (id === undefined) {
      if (page === undefined) deselect();
    } else if (id === selectedId && page === undefined) {
      const target = pointOf(id);
      if (target) present(target);
    } else {
      openedFrom = "elsewhere";
      presentOnSelect = false;
      try {
        select(id);
      } finally {
        presentOnSelect = true;
      }
    }
  }

  /** Whether a new selection presents its place. True except while a pin tap selects (onPinSelect). */
  let presentOnSelect = true;

  /**
   * Present a place or station: the card at half (from the strip, or from
   * full where the map is hidden) and the map eased to it at presentation
   * zoom. Height first: it changes the map's padding, which would cancel
   * an ease already under way. `keepStrip`: Prev/Next leave a collapsed
   * panel collapsed and only move the map (Jerry, 2026-11-11).
   */
  function present(at: { lng: number; lat: number }, keepStrip = false): void {
    const height = panel.getHeight();
    if (height !== "half" && !(keepStrip && height === "strip")) panel.setHeight("half");
    view.focus(at.lng, at.lat);
  }

  /** Where a selection is on the map: a place, or a station in the region's loaded transit; undefined if neither is known. */
  function pointOf(id: string): { lng: number; lat: number } | undefined {
    if (isStationSelection(id)) {
      const station = findStation(transitData, id);
      return station ? { lng: station.at[0], lat: station.at[1] } : undefined;
    }
    return places.find((p) => p.id === id);
  }

  /**
   * The line a station card's arrows step along: kept while stepping
   * (stay on the Ginza through Omotesando), the station's first shown
   * line when it isn't there, another when a badge or row is tapped
   * (which shows that line if the Lines button hid it).
   */
  let followLine: string | undefined;

  /** The open station's card contents, or undefined when the selection isn't a station in the loaded transit. */
  function stationCard(id: string | undefined): StationCard | undefined {
    const station = isStationSelection(id) ? findStation(transitData, id) : undefined;
    if (!station) return undefined;
    const lines = station.props.lines.flatMap((lineId) => TRANSIT_LINES.filter((l) => l.id === lineId));
    // A station opened from the map starts on its first line the Lines button shows.
    const firstShown = station.props.lines.find((l) => !hiddenLines.has(l)) ?? station.props.lines[0]!;
    const following = followLine && station.props.lines.includes(followLine) ? followLine : firstShown;
    const facts = stationsData?.stations[station.props.id];
    return { props: station.props, at: station.at, lines, ...(facts ? { facts } : {}), sources: stationsData?.sources ?? {}, following };
  }

  /** The stations either side of an open station on the line its arrows follow. */
  function stationSteps(card: StationCard): { prev?: string; next?: string } {
    return lineNeighbours(stationsData?.order[card.following], card.props.id);
  }

  /** Pin settings need the renderer rebuilt; location starts or stops the watch; anything else (sort) is a plain re-render. */
  const pinKey = (s: Settings) => `${s.pinRenderer}/${s.pinStyle}/${s.pinLabelMinZoom}`;
  let appliedPins = pinKey(settings());
  let appliedLocation = settings().location;
  function onSettingsChanged(next: Settings): void {
    if (next.location !== appliedLocation) {
      appliedLocation = next.location;
      applyLocationSetting(next.location);
    }
    if (pinKey(next) === appliedPins) {
      render();
      return;
    }
    appliedPins = pinKey(next);
    pins.destroy();
    pins = createPinRenderer();
    pins.onSelect(onPinSelect);
    render();
  }

  // ---- location ----
  /** The device's last fix, while the watch is on. */
  let position: Position | undefined;
  const watch = createWatch(() => navigator.geolocation, { onFix: onPosition, onError: onLocateError });

  /**
   * Location on: show the button, and start watching by ourselves only when
   * the browser already holds a grant, so the app never prompts unasked (the
   * first tap on the button does). Off: stop, drop the fix, hide the button.
   */
  function applyLocationSetting(on: boolean): void {
    view.locate.setVisible(on);
    if (on) {
      void permissionState().then((state) => {
        if (state === "granted" && settings().location) watch.start();
      });
    } else {
      watch.stop();
      dropPosition();
      // Here and Nearby have nothing to go on without the position; their chips are hidden too.
      if (filters.get().here) filters.dispatch({ type: "setHere", value: false });
      if (filters.get().nearby !== undefined) filters.dispatch({ type: "setNearby", value: undefined });
    }
  }
  applyLocationSetting(settings().location);
  /** Fixes arrive every second or so while walking; the list re-sorts at most this often. */
  const POSITION_RENDER_MS = 3000;
  let lastPositionRender = 0;
  let positionTimer: ReturnType<typeof setTimeout> | undefined;
  let firstFixHandled = false;

  function onPosition(next: Position): void {
    const first = position === undefined;
    position = next;
    view.locate.setFix(next);
    if (!firstFixHandled) {
      firstFixHandled = true;
      if (settings().autoDistanceSort && settings().sort !== "distance") updateSettings({ sort: "distance" });
    }
    const due = lastPositionRender + POSITION_RENDER_MS - Date.now();
    if (first || due <= 0) renderForPosition();
    else positionTimer ??= setTimeout(renderForPosition, due);
  }

  function renderForPosition(): void {
    if (positionTimer) clearTimeout(positionTimer);
    positionTimer = undefined;
    lastPositionRender = Date.now();
    render();
  }

  function onLocateError(kind: LocateError): void {
    if (kind === "denied") dropPosition();
    // A failed request leaves the button idle again rather than "waiting" forever.
    if (position === undefined) view.locate.setFix(undefined);
    if (kind === "denied") {
      // The phone refused, not the app's own setting. The fix is a path in iOS Settings, too long
      // for a toast, so the tap opens Diagnostics, which names it and can test it.
      showToast("The phone is blocking location for this app. Tap for the fix.", 8000, { onClick: () => diagSheet.open() });
    } else {
      showToast(kind === "unavailable" ? "Couldn't get your location." : "No location fix yet. Try again, ideally outdoors.", 3000);
    }
    render(); // Here's label and the order toggle read the watch's state
  }

  // ---- area shapes: Here goes by them; the Area page draws them (Settings can draw them on the normal map too) ----
  const shapes = new Map<RegionId, AreaShapes>();
  const shapesRequested = new Set<RegionId>();
  /** The region's subway lines on the map and in the Lines panel; switching region swaps them. */
  let transitFor: RegionId | undefined;
  /** The current region's lines and stations, once loaded; station cards read it. */
  let transitData: TransitData | undefined;
  /** The current region's station order, codes and train times (npm run stations), once loaded. */
  let stationsData: StationsFile | undefined;
  function ensureTransit(region: RegionId): void {
    if (transitFor === region) return;
    transitFor = region;
    transitData = undefined;
    stationsData = undefined;
    const lines = TRANSIT_LINES.filter((l) => l.region === region);
    linesControl.setLines(lines);
    transitLayers.set(undefined);
    if (lines.length === 0) return;
    void loadTransit(region).then((data) => {
      if (transitFor !== region) return;
      transitData = data;
      transitLayers.set(data);
      openPendingStation();
      render();
    });
    void loadStations(region).then((data) => {
      if (transitFor !== region) return;
      stationsData = data;
      render();
    });
  }

  /** A station from the URL (a reload with its card open): select it once its region's transit is in. */
  function openPendingStation(): void {
    const id = pendingSelection;
    if (!isStationSelection(id) || !findStation(transitData, id)) return;
    pendingSelection = undefined;
    openedFrom = "elsewhere";
    // Not marked as pushed, as for a place from the URL: this entry is the page itself.
    ui.dispatch({ type: "select", id });
    history.replaceState(history.state, "", urlFor(filters.get(), id));
    fittedOnce = true;
  }

  /** Fetch a region's shapes once, the first time it renders; Here uses nearest centres until they arrive. */
  function ensureShapes(region: RegionId): void {
    if (shapesRequested.has(region) || areasOf(region).chips.length === 0) return;
    shapesRequested.add(region);
    void loadAreaShapes(region).then((s) => {
      if (!s) return;
      shapes.set(region, s);
      render();
    });
  }

  const colours = new Map<RegionId, RegionColours>();
  /** A region's area colours (src/config/area-colors.ts), worked out once. */
  function coloursOf(region: RegionId): RegionColours {
    let c = colours.get(region);
    if (!c) {
      c = regionColours(areasOf(region));
      colours.set(region, c);
    }
    return c;
  }

  /** An area chip, or its shape on the map, tapped: tapArea's outcome for the current state. */
  function onAreaTap(chip: string): void {
    const now = filters.get();
    filters.dispatch(tapArea(now, chip, applyOpts(now)));
  }

  /** The last drawing handed to the map, reused while nothing in it changes, so renders don't re-send the shapes. */
  let lastDrawing: { key: string; drawing: AreaDrawing } | undefined;
  function areaDrawing(state: FilterState, here: PositionChip, regionShapes: AreaShapes, selectedOnly: boolean): AreaDrawing {
    const areas = areasOf(state.region);
    const opts = { hereGroup: here.group, areas };
    const looks = new Map<string, AreaLook>(areas.chips.map((c) => [c.label, areaLook(state, c.label, opts)]));
    const key = `${state.region}|${selectedOnly}|${[...looks].filter(([, l]) => l !== "out").join(",")}`;
    if (lastDrawing?.key === key && lastDrawing.drawing.shapes === regionShapes) return lastDrawing.drawing;
    const drawing = { shapes: regionShapes, looks, colours: coloursOf(state.region).chips, selectedOnly };
    lastDrawing = { key, drawing };
    return drawing;
  }

  // ---- the Area page's map (docs/proposals/filter-pages-and-area-map.md, Part 3) ----
  /** Whether the map is in the Area page's mode. It follows the page however the page opened or closed. */
  let areaMapOn = false;
  /** What the area filter kept as the page opened (areaScopeKey), to tell on leaving whether it changed. */
  let scopeAtOpen = "";
  function syncAreaMap(on: boolean, state: FilterState, here: PositionChip): void {
    if (on === areaMapOn) return;
    areaMapOn = on;
    // The subway lines hide there: with the area colours and names they made the map too busy (Jerry, 2026-11-10).
    transitLayers.setVisible(!on);
    linesControl.setAvailable(!on);
    const scopeOpts = { hereGroup: here.group, areas: areasOf(state.region) };
    if (on) {
      scopeAtOpen = areaScopeKey(state, scopeOpts);
      view.setAreaMode(areaBounds(state.region));
      return;
    }
    // Leaving: back where the camera was if the areas in play are the same; else frame what the filter keeps now.
    // (A new region closes the page too; its key differs, and setRegion's fit replaces this move.)
    const changed = areaScopeKey(state, scopeOpts) !== scopeAtOpen;
    view.setAreaMode(undefined, changed ? keptBounds(state, here) : undefined);
  }

  /** The whole city as far as our places go: the area shapes, or before they load the places, or the basemap's box. */
  function areaBounds(region: RegionId): [number, number, number, number] | undefined {
    const regionShapes = shapes.get(region);
    const fromShapes = regionShapes ? shapesBounds(regionShapes) : undefined;
    if (fromShapes) return fromShapes;
    return placesBounds(places.filter((p) => p.region === region)) ?? regions.find((r) => r.id === region)?.bbox;
  }

  /** The areas in play (picked and added), or with none the results; undefined when there is nothing to frame. */
  function keptBounds(state: FilterState, here: PositionChip): [number, number, number, number] | undefined {
    const scope = areaScope(state, { hereGroup: here.group, areas: areasOf(state.region) });
    const regionShapes = shapes.get(state.region);
    const fromShapes = scope && regionShapes ? shapesBounds(regionShapes, new Set([...scope.chosen, ...scope.added])) : undefined;
    return fromShapes ?? placesBounds(applyFilters(places, state, applyOpts(state, here)));
  }

  function placesBounds(ps: Place[]): [number, number, number, number] | undefined {
    if (ps.length === 0) return undefined;
    const lngs = ps.map((p) => p.lng);
    const lats = ps.map((p) => p.lat);
    return [Math.min(...lngs), Math.min(...lats), Math.max(...lngs), Math.max(...lats)];
  }

  /** The Area page's pins: bookmarks, and layers kept for reference (lodging), whatever the filters say. */
  function areaMapPlaces(state: FilterState): Place[] {
    const keep = new Set(layersInRegion(layers, state.region).filter((l) => l.onAreaMap).map((l) => l.id));
    const marked = bookmarks.all();
    return sortByName(places.filter((p) => p.region === state.region && (marked.has(p.id) || keep.has(p.layerId))));
  }

  // ---- Here ----
  /** Here as the sheet and the tags label it, and the area chip it stands for when it resolves to one. */
  function hereChip(state: FilterState): PositionChip {
    if (!position) {
      if (!state.here) return { label: "Here" };
      return { label: watch.active ? "Here · locating…" : "Here · no location" };
    }
    const region = regions.find((r) => r.id === state.region)!;
    const regionPlaces = places.filter((p) => p.region === region.id);
    const group = areaAt(areasOf(region.id), regionPlaces, position, { ...(region.bbox ? { bbox: region.bbox } : {}), shapes: shapes.get(region.id) });
    if (group) return { label: `Here · ${group}`, group };
    return { label: region.bbox && !inBbox(position, region.bbox) ? `Here · outside ${region.label}` : "Here · no area nearby" };
  }

  /** The Here chip: turning it on with no fix starts locating (the permission prompt, if any, comes here). */
  function onHere(on: boolean): void {
    if (on && position === undefined) watch.start();
    filters.dispatch({ type: "setHere", value: on });
  }

  // ---- Nearby: places within a radius of you ----
  function nearbyChip(state: FilterState): PositionChip {
    if (state.nearby === undefined) return { label: "Nearby" };
    if (!position) return { label: watch.active ? "Nearby · locating…" : "Nearby · no location" };
    return { label: `Nearby · ${formatRadius(state.nearby)}` };
  }

  /** The Nearby chip: on at the radius last used on this device; with no fix it starts locating. */
  function onNearby(on: boolean): void {
    if (on && position === undefined) watch.start();
    filters.dispatch({ type: "setNearby", value: on ? settings().nearbyM : undefined });
  }

  /** The radius while the slider is dragged: the circle follows it before the filter does. */
  let previewRadius: number | undefined;
  function onRadius(m: number, final: boolean): void {
    if (!final) {
      previewRadius = m;
      nearbyCircle.set(position, m);
      return;
    }
    previewRadius = undefined;
    updateSettings({ nearbyM: m });
    filters.dispatch({ type: "setNearby", value: m });
  }

  /** Everything applyFilters needs beyond the state. */
  function applyOpts(state: FilterState, here: PositionChip = hereChip(state)): ApplyOptions {
    return {
      bookmarks: bookmarks.all(),
      hours: hoursInput(),
      areas: areasOf(state.region),
      ...(state.here && here.group !== undefined ? { hereGroup: here.group } : {}),
      ...(position ? { position } : {}),
    };
  }

  // ---- list order (the footer toggle) ----
  /** The order the list is in: Nearest needs a fix; while one is on the way it reads "Nearest…" and stays A–Z. */
  function orderShown(): "name" | "distance" | "waiting" {
    if (settings().sort !== "distance") return "name";
    if (position) return "distance";
    return settings().location && watch.active ? "waiting" : "name";
  }

  /** A–Z ⇄ Nearest. Writes the sort setting, so the choice persists across launches. */
  function toggleOrder(): void {
    if (orderShown() !== "name") {
      updateSettings({ sort: "name" });
    } else if (!settings().location) {
      showToast("Turn on Location in Settings to sort by distance.", 3000);
      return;
    } else {
      updateSettings({ sort: "distance" });
      if (position === undefined) watch.start();
    }
    render();
  }

  /** No fix any more: distances go, and a distance-ordered list falls back to names. */
  function dropPosition(): void {
    view.locate.setFix(undefined);
    if (position === undefined) return;
    position = undefined;
    render();
  }

  // The panel's two contents. The header (strip) travels with the panel: the
  // results summary in list mode, the place's name and actions in card mode.
  // Both carry the panel's open/collapse chevron in their upper right, as a page carries its X.
  const listStrip = el(
    "div",
    "strip-list",
    `<div class="strip-list-main"><p class="results-count"></p><p class="filter-summary" hidden></p><p class="status" role="status" hidden></p></div>`,
  );
  listStrip.append(panel.toggleButton());
  const detailToggle = panel.toggleButton();
  const detailStrip = el("div", "strip-detail");
  const pageStrip = el("div", "strip-page");
  // The footer is pinned to the bottom of the screen at every height:
  // Filters, Area and Search on the right always; on the left the list
  // order toggle in list mode, Back in card mode; Prev/Next in the middle
  // while a card is open; nothing else while a page is open
  // (docs/proposals/strip-footer.md, filter-pages-and-area-map.md).
  panel.footer.innerHTML = `
    <div class="footer-left">
      <button type="button" class="icon-button back-button" aria-label="Back to the list">${CHEVRON_LEFT}</button>
      <button type="button" class="order-toggle"></button>
    </div>
    <div class="footer-middle">
      <button type="button" class="arrow-button prev-button" aria-label="Previous place"><img alt="" draggable="false" src="${prevIcon}"></button>
      <button type="button" class="arrow-button next-button" aria-label="Next place"><img alt="" draggable="false" src="${nextIcon}"></button>
    </div>
    <div class="footer-right">
      <button type="button" class="icon-button filters-button" aria-label="Filters" aria-pressed="false"><img alt="" draggable="false" src="${filtersIcon}"><span class="dot" hidden></span></button>
      <button type="button" class="icon-button area-button" aria-label="Area" aria-pressed="false"><img alt="" draggable="false" src="${areaIcon}"><span class="dot" hidden></span></button>
      <button type="button" class="icon-button search-toggle" aria-label="Search">${SEARCH_ICON}<span class="dot" hidden></span></button>
    </div>`;
  const searchToggle = panel.footer.querySelector<HTMLButtonElement>(".search-toggle")!;
  const filtersButton = panel.footer.querySelector<HTMLButtonElement>(".filters-button")!;
  const areaButton = panel.footer.querySelector<HTMLButtonElement>(".area-button")!;
  const backButton = panel.footer.querySelector<HTMLButtonElement>(".back-button")!;
  const prevButton = panel.footer.querySelector<HTMLButtonElement>(".prev-button")!;
  const nextButton = panel.footer.querySelector<HTMLButtonElement>(".next-button")!;
  const orderToggle = panel.footer.querySelector<HTMLButtonElement>(".order-toggle")!;
  orderToggle.addEventListener("click", toggleOrder);
  searchToggle.addEventListener("click", () => {
    // Search is a list activity: a page gives way first, synchronously, so iOS still raises the keyboard.
    leaveToList();
    header.openSearch();
  });
  filtersButton.addEventListener("click", () => togglePage("filters"));
  areaButton.addEventListener("click", () => togglePage("area"));
  backButton.addEventListener("click", () => deselect());
  prevButton.addEventListener("click", () => step(-1));
  nextButton.addEventListener("click", () => step(1));
  const listBody = el("div", "body-list", `<ul class="place-list"></ul><div class="empty-state" hidden></div>`);
  const detailBody = el("div", "body-detail");
  const pageBody = el("div", "body-page");
  panel.strip.append(listStrip, detailStrip, pageStrip);
  panel.content.append(listBody, detailBody, pageBody);
  const resultsCount = listStrip.querySelector<HTMLElement>(".results-count")!;
  const filterSummary = listStrip.querySelector<HTMLElement>(".filter-summary")!;
  const status = listStrip.querySelector<HTMLElement>(".status")!;
  const placeList = listBody.querySelector<HTMLUListElement>(".place-list")!;
  const emptyState = listBody.querySelector<HTMLElement>(".empty-state")!;

  // ---- selection: one state for "selected" and "detail open" ----

  /**
   * A place by id from anywhere (pasted link, startup): switch region if it
   * lives elsewhere, drop filters that would hide it, select it, and show the
   * card at half height.
   */
  function openPlaceById(id: string): boolean {
    const place = places.find((p) => p.id === id);
    if (!place) {
      showToast(places.length === 0 ? "Still loading…" : "Place not found");
      return false;
    }
    revealPlace(place);
    openedFrom = "elsewhere";
    select(id);
    panel.setHeight("half");
    return true;
  }

  /** Make sure `place` is in the current results: right region, and no filter or layer selection excluding it. */
  function revealPlace(place: Place): void {
    if (place.region !== filters.get().region) filters.dispatch({ type: "setRegion", region: place.region });
    const state = filters.get();
    const visible = applyFilters(places, state, applyOpts(state)).some((p) => p.id === place.id);
    if (!visible) filters.dispatch({ type: "clearFilters" });
  }

  /** The list as last rendered, in order, for Prev/Next. */
  let lastShown: Place[] = [];
  /** The panel height the list had when a card opened, restored on Back. */
  let listHeight: PanelHeight | undefined;

  /**
   * Prev/Next in the footer: the neighbour in the current list, or for a
   * station the next one along the line its card follows; the entry is
   * replaced, so Back still means "to the list". A collapsed panel stays
   * collapsed (`stepping`).
   */
  function step(delta: 1 | -1): void {
    const to = stepTarget(delta);
    if (!to) return;
    stepping = true;
    try {
      select(to);
    } finally {
      stepping = false;
    }
  }

  /** Whether the selection under way comes from Prev/Next. */
  let stepping = false;

  /** The selection Prev/Next goes to, if any; for a station, its line stays followed. */
  function stepTarget(delta: 1 | -1): string | undefined {
    const current = ui.get().selectedId;
    const card = stationCard(current);
    if (card) {
      const { prev, next } = stationSteps(card);
      const to = delta > 0 ? next : prev;
      if (to) followLine = card.following;
      return to && STATION_SELECTION + to;
    }
    const i = lastShown.findIndex((p) => p.id === current);
    return i >= 0 ? lastShown[i + delta]?.id : undefined;
  }

  /**
   * Opening the detail pushes one history entry; switching place while
   * open replaces it, so back always means "to the list". From a filter
   * page (a pin tapped under it), the page gives way to the card and its
   * entry becomes the card's.
   */
  function select(id: string): void {
    const { selectedId: current, page } = ui.get();
    if (page !== undefined && current === id) return closePage(); // the hidden card's own pin: it comes back
    if (page === undefined && current === id) return;
    if (page !== undefined) {
      listHeight ??= beforePage?.height; // Back from this card returns the list to the height it had
      endPage();
    }
    const st = history.state as HistoryState;
    const ours = st?.p !== undefined || (current !== undefined && st?.[SELECTED_PARAM] === current);
    ui.dispatch({ type: "select", id });
    const next = { [SELECTED_PARAM]: id };
    if (ours) history.replaceState(next, "", urlFor(filters.get(), id));
    else history.pushState(next, "", urlFor(filters.get(), id));
  }

  /**
   * Back arrow, map tap, filter change. If this app pushed the entry, go
   * back so the stack stays clean; otherwise (a place opened straight from
   * the URL) just clear it in place.
   */
  function deselect(): void {
    if (ui.get().selectedId === undefined) return;
    const pushed = (history.state as { s?: string } | null)?.[SELECTED_PARAM] === ui.get().selectedId;
    if (pushed) {
      history.back(); // popstate finishes the job
    } else {
      ui.dispatch({ type: "deselect" });
      history.replaceState(null, "", urlFor(filters.get()));
    }
  }

  window.addEventListener("popstate", () => {
    const st = history.state as HistoryState;
    const id = st?.[SELECTED_PARAM];
    if (ui.get().page !== undefined && st?.p === undefined) {
      // Back while a page is open (Android, a browser): to the list, as Back from a card does.
      const height = ui.get().selectedId === undefined ? beforePage?.height : undefined;
      endPage();
      ui.dispatch({ type: "reset" });
      if (height) panel.setHeight(height);
    }
    if (id && pointOf(id)) {
      ui.dispatch({ type: "select", id });
    } else {
      ui.dispatch({ type: "deselect" });
      // The entry we returned to may still carry s= in its URL (a link opened directly).
      history.replaceState(history.state, "", urlFor(filters.get()));
    }
  });

  /** The card the panel was last arranged for. A page hides a card without closing it, so it doesn't count. */
  let arrangedFor: string | undefined;
  ui.subscribe(({ selectedId, page }) => {
    if (page === undefined && selectedId !== arrangedFor) {
      const target = selectedId ? pointOf(selectedId) : undefined;
      if (target) {
        // Remember the list's height for Back. A list row, Prev/Next or a link presents the place (the card at
        // half, the map eased to it; Prev/Next leave a collapsed panel collapsed); a pin or station tapped on the
        // map leaves both where they are (onPinSelect).
        if (listHeight === undefined) listHeight = panel.getHeight();
        if (presentOnSelect) present(target, stepping);
      } else if (listHeight !== undefined) {
        // Back to the list at the height it had. A card that raised the panel from the strip comes back to half, so
        // the list shows; one still on the strip (pins tapped while browsing the map) stays there.
        panel.setHeight(listHeight === "strip" && panel.getHeight() !== "strip" ? "half" : listHeight);
        listHeight = undefined;
      }
      arrangedFor = selectedId;
    }
    render();
  });

  // ---- filter pages (docs/proposals/filter-pages-and-area-map.md) ----

  /** The height the panel had when a page opened, restored when it closes. */
  let beforePage: { height: PanelHeight } | undefined;

  /** A footer button: open its page, switch to it from the other page, or close it if it's the one open. */
  function togglePage(target: FilterPage): void {
    const { page } = ui.get();
    if (page === target) return closePage();
    if (page === undefined) return openPage(target);
    history.replaceState({ ...(history.state as HistoryState), p: target }, "", location.href);
    ui.dispatch({ type: "openPage", page: target });
    // The Filters page can be dragged to Full; the Area page keeps the map in view at Half.
    if (target === "area") panel.setHeight("half");
    panel.lockHeight(target === "area");
  }

  /** A page opens at Half over the list or the card, sharing the card's one history entry. */
  function openPage(target: FilterPage): void {
    beforePage = { height: panel.getHeight() };
    // Each visit to the Area page starts with every area showing, not last time's search.
    if (target === "area") resetAreaSearch(pageBody);
    const st = history.state as HistoryState;
    const ours = st?.[SELECTED_PARAM] !== undefined && st[SELECTED_PARAM] === ui.get().selectedId;
    if (ours) history.replaceState({ ...st, p: target }, "", location.href);
    else history.pushState({ p: target }, "", location.href);
    ui.dispatch({ type: "openPage", page: target });
    panel.setHeight("half");
    // The Area page keeps the map in view; Full would cover it.
    panel.lockHeight(target === "area");
  }

  /** Close the open page: back to the card it hid if that place still matches, else to the list. */
  function closePage(): void {
    const { page, selectedId } = ui.get();
    if (page === undefined) return;
    // A station's card comes back whatever the filters say: they don't apply to stations.
    const stillThere = isStationSelection(selectedId) ? stationCard(selectedId) !== undefined : lastShown.some((p) => p.id === selectedId);
    if (selectedId === undefined || !stillThere) return leaveToList();
    const height = beforePage?.height;
    endPage();
    ui.dispatch({ type: "closePage" });
    history.replaceState({ [SELECTED_PARAM]: selectedId }, "", urlFor(filters.get(), selectedId));
    if (height) panel.setHeight(height);
  }

  /** Close the open page and any card it hid, back to the list at the height it had. */
  function leaveToList(): void {
    const { page, selectedId } = ui.get();
    if (page === undefined) return;
    // A hidden card remembered the list's height when it opened, and restores it as it closes (ui.subscribe).
    const height = selectedId === undefined ? beforePage?.height : undefined;
    endPage();
    ui.dispatch({ type: "reset" });
    if (height) panel.setHeight(height);
    if ((history.state as HistoryState)?.p !== undefined) history.back(); // the popstate finds the list already showing
    else history.replaceState(null, "", urlFor(filters.get()));
  }

  /** The page's own bookkeeping, before the UI moves on. */
  function endPage(): void {
    panel.lockHeight(false);
    beforePage = undefined;
  }

  // ---- rendering ----

  function renderPage(page: FilterPage, state: FilterState, here: PositionChip): void {
    const regionLayers = layersInRegion(layers, state.region);
    const ctx: PageContext = {
      layers: regionLayers,
      ...(places.length > 0 ? { present: categoriesPresent(places, regionLayers, state.region) } : {}),
      areas: areasOf(state.region),
      ...(settings().location ? { here, nearby: nearbyChip(state) } : {}),
      colours: coloursOf(state.region),
      onHere,
      onNearby,
      onRadius,
      onAreaTap,
      canClear: hasGroupSelection(state, page),
      onClear: () => filters.dispatch({ type: "clearGroup", group: page }),
      dispatch: filters.dispatch,
    };
    if (page === "filters") renderFiltersPage(pageBody, state, ctx);
    else renderAreaPage(pageBody, state, ctx);
  }

  function render(): void {
    const state = filters.get();
    const { page, selectedId } = ui.get();
    const regionLayers = layersInRegion(layers, state.region);
    const here = hereChip(state);

    header.update({
      region: regions.find((r) => r.id === state.region)!,
      text: state.text,
    });
    searchToggle.querySelector<HTMLElement>(".dot")!.hidden = state.text === "";
    // Each page's button: a dot when it has a selection, pressed while it's open.
    for (const [button, group] of [
      [filtersButton, "filters"],
      [areaButton, "area"],
    ] as const) {
      button.querySelector<HTMLElement>(".dot")!.hidden = !hasGroupSelection(state, group);
      button.setAttribute("aria-pressed", String(page === group));
    }
    // A region without areas (Hakone today) has no Area page; no special case.
    areaButton.hidden = areasOf(state.region).chips.length === 0;
    // The Area page drives the map: the whole city, quiet, with every area in its chip's colour.
    // Elsewhere the map shows only the areas in play, lightly. Nearby's circle belongs to the Filters page.
    const areaMap = page === "area";
    nearbyCircle.set(!areaMap && state.nearby !== undefined ? position : undefined, previewRadius ?? state.nearby);
    ensureShapes(state.region);
    ensureTransit(state.region);
    const regionShapes = shapes.get(state.region);
    areaLayers.set(regionShapes ? areaDrawing(state, here, regionShapes, !areaMap) : undefined);
    syncAreaMap(areaMap, state, here);

    const total = places.filter((p) => p.region === state.region).length;
    const matching = applyFilters(places, state, applyOpts(state, here));
    const order = orderShown();
    orderToggle.textContent = order === "distance" ? "Nearest" : order === "waiting" ? "Nearest…" : "A–Z";
    orderToggle.setAttribute("aria-label", `List order: ${order === "name" ? "A to Z" : "nearest first"}. Tap to switch.`);
    const sorted = order === "distance" && position ? sortByDistance(matching, position) : sortByName(matching);
    const shown = state.openNow ? sinkUnknownHours(sorted, hoursInput()) : sorted;
    const station = stationCard(selectedId);
    const selected = selectedId && !station ? shown.find((p) => p.id === selectedId) : undefined;
    const count = loading && places.length === 0 ? "Loading…" : countLabel(shown.length, total);
    // Returning to the list: remember which place was open so its row can fade in from a highlight.
    flashId = shownMode === "detail" && !selected && !station && !isStationSelection(shownDetailId) ? shownDetailId : undefined;

    renderFilterSummary(
      resultsCount,
      filterSummary,
      state,
      regionLayers,
      count,
      here.label,
    );
    if (page !== undefined) {
      renderPageStrip(pageStrip, page, count, () => closePage());
      renderPage(page, state, here);
    }
    renderStatus(status, results, loading);
    renderList(placeList, shown, {
      layers: regionLayers,
      showLayer: layersInPlay(state, regionLayers).length > 1,
      selectedId,
      marks: marksFor(shown),
      flashId,
      hoursMarks: state.openNow ? hoursMarks(shown) : undefined,
      from: position,
      onSelect: (id) => {
        openedFrom = "list";
        select(id);
      },
    });
    renderEmptyState(emptyState, state, shown.length, total, loading);

    lastShown = shown;
    if (selected) {
      const layer = regionLayers.find((l) => l.id === selected.layerId);
      renderDetail(detailBody, selected, layer, {
        origin: location.origin,
        at: hoursAt(state),
        timeZone: zoneOf(selected),
        onShowOnMap: () => present(selected),
        checkins: checkinsAt(selected.id),
        onOpenCheckin: (id) => openCheckin(id),
        thumbUrl,
      });
      renderDetailStrip(detailStrip, selected, {
        isBookmarked: (id) => bookmarks.has(id),
        onToggleBookmark: (id) => bookmarks.toggle(id),
        toggle: detailToggle,
        layer,
        from: position,
      });
      const i = shown.findIndex((p) => p.id === selected.id);
      prevButton.disabled = i <= 0;
      nextButton.disabled = i < 0 || i >= shown.length - 1;
      prevButton.setAttribute("aria-label", "Previous place");
      nextButton.setAttribute("aria-label", "Next place");
    } else if (station) {
      const handlers = {
        onShowOnMap: () => present({ lng: station.at[0], lat: station.at[1] }),
        onFollow: (lineId: string) => {
          followLine = lineId;
          showLine(lineId);
          render();
        },
      };
      renderStationCard(detailBody, station, handlers);
      renderStationStrip(detailStrip, station, detailToggle, handlers);
      // The arrows step along the line the card follows, naming the station they go to.
      const { prev, next } = stationSteps(station);
      const nameOf = (id?: string) => (id ? findStation(transitData, STATION_SELECTION + id)?.props.en : undefined);
      prevButton.disabled = !prev;
      nextButton.disabled = !next;
      prevButton.setAttribute("aria-label", prev ? `Previous station: ${nameOf(prev)}` : "No previous station");
      nextButton.setAttribute("aria-label", next ? `Next station: ${nameOf(next)}` : "No next station");
    }
    // One scroll container holds all three contents: save the list's position
    // on the way out of it (before the list is hidden, or the browser clamps it
    // to the next content's height), open a card or a page at its top, restore
    // the list's position on the way back.
    const mode = page !== undefined ? "page" : selected || station ? "detail" : "list";
    if (mode !== shownMode && shownMode === "list") listScrollTop = panel.content.scrollTop;
    panel.el.dataset["mode"] = mode;
    if (mode !== shownMode) {
      if (mode !== "list") {
        panel.content.scrollTop = 0;
      } else if (shownMode === "page" || openedFrom === "list") {
        panel.content.scrollTop = listScrollTop;
      } else {
        // Opened from a pin or a link: bring the closed place's row into view so the highlight is seen.
        const row = flashId ? placeList.querySelector<HTMLElement>(`.place-row[data-id="${CSS.escape(flashId)}"]`) : null;
        const content = panel.content;
        content.scrollTop = row ? Math.max(0, row.offsetTop - (content.clientHeight - row.offsetHeight) / 2) : listScrollTop;
      }
      shownMode = mode;
    } else if (mode === "detail" && selectedId !== shownDetailId) {
      panel.content.scrollTop = 0; // switched to another place or station while open
    }
    shownDetailId = selected || station ? selectedId : undefined;

    // On the Area page the pins are a reference, not the results: bookmarks (and lodging), and taps go to the areas.
    // Its question is where, not when, so a bookmark there wears the bookmark badge even when the shop is closed.
    const pinned = areaMap ? areaMapPlaces(state) : shown;
    const pinMarks = areaMap ? new Map(pinned.filter((p) => bookmarks.has(p.id)).map((p) => [p.id, "bookmark" as const])) : marksFor(pinned);
    pins.update(placesToPins(pinned, regionLayers, pinMarks));
    pins.setSelected(areaMap ? undefined : selectedId);
    checkinFlags.set(
      journal
        .list("checkin")
        .filter((r) => !r.placeId && r.spot)
        .map((r) => ({ id: r.id, lat: r.spot!.lat, lng: r.spot!.lng, ...(r.name ? { name: r.name } : {}) })),
    );
    checkinFlags.setVisible(!areaMap && !state.hideAll);
    // The ring takes the colour of the line the arrows follow, so stepping shows which line it is.
    const following = station?.lines.find((l) => l.id === station.following);
    transitLayers.setSelected(areaMap || !station ? undefined : station.props.id, following?.colour);
    // So does the card's header, in the tint of that line's badge box (style.css, .panel-drag).
    if (following) panel.el.style.setProperty("--header-tint", following.colour);
    else panel.el.style.removeProperty("--header-tint");
    panel.el.toggleAttribute("data-tinted", following !== undefined);
    pins.setInteractive(!areaMap);
    panel.relayout(); // the strip's height depends on what the summary shows
  }

  /** With open-now on: rows from layers without hours are there untouched, and say so. */
  function hoursMarks(shown: Place[]): Map<string, string> {
    const marks = new Map<string, string>();
    for (const p of shown) {
      if (!layersWithHours.has(p.layerId)) marks.set(p.id, "no hours");
    }
    return marks;
  }

  /** The one marker per place, shared by rows and pins. */
  function marksFor(shown: Place[]): Map<string, Mark> {
    const marks = new Map<string, Mark>();
    const bookmarked = bookmarks.all();
    const checkedIn = new Set(journal.list("checkin").map((r) => r.placeId));
    const state = filters.get();
    const seekingOpen = state.openNow || state.openAt !== undefined;
    for (const p of shown) {
      const hours = hoursStates && layersWithHours.has(p.layerId) ? (hoursStates.get(p.id) ?? "unknown") : undefined;
      const mark = markFor({ hours, bookmarked: bookmarked.has(p.id), checkedIn: checkedIn.has(p.id), starred: p.starred, seekingOpen });
      if (mark) marks.set(p.id, mark);
    }
    return marks;
  }

  /** The fit button: the results, or on the Area page the whole city again, after a pan or a zoom. */
  function onFitButton(): void {
    if (areaMapOn) view.setAreaMode(areaBounds(filters.get().region));
    else fitToResults();
  }

  function fitToResults(): void {
    if (areaMapOn) return; // the Area page frames the city (data arriving late must not move it)
    const state = filters.get();
    const shown = applyFilters(places, state, applyOpts(state));
    view.fitPoints(shown.map((p) => [p.lng, p.lat]));
  }

  function renderEmptyState(target: HTMLElement, state: FilterState, shown: number, total: number, busy: boolean): void {
    target.replaceChildren();
    target.hidden = true;
    if (busy && places.length === 0) return;
    if (layersInRegion(layers, state.region).length === 0) {
      target.append(note(`${regionLabel(state.region)} has no layers yet. Add one to src/config/layers.ts.`));
    } else if (total === 0) {
      // Either nothing loaded at all, or the data has no rows for this region yet.
      target.append(
        note(places.length === 0 ? "No data loaded. Check Diagnostics." : `No places in ${regionLabel(state.region)} yet. Add rows with Region = ${state.region} to the data file.`),
      );
    } else if (shown === 0 && state.hideAll) {
      target.append(note("All places are hidden."), chip("Show places", { onClick: () => filters.dispatch({ type: "setHideAll", value: false }) }));
    } else if (shown === 0) {
      const noBookmarks = state.bookmarkedOnly && !places.some((p) => p.region === state.region && bookmarks.has(p.id));
      target.append(
        note(noBookmarks ? `No bookmarks in ${regionLabel(state.region)} yet. Bookmark a place from its card.` : "Nothing matches these filters."),
      );
      if (hasActiveFilters(state)) {
        target.append(chip("Clear filters", { onClick: () => filters.dispatch({ type: "clearFilters" }) }));
      }
    } else {
      return;
    }
    target.hidden = false;
  }

  /** Staged: whatever is on the device renders first, the network result replaces it. */
  async function reload(): Promise<void> {
    // Japlan's files load beside the layers, saved copy first; they never hold up the places.
    for (const [file, key] of [["flights.csv", "flights"], ["plans.csv", "plans"]] as const) {
      void loadFileStaged(file, browserDeps(), (text) => {
        planTexts[key] = text;
        refreshJaplan();
      });
    }
    loading = true;
    /** The last update only confirmed the saved data, so the screen is already right. */
    let settledQuietly = false;
    diagnostics.update(results, true);
    render();
    try {
      await loadAllLayersStaged(layers, browserDeps(), (latest, done) => {
        // A refresh that only confirmed the saved copy hands back the same places arrays
        // (docs/proposals/weak-signal.md): then only the status line changes, and the list and pins
        // aren't redrawn under someone browsing them while a slow connection catches up.
        const before = new Map(results.map((r) => [r.layerId, r.places]));
        const same =
          places.length > 0 && latest.length === results.length && latest.every((r) => before.get(r.layerId) === r.places);
        results = latest;
        loading = !done;
        diagnostics.update(results, loading);
        settledQuietly = same;
        if (same) {
          renderStatus(status, results, loading);
          return;
        }
        places = latest.flatMap((r) => r.places);
        refreshHours();
        render();
        onDataArrived();
        refreshJaplan();
      });
    } finally {
      loading = false;
      diagnostics.update(results, false);
      if (settledQuietly) renderStatus(status, results, false);
      else render();
      // Data is in; now the big files, once per launch, in the background.
      if (!autoDownloadTried) {
        autoDownloadTried = true;
        void autoDownloadMaps();
      }
    }
  }
  let autoDownloadTried = false;

  /** First data: honour a place id from the URL, else fit the map to the results. */
  function onDataArrived(): void {
    if (pendingSelection) {
      const id = pendingSelection;
      const place = places.find((p) => p.id === id);
      if (place) {
        pendingSelection = undefined;
        revealPlace(place);
        openedFrom = "elsewhere";
        // Not marked as pushed: this entry is the page itself, so back must leave the app, not the detail.
        ui.dispatch({ type: "select", id });
        history.replaceState(history.state, "", urlFor(filters.get(), id));
        fittedOnce = true;
      }
    }
    if (!fittedOnce && places.length > 0) {
      fittedOnce = true;
      fitToResults();
    }
  }

  function createPinRenderer(): PinRenderer {
    const colors = () => {
      const css = getComputedStyle(document.documentElement);
      return { label: css.getPropertyValue("--fg").trim(), halo: css.getPropertyValue("--bg-raised").trim() };
    };
    switch (pinRendererKind()) {
      case "dom":
        return createDomPinRenderer(view);
      case "raster":
        return createRasterPinRenderer(view, colors);
    }
  }

  filters.subscribe((state) => {
    const regionChanged = state.region !== lastRegion;
    lastRegion = state.region;
    rememberRegion(state.region);
    if (ui.get().page !== undefined) {
      // A page stays open while its filters change (the card it hid is checked when it closes); a new region closes it.
      if (regionChanged) leaveToList();
    } else if (ui.get().selectedId !== undefined) {
      deselect();
    }
    history.replaceState(history.state, "", urlFor(state, ui.get().selectedId));
    view.setRegion(regions.find((r) => r.id === state.region)!);
    if (regionChanged) fittedOnce = true; // setRegion fitted the bbox; don't refit to results
    refreshHours();
    render();
  });
  let lastRegion: RegionId = filters.get().region;

  bookmarks.subscribe(render);
  journal.subscribe((kinds) => {
    if (!kinds.has("checkin") && !kinds.has("photo")) return;
    checkinsVersion++;
    if (checkinSheet.isOpen()) checkinPanel.refresh();
    refreshJaplan();
    render();
  });
  refreshHours(); // a URL with open=1 starts the parser load straight away

  // Debug handle beside the map's: inspect panel scroll bookkeeping from the console.
  const dbg = (window as unknown as { __japlanning?: Record<string, unknown> }).__japlanning ?? {};
  dbg["panel"] = { get listScrollTop() { return listScrollTop; }, get shownMode() { return shownMode; }, content: panel.content, setHeight: panel.setHeight };
  dbg["basemaps"] = basemaps;
  dbg["location"] = { get position() { return position; }, watch, get state() { return view.locate.state; } };
  (window as unknown as { __japlanning: Record<string, unknown> }).__japlanning = dbg;

  render();
  void reload();

  function urlFor(state: FilterState, selectedId?: string): string {
    const params = toSearchParams(state, ctx);
    if (selectedId) params.set(SELECTED_PARAM, selectedId);
    const q = params.toString();
    return q ? `${location.pathname}?${q}` : location.pathname;
  }

  return { offerUpdate: (apply) => header.offerUpdate(apply) };
}

function initialState(params: URLSearchParams, ctx: UrlContext): FilterState {
  if ([...params.keys()].some((k) => k !== SELECTED_PARAM && k !== "pins")) return fromSearchParams(params, ctx);
  return defaultState(rememberedRegion() ?? ctx.defaultRegion);
}

function rememberedRegion(): RegionId | undefined {
  try {
    const v = localStorage.getItem(REGION_KEY);
    return regions.some((r) => r.id === v) ? (v as RegionId) : undefined;
  } catch {
    return undefined;
  }
}

function rememberRegion(region: RegionId): void {
  try {
    localStorage.setItem(REGION_KEY, region);
  } catch {
    /* private mode or storage blocked; the URL still carries it */
  }
}

/**
 * One line in the panel strip: nothing when everything is live,
 * otherwise the one thing worth knowing (updating, offline, or no data).
 */
function renderStatus(target: HTMLElement, results: LoadResult[], loading: boolean): void {
  let text = "";
  const stale = results.filter((r) => r.source === "cache" || r.source === "bundled");
  const missing = results.filter((r) => r.source === "none");
  if (loading) {
    text = results.length === 0 ? "Loading…" : "Updating…";
  } else if (missing.length > 0) {
    text = `No data for ${missing.map((r) => layers.find((l) => l.id === r.layerId)?.label ?? r.layerId).join(", ")}`;
  } else if (stale.length > 0) {
    const oldest = stale.reduce<Date | undefined>(
      (min, r) => (r.fetchedAt && (!min || r.fetchedAt < min) ? r.fetchedAt : min),
      undefined,
    );
    text = oldest ? `Offline · showing data from ${relativeTime(oldest)}` : "Offline · showing saved data";
  }
  target.textContent = text;
  target.hidden = text === "";
  target.classList.toggle("is-warning", missing.length > 0);
}

function relativeTime(d: Date): string {
  const mins = Math.round((Date.now() - d.getTime()) / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  if (mins < 60 * 48) return `${Math.round(mins / 60)} h ago`;
  return `${Math.round(mins / 1440)} d ago`;
}

function regionLabel(id: RegionId): string {
  return regions.find((r) => r.id === id)?.label ?? id;
}

/** Just the matching count; the total stops meaning much once every layer has pins. */
function countLabel(shown: number, total: number): string {
  if (total === 0) return "";
  return `${shown} place${shown === 1 ? "" : "s"}`;
}

/** Metres one screen pixel covers at a zoom and latitude (MapLibre draws the world 512 px wide at zoom 0). */
function metresPerPixel(zoom: number, lat: number): number {
  return (40_075_016.686 * Math.cos((lat * Math.PI) / 180)) / (512 * 2 ** zoom);
}

function note(text: string): HTMLParagraphElement {
  const p = document.createElement("p");
  p.className = "note";
  p.textContent = text;
  return p;
}

function el(tagName: string, className: string, html = ""): HTMLElement {
  const node = document.createElement(tagName);
  node.className = className;
  node.innerHTML = html;
  return node;
}

/** The subway lines hidden in the Lines panel, kept on this device (a per-viewer convenience: empty when storage is blocked). */
const HIDDEN_LINES_KEY = "japlanning.hiddenLines";

function loadHiddenLines(): Set<string> {
  try {
    const raw = localStorage.getItem(HIDDEN_LINES_KEY);
    const ids = raw ? (JSON.parse(raw) as unknown) : [];
    return new Set(Array.isArray(ids) ? ids.filter((x): x is string => typeof x === "string") : []);
  } catch {
    return new Set();
  }
}

function saveHiddenLines(hidden: ReadonlySet<string>): void {
  try {
    localStorage.setItem(HIDDEN_LINES_KEY, JSON.stringify([...hidden]));
  } catch {
    /* storage blocked: the choice lasts this session only */
  }
}
