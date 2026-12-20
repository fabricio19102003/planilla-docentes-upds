import { CalendarPlus } from 'lucide-react'
import { useEffect, useState } from 'react'

import { useAcademicTeacherSearch } from '@/api/hooks/useAcademicManagement'
import { useAppSettings } from '@/api/hooks/useAppSettings'
import {
  useAdminCreateClassroomReservation,
  type ReservableClassroom,
} from '@/api/hooks/useClassroomReservations'
import { TeacherCombobox, type TeacherOption } from '@/components/academic-management/TeacherCombobox'
import { DurationStepper } from '@/components/classroom-reservations/DurationStepper'
import { ConfirmAlertDialog } from '@/components/shared/ConfirmAlertDialog'
import { Button } from '@/components/ui/button'
import { Dialog, DialogDescription, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toastManager } from '@/components/ui/toast'
import { formatDateInBolivia } from '@/lib/boliviaDates'
import { computeEndTime } from '@/lib/classroomReservations'
import { groupRoomsByBuilding, roomHeading } from '@/lib/classroomReservationsGrid'
import { TEACHER_SEARCH_PAGE_SIZE } from '@/lib/academicManagementState'
import { apiErrorMessage } from '@/lib/userCredentials'

interface Draft {
  teacher: TeacherOption | null
  roomId: string
  date: string
  start: string
  periods: number
}

const emptyDraft = (date: string): Draft => ({ teacher: null, roomId: '', date, start: '', periods: 1 })

/** «Reservar a nombre de un docente»: a form, then a summary the administration confirms; the server audits it. */
export function ReserveOnBehalf({ rooms, defaultDate }: { rooms: ReservableClassroom[]; defaultDate: string }) {
  const [stage, setStage] = useState<'closed' | 'form' | 'confirm'>('closed')
  const [draft, setDraft] = useState<Draft>(() => emptyDraft(defaultDate))
  const [search, setSearch] = useState('')
  const [debounced, setDebounced] = useState('')
  const [page, setPage] = useState(1)
  const create = useAdminCreateClassroomReservation()
  const settings = useAppSettings()
  const teachers = useAcademicTeacherSearch(debounced, page, 'active')

  useEffect(() => {
    const timer = window.setTimeout(() => { setDebounced(search.trim()); setPage(1) }, 300)
    return () => window.clearTimeout(timer)
  }, [search])

  const periodMinutes = settings.data?.academic_hour_minutes ?? 45
  const end = computeEndTime(draft.start, draft.periods, periodMinutes)
  const room = rooms.find((item) => String(item.id) === draft.roomId) ?? null
  const ready = draft.teacher !== null && room !== null && draft.date !== '' && end !== null
  const roomItems = groupRoomsByBuilding(rooms).flatMap((group) => group.rooms.map((item) => ({
    value: String(item.id), label: `${group.title} · ${roomHeading(item).label}`,
  })))
  const update = (patch: Partial<Draft>) => { create.reset(); setDraft((current) => ({ ...current, ...patch })) }

  const open = () => { create.reset(); setDraft(emptyDraft(defaultDate)); setSearch(''); setStage('form') }
  const submit = () => {
    if (!ready || !draft.teacher) return
    create.mutate(
      { classroom_id: Number(draft.roomId), date: draft.date, start_time: draft.start, periods: draft.periods, teacher_ci: draft.teacher.ci },
      {
        onSuccess: () => {
          toastManager.add({ type: 'success', title: 'Reserva creada', description: `${room?.name} · ${formatDateInBolivia(draft.date)} · ${draft.start} – ${end}` })
          setStage('closed')
        },
      },
    )
  }

  return (
    <>
      <Button type="button" onClick={open}><CalendarPlus aria-hidden="true" />Reservar a nombre de un docente</Button>

      <Dialog open={stage === 'form'} onOpenChange={(next) => { if (!next) setStage('closed') }}>
        <DialogPopup className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>Reservar a nombre de un docente</DialogTitle>
            <DialogDescription>La reserva queda confirmada para el docente elegido y se registra en la auditoría. Se aplican las mismas reglas que en el portal docente.</DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <form className="grid gap-4 sm:grid-cols-2" onSubmit={(event) => { event.preventDefault(); if (ready) setStage('confirm') }}>
              <div className="sm:col-span-2">
                <Label htmlFor="behalf-teacher">Docente</Label>
                <TeacherCombobox
                  id="behalf-teacher"
                  teachers={teachers.data?.items ?? []}
                  value={draft.teacher?.ci ?? ''}
                  onChange={(_ci, teacher) => update({ teacher: teacher ?? null })}
                  search={search}
                  onSearchChange={setSearch}
                  loading={teachers.isFetching}
                  page={page}
                  pageCount={Math.max(1, Math.ceil((teachers.data?.total ?? 0) / TEACHER_SEARCH_PAGE_SIZE))}
                  onPageChange={setPage}
                />
              </div>
              <div className="sm:col-span-2">
                <Label htmlFor="behalf-room">Aula o laboratorio</Label>
                <Select value={draft.roomId || null} items={roomItems} onValueChange={(value) => update({ roomId: value ?? '' })}>
                  <SelectTrigger id="behalf-room" aria-label="Aula o laboratorio" className="mt-1"><SelectValue placeholder="Seleccione un espacio" /></SelectTrigger>
                  <SelectPopup>{roomItems.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}</SelectPopup>
                </Select>
              </div>
              <div>
                <Label htmlFor="behalf-date">Día de la reserva</Label>
                <Input id="behalf-date" type="date" required value={draft.date} className="mt-1" onChange={(event) => update({ date: event.target.value })} />
              </div>
              <div>
                <Label htmlFor="behalf-start">Hora de inicio</Label>
                <Input id="behalf-start" type="time" step={300} required value={draft.start} className="mt-1" onChange={(event) => update({ start: event.target.value })} />
              </div>
              <div className="sm:col-span-2">
                <DurationStepper periods={draft.periods} periodMinutes={periodMinutes} onChange={(periods) => update({ periods })} />
                <p className="mt-1 text-xs text-muted-foreground">{end ? `Termina a las ${end}.` : 'Indique la hora de inicio para calcular el final.'}</p>
              </div>
              <div className="flex justify-end gap-2 sm:col-span-2">
                <Button type="button" variant="outline" onClick={() => setStage('closed')}>Cancelar</Button>
                <Button type="submit" disabled={!ready}>Revisar reserva</Button>
              </div>
            </form>
          </DialogPanel>
        </DialogPopup>
      </Dialog>

      <ConfirmAlertDialog
        summary={stage === 'confirm' && draft.teacher && room ? {
          title: 'Reservar a nombre de un docente',
          confirmLabel: 'Reservar',
          rows: [
            { label: 'Docente', value: draft.teacher.full_name },
            { label: 'Aula', value: room.name },
            { label: 'Fecha', value: formatDateInBolivia(draft.date) },
            { label: 'Horario', value: `${draft.start} – ${end ?? ''}` },
          ],
          consequence: 'La reserva queda confirmada a nombre del docente y el aula deja de estar libre en ese horario. Queda registrado en la auditoría.',
          warning: create.isError ? apiErrorMessage(create.error, 'No se pudo crear la reserva.') : null,
        } : null}
        description="Revise los datos antes de confirmar."
        pending={create.isPending}
        onConfirm={submit}
        onCancel={() => { create.reset(); setStage('form') }}
      />
    </>
  )
}
