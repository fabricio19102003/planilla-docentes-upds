import { useCallback, useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'

import { useStudentExamsHandoff } from '@/api/hooks/useExams'
import { ExamsHandoffCard } from '@/components/exams/ExamsHandoffCard'
import { useStudentT } from '@/i18n/student/useStudentLanguage'
import { examsHandoffFailure } from '@/lib/examsHandoff'

/** `/estudiante/examenes`: students are sent to the exam system with a fresh ticket. */
export function StudentExamsPage() {
  const t = useStudentT()
  const navigate = useNavigate()
  const { mutate, isError, error } = useStudentExamsHandoff()
  const started = useRef(false)

  const open = useCallback(() => {
    mutate(undefined, { onSuccess: (url) => window.location.assign(url) })
  }, [mutate])

  useEffect(() => {
    // One ticket per visit: a development double render must not ask for two.
    if (started.current) return
    started.current = true
    open()
  }, [open])

  return (
    <ExamsHandoffCard
      title={t('exams.title')}
      pendingMessage={t('exams.opening')}
      errorMessage={isError ? t(examsHandoffFailure(error) === 'unavailable' ? 'exams.error.unavailable' : 'exams.error.generic') : undefined}
      retryLabel={t('exams.retry')}
      backLabel={t('exams.back')}
      onRetry={open}
      onBack={() => navigate('/estudiante', { replace: true })}
    />
  )
}
