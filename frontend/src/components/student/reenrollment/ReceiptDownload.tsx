import { Download } from 'lucide-react'

import { useDownloadReceipt } from '@/api/hooks/useStudentPortal'
import { Alert, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { useStudentLanguage } from '@/i18n/student/useStudentLanguage'
import { receiptDownloadRequest } from '@/lib/reenrollmentPlans'

/** «Descargar comprobante»: the official PDF (with its QR) of the completed request, in the student's language, with its loading and error states. */
export function ReceiptDownload({ term }: { term: string | undefined }) {
  const { lang, t } = useStudentLanguage()
  const download = useDownloadReceipt()
  return (
    <div className="rm-ticket-action">
      <Button type="button" variant="outline" size="lg" className="rm-ticket-button" loading={download.isPending}
        onClick={() => download.mutate({ request: receiptDownloadRequest(lang), term })}>
        <Download aria-hidden="true" />{t('receipt.download')}
      </Button>
      <p className="rm-ticket-status" aria-live="polite">
        {download.isPending ? t('receipt.downloading') : download.isSuccess ? t('receipt.downloaded') : ''}
      </p>
      {download.isError && <Alert variant="error" role="alert"><AlertTitle>{t('dl.error')}</AlertTitle></Alert>}
    </div>
  )
}
