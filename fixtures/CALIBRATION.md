# Stage 0 calibration

Two corpora, per §13.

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
| `session-silent-control` | eligible, zero candidates |
| `session-gate-too-short` | gated out, `too-short` |
| `session-gate-no-edits` | gated out, `no-file-edits` |

## Corpus run, 2026-08-18

49 transcripts, 86 MB, ~3 s. 23 eligible, 26 gated out (18 too short, 8 with no file edits).

| | candidates | `abandoned` | `unverified` | `external` | `test_modified` | silent sessions |
|---|---|---|---|---|---|---|
| before | 129 | 52 | 62 | 12 | 3 | 4 / 23 |
| after | 35 | 16 | 4 | 12 | 3 | 7 / 23 |

Worst session went from 29 candidates to 6. Distribution now: 7 sessions with none,
9 with one, 7 with two to six.

### What was wrong

1. **`unverified_assumption` ignored shell reads** — 62 hits. §7.2 counts only `Read`,
   `Grep`, `Glob`, but an agent that ran `sed -n '190,240p' src/routes/products.ts` did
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
  (§7.4 rule 4), and `ignore_paths` in `.isy.yml` covers the rest. Not worth a
  client-side rule.
- The branch rule (weight 0.40) fires twice. It is the weakest anchor in the set and
  the first thing to drop if stage 1 turns out to be noisy.

## Numbers for the cascade

- **Stage 1 payload**: at most 6 candidates per session, 16 of 23 eligible sessions carry
  at least one. Stage 0 is a recall filter, not a precision filter — the volume gate
  (§7.2) already removes more than half the corpus before any candidate is computed.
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

## Kimi CLI corpus — 2026-08-20

`npm run fixtures` now writes every induced session twice: `fixtures/induced/`
as Claude Code stores it, `fixtures/kimi/` as Kimi CLI would. Both are projected
from the same `Session` object in `build.mjs`, so the two files always describe
one piece of work and any difference in what stage 0 finds belongs to the Kimi
adapter, not to the fixture.

`npm run calibrate:kimi` runs both corpora and compares category, file and
wording. Result: **8/8 sessions agree**, one accepted difference.

### The accepted difference

`abandoned-approach`, `/repo/src/cache.ts` — same category, same file, different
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

### Still unverified — needs one real Kimi session

The Kimi record schema is undocumented and this adapter was written to the
documented message model plus tolerant fallbacks. A real capture must confirm:

1. Assistant tool-call shape (`tool_calls[].function.arguments` as a JSON string).
2. The key reasoning is stored under — decides whether `known_gap` is reachable.
3. That `wire.jsonl` really retains turns a `_checkpoint` rewind removed.
4. Whether `md5(cwd)` uses the raw hook `cwd` or a canonicalized path.
5. Whether `/dev/tty` from a `SessionEnd` hook prints cleanly or garbles the TUI.
6. Whether Kimi's `session_id` satisfies the server's `^[A-Za-z0-9._-]{1,128}$`.
