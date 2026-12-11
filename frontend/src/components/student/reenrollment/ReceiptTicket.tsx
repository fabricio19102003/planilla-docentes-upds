import type { ReactNode } from 'react'

import { useStudentT } from '@/i18n/student/useStudentLanguage'
import type { StudentReceipt } from '@/lib/studentReceipt'

/** A dashed line between the parts of the ticket, as on a printed receipt. */
const Separator = () => <div aria-hidden="true" className="rm-ticket-sep" />

/**
 * The comprobante informativo drawn as a receipt: narrow ticket with the UPDS/SIPAD header and period, the student, the subjects
 * chosen, the plan lines (cuota × cuotas = total), the total and the footer. The download button sits under the paper.
 */
export function ReceiptTicket({ receipt, action }: { receipt: StudentReceipt; action: ReactNode }) {
  const t = useStudentT()
  return (
    <div className="rm-ticket-wrap">
      <article className="rm-ticket" aria-label={t('sum.eyebrow')}>
        <header className="rm-ticket-head">
          <b>{receipt.title}</b>
          <span>{receipt.subtitle}</span>
          {receipt.term && <span>{receipt.term}</span>}
        </header>
        <Separator />
        <dl className="rm-ticket-student">
          {receipt.student.map((row) => (
            <div key={row.label}>
              <dt>{row.label}</dt>
              <dd>{row.value}</dd>
            </div>
          ))}
        </dl>
        <Separator />
        <section aria-label={receipt.subjectsTitle}>
          <h3 className="rm-ticket-title">{receipt.subjectsTitle}</h3>
          <ul className="rm-ticket-lines">
            {receipt.subjects.map((subject) => (
              <li key={`${subject.kind}-${subject.code ?? subject.name}`}>
                <span className="rm-ticket-main">{subject.code && <code>{subject.code}</code>}{subject.name}</span>
                <span className="rm-ticket-kind">{subject.kindLabel}</span>
              </li>
            ))}
          </ul>
        </section>
        <Separator />
        <section aria-label={receipt.planTitle}>
          <h3 className="rm-ticket-title">{receipt.planTitle}</h3>
          {receipt.review && (
            <div className="rm-ticket-review" role="note">
              <b>{receipt.review.title}</b>
              <span>{receipt.review.detail}</span>
            </div>
          )}
          {receipt.noPlan && <p className="rm-ticket-empty">{receipt.noPlan}</p>}
          <ul className="rm-ticket-lines">
            {receipt.plans.map((line) => (
              <li key={line.label}>
                <span className="rm-ticket-main">{line.label}<small>{line.detail}</small></span>
                <b>{line.amount}</b>
              </li>
            ))}
          </ul>
          {receipt.limitNote && <p className="rm-ticket-limit">{receipt.limitNote}</p>}
        </section>
        <Separator />
        <p className="rm-ticket-total">
          <span>{receipt.totalLabel}</span>
          <b>{receipt.total}</b>
        </p>
        <Separator />
        <footer className="rm-ticket-foot">
          {receipt.footer.map((line) => <p key={line}>{line}</p>)}
        </footer>
      </article>
      {action}
    </div>
  )
}
