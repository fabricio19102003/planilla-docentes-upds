import { AlertCircle, CheckCircle, Info, Mail, MessageCircle } from 'lucide-react'
import { ConfirmActionDialog } from '@/components/shared/ConfirmActionDialog'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { TONE_TEXT } from '@/components/shared/tones'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { buildEmailConfirmSummary } from '@/lib/billingDelivery'
import { cn } from '@/lib/utils'

import { EmailSendResult } from './EmailSendResult'
import type { BillingDelivery } from './useBillingDelivery'

interface BillingDeliveryPanelProps {
  billing: BillingDelivery
  isBillingPublished: boolean
  month: number
  year: number
}

export function BillingDeliveryPanel({ billing, isBillingPublished, month, year }: BillingDeliveryPanelProps) {
  const {
    selectedTeachers,
    setSelectedTeachers,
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
  } = billing

  return (
    <>
      {isBillingPublished && selectedTeachers.size > 0 && (
        <Alert variant="info" className="items-center">
          <Mail />
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <AlertTitle className="tabular-nums">{selectedTeachers.size} docente(s) seleccionado(s)</AlertTitle>
              <AlertDescription>Elige cómo enviar la facturación a la selección</AlertDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                onClick={handlePreviewWhatsAppNotifications}
                disabled={previewBillingNotifications.isPending || confirmBillingNotifications.isPending}
                loading={previewBillingNotifications.isPending}
              >
                <MessageCircle />
                Generar vista previa WhatsApp
              </Button>
              <Button
                type="button"
                onClick={handleSendSelectedBillingEmails}
                disabled={sendBillingEmails.isPending}
                loading={sendBillingEmails.isPending}
              >
                <Mail />
                Enviar correo
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => setSelectedTeachers(new Set())}
                disabled={sendBillingEmails.isPending}
              >
                Limpiar selección
              </Button>
            </div>
          </div>
        </Alert>
      )}

      {(whatsAppReadiness.data || whatsAppReadiness.isError) && (
        <Alert variant={whatsAppReadiness.data?.ready ? 'success' : 'warning'}>
          <MessageCircle />
          <AlertDescription>
            <strong>WhatsApp oficial:</strong>{' '}
            {whatsAppReadiness.data?.ready
              ? 'listo para una vista previa; la confirmación volverá a validar la capacidad.'
              : 'no está listo para enviar. La confirmación queda bloqueada hasta que la verificación en vivo sea válida.'}
          </AlertDescription>
        </Alert>
      )}

      {whatsAppPreview && (
        <Alert variant="success">
          <MessageCircle />
          <div className="space-y-3">
            <div>
              <AlertTitle>Vista previa de WhatsApp oficial</AlertTitle>
              <AlertDescription>El resumen muestra solo teléfonos enmascarados. La confirmación usa este digest y se rechaza si cambia la preparación, la capacidad o el consentimiento.</AlertDescription>
            </div>
            <div className="grid gap-2 text-sm tabular-nums sm:grid-cols-3">
              <span>WhatsApp: {whatsAppPreview.recipients.filter(item => item.channel === 'whatsapp').length}</span>
              <span>Correo alternativo: {whatsAppPreview.recipients.filter(item => item.channel === 'email').length}</span>
              <span>Bloqueados: {whatsAppPreview.recipients.filter(item => item.channel === 'blocked').length}</span>
            </div>
            <ul className="max-h-36 divide-y overflow-y-auto rounded-lg border bg-background px-3 text-xs text-muted-foreground">
              {whatsAppPreview.recipients.map(item => (
                <li key={item.teacher_ci} className="py-1.5 tabular-nums">{item.teacher_ci} · {item.phone_masked ?? 'sin número verificado'} · {item.channel}</li>
              ))}
            </ul>
            {!hasSafeWhatsAppPreview && <p className={cn('text-sm font-medium', TONE_TEXT.warning)}>La preparación o la capacidad cambió/no está disponible. No puedes confirmar este envío.</p>}
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                onClick={handleConfirmWhatsAppNotifications}
                disabled={!hasSafeWhatsAppPreview || confirmBillingNotifications.isPending}
                loading={confirmBillingNotifications.isPending}
              >
                <CheckCircle />
                Confirmar envío
              </Button>
              <Button type="button" variant="outline" onClick={() => setWhatsAppPreview(null)} disabled={confirmBillingNotifications.isPending}>Cancelar</Button>
            </div>
          </div>
        </Alert>
      )}

      {whatsAppError && (
        <Alert variant="error">
          <AlertCircle />
          <AlertDescription>{whatsAppError}</AlertDescription>
        </Alert>
      )}

      {whatsAppBatch.data && (
        <Alert variant="info">
          <Info />
          <div className="space-y-2">
            <AlertTitle>Estado durable de WhatsApp · lote #{whatsAppBatch.data.batch_id}</AlertTitle>
            <AlertDescription>Estado: {whatsAppBatch.data.status}. {whatsAppBatch.data.jobs.length} intento(s) registrado(s).</AlertDescription>
            <div className="flex flex-wrap gap-2 text-xs">
              {Object.entries(whatsAppBatch.data.jobs.reduce<Record<string, number>>((counts, job) => {
                const label = `${job.channel}: ${job.status}`
                counts[label] = (counts[label] ?? 0) + 1
                return counts
              }, {})).map(([label, count]) => (
                <StatusBadge key={label} tone="info" className="tabular-nums">{label} · {count}</StatusBadge>
              ))}
            </div>
          </div>
        </Alert>
      )}

      <EmailSendResult
        result={emailSendResult}
        error={emailSendError}
        onCloseResult={() => setEmailSendResult(null)}
        onCloseError={() => setEmailSendError(null)}
      />

      <ConfirmActionDialog
        summary={emailConfirmOpen ? { ...buildEmailConfirmSummary({ count: selectedTeachers.size, month, year }), tone: 'default' } : null}
        pending={sendBillingEmails.isPending}
        onConfirm={confirmSendBillingEmails}
        onCancel={() => setEmailConfirmOpen(false)}
      />
    </>
  )
}
