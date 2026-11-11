import { NextResponse } from "next/server"

import { NotFound, api } from "@/lib/api"
import { highlightTranscript } from "@/lib/highlight"
import type { TranscriptData } from "@/lib/isy"

/**
 * The drawer's contents, on demand.
 *
 * It sits on the page's own route rather than behind `lib/api.ts`, because the
 * transcript has to be tokenized before it crosses into the browser - Shiki's
 * grammars are megabytes (`lib/highlight.ts`) - and a client component cannot
 * do that for itself. The report page ships without any of this.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await params

  let data: TranscriptData
  try {
    data = await api<TranscriptData>(
      `/api/v1/reports/${encodeURIComponent(id)}/transcript`,
    )
  } catch (error) {
    if (error instanceof NotFound) {
      return NextResponse.json({ error: "no such report" }, { status: 404 })
    }
    throw error
  }

  return NextResponse.json(
    { transcript: await highlightTranscript(data.transcript) },
    {
      // A finished report does not change, and tokenizing it again costs the
      // Shiki pass as well as the fetch. Private: the link is the access.
      headers: { "cache-control": "private, max-age=300" },
    },
  )
}
