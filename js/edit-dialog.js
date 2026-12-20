// The edit box for a nap or night: opening it for an entry or a new one, typed times, Save, Resume and Delete.

let editing = null;
// a night's fields are its bedtime and wake-up; a nap's are its start and end
const setEditLabels = (type) => {
  $('#esl').textContent = type === 'night' ? 'Bedtime' : 'Start';
  $('#eel').textContent = type === 'night' ? 'Wake-up' : 'End';
};
// opens the edit box without focusing a time field, so the keyboard only appears when a time is tapped
// a night's rating in the edit box: tap one of Bad / Okay / Good, tap it again to clear it
const showEditRating = () => {
  $('#erate').hidden = !(editing && editing.type === 'night');
  document.querySelectorAll('#erate button').forEach((b) => b.classList.toggle('on', +b.dataset.r === editing.rating));
};
document.querySelectorAll('#erate button').forEach((b) =>
  b.addEventListener('click', () => {
    editing.rating = editing.rating === +b.dataset.r ? null : +b.dataset.r;
    showEditRating();
  }),
);
// Nap / Night (v3.38): an entry logged as the wrong type can be switched; the title, the field names and the rating row
// follow, and Save stores the new type (with a fresh saved prediction for it)
const editTitle = () => {
  const t = $('#dt').textContent.replace(
    /^(Nap|Night sleep)( · )/,
    (m, a, b) => (editing.type === 'nap' ? 'Nap' : 'Night sleep') + b,
  );
  $('#dt').textContent = t;
};
const showEditType = () =>
  document.querySelectorAll('#etype button').forEach((b) => {
    b.classList.toggle('on', b.dataset.t === editing.type);
    b.setAttribute('aria-checked', String(b.dataset.t === editing.type));
  });
document.querySelectorAll('#etype button').forEach((b) =>
  b.addEventListener('click', () => {
    editing.type = b.dataset.t;
    showEditType();
    setEditLabels(editing.type);
    showEditRating();
    editTitle();
  }),
);
// a likely mistake (v3.41): why, and "Looks right" to resolve it (ok: true, not flagged again until it is edited)
const showEditWarning = () => {
  const e = editing && editing.id && findEntry(editing.id),
    why = e && suspectEntries(allEntries(), Date.now())[e.id];
  $('#ewarn').hidden = !why;
  $('#ewhy').textContent = why ? '⚠ ' + why : '';
};
function resolveEditing() {
  const e = editing && editing.id && findEntry(editing.id);
  if (e) saveEntry({ ...e, ok: true });
  $('#dlg').close();
}
function showEditDialog() {
  showEditWarning();
  setEditLabels(editing && editing.type);
  showEditRating();
  showEditType();
  $('#dlg').showModal();
  const f = document.activeElement;
  if (f && f.matches('input')) f.blur();
}
function openEdit(id) {
  const e = findEntry(id);
  if (!e) return;
  editing = { id, type: e.type, day: startOfDay(e.start), wasOpen: !e.end, rating: nightRating(e) };
  $('#dt').textContent = (e.type === 'nap' ? 'Nap' : 'Night sleep') + ' · ' + isoDay(e.start).slice(5);
  $('#es').value = clockTime(minuteOfDay(e.start));
  $('#ee').value = e.end ? clockTime(minuteOfDay(e.end)) : '';
  $('#edel').style.display = '';
  $('#eresume').hidden = !canResume(allEntries(), id);
  showEditDialog();
}
function openAdd(type, day, title) {
  const t0 = !day || day === startOfDay(Date.now());
  day = day || startOfDay(Date.now());
  editing = { id: null, type, day, wasOpen: t0, rating: null }; // only today's entry may stay open-ended (in progress)
  $('#dt').textContent =
    title ||
    (type === 'nap' ? (t0 ? 'Add extra nap' : 'Add nap') : 'Log bedtime') + (t0 ? '' : ' · ' + isoDay(day).slice(5));
  $('#es').value = type === 'night' ? settings.bedtime : '';
  $('#ee').value = '';
  $('#edel').style.display = 'none';
  $('#eresume').hidden = true;
  showEditDialog();
}
// Today's wake-up when it was not logged (the plan shows the 7-day average, "~05:37"): tapping it edits last night's
// entry if there is one (it may have ended at a wrong time), otherwise logs last night with its bedtime and wake-up.
function logWake() {
  const y = startOfDay(startOfDay(Date.now()) - 12 * 36e5),
    n = allEntries()
      .filter((e) => e.type === 'night' && startOfDay(e.start) === y)
      .sort((a, b) => b.start - a.start)[0];
  if (n) return openEdit(n.id);
  openAdd('night', y, 'Last night · bedtime and wake-up');
}

document.querySelectorAll('input.tm').forEach((el) => {
  el.addEventListener('input', () => {
    const d = el.value.replace(/\D/g, '');
    if (d.length >= 4 && !el.value.includes(':')) el.value = d.slice(0, 2) + ':' + d.slice(2, 4);
  });
  el.addEventListener('blur', () => {
    const n = parseTypedTime(el.value);
    if (n) el.value = n;
  });
  el.addEventListener('focus', () => setTimeout(() => el.select(), 0));
});
$('#esave').addEventListener('click', () => {
  const sv = parseTypedTime($('#es').value),
    ev = parseTypedTime($('#ee').value);
  if (sv === null || ev === null) return alert('Type the time as hours and minutes, for example 14:30');
  if (!sv) return alert('Set a start time');
  const st = timeOnDay(editing.day, sv);
  let en = null;
  if (ev) {
    en = timeOnDay(editing.day, ev);
    // an end before the start is on the next day (a night crossing midnight); by calendar day, not + 24 hours, so a
    // night when the clocks change still gets the wake-up time that was typed
    if (en <= st) en = timeOnDay(addDays(editing.day, 1), ev);
  } else if (!editing.wasOpen) return alert('Set an end time, or delete the entry');
  if (st > Date.now() + 6e4 || (en && en > Date.now() + 6e4))
    return alert('That time is still in the future. Log it once it has happened.');
  const old = editing.id && findEntry(editing.id);
  animateNextRender();
  const e = { ...(old || {}), id: editing.id || newId(), type: editing.type, start: st, end: en };
  delete e.rating;
  if (editing.type === 'night' && editing.rating) e.rating = editing.rating;
  if (old && (old.type !== e.type || old.start !== e.start || old.end !== e.end)) delete e.ok; // changed: check it again
  saveEntry(withPrediction(e, old && old.type === e.type ? old : null)); // a new type gets its own saved prediction
  $('#dlg').close();
});
// Resume: the last nap or night is running again (its end removed), as if it had never ended
$('#eresume').addEventListener('click', () => {
  const e = findEntry(editing.id);
  if (e && canResume(allEntries(), e.id)) {
    animateNextRender();
    saveEntry({ ...e, end: null });
  }
  $('#dlg').close();
});
$('#ecancel').addEventListener('click', () => $('#dlg').close());
$('#edel').addEventListener('click', () => {
  if (confirm('Delete this entry?')) {
    animateNextRender();
    deleteEntry(editing.id);
    $('#dlg').close();
  }
});
