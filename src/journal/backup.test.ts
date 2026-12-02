import { describe, expect, it } from "vitest";
import { batches, loadBackupState, parseBackup, pendingSince, planBackup, restoreFrom, saveBackupState, type BackupState } from "./backup.ts";
import { createMemoryPhotoBlobs } from "./photos.ts";
import { createJournal, createMemoryJournalStorage, type JournalRecord, type PhotoRecord } from "./store.ts";

const checkin = (id: string, changedAt: number): JournalRecord => ({ kind: "checkin", id, changedAt, at: changedAt, createdAt: changedAt, zone: "Asia/Tokyo" });
const photo = (id: string, checkinId: string, addedAt: number, extra: Partial<PhotoRecord> = {}): PhotoRecord => ({
  kind: "photo", id, checkinId, addedAt, changedAt: addedAt, source: "library", width: 4, height: 3, type: "image/jpeg", bytes: 10, ...extra,
});
const nameOf = (p: PhotoRecord) => `japlan-2026-12-18-0741-${p.id.slice(0, 4)}.jpg`;

describe("backup", () => {
  it("carries every record, and only the photos not backed up yet", () => {
    const records = [checkin("c1", 100), photo("aaaa1111", "c1", 101), photo("bbbb2222", "c1", 102), photo("gone0000", "c1", 103, { deleted: true }), { kind: "bookmark", id: "drinks:7", changedAt: 5 } as JournalRecord];
    const state: BackupState = { at: 90, photos: { aaaa1111: "japlan-old-name.jpg" } };
    const { json, newPhotos } = planBackup(records, state, nameOf, Date.UTC(2026, 11, 18));
    expect(json.records).toHaveLength(5);
    expect(json.madeAt).toBe("2026-12-18T00:00:00.000Z");
    expect(json.photos).toEqual({ aaaa1111: "japlan-old-name.jpg", bbbb2222: "japlan-2026-12-18-0741-bbbb.jpg" });
    expect(newPhotos).toEqual([{ id: "bbbb2222", name: "japlan-2026-12-18-0741-bbbb.jpg" }]);
    expect(pendingSince(records, state)).toEqual({ changes: 1, photos: 1 });
    expect(pendingSince(records, { photos: {} })).toEqual({ changes: 2, photos: 2 });
  });

  it("never gives two photos the same file name", () => {
    const records = [photo("abcd0001", "c", 1), photo("abcd0002", "c", 2)];
    const { newPhotos } = planBackup(records, { photos: {} }, nameOf, 0);
    expect(newPhotos.map((p) => p.name)).toEqual(["japlan-2026-12-18-0741-abcd.jpg", "japlan-2026-12-18-0741-abcd0002.jpg"]);
  });

  it("splits a big backup into share-sheet batches, the JSON first", () => {
    const f = (size: number) => ({ size });
    const json = f(1);
    expect(batches(json, [f(40), f(40), f(40), f(40)], 100, 30).map((b) => b.length)).toEqual([3, 2]);
    expect(batches(json, [f(10), f(10), f(10)], 100, 2).map((b) => b.length)).toEqual([2, 2]);
    expect(batches(json, [f(500)], 100, 30).map((b) => b.length)).toEqual([1, 1]);
  });

  it("keeps its state on the device, ignoring junk", () => {
    const store = new Map<string, string>();
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
    saveBackupState({ at: 5, photos: { a: "a.jpg" } }, storage);
    expect(loadBackupState(storage)).toEqual({ at: 5, photos: { a: "a.jpg" } });
    store.set("japlan-backup:v1", '{"at":"soon","photos":{"a":3,"b":"b.jpg"}}');
    expect(loadBackupState(storage)).toEqual({ photos: { b: "b.jpg" } });
    store.set("japlan-backup:v1", "{not json");
    expect(loadBackupState(storage)).toEqual({ photos: {} });
  });

  it("reads only this app's backup files", () => {
    expect(parseBackup('{"app":"japlanning","kind":"backup","version":1,"madeAt":"x","records":[],"photos":{"p":"p.jpg","q":1}}')?.photos).toEqual({ p: "p.jpg" });
    expect(parseBackup('{"app":"other","kind":"backup","version":1,"records":[]}')).toBeUndefined();
    expect(parseBackup("[]")).toBeUndefined();
    expect(parseBackup("nope")).toBeUndefined();
  });
});

describe("restore", () => {
  const prepare = async (file: Blob) => ({ full: file, display: new Blob(["d"]), thumb: new Blob(["t"]), width: 4, height: 3 });
  const backupFile = (records: JournalRecord[], photos: Record<string, string>, madeAt = "2026-12-18T12:00:00.000Z") =>
    new File([JSON.stringify({ app: "japlanning", kind: "backup", version: 1, madeAt, records, photos })], "japlan-backup.json", { type: "application/json" });

  it("onto a wiped phone: every record back, photos from the picked files, the missing ones counted", async () => {
    const journal = createJournal(createMemoryJournalStorage());
    const blobs = createMemoryPhotoBlobs();
    await journal.ready;
    const state: BackupState = { photos: {} };
    const files = [
      backupFile([checkin("c1", 100), photo("p1", "c1", 101), photo("p2", "c1", 102), { kind: "bookmark", id: "drinks:7", changedAt: 5 }], { p1: "one.jpg", p2: "two.jpg" }),
      new File(["jpeg one"], "one.jpg", { type: "image/jpeg" }),
      new File(["something else"], "unrelated.jpg", { type: "image/jpeg" }),
    ];
    const progress: number[] = [];
    const result = await restoreFrom(files, { journal, blobs, prepare, state, onProgress: (done) => progress.push(done) });
    expect(result).toEqual({ backups: 1, records: 4, photos: 1, missing: 1 });
    expect(await (await blobs.get("p1", "full"))!.text()).toBe("jpeg one");
    expect(await blobs.get("p2", "full")).toBeUndefined();
    expect(journal.list("bookmark").map((r) => r.id)).toEqual(["drinks:7"]);
    // Both count as backed up: the missing one is in the folder, just not picked.
    expect(state).toEqual({ at: Date.parse("2026-12-18T12:00:00.000Z"), photos: { p1: "one.jpg", p2: "two.jpg" } });
    expect(progress.at(-1)).toBe(2);
  });

  it("twice, or onto a phone with newer changes, loses nothing", async () => {
    const journal = createJournal(createMemoryJournalStorage(), () => 500);
    const blobs = createMemoryPhotoBlobs();
    await journal.ready;
    journal.put({ kind: "checkin", id: "c1", at: 1, createdAt: 1, zone: "Asia/Tokyo", note: "newer here" }); // changedAt 500
    const files = [backupFile([{ ...checkin("c1", 100), note: "older" } as JournalRecord], {})];
    const state: BackupState = { photos: {} };
    expect((await restoreFrom(files, { journal, blobs, prepare, state })).records).toBe(0);
    expect(journal.get("checkin", "c1")?.note).toBe("newer here");
    expect((await restoreFrom(files, { journal, blobs, prepare, state })).records).toBe(0);
  });

  it("refuses a pick without a backup file", async () => {
    const journal = createJournal(createMemoryJournalStorage());
    await expect(restoreFrom([new File(["x"], "one.jpg")], { journal, blobs: createMemoryPhotoBlobs(), prepare, state: { photos: {} } })).rejects.toThrow(/japlan-backup\.json/);
  });
});
