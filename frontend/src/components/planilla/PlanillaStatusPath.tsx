import { AlertTriangle, Check, X } from 'lucide-react'

import { TONE_CHIP, TONE_SOLID, TONE_TEXT } from '@/components/shared/tones'
import { planillaStages } from '@/lib/planillaStages'
import { cn } from '@/lib/utils'

interface PlanillaStatusPathProps {
  planillaStatus: string
  published: boolean
  className?: string
}

/** The single status of a planilla: Generada → Aprobada → Publicada, the last reached step marked as current. */
export function PlanillaStatusPath({ planillaStatus, published, className }: PlanillaStatusPathProps) {
  const stages = planillaStages({ planillaStatus, published })
  const note = stages.find((stage) => stage.note)?.note
  return (
    <div className={className}>
      <ol aria-label="Estado de la planilla" className="flex flex-wrap items-center gap-2 text-sm">
        {stages.map((stage, index) => (
          <li
            key={stage.id}
            aria-current={stage.current ? 'step' : undefined}
            className={cn('flex items-center gap-2', stage.state === 'pending' ? 'text-muted-foreground' : 'text-foreground')}
          >
            <span
              aria-hidden="true"
              className={cn(
                'flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold',
                stage.state === 'done' ? TONE_SOLID.success : stage.state === 'rejected' ? TONE_SOLID.destructive : TONE_CHIP.neutral,
              )}
            >
              {stage.state === 'done' ? <Check className="size-3.5" /> : stage.state === 'rejected' ? <X className="size-3.5" /> : index + 1}
            </span>
            <span className={cn(stage.current && 'font-semibold')}>
              {stage.label}
              <span className="sr-only">{stage.state === 'done' ? ' (completada)' : stage.state === 'rejected' ? ' (rechazada)' : ' (pendiente)'}</span>
            </span>
            {index < stages.length - 1 && <span aria-hidden="true" className="h-px w-6 bg-border" />}
          </li>
        ))}
      </ol>
      {note && (
        <p className={cn('mt-2 flex items-center gap-1.5 text-xs font-medium', TONE_TEXT.warning)}>
          <AlertTriangle className="size-3.5" aria-hidden="true" />
          {note}
        </p>
      )}
    </div>
  )
}
