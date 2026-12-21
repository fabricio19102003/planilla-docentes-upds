import { usePushOptIn } from '@/api/hooks/usePushOptIn'
import { PushOptInPanel, type PushOptInCopy } from '@/components/notifications/PushOptInPanel'
import { useAuth } from '@/context/AuthContext'

const COPY: PushOptInCopy = {
  title: 'Avisos en este dispositivo',
  lead: 'Recibe un aviso en este dispositivo cuando haya novedades, aunque no tengas UPDS Cobija abierto.',
  enable: 'Activar notificaciones',
  enabling: 'Activando...',
  active: 'Las notificaciones están activadas en este dispositivo.',
  blocked:
    'El navegador tiene bloqueadas las notificaciones de este sitio. Para activarlas, permítelas en la configuración del navegador (el candado junto a la dirección) y vuelve a esta página.',
  unsupported: 'Este navegador no permite notificaciones. Prueba con una versión actualizada de Chrome, Edge o Firefox.',
  ios: 'En iPhone y iPad las notificaciones solo funcionan con la app instalada en la pantalla de inicio (iOS 16.4 o superior). Toca Compartir, elige «Agregar a pantalla de inicio» y abre UPDS Cobija desde ahí.',
  unavailable: 'Las notificaciones no están disponibles por ahora. Inténtalo más tarde.',
  error: 'No se pudieron activar las notificaciones. Intenta de nuevo.',
  notConfigured: 'Las notificaciones todavía no están configuradas en el servidor.',
}

/** «Activar notificaciones» of the teacher portal. */
export function PushOptIn({ className }: { className?: string }) {
  const { user } = useAuth()
  const { state, busy, failure, enable } = usePushOptIn('teacher', user?.id)
  return <PushOptInPanel state={state} busy={busy} failure={failure} onEnable={() => void enable()} copy={COPY} className={className} />
}
