import { Check, Copy } from 'lucide-react'
import { useState } from 'react'

import { useSaadsSteps } from '@/api/hooks/useSaads'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { planLetterLabel, type SaadsPlanItem, type SaadsStepSide } from '@/lib/saadsAudit'
import { apiErrorMessage } from '@/lib/userCredentials'

const KIND: Record<SaadsPlanItem['kind'], { label: string; variant: 'secondary' | 'error' | 'warning' }> = {
  regular: { label: 'Regular', variant: 'secondary' },
  recursado: { label: 'Recursado', variant: 'error' },
  pendiente: { label: 'Pendiente', variant: 'warning' },
}

// On phones the name takes its own line under the code and the letter.
const ROW = 'grid grid-cols-[1fr_auto_auto] items-center gap-x-3 gap-y-1 sm:grid-cols-[6rem_1fr_auto_auto]'
const NAME = 'col-span-3 row-start-2 min-w-0 sm:col-span-1 sm:col-start-2 sm:row-start-1'
const CODE = 'font-mono text-sm font-medium text-foreground'

function CopyButton({ item }: { item: { saads_code: string; letter: string | null } }) {
  const [copied, setCopied] = useState(false)
  const text = item.letter ? `${item.saads_code} ${item.letter}` : item.saads_code
  return (
    <Button size="icon-sm" variant="ghost" aria-label={`Copiar ${text}`} title={`Copiar ${text}`}
      onClick={() => {
        void navigator.clipboard?.writeText(text).then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 1500) }).catch(() => undefined)
      }}>
      {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
    </Button>
  )
}

/** What Registro types in SAADS for this ticket, in order: subject code, name and the letter large. */
export function SaadsPlan({ plan }: { plan: SaadsPlanItem[] }) {
  const missing = plan.filter((item) => item.letter === null).length
  return (
    <div className="space-y-2">
      <h3 className="text-sm font-semibold text-foreground">Registro en SAADS</h3>
      {plan.length === 0
        ? <p className="text-sm text-muted-foreground">Esta solicitud no tiene materias para registrar.</p>
        : (
          <ol className="divide-y rounded-lg border" aria-label="Registro en SAADS">
            {plan.map((item) => {
              const kind = KIND[item.kind]
              return (
                <li key={`${item.subject_code}-${item.kind}`} className={`${ROW} px-3 py-2`}>
                  <span className={CODE}>{item.saads_code}</span>
                  <span className={NAME}>
                    <span className="block text-sm text-foreground wrap-anywhere">{item.name}</span>
                    <span className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                      <Badge variant={kind.variant} size="sm">{kind.label}</Badge>{item.group_code ? `Grupo ${item.group_code}` : 'Sin grupo asignado'}
                    </span>
                  </span>
                  {item.letter
                    ? <span className="inline-flex size-11 shrink-0 items-center justify-center rounded-lg bg-primary/10 font-mono text-2xl font-bold text-foreground" aria-label={`Letra ${item.letter}`}>{item.letter}</span>
                    : <Badge variant="warning">{planLetterLabel(null)}</Badge>}
                  <CopyButton item={item} />
                </li>
              )
            })}
          </ol>
        )}
      {missing > 0 && <p role="status" className="text-xs text-warning-foreground">{missing} materia(s) sin letra: cárgalas en Configuración del período, «Letras SAADS».</p>}
    </div>
  )
}

function Side({ title, side }: { title: string; side: SaadsStepSide }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className="text-xs text-muted-foreground">{title} {side.group_code ?? 'sin grupo'}</span>
      <span className="rounded-md bg-primary/10 px-2 py-0.5 font-mono text-lg font-bold text-foreground">{planLetterLabel(side.letter)}</span>
    </span>
  )
}

/** What to type in SAADS to apply a pending change: each subject that moves or leaves, before and after. */
export function SaadsSteps({ changeId }: { changeId: number }) {
  const steps = useSaadsSteps(changeId)
  if (steps.isError) return <p role="alert" className="text-sm text-destructive-foreground">{apiErrorMessage(steps.error, 'No se pudo cargar lo que hay que escribir en el SAADS.')}</p>
  if (!steps.data) return <p role="status" className="text-sm text-muted-foreground">Cargando…</p>
  if (steps.data.length === 0) return <p className="text-sm text-muted-foreground">Este cambio no tiene materias para registrar en el SAADS.</p>
  return (
    <ol className="divide-y rounded-lg border" aria-label="Qué escribir en el SAADS">
      {steps.data.map((step) => (
        <li key={step.subject_code} className="space-y-1 px-3 py-2">
          <div className={ROW}>
            <span className={CODE}>{step.saads_code}</span>
            <span className={`${NAME} text-sm text-foreground wrap-anywhere`}>{step.name}</span>
            <span className="col-start-3 row-start-1 sm:col-start-4">
              <CopyButton item={{ saads_code: step.saads_code, letter: (step.after ?? step.before).letter }} />
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <Side title="Antes" side={step.before} />
            <span aria-hidden="true" className="text-muted-foreground">→</span>
            {step.after ? <Side title="Después" side={step.after} /> : <Badge variant="error">Retirar la materia</Badge>}
          </div>
        </li>
      ))}
    </ol>
  )
}
