<h1 align="center">ISY</h1>
<p align="center"><b>I See Ya</b></p>
<p align="center">
  Reviews <i>how</i> an AI agent worked, not only the diff it left behind.<br>
  One sticky comment on the pull request: notes when there is something to say, a short summary when there is not.
</p>

<p align="center">
  <a href="#how-it-works">How it works</a> ·
  <a href="#quick-start">Quick start</a> ·
  <a href="#supported-clis">CLIs</a> ·
  <a href="#configuration">Configuration</a> ·
  <a href="#cli-reference">CLI</a> ·
  <a href="#development">Development</a> ·
  <a href="#deployment">Deployment</a>
</p>

> **The hosted service is closed.** It shut down in December 2026, and iseeyaai.com now leads here.
> The code runs on your own server, see [Deployment](#deployment).

---

A hook captures the transcript of an agent session, the server matches it against a pull
request, and a cascade of three stages decides whether anything is worth saying. A clean
pull request gets a short summary, so it reads differently from one ISY never looked at;
only a pull request no session matched gets no comment.

Repository map for AI assistants: [`AGENTS.md`](AGENTS.md).

## How it works

```
  hook (SessionEnd / commit / push / sweep)      GitHub webhook (pull_request)
  isy upload -> POST /api/v1/sessions            opened, synchronize, reopened
       |                                                |
       +----------------> analysis queued <-------------+
                                 |
                                 v
                  sessions matched by SHA, branch as fallback
                                 |
                                 v
                  stage 0 . detectors, no model
                  stage 1 . triage, cheap model
                  stage 2 . deep read, strong model
                                 |
                                 v
                  publication gate -> sticky comment | silence
```

Both ends queue the same job, so the order they arrive in does not matter. A pull request
opened before its session was uploaded matches nothing and stays quiet, and the upload that
lands a minute later queues the run that the webhook had no material for.

| Stage | Lives in | Model | Produces |
|---|---|---|---|
| 0. Detectors | client, `isy/stage0` | none | candidates with weights |
| 1. Triage | server, `stage1.ts` | `ISY_MODEL_TRIAGE` | worth a deep read, likely categories |
| 2. Deep read | server, `stage2.ts` | `ISY_MODEL_DEEP` | signals with file, line, evidence |
| Gate | server, `gate.ts` | none | publish or stay silent |

Stage 2 also gets a small block of code from outside the diff: the call sites of the
declarations this pull request changed, in files the agent never opened. The transcript is
what makes that selection possible, because it records what the agent already read, so the
block stays at a few thousand characters instead of pulling in every related file.

Three shortcuts keep a re-run cheap. Stage 1 is skipped when the stage 0 weights already clear
`ISY_DEEP_WEIGHT_FLOOR`. A session that touched no files never enters the analysis at all. And a
pull request whose head commit and stage 0 digest have not moved settles as `reused`, without a
single model call. A push with new code always runs again, because stage 2 reads the diff.

Ten categories: `abandoned_approach`, `unverified_assumption`, `known_gap`,
`test_modified_to_pass`, `external_dependency`, `unverified_fix`, `error_suppressed`,
`destructive_command`, `user_correction_ignored`, `stale_context`.

Publication is decided by code, never by the model. The model returns signals, the gate cuts
them by severity and confidence. An empty list is a normal answer.

## Quick start

The CLI is published as [`@nightloom/isy`](https://www.npmjs.com/package/@nightloom/isy),
MIT, and is the only public part of this repository:

```bash
cd /path/to/your/project
npx @nightloom/isy init   # open the keys page in a browser, install hooks into every CLI found
npx @nightloom/isy check  # token, hooks, queue, all in one place
```

`npm install -g @nightloom/isy` puts `isy` on PATH and saves the npx round trip, but nothing
requires it: the hooks are written as `npx @nightloom/isy …` so a machine that never installed
anything globally keeps working, and every `isy …` in this file then runs as
`npx @nightloom/isy …`. The CLI is developed in its own repository,
[nightloom-dev/ISY-cli](https://github.com/nightloom-dev/ISY-cli); this one consumes it from npm.

`isy init` opens `/settings/api_keys` and holds the line, printing a code the page shows
back. Create a key there — sign-in comes with it, the page is behind the session — and it
goes straight to the waiting terminal: nothing to copy, no second command. A browser signed
in on another machine works too, since the prompt to paste a key stays open the whole time.

Then install the [GitHub App](https://github.com/apps/iseeyaai) on the repository. It is what
tells the server a pull request exists: without it a session is uploaded and matched to
nothing, and no comment ever appears.

From then on work as usual. Every finished session is uploaded on its own, and when a pull
request opens, the analysis arrives as a comment.

```bash
npx @nightloom/isy notes                # the same findings in the terminal, one prompt per finding
npx @nightloom/isy notes | claude -p -  # hand them straight back to an agent
```

## Supported CLIs

`isy init` installs hooks into every CLI present on the machine and into none of the missing ones.

| CLI | Transcripts | Hooks |
|---|---|---|
| Claude Code | `~/.claude/projects/<slug>/*.jsonl` | `~/.claude/settings.json` |
| Kimi CLI | `~/.kimi/sessions/<workspace>/<session>/wire.jsonl` (`context.jsonl` where there is none), a background subagent's own log under `subagents/` beside it | `~/.kimi/config.toml` |
| Kimi Code | `~/.kimi-code/sessions/<workspace>/<session>/agents/main/wire.jsonl`, each subagent's log under `agents/` beside it | `~/.kimi-code/config.toml` |
| Codex CLI | `~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl` | `~/.codex/hooks.json` |

The transcript formats differ, everything after parsing is shared: adapters in
[`src/agents/`](https://github.com/nightloom-dev/ISY-cli/tree/main/src/agents) reduce a record to one shape, and
detectors, redaction and upload know nothing about the specific CLI. What each adapter loses,
and why, is in [`fixtures/CALIBRATION.md`](fixtures/CALIBRATION.md).

Kimi CLI and Kimi Code share one adapter and one `--agent kimi`: the hooks go into every Kimi
home present, and Kimi Code gets a third, on UserPromptSubmit, that prints what an upload had
nowhere to print. Kimi Code's first launch imports Kimi CLI's sessions, and `/fork` copies one;
a copy is uploaded only once someone goes on with it, and only from where the copy ends.

Two notes on Codex. Its hook payload matches the Claude Code payload field for field, so the
Codex hooks pass `--agent codex` explicitly. Codex also asks you to approve a new hook on the
next run, and does not execute it before you do.

Alongside the session hooks, `isy init` installs two git hooks that respect `core.hooksPath`:
`post-commit` (`npx @nightloom/isy commit --hook`), the first moment a transcript and the SHA
to both exist, and `pre-push`, the moment the analysis is actually waiting for — a pull request
opens seconds later and sessions are matched by SHA. The push hook is backgrounded, so git
never waits on the network. `isy init` is once per machine: every repository a session later
happens in gets the same hooks from the SessionEnd hook. The exception is a hooks directory
outside `.git` (husky, a committed `githooks/`): writing there would hand the hook to every
teammate, so the session alert asks you to run `isy init` in that repository instead.

## Desktop builds, and sessions that never end

A CLI says when a session is over. A desktop app does not: there is no `/exit`, the window is
just closed, and no SessionEnd hook fires. ISY does not depend on that moment. A session is
stored under one row keyed by its id, a later upload of the same session replaces the earlier
one, and an unchanged stage 0 digest settles a re-run without a single model call — so
uploading a session that is still growing is normal rather than a special case.

What replaces the missing hook is `isy sweep`: every session on the machine, across every CLI,
whatever directory it ran in. It never reads a transcript it does not have to — size and mtime
tell it which ones grew — and the directory each one ran in is read out of the transcript
itself, because the folder name cannot be turned back into a path. It runs detached at every
SessionStart — one at a time, behind a lock — and a line it has to report is parked and shown
at the next one. It looks back a fortnight and no further: a transcript older than that belongs
to commits that were pushed long ago, and without the limit the first sweep on a machine would
upload every session the CLI ever wrote.

```bash
npx @nightloom/isy sweep          # upload everything that changed, from anywhere
npx @nightloom/isy health --scan  # where this machine keeps sessions, and what isy can read
```

A backlog larger than the server's hourly allowance is drained over several runs rather than
given up on: `429` means "later", so the sessions behind it keep their place and their retries.

`isy health --scan` is the one to run on a desktop build that ISY seems to be ignoring: it
prints the roots it knows, the directories the sessions ran in, and the application-data
directories it probed, with home folded to `~`. If transcripts are sitting in a root no
adapter reads, that output says where they are and what shape they are in.

## Repository layout

```
backend/
  server/    npm package `isy-server`: Fastify API, Prisma, Postgres, queue, cascade
frontend/    Next.js 16 dashboard (App Router, Tailwind v4, shadcn/ui)
fixtures/    induced sessions and snapshots that keep stage 0 calibrated
             (the CLI they calibrate is `@nightloom/isy`, a dependency)
```

A directory name is not a package name: the server is `-w isy-server`. The CLI is no longer
here at all — it lives in [nightloom-dev/ISY-cli](https://github.com/nightloom-dev/ISY-cli),
MIT and public, and ships as [`@nightloom/isy`](https://www.npmjs.com/package/@nightloom/isy).
The server still imports `isy/parser`, `isy/stage0`, `isy/types` and `isy/mask-paths` under the
short name, because the
dependency is an alias (`"isy": "npm:@nightloom/isy@^1.0.0"`): the published package exports
exactly the stage 0 the server runs, so it is shared rather than copied, and not one import
statement changed when it moved.

A detector change is therefore made there, published to the `next` tag, and calibrated here
against the fixtures before `latest` moves to it.

## Configuration

### Repository: `.isy.yml`

Read from the root of the pull request branch. Every field is optional, a missing file means
defaults, and broken YAML means a log line plus defaults (the pull request is never blocked).

```yaml
disabled: false            # turn ISY off for the whole repository

categories:                # what may be published; an empty list means stay quiet about everything
  - test_modified_to_pass
  - unverified_fix
  - destructive_command

thresholds:
  publish_confidence: 0.7  # below this, no comment appears
  display_confidence: 0.5  # below this, the signal is in the report but not in the comment
  max_signals: 8

ignore_paths:              # a signal is dropped when all of its files match
  - "vendor/**"
  - "**/*.generated.*"
```

Categories and paths are cut before the paid stages: a disabled category does not pay for
triage and does not raise the weight toward a deep read.

### Account: `isy settings`

An account layer sits on top of `.isy.yml` and can only narrow. A category the repository
turned off cannot be brought back, a threshold can be raised but not lowered.

```bash
npx @nightloom/isy settings                                        # what is set right now
npx @nightloom/isy settings set categories test_modified_to_pass,unverified_fix
npx @nightloom/isy settings set publish_confidence 0.85
npx @nightloom/isy settings set ignore_paths "vendor/**,docs/**"
npx @nightloom/isy settings set categories none                    # stay quiet about every category
npx @nightloom/isy settings unset categories                       # back to defaults
```

Same keys as `.isy.yml`: `disabled`, `categories`, `publish_confidence`, `display_confidence`,
`max_signals`, `ignore_paths`. They live on the server (`User.settings`) and affect the pull
request comment, `isy notes` and the report page alike.

When a pull request carries sessions from several people, the layers combine toward talking:
a category is hidden only if everyone hid it, a threshold applies only if everyone raised it.
Otherwise one person's silence would mute a finding for someone who never asked for it.

## CLI reference

| Command | What it does |
|---|---|
| `isy init` | Key from the browser's keys page, hooks into every CLI found, git `post-commit` and `pre-push` hooks |
| `isy status` | Token, account, pending queue |
| `isy check` | Status plus hook health and unresolved errors, `--ping` also calls the API |
| `isy health` | What is broken, as evidence rather than a diagnosis, `--fix` writes a work order for a coding agent, `--scan` reports where sessions live |
| `isy upload` | Send the newest session now, `--all` sends every changed session in this directory |
| `isy sweep` | Send every changed session on the machine, whatever directory it ran in |
| `isy commit` | What the `post-commit` hook runs, prints only findings this commit adds |
| `isy notes` | Findings for the current branch as ready prompts, `--pr <n>` when the branch is gone |
| `isy settings` | Read and write the account layer |
| `isy analyze` | Run stage 0 over transcripts or a directory, `--expect` compares against snapshots |
| `isy logout` | Drop the local token and remove the hooks: every present CLI, plus the git hooks of this repository |

Global flags: `--json` for machine output, `--silent` for hook context.

## Development

```bash
npm install
docker compose up -d                    # Postgres 16 on localhost:5433
cp backend/server/.env.example backend/server/.env
npm run db:generate -w isy-server       # Prisma Client into src/generated, not kept in git
```

Migrations are already in the repository, there is no need to create them again. After a schema
change: `npm run db:migrate -w isy-server -- --name <name>`.

```bash
npm run dev -w isy-server               # API on http://localhost:3000
npm run dev -w frontend                 # Web on http://localhost:3001, proxies /api and /auth
npm run build                           # tsc across all workspaces
npm run test                            # node:test, no framework
npm run typecheck
```

Stage 0 calibration:

```bash
npm run fixtures            # rebuild the induced sessions in every format
npm run calibrate           # compare against fixtures/expected
npm run calibrate:update    # accept a deliberate drift, commit it with the code
npm run calibrate:adapters  # every CLI's transcript format against Claude on identical work
```

`npm run calibrate:corpus`, the detectors over the real sessions in `~/.claude/projects`, is a
script of the CLI repository, not of this one.

Stage 1 evaluation, deliberately outside `npm test` because it calls the real gateway and costs
money. Run it after a prompt edit or before moving `ISY_MODEL_TRIAGE`:

```bash
npm run eval:triage                     # every fixture, 3 runs each
npm run eval:triage -- --only stale --runs 1
```

A missed session fails the eval, a needless deep read is only reported: the gate still holds the
comment back, but nobody ever learns about an analysis that never happened. Answers land in
`fixtures/triage/` so the next prompt change is a diff rather than a memory.

Health check: `curl localhost:3000/healthz` returns `{"ok":true}`.

The dashboard requires a login. Open http://localhost:3001 — that is the landing page — and follow
it to `/dashboard`, or ask for any other screen behind the rail: an unauthenticated one sends you to
`/signin?returnTo=<the path you asked for>`, and the button there goes to `/auth/github?web=1` and
on to GitHub. The server validates `returnTo` before it binds it to the OAuth `state` and reads it
back from that binding, so the callback can only land on a path this server approved — anything
else silently becomes `/dashboard`. The browser flow also carries the `state` in a
short-lived `isy_oauth_state` cookie that the callback requires to match, so someone else's
authorization code cannot be planted on your browser. On the way back the `isy_token` cookie is set
on the frontend origin (through the proxy in `next.config.ts`) and server components call the API
with it. A sign-in
that fails comes back as `/signin?error=state_expired|github_denied|exchange_failed|profile_failed`,
with GitHub's own answer left in the server log. `POST /auth/logout` ends the session; the button
for it is on `/account`.

## Deployment

Production is a VPS: `.github/workflows/deploy.yml` builds `ghcr.io/nightloom-dev/isy-{backend,frontend}`
and calls `/opt/isy/deploy.sh` over SSH, which brings `docker-compose.prod.yml` up with
`--env-file /opt/isy/.env` — Postgres, backend, frontend, Umami and Caddy in front of them.

Umami counts the public pages and is ours, not a vendor's: it keeps its data in the same
Postgres as everything else, in a database named `umami`, which is why there is no ClickHouse
here. Four things about it are manual, once, and the service will not start until the first two
are done.

**1. Two secrets in `/opt/isy/.env`.** `UMAMI_APP_SECRET` signs its dashboard sessions and
`UMAMI_DB_PASSWORD` is the password of the role created in step 2. Compose refuses to start the
service if either is missing rather than substituting an empty string.

```bash
openssl rand -hex 32   # once for each
```

**2. A role and a database.** `POSTGRES_DB` creates one database and the volume is no longer
empty, so `docker-entrypoint-initdb.d` will not run on it. The role is Umami's own and owns only
its own database — sharing `POSTGRES_USER` would hand the analytics container a superuser on the
ISY database, where the API token hashes live. Its own schema the container migrates at start.

Open a psql inside the container — the `sh -c` is load-bearing, because `POSTGRES_USER` lives in
`/opt/isy/.env`, which your own shell has not sourced, and would otherwise expand to nothing:

```bash
docker compose -p isy exec postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"'
```

and run three statements in it:

```sql
CREATE ROLE umami LOGIN PASSWORD 'the UMAMI_DB_PASSWORD from step 1';
CREATE DATABASE umami OWNER umami;
REVOKE CONNECT ON DATABASE isy FROM umami;   -- i.e. POSTGRES_DB, the ISY database
```

**3. The dashboard, over SSH.** It is bound to the loopback on the host, so there is no login form
on the public domain.

```bash
ssh -L 8081:127.0.0.1:8081 <deploy-host>   # then http://127.0.0.1:8081
```

**4. Change the default login.** The image ships `admin` / `umami`. The loopback binding keeps that
off the internet but not off the compose network, where `frontend`, `backend` and `caddy` can all
reach `http://umami:3000/api/auth/login`. Change it in the dashboard on first sign-in, then confirm
the old password fails.

Finally, create the site in that dashboard and put the website uuid it mints into the
`UMAMI_WEBSITE_ID` repository variable. It takes a frontend rebuild to appear: the tag is
prerendered into the public pages, and `frontend/Dockerfile` declares the same build arg twice
because `/signin` renders per request and reads it from the container environment instead. Unset
means no tag at all, which is what a preview and a local image get.

The browser reaches Umami through `/um/script.js` and `/um/api/send`, which `Caddyfile` maps onto
the container — two exact paths rather than a prefix, so the dashboard's own API stays unreachable,
and with `header_up -Cookie` so a signed-in visitor's `isy_token` does not ride along. Nothing in
`next.config.ts` proxies it, which also means a frontend run without Caddy has no analytics at all.

The domain is **iseeyaai.com**, proxied by Cloudflare, and the CLI uploads there by default
([`src/api.ts`](https://github.com/nightloom-dev/ISY-cli/blob/main/src/api.ts)). Cloudflare reaches the origin over HTTPS, so its SSL mode is
**Full (strict)**, and Caddy takes a Let's Encrypt certificate for the named site in `Caddyfile`
by itself over HTTP-01 through the proxy; keep Cloudflare's "Always Use HTTPS" off until that first
certificate exists, or the challenge is redirected to an origin with nothing to answer on 443.
`www` redirects to the apex. Nothing is copied by hand: `deploy.sh` checks the deployed commit
out into `/opt/isy/repo`, Caddy mounts `Caddyfile` from there, and the script restarts the `caddy`
container itself when that file changed (`admin off` leaves no endpoint for `caddy reload`). Its
health check goes through Caddy to `http://127.0.0.1/healthz`, which is why `Caddyfile` keeps a
plain-HTTP site for that one address: every other host on port 80 is redirected to HTTPS, and
`curl -f` reads a redirect as healthy.

The root `Dockerfile` builds `isy-server` only and runs on anything that speaks Docker. The
container starts with `prisma migrate deploy && node dist/index.js`, so no separate release
command is needed.

Check it locally:

```bash
docker build -t isy-server . && docker run --rm --network host \
  -e DATABASE_URL=postgresql://postgres:postgres@localhost:5433/isy isy-server
```

On the PaaS side:

1. Attach a managed Postgres and pass `DATABASE_URL`.
2. Fill in the rest of the variables from `backend/server/.env.example`.
3. Point the healthcheck at `/healthz`.
4. Set `PUBLIC_BASE_URL` to the public URL of the app. The GitHub App uses the same value:
   callback `<PUBLIC_BASE_URL>/auth/github/callback`, webhook `<PUBLIC_BASE_URL>/webhooks/github`.
5. Set `PUBLIC_WEB_URL` to the public URL of the frontend: the browser returns there after login
   and `/r/:analysisId` from the pull request comment redirects there. With one domain for both,
   leave it unset and it falls back to `PUBLIC_BASE_URL`. With two domains, add the second
   callback URL `<PUBLIC_WEB_URL>/auth/github/callback` to the GitHub App, otherwise the session
   cookie is set on the API domain and the dashboard never sees it.

`PORT` comes from the PaaS and the app reads it, listening on `0.0.0.0`.

`GITHUB_APP_PRIVATE_KEY` is a multi-line PEM. Most dashboards mangle newlines on paste, so the
key is stored base64 encoded (`base64 -w0 key.pem`) and decoded on read.

### Codes and referrals

A code hands out one of the two things this product counts: credits, which are analyses past
the plan's allowance, or a plan for a number of days. Anyone signed in redeems one on
`/account`; only an account with the admin role may mint one.

The role is granted only by the script — minting is a route, but becoming someone who may mint
needs a shell on the server, and every code names the admin who issued it:

```bash
npm run codes -w isy-server -- admin alice                 # grant the role (--revoke takes it back)
npm run codes -w isy-server -- new alice credits 20 --code HABR50 --max 500 --expires 30
npm run codes -w isy-server -- new alice plan pro 30 --max 50 launch campaign
npm run codes -w isy-server -- list
npm run codes -w isy-server -- revoke HABR50
```

Every account also has a referral link — `<PUBLIC_WEB_URL>/signin?ref=<code>`, shown on
`/account`. The invited account gets 5 credits for arriving. Whoever invited them earns **10%
of everything that account ever pays** — subscriptions and credit packs alike, every time, for
as long as they keep paying. The share is paid in credits, at the price credits sell for
(50 cents an analysis, `account.ts:CREDIT_PRICE_USD`), because there is nowhere to pay dollars
to yet.

A share is owed when money moves, so payments have to be recorded. A purchase on `/pricing` is a
Heleket invoice, and its webhook records the payment and pays the share
(`billing.ts:applyPurchase`). Money that moved some other way is recorded with this script, which
pays the share all the same:

```bash
npm run payments -w isy-server -- subscription alice pro 30 24   # $24 charged, plan set, share paid
npm run payments -w isy-server -- credits alice 50 25            # 50 credits sold for $25
npm run payments -w isy-server -- list alice
```

`npm run credits -- grant` stays what it was: a gift. It writes no payment and pays no share —
money moved or it did not.

## Environment

Variables live in `backend/server/.env`, the full list is in `backend/server/.env.example`.
Postgres runs in Docker on port 5433 because the system Postgres usually holds 5432.

| Variable | Meaning |
|---|---|
| `DATABASE_URL` | Postgres connection string |
| `GITHUB_APP_*`, `GITHUB_OAUTH_*` | GitHub App identity, webhook secret, OAuth client |
| `HELEKET_MERCHANT_ID`, `HELEKET_PAYMENT_KEY` | Heleket merchant UUID and Payment API key (not the payout one); empty turns payments off, and checkout and webhook answer 503 |
| `ISY_LLM_URL` | Gateway, OpenAI compatible protocol, required and without a default |
| `ISY_LLM_KEY` | Gateway key, `DEEPSEEK_API_KEY` still read as a fallback |
| `ISY_MODEL_TRIAGE`, `ISY_MODEL_DEEP` | Model ids from the catalogue of that gateway, required and without a default |
| `ISY_DEEP_MAX_CHARS`, `ISY_DEEP_MAX_PASSES`, `ISY_DEEP_MAX_DIFF_CHARS` | Stage 2 ceilings: transcript characters per request, requests per analysis (a longer session is read in parts), diff characters |
| `ISY_DATA_DIR` | Local storage for raw material, `S3_*` are empty placeholders for later |
| `ISY_LLM_LOG` | Dump every model call, `0` turns it off |
| `ISY_CONTEXT` | Look up call sites of the changed code the agent never opened, `0` turns it off |
| `ISY_SKIP_STAGE0`, `ISY_SKIP_STAGE1` | Development shortcuts past a stage, `1` skips |
| `PUBLIC_BASE_URL`, `PUBLIC_WEB_URL` | Public URLs of the API and the dashboard |

### Prisma

Version 7. The connection is set in
[`backend/server/prisma.config.ts`](backend/server/prisma.config.ts) rather than in
`schema.prisma`, and the client needs a driver adapter (`@prisma/adapter-pg`), created in
[`backend/server/src/db.ts`](backend/server/src/db.ts). The generated client lands in
`src/generated/prisma` and is not committed, so `db:generate` is required after a clone and
after every schema change.

### Model call logs

Every call to a model is written next to the transcripts:

```
$ISY_DATA_DIR/llm/<owner>_<repo>/pr-<number>/<time>-stage{1,2}-attempt<n>.json
```

Inside: `system`, `user` (the request JSON, unpacked), `response` or `error`, plus model, tokens,
cost and duration. Read them straight off the disk:

```bash
ls backend/server/data/llm/acme_repo/pr-42/
cat backend/server/data/llm/acme_repo/pr-42/*-stage2-*.json
```

There is no API over these files and nothing cleans them up. The stage 2 prompt carries whole
transcripts, so keep an eye on the volume. Turn it off with `ISY_LLM_LOG=0`.

## License

[MIT](LICENSE)
