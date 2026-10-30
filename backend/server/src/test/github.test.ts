import assert from "node:assert/strict";
import { test } from "node:test";
import type { Octokit } from "@octokit/rest";
import { prForkAuthor } from "../github.js";

function answering(data: unknown): Octokit {
  return { rest: { pulls: { get: async () => ({ data }) } } } as unknown as Octokit;
}

test("a stored payload's fork status is read off the pull request", async () => {
  const own = answering({ head: { repo: { full_name: "Acme/API" } }, user: { login: "dev" } });
  assert.equal(await prForkAuthor(own, "acme/api", 7), null);

  const fork = answering({ head: { repo: { full_name: "stranger/api" } }, user: { login: "stranger" } });
  assert.equal(await prForkAuthor(fork, "acme/api", 7), "stranger");

  // A deleted fork has no head repository; with no author either, nobody's sessions match.
  assert.equal(await prForkAuthor(answering({ head: { repo: null }, user: null }), "acme/api", 7), "");
});
