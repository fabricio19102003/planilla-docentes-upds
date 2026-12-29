import { useMemo, useState } from 'react'

import { useReenrollmentQuote, type StudentReenrollment } from '@/api/hooks/useStudentPortal'
import { useDebouncedValue } from '@/hooks/use-debounced-value'
import { useStudentT } from '@/i18n/student/useStudentLanguage'
import {
  browserChoiceStorage, choiceFromRequest, choiceLimitProblem, choiceProblem, choiceStorageKey, clearStoredChoice, defaultChoice, defaultIsCapped, isDefaultChoice,
  readStoredChoice, sameChoice, toggleSubject, writeStoredChoice, type ChoiceKind, type SubjectChoice,
} from '@/lib/reenrollmentChoice'
import type { Eligibility, ReenrollmentPlans } from '@/lib/reenrollmentState'
import type { FirstPayment, StudentEligibility } from '@/lib/studentReenrollmentTypes'
import { reviewMessage, shownPayment } from '@/lib/studentSteps'
import { apiErrorMessage } from '@/lib/userCredentials'

/** The student stops touching the checkboxes for this long before the plan is asked again. */
const QUOTE_DELAY_MS = 350

export interface ReenrollmentChoiceState {
  /** The subjects the form lists: those of the saved request, or the ones offered now. */
  shown: Pick<Eligibility, 'regular' | 'recursado' | 'pending'> & Pick<StudentEligibility, 'max_subjects'>
  choice: SubjectChoice
  /** Why the choice cannot be confirmed (nothing checked, more subjects than the limit); null when it can. */
  problem: string | null
  /** Why the last check was refused (it would go over the limit); null after any change that went through. */
  notice: string | null
  toggle: (kind: ChoiceKind, code: string) => void
  /** The plans of the choice; null while there is no choice to price. */
  plans: ReenrollmentPlans | null
  /** What the choice has to pay first (what is pending of it); null while it is not known. */
  firstPayment: FirstPayment | null
  /** The server's message when the choice must not be paid yet; null when nothing holds it. */
  review: string | null
  /** The plan is being asked again after a change. */
  updating: boolean
  error: string | null
  /** Throws away unsaved changes of a saved request. */
  reset: () => void
  clearStored: () => void
}

/**
 * The subject choice of the Rematrícula. A new choice starts with every offered subject checked and is kept in the browser
 * per student and window until it is saved; a saved request starts from what it holds. `editing` says the student may
 * change a saved one; otherwise it shows its own subjects and plans.
 */
export function useReenrollmentChoice(view: StudentReenrollment, studentId: number | undefined, editing: boolean): ReenrollmentChoiceState {
  const t = useStudentT()
  const { eligibility, request, window: term } = view
  const saved = request && request.status !== 'anulada' ? request : null
  const readOnly = saved !== null && !editing
  const storage = browserChoiceStorage()
  const storageKey = choiceStorageKey(studentId, term?.id)
  const initial = () => (saved ? choiceFromRequest(saved, eligibility) : readStoredChoice(storage, storageKey, eligibility))
  // The draft belongs to one saved version of the request: saving again starts from what was saved.
  const version = saved?.submitted_at ?? 'new'
  const [held, setHeld] = useState(() => ({ version, draft: initial() }))
  const draft = held.version === version ? held.draft : initial()
  const [notice, setNotice] = useState<string | null>(null)
  const shown = useMemo(() => (readOnly && saved ? { ...saved.snapshot, max_subjects: eligibility.max_subjects } : eligibility), [readOnly, saved, eligibility])
  const choice = useMemo(() => (readOnly ? defaultChoice(shown) : draft), [readOnly, shown, draft])
  const debounced = useDebouncedValue(choice, QUOTE_DELAY_MS)

  const problem = choiceProblem(choice, shown, t)
  // The page load answers for the default choice, unless another one is saved: what it says then is about that one.
  const answeredByView = !saved || sameChoice(debounced, choiceFromRequest(saved, eligibility))
  const needsQuote = !readOnly && (term?.is_open ?? false) && choiceProblem(debounced, eligibility) === null
    && !(answeredByView && isDefaultChoice(debounced, eligibility) && view.plans !== undefined && !defaultIsCapped(eligibility))
  const quote = useReenrollmentQuote(debounced, needsQuote)
  const failed = needsQuote && quote.isError

  const answer = needsQuote ? quote.data : undefined
  const review = reviewMessage(answer ?? view, t)
  let plans: ReenrollmentPlans | null
  let firstPayment: FirstPayment | null
  if (readOnly && saved) {
    plans = saved.snapshot.plans ?? view.plans ?? null
    firstPayment = saved.seat?.first_payment ?? saved.snapshot.first_payment ?? null
  } else if (problem !== null || failed) {
    plans = null
    firstPayment = null
  } else {
    plans = answer?.plans ?? view.plans ?? null
    // While Registro looks at the payments nothing is asked for.
    // Without a quote, `view.to_pay` is the saved choice's when there is one: the default choice then shows its first payment.
    const toPay = needsQuote ? answer?.to_pay : saved ? null : view.to_pay
    firstPayment = review !== null ? null
      : shownPayment(toPay, (needsQuote ? answer?.first_payment : view.first_payment) ?? null, t)
  }

  return {
    shown,
    choice,
    problem,
    notice,
    toggle: (kind, code) => {
      if (readOnly) return
      const refused = choiceLimitProblem(draft, kind, code, eligibility, t)
      setNotice(refused)
      if (refused) return
      const next = toggleSubject(draft, kind, code, eligibility)
      setHeld({ version, draft: next })
      if (!saved) writeStoredChoice(storage, storageKey, next)
    },
    plans,
    firstPayment,
    review,
    updating: !readOnly && problem === null && (!sameChoice(choice, debounced) || (needsQuote && quote.isFetching)),
    error: failed ? apiErrorMessage(quote.error, t('money.plans.error')) : null,
    reset: () => {
      setNotice(null)
      setHeld({ version, draft: initial() })
    },
    clearStored: () => clearStoredChoice(storage, storageKey),
  }
}
