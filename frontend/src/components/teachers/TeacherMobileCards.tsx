import { Link } from 'react-router-dom'

import type { Teacher } from '@/api/types'
import { PersonAvatar } from '@/components/shared/PersonAvatar'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { TeacherTypeBadge } from '@/components/shared/TeacherTypeBadge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Skeleton } from '@/components/ui/skeleton'
import { teacherTypeLabel } from '@/domain/teacherTypes'
import { CHECKBOX_HIT_AREA } from '@/lib/touchTarget'

function SkeletonCards() {
  return Array.from({ length: 3 }, (_, index) => (
    <Card key={index} aria-hidden="true" className="gap-3 p-4">
      <div className="flex items-center gap-3"><Skeleton className="size-7 rounded-full" /><Skeleton className="h-4 w-40" /></div>
      <Skeleton className="h-4 w-52" />
      <Skeleton className="h-5 w-24" />
    </Card>
  ))
}

/** The teachers list on a phone: one card per teacher, so nothing hides behind a sideways scroll (the table is the wide layout). */
export function TeacherMobileCards({ items, loading, selected, onToggle }: {
  items: Teacher[]
  loading: boolean
  selected: ReadonlySet<string>
  onToggle: (teacher: Teacher, checked: boolean) => void
}) {
  return (
    <ul className="space-y-3 p-4" aria-label="Docentes">
      {loading && <li role="status" className="sr-only">Cargando docentes…</li>}
      {loading && <SkeletonCards />}
      {!loading && items.map((teacher) => (
        <Card key={teacher.ci} render={<li />} className="gap-3 p-4" data-state={selected.has(teacher.ci) ? 'selected' : undefined}>
          <div className="flex items-start gap-3">
            <Checkbox
              className={`mt-1 ${CHECKBOX_HIT_AREA}`}
              aria-label={`Seleccionar a ${teacher.full_name}`}
              checked={selected.has(teacher.ci)}
              onCheckedChange={(checked) => onToggle(teacher, Boolean(checked))}
            />
            <PersonAvatar name={teacher.full_name} colorKey={teacher.ci} size="sm" />
            <div className="min-w-0 flex-1">
              <Link to={`/teachers/${teacher.ci}`} className="break-words rounded-sm font-medium text-foreground outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">
                {teacher.full_name}
              </Link>
              <p className="text-xs tabular-nums text-muted-foreground">{teacher.ci}</p>
            </div>
            {teacher.is_active === false && <StatusBadge tone="warning">De baja</StatusBadge>}
          </div>
          <dl className="space-y-1.5 text-sm">
            <div className="flex justify-between gap-4">
              <dt className="text-muted-foreground">Correo</dt>
              <dd className="min-w-0 break-all text-right text-foreground">{teacher.email ?? '—'}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-muted-foreground">Profesión</dt>
              <dd className="min-w-0 text-right text-foreground">{teacher.profession ?? '—'}</dd>
            </div>
            <div className="flex items-center justify-between gap-4">
              <dt className="text-muted-foreground">Tipo</dt>
              <dd><TeacherTypeBadge type={teacher.external_permanent} label={teacherTypeLabel(teacher.external_permanent)} /></dd>
            </div>
          </dl>
          <Button variant="link" size="sm" className="justify-start px-0 text-primary" render={<Link to={`/teachers/${teacher.ci}`} />}>
            Ver más →
          </Button>
        </Card>
      ))}
    </ul>
  )
}
