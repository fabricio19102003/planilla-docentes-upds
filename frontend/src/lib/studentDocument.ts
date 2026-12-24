// The identity document of a student: migratory (foreign) or cédula de identidad, front and back (national).
// Pure: runs under node --test.

import { tEs, type MessageKey, type Translate } from '../i18n/student/core.ts'
import { submissionTimeline, type MigrationSubmission, type SubmissionAlternative, type TimelineEntry } from './migrationSubmissions.ts'

export const CEDULA_ALTERNATIVE = 'cedula_identidad'

export type DocumentKind = 'migratorio' | 'cedula'
export type StudentAlternative = SubmissionAlternative | typeof CEDULA_ALTERNATIVE

export type StudentSubmission = Omit<MigrationSubmission, 'alternative'> & {
  alternative: StudentAlternative
  document_kind?: DocumentKind
  has_back?: boolean
  back_original_name?: string | null
  back_content_type?: string | null
  back_size_bytes?: number | null
}

interface DocumentCopy {
  title: MessageKey
  lead: MessageKey
  consent: MessageKey
  declare: MessageKey
  /** Liability, what the university can do, the law and the data: the folded full text. */
  details: readonly MessageKey[]
  approved: MessageKey
  received: MessageKey
}

// Every change of the consent or detail texts needs a new consent version in the backend and in docs/legal.
export const DOCUMENT_COPY: Record<DocumentKind, DocumentCopy> = {
  migratorio: {
    title: 'msc.title', lead: 'msc.lead', consent: 'msc.consent', declare: 'msc.declare',
    details: ['msc.terms.liability', 'msc.terms.outcome', 'msc.terms.law', 'msc.terms.data'],
    approved: 'msc.approved', received: 'msc.receivedText',
  },
  cedula: {
    title: 'ced.title', lead: 'ced.lead', consent: 'ced.consent', declare: 'msc.declare',
    details: ['msc.terms.liability', 'ced.terms.outcome', 'msc.terms.law', 'ced.terms.data'],
    approved: 'ced.approved', received: 'ced.receivedText',
  },
}

/** Which side of the cédula a server refusal is about («Anverso: …», «Verso: …»). */
export function sideOfError(message: string | null | undefined): 'front' | 'back' | null {
  if (/^(Anverso|Frente):/.test(message ?? '')) return 'front'
  return /^(Reverso|Verso):/.test(message ?? '') ? 'back' : null
}

/** The student has to upload: there is no document, or it was rejected or expired. */
export function documentNeeded(status: string | undefined): boolean {
  return status === 'sin_documento' || status === 'rechazado' || status === 'vencido'
}

interface CedulaDraft {
  front: unknown
  back: unknown
  frontProblem: string | null
  backProblem: string | null
  consent: boolean
  declaration: boolean
}

/** The one thing the cédula form still asks for, or null; a file problem speaks by itself on its side. */
export function cedulaHint({ front, back, frontProblem, backProblem, consent, declaration }: CedulaDraft, t: Translate = tEs): string | null {
  if (frontProblem || backProblem) return null
  if (front === null) return t('doc.pickFront')
  if (back === null) return t('doc.pickBack')
  if (!consent) return t('msc.acceptConsent')
  return declaration ? null : t('msc.acceptDeclaration')
}

const LABEL_KEYS: Record<string, MessageKey> = {
  visto_fronterizo: 'mig.alt.visto_fronterizo.label',
  documento_mercosur: 'mig.alt.documento_mercosur.label',
  constancia_tramite: 'mig.alt.constancia_tramite.label',
  [CEDULA_ALTERNATIVE]: 'mig.alt.cedula_identidad.label',
}

export function documentLabel(alternative: string, t: Translate = tEs): string {
  return t(LABEL_KEYS[alternative] ?? 'mig.fileKind.other')
}

/** The shared timeline of submissions; it reads status and dates only, so the cédula goes through it too. */
export function documentTimeline(items: StudentSubmission[], today: string, t: Translate = tEs): (Omit<TimelineEntry, 'item'> & { item: StudentSubmission })[] {
  return submissionTimeline(items as unknown as MigrationSubmission[], today, t)
    .map((entry) => ({ ...entry, item: entry.item as unknown as StudentSubmission }))
}
