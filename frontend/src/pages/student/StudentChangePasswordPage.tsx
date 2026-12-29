import { AlertCircle, Lock, ShieldCheck } from 'lucide-react'
import { useState } from 'react'
import { Navigate, useNavigate } from 'react-router-dom'

import { useStudentChangePassword, useStudentMe } from '@/api/hooks/useStudentPortal'
import { STUDENT_TOKEN_KEY } from '@/api/studentClient'
import { LanguageSwitch } from '@/components/student/LanguageSwitch'
import { AccessCard } from '@/components/student/access/AccessCard'
import { PasswordChecklist } from '@/components/student/access/PasswordChecklist'
import { PasswordStrength } from '@/components/student/access/PasswordStrength'
import { StudentPasswordField } from '@/components/student/access/StudentPasswordField'
import { passwordRules } from '@/components/student/access/student-access'
import { InfoTip } from '@/components/student'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Field, FieldLabel } from '@/components/ui/field'
import { useStudentT } from '@/i18n/student/useStudentLanguage'
import { apiErrorMessage } from '@/lib/userCredentials'
import '@/styles/student/access.css'

export function StudentChangePasswordPage() {
  const navigate = useNavigate()
  const t = useStudentT()
  const me = useStudentMe()
  const change = useStudentChangePassword()
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [confirm, setConfirm] = useState('')
  const [visible, setVisible] = useState(false)

  if (!localStorage.getItem(STUDENT_TOKEN_KEY)) return <Navigate to="/estudiante/login" replace />

  const firstAccess = me.data?.first_access === true

  const rules = passwordRules(next, confirm, t)
  const valid = rules.every((rule) => rule.passes) && current !== ''
  const toggle = { visible, onToggle: () => setVisible((v) => !v), plural: true, disabled: change.isPending, invalid: false }

  return (
    <main className="student-scope font-student bg-brand sa-root">
      <LanguageSwitch className="sa-lang" />
      <AccessCard
        icon={<Lock />} eyebrow={t('pw.eyebrow')} shake={change.isError}
        title={t('pw.title')}
        lead={firstAccess ? t('pw.leadFirst') : me.data?.must_change_password === false ? t('pw.leadChange') : t('pw.leadForced')}
      >
        <form className="sa-form" onSubmit={(event) => {
          event.preventDefault()
          change.mutate({ current_password: current, new_password: next }, { onSuccess: () => navigate('/estudiante', { replace: true }) })
        }}>
          <Field>
            <div className="sa-label-row">
              <FieldLabel htmlFor="student-current" className="sa-label">{t(firstAccess ? 'pw.birth' : 'pw.current')}</FieldLabel>
              {!firstAccess && <InfoTip label={t('pw.whichLabel')} content={t('pw.whichTip')} />}
            </div>
            <StudentPasswordField id="student-current" value={current} onChange={setCurrent} placeholder={t(firstAccess ? 'pw.birthPlaceholder' : 'pw.currentPlaceholder')} autoComplete="current-password" {...toggle} />
          </Field>
          <Field>
            <FieldLabel htmlFor="student-new" className="sa-label">{t('pw.new')}</FieldLabel>
            <StudentPasswordField id="student-new" value={next} onChange={setNext} placeholder={t('pw.new')} autoComplete="new-password" {...toggle} />
            <PasswordStrength password={next} />
          </Field>
          <Field>
            <FieldLabel htmlFor="student-confirm" className="sa-label">{t('pw.confirm')}</FieldLabel>
            <StudentPasswordField id="student-confirm" value={confirm} onChange={setConfirm} placeholder={t('pw.confirmPlaceholder')} autoComplete="new-password" {...toggle} />
          </Field>
          <PasswordChecklist rules={rules} />
          {change.isError && (
            <Alert variant="error" role="alert">
              <AlertCircle aria-hidden="true" />
              <AlertDescription>{apiErrorMessage(change.error, t('pw.error'))}</AlertDescription>
            </Alert>
          )}
          <Button type="submit" size="lg" loading={change.isPending} disabled={!valid}
            className="sa-submit w-full active:scale-95 motion-reduce:active:scale-100">
            <ShieldCheck aria-hidden="true" />{t('pw.submit')}
          </Button>
        </form>
      </AccessCard>
    </main>
  )
}
