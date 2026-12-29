import type { CSSProperties, ReactNode } from 'react'

import { Camera, CircleAlert, CircleCheck, ExternalLink, Hourglass } from 'lucide-react'

import { Eyebrow, Meter, Sheet } from '@/components/student'
import { useDocumentUploadFlow } from '@/components/student/migration/useDocumentUploadFlow'
import { Button } from '@/components/ui/button'
import { useStudentT } from '@/i18n/student/useStudentLanguage'
import type { PaymentSummary } from '@/lib/reenrollmentState'
import { PAYMENTS_URL } from '@/lib/studentPortalState'
import { waitingPayment, type PaymentLine, type WaitingPaymentInput } from '@/lib/studentSteps'
import '@/styles/student/gates.css'
import { paidBlock } from './reenrollment-view'

const TONE_ICON = { due: CircleAlert, hold: Hourglass, paid: CircleCheck } as const

interface PaymentStatusCardProps {
  view: WaitingPaymentInput & { window: { term_code: string; is_open: boolean } | null; payment?: PaymentSummary }
  /** «Guardamos tu elección», right after confirming. */
  notice?: string | null
  editing: boolean
  onToggleEdit: () => void
  /** The cancel control. */
  children?: ReactNode
}

/** Opens the same guided upload as the document step, which shows it. */
function UploadAgain() {
  const t = useStudentT()
  const { query, start } = useDocumentUploadFlow()
  return (
    <div className="gt-pay-cta">
      <Button type="button" className="gt-start-button" disabled={!query.data} onClick={start}>
        <Camera aria-hidden="true" />{t('cta.upload')}
      </Button>
    </div>
  )
}

/** «Cuota 1» per plantilla the imported report already shows as paid or pending. */
function AlreadyPaid({ payment }: { payment?: PaymentSummary }) {
  const t = useStudentT()
  const paid = paidBlock(payment, t)
  if (!paid) return null
  return (
    <section className="gt-money-block" aria-labelledby="gt-money-paid">
      <h3 id="gt-money-paid" className="gt-money-title">{paid.title}</h3>
      <p className="gt-money-amount">{paid.amount}</p>
      <p className="gt-money-source">{paid.source}</p>
      <ul className="gt-pay-list" aria-label={paid.planLabel}>
        {paid.plantillas.map((plan, index) => (
          <li key={plan.name} className="gt-pay-item" data-state={plan.done ? 'paid' : 'pending'} style={{ '--gt-i': index } as CSSProperties}>
            <div className="gt-pay-item-head"><b>{plan.name}</b><span className="gt-pay-item-state">{plan.stateLabel}</span></div>
            <Meter value={plan.pagadas} max={Math.max(plan.cuotas, 1)} segments label={t('paycard.installmentsLabel', { name: plan.name })}
              tone={plan.done ? 'ok' : 'warn'} valueText={t('paycard.installmentsText', { paid: plan.pagadas, total: plan.cuotas })} />
            <p className="gt-pay-item-amount">{plan.text}</p>
          </li>
        ))}
      </ul>
    </section>
  )
}

function DueLines({ title, lines, state }: { title: string; lines: PaymentLine[]; state: 'pending' | 'paid' }) {
  const t = useStudentT()
  if (lines.length === 0) return null
  return (
    <section className="gt-due-group" data-state={state}>
      <h3 className="gt-money-title">{title}</h3>
      <ul className="gt-due-lines" aria-label={title}>
        {lines.map((line) => (
          <li key={line.label}>
            <span>{line.label}{line.fromReport && <small className="gt-due-source">{t('due.fromReport')}</small>}</span>
            <b>{line.amount}</b>
          </li>
        ))}
      </ul>
    </section>
  )
}

/**
 * «Por pagar»: what the saved choice still owes and what is already paid, line by line, the last day to pay (or why not to pay yet), the one
 * place to pay, and changing or cancelling the choice while the server allows it.
 */
export function PaymentStatusCard({ view, notice = null, editing, onToggleEdit, children }: PaymentStatusCardProps) {
  const t = useStudentT()
  const due = waitingPayment(view, t)
  if (!due) return null
  const Icon = TONE_ICON[due.tone]
  const hold = due.tone === 'hold'
  return (
    <section className="gt-pay gt-due" data-tone={due.tone} aria-labelledby="gt-due-title">
      <Sheet depth={3} padding="md" className="gt-pay-sheet">
        <header className="gt-pay-state">
          <Eyebrow>{t('due.eyebrow', { term: view.window?.term_code ?? '' })}</Eyebrow>
          {notice && <p className="gt-due-saved" role="status"><CircleCheck aria-hidden="true" />{notice}</p>}
          <h2 id="gt-due-title" className="gt-pay-badge">
            <span aria-hidden="true" className="gt-pay-badge-icon"><Icon /></span>
            {due.title}
          </h2>
        </header>
        {due.amount && (
          <div className="gt-due-figure">
            <p className="gt-due-amount"><span className="gt-sr">{due.amountLabel}: </span>{due.amount}</p>
            <p className="gt-due-date">{due.lastDay ? t('due.until', { date: due.lastDay }) : t('due.noDate')}</p>
          </div>
        )}
        {/* A change of what the student may do (on hold, paid) arrives by itself: announce it. */}
        <div className="gt-due-notes" aria-live="polite">
          {due.notes.map((note) => <p key={note} className="gt-due-note">{note}</p>)}
        </div>
        {due.upload && <UploadAgain />}
        {view.to_pay ? (
          <>
            <DueLines title={t('due.pendingLines')} lines={due.lines} state="pending" />
            <DueLines title={due.paidTitle} lines={due.paidLines} state="paid" />
          </>
        ) : due.lines.length > 0 && (
          <ul className="gt-due-lines" aria-label={t('due.lines')}>
            {due.lines.map((line) => <li key={line.label}><span>{line.label}</span><b>{line.amount}</b></li>)}
          </ul>
        )}
        {due.reasons.length > 0 && (
          <ul className="gt-pay-reasons" aria-label={t('paycard.reasons')}>
            {due.reasons.map((reason) => <li key={reason}>{reason}</li>)}
          </ul>
        )}
        {due.showLink && (
          <div className="gt-pay-cta">
            <a className="gt-pay-link" href={PAYMENTS_URL} target="_blank" rel="noopener noreferrer">
              {t('paycard.goPay')}<ExternalLink aria-hidden="true" />
              <span className="gt-sr">{t('paycard.newTab')}</span>
            </a>
            <p className="gt-pay-note">{t('paycard.note')}</p>
          </div>
        )}
        {!hold && !view.to_pay && <AlreadyPaid payment={view.payment} />}
        {(due.canEdit || due.canCancel) && (
          <div className="gt-due-actions">
            {due.canEdit && (
              <button type="button" className="gt-due-change" aria-expanded={editing} onClick={onToggleEdit}>
                {t(editing ? 'due.keep' : 'due.change')}
              </button>
            )}
            {children}
          </div>
        )}
      </Sheet>
    </section>
  )
}
