/* ============================================================
   app.js — views, map, wiring.
   Plan (desktop) · Stores (the master) · Field (the rep's day)
   ============================================================ */
(function () {
  'use strict';

  var D = window.Data, R = window.Routing, G = window.Geocode;
  D.load();
  var ui = D.state.ui;

  /* ---------------- tiny helpers ---------------- */

  function $(id) { return document.getElementById(id); }
  function esc(t) {
    return String(t == null ? '' : t).replace(/[<>&"]/g, function (c) {
      return { '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c];
    });
  }
  function hasPin(s) { return s && isFinite(s.lat) && isFinite(s.lng) && (s.lat !== 0 || s.lng !== 0); }
  function co(s) { return hasPin(s) ? s.lat.toFixed(5) + ', ' + s.lng.toFixed(5) : 'no pin'; }
  var DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function fmtDate(iso) {
    if (!iso) return '';
    var d = new Date(iso + 'T00:00:00');
    if (isNaN(d.getTime())) return iso;
    return DOW[d.getDay()] + ' ' + d.getDate() + ' ' + MON[d.getMonth()];
  }
  function nowMinutes() { var d = new Date(); return d.getHours() * 60 + d.getMinutes(); }

  var toastTimer;
  function toast(msg, kind, action) {
    var el = $('toast');
    el.className = 'toast on' + (kind ? ' ' + kind : '');
    el.innerHTML = esc(msg);
    if (action) {
      var b = document.createElement('button');
      b.textContent = action.label;
      b.onclick = function () { el.className = 'toast'; action.fn(); };
      el.appendChild(b);
    }
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.className = 'toast'; }, action ? 6000 : 2200);
  }

  /* modal({title, body, actions:[{label, cls, close, fn(root)}], onOpen}) */
  function modal(opts) {
    var back = document.createElement('div');
    back.className = 'modal-back';
    back.innerHTML =
      '<div class="modal" role="dialog" aria-modal="true">' +
      '<h2>' + esc(opts.title) + '</h2>' +
      '<div class="mbody"></div><div class="mfoot"></div></div>';
    var body = back.querySelector('.mbody'), foot = back.querySelector('.mfoot');
    body.innerHTML = opts.body || '';
    function close() { back.remove(); document.removeEventListener('keydown', onKey); }
    function onKey(e) { if (e.key === 'Escape') close(); }
    (opts.actions || [{ label: 'Close', close: true }]).forEach(function (a) {
      var b = document.createElement('button');
      b.className = 'btn ' + (a.cls || '');
      b.textContent = a.label;
      b.onclick = function () {
        var keep = a.fn ? a.fn(back, close) : undefined;
        if (a.close !== false && keep !== false) close();
      };
      foot.appendChild(b);
    });
    back.addEventListener('mousedown', function (e) { if (e.target === back) close(); });
    document.addEventListener('keydown', onKey);
    $('modal-root').appendChild(back);
    if (opts.onOpen) opts.onOpen(back, close);
    var first = back.querySelector('input,select,textarea,button');
    if (first) first.focus();
    return { root: back, close: close };
  }

  function download(filename, text, mime) {
    var blob = new Blob([text], { type: mime || 'text/plain;charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }

  function copyText(t) {
    if (navigator.clipboard && window.isSecureContext) {
      return navigator.clipboard.writeText(t).catch(fallback);
    }
    fallback();
    function fallback() {
      var ta = document.createElement('textarea');
      ta.value = t; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); } catch (e) { }
      ta.remove();
    }
  }

  /* ---------------- schedule ---------------- */

  function dayStores(day) {
    return day.stops.map(D.storeById).filter(function (s) { return s && hasPin(s); });
  }

  function scheduleFor(day, override) {
    var opts = {
      startTime: day.startTime, endAtBase: day.endAtBase,
      budgetMinutes: (Number(day.budgetHours) || 8) * 60,
      weekday: D.weekdayOf(day)
    };
    if (override) Object.keys(override).forEach(function (k) { opts[k] = override[k]; });
    return R.scheduleDay(dayStores(day), { lat: day.baseLat, lng: day.baseLng }, opts);
  }

  function optimiseDay(day) {
    var stops = dayStores(day);
    if (stops.length < 2) return false;
    var before = day.stops.join(',');
    var order = R.optimise({ lat: day.baseLat, lng: day.baseLng }, stops, { endAtBase: day.endAtBase });
    var pinned = order.map(function (i) { return stops[i].id; });
    // keep any pin-less stops parked at the end so they are never silently dropped
    var rest = day.stops.filter(function (id) { return pinned.indexOf(id) === -1; });
    day.stops = pinned.concat(rest);
    D.save();
    return day.stops.join(',') !== before;
  }

  function autoIfOn(day) {
    if (day.autoSequence && optimiseDay(day)) bump();
  }

  function bump() {
    requestAnimationFrame(function () {
      document.querySelectorAll('#rows .row').forEach(function (r) {
        r.classList.remove('bump'); void r.offsetWidth; r.classList.add('bump');
      });
    });
  }

  /* ---------------- map ---------------- */

  if (typeof L === 'undefined') {
    document.getElementById('map').innerHTML =
      '<div class="empty">Map library missing — check <b>vendor/leaflet/</b> is next to index.html.<br>' +
      'The manifest, timings and exports below still work without it.</div>';
    window.L = null;
  }

  var C0 = D.DEFAULT_CENTER;
  var map = L ? L.map('map', { zoomControl: true }).setView([C0.lat, C0.lng], C0.zoom) : stubMap();
  if (L) {
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19, attribution: '&copy; OpenStreetMap'
    }).addTo(map);
  }

  // Without Leaflet the map is inert but nothing else should crash.
  function stubMap() {
    var noop = function () { return stub; };
    var stub = {
      on: noop, setView: noop, panTo: noop, fitBounds: noop, invalidateSize: noop,
      removeLayer: noop, addTo: noop, setLatLngs: noop, setLatLng: noop,
      setIcon: noop, openPopup: noop, bindPopup: noop, getLatLng: function () { return { lat: 0, lng: 0 }; }
    };
    window.L = {
      map: noop, tileLayer: function () { return stub; }, polyline: function () { return stub; },
      marker: function () { return stub; }, divIcon: noop,
      latLngBounds: function () { return { pad: noop }; }
    };
    return stub;
  }

  var routeLine = L.polyline([], { color: '#ffb703', weight: 3, opacity: .85 }).addTo(map);
  var markers = {};      // storeId -> marker
  var baseMarker = L.marker([0, 0], {
    draggable: true, zIndexOffset: 800,
    icon: L.divIcon({ className: '', html: '<div class="pin-base"></div>', iconSize: [22, 22], iconAnchor: [11, 11] })
  }).addTo(map);

  baseMarker.on('drag', function (e) {
    var d = D.currentDay(), p = e.target.getLatLng();
    d.baseLat = p.lat; d.baseLng = p.lng;
    drawRoute();
  });
  baseMarker.on('dragend', function () {
    var d = D.currentDay();
    D.save(); autoIfOn(d); renderPlan();
  });

  map.on('click', function (e) {
    if (ui.mapMode === 'base') {
      var d = D.currentDay();
      d.baseLat = e.latlng.lat; d.baseLng = e.latlng.lng;
      ui.mapMode = null; D.save(); autoIfOn(d); renderPlan();
      toast('Base moved');
      return;
    }
    newStoreDialog(e.latlng.lat, e.latlng.lng);
  });

  function markerIcon(store) {
    var day = D.currentDay();
    var pos = day.stops.indexOf(store.id);
    var sel = ui.selectedStoreId === store.id ? ' sel' : '';
    if (pos !== -1) {
      var seqOrder = dayStores(day).map(function (s) { return s.id; });
      var n = seqOrder.indexOf(store.id) + 1;
      return L.divIcon({
        className: '', html: '<div class="pin' + sel + '">' + (n || '·') + '</div>',
        iconSize: [29, 29], iconAnchor: [14, 14]
      });
    }
    var other = D.dayOfStore(store.id);
    if (other !== -1) {
      return L.divIcon({
        className: '', html: '<div class="pin other' + sel + '">' + (other + 1) + '</div>',
        iconSize: [23, 23], iconAnchor: [11, 11]
      });
    }
    return L.divIcon({
      className: '', html: '<div class="dotpin ' + store.pinSource + sel + '"></div>',
      iconSize: [13, 13], iconAnchor: [6, 6]
    });
  }

  function buildMarkers() {
    Object.keys(markers).forEach(function (id) { map.removeLayer(markers[id]); });
    markers = {};
    D.state.stores.forEach(function (s) {
      if (!hasPin(s)) return;
      var m = L.marker([s.lat, s.lng], { draggable: true, icon: markerIcon(s) }).addTo(map);
      m.on('drag', function (e) {
        // live preview only — nothing is committed until the drop
        if (D.currentDay().stops.indexOf(s.id) !== -1) {
          var p = e.target.getLatLng();
          drawRoute(s.id, p);
        }
      });
      m.on('dragend', function (e) { commitDrag(s, e.target); });
      m.on('click', function () {
        ui.selectedStoreId = s.id;
        if (D.dayOfStore(s.id) === -1) {
          D.assignStore(s.id, ui.dayIndex);
          autoIfOn(D.currentDay());
          toast('Added to day ' + (ui.dayIndex + 1));
        }
        renderPlan();
      });
      m.bindPopup(function () {
        return '<b>' + esc(s.name) + '</b><br>' +
          esc(s.city || '') + (s.city ? ' · ' : '') + 'grade ' + esc(s.grade) + '<br>' +
          co(s) + '<br><span style="color:#8fa3b5">pin: ' + esc(s.pinSource) + '</span>';
      });
      markers[s.id] = m;
    });
  }

  function commitDrag(store, marker) {
    var p = marker.getLatLng();
    var res = D.setLocation(store, p.lat, p.lng, 'manual', 'dragged on plan map');
    if (!res.applied) {
      marker.setLatLng([res.previous.lat, res.previous.lng]);
      toast('Pin is GPS-confirmed — a manual drag cannot overwrite it', 'bad');
      renderPlan();
      return;
    }
    ui.selectedStoreId = store.id;
    autoIfOn(D.currentDay());
    renderPlan();
    toast(store.name + ' pin corrected', 'warn', {
      label: 'Undo', fn: function () {
        store.lat = res.previous.lat; store.lng = res.previous.lng;
        store.pinSource = res.previous.pinSource;
        D.logLocation(store, store.lat, store.lng, store.pinSource, 'undo of manual drag');
        D.save(true);
        autoIfOn(D.currentDay());
        renderPlan();
      }
    });
  }

  function drawRoute(previewId, previewLatLng) {
    var day = D.currentDay();
    var pts = [[day.baseLat, day.baseLng]];
    dayStores(day).forEach(function (s) {
      if (previewId === s.id) pts.push([previewLatLng.lat, previewLatLng.lng]);
      else pts.push([s.lat, s.lng]);
    });
    if (day.endAtBase && day.stops.length) pts.push([day.baseLat, day.baseLng]);
    routeLine.setLatLngs(pts);
  }

  function fitDay() {
    var day = D.currentDay();
    var pts = dayStores(day).map(function (s) { return [s.lat, s.lng]; });
    pts.push([day.baseLat, day.baseLng]);
    if (pts.length > 1) map.fitBounds(L.latLngBounds(pts).pad(.22));
    // An empty day whose base was never moved has nothing to frame — stay wide.
    else if (day.baseLat === C0.lat && day.baseLng === C0.lng) map.setView(pts[0], C0.zoom);
    else map.setView(pts[0], 12);
  }

  /* ---------------- PLAN view ---------------- */

  function renderDayTabs() {
    var wrap = $('daytabs');
    wrap.innerHTML = '';
    D.state.trip.days.forEach(function (d, i) {
      var b = document.createElement('button');
      b.className = i === ui.dayIndex ? 'on' : '';
      b.innerHTML = 'Day ' + (i + 1) + '<span class="n">' +
        esc(fmtDate(d.date) || '—') + ' · ' + d.stops.length + '</span>';
      b.onclick = function () { ui.dayIndex = i; ui.selectedStoreId = null; renderPlan(); fitDay(); };
      wrap.appendChild(b);
    });
    var add = document.createElement('button');
    add.className = 'add'; add.textContent = '+'; add.title = 'Add a day';
    add.onclick = function () {
      D.addDay(); ui.dayIndex = D.state.trip.days.length - 1; renderPlan();
    };
    wrap.appendChild(add);
  }

  function renderPlan() {
    var day = D.currentDay();
    renderDayTabs();
    baseMarker.setLatLng([day.baseLat, day.baseLng]);

    $('baseLabel').value = day.baseLabel || '';
    $('dayDate').value = day.date || '';
    $('dayStart').value = day.startTime || '09:30';
    $('dayBudget').value = day.budgetHours || 8;
    $('autoSeq').checked = !!day.autoSequence;
    $('endAtBase').checked = !!day.endAtBase;
    $('delDay').disabled = D.state.trip.days.length <= 1;
    $('setBase').classList.toggle('on', ui.mapMode === 'base');
    $('maphint').classList.toggle('mode', ui.mapMode === 'base');
    $('maphint').innerHTML = ui.mapMode === 'base'
      ? '<b>Click the map</b> to place the base for day ' + (ui.dayIndex + 1) + '.'
      : '<b>Drag any pin</b> to correct the store master — the sequence and timings recalculate on drop.<br>' +
      '<b>Click a grey pin</b> to add that store to the open day.<br>' +
      '<b>Click empty map</b> to create a new store there.';

    $('baseCo').textContent = (isFinite(day.baseLat) ? day.baseLat.toFixed(5) + ', ' + day.baseLng.toFixed(5) : '—');
    $('baseMeta').textContent = (day.date ? fmtDate(day.date) + ' · ' : '') + 'depart ' + (day.startTime || '09:30');

    var sched = scheduleFor(day);
    var rows = $('rows');
    rows.innerHTML = '';

    var unpinned = day.stops.filter(function (id) { return !hasPin(D.storeById(id)); });

    if (!sched.stops.length && !unpinned.length) {
      rows.innerHTML = '<div class="empty">No stops in this day yet.<br>' +
        'Hit <b>Add stops</b>, click a grey pin on the map, or use <b>Balance days</b> to spread the trip out.</div>';
    }

    sched.stops.forEach(function (st) {
      var s = st.store, pos = day.stops.indexOf(s.id);
      var row = document.createElement('div');
      row.className = 'row' + (ui.selectedStoreId === s.id ? ' sel' : '');
      var warnHtml = st.warnings.map(function (w) {
        return '<span class="warn ' + w.code + '">· ' + esc(w.text) + '</span>';
      }).join(' ');
      row.innerHTML =
        '<div class="seq">' + String(st.seq).padStart(2, '0') + '</div>' +
        '<div>' +
        '<div class="nm"><span class="grade g' + s.grade + '">' + s.grade + '</span>' + esc(s.name) + '</div>' +
        '<div class="meta">' +
        '<span class="chip c-' + s.pinSource + '">' + s.pinSource + '</span>' +
        co(s) + ' · ' + st.serviceMinutes + 'm stop ' + warnHtml +
        '</div>' +
        '<div class="rowacts">' +
        '<button class="mini" data-act="up" title="Move up" ' + (pos === 0 ? 'disabled' : '') + '>▲</button>' +
        '<button class="mini" data-act="down" title="Move down" ' + (pos === day.stops.length - 1 ? 'disabled' : '') + '>▼</button>' +
        '<button class="mini" data-act="edit">edit</button>' +
        '<button class="mini" data-act="move" title="Move to another day">move</button>' +
        '<button class="mini" data-act="nav" title="Open this leg in Google Maps">nav</button>' +
        '<button class="mini" data-act="drop" title="Remove from this day">✕</button>' +
        '</div>' +
        '</div>' +
        '<div class="right"><div class="eta">' + st.arrival + '</div>' +
        '<div class="leg">' + st.legKm.toFixed(1) + ' km · ' + R.fmtDuration(st.legMinutes) + '</div></div>';

      row.querySelectorAll('.mini').forEach(function (b) {
        b.onclick = function (ev) { ev.stopPropagation(); rowAction(b.dataset.act, s, day); };
      });
      row.onclick = function () {
        ui.selectedStoreId = s.id;
        map.panTo([s.lat, s.lng]);
        if (markers[s.id]) markers[s.id].openPopup();
        renderPlan();
      };
      rows.appendChild(row);
    });

    unpinned.forEach(function (id) {
      var s = D.storeById(id);
      var row = document.createElement('div');
      row.className = 'row';
      row.innerHTML = '<div class="seq" style="color:var(--alert)">!</div><div>' +
        '<div class="nm"><span class="grade g' + s.grade + '">' + s.grade + '</span>' + esc(s.name) + '</div>' +
        '<div class="meta warn">No pin yet — not scheduled. Set coordinates in Stores, or drop it here.</div>' +
        '<div class="rowacts"><button class="mini" data-act="edit">edit</button>' +
        '<button class="mini" data-act="drop">✕ drop</button></div></div><div class="right"></div>';
      row.querySelectorAll('.mini').forEach(function (b) {
        b.onclick = function (ev) { ev.stopPropagation(); rowAction(b.dataset.act, s, day); };
      });
      rows.appendChild(row);
    });

    var t = sched.totals;
    $('sKm').innerHTML = t.km.toFixed(1) + '<u>km</u>';
    $('sDrive').textContent = R.fmtDuration(t.driveMinutes);
    $('sServe').textContent = R.fmtDuration(t.serviceMinutes);
    $('sEnd').textContent = sched.stops.length ? t.end : '—';

    var budget = sched.budgetMinutes;
    var pct = Math.min(t.elapsedMinutes / budget * 100, 100);
    var over = sched.overBy > 0;
    $('bar').classList.toggle('over', over);
    $('bar').querySelector('i').style.width = pct + '%';
    var cap = $('barcap');
    cap.classList.toggle('over', over);
    var closed = sched.stops.filter(function (s) {
      return s.warnings.some(function (w) { return w.code === 'closed'; });
    }).length;
    cap.innerHTML = (over
      ? 'Over by ' + R.fmtDuration(sched.overBy) + ' — drop a C-grade stop or push it to the next day.'
      : R.fmtDuration(budget - t.elapsedMinutes) + ' spare in the day.') +
      (closed ? '<br><span class="warn">' + closed + ' stop' + (closed > 1 ? 's are' : ' is') +
        ' shut on ' + DOW[D.weekdayOf(day)] + 'day — move ' + (closed > 1 ? 'them' : 'it') + '.</span>' : '');

    Object.keys(markers).forEach(function (id) {
      var s = D.storeById(id);
      if (s) markers[id].setIcon(markerIcon(s));
    });
    drawRoute();
    renderSaveState();
  }

  function rowAction(act, s, day) {
    var pos = day.stops.indexOf(s.id);
    if (act === 'up' && pos > 0) {
      day.stops.splice(pos - 1, 0, day.stops.splice(pos, 1)[0]);
      day.autoSequence = false; D.save(); renderPlan();
    } else if (act === 'down' && pos < day.stops.length - 1) {
      day.stops.splice(pos + 1, 0, day.stops.splice(pos, 1)[0]);
      day.autoSequence = false; D.save(); renderPlan();
    } else if (act === 'edit') {
      storeDialog(s);
    } else if (act === 'move') {
      moveDayDialog(s);
    } else if (act === 'nav') {
      window.open('https://www.google.com/maps/dir/?api=1&destination=' +
        s.lat + ',' + s.lng + '&travelmode=driving', '_blank');
    } else if (act === 'drop') {
      D.assignStore(s.id, -1);
      autoIfOn(day);
      renderPlan();
      toast('Dropped from day — store kept in master');
    }
  }

  function moveDayDialog(s) {
    var opts = D.state.trip.days.map(function (d, i) {
      return '<option value="' + i + '">Day ' + (i + 1) + ' — ' + esc(fmtDate(d.date)) + ' · ' + esc(d.baseLabel || '') + '</option>';
    }).join('') + '<option value="-1">Unassigned (keep in master)</option>';
    modal({
      title: 'Move ' + s.name,
      body: '<div class="fld"><span class="lbl">Day</span><select class="inp box" id="mvDay">' + opts + '</select></div>',
      actions: [
        { label: 'Cancel', cls: '' },
        {
          label: 'Move', cls: 'go', fn: function (root) {
            var v = parseInt(root.querySelector('#mvDay').value, 10);
            D.assignStore(s.id, v);
            D.state.trip.days.forEach(function (d) { if (d.autoSequence) optimiseDay(d); });
            renderPlan();
            toast(v === -1 ? 'Unassigned' : 'Moved to day ' + (v + 1));
          }
        }
      ],
      onOpen: function (root) {
        var cur = D.dayOfStore(s.id);
        root.querySelector('#mvDay').value = String(cur);
      }
    });
  }

  /* ---------------- add-stops picker ---------------- */

  function pickerDialog() {
    var day = D.currentDay();
    modal({
      title: 'Add stops to day ' + (ui.dayIndex + 1),
      body:
        '<input class="inp box" id="pkSearch" placeholder="Filter by name, city, grade…" style="margin-bottom:10px">' +
        '<div class="picklist" id="pkList"></div>' +
        '<div class="mono-sm" style="margin-top:8px">Ticking a store already in another day moves it here.</div>',
      actions: [{ label: 'Done', cls: 'go' }],
      onOpen: function (root, close) {
        var list = root.querySelector('#pkList');
        function paint() {
          var q = root.querySelector('#pkSearch').value.toLowerCase().trim();
          var items = D.state.stores.filter(function (s) {
            if (!q) return true;
            return (s.name + ' ' + s.city + ' ' + s.grade + ' ' + (s.ownerName || '')).toLowerCase().indexOf(q) !== -1;
          });
          list.innerHTML = '';
          items.forEach(function (s) {
            var inDay = day.stops.indexOf(s.id) !== -1;
            var other = D.dayOfStore(s.id);
            var el = document.createElement('label');
            el.className = 'pick';
            el.innerHTML = '<input type="checkbox"' + (inDay ? ' checked' : '') + '>' +
              '<span class="pn"><span class="grade g' + s.grade + '">' + s.grade + '</span>' + esc(s.name) +
              '<span class="pd"><span class="chip c-' + s.pinSource + '">' + s.pinSource + '</span>' +
              esc(s.city || '') + ' · ' + co(s) +
              (other !== -1 && !inDay ? ' · <span class="warn">in day ' + (other + 1) + '</span>' : '') +
              '</span></span>';
            el.querySelector('input').onchange = function (e) {
              if (!hasPin(s) && e.target.checked) {
                e.target.checked = false;
                toast('That store has no pin yet — set coordinates first', 'bad');
                return;
              }
              D.assignStore(s.id, e.target.checked ? ui.dayIndex : -1);
              autoIfOn(day);
              renderPlan();
              paint();
            };
            list.appendChild(el);
          });
        }
        root.querySelector('#pkSearch').oninput = paint;
        paint();
      }
    });
  }

  /* ---------------- new / edit store ---------------- */

  function newStoreDialog(lat, lng) {
    storeDialog({
      id: null, name: '', grade: 'B', lat: lat, lng: lng, city: '', ownerName: '',
      phone: '', addressRaw: '', pinSource: 'manual', closedDays: [],
      lunchFrom: '', lunchTo: '', serviceMinutes: null, status: 'prospect', notes: ''
    }, true);
  }

  function storeDialog(s, isNew) {
    var dayChecks = DOW.map(function (d, i) {
      return '<label class="tgl" style="margin-right:9px"><input type="checkbox" data-dow="' + i + '"' +
        ((s.closedDays || []).indexOf(i) !== -1 ? ' checked' : '') + '><em>' + d + '</em></label>';
    }).join('');
    modal({
      title: isNew ? 'New store' : 'Edit ' + s.name,
      body:
        '<div class="grid2">' +
        '<div class="fld full"><span class="lbl">Store name</span><input class="inp box" id="fName" value="' + esc(s.name) + '"></div>' +
        '<div class="fld"><span class="lbl">Grade</span><select class="inp box" id="fGrade">' +
        ['A', 'B', 'C'].map(function (g) { return '<option' + (s.grade === g ? ' selected' : '') + '>' + g + '</option>'; }).join('') +
        '</select></div>' +
        '<div class="fld"><span class="lbl">Status</span><select class="inp box" id="fStatus">' +
        ['active', 'prospect', 'dormant', 'lost'].map(function (v) { return '<option' + (s.status === v ? ' selected' : '') + '>' + v + '</option>'; }).join('') +
        '</select></div>' +
        '<div class="fld"><span class="lbl">Owner</span><input class="inp box" id="fOwner" value="' + esc(s.ownerName) + '"></div>' +
        '<div class="fld"><span class="lbl">Phone</span><input class="inp box" id="fPhone" value="' + esc(s.phone) + '"></div>' +
        '<div class="fld"><span class="lbl">City</span><input class="inp box" id="fCity" value="' + esc(s.city) + '"></div>' +
        '<div class="fld"><span class="lbl">Minutes in store</span><input class="inp box" id="fSvc" type="number" min="5" max="240" step="5" placeholder="' +
        (R.SERVICE_BY_GRADE[s.grade] || 25) + ' (from grade)" value="' + (s.serviceMinutes != null ? s.serviceMinutes : '') + '"></div>' +
        '<div class="fld full"><span class="lbl">Address as written</span><input class="inp box" id="fAddr" value="' + esc(s.addressRaw) + '"></div>' +
        '<div class="fld"><span class="lbl">Latitude</span><input class="inp box" id="fLat" value="' + (isFinite(s.lat) ? s.lat : '') + '"></div>' +
        '<div class="fld"><span class="lbl">Longitude</span><input class="inp box" id="fLng" value="' + (isFinite(s.lng) ? s.lng : '') + '"></div>' +
        '<div class="fld full"><span class="lbl">Find it by hand</span>' +
        '<div style="display:flex;gap:7px;flex-wrap:wrap">' +
        '<button type="button" class="btn sm" id="fSearch">Search Google Maps ↗</button>' +
        '<input class="inp box" id="fPaste" style="flex:1;min-width:150px" placeholder="paste coords or a Google Maps link">' +
        '<button type="button" class="btn sm go" id="fUse">Use</button>' +
        '</div>' +
        '<div class="mono-sm" style="margin-top:5px">Find the shop, right-click it in Google Maps, copy the ' +
        'coordinates, paste them here. Free, and more reliable than any geocoder for a shop in a bazaar lane.</div></div>' +
        '<div class="fld"><span class="lbl">Lunch from</span><input class="inp box" id="fLf" type="time" value="' + esc(s.lunchFrom) + '"></div>' +
        '<div class="fld"><span class="lbl">Lunch to</span><input class="inp box" id="fLt" type="time" value="' + esc(s.lunchTo) + '"></div>' +
        '<div class="fld full"><span class="lbl">Closed on</span><div>' + dayChecks + '</div></div>' +
        '<div class="fld full"><span class="lbl">Notes</span><textarea class="inp box" id="fNotes" rows="2">' + esc(s.notes) + '</textarea></div>' +
        '</div>' +
        (isNew ? '' :
          '<div class="fld full" style="margin-top:12px"><span class="lbl">Pin — ' + esc(s.pinSource) +
          (s.pinConfidence != null ? ' · confidence ' + s.pinConfidence : '') + '</span>' +
          '<div class="hist">' + (D.historyFor(s.id).map(function (h) {
            var at = isFinite(h.lat) && isFinite(h.lng)
              ? Number(h.lat).toFixed(5) + ', ' + Number(h.lng).toFixed(5) : 'no pin';
            return '<div>' + esc(String(h.changedAt).slice(0, 16).replace('T', ' ')) + ' · <b>' + esc(h.source) +
              '</b> · ' + at + (h.note ? ' · ' + esc(h.note) : '') + '</div>';
          }).join('') || '<div class="mono-sm">No location changes recorded.</div>') + '</div></div>'),
      actions: [
        { label: 'Cancel' },
        !isNew ? {
          label: 'Delete', cls: 'danger', fn: function () {
            if (!confirm('Delete ' + s.name + ' from the store master?')) return false;
            D.deleteStore(s.id); buildMarkers(); renderAll(); toast('Store deleted');
          }
        } : null,
        {
          label: isNew ? 'Create' : 'Save', cls: 'go', fn: function (root) {
            var g = function (id) { return root.querySelector(id).value.trim(); };
            var name = g('#fName') || 'Unnamed stop';
            var lat = parseFloat(g('#fLat')), lng = parseFloat(g('#fLng'));
            var closed = [];
            root.querySelectorAll('[data-dow]').forEach(function (c) {
              if (c.checked) closed.push(Number(c.dataset.dow));
            });
            var fields = {
              name: name, grade: g('#fGrade'), status: g('#fStatus'),
              ownerName: g('#fOwner'), phone: g('#fPhone'), city: g('#fCity'),
              addressRaw: g('#fAddr'), notes: g('#fNotes'),
              lunchFrom: g('#fLf'), lunchTo: g('#fLt'),
              serviceMinutes: g('#fSvc') === '' ? null : Number(g('#fSvc')),
              closedDays: closed, lat: lat, lng: lng
            };
            if (isNew) {
              if (!isFinite(lat) || !isFinite(lng)) { toast('Latitude and longitude are required', 'bad'); return false; }
              var dup = D.findDuplicate(fields);
              if (dup && !confirm('Looks like a duplicate of "' + dup.store.name + '" (matched on ' + dup.on + ').\n\nCreate anyway?')) return false;
              fields.pinSource = 'manual';
              var created = D.addStore(fields);
              ui.selectedStoreId = created.id;
              if (ui.tab === 'plan') {           // added from the map — put it in the open day
                D.assignStore(created.id, ui.dayIndex);
                autoIfOn(D.currentDay());
              }
              buildMarkers();
              toast('Added ' + created.name);
            } else {
              var moved = isFinite(lat) && isFinite(lng) &&
                (Math.abs(lat - s.lat) > 1e-7 || Math.abs(lng - s.lng) > 1e-7);
              Object.keys(fields).forEach(function (k) {
                if (k !== 'lat' && k !== 'lng') s[k] = fields[k];
              });
              if (moved) {
                var res = D.setLocation(s, lat, lng, 'manual', 'edited in store form');
                if (!res.applied) toast('Coordinates not changed — ' + res.reason, 'bad');
              }
              D.save();
              buildMarkers();
              autoIfOn(D.currentDay());
              toast('Saved');
            }
            renderAll();
          }
        }
      ].filter(Boolean),
      onOpen: function (root) {
        root.querySelector('#fSearch').onclick = function () {
          var q = G.joinQuery([root.querySelector('#fName').value, root.querySelector('#fAddr').value,
          root.querySelector('#fCity').value, G.config().region]);
          window.open('https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(q), '_blank');
        };
        root.querySelector('#fUse').onclick = function () {
          var box = root.querySelector('#fPaste');
          var p = parseLatLng(box.value);
          if (!p) { toast('Could not read coordinates in that', 'bad'); return; }
          root.querySelector('#fLat').value = p.lat;
          root.querySelector('#fLng').value = p.lng;
          box.value = '';
          toast('Coordinates filled — Save to apply');
        };
      }
    });
  }

  /**
   * Accepts what people actually paste out of Google Maps:
   *   "9.9252, 78.1198"
   *   https://www.google.com/maps/@9.9252,78.1198,17z
   *   https://www.google.com/maps/place/X/@9.92,78.11,17z/data=...!3d9.9252!4d78.1198
   * The !3d/!4d pair is the place itself; the @ pair is only the viewport centre,
   * so prefer the former when both are present.
   */
  function parseLatLng(text) {
    var t = String(text || '').trim();
    if (!t) return null;
    var m = t.match(/!3d(-?\d+\.?\d*)!4d(-?\d+\.?\d*)/);
    if (!m) m = t.match(/[@?&](?:q=|ll=|query=)?(-?\d{1,3}\.\d+),\s*(-?\d{1,3}\.\d+)/);
    if (!m) m = t.match(/^(-?\d{1,3}\.?\d*)[,\s]+(-?\d{1,3}\.?\d*)$/);
    if (!m) return null;
    var lat = parseFloat(m[1]), lng = parseFloat(m[2]);
    if (!isFinite(lat) || !isFinite(lng)) return null;
    if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
    return { lat: lat, lng: lng };
  }

  /* ---------------- STORES view ---------------- */

  var sortKey = 'name', sortDir = 1;

  function filteredStores() {
    var q = $('storeSearch').value.toLowerCase().trim();
    var pin = $('fltPin').value, grade = $('fltGrade').value, city = $('fltCity').value;
    return D.state.stores.filter(function (s) {
      if (pin && s.pinSource !== pin) return false;
      if (grade && s.grade !== grade) return false;
      if (city && s.city !== city) return false;
      if (!q) return true;
      return (s.name + ' ' + s.ownerName + ' ' + s.phone + ' ' + s.city + ' ' + s.addressRaw)
        .toLowerCase().indexOf(q) !== -1;
    }).sort(function (a, b) {
      var x = a[sortKey], y = b[sortKey];
      if (typeof x === 'string') { x = x.toLowerCase(); y = String(y || '').toLowerCase(); }
      return (x > y ? 1 : x < y ? -1 : 0) * sortDir;
    });
  }

  function renderStores() {
    var citySel = $('fltCity'), cur = citySel.value;
    var cities = {};
    D.state.stores.forEach(function (s) { if (s.city) cities[s.city] = true; });
    citySel.innerHTML = '<option value="">All cities</option>' +
      Object.keys(cities).sort().map(function (c) { return '<option>' + esc(c) + '</option>'; }).join('');
    citySel.value = cur;

    var list = filteredStores(), tb = $('storeRows');
    tb.innerHTML = '';
    list.forEach(function (s) {
      var day = D.dayOfStore(s.id);
      var tr = document.createElement('tr');
      tr.className = ui.selectedStoreId === s.id ? 'sel' : '';
      tr.innerHTML =
        '<td><div class="sname">' + esc(s.name) + '</div>' +
        '<div class="mono-sm">' + esc(s.addressRaw || s.status) + '</div></td>' +
        '<td><span class="grade g' + s.grade + '">' + s.grade + '</span></td>' +
        '<td>' + esc(s.city || '—') + '</td>' +
        '<td><span class="chip c-' + s.pinSource + '">' + s.pinSource + '</span>' +
        (s.pinSource === 'geocoded' && s.pinConfidence != null
          ? '<div class="mono-sm' + (s.pinConfidence < 0.34 ? ' warn' : '') +
          '" title="How much of the store name the geocoder match echoed back">match ' +
          s.pinConfidence + '</div>' : '') + '</td>' +
        '<td class="co">' + co(s) + '</td>' +
        '<td class="co opt">' + esc(s.ownerName || '—') + '<br>' + esc(s.phone || '') + '</td>' +
        '<td class="co opt">' + (s.closedDays.length ? 'shut ' + s.closedDays.map(function (d) { return DOW[d]; }).join(',') : 'open all week') +
        (s.lunchFrom ? '<br>lunch ' + esc(s.lunchFrom) + '–' + esc(s.lunchTo) : '') + '</td>' +
        '<td class="num">' + (day === -1 ? '<span class="mono-sm">—</span>' : 'Day ' + (day + 1)) + '</td>' +
        '<td class="num"><button class="mini" data-act="edit">edit</button> ' +
        '<button class="mini" data-act="show">map</button></td>';
      tr.querySelectorAll('.mini').forEach(function (b) {
        b.onclick = function (e) {
          e.stopPropagation();
          if (b.dataset.act === 'edit') storeDialog(s);
          else {
            ui.selectedStoreId = s.id; switchTab('plan');
            if (hasPin(s)) { map.setView([s.lat, s.lng], 15); if (markers[s.id]) markers[s.id].openPopup(); }
            else toast('That store has no pin yet', 'bad');
          }
        };
      });
      tr.onclick = function () { ui.selectedStoreId = s.id; renderStores(); };
      tb.appendChild(tr);
    });

    var counts = { geocoded: 0, manual: 0, gps: 0, nopin: 0 };
    D.state.stores.forEach(function (s) {
      if (!hasPin(s)) counts.nopin++;
      counts[s.pinSource]++;
    });
    $('storeFoot').innerHTML = list.length + ' of ' + D.state.stores.length + ' stores shown · ' +
      counts.gps + ' GPS-confirmed · ' + counts.manual + ' manually corrected · ' +
      counts.geocoded + ' geocoded (unverified)' +
      (counts.nopin ? ' · <span class="warn">' + counts.nopin + ' with no pin</span>' : '');
  }

  /* ---------------- import / export ---------------- */

  function importDialog(text) {
    var rows = D.parseCSV(text);
    if (rows.length < 2) { toast('Could not read that file', 'bad'); return; }
    var headers = rows[0], body = rows.slice(1);
    var guess = D.guessColumns(headers);
    var fields = [
      ['name', 'Store name', true], ['grade', 'Grade (A/B/C)', false],
      ['lat', 'Latitude', false], ['lng', 'Longitude', false],
      ['phone', 'Phone', false], ['ownerName', 'Owner', false],
      ['city', 'City', false], ['addressRaw', 'Address', false], ['status', 'Status', false]
    ];
    var opts = function (sel) {
      return '<option value="-1">— none —</option>' + headers.map(function (h, i) {
        return '<option value="' + i + '"' + (sel === i ? ' selected' : '') + '>' + esc(h || ('col ' + (i + 1))) + '</option>';
      }).join('');
    };

    modal({
      title: 'Import ' + body.length + ' rows',
      body:
        '<div class="note"><b>Nothing is overwritten silently.</b> Rows matching an existing store on phone, ' +
        'or on name + city, are listed for your decision. Imported coordinates arrive as <b>geocoded</b> ' +
        'unless you tick the box below, so they can never overwrite a corrected pin.</div>' +
        '<div class="grid2" style="margin-top:12px">' +
        fields.map(function (f) {
          return '<div class="fld"><span class="lbl">' + f[1] + (f[2] ? ' *' : '') + '</span>' +
            '<select class="inp box" data-field="' + f[0] + '">' + opts(guess[f[0]] != null ? guess[f[0]] : -1) + '</select></div>';
        }).join('') +
        '</div>' +
        '<label class="tgl" style="margin-top:12px"><input type="checkbox" id="impTrust">' +
        '<em>These coordinates are verified (import as manual)</em></label>',
      actions: [
        { label: 'Cancel' },
        {
          label: 'Import', cls: 'go', fn: function (root) {
            var mapping = {};
            root.querySelectorAll('[data-field]').forEach(function (sel) {
              var v = parseInt(sel.value, 10);
              if (v >= 0) mapping[sel.dataset.field] = v;
            });
            if (mapping.name == null) { toast('Pick the store-name column', 'bad'); return false; }
            var trust = root.querySelector('#impTrust').checked;
            runImport(body, mapping, trust);
          }
        }
      ]
    });
  }

  function runImport(rows, mapping, trust) {
    var made = 0, dupes = [], nopin = 0;
    rows.forEach(function (r) {
      var f = {};
      Object.keys(mapping).forEach(function (k) { f[k] = r[mapping[k]] || ''; });
      if (!f.name) return;
      f.lat = parseFloat(f.lat); f.lng = parseFloat(f.lng);
      var dup = D.findDuplicate(f);
      if (dup) { dupes.push({ fields: f, match: dup }); return; }
      f.pinSource = trust ? 'manual' : 'geocoded';
      if (!isFinite(f.lat) || !isFinite(f.lng)) { f.lat = NaN; f.lng = NaN; nopin++; }
      D.addStore(f);
      made++;
    });
    buildMarkers(); renderAll();

    var msg = '<div class="note"><b>' + made + ' stores added.</b>' +
      (nopin ? ' ' + nopin + ' of them arrived without coordinates — use <b>Geocode</b>, then correct the pins by hand.' : '') +
      '</div>';
    if (dupes.length) {
      msg += '<p style="margin:12px 0 6px">' + dupes.length + ' row' + (dupes.length > 1 ? 's look' : ' looks') +
        ' like ' + (dupes.length > 1 ? 'existing stores' : 'an existing store') +
        '. Nothing was changed — tick the ones you want imported as separate stores anyway.</p>' +
        '<div class="picklist">' + dupes.map(function (d, i) {
          return '<label class="pick"><input type="checkbox" data-dup="' + i + '">' +
            '<span class="pn">' + esc(d.fields.name) + ' <span class="pd">matches <b>' +
            esc(d.match.store.name) + '</b> on ' + d.match.on + '</span></span></label>';
        }).join('') + '</div>';
    }
    modal({
      title: 'Import complete',
      body: msg,
      actions: dupes.length ? [
        { label: 'Skip all duplicates' },
        {
          label: 'Import ticked', cls: 'go', fn: function (root) {
            var n = 0;
            root.querySelectorAll('[data-dup]').forEach(function (c) {
              if (!c.checked) return;
              var f = dupes[Number(c.dataset.dup)].fields;
              f.pinSource = trust ? 'manual' : 'geocoded';
              D.addStore(f); n++;
            });
            buildMarkers(); renderAll();
            toast(n + ' duplicate' + (n === 1 ? '' : 's') + ' imported as new');
          }
        }
      ] : [{ label: 'Done', cls: 'go' }]
    });
  }

  // The date a rep means by "last visit": the day it was planned for, not the
  // timestamp the form happened to be saved at.
  function visitDateOf(v) {
    var d = D.dayById(v.dayId);
    if (d && d.date) return d.date;
    var stamp = v.checkoutAt || v.updatedAt || v.createdAt || '';
    return stamp ? stamp.slice(0, 10) : '';
  }

  function exportStoresCsv() {
    var head = ['Name', 'Grade', 'City', 'Owner', 'Phone', 'Lat', 'Lng', 'PinSource', 'PinConfidence',
      'ClosedDays', 'LunchFrom', 'LunchTo', 'ServiceMinutes', 'Status', 'Address', 'Day',
      'LastOutcome', 'LastCompetitor', 'LastVisitDate'];
    var rows = D.state.stores.map(function (s) {
      var d = D.dayOfStore(s.id);
      // One row per store, so only the most recent call can be represented here.
      // The full per-visit history stays in the Day CSV and the backup JSON.
      var v = D.latestVisitForStore(s.id);
      return [s.name, s.grade, s.city, s.ownerName, s.phone,
      isFinite(s.lat) ? s.lat.toFixed(6) : '', isFinite(s.lng) ? s.lng.toFixed(6) : '',
      s.pinSource, s.pinConfidence == null ? '' : s.pinConfidence,
      (s.closedDays || []).join(' '), s.lunchFrom, s.lunchTo,
      s.serviceMinutes == null ? '' : s.serviceMinutes,
      s.status, s.addressRaw, d === -1 ? '' : 'Day ' + (d + 1),
      v ? outcomeLabel(v.outcome) : '', v ? v.competitor : '', v ? visitDateOf(v) : ''];
    });
    download('store-master.csv', D.toCSV([head].concat(rows)), 'text/csv;charset=utf-8');
    toast('Store master exported');
  }

  // Outcome codes are what gets stored; these are the labels the rep sees and the export writes.
  var OUTCOMES = [['order', 'Order'], ['no_order', 'No order'], ['closed', 'Shop shut'], ['collection_only', 'Collection only']];

  function outcomeLabel(code) {
    for (var i = 0; i < OUTCOMES.length; i++) {
      if (OUTCOMES[i][0] === code) return OUTCOMES[i][1];
    }
    return code || '';
  }

  function dayManifestRows(day) {
    var sched = scheduleFor(day);
    var head = ['Seq', 'Store', 'Grade', 'Arrive', 'Depart', 'LegKm', 'LegMin', 'InStoreMin',
      'Lat', 'Lng', 'PinSource', 'Phone', 'Warnings',
      'Outcome', 'OrderValue', 'Collected', 'NoOrderReason', 'Competitor',
      'NextAction', 'NextActionBy', 'VisitNotes'];
    var rows = sched.stops.map(function (st) {
      var s = st.store;
      // What the rep logged in the field. A day sheet without it is only ever a plan.
      var v = D.getVisit(day.id, s.id) || {};
      return [st.seq, s.name, s.grade, st.arrival, st.departure,
      st.legKm.toFixed(1), Math.round(st.legMinutes), st.serviceMinutes,
      s.lat.toFixed(6), s.lng.toFixed(6), s.pinSource, s.phone,
      st.warnings.map(function (w) { return w.text; }).join('; '),
      outcomeLabel(v.outcome), v.orderValue, v.collectionAmount, v.noOrderReason, v.competitor,
      v.nextAction, v.nextActionDate, v.notes];
    });
    return { head: head, rows: rows, sched: sched };
  }

  function openInMaps() {
    var day = D.currentDay(), stops = dayStores(day);
    if (!stops.length) { toast('Nothing to navigate', 'bad'); return; }
    var pts = stops.map(function (s) { return s.lat + ',' + s.lng; });
    var dest = day.endAtBase ? day.baseLat + ',' + day.baseLng : pts.pop();
    var truncated = false;
    if (pts.length > 8) { pts = pts.slice(0, 8); truncated = true; }   // Google caps the URL API
    var url = 'https://www.google.com/maps/dir/?api=1' +
      '&origin=' + day.baseLat + ',' + day.baseLng +
      '&destination=' + dest +
      (pts.length ? '&waypoints=' + pts.join('|') : '') +
      '&travelmode=driving';
    window.open(url, '_blank');
    if (truncated) toast('Google caps the link at 9 points — use the Field tab to navigate leg by leg', 'warn');
  }

  /* ---------------- geocoding (the precedence gate, live) ---------------- */

  function geocodeDialog() {
    var candidates = D.state.stores.filter(function (s) {
      return s.pinSource === 'geocoded';
    });
    var protectedCount = D.state.stores.length - candidates.length;
    var missing = candidates.filter(function (s) { return !hasPin(s); }).length;

    var running = false, cfg = G.config();

    modal({
      title: 'Geocode from addresses',
      body:
        '<div class="note">Geocoding may only write to stores whose pin is still <b>geocoded</b>. ' +
        '<b>' + protectedCount + '</b> store' + (protectedCount === 1 ? ' is' : 's are') +
        ' protected (manual or GPS) and will not move — that is the whole point of re-running this.</div>' +
        '<p style="margin:12px 0">' + candidates.length + ' store' + (candidates.length === 1 ? '' : 's') +
        ' eligible' + (missing ? ', ' + missing + ' of them with no pin at all' : '') + '.</p>' +
        '<div class="fld"><span class="lbl">Provider</span><select class="inp box" id="gcProvider">' +
        Object.keys(G.providers).map(function (k) {
          return '<option value="' + k + '"' + (cfg.provider === k ? ' selected' : '') + '>' +
            esc(G.providers[k].label) + '</option>';
        }).join('') + '</select></div>' +
        '<div class="mono-sm" id="gcNote" style="margin:6px 0 12px"></div>' +
        '<div class="fld hidden" id="gcKeyRow"><span class="lbl">API key — kept on this device, never in a backup</span>' +
        '<input class="inp box" id="gcKey" type="password" autocomplete="off" value="' + esc(cfg.apiKey) + '" placeholder="AIza…"></div>' +
        '<div class="grid2" style="margin-top:10px">' +
        '<div class="fld"><span class="lbl">Region hint — appended to every lookup</span>' +
        '<input class="inp box" id="gcRegion" value="' + esc(cfg.region) + '" placeholder="e.g. Tamil Nadu, India"></div>' +
        '<div class="fld"><span class="lbl">Country code</span>' +
        '<input class="inp box" id="gcCountry" value="' + esc(cfg.country) + '" placeholder="in"></div>' +
        '</div>' +
        '<label class="tgl" style="margin-top:12px"><input type="checkbox" id="gcOnlyMissing" checked><em>Only stores with no pin</em></label>' +
        '<div class="mono-sm" id="gcEta" style="margin-top:10px"></div>' +
        '<div id="gcLog" class="hist hidden" style="margin-top:10px"></div>',
      actions: [
        { label: 'Close' },
        {
          label: 'Test one', close: false, fn: function (root) {
            saveCfg(root);
            var log = root.querySelector('#gcLog');
            log.classList.remove('hidden');
            log.innerHTML = '<div>Testing ' + esc(G.current().label) + '…</div>';
            var probe = list0(root)[0];
            if (!probe) { log.innerHTML += '<div class="warn">No eligible store to test with.</div>'; return false; }
            var q = G.current().queries(probe, root.querySelector('#gcRegion').value.trim())[0];
            Promise.resolve(G.current().lookup(q.q)).then(function (hit) {
              log.innerHTML += '<div class="mono-sm">query: ' + esc(q.q) + '</div>' +
                (hit
                  ? '<div>✓ ' + esc(probe.name) + ' → ' + Number(hit.lat).toFixed(5) + ', ' +
                  Number(hit.lng).toFixed(5) + ' · matched <b>' + esc(hit.matchedName || '?') + '</b>' +
                  '<div class="mono-sm">' + esc(hit.formatted || '') + '</div></div>' +
                  '<div class="mono-sm">Nothing was written — this was a dry run.</div>'
                  : '<div class="warn">No match. The provider works, this shop just is not in it.</div>');
            }).catch(function (e) {
              log.innerHTML += '<div class="warn">✗ ' + esc(e.message) + '</div>' +
                (e.fatal ? '<div class="mono-sm">Key, billing or referrer restriction — fix that before running the batch.</div>' : '');
            });
            return false;
          }
        },
        {
          label: 'Run', cls: 'go', close: false, fn: function (root) {
            var btn = root.querySelector('.mfoot .btn.go');
            if (running) {                     // second click = stop
              geocodeStop = true;
              btn.textContent = 'Stopping…';
              return false;
            }
            saveCfg(root);
            var list = list0(root);
            if (!list.length) { toast('Nothing eligible with that filter', 'bad'); return false; }
            running = true;
            btn.textContent = 'Stop';
            runGeocode(list, root.querySelector('#gcLog'),
              root.querySelector('#gcRegion').value.trim(), function () {
                running = false;
                btn.textContent = 'Run again';
              });
            return false;                      // keep the dialog open for progress
          }
        }
      ],
      onOpen: function (root) {
        function paint() {
          var p = G.providers[root.querySelector('#gcProvider').value];
          root.querySelector('#gcNote').textContent = p.note;
          root.querySelector('#gcKeyRow').classList.toggle('hidden', !p.needsKey);
          var n = list0(root).length;
          var secs = Math.round(n * p.rateMs / 1000);
          root.querySelector('#gcEta').textContent = n + ' to look up · about ' +
            (secs < 90 ? Math.max(1, secs) + 's' : R.fmtDuration(Math.round(secs / 60))) +
            ' at ' + (p.rateMs >= 1000 ? 'one a second' : Math.round(1000 / p.rateMs) + ' a second');
        }
        root.querySelector('#gcProvider').onchange = paint;
        root.querySelector('#gcOnlyMissing').onchange = paint;
        paint();
      }
    });

    function list0(root) {
      var onlyMissing = root.querySelector('#gcOnlyMissing').checked;
      return candidates.filter(function (s) { return onlyMissing ? !hasPin(s) : true; });
    }
    function saveCfg(root) {
      G.setConfig({
        provider: root.querySelector('#gcProvider').value,
        apiKey: root.querySelector('#gcKey').value.trim(),
        region: root.querySelector('#gcRegion').value.trim(),
        country: root.querySelector('#gcCountry').value.trim().toLowerCase()
      });
    }
  }

  var geocodeStop = false;

  function runGeocode(list, logEl, region, onDone) {
    if (!list.length) { toast('Nothing eligible to geocode'); return; }
    var provider = G.current();
    geocodeStop = false;
    logEl.classList.remove('hidden');
    logEl.innerHTML = '';
    var i = 0, ok = 0, fail = 0, skipped = 0, weak = 0;
    function log(html) { logEl.innerHTML += html; logEl.scrollTop = logEl.scrollHeight; }

    function finish(why) {
      buildMarkers(); renderAll();
      log('<div><b>' + why + ' — ' + ok + ' pinned, ' + fail + ' not found' +
        (skipped ? ', ' + skipped + ' protected' : '') + '.</b> ' +
        (weak ? '<span class="warn">' + weak + ' matched a name that looks nothing like the shop — check those first.</span> ' : '') +
        'Every pin written is <b>unverified</b>; check them on the map before you trust a route.</div>');
      toast(ok + ' pins written, ' + fail + ' unresolved');
      if (onDone) onDone();
    }

    function next() {
      if (geocodeStop) { finish('Stopped'); return; }
      if (i >= list.length) { finish('Done'); return; }

      var s = list[i++];
      var queries = provider.queries(s, region);

      var attempt = 0;
      function tryNext() {
        if (attempt >= queries.length) {
          fail++;
          log('<div class="warn">' + esc(s.name) + ' — no match</div>');
          return Promise.resolve();
        }
        var cur = queries[attempt++];
        return Promise.resolve(provider.lookup(cur.q)).then(function (hit) {
          if (!hit) return tryNext();
          var res = D.setLocation(s, hit.lat, hit.lng, 'geocoded',
            provider.id + ' (' + cur.how + '): ' + cur.q +
            (hit.matchedName ? ' → ' + hit.matchedName : ''));
          if (!res.applied) {
            skipped++;
            log('<div class="warn">' + esc(s.name) + ' — skipped, ' + esc(res.reason) + '</div>');
            return;
          }
          // Confidence here means "how much of the store's name did the match
          // echo back" — a road match scores near zero, which is the useful signal.
          var score = G.nameScore(s.name, hit.matchedName);
          s.pinConfidence = score;
          s.addressFormatted = hit.formatted || '';
          ok++;
          if (score != null && score < 0.34) weak++;
          log('<div' + (score != null && score < 0.34 ? ' class="warn"' : '') + '>' +
            esc(s.name) + ' → ' + Number(hit.lat).toFixed(5) + ', ' + Number(hit.lng).toFixed(5) +
            ' <span class="mono-sm">(' + esc(cur.how) +
            (score != null ? ', match ' + score : '') +
            (hit.matchedName ? ' · ' + esc(hit.matchedName) : '') + ')</span></div>');
        });
      }

      tryNext()
        .catch(function (e) {
          fail++;
          log('<div class="warn">' + esc(s.name) + ' — ' + esc(e.message) + '</div>');
          if (e.fatal) {
            log('<div class="warn"><b>Stopping — that error will repeat for every row.</b></div>');
            geocodeStop = true;
          }
        })
        .then(function () { setTimeout(next, provider.rateMs); });
    }
    log('<div>Geocoding ' + list.length + ' stores via ' + esc(provider.label) + '…</div>');
    next();
  }

  /* ---------------- FIELD view ---------------- */

  var fieldLive = false;   // "recalc from now" toggle

  function renderField() {
    var sel = $('fieldDay');
    sel.innerHTML = D.state.trip.days.map(function (d, i) {
      return '<option value="' + i + '">Day ' + (i + 1) + ' — ' + esc(fmtDate(d.date)) + '</option>';
    }).join('');
    sel.value = String(ui.dayIndex);

    var day = D.currentDay();
    var stops = dayStores(day);
    var done = stops.filter(function (s) {
      var v = D.getVisit(day.id, s.id); return v && v.outcome;
    });
    $('fieldProgress').innerHTML = '<b>' + done.length + '/' + stops.length + '</b> done · base ' +
      esc(day.baseLabel || '—');
    $('fieldRefresh').classList.toggle('on', fieldLive);

    var currentIdx = stops.findIndex(function (s) {
      var v = D.getVisit(day.id, s.id); return !(v && v.outcome);
    });

    // Live mode reschedules the remaining stops from the clock, starting at the
    // last place the rep actually was.
    var sched;
    if (fieldLive && currentIdx > -1) {
      var remaining = stops.slice(currentIdx);
      var prev = currentIdx > 0 ? stops[currentIdx - 1] : { lat: day.baseLat, lng: day.baseLng };
      sched = R.scheduleDay(remaining, prev, {
        startTime: nowMinutes(), endAtBase: day.endAtBase,
        budgetMinutes: (day.budgetHours || 8) * 60, weekday: D.weekdayOf(day)
      });
    } else {
      sched = scheduleFor(day);
    }
    var etaFor = {};
    sched.stops.forEach(function (st) { etaFor[st.storeId] = st; });

    var wrap = $('fieldCards');
    wrap.innerHTML = '';
    if (!stops.length) {
      wrap.innerHTML = '<div class="empty">No stops in this day. Build it in the Plan tab.</div>';
      return;
    }

    stops.forEach(function (s, i) {
      var v = D.getVisit(day.id, s.id) || {};
      var isNow = i === currentIdx;
      var st = etaFor[s.id];
      var card = document.createElement('div');
      card.className = 'card' + (isNow ? ' now' : '') + (v.outcome ? ' done' : '');

      var warn = st ? st.warnings.map(function (w) {
        return '<div class="warn ' + w.code + '" style="margin-top:5px">⚠ ' + esc(w.text) + '</div>';
      }).join('') : '';

      card.innerHTML =
        '<div class="chead">' +
        '<div class="cseq">' + (v.outcome ? '✓' : String(i + 1).padStart(2, '0')) + '</div>' +
        '<div style="flex:1;min-width:0">' +
        '<h3>' + esc(s.name) + '</h3>' +
        '<div class="meta"><span class="grade g' + s.grade + '">' + s.grade + '</span>' +
        '<span class="chip c-' + s.pinSource + '">' + s.pinSource + '</span>' + co(s) + '</div>' +
        (s.phone ? '<div class="meta"><a href="tel:' + esc(s.phone.replace(/\s/g, '')) + '" style="color:var(--live)">' + esc(s.phone) + '</a>' + (s.ownerName ? ' · ' + esc(s.ownerName) : '') + '</div>' : '') +
        warn +
        '</div>' +
        '<div class="ctime"><b>' + (st ? st.arrival : '—') + '</b>' +
        '<div class="mono-sm">' + (st ? st.legKm.toFixed(1) + ' km' : '') + '</div></div>' +
        '</div>';

      if (v.outcome) {
        card.innerHTML += '<div class="meta" style="margin-top:9px">Logged <b>' + esc(v.outcome.replace('_', ' ')) + '</b>' +
          (v.orderValue ? ' · ₹' + esc(v.orderValue) : '') +
          (v.collectionAmount ? ' · collected ₹' + esc(v.collectionAmount) : '') +
          (v.checkinAt ? ' · in at ' + esc(v.checkinAt.slice(11, 16)) : '') + '</div>';
        var re = document.createElement('button');
        re.className = 'mini'; re.style.marginTop = '9px'; re.textContent = 'edit visit';
        re.onclick = function () { visitDialog(day, s); };
        card.appendChild(re);
      } else if (isNow) {
        var acts = document.createElement('div');
        acts.className = 'cactions';
        acts.innerHTML =
          '<button class="big" data-a="nav">Navigate</button>' +
          '<button class="big ghost teal" data-a="checkin">' + (v.checkinAt ? 'Checked in ' + v.checkinAt.slice(11, 16) : 'Check in') + '</button>' +
          '<button class="big teal" data-a="log">Log visit</button>';
        acts.querySelectorAll('button').forEach(function (b) {
          b.onclick = function () {
            if (b.dataset.a === 'nav') {
              window.open('https://www.google.com/maps/dir/?api=1&destination=' +
                s.lat + ',' + s.lng + '&travelmode=driving', '_blank');
            } else if (b.dataset.a === 'checkin') {
              checkIn(day, s);
            } else {
              visitDialog(day, s);
            }
          };
        });
        card.appendChild(acts);
      }
      wrap.appendChild(card);
    });
  }

  function checkIn(day, store) {
    if (!navigator.geolocation) { toast('No geolocation on this device', 'bad'); return; }
    toast('Getting a GPS fix…');
    navigator.geolocation.getCurrentPosition(function (pos) {
      var c = pos.coords;
      D.saveVisit(day.id, store.id, {
        checkinAt: new Date().toISOString(),
        checkinLat: c.latitude, checkinLng: c.longitude,
        checkinAccuracy: Math.round(c.accuracy)
      });
      var drift = hasPin(store)
        ? R.haversine({ lat: c.latitude, lng: c.longitude }, store) * 1000 : Infinity;
      renderField();

      if (c.accuracy < 50 && drift > 100) {
        modal({
          title: 'Pin looks wrong',
          body: '<div class="note">You are <b>' + Math.round(drift) + ' m</b> from where ' +
            esc(store.name) + ' is pinned, with a fix accurate to ' + Math.round(c.accuracy) + ' m.</div>' +
            '<p style="margin-top:12px">A GPS pin taken inside the shop is final — nothing will overwrite it later.</p>',
          actions: [
            { label: 'Leave it' },
            {
              label: 'Update this shop', cls: 'go', fn: function () {
                D.setLocation(store, c.latitude, c.longitude, 'gps',
                  'check-in fix ±' + Math.round(c.accuracy) + 'm');
                buildMarkers(); renderAll();
                toast('Pin fixed from GPS — now final');
              }
            }
          ]
        });
      } else {
        toast('Checked in ±' + Math.round(c.accuracy) + ' m');
      }
    }, function (err) {
      toast('GPS failed: ' + err.message, 'bad');
    }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 });
  }

  function visitDialog(day, store) {
    var v = D.getVisit(day.id, store.id) || {};
    var outcomes = OUTCOMES;
    modal({
      title: store.name,
      body:
        '<div class="outcomes">' + outcomes.map(function (o) {
          return '<button data-out="' + o[0] + '"' + (v.outcome === o[0] ? ' class="on"' : '') + '>' + o[1] + '</button>';
        }).join('') + '</div>' +
        '<div class="visitform">' +
        '<div class="grid2">' +
        '<label><span class="lbl">Order value ₹</span><input class="inp box" id="vOrder" type="number" inputmode="numeric" value="' + esc(v.orderValue || '') + '"></label>' +
        '<label><span class="lbl">Collected ₹</span><input class="inp box" id="vColl" type="number" inputmode="numeric" value="' + esc(v.collectionAmount || '') + '"></label>' +
        '</div>' +
        '<label><span class="lbl">If no order — why</span><input class="inp box" id="vWhy" value="' + esc(v.noOrderReason || '') + '" placeholder="stock left, credit, owner away…"></label>' +
        '<label><span class="lbl">Competitor on shelf</span><input class="inp box" id="vComp" value="' + esc(v.competitor || '') + '" placeholder="brand, rough shelf share, price"></label>' +
        '<div class="grid2">' +
        '<label><span class="lbl">Next action</span><input class="inp box" id="vNext" value="' + esc(v.nextAction || '') + '"></label>' +
        '<label><span class="lbl">By when</span><input class="inp box" id="vNextDate" type="date" value="' + esc(v.nextActionDate || '') + '"></label>' +
        '</div>' +
        '<label><span class="lbl">Notes</span><textarea class="inp box" id="vNotes" rows="2">' + esc(v.notes || '') + '</textarea></label>' +
        '</div>',
      actions: [
        { label: 'Cancel' },
        {
          label: 'Save visit', cls: 'go', fn: function (root) {
            var picked = root.querySelector('[data-out].on');
            if (!picked) { toast('Pick an outcome', 'bad'); return false; }
            var g = function (id) { return root.querySelector(id).value.trim(); };
            D.saveVisit(day.id, store.id, {
              outcome: picked.dataset.out,
              orderValue: g('#vOrder'), collectionAmount: g('#vColl'),
              noOrderReason: g('#vWhy'), competitor: g('#vComp'),
              nextAction: g('#vNext'), nextActionDate: g('#vNextDate'),
              notes: g('#vNotes'),
              checkoutAt: new Date().toISOString()
            });
            renderField();
            toast('Visit logged');
          }
        }
      ],
      onOpen: function (root) {
        root.querySelectorAll('[data-out]').forEach(function (b) {
          b.onclick = function () {
            root.querySelectorAll('[data-out]').forEach(function (x) { x.classList.remove('on'); });
            b.classList.add('on');
          };
        });
      }
    });
  }

  /* ---------------- tabs + save state ---------------- */

  function switchTab(tab) {
    ui.tab = tab;
    document.querySelectorAll('.tabs button').forEach(function (b) {
      b.classList.toggle('on', b.dataset.tab === tab);
    });
    $('view-plan').classList.toggle('hidden', tab !== 'plan');
    $('view-stores').classList.toggle('hidden', tab !== 'stores');
    $('view-field').classList.toggle('hidden', tab !== 'field');
    if (tab === 'plan') setTimeout(function () { map.invalidateSize(); }, 30);
    renderAll();
  }

  function renderSaveState() {
    var t = D.lastSaved();
    $('savestate').innerHTML = t
      ? 'Saved <b>' + String(t.getHours()).padStart(2, '0') + ':' + String(t.getMinutes()).padStart(2, '0') + '</b> · on this device'
      : 'Stored on this device';
  }

  window.onDataSaved = renderSaveState;
  window.onDataSaveError = function () {
    $('savestate').innerHTML = '<span class="warn">Could not save — storage full or blocked</span>';
  };

  function renderAll() {
    if (ui.tab === 'plan') renderPlan();
    if (ui.tab === 'stores') renderStores();
    if (ui.tab === 'field') renderField();
    renderSaveState();
  }

  /* ---------------- wiring ---------------- */

  document.querySelectorAll('.tabs button').forEach(function (b) {
    b.onclick = function () { switchTab(b.dataset.tab); };
  });

  $('tripTitle').value = D.state.trip.title;
  $('tripRep').value = D.state.trip.rep;
  $('tripTitle').oninput = function () { D.state.trip.title = this.value; D.save(); };
  $('tripRep').oninput = function () { D.state.trip.rep = this.value; D.save(); };

  $('baseLabel').oninput = function () { D.currentDay().baseLabel = this.value; D.save(); };
  $('dayDate').onchange = function () { D.currentDay().date = this.value; D.save(); renderPlan(); };
  $('dayStart').onchange = function () { D.currentDay().startTime = this.value || '09:30'; D.save(); renderPlan(); };
  $('dayBudget').onchange = function () { D.currentDay().budgetHours = Number(this.value) || 8; D.save(); renderPlan(); };
  $('autoSeq').onchange = function () {
    var d = D.currentDay(); d.autoSequence = this.checked;
    if (d.autoSequence) { optimiseDay(d); bump(); }
    D.save(); renderPlan();
  };
  $('endAtBase').onchange = function () {
    var d = D.currentDay(); d.endAtBase = this.checked;
    autoIfOn(d); D.save(); renderPlan();
  };
  $('setBase').onclick = function () {
    ui.mapMode = ui.mapMode === 'base' ? null : 'base';
    renderPlan();
  };
  $('delDay').onclick = function () {
    if (D.state.trip.days.length <= 1) return;
    if (!confirm('Delete day ' + (ui.dayIndex + 1) + '? Its stops go back to unassigned.')) return;
    D.removeDay(ui.dayIndex);
    ui.dayIndex = Math.max(0, ui.dayIndex - 1);
    renderPlan();
  };
  $('optimise').onclick = function () {
    optimiseDay(D.currentDay()); bump(); renderPlan(); toast('Resequenced');
  };
  $('addStops').onclick = pickerDialog;
  $('balance').onclick = balanceDialog;

  $('expMaps').onclick = openInMaps;
  $('expCopy').onclick = function () {
    var m = dayManifestRows(D.currentDay());
    copyText([m.head.join('\t')].concat(m.rows.map(function (r) { return r.join('\t'); })).join('\n'));
    toast('Copied — paste into your sheet');
  };
  $('expCsv').onclick = function () {
    var day = D.currentDay(), m = dayManifestRows(day);
    download('day-' + (ui.dayIndex + 1) + '-' + (day.date || 'manifest') + '.csv',
      D.toCSV([m.head].concat(m.rows)), 'text/csv;charset=utf-8');
    toast('Day sheet downloaded');
  };

  ['storeSearch', 'fltPin', 'fltGrade', 'fltCity'].forEach(function (id) {
    $(id).oninput = renderStores;
    $(id).onchange = renderStores;
  });
  document.querySelectorAll('#storeTable th[data-sort]').forEach(function (th) {
    th.onclick = function () {
      var k = th.dataset.sort;
      sortDir = (k === sortKey) ? -sortDir : 1;
      sortKey = k;
      renderStores();
    };
  });
  $('addStore').onclick = function () {
    newStoreDialog(D.currentDay().baseLat, D.currentDay().baseLng);
  };
  $('importCsv').onclick = function () {
    var inp = document.createElement('input');
    inp.type = 'file'; inp.accept = '.csv,.tsv,.txt,text/csv';
    inp.onchange = function () {
      var f = inp.files[0]; if (!f) return;
      var fr = new FileReader();
      fr.onload = function () { importDialog(String(fr.result)); };
      fr.readAsText(f);
    };
    inp.click();
  };
  $('geocodeMissing').onclick = geocodeDialog;
  $('exportStores').onclick = exportStoresCsv;
  $('backup').onclick = backupDialog;

  $('fieldDay').onchange = function () { ui.dayIndex = Number(this.value); renderField(); };
  $('fieldRefresh').onclick = function () { fieldLive = !fieldLive; renderField(); };

  function balanceDialog() {
    var trip = D.state.trip;
    var all = [];
    trip.days.forEach(function (d) {
      d.stops.forEach(function (id) { if (hasPin(D.storeById(id))) all.push(id); });
    });
    modal({
      title: 'Balance ' + all.length + ' stops across ' + trip.days.length + ' days',
      body: '<div class="note">Stops are clustered geographically and each cluster goes to the day whose ' +
        'base sits closest to it. Each day is then resequenced. <b>Manual ordering in every day is lost.</b></div>' +
        '<label class="tgl" style="margin-top:12px"><input type="checkbox" id="balAll">' +
        '<em>Also pull in every unassigned store</em></label>',
      actions: [
        { label: 'Cancel' },
        {
          label: 'Balance', cls: 'go', fn: function (root) {
            var ids = all.slice();
            if (root.querySelector('#balAll').checked) {
              D.state.stores.forEach(function (s) {
                if (hasPin(s) && D.dayOfStore(s.id) === -1) ids.push(s.id);
              });
            }
            if (!ids.length) { toast('No stops to balance', 'bad'); return; }
            var stores = ids.map(D.storeById);
            var bases = trip.days.map(function (d) { return { lat: d.baseLat, lng: d.baseLng }; });
            var buckets = R.splitAcrossDays(stores, bases);
            trip.days.forEach(function (d, i) {
              d.stops = buckets[i].map(function (idx) { return stores[idx].id; });
              optimiseDay(d);
            });
            D.save(); renderAll(); fitDay();
            toast('Balanced across ' + trip.days.length + ' days');
          }
        }
      ]
    });
  }

  function backupDialog() {
    modal({
      title: 'Backup & restore',
      body: '<div class="note">Everything lives in this browser only. The store master is the asset — ' +
        'download a copy before any bulk change, and keep it somewhere shared.</div>' +
        '<p style="margin-top:12px">' + D.state.stores.length + ' stores · ' +
        D.state.trip.days.length + ' days · ' + D.state.history.length + ' location changes logged · ' +
        Object.keys(D.state.visits).length + ' visits.</p>',
      actions: [
        { label: 'Close' },
        {
          label: 'Reset all', cls: 'danger', fn: function () {
            if (!confirm('Wipe every store, day and visit and start from empty?')) return false;
            D.resetAll(); location.reload();
          }
        },
        {
          label: 'Restore', fn: function () {
            var inp = document.createElement('input');
            inp.type = 'file'; inp.accept = '.json,application/json';
            inp.onchange = function () {
              var f = inp.files[0]; if (!f) return;
              var fr = new FileReader();
              fr.onload = function () {
                try { D.importAll(String(fr.result)); location.reload(); }
                catch (e) { toast('Not a valid backup: ' + e.message, 'bad'); }
              };
              fr.readAsText(f);
            };
            inp.click();
            return false;
          }
        },
        {
          label: 'Download', cls: 'go', fn: function () {
            download('route-planner-backup.json', D.exportAll(), 'application/json');
            toast('Backup downloaded');
          }
        }
      ]
    });
  }

  window.addEventListener('resize', function () { map.invalidateSize(); });

  /* ---------------- boot ---------------- */

  D.state.trip.days.forEach(function (d) { if (d.autoSequence) optimiseDay(d); });
  buildMarkers();
  renderPlan();
  fitDay();
})();
