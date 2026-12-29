import { ChevronDown } from 'lucide-react'
import { useState, type FormEvent } from 'react'

import { useOptOutWhatsAppPreference, useSaveWhatsAppPreference, useWhatsAppPreference } from '@/api/hooks/useTeachers'
import { ConfirmAlertDialog } from '@/components/shared/ConfirmAlertDialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from '@/components/ui/select'
import { formatDateTimeInBolivia } from '@/lib/boliviaDates'

type ConsentSource = 'written_record' | 'verbal_record' | 'other_documented'
const CONSENT_SOURCE_ITEMS: { value: ConsentSource; label: string }[] = [
  { value: 'written_record', label: 'Registro escrito' },
  { value: 'verbal_record', label: 'Registro verbal' },
  { value: 'other_documented', label: 'Otro documento' },
]

function errorMessage(error: unknown) {
  const detail = (error as { response?: { data?: { detail?: string } } })?.response?.data?.detail
  return detail ?? 'No se pudo actualizar la preferencia de WhatsApp. Intenta nuevamente.'
}

export function WhatsAppConsentCard({ ci }: { ci: string }) {
  const preference = useWhatsAppPreference(ci)
  const savePreference = useSaveWhatsAppPreference()
  const optOut = useOptOutWhatsAppPreference()
  const [formsOpen, setFormsOpen] = useState(false)
  const [phoneE164, setPhoneE164] = useState('')
  const [consentEvidenceReference, setConsentEvidenceReference] = useState('')
  const [consentSource, setConsentSource] = useState<ConsentSource>('written_record')
  const [consentedAt, setConsentedAt] = useState('')
  const [optOutEvidenceReference, setOptOutEvidenceReference] = useState('')
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [confirmingOptOut, setConfirmingOptOut] = useState(false)
  const [optOutError, setOptOutError] = useState('')
  const busy = savePreference.isPending || optOut.isPending
  const current = preference.data
  const fieldError = error ? 'whatsapp-consent-error' : undefined

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setMessage('')
    setError('')
    try {
      await savePreference.mutateAsync({
        ci,
        data: {
          phone_e164: phoneE164,
          is_verified: true,
          consent_evidence_reference: consentEvidenceReference,
          consent_source: consentSource,
          consented_at: new Date(consentedAt).toISOString(),
        },
      })
      setPhoneE164('')
      setConsentEvidenceReference('')
      setConsentedAt('')
      savePreference.reset()
      setMessage('La preferencia de WhatsApp fue actualizada.')
    } catch (requestError) {
      setError(errorMessage(requestError))
    }
  }

  const openOptOutConfirmation = () => {
    setMessage('')
    setError('')
    setOptOutError('')
    setConfirmingOptOut(true)
  }

  const closeOptOutConfirmation = () => {
    setConfirmingOptOut(false)
    setOptOutError('')
  }

  const registerOptOut = async () => {
    setOptOutError('')
    try {
      await optOut.mutateAsync({ ci, data: { opt_out_evidence_reference: optOutEvidenceReference } })
      setOptOutEvidenceReference('')
      optOut.reset()
      setConfirmingOptOut(false)
      setMessage('La baja de WhatsApp fue registrada.')
    } catch (requestError) {
      setOptOutError(errorMessage(requestError))
    }
  }

  return (
    <section aria-label="Preferencia de WhatsApp">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Preferencia de WhatsApp</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4" aria-busy={preference.isLoading || busy}>
          {preference.isLoading ? <p role="status">Cargando preferencia…</p> : preference.error ? (
            <p role="alert" aria-live="assertive" className="text-sm text-destructive-foreground">No se pudo cargar la preferencia de WhatsApp.</p>
          ) : (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <Badge variant={current?.is_verified ? 'default' : 'secondary'}>{current?.is_verified ? 'Número verificado' : 'Número sin verificar'}</Badge>
              <Badge variant={current?.eligible ? 'default' : 'destructive'}>{current?.eligible ? 'Habilitado para envíos' : 'No habilitado para envíos'}</Badge>
              <Badge variant={current?.opted_out ? 'destructive' : 'secondary'}>{current?.opted_out ? 'Baja registrada' : 'Sin baja registrada'}</Badge>
              <span>{current?.phone_masked ?? 'Sin preferencia registrada'}</span>
              {current && <span>Revisión de consentimiento: {current.consent_revision}</span>}
              {current?.consent_source && <span>Fuente: {current.consent_source === 'written_record' ? 'Registro escrito' : current.consent_source === 'verbal_record' ? 'Registro verbal' : 'Otro documento'}</span>}
              {current?.consented_at && <span>Fecha de consentimiento: {formatDateTimeInBolivia(current.consented_at)}</span>}
            </div>
          )}
          {message && <p role="status" aria-live="polite" className="text-sm text-success-foreground">{message}</p>}
          {error && <p role="alert" aria-live="assertive" className="text-sm text-destructive-foreground">{error}</p>}

          {/* The status above is what is read every day; the forms open when a consent or a baja has to be recorded. */}
          <Collapsible open={formsOpen} onOpenChange={setFormsOpen} className="space-y-4">
          <CollapsibleTrigger render={<Button type="button" variant="outline" size="sm" />}>
            Registrar consentimiento o baja
            <ChevronDown aria-hidden="true" className={formsOpen ? 'rotate-180' : undefined} />
          </CollapsibleTrigger>
          <CollapsiblePanel className="space-y-4">
          <form className="grid gap-3 md:grid-cols-2" onSubmit={(event) => void save(event)}>
            <div className="space-y-1">
              <Label htmlFor="whatsapp-phone">Número de WhatsApp en formato internacional</Label>
              <Input id="whatsapp-phone" value={phoneE164} onChange={(event) => setPhoneE164(event.target.value)} placeholder="+59170000000" required aria-invalid={Boolean(error)} aria-describedby={fieldError ? `whatsapp-phone-help ${fieldError}` : 'whatsapp-phone-help'} />
              <p id="whatsapp-phone-help" className="text-xs text-muted-foreground">Se guarda solo mediante el registro protegido; aquí se mostrará enmascarado.</p>
            </div>
            <div className="space-y-1">
              <Label htmlFor="whatsapp-consent-evidence">Referencia de evidencia de consentimiento</Label>
              <Input id="whatsapp-consent-evidence" value={consentEvidenceReference} onChange={(event) => setConsentEvidenceReference(event.target.value)} required aria-invalid={Boolean(error)} aria-describedby={fieldError} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="whatsapp-consent-source">Fuente del consentimiento</Label>
              <Select value={consentSource} items={CONSENT_SOURCE_ITEMS} onValueChange={(value) => setConsentSource((value ?? 'written_record') as ConsentSource)}>
                <SelectTrigger id="whatsapp-consent-source" aria-invalid={Boolean(error)} aria-describedby={fieldError}><SelectValue /></SelectTrigger>
                <SelectPopup>
                  {CONSENT_SOURCE_ITEMS.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}
                </SelectPopup>
              </Select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="whatsapp-consented-at">Fecha y hora del consentimiento</Label>
              <Input id="whatsapp-consented-at" type="datetime-local" value={consentedAt} onChange={(event) => setConsentedAt(event.target.value)} required aria-invalid={Boolean(error)} aria-describedby={fieldError} />
            </div>
            {error && <p id="whatsapp-consent-error" className="sr-only">{error}</p>}
            <div className="md:col-span-2"><Button type="submit" disabled={busy}>{savePreference.isPending ? 'Guardando…' : 'Guardar consentimiento'}</Button></div>
          </form>

          {current?.exists && !current.opted_out && (
            <div className="border-t pt-4">
              <Label htmlFor="whatsapp-opt-out-evidence">Referencia de evidencia de baja</Label>
              <div className="mt-1 flex flex-wrap gap-2">
                <Input id="whatsapp-opt-out-evidence" value={optOutEvidenceReference} onChange={(event) => setOptOutEvidenceReference(event.target.value)} required aria-invalid={Boolean(error)} aria-describedby={fieldError} />
                <Button type="button" variant="outline" disabled={busy || !optOutEvidenceReference} onClick={openOptOutConfirmation}>{optOut.isPending ? 'Registrando…' : 'Registrar baja'}</Button>
              </div>
            </div>
          )}
          </CollapsiblePanel>
          </Collapsible>
        </CardContent>
      </Card>

      <ConfirmAlertDialog
        summary={
          confirmingOptOut
            ? {
                title: 'Registrar baja de WhatsApp',
                confirmLabel: 'Registrar baja',
                tone: 'destructive',
                rows: [
                  { label: 'C.I.', value: ci },
                  { label: 'WhatsApp', value: current?.phone_masked ?? 'Sin número registrado' },
                ],
                warning: optOutError || null,
                consequence: 'No recibirá avisos de facturación por WhatsApp hasta registrar un nuevo consentimiento',
              }
            : null
        }
        pending={optOut.isPending}
        onConfirm={() => void registerOptOut()}
        onCancel={closeOptOutConfirmation}
      />
    </section>
  )
}
