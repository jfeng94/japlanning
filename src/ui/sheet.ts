/**
 * A slide-up panel over the page. Plain fixed elements with a class
 * toggle rather than <dialog>, whose focus trapping and scroll locking
 * misbehave in iOS WebKit. Only one sheet is open at a time. Its head
 * closes with an ×, like the filter pages' strip (Jerry, 2026-12-01;
 * "Done" until then).
 */
export interface Sheet {
  body: HTMLElement;
  open(): void;
  close(): void;
  isOpen(): boolean;
  /**
   * Turn the head's close button into a Back button that calls `onBack`
   * (Japlan's event card, 2026-12-01), or with no handler, back into close.
   */
  setBack(onBack?: () => void, label?: string): void;
  /**
   * Ask before closing (a check-in not saved yet, 2026-12-10): the guard
   * runs on every close (×, the backdrop, Escape) and returns false to keep
   * the sheet open. Without one, the sheet closes as before.
   */
  setCloseGuard(guard?: () => boolean): void;
  /** Change the heading ("New check-in" while unsaved). */
  setTitle(title: string): void;
}

const CLOSE_ICON = `<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>`;
const BACK_ICON = `<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

const openSheets = new Set<Sheet>();

// Escape closes whatever is open; registered once for all sheets.
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") for (const s of openSheets) s.close();
});

export function createSheet(root: HTMLElement, title: string, onOpen?: () => void, onClose?: () => void): Sheet {
  const backdrop = document.createElement("div");
  backdrop.className = "sheet-backdrop";

  const aside = document.createElement("aside");
  aside.className = "sheet";
  aside.setAttribute("role", "dialog");
  aside.setAttribute("aria-label", title);
  aside.innerHTML = `
    <div class="sheet-head">
      <h2></h2>
      <button type="button" class="sheet-close"></button>
    </div>
    <div class="sheet-body"></div>
  `;
  aside.querySelector("h2")!.textContent = title;
  root.append(backdrop, aside);

  const body = aside.querySelector<HTMLElement>(".sheet-body")!;
  const closeButton = aside.querySelector<HTMLButtonElement>(".sheet-close")!;
  let isOpen = false;
  let onBack: (() => void) | undefined;
  let guard: (() => boolean) | undefined;
  const head = aside.querySelector<HTMLElement>(".sheet-head")!;
  const closeLabel = `Close ${title}`;
  const drawClose = () => {
    // Back sits before the title, where back is everywhere else in the app.
    head.classList.toggle("is-back", onBack !== undefined);
    closeButton.innerHTML = onBack ? BACK_ICON : CLOSE_ICON;
  };
  closeButton.setAttribute("aria-label", closeLabel);
  drawClose();

  const sheet: Sheet = {
    body,
    isOpen: () => isOpen,
    open() {
      for (const other of openSheets) other.close();
      isOpen = true;
      openSheets.add(sheet);
      backdrop.classList.add("is-open");
      aside.classList.add("is-open");
      document.body.classList.add("sheet-open");
      onOpen?.();
    },
    close() {
      if (!isOpen) return;
      if (guard && !guard()) return;
      isOpen = false;
      openSheets.delete(sheet);
      backdrop.classList.remove("is-open");
      aside.classList.remove("is-open");
      if (openSheets.size === 0) document.body.classList.remove("sheet-open");
      onClose?.();
    },
    setBack(handler, label) {
      onBack = handler;
      closeButton.setAttribute("aria-label", handler ? (label ?? "Back") : closeLabel);
      drawClose();
    },
    setCloseGuard(next) {
      guard = next;
    },
    setTitle(next) {
      aside.querySelector("h2")!.textContent = next;
      aside.setAttribute("aria-label", next);
    },
  };

  backdrop.addEventListener("click", sheet.close);
  closeButton.addEventListener("click", () => (onBack ? onBack() : sheet.close()));
  return sheet;
}
