import { useEffect, useRef } from 'react'

import type { ClassroomReservation, ReservableClassroom } from '@/api/hooks/useClassroomReservations'
import {
  GRID_DAY_END,
  GRID_DAY_START,
  blockPosition,
  groupReservationsByRoom,
  groupRoomsByBuilding,
  gridHourMarks,
  roomHeading,
} from '@/lib/classroomReservationsGrid'
import { toMinutes } from '@/lib/classroomReservations'
import { cn } from '@/lib/utils'

const PIXELS_PER_MINUTE = 1.3
const COMPACT_MINUTES = 40
const GRID_HEIGHT = ((toMinutes(GRID_DAY_END) ?? 0) - (toMinutes(GRID_DAY_START) ?? 0)) * PIXELS_PER_MINUTE

function reservationTitle(reservation: ClassroomReservation): string {
  return [
    reservation.teacher_name,
    `${reservation.start_time}–${reservation.end_time} · ${reservation.academic_periods} ${reservation.academic_periods === 1 ? 'período' : 'períodos'}`,
    `Aula: ${reservation.classroom.name}`,
  ].join('\n')
}

function blockTone(reservation: ClassroomReservation): string {
  return reservation.classroom.classroom_type === 'laboratory'
    ? 'border-info/50 bg-info/12 text-info-foreground'
    : 'border-primary/40 bg-primary/10 text-foreground'
}

interface ReservationsDayGridProps {
  rooms: ReservableClassroom[]
  reservations: ClassroomReservation[]
  label: string
  /** Scrolls this room's column into view; a new `tick` repeats the scroll for the same room. */
  focus?: { roomId: number; tick: number } | null
}

const ROOM_COLUMN = '6.5rem'
const TIME_COLUMN = '4rem'

export function ReservationsDayGrid({ rooms: unordered, reservations, label, focus = null }: ReservationsDayGridProps) {
  const groups = groupRoomsByBuilding(unordered)
  const rooms = groups.flatMap((group) => group.rooms)
  const byRoom = groupReservationsByRoom(reservations)
  const marks = gridHourMarks()
  const container = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!focus || !container.current) return
    const header = container.current.querySelector<HTMLElement>(`[data-room-id="${focus.roomId}"]`)
    if (!header) return
    const area = container.current.getBoundingClientRect()
    const target = header.getBoundingClientRect()
    const timeColumn = container.current.querySelector<HTMLElement>('[data-time-column]')?.getBoundingClientRect().width ?? 0
    container.current.scrollTo({ left: container.current.scrollLeft + (target.left - area.left) - timeColumn - 8, behavior: 'smooth' })
  }, [focus])

  return (
    <div ref={container} data-scroll-shadow className="max-h-[calc(100dvh-14rem)] min-h-96 overflow-auto rounded-xl border bg-card" role="region" aria-label={label} tabIndex={0}>
      <div className="grid" style={{ gridTemplateColumns: `${TIME_COLUMN} repeat(${rooms.length}, minmax(${ROOM_COLUMN}, 1fr))`, minWidth: `calc(${TIME_COLUMN} + ${rooms.length} * ${ROOM_COLUMN})` }}>
        <div data-time-column className="sticky left-0 top-0 z-30 border-b bg-muted" style={{ gridRow: 'span 2' }} />
        {groups.map((group) => (
          <div
            key={`${group.building}-${group.title}`}
            className="sticky top-0 z-20 flex h-[1.875rem] items-center justify-center truncate border-b border-l bg-muted px-2 text-xs font-semibold tracking-wide text-foreground"
            style={{ gridColumn: `span ${group.rooms.length}` }}
          >
            {group.title}
          </div>
        ))}
        {rooms.map((room) => (
          <div
            key={room.id}
            data-room-id={room.id}
            className="sticky top-[1.875rem] z-20 flex h-9 items-center justify-center border-b border-l bg-muted px-1.5 text-center"
            title={`${room.name} · capacidad ${room.capacity ?? '—'}`}
          >
            <p className="truncate text-xs font-medium text-muted-foreground">{roomHeading(room).label}</p>
          </div>
        ))}

        <div className="sticky left-0 z-10 border-r bg-card" style={{ height: GRID_HEIGHT }} aria-hidden="true">
          {marks.map((mark) => (
            <span key={mark.time} className="absolute right-2 -translate-y-1/2 text-[11px] tabular-nums text-muted-foreground" style={{ top: `${mark.top}%` }}>{mark.time}</span>
          ))}
        </div>
        {rooms.map((room) => (
          <div key={room.id} className="relative border-l" style={{ height: GRID_HEIGHT }}>
            {marks.map((mark) => (
              <div key={mark.time} aria-hidden="true" className="absolute inset-x-0 border-t border-border" style={{ top: `${mark.top}%` }} />
            ))}
            <ul aria-label={`Reservas de ${room.name}`}>
              {(byRoom.get(room.id) ?? []).map((reservation) => {
                const { top, height } = blockPosition(reservation.start_time, reservation.end_time)
                const minutes = (toMinutes(reservation.end_time) ?? 0) - (toMinutes(reservation.start_time) ?? 0)
                return (
                  <li
                    key={reservation.id}
                    title={reservationTitle(reservation)}
                    className={cn('absolute inset-x-1 overflow-hidden rounded-md border border-l-4 px-1.5 py-1 text-[11px] leading-tight shadow-sm', blockTone(reservation))}
                    style={{ top: `${top}%`, height: `calc(${height}% - 2px)` }}
                  >
                    <p className="truncate font-semibold">{reservation.teacher_name}</p>
                    <p className={cn('tabular-nums opacity-80', minutes < COMPACT_MINUTES && 'hidden')}>{reservation.start_time}–{reservation.end_time}</p>
                  </li>
                )
              })}
            </ul>
          </div>
        ))}
      </div>
    </div>
  )
}
