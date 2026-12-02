/**
 * A check-in's photos full-screen (docs/proposals/check-ins.md, step 3):
 * one at a time on black, swipe or arrows for the next, Save to Photos and
 * Delete under it. Over everything but the toasts.
 *
 * Save to Photos hands the full-size file to iOS's share sheet, whose
 * "Save Image" puts it in the library. The share must start inside the
 * tap, so the file is read from storage as soon as its photo shows, not
 * when the button is pressed.
 */
import type { Variant } from "../journal/photos.ts";
import { showToast } from "./toast.ts";

export interface PhotoViewerHandlers {
  /** One of a photo's copies, or undefined if it's gone. */
  load(id: string, variant: Variant): Promise<Blob | undefined>;
  /** Its name outside the app: japlan-2026-12-18-0741-a3f9.jpg. */
  fileName(id: string): string;
  onDelete(id: string): void;
}

export interface PhotoViewer {
  open(ids: readonly string[], index: number): void;
  close(): void;
}

const CLOSE_ICON = `<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>`;

export function mountPhotoViewer(root: HTMLElement, h: PhotoViewerHandlers): PhotoViewer {
  const el = document.createElement("div");
  el.className = "photo-viewer";
  el.setAttribute("role", "dialog");
  el.setAttribute("aria-label", "Photo");
  el.hidden = true;
  el.innerHTML = `
    <div class="photo-viewer-top">
      <span class="photo-viewer-count"></span>
      <button type="button" class="photo-viewer-close" aria-label="Close photo">${CLOSE_ICON}</button>
    </div>
    <div class="photo-viewer-stage"><img class="photo-viewer-img" alt="" draggable="false"></div>
    <div class="photo-viewer-bottom">
      <button type="button" class="photo-viewer-save">Save to Photos</button>
      <button type="button" class="photo-viewer-delete">Delete</button>
    </div>
  `;
  root.append(el);
  const $ = <T extends HTMLElement>(sel: string) => el.querySelector<T>(sel)!;
  const img = $<HTMLImageElement>(".photo-viewer-img");
  const count = $(".photo-viewer-count");
  const save = $<HTMLButtonElement>(".photo-viewer-save");
  const del = $<HTMLButtonElement>(".photo-viewer-delete");

  let ids: string[] = [];
  let index = 0;
  let url: string | undefined;
  /** The shown photo's full-size file, read ahead for Save. */
  let full: File | undefined;
  let token = 0;
  let armed: ReturnType<typeof setTimeout> | undefined;

  function show(): void {
    const id = ids[index];
    if (id === undefined) return close();
    const mine = ++token;
    disarm();
    count.textContent = ids.length > 1 ? `${index + 1} / ${ids.length}` : "";
    full = undefined;
    save.disabled = true;
    void h.load(id, "display").then((blob) => {
      if (mine !== token) return;
      if (url) URL.revokeObjectURL(url);
      url = blob ? URL.createObjectURL(blob) : undefined;
      if (url) img.src = url;
      else img.removeAttribute("src");
    });
    void h.load(id, "full").then((blob) => {
      if (mine !== token || !blob) return;
      full = new File([blob], h.fileName(id), { type: blob.type || "image/jpeg" });
      save.disabled = false;
    });
  }

  function step(delta: 1 | -1): void {
    const to = index + delta;
    if (to < 0 || to >= ids.length) return;
    index = to;
    show();
  }

  function close(): void {
    token++;
    disarm();
    el.hidden = true;
    if (url) URL.revokeObjectURL(url);
    url = undefined;
    full = undefined;
    img.removeAttribute("src");
  }

  function disarm(): void {
    if (armed !== undefined) clearTimeout(armed);
    armed = undefined;
    del.textContent = "Delete";
    del.classList.remove("is-armed");
  }

  save.addEventListener("click", () => {
    if (!full) return;
    const files = [full];
    if (typeof navigator.canShare === "function" && navigator.canShare({ files })) {
      // No await before this: iOS only opens the share sheet from inside the tap.
      navigator.share({ files }).catch((e: unknown) => {
        if ((e as DOMException)?.name !== "AbortError") showToast("Couldn't open the share sheet");
      });
      return;
    }
    // Desktop browsers without file sharing: a download instead.
    const a = document.createElement("a");
    a.href = URL.createObjectURL(full);
    a.download = full.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  });

  del.addEventListener("click", () => {
    const id = ids[index];
    if (id === undefined) return;
    if (armed === undefined) {
      del.textContent = "Tap again to delete";
      del.classList.add("is-armed");
      armed = setTimeout(disarm, 4000);
      return;
    }
    disarm();
    h.onDelete(id);
    ids.splice(index, 1);
    if (ids.length === 0) return close();
    index = Math.min(index, ids.length - 1);
    show();
  });

  $(".photo-viewer-close").addEventListener("click", close);

  // Swipe for the next photo; a clearly sideways stroke only.
  let touch: { x: number; y: number } | undefined;
  el.addEventListener("touchstart", (e) => {
    const t = e.touches[0];
    touch = e.touches.length === 1 && t ? { x: t.clientX, y: t.clientY } : undefined;
  }, { passive: true });
  el.addEventListener("touchend", (e) => {
    const start = touch;
    touch = undefined;
    const t = e.changedTouches[0];
    if (!start || !t) return;
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    if (Math.abs(dx) >= 50 && Math.abs(dx) > 1.5 * Math.abs(dy)) step(dx < 0 ? 1 : -1);
    // A firm pull down closes, as in Photos.
    else if (dy > 120 && Math.abs(dy) > 1.5 * Math.abs(dx)) close();
  }, { passive: true });

  // Keys on a desktop; caught first, so Escape closes the photo and not the sheet under it.
  window.addEventListener(
    "keydown",
    (e) => {
      if (el.hidden) return;
      if (e.key === "Escape") close();
      else if (e.key === "ArrowRight") step(1);
      else if (e.key === "ArrowLeft") step(-1);
      else return;
      e.stopImmediatePropagation();
      e.preventDefault();
    },
    true,
  );

  return {
    open(next, at) {
      ids = [...next];
      index = Math.max(0, Math.min(at, ids.length - 1));
      el.hidden = false;
      show();
    },
    close,
  };
}
