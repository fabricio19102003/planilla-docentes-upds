import { ChevronDown } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Menu, MenuGroup, MenuGroupLabel, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from '@/components/ui/menu'

/** "Seleccionar por…": every block of a teacher, the blocks without teacher and the ones in a clash. */
export function SelectBlocksMenu({
  teachers,
  withoutTeacherIds,
  clashIds,
  onSelect,
}: {
  teachers: Array<{ teacher_ci: string; teacher_name: string; block_ids: number[] }>
  withoutTeacherIds: number[]
  clashIds: number[]
  onSelect: (ids: number[]) => void
}) {
  const empty = !teachers.length && !withoutTeacherIds.length && !clashIds.length
  return (
    <Menu>
      <MenuTrigger render={<Button type="button" variant="outline" size="sm" disabled={empty} />}>
        Seleccionar por…
        <ChevronDown aria-hidden="true" />
      </MenuTrigger>
      <MenuPopup align="end" className="max-h-80 min-w-64">
        <MenuGroup>
          <MenuGroupLabel>Según el estado del horario</MenuGroupLabel>
          <MenuItem disabled={!clashIds.length} onClick={() => onSelect(clashIds)}>
            Bloques con choque ({clashIds.length})
          </MenuItem>
          <MenuItem disabled={!withoutTeacherIds.length} onClick={() => onSelect(withoutTeacherIds)}>
            Bloques sin docente ({withoutTeacherIds.length})
          </MenuItem>
        </MenuGroup>
        {teachers.length > 0 && (
          <>
            <MenuSeparator />
            <MenuGroup>
              <MenuGroupLabel>Todos los bloques de un docente</MenuGroupLabel>
              {teachers.map((teacher) => (
                <MenuItem key={teacher.teacher_ci} onClick={() => onSelect(teacher.block_ids)}>
                  Seleccionar todos los bloques de {teacher.teacher_name} ({teacher.block_ids.length})
                </MenuItem>
              ))}
            </MenuGroup>
          </>
        )}
      </MenuPopup>
    </Menu>
  )
}
