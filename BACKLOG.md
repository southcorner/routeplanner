# Backlog

What this build deliberately does not do, and roughly what it would take.

---

## Deferred from the handover's five phases

**Multi-user sync (Supabase + RLS).** Today the data lives in one browser's
`localStorage`, so the admin's laptop and the rep's phone are separate worlds and
backup/restore JSON is the only bridge. This is the first thing to build if the app
graduates past one person. The data model in the handover §4 still stands; the shapes
in `assets/data.js` were kept close to it deliberately, so the migration is mostly
swapping the persistence layer, not rewriting the app.

**Real road distances (OSRM).** Everything is straight-line × 1.35 at 24 km/h. Fine
for sequencing, wrong for promising arrival times — and it badly misjudges anywhere
a river, a ghat road or a level crossing sits between two shops. `buildMatrix()` in
`assets/routing.js` is the seam: swap the body for a POST to OSRM `/table`, keep the
haversine version as the fallback, and surface *"estimated distances — routing
service unavailable"* rather than degrading quietly. Cache legs per store pair.

**Proper offline (Dexie + outbox).** `localStorage` survives no signal, which covers
the rep standing in a concrete-walled shop. What it doesn't do: queue writes for a
server that isn't there yet, dedupe a double flush on a client-generated UUID, or
cache map tiles for the day's bounding box. All of that arrives with the backend,
not before it.

**Visit photos.** The visit form captures outcome, order value, collection,
competitor note and next action, but no images. Needs client-side compression and
somewhere to put the bytes — both wait on the backend.

**Closure dashboard.** Target vs actual per trip, competitor shelf-share trend by
city, and the coverage-gap report (stores not visited in N days). The visit log is
already capturing what these need; it's a reporting layer, not new plumbing.

**Stock check per SKU.** `visits.stock_check` in the handover is a per-SKU array of
`{sku, on_shelf, facings}`. That needs a product master this build doesn't have.

**Trip-level targets and expenses.** `trips.targets` / `trips.budget` exist in the
handover's schema and nowhere here.

**OR-Tools for larger days.** Two-opt is comfortable to ~15 stops a day, which is
double what a rep actually does. Above that, or for optimising the multi-day
assignment properly instead of clustering geographically, move it behind an API.

---

## Out of scope for v1 (handover §10)

Order taking with live inventory · invoicing · expense approval workflows ·
multi-rep territory optimisation · WhatsApp integration.

**Territory auto-assignment stays out on purpose.** It looks tempting and it always
fights the human who knows the market.

---

**Proxy the geocoder server-side.** The Google Places key sits in the browser, so it
is only as safe as its referrer restriction. Once there's a backend, move the call
behind it: the key stops being public, and you can cache results so re-geocoding the
same shop twice costs nothing. Same seam as the OSRM work — `assets/geocode.js`
providers already isolate it to one `lookup()` per provider.

**Batch geocoding is one shop at a time.** Places has no bulk endpoint, so a
thousand-store import is a thousand requests. Fine at 5/sec, but a server-side job
with a result cache would make re-runs free.

## Smaller things noticed while building

- **Undo is one level deep and lives in a toast.** Drag a pin, get a 6-second window
  to undo. The full history is logged either way, but there's no UI to roll a store
  back to an arbitrary earlier position — you read the coordinates off the log and
  retype them.
- **`Balance days` discards manual ordering** in every day it touches, and warns
  about it. It also can't yet respect a day's budget — it clusters purely on
  geography, so a dense cluster can still produce an over-budget day that you then
  fix by hand.
- **Closed-day conflicts are flagged, not resolved.** The app tells you a shop is
  shut on the day you've scheduled it; moving it to another day is your call. Worth
  offering "move all conflicts to the next day where the shop is open".
- **No print stylesheet.** Reps who want paper currently export the day CSV.
- **Store merge is refuse-only.** Import declines to merge duplicates and hands you
  the list. There's no UI to actually merge two existing records — pick a survivor,
  keep the best pin by precedence, and repoint the trip stops.
