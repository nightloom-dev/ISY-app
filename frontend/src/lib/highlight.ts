import { bundledLanguages, getSingletonHighlighter } from "shiki"
import type { BundledLanguage, Highlighter } from "shiki"

import type {
  CodeBlockData,
  CodeToken,
  TranscriptMessageData,
  UnifiedDiffData,
} from "@/lib/isy"

/**
 * Syntax highlighting for the diffs in the drawer, done on the server.
 *
 * Shiki carries a TextMate grammar per language; shipping that to the browser
 * would cost megabytes for a panel most readers never open. The report page is
 * a server component, so the tokens are computed before the transcript crosses
 * into `ReportView` and the client bundle stays as it was.
 *
 * COMPONENTS §I left this out of the MVP. Only the diff has it: the rest of a
 * transcript is prose and tool output, not code.
 */

/**
 * The palette is GitHub's dark, which the design system already borrows from —
 * `--color-diff-meta` is GitHub's blue. A hand-written theme would be one more
 * thing to keep in step with `globals.css` for no visible gain.
 */
const THEME = "github-dark-default"

/**
 * Extension to Shiki language id. Anything missing renders unhighlighted, which
 * is the state every diff was in before this file existed — a language nobody
 * writes is not worth a wrong grammar.
 */
const LANGS: Record<string, string> = {
  ts: "typescript",
  tsx: "tsx",
  mts: "typescript",
  cts: "typescript",
  js: "javascript",
  jsx: "jsx",
  mjs: "javascript",
  cjs: "javascript",
  py: "python",
  pyi: "python",
  rb: "ruby",
  go: "go",
  rs: "rust",
  java: "java",
  kt: "kotlin",
  swift: "swift",
  c: "c",
  h: "c",
  cc: "cpp",
  cpp: "cpp",
  hpp: "cpp",
  cs: "csharp",
  php: "php",
  sh: "shellscript",
  bash: "shellscript",
  zsh: "shellscript",
  sql: "sql",
  json: "json",
  jsonc: "jsonc",
  yml: "yaml",
  yaml: "yaml",
  toml: "toml",
  xml: "xml",
  html: "html",
  css: "css",
  scss: "scss",
  md: "markdown",
  mdx: "mdx",
  vue: "vue",
  svelte: "svelte",
  lua: "lua",
  dart: "dart",
  scala: "scala",
  ex: "elixir",
  exs: "elixir",
  tf: "hcl",
  prisma: "prisma",
  graphql: "graphql",
  gql: "graphql",
  dockerfile: "docker",
}

function langOf(file: string): BundledLanguage | undefined {
  const name = file.slice(file.lastIndexOf("/") + 1).toLowerCase()
  if (name === "dockerfile") return "docker"
  const ext = name.slice(name.lastIndexOf(".") + 1)
  const lang = LANGS[ext]
  return lang && lang in bundledLanguages ? (lang as BundledLanguage) : undefined
}

/** Grammars are pulled in as they are first needed, not all of them up front. */
async function highlighterFor(lang: BundledLanguage): Promise<Highlighter> {
  const highlighter = await getSingletonHighlighter({ themes: [THEME], langs: [] })
  if (!highlighter.getLoadedLanguages().includes(lang)) {
    await highlighter.loadLanguage(lang)
  }
  return highlighter
}

/**
 * The two sides of the diff, rebuilt so each is tokenized as a block of code.
 *
 * Line by line would be cheaper and wrong: a grammar carries state across
 * lines, and a docstring or a block comment tokenized alone reads as neither.
 * Hunks still butt against each other at the seams — the lines between them
 * were never in the transcript to begin with.
 */
function sides(diff: UnifiedDiffData): {
  old: string[]
  next: string[]
  at: Array<{ side: "old" | "next"; row: number } | undefined>
} {
  const old: string[] = []
  const next: string[] = []
  const at: Array<{ side: "old" | "next"; row: number } | undefined> = []

  for (const line of diff.lines) {
    switch (line.kind) {
      case "del":
        at.push({ side: "old", row: old.length })
        old.push(line.text)
        break
      case "add":
        at.push({ side: "next", row: next.length })
        next.push(line.text)
        break
      case "context":
        at.push({ side: "next", row: next.length })
        old.push(line.text)
        next.push(line.text)
        break
      default:
        // A hunk header is ours, not the file's.
        at.push(undefined)
    }
  }

  return { old, next, at }
}

/**
 * A tokenizer bound to one file's grammar, or nothing when the page has none.
 *
 * Takes whole blocks rather than single lines: a grammar carries state across
 * lines, and a docstring or a block comment tokenized alone reads as neither.
 */
async function tokenizerFor(
  file: string
): Promise<((lines: string[]) => CodeToken[][]) | undefined> {
  const lang = langOf(file)
  if (!lang) return undefined

  let highlighter: Highlighter
  try {
    highlighter = await highlighterFor(lang)
  } catch {
    // A grammar that fails to load costs the colour, not the code.
    return undefined
  }

  // Shiki spells the theme's own foreground in a different case than it spells
  // the tokens', so the two only match once both are folded.
  const fg = highlighter.getTheme(THEME).fg.toLowerCase()
  return (lines) =>
    lines.length === 0
      ? []
      : highlighter
          .codeToTokensBase(lines.join("\n"), { lang, theme: THEME })
          .map((row) =>
            row.map((token) =>
              // Plain text keeps the page's own foreground: the theme's is
              // brighter than `--color-fg` and would make every diff shout.
              token.color && token.color.toLowerCase() !== fg
                ? { text: token.content, color: token.color }
                : { text: token.content }
            )
          )
}

async function highlightDiff(diff: UnifiedDiffData): Promise<UnifiedDiffData> {
  const tokenize = await tokenizerFor(diff.file)
  if (!tokenize) return diff

  const { old, next, at } = sides(diff)
  const rows = { old: tokenize(old), next: tokenize(next) }

  return {
    ...diff,
    lines: diff.lines.map((line, i) => {
      const place = at[i]
      const tokens = place && rows[place.side][place.row]
      return tokens ? { ...line, tokens } : line
    }),
  }
}

async function highlightCode(code: CodeBlockData): Promise<CodeBlockData> {
  const tokenize = await tokenizerFor(code.file)
  if (!tokenize) return code

  const rows = tokenize(code.lines.map((line) => line.text))
  return {
    ...code,
    lines: code.lines.map((line, i) => (rows[i] ? { ...line, tokens: rows[i] } : line)),
  }
}

/**
 * Every diff and every read in the transcript, tokenized. Everything else is
 * passed through: the rest of a transcript is prose and tool output, not code.
 */
export async function highlightTranscript(
  messages: TranscriptMessageData[]
): Promise<TranscriptMessageData[]> {
  const out: TranscriptMessageData[] = []
  for (const message of messages) {
    out.push({
      ...message,
      ...(message.diff ? { diff: await highlightDiff(message.diff) } : {}),
      ...(message.code ? { code: await highlightCode(message.code) } : {}),
    })
  }
  return out
}
