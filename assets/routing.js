/* ============================================================
   routing.js — pure geometry, sequencing and scheduling.
   No DOM, no framework. Loadable as a classic script (window.Routing)
   or via require() in Node for the unit tests.
   ============================================================ */
(function (root, factory) {
  var api = factory();
  root.Routing = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /* ---- assumptions, stated in one place ---- */
  var ROAD_FACTOR = 1.35;                        // straight-line km -> road km
  var SPEED_KMH = 24;                            // average speed, town + highway mix
  var SERVICE_BY_GRADE = { A: 45, B: 25, C: 15 }; // minutes in store

  /* ---------------- geometry ---------------- */

  function haversine(a, b) {
    var R = 6371, t = Math.PI / 180;
    var dLat = (b.lat - a.lat) * t, dLng = (b.lng - a.lng) * t;
    var x = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(a.lat * t) * Math.cos(b.lat * t) *
      Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return 2 * R * Math.asin(Math.sqrt(x));
  }

  function roadKm(a, b, factor) {
    return haversine(a, b) * (factor || ROAD_FACTOR);
  }

  // points[0] is the base. Returns square matrices of km and minutes.
  function buildMatrix(points, opts) {
    opts = opts || {};
    var f = opts.roadFactor || ROAD_FACTOR;
    var v = opts.speedKmh || SPEED_KMH;
    var n = points.length, km = [], min = [], i, j, d;
    for (i = 0; i < n; i++) { km.push(new Array(n)); min.push(new Array(n)); }
    for (i = 0; i < n; i++) {
      km[i][i] = 0; min[i][i] = 0;
      for (j = i + 1; j < n; j++) {
        d = roadKm(points[i], points[j], f);
        km[i][j] = km[j][i] = d;
        min[i][j] = min[j][i] = d / v * 60;
      }
    }
    return { km: km, min: min };
  }

  /* ---------------- sequencing ---------------- */

  // order holds matrix indices 1..n (0 is the base)
  function tourDistance(order, km, endAtBase) {
    if (!order.length) return 0;
    var d = km[0][order[0]], i;
    for (i = 0; i < order.length - 1; i++) d += km[order[i]][order[i + 1]];
    if (endAtBase) d += km[order[order.length - 1]][0];
    return d;
  }

  function nearestNeighbour(km) {
    var n = km.length - 1, left = [], out = [], cur = 0, i, best;
    for (i = 1; i <= n; i++) left.push(i);
    while (left.length) {
      best = 0;
      for (i = 1; i < left.length; i++) {
        if (km[cur][left[i]] < km[cur][left[best]]) best = i;
      }
      cur = left.splice(best, 1)[0];
      out.push(cur);
    }
    return out;
  }

  function twoOpt(order, km, endAtBase, maxPasses) {
    var best = order.slice(), bestD = tourDistance(best, km, endAtBase);
    var improved = true, guard = 0, limit = maxPasses || 60, i, j, cand, d;
    while (improved && guard++ < limit) {
      improved = false;
      for (i = 0; i < best.length - 1; i++) {
        for (j = i + 1; j < best.length; j++) {
          cand = best.slice(0, i)
            .concat(best.slice(i, j + 1).reverse(), best.slice(j + 1));
          d = tourDistance(cand, km, endAtBase);
          if (d < bestD - 1e-9) { best = cand; bestD = d; improved = true; }
        }
      }
    }
    return best;
  }

  /**
   * Optimise a day's visit order.
   * @param base  {lat,lng}
   * @param stops [{lat,lng}, ...]
   * @returns array of indices into `stops`, in visit order
   */
  function optimise(base, stops, opts) {
    if (stops.length < 2) return stops.map(function (_, i) { return i; });
    var m = buildMatrix([base].concat(stops), opts);
    var order = twoOpt(nearestNeighbour(m.km), m.km, !!(opts && opts.endAtBase));
    return order.map(function (i) { return i - 1; });
  }

  /* ---------------- clock helpers ---------------- */

  function parseTime(s) {                       // "09:30" -> 570
    if (typeof s === 'number') return s;
    var p = String(s || '09:30').split(':');
    return (parseInt(p[0], 10) || 0) * 60 + (parseInt(p[1], 10) || 0);
  }

  function fmtClock(mins) {                     // 570 -> "09:30", wraps past midnight
    var m = Math.round(mins), day = Math.floor(m / 1440), r = ((m % 1440) + 1440) % 1440;
    var s = pad(Math.floor(r / 60)) + ':' + pad(r % 60);
    return day > 0 ? s + ' +' + day + 'd' : s;
  }

  function fmtDuration(mins) {                  // 95 -> "1h 35m"
    var m = Math.max(0, Math.round(mins)), h = Math.floor(m / 60), r = m % 60;
    return h ? h + 'h ' + pad(r) + 'm' : r + 'm';
  }

  function pad(n) { return n < 10 ? '0' + n : String(n); }

  function serviceMinutes(store) {
    if (store.serviceMinutes != null && store.serviceMinutes !== '') {
      return Number(store.serviceMinutes);
    }
    return SERVICE_BY_GRADE[store.grade] != null ? SERVICE_BY_GRADE[store.grade] : 25;
  }

  /* ---------------- the day schedule ---------------- */

  /**
   * Walk an ordered list of stops producing arrival times.
   * Respects service minutes, closed days, lunch windows and the day budget.
   *
   * @param stops  ordered [{id,name,grade,lat,lng,serviceMinutes,closedDays,lunchFrom,lunchTo}]
   * @param base   {lat,lng}
   * @param opts   {startTime, endAtBase, budgetMinutes, weekday(0=Sun|null),
   *                roadFactor, speedKmh}
   * @returns {stops:[...], totals:{...}, overBy}
   */
  function scheduleDay(stops, base, opts) {
    opts = opts || {};
    var f = opts.roadFactor || ROAD_FACTOR;
    var v = opts.speedKmh || SPEED_KMH;
    var weekday = (opts.weekday === 0 || opts.weekday) ? opts.weekday : null;
    var start = parseTime(opts.startTime);
    var clock = start, prev = base;
    var totKm = 0, drive = 0, serve = 0, wait = 0;

    var out = stops.map(function (s, i) {
      var legKm = roadKm(prev, s, f);
      var legMinutes = legKm / v * 60;
      totKm += legKm; drive += legMinutes; clock += legMinutes;

      var arrival = clock, warnings = [], waited = 0;

      if (weekday !== null && (s.closedDays || []).indexOf(weekday) !== -1) {
        warnings.push({ code: 'closed', text: 'Shop closed this weekday' });
      }
      // Arriving inside the lunch window pushes arrival to the end of it.
      if (s.lunchFrom && s.lunchTo) {
        var lf = parseTime(s.lunchFrom), lt = parseTime(s.lunchTo);
        var mod = ((arrival % 1440) + 1440) % 1440;
        if (lt > lf && mod >= lf && mod < lt) {
          waited = lt - mod;
          clock += waited; arrival += waited; wait += waited;
          warnings.push({ code: 'lunch', text: 'Waits ' + fmtDuration(waited) + ' for lunch close' });
        }
      }

      var svc = serviceMinutes(s);
      clock += svc; serve += svc;

      prev = s;
      return {
        store: s, storeId: s.id, seq: i + 1,
        arrivalMinutes: arrival, departureMinutes: clock,
        arrival: fmtClock(arrival), departure: fmtClock(clock),
        legKm: legKm, legMinutes: legMinutes,
        serviceMinutes: svc, waitMinutes: waited,
        warnings: warnings
      };
    });

    var backKm = 0, backMin = 0;
    if (opts.endAtBase && stops.length) {
      backKm = roadKm(prev, base, f);
      backMin = backKm / v * 60;
      totKm += backKm; drive += backMin; clock += backMin;
    }

    var elapsed = clock - start;
    var budget = opts.budgetMinutes != null ? opts.budgetMinutes : 480;

    return {
      stops: out,
      totals: {
        km: totKm, driveMinutes: drive, serviceMinutes: serve, waitMinutes: wait,
        returnKm: backKm, returnMinutes: backMin,
        elapsedMinutes: elapsed,
        startMinutes: start, endMinutes: clock,
        start: fmtClock(start), end: stops.length ? fmtClock(clock) : fmtClock(start)
      },
      budgetMinutes: budget,
      overBy: Math.max(0, elapsed - budget)
    };
  }

  /* ---------------- clustering (multi-day split) ---------------- */

  function meanPoint(points) {
    var la = 0, ln = 0;
    points.forEach(function (p) { la += p.lat; ln += p.lng; });
    return { lat: la / points.length, lng: ln / points.length };
  }

  // Deterministic farthest-point seeding, then Lloyd iterations.
  // Returns an assignment array: cluster index per point.
  function kMeans(points, k, iterations) {
    var n = points.length, i, c;
    if (!n || k < 1) return [];
    if (k === 1) return points.map(function () { return 0; });
    if (n <= k) return points.map(function (_, idx) { return idx; });

    var centre = meanPoint(points), seeds = [], firstIdx = 0, farthest = -1;
    for (i = 0; i < n; i++) {
      var d0 = haversine(points[i], centre);
      if (d0 > farthest) { farthest = d0; firstIdx = i; }
    }
    seeds.push({ lat: points[firstIdx].lat, lng: points[firstIdx].lng });
    while (seeds.length < k) {
      var pickIdx = 0, pickD = -1;
      for (i = 0; i < n; i++) {
        var nearest = Infinity;
        for (c = 0; c < seeds.length; c++) {
          nearest = Math.min(nearest, haversine(points[i], seeds[c]));
        }
        if (nearest > pickD) { pickD = nearest; pickIdx = i; }
      }
      seeds.push({ lat: points[pickIdx].lat, lng: points[pickIdx].lng });
    }

    var assign = new Array(n).fill(0), iters = iterations || 25, it;
    for (it = 0; it < iters; it++) {
      var moved = false;
      for (i = 0; i < n; i++) {
        var best = 0, bestD = Infinity;
        for (c = 0; c < k; c++) {
          var d = haversine(points[i], seeds[c]);
          if (d < bestD) { bestD = d; best = c; }
        }
        if (assign[i] !== best) { assign[i] = best; moved = true; }
      }
      for (c = 0; c < k; c++) {
        var members = points.filter(function (_, idx) { return assign[idx] === c; });
        if (members.length) seeds[c] = meanPoint(members);
      }
      if (!moved && it > 0) break;
    }
    return assign;
  }

  /**
   * Split stops across day bases. Each cluster is matched to the base it sits
   * closest to, greedily and one-to-one, so no day gets two clusters while
   * another gets none.
   * @returns array of arrays of indices into `stops`, one per base
   */
  function splitAcrossDays(stops, bases) {
    var k = bases.length, buckets = bases.map(function () { return []; });
    if (!stops.length || !k) return buckets;

    var assign = kMeans(stops, k);
    var clusters = [], c;
    for (c = 0; c < k; c++) {
      clusters.push(stops
        .map(function (s, i) { return { s: s, i: i }; })
        .filter(function (o) { return assign[o.i] === c; }));
    }

    var pairs = [];
    clusters.forEach(function (members, ci) {
      if (!members.length) return;
      var centre = meanPoint(members.map(function (o) { return o.s; }));
      bases.forEach(function (b, bi) {
        pairs.push({ ci: ci, bi: bi, d: haversine(centre, b) });
      });
    });
    pairs.sort(function (a, b) { return a.d - b.d; });

    var usedC = {}, usedB = {};
    pairs.forEach(function (p) {
      if (usedC[p.ci] || usedB[p.bi]) return;
      usedC[p.ci] = usedB[p.bi] = true;
      buckets[p.bi] = clusters[p.ci].map(function (o) { return o.i; });
    });
    // Any cluster that found no free base joins the nearest base's bucket.
    clusters.forEach(function (members, ci) {
      if (usedC[ci] || !members.length) return;
      var centre = meanPoint(members.map(function (o) { return o.s; }));
      var bi = 0, bd = Infinity;
      bases.forEach(function (b, i) {
        var d = haversine(centre, b);
        if (d < bd) { bd = d; bi = i; }
      });
      buckets[bi] = buckets[bi].concat(members.map(function (o) { return o.i; }));
    });
    return buckets;
  }

  return {
    ROAD_FACTOR: ROAD_FACTOR,
    SPEED_KMH: SPEED_KMH,
    SERVICE_BY_GRADE: SERVICE_BY_GRADE,
    haversine: haversine,
    roadKm: roadKm,
    buildMatrix: buildMatrix,
    tourDistance: tourDistance,
    nearestNeighbour: nearestNeighbour,
    twoOpt: twoOpt,
    optimise: optimise,
    scheduleDay: scheduleDay,
    serviceMinutes: serviceMinutes,
    kMeans: kMeans,
    splitAcrossDays: splitAcrossDays,
    parseTime: parseTime,
    fmtClock: fmtClock,
    fmtDuration: fmtDuration
  };
});
