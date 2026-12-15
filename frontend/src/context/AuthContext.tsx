import { createContext, useContext, useEffect, useState, useCallback } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { api, consumePostLoginReturnUrl } from '@/api/client'
import type { AuthUser, LoginResponse } from '@/api/types'
import { releasePush } from '@/api/pushPortals'
import { clearServiceWorkerCaches } from '@/lib/registerServiceWorker'

interface AuthContextType {
  user: AuthUser | null
  token: string | null
  isAuthenticated: boolean
  isAdmin: boolean
  isDocente: boolean
  mustChangePassword: boolean
  login: (ci: string, password: string) => Promise<void>
  refreshUser: () => Promise<AuthUser>
  logout: () => void
  isLoading: boolean
}

const AuthContext = createContext<AuthContextType | null>(null)

const TOKEN_KEY = 'auth_token'

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null)
  const [token, setToken] = useState<string | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const navigate = useNavigate()
  const queryClient = useQueryClient()

  // On mount: restore session from localStorage
  useEffect(() => {
    const savedToken = localStorage.getItem(TOKEN_KEY)
    if (!savedToken) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- Mount-time localStorage hydration controls the auth loading gate.
      setIsLoading(false)
      return
    }

    // Validate token by calling /api/auth/me
    api
      .get<AuthUser>('/auth/me', {
        headers: { Authorization: `Bearer ${savedToken}` },
      })
      .then((res) => {
        setToken(savedToken)
        setUser(res.data)
        // Force password change on session restore too
        if (res.data.must_change_password) {
          navigate('/change-password')
        }
      })
      .catch(() => {
        // Token invalid or expired
        localStorage.removeItem(TOKEN_KEY)
      })
      .finally(() => {
        setIsLoading(false)
      })
  }, [navigate])

  const login = useCallback(async (ci: string, password: string) => {
    const res = await api.post<LoginResponse>('/auth/login', { ci, password })
    const { access_token, user: loggedUser, must_change_password } = res.data

    localStorage.setItem(TOKEN_KEY, access_token)
    setToken(access_token)
    setUser(loggedUser)

    // Force password change if required
    if (must_change_password) {
      navigate('/change-password')
      return
    }

    const returnUrl = consumePostLoginReturnUrl(loggedUser.role)
    navigate(returnUrl ?? (loggedUser.role === 'admin' ? '/' : '/portal'))
  }, [navigate])

  const refreshUser = useCallback(async () => {
    const res = await api.get<AuthUser>('/auth/me')
    setUser(res.data)
    return res.data
  }, [])

  const logout = useCallback(() => {
    // This device stops receiving this portal's pushes; it needs the token, so it goes out before the token is cleared.
    if (user?.role === 'docente') releasePush('teacher')
    localStorage.removeItem(TOKEN_KEY)
    setToken(null)
    setUser(null)
    // Shared devices: nothing of this session survives in memory or in the service worker.
    queryClient.clear()
    clearServiceWorkerCaches()
    navigate('/login')
  }, [navigate, queryClient, user?.role])

  const mustChangePassword = user?.must_change_password ?? false

  const value: AuthContextType = {
    user,
    token,
    isAuthenticated: Boolean(user),
    isAdmin: user?.role === 'admin',
    isDocente: user?.role === 'docente',
    mustChangePassword,
    login,
    refreshUser,
    logout,
    isLoading,
  }

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAuth(): AuthContextType {
  const ctx = useContext(AuthContext)
  if (!ctx) {
    throw new Error('useAuth debe usarse dentro de <AuthProvider>')
  }
  return ctx
}
