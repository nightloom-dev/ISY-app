#!/usr/bin/env node
import { parseArgs } from "node:util";

const COMMANDS = ["init", "status", "upload", "logout", "analyze"];

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    silent: { type: "boolean", default: false },
    json: { type: "boolean", default: false },
    stage: { type: "string" },
    help: { type: "boolean", short: "h" },
  },
});

const command = positionals[0] ?? "status";

if (values.help || !COMMANDS.includes(command)) {
  console.error("Usage: isy <init|status|upload|logout|analyze> [--silent] [--json] [--stage <0|1|2>]");
  process.exit(1);
}

if (!values.silent) {
  console.log(`isy: command '${command}' not implemented yet`);
}
process.exit(0);
