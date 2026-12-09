import { X } from 'lucide-react'
import { useState } from 'react'

import { LinkButton } from '@/components/student/home/LinkButton'
import { dismissNotice, readDismissedNotice, requestNotice, type NoticeRequest } from '@/components/student/home/home-state'
import { useStudentT } from '@/i18n/student/useStudentLanguage'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'

/** Aviso en el portal cuando Registro observa o completa la solicitud; se cierra y vuelve solo si la solicitud cambia. */
export function RequestNotice({ request }: { request: NoticeRequest | null | undefined }) {
  const [dismissedKey, setDismissedKey] = useState(() => readDismissedNotice(window.localStorage))
  const t = useStudentT()
  const notice = requestNotice(request, dismissedKey, t)
  if (!notice) return null

  const dismiss = () => {
    dismissNotice(window.localStorage, notice.key)
    setDismissedKey(notice.key)
  }

  return (
    <Alert variant={notice.tone} role={notice.tone === 'error' ? 'alert' : 'status'}>
      <AlertTitle className="font-bold">{notice.title}</AlertTitle>
      {/* Body in the foreground color, not muted grey: AA on the tinted alert. */}
      <AlertDescription className="text-foreground">
        <p>{notice.message}</p>
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <LinkButton to={notice.link.to}>{notice.link.label}</LinkButton>
          <button
            type="button"
            aria-label={t('notice.close')}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-md px-2 text-sm text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            onClick={dismiss}
          >
            <X aria-hidden="true" className="size-4" />{t('notice.closeShort')}
          </button>
        </div>
      </AlertDescription>
    </Alert>
  )
}
