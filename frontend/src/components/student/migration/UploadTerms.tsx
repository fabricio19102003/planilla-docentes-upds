import { Check } from 'lucide-react'

import { useStudentT } from '@/i18n/student/useStudentLanguage'
import { legalPart, type Act } from '@/lib/documentFlow'
import { DOCUMENT_COPY, type DocumentKind } from '@/lib/studentDocument'

/** The full text of the authorization and the declaration, in its order, one titled part each. */
export function LegalText({ kind }: { kind: DocumentKind }) {
  const t = useStudentT()
  return (
    <div className="df-paper">
      {DOCUMENT_COPY[kind].details.map((key, index) => {
        const { title, body } = legalPart(t(key))
        return (
          <section key={key} className="df-part">
            <span aria-hidden="true" className="df-part-n">{index + 1}</span>
            <div><h3>{title}</h3><p>{body}</p></div>
          </section>
        )
      })}
    </div>
  )
}

/** One of the two separate acts a student accepts before each upload, with its own box. */
export function ActCard({ kind, act, accepted, onChange, disabled }: {
  kind: DocumentKind; act: Act; accepted: boolean; onChange: (accepted: boolean) => void; disabled: boolean
}) {
  const t = useStudentT()
  return (
    <div className="df-act" data-done={accepted}>
      <div className="df-act-head">
        <h3>{t(act === 'consent' ? 'docflow.step.consent' : 'docflow.step.declaration')}</h3>
        {accepted ? <span className="df-ready"><Check aria-hidden="true" />{t('docflow.accepted')}</span> : <span className="df-miss">{t('docflow.pending')}</span>}
      </div>
      <label className="df-check">
        <input type="checkbox" checked={accepted} disabled={disabled} onChange={(event) => onChange(event.target.checked)} />
        <span>{t(DOCUMENT_COPY[kind][act === 'consent' ? 'consent' : 'declare'])}</span>
      </label>
    </div>
  )
}
