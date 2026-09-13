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
