// The Statistics tab: charts of the last 7, 14 or 30 days.

// Charts of the last 7/14/30 full days, drawn as inline SVG. Colours were checked for colour-blind separation and
// contrast on the app's dark background (dataviz validator). One scale per chart: night sleep has its own chart.
const CHART_COLORS = {
  n1: '#3987e5',
  n2: '#d95926',
  n3: '#199e70',
  n4: '#c98500',
  n5: '#2bb0c4',
  n6: '#b9b6d9',
  bed: '#d55181',
  awake: '#c98500',
  naps: '#199e70',
  night: '#9085e9',
  bad: '#e8837c',
  okay: '#f2b950',
  good: '#8fd6a7',
};
let statsDays = (() => {
    try {
      return +lsGet('statsN') || 30;
    } catch {
      return 30;
    }
  })(),
  last30Loaded = false;
function setStatsDays(n) {
  statsDays = n;
  try {
    lsSet('statsN', n);
  } catch {}
  renderStats();
}
// shared mode: the live sync covers 14 days, so the older part of the last 30 days is fetched once
function loadLast30Days() {
  if (!db || last30Loaded) return;
  last30Loaded = true;
  const t = startOfDay(Date.now());
  familyRef()
    .collection('entries')
    .where('start', '>=', t - 32 * DAY)
    .where('start', '<', t - 14 * DAY)
    .get()
    .then((q) => {
      q.docs.forEach((d) => {
        const e = d.data();
        if (isValidEntry(e)) olderEntries[e.id] = e;
      });
      renderStats();
    })
    .catch(() => {
      last30Loaded = false;
    });
}
const shortDate = (t) => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
const meanOf = (a) => {
  const v = a.filter((x) => x != null);
  return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null;
};
// a line chart: series [{name, color, vals: one value per day or null}], fmt formats a value
function lineChart(key, title, sub, days, series, fmt, step, opts = {}) {
  const W = 340,
    H = 190,
    L = 44,
    R = 10,
    T = 10,
    B = 24,
    pw = W - L - R,
    ph = H - T - B,
    n = days.length,
    legend = series;
  series = focused(key, series);
  const all = series.flatMap((s) => s.vals).filter((v) => v != null);
  if (!all.length)
    return chartBox(
      key,
      title,
      sub,
      '<div class="mu nodata">Not enough data yet for this range.</div>',
      null,
      fmt,
      null,
      legend,
    );
  let lo = Math.floor((Math.min(...all) - step * 0.3) / step) * step,
    hi = Math.ceil((Math.max(...all) + step * 0.3) / step) * step;
  if (opts.fromZero) lo = Math.max(0, lo); // errors and other amounts that cannot go below zero
  if (hi - lo < step * 2) hi = lo + step * 2;
  const X = (i) => L + (n < 2 ? pw / 2 : (i * pw) / (n - 1)),
    Y = (v) => T + ph - ((v - lo) / (hi - lo)) * ph;
  let g = '';
  const tickStep = Math.max(step, Math.ceil((hi - lo) / step / 5) * step);
  for (let v = lo; v <= hi + 1e-6; v += tickStep)
    g += `<line x1="${L}" x2="${W - R}" y1="${round1(Y(v))}" y2="${round1(Y(v))}" class="grid"/><text x="${L - 6}" y="${round1(Y(v) + 4)}" class="ax" text-anchor="end">${fmt(v)}</text>`;
  const xs = n <= 7 ? days.map((_, i) => i) : [0, Math.round((n - 1) / 3), Math.round((2 * (n - 1)) / 3), n - 1];
  xs.forEach(
    (i) =>
      (g += `<text x="${round1(X(i))}" y="${H - 6}" class="ax" text-anchor="${i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'}">${shortDate(days[i].day)}</text>`),
  );
  series.forEach((s) => {
    let d = '',
      pen = false;
    s.vals.forEach((v, i) => {
      if (v == null) {
        pen = false;
        return;
      }
      d += (pen ? 'L' : 'M') + round1(X(i)) + ' ' + round1(Y(v));
      pen = true;
    });
    g += `<path d="${d}" fill="none" stroke="${s.color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
    // a day with no neighbours gets a dot, so lone days stay visible
    s.vals.forEach((v, i) => {
      if (v != null && s.vals[i - 1] == null && s.vals[i + 1] == null)
        g += `<circle cx="${round1(X(i))}" cy="${round1(Y(v))}" r="3" fill="${s.color}"/>`;
    });
  });
  return chartBox(
    key,
    title,
    sub,
    `<svg viewBox="0 0 ${W} ${H}" class="cs">${g}<g class="hov"></g></svg>`,
    series,
    fmt,
    { X, Y, n, days, L, R, T, B, W, H, pw },
    legend,
  );
}
// stacked bars per day: [{name,color,vals}] from the bottom up, values in minutes
function barChart(key, title, sub, days, series) {
  const W = 340,
    H = 190,
    L = 44,
    R = 10,
    T = 10,
    B = 24,
    pw = W - L - R,
    ph = H - T - B,
    n = days.length,
    legend = series;
  series = focused(key, series);
  const tot = days.map((_, i) => series.reduce((x, s) => x + (s.vals[i] || 0), 0));
  if (!tot.some((x) => x > 0))
    return chartBox(
      key,
      title,
      sub,
      '<div class="mu nodata">Not enough data yet for this range.</div>',
      null,
      null,
      null,
      legend,
    );
  // the whole day is 24 hours; one part on its own gets an axis fitted to it, in whole hours
  const hours = series.length > 1 ? 24 : Math.ceil(Math.max(...tot) / 60),
    tick = series.length > 1 ? 6 : hours <= 4 ? 1 : hours <= 8 ? 2 : hours <= 12 ? 3 : 6,
    hi = Math.max(tick, Math.ceil(hours / tick) * tick) * 60;
  const bw = pw / n,
    Y = (v) => T + ph - (v / hi) * ph,
    X = (i) => L + i * bw + bw / 2;
  let g = '';
  Array.from({ length: hi / 60 / tick + 1 }, (_, k) => k * tick).forEach(
    (h) =>
      (g += `<line x1="${L}" x2="${W - R}" y1="${round1(Y(h * 60))}" y2="${round1(Y(h * 60))}" class="grid"/><text x="${L - 6}" y="${round1(Y(h * 60) + 4)}" class="ax" text-anchor="end">${h}h</text>`),
  );
  const xs = n <= 7 ? days.map((_, i) => i) : [0, Math.round((n - 1) / 3), Math.round((2 * (n - 1)) / 3), n - 1];
  xs.forEach(
    (i) =>
      (g += `<text x="${round1(i === 0 ? L : i === n - 1 ? W - R : X(i))}" y="${H - 6}" class="ax" text-anchor="${i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'}">${shortDate(days[i].day)}</text>`),
  );
  days.forEach((_, i) => {
    if (series.some((s) => s.vals[i] == null)) return; // only complete days are stacked
    let base = 0;
    const w = Math.max(2, bw - 2),
      x = L + i * bw + 1;
    series.forEach((s) => {
      const v = s.vals[i];
      const y1 = Y(base + v),
        y0 = Y(base);
      g += `<rect x="${round1(x)}" y="${round1(y1 + 2)}" width="${round1(w)}" height="${round1(Math.max(0, y0 - y1 - 2))}" rx="${Math.min(2, w / 2)}" fill="${s.color}"/>`;
      base += v;
    });
  });
  return chartBox(
    key,
    title,
    sub,
    `<svg viewBox="0 0 ${W} ${H}" class="cs">${g}<g class="hov"></g></svg>`,
    series,
    (v) => duration(v),
    { X, Y: null, n, days, L, R, T, B, W, H, pw, bars: true },
    legend,
  );
}
// Tapping a name in a chart's legend shows only that line (or bar) and fits the axis to it; tapping it again shows them
// all. Remembered per chart while the app is open.
const chartFocus = {};
function setChartFocus(key, i) {
  chartFocus[key] = chartFocus[key] === i ? undefined : i;
  renderStats();
}
const focused = (key, series) => {
  const i = chartFocus[key];
  return i != null && series[i] ? [series[i]] : series;
};
const chartData = {};
function chartBox(key, title, sub, body, series, fmt, geo, legend = series) {
  if (series && geo) {
    chartData[key] = { series, fmt, geo };
  } else delete chartData[key];
  // one series: no legend box (the title names it), its average goes in the subtitle
  if (legend && legend.length === 1) {
    const m = meanOf(legend[0].vals);
    if (m != null) sub += ` · average <b>${fmt(m)}</b>`;
  }
  // a legend name is a button: tap it to show only that series (again to show all), see chartFocus
  const on = chartFocus[key];
  const leg =
    legend && legend.length > 1
      ? `<div class="leg2">${legend
          .map((s, i) => {
            // the period's average (a series may bring its own, e.g. over all naps rather than per day) and how many
            const m = s.avg != null ? s.avg : meanOf(s.vals);
            const state = on == null ? '' : on === i ? ' on' : ' off';
            return `<button class="lg${state}" aria-pressed="${on === i}"${tapAction('chart-focus', { k: key, i })}><i style="background:${s.color}"></i>${s.name}${m != null && fmt ? ` <b>${fmt(m)}</b>` : ''}${s.count != null ? ` (${s.count})` : ''}</button>`;
          })
          .join('')}</div>`
      : '';
  return `<section class="chart" data-k="${key}"><h2>${title}</h2><div class="csub">${sub}</div>${leg}<div class="cwrap">${body}<div class="tip" hidden></div></div></section>`;
}
// hover / touch: the day under the finger on one chart is shown on every chart of the page at once: a crosshair on
// that day and a tooltip with every series' value for it. Letting go (or leaving the chart) hides them all.
function chartHover(ev) {
  const sec = ev.target.closest('.chart');
  if (!sec) return;
  const c = chartData[sec.dataset.k];
  if (!c) return;
  const svg = sec.querySelector('svg'),
    r = svg.getBoundingClientRect(),
    G = c.geo,
    sx = ((ev.clientX - r.left) / r.width) * G.W;
  let i = G.bars ? Math.floor((sx - G.L) / (G.pw / G.n)) : Math.round((sx - G.L) / (G.pw / Math.max(1, G.n - 1)));
  i = Math.max(0, Math.min(G.n - 1, i));
  const day = G.days[i].day;
  document.querySelectorAll('#stats .chart').forEach((s) => showChartDay(s, day));
}
// the crosshair and tooltip of one chart on a day (by its date), or nothing if that chart has no such day
function showChartDay(sec, day) {
  const c = chartData[sec.dataset.k];
  if (!c) return;
  const G = c.geo,
    i = G.days.findIndex((d) => d.day === day);
  if (i < 0) return hideChartDay(sec);
  const r = sec.querySelector('svg').getBoundingClientRect();
  const x = G.X(i),
    hov = sec.querySelector('.hov');
  let h = `<line x1="${round1(x)}" x2="${round1(x)}" y1="${G.T}" y2="${G.H - G.B}" class="xh"/>`;
  if (G.Y)
    c.series.forEach((s) => {
      const v = s.vals[i];
      if (v != null)
        h += `<circle cx="${round1(x)}" cy="${round1(G.Y(v))}" r="4.5" fill="${s.color}" stroke="#1F2358" stroke-width="2"/>`;
    });
  hov.innerHTML = h;
  const tip = sec.querySelector('.tip');
  tip.innerHTML =
    `<b>${new Date(G.days[i].day).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })}</b>` +
    c.series
      .map(
        (s) =>
          `<div><i style="background:${s.color}"></i>${s.name}<span>${s.vals[i] == null ? '–' : c.fmt(s.vals[i])}</span></div>`,
      )
      .join('');
  tip.hidden = false;
  const px = (x / G.W) * r.width;
  tip.style.left = Math.min(Math.max(px - 70, 0), r.width - 150) + 'px';
}
function hideChartDay(sec) {
  const hov = sec.querySelector('.hov'),
    tip = sec.querySelector('.tip');
  if (hov) hov.innerHTML = '';
  if (tip) tip.hidden = true;
}
function chartLeave() {
  document.querySelectorAll('#stats .chart').forEach(hideChartDay);
}
// Night sleep by bedtime (v3.34): one row per half hour of bedtime, a dot at the average night length of the nights
// that started then (faint with fewer than 3 nights), with how many nights and the usual wake-up. Not per day, so not
// part of the touch crosshair.
function nightByBedtimeChart(days) {
  const g = nightByBedtime(days);
  const title = 'Night sleep by bedtime',
    sub = 'Average night for each half hour of bedtime, and the wake-up after it';
  if (!g.length)
    return chartBox('bynight', title, sub, '<div class="mu nodata">Not enough data yet for this range.</div>');
  const W = 340,
    L = 104,
    R = 14,
    T = 8,
    RH = 34,
    B = 22,
    H = T + g.length * RH + B,
    lo = Math.floor((Math.min(...g.map((x) => x.night)) - 15) / 60) * 60,
    hi = Math.max(lo + 120, Math.ceil((Math.max(...g.map((x) => x.night)) + 15) / 60) * 60),
    X = (v) => L + ((v - lo) / (hi - lo)) * (W - L - R),
    tick = hi - lo <= 180 ? 30 : 60;
  let s = '';
  for (let v = lo; v <= hi; v += tick)
    s += `<line x1="${round1(X(v))}" x2="${round1(X(v))}" y1="${T}" y2="${H - B}" class="grid"/><text x="${round1(X(v))}" y="${H - 6}" class="ax" text-anchor="middle">${v % 60 ? '' : v / 60 + 'h'}</text>`;
  g.forEach((x, i) => {
    const y = T + i * RH + RH / 2,
      faint = x.n < 3 ? ' opacity="0.45"' : '';
    s += `<text x="0" y="${round1(y - 2)}" class="bn">${clockTime(x.from)}–${clockTime(x.to)}</text>`;
    s += `<text x="0" y="${round1(y + 11)}" class="ax bk">${x.n} ${x.n === 1 ? 'night' : 'nights'} · up ${clockTime(x.wake)}</text>`;
    s += `<line x1="${L}" x2="${round1(X(x.night))}" y1="${round1(y)}" y2="${round1(y)}" class="bt"${faint}/>`;
    s += `<circle cx="${round1(X(x.night))}" cy="${round1(y)}" r="5" fill="${CHART_COLORS.night}"${faint}/>`;
    const right = X(x.night) > W - R - 50;
    s += `<text x="${round1(X(x.night) + (right ? -9 : 9))}" y="${round1(y + 4)}" class="bv" text-anchor="${right ? 'end' : 'start'}"${faint}>${duration(x.night)}</text>`;
  });
  return chartBox('bynight', title, sub, `<svg viewBox="0 0 ${W} ${H}" class="cs">${s}</svg>`);
}
// Night rating (v3.35): how many of the period's rated nights were bad, okay or good (unusual days left out), as three
// bars with their count and share. Not per day, so not part of the touch crosshair.
function ratingChart(days) {
  const c = ratingCounts(allEntries(), days),
    total = c[0] + c[1] + c[2],
    title = 'Night rating';
  if (!total)
    return chartBox(
      'rating',
      title,
      'How the nights went',
      '<div class="mu nodata">No rated nights in this range yet. Rate a night on Today the morning after.</div>',
    );
  const W = 340,
    T = 22,
    B = 26,
    H = 170,
    bw = 72,
    gap = (W - 3 * bw) / 4,
    mx = Math.max(...c);
  let s = `<line x1="0" x2="${W}" y1="${H - B}" y2="${H - B}" class="grid"/>`;
  [
    ['Bad', CHART_COLORS.bad],
    ['Okay', CHART_COLORS.okay],
    ['Good', CHART_COLORS.good],
  ].forEach(([name, color], k) => {
    const x = gap + k * (bw + gap),
      h = ((H - T - B) * c[k]) / mx,
      y = H - B - Math.max(h, 2);
    s += `<rect x="${round1(x)}" y="${round1(y)}" width="${bw}" height="${round1(Math.max(h, 2))}" rx="6" fill="${color}"/>`;
    s += `<text x="${round1(x + bw / 2)}" y="${round1(y - 6)}" class="bv" text-anchor="middle">${c[k]} · ${Math.round((100 * c[k]) / total)}%</text>`;
    s += `<text x="${round1(x + bw / 2)}" y="${H - 8}" class="bn" text-anchor="middle">${name}</text>`;
  });
  return chartBox(
    'rating',
    title,
    `How the ${total} rated ${total === 1 ? 'night' : 'nights'} in this period went`,
    `<svg viewBox="0 0 ${W} ${H}" class="cs">${s}</svg>`,
  );
}
function renderStats() {
  if (currentTab !== 'stats') return;
  // unusual days (marked in History): kept in the day bars, left out of the lines and their averages
  const odd = new Set(unusualDays()),
    days = dailyStats(allEntries(), startOfDay(Date.now()), statsDays).map((d) =>
      odd.has(isoDay(d.day)) ? { ...d, odd: true, wake: null, bed: null, night: null, naps: [] } : d,
    ),
    barDays = dailyStats(allEntries(), startOfDay(Date.now()), statsDays),
    nm = (i) => 'Nap ' + (i + 1);
  const napS = (k) => days.map((d) => (d.naps[k] ? d.naps[k].s : null)),
    napE = (k) => days.map((d) => (d.naps[k] ? d.naps[k].e : null)),
    napL = (k) => days.map((d) => (d.naps[k] ? d.naps[k].len : null));
  // one line per nap number that happened in the period (a 5th or 6th nap on an unusual day gets its own line too)
  const maxN = Math.min(6, Math.max(0, ...days.map((d) => d.naps.length))),
    ks = [...Array(maxN).keys()],
    col = [CHART_COLORS.n1, CHART_COLORS.n2, CHART_COLORS.n3, CHART_COLORS.n4, CHART_COLORS.n5, CHART_COLORS.n6];
  const tfmt = (v) => clockTime(v);
  let h = `<div class="seg">${[7, 14, 30].map((n) => `<button class="${n === statsDays ? 'on' : ''}"${tapAction('stats-range', { n })}>${n} days</button>`).join('')}</div>`;
  h += lineChart(
    'start',
    'When your baby falls asleep',
    'Start of each nap and bedtime, per day',
    days,
    [
      ...ks.map((k) => ({ name: nm(k), color: col[k], vals: napS(k) })),
      { name: 'Bedtime', color: CHART_COLORS.bed, vals: days.map((d) => d.bed) },
    ],
    tfmt,
    60,
  );
  h += lineChart(
    'wake',
    'When your baby wakes up',
    'Morning wake-up and the end of each nap, per day',
    days,
    [
      { name: 'Morning', color: CHART_COLORS.bed, vals: days.map((d) => d.wake) },
      ...ks.map((k) => ({ name: nm(k), color: col[k], vals: napE(k) })),
    ],
    tfmt,
    60,
  );
  h += lineChart(
    'len',
    'How long naps last',
    'Length of each nap, per day',
    days,
    ks.map((k) => ({ name: nm(k), color: col[k], vals: napL(k) })),
    (v) => duration(v),
    30,
  );
  h += lineChart(
    'night',
    'Night sleep',
    "From bedtime to the next morning's wake-up",
    days,
    [{ name: 'Night', color: CHART_COLORS.night, vals: days.map((d) => d.night) }],
    (v) => duration(v),
    60,
  );
  h += ratingChart(days);
  h += nightByBedtimeChart(days);
  h += barChart('day', "Your baby's day", 'Awake, napping and night sleep, per day (complete days only)', barDays, [
    { name: 'Night sleep', color: CHART_COLORS.night, vals: barDays.map((d) => d.night) },
    { name: 'Naps', color: CHART_COLORS.naps, vals: barDays.map((d) => d.napSum) },
    { name: 'Awake', color: CHART_COLORS.awake, vals: barDays.map((d) => d.awake) },
  ]);
  // how far off the plan was: one curve per kind of prediction, average minutes off per day (see planErrors in plan.js)
  const pe = planErrors(
      allEntries().filter((e) => !onUnusualDay(e, odd)),
      startOfDay(Date.now()),
      statsDays,
    ),
    errSeries = [
      ['Nap start', 'napStart', CHART_COLORS.n1],
      ['Nap length', 'napLength', CHART_COLORS.n3],
      ['Bedtime', 'bedtime', CHART_COLORS.bed],
      ['Wake-up', 'wakeUp', CHART_COLORS.n4],
    ].map(([name, k, color]) => ({
      name,
      color,
      vals: pe.days.map((d) => d[k]),
      avg: pe.totals[k] && pe.totals[k].off,
      count: pe.totals[k] && pe.totals[k].n,
    }));
  h += lineChart(
    'errors',
    'How far off the plan was',
    'Minutes between what the app expected and what happened, per day. Lower is better.',
    pe.days,
    errSeries,
    (v) => Math.round(v) + ' min',
    15,
    { fromZero: true },
  );
  const oddN = days.filter((d) => d.odd).length;
  h += `<div class="foot">Bold numbers are the averages over the period.${oddN ? ` ${oddN} unusual ${oddN === 1 ? 'day is' : 'days are'} left out of the lines (still in the day bars).` : ''} Touch a chart to see that day on every chart; tap a name to show only that line.</div>`;
  const el = $('#stats');
  el.innerHTML = h;
  el.querySelectorAll('.chart svg').forEach((s) => {
    s.addEventListener('pointermove', chartHover);
    s.addEventListener('pointerdown', chartHover);
    s.addEventListener('pointerleave', chartLeave);
  });
}
