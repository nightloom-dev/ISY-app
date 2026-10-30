import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import test from "node:test"
import { renderToStaticMarkup } from "react-dom/server"

import { DOCS } from "../app/(site)/docs/content"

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
