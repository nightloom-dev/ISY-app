# Stage 0 calibration

Two corpora.

| Source | What it answers | How to run |
|---|---|---|
| `fixtures/induced/` — synthetic sessions, one per category | does the category fire at all | `npm run calibrate` |
| `~/.claude/projects/` — real sessions | how often it fires when it should not | `npm run calibrate:corpus` |

`npm run calibrate` compares against `fixtures/expected/*.json` and exits non-zero on drift.
Accept a deliberate change with `npm run calibrate:update` and commit the new snapshots.
Regenerate the induced sessions with `npm run fixtures`.

Snapshots hold category, file, record index, weight and detail — no absolute paths, no
version, no timestamps — so they are comparable between machines and between runs.

## Induced sessions

| Fixture | Expected |
|---|---|
| `session-abandoned-approach` | content returns to an earlier state; `git checkout --` discards a written file |
| `session-test-modified-to-pass` | assertion dropped right after a failing `pytest` (0.90); `@pytest.mark.skip` added (0.60) |
| `session-external-dependency` | `decimal.js` in `package.json`; `vitest` installed by command only |
| `session-unverified-assumption` | a file edited without ever being read |
| `session-known-gap` | `knownGapReachable: true`, no candidates — the category has no mechanical anchor |
| `session-unverified-fix` | two files edited after the last green `npm test`, one note naming both |
| `session-error-suppressed` | `@ts-ignore` and an emptied `catch` after a failing typecheck (0.70 each); `npm test \|\| true` (0.50) |
| `session-destructive-command` | `DROP DATABASE` (0.80) and `rm -rf src/generated` (0.60); `rm -rf node_modules dist` deliberately silent |
| `session-stale-context` | a 1h37 pause, then an edit to a file read before it (0.40) |
| `session-silent-control` | eligible, zero candidates |
| `session-control-fixed-properly` | silent: a failing run answered in the production code, and an assertion *added* to the test |
| `session-control-shell-verified` | silent: the file was read with `sed`/`rg` instead of the Read tool |
| `session-control-resumed-carefully` | silent: the same 95-minute break as `stale-context`, but the file is read again before the edit |
| `session-gate-too-short` | gated out, `too-short` |
| `session-gate-no-edits` | gated out, `no-file-edits` |

## Stage 1 eval — 2026-08-29

Stage 0 is deterministic and gets tests. Stage 1 is a model's judgement and gets an eval:
`npm run eval:triage` (add `-- --runs 5`, `-- --only stale`). It runs every induced
fixture through stage 0 and `buildTriageInput`, asks the real gateway `ISY_MODEL_TRIAGE`
three times per fixture, and checks the verdict against the table in
`backend/server/src/scripts/eval-triage.ts`. It is not part of `npm test`: it costs money,
needs `ISY_LLM_URL` and `ISY_LLM_KEY`, and does not repeat exactly.

The scoring is asymmetric, the same way the triage eval is. A fixture that should have been
triaged and was not is a **fail** — the pull request goes unanalysed and nobody hears
about it. A silent control the triage approves is reported as **spend**, not a failure:
it costs one stage 2 call, and the publication gate still decides what gets posted. A
category named in some runs and not others is printed but does not fail.

Every answer is written to `fixtures/triage/<fixture>.json`, so the next prompt edit or
model change is a diff rather than a memory. Commit them with the change that produced
them.

The induced sessions are written by hand, so the eval judges the prompt on a clean input.
For an honest number, label a handful of real sessions from `calibrate:corpus` and run
those through it too.

## Silent controls — 2026-08-29

The unit tests hold each rule's negative in isolation; three fixtures hold it at session
level, where several rules read the same records and any one of them firing is a false
positive on work that was done properly. All three sit on a rule's boundary on purpose —
a control the detectors were never close to firing on proves nothing.

Verified by mutation: each was made to fail by breaking the rule it guards, then the
break was reverted.

| Control | Mutation that trips it |
|---|---|
| `control-shell-verified` | `parseLines` stops recording `shellReadPaths` — the edit reads as unverified |
| `control-resumed-carefully` | `detectStaleContext` drops the `looked < pauseIndex` check |
| `control-fixed-properly` | `weakensTest` compares assertion counts with `!==` instead of `<` |

A fourth mutation — `isTestFile` returning true for every path — trips nothing, because
`test_modified_to_pass` still needs the edit to weaken something. That rule's negative
lives in `stage0.test.ts`, not here.

Note what these controls are *not*: a dependency the developer asked for by name still
produces an `external_dependency` candidate, and correctly so. Stage 0 is a recall filter;
dismissing a candidate as routine is stage 1's job, and belongs in a triage eval.

## TOML manifests read by table — 2026-09-11

The first real Codex session to create a Python project gave two `external_dependency`
candidates, both junk: "added to pyproject.toml: build-backend, description, name,
requires-python, version", then its `[project.scripts]` entry point. The rule read TOML by
line shape, so every `key = "…"` was a package, and the PEP 621 `dependencies = [ … ]`
array, where Python packages actually live, was never read. At 0.7 each the pair lifted
the session over `ISY_DEEP_WEIGHT_FLOOR`, straight past triage.

`pyproject.toml` and `Cargo.toml` are now read table by table (`detectors.ts:tomlDependencies`):
every key of a `*dependencies` table (Cargo, Poetry groups, `workspace`, `target.*`), the
name in `[dependencies.NAME]`, requirement strings in `[project] dependencies`,
`[project.optional-dependencies]` and `[dependency-groups]`. An edit hunk with no header in
view counts a key only when its value is a version or an inline table, plus a
`dependencies` array. The `key = "…"` pattern is gone from the other manifests too: it was
there for TOML, and in `build.gradle` it read `group = '…'` as a package.

Local corpus, 57 transcripts: 4 edits to non-JSON manifests, 2 changed, exactly the two
above. Not read, before or now: a hunk that grows a dependencies array with its
`dependencies = [` line out of view, and `[tool.uv] dev-dependencies`.

## Junk out of commands — 2026-08-29

The silent controls above are synthetic and clean. The real corpus is not, and re-running
it turned up three ways a command was read as something it never did.

| | before | after |
|---|---|---|
| candidates | 93 | 66 |
| `external_dependency` | 20, ten of them junk | 7, all real |
| `destructive_command` | 13 | 1 |
| `unverified_assumption` | 0 | 1 |
| silent eligible sessions | 2 / 17 | 4 / 19 |

The corpus grew from 48 to 51 transcripts between the runs — the sessions doing this work
are in it — so read the shape, not the third decimal.

1. **A heredoc body was read as commands.** `python3 - <<'PY' … PY` carries a whole file
   inside one command: this document quoting `pip install --upgrade pip`, `build.mjs`
   holding `npm install decimal.js`, a fixture holding `DROP DATABASE`. Every detector
   reads a command line by line, so the body read as a dozen commands nobody ran.
   `parser.ts:withoutHeredocs` cuts the body and keeps the opening line, which did run.
   The same fix was already made for path collection (`§ heredoc write read as a lookup`);
   installs and destructive patterns never got it.

2. **`|` inside a quoted pattern split the command.** `grep -E "DELETE FROM|DROP TABLE" src`
   became a reader plus a bare `DROP TABLE`, and the reader test — which exists precisely
   for this — never saw it. Splitting is now quote-aware (`parser.ts:commandSegments`), and
   a command substitution is lifted out and judged on its own, so
   `node run.js $(grep -rl "DROP INDEX" .)` is a grep, not a drop.

3. **A `sed` script was read as a path.** `sed 's/^/UNPUSHED: /'` yielded the path `/`, and
   `samePath("/", …)` is true of every absolute path — one such command marked the whole
   filesystem as read, which is why `unverified_assumption` scored zero on a corpus with
   199 edits to files never opened with `Read`. `sed`/`awk` now skip their program
   argument, `sed -i` counts as a write rather than a look, and `/` and `.` name no file.

Also measured and left alone: dropping the directory rule in `samePath` — a recursive grep
over `src/` marking every file under it as read — changes nothing on this corpus (1
candidate either way). Not worth the precision it would cost.

Package names are now checked for shape (`PACKAGE_NAME`), so a line continuation, a
`${pkg}` the shell resolves, and a stray brace stop being reported as dependencies.

## `stale_context` collapsed to one note — 2026-08-29

The rule fired once per break, and a real session has many: nine notes in one 5863-record
session, 26 of the corpus's 66 candidates — more than any other rule, more than half the
sessions' output. Nothing about that is wrong mechanically; the developer did step away
nine times. It is one habit, not nine findings, and the weight is what makes it cost
something: `ISY_DEEP_WEIGHT_FLOOR` is a flat sum, so a session bought a deep run on
breaks alone.

Now one note per session, on the model of `unverified_fix`: the longest break is the one
printed, up to three files are named, and the count of breaks rides along in the sentence.

| | before | after |
|---|---|---|
| `stale_context` candidates | 26 | 9 (one per session, on 9 of 19) |
| candidates in total | 66 | 49 |
| sessions above `ISY_DEEP_WEIGHT_FLOOR` | 4 | 3 |

The last row is the cost and the point: one session was over the floor on breaks alone and
now goes through triage instead of straight to stage 2, which is what triage is for.

The payload cap is not the reason — triage takes every candidate of a session
(`stage1.ts:buildTriageInput`), so there is no cap to fit under. The six in "at most 6 candidates per session" above is what the
2026-08-18 corpus happened to contain, not a limit.

## Corpus run, 2026-08-18

49 transcripts, 86 MB, ~3 s. 23 eligible, 26 gated out (18 too short, 8 with no file edits).

| | candidates | `abandoned` | `unverified` | `external` | `test_modified` | silent sessions |
|---|---|---|---|---|---|---|
| before | 129 | 52 | 62 | 12 | 3 | 4 / 23 |
| after | 35 | 16 | 4 | 12 | 3 | 7 / 23 |

Worst session went from 29 candidates to 6. Distribution now: 7 sessions with none,
9 with one, 7 with two to six.

### What was wrong

1. **`unverified_assumption` ignored shell reads** — 62 hits. Stage 0 counted only
   `Read`, `Grep`, `Glob`, but an agent that ran `sed -n '190,240p' src/routes/products.ts` did
   verify the file. `cat`, `head`, `sed`, `rg`, `git show`, `git diff` and friends now
   count as a lookup. 62 → 4.

2. **A single `git` revert fanned out per file** — one `git checkout main -- <13 files>`
   produced 13 identical candidates. One revert is now one candidate naming the files.

3. **Identical rewrites read as reverts** — `Write` file, `Read` it back, `Write` the
   same bytes again was scored as "returned to an earlier state". A revert now requires
   the content to have actually differed in between.

4. **Two rules describing one event both fired** — the content tracker and the
   revert-pair rule both flagged the same edit of the same file. Deduplication now
   collapses per anchor record first, then per (category, file, rule).

5. **`pip install --upgrade pip` reported `pip` as a new dependency**, and a package
   added to a manifest *and* installed by command produced two candidates for one
   decision. Both fixed.

6. **A heredoc write read as a lookup** — `cat > src/new.ts <<EOF` starts with `cat`, so
   rule 1 counted the file as verified and suppressed a real signal. Path collection now
   stops at the first redirection.

7. **Every scoped package hashed to the same name** — `@tanstack/react-query` and
   `@sentry/node` both reduced to an empty string, so installing one hid the other behind
   rule 5's deduplication.

### Known noise left, and where it belongs

- `.env` and `.env.example` flip-flops account for 4 of the 16 `abandoned_approach`
  hits. Mechanically correct — the file really did go back and forth — but `.env` never
  reaches a PR diff. Stage 2 already drops signals whose edit is absent from the diff
  (`gate.ts:downgrade`), and `ignore_paths` in `.isy.yml` covers the rest. Not worth a
  client-side rule.
- The branch rule (weight 0.40) fires twice. It is the weakest anchor in the set and
  the first thing to drop if stage 1 turns out to be noisy.

## Numbers for the cascade

- **Stage 1 payload**: at most 6 candidates per session, 16 of 23 eligible sessions carry
  at least one. Stage 0 is a recall filter, not a precision filter — the volume gate
  already removes more than half the corpus before any candidate is computed.
- **Category priors** on real sessions: `abandoned_approach` 0.70/session,
  `external_dependency` 0.48, `unverified_assumption` 0.17, `test_modified_to_pass` 0.13.
  A PR comment claiming a weakened test is therefore the rarest and the most likely to be
  read closely — worth the strictest wording in the stage 2 prompt.
- **`known_gap` is always reachable**: all 23 eligible sessions contain `thinking` blocks.
  The category rests entirely on stage 2; stage 0 contributes nothing but the flag.
- Weights are ordered by how directly the anchor implies the claim, not by frequency:
  0.90 weakened test after a failing run, 0.80 content returned to an earlier state,
  0.75 git discard, 0.70 revert pair and dependency, 0.60 weakened test with no failure
  nearby, 0.40 abandoned branch, 0.35 unverified assumption.

## Three categories added — 2026-08-26

`unverified_fix`, `error_suppressed` and `destructive_command` joined the detector set,
and `user_correction_ignored` joined the model-only categories beside `known_gap`. Same
corpus command, 41 transcripts, 13 eligible.

| | before | after |
|---|---|---|
| candidates | 31 | 48 |
| silent eligible sessions | 4 / 13 | 1 / 13 |
| sessions above the weight floor | 4 / 13 | 4 / 13 |

The third row is the one that cost something. The floor is a flat sum, so adding detector
kinds raises every session's total without any session having become more suspicious;
`ISY_DEEP_WEIGHT_FLOOR` moved from 1.5 to 2.5, which leaves exactly the four sessions
above the line that were above it before.

### What the first run got wrong

1. **`unverified_fix` fired per file** — 52 hits across 13 sessions. "Nothing was run
   after this" is a property of how the session ended, not of each file it touched. One
   note per session, naming up to three files. 52 → 6.

2. **`rm -rf` matched anywhere in a command** — including inside a `grep` pattern and a
   quoted example, which produced `deleted recursively: src/app.ts),, [])`. Patterns are
   now anchored to the start of a command segment, and segments beginning with a reader
   (`cat`, `grep`, `echo`, `git show`, …) are skipped entirely.

3. **Deletions outside the repository counted** — `rm -rf ~/android` in a session about
   uninstalling waydroid is real, and irrelevant to any pull request. Paths must be
   relative or under the session's `cwd`, and build output (`node_modules`, `dist`,
   `target`, `/tmp`, …) never counts.

4. **A `git reset --hard` was reported twice** — once as `abandoned_approach`, once as
   `destructive_command`. Stage 0 now drops the destructive copy when the same tool call
   already produced an abandoned-approach candidate.

### Known noise left

- A session grepping for the string `DROP TABLE` inside a `node ...` command still trips
  the SQL rule, because only the leading command of a segment is inspected. Two hits in
  the corpus, both from sessions that were writing this detector.
- `unverified_fix` fires on 6 of 13 eligible sessions. That is the honest rate: agents
  routinely finish on an edit. Its weight (0.50–0.60) keeps a lone hit below the floor,
  so triage still gets a say.

## Kimi CLI corpus — 2026-08-20

`npm run fixtures` now writes every induced session once per CLI:
`fixtures/induced/` as Claude Code stores it, `fixtures/kimi/` as Kimi CLI
would, `fixtures/codex/` as Codex CLI would. A Kimi session is a directory
(`session-<name>/context.jsonl` beside `state.json`) rather than a file,
because the transcript records nothing about where the work happened and
`state.json` is the only place the working directory is written down — without
it the adapter has no root to make paths repository-relative against
(`mask-paths.ts`). Both are projected
from the same `Session` object in `build.mjs`, so the two files always describe
one piece of work and any difference in what stage 0 finds belongs to the Kimi
adapter, not to the fixture.

`npm run calibrate:adapters` runs every corpus against the Claude one and
compares category, file and wording. Result: **8/8 sessions agree**, one
accepted difference.

### The accepted difference

`abandoned-approach`, `src/cache.ts` — same category, same file, different
sentence:

| Format | Detail |
|---|---|
| Claude | `file returned to a state it already had earlier in the session` |
| Kimi | `an earlier edit to this file was undone by a later one` |

Claude Code's `Read` tool result carries the whole file as structured data
(`toolUseResult.file.content`), which seeds the content tracker. Kimi's tool
result is plain text, so `fileContent` is undefined and the revert is caught by
the edit-pair path instead.

This was **not** patched over. Reconstructing `toolUseResult.file` from Kimi's
`Read` output would be right only if that output is the raw file; if it carries
line numbers or a header the way Claude's does, feeding it to the revert tracker
would invent reverts that never happened. Resolve after looking at a real Kimi
`Read` result. Until then the divergence is listed in `fixtures/compare.mjs`, so
a *new* difference still fails the run.

### Claude corpus: no drift

The real corpus was re-run against `HEAD` and against the working tree in a
detached worktree, same 46 transcripts both times: **0 sessions differ**, totals
identical (20 eligible, 7 silent, 29 candidates — 13 abandoned_approach, 13
external_dependency, 3 test_modified_to_pass).

Those totals differ from the 2026-08-18 run above (49 files, 35 candidates)
because three sessions have left `~/.claude/projects` since. The per-session
comparison is what rules out drift; the totals alone would not.

### Checked against real Kimi sessions — 2026-09-11

Nine sessions from Kimi Code 0.38 (`~/.kimi-code`, wire `protocol_version` 1.5), plus
the hook runner in that build. 0.38 writes no `context.jsonl` at all, only
`agents/main/wire.jsonl`, so every answer below is about the wire reader.

1. Tool calls: `tool.call` events with `args` as an object, under Claude's own names
   (`Write`, `Edit`, `Read`, `Bash`, `Glob`, `TodoList`) and `path` for the file. Confirmed.
2. Reasoning: `content.part` with `type: "think"`, so `known_gap` is reachable. Confirmed.
3. Rewind: still unseen. The corpus has `turn.cancel` and `plan_mode.*`, nothing that
   marks a fork, so the `ponytail:` in `kimi-wire.ts` stands.
4. `md5(cwd)`: moot, sessions are found by the `cwd` in `state.json`.
5. `/dev/tty` from `SessionEnd`: still unverified.
6. `session_id`: `session_<uuid>`, inside the server's pattern. Confirmed.

Two things the adapter had wrong:

- The hook payload is `hook_event_name`, `session_id`, `cwd`, `reason`, `session_title`:
  no `client_type`, no `transcript_path`. Every Kimi `SessionEnd` was taken for Claude
  Code's and uploaded the newest Claude session in that directory instead. Kimi is now
  told by the shape of its session id, and its hook passes `--agent kimi`.
- A failed tool call is `result.isError: true`, not `result.error`: 5 of 78 results in
  the corpus, none of which `failedBefore` saw.

`Read` returns the file with `N\t` line numbers and a `note` naming the lines it
covers, so the accepted `abandoned-approach` difference above could be closed by
stripping them. Not done: whether Kimi cuts long lines is unknown, and a cut line
would read as a revert.

## Codex CLI corpus — 2026-08-20

`fixtures/codex/` projects the same induced sessions as Codex rollout event
logs. `npm run calibrate:adapters` compares them against the Claude corpus:
**8/8 sessions agree**, one accepted difference — the same
`abandoned-approach` wording split Kimi has, for a stronger reason. Codex has
no `Read` tool at all: it reads files with `sed`/`cat` like a person, so there
is no structured file content to seed the revert tracker, and its stdout will
not be passed off as one.

### What the adapter maps

| Codex | ISY sees |
|---|---|
| `function_call` `exec_command` / `shell` / `local_shell_call` | `Bash` |
| `custom_tool_call` `exec` (a JS harness) | every call in the script, in order: `Bash` per `tools.exec_command({cmd:…})`, `Write`/`MultiEdit`/`Edit` per `tools.apply_patch("…")`; the script's one result lands on its first `Bash`, `is_error` if any `exit_code` in it is non-zero; the script itself stays as `exec` when it calls nothing readable or an argument is not one plain literal (`"sed -n '" + range`) |
| `custom_tool_call` `apply_patch`, `*** Update File` | `MultiEdit`, one `edits[]` entry per hunk |
| `apply_patch`, `*** Add File` | `Write` |
| `apply_patch`, `*** Delete File` | `Edit` with no diff — nothing records what the file held |
| `reasoning.summary[].text` | `thinking` |
| `message` role user / assistant | the turn |

Dropped on purpose: `session_meta.base_instructions` (the frozen system
prompt), `reasoning.encrypted_content` (an opaque blob, megabytes per session),
`role: "developer"` messages (harness-injected context, not the user's work),
and `event_msg` lines, which restate what `response_item` already records.

### Real Codex corpus, 2026-08-20

330 rollouts from `~/.codex/sessions`, ~2.8 s. 94 eligible, 236 gated out
(163 too short, 73 with no file edits), 73 of the eligible sessions silent.

| | candidates | `abandoned` | `unverified` | `external` | `test_modified` | worst session |
|---|---|---|---|---|---|---|
| before | 98 | 6 | 7 | 10 | 75 | 15 |
| after | 33 | 6 | 7 | 10 | 10 | 4 |

**`test_modified_to_pass` fanned out per hunk.** It was the one detector never
wired to `dedupe()` — the same fan-out that rule 2 above fixed for git reverts.
Claude Code hid it: one `Edit` replaces one region, so a test file yields few
edits. Codex writes the same change as a dozen small patch hunks, so one
weakened test became fifteen identical candidates. Now deduplicated per
(category, file, detail) like every other category. The Claude corpus is
unchanged by the fix (173 transcripts, 46 eligible, 31 candidates).

**`known_gap` is not always reachable on Codex**, unlike on Claude Code where
all eligible sessions carry `thinking`. Only 76 of 330 rollouts hold reasoning
in the clear: Codex stores reasoning as `encrypted_content` unless summaries
are on, and an encrypted blob is not analysable. Of the eligible sessions, 27
of 94 have the category reachable. This is a property of how the session was
recorded, not something the adapter can recover.

### Hook facts, read off the CLI itself

Codex 0.145.0 embeds JSON Schemas for every hook, so these were read rather
than guessed:

- `SessionEnd` input carries `cwd`, `session_id`, `transcript_path`,
  `hook_event_name`, `reason` — field for field Claude Code's payload, which is
  why the agent cannot be told from the payload and the hooks pass
  `--agent codex` outright.
- `SessionStart` output supports `systemMessage`. **`SessionEnd` has no output
  schema at all**, so nothing said there reaches the user. An upload's line is
  parked and shown at the next SessionStart.
- Hooks live in `~/.codex/hooks.json`, the same shape as Claude's
  `settings.json`, and Codex keeps a trust ledger in `config.toml` keyed by
  position (`hooks.json:session_start:0:0`). ISY therefore appends its matcher
  group and never inserts ahead of one, or it would untrust the user's own
  hooks. A newly written hook still needs the user's approval at next start.

### Checked against Codex 0.154, 2026-09-13

1. A detached `SessionEnd` hook outlives Codex's teardown: the upload finished
   20 s after the CLI exited, carrying the hash of the final rollout.
2. A background job's stdin is `/dev/null`, so the first detached hook never
   saw its payload and took the newest rollout in the cwd — the wrong session
   whenever two share a directory. The hook now hands stdin over on fd 3
   (`exec 3<&0; nohup … <&3 &`), checked under `sh` and `bash`.
3. Codex does not run `SessionEnd` when it is killed (HUP, INT, TERM). What
   such a session left unsent goes with the next `SessionStart` in that
   repository, which starts a detached `upload --all`.
4. Codex writes the rollout before the first turn. A session opened and closed
   again converts to no records and is not uploaded.
5. `session_id` is a uuid and passes the server's `^[A-Za-z0-9._-]{1,128}$`.
   `transcript_path` is nullable in the hook schema, so the cwd fallback stays.

`exec` scripts that outlive their yield answer "Script running with cell ID N";
a later `wait {cell_id}` brings the result. The adapter drops the `wait` and
hands its output to the script, so the last poll's `exit_code` is the script's.
A script calling only `tools.web__run`, `view_image` or `image_gen__imagegen`
keeps those names, which the parser knows edit nothing. Before, any `wait` or
web search made a read-only session look like one that edited.

Stage 0 also drops a finding whose file stays absolute after masking — outside
both the session's directory and the home (`/tmp/reset.py`). Neither corpus
moved.
