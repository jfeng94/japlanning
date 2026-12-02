import { describe, expect, it } from "vitest";
import { createJournal, createMemoryJournalStorage } from "../journal/store.ts";
import { createBookmarks } from "./bookmarks.ts";

describe("bookmarks on the journal", () => {
  it("loads the stored set and reports ready", async () => {
    const j = createJournal(
      createMemoryJournalStorage([
        { kind: "bookmark", id: "a", changedAt: 1 },
        { kind: "bookmark", id: "b", changedAt: 2 },
      ]),
    );
    const b = createBookmarks(j);
    expect(b.size).toBe(0); // not loaded yet
    await b.ready;
    expect(b.size).toBe(2);
    expect(b.has("a")).toBe(true);
    expect([...b.all()].sort()).toEqual(["a", "b"]);
  });

  it("toggle adds, toggles again removes, and saves through", async () => {
    const storage = createMemoryJournalStorage();
    const j = createJournal(storage);
    const b = createBookmarks(j);
    await b.ready;
    b.toggle("x");
    b.toggle("y");
    b.toggle("x");
    expect([...b.all()]).toEqual(["y"]);
    await j.idle();
    expect(storage.saved.get("bookmark:x")?.deleted).toBe(true);
    expect(storage.saved.get("bookmark:y")?.deleted).toBeUndefined();
  });

  it("notifies on load and on every toggle, not on other changes; unsubscribe stops it", async () => {
    const j = createJournal(createMemoryJournalStorage([{ kind: "bookmark", id: "a", changedAt: 1 }]));
    const b = createBookmarks(j);
    let calls = 0;
    const off = b.subscribe(() => calls++);
    await b.ready;
    expect(calls).toBe(1);
    b.toggle("b");
    expect(calls).toBe(2);
    off();
    b.toggle("c");
    expect(calls).toBe(2);
  });

  it("takes in the old key's bookmarks once, into a journal that never held one", async () => {
    const storage = createMemoryJournalStorage();
    const legacy = async () => ["drinks:7", "food:3"];
    const j = createJournal(storage);
    const b = createBookmarks(j, legacy);
    await b.ready;
    expect([...b.all()].sort()).toEqual(["drinks:7", "food:3"]);

    // Both removed, then a relaunch: the old key isn't read again.
    b.toggle("drinks:7");
    b.toggle("food:3");
    await j.idle();
    const again = createBookmarks(createJournal(storage), legacy);
    await again.ready;
    expect(again.size).toBe(0);
  });
});
