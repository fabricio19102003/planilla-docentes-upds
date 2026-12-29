import { ArrowLeft, ChevronRight, MessageSquarePlus } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'

import { fetchStudentSupportAttachment, useMarkTicketRead, useMyTicket, useMyTickets, useOpenTicket, useReplyTicket, useSupportCategories } from '@/api/hooks/useStudentSupport'
import { AnswerList } from '@/components/support/AnswerList'
import { Conversation } from '@/components/support/Conversation'
import { FilePicker } from '@/components/support/FilePicker'
import { HELP_COPY, attachmentWords, filePickerWords, fill, statusWord, type HelpCopy } from '@/i18n/student/help'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import { Textarea } from '@/components/ui/textarea'
import { useStudentLanguage } from '@/i18n/student/useStudentLanguage'
import { formatDateTimeInBolivia } from '@/lib/boliviaDates'
import {
  SUPPORT_BODY_MAX, SUPPORT_SUBJECT_MAX, activeTickets, categoryForTopic, draftProblems, ticketStatusTone,
  type SupportCategory, type TicketStatus,
} from '@/lib/support'
import { apiErrorMessage } from '@/lib/userCredentials'
import { cn } from '@/lib/utils'

const TONES = {
  info: 'bg-info/16 text-info-foreground', neutral: 'bg-muted text-foreground', warn: 'bg-warning/16 text-warning-foreground', ok: 'bg-success/16 text-success-foreground',
}

function StatusPill({ status, copy }: { status: TicketStatus; copy: HelpCopy }) {
  return <span className={cn('inline-flex shrink-0 rounded-full px-2.5 py-0.5 text-xs font-bold', TONES[ticketStatusTone(status)])}>{statusWord(copy, status)}</span>
}

function Title({ title, lead }: { title: string; lead?: string }) {
  // Moving between the views of the page moves the focus with them.
  const ref = useRef<HTMLHeadingElement>(null)
  useEffect(() => ref.current?.focus({ preventScroll: true }), [title])
  return (
    <header className="space-y-1">
      <h1 ref={ref} tabIndex={-1} className="sp-display outline-none wrap-anywhere">{title}</h1>
      {lead && <p className="sp-lead">{lead}</p>}
    </header>
  )
}

function BackButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <Button type="button" variant="ghost" size="sm" className="-ml-2 pointer-coarse:h-11" onClick={onClick}>
      <ArrowLeft aria-hidden="true" />{label}
    </Button>
  )
}

function LoadFailed({ copy, retry }: { copy: HelpCopy; retry: () => void }) {
  return (
    <Alert variant="error" role="alert">
      <AlertTitle className="flex flex-wrap items-center justify-between gap-2">
        {copy.loadError}<Button size="sm" variant="outline" onClick={retry}>{copy.retry}</Button>
      </AlertTitle>
    </Alert>
  )
}

function TicketList({ copy, onOpen, onNew }: { copy: HelpCopy; onOpen: (id: number) => void; onNew: () => void }) {
  const tickets = useMyTickets()
  const rows = activeTickets(tickets.data?.items ?? [])
  return (
    <>
      <Title title={copy.title} lead={copy.lead} />
      {tickets.data?.open_limit_reached
        ? <Alert variant="warning" role="status"><AlertDescription>{copy.limit}</AlertDescription></Alert>
        : <Button size="lg" className="w-full sm:w-auto" onClick={onNew}><MessageSquarePlus aria-hidden="true" />{copy.newTicket}</Button>}
      <section aria-label={copy.mine} className="space-y-2">
        <h2 className="text-base font-black text-foreground">{copy.mine}</h2>
        {tickets.isError && <LoadFailed copy={copy} retry={() => void tickets.refetch()} />}
        {tickets.isPending && <Skeleton className="h-24 w-full rounded-2xl" role="status" aria-label={copy.loading} />}
        {tickets.data && rows.length === 0 && <p className="rounded-2xl border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">{copy.empty}</p>}
        <ul className="list-none space-y-2 p-0">
          {rows.map((ticket) => (
            <li key={ticket.id}>
              <button type="button" onClick={() => onOpen(ticket.id)}
                className="flex w-full cursor-pointer items-center gap-3 rounded-2xl border bg-card p-4 text-left shadow-xs/5 outline-none transition-colors hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring">
                <span className="min-w-0 flex-1 space-y-1">
                  <span className="flex flex-wrap items-center gap-2">
                    <StatusPill status={ticket.status} copy={copy} />
                    <span className="text-xs text-muted-foreground">{ticket.category.name}</span>
                  </span>
                  <span className={cn('block text-base leading-snug text-foreground wrap-anywhere', ticket.unread ? 'font-black' : 'font-bold')}>{ticket.subject}</span>
                  <span className="block text-xs text-muted-foreground">{fill(copy.updated, { date: formatDateTimeInBolivia(ticket.updated_at) })}</span>
                  {ticket.unread && (
                    <span className="flex items-center gap-1.5 text-xs font-bold text-foreground"><span aria-hidden="true" className="size-2 rounded-full bg-destructive" />{copy.unread}</span>
                  )}
                </span>
                <ChevronRight aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />
              </button>
            </li>
          ))}
        </ul>
      </section>
    </>
  )
}

function WriteStep({ category, copy, onSent }: { category: SupportCategory; copy: HelpCopy; onSent: (id: number) => void }) {
  const open = useOpenTicket()
  const [subject, setSubject] = useState('')
  const [body, setBody] = useState('')
  const [files, setFiles] = useState<File[]>([])
  const [tried, setTried] = useState(false)
  const draft = { categoryId: category.id, subject, body }
  const missing = draftProblems(draft).length > 0
  return (
    <form className="space-y-4" noValidate onSubmit={(event) => {
      event.preventDefault()
      setTried(true)
      if (!missing && !open.isPending) open.mutate({ draft, files }, { onSuccess: (ticket) => onSent(ticket.id) })
    }}>
      <div className="space-y-1.5">
        <Label htmlFor="help-subject">{copy.subject}</Label>
        <Input id="help-subject" value={subject} maxLength={SUPPORT_SUBJECT_MAX} placeholder={copy.subjectPlaceholder} autoComplete="off"
          aria-invalid={(tried && !subject.trim()) || undefined} onChange={(event) => setSubject(event.target.value)} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="help-body">{copy.message}</Label>
        <Textarea id="help-body" rows={6} value={body} maxLength={SUPPORT_BODY_MAX} placeholder={copy.messagePlaceholder}
          aria-invalid={(tried && !body.trim()) || undefined} onChange={(event) => setBody(event.target.value)} />
      </div>
      <FilePicker files={files} onChange={setFiles} words={filePickerWords(copy)} disabled={open.isPending} />
      {tried && missing && <Alert variant="error" role="alert"><AlertDescription>{copy.required}</AlertDescription></Alert>}
      {open.isError && <Alert variant="error" role="alert"><AlertDescription>{apiErrorMessage(open.error, copy.sendError)}</AlertDescription></Alert>}
      <Button type="submit" size="lg" className="w-full sm:w-auto" loading={open.isPending}>{copy.send}</Button>
    </form>
  )
}

/** Three short steps: what it is about, the common answers, and the message. */
function NewTicket({ topic, copy, onClose, onSent }: { topic: string; copy: HelpCopy; onClose: () => void; onSent: (id: number) => void }) {
  const categories = useSupportCategories()
  const tickets = useMyTickets()
  const [picked, setPicked] = useState<number | null>(null)
  const [writing, setWriting] = useState(false)
  const [solved, setSolved] = useState(false)
  const [changed, setChanged] = useState(false)
  const list = categories.data ?? []
  // A contextual link arrives with its category chosen; «Volver» lets the student choose another.
  const category = list.find((item) => item.id === picked) ?? (changed ? null : categoryForTopic(list, topic))
  const step = !category ? 1 : writing || category.answers.length === 0 ? 3 : 2
  const titles = { 1: copy.stepCategory, 2: copy.stepAnswers, 3: copy.stepWrite }
  const back = () => {
    if (step === 1) return onClose()
    if (step === 3 && category!.answers.length > 0) return setWriting(false)
    setPicked(null)
    setChanged(true)
  }

  if (solved) {
    return (
      <>
        <Title title={copy.title} />
        <Alert variant="success" role="status"><AlertTitle>{copy.solvedNote}</AlertTitle></Alert>
        <BackButton label={copy.backToList} onClick={onClose} />
      </>
    )
  }
  return (
    <>
      <BackButton label={copy.back} onClick={back} />
      <p className="text-xs font-bold uppercase tracking-wide text-muted-foreground">{fill(copy.step, { n: step })}{category && ` · ${category.name}`}</p>
      <Title title={titles[step]} />
      {tickets.data?.open_limit_reached && <Alert variant="warning" role="status"><AlertDescription>{copy.limit}</AlertDescription></Alert>}
      {categories.isError && <LoadFailed copy={copy} retry={() => void categories.refetch()} />}
      {categories.isPending && <Skeleton className="h-40 w-full rounded-2xl" role="status" aria-label={copy.loading} />}
      {categories.data && step === 1 && (
        <ul className="grid list-none gap-2 p-0 sm:grid-cols-2">
          {list.map((item) => (
            <li key={item.id}>
              <button type="button" onClick={() => { setPicked(item.id); setWriting(false) }}
                className="flex min-h-14 w-full cursor-pointer items-center justify-between gap-3 rounded-2xl border bg-card px-4 py-3 text-left text-base font-bold text-foreground outline-none transition-colors hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring">
                <span className="min-w-0 wrap-anywhere">{item.name}</span>
                <ChevronRight aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {category && step === 2 && (
        <>
          <AnswerList answers={category.answers} />
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button size="lg" variant="outline" onClick={() => setSolved(true)}>{copy.solved}</Button>
            <Button size="lg" onClick={() => setWriting(true)}>{copy.stillNeed}</Button>
          </div>
        </>
      )}
      {category && step === 3 && !tickets.data?.open_limit_reached && <WriteStep key={category.id} category={category} copy={copy} onSent={onSent} />}
    </>
  )
}

function Reply({ ticketId, reopen, copy }: { ticketId: number; reopen: boolean; copy: HelpCopy }) {
  const reply = useReplyTicket(ticketId)
  const [body, setBody] = useState('')
  const [files, setFiles] = useState<File[]>([])
  const sendable = (body.trim().length > 0 || files.length > 0) && !reply.isPending
  return (
    <form className="space-y-3 rounded-2xl border bg-card p-3" onSubmit={(event) => {
      event.preventDefault()
      if (sendable) reply.mutate({ body, files }, { onSuccess: () => { setBody(''); setFiles([]) } })
    }}>
      <Label htmlFor="help-reply">{copy.reply}</Label>
      {/* Enter adds a line: a phone keyboard has no other way to write one. */}
      <Textarea id="help-reply" rows={3} value={body} maxLength={SUPPORT_BODY_MAX} onChange={(event) => setBody(event.target.value)} />
      <FilePicker files={files} onChange={setFiles} words={filePickerWords(copy)} disabled={reply.isPending} />
      {reply.isError && <Alert variant="error" role="alert"><AlertDescription>{apiErrorMessage(reply.error, copy.sendError)}</AlertDescription></Alert>}
      <Button type="submit" size="lg" className="w-full sm:w-auto" disabled={!sendable} loading={reply.isPending}>{reopen ? copy.reopenSend : copy.replySend}</Button>
    </form>
  )
}

function TicketView({ ticketId, copy, onClose, onNew }: { ticketId: number; copy: HelpCopy; onClose: () => void; onNew: () => void }) {
  const detail = useMyTicket(ticketId)
  const markRead = useMarkTicketRead(ticketId)
  const ticket = detail.data
  const unread = ticket?.unread
  const { mutate } = markRead
  useEffect(() => { if (unread) mutate() }, [unread, mutate])
  return (
    <>
      <BackButton label={copy.backToList} onClick={onClose} />
      {detail.isError && <LoadFailed copy={copy} retry={() => void detail.refetch()} />}
      {detail.isPending && <Skeleton className="h-60 w-full rounded-2xl" role="status" aria-label={copy.loading} />}
      {ticket && (
        <>
          <div className="space-y-2">
            <p className="flex flex-wrap items-center gap-2"><StatusPill status={ticket.status} copy={copy} /><span className="text-xs text-muted-foreground">{ticket.category.name}</span></p>
            <Title title={ticket.subject} />
          </div>
          <Conversation label={copy.conversation} messages={ticket.messages} viewer="student" load={fetchStudentSupportAttachment} words={attachmentWords(copy)}
            author={(message) => (message.from === 'student' ? copy.you : copy.staff)} time={formatDateTimeInBolivia} />
          {ticket.status === 'esperando' && <Alert variant="info" role="status"><AlertDescription>{copy.waiting}</AlertDescription></Alert>}
          {ticket.status === 'resuelto' && (
            <Alert variant="info" role="status"><AlertDescription>{ticket.can_reply ? copy.resolvedOpen : copy.resolvedClosed}</AlertDescription></Alert>
          )}
          {ticket.can_reply
            ? <Reply key={ticket.id} ticketId={ticket.id} reopen={ticket.can_reopen} copy={copy} />
            : <Button size="lg" className="w-full sm:w-auto" onClick={onNew}><MessageSquarePlus aria-hidden="true" />{copy.newTicket}</Button>}
        </>
      )}
    </>
  )
}

/** «Ayuda»: the student's tickets, a new one and its conversation; the view lives in the address. */
export function StudentHelpPage() {
  const { lang } = useStudentLanguage()
  const copy = HELP_COPY[lang]
  const [params, setParams] = useSearchParams()
  const ticketId = Number(params.get('ticket')) || null
  const topic = params.get('nueva')
  const toList = () => setParams({})
  const toTicket = (id: number) => setParams({ ticket: String(id) })
  const toNew = () => setParams({ nueva: '1' })
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      {ticketId !== null
        ? <TicketView key={ticketId} ticketId={ticketId} copy={copy} onClose={toList} onNew={toNew} />
        : topic !== null
          ? <NewTicket key={topic} topic={topic} copy={copy} onClose={toList} onSent={toTicket} />
          : <TicketList copy={copy} onOpen={toTicket} onNew={toNew} />}
    </div>
  )
}
