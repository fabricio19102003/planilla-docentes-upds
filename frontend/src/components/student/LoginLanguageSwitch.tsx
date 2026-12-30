import { tEs } from '@/i18n/student/core'
import { useStudentLanguage } from '@/i18n/student/useStudentLanguage'
import { BoliviaFlag, BrazilFlag } from './flags'

// Each language names itself, whichever one is on screen: the Spanish dictionary holds both names that way.
const OPTIONS = [
  { value: 'es', name: tEs('lang.es'), Flag: BoliviaFlag, flag: 'lang.flag.bo' },
  { value: 'pt-BR', name: tEs('lang.pt'), Flag: BrazilFlag, flag: 'lang.flag.pt' },
] as const

/** The language switch of the student login: two flags, Bolivia for Español and Brazil for Português. */
export function LoginLanguageSwitch() {
  const { lang, setLang, t } = useStudentLanguage()
  return (
    <div role="group" aria-label={t('lang.label')} className="login-lang">
      {OPTIONS.map(({ value, name, Flag, flag }) => (
        <button key={value} type="button" lang={value} aria-label={name} title={name} aria-pressed={lang === value} onClick={() => setLang(value)}>
          <Flag title={t(flag)} />
        </button>
      ))}
    </div>
  )
}
