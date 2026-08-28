# Field Route Planner

Plan a multi-day sales trip, keep an honest store master, and run the day from a
phone. Static files — no build step, no server, no accounts.

**Open `index.html`.** That's it. Double-click it, or serve the folder:

```bash
npx http-server -p 8080 .     # then http://localhost:8080
```

It starts empty — one blank day, no stores. Fill the master from **Stores → Import
CSV** (or **Add store**), then drop the day's base on the map and add stops.
**Stores → Backup → Reset all** wipes everything back to empty.

---

## The three screens

**Plan** — the office view. Day tabs across the top; a map on the left; the day's
manifest with sequence, arrival time and leg distance on the right. Drag any pin to
correct where a shop actually is; the route resequences on drop. Drag the teal
diamond to move the day's base. The budget bar goes red when the day doesn't fit.

**Stores** — the master. Search, filter by pin provenance / grade / city, import a
CSV with your own column names, geocode addresses, export. This is the table that
makes the company faster every year; everything else is disposable.

**Field** — the rep's day, built for one hand in bright sun. Vertical card stack,
current stop at the top with three fat buttons: Navigate (one leg at a time, not a
nine-waypoint URL), Check in (GPS), Log visit. *Recalc from now* reschedules the
rest of the day from the actual clock when the morning has run late.

---

## The rule that matters

**Address strings are a guess. Pin positions are truth.**

Every store carries a `pinSource` with strict precedence:

```
gps  >  manual  >  geocoded
```

- The geocoder may only write to a store whose pin is still `geocoded`.
- Dragging a pin sets `manual`.
- A rep checking in from inside the shop sets `gps`, and that is final.
- Nothing downgrades, ever. Re-running **Geocode** across the whole master is a
  no-op for every shop anyone has corrected — that's the point of running it.

Every location change is appended to a history log (old/new coords, source, who,
when, why) and shown in the store's edit dialog. When a route looks wrong six months
from now, that log is how you find out why.

The gate is one function — `Data.setLocation()` in `assets/data.js`. All writes go
through it; it returns `{applied, reason}` and the UI surfaces the refusal rather
than failing quietly.

---

## What it assumes about the road

Stated in one place, at the top of `assets/routing.js`:

| | |
|---|---|
| Road distance | straight-line × **1.35** |
| Average speed | **24 km/h** |
| Time in store | A **45 min**, B **25 min**, C **15 min** (overridable per store) |

These are estimates, not a routing engine — good enough to sequence a day and spot
one that won't fit, not good enough to promise a shopkeeper a time to the minute.
Swap in a real distance matrix (OSRM `/table`) when the numbers need to be exact;
`buildMatrix()` is the seam.

The day schedule also respects **closed weekdays** (flagged loudly, never silently
dropped), **lunch windows** (arriving inside one pushes arrival to the end of it),
and the **day budget** (reports how far over).

---

## Importing your own stores

**Stores → Import CSV.** Any column names — you map them in the dialog, and the
app guesses the obvious ones. These headers are all auto-detected, so a file using
them imports with no mapping at all:

```
Store Name,Grade,City,Owner,Phone,Lat,Lng,Address,Status
```

Only **Store Name** is required. Everything else can be blank or absent — a store
with no coordinates imports fine and shows as *no pin*. Grade falls back to B,
status to `prospect`. Extra columns are ignored, so you can feed it an export from
your existing system untouched.

Nothing is overwritten silently:

- Rows matching an existing store on **phone**, or on **name + city**, are held back
  and listed for your decision. Merging is never automatic.
- Imported coordinates arrive as `geocoded` unless you tick *these coordinates are
  verified*, so an import can never clobber a pin someone fixed by hand.
- Rows with no coordinates import fine and show as *no pin*. Run **Geocode**, then
  correct them on the map.

### If you only have addresses

Leave `Lat` and `Lng` blank (or omit the columns) and import anyway. Then:

1. **Stores → Geocode.** Pick a provider (below), set the *region hint* — appended
   to every lookup, so `Tamil Nadu, India` keeps a shop called "Anna Nagar" out of
   Chennai. **Test one** does a single dry-run lookup and writes nothing, which is
   how you check a key before spending 200 requests on a broken one.
2. **Run.** It shows the run length up front, you can stop mid-way, and anything
   already pinned is kept. A key/billing/referrer error aborts the whole run rather
   than repeating itself 200 times.
3. **Triage.** Filter the table to *Geocoded — unverified* and look at the **match**
   score: how much of your store's name the geocoder's answer echoed back. `match 0`
   means it found *something else* — a road, a bus stand, the wrong shop. Those are
   the ones to check first.
4. **Correct on the map.** Plan tab, drag the grey pins. Each drag flips that store
   to `manual` and it's protected from then on.

### Choosing a provider

| | Nominatim (default) | Google Places API (New) |
|---|---|---|
| Key | none | required |
| Cost | free | billed per request |
| Speed | 1/sec (their fair-use policy) | ~5/sec |
| Indian retail | **poor** — most small shops aren't in OSM | good — it indexes businesses |
| Query order | address first, shop name as fallback | name + address together |

**If you're geocoding Indian shops, use Google.** OSM knows roads; it does not know
"Ravi Sports, East Masi Street". Nominatim will keep returning the street, which
scores `match 0` and lands you a pin on the wrong end of a long road.

To set Google up: enable **Places API (New)** in a Google Cloud project with billing
on, make an API key, and paste it into the Geocode dialog. Two things to know:

- **The key lives in this browser and is visible to anyone who opens the page.**
  Restrict it in the Cloud console — HTTP referrer restriction to wherever you host
  this, and API restriction to Places API only — *before* using a real key. It is
  deliberately kept out of the backup JSON so it can't leak that way.
- We request the smallest field mask that answers the question (location, formatted
  address, display name), which keeps you in the cheaper billing tier. Check current
  Places pricing before a large run — a few thousand shops is real money.

The classic Geocoding web service is *not* usable here: it doesn't send CORS headers,
so a browser can't call it. Places API (New) can be called from the browser, which is
why it's the one wired up.

### The shops no geocoder will find

For a shop in a bazaar lane with an address like "opposite the bus stand", no
geocoder is going to help. Open the store, hit **Search Google Maps ↗**, find the
shop by eye, right-click it, copy the coordinates, and paste them into the box next
to the button — it accepts a raw `9.9252, 78.1198` pair or a pasted Google Maps link
of any shape. Free, and more reliable than any batch job.

Budget roughly 20–40% wrong pins on Indian bazaar addresses even with Google. The
real fix arrives on its own: the first rep to check in from inside the shop sets a
`gps` pin, and that one is final.

---

## Exports

- **Open in Maps** — the whole day as a Google Maps route. Google caps the URL at 9
  points; past that you get a warning and should use the Field tab instead.
- **Copy for Sheets** — tab-separated manifest, straight into a spreadsheet.
- **Day CSV** — the day sheet, one row per stop, carrying the visit log the rep
  filled in: outcome, order value, collection, competitor, next action and notes.
- **Export CSV** — the whole store master. Ends with `LastOutcome`,
  `LastCompetitor` and `LastVisitDate` from the most recent call on each store.
  It is one row per store, so a shop visited twice shows only the latest visit —
  use the Day CSV when you need every call.
- **Backup** — the entire dataset as JSON. Do this before any bulk change.

---

## Where the data lives

`localStorage`, in the browser you opened it in. Nothing leaves the device except
tile requests, geocoder lookups and whatever you click through to Google Maps.

That means: it works on a plane, and it does **not** sync between the admin's laptop
and the rep's phone. Backup/restore JSON is the bridge for now. Multi-user sync is
the first thing to build if this graduates — see `BACKLOG.md`.

Leaflet is vendored in `vendor/leaflet/` rather than pulled from a CDN, so the app
opens with no signal. Map *tiles* still need a connection; the manifest, timings and
exports all work without one.

---

## Tests

The routing and scheduling layer is pure functions, no DOM:

```bash
node --test tests/routing.test.js
```

17 tests covering distance, two-opt, the schedule walk, closed days, lunch windows,
budget overflow and the multi-day split.

---

## Layout

```
index.html              markup for all three views
assets/routing.js       haversine, matrix, nearest-neighbour, 2-opt, scheduleDay, k-means
assets/data.js          store master, trip, visits, pin precedence gate, CSV, persistence
assets/app.js           map, rendering, dialogs, wiring
assets/app.css          the instrument-panel styling
vendor/leaflet/         Leaflet 1.9.4, vendored (BSD-2-Clause)
tests/routing.test.js   unit tests for the pure layer
```

Browser support: anything current. Geolocation check-in needs `https://` or
`localhost` — browsers refuse it over plain `http://` on a LAN address.
