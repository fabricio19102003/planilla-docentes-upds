import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'

import { api } from '@/api/client'
import { MIGRATION_DOCUMENTS_KEY, fetchStaffSubmissionFile } from '@/api/hooks/useMigrationDocuments'
import { QUEUE_ENDPOINT, queueParams, type DocumentSide, type QueueQuery, type ReviewQueueResponse } from '@/lib/migrationReviewQueue'
import { fileKind, type FileKind } from '@/lib/migrationSubmissions'

/**
 * One page of the staff review queue with the counters of every status. The query key sits under the migration-documents
 * key, so approving or rejecting (useReviewSubmission) refreshes it; the previous page stays on screen while the next loads.
 */
export function useReviewQueue(query: QueueQuery) {
  const params = queueParams(query)
  return useQuery({
    queryKey: [...MIGRATION_DOCUMENTS_KEY, 'review-queue', params],
    queryFn: async () => (await api.get<ReviewQueueResponse>(QUEUE_ENDPOINT, { params })).data,
    placeholderData: keepPreviousData,
  })
}

export type PreviewStatus = 'loading' | 'ready' | 'failed' | 'external'

export interface DocumentPreview {
  /** `external`: the file is fine but this browser cannot show a PDF inline (most phones), so it is opened in its own tab. */
  status: PreviewStatus
  url: string | null
  kind: FileKind
  retry: () => void
  /** The browser could not draw the file (a corrupt image, a plugin error). */
  markBroken: () => void
}

function canShowPdfInline(): boolean {
  return (navigator as { pdfViewerEnabled?: boolean }).pdfViewerEnabled !== false
}

/**
 * The preview of one document: the file is fetched with the staff token and shown from an object URL that lives while the
 * document is selected and is revoked as soon as the selection (or a retry) changes it.
 */
export function useDocumentPreview(id: number | null, contentType: string, side: DocumentSide = 'front'): DocumentPreview {
  const [attempt, setAttempt] = useState(0)
  const slot = `${id}:${side}:${attempt}`
  const [result, setResult] = useState<{ slot: string; url: string | null } | null>(null)
  const [broken, setBroken] = useState<string | null>(null)
  const kind = fileKind(contentType)

  useEffect(() => {
    if (id === null) return
    let cancelled = false
    let objectUrl: string | null = null
    fetchStaffSubmissionFile(id, side)
      .then((blob) => {
        if (cancelled) return
        objectUrl = URL.createObjectURL(blob)
        setResult({ slot, url: objectUrl })
      })
      .catch(() => { if (!cancelled) setResult({ slot, url: null }) })
    return () => {
      cancelled = true
      if (objectUrl) URL.revokeObjectURL(objectUrl)
      // Back on the same document the old result would point at a revoked URL: start from scratch.
      setResult(null)
      setBroken(null)
    }
  }, [id, side, slot])

  const current = result && result.slot === slot ? result : null
  let status: PreviewStatus = 'loading'
  if (current) {
    if (!current.url || broken === slot || kind === 'other') status = 'failed'
    else status = kind === 'pdf' && !canShowPdfInline() ? 'external' : 'ready'
  }
  return {
    status,
    url: current?.url ?? null,
    kind,
    retry: () => { setBroken(null); setAttempt((value) => value + 1) },
    markBroken: () => setBroken(slot),
  }
}
