import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import test from "node:test"
import { renderToStaticMarkup } from "react-dom/server"

import { DOCS } from "../app/(site)/docs/content"
import PrivacyPage from "../app/(site)/privacy/page"
import { GITHUB_APP_URL } from "./routes"

/** The text between each `open` and the first `close` after it. */
function between(text: string, open: string, close: string): string[] {
  return text
    .split(open)
    .slice(1)
    .map((part) => part.slice(0, part.indexOf(close)))
}

/** Only a global install puts the bare name on PATH, and the docs lead with npx. */
function bareCommands(lines: string[]): string[] {
  return lines.filter((line) => line === "isy" || line.startsWith("isy "))
}

test("every command /docs shows or copies runs without a global install", () => {
  const html = DOCS.flatMap((doc) =>
    doc.sections.map((section) => renderToStaticMarkup(section.body))
  ).join("")

  const copied = between(html, 'aria-label="Copy ', '"')
  const shown = between(html, "<pre", "</pre>").flatMap((block) =>
    block.slice(block.indexOf(">") + 1).split("\n")
  )

  assert.ok(copied.length > 0, "no copy buttons rendered")
  assert.ok(shown.length > 0, "no snippets rendered")
  assert.deepEqual(bareCommands([...copied, ...shown]), [])
})

test("every command the README shows runs without a global install", async () => {
  const readme = await readFile(new URL("../../../README.md", import.meta.url), "utf8")
  // Odd parts of a split on the fence are what lies inside one.
  const fenced = readme.split("```").filter((_, index) => index % 2 === 1)

  assert.deepEqual(bareCommands(fenced.flatMap((block) => block.split("\n"))), [])
})

/** Each section of a /docs page, by id, as it renders. */
function rendered(slug: string): Map<string, string> {
  const doc = DOCS.find((entry) => entry.slug === slug)
  assert.ok(doc, `no /docs page at "${slug}"`)
  return new Map(doc.sections.map((section) => [section.id, renderToStaticMarkup(section.body)]))
}

const APP_LINK = `href="${GITHUB_APP_URL}"`

test("the Quickstart goes on from the CLI to the App and on to a pull request", () => {
  const sections = rendered("")
  const ids = [...sections.keys()]

  assert.ok(sections.get("app")?.includes(APP_LINK), "no App install link in the Quickstart")
  assert.ok(ids.indexOf("app") > ids.indexOf("init"), "the App step comes before the CLI is set up")
  assert.ok(
    sections.get(ids[ids.length - 1])?.includes('href="/docs/first-pr"'),
    "the Quickstart does not end at the pull request"
  )
})

test("the pages that say the App is needed let the reader install it", () => {
  // `isy init` prints the first of these, so the link has to open that page.
  assert.ok(rendered("github-app").get("install")?.includes(APP_LINK))
  assert.ok(rendered("first-pr").get("order")?.includes(APP_LINK))
  assert.ok(rendered("troubleshooting").get("silence")?.includes(APP_LINK))
})

test("the README's quick start links the App", async () => {
  const readme = await readFile(new URL("../../../README.md", import.meta.url), "utf8")
  const quickStart = readme.slice(readme.indexOf("## Quick start"), readme.indexOf("## Supported CLIs"))

  assert.ok(quickStart.includes(`(${GITHUB_APP_URL})`))
})

test("the README does not read silence as a clean pull request", async () => {
  const readme = await readFile(new URL("../../../README.md", import.meta.url), "utf8")
  const intro = readme.slice(0, readme.indexOf("## How it works"))

  // Silence is also what a repository without the App looks like.
  assert.ok(intro.includes("short summary"), intro)
})

test("what only the next CLI cuts is promised from that version, on both pages", () => {
  const docs = DOCS.flatMap((doc) =>
    doc.sections.map((section) => renderToStaticMarkup(section.body))
  ).join("")
  const privacy = renderToStaticMarkup(PrivacyPage())

  // The published 1.0.5 keeps each of these in the upload, so a row saying it in the
  // present tense would be false for everyone who has not updated.
  for (const [page, html, terms] of [
    ["/privacy", privacy, ["Cookie header", "sshpass", "SMTP_PASS", "DB_PWD", "DB_PASSWORD_PROD", "SECRET_VALUE", "GITHUB_TOKEN_2", "tokenValue=", "accessToken2", "accessToken=&quot;", "accessToken: &quot;", "--token-prod", "prod.env", "--env-file", "sed -i", "is removed from the whole session"]],
    ["/docs", docs, ["Cookie header", "passed on a command line", "SMTP_PASS", "DB_PWD", "DB_PASSWORD_PROD", "SECRET_VALUE", "GITHUB_TOKEN_2", "tokenValue=", "accessToken: &quot;", "prod.env", "is removed from the whole session"]],
  ] as const) {
    for (const term of terms) {
      const at = html.indexOf(term)
      assert.ok(at >= 0, `${page} no longer says ${term}`)
      const from = html.lastIndexOf("From CLI 1.0.6", at)
      assert.ok(from >= 0 && !html.slice(from, at).includes("</"), `${page} promises ${term} of every CLI`)
    }
  }

  // Cut from the output on the way up, it can no longer be learned on the way back.
  assert.match(privacy, /a value an older CLI cut from a dotenv read but left quoted elsewhere[^<]*stays/)
  for (const html of [privacy, docs]) {
    // A name that goes on past the word keeps its value on 1.0.5, and many of them on the next client too.
    assert.doesNotMatch(html, /name that holds|any password, secret, token/)
    assert.match(html, /a name that ends in password, passwd, secret, token, api_key, private_key or access_key/)
    assert.match(html, /only &quot;accessToken&quot;: &quot;…&quot; and accessToken=… count/)
    // Neither 1.0.5 nor the next client cuts these spellings, however generated the value looks.
    assert.match(html, /On every client[^<]*accessToken:…[^<]*accessToken = …[^<]*stay/)
    assert.match(html, /On every client[^<]*PASSWORD_HASH[^<]*TOKEN_COUNT[^<]*PASSWORD_PROD_OLD/)
    // Only on a value that looks generated does the next client cut this one.
    assert.match(html, /From CLI 1.0.6[^<]*Token, Secret or Password[^<]*looks generated/)
    // The shell's own: a bare `pwd` is kept by every client, on purpose.
    assert.match(html, /From CLI 1.0.6[^<]*pwd and PWD with no word in front stay/)
  }
})

test("the docs name what counts as an edit, not any shell command that writes", () => {
  const silence = rendered("troubleshooting").get("silence") ?? ""
  assert.ok(!silence.includes("A shell command that writes a file counts"), "formatters and scripts do not")
  assert.match(silence, /a redirect, sed -i, tee, cp, mv or git apply count/)
  assert.match(silence, /A formatter, generator or script counts only if the session then runs git commit itself/)
  assert.match(silence, /a merge, a pull or a make target does not/)
})
