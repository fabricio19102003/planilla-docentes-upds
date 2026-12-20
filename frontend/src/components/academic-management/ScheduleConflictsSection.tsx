import { useMemo, useState } from 'react'
import { CalendarClock, TriangleAlert } from 'lucide-react'
import { Link, useSearchParams } from 'react-router-dom'

import { useScheduleConflicts } from '@/api/hooks/useScheduleConflicts'
import { useScheduleDrafts } from '@/api/hooks/useSchedulePlanner'
import type { ScheduleConflictsReport } from '@/api/types'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectGroup, SelectGroupLabel, SelectItem, SelectPopup, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { getTodayInBolivia } from '@/lib/boliviaDates'
import { causeDescription, causeTitle, clashLabel, countCauses, filterFreeSlots, groupClashes, weekdayLabel } from '@/lib/scheduleConflictsState'
import { apiErrorText } from '@/lib/teacherChangeState'

const SOURCE_ITEMS = [{ value: 'current', label: 'Vigente' }, { value: 'draft', label: 'Borrador' }]

function Summary({ report }: { report: ScheduleConflictsReport }) {
  // Causes, not pairs: one room with four groups at once is one problem to fix, not six.
  const causes = groupClashes(report.clashes).filter((cause) => cause.severity === 'conflict').length
  const items = [
    { label: 'Choques', value: causes, alert: causes > 0, hint: report.summary.conflicts !== causes ? `${report.summary.conflicts} pares de bloques` : undefined },
    { label: 'Avisos', value: report.summary.warnings, alert: false, hint: undefined },
    { label: 'Sin docente', value: report.summary.unassigned, alert: report.summary.unassigned > 0, hint: undefined },
    { label: `Docentes con más de ${report.load_threshold} h`, value: report.summary.overloaded_teachers, alert: report.summary.overloaded_teachers > 0, hint: undefined },
    { label: 'Bloques', value: report.summary.blocks, alert: false, hint: undefined },
  ]
  return (
    <dl className="grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
      {items.map((item) => (
        <div key={item.label} className={`rounded-lg border p-3 ${item.alert ? 'border-destructive/32 bg-destructive/4' : 'bg-card'}`}>
          <dt className="text-xs text-muted-foreground">{item.label}</dt>
          <dd className={`text-2xl font-semibold tabular-nums ${item.alert ? 'text-destructive-foreground' : 'text-foreground'}`}>{item.value}</dd>
          {item.hint && <p className="text-xs text-muted-foreground">{item.hint}</p>}
        </div>
      ))}
    </dl>
  )
}

const CLASH_KIND_ALL = 'all'

function Clashes({ report }: { report: ScheduleConflictsReport }) {
  const [kind, setKind] = useState(CLASH_KIND_ALL)
  const causes = useMemo(() => groupClashes(report.clashes), [report.clashes])
  const kinds = [...new Set(causes.map((cause) => cause.kind))]
  const kindItems = [{ value: CLASH_KIND_ALL, label: 'Todos los tipos' }, ...kinds.map((value) => ({ value, label: clashLabel(value) }))]
  const shown = kind === CLASH_KIND_ALL ? causes : causes.filter((cause) => cause.kind === kind)
  const planner = report.source === 'draft' && report.draft_id ? `/schedule-planner?draft=${report.draft_id}` : null
  if (!report.clashes.length) return <p className="text-sm text-muted-foreground">No hay choques de más de {report.tolerance_minutes} minutos.</p>
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          {countCauses(report.clashes)} {countCauses(report.clashes) === 1 ? 'causa' : 'causas'} en {report.clashes.length} {report.clashes.length === 1 ? 'par de bloques' : 'pares de bloques'}.
        </p>
        <Select value={kindItems.some((item) => item.value === kind) ? kind : CLASH_KIND_ALL} items={kindItems} onValueChange={(value) => setKind(value ?? CLASH_KIND_ALL)}>
          <SelectTrigger aria-label="Tipo de choque" className="w-48"><SelectValue /></SelectTrigger>
          <SelectPopup>{kindItems.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}</SelectPopup>
        </Select>
      </div>
      <Table>
        <caption className="sr-only">Choques de docentes, grupos y aulas</caption>
        <TableHeader>
          <TableRow>
            <TableHead>Tipo</TableHead>
            <TableHead>Dónde y cuándo</TableHead>
            <TableHead>Qué se superpone</TableHead>
            {planner && <TableHead><span className="sr-only">Acción</span></TableHead>}
          </TableRow>
        </TableHeader>
        <TableBody>
          {shown.map((cause) => (
            <TableRow key={cause.key}>
              <TableCell>
                <Badge variant={cause.severity === 'conflict' ? 'destructive' : 'outline'}>{clashLabel(cause.kind)}</Badge>
              </TableCell>
              <TableCell className="whitespace-normal font-medium">{causeTitle(cause)}</TableCell>
              <TableCell className="whitespace-normal">{causeDescription(cause)}</TableCell>
              {planner && (
                <TableCell className="text-right">
                  <Link to={planner} className="text-sm font-medium underline underline-offset-2">Abrir en el planificador</Link>
                </TableCell>
              )}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  )
}

function FreeSlots({ report }: { report: ScheduleConflictsReport }) {
  const [selection, setSelection] = useState('')
  const groups = useMemo(() => {
    const seen = new Map<string, string>()
    for (const item of report.free_slots.groups) {
      seen.set(`group:${item.semester}|${item.group_code}`, `${item.semester ?? '—'}.º ${item.group_code}`)
    }
    return [...seen]
  }, [report])
  const rooms = useMemo(() => [...new Set(report.free_slots.rooms.map((item) => item.classroom_code ?? ''))], [report])
  const slots = filterFreeSlots(report.free_slots, selection)
  const targetItems = [
    { value: null, label: 'Seleccione un grupo o un aula' },
    ...groups.map(([value, label]) => ({ value, label })),
    ...rooms.map((code) => ({ value: `room:${code}`, label: code })),
  ]
  return (
    <div className="flex flex-col gap-3">
      <div className="flex max-w-sm flex-col gap-1.5">
        <Label htmlFor="free-slots-target">Grupo o aula</Label>
        <Select value={selection || null} items={targetItems} onValueChange={(value) => setSelection(value ?? '')}>
          <SelectTrigger id="free-slots-target"><SelectValue placeholder="Seleccione un grupo o un aula" /></SelectTrigger>
          <SelectPopup>
            <SelectItem value={null}>Seleccione un grupo o un aula</SelectItem>
            <SelectGroup>
              <SelectGroupLabel>Grupos</SelectGroupLabel>
              {groups.map(([value, label]) => <SelectItem key={value} value={value}>{label}</SelectItem>)}
            </SelectGroup>
            <SelectGroup>
              <SelectGroupLabel>Aulas</SelectGroupLabel>
              {rooms.map((code) => <SelectItem key={code} value={`room:${code}`}>{code}</SelectItem>)}
            </SelectGroup>
          </SelectPopup>
        </Select>
      </div>
      {report.summary.blocks_without_room > 0 && selection.startsWith('room:') && (
        <p className="text-sm text-warning-foreground">
          {report.summary.blocks_without_room} bloques no tienen aula registrada (la teoría vigente sale de las designaciones); un aula puede figurar libre aunque se use.
        </p>
      )}
      {selection && (slots.length ? (
        <ul className="grid gap-1 text-sm sm:grid-cols-2 lg:grid-cols-3">
          {slots.map((item) => (
            <li key={`${item.weekday}-${item.start_time}`} className="rounded-md border bg-card px-3 py-2 tabular-nums">
              <span className="font-medium">{weekdayLabel(item.weekday)}</span> {item.start_time}–{item.end_time}
              <span className="text-muted-foreground"> · {item.minutes} min</span>
            </li>
          ))}
        </ul>
      ) : <p className="text-sm text-muted-foreground">No tiene horarios libres de {report.day_window.min_free_minutes} minutos o más.</p>)}
    </div>
  )
}

export function ScheduleConflictsSection() {
  // The planner links here with ?source=draft&draft=<id>&period=<period>.
  const [searchParams] = useSearchParams()
  const [period, setPeriod] = useState(() => searchParams.get('period') || 'II/2026')
  const [source, setSource] = useState<'current' | 'draft'>(() => {
    const requested = searchParams.get('source')
    return requested === 'draft' || requested === 'current' ? requested : 'current'
  })
  const [draftId, setDraftId] = useState<number | null>(() => Number(searchParams.get('draft')) || null)
  const [date, setDate] = useState(getTodayInBolivia())
  const [threshold, setThreshold] = useState(40)
  const drafts = useScheduleDrafts()
  const report = useScheduleConflicts({ period, source, draftId, date, threshold })
  const periodDrafts = (drafts.data ?? []).filter((item) => item.academic_period === period && item.status !== 'archived')
  const draftItems = [{ value: null, label: 'Seleccione un borrador' }, ...periodDrafts.map((item) => ({ value: String(item.id), label: item.name }))]
  const data = report.data

  return (
    <section aria-labelledby="conflicts-heading" className="flex flex-col gap-5">
      <div>
        <h2 id="conflicts-heading" className="flex items-center gap-2 text-xl font-semibold text-foreground">
          <CalendarClock aria-hidden="true" className="size-5 text-info-foreground" />Conflictos y huecos
        </h2>
        <p className="text-sm text-muted-foreground">
          Choques de docentes, grupos y aulas, horarios libres y carga semanal. Las superposiciones de hasta 5 minutos (cambio de aula) no cuentan como choque.
        </p>
      </div>

      <div className="grid gap-3 rounded-xl border bg-card p-4 sm:grid-cols-2 lg:grid-cols-5">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="conflicts-period">Período</Label>
          <Input id="conflicts-period" value={period} onChange={(event) => setPeriod(event.target.value.trim())} placeholder="II/2026" />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="conflicts-source">Fuente</Label>
          <Select value={source} items={SOURCE_ITEMS} onValueChange={(value) => setSource((value ?? 'current') as 'current' | 'draft')}>
            <SelectTrigger id="conflicts-source"><SelectValue /></SelectTrigger>
            <SelectPopup>
              {SOURCE_ITEMS.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}
            </SelectPopup>
          </Select>
        </div>
        {source === 'draft' && (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="conflicts-draft">Borrador</Label>
            <Select value={draftId ? String(draftId) : null} items={draftItems} onValueChange={(value) => setDraftId(Number(value) || null)}>
              <SelectTrigger id="conflicts-draft"><SelectValue /></SelectTrigger>
              <SelectPopup>
                {draftItems.map((item) => <SelectItem key={item.value ?? 'none'} value={item.value}>{item.label}</SelectItem>)}
              </SelectPopup>
            </Select>
          </div>
        )}
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="conflicts-date">Fecha</Label>
          <Input id="conflicts-date" type="date" value={date} onChange={(event) => setDate(event.target.value)} />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="conflicts-threshold">Alertar con más de (h/semana)</Label>
          <Input id="conflicts-threshold" type="number" min={1} max={80} value={threshold} onChange={(event) => setThreshold(Number(event.target.value))} />
        </div>
      </div>

      {source === 'draft' && !draftId && <p className="text-sm text-muted-foreground">Seleccione el borrador que desea revisar.</p>}
      {report.isLoading && <p className="text-sm text-muted-foreground">Analizando el horario…</p>}
      {report.isError && (
        <Alert variant="error">
          <TriangleAlert aria-hidden="true" />
          <AlertTitle>No se pudo analizar el horario</AlertTitle>
          <AlertDescription>{apiErrorText(report.error, 'Revise los filtros e intente nuevamente.')}</AlertDescription>
        </Alert>
      )}

      {data && (
        <>
          <Summary report={data} />
          <Card>
            <CardHeader>
              <CardTitle>Choques</CardTitle>
              <CardDescription>Primero los choques reales; los grupos divididos (teoría y práctica a la vez) se muestran como aviso.</CardDescription>
            </CardHeader>
            <CardContent><Clashes report={data} /></CardContent>
          </Card>
          {data.unassigned.length > 0 && (
            <Card>
              <CardHeader><CardTitle>Sin docente</CardTitle><CardDescription>Bloques sin docente asignado en la fecha elegida.</CardDescription></CardHeader>
              <CardContent>
                <ul className="flex flex-col gap-1 text-sm">
                  {data.unassigned.map((item) => (
                    <li key={item.key}>{item.subject_name} · {item.semester}.º {item.group_code} · {item.start_time}–{item.end_time}</li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          )}
          <Card>
            <CardHeader>
              <CardTitle>Carga docente</CardTitle>
              <CardDescription>Horas de clase por semana (duración ÷ hora académica). En rojo, quienes superan {data.load_threshold} h.</CardDescription>
            </CardHeader>
            <CardContent>
              <Table>
                <caption className="sr-only">Carga semanal por docente</caption>
                <TableHeader>
                  <TableRow>
                    <TableHead>Docente</TableHead>
                    <TableHead className="text-right">Bloques</TableHead>
                    <TableHead className="text-right">Horas por semana</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.teacher_loads.map((item) => (
                    <TableRow key={item.teacher_ci} className={item.over_threshold ? 'bg-destructive/4' : undefined}>
                      <TableCell className="font-medium">{item.teacher_name ?? item.teacher_ci}</TableCell>
                      <TableCell className="text-right tabular-nums">{item.blocks}</TableCell>
                      <TableCell className={`text-right tabular-nums ${item.over_threshold ? 'font-semibold text-destructive-foreground' : ''}`}>{item.weekly_hours}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Horarios libres</CardTitle>
              <CardDescription>
                Huecos de {data.day_window.min_free_minutes} minutos o más entre las {data.day_window.start_time} y las {data.day_window.end_time}, de lunes a sábado.
              </CardDescription>
            </CardHeader>
            <CardContent><FreeSlots report={data} /></CardContent>
          </Card>
        </>
      )}
    </section>
  )
}
