import { CalendarPlus, Sun } from 'lucide-react'
import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'

import { useIntensiveCourses, useIntensiveSettings } from '@/api/hooks/useIntensiveCourses'
import { CourseDialog, type CourseDialogTarget } from '@/components/intensive/CourseDialog'
import { CourseSheet } from '@/components/intensive/CourseSheet'
import { SettingsCard } from '@/components/intensive/SettingsCard'
import { TermFilterSelect } from '@/components/intensive/TermFilterSelect'
import { TicketSheet } from '@/components/intensive/TicketSheet'
import { TicketsPanel } from '@/components/intensive/TicketsPanel'
import { VIEWPORT_PAGE, VIEWPORT_TAB } from '@/components/reenrollment/TicketsViewport'
import { EmptyState } from '@/components/shared/EmptyState'
import { PageHeader } from '@/components/shared/PageHeader'
import { ViewSwitch } from '@/components/shared/ViewSwitch'
import { TableCard } from '@/components/shared/TableCard'
import { Alert, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from '@/components/ui/select'
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useStoredView } from '@/hooks/use-stored-view'
import { useIntensiveTerm } from '@/hooks/useIntensiveTerm'
import { formatShortDateInBolivia, getTodayInBolivia } from '@/lib/boliviaDates'
import type { StaffCourseFilters, StaffCourseStatus } from '@/lib/intensiveCourses'
import { courseStatusView, openingView, roomWarning, waitingCounts } from '@/lib/intensiveStaff'
import { formatBs } from '@/lib/reenrollmentState'
import { apiErrorMessage } from '@/lib/userCredentials'
import { cn } from '@/lib/utils'

const ALL = 'all'
const VIEW_STORAGE_KEY = 'intensive-tickets-view'
const STATUS_ITEMS = [
  { value: ALL, label: 'Todos' },
  { value: 'open', label: 'Abiertos' },
  { value: 'closed', label: 'Cerrados' },
  { value: 'cancelled', label: 'No abiertos' },
]

export function IntensiveCoursesPage() {
  const settings = useIntensiveSettings()
  const [term, setTerm] = useIntensiveTerm()
  const [status, setStatus] = useState<StaffCourseStatus | ''>('')
  const filters: StaffCourseFilters = { term_code: term, status }
  const courses = useIntensiveCourses(filters)
  // The period filter offers the periods that have courses, whatever the other filters leave on screen.
  const allCourses = useIntensiveCourses({ term_code: '', status: '' })
  const [dialog, setDialog] = useState<CourseDialogTarget | null>(null)
  const [tab, setTab] = useState<'courses' | 'tickets'>('courses')
  const [view, chooseView] = useStoredView(VIEW_STORAGE_KEY)
  // A financial ticket links to its enrollment with ?enrollment=<id>, or to its course with ?course=<id>.
  const [searchParams, setSearchParams] = useSearchParams()
  const linked = Number(searchParams.get('enrollment')) || null
  const [picked, setPicked] = useState<number | null>(null)
  const openCourse = picked ?? (Number(searchParams.get('course')) || null)
  const dropParam = (name: string) => {
    if (searchParams.has(name)) setSearchParams((current) => {
      const next = new URLSearchParams(current)
      next.delete(name)
      return next
    }, { replace: true })
  }
  const closeCourse = () => { setPicked(null); dropParam('course') }
  const closeLinked = () => dropParam('enrollment')
  const today = getTodayInBolivia()
  const configured = settings.data?.is_configured === true
  const list = courses.data ?? []

  // The «Solicitudes» list scrolls inside its own container while the header, tabs and filters stay in place.
  const fixedList = tab === 'tickets'
  return (
    <div className={cn('space-y-5', fixedList && VIEWPORT_PAGE)}>
      <PageHeader
        className={cn(fixedList && 'lg:mb-0')}
        title="Cursos intensivos"
        description="Cursos de verano e invierno. Abre el curso; los estudiantes lo piden y quedan inscritos al pagar. Se confirma cuando los inscritos cubren el pago docente."
        actions={(
          <>
            <Button variant="outline" render={<Link to="/payments" />}>Pagos</Button>
            <Button disabled={!configured} onClick={() => setDialog({ mode: 'create' })}>
              <CalendarPlus aria-hidden="true" />Abrir curso
            </Button>
          </>
        )}
      />
      {settings.data && !configured && (
        <Alert variant="warning"><AlertTitle>Configura los montos de cursos intensivos para poder abrir un curso.</AlertTitle></Alert>
      )}
      <Tabs value={tab} onValueChange={(value) => setTab(value as 'courses' | 'tickets')} className={cn(fixedList && 'lg:min-h-0 lg:flex-1')}>
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <TabsList>
            <TabsTrigger value="courses">Cursos</TabsTrigger>
            <TabsTrigger value="tickets">Solicitudes</TabsTrigger>
          </TabsList>
          {tab === 'tickets' && <ViewSwitch label="Vista de solicitudes" view={view} onChange={chooseView} />}
        </div>
        <TabsContent value="courses" className="space-y-5 pt-4">
        <SettingsCard />

        <div className="grid gap-3 rounded-lg border p-4 sm:grid-cols-2" role="search">
          <TermFilterSelect id="course-filter-term" value={term} courses={allCourses.data} onChange={setTerm} />
          <div>
            <Label htmlFor="course-filter-status">Estado</Label>
            <Select value={filters.status || ALL} items={STATUS_ITEMS}
              onValueChange={(value) => setStatus(value === ALL ? '' : (value ?? '') as StaffCourseStatus)}>
              <SelectTrigger id="course-filter-status"><SelectValue /></SelectTrigger>
              <SelectPopup>
                {STATUS_ITEMS.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}
              </SelectPopup>
            </Select>
          </div>
        </div>

        {courses.isError && <Alert variant="error"><AlertTitle>{apiErrorMessage(courses.error, 'No se pudieron cargar los cursos.')}</AlertTitle></Alert>}
        {courses.data && list.length === 0 ? (
          <EmptyState illustration="empty-search" icon={Sun} title="No hay cursos intensivos con estos filtros" description="Abre un curso de verano o invierno para que los estudiantes puedan pedirlo desde su portal." />
        ) : (
          <TableCard tableClassName="min-w-[860px]">
            <TableHeader>
              <TableRow className="bg-muted/40 hover:bg-muted/40">
                <TableHead className="px-4">Materia</TableHead>
                <TableHead className="px-4">Docente</TableHead>
                <TableHead className="px-4">Período</TableHead>
                <TableHead className="px-4">Inscritos para abrir</TableHead>
                <TableHead className="px-4">Precio</TableHead>
                <TableHead className="px-4">Estado</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {!courses.data && !courses.isError && <TableRow><TableCell colSpan={6} role="status" className="px-4 py-10 text-center text-muted-foreground">Cargando cursos…</TableCell></TableRow>}
              {list.map((course) => {
                const status = courseStatusView(course, today)
                const opening = openingView(course)
                const room = roomWarning(course)
                return (
                  <TableRow key={course.id} className="cursor-pointer" onClick={() => setPicked(course.id)}>
                    <TableCell className="px-4 py-3">
                      <button type="button" className="text-left font-medium text-foreground underline-offset-4 hover:underline" onClick={() => setPicked(course.id)}>{course.subject.name}</button>
                      <p className="text-xs text-muted-foreground">{course.subject.code}</p>
                    </TableCell>
                    <TableCell className="px-4 py-3">{course.teacher.full_name}</TableCell>
                    <TableCell className="px-4 py-3">{course.term_code}</TableCell>
                    <TableCell className="px-4 py-3 whitespace-normal">
                      <p className={cn('font-medium', opening.variant === 'success' ? 'text-success-foreground' : opening.variant === 'error' ? 'text-destructive-foreground' : 'text-warning-foreground')}>{opening.label}</p>
                      <p className="text-xs tabular-nums text-muted-foreground">
                        {[`${course.paid_enrolled} de ${course.required_enrolled} pagados`, ...waitingCounts(course)].join(' · ')}
                      </p>
                      <p className="text-xs text-muted-foreground">Inscripción {formatShortDateInBolivia(course.enrollment_starts_on)} al {formatShortDateInBolivia(course.enrollment_ends_on)} · paga hasta {formatShortDateInBolivia(course.payment_ends_on)}</p>
                      {(room || course.payment_warning) && (
                        <p className="mt-1 flex flex-wrap gap-1">
                          {room && <Badge variant="warning" size="sm" title={room}>Supera el aula</Badge>}
                          {course.payment_warning && course.status !== 'cancelled' && <Badge variant="warning" size="sm" title={course.payment_warning}>Sin plantilla de pago</Badge>}
                        </p>
                      )}
                    </TableCell>
                    <TableCell className="px-4 py-3 tabular-nums">{formatBs(course.price)}</TableCell>
                    <TableCell className="px-4 py-3"><Badge variant={status.variant}>{status.label}</Badge></TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </TableCard>
        )}
        </TabsContent>
        <TabsContent value="tickets" className={cn('pt-4', VIEWPORT_TAB)}>
          <TicketsPanel view={view} />
        </TabsContent>
      </Tabs>

      <CourseSheet courseId={openCourse} onClose={closeCourse} onEdit={(course) => setDialog({ mode: 'edit', course })} />
      <CourseDialog target={dialog} onClose={() => setDialog(null)} />
      <TicketSheet ticketId={linked} onClose={closeLinked} />
    </div>
  )
}
