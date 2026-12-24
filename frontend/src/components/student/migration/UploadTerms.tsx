import { RichText } from '@/i18n/student/RichText'
import { useStudentT } from '@/i18n/student/useStudentLanguage'

export interface AcceptedTerms {
  /** Authorizes the use of the document and the personal data. */
  consent: boolean
  /** States that the document is authentic and belongs to the student. */
  declaration: boolean
}

// Every change of these texts needs a new consent version in the backend and in docs/legal.
const DETAILS = ['msc.terms.liability', 'msc.terms.outcome', 'msc.terms.law', 'msc.terms.data', 'msc.terms.rights'] as const

/** The two separate acts a student accepts before each upload, and their full text folded below. */
export function UploadTerms({ value, onChange, disabled }: { value: AcceptedTerms; onChange: (next: AcceptedTerms) => void; disabled: boolean }) {
  const t = useStudentT()
  return (
    <div className="gt-terms">
      <label className="gt-consent">
        <input type="checkbox" checked={value.consent} disabled={disabled} onChange={(event) => onChange({ ...value, consent: event.target.checked })} />
        <span>{t('msc.consent')}</span>
      </label>
      <label className="gt-consent">
        <input type="checkbox" checked={value.declaration} disabled={disabled} onChange={(event) => onChange({ ...value, declaration: event.target.checked })} />
        <span>{t('msc.declare')}</span>
      </label>
      <details className="gt-terms-full">
        <summary>{t('msc.terms.open')}</summary>
        {DETAILS.map((key) => <p key={key}><RichText text={t(key)} /></p>)}
      </details>
    </div>
  )
}
