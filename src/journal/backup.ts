/**
 * Backup and restore (docs/proposals/check-ins.md, step 4): the journal and
 * its photos copied out to Files through the share sheet, and merged back
 * in from there.
 *
 * A backup is a set of files meant to live together in one folder:
 * - `japlan-backup.json`: every journal record (check-ins, photos' records,
 *   bookmarks, tombstones included), and the file name of every photo;
 * - each photo at full size, as an ordinary JPEG named by when it was taken.
 * Each backup carries the JSON (saved over the last one) and only the
 * photos not backed up yet, so a day's backup is small.
 *
 * A web app on iOS can only hand files out from a tap (navigator.share)
 * and only read them back when they're picked, so neither direction can
 * run by itself (Jerry asked, 2026-12-02; a sync service would be the way).
 */
import type { Journal, JournalRecord, PhotoRecord } from "./store.ts";
import type { PhotoBlobs, Prepared } from "./photos.ts";

export const BACKUP_FILE = "japlan-backup.json";

export interface BackupFile {
  app: "japlanning";
  kind: "backup";
  version: 1;
  /** ISO time it was made. */
  madeAt: string;
  records: JournalRecord[];
  /** Each photo's file name in the backup folder, by photo id. */
  photos: Record<string, string>;
}

/** What this phone remembers about its backups: when, and which photo went out under which name. */
export interface BackupState {
  at?: number;
  photos: Record<string, string>;
}

const STATE_KEY = "japlan-backup:v1";

export function loadBackupState(storage: Pick<Storage, "getItem"> | undefined = safeLocalStorage()): BackupState {
  try {
    const v: unknown = JSON.parse(storage?.getItem(STATE_KEY) ?? "null");
    if (typeof v !== "object" || v === null) return { photos: {} };
    const o = v as Record<string, unknown>;
    const photos: Record<string, string> = {};
    if (typeof o.photos === "object" && o.photos !== null) {
      for (const [id, name] of Object.entries(o.photos)) if (typeof name === "string") photos[id] = name;
    }
    return { ...(typeof o.at === "number" && Number.isFinite(o.at) ? { at: o.at } : {}), photos };
  } catch {
    return { photos: {} };
  }
}

export function saveBackupState(state: BackupState, storage: Pick<Storage, "setItem"> | undefined = safeLocalStorage()): void {
  try {
    storage?.setItem(STATE_KEY, JSON.stringify(state));
  } catch {
    /* private mode or full: the next backup carries these photos again */
  }
}

function safeLocalStorage(): Storage | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

/** What the next backup would carry, for Settings' line. */
export function pendingSince(records: readonly JournalRecord[], state: BackupState): { changes: number; photos: number } {
  const changes = records.filter((r) => r.kind !== "photo" && (state.at === undefined || r.changedAt > state.at)).length;
  const photos = records.filter((r) => r.kind === "photo" && !r.deleted && state.photos[r.id] === undefined).length;
  return { changes, photos };
}

/**
 * The next backup: the JSON with every record and every live photo's file
 * name, and the photos not backed up yet with the names they'll go out
 * under. A photo already out keeps the name it was saved as.
 */
export function planBackup(
  records: readonly JournalRecord[],
  state: BackupState,
  nameOf: (photo: PhotoRecord) => string,
  now: number,
): { json: BackupFile; newPhotos: { id: string; name: string }[] } {
  const photos: Record<string, string> = {};
  const used = new Set(Object.values(state.photos));
  const newPhotos: { id: string; name: string }[] = [];
  const live = records.filter((r): r is PhotoRecord => r.kind === "photo" && !r.deleted).sort((a, b) => a.addedAt - b.addedAt);
  for (const p of live) {
    const saved = state.photos[p.id];
    if (saved !== undefined) {
      photos[p.id] = saved;
      continue;
    }
    let name = nameOf(p);
    // Two photos in one minute whose ids start alike: the whole id tells them apart.
    if (used.has(name)) name = name.replace(/-[^-]+(\.\w+)$/, `-${p.id}$1`);
    used.add(name);
    photos[p.id] = name;
    newPhotos.push({ id: p.id, name });
  }
  return {
    json: { app: "japlanning", kind: "backup", version: 1, madeAt: new Date(now).toISOString(), records: records.map((r) => ({ ...r })), photos },
    newPhotos,
  };
}

/**
 * Split files into share-sheet batches: the first holds the JSON, each at
 * most `maxBytes` and `maxCount` (a single bigger file goes alone). Several
 * hundred MB in one share is asking iOS too much.
 */
export function batches<T extends { size: number }>(first: T, rest: readonly T[], maxBytes = 100e6, maxCount = 30): T[][] {
  const out: T[][] = [[first]];
  let bytes = first.size;
  for (const f of rest) {
    const current = out[out.length - 1]!;
    if (current.length >= maxCount || (bytes + f.size > maxBytes && current.length > 0)) {
      out.push([f]);
      bytes = f.size;
    } else {
      current.push(f);
      bytes += f.size;
    }
  }
  return out;
}

/** A backup file's contents, or undefined if it isn't one this app made. */
export function parseBackup(text: string): BackupFile | undefined {
  try {
    const v = JSON.parse(text) as Partial<BackupFile>;
    if (v?.app !== "japlanning" || v.kind !== "backup" || v.version !== 1 || !Array.isArray(v.records)) return undefined;
    const photos: Record<string, string> = {};
    if (typeof v.photos === "object" && v.photos !== null) {
      for (const [id, name] of Object.entries(v.photos)) if (typeof name === "string") photos[id] = name;
    }
    return { app: "japlanning", kind: "backup", version: 1, madeAt: typeof v.madeAt === "string" ? v.madeAt : "", records: v.records, photos };
  } catch {
    return undefined;
  }
}

export interface RestoreResult {
  /** Backup files read. */
  backups: number;
  /** Records taken in because they were new or newer than this phone's. */
  records: number;
  /** Photos brought back from the picked files. */
  photos: number;
  /** Photos the backup names that weren't among the picked files. */
  missing: number;
}

export interface RestoreDeps {
  journal: Journal;
  blobs: PhotoBlobs;
  /** Shrink a photo into its three copies (photos.ts' preparePhoto). */
  prepare(file: Blob): Promise<Prepared>;
  state: BackupState;
  onProgress?(done: number, total: number): void;
}

/**
 * Merge picked backup files in: every JSON's records (the later change
 * winning, so restoring twice or onto a phone with newer check-ins loses
 * nothing), then each photo this phone lacks, from the picked file of its
 * name. Restored photos count as backed up. Mutates `deps.state`.
 */
export async function restoreFrom(files: readonly File[], deps: RestoreDeps): Promise<RestoreResult> {
  const backups: BackupFile[] = [];
  for (const f of files) {
    if (!/\.json$/i.test(f.name) && f.type !== "application/json") continue;
    const b = parseBackup(await f.text());
    if (b) backups.push(b);
  }
  if (backups.length === 0) throw new Error(`No backup among the files picked: choose ${BACKUP_FILE} too.`);

  let records = 0;
  const nameOf = new Map<string, string>();
  for (const b of backups) {
    records += deps.journal.merge(b.records);
    for (const [id, name] of Object.entries(b.photos)) nameOf.set(id, name);
    const made = Date.parse(b.madeAt);
    if (Number.isFinite(made) && (deps.state.at === undefined || made > deps.state.at)) deps.state.at = made;
  }

  const byName = new Map(files.map((f) => [f.name, f]));
  const wanted = deps.journal.list("photo");
  let photos = 0;
  let missing = 0;
  let done = 0;
  for (const p of wanted) {
    deps.onProgress?.(done++, wanted.length);
    const name = nameOf.get(p.id);
    if (await deps.blobs.get(p.id, "full")) {
      if (name) deps.state.photos[p.id] = name;
      continue;
    }
    // It's in the backup folder, picked or not: the next backup needn't carry it again.
    if (name) deps.state.photos[p.id] = name;
    const file = name ? byName.get(name) : undefined;
    if (!file || !name) {
      missing++;
      continue;
    }
    const prepared = await deps.prepare(file);
    await deps.blobs.put(p.id, "full", prepared.full);
    await deps.blobs.put(p.id, "display", prepared.display);
    await deps.blobs.put(p.id, "thumb", prepared.thumb);
    deps.state.photos[p.id] = name;
    photos++;
  }
  deps.onProgress?.(wanted.length, wanted.length);
  return { backups: backups.length, records, photos, missing };
}
