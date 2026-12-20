// One status path for the planilla: generated → approved → published (UX wave 1, S5 / FIN H13).

export type PlanillaStageState = 'done' | 'pending' | 'rejected'

export interface PlanillaStage {
  id: 'generated' | 'approved' | 'published'
  label: string
  state: PlanillaStageState
  /** The last step reached: it is the one the path announces as the current status. */
  current: boolean
  note?: string
}

export const PUBLISHED_WITHOUT_APPROVAL_NOTE = 'La publicación existe aunque la planilla no figura como aprobada.'

export function planillaStages(input: { planillaStatus: string; published: boolean }): PlanillaStage[] {
  const approved = input.planillaStatus === 'approved'
  const rejected = input.planillaStatus === 'rejected'
  const current = input.published ? 'published' : approved ? 'approved' : 'generated'
  return [
    { id: 'generated', label: 'Generada', state: 'done', current: current === 'generated' },
    {
      id: 'approved',
      label: rejected ? 'Rechazada' : 'Aprobada',
      state: approved ? 'done' : rejected ? 'rejected' : 'pending',
      current: current === 'approved',
      ...(input.published && !approved ? { note: PUBLISHED_WITHOUT_APPROVAL_NOTE } : {}),
    },
    { id: 'published', label: 'Publicada', state: input.published ? 'done' : 'pending', current: current === 'published' },
  ]
}

/** «−Bs 317.826,60»: what was published minus what the planilla says; null when they match or cannot be compared. */
export function publicationDifference(publishedTotal: number, planillaTotal: string | null | undefined): string | null {
  const planilla = Number(planillaTotal)
  if (planillaTotal == null || planillaTotal === '' || !Number.isFinite(planilla)) return null
  const delta = publishedTotal - planilla
  if (Math.abs(delta) < 0.005) return null
  const amount = Math.abs(delta).toLocaleString('es-BO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  return `${delta < 0 ? '−' : '+'}Bs ${amount}`
}
