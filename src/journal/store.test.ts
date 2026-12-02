import { describe, expect, it } from "vitest";
import { createJournal, createMemoryJournalStorage, type JournalStorage } from "./store.ts";

/** A clock the test moves by hand. */
function clock(start = 1_000) {
  let t = start;
  return { now: () => t, set: (v: number) => (t = v) };
}

describe("journal", () => {
  it("loads what's stored, leaving out junk and unknown kinds", async () => {
    const storage = createMemoryJournalStorage();
    storage.loadAll = async () => [
      { kind: "bookmark", id: "drinks:7", changedAt: 5 },
      { kind: "bookmark", id: "food:1", changedAt: 6, deleted: true },
      { kind: "nope", id: "x", changedAt: 1 },
      { kind: "toString", id: "x", changedAt: 1 },
      { kind: "bookmark", id: "", changedAt: 1 },
      { kind: "bookmark", id: "y", changedAt: "soon" },
      null,
      "bookmark",
    ];
    const j = createJournal(storage);
    await j.ready;
    expect(j.list("bookmark").map((r) => r.id)).toEqual(["drinks:7"]);
    expect(j.get("bookmark", "food:1")).toBeUndefined();
    expect(j.dump()).toHaveLength(2);
  });

  it("writes every change through, in order, and leaves a tombstone on remove", async () => {
    const storage = createMemoryJournalStorage();
    const c = clock();
    const j = createJournal(storage, c.now);
    await j.ready;
    j.put({ kind: "bookmark", id: "a" });
    j.remove("bookmark", "a");
    j.remove("bookmark", "never-there");
    await j.idle();
    expect([...storage.saved.values()]).toEqual([{ kind: "bookmark", id: "a", changedAt: 1_001, deleted: true }]);
  });

  it("stamps each change later than the last, even within one millisecond", async () => {
    const c = clock();
    const j = createJournal(createMemoryJournalStorage(), c.now);
    await j.ready;
    expect(j.put({ kind: "bookmark", id: "a" }).changedAt).toBe(1_000);
    j.remove("bookmark", "a");
    expect(j.dump()[0]!.changedAt).toBe(1_001);
    expect(j.put({ kind: "bookmark", id: "a" }).changedAt).toBe(1_002);
  });

  it("keeps a change made before the load finished over the stored copy", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const storage: JournalStorage = {
      loadAll: async () => {
        await gate;
        return [{ kind: "bookmark", id: "a", changedAt: 1 }];
      },
      save: async () => {},
    };
    const j = createJournal(storage, () => 50);
    j.remove("bookmark", "a"); // not loaded yet, so nothing to remove
    j.put({ kind: "bookmark", id: "b" });
    release();
    await j.ready;
    expect(j.list("bookmark").map((r) => r.id).sort()).toEqual(["a", "b"]);
  });

  it("patches some fields of a live record, dropping the ones set to undefined", async () => {
    const c = clock(10);
    const j = createJournal(createMemoryJournalStorage(), c.now);
    await j.ready;
    j.put({ kind: "checkin", id: "k", at: 1, createdAt: 1, zone: "Asia/Tokyo", placeId: "drinks:7", note: "hi" });
    const next = j.patch("checkin", "k", { placeId: undefined, note: "edited" })!;
    expect(next).toEqual({ kind: "checkin", id: "k", at: 1, createdAt: 1, zone: "Asia/Tokyo", note: "edited", changedAt: 11 });
    expect("placeId" in next).toBe(false);
    j.remove("checkin", "k");
    expect(j.patch("checkin", "k", { note: "too late" })).toBeUndefined();
    expect(j.patch("checkin", "never", { note: "x" })).toBeUndefined();
  });

  it("merges a backup record by record, the later change winning", async () => {
    const c = clock(100);
    const j = createJournal(createMemoryJournalStorage(), c.now);
    await j.ready;
    j.put({ kind: "bookmark", id: "kept-newer-here" }); // 100
    c.set(200);
    j.put({ kind: "bookmark", id: "removed-later-there" }); // 200
    const taken = j.merge([
      { kind: "bookmark", id: "kept-newer-here", changedAt: 50, deleted: true },
      { kind: "bookmark", id: "removed-later-there", changedAt: 300, deleted: true },
      { kind: "bookmark", id: "only-there", changedAt: 10 },
      { kind: "bogus", id: "x", changedAt: 1 },
    ]);
    expect(taken).toBe(2);
    expect(j.list("bookmark").map((r) => r.id).sort()).toEqual(["kept-newer-here", "only-there"]);
    // Merging the same backup again changes nothing.
    expect(j.merge(j.dump())).toBe(0);
  });

  it("tells subscribers which kinds changed, and nothing when nothing did", async () => {
    const j = createJournal(createMemoryJournalStorage([{ kind: "bookmark", id: "a", changedAt: 1 }]));
    const seen: string[][] = [];
    j.subscribe((kinds) => seen.push([...kinds]));
    await j.ready;
    j.put({ kind: "bookmark", id: "b" });
    j.merge([{ kind: "bookmark", id: "a", changedAt: 0 }]);
    expect(seen).toEqual([["bookmark"], ["bookmark"]]);
  });

  it("a failing save leaves the in-memory journal right", async () => {
    const j = createJournal({ loadAll: async () => [], save: async () => Promise.reject(new Error("quota")) });
    await j.ready;
    j.put({ kind: "bookmark", id: "x" });
    await j.idle();
    expect(j.get("bookmark", "x")).toBeDefined();
  });

  it("a failing load starts empty", async () => {
    const j = createJournal({ loadAll: async () => Promise.reject(new Error("blocked")), save: async () => {} });
    await j.ready;
    expect(j.dump()).toEqual([]);
  });
});
