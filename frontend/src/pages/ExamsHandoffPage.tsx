import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'

import { useStaffExamsHandoff } from '@/api/hooks/useExams'
import { ExamsHandoffCard } from '@/components/exams/ExamsHandoffCard'
import { useAuth } from '@/context/AuthContext'
import {
  browserSession,
  clearHandoffSent,
  markHandoffSent,
  staffExamsMessage,
  wasHandoffSentRecently,
} from '@/lib/examsHandoff'

/** `/examenes`: staff land here from the menu or from the exam system and are sent on with a fresh ticket. */
export function ExamsHandoffPage() {
  const { isAdmin } = useAuth()
  const navigate = useNavigate()
  const { mutateAsync } = useStaffExamsHandoff()
  const started = useRef(false)
  // The promise, not the observer: a development double render detaches the observer of the first call.
  const [failure, setFailure] = useState<{ error: unknown } | null>(null)
  // Reached again within a minute of a send: it was Back, so nothing is sent until the person chooses.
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
    <main className="bg-brand flex min-h-screen items-center justify-center p-4 sm:p-6">
      <ExamsHandoffCard
        title="Exámenes"
        pendingMessage="Te estamos llevando al sistema de exámenes…"
        errorMessage={failure ? staffExamsMessage(failure.error) : undefined}
        retryLabel="Intentar de nuevo"
        backLabel="Volver a UPDS Cobija"
        onRetry={retry}
        onBack={() => navigate(isAdmin ? '/' : '/portal', { replace: true })}
        returning={returning}
        returningMessage="Volviste desde el sistema de exámenes. ¿A dónde quieres ir?"
        openLabel="Ir a Exámenes"
        backToPortalLabel="Volver a mi portal"
        onOpen={goToExams}
      />
    </main>
  )
}
