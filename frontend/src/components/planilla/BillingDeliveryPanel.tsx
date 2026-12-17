import { AlertCircle, CheckCircle, Info, Mail, MessageCircle, X } from 'lucide-react'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { TONE_TEXT } from '@/components/shared/tones'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

import type { BillingDelivery } from './useBillingDelivery'

interface BillingDeliveryPanelProps {
  billing: BillingDelivery
  isBillingPublished: boolean
}

export function BillingDeliveryPanel({ billing, isBillingPublished }: BillingDeliveryPanelProps) {
  const {
    selectedTeachers,
    setSelectedTeachers,
    emailSendResult,
    setEmailSendResult,
    emailSendError,
    setEmailSendError,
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
              <AlertDescription>Seleccioná los docentes a quienes enviar el correo</AlertDescription>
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
            {!hasSafeWhatsAppPreview && <p className={cn('text-sm font-medium', TONE_TEXT.warning)}>La preparación o la capacidad cambió/no está disponible. No podés confirmar este envío.</p>}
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

      {/* Email send result banner */}
      {emailSendResult && (
        <Alert variant="success">
          <CheckCircle />
          <div className="flex items-start justify-between gap-3">
            <div className="flex flex-col gap-1.5">
              <AlertTitle>Correos procesados exitosamente</AlertTitle>
              <div className="flex flex-wrap gap-2">
                {emailSendResult.sent > 0 && <StatusBadge tone="success" className="tabular-nums">{emailSendResult.sent} enviado(s)</StatusBadge>}
                {emailSendResult.failed > 0 && <StatusBadge tone="destructive" className="tabular-nums">{emailSendResult.failed} fallido(s)</StatusBadge>}
                {emailSendResult.skipped > 0 && <StatusBadge tone="neutral" className="tabular-nums">{emailSendResult.skipped} omitido(s)</StatusBadge>}
              </div>
            </div>
            <Button variant="ghost" size="icon-xs" aria-label="Cerrar resultado de correos" onClick={() => setEmailSendResult(null)}>
              <X />
            </Button>
          </div>
        </Alert>
      )}
      {emailSendError && (
        <Alert variant="error">
          <AlertCircle />
          <div className="flex items-start justify-between gap-3">
            <div>
              <AlertTitle>No se pudieron enviar los correos</AlertTitle>
              <AlertDescription>Verificá la configuración de email e intentá nuevamente.</AlertDescription>
            </div>
            <Button variant="ghost" size="icon-xs" aria-label="Cerrar error de correos" onClick={() => setEmailSendError(false)}>
              <X />
            </Button>
          </div>
        </Alert>
      )}
    </>
  )
}
