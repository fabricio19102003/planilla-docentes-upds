import { toastManager } from '@/components/ui/toast'
import { describeBlobApiError } from '@/lib/apiError'

/**
 * Runs a download and, when it fails, tells the administrator why with the reason of the server (UX wave 1, S3).
 * Resolves to whether the file was delivered; it never rejects, so a click handler can `void` it.
 */
export async function runDownload(action: () => Promise<void>, fallback = 'Intentá de nuevo en unos minutos.'): Promise<boolean> {
  try {
    await action()
    return true
  } catch (error) {
    toastManager.add({
      type: 'error',
      title: 'No se pudo descargar el archivo',
      description: await describeBlobApiError(error, fallback),
    })
    return false
  }
}
