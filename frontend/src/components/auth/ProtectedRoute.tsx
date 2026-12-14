import { useEffect } from 'react'
import { Navigate, useLocation } from 'react-router-dom'
import { useAuth } from '@/context/AuthContext'
import { AUTH_RETURN_URL_KEY } from '@/api/client'
import { STUDENT_TOKEN_KEY } from '@/api/studentClient'

interface ProtectedRouteProps {
  children: React.ReactNode
  requiredRole?: 'admin' | 'docente'
  /** Where the login should come back to when there is no session yet. */
  returnTo?: string
}

function RememberReturn({ to }: { to: string }) {
  useEffect(() => {
    sessionStorage.setItem(AUTH_RETURN_URL_KEY, to)
  }, [to])
  return null
}

export function ProtectedRoute({ children, requiredRole, returnTo }: ProtectedRouteProps) {
  const { isAuthenticated, isLoading, mustChangePassword, user } = useAuth()
  const { pathname } = useLocation()

  // While checking token on mount, show nothing (avoids flash)
  if (isLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-primary">
        <div className="text-primary-foreground text-center">
          <div className="mx-auto mb-3 size-8 animate-spin rounded-full border-2 border-primary-foreground/30 border-t-primary-foreground motion-reduce:animate-none" />
          <p className="text-sm text-primary-foreground/70">Verificando sesión...</p>
        </div>
      </div>
    )
  }

  // The installed app always opens "/": without a staff session, a student's own session leads to their portal.
  if (!isAuthenticated && pathname === '/' && localStorage.getItem(STUDENT_TOKEN_KEY)) {
    return <Navigate to="/estudiante" replace />
  }

  if (!isAuthenticated) {
    return (
      <>
        {returnTo && <RememberReturn to={returnTo} />}
        <Navigate to="/login" replace />
      </>
    )
  }

  if (mustChangePassword) {
    return <Navigate to="/change-password" replace />
  }

  if (requiredRole && user?.role !== requiredRole) {
    // Wrong role: redirect to the correct home
    if (user?.role === 'admin') return <Navigate to="/" replace />
    return <Navigate to="/portal" replace />
  }

  return <>{children}</>
}
