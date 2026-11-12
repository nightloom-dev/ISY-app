import type { ReactNode } from "react"
import Link from "next/link"

import { GITHUB_APP_URL } from "@/lib/routes"
import { cn } from "@/lib/utils"
import { Caption, Provenance, Raw } from "@/components/landing/chrome"
import { CopyButton } from "@/components/landing/copy-command"

/**
 * Every page of `/docs`, in rail order. The page shell is generic - a left rail
 * of these entries, one column of the active entry, a right rail of its
 * headings - so everything a reader sees lives here.
 *
 * `sections` is the single source of both the body and the "On this page" rail:
 * a heading cannot be listed in one and missing from the other, because there
 * is one list. That is also why the body is JSX in a data module rather than a
 * page of its own per route - a dozen routes would be a dozen files and a dozen
 * hand-kept copies of the same rails.
 *
 * Every line is checked against the code it describes, not against `README.md`:
 * where the two disagreed while this was written, the code won.
 *
 * This page is public, so it describes what a user sees and can change - hooks,
 * commands, config, the comment, plans - and nothing of how the analysis works
 * inside: no stages, no models, no internal thresholds or server settings. A
 * reader cannot act on those, and every one of them is a promise the next
 * tuning pass would break.
 */

/** One paragraph of prose. Spacing comes from the grid the shell wraps it in. */
function P({ children }: { children: ReactNode }) {
  return <p className="text-l-body text-fg">{children}</p>
}

/** Mono inside a sentence - a command, a key, a path, a field name. */
function C({ children }: { children: ReactNode }) {
  return <code className="font-mono text-l-code text-fg-strong">{children}</code>
}

/** A link to another page of the site, in the same mono the shell uses for them. */
function To({ href }: { href: string }) {
  return (
    <Link
      href={href}
      className="font-mono text-l-code-sm text-fg-muted underline underline-offset-4 hover:text-fg"
    >
      {href} →
    </Link>
  )
}

/**
 * The way out to the App, counted the way the landing's button is: the click
 * leaves the site, so Umami reads it off the anchor (`landing/section-09.tsx`).
 */
function InstallApp({ children }: { children: ReactNode }) {
  return (
    <a
      href={GITHUB_APP_URL}
      target="_blank"
      rel="noreferrer"
      data-umami-event="Install GitHub App"
      className="underline underline-offset-4"
    >
      {children}
    </a>
  )
}

/**
 * The one table shape these pages have. Term on the left, what it does on the
 * right, and an optional mono line under that for the flags or the default.
 */
function Rows({
  rows,
  sans,
}: {
  rows: readonly { term: string; what: ReactNode; note?: string }[]
  /**
   * Set the terms in sans. Mono says the term is a string the machine uses - a
   * command, a config key, an agent id - and a row labelled in our own words
   * ("the footer", "The plan ran out") is not one, so it must not borrow the
   * authority of looking like one.
   */
  sans?: boolean
}) {
  return (
    <dl className="grid">
      {rows.map((row) => (
        <div
          key={row.term}
          className="grid gap-l-stack-sm border-t border-border-subtle py-l-stack md:grid-cols-[minmax(0,14rem)_minmax(0,1fr)] md:gap-l-gutter"
        >
          <dt
            className={cn(
              "text-fg-strong",
              sans ? "text-l-body" : "font-mono text-l-code-sm md:text-l-code"
            )}
          >
            {row.term}
          </dt>
          <dd className="grid content-start gap-1">
            <span className="text-l-body text-fg">{row.what}</span>
            {row.note ? <Provenance>{row.note}</Provenance> : null}
          </dd>
        </div>
      ))}
    </dl>
  )
}

/**
 * npx, not a global install. The hooks are written the same way, so a machine
 * that never installed anything globally stays wired; `npm install -g` is the
 * optional shortcut, not the instruction.
 */
const INSTALL = "npx @nightloom/isy init"

/** One row per command a user runs (`index.ts:USAGE`, minus `analyze`), in the order they meet them. */
const COMMANDS = [
  {
    term: "isy init",
    what: "Take a key from the keys page in your browser, install hooks into every supported CLI found on this machine, and add the git hooks to this repository.",
    note: "--token <token> to pass a key you already have",
  },
  {
    term: "isy status",
    what: "Key, account and the sessions still waiting to upload, plus a line when the plan has run out. Runs when no command is given.",
    note: "--json",
  },
  {
    term: "isy check",
    what: "Status plus hook health and any error nothing has cleared yet. The SessionStart hook runs this.",
    note: "--ping calls the API too  --json",
  },
  {
    term: "isy health",
    what: "What is broken, shown as evidence rather than a guess at the cause.",
    note: "--fix writes a work order for a coding agent  --scan lists where this machine keeps sessions",
  },
  {
    term: "isy upload",
    what: "Send the newest session of this repository now. The SessionEnd hook runs this. Sessions an earlier run could not send are retried on every run, whichever form it takes.",
    note: "--all sends every changed session of this repository, not only the newest  --agent <claude|kimi|codex>",
  },
  {
    term: "isy sweep",
    what: "Send every session on this machine that changed in the last 14 days, from any directory and any supported CLI. The SessionStart hook starts one in the background.",
    note: "--json",
  },
  {
    term: "isy commit",
    what: "What the post-commit hook runs. Ties the commit to the session behind it and sends the session in the background.",
    note: "--json",
  },
  {
    term: "isy notes",
    what: "The notes for the current branch, each one a prompt ready to hand to an agent.",
    note: "--pr <number> when the branch is gone  --json",
  },
  {
    term: "isy settings",
    what: "Read and write your account settings: isy settings set <key> <value>, isy settings unset <key>.",
    note: "--json",
  },
  {
    term: "isy logout",
    what: "Drop the local key, and take the hooks back out of every supported CLI on the machine and out of this repository. Nothing further is sent from here.",
  },
] as const

/** `repo-config.ts:parseRepoConfig` - every key it reads, and what a missing one means. */
const CONFIG_KEYS = [
  {
    term: "disabled",
    what: "Turn ISY off for the whole repository. No analysis runs, and a comment already on a pull request is left as it is.",
    note: "default: false",
  },
  {
    term: "categories",
    what: "Which categories may be published. An unknown name is ignored; an empty list silences every category.",
    note: "absent: all ten enabled",
  },
  {
    term: "thresholds.publish_confidence",
    what: "A note below this confidence cannot earn a comment.",
    note: "default: 0.7, clamped to 0–1",
  },
  {
    term: "thresholds.display_confidence",
    what: "A note below this stays in the report but does not reach the comment.",
    note: "default: 0.5, clamped to 0–1",
  },
  {
    term: "thresholds.max_signals",
    what: "How many notes the comment may carry.",
    note: "default: 8, clamped to 1–50",
  },
  {
    term: "ignore_paths",
    what: "Glob list. A note is dropped when every file it names matches.",
    note: "absent: nothing ignored; at most 50 globs of 200 characters",
  },
] as const

const ISY_YML = `disabled: false            # turn ISY off for the whole repository

categories:                # what may be published
  - test_modified_to_pass
  - unverified_fix
  - destructive_command

thresholds:
  publish_confidence: 0.7  # below this, no comment appears
  display_confidence: 0.5  # below this, the report keeps it and the comment does not
  max_signals: 8

ignore_paths:              # a note is dropped when all of its files match
  - "vendor/**"
  - "**/*.generated.*"`

/** `README.md:supported-clis`, confirmed against the adapters in `agents/`. */
const AGENT_ROWS = [
  {
    term: "claude",
    what: "Claude Code. The default - a hook that names no agent is read as this one.",
    note: "~/.claude/projects/<slug>/*.jsonl",
  },
  {
    term: "kimi",
    what: "Kimi CLI and Kimi Code, both under this one name. Their hooks pass --agent kimi, and Kimi Code gets a third, on UserPromptSubmit, that shows the messages Kimi does not print at the start or end of a session.",
    note: "~/.kimi/sessions/<workspace>/<session>/wire.jsonl - Kimi Code: ~/.kimi-code/sessions/<workspace>/<session>/agents/main/wire.jsonl",
  },
  {
    term: "codex",
    what: "Codex CLI. Its hooks pass --agent codex. Codex asks you to approve a new hook before it runs it.",
    note: "~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl",
  },
] as const

/** Every hook `isy init` writes (`agents/*.ts`, `githook.ts:GIT_HOOKS`). */
const HOOK_ROWS = [
  {
    term: "SessionEnd",
    what: "Uploads the session that just ended.",
    note: "npx @nightloom/isy upload --hook --agent <id>",
  },
  {
    term: "SessionStart",
    what: "Checks the setup, brings any hook an older isy wrote up to date, and prints anything wrong or waiting - including a line from an upload that had nowhere to print - then sweeps, in the background, whatever changed on the machine since.",
    note: "npx @nightloom/isy check --hook --agent <id>",
  },
  {
    term: "post-commit",
    what: "Ties the commit to the session behind it.",
    note: "npx @nightloom/isy commit --hook || true",
  },
  {
    term: "pre-push",
    what: "Sends the session in the background as you push, so it is there when the pull request opens. It never holds the push up and never changes whether it succeeds.",
  },
] as const

/**
 * What the client replaces before the transcript leaves the machine (`redact.ts`). A
 * client updates when its owner chooses, so what only a newer one cuts says so.
 */
const REDACTIONS = [
  {
    term: "Secrets",
    what: "Private key blocks, JWTs, sk-ant- and sk- keys, ghp_/gho_/ghs_/ghu_ and github_pat_ tokens, AKIA/ASIA ids, AIza keys and passwords inside connection strings. From CLI 1.0.6, also what an Authorization or Cookie header carries and passwords passed on a command line.",
  },
  {
    term: "Secret names",
    what: "Eight characters or more assigned to a name that ends in password, passwd, secret, token, api_key, private_key or access_key, or in one of those and KEY or BASE: DB_PASSWORD, STRIPE_SECRET_KEY. Where the word opens with a capital after another word, as in accessToken, only \"accessToken\": \"…\" and accessToken=… count. From CLI 1.0.6, also a name that ends in pass or pwd as a word of its own, passphrase, auth, authorization, credential, credentials, cookie or account_key (SMTP_PASS, DB_PWD), though pwd and PWD with no word in front stay, as they name the shell's working directory; any of these names followed by value, prod, production, dev, stage, staging, test, live, old, new or local, by a version of one to three digits, or by both (DB_PASSWORD_PROD, SECRET_VALUE, GITHUB_TOKEN_2, tokenValue=…); a camelCase name before any quoted value (accessToken: \"…\"); and one that ends in Token, Secret or Password before an unquoted value that looks generated, after a colon and a space (accessToken: a1b2c3d4e5f6). On every client, accessToken:… with no space after the colon and accessToken = … stay when the value has no quotes, as YAML and code write them, and so does a name that goes on in any other way, whatever it holds: PASSWORD_HASH, TOKEN_COUNT, PASSWORD_PROD_OLD, token_2022.",
  },
  {
    term: "Dotenv files",
    what: "A tool call touching a file whose name starts with .env loses its content and its old and new strings - and so does the result that call returned. A shell command that reads one keeps the command and loses its output; one that redirects into it loses what it writes too. From CLI 1.0.6, the same goes for any dotenv file (prod.env) and any command naming one, and a value such a call showed or wrote is removed from the whole session, before the call and after it.",
  },
  {
    term: "Email addresses",
    what: "Anything shaped like name@domain.tld, wherever it appears - a git log, a config file, a commit author.",
  },
  {
    term: "Agent context",
    what: "What Claude Code records for the model beside the conversation - your account's email and organisation, the system prompt with your CLAUDE.md and memory, connector instructions - goes up as its kind alone, with the content cut.",
  },
  {
    term: "Absolute paths",
    what: "Rewritten rather than blanked: under the working directory a path becomes repo-relative, elsewhere under your home directory it becomes ~/…. /etc, /usr and /root carry no name and are left alone.",
  },
] as const

/** Why a pull request has no comment, from the machine outwards. */
const SILENCE = [
  {
    term: "The session never arrived",
    what: "Hooks missing, or the session is still open. Desktop apps have no end-of-session hook, so their sessions go out at the start of the next session; isy sweep sends them now.",
  },
  {
    term: "Uploads were throttled",
    what: "A key may upload 60 sessions an hour. The rest stay queued and go out on the next run - nothing is lost.",
  },
  {
    term: "The App is not on the repository",
    what: (
      <>
        Without the GitHub App ISY never hears that the pull request exists.{" "}
        <InstallApp>Install it</InstallApp>, and a pull request already open is picked up at
        its next push.
      </>
    ),
  },
  {
    term: "The author is not a collaborator",
    what: "A session counts only if GitHub lists its author as a collaborator on the repository. Everyone else's sessions are ignored, whatever repository they name.",
  },
  {
    term: "No session matched",
    what: "Sessions are matched by commit first. The branch is a fallback used only when no commit matched, and only for sessions that ended at most seven days before the pull request was opened. A pull request from a fork takes only its author's own sessions.",
  },
  {
    term: "The session edited no files",
    what: "A session that changed nothing never joins a pull request. Edit, Write, a redirect, sed -i, tee, cp, mv or git apply count. A formatter, generator or script counts only if the session then runs git commit itself; a merge, a pull or a make target does not.",
  },
  {
    term: "The pull request is a draft",
    what: "Drafts are skipped until they are marked ready for review.",
  },
  {
    term: "ISY is turned off",
    what: "disabled: true in .isy.yml, or disabled in your settings. A comment already there is left as it is.",
  },
  {
    term: "The plan ran out",
    what: "Nothing is posted on the pull request - it is not the reviewer's problem. The CLI says so instead, at the end of a session and in isy status and isy check.",
  },
  {
    term: "The pull request used its runs",
    what: "Each pull request is analysed a limited number of times a month. Later pushes keep the comment already there.",
  },
] as const

export type DocSection = {
  /** Anchor and right-rail target. Unique within its page. */
  id: string
  heading: string
  body: ReactNode
}

export type Doc = {
  /** Path under `/docs`. The empty string is `/docs` itself. */
  slug: string
  /** The rail label and the page heading - one string, so they cannot drift. */
  title: string
  group: string
  lead: string
  sections: DocSection[]
}

export const DOCS: Doc[] = [
  {
    slug: "",
    title: "Quickstart",
    group: "Getting started",
    lead: "ISY reads the transcript of an agent session and tells the reviewer what the session showed that the diff does not. Nothing below changes how you commit, push or review.",
    sections: [
      {
        id: "install",
        heading: "Install the CLI",
        body: (
          <>
            <P>
              The CLI is <C>@nightloom/isy</C> on npm, MIT, and needs nothing installed
              first. Inside the project you work in:
            </P>
            <Raw label="in your project" action={<CopyButton text={INSTALL} />}>
              {INSTALL}
            </Raw>
            <P>
              <C>npm install -g @nightloom/isy</C> puts <C>isy</C> on PATH and saves the npx
              round trip. Nothing depends on it: every hook is written as{" "}
              <C>npx @nightloom/isy …</C>, and without it every <C>isy …</C> on these pages
              and in the CLI&rsquo;s own messages runs as <C>npx @nightloom/isy …</C>.
            </P>
          </>
        ),
      },
      {
        id: "init",
        heading: "What isy init does",
        body: (
          <>
            <P>
              It opens the keys page in your browser and waits, printing a code that page
              shows back to you. Create a key there - signing in with GitHub comes with it -
              and the key travels back to the terminal by itself: nothing to copy, and no
              second command to run. If the browser you are signed in on is somewhere else,
              the terminal also accepts the key pasted in.
            </P>
            <P>
              With the key stored it installs hooks into every supported CLI actually present
              on the machine, and the git <C>post-commit</C> and <C>pre-push</C> hooks into the
              repository you ran it in, honouring <C>core.hooksPath</C>. The{" "}
              <Link href="/docs/agents" className="underline underline-offset-4">
                Agents
              </Link>{" "}
              page lists every hook and what it runs.
            </P>
            <P>
              Run it once per machine. Every other repository a session later happens in gets
              the git hooks from the session hook itself. The exception is a hooks directory
              outside <C>.git</C> - husky, a committed <C>githooks/</C> - where writing the
              hook would hand it to everyone on the team: there the session alert asks you to
              run <C>isy init</C> in that repository by hand.
            </P>
          </>
        ),
      },
      {
        id: "verify",
        heading: "Verify",
        body: (
          <>
            <P>
              One command reports the whole local half - key, hooks, queue and any error nothing
              has cleared yet. <C>--ping</C> makes it call the API too. The App is the other
              half, and this command cannot see it.
            </P>
            <Raw
              label="on this machine"
              action={<CopyButton text="npx @nightloom/isy check --ping" />}
            >
              npx @nightloom/isy check --ping
            </Raw>
          </>
        ),
      },
      {
        id: "app",
        heading: "Install the GitHub App",
        body: (
          <>
            <P>
              The hooks send sessions; the App is what tells ISY a pull request exists. Without
              it a session is uploaded and matched to nothing, no comment ever appears, and
              nothing on your machine can tell you why.{" "}
              <InstallApp>Install it on GitHub ↗</InstallApp> and pick the repository you work
              in.
            </P>
            <Caption>What it asks for and which repositories it reads have a page of their own.</Caption>
            <To href="/docs/github-app" />
          </>
        ),
      },
      {
        id: "work",
        heading: "Work, then open a pull request",
        body: (
          <>
            <P>
              Run your agent in that repository as usual and commit what it changed. The hooks
              send the session on their own: at each commit, at each push and when it ends.
              Push the branch and open a pull request that is not a draft. One your sessions
              match gets one comment.
            </P>
            <Caption>How a session finds its pull request, and what the comment says.</Caption>
            <To href="/docs/first-pr" />
          </>
        ),
      },
    ],
  },
  {
    slug: "github-app",
    title: "GitHub App",
    group: "Getting started",
    lead: "The hooks are one half. The App is the other: without it a session is uploaded and matched to nothing, because nothing tells ISY a pull request exists.",
    sections: [
      {
        id: "install",
        heading: "Install it",
        body: (
          <P>
            <InstallApp>Install the App on GitHub ↗</InstallApp> and pick the repositories you
            want analysed. A pull request already open is picked up at its next push.
          </P>
        ),
      },
      {
        id: "permissions",
        heading: "What it asks for",
        body: (
          <Rows
            rows={[
              {
                term: "pull_request",
                what: "The webhook ISY subscribes to. Opened, synchronize, reopened and ready_for_review queue an analysis; closed and reopened keep the pull request's state on the dashboard.",
                note: "every delivery is verified against X-Hub-Signature-256 before it is read",
              },
              {
                term: "contents: read",
                what: "Reads .isy.yml from the pull request branch, and the repository's code around the change.",
              },
              {
                term: "pull requests: write",
                what: "Reads the diff and the commits, and posts and edits the one comment ISY keeps on the pull request.",
                note: "one comment per pull request, edited in place, never a second one",
              },
              {
                term: "metadata: read",
                what: "Asks GitHub whether a session's author is a collaborator on the repository.",
              },
            ]}
          />
        ),
      },
      {
        id: "scope",
        heading: "Which repositories it reads",
        body: (
          <P>
            The App acts as the installation that sent the webhook, so a repository nobody
            installed it on is a repository ISY never reads. Install it on the ones you want
            analysed and on nothing else.
          </P>
        ),
      },
      {
        id: "access",
        heading: "Whose sessions count",
        body: (
          <>
            <P>
              A session names its repository itself, so the name alone proves nothing. Before a
              session joins a pull request, ISY asks GitHub whether its author is a collaborator
              on that repository; a session from anyone else is ignored - it is not read, not
              quoted and not billed to anyone.
            </P>
            <P>
              The same question decides the dashboard: a repository shows up for you only if
              you uploaded a session for it, the App is installed on it, and GitHub lists you
              as a collaborator. The answer is asked again every ten minutes, so removing
              someone from the repository closes it for them without anything to do in ISY.
            </P>
          </>
        ),
      },
    ],
  },
  {
    slug: "first-pr",
    title: "First pull request",
    group: "Getting started",
    lead: "A pull request your sessions match gets one comment: notes when the session showed something, a short summary when it did not. A pull request no session matched stays silent.",
    sections: [
      {
        id: "matching",
        heading: "How a session finds its pull request",
        body: (
          <P>
            Sessions are matched to a pull request by commit - the commit the session recorded,
            or any of its recent ones, against the commits on the pull request. The branch is a
            fallback, used only when no commit matched at all, which is what happens after a
            force-push; it takes any session on that branch that ended no earlier than seven
            days before the pull request was opened.
          </P>
        ),
      },
      {
        id: "order",
        heading: "Order does not matter",
        body: (
          <P>
            Both ends start the same analysis. A pull request opened before its session
            finished uploading is picked up by the upload when it lands, not left waiting for
            the next push. The exception is one opened before the{" "}
            <InstallApp>GitHub App</InstallApp> was on the repository: nothing told ISY about
            it, so its next push is what picks it up.
          </P>
        ),
      },
      {
        id: "expect",
        heading: "What you see on the pull request",
        body: (
          <Rows
            sans
            rows={[
              {
                term: "In progress",
                what: "Posted when the analysis starts, with the number of sessions matched. A very big session adds a line saying it is read in parts and how many minutes that may take.",
                note: "Analysis in progress - 2 sessions matched.",
              },
              {
                term: "Notes",
                what: "Replaces the in-progress body when the session showed something worth a reviewer's time.",
              },
              {
                term: "Summary",
                what: "Replaces it when there was nothing to note, so a clean pull request reads differently from one ISY never looked at.",
              },
              {
                term: "Could not finish",
                what: "Says plainly that this is not a clean result. The analysis runs again on the next push or session upload.",
              },
            ]}
          />
        ),
      },
    ],
  },
  {
    slug: "comment",
    title: "The comment",
    group: "Using ISY",
    lead: "One comment per pull request, edited rather than repeated, so the timeline carries one entry however many times you push.",
    sections: [
      {
        id: "anatomy",
        heading: "What the comment carries",
        body: (
          <Rows
            sans
            rows={[
              {
                term: "the note",
                what: "A heading naming the category and the file, the body saying what the session showed, and the severity and confidence behind it.",
              },
              {
                term: "Session trail",
                what: "Collapsed. The last few tool calls before the moment the note is about, timestamped, with a line above saying how many calls came before the window.",
                note: "tool calls only - never a prompt, never the agent's reasoning",
              },
              {
                term: "Prompt for AI agents",
                what: "Collapsed. The same note rewritten as a task: where to look, what was found, what to do, and an instruction to say so if the note is wrong.",
              },
              {
                term: "the alert",
                what: "A coloured callout above the notes, raised when at least one note is high severity or there are three or more of them.",
              },
              {
                term: "the footer",
                what: "How many sessions were read, and a link to the full report.",
              },
            ]}
          />
        ),
      },
      {
        id: "sticky",
        heading: "Why it is edited and never deleted",
        body: (
          <P>
            A push that resolves the earlier notes rewrites the comment to say so rather than
            deleting it: a deleted comment breaks every link pointing at it.
          </P>
        ),
      },
      {
        id: "score",
        heading: "The friction score",
        body: (
          <>
            <P>
              The score is on the report page, not in the comment: the worst note picks the
              band - 1–4 clean, 5–7 friction, 8–10 critical - and the number of notes moves it
              inside that band. The size of the change is deliberately left out, so a list of
              pull requests can print the same number without opening a single transcript.
            </P>
            <Caption>The ten categories a note can carry have a page of their own.</Caption>
            <To href="/categories" />
          </>
        ),
      },
    ],
  },
  {
    slug: "notes",
    title: "isy notes",
    group: "Using ISY",
    lead: "The notes for the current branch, printed in the terminal, each one already shaped as a prompt.",
    sections: [
      {
        id: "print",
        heading: "Print them in the checkout",
        body: (
          <>
            <P>
              <C>isy notes</C> takes the repository and the branch from git, so it needs no
              arguments; pass <C>--pr &lt;number&gt;</C> when the branch is gone.
            </P>
            <Raw
              label="in the checkout"
              action={<CopyButton text="npx @nightloom/isy notes | claude -p -" />}
            >
              {"npx @nightloom/isy notes\nnpx @nightloom/isy notes | claude -p -"}
            </Raw>
          </>
        ),
      },
      {
        id: "fresh",
        heading: "Why each prompt stands alone",
        body: (
          <P>
            A place, a finding, a task. The session that earned the note is over, and quoting
            its prompts or its reasoning is ruled out, so the agent that picks the note up
            starts fresh with the file in front of it rather than with a history to
            reconstruct.
          </P>
        ),
      },
    ],
  },
  {
    slug: "dashboard",
    title: "Dashboard",
    group: "Using ISY",
    lead: "The pull requests your sessions were matched to, across every repository you can see, refreshed every 30 seconds.",
    sections: [
      {
        id: "board",
        heading: "The board",
        body: (
          <P>
            The Work tab, the default, shows pull requests with something worth a look; Clean
            shows the ones where ISY found nothing above an assumption. A pull request still
            being analysed is never counted as clean. Open a card for the full report: every
            note, the session timeline and the transcript behind it.
          </P>
        ),
      },
      {
        id: "history",
        heading: "History",
        body: (
          <P>
            Every analysis of every pull request, open and closed, with what changed between
            pushes; a second view lists sessions that joined no pull request. Beside the log:
            the trend, the most frequent categories, a comparison of agents and the share of
            clean pull requests over the window you pick. History is on paid plans.
          </P>
        ),
      },
      {
        id: "repos",
        heading: "Which repositories appear",
        body: (
          <P>
            The ones you uploaded a session for and GitHub lists you as a collaborator on - see{" "}
            <Link href="/docs/github-app#access" className="underline underline-offset-4">
              whose sessions count
            </Link>
            . On Free one repository is open and the rest are shown locked; hot spots cover the
            last 24 hours.
          </P>
        ),
      },
    ],
  },
  {
    slug: "plans",
    title: "Plans and usage",
    group: "Using ISY",
    lead: "A plan is a number of analyses a month. Prices and the allowance of each plan are on the pricing page; this page is how they are counted.",
    sections: [
      {
        id: "analysis",
        heading: "What counts as an analysis",
        body: (
          <>
            <P>
              One analysis is one run over the sessions matched to a pull request. A push that
              changes nothing the last run looked at reuses its verdict and counts nothing, and
              so does a pull request with no session behind it.
            </P>
            <P>
              A very long session counts as several analyses, in proportion to how much of it
              there is to read, and is read in parts - the in-progress comment says so. It is
              never read in more parts than your plan and credits can cover.
            </P>
          </>
        ),
      },
      {
        id: "cycle",
        heading: "The monthly cycle",
        body: (
          <P>
            Allowances reset at the start of each calendar month, in UTC. A yearly subscription
            has the same monthly allowance; it is paid for differently, not counted differently.
          </P>
        ),
      },
      {
        id: "per-pr",
        heading: "Runs per pull request",
        body: (
          <P>
            One pull request is analysed at most once a month on Free, three times on Solo and
            five times on Pro and Team. Pushes past that keep the comment already there. Credits
            do not lift this limit: it is there so that one busy branch cannot use up a month.
          </P>
        ),
      },
      {
        id: "credits",
        heading: "When it runs out",
        body: (
          <P>
            Nothing is posted on the pull request - a note that someone&rsquo;s plan ran out would
            sit in front of reviewers who cannot do anything about it. The CLI tells you
            instead, at the end of a session and in <C>isy status</C> and <C>isy check</C>. On
            paid plans credits take over: one credit is one analysis, spent only once the
            plan&rsquo;s allowance is gone.
          </P>
        ),
      },
      {
        id: "teams",
        heading: "Teams and several authors",
        body: (
          <>
            <P>
              Team seats share one pool: the allowance is the plan&rsquo;s times the number of
              seats, and it does not matter who on the team uses it. A pull request with
              sessions from several people is analysed if any one of them has room.
            </P>
            <To href="/pricing" />
          </>
        ),
      },
    ],
  },
  {
    slug: "agents",
    title: "Agents",
    group: "Reference",
    lead: "Three CLIs are supported. isy init installs hooks into the ones it finds and into none of the ones it does not.",
    sections: [
      {
        id: "supported",
        heading: "The three CLIs",
        body: <Rows rows={AGENT_ROWS} />,
      },
      {
        id: "hooks",
        heading: "The hooks",
        body: <Rows rows={HOOK_ROWS} />,
      },
      {
        id: "desktop",
        heading: "Desktop apps",
        body: (
          <P>
            The desktop builds of Claude Code and Codex have no end-of-session hook: the window
            is just closed. Nothing depends on that moment. The next session start sweeps every
            session that changed in the last 14 days, from any directory, and a session that
            keeps growing can be uploaded any number of times - each upload replaces the last.
            To send them without waiting, run <C>isy sweep</C>. If isy finds no sessions at
            all, <C>isy health --scan</C> lists where this machine keeps them, ready to paste
            into an issue.
          </P>
        ),
      },
    ],
  },
  {
    slug: "cli",
    title: "CLI",
    group: "Reference",
    lead: "Every command, and what it is for. Running isy with no command runs isy status. Without a global install, each one runs as npx @nightloom/isy <command>.",
    sections: [
      {
        id: "commands",
        heading: "Commands",
        body: <Rows rows={COMMANDS} />,
      },
      {
        id: "flags",
        heading: "Flags the hooks pass",
        body: (
          <Rows
            rows={[
              {
                term: "--hook",
                what: "Run as a hook: print nothing and exit cleanly even when something fails, so a hook never breaks the CLI that ran it. The error goes to the log isy check reports.",
              },
              { term: "--silent", what: "The same quiet exit, for running a command by hand in a script." },
              {
                term: "--agent",
                what: "Name the CLI that ran the hook, for the ones whose payload does not say.",
              },
            ]}
          />
        ),
      },
    ],
  },
  {
    slug: "isy-yml",
    title: ".isy.yml",
    group: "Reference",
    lead: "The repository's settings. Read from the root of the pull request branch, so a change takes effect on the pull request that carries it. Every field is optional.",
    sections: [
      {
        id: "example",
        heading: "An example",
        body: (
          <Raw label=".isy.yml" action={<CopyButton text={ISY_YML} />}>
            {ISY_YML}
          </Raw>
        ),
      },
      {
        id: "keys",
        heading: "Keys",
        body: <Rows rows={CONFIG_KEYS} />,
      },
      {
        id: "filtering",
        heading: "What a filter saves",
        body: (
          <>
            <P>
              Categories and paths are applied before the analysis starts, not only to what it
              publishes. A pull request whose only findings would fall in switched-off
              categories or ignored paths is settled without an analysis and uses none of your
              plan.
            </P>
            <P>
              Broken YAML means the defaults. A pull request is never blocked by its own config.
            </P>
          </>
        ),
      },
    ],
  },
  {
    slug: "settings",
    title: "Settings",
    group: "Reference",
    lead: "Your account settings take the same keys as .isy.yml and can only narrow: a category the repository turned off cannot be turned back on, and a threshold can be raised but not lowered.",
    sections: [
      {
        id: "commands",
        heading: "Reading and writing them",
        body: (
          <>
            <P>
              From the terminal, or on the settings page of the dashboard, which also shows what
              the repository set and what applies once both are combined.
            </P>
            <Raw
              label="account settings"
              action={<CopyButton text="npx @nightloom/isy settings set publish_confidence 0.85" />}
            >
              {`npx @nightloom/isy settings                                        # what is set right now
npx @nightloom/isy settings set categories test_modified_to_pass,unverified_fix
npx @nightloom/isy settings set publish_confidence 0.85
npx @nightloom/isy settings set categories none                    # stay quiet about every category
npx @nightloom/isy settings unset categories                       # back to defaults`}
            </Raw>
          </>
        ),
      },
      {
        id: "combining",
        heading: "Several authors on one pull request",
        body: (
          <P>
            Settings combine toward talking: a category is hidden only if everyone hid it, and a
            raised threshold applies only if everyone raised it. Otherwise one person going
            quiet would mute a note for a reviewer who never asked for that.
          </P>
        ),
      },
    ],
  },
  {
    slug: "updates",
    title: "Updates",
    group: "Reference",
    lead: "ISY tells the client when it is behind. The client prints one line and installs nothing.",
    sections: [
      {
        id: "how",
        heading: "How the client learns",
        body: (
          <P>
            Every upload comes back with the current client version. The client compares it
            with its own and prints one line - in the alert at the end of a session, in{" "}
            <C>isy status</C> and in <C>isy check</C>.
          </P>
        ),
      },
      {
        id: "installing",
        heading: "Why it does not update itself",
        body: (
          <>
            <P>
              The command it prints depends on how this copy was installed, and a global
              install over a source checkout would quietly replace the checkout someone is
              working in. For a checkout it is:
            </P>
            <Raw
              label="in the checkout"
              action={<CopyButton text="git pull && npm install && npm run build" />}
            >
              git pull &amp;&amp; npm install &amp;&amp; npm run build
            </Raw>
          </>
        ),
      },
    ],
  },
  {
    slug: "privacy",
    title: "Privacy",
    group: "Help",
    lead: "The transcript is the input, so it is the thing to be careful with. It is cleaned before it is sent, not after it arrives.",
    sections: [
      {
        id: "redaction",
        heading: "What the client replaces",
        body: <Rows sans rows={REDACTIONS} />,
      },
      {
        id: "storage",
        heading: "What is stored",
        body: (
          <P>
            What is left is uploaded gzipped over your key and stored as it arrived. The stored
            file is never rewritten: it is the evidence behind every note, and its content hash
            has to stay true. Masking runs again every time it is read instead, with the rules
            of the CLI version the server runs, so the report, the trail in the comment and the
            analysis itself all see a copy cleaned by those rules.
          </P>
        ),
      },
      {
        id: "quoting",
        heading: "What is never quoted",
        body: (
          <P>
            Developer prompts and the agent&rsquo;s <C>thinking</C> blocks. The trail under a
            note is tool calls only - what the agent did, not what it said.
          </P>
        ),
      },
      {
        id: "access",
        heading: "Who can see a repository",
        body: (
          <P>
            On the dashboard, only people GitHub lists as collaborators on it, and only once
            they have uploaded a session for it themselves. Naming a repository in an upload
            opens nothing - see{" "}
            <Link href="/docs/github-app#access" className="underline underline-offset-4">
              whose sessions count
            </Link>
            .
          </P>
        ),
      },
      {
        id: "links",
        heading: "Report links",
        body: (
          <P>
            A report link carries no permission check. Anyone holding it can read that report,
            so treat the link the way you would treat the pull request it came from.
          </P>
        ),
      },
    ],
  },
  {
    slug: "troubleshooting",
    title: "Troubleshooting",
    group: "Help",
    lead: "There is no comment. Why? In order, from your machine outwards - the first one that applies is usually the answer.",
    sections: [
      {
        id: "silence",
        heading: "Why a pull request can have no comment",
        body: <Rows sans rows={SILENCE} />,
      },
      {
        id: "commands",
        heading: "Commands that answer for themselves",
        body: (
          <>
            <P>
              The local half of that list reports itself: <C>isy check --ping</C> for the key,
              hooks, queue and plan, <C>isy health</C> for what broke, and <C>isy sweep</C> to
              send what has not gone out yet.
            </P>
            <Raw
              label="on this machine"
              action={<CopyButton text="npx @nightloom/isy check --ping" />}
            >
              {"npx @nightloom/isy check --ping\nnpx @nightloom/isy health\nnpx @nightloom/isy sweep"}
            </Raw>
          </>
        ),
      },
    ],
  },
]

/** `/docs` for the index, `/docs/<slug>` for everything else. */
export function docHref(doc: Doc) {
  return doc.slug ? `/docs/${doc.slug}` : "/docs"
}
