/* ============================================================
   geocode.js — pluggable geocoding providers.

   OSM knows roads. Google knows shops. For Indian retail that
   difference is most of the job, so the provider is a setting.

   A provider exposes:
     id, label, needsKey, note, rateMs
     queries(store, region)  -> [{q, how}]   in the order to try them
     lookup(q)               -> Promise<hit|null>
   where hit = {lat, lng, matchedName, formatted}

   Errors thrown with .fatal = true abort the whole run (bad key,
   quota, billing) instead of burning 200 requests that all fail.
   ============================================================ */
(function (root) {
  'use strict';

  var KEY = 'routeplanner.geocoder.v1';

  // Kept out of the backup export on purpose — a backup gets emailed around,
  // and an API key should not travel with it.
  var cfg = { provider: 'nominatim', apiKey: '', region: 'India', country: 'in' };
  try {
    var saved = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (saved) Object.keys(saved).forEach(function (k) { cfg[k] = saved[k]; });
  } catch (e) { /* first run */ }

  function config() { return cfg; }
  function setConfig(patch) {
    Object.keys(patch || {}).forEach(function (k) { cfg[k] = patch[k]; });
    try { localStorage.setItem(KEY, JSON.stringify(cfg)); } catch (e) { }
    return cfg;
  }

  /* ---- how much of the store's name does the match echo back? ---- */
  function tokens(v) {
    return String(v || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ')
      .split(' ').filter(function (t) { return t.length > 2; });
  }
  function nameScore(want, got) {
    var A = tokens(want), B = tokens(got);
    if (!A.length || !B.length) return null;
    var hit = 0;
    A.forEach(function (t) { if (B.indexOf(t) !== -1) hit++; });
    return Math.round(hit / A.length * 100) / 100;
  }

  // Address fields usually already carry the city, and sometimes the state.
  // Repeating them confuses the geocoder, so fold duplicates out of the query.
  function joinQuery(parts) {
    var seen = {}, out = [];
    parts.filter(Boolean).join(', ').split(',').forEach(function (p) {
      var t = p.trim(), k = t.toLowerCase();
      if (!t || seen[k]) return;
      seen[k] = true;
      out.push(t);
    });
    return out.join(', ');
  }

  function fatal(msg) {
    var e = new Error(msg);
    e.fatal = true;
    return e;
  }

  /* ---------------- Nominatim (free, no key) ---------------- */

  var nominatim = {
    id: 'nominatim',
    label: 'OpenStreetMap Nominatim',
    needsKey: false,
    rateMs: 1100,                       // their fair-use policy: one a second
    note: 'Free, no key, no sign-up. Good on roads and localities, thin on ' +
      'Indian retail — most small shops are simply not in OpenStreetMap.',

    // Address first. An unknown business name in the query makes Nominatim
    // miss a road it would otherwise have found, so the name is the fallback.
    queries: function (s, region) {
      var out = [];
      if (s.addressRaw || s.city) out.push({ q: joinQuery([s.addressRaw, s.city, region]), how: 'address' });
      if (s.name) out.push({ q: joinQuery([s.name, s.city, region]), how: 'name' });
      return out;
    },

    lookup: function (q) {
      var url = 'https://nominatim.openstreetmap.org/search?format=json&limit=1' +
        (cfg.country ? '&countrycodes=' + encodeURIComponent(cfg.country) : '') +
        '&q=' + encodeURIComponent(q);
      return fetch(url, { headers: { 'Accept': 'application/json' } })
        .then(function (r) {
          if (r.status === 429) throw fatal('Nominatim is rate-limiting this client (429). Slow down or switch provider.');
          if (!r.ok) throw new Error('HTTP ' + r.status);
          return r.json();
        })
        .then(function (j) {
          if (!j || !j[0]) return null;
          return {
            lat: parseFloat(j[0].lat), lng: parseFloat(j[0].lon),
            matchedName: String(j[0].display_name || '').split(',')[0],
            formatted: j[0].display_name
          };
        });
    }
  };

  /* ---------------- Google Places API (New) ---------------- */

  var google = {
    id: 'google',
    label: 'Google Places API (New)',
    needsKey: true,
    rateMs: 200,
    note: 'Far better coverage of Indian shops, because it indexes businesses ' +
      'rather than only roads. Billed per request, and the key sits in this ' +
      'browser — restrict it by HTTP referrer before using it anywhere real.',

    // Places text search is built for "business name + place", so unlike
    // Nominatim the name belongs in the query from the start.
    queries: function (s, region) {
      var out = [{ q: joinQuery([s.name, s.addressRaw, s.city, region]), how: 'name + address' }];
      if (s.addressRaw && s.city) out.push({ q: joinQuery([s.addressRaw, s.city, region]), how: 'address' });
      return out;
    },

    lookup: function (q) {
      if (!cfg.apiKey) throw fatal('No Google API key set.');
      return fetch('https://places.googleapis.com/v1/places:searchText', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': cfg.apiKey,
          // Ask for as little as possible — the field mask decides the billing tier.
          'X-Goog-FieldMask': 'places.location,places.formattedAddress,places.displayName'
        },
        body: JSON.stringify({
          textQuery: q,
          regionCode: (cfg.country || 'in').toUpperCase(),
          languageCode: 'en',
          maxResultCount: 1
        })
      })
        .then(function (r) {
          return r.json().catch(function () { return {}; }).then(function (j) {
            if (r.ok) return j;
            var msg = (j && j.error && j.error.message) || ('HTTP ' + r.status);
            // Key, billing and permission problems will fail for every row —
            // stop the run rather than repeat them 200 times.
            if (r.status === 400 || r.status === 401 || r.status === 403 || r.status === 429) {
              throw fatal(msg);
            }
            throw new Error(msg);
          });
        })
        .then(function (j) {
          var p = j && j.places && j.places[0];
          if (!p || !p.location) return null;
          return {
            lat: p.location.latitude, lng: p.location.longitude,
            matchedName: p.displayName && p.displayName.text,
            formatted: p.formattedAddress
          };
        });
    }
  };

  var providers = { nominatim: nominatim, google: google };

  function current() { return providers[cfg.provider] || nominatim; }

  root.Geocode = {
    providers: providers,
    current: current,
    config: config,
    setConfig: setConfig,
    nameScore: nameScore,
    joinQuery: joinQuery
  };
})(typeof window !== 'undefined' ? window : this);
