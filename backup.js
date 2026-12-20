// Nap Log: export and import of the data (Settings > Export data / Import data), plus the validators every synced or
// typed-in value goes through (isValidEntry, cleanSettings). Pure: no screen, storage, network or clock here (`now` is always passed in),
// so tests/backup.test.mjs can run it directly in Node. index.html loads this file before its own script.
//
// An export never contains the family code or any other secret: makeExport only copies the fields listed below.

// ---------- validators (used for everything read from Firestore, localStorage or an imported file) ----------
// an entry: id is a short safe word (it ends up inside onclick="..." attributes), type is nap or night, times are numbers
const isValidEntry = (e) =>
  !!e &&
  typeof e.id === 'string' &&
  /^[\w-]{1,64}$/.test(e.id) &&
  (e.type === 'nap' || e.type === 'night') &&
  Number.isFinite(e.start) &&
  (e.end == null || Number.isFinite(e.end));
// a night's rating (v3.35, tapped the morning after): 1 bad, 2 okay, 3 good; anything else counts as not rated
const nightRating = (e) => (e && e.type === 'night' && [1, 2, 3].includes(e.rating) ? e.rating : null);
// settings: always returns safe values (bad or missing ones fall back to the defaults)
const cleanSettings = (s) => ({
  targetNaps: Math.min(8, Math.max(1, Math.round(+(s && s.targetNaps)) || 4)),
  bedtime: /^([01]\d|2[0-3]):[0-5]\d$/.test(s && s.bedtime) ? s.bedtime : '19:30',
});

const Backup = (() => {
  const FORMAT = 'nap-log-export',
    VERSION = 5; // bump VERSION only when the file layout changes; keep reading old ones
  // version history: 1 = entries, settings, extraNaps, prefs; 2 (v3.30) adds `unusual`, the days marked unusual;
  // 3 (v3.35) adds `rating` to nights (1 bad, 2 okay, 3 good); 4 (v3.38) adds `upd`, when an entry was last changed;
  // 5 (v3.41) adds `ok: true`, an entry resolved with "Looks right" (not flagged as a likely mistake)
  const DAY = 864e5,
    MAXBYTES = 5e6,
    MAXENTRIES = 50000,
    EARLIEST = Date.UTC(2020, 0, 1);
  const P = (n) => String(n).padStart(2, '0');
  // a list of days 'YYYY-MM-DD' (the unusual days): valid real dates only, sorted, no repeats, at most 400
  const isDayString = (d) => {
    if (typeof d !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
    const [y, m, day] = d.split('-').map(Number),
      t = new Date(y, m - 1, day);
    return t.getMonth() === m - 1 && t.getDate() === day;
  };
  const cleanDays = (list) => (Array.isArray(list) ? [...new Set(list.filter(isDayString))].sort().slice(-400) : []);
  const localDay = (t) => {
    const d = new Date(t);
    return d.getFullYear() + '-' + P(d.getMonth() + 1) + '-' + P(d.getDate());
  };
  const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
  const isInt = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;

  // the prediction saved with an entry (plan.js predFor): {s: ms, len: min, n: nap number (naps only), v: app version}
  const okPred = (p) =>
    isObj(p) &&
    Number.isFinite(p.s) &&
    Number.isFinite(p.len) &&
    (p.n == null || isInt(p.n, 1, 20)) &&
    (p.v == null || (typeof p.v === 'string' && /^[\w.-]{1,16}$/.test(p.v)) || Number.isFinite(p.v));
  // only the known fields are kept, so nothing unexpected travels in or out
  const cleanE = (e) => {
    const o = { id: e.id, type: e.type, start: e.start, end: e.end == null ? null : e.end };
    if (okPred(e.pred)) {
      const { s, len, n, v } = e.pred;
      o.pred = { s, len };
      if (n != null) o.pred.n = n;
      if (v != null) o.pred.v = v;
    }
    if (nightRating(e)) o.rating = e.rating; // a broken rating is dropped, the night is kept
    if (Number.isFinite(e.upd) && e.upd >= EARLIEST) o.upd = e.upd; // when it was last changed (v3.38)
    if (e.ok === true) o.ok = true; // resolved: "Looks right" (v3.41)
    return o;
  };

  // ---------- export ----------
  // The days to export: 'all', a number of days ending today ('7' = today and the 6 days before), or two dates
  // (YYYY-MM-DD, from and to, both included, in either order). Returns {from, to} as the start of the first day and the
  // start of the day after the last one (local time, so clock-change days are whole), null for everything, or
  // {error} for dates that are missing or invalid.
  const parseDay = (s) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || '');
    if (!m) return null;
    const d = new Date(+m[1], +m[2] - 1, +m[3]);
    return d.getMonth() === +m[2] - 1 && d.getDate() === +m[3] ? d : null;
  };
  const dayStart = (iso) => {
    const [y, m, d] = iso.split('-').map(Number);
    return new Date(y, m - 1, d).getTime();
  };
  const dayAfter = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime();
  function exportPeriod(choice, now, fromDay, toDay) {
    if (!choice || choice === 'all') return null;
    if (choice === 'custom') {
      let a = parseDay(fromDay),
        b = parseDay(toDay);
      if (!a || !b) return { error: 'Choose both dates.' };
      if (a > b) [a, b] = [b, a];
      return { from: a.getTime(), to: dayAfter(b) };
    }
    const n = parseInt(choice, 10);
    if (!(n >= 1 && n <= 3660)) return null;
    const today = new Date(now);
    return {
      from: new Date(today.getFullYear(), today.getMonth(), today.getDate() - n + 1).getTime(),
      to: dayAfter(today),
    };
  }
  // state: {entries, settings, extraNaps, unusual, prefs:{statsN, pushOff}}; anything else in it (the family code) is
  // ignored. unusual: the days marked unusual in History (with a period, only those in it).
  // period ({from, to} from exportPeriod, or null): only the naps and nights that start in it. The file layout is the
  // same either way, so an import of a shorter file works as before (Merge adds it; Replace keeps only what is in it).
  function makeExport(state, now, appVer, period) {
    const seen = new Set(),
      entries = [];
    for (const e of state.entries || [])
      if (isValidEntry(e) && !seen.has(e.id) && (!period || (e.start >= period.from && e.start < period.to))) {
        seen.add(e.id);
        entries.push(cleanE(e));
      }
    entries.sort((a, b) => a.start - b.start || (a.id < b.id ? -1 : 1));
    const x = state.extraNaps,
      p = state.prefs || {};
    return {
      format: FORMAT,
      version: VERSION,
      app: String(appVer || ''),
      exportedAt: now,
      settings: cleanSettings(state.settings),
      extraNaps: isObj(x) && /^\d{4}-\d{2}-\d{2}$/.test(x.day) && isInt(+x.n, -8, 3) ? { day: x.day, n: +x.n } : null,
      prefs: { statsN: [7, 14, 30].includes(+p.statsN) ? +p.statsN : 30, pushOff: !!p.pushOff },
      unusual: cleanDays(state.unusual).filter(
        (d) => !period || (dayStart(d) >= period.from && dayStart(d) < period.to),
      ),
      entries,
    };
  }
  // nap-log-2026-12-06.json, or for a period nap-log-2026-11-07-to-2026-12-06.json (the last day included)
  const fileName = (now, period) =>
    period
      ? `nap-log-${localDay(period.from)}-to-${localDay(period.to - 12 * 36e5)}.json`
      : `nap-log-${localDay(now)}.json`;
  const toText = (obj) => JSON.stringify(obj, null, 1);

  // ---------- import ----------
  // Checks the whole file before anything is written. Returns {ok:true, data, summary} or {ok:false, error} with a
  // plain-text error for the screen. Fields that older exports may lack (settings, extraNaps, prefs, app, exportedAt,
  // pred, end) are optional; anything present must be valid, or the whole file is refused.
  function parseImport(text, now) {
    const fail = (error) => ({ ok: false, error });
    if (typeof text !== 'string' || !text.trim()) return fail('The file is empty.');
    if (text.length > MAXBYTES) return fail('The file is too large to be a Nap Log export.');
    let j;
    try {
      j = JSON.parse(text);
    } catch {
      return fail('This is not a JSON file.');
    }
    if (!isObj(j) || j.format !== FORMAT) return fail('This is not a Nap Log export.');
    if (!Number.isInteger(j.version) || j.version < 1) return fail('The export has no valid format version.');
    if (j.version > VERSION)
      return fail(
        `This export was made by a newer version of Nap Log (format ${j.version}). Update the app first (Settings > Check for updates).`,
      );
    if (!Array.isArray(j.entries)) return fail('The export has no list of entries.');
    if (j.entries.length > MAXENTRIES) return fail('The export has too many entries.');
    const ids = new Set(),
      entries = [];
    for (let i = 0; i < j.entries.length; i++) {
      const e = j.entries[i],
        where = `Entry ${i + 1}`;
      if (isObj(e) && !('end' in e)) e.end = null; // very old layout: no end field means still running
      if (!isValidEntry(e)) return fail(`${where} is not a valid nap or night.`);
      if (ids.has(e.id)) return fail(`${where} has the same id as an earlier entry.`);
      ids.add(e.id);
      if (e.start < EARLIEST || e.start > now + DAY) return fail(`${where} has an impossible start time.`);
      if (e.end != null && (e.end < e.start || e.end - e.start > DAY))
        return fail(`${where} ends before it starts or lasts more than a day.`);
      if (e.end == null && now - e.start > DAY)
        return fail(`${where} has no end time and started more than a day ago.`);
      if (e.pred != null && !okPred(e.pred)) return fail(`${where} has a broken saved prediction.`);
      entries.push(cleanE(e));
    }
    let settings = null;
    if (j.settings != null) {
      const s = j.settings;
      if (!isObj(s) || !isInt(s.targetNaps, 1, 8) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(s.bedtime))
        return fail('The settings in the file are not valid.');
      settings = cleanSettings(s);
    }
    let extraNaps = null;
    if (j.extraNaps != null) {
      const x = j.extraNaps;
      if (!isObj(x) || !/^\d{4}-\d{2}-\d{2}$/.test(x.day) || !isInt(x.n, -8, 3))
        return fail('The added extra naps in the file are not valid.');
      extraNaps = { day: x.day, n: x.n };
    }
    // version 2: the days marked unusual (older files have none)
    let unusual = null;
    if (j.unusual != null) {
      if (!Array.isArray(j.unusual) || j.unusual.length > 400 || !j.unusual.every(isDayString))
        return fail('The unusual days in the file are not valid.');
      unusual = cleanDays(j.unusual);
    }
    let prefs = null;
    if (j.prefs != null) {
      const p = j.prefs;
      if (
        !isObj(p) ||
        (p.statsN != null && ![7, 14, 30].includes(p.statsN)) ||
        (p.pushOff != null && typeof p.pushOff !== 'boolean')
      )
        return fail('The preferences in the file are not valid.');
      prefs = {};
      if (p.statsN != null) prefs.statsN = p.statsN;
    }
    if (j.app != null && !(typeof j.app === 'string' && /^[\w.-]{0,16}$/.test(j.app)))
      return fail('The app version in the file is not valid.');
    if (j.exportedAt != null && !Number.isFinite(j.exportedAt))
      return fail('The export date in the file is not valid.');
    entries.sort((a, b) => a.start - b.start || (a.id < b.id ? -1 : 1));
    return {
      ok: true,
      data: { entries, settings, extraNaps, prefs, unusual },
      summary: { ...summarize(entries), version: j.version, app: j.app || null, exportedAt: j.exportedAt ?? null },
    };
  }

  // how many entries and which days they cover (for the preview)
  function summarize(entries) {
    const naps = entries.filter((e) => e.type === 'nap').length,
      ts = entries.map((e) => e.start);
    return {
      count: entries.length,
      naps,
      nights: entries.length - naps,
      first: ts.length ? Math.min(...ts) : null,
      last: ts.length ? Math.max(...ts) : null,
    };
  }

  // What an import will do. existing = every entry stored now (all of them, not just the live 14 days).
  //   merge:   add the entries whose id is not there yet; existing entries are never changed
  //   replace: the log becomes exactly the file: every file entry is written, every other entry is deleted
  // Returns {put: entries to write, del: ids to delete, result: the log afterwards, added, kept, removed}
  function planImport(existing, incoming, mode) {
    const have = new Map(existing.map((e) => [e.id, e]));
    if (mode === 'replace') {
      const inc = new Set(incoming.map((e) => e.id)),
        del = [...have.keys()].filter((id) => !inc.has(id));
      return {
        mode,
        put: incoming.slice(),
        del,
        result: incoming.slice(),
        added: incoming.filter((e) => !have.has(e.id)).length,
        kept: 0,
        removed: del.length,
      };
    }
    const put = incoming.filter((e) => !have.has(e.id));
    return {
      mode: 'merge',
      put,
      del: [],
      result: existing.concat(put),
      added: put.length,
      kept: incoming.length - put.length,
      removed: 0,
    };
  }

  return {
    FORMAT,
    VERSION,
    exportPeriod,
    makeExport,
    fileName,
    toText,
    parseImport,
    summarize,
    planImport,
    cleanE,
    okPred,
  };
})();

if (typeof module !== 'undefined') module.exports = { isValidEntry, nightRating, cleanSettings, Backup };
