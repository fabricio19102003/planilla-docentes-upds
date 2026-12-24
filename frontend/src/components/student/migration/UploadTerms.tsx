import { RichText } from '@/i18n/student/RichText'
import { useStudentT } from '@/i18n/student/useStudentLanguage'
import { DOCUMENT_COPY, type DocumentKind } from '@/lib/studentDocument'

export interface AcceptedTerms {
  /** Authorizes the use of the document and the personal data. */
  consent: boolean
  /** States that the document is authentic and belongs to the student. */
  declaration: boolean
}

/** The two separate acts a student accepts before each upload, and their full text folded below; both follow the kind of document. */
export function UploadTerms({ kind, value, onChange, disabled }: { kind: DocumentKind; value: AcceptedTerms; onChange: (next: AcceptedTerms) => void; disabled: boolean }) {
  const t = useStudentT()
  const { consent, declare, details } = DOCUMENT_COPY[kind]
  return (
    <div className="gt-terms">
      <label className="gt-consent">
        <input type="checkbox" checked={value.consent} disabled={disabled} onChange={(event) => onChange({ ...value, consent: event.target.checked })} />
        <span>{t(consent)}</span>
      </label>
      <label className="gt-consent">
        <input type="checkbox" checked={value.declaration} disabled={disabled} onChange={(event) => onChange({ ...value, declaration: event.target.checked })} />
        <span>{t(declare)}</span>
      </label>
      <details className="gt-terms-full">
        <summary>{t('msc.terms.open')}</summary>
        {details.map((key) => <p key={key}><RichText text={t(key)} /></p>)}
      </details>
    </div>
  )
}
