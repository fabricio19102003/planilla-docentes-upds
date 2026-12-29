import { Dialog } from '@base-ui/react/dialog'
import { BookOpen, Check, ChevronLeft, Upload, X } from 'lucide-react'
import { useEffect, useId, useRef, useState, type RefObject } from 'react'

import type { StudentSubmissions } from '@/api/hooks/useStudentMigrationSubmissions'
import { StudentConfirmDialog } from '@/components/student/StudentConfirmDialog'
import { Button } from '@/components/ui/button'
import { RichText } from '@/i18n/student/RichText'
import type { MessageKey } from '@/i18n/student/core'
import { useStudentT } from '@/i18n/student/useStudentLanguage'
import { documentDraft, type DocumentDraft } from '@/lib/documentDraft'
import {
  flowHint, flowSteps, missingSides, shownStep, type FlowState, type Side, type StepId,
} from '@/lib/documentFlow'
import { ALTERNATIVE_CARDS } from '@/lib/migrationSubmissions'
import { sideOfError, type DocumentKind } from '@/lib/studentDocument'
import '@/styles/student/document-flow.css'
import { AlternativePicker } from './AlternativePicker'
import { SideBody, SideButtons, SideStrip } from './DropZone'
import { countKey, sideName } from './sideCopy'
import { ActCard, LegalText } from './UploadTerms'

const STEP_NAMES: Record<Exclude<StepId, Side>, MessageKey> = {
  doc: 'docflow.step.doc', read: 'docflow.step.read', consent: 'docflow.step.consent', declaration: 'docflow.step.declaration', review: 'docflow.step.review',
}

interface DocumentFlowProps {
  open: boolean
  /** The step the history asks for. */
  step: StepId
  /** History entries of this flow; with more than one, «Atrás» has somewhere to go. */
  depth: number
  kind: DocumentKind
  alternatives: StudentSubmissions['alternatives']
  state: FlowState
  draft: DocumentDraft
  onGo: (step: StepId) => void
  onBack: () => void
  onClose: () => void
  onSend: () => void
  /** Where the focus goes when the flow closes. */
  finalFocus: () => HTMLElement | boolean
}

/** The guided upload on the whole screen: one thing per step, from the document to the send (C20, C21). */
export function DocumentFlow({ open, step, depth, kind, alternatives, state, draft, onGo, onBack, onClose, onSend, finalFocus }: DocumentFlowProps) {
  const t = useStudentT()
  const hintId = useId()
  const headingRef = useRef<HTMLHeadingElement>(null)
  const bodyRef = useRef<HTMLDivElement>(null)
  const nextRef = useRef<HTMLButtonElement>(null)
  const [message, setMessage] = useState('')
  const [asking, setAsking] = useState(false)
  if (!open && asking) setAsking(false)

  const { sides } = state
  const steps = flowSteps(kind, sides)
  // While sending there is nothing to change, wherever the back button lands.
  const shown = draft.sending ? 'review' : shownStep(step, state)
  const number = steps.indexOf(shown) + 1
  const stepName = (id: StepId) => (id === 'front' || id === 'back'
    ? t(sides === null ? 'docflow.step.sides' : sideName(id, sides))
    : t(STEP_NAMES[id]))
  const stepDone = (id: StepId) => (id === 'doc' ? state.alternative !== null
    : id === 'front' || id === 'back' ? state.files[id] : (id === 'consent' && state.consent) || (id === 'declaration' && state.declaration))
  const refusedSide = sides === 2 ? sideOfError(draft.failure) : null
  const serverError = refusedSide ? { side: refusedSide, message: draft.failure! } : null
  const hint = flowHint(state)
  const chosen = state.alternative && state.alternative !== 'cedula_identidad' ? t(ALTERNATIVE_CARDS[state.alternative].title)
    : kind === 'cedula' ? t('mig.alt.cedula_identidad.label') : t('docflow.review.none')

  useEffect(() => {
    if (!open) return undefined
    if (bodyRef.current) bodyRef.current.scrollTop = 0
    // A frame later: the dialog's own focus handling runs first when the pressed button leaves the screen.
    const frame = requestAnimationFrame(() => headingRef.current?.focus({ preventScroll: true }))
    return () => cancelAnimationFrame(frame)
  }, [open, shown])

  const takeFile = (side: Side, file: File) => {
    documentDraft.setFile(side, file)
    const files = documentDraft.get().files
    setMessage(t('docflow.announce.ready', { side: t(sideName(side, sides)), count: t(countKey(sides, files)) }))
    requestAnimationFrame(() => nextRef.current?.focus({ preventScroll: true }))
  }
  const accept = (act: 'consent' | 'declaration', value: boolean) => {
    documentDraft.accept(act, value)
    setMessage(t(value ? 'docflow.accepted' : 'docflow.announce.unaccepted'))
  }
  const requestClose = () => {
    if (!draft.sending && (draft.files.front || draft.files.back)) setAsking(true)
    else onClose()
  }

  const next = (label: MessageKey, target: StepId, why: MessageKey | null = null) => (
    <>
      <Button ref={nextRef} type="button" className="df-btn" disabled={why !== null} aria-describedby={why ? hintId : undefined} onClick={() => onGo(target)}>
        {t(label)}
      </Button>
      {why && <p id={hintId} className="df-hint">{t(why)}</p>}
    </>
  )

  let body
  let footer
  if (shown === 'doc') {
    body = (
      <>
        <h2 ref={headingRef} tabIndex={-1}>{t('alt.legend')}</h2>
        <p className="df-lead"><RichText text={t('docflow.doc.lead')} /></p>
        <AlternativePicker alternatives={alternatives} value={draft.alternative} onChange={documentDraft.choose} />
      </>
    )
    footer = next('docflow.continue', 'front', state.alternative ? null : 'msc.pickFirst')
  } else if (shown === 'front' || shown === 'back') {
    const missing = missingSides(state)
    const sideProps = { side: shown, sides, draft, onFile: takeFile, onProblem: documentDraft.refuse }
    body = <SideBody {...sideProps} kind={kind} serverError={serverError} onGo={onGo} headingRef={headingRef} />
    footer = state.files[shown] ? (
      <>
        {next(sides !== 2 || missing.length === 0 ? 'docflow.continue' : missing[0] === 'front' ? 'docflow.next.front' : 'docflow.next.back',
          missing[0] ?? (state.consent && state.declaration ? 'review' : 'read'))}
        <SideButtons {...sideProps} />
      </>
    ) : <SideButtons {...sideProps} />
  } else if (shown === 'read') {
    body = (
      <>
        <h2 ref={headingRef} tabIndex={-1}>{t('docflow.read.title')}</h2>
        <p className="df-lead">{t('docflow.read.lead')}</p>
        <LegalText kind={kind} />
      </>
    )
    footer = next('docflow.read.next', 'consent')
  } else if (shown === 'consent' || shown === 'declaration') {
    const first = shown === 'consent'
    body = (
      <>
        <p className="df-legend">{t('docflow.accept.count', { n: first ? 1 : 2 })}</p>
        <h2 ref={headingRef} tabIndex={-1}>{t(first ? 'docflow.consent.title' : 'docflow.declaration.title')}</h2>
        <ActCard kind={kind} act={shown} accepted={state[shown]} onChange={(value) => accept(shown, value)} disabled={draft.sending} />
        <button type="button" className="df-link" onClick={() => onGo('read')}><BookOpen aria-hidden="true" />{t('msc.terms.open')}</button>
      </>
    )
    footer = first
      ? next('docflow.consent.next', 'declaration', state.consent ? null : 'msc.acceptConsent')
      : next('docflow.declaration.next', 'review', state.declaration ? null : 'msc.acceptDeclaration')
  } else {
    const rows: { label: MessageKey; value: string; to: StepId | null; ok: boolean }[] = [
      { label: 'docflow.review.document', value: chosen, to: kind === 'cedula' ? null : 'doc', ok: state.alternative !== null },
      ...(['consent', 'declaration'] as const).map((act) => ({
        label: STEP_NAMES[act], value: t(state[act] ? 'docflow.accepted' : 'docflow.pending'), to: act, ok: state[act],
      })),
    ]
    body = (
      <>
        <h2 ref={headingRef} tabIndex={-1}>{t('docflow.step.review')}</h2>
        <SideStrip sides={sides} draft={draft} serverSide={refusedSide} onGo={(side) => { if (!draft.sending) onGo(side) }} />
        {rows.map((row) => (
          <div key={row.label} className="df-row">
            <span><b>{t(row.label)}</b><span className={row.ok ? 'df-ready' : 'df-miss'}>{row.value}</span></span>
            {row.to && !draft.sending && (
              <button type="button" className="df-link" onClick={() => onGo(row.to!)}>
                {t(row.ok ? 'docflow.see' : 'docflow.go')}<span className="sr-only">: {t(row.label)}</span>
              </button>
            )}
          </div>
        ))}
        {draft.failure && <p className="df-err" role="alert">{draft.failure}</p>}
      </>
    )
    const sendingText = draft.percent === null ? t('docflow.sending.unknown') : t('docflow.sending', { percent: draft.percent })
    footer = draft.sending ? (
      <div>
        <p className="df-sending">{sendingText}</p>
        <div className="df-progress" role="progressbar" aria-label={t('docflow.progressbar')} aria-valuemin={0} aria-valuemax={100} aria-valuenow={draft.percent ?? undefined}>
          <i style={{ width: `${draft.percent ?? 0}%` }} />
        </div>
        <p className="df-hint">{t('docflow.dontClose')}</p>
      </div>
    ) : (
      <>
        <Button type="button" className="df-btn" disabled={hint !== null} aria-describedby={hintId}
          onClick={() => { setMessage(t('docflow.sending.unknown')); onSend() }}>
          <Upload aria-hidden="true" />{t(draft.failure ? 'docflow.retry' : 'msc.submit')}
        </Button>
        <p id={hintId} className="df-hint">{t(hint ?? 'docflow.review.ready')}</p>
      </>
    )
  }

  const progress = { n: number, total: steps.length }
  return (
    <Dialog.Root open={open} onOpenChange={(value) => { if (!value) requestClose() }}>
      <Dialog.Portal>
        <Dialog.Backdrop className="df-backdrop" />
        <Dialog.Popup className="df-popup student-scope font-student" initialFocus={headingRef as RefObject<HTMLElement | null>} finalFocus={finalFocus}>
          <Dialog.Title className="sr-only">{t('docflow.dialog', progress)}</Dialog.Title>
          <ol className="df-rail" aria-label={t('docflow.steps')}>
            {steps.map((id, index) => (
              <li key={id} aria-current={id === shown ? 'step' : undefined}>
                <span aria-hidden="true">{stepDone(id) ? <Check /> : index + 1}</span>{stepName(id)}
              </li>
            ))}
          </ol>
          <div className="df-top">
            <div className="df-nav">
              {depth > 1 && !draft.sending
                ? <button type="button" className="df-link" onClick={onBack}><ChevronLeft aria-hidden="true" />{t('docflow.back')}</button>
                : <span />}
              <span>{t('docflow.progress', progress)}</span>
              <button type="button" className="df-link" onClick={requestClose}>{t('docflow.close')}<X aria-hidden="true" /></button>
            </div>
            <div className="df-seg" aria-hidden="true">{steps.map((id, index) => <i key={id} data-on={index < number} />)}</div>
          </div>
          <div ref={bodyRef} className="df-body"><div key={shown} className="df-step">{body}</div></div>
          <div className="df-foot">{footer}</div>
          <p className="sr-only" aria-live="polite">{message}</p>
          <StudentConfirmDialog
            summary={asking ? {
              tone: 'primary', icon: 'save', title: t('docflow.confirm.title'), description: t('docflow.confirm.description'), confirmLabel: t('docflow.close'),
              rows: [
                { label: t('docflow.review.document'), value: chosen },
                { label: t('docflow.confirm.files'), value: (['front', 'back'] as const).filter((side) => state.files[side]).map((side) => t(sideName(side, sides))).join(', ') },
              ],
              consequence: t('docflow.confirm.consequence'),
            } : null}
            cancelLabel={t('docflow.confirm.stay')}
            onConfirm={() => { setAsking(false); onClose() }}
            onCancel={() => setAsking(false)}
          />
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
