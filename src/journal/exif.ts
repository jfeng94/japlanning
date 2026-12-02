/**
 * Where a photo was taken, from its own GPS tag, when it has one. Only the
 * few bytes needed are read: a JPEG's Exif block sits in its first 64 KB.
 *
 * iOS may strip the location from a photo picked in a web page (a privacy
 * choice in the picker); when it does, this finds nothing and the photo
 * goes without a spot. A photo taken with the app's Camera button never
 * has one, so it gets the phone's position instead (docs/proposals/check-ins.md).
 */

export interface ExifGps {
  lat: number;
  lng: number;
  /** The tag's horizontal error in metres, when it has one (iPhones write it). */
  accuracy?: number;
}

const GPS_IFD = 0x8825;
const LAT_REF = 0x0001;
const LAT = 0x0002;
const LNG_REF = 0x0003;
const LNG = 0x0004;
const H_ERROR = 0x001f;

/** The GPS position in a JPEG's Exif block, or undefined if there's none (or it isn't a JPEG). */
export async function readExifGps(blob: Blob): Promise<ExifGps | undefined> {
  try {
    return gpsFromJpeg(new DataView(await blob.slice(0, 128 * 1024).arrayBuffer()));
  } catch {
    return undefined;
  }
}

export function gpsFromJpeg(view: DataView): ExifGps | undefined {
  if (view.byteLength < 4 || view.getUint16(0) !== 0xffd8) return undefined;
  let at = 2;
  while (at + 4 <= view.byteLength) {
    if (view.getUint8(at) !== 0xff) return undefined;
    const marker = view.getUint8(at + 1);
    const length = view.getUint16(at + 2);
    // APP1 holding "Exif\0\0".
    if (marker === 0xe1 && at + 10 <= view.byteLength && view.getUint32(at + 4) === 0x45786966 && view.getUint16(at + 8) === 0) {
      return gpsFromTiff(new DataView(view.buffer, view.byteOffset + at + 10, Math.min(length - 8, view.byteLength - at - 10)));
    }
    // Start of scan: the image data follows, and no more headers.
    if (marker === 0xda) return undefined;
    at += 2 + length;
  }
  return undefined;
}

function gpsFromTiff(tiff: DataView): ExifGps | undefined {
  const order = tiff.getUint16(0);
  if (order !== 0x4949 && order !== 0x4d4d) return undefined;
  const le = order === 0x4949;
  const u16 = (o: number) => tiff.getUint16(o, le);
  const u32 = (o: number) => tiff.getUint32(o, le);
  if (u16(2) !== 42) return undefined;

  /** An IFD's entries as tag → the offset of its 12-byte entry. */
  const entries = (ifd: number): Map<number, number> => {
    const out = new Map<number, number>();
    const n = u16(ifd);
    for (let i = 0; i < n; i++) out.set(u16(ifd + 2 + i * 12), ifd + 2 + i * 12);
    return out;
  };
  const gpsAt = entries(u32(4)).get(GPS_IFD);
  if (gpsAt === undefined) return undefined;
  const gps = entries(u32(gpsAt + 8));

  /** A RATIONAL value's numbers (count of them from the entry). */
  const rationals = (entry: number | undefined): number[] | undefined => {
    if (entry === undefined || u16(entry + 2) !== 5) return undefined;
    const count = u32(entry + 4);
    const offset = u32(entry + 8);
    const out: number[] = [];
    for (let i = 0; i < count; i++) {
      const den = u32(offset + i * 8 + 4);
      out.push(den === 0 ? 0 : u32(offset + i * 8) / den);
    }
    return out;
  };
  /** An ASCII value short enough to sit in the entry itself ("N", "E"). */
  const letter = (entry: number | undefined): string | undefined => (entry === undefined ? undefined : String.fromCharCode(tiff.getUint8(entry + 8)));
  const degrees = (dms: number[] | undefined): number | undefined =>
    dms && dms.length >= 3 ? dms[0]! + dms[1]! / 60 + dms[2]! / 3600 : undefined;

  const lat = degrees(rationals(gps.get(LAT)));
  const lng = degrees(rationals(gps.get(LNG)));
  if (lat === undefined || lng === undefined || lat > 90 || lng > 180) return undefined;
  // 0,0 is a camera with no fix, not a photo taken in the Gulf of Guinea.
  if (lat === 0 && lng === 0) return undefined;
  const error = rationals(gps.get(H_ERROR))?.[0];
  return {
    lat: letter(gps.get(LAT_REF)) === "S" ? -lat : lat,
    lng: letter(gps.get(LNG_REF)) === "W" ? -lng : lng,
    ...(error !== undefined && error > 0 ? { accuracy: error } : {}),
  };
}
