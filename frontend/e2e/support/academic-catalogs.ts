import type { Page, Route } from '@playwright/test'

import { authenticateAdmin } from './admin'

export const json = (route: Route, data: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) })
const stamp = { active: true, created_at: '', updated_at: '' }

export const program = { id: 1, code: 'MED', name: 'Medicina', ...stamp }
const subject = { id: 1, code: 'ANA 101', name: 'Anatomía', description: null, category: 'troncal', ...stamp }
const group = { id: 1, program_id: 1, academic_period: 'II/2026', semester: 1, shift: 'M', code: 'M-01', expected_size: 40, program, ...stamp }
const offering = { id: 1, subject_id: 1, program_id: 1, academic_period: 'II/2026', semester: 1, theory_hours: 60, practice_hours: 20, subject, program, ...stamp }
const classroom = { id: 1, code: 'COB-A1', name: 'Aula 1', campus: 'Cobija', capacity: 54, classroom_type: 'classroom', resources: [], ...stamp }

/** Admin session plus the academic-management catalogs with one record each; `extra` answers any other path first. */
export async function mockAcademicCatalogs(page: Page, extra?: (path: string, route: Route) => Promise<boolean> | boolean) {
  await authenticateAdmin(page)
  await page.route('**/api/periods', (route) => json(route, { billing: null, academic: { active: 'II/2026', periods: ['II/2026'] } }))
  await page.route((url) => url.pathname.startsWith('/api/admin/academic-management'), async (route) => {
    const path = new URL(route.request().url()).pathname.replace('/api/admin/academic-management', '')
    if (extra && await extra(path, route)) return
    const catalogs: Record<string, unknown[]> = {
      '/programs': [program], '/subjects': [subject], '/offerings': [offering], '/groups': [group], '/classrooms': [classroom],
    }
    return json(route, catalogs[path] ?? [])
  })
}
