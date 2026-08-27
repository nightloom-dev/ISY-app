/**
 * The two enums the UI speaks that the pipeline does not. Kept in one place so
 * every endpoint answers with the same words: the gate and the prompts reason
 * in `low/medium/high` (§7.5) and must not learn about the front-end names.
 */
import type { Severity } from "./stage2.js";

/** FRONT-BACK D5. `low` is an assumption, not a small crisis. */
export type UiSeverity = "critical" | "friction" | "assumption";

const UI_SEVERITY: Record<Severity, UiSeverity> = {
  high: "critical",
  medium: "friction",
  low: "assumption",
};

export function uiSeverity(severity: Severity | string): UiSeverity {
  return UI_SEVERITY[severity as Severity] ?? "assumption";
}

/** FRONT-BACK D1. The client says `claude`, the design system says `claude-code`. */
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
