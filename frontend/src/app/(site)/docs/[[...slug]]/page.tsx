import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"

import { cn } from "@/lib/utils"
import { Footer, TopBar } from "@/components/landing/chrome"

import { DOCS, docHref, type Doc } from "../content"

/** Group labels in rail order. Membership is the `group` field on each page. */
const GROUPS = [...new Set(DOCS.map((doc) => doc.group))]

/** One static page per entry; `[]` is `/docs` itself. */
export function generateStaticParams() {
  return DOCS.map((doc) => ({ slug: doc.slug ? [doc.slug] : [] }))
}

function docOf(slug: string[] | undefined) {
  return DOCS.find((doc) => doc.slug === (slug?.join("/") ?? ""))
}

export async function generateMetadata({
  params,
}: PageProps<"/docs/[[...slug]]">): Promise<Metadata> {
  const doc = docOf((await params).slug)
  if (!doc) return {}
  return { title: `ISY — ${doc.title.toLowerCase()}`, description: doc.lead }
}

/**
 * The left rail: every page, grouped, with the current one marked. It is the
 * same list on every page, so it is rendered from `DOCS` rather than written
 * out — and it is a `nav` of plain links, which is what makes the whole of
 * `/docs` work with no client JavaScript at all.
 */
function DocNav({ active }: { active: Doc }) {
  return (
    <nav aria-label="Documentation" className="grid gap-l-stack-lg">
      {GROUPS.map((group) => (
        <div key={group} className="grid gap-2">
          <p className="eyebrow text-fg-muted">{group}</p>
          <ul className="grid border-l border-border-subtle">
            {DOCS.filter((doc) => doc.group === group).map((doc) => {
              const current = doc.slug === active.slug
              return (
                <li key={doc.slug} className="-ml-px">
                  <Link
                    href={docHref(doc)}
                    aria-current={current ? "page" : undefined}
                    className={cn(
                      "block border-l py-1.5 pl-3 text-l-caption transition-colors duration-[var(--duration-base)] ease-out hover:duration-[var(--duration-fast)]",
                      current
                        ? "border-fg-strong text-fg-strong"
                        : "border-transparent text-fg-muted hover:text-fg"
                    )}
                  >
                    {doc.title}
                  </Link>
                </li>
              )
            })}
          </ul>
        </div>
      ))}
    </nav>
  )
}

/**
 * A docs page: the rail of pages on the left, one 768px column of prose, and
 * the headings of this page on the right.
 *
 * The rails are `sticky` under the landing's own bar rather than `fixed`, so
 * they scroll with a short page and stand still on a long one; each is given
 * the viewport minus that bar as its height, which is also what draws the
 * vertical rule beside the column. Below `lg` the left rail folds into a
 * native `details` — the reader still needs the way to the other pages, and a
 * disclosure element is one that needs no script.
 *
 * Every anchor target carries `scroll-mt-24`: the bar is 64px of sticky
 * chrome, and without the margin a jump to `#keys` lands the heading under it.
 */
export default async function DocsPage({ params }: PageProps<"/docs/[[...slug]]">) {
  const doc = docOf((await params).slug)
  if (!doc) notFound()

  const index = DOCS.indexOf(doc)
  const prev = DOCS[index - 1]
  const next = DOCS[index + 1]

  return (
    <div className="w-full">
      <TopBar skipTo="#content" />

      <details className="border-b border-border-subtle px-l-gutter-sm py-3 lg:hidden">
        <summary className="cursor-pointer text-l-caption text-fg-muted">
          Docs <span className="text-fg-strong">{doc.title}</span>
        </summary>
        <div className="pt-l-stack pb-l-stack-sm">
          <DocNav active={doc} />
        </div>
      </details>

      {/* Wider than `--container-l`: the landing's 1200px holds one column, and
          three of them — 208 + 768 + 192 plus gutters — do not fit in it, so the
          768px measure would only ever be reached on paper. */}
      <div className="mx-auto flex w-full max-w-[1440px] gap-l-gutter px-l-gutter-sm md:px-l-gutter">
        <aside className="sticky top-16 hidden h-[calc(100dvh-4rem)] w-[13rem] shrink-0 overflow-y-auto border-r border-border-subtle py-l-block pr-l-gutter-sm scrollbar-none lg:block">
          <DocNav active={doc} />
        </aside>

        <main id="content" className="min-w-0 flex-1 py-l-block">
          <article className="mx-auto grid max-w-[768px] gap-l-block">
            <header className="grid gap-l-stack">
              <p className="eyebrow text-fg-muted">{doc.group}</p>
              <h1 className="text-l-h1-sm font-medium text-balance text-fg-strong md:text-l-h1">
                {doc.title}
              </h1>
              <p className="text-l-lead-sm text-fg-muted md:text-l-lead">{doc.lead}</p>
            </header>

            {doc.sections.map((section) => (
              <section key={section.id} id={section.id} className="grid gap-l-stack scroll-mt-24">
                <h2 className="text-l-h3 font-medium text-fg-strong">{section.heading}</h2>
                {section.body}
              </section>
            ))}

            <nav
              aria-label="Nearby pages"
              className="grid gap-l-stack-sm border-t border-border-subtle pt-l-stack md:grid-cols-2"
            >
              {[prev, next].map((sibling, side) =>
                sibling ? (
                  <Link
                    key={sibling.slug}
                    href={docHref(sibling)}
                    className={cn(
                      "grid gap-1 rounded-landing border border-border-subtle px-4 py-3 transition-colors duration-[var(--duration-base)] ease-out hover:border-border-strong hover:duration-[var(--duration-fast)]",
                      side === 1 && "md:col-start-2 md:text-right"
                    )}
                  >
                    <span className="text-l-meta text-fg-muted">
                      {side === 0 ? "Previous" : "Next"}
                    </span>
                    <span className="text-l-body text-fg-strong">{sibling.title}</span>
                  </Link>
                ) : null
              )}
            </nav>
          </article>
        </main>

        <aside className="sticky top-16 hidden h-[calc(100dvh-4rem)] w-[12rem] shrink-0 overflow-y-auto py-l-block pl-l-gutter-sm scrollbar-none xl:block">
          <p className="eyebrow mb-3 text-fg-muted">On this page</p>
          <ul className="grid gap-2">
            {doc.sections.map((section) => (
              <li key={section.id}>
                <a
                  href={`#${section.id}`}
                  className="block text-l-caption text-fg-muted transition-colors duration-[var(--duration-base)] ease-out hover:text-fg-strong hover:duration-[var(--duration-fast)]"
                >
                  {section.heading}
                </a>
              </li>
            ))}
          </ul>
        </aside>
      </div>

      <Footer />
    </div>
  )
}
