import { AlertCircle, ChevronDown, Download, FileText, Search } from 'lucide-react'
import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'

import { useAppSettings } from '@/api/hooks/useAppSettings'
import { useContractHistoryPage, type ContractDocument, type ContractHistoryPage } from '@/api/hooks/useContracts'
import { useTeachers } from '@/api/hooks/useTeachers'
import { ContractHistoryToolbar } from '@/components/contracts/ContractHistoryToolbar'
import { ContractLinesTable } from '@/components/contracts/ContractLinesTable'
import { CountUp } from '@/components/shared/CountUp'
import { EmptyState } from '@/components/shared/EmptyState'
import { PaginationFooter } from '@/components/shared/PaginationFooter'
import { PersonAvatar } from '@/components/shared/PersonAvatar'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { TeacherTypeBadge } from '@/components/shared/TeacherTypeBadge'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardHeader, CardPanel } from '@/components/ui/card'
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Skeleton } from '@/components/ui/skeleton'
import { teacherTypeLabel } from '@/domain/teacherTypes'
import { useDebouncedValue } from '@/hooks/use-debounced-value'
import { contractVersionLabel, groupByTeacher, splitLatest, type KindFilter } from '@/lib/contractHistoryView'

const PER_PAGE = 15

const hoursFormatter = new Intl.NumberFormat('es-BO', { maximumFractionDigits: 1 })
const amountFormatter = new Intl.NumberFormat('es-BO', { maximumFractionDigits: 0 })

function formatDate(value: string): string {
  return new Intl.DateTimeFormat('es-BO', { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(value))
}

/** The six figures of the ledger on one line, from the server: they cover every document, not just the page. */
function LedgerSummary({ summary }: { summary: ContractHistoryPage['summary'] | undefined }) {
  const figures = [
    { label: 'Documentos emitidos', hint: 'Originales y versiones posteriores del historial', value: summary?.documents },
    { label: 'Originales', hint: 'Primer contrato de cada docente y período', value: summary?.originals },
    { label: 'Versiones posteriores', hint: 'Cambios posteriores a un original', value: summary?.amendments },
    { label: 'Docentes con contrato', hint: 'Docentes con al menos un documento', value: summary?.teachers },
    { label: 'Horas vigentes', hint: 'Carga vigente de cada docente según su última versión', value: summary?.hours, format: (n: number) => hoursFormatter.format(n) },
    { label: 'Monto estimado', hint: 'Horas × tarifa de la carga vigente de cada docente', value: summary?.amount, format: (n: number) => `Bs ${amountFormatter.format(n)}` },
  ]
  return (
    <section aria-label="Resumen del historial" className="rounded-xl border bg-card px-4 py-3 shadow-xs/5">
      <dl className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3 xl:grid-cols-6">
        {figures.map((figure) => (
          <div key={figure.label} title={figure.hint} className="min-w-0">
            <dt className="text-xs text-muted-foreground">{figure.label}</dt>
            <dd className="text-lg font-semibold tabular-nums text-foreground">
              {figure.value === undefined ? '—' : <CountUp value={figure.value} format={figure.format} />}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  )
}

function DocumentBlock({ document, downloading, onDownload }: { document: ContractDocument; downloading: boolean; onDownload: (document: ContractDocument) => void }) {
  const isOriginal = document.document_kind === 'original'
  const versionLabel = contractVersionLabel(document)
  const label = isOriginal ? 'contrato original' : versionLabel.toLowerCase()
  return (
    <div>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge tone={isOriginal ? 'success' : 'info'}>{versionLabel}</StatusBadge>
            <span className="text-sm font-medium text-foreground">{document.academic_period}</span>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            Efectiva {formatDate(document.effective_date)} · emitida {formatDate(document.issued_at)}
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          className="self-start"
          onClick={() => onDownload(document)}
          loading={downloading}
          aria-label={`Descargar ${label} de ${document.teacher_name}`}
        >
          <Download aria-hidden="true" />
          Descargar PDF
        </Button>
      </div>
      <div className="mt-3">
        <ContractLinesTable lines={document.lines} documentLabel={`${label} de ${document.teacher_name}`} />
      </div>
    </div>
  )
}

interface ContractHistorySectionProps {
  /** Public id of the document being downloaded, for the spinner of its button. */
  downloadingFile: string | null
  onDownload: (document: ContractDocument) => void
}

/**
 * The immutable history, a page of teachers at a time: the server filters, pages and adds up the ledger; each teacher
 * shows the latest version and folds the previous ones. It starts on the active period.
 */
export function ContractHistorySection({ downloadingFile, onDownload }: ContractHistorySectionProps) {
  // `?q=` comes from the teacher profile: it looks for that teacher in every period.
  const [searchParams] = useSearchParams()
  const initialSearch = searchParams.get('q') ?? ''
  const { data: settings, isSuccess: settingsLoaded, isError: settingsFailed } = useAppSettings()
  const [search, setSearch] = useState(initialSearch)
  const debouncedSearch = useDebouncedValue(search.trim(), 300)
  // null = the choice was not made: the active period.
  const [periodChoice, setPeriodChoice] = useState<string | null>(initialSearch ? 'all' : null)
  const [kind, setKind] = useState<KindFilter>('all')
  const [page, setPage] = useState(1)
  const { data: allTeachersData } = useTeachers({ page: 1, perPage: 500 })

  const period = periodChoice ?? settings?.active_academic_period ?? 'all'
  const history = useContractHistoryPage(
    {
      page,
      perPage: PER_PAGE,
      search: debouncedSearch || undefined,
      period: period === 'all' ? undefined : period,
      kind: kind === 'all' ? undefined : kind,
    },
    periodChoice !== null || settingsLoaded || settingsFailed,
  )
  const data = history.data
  const teacherTypes = new Map((allTeachersData?.items ?? []).map((t) => [t.ci, t.external_permanent]))
  const groups = groupByTeacher(data?.items ?? [])
  const periods = data?.periods.includes(period) || period === 'all' ? (data?.periods ?? []) : [period, ...(data?.periods ?? [])]
  const totalPages = data ? Math.max(1, Math.ceil(data.total_teachers / PER_PAGE)) : 1
  const hasFilters = search.trim() !== '' || period !== 'all' || kind !== 'all'

  const clearFilters = () => {
    setSearch('')
    setPeriodChoice('all')
    setKind('all')
    setPage(1)
  }

  return (
    <>
      <LedgerSummary summary={data?.summary} />

      <section aria-labelledby="contract-history-heading" className="space-y-4">
        <div className="space-y-1">
          <h3 id="contract-history-heading" className="text-base font-semibold text-foreground">
            Historial Inmutable
          </h3>
          <p className="text-sm text-muted-foreground">Contratos ordenados por docente; de cada uno ves la última versión y, si quieres, las anteriores.</p>
        </div>

        <ContractHistoryToolbar
          search={search}
          onSearchChange={(value) => { setSearch(value); setPage(1) }}
          period={period}
          periods={periods}
          onPeriodChange={(value) => { setPeriodChoice(value); setPage(1) }}
          kind={kind}
          counts={data?.kind_counts ?? { all: 0, original: 0, amendment: 0 }}
          onKindChange={(value) => { setKind(value); setPage(1) }}
        />

        {history.isLoading && (
          <div role="status" aria-live="polite" aria-busy="true" className="space-y-3">
            <span className="sr-only">Cargando historial de contratos…</span>
            <Skeleton className="h-32 w-full rounded-xl" />
            <Skeleton className="h-32 w-full rounded-xl" />
          </div>
        )}
        {history.isError && (
          <Alert variant="error">
            <AlertCircle aria-hidden="true" />
            <AlertDescription>No se pudo cargar el historial de contratos.</AlertDescription>
          </Alert>
        )}
        {data && data.total_teachers === 0 && !hasFilters && (
          <Card>
            <EmptyState illustration="empty-document" icon={FileText} title="Todavía no se emitieron contratos inmutables." />
          </Card>
        )}
        {data && data.total_teachers === 0 && hasFilters && (
          <Card>
            <EmptyState
              illustration="empty-search"
              icon={Search}
              title={periodChoice === null && period !== 'all' && !search.trim() && kind === 'all'
                ? `Todavía no hay contratos emitidos en ${period}.`
                : 'Ningún documento coincide con los filtros.'}
              action={<Button variant="outline" onClick={clearFilters}>{period !== 'all' ? 'Ver todos los períodos' : 'Limpiar filtros'}</Button>}
            />
          </Card>
        )}
        {groups.length > 0 && (
          <ul className="space-y-4">
            {groups.map((group) => {
              const teacherType = teacherTypes.get(group.teacher_ci)
              const { latest, previous } = splitLatest(group)
              return (
                <li key={group.teacher_ci}>
                  <Card>
                    <CardHeader className="border-b">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex min-w-0 items-center gap-3">
                          <PersonAvatar name={group.teacher_name} colorKey={group.teacher_ci} />
                          <div className="min-w-0">
                            <h4 className="truncate text-sm font-semibold text-foreground">{group.teacher_name}</h4>
                            <p className="text-xs text-muted-foreground tabular-nums">CI: {group.teacher_ci}</p>
                          </div>
                          {teacherType && <TeacherTypeBadge type={teacherType} label={teacherTypeLabel(teacherType)} />}
                        </div>
                        <StatusBadge tone="primary">
                          {group.documents.length} {group.documents.length === 1 ? 'versión' : 'versiones'}
                        </StatusBadge>
                      </div>
                    </CardHeader>
                    <CardPanel className="space-y-4">
                      {latest && <DocumentBlock document={latest} downloading={downloadingFile === latest.public_id} onDownload={onDownload} />}
                      {previous.length > 0 && (
                        <Collapsible>
                          <CollapsibleTrigger
                            render={<Button type="button" variant="ghost" size="sm" aria-label={`Ver ${previous.length} ${previous.length === 1 ? 'versión anterior' : 'versiones anteriores'} de ${group.teacher_name}`} />}
                          >
                            <ChevronDown aria-hidden="true" />
                            Ver {previous.length} {previous.length === 1 ? 'versión anterior' : 'versiones anteriores'}
                          </CollapsibleTrigger>
                          <CollapsiblePanel>
                            <div className="space-y-6 border-t pt-4">
                              {[...previous].reverse().map((document) => (
                                <DocumentBlock key={document.public_id} document={document} downloading={downloadingFile === document.public_id} onDownload={onDownload} />
                              ))}
                            </div>
                          </CollapsiblePanel>
                        </Collapsible>
                      )}
                    </CardPanel>
                  </Card>
                </li>
              )
            })}
          </ul>
        )}
        <PaginationFooter page={data?.page ?? page} totalPages={totalPages} onPageChange={setPage} label="Páginas del historial de contratos" />
      </section>
    </>
  )
}
