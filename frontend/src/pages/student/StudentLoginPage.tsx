import { isAxiosError } from 'axios'
import { useRef, useState, Suspense } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'

import { useStudentLogin, useStudentLoginOptions } from '@/api/hooks/useStudentPortal'
import companerasPhone from '@/assets/login/companeras-phone.webp'
import companeras from '@/assets/login/companeras.webp'
import { RouteFallback } from '@/components/layout/RouteFallback'
import { LoginField, LoginHeading, LoginNotice, LoginPasswordField, LoginSubmit } from '@/components/login/LoginForm'
import { LoginLayout, type LoginScene } from '@/components/login/LoginLayout'
import { InfoTip } from '@/components/student/InfoTip'
import { LoginLanguageSwitch } from '@/components/student/LoginLanguageSwitch'
import { FirstTimePanel } from '@/components/student/access/FirstTimePanel'
import { eyeLabel } from '@/components/student/access/student-access'
import { useStudentT } from '@/i18n/student/useStudentLanguage'
import { lazyNamed } from '@/lib/lazyNamed'
import { LOGIN_HELP_PARAM } from '@/lib/support'
import { apiErrorMessage } from '@/lib/userCredentials'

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
  const documentRef = useRef<HTMLInputElement>(null)
  const passwordRef = useRef<HTMLInputElement>(null)

  const submit = (event: React.FormEvent) => {
    event.preventDefault()
    if (!documentNumber.trim()) return documentRef.current?.focus()
    if (!password) return passwordRef.current?.focus()
    login.mutate({ document_number: documentNumber.trim(), password }, {
      onSuccess: (session) => navigate(session.must_change_password ? '/estudiante/cambiar-clave' : '/estudiante', { replace: true }),
    })
  }

  const scene: LoginScene = {
    tone: 'student',
    photo: { src: companeras, phoneSrc: companerasPhone, width: 1069, height: 899, alt: t('login.photoAlt') },
    // The sign the students hold is in Portuguese in both languages.
    tape: [{ text: t('login.tape'), lang: 'pt-BR' }],
    headline: t('login.headline'),
  }

  if (params.has(LOGIN_HELP_PARAM)) {
    return (
      <LoginLayout {...scene} switcher={<LoginLanguageSwitch />}>
        <Suspense fallback={<RouteFallback />}>
          <LoginHelp birthDateAccess={birthDateAccess === true} onClose={() => setParams({})} />
        </Suspense>
      </LoginLayout>
    )
  }

  const eyeText = eyeLabel(visible, false, t)
  const fieldState = {
    readOnly: login.isPending,
    'aria-invalid': login.isError,
    'aria-describedby': login.isError ? 'student-login-error' : undefined,
  }

  return (
    <LoginLayout {...scene} switcher={<LoginLanguageSwitch />}>
      <LoginHeading title={t('portal.title')}
        lead={birthDateAccess === false ? `${t('login.lead')} ${t('login.leadKey')}` : t('login.lead')} />
      {birthDateAccess && <FirstTimePanel />}
      <form onSubmit={submit} className="login-form">
        {login.isError && (
          <LoginNotice id="student-login-error" kind="error">
            {apiErrorMessage(login.error, t('login.error'))}
            {/* The same for every refused entry, so it does not say whether the document exists. */}
            {birthDateAccess && isAxiosError(login.error) && login.error.response?.status === 401
              && <span>{t('login.help')}</span>}
          </LoginNotice>
        )}
        <LoginField
          ref={documentRef} id="student-document" label={t('login.document')} placeholder={t('login.documentPlaceholder')} autoComplete="username"
          value={documentNumber} onChange={(event) => setDocumentNumber(event.target.value)} {...fieldState}
        />
        <LoginPasswordField
          ref={passwordRef} id="student-password" label={t('login.password')} placeholder={t('login.passwordPlaceholder')} autoComplete="current-password"
          value={password} onChange={(event) => setPassword(event.target.value)} {...fieldState}
          visible={visible} onToggle={() => setVisible((v) => !v)} toggleLabel={eyeText}
          wrapToggle={(toggle) => <InfoTip content={eyeText} side="top">{toggle}</InfoTip>}
        />
        <LoginSubmit sending={login.isPending} sendingLabel={t('login.sending')}>{t('login.submit')}</LoginSubmit>
        {!birthDateAccess && <p className="login-note">{t('login.forgot')}</p>}
      </form>
      <div className="login-ways">
        <button type="button" className="login-secondary" onClick={() => setParams({ [LOGIN_HELP_PARAM]: '1' })}>{t('login.cantEnter')}</button>
        <Link to="/login" className="login-link">{t('login.staffLink')}</Link>
      </div>
    </LoginLayout>
  )
}
