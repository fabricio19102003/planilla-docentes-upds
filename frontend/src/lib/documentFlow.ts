// The steps of the guided document upload (enrollment-changes C20). Pure: runs under node --test.
// How many sides a document has comes from the server with each alternative; there is no list of them here.

import type { MessageKey } from '../i18n/student/core.ts'
import type { DocumentKind, StudentAlternative } from './studentDocument.ts'

export type Side = 'front' | 'back'
export type Act = 'consent' | 'declaration'
export type StepId = 'doc' | Side | 'read' | Act | 'review'

export interface FlowState {
  kind: DocumentKind
  alternative: StudentAlternative | null
  /** Sides of the chosen document; null until it is chosen. */
  sides: number | null
  files: Record<Side, boolean>
  consent: boolean
  declaration: boolean
}

export function sideList(sides: number | null): Side[] {
  return sides === 2 ? ['front', 'back'] : ['front']
}

export function flowSteps(kind: DocumentKind, sides: number | null): StepId[] {
  const choose: StepId[] = kind === 'cedula' ? [] : ['doc']
  return [...choose, ...sideList(sides), 'read', 'consent', 'declaration', 'review']
}

export function missingSides(state: Pick<FlowState, 'sides' | 'files'>): Side[] {
  return sideList(state.sides).filter((side) => !state.files[side])
}

/** The first thing still missing; reading is part of accepting, so it is not asked again. */
export function resumeStep(state: FlowState): StepId {
  if (state.sides === null) return 'doc'
  const side = missingSides(state)[0]
  if (side) return side
  if (!state.consent) return 'consent'
  return state.declaration ? 'review' : 'declaration'
}

/** The step to draw: the one asked for, unless this draft does not have it (a reload, another document chosen). */
export function shownStep(asked: StepId, state: FlowState): StepId {
  if (state.sides === null && state.kind !== 'cedula') return 'doc'
  if (flowSteps(state.kind, state.sides).includes(asked)) return asked
  return state.kind === 'cedula' || asked === 'back' ? 'front' : resumeStep(state)
}

/** The history entries to open the flow at a step: every earlier one stays behind it, so back goes one step. */
export function historyTrail(target: StepId, steps: StepId[]): StepId[] {
  return steps.slice(0, Math.max(0, steps.indexOf(target)) + 1)
}

/** The one thing still asked before sending, or null. */
export function flowHint(state: FlowState): MessageKey | null {
  if (state.sides === null) return 'msc.pickFirst'
  const side = missingSides(state)[0]
  if (side) return state.sides === 1 ? 'msc.pickFile' : side === 'front' ? 'doc.pickFront' : 'doc.pickBack'
  if (!state.consent) return 'msc.acceptConsent'
  return state.declaration ? null : 'msc.acceptDeclaration'
}

/** A part of the legal text opens with its title in bold; the words and their order are those of the dictionary. */
export function legalPart(text: string): { title: string; body: string } {
  const found = /^\*\*(.+?)\*\*\s*([\s\S]*)$/.exec(text)
  return found ? { title: found[1], body: found[2] } : { title: '', body: text }
}
