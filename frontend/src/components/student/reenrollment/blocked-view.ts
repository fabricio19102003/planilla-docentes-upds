// The view of the blocked subjects of Rematrícula (qa-feedback S5): each subject with the prerequisites still to approve,
// the plain reason, the next step and, when an intensive course is offered for a missing prerequisite, the way to it.
// Pure: runs under node --test.

import { tEs, type MessageKey, type Translate } from '../../../i18n/student/core.ts'
import { seasonTone, type SeasonTone } from '../courses/course-season.ts'
import { INTENSIVE_PATH } from '../../../lib/studentIntensive.ts'
import type { BlockedSubject, CurriculumItem } from '../../../lib/reenrollmentState.ts'

export type PrerequisiteState = 'recursado' | 'pendiente' | 'missing'

export interface BlockedPrerequisite {
  code: string
  /** null when the portal does not know the subject (the student never took or was offered it). */
  name: string | null
  state: PrerequisiteState
  stateLabel: string
}

export interface BlockedItem {
  code: string
  name: string
  semesterLabel: string
  prerequisites: BlockedPrerequisite[]
  prerequisitesLabel: string
  /** Why the student cannot take it yet. */
  explanation: string
  /** «Aprueba Anatomía Humana I para poder llevarla.» */
  nextStep: string
  /** «Hay un curso de verano para Anatomía Humana I», with the page of the intensive courses; null when none is offered. */
  intensive: { to: string; label: string; season: SeasonTone } | null
}

export interface BlockedView {
  count: number
  /** «Materias bloqueadas (2)». */
  title: string
  description: string
  items: BlockedItem[]
}

type Named = Pick<CurriculumItem, 'code' | 'name'>

interface BlockedContext {
  recursado: Named[]
  pending: Named[]
  /** Every subject the portal can name: the offered ones, the blocked ones. */
  known: Named[]
  /** The courses offered to the student (the intensive courses list). */
  courses: { status: string; term_code: string; subject: { code: string; name: string } }[]
}

const SEASON_KEY: Record<SeasonTone, MessageKey> = {
  summer: 'blocked.intensive.summer', winter: 'blocked.intensive.winter', other: 'blocked.intensive.other',
}

function joinNames(names: string[], t: Translate): string {
  if (names.length < 2) return names.join('')
  return `${names.slice(0, -1).join(', ')} ${t('blocked.and')} ${names[names.length - 1]}`
}

/** Subjects held back by unapproved prerequisites, as the section of the page draws them. */
export function blockedSubjectsView(subjects: BlockedSubject[], context: BlockedContext, t: Translate = tEs): BlockedView {
  const names = new Map<string, string>()
  for (const subject of [...context.known, ...subjects]) if (subject.code) names.set(subject.code, subject.name)
  const stateOf = (code: string): PrerequisiteState =>
    context.recursado.some((item) => item.code === code) ? 'recursado'
      : context.pending.some((item) => item.code === code) ? 'pendiente' : 'missing'
  const offers = context.courses.filter((course) => course.status === 'open')

  return {
    count: subjects.length,
    title: t('rm.blockedTitle', { n: subjects.length }),
    description: t('rm.blockedDesc'),
    items: subjects.map((subject) => {
      const prerequisites = subject.missing.map((code): BlockedPrerequisite => {
        const state = stateOf(code)
        return { code, name: names.get(code) ?? null, state, stateLabel: t(`blocked.state.${state}`) }
      })
      const many = prerequisites.length > 1
      const offer = offers.find((course) => subject.missing.includes(course.subject.code))
      const season = offer ? seasonTone(offer.term_code) : 'other'
      return {
        code: subject.code,
        name: subject.name,
        semesterLabel: t('subject.semester', { n: subject.semester }),
        prerequisites,
        prerequisitesLabel: t(many ? 'blocked.prereq.many' : 'blocked.prereq.one'),
        explanation: t(many ? 'blocked.why.many' : 'blocked.why.one'),
        nextStep: t('blocked.next', { list: joinNames(prerequisites.map((item) => item.name ?? item.code), t) }),
        intensive: offer
          ? { to: INTENSIVE_PATH, label: t(SEASON_KEY[season], { subject: offer.subject.name }), season }
          : null,
      }
    }),
  }
}
