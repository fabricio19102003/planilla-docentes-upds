import { BookUser, FileClock, IdCard, type LucideIcon } from 'lucide-react'
import { useId } from 'react'

import { useStudentT } from '@/i18n/student/useStudentLanguage'

import { ALTERNATIVES, ALTERNATIVE_CARDS, alternativeLabel, type AlternativeIcon, type SubmissionAlternative } from '@/lib/migrationSubmissions'

const ICONS: Record<AlternativeIcon, LucideIcon> = { 'id-card': IdCard, passport: BookUser, 'file-clock': FileClock }

interface AlternativePickerProps {
  value: SubmissionAlternative | null
  onChange: (value: SubmissionAlternative) => void
  disabled?: boolean
}

/** The three documents that clear a foreign student, as selectable cards (native radios, so arrows and Tab work). */
export function AlternativePicker({ value, onChange, disabled = false }: AlternativePickerProps) {
  const name = useId()
  const t = useStudentT()
  return (
    <fieldset className="gt-alts" disabled={disabled}>
      <legend className="gt-legend">{t('alt.legend')}</legend>
      <div className="gt-alts-grid">
        {ALTERNATIVES.map((alternative) => {
          const card = ALTERNATIVE_CARDS[alternative]
          const Icon = ICONS[card.icon]
          return (
            <label key={alternative} className="gt-alt" title={alternativeLabel(alternative, t)}>
              <input type="radio" name={name} className="gt-alt-input" checked={value === alternative} onChange={() => onChange(alternative)} />
              <span aria-hidden="true" className="gt-alt-icon"><Icon /></span>
              <span className="gt-alt-title">{t(card.title)}</span>
              <span className="gt-alt-desc">{t(card.description)}</span>
            </label>
          )
        })}
      </div>
    </fieldset>
  )
}
