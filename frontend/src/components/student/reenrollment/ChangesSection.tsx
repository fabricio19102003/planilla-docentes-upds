import { ArrowRightLeft, ChevronDown, Clock, MinusCircle } from 'lucide-react'
import { lazy, Suspense, useState } from 'react'

import { useCancelChange, useCreateChange } from '@/api/hooks/useStudentPortal'
import { Sheet } from '@/components/student'
import { useNow } from '@/components/student/use-now'
import { Alert, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { useStudentT } from '@/i18n/student/useStudentLanguage'
import { getTodayInBolivia } from '@/lib/boliviaDates'
import { pendingChange, type Change, type ChangeKind } from '@/lib/enrollmentChanges'
import { formatCompletedDate } from '@/lib/studentReceipt'
import { apiErrorMessage } from '@/lib/userCredentials'
import { StudentConfirmDialog } from '../StudentConfirmDialog'
import { amountNote, cancelChangeSummary, changeActions, changeResult, changeSummary, type StudentChanges } from './change-view'

const ChangeForm = lazy(() => import('./ChangeForm').then((module) => ({ default: module.ChangeForm })))

const ACTION_ICONS = { cambio_grupo: ArrowRightLeft, retiro_materia: MinusCircle }

/** What one request asked for: from what to what, the reason written and, once resolved, the result. */
function ChangeEntry({ change }: { change: Change }) {
  const t = useStudentT()
  const summary = changeSummary(change, t)
  const result = changeResult(change, t)
  const amount = amountNote(change, t)
  return (
    <div className="rm-chg-entry">
      <p className="rm-chg-entry-head">
        <b>{summary.title}</b>
        <span className="rm-pill rm-block-pill" data-tone={result.tone}>{result.label}</span>
      </p>
      <ul className="rm-chg-lines">{summary.lines.map((line) => <li key={line}>{line}</li>)}</ul>
      {result.reason && <p className="rm-chg-reason" data-tone="bad"><b>{t('chg.reason')}:</b> {result.reason}</p>}
      {amount && <p className="rm-chg-reason">{amount}</p>}
      {result.date && <p className="rm-chg-date">{result.date}</p>}
    </div>
  )
}

/**
 * The changes of a completed request (enrollment-changes C2-C7): the two things that can be asked with their last day, the
 * pending one with its cancellation, and how the earlier ones ended. The request itself never stops being completed.
 */
export function ChangesSection({ changes }: { changes: StudentChanges }) {
  const t = useStudentT()
  const today = getTodayInBolivia(useNow())
  const create = useCreateChange()
  const cancel = useCancelChange()
  const [opened, setOpened] = useState<ChangeKind | null>(null)
  const [cancelling, setCancelling] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [showPast, setShowPast] = useState(false)
  const pending = pendingChange(changes.current)
  const actions = changeActions(changes, today, t)
  // The form closes by itself when the action stops being offered.
  const form = actions.find((action) => action.kind === opened && action.enabled)?.kind ?? null
  const resolved = [changes.current, ...changes.history]
    .filter((change, index, all): change is Change => change !== null && change.status !== 'pendiente' && all.findIndex((other) => other?.id === change.id) === index)
    .sort((a, b) => b.id - a.id)
  // While one is pending every earlier result is folded; otherwise the last one stays in view.
  const latest = pending ? undefined : resolved[0]
  const folded = pending ? resolved : resolved.slice(1)
  const open = (kind: ChangeKind) => { create.reset(); cancel.reset(); setNotice(null); setOpened(kind) }
  const error = create.isError ? apiErrorMessage(create.error, t('chg.form.sendError'))
    : cancel.isError ? apiErrorMessage(cancel.error, t('chg.cancel.error')) : null

  return (
    <Sheet depth={2} padding="md" className="rm-done-card rm-chg" as="section">
      <h3 className="rm-done-sub"><ArrowRightLeft aria-hidden="true" />{t('chg.title')}</h3>
      {notice && <Alert variant="success" role="status"><AlertTitle>{notice}</AlertTitle></Alert>}
      {error && <Alert variant="error" role="alert"><AlertTitle>{error}</AlertTitle></Alert>}

      {pending ? (
        <div className="rm-chg-current" role="group" aria-label={t('chg.current.title')}>
          <p className="rm-chg-current-title"><Clock aria-hidden="true" />{t('chg.current.title')}</p>
          <p className="rm-chg-date">
            {t(pending.created_by_staff ? 'chg.current.byStaff' : 'chg.current.asked', { date: formatCompletedDate(pending.created_at) ?? '' })}
          </p>
          <p className="rm-chg-kind">{changeSummary(pending, t).title}</p>
          <ul className="rm-chg-lines">{changeSummary(pending, t).lines.map((line) => <li key={line}>{line}</li>)}</ul>
          <p className="rm-chg-reason"><b>{t('chg.reason')}:</b> {pending.reason}</p>
          <p className="rm-note">{t('chg.current.keep')}</p>
          <Button type="button" variant="outline" className="rm-chg-cancel" onClick={() => { create.reset(); cancel.reset(); setNotice(null); setCancelling(true) }}>
            {t('chg.current.cancel')}
          </Button>
        </div>
      ) : (
        <>
          <p className="rm-chg-intro">{t('chg.intro')}</p>
          <div className="rm-chg-actions">
            {actions.map((action) => {
              const Icon = ACTION_ICONS[action.kind]
              return (
                <div key={action.kind} className="rm-chg-action">
                  <Button type="button" variant="outline" size="lg" disabled={!action.enabled} aria-expanded={form === action.kind}
                    aria-describedby={`rm-chg-note-${action.kind}`} onClick={() => open(action.kind)}>
                    <Icon aria-hidden="true" />{action.label}
                  </Button>
                  <p id={`rm-chg-note-${action.kind}`} className="rm-chg-date">{action.note}</p>
                </div>
              )
            })}
          </div>
          {form && (
            <Suspense fallback={<p role="status" className="rm-chg-date">{t('chg.form.loading')}</p>}>
              <ChangeForm key={form} kind={form} pending={create.isPending} onClose={() => setOpened(null)} onDirty={() => create.reset()}
                onSend={(body, done) => create.mutate(body, {
                  onSuccess: () => { setOpened(null); setNotice(t('chg.sent')) },
                  onSettled: done,
                })} />
            </Suspense>
          )}
        </>
      )}

      {latest && (
        <section className="rm-chg-result" aria-label={t('chg.result.title')}>
          <h4 className="rm-done-kind">{t('chg.result.title')}</h4>
          <ChangeEntry change={latest} />
        </section>
      )}
      {folded.length > 0 && (
        <div className="rm-chg-past">
          <button type="button" aria-expanded={showPast} aria-controls="rm-chg-past-list" onClick={() => setShowPast((value) => !value)}>
            <ChevronDown aria-hidden="true" />{t('chg.past', { n: folded.length })}
          </button>
          <ul id="rm-chg-past-list" hidden={!showPast}>{folded.map((change) => <li key={change.id}><ChangeEntry change={change} /></li>)}</ul>
        </div>
      )}

      <StudentConfirmDialog
        summary={cancelling && pending ? cancelChangeSummary(pending, t) : null}
        pending={cancel.isPending}
        cancelLabel={t('rm.back')}
        onConfirm={() => pending && cancel.mutate(pending.id, {
          onSuccess: () => setNotice(t('chg.cancel.done')),
          onSettled: () => setCancelling(false),
        })}
        onCancel={() => setCancelling(false)}
      />
    </Sheet>
  )
}
