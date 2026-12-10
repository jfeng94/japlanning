/**
 * A check-in's photos (docs/proposals/check-ins.md, step 3): each kept
 * three ways in a database of its own, `japlanning-photos`:
 * - **full**: the file exactly as iOS handed it over, at full size, for
 *   the backup and "Save to Photos";
 * - **display**: about 1600 px on the long side, for the full-screen view;
 * - **thumb**: about 400 px, for the rows of thumbnails.
 * The app's copies are JPEG: WebKit can't encode WebP from a canvas.
 */
import { createStore, del, get, keys, set } from "idb-keyval";
import { localAt } from "../plan/time.ts";

export type Variant = "full" | "display" | "thumb";

export const DISPLAY_PX = 1600;
export const THUMB_PX = 400;

export interface PhotoBlobs {
  put(id: string, variant: Variant, blob: Blob): Promise<void>;
  get(id: string, variant: Variant): Promise<Blob | undefined>;
  /** All three copies of a photo. */
  remove(id: string): Promise<void>;
  /** Every photo with a copy stored. */
  ids(): Promise<string[]>;
}

/** The photo ids among stored keys ("abc:full" → "abc"), once each. */
export function idsOfKeys(stored: readonly unknown[]): string[] {
  return [...new Set(stored.filter((k): k is string => typeof k === "string" && k.includes(":")).map((k) => k.slice(0, k.lastIndexOf(":"))))];
}

/**
 * The stored photos no record knows: a draft's photos when the app closed
 * before Save or discard (2026-12-10). `known` is every photo record's id,
 * removed ones included.
 */
export function orphanPhotos(stored: readonly string[], known: ReadonlySet<string>): string[] {
  return stored.filter((id) => !known.has(id));
}

const key = (id: string, variant: Variant) => `${id}:${variant}`;
const VARIANTS: readonly Variant[] = ["full", "display", "thumb"];

export function createIdbPhotoBlobs(dbName = "japlanning-photos", storeName = "blobs"): PhotoBlobs {
  const store = createStore(dbName, storeName);
  return {
    put: (id, variant, blob) => set(key(id, variant), blob, store),
    get: (id, variant) => get<Blob>(key(id, variant), store),
    remove: async (id) => {
      for (const v of VARIANTS) await del(key(id, v), store);
    },
    ids: async () => idsOfKeys(await keys(store)),
  };
}

export function createMemoryPhotoBlobs(): PhotoBlobs & { size(): number } {
  const blobs = new Map<string, Blob>();
  return {
    size: () => blobs.size,
    put: async (id, variant, blob) => {
      blobs.set(key(id, variant), blob);
    },
    get: async (id, variant) => blobs.get(key(id, variant)),
    remove: async (id) => {
      for (const v of VARIANTS) blobs.delete(key(id, v));
    },
    ids: async () => idsOfKeys([...blobs.keys()]),
  };
}

/** A size scaled to fit `max` on its long side, never up. */
export function fitWithin(width: number, height: number, max: number): { width: number; height: number } {
  const scale = Math.min(1, max / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/**
 * The name a photo gets outside the app (the backup, Save to Photos): the
 * check-in's local date and time and a short id, so a folder of them sorts
 * by when: `japlan-2026-12-18-0741-a3f9.jpg`.
 */
export function photoFileName(photoId: string, at: number, zone: string, type: string): string {
  const t = localAt(at, zone);
  const ext = type === "image/png" ? "png" : type === "image/heic" ? "heic" : type === "image/webp" ? "webp" : "jpg";
  return `japlan-${t.date}-${t.time.replace(":", "")}-${photoId.slice(0, 4)}.${ext}`;
}

export interface Prepared {
  full: Blob;
  display: Blob;
  thumb: Blob;
  /** The full image's size, the way up it's shown. */
  width: number;
  height: number;
}

/**
 * The three copies of a picked or taken photo. Decoded through an <img>,
 * which turns it the right way up from its Exif orientation in every
 * current browser, then drawn smaller onto a canvas.
 */
export async function preparePhoto(file: Blob): Promise<Prepared> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const width = img.naturalWidth;
    const height = img.naturalHeight;
    const display = await shrink(img, width, height, DISPLAY_PX, 0.85);
    const thumb = await shrink(img, width, height, THUMB_PX, 0.8);
    // A plain Blob, not the File: a File from the picker can point at a temporary copy iOS later removes.
    const full = file.slice(0, file.size, file.type || "image/jpeg");
    return { full, display, thumb, width, height };
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function shrink(img: HTMLImageElement, width: number, height: number, max: number, quality: number): Promise<Blob> {
  const size = fitWithin(width, height, max);
  const canvas = document.createElement("canvas");
  canvas.width = size.width;
  canvas.height = size.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no 2D canvas");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, 0, 0, size.width, size.height);
  const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, "image/jpeg", quality));
  // iOS keeps canvas memory until the canvas is gone; give it back now.
  canvas.width = 0;
  canvas.height = 0;
  if (!blob) throw new Error("couldn't encode the photo");
  return blob;
}
