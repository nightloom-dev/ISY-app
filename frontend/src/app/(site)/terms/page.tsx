import type { Metadata } from "next"

import { A, C, Clauses, LegalDoc, P, Points, type LegalSection } from "@/components/legal"

export const metadata: Metadata = {
  title: "Terms of Service - ISY",
  description:
    "ISY is provided AS IS. A real problem it misses and a note about one that is not there are both expected behaviour of heuristics and a language model, not defects - and no basis for a claim.",
}

/** As on `/privacy`: written out, so a deploy cannot re-date the document. */
const UPDATED = "16 September 2026"

/**
 * The terms the product can actually stand behind.
 *
 * The AS IS section is the reason this page exists, and it is specific rather
 * than boilerplate: a missed finding and a false positive are named as expected
 * behaviour, because that is what a cascade of heuristics and a language model
 * produces, and a reader who learns it from an incident learns it too late.
 *
 * Billing describes what `account.ts:PLANS` and `billing.ts` already do - the
 * cycle, what counts as an analysis, what a credit is, and what the checkout in
 * `routes/billing.ts` buys. There is no recurring charge in that code: a term is
 * one invoice paid up front, and `account.ts:effectiveTier` lets it lapse. So
 * the clauses say a term ends rather than that a subscription is cancelled.
 *
 * This is the technical half of the document. It has not been through a lawyer.
 */

const SECTIONS: readonly LegalSection[] = [
  {
    id: "agreement",
    heading: "The agreement",
    body: (
      <>
        <P>
          These terms are the agreement between you and The ISY Project
          (&ldquo;ISY&rdquo;, &ldquo;we&rdquo;, &ldquo;us&rdquo;), an independent
          software team operating at isy.dev. You accept them by signing in with
          GitHub, by connecting a machine with <C>isy init</C>, or by installing
          the ISY GitHub App on a repository.
        </P>
        <P>
          You need a GitHub account, and you need to be old enough and otherwise
          able to enter into a contract where you live. If you accept on behalf of
          a company, you are telling us you are allowed to bind it.
        </P>
        <P>
          What we do with what you send is in the{" "}
          <A href="/privacy">Privacy Policy</A>, which is part of this agreement.
        </P>
      </>
    ),
  },
  {
    id: "service",
    heading: "What ISY does",
    body: (
      <>
        <P>
          ISY reads the transcripts of agent sessions you upload, matches them to
          the pull request they belong to, and leaves at most one comment on that
          pull request. The reading is done by heuristics and by a large language
          model. It is analysis, not detection: it produces an opinion about a
          session, and an opinion can be wrong in either direction.
        </P>
        <P>
          What it does not do: change your code, push a commit, open or close a
          pull request, set a status check, or block a merge. One comment, edited
          in place, is the entire output.
        </P>
      </>
    ),
  },
  {
    id: "as-is",
    heading: "The service is provided “AS IS”",
    body: (
      <>
        <P>
          ISY IS PROVIDED &ldquo;AS IS&rdquo; AND &ldquo;AS AVAILABLE&rdquo;,
          WITHOUT WARRANTIES OF ANY KIND, WHETHER EXPRESS, IMPLIED OR STATUTORY,
          INCLUDING ANY IMPLIED WARRANTY OF MERCHANTABILITY, FITNESS FOR A
          PARTICULAR PURPOSE, ACCURACY, OR NON-INFRINGEMENT.
        </P>
        <P>In plain words, and specifically:</P>
        <Points
          items={[
            <>
              We do not warrant that an analysis is complete or correct.{" "}
              <strong className="font-medium text-fg-strong">
                A real problem ISY says nothing about, and a note about a problem
                that is not there, are both expected behaviour
              </strong>{" "}
              of a system built on heuristics and a language model. Neither is a
              defect, neither is a breach of these terms, and neither is grounds
              for a claim, a refund or a credit.
            </>,
            <>
              We do not warrant that the analysis is repeatable. The same session
              read twice can produce different notes, and a later release can
              report differently on the same pull request.
            </>,
            <>
              We do not warrant that the service is available, that a comment will
              arrive, or that it will arrive in time to be useful. A pull request
              can go silent for reasons that have nothing to do with its contents.
            </>,
            <>
              Silence is not a certificate. A pull request with no comment on it
              has not been checked and passed; it means only that nothing matched,
              or that nothing ran.
            </>,
          ]}
        />
      </>
    ),
  },
  {
    id: "not-review",
    heading: "ISY does not replace review",
    body: (
      <>
        <P>
          ISY is one more reader, and the least informed one in the room. It has
          not met your users, it does not know what you are shipping or when, and
          it sees only a transcript and a diff. It is there to raise a question a
          reviewer might not have thought to ask - not to answer it.
        </P>
        <P>
          Every decision about the code stays with you: what to merge, what to
          revert, what to release. If you act on a report, or decline to, that
          decision is yours and so are its consequences. Nothing in a report is
          legal, security or compliance advice, and no report is a substitute for
          code review, testing, or an audit.
        </P>
      </>
    ),
  },
  {
    id: "your-content",
    heading: "Your content, and the permission you give us",
    body: (
      <>
        <P>
          Transcripts, diffs, configuration - everything you send stays yours. You
          give us the permission we need to run the service on it and nothing
          beyond that: to store it, to redact it, to send it to the model that
          analyses it, and to publish the resulting notes as a comment on the pull
          request it belongs to. That permission ends when the content is deleted.
        </P>
        <P>
          We do not train models on your content, we do not send it to the
          discounted model tier that would let a vendor train on it, and we do not
          license it to anyone.
        </P>
        <P>
          You promise you have the right to send us what you send. A transcript can
          carry your employer&rsquo;s code; if your agreement with them does not
          allow that to leave your machine, do not connect that machine.
        </P>
      </>
    ),
  },
  {
    id: "acceptable-use",
    heading: "What you must not do",
    body: (
      <Points
        items={[
          <>
            Upload transcripts from repositories or organisations whose data you
            have no right to send us.
          </>,
          <>
            Try to reach another account&rsquo;s sessions, reports or repositories
            - including by guessing report links that are not yours.
          </>,
          <>
            Work around plan limits, rate limits or the collaborator check. Keys
            are personal and are not to be shared; one account is one person.
          </>,
          <>
            Attack the service or the people using it: probing for holes beyond
            what a responsible disclosure needs, flooding the API, or disrupting
            other accounts.
          </>,
          <>
            Resell the analysis as your own product, or scrape the product to build
            a competing one.
          </>,
        ]}
      />
    ),
  },
  {
    id: "plans",
    heading: "Plans, limits and credits",
    body: (
      <>
        <P>
          A plan buys a number of analyses in a cycle. The numbers, and what each
          plan costs, are on <A href="/pricing">/pricing</A>.
        </P>
        <Clauses
          items={[
            <>
              An analysis is one run over a pull request&rsquo;s sessions. A run
              that reads an unusually long session counts as more than one, in
              proportion to what it read. A run with nothing to read, and a run
              that repeats one already done for the same commit, count nothing.
            </>,
            <>
              The cycle is the calendar month in UTC, whatever day you subscribed.
              Unused analyses do not carry over, and a year bought up front buys
              the same monthly allowance twelve times rather than a yearly pool.
            </>,
            <>
              A credit is one paid analysis, not an amount of money. Credits are
              spent only on what the plan did not cover, and only on plans that
              accept them.
            </>,
            <>
              When the allowance is gone, runs stop and no comment is published.
              Nothing else about the account changes, and the next cycle starts it
              again.
            </>,
            <>
              Payment is handled by Heleket, or by Payoneer when arranged with
              support. Payment details go to them and never to us. Unused analyses are not refundable; if we take money for a
              plan we then fail to provide at all, write to us and we will sort it
              out. Prices can change - a change is published on{" "}
              <A href="/pricing">/pricing</A> before it applies to you, and never
              in the middle of a cycle you have paid for.
            </>,
            <>
              Nothing renews by itself. A term is one payment made up front, so
              there is no subscription to cancel: when the term ends the account
              returns to Free. Comments already published stay in the pull requests
              where they were left; nothing is retracted.
            </>,
          ]}
        />
        <P>
          Checkout is open. A plan is bought for a month or a year, and credits in
          packs, as a single invoice through Heleket; we can also set a plan or
          credits by hand on request, for example after a payment through
          Payoneer arranged with support. During the open beta the Free plan stays
          free, and you are charged nothing you have not bought.
        </P>
      </>
    ),
  },
  {
    id: "termination",
    heading: "Suspension and termination",
    body: (
      <>
        <P>
          You can stop at any time. <C>isy logout</C> disconnects a machine,
          uninstalling the GitHub App ends our access to a repository, and the
          address on <A href="/contact">/contact</A> gets the account and its data
          deleted.
        </P>
        <P>
          We can suspend or close an account that breaks{" "}
          <A href="#acceptable-use">what you must not do</A>, that is being used
          against the service or against another account, or whose payments fail. Where the reason is not abuse we will tell you first and give you a
          chance to put it right. Where it is, we may act first and explain
          afterwards.
        </P>
        <P>
          Closing an account stops future analyses. What happens to the data it
          leaves behind is in the{" "}
          <A href="/privacy#deletion">Privacy Policy</A>.
        </P>
      </>
    ),
  },
  {
    id: "liability",
    heading: "Limitation of liability",
    body: (
      <>
        <P>
          To the fullest extent the law allows, we are not liable for what follows
          from an analysis - for what it said, or for what it failed to say. That
          covers a bug that shipped, a review that missed something, a release that
          went out, work spent on a false positive, and any decision taken on a
          report.
        </P>
        <P>
          We are not liable for indirect, incidental, special or consequential
          loss, for lost profit, revenue, data or goodwill, or for the cost of
          substitute services, however the claim is framed.
        </P>
        <P>
          Our total liability for all claims connected to ISY is capped at what you
          actually paid us in the twelve months before the claim arose. On an
          account that has paid nothing, that cap is nothing.
        </P>
        <P>
          Nothing here excludes liability that cannot be excluded by law -
          including for fraud, or for death or personal injury caused by
          negligence.
        </P>
      </>
    ),
  },
  {
    id: "indemnity",
    heading: "Indemnity",
    body: (
      <P>
        If a claim is brought against us because of content you sent us that you
        had no right to send, or because of the way you used the service, you will
        cover it - the claim itself, and what it reasonably costs us to deal with
        it.
      </P>
    ),
  },
  {
    id: "third-parties",
    heading: "Third-party services",
    body: (
      <P>
        ISY runs on services we do not control: GitHub, the gateway that carries
        our model requests and the vendor behind it, our hosting, and our payment
        provider. Their terms govern their part, and we cannot answer for their
        failures. When one of them changes - an API withdrawn, a model retired -
        the product changes with it.
      </P>
    ),
  },
  {
    id: "changes",
    heading: "Changes to the service and to these terms",
    body: (
      <>
        <P>
          We change the product. Features arrive and features are withdrawn; a
          category of finding can be added, retuned or removed, and what ISY
          reports about the same session may differ between releases. The{" "}
          <A href="#as-is">AS IS</A> section covers that: nothing here is a
          promise that a given finding will keep being found.
        </P>
        <P>
          We also change these terms. The date at the top of this page is the date
          of the last revision. A material change is published here before it takes
          effect, and continuing to use ISY after that is how you accept it. We
          hold no email address for you, so this page is the notice.
        </P>
      </>
    ),
  },
  {
    id: "law",
    heading: "Governing law and disputes",
    body: (
      <>
        <P>
          These terms are governed by the law of Ukraine, and the courts of Ukraine
          have jurisdiction over any dispute arising out of them - without
          prejudice to any right you have as a consumer to bring a claim where you
          live.
        </P>
        <P>
          Before either of us goes anywhere near a court, write to the address on{" "}
          <A href="/contact">/contact</A>. Most of what looks like a dispute is a
          misunderstanding about what a report said.
        </P>
        <P>
          If one part of these terms turns out to be unenforceable, the rest stays
          in force, and the unenforceable part is read down to the narrowest
          meaning that works.
        </P>
      </>
    ),
  },
  {
    id: "contact",
    heading: "How to reach us",
    body: (
      <P>
        Every address we answer on is at <A href="/contact">/contact</A>. What we
        do with the data behind all of this is at <A href="/privacy">/privacy</A>.
      </P>
    ),
  },
]

export default function TermsPage() {
  return (
    <LegalDoc
      title="Terms of Service"
      lead="ISY is a machine reading a machine’s transcript. It is useful, it is not authoritative, and this is where we say so in the words that count."
      updated={UPDATED}
      sections={SECTIONS}
      sibling={{ label: "Privacy Policy", href: "/privacy" }}
    />
  )
}
