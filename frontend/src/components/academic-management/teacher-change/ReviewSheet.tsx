import { useRef, useState, type ReactNode } from 'react'
import { ArrowLeft, CheckCircle2, Info, OctagonX, TriangleAlert, Undo2 } from 'lucide-react'

import type { DesignationChangePreview } from '@/api/types'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Sheet, SheetClose, SheetDescription, SheetFooter, SheetHeader, SheetPanel, SheetPopup, SheetTitle } from '@/components/ui/sheet'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import {
  apiErrorText,
  consequenceText,
  formatDmy,
  groupBlockers,
  groupWarnings,
  monthLabel,
  outgoingUntil,
  plural,
  reasonLabel,
  reviewProblems,
  timeRange,
  undoHelp,
  weekdayLabel,
  blockerHints,
} from '@/lib/teacherChangeState'

import { ImpactTable } from './ImpactTable'
import { IncomingLoadMeter } from './IncomingLoadMeter'

const PLANILLA_LABEL = { regular: 'teoría', practice: 'práctica' } as const
const typeLabel = (type: string) => (type === 'practice' ? 'Práctica' : 'Teoría')

export interface ReviewContext {
  preview: DesignationChangePreview
  outgoingName: string
  incomingName: string
  effectiveFrom: string
  reason: string
  note: string
  /** Why the reason or note cannot be sent yet, or null. */
  reasonProblem: string | null
}

function Section({ id, title, count, aside, children }: { id: string; title: string; count?: number; aside?: ReactNode; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3 border-b pb-5 last:border-b-0">
      <div className="flex flex-wrap items-center gap-2">
        <h3 id={id} className="font-semibold text-foreground">{title}</h3>
        {count !== undefined && <Badge variant="secondary" size="lg">{count}</Badge>}
        {aside}
      </div>
      {children}
    </section>
  )
}

function Verdict({ context }: { context: ReviewContext }) {
  const { problems, warnings } = reviewProblems(context.preview, context.reasonProblem)
  if (problems.length) {
    return (
      <Alert variant="error">
        <OctagonX aria-hidden="true" />
        <AlertTitle>No se puede aplicar todavía</AlertTitle>
        <AlertDescription className="text-foreground"><ul className="list-disc pl-4">{problems.map((item) => <li key={item}>{item}</li>)}</ul></AlertDescription>
      </Alert>
    )
  }
  if (warnings) {
    return (
      <Alert variant="warning" role="status">
        <TriangleAlert aria-hidden="true" />
        <AlertTitle>Se puede aplicar, con {plural(warnings, 'aviso', 'avisos')}</AlertTitle>
        <AlertDescription>Los avisos no bloquean el cambio, pero conviene revisarlos antes de confirmar.</AlertDescription>
      </Alert>
    )
  }
  return (
    <Alert variant="success" role="status">
      <CheckCircle2 aria-hidden="true" />
      <AlertTitle>Listo para aplicar</AlertTitle>
      <AlertDescription>Sin bloqueos ni avisos para {context.incomingName}.</AlertDescription>
    </Alert>
  )
}

function CheckGroups({ groups, tone }: { groups: Array<{ key: string; title: string; messages: string[] }>; tone: 'blocker' | 'warning' }) {
  const Icon = tone === 'blocker' ? OctagonX : TriangleAlert
  return (
    <div className="flex flex-col gap-3">
      {groups.map((group) => (
        <section key={group.key} aria-label={group.title} className="flex flex-col gap-1">
          <h4 className="font-medium text-foreground">{group.title}</h4>
          <ul className="flex flex-col gap-1">
            {group.messages.map((message, index) => (
              <li key={`${message}-${index}`} className="flex items-start gap-2 text-foreground">
                <Icon aria-hidden="true" className={`mt-0.5 size-4 shrink-0 ${tone === 'blocker' ? 'text-destructive' : 'text-warning'}`} />
                <span>{message}</span>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}

function Checks({ context }: { context: ReviewContext }) {
  const { preview, incomingName } = context
  const blockers = groupBlockers(preview.blockers, preview.items)
  const warnings = groupWarnings(preview.warnings, preview.items)
  return (
    <div className="flex flex-col gap-3">
      {blockers.length > 0 ? (
        <Alert variant="error">
          <OctagonX aria-hidden="true" />
          <AlertTitle>Bloqueos · impiden aplicar ({preview.blockers.length})</AlertTitle>
          <AlertDescription>
            <CheckGroups groups={blockers} tone="blocker" />
            <ul className="list-disc pl-4 text-xs text-foreground" aria-label="Cómo resolverlo">{blockerHints(preview.blockers).map((hint) => <li key={hint}>{hint}</li>)}</ul>
          </AlertDescription>
        </Alert>
      ) : (
        <p className="flex items-center gap-2 text-sm"><CheckCircle2 aria-hidden="true" className="size-4 text-success" /><b>Sin bloqueos.</b> Ninguna designación choca con el horario de {incomingName}.</p>
      )}
      {warnings.length > 0 ? (
        <Alert variant="warning">
          <TriangleAlert aria-hidden="true" />
          <AlertTitle>Avisos · podés aplicar igual ({preview.warnings.length})</AlertTitle>
          <AlertDescription><CheckGroups groups={warnings} tone="warning" /></AlertDescription>
        </Alert>
      ) : (
        <p className="flex items-center gap-2 text-sm"><CheckCircle2 aria-hidden="true" className="size-4 text-success" /><b>Sin avisos.</b> Disponibilidad y carga semanal están en orden.</p>
      )}
      {preview.incoming_load && (
        <div className="flex flex-col gap-1">
          <h4 className="font-medium text-foreground">Carga semanal de {incomingName}</h4>
          <IncomingLoadMeter load={preview.incoming_load} teacherName={incomingName} />
        </div>
      )}
    </div>
  )
}

function ReviewStep({ context }: { context: ReviewContext }) {
  const { preview, outgoingName, incomingName, effectiveFrom } = context
  const month = monthLabel(effectiveFrom)
  return (
    <div className="flex flex-col gap-5">
      <Verdict context={context} />
      <Section id="review-designations" title="Designaciones que cambian" count={preview.items.length}>
        <p className="text-sm text-muted-foreground">
          {outgoingName} cobra hasta el <b className="text-foreground">{formatDmy(outgoingUntil(effectiveFrom))}</b> · {incomingName} cobra desde el <b className="text-foreground">{formatDmy(effectiveFrom)}</b>.
          Se terminan {preview.items.length} y se crean {preview.items.length}.
        </p>
        <Table className="min-w-[36rem]">
          <caption className="sr-only">Designaciones que cambian</caption>
          <TableHeader>
            <TableRow><TableHead>Materia</TableHead><TableHead>Sem.</TableHead><TableHead>Grupo</TableHead><TableHead>Tipo</TableHead><TableHead>Entrante hasta</TableHead></TableRow>
          </TableHeader>
          <TableBody>
            {preview.items.map((item) => (
              <TableRow key={item.designation_id}>
                <TableCell className="font-medium">{item.subject}</TableCell>
                <TableCell>{item.semester}</TableCell>
                <TableCell>{item.group_code}</TableCell>
                <TableCell>{typeLabel(item.designation_type)}</TableCell>
                <TableCell>{item.incoming_until ? formatDmy(item.incoming_until) : 'Sin fecha final'}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Section>
      <Section id="review-blocks" title="Bloques del horario publicado que se reasignan" count={preview.published_blocks.length}>
        {preview.published_blocks.length === 0 ? (
          <p className="text-sm text-muted-foreground">Ningún bloque publicado se reasigna: estas designaciones no tienen horario publicado.</p>
        ) : (
          <>
            <Table className="min-w-[36rem]">
              <caption className="sr-only">Bloques publicados que se reasignan</caption>
              <TableHeader>
                <TableRow><TableHead>Día</TableHead><TableHead>Horario</TableHead><TableHead>Materia · Grupo</TableHead><TableHead>Aula</TableHead></TableRow>
              </TableHeader>
              <TableBody>
                {preview.published_blocks.map((block) => (
                  <TableRow key={block.published_assignment_id}>
                    <TableCell className="font-medium">{weekdayLabel(block.weekday)}</TableCell>
                    <TableCell className="tabular-nums">{timeRange(block.start_time, block.end_time)}</TableCell>
                    <TableCell className="whitespace-normal">{block.subject} · Sem. {block.semester} · {block.group_code} · {typeLabel(block.activity_type)}</TableCell>
                    <TableCell>{block.classroom_code ?? '--'}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <p className="text-xs text-muted-foreground">
              Las clases anteriores al {formatDmy(effectiveFrom)} conservan a {outgoingName}. Los bloques se actualizan en el mismo paso, sin volver a publicar.
            </p>
          </>
        )}
      </Section>
      <Section id="review-checks" title={`Verificaciones de ${incomingName}`}>
        <Checks context={context} />
      </Section>
      <Section id="review-impact" title={`Impacto en la planilla de ${month}`}>
        <p className="text-sm text-muted-foreground">Pago base de {preview.impact.month}/{preview.impact.year}, antes de descuentos por asistencia.</p>
        <ImpactTable teachers={preview.impact.teachers} caption="Impacto del cambio en la planilla por docente" />
      </Section>
      <Section id="review-regenerate" title="Planillas a regenerar" count={preview.regenerate.length}>
        {preview.regenerate.length === 0 ? (
          <p className="text-sm text-muted-foreground">Ninguna planilla generada queda desactualizada.</p>
        ) : (
          <>
            <ul className="flex flex-col gap-1 text-sm">
              {preview.regenerate.map((item) => (
                <li key={`${item.planilla}-${item.year}-${item.month}`} className="flex flex-wrap items-center gap-2">
                  <Info aria-hidden="true" className="size-4 text-info" />
                  <b>Planilla de {PLANILLA_LABEL[item.planilla]}</b> · {item.month}/{item.year}
                  <Badge variant="info" size="lg">Quedará desactualizada</Badge>
                </li>
              ))}
            </ul>
            <p className="text-xs text-muted-foreground">Después de aplicar, regenerala desde Planilla para que refleje el cambio.</p>
          </>
        )}
      </Section>
    </div>
  )
}

function ConfirmStep({ context, error }: { context: ReviewContext; error: unknown }) {
  const { preview, outgoingName, incomingName, effectiveFrom, reason, note } = context
  const count = preview.items.length
  const warnings = preview.warnings.length
  return (
    <div className="flex flex-col gap-4 text-sm">
      <p className="text-base text-foreground">{consequenceText({ outgoingName, incomingName, effectiveFrom, items: preview.items })}</p>
      <p>Al aplicar, se hace todo junto, en una sola operación:</p>
      <ul className="list-disc pl-5">
        <li>Terminan {plural(count, 'designación', 'designaciones')} de <b>{outgoingName}</b> el <b>{formatDmy(outgoingUntil(effectiveFrom))}</b>.</li>
        <li>Se {count === 1 ? 'crea' : 'crean'} {plural(count, 'designación', 'designaciones')} para <b>{incomingName}</b> desde el <b>{formatDmy(effectiveFrom)}</b>.</li>
        <li>Se reasignan {plural(preview.published_blocks.length, 'bloque', 'bloques')} del horario publicado desde esa fecha.</li>
        <li>
          Planillas a regenerar: {preview.regenerate.length
            ? preview.regenerate.map((item) => `${PLANILLA_LABEL[item.planilla]} ${item.month}/${item.year}`).join(', ')
            : 'ninguna'}.
        </li>
      </ul>
      <p className="text-muted-foreground">
        Motivo: <b className="text-foreground">{reasonLabel(reason)}</b>{note.trim() ? ` — ${note.trim()}` : ''}
        <br />El motivo y la nota quedan en el historial y la auditoría.
      </p>
      {warnings > 0 && (
        <Alert variant="warning" role="status">
          <TriangleAlert aria-hidden="true" />
          <AlertDescription>Aplicás con {plural(warnings, 'aviso', 'avisos')}.</AlertDescription>
        </Alert>
      )}
      <Alert variant="info" role="status">
        <Undo2 aria-hidden="true" />
        <AlertDescription>{undoHelp(incomingName, effectiveFrom)}</AlertDescription>
      </Alert>
      {error != null && (
        <Alert variant="error">
          <OctagonX aria-hidden="true" />
          <AlertDescription className="text-destructive-foreground">{apiErrorText(error, 'No se pudo aplicar el cambio.')}</AlertDescription>
        </Alert>
      )}
    </div>
  )
}

/** The two steps live here so closing the sheet always reopens it on the review. */
function SheetSteps({ context, applying, error, onApply }: { context: ReviewContext; applying: boolean; error: unknown; onApply: () => void }) {
  const [step, setStep] = useState<'review' | 'confirm'>('review')
  const titleRef = useRef<HTMLHeadingElement>(null)
  const { canApply, problems } = reviewProblems(context.preview, context.reasonProblem)
  const go = (next: 'review' | 'confirm') => {
    setStep(next)
    requestAnimationFrame(() => titleRef.current?.focus())
  }
  return (
    <>
      <SheetHeader className="flex-row items-start justify-between gap-3 border-b">
        <div className="flex flex-col gap-1">
          <SheetTitle ref={titleRef} tabIndex={-1}>{step === 'review' ? 'Revisar cambio' : 'Confirmar el cambio'}</SheetTitle>
          <SheetDescription>
            {context.outgoingName} → {context.incomingName} · desde el {formatDmy(context.effectiveFrom)} · {reasonLabel(context.reason)}
          </SheetDescription>
        </div>
        <SheetClose render={<Button type="button" variant="outline" size="sm" />}>Cerrar</SheetClose>
      </SheetHeader>
      <SheetPanel>
        {step === 'review' ? <ReviewStep context={context} /> : <ConfirmStep context={context} error={error} />}
      </SheetPanel>
      <SheetFooter className="items-center sm:justify-between">
        <span className={`text-sm ${step === 'review' && !canApply ? 'text-destructive-foreground' : 'text-muted-foreground'}`} id="review-why">
          {step === 'confirm'
            ? 'Esta acción se aplica de inmediato.'
            : canApply ? 'Podés pasar a la confirmación.' : `No se puede aplicar: ${problems.join(' · ')}. Cerrá el panel y corregilo en la tabla.`}
        </span>
        {step === 'review' ? (
          <Button type="button" disabled={!canApply} aria-describedby="review-why" onClick={() => go('confirm')}>Continuar a confirmación</Button>
        ) : (
          <div className="flex flex-col-reverse gap-2 sm:flex-row">
            <Button type="button" variant="outline" disabled={applying} onClick={() => go('review')}><ArrowLeft aria-hidden="true" />Volver a la revisión</Button>
            <Button type="button" loading={applying} onClick={onApply}>Aplicar cambio</Button>
          </div>
        )}
      </SheetFooter>
    </>
  )
}

/** Side panel with the review of the change and a second step to confirm; full screen on narrow screens. */
export function ReviewSheet({
  open,
  onOpenChange,
  context,
  applying,
  error,
  onApply,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  context: ReviewContext
  applying: boolean
  error: unknown
  onApply: () => void
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetPopup showCloseButton={false} className="max-sm:w-full max-sm:max-w-none sm:max-w-3xl">
        <SheetSteps context={context} applying={applying} error={error} onApply={onApply} />
      </SheetPopup>
    </Sheet>
  )
}
