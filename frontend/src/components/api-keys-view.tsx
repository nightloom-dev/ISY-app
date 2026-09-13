"use client"

import { Check, Copy, KeyRound, Terminal, TriangleAlert } from "lucide-react"
import { useState } from "react"
import { useRouter } from "next/navigation"

import { SettingsNav } from "@/components/settings-nav"
import { Separator } from "@/components/ui/separator"
import { absolute, ago } from "@/lib/format"
import type { ApiKey } from "@/lib/isy"
import { cn } from "@/lib/utils"

export interface ApiKeysViewProps {
  keys: ApiKey[]
  /** How many may be active at once; the form stops asking at this number. */
  max: number
  /** Signed in, not let in yet. The key works; the uploads it signs wait. */
  waitlisted: boolean
  /**
   * The code of a terminal waiting for a key, or null when nobody is. Set by
   * `isy init`, which opened this page (`backend/server/src/pairing.ts`).
   */
  connect: string | null
  /** Resolved on the server so the ages hydrate to the same strings. */
  now: number
}

/** The command a key exists for. */
const initCommand = (token: string) => `npx isy init --token ${token}`

type Status = "idle" | "working" | "error"

/**
 * The terminal `isy init` left waiting: still waiting, given its key, or out of
 * the picture — never there, or the pairing had gone by the time the key was
 * made.
 */
type Handoff = "waiting" | "sent" | "off"

/**
 * The keys this account signs with.
 *
 * A key is what `isy init` binds a machine with, and it is the same grant the
 * cookie in this browser carries — so the browser's own session is in the list,
 * marked. The screen is built around the one fact that cannot be undone: the
 * token is shown once, by the response that creates it, because only its hash
 * is kept. Everything else here is a name and two dates.
 */
export function ApiKeysView({
  keys: initial,
  max,
  waitlisted,
  connect,
  now,
}: ApiKeysViewProps) {
  const router = useRouter()
  const [keys, setKeys] = useState(initial)
  const [name, setName] = useState("")
  const [status, setStatus] = useState<Status>("idle")
  const [error, setError] = useState<string | null>(null)
  /** The token just minted. Null once the reader dismisses it — it does not come back. */
  const [fresh, setFresh] = useState<{ token: string; key: ApiKey } | null>(null)
  /** Where the terminal that opened this page stands. `off` once it is out of it. */
  const [handoff, setHandoff] = useState<Handoff>(connect ? "waiting" : "off")

  /**
   * Whether the next key goes to the terminal or only to the screen.
   *
   * Only the first one does. A second key made on the same visit is a key for
   * somewhere else — the terminal already has what it was waiting for, and it
   * stopped asking the moment it got it.
   */
  const handingOver = connect !== null && handoff === "waiting"

  // What the plan limits is keys a machine signs with. This browser's own
  // session is a row in the same list (marked, because the screen offers to
  // revoke it) but the server does not count it — `routes/keys.ts` asks for
  // `kind: "cli"` — and counting it here left an account on a one-key plan
  // looking at a disabled form the moment it signed in.
  const issued = keys.filter((key) => key.kind === "cli").length
  const full = issued >= max

  const create = async () => {
    if (full || status === "working") return
    setStatus("working")
    setError(null)
    try {
      // Two doors to the same key (`routes/keys.ts:issueCliKey`). The pairing
      // one also hands it to the terminal, and refuses before minting anything
      // if that terminal is no longer there — so a dead code costs a click
      // rather than the one key the plan allows.
      const response = await fetch(
        handingOver
          ? `/api/v1/cli/pairings/${encodeURIComponent(connect)}/key`
          : "/api/v1/keys",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ name }),
        }
      )
      const body = (await response.json()) as {
        token?: string
        key?: ApiKey
        delivered?: boolean
        error?: string
      }
      if (!response.ok || !body.token || !body.key) {
        // The pairing is the only part that can be stale. Drop it and the form
        // below goes back to making keys to copy, which still works.
        if (handingOver) setHandoff("off")
        throw new Error(body.error ?? `the server answered ${response.status}`)
      }
      if (handingOver) setHandoff(body.delivered === true ? "sent" : "off")
      setFresh({ token: body.token, key: body.key })
      setKeys((current) => [body.key!, ...current])
      setName("")
      setStatus("idle")
      // The list is also rendered on the server; keep the two in step for the
      // next navigation, which would otherwise restore the page without it.
      router.refresh()
    } catch (cause) {
      setStatus("error")
      setError(cause instanceof Error ? cause.message : "the key could not be created")
    }
  }

  const revoke = async (key: ApiKey) => {
    setStatus("working")
    setError(null)
    try {
      const response = await fetch(`/api/v1/keys/${encodeURIComponent(key.id)}`, {
        method: "DELETE",
      })
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as { error?: string }
        throw new Error(body.error ?? `the server answered ${response.status}`)
      }

      // Revoking the key this browser signed in with is a sign-out: the cookie
      // came back cleared, so refreshing the page here would only bounce
      // through GitHub and hand out a new one. `replace` for the reason
      // `SignOut` uses it — this page now needs a sign-in, and Back should not
      // walk into it.
      if (key.current) {
        router.replace("/")
        return
      }

      setKeys((current) => current.filter((one) => one.id !== key.id))
      if (fresh?.key.id === key.id) setFresh(null)
      setStatus("idle")
      router.refresh()
    } catch (cause) {
      setStatus("error")
      setError(cause instanceof Error ? cause.message : "the key could not be revoked")
    }
  }

  return (
    <div className="flex min-h-full">
      <div className="min-w-0 flex-1 px-8 py-6">
        <div className="flex flex-col gap-6">
          {/* Fixed height, not the tallest child: the repository select stands
              on one of these two screens and not the other, and without it the
              page below would start a few pixels higher on the keys page. */}
          <header className="flex h-7 items-center justify-between">
            <h1 className="text-display font-semibold text-fg-strong">Settings</h1>
            <span
              role="status"
              aria-live="polite"
              className={cn(
                "text-meta",
                status === "error" ? "text-critical" : "text-fg-muted"
              )}
            >
              {status === "working" ? "Working…" : (error ?? "")}
            </span>
          </header>

          <div className="flex min-w-0 items-start gap-6">
            <SettingsNav
              active="api_keys"
              counts={{ api_keys: `${issued}/${max}` }}
            />

            <div className="flex min-w-0 max-w-160 flex-1 flex-col gap-4">
              {connect && (
                <ConnectPanel
                  code={connect}
                  state={handoff}
                  full={full}
                  max={max}
                />
              )}

              {waitlisted && (
                <div className="flex items-start gap-2.5 rounded-md border border-friction-border bg-friction-bg px-4 py-3">
                  <TriangleAlert
                    aria-hidden
                    className="mt-0.5 size-3.5 shrink-0 text-friction"
                  />
                  <p className="text-meta text-fg">
                    This account is on the waitlist. Set the machine up anyway —
                    the key works, and the sessions it signs wait on disk until
                    access opens.
                  </p>
                </div>
              )}

              <div className="flex items-start gap-2.5 rounded-md border border-[rgba(255,255,255,0.08)] bg-[rgba(255,255,255,0.02)] px-4 py-3">
                <KeyRound
                  aria-hidden
                  className="mt-0.5 size-3.5 shrink-0 text-[#8A9AB0]"
                />
                <p className="text-[12px] leading-[1.55] text-[rgba(255,255,255,0.6)]">
                  A key is what a machine signs with.{" "}
                  <code className="font-mono text-[12px] text-white">
                    npx isy init
                  </code>{" "}
                  on that machine opens this page and takes the key it makes
                  here straight back to the terminal that is waiting; nothing
                  needs to be typed there. The key is shown once, when it is
                  made — only its hash is stored, so a lost one is replaced
                  rather than recovered.
                </p>
              </div>

              {fresh && (
                <FreshKey
                  token={fresh.token}
                  delivered={handoff === "sent"}
                  onDismiss={() => setFresh(null)}
                />
              )}

              <section className="flex flex-col">
                <h2 className="eyebrow px-1 py-3 text-fg-muted">New key</h2>
                <form
                  className="flex items-center gap-2 px-1 pb-2"
                  onSubmit={(event) => {
                    event.preventDefault()
                    void create()
                  }}
                >
                  <input
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                    maxLength={64}
                    spellCheck={false}
                    aria-label="What to call this key"
                    placeholder="work laptop"
                    disabled={full}
                    className={cn(
                      "min-w-0 flex-1 rounded-sm border border-border-subtle bg-raised px-2.5 py-1.5",
                      "text-body text-fg placeholder:text-fg-faint",
                      "transition-[border-color] duration-fast ease-isy hover:border-border-default",
                      "disabled:cursor-not-allowed disabled:opacity-40"
                    )}
                  />
                  <button
                    type="submit"
                    disabled={full || status === "working"}
                    className={cn(
                      "h-8 shrink-0 cursor-pointer rounded-sm border border-border-subtle px-3 text-body text-fg",
                      "transition-[background-color,border-color,color] duration-fast ease-isy",
                      "hover:border-border-default hover:bg-hover hover:text-fg-strong",
                      "disabled:cursor-not-allowed disabled:opacity-40"
                    )}
                  >
                    {handingOver ? "Create key and connect" : "Create key"}
                  </button>
                </form>
                <p className="px-1 pb-2 text-meta text-fg-muted">
                  {full
                    ? `${max} keys are active already — revoke one to make room.`
                    : handingOver
                      ? "The name is for you. The key goes to the waiting terminal."
                      : "The name is for you. It is never sent anywhere but here."}
                </p>
              </section>

              <section className="flex flex-col">
                <h2 className="eyebrow px-1 py-3 text-fg-muted">Active keys</h2>
                {keys.length === 0 ? (
                  <p className="px-1 py-2 text-meta text-fg-muted">
                    No key is active. Nothing can upload a session under this
                    account until one is.
                  </p>
                ) : (
                  <ul className="flex flex-col">
                    {keys.map((key) => (
                      <KeyRow
                        key={key.id}
                        entry={key}
                        now={now}
                        busy={status === "working"}
                        onRevoke={() => void revoke(key)}
                      />
                    ))}
                  </ul>
                )}
              </section>
            </div>
          </div>
        </div>
      </div>

      <aside className="sticky top-0 flex h-fit w-[var(--layout-aside)] shrink-0 flex-col gap-6 self-start border-l border-border-default bg-canvas px-5 py-6">
        <section className="flex flex-col gap-2">
          <h2 className="eyebrow text-fg-muted">Connecting a machine</h2>
          <ol className="flex flex-col gap-2 text-meta text-fg-muted">
            <Step n={1}>
              Run{" "}
              <code className="font-mono text-code text-fg">npx isy init</code>{" "}
              in any repository on that machine. It opens this page with a code
              and holds the line.
            </Step>
            <Step n={2}>
              Create a key here. It goes back to that terminal, which stores it
              in{" "}
              <code className="font-mono text-code text-fg">
                ~/.isy/config.json
              </code>{" "}
              and installs the agent and post-commit hooks.
            </Step>
            <Step n={3}>
              Every session on that machine uploads under this account from then
              on. One key per machine keeps the list worth reading.
            </Step>
          </ol>
          <p className="text-meta text-fg-muted">
            A browser signed in somewhere else works too: the terminal keeps
            asking for the key to be pasted the whole time it waits.
          </p>
        </section>

        <Separator />

        <section className="flex flex-col gap-2">
          <h2 className="eyebrow text-fg-muted">Revoking</h2>
          <p className="text-meta text-fg-muted">
            A revoked key stops working at once, on every machine that holds it.
            Sessions already uploaded stay — the key is how they arrived, not
            what they belong to.
          </p>
          <p className="text-meta text-fg-muted">
            This browser signed in with a key too, and it is in the list. Revoke
            that one and you are signed out.
          </p>
        </section>
      </aside>
    </div>
  )
}

function Step({ n, children }: { n: number; children: React.ReactNode }) {
  return (
    <li className="flex gap-2">
      <span className="tabular shrink-0 font-mono text-meta text-fg-faint">
        {n}
      </span>
      <span className="min-w-0">{children}</span>
    </li>
  )
}

/**
 * The terminal that opened this page, and where it stands.
 *
 * It is above everything else for the reason it exists: a reader who arrived
 * here from `isy init` came to do one thing, and the rest of the screen — the
 * list, the plan, the revoking — is the answer to a different visit.
 *
 * The code is printed rather than hidden. It is not a secret and it is not the
 * connection: this page is reached by a link, and a link can be sent by
 * someone else, so the only thing that says this page belongs to that terminal
 * is the two of them showing the same eight characters.
 */
function ConnectPanel({
  code,
  state,
  full,
  max,
}: {
  code: string
  state: Handoff
  full: boolean
  max: number
}) {
  const tone =
    state === "sent"
      ? "border-ok-border bg-[rgba(255,255,255,0.02)]"
      : "border-border-default bg-raised"

  return (
    <section
      aria-live="polite"
      className={cn("flex flex-col gap-3 rounded-md border px-4 py-3.5", tone)}
    >
      <div className="flex items-start gap-2.5">
        {state === "sent" ? (
          <Check aria-hidden className="mt-0.5 size-3.5 shrink-0 text-ok" />
        ) : (
          <Terminal aria-hidden className="mt-0.5 size-3.5 shrink-0 text-fg-muted" />
        )}
        <div className="flex min-w-0 flex-col gap-1">
          <h2 className="text-body text-fg-strong">
            {state === "sent" ? "The machine is connected" : "Connect this machine"}
          </h2>
          <p className="text-meta text-fg-muted">
            {state === "sent" ? (
              <>
                The key is on its way to that terminal, which stores it and
                installs the hooks by itself. Nothing is left to type there —
                this page can be closed.
              </>
            ) : state === "off" ? (
              <>
                That terminal is no longer waiting — the code was used, or the
                ten minutes ran out. Make a key here and paste it into the
                terminal, or run{" "}
                <code className="font-mono text-code text-fg">npx isy init</code>{" "}
                again for a fresh code.
              </>
            ) : full ? (
              <>
                A terminal is waiting for a key, and this plan&apos;s{" "}
                {max === 1 ? "one key is" : `${max} keys are`} already out.
                Revoke one below and the next one made here goes straight to it.
              </>
            ) : (
              <>
                A terminal is waiting for a key. Create one below and it goes
                back there by itself — nothing to copy, nothing to type.
              </>
            )}
          </p>
        </div>
      </div>

      <div className="flex items-center gap-2 pl-6">
        <span className="eyebrow text-fg-muted">Code</span>
        <code className="tabular font-mono text-code text-fg-strong">{code}</code>
        <span className="min-w-0 text-meta text-fg-faint">
          {state === "waiting"
            ? "must match the one that terminal printed"
            : "the code that terminal printed"}
        </span>
      </div>
    </section>
  )
}

/**
 * The one time the token is on screen. It carries the command rather than only
 * the string, because the command is what the reader is about to go and run —
 * and a token pasted into the wrong half of it is a key spent for nothing.
 *
 * Shown even when the terminal already has it: the reader may want it for a
 * second machine, and this is the only moment it can be had.
 */
function FreshKey({
  token,
  delivered,
  onDismiss,
}: {
  token: string
  delivered: boolean
  onDismiss: () => void
}) {
  return (
    <section className="flex flex-col gap-3 rounded-md border border-friction-border bg-friction-bg px-4 py-3.5">
      <div className="flex items-start gap-2.5">
        <TriangleAlert aria-hidden className="mt-0.5 size-3.5 shrink-0 text-friction" />
        <p className="text-meta text-fg">
          {delivered
            ? "The terminal has it. Copy it too if you want it anywhere else — this is the only time it is shown, the server keeps its hash and nothing else."
            : "Copy it now. This is the only time it is shown — the server keeps its hash and nothing else."}
        </p>
      </div>

      <Field label="Key" value={token} />
      <Field label="Run on the machine" value={initCommand(token)} />

      <button
        type="button"
        onClick={onDismiss}
        className="cursor-pointer self-start text-meta text-fg-muted underline transition-[color] duration-fast ease-isy hover:text-fg"
      >
        I have it
      </button>
    </section>
  )
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="eyebrow text-fg-muted">{label}</span>
      <div className="flex items-center gap-2">
        <code className="min-w-0 flex-1 overflow-x-auto whitespace-pre rounded-sm border border-border-subtle bg-raised px-2.5 py-1.5 font-mono text-code text-fg-strong">
          {value}
        </code>
        <CopyButton text={value} label={label} />
      </div>
    </div>
  )
}

/**
 * `navigator.clipboard` exists only in a secure context, and `http://<host>` is
 * not one — the API is not merely refused there, it is absent, so the old call
 * threw on the property access and the button did nothing at all. That is the
 * worst possible answer on the one screen where the value cannot be shown
 * again: the reader clicks, sees nothing, and reloads the token away.
 */
async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    // The selection trick: deprecated, needs no permission and no HTTPS.
    const field = document.createElement("textarea")
    field.value = text
    field.setAttribute("readonly", "")
    field.style.position = "fixed"
    field.style.top = "-1000px"
    document.body.append(field)
    field.select()
    try {
      return document.execCommand("copy")
    } catch {
      return false
    } finally {
      field.remove()
    }
  }
}

function CopyButton({
  text,
  label,
  title,
  className,
}: {
  text: string
  label: string
  title?: string
  className?: string
}) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle")

  return (
    <button
      type="button"
      onClick={() => {
        void copyText(text).then((ok) => {
          setState(ok ? "copied" : "failed")
          setTimeout(() => setState("idle"), ok ? 1200 : 2500)
        })
      }}
      aria-label={`Copy ${label.toLowerCase()}`}
      title={title}
      className={cn(
        "inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-sm border border-border-subtle px-2.5",
        "font-mono text-meta text-fg-muted transition-[background-color,border-color,color] duration-fast ease-isy",
        "hover:border-border-default hover:bg-hover hover:text-fg-strong",
        state === "failed" && "border-critical text-critical",
        className
      )}
    >
      {state === "copied" ? (
        <Check aria-hidden className="size-3.5 text-ok" />
      ) : (
        <Copy aria-hidden className="size-3.5" />
      )}
      {state === "copied" ? "copied" : state === "failed" ? "select it by hand" : "copy"}
    </button>
  )
}

/**
 * One row. Revoking asks twice — the click that does it cannot be taken back,
 * and on the browser's own key it also ends the session reading the page.
 */
function KeyRow({
  entry,
  now,
  busy,
  onRevoke,
}: {
  entry: ApiKey
  now: number
  busy: boolean
  onRevoke: () => void
}) {
  const [confirming, setConfirming] = useState(false)

  return (
    <li className="flex items-center gap-3 border-b border-border-subtle px-1 py-3 last:border-b-0">
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex min-w-0 items-baseline gap-2">
          <span className="clamp-1 text-body text-fg">
            {entry.name ?? "Unnamed key"}
          </span>
          {entry.current && <Tag>this browser</Tag>}
          {!entry.current && entry.kind === "web" && <Tag>browser session</Tag>}
        </div>
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1 text-meta text-fg-muted">
          <span className="font-mono text-code text-fg-muted">
            {entry.preview ?? "isy_…"}
          </span>
          <span title={absolute(entry.createdAt)}>
            created {ago(entry.createdAt, now)}
          </span>
          <span title={entry.lastUsedAt ? absolute(entry.lastUsedAt) : undefined}>
            {entry.lastUsedAt ? `last used ${ago(entry.lastUsedAt, now)}` : "never used"}
          </span>
        </div>
      </div>

      {!confirming && entry.preview && (
        <CopyButton
          text={entry.preview}
          label="the visible part of this key"
          title="Copies the fragment shown here. The key itself is kept as a hash and cannot be read again."
          className="h-7"
        />
      )}

      {confirming ? (
        <div className="flex shrink-0 items-center gap-2">
          <span className="text-meta text-friction">
            {entry.current ? "Signs you out. Revoke?" : "Revoke?"}
          </span>
          <RowButton onClick={onRevoke} disabled={busy} tone="danger">
            Yes
          </RowButton>
          <RowButton onClick={() => setConfirming(false)}>Cancel</RowButton>
        </div>
      ) : (
        <RowButton onClick={() => setConfirming(true)} disabled={busy}>
          Revoke
        </RowButton>
      )}
    </li>
  )
}

function RowButton({
  onClick,
  disabled,
  tone = "plain",
  children,
}: {
  onClick: () => void
  disabled?: boolean
  tone?: "plain" | "danger"
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={cn(
        "h-7 shrink-0 cursor-pointer rounded-sm border border-border-subtle px-2.5 text-body",
        "transition-[background-color,border-color,color] duration-fast ease-isy",
        "hover:border-border-default hover:bg-hover",
        "disabled:cursor-not-allowed disabled:opacity-40",
        tone === "danger" ? "text-critical hover:text-critical" : "text-fg-muted hover:text-fg"
      )}
    >
      {children}
    </button>
  )
}

function Tag({ children }: { children: React.ReactNode }) {
  return (
    <span className="shrink-0 rounded-sm border border-border-subtle px-1 py-px text-meta text-fg-muted">
      {children}
    </span>
  )
}
