// Tests for the plan maths. Run: TZ=Europe/Copenhagen node --test tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { makePlan, clockTime } = createRequire(import.meta.url)('../plan.js');

const T0 = new Date(2026, 9, 15).getTime(); // "today" = 15 Oct 2026, local midnight
const at = (day, h, m) => T0 + day * 864e5 + (h * 60 + m) * 6e4; // day 0 = today, -1 = yesterday
let n = 0;
const nap = (d, h1, m1, h2, m2) => ({
  id: 'n' + n++,
  type: 'nap',
  start: at(d, h1, m1),
  end: h2 == null ? null : at(d, h2, m2),
});
const night = (d, h1, m1, h2, m2) => ({
  id: 'g' + n++,
  type: 'night',
  start: at(d, h1, m1),
  end: h2 == null ? null : at(d + 1, h2, m2),
});
const S = { targetNaps: 3, bedtime: '19:30' };
// a regular week: wake 06:30, naps 08:30-09:30, 12:00-13:30, 16:00-16:45, bed 19:30
function week(days = 7) {
  const E = [];
  for (let d = -days; d < 0; d++)
    E.push(night(d - 1, 19, 30, 6, 30), nap(d, 8, 30, 9, 30), nap(d, 12, 0, 13, 30), nap(d, 16, 0, 16, 45));
  E.push(night(-1, 19, 30, 6, 30));
  return E;
}
const starts = (p) => p.rows.filter((r) => !r.nodata).map((r) => clockTime(r.s));

test('no history: naps say "no data", nothing to notify', () => {
  const p = makePlan([], at(0, 9, 0), S);
  assert.equal(p.rows.length, 3);
  assert.ok(p.rows.every((r) => r.nodata));
  assert.equal(p.next, null);
  assert.equal(p.want, null);
  assert.equal(p.T, null);
});

test('a regular week reproduces the usual day', () => {
  const p = makePlan(week(), at(0, 7, 0), S);
  assert.deepEqual(starts(p), ['08:30', '12:00', '16:00']);
  assert.equal(clockTime(p.B), '19:30');
  assert.equal(p.next.label, 'Next nap');
  assert.equal(clockTime(p.next.t), '08:30');
  assert.equal(p.want.at, at(0, 8, 0)); // notification 30 min before
});

test('a late wake-up moves the naps after it (awake windows, not clock times)', () => {
  const E = week();
  E[E.length - 1] = night(-1, 19, 30, 7, 30); // woke an hour late
  assert.deepEqual(starts(makePlan(E, at(0, 8, 0), S)).slice(0, 2), ['09:30', '13:00']);
});

test('a long nap pushes the next one later', () => {
  const E = [...week(), nap(0, 8, 30, 10, 30)]; // nap 1 an hour longer than usual
  assert.equal(starts(makePlan(E, at(0, 10, 40), S))[1], '13:00');
});

test('awake windows never exceed her average awake window + 1 hour (v3.33)', () => {
  // each day: up 06:00, nap 11:00-12:00, nap 12:30-13:30, bed 19:30: windows 5h, 30m and 6h, average 3h 50m
  const E = [];
  for (let d = -7; d < 0; d++) E.push(night(d - 1, 19, 30, 6, 0), nap(d, 11, 0, 12, 0), nap(d, 12, 30, 13, 30));
  E.push(night(-1, 19, 30, 6, 0));
  const p = makePlan(E, at(0, 7, 0), { targetNaps: 2, bedtime: '19:30' });
  assert.equal(Math.round(p.mx), 4 * 60 + 50);
  assert.equal(clockTime(p.rows[0].s), '10:50', 'the usual 5h window capped at 4h 50m');
  // on 2 naps her windows get longer, and so does the limit: no squeeze towards the old 3h 30m
  const two = [];
  for (let d = -7; d < 0; d++) two.push(night(d - 1, 19, 0, 6, 0), nap(d, 9, 45, 11, 15), nap(d, 15, 0, 16, 0));
  two.push(night(-1, 19, 0, 6, 0));
  const q = makePlan(two, at(0, 7, 0), { targetNaps: 2, bedtime: '19:00' });
  assert.equal(Math.round(q.mx), 4 * 60 + 30, 'windows 3h 45m, 3h 45m and 3h: average 3h 30m + 1h');
  assert.equal(clockTime(q.rows[0].s), '09:45');
  assert.equal(clockTime(q.rows[1].s), '15:00', 'a 3h 45m window stays as it is');
  // nothing to go by yet: 3h 30m
  assert.equal(makePlan([], at(0, 7, 0), S).mx, 210);
});

test('bedtime stays within 60 minutes of the target when the naps allow it', () => {
  for (const bt of ['18:30', '19:30', '20:30']) {
    const p = makePlan(week(), at(0, 7, 0), { targetNaps: 3, bedtime: bt });
    const [h, m] = bt.split(':').map(Number);
    assert.ok(Math.abs(p.B - (h * 60 + m)) <= 60, bt + ' -> ' + clockTime(p.B));
  }
});

test('short naps today lengthen the remaining ones, never beyond 3h 20m', () => {
  const E = [...week(), nap(0, 8, 30, 8, 50), nap(0, 11, 0, 11, 20)];
  const r = makePlan(E, at(0, 11, 30), S).rows[2];
  assert.ok(r.add > 0);
  assert.ok(r.e - r.s <= 200);
});

test('recent days count more', () => {
  const E = week();
  E.splice(
    E.findIndex((e) => e.type === 'nap' && e.start === at(-1, 8, 30)),
    1,
    nap(-1, 7, 30, 8, 30),
  ); // yesterday nap 1 an hour earlier
  const s = makePlan(E, at(0, 7, 0), S).rows[0].s;
  assert.ok(s < 8 * 60 + 30 - 60 / 7, 'weighted more than a plain 1-in-7 average: ' + clockTime(s));
});

test('while asleep there is no next event to notify about', () => {
  const p = makePlan([...week(), nap(0, 8, 30, null)], at(0, 9, 0), S);
  assert.equal(p.run.type, 'nap');
  assert.equal(p.next, null);
  assert.equal(p.want, null);
});

test('night ring: expected length is the average of the last 8 nights, or 10h 30m without data', () => {
  const p = makePlan([...week(), night(0, 19, 30, null)], at(0, 22, 0), S);
  assert.equal(Math.round(p.avgN), 660); // 19:30 -> 06:30
  assert.equal(makePlan([night(0, 19, 30, null)], at(0, 22, 0), S).avgN, 630);
});

test('the result only depends on the inputs', () => {
  const E = week(),
    a = JSON.stringify(makePlan(E, at(0, 10, 0), S)),
    b = JSON.stringify(makePlan(E, at(0, 10, 0), S));
  assert.equal(a, b);
});

test('predFor: what a starting nap or night was predicted to be', async () => {
  const { predFor } = createRequire(import.meta.url)('../plan.js');
  const p = makePlan(week(), at(0, 8, 25), S);
  assert.deepEqual(predFor(p, 'nap'), { s: at(0, 8, 30), len: 60, n: 1 });
  const q = makePlan([...week(), nap(0, 8, 30, 9, 30), nap(0, 12, 0, 13, 30), nap(0, 16, 0, 16, 45)], at(0, 19, 20), S);
  const pn = predFor(q, 'night');
  assert.equal(pn.len, 670, 'from now (19:20) to her usual wake-up, 06:30');
  assert.ok(Math.abs(pn.s - at(0, 19, 30)) <= 30 * 6e4);
  // the expected night runs from the real bedtime to her usual wake-up: an early bedtime gives a longer night
  assert.equal(predFor(q, 'night', at(0, 18, 30)).len, 720);
  assert.equal(predFor(q, 'night', at(0, 20, 30)).len, 600);
  assert.equal(predFor(makePlan([], at(0, 9, 0), S), 'nap'), null); // no data, no prediction
});

test('past the target the plan counts from now', () => {
  const p = makePlan([...week(), nap(0, 8, 30, 10, 30), nap(0, 12, 0, 14, 0), nap(0, 16, 0, null)], at(0, 17, 0), S);
  assert.equal(p.rows[2].e, 17 * 60);
});

test('predBefore: an entry filled in later gets the same prediction as one started live', async () => {
  const { predBefore, predFor } = createRequire(import.meta.url)('../plan.js');
  const live = predFor(makePlan(week(), at(0, 8, 40), S), 'nap'); // Start pressed at 08:40
  const later = [...week(), nap(0, 8, 40, 9, 40), nap(0, 12, 5, null)]; // filled in at 12:30, with a later nap logged too
  const e = later.find((x) => x.start === at(0, 8, 40));
  assert.deepEqual(predBefore(later, e, S), live);
});

test('a nap number with no data is planned like a bridge nap, so bedtime is still estimated', () => {
  const p = makePlan(week(), at(0, 7, 0), { targetNaps: 4, bedtime: '19:30' });
  const r4 = p.rows[3];
  assert.ok(!r4.nodata);
  assert.equal(r4.from, 3);
  assert.notEqual(p.B, null);
  assert.ok(r4.e - r4.s <= 45);
  assert.ok(Math.abs(p.B - (19 * 60 + 30)) <= 30); // short, and bedtime stays near its target
});

test('catch-up stretches a nap to at most 1.5× its usual length; the rest may become an extra nap', () => {
  // two very short naps: the usual 45m nap 3 can only grow to ~68m
  const p = makePlan([...week(), nap(0, 8, 30, 8, 50), nap(0, 12, 0, 12, 20)], at(0, 12, 30), S);
  const r3 = p.rows[2];
  assert.ok(r3.e - r3.s <= 45 * 1.5 + 0.5, 'nap 3 is ' + (r3.e - r3.s));
  const x = p.rows.find((r) => r.extra);
  if (x) {
    assert.ok(x.e - x.s >= 30 && x.e - x.s <= 45);
    assert.ok(x.s > p.rows[2].e);
  }
});

test('no extra nap on a normal day', () => {
  assert.equal(
    makePlan(week(), at(0, 7, 0), S).rows.some((r) => r.extra),
    false,
  );
});

test("extraNaps adds a nap to today's plan and the remaining naps are re-sized", () => {
  const E = [...week(), nap(0, 8, 30, 8, 50), nap(0, 12, 0, 12, 20)],
    t = at(0, 12, 30);
  const base = makePlan(E, t, S),
    more = makePlan(E, t, { ...S, extraNaps: 1 });
  assert.equal(more.rows.filter((r) => !r.a && !r.extra).length, base.rows.filter((r) => !r.a && !r.extra).length + 1);
  assert.ok(more.rows[2].e - more.rows[2].s <= base.rows[2].e - base.rows[2].s); // nap 3 is not longer (here both hit the 1.5x cap)
  const E2 = [...week(), nap(0, 8, 30, 9, 20), nap(0, 12, 0, 13, 10)],
    a2 = makePlan(E2, at(0, 13, 20), S),
    b2 = makePlan(E2, at(0, 13, 20), { ...S, extraNaps: 1 });
  assert.ok(b2.rows[2].e - b2.rows[2].s < a2.rows[2].e - a2.rows[2].s); // below the cap, nap 3 gets shorter
});

test('with an added nap, the awake windows shrink so the next nap also comes earlier', () => {
  const E = [...week(), nap(0, 8, 30, 8, 50), nap(0, 12, 0, 12, 20)],
    t = at(0, 12, 30);
  const three = makePlan(E, t, S),
    four = makePlan(E, t, { ...S, extraNaps: 1 });
  assert.ok(
    four.rows[2].s < three.rows[2].s,
    'nap 3 at ' + clockTime(four.rows[2].s) + ' vs ' + clockTime(three.rows[2].s),
  );
  const w = [four.rows[2].s - four.rows[1].e, four.rows[3].s - four.rows[2].e, four.B - four.rows[3].e];
  assert.ok(Math.max(...w) - Math.min(...w) <= 1, 'windows ' + w.map(Math.round)); // evenly spread
});

test('a 4th nap in progress beyond her usual naps is a bridge nap: target at most 45 min', () => {
  const E = [...week(), nap(0, 8, 30, 8, 50), nap(0, 12, 0, 12, 20), nap(0, 14, 30, 15, 10), nap(0, 17, 0, null)];
  const p = makePlan(E, at(0, 17, 10), { ...S, extraNaps: 1 });
  assert.ok(p.cur.len <= 45, 'target ' + p.cur.len);
  assert.ok(p.B <= 19 * 60 + 45, 'bedtime ' + clockTime(p.B)); // no late bedtime after a bridge nap
});

test('an added nap is a bridge nap even when there is data for that nap number', () => {
  // a week with 4 naps a day, target set to 3, a 4th nap in progress late in the afternoon
  const W = [];
  for (let d = -7; d < 0; d++)
    W.push(
      night(d - 1, 19, 30, 6, 30),
      nap(d, 8, 30, 9, 30),
      nap(d, 12, 0, 13, 0),
      nap(d, 15, 0, 16, 0),
      nap(d, 17, 0, 17, 40),
    );
  W.push(night(-1, 19, 30, 6, 30));
  const p = makePlan(
    [...W, nap(0, 8, 30, 8, 50), nap(0, 12, 0, 12, 20), nap(0, 15, 0, 15, 30), nap(0, 17, 0, null)],
    at(0, 17, 10),
    { ...S, extraNaps: 1 },
  );
  assert.ok(p.cur.len <= 45, 'target ' + p.cur.len);
  assert.ok(p.B <= 19 * 60 + 45, 'bedtime ' + clockTime(p.B));
});

test('dailyStats: per-day wake-up, naps, bedtime, night length and awake time', async () => {
  const { dailyStats } = createRequire(import.meta.url)('../plan.js');
  const st = dailyStats(week(), T0, 7),
    d = st[st.length - 1]; // yesterday
  assert.equal(st.length, 7);
  assert.equal(d.wake, 6 * 60 + 30);
  assert.equal(d.bed, 19 * 60 + 30);
  assert.deepEqual(
    d.naps.map((n) => n.len),
    [60, 90, 45],
  );
  assert.equal(d.napSum, 195);
  assert.equal(d.night, 11 * 60);
  assert.equal(d.awake, 13 * 60 - 195);
  assert.equal(
    dailyStats([], T0, 3).every((x) => x.wake == null && x.napSum == null),
    true,
  );
});

test('a suggested extra nap is not counted until added: countdown to bedtime, bedtime planned without it', () => {
  // like 18 Oct: up 05:57, three naps done by 15:35 with ~35 min of nap time still missing
  const E = [
      ...week().slice(0, -1),
      night(-1, 19, 30, 5, 57),
      nap(0, 7, 58, 8, 41),
      nap(0, 10, 57, 12, 19),
      nap(0, 15, 0, 15, 35),
    ],
    t = at(0, 16, 8);
  const p = makePlan(E, t, S),
    x = p.rows.find((r) => r.extra);
  assert.ok(x, 'an extra nap is suggested');
  assert.equal(p.next.label, 'Bedtime');
  assert.equal(p.next.t, p.B);
  assert.ok(p.B <= 15 * 60 + 35 + 210, 'bedtime respects the 3h 30m awake limit: ' + clockTime(p.B)); // no nap after 15:35
  const q = makePlan(E, t, { ...S, extraNaps: 1 }); // once added
  assert.equal(q.next.label, 'Next nap');
  assert.ok(q.B > p.B, 'bedtime moves later with the added nap');
});

// Naps balance each other (v3.19): her usual lengths in week() are nap 1 60 min, nap 2 90 min, nap 3 45 min (195 a day).
test('after long naps the naps still to come get shorter, never below 60% of usual', () => {
  const plan = (firstLen) => makePlan([...week(), nap(0, 8, 30, 8, 30 + firstLen)], at(0, 11, 0), S);
  // first nap 90 min (30 over): 30 min too much for the day, taken off naps 2 and 3 in proportion (20 + 10)
  let p = plan(90);
  const [n2, n3] = p.rows.filter((r) => !r.a);
  assert.deepEqual([Math.round(n2.e - n2.s), Math.round(n3.e - n3.s)], [70, 35]);
  assert.deepEqual([Math.round(n2.add), Math.round(n3.add)], [-20, -10]);
  // first nap 130 min: the cut stops at 60% of each usual length
  p = plan(130);
  const [m2, m3] = p.rows.filter((r) => !r.a);
  assert.deepEqual([Math.round(m2.e - m2.s), Math.round(m3.e - m3.s)], [54, 27]);
  // a usual first nap changes nothing
  p = plan(60);
  assert.deepEqual(
    p.rows.filter((r) => !r.a).map((r) => [Math.round(r.e - r.s), Math.round(r.add)]),
    [
      [90, 0],
      [45, 0],
    ],
  );
});

test('planErrors: minutes off per day, absolute, for nap start, nap length, bedtime and wake-up', () => {
  const { planErrors } = createRequire(import.meta.url)('../plan.js');
  const p = (e, s, len) => ({ ...e, pred: { s, len } });
  const E = [
    p(nap(-1, 8, 20, 9, 20), at(-1, 8, 40), 60), // started 20 min early, length exact
    p(nap(-1, 12, 20, 13, 50), at(-1, 12, 0), 70), // 20 min late (must not cancel the −20), 20 min long
    p(night(-1, 19, 40, 6, 0), at(-1, 19, 30), 600), // bedtime 10 late; night 620 min vs 600 expected: wake-up 20 off
    p(nap(-2, 9, 0, 10, 0), at(-2, 9, 30), 60), // the day before: 30 off, exact length
    nap(-3, 9, 0, 10, 0), // no prediction: not counted
    p(nap(0, 9, 0, null), at(0, 9, 0), 60), // today, still running: not counted
  ];
  const { days, totals } = planErrors(E, T0, 3);
  assert.deepEqual(
    days.map((d) => [new Date(d.day).getDate(), d.napStart, d.napLength, d.bedtime, d.wakeUp]),
    [
      [12, null, null, null, null],
      [13, 30, 0, null, null],
      [14, 20, 10, 10, null],
    ],
  );
  // the wake-up belongs to the morning she woke up, which is today (not in the 3 full days before today)
  assert.deepEqual(totals, {
    napStart: { off: 70 / 3, n: 3 },
    napLength: { off: 20 / 3, n: 3 },
    bedtime: { off: 10, n: 1 },
    wakeUp: null,
  });
  assert.equal(planErrors(E, T0 + 864e5, 3).totals.wakeUp.off, 20, 'counted the next day, on the morning she woke');
  assert.deepEqual(planErrors([], T0, 7).totals, { napStart: null, napLength: null, bedtime: null, wakeUp: null });
});

test('expected night: to her usual wake-up time, whatever time she goes down', () => {
  // mornings at 06:00, 06:30 and 07:00 in the last week: usual wake-up 06:30
  const E = [night(-3, 19, 30, 6, 0), night(-2, 19, 30, 6, 30), night(-1, 19, 30, 7, 0)];
  const early = makePlan([...E, night(0, 18, 30, null, null)], at(0, 22, 0), S);
  assert.equal(early.uw, 6 * 60 + 30);
  assert.equal(Math.round(early.avgN), 12 * 60, 'down at 18:30: 12 hours to 06:30');
  const late = makePlan([...E, night(0, 20, 45, null, null)], at(0, 22, 0), S);
  assert.equal(Math.round(late.avgN), 9 * 60 + 45);
  // outside 6-14 hours (a night started at 03:00): the average night instead
  const odd = makePlan([...E, night(1, 3, 0, null, null)], at(1, 3, 30), S);
  assert.equal(Math.round(odd.avgN), 11 * 60);
  // no mornings logged yet: the usual 10h 30m
  assert.equal(Math.round(makePlan([night(0, 19, 30, null, null)], at(0, 21, 0), S).avgN), 630);
});

test('expected night across the autumn clock change: the usual wake-up minute on the clock', async () => {
  const { expectedWakeAfter } = createRequire(import.meta.url)('../plan.js');
  const bed = new Date(2026, 9, 24, 19, 30).getTime(); // the clocks go back during this night
  assert.equal(expectedWakeAfter(6 * 60 + 30, bed), new Date(2026, 9, 25, 6, 30).getTime());
  assert.equal((expectedWakeAfter(390, bed) - bed) / 6e4, 12 * 60, '11 hours on the clock, 12 real hours');
  assert.equal(expectedWakeAfter(null, bed), null);
});

// v3.32: the app only predicts, and nothing new is known while she sleeps, so a nap in progress keeps the length the
// plan gave it a minute before it started: the same number as its PLAN line. Her usual naps in week(): 60, 90, 45 min.
test('nap in progress: keeps the length its PLAN line shows, and the plan after it follows', () => {
  const { predBefore } = createRequire(import.meta.url)('../plan.js');
  const days = {
    'a usual first nap': [...week(), nap(0, 8, 30, null)],
    'a second nap after a short first one': [...week(), nap(0, 8, 30, 9, 0), nap(0, 12, 0, null)],
    'a second nap after a long first one': [...week(), nap(0, 8, 30, 10, 10), nap(0, 12, 0, null)],
    'the last nap after two long ones': [...week(), nap(0, 8, 30, 10, 30), nap(0, 12, 0, 14, 0), nap(0, 16, 0, null)],
    'the last nap after two short ones': [...week(), nap(0, 8, 30, 9, 0), nap(0, 12, 0, 12, 30), nap(0, 16, 0, null)],
    'like 9 Dec: a very long first nap': [
      ...week().slice(0, -1),
      night(-1, 19, 30, 5, 30),
      nap(0, 6, 45, 8, 25),
      nap(0, 10, 37, 11, 35),
      nap(0, 14, 21, null),
    ],
  };
  for (const [what, E] of Object.entries(days)) {
    const running = E.find((e) => e.type === 'nap' && !e.end),
      start = Math.round((running.start - at(0, 0, 0)) / 6e4);
    for (const later of [10, 40]) {
      const p = makePlan(E, running.start + later * 6e4, S),
        plan = predBefore(E, running, S);
      assert.equal(p.cur.len, plan.len, `${what}, ${later} min in: expected length = the PLAN line`);
      assert.equal(p.cur.end, start + plan.len, what);
      const row = p.rows.find((r) => r.a === running);
      // its row ends there too, or at "now" once she has slept past it
      assert.equal(row.e, Math.max(start + plan.len, start + later), what);
    }
  }
  // the plan before the nap already balances the day: a short last nap after long ones, a longer one after short ones
  const len = (E) => makePlan(E, E.at(-1).start + 6e4, S).cur.len;
  assert.ok(len(days['the last nap after two long ones']) < 45);
  assert.ok(len(days['the last nap after two short ones']) > 45);
  assert.equal(len(days['a usual first nap']), 60);
  // no data at all: no plan, no expected length
  assert.equal(makePlan([nap(0, 8, 30, null)], at(0, 8, 40), S).cur, null);
});

test('one nap fewer today (extraNaps -1, v3.33): the rest of the day is planned with one nap less', () => {
  const E = [...week(), nap(0, 8, 30, 9, 15)],
    t = at(0, 9, 30);
  const base = makePlan(E, t, S),
    fewer = makePlan(E, t, { ...S, extraNaps: -1 }),
    planned = (p) => p.rows.filter((r) => !r.a && !r.extra);
  assert.equal(planned(base).length, 2);
  assert.equal(planned(fewer).length, 1);
  assert.ok(!fewer.rows.some((r) => r.extra), 'no extra nap suggested on a day a nap was taken out');
  // the one nap left may be longer: the day's nap time is shared over fewer naps
  assert.ok(planned(fewer)[0].e - planned(fewer)[0].s >= planned(base)[0].e - planned(base)[0].s);
  // never fewer than the naps she already had
  const none = makePlan(E, t, { ...S, extraNaps: -5 });
  assert.equal(planned(none).length, 0);
  assert.equal(none.rows.filter((r) => r.a).length, 1);
  assert.ok(none.B != null, 'bedtime is still planned');
});

test('nightByBedtime: nights grouped by half hour of bedtime, with their average length and wake-up (v3.34)', () => {
  const { nightByBedtime } = createRequire(import.meta.url)('../plan.js');
  const d = (bedH, bedM, night) => ({ bed: bedH * 60 + bedM, night });
  const g = nightByBedtime([
    d(19, 40, 630), // 19:40 -> 06:10
    d(19, 50, 620), // 19:50 -> 06:10
    d(20, 10, 600), // 20:10 -> 06:10
    d(20, 40, 560), // 20:40 -> 06:00
    { bed: 20 * 60, night: null }, // night not finished
    { bed: null, night: 600 }, // no bedtime (an unusual day)
  ]);
  assert.deepEqual(
    g.map((x) => [clockTime(x.from), clockTime(x.to), x.n, x.night, clockTime(x.wake)]),
    [
      ['19:30', '20:00', 2, 625, '06:10'],
      ['20:00', '20:30', 1, 600, '06:10'],
      ['20:30', '21:00', 1, 560, '06:00'],
    ],
  );
  assert.deepEqual(nightByBedtime([]), []);
});

test("ratingCounts: the period's rated nights by bad / okay / good, unusual days left out (v3.35)", () => {
  const { ratingCounts } = createRequire(import.meta.url)('../plan.js');
  const N = (d, h, rating, id = 'n' + d + h) => ({
    id,
    type: 'night',
    start: at(d, h, 0),
    end: at(d + 1, 6, 0),
    rating,
  });
  const E = [N(-4, 19, 1), N(-3, 19, 3), N(-3, 21, 2), N(-2, 19, 3), N(-1, 19, 7), N(-5, 19, 3), nap(-2, 9, 0, 10, 0)];
  const days = [-4, -3, -2, -1].map((d) => ({ day: at(d, 0, 0), odd: d === -2 }));
  // day -3 has two nights: the later one counts; day -2 is unusual; day -1 has a broken rating; day -5 is outside
  assert.deepEqual(ratingCounts(E, days), [1, 1, 0]);
  assert.deepEqual(ratingCounts([], days), [0, 0, 0]);
});

test('a finished night shorter than 4 hours is a mis-tap, not a night (v3.36)', () => {
  // a normal week: bed 19:00, up 06:00; then tonight: bed 18:30, Wake up tapped by mistake at 20:50, a night started
  // and stopped twice, and the real night logged again from 18:45 (running)
  const E = [];
  for (let d = -7; d < 0; d++) E.push(night(d - 1, 19, 0, 6, 0), nap(d, 9, 0, 10, 0), nap(d, 13, 0, 14, 0));
  E.push(night(-1, 19, 0, 6, 0), nap(0, 9, 0, 10, 0), nap(0, 13, 0, 14, 0));
  E.push(
    { id: 'mis1', type: 'night', start: at(0, 18, 30), end: at(0, 20, 50) },
    { id: 'mis2', type: 'night', start: at(0, 20, 50), end: at(0, 20, 50) + 13e3 },
    { id: 'mis3', type: 'night', start: at(0, 20, 50) + 15e3, end: at(0, 20, 50) + 16e3 },
    { id: 'real', type: 'night', start: at(0, 18, 45), end: null },
  );
  const p = makePlan(E, at(0, 20, 55), { targetNaps: 2, bedtime: '19:00' });
  assert.equal(clockTime(p.uw), '06:00', 'usual wake-up from real mornings only');
  assert.equal(Math.round(p.avgN), 11 * 60 + 15, 'tonight: 18:45 to 06:00');
  const { dailyStats } = createRequire(import.meta.url)('../plan.js');
  const s = dailyStats(E, at(1, 0, 0), 1)[0];
  assert.equal(clockTime(s.bed), '18:45', 'Statistics: the real bedtime');
  assert.equal(s.wake, 6 * 60);
});
