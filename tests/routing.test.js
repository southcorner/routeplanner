/* Unit tests for the pure routing/scheduling layer.  Run: node --test tests/ */
const test = require('node:test');
const assert = require('node:assert');
const R = require('../assets/routing.js');

const MADURAI = { lat: 9.9252, lng: 78.1198 };

test('haversine matches a known distance', () => {
  // Madurai -> Trichy is ~115 km as the crow flies (~150 km by road)
  const d = R.haversine(MADURAI, { lat: 10.7905, lng: 78.7047 });
  assert.ok(d > 110 && d < 120, `got ${d}`);
  assert.strictEqual(Math.round(R.haversine(MADURAI, MADURAI)), 0);
});

test('roadKm applies the road factor', () => {
  const a = MADURAI, b = { lat: 9.95, lng: 78.15 };
  assert.ok(Math.abs(R.roadKm(a, b) - R.haversine(a, b) * 1.35) < 1e-9);
  assert.ok(Math.abs(R.roadKm(a, b, 2) - R.haversine(a, b) * 2) < 1e-9);
});

test('matrix is symmetric with a zero diagonal', () => {
  const pts = [MADURAI, { lat: 9.94, lng: 78.13 }, { lat: 9.89, lng: 78.09 }];
  const m = R.buildMatrix(pts);
  for (let i = 0; i < 3; i++) {
    assert.strictEqual(m.km[i][i], 0);
    for (let j = 0; j < 3; j++) assert.ok(Math.abs(m.km[i][j] - m.km[j][i]) < 1e-12);
  }
  // 24 km/h means one km takes 2.5 minutes
  assert.ok(Math.abs(m.min[0][1] / m.km[0][1] - 2.5) < 1e-9);
});

test('two-opt untangles a deliberately crossed tour', () => {
  // four corners of a square; the base sits at the bottom-left corner
  const pts = [
    { lat: 0, lng: 0 },      // base
    { lat: 0, lng: 1 },
    { lat: 1, lng: 1 },
    { lat: 1, lng: 0 }
  ];
  const m = R.buildMatrix(pts);
  const crossed = [2, 1, 3];                       // zig-zag
  const fixed = R.twoOpt(crossed, m.km, true);
  assert.ok(R.tourDistance(fixed, m.km, true) <= R.tourDistance(crossed, m.km, true));
  assert.strictEqual(fixed.length, 3);
  assert.deepStrictEqual([...fixed].sort(), [1, 2, 3]);
});

test('optimise returns every stop exactly once', () => {
  const stops = [
    { lat: 9.9195, lng: 78.1450 }, { lat: 9.9385, lng: 78.1180 },
    { lat: 9.8965, lng: 78.1290 }, { lat: 9.9280, lng: 78.0980 },
    { lat: 9.9450, lng: 78.1420 }, { lat: 9.9105, lng: 78.0850 }
  ];
  const order = R.optimise(MADURAI, stops, { endAtBase: true });
  assert.deepStrictEqual([...order].sort((a, b) => a - b), [0, 1, 2, 3, 4, 5]);
});

test('optimise beats the input order on a scrambled run', () => {
  const stops = [
    { lat: 9.94, lng: 78.14 }, { lat: 9.88, lng: 78.09 }, { lat: 9.95, lng: 78.12 },
    { lat: 9.89, lng: 78.13 }, { lat: 9.93, lng: 78.10 }
  ];
  const naive = R.buildMatrix([MADURAI, ...stops]);
  const before = R.tourDistance([1, 2, 3, 4, 5], naive.km, true);
  const order = R.optimise(MADURAI, stops, { endAtBase: true });
  const after = R.tourDistance(order.map(i => i + 1), naive.km, true);
  assert.ok(after <= before, `optimised ${after} should not exceed naive ${before}`);
});

test('scheduleDay walks the clock through service time', () => {
  const stops = [
    { id: 'a', grade: 'A', lat: 9.93, lng: 78.12 },   // 45 min
    { id: 'b', grade: 'C', lat: 9.94, lng: 78.13 }    // 15 min
  ];
  const r = R.scheduleDay(stops, MADURAI, { startTime: '09:30', endAtBase: false, budgetMinutes: 480 });
  assert.strictEqual(r.stops.length, 2);
  assert.strictEqual(r.stops[0].serviceMinutes, 45);
  assert.strictEqual(r.stops[1].serviceMinutes, 15);
  // stop 2 must arrive after stop 1 leaves
  assert.ok(r.stops[1].arrivalMinutes >= r.stops[0].departureMinutes);
  assert.strictEqual(r.totals.serviceMinutes, 60);
  assert.ok(r.totals.endMinutes > R.parseTime('09:30'));
});

test('scheduleDay honours a service_minutes override', () => {
  const r = R.scheduleDay(
    [{ id: 'a', grade: 'A', serviceMinutes: 10, lat: 9.93, lng: 78.12 }],
    MADURAI, { startTime: '09:00' });
  assert.strictEqual(r.stops[0].serviceMinutes, 10);
});

test('scheduleDay flags a store closed that weekday instead of hiding it', () => {
  const stops = [{ id: 'a', grade: 'B', lat: 9.93, lng: 78.12, closedDays: [0] }];
  const sun = R.scheduleDay(stops, MADURAI, { startTime: '09:30', weekday: 0 });
  const mon = R.scheduleDay(stops, MADURAI, { startTime: '09:30', weekday: 1 });
  assert.strictEqual(sun.stops.length, 1, 'the stop stays in the list');
  assert.ok(sun.stops[0].warnings.some(w => w.code === 'closed'));
  assert.strictEqual(mon.stops[0].warnings.length, 0);
});

test('arriving inside the lunch window pushes arrival to the end of it', () => {
  const stops = [{
    id: 'a', grade: 'C', lat: 9.9253, lng: 78.1199,   // essentially at the base
    lunchFrom: '13:00', lunchTo: '14:00'
  }];
  const r = R.scheduleDay(stops, MADURAI, { startTime: '13:10', budgetMinutes: 480 });
  assert.strictEqual(r.stops[0].arrival, '14:00');
  assert.ok(r.stops[0].warnings.some(w => w.code === 'lunch'));
  assert.ok(r.stops[0].waitMinutes > 0);

  const early = R.scheduleDay(stops, MADURAI, { startTime: '11:00' });
  assert.strictEqual(early.stops[0].waitMinutes, 0);
  assert.strictEqual(early.stops[0].warnings.length, 0);
});

test('overBy reports the overflow past the day budget', () => {
  const stops = Array.from({ length: 8 }, (_, i) => ({
    id: 's' + i, grade: 'A', lat: 9.9 + i * 0.05, lng: 78.1 + i * 0.05
  }));
  const tight = R.scheduleDay(stops, MADURAI, { startTime: '09:30', endAtBase: true, budgetMinutes: 120 });
  assert.ok(tight.overBy > 0);
  const loose = R.scheduleDay(stops, MADURAI, { startTime: '09:30', endAtBase: true, budgetMinutes: 1400 });
  assert.strictEqual(loose.overBy, 0);
});

test('endAtBase adds the return leg to the totals', () => {
  const stops = [{ id: 'a', grade: 'C', lat: 10.0, lng: 78.3 }];
  const open = R.scheduleDay(stops, MADURAI, { startTime: '09:00', endAtBase: false });
  const loop = R.scheduleDay(stops, MADURAI, { startTime: '09:00', endAtBase: true });
  assert.strictEqual(open.totals.returnKm, 0);
  assert.ok(loop.totals.returnKm > 0);
  assert.ok(loop.totals.km > open.totals.km);
});

test('an empty day schedules cleanly', () => {
  const r = R.scheduleDay([], MADURAI, { startTime: '09:30', endAtBase: true, budgetMinutes: 480 });
  assert.deepStrictEqual(r.stops, []);
  assert.strictEqual(r.totals.km, 0);
  assert.strictEqual(r.overBy, 0);
  assert.strictEqual(r.totals.end, '09:30');
});

test('clock helpers round-trip and mark the next day', () => {
  assert.strictEqual(R.parseTime('09:30'), 570);
  assert.strictEqual(R.fmtClock(570), '09:30');
  assert.strictEqual(R.fmtClock(1500), '01:00 +1d');
  assert.strictEqual(R.fmtDuration(95), '1h 35m');
  assert.strictEqual(R.fmtDuration(45), '45m');
});

test('splitAcrossDays sends each cluster to its nearest base, losing nobody', () => {
  const madurai = [
    { lat: 9.92, lng: 78.12 }, { lat: 9.94, lng: 78.14 }, { lat: 9.90, lng: 78.10 }
  ];
  const trichy = [
    { lat: 10.79, lng: 78.70 }, { lat: 10.81, lng: 78.69 }, { lat: 10.86, lng: 78.69 }
  ];
  const stops = [...madurai, ...trichy];
  const buckets = R.splitAcrossDays(stops, [MADURAI, { lat: 10.805, lng: 78.686 }]);

  const all = buckets.flat().sort((a, b) => a - b);
  assert.deepStrictEqual(all, [0, 1, 2, 3, 4, 5], 'every stop lands in exactly one day');
  assert.deepStrictEqual([...buckets[0]].sort(), [0, 1, 2]);
  assert.deepStrictEqual([...buckets[1]].sort(), [3, 4, 5]);
});

test('splitAcrossDays copes with fewer stops than days', () => {
  const buckets = R.splitAcrossDays(
    [{ lat: 9.92, lng: 78.12 }],
    [MADURAI, { lat: 10.8, lng: 78.7 }, { lat: 11.0, lng: 77.0 }]);
  assert.strictEqual(buckets.flat().length, 1);
  assert.strictEqual(buckets.length, 3);
});

test('kMeans is deterministic across runs', () => {
  const pts = [
    { lat: 9.92, lng: 78.12 }, { lat: 9.93, lng: 78.13 }, { lat: 9.91, lng: 78.11 },
    { lat: 10.79, lng: 78.70 }, { lat: 10.80, lng: 78.71 }, { lat: 10.81, lng: 78.69 }
  ];
  assert.deepStrictEqual(R.kMeans(pts, 2), R.kMeans(pts, 2));
});
