import { Check, Lock } from 'lucide-react'
import type { CSSProperties, ReactNode } from 'react'

import { MigrationSubmissionCard } from '@/components/student/migration/MigrationSubmissionCard'
import { Sheet } from '@/components/student'
import { useStudentT } from '@/i18n/student/useStudentLanguage'
import type { PaymentSummary } from '@/lib/reenrollmentState'
import '@/styles/student/gates.css'
import { PaymentStatusCard } from './PaymentStatusCard'
import type { Enablement, EnablementKey, EnablementStep } from './reenrollment-view'

interface EnablementTrackerProps {
  enablement: Enablement
  payment?: PaymentSummary
}

/** The step's own action: the upload card for the document, the payment card for the payment. Locked steps hold none. */
function stepAction(step: EnablementStep, payment: PaymentSummary | undefined): ReactNode {
  if (step.state === 'locked') return null
  const actions: Record<EnablementKey, ReactNode> = {
    migration: <MigrationSubmissionCard />,
    payment: payment ? <PaymentStatusCard payment={payment} /> : null,
    request: null,
  }
  return actions[step.key]
}

/** The three steps to rematricularse in order: each one says its state, why it is locked and what to do next; the current one holds its action. */
export function EnablementTracker({ enablement, payment }: EnablementTrackerProps) {
  const t = useStudentT()
  const currentKey = enablement.steps.find((step) => step.state === 'current')?.key
  return (
    <ol className="gt-track" aria-label={t('tracker.label')}>
      {enablement.steps.map((step, index) => {
        const action = stepAction(step, payment)
        return (
          <li key={step.key} className="gt-step" data-state={step.state} data-current={step.key === currentKey}
            aria-current={step.key === currentKey ? 'step' : undefined} style={{ '--gt-i': index } as CSSProperties}>
            <span aria-hidden="true" className="gt-step-node">
              {step.state === 'done' ? <Check /> : step.state === 'locked' ? <Lock /> : index + 1}
            </span>
            <div className="gt-step-body">
              <div className="gt-step-head">
                <h2 className="gt-step-label">{step.label}</h2>
                <span className="gt-step-badge" data-state={step.state}>{step.status}</span>
              </div>
              <p className="gt-step-text">{step.text}</p>
              {step.key !== 'payment' && step.details.length > 0 && <ul className="gt-step-details">{step.details.map((line) => <li key={line}>{line}</li>)}</ul>}
              {action && <div className="gt-step-action">{action}</div>}
            </div>
          </li>
        )
      })}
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
