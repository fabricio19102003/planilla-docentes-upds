import { Ban, CalendarPlus, Info, Save, Send } from 'lucide-react'
import { useRef, useState, type ComponentType } from 'react'

import { AlertDialogPrimitive } from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { useStudentT } from '@/i18n/student/useStudentLanguage'
import '@/styles/student/confirm.css'
import type { ConfirmIcon, StudentConfirmSummary } from './confirm-dialog'

const ICONS: Record<ConfirmIcon, ComponentType> = { send: Send, save: Save, enroll: CalendarPlus, cancel: Ban }

interface StudentConfirmDialogProps {
  /** Open while a summary is set; null closes it. */
  summary: StudentConfirmSummary | null
  /** Disables both buttons and ignores Esc while the action runs. */
  pending?: boolean
  cancelLabel: string
  onConfirm: () => void
  onCancel: () => void
}

interface PanelProps extends Omit<StudentConfirmDialogProps, 'summary'> {
  summary: StudentConfirmSummary
}

function Panel({ summary, pending = false, cancelLabel, onConfirm, onCancel }: PanelProps) {
  const t = useStudentT()
  const cancelRef = useRef<HTMLButtonElement>(null)
  const Icon = ICONS[summary.icon]
  return (
    <AlertDialogPrimitive.Popup className="sc-dialog" data-tone={summary.tone} initialFocus={cancelRef}>
      <header className="sc-head">
        <span aria-hidden="true" className="sc-badge"><Icon /></span>
        <div className="sc-heading">
          <AlertDialogPrimitive.Title className="sc-title">{summary.title}</AlertDialogPrimitive.Title>
          <AlertDialogPrimitive.Description className="sc-desc">{summary.description}</AlertDialogPrimitive.Description>
        </div>
      </header>
      <div className="sc-body">
        <section aria-labelledby="sc-summary-label">
          <h3 id="sc-summary-label" className="sc-label">{t('dlg.summary')}</h3>
          <dl className="sc-rows">
            {summary.rows.map((row) => (
              <div key={row.label}>
                <dt>{row.label}</dt>
                <dd>{row.value}</dd>
              </div>
            ))}
          </dl>
        </section>
        <section className="sc-next" aria-labelledby="sc-next-label">
          <Info aria-hidden="true" />
          <div>
            <h3 id="sc-next-label" className="sc-label">{t('dlg.next')}</h3>
            <p>{summary.consequence}</p>
          </div>
        </section>
      </div>
      <footer className="sc-foot">
        <Button ref={cancelRef} type="button" variant="outline" size="lg" className="sc-btn" onClick={onCancel} disabled={pending}>{cancelLabel}</Button>
        <Button type="button" variant={summary.tone === 'danger' ? 'destructive' : 'default'} size="lg" className="sc-btn" onClick={onConfirm} loading={pending}>
          {summary.confirmLabel}
        </Button>
      </footer>
    </AlertDialogPrimitive.Popup>
  )
}

/**
 * The one confirmation dialog of the student portal: a tone icon, a clear title, what the student is doing and what happens
 * next, and a primary and a secondary action. It is an alert dialog, so the primitive traps focus and closes on Esc; focus
 * starts on the secondary action. It is portaled, so it carries `student-scope` itself. On phones it is a bottom sheet.
 * It does not close itself on confirm: clear the summary when the action settles.
 */
export function StudentConfirmDialog({ summary, pending = false, cancelLabel, onConfirm, onCancel }: StudentConfirmDialogProps) {
  // The last summary stays on screen while the dialog fades out, so the exit does not flash an empty panel.
  const [held, setHeld] = useState<{ signature: string; summary: StudentConfirmSummary } | null>(null)
  if (summary) {
    const signature = JSON.stringify(summary)
    if (held?.signature !== signature) setHeld({ signature, summary })
  }
  const shown = summary ?? held?.summary ?? null
  return (
    <AlertDialogPrimitive.Root open={summary !== null} onOpenChange={(open) => { if (!open && !pending) onCancel() }}>
      <AlertDialogPrimitive.Portal>
        <AlertDialogPrimitive.Backdrop className="sc-backdrop" />
        <AlertDialogPrimitive.Viewport className="sc-viewport student-scope">
          {shown && <Panel summary={shown} pending={pending} cancelLabel={cancelLabel} onConfirm={onConfirm} onCancel={onCancel} />}
        </AlertDialogPrimitive.Viewport>
      </AlertDialogPrimitive.Portal>
    </AlertDialogPrimitive.Root>
  )
}
