# Nap Log

A small web app for tracking a baby's naps and night sleep, shared between two phones.
It suggests today's naps and bedtime from the past week and can send a push notification
about 30 minutes before the next nap or bedtime.

Live at **https://germani144.github.io/nap-log/**. Open it in Chrome (Android) or Safari (iPhone) and add it to the home screen. Chrome on Android installs only one app per address, so Nap Log is the only installable app on `germani144.github.io`; Pedro's other apps have their own addresses.

# How it works

## Files

There is no build step: GitHub Pages serves the files as they are, and the app loads nothing from npm.

| File                           | What it does                                                                                                                                                                      |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `index.html`                   | The page: markup only (tabs, dialogs, the "How the plan works" text `#algo`), then the scripts in order. No inline code                                                           |
| `styles.css`                   | All styles. Colours are custom properties at the top; the app is dark only                                                                                                        |
| `plan.js`                      | The plan maths: averages, today's suggested naps and bedtime (`makePlan`), saved predictions (`predBefore`), per-day statistics (`dailyStats`). Pure: no screen, storage or clock |
| `backup.js`                    | Export/import file format and checks (`Backup`), and the validators `isValidEntry` (entries) and `cleanSettings` (settings). Pure                                                 |
| `js/core.js`                   | Small pure helpers the app files share: `escapeHtml`, `tapAction`, typed times, the extra-nap count, `reminderUpdate`, the update-check version reader                            |
| `js/*.js`                      | The app, one file per area (table below)                                                                                                                                          |
| `sw.js`                        | Service worker: opens from its saved copy, updates in the background, push notifications (details under [Offline and updates](#offline-and-updates))                              |
| `manifest.json`                | Install info. `start_url` and `scope` are `./` (only `/nap-log/`) and `id` stays `nap-log-v2`: changing it makes phones treat Nap Log as a new app                                |
| `icon-*.png`, `badge-96.png`   | App icons (background must stay `#1F2358`, or Android shows a square on the launch screen) and the white moon on notifications                                                    |
| `sender/notify.mjs`            | Sends the push notifications (run by GitHub Actions)                                                                                                                              |
| `.github/workflows/notify.yml` | Runs the sender every 5 minutes (GitHub often runs it much less often; see [Push reminders](#push-reminders))                                                                     |
| `tests/`                       | Unit tests (`*.test.mjs`) and browser tests (`browser/`); see [Tests](#tests)                                                                                                     |
| `tools/`                       | `backtest.mjs` replays a logged history through the plan; `accuracy.mjs` reports the saved predictions' real-world error                                                          |
| `package.json`                 | Dev tools only: Playwright (browser tests) and Prettier (formatting)                                                                                                              |
| `CLAUDE.md`                    | Working rules for Claude sessions on this repo                                                                                                                                    |

The app files are classic scripts that share one global scope, loaded in this order (each may use what comes before;
code that runs at load only touches earlier files):

| `js/` file       | What it holds                                                                                                                                                  |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `core.js`        | The pure helpers above                                                                                                                                         |
| `config.js`      | This copy's settings: its address (`APP_ADDRESS`), Firebase web config and public push key. The only file a copy (fork) edits                                  |
| `version.js`     | `VER`, the app version (kept out of `config.js` so a fork's settings never clash with updates)                                                                 |
| `storage.js`     | localStorage under `nap-log.` (`load`, `save`, `lsGet`, `lsSet`, `lsDel`) and the one-time move from old `nt_` keys                                            |
| `state.js`       | The app state: `settings`, `entries` (the live 14 days), `olderEntries`, `familyCode`, `db`, `familyDoc`, the History month and day, `allEntries`, `findEntry` |
| `sync.js`        | `saveEntry` / `deleteEntry` (Firestore or this phone), `connectSync` (live listeners)                                                                          |
| `entries.js`     | Start / end a nap or night (`startSleep`, `endSleep`, with the saved prediction), extra naps (`setExtraNaps`, `extraNapsToday`)                                |
| `ring.js`        | SVG drawing helpers for the day ring, `planRow` for the plan list and `plannedFor` (the PLAN line)                                                             |
| `today.js`       | `render()`: the Today tab (ring, countdown, buttons, plan), the plan animation, then History and Statistics                                                    |
| `edit-dialog.js` | The edit box for a nap or night: `openEdit`, `openAdd`, `logWake`, Save, Resume and Delete                                                                     |
| `notify.js`      | The reminder written for the sender (`syncReminder`), push subscriptions and the bell box                                                                      |
| `stats.js`       | The Statistics tab (line and bar charts, night sleep by bedtime, touch tooltips on every chart at once, tap a legend name to show only that line)              |
| `tabs.js`        | Switching tabs by tapping or swiping                                                                                                                           |
| `history.js`     | The History tab: month calendar and the selected day; loads older months on demand                                                                             |
| `settings.js`    | The Settings box (targets, family code hidden until Show; Copy copies it without showing it, since Android Chrome often offers no copy there)                  |
| `backup-ui.js`   | Export data / Import data in Settings                                                                                                                          |
| `main.js`        | Startup: the tap-action table (`ACTIONS`), the service worker, Check for updates, the first render                                                             |

**Taps:** HTML that the app builds (plan rows, the ring, calendar days, buttons) carries `data-act="…"` attributes made
by `tapAction()`; one click listener in `main.js` looks the action up in `ACTIONS`. There is no `onclick` code anywhere,
which is what lets the Content-Security-Policy forbid inline scripts.

## Data

**An entry** (a nap or a night): `{id, type: 'nap' | 'night', start, end, pred}`. Times are milliseconds; `end` is
`null` while she sleeps. `pred` (every new or re-timed entry since v2.15, whether started with a button or filled in
later) is what the app would have predicted just before it started, from the history logged before it:
`{s: predicted start, len: predicted length in minutes, n: nap number, v: app version}`. It is used to measure
real-world accuracy (`tools/accuracy.mjs`).

**The family document** `families/{code}`: `settings` (`targetNaps`, `bedtime`), `extraNaps: {day, n}` (naps
added to today's plan, or taken out of it when below 0; today only), the next reminder (`notifyAt`, `notifyEvent`, `notifyKey`, `notifyLabel`,
`notifyTime`, `notifyText`, `notifySent`) and `deadSubs` (subscriptions the push service rejected).

**Duplicates:** the same nap or night stored twice (same type, start and end, different ids, for example once
imported and once logged) counts once everywhere: plan, History, Statistics, export (`withoutDuplicates` in
`js/core.js`, v3.19). The copy with a saved prediction is kept.

**This phone** (localStorage, shared with any other app on the address, so every key starts with `nap-log.`):
`settings`, `entries` (a copy of the live entries, or all of them in local-only mode), `family` (the family code),
`extra` (extra naps in local-only mode), `pushoff` (notifications turned off on this phone) and `statsN` (the
Statistics range). Older builds used `nt_` keys; they are moved over once at startup.

**Export file**: see [Export and import](#export-and-import).

## Sync

There is no login. Both phones enter the same **family code** in Settings (the ⚙ at the top; the code is hidden until
you tap Show), and the app syncs through Firebase Firestore (free plan): the family document above, entries under
`families/{code}/entries/{id}` and push subscriptions under `families/{code}/subs/{id}`, one per phone.

The family code is effectively the password, so it must be long and random, and it is never committed or logged.
The Firebase web key in the code is public by design; the protection comes from the Firestore rules:
only known family codes are allowed (set 2026-10-22), and **listing the `families` collection is denied**, so nobody
can find a code. The rules live only in the Firebase console, never in this public repo, because they contain the real code:

```
function napOk(id) { return id in ['<family code>']; }
match /families/{family} {
  allow get, create, update: if napOk(family);
  match /{sub}/{doc=**} { allow read, write: if napOk(family); }
}
```

Anyone can open the app, but with any other code nothing syncs. **A new family code only works after it is added to the rules**
in the Firebase console (Firestore → Rules → Publish). The same rules also cover Home log, which shares the Firebase project.

Without a family code the app runs in local-only mode (data stays on that phone).

Live sync (`connectSync`) covers the last 14 days: all the plan and its 7-day averages need. History loads older months
on demand (`loadShownMonth`), Statistics the rest of the last 30 days once (`loadLast30Days`), and Export reads the whole
log from the server. Everything read from Firestore, local storage or an imported file is validated before use
(`isValidEntry`, `cleanSettings`), because the page builds HTML from it, and escaped (`escapeHtml`) when shown.

Note: saving Settings writes this phone's targets to the family document, so a phone that joins a family with its own
settings changes the family's targets.

## The plan

The full explanation is in the app under **How the plan works**. In short:

- **Next nap** = end of the previous sleep + her usual awake window before that nap (past 7 days,
  recent days weighted more: a day's weight halves every 4 days). Awake windows are kept between 30 min and her average
  awake window of the past 7 days + 1 hour (`mx`, v3.33; every window counts: wake-up to the first nap, between naps,
  the last nap to bedtime; 3h 30m without data). Before v3.33 the limit was a fixed 3h 30m, which would have squeezed a
  2-nap rhythm. Replayed on 98 days of her 3-nap history it changes almost nothing (next nap 14.7 -> 14.5 min off,
  bedtime 25.1 -> 25.3, bedtime during a nap 27.6 -> 28.3), because the limit rarely binds there.
- **Catch-up** after short naps stretches the remaining naps to at most 1.5× their usual length (and 3 h); after long
  naps the remaining naps get shorter, never below 60% of their usual length (v3.19, shown as "−20m"). If 15+ min are
  still missing, an **extra ("bridge") nap** of 30–45 min is suggested halfway between the last nap and the target bedtime,
  only with 75 min to the awake limit (`mx`) on each side. Until it is added it is only a suggestion: the countdown and the
  notification go to bedtime, planned without it (usually earlier); once added, bedtime aims for its target.
- With more naps planned than her data has (an added or borrowed nap), the time until bedtime is shared evenly over the
  remaining awake windows, each at most its usual length, so all remaining naps move earlier.
- A suggested extra nap shows as a pulsing dashed bubble with a + on the ring and an "Extra nap? ＋ Add" row; tapping
  either adds it. The ring then animates from the old plan to the new one (`animatePlan`); the same happens after editing
  or deleting an entry (`animateNextRender` before the change, the animation runs on the next render).
- **＋ Add extra nap** adds a nap to today's plan without times (family document field `extraNaps: {day, n}`, today
  only); the plan re-times the remaining naps. **＋ Log a nap** enters real times.
- **− One nap fewer today** (v3.33) is its mirror: `extraNaps` below 0 (down to -8) takes the last planned nap out of
  today's plan, and the rest of the day is re-timed with one nap less (the day's nap time is shared over fewer naps, so
  they may get longer). It can be tapped again for another one, never below the naps she already had, and **＋ Add the
  nap back** undoes it. On such a day no bridge nap is suggested; if bedtime can't be reached within the awake limit,
  the warning still says so. The day still counts as it happened in every average (a 2-nap day counts as 2 naps). The
  "−" link reads **− Remove extra nap** while added naps are left to take back first.
- **Mis-tapped nights** (v3.36): a finished night shorter than 4 hours (`MIN_NIGHT`, `isNight` in `plan.js`) is not a
  night anywhere in the plan or Statistics: not a morning wake-up, not a bedtime, not a night length. On 20 Dec a Wake
  up tapped by mistake at 20:49, plus two nights started and stopped, made her usual wake-up 10:56 and the expected
  wake-up ~02:00. Since v3.37 History lists every night that started on a day: the real one as Bedtime, each short one
  as a **Short night** row ("not counted, under 4 hours") that can be tapped and deleted (before, only one night per day
  was shown, so the others could not be reached). And **Wake up** on a night shorter than 7 hours asks first ("The
  night has only lasted 2h 20m. End it now?", `ASK_BEFORE_ENDING_NIGHT` in `entries.js`).
- **Likely mistakes** (v3.41, `suspectEntries` in `js/core.js`): a night under 4 hours, a nap under 5 minutes or over
  4 hours, and any two entries that overlap in time (both flagged; a running one lasts until now). Checked on 538 of her
  entries: only the mis-taps of 20 Dec were flagged. They show without opening anything: an amber line under Today's
  plan ("⚠ 2 entries yesterday look like a mistake · review", for yesterday and today, `reviewLine` in `today.js`) that
  opens that day in History; an amber dot on the day in the History calendar; the reason in amber on the entry's row. To
  resolve one: fix or delete it, or tap **Looks right** in its edit box (`ok: true`, synced and exported; dropped again
  when its times or type are changed). History's "All entries" list (v3.38-3.40) became **Other entries**: only the
  nights of a day that are not its bedtime, shown only when there are any.
- **Raw entries** (v3.38), to fix mis-taps by hand: **Other entries** under a History day (since v3.41; "All entries" before) lists the nights that are not the
  day's bedtime, and **Entry log** in Settings lists every entry of the last 14 days, last
  changed first, grouped by the day of the change (`openEntryLog`, `entryRow` in `history.js`; `entryLog` in
  `js/core.js`). Each row shows the type, start and end, length, "short, not counted" for a night under 4 hours, and when
  it was **created** (from its id, which starts with the creation time in base 36: `createdAt`) and last **changed**
  (`upd`, stamped by `saveEntry` on every save since v3.38; older entries show only created). Tapping a row opens the edit
  box, which now has a **Nap / Night** switch at the top: an entry logged as the wrong type can be switched (it gets a
  fresh saved prediction for its new type; the rating row is for nights only). Since v3.39 an entry opened from the Entry log goes back to
  the log when the edit box closes (Save, Cancel, Delete), and the log redraws on every change while it is open; it has
  a Close button at the top and at the bottom.
- **How was the night?** (v3.35): once last night has ended, Today asks for a subjective rating, **Bad / Okay / Good**,
  until one of you taps it or until noon (`renderRatePrompt` in `today.js`). It is saved on the night as `rating` (1, 2,
  3; `nightRating` in `backup.js` treats anything else as unrated), synced like any change to the night, and can be set,
  changed or cleared (tap the chosen one again) in the night's edit box from History. It does not change the plan; it
  is collected to look for relations later (bedtime, day naps, awake windows against how the nights went).
- A nap number with **no data** in the past 7 days is planned like a bridge nap: at most 45 min (or the last nap
  number's usual length), halfway between the previous nap and bedtime.
- **Nap in progress** keeps the length the plan gave it a minute before it started (v3.32): the same number as its PLAN
  line, so its expected end, the ring, the row and everything planned after it agree with the plan until she wakes.
  The app only predicts, and nothing new is known while she sleeps. Before v3.32 a different rule took over once the nap
  started (earlier naps: usual length balanced by half of today's difference; the last nap: what was left of the nap-time
  goal, but long enough to keep the stretch to the target bedtime near usual), so on 9 Dec the plan said 36 min and the
  running nap 1h 27m. Replayed on 98 days: nap length 22.5 -> 21.4 min off, next nap during a nap 28.7 -> 28.1, bedtime
  during the last nap 26.4 -> 27.6, the rest unchanged. Shown as "expected +x" / "x longer than expected" and "expected
  ~HH:MM" (it used to say "target", which sounded like a goal). The old rules remain only for a nap the plan had no
  suggestion for. A nap beyond the target number of naps (added, or without data) is a bridge nap: at most 45 min (her
  past extra naps: 23–66 min, typically ~37). After an added nap, bedtime aims for its target (no lean towards a later
  bedtime).
- **Nap length** = the usual length of that nap, lengthened if earlier naps were short so the day reaches the
  usual total nap time (a nap is never stretched beyond 3h 20m; 3 hours before v3.27).
- **Bedtime** = the target bedtime, allowed to move 60 min either way (30 min before v3.27) to respect the awake limits, leaning about a
  third towards "end of last nap + usual gap before bedtime".
- **Wake-up** = this morning's logged wake-up, or the average of the past 7 mornings (shown with ~). An estimated
  wake-up can be tapped (`logWake`): it edits last night's entry if there is one, otherwise it logs last night.
- **Night ring** = the expected night runs from bedtime to her usual wake-up time (the average of the past 7
  mornings), whatever time she goes down (v3.28; before, bedtime + the average night of the past 8 days). In the logged
  history an earlier bedtime gave a longer night, not an earlier morning: replayed on 86 nights the expected night was
  25 min off on average instead of 32 (28 instead of 39 over the last 30). The same expected night is saved with each
  night (`pred.len`, from its real bedtime), so the PLAN line under the wake-up and the accuracy chart use it too. A
  night that would come out under 6 or over 14 hours, or no mornings logged yet, falls back to the average night.

`makePlan(entries, now, settings)` only uses its inputs, so tests and the backtest can feed it any history and any
"now"; the app only draws what it returns. The keys it returns are short (`B` bedtime, `bt` target bedtime, `tn`
today's naps, `wk0` wake-up, `we` this morning's night, `bn` tonight's bedtime, `cur` the nap in progress, `rows` the
plan rows, `want` the reminder, …; the comment above the return in `plan.js` lists them) and are kept as they are,
because the tools and the saved predictions rely on them.

**v3.19, nap balancing:** her naps make up for each other (after a short nap the next averaged 81 min, after a long one
52 min; the daily total varies less than single naps). Replaying 1–30 Oct, predicting each day from the days before it:
nap-length error 29.1 → 25.3 min (last 7 days) and 26.0 → 24.9 (14 days), next-nap start 15.0 → 14.2 and 12.2 → 11.2;
bedtime unchanged. It helped with a 19:30 and a 20:00 target alike. Leaning bedtime harder towards "last nap + usual gap"
was tried and left out: it helped with a 20:00 target but hurt with 19:30. Night length (about ±34 min night to night)
cannot be predicted much better than its average.

These choices were backtested on the logged history (46 days, predicting each day from the days before it):
next-nap error went from about 45 to 16 minutes, bedtime from about 25 to 20 minutes (`tools/backtest.mjs`).
The 1.5× catch-up cap and the extra nap (v2.16) brought the next nap to about 15.2 and bedtime to about 19.7 minutes.
The target for the nap in progress (v2.11) was checked the same way 30 minutes into each nap: bedtime predicted during
the last nap went from about 25 to 22 minutes off, the next nap from about 27.7 to 28.4 minutes (a small cost).

## The screens

- **Today**: the ring is the day from wake-up (sun) to bedtime (moon), drawn as inline SVG in `render()` (`js/today.js`,
  helpers in `js/ring.js`). A nap bar is a capsule only when at least 30px long, and gets the 💤 at full size from 38px
  long; shorter naps (and dots) get a smaller 💤 that fits inside them. Suggested naps get their expected start and end
  times written along the ring; a label is skipped when it would collide with another label or the sun/moon discs, and
  nap times take priority over the current-time label. A short nap with no room for two labels gets one over its
  middle ("15:59–16:40"), and only its start if that does not fit either. The current time is written along the ring
  too, but not while a nap runs: then the nap's start and its expected end are labelled (v3.25). A nap in progress is a dotted outline up to its expected end,
  filling up as she sleeps. The middle shows the countdown to the next nap or bedtime, its expected time ("at ~10:29")
  and the awake time underneath. Logged naps, the sun and the moon open the same edit box as their plan rows.
- Once today's target naps (plus any added extra naps) are logged, **Start night** becomes the filled main button and
  **Start nap** the outlined one. They keep their places; only the styles swap.
- **The edit box** opens without focusing a time field, so the keyboard only appears when a time is tapped. Times are
  typed on the numeric keypad ("1437" → 14:37, "730" → 07:30, `parseTypedTime`). A night's fields are Bedtime and Wake-up.
  **Resume** (v3.23) next to Save starts the last nap or night again (its end is removed, the same entry runs on), for
  when she wakes up and falls asleep again. Only the most recent entry, and only while nothing is running
  (`canResume` in `js/core.js`), from its row, from History or from the ring (a nap's bar, or the sun for the night).
- **Plan vs what happened** (v3.24): every logged row (wake-up, naps, bedtime, on Today, in the night view and in
  History) shows a **PLAN** line with what the app expected when it started: the saved prediction (`pred`, see
  `predBefore`), never recalculated. Under it a small notes line (night length, target, awake time) ends in amber with
  how far off the plan was ("8m early, 1m longer", "on plan"). A nap's plan is its expected start, end and length;
  bedtime's is the expected time; the wake-up's is the night's real bedtime plus its expected length, as in the
  accuracy chart (`planVsReal` in `js/core.js`, the row text in `plannedFor` in `js/ring.js`). Entries without a saved
  prediction (before v2.13, or logged with no data yet) show no plan line.
- **iPhone** (v3.26): text fields are at least 16px, because iOS zooms in on a smaller field when it is tapped and an
  installed app often stays zoomed and shifted sideways afterwards, even after reopening it. A tab swipe that the phone
  interrupts (leaving the app mid-swipe) is undone when the app is hidden or shown again (`js/tabs.js`).
- **History**: a month calendar (each bar is that day's nap total) and the selected day's wake-up, naps and bedtime.
- **Unusual days** (v3.30): a day can be marked in History ("Mark as unusual day (sick, travelling)", Undo to unmark).
  It stays in History (dashed in the calendar, a note under the date) and in the day bars of Statistics, but the plan
  does not learn from it (`withoutUnusual` in `js/core.js`, applied before `makePlan` and `predBefore`), and Statistics
  leaves it out of its lines, their averages and the accuracy chart. Today always counts for today's own plan, and the
  night that ends this morning is kept, so the wake-up stays known. The list (`unusual`, 'YYYY-MM-DD' days, at most 400) is shared through the family document like the extra naps, or kept on the phone (`nap-log.unusual`) when not
  sharing. On a real export, marking the sick day of 5 Dec moved the next day's first nap from 07:57 back to 08:21
  and bedtime from 19:07 to 19:25.
- **Statistics** (v3): charts of the last 7, 14 or 30 full days (touch a chart for each day's values: since v3.27
  every chart on the page shows that same day at once, crosshair and box, and letting go hides them all): when she falls
  asleep, when she wakes up, how long naps last, night sleep, and her day as stacked bars. Per-day figures come from
  `dailyStats` in `plan.js`. One scale per chart, so night sleep has its own chart. Each nap number that happened in
  the period gets its own line, up to Nap 6 (before v3.29 only up to Nap 4, so a 5th nap was missing from the lines;
  its time always counted in the day totals). Colours were checked for
  colour-blind separation and contrast on the dark background. Each name in a legend is a button (v3.23): tapping it
  shows only that line (or that part of the day chart) with the axis fitted to it, the other names dimmed; tapping it
  again shows them all (`chartFocus` in `stats.js`, kept while the app is open).
- **Night rating** (Statistics, v3.35): how many of the period's rated nights were Bad, Okay and Good, as three bars
  with their count and share (`ratingCounts` in `plan.js`; a night counts on the day it started, unusual days are left
  out). Not a per-day chart, so it has no touch crosshair.
- **Night sleep by bedtime** (Statistics, v3.34): the period's nights grouped by half hour of bedtime, each with its
  average night length (a dot; since v3.43 all drawn alike, however few nights), how many nights and the average wake-up after them
  (`nightByBedtime` in `plan.js`, unusual days left out). It shows whether earlier bedtimes buy longer nights: so far
  her wake-up hardly moves with bedtime, so a later bedtime has meant a shorter night. Not a per-day chart, so it has no
  touch crosshair.
  The last chart, **How far off the plan was** (v3.21), plots per day how many minutes the app was off, from the
  predictions saved with each entry (`planErrors` in `plan.js`): nap start, nap length, bedtime and wake-up (night
  length vs the expected night). Several naps on a day are averaged as absolute errors, so −20 and +20 count as 20. The
  legend shows the average over all naps or nights in the period and how many, e.g. "Nap start 13 min (48)". It
  replaced the v3.19–v3.20 table. Fair comparisons of two plan models are done offline with `tools/backtest.mjs` on
  the same days, because her weeks differ.
- Swipe left or right to change tab.

## Push reminders

Turned on per phone from the bell (🔔) at the top, next to the ⚙ (since v3.12). The bell is amber while this phone has a
working subscription and grey otherwise.

1. The app works out the next nap or bedtime and writes "notify at T minus 30 min" into the family document
   (`syncReminder`, which asks `reminderUpdate` in `js/core.js` what to write: plan it, move it, cancel it or leave it).
2. The GitHub Action runs `sender/notify.mjs`, which reads that document and, when it is due, sends a web push
   (VAPID) to every saved subscription. Dead subscriptions are removed. Rejected subscriptions are also recorded in
   the family document (`deadSubs`); a phone that still holds one throws it away and subscribes again when the app opens.
3. Secrets live only in the repo's Actions secrets: `FAMILY_CODE` and `VAPID_PRIVATE_KEY`. The repo is public,
   so the sender only logs counts, never codes or times.

Timing: GitHub's own scheduler often runs the job only every few hours, so an external timer on cron-job.org starts
the workflow every 5 minutes through the workflow dispatch API (`POST .../actions/workflows/notify.yml/dispatches`
with body `{"ref":"main"}`), using a fine-grained GitHub token limited to this repo with Actions read/write. The token
lives only in cron-job.org. GitHub's schedule stays on as a backup; doubles are harmless because each notification is
sent once (`notifySent`) and runs never overlap (`concurrency`). If notifications stop, check the cron-job.org history
first: an expired token shows up there as HTTP 401.

On iPhone, push only works when the app is opened from its home-screen icon (iOS 16.4 or later).

**Settings come from the app (v3.22):** the sender reads the Firebase project, the public push key and the address from
`js/config.js` (`sender/config.mjs`), and checks that the address is this repository's GitHub Pages address
(from `GITHUB_REPOSITORY`). Without the two secrets, without settings, or with settings for another address, it logs
why and stops without failing, so forks that skipped reminders get no error emails. The workflow checks out only
`sender/` and `js/config.js`.

## Export and import

In Settings (⚙): **Export data** downloads `nap-log-YYYY-MM-DD.json` with every entry (in shared mode the whole family
log, read from the server, not just the 14 synced days), the settings, today's added extra naps and the Statistics
range. The period picker on its right (v3.29; since v3.40 Export on the left, the period on the right, Import data on the row below) narrows the entries to the last 7, 30 or 90 days, or two chosen dates
(both included; `Backup.exportPeriod`): a nap or night counts if it starts in the period, and the file is then named
`nap-log-FROM-to-TO.json`. The layout stays the same (no new `Backup.VERSION`), so a period file imports like any
other: Merge adds it, Replace keeps only what is in it. It is built in the browser (Blob + download link), so the Content-Security-Policy needed no new address. It
**never contains the family code** or any other secret. Layout:

```
{format: 'nap-log-export', version: 5, app: '3.41', exportedAt: ms,
 settings: {targetNaps, bedtime}, extraNaps: {day, n} | null, prefs: {statsN, pushOff},
 unusual: ['YYYY-MM-DD', ...],            // version 2 (v3.30): the days marked unusual; version 1 files have none
 entries: [{id, type, start, end, pred?, rating?, upd?, ok?}, ...]}  // rating (version 3, v3.35): nights only, 1 bad, 2 okay, 3 good; upd (version 4, v3.38): last changed, ms; ok (version 5, v3.41): resolved with Looks right
```

**Import data** checks the whole file first (`Backup.parseImport` in `backup.js`): the format name and version, every
entry through `isValidEntry` plus sane times (no duplicate ids, no end before start, nothing over a day long, no entry still
open from more than a day ago), and settings, extra naps and preferences if present. One bad value refuses the whole
file and nothing is written. Older or hand-made files may leave out `settings`, `extraNaps`, `unusual`, `prefs`, `app`,
`exportedAt`, `pred` and `end`. A preview shows how many entries and which dates, then:

- **Merge** (default): adds entries whose id is not in the log yet; existing entries and the settings stay as they are.
  The file's unusual days are added to the ones marked already.
- **Replace**: the log becomes exactly the file (other entries are deleted) and the file's settings, extra naps and
  Statistics range are restored, and its unusual days replace the marked ones (if it has any). Asks a second time,
  because it syncs to both phones.

Imported entries go through the normal sync path: Firestore batch writes under the current family code (or local
storage in local-only mode). `pushOff` is exported for completeness but never imported: notifications are per phone.
When the format changes, raise `Backup.VERSION` and keep reading the older versions.

## Offline and updates

`sw.js` keeps a copy of the app's files (`APP_FILES`) in a cache named after the version and opens the app from it,
so opening never waits for the network and works offline. Network-first made every open wait for one round trip per
file once the app was split into files (found 2026-10-25), so don't go back to it.

How a release reaches a phone: `main.js` asks the browser to check `sw.js` on every start and whenever the app comes back to the
screen (registered with `updateViaCache: 'none'`). A release changes the
cache name, so the new worker downloads every file fresh (`?v=` so GitHub's CDN can't hand out an old copy, and
`cache: 'reload'` to skip the phone's HTTP cache) into a new cache. Only when all of them arrived does it take over;
`main.js` then reloads the page once (not while a field is being typed in), so the phone moves from one complete version to the next. The first open after a
release still shows the old version for a moment. Files not in the cache (an icon) come from the server once, with
`{cache: 'no-cache'}`, and are kept if they worked.

It only touches caches named `nap-log-…` (plus its old `nap-v…` ones), reads only from its own cache, only stores
successful responses, only handles requests inside `/nap-log/`, and a notification tap only focuses a Nap Log tab.

**Check for updates** (in Settings) fetches `sw.js` with `cache: 'no-store'`, reads the version from its cache name
(`versionInSw`) and compares it with `VER`. If the server has a newer one, it updates the service worker, deletes only
Nap Log's own caches and reloads. It also shows whether GitHub Pages is really serving the latest push: after pushing,
check `https://germani144.github.io/nap-log/sw.js` shows the new version; if not, push again to re-trigger the build.
Phones on older versions read that version with the regex `C=P\+'v([\d.]+)'`, so the cache-name line in `sw.js` keeps
exactly the shape `const P='nap-log-',C=P+'v3.42';` (it is marked `prettier-ignore`, and `tests/version.test.mjs`
checks it).

## Copies of the app (forks)

Friends can run their own Nap Log: fork this repository, switch on GitHub Pages, and optionally add their own Firebase
project (sharing) and push keys (reminders). Everything a copy changes is in `js/config.js`; `SETUP.md` is the
step-by-step guide, written for the person's own Claude to walk them through it. (It is shared privately as a link,
not advertised here.) In a fresh fork `js/config.js` still holds this copy's settings, but `APP_ADDRESS` does not
match the fork's address, so the app ignores them (`configAppliesHere` in `js/core.js`): it runs on its own (data on
each phone), the family code field is ignored and the bell says reminders are not set up, until the fork's own
settings are filled in. The user-facing texts say "your baby", not "she". The browser tests follow the guide: they open the app at a made-up
fork address with the Level 1 `js/config.js` taken from `SETUP.md` itself (local only), and with its own Firebase
project (two phones share). Keep those tests passing when `SETUP.md` changes.

## Security

- No secrets in the code (the repo is public): the Firebase web key is public by design and the Firestore rules decide who may read or write. The family code and the VAPID private key live only on the phones and in Actions secrets.
- Synced and imported data is validated (`isValidEntry`, `cleanSettings`, `Backup.parseImport`) and escaped (`escapeHtml`) before it is shown.
- Export files hold personal data. They never contain the family code, and they must never be committed (`nap-log-*.json` is in `.gitignore`).
- `index.html` sets a Content-Security-Policy: scripts only from this site and the pinned Firebase SDK on gstatic.com, styles and fonts also from Google Fonts, and data may only be sent to this site and Firestore (`firestore.googleapis.com`, plus Google's connectivity pixel that Firestore uses). No inline scripts are allowed (no `'unsafe-inline'` in `script-src`): all code is in files, and taps use `data-act` attributes instead of `onclick` code. Inline styles are still allowed (`style-src 'unsafe-inline'`), for the few computed positions and colours.
- The push sender sends `Referer: https://germani144.github.io/nap-log/` with every Firestore request, so the web key can be restricted to the app's address in Google Cloud without breaking notifications.

## Tests

```
TZ=Europe/Copenhagen node --test tests/*.test.mjs      # unit tests (no install needed), or: npm test
npm install                                             # once, for the browser tests and Prettier
npx playwright install chromium                         # once, if Chromium is not installed yet
npm run test:browser                                    # browser tests
npm run format                                          # Prettier (npm run format:check only checks)
TZ=Europe/Copenhagen node tools/backtest.mjs nap-log-2026-10-31.json --from 2026-10-17   # replay with this plan.js
TZ=Europe/Copenhagen node tools/accuracy.mjs nap-log-2026-10-31.json --days 7            # what the app predicted
```

**Unit tests** (`tests/*.test.mjs`, Node's built-in runner):

| File                    | What it checks                                                                                       |
| ----------------------- | ---------------------------------------------------------------------------------------------------- |
| `plan.test.mjs`         | The plan maths: awake windows, catch-up, extra naps, bedtime limits, predictions, daily statistics   |
| `backup.test.mjs`       | Export/import: round-trips, refused files, old exports with missing fields, Merge and Replace        |
| `core.test.mjs`         | The shared helpers: escaping, tap actions, typed times, extra naps, when the reminder is (re)planned |
| `storage.test.mjs`      | localStorage keys under `nap-log.` and the one-time move from `nt_`, run on `js/storage.js` itself   |
| `sw.test.mjs`           | The service worker opens from its cache, only touches its own caches and scope, saves every file     |
| `clock-change.test.mjs` | The days the clocks change: reminders, saved predictions and "the past 7 days" still use clock time  |
| `version.test.mjs`      | `VER` matches the `sw.js` cache name, in the shape older versions read                               |

**Browser tests** (`tests/browser/`): the real app in mobile-emulated Chromium (Pixel 7, one iPhone check) with a fixed
clock and no network. The Firebase SDK is replaced by `fake-firebase.js`, a small fake Firestore whose data the test
runner keeps (`harness.mjs`), so two "phones" share one family log. They cover logging naps and nights with the buttons
and by hand, editing, resuming and deleting (typed times, refusals), the plan screen, extra naps, an unlogged wake-up, settings,
sharing between two phones (naps, extra naps, settings, the reminder), History loading older months, Statistics (and its tappable legends),
export → import (Merge, Replace with its second confirmation, a broken file), the bell, tab swipes, offline use,
Check for updates and copies at another address (`address` and `config` options of `openPhone`). Every test also fails on any console error or Content-Security-Policy violation.

**Benchmarking a plan change:** export from the phone (Settings → Export data, keep the file outside the repo), then run
`tools/backtest.mjs` on it with the old and the new `plan.js` over the same days (`--from`, `--to`; the export's target
bedtime is used unless `--bedtime` is given). It reports next-nap and bedtime error, the same from the middle of a nap,
nap length (the target a minute into each nap) and night length. After a release, the **How far off the plan was** plot
in Statistics shows the real-world effect day by day; `tools/accuracy.mjs --days 7` gives the same per app version.

All test data is made up. The backtest and accuracy tools need an export of the logged entries; it holds personal
data, so keep it out of the repo (`history*.json` and `nap-log-*.json` are ignored). Run the backtest before and after
changing the plan logic. It replays history with today's code and settings; `accuracy.mjs` instead uses the
predictions saved with each entry, so it also reflects old settings and versions, and shows how often naps start before
or after the suggestion (a hint of how much the suggestions steer you).

# Changing the code

- **Releases:** every release gets a version `vMAJOR.MINOR` (minor +1 per release, major for big redesigns), set in two
  places: `VER` in `js/version.js` (shown next to the title and saved with each prediction) and the cache name in `sw.js`
  (`nap-log-v3.42`), or phones keep showing the old version. Run all tests, then push to main.
- **Clock changes:** a day is not always 24 hours (23 in March, 25 in October). Go from a day to the next with
  `addDays`, and from a plan time (minutes of the day) to a moment with `timeAtMinute` (both in `plan.js`); never add
  `DAY` or `minutes × 60000` to a midnight. `tests/clock-change.test.mjs` covers both clock changes (fixed in v3.16:
  a typed wake-up after the October night was saved an hour early, and that day's reminders came an hour early).
- **Plan changes and rollback:** model changes are made on a feature branch (one commit per idea), benchmarked with
  `tools/backtest.mjs` on an export, then merged into main with a merge commit (`git merge --no-ff`) followed by a
  separate release commit that bumps the version. Each release gets a branch `release/vX.Y` on its release commit
  (`release/v3.18`, `release/v3.19`, …; Claude's cloud sessions cannot push git tags). To roll one idea back,
  `git revert <its commit>`; to roll the whole branch back, `git revert -m 1 <merge commit>`. Either way, then bump
  the version again (for example v3.20): phones only take a release whose cache name changed, so a revert without a
  new version would not reach them. Watch **How far off the plan was** in Statistics after a model change, and replay old vs new on an export.
- **Plan logic** goes in `plan.js` with a test; screen code in `js/`; small pure helpers in `js/core.js` with a test.
- **A new tap action:** add it to `ACTIONS` in `js/main.js` and put `tapAction('name', { … })` on the element. Never
  `onclick=` (the CSP blocks it, and the browser tests fail on it).
- **A new file:** add its `<script>` to `index.html` in the right place and its path to `APP_FILES` in `sw.js`
  (`tests/sw.test.mjs` checks this).
- **localStorage** is shared with any other app on this address: every key starts with `nap-log.` (use `load`/`save`,
  or `lsGet`/`lsSet`/`lsDel`).
- **Firestore REST** (`sender/`): in `commit` writes the document `name` must contain the family code **raw**, not
  URL-encoded (the code has spaces). In URL paths it must be encoded.
- **Formatting:** Prettier (`npm run format`), except the `prettier-ignore` cache-name line in `sw.js`.
