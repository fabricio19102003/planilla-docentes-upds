import { useEffect, useSyncExternalStore } from 'react'

import { toastManager } from '@/components/ui/toast'
import { applyUpdate, isUpdateReady, subscribeToUpdate } from '@/lib/registerServiceWorker'

/** Persistent toast shown when a new version of UPDS Cobija is waiting; «Actualizar» activates it and reloads. */
export function UpdatePrompt() {
  const ready = useSyncExternalStore(subscribeToUpdate, isUpdateReady)

  useEffect(() => {
    if (!ready) return
    const id = toastManager.add({
      type: 'info',
      title: 'Hay una nueva versión de UPDS Cobija',
      description: 'Actualiza para usar los últimos cambios.',
      timeout: 0,
      actionProps: { children: 'Actualizar', onClick: () => applyUpdate() },
    })
    return () => toastManager.close(id)
  }, [ready])

  return null
}
