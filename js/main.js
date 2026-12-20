// Startup: tap actions, service worker, Check for updates, first render. Loaded last.

// Every tappable thing drawn as HTML (plan rows, the ring, calendar days, buttons) carries data-act="…" (made by
// tapAction() in core.js); this one listener runs the matching action. Numbers arrive as text in data-*, so they are converted here.
const ACTIONS = {
  edit: (d) => openEdit(d.id),
  'entry-log': () => openEntryLog(),
  'log-close': () => $('#ldlg').close(),
  'log-edit': (d) => {
    if ($('#ldlg').open && findEntry(d.id)) {
      backToLog = true; // Save or Cancel brings the log back
      $('#ldlg').close();
    }
    openEdit(d.id);
  },
  add: (d) => openAdd(d.type, d.day ? +d.day : undefined),
  'log-wake': () => logWake(),
  'rate-night': (d) => rateNight(d.id, +d.r),
  'extra-more': () => setExtraNaps(extraNapsToday() + 1),
  'extra-less': () => setExtraNaps(extraNapsToday() - 1),
  start: (d) => startSleep(d.type),
  stop: (d) => endSleep(d.id),
  tab: (d) => setTab(d.tab),
  'stats-range': (d) => setStatsDays(+d.n),
  'chart-focus': (d) => setChartFocus(d.k, +d.i),
  unusual: (d) => toggleUnusual(+d.day),
  'pick-day': (d) => pickDay(+d.day),
  review: (d) => {
    setTab('hist');
    pickDay(+d.day);
  },
  'looks-right': () => resolveEditing(),
  month: (d) => showMonth(+d.y, +d.m),
};
document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if (el && ACTIONS[el.dataset.act]) ACTIONS[el.dataset.act](el.dataset);
});

fillSettingsForm();

// The app opens from the service worker's cache (see sw.js). When a new version's worker takes over, reload once so
// the screen runs the new files; not on the very first install, when there was no worker before.
if ('serviceWorker' in navigator) {
  const hadWorker = !!navigator.serviceWorker.controller;
  let reloading = false;
  // not while a field is being typed in (an open edit dialog would lose what was typed)
  const reloadWhenIdle = () => {
    if (document.activeElement?.matches?.('input,textarea,select')) return setTimeout(reloadWhenIdle, 1500);
    location.reload();
  };
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadWorker || reloading) return;
    reloading = true;
    reloadWhenIdle();
  });
  navigator.serviceWorker
    .register('sw.js', { scope: './', updateViaCache: 'none' })
    .then((reg) => {
      // look for a new version in the background on every start (browsers don't always check on their own) and
      // whenever the app comes back to the screen (an installed app is often resumed rather than reopened)
      reg.update().catch(() => {});
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') reg.update().catch(() => {});
      });
    })
    .catch(() => {});
}
$('#ver').textContent = 'v' + VER;
// Check for updates: read the version the server is serving from sw.js (its cache name, kept equal to VER), bypassing
// every cache. If it differs, delete only Nap Log's own caches (the address may be shared), update the worker (it saves a
// fresh offline copy) and reload.
$('#updbtn').addEventListener('click', async () => {
  const btn = $('#updbtn'),
    msg = $('#updmsg'),
    cur = VER;
  btn.textContent = 'Checking…';
  btn.disabled = true;
  msg.textContent = '';
  let latest = null;
  try {
    const r = await fetch('sw.js?check=' + Date.now(), { cache: 'no-store' });
    if (r.ok) latest = versionInSw(await r.text());
  } catch {}
  btn.textContent = 'Check for updates';
  btn.disabled = false;
  if (!latest) {
    msg.textContent = "Couldn't reach the server. Check the connection and try again.";
    return;
  }
  if (latest === cur) {
    msg.textContent = `You're on the latest version (v${cur}).`;
    return;
  }
  if (!confirm(`Version v${latest} is available (you have v${cur}). Update now?`)) return;
  btn.textContent = 'Updating…';
  btn.disabled = true;
  try {
    for (const k of await caches.keys()) if (k.startsWith('nap-log-') || /^nap-v\d/.test(k)) await caches.delete(k);
  } catch {}
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg) await reg.update();
  } catch {}
  location.reload();
});
connectSync();
render();
renderPush();
setInterval(render, 30000);
