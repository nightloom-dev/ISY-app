/**
 * Markdown as the models actually write it, and nothing else.
 *
 * Signal bodies and agent prose both arrive as markdown - the one place it
 * renders by itself is the PR comment, and the notes are written for it. On the
 * page they used to land as literal `backticks` and `##`. This is the smallest
 * parser that fixes that: a line-level pass for blocks, one regex for the spans
 * inside them. Anything it does not know stays as text, which is the state the
 * whole string was in before.
 *
 * It answers with data, and `components/markdown.tsx` turns that into React
 * nodes - never an HTML string, so a transcript cannot smuggle markup into the
 * page. The cost is a fixed vocabulary: tables, nested lists and links are not
 * in it. When one of them shows up in a real session, lex the markdown on the
 * server instead, in `pr/[id]/transcript/route.ts`, where Shiki already runs.
 */

export type Span = { kind: "text" | "code" | "bold"; text: string }

/**
 * Code first, so `**` inside backticks is code and not emphasis. Italics are
 * left out on purpose: `_` is a word character in half the identifiers a note
 * names, and a lone `*` starts a bullet more often than it emphasises anything.
 */
const INLINE = /`([^`]+)`|\*\*([^*]+)\*\*/g

/** One line of markdown: `code`, **bold**, and the text between them. */
export function parseInline(text: string): Span[] {
  const spans: Span[] = []
  let at = 0

  for (const match of text.matchAll(INLINE)) {
    const start = match.index ?? 0
    if (start > at) spans.push({ kind: "text", text: text.slice(at, start) })
    spans.push(
      match[1] !== undefined
        ? { kind: "code", text: match[1] }
        : { kind: "bold", text: match[2] },
    )
    at = start + match[0].length
  }

  if (at < text.length) spans.push({ kind: "text", text: text.slice(at) })
  return spans
}

/** `checked` is set only on a task item - `- [ ]` or `- [x]`. */
export type Item = { text: string; checked?: boolean }

export type Block =
  | { kind: "para"; lines: string[] }
  | { kind: "heading"; text: string }
  | { kind: "list"; ordered: boolean; items: Item[] }
  | { kind: "code"; lines: string[] }

const HEADING = /^#{1,6}\s+(.*)$/
const BULLET = /^\s*[-*+]\s+(.*)$/
const ORDERED = /^\s*\d+[.)]\s+(.*)$/
const FENCE = /^\s*```/
/** A GFM task item, on a list line whose marker is already off. */
const TASK = /^\[([ xX])\]\s+(.*)$/

function item(text: string): Item {
  const task = text.match(TASK)
  if (!task) return { text }
  return { text: task[2], checked: task[1] !== " " }
}

export function parseBlocks(text: string): Block[] {
  const blocks: Block[] = []
  let open: Block | undefined

  const push = (block: Block) => {
    blocks.push(block)
    open = block
  }

  for (const line of text.split("\n")) {
    // A fence runs until it is closed or the message ends: `report-view.ts`
    // clips prose at MAX_CONTENT, which can cut one in half.
    if (open?.kind === "code") {
      if (FENCE.test(line)) open = undefined
      else open.lines.push(line)
      continue
    }
    if (FENCE.test(line)) {
      push({ kind: "code", lines: [] })
      continue
    }

    const heading = line.match(HEADING)
    if (heading) {
      blocks.push({ kind: "heading", text: heading[1] })
      open = undefined
      continue
    }

    const bullet = line.match(BULLET)
    const listed = bullet ?? line.match(ORDERED)
    if (listed) {
      const ordered = !bullet
      const next = item(listed[1])
      if (open?.kind === "list" && open.ordered === ordered) open.items.push(next)
      else push({ kind: "list", ordered, items: [next] })
      continue
    }

    if (!line.trim()) {
      open = undefined
      continue
    }

    if (open?.kind === "para") open.lines.push(line)
    else push({ kind: "para", lines: [line] })
  }

  return blocks
}
