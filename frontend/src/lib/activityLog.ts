import type { ActivityLogFilters } from '@/api/hooks/useActivityLog'

/** Categories the log leaves out until someone asks for them: students signing in drown the financial actions. */
export const DEFAULT_HIDDEN_CATEGORIES = ['student_portal']

/** One-click filters for the actions an audit looks for first. The labels are the category labels. */
export const ACTIVITY_SHORTCUTS = [
  { label: 'Planilla', category: 'planilla' },
  { label: 'Contratos', category: 'contracts' },
  { label: 'Configuración', category: 'settings' },
]

export interface ActivityFilterInput {
  ci: string
  category: string
  startDate: string
  endDate: string
  showStudentPortal: boolean
}

/** A category chosen on purpose is always shown, even a hidden one; the exclusion only applies to «all categories». */
export function activityLogFilters({ ci, category, startDate, endDate, showStudentPortal }: ActivityFilterInput): ActivityLogFilters {
  const filters: ActivityLogFilters = { page: 1, per_page: 50 }
  if (ci) filters.user_ci = ci
  if (category) filters.category = category
  if (startDate) filters.start_date = startDate
  if (endDate) filters.end_date = endDate
  if (!category && !showStudentPortal) filters.exclude_category = DEFAULT_HIDDEN_CATEGORIES
  return filters
}
