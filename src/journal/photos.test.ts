import { describe, expect, it } from "vitest";
import { gpsFromJpeg, readExifGps } from "./exif.ts";
import { createMemoryPhotoBlobs, fitWithin, idsOfKeys, orphanPhotos, photoFileName } from "./photos.ts";

/** A JPEG's first bytes with an Exif block holding a GPS IFD, as an iPhone writes it. */
function jpegWithGps(opts: { le: boolean; lat: [number, number, number]; latRef: string; lng: [number, number, number]; lngRef: string; error?: number }): DataView {
  const tiff: number[] = [];
  const u16 = (v: number) => (opts.le ? [v & 255, v >> 8] : [v >> 8, v & 255]);
  const u32 = (v: number) => (opts.le ? [v & 255, (v >> 8) & 255, (v >> 16) & 255, v >>> 24] : [v >>> 24, (v >> 16) & 255, (v >> 8) & 255, v & 255]);
  const entry = (tag: number, type: number, count: number, value: number[]) => [...u16(tag), ...u16(type), ...u32(count), ...value];
  // Layout: header (8) | IFD0 at 8: 1 entry (2 + 12 + 4) = 18 → GPS IFD at 26.
  const gpsEntries = opts.error === undefined ? 4 : 5;
  const gpsIfd = 26;
  const data = gpsIfd + 2 + gpsEntries * 12 + 4; // rationals follow the GPS IFD
  const rationals = (dms: number[]) => dms.flatMap((v) => [...u32(Math.round(v * 100)), ...u32(100)]);
  tiff.push(...(opts.le ? [0x49, 0x49] : [0x4d, 0x4d]), ...u16(42), ...u32(8));
  tiff.push(...u16(1), ...entry(0x8825, 4, 1, u32(gpsIfd)), ...u32(0));
  tiff.push(...u16(gpsEntries));
  tiff.push(...entry(1, 2, 2, [opts.latRef.charCodeAt(0), 0, 0, 0]));
  tiff.push(...entry(2, 5, 3, u32(data)));
  tiff.push(...entry(3, 2, 2, [opts.lngRef.charCodeAt(0), 0, 0, 0]));
  tiff.push(...entry(4, 5, 3, u32(data + 24)));
  if (opts.error !== undefined) tiff.push(...entry(0x1f, 5, 1, u32(data + 48)));
  tiff.push(...u32(0));
  tiff.push(...rationals(opts.lat), ...rationals(opts.lng));
  if (opts.error !== undefined) tiff.push(...rationals([opts.error]));
  const app1Length = 2 + 6 + tiff.length;
  const bytes = [0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xe1, app1Length >> 8, app1Length & 255, 0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff, 0xff, 0xda, 0, 2];
  return new DataView(new Uint8Array(bytes).buffer);
}

describe("photos", () => {
  it("reads the GPS tag, little- or big-endian, north and east or south and west", () => {
    // Choshoku Kishin, Kyoto: 35°0'13.32"N 135°46'43.68"E.
    const kyoto = gpsFromJpeg(jpegWithGps({ le: true, lat: [35, 0, 13.32], latRef: "N", lng: [135, 46, 43.68], lngRef: "E", error: 4.5 }))!;
    expect(kyoto.lat).toBeCloseTo(35.0037, 4);
    expect(kyoto.lng).toBeCloseTo(135.7788, 4);
    expect(kyoto.accuracy).toBe(4.5);
    const sw = gpsFromJpeg(jpegWithGps({ le: false, lat: [33, 52, 4], latRef: "S", lng: [151, 12, 36], lngRef: "W" }))!;
    expect(sw.lat).toBeCloseTo(-33.8678, 4);
    expect(sw.lng).toBeCloseTo(-151.21, 4);
    expect(sw.accuracy).toBeUndefined();
  });

  it("finds nothing in a photo without a GPS tag, a zeroed one, or something that isn't a JPEG", async () => {
    expect(gpsFromJpeg(jpegWithGps({ le: true, lat: [0, 0, 0], latRef: "N", lng: [0, 0, 0], lngRef: "E" }))).toBeUndefined();
    expect(gpsFromJpeg(new DataView(new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0, 2]).buffer))).toBeUndefined();
    expect(await readExifGps(new Blob(["not a jpeg"]))).toBeUndefined();
    expect(await readExifGps(new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0, 200])]))).toBeUndefined(); // cut short
  });

  it("scales to fit the long side, never up", () => {
    expect(fitWithin(4032, 3024, 1600)).toEqual({ width: 1600, height: 1200 });
    expect(fitWithin(3024, 4032, 400)).toEqual({ width: 300, height: 400 });
    expect(fitWithin(800, 600, 1600)).toEqual({ width: 800, height: 600 });
  });

  it("names a photo file by the check-in's local date and time", () => {
    const at = Date.UTC(2026, 11, 17, 22, 41); // 07:41 on the 18th in Japan
    expect(photoFileName("a3f9x0k2m1b7", at, "Asia/Tokyo", "image/jpeg")).toBe("japlan-2026-12-18-0741-a3f9.jpg");
    expect(photoFileName("zz00", at, "America/New_York", "image/heic")).toBe("japlan-2026-12-17-1741-zz00.heic");
  });

  it("keeps and removes a photo's three copies together", async () => {
    const blobs = createMemoryPhotoBlobs();
    await blobs.put("p", "full", new Blob(["f"]));
    await blobs.put("p", "thumb", new Blob(["t"]));
    await blobs.put("q", "thumb", new Blob(["t"]));
    expect(await (await blobs.get("p", "full"))!.text()).toBe("f");
    await blobs.remove("p");
    expect(await blobs.get("p", "full")).toBeUndefined();
    expect(blobs.size()).toBe(1);
    expect(await blobs.ids()).toEqual(["q"]);
  });

  it("finds stored photos no record knows (a draft never saved)", () => {
    expect(idsOfKeys(["a1:full", "a1:thumb", "b2:display", 7, "junk"])).toEqual(["a1", "b2"]);
    expect(orphanPhotos(["a1", "b2", "c3"], new Set(["a1", "c3"]))).toEqual(["b2"]);
  });
});
