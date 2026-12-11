import { Download } from 'lucide-react'

import { useDownloadReceipt } from '@/api/hooks/useStudentPortal'
import { Alert, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { useStudentLanguage } from '@/i18n/student/useStudentLanguage'
import type { SubjectChoice } from '@/lib/reenrollmentChoice'
import { receiptDownloadRequest } from '@/lib/reenrollmentPlans'

interface ReceiptDownloadProps {
  /** A request is on file: its receipt is downloaded; otherwise the receipt of the current choice. */
  sent: boolean
  choice: SubjectChoice
  term: string | undefined
  /** Nothing to download yet (e.g. no subject checked). */
  disabled?: boolean
}

/** «Descargar comprobante»: the PDF of exactly what the comprobante shows, in the student's language, with its loading and error states. */
export function ReceiptDownload({ sent, choice, term, disabled = false }: ReceiptDownloadProps) {
  const { lang, t } = useStudentLanguage()
  const download = useDownloadReceipt()
  return (
    <div className="rm-ticket-action">
      <Button type="button" variant="outline" size="lg" className="rm-ticket-button" loading={download.isPending} disabled={disabled}
        onClick={() => download.mutate({ request: receiptDownloadRequest(sent, choice, lang), term })}>
        <Download aria-hidden="true" />{t('receipt.download')}
      </Button>
      <p className="rm-ticket-status" aria-live="polite">
        {download.isPending ? t('receipt.downloading') : download.isSuccess ? t('receipt.downloaded') : ''}
      </p>
      {download.isError && <Alert variant="error" role="alert"><AlertTitle>{t('dl.error')}</AlertTitle></Alert>}
    </div>
  )
}
