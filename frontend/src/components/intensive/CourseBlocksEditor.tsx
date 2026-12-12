import { Plus, Trash2 } from 'lucide-react'

import { useAcademicCollection } from '@/api/hooks/useAcademicManagement'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from '@/components/ui/select'
import { WEEKDAYS, blockProblems, emptyBlock, newBlockKey, type BlockForm } from '@/lib/intensiveCourses'

const NO_CLASSROOM = 'none'

/** Weekly schedule of a course: one row per block (day, start, end, optional classroom) with inline validation. */
export function CourseBlocksEditor({ blocks, onChange }: { blocks: BlockForm[]; onChange: (blocks: BlockForm[]) => void }) {
  const classrooms = useAcademicCollection('classrooms')
  const problems = blockProblems(blocks)
  const classroomItems = [
    { value: NO_CLASSROOM, label: 'Sin aula' },
    ...(classrooms.data ?? []).filter((classroom) => classroom.active).map((classroom) => ({ value: String(classroom.id), label: `${classroom.code} · ${classroom.name}` })),
  ]
  const update = (rowKey: string, patch: Partial<BlockForm>) => onChange(blocks.map((row) => (row.key === rowKey ? { ...row, ...patch } : row)))

  return (
    <fieldset className="min-w-0 space-y-3">
      <legend className="text-sm font-medium text-foreground">Horario semanal</legend>
      {blocks.length === 0 && (
        <p className="text-sm text-muted-foreground">Sin bloques todavía. Sin fechas ni horario el curso se muestra como «Fechas por definir».</p>
      )}
      <ul className="space-y-3">
        {blocks.map((row, index) => {
          const number = index + 1
          const problem = problems[index]
          return (
            <li key={row.key} className="space-y-2 rounded-lg border p-3" aria-label={`Bloque ${number}`}>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-[minmax(9rem,1.2fr)_minmax(6.5rem,1fr)_minmax(6.5rem,1fr)_minmax(9rem,1.6fr)_auto] sm:items-end">
                <div className="col-span-2 sm:col-span-1">
                  <Label htmlFor={`block-day-${row.key}`}>Día<span className="sr-only"> del bloque {number}</span></Label>
                  <Select value={row.weekday || null} items={WEEKDAYS} onValueChange={(value) => update(row.key, { weekday: value ?? '' })}>
                    <SelectTrigger id={`block-day-${row.key}`}><SelectValue placeholder="Elegí el día" /></SelectTrigger>
                    <SelectPopup>
                      {WEEKDAYS.map((day) => <SelectItem key={day.value} value={day.value}>{day.label}</SelectItem>)}
                    </SelectPopup>
                  </Select>
                </div>
                <div>
                  <Label htmlFor={`block-start-${row.key}`}>Inicio<span className="sr-only"> del bloque {number}</span></Label>
                  <Input id={`block-start-${row.key}`} type="time" value={row.start_time} onChange={(event) => update(row.key, { start_time: event.target.value })} />
                </div>
                <div>
                  <Label htmlFor={`block-end-${row.key}`}>Fin<span className="sr-only"> del bloque {number}</span></Label>
                  <Input id={`block-end-${row.key}`} type="time" value={row.end_time} onChange={(event) => update(row.key, { end_time: event.target.value })} />
                </div>
                <div className="col-span-2 sm:col-span-1">
                  <Label htmlFor={`block-room-${row.key}`}>Aula<span className="sr-only"> del bloque {number}</span></Label>
                  <Select value={row.classroom_id || NO_CLASSROOM} items={classroomItems}
                    onValueChange={(value) => update(row.key, { classroom_id: !value || value === NO_CLASSROOM ? '' : value })}>
                    <SelectTrigger id={`block-room-${row.key}`}><SelectValue /></SelectTrigger>
                    <SelectPopup>
                      {classroomItems.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}
                    </SelectPopup>
                  </Select>
                </div>
                <Button type="button" variant="ghost" size="icon" className="col-span-2 justify-self-end sm:col-span-1" aria-label={`Quitar bloque ${number}`}
                  onClick={() => onChange(blocks.filter((candidate) => candidate.key !== row.key))}>
                  <Trash2 aria-hidden="true" />
                </Button>
              </div>
              {problem && <p role="alert" className="text-sm text-destructive-foreground">{problem}</p>}
            </li>
          )
        })}
      </ul>
      <Button type="button" variant="outline" size="sm" onClick={() => onChange([...blocks, emptyBlock(newBlockKey())])}>
        <Plus aria-hidden="true" />Agregar bloque
      </Button>
    </fieldset>
  )
}
