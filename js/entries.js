// Starting, stopping and re-planning: the actions behind the Start / End buttons and the extra-nap links.

// every nap or night also saves what the app had predicted for it just before it started, with the app version
// (predBefore in plan.js). It works the same for the Start buttons and for entries filled in later by hand.
const withPrediction = (e, old) => {
  if (old && old.pred && old.start === e.start) return e; // keep the saved prediction while the start time is unchanged
  const p = predBefore(plannable(allEntries()), e, planSettings());
  const { pred, ...rest } = e;
  return p ? { ...rest, pred: { ...p, v: VER } } : rest;
};
function startSleep(type) {
  saveEntry(withPrediction({ id: newId(), type, start: Date.now(), end: null }));
}
// the night's rating, tapped on Today the morning after (1 bad, 2 okay, 3 good), synced with the night
function rateNight(id, r) {
  const e = findEntry(id);
  if (e && e.type === 'night' && [1, 2, 3].includes(r)) saveEntry({ ...e, rating: r });
}
// Wake up on a night shorter than 7 hours asks first (v3.37): a tap by mistake in the evening ends the night, and the
// plan then took the evening for a morning (20 Dec).
const ASK_BEFORE_ENDING_NIGHT = 7 * 60;
function endSleep(id) {
  const e = entries.find((x) => x.id === id);
  if (!e) return;
  const slept = (Date.now() - e.start) / 6e4;
  if (
    e.type === 'night' &&
    slept < ASK_BEFORE_ENDING_NIGHT &&
    !confirm(`The night has only lasted ${duration(slept)}. End it now?`)
  )
    return;
  saveEntry({ ...e, end: Date.now() });
}
// Naps added to today's plan by hand ("＋ Add extra nap"), or taken out of it below 0 ("− One nap fewer today"):
// shared through the family document, reset every day.
const extraNapsToday = () =>
  extraNapsFrom(db ? familyDoc && familyDoc.extraNaps : load('extra', null), isoDay(Date.now()));
const planSettings = () => ({ ...settings, extraNaps: extraNapsToday() });
// Unusual days (marked in History): shared through the family document like the extra naps (see cleanUnusual)
const unusualDays = () => cleanUnusual(db ? familyDoc && familyDoc.unusual : load('unusual', []));
// the entries the plan learns from: without the unusual days before today
const plannable = (list) => withoutUnusual(list, unusualDays(), Date.now());
function toggleUnusual(day) {
  const iso = isoDay(day),
    now = unusualDays(),
    v = now.includes(iso) ? now.filter((d) => d !== iso) : cleanUnusual([...now, iso]);
  if (db) {
    familyDoc = { ...(familyDoc || {}), unusual: v };
    familyRef().set({ unusual: v }, { merge: true });
  } else save('unusual', v);
  render();
  renderHistory();
}

function setExtraNaps(n) {
  animateNextRender();
  const v = { day: isoDay(Date.now()), n: Math.max(EXTRA_MIN, Math.min(EXTRA_MAX, n)) };
  if (db) {
    familyDoc = { ...(familyDoc || {}), extraNaps: v };
    familyRef().set({ extraNaps: v }, { merge: true });
  } else save('extra', v);
  render();
}
