import { useStudentT } from '@/i18n/student/useStudentLanguage'

// The example of the design: born on 5 March 2001.
const PARTS = [['05', 'login.day'], ['03', 'login.month'], ['2001', 'login.year']] as const

/** «¿Primera vez?»: the birth date is the password, shown with an example date. */
export function FirstTimePanel() {
  const t = useStudentT()
  return (
    <div role="note" className="login-first">
      <p><strong>{t('login.firstTime')}</strong> {t('login.firstTimeRule')}</p>
      <div className="login-date">
        {PARTS.map(([number, name]) => (
          <div key={name} className="login-date-part">
            <span className="login-date-number">{number}</span>
            <span className="login-date-name">{t(name)}</span>
          </div>
        ))}
        <p className="login-date-type">{t('login.typeIt')} <strong>{PARTS.map(([number]) => number).join('')}</strong></p>
      </div>
    </div>
  )
}
