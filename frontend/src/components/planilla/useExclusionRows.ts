import { useEffect, useState } from 'react'

import { api } from '@/api/client'
import type { DesignationOptions } from '@/api/types'
import { getTodayInBolivia } from '@/lib/boliviaDates'
import type { ExclusionRow } from './exclusion-rows'

/**
 * Exclusion days of the planilla form: the confirmed rows, the row being added and the options of the add form.
 * The page owns the effects that reset or hydrate the rows (they follow the month and the stored planilla), so the
 * raw setters are part of the result.
 */
export function useExclusionRows() {
  const [excludedDays, setExcludedDays] = useState<ExclusionRow[]>([])
  const [exclusionsEdited, setExclusionsEdited] = useState(false)
  const [newExclusion, setNewExclusion] = useState<ExclusionRow>(() => ({ date: getTodayInBolivia(), scope: 'global' }))
  const [exclusionPanelOpen, setExclusionPanelOpen] = useState(false)
  const [designationOptions, setDesignationOptions] = useState<DesignationOptions>({ subjects: [], semesters: [], groups: [] })
  const [designationOptionsLoading, setDesignationOptionsLoading] = useState(false)

  useEffect(() => {
    if (!exclusionPanelOpen) return

    // eslint-disable-next-line react-hooks/set-state-in-effect -- The add form options load when its panel opens.
    setDesignationOptionsLoading(true)
    api.get<DesignationOptions>('/planilla/designation-options')
      .then(res => setDesignationOptions(res.data))
      .catch(() => setDesignationOptions({ subjects: [], semesters: [], groups: [] }))
      .finally(() => setDesignationOptionsLoading(false))
  }, [exclusionPanelOpen])

  const resetNewExclusion = () => {
    const today = getTodayInBolivia()
    setNewExclusion({ date: today, scope: 'global' })
  }

  const addExclusionRow = () => {
    if (!newExclusion.date) return
    if (newExclusion.scope === 'semester' && (!newExclusion.selectedSemesters || newExclusion.selectedSemesters.length === 0)) return
    if (newExclusion.scope === 'subject' && (!newExclusion.subjectSelections || newExclusion.subjectSelections.length === 0)) return

    setExcludedDays(prev => [...prev, newExclusion])
    setExclusionsEdited(true)
    resetNewExclusion()
  }

  const removeExclusionRow = (index: number) => {
    setExcludedDays(prev => prev.filter((_, i) => i !== index))
    setExclusionsEdited(true)
  }

  const updateNewExclusion = (patch: Partial<ExclusionRow>) => {
    setNewExclusion(prev => {
      const updated = { ...prev, ...patch }
      // Clear scope-specific fields when scope changes
      if (patch.scope === 'global') {
        return { date: updated.date, scope: 'global', reason: updated.reason }
      }
      if (patch.scope === 'semester') {
        return { date: updated.date, scope: 'semester', selectedSemesters: [], reason: updated.reason }
      }
      if (patch.scope === 'subject') {
        return { date: updated.date, scope: 'subject', selectedSubjects: [], subjectSelections: [], reason: updated.reason }
      }
      return updated
    })
  }

  const canAddExclusion = Boolean(newExclusion.date) && (
    newExclusion.scope === 'global' ||
    (newExclusion.scope === 'semester' && Boolean(newExclusion.selectedSemesters?.length)) ||
    (newExclusion.scope === 'subject' && Boolean(newExclusion.subjectSelections?.length))
  )

  return {
    excludedDays,
    setExcludedDays,
    exclusionsEdited,
    setExclusionsEdited,
    newExclusion,
    exclusionPanelOpen,
    setExclusionPanelOpen,
    designationOptions,
    designationOptionsLoading,
    addExclusionRow,
    removeExclusionRow,
    updateNewExclusion,
    canAddExclusion,
  }
}

export type ExclusionRows = ReturnType<typeof useExclusionRows>
