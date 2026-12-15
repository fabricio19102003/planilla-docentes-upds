import { usePushOptIn } from '@/api/hooks/usePushOptIn'
import { useStudentMe } from '@/api/hooks/useStudentPortal'
import { PushOptInPanel } from '@/components/notifications/PushOptInPanel'
import { useStudentT } from '@/i18n/student/useStudentLanguage'

/** «Activar notificaciones» of the student portal, in the language of the portal. */
export function StudentPushOptIn({ className }: { className?: string }) {
  const t = useStudentT()
  const me = useStudentMe()
  const { state, busy, failure, enable } = usePushOptIn('student', me.data?.id)
  return (
    <PushOptInPanel
      state={state}
      busy={busy}
      failure={failure}
      onEnable={() => void enable()}
      className={className}
      copy={{
        title: t('push.title'),
        lead: t('push.lead'),
        enable: t('push.enable'),
        enabling: t('push.enabling'),
        active: t('push.active'),
        blocked: t('push.blocked'),
        unsupported: t('push.unsupported'),
        ios: t('push.ios'),
        unavailable: t('push.unavailable'),
        error: t('push.error'),
        notConfigured: t('push.notConfigured'),
      }}
    />
  )
}
