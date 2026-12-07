import { CalendarClock, History, Repeat } from 'lucide-react'

import { itemGroupLabel, itemScheduleLines, type CurriculumItem, type RequestItem } from '@/lib/reenrollmentState'

interface ExtraSubjectProps {
  subject: CurriculumItem
  kind: 'recursado' | 'pendiente'
  /** The request item once sent; its group stays empty until Registro assigns one. */
  item: RequestItem | undefined
}

function ExtraSubject({ subject, kind, item }: ExtraSubjectProps) {
  const Icon = kind === 'recursado' ? Repeat : History
  const assigned = Boolean(item?.group)
  return (
    <li className="rm-rec" data-on="">
      <div className="rm-rec-top">
        <span aria-hidden="true" className="rm-rec-tile"><Icon /></span>
        <div className="rm-rec-id">
          <h3>{subject.name}</h3>
          <p>{subject.code && <code>{subject.code}</code>}{subject.code && ' · '}semestre {subject.semester}</p>
        </div>
        <span className="rm-pill" data-tone={assigned ? 'ok' : 'warn'}>
          <span aria-hidden="true" className="rm-pill-dot" />
          {item ? (assigned ? itemGroupLabel(item) : 'Grupo por asignar') : 'Registro la inscribe'}
        </span>
      </div>
      <p className="rm-rec-sched">
        <CalendarClock aria-hidden="true" />
        {item ? itemScheduleLines(item).join(' · ') : 'Horario por asignar'}
      </p>
    </li>
  )
}

interface ExtraSubjectsProps {
  recursado: CurriculumItem[]
  pending: CurriculumItem[]
  items: RequestItem[]
}

/**
 * The recursado and pendiente subjects the student takes besides their semester. Nothing is chosen here: Registro
 * enrolls them, assigns the group and the schedule appears once it does («Horario por asignar» until then).
 */
export function ExtraSubjects({ recursado, pending, items }: ExtraSubjectsProps) {
  const itemOf = (subject: CurriculumItem) => items.find((item) => item.subject_code === subject.code)
  return (
    <div className="rm-extra">
      <p className="rm-extra-intro">
        No te preocupes: Registro las inscribe y te asigna el grupo y el horario. Cuando estén asignadas
        vas a ver el detalle acá.
      </p>
      {recursado.length > 0 && (
        <>
          <h3 className="rm-extra-title">Materias para recursar</h3>
          <ul className="rm-recs" aria-label="Materias para recursar">
            {recursado.map((subject) => <ExtraSubject key={subject.code ?? subject.name} subject={subject} kind="recursado" item={itemOf(subject)} />)}
          </ul>
        </>
      )}
      {pending.length > 0 && (
        <>
          <h3 className="rm-extra-title">Materias pendientes</h3>
          <ul className="rm-recs" aria-label="Materias pendientes">
            {pending.map((subject) => <ExtraSubject key={subject.code ?? subject.name} subject={subject} kind="pendiente" item={itemOf(subject)} />)}
          </ul>
        </>
      )}
    </div>
  )
}
