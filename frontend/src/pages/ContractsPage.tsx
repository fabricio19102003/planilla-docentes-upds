import { useState } from 'react'
import {
  FileSignature,
  Download,
  CheckCircle,
  AlertCircle,
  Users,
  Search,
  FileText,
  ArchiveIcon,
  X,
} from 'lucide-react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardHeader, CardPanel, CardTitle, CardDescription } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Sheet, SheetDescription, SheetHeader, SheetPanel, SheetPopup, SheetTitle } from '@/components/ui/sheet'
import { Spinner } from '@/components/ui/spinner'
import { ContractHistorySection } from '@/components/contracts/ContractHistorySection'
import { IndividualContractCard } from '@/components/contracts/IndividualContractCard'
import { ConfirmActionDialog } from '@/components/shared/ConfirmActionDialog'
import { EmptyState } from '@/components/shared/EmptyState'
import { PageHeader } from '@/components/shared/PageHeader'
import { PersonAvatar } from '@/components/shared/PersonAvatar'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { TONE_CHIP } from '@/components/shared/tones'
import { describeApiError } from '@/lib/apiError'
import { batchAllScopeText, batchResultFigures, buildBatchPreviewSummary, canConfirmBatch, type BatchPreview } from '@/lib/contractBatch'
import { runDownload } from '@/lib/runDownload'
import { cn } from '@/lib/utils'
import { useTeachers } from '@/api/hooks/useTeachers'
import { useAppSettings } from '@/api/hooks/useAppSettings'
import {
  useBatchContractPreview,
  useGenerateBatchContracts,
  downloadContractFile,
  downloadContractDocument,
  downloadContractsZip,
  type ContractDocument,
  type ContractFileInfo,
  type BatchContractRequest,
  type BatchContractResponse,
} from '@/api/hooks/useContracts'

// ─── Constants ────────────────────────────────────────────────────────────────

const DEPARTMENTS = [
  'Pando', 'La Paz', 'Cochabamba', 'Santa Cruz',
  'Beni', 'Oruro', 'Potosí', 'Chuquisaca', 'Tarija',
]

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function getContractErrorMessage(error: unknown): string {
  return describeApiError(error, 'No se pudo emitir el contrato desde la carga académica efectiva.')
}

// ─── Page ─────────────────────────────────────────────────────────────────────

export function ContractsPage() {
  // Config
  const [department, setDepartment] = useState('Pando')

  // Teacher selection
  const [selectMode, setSelectMode] = useState<'all' | 'select'>('all')
  const [selectedCis, setSelectedCis] = useState<Set<string>>(new Set())
  const [searchTerm, setSearchTerm] = useState('')

  // Emission panel
  const [sheetOpen, setSheetOpen] = useState(false)

  // Results
  const [generatedContracts, setGeneratedContracts] = useState<ContractFileInfo[]>([])
  const [generationErrors, setGenerationErrors] = useState<string[]>([])
  const [batchResult, setBatchResult] = useState<Pick<BatchContractResponse, 'issued_new' | 'recovered' | 'skipped'> | null>(null)
  // What the batch would do, asked to the server before anything is issued.
  const [batchPreview, setBatchPreview] = useState<BatchPreview | null>(null)
  const [nothingToDo, setNothingToDo] = useState<BatchPreview | null>(null)
  const [downloadingZip, setDownloadingZip] = useState(false)
  const [downloadingFile, setDownloadingFile] = useState<string | null>(null)

  // Teachers de baja keep their contracts but are not offered for new ones: the picker reads the active teachers
  // (the history reads every teacher for the type badge, de baja included).
  const { data: teachersData } = useTeachers({ page: 1, perPage: 500, status: 'active' })
  const { data: settings } = useAppSettings()
  // Exclude placeholder TEMP teachers — they have no real CI and should not get contracts
  const teachers = (teachersData?.items ?? []).filter((t) => !t.ci.startsWith('TEMP-'))
  const generateBatch = useGenerateBatchContracts()
  const previewBatch = useBatchContractPreview()

  const filteredTeachers = teachers.filter((t) => {
    if (!searchTerm) return true
    const term = searchTerm.toLowerCase()
    return (
      t.full_name.toLowerCase().includes(term) ||
      t.ci.includes(term)
    )
  })

  const toggleTeacher = (ci: string) => {
    setSelectedCis((prev) => {
      const next = new Set(prev)
      if (next.has(ci)) next.delete(ci)
      else next.add(ci)
      return next
    })
  }

  const isConfigValid = department.trim() !== ''

  const canGenerate =
    isConfigValid &&
    (selectMode === 'all' || selectedCis.size > 0)

  const batchPayload = (): BatchContractRequest => ({
    department,
    teacher_cis: selectMode === 'select' ? [...selectedCis] : null,
  })

  // «Emitir» first asks the server what the batch would do; the administrator confirms that, not a guess.
  const handlePreview = () => {
    setNothingToDo(null)
    previewBatch.mutate(batchPayload(), {
      onSuccess: (preview) => {
        if (canConfirmBatch(preview)) setBatchPreview(preview)
        else setNothingToDo(preview)
      },
    })
  }

  const handleGenerate = () => {
    setBatchPreview(null)
    setGeneratedContracts([])
    setGenerationErrors([])
    setBatchResult(null)
    generateBatch.mutate(batchPayload(), {
      onSuccess: (data) => {
        setGeneratedContracts(data.contracts)
        setGenerationErrors(data.errors ?? [])
        setBatchResult({ issued_new: data.issued_new, recovered: data.recovered, skipped: data.skipped })
      },
    })
  }

  const handleDownloadAll = async () => {
    if (generatedContracts.length === 0) return
    setDownloadingZip(true)
    try {
      await runDownload(() => downloadContractsZip(generatedContracts.map((c) => c.filename)))
    } finally {
      setDownloadingZip(false)
    }
  }

  const handleDownloadOne = async (contract: ContractFileInfo) => {
    setDownloadingFile(contract.public_id ?? contract.filename)
    try {
      await runDownload(() => downloadContractFile(contract))
    } finally {
      setDownloadingFile(null)
    }
  }

  const handleHistoryDownload = async (document: ContractDocument) => {
    setDownloadingFile(document.public_id)
    try {
      await runDownload(() => downloadContractDocument(document))
    } finally {
      setDownloadingFile(null)
    }
  }

  const dismissResults = () => {
    setGeneratedContracts([])
    setGenerationErrors([])
    setBatchResult(null)
    generateBatch.reset()
  }

  // The same outcome block lives in the panel while it is open and on the page once it closes,
  // so the download links survive closing the panel.
  const renderEmissionResults = (onDismiss?: () => void) => (
    <>
      {/* Error state */}
      {previewBatch.isError && (
        <Alert variant="error" role="alert">
          <AlertCircle aria-hidden="true" />
          <AlertDescription>{getContractErrorMessage(previewBatch.error)}</AlertDescription>
        </Alert>
      )}

      {nothingToDo && (
        <Alert variant="warning" role="status">
          <AlertCircle aria-hidden="true" />
          <AlertTitle>No hay contratos para emitir ni recuperar</AlertTitle>
          <AlertDescription>
            <p>Los {nothingToDo.total_teachers} docentes considerados quedaron omitidos.</p>
            <ul className="mt-1 list-disc space-y-1 pl-5 text-xs">
              {nothingToDo.skipped_items.map((item) => (
                <li key={item.teacher_ci}>{item.teacher_name}: {item.reason}</li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      )}

      {generateBatch.isError && (
        <Alert variant="error" role="alert">
          <AlertCircle aria-hidden="true" />
          <AlertDescription>{getContractErrorMessage(generateBatch.error)}</AlertDescription>
        </Alert>
      )}

      {generationErrors.length > 0 && (
        <Alert variant="warning" role="status" aria-live="polite">
          <AlertCircle aria-hidden="true" />
          <AlertTitle>Algunos docentes se omitieron:</AlertTitle>
          <AlertDescription>
            <ul className="list-disc space-y-1 pl-5 text-xs">
              {generationErrors.map((error) => (
                <li key={error}>{error}</li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      )}

      {/* Results card */}
      {generatedContracts.length > 0 && (
        <Card role="status" aria-live="polite">
          <CardHeader className="border-b">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <CheckCircle size={20} className="text-success" aria-hidden="true" />
                <div>
                  <CardTitle className="text-base text-success-foreground">
                    {generatedContracts.length} contrato{generatedContracts.length !== 1 ? 's' : ''} emitido{generatedContracts.length !== 1 ? 's' : ''} o recuperado{generatedContracts.length !== 1 ? 's' : ''}
                  </CardTitle>
                  {batchResult && (
                    <div className="mt-1 flex flex-wrap gap-2">
                      {batchResultFigures(batchResult).map((figure) => (
                        <StatusBadge key={figure.label} tone={figure.tone} className="tabular-nums">{figure.label}</StatusBadge>
                      ))}
                    </div>
                  )}
                  <CardDescription>Listos para descargar</CardDescription>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <Button variant="outline" onClick={() => void handleDownloadAll()} loading={downloadingZip}>
                  <ArchiveIcon aria-hidden="true" />
                  Descargar Todos (.zip)
                </Button>
                {onDismiss && (
                  <Button variant="ghost" size="icon" aria-label="Cerrar resultados de emisión" onClick={onDismiss}>
                    <X aria-hidden="true" />
                  </Button>
                )}
              </div>
            </div>
          </CardHeader>
          <div className="max-h-96 divide-y overflow-y-auto">
            {generatedContracts.map((contract) => (
              <div key={contract.filename} className="flex items-center justify-between gap-3 px-6 py-3 hover:bg-accent/50">
                <div className="flex min-w-0 items-center gap-3">
                  <FileText size={16} className="shrink-0 text-primary" aria-hidden="true" />
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-foreground">{contract.teacher_name}</p>
                    <p className="text-xs text-muted-foreground tabular-nums">
                      CI: {contract.teacher_ci} · {formatBytes(contract.file_size)}
                    </p>
                  </div>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-primary"
                  onClick={() => void handleDownloadOne(contract)}
                  loading={downloadingFile === (contract.public_id ?? contract.filename)}
                >
                  <Download aria-hidden="true" />
                  PDF
                </Button>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* Empty state after successful generation with 0 results */}
      {generateBatch.isSuccess && generatedContracts.length === 0 && (
        <Card>
          <EmptyState illustration="empty-document"
            icon={FileSignature}
            title="No se emitieron contratos."
            description="Revisa que los docentes tengan carga efectiva y tarifas completas."
          />
        </Card>
      )}
    </>
  )

  return (
    <div className="space-y-6">
      <PageHeader
        title="Contratos Docentes"
        description="Emite y consulta los contratos de cada docente y sus versiones"
        actions={
          <Button onClick={() => setSheetOpen(true)}>
            <FileSignature aria-hidden="true" />
            Emitir contratos
          </Button>
        }
      />

      <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
        <SheetPopup className="sm:max-w-2xl">
          <SheetHeader>
            <SheetTitle>Emitir contratos</SheetTitle>
            <SheetDescription>Emite un contrato individual o por lote. Cada emisión queda en el historial inmutable.</SheetDescription>
          </SheetHeader>
          <SheetPanel className="space-y-6">
            {/* Config card */}
            <Card>
              <CardHeader>
                <div className="flex items-center gap-3">
                  <div className={cn('flex size-9 items-center justify-center rounded-xl', TONE_CHIP.primary)}>
                    <FileSignature size={16} aria-hidden="true" />
                  </div>
                  <div>
                    <CardTitle className="text-base">Configuración de Emisión</CardTitle>
                    <CardDescription>Parámetros que se aplicarán a todos los contratos generados</CardDescription>
                  </div>
                </div>
              </CardHeader>
              <CardPanel>
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  {/* Department */}
                  <Field>
                    <FieldLabel htmlFor="contract-department">Departamento</FieldLabel>
                    <Select
                      value={department}
                      items={DEPARTMENTS.map((d) => ({ value: d, label: d }))}
                      onValueChange={(value) => setDepartment(value ?? department)}
                    >
                      <SelectTrigger id="contract-department">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectPopup>
                        {DEPARTMENTS.map((d) => (
                          <SelectItem key={d} value={d}>{d}</SelectItem>
                        ))}
                      </SelectPopup>
                    </Select>
                  </Field>

                  <Alert variant="info" className="md:col-span-2">
                    <AlertDescription>
                      La carga y vigencia se toman del horario publicado o de la fuente legacy efectiva, sin modificar designaciones históricas. Tarifas: prácticas Bs {settings?.practice_hourly_rate ?? '—'}; teoría Bs {settings?.hourly_rate ?? '—'}.
                    </AlertDescription>
                  </Alert>
                </div>
              </CardPanel>
            </Card>

            <IndividualContractCard
              teachers={teachers}
              department={department}
              academicPeriod={settings?.active_academic_period}
            />

            {/* Teacher selection card */}
            <Card>
              <CardHeader>
                <div className="flex items-center gap-3">
                  <div className={cn('flex size-9 items-center justify-center rounded-xl', TONE_CHIP.primary)}>
                    <Users size={16} aria-hidden="true" />
                  </div>
                  <div>
                    <CardTitle className="text-base">Selección de Docentes</CardTitle>
                    <CardDescription>Elige para quiénes generar contratos</CardDescription>
                  </div>
                </div>
              </CardHeader>
              <CardPanel className="space-y-4">
                {/* Toggle all/select */}
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant={selectMode === 'all' ? 'default' : 'outline'}
                    aria-pressed={selectMode === 'all'}
                    onClick={() => setSelectMode('all')}
                  >
                    Todos los docentes
                  </Button>
                  <Button
                    type="button"
                    variant={selectMode === 'select' ? 'default' : 'outline'}
                    aria-pressed={selectMode === 'select'}
                    onClick={() => setSelectMode('select')}
                  >
                    Seleccionar docentes
                  </Button>
                </div>

                {selectMode === 'select' && (
                  <>
                    {/* Search */}
                    <div className="relative max-w-sm">
                      <Search size={16} aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 z-10 -translate-y-1/2 text-muted-foreground" />
                      <Input
                        type="search"
                        aria-label="Buscar docentes"
                        value={searchTerm}
                        onChange={(e) => setSearchTerm(e.target.value)}
                        placeholder="Buscar por nombre o CI..."
                        inputClassName="pl-9"
                      />
                    </div>

                    {/* Counter */}
                    {selectedCis.size > 0 && (
                      <p className="text-sm font-medium text-primary">
                        {selectedCis.size} docente{selectedCis.size !== 1 ? 's' : ''} seleccionado{selectedCis.size !== 1 ? 's' : ''}
                      </p>
                    )}

                    {/* Teacher list */}
                    <div className="max-h-72 divide-y overflow-y-auto rounded-lg border">
                      {filteredTeachers.length === 0 ? (
                        <p className="py-6 text-center text-sm text-muted-foreground">No se encontraron docentes</p>
                      ) : (
                        filteredTeachers.map((teacher) => (
                          <label
                            key={teacher.ci}
                            className="flex cursor-pointer items-center gap-3 px-4 py-2.5 hover:bg-accent/50"
                          >
                            <Checkbox
                              checked={selectedCis.has(teacher.ci)}
                              onCheckedChange={() => toggleTeacher(teacher.ci)}
                            />
                            <PersonAvatar name={teacher.full_name} colorKey={teacher.ci} size="sm" />
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-sm font-medium text-foreground">{teacher.full_name}</p>
                              <p className="text-xs text-muted-foreground">CI: {teacher.ci}</p>
                            </div>
                            {selectedCis.has(teacher.ci) && (
                              <CheckCircle size={16} className="shrink-0 text-success" aria-hidden="true" />
                            )}
                          </label>
                        ))
                      )}
                    </div>
                  </>
                )}

                {selectMode === 'all' && (
                  <p className="text-sm text-muted-foreground" data-testid="batch-all-scope">{batchAllScopeText()}</p>
                )}
              </CardPanel>
            </Card>

            {/* Generate button */}
            <div className="flex flex-wrap items-center gap-4">
              <Button onClick={handlePreview} disabled={!canGenerate || generateBatch.isPending || previewBatch.isPending}>
                {generateBatch.isPending ? (
                  <>
                    <Spinner aria-hidden="true" />
                    Emitiendo contratos…
                  </>
                ) : previewBatch.isPending ? (
                  <>
                    <Spinner aria-hidden="true" />
                    Calculando qué se emitirá…
                  </>
                ) : (
                  <>
                    <FileSignature aria-hidden="true" />
                    Emitir o Recuperar Contratos
                  </>
                )}
              </Button>
              {!canGenerate && !generateBatch.isPending && (
                <p className="text-xs text-muted-foreground">
                  {!isConfigValid
                    ? 'Completa el departamento'
                    : 'Selecciona al menos un docente'}
                </p>
              )}
            </div>

            {renderEmissionResults()}
          </SheetPanel>
        </SheetPopup>
      </Sheet>

      <ConfirmActionDialog
        summary={batchPreview ? buildBatchPreviewSummary(batchPreview) : null}
        pending={generateBatch.isPending}
        onConfirm={handleGenerate}
        onCancel={() => setBatchPreview(null)}
      />

      {/* Outcome of the last batch, kept on the page once the panel is closed */}
      {!sheetOpen && <div className="space-y-4">{renderEmissionResults(dismissResults)}</div>}

      <ContractHistorySection downloadingFile={downloadingFile} onDownload={(document) => void handleHistoryDownload(document)} />
    </div>
  )
}
