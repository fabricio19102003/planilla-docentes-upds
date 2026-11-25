import { blockedRequirement, type BlockedSubject } from '@/lib/reenrollmentState'

/** Subjects the student cannot take yet, each with the prerequisites still to approve (muted: nothing to choose here). */
export function BlockedSubjects({ subjects }: { subjects: BlockedSubject[] }) {
  return (
    <ul className="space-y-1.5 text-sm text-muted-foreground" aria-label="Materias bloqueadas por correlatividades">
      {subjects.map((subject) => (
        <li key={subject.code}>
          <span className="font-medium">{subject.name}</span> <small>{subject.code} · semestre {subject.semester}</small>
          <br />
          <span>{blockedRequirement(subject)}</span>
        </li>
      ))}
    </ul>
  )
}
