import { useAcademicCollection } from '@/api/hooks/useAcademicManagement'
import { useAssignElective, useWindowElectives } from '@/api/hooks/useReenrollment'
import { Alert, AlertTitle } from '@/components/ui/alert'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Label } from '@/components/ui/label'
import { electiveSlotLabel, electivesSummary } from '@/lib/reenrollmentState'
import { apiErrorMessage } from '@/lib/userCredentials'

const selectClass = 'h-9 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'

/** The admin fixes the subject of each elective slot of the curriculum for the selected window. */
export function ElectivesCard({ windowId }: { windowId: number }) {
  const electives = useWindowElectives(windowId)
  const subjects = useAcademicCollection('subjects')
  const assign = useAssignElective(windowId)
  if (electives.isError) return <Alert variant="error" role="alert"><AlertTitle>{apiErrorMessage(electives.error, 'No se pudieron cargar las electivas.')}</AlertTitle></Alert>
  if (!electives.data) return null
  const { term_code, slots } = electives.data
  const options = (subjects.data ?? []).filter((subject) => subject.active)
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Electivas de {term_code}</CardTitle>
        <CardDescription>
          {electivesSummary(slots)} El estudiante ve la materia asignada en su lista del semestre; sin materia, ve el espacio de la malla.
        </CardDescription>
      </CardHeader>
      {slots.length > 0 && (
        <CardContent className="space-y-3">
          <ul className="divide-y rounded-lg border" aria-label="Electivas de la malla">
            {slots.map((slot) => (
              <li key={slot.slot_id} className="grid items-center gap-2 px-4 py-3 sm:grid-cols-[1fr_minmax(0,22rem)]">
                <Label htmlFor={`elective-${slot.slot_id}`} className="font-medium text-foreground">{electiveSlotLabel(slot)}</Label>
                <select id={`elective-${slot.slot_id}`} className={selectClass} value={slot.subject?.id ?? ''}
                  disabled={assign.isPending || subjects.isLoading}
                  onChange={(event) => assign.mutate({ slotId: slot.slot_id, subjectId: event.target.value ? Number(event.target.value) : null })}>
                  <option value="">Sin asignar</option>
                  {slot.subject && !options.some((subject) => subject.id === slot.subject?.id) && (
                    <option value={slot.subject.id}>{slot.subject.code} · {slot.subject.name}</option>
                  )}
                  {options.map((subject) => <option key={subject.id} value={subject.id}>{subject.code} · {subject.name}</option>)}
                </select>
              </li>
            ))}
          </ul>
          {subjects.isError && <Alert variant="error" role="alert"><AlertTitle>No se pudo cargar el catálogo de materias.</AlertTitle></Alert>}
          {assign.isError && <Alert variant="error" role="alert"><AlertTitle>{apiErrorMessage(assign.error, 'No se pudo asignar la electiva.')}</AlertTitle></Alert>}
        </CardContent>
      )}
    </Card>
  )
}
