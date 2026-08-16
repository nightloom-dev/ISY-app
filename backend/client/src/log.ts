import { appendFileSync, mkdirSync } from "node:fs";
import { isyHome, logPath } from "./paths.js";

export function logLine(message: string): void {
  try {
    mkdirSync(isyHome(), { recursive: true, mode: 0o700 });
    appendFileSync(logPath(), `${new Date().toISOString()} ${message}\n`, { mode: 0o600 });
  } catch {
    return;
  }
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}
