/**
 * Settings → Backup (docs/proposals/check-ins.md, step 4; in Settings for
 * now, Jerry 2026-12-02). Back up hands the journal and the new photos to
 * the share sheet, for Save to Files; Restore merges a picked backup in.
 *
 * The share sheet only opens from inside a tap, with no waiting first, so
 * the files are made ready when the section is drawn and the tap shares
 * them at once. They are Blob handles from storage, not bytes in memory.
 */
import { batches, BACKUP_FILE, loadBackupState, pendingSince, planBackup, restoreFrom, saveBackupState } from "../journal/backup.ts";
import { phoneZone } from "../journal/checkins.ts";
import type { PhotoBlobs, Prepared } from "../journal/photos.ts";
import type { Journal, PhotoRecord } from "../journal/store.ts";
import { dayLabel, localAt } from "../plan/time.ts";
import { chip } from "./chips.ts";
import { showToast } from "./toast.ts";

export interface BackupSectionDeps {
  journal: Journal;
  blobs: PhotoBlobs;
  /** A photo's file name in the backup folder (photos.ts' photoFileName, from its check-in). */
  nameOf(photo: PhotoRecord): string;
  prepare(file: Blob): Promise<Prepared>;
  /** A restore finished: drop cached thumbnails and redraw. */
  onRestored(): void;
}

interface Batch {
  files: File[];
  photos: { id: string; name: string }[];
  hasJson: boolean;
  bytes: number;
}

interface Plan {
  batches: Batch[];
  /** The next batch to share. */
  next: number;
  madeAt: number;
}

export interface BackupSection {
  render(container: HTMLElement): void;
}

export function createBackupSection(deps: BackupSectionDeps): BackupSection {
  let container: HTMLElement | undefined;
  let plan: Plan | undefined;
  let preparing: number | undefined;
  let token = 0;
  let busy: string | undefined;
  let message: string | undefined;

  async function prepare(): Promise<void> {
    const mine = ++token;
    preparing = mine;
    const now = Date.now();
    const { json, newPhotos } = planBackup(deps.journal.dump(), loadBackupState(), deps.nameOf, now);
    const jsonFile = new File([JSON.stringify(json, null, 1)], BACKUP_FILE, { type: "application/json" });
    const items: { file: File; size: number; photo?: { id: string; name: string } }[] = [];
    for (const p of newPhotos) {
      const blob = await deps.blobs.get(p.id, "full").catch(() => undefined);
      // A photo whose file never came back from a restore has nothing to save.
      if (!blob) continue;
      items.push({ file: new File([blob], p.name, { type: blob.type || "image/jpeg" }), size: blob.size, photo: p });
    }
    if (mine !== token) return;
    const groups = batches({ file: jsonFile, size: jsonFile.size }, items);
    plan = {
      madeAt: now,
      next: 0,
      batches: groups.map((g, i) => ({
        files: g.map((x) => x.file),
        photos: g.flatMap((x) => ("photo" in x && x.photo ? [x.photo] : [])),
        hasJson: i === 0,
        bytes: g.reduce((s, x) => s + x.size, 0),
      })),
    };
    preparing = undefined;
    draw();
  }

  /** The batch went through the share sheet (or downloaded): its photos are out, and with the JSON, so is the backup. */
  function shared(batch: Batch): void {
    const state = loadBackupState();
    for (const p of batch.photos) state.photos[p.id] = p.name;
    if (batch.hasJson && plan) state.at = plan.madeAt;
    saveBackupState(state);
    if (!plan) return;
    plan.next++;
    if (plan.next >= plan.batches.length) {
      plan = undefined;
      message = "Backed up.";
      void prepare();
    }
    draw();
  }

  function share(batch: Batch): void {
    const files = batch.files;
    if (typeof navigator.canShare === "function" && navigator.canShare({ files })) {
      // Called straight from the tap: iOS refuses a share that starts after an await.
      navigator.share({ files }).then(
        () => shared(batch),
        (e: unknown) => {
          if ((e as DOMException)?.name !== "AbortError") showToast(`Couldn't share the backup: ${(e as Error)?.message ?? e}`, 4000);
        },
      );
      return;
    }
    // A desktop browser without file sharing: download them instead.
    for (const f of files) {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(f);
      a.download = f.name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 30_000);
    }
    shared(batch);
  }

  async function restore(files: File[]): Promise<void> {
    const state = loadBackupState();
    busy = "Restoring…";
    message = undefined;
    draw();
    try {
      const r = await restoreFrom(files, {
        journal: deps.journal,
        blobs: deps.blobs,
        prepare: deps.prepare,
        state,
        onProgress: (done, total) => {
          if (total === 0) return;
          busy = `Restoring photos: ${done} of ${total}…`;
          draw();
        },
      });
      saveBackupState(state);
      const parts = [`${r.records} ${r.records === 1 ? "change" : "changes"} merged`, `${r.photos} ${r.photos === 1 ? "photo" : "photos"} restored`];
      message = `Restored: ${parts.join(", ")}.${r.missing > 0 ? ` ${r.missing} ${r.missing === 1 ? "photo wasn't" : "photos weren't"} among the files picked; pick them from the backup folder to bring them back.` : ""}`;
      deps.onRestored();
    } catch (e) {
      message = (e as Error).message;
    } finally {
      busy = undefined;
      void prepare();
      draw();
    }
  }

  function draw(): void {
    const c = container;
    if (!c) return;
    c.replaceChildren();
    const h = document.createElement("h3");
    h.textContent = "Backup";
    const about = help(
      "Check-ins, their notes and photos, and bookmarks are kept only on this phone. Back up opens the share sheet: choose Save to Files and keep every backup in one folder (iCloud Drive → Japlan, say). Each one saves japlan-backup.json over the last and adds only the photos since.",
    );
    c.append(h, about, statusLine());

    const actions = document.createElement("div");
    actions.className = "sheet-actions sheet-actions--wrap backup-actions";
    const backup = chip(backupLabel(), { className: "backup-button", onClick: () => plan && !busy && share(plan.batches[plan.next]!) });
    backup.disabled = !plan || busy !== undefined;
    actions.append(backup, restorePicker());
    c.append(actions);
    c.append(help(`Restore: pick ${BACKUP_FILE} and the photos from that folder (Choose Files, then Select and Select All). It merges in: nothing newer on this phone is lost.`));
    if (busy || message) {
      const p = document.createElement("p");
      p.className = "backup-message";
      p.textContent = busy ?? message ?? "";
      c.append(p);
    }
  }

  function backupLabel(): string {
    if (busy) return "Back up";
    if (!plan) return preparing !== undefined ? "Getting ready…" : "Back up";
    const total = plan.batches.length;
    const batch = plan.batches[plan.next]!;
    const photos = batch.photos.length;
    const size = photos > 0 ? `, ${formatMb(batch.bytes)}` : "";
    const what = photos > 0 ? `${photos} ${photos === 1 ? "photo" : "photos"}${size}` : "notes";
    return total > 1 ? `Back up, ${plan.next + 1} of ${total} (${what})` : `Back up (${what})`;
  }

  function statusLine(): HTMLElement {
    const p = document.createElement("p");
    p.className = "backup-status";
    const state = loadBackupState();
    const records = deps.journal.dump();
    const { changes, photos } = pendingSince(records, state);
    const live = (kind: string) => records.filter((r) => r.kind === kind && !r.deleted).length;
    if (state.at === undefined) {
      p.textContent = `Not backed up yet. On this phone: ${count(live("checkin"), "check-in")}, ${count(live("photo"), "photo")}, ${count(live("bookmark"), "bookmark")}.`;
      return p;
    }
    const t = localAt(state.at, phoneZone());
    const parts = [changes > 0 ? count(changes, "change") : "", photos > 0 ? count(photos, "new photo") : ""].filter(Boolean);
    const since = parts.length === 0 ? "nothing new since." : `since then, ${parts.join(" and ")}.`;
    p.textContent = `Last backup ${dayLabel(t.date)} at ${t.time}; ${since}`;
    return p;
  }

  function restorePicker(): HTMLElement {
    const label = document.createElement("label");
    label.className = "chip restore-button";
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = true;
    // Not display:none: a label opens a hidden file input on iOS only while it is still in the layout.
    input.className = "file-input";
    input.addEventListener("change", () => {
      const files = [...(input.files ?? [])];
      input.value = "";
      if (files.length > 0 && !busy) void restore(files);
    });
    const text = document.createElement("span");
    text.textContent = "Restore…";
    label.append(input, text);
    if (busy) label.classList.add("is-disabled");
    return label;
  }

  return {
    render(next) {
      container = next;
      container.classList.add("backup-section");
      // Ready the files afresh each time Settings opens, unless a backup is part way through its batches.
      if (!busy && (!plan || plan.next === 0)) {
        plan = undefined;
        message = undefined;
        void prepare();
      }
      draw();
    },
  };
}

function help(text: string): HTMLParagraphElement {
  const p = document.createElement("p");
  p.className = "setting-help";
  p.textContent = text;
  return p;
}

function count(n: number, noun: string): string {
  return `${n} ${noun}${n === 1 ? "" : "s"}`;
}

function formatMb(bytes: number): string {
  return bytes < 1e6 ? `${Math.max(1, Math.round(bytes / 1e3))} KB` : `${(bytes / 1e6).toFixed(bytes < 10e6 ? 1 : 0)} MB`;
}
