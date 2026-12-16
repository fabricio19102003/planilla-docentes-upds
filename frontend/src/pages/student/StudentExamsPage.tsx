import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'

import { useStudentExamsHandoff } from '@/api/hooks/useExams'
import { ExamsHandoffCard } from '@/components/exams/ExamsHandoffCard'
import { useStudentT } from '@/i18n/student/useStudentLanguage'
import {
  browserSession,
  clearHandoffSent,
  examsHandoffFailure,
  markHandoffSent,
  wasHandoffSentRecently,
} from '@/lib/examsHandoff'

const ERROR_KEYS = {
  unavailable: 'exams.error.unavailable',
  unreachable: 'exams.error.offline',
  failed: 'exams.error.generic',
} as const

/** `/estudiante/examenes`: students are sent to the exam system with a fresh ticket. */
export function StudentExamsPage() {
  const t = useStudentT()
  const navigate = useNavigate()
  const { mutateAsync } = useStudentExamsHandoff()
  const started = useRef(false)
  // The promise, not the observer: a development double render detaches the observer of the first call.
  const [failure, setFailure] = useState<{ error: unknown } | null>(null)
  // Reached again within a minute of a send: it was Back, so nothing is sent until the student chooses.
  const [returning, setReturning] = useState(() => wasHandoffSentRecently(browserSession()))

  const open = useCallback(() => {
    mutateAsync().then(
      (url) => {
        markHandoffSent(browserSession())
        // replace: this entry leaves the history, so Back from the exam system never lands here again.
        window.location.replace(url)
      },
      (error: unknown) => setFailure({ error }),
    )
  }, [mutateAsync])

  useEffect(() => {
    // One ticket per visit: a development double render must not ask for two.
    if (started.current) return
    started.current = true
    if (!returning) open()
  }, [open, returning])

  const retry = () => {
    setFailure(null)
    open()
  }

  const goToExams = () => {
    clearHandoffSent(browserSession())
    setReturning(false)
    retry()
  }

  return (
    <ExamsHandoffCard
      title={t('exams.title')}
      pendingMessage={t('exams.opening')}
      errorMessage={failure ? t(ERROR_KEYS[examsHandoffFailure(failure.error)]) : undefined}
      retryLabel={t('exams.retry')}
      backLabel={t('exams.back')}
      onRetry={retry}
      onBack={() => navigate('/estudiante', { replace: true })}
      returning={returning}
      returningMessage={t('exams.returning')}
      openLabel={t('exams.go')}
      backToPortalLabel={t('exams.backToPortal')}
      onOpen={goToExams}
    />
  )
}
