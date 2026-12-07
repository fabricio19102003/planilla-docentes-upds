import { Check } from 'lucide-react'

import { useStudentT } from '@/i18n/student/useStudentLanguage'
import type { PasswordRule } from './student-access'

/** Rules of the new password; each one ticks (pop + color) the moment it is satisfied. */
export function PasswordChecklist({ rules }: { rules: PasswordRule[] }) {
  const t = useStudentT()
  const done = rules.filter((rule) => rule.passes).length
  return (
    <div className="sa-rules-wrap">
      <ul className="sa-rules" aria-label={t('access.rules.label')}>
        {rules.map((rule) => (
          <li key={rule.label} className="sa-rule" data-ok={rule.passes}>
            <span aria-hidden="true" className="sa-rule-tick"><Check /></span>
            <span className="sa-rule-label">{rule.label}</span>
            <span className="sp-sr-only">{t(rule.passes ? 'access.rule.ok' : 'access.rule.pending')}</span>
          </li>
        ))}
      </ul>
      <p className="sp-sr-only" aria-live="polite">{t('access.rules.progress', { done, total: rules.length })}</p>
    </div>
  )
}
