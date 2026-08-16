#!/usr/bin/env node
import { parseArgs } from "node:util";
import { runStatus } from "./commands/status.js";
import { errorMessage, logLine } from "./log.js";

const COMMANDS = new Set(["init", "status", "upload", "logout", "analyze"]);
const USAGE = "Usage: isy <init|status|upload|logout|analyze> [--silent] [--json]";

const silentRequested = process.argv.includes("--silent");

function fail(message: string, silent: boolean): never {
  logLine(message);
  if (!silent) console.error(`isy: ${message}`);
  process.exit(silent ? 0 : 1);
}

function parse() {
  try {
    return parseArgs({
      allowPositionals: true,
      options: {
        silent: { type: "boolean", default: false },
        json: { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
      },
    });
  } catch (error) {
    fail(errorMessage(error), silentRequested);
  }
}

async function run(command: string, values: { json: boolean }): Promise<void> {
  if (command === "status") {
    await runStatus({ json: values.json }, process.cwd());
    return;
  }
  throw new Error("not implemented yet");
}

const { values, positionals } = parse();
const silent = values.silent;
const command = positionals[0] ?? "status";

if (values.help) {
  console.log(USAGE);
  process.exit(0);
}

if (!COMMANDS.has(command)) {
  fail(`unknown command '${command}'. ${USAGE}`, silent);
}

try {
  await run(command, values);
} catch (error) {
  fail(`${command}: ${errorMessage(error)}`, silent);
}
