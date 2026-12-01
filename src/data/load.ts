import { ICON_IDS } from "../config/icons.ts";
import { regionOptions } from "../config/regions.ts";
import { parseLayerCsv } from "./parse.ts";
import type { TextStore } from "./store.ts";
import type { LayerConfig, LayerId, LoadResult, ParseResult } from "./types.ts";

/** The subset of fetch the loader uses; narrow so tests can script it. */
export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export interface LoadDeps {
  fetch: FetchLike;
  store: TextStore;
  /** Clock, injectable for tests. */
  now: () => Date;
  /** Abort a network fetch after this long. Default 10 s. */
  timeoutMs?: number;
  /** Where the copy bundled with the site lives (the same file the network tier fetches). Default /data/<id>.csv. */
  bundledUrl?: (layerId: LayerId) => string;
  /**
   * When the bundled snapshot was taken, if its response carries no
   * Last-Modified header (tests do without one). The deployed site's always
   * does: GitHub Pages sends the deploy's time, which is the snapshot's.
   */
  bundledBuiltAt?: Date;
}

const DEFAULT_TIMEOUT_MS = 10_000;

export const cacheKey = (layerId: LayerId) => `layer:${layerId}`;

/** `unchanged`: the network confirmed the saved copy (a 304, or the same text), so its places still stand. */
type Attempt = { ok: true; result: LoadResult; unchanged?: boolean } | { ok: false; reason: string };
type Source = (layer: LayerConfig, deps: LoadDeps, parse: (text: string) => ParseResult) => Promise<Attempt>;

/**
 * Load one layer, trying the network, then the cached last good copy,
 * then the snapshot bundled with the site. The first source that both
 * fetches and parses wins. Bad data never overwrites a good cache.
 */
export async function loadLayer(layer: LayerConfig, deps: LoadDeps): Promise<LoadResult> {
  const parse = parserFor(layer);
  const reasons: string[] = [];
  for (const source of [fromNetwork, fromCache, fromBundled]) {
    const attempt = await source(layer, deps, parse);
    if (attempt.ok) return withReasons(attempt.result, reasons);
    reasons.push(attempt.reason);
  }
  return none(layer, reasons);
}

/**
 * Like loadLayer, but reports twice when it can: first whatever is on the
 * device (cache, else bundled snapshot) so the UI has something to show
 * at once, then the network result when it arrives. `emit` is called with
 * `final: true` exactly once; the promise resolves with that same result.
 */
export async function loadLayerStaged(
  layer: LayerConfig,
  deps: LoadDeps,
  emit: (result: LoadResult, final: boolean) => void,
): Promise<LoadResult> {
  const parse = parserFor(layer);

  let local: LoadResult | undefined;
  const localReasons: string[] = [];
  for (const source of [fromCache, fromBundled]) {
    const attempt = await source(layer, deps, parse);
    if (attempt.ok) {
      local = attempt.result;
      break;
    }
    localReasons.push(attempt.reason);
  }
  if (local) emit(local, false);

  const net = await fromNetwork(layer, deps, parse);
  // Unchanged: keep the local result's places (the same array), so the app can see nothing moved and skip a redraw.
  const final = net.ok
    ? net.unchanged && local
      ? { ...net.result, places: local.places, warnings: local.warnings }
      : net.result
    : local
      ? withReasons(local, [net.reason])
      : none(layer, [net.reason, ...localReasons]);
  emit(final, true);
  return final;
}

/**
 * A data file that isn't a layer (Japlan's flights.csv and plans.csv,
 * docs/proposals/m8b-day-timetable.md): the saved copy first, then a
 * conditional refresh, as for the places (docs/proposals/weak-signal.md).
 * `emit` gets the text whenever it changes: the saved copy at once, then the
 * network's only if it differs. Offline or stalled, the saved copy stands.
 */
export async function loadFileStaged(file: string, deps: LoadDeps, emit: (text: string) => void): Promise<void> {
  const key = `file:${file}`;
  const saved = await deps.store.get(key).catch(() => undefined);
  if (saved) emit(saved.text);
  try {
    const got = await fetchText(deps, `/data/${file}`, saved?.etag);
    if (got.notModified && !saved) return;
    const text = got.notModified ? saved!.text : got.text;
    const etag = got.etag ?? saved?.etag;
    await deps.store.set(key, { text, fetchedAt: deps.now().toISOString(), ...(etag ? { etag } : {}) });
    if (text !== saved?.text) emit(text);
  } catch {
    /* no network: the saved copy (if any) stands */
  }
}

/** Load every layer in parallel. One failing never blocks the others. */
export function loadAllLayers(layers: LayerConfig[], deps: LoadDeps): Promise<LoadResult[]> {
  return Promise.all(layers.map((layer) => loadLayer(layer, deps)));
}

/**
 * Staged load of every layer. `onChange` gets the latest result per layer
 * (in `layers` order, layers with nothing yet omitted) after every
 * emission; `done` is true on the last one.
 */
export async function loadAllLayersStaged(
  layers: LayerConfig[],
  deps: LoadDeps,
  onChange: (results: LoadResult[], done: boolean) => void,
): Promise<LoadResult[]> {
  const latest = new Map<LayerId, LoadResult>();
  let finals = 0;
  return Promise.all(
    layers.map((layer) =>
      loadLayerStaged(layer, deps, (result, final) => {
        latest.set(layer.id, result);
        if (final) finals++;
        const results = layers.map((l) => latest.get(l.id)).filter((r): r is LoadResult => r !== undefined);
        onChange(results, finals === layers.length);
      }),
    ),
  );
}

// ---- sources ----

/**
 * The network copy, asked for conditionally (docs/proposals/weak-signal.md):
 * the saved copy's ETag goes along as If-None-Match, so an unchanged file
 * is an empty 304 rather than the whole CSV, which matters on weak signal.
 * The same text under a new ETag (every deploy re-tags every file) also
 * counts as unchanged.
 */
const fromNetwork: Source = async (layer, deps, parse) => {
  try {
    const key = cacheKey(layer.id);
    const saved = await deps.store.get(key).catch(() => undefined);
    const got = await fetchText(deps, layer.dataUrl, saved?.etag);
    if (got.notModified && !saved) throw new Error("HTTP 304 without a saved copy");
    const text = got.notModified ? saved!.text : got.text;
    const unchanged = saved !== undefined && text === saved.text;
    const parsed = parse(text); // throws ParseError on an unusable sheet
    const fetchedAt = deps.now();
    await deps.store.set(key, { text, fetchedAt: fetchedAt.toISOString(), ...((got.etag ?? saved?.etag) ? { etag: got.etag ?? saved?.etag } : {}) });
    return { ok: true, unchanged, result: { layerId: layer.id, source: "network", fetchedAt, ...parsed } };
  } catch (e) {
    return { ok: false, reason: `network: ${describe(e)}` };
  }
};

const fromCache: Source = async (layer, deps, parse) => {
  try {
    const cached = await deps.store.get(cacheKey(layer.id));
    if (!cached) return { ok: false, reason: "cache: empty" };
    const parsed = parse(cached.text);
    return {
      ok: true,
      result: { layerId: layer.id, source: "cache", fetchedAt: new Date(cached.fetchedAt), ...parsed },
    };
  } catch (e) {
    return { ok: false, reason: `cache: ${describe(e)}` };
  }
};

const fromBundled: Source = async (layer, deps, parse) => {
  try {
    const url = (deps.bundledUrl ?? defaultBundledUrl)(layer.id);
    const { text, lastModified } = await fetchText(deps, url);
    const parsed = parse(text);
    // Dated by the file itself, not the app's build stamp, which follows code changes only (vite.config.ts).
    return {
      ok: true,
      result: { layerId: layer.id, source: "bundled", fetchedAt: lastModified ?? deps.bundledBuiltAt, ...parsed },
    };
  } catch (e) {
    return { ok: false, reason: `bundled: ${describe(e)}` };
  }
};

// ---- helpers ----

/** The app's parser: a place marked Permanently closed never reaches it (no pin, row, search hit or count). */
function parserFor(layer: LayerConfig): (text: string) => ParseResult {
  return (text) => {
    const result = parseLayerCsv(text, layer, { ...regionOptions(), icons: ICON_IDS });
    return { ...result, places: result.places.filter((p) => !p.closed) };
  };
}

function withReasons(result: LoadResult, reasons: string[]): LoadResult {
  return reasons.length === 0 ? result : { ...result, error: reasons.join("; ") };
}

function none(layer: LayerConfig, reasons: string[]): LoadResult {
  return { layerId: layer.id, source: "none", places: [], warnings: [], error: reasons.join("; ") };
}

const defaultBundledUrl = (layerId: LayerId) => `/data/${layerId}.csv`;

interface Fetched {
  text: string;
  lastModified?: Date;
  etag?: string;
  /** The server answered 304 to `etag`: `text` is empty and the caller's saved copy stands. */
  notModified?: boolean;
}

/**
 * GET a URL as text, with its Last-Modified date and ETag when the server
 * sends them; fails on other non-2xx or after the timeout. With `etag`, the
 * request is conditional and a 304 comes back as `notModified`.
 * `cache: "no-store"` bypasses the browser's HTTP cache so our store is the
 * only cache in play; a conditional header set by the page passes through
 * it untouched, and the 304 reaches us as itself.
 */
async function fetchText(deps: LoadDeps, url: string, etag?: string): Promise<Fetched> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), deps.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  try {
    const init: RequestInit = { cache: "no-store", signal: controller.signal };
    if (etag) init.headers = { "If-None-Match": etag };
    const res = await deps.fetch(url, init);
    const tag = res.headers.get("ETag") ?? undefined;
    if (res.status === 304 && etag) return { text: "", etag: tag ?? etag, notModified: true };
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await res.text();
    const header = res.headers.get("Last-Modified");
    const date = header ? new Date(header) : undefined;
    return { text, etag: tag, lastModified: date && !Number.isNaN(date.getTime()) ? date : undefined };
  } finally {
    clearTimeout(timer);
  }
}

function describe(e: unknown): string {
  if (e instanceof Error) return e.name === "AbortError" ? "timeout" : e.message;
  return String(e);
}
