import { CalendarOff, ChevronDown, ChevronUp, Info, Plus, Trash2 } from 'lucide-react'
import type { ExcludedDay } from '@/api/types'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { TONE_CHIP, TONE_TEXT } from '@/components/shared/tones'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { formatDateInBolivia as formatDate } from '@/lib/boliviaDates'
import { cn } from '@/lib/utils'

import { getGroupsForSubject, getSubjectOptionKey, getUniqueSubjects } from './exclusion-rows'
import { SCOPE_ITEMS } from './planilla-constants'
import type { ExclusionRows } from './useExclusionRows'

interface ExclusionPanelProps {
  exclusions: ExclusionRows
}

export function ExclusionPanel({ exclusions }: ExclusionPanelProps) {
  const {
    excludedDays,
    exclusionPanelOpen,
    setExclusionPanelOpen,
    newExclusion,
    designationOptions,
    designationOptionsLoading,
    addExclusionRow,
    removeExclusionRow,
    updateNewExclusion,
    canAddExclusion,
  } = exclusions

  return (
    <section className="border-t pt-5">
      <button
        type="button"
        onClick={() => setExclusionPanelOpen(prev => !prev)}
        aria-expanded={exclusionPanelOpen}
        className="flex w-full items-center justify-between gap-3 rounded-lg text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="flex items-center gap-3">
          <span className={cn('flex size-9 shrink-0 items-center justify-center rounded-lg', TONE_CHIP.neutral)}>
            <CalendarOff className="size-4" aria-hidden="true" />
          </span>
          <span>
            <span className="flex items-center gap-2 text-sm font-semibold text-foreground">
              Días excluidos del cálculo
              {excludedDays.length > 0 && <StatusBadge tone="primary" className="tabular-nums">{excludedDays.length}</StatusBadge>}
            </span>
            <span className="block text-xs text-muted-foreground">
              {excludedDays.length === 0
                ? 'Sin exclusiones — todos los días se calculan normalmente'
                : `${excludedDays.length} día(s) excluido(s) de la planilla`}
            </span>
          </span>
        </span>
        <span className="flex shrink-0 items-center gap-1 text-xs font-medium text-muted-foreground">
          {exclusionPanelOpen ? 'Cerrar' : 'Abrir'}
          {exclusionPanelOpen ? <ChevronUp className="size-4" aria-hidden="true" /> : <ChevronDown className="size-4" aria-hidden="true" />}
        </span>
      </button>

      {exclusionPanelOpen && (
        <div className="mt-4 space-y-4">
          {/* Add exclusion form */}
          <form
            onSubmit={(e) => { e.preventDefault(); addExclusionRow() }}
            className="space-y-3 rounded-xl border border-dashed p-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-sm font-semibold text-foreground">Agregar exclusión</p>
                <p className="text-xs text-muted-foreground">Completa los datos y confirma para enviarla a la lista.</p>
              </div>
              <Button type="submit" size="sm" disabled={!canAddExclusion}>
                <Plus />
                Agregar
              </Button>
            </div>

            <div className="flex flex-wrap items-start gap-3">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="exclusion-date">Fecha <span aria-hidden="true" className={TONE_TEXT.destructive}>*</span></Label>
                <Input
                  id="exclusion-date"
                  type="date"
                  value={newExclusion.date}
                  onChange={e => updateNewExclusion({ date: e.target.value })}
                  className="w-44"
                  inputClassName="tabular-nums"
                  required
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <Label htmlFor="exclusion-scope">Alcance</Label>
                <Select
                  value={newExclusion.scope}
                  items={SCOPE_ITEMS}
                  onValueChange={(value) => updateNewExclusion({ scope: value as ExcludedDay['scope'] })}
                >
                  <SelectTrigger id="exclusion-scope" className="min-w-36"><SelectValue /></SelectTrigger>
                  <SelectPopup>
                    {SCOPE_ITEMS.map(({ value, label }) => (
                      <SelectItem key={value} value={value}>{label}</SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              </div>

              {newExclusion.scope === 'semester' && (
                <div className="min-w-[220px] max-w-sm flex-1 flex flex-col gap-1.5">
                  <Label>Semestres <span aria-hidden="true" className={TONE_TEXT.destructive}>*</span></Label>
                  <div className="max-h-44 space-y-1 overflow-y-auto rounded-lg border bg-muted/40 p-2">
                    {designationOptionsLoading ? (
                      <Skeleton className="h-6 w-full" />
                    ) : designationOptions.semesters.length === 0 ? (
                      <p className="px-1 py-1 text-xs text-muted-foreground">No hay semestres cargados para el período activo.</p>
                    ) : (
                      designationOptions.semesters.map((semester) => {
                        const selectedSemesters = newExclusion.selectedSemesters ?? []
                        const checked = selectedSemesters.includes(semester)

                        return (
                          <label key={semester} className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm text-foreground hover:bg-accent/50">
                            <Checkbox
                              checked={checked}
                              onCheckedChange={(next) => {
                                updateNewExclusion({
                                  selectedSemesters: next
                                    ? [...selectedSemesters, semester]
                                    : selectedSemesters.filter(selected => selected !== semester),
                                })
                              }}
                            />
                            <span>{semester}</span>
                          </label>
                        )
                      })
                    )}
                  </div>
                </div>
              )}

              {newExclusion.scope === 'subject' && (
                <div className="min-w-[260px] max-w-xl flex-1 flex flex-col gap-1.5">
                  <Label>Materias y grupos <span aria-hidden="true" className={TONE_TEXT.destructive}>*</span></Label>
                  <div className="max-h-44 space-y-2 overflow-y-auto rounded-lg border bg-muted/40 p-2">
                    {designationOptionsLoading ? (
                      <Skeleton className="h-6 w-full" />
                    ) : designationOptions.subjects.length === 0 ? (
                      <p className="px-1 py-1 text-xs text-muted-foreground">No hay materias cargadas para el período activo.</p>
                    ) : (
                      getUniqueSubjects(designationOptions.subjects).map((subject) => {
                        const selectedSubjects = newExclusion.selectedSubjects ?? []
                        const subjectChecked = selectedSubjects.includes(subject)
                        const groups = getGroupsForSubject(designationOptions.subjects, subject)

                        return (
                          <div key={subject} className="rounded-md px-2 py-1.5">
                            <label className="flex cursor-pointer items-center gap-2 text-sm font-medium text-foreground">
                              <Checkbox
                                checked={subjectChecked}
                                onCheckedChange={(next) => {
                                  const currentSelections = newExclusion.subjectSelections ?? []
                                  updateNewExclusion({
                                    selectedSubjects: next
                                      ? [...selectedSubjects, subject]
                                      : selectedSubjects.filter(selected => selected !== subject),
                                    subjectSelections: next
                                      ? currentSelections
                                      : currentSelections.filter(selection => selection.subject !== subject),
                                  })
                                }}
                              />
                              <span>{subject}</span>
                            </label>

                            {subjectChecked && (
                              <div className="ml-6 mt-1.5 grid grid-cols-2 gap-1">
                                {groups.map((option) => {
                                  const optionKey = getSubjectOptionKey(option)
                                  const checked = (newExclusion.subjectSelections ?? []).some(selection => getSubjectOptionKey(selection) === optionKey)

                                  return (
                                    <label key={optionKey} className="flex cursor-pointer items-center gap-1.5 rounded px-1.5 py-0.5 text-xs text-muted-foreground hover:bg-accent/50">
                                      <Checkbox
                                        checked={checked}
                                        onCheckedChange={(next) => {
                                          const current = newExclusion.subjectSelections ?? []
                                          updateNewExclusion({
                                            subjectSelections: next
                                              ? [...current, option]
                                              : current.filter(selection => getSubjectOptionKey(selection) !== optionKey),
                                          })
                                        }}
                                      />
                                      <span>{option.group_code} · Sem. {option.semester}</span>
                                    </label>
                                  )
                                })}
                              </div>
                            )}
                          </div>
                        )
                      })
                    )}
                  </div>
                </div>
              )}

              <div className="min-w-[180px] flex-1 flex flex-col gap-1.5">
                <Label htmlFor="exclusion-reason">Motivo <span className="font-normal text-muted-foreground">(opcional)</span></Label>
                <Input
                  id="exclusion-reason"
                  type="text"
                  value={newExclusion.reason ?? ''}
                  onChange={e => updateNewExclusion({ reason: e.target.value || undefined })}
                  placeholder="ej: Feriado institucional"
                />
              </div>
            </div>
          </form>

          {/* Confirmed exclusion list */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-3">
              <p className="text-sm font-semibold text-foreground">Exclusiones configuradas</p>
              <span className="text-xs tabular-nums text-muted-foreground">{excludedDays.length} confirmada(s)</span>
            </div>

            {excludedDays.length === 0 ? (
              <p className="rounded-lg border py-4 text-center text-xs text-muted-foreground">
                No hay exclusiones configuradas
              </p>
            ) : (
              <div className="divide-y overflow-hidden rounded-lg border">
                {excludedDays.map((row, index) => (
                  <div key={index} className="grid grid-cols-1 gap-3 px-3 py-3 text-sm md:grid-cols-[110px_120px_1fr_1fr_36px]">
                    <div>
                      <p className="text-xs font-medium text-muted-foreground">Fecha</p>
                      <p className="font-medium tabular-nums text-foreground">{formatDate(row.date)}</p>
                    </div>
                    <div>
                      <p className="mb-0.5 text-xs font-medium text-muted-foreground">Alcance</p>
                      <StatusBadge tone={row.scope === 'global' ? 'primary' : row.scope === 'semester' ? 'info' : 'warning'}>
                        {row.scope === 'global' ? 'Global' : row.scope === 'semester' ? 'Semestre' : 'Materia'}
                      </StatusBadge>
                    </div>
                    <div>
                      <p className="mb-0.5 text-xs font-medium text-muted-foreground">Detalle</p>
                      {row.scope === 'global' && <p className="text-muted-foreground">Todos los docentes</p>}
                      {row.scope === 'semester' && (
                        <div className="flex flex-wrap gap-1">
                          {(row.selectedSemesters ?? (row.semester_id ? [row.semester_id] : [])).map((semester) => (
                            <Badge key={semester} variant="info">{semester}</Badge>
                          ))}
                        </div>
                      )}
                      {row.scope === 'subject' && (
                        <div className="flex flex-wrap gap-1">
                          {(row.subjectSelections ?? []).map((selection) => (
                            <Badge key={getSubjectOptionKey(selection)} variant="warning">
                              {selection.subject} ({selection.group_code}, Sem. {selection.semester || 'legacy'})
                            </Badge>
                          ))}
                        </div>
                      )}
                    </div>
                    <div>
                      <p className="text-xs font-medium text-muted-foreground">Motivo</p>
                      <p className="text-foreground">{row.reason || 'Sin motivo'}</p>
                    </div>
                    <div className="flex items-start md:justify-end">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        onClick={() => removeExclusionRow(index)}
                        title="Quitar exclusión"
                        aria-label="Quitar exclusión"
                      >
                        <Trash2 />
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <Alert variant="info">
            <Info />
            <AlertDescription>
              <strong>Global</strong>: excluye el día para todos los docentes. <strong>Por semestre</strong>: solo el semestre indicado. <strong>Por materia</strong>: solo la materia y grupo exactos. Las celdas excluidas aparecen en rojo en el Excel.
            </AlertDescription>
          </Alert>
        </div>
      )}
    </section>
  )
}
