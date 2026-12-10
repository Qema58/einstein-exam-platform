# Einstein Academy exam platform — code review package (rev 10)

Single-academy exam platform (Arabic UI, German exam content) used by one academy:
students take exams, teachers create groups / open exams / grade, the owner manages
teachers, levels and exams.

No secrets are included. The only secret material the code needs is supplied by the
hosting platform as environment bindings (see "Secrets" below).

## rev 10 changes (same day)

One fix, from the rev 9 review.

**A retake grant now checks every result the student has on that exam version, not just the latest.**
The grant's guard read `results.attempt_id = attempts.id`, so it only saw the result of the attempt
being granted. Scenario that slipped through: the student sits version A, the teacher releases the
answers of version A, the student retakes on version B, and a new retake is granted on version A. The
guard looked at the version-B result (not released) and allowed a retake on a version whose answers the
student had already seen. The guard now matches on `student_id`, `exam_id` and `exam_version_id`:

    WHERE id=? AND NOT EXISTS (SELECT 1 FROM results r
      WHERE r.student_id=attempts.student_id
        AND r.exam_id=attempts.exam_id
        AND r.exam_version_id=?          -- the version the retake will run on
        AND r.review_released=1)

Tested on the local staging copy with exam 189 (two versions, 231 and 226):
- sit 231, release its answers, grant a retake on 226 → 200 (nothing released on 226)
- sit the retake on 226, then grant a retake on 231 → 409 `answers_released` (fixed; the same script
  against the rev 9 condition returns 200, which reproduces the reviewer's finding)
- grant another retake on 226 → 200 (still allowed)
The four release/grant cases from rev 9 still pass 4/4, and the 10-round concurrency test still ends
with 0 rounds where both the release and the grant applied.

## rev 9 changes (same day)

Two follow-ups from the rev 8 review.

**1. Sync and save responses are bound to the attempt that asked for them.**
`SAVE_REV` is reset when a new attempt starts (`setAttemptTag`), but a sync request issued for the
previous attempt was still in flight and its response, arriving later, raised the revision of the new
attempt (`Math.max` from rev 8 made it worse). Both paths now capture `ATTEMPT_ID` before the request
and drop the response when it changed:
- `resyncFromServer()`: `const atId = ATTEMPT_ID;` … after the response `if (atId !== ATTEMPT_ID) return false;`
  (checked before the `RESYNC_SEQ` check, so a response from another attempt never merges answers or
  touches the revision);
- `flushSave()`: same capture, and `if (atId !== ATTEMPT_ID) break;` before the response is applied
  (no `SAVE_REV` update, no `onSave`, no retry scheduling from a dead attempt).

Tested in the same Node harness with a mocked `api()`: 4/4 pass.
- sync issued on attempt 1, attempt 2 starts, old answer arrives → dropped, revision stays 0, no answers merged
- save issued on attempt 1, attempt 3 starts, response arrives → dropped, revision 0, `onSave` not called
- normal save within the same attempt still applies
- same-attempt stale sync is still ignored (rev 8 behaviour kept), and the rev 8 suite still passes 6/6

**2. Release and retake-grant are now single conditional statements (race closed).**
Both routes checked first and wrote afterwards, so a release and a grant arriving together could both
pass their check. Both writes now carry the condition inside the statement, so SQLite's write
serialisation decides the winner:
- release: `UPDATE results SET review_released=1 WHERE id=? AND pending_review=0 AND review_released=0
  AND NOT EXISTS (… retake_allowed on this version, or an active attempt on this version)`; if no row
  changed, it re-reads to return `already`, `pending_review` or `retake_granted`;
- grant: `UPDATE attempts SET retake_allowed=1 … WHERE id=? AND NOT EXISTS (SELECT 1 FROM results
  WHERE attempt_id=attempts.id AND review_released=1 AND exam_version_id=?)`.

Tested on the local staging copy:
- the four behavioural cases from rev 8 still pass 4/4 (grant then release 409; other version 200;
  release then grant 409; retake in progress 409);
- race test: 10 rounds, release and grant fired at the same instant with a barrier. Every round
  exactly one won (one 200, one 409), and in no round did the database end with `review_released=1`
  and `retake_allowed=1` on the same version: 0 violations.

Browser behaviour re-measured after both changes: idle tab 100 s = 0 writes, one answer + 60 s idle =
1 write, answer saved on a second device while idle = 0 writes and it appears, emergency stop while
idle = screen closes with 0 writes.

## rev 8 changes (same day)

Two review findings closed before the night deploy.

**1. A late sync response could move the answer revision backwards.**
`resyncFromServer()` assigned the revision it read straight into `SAVE_REV`. A sync request issued
before an autosave, whose response arrived after it, therefore set `SAVE_REV` back to the older value,
and the next autosave went out with a stale revision and bounced with `revision_conflict`. Fixes:
- every sync takes a sequence number (`RESYNC_SEQ`); a response whose number is not the newest is
  dropped before it can touch state or merge answers;
- `SAVE_REV` only moves forward: `Math.max(SAVE_REV, serverRevision)` on both the sync path and the
  save path.

Tested by extracting `resyncFromServer` from the shipped file into a Node harness with a mocked
`api()`: a stale response that arrives after a newer save keeps the revision (3, not 1); two syncs
answered out of order apply the newer one and ignore the older (answers and revision both untouched);
a normal sync still applies; a newer local edit still wins over an older server answer and is queued
for push; a closed attempt still stops saving. 6/6 pass.

**2. Releasing answers is now checked against a granted retake (both directions).**
The retake route refused to grant a retake on a version whose answers were already released, but the
release route did not look at retakes at all, so a teacher could grant a retake first and release the
answers second: the student then sat the same version knowing the keys. `/results/:id/release` now
refuses with `retake_granted` (409) when, for that student and exam, any attempt has
`retake_allowed=1 AND retake_version_id = this result's version`, or has an `active` attempt on that
same version. The retake lives on the attempt row that produced the result, so the check looks at all
of the student's attempts for the exam rather than excluding the result's own attempt. A retake granted
on a different version does not block the release.

Tested on the local staging copy: (a) retake granted on the same version then release → 409, cancel the
retake → release 200; (b) retake granted on another version → release 200; (c) release then grant on
the same version → 409 `answers_released` (unchanged); (d) student actually sitting the retake on the
same version → release 409. 4/4 pass.

Re-measured after both changes: idle tab 100 s = 0 writes, one answer + 60 s idle = 1 write, answer
saved on a second device while idle = 0 writes and the answer appears, emergency stop while idle =
screen closes with 0 writes.

## rev 7 changes (same day)

**1. The 30-second heartbeat no longer writes.**
`setInterval(() => { pushSave(); }, 30000)` called `pushSave()`, which set `SAVE_DIRTY = true` before
calling `flushSave()`, so every heartbeat wrote one `e2_attempts` row even when the student had
changed nothing. That is 120 rows per hour of exam per student, the largest single share of the free
tier's 100,000 rows written per day.

The heartbeat is now `heartbeat()`:
- if a save is already on its way (the 1.5 s debounce timer is pending) it does nothing;
- if there are unsaved edits (`SAVE_DIRTY` / `SAVE_BUSY`) it flushes them, as before;
- otherwise it calls `resyncFromServer()`: one `GET /student/exam`, zero writes, which still refreshes
  the revision, merges answers written from another device, and closes the screen when the attempt is
  no longer running.

The debounce timer now clears its own handle (`autoT = null`) so the heartbeat can tell "save pending"
from "nothing pending".

**2. `resyncFromServer()` stops saving when the server says the attempt is gone.**
With the heartbeat no longer saving, closure has to be detected on the read path. A `closedErr`
response now calls `stopSaving()`, and any state other than `running` (closed, submitted, pending
review, abandoned) also stops saving and redraws. Before, a non-`ok` payload returned early and left
the exam screen running.

Measured on the local staging copy, counting rows written per request:
- idle tab, 100 s of exam time: 0 writes (was 3)
- one answer, then 60 s idle: 1 write (was 3)
- an answer saved on a second device while this tab is idle: 0 writes here, the answer still appears
- emergency stop while the tab is idle: the screen closes, 0 writes

Per student exam this moves the cost from roughly 160-210 rows to roughly 40-90, and an open idle tab
costs nothing.

**3. Media stays in D1 (owner's decision).**
Moving audio and question images out of D1 into R2 was prepared as a plan only and was not applied.
The owner decided to leave media where it is, so there is no R2 bucket, no binding and no migration in
this package. Audio keeps living in `e2_media` / `e2_media_chunks` and is served by `GET /media/<key>`.

**4. Migration 016: an index on the session expiry column.**
The login path runs `DELETE FROM e2_tokens WHERE expires_at < ?` on every login, which without an index
scans the whole token table. Measured on the local staging copy with 3,447 tokens: a login read 3,466
rows; with the index it reads 20. On the live database (1,073 tokens) each login reads about 1,090 rows
for nothing, and the table grows with every login. `migrations/016_index_tokens_exp.sql` is one
`CREATE INDEX IF NOT EXISTS idx_tokens_exp ON e2_tokens(expires_at)`, idempotent, no data change.

## rev 3 changes (same day)

1. **Every path that closes an attempt passes the answer revision.** `closeExpired()`
   (time up, emergency stop, starting another exam) now re-reads the attempt, grades the
   answers stored on the server (never an older in-memory copy), passes
   `answer_revision` into the conditional `UPDATE`, and retries up to three times when a
   newer autosave lands in the same instant. Manual submit requires a `revision`
   (`409 revision_required` when missing) and rejects a mismatch.
2. **The front end resyncs instead of resending stale answers.** On a 409 the client
   calls `resyncFromServer()`: it fetches the live state, adopts the server revision,
   merges (server answers fill the gaps, the current screen wins on questions it has),
   then saves/submits once. A second conflict stops with a message instead of looping.
   On resume the server copy wins; the local cache only fills questions the server has
   no answer for.
3. **DB constraints for attempts.** `ux_attempt_active` (unique, `student_id`, partial
   `WHERE state='active'`) and `ux_attempt_no` (unique, `student_id`, `exam_id`,
   `attempt_no`) are now in `migrations/013_schema_complete.sql` and in
   `restore_sync.py`, and were applied to the live database. Verified: two simultaneous
   start requests leave exactly one active attempt; a raw insert of a second active
   attempt is refused by the DB; a duplicate `attempt_no` is refused; a retake creates
   `attempt_no = 2`; a restored backup gets both indexes.
4. **Emergency stop.** Chunk lowered to 5 attempts per request, the stop timestamp is
   written once (later chunks keep the original time), and the admin screen keeps going
   when a chunk fails, warning the user if attempts are still open. Verified with six
   live attempts: call 1 closed 5 and reported `remaining: 1`, call 2 closed the last
   one, both reported the same `stoppedAt`.

## rev 6 changes (same day)

Sixth review round: the merge policy had two holes left, and two write paths were still split.

**1. `restore()` now uses `mergeAnswers()` too.**
On resume it used to keep any non-empty server answer and only fill the gaps from the cache, so an
offline edit newer than the server copy was replaced by the older one, and the stale answer kept the
newer timestamp. It now merges the cached copy with the on-screen (server) state through the same
function, so the newest per-question timestamp wins in both directions, and a local win is marked
for push.

**2. A deletion is a valid edit.**
`mergeAnswers()` compared "has a value" against "is empty" and always kept the value, so an answer
the student had cleared came back on the next sync. It now compares timestamps first: an empty value
with a newer timestamp wins (the answer stays deleted), a stale deletion loses to a newer answer, and
only an exact tie falls back to "the side with a value wins" so an empty cache cannot wipe a saved
answer.

Tested by extracting `mergeAnswers` from the deployed file: restore with OLD SERVER (t=100) and
NEW OFFLINE (t=200) keeps NEW OFFLINE with t=200 and pushes it; a deletion at t=200 beats an answer
at t=100 and settles after it is saved; a deletion at t=200 loses to an answer at t=300; an empty
local value with no timestamp does not wipe a saved answer; server-newer, local-only, server-only,
blanks and unknown-timestamp cases still pass (13 cases).

**3. The answer timestamps are written inside the submit transaction.**
`finalizeAttempt()` takes the merged timestamps and writes `answers_ts_json` in the same `UPDATE`
that closes the attempt (`answers_ts_json=COALESCE(?, answers_ts_json)`), inside the same batch as
the result and the event. The separate `UPDATE` that ran before the submit is gone.

**4. The resume path checks `closeExpired`.**
`/student/attempt/start`'s emergency branch returned `attemptDoneJson(res, me)` without looking at
the result; it now returns `close_failed` when the close failed, like every other close path.

## rev 5 changes (same day)

Fifth review round. Five items, all live and tested on temporary data.

**1. Answer merge is newest-wins, per question (was: server always wins).**
Every answer now carries a timestamp. `migrations/015_answers_ts.sql` adds
`e2_attempts.answers_ts_json` (`question key → epoch ms`). The autosave merges the timestamps it
receives with the stored ones (max per key, and a client value is capped at server now + 60s so a
wrong device clock cannot make an old answer look newest), and `/student/exam`, the start payload
and the resume payload all return `answers_ts`. The front end keeps the same map (`ANS_TS`), marks
a question on every answer change, sends it with autosave and submit, and merges with
`mergeAnswers()`: per question, the newer timestamp wins; an answer that exists on one side only is
kept; a newer local answer is marked for push instead of being overwritten. When neither side has a
timestamp (cache written before this version), the screen's answer is kept and pushed.

Tested by extracting `mergeAnswers` from the deployed `script.js` and running it directly:
server old (ts 100) + local newer (ts 200) → `NEW OFFLINE`, push; server newer (300) + local old
(200) → `NEW SERVER`, no push; local-only question kept and pushed; server-only question kept;
empty local does not wipe a saved answer; blanks array newest wins; no timestamps on either side →
local kept and pushed. Live round trip: autosave with `ats {a2_g1_1: 111111}` → `/student/exam`
returns `answers_ts {a2_g1_1: 111111}`; a later save with `999999999` is stored.

**2. `purgeOldKeys` no longer deletes current keys.**
It removed every key starting with `a11Ans:` or `a11Submit:` — which includes the current
`a11Ans:v2:` / `a11Submit:v2:` keys, so a page reload threw away the local answers and any pending
submit. It now removes only keys without `:v2:`. Tested with the real function against a fake
`localStorage`: both current keys survive, both legacy keys are removed.

**3. Every close path reads `closeExpired`'s result.**
`closeOtherActive` now returns `{closed, failed}` and the start route answers `close_failed` instead
of pretending the other attempt was closed; the teacher attempts list keeps an attempt visible when
its close failed instead of dropping it from the list.

**4. The emergency stop is a condition inside the writes, not only a check before them.**
The final submit `UPDATE` carries `AND NOT EXISTS (SELECT 1 FROM e2_settings WHERE key=
'emergency_stop_at' AND value<>'')` (submit path only, so the closing paths still work during a
stop), and a new attempt is created with `INSERT ... SELECT ... WHERE NOT EXISTS (same condition)`.
Proven at the SQL level on the live database: with the flag on, the guarded attempt INSERT wrote 0
rows and the guarded submit UPDATE left the attempt `active`; with the flag off the same UPDATE
submitted it. Live: starting an exam while stopped is refused (`closed` / `emergency`) and no
attempt row is created.

**5. `migrations/014` is foreign-key safe inside a transaction.**
The previous version used `PRAGMA foreign_keys=OFF` and renamed the parent table, which fails on D1
(no FK toggling inside a transaction, and the rename leaves the child tables pointing at a name that
is about to disappear). The new file never touches the FK pragmas: it creates `e2_attempts_new`,
copies the rows, rebuilds the two child tables (`e2_results`, `e2_attempt_events`) against the new
table, drops the old attempts table (nothing references it at that point) and renames the new one,
then recreates all indexes. Tested with `foreign_keys=ON` inside one transaction on a database built
from 001..013 with child rows: commit OK, 2 attempts / 2 results / 2 events preserved, old UNIQUE
gone, children pointing at `e2_attempts`, `foreign_key_check` clean, retake insert accepted. Applied
to the live D1 after taking an export (`live_before_rev5.sql`): 1 attempt / 1 result preserved, no
old UNIQUE, the four indexes present, `foreign_key_check` empty, then `015` applied.

A separate throwaway D1 database was not available (the account is at its database limit), so the
production check was run on the live database with an export taken immediately before it.

## rev 4 changes (same day)

Fourth review round. Four items, all applied to the live site and tested on temporary data.

**1. Old `UNIQUE(student_id, exam_id)` on `e2_attempts` (001_schema.sql:175).**
The constraint blocked any second attempt for the same student and exam, so an authorized
retake failed at the database. SQLite cannot drop a constraint in place, so
`migrations/014_drop_old_attempt_unique.sql` rebuilds the table: same 29 columns without the
old UNIQUE, rows copied, old table dropped, all four indexes recreated. The real limits stay:
`ux_attempt_active` (one active attempt per student) and `ux_attempt_no` (unique attempt number
per student and exam). Applied to the live database; before and after: 1 attempt, 1 result,
0 active, and `instr(sql,'UNIQUE(student_id, exam_id)') = 0`.

Test on a database built from 001..013 only: the second attempt was refused with
`UNIQUE constraint failed: e2_attempts.student_id, e2_attempts.exam_id`; after 014 the same
insert succeeded, a second active attempt was still refused (`ux_attempt_active`) and a duplicate
`attempt_no` was still refused (`ux_attempt_no`). Live retake through the API: start, submit,
`/retake`, start again → `attempt_no = 2` and the attempt is active.

**2. A failed close no longer looks like a submit.**
`closeExpired` used to return `null` when three consecutive attempts failed, and every caller read
that as success. It now returns `{ failed: true }`, and every caller checks it: the student autosave
and submit paths (`time_up` and `emergency_stop`), the `/student/exam` and `/student/state` resume
paths, the teacher close route, and both emergency stop and resume loops return
`close_failed` (HTTP 409, or 503 on the resume path) instead of a "submitted" screen. The student
keeps the attempt open and can retry; the teacher is told the close did not happen.

**3. One resync path in the front end.**
`resyncFromServer()` is now the only place that merges server and screen state, and the server
wins: server answers are written to the screen, local answers only fill questions the server has
no answer for, and the merged set is written back to `localStorage`. Every path that used to send
a stale local copy goes through it first: the retry after a network drop (`scheduleRetry`), the
pending submit replayed on `online`, the pending submit replayed at resume, and the conflict retry
inside `flushSave` and `submitExam`. The screen is also restored after the server payload instead
of before it (`applyAnswers` then `restore()`), so a stale local copy can never overwrite a newer
saved answer.

**4. One rule for empty attempts, chunked resume, atomic timestamp.**
- An attempt with no answers is recorded `stopped` with no result on every path (deadline,
  emergency stop, teacher close, other-exam start). Before, the admin path abandoned it while the
  student path graded it as zero.
- `abandonAttempt` is atomic: it updates only when `state='active'` and `answer_revision` still
  matches the row it read, and a conflict makes `closeExpired` re-read and retry.
- `/owner/emergency-resume` now closes in chunks of `EMERGENCY_CHUNK` (5) and returns
  `remaining` / `resumed`, like the stop route; the admin button loops until `remaining` is 0.
- The stop timestamp is written by one atomic upsert (`ON CONFLICT(key) DO UPDATE ... WHERE value
  IS NULL OR value=''`), so simultaneous stops keep one timestamp and later chunks reuse it.
- The emergency check and the answer write are now one statement: the autosave `UPDATE` carries
  `AND NOT EXISTS (SELECT 1 FROM e2_settings WHERE key='emergency_stop_at' AND value<>'')`, so an
  answer cannot be saved after the stop flag lands. If the update is refused for that reason the
  route closes the attempt with `emergency_stop` instead of reporting a revision conflict.

Tests run on the live site against temporary groups and students, then deleted; the database is
back to its baseline (9 students, 2 teachers, 4 groups, 5 exams, 1 attempt, 1 result 8/74,
0 active attempts, `emergency_stop_at` empty).

The rev 5 tests were run the same way and the database is back to the same baseline.

## What changed since the first package (10 Dec, rev 2)

1. **No questions before the attempt starts.** `GET /student/exam` used to return the
   whole exam (every section and question) while the state was `available`. It now
   returns exam metadata and counts only (`examMeta()`): title, duration, total points,
   number of sections / audio sections / written items. Questions arrive with
   `POST /student/attempt/start`, which creates the attempt first.
2. **No answer keys in any student response before release.** The `submitted` branch of
   `/student/exam` called `resultPayload()` without the `withKeys` option, whose default
   is to include the key (`exp`). It now passes `{ withKeys: releasedOf(result) }`, the
   same rule the other result routes already used. `stripKeys()` removes `exp`,
   `exp_text` and `expected`.
3. **Atomic autosave and submit.** Autosave without a `revision` is rejected
   (`409 revision_required`); a stale revision is rejected (`409 revision_conflict`).
   Submit now passes its revision into `finalizeAttempt()` and the revision is part of
   the same conditional `UPDATE` that closes the attempt, so a submit can never be
   graded on answers older than the ones it was based on. A conflict returns
   `409 revision_conflict` with the current revision and the client retries.
4. **Complete schema.** `migrations/013_schema_complete.sql` adds the 17 columns the
   worker uses that only ever existed on the live database (`e2_attempts`: group_id,
   teacher_id, attempt_no, retake_of, opened_by, opened_at, retake_allowed,
   retake_allowed_by, retake_allowed_at, answer_revision, retake_version_id;
   `e2_exams`: created_by, shared_all; `e2_questions`: code; `e2_results`:
   review_released; `e2_sections`: code, audio_json) plus the
   `e2_attempts_student_exam` index. Applying 001…013 to an empty database now
   produces every table, column and index the live database has (verified: 26 `e2_`
   tables, 0 column diffs, 0 missing indexes).
5. **Emergency stop in bounded chunks.** `/owner/emergency-stop` used to close every
   active attempt in one request (several statements per attempt). It now closes at
   most `EMERGENCY_CHUNK = 20` attempts per call and returns `remaining`; the admin
   screen calls it repeatedly until `remaining` is 0.
6. Smaller fixes from the QA sweep: teacher group creation returned 500 (the legacy
   `levels` placeholder row was missing); after login a student with several exams
   landed on the first one while a running attempt stayed hidden (the picker now shows,
   and the server defaults to a running attempt); submit crashed with
   "Assignment to constant variable" when the server returned `revision_conflict`.

## Deploy layout

Cloudflare Pages publishes the `site/` folder. Its root holds the static files plus
`site/_worker.js`, which is the Pages advanced-mode worker and handles every request under
`/api/v2/*`. `worker/_worker.js` in the development tree is the same file before the copy step
(`cp worker/_worker.js site/_worker.js`); nothing else is generated. A deploy is:

    CLOUDFLARE_API_TOKEN=... ./node_modules/.bin/wrangler pages deploy site \
      --project-name einstein-academy-exams --branch main --commit-dirty=true

## Stack

- **Cloudflare Pages** hosts the static front end and serves it from `site/`.
- **Cloudflare Pages Functions** runs the whole API: one file, `worker/_worker.js`
  (copied to `site/_worker.js` at deploy time). No framework, no build step, plain
  `fetch(request, env)` with a hand-rolled router.
- **Cloudflare D1** (SQLite) is the only data store: `env.DB`.
- No server, no container, no ORM. All SQL is parameterised.
- Front end is plain HTML/CSS/JS (no framework, no bundler). `vendor/` holds
  html2canvas and jsPDF, used only for the "download result as PDF" button.

## Files

| File | Role |
| --- | --- |
| `index.html` + `script.js` + `style.css` | Student app: login, exam picker, exam runner, result screen |
| `admin.html` + `admin.js` + `admin.css` | Staff app: owner + teacher dashboards (groups, students, assignments, results, reviews, teachers, levels) |
| `builder.js` | Exam builder/editor (sections, questions, options, answer keys, media, versions) |
| `report.js` | Result report / PDF export view |
| `_worker.js` | The entire backend: auth, sessions, student exam flow, grading, builder API, reports, media. This is the file that runs on Pages: it is deployed as `site/_worker.js` in the project folder, and the copy here is byte-identical to the deployed one (md5 `960d01a0343854be8ffae9c24ef8d8da`, 143,853 bytes). There is only one worker in this package. |
| `migrations/*.sql` | D1 schema, applied in numeric order |
| `migrations/restore_sync.py` | Brings a restored (older) backup up to the current schema |
| `vendor/*.min.js` | html2canvas, jsPDF |

## Data model (see `migrations/`)

Content is versioned so a published exam never changes under a running attempt:

- `levels` — coarse levels (A1, A2, B1, B2 …). `group_levels` — the level a group belongs to.
- `exams` — one row per exam (`code`, `title_de`, `title_ar`, `level_id`, `status`
  draft/published, `current_version`, `created_by`, `shared_all`).
- `exam_versions` — one row per version (`version`, `duration_min`, `total_points`,
  `published_at`). Editing a published exam creates a new version.
- `sections` — ordered sections inside a version (`position`, `code`, `title_de`,
  `title_ar`, `intro`, `audio_json`).
- `questions` — ordered items inside a section (`code`, `type`, `points`, `prompt_json`).
  `type` is constrained to `mc`, `blanks`, `text`, `example`. Non-scored layout blocks
  (passages, tables, media) ride on `example` with hints in `prompt_json`.
- `options` — choices for `mc` items. `question_keys` — the answer key, one row per
  scored question (`key_json`: indexes for `mc`, accepted strings for `blanks`). Keys
  never leave the server unless the result has been released for review.
- `students`, `teachers` — accounts. `pass_sha` is PBKDF2-SHA256 (100 000 iterations);
  `pass_show` is the same password sealed with `PW_SEAL_KEY` so a teacher can re-read it.
- `groups`, `memberships`, `group_exams` (which exam is open for which group),
  `sessions`, `assignments` (per-student window: opens_at, latest_start, duration, closed_at).
- `attempts` — one row per attempt: `exam_version_id` pinned at start, `state`
  (active/submitted/expired/stopped), `answers_json`, `plays_json`, `deadline_at`,
  `answer_revision` (optimistic concurrency), `attempt_no`, `retake_*`.
- `attempt_events` — audit trail per attempt (start, audio play, visibility, copy/paste,
  submit, auto-close).
- `results` — graded outcome: `score`, `auto_score`, `total`, `detail_json`,
  `manual_json`, `pending_review`, `review_released`.
- `media` — uploaded audio/images, served through `/api/v2/media/<id>`.
- `audit_log` — every staff mutation.
- Legacy `a11_*` / `a11s_*` tables belong to the previous platform and are untouched.

## Auth and sessions

- Passwords: PBKDF2-SHA256, 100 000 iterations, 16-byte salt, stored as
  `pbkdf2$100000$<salt hex>$<hash hex>`.
- Login returns an opaque random token; only its SHA-256 hash is stored (`tokens`), with
  an expiry. Clients send `Authorization: Bearer <token>`.
- Roles: `owner`, `teacher`, `student`. Every staff route re-checks the role and, for
  teachers, that the student/group/exam belongs to them. Students are blocked from
  `/exams*` and from every `/owner/*` and `/teacher/*` route.
- Brute force: failed logins are counted per username (8 failures → 10 min, 16 → 1 h);
  unknown user and wrong password both return `bad_credentials`.

## Exam flow (student)

1. `GET /student/exams` lists what the student may open, with each exam's state.
2. `GET /student/exam` returns the state. For `available` it returns metadata only —
   no sections, no questions.
3. `POST /student/attempt/start` creates (or resumes) the single active attempt, pins the
   version, sets `deadline_at`, closes any other active attempt, and returns the exam with
   all answer keys stripped.
4. `POST /student/attempt/autosave` requires a `revision`; a stale one gets 409. It also
   refuses once the attempt is no longer active or the deadline passed.
5. `POST /student/attempt/submit` grades on the server (`finalizeAttempt`): `mc` against
   `question_keys`, `blanks` normalised, `text` left for the teacher. If any written item
   exists the result is `pending_review` and no score is returned until the teacher grades
   and releases it. Submitting an already-submitted attempt is idempotent (returns the
   existing result). A submit whose revision no longer matches returns 409 and the client
   retries with the current revision.
6. Deadlines, emergency stop and starting another exam all close the attempt with the
   answers saved so far.

## Grading and review

- All grading is server-side; the student payload never contains `key_json`.
- `GET /reviews/<result_id>` shows the written items; `POST /reviews/<result_id>` takes
  `marks[]` (`code`, `ok`, `points`). Missing marks, non-numeric or out-of-range points,
  and "wrong but with points" are rejected.
- `POST /results/<id>/release` sets `review_released`; only then does the student see the
  score and the per-question breakdown (with the keys).

## Staff side

- Owner: teachers CRUD + reset + delete, levels, groups, students, overview counters,
  emergency stop/resume (chunked).
- Teacher: own groups only. Create a group, add students (server generates username and a
  random password shown to the teacher), open/close an exam for a group, per-student
  assignments, results, reviews, CSV export.
- Exam builder: create exam → new version → sections → questions → options → keys →
  media → publish. Publishing validates everything at once (empty exam, key outside the
  options, empty options, blank-count mismatch, duplicate codes, written question with an
  automatic key, zero total, bad duration).

## Routes (summary)

`/api/v2` prefix:

- Public: `/health`, `/public/info`, `/setup/status`, `/auth/login`, `/auth/logout`,
  `/auth/recover`, `/media/<key>` (unguessable key, needed so `<audio>` can stream)
- Student: `/student/exams`, `/student/exam`, `/student/attempt/start|event|autosave|submit`,
  `/student/result`
- Staff: `/exams`, `/exams/<id>`, `/exams/<id>/versions`, `/exams/<id>/share`,
  `/exams/<id>/publish`, `/media` (upload), `/retake`
- Teacher: `/teacher/overview`, `/teacher/toggle`, `/teacher/groups`,
  `/teacher/groups/<id>/students|exams|sessions`, `/teacher/students/<id>/assignments`,
  `/teacher/students/<id>/(reset|active)`, `/teacher/assignments/<id>/(close|reopen)`,
  `/teacher/sessions/<id>/(close|reopen)`
- Owner: `/owner/overview`, `/owner/teachers`, `/owner/teachers/<id>/(reset|active|delete)`,
  `/owner/master`, `/owner/emergency-stop|resume`, `/owner/groups`, `/owner/students`,
  `/owner/levels`, `/owner/recover`, `/owner/me`
- Reports: `/reports/filters`, `/reports/summary`, `/reports/result/<id>`,
  `/reports/export.csv`, `/reviews/<id>`, `/results/<id>/release`

## Hosting, deploy and restore

- Cloudflare Pages project, D1 database bound as `DB`, static assets as `ASSETS`.
- Deploy: copy `worker/_worker.js` to `site/_worker.js`, then
  `wrangler pages deploy site --project-name <project> --branch main`.
- New database: `wrangler d1 execute <db> --remote --file migrations/<n>.sql` for
  001…013 in order.
- Restore a backup:
  1. `wrangler d1 execute <db> --remote --file <backup>.sql` (a D1 export dump).
  2. `python3 migrations/restore_sync.py <db>` — adds any column the dump is missing.
     Additive only, safe to run twice.
  3. Check: `SELECT count(*) FROM e2_students/teachers/exams/results` matches the dump.

  Verified on a real backup (`einstein-d1-20261210-040025.sql` from Drive, 290 KB):
  restored into an empty SQLite file, `restore_sync.py` added 12 columns, then owner
  login (correct password accepted, wrong one rejected), the student's open exam, the
  full exam payload (7 sections / 55 items), an attempt graded from the keys (35/75), the
  teacher result list and the CSV rows all worked on the restored copy.

## Secrets

Nothing sensitive is in this package. The runtime needs:

- `PW_SEAL_KEY` — Cloudflare secret used to encrypt the readable copy of account
  passwords (`pass_show`). Rotating it makes existing stored passwords unreadable.
- The Cloudflare API token used for deploys lives outside the code (CI/vault).

## Known gaps

- Written answers (`type = 'text'`) need a teacher; they are never auto-scored.
- No exam delete: exams are created, versioned and published; retiring one means closing
  it for every group (product decision).
- The audio play counter is informational (no limit on replays) — product decision.
- The student token lives in `localStorage`; if it is cleared the student logs in again
  and the attempt resumes from the server-side autosave.
- Login throttling is per username, not per IP.
- `/media/<key>` is public by unguessable key (required for audio streaming).
