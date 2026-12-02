import { createStore, set, values } from "idb-keyval";

/**
 * The journal: what the app records on this device, as opposed to what it
 * downloads (docs/proposals/check-ins.md). Bookmarks today, check-ins next.
 *
 * Each record is keyed by its kind and id, and every change stamps its
 * `changedAt`. Removing one leaves a tombstone (`deleted: true`) instead of
 * forgetting it, so two copies of the journal (the phone and a backup, or
 * one day a server) merge record by record, the later change winning,
 * and "deleted here" never reads as "never seen".
 *
 * The journal is held in memory and written through to storage, one record
 * per write, in the order the changes were made.
 */

interface Base {
  id: string;
  /** Epoch ms of the last change, always later than the one before it. */
  changedAt: number;
  deleted?: true;
}

/** A bookmarked place; the id is the place's id ("drinks:7"). */
export interface BookmarkRecord extends Base {
  kind: "bookmark";
}

/** Where the phone was: a check-in away from a known place (docs/proposals/check-ins.md). */
export interface Spot {
  lat: number;
  lng: number;
  /** Metres, as the device reported it. */
  accuracy: number;
}

/** A check-in: at a place in the data, or at a spot, or (no fix yet) neither. */
export interface CheckinRecord extends Base {
  kind: "checkin";
  /** The moment, epoch ms; editable ("I was here at lunch"). */
  at: number;
  /** The IANA zone it's shown in: its place's region's, the region holding its spot, else the phone's. */
  zone: string;
  placeId?: string;
  spot?: Spot;
  /** A name of your own for a check-in away from places ("The heron bridge"); a place's name wins. */
  name?: string;
  note?: string;
  /** Epoch ms when it was made. */
  createdAt: number;
}

/**
 * A photo on a check-in. The record holds what it is; the image itself
 * (full size as iOS handed it over, a copy to show, a thumbnail) is in its
 * own database (src/journal/photos.ts), since loading every record at
 * launch must not read megabytes.
 */
export interface PhotoRecord extends Base {
  kind: "photo";
  checkinId: string;
  /** Epoch ms when it was added; the check-in's photos go in this order. */
  addedAt: number;
  /** Taken with the camera from the app, or picked from the library. */
  source: "camera" | "library";
  /** Where it was taken: the phone's position for a camera photo, the photo's own GPS tag for a picked one. */
  spot?: Spot;
  /** The full image's size in px, the way up it's shown. */
  width: number;
  height: number;
  /** The full image's type ("image/jpeg"). */
  type: string;
  /** All three copies together, for Settings' count of what the app holds. */
  bytes: number;
}

export type JournalRecord = BookmarkRecord | CheckinRecord | PhotoRecord;
export type RecordKind = JournalRecord["kind"];
export type RecordOf<K extends RecordKind> = Extract<JournalRecord, { kind: K }>;
/** A record as a caller writes it, of any kind; the journal stamps `changedAt`. */
export type Draft = { [K in RecordKind]: Omit<RecordOf<K>, "changedAt" | "deleted"> }[RecordKind];

/** Checks for what storage or a backup hands back, by kind; anything else is ignored. */
const VALID: Record<RecordKind, (r: Record<string, unknown>) => boolean> = {
  bookmark: () => true,
  checkin: (r) =>
    isFiniteNumber(r.at) &&
    isFiniteNumber(r.createdAt) &&
    typeof r.zone === "string" &&
    r.zone !== "" &&
    (r.placeId === undefined || typeof r.placeId === "string") &&
    (r.note === undefined || typeof r.note === "string") &&
    (r.name === undefined || typeof r.name === "string") &&
    (r.spot === undefined || isSpot(r.spot)),
  photo: (r) =>
    typeof r.checkinId === "string" &&
    r.checkinId !== "" &&
    isFiniteNumber(r.addedAt) &&
    (r.source === "camera" || r.source === "library") &&
    (r.spot === undefined || isSpot(r.spot)) &&
    isFiniteNumber(r.width) &&
    isFiniteNumber(r.height) &&
    typeof r.type === "string" &&
    isFiniteNumber(r.bytes),
};

function isFiniteNumber(x: unknown): x is number {
  return typeof x === "number" && Number.isFinite(x);
}

function isSpot(x: unknown): x is Spot {
  if (typeof x !== "object" || x === null) return false;
  const s = x as Record<string, unknown>;
  return isFiniteNumber(s.lat) && isFiniteNumber(s.lng) && isFiniteNumber(s.accuracy) && Math.abs(s.lat) <= 90 && Math.abs(s.lng) <= 180;
}

/** Where the journal keeps its records. */
export interface JournalStorage {
  loadAll(): Promise<unknown[]>;
  save(record: JournalRecord): Promise<void>;
}

export const recordKey = (r: { kind: RecordKind; id: string }): string => `${r.kind}:${r.id}`;

/**
 * IndexedDB, in a database of its own: idb-keyval can only create a store
 * when it creates the database, and loading every record at launch must not
 * walk past the map Blobs in the app's other database.
 */
export function createIdbJournalStorage(dbName = "japlanning-journal", storeName = "records"): JournalStorage {
  const store = createStore(dbName, storeName);
  return {
    loadAll: () => values(store),
    save: (record) => set(recordKey(record), record, store),
  };
}

/** In memory, for tests. `saved` shows what reached storage. */
export function createMemoryJournalStorage(initial: unknown[] = []): JournalStorage & { saved: Map<string, JournalRecord> } {
  const saved = new Map<string, JournalRecord>();
  for (const r of initial) if (isRecord(r)) saved.set(recordKey(r), r);
  return {
    saved,
    loadAll: async () => [...saved.values()].map((r) => ({ ...r })),
    save: async (record) => {
      saved.set(recordKey(record), { ...record });
    },
  };
}

export interface Journal {
  /** Resolves once the stored records are loaded (or failed to load: the journal then starts empty). */
  readonly ready: Promise<void>;
  /** A kind's live records, tombstones left out. */
  list<K extends RecordKind>(kind: K): RecordOf<K>[];
  /** One live record, or undefined if there's none or it was removed. */
  get<K extends RecordKind>(kind: K, id: string): RecordOf<K> | undefined;
  /** Add or replace a record, stamped now. */
  put<D extends Draft>(draft: D): RecordOf<D["kind"]>;
  /**
   * Change some fields of a live record, stamped now; a field set to
   * undefined is dropped. Returns the new record, or undefined if there's
   * no live record to change.
   */
  patch<K extends RecordKind>(kind: K, id: string, fields: Partial<Omit<RecordOf<K>, "kind" | "id" | "changedAt" | "deleted">>): RecordOf<K> | undefined;
  /** Remove a record, leaving a tombstone. Nothing happens if it isn't there. */
  remove(kind: RecordKind, id: string): void;
  /** Take in records from elsewhere (a backup): each replaces ours if it changed later. Returns how many did. */
  merge(records: readonly unknown[]): number;
  /** Every record, tombstones included: what a backup writes out. */
  dump(): JournalRecord[];
  /** Called after every change, with the kinds that changed (on load too). */
  subscribe(listener: (kinds: ReadonlySet<RecordKind>) => void): () => void;
  /** Resolves when every change so far has been written to storage. */
  idle(): Promise<void>;
}

export function createJournal(storage: JournalStorage, now: () => number = Date.now): Journal {
  const records = new Map<string, JournalRecord>();
  const listeners = new Set<(kinds: ReadonlySet<RecordKind>) => void>();
  let queue: Promise<void> = Promise.resolve();

  const notify = (kinds: Set<RecordKind>) => {
    if (kinds.size === 0) return;
    for (const l of [...listeners]) l(kinds);
  };
  const write = (record: JournalRecord) => {
    queue = queue.then(() => storage.save(record)).catch((e: unknown) => console.warn("journal save failed", e));
  };
  /** Later than now and than the record's last change, so the newest change always wins a merge. */
  const stamp = (key: string) => Math.max(now(), (records.get(key)?.changedAt ?? 0) + 1);

  /** Keep each incoming record that changed later than ours; how many, and their kinds. */
  const takeNewer = (incoming: readonly unknown[], save: boolean) => {
    const kinds = new Set<RecordKind>();
    let taken = 0;
    for (const r of incoming) {
      if (!isRecord(r)) continue;
      const key = recordKey(r);
      const ours = records.get(key);
      if (ours && ours.changedAt >= r.changedAt) continue;
      const copy = { ...r } as JournalRecord;
      records.set(key, copy);
      if (save) write(copy);
      kinds.add(r.kind);
      taken++;
    }
    return { kinds, taken };
  };

  const ready = storage
    .loadAll()
    // A change made before the load finished is newer than anything stored, so it stays.
    .then((stored) => notify(takeNewer(stored, false).kinds))
    .catch((e: unknown) => console.warn("journal load failed", e));

  const live = (r: JournalRecord | undefined) => (r && !r.deleted ? r : undefined);

  return {
    ready,
    list<K extends RecordKind>(kind: K) {
      return [...records.values()].filter((r): r is RecordOf<K> => r.kind === kind && !r.deleted);
    },
    get<K extends RecordKind>(kind: K, id: string) {
      return live(records.get(recordKey({ kind, id }))) as RecordOf<K> | undefined;
    },
    put<D extends Draft>(draft: D) {
      const key = recordKey(draft);
      const record = { ...draft, changedAt: stamp(key) } as unknown as RecordOf<D["kind"]>;
      records.set(key, record);
      write(record);
      notify(new Set([draft.kind]));
      return record;
    },
    patch(kind, id, fields) {
      const current = live(records.get(recordKey({ kind, id })));
      if (!current) return undefined;
      const next: Record<string, unknown> = { ...current, ...fields };
      delete next["changedAt"];
      for (const k of Object.keys(next)) if (next[k] === undefined) delete next[k];
      return this.put(next as unknown as Draft) as RecordOf<typeof kind>;
    },
    remove(kind, id) {
      const key = recordKey({ kind, id });
      if (!live(records.get(key))) return;
      const tombstone = { kind, id, changedAt: stamp(key), deleted: true } as JournalRecord;
      records.set(key, tombstone);
      write(tombstone);
      notify(new Set([kind]));
    },
    merge(incoming) {
      const { kinds, taken } = takeNewer(incoming, true);
      notify(kinds);
      return taken;
    },
    dump: () => [...records.values()].map((r) => ({ ...r })),
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    idle: () => queue,
  };
}

function isRecord(x: unknown): x is JournalRecord {
  if (typeof x !== "object" || x === null) return false;
  const r = x as Record<string, unknown>;
  if (typeof r.id !== "string" || r.id === "") return false;
  if (typeof r.changedAt !== "number" || !Number.isFinite(r.changedAt)) return false;
  if (r.deleted !== undefined && r.deleted !== true) return false;
  if (typeof r.kind !== "string" || !Object.hasOwn(VALID, r.kind)) return false;
  return r.deleted === true || VALID[r.kind as RecordKind](r);
}
