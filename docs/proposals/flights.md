# Flights

Status: **proposed** (2026-12-01). Waiting on Jerry's go and the flight
details (a screenshot of each itinerary is enough).

Jerry wants to look up the trip's flights from the app. Decided with
him (2026-12-01):

- **Public, like lodging.** A data file in the repo, shown to everyone
  with the app. Flight number, date, airports and times only: never a
  confirmation code, ticket number, seat, fare or frequent-flyer number.
- **No names.** A flight never says who is on it.

## What you see

- **A plane button in the header**, beside Settings, opens a **Flights**
  sheet (the same kind of sheet as Settings and Diagnostics).
- **One row per flight**, in date order, with the next one to depart on
  top and past ones folded away under "Earlier":
  - the date, and the airline and flight number (`UA 837`);
  - from and to, as codes and names (`SFO San Francisco → HND Tokyo
    Haneda`), with each terminal when known;
  - departure and arrival in **each airport's own time**, labelled
    (`Dep 11:05 PST · Arr 15:25 JST, next day`), and the duration;
  - **Status**, a link that opens Google's live flight status for that
    flight number and date (`google.com/search?q=UA+837+flight+status`).
    Live status needs the network; everything else works offline.
- On the flight's day, its row is highlighted.

## Data

`data/flights.csv`, one row per flight leg, edited like the place files
(Claude adds rows from Jerry's screenshots; tests parse the real file):

| Column | Example | Notes |
| --- | --- | --- |
| ID | 1 | Stable, as in the other files |
| Date | 2026-12-12 | The departure date, in the departure airport's time |
| Flight | UA 837 | Airline code and number |
| From, To | SFO, HND | IATA codes; each must be in `src/config/airports.ts` |
| Departs, Arrives | 11:05, 15:25 | Local wall time at each airport |
| Arrival date | 2026-12-13 | Only when it isn't the departure date |
| Terminal from, Terminal to | I, 3 | Optional |
| Notes | | Optional, public like the rest |

`src/config/airports.ts` names each airport and its time zone (IANA:
`America/Los_Angeles`, `Asia/Tokyo`), so times and the "next flight"
are worked out the same way "open now" is (`zoneNow`, gotcha 1), right
wherever the phone is.

## How it loads

Like the places: the saved copy first, then a conditional refresh
(`docs/proposals/weak-signal.md`), so the sheet opens instantly on the
subway or in airplane mode. The places' staged loader is tied to
layers; I'd lift its fetch-and-save part into a small shared helper
that both use, rather than copy it.

The file is under `data/`, so adding or changing a flight is a
data-only deploy: no app update, no Update button (gotcha 13).

## Files

- `data/flights.csv` (new), and its row in `npm run snapshot`
- `src/config/airports.ts` (new)
- `src/data/flights.ts` and `src/data/flights.test.ts` (new): parse,
  check against the airports, order, next flight
- `src/data/load.ts`: the shared fetch-and-save helper
- `src/ui/flights-sheet.ts` (new), `src/ui/header.ts`, `src/ui/app.ts`,
  `src/style.css`
- A plane icon for the header button: Fluent Emoji's airplane (MIT,
  already credited in the README) unless Jerry finds one he prefers
- `CLAUDE.md` and `docs/design/regions-layers-filters.md`

## Later

The day timetable (M8b) can show the same rows on their days; this file
would be one of its sources.
