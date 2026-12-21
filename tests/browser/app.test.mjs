// Browser tests: the real app in a mobile-emulated Chromium (Pixel 7; one iPhone check), with a fixed clock, the
// Firebase SDK replaced by a fake Firestore (tests/browser/fake-firebase.js) and no network. They cover logging naps
// and nights, editing and deleting, the plan screen, settings, sharing between two phones, export and import,
// History, Statistics, notifications and offline use.
// Every test also fails on any console error, page error or Content-Security-Policy violation.
// Run: npm run test:browser   (TZ=Europe/Copenhagen node --test --test-concurrency=1 tests/browser/*.test.mjs)
// All data is made up.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import nodeFs from 'node:fs';
import {
  startServer,
  openPhone,
  FakeFirestore,
  madeUpHistory,
  at,
  until,
  closeBrowser,
  H,
  MIN,
  DAY,
} from './harness.mjs';

const D0 = new Date(2026, 9, 14).getTime(); // "today": Wednesday 14 Oct 2026, local midnight (Copenhagen)
const S3 = Object.freeze({ targetNaps: 3, bedtime: '19:30' }); // frozen: tests must never change it
const FAMILY = 'made-up test family code';
let srv;
const phones = [];
async function phone(opts) {
  const p = await openPhone(srv.base, opts);
  phones.push(p);
  return p;
}
before(async () => (srv = await startServer()));
after(async () => {
  await closeBrowser();
  srv.server.close();
});
// every test ends by checking its phones had no errors, then closes them
async function done() {
  for (const p of phones.splice(0)) {
    const problems = p.problems.slice();
    await p.close();
    assert.deepEqual(problems, [], 'console errors, page errors or CSP violations');
  }
}
// the real flow: Settings > Import data opens the file picker
async function importFile(p, file) {
  const [chooser] = await Promise.all([p.page.waitForEvent('filechooser'), p.page.click('#bkimp')]);
  await chooser.setFiles(file);
}
const lines = (s) =>
  s
    .replace(/\u00a0/g, ' ')
    .split('\n')
    .map((x) => x.trim())
    .filter(Boolean);

test('first run: empty app, local only', async () => {
  const p = await phone({ now: at(D0, 0, 9, 0) });
  assert.match(await p.text('#hero'), /No entries yet/);
  assert.equal(await p.text('#sync'), 'local only');
  assert.match(await p.text('#ver'), /^v\d+\.\d+$/);
  assert.deepEqual(lines(await p.text('#nowbtns')), ['💤', 'Start nap', 'Start night']);
  await done();
});

test('logging a nap and a night with the buttons', async () => {
  const p = await phone({ now: at(D0, 0, 12, 0), storage: { settings: S3 } });
  await p.page.getByRole('button', { name: 'Start nap' }).click();
  assert.match(await p.text('#hero'), /Asleep for/);
  assert.equal(await p.text('#nowbtns'), 'End nap');
  await p.setTime(at(D0, 0, 12, 45));
  await p.page.getByRole('button', { name: 'End nap' }).click();
  assert.match(await p.row('Nap 1').innerText(), /12:00–12:45\s+45m/);
  let E = await p.storage('entries');
  assert.equal(E.length, 1);
  assert.deepEqual([E[0].type, E[0].start, E[0].end], ['nap', at(D0, 0, 12, 0), at(D0, 0, 12, 45)]);

  await p.setTime(at(D0, 0, 19, 40));
  await p.page.getByRole('button', { name: 'Start night' }).click();
  assert.equal(await p.text('#plantitle'), 'Tonight');
  assert.equal(await p.text('#nowbtns'), 'Wake up');
  assert.match(await p.text('#hero'), /Asleep for/);
  await p.setTime(at(D0, 1, 6, 15));
  await p.page.getByRole('button', { name: 'Wake up' }).click();
  E = await p.storage('entries');
  const night = E.find((e) => e.type === 'night');
  assert.deepEqual([night.start, night.end], [at(D0, 0, 19, 40), at(D0, 1, 6, 15)]);
  assert.match(await p.row('Wake-up').innerText(), /06:15/);
  assert.equal(await p.text('#plantitle'), "Today's plan");
  await done();
});

test('the plan screen from a week of history', async () => {
  const p = await phone({ now: at(D0, 0, 7, 30), storage: { entries: madeUpHistory(D0, 10), settings: S3 } });
  assert.deepEqual(lines(await p.text('#plan')), [
    'Wake-up',
    '06:30',
    'night 11h 00m',
    'Nap 1',
    '~08:30–09:30  1h 00m',
    'awake 2h 00m first',
    'Nap 2',
    '~12:00–13:20  1h 20m',
    'awake 2h 30m first',
    'Nap 3',
    '~16:00–16:40  40m',
    'awake 2h 40m first',
    'Bedtime',
    '~19:34',
    'target 19:30 (+4m) · awake 2h 54m',
  ]);
  const hero = lines(await p.text('#hero'));
  assert.ok(hero.includes('Next nap in') && hero.includes('1h 00m') && hero.includes('at ~08:30'), hero.join(' | '));
  assert.ok(hero.includes('Awake for 1h 00m') && hero.includes('since 06:30, after night sleep'));
  assert.equal(await p.text('#sub2'), 'Nap time today: 0m of about 3h 00m');
  assert.deepEqual(lines(await p.text('#planfoot')), ['Based on the past 7 days', 'Tap a row to edit']);
  // the ring: three suggested naps, sun and moon; tapping the moon logs bedtime
  assert.equal(await p.page.locator('#hero svg text', { hasText: '💤' }).count(), 3);
  await p.page.locator('#hero svg g.hit:has(circle[r="19"])').last().dispatchEvent('click'); // the moon
  assert.equal(await p.text('#dt'), 'Log bedtime');
  await p.page.click('#ecancel');
  await done();
});

test('adding and removing an extra nap', async () => {
  const p = await phone({ now: at(D0, 0, 7, 30), storage: { entries: madeUpHistory(D0, 10), settings: S3 } });
  assert.equal(await p.page.locator('#xless').innerText(), '− One nap fewer today');
  await p.page.getByRole('button', { name: '＋ Add extra nap' }).click();
  assert.equal(await p.row('Nap 4').count(), 1);
  assert.match(await p.row('Nap 4').innerText(), /no nap 4 lately|~\d\d:\d\d/);
  assert.equal(await p.page.locator('#xless').innerText(), '− Remove extra nap');
  assert.deepEqual((await p.storage('extra')).n, 1);
  await p.page.getByRole('button', { name: '− Remove extra nap' }).click();
  assert.equal(await p.row('Nap 4').count(), 0);
  await done();
});

test('one nap fewer today, and adding it back (v3.33)', async () => {
  const p = await phone({ now: at(D0, 0, 7, 30), storage: { entries: madeUpHistory(D0, 10), settings: S3 } });
  assert.equal(await p.row('Nap 3').count(), 1);
  await p.page.getByRole('button', { name: '− One nap fewer today' }).click();
  assert.equal(await p.row('Nap 3').count(), 0);
  assert.equal(await p.row('Nap 2').count(), 1);
  assert.deepEqual((await p.storage('extra')).n, -1);
  await p.page.getByRole('button', { name: '− One nap fewer today' }).click(); // again: only one nap left
  assert.equal(await p.row('Nap 2').count(), 0);
  await p.page.getByRole('button', { name: '− One nap fewer today' }).click(); // and none
  assert.equal(await p.row('Nap 1').count(), 0);
  assert.equal(await p.page.locator('#xless').isVisible(), false, 'nothing left to take out');
  for (let i = 0; i < 3; i++) await p.page.getByRole('button', { name: '＋ Add the nap back' }).click();
  assert.equal(await p.row('Nap 3').count(), 1);
  assert.equal(await p.page.locator('#xbtn').innerText(), '＋ Add extra nap');
  await done();
});

test('editing and deleting a nap, typed times, refusals', async () => {
  const E = [...madeUpHistory(D0, 10), { id: 'today1', type: 'nap', start: at(D0, 0, 8, 40), end: at(D0, 0, 9, 25) }];
  const p = await phone({ now: at(D0, 0, 11, 0), storage: { entries: E, settings: S3 } });
  await p.row('Nap 1').click();
  assert.equal(await p.text('#dt'), 'Nap · 10-14');
  assert.deepEqual([await p.text('#esl'), await p.text('#eel')], ['Start', 'End']);
  assert.deepEqual([await p.page.inputValue('#es'), await p.page.inputValue('#ee')], ['08:40', '09:25']);
  assert.equal(
    await p.page.evaluate(() => document.activeElement?.tagName),
    'H2',
    'no time field focused (no keyboard)',
  );
  await p.page.fill('#ee', '935'); // typed without a colon
  await p.page.locator('#ee').blur();
  assert.equal(await p.page.inputValue('#ee'), '09:35');
  await p.page.click('#esave');
  assert.match(await p.row('Nap 1').innerText(), /08:40–09:35\s+55m/);
  assert.equal((await p.storage('entries')).find((e) => e.id === 'today1').end, at(D0, 0, 9, 35));

  // a time in the future and a nonsense time are refused, nothing changes
  await p.row('Nap 1').click();
  await p.page.fill('#ee', '23:00');
  await p.page.click('#esave');
  assert.match(p.dialogs.at(-1).message, /still in the future/);
  await p.page.fill('#ee', '99');
  await p.page.click('#esave');
  assert.match(p.dialogs.at(-1).message, /hours and minutes/);
  await p.page.click('#ecancel');
  assert.equal((await p.storage('entries')).find((e) => e.id === 'today1').end, at(D0, 0, 9, 35));

  // delete: cancelled once, then confirmed
  await p.row('Nap 1').click();
  p.answers.push(false);
  await p.page.click('#edel');
  assert.equal((await p.storage('entries')).filter((e) => e.id === 'today1').length, 1);
  await p.page.click('#edel');
  assert.match(p.dialogs.at(-1).message, /Delete this entry/);
  assert.equal((await p.storage('entries')).filter((e) => e.id === 'today1').length, 0);
  assert.match(await p.row('Nap 1').innerText(), /^~/m);
  await done();
});

test('logging a nap by hand and a night across midnight in History', async () => {
  const p = await phone({ now: at(D0, 0, 10, 0), storage: { entries: madeUpHistory(D0, 3), settings: S3 } });
  await p.page.getByRole('button', { name: '＋ Log a nap' }).click();
  assert.equal(await p.text('#dt'), 'Add extra nap');
  await p.page.fill('#es', '8:05');
  await p.page.fill('#ee', '0850');
  await p.page.click('#esave');
  assert.match(await p.row('Nap 1').innerText(), /08:05–08:50/);
  const saved = (await p.storage('entries')).find((e) => e.start === at(D0, 0, 8, 5));
  assert.ok(saved && saved.end === at(D0, 0, 8, 50) && /^[\w-]+$/.test(saved.id));

  await p.page.click('#t-hist');
  await p.page.locator('#cal button', { hasText: /^8$/ }).click(); // Thu 8 Oct: nothing logged
  assert.match(await p.text('#day'), /Nothing logged for this day/);
  await p.page.getByRole('button', { name: '＋ Log bedtime' }).click();
  assert.deepEqual(
    [await p.text('#dt'), await p.text('#esl'), await p.text('#eel')],
    ['Log bedtime · 10-08', 'Bedtime', 'Wake-up'],
  );
  await p.page.fill('#es', '19:45');
  await p.page.fill('#ee', '06:20');
  await p.page.click('#esave');
  const n = (await p.storage('entries')).find((e) => e.type === 'night' && e.start === at(D0, -6, 19, 45));
  assert.equal(n.end, at(D0, -5, 6, 20), 'the wake-up is the next morning');
  assert.match(await p.text('#day'), /Bedtime\s+19:45/);
  await done();
});

test('an unlogged wake-up can be set from the plan and the ring', async () => {
  const E = [
    ...madeUpHistory(D0, 10, { noLastNight: true }),
    { id: 'td1', type: 'nap', start: at(D0, 0, 6, 40), end: at(D0, 0, 7, 28) },
  ];
  const p = await phone({ now: at(D0, 0, 7, 54), storage: { entries: E, settings: S3 } });
  assert.match(await p.row('Wake-up').innerText(), /~\d\d:\d\d\s+not logged · tap to set/);
  await p.row('Wake-up').click();
  assert.equal(await p.text('#dt'), 'Last night · bedtime and wake-up');
  assert.deepEqual([await p.page.inputValue('#es'), await p.page.inputValue('#ee')], ['19:30', '']);
  await p.page.fill('#ee', '05:40');
  await p.page.click('#esave');
  assert.match((await p.row('Wake-up').innerText()).replace(/\s+/g, ' '), /^Wake-up 05:40 PLAN/);
  const n = (await p.storage('entries')).find((e) => e.type === 'night' && e.end >= D0);
  assert.deepEqual([n.start, n.end], [at(D0, -1, 19, 30), at(D0, 0, 5, 40)]);
  // the sun on the ring now edits that night
  await p.page.locator('#hero svg g.hit:has(circle[r="19"])').first().dispatchEvent('click'); // the sun
  assert.deepEqual([await p.text('#dt'), await p.page.inputValue('#ee')], ['Night sleep · 10-13', '05:40']);
  await done();
});

test('settings: targets, typed bedtime, family code hidden until Show', async () => {
  const p = await phone({ now: at(D0, 0, 7, 30), storage: { entries: madeUpHistory(D0, 10), settings: S3 } });
  await p.page.click('#cog');
  assert.equal(await p.page.locator('#sdlg').evaluate((d) => d.open), true);
  assert.deepEqual([await p.page.inputValue('#sn'), await p.page.inputValue('#sb')], ['3', '19:30']);
  assert.equal(await p.page.locator('#sf').getAttribute('class'), 'masked');
  await p.page.click('#sfshow');
  assert.equal(await p.page.locator('#sf').getAttribute('class'), '');
  assert.equal(await p.text('#sfshow'), 'Hide');
  await p.page.fill('#sn', '4');
  await p.page.fill('#sb', '2000');
  await p.page.click('#ssave');
  assert.deepEqual(await p.storage('settings'), { targetNaps: 4, bedtime: '20:00' });
  assert.equal(await p.page.locator('#sdlg').evaluate((d) => d.open), false);
  assert.equal(await p.row('Nap 4').count(), 1);
  assert.match(await p.row('Bedtime').innerText(), /target 20:00/);
  // the sync chip opens settings too; Cancel and tapping outside close it
  await p.page.click('#sync');
  await p.page.click('#scancel');
  assert.equal(await p.page.locator('#sdlg').evaluate((d) => d.open), false);
  await done();
});

test("sharing: two phones see each other's naps, settings and extra naps", async () => {
  const fs = new FakeFirestore();
  fs.seedEntries(FAMILY, madeUpHistory(D0, 10));
  fs.seedDoc('families/' + FAMILY, { settings: S3 });
  // note: saving Settings writes this phone's targets to the family, so phone A starts with the same ones
  const a = await phone({ fs, now: at(D0, 0, 8, 30), storage: { settings: S3 } });
  const b = await phone({ fs, now: at(D0, 0, 8, 30), device: 'Pixel 7' });
  // phone A joins with the family code in Settings; phone B already has it
  await a.page.click('#cog');
  await a.page.fill('#sf', FAMILY);
  await a.page.click('#ssave');
  await b.page.evaluate((f) => localStorage.setItem('nap-log.family', JSON.stringify(f)), FAMILY);
  await b.page.reload();
  for (const p of [a, b]) await until(async () => (await p.text('#sync')) === 'shared', { what: 'shared' });
  await until(async () => /06:30/.test(await b.row('Wake-up').innerText()), { what: 'B has the history' });

  await a.page.getByRole('button', { name: 'Start nap' }).click();
  await until(async () => (await b.text('#nowbtns')) === 'End nap', { what: 'B sees the nap' });
  await b.setTime(at(D0, 0, 9, 20));
  await a.setTime(at(D0, 0, 9, 20));
  await b.page.getByRole('button', { name: 'End nap' }).click();
  await until(async () => /08:30–09:20/.test(await a.row('Nap 1').innerText()), { what: 'A sees the end' });
  const naps = fs.entries(FAMILY).filter((e) => e.start >= D0);
  assert.equal(naps.length, 1);
  assert.equal(naps[0].end, at(D0, 0, 9, 20));
  assert.ok(naps[0].pred && naps[0].pred.v, 'the prediction is saved with the entry');

  await a.page.getByRole('button', { name: '＋ Add extra nap' }).click();
  await until(async () => (await b.row('Nap 4').count()) === 1, { what: 'B sees the extra nap' });
  assert.deepEqual(fs.family(FAMILY).extraNaps, { day: '2026-10-14', n: 1 });

  await b.page.click('#cog');
  await b.page.fill('#sb', '19:00');
  await b.page.click('#ssave');
  assert.deepEqual(fs.family(FAMILY).settings, { targetNaps: 3, bedtime: '19:00' });
  await until(async () => (await a.storage('settings')).bedtime === '19:00', { what: 'A gets the settings' });
  assert.match(await a.row('Bedtime').innerText(), /~\d\d:\d\d/);
  // the next nap's reminder is planned in the family document (30 min before)
  const f = fs.family(FAMILY);
  assert.ok(
    f.notifyKey && f.notifyAt === f.notifyEvent - 30 * MIN && /^Nap \d$/.test(f.notifyLabel),
    JSON.stringify(f),
  );
  assert.ok(!JSON.stringify(Object.keys(fs.docs)).includes('subs'));
  await done();
});

test('shared History loads older months; Statistics draws its charts', async () => {
  const fs = new FakeFirestore();
  const old = madeUpHistory(at(D0, -20, 0), 15, { prefix: 'o' }); // 21 to 35 days ago: outside the 14-day live sync
  fs.seedEntries(FAMILY, [...old, ...madeUpHistory(D0, 10)]);
  const p = await phone({ fs, now: at(D0, 0, 12, 0), storage: { family: FAMILY } });
  await p.page.click('#t-hist');
  await p.page.locator('#cal button', { hasText: /^5$/ }).first().click(); // 5 Oct: inside the live sync
  assert.match(await p.text('#day'), /Monday 5 October/);
  assert.match(await p.text('#day'), /3 naps, 3h 00m in total/);
  await p.page.getByRole('button', { name: 'Previous month' }).click();
  assert.match(await p.text('#cal'), /September 2026/);
  await p.page.locator('#cal button', { hasText: /^15$/ }).first().click(); // 15 Sep: fetched on demand
  await until(async () => /3 naps, 3h 00m in total/.test(await p.text('#day')), { what: 'September days loaded' });
  await p.page.getByRole('button', { name: 'Go to today' }).click();
  assert.match(await p.text('#day'), /Wednesday 14 October/);

  await p.page.click('#t-stats');
  assert.equal(await p.page.locator('#stats .chart').count(), 8);
  assert.deepEqual(await p.page.locator('#stats .chart h2').allInnerTexts(), [
    'When your baby falls asleep',
    'When your baby wakes up',
    'How long naps last',
    'Night sleep',
    'Night rating',
    'Night sleep by bedtime',
    "Your baby's day",
    'How far off the plan was',
  ]);
  await p.page.getByRole('button', { name: '7 days' }).click();
  assert.equal(await p.page.evaluate(() => localStorage.getItem('nap-log.statsN')), '7');
  const svg = p.page.locator('#stats .chart').first().locator('svg');
  const box = await svg.boundingBox();
  await svg.dispatchEvent('pointermove', { clientX: box.x + box.width / 2, clientY: box.y + 20 });
  assert.match(await p.page.locator('#stats .chart .tip').first().innerText(), /Nap 1/);
  await p.page.click('#t-today');
  assert.equal(await p.page.locator('#v-today').isVisible(), true);
  await done();
});

test('export, then import with Merge and Replace', async () => {
  const fs = new FakeFirestore();
  const old = madeUpHistory(at(D0, -20, 0), 5, { prefix: 'o' });
  fs.seedEntries(FAMILY, [...old, ...madeUpHistory(D0, 10)]);
  fs.seedDoc('families/' + FAMILY, { settings: { targetNaps: 3, bedtime: '19:15' } });
  const a = await phone({ fs, now: at(D0, 0, 12, 0), storage: { family: FAMILY } });
  await until(async () => (await a.text('#sync')) === 'shared');
  await a.page.click('#cog');
  const [dl] = await Promise.all([a.page.waitForEvent('download'), a.page.click('#bkexp')]);
  assert.equal(dl.suggestedFilename(), 'nap-log-2026-10-14.json');
  const file = await dl.path();
  const body = nodeFs.readFileSync(file, 'utf8');
  const x = JSON.parse(body);
  assert.equal(x.format, 'nap-log-export');
  assert.equal(x.entries.length, fs.entries(FAMILY).length, 'the whole shared log, not just 14 days');
  assert.deepEqual(x.settings, { targetNaps: 3, bedtime: '19:15' });
  assert.ok(!body.includes(FAMILY), 'never the family code');
  assert.match(await a.text('#bkmsg'), new RegExp(`Exported ${x.entries.length} entries`));

  // a second family (made up) imports it: preview, then Merge
  const OTHER = 'another made-up code';
  fs.seedEntries(OTHER, [{ id: 'mine1', type: 'nap', start: at(D0, 0, 9, 0), end: at(D0, 0, 9, 30) }]);
  const b = await phone({ fs, now: at(D0, 0, 12, 0), storage: { family: OTHER } });
  await until(async () => (await b.text('#sync')) === 'shared');
  await b.page.click('#cog');
  await importFile(b, file);
  await until(() => b.page.locator('#idlg').evaluate((d) => d.open), { what: 'preview' });
  assert.match(
    await b.text('#iprev'),
    new RegExp(`^${x.entries.length} entries \\(\\d+ naps, \\d+ nights\\), \\d+ \\w+ 2026 to 13 Oct 2026\\.`),
  );
  assert.match(
    await b.text('#iwhat'),
    new RegExp(
      `Adds ${x.entries.length} new entries\\. Settings are not changed\\. Both phones will see the change\\.`,
    ),
  );
  await b.page.click('#igo');
  await until(async () => /Imported: added/.test(await b.text('#bkmsg')), { what: 'merged' });
  assert.equal(fs.entries(OTHER).length, x.entries.length + 1, 'existing entry kept');
  assert.equal(fs.family(OTHER)?.settings, undefined, 'Merge leaves settings alone');

  // Replace: the first confirmation is cancelled (nothing changes), then confirmed
  await importFile(b, file);
  await until(() => b.page.locator('#idlg').evaluate((d) => d.open));
  assert.match(await b.text('#iwhat'), /Everything in this file is already here/);
  assert.equal(await b.page.locator('#igo').isDisabled(), true);
  await b.page.check('input[name=imode][value=replace]');
  assert.match(await b.text('#iwhat'), new RegExp(`Deletes all ${x.entries.length + 1} entries`));
  assert.equal(await b.text('#igo'), 'Replace…');
  b.answers.push(false);
  await b.page.click('#igo');
  assert.equal(fs.entries(OTHER).length, x.entries.length + 1);
  await b.page.click('#igo');
  assert.match(b.dialogs.at(-1).message, /Really replace the whole log/);
  await until(async () => /Replaced the log/.test(await b.text('#bkmsg')), { what: 'replaced' });
  assert.equal(fs.entries(OTHER).length, x.entries.length);
  assert.ok(!fs.entries(OTHER).some((e) => e.id === 'mine1'));
  assert.deepEqual(fs.family(OTHER).settings, { targetNaps: 3, bedtime: '19:15' });

  // a broken file: refused, nothing written
  const writes = fs.writes.length;
  const bad = file + '.bad.json';
  nodeFs.writeFileSync(bad, JSON.stringify({ ...x, entries: [{ ...x.entries[0], id: '<img src=x>' }] }));
  await importFile(b, bad);
  await until(async () => /Nothing was imported/.test(await b.text('#bkmsg')), { what: 'refused' });
  assert.equal(await b.page.locator('#idlg').evaluate((d) => d.open), false);
  assert.equal(fs.writes.length, writes);
  await done();
});

test('export and import in local-only mode', async () => {
  const p = await phone({
    now: at(D0, 0, 12, 0),
    storage: { entries: madeUpHistory(D0, 4), settings: S3, family: '' },
  });
  await p.page.click('#cog');
  const [dl] = await Promise.all([p.page.waitForEvent('download'), p.page.click('#bkexp')]);
  const file = await dl.path();
  const x = JSON.parse(nodeFs.readFileSync(file, 'utf8'));
  assert.equal(x.entries.length, 17);
  await p.page.evaluate(() => localStorage.setItem('nap-log.entries', '[]'));
  await p.page.reload();
  await p.page.click('#cog');
  await importFile(p, file);
  await until(() => p.page.locator('#idlg').evaluate((d) => d.open));
  assert.doesNotMatch(await p.text('#iwhat'), /Both phones/);
  await p.page.click('#igo');
  await until(async () => (await p.storage('entries')).length === 17, { what: 'imported locally' });
  await done();
});

test('export a period: the last 7 days, or two chosen dates', async () => {
  const p = await phone({
    now: at(D0, 0, 12, 0),
    storage: { entries: madeUpHistory(D0, 10), settings: S3, family: '' },
  });
  await p.page.click('#cog');
  const exported = async () => {
    const [dl] = await Promise.all([p.page.waitForEvent('download'), p.page.click('#bkexp')]);
    return { name: dl.suggestedFilename(), x: JSON.parse(nodeFs.readFileSync(await dl.path(), 'utf8')) };
  };
  const all = await exported();
  await p.page.selectOption('#bkrange', '7');
  assert.equal(await p.page.isVisible('#bkdates'), false);
  const week = await exported();
  assert.ok(week.x.entries.length > 0 && week.x.entries.length < all.x.entries.length);
  assert.ok(
    week.x.entries.every((e) => e.start >= at(D0, -6, 0, 0)),
    'only the last 7 days',
  );
  assert.match(week.name, /^nap-log-\d{4}-\d{2}-\d{2}-to-\d{4}-\d{2}-\d{2}\.json$/);
  assert.deepEqual(Object.keys(week.x), Object.keys(all.x), 'the same file layout');
  // choose dates: one day, from noon-to-noon entries it keeps that day's naps and the night that starts on it
  await p.page.selectOption('#bkrange', 'custom');
  assert.equal(await p.page.isVisible('#bkdates'), true);
  const day = new Date(at(D0, -3, 12, 0)),
    iso = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
  await p.page.fill('#bkfrom', iso);
  await p.page.fill('#bkto', iso);
  const one = await exported();
  assert.equal(one.name, `nap-log-${iso}-to-${iso}.json`);
  assert.ok(
    one.x.entries.length > 0 && one.x.entries.every((e) => e.start >= at(D0, -3, 0, 0) && e.start < at(D0, -2, 0, 0)),
  );
  await p.page.fill('#bkfrom', '');
  await p.page.click('#bkexp');
  assert.equal(await p.text('#bkmsg'), 'Choose both dates.');
  await done();
});

test('Statistics: night sleep by bedtime (v3.34)', async () => {
  const p = await phone({ now: at(D0, 0, 12, 0), storage: { entries: madeUpHistory(D0, 10), settings: S3 } });
  await p.page.click('#t-stats');
  const c = p.page.locator('#stats .chart[data-k=bynight]');
  assert.equal(await c.locator('h2').innerText(), 'Night sleep by bedtime');
  const texts = (sel) => c.locator(sel).evaluateAll((ts) => ts.map((t) => t.textContent)); // SVG text has no innerText
  const rows = await texts('svg text.bn');
  assert.ok(rows.length >= 1 && rows.every((r) => /^\d\d:\d\d–\d\d:\d\d$/.test(r)), JSON.stringify(rows));
  assert.equal(await c.locator('svg circle').count(), rows.length);
  assert.equal(await c.locator('svg [opacity]').count(), 0, 'all buckets drawn alike (v3.43)');
  assert.match((await texts('svg text.bk'))[0], /^\d+ nights? · up \d\d:\d\d$/);
  await c.locator('svg').hover(); // not a per-day chart: touching it must not throw
  await done();
});

test('Statistics: a day with 5 naps gets a Nap 5 line', async () => {
  const E = [
    ...madeUpHistory(D0, 10),
    { id: 'x4', type: 'nap', start: at(D0, -2, 17, 10), end: at(D0, -2, 17, 30) },
    { id: 'x5', type: 'nap', start: at(D0, -2, 18, 0), end: at(D0, -2, 18, 20) },
  ];
  const p = await phone({ now: at(D0, 0, 12, 0), storage: { entries: E, settings: S3 } });
  await p.page.click('#t-stats');
  const names = await p.page.locator('#stats .chart[data-k=len] .leg2 .lg').allInnerTexts();
  assert.ok(
    names.some((n) => n.startsWith('Nap 5')),
    'nap 5 in the legend: ' + names,
  );
  assert.equal(
    (await p.page.locator('#stats .chart[data-k=len] svg path[stroke="#2bb0c4"]').count()) > 0 ||
      (await p.page.locator('#stats .chart[data-k=len] svg circle[fill="#2bb0c4"]').count()) > 0,
    true,
  );
  await done();
});

test('an unusual day: marked in History, shared, left out of the plan and the Statistics lines; Undo brings it back', async () => {
  // made-up history, plus a sick day yesterday: five early naps
  const sick = [
    [6, 45, 8, 30],
    [9, 20, 10, 20],
    [11, 0, 12, 0],
    [13, 30, 13, 40],
    [15, 30, 17, 0],
  ].map(([h1, m1, h2, m2], i) => ({ id: 's' + i, type: 'nap', start: at(D0, -1, h1, m1), end: at(D0, -1, h2, m2) }));
  const E = [
    ...madeUpHistory(D0, 10).filter(
      (e) => !(e.type === 'nap' && e.start >= at(D0, -1, 0, 0) && e.start < at(D0, 0, 0, 0)),
    ),
    ...sick,
  ];
  const fs = new FakeFirestore();
  fs.seedEntries(FAMILY, E);
  fs.seedDoc('families/' + FAMILY, { settings: S3 });
  const opts = { fs, now: at(D0, 0, 7, 0), storage: { settings: S3, family: FAMILY } };
  const a = await phone(opts);
  const b = await phone({ ...opts, device: 'iPhone 13' });
  await until(async () => (await a.text('#sync')) === 'shared', { what: 'shared' });
  const nap1 = async (p) => (await rowText(p, 'Nap 1')).match(/~(\d\d:\d\d)/)[1];
  const before = await nap1(a);
  // mark yesterday in History
  await a.page.click('#t-hist');
  await a.page
    .locator('#cal button', { hasText: new RegExp('^' + new Date(at(D0, -1, 12, 0)).getDate() + '$') })
    .click();
  await a.page.getByRole('button', { name: 'Mark as unusual day (sick, travelling)' }).click();
  assert.match(await a.text('#day'), /Unusual day · left out of the plan and the Statistics lines/);
  assert.equal(await a.page.locator('#cal button.odd').count(), 1);
  // the plan no longer learns from it, on both phones
  await a.page.click('#t-today');
  const after = await nap1(a);
  assert.ok(after > before, `nap 1 later without the sick day: ${before} -> ${after}`);
  await until(async () => (await nap1(b)) === after, { what: 'the other phone has the mark' });
  // Statistics: the day is out of the lines (5 naps no longer make a Nap 5 line) and the foot says so
  await a.page.click('#t-stats');
  const names = await a.page.locator('#stats .chart[data-k=len] .leg2 .lg').allInnerTexts();
  assert.ok(!names.some((n) => n.startsWith('Nap 5')), names.join());
  assert.match(await a.text('#stats .foot'), /1 unusual day is left out of the lines/);
  // Undo
  await a.page.click('#t-hist');
  await a.page.locator('#day').getByRole('button', { name: 'Undo' }).click();
  await a.page.click('#t-today');
  assert.equal(await nap1(a), before);
  await done();
});

test('Settings: Copy puts the family code on the clipboard without showing it', async () => {
  const p = await phone({
    now: at(D0, 0, 12, 0),
    storage: { entries: madeUpHistory(D0, 10), settings: S3, family: FAMILY },
  });
  await p.page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await p.page.click('#cog');
  assert.equal(await p.page.$eval('#sf', (el) => el.classList.contains('masked')), true);
  await p.page.click('#sfcopy');
  await until(async () => (await p.text('#sfcopy')) === 'Copied', { what: 'Copied' });
  assert.equal(await p.page.evaluate(() => navigator.clipboard.readText()), FAMILY);
  assert.equal(await p.page.$eval('#sf', (el) => el.classList.contains('masked')), true, 'still hidden');
  await done();
});

test('a nap in progress: the expected end is its start plus the PLAN line length, shown as "expected"', async () => {
  const p = await phone({ now: at(D0, 0, 8, 41), storage: { entries: madeUpHistory(D0, 10), settings: S3 } });
  await p.page.getByRole('button', { name: 'Start nap' }).click();
  await p.setTime(at(D0, 0, 8, 51));
  const row = await rowText(p, 'Nap 1');
  const [, planLen] = row.match(/PLAN~\d\d:\d\d–\d\d:\d\d (\d+h \d\dm|\d+m)/);
  const mins = (t) =>
    t.includes('h') ? +t.split('h')[0] * 60 + +t.split(' ')[1].replace('m', '') : +t.replace('m', '');
  const [, hh, mm] = row.match(/expected ~(\d\d):(\d\d)/);
  assert.equal(+hh * 60 + +mm - (8 * 60 + 41), mins(planLen), 'expected end = real start + the planned length: ' + row);
  assert.match(await p.text('#hero'), /expected \+/);
  assert.doesNotMatch(await p.text('#plan'), /target ~/);
  await p.setTime(at(D0, 0, 8, 41 + mins(planLen) + 12));
  await p.page.evaluate(() => render());
  assert.match(await p.text('#hero'), /12 min longer than expected/);
  await done();
});

test('notifications box behind the bell', async () => {
  const p = await phone({ now: at(D0, 0, 12, 0) });
  assert.equal(await p.page.locator('#bell').getAttribute('class'), 'cog');
  await p.page.click('#bell');
  assert.equal(await p.page.locator('#ndlg').evaluate((d) => d.open), true);
  assert.match(await p.text('#pushstat'), /Needs sharing: add the family code in Settings/);
  assert.equal(await p.page.locator('#pushbtn').isDisabled(), true);
  await p.page.click('#nclose');
  assert.equal(await p.page.locator('#ndlg').evaluate((d) => d.open), false);
  await done();
});

test('iPhone in the browser: notifications need the home-screen app', async () => {
  const p = await phone({ now: at(D0, 0, 12, 0), device: 'iPhone 13' });
  await p.page.click('#bell');
  assert.match(await p.text('#pushstat'), /On iPhone, open the app from its home-screen icon first/);
  await done();
});

test('swiping changes tabs', async () => {
  const p = await phone({ now: at(D0, 0, 12, 0), storage: { entries: madeUpHistory(D0, 3), settings: S3 } });
  const swipe = (x0, x1) =>
    p.page.evaluate(
      ([x0, x1]) => {
        const t = (x) => [new Touch({ identifier: 1, target: document.body, clientX: x, clientY: 400 })];
        document.body.dispatchEvent(new TouchEvent('touchstart', { touches: t(x0), bubbles: true }));
        for (let i = 1; i <= 5; i++)
          document.body.dispatchEvent(
            new TouchEvent('touchmove', { touches: t(x0 + ((x1 - x0) * i) / 5), bubbles: true }),
          );
        document.body.dispatchEvent(new TouchEvent('touchend', { touches: [], bubbles: true }));
      },
      [x0, x1],
    );
  await swipe(300, 100);
  assert.equal(await p.page.locator('#v-hist').isVisible(), true);
  await swipe(300, 100);
  assert.equal(await p.page.locator('#v-stats').isVisible(), true);
  await swipe(100, 300);
  await swipe(100, 300);
  assert.equal(await p.page.locator('#v-today').isVisible(), true);
  await done();
});

test('works offline from the service worker; Check for updates', async () => {
  const p = await phone({
    now: at(D0, 0, 12, 0),
    serviceWorkers: 'allow',
    storage: { entries: madeUpHistory(D0, 3), settings: S3 },
  });
  await p.page.evaluate(() => navigator.serviceWorker.ready);
  await until(() => p.page.evaluate(() => !!navigator.serviceWorker.controller) || p.page.reload().then(() => false), {
    what: 'controlled',
    timeout: 8000,
  });
  const keys = await p.page.evaluate(() => caches.keys());
  assert.ok(keys.length && keys.every((k) => k.startsWith('nap-log-')), keys.join());
  await p.page.click('#cog');
  await p.page.click('#updbtn');
  await until(async () => /latest version/.test(await p.text('#updmsg')), { what: 'update check' });
  assert.equal(await p.text('#updmsg'), `You're on the latest version (${await p.text('#ver')}).`);
  await p.page.click('#scancel');
  await p.context.setOffline(true);
  await p.page.reload();
  await p.page.waitForFunction(() => document.querySelector('#plan')?.textContent.includes('Nap 1'));
  assert.match(await p.row('Nap 1').innerText(), /~/);
  await p.context.setOffline(false);
  await done();
});

// Opening the app must not wait for the server (one round trip per file made it slow after the split into files),
// and a new release must still reach the phone by itself. Runs on a copy of the app so the test can "release" one.
test('opens from the phone without downloading the app; a new release takes over by itself', async () => {
  const os = await import('node:os');
  const path = await import('node:path');
  const root = new URL('../..', import.meta.url).pathname;
  const copy = nodeFs.mkdtempSync(path.join(os.tmpdir(), 'nap-log-release-'));
  nodeFs.cpSync(root, copy, { recursive: true, filter: (f) => !/[/\\](\.git|node_modules|tests)([/\\]|$)/.test(f) });
  const own = await startServer(copy);
  const asked = [];
  own.server.on('request', (r) => asked.push(new URL(r.url, 'http://x').pathname.replace('/nap-log/', '')));
  try {
    const p = await openPhone(own.base, {
      now: at(D0, 0, 12, 0),
      serviceWorkers: 'allow',
      storage: { entries: madeUpHistory(D0, 3), settings: S3 },
    });
    phones.push(p);
    await p.page.evaluate(() => navigator.serviceWorker.ready);
    await until(
      () => p.page.evaluate(() => !!navigator.serviceWorker.controller) || p.page.reload().then(() => false),
      {
        what: 'controlled',
        timeout: 8000,
      },
    );
    await p.page.reload(); // anything not saved at install (icons) is kept from here on
    await p.page.waitForFunction(() => document.querySelector('#hero')?.innerHTML.length > 0);
    asked.length = 0;
    await p.page.reload();
    await p.page.waitForFunction(() => document.querySelector('#hero')?.innerHTML.length > 0);
    const appFiles = asked.filter((u) => /(^|\.html|\.js|\.css)$/.test(u) && u !== 'sw.js');
    assert.deepEqual(appFiles, [], 'opening the app downloaded app files');
    const ver = await p.text('#ver');

    // "release" a new version on the server: only the version changes, like a real release
    const swFile = path.join(copy, 'sw.js'),
      cfg = path.join(copy, 'js/version.js');
    const next = '99.' + (Date.now() % 1000);
    nodeFs.writeFileSync(swFile, nodeFs.readFileSync(swFile, 'utf8').replace(/C=P\+'v[\d.]+'/, `C=P+'v${next}'`));
    nodeFs.writeFileSync(
      cfg,
      nodeFs.readFileSync(cfg, 'utf8').replace(/const VER = '[\d.]+';/, `const VER = '${next}';`),
    );
    await p.page.reload(); // the phone opens the app as usual: still the old version, the new one installs meanwhile
    await until(async () => (await p.text('#ver').catch(() => '')) === 'v' + next, {
      what: `the app reloads into v${next} by itself (was ${ver})`,
      timeout: 10000,
    });
    const keys = await p.page.evaluate(() => caches.keys());
    assert.deepEqual(keys, ['nap-log-v' + next], 'only the new version is kept');
    await done();
  } finally {
    own.server.close();
    nodeFs.rmSync(copy, { recursive: true, force: true });
  }
});

test('a suggested extra nap can be added from its row and from the ring', async () => {
  const E = [
    ...madeUpHistory(D0, 10),
    { id: 'x1', type: 'nap', start: at(D0, 0, 8, 30), end: at(D0, 0, 9, 0) },
    { id: 'x2', type: 'nap', start: at(D0, 0, 12, 0), end: at(D0, 0, 12, 30) },
  ];
  const p = await phone({ now: at(D0, 0, 14, 40), storage: { entries: E, settings: S3 } });
  assert.match(await p.row('Extra nap\\?').innerText(), /short naps today\s+＋ Add/);
  await p.row('Extra nap\\?').click();
  assert.equal((await p.storage('extra')).n, 1);
  assert.equal(await p.row('Nap 4').count(), 1);
  await p.page.getByRole('button', { name: '− Remove extra nap' }).click();
  assert.equal(await p.row('Extra nap\\?').count(), 1);
  await p.page.locator('#hero svg g.hit:has(.sugx)').dispatchEvent('click');
  assert.equal((await p.storage('extra')).n, 1);
  await done();
});

test('the last nap can be resumed from its row and from the ring, earlier ones cannot', async () => {
  const E = [
    ...madeUpHistory(D0, 10),
    { id: 'td1', type: 'nap', start: at(D0, 0, 8, 30), end: at(D0, 0, 9, 20) },
    { id: 'td2', type: 'nap', start: at(D0, 0, 11, 30), end: at(D0, 0, 11, 40) },
  ];
  const p = await phone({ now: at(D0, 0, 11, 50), storage: { entries: E, settings: S3 } });
  await p.row('Nap 1').click();
  assert.equal(await p.page.isVisible('#eresume'), false, 'not the last one');
  await p.page.click('#ecancel');
  // the last nap, from the ring (its arc on the dial)
  await p.page.locator('#hero svg [data-id="td2"]').first().dispatchEvent('click');
  assert.equal(await p.text('#dt'), 'Nap · 10-14');
  assert.equal(await p.page.isVisible('#eresume'), true);
  await p.page.click('#eresume');
  assert.equal(await p.text('#nowbtns'), 'End nap');
  assert.match(await p.text('#hero'), /Asleep for/);
  const td2 = (await p.storage('entries')).find((e) => e.id === 'td2');
  assert.deepEqual([td2.start, td2.end], [at(D0, 0, 11, 30), null], 'the same nap, running again');
  // while it runs, nothing else offers Resume
  await p.row('Nap 1').click();
  assert.equal(await p.page.isVisible('#eresume'), false);
  await p.page.click('#ecancel');
  await p.setTime(at(D0, 0, 12, 30));
  await p.page.getByRole('button', { name: 'End nap' }).click();
  assert.match(await p.row('Nap 2').innerText(), /11:30–12:30\s+1h\s00m/);
  assert.equal((await p.storage('entries')).length, E.length, 'no new entry');
  await done();
});

test('the night can be resumed from the sun on the ring until the first nap', async () => {
  const p = await phone({ now: at(D0, 0, 7, 30), storage: { entries: madeUpHistory(D0, 10), settings: S3 } });
  await p.page.locator('#hero svg g.hit:has(circle[r="19"])').first().dispatchEvent('click'); // the sun
  assert.equal(await p.text('#dt'), 'Night sleep · 10-13');
  await p.page.click('#eresume');
  assert.equal(await p.text('#nowbtns'), 'Wake up');
  const night = (await p.storage('entries')).find((e) => e.type === 'night' && e.start >= at(D0, -1, 12, 0));
  assert.equal(night.end, null);
  await p.setTime(at(D0, 0, 8, 0));
  await p.page.getByRole('button', { name: 'Wake up' }).click();
  assert.match(await p.row('Wake-up').innerText(), /08:00/);
  // once a nap is logged, the night is no longer the last entry
  await p.page.getByRole('button', { name: 'Start nap' }).click();
  await p.setTime(at(D0, 0, 8, 40));
  await p.page.getByRole('button', { name: 'End nap' }).click();
  await p.row('Wake-up').click();
  assert.equal(await p.page.isVisible('#eresume'), false);
  await p.page.click('#ecancel');
  await done();
});

// What the app expected for each logged row (its saved prediction) next to what happened. Made-up predictions.
const withPlans = () => {
  const E = madeUpHistory(D0, 10).map((e) =>
    e.id === 'hn0' ? { ...e, pred: { s: at(D0, -1, 19, 25), len: 671 } } : e,
  );
  return [
    ...E,
    {
      id: 'p1',
      type: 'nap',
      start: at(D0, 0, 8, 22),
      end: at(D0, 0, 9, 25),
      pred: { s: at(D0, 0, 8, 30), len: 62, n: 1 },
    },
    {
      id: 'p2',
      type: 'nap',
      start: at(D0, 0, 12, 9),
      end: at(D0, 0, 13, 40),
      pred: { s: at(D0, 0, 12, 0), len: 80, n: 2 },
    },
    {
      id: 'p3',
      type: 'nap',
      start: at(D0, 0, 16, 5),
      end: at(D0, 0, 16, 41),
      pred: { s: at(D0, 0, 16, 5), len: 36, n: 3 },
    },
  ];
};
const rowText = async (p, name) => (await p.row(name).innerText()).replace(/\s+/g, ' ');

test('logged rows show what the plan expected and how far off it was', async () => {
  // a nap that is running: its plan, its target and how early it started
  const running = withPlans()
    .filter((e) => e.id !== 'p2' && e.id !== 'p3')
    .map((e) => (e.id === 'p1' ? { ...e, end: null } : e));
  let p = await phone({ now: at(D0, 0, 8, 25), storage: { entries: running, settings: S3 } });
  assert.equal(await rowText(p, 'Wake-up'), 'Wake-up 06:30 PLAN~06:41 night 11h 00m · 11m early');
  assert.match(
    await rowText(p, 'Nap 1'),
    /^Nap 1 08:22–now 3m PLAN~08:30–09:32 1h 02m expected ~\d\d:\d\d · awake 1h 52m first · 8m early$/,
  );
  assert.equal(
    await p.page
      .locator('#plan .it .dv')
      .first()
      .evaluate((el) => getComputedStyle(el).color),
    'rgb(255, 181, 71)',
  );
  assert.match(await rowText(p, 'Nap 2'), /^Nap 2 ~\d\d:\d\d–\d\d:\d\d/, 'a nap still to come has no plan line');
  assert.doesNotMatch(await rowText(p, 'Nap 2'), /PLAN/);
  await done();
  // the whole day, then the night view after bedtime
  const night = {
    id: 'nb',
    type: 'night',
    start: at(D0, 0, 19, 36),
    end: null,
    pred: { s: at(D0, 0, 19, 30), len: 660 },
  };
  p = await phone({ now: at(D0, 0, 20, 0), storage: { entries: [...withPlans(), night], settings: S3 } });
  assert.equal(
    await rowText(p, 'Nap 1'),
    'Nap 1 08:22–09:25 1h 03m PLAN~08:30–09:32 1h 02m awake 1h 52m first · 8m early, 1m longer',
  );
  assert.equal(
    await rowText(p, 'Nap 2'),
    'Nap 2 12:09–13:40 1h 31m PLAN~12:00–13:20 1h 20m awake 2h 44m first · 9m late, 11m longer',
  );
  assert.equal(await rowText(p, 'Nap 3'), 'Nap 3 16:05–16:41 36m PLAN~16:05–16:41 36m awake 2h 25m first · on plan');
  assert.equal(await rowText(p, 'Bedtime'), 'Bedtime 19:36 PLAN~19:30 target 19:30 · awake 2h 55m · 6m late');
  await done();
  // the next morning, in History: the same plan lines, and the wake-up against the night's expected length
  const woke = { ...night, end: at(D0, 1, 6, 10) };
  p = await phone({ now: at(D0, 1, 10, 0), storage: { entries: [...withPlans(), woke], settings: S3 } });
  assert.equal(await rowText(p, 'Wake-up'), 'Wake-up 06:10 PLAN~06:36 night 10h 34m · 26m early');
  await p.page.click('#t-hist');
  await p.page.locator('#cal button', { hasText: /^14$/ }).click();
  const hist = (name) =>
    p.page
      .locator('#day .it', { hasText: name })
      .first()
      .innerText()
      .then((t) => t.replace(/\s+/g, ' '));
  assert.equal(await hist('Nap 2'), 'Nap 2 12:09–13:40 1h 31m PLAN~12:00–13:20 1h 20m 9m late, 11m longer');
  assert.equal(await hist('Bedtime'), 'Bedtime 19:36 PLAN~19:30 6m late');
  assert.equal(await hist('Wake-up'), 'Wake-up 06:30 slept 11h 00m PLAN~06:41 11m early');
  await done();
});

test('a nap started with the button keeps the plan it had, shown at once', async () => {
  const p = await phone({ now: at(D0, 0, 8, 35), storage: { entries: madeUpHistory(D0, 10), settings: S3 } });
  const before = lines(await p.text('#plan'))[lines(await p.text('#plan')).indexOf('Nap 1') + 1];
  await p.page.getByRole('button', { name: 'Start nap' }).click();
  const nap = (await p.storage('entries')).find((e) => e.start === at(D0, 0, 8, 35));
  assert.ok(nap.pred, 'the prediction is saved with the nap');
  assert.match(
    await rowText(p, 'Nap 1'),
    new RegExp('PLAN' + before.split('  ')[0].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
  );
  assert.match(await rowText(p, 'Nap 1'), /5m late$/);
  await done();
});

test('ring labels: all follow the ring; a running nap shows its start, a short nap its times in one label', async () => {
  const ringTexts = (p) =>
    p.page
      .locator('#hero svg text')
      .evaluateAll((ts) => ts.map((t) => [t.textContent, t.getAttribute('transform') || '']));
  // a nap in progress: its start and target end on the ring, not the current time
  let p = await phone({
    now: at(D0, 0, 8, 45),
    storage: {
      entries: [...madeUpHistory(D0, 10), { id: 'r', type: 'nap', start: at(D0, 0, 8, 22), end: null }],
      settings: S3,
    },
  });
  let t = await ringTexts(p);
  const along = t.filter(([, tr]) => tr.startsWith('rotate')).map(([x]) => x);
  assert.ok(along.includes('08:22'), 'the start of the nap in progress: ' + along);
  assert.ok(!t.some(([x]) => x === '08:45'), 'no current-time label while she sleeps');
  await done();
  // awake: the current time is written along the ring too; the 40-minute nap 3 gets one label if two do not fit
  p = await phone({
    now: at(D0, 0, 10, 5),
    storage: {
      entries: [...madeUpHistory(D0, 10), { id: 'r', type: 'nap', start: at(D0, 0, 8, 22), end: at(D0, 0, 9, 25) }],
      settings: S3,
    },
  });
  t = await ringTexts(p);
  assert.match(t.find(([x]) => x === '10:05')[1], /^rotate/);
  const nap3 = t.map(([x]) => x).filter((x) => /^15:5\d|^16:3\d/.test(x));
  assert.ok(
    nap3.length === 2 || (nap3.length === 1 && /^15:5\d–16:3\d$/.test(nap3[0])),
    'nap 3 shows start and end: ' + nap3,
  );
  await done();
});

test('iPhone: every field is at least 16px (no zoom on tap) and nothing is wider than the screen', async () => {
  const p = await phone({
    device: 'iPhone SE',
    now: at(D0, 0, 8, 45),
    storage: { entries: madeUpHistory(D0, 10), settings: S3 },
  });
  const small = await p.page.evaluate(() =>
    [...document.querySelectorAll('input:not([type=radio]):not([type=checkbox]):not([type=file]),select,textarea')]
      .filter((i) => parseFloat(getComputedStyle(i).fontSize) < 16)
      .map((i) => i.id),
  );
  assert.deepEqual(small, []);
  for (const t of ['today', 'hist', 'stats']) {
    await p.page.click('#t-' + t);
    assert.equal(await p.page.evaluate(() => document.documentElement.scrollWidth), 320, t);
  }
  await done();
});

test('leaving the app in the middle of a tab swipe never leaves the page shifted', async () => {
  const p = await phone({ now: at(D0, 0, 8, 45), storage: { entries: madeUpHistory(D0, 10), settings: S3 } });
  // a swipe that the phone interrupts: touchstart and touchmove, then the app is hidden (no touchend)
  await p.page.evaluate(() => {
    const t = (x) => new Touch({ identifier: 1, target: document.body, clientX: x, clientY: 300 });
    document.body.dispatchEvent(new TouchEvent('touchstart', { touches: [t(300)], bubbles: true }));
    document.body.dispatchEvent(new TouchEvent('touchmove', { touches: [t(200)], bubbles: true }));
  });
  assert.match(await p.page.$eval('#v-today', (el) => el.style.transform), /translateX\(-/);
  await p.page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { value: true, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  assert.equal(await p.page.$eval('#v-today', (el) => el.style.transform), '');
  await done();
});

test('the sun on the ring logs an unlogged wake-up', async () => {
  const p = await phone({
    now: at(D0, 0, 7, 0),
    storage: { entries: madeUpHistory(D0, 10, { noLastNight: true }), settings: S3 },
  });
  await p.page.locator('#hero svg g.hit:has(circle[r="19"])').first().dispatchEvent('click');
  assert.equal(await p.text('#dt'), 'Last night · bedtime and wake-up');
  await p.page.click('#ecancel');
  await done();
});

// the nights the clocks change are 25 hours (October) and 23 hours (March) long: a typed wake-up must stay the typed time
for (const [name, y, m, d] of [
  ['autumn', 2026, 9, 25],
  ['spring', 2026, 2, 29],
]) {
  test(`${name} clock change: a typed wake-up is saved at the typed time`, async () => {
    const day = new Date(y, m, d).getTime();
    const E = [
      ...madeUpHistory(day, 7, { noLastNight: true }),
      { id: 'cc', type: 'night', start: at(day, -1, 19, 30), end: at(day, 0, 6, 30) },
    ];
    const p = await phone({ now: at(day, 0, 7, 0), storage: { entries: E, settings: S3 } });
    await p.row('Wake-up').click();
    await p.page.fill('#ee', '06:10');
    await p.page.click('#esave');
    const n = (await p.storage('entries')).find((e) => e.id === 'cc');
    assert.equal(n.end, new Date(y, m, d, 6, 10).getTime());
    assert.match((await p.row('Wake-up').innerText()).replace(/\s+/g, ' '), /^Wake-up 06:10 PLAN/);
    await done();
  });
}

test('after a long nap the plan shortens the naps still to come and says by how much', async () => {
  // made-up history: naps of 60, 80 and 40 min a day; today nap 1 lasted 120 min
  const E = [...madeUpHistory(D0, 10), { id: 'long1', type: 'nap', start: at(D0, 0, 8, 30), end: at(D0, 0, 10, 30) }];
  const p = await phone({ now: at(D0, 0, 11, 0), storage: { entries: E, settings: S3 } });
  assert.match(await p.row('Nap 2').innerText(), /\(−32m\)/);
  assert.match(await p.row('Nap 3').innerText(), /\(−16m\)/);
  await done();
});

test('a night logged twice counts once (plan, export)', async () => {
  const fs = new FakeFirestore();
  const H = madeUpHistory(D0, 10);
  const dup = { ...H.find((e) => e.id === 'hn3'), id: 'imported-copy' }; // same night, another id
  fs.seedEntries(FAMILY, [...H, dup]);
  fs.seedDoc('families/' + FAMILY, { settings: S3 });
  const p = await phone({ fs, now: at(D0, 0, 12, 0), storage: { family: FAMILY } });
  await until(async () => (await p.text('#sync')) === 'shared');
  await p.page.click('#cog');
  const [dl] = await Promise.all([p.page.waitForEvent('download'), p.page.click('#bkexp')]);
  const x = JSON.parse(nodeFs.readFileSync(await dl.path(), 'utf8'));
  assert.equal(x.entries.length, H.length, 'exported once');
  assert.equal(x.entries.filter((e) => e.start === dup.start && e.type === 'night').length, 1);
  await done();
});

test('Statistics plots how far off the plan was', async () => {
  // made-up: the last 7 days have saved predictions that were 10 min early and 20 min short of each nap and night
  const withPred = madeUpHistory(D0, 10).map((e) =>
    e.start >= at(D0, -7, 0) ? { ...e, pred: { s: e.start - 10 * MIN, len: (e.end - e.start) / MIN - 20 } } : e,
  );
  const p = await phone({ now: at(D0, 0, 12, 0), storage: { entries: withPred, settings: S3 } });
  await p.page.click('#t-stats');
  const chart = p.page.locator('#stats .chart[data-k=errors]');
  assert.equal(await chart.locator('h2').innerText(), 'How far off the plan was');
  assert.match(await chart.locator('.csub').innerText(), /Lower is better/);
  assert.deepEqual(
    (await chart.locator('.leg2 .lg').allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').trim()),
    ['Nap start 10 min (21)', 'Nap length 20 min (21)', 'Bedtime 10 min (7)', 'Wake-up 20 min (6)'],
  );
  assert.equal(await chart.locator('svg path[stroke]').count(), 4, 'four curves');
  const svg = chart.locator('svg');
  const box = await svg.boundingBox();
  await svg.dispatchEvent('pointermove', { clientX: box.x + box.width - 5, clientY: box.y + 20 });
  assert.match(await chart.locator('.tip').innerText(), /Nap start\s*10 min/);
  assert.equal(await p.page.locator('#stats .acc').count(), 0, 'the old table is gone');
  await done();
});

test('touching a day on one chart shows that day on every chart; letting go hides them all', async () => {
  const p = await phone({ now: at(D0, 0, 12, 0), storage: { entries: madeUpHistory(D0, 10), settings: S3 } });
  await p.page.click('#t-stats');
  const charts = p.page.locator('#stats .chart:has(svg g.hov)'); // the per-day charts (not night sleep by bedtime)
  const n = await charts.count();
  assert.ok(n >= 4);
  // touch the middle of the first chart's plot
  const box = await charts.first().locator('svg').boundingBox();
  await p.page.mouse.move(box.x + box.width * 0.6, box.y + box.height / 2);
  const days = await charts.evaluateAll((cs) =>
    cs.map((c) => {
      const t = c.querySelector('.tip');
      return t.hidden ? null : t.querySelector('b').textContent;
    }),
  );
  assert.equal(days.filter(Boolean).length, n, 'every chart shows a box: ' + days);
  assert.equal(new Set(days).size, 1, 'all the same day: ' + days);
  assert.equal(await p.page.locator('#stats .hov line').count(), n, 'one crosshair per chart');
  // leaving the chart (lifting the finger) hides every box
  await p.page.mouse.move(2, 2);
  assert.equal(await p.page.locator('#stats .tip:not([hidden])').count(), 0);
  assert.equal(await p.page.locator('#stats .hov line').count(), 0);
  await done();
});

test('tapping a legend name shows only that line and fits the axis; tapping it again shows all', async () => {
  const p = await phone({ now: at(D0, 0, 12, 0), storage: { entries: madeUpHistory(D0, 10), settings: S3 } });
  await p.page.click('#t-stats');
  const chart = () => p.page.locator('#stats .chart[data-k=start]');
  const axis = async () =>
    (
      await chart()
        .locator('svg text[text-anchor=end]')
        .evaluateAll((t) => t.map((x) => x.textContent))
    ).filter((t) => t.includes(':'));
  const allAxis = await axis();
  assert.equal(await chart().locator('svg path[stroke]').count(), 4, 'three naps and bedtime');
  await chart()
    .getByRole('button', { name: /^Bedtime/ })
    .click();
  assert.equal(await chart().locator('svg path[stroke]').count(), 1);
  assert.equal(await chart().locator('svg path[stroke]').getAttribute('stroke'), '#d55181');
  const bedAxis = await axis();
  assert.ok(bedAxis.length >= 2 && bedAxis[0] >= '18:00', 'the axis fits bedtime only: ' + bedAxis);
  assert.notDeepEqual(bedAxis, allAxis);
  assert.equal(await chart().locator('.lg.off').count(), 3, 'the others are dimmed, still tappable');
  assert.equal(
    await chart()
      .getByRole('button', { name: /^Bedtime/ })
      .getAttribute('aria-pressed'),
    'true',
  );
  // another name switches to it; the same name again shows all
  await chart()
    .getByRole('button', { name: /^Nap 1/ })
    .click();
  assert.equal(await chart().locator('svg path[stroke]').getAttribute('stroke'), '#3987e5');
  await chart()
    .getByRole('button', { name: /^Nap 1/ })
    .click();
  assert.equal(await chart().locator('svg path[stroke]').count(), 4);
  assert.deepEqual(await axis(), allAxis);
  // the stacked day chart: one part on its own, with an axis in hours fitted to it
  const day = p.page.locator('#stats .chart[data-k=day]');
  await day.getByRole('button', { name: /^Naps/ }).click();
  assert.equal(new Set(await day.locator('svg rect').evaluateAll((r) => r.map((x) => x.getAttribute('fill')))).size, 1);
  const hours = (await day.locator('svg text[text-anchor=end]').evaluateAll((t) => t.map((x) => x.textContent))).at(-1);
  assert.ok(parseInt(hours) < 24, 'fitted, not the whole day: ' + hours);
  await done();
});

test('a copy at another address runs on its own until its settings are filled in', async () => {
  const fs = new FakeFirestore();
  const p = await phone({
    fs,
    now: at(D0, 0, 12, 0),
    address: 'https://a-friend.github.io/nap-log/',
    storage: { entries: madeUpHistory(D0, 3), settings: S3, family: 'their made-up code' },
  });
  assert.equal(await p.page.evaluate(() => location.origin), 'https://a-friend.github.io');
  assert.equal(
    await p.text('#sync'),
    'local only',
    'the family code is ignored: the settings are not for this address',
  );
  assert.match(await p.row('Nap 1').innerText(), /\d\d:\d\d/);
  assert.deepEqual(Object.keys(fs.docs), [], "nothing was written to the original's Firebase project");
  await p.page.click('#bell');
  assert.equal(await p.text('#pushstat'), 'Reminders are not set up in this copy of Nap Log.');
  await done();
});

// The settings files a parent's Claude writes when following SETUP.md, at the parent's own address.
const FRIEND = 'https://a-friend.github.io/nap-log/';
const level1Config = () =>
  nodeFs
    .readFileSync(new URL('../../SETUP.md', import.meta.url), 'utf8')
    .match(/```js\n([\s\S]*?const VAPID_PUBLIC = null;)\n\s*```/)[1]
    .replace(/^ {3}/gm, '')
    .replace('USERNAME', 'a-friend');

test('SETUP.md level 1: a copy with its own address and no sharing works on one phone', async () => {
  const fs = new FakeFirestore();
  const config = level1Config();
  assert.match(config, /APP_ADDRESS = 'https:\/\/a-friend\.github\.io\/nap-log\/'/);
  const p = await phone({ fs, now: at(D0, 0, 8, 30), address: FRIEND, config, storage: { settings: S3 } });
  assert.equal(await p.text('#sync'), 'local only');
  await p.page.getByRole('button', { name: 'Start nap' }).click();
  assert.equal(await p.text('#nowbtns'), 'End nap');
  assert.equal((await p.storage('entries')).length, 1, 'the nap is kept on the phone');
  await p.page.click('#bell');
  assert.equal(await p.text('#pushstat'), 'Reminders are not set up in this copy of Nap Log.');
  assert.deepEqual(Object.keys(fs.docs), []);
  await done();
});

test('SETUP.md level 2: a copy with its own Firebase project shares between two phones', async () => {
  const fs = new FakeFirestore();
  const config = level1Config().replace(
    'const FIREBASE_CONFIG = null;',
    "const FIREBASE_CONFIG = { apiKey: 'made-up-key', authDomain: 'friend-naps.firebaseapp.com', projectId: 'friend-naps', appId: '1:2:web:3' };",
  );
  const opts = { fs, now: at(D0, 0, 8, 30), address: FRIEND, config, storage: { settings: S3, family: FAMILY } };
  const a = await phone(opts);
  const b = await phone({ ...opts, device: 'iPhone 13' });
  for (const p of [a, b]) await until(async () => (await p.text('#sync')) === 'shared', { what: 'shared' });
  assert.equal(
    await a.page.evaluate(() => firebase.apps[0].options.projectId),
    'friend-naps',
    "the copy's own project",
  );
  await a.page.getByRole('button', { name: 'Start nap' }).click();
  await until(async () => (await b.text('#nowbtns')) === 'End nap', { what: 'B sees the nap' });
  assert.equal(fs.entries(FAMILY).length, 1);
  await done();
});

test('night rating: asked on Today the morning after, saved on the night, shown in Statistics (v3.35)', async () => {
  const p = await phone({ now: at(D0, 0, 7, 0), storage: { entries: madeUpHistory(D0, 10), settings: S3 } });
  const rate = p.page.locator('#rate');
  assert.equal(await rate.isVisible(), true);
  assert.equal(await rate.locator('.rq').innerText(), 'How was the night?');
  await rate.getByRole('button', { name: 'Good' }).click();
  await until(async () => !(await rate.isVisible()));
  const nights = (await p.storage('entries')).filter((e) => e.type === 'night' && e.end);
  assert.equal(nights.sort((a, b) => b.end - a.end)[0].rating, 3);
  // Statistics: one rated night, Good
  await p.page.click('#t-stats');
  const c = p.page.locator('#stats .chart[data-k=rating]');
  assert.equal(await c.locator('h2').innerText(), 'Night rating');
  const vals = await c.locator('svg text.bv').evaluateAll((ts) => ts.map((t) => t.textContent));
  assert.deepEqual(vals, ['0 · 0%', '0 · 0%', '1 · 100%']);
  await done();
});

test('night rating: not asked after noon or while unrated nights are old; changed in the edit box (v3.35)', async () => {
  const p = await phone({ now: at(D0, 0, 12, 30), storage: { entries: madeUpHistory(D0, 10), settings: S3 } });
  assert.equal(await p.page.locator('#rate').isVisible(), false, 'not after noon');
  // the wake-up row on Today opens last night: rate it Bad there, then clear it again
  const night = (await p.storage('entries'))
    .filter((e) => e.type === 'night' && e.end)
    .sort((a, b) => b.end - a.end)[0];
  await p.page.evaluate((id) => openEdit(id), night.id);
  const box = p.page.locator('#erate');
  assert.equal(await box.isVisible(), true);
  await box.getByRole('button', { name: 'Bad' }).click();
  assert.equal(await box.locator('button.on').innerText(), 'Bad');
  await p.page.click('#esave');
  await until(async () => (await p.storage('entries')).find((e) => e.id === night.id).rating === 1);
  await p.page.evaluate((id) => openEdit(id), night.id);
  assert.equal(await box.locator('button.on').innerText(), 'Bad');
  await box.getByRole('button', { name: 'Bad' }).click(); // tap again: no rating
  assert.equal(await box.locator('button.on').count(), 0);
  await p.page.click('#esave');
  await until(async () => !('rating' in (await p.storage('entries')).find((e) => e.id === night.id)));
  // a nap has no rating row
  const nap1 = (await p.storage('entries')).find((e) => e.type === 'nap');
  await p.page.evaluate((id) => openEdit(id), nap1.id);
  assert.equal(await box.isVisible(), false);
  await done();
});

test('History: the other nights of a day are listed under Other entries, flagged, and can be deleted (v3.37, v3.41)', async () => {
  // yesterday (13 Oct): bedtime 18:30, Wake up tapped by mistake at 20:50, two nights started and stopped, then the
  // real night logged again from 18:45 until this morning
  const E = madeUpHistory(D0, 10).filter((e) => !(e.type === 'night' && e.start >= at(D0, -1, 12, 0)));
  E.push(
    { id: 'mis1', type: 'night', start: at(D0, -1, 18, 30), end: at(D0, -1, 20, 50) },
    { id: 'mis2', type: 'night', start: at(D0, -1, 20, 50), end: at(D0, -1, 20, 50) + 13e3 },
    { id: 'real', type: 'night', start: at(D0, -1, 18, 45), end: at(D0, 0, 6, 5) },
  );
  const p = await phone({ now: at(D0, 0, 12, 0), storage: { entries: E, settings: S3 } });
  await p.page.click('#t-hist');
  await p.page.locator('#cal button', { hasText: /^13$/ }).click();
  const rows = p.page.locator('#day .tl').first(); // the day view; Other entries is the second list
  assert.match(await rows.innerText(), /Bedtime\s+18:45/);
  assert.match(await rows.innerText(), /⚠ overlaps the night 18:30–20:50/, 'the real night is flagged too');
  assert.match(await p.text('#day .allh'), /Other entries/);
  const shorts = p.page.locator('#day .tl').nth(1).locator(':scope > *');
  assert.equal(await shorts.count(), 2);
  const first = await shorts.first().innerText();
  assert.ok(first.includes('18:30–20:50') && first.includes('⚠ night under 4 hours, not counted'), first);
  await shorts.first().click();
  assert.equal(await p.page.inputValue('#es'), '18:30');
  await p.page.click('#edel');
  assert.equal(
    (await p.storage('entries')).some((e) => e.id === 'mis1'),
    false,
  );
  assert.equal(await shorts.count(), 1);
  await done();
});

test('Wake up on a night under 7 hours asks first; a normal morning does not (v3.37)', async () => {
  const E = madeUpHistory(D0, 10, { noLastNight: true });
  E.push({ id: 'tonight', type: 'night', start: at(D0, -1, 18, 30), end: null });
  const p = await phone({ now: at(D0, -1, 20, 50), storage: { entries: E, settings: S3 } });
  p.answers.push(false);
  await p.page.getByRole('button', { name: 'Wake up' }).click();
  assert.match(p.dialogs.at(-1).message, /The night has only lasted 2h.20m\. End it now\?/);
  assert.equal((await p.storage('entries')).find((e) => e.id === 'tonight').end, null, 'cancelled: still asleep');
  await done();
  const q = await phone({ now: at(D0, 0, 6, 10), storage: { entries: E, settings: S3 } });
  await q.page.getByRole('button', { name: 'Wake up' }).click();
  assert.equal(q.dialogs.length, 0);
  assert.equal((await q.storage('entries')).find((e) => e.id === 'tonight').end, at(D0, 0, 6, 10));
  await done();
});

test('All entries under a History day, the Entry log in Settings, and switching an entry between nap and night (v3.38)', async () => {
  const id = (t) => t.toString(36) + 'zz99';
  const E = madeUpHistory(D0, 10).filter((e) => !(e.type === 'night' && e.start >= at(D0, -1, 12, 0)));
  E.push(
    {
      id: id(at(D0, -1, 18, 35)),
      type: 'night',
      start: at(D0, -1, 18, 30),
      end: at(D0, -1, 20, 50),
      upd: at(D0, -1, 20, 50),
    },
    {
      id: id(at(D0, -1, 20, 52)),
      type: 'night',
      start: at(D0, -1, 18, 45),
      end: at(D0, 0, 6, 5),
      upd: at(D0, 0, 6, 5),
    },
  );
  const p = await phone({ now: at(D0, 0, 12, 0), storage: { entries: E, settings: S3 } });
  // History: Other entries holds the night that is not the bedtime, with created / changed times
  await p.page.click('#t-hist');
  await p.page.locator('#cal button', { hasText: /^13$/ }).click();
  assert.match(await p.text('#day .allh'), /Other entries/);
  const other = await p.page.locator('#day .tl').nth(1).locator(':scope > *').allInnerTexts();
  assert.equal(other.length, 1);
  assert.ok(other[0].startsWith('Night') && other[0].includes('18:30–20:50'), other[0]);
  assert.ok(other[0].includes('created 18:35:00') && other[0].includes('changed 20:50:00'), other[0]);
  // Settings > Entry log: last changed first, grouped by the day of the change
  await p.page.click('#cog');
  await p.page.getByRole('button', { name: 'Entry log' }).click();
  assert.equal(await p.page.locator('#ldlg').isVisible(), true);
  assert.equal(await p.page.locator('#sdlg').isVisible(), false);
  const first = await p.page.locator('#lbody .tl').first().locator(':scope > *').first().innerText();
  assert.ok(first.startsWith('Night') && first.includes('13 Oct 18:45–06:05'), first);
  // tap the short night: the edit box opens; switch it to a nap and save
  await p.page.locator('#lbody .tl > *', { hasText: /13 Oct 18:30–20:50/ }).click();
  assert.equal(await p.page.locator('#ldlg').isVisible(), false);
  assert.equal(await p.text('#dt'), 'Night sleep · 10-13');
  assert.equal(await p.page.locator('#etype button.on').innerText(), 'Night');
  await p.page.locator('#etype').getByRole('button', { name: 'Nap' }).click();
  assert.equal(await p.text('#dt'), 'Nap · 10-13');
  assert.equal(await p.text('#esl'), 'Start');
  assert.equal(await p.page.locator('#erate').isVisible(), false);
  await p.page.click('#esave');
  const saved = (await p.storage('entries')).find((e) => e.id === id(at(D0, -1, 18, 35)));
  assert.equal(saved.type, 'nap');
  assert.equal(saved.upd, at(D0, 0, 12, 0), 'the change is stamped');
  // v3.39: Save brings the log back, already showing the change; so does Cancel
  await until(() => p.page.locator('#ldlg').isVisible()); // back in the log after Save
  const fixed = await p.page.locator('#lbody .tl > *', { hasText: /13 Oct 18:30–20:50/ }).innerText();
  assert.ok(fixed.startsWith('Nap'), fixed);
  await p.page.locator('#lbody .tl > *', { hasText: /13 Oct 18:45–06:05/ }).click();
  await p.page.click('#ecancel');
  await until(() => p.page.locator('#ldlg').isVisible()); // back in the log after Cancel
  // Close at the top and at the bottom
  const closes = p.page.locator('#ldlg').getByRole('button', { name: 'Close' });
  assert.equal(await closes.count(), 2);
  await closes.first().click();
  assert.equal(await p.page.locator('#ldlg').isVisible(), false);
  // from History, the edit box goes back to History, not the log
  await p.page.locator('#day .tl').first().locator(':scope > *', { hasText: 'Bedtime' }).click();
  await p.page.click('#ecancel');
  await p.page.waitForTimeout(200);
  assert.equal(await p.page.locator('#ldlg').isVisible(), false);
  await done();
});

test('Settings: Export data on the left with its period on the right, Import data on the row below (v3.40)', async () => {
  const p = await phone({ now: at(D0, 0, 12, 0), storage: { entries: madeUpHistory(D0, 3), settings: S3 } });
  await p.page.click('#cog');
  const box = async (s) => p.page.locator(s).boundingBox();
  const [exp, sel, imp, dlg] = [await box('#bkexp'), await box('#bkrange'), await box('#bkimp'), await box('#sdlg')];
  assert.ok(exp.x < sel.x, 'Export left of the period');
  assert.ok(Math.abs(exp.y + exp.height / 2 - (sel.y + sel.height / 2)) < 4, 'same row');
  assert.ok(dlg.x + dlg.width - (sel.x + sel.width) < 40, 'period on the right edge');
  assert.ok(imp.y > sel.y + sel.height - 2 && Math.abs(imp.x - exp.x) < 2, 'Import below, aligned with Export');
  await done();
});

test('likely mistakes: a line on Today, an amber dot in History, the reason on the row, resolved with Looks right (v3.41)', async () => {
  const E = madeUpHistory(D0, 10);
  const n1 = E.find((e) => e.type === 'nap' && e.start >= at(D0, -1, 0, 0));
  E.push({ id: 'dup', type: 'nap', start: n1.start + 10 * 6e4, end: n1.end + 5 * 6e4 }); // logged twice by mistake
  const p = await phone({ now: at(D0, 0, 12, 0), storage: { entries: E, settings: S3 } });
  const line = p.page.locator('#planfoot .review');
  assert.equal(await line.innerText(), '⚠ 2 entries yesterday look like a mistake · review');
  await line.click();
  assert.equal(await p.page.locator('#v-hist').isVisible(), true);
  assert.match(await p.text('#day h2'), /Tuesday 13 October/);
  assert.equal(await p.page.locator('#cal button.warn').count(), 1);
  assert.match(await p.page.locator('#cal button.warn').innerText(), /^13/);
  const dot = await p.page
    .locator('#cal button.warn')
    .evaluate((b) => getComputedStyle(b, '::after').backgroundColor + ' on ' + getComputedStyle(b).backgroundColor);
  assert.equal(dot, 'rgb(20, 22, 58) on rgb(255, 181, 71)', 'dark dot on the selected (amber) day');
  const naps = p.page.locator('#day .tl').first().locator(':scope > *', { hasText: '⚠ overlaps the nap' });
  assert.equal(await naps.count(), 2);
  assert.equal(await p.page.locator('#day .allh').count(), 0, 'no Other entries on this day');
  // the real nap: Looks right resolves it; the duplicate stays flagged until it is deleted
  await naps.first().click();
  assert.match(await p.text('#ewhy'), /⚠ overlaps the nap/);
  await p.page.getByRole('button', { name: 'Looks right' }).click();
  assert.equal((await p.storage('entries')).find((e) => e.id === n1.id).ok, true);
  assert.equal(await naps.count(), 1);
  await naps.first().click();
  await p.page.click('#edel');
  assert.equal(await p.page.locator('#cal button.warn').count(), 0);
  await p.page.click('#t-today');
  assert.equal(await line.count(), 0, 'nothing left to review');
  await done();
});
