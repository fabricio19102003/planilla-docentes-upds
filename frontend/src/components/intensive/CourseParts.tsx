/* eslint-disable react-refresh/only-export-components -- small presentational helpers of the course sheet, with the tokens they share. */
import { Snowflake, Sun } from 'lucide-react'
import { useEffect, useState, type ComponentType, type ReactNode } from 'react'

import { CountUp } from '@/components/shared/CountUp'
import { TONES } from '@/components/reenrollment/TicketParts'
import { blockLabel, sortBlocks, weekGrid, type CourseBlock } from '@/lib/intensiveCourses'
import type { Course } from '@/lib/intensiveStaff'
import type { SheetTone } from '@/lib/reenrollmentState'
import { cn } from '@/lib/utils'

type IconComponent = ComponentType<{ className?: string; 'aria-hidden'?: boolean }>

/** Header band of the course sheet by season: verano is warm (amber), invierno is cool (blue to cyan). Tokens only. */
export const SEASON_BAND: Record<'verano' | 'invierno' | 'other', {
  header: string; strip: string; pill: string; icon: IconComponent; tone: SheetTone; block: string
}> = {
  verano: {
    header: 'from-warning/30 via-warning/12 to-card',
    strip: 'bg-linear-to-r from-warning via-warning/70 to-warning/40',
    pill: 'bg-solid-warning text-white',
    icon: Sun,
    tone: 'warning',
    block: 'border-warning/45 bg-warning/22 text-warning-foreground dark:bg-warning/28',
  },
  invierno: {
    header: 'from-info/28 via-tone-cyan/12 to-card',
    strip: 'bg-linear-to-r from-info via-tone-cyan/80 to-tone-cyan/40',
    pill: 'bg-solid-info text-white',
    icon: Snowflake,
    tone: 'info',
    block: 'border-info/45 bg-info/18 text-info-foreground dark:bg-info/26',
  },
  other: {
    header: 'from-muted-foreground/20 via-muted to-card',
    strip: 'bg-muted-foreground/60',
    pill: 'bg-foreground/80 text-background',
    icon: Sun,
    tone: 'neutral',
    block: 'border-border bg-muted text-foreground',
  },
}

/** A value that starts at 0 and settles on `target` on the next frame, so a CSS transition draws the entrance. */
function useGrown(target: number): number {
  const [value, setValue] = useState(0)
  useEffect(() => {
    const frame = requestAnimationFrame(() => setValue(target))
    return () => cancelAnimationFrame(frame)
  }, [target])
  return value
}

const RING_STROKE: Partial<Record<SheetTone, string>> = { success: 'stroke-success', warning: 'stroke-warning', info: 'stroke-info', neutral: 'stroke-muted-foreground/50' }
const RING_RADIUS = 18
const RING_LENGTH = 2 * Math.PI * RING_RADIUS

/** Circular progress with its content in the middle; it fills on entrance and never animates under reduced motion. */
export function ProgressRing({ percent, tone, children }: { percent: number; tone: SheetTone; children: ReactNode }) {
  const grown = useGrown(percent)
  return (
    <span className="relative inline-flex size-12 shrink-0 items-center justify-center">
      <svg viewBox="0 0 44 44" className="size-full -rotate-90" aria-hidden="true">
        <circle cx="22" cy="22" r={RING_RADIUS} fill="none" strokeWidth="4" className="stroke-muted" />
        <circle
          cx="22" cy="22" r={RING_RADIUS} fill="none" strokeWidth="4" strokeLinecap="round"
          strokeDasharray={RING_LENGTH} strokeDashoffset={RING_LENGTH * (1 - grown / 100)}
          className={cn('transition-[stroke-dashoffset] duration-700 ease-out motion-reduce:transition-none', RING_STROKE[tone])}
        />
      </svg>
      <span className="absolute inset-0 flex items-center justify-center text-sm font-extrabold tabular-nums text-foreground">{children}</span>
    </span>
  )
}

type Enrollment = Pick<Course, 'paid_enrolled' | 'required_enrolled'>

const percentOf = ({ paid_enrolled: paid, required_enrolled: required }: Enrollment) =>
  required <= 0 ? 100 : Math.min(100, Math.round((paid / required) * 100))

/** The «Inscritos» chip: the ring shows how close the paid enrollments are to covering the course. */
export function EnrollmentChip({ course, hint, tone }: { course: Enrollment; hint: string; tone: SheetTone }) {
  return (
    <li className={cn('relative isolate flex min-w-0 items-center gap-2.5 overflow-hidden rounded-xl border bg-card px-2.5 py-1.5 shadow-xs/5 sm:px-3 sm:py-2', TONES[tone].chip)}>
      <span aria-hidden="true" className={cn('absolute inset-0 -z-10', TONES[tone].wash)} />
      <ProgressRing percent={percentOf(course)} tone={tone}><CountUp value={course.paid_enrolled} /></ProgressRing>
      <span className="min-w-0">
        <span className={cn('block text-[0.6875rem] font-bold uppercase tracking-wide', TONES[tone].text)}>Inscritos</span>
        <span className="block text-sm font-bold leading-tight text-foreground">{course.paid_enrolled} de {course.required_enrolled} necesarios</span>
        <span className="block text-xs text-muted-foreground">{hint}</span>
      </span>
    </li>
  )
}

/** How far the paid enrollments are from the number that opens the course: green once covered. */
export function EnrollmentMeter({ course }: { course: Enrollment }) {
  const grown = useGrown(percentOf(course))
  return (
    <div
      role="meter" aria-label="Inscritos que pagaron" aria-valuemin={0} aria-valuemax={Math.max(course.required_enrolled, course.paid_enrolled, 1)} aria-valuenow={course.paid_enrolled}
      aria-valuetext={`${course.paid_enrolled} inscritos de ${course.required_enrolled} necesarios`}
      className="h-2.5 overflow-hidden rounded-full bg-muted"
    >
      <div
        className={cn('h-full rounded-full transition-[width] duration-700 ease-out motion-reduce:transition-none', course.paid_enrolled >= course.required_enrolled ? 'bg-success' : 'bg-warning')}
        style={{ width: `${grown}%` }}
      />
    </div>
  )
}

/** A figure of the payments card: a tinted tile with an animated counter. */
export function CountTile({ label, value, tone }: { label: string; value: number; tone: SheetTone }) {
  return (
    <li className={cn('rounded-xl border px-3 py-2 transition-transform duration-150 hover:-translate-y-px active:scale-[0.98] motion-reduce:transition-none motion-reduce:hover:translate-y-0 motion-reduce:active:scale-100', TONES[tone].tint)}>
      <span className={cn('block text-[0.6875rem] font-bold uppercase tracking-wide', TONES[tone].text)}>{label}</span>
      <span className="block text-2xl font-extrabold leading-tight text-foreground"><CountUp value={value} /></span>
    </li>
  )
}

const HOUR_ROW_REM = 2

/**
 * Mini week (Lunes a Sábado) with each block of the course placed by day and hour. The grid is a picture (hidden from
 * assistive technology): the blocks are also listed as text below it, so the schedule reads the same without it.
 */
export function WeekGrid({ blocks, tone }: { blocks: Pick<CourseBlock, 'id' | 'weekday' | 'start_time' | 'end_time' | 'classroom'>[]; tone: 'verano' | 'invierno' | 'other' }) {
  const grid = weekGrid(blocks)
  const height = `${Math.max(9, grid.hours.length * HOUR_ROW_REM)}rem`
  const columns = grid.days.length
  return (
    <figure aria-label="Horario semanal" className="space-y-3">
      <div className="grid grid-cols-[2.25rem_1fr] gap-x-1 text-[0.6875rem]" aria-hidden="true" data-testid="week-grid">
        <span />
        <div className="grid text-center font-bold uppercase tracking-wide text-muted-foreground" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
          {grid.days.map((day) => <span key={day.value}>{day.short}</span>)}
        </div>
        <div className="relative" style={{ height }}>
          {grid.hours.map((hour, index) => (
            <span key={hour} className="absolute right-1 -translate-y-1/2 tabular-nums text-muted-foreground" style={{ top: `${(index / grid.hours.length) * 100}%` }}>
              {String(hour).padStart(2, '0')}
            </span>
          ))}
        </div>
        <div className="relative overflow-hidden rounded-lg border bg-muted/30" style={{ height }}>
          {grid.hours.map((hour, index) => (
            index > 0 && <span key={hour} className="absolute inset-x-0 h-px bg-border/70" style={{ top: `${(index / grid.hours.length) * 100}%` }} />
          ))}
          {grid.days.map((day, index) => (
            index > 0 && <span key={day.value} className="absolute inset-y-0 w-px bg-border/50" style={{ left: `${(index / columns) * 100}%` }} />
          ))}
          {grid.blocks.map((block) => (
            <span
              key={block.id}
              title={block.room ? `${block.label} · ${block.room}` : block.label}
              className={cn(
                'absolute flex flex-col justify-center overflow-hidden rounded-md border px-1 py-0.5 text-center leading-tight shadow-xs/5 transition-[transform,box-shadow] duration-150 hover:z-10 hover:scale-105 hover:shadow-md/12 active:scale-95 motion-reduce:transition-none motion-reduce:hover:scale-100 motion-reduce:active:scale-100',
                SEASON_BAND[tone].block,
              )}
              style={{
                top: `calc(${block.top}% + 1px)`, height: `calc(${block.height}% - 2px)`,
                left: `calc(${(block.dayIndex / columns) * 100}% + 2px)`, width: `calc(${100 / columns}% - 4px)`,
              }}
            >
              <span className="block truncate text-[0.5625rem] font-bold tabular-nums sm:text-[0.6875rem]">{block.label.split(' ')[1]?.split('–')[0]}</span>
              {block.room && <span className="block truncate text-[0.5625rem] font-semibold sm:text-[0.6875rem]">{block.room}</span>}
            </span>
          ))}
        </div>
      </div>
      <ul role="list" aria-label="Bloques del horario" className="flex flex-wrap gap-1.5">
        {sortBlocks(blocks).map((block) => (
          <li key={block.id} className={cn('rounded-full border px-2.5 py-0.5 text-xs font-semibold tabular-nums', SEASON_BAND[tone].block)}>{blockLabel(block)}</li>
        ))}
      </ul>
    </figure>
  )
}
