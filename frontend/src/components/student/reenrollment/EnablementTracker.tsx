import { Check, ChevronDown, Lock, TriangleAlert } from 'lucide-react'
import { useState, type CSSProperties, type ReactNode } from 'react'

import { MigrationSubmissionCard } from '@/components/student/migration/MigrationSubmissionCard'
import { Sheet } from '@/components/student'
import { useStudentT } from '@/i18n/student/useStudentLanguage'
import { formatBs, type PaymentSummary } from '@/lib/reenrollmentState'
import '@/styles/student/gates.css'
import { PaymentStatusCard, type PaymentQuote } from './PaymentStatusCard'
import type { Enablement, EnablementKey, EnablementStep } from './reenrollment-view'

interface EnablementTrackerProps {
  enablement: Enablement
  payment?: PaymentSummary
  /** The plans and the amount missing for the subjects the student has checked. */
  quote?: PaymentQuote
}

/** The step's own action: the upload card for the document, the payment card for the payment. Locked steps hold none. */
function stepAction(step: EnablementStep, payment: PaymentSummary | undefined, quote: PaymentQuote | undefined): ReactNode {
  if (step.state === 'locked') return null
  const actions: Record<EnablementKey, ReactNode> = {
    migration: <MigrationSubmissionCard embedded />,
    payment: payment ? <PaymentStatusCard payment={payment} quote={quote} /> : null,
    request: null,
  }
  return actions[step.key]
}

function TrackerStep({ step, index, current, payment, quote }: { step: EnablementStep; index: number; current: boolean; payment?: PaymentSummary; quote?: PaymentQuote }) {
  const t = useStudentT()
  // A done step collapses to one line; its card (document, payment report) opens on demand.
  const [open, setOpen] = useState(false)
  const action = stepAction(step, payment, quote)
  const collapsible = step.state === 'done' && action !== null
  const showAction = action !== null && (!collapsible || open)
  const panelId = `gt-step-${step.key}`
  // Collapsed, the payment step still says the money in one line: what was paid and what is left (from the report).
  const totals = payment?.paid && payment.paid.plantillas.length > 0 ? payment.paid.totals : null
  const text = step.key === 'payment' && collapsible && !open && totals
    ? t('money.collapsed', { paid: formatBs(totals.monto_pagado), due: formatBs(totals.monto_pendiente) }) : step.text
  return (
    <li className="gt-step" data-state={step.state} data-tone={step.tone} data-current={current} data-collapsed={collapsible && !open ? '' : undefined}
      aria-current={current ? 'step' : undefined} style={{ '--gt-i': index } as CSSProperties}>
      <span aria-hidden="true" className="gt-step-node">
        {step.tone === 'bad' ? <TriangleAlert /> : step.state === 'done' ? <Check /> : step.state === 'locked' ? <Lock /> : index + 1}
      </span>
      <div className="gt-step-body">
        <div className="gt-step-head">
          <h2 className="gt-step-label">{step.label}</h2>
          <span className="gt-step-badge" data-state={step.state} data-tone={step.tone}>{step.status}</span>
          {collapsible && (
            <button type="button" className="gt-step-toggle" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen((value) => !value)}>
              {t(open ? 'tracker.hideDetail' : 'tracker.showDetail')}<ChevronDown aria-hidden="true" />
            </button>
          )}
        </div>
        <p className="gt-step-text">{text}</p>
        {step.key !== 'payment' && step.details.length > 0 && <ul className="gt-step-details">{step.details.map((line) => <li key={line}>{line}</li>)}</ul>}
        {action !== null && <div id={panelId} className="gt-step-action" hidden={!showAction}>{showAction && action}</div>}
      </div>
    </li>
  )
}

/** The steps to rematricularse in order: each one says its state, why it is locked and what to do next; the current one holds its action. */
export function EnablementTracker({ enablement, payment, quote }: EnablementTrackerProps) {
  const t = useStudentT()
  const currentKey = enablement.steps.find((step) => step.state === 'current')?.key
  return (
    <ol className="gt-track" aria-label={t('tracker.label')}>
      {enablement.steps.map((step, index) => (
        <TrackerStep key={step.key} step={step} index={index} current={step.key === currentKey} payment={payment} quote={quote} />
      ))}
    </ol>
  )
}

/** Stands where the group selection would be while a previous step is missing, and says why. */
export function RequestLockedNotice({ step }: { step: EnablementStep }) {
  const t = useStudentT()
  return (
    <Sheet depth={1} padding="md" className="gt-locked">
      <span aria-hidden="true" className="gt-locked-icon"><Lock /></span>
      <div>
        <h2 className="gt-locked-title">{t('tracker.lockedTitle')}</h2>
        <p className="gt-locked-text">{step.text}</p>
      </div>
    </Sheet>
  )
}
