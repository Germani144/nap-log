// The Settings box: targets, family code (hidden until Show, Copy without showing it) and Save.

function fillSettingsForm() {
  $('#sn').value = settings.targetNaps;
  $('#sb').value = settings.bedtime;
  $('#sf').value = familyCode;
}

$('#ssave').addEventListener('click', () => {
  settings = cleanSettings({ targetNaps: $('#sn').value, bedtime: parseTypedTime($('#sb').value) || settings.bedtime });
  save('settings', settings);
  const f = $('#sf').value.trim();
  if (f !== familyCode) {
    familyCode = f;
    save('family', f);
    connectSync();
  }
  if (db) familyRef().set({ settings }, { merge: true });
  $('#sdlg').close();
  render();
  renderPush();
});

// Settings: the cog (or the sync chip) opens it; the family code stays hidden until Show is tapped
const setCodeHidden = (on) => {
  $('#sf').classList.toggle('masked', on);
  $('#sfshow').textContent = on ? 'Show' : 'Hide';
  $('#sfshow').setAttribute('aria-pressed', String(!on));
};
const openSettings = () => {
  fillSettingsForm();
  $('#sfcopy').textContent = 'Copy';
  setCodeHidden(true);
  $('#updmsg').textContent = '';
  showBackupMessage('');
  $('#sdlg').showModal();
};

$('#cog').addEventListener('click', openSettings);
$('#sync').addEventListener('click', openSettings);
$('#sfshow').addEventListener('click', () => setCodeHidden(!$('#sf').classList.contains('masked')));
// Copy: puts the family code (as typed in the field) on the clipboard without showing it. Android Chrome often offers
// no Copy for a field that is or was hidden with dots, or inside the Settings box, so long-press copying is unreliable.
$('#sfcopy').addEventListener('click', async () => {
  const code = $('#sf').value.trim(),
    b = $('#sfcopy');
  if (!code) return;
  let ok = false;
  try {
    await navigator.clipboard.writeText(code);
    ok = true;
  } catch {
    // older browsers: copy from a hidden, plain text field
    const t = document.createElement('textarea');
    t.value = code;
    t.setAttribute('readonly', '');
    t.style.position = 'fixed';
    t.style.opacity = '0';
    $('#sdlg').appendChild(t);
    t.select();
    try {
      ok = document.execCommand('copy');
    } catch {}
    t.remove();
  }
  b.textContent = ok ? 'Copied' : 'Failed';
  setTimeout(() => (b.textContent = 'Copy'), 2000);
});
$('#scancel').addEventListener('click', () => $('#sdlg').close());
// tapping outside the box (on the backdrop) closes it
$('#sdlg').addEventListener('click', (e) => {
  if (e.target === e.currentTarget) $('#sdlg').close();
});
