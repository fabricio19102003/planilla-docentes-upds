import { ArrowRight, Lock, Snowflake, Sun } from 'lucide-react'
import { Link } from 'react-router-dom'

import { useStudentT } from '@/i18n/student/useStudentLanguage'
import type { BlockedSubject, CurriculumItem } from '@/lib/reenrollmentState'
import { blockedSubjectsView } from './blocked-view'

interface BlockedSubjectsProps {
  subjects: BlockedSubject[]
  /** The subjects of the offer of this window (regular, recursado, pending): they give the prerequisites a name and a state. */
  recursado: CurriculumItem[]
  pending: CurriculumItem[]
  known: CurriculumItem[]
  /** The intensive courses offered to the student; empty while they load or when they cannot be read. */
  courses: { status: string; term_code: string; subject: { code: string; name: string } }[]
}

/**
 * The subjects the student cannot take yet, as their own section: a lock, the count, each subject with the prerequisites
 * still to approve as chips (code, name, state), why, what to do next and, when an intensive course is offered for a missing
 * prerequisite, the link to it. Nothing here is a choice, so there is nothing to check.
 */
export function BlockedSubjects({ subjects, recursado, pending, known, courses }: BlockedSubjectsProps) {
  const t = useStudentT()
  const view = blockedSubjectsView(subjects, { recursado, pending, known, courses }, t)
  return (
    <section id="rm-blocked" className="rm-blocked" aria-labelledby="rm-blocked-title">
      <header className="rm-blocked-head">
        <span aria-hidden="true" className="rm-blocked-lock"><Lock /></span>
        <div>
          <h2 id="rm-blocked-title" className="rm-sec-title">{view.title}</h2>
          <p className="rm-sec-desc">{view.description}</p>
        </div>
      </header>
      <ul className="rm-blocked-list" aria-label={t('blocked.label')}>
        {view.items.map((item) => (
          <li key={item.code} className="rm-blocked-card">
            <div className="rm-blocked-id">
              <b>{item.name}</b>
              <small><code>{item.code}</code> · {item.semesterLabel}</small>
            </div>
            <p className="rm-blocked-why">{item.explanation}</p>
            <div className="rm-blocked-prereq">
              <p className="rm-blocked-prereq-label">{item.prerequisitesLabel}</p>
              <ul className="rm-blocked-chips">
                {item.prerequisites.map((prerequisite) => (
                  <li key={prerequisite.code} className="rm-blocked-chip" data-state={prerequisite.state}>
                    <code>{prerequisite.code}</code>
                    {prerequisite.name && <span>{prerequisite.name}</span>}
                    <em>{prerequisite.stateLabel}</em>
                  </li>
                ))}
              </ul>
            </div>
            <p className="rm-blocked-next"><ArrowRight aria-hidden="true" />{item.nextStep}</p>
            {item.intensive && (
              <Link to={item.intensive.to} className="rm-blocked-link">
                {item.intensive.season === 'winter' ? <Snowflake aria-hidden="true" /> : <Sun aria-hidden="true" />}
                {item.intensive.label}
                <ArrowRight aria-hidden="true" />
              </Link>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}
