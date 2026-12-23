import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useState } from 'react'

import {
  useAdminCancelClassroomReservation,
  useAdminClassroomReservations,
  type ClassroomReservation,
} from '@/api/hooks/useClassroomReservations'
import { DayReservationsList } from '@/components/classroom-reservations/DayReservationsList'
import { ReservationsDayGrid } from '@/components/classroom-reservations/ReservationsDayGrid'
import { ReserveOnBehalf } from '@/components/classroom-reservations/ReserveOnBehalf'
import { ConfirmAlertDialog } from '@/components/shared/ConfirmAlertDialog'
import { EmptyState } from '@/components/shared/EmptyState'
import { PageHeader } from '@/components/shared/PageHeader'
import { ScrollEdgeFades } from '@/components/shared/ScrollEdges'
import { Alert, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { SegmentedControl, SegmentedControlItem } from '@/components/ui/segmented-control'
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { toastManager } from '@/components/ui/toast'
import { useScrollEdges } from '@/hooks/use-scroll-edges'
import { formatDateInBolivia, getTodayInBolivia } from '@/lib/boliviaDates'
import { nextBookableDate } from '@/lib/classroomReservationDay'
import {
  buildingOptions,
  filterRoomsByBuilding,
  filterRoomsByType,
  groupRoomsByBuilding,
  roomHeading,
  shiftDate,
  weekdayName,
  type RoomTypeFilter,
} from '@/lib/classroomReservationsGrid'
import { apiErrorMessage } from '@/lib/userCredentials'

const TYPE_FILTERS: { value: RoomTypeFilter; label: string }[] = [
  { value: 'all', label: 'Todas' },
  { value: 'classroom', label: 'Aulas' },
  { value: 'laboratory', label: 'Laboratorios' },
]

export function ClassroomReservationsAdminPage() {
  // Rooms are not booked on Sundays, so that is not a useful first screen.
  const [date, setDate] = useState(() => nextBookableDate(getTodayInBolivia()))
  const [typeFilter, setTypeFilter] = useState<RoomTypeFilter>('all')
  const [building, setBuilding] = useState('all')
  const [focus, setFocus] = useState<{ roomId: number; tick: number } | null>(null)
  const [cancelling, setCancelling] = useState<ClassroomReservation | null>(null)
  const { ref: gridRef, edges: gridEdges, box: gridBox } = useScrollEdges('[data-scroll-shadow]')
  const day = useAdminClassroomReservations(date, date)
  const cancel = useAdminCancelClassroomReservation()

  const typed = filterRoomsByType(day.data?.classrooms ?? [], typeFilter)
  const rooms = filterRoomsByBuilding(typed, building)
  const buildings = buildingOptions(typed)
  const roomItems = groupRoomsByBuilding(rooms).flatMap((group) => group.rooms.map((item) => ({
    value: String(item.id), label: `${group.title} · ${roomHeading(item).label}`,
  })))
  const closeCancel = () => { setCancelling(null); cancel.reset() }
  const confirmCancel = () => {
    if (!cancelling) return
    cancel.mutate(cancelling.id, {
      onSuccess: () => {
        toastManager.add({ type: 'success', title: 'Reserva cancelada', description: `${cancelling.classroom.name} · ${formatDateInBolivia(cancelling.date)}` })
        closeCancel()
      },
    })
  }
  const visibleIds = new Set(rooms.map((room) => room.id))
  const reservations = (day.data?.reservations ?? []).filter((reservation) => visibleIds.has(reservation.classroom.id))
  const heading = `${weekdayName(date)} ${formatDateInBolivia(date)}`

  return (
    <div>
      <PageHeader
        title="Reservas de aulas"
        description="Reservas que los docentes hacen de aulas y laboratorios, por día y espacio."
      />

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-2">
          <Button type="button" variant="outline" size="icon" aria-label="Día anterior" onClick={() => setDate(shiftDate(date, -1))}><ChevronLeft aria-hidden="true" /></Button>
          <Button type="button" variant="outline" onClick={() => setDate(getTodayInBolivia())}>Hoy</Button>
          <Button type="button" variant="outline" size="icon" aria-label="Día siguiente" onClick={() => setDate(shiftDate(date, 1))}><ChevronRight aria-hidden="true" /></Button>
          <Input
            type="date"
            aria-label="Fecha"
            className="w-40"
            value={date}
            onChange={(event) => { if (event.target.value) setDate(event.target.value) }}
          />
        </div>
        <SegmentedControl aria-label="Tipo de espacio">
          {TYPE_FILTERS.map((filter) => (
            <SegmentedControlItem
              key={filter.value}
              aria-pressed={typeFilter === filter.value}
              data-pressed={typeFilter === filter.value ? '' : undefined}
              onClick={() => setTypeFilter(filter.value)}
            >
              {filter.label}
            </SegmentedControlItem>
          ))}
        </SegmentedControl>
        <Select value={buildings.some((item) => item.value === building) ? building : 'all'} items={buildings} onValueChange={(value) => setBuilding(value ?? 'all')}>
          <SelectTrigger aria-label="Edificio" className="w-48"><SelectValue /></SelectTrigger>
          <SelectPopup>{buildings.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}</SelectPopup>
        </Select>
        <Select value={null} items={roomItems} disabled={roomItems.length === 0} onValueChange={(value) => { if (value) setFocus((current) => ({ roomId: Number(value), tick: (current?.tick ?? 0) + 1 })) }}>
          <SelectTrigger aria-label="Ir a aula…" className="w-56"><SelectValue placeholder="Ir a aula…" /></SelectTrigger>
          <SelectPopup>{roomItems.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}</SelectPopup>
        </Select>
        <div className="sm:ml-auto"><ReserveOnBehalf rooms={day.data?.classrooms ?? []} defaultDate={date} /></div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="capitalize">{heading}</CardTitle>
          <CardDescription>
            {day.data ? `${reservations.length} ${reservations.length === 1 ? 'reserva' : 'reservas'} en ${rooms.length} ${rooms.length === 1 ? 'espacio' : 'espacios'}` : 'Cargando reservas...'}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          {day.isLoading && <Skeleton className="h-96 w-full rounded-lg" />}
          {day.isError && <Alert variant="error" role="alert"><AlertTitle>{apiErrorMessage(day.error, 'No se pudieron cargar las reservas.')}</AlertTitle></Alert>}
          {day.data && rooms.length === 0 && (
            <EmptyState title="Sin espacios para mostrar" description="No hay aulas ni laboratorios activos para el filtro elegido." />
          )}
          {day.data && rooms.length > 0 && (
            <>
              <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground" aria-label="Leyenda">
                <li className="flex items-center gap-1.5"><span className="size-2.5 rounded-sm bg-primary/40" />Aula</li>
                <li className="flex items-center gap-1.5"><span className="size-2.5 rounded-sm bg-info/60" />Laboratorio</li>
              </ul>
              <div ref={gridRef} className="relative">
                <ReservationsDayGrid rooms={rooms} reservations={reservations} label={`Reservas del ${heading}`} focus={focus} />
                <ScrollEdgeFades edges={gridEdges} box={gridBox} tone="shadow" />
              </div>
              <section aria-labelledby="day-reservations-heading" className="space-y-3">
                <h3 id="day-reservations-heading" className="text-sm font-semibold">Lista del día</h3>
                <DayReservationsList reservations={reservations} onCancel={setCancelling} />
              </section>
            </>
          )}
        </CardContent>
      </Card>

      <ConfirmAlertDialog
        summary={cancelling ? {
          title: 'Cancelar reserva',
          confirmLabel: 'Sí, cancelar reserva',
          tone: 'destructive',
          rows: [
            { label: 'Docente', value: cancelling.teacher_name },
            { label: 'Aula', value: cancelling.classroom.name },
            { label: 'Fecha', value: formatDateInBolivia(cancelling.date) },
            { label: 'Horario', value: `${cancelling.start_time} – ${cancelling.end_time}` },
          ],
          consequence: 'El aula queda libre y el docente deja de tenerla reservada. Queda registrado en la auditoría.',
          warning: cancel.isError ? apiErrorMessage(cancel.error, 'No se pudo cancelar la reserva.') : null,
        } : null}
        description="¿Seguro que quieres cancelar esta reserva?"
        cancelLabel="Conservar reserva"
        pending={cancel.isPending}
        onConfirm={confirmCancel}
        onCancel={closeCancel}
      />
    </div>
  )
}
