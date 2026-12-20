import { useEffect, useState } from 'react'

import {
  useBillingNotificationBatch,
  useConfirmBillingNotifications,
  usePreviewBillingNotifications,
  useSendBillingEmails,
  useBillingNotificationReadiness,
  type BillingNotificationPreview,
} from '@/api/hooks/useBillingPublication'
import { describeApiError } from '@/lib/apiError'

/**
 * Billing delivery of a published planilla: the teachers picked in the detail table, the e-mail send and the official
 * WhatsApp preview/confirm flow with their results. Selection is dropped while nothing is published.
 */
export function useBillingDelivery({ month, year, isBillingPublished }: { month: number; year: number; isBillingPublished: boolean }) {
  const [selectedTeachers, setSelectedTeachers] = useState<Set<string>>(() => new Set())
  const sendBillingEmails = useSendBillingEmails()
  const whatsAppReadiness = useBillingNotificationReadiness(isBillingPublished)
  const previewBillingNotifications = usePreviewBillingNotifications()
  const confirmBillingNotifications = useConfirmBillingNotifications()

  useEffect(() => {
    if (!isBillingPublished) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- Selection never outlives the published state of the period.
      setSelectedTeachers(new Set())
    }
  }, [isBillingPublished, month, year])

  const toggleTeacherSelection = (teacherCi: string) => {
    setSelectedTeachers(prev => {
      const next = new Set(prev)
      if (next.has(teacherCi)) {
        next.delete(teacherCi)
      } else {
        next.add(teacherCi)
      }
      return next
    })
  }

  const toggleAllVisibleTeachers = (visibleTeacherTotals: Array<{ teacher_ci: string }>, allVisibleTeachersSelected: boolean) => {
    setSelectedTeachers(prev => {
      const next = new Set(prev)
      if (allVisibleTeachersSelected) {
        visibleTeacherTotals.forEach(t => next.delete(t.teacher_ci))
      } else {
        visibleTeacherTotals.forEach(t => next.add(t.teacher_ci))
      }
      return next
    })
  }

  const [emailSendResult, setEmailSendResult] = useState<{ sent: number; failed: number; skipped: number; selected: number } | null>(null)
  const [emailSendError, setEmailSendError] = useState<string | null>(null)
  const [emailConfirmOpen, setEmailConfirmOpen] = useState(false)
  const [whatsAppPreview, setWhatsAppPreview] = useState<BillingNotificationPreview | null>(null)
  const [whatsAppBatchId, setWhatsAppBatchId] = useState<number | null>(null)
  const [whatsAppError, setWhatsAppError] = useState<string | null>(null)
  const whatsAppBatch = useBillingNotificationBatch(whatsAppBatchId)

  const hasSafeWhatsAppPreview = Boolean(
    whatsAppPreview?.readiness.ready
    && whatsAppPreview.readiness.capacity?.available
    && !whatsAppPreview.readiness.capacity?.exceeded,
  )

  const handlePreviewWhatsAppNotifications = () => {
    if (selectedTeachers.size === 0) return
    setWhatsAppError(null)
    setWhatsAppBatchId(null)
    previewBillingNotifications.mutate(
      { month, year, teacher_cis: Array.from(selectedTeachers) },
      {
        onSuccess: setWhatsAppPreview,
        onError: () => setWhatsAppError('No se pudo generar una vista previa segura. No se creó ningún envío.'),
      },
    )
  }

  const handleConfirmWhatsAppNotifications = () => {
    if (!whatsAppPreview || !hasSafeWhatsAppPreview) return
    confirmBillingNotifications.mutate(
      { month, year, teacher_cis: Array.from(selectedTeachers), digest: whatsAppPreview.digest },
      {
        onSuccess: ({ batch_id }) => {
          setWhatsAppBatchId(batch_id)
          setWhatsAppPreview(null)
          setSelectedTeachers(new Set())
        },
        onError: (error: unknown) => {
          const code = (error as { response?: { data?: { detail?: { code?: string } } } })?.response?.data?.detail?.code
          setWhatsAppError(
            code === 'stale_notification_plan'
              ? 'La vista previa cambió. Generá una nueva antes de confirmar.'
              : code === 'notification_capacity_exceeded'
                ? 'La capacidad actual no alcanza para este grupo. No se creó ningún envío.'
                : code === 'notification_readiness_unavailable'
                  ? 'WhatsApp no está listo para enviar. No se creó ningún envío.'
                  : 'No se pudo confirmar el envío. No se creó ningún envío.',
          )
          setWhatsAppPreview(null)
        },
      },
    )
  }

  // «Enviar correo» only opens the confirmation (count, period, channel); the send runs from the dialog.
  const handleSendSelectedBillingEmails = () => {
    if (selectedTeachers.size === 0) return
    setEmailConfirmOpen(true)
  }

  const confirmSendBillingEmails = () => {
    if (selectedTeachers.size === 0) return
    const selected = selectedTeachers.size
    setEmailSendResult(null)
    setEmailSendError(null)

    sendBillingEmails.mutate(
      { month, year, teacher_cis: Array.from(selectedTeachers) },
      {
        onSuccess: (result) => {
          setEmailSendResult({ ...result, selected })
          setEmailSendError(null)
          setSelectedTeachers(new Set())
          setEmailConfirmOpen(false)
        },
        onError: (error: unknown) => {
          setEmailSendError(describeApiError(error, 'Verificá la configuración de email e intentá nuevamente.'))
          setEmailSendResult(null)
          setEmailConfirmOpen(false)
        },
      },
    )
  }

  return {
    selectedTeachers,
    setSelectedTeachers,
    toggleTeacherSelection,
    toggleAllVisibleTeachers,
    emailSendResult,
    setEmailSendResult,
    emailSendError,
    setEmailSendError,
    emailConfirmOpen,
    setEmailConfirmOpen,
    confirmSendBillingEmails,
    whatsAppPreview,
    setWhatsAppPreview,
    whatsAppError,
    whatsAppBatch,
    whatsAppReadiness,
    previewBillingNotifications,
    confirmBillingNotifications,
    sendBillingEmails,
    hasSafeWhatsAppPreview,
    handlePreviewWhatsAppNotifications,
    handleConfirmWhatsAppNotifications,
    handleSendSelectedBillingEmails,
  }
}

export type BillingDelivery = ReturnType<typeof useBillingDelivery>
