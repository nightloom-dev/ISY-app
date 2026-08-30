import { Bot, ChevronDown, Copy, Ellipsis, Search } from "lucide-react"

/**
 * The sticky comment, drawn in GitHub's colours rather than ISY's — the point
 * of the frame is that the reader recognises their own pull request. The
 * `gh-*` tokens exist for this one replica and nothing else.
 */

const TRAIL: { at: string; tool: string; cmd: string }[] = [
  {
    at: "18:50",
    tool: "Bash",
    cmd: "npx tsx ./peek.ts /home/main/.claude/projects/-home-main-Documents-Code-Team-isy-test/ca…",
  },
  {
    at: "18:51",
    tool: "Bash",
    cmd: "python3 - <<'PY' p = \"src/report-view.ts\" s = open(p).read() old = '''export function gr…",
  },
  {
    at: "18:51",
    tool: "Bash",
    cmd: "rm -f ./peek.ts && npx tsx --test src/test/report-view.test.ts 2>&1 | sed -n 1,10p",
  },
  {
    at: "18:51",
    tool: "Bash",
    cmd: "python3 - <<'PY' p = \"src/test/report-view.test.ts\" s = open(p).read() anchor = '''test…",
  },
  {
    at: "18:51",
    tool: "Bash",
    cmd: 'cd /home/main/Documents/Code/Team/ISY && python3 - <<\'PY\' p = "FRONT-BACK.md" s = open(…',
  },
]

export function PRComment() {
  return (
    <div className="w-full overflow-hidden rounded-md border border-gh-border bg-gh-canvas">
      <div className="flex items-center justify-between gap-1.5 border-b border-gh-border-muted bg-gh-subtle px-4 py-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="flex size-5 shrink-0 items-center justify-center rounded-full border border-gh-border bg-gh-btn font-mono text-[11px] text-gh-fg-muted">
            i
          </span>
          <span className="text-sm font-semibold text-gh-fg">ISY</span>
          <span className="shrink-0 rounded-full border border-gh-border px-1.5 text-xs text-gh-fg-muted">
            Bot
          </span>
          <span className="truncate text-sm text-gh-fg-muted">
            commented now · edited
          </span>
          <ChevronDown aria-hidden className="size-3 shrink-0 text-gh-fg-muted" />
        </div>
        <Ellipsis aria-hidden className="size-4 shrink-0 text-gh-fg-muted" />
      </div>

      <div className="flex flex-col gap-4 p-4">
        <div className="flex items-center gap-2">
          <Search aria-hidden className="size-[17px] shrink-0 text-gh-fg" />
          <h4 className="text-[20px]/[30px] font-semibold text-gh-fg">
            ISY — agent session notes
          </h4>
        </div>

        <Note
          kind="Known gap"
          meta="· medium · 90% ·"
          file="frontend/src/components/feed-group.tsx"
          extra="· +1 file"
          sentence="The new FeedGroup header and FeedNode ×N UI passed only typecheck and build, never rendered against live API data."
          openTrail
        />

        <Note
          kind="Known gap"
          meta="· low · 85% ·"
          file="backend/server/src/report-view.ts"
          sentence="The grouping rewrite skipped three planned features — Bash call intents, turn hierarchy, and run breaks at signal anchors — that the diff does not mention."
        />

        <span aria-hidden className="h-px w-full bg-gh-border" />

        <p className="text-sm text-gh-fg-muted">
          49 sessions analysed ·{" "}
          <span className="text-gh-accent">full report</span>
        </p>
      </div>
    </div>
  )
}

function Note({
  kind,
  meta,
  file,
  extra,
  sentence,
  openTrail,
}: {
  kind: string
  meta: string
  file: string
  extra?: string
  sentence: string
  /** Only the first note is expanded; the rest are the collapsed `<details>`. */
  openTrail?: boolean
}) {
  const trailLabel = "Session trail · 5 of 40 steps · 18:50–18:52 UTC"

  return (
    <div className="flex w-full flex-col gap-4">
      <div className="flex flex-wrap items-center gap-1.5 text-sm text-gh-fg">
        <span className="font-semibold">{kind}</span>
        <span>{meta}</span>
        <code className="rounded-md bg-gh-inline-code px-1.5 py-px font-mono text-xs text-gh-accent">
          {file}
        </code>
        {extra ? <span>{extra}</span> : null}
      </div>

      <p className="text-sm text-gh-fg">{sentence}</p>

      {openTrail ? (
        <div className="flex flex-col gap-2">
          <Summary marker="▾" label={trailLabel} />
          <div className="flex flex-col overflow-x-auto rounded-md bg-gh-subtle px-4 pt-2 pb-4">
            <div className="flex justify-end">
              <span className="flex size-7 items-center justify-center rounded-md border border-gh-border bg-gh-btn">
                <Copy aria-hidden className="size-3.5 text-gh-fg-muted" />
              </span>
            </div>
            <span className="font-mono text-xs/[17px] whitespace-nowrap text-gh-fg-muted">
              ⋮ 35 earlier steps
            </span>
            {TRAIL.map((step, i) => (
              <span
                key={i}
                className="font-mono text-xs/[17px] whitespace-nowrap text-gh-fg"
              >
                {step.at} | {step.tool} {step.cmd}
              </span>
            ))}
            <span className="font-mono text-xs/[17px] whitespace-nowrap text-gh-fg-muted">
              └ ← this note
            </span>
          </div>
        </div>
      ) : (
        <Summary marker="▸" label={trailLabel} />
      )}

      <Summary marker="▸" label="Prompt for AI agents" icon />
    </div>
  )
}

function Summary({
  marker,
  label,
  icon,
}: {
  marker: string
  label: string
  icon?: boolean
}) {
  return (
    <div className="flex items-center gap-1.5">
      <span aria-hidden className="text-xs text-gh-fg-muted">
        {marker}
      </span>
      {icon ? <Bot aria-hidden className="size-4 shrink-0 text-gh-fg" /> : null}
      <span className="text-sm text-gh-fg">{label}</span>
    </div>
  )
}
