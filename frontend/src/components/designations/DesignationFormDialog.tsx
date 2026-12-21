import { useState } from 'react'
import { Plus, Trash2, TriangleAlert } from 'lucide-react'

import { useAcademicTeacherSearch } from '@/api/hooks/useAcademicManagement'
import { useCreateDesignation, useSetDesignationClassroom, useUpdateDesignation } from '@/api/hooks/useDesignationAdmin'
import type { DesignationAdminItem, DesignationAdminMutation } from '@/api/types'
import { TeacherCombobox } from '@/components/academic-management/TeacherCombobox'
import { ClassroomCombobox } from '@/components/designations/ClassroomCombobox'
import { DesignationProblems } from '@/components/designations/DesignationProblems'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from '@/components/ui/select'
import { TEACHER_SEARCH_PAGE_SIZE } from '@/lib/academicManagementState'
import {
  DAY_OPTIONS,
  SEMESTER_OPTIONS,
  academicHours,
  detectDesignationType,
  emptySlot,
  errorDetails,
  formFieldIssues,
  formToPayload,
  hasOnlyClassroomChange,
  suggestedMonthlyHours,
  suggestedSemesterHours,
  weeklyHours,
  type DesignationForm,
  type ProblemDetails,
  type SlotForm,
} from '@/lib/designationAdminState'
import type { DesignationRoomItem } from '@/lib/designationRoomImport'
import { firstIssue, focusIssue, issueFor, issuesSummary, type FieldIssue } from '@/lib/formValidation'

const DAY_ITEMS = DAY_OPTIONS.map((day) => ({ value: day.value, label: day.label }))
const TYPE_ITEMS = [{ value: 'regular', label: 'Teoría' }, { value: 'practice', label: 'Práctica' }]
const semesterLabel = (value: string) => value.charAt(0) + value.slice(1).toLowerCase()
const GROUP_SUGGESTIONS = ['M-1', 'M-2', 'M-3', 'M-4', 'T-1', 'T-2', 'T-3', 'N-1', 'N-2', 'N-3', 'G.E.', 'EXTRA']

/** Message of an invalid field, tied to its control through `aria-describedby`. */
function FieldIssueText({ issues, id }: { issues: FieldIssue[]; id: string }) {
  const issue = issueFor(issues, id)
  if (!issue) return null
  return <p id={`${id}-error`} className="mt-1 text-xs text-destructive-foreground">{issue.message}</p>
}

const invalidProps = (issues: FieldIssue[], id: string) =>
  issueFor(issues, id) ? { 'aria-invalid': true as const, 'aria-describedby': `${id}-error` } : {}

function Section({ title, description, children }: { title: string; description?: string; children: React.ReactNode }) {
  return (
    <fieldset className="flex flex-col gap-3 rounded-lg border p-4">
      <legend className="px-1 text-sm font-semibold text-foreground">{title}</legend>
      {description && <p className="-mt-1 text-xs text-muted-foreground">{description}</p>}
      {children}
    </fieldset>
  )
}

function SlotRow({ index, slot, issues, canRemove, onChange, onRemove }: {
  index: number
  slot: SlotForm
  issues: FieldIssue[]
  canRemove: boolean
  onChange: (slot: SlotForm) => void
  onRemove: () => void
}) {
  const hours = academicHours(slot.hora_inicio, slot.hora_fin)
  const label = `Bloque ${index + 1}`
  return (
    <div className="grid grid-cols-2 items-end gap-2 sm:grid-cols-[1.3fr_1fr_1fr_auto_auto]">
      <div className="col-span-2 sm:col-span-1">
        <Label htmlFor={`slot-${index}-day`} className="text-xs">{label}: día</Label>
        <Select value={slot.dia || null} items={DAY_ITEMS} onValueChange={(value) => onChange({ ...slot, dia: value ?? '' })}>
          <SelectTrigger id={`slot-${index}-day`} {...invalidProps(issues, `slot-${index}-day`)}><SelectValue placeholder="Elige un día" /></SelectTrigger>
          <SelectPopup>
            {DAY_ITEMS.map((day) => <SelectItem key={day.value} value={day.value}>{day.label}</SelectItem>)}
          </SelectPopup>
        </Select>
        <FieldIssueText issues={issues} id={`slot-${index}-day`} />
      </div>
      <div>
        <Label htmlFor={`slot-${index}-start`} className="text-xs">Desde</Label>
        <Input id={`slot-${index}-start`} type="time" value={slot.hora_inicio} onChange={(event) => onChange({ ...slot, hora_inicio: event.target.value })} {...invalidProps(issues, `slot-${index}-start`)} />
        <FieldIssueText issues={issues} id={`slot-${index}-start`} />
      </div>
      <div>
        <Label htmlFor={`slot-${index}-end`} className="text-xs">Hasta</Label>
        <Input id={`slot-${index}-end`} type="time" value={slot.hora_fin} onChange={(event) => onChange({ ...slot, hora_fin: event.target.value })} {...invalidProps(issues, `slot-${index}-end`)} />
        <FieldIssueText issues={issues} id={`slot-${index}-end`} />
      </div>
      <p className="pb-2 text-sm tabular-nums text-muted-foreground" aria-live="polite">= {hours} h</p>
      <Button type="button" size="icon" variant="ghost" aria-label={`Quitar ${label.toLowerCase()}`} disabled={!canRemove} onClick={onRemove}>
        <Trash2 aria-hidden="true" />
      </Button>
    </div>
  )
}

export interface DesignationFormDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Item being edited; null creates a new designation. */
  item: DesignationRoomItem | null
  initialForm: DesignationForm
  subjects: string[]
  onSaved: (result: DesignationAdminMutation, mode: 'create' | 'edit') => void
  onFinalizeInstead?: (item: DesignationAdminItem) => void
}

export function DesignationFormDialog({ open, onOpenChange, item, initialForm, subjects, onSaved, onFinalizeInstead }: DesignationFormDialogProps) {
  const [form, setForm] = useState<DesignationForm>(initialForm)
  const [typeTouched, setTypeTouched] = useState(Boolean(item))
  const [problems, setProblems] = useState<ProblemDetails | null>(null)
  // After the first failed save the issues follow the form, so each mark disappears as soon as its field is fixed.
  const [checked, setChecked] = useState(false)
  const [teacherSearch, setTeacherSearch] = useState('')
  const [teacherPage, setTeacherPage] = useState(1)
  const teachers = useAcademicTeacherSearch(teacherSearch, teacherPage, 'active')
  const create = useCreateDesignation()
  const update = useUpdateDesignation()
  const setClassroom = useSetDesignationClassroom()
  const saving = create.isPending || update.isPending || setClassroom.isPending
  const editing = item !== null
  const editBlocked = editing && !item.actions.edit.allowed
  const datesLocked = editing && !item.actions.edit_dates.allowed
  const weekly = weeklyHours(form.slots)
  const monthlySuggestion = suggestedMonthlyHours(weekly)
  const semesterSuggestion = suggestedSemesterHours(Number(form.monthlyHours) || monthlySuggestion)
  const issues = checked ? formFieldIssues(form) : []
  // The reason of each issue is under its field; the summary next to the buttons only counts them.
  const summaryProblems: ProblemDetails | null = problems ?? (issues.length
    ? { title: `${issuesSummary(issues)} Revisa los campos marcados.`, items: [] }
    : null)
  const semesterItems = [...new Set([...SEMESTER_OPTIONS, ...(form.semester ? [form.semester] : [])])].map((value) => ({ value, label: semesterLabel(value) }))

  const set = <K extends keyof DesignationForm>(key: K, value: DesignationForm[K]) => {
    setProblems(null)
    setForm((current) => ({ ...current, [key]: value }))
  }

  const setSubject = (subject: string) => {
    setProblems(null)
    setForm((current) => ({
      ...current,
      subject,
      designationType: typeTouched ? current.designationType : detectDesignationType(subject),
    }))
  }

  const setSlot = (index: number, slot: SlotForm) =>
    set('slots', form.slots.map((current, position) => (position === index ? slot : current)))

  const save = () => {
    const onError = (error: unknown) => setProblems(errorDetails(error, 'No se pudo guardar la designación.'))
    if (editing && hasOnlyClassroomChange(form, item)) {
      // The classroom has its own endpoint: it leaves the rest of the record (and any payroll lock) alone.
      setClassroom.mutate({ id: item.id, classroomId: form.classroomId }, { onSuccess: (result) => onSaved(result!, 'edit'), onError })
      return
    }
    if (editBlocked) return
    const found = formFieldIssues(form)
    setChecked(true)
    if (found.length) {
      setProblems(null)
      focusIssue(firstIssue(found))
      return
    }
    const body = formToPayload(form)
    if (editing) {
      update.mutate({ id: item.id, body }, { onSuccess: (result) => onSaved(result!, 'edit'), onError })
    } else {
      // A new designation with no room sends no classroom at all, like before this field existed.
      const { classroom_id: classroomId, ...withoutRoom } = body
      create.mutate(classroomId === null ? withoutRoom : body, { onSuccess: (result) => onSaved(result!, 'create'), onError })
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{editing ? 'Editar designación' : 'Nueva designación'}</DialogTitle>
          <DialogDescription>
            {editing
              ? `${item.subject} · ${item.group_code} · ${item.teacher_name}`
              : `Asigna una materia a un docente en el período ${form.academicPeriod}.`}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel className="flex flex-col gap-4">
          {editBlocked && (
            <Alert variant="warning">
              <TriangleAlert aria-hidden="true" />
              <AlertTitle>Esta designación ya se pagó y no se puede editar</AlertTitle>
              <AlertDescription>
                <p>{item.actions.edit.reason}</p>
                <p>El aula sí se puede cambiar: no afecta la planilla.</p>
                <p>Si algo cambia desde ahora, finalízala en la fecha del cambio y crea una nueva designación desde el día siguiente.</p>
                {onFinalizeInstead && (
                  <Button type="button" size="sm" variant="outline" className="mt-2" onClick={() => onFinalizeInstead(item)}>
                    Finalizar esta designación
                  </Button>
                )}
              </AlertDescription>
            </Alert>
          )}

          <fieldset disabled={editBlocked || saving} className="flex flex-col gap-4">
            <Section title="1. Docente y materia">
              <div>
                <Label htmlFor="designation-teacher">Docente</Label>
                {editing ? (
                  <>
                    <p id="designation-teacher" className="text-sm font-medium">{item.teacher_name} <span className="text-muted-foreground">(CI {item.teacher_ci})</span></p>
                    <p className="text-xs text-muted-foreground">Para pasar la materia a otro docente usa Gestión académica → Cambiar docente.</p>
                  </>
                ) : (
                  <TeacherCombobox
                    id="designation-teacher"
                    teachers={teachers.data?.items ?? []}
                    value={form.teacherCi}
                    onChange={(ci) => set('teacherCi', ci)}
                    search={teacherSearch}
                    onSearchChange={(value) => { setTeacherSearch(value); setTeacherPage(1) }}
                    loading={teachers.isLoading}
                    page={teacherPage}
                    pageCount={Math.max(1, Math.ceil((teachers.data?.total ?? 0) / TEACHER_SEARCH_PAGE_SIZE))}
                    onPageChange={setTeacherPage}
                    invalid={Boolean(issueFor(issues, 'designation-teacher'))}
                    describedBy={issueFor(issues, 'designation-teacher') ? 'designation-teacher-error' : undefined}
                  />
                )}
                <FieldIssueText issues={issues} id="designation-teacher" />
              </div>
              <div>
                <Label htmlFor="designation-subject">Materia</Label>
                <Input id="designation-subject" list="designation-subjects" value={form.subject} onChange={(event) => setSubject(event.target.value)} placeholder="Ej: ANATOMÍA HUMANA I" {...invalidProps(issues, 'designation-subject')} />
                <FieldIssueText issues={issues} id="designation-subject" />
                <datalist id="designation-subjects">{subjects.map((subject) => <option key={subject} value={subject} />)}</datalist>
              </div>
              <div className="grid gap-3 sm:grid-cols-3">
                <div>
                  <Label htmlFor="designation-semester">Semestre</Label>
                  <Select value={form.semester || null} items={semesterItems} onValueChange={(value) => set('semester', value ?? '')}>
                    <SelectTrigger id="designation-semester" {...invalidProps(issues, 'designation-semester')}><SelectValue placeholder="Elige" /></SelectTrigger>
                    <SelectPopup>
                      {semesterItems.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}
                    </SelectPopup>
                  </Select>
                  <FieldIssueText issues={issues} id="designation-semester" />
                </div>
                <div>
                  <Label htmlFor="designation-group">Grupo</Label>
                  <Input id="designation-group" list="designation-groups" value={form.groupCode} onChange={(event) => set('groupCode', event.target.value)} placeholder="Ej: M-1" {...invalidProps(issues, 'designation-group')} />
                  <FieldIssueText issues={issues} id="designation-group" />
                  <datalist id="designation-groups">{GROUP_SUGGESTIONS.map((group) => <option key={group} value={group} />)}</datalist>
                </div>
                <div>
                  <Label htmlFor="designation-type">Tipo</Label>
                  <Select value={form.designationType} items={TYPE_ITEMS} onValueChange={(value) => { setTypeTouched(true); set('designationType', (value ?? 'regular') as DesignationForm['designationType']) }}>
                    <SelectTrigger id="designation-type"><SelectValue /></SelectTrigger>
                    <SelectPopup>
                      {TYPE_ITEMS.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}
                    </SelectPopup>
                  </Select>
                </div>
              </div>
            </Section>

            <Section title="2. Horario semanal" description="Carga cada bloque de clase. Las horas académicas se calculan solas (bloques de 45 minutos).">
              {form.slots.map((slot, index) => (
                <SlotRow
                  key={index}
                  index={index}
                  slot={slot}
                  issues={issues}
                  canRemove={form.slots.length > 1}
                  onChange={(next) => setSlot(index, next)}
                  onRemove={() => set('slots', form.slots.filter((_slot, position) => position !== index))}
                />
              ))}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Button id="designation-add-slot" type="button" size="sm" variant="outline" onClick={() => set('slots', [...form.slots, emptySlot()])}>
                  <Plus aria-hidden="true" />Agregar bloque
                </Button>
                <p className="text-sm font-medium">Total: {weekly} horas académicas por semana</p>
              </div>
            </Section>

            <Section title="3. Horas a pagar" description="La planilla paga las horas mensuales. Te sugerimos un valor; cámbialo si la designación dice otra cosa.">
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <Label htmlFor="designation-monthly">Horas mensuales</Label>
                  <Input id="designation-monthly" type="number" min={0} inputMode="numeric" value={form.monthlyHours} onChange={(event) => set('monthlyHours', event.target.value)} {...invalidProps(issues, 'designation-monthly')} />
                  <FieldIssueText issues={issues} id="designation-monthly" />
                  {weekly > 0 && String(monthlySuggestion) !== form.monthlyHours && (
                    <Button type="button" size="xs" variant="link" className="px-0" onClick={() => set('monthlyHours', String(monthlySuggestion))}>
                      Usar sugerido: {monthlySuggestion} (semanales × 4)
                    </Button>
                  )}
                </div>
                <div>
                  <Label htmlFor="designation-semester-hours">Horas del semestre (opcional)</Label>
                  <Input id="designation-semester-hours" type="number" min={0} inputMode="numeric" value={form.semesterHours} onChange={(event) => set('semesterHours', event.target.value)} {...invalidProps(issues, 'designation-semester-hours')} />
                  <FieldIssueText issues={issues} id="designation-semester-hours" />
                  {semesterSuggestion > 0 && String(semesterSuggestion) !== form.semesterHours && (
                    <Button type="button" size="xs" variant="link" className="px-0" onClick={() => set('semesterHours', String(semesterSuggestion))}>
                      Usar sugerido: {semesterSuggestion} (mensuales × 5)
                    </Button>
                  )}
                </div>
              </div>
            </Section>

            <Section title="4. Fechas del contrato" description="Desde qué día y hasta qué día dicta la materia. Si las dejas vacías se toma todo el período académico.">
              {datesLocked && !editBlocked && (
                <p className="rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground">{item.actions.edit_dates.reason}</p>
              )}
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <Label htmlFor="designation-start">Fecha de inicio</Label>
                  <Input id="designation-start" type="date" disabled={datesLocked} value={form.contractStartDate} onChange={(event) => set('contractStartDate', event.target.value)} />
                </div>
                <div>
                  <Label htmlFor="designation-end">Fecha de fin</Label>
                  <Input id="designation-end" type="date" disabled={datesLocked} value={form.contractEndDate} onChange={(event) => set('contractEndDate', event.target.value)} {...invalidProps(issues, 'designation-end')} />
                  <FieldIssueText issues={issues} id="designation-end" />
                </div>
              </div>
            </Section>
          </fieldset>

          <fieldset disabled={saving} className="flex flex-col gap-4">
            <Section title="5. Aula" description="Aula de las clases teóricas. Solo sirve para marcarla como ocupada en las reservas; no afecta la planilla.">
              <div>
                <Label htmlFor="designation-classroom">Aula</Label>
                <ClassroomCombobox id="designation-classroom" value={form.classroomId} current={item?.classroom} onChange={(id) => set('classroomId', id)} />
              </div>
            </Section>
          </fieldset>
        </DialogPanel>
        {summaryProblems && (
          <div className="max-h-40 overflow-y-auto px-6 pb-3">
            <DesignationProblems problems={summaryProblems} />
          </div>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancelar</Button>
          <Button type="button" onClick={save} disabled={saving || (editBlocked && !hasOnlyClassroomChange(form, item))}>
            {saving ? 'Guardando…' : editing ? 'Guardar cambios' : 'Crear designación'}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  )
}
