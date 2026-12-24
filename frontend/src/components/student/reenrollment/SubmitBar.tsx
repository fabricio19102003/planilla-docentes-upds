import { Clock, Send } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { useStudentT } from '@/i18n/student/useStudentLanguage'

interface SubmitBarProps {
  /** "Elección nueva" / "Cambiando tu elección". */
  state: string
  /** "M-01 · Mañana · 1 recursado". */
  summary: string
  /** Formatted first payment, e.g. "2.140 Bs". */
  total: string
  /** Why the form cannot be sent yet, in the student's words; null when it can. */
  problem: string | null
  loading: boolean
  label: string
}

/** Sticky glass bar: what is being sent, the estimated cost and the submit button. Above the mobile tab bar, safe-area aware, one line on mobile. */
export function SubmitBar({ state, summary, total, problem, loading, label }: SubmitBarProps) {
  const t = useStudentT()
  return (
    <div className="rm-sbar sp-glass-sheet" data-blocked={problem !== null ? '' : undefined} role="region" aria-label={t('confirm.choose')}>
      <div className="rm-sbar-state">
        <b><Clock aria-hidden="true" />{state}</b>
        <span>{problem ?? summary}</span>
      </div>
      <div className="rm-sbar-total">
        <small>{t('sbar.total')}</small>
        <b>{total}</b>
      </div>
      <Button type="submit" size="lg" className="rm-sbar-button active:scale-95 motion-reduce:active:scale-100" loading={loading} disabled={problem !== null}>
        <Send aria-hidden="true" />{label}
      </Button>
    </div>
  )
}
