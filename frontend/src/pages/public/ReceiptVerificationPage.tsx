import { CircleCheck, CircleX, CloudOff, History, ShieldCheck } from 'lucide-react'
import { useParams } from 'react-router-dom'

import { useReceiptVerification } from '@/api/hooks/useReceiptVerification'
import { Eyebrow, Sheet, ThermalLoader } from '@/components/student'
import { Button } from '@/components/ui/button'
import { useStudentT } from '@/i18n/student/useStudentLanguage'
import { invalidVerification, unavailableVerification, verificationView } from './receipt-verification-view'
import '@/styles/student/verification.css'

function Identity({ identity, sub }: { identity: string; sub: string }) {
  return (
    <header className="rv-identity">
      <span aria-hidden="true" className="rv-identity-mark"><ShieldCheck /></span>
      <div>
        <b>{identity}</b>
        <span>{sub}</span>
      </div>
    </header>
  )
}

/**
 * The public page a receipt QR opens: no login, no student session. Shows «Comprobante válido» (green, with the receipt)
 * or «Comprobante no válido o ya no vigente» (red), and a loading state while the server answers. Mobile first.
 */
export function ReceiptVerificationPage() {
  const t = useStudentT()
  const { token = '' } = useParams()
  const check = useReceiptVerification(token)
  const invalid = invalidVerification(t)

  return (
    <div className="student-scope font-student rv-page">
      <main className="rv-shell">
        {check.isPending && (
          <div className="rv-loading">
            <Identity identity={invalid.identity} sub={invalid.identitySub} />
            <ThermalLoader label={t('verify.loading')} />
            <p>{t('verify.loading')}</p>
          </div>
        )}

        {check.isError && (() => {
          const view = unavailableVerification(t)
          return (
            <Sheet depth={3} padding="none" className="rv-card" as="section">
              <Identity identity={view.identity} sub={view.identitySub} />
              <div className="rv-hero" data-state="unavailable" role="alert">
                <CloudOff aria-hidden="true" />
                <h1>{view.title}</h1>
                <p>{view.body}</p>
                <Button type="button" variant="outline" onClick={() => void check.refetch()}>{view.retry}</Button>
              </div>
            </Sheet>
          )
        })()}

        {check.data && !check.data.valid && (
          <Sheet depth={3} padding="none" className="rv-card" as="section">
            <Identity identity={invalid.identity} sub={invalid.identitySub} />
            <div className="rv-hero" data-state="invalid" role="alert">
              <CircleX aria-hidden="true" />
              <h1>{invalid.title}</h1>
              <p>{invalid.body}</p>
            </div>
          </Sheet>
        )}

        {check.data?.valid && (() => {
          const view = verificationView(check.data, t)
          return (
            <Sheet depth={3} padding="none" className="rv-card" as="article">
              <Identity identity={view.identity} sub={view.identitySub} />
              <div className="rv-hero" data-state="valid" role="status">
                <CircleCheck aria-hidden="true" />
                <h1>{view.title}</h1>
                <p>{view.hint}</p>
                <p className="rv-code"><span>{view.codeLabel}</span><b>{view.code}</b></p>
              </div>
              <div className="rv-body">
                {view.changed && <p className="rv-changed" role="note"><History aria-hidden="true" />{view.changed}</p>}
                <dl className="rv-rows">
                  {view.rows.map((row) => (
                    <div key={row.key} className="rv-row" data-row={row.key}>
                      <dt>{row.label}</dt>
                      <dd>{row.value}</dd>
                    </div>
                  ))}
                </dl>
                <section aria-label={view.subjectsTitle} className="rv-section">
                  <Eyebrow>{view.subjectsTitle}</Eyebrow>
                  {view.sections.map((section) => (
                    <div key={section.kind} className="rv-kind" data-kind={section.kind}>
                      <h2>{section.title}</h2>
                      <ul>
                        {section.subjects.map((subject) => (
                          <li key={`${section.kind}-${subject.code ?? subject.name}`}>
                            {subject.code && <code>{subject.code}</code>}
                            <span>{subject.name}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </section>
                {view.plans.length > 0 && (
                  <section aria-label={view.plansTitle} className="rv-section">
                    <Eyebrow>{view.plansTitle}</Eyebrow>
                    <ul className="rv-plans">
                      {view.plans.map((line) => (
                        <li key={line.key}>
                          <span>{line.label}</span>
                          <b>{line.formula}</b>
                        </li>
                      ))}
                    </ul>
                    <p className="rv-total"><span>{t('receipt.total')}</span><b>{view.planTotal}</b></p>
                  </section>
                )}
              </div>
              <footer className="rv-footer">{view.footer}</footer>
            </Sheet>
          )
        })()}
      </main>
    </div>
  )
}
