import type { Metadata } from "next"

import { A, C, LegalDoc, P, Points, Rows, type LegalSection } from "@/components/legal"

export const metadata: Metadata = {
  title: "Privacy Policy - ISY",
  description:
    "What ISY takes, what the client strips before anything leaves your machine, where the rest lives, who else touches it, and how to have it deleted.",
}

/**
 * The date of the last revision, written out rather than computed: it is the one
 * fact on the page that must not move on its own.
 */
const UPDATED = "12 November 2026"

/**
 * Every claim here is checked against the code that makes it true, not against a
 * template: the redaction list against `redact.ts` and `mask-paths.ts`, the
 * stored columns against `schema.prisma`, the model request against `llm.ts` and
 * `stage2.ts`, retention against `storage.ts` and `prune-transcripts.ts`.
 *
 * Where the code does not do a thing, the page says so instead of promising it -
 * there is no automatic expiry and no delete button, and both are written down
 * as absences. A privacy policy that overstates is worse than one that admits a
 * gap, because the gap is the part a reader can plan around.
 *
 * This is the technical half of the document. It has not been through a lawyer.
 */

/**
 * `redact.ts:BUILTIN_RULES` and `mask-paths.ts`, in the words a reader needs. A
 * client updates when its owner chooses, so what only a newer one cuts says so.
 */
const REDACTION = [
  {
    term: "Secrets",
    what: "Private key blocks, PGP ones included, JWTs, sk-ant- and sk- keys, Stripe secret and restricted keys, Slack xox tokens, npm_ tokens, bearer tokens, ghp_/gho_/ghs_/ghu_ and github_pat_ tokens, AKIA/ASIA identifiers, AIza keys and the password in a URL of any scheme. From CLI 1.0.6, also whatever else an Authorization or Cookie header carries and a password passed on a command line (--password, curl -u, sshpass -p, redis-cli -a, docker login -p, mysql -p). Each is replaced by a placeholder that says what kind of thing was there.",
  },
  {
    term: "Secret names",
    what: "Eight characters or more assigned to a name that ends in password, passwd, secret, token, api_key, private_key or access_key, or in one of those and KEY or BASE: PGPASSWORD, DB_PASSWORD, apiKey, STRIPE_SECRET_KEY and SECRET_KEY_BASE as much as the bare word, after = or :, spaced or not, quoted or not. The name stays and the value becomes a placeholder. Where the word opens with a capital after another word, as in accessToken, only \"accessToken\": \"…\" and accessToken=… count.",
  },
  {
    term: "More secret names",
    what: "From CLI 1.0.6, also a name that ends in pass, pwd, passphrase, auth, authorization, credential, credentials, cookie or account_key: SMTP_PASS, DB_PWD, adminPwd, Pwd, MY_CREDENTIALS, SESSION_COOKIE. pass and pwd have to be a word of their own, so MYPASS and DBPWD stay, and pwd and PWD with no word in front stay, as they name the shell's working directory. pass, auth, credentials or cookie alone also stays with a space before a value that has no digit and no quote, as prose and code write it (auth: requireAuth), and so does PASS: whatever follows it, as test output prints it.",
  },
  {
    term: "Name endings",
    what: "From CLI 1.0.6, every one of these names, the first ones too, may go on with one of value, prod, production, dev, stage, staging, test, live, old, new or local, with a version of one to three digits after _ or -, or with both in that order: DB_PASSWORD_PROD, SECRET_VALUE, GITHUB_TOKEN_2, API_KEY_PROD_2. In camelCase they may be glued on: tokenValue=…, apiKeyProd=…, accessToken2=….",
  },
  {
    term: "camelCase, flags and tags",
    what: "From CLI 1.0.6, a camelCase name also counts before any quoted value (accessToken=\"…\", accessToken: \"…\", accessToken = \"…\"), and one that ends in Token, Secret or Password before an unquoted value after a colon and a space (accessToken: …) if that value looks generated: twelve letters and digits in a row, both among them. These names also count as a flag (--token-prod …), as a tag with its close (<token_prod>…</token_prod>) and in setx or SetEnvironmentVariable. An all-capitals name that ends in _KEY counts if its value looks generated: STRIPE_KEY, but not SORT_KEY=created_at. As a field of a record or of a tool's input, the word may run straight into its ending: tokenprod, TOKENVALUE.",
  },
  {
    term: "Names that keep their value",
    what: "On every client, a name that goes on in any other way stays, whatever it holds: what says something about a secret (PASSWORD_HASH, passwordHash, TOKEN_COUNT, token_program), two endings in a row or another ending (PASSWORD_PROD_OLD, TOKEN_VALUE_PROD, TOKEN_QA), four digits or more (token_2022, GITHUB_TOKEN_1234), digits glued to a name with no camelCase in it (token0, password2, oauth2, GITHUB_TOKEN2), and in text and commands an ending glued on with no camelCase (tokenvalue, TOKENPROD). With no quotes, accessToken:… with no space after the colon, accessToken = …, tokenValue: … and dbPass: … stay too, as YAML and code write them. A secret under one of these names goes up unless its value has one of the shapes above.",
  },
  {
    term: "Dotenv files",
    what: "A tool call touching a file whose name starts with .env loses its content, its old and new strings and its result - and so does the result that call returned. A shell command that reads one - cat .env, grep KEY .env.local, source .env - keeps the command and loses its output; one that writes one - cat > .env << EOF, echo KEY=… >> .env - loses what it writes too. From CLI 1.0.6, the same goes for any dotenv file, prod.env as much as .env.local, and for any command that names one - node --env-file=.env, sed -i - unless it prints none of the file, such as ls, stat or git add, and a value such a call showed or wrote is removed from the whole session, before the call and after it, if it is long and unusual enough to read as a value. A value no such call showed stays where it is quoted, and so does what a program prints after opening the file without its name on the command line.",
  },
  {
    term: "Email addresses",
    what: "Anything shaped like name@domain.tld, wherever it appears - a git log, a config file, a commit author.",
  },
  {
    term: "Agent context",
    what: "What Claude Code records for the model beside the conversation - your account's email and organisation, the system prompt with your CLAUDE.md and memory, connector instructions, the request it sent with the user name, home directory and permission rules handed to its permission check - goes up as its kind alone, with the content cut. The copies of tool inputs and permission decisions kept beside a turn are dropped, and text the harness wrote in your place, such as a skill's body or a system reminder, goes up as a placeholder.",
  },
  {
    term: "Absolute paths",
    what: "Rewritten rather than blanked, because the path is what makes a note legible: under the working directory a path becomes repo-relative (src/a.ts), elsewhere under your home directory it becomes ~/…, whether it was written the Windows way, from WSL or Cygwin (/mnt/c/Users/…), or escaped inside JSON or a terminal colour code. Paths with no name in them - /etc, /usr, /root - are left alone.",
  },
] as const

const COLLECTED = [
  {
    term: "Your GitHub account",
    what: (
      <>
        Your numeric GitHub id and your login, read once when you sign in. The
        sign-in asks GitHub for <strong className="font-medium text-fg-strong">no scopes at
        all</strong>, so we do not receive your email address, your repositories or
        anything else on the account - and there is no column anywhere in our
        database that holds an email address for you.
      </>
    ),
  },
  {
    term: "API keys",
    what: (
      <>
        A hash of each key, its first and last few characters so one row in a list
        can be told from another, the name you gave it, and when it was issued,
        last used and revoked. The key itself is readable exactly once, in the
        response that issued it.
      </>
    ),
  },
  {
    term: "Session transcripts",
    what: (
      <>
        The record your CLI agent wrote for a session run inside a git repository:
        messages, tool calls and their results, <A href="#redaction">redacted
        before they leave your machine</A>. Uploaded gzipped over your key. Sessions that touched no file are kept but
        never analysed.
      </>
    ),
  },
  {
    term: "What a session belongs to",
    what: (
      <>
        The repository name from your <C>origin</C> remote, the branch, the head
        commit and the recent ones, which commit each part of the session falls
        under, when it started and ended, its size, which CLI recorded it, and the
        versions of that CLI and of <C>isy</C> that were running.
      </>
    ),
  },
  {
    term: "Pull request data",
    what: (
      <>
        Through the ISY GitHub App, on repositories you installed it on: the pull
        request&rsquo;s number, title, branch and head commit, its diff, the{" "}
        <C>.isy.yml</C> on that branch, and - unless the server runs with{" "}
        <C>ISY_CONTEXT=0</C> - short snippets of code elsewhere in the repository
        that call what the diff changed.
      </>
    ),
  },
  {
    term: "The analysis itself",
    what: (
      <>
        The notes a run produced and the trail of tool calls under them, the
        categories they fall in, and the run&rsquo;s own numbers: tokens, cost,
        duration, and which sessions went into it.
      </>
    ),
  },
  {
    term: "Billing",
    what: (
      <>
        Your plan and when its term ends, a row per payment - what it bought, the
        amount in dollars, and the provider&rsquo;s id for the charge - and the
        ledger of credits arriving and being spent. If you arrived on someone&rsquo;s
        referral link or typed a code, the fact that you redeemed it is stored too,
        so it cannot be redeemed twice. Card and wallet details are never here: they
        go to <A href="#processors">the payment provider</A> and never to us.
      </>
    ),
  },
  {
    term: "Cookies",
    what: (
      <>
        Two are strictly necessary. <C>isy_token</C> is your browser session -
        HttpOnly, SameSite=Lax, thirty days - and <C>isy_oauth_state</C> exists
        only for the few minutes a sign-in is in flight, to prove the round
        started in your browser. The rest are PostHog&rsquo;s, and only once you
        are signed in: the product screens count how the product is used, and
        nothing sets them before you have an account. The public pages set no
        cookie at all - the analytics there is Umami, which runs on our own
        server and does not use them. No advertising anywhere, and no fonts
        fetched from anyone else&rsquo;s server.
      </>
    ),
  },
  {
    term: "Server logs",
    what: (
      <>
        Ordinary request logs, which carry your user id and GitHub login. They are
        for running the service - errors, abuse, capacity - and are not indexed
        per account.
      </>
    ),
  },
] as const

const PROCESSORS = [
  {
    term: "GitHub",
    what: (
      <>
        Identity at sign-in, the pull request data in{" "}
        <A href="#collect">what we collect</A>, and the comment we publish. Their terms and privacy policy govern their half.
      </>
    ),
  },
  {
    term: "The model gateway",
    what: (
      <>
        An OpenAI-compatible gateway - today OpenRouter (
        <A href="https://openrouter.ai" external>
          openrouter.ai
        </A>
        ) - and the model vendor it routes to.{" "}
        <A href="#models">What we send them</A> is its own section.
      </>
    ),
  },
  {
    term: "Cloudflare",
    what: (
      <>
        Proxies the domain, so it sees the metadata of every request to it,
        including your IP address.
      </>
    ),
  },
  {
    term: "Our hosting provider",
    what: <>Runs the server, the database and the disk the transcripts sit on.</>,
  },
  {
    term: "Heleket",
    what: (
      <>
        Our payment provider. A checkout sends them what they need to raise the
        invoice and nothing else; payment details go to them and never to us. What
        comes back to us is the notice that an invoice was paid, and the row we
        keep of it.
      </>
    ),
  },
  {
    term: "Payoneer",
    what: (
      <>
        Used only when you arrange a payment with support instead of Heleket.
        Payment details go to them and never to us; what comes back to us is the
        notice that the payment arrived.
      </>
    ),
  },
  {
    term: "PostHog",
    what: (
      <>
        Product analytics on the screens behind sign-in, tied to your account id.
        It records which screens you open and a handful of named actions with
        counts - never a repository name, a file path, a note or a transcript.
        Autocapture and session recording are off, so nothing on the page is
        collected by being on the page, and the address of the page is trimmed
        to the screen before it is sent, so nothing in a link is either.
      </>
    ),
  },
] as const

const SECTIONS: readonly LegalSection[] = [
  {
    id: "who",
    heading: "Who we are, and what this covers",
    body: (
      <>
        <P>
          ISY is run by The ISY Project (&ldquo;ISY&rdquo;, &ldquo;we&rdquo;,
          &ldquo;us&rdquo;), an independent software team operating at isy.dev. We
          decide what happens to the data described here, and we are the people to
          write to about it - the address is on <A href="/contact">/contact</A>.
        </P>
        <P>
          This policy covers the website, the dashboard, the API, the reports and
          the <C>isy</C> command-line client. It does not cover GitHub, your agent,
          or anything else running on your machine.
        </P>
      </>
    ),
  },
  {
    id: "collect",
    heading: "What we collect",
    body: (
      <>
        <P>
          Everything below arrives one of two ways: you sign in, or a machine you
          connected with <C>isy init</C> uploads a session. Nothing on your disk is
          read except the transcripts of agent sessions run inside a git
          repository.
        </P>
        <Rows sans rows={COLLECTED} />
      </>
    ),
  },
  {
    id: "redaction",
    heading: "What is removed before anything leaves your machine",
    body: (
      <>
        <P>
          Redaction runs in the client, before the upload - not on our side after
          it arrives. What is uploaded is a cleaned copy; the original stays on
          your disk untouched.
        </P>
        <Rows sans rows={REDACTION} />
        <P>
          Two things are never quoted back, anywhere in the product: your prompts,
          and the agent&rsquo;s <C>thinking</C> blocks. The trail under a note is
          tool calls only - what the agent did, not what it said.
        </P>
        <P>
          The stored file is never rewritten afterwards: it is the evidence behind
          every note, and its content hash has to keep being true, so what the CLI
          that uploaded it let through stays in that file. Redaction runs again
          every time it is read instead, with the rules of the CLI version the
          server runs, so the report, the trail in the comment and the analysis
          itself all see a copy cleaned by those rules - a transcript an older CLI
          uploaded included. The exception is a value an older CLI cut from a
          dotenv read but left quoted elsewhere in the session: it stays, because
          the output that showed it was a value is gone.
        </P>
        <P>
          One honest limit. Redaction matches shapes we know - the list above is
          the list. A credential in a shape nothing matches can still reach us, so
          treat a transcript the way you would treat the repository it came from.
        </P>
      </>
    ),
  },
  {
    id: "models",
    heading: "What we send to the analysis models",
    body: (
      <>
        <P>
          The analysis runs on a large language model we do not host. Requests go
          to a gateway, which passes them to{" "}
          <A href="#processors">the model vendor</A>.
        </P>
        <Points
          items={[
            <>
              <strong className="font-medium text-fg-strong">What goes:</strong> the
              redacted transcript, the pull request&rsquo;s diff, any call-site
              snippets, and our own instructions. Images and generated files -
              lockfiles, assets, build output - are replaced by a single line
              before the request is built. Your <C>.isy.yml</C> and your account
              settings are not sent at all: they are applied here, narrowing what
              is asked about before the request and what is published after it.
            </>,
            <>
              <strong className="font-medium text-fg-strong">What does not:</strong>{" "}
              your GitHub login, your user id, your API key. The request carries no
              account identifier of any kind; to the gateway it is a prompt about
              an unnamed session.
            </>,
            <>
              <strong className="font-medium text-fg-strong">Which tier:</strong> the
              paid one. Gateways sell a discounted tier on which the vendor may
              train on what is sent; we use it only against our own test fixtures,
              never on anything you uploaded.
            </>,
          ]}
        />
        <P>
          Every request and answer is also written to a file on our own server, so
          that a person here can open the exact prompt behind an analysis when
          something looks wrong. Nothing reads those files back into the product.
        </P>
      </>
    ),
  },
  {
    id: "storage",
    heading: "Where it is stored, and for how long",
    body: (
      <>
        <P>
          Two places, both ours: a PostgreSQL database for rows - accounts, session
          metadata, analyses - and a disk on the same server for the transcripts
          themselves and for the model call logs. Transcripts are not in a bucket
          at a third party.
        </P>
        <P>
          A session that grows is re-uploaded whole and replaces its earlier
          version; the file that version left behind is deleted at that moment.
          Files no row points at any more are swept up by a maintenance script.
        </P>
        <P>
          Beyond that there is no automatic expiry today. A transcript, the
          analyses built on it and your account stay until you ask us to remove
          them (<A href="#deletion">how to do that</A>). We would rather write
          that down than name a retention
          period nothing in the code enforces.
        </P>
      </>
    ),
  },
  {
    id: "processors",
    heading: "Who else processes it",
    body: (
      <>
        <Rows sans rows={PROCESSORS} />
        <P>
          That is the whole list. We do not sell data and we do not share it for
          advertising. The one analytics vendor on it is PostHog, and what it is
          sent is the shape of a screen - <C>/pr/[id]</C>, <C>/dashboard</C> -
          with the address stripped of the parts that identify anything: never
          the id in a report link, never a repository name or a file path out of
          a filter, and never a transcript, a diff or a note. The public pages
          are counted by Umami running on our own server, so those visits reach
          nobody else at all - no cookies, no cross-site profile, a visitor is a
          daily hash and not a person. These providers operate internationally,
          so your data may be processed outside the country you are in.
        </P>
      </>
    ),
  },
  {
    id: "public",
    heading: "What becomes public",
    body: (
      <>
        <P>Two things leave our server on purpose.</P>
        <Points
          items={[
            <>
              <strong className="font-medium text-fg-strong">
                The comment in the pull request.
              </strong>{" "}
              It is exactly as visible as the pull request it sits on - on a public
              repository, that is everyone. It carries the notes and the trail of
              tool calls under them, never your prompts or the agent&rsquo;s
              thinking.
            </>,
            <>
              <strong className="font-medium text-fg-strong">The report link.</strong>{" "}
              The link in the footer of that comment is unguessable, and that is
              its only protection: it carries no permission check, so anyone
              holding it can read that report. Treat the link the way you would
              treat the pull request it came from.
            </>,
          ]}
        />
      </>
    ),
  },
  {
    id: "security",
    heading: "Security",
    body: (
      <>
        <P>
          Everything travels over HTTPS. The browser session is an HttpOnly cookie,
          so a script on the page cannot read it. API keys are stored as hashes -
          which is why we can never show you a key again, only replace it. The
          GitHub sign-in holds no scopes, so the token behind it cannot reach your
          code; the separate GitHub App is what reads pull requests, and you choose
          the repositories it is installed on. A session is only ever matched to
          repositories GitHub says you work on.
        </P>
        <P>
          No system is perfect, and{" "}
          <A href="#public">what becomes public</A> names the one place we trade
          a permission check for a link.
        </P>
      </>
    ),
  },
  {
    id: "choices",
    heading: "Your choices",
    body: (
      <Points
        items={[
          <>
            <strong className="font-medium text-fg-strong">
              Narrow what is reported.
            </strong>{" "}
            <C>.isy.yml</C> on the branch switches categories and paths off for a
            repository, and <C>isy settings</C> narrows it further for your
            account. Both decide what reaches the comment, not what reaches us: a
            category switched off still travelled in the transcript.
          </>,
          <>
            <strong className="font-medium text-fg-strong">Stop uploading.</strong>{" "}
            <C>isy logout</C> removes the key from that machine and takes the hooks
            back out of every CLI it installed them in, plus the git hooks in that
            repository. Nothing further is sent from it.
          </>,
          <>
            <strong className="font-medium text-fg-strong">Stop reading.</strong>{" "}
            Uninstalling the ISY GitHub App from a repository ends our access to
            its pull requests and its comments.
          </>,
          <>
            <strong className="font-medium text-fg-strong">Revoke a key.</strong>{" "}
            <A href="/settings/api_keys">/settings/api_keys</A> lists every active
            key, marks the one your browser is signed in with, and revokes any of
            them.
          </>,
        ]}
      />
    ),
  },
  {
    id: "deletion",
    heading: "Deleting your account and your data",
    body: (
      <>
        <P>
          There is no delete button yet, and we will not pretend otherwise. Write
          to the address on <A href="/contact">/contact</A> from an address we can
          tie to your account, and we will delete your account row, your API keys,
          every session you uploaded with the transcripts behind them, and the
          analyses those sessions were part of. We aim to do it within 30 days and
          to tell you when it is done. Ask instead for a copy of what we hold and
          you will get that.
        </P>
        <P>
          Two things sit outside that sweep. A comment already published lives in a
          pull request on GitHub - say the word and we will delete it, or delete it
          yourself if you have the rights on that repository. And ordinary server
          logs rotate out on their own rather than being searched line by line.
        </P>
      </>
    ),
  },
  {
    id: "rights",
    heading: "Your rights",
    body: (
      <>
        <P>
          Wherever you live, you can ask us for a copy of what we hold on you, ask
          us to correct it, ask us to delete it, or object to what we do with it.
          In Ukraine, the EU and the UK those are rights the law gives you rather
          than favours we grant. The way to use any of them is the same: write to
          the address on <A href="/contact">/contact</A>. If we handle it badly,
          you can complain to your national data protection authority.
        </P>
        <P>
          What we rely on to process it: the agreement you entered by signing in,
          for running the analysis and keeping your account; and our legitimate
          interest in keeping the service secure and working. We do not rely on
          consent for anything, so there is no consent banner to click through.
        </P>
        <P>
          ISY analyses sessions, not people. There is no score attached to your
          account, and no automated decision about you is made from one. What a
          report says about a session is, of course, read by whoever reviews that
          pull request - that is the point of it.
        </P>
      </>
    ),
  },
  {
    id: "children",
    heading: "Children",
    body: (
      <P>
        ISY is a tool for people who ship code, and it is not directed at children.
        You need a GitHub account to use it at all. We do not knowingly collect
        anything from anyone under 16; if you believe we have, write to us and it
        will be deleted.
      </P>
    ),
  },
  {
    id: "changes",
    heading: "Changes to this policy",
    body: (
      <P>
        The date at the top of this page is the date of the last revision. When
        something material changes - a new processor, a new category of data, a new
        purpose - it is published here before it takes effect. We hold no email
        address for you (<A href="#collect">we never asked GitHub for one</A>), so
        this page is the notice, and its date is
        how you can tell.
      </P>
    ),
  },
  {
    id: "contact",
    heading: "How to reach us",
    body: (
      <P>
        Every address we answer on is at <A href="/contact">/contact</A> - the same
        one for a question about this page, an export, a deletion or a security
        report. The terms that govern the service itself are at{" "}
        <A href="/terms">/terms</A>.
      </P>
    ),
  },
]

export default function PrivacyPage() {
  return (
    <LegalDoc
      title="Privacy Policy"
      lead="ISY reads the transcript of an agent session to say what the diff does not. The transcript is the thing to be careful with, so this is what we take, what is stripped before it leaves your machine, where the rest lives, and how to be rid of it."
      updated={UPDATED}
      sections={SECTIONS}
      sibling={{ label: "Terms of Service", href: "/terms" }}
    />
  )
}
