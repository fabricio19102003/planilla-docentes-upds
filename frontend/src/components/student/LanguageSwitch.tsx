import { useRef, type KeyboardEvent } from 'react'

import { useStudentLanguage } from '@/i18n/student/useStudentLanguage'
import type { StudentLang } from '@/i18n/student/core'
import { cn } from '@/lib/utils'
import '@/styles/student/language.css'
import { BrazilFlag, SpainFlag } from './flags'

const OPTIONS: { value: StudentLang; label: 'lang.es' | 'lang.pt'; flag: 'lang.flag.es' | 'lang.flag.pt' }[] = [
  { value: 'es', label: 'lang.es', flag: 'lang.flag.es' },
  { value: 'pt-BR', label: 'lang.pt', flag: 'lang.flag.pt' },
]

/** Two-state language switch: Spain flag for Español, Brazil flag for Português. Switching re-renders without reloading. */
export function LanguageSwitch({ className }: { className?: string }) {
  const { lang, setLang, t } = useStudentLanguage()
  const buttons = useRef<Array<HTMLButtonElement | null>>([])

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return
    event.preventDefault()
    const next = OPTIONS.findIndex((option) => option.value !== lang)
    buttons.current[next]?.focus()
    setLang(OPTIONS[next].value)
  }

  return (
    <div role="radiogroup" aria-label={t('lang.label')} className={cn('sp-lang', className)} onKeyDown={onKeyDown}>
      {OPTIONS.map(({ value, label, flag }, index) => {
        const selected = value === lang
        return (
          <button
            key={value}
            ref={(node) => {
              buttons.current[index] = node
            }}
            type="button"
            role="radio"
            aria-checked={selected}
            aria-label={t(label)}
            lang={value}
            tabIndex={selected ? 0 : -1}
            className="sp-lang-opt"
            onClick={() => setLang(value)}
          >
            {value === 'es' ? <SpainFlag title={t(flag)} className="sp-lang-flag" /> : <BrazilFlag title={t(flag)} className="sp-lang-flag" />}
            <span aria-hidden="true" className="sp-lang-text">{t(label)}</span>
          </button>
        )
      })}
    </div>
  )
}
