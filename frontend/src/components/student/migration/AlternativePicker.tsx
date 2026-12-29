import { useId } from 'react'

import type { StudentSubmissions } from '@/api/hooks/useStudentMigrationSubmissions'
import { useStudentT } from '@/i18n/student/useStudentLanguage'
import { ALTERNATIVE_CARDS, type SubmissionAlternative } from '@/lib/migrationSubmissions'
import { SideDrawing } from './SideDrawing'

interface AlternativePickerProps {
  /** The documents of the listing, each with its number of sides. */
  alternatives: StudentSubmissions['alternatives']
  value: SubmissionAlternative | null
  onChange: (value: SubmissionAlternative) => void
  disabled?: boolean
}

/** The documents that clear a foreign student, as selectable cards (native radios, so arrows and Tab work). */
export function AlternativePicker({ alternatives, value, onChange, disabled = false }: AlternativePickerProps) {
  const name = useId()
  const t = useStudentT()
  return (
    <fieldset className="df-alts" disabled={disabled}>
      <legend className="sr-only">{t('alt.legend')}</legend>
      {alternatives.map((option) => {
        const alternative = option.value as SubmissionAlternative
        const card = ALTERNATIVE_CARDS[alternative]
        return (
          <label key={alternative} className="df-alt">
            <input type="radio" name={name} checked={value === alternative} onChange={() => onChange(alternative)} />
            <SideDrawing kind={option.sides === 2 ? 'front' : 'sheet'} />
            <span>
              <b>{t(card.title)}</b>
              <small>{t(card.description)}</small>
              <small className="df-alt-sides">{t(option.sides === 2 ? 'docflow.sides.two' : 'docflow.sides.one')}</small>
            </span>
          </label>
        )
      })}
    </fieldset>
  )
}
