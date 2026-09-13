import type { ReactNode } from "react"
import Link from "next/link"

import { cn } from "@/lib/utils"
import { Caption, Provenance, Raw } from "@/components/landing/chrome"
import { CopyButton } from "@/components/landing/copy-command"

/**
 * Every page of `/docs`, in rail order. The page shell is generic — a left rail
 * of these entries, one column of the active entry, a right rail of its
 * headings — so everything a reader sees lives here.
 *
 * `sections` is the single source of both the body and the "On this page" rail:
 * a heading cannot be listed in one and missing from the other, because there
 * is one list. That is also why the body is JSX in a data module rather than a
 * page of its own per route — twelve routes would be twelve files and twelve
 * hand-kept copies of the same rails.
 *
 * Every line is checked against the code it describes, not against `README.md`:
 * where the two disagreed while this was written, the code won.
 */

/** One paragraph of prose. Spacing comes from the grid the shell wraps it in. */
function P({ children }: { children: ReactNode }) {
  return <p className="text-l-body text-fg">{children}</p>
}

/** Mono inside a sentence — a command, a key, a path, a field name. */
function C({ children }: { children: ReactNode }) {
  return <code className="font-mono text-l-code text-fg-strong">{children}</code>
}

/**
 * The one table shape these pages have. Term on the left, what it does on the
 * right, and an optional mono line under that for the flags or the default.
 */
function Rows({
  rows,
  sans,
}: {
  rows: readonly { term: string; what: string; note?: string }[]
  /**
   * Set the terms in sans. Mono says the term is a string the machine uses — a
   * command, a config key, an agent id — and a row labelled in our own words
   * ("the footer", "The gate held it back") is not one, so it must not borrow
   * the authority of looking like one.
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

/** The CLI is not on npm yet, so the install is a checkout (`README.md` quick start). */
const INSTALL = `git clone https://github.com/nightloom-dev/ISY && cd ISY
npm install && npm run build -w isy
npm link -w isy`

/** `index.ts:COMMANDS` and `index.ts:USAGE`, one row per command, in that order. */
const COMMANDS = [
  {
    term: "isy init",
    what: "Take a key from the keys page in your browser, install hooks into every supported CLI found on this machine, and add the git post-commit hook here.",
    note: "--token <token>",
  },
  {
    term: "isy status",
    what: "Token, account and the sessions still queued for upload. Runs when no command is given.",
    note: "--json",
  },
  {
    term: "isy check",
    what: "Status plus hook health and errors nothing has cleared yet. The SessionStart hook runs this.",
    note: "--ping  --agent <claude|kimi|codex>",
  },
  {
    term: "isy health",
    what: "What is broken, as the evidence rather than a diagnosis.",
    note: "--fix writes a work order for a coding agent",
  },
  {
    term: "isy upload",
    what: "Send the newest session now. The SessionEnd hook runs this.",
    note: "--all sends the whole queue",
  },
  {
    term: "isy commit",
    what: "What the post-commit hook runs. Prints only the findings this commit adds.",
    note: "--json",
  },
  {
    term: "isy notes",
    what: "The findings for the current branch, each one a prompt ready to hand to an agent.",
    note: "--pr <number> when the branch is gone",
  },
  {
    term: "isy settings",
    what: "Read and write the account layer: isy settings set <key> <value>, isy settings unset <key>.",
    note: "--json",
  },
  {
    term: "isy analyze",
    what: "Run stage 0 over a transcript or a directory of them, without a server and without a model.",
    note: "--expect <dir>  --update",
  },
  {
    term: "isy logout",
    what: "Drop the local token. Hooks stay where they are.",
  },
] as const

/** `repo-config.ts:parseRepoConfig` — every key it reads, and what a missing one means. */
const CONFIG_KEYS = [
  {
    term: "disabled",
    what: "Turn ISY off for the whole repository. The cascade never starts and an existing comment is left alone.",
    note: "default: false",
  },
  {
    term: "categories",
    what: "What may be published. An unknown name is logged and ignored; an empty list silences every category.",
    note: "absent: all ten enabled",
  },
  {
    term: "thresholds.publish_confidence",
    what: "Below this a signal cannot earn a comment.",
    note: "default: 0.7, clamped to 0–1",
  },
  {
    term: "thresholds.display_confidence",
    what: "Below this a signal stays in the report but does not reach the comment.",
    note: "default: 0.5, clamped to 0–1",
  },
  {
    term: "thresholds.max_signals",
    what: "How many notes the comment may carry.",
    note: "default: 8, clamped to 1–50",
  },
  {
    term: "ignore_paths",
    what: "Glob list. A signal is dropped when every file it names matches.",
    note: "absent: nothing ignored",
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

ignore_paths:              # a signal is dropped when all of its files match
  - "vendor/**"
  - "**/*.generated.*"`

/** `README.md:supported-clis`, confirmed against the adapters in `agents/`. */
const AGENT_ROWS = [
  {
    term: "claude",
    what: "Claude Code. The default — a hook that names no agent is read as this one.",
    note: "~/.claude/projects/<slug>/*.jsonl",
  },
  {
    term: "kimi",
    what: "Kimi CLI. Identified by client_type, or by a session id shaped session_<uuid> since 0.38 stopped sending it. New hooks pass --agent kimi.",
    note: "~/.kimi/sessions/<md5(cwd)>/context.jsonl",
  },
  {
    term: "codex",
    what: "Codex CLI. Its hook payload matches Claude Code field for field, so the hooks pass --agent codex. Codex asks you to approve a new hook before it runs it.",
    note: "~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl",
  },
] as const

/** What the client replaces before the transcript leaves the machine (`redact.ts`). */
const REDACTIONS = [
  {
    term: "Secrets",
    what: "Private key blocks, JWTs, sk-ant- and sk- keys, ghp_/gho_/ghs_/ghu_ and github_pat_ tokens, AKIA/ASIA ids, AIza keys, passwords inside connection strings, and any password, secret, token, api_key or private_key assignment of eight characters or more.",
  },
  {
    term: "Dotenv files",
    what: "A tool call touching a file whose name starts with .env loses its content, old_string, new_string and new_source — and so does the result that call returned.",
  },
  {
    term: "Absolute paths",
    what: "Rewritten rather than blanked: under the working directory a path becomes repo-relative, elsewhere under your home directory it becomes ~/…. /etc, /usr and /root carry no name and are left alone.",
  },
] as const

/** Why a pull request can be silent. Ordered from the machine outwards. */
const SILENCE = [
  {
    term: "The session edited no files",
    what: "A session whose transcript contains no file edit never joins a pull request at all. A shell that writes a file counts as an edit; so does a tool the parser does not recognise.",
  },
  {
    term: "The session was too short",
    what: "Stage 0 drops a session with fewer than 20 assistant records as too-short, and one with no edit tool uses as no-file-edits.",
  },
  {
    term: "No session matched",
    what: "Sessions are matched by commit SHA first. The branch is a fallback used only when no SHA matched, and only for sessions that ended within seven days before the pull request was opened.",
  },
  {
    term: "Stage 0 found nothing",
    what: "With no candidates the run stops before the first model call and posts nothing — not even an in-progress comment.",
  },
  {
    term: "The gate held it back",
    what: "Publishing needs a signal at or above publish_confidence that is either high severity, or medium severity with an anchor into the transcript. An empty list is a normal answer.",
  },
  {
    term: "Nothing changed since the last run",
    what: "A pull request whose stage 0 digest has not moved settles as reused: the comment already standing is the verdict, and no model is called.",
  },
  {
    term: "The repository turned ISY off",
    what: "disabled: true in .isy.yml, or disabled in the account layer.",
  },
  {
    term: "The pull request is a draft",
    what: "Drafts are skipped until they are marked ready for review.",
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
  /** The rail label and the page heading — one string, so they cannot drift. */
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
    lead: "ISY reads the transcript of an agent session and says something about the pull request only when the session showed something the diff does not. Nothing below changes how you commit, push or review.",
    sections: [
      {
        id: "install",
        heading: "Install the CLI",
        body: (
          <>
            <P>The CLI is not published to npm yet, so it is installed from a checkout.</P>
            <Raw label="install the CLI" action={<CopyButton text={INSTALL} />}>
              {INSTALL}
            </Raw>
            <P>Then, inside the project you work in:</P>
            <Raw label="in your project" action={<CopyButton text="isy init" />}>
              isy init
            </Raw>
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
              shows back to you. Create a key there — signing in comes with it — and the key
              travels back to the terminal by itself: nothing to copy, and no second command
              to run. If the browser you are signed in on is somewhere else, the terminal
              also accepts the key pasted in.
            </P>
            <P>
              With the key stored it installs hooks into every supported CLI actually present
              on the machine — <C>SessionEnd</C> runs <C>npx isy upload --hook</C>,{" "}
              <C>SessionStart</C> runs <C>npx isy check --hook</C>, which also sends, in the
              background, whatever a session killed before its <C>SessionEnd</C> left unsent.
              It also writes the git <C>post-commit</C> hook (<C>npx isy commit --hook || true</C>)
              into the repository you ran it in, honouring <C>core.hooksPath</C>.
            </P>
            <P>
              Run it once. Every other repository a session later happens in gets the same
              post-commit hook from the SessionEnd hook itself. The exception is a hooks
              directory outside <C>.git</C> — husky, a committed <C>githooks/</C> — where
              writing the hook would hand it to everyone on the team: there the session alert
              asks you to run <C>isy init</C> in that repository by hand.
            </P>
          </>
        ),
      },
      {
        id: "waitlist",
        heading: "The waitlist",
        body: (
          <P>
            A new account joins a waitlist. The hooks are already in place while it waits:
            uploads answer <C>403 waitlisted</C>, sessions stay queued on disk, and the first
            accepted upload prints <C>access is open</C>.
          </P>
        ),
      },
      {
        id: "verify",
        heading: "Verify",
        body: (
          <>
            <P>
              One command reports the whole local half — token, hooks, queue and any error
              nothing has cleared yet. Add <C>--ping</C> to make it call the API too.
            </P>
            <Raw label="on this machine" action={<CopyButton text="isy check --ping" />}>
              isy check --ping
            </Raw>
          </>
        ),
      },
    ],
  },
  {
    slug: "github-app",
    title: "GitHub App",
    group: "Getting started",
    lead: "The hook is one half. The App is the other: without it a session is uploaded and matched to nothing, because nothing tells the server a pull request exists.",
    sections: [
      {
        id: "permissions",
        heading: "What it asks for",
        body: (
          <Rows
            rows={[
              {
                term: "pull_request",
                what: "The webhook ISY subscribes to. It queues a run on opened, synchronize, reopened and ready_for_review, and ignores everything else.",
                note: "every delivery is verified against X-Hub-Signature-256 before it is read",
              },
              {
                term: "contents: read",
                what: "Reads .isy.yml from the branch of the pull request, and the call sites of declarations the pull request changed.",
                note: "code search covers the default branch only; a failure is swallowed and the run continues",
              },
              {
                term: "pull requests: write",
                what: "Reads the diff and the commits, and posts and edits the single comment ISY keeps on the pull request.",
                note: "one comment per pull request, edited in place, never a second one",
              },
            ]}
          />
        ),
      },
      {
        id: "scope",
        heading: "Which repositories it can read",
        body: (
          <P>
            The App acts as the installation that sent the webhook, so a repository nobody
            installed it on is a repository ISY never reads. Install it on the ones you want
            read and on nothing else.
          </P>
        ),
      },
    ],
  },
  {
    slug: "first-pr",
    title: "First pull request",
    group: "Getting started",
    lead: "Expect either one comment or nothing. Silence is a finished answer, not a run that failed, and most pull requests get it.",
    sections: [
      {
        id: "matching",
        heading: "How a session finds its pull request",
        body: (
          <P>
            Sessions are matched to a pull request by commit SHA — the head SHA the session
            recorded, or any of the recent ones, against the commits on the pull request. The
            branch is a fallback, used only when no SHA matched at all, which is what happens
            after a force-push; it takes any session on that branch that ended no earlier than
            seven days before the pull request was opened.
          </P>
        ),
      },
      {
        id: "order",
        heading: "Order does not matter",
        body: (
          <P>
            Both ends queue the same job. A pull request opened before its session finished
            uploading is picked up by the upload a minute later, not left waiting for the next
            push.
          </P>
        ),
      },
      {
        id: "expect",
        heading: "What you see on the pull request",
        body: (
          <P>
            Once sessions match and stage 0 has found something to look at, a comment goes up
            reading <C>Analysis in progress</C> with the number of sessions matched, and the
            verdict replaces it in place. If stage 0 finds nothing, there is no in-progress
            comment either — the run ends before the first model call.
          </P>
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
                what: "Collapsed. The last few tool calls before the record the note is anchored to, timestamped, with a line above saying how many calls came before the window.",
                note: "tool calls only — never a prompt, never the agent's reasoning",
              },
              {
                term: "Prompt for AI agents",
                what: "Collapsed. The same note rewritten as a task: where to look, what was found, what to do, and an instruction to say so if the note is wrong.",
              },
              {
                term: "the alert",
                what: "A coloured callout above the notes, raised out of the footer when at least one note is high severity or there are three or more of them.",
              },
              {
                term: "the footer",
                what: "How many sessions the run read, and a link to the full report.",
                note: "<PUBLIC_BASE_URL>/r/<analysisId> — a redirect to the report page",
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
            A run that retires its findings rewrites the comment to say so rather than deleting
            it: a deleted comment breaks every link pointing at it.
          </P>
        ),
      },
      {
        id: "score",
        heading: "The friction score",
        body: (
          <>
            <P>
              The score is on the report page, not in the comment: the worst signal picks the
              band — 1–4 clean, 5–7 friction, 8–10 critical — and the number of signals moves
              it inside that band. The volume of the edits is deliberately left out, so a list
              of pull requests can print the same number without opening a single transcript.
            </P>
            <Caption>
              The ten categories a note can carry, and how often each one turned up on the
              calibration corpus, have a page of their own.
            </Caption>
            <Link
              href="/categories"
              className="font-mono text-l-code-sm text-fg-muted underline underline-offset-4 hover:text-fg"
            >
              /categories →
            </Link>
          </>
        ),
      },
    ],
  },
  {
    slug: "notes",
    title: "isy notes",
    group: "Using ISY",
    lead: "The findings for the current branch, printed in the terminal, each one already shaped as a prompt.",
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
              action={<CopyButton text="isy notes | claude -p -" />}
            >
              {"isy notes\nisy notes | claude -p -"}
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
        id: "parsing",
        heading: "One shape after parsing",
        body: (
          <P>
            The transcript formats differ; everything past the adapter — detectors, redaction,
            upload — knows nothing about which CLI produced the session.
          </P>
        ),
      },
    ],
  },
  {
    slug: "cli",
    title: "CLI",
    group: "Reference",
    lead: "Every command, and what it is for. Running isy with no command runs isy status.",
    sections: [
      {
        id: "flags",
        heading: "Flags every command takes",
        body: (
          <Rows
            rows={[
              { term: "--json", what: "Machine output instead of the printed report." },
              { term: "--silent", what: "Keep the command quiet when a hook is running it." },
            ]}
          />
        ),
      },
      {
        id: "commands",
        heading: "Commands",
        body: <Rows rows={COMMANDS} />,
      },
    ],
  },
  {
    slug: "isy-yml",
    title: ".isy.yml",
    group: "Reference",
    lead: "The repository layer. Read from the root of the pull request branch, so a change takes effect on the pull request that carries it. Every field is optional.",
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
        heading: "Where the filter applies",
        body: (
          <>
            <P>
              Categories and paths are cut twice: once over the stage 0 candidates, before
              either paid stage runs, and once over the signals stage 2 returns. A category the
              repository switched off therefore costs nothing — it cannot pay for triage, and
              it cannot push the session over the weight that skips triage entirely.
            </P>
            <P>
              Broken YAML costs a log line and the defaults. A pull request is never blocked by
              its own config.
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
    lead: "The account layer takes the same keys as .isy.yml and can only narrow: a category the repository turned off cannot be turned back on, and a threshold can be raised but not lowered.",
    sections: [
      {
        id: "commands",
        heading: "Reading and writing it",
        body: (
          <Raw
            label="account layer"
            action={<CopyButton text="isy settings set publish_confidence 0.85" />}
          >
            {`isy settings                                        # what is set right now
isy settings set categories test_modified_to_pass,unverified_fix
isy settings set publish_confidence 0.85
isy settings set categories none                    # stay quiet about every category
isy settings unset categories                       # back to defaults`}
          </Raw>
        ),
      },
      {
        id: "combining",
        heading: "Several authors on one pull request",
        body: (
          <P>
            The layers combine toward talking: a category is hidden only if everyone hid it, and
            a raised threshold applies only if everyone raised it. Otherwise one person going
            quiet would mute a finding for a reviewer who never asked for that.
          </P>
        ),
      },
    ],
  },
  {
    slug: "updates",
    title: "Updates",
    group: "Reference",
    lead: "The server tells the client when it is behind. The client prints one line and installs nothing.",
    sections: [
      {
        id: "how",
        heading: "How the client learns",
        body: (
          <P>
            Every upload comes back carrying the client version the server itself is running.
            The client compares it with its own, records it, and prints one line — in the alert
            at the end of a session, in <C>isy status</C> and in <C>isy check</C>.
          </P>
        ),
      },
      {
        id: "installing",
        heading: "Why it does not update itself",
        body: (
          <P>
            The command it prints depends on how this copy was installed: a package under{" "}
            <C>node_modules</C> gets <C>npm install -g isy@latest</C>, and a source checkout
            gets <C>git pull &amp;&amp; npm install</C> — because <C>npm install -g</C> would
            quietly replace the checkout someone is working in.
          </P>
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
        heading: "What the server stores",
        body: (
          <P>
            What is left is gzipped JSONL, uploaded over a bearer token, and written to the
            server disk under <C>ISY_DATA_DIR</C>. The stored file is never rewritten: it is
            the evidence behind every note, and its content hash has to stay true. Masking runs
            again on the way out of storage instead, which is why the transcript in the report,
            the trail in the comment and both model prompts all read the clean copy.
          </P>
        ),
      },
      {
        id: "quoting",
        heading: "What is never quoted",
        body: (
          <P>
            Developer prompts and the agent&rsquo;s <C>thinking</C> blocks. The trail under a
            note is tool calls only — what the agent did, not what it said — and a note whose
            only evidence is the agent talking about itself is dropped before it can be
            published.
          </P>
        ),
      },
      {
        id: "links",
        heading: "Report links",
        body: (
          <P>
            A report link carries no permission check. Anyone holding{" "}
            <C>/r/&lt;analysisId&gt;</C> can read that report, so treat the link the way you
            would treat the pull request it came from.
          </P>
        ),
      },
    ],
  },
  {
    slug: "troubleshooting",
    title: "Troubleshooting",
    group: "Help",
    lead: "There is no comment. Why? In order, from your machine outwards — the first one that applies is the answer, and most of the time it is one of the first three.",
    sections: [
      {
        id: "silence",
        heading: "Why a pull request can be silent",
        body: <Rows sans rows={SILENCE} />,
      },
      {
        id: "commands",
        heading: "Two commands that answer for themselves",
        body: (
          <>
            <P>
              The local half of that list — hooks, token, queue, and the errors nothing has
              cleared — reports itself. To see what the detectors made of a transcript without
              a server and without a model, run stage 0 over it directly.
            </P>
            <Raw label="on this machine" action={<CopyButton text="isy check --ping" />}>
              {"isy check --ping\nisy analyze ~/.claude/projects/<slug>"}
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
