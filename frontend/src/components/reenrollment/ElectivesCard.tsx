import { useAcademicCollection } from '@/api/hooks/useAcademicManagement'
import { useAssignElective, useWindowElectives } from '@/api/hooks/useReenrollment'
import { Alert, AlertTitle } from '@/components/ui/alert'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Label } from '@/components/ui/label'
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from '@/components/ui/select'
import { electiveSlotLabel, electivesSummary } from '@/lib/reenrollmentState'
import { apiErrorMessage } from '@/lib/userCredentials'

/** The admin fixes the subject of each elective slot of the curriculum for the selected window. */
export function ElectivesCard({ windowId }: { windowId: number }) {
  const electives = useWindowElectives(windowId)
  const subjects = useAcademicCollection('subjects')
  const assign = useAssignElective(windowId)
  if (electives.isError) return <Alert variant="error" role="alert"><AlertTitle>{apiErrorMessage(electives.error, 'No se pudieron cargar las electivas.')}</AlertTitle></Alert>
  if (!electives.data) return null
  const { term_code, slots } = electives.data
  const options = (subjects.data ?? []).filter((subject) => subject.active)
  // «Sin asignar» clears the slot; the current subject stays listed even when it is no longer active.
  const subjectItems = (current: { id: number; code: string; name: string } | null | undefined) => [
    { value: null, label: 'Sin asignar' },
    ...(current && !options.some((subject) => subject.id === current.id) ? [{ value: String(current.id), label: `${current.code} · ${current.name}` }] : []),
    ...options.map((subject) => ({ value: String(subject.id), label: `${subject.code} · ${subject.name}` })),
  ]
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
                <Select value={slot.subject ? String(slot.subject.id) : null} items={subjectItems(slot.subject)}
                  disabled={assign.isPending || subjects.isLoading}
                  onValueChange={(value) => assign.mutate({ slotId: slot.slot_id, subjectId: value ? Number(value) : null })}>
                  <SelectTrigger id={`elective-${slot.slot_id}`}><SelectValue /></SelectTrigger>
                  <SelectPopup>
                    {subjectItems(slot.subject).map((item) => <SelectItem key={item.value ?? 'none'} value={item.value}>{item.label}</SelectItem>)}
                  </SelectPopup>
                </Select>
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
