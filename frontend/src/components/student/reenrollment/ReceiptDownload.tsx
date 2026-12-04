import { Download } from 'lucide-react'

import { useDownloadReceipt } from '@/api/hooks/useStudentPortal'
import { Alert, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'

/** Comprobante en PDF de la solicitud ya enviada, generado por el servidor. */
export function ReceiptDownload() {
  const download = useDownloadReceipt()
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="text-sm text-muted-foreground">Descargá el comprobante de tu solicitud. Los montos son informativos; el pago se realiza en caja.</p>
      <Button type="button" variant="outline" disabled={download.isPending} onClick={() => download.mutate()}>
        <Download aria-hidden="true" />Descargar comprobante (PDF)
      </Button>
      {download.isError && (
        <Alert variant="error" role="alert"><AlertTitle>No se pudo descargar el comprobante. Intentá de nuevo en unos minutos.</AlertTitle></Alert>
      )}
    </div>
  )
}
