import { describe, expect, it } from "vitest";
import { regions } from "../config/regions.ts";
import type { Place } from "../data/types.ts";
import { checkinTitle, newCheckinId, noteLine, placesNear, regionAt } from "./checkins.ts";
import { createJournal, createMemoryJournalStorage } from "./store.ts";

const place = (id: string, lat: number, lng: number, extra: Partial<Place> = {}) => ({ id, name: id, lat, lng, ...extra }) as Place;

describe("check-ins", () => {
  it("makes short ids from a-z and 0-9", () => {
    expect(newCheckinId()).toMatch(/^[a-z0-9]{12}$/);
    expect(newCheckinId(() => 0)).toBe("000000000000");
  });

  it("finds the region whose map box holds a spot", () => {
    expect(regionAt({ lat: 35.6764, lng: 139.8041 }, regions)?.id).toBe("tokyo");
    expect(regionAt({ lat: 35.0037, lng: 135.7788 }, regions)?.id).toBe("kyoto");
    expect(regionAt({ lat: 40.7593, lng: -73.8303 }, regions)?.id).toBe("nyc");
    expect(regionAt({ lat: 0, lng: 0 }, regions)).toBeUndefined();
  });

  it("offers known places within about 50 m, nearest first, at most three, never a closed one", () => {
    const at = { lat: 35.6767, lng: 139.8044, accuracy: 10 };
    const ps = [
      place("far", 35.6800, 139.8044), // ~370 m
      place("near", 35.67645, 139.80418), // ~30 m
      place("nearer", 35.6768, 139.8044), // ~11 m
      place("closed", 35.6767, 139.8044, { closed: true }),
      place("a", 35.6765, 139.8044), // ~22 m
      place("b", 35.6764, 139.8045), // ~34 m
    ];
    expect(placesNear(at, ps).map((x) => x.place.id)).toEqual(["nearer", "a", "near"]);
    expect(placesNear({ ...at, accuracy: 400 }, [ps[0]!]).map((x) => x.place.id)).toEqual([]); // reach is capped at 100 m
  });

  it("names a check-in by its place, its area, its region, or not at all", () => {
    const p = { name: "Choshoku Kishin", branch: "Kyoto" };
    const kyoto = regions.find((r) => r.id === "kyoto");
    expect(checkinTitle({ placeId: "food:162" }, p, undefined, undefined)).toBe("Choshoku Kishin · Kyoto");
    expect(checkinTitle({ placeId: "food:9999" }, undefined, undefined, undefined)).toBe("A place no longer listed");
    expect(checkinTitle({ spot: { lat: 35, lng: 135.7, accuracy: 5 } }, undefined, "Gion", kyoto)).toBe("Near Gion");
    expect(checkinTitle({ spot: { lat: 35, lng: 135.7, accuracy: 5 }, name: "Shirakawa footbridge" }, undefined, "Gion", kyoto)).toBe("Shirakawa footbridge");
    expect(checkinTitle({ placeId: "food:162", name: "breakfast" }, p, undefined, undefined)).toBe("Choshoku Kishin · Kyoto");
    expect(checkinTitle({ spot: { lat: 35, lng: 135.7, accuracy: 5 } }, undefined, undefined, kyoto)).toBe("In Kyoto");
    expect(checkinTitle({}, undefined, undefined, undefined)).toBe("Checked in");
  });

  it("shortens a note to its first line", () => {
    expect(noteLine("  the tamagoyaki\nand the miso ")).toBe("the tamagoyaki");
    expect(noteLine("x".repeat(80), 10)).toBe("xxxxxxxxx…");
    expect(noteLine("   ")).toBeUndefined();
  });

  it("are journal records: checked on load, merged like any other", async () => {
    const good = { kind: "checkin", id: "k1", changedAt: 5, at: 1, createdAt: 1, zone: "Asia/Tokyo", spot: { lat: 35.6, lng: 139.7, accuracy: 12 }, note: "hi" };
    const j = createJournal(
      createMemoryJournalStorage([
        good,
        { ...good, id: "no-zone", zone: "" },
        { ...good, id: "bad-spot", spot: { lat: 135, lng: 0, accuracy: 1 } },
        { ...good, id: "bad-at", at: "noon" },
        { kind: "checkin", id: "gone", changedAt: 9, deleted: true },
      ]),
    );
    await j.ready;
    expect(j.list("checkin").map((r) => r.id)).toEqual(["k1"]);
    expect(j.dump().map((r) => r.id).sort()).toEqual(["gone", "k1"]);
  });
});
