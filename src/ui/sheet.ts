/**
 * A slide-up panel over the page. Plain fixed elements with a class
 * toggle rather than <dialog>, whose focus trapping and scroll locking
 * misbehave in iOS WebKit. Only one sheet is open at a time.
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
}

export interface SheetOptions {
  /** An × to close, as on the filter pages' strip, instead of "Done" (Japlan, Jerry 2026-12-01). */
  closeIcon?: boolean;
}

const CLOSE_ICON = `<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>`;
const BACK_ICON = `<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

const openSheets = new Set<Sheet>();

// Escape closes whatever is open; registered once for all sheets.
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") for (const s of openSheets) s.close();
});

export function createSheet(root: HTMLElement, title: string, onOpen?: () => void, options: SheetOptions = {}): Sheet {
  const backdrop = document.createElement("div");
  backdrop.className = "sheet-backdrop";

  const aside = document.createElement("aside");
  aside.className = "sheet";
  aside.setAttribute("role", "dialog");
  aside.setAttribute("aria-label", title);
  aside.innerHTML = `
    <div class="sheet-head">
      <h2></h2>
      <button type="button" class="sheet-close">Done</button>
    </div>
    <div class="sheet-body"></div>
  `;
  aside.querySelector("h2")!.textContent = title;
  root.append(backdrop, aside);

  const body = aside.querySelector<HTMLElement>(".sheet-body")!;
  const closeButton = aside.querySelector<HTMLButtonElement>(".sheet-close")!;
  let isOpen = false;
  let onBack: (() => void) | undefined;
  const head = aside.querySelector<HTMLElement>(".sheet-head")!;
  const drawClose = () => {
    closeButton.classList.toggle("is-icon", options.closeIcon === true || onBack !== undefined);
    // Back sits before the title, where back is everywhere else in the app.
    head.classList.toggle("is-back", onBack !== undefined);
    if (onBack) closeButton.innerHTML = BACK_ICON;
    else if (options.closeIcon) closeButton.innerHTML = CLOSE_ICON;
    else closeButton.textContent = "Done";
  };
  const closeLabel = `Close ${title}`;
  closeButton.setAttribute("aria-label", options.closeIcon ? closeLabel : "Done");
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
      isOpen = false;
      openSheets.delete(sheet);
      backdrop.classList.remove("is-open");
      aside.classList.remove("is-open");
      if (openSheets.size === 0) document.body.classList.remove("sheet-open");
    },
    setBack(handler, label) {
      onBack = handler;
      closeButton.setAttribute("aria-label", handler ? (label ?? "Back") : options.closeIcon ? closeLabel : "Done");
      drawClose();
    },
  };

  backdrop.addEventListener("click", sheet.close);
  closeButton.addEventListener("click", () => (onBack ? onBack() : sheet.close()));
  return sheet;
}
