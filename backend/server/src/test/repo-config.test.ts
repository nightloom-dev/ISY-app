import assert from "node:assert/strict";
import { test } from "node:test";
import type { Candidate } from "isy/types";
import { DEFAULT_THRESHOLDS } from "../gate.js";
import {
  DEFAULT_CONFIG,
  NO_SETTINGS,
  candidateAllowed,
  combineUserSettings,
  narrow,
  parseRepoConfig,
  parseUserSettings,
  pathIgnored,
  serializeRepoConfig,
  serializeUserSettings,
  signalAllowed,
} from "../repo-config.js";
import type { RepoConfig } from "../repo-config.js";
import type { Signal } from "../stage2.js";

function signal(overrides: Partial<Signal> = {}): Signal {
  return {
    category: "unverified_fix",
    severity: "high",
    confidence: 0.8,
    title: "t",
    body: "b",
    files: ["src/queue.ts"],
    diffLine: null,
    anchor: null,
    survivedToDiff: true,
    ...overrides,
  } as Signal;
}

function candidate(overrides: Partial<Candidate> = {}): Candidate {
  return {
    category: "unverified_fix",
    recordIndex: 3,
    weight: 1,
    detail: "d",
    ...overrides,
  } as Candidate;
}

test("a repository with no config, or an unreadable one, runs on the defaults", () => {
  assert.deepEqual(parseRepoConfig(""), DEFAULT_CONFIG);
  assert.deepEqual(parseRepoConfig("categories: [\n"), DEFAULT_CONFIG);
  // A scalar document is valid YAML and still not a config.
  assert.deepEqual(parseRepoConfig("just a string"), DEFAULT_CONFIG);
});

test("disabled is only the literal true, never a stray truthy value", () => {
  assert.equal(parseRepoConfig("disabled: true").disabled, true);
  assert.equal(parseRepoConfig("disabled: false").disabled, false);
  assert.equal(parseRepoConfig('disabled: "yes"').disabled, false);
});

test("categories keep the known names and drop the typos", () => {
  const config = parseRepoConfig(`
categories:
  - known_gap
  - destructive_command
  - nonsense_category
`);

  assert.deepEqual([...(config.categories ?? [])], ["known_gap", "destructive_command"]);
  assert.ok(signalAllowed(signal({ category: "known_gap" }), config));
  assert.ok(!signalAllowed(signal({ category: "unverified_fix" }), config));
});

test("an empty list silences every category, an absent key silences none", () => {
  const empty = parseRepoConfig("categories: []");
  assert.ok(!signalAllowed(signal(), empty));

  const absent = parseRepoConfig("thresholds:\n  max_signals: 3");
  assert.equal(absent.categories, undefined);
  assert.ok(signalAllowed(signal(), absent));
});

test("thresholds are taken as written, clamped, or left at the default", () => {
  const config = parseRepoConfig(`
thresholds:
  publish_confidence: 0.9
  display_confidence: 4
  max_signals: not a number
`);

  assert.equal(config.thresholds.publishConfidence, 0.9);
  assert.equal(config.thresholds.displayConfidence, 1);
  assert.equal(config.thresholds.maxSignals, DEFAULT_THRESHOLDS.maxSignals);
});

test("ignore_paths match the two shapes .isy.yml actually uses", () => {
  const config = parseRepoConfig(`
ignore_paths:
  - "vendor/**"
  - "**/*.generated.*"
`);

  assert.ok(pathIgnored("vendor/lib/deep/thing.js", config));
  assert.ok(!pathIgnored("vendored/thing.js", config));
  // A globstar prefix means "zero or more directories", so the root file counts.
  assert.ok(pathIgnored("api.generated.ts", config));
  assert.ok(pathIgnored("src/db/schema.generated.ts", config));
  assert.ok(!pathIgnored("src/queue.ts", config));
  // Leading `./` is what a transcript path often looks like.
  assert.ok(pathIgnored("./vendor/x.js", config));
});

test("a signal is dropped only when every file it names is ignored", () => {
  const config: RepoConfig = { ...DEFAULT_CONFIG, ignorePaths: ["vendor/**"] };

  assert.ok(!signalAllowed(signal({ files: ["vendor/a.js", "vendor/b.js"] }), config));
  assert.ok(signalAllowed(signal({ files: ["vendor/a.js", "src/queue.ts"] }), config));
  // Nothing to match against is not a reason to drop a finding.
  assert.ok(signalAllowed(signal({ files: [] }), config));
});

test("candidates are filtered before the model stages, by category and by path", () => {
  const config = parseRepoConfig(`
categories:
  - unverified_fix
ignore_paths:
  - "vendor/**"
`);

  assert.ok(candidateAllowed(candidate({ filePath: "src/queue.ts" }), config));
  assert.ok(candidateAllowed(candidate(), config));
  assert.ok(!candidateAllowed(candidate({ filePath: "vendor/x.js" }), config));
  assert.ok(!candidateAllowed(candidate({ category: "known_gap" }), config));
});

test("an account's settings are read in the same words as the repository file", () => {
  const settings = parseUserSettings({
    categories: ["known_gap", "made_up"],
    publish_confidence: 0.95,
    max_signals: 200,
    ignore_paths: ["docs/**"],
  });

  assert.deepEqual([...(settings.categories ?? [])], ["known_gap"]);
  assert.equal(settings.publishConfidence, 0.95);
  assert.equal(settings.displayConfidence, undefined, "an unset field must impose no floor");
  assert.equal(settings.maxSignals, 50, "out of range is clamped, not dropped");
  assert.deepEqual(settings.ignorePaths, ["docs/**"]);
  assert.deepEqual(parseUserSettings(null), NO_SETTINGS);
});

test("what the server stores round-trips back through the parser", () => {
  const stored = serializeUserSettings(
    parseUserSettings({ categories: ["known_gap"], publish_confidence: 0.8 }),
  );

  assert.deepEqual(stored, { categories: ["known_gap"], publish_confidence: 0.8 });
  // Absent fields stay absent rather than being written back as defaults.
  assert.deepEqual(serializeUserSettings(NO_SETTINGS), {});
});

test("an account narrows the repository's config and can never widen it", () => {
  const repo = parseRepoConfig(`
categories:
  - known_gap
  - unverified_fix
thresholds:
  publish_confidence: 0.7
  max_signals: 8
ignore_paths:
  - "vendor/**"
`);

  const user = parseUserSettings({
    categories: ["unverified_fix", "destructive_command"],
    publish_confidence: 0.4,
    display_confidence: 0.9,
    max_signals: 3,
    ignore_paths: ["docs/**"],
  });

  const merged = narrow(repo, user);

  // The category the repository never allowed does not come back.
  assert.deepEqual([...(merged.categories ?? [])], ["unverified_fix"]);
  // A lower personal threshold cannot loosen the repository's.
  assert.equal(merged.thresholds.publishConfidence, 0.7);
  assert.equal(merged.thresholds.displayConfidence, 0.9);
  assert.equal(merged.thresholds.maxSignals, 3);
  assert.deepEqual(merged.ignorePaths, ["vendor/**", "docs/**"]);
});

test("an account with no settings leaves the repository's config untouched", () => {
  const repo = parseRepoConfig("thresholds:\n  max_signals: 4");
  assert.deepEqual(narrow(repo, NO_SETTINGS), repo);
});

test("several accounts on one pull request combine towards the permissive answer", () => {
  const quiet = parseUserSettings({
    categories: ["known_gap"],
    publish_confidence: 0.9,
    max_signals: 2,
    ignore_paths: ["vendor/**", "docs/**"],
    disabled: true,
  });
  const loud = parseUserSettings({
    categories: ["unverified_fix"],
    publish_confidence: 0.75,
    max_signals: 6,
    ignore_paths: ["vendor/**"],
  });

  const both = combineUserSettings([quiet, loud]);

  assert.deepEqual([...(both.categories ?? [])].sort(), ["known_gap", "unverified_fix"]);
  assert.equal(both.publishConfidence, 0.75);
  assert.equal(both.maxSignals, 6);
  assert.deepEqual(both.ignorePaths, ["vendor/**"]);
  assert.equal(both.disabled, false, "one account switching off must not silence a colleague");

  // A colleague who set nothing removes the floor entirely.
  const withDefault = combineUserSettings([quiet, NO_SETTINGS]);
  assert.equal(withDefault.categories, undefined);
  assert.equal(withDefault.publishConfidence, undefined);
  assert.deepEqual(withDefault.ignorePaths, []);

  assert.deepEqual(combineUserSettings([]), NO_SETTINGS);
  assert.equal(combineUserSettings([quiet, quiet]).disabled, true);
});

test("the settings screen is shown a narrowed config, never a widened one", () => {
  const repo = parseRepoConfig(`
categories:
  - known_gap
  - unverified_fix
thresholds:
  publish_confidence: 0.7
  max_signals: 5
ignore_paths:
  - vendor/**
`);

  // Every personal value here is looser than the repository's.
  const looser = parseUserSettings({
    categories: ["known_gap", "unverified_fix", "destructive_command"],
    publish_confidence: 0.2,
    max_signals: 40,
    ignore_paths: ["docs/**"],
  });

  const effective = serializeRepoConfig(narrow(repo, looser));

  assert.deepEqual(effective.categories, ["known_gap", "unverified_fix"]);
  assert.deepEqual(effective.thresholds, {
    publish_confidence: 0.7,
    display_confidence: DEFAULT_THRESHOLDS.displayConfidence,
    max_signals: 5,
  });
  // Ignored paths are the one field that adds rather than intersects.
  assert.deepEqual(effective.ignore_paths, ["vendor/**", "docs/**"]);

  const tighter = parseUserSettings({ publish_confidence: 0.95, max_signals: 2 });
  assert.deepEqual(serializeRepoConfig(narrow(repo, tighter)).thresholds, {
    publish_confidence: 0.95,
    display_confidence: DEFAULT_THRESHOLDS.displayConfidence,
    max_signals: 2,
  });

  // A file that says nothing about categories still reads as "all of them".
  assert.equal(serializeRepoConfig(DEFAULT_CONFIG).categories, null);
});
