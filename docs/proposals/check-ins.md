# Check-ins, and keeping what's on the phone

Status: **proposed** (2026-12-01). Waiting on Jerry's go and the open
points at the end.

## Why

Jerry wants to record the trip as it happens: check in at a place, with
a note and photos, and see it on the place's card and in Japlan. And
what the app keeps on the phone should survive a wipe. Reinstalling to
recover from the white screen (gotcha 15) lost his bookmarks.

## Decided with Jerry (2026-12-01)

- **On the phone only, for now.** Check-ins are personal, kept in the
  app's own storage beside the bookmarks, with no accounts and no
  server. Nothing goes in the public data files.
- **Built so a sync service can follow.** Everything the app records
  goes through one small storage layer, so a later hosted backend
  (Supabase or Cloudflare, with sign-in) plugs in behind it, and the
  phone's store becomes its offline queue. That later step is also what
  would make private details safe to show (confirmation numbers, the
  group's own feed); it gets its own proposal.

## What you see

**On a place's card**, a **Check in** button:
1. One tap records now, at that place, in its own local time.
2. A small sheet opens to add a note and photos (iOS's photo picker
   works in a Home Screen app), or change the time ("I was here at
   lunch"); it saves as you go, and Delete removes it.
3. The card then lists its check-ins: "Fri, Dec 18 · 07:41", the note,
   and photo thumbnails that open full-screen.

**In Japlan**, each check-in is an event on its day at its time, in its
own colour, in the grid and the list. Tapping it opens its info card
(note, photos, Place card, Show on map, Edit). Plans show what was
booked; check-ins show what happened.

**On the map**, a checked-in place's pin gets a small mark, as
bookmarked ones do.

## Storage

- **IndexedDB**, through `idb-keyval` as the bookmarks and maps already
  are. The app already asks for persistent storage before the first map
  download (`navigator.storage.persist()`), which makes WebKit much less
  likely to clear it.
- **A check-in** is a record: an id, the place's id, the instant and
  the place's zone, a note, its photos' ids, when it was made and last
  changed, and a deleted flag rather than a real delete, so a later sync
  can tell "deleted here" from "never seen".
- **Photos** are shrunk on the phone before they're stored: about 1600
  px on the long side as JPEG (about 300 KB, against 3 to 5 MB from the
  camera), plus a small thumbnail. `createImageBitmap` already turns
  them the right way up. WebKit can't encode WebP from a canvas, hence
  JPEG. A trip's worth (say 200 photos) is about 60 MB.
- **One `Journal` interface** (`src/journal/store.ts`) holds check-ins,
  photos and the bookmarks. Today its one implementation is the phone's
  IndexedDB; a sync backend would be a second.

## Surviving a wipe: backup and restore

A web app on iOS can't write files by itself or back up in the
background, so a backup is a button press:

- **Settings → Back up** makes one file, `japlan-backup-2026-12-18.json`,
  with every check-in, photo, bookmark and setting, and opens iOS's
  share sheet: **Save to Files** (iCloud Drive), AirDrop, or Mail. Maps
  and place data aren't in it; they come back from the site.
- **Settings → Restore** picks such a file and merges it in: by id,
  the newer change winning. Restoring twice, or onto a phone that has
  newer check-ins, never loses anything.
- **Settings shows when you last backed up**, and Japlan nudges after
  a few days of check-ins without a backup.

This is the honest limit of on-the-phone: what wasn't backed up is lost
with the app. The sync step would remove that limit.

## Order of work

Each step deploys on its own:
1. The storage layer and bookmarks moved onto it (with their existing
   tests, plus a migration from today's key).
2. Check-ins with notes: the button, the sheet, the card's list,
   Japlan's events, the pin mark.
3. Photos: picking, shrinking, thumbnails, the full-screen view.
4. Backup and restore, and the last-backup line.

About two to three days in all, aiming to be done well before Dec 12.
Tested with unit tests (the store, merging, the backup round trip) and
the headless browser; Jerry checks on the iPhone what only it can show:
the photo picker, the share sheet saving to Files, and a restore after
reinstalling.

## Files

- `src/journal/` (new): `store.ts`, `photos.ts`, `backup.ts`, tests
- `src/data/bookmarks.ts` (onto the journal)
- `src/ui/checkin-sheet.ts` (new), `src/ui/detail.ts` (the button and
  the list), `src/ui/japlan.ts` and `src/plan/days.ts` (check-in
  events), the pin renderers (the mark), `src/ui/settings-sheet.ts`
  (backup and restore), `src/ui/app.ts`, `src/style.css`
- `CLAUDE.md`, `docs/design/regions-layers-filters.md`

## Open points for Jerry

1. **Where the Check in button sits** on the card: beside the bookmark
   in the card's header strip (one tap from anywhere) *(recommended)*,
   or with the card's other actions further down.
2. **Photos in the backup file**: in it, so one file restores
   everything *(recommended; it can run to tens of MB)*, or check-ins
   and notes only, small enough to mail.
3. **Visited**: a check-in stays private. The public Visited column
   stays a chat edit ("we went to X"), unless you want the backup file
   to double as the list Claude copies Visited dates from.
