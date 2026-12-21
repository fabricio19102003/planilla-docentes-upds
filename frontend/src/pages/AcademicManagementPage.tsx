import { useEffect, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { AlertCircle, Pencil, Plus, Power, RotateCcw } from 'lucide-react'

import {
  useAcademicCollection,
  useAcademicTeacherSearch,
  useCatalogUsage,
  useDeactivateAcademicResource,
  useReactivateAcademicResource,
  useSaveAcademicResource,
  useTeacherAvailability,
} from '@/api/hooks/useAcademicManagement'
import type { AcademicResource } from '@/api/hooks/useAcademicManagement'
import type {
  AcademicCatalogBase,
  AcademicGroup,
  AcademicProgram,
  AcademicSubject,
  SubjectCategory,
  Classroom,
  SubjectOffering,
  TeacherAvailability,
} from '@/api/types'
import { Alert, AlertAction, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { ConfirmAlertDialog } from '@/components/shared/ConfirmAlertDialog'
import { PageHeader } from '@/components/shared/PageHeader'
import { PeriodSelect } from '@/components/shared/PeriodSelect'
import { RouteFallback } from '@/components/layout/RouteFallback'
import { useAcademicPeriod } from '@/hooks/useAcademicPeriod'
import { withUpcomingPeriod } from '@/lib/periodContext'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { TableCard } from '@/components/shared/TableCard'
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Skeleton } from '@/components/ui/skeleton'
import { Dialog, DialogDescription, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { SchedulesSection } from '@/components/academic-management/SchedulesSection'
import { TeacherChangeSection } from '@/components/academic-management/TeacherChangeSection'
import { ScheduleConflictsSection } from '@/components/academic-management/ScheduleConflictsSection'
import { DesignationLoadSection } from '@/components/academic-management/DesignationLoadSection'
import {
  CATEGORY_OPTIONS, UNCLASSIFIED, categoryFromForm, categoryLabel, categoryToForm,
} from '@/components/academic/subjectCategory'
import {
  advanceGroupLaunch,
  availabilityPayloads,
  categoryFilterOptions,
  classroomTypeLabel,
  deactivationSummary,
  filterSubjectsByCategory,
  groupLaunch,
  groupGroupsBySemester,
  groupOfferingsByPeriod,
  groupSubjectsBySemester,
  matchesCatalogSearch,
  normalizeClassroomResources,
  optionalPositiveInteger,
  TEACHER_SEARCH_PAGE_SIZE,
  toggleWeekday,
  unclassifiedCount,
  comparePeriods,
} from '@/lib/academicManagementState'
import type { CategoryFilter, GroupLaunch } from '@/lib/academicManagementState'
import { TeacherCombobox } from '@/components/academic-management/TeacherCombobox'

type FormState = Record<string, string>
type Option = { value: string; label: string }
type Field = {
  name: string
  label: string
  type?: 'text' | 'number' | 'select'
  required?: boolean | ((form: FormState) => boolean)
  min?: number
  options?: Option[]
  placeholder?: string
}

const errorMessage = (error: unknown) => {
  const detail = (error as { response?: { data?: { detail?: string | Array<{ msg: string }> } } })?.response?.data?.detail
  if (typeof detail === 'string') return detail
  if (Array.isArray(detail)) return detail.map((item) => item.msg).join(' ')
  return 'No se pudo completar la operación. Revise los datos e intente nuevamente.'
}

function CategoryBadge({ category }: { category: SubjectCategory | null }) {
  return <StatusBadge tone={category === 'troncal' ? 'primary' : category === 'complementaria' ? 'info' : 'warning'}>{categoryLabel(category)}</StatusBadge>
}

function ActiveBadge({ active }: { active: boolean }) {
  return <StatusBadge tone={active ? 'success' : 'neutral'}>{active ? 'Activo' : 'Inactivo'}</StatusBadge>
}

function CatalogSection<T extends AcademicCatalogBase>({
  resource,
  title,
  itemLabel,
  description,
  query,
  fields,
  emptyForm,
  toForm,
  toPayload,
  summary,
  recordLabel,
  columns,
  sections,
  searchable = false,
  extraFilter,
  toolbar,
  launch,
  advanceLaunch,
  onLaunchDone,
}: {
  resource: Exclude<AcademicResource, 'availability'>
  title: string
  /** The one record, lowercase: «grupo» in «Agregar grupo». */
  itemLabel: string
  description: ReactNode
  query: {
    data: T[] | undefined
    isLoading: boolean
    isError: boolean
    error: unknown
    refetch: () => Promise<unknown>
  }
  fields: Field[]
  emptyForm: FormState
  toForm: (item: T) => FormState
  toPayload: (form: FormState) => Record<string, unknown>
  summary: (item: T) => string
  /** How the confirmation names a record; defaults to `summary`. */
  recordLabel?: (item: T) => string
  /** Optional multi-column layout: header labels and the matching cells of each row. */
  columns?: { headers: string[]; cells: (item: T) => ReactNode[] }
  /** Optional grouping of the (filtered) rows into titled sections, e.g. by semester. */
  sections?: (items: T[]) => Array<{ key: string; title: string; items: T[] }>
  searchable?: boolean
  /** Narrows the rows further than the search, for example by category or period. */
  extraFilter?: (item: T) => boolean
  /** Controls next to the search box. */
  toolbar?: ReactNode
  /** Opens the dialog filled in on arrival (a link from another screen) and walks through the records still to create. */
  launch?: GroupLaunch | null
  /** The dialog of the next record once one was saved, or null when none is left. */
  advanceLaunch?: (launch: GroupLaunch, saved: Record<string, unknown>) => GroupLaunch | null
  onLaunchDone?: () => void
}) {
  const [search, setSearch] = useState('')
  const items = query.data?.filter((item) => (!searchable || matchesCatalogSearch({
    code: String((item as { code?: string }).code ?? ''), name: summary(item),
  }, search)) && (extraFilter?.(item) ?? true))
  const grouped = items && sections ? sections(items) : [{ key: 'all', title: '', items: items ?? [] }]
  const headers = columns?.headers ?? ['Detalle']
  const save = useSaveAcademicResource(resource)
  const deactivate = useDeactivateAcademicResource(resource)
  const reactivate = useReactivateAcademicResource(resource)
  const [deactivating, setDeactivating] = useState<T | null>(null)
  const usage = useCatalogUsage(resource, deactivating?.id ?? null)
  const [editing, setEditing] = useState<T | null>(null)
  const [pending, setPending] = useState<GroupLaunch | null>(launch ?? null)
  const [open, setOpen] = useState(Boolean(launch))
  const [form, setForm] = useState<FormState>(launch?.form ?? emptyForm)
  const [error, setError] = useState<string | null>(null)
  const errorId = `${resource}-form-error`
  const closeDialog = (next: boolean) => {
    setOpen(next)
    if (!next && pending) { setPending(null); onLaunchDone?.() }
  }

  const beginCreate = () => {
    setEditing(null)
    setForm(emptyForm)
    setError(null)
    setPending(null)
    setOpen(true)
  }
  const beginEdit = (item: T) => {
    setEditing(item)
    setForm(toForm(item))
    setError(null)
    setOpen(true)
  }
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setError(null)
    // A Base UI select is not a native required field, so an empty required select is checked here.
    const missing = fields.filter((field) => field.type === 'select'
      && (typeof field.required === 'function' ? field.required(form) : field.required) && !form[field.name])
    if (missing.length) {
      setError(`Seleccione ${missing.map((field) => field.label.toLowerCase()).join(', ')} antes de guardar.`)
      return
    }
    try {
      const payload = toPayload(form)
      await save.mutateAsync({ id: editing?.id, payload })
      const next = pending && advanceLaunch ? advanceLaunch(pending, payload) : null
      if (next) {
        setPending(next)
        setForm(next.form)
      } else {
        closeDialog(false)
      }
    } catch (caught) {
      setError(errorMessage(caught))
    }
  }
  const handleDeactivate = async () => {
    if (!deactivating) return
    setError(null)
    try {
      await deactivate.mutateAsync(deactivating.id)
    } catch (caught) {
      setError(errorMessage(caught))
    } finally {
      setDeactivating(null)
    }
  }
  const handleReactivate = async (item: T) => {
    setError(null)
    try {
      await reactivate.mutateAsync(item.id)
    } catch (caught) {
      setError(errorMessage(caught))
    }
  }

  return (
    <section aria-labelledby={`${resource}-heading`} className="flex flex-col gap-4">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <h3 id={`${resource}-heading`} className="text-xl font-semibold tracking-tight text-foreground">{title}</h3>
          <p className="text-sm text-muted-foreground">{description}</p>
        </div>
        <Button onClick={beginCreate}><Plus aria-hidden="true" />Agregar</Button>
      </div>
      {error && !open && (
        <Alert variant="error" role="alert">
          <AlertCircle aria-hidden="true" />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {query.isLoading && (
        <div role="status" className="flex flex-col gap-2">
          <span className="sr-only">Cargando registros…</span>
          <Skeleton className="h-10 w-full rounded-lg" />
          <Skeleton className="h-10 w-full rounded-lg" />
          <Skeleton className="h-10 w-full rounded-lg" />
        </div>
      )}
      {query.isError && (
        <Alert variant="error" role="alert">
          <AlertCircle aria-hidden="true" />
          <AlertDescription>{errorMessage(query.error)}</AlertDescription>
          <AlertAction>
            <Button type="button" size="sm" variant="outline" onClick={() => void query.refetch()}>Reintentar</Button>
          </AlertAction>
        </Alert>
      )}
      {(searchable || toolbar) && (
        <div className="flex flex-wrap items-end gap-3">
          {searchable && (
            <div className="flex w-full max-w-sm flex-col gap-1.5">
              <Label htmlFor={`${resource}-search`}>Buscar</Label>
              <Input id={`${resource}-search`} type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Código o nombre" />
            </div>
          )}
          {toolbar}
        </div>
      )}
      {!query.isLoading && !query.isError && !grouped.length && (
        <Card className="px-4 py-10 text-center text-muted-foreground">{search ? 'No hay resultados para esta búsqueda.' : 'No hay registros.'}</Card>
      )}
      {grouped.map((section) => (
        <div key={section.key} className="flex flex-col gap-2">
          {section.title && <h4 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">{section.title} <span className="font-normal normal-case text-muted-foreground/80">· {section.items.length}</span></h4>}
          <TableCard tableClassName="min-w-[640px]">
            <TableHeader>
              <TableRow className="bg-muted/40 hover:bg-muted/40">
                {headers.map((header) => <TableHead key={header} title={header} className="h-10 px-4 text-xs font-medium uppercase tracking-wider">{header}</TableHead>)}
                <TableHead className="h-10 px-4 text-xs font-medium uppercase tracking-wider">Estado</TableHead>
                <TableHead className="h-10 px-4 text-right text-xs font-medium uppercase tracking-wider">Acciones</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {section.items.map((item) => (
                <TableRow key={`${section.key}-${item.id}`}>
                  {(columns ? columns.cells(item) : [summary(item)]).map((cell, index) => (
                    <TableCell key={headers[index] ?? index} className={`px-4 py-3 ${index === 0 ? 'font-medium text-foreground' : 'text-muted-foreground'}`}>{cell}</TableCell>
                  ))}
                  <TableCell className="px-4 py-3"><ActiveBadge active={item.active} /></TableCell>
                  <TableCell className="px-4 py-3">
                    <div className="flex justify-end gap-2">
                      <Button variant="outline" size="sm" onClick={() => beginEdit(item)}><Pencil aria-hidden="true" />Editar</Button>
                      {item.active
                        ? <Button variant="outline" size="sm" onClick={() => setDeactivating(item)}><Power aria-hidden="true" />Desactivar</Button>
                        : <Button variant="outline" size="sm" disabled={reactivate.isPending} onClick={() => void handleReactivate(item)}><RotateCcw aria-hidden="true" />Reactivar</Button>}
                    </div>
                  </TableCell>
                </TableRow>
              ))}
              {!query.isLoading && !query.isError && !section.items.length && <TableRow className="hover:bg-transparent"><TableCell colSpan={headers.length + 2} className="px-4 py-10 text-center text-muted-foreground">{search ? 'No hay resultados para esta búsqueda.' : 'No hay registros.'}</TableCell></TableRow>}
            </TableBody>
          </TableCard>
        </div>
      ))}

      <ConfirmAlertDialog
        summary={deactivating ? deactivationSummary({
          resource,
          label: (recordLabel ?? summary)(deactivating),
          usage: usage.data,
          usageState: usage.isError ? 'error' : usage.data ? undefined : 'loading',
        }) : null}
        description="Revise el registro y su uso antes de continuar."
        pending={deactivate.isPending}
        onConfirm={() => void handleDeactivate()}
        onCancel={() => setDeactivating(null)}
      />

      <Dialog open={open} onOpenChange={closeDialog}>
        <DialogPopup className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>{editing ? `Editar ${itemLabel}` : `Agregar ${itemLabel}`}</DialogTitle>
            <DialogDescription>Complete los campos obligatorios antes de guardar.</DialogDescription>
          </DialogHeader>
          {pending && <p role="status" className="px-6 text-sm font-medium text-foreground">{pending.remaining === 1 ? 'Queda 1 grupo por crear' : `Quedan ${pending.remaining} grupos por crear`}</p>}
          <DialogPanel>
            <form onSubmit={submit} className="flex flex-col gap-4">
              {fields.map((field) => {
                const id = `${resource}-${field.name}`
                const required = typeof field.required === 'function' ? field.required(form) : field.required
                return (
                  <div key={field.name} className="flex flex-col gap-1.5">
                    <Label htmlFor={id}>{field.label}{required ? ' *' : ''}</Label>
                    {field.type === 'select' ? (
                      <Select
                        value={form[field.name] || null}
                        items={field.options ?? []}
                        onValueChange={(value) => setForm((current) => ({ ...current, [field.name]: value ?? '' }))}
                      >
                        <SelectTrigger id={id} aria-invalid={Boolean(error)} aria-describedby={error ? errorId : undefined}>
                          <SelectValue placeholder="Seleccione una opción" />
                        </SelectTrigger>
                        <SelectPopup>
                          {field.options?.map((option) => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}
                        </SelectPopup>
                      </Select>
                    ) : (
                      <Input
                        id={id}
                        type={field.type ?? 'text'}
                        min={field.min}
                        required={required}
                        placeholder={field.placeholder}
                        value={form[field.name] ?? ''}
                        aria-invalid={Boolean(error)}
                        aria-describedby={error ? errorId : undefined}
                        onChange={(event) => setForm((current) => ({ ...current, [field.name]: event.target.value }))}
                      />
                    )}
                  </div>
                )
              })}
              {error && <Alert id={errorId} variant="error" role="alert"><AlertCircle aria-hidden="true" /><AlertDescription>{error}</AlertDescription></Alert>}
              <div className="flex justify-end gap-2">
                <Button type="button" variant="outline" onClick={() => closeDialog(false)}>Cancelar</Button>
                <Button type="submit" disabled={save.isPending}>{save.isPending ? 'Guardando…' : 'Guardar'}</Button>
              </div>
            </form>
          </DialogPanel>
        </DialogPopup>
      </Dialog>
    </section>
  )
}

const commonFields: Field[] = [
  { name: 'code', label: 'Código', required: true },
  { name: 'name', label: 'Nombre', required: true },
]

function AvailabilitySection() {
  const [teacherSearch, setTeacherSearch] = useState('')
  const [debouncedTeacherSearch, setDebouncedTeacherSearch] = useState('')
  const [teacherPage, setTeacherPage] = useState(1)
  const teachers = useAcademicTeacherSearch(debouncedTeacherSearch, teacherPage)
  const [teacherCi, setTeacherCi] = useState('')
  const { period: academicPeriod, setPeriod: setAcademicPeriod, periods, active } = useAcademicPeriod()
  const availability = useTeacherAvailability(teacherCi, academicPeriod)
  const save = useSaveAcademicResource('availability')
  const deactivate = useDeactivateAcademicResource('availability')
  const reactivate = useReactivateAcademicResource('availability')
  const [deactivating, setDeactivating] = useState<TeacherAvailability | null>(null)
  const [editing, setEditing] = useState<TeacherAvailability | null>(null)
  const [days, setDays] = useState<string[]>(['monday'])
  const [form, setForm] = useState({ start_time: '', end_time: '' })
  const [error, setError] = useState<string | null>(null)
  const canSubmit = Boolean(teacherCi && academicPeriod && days.length && form.start_time && form.end_time)
  const teacherPages = Math.max(1, Math.ceil((teachers.data?.total ?? 0) / TEACHER_SEARCH_PAGE_SIZE))

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedTeacherSearch(teacherSearch.trim())
      setTeacherPage(1)
    }, 300)
    return () => window.clearTimeout(timer)
  }, [teacherSearch])

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setError(null)
    // One block per chosen day; the days saved before a refusal stay saved and are named in the message.
    const payloads = availabilityPayloads(teacherCi, academicPeriod, days, form)
    const saved: string[] = []
    try {
      for (const payload of payloads) {
        await save.mutateAsync({ id: editing?.id, payload })
        saved.push(weekdays.find((day) => day.value === payload.weekday)?.label ?? payload.weekday)
      }
      setEditing(null)
      setDays(['monday'])
      setForm({ start_time: '', end_time: '' })
    } catch (caught) {
      setError(saved.length ? `Se guardó ${saved.join(', ')}. ${errorMessage(caught)}` : errorMessage(caught))
    }
  }
  const edit = (item: TeacherAvailability) => {
    setEditing(item)
    setDays([item.weekday])
    setForm({ start_time: item.start_time.slice(0, 5), end_time: item.end_time.slice(0, 5) })
    setError(null)
  }
  const weekdays: Option[] = [
    ['monday', 'Lunes'], ['tuesday', 'Martes'], ['wednesday', 'Miércoles'], ['thursday', 'Jueves'],
    ['friday', 'Viernes'], ['saturday', 'Sábado'], ['sunday', 'Domingo'],
  ].map(([value, label]) => ({ value, label }))

  return (
    <section aria-labelledby="availability-heading" className="grid gap-6 lg:grid-cols-[360px_1fr]">
      <Card render={<form onSubmit={submit} />} className="flex flex-col gap-4 self-start p-5">
        <div><h3 id="availability-heading" className="text-xl font-semibold tracking-tight text-foreground">Disponibilidad docente</h3><p className="text-sm text-muted-foreground">Bloques semanales por período académico.</p></div>
        {/* Availability is usually collected before the period starts, so the next period is offered too. */}
        <PeriodSelect id="availability-period" label="Período académico" required value={academicPeriod} periods={withUpcomingPeriod(periods)} activePeriod={active} onChange={setAcademicPeriod} />
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="availability-teacher">Docente *</Label>
          <TeacherCombobox
            id="availability-teacher"
            teachers={teachers.data?.items ?? []}
            value={teacherCi}
            onChange={(ci) => setTeacherCi(ci)}
            search={teacherSearch}
            onSearchChange={setTeacherSearch}
            loading={teachers.isFetching}
            page={teacherPage}
            pageCount={teacherPages}
            onPageChange={setTeacherPage}
          />
          {teachers.isError && <div role="alert" className="flex items-center justify-between gap-2 rounded-md border border-destructive/32 bg-destructive/4 p-2 text-sm text-destructive-foreground"><span>No se pudieron cargar los docentes.</span><Button type="button" size="sm" variant="outline" onClick={() => void teachers.refetch()}>Reintentar</Button></div>}
        </div>
        <div role="group" aria-labelledby="availability-days-label" className="flex flex-col gap-1.5">
          <span id="availability-days-label" className="text-sm font-medium text-foreground">{editing ? 'Día *' : 'Días *'}</span>
          <div className="flex flex-wrap gap-1.5">
            {weekdays.map((day) => (
              <Button key={day.value} type="button" size="sm" variant="outline" aria-pressed={days.includes(day.value)} className="aria-pressed:border-primary aria-pressed:bg-primary/8" onClick={() => setDays((current) => toggleWeekday(current, day.value, !editing))}>
                {day.label}
              </Button>
            ))}
          </div>
          {!editing && <p className="text-xs text-muted-foreground">Elija varios días para cargar el mismo horario en cada uno.</p>}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div className="flex flex-col gap-1.5"><Label htmlFor="availability-start">Hora de inicio *</Label><Input id="availability-start" type="time" required value={form.start_time} aria-invalid={Boolean(error)} aria-describedby={error ? 'availability-error' : undefined} onChange={(event) => setForm((current) => ({ ...current, start_time: event.target.value }))} /></div>
          <div className="flex flex-col gap-1.5"><Label htmlFor="availability-end">Hora de fin *</Label><Input id="availability-end" type="time" required value={form.end_time} aria-invalid={Boolean(error)} aria-describedby={error ? 'availability-error' : undefined} onChange={(event) => setForm((current) => ({ ...current, end_time: event.target.value }))} /></div>
        </div>
        {error && <Alert id="availability-error" variant="error" role="alert" aria-live="polite"><AlertCircle aria-hidden="true" /><AlertDescription>{error}</AlertDescription></Alert>}
        <div className="flex gap-2"><Button type="submit" disabled={!canSubmit || save.isPending}>{editing ? 'Actualizar bloque' : days.length > 1 ? 'Agregar bloques' : 'Agregar bloque'}</Button>{editing && <Button type="button" variant="outline" onClick={() => setEditing(null)}>Cancelar edición</Button>}</div>
      </Card>
      <TableCard tableClassName="min-w-[560px]" className="self-start">
          <TableHeader><TableRow className="bg-muted/40 hover:bg-muted/40"><TableHead className="px-4">Día</TableHead><TableHead className="px-4">Horario</TableHead><TableHead className="px-4">Estado</TableHead><TableHead className="px-4 text-right">Acciones</TableHead></TableRow></TableHeader>
          <TableBody>
            {availability.data?.map((item) => <TableRow key={item.id}><TableCell className="px-4 py-3">{weekdays.find((day) => day.value === item.weekday)?.label}</TableCell><TableCell className="px-4 py-3">{item.start_time.slice(0, 5)}–{item.end_time.slice(0, 5)}</TableCell><TableCell className="px-4 py-3"><ActiveBadge active={item.active} /></TableCell><TableCell className="px-4 py-3"><div className="flex justify-end gap-2"><Button size="sm" variant="outline" onClick={() => edit(item)}><Pencil aria-hidden="true" />Editar</Button>{item.active
              ? <Button size="sm" variant="outline" onClick={() => setDeactivating(item)}><Power aria-hidden="true" />Desactivar</Button>
              : <Button size="sm" variant="outline" disabled={reactivate.isPending} onClick={() => { setError(null); void reactivate.mutateAsync(item.id).catch((caught) => setError(errorMessage(caught))) }}><RotateCcw aria-hidden="true" />Reactivar</Button>}</div></TableCell></TableRow>)}
            {!teacherCi || !academicPeriod ? <TableRow><TableCell colSpan={4} className="px-4 py-10 text-center whitespace-normal text-muted-foreground">Seleccione período y docente para consultar sus bloques.</TableCell></TableRow> : null}
            {availability.isLoading && <TableRow><TableCell colSpan={4} role="status" className="px-4 py-10 text-center text-muted-foreground">Cargando disponibilidad…</TableCell></TableRow>}
            {availability.isError && <TableRow><TableCell colSpan={4} className="px-4 py-6"><div role="alert" className="flex items-center justify-between gap-2 rounded-md border border-destructive/32 bg-destructive/4 p-3 text-destructive-foreground"><span>No se pudo cargar la disponibilidad.</span><Button type="button" size="sm" variant="outline" onClick={() => void availability.refetch()}>Reintentar</Button></div></TableCell></TableRow>}
            {teacherCi && academicPeriod && !availability.isLoading && !availability.isError && !availability.data?.length && <TableRow><TableCell colSpan={4} className="px-4 py-10 text-center whitespace-normal text-muted-foreground">El docente no tiene bloques registrados en este período.</TableCell></TableRow>}
          </TableBody>
      </TableCard>
      <ConfirmAlertDialog
        summary={deactivating ? deactivationSummary({
          resource: 'availability',
          label: `${weekdays.find((day) => day.value === deactivating.weekday)?.label ?? deactivating.weekday} ${deactivating.start_time.slice(0, 5)}–${deactivating.end_time.slice(0, 5)}`,
        }) : null}
        description="Revise el registro antes de continuar."
        pending={deactivate.isPending}
        onConfirm={() => {
          if (!deactivating) return
          setError(null)
          void deactivate.mutateAsync(deactivating.id)
            .catch((caught) => setError(errorMessage(caught)))
            .finally(() => setDeactivating(null))
        }}
        onCancel={() => setDeactivating(null)}
      />
    </section>
  )
}

function CatalogPeriodField({ value, periods, active, onChange }: { value: string; periods: string[]; active: string | null; onChange: (value: string) => void }) {
  return <PeriodSelect id="catalog-period" label="Período de la oferta" className="max-w-xs" value={value} periods={periods} activePeriod={active} onChange={onChange} />
}

const ACADEMIC_TABS = [
  'schedules', 'teacher-change', 'conflicts', 'designation-load', 'programs', 'subjects', 'offerings', 'groups', 'classrooms', 'availability',
]

export function AcademicManagementPage() {
  const [searchParams, setSearchParams] = useSearchParams()
  const tabParam = searchParams.get('tab') ?? ''
  const activeTab = ACADEMIC_TABS.includes(tabParam) ? tabParam : 'schedules'
  const changeTab = (value: unknown) => setSearchParams((current) => {
    const next = new URLSearchParams(current)
    next.set('tab', String(value))
    return next
  }, { replace: true })
  const programs = useAcademicCollection('programs')
  const subjects = useAcademicCollection('subjects')
  const offerings = useAcademicCollection('offerings')
  const groups = useAcademicCollection('groups')
  const classrooms = useAcademicCollection('classrooms')
  const programOptions = programs.data?.filter((item) => item.active).map((item) => ({ value: String(item.id), label: `${item.code} — ${item.name}` })) ?? []
  const subjectOptions = subjects.data?.filter((item) => item.active).map((item) => ({ value: String(item.id), label: `${item.code} — ${item.name}` })) ?? []
  const { period: catalogPeriod, setPeriod: setCatalogPeriod, periods, active, ready } = useAcademicPeriod()
  const launch = activeTab === 'groups' && groups.data && programs.data ? groupLaunch(searchParams, groups.data, programs.data) : null
  const clearLaunch = () => setSearchParams((current) => {
    const next = new URLSearchParams(current)
    for (const name of ['new', 'period', 'semester', 'shift', 'count', 'size']) next.delete(name)
    return next
  }, { replace: true })
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('all')
  const [offeringPeriod, setOfferingPeriod] = useState('all')
  const periodOfferings = (offerings.data ?? []).filter((item) => item.academic_period === catalogPeriod)
  const offeringOf = (subjectId: number) => periodOfferings.find((item) => item.subject_id === subjectId)
  const offeringPeriods = [...new Set((offerings.data ?? []).map((item) => item.academic_period))].sort(comparePeriods)
  const offeringPeriodItems = [{ value: 'all', label: 'Todos los períodos' }, ...offeringPeriods.map((period) => ({ value: period, label: period }))]
  const missingCategory = unclassifiedCount(subjects.data ?? [])
  const semesterTitle = (semester: number | null) => (semester === null ? 'Sin oferta en el período' : `${semester}.º semestre`)
  const subjectSections = (items: AcademicSubject[]) => groupSubjectsBySemester(items, periodOfferings, catalogPeriod).map((section) => ({
    key: String(section.semester), title: semesterTitle(section.semester), items: section.rows.map((row) => row.subject),
  }))
  const groupSections = (items: AcademicGroup[]) => {
    const inPeriod = groupGroupsBySemester(items, catalogPeriod).map((section) => ({
      key: String(section.semester), title: semesterTitle(section.semester), items: section.rows,
    }))
    const others = items.filter((item) => item.academic_period !== catalogPeriod)
    return others.length ? [...inPeriod, { key: 'others', title: 'Otros períodos', items: others }] : inPeriod
  }

  // Hold the screen back until the starting period is known, so no tab loads a period and then jumps to another.
  if (!ready) return <RouteFallback />

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Gestión académica"
        description="Horarios por semestre y grupo, malla curricular, catálogos y disponibilidad docente."
      />
      <Tabs value={activeTab} onValueChange={changeTab} className="flex flex-col gap-5">
        <TabsList className="h-auto flex-wrap justify-start">
          <TabsTrigger value="schedules">Horarios</TabsTrigger><TabsTrigger value="teacher-change">Cambiar docente</TabsTrigger><TabsTrigger value="conflicts">Conflictos y huecos</TabsTrigger><TabsTrigger value="designation-load">Cargar designación</TabsTrigger><TabsTrigger value="programs">Programas</TabsTrigger><TabsTrigger value="subjects">Asignaturas</TabsTrigger><TabsTrigger value="offerings">Ofertas</TabsTrigger><TabsTrigger value="groups">Grupos</TabsTrigger><TabsTrigger value="classrooms">Aulas</TabsTrigger><TabsTrigger value="availability">Disponibilidad docente</TabsTrigger>
        </TabsList>
        <TabsContent value="schedules"><SchedulesSection key={['subject', 'semester', 'group'].map((name) => searchParams.get(name) ?? '').join('|')} /></TabsContent>
        <TabsContent value="teacher-change"><TeacherChangeSection /></TabsContent>
        <TabsContent value="conflicts"><ScheduleConflictsSection /></TabsContent>
        <TabsContent value="designation-load"><DesignationLoadSection /></TabsContent>
        <TabsContent value="programs"><CatalogSection<AcademicProgram> resource="programs" title="Programas" itemLabel="programa" description="Carreras o programas académicos reutilizables." query={programs} fields={commonFields} emptyForm={{ code: '', name: '' }} toForm={(item) => ({ code: item.code, name: item.name })} toPayload={(form) => form} summary={(item) => `${item.code} — ${item.name}`} searchable columns={{ headers: ['Código', 'Nombre'], cells: (item) => [item.code, item.name] }} /></TabsContent>
        <TabsContent value="subjects" className="flex flex-col gap-4">
          <CatalogPeriodField value={catalogPeriod} periods={periods} active={active} onChange={setCatalogPeriod} />
          {missingCategory > 0 && (
            <Alert variant="warning" role="status">
              <AlertCircle aria-hidden="true" />
              <AlertDescription>{missingCategory} {missingCategory === 1 ? 'materia sin clasificar' : 'materias sin clasificar'}: sin categoría no se aplica el límite de materias de los cursos de invierno y verano.</AlertDescription>
              {categoryFilter !== 'unclassified' && <AlertAction><Button type="button" size="sm" variant="outline" onClick={() => setCategoryFilter('unclassified')}>Ver solo sin clasificar</Button></AlertAction>}
            </Alert>
          )}
          <CatalogSection<AcademicSubject> resource="subjects" title="Asignaturas" itemLabel="asignatura" description={<>Materias agrupadas por el semestre de su oferta en el período. La categoría (troncal o complementaria) define cuántas materias puede llevar un estudiante en un curso de invierno o verano. La malla se edita en <Link to="/curriculum" className="font-medium text-foreground underline underline-offset-4">Malla curricular</Link>.</>} query={subjects} fields={[...commonFields, { name: 'description', label: 'Descripción' }, { name: 'category', label: 'Categoría', type: 'select', options: [...CATEGORY_OPTIONS] }]} emptyForm={{ code: '', name: '', description: '', category: UNCLASSIFIED }} toForm={(item) => ({ code: item.code, name: item.name, description: item.description ?? '', category: categoryToForm(item.category) })} toPayload={(form) => ({ code: form.code, name: form.name, description: form.description || null, category: categoryFromForm(form.category) })} summary={(item) => `${item.code} — ${item.name}`} searchable extraFilter={(item) => filterSubjectsByCategory([item], categoryFilter).length > 0} toolbar={<div className="flex flex-col gap-1.5"><Label htmlFor="subjects-category-filter">Categoría</Label><Select value={categoryFilter} items={categoryFilterOptions} onValueChange={(value) => setCategoryFilter((value ?? 'all') as CategoryFilter)}><SelectTrigger id="subjects-category-filter" aria-label="Categoría" className="w-48"><SelectValue /></SelectTrigger><SelectPopup>{categoryFilterOptions.map((option) => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}</SelectPopup></Select></div>} sections={subjectSections} columns={{ headers: ['Código', 'Nombre', 'Categoría', 'Horas teóricas', 'Horas prácticas'], cells: (item) => [item.code, item.name, <CategoryBadge key="category" category={item.category} />, offeringOf(item.id)?.theory_hours ?? '—', offeringOf(item.id)?.practice_hours ?? '—'] }} />
        </TabsContent>
        <TabsContent value="offerings"><CatalogSection<SubjectOffering> resource="offerings" title="Ofertas académicas" itemLabel="oferta académica" description="Carga teórica y práctica por programa, período y semestre." query={offerings} fields={[{ name: 'subject_id', label: 'Asignatura', type: 'select', required: true, options: subjectOptions }, { name: 'program_id', label: 'Programa', type: 'select', required: true, options: programOptions }, { name: 'academic_period', label: 'Período académico', required: true, placeholder: 'II/2026' }, { name: 'semester', label: 'Semestre', type: 'number', min: 1, required: true }, { name: 'theory_hours', label: 'Horas de teoría', type: 'number', min: 0, required: true }, { name: 'practice_hours', label: 'Horas de práctica', type: 'number', min: 0, required: true }]} emptyForm={{ subject_id: '', program_id: '', academic_period: '', semester: '1', theory_hours: '0', practice_hours: '0' }} toForm={(item) => ({ subject_id: String(item.subject_id), program_id: String(item.program_id), academic_period: item.academic_period, semester: String(item.semester), theory_hours: String(item.theory_hours), practice_hours: String(item.practice_hours) })} toPayload={(form) => ({ ...form, subject_id: Number(form.subject_id), program_id: Number(form.program_id), semester: Number(form.semester), theory_hours: Number(form.theory_hours), practice_hours: Number(form.practice_hours) })} summary={(item) => `${item.subject.code} · ${item.subject.name} · ${item.program.code} · ${item.academic_period} · Sem. ${item.semester} · T${item.theory_hours}/P${item.practice_hours}`} recordLabel={(item) => `${item.subject.code} · ${item.program.code} · ${item.academic_period} · Sem. ${item.semester} · T${item.theory_hours}/P${item.practice_hours}`} searchable sections={groupOfferingsByPeriod} extraFilter={(item) => offeringPeriod === 'all' || item.academic_period === offeringPeriod} toolbar={<div className="flex flex-col gap-1.5"><Label htmlFor="offerings-period">Período</Label><Select value={offeringPeriodItems.some((option) => option.value === offeringPeriod) ? offeringPeriod : 'all'} items={offeringPeriodItems} onValueChange={(value) => setOfferingPeriod(value ?? 'all')}><SelectTrigger id="offerings-period" aria-label="Período de las ofertas" className="w-48"><SelectValue /></SelectTrigger><SelectPopup>{offeringPeriodItems.map((option) => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}</SelectPopup></Select></div>} columns={{ headers: ['Asignatura', 'Programa', 'Período', 'Semestre', 'Horas teóricas', 'Horas prácticas'], cells: (item) => [`${item.subject.code} · ${item.subject.name}`, item.program.code, item.academic_period, `${item.semester}.º`, item.theory_hours, item.practice_hours] }} /></TabsContent>
        <TabsContent value="groups" className="flex flex-col gap-4">
          <CatalogPeriodField value={catalogPeriod} periods={periods} active={active} onChange={setCatalogPeriod} />
          <CatalogSection<AcademicGroup> key={launch ? 'launch' : 'plain'} launch={launch} advanceLaunch={(current, saved) => advanceGroupLaunch(current, [...(groups.data ?? []), saved as unknown as AcademicGroup])} onLaunchDone={clearLaunch} resource="groups" title="Grupos" itemLabel="grupo" description="Cada semestre se conforma por sus grupos; consulte su horario en la pestaña Horarios." query={groups} fields={[{ name: 'program_id', label: 'Programa', type: 'select', required: true, options: programOptions }, { name: 'academic_period', label: 'Período académico', required: true }, { name: 'semester', label: 'Semestre', type: 'number', min: 1, required: true }, { name: 'shift', label: 'Turno', required: true }, { name: 'code', label: 'Código', required: true }, { name: 'expected_size', label: 'Cantidad esperada', type: 'number', min: 1 }]} emptyForm={{ program_id: '', academic_period: '', semester: '1', shift: '', code: '', expected_size: '' }} toForm={(item) => ({ program_id: String(item.program_id), academic_period: item.academic_period, semester: String(item.semester), shift: item.shift, code: item.code, expected_size: item.expected_size ? String(item.expected_size) : '' })} toPayload={(form) => ({ ...form, program_id: Number(form.program_id), semester: Number(form.semester), expected_size: optionalPositiveInteger(form.expected_size) })} summary={(item) => `${item.program.code} · ${item.code} · ${item.academic_period} · Sem. ${item.semester} · ${item.shift}`} recordLabel={(item) => `${item.code} (${item.program.code} · ${item.academic_period})`} searchable sections={groupSections} columns={{ headers: ['Código', 'Semestre', 'Turno', 'Tamaño esperado', 'Período'], cells: (item) => [item.code, `${item.semester}.º`, item.shift, item.expected_size ?? '—', item.academic_period] }} />
        </TabsContent>
        <TabsContent value="classrooms"><CatalogSection<Classroom> resource="classrooms" title="Aulas" itemLabel="aula" description="Ambientes, capacidad y equipamiento disponible." query={classrooms} fields={[...commonFields, { name: 'campus', label: 'Campus', required: true }, { name: 'capacity', label: 'Capacidad', type: 'number', min: 1, required: (form) => form.classroom_type === 'classroom' || form.classroom_type === 'laboratory' }, { name: 'classroom_type', label: 'Tipo', type: 'select', required: true, options: [{ value: 'classroom', label: 'Aula' }, { value: 'laboratory', label: 'Laboratorio' }, { value: 'virtual', label: 'Virtual' }, { value: 'other', label: 'Otro' }] }, { name: 'resources', label: 'Recursos (separados por comas)', placeholder: 'proyector, pizarra' }]} emptyForm={{ code: '', name: '', campus: '', capacity: '', classroom_type: 'classroom', resources: '' }} toForm={(item) => ({ code: item.code, name: item.name, campus: item.campus, capacity: item.capacity === null ? '' : String(item.capacity), classroom_type: item.classroom_type, resources: item.resources.join(', ') })} toPayload={(form) => ({ ...form, capacity: form.capacity ? Number(form.capacity) : null, resources: normalizeClassroomResources(form.resources) })} summary={(item) => `${item.code} — ${item.name} · ${item.campus} · Cap. ${item.capacity ?? 'No aplica'} · ${item.resources.join(', ') || 'Sin recursos'}`} searchable columns={{ headers: ['Código', 'Nombre', 'Campus', 'Capacidad', 'Tipo', 'Recursos'], cells: (item) => [item.code, item.name, item.campus, item.capacity ?? 'No aplica', classroomTypeLabel(item.classroom_type), item.resources.join(', ') || 'Sin recursos'] }} /></TabsContent>
        <TabsContent value="availability"><AvailabilitySection /></TabsContent>
      </Tabs>
    </div>
  )
}
