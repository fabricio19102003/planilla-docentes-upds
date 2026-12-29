export type NavIconName =
  | 'dashboard'
  | 'calendarCheck'
  | 'upload'
  | 'attendance'
  | 'audit'
  | 'observations'
  | 'planilla'
  | 'reports'
  | 'academic'
  | 'teachers'
  | 'contracts'
  | 'designations'
  | 'school'
  | 'schedule'
  | 'requests'
  | 'settings'
  | 'users'
  | 'activity'
  | 'backup'
  | 'billing'
  | 'history'
  | 'letter'
  | 'notifications'
  | 'messages'
  | 'profile'
  | 'students'
  | 'curriculum'
  | 'classroom'
  | 'exams'
  | 'home'
  | 'teaching'
  | 'payments'
  | 'communication'
  | 'account'

export interface NavItemDef {
  to: string
  label: string
  icon: NavIconName
  exact?: boolean
  badge?: number
  /** Draws a divider above this item inside its group. */
  separatorBefore?: boolean
}

export interface NavGroupDef {
  label: string
  icon: NavIconName
  children: NavItemDef[]
}

export type AdminNavEntry = NavItemDef | NavGroupDef

export const FALLBACK_TITLE = 'UPDS Cobija'
export const RETENTION_LETTER_PATH = '/portal/retention-letter'

export const adminNav: AdminNavEntry[] = [
  { to: '/', label: 'Dashboard', icon: 'dashboard', exact: true },
  {
    label: 'Cierre mensual',
    icon: 'calendarCheck',
    children: [
      { to: '/upload', label: 'Carga de datos', icon: 'upload' },
      { to: '/attendance', label: 'Asistencia teórica', icon: 'attendance' },
      { to: '/practice-attendance', label: 'Asistencia prácticas', icon: 'attendance' },
      { to: '/observations', label: 'Observaciones', icon: 'observations' },
      { to: '/attendance-audit', label: 'Auditoría de asistencia', icon: 'audit' },
      { to: '/planilla', label: 'Planilla', icon: 'planilla' },
      { to: '/reports', label: 'Reportes', icon: 'reports', separatorBefore: true },
    ],
  },
  {
    label: 'Docentes',
    icon: 'teachers',
    children: [
      { to: '/teachers', label: 'Docentes', icon: 'teachers' },
      { to: '/designations', label: 'Designaciones', icon: 'designations' },
      { to: '/contracts', label: 'Contratos', icon: 'contracts' },
      { to: '/requests', label: 'Solicitudes', icon: 'requests' },
      { to: '/chat', label: 'Mensajes', icon: 'messages' },
    ],
  },
  {
    label: 'Académico',
    icon: 'academic',
    children: [
      { to: '/academic-management', label: 'Gestión académica', icon: 'school' },
      { to: '/schedule-planner', label: 'Planificador de horarios', icon: 'schedule' },
      { to: '/classroom-reservations', label: 'Reservas de aulas', icon: 'classroom' },
      { to: '/examenes', label: 'Exámenes', icon: 'exams' },
      { to: '/group-opening', label: 'Apertura de grupos', icon: 'school' },
      { to: '/curriculum', label: 'Malla curricular', icon: 'curriculum' },
    ],
  },
  {
    label: 'Estudiantes',
    icon: 'students',
    children: [
      { to: '/students', label: 'Estudiantes', icon: 'students' },
      { to: '/support', label: 'Soporte', icon: 'messages' },
      { to: '/reenrollment', label: 'Rematrícula', icon: 'requests' },
      { to: '/intensive-courses', label: 'Cursos intensivos', icon: 'schedule' },
      { to: '/payments', label: 'Pagos', icon: 'payments' },
      { to: '/financial-tickets', label: 'Tickets financieros', icon: 'billing' },
      { to: '/migration-documents', label: 'Documentos de identidad', icon: 'contracts' },
      { to: '/academic-history-import', label: 'Importar historial', icon: 'upload' },
    ],
  },
  {
    label: 'Sistema',
    icon: 'settings',
    children: [
      { to: '/users', label: 'Usuarios', icon: 'users' },
      { to: '/activity', label: 'Registro de actividad', icon: 'activity' },
      { to: '/backup', label: 'Respaldos', icon: 'backup' },
      { to: '/settings', label: 'Configuración', icon: 'settings' },
    ],
  },
]

/** Daily-use pages pinned above the groups; each must also live in `adminNav`. */
export const adminQuickAccess: NavItemDef[] = [
  { to: '/', label: 'Dashboard', icon: 'dashboard', exact: true },
  { to: '/planilla', label: 'Planilla', icon: 'planilla' },
  { to: '/attendance', label: 'Asistencia teórica', icon: 'attendance' },
  { to: '/chat', label: 'Mensajes', icon: 'messages' },
  { to: '/examenes', label: 'Exámenes', icon: 'exams' },
]

export const docenteNav: AdminNavEntry[] = [
  { to: '/portal', label: 'Inicio', icon: 'home', exact: true },
  {
    label: 'Mi dictado',
    icon: 'teaching',
    children: [
      { to: '/portal/schedule', label: 'Mi horario', icon: 'schedule' },
      { to: '/portal/asistencia', label: 'Mi asistencia', icon: 'attendance' },
      { to: '/portal/classroom-reservations', label: 'Reservar aula', icon: 'classroom' },
      { to: '/portal/examenes', label: 'Exámenes', icon: 'exams' },
    ],
  },
  {
    label: 'Mis pagos',
    icon: 'payments',
    children: [
      { to: '/portal/planilla', label: 'Planilla del mes', icon: 'billing' },
      { to: '/portal/history', label: 'Histórico', icon: 'history' },
      { to: RETENTION_LETTER_PATH, label: 'Carta de retención', icon: 'letter' },
    ],
  },
  {
    label: 'Comunicación',
    icon: 'communication',
    children: [
      { to: '/portal/chat', label: 'Mensajes', icon: 'messages' },
      { to: '/portal/requests', label: 'Solicitudes', icon: 'requests' },
      { to: '/portal/notifications', label: 'Notificaciones', icon: 'notifications' },
    ],
  },
  {
    label: 'Cuenta',
    icon: 'account',
    children: [{ to: '/portal/profile', label: 'Mi perfil', icon: 'profile' }],
  },
]

export function isNavGroup(entry: AdminNavEntry): entry is NavGroupDef {
  return 'children' in entry
}

export function isPathActive(pathname: string, item: NavItemDef): boolean {
  return item.exact ? pathname === item.to : pathname === item.to || pathname.startsWith(`${item.to}/`)
}

export function getActiveGroupLabel(pathname: string, entries: AdminNavEntry[]): string | undefined {
  return entries.find(
    (entry): entry is NavGroupDef =>
      isNavGroup(entry) && entry.children.some((child) => isPathActive(pathname, child)),
  )?.label
}

/** Missing data (profile loading, older backend) keeps the item visible. */
export function isRetentionVisible(hasRetention: boolean | undefined): boolean {
  return hasRetention !== false
}

export function flattenNav(entries: AdminNavEntry[]): NavItemDef[] {
  return entries.flatMap((entry) => (isNavGroup(entry) ? entry.children : [entry]))
}

/** The docente sidebar entries; the retention letter is the only page that depends on the teacher. */
export function getDocenteNavEntries(hasRetention: boolean | undefined): AdminNavEntry[] {
  return docenteNav.map((entry) =>
    isNavGroup(entry)
      ? { ...entry, children: entry.children.filter((item) => item.to !== RETENTION_LETTER_PATH || isRetentionVisible(hasRetention)) }
      : entry,
  )
}

export function getDocenteNavItems(hasRetention: boolean | undefined): NavItemDef[] {
  return flattenNav(getDocenteNavEntries(hasRetention))
}

const routeTitles: Record<string, string> = {
  ...Object.fromEntries(
    [...flattenNav(adminNav), ...flattenNav(docenteNav)].map((item) => [
      item.to,
      item.label,
    ]),
  ),
  '/practice-planilla': 'Planilla',
  '/support/settings': 'Ajustes de soporte',
  '/portal/retention-letter': 'Carta de Retención',
}

export function getTitleFromPath(pathname: string): string {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname
  if (routeTitles[path]) return routeTitles[path]
  if (path.startsWith('/teachers/')) return 'Detalle de Docente'
  if (path.startsWith('/students/')) return 'Detalle de estudiante'
  return FALLBACK_TITLE
}
