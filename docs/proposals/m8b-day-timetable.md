# M8b. Japlan: the day timetable

Status: **built** (2026-12-01), with Jerry's two flights, four
reservations and four hotel stays. Began as a flights-only proposal the
same day; Jerry folded flights into the day view (CLAUDE.md, M8b).
Changed while building: flights.csv gained an **Airline** column (the
card says "ZIPAIR ZG025"); an hour is 56 px and a flight's block an
hour, so a block's three lines fit; the date and band stay pinned
above the grid, which opens scrolled to the day's first event.

After Jerry's first look (2026-12-01):
- **× closes Japlan**, like the filter pages' strip, instead of "Done";
  Settings and Diagnostics followed, so every sheet closes with an ×.
- **On an event's card, that button is Back** (‹ before the title),
  returning to the day; the card's own back link went.
- **Swipe left for the next day, right for the previous**, with a short
  slide; on a card, swiping right goes back. Only a quick (under a
  second), clearly sideways stroke of 60 px or more counts, so
  scrolling the hours never changes the day.
- **A list view** (Jerry, the same day): a button beside Today turns
  the hour grid into a short list of the day's events, one row each
  (time, title, detail), tapping into the same info card. The band stays
  pinned above it. On today, a "Now" line falls between past rows
  (dimmed) and the rest. The choice is remembered on the device
  (`localStorage`, `japlan-view`); swipes and ‹ › work the same.
- **The date and its tools moved to a footer** (Jerry, 2026-12-03):
  ‹ the date ›, Today, the check-ins toggle and the view toggle sit under
  the scroll, in thumb's reach, like the main panel's footer; the band
  (the night's hotel, other time zones) stays pinned at the top. The
  footer hides while an event's card is open, which has Back.
- **Each end of a flight names the other** (Jerry, the same day), as
  its second line: the takeoff "lands Sun 19:55 Japan time", the landing
  "left Sat 15:35 San Francisco time". Still two events, one on each
  day, each in its own local time.

## Decided with Jerry (2026-12-01)

- **The "Japlan" button** in the header opens it, with the blueprint
  scroll icon Jerry found (`src/ui/icons/japlan.webp`).
- **Local time.** Each event shows at the wall-clock time where it
  happens, on that place's date; "today" is the phone's own date.
- **First sources: flights, hotel stays, reservations.** Flights start
  with Jerry's own two.
- **Tapping an event opens an info card inside Japlan**, not the
  place's card: the details at a glance, then buttons to go further
  (the place's card, or the place on the map). Back returns to the
  same day.
- **Public, like lodging, and no names.** The data files hold times,
  places, flight numbers and party sizes. Never a confirmation code,
  ticket or seat, price, card detail, allergy, or who is going.

## What you see

A page like Google Calendar's day view, which Jerry showed earlier:

- **The date** at the top (`Fri, Dec 18`), with ‹ › to step a day and
  **Today**. It opens on today; before the trip, on its first day.
- **A band** under the date for things without a time: where we sleep
  that night ("BOOK HOTEL · Jimbocho"), and events from another time
  zone (below).
- **An hour grid**, scrolled to the first event, with timed blocks:
  check-in and check-out, reservations, a flight's departure or
  arrival. A line marks now on today's page.

Tapping a block opens its **info card**:

| Event | Shows | Buttons |
| --- | --- | --- |
| Reservation | Place, time, party size, address, notes | Place card · Show on map |
| Check-in / out | Hotel, time, address | Place card · Show on map |
| Flight | Number, both airports and local times, terminals, duration | Status (Google's live status) |

"Show on map" leaves Japlan and selects the place on the map, as a
share link does. "Place card" opens the place's card the same way.

## Time zones

Each day's grid uses one zone: where we sleep that night (the hotel's
region), or else the zone of the day's first event, or else the phone's.
An event in another zone goes in the band, with its zone named, instead
of on the grid. Only the two travel days need this:

| Day | Grid | On it |
| --- | --- | --- |
| Sat Dec 12 | San Francisco | 15:35 ZG025 departs SFO for Narita |
| Sun Dec 13 | Tokyo | 19:55 ZG025 lands at NRT, from SFO (11 h 20 min); check in at BOOK HOTEL |
| Wed Dec 23 | Tokyo | check out of lyf Ginza; 21:25 ZG026 departs NRT. Band: "lands SFO 13:35 San Francisco time" |

Times are worked out with `zoneNow`-style wall-clock dates (gotcha 1),
so they're right wherever the phone is.

## Data

All three files are under `data/`, so a change is a data-only deploy:
no app update (gotcha 13). They load saved-copy-first with a
conditional refresh, like the places (`weak-signal.md`), so Japlan opens
offline.

**`data/flights.csv`**, one row per leg. A flight several of us take is
one row.

| Column | Example | Notes |
| --- | --- | --- |
| ID | 1 | Stable |
| Flight | ZG025 | Airline code and number |
| From, To | SFO, NRT | IATA codes, each in `src/config/airports.ts` (name, time zone) |
| Departs | 2026-12-12 15:35 | Local time at From |
| Arrives | 2026-12-13 19:55 | Local time at To |
| Terminal from, Terminal to | | Optional |
| Notes | | Optional |

**`data/lodging.csv`** gains **Check-in** and **Check-out**
(`2026-12-13 15:00`, local). The dates now written in the four hotels'
notes move there, and the notes keep the directions.

**`data/plans.csv`**, reservations and other fixed points:

| Column | Example | Notes |
| --- | --- | --- |
| ID | 1 | Stable |
| Place | drinks:7 | A place's id; its region gives the zone and its pin the map |
| Kind | | Optional (2026-12-02): `Transit` for getting from one place to another, drawn in the flights' blue; blank for a reservation, in the accent |
| Starts | 2026-12-15 15:00 | Local |
| Ends | | Optional; blocks default to an hour |
| Title | | Optional; else the place's name |
| Party | 4 | Optional |
| Notes | | Optional, public |

From the screenshots (codes, names, allergies and card left out):

| Place | When | Party |
| --- | --- | --- |
| Koffee Mameya Kakeru (drinks 7) | Tue Dec 15, 15:00 | 4 |
| Choshoku Kishin, Kyoto (new place) | Fri Dec 18, 07:30 | 4 |
| Choshoku Kishin, Kyoto | Fri Dec 18, 09:00 | 5 |
| Oryori Mashita, Gion (new place) | Fri Dec 18, 18:30, omakase | 9 |

Choshoku Kishin and Oryori Mashita join `data/food.csv` first, by the
usual flow (`adding-places.md`): research, the rows in one message,
Jerry's go.

## Files

- Data: `data/flights.csv`, `data/plans.csv` (new); `data/lodging.csv`
  (two columns); `data/food.csv` (two places); `npm run snapshot` writes
  the new files too
- `src/config/airports.ts` (new)
- `src/plan/` (new): parsing and checks for the three sources, merging
  them into days, the zone rules; with tests, including the three
  travel days above
- `src/data/load.ts`: the fetch-and-save part shared with the places
- `src/ui/japlan.ts` (new): the page, the grid, the info card
- `src/ui/header.ts`, `src/ui/app.ts`, `src/style.css`,
  `src/ui/icons/japlan.webp`
- `CLAUDE.md`, `docs/design/regions-layers-filters.md` (lodging's new
  columns), `docs/design/adding-places.md` (adding a plan or a flight)

## Later

- Other travellers' flights, still without names.
- The Visited dates on past days, and places' Events on theirs.
- M10's trip planner could add its stops as plans.
