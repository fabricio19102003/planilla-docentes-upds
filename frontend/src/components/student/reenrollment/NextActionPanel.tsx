import { Ban, CheckCircle2, CircleCheckBig, Hourglass, Info, TriangleAlert, X } from 'lucide-react'
import { useEffect, useRef, type ReactNode } from 'react'

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { useStudentT } from '@/i18n/student/useStudentLanguage'
import { requestStatusView, type RequestStatusIcon } from '../status'
import { nextAction, sentNotice, type NextActionInput, type SubmitKind } from './reenrollment-view'

const STATUS_ICONS: Record<RequestStatusIcon, typeof Hourglass> = { hourglass: Hourglass, check: CircleCheckBig, alert: TriangleAlert, ban: Ban }

interface NextActionPanelProps extends NextActionInput {
  /** Set right after a send or a save: the block says so and scrolls into view (it outlives the form remount). */
  justSent?: SubmitKind | null
  onDismissSent?: () => void
  /** The compact status line (Enviada → En revisión → Realizada). */
  children?: ReactNode
}

/**
 * The one status block of the page: the request status (same name, tone and icon as Home), where the student stands and
 * the one next step, plus the compact status line. No separate badge, success box or notice repeats it.
 */
export function NextActionPanel({ justSent = null, onDismissSent, children, ...input }: NextActionPanelProps) {
  const t = useStudentT()
  const ref = useRef<HTMLDivElement>(null)
  const action = nextAction(input, t)
  const critical = action.tone === 'error'
  const status = input.request ? requestStatusView(input.request.status, t) : null
  const StatusIcon = status ? STATUS_ICONS[status.icon] : null
  useEffect(() => {
    if (justSent) ref.current?.scrollIntoView?.({ behavior: 'smooth', block: 'center' })
  }, [justSent])
  return (
    <div ref={ref} className="rm-sent" tabIndex={-1}>
      <Alert variant={action.tone} role={critical ? 'alert' : 'status'} className={critical ? 'rm-observation rm-block' : 'rm-next rm-block'} aria-label={t('next.label')}>
        {/* With a request the status pill carries the icon; the alert's own icon would repeat it. */}
        {!status && (critical ? <TriangleAlert aria-hidden="true" /> : <Info aria-hidden="true" />)}
        <AlertTitle>
          {status && StatusIcon && (
            <span className="rm-pill rm-block-pill" data-tone={status.tone}><StatusIcon aria-hidden="true" />{status.label}</span>
          )}
          {justSent && (
            <span className="rm-block-sent"><CheckCircle2 aria-hidden="true" />{sentNotice(justSent, t)}</span>
          )}
          <span className="rm-block-title">{action.title}</span>
        </AlertTitle>
        <AlertDescription>
          {action.lead && <p className="rm-observation-message">{action.lead}</p>}
          <p>{action.body}</p>
          {action.details.length > 0 && <ul className="rm-next-list">{action.details.map((line) => <li key={line}>{line}</li>)}</ul>}
          {children}
        </AlertDescription>
        {justSent && onDismissSent && (
          <Button type="button" variant="ghost" size="sm" className="rm-sent-close" onClick={onDismissSent} aria-label={t('notice.close')}>
            <X aria-hidden="true" />
          </Button>
        )}
      </Alert>
    </div>
  )
}
