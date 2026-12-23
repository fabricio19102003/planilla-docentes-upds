import { useState } from 'react'

import { useAcademicCollection } from '@/api/hooks/useAcademicManagement'
import { useCurricula, useCurriculum } from '@/api/hooks/useAcademicRecords'
import { useSaveIntensiveCourse } from '@/api/hooks/useIntensiveCourses'
import { useTeachers } from '@/api/hooks/useTeachers'
import { CLASSIFY_HINT, pickerSubject, unclassifiedProblem } from '@/components/academic/subjectCategory'
import { DisabledReason } from '@/components/shared/DisabledReason'
import { CourseBlocksEditor } from '@/components/intensive/CourseBlocksEditor'
import { Alert, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from '@/components/ui/select'
import {
  emptyStaffCourseForm,
  staffCourseFormFrom,
  staffCourseFormProblem,
  staffCoursePayload,
  staffCourseUpdatePayload,
  type StaffCourse,
  type StaffCourseForm,
} from '@/lib/intensiveCourses'
import { termLabel } from '@/lib/intensiveCoursesState'
import {
  TERM_SEASON_ITEMS, buildTermCode, parseTermCode, suggestPaymentPlantilla, termYearOptions, withTermAndPlantilla, type TermSeason,
} from '@/lib/intensiveTerms'
import { apiErrorMessage } from '@/lib/userCredentials'

export type CourseDialogTarget = { mode: 'create' } | { mode: 'edit'; course: StaffCourse }

function CourseFormBody({ target, onClose }: { target: CourseDialogTarget; onClose: () => void }) {
  const editing = target.mode === 'edit'
  const [form, setForm] = useState<StaffCourseForm>(() => (target.mode === 'edit' ? staffCourseFormFrom(target.course) : emptyStaffCourseForm()))
  const save = useSaveIntensiveCourse()
  const teachers = useTeachers({ perPage: 500 })
  const plans = useCurricula()
  const plan = useCurriculum(plans.data?.[0]?.id)
  const set = (patch: Partial<StaffCourseForm>) => { save.reset(); setForm((current) => ({ ...current, ...patch })) }
  // The period is built from a season and a year; each half is kept apart until both are chosen.
  const [season, setSeason] = useState<TermSeason | ''>(() => parseTermCode(form.term_code).season)
  const [year, setYear] = useState<number | null>(() => parseTermCode(form.term_code).year)
  const changeTerm = (nextSeason: TermSeason | '', nextYear: number | null) => {
    setSeason(nextSeason)
    setYear(nextYear)
    save.reset()
    setForm((current) => withTermAndPlantilla(current, buildTermCode(nextSeason, nextYear)))
  }
  const yearItems = termYearOptions(new Date().getFullYear(), year).map((value) => ({ value: String(value), label: String(value) }))
  const subjects = useAcademicCollection('subjects')
  // Until the catalog loads (or when it fails) no subject is blocked here: the server still refuses an unclassified one.
  const categories = new Map((subjects.data ?? []).map((subject) => [subject.code, subject.category] as const))
  const slots = (plan.data?.semesters ?? []).flatMap((semester) => semester.subjects.filter((slot) => slot.code))
  const slot = slots.find((candidate) => candidate.code === form.subject_code)
  const subjectItems = [
    // The subject of an existing course is fixed, so it is listed as the first and only needed choice.
    ...(editing ? [{ value: form.subject_code, label: form.subject_code, disabled: false }] : []),
    ...slots.filter((candidate) => !editing || candidate.code !== form.subject_code).map((candidate) => {
      const code = candidate.code ?? ''
      return categories.has(code)
        ? pickerSubject(code, candidate.name, categories.get(code))
        : { value: code, label: `${candidate.code} · ${candidate.name}`, disabled: false }
    }),
  ]
  const teacherItems = (teachers.data?.items ?? []).map((teacher) => ({ value: teacher.ci, label: `${teacher.full_name} (${teacher.ci})` }))
  const problem = staffCourseFormProblem(form, editing ? 'edit' : 'create') ?? (editing ? null : unclassifiedProblem(form.subject_code, categories))

  const submit = () => {
    if (problem) return
    const done = { onSuccess: onClose }
    if (target.mode === 'edit') save.mutate({ id: target.course.id, payload: staffCourseUpdatePayload(form) }, done)
    else save.mutate({ payload: staffCoursePayload(form) }, done)
  }
  const hours = (id: string, label: string, field: 'theory_hours' | 'practice_hours', fromCurriculum: number | undefined) => (
    <div>
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} inputMode="numeric" value={form[field]} placeholder={fromCurriculum === undefined ? '' : `Malla: ${fromCurriculum}`}
        onChange={(event) => set({ [field]: event.target.value })} />
    </div>
  )

  return (
    <form className="flex min-h-0 flex-1 flex-col" onSubmit={(event) => { event.preventDefault(); submit() }}>
      <DialogHeader>
        <DialogTitle>{editing ? 'Editar curso intensivo' : 'Abrir curso intensivo'}</DialogTitle>
        <DialogDescription>
          {editing
            ? `${termLabel(form.term_code)} · ${form.subject_code}. El período y la materia no se pueden cambiar.`
            : 'Los estudiantes con la materia reprobada o pendiente podrán inscribirse desde su portal mientras la inscripción esté abierta.'}
        </DialogDescription>
      </DialogHeader>
      <DialogPanel className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <Label htmlFor="course-season">Período</Label>
            <div className="grid grid-cols-2 gap-2">
              <Select value={season || null} items={TERM_SEASON_ITEMS} disabled={editing}
                onValueChange={(value) => changeTerm((value ?? '') as TermSeason | '', year)}>
                <SelectTrigger id="course-season" aria-label="Período: temporada"><SelectValue placeholder="Temporada" /></SelectTrigger>
                <SelectPopup>
                  {TERM_SEASON_ITEMS.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}
                </SelectPopup>
              </Select>
              <Select value={year ? String(year) : null} items={yearItems} disabled={editing}
                onValueChange={(value) => changeTerm(season, value ? Number(value) : null)}>
                <SelectTrigger id="course-year" aria-label="Período: año"><SelectValue placeholder="Año" /></SelectTrigger>
                <SelectPopup>
                  {yearItems.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}
                </SelectPopup>
              </Select>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">Se guarda como {form.term_code || 'VER/AAAA o INV/AAAA'}.</p>
          </div>
          <div>
            <Label htmlFor="course-subject">Materia</Label>
            <Select value={form.subject_code || null} items={subjectItems} disabled={editing}
              onValueChange={(value) => set({ subject_code: value ?? '' })}>
              <SelectTrigger id="course-subject">
                <SelectValue placeholder={plan.isLoading ? 'Cargando materias…' : 'Elige la materia'} />
              </SelectTrigger>
              <SelectPopup>
                {subjectItems.map((item) => <SelectItem key={item.value} value={item.value} disabled={item.disabled}>{item.label}</SelectItem>)}
              </SelectPopup>
            </Select>
            {!editing && subjectItems.some((item) => item.disabled) && <p className="mt-1 text-xs text-muted-foreground">{CLASSIFY_HINT}</p>}
          </div>
        </div>
        <div>
          <Label htmlFor="course-teacher">Docente</Label>
          <Select value={form.teacher_ci || null} items={teacherItems} onValueChange={(value) => set({ teacher_ci: value ?? '' })}>
            <SelectTrigger id="course-teacher">
              <SelectValue placeholder={teachers.isLoading ? 'Cargando docentes…' : 'Elige el docente'} />
            </SelectTrigger>
            <SelectPopup>
              {teacherItems.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}
            </SelectPopup>
          </Select>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <div>
            <Label htmlFor="course-capacity">Cupos</Label>
            <Input id="course-capacity" inputMode="numeric" value={form.capacity} onChange={(event) => set({ capacity: event.target.value })} />
          </div>
          <div>
            <Label htmlFor="course-start">Inscripción desde</Label>
            <Input id="course-start" type="date" value={form.enrollment_starts_on} onChange={(event) => set({ enrollment_starts_on: event.target.value })} />
          </div>
          <div>
            <Label htmlFor="course-end">Inscripción hasta</Label>
            <Input id="course-end" type="date" value={form.enrollment_ends_on} onChange={(event) => set({ enrollment_ends_on: event.target.value })} />
          </div>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <Label htmlFor="course-classes-start">Clases desde</Label>
            <Input id="course-classes-start" type="date" value={form.classes_start_on} onChange={(event) => set({ classes_start_on: event.target.value })} />
          </div>
          <div>
            <Label htmlFor="course-classes-end">Clases hasta</Label>
            <Input id="course-classes-end" type="date" value={form.classes_end_on} onChange={(event) => set({ classes_end_on: event.target.value })} />
          </div>
        </div>
        <CourseBlocksEditor blocks={form.blocks} onChange={(blocks) => set({ blocks })} />
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <Label htmlFor="course-min">Mínimo de inscritos</Label>
            <Input id="course-min" inputMode="numeric" value={form.min_enrolled} onChange={(event) => set({ min_enrolled: event.target.value })} />
            <p className="mt-1 text-xs text-muted-foreground">Al cerrar por debajo del mínimo, Registro decide si el curso se dicta o se cancela.</p>
          </div>
          <div>
            <Label htmlFor="course-plantilla">Plantilla de pago</Label>
            <Input id="course-plantilla" value={form.payment_plantilla} placeholder="Ej: CURSO DE VERANO 2027" onChange={(event) => set({ payment_plantilla: event.target.value })} />
            <p className="mt-1 text-xs text-muted-foreground">
              {!editing && form.payment_plantilla !== '' && form.payment_plantilla === suggestPaymentPlantilla(form.term_code)
                ? 'Sugerida a partir del período; edita el nombre si la plantilla del portal de pagos se llama distinto.'
                : 'Nombre exacto de la plantilla en el portal de pagos'}
            </p>
          </div>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          {hours('course-theory', 'Horas de teoría', 'theory_hours', slot?.theory_hours)}
          {hours('course-practice', 'Horas de práctica', 'practice_hours', slot?.practice_hours)}
        </div>
        {!editing && <p className="text-xs text-muted-foreground">Deja las horas vacías para usar las de la malla curricular (HT y HP de la materia). Con ellas se calcula el pago docente y el precio.</p>}
        {save.isError && <Alert variant="error" role="alert"><AlertTitle>{apiErrorMessage(save.error, 'No se pudo guardar el curso.')}</AlertTitle></Alert>}
      </DialogPanel>
      <DialogFooter>
        <DisabledReason id="course-block-reason">{problem}</DisabledReason>
        <Button type="button" variant="outline" disabled={save.isPending} onClick={onClose}>Cancelar</Button>
        <Button type="submit" loading={save.isPending} disabled={problem !== null} aria-describedby={problem ? 'course-block-reason' : undefined}>{editing ? 'Guardar cambios' : 'Abrir curso'}</Button>
      </DialogFooter>
    </form>
  )
}

/** Open a new intensive course or edit an open one; a null `target` closes the dialog. */
export function CourseDialog({ target, onClose }: { target: CourseDialogTarget | null; onClose: () => void }) {
  return (
    <Dialog open={target !== null} onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogPopup className="max-w-2xl">
        {target && <CourseFormBody key={target.mode === 'edit' ? target.course.id : 'new'} target={target} onClose={onClose} />}
      </DialogPopup>
    </Dialog>
  )
}
