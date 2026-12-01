# Check-ins, and keeping what's on the phone

Status: **proposed** (2026-12-01; spontaneous check-ins and the header
button added the same day). Waiting on Jerry's go and the open points
at the end.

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
  Jerry found (`src/ui/icons/checkin.webp`).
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
2. Check-ins with notes: the header button, at a place or at your
   position, the nearest-place offer, the sheet, the card's list, the
   pin mark, the map's flags, Japlan's events and its toggle.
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
- `src/ui/checkin-sheet.ts` (new), `src/ui/header.ts` (the flag
  button) and `src/ui/icons/checkin.webp`, `src/ui/detail.ts` (the
  card's list), `src/map/` (the pin mark and a flags layer),
  `src/ui/japlan.ts` and `src/plan/days.ts` (check-in events and the
  toggle), `src/ui/settings-sheet.ts`
  (backup and restore), `src/ui/app.ts`, `src/style.css`
- `CLAUDE.md`, `docs/design/regions-layers-filters.md`

## Open points for Jerry

1. **Photos in the backup file**: in it, so one file restores
   everything *(recommended; it can run to tens of MB)*, or check-ins
   and notes only, small enough to mail.
2. **Visited**: a check-in stays private. The public Visited column
   stays a chat edit ("we went to X"), unless you want the backup file
   to double as the list Claude copies Visited dates from.
3. **The flag with a place's card open**: it checks in at that place
   *(recommended: one button, one habit)*, or the card gets its own
   Check in button and the header's flag is only for checking in where
   you are.
