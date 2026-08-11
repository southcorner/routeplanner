# Field Route Planner

Plan a multi-day sales trip, keep an honest store master, and run the day from a
phone. Static files — no build step, no server, no accounts.

**Open `index.html`.** That's it. Double-click it, or serve the folder:

```bash
npx http-server -p 8080 .     # then http://localhost:8080
```

It loads with a sample 3-day Tamil Nadu trip (24 stores across Madurai, Dindigul,
Theni, Sivakasi, Karur and Trichy) so there's something to drive on the first open.
**Stores → Backup → Reset demo** clears it once you've imported your own.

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
app guesses the obvious ones. `sample-stores.csv` in this folder is a working
starting point; its headers are all auto-detected:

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

1. **Stores → Geocode.** Set the *region hint* — it's appended to every lookup, so
   `Tamil Nadu, India` keeps a shop called "Anna Nagar" out of Chennai. Leave *only
   stores with no pin* ticked. It shows how long the run will take before you start,
   and you can stop it mid-way; anything already pinned is kept.
2. Each store is tried twice: the **address** first, then the **shop name** as a
   point of interest. Name-first sounds better and isn't — an unknown business name
   in the query makes the geocoder miss a road it would otherwise have found.
3. **Triage.** Filter the table by *Geocoded — unverified* and sort by confidence.
   Every pin the geocoder wrote is a guess.
4. **Correct on the map.** Plan tab, drag the grey pins. Each drag flips that store
   to `manual` and it's protected from then on.

Budget roughly 20–40% wrong pins on Indian bazaar addresses, and more where the
address is a landmark rather than a street ("opposite the bus stand"). Rows the
geocoder can't place at all stay as *no pin* and are listed in the run log — those
need a human with local knowledge, or a rep's GPS check-in to fix them for good.

Nominatim is one request per second (slow by design, per their fair-use policy) and
needs a connection. For thousands of addresses rather than hundreds, use a paid
geocoder or a self-hosted Nominatim — but the triage step above doesn't change.

---

## Exports

- **Open in Maps** — the whole day as a Google Maps route. Google caps the URL at 9
  points; past that you get a warning and should use the Field tab instead.
- **Copy for Sheets** — tab-separated manifest, straight into a spreadsheet.
- **Day CSV** / **Export CSV** — the day sheet, or the whole store master.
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
