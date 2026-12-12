import { useMemo, useState } from 'react'

import { useReenrollmentQuote, type StudentReenrollment } from '@/api/hooks/useStudentPortal'
import { useDebouncedValue } from '@/hooks/use-debounced-value'
import { useStudentT } from '@/i18n/student/useStudentLanguage'
import {
  browserChoiceStorage, choiceLimitProblem, choiceProblem, choiceStorageKey, clearStoredChoice, defaultChoice, defaultIsCapped, isDefaultChoice, readStoredChoice,
  sameChoice, toggleSubject, writeStoredChoice, type ChoiceKind, type SubjectChoice,
} from '@/lib/reenrollmentChoice'
import type { Eligibility, PaymentDue, ReenrollmentPlans } from '@/lib/reenrollmentState'
import type { StudentEligibility } from '@/lib/studentReenrollmentTypes'
import { apiErrorMessage } from '@/lib/userCredentials'

/** The student stops touching the checkboxes for this long before the plan is asked again. */
const QUOTE_DELAY_MS = 350

export interface ReenrollmentChoiceState {
  /** The subjects the form lists: those of the request being reviewed, or the ones offered now. */
  shown: Pick<Eligibility, 'regular' | 'recursado' | 'pending'> & Pick<StudentEligibility, 'max_subjects'>
  choice: SubjectChoice
  /** Why the choice cannot be sent (nothing checked, more subjects than the limit); null when it can. */
  problem: string | null
  /** Why the last check was refused (it would go over the limit); null after any change that went through. */
  notice: string | null
  toggle: (kind: ChoiceKind, code: string) => void
  /** The plans of the choice; null while there is no choice to price. */
  plans: ReenrollmentPlans | null
  /** The amount missing for the current choice, when it is not the one of the page load. */
  quoteDue: PaymentDue | null
  /** The plan is being asked again after a change. */
  updating: boolean
  error: string | null
  /** A request is on file (not cancelled): the form shows what it holds. */
  sent: boolean
  clearStored: () => void
}

/**
 * The subject choice of the Rematrícula: checked by default, kept in the browser per student and window until the request is
 * sent, priced by the quote endpoint after every change (debounced). A request on file shows its own subjects and plans.
 */
export function useReenrollmentChoice(view: StudentReenrollment, studentId: number | undefined): ReenrollmentChoiceState {
  const t = useStudentT()
  const { eligibility, request, window: term } = view
  const sent = request !== null && request.status !== 'anulada'
  const storage = browserChoiceStorage()
  const storageKey = choiceStorageKey(studentId, term?.id)
  const [draft, setDraft] = useState(() => readStoredChoice(storage, storageKey, eligibility))
  const [notice, setNotice] = useState<string | null>(null)
  const shown = useMemo(() => (sent && request ? { ...request.snapshot, max_subjects: eligibility.max_subjects } : eligibility), [sent, request, eligibility])
  const choice = useMemo(() => (sent ? defaultChoice(shown) : draft), [sent, shown, draft])
  const debounced = useDebouncedValue(choice, QUOTE_DELAY_MS)

  const problem = choiceProblem(choice, shown, t)
  // The plans of the page load are those of the default choice: only another choice needs the quote.
  const needsQuote = !sent && (term?.is_open ?? false) && choiceProblem(debounced, eligibility) === null
    && !(isDefaultChoice(debounced, eligibility) && view.plans !== undefined && !defaultIsCapped(eligibility))
  const quote = useReenrollmentQuote(debounced, needsQuote)
  const failed = needsQuote && quote.isError

  let plans: ReenrollmentPlans | null
  if (sent && request) plans = request.snapshot.plans ?? view.plans ?? null
  else if (problem !== null || failed) plans = null
  else plans = (needsQuote ? quote.data?.plans : undefined) ?? view.plans ?? null

  return {
    shown,
    choice,
    problem,
    notice,
    toggle: (kind, code) => {
      if (sent) return
      const refused = choiceLimitProblem(draft, kind, code, eligibility, t)
      setNotice(refused)
      if (refused) return
      const next = toggleSubject(draft, kind, code, eligibility)
      setDraft(next)
      writeStoredChoice(storage, storageKey, next)
    },
    plans,
    quoteDue: needsQuote && !failed ? quote.data?.due ?? null : null,
    updating: !sent && problem === null && (!sameChoice(choice, debounced) || (needsQuote && quote.isFetching)),
    error: failed ? apiErrorMessage(quote.error, t('money.plans.error')) : null,
    sent,
    clearStored: () => clearStoredChoice(storage, storageKey),
  }
}
