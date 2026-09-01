import assert from "node:assert/strict"
import test from "node:test"

import { parseBlocks, parseInline } from "./markdown"

test("inline code wins over emphasis inside it", () => {
  assert.deepEqual(parseInline("read `a**b**c` twice"), [
    { kind: "text", text: "read " },
    { kind: "code", text: "a**b**c" },
    { kind: "text", text: " twice" },
  ])
})

test("bold is a span, a lone asterisk is text", () => {
  assert.deepEqual(parseInline("**done** * left"), [
    { kind: "bold", text: "done" },
    { kind: "text", text: " * left" },
  ])
})

test("plain text comes back as one span", () => {
  assert.deepEqual(parseInline("nothing here"), [{ kind: "text", text: "nothing here" }])
})

test("headings, lists and paragraphs split apart", () => {
  assert.deepEqual(parseBlocks("## What\ntext\nmore\n\n- one\n- two\n\n1. first"), [
    { kind: "heading", text: "What" },
    { kind: "para", lines: ["text", "more"] },
    { kind: "list", ordered: false, items: [{ text: "one" }, { text: "two" }] },
    { kind: "list", ordered: true, items: [{ text: "first" }] },
  ])
})

test("a bullet does not continue an ordered list", () => {
  assert.deepEqual(parseBlocks("1. first\n- one"), [
    { kind: "list", ordered: true, items: [{ text: "first" }] },
    { kind: "list", ordered: false, items: [{ text: "one" }] },
  ])
})

test("a fence holds markup verbatim and survives being cut", () => {
  assert.deepEqual(parseBlocks("```ts\n## not a heading\n```\nafter"), [
    { kind: "code", lines: ["## not a heading"] },
    { kind: "para", lines: ["after"] },
  ])
  assert.deepEqual(parseBlocks("```\nconst a = 1\n- not a bullet"), [
    { kind: "code", lines: ["const a = 1", "- not a bullet"] },
  ])
})

test("task items carry their box, and only they do", () => {
  assert.deepEqual(parseBlocks("- [x] done\n- [ ] open\n- plain"), [
    {
      kind: "list",
      ordered: false,
      items: [
        { text: "done", checked: true },
        { text: "open", checked: false },
        { text: "plain" },
      ],
    },
  ])
})

test("a bracket that is not a box stays text", () => {
  assert.deepEqual(parseBlocks("- [see] the docs"), [
    { kind: "list", ordered: false, items: [{ text: "[see] the docs" }] },
  ])
})
