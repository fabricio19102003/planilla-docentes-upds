import { Lock } from 'lucide-react'

import { useStudentT } from '@/i18n/student/useStudentLanguage'

/**
 * While Registro reviews the request (pendiente, observada) the group and the subjects cannot change. Says it loud: why, and
 * the only way out (cancel the request and send a new one; the cancel button is right above the form).
 */
export function ReviewLockNotice() {
  const t = useStudentT()
  return (
    <section className="rm-lock" role="status" aria-labelledby="rm-lock-title">
      <span aria-hidden="true" className="rm-lock-icon"><Lock /></span>
      <div className="rm-lock-body">
        <p className="rm-lock-badge">{t('lock.badge')}</p>
        <h2 id="rm-lock-title" className="rm-lock-title">{t('lock.title')}</h2>
        <p>{t('lock.body')}</p>
        <p className="rm-lock-how">{t('lock.how')}</p>
      </div>
    </section>
  )
}
