import { useCallback, useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'

import { useStaffExamsHandoff } from '@/api/hooks/useExams'
import { ExamsHandoffCard } from '@/components/exams/ExamsHandoffCard'
import { useAuth } from '@/context/AuthContext'
import { staffExamsMessage } from '@/lib/examsHandoff'

/** `/examenes`: staff land here from the menu or from the exam system and are sent on with a fresh ticket. */
export function ExamsHandoffPage() {
  const { isAdmin } = useAuth()
  const navigate = useNavigate()
  const { mutate, isError, error } = useStaffExamsHandoff()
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
    <main className="bg-brand flex min-h-screen items-center justify-center p-4 sm:p-6">
      <ExamsHandoffCard
        title="Exámenes"
        pendingMessage="Te estamos llevando al sistema de exámenes…"
        errorMessage={isError ? staffExamsMessage(error) : undefined}
        retryLabel="Intentar de nuevo"
        backLabel="Volver a UPDS Cobija"
        onRetry={open}
        onBack={() => navigate(isAdmin ? '/' : '/portal', { replace: true })}
      />
    </main>
  )
}
