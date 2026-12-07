import { CheckCircle2, X } from 'lucide-react'
import { useEffect, useRef } from 'react'

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { sentNotice, type SubmitKind } from './reenrollment-view'

/**
 * The confirmation after sending or saving. It lives above the keyed form (the refetch remounts that one), is announced
 * as a status and scrolls into view so the student sees it even from the bottom of a long form.
 */
export function SentNotice({ kind, onDismiss }: { kind: SubmitKind; onDismiss: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const notice = sentNotice(kind)
  useEffect(() => {
    ref.current?.scrollIntoView?.({ behavior: 'smooth', block: 'center' })
  }, [kind])
  return (
    <div ref={ref} className="rm-sent" tabIndex={-1}>
      <Alert variant="success" role="status">
        <CheckCircle2 aria-hidden="true" />
        <AlertTitle>{notice.title}</AlertTitle>
        <AlertDescription>{notice.body}</AlertDescription>
        <Button type="button" variant="ghost" size="sm" className="rm-sent-close" onClick={onDismiss} aria-label="Cerrar aviso">
          <X aria-hidden="true" />
        </Button>
      </Alert>
    </div>
  )
}
