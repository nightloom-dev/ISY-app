import { claudeAgent } from "./claude.js";
import { kimiAgent } from "./kimi.js";
import type { Agent, AgentId, HookInput } from "./types.js";

export { claudeAgent } from "./claude.js";
export { kimiAgent } from "./kimi.js";
export type { Agent, AgentHook, AgentId, HookInput } from "./types.js";

export const AGENTS: Agent[] = [claudeAgent, kimiAgent];

export function agentById(id: AgentId): Agent {
  return id === "kimi" ? kimiAgent : claudeAgent;
}

export function isAgentId(value: string | undefined): value is AgentId {
  return value === "claude" || value === "kimi";
}

/**
 * Which CLI fired this hook. Kimi identifies itself in the payload; Claude Code
 * is the default, which keeps every existing install working untouched.
 */
export function detectAgent(hook: HookInput | undefined, override?: string): Agent {
  if (isAgentId(override)) return agentById(override);
  if (hook?.client_type?.startsWith("kimi")) return kimiAgent;
  return claudeAgent;
}

/** Agents actually installed on this machine — we never configure an absent CLI. */
export async function presentAgents(): Promise<Agent[]> {
  const present: Agent[] = [];
  for (const agent of AGENTS) if (await agent.present()) present.push(agent);
  return present;
}
