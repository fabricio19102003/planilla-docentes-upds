import { isAxiosError } from 'axios'
import { AlertCircle, GraduationCap, IdCard, KeyRound, LifeBuoy, LogIn } from 'lucide-react'
import { useState } from 'react'
import { Suspense } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'

import { useStudentLogin, useStudentLoginOptions } from '@/api/hooks/useStudentPortal'
import { RouteFallback } from '@/components/layout/RouteFallback'
import { LanguageSwitch } from '@/components/student/LanguageSwitch'
import { AccessCard } from '@/components/student/access/AccessCard'
import { AccessInput } from '@/components/student/access/AccessInput'
import { StudentPasswordField } from '@/components/student/access/StudentPasswordField'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Field, FieldLabel } from '@/components/ui/field'
import { useStudentT } from '@/i18n/student/useStudentLanguage'
import { lazyNamed } from '@/lib/lazyNamed'
import { LOGIN_HELP_PARAM } from '@/lib/support'
import { apiErrorMessage } from '@/lib/userCredentials'
import '@/styles/student/access.css'

const LoginHelp = lazyNamed(() => import('@/components/support/LoginHelp'), 'LoginHelp')

export function StudentLoginPage() {
  const navigate = useNavigate()
  const t = useStudentT()
  const login = useStudentLogin()
  // Unknown (still loading or failed) says nothing about the birth date.
  const birthDateAccess = useStudentLoginOptions().data?.birth_date_access
  const [documentNumber, setDocumentNumber] = useState('')
  const [password, setPassword] = useState('')
  const [visible, setVisible] = useState(false)
  const [params, setParams] = useSearchParams()

  const submit = (event: React.FormEvent) => {
    event.preventDefault()
    login.mutate({ document_number: documentNumber.trim(), password }, {
      onSuccess: (session) => navigate(session.must_change_password ? '/estudiante/cambiar-clave' : '/estudiante', { replace: true }),
    })
  }

  if (params.has(LOGIN_HELP_PARAM)) {
    return (
      <main className="student-scope font-student bg-brand sa-root">
        <LanguageSwitch className="sa-lang" />
        <Suspense fallback={<RouteFallback />}>
          <LoginHelp birthDateAccess={birthDateAccess === true} onClose={() => setParams({})} />
        </Suspense>
      </main>
    )
  }

  return (
    <main className="student-scope font-student bg-brand sa-root">
      <LanguageSwitch className="sa-lang" />
      <AccessCard
        icon={<GraduationCap />} eyebrow={t('login.eyebrow')} shake={login.isError}
        title={t('portal.title')}
        lead={[
          t('login.lead'),
          birthDateAccess === true && t('login.leadBirth'),
          birthDateAccess === false && t('login.leadKey'),
        ].filter(Boolean).join(' ')}
      >
        <form onSubmit={submit} className="sa-form">
          <Field>
            <FieldLabel htmlFor="student-document" className="sa-label">{t('login.document')}</FieldLabel>
            <AccessInput id="student-document" value={documentNumber} onChange={setDocumentNumber} icon={<IdCard />}
              autoComplete="username" placeholder={t('login.documentPlaceholder')} />
          </Field>
          <Field>
            <FieldLabel htmlFor="student-password" className="sa-label">{t('login.password')}</FieldLabel>
            <StudentPasswordField id="student-password" value={password} onChange={setPassword} placeholder={t('login.passwordPlaceholder')}
              disabled={login.isPending} invalid={login.isError} visible={visible} onToggle={() => setVisible((v) => !v)}
              autoComplete="current-password" />
          </Field>
          {login.isError && (
            <Alert variant="error" role="alert">
              <AlertCircle aria-hidden="true" />
              {/* Strong red text, not the muted grey of the alert: AA contrast on the pink tint in both themes. */}
              <AlertDescription className="font-bold text-(--sp-bad)">
                {apiErrorMessage(login.error, t('login.error'))}
                {/* The same for every refused entry, so it does not say whether the document exists. */}
                {birthDateAccess && isAxiosError(login.error) && login.error.response?.status === 401
                  && <span className="block">{t('login.help')}</span>}
              </AlertDescription>
            </Alert>
          )}
          <Button type="submit" size="lg" loading={login.isPending} disabled={!documentNumber.trim() || !password}
            className="sa-submit w-full active:scale-95 motion-reduce:active:scale-100">
            <LogIn aria-hidden="true" />{t('login.submit')}
          </Button>
          <p className="sa-hint"><KeyRound aria-hidden="true" />{t(birthDateAccess ? 'login.birthHint' : 'login.forgot')}</p>
          <Button type="button" variant="outline" size="lg" className="sa-submit w-full" onClick={() => setParams({ [LOGIN_HELP_PARAM]: '1' })}>
            <LifeBuoy aria-hidden="true" />{t('login.cantEnter')}
          </Button>
        </form>
      </AccessCard>
    </main>
  )
}
