import assert from "node:assert/strict"
import test from "node:test"

import { cn } from "./utils"

test("cn keeps a size and a colour that are both spelled text-*", () => {
  // Both scales, against both the product and the landing colour tokens.
  assert.equal(cn("text-body text-fg-strong"), "text-body text-fg-strong")
  assert.equal(cn("text-code text-fg"), "text-code text-fg")
  assert.equal(cn("text-meta text-fg-muted"), "text-meta text-fg-muted")
  assert.equal(cn("text-l-caption text-fg-muted"), "text-l-caption text-fg-muted")
  assert.equal(cn("text-l-h2 text-gh-accent"), "text-l-h2 text-gh-accent")
})

test("cn still resolves a real conflict within one scale", () => {
  assert.equal(cn("text-body text-meta"), "text-meta")
  assert.equal(cn("text-l-h2-sm text-l-hero"), "text-l-hero")
  assert.equal(cn("text-fg-muted text-fg-strong"), "text-fg-strong")
})

test("cn leaves the utilities that only look like text-*", () => {
  assert.equal(cn("text-balance text-center text-body"), "text-balance text-center text-body")
})

test("cn resolves a conflict on the landing spacing scale", () => {
  // The override a caller passes must win, whatever order Tailwind emits.
  assert.equal(cn("mb-l-block", "mb-l-stack-lg"), "mb-l-stack-lg")
  assert.equal(cn("gap-l-stack", "gap-l-gutter"), "gap-l-gutter")
  assert.equal(cn("py-l-block", "py-12"), "py-12")
  // Different sides and different properties are not the same conflict.
  assert.equal(cn("mb-l-block mt-l-stack"), "mb-l-block mt-l-stack")
  assert.equal(cn("px-l-gutter gap-l-gutter"), "px-l-gutter gap-l-gutter")
})
