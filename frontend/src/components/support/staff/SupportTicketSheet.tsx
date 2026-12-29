import { ArrowUpRight, History, LockKeyhole, MessagesSquare, Phone, StickyNote, UserRound } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'

import {
  fetchStaffSupportAttachment, useAddTicketNote, useAnswerTicket, useAssignTicket, useConfirmIdentity, useResetAccess, useSupportTicket,
} from '@/api/hooks/useSupport'
import { AssigneeControl, NoteForm, SectionCard, SectionHeader } from '@/components/reenrollment/TicketParts'
import { ConfirmAlertDialog } from '@/components/shared/ConfirmAlertDialog'
import { useTakenFrom } from '@/components/shared/useTakenFrom'
import { Conversation } from '@/components/support/Conversation'
import { FilePicker } from '@/components/support/FilePicker'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { Sheet, SheetDescription, SheetHeader, SheetPanel, SheetPopup, SheetTitle } from '@/components/ui/sheet'
import { Textarea } from '@/components/ui/textarea'
import { formatImportTime, type SheetTone } from '@/lib/reenrollmentState'
import { SUPPORT_BODY_MAX } from '@/lib/support'
import { STATUS_LABELS, eventText, identityState, requesterOf, type StaffTicket, type TicketEntry } from '@/lib/supportStaff'
import { apiErrorMessage } from '@/lib/userCredentials'

const FILE_WORDS = {
  add: 'Adjuntar', hint: 'Hasta 3 archivos PDF o imagen, 10 MB cada uno.', list: 'Archivos por enviar',
  remove: (name: string) => `Quitar ${name}`,
}
const IDENTITY_LABEL = 'Confirmé su identidad llamando al teléfono registrado'

function Section({ title, icon, tone = 'neutral', children }: {
  title: string; icon: React.ComponentProps<typeof SectionHeader>['icon']; tone?: SheetTone; children: ReactNode
}) {
  return (
    <section aria-label={title} className="overflow-hidden rounded-xl border bg-card shadow-xs/5">
      <SectionHeader icon={icon} title={title} tone={tone} />
      <SectionCard>{children}</SectionCard>
    </section>
  )
}

function RecordLink({ id, children }: { id: number; children: ReactNode }) {
  return (
    <Link to={`/students/${id}`} className="inline-flex items-center gap-1 text-sm font-medium text-foreground underline underline-offset-4">
      {children}<ArrowUpRight aria-hidden="true" className="size-3.5" />
    </Link>
  )
}

/** What the person of a public ticket wrote, and how to prove who they are before giving back the access. */
function Identity({ ticket }: { ticket: StaffTicket }) {
  const confirm = useConfirmIdentity()
  const reset = useResetAccess()
  const [asking, setAsking] = useState(false)
  const state = identityState(ticket)
  const student = ticket.student
  const written = ticket.public
  return (
    <>
      <Section title="Lo que escribió la persona" icon={UserRound} tone="warning">
        <Badge variant="warning">Sin verificar</Badge>
        <dl className="grid gap-2 text-sm sm:grid-cols-2">
          <div><dt className="text-muted-foreground">Nombre</dt><dd className="font-medium wrap-anywhere">{written?.name ?? '—'}</dd></div>
          <div><dt className="text-muted-foreground">Documento</dt><dd className="font-medium wrap-anywhere">{written?.document_number ?? '—'}</dd></div>
          <div className="sm:col-span-2"><dt className="text-muted-foreground">Contacto que dejó (no lo uses para verificar)</dt><dd className="font-medium wrap-anywhere">{written?.contact || 'No dejó ninguno'}</dd></div>
        </dl>
      </Section>
      <Section title="Identidad y acceso" icon={LockKeyhole} tone="info">
        {!student && <p className="text-sm text-foreground">Ese documento no pertenece a ningún estudiante. No se puede restablecer ningún acceso desde aquí.</p>}
        {student && (
          <>
            <p className="text-sm text-foreground">El documento pertenece a <strong className="wrap-anywhere">{student.full_name}</strong> (documento registrado: <strong className="tabular-nums wrap-anywhere">{student.document_number}</strong>).</p>
            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-info/40 bg-info/8 px-3 py-2">
              <Phone aria-hidden="true" className="size-4 shrink-0" />
              <span className="text-sm text-muted-foreground">Teléfono registrado, el que hay que llamar:</span>
              {student.phone ? <a href={`tel:${student.phone}`} className="text-base font-bold tabular-nums underline underline-offset-4">{student.phone}</a>
                : <span className="text-sm font-semibold">sin teléfono en la ficha</span>}
            </div>
          </>
        )}
        {state === 'never_entered' && <p className="text-sm font-medium text-foreground">Nunca ingresó al portal: su primera contraseña es su fecha de nacimiento. Si la fecha está mal, corrígela en su ficha.</p>}
        {state === 'disabled' && <p className="text-sm font-medium text-foreground">La cuenta está deshabilitada: no se puede restablecer el acceso desde aquí. Revísala en su ficha.</p>}
        {state === 'no_phone' && <p className="text-sm font-medium text-foreground">Sin teléfono registrado no se puede confirmar la identidad desde aquí.</p>}
        {state === 'resolved' && <p className="text-sm font-medium text-foreground">La consulta está resuelta: la confirmación de identidad ya no sirve. Si la persona vuelve a escribir, llámala de nuevo.</p>}
        {reset.isSuccess && <Alert variant="success" role="status"><AlertTitle>Acceso restablecido: entra con su fecha de nacimiento.</AlertTitle></Alert>}
        {(state === 'to_confirm' || state === 'confirmed') && (
          <p className="text-sm text-muted-foreground">La confirmación sirve para un solo restablecimiento y vence a las 24 horas.
            {state === 'to_confirm' && ticket.events.some((event) => event.kind === 'access_reset') && ' El acceso ya se restableció una vez: para hacerlo de nuevo, vuelve a llamar.'}</p>
        )}
        {state === 'to_confirm' && (
          <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2 text-sm font-medium">
            <Checkbox checked={confirm.isPending} disabled={confirm.isPending} onCheckedChange={(checked) => { if (checked) confirm.mutate(ticket.id) }} />
            {IDENTITY_LABEL}
          </label>
        )}
        {state === 'confirmed' && ticket.identity_confirmed && (
          <>
            <p className="text-sm text-foreground">✓ Identidad confirmada por {ticket.identity_confirmed.by} el {formatImportTime(ticket.identity_confirmed.at)}.</p>
            <Button type="button" variant="outline" disabled={reset.isPending} onClick={() => { reset.reset(); setAsking(true) }}>Restablecer acceso</Button>
          </>
        )}
        {student && <RecordLink id={student.id}>Ver su ficha</RecordLink>}
        {(confirm.isError || reset.isError) && (
          <Alert variant="error" role="alert"><AlertTitle>{apiErrorMessage(confirm.error ?? reset.error, 'No se pudo completar.')}</AlertTitle></Alert>
        )}
        <ConfirmAlertDialog
          summary={asking && student ? {
            title: 'Restablecer el acceso con la fecha de nacimiento',
            rows: [{ label: 'Estudiante', value: student.full_name }, { label: 'Documento', value: student.document_number }],
            consequence: 'Volverá a entrar con su fecha de nacimiento y se cierran sus sesiones abiertas.',
            confirmLabel: 'Restablecer acceso',
          } : null}
          pending={reset.isPending}
          onConfirm={() => reset.mutate(ticket.id, { onSettled: () => setAsking(false) })}
          onCancel={() => setAsking(false)}
        />
      </Section>
    </>
  )
}

function Answer({ ticket }: { ticket: StaffTicket }) {
  const answer = useAnswerTicket()
  const taken = useTakenFrom()
  const [body, setBody] = useState('')
  const [files, setFiles] = useState<File[]>([])
  // Whoever asked without a session receives text only.
  const attaches = ticket.source === 'portal'
  const sendable = (body.trim().length > 0 || files.length > 0) && !answer.isPending
  const send = (resolve: boolean) => {
    if (!sendable) return
    answer.mutate({ id: ticket.id, body, files, resolve, lastMessageId: ticket.messages.at(-1)?.id ?? 0 }, {
      onSuccess: () => { taken.tell(ticket.assignee); setBody(''); setFiles([]) },
    })
  }
  return (
    <form className="space-y-3 border-t pt-3" onSubmit={(event) => { event.preventDefault(); send(false) }}>
      <div className="space-y-1.5">
        <Label htmlFor="support-answer">Respuesta para el estudiante</Label>
        <Textarea id="support-answer" rows={4} value={body} maxLength={SUPPORT_BODY_MAX} aria-describedby="support-answer-hint"
          onChange={(event) => { answer.reset(); setBody(event.target.value) }} />
        <p id="support-answer-hint" className="text-xs text-muted-foreground">La lee quien escribió. Las notas internas van aparte.</p>
      </div>
      {attaches && <FilePicker files={files} onChange={setFiles} words={FILE_WORDS} disabled={answer.isPending} />}
      {answer.isError && <Alert variant="error" role="alert"><AlertTitle>{apiErrorMessage(answer.error, 'No se pudo enviar la respuesta.')}</AlertTitle></Alert>}
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="outline" disabled={!sendable} onClick={() => send(true)}>Responder y resolver</Button>
        <Button type="submit" disabled={!sendable} loading={answer.isPending}>Responder</Button>
      </div>
    </form>
  )
}

function Entries({ label, entries, empty, text }: {
  label: string; entries: TicketEntry[]; empty: string; text: (entry: TicketEntry) => string | null
}) {
  if (entries.length === 0) return <p className="text-sm text-muted-foreground">{empty}</p>
  return (
    <ul aria-label={label} className="list-none divide-y rounded-lg border p-0">
      {entries.map((entry) => (
        <li key={entry.id} className="px-3 py-2">
          <p className="whitespace-pre-wrap text-sm text-foreground wrap-anywhere">{text(entry)}</p>
          <p className="text-xs text-muted-foreground">{formatImportTime(entry.created_at)}{entry.actor_name && ` · ${entry.actor_name}`}</p>
        </li>
      ))}
    </ul>
  )
}

function Body({ ticket }: { ticket: StaffTicket }) {
  const assign = useAssignTicket()
  const note = useAddTicketNote()
  const who = requesterOf(ticket)
  return (
    <>
      <AssigneeControl selectId="support-ticket-assignee" assignee={ticket.assignee} pending={assign.isPending} error={assign.error}
        onAssign={(userId) => assign.mutate({ id: ticket.id, userId, ...(userId === null ? {} : { expectedUserId: ticket.assignee?.id ?? null }) })} />
      {ticket.source === 'public' ? <Identity ticket={ticket} /> : ticket.student && (
        <Section title="Estudiante" icon={UserRound} tone="info">
          <p className="text-sm font-semibold text-foreground wrap-anywhere">{ticket.student.full_name} · {ticket.student.document_number}</p>
          {ticket.student.phone && <p className="text-sm text-muted-foreground">Teléfono: {ticket.student.phone}</p>}
          <RecordLink id={ticket.student.id}>Ver su ficha</RecordLink>
        </Section>
      )}
      <Section title="Conversación" icon={MessagesSquare}>
        <Conversation label="Mensajes del ticket" messages={ticket.messages} viewer="staff" load={fetchStaffSupportAttachment} time={formatImportTime}
          author={(message) => (message.from === 'staff' ? message.author_name || 'Registro' : who.name)} />
        <Answer ticket={ticket} />
      </Section>
      <Section title="Notas internas (no las ve el estudiante)" icon={StickyNote} tone="warning">
        <Entries label="Notas internas" entries={ticket.notes} empty="Sin notas." text={(entry) => entry.message} />
        <NoteForm id="support-note" pending={note.isPending} error={note.error}
          onAdd={(message, done) => note.mutate({ id: ticket.id, message }, { onSuccess: done })} />
      </Section>
      <Section title="Historial" icon={History}>
        <Entries label="Historial" entries={ticket.events} empty="Sin movimientos." text={eventText} />
      </Section>
    </>
  )
}

export function SupportTicketSheet({ ticketId, onClose }: { ticketId: number | null; onClose: () => void }) {
  const detail = useSupportTicket(ticketId)
  const ticket = detail.data
  return (
    <Sheet open={ticketId !== null} onOpenChange={(open) => { if (!open) onClose() }}>
      <SheetPopup className="sm:max-w-2xl">
        <SheetHeader className="shrink-0 gap-2 border-b">
          <div className="flex flex-wrap items-center gap-2 pr-10">
            {ticket && <Badge variant="outline">{STATUS_LABELS[ticket.status]}</Badge>}
            {ticket && <span className="rounded-md border px-1.5 py-0.5 font-mono text-xs font-bold text-foreground">#{ticket.id}</span>}
            {ticket?.source === 'public' && <Badge variant="warning">Sin verificar</Badge>}
          </div>
          <SheetTitle className="text-xl font-extrabold leading-tight wrap-anywhere">{ticket ? ticket.subject : 'Ticket de soporte'}</SheetTitle>
          <SheetDescription className="font-medium text-foreground/75">
            {ticket && <>{ticket.category.name} · abierto el {formatImportTime(ticket.created_at)}</>}
          </SheetDescription>
        </SheetHeader>
        <SheetPanel className="space-y-4 bg-muted/30">
          {detail.isError && <Alert variant="error"><AlertDescription>{apiErrorMessage(detail.error, 'No se pudo cargar el ticket.')}</AlertDescription></Alert>}
          {!ticket && !detail.isError && <p role="status" className="text-sm text-muted-foreground">Cargando ticket…</p>}
          {ticket && <Body key={ticket.id} ticket={ticket} />}
        </SheetPanel>
      </SheetPopup>
    </Sheet>
  )
}
