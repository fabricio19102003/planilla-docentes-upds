import { useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  Search,
  Plus,
  UserPlus,
  IdCard,
  GraduationCap,
  CreditCard,
  Trash2,
  AlertCircle,
  UserMinus,
  UserCheck,
  CheckCircle,
  ArrowDown,
  ArrowUp,
  ChevronsUpDown,
} from 'lucide-react'
import { useTeachers, useCreateTeacher, useBulkDeleteTeachers, useSetTeachersStatus, useProfessionSuggestions, type TeacherSortKey } from '@/api/hooks/useTeachers'
import { PageHeader } from '@/components/shared/PageHeader'
import { TableCard } from '@/components/shared/TableCard'
import { TeacherMobileCards } from '@/components/teachers/TeacherMobileCards'
import { Card, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { EmptyState } from '@/components/shared/EmptyState'
import { PaginationFooter } from '@/components/shared/PaginationFooter'
import { ConfirmAlertDialog, type ConfirmAlertSummary } from '@/components/shared/ConfirmAlertDialog'
import { Alert, AlertAction, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Field, FieldLabel } from '@/components/ui/field'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from '@/components/ui/dialog'
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'

import type { Teacher } from '@/api/types'
import { useIsMobile } from '@/hooks/use-media-query'
import { describeApiError } from '@/lib/apiError'
import { CHECKBOX_HIT_AREA } from '@/lib/touchTarget'
import { focusIssue, firstIssue, issueFor, issuesSummary, teacherFormIssues, type FieldIssue } from '@/lib/formValidation'
import {
  TEACHER_STATUS_OPTIONS,
  buildBajaSummary,
  buildDeleteSummary,
  describeBlockedDeletions,
  type TeacherActionSummary,
  type TeacherStatusFilter,
} from '@/lib/teacherLifecycle'
import { TEACHER_TYPE_OPTIONS, teacherTypeLabel } from '@/domain/teacherTypes'
import { PersonAvatar } from '@/components/shared/PersonAvatar'
import { TeacherTypeBadge } from '@/components/shared/TeacherTypeBadge'
import type { TeacherType } from '@/domain/teacherTypes'

const GENDER_ITEMS = [
  { value: 'M', label: 'Masculino' },
  { value: 'F', label: 'Femenino' },
]

// ─── Create Teacher Dialog ────────────────────────────────────────────────────
function CreateTeacherDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const createTeacher = useCreateTeacher()
  const professions = useProfessionSuggestions(open)
  const [form, setForm] = useState({
    ci: '',
    full_name: '',
    email: '',
    phone: '',
    gender: '',
    external_permanent: '',
    academic_level: '',
    profession: '',
    specialty: '',
    bank: '',
    account_number: '',
    sap_code: '',
    invoice_retention: '',
  })
  const [error, setError] = useState<string | null>(null)
  const [issues, setIssues] = useState<FieldIssue[]>([])

  const clearIssue = (id: string) => setIssues((current) => current.filter((issue) => issue.id !== id))
  const issueMessage = (id: string) => issueFor(issues, id)?.message

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const found = teacherFormIssues(form)
    setIssues(found)
    if (found.length > 0) {
      setError(null)
      focusIssue(firstIssue(found))
      return
    }
    setError(null)
    try {
      await createTeacher.mutateAsync({
        ci: form.ci,
        full_name: form.full_name,
        email: form.email || undefined,
        phone: form.phone || undefined,
        gender: form.gender || undefined,
        external_permanent: (form.external_permanent || undefined) as TeacherType | undefined,
        academic_level: form.academic_level || undefined,
        profession: form.profession || undefined,
        specialty: form.specialty || undefined,
        bank: form.bank || undefined,
        account_number: form.account_number || undefined,
        sap_code: form.sap_code || undefined,
        invoice_retention: form.invoice_retention || undefined,
      })
      setForm({
        ci: '',
        full_name: '',
        email: '',
        phone: '',
        gender: '',
        external_permanent: '',
        academic_level: '',
        profession: '',
        specialty: '',
        bank: '',
        account_number: '',
        sap_code: '',
        invoice_retention: '',
      })
      onClose()
    } catch (err: unknown) {
      setError(describeApiError(err, 'No se pudo crear el docente.'))
    }
  }

  return (
    <Dialog open={open} onOpenChange={onClose}>
      <DialogPopup className="max-w-2xl">
        <DialogHeader>
          <div className="flex items-center gap-3">
            <div className="flex size-10 items-center justify-center rounded-xl bg-primary/10">
              <UserPlus size={20} className="text-primary" />
            </div>
            <div className="flex flex-col gap-1">
              <DialogTitle>Nuevo Docente</DialogTitle>
              <DialogDescription>Completa los datos del docente</DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
          <DialogPanel className="space-y-5">
            {/* Section: Identificación */}
            <div>
              <div className="flex items-center gap-2 mb-3">
                <IdCard size={14} className="text-muted-foreground" />
                <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Identificación
                </p>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Field>
                  <FieldLabel>CI *</FieldLabel>
                  <Input
                    id="teacher-ci"
                    value={form.ci}
                    onChange={(e) => { setForm((f) => ({ ...f, ci: e.target.value })); clearIssue('teacher-ci') }}
                    placeholder="12345678"
                    aria-invalid={issueMessage('teacher-ci') ? true : undefined}
                    aria-describedby={issueMessage('teacher-ci') ? 'teacher-ci-error' : undefined}
                  />
                  {issueMessage('teacher-ci') && (
                    <p id="teacher-ci-error" className="text-xs text-destructive-foreground">{issueMessage('teacher-ci')}</p>
                  )}
                </Field>
                <Field>
                  <FieldLabel>Nombre Completo *</FieldLabel>
                  <Input
                    id="teacher-full-name"
                    value={form.full_name}
                    onChange={(e) => { setForm((f) => ({ ...f, full_name: e.target.value })); clearIssue('teacher-full-name') }}
                    placeholder="Juan Pérez García"
                    aria-invalid={issueMessage('teacher-full-name') ? true : undefined}
                    aria-describedby={issueMessage('teacher-full-name') ? 'teacher-full-name-error' : undefined}
                  />
                  {issueMessage('teacher-full-name') && (
                    <p id="teacher-full-name-error" className="text-xs text-destructive-foreground">{issueMessage('teacher-full-name')}</p>
                  )}
                </Field>
              </div>
            </div>

            {/* Section: Datos Personales */}
            <div>
              <div className="flex items-center gap-2 mb-3">
                <IdCard size={14} className="text-muted-foreground" />
                <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Datos Personales
                </p>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Field>
                  <FieldLabel>Email</FieldLabel>
                  <Input
                    type="email"
                    value={form.email}
                    onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
                    placeholder="docente@upds.edu.bo"
                  />
                </Field>
                <Field>
                  <FieldLabel>Teléfono</FieldLabel>
                  <Input
                    value={form.phone}
                    onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))}
                    placeholder="70012345"
                  />
                </Field>
                <Field>
                  <FieldLabel>Género</FieldLabel>
                  <Select
                    value={form.gender || null}
                    items={GENDER_ITEMS}
                    onValueChange={(v) => setForm((f) => ({ ...f, gender: v ?? '' }))}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="Seleccionar..." />
                    </SelectTrigger>
                    <SelectPopup>
                      <SelectItem value="M">Masculino</SelectItem>
                      <SelectItem value="F">Femenino</SelectItem>
                    </SelectPopup>
                  </Select>
                </Field>
                <Field>
                  <FieldLabel>Tipo</FieldLabel>
                  <Select
                    value={form.external_permanent || null}
                    items={TEACHER_TYPE_OPTIONS}
                    onValueChange={(v) => setForm((f) => ({ ...f, external_permanent: v ?? '' }))}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="Seleccionar..." />
                    </SelectTrigger>
                    <SelectPopup>
                      {TEACHER_TYPE_OPTIONS.map((option) => (
                        <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                </Field>
              </div>
            </div>

            {/* Section: Datos Académicos */}
            <div>
              <div className="flex items-center gap-2 mb-3">
                <GraduationCap size={14} className="text-muted-foreground" />
                <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Datos Académicos
                </p>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Field>
                  <FieldLabel>Nivel Académico</FieldLabel>
                  <Select
                    value={form.academic_level || null}
                    onValueChange={(v) => setForm((f) => ({ ...f, academic_level: v ?? '' }))}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="Seleccionar..." />
                    </SelectTrigger>
                    <SelectPopup>
                      <SelectItem value="Licenciatura">Licenciatura</SelectItem>
                      <SelectItem value="Maestría">Maestría</SelectItem>
                      <SelectItem value="Doctorado">Doctorado</SelectItem>
                      <SelectItem value="Especialidad">Especialidad</SelectItem>
                      <SelectItem value="Técnico Superior">Técnico Superior</SelectItem>
                    </SelectPopup>
                  </Select>
                </Field>
                <Field>
                  <FieldLabel>Profesión</FieldLabel>
                  <Input
                    list="teacher-professions"
                    value={form.profession}
                    onChange={(e) => setForm((f) => ({ ...f, profession: e.target.value }))}
                    placeholder="Ej: Ingeniero de Sistemas"
                  />
                  <datalist id="teacher-professions">
                    {(professions.data ?? []).map((profession) => <option key={profession} value={profession} />)}
                  </datalist>
                </Field>
                <Field>
                  <FieldLabel>Especialidad</FieldLabel>
                  <Input
                    value={form.specialty}
                    onChange={(e) => setForm((f) => ({ ...f, specialty: e.target.value }))}
                    placeholder="Ej: Desarrollo de Software"
                  />
                </Field>
                <Field>
                  <FieldLabel>Código SAP</FieldLabel>
                  <Input
                    value={form.sap_code}
                    onChange={(e) => setForm((f) => ({ ...f, sap_code: e.target.value }))}
                    placeholder="Ej: SAP-001"
                  />
                </Field>
              </div>
            </div>

            {/* Section: Datos Bancarios */}
            <div>
              <div className="flex items-center gap-2 mb-3">
                <CreditCard size={14} className="text-muted-foreground" />
                <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Datos Bancarios
                </p>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Field>
                  <FieldLabel>Banco</FieldLabel>
                  <Input
                    value={form.bank}
                    onChange={(e) => setForm((f) => ({ ...f, bank: e.target.value }))}
                    placeholder="Ej: Banco Unión"
                  />
                </Field>
                <Field>
                  <FieldLabel>Número de Cuenta</FieldLabel>
                  <Input
                    value={form.account_number}
                    onChange={(e) => setForm((f) => ({ ...f, account_number: e.target.value }))}
                    placeholder="Ej: 1234567890"
                  />
                </Field>
                <Field>
                  <FieldLabel>Retención Factura</FieldLabel>
                  <Input
                    value={form.invoice_retention}
                    onChange={(e) => setForm((f) => ({ ...f, invoice_retention: e.target.value }))}
                    placeholder="Ej: IT, IUE"
                  />
                </Field>
              </div>
            </div>

          </DialogPanel>

          {(issues.length > 0 || error) && (
            <div className="px-6 pb-3">
              <Alert variant="error" role="alert">
                <AlertCircle aria-hidden="true" />
                <AlertDescription>{error ?? issuesSummary(issues)}</AlertDescription>
              </Alert>
            </div>
          )}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancelar
            </Button>
            <Button type="submit" loading={createTeacher.isPending}>
              {createTeacher.isPending ? (
                'Creando...'
              ) : (
                <>
                  <UserPlus aria-hidden="true" />
                  Crear Docente
                </>
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  )
}

// ─── Main Page ────────────────────────────────────────────────────────────────
const TABLE_HEADERS: Array<{ label: string; sort?: TeacherSortKey }> = [
  { label: 'Nombre Completo', sort: 'full_name' },
  { label: 'C.I.', sort: 'ci' },
  { label: 'Correo' },
  { label: 'Profesión', sort: 'profession' },
  { label: 'Tipo', sort: 'type' },
  { label: 'Detalle' },
]
const SORT_ITEMS: Array<{ value: string; label: string; key: TeacherSortKey; direction: 'asc' | 'desc' }> = [
  { value: 'full_name:asc', label: 'Nombre (A–Z)', key: 'full_name', direction: 'asc' },
  { value: 'full_name:desc', label: 'Nombre (Z–A)', key: 'full_name', direction: 'desc' },
  { value: 'ci:asc', label: 'C.I.', key: 'ci', direction: 'asc' },
  { value: 'profession:asc', label: 'Profesión', key: 'profession', direction: 'asc' },
  { value: 'type:asc', label: 'Tipo', key: 'type', direction: 'asc' },
]
const SKELETON_ROWS = 6
const PER_PAGE = 25
const ALL_TYPES = 'all'
const TYPE_ITEMS = [{ value: ALL_TYPES, label: 'Todos los tipos' }, ...TEACHER_TYPE_OPTIONS]

type TeacherAction = 'baja' | 'reactivar' | 'eliminar'
type SelectedTeacher = { full_name: string; active: boolean }
interface ResultNotice {
  tone: 'success' | 'warning'
  title: string
  lines: string[]
}

function toDialogSummary(summary: TeacherActionSummary, typedCount?: number): ConfirmAlertSummary {
  return {
    title: summary.title,
    confirmLabel: summary.confirmLabel,
    tone: summary.tone,
    rows: summary.rows,
    items: summary.names,
    warning: summary.warning,
    consequence: summary.consequence,
    typedConfirmation: typedCount === undefined
      ? undefined
      : { label: `Escribe ${typedCount} para confirmar`, expected: String(typedCount) },
  }
}

export function TeachersPage() {
  const isMobile = useIsMobile()
  const [search, setSearch] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState<TeacherStatusFilter>('active')
  const [typeFilter, setTypeFilter] = useState<TeacherType | undefined>(undefined)
  const [sort, setSort] = useState<{ key: TeacherSortKey; direction: 'asc' | 'desc' }>({ key: 'full_name', direction: 'asc' })
  const [page, setPage] = useState(1)
  const [createOpen, setCreateOpen] = useState(false)
  const [selected, setSelected] = useState<Map<string, SelectedTeacher>>(new Map())
  const [pendingAction, setPendingAction] = useState<TeacherAction | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [notice, setNotice] = useState<ResultNotice | null>(null)
  const searchTimeout = useRef<ReturnType<typeof setTimeout> | null>(null)
  const bulkDelete = useBulkDeleteTeachers()
  const setStatus = useSetTeachersStatus()

  const { data, isLoading, error, refetch } = useTeachers({
    search: debouncedSearch || undefined,
    page,
    perPage: PER_PAGE,
    status: statusFilter,
    type: typeFilter,
    sortBy: sort.key,
    sortDir: sort.direction,
  })

  const totalPages = data ? Math.max(1, Math.ceil(data.total / PER_PAGE)) : 1

  // A click on the sorted column flips it; another column starts A to Z. Either way the list starts again on page 1.
  const changeSort = (key: TeacherSortKey) => {
    setSort((previous) => ({ key, direction: previous.key === key && previous.direction === 'asc' ? 'desc' : 'asc' }))
    setPage(1)
  }

  const handleSearchChange = (value: string) => {
    setSearch(value)
    setPage(1)
    if (searchTimeout.current) clearTimeout(searchTimeout.current)
    searchTimeout.current = setTimeout(() => {
      setDebouncedSearch(value)
    }, 300)
  }

  const allOnPageSelected =
    (data?.items?.length ?? 0) > 0 &&
    (data?.items ?? []).every((t) => selected.has(t.ci))

  const selectedList = [...selected].map(([ci, teacher]) => ({ ci, full_name: teacher.full_name, active: teacher.active }))
  const activeSelected = selectedList.filter((teacher) => teacher.active)
  const inactiveSelected = selectedList.filter((teacher) => !teacher.active)
  const selectedLabel = `${selected.size} docente${selected.size !== 1 ? 's' : ''}`

  const toggleTeacher = (teacher: Teacher, checked: boolean) => {
    const next = new Map(selected)
    if (checked) next.set(teacher.ci, { full_name: teacher.full_name, active: teacher.is_active !== false })
    else next.delete(teacher.ci)
    setSelected(next)
  }

  const closeDialog = () => {
    setPendingAction(null)
    setActionError(null)
  }

  const confirmAction = async () => {
    if (!pendingAction) return
    setActionError(null)
    try {
      if (pendingAction === 'eliminar') {
        const result = await bulkDelete.mutateAsync([...selected.keys()])
        const kept = describeBlockedDeletions(result.blocked ?? [])
        setNotice({
          tone: kept.length || result.errors.length ? 'warning' : 'success',
          title: `${result.deleted} docente(s) eliminado(s).`,
          lines: [
            ...(kept.length ? ['No se eliminaron porque tienen historial; puedes darlos de baja:', ...kept] : []),
            ...result.errors,
          ],
        })
      } else {
        const deactivate = pendingAction === 'baja'
        const targets = deactivate ? activeSelected : inactiveSelected
        const result = await setStatus.mutateAsync({ teacherCis: targets.map((teacher) => teacher.ci), isActive: !deactivate })
        setNotice({
          tone: result.errors.length ? 'warning' : 'success',
          title: `${result.updated} docente(s) ${deactivate ? 'dados de baja' : 'reactivados'}`,
          lines: [
            ...(deactivate ? ['Su historial no cambió; puedes reactivarlos desde el filtro «De baja».'] : []),
            ...result.errors,
          ],
        })
      }
      setSelected(new Map())
      closeDialog()
    } catch (err) {
      setActionError(describeApiError(err, 'No se pudo completar la acción sobre los docentes seleccionados.'))
    }
  }

  const dialogSummary: ConfirmAlertSummary | null = (() => {
    if (pendingAction === 'baja') return toDialogSummary(buildBajaSummary(activeSelected, true))
    if (pendingAction === 'reactivar') return toDialogSummary(buildBajaSummary(inactiveSelected, false))
    if (pendingAction === 'eliminar') return toDialogSummary(buildDeleteSummary(selectedList), selectedList.length)
    return null
  })()

  const emptyTitle = debouncedSearch
    ? `No se encontraron docentes para "${debouncedSearch}"`
    : statusFilter === 'inactive'
      ? 'No hay docentes de baja'
      : 'No hay docentes registrados aún'
  const emptyDescription = debouncedSearch
    ? 'Prueba con otro nombre o C.I.'
    : statusFilter === 'inactive'
      ? 'Los docentes que des de baja aparecen aquí.'
      : 'Crea el primer docente con el botón Nuevo Docente.'

  const selectPage = (checked: boolean) => {
    setSelected(new Map(checked
      ? (data?.items ?? []).map((t) => [t.ci, { full_name: t.full_name, active: t.is_active !== false }] as const)
      : []))
  }

  const selectionBar = (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-medium text-foreground">
              {selected.size} docente{selected.size !== 1 ? 's' : ''} seleccionado{selected.size !== 1 ? 's' : ''}
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="outline" size="sm" onClick={() => setSelected(new Map())}>
                Deseleccionar
              </Button>
              {activeSelected.length > 0 && (
                <Button size="sm" onClick={() => setPendingAction('baja')}>
                  <UserMinus aria-hidden="true" />
                  Dar de baja
                </Button>
              )}
              {inactiveSelected.length > 0 && (
                <Button size="sm" onClick={() => setPendingAction('reactivar')}>
                  <UserCheck aria-hidden="true" />
                  Reactivar
                </Button>
              )}
              <Button variant="destructive-outline" size="sm" onClick={() => setPendingAction('eliminar')}>
                <Trash2 aria-hidden="true" />
                Eliminar definitivamente
              </Button>
            </div>
          </div>
  )

  return (
    <div className="space-y-6">
      <PageHeader
        title="Docentes"
        description="Busca, crea y administra el padrón de docentes de la sede."
        actions={
          <Button onClick={() => setCreateOpen(true)}>
            <Plus aria-hidden="true" />
            Nuevo Docente
          </Button>
        }
      />

      {error && (
        <Alert variant="error">
          <AlertCircle aria-hidden="true" />
          <AlertTitle>No se pudo cargar el listado de docentes</AlertTitle>
          <AlertDescription>Revisa tu conexión e intenta nuevamente.</AlertDescription>
          <AlertAction>
            <Button variant="outline" size="sm" onClick={() => void refetch()}>
              Reintentar
            </Button>
          </AlertAction>
        </Alert>
      )}

      {notice && (
        <Alert variant={notice.tone} role="status">
          {notice.tone === 'success' ? <CheckCircle aria-hidden="true" /> : <AlertCircle aria-hidden="true" />}
          <AlertTitle>{notice.title}</AlertTitle>
          {notice.lines.length > 0 && (
            <AlertDescription>
              <ul className="list-disc pl-4">
                {notice.lines.map((line) => <li key={line}>{line}</li>)}
              </ul>
            </AlertDescription>
          )}
          <AlertAction>
            <Button variant="outline" size="sm" onClick={() => setNotice(null)}>Cerrar</Button>
          </AlertAction>
        </Alert>
      )}

      <div className="flex flex-wrap items-end gap-3">
        <div className="relative w-full sm:max-w-sm">
          <Search size={16} aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 z-10 -translate-y-1/2 text-muted-foreground" />
          <Input
            type="search"
            aria-label="Buscar docentes"
            placeholder="Buscar por nombre o C.I."
            value={search}
            onChange={(e) => handleSearchChange(e.target.value)}
            inputClassName="pl-9"
          />
        </div>
        <Field className="w-44">
          <FieldLabel htmlFor="teacher-status-filter">Estado</FieldLabel>
          <Select
            value={statusFilter}
            items={TEACHER_STATUS_OPTIONS}
            onValueChange={(value) => {
              setStatusFilter((value ?? 'active') as TeacherStatusFilter)
              setPage(1)
              setSelected(new Map())
            }}
          >
            <SelectTrigger id="teacher-status-filter"><SelectValue /></SelectTrigger>
            <SelectPopup>
              {TEACHER_STATUS_OPTIONS.map((option) => (
                <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
              ))}
            </SelectPopup>
          </Select>
        </Field>
        <Field className="w-44">
          <FieldLabel htmlFor="teacher-type-filter">Tipo</FieldLabel>
          <Select
            value={typeFilter ?? ALL_TYPES}
            items={TYPE_ITEMS}
            onValueChange={(value) => {
              setTypeFilter(!value || value === ALL_TYPES ? undefined : (value as TeacherType))
              setPage(1)
              setSelected(new Map())
            }}
          >
            <SelectTrigger id="teacher-type-filter"><SelectValue /></SelectTrigger>
            <SelectPopup>
              {TYPE_ITEMS.map((option) => (
                <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
              ))}
            </SelectPopup>
          </Select>
        </Field>
      </div>

      {isMobile ? (
        <Card className="gap-0 overflow-hidden">
          <CardHeader className="border-b pb-4">
            <CardTitle className="text-base">Listado de Docentes</CardTitle>
            {data && <CardDescription>{`${data.total} docente${data.total !== 1 ? 's' : ''}`}</CardDescription>}
          </CardHeader>
          <Field className="border-b px-4 py-3">
            <FieldLabel htmlFor="teacher-sort">Ordenar por</FieldLabel>
            <Select
              value={`${sort.key}:${sort.direction}`}
              items={SORT_ITEMS}
              onValueChange={(value) => {
                const choice = SORT_ITEMS.find((item) => item.value === value)
                if (!choice) return
                setSort({ key: choice.key, direction: choice.direction })
                setPage(1)
              }}
            >
              <SelectTrigger id="teacher-sort"><SelectValue /></SelectTrigger>
              <SelectPopup>
                {SORT_ITEMS.map((item) => (
                  <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </Field>
          {selected.size > 0 && <div className="border-b bg-primary/5 px-4 py-3">{selectionBar}</div>}
          {!isLoading && !!data?.items.length && (
            <div className="flex items-center gap-3 border-b px-4 py-3 text-sm font-medium text-foreground">
              <Checkbox
                className={CHECKBOX_HIT_AREA}
                aria-label="Seleccionar todos los docentes de la página"
                checked={allOnPageSelected}
                onCheckedChange={selectPage}
              />
              <span aria-hidden="true" className="cursor-pointer" onClick={() => selectPage(!allOnPageSelected)}>
                Seleccionar todos los docentes de la página
              </span>
            </div>
          )}
          {!isLoading && !data?.items.length ? (
            <EmptyState illustration="empty-search" title={emptyTitle} description={emptyDescription} />
          ) : (
            <TeacherMobileCards items={data?.items ?? []} loading={isLoading} selected={new Set(selected.keys())} onToggle={toggleTeacher} />
          )}
          {totalPages > 1 && (
            <div className="border-t px-4 py-3">
              <PaginationFooter page={page} totalPages={totalPages} onPageChange={setPage} label="Páginas de docentes" />
            </div>
          )}
        </Card>
      ) : (
        <TableCard
          title="Listado de Docentes"
          description={data ? `${data.total} docente${data.total !== 1 ? 's' : ''}` : undefined}
          footer={totalPages > 1 ? <PaginationFooter page={page} totalPages={totalPages} onPageChange={setPage} label="Páginas de docentes" /> : undefined}
        >
          <TableHeader>
            {selected.size > 0 && (
              <TableRow className="bg-primary/5 hover:bg-primary/5">
                <TableCell colSpan={TABLE_HEADERS.length + 1} className="px-4 py-3">
                  {selectionBar}
                </TableCell>
              </TableRow>
            )}
            <TableRow className="bg-muted/40 hover:bg-muted/40">
              <TableHead className="w-10 px-4">
                <Checkbox
                  className={CHECKBOX_HIT_AREA}
                  aria-label="Seleccionar todos los docentes de la página"
                  checked={allOnPageSelected}
                  onCheckedChange={selectPage}
                />
              </TableHead>
              {TABLE_HEADERS.map((header) => {
                const sorted = header.sort !== undefined && sort.key === header.sort
                const Icon = !sorted ? ChevronsUpDown : sort.direction === 'asc' ? ArrowUp : ArrowDown
                return (
                  <TableHead
                    key={header.label}
                    className="h-10 px-4 text-xs font-medium uppercase tracking-wider"
                    aria-sort={header.sort === undefined ? undefined : !sorted ? 'none' : sort.direction === 'asc' ? 'ascending' : 'descending'}
                  >
                    {header.sort ? (
                      <button
                        type="button"
                        onClick={() => changeSort(header.sort!)}
                        className="inline-flex items-center gap-1 uppercase outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        {header.label}
                        <Icon aria-hidden="true" className="size-3.5" />
                      </button>
                    ) : header.label}
                  </TableHead>
                )
              })}
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading ? (
              Array.from({ length: SKELETON_ROWS }, (_, rowIndex) => (
                <TableRow key={rowIndex}>
                  {Array.from({ length: TABLE_HEADERS.length + 1 }, (_, cellIndex) => (
                    <TableCell key={cellIndex} className="px-4 py-3">
                      <Skeleton className="h-4 w-full max-w-32" />
                    </TableCell>
                  ))}
                </TableRow>
              ))
            ) : !data?.items.length ? (
              <TableRow className="hover:bg-transparent">
                <TableCell colSpan={TABLE_HEADERS.length + 1} className="p-0 whitespace-normal">
                  <EmptyState
                    illustration="empty-search"
                    title={
                      emptyTitle
                    }
                    description={emptyDescription}
                  />
                </TableCell>
              </TableRow>
            ) : (
              data.items.map((teacher: Teacher) => (
                <TableRow key={teacher.ci} data-state={selected.has(teacher.ci) ? 'selected' : undefined}>
                  <TableCell className="w-10 px-4 py-3">
                    <Checkbox
                      className={CHECKBOX_HIT_AREA}
                      aria-label={`Seleccionar a ${teacher.full_name}`}
                      checked={selected.has(teacher.ci)}
                      onCheckedChange={(checked) => toggleTeacher(teacher, Boolean(checked))}
                    />
                  </TableCell>
                  <TableCell className="px-4 py-3 font-medium text-foreground">
                    <span className="flex items-center gap-3">
                      <PersonAvatar name={teacher.full_name} colorKey={teacher.ci} size="sm" />
                      <Link to={`/teachers/${teacher.ci}`} className="rounded-sm outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">
                        {teacher.full_name}
                      </Link>
                      {teacher.is_active === false && <StatusBadge tone="warning">De baja</StatusBadge>}
                    </span>
                  </TableCell>
                  <TableCell className="px-4 py-3 text-muted-foreground tabular-nums">{teacher.ci}</TableCell>
                  <TableCell className="px-4 py-3 text-muted-foreground">{teacher.email ?? '—'}</TableCell>
                  <TableCell className="px-4 py-3 text-muted-foreground">{teacher.profession ?? '—'}</TableCell>
                  <TableCell className="px-4 py-3"><TeacherTypeBadge type={teacher.external_permanent} label={teacherTypeLabel(teacher.external_permanent)} /></TableCell>
                  <TableCell className="px-4 py-3">
                    <Button variant="link" size="sm" className="px-0 text-primary" render={<Link to={`/teachers/${teacher.ci}`} />}>
                      Ver más →
                    </Button>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </TableCard>
      )}

      <CreateTeacherDialog open={createOpen} onClose={() => setCreateOpen(false)} />

      <ConfirmAlertDialog
        summary={dialogSummary}
        pending={bulkDelete.isPending || setStatus.isPending}
        description={actionError ?? (pendingAction === 'eliminar' ? `Vas a eliminar ${selectedLabel} de forma permanente.` : undefined)}
        onConfirm={() => void confirmAction()}
        onCancel={closeDialog}
      />
    </div>
  )
}
