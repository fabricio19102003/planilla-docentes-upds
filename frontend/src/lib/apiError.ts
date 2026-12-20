// Server reasons for the failed actions of the finance screens (UX wave 1, S3).
// FastAPI answers `detail` as a plain string (HTTPException), as a list of validation items (422) or as an object
// with a `message` (and sometimes `errors`) when the service has more than one thing to say. Every shape renders
// as plain text; a download answers the same JSON, wrapped in a Blob.

type ValidationItem = { msg?: unknown }

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

export function detailMessage(detail: unknown): string | null {
  const plain = text(detail)
  if (plain) return plain
  if (Array.isArray(detail)) {
    const messages = detail
      .map((item: ValidationItem) => text(item?.msg)?.replace(/^Value error, /, '') ?? null)
      .filter((message): message is string => message !== null)
    return messages.length ? messages.join(' · ') : null
  }
  if (detail && typeof detail === 'object') {
    const { message, errors } = detail as { message?: unknown; errors?: unknown }
    const lead = text(message)
    const extra = Array.isArray(errors) ? errors.map(text).filter((item): item is string => item !== null) : []
    const parts = [lead, ...extra].filter((part): part is string => part !== null)
    return parts.length ? parts.join(' ') : null
  }
  return null
}

/** The server's reason for a failed request, or `fallback` when it did not give one. */
export function describeApiError(error: unknown, fallback: string): string {
  const detail = (error as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail
  return detailMessage(detail) ?? fallback
}

/** Same as `describeApiError` for requests made with `responseType: 'blob'`, whose error body arrives as a Blob. */
export async function describeBlobApiError(error: unknown, fallback: string): Promise<string> {
  const data = (error as { response?: { data?: unknown } })?.response?.data
  if (typeof Blob !== 'undefined' && data instanceof Blob) {
    try {
      const parsed = JSON.parse(await data.text()) as { detail?: unknown }
      return detailMessage(parsed?.detail) ?? fallback
    } catch {
      return fallback
    }
  }
  return describeApiError(error, fallback)
}
