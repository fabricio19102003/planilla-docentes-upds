import { Check, ChevronDown, Hourglass, Lock, TriangleAlert } from 'lucide-react'
import { useState, type CSSProperties } from 'react'

import { MigrationSubmissionCard } from '@/components/student/migration/MigrationSubmissionCard'
import { useStudentT } from '@/i18n/student/useStudentLanguage'
import '@/styles/student/gates.css'
import type { Enablement, EnablementStep } from './reenrollment-view'

function StepNode({ step, index }: { step: EnablementStep; index: number }) {
  if (step.tone) return <TriangleAlert />
  if (step.state === 'done') return <Check />
  if (step.state === 'waiting') return <Hourglass />
  return step.state === 'locked' ? <Lock /> : <>{index + 1}</>
}

function TrackerStep({ step, index, current }: { step: EnablementStep; index: number; current: boolean }) {
  const t = useStudentT()
  const [open, setOpen] = useState(false)
  // Only the document step acts here: the upload lives in it. The choice and the payment have their own blocks.
  const hasAction = step.key === 'documento'
  // A done document collapses to one line; its card (the documents sent) opens on demand.
  const collapsible = hasAction && step.state === 'done'
  const showAction = hasAction && (!collapsible || open)
  const compact = !current && !showAction
  const panelId = `gt-step-${step.key}`
  return (
    <li id={step.key === 'documento' ? 'documento' : undefined} className="gt-step" data-state={step.state} data-tone={step.tone}
      data-current={current} data-collapsed={compact ? '' : undefined}
      aria-current={current ? 'step' : undefined} style={{ '--gt-i': index } as CSSProperties}>
      <span aria-hidden="true" className="gt-step-node"><StepNode step={step} index={index} /></span>
      <div className="gt-step-body">
        <div className="gt-step-head">
          <h2 className="gt-step-label">{step.label}</h2>
          <span className="gt-step-badge" data-state={step.state} data-tone={step.tone}>{step.status}</span>
        </div>
        <p className="gt-step-text">{step.text}</p>
        {collapsible && (
          <button type="button" className="gt-step-toggle" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen((value) => !value)}>
            {t(open ? 'tracker.hideDetail' : 'tracker.showDetail')}<ChevronDown aria-hidden="true" />
          </button>
        )}
        {hasAction && <div id={panelId} className="gt-step-action" hidden={!showAction}>{showAction && <MigrationSubmissionCard embedded />}</div>}
      </div>
    </li>
  )
}

/** Document → choice → payment → request: each step says its state and why it waits; the current one is highlighted. */
export function EnablementTracker({ enablement }: { enablement: Enablement }) {
  const t = useStudentT()
  return (
    <ol className="gt-track" aria-label={t('tracker.label')}>
      {enablement.steps.map((step, index) => (
        <TrackerStep key={step.key} step={step} index={index} current={step.key === enablement.current} />
      ))}
    </ol>
  )
}
