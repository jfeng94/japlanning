import { createStore, get } from "idb-keyval";
import type { Journal } from "../journal/store.ts";

/**
 * Bookmarks: the places marked on this device, never in the sheet. Since
 * 2026-12-02 they're records in the journal (src/journal/store.ts), so a
 * backup carries them and a restore merges them.
 */

export interface Bookmarks {
  has(id: string): boolean;
  toggle(id: string): void;
  /** The current set; treat as read-only. */
  all(): ReadonlySet<string>;
  readonly size: number;
  subscribe(listener: () => void): () => void;
  /** Resolves once the stored set has been loaded. */
  readonly ready: Promise<void>;
}

/** Where bookmarks lived before the journal: one array of place ids under one key. */
export type LegacyBookmarks = () => Promise<string[]>;

export function idbLegacyBookmarks(dbName = "japlanning", storeName = "kv"): LegacyBookmarks {
  const store = createStore(dbName, storeName);
  return async () => {
    const v = await get<unknown>("bookmarks:v1", store);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  };
}

/**
 * A view of the journal's bookmark records as a set. With `legacy`, a
 * journal that has never held a bookmark (not even a removed one) first
 * takes in the old key's ids. The old key is left as it was, so going back
 * to an older build still finds them.
 */
export function createBookmarks(journal: Journal, legacy?: LegacyBookmarks): Bookmarks {
  let ids = new Set<string>();
  const listeners = new Set<() => void>();
  const refresh = () => {
    ids = new Set(journal.list("bookmark").map((r) => r.id));
    for (const l of [...listeners]) l();
  };

  journal.subscribe((kinds) => {
    if (kinds.has("bookmark")) refresh();
  });

  const ready = journal.ready
    .then(async () => {
      if (!legacy || journal.dump().some((r) => r.kind === "bookmark")) return;
      for (const id of await legacy()) journal.put({ kind: "bookmark", id });
    })
    .catch((e: unknown) => console.warn("bookmark migration failed", e));

  return {
    has: (id) => ids.has(id),
    toggle(id) {
      if (ids.has(id)) journal.remove("bookmark", id);
      else journal.put({ kind: "bookmark", id });
    },
    all: () => ids,
    get size() {
      return ids.size;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    ready,
  };
}
