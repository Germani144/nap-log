// Nap Log core: small pure functions (no screen, storage, network or clock; "now" is passed in), shared by the app
// files and tested directly in Node (tests/core.test.mjs). Loaded after plan.js and backup.js, before the app files.

// ---------- HTML ----------
// Everything put into HTML that came from the shared log, a file or typing is escaped first.
const escapeHtml = (v) => String(v).replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';');

// Tap actions in generated HTML: tapAction('edit', { id }) gives ' data-act="edit" data-id="…"'. One listener in main.js runs
// them (the Content-Security-Policy forbids inline onclick code). Values are escaped like everything else.
const tapAction = (name, data = {}) =>
  ` data-act="${name}"` +
  Object.entries(data)
    .map(([k, v]) => ` data-${k}="${escapeHtml(v)}"`)
    .join('');

// ---------- entries ----------
// What the app expected for a logged nap or night (its saved prediction, see predBefore in plan.js) next to what
// happened, for the plan rows. start/end in ms, len in minutes; the offsets are in whole minutes, positive = later or
// longer than planned, null while it is still running. For a night, end is the expected wake-up: its real bedtime
// plus the expected night length (as in the accuracy chart), so lenOff is also how early or late she woke up.
// null without a saved prediction (entries from before v2.13, or no data then).
function planVsReal(e) {
  const p = e && e.pred;
  if (!p || !(p.s > 0) || !(p.len > 0)) return null;
  const start = e.type === 'night' ? e.start : p.s;
  return {
    start: p.s,
    end: start + p.len * 6e4,
    len: p.len,
    startOff: Math.round((e.start - p.s) / 6e4),
    lenOff: e.end ? Math.round((e.end - e.start) / 6e4 - p.len) : null,
  };
}
// Resume: only the most recent nap or night can be started again (its end removed), and only while nothing is running,
// for example when she wakes up and falls asleep again a few minutes later.
function canResume(list, id) {
  if (list.some((e) => !e.end)) return false;
  const last = list.reduce((a, e) => (!a || e.start > a.start ? e : a), null);
  return !!last && last.id === id;
}
// The same nap or night logged twice (same type, start and end, different ids; for example once imported and once
// logged) counts once. The copy with a saved prediction is kept, otherwise the first one.
function withoutDuplicates(list) {
  const kept = new Map();
  for (const e of list) {
    const k = e.type + '|' + e.start + '|' + e.end,
      had = kept.get(k);
    if (!had || (!had.pred && e.pred)) kept.set(k, e);
  }
  return list.filter((e) => kept.get(e.type + '|' + e.start + '|' + e.end) === e);
}

// ---------- typed times ----------
// A typed "HH:MM" on a given day (local midnight) as a timestamp.
const timeOnDay = (day, v) => {
  const [h, m] = v.split(':').map(Number);
  const d = new Date(day);
  d.setHours(h, m, 0, 0);
  return +d;
};

// time fields are typed (numeric keypad), not picked on the clock dial: "1437" -> 14:37, "730" -> 07:30, "9" -> 09:00
function parseTypedTime(v) {
  v = String(v || '').trim();
  if (!v) return '';
  let h, m;
  if (v.includes(':')) {
    [h, m] = v.split(':').map((x) => x.replace(/\D/g, ''));
    m = m || '0';
  } else {
    const d = v.replace(/\D/g, '');
    if (!d) return null;
    if (d.length <= 2) {
      h = d;
      m = '0';
    } else if (d.length === 3) {
      h = d[0];
      m = d.slice(1);
    } else {
      h = d.slice(0, 2);
      m = d.slice(2, 4);
    }
  }
  h = +h;
  m = +m;
  if (!(h >= 0 && h < 24 && m >= 0 && m < 60)) return null;
  return String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0');
}

// ---------- extra naps ----------
// How many naps were added to (or, below 0, taken out of) today's plan by hand ("＋ Add extra nap", "− One nap fewer
// today", v3.33): stored = {day: 'YYYY-MM-DD', n} (family document or this phone), todayIso = today's date. Only
// today's value counts, kept between -8 and 3.
const EXTRA_MIN = -8,
  EXTRA_MAX = 3;
function extraNapsFrom(stored, todayIso) {
  return stored && stored.day === todayIso ? Math.max(EXTRA_MIN, Math.min(EXTRA_MAX, Math.round(+stored.n) || 0)) : 0;
}

// ---------- unusual days ----------
// Days the parents marked in History as unusual (sick, travelling), as 'YYYY-MM-DD'. They stay in History and in the
// day totals, but the plan does not learn from them, and Statistics leaves them out of its lines and averages.
// Stored in the family document (or on this phone when not sharing): a clean, sorted list, at most the last 400 days.
const localIsoDay = (t) => {
  const d = new Date(t);
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
};
function cleanUnusual(list) {
  if (!Array.isArray(list)) return [];
  const ok = list.filter((d) => {
    if (typeof d !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
    const [y, m, day] = d.split('-').map(Number),
      t = new Date(y, m - 1, day);
    return t.getMonth() === m - 1 && t.getDate() === day;
  });
  return [...new Set(ok)].sort().slice(-400);
}
// Whether an entry belongs to an unusual day (the day it starts on). odd = a Set of 'YYYY-MM-DD'.
const onUnusualDay = (e, odd) => odd.has(localIsoDay(e.start));
// What the plan may learn from: every entry except those of unusual days before today. Today always counts for
// today's own plan (even when marked), and the night that ends today or is still running is kept, so this morning's
// wake-up stays known.
function withoutUnusual(list, unusual, now) {
  if (!unusual || !unusual.length) return list;
  const odd = new Set(unusual),
    today = localIsoDay(now);
  return list.filter((e) => {
    const d = localIsoDay(e.start);
    if (!odd.has(d) || d >= today) return true;
    return e.type === 'night' && (!e.end || localIsoDay(e.end) >= today);
  });
}

// ---------- reminders ----------
// What to write into the family document so the push sender (sender/notify.mjs) sends the right reminder, or null for
// nothing. want = the plan's next reminder ({key, at, event, label, time}, from makePlan) or null; doc = the family
// document now; now = ms.
function reminderUpdate(want, doc, now) {
  const st = doc;
  if (/^test-/.test(st.notifyKey || '') && st.notifySent !== st.notifyKey && now - (st.notifyAt || 0) < 30 * 60000)
    return null; // a test is waiting for the sender
  const pending = !!st.notifyAt && (st.notifyEvent || 0) > now && st.notifySent !== st.notifyKey;
  const full = {
    notifyAt: want && want.at,
    notifyEvent: want && want.event,
    notifyKey: want && want.key,
    notifyLabel: want && want.label,
    notifyTime: want && want.time,
    notifyText: '',
  };
  let out = null;
  if (!want)
    out = pending ? { notifyAt: 0 } : null; // asleep, bedtime logged, or no data: cancel what is waiting
  else if (want.key !== st.notifyKey)
    out = want.at > now ? full : pending ? { notifyAt: 0 } : null; // a new event (or it is already < 30 min away)
  else if (
    st.notifySent !== st.notifyKey &&
    want.at > now &&
    (!st.notifyAt || Math.abs(want.at - st.notifyAt) >= 5 * 60000)
  )
    out = full; // same event, time moved
  return out;
}

// ---------- push ----------
// The VAPID public key (base64url) as bytes, for pushManager.subscribe.
const base64UrlToBytes = (s) => {
  s = s.replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  return Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
};
// Which kind of phone a push subscription belongs to (saved with it, for debugging).
const deviceName = (userAgent) =>
  /iPhone|iPad|iPod/.test(userAgent) ? 'iPhone' : /Android/.test(userAgent) ? 'Android' : 'other';

// ---------- this copy's settings ----------
// Whether js/config.js belongs to the address the app runs at (its APP_ADDRESS). A copy someone made of the app runs at
// another address and must not use the original's Firebase project or push key. localhost and 127.0.0.1 are for tests.
function configAppliesHere(appAddress, origin) {
  if (!appAddress) return false;
  if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return true;
  try {
    return new URL(appAddress).origin === origin;
  } catch {
    return false;
  }
}

// ---------- updates ----------
// ---------- entry log (v3.38) ----------
// When an entry was created: its id starts with the creation time in base 36 (newId in state.js). null for an id that
// does not (made by hand, or by a test) or gives an impossible time.
function createdAt(e, nowMs) {
  const m = /^([0-9a-z]{8})/.exec((e && e.id) || '');
  if (!m) return null;
  const t = parseInt(m[1], 36);
  return t >= Date.UTC(2020, 0, 1) && t <= nowMs + 864e5 ? t : null;
}
// When it was last changed: `upd`, saved with every change since v3.38; before that, when it was created.
const changedAt = (e, nowMs) => (Number.isFinite(e.upd) ? e.upd : createdAt(e, nowMs));
// The Entry log in Settings: the naps and nights that started in the last `days` days, last changed first (then the
// latest start first).
function entryLog(list, nowMs, days = 14) {
  return list
    .filter((e) => e.start >= nowMs - days * 864e5)
    .sort((a, b) => (changedAt(b, nowMs) || 0) - (changedAt(a, nowMs) || 0) || b.start - a.start);
}

// ---------- likely mistakes (v3.41) ----------
// The entries that look like a mistake, each with why: {id: reason}. A night under 4 hours, a nap under 5 minutes or
// over 4 hours, and any two entries that overlap in time (both are flagged; a running one lasts until now). An entry
// resolved with "Looks right" (ok: true) is never flagged; fixing or deleting the other one clears an overlap.
function suspectEntries(list, nowMs) {
  const out = {},
    end = (e) => (e.end == null ? nowMs : e.end),
    hm = (t) => new Date(t).toTimeString().slice(0, 5),
    name = (e) => `${e.type === 'nap' ? 'nap' : 'night'} ${hm(e.start)}${e.end ? '–' + hm(e.end) : ''}`,
    flag = (e, why) => {
      if (!e.ok && !out[e.id]) out[e.id] = why;
    };
  for (const e of list) {
    const len = (end(e) - e.start) / 6e4;
    if (e.type === 'night' && e.end != null && len < 240) flag(e, 'night under 4 hours, not counted');
    if (e.type === 'nap' && e.end != null && len < 5) flag(e, 'nap under 5 minutes');
    if (e.type === 'nap' && len > 240) flag(e, 'nap over 4 hours');
  }
  const s = [...list].sort((a, b) => a.start - b.start);
  for (let i = 0; i < s.length; i++)
    for (let j = i + 1; j < s.length && s[j].start < end(s[i]); j++) {
      flag(s[i], 'overlaps the ' + name(s[j]));
      flag(s[j], 'overlaps the ' + name(s[i]));
    }
  return out;
}

// The version the server's sw.js carries in its cache name (kept equal to VER), or null. Older versions read it with the
// same regex, so the cache-name line in sw.js keeps exactly this shape.
const versionInSw = (swText) => (/C=P\+'v([\d.]+)'/.exec(swText) || [])[1] || null;

if (typeof module !== 'undefined')
  module.exports = {
    escapeHtml,
    tapAction,
    withoutDuplicates,
    canResume,
    cleanUnusual,
    onUnusualDay,
    withoutUnusual,
    planVsReal,
    timeOnDay,
    parseTypedTime,
    extraNapsFrom,
    reminderUpdate,
    base64UrlToBytes,
    deviceName,
    configAppliesHere,
    versionInSw,
    createdAt,
    changedAt,
    entryLog,
    suspectEntries,
  };
