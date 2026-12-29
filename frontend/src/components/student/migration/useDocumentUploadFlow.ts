import { useSyncExternalStore } from 'react'

import { useStudentMigrationSubmissions } from '@/api/hooks/useStudentMigrationSubmissions'
import { documentDraft } from '@/lib/documentDraft'
import { flowSteps, historyTrail, resumeStep, type FlowState } from '@/lib/documentFlow'
import { CEDULA_ALTERNATIVE, type StudentAlternative } from '@/lib/studentDocument'

import { useFlowHistory } from './useFlowHistory'

/** The guided upload as the draft and the server leave it, and how to open it where the student left it. */
export function useDocumentUploadFlow() {
  const query = useStudentMigrationSubmissions()
  const draft = useSyncExternalStore(documentDraft.subscribe, documentDraft.get)
  const history = useFlowHistory()
  const kind = query.data?.document_kind ?? 'migratorio'
  const alternative: StudentAlternative | null = kind === 'cedula' ? CEDULA_ALTERNATIVE : draft.alternative
  const sides = query.data?.alternatives.find((option) => option.value === alternative)?.sides ?? null
  const state: FlowState = {
    kind, alternative, sides, consent: draft.consent, declaration: draft.declaration,
    files: { front: draft.files.front !== null, back: draft.files.back !== null },
  }
  const start = () => history.open(historyTrail(resumeStep(state), flowSteps(kind, sides)))
  return { query, draft, history, kind, alternative, sides, state, start }
}
