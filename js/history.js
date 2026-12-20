// The History tab: the month calendar and the selected day.

const loadedMonths = new Set();
let historyNote = '';

// shared mode: fetch the part of the viewed month that is older than the live sync window (once per month)
function loadShownMonth() {
  if (!db) return;
  const from = +shownMonth,
    to = +new Date(shownMonth.getFullYear(), shownMonth.getMonth() + 1, 1),
    upto = Math.min(to, startOfDay(Date.now()) - 14 * DAY);
  if (upto <= from || loadedMonths.has(from)) return;
  loadedMonths.add(from);
  familyRef()
    .collection('entries')
    .where('start', '>=', from - DAY)
    .where('start', '<', upto)
    .get()
    .then((q) => {
      q.docs.forEach((d) => {
        const e = d.data();
        if (isValidEntry(e)) olderEntries[e.id] = e;
      });
      historyNote = q.size ? '' : 'No older entries found in the shared log for this month.';
      renderHistory();
    })
    .catch((e) => {
      loadedMonths.delete(from);
      historyNote = 'Could not load older days: ' + escapeHtml((e && e.message) || e);
      renderHistory();
    });
}
function showMonth(y, m) {
  shownMonth = new Date(y, m, 1);
  const n = new Date();
  selectedDay =
    shownMonth.getFullYear() === n.getFullYear() && shownMonth.getMonth() === n.getMonth()
      ? startOfDay(Date.now())
      : +shownMonth;
  loadShownMonth();
  renderHistory();
}
function pickDay(t) {
  selectedDay = t;
  renderHistory();
}
function renderHistory() {
  if ($('#ldlg').open) fillEntryLog();
  if (currentTab !== 'hist') return;
  const y = shownMonth.getFullYear(),
    m = shownMonth.getMonth(),
    lead = (new Date(y, m, 1).getDay() + 6) % 7,
    dim = new Date(y, m + 1, 0).getDate(),
    all = allEntries(),
    has = new Set(),
    today = startOfDay(Date.now()),
    now = new Date(),
    odd = new Set(unusualDays()),
    sus = suspectEntries(all, Date.now()), // likely mistakes (v3.41): an amber dot on their days, a line on their rows
    susDays = new Set(all.filter((e) => sus[e.id]).map((e) => startOfDay(e.start)));
  all.forEach((e) => {
    has.add(startOfDay(e.start));
    if (e.type === 'night' && e.end) has.add(startOfDay(e.end));
  });
  const tot = {};
  all.forEach((e) => {
    if (e.type === 'nap' && e.end) tot[startOfDay(e.start)] = (tot[startOfDay(e.start)] || 0) + (e.end - e.start) / 6e4;
  });
  let c =
    ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'].map((x) => `<div class="h">${x}</div>`).join('') +
    '<span></span>'.repeat(lead);
  for (let d = 1; d <= dim; d++) {
    const t = +new Date(y, m, d),
      v = tot[t],
      bar =
        v && t < today
          ? `<u style="height:${Math.round(Math.min(12, Math.max(4, ((v - 120) / 150) * 8 + 5)))}px"></u>`
          : '';
    c += `<button class="${[t === selectedDay ? 'sel' : '', t === today ? 'today' : '', has.has(t) ? 'dot' : '', odd.has(isoDay(t)) ? 'odd' : '', susDays.has(t) ? 'warn' : ''].join(' ')}"${odd.has(isoDay(t)) ? ' aria-label="' + d + ', unusual day"' : susDays.has(t) ? ' aria-label="' + d + ', check an entry"' : ''}${tapAction('pick-day', { day: t })}>${d}${bar}</button>`;
  }
  $('#cal').innerHTML =
    `<div class="calhead"><button class="x" aria-label="Previous month"${tapAction('month', { y, m: m - 1 })}>‹</button><b>${shownMonth.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })}</b><button class="x" aria-label="Next month"${tapAction('month', { y, m: m + 1 })}>›</button></div><div class="cal">${c}</div><div class="leg">Each bar is that day's total nap time.${[...odd].some((x) => x.startsWith(y + '-' + String(m + 1).padStart(2, '0'))) ? ' Dashed: unusual day.' : ''} <button class="lnk" style="padding:0;margin:0 0 0 8px"${tapAction('month', { y: now.getFullYear(), m: now.getMonth() })}>Go to today</button></div>`;

  // selected day: wake-up (night that ended this day), naps, bedtime (night that started this day). Any other night that
  // started this day (a mis-tap under 4 hours, which the plan ignores: isNight in plan.js) is listed under "Other
  // entries", only when there is one (v3.41). A likely mistake gets an amber line on its row (suspectEntries).
  const warnLine = (e) => (sus[e.id] ? `<br><span class="warn">⚠ ${sus[e.id]}</span>` : '');
  const d = selectedDay,
    ns = all.filter((e) => e.type === 'nap' && startOfDay(e.start) === d).sort((a, b) => a.start - b.start),
    wk = all.find((e) => isNight(e) && e.end && startOfDay(e.end) === d),
    nightsHere = all.filter((e) => e.type === 'night' && startOfDay(e.start) === d).sort((a, b) => a.start - b.start),
    bd = nightsHere.find(isNight),
    others = nightsHere.filter((e) => e !== bd);
  let tl = '';
  if (wk)
    tl += planRow(
      ROW_ICONS.sun,
      '',
      'Wake-up',
      `<b>${clockTime(minuteOfDay(wk.end))}</b> &nbsp;slept ${duration((wk.end - wk.start) / 6e4)}${plannedFor(wk, 'wake').line}${notesLine([], plannedFor(wk, 'wake').off)}${warnLine(wk)}`,
      tapAction('edit', { id: wk.id }),
    );
  ns.forEach(
    (e, i) =>
      (tl += planRow(
        ROW_ICONS.check,
        '',
        'Nap ' + (i + 1),
        (e.end
          ? `<b>${clockTime(minuteOfDay(e.start))}–${clockTime(minuteOfDay(e.end))}</b> &nbsp;${duration((e.end - e.start) / 6e4)}`
          : `<b>${clockTime(minuteOfDay(e.start))}</b> &nbsp;ongoing`) +
          plannedFor(e, 'nap').line +
          notesLine([], plannedFor(e, 'nap').off) +
          warnLine(e),
        tapAction('edit', { id: e.id }),
      )),
  );
  if (bd)
    tl += planRow(
      ROW_ICONS.moon,
      '',
      'Bedtime',
      `<b>${clockTime(minuteOfDay(bd.start))}</b>${bd.end ? '' : ' &nbsp;sleeping'}${plannedFor(bd, 'bed').line}${notesLine([], plannedFor(bd, 'bed').off)}${warnLine(bd)}`,
      tapAction('edit', { id: bd.id }),
    );
  const total = ns.filter((e) => e.end).reduce((s, e) => s + (e.end - e.start) / 6e4, 0);
  // 06:00-20:00 strip of the day
  const X = (mm) => Math.min(100, Math.max(0, ((mm - 360) / 840) * 100));
  let strip = '';
  if (tl) {
    strip = '<div class="strip"><div class="ax"></div>';
    ns.filter((e) => e.end).forEach((e) => {
      strip += `<div class="blk" style="left:${X(minuteOfDay(e.start)).toFixed(2)}%;width:${Math.max(0.8, X(minuteOfDay(e.end)) - X(minuteOfDay(e.start))).toFixed(2)}%"></div>`;
    });
    if (bd)
      strip += `<div class="bed" style="left:${X(minuteOfDay(bd.start)).toFixed(2)}%"><svg width="26" height="26" viewBox="0 0 20 20"><path d="M13.5 3a8 8 0 1 0 3.5 14 6.5 6.5 0 0 1-3.5-14z" fill="#9C96F2" stroke="#1F2358" stroke-width="1.2"/></svg></div>`;
    [6, 9, 12, 15, 18].forEach(
      (h) => (strip += `<span class="tick" style="left:${X(h * 60).toFixed(2)}%">${h}</span>`),
    );
    strip += '</div>';
  }
  let h = `<h2>${new Date(d).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}</h2>`;
  const isOdd = odd.has(isoDay(d));
  if (isOdd)
    h += `<div class="oddday"><b>Unusual day</b> · left out of the plan and the Statistics lines <button class="lnk"${tapAction('unusual', { day: d })}>Undo</button></div>`;
  if (tl)
    h += `<div class="sum">${ns.length ? ns.length + ' nap' + (ns.length > 1 ? 's' : '') + ', ' + duration(total) + ' in total' : 'No naps logged'}</div>${strip}<div class="tl">${tl}</div>`;
  else h += '<div class="sum">Nothing logged for this day</div>';
  h +=
    `<div class="addrow"><button class="lnk"${tapAction('add', { type: 'nap', day: d })}>＋ Add nap</button>` +
    (bd ? '' : `<button class="lnk"${tapAction('add', { type: 'night', day: d })}>＋ Log bedtime</button>`) +
    '</div>';
  // unusual day (sick, travelling): left out of what the plan learns and of the Statistics lines; shared by both phones.
  // Marked: a note right under the date; not marked: a link at the bottom (only on days with something logged)
  if (!isOdd && tl)
    h += `<div class="addrow"><button class="lnk"${tapAction('unusual', { day: d })}>Mark as unusual day (sick, travelling)</button></div>`;
  if (historyNote && d < today - 14 * DAY) h += `<div class="mu" style="margin-top:8px">${historyNote}</div>`;
  // Other entries (v3.41; "All entries" in v3.38-3.40): the nights of this day that are not its bedtime, with when each
  // was created and last changed; tap one to fix or delete it (or switch its type). Hidden when there are none.
  if (others.length)
    h += `<h3 class="allh">Other entries <span class="mu">· not part of the day above</span></h3><div class="tl">${others.map((e) => entryRow(e, d, false, sus[e.id])).join('')}</div>`;
  $('#day').innerHTML = h;
}

// ---------- raw entries (v3.38): All entries under a History day, and the Entry log in Settings ----------
// a time stamp: HH:MM:SS, with the date in front when it is not on `refDay`
const stampTime = (t, refDay) =>
  (startOfDay(t) === refDay ? '' : new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) + ' ') +
  new Date(t).toTimeString().slice(0, 8);
// one entry: its type, start-end (with the date when `withDate`), length, a flag for a short or ongoing one, and when
// it was created and last changed. Tapping it opens the edit box.
function entryRow(e, refDay, withDate, why) {
  const now = Date.now(),
    made = createdAt(e, now),
    upd = Number.isFinite(e.upd) ? e.upd : null,
    date = withDate ? new Date(e.start).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) + ' ' : '',
    times = `${date}${clockTime(minuteOfDay(e.start))}${e.end ? '–' + clockTime(minuteOfDay(e.end)) : ''}`,
    len = e.end ? duration((e.end - e.start) / 6e4) : 'ongoing',
    flag = why ? `<br><span class="warn">⚠ ${why}</span>` : '',
    meta = [made && 'created ' + stampTime(made, refDay), upd && 'changed ' + stampTime(upd, refDay)]
      .filter(Boolean)
      .join(' · ');
  return planRow(
    e.type === 'nap' ? ROW_ICONS.check : ROW_ICONS.moon,
    '',
    e.type === 'nap' ? 'Nap' : 'Night',
    `<b>${times}</b> &nbsp;${len}${flag}${meta ? `<br><span class="stamp">${meta}</span>` : ''}`,
    tapAction('log-edit', { id: e.id }),
  );
}
// the Entry log: every nap and night of the last 14 days, last changed first, grouped by the day of that change
// An entry opened from the log goes back to the log when the edit box closes (Save, Cancel, Delete, Resume), v3.39
let backToLog = false;
$('#dlg').addEventListener('close', () => {
  if (!backToLog) return;
  backToLog = false;
  openEntryLog();
});
function openEntryLog() {
  fillEntryLog();
  $('#sdlg').close();
  if (!$('#ldlg').open) $('#ldlg').showModal();
}
// its list; drawn again on every change while it is open (renderHistory), so a fix shows at once
function fillEntryLog() {
  const now = Date.now(),
    all = allEntries(),
    sus = suspectEntries(all, now),
    list = entryLog(all, now);
  let h = '',
    group = null;
  for (const e of list) {
    const t = changedAt(e, now) || e.start,
      g = startOfDay(t);
    if (g !== group) {
      h += `${group == null ? '' : '</div>'}<div class="loghd">${new Date(t).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })}</div><div class="tl">`;
      group = g;
    }
    h += entryRow(e, g, true, sus[e.id]);
  }
  $('#lbody').innerHTML = list.length ? h + '</div>' : '<div class="mu">Nothing logged in the last 14 days.</div>';
}
