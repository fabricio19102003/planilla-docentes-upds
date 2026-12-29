/** `?request=<id>` opens that request's sheet in the re-enrollment inbox: the one parameter every link producer emits. */
export const REQUEST_PARAM = 'request'
/** The student file used to link with `?solicitud=<id>`; the inbox still accepts it so old links keep working. */
export const LEGACY_REQUEST_PARAM = 'solicitud'

export function requestPath(id: number): string {
  return `/reenrollment?${REQUEST_PARAM}=${id}`
}

/** The request a link asks to open: `request` first, `solicitud` as the alias; anything that is not a positive integer opens nothing. */
export function requestIdFromParams(params: URLSearchParams): number | null {
  for (const name of [REQUEST_PARAM, LEGACY_REQUEST_PARAM]) {
    const id = Number(params.get(name))
    if (Number.isInteger(id) && id > 0) return id
  }
  return null
}

export function hasRequestParam(params: URLSearchParams): boolean {
  return params.has(REQUEST_PARAM) || params.has(LEGACY_REQUEST_PARAM)
}

export function withoutRequestParams(current: URLSearchParams): URLSearchParams {
  const next = new URLSearchParams(current)
  next.delete(REQUEST_PARAM)
  next.delete(LEGACY_REQUEST_PARAM)
  return next
}

/** `?change=<id>` opens that change of a completed request on the «Cambios» tab. */
export const CHANGE_PARAM = 'change'

export function changePath(id: number): string {
  return `/reenrollment?${CHANGE_PARAM}=${id}`
}

export function changeIdFromParams(params: URLSearchParams): number | null {
  const id = Number(params.get(CHANGE_PARAM))
  return Number.isInteger(id) && id > 0 ? id : null
}

export function withoutChangeParam(current: URLSearchParams): URLSearchParams {
  const next = new URLSearchParams(current)
  next.delete(CHANGE_PARAM)
  return next
}
