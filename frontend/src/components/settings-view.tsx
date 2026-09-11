"use client"

import { Info } from "lucide-react"
import { useRef, useState } from "react"
import { useRouter } from "next/navigation"

import { RepoSelect, type Repo } from "@/components/repo-select"
import { SignOutButton } from "@/components/sign-out-button"
import { Separator } from "@/components/ui/separator"
import type {
  RepoConfigData,
  RepoConfigResponse,
  UserSettings,
} from "@/lib/isy"
import { cn } from "@/lib/utils"

export interface SettingsViewProps {
  repos: Repo[]
  activeRepo: string | null
  settings: UserSettings
  /** Null when no repository is connected, or its config could not be read. */
  config: RepoConfigResponse | null
  /** The GitHub account the session cookie belongs to, shown beside sign-out. */
  login: string
}

/**
 * The nine categories of §7, as the detectors name them. A category the server
 * knows and this map does not falls back to its raw name rather than vanishing
 * from the form.
 */
const CATEGORY_LABEL: Record<string, string> = {
  abandoned_approach: "Abandoned approach",
  unverified_assumption: "Unverified assumption",
  known_gap: "Known gap",
  test_modified_to_pass: "Test modified to pass",
  external_dependency: "External dependency",
  unverified_fix: "Unverified fix",
  error_suppressed: "Error suppressed",
  destructive_command: "Destructive command",
  user_correction_ignored: "User correction ignored",
}

const SOURCE_NOTE: Record<RepoConfigResponse["source"], string> = {
  file: ".isy.yml on the default branch",
  defaults: "No .isy.yml — running on defaults",
  unavailable: "Config could not be read for this repository",
}

/**
 * The groups the form is split into. Which one is open is component state, not a
 * route: the repository in the query string is what the server reads, and every
 * group is edited against the same object.
 */
const SECTIONS = [
  { id: "silence", label: "Silence" },
  { id: "categories", label: "Categories" },
  { id: "thresholds", label: "Thresholds" },
  { id: "paths", label: "Ignored paths" },
] as const

type SectionId = (typeof SECTIONS)[number]["id"]

/** How long a slider stays still before the value is sent. */
const COMMIT_DELAY_MS = 400

type Status = "idle" | "saving" | "saved" | "error"

const STATUS_TEXT: Record<Status, string> = {
  idle: "",
  saving: "Saving…",
  saved: "Saved",
  error: "Not saved",
}

export function SettingsView({
  repos,
  activeRepo,
  settings: initial,
  config,
  login,
}: SettingsViewProps) {
  const router = useRouter()
  const [settings, setSettings] = useState<UserSettings>(initial)
  const [status, setStatus] = useState<Status>("idle")
  const [section, setSection] = useState<SectionId>("silence")
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const repo = config?.config ?? null
  const categories = config?.categories ?? Object.keys(CATEGORY_LABEL)

  /**
   * The endpoint takes the whole object and answers with what it actually kept,
   * so the response replaces the state rather than the value that was sent: the
   * server clamps every number and drops keys it does not know.
   *
   * `effective` is computed server-side, so a save also refreshes the page —
   * the column on the right is the only place the narrowing rule is visible.
   */
  const save = (next: UserSettings, delay = 0) => {
    setSettings(next)
    setStatus("saving")
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(async () => {
      try {
        const response = await fetch("/api/v1/settings", {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(next),
        })
        if (!response.ok) throw new Error(String(response.status))
        const stored = (await response.json()) as { settings: UserSettings }
        setSettings(stored.settings ?? {})
        setStatus("saved")
        router.refresh()
      } catch {
        setStatus("error")
      }
    }, delay)
  }

  const set = (key: keyof UserSettings, value: unknown, delay = 0) => {
    const next: UserSettings = { ...settings }
    if (value === undefined) delete next[key]
    else Object.assign(next, { [key]: value })
    save(next, delay)
  }

  const enabled = new Set(settings.categories ?? categories)
  /** A category the repository already silenced; the account cannot bring it back. */
  const offInRepo = (category: string) =>
    repo?.categories != null && !repo.categories.includes(category)
  const toggleCategory = (category: string, on: boolean) => {
    const next = new Set(enabled)
    if (on) next.add(category)
    else next.delete(category)
    // Every category is what an absent key already means, and storing the list
    // instead would freeze today's nine — a category added later would arrive
    // already silenced.
    const all = categories.every((one) => next.has(one))
    set(
      "categories",
      all ? undefined : categories.filter((one) => next.has(one))
    )
  }

  const chosen = categories.filter(
    (one) => enabled.has(one) && !offInRepo(one)
  ).length
  const counts: Partial<Record<SectionId, string>> = {
    categories: `${chosen}/${categories.length}`,
    paths: String(
      (repo?.ignore_paths.length ?? 0) + (settings.ignore_paths ?? []).length
    ),
  }

  return (
    <div className="flex min-h-full">
      <div className="min-w-0 flex-1 px-8 py-6">
        <div className="flex flex-col gap-6">
          <header className="flex items-center justify-between">
            <h1 className="text-display font-semibold text-fg-strong">
              Settings
            </h1>
            <div className="flex items-center gap-3">
              <span
                role="status"
                aria-live="polite"
                className={cn(
                  "text-meta",
                  status === "error" ? "text-critical" : "text-fg-muted"
                )}
              >
                {STATUS_TEXT[status]}
              </span>
              <RepoSelect
                repos={repos}
                activeRepo={activeRepo}
                allowAll={false}
                onSelectRepo={(id) => {
                  if (id) router.push(`/settings?repo=${encodeURIComponent(id)}`)
                }}
              />
              <Separator orientation="vertical" className="h-5" />
              <SignOutButton login={login} />
            </div>
          </header>

          <div className="flex min-w-0 items-start gap-6">
            <nav
              aria-label="Settings sections"
              className="flex w-56 shrink-0 flex-col gap-1"
            >
              {SECTIONS.map((one) => (
                <button
                  key={one.id}
                  type="button"
                  onClick={() => setSection(one.id)}
                  aria-current={section === one.id ? "true" : undefined}
                  className={cn(
                    "flex h-8 cursor-pointer items-center justify-between gap-2 rounded-sm px-2.5 text-left text-body",
                    "transition-[background-color,color] duration-fast ease-isy",
                    section === one.id
                      ? "bg-selected text-fg-strong"
                      : "text-fg-muted hover:bg-hover hover:text-fg"
                  )}
                >
                  <span>{one.label}</span>
                  {counts[one.id] && (
                    <span className="tabular font-mono text-meta text-fg-muted">
                      {counts[one.id]}
                    </span>
                  )}
                </button>
              ))}
            </nav>

            <div className="flex min-w-0 max-w-160 flex-1 flex-col gap-4">
              {/* The rule the whole screen is about, so it stays put while the
                  groups change under it. */}
              <div className="flex items-start gap-2.5 rounded-md border border-[rgba(255,255,255,0.08)] bg-[rgba(255,255,255,0.02)] px-4 py-3">
                <Info
                  aria-hidden
                  className="mt-0.5 size-3.5 shrink-0 text-[#8A9AB0]"
                />
                <p className="text-[12px] leading-[1.55] text-[rgba(255,255,255,0.6)]">
                  Yours alone, across every repository. They only ever narrow
                  what a repository&apos;s{" "}
                  <code className="font-mono text-[12px] text-white">
                    .isy.yml
                  </code>{" "}
                  allows — nothing here can switch a category back on, or lower
                  a threshold the repository raised.
                </p>
              </div>

              {section === "silence" && (
                <Section label="Silence">
                  <CheckRow
                    label="Say nothing about my sessions"
                    hint="ISY still analyses, and posts no comment."
                    checked={
                      settings.disabled === true || repo?.disabled === true
                    }
                    locked={repo?.disabled === true}
                    lockNote="off for this repository"
                    onChange={(on) => set("disabled", on ? true : undefined)}
                  />
                </Section>
              )}

              {section === "categories" && (
                <Section label="Categories">
                  <div className="flex flex-col">
                    {categories.map((category) => {
                      const off = offInRepo(category)
                      return (
                        <CheckRow
                          key={category}
                          label={CATEGORY_LABEL[category] ?? category}
                          mono={CATEGORY_LABEL[category] === undefined}
                          checked={enabled.has(category) && !off}
                          locked={off}
                          lockNote="off in .isy.yml"
                          onChange={(on) => toggleCategory(category, on)}
                        />
                      )
                    })}
                  </div>
                </Section>
              )}

              {section === "thresholds" && (
                <Section label="Thresholds">
                  <ThresholdRow
                    label="Publish confidence"
                    hint="A signal below this never reaches the pull request."
                    value={settings.publish_confidence}
                    repoValue={repo?.thresholds.publish_confidence}
                    effective={config?.effective.thresholds.publish_confidence}
                    min={0}
                    max={1}
                    step={0.01}
                    bound="floor"
                    onChange={(value) =>
                      set("publish_confidence", value, COMMIT_DELAY_MS)
                    }
                    onReset={() => set("publish_confidence", undefined)}
                  />
                  <ThresholdRow
                    label="Display confidence"
                    hint="Below this a signal is published, but folded away."
                    value={settings.display_confidence}
                    repoValue={repo?.thresholds.display_confidence}
                    effective={config?.effective.thresholds.display_confidence}
                    min={0}
                    max={1}
                    step={0.01}
                    bound="floor"
                    onChange={(value) =>
                      set("display_confidence", value, COMMIT_DELAY_MS)
                    }
                    onReset={() => set("display_confidence", undefined)}
                  />
                  <ThresholdRow
                    label="Signals per comment"
                    hint="The worst ones survive the cut."
                    value={settings.max_signals}
                    repoValue={repo?.thresholds.max_signals}
                    effective={config?.effective.thresholds.max_signals}
                    min={1}
                    max={50}
                    step={1}
                    bound="cap"
                    onChange={(value) =>
                      set("max_signals", value, COMMIT_DELAY_MS)
                    }
                    onReset={() => set("max_signals", undefined)}
                  />
                </Section>
              )}

              {section === "paths" && (
                <Section label="Ignored paths">
                  <div className="flex flex-col gap-5 px-1 py-2">
                    <p className="text-meta text-fg-muted">
                      The one setting that adds rather than narrows: your globs
                      are ignored on top of the repository&apos;s, never
                      instead of them.
                    </p>
                    {repo && repo.ignore_paths.length > 0 && (
                      <ul className="flex flex-col gap-1">
                        {repo.ignore_paths.map((glob) => (
                          <li
                            key={glob}
                            className="flex items-center gap-2 font-mono text-code text-fg-muted"
                          >
                            <span>{glob}</span>
                            <Tag>from .isy.yml</Tag>
                          </li>
                        ))}
                      </ul>
                    )}
                    <textarea
                    // Remounts when the stored value changes, so the response to a save
                    // replaces what was typed rather than fighting it.
                    key={(settings.ignore_paths ?? []).join("\n")}
                    defaultValue={(settings.ignore_paths ?? []).join("\n")}
                    onBlur={(event) => {
                      const paths = event.target.value
                        .split("\n")
                        .map((line) => line.trim())
                        .filter((line) => line.length > 0)
                      const stored = settings.ignore_paths ?? []
                      if (paths.join("\n") === stored.join("\n")) return
                      set("ignore_paths", paths.length > 0 ? paths : undefined)
                    }}
                    rows={4}
                    spellCheck={false}
                    aria-label="Ignored paths, one glob per line"
                    placeholder={"vendor/**\n**/*.generated.*"}
                    className={cn(
                      "w-full resize-y rounded-sm border border-border-subtle bg-raised px-2.5 py-2",
                      "font-mono text-code text-fg placeholder:text-fg-faint",
                      "transition-[border-color] duration-fast ease-isy hover:border-border-default"
                    )}
                  />
                  </div>
                </Section>
              )}
            </div>
          </div>
        </div>
      </div>

      <aside className="sticky top-0 flex h-fit w-[var(--layout-aside)] shrink-0 flex-col gap-6 self-start border-l border-border-default bg-canvas px-5 py-6">
        <RepoPanel config={config} hasRepos={repos.length > 0} />
      </aside>
    </div>
  )
}

function Section({
  label,
  children,
}: {
  label: string
  children: React.ReactNode
}) {
  return (
    <section className="flex flex-col">
      <h2 className="eyebrow px-1 py-3 text-fg-muted">{label}</h2>
      <div className="flex flex-col">{children}</div>
    </section>
  )
}

function Tag({ children }: { children: React.ReactNode }) {
  return (
    <span className="rounded-sm border border-border-subtle px-1 py-px text-meta text-fg-muted">
      {children}
    </span>
  )
}

function CheckRow({
  label,
  hint,
  mono = false,
  checked,
  locked = false,
  lockNote,
  onChange,
}: {
  label: string
  hint?: string
  mono?: boolean
  checked: boolean
  locked?: boolean
  lockNote?: string
  onChange: (on: boolean) => void
}) {
  return (
    <label
      className={cn(
        "flex cursor-pointer items-center gap-2.5 px-1 py-2.5",
        "transition-[background-color] duration-fast ease-isy hover:bg-hover",
        locked && "cursor-not-allowed hover:bg-transparent"
      )}
    >
      <input
        type="checkbox"
        checked={checked}
        disabled={locked}
        onChange={(event) => onChange(event.target.checked)}
        className="size-3.5 shrink-0 accent-[var(--color-assumption)] disabled:opacity-40"
      />
      <span className="flex min-w-0 flex-1 items-baseline gap-2">
        <span
          className={cn(
            mono ? "font-mono text-code" : "text-body",
            locked ? "text-fg-muted line-through" : "text-fg"
          )}
        >
          {label}
        </span>
        {hint && <span className="text-meta text-fg-muted">{hint}</span>}
      </span>
      {locked && lockNote && <Tag>{lockNote}</Tag>}
    </label>
  )
}

/**
 * One number the account may raise. The repository's own value is drawn on the
 * track and the dead half of the range is greyed out: a personal value on that
 * side is stored faithfully and changes nothing, which is the rule this screen
 * is here to teach.
 */
function ThresholdRow({
  label,
  hint,
  value,
  repoValue,
  effective,
  min,
  max,
  step,
  bound,
  onChange,
  onReset,
}: {
  label: string
  hint: string
  value: number | undefined
  repoValue: number | undefined
  effective: number | undefined
  min: number
  max: number
  step: number
  /** `floor`: the higher value wins. `cap`: the lower one does. */
  bound: "floor" | "cap"
  onChange: (value: number) => void
  onReset: () => void
}) {
  const current = value ?? repoValue ?? (bound === "floor" ? min : max)
  const inert =
    value !== undefined &&
    repoValue !== undefined &&
    (bound === "floor" ? value < repoValue : value > repoValue)
  const format = (one: number) => (step < 1 ? one.toFixed(2) : String(one))
  const percent = (one: number) => ((one - min) / (max - min)) * 100

  return (
    <div className="flex flex-col gap-2 px-1 py-4">
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-body text-fg">{label}</span>
        <span className="flex items-baseline gap-2">
          {value === undefined ? (
            <Tag>not set</Tag>
          ) : (
            <button
              type="button"
              onClick={onReset}
              className="text-meta text-fg-muted underline transition-[color] duration-fast ease-isy hover:text-fg"
            >
              clear
            </button>
          )}
          <input
            type="number"
            // Remounts when the value moves elsewhere — the slider, or a save
            // that came back clamped — so the box follows it without a second
            // piece of state to keep in step.
            key={current}
            defaultValue={format(current)}
            min={min}
            max={max}
            step={step}
            inputMode="decimal"
            aria-label={`${label} value`}
            onKeyDown={(event) => {
              if (event.key === "Enter") event.currentTarget.blur()
            }}
            onBlur={(event) => {
              // A number input hands back an empty string for anything it could
              // not parse, and `Number("")` is 0 — so an empty box would store a
              // threshold of zero rather than leaving the value alone.
              const typed = Number(event.target.value.trim() || NaN)
              const clamped = Number.isFinite(typed)
                ? Math.min(max, Math.max(min, typed))
                : current
              // Unchanged, or unreadable: snap the box back and save nothing.
              if (clamped === current) {
                event.target.value = format(current)
                return
              }
              onChange(clamped)
            }}
            className={cn(
              "tabular w-16 rounded-sm border border-border-subtle bg-raised px-1.5 py-0.5",
              "text-right font-mono text-code text-fg-strong",
              "transition-[border-color] duration-fast ease-isy hover:border-border-default"
            )}
          />
        </span>
      </div>

      <div className="relative">
        {repoValue !== undefined && (
          <>
            {/* The half of the range the repository has already claimed. */}
            <span
              aria-hidden
              className="pointer-events-none absolute inset-y-0 my-auto h-0.5 bg-border-default"
              style={
                bound === "floor"
                  ? { left: 0, width: `${percent(repoValue)}%` }
                  : { left: `${percent(repoValue)}%`, right: 0 }
              }
            />
            <span
              aria-hidden
              className="pointer-events-none absolute inset-y-0 my-auto h-2.5 w-px bg-border-strong"
              style={{ left: `${percent(repoValue)}%` }}
            />
          </>
        )}
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          value={current}
          aria-label={label}
          onChange={(event) => onChange(Number(event.target.value))}
          className="w-full accent-[var(--color-assumption)]"
        />
      </div>

      <p className="text-meta text-fg-muted">
        {hint}
        {repoValue !== undefined && (
          <>
            {" · "}repository {format(repoValue)}
            {effective !== undefined && <>, in effect {format(effective)}</>}
          </>
        )}
        {inert && repoValue !== undefined && (
          <>
            {" · "}
            <span className="text-friction">
              {bound === "floor" ? "below" : "above"} the repository, so it does
              nothing
            </span>
          </>
        )}
      </p>
    </div>
  )
}

/** What the repository asks for, and what it comes to once yours is applied. */
function RepoPanel({
  config,
  hasRepos,
}: {
  config: RepoConfigResponse | null
  hasRepos: boolean
}) {
  if (!config) {
    return (
      <section className="flex flex-col gap-2">
        <h2 className="eyebrow text-fg-muted">Repository</h2>
        <p className="text-meta text-fg-muted">
          {hasRepos
            ? "This repository's .isy.yml could not be read. Your settings above still apply."
            : "No repository has uploaded a session yet. Your settings apply as soon as one does."}
        </p>
      </section>
    )
  }

  return (
    <>
      <section className="flex flex-col gap-2">
        <h2 className="eyebrow text-fg-muted">Repository</h2>
        <p className="clamp-1 font-mono text-code text-fg-strong">
          {config.repo}
        </p>
        <p className="text-meta text-fg-muted">{SOURCE_NOTE[config.source]}</p>
        {config.raw !== null && (
          <pre className="overflow-x-auto rounded-sm border border-border-subtle bg-raised px-2.5 py-2 font-mono text-code text-fg">
            {config.raw.trimEnd()}
          </pre>
        )}
      </section>

      <Separator />

      <section className="flex flex-col gap-2">
        <h2 className="eyebrow text-fg-muted">In effect</h2>
        <p className="text-meta text-fg-muted">
          The repository&apos;s rules with yours applied. Yours can only take
          away.
        </p>
        <EffectiveList
          effective={config.effective}
          categories={config.categories}
        />
      </section>
    </>
  )
}

function EffectiveList({
  effective,
  categories,
}: {
  effective: RepoConfigData
  categories: string[]
}) {
  const rows: [string, string][] = [
    [
      "Categories",
      effective.categories === null
        ? `all ${categories.length}`
        : `${effective.categories.length} of ${categories.length}`,
    ],
    ["Publish confidence", effective.thresholds.publish_confidence.toFixed(2)],
    ["Display confidence", effective.thresholds.display_confidence.toFixed(2)],
    ["Signals per comment", String(effective.thresholds.max_signals)],
    ["Ignored paths", String(effective.ignore_paths.length)],
  ]

  return (
    <dl className="flex flex-col gap-1.5">
      {effective.disabled && (
        <p className="text-body text-friction">
          ISY says nothing on this repository.
        </p>
      )}
      {rows.map(([label, value]) => (
        <div key={label} className="flex items-baseline justify-between gap-3">
          <dt className="text-meta text-fg-muted">{label}</dt>
          <dd className="tabular font-mono text-code text-fg">{value}</dd>
        </div>
      ))}
    </dl>
  )
}
