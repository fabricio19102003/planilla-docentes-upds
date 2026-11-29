import { useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight, CheckCircle2, TriangleAlert, Undo2 } from 'lucide-react'

import type { DesignationChangeHistoryItem, DesignationChangeResult } from '@/api/types'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { PLANILLA_LABEL, formatDmy, outgoingUntil, plural, regenerateSentence, undoHelp } from '@/lib/teacherChangeState'

import { UndoChangeDialog } from './UndoChangeDialog'

/** Success state of an applied change: what happened, what is pending, where to go and how to undo it. */
export function AppliedResult({
  result,
  outgoingName,
  incomingName,
  effectiveFrom,
  onNewChange,
}: {
  result: DesignationChangeResult
  outgoingName: string
  incomingName: string
  effectiveFrom: string
  onNewChange: () => void
}) {
  const [undoOpen, setUndoOpen] = useState(false)
  const [reverted, setReverted] = useState<DesignationChangeHistoryItem | null>(null)
  const ended = result.ended_designation_ids.length
  const created = result.created_designation_ids.length
  const blocks = result.reassigned_assignment_ids.length
  const regenerate = result.regenerate.map((item) => `Planilla de ${PLANILLA_LABEL[item.planilla]} ${item.month}/${item.year}`).join(' y ')

  return (
    <div className="flex flex-col gap-4">
      <Alert variant={reverted ? 'default' : 'success'} role="status">
        {reverted ? <Undo2 aria-hidden="true" /> : <CheckCircle2 aria-hidden="true" />}
        <AlertTitle>{reverted ? 'Cambio revertido' : 'Cambio aplicado'} · #{result.change_id}</AlertTitle>
        <AlertDescription>
          {reverted
            ? [`Se restauró a ${outgoingName} en sus designaciones y bloques.`, regenerateSentence(reverted.regenerate)].filter(Boolean).join(' ')
            : `${outgoingName} → ${incomingName} desde el ${formatDmy(effectiveFrom)}`}
        </AlertDescription>
      </Alert>
      {!reverted && (
        <ul className="flex flex-col gap-1 text-sm">
          <li className="flex items-start gap-2"><CheckCircle2 aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-success" />Terminaron {plural(ended, 'designación', 'designaciones')} de {outgoingName} el {formatDmy(outgoingUntil(effectiveFrom))}.</li>
          <li className="flex items-start gap-2"><CheckCircle2 aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-success" />Se {created === 1 ? 'creó' : 'crearon'} {plural(created, 'designación', 'designaciones')} para {incomingName} desde el {formatDmy(effectiveFrom)}.</li>
          <li className="flex items-start gap-2"><CheckCircle2 aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-success" />{plural(blocks, 'bloque', 'bloques')} del horario publicado {blocks === 1 ? 'pasó' : 'pasaron'} a nombre de {incomingName}.</li>
          {regenerate && (
            <li className="flex items-start gap-2"><TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning" /><span><b>Pendiente:</b> regenerá {regenerate}.</span></li>
          )}
        </ul>
      )}
      <div className="flex flex-wrap gap-2">
        <Button render={<Link to="/planilla" />}>Ir a Planilla<ArrowRight aria-hidden="true" /></Button>
        <Button variant="outline" render={<Link to="/schedule-planner" />}>Ir al planificador<ArrowRight aria-hidden="true" /></Button>
        <Button variant="ghost" onClick={onNewChange}>Registrar otro cambio</Button>
      </div>
      {!reverted && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-muted/40 p-3 text-sm">
          <p className="max-w-prose"><b className="text-foreground">¿Te equivocaste?</b> {undoHelp(incomingName, effectiveFrom)}</p>
          <Button variant="outline" onClick={() => setUndoOpen(true)}><Undo2 aria-hidden="true" />Deshacer</Button>
        </div>
      )}
      <UndoChangeDialog
        changeId={result.change_id}
        summary={`${outgoingName} → ${incomingName} desde el ${formatDmy(effectiveFrom)}`}
        open={undoOpen}
        onOpenChange={setUndoOpen}
        onUndone={setReverted}
      />
    </div>
  )
}
