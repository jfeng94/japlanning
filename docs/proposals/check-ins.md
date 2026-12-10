# Check-ins, and keeping what's on the phone

Status: **done** (2026-12-02; go the same day). Proposed 2026-12-01; spontaneous
check-ins and the header button added the same day, and Jerry's answers
to the open points the next (under "Decided").

## Why

Jerry wants to record the trip as it happens: check in at a place, or
anywhere at all, with a note and photos, and see it on the place's card,
on the map and in Japlan. And
what the app keeps on the phone should survive a wipe. Reinstalling to
recover from the white screen (gotcha 15) lost his bookmarks.

## Decided with Jerry (2026-12-01)

- **On the phone only, for now.** Check-ins are personal, kept in the
  app's own storage beside the bookmarks, with no accounts and no
  server. Nothing goes in the public data files.
- **Anywhere, not only at places** (Jerry, the same day): a check-in
  can be spontaneous, tagged with where the phone is (the spot a photo
  was taken), with no place in the data at all.
- **A Check in button in the header**, with the flag-on-a-mountain icon
  Jerry found (`src/ui/icons/checkin.webp`). With a place's card open it
  checks in at that place, otherwise where you are (Jerry, 2026-12-02:
  "let's try check in at that place to start").
- **Photos at full resolution in the backup, as files of their own**
  (2026-12-02), not packed into one big file: see "Surviving a wipe".
- **Visited stays a chat edit.** Check-ins stay private; "we went to X"
  in a session fills the public column, as now (2026-12-02).
- **Two photo buttons** (Jerry, 2026-12-02, after asking whether the
  camera can open in the app):
  - **Camera** opens iOS's own camera screen over the app (a file input
    with `capture`). It has fewer features than the Camera app (no
    Portrait or other modes, no Live Photos), and its photo goes only
    into the app, not the camera roll, with no location of its own: the
    app records the phone's position instead.
  - **Photos** picks one or several from the library, for shots taken in
    the Camera app with all its features; those are in iCloud Photos
    already. The app reads a picked photo's own GPS tag when iOS leaves
    it in.
  - A camera the app draws itself (`getUserMedia`) was ruled out: its
    photos are video frames (no flash, Night mode or still-photo
    processing), and iOS may keep asking a Home Screen app for camera
    permission.
  - **Save to Photos** on each photo, through the share sheet, for a
    camera snap worth keeping before the next backup.
- **Built so a sync service can follow.** Everything the app records
  goes through one small storage layer, so a later hosted backend
  (Supabase or Cloudflare, with sign-in) plugs in behind it, and the
  phone's store becomes its offline queue. That later step is also what
  would make private details safe to show (confirmation numbers, the
  group's own feed); it gets its own proposal.

## What you see

**The flag button in the header** checks in:
1. **With a place's card open, at that place.** One tap records now, in
   the place's own local time.
2. **Otherwise, where you are.** One tap records now and the phone's
   position (with its accuracy). If a place in the data is within about
   50 m, the sheet offers it: "At Koffee Mameya Kakeru?", one tap to
   link. Underground with no fix, it takes the last position from the
   past few minutes; with none, the check-in saves without a spot and
   the sheet offers "Use my location" again later.
3. Either way, a small sheet opens to add a note and photos (iOS's
   photo picker works in a Home Screen app), or change the time ("I was
   here at lunch"); it saves as you go, and Delete removes it.

**Save before it counts** (Jerry, 2026-12-10: "checking in should
require a save before committing"). The flag opens a *New check-in*:
a draft, kept out of the journal, with a Save button where Delete would
be. Save records it (and its photos) and closes the sheet with
"Checked in at …"; closing it throws the draft away, asking first
("Discard this check-in?") when it holds a note, a name or photos, and
quietly when it holds nothing but the time and place. A draft's photos
are stored as they're added and deleted with it; any left by a draft
the app closed on are deleted at the next launch. A check-in already
saved still saves as you go, with Delete.

**A name of your own** (Jerry, 2026-12-02) for a check-in that isn't at
a known place: the sheet's heading is a field, with what it would be
called otherwise ("Near Kiyosumi") as its placeholder. The name is its
title in Japlan and labels its flag on the map, as a pin's name does;
clearing it brings the area back. A check-in at a place keeps the
place's name.

**On a place's card**, its check-ins: "Fri, Dec 18 · 07:41", the note,
and photo thumbnails that open full-screen. The place's pin gets a small
mark, as bookmarked ones do.

**On the map**, a check-in that isn't at a known place is a small flag
at its spot (Jerry, the same day: only those; one at a place shows on
that place's card and pin instead). Tapping a flag opens its card: time,
area ("near Gion", from the area shapes Here uses), note and photos.

**In Japlan**, each check-in is an event on its day at its local time,
in its own colour, in the grid and the list; tapping it opens its card
(the place's check-in card, or the flag's), with Show on map. Plans show
what was booked; check-ins show what happened.
- **A check-ins toggle** beside the list/hours button (Jerry, the same
  day) hides them, leaving only flights, stays and plans. Remembered on
  the device, like the view.

## Storage

- **IndexedDB**, through `idb-keyval` as the bookmarks and maps already
  are. The app already asks for persistent storage before the first map
  download (`navigator.storage.persist()`), which makes WebKit much less
  likely to clear it.
- **A check-in** is a record: an id; the place's id if it's linked to
  one; its spot (latitude, longitude, accuracy) if it has one; the
  instant and its zone (the place's region's, or the region whose map
  box holds the spot, else the phone's); a note; its photos' ids; when
  it was made and last changed; and a deleted flag rather than a real
  delete, so a later sync can tell "deleted here" from "never seen".
- **Location** goes through the app's own locate code and Location
  setting (M6), with the same iOS caveats (gotcha 10). A photo's own
  GPS tag would be better still for "where this was taken", but iOS may
  strip it from photos picked in a web page; the build checks on
  Jerry's phone and uses it when it's there.
- **Photos** are kept as iOS hands them over, at full resolution (2 to
  5 MB each), beside two copies the app makes to show them: about 1600
  px on the long side (about 300 KB) and a small thumbnail, JPEG since
  WebKit can't encode WebP from a canvas. `createImageBitmap` turns
  them the right way up. A trip's worth (say 200 photos) is 0.5 to 1 GB
  on the phone; Settings shows what the app holds. If space gets tight,
  a later option is to drop the full-size copies once they're backed up.
  - **To check on the phone:** whether the picker hands over full size
    (it converts HEIC to JPEG for a web page, at full size as far as
    known), and whether it keeps the GPS tag.
- **Photos are copies.** A web app on iOS can't keep a link to a photo
  in the Photos library or a file in Files: WebKit has no File System
  Access API, and a picked file is a copy with no lasting reference.
  So the app keeps its own copy, and the backup writes copies out.
- **One `Journal` interface** (`src/journal/store.ts`) holds check-ins,
  photos and the bookmarks. Today its one implementation is the phone's
  IndexedDB; a sync backend would be a second.

## Surviving a wipe: backup and restore

A web app on iOS can't write files by itself or back up in the
background, so a backup is a button press:

- **Settings → Back up** opens iOS's share sheet with a set of files;
  **Save to Files** puts them in a folder (say iCloud Drive → Japlan):
  - `japlan-backup.json`: every journal record (check-ins, photos'
    records, bookmarks, removals), small, naming each photo by its file.
    Settings aren't in it: a restore shouldn't change how a phone is set
    up, and they take a minute to set again;
  - each photo as an ordinary full-size JPEG,
    `japlan-2026-12-18-0741-a3f9.jpg` (the check-in's local date and
    time, and a short id), which Files and Photos open like any other.
  Maps and place data aren't in it; they come back from the site.
- **Only new photos go each time.** The app remembers which photos are
  backed up, so each backup is the JSON (saved over the last one) and
  the photos since. If iOS balks at a big batch, the backup goes in
  several taps ("Back up, 2 of 3"): at most 30 files or 100 MB a share.
- **Settings → Restore** picks the folder's files (Select all in the
  Files picker) and merges them in: by id, the newer change winning,
  photos matched by name, and any it can't find listed. Restoring twice,
  or onto a phone that has newer check-ins, never loses anything.
- **Settings shows when you last backed up** and what's new since.

**Can it be automatic?** (Jerry, 2026-12-02.) Not without a server. iOS
only opens the share sheet from a tap, Safari has no way for a web app to
keep a folder and write to it (the File System Access pickers, which
Apple opposes), and nothing runs while the app is closed. A restore needs
the files picked too: a reinstalled app doesn't know where the backup is.
The options were:
- **A, chosen:** no server; the button in Settings for now (Jerry: "please
  place the button in the settings panel for now", so no daily nudge yet),
  photos taken in the Camera app already in iCloud Photos, and a
  Camera-button photo offered to the camera roll as soon as it's added (a
  toast whose tap opens the share sheet).
- **B, a small sync service** (Cloudflare or Supabase, with sign-in):
  every change uploads while the app is open with signal, and a restore
  is signing in. The same step would make private details safe to show.
  Its own proposal if wanted.
- **C, the app writing to Google Drive itself:** ruled out; Google's
  sign-in in a Home Screen app on iOS is unreliable and its access lasts
  an hour.

This is the honest limit of on-the-phone: what wasn't backed up is lost
with the app. The sync step would remove that limit.

## Order of work

Each step deploys on its own:
1. The storage layer and bookmarks moved onto it (with their existing
   tests, plus a migration from today's key). **Done 2026-12-02**:
   `src/journal/store.ts`, a database of its own (`japlanning-journal`);
   the old `bookmarks:v1` key is copied once and left in place, so an
   older build still finds it.
2. Check-ins with notes: the header button, at a place or at your
   position, the nearest-place offer, the sheet, the card's list, the
   pin mark, the map's flags, Japlan's events and its toggle. **Done
   2026-12-02**, as described above, with these details settled while
   building:
   - The sheet saves the note half a second after typing stops (and on
     closing), and Delete takes two taps.
   - The offer reaches 50 m, or the fix's own accuracy up to 100 m, and
     lists at most three places; "Not here" unlinks again.
   - With Location off in Settings, a check-in away from places saves
     without a spot and offers "Use my location" instead of looking by
     itself.
   - The pin mark ranks below "?" and "zz" and above the bookmark
     (`regions-layers-filters.md`, "Marks").
   - Japlan's check-ins are orange (the flag's colour, `--checkin`);
     tapping one opens its sheet, whose Back returns to the day.
3. Photos: picking, shrinking, thumbnails, the full-screen view.
   **Done 2026-12-02:**
   - **Storage.** Each photo is a journal record (its check-in, source,
     size, spot), with its three copies in `japlanning-photos`
     (`src/journal/photos.ts`). The copies are full size, about 1600 px,
     and about 400 px.
   - **Adding** goes one photo at a time, to keep memory down.
   - **Location.** `src/journal/exif.ts` reads a picked photo's GPS tag.
     A camera photo takes a fix under two minutes old, or asks for one,
     and a check-in still without a spot takes its first photo's.
   - **The viewer** (`src/ui/photo-viewer.ts`) swipes between photos,
     closes on a pull down, saves through the share sheet, and deletes
     with two taps.
   - **Deleting a check-in** deletes its photos.
   - **Where they show.** The card's check-in rows show up to four
     thumbnails, and Japlan's list says "3 photos" when there's no note.
     Diagnostics counts the photos in "Stored by this app".
4. Backup and restore, and the last-backup line. **Done 2026-12-02:**
   - **Logic** in `src/journal/backup.ts`: the plan, the batches, the
     state of what's backed up (`localStorage`, `japlan-backup:v1`),
     reading a backup and restoring from picked files.
   - **The section** is `src/ui/backup-section.ts`, at the top of
     Settings.
   - **The files are made ready when Settings opens,** so the tap can
     share them at once: iOS refuses a share started after an await.
     They're Blob handles from storage, not bytes in memory.
   - **A photo named in the backup but not picked** still counts as
     backed up, and can be restored later on its own with the JSON.
   - **Without file sharing** (a desktop browser), Back up downloads
     the files instead.
   - **Checked in Chromium:** back up, add a photo, back up again (only
     it went), then restore into a fresh profile with one photo left
     out, then that photo alone.

About two to three days in all, aiming to be done well before Dec 12.
Tested with unit tests (the store, merging, the backup round trip) and
the headless browser; Jerry checks on the iPhone what only it can show:
the photo picker, the share sheet saving to Files, and a restore after
reinstalling.

## Files

- `src/journal/` (new): `store.ts`, `photos.ts`, `backup.ts`, tests
- `src/data/bookmarks.ts` (onto the journal)
- `src/ui/checkin-sheet.ts` (new), `src/ui/header.ts` (the flag
  button) and `src/ui/icons/checkin.webp`, `src/ui/detail.ts` (the
  card's list), `src/map/` (the pin mark and a flags layer),
  `src/ui/japlan.ts` and `src/plan/days.ts` (check-in events and the
  toggle), `src/ui/settings-sheet.ts`
  (backup and restore), `src/ui/app.ts`, `src/style.css`
- `CLAUDE.md`, `docs/design/regions-layers-filters.md`

## Open points

None. Jerry checks on the iPhone what only it can show (above), and the
photo picker's sizes and GPS once photos are in.
