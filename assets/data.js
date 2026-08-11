/* ============================================================
   data.js — the store master, the trip, persistence, CSV.
   The one rule: address strings are a guess, pins are truth.
   pin_source precedence is strict:  gps > manual > geocoded
   ============================================================ */
(function (root) {
  'use strict';

  var KEY = 'routeplanner.v1';
  var RANK = { geocoded: 1, manual: 2, gps: 3 };

  /* ---------------- seed: a real-looking Tamil Nadu run ---------------- */

  function seedStores() {
    var raw = [
      // Madurai
      ['Sports Corner',        'A', 9.9195, 78.1450, 'Madurai',       'manual',   'Ravi Kumar',     '+91 98421 10021', [0],  null],
      ['Champion Sports',      'B', 9.9385, 78.1180, 'Madurai',       'geocoded', 'S. Mani',        '+91 98421 10022', [],   ['13:00', '14:00']],
      ['Racket Zone',          'C', 9.8965, 78.1290, 'Madurai',       'geocoded', 'Abdul Rahman',   '+91 98421 10023', [5],  null],
      ['Meenakshi Sports',     'A', 9.9280, 78.0980, 'Madurai',       'manual',   'K. Selvam',      '+91 98421 10024', [],   null],
      ['Anna Nagar Sports',    'B', 9.9450, 78.1420, 'Madurai',       'geocoded', 'P. Arumugam',    '+91 98421 10025', [0],  null],
      ['KK Nagar Cycles',      'C', 9.9105, 78.0850, 'Madurai',       'geocoded', 'M. Ganesh',      '+91 98421 10026', [],   null],
      ['Goripalayam Sports',   'B', 9.9420, 78.1300, 'Madurai',       'manual',   'Iqbal Basha',    '+91 98421 10027', [],   ['13:30', '14:30']],
      ['Thirunagar Sports',    'A', 9.8790, 78.0930, 'Madurai',       'geocoded', 'R. Devi',        '+91 98421 10028', [0],  null],
      // Dindigul
      ['Dindigul Cycle Mart',  'B', 10.3620, 77.9750, 'Dindigul',     'geocoded', 'V. Murugan',     '+91 98422 20031', [],   null],
      ['Palani Road Sports',   'A', 10.3745, 77.9660, 'Dindigul',     'geocoded', 'A. Sundar',      '+91 98422 20032', [0],  null],
      ['Begampur Bikes',       'C', 10.3540, 77.9880, 'Dindigul',     'geocoded', 'S. Fareed',      '+91 98422 20033', [],   null],
      // Theni
      ['Theni Sports House',   'A', 10.0140, 77.4790, 'Theni',        'geocoded', 'N. Balaji',      '+91 98423 30041', [],   ['13:00', '14:00']],
      ['Periyakulam Cycles',   'C', 10.1230, 77.5480, 'Periyakulam',  'geocoded', 'T. Raja',        '+91 98423 30042', [2],  null],
      ['Bodi Sports',          'B', 10.0090, 77.3510, 'Bodinayakanur','geocoded', 'M. Prakash',     '+91 98423 30043', [],   null],
      // Virudhunagar belt
      ['VNR Sports',           'B', 9.5880, 77.9570, 'Virudhunagar',  'geocoded', 'K. Chandran',    '+91 98424 40051', [],   null],
      ['Aruppukottai Cycles',  'C', 9.5100, 78.0960, 'Aruppukottai',  'geocoded', 'J. Vinoth',      '+91 98424 40052', [0],  null],
      ['Sivakasi Sports Mart', 'A', 9.4520, 77.7980, 'Sivakasi',      'manual',   'S. Pandiyan',    '+91 98424 40053', [],   null],
      ['Crackers City Cycles', 'B', 9.4410, 77.8090, 'Sivakasi',      'geocoded', 'R. Muthu',       '+91 98424 40054', [],   null],
      // Karur
      ['Karur Sports Zone',    'B', 10.9580, 78.0810, 'Karur',        'geocoded', 'D. Anand',       '+91 98425 50061', [],   null],
      ['Textile Town Bikes',   'C', 10.9650, 78.0730, 'Karur',        'geocoded', 'G. Saravanan',   '+91 98425 50062', [0],  null],
      // Trichy
      ['Trichy Sports Emporium','A',10.7900, 78.7040, 'Tiruchirappalli','manual', 'B. Karthik',     '+91 98426 60071', [],   null],
      ['Srirangam Cycles',     'B', 10.8620, 78.6900, 'Tiruchirappalli','geocoded','V. Ramesh',     '+91 98426 60072', [],   ['13:00', '14:00']],
      ['Thillai Nagar Sports', 'A', 10.8110, 78.6870, 'Tiruchirappalli','geocoded','S. Nithya',     '+91 98426 60073', [0],  null],
      ['Cantonment Bikes',     'C', 10.8000, 78.6850, 'Tiruchirappalli','geocoded','A. Joseph',     '+91 98426 60074', [],   null]
    ];

    return raw.map(function (r, i) {
      return {
        id: 's' + (101 + i),
        name: r[0], grade: r[1], lat: r[2], lng: r[3], city: r[4],
        pinSource: r[5],
        pinConfidence: r[5] === 'geocoded' ? Math.round((0.35 + (i % 5) * 0.12) * 100) / 100 : null,
        ownerName: r[6], phone: r[7],
        closedDays: r[8] || [],
        lunchFrom: r[9] ? r[9][0] : '', lunchTo: r[9] ? r[9][1] : '',
        serviceMinutes: null,
        addressRaw: r[0] + ', ' + r[4] + ', Tamil Nadu',
        status: 'active',
        notes: '',
        lastOrderValue: null,
        outstanding: null
      };
    });
  }

  function seedTrip(stores) {
    function idsIn(cities) {
      return stores.filter(function (s) { return cities.indexOf(s.city) !== -1; })
        .map(function (s) { return s.id; });
    }
    var t0 = new Date();
    function dayISO(offset) {
      var d = new Date(t0.getFullYear(), t0.getMonth(), t0.getDate() + offset);
      return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
    }
    return {
      id: 't1',
      title: 'South TN sweep — week 33',
      rep: 'Field rep',
      days: [
        day('d1', dayISO(1), 'Hotel Germanus, Madurai', 9.9252, 78.1198, idsIn(['Madurai'])),
        day('d2', dayISO(2), 'Hotel Venkateshwar, Dindigul', 10.3650, 77.9800, idsIn(['Dindigul', 'Theni', 'Periyakulam', 'Bodinayakanur'])),
        day('d3', dayISO(3), 'Hotel Sangam, Trichy', 10.8050, 78.6856, idsIn(['Tiruchirappalli', 'Karur']))
      ]
    };
  }

  function day(id, date, baseLabel, lat, lng, stops) {
    return {
      id: id, date: date, baseLabel: baseLabel,
      baseLat: lat, baseLng: lng,
      startTime: '09:30', budgetHours: 8,
      endAtBase: true, autoSequence: true,
      stops: stops || []
    };
  }

  function pad2(n) { return n < 10 ? '0' + n : String(n); }

  /* ---------------- state ---------------- */

  var state = {
    stores: [], trip: null, history: [], visits: {},
    ui: { tab: 'plan', dayIndex: 0, selectedStoreId: null, mapMode: null }
  };

  function fresh() {
    var stores = seedStores();
    return {
      stores: stores,
      trip: seedTrip(stores),
      history: [],
      visits: {}
    };
  }

  function load() {
    var saved = null;
    try { saved = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { saved = null; }
    var base = (saved && saved.stores && saved.trip) ? saved : fresh();
    state.stores = base.stores;
    state.trip = base.trip;
    state.history = base.history || [];
    state.visits = base.visits || {};
    normalise();
    return state;
  }

  function normalise() {
    state.stores.forEach(function (s) {
      s.closedDays = s.closedDays || [];
      if (!RANK[s.pinSource]) s.pinSource = 'geocoded';
      s.lat = Number(s.lat); s.lng = Number(s.lng);
    });
    var known = {};
    state.stores.forEach(function (s) { known[s.id] = true; });
    state.trip.days.forEach(function (d) {
      d.stops = (d.stops || []).filter(function (id) { return known[id]; });
    });
  }

  var saveTimer = null, lastSaved = null, dirty = false;
  function writeNow() {
    dirty = false;
    clearTimeout(saveTimer);
    try {
      localStorage.setItem(KEY, JSON.stringify({
        stores: state.stores, trip: state.trip,
        history: state.history, visits: state.visits
      }));
      lastSaved = new Date();
      if (root.onDataSaved) root.onDataSaved(lastSaved);
    } catch (e) {
      if (root.onDataSaveError) root.onDataSaveError(e);
    }
  }
  function save(now) {
    dirty = true;
    clearTimeout(saveTimer);
    if (now) writeNow(); else saveTimer = setTimeout(writeNow, 300);
  }
  // A debounced write is lost if the tab goes away first — flush on the way out.
  function flush() { if (dirty) writeNow(); }
  if (root.addEventListener) {
    root.addEventListener('pagehide', flush);
    root.addEventListener('beforeunload', flush);
    if (root.document) {
      root.document.addEventListener('visibilitychange', function () {
        if (root.document.visibilityState === 'hidden') flush();
      });
    }
  }

  function resetAll() {
    var f = fresh();
    state.stores = f.stores; state.trip = f.trip;
    state.history = []; state.visits = {};
    save(true);
  }

  /* ---------------- store master ---------------- */

  function storeById(id) {
    for (var i = 0; i < state.stores.length; i++) {
      if (state.stores[i].id === id) return state.stores[i];
    }
    return null;
  }

  var seq = Date.now() % 100000;
  function newId(prefix) { return (prefix || 's') + (++seq).toString(36); }

  function addStore(fields) {
    var s = {
      id: newId('s'),
      name: fields.name || 'New stop',
      grade: /^[ABC]$/.test(fields.grade || '') ? fields.grade : 'B',
      lat: Number(fields.lat), lng: Number(fields.lng),
      city: fields.city || '', ownerName: fields.ownerName || '',
      phone: fields.phone || '', addressRaw: fields.addressRaw || '',
      pinSource: fields.pinSource || 'manual',
      pinConfidence: fields.pinConfidence != null ? fields.pinConfidence : null,
      closedDays: fields.closedDays || [],
      lunchFrom: fields.lunchFrom || '', lunchTo: fields.lunchTo || '',
      serviceMinutes: fields.serviceMinutes != null ? fields.serviceMinutes : null,
      status: fields.status || 'prospect',
      notes: fields.notes || '',
      lastOrderValue: null, outstanding: null
    };
    state.stores.push(s);
    if (isFinite(s.lat) && isFinite(s.lng)) {
      logLocation(s, s.lat, s.lng, s.pinSource, 'created');
    }
    save();
    return s;
  }

  function deleteStore(id) {
    state.stores = state.stores.filter(function (s) { return s.id !== id; });
    state.trip.days.forEach(function (d) {
      d.stops = d.stops.filter(function (sid) { return sid !== id; });
    });
    save();
  }

  /**
   * The precedence gate. Every write to a store's coordinates goes through here.
   * A lower-ranked source may never overwrite a higher-ranked one.
   * @returns {applied:bool, reason:string, previous:{lat,lng,pinSource}}
   */
  function setLocation(store, lat, lng, source, note) {
    var prev = { lat: store.lat, lng: store.lng, pinSource: store.pinSource };
    if (!RANK[source]) return { applied: false, reason: 'unknown source', previous: prev };
    if (RANK[source] < RANK[store.pinSource]) {
      return {
        applied: false,
        reason: 'protected: pin is ' + store.pinSource + ', will not be downgraded to ' + source,
        previous: prev
      };
    }
    store.lat = Number(lat); store.lng = Number(lng);
    store.pinSource = source;
    if (source !== 'geocoded') store.pinConfidence = null;
    logLocation(store, store.lat, store.lng, source, note || '');
    save();
    return { applied: true, reason: '', previous: prev };
  }

  function logLocation(store, lat, lng, source, note) {
    state.history.push({
      id: newId('h'), storeId: store.id, storeName: store.name,
      lat: Number(lat), lng: Number(lng), source: source,
      changedBy: (state.trip && state.trip.rep) || 'admin',
      changedAt: new Date().toISOString(), note: note || ''
    });
    if (state.history.length > 2000) state.history = state.history.slice(-2000);
  }

  function historyFor(id) {
    return state.history.filter(function (h) { return h.storeId === id; }).reverse();
  }

  /* ---------------- trip ---------------- */

  function currentDay() { return state.trip.days[state.ui.dayIndex] || state.trip.days[0]; }

  function addDay() {
    var last = state.trip.days[state.trip.days.length - 1];
    var d = day(newId('d'), nextDate(last && last.date),
      last ? last.baseLabel : 'Base', last ? last.baseLat : 9.9252,
      last ? last.baseLng : 78.1198, []);
    if (last) { d.startTime = last.startTime; d.budgetHours = last.budgetHours; }
    state.trip.days.push(d);
    save();
    return d;
  }

  function nextDate(iso) {
    var d = iso ? new Date(iso + 'T00:00:00') : new Date();
    d.setDate(d.getDate() + 1);
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }

  function removeDay(index) {
    if (state.trip.days.length <= 1) return false;
    state.trip.days.splice(index, 1);
    save();
    return true;
  }

  function dayOfStore(id) {
    for (var i = 0; i < state.trip.days.length; i++) {
      if (state.trip.days[i].stops.indexOf(id) !== -1) return i;
    }
    return -1;
  }

  function assignStore(id, dayIndex) {
    state.trip.days.forEach(function (d) {
      d.stops = d.stops.filter(function (sid) { return sid !== id; });
    });
    if (dayIndex >= 0 && state.trip.days[dayIndex]) {
      state.trip.days[dayIndex].stops.push(id);
    }
    save();
  }

  function weekdayOf(day) {
    if (!day.date) return null;
    var d = new Date(day.date + 'T00:00:00');
    return isNaN(d.getTime()) ? null : d.getDay();
  }

  /* ---------------- visits (field log) ---------------- */

  function visitKey(dayId, storeId) { return dayId + '::' + storeId; }

  function getVisit(dayId, storeId) {
    return state.visits[visitKey(dayId, storeId)] || null;
  }

  function saveVisit(dayId, storeId, patch) {
    var k = visitKey(dayId, storeId);
    var v = state.visits[k] || { id: newId('v'), dayId: dayId, storeId: storeId, createdAt: new Date().toISOString() };
    Object.keys(patch).forEach(function (key) { v[key] = patch[key]; });
    v.updatedAt = new Date().toISOString();
    state.visits[k] = v;
    save();
    return v;
  }

  /* ---------------- CSV ---------------- */

  function parseCSV(text) {
    var rows = [], row = [], cell = '', i = 0, inQ = false, ch;
    text = String(text).replace(/\r\n?/g, '\n');
    // sniff the delimiter on the first line
    var head = text.split('\n')[0] || '';
    var delim = (head.split('\t').length > head.split(',').length) ? '\t' : ',';
    for (; i < text.length; i++) {
      ch = text[i];
      if (inQ) {
        if (ch === '"') {
          if (text[i + 1] === '"') { cell += '"'; i++; } else inQ = false;
        } else cell += ch;
      } else if (ch === '"') inQ = true;
      else if (ch === delim) { row.push(cell); cell = ''; }
      else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
      else cell += ch;
    }
    if (cell.length || row.length) { row.push(cell); rows.push(row); }
    return rows.filter(function (r) {
      return r.length && r.join('').trim() !== '';
    }).map(function (r) {
      return r.map(function (c) { return c.trim(); });
    });
  }

  function toCSV(rows) {
    return rows.map(function (r) {
      return r.map(function (c) {
        c = c == null ? '' : String(c);
        return /[",\n]/.test(c) ? '"' + c.replace(/"/g, '""') + '"' : c;
      }).join(',');
    }).join('\n');
  }

  // Best-effort header guess. The UI still lets the user override every column.
  function guessColumns(headers) {
    var map = {}, patterns = {
      name: /^(name|store|shop|outlet|party|dealer|customer)/i,
      grade: /^(grade|class|tier|category)/i,
      lat: /^(lat|latitude|y)$/i,
      lng: /^(lng|lon|long|longitude|x)$/i,
      phone: /(phone|mobile|contact|cell|whats)/i,
      ownerName: /(owner|proprietor|person|contact name)/i,
      city: /^(city|town|place|location)/i,
      addressRaw: /(address|addr|street)/i,
      status: /^(status|state)$/i
    };
    Object.keys(patterns).forEach(function (field) {
      headers.forEach(function (h, i) {
        if (map[field] == null && patterns[field].test(h)) map[field] = i;
      });
    });
    return map;
  }

  // Dedupe: phone first, then name + city. Never merges silently.
  function findDuplicate(fields) {
    var phone = digits(fields.phone);
    var byPhone = phone.length >= 8 ? state.stores.filter(function (s) {
      return digits(s.phone).slice(-10) === phone.slice(-10);
    })[0] : null;
    if (byPhone) return { store: byPhone, on: 'phone' };
    var n = norm(fields.name), c = norm(fields.city);
    var byName = state.stores.filter(function (s) {
      return norm(s.name) === n && (!c || !norm(s.city) || norm(s.city) === c);
    })[0];
    return byName ? { store: byName, on: 'name + city' } : null;
  }

  function digits(v) { return String(v || '').replace(/\D/g, ''); }
  function norm(v) { return String(v || '').toLowerCase().replace(/[^a-z0-9]/g, ''); }

  root.Data = {
    state: state, load: load, save: save, flush: flush, resetAll: resetAll,
    RANK: RANK,
    storeById: storeById, addStore: addStore, deleteStore: deleteStore,
    setLocation: setLocation, historyFor: historyFor, logLocation: logLocation,
    currentDay: currentDay, addDay: addDay, removeDay: removeDay,
    dayOfStore: dayOfStore, assignStore: assignStore, weekdayOf: weekdayOf,
    getVisit: getVisit, saveVisit: saveVisit, visitKey: visitKey,
    parseCSV: parseCSV, toCSV: toCSV, guessColumns: guessColumns,
    findDuplicate: findDuplicate,
    newId: newId,
    lastSaved: function () { return lastSaved; },
    exportAll: function () {
      return JSON.stringify({
        stores: state.stores, trip: state.trip,
        history: state.history, visits: state.visits
      }, null, 2);
    },
    importAll: function (json) {
      var o = JSON.parse(json);
      if (!o.stores || !o.trip) throw new Error('Not a route planner backup');
      state.stores = o.stores; state.trip = o.trip;
      state.history = o.history || []; state.visits = o.visits || {};
      normalise(); save(true);
    }
  };
})(typeof window !== 'undefined' ? window : this);
