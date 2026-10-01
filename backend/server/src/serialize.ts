/**
 * The two enums the UI speaks that the pipeline does not. Kept in one place so
 * every endpoint answers with the same words: the gate and the prompts reason
 * in `low/medium/high` and must not learn about the front-end names.
 */
import type { Severity } from "./stage2.js";

/** The front-end's severity names: `low` is an assumption, not a small crisis. */
export type UiSeverity = "critical" | "friction" | "assumption";

const UI_SEVERITY: Record<Severity, UiSeverity> = {
  high: "critical",
  medium: "friction",
  low: "assumption",
};

export function uiSeverity(severity: Severity | string): UiSeverity {
  return UI_SEVERITY[severity as Severity] ?? "assumption";
}

/**
 * What goes where a pull request's title does when the webhook carried none.
 * Not `#${prNumber}`: every component that shows a title already prints the
 * number beside it, so that fallback rendered the report header as `#1 #1`.
 * The number belongs to the components; the title slot says what it means.
 */
export const NO_PR_TITLE = "No Name Given";

export function uiPrTitle(title: string | null | undefined): string {
  return title && title.length > 0 ? title : NO_PR_TITLE;
}

/** The front-end's agent names: the client says `claude`, the UI `claude-code`. */
export type UiAgent = "claude-code" | "codex-cli" | "kimi-cli" | "gemini-cli" | "unknown";

const UI_AGENT: Record<string, UiAgent> = {
  claude: "claude-code",
  codex: "codex-cli",
  kimi: "kimi-cli",
};

/** `gemini-cli` exists in the design system and in no adapter — nothing maps to it yet. */
export function uiAgent(agent: string | null | undefined): UiAgent {
  return (agent ? UI_AGENT[agent] : undefined) ?? "unknown";
}

/** Claude's families, as its own names spell them. */
const CLAUDE_FAMILY: Record<string, string> = {
  opus: "Opus",
  sonnet: "Sonnet",
  haiku: "Haiku",
  fable: "Fable",
};

/**
 * A model id as a person says it: `claude-opus-5-5` is Opus 5.5, `kimi-k2.5` is
 * Kimi K2.5. The transcript records the id the API was called with, and a
 * report reader should not have to decode a date stamp to learn which model
 * did the work. An id nothing here recognises comes back as it is — a model
 * released after this table is still named, just not prettily.
 */
export function uiModel(id: string): string {
  // `[1m]` marks the long-context variant of a Claude model.
  const long = /\[1m\]$/i.test(id);
  const bare = id.replace(/\[1m\]$/i, "");
  const suffix = long ? " (1M)" : "";

  // claude-opus-5-5, claude-sonnet-4-20250514, claude-haiku-4-5-20251001
  const modern = /^claude-(opus|sonnet|haiku|fable)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?$/.exec(bare);
  if (modern) {
    const [, family, major, minor] = modern;
    return `${CLAUDE_FAMILY[family!]} ${major}${minor ? `.${minor}` : ""}${suffix}`;
  }
  // claude-3-5-sonnet-20241022, claude-3-opus-20240229
  const legacy = /^claude-(\d+)(?:-(\d{1,2}))?-(opus|sonnet|haiku)(?:-\d{8})?$/.exec(bare);
  if (legacy) {
    const [, major, minor, family] = legacy;
    return `${CLAUDE_FAMILY[family!]} ${major}${minor ? `.${minor}` : ""}${suffix}`;
  }

  const kimi = kimiName(bare);
  if (kimi) return kimi;
  const plan = /^kimi-for-coding(-highspeed)?$/i.exec(bare);
  if (plan) return `Kimi For Coding${plan[1] ? " HighSpeed" : ""}`;

  return id;
}

/** What Kimi's ids say after the version, in Moonshot's own words: `-code-highspeed` is Code HighSpeed. */
const KIMI_WORDS: Record<string, string> = {
  code: "Code",
  thinking: "Thinking",
  instruct: "Instruct",
  turbo: "Turbo",
  preview: "Preview",
  highspeed: "HighSpeed",
  fast: "Fast",
  flex: "Flex",
  eco: "Eco",
  nitro: "Nitro",
  free: "Free",
};

/**
 * Kimi, as Moonshot and the gateways that resell it spell the id: `kimi-k2.7-code`,
 * the same version as `kimi-k2-7-code`, `kimi-k2p7-code` or `kimi-k2_7-code`, a
 * dated release (`kimi-k2-0905-preview`, Kimi K2 0905 Preview), behind a
 * vendor path (`moonshotai/kimi-k2.6`), and on Kimi Code's own plan a bare `k3`.
 * A bare `k` is read no further than that plan's shapes: `k2-think` is another
 * lab's model. A word this table does not know leaves the id as it is.
 */
function kimiName(id: string): string | undefined {
  const name = id.slice(id.lastIndexOf("/") + 1);
  const head =
    /^kimi-k(\d+)(?:[.p_-](\d{1,2})(?!\d))?/i.exec(name) ?? /^k(\d+)(?:\.(\d{1,2}))?(?=$|-\d+k$)/i.exec(name);
  if (!head) return undefined;

  let label = `Kimi K${head[1]}${head[2] ? `.${head[2]}` : ""}`;
  for (const part of name.slice(head[0].length).split(/[-:]/).filter(Boolean)) {
    const word = KIMI_WORDS[part.toLowerCase()];
    if (word) label += ` ${word}`;
    else if (/^\d{4}$/.test(part)) label += ` ${part}`;
    else if (/^\d+k$/i.test(part)) label += `-${part.toUpperCase()}`;
    else return undefined;
  }
  return label;
}
