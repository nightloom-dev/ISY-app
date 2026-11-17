import { createRequire } from "node:module";
import { setImmediate as nextTurn } from "node:timers/promises";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { HEREDOC, commandSegments, parseLineStream, shellWrites, withoutHeredocs } from "isy/parser";
import { prisma } from "../db.js";
import { Prisma } from "../generated/prisma/client.js";
import { enqueueForSession } from "../queue.js";
import { parseUserSettings, serializeUserSettings } from "../repo-config.js";
import { deleteTranscript, storeTranscript, transcriptLines } from "../storage.js";
import { authenticate } from "../auth.js";
import { accountFor, creditBalance, poolUsage } from "../billing.js";
import { PLANS, cycleWindow, remaining } from "../account.js";
import { createRateLimiter } from "../tokens.js";

export const MAX_BODY_BYTES = 50 * 1024 * 1024;

const RATE_LIMIT_PER_HOUR = 60;
const GZIP_MAGIC = 0x1f8b;
/** Commit marks one upload may carry, and one row may keep. */
const MAX_MARKS = 100;

const uploadLimiter = createRateLimiter(RATE_LIMIT_PER_HOUR, 60 * 60 * 1000);

/**
 * Which client this server expects, answered on every upload so the CLI learns
 * it without a call of its own. Taken from the workspace package the server
 * already shares its parser with, so a deploy carries the number automatically;
 * ISY_CLIENT_VERSION overrides it when the published CLI moves independently.
 */
function expectedClientVersion(): string | undefined {
  const pinned = process.env.ISY_CLIENT_VERSION?.trim();
  if (pinned) return pinned;
  try {
    const version = createRequire(import.meta.url)("isy/package.json").version;
    return typeof version === "string" ? version : undefined;
  } catch {
    return undefined;
  }
}

const CLIENT_VERSION = expectedClientVersion();

/**
 * Where the account stands with its plan, answered on the upload because that
 * is the one call every hook makes — the same reason `clientVersion` rides back
 * on it. Without this the CLI can only say a session was stored, and a run the
 * gate refused (`billing.ts:checkQuota`) looks exactly like one that is still
 * waiting for a pull request.
 */
async function planStatus(userId: string, now = new Date()) {
  const account = await accountFor(userId);
  const cycle = cycleWindow(now);
  const [used, credits] = await Promise.all([
    poolUsage(account, cycle.start),
    creditBalance(account.memberIds),
  ]);
  return {
    tier: account.tier,
    analysesLeft: remaining(account.analyses, used),
    // Only what the gate would spend: credits wait for a plan that holds them
    // (`billing.ts:checkQuota`), and a balance free cannot touch would keep the
    // CLI from ever saying the limit is reached.
    credits: PLANS[account.tier].credits ? credits : 0,
    /** When the allowance comes back, so the CLI can say it without a calendar. */
    resetsAt: cycle.end.toISOString(),
  };
}

/**
 * Uploads come from a machine's key only. The browser's session is minted on
 * every sign-in, outside the plan's key count and outside the per-key hourly
 * limit below, so copied out of the cookie it would be one more machine for free.
 */
async function machineKeyOnly(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  if (request.auth?.kind !== "web") return;
  await reply.code(403).send({ error: "this is a browser session, not a machine key: run isy init" });
}

async function rateLimit(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  const auth = request.auth;
  if (!auth) return;
  if (!uploadLimiter(auth.tokenId)) {
    await reply
      .code(429)
      .header("retry-after", "3600")
      .send({ error: `rate limit is ${RATE_LIMIT_PER_HOUR} uploads per hour` });
  }
}

const sessionBodySchema = {
  type: "object",
  required: ["sessionId", "contentHash", "startedAt", "endedAt", "git", "transcript"],
  properties: {
    // Not a URL segment anywhere, but it becomes a filename — keep it boring.
    sessionId: { type: "string", pattern: "^[A-Za-z0-9._-]{1,128}$" },
    contentHash: { type: "string", pattern: "^sha256:[a-f0-9]{64}$" },
    startedAt: { type: "string", minLength: 1 },
    endedAt: { type: "string", minLength: 1 },
    claudeVersion: { type: "string" },
    // Which CLI recorded it. Absent from uploads by clients older than the field.
    agent: { type: "string", pattern: "^[a-z0-9-]{1,32}$" },
    isyVersion: { type: "string" },
    git: {
      type: "object",
      required: ["remote", "branch", "headSha"],
      properties: {
        remote: { type: "string", pattern: "^[A-Za-z0-9._-]+/[A-Za-z0-9._-]+$" },
        branch: { type: "string", minLength: 1, maxLength: 255 },
        headSha: { type: "string", pattern: "^[a-f0-9]{7,40}$" },
        recentShas: {
          type: "array",
          maxItems: 100,
          items: { type: "string", pattern: "^[a-f0-9]{7,40}$" },
        },
        // A backfill (`isy upload --since`) names the session's own branch and head.
        own: { type: "boolean" },
      },
    },
    transcript: { type: "string", minLength: 1 },
    // How far the transcript had grown at each commit it spans, oldest first.
    // Turns a record index into the commit it belongs to.
    commits: {
      type: "array",
      maxItems: MAX_MARKS,
      items: {
        type: "object",
        required: ["sha", "records"],
        properties: {
          sha: { type: "string", pattern: "^[a-f0-9]{7,40}$" },
          records: { type: "integer", minimum: 0 },
        },
      },
    },
  },
} as const;

interface SessionBody {
  sessionId: string;
  contentHash: string;
  startedAt: string;
  endedAt: string;
  claudeVersion?: string;
  isyVersion?: string;
  agent?: string;
  git: { remote: string; branch: string; headSha: string; recentShas?: string[]; own?: boolean };
  transcript: string;
  commits?: { sha: string; records: number }[];
}

/**
 * Whether an arriving upload should replace the one already stored.
 *
 * With the key on the session rather than on its content, a late delivery can
 * overwrite a newer version with an older prefix of itself — the retry queue
 * holds failed uploads for up to three attempts, so a send from before a crash
 * can land after a fresh one. Time decides, and size settles a tie: an
 * append-only transcript only ever grows.
 */
export function supersedes(
  incoming: { endedAt: Date; sizeBytes: number },
  stored: { endedAt: Date; sizeBytes: number },
): boolean {
  if (incoming.endedAt.getTime() !== stored.endedAt.getTime()) {
    return incoming.endedAt.getTime() > stored.endedAt.getTime();
  }
  return incoming.sizeBytes >= stored.sizeBytes;
}

/** The git metadata of an upload, in the shape the session row stores it. */
interface GitFields {
  repoFullName: string;
  branch: string;
  headSha: string;
  recentShas: string[];
  commits: { sha: string; records: number }[];
}

function gitFields(body: SessionBody): GitFields {
  return {
    repoFullName: body.git.remote,
    branch: body.git.branch,
    headSha: body.git.headSha,
    recentShas: body.git.recentShas ?? [],
    commits: body.commits ?? [],
  };
}

/**
 * Whether an upload brings news a transcript cannot: a commit mark the stored row
 * does not have. A commit made after the session ended leaves the transcript
 * alone, yet its SHA is what a pull request is matched on.
 *
 * HEAD and the branch alone are not news. The client reads them from the
 * repository at upload time, so an old session re-sent from a checkout that has
 * moved on would be stamped with commits it never made and matched to their
 * pull request. The mark is the only thing tying a commit to this session. A mark
 * the upload lacks is no news either: a client that lost its state sends none.
 */
export function gitMoved(stored: GitFields, incoming: GitFields): boolean {
  const known = new Set(stored.commits.map((mark) => mark.sha));
  return incoming.commits.some((mark) => !known.has(mark.sha));
}

/**
 * The marks a row keeps. An upload only adds to them, oldest first: the client's
 * list is as long as its state file remembers, and a session stays on every pull
 * request it committed on.
 */
function keptMarks(stored: GitFields["commits"], incoming: GitFields["commits"]): GitFields["commits"] {
  const sent = new Set(incoming.map((mark) => mark.sha));
  return [...stored.filter((mark) => !sent.has(mark.sha)), ...incoming].slice(-MAX_MARKS);
}

function parsedRecord(line: string): { timestamp?: string; cwd?: unknown; message?: { content?: unknown } } | null {
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
}

/** The shell text one record hands the parser. */
function shellOf(record: ReturnType<typeof parsedRecord>): string[] {
  const content = record?.message?.content;
  if (!Array.isArray(content)) return [];
  return content.map((block) => block?.input?.command).filter((command) => typeof command === "string");
}

/** Only a record holding one of these can bear on `SessionMeta.hasFileEdits`. */
const BEARS_ON_WRITES = ['"tool_use"', '"tool_result"', '"parentToolUseID"'];
/**
 * How much of what an upload adds is read to decide. A resume that wrote has done so
 * long before this, and one that gets this far follows the checkout: the next upload
 * only asks about what comes after it, so what went unread here is never read again.
 */
const MAX_ADDED_BYTES = 16 * 1024 * 1024;
/**
 * How many objects and arrays that may open, counting brackets inside strings. The parser
 * keeps each one, so at three bytes of `{},` apiece the bytes above are no limit: 16 KB
 * gzipped held a gigabyte here. Real resumes that only looked open 3,539 at most.
 */
const MAX_ADDED_STRUCTURES = 64 * 1024;
/**
 * How much shell one record may hand the parser here. Its regexes are quadratic on
 * crafted text, a record is parsed in one go, and no budget can interrupt a regex, so
 * this is what bounds a stall: about a second at worst, where 400 KB took two minutes.
 * Real commands this long are nearly all writes (16 of 34,875, one of them a look).
 *
 * ponytail: a slice of the event loop, not none of it. Scan in a worker thread, which
 * can be killed mid-regex, if such a slice ever shows in request times.
 */
const MAX_SHELL_CHARS = 16 * 1024;
/**
 * Ends a scan at the first shell call that writes, which settles it. The parser would
 * go on to spell out every path such a call edits, each with its own copy of the
 * directory: 30 records of `cd /long && sed -i x a a a` held 710 MB of heap.
 */
const SHELL_WROTE = new Error("a record a resume added writes through the shell");
/** Uploads kept waiting on a scan, each holding its body. Any more follow the checkout unread. */
const MAX_WAITING_SCANS = 8;
/**
 * How long an upload waits on its scan, the queue included. A real scan takes under
 * a second and the client gives up at 10, so past this the answer is "cannot tell".
 */
const MAX_SCAN_MS = 5000;

/** Commands that make no commit and no branch, whatever they are given. */
const LOOKS =
  /^(?:cd|ls|pwd|cat|head|tail|less|more|bat|nl|wc|grep|egrep|fgrep|rg|ag|tree|stat|file|du|df|which|type|echo|printf|date|sort|uniq|cut|tr|sed|awk|jq|yq|xxd|od|diff|cmp|comm|basename|dirname|realpath|readlink|true|false|test|\[|ps|sleep|uname|whoami|hostname)(?=\s|$)|^find(?=\s|$)(?!.*\s-(?:exec|ok|delete))|^gh\s+(?:pr|issue|run|repo|release)\s+(?:view|list|diff|checks|status)(?=\s|$)/;
const GIT_LOOKS =
  /^git\s+(?:-[Cc]\s+\S+\s+|-[^Cc\s]\S*\s+){0,8}(?:(?:status|log|diff|show|blame|grep|shortlog|describe|rev-parse|rev-list|ls-files|ls-tree|ls-remote|cat-file|merge-base|name-rev|for-each-ref|show-ref|check-ignore|fetch|remote|config|reflog|count-objects|help)(?=\s|$)|checkout(?=\s|$)(?!.*\s(?:-[a-zA-Z]*[bBt]|--orphan|--track))|switch(?=\s|$)(?!.*\s(?:-[a-zA-Z]*[cCt]|--(?:force-)?create|--orphan|--track))|(?:branch|tag)(?:\s+-\S+)*\s*$|(?:stash\s+(?:list|show)|worktree\s+list)(?=\s|$))/;
const LEADING_ASSIGNMENTS = /^(?:[A-Za-z_]\w*=\S*(?:\s+|$))+/;
/** A command run inside another, where `commandSegments` lifts out only a plain `$(…)`. */
const RUNS_INSIDE = /`|[$<>]\(/;

function segmentLooks(segment: string): boolean {
  const line = segment.trim();
  if (line === "" || /^#[^\n]*$/.test(line)) return true;
  // Taken for one quoted word, this can be a whole other command behind a comment's
  // apostrophe or an escaped quote: `ls # don't\ngit commit`, `echo \"; git commit`.
  if (line.includes("\n") || (/\\['"]/.test(line) && /[;&|]/.test(line)) || RUNS_INSIDE.test(line)) return false;
  const run = line.replace(LEADING_ASSIGNMENTS, "");
  return run === "" || LOOKS.test(run) || GIT_LOOKS.test(run);
}

/** Before these on its line a `<<` is quoted, commented out, escaped or a shift, and opens nothing. */
const NO_HEREDOC_AFTER = /['"`\\#$(]/;

/** What may follow a delimiter; anything else is more of the word, as in `<<EOF-1`. */
const DELIMITER_ENDS = /^(?:[ \t;&|<>)]|$)/;

/**
 * Whether cutting heredoc bodies leaves everything the shell would run. `withoutHeredocs`
 * cuts what follows each `<<` as its body, so in `grep "<<EOF" a\ngit commit` that body
 * is the commit, and in `cat <<EOF-1` it ends at an `EOF` that never comes. A body under
 * an unquoted delimiter runs what it substitutes, too, and joins lines at a backslash-newline,
 * which can spell the delimiter that ends it. Anywhere in the command counts as in the
 * body: this errs towards the checkout.
 */
function heredocsAreReal(command: string): boolean {
  const bodyActs = /\$\(|`|\\\n/.test(command);
  return command.split("\n").every((line) => {
    const at = line.indexOf("<<");
    if (at === -1) return true;
    if (line[at + 2] === "<" || NO_HEREDOC_AFTER.test(line.slice(0, at))) return false;
    const opener = HEREDOC.exec(line);
    return !opener || (DELIMITER_ENDS.test(line.slice(opener.index + opener[0].length)) && (opener[1] !== "" || !bodyActs));
  });
}

/**
 * Whether a shell call can only have looked. A commit or a new branch writes no
 * file by the parser's rule, and where no hook runs no mark will ever say so. There
 * are more ways to make one than a list could name (`HUSKY=0 git commit`, `git
 * merge`, `npm version`, `make commit`, any script), and each one missed takes a
 * session off its pull request. So this names what only looks, and what it does not
 * know follows the checkout, which is what every resume did before it existed.
 *
 * ponytail: `awk` and the like could run anything. Name them when a real session shows one.
 */
export function onlyLooks(command: string): boolean {
  return heredocsAreReal(command) && commandSegments(withoutHeredocs(command)).every(segmentLooks);
}

function structuresIn(line: Buffer): number {
  let count = 0;
  for (const opening of [0x7b, 0x5b]) {
    for (let at = line.indexOf(opening); at !== -1; at = line.indexOf(opening, at + 1)) count += 1;
  }
  return count;
}

/**
 * The records an upload adds to the version stored until `since`. By time rather
 * than by position: a subagent's records are spliced in where they happened, and
 * a newer client can redact the part already stored differently.
 */
async function* addedRecords(raw: Buffer, since: Date, signal: AbortSignal): AsyncGenerator<string> {
  let bytes = 0;
  let structures = 0;
  // A line too long to read, with no record after it yet to say it is an old one.
  let unread = false;
  for await (const line of transcriptLines(raw)) {
    signal.throwIfAborted();
    if (line.length === 0) unread = true;
    if (!BEARS_ON_WRITES.some((word) => line.includes(word))) continue;
    const text = line.toString("utf8");
    const record = parsedRecord(text);
    const at = Date.parse(record?.timestamp as string);
    if (at <= since.getTime()) {
      unread = false;
      continue;
    }
    // A record with no time has not said it is old: an older Kimi CLI writes none on any.
    if (unread) break;
    bytes += line.length;
    if (bytes > MAX_ADDED_BYTES) throw new Error(`a resume added over ${MAX_ADDED_BYTES} bytes`);
    structures += structuresIn(line);
    if (structures > MAX_ADDED_STRUCTURES) throw new Error(`a resume added over ${MAX_ADDED_STRUCTURES} objects and arrays`);
    const shell = shellOf(record);
    if (shell.reduce((sum, command) => sum + command.length, 0) > MAX_SHELL_CHARS) throw new Error(`a record a resume added holds over ${MAX_SHELL_CHARS} characters of shell`);
    if (shell.some(shellWrites)) throw SHELL_WROTE;
    // This asks whether, not where, and the parser joins a directory to every `cd`:
    // quadratic on a long `../../`, with no budget able to interrupt it.
    yield record?.cwd === undefined ? text : JSON.stringify({ ...record, cwd: undefined });
  }
  if (unread) throw new Error("a record a resume added is too long to read");
}

/**
 * Whether what an upload adds could have written a file, by the rule that decides
 * whether a session edited at all (`SessionMeta.hasFileEdits`), or could have made a
 * commit or a branch. What could not be read has not said it only looked: it follows
 * the checkout, as every resume did before this scan existed.
 */
async function scanAdded(raw: Buffer, since: Date, signal: AbortSignal, log: FastifyRequest["log"]): Promise<boolean> {
  try {
    const session = await parseLineStream(addedRecords(raw, since, signal));
    // A bearing record that does not parse, as a live session's last line can be, says nothing.
    if (session.meta.hasFileEdits || session.skipped.malformedJson > 0) return true;
    for (const use of session.toolUses) {
      signal.throwIfAborted();
      const { command } = use.input;
      // A shell call whose command cannot be read has not said it only looked.
      if ((use.name === "Bash" || command !== undefined) && !(typeof command === "string" && onlyLooks(command))) return true;
      // Named by its server, so nothing here says whether it looked or committed.
      if (use.name.startsWith("mcp__")) return true;
      await nextTurn();
    }
    return false;
  } catch (error) {
    if (error !== SHELL_WROTE) log.warn({ err: error }, "could not read what a resume added: it follows the checkout");
    return true;
  }
}

let scanning: Promise<unknown> = Promise.resolve();
let waiting = 0;

/**
 * One scan at a time: this runs on the request path, in the process the worker
 * shares, so a burst of large resumes must cost everything else one scan's share
 * of the event loop, however many arrive.
 */
function workedSince(raw: Buffer, since: Date, log: FastifyRequest["log"]): Promise<boolean> {
  if (waiting >= MAX_WAITING_SCANS) {
    log.warn({ waiting }, "too many resumes waiting on a scan: this one follows the checkout");
    return Promise.resolve(true);
  }
  waiting += 1;
  const signal = AbortSignal.timeout(MAX_SCAN_MS);
  const scan = scanning.then(() => scanAdded(raw, since, signal, log)).finally(() => {
    waiting -= 1;
  });
  scanning = scan;
  return scan;
}

/**
 * Whether a longer transcript takes the checkout's branch and head along. The
 * client reads them at upload time, so they say where the checkout stands now,
 * not where the session worked: resuming an old session to ask it something from
 * another branch would hand it to that branch's pull request. It goes there with
 * its first commit, its first write or the branch it starts: work not committed
 * yet, or committed where no hook runs, has only the branch fallback to find its
 * pull request. `HEAD` is no place to stay: only an upload in the middle of a rebase
 * leaves a row there, and no pull request has that branch.
 */
async function followsCheckout(
  stored: GitFields & { id: string; endedAt: Date },
  incoming: GitFields,
  raw: Buffer,
  log: FastifyRequest["log"],
): Promise<boolean> {
  return (
    stored.branch === incoming.branch ||
    stored.branch === "HEAD" ||
    gitMoved(stored, incoming) ||
    (await workedSince(raw, stored.endedAt, log.child({ sessionId: stored.id })))
  );
}

/**
 * The other end of the ordering race. A pull request opened before this session
 * (or its commit) arrived matched nothing and stayed silent; now that the
 * material exists, queue the run the webhook had none for.
 *
 * Guarded rather than thrown into the response: the session is already stored,
 * and a queueing failure must not turn a successful upload into an error the
 * client spends its retries on.
 */
async function queueFor(
  log: FastifyRequest["log"],
  session: { id: string; userId: string; repoFullName: string; branch: string },
): Promise<void> {
  try {
    const jobIds = await enqueueForSession(session);
    if (jobIds.length > 0) {
      log.info({ sessionId: session.id, jobIds }, "queued analyze_pr for this session");
    }
  } catch (error) {
    log.error(
      { err: error, sessionId: session.id },
      "could not queue an analysis for the uploaded session",
    );
  }
}

function parseTimestamp(value: string): Date | undefined {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

export async function registerSessionRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/v1/me", { onRequest: authenticate }, async (request) => {
    const auth = request.auth!;
    return { id: auth.userId, githubId: auth.githubId, githubLogin: auth.githubLogin };
  });

  /**
   * What this developer wants to hear about, in the vocabulary `.isy.yml` uses
   *. Read and written by `isy settings`; the analysis applies them on top
   * of the repository's file, and only ever to narrow it.
   */
  app.get("/api/v1/settings", { onRequest: authenticate }, async (request) => {
    const row = await prisma.user.findUnique({
      where: { id: request.auth!.userId },
      select: { settings: true },
    });
    return { settings: serializeUserSettings(parseUserSettings(row?.settings)) };
  });

  /**
   * The whole object, not a patch: the client holds the current settings, so a
   * partial update is its business, and a field the server does not recognise
   * is dropped rather than stored — the response is what was actually kept.
   */
  app.put<{ Body: unknown }>("/api/v1/settings", { onRequest: authenticate }, async (request) => {
    const settings = serializeUserSettings(parseUserSettings(request.body, app.log));
    await prisma.user.update({
      where: { id: request.auth!.userId },
      data: { settings: settings as Prisma.InputJsonValue },
    });
    return { settings };
  });

  app.post<{ Body: SessionBody }>(
    "/api/v1/sessions",
    {
      bodyLimit: MAX_BODY_BYTES,
      onRequest: [authenticate, machineKeyOnly, rateLimit],
      schema: { body: sessionBodySchema },
    },
    async (request, reply) => {
      const auth = request.auth!;
      const body = request.body;

      const startedAt = parseTimestamp(body.startedAt);
      const endedAt = parseTimestamp(body.endedAt);
      if (!startedAt || !endedAt) {
        return reply.code(400).send({ error: "startedAt and endedAt must be ISO-8601 timestamps" });
      }

      const raw = Buffer.from(body.transcript, "base64");
      if (raw.length < 2 || raw.readUInt16BE(0) !== GZIP_MAGIC) {
        return reply.code(400).send({ error: "transcript must be base64-encoded gzip" });
      }

      const identity = { userId: auth.userId, claudeSessionId: body.sessionId };
      const read = async () => {
        const row = await prisma.session.findUnique({
          where: { userId_claudeSessionId: identity },
          select: {
            id: true,
            contentHash: true,
            endedAt: true,
            sizeBytes: true,
            rawPath: true,
            repoFullName: true,
            branch: true,
            headSha: true,
            recentShas: true,
            commits: true,
          },
        });
        return row && { ...row, commits: (row.commits ?? []) as GitFields["commits"] };
      };

      const git = gitFields(body);
      // A hook reads the branch off the checkout, which says nothing about an old
      // session (`gitMoved`). A backfill names the session's own, and that is news
      // about one filed elsewhere: 1.0.7's backfill filed them under the checkout.
      const own = body.git.own === true;
      const incoming = { endedAt, sizeBytes: raw.length };
      const replaces = (row: { contentHash: string; endedAt: Date; sizeBytes: number }) =>
        row.contentHash !== body.contentHash && supersedes(incoming, row);

      // Byte-identical to what is stored, or a late delivery older than it: nothing
      // to analyse, and nothing to write unless it reports a commit the row has no
      // mark for. A late delivery can: a client redacting more than the one before it
      // sends the same transcript shorter, and that mark is sent only this once.
      const answerUnreplaced = async (row: NonNullable<Awaited<ReturnType<typeof read>>>) => {
        if (row.contentHash !== body.contentHash) {
          request.log.warn(
            { sessionId: row.id, storedBytes: row.sizeBytes, incomingBytes: raw.length },
            "ignored an upload older than the version already stored",
          );
        }
        if (gitMoved(row, git) || (own && row.branch !== git.branch)) {
          const session = await prisma.session.update({
            where: { id: row.id },
            data: { ...git, commits: keptMarks(row.commits, git.commits) },
          });
          request.log.info(
            { sessionId: session.id, headSha: session.headSha },
            "moved session git metadata",
          );
          await queueFor(request.log, session);
        }
        return reply.code(200).send({
          id: row.id,
          deduplicated: true,
          clientVersion: CLIENT_VERSION,
          plan: await planStatus(auth.userId),
        });
      };

      let stored = await read();
      if (stored && !replaces(stored)) return answerUnreplaced(stored);
      const stays = stored && !own && !(await followsCheckout(stored, git, raw, request.log));

      // A scan can take seconds and nothing locks one session's uploads against each
      // other, so a newer one may have landed behind it, with marks and a branch of its
      // own. What the scan found still holds; what it is applied to is read again.
      stored = stored && (await read());
      if (stored && !replaces(stored)) return answerUnreplaced(stored);

      const digest = body.contentHash.slice("sha256:".length);
      const rawPath = await storeTranscript(auth.userId, body.sessionId, digest, raw);

      const record = {
        agent: body.agent ?? null,
        ...git,
        ...(stays && stored ? { branch: stored.branch, headSha: stored.headSha, recentShas: stored.recentShas } : {}),
        commits: keptMarks(stored?.commits ?? [], git.commits),
        contentHash: body.contentHash,
        startedAt,
        endedAt,
        rawPath,
        sizeBytes: raw.length,
        // The stored stage 0 output belongs to the version being replaced.
        candidates: Prisma.DbNull,
        candidateHash: null,
        // So does "edited no files": a session that only read before one
        // commit may edit before the next, and matching skips a stored false.
        hasFileEdits: null,
      };

      // One row per session: a session that grows across several commits
      // replaces itself rather than leaving its earlier prefix behind.
      const session = await prisma.session.upsert({
        where: { userId_claudeSessionId: identity },
        create: { ...record, ...identity },
        update: record,
      });

      // The superseded transcript is unreachable once the row points elsewhere.
      if (stored && stored.rawPath !== rawPath) await deleteTranscript(stored.rawPath);

      request.log.info(
        { sessionId: session.id, repo: session.repoFullName, bytes: raw.length },
        stored ? "replaced session" : "stored session",
      );

      await queueFor(request.log, session);

      return reply.code(stored ? 200 : 201).send({
        id: session.id,
        deduplicated: false,
        clientVersion: CLIENT_VERSION,
        plan: await planStatus(auth.userId),
      });
    },
  );
}
