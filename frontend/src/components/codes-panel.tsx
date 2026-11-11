"use client"

import { Check, Copy } from "lucide-react"
import { useState } from "react"
import { useRouter } from "next/navigation"

import type { AccountData } from "@/lib/isy"
import { cn } from "@/lib/utils"

/**
 * Two halves of one fact: a code this account can type in, and the code it
 * hands to other people.
 *
 * They share a block because they share a table and a unit - everything either
 * one is worth is denominated in analyses, the same number the meter above
 * counts down (`backend/server/src/codes.ts`). Splitting them would put the
 * same word, credits, in two places on one screen.
 *
 * The reward for an invitation is deliberately not paid at sign-up, and the
 * copy says so: a GitHub account costs nothing to make, and an analysis that
 * called a model does not.
 */

type Status = "idle" | "working"

export function CodesPanel({ referral }: { referral: AccountData["referral"] }) {
  const router = useRouter()
  const [code, setCode] = useState("")
  const [status, setStatus] = useState<Status>("idle")
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)

  const redeem = async () => {
    if (status === "working" || code.trim() === "") return
    setStatus("working")
    setError(null)
    setDone(null)
    try {
      const response = await fetch("/api/v1/codes/redeem", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ code }),
      })
      const body = (await response.json()) as {
        award?: { grant: string; credits?: number; plan?: string; until?: string }
        error?: string
      }
      if (!response.ok || !body.award) {
        throw new Error(body.error ?? `the server answered ${response.status}`)
      }
      setDone(
        body.award.grant === "credits"
          ? `${body.award.credits} credits added.`
          : `${body.award.plan} until ${body.award.until?.slice(0, 10)}.`
      )
      setCode("")
      // The counters on this page are rendered on the server; the plan and the
      // balance both just moved.
      router.refresh()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "that code could not be redeemed")
    }
    setStatus("idle")
  }

  return (
    <>
      <h2 className="eyebrow text-fg-muted">Codes &amp; referrals</h2>

      <form
        className="flex items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          void redeem()
        }}
      >
        <input
          value={code}
          onChange={(event) => setCode(event.target.value)}
          maxLength={32}
          spellCheck={false}
          autoCapitalize="characters"
          aria-label="Redeem a code"
          placeholder="LAUNCH-2026"
          className={cn(
            "min-w-0 flex-1 rounded-sm border border-border-subtle bg-raised px-2.5 py-1.5",
            "font-mono text-code uppercase text-fg placeholder:normal-case placeholder:text-fg-faint",
            "transition-[border-color] duration-fast ease-isy hover:border-border-default"
          )}
        />
        <button
          type="submit"
          disabled={status === "working" || code.trim() === ""}
          className={cn(
            "h-8 shrink-0 cursor-pointer rounded-sm border border-border-subtle px-3 text-body text-fg",
            "transition-[background-color,border-color,color] duration-fast ease-isy",
            "hover:border-border-default hover:bg-hover hover:text-fg-strong",
            "disabled:cursor-not-allowed disabled:opacity-40"
          )}
        >
          {status === "working" ? "Redeeming…" : "Redeem"}
        </button>
      </form>

      {error && (
        <p role="alert" className="text-meta text-critical">
          {error}
        </p>
      )}
      {done && <p className="text-meta text-ok">{done}</p>}

      <div className="flex flex-col gap-2 border-t border-border-subtle pt-4">
        <div className="flex items-center gap-2">
          <p className="text-meta text-fg-muted">Your referral link</p>
          <span className="flex-1" />
          <p className="tabular font-mono text-code text-fg-muted">
            {referral.invited} invited
            <span aria-hidden className="px-1.5 text-fg-faint">
              ·
            </span>
            {referral.earned} credits earned
          </p>
        </div>

        <ShareLine text={referral.url ?? referral.code} />

        <p className="text-meta text-fg-faint">
          They get {referral.signupCredits} credits for signing up on your link.
          You get {Math.round(referral.share * 100)}% of everything they ever pay
          - subscriptions and credit packs, every time, paid to you as credits.
        </p>
      </div>
    </>
  )
}

/** The link, wide and selectable, with the one control that matters beside it. */
function ShareLine({ text }: { text: string }) {
  const [copied, setCopied] = useState(false)

  return (
    <div className="flex items-center gap-2 rounded-sm border border-border-subtle bg-raised px-2.5 py-1.5">
      <code className="min-w-0 flex-1 overflow-x-auto whitespace-pre font-mono text-code text-fg">
        {text}
      </code>
      <button
        type="button"
        aria-label="Copy the referral link"
        onClick={() => {
          void navigator.clipboard.writeText(text).then(() => {
            setCopied(true)
            setTimeout(() => setCopied(false), 1200)
          })
        }}
        className={cn(
          "inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-sm px-1.5 py-1",
          "text-meta text-fg-muted transition-colors duration-fast ease-isy hover:text-fg-strong"
        )}
      >
        {copied ? <Check className="size-3.5 text-ok" /> : <Copy className="size-3.5" />}
        {copied ? "copied" : "copy"}
      </button>
    </div>
  )
}
