import { isAxiosError } from 'axios'
import { ArrowLeft, Copy, KeyRound, LifeBuoy, RefreshCw, Send } from 'lucide-react'
import { Fragment, useCallback, useEffect, useRef, useState, type ReactNode } from 'react'

import { useAccessAnswers, useAskForHelp, useLookupByCode, useReplyByCode } from '@/api/hooks/usePublicSupport'
import { AccessCard } from '@/components/student/access/AccessCard'
import { AnswerList } from '@/components/support/AnswerList'
import { Conversation } from '@/components/support/Conversation'
import { HELP_COPY, statusWord, type HelpCopy } from '@/i18n/student/help'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { useStudentLanguage } from '@/i18n/student/useStudentLanguage'
import { formatDateTimeInBolivia } from '@/lib/boliviaDates'
import { SUPPORT_BODY_MAX, publicDraftProblems, publicErrorKind, type PublicDraft, type PublicTicket } from '@/lib/support'
import { apiErrorMessage } from '@/lib/userCredentials'
import '@/styles/student/access.css'

type View = { name: 'start' } | { name: 'code'; code: string } | { name: 'lookup'; code: string }

/** The API words its limit in Spanish; anything else is said by the screen. */
function errorText(error: unknown, copy: HelpCopy, wrongCode?: string): string {
  const kind = publicErrorKind(isAxiosError(error) ? error.response?.status : undefined)
  if (kind === 'failed') return copy.sendError
  return apiErrorMessage(error, wrongCode ?? copy.sendError)
}

function Failure({ children }: { children: ReactNode }) {
  return <Alert variant="error" role="alert"><AlertDescription className="font-bold text-(--sp-bad)">{children}</AlertDescription></Alert>
}

function AskForm({ copy, onCode }: { copy: HelpCopy; onCode: (code: string) => void }) {
  const ask = useAskForHelp()
  const [draft, setDraft] = useState<PublicDraft>({ document: '', name: '', contact: '', body: '', website: '' })
  const [tried, setTried] = useState(false)
  const problems = publicDraftProblems(draft)
  const field = (key: keyof PublicDraft) => ({
    value: draft[key],
    'aria-invalid': (tried && (problems as string[]).includes(key)) || undefined,
    onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setDraft((current) => ({ ...current, [key]: event.target.value })),
  })
  return (
    <form className="sa-form" noValidate onSubmit={(event) => {
      event.preventDefault()
      setTried(true)
      if (problems.length === 0 && !ask.isPending) ask.mutate(draft, { onSuccess: ({ code }) => onCode(code) })
    }}>
      <h2 className="text-lg font-black text-(--sp-ink)">{copy.formTitle}</h2>
      <div className="space-y-1.5">
        <Label htmlFor="ask-document" className="sa-label">{copy.document}</Label>
        <Input id="ask-document" size="lg" autoComplete="off" maxLength={30} {...field('document')} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="ask-name" className="sa-label">{copy.name}</Label>
        <Input id="ask-name" size="lg" autoComplete="name" maxLength={120} {...field('name')} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="ask-contact" className="sa-label">{copy.contact}</Label>
        <Input id="ask-contact" size="lg" autoComplete="tel" maxLength={120} {...field('contact')} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="ask-body" className="sa-label">{copy.whatHappens}</Label>
        <Textarea id="ask-body" rows={4} maxLength={SUPPORT_BODY_MAX} aria-describedby="ask-body-hint" {...field('body')} />
        <p id="ask-body-hint" className="text-xs font-semibold text-(--sp-mute)">{copy.noFiles}</p>
      </div>
      {/* Honeypot: out of sight and of the keyboard; only a bot fills it. */}
      <div aria-hidden="true" className="absolute -left-[9999px] size-px overflow-hidden">
        <label htmlFor="ask-website">Website</label>
        <input id="ask-website" name="website" tabIndex={-1} autoComplete="off" {...field('website')} />
      </div>
      {tried && problems.length > 0 && <Failure>{copy.publicRequired}</Failure>}
      {ask.isError && <Failure>{errorText(ask.error, copy)}</Failure>}
      <Button type="submit" size="lg" className="sa-submit w-full" loading={ask.isPending}><Send aria-hidden="true" />{copy.publicSend}</Button>
    </form>
  )
}

const GUARD = 'supportCodeGuard'

/** While the code is on screen, «Atrás», reload and close must not lose it: «Atrás» lands on a copy of this same
 * entry and only warns. Heard in the capture phase, before the router moves. Returns how to leave. */
function useKeepOnScreen(onBack: () => void) {
  useEffect(() => {
    const push = () => window.history.pushState({ ...window.history.state, [GUARD]: true }, '')
    const back = (event: PopStateEvent) => {
      event.stopImmediatePropagation()
      push()
      onBack()
    }
    const unload = (event: BeforeUnloadEvent) => event.preventDefault()
    if (!window.history.state?.[GUARD]) push()
    window.addEventListener('popstate', back, true)
    window.addEventListener('beforeunload', unload)
    return () => {
      window.removeEventListener('popstate', back, true)
      window.removeEventListener('beforeunload', unload)
    }
  }, [onBack])
  return () => { if (window.history.state?.[GUARD]) window.history.back() }
}

/** The code is shown once: it is kept nowhere in the browser, which may be shared. */
function CodeShown({ code, copy, onDone }: { code: string; copy: HelpCopy; onDone: () => void }) {
  const [copied, setCopied] = useState<boolean | null>(null)
  const ref = useRef<HTMLParagraphElement>(null)
  useEffect(() => ref.current?.focus(), [])
  const [warned, setWarned] = useState(false)
  const warn = useCallback(() => setWarned(true), [])
  const leave = useKeepOnScreen(warn)
  const copyCode = () => (navigator.clipboard?.writeText(code) ?? Promise.reject(new Error('no clipboard')))
    .then(() => setCopied(true), () => setCopied(false))
  return (
    <div className="sa-form">
      <Alert variant="warning" role="note"><AlertDescription className="font-bold text-(--sp-ink)">{copy.codeWarning}</AlertDescription></Alert>
      <p ref={ref} tabIndex={-1} aria-label={`${copy.code}: ${code}`}
        className="select-all rounded-2xl border-2 border-dashed border-(--sp-violet-text) bg-(--sp-tint) px-3 py-5 text-center font-mono text-2xl font-black tracking-wider text-(--sp-ink) outline-none wrap-anywhere">
        {/* A line breaks only between groups: a group cut in two is copied wrong. */}
        {code.split('-').map((group, index, groups) => (
          <Fragment key={index}><span className="whitespace-nowrap">{index < groups.length - 1 ? `${group}-` : group}</span><wbr /></Fragment>
        ))}
      </p>
      {warned && <Failure>{copy.codeLeave}</Failure>}
      <Button type="button" size="lg" variant="outline" className="sa-submit w-full" onClick={() => void copyCode()}><Copy aria-hidden="true" />{copy.copy}</Button>
      <p role="status" className="min-h-5 text-center text-sm font-bold text-(--sp-ink-2)">{copied === true ? copy.copied : copied === false ? copy.copyFailed : ''}</p>
      <Button type="button" size="lg" className="sa-submit w-full" onClick={() => { leave(); onDone() }}>{copy.codeDone}</Button>
    </div>
  )
}

function Lookup({ initial, copy }: { initial: string; copy: HelpCopy }) {
  const lookup = useLookupByCode()
  const reply = useReplyByCode()
  const [code, setCode] = useState(initial)
  const [asked, setAsked] = useState('')
  const [body, setBody] = useState('')
  // Kept apart from the requests: a refused refresh must not take away what is on screen.
  const [ticket, setTicket] = useState<PublicTicket | null>(null)
  const read = (value: string) => {
    reply.reset()
    setAsked(value)
    lookup.mutate(value, { onSuccess: setTicket })
  }

  if (!ticket) {
    return (
      <form className="sa-form" onSubmit={(event) => { event.preventDefault(); if (code.trim()) read(code.trim()) }}>
        <div className="space-y-1.5">
          <Label htmlFor="lookup-code" className="sa-label">{copy.codeLabel}</Label>
          <Input id="lookup-code" size="lg" autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={80}
            value={code} onChange={(event) => setCode(event.target.value)} />
        </div>
        {lookup.isError && <Failure>{errorText(lookup.error, copy)}</Failure>}
        <Button type="submit" size="lg" className="sa-submit w-full" loading={lookup.isPending} disabled={!code.trim()}><KeyRound aria-hidden="true" />{copy.lookup}</Button>
      </form>
    )
  }
  return (
    <div className="sa-form">
      <p role="status" className="flex flex-wrap items-center justify-between gap-2">
        <span className="rounded-full bg-(--sp-tint) px-3 py-1 text-sm font-black text-(--sp-ink)">{statusWord(copy, ticket.status)}</span>
        <Button type="button" variant="ghost" size="sm" className="pointer-coarse:h-11" loading={lookup.isPending} onClick={() => read(asked)}><RefreshCw aria-hidden="true" />{copy.refresh}</Button>
      </p>
      <Conversation label={copy.conversation} messages={ticket.messages} viewer="student"
        author={(message) => (message.from === 'student' ? copy.you : copy.staff)} time={formatDateTimeInBolivia} />
      {lookup.isError && <Failure>{errorText(lookup.error, copy)}</Failure>}
      {!ticket.messages.some((message) => message.from === 'staff') && <p className="sa-hint">{copy.noAnswerYet}</p>}
      {ticket.can_reply ? (
        <form className="space-y-3" onSubmit={(event) => {
          event.preventDefault()
          if (body.trim() && !reply.isPending) {
            reply.mutate({ code: asked, body: body.trim() }, { onSuccess: (next) => { setTicket(next); setBody('') } })
          }
        }}>
          <div className="space-y-1.5">
            <Label htmlFor="lookup-reply" className="sa-label">{copy.reply}</Label>
            <Textarea id="lookup-reply" rows={3} maxLength={SUPPORT_BODY_MAX} value={body} onChange={(event) => setBody(event.target.value)} />
          </div>
          {reply.isError && <Failure>{errorText(reply.error, copy)}</Failure>}
          <Button type="submit" size="lg" className="sa-submit w-full" loading={reply.isPending} disabled={!body.trim()}><Send aria-hidden="true" />{copy.replySend}</Button>
        </form>
      ) : <p className="sa-hint">{copy.publicClosed}</p>}
      <Button type="button" variant="ghost" onClick={() => { setTicket(null); lookup.reset(); reply.reset(); setCode('') }}>{copy.otherCode}</Button>
    </div>
  )
}

/** «No puedo entrar»: the access answers, a message to Registro and, with its code, the replies. */
export function LoginHelp({ birthDateAccess, onClose }: { birthDateAccess: boolean; onClose: () => void }) {
  const { lang, t } = useStudentLanguage()
  const copy = HELP_COPY[lang]
  const answers = useAccessAnswers(lang)
  const [view, setView] = useState<View>({ name: 'start' })
  const title = view.name === 'start' ? t('login.cantEnter') : view.name === 'code' ? copy.codeTitle : copy.lookupTitle
  const list = [
    ...(birthDateAccess ? [{ id: 0, question: t('login.password'), answer: t('login.birthHint') }] : []),
    ...(answers.data ?? []),
  ]
  return (
    <AccessCard icon={<LifeBuoy />} eyebrow={t('login.eyebrow')} title={title} lead={view.name === 'start' ? copy.loginLead : ''}>
      {view.name === 'start' && (
        <div className="sa-form">
          <Button type="button" variant="outline" size="lg" className="sa-submit w-full" onClick={() => setView({ name: 'lookup', code: '' })}>
            <KeyRound aria-hidden="true" />{copy.haveCode}
          </Button>
          {list.length > 0 && (
            <section aria-label={copy.stepAnswers} className="space-y-2">
              <h2 className="text-lg font-black text-(--sp-ink)">{copy.stepAnswers}</h2>
              <AnswerList answers={list} />
            </section>
          )}
          <AskForm copy={copy} onCode={(code) => setView({ name: 'code', code })} />
        </div>
      )}
      {view.name === 'code' && <CodeShown code={view.code} copy={copy} onDone={() => setView({ name: 'start' })} />}
      {view.name === 'lookup' && <Lookup initial={view.code} copy={copy} />}
      <Button type="button" variant="ghost" onClick={view.name === 'lookup' ? () => setView({ name: 'start' }) : onClose}
        className={view.name === 'code' ? 'hidden' : undefined}>
        <ArrowLeft aria-hidden="true" />{view.name === 'lookup' ? copy.back : copy.backToLogin}
      </Button>
    </AccessCard>
  )
}
