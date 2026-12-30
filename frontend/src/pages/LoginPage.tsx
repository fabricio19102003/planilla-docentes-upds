import { useState } from 'react'
import { ArrowRight } from 'lucide-react'
import { Link } from 'react-router-dom'

import { AUTH_LOGOUT_REASON_KEY } from '@/api/client'
import puertaPhone from '@/assets/login/puerta-phone.webp'
import puerta from '@/assets/login/puerta.webp'
import { LoginField, LoginHeading, LoginNotice, LoginPasswordField, LoginSubmit } from '@/components/login/LoginForm'
import { LoginLayout, type LoginScene } from '@/components/login/LoginLayout'
import { useAuth } from '@/context/AuthContext'

const SCENE: LoginScene = {
  tone: 'staff',
  photo: {
    src: puerta, phoneSrc: puertaPhone, width: 1600, height: 914,
    alt: 'La mascota de la UPDS, con bata de médico y los brazos en alto, en la puerta de la sede bajo el arco «Bienvenidos UPDS»',
  },
  tape: [{ text: 'Docentes' }, { text: 'Administración' }, { text: 'Sede Cobija' }],
  headline: 'Sistema académico y administrativo',
}

export function LoginPage() {
  const { login } = useAuth()
  const [ci, setCi] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [sessionMessage] = useState(() => {
    const reason = sessionStorage.getItem(AUTH_LOGOUT_REASON_KEY)
    sessionStorage.removeItem(AUTH_LOGOUT_REASON_KEY)
    return reason === 'session-expired'
      ? 'Tu sesión venció. Ingresa nuevamente para continuar donde estabas.'
      : null
  })

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!ci.trim() || !password.trim()) {
      setError('Ingresa tu CI y contraseña.')
      return
    }
    setError(null)
    setIsLoading(true)
    try {
      await login(ci.trim(), password)
    } catch (err: unknown) {
      const axiosErr = err as { response?: { status?: number; data?: { detail?: string } } }
      if (axiosErr?.response?.status === 403) {
        setError(axiosErr.response?.data?.detail ?? 'Tu cuenta ha sido deshabilitada.')
      } else if (axiosErr?.response?.status === 401) {
        setError('CI o contraseña incorrectos.')
      } else if (axiosErr?.response?.data?.detail) {
        setError(axiosErr.response.data.detail)
      } else {
        setError('No se pudo conectar al servidor. Verifica que esté en línea.')
      }
    } finally {
      setIsLoading(false)
    }
  }

  const fieldState = {
    readOnly: isLoading,
    'aria-invalid': Boolean(error),
    'aria-describedby': error ? 'login-error' : undefined,
  }

  return (
    <LoginLayout {...SCENE}>
      <LoginHeading title="Bienvenido" lead="Ingresa con tus credenciales de acceso" />

      <form onSubmit={handleSubmit} className="login-form">
        {sessionMessage && <LoginNotice kind="expired">{sessionMessage}</LoginNotice>}
        {error && (
          <LoginNotice id="login-error" kind={error.includes('deshabilitada') ? 'disabled' : 'error'}>{error}</LoginNotice>
        )}
        <LoginField
          id="login-ci" label="Cédula de Identidad" type="text" placeholder="Ej: 12345678" autoComplete="username"
          value={ci} onChange={(e) => setCi(e.target.value)} {...fieldState}
        />
        <LoginPasswordField
          id="login-password" label="Contraseña" placeholder="Tu contraseña" autoComplete="current-password"
          value={password} onChange={(e) => setPassword(e.target.value)} {...fieldState}
          visible={showPassword} onToggle={() => setShowPassword((v) => !v)}
          toggleLabel={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
        />
        <LoginSubmit sending={isLoading} sendingLabel="Ingresando...">Ingresar al Sistema</LoginSubmit>
      </form>

      <Link to="/estudiante/login" className="login-card-link">
        <span>¿Eres estudiante? <strong>Ingresa a tu portal</strong></span>
        <ArrowRight aria-hidden="true" />
      </Link>
    </LoginLayout>
  )
}
