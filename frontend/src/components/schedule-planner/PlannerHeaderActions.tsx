import { ChevronDown, History, Plus, Upload, UserRoundCog } from 'lucide-react'
import { useState } from 'react'

import type { AcademicProgram } from '@/api/types'
import { DesignationBootstrapDialog } from '@/components/academic-management/DesignationBootstrapDialog'
import { Button } from '@/components/ui/button'
import { Menu, MenuItem, MenuPopup, MenuTrigger } from '@/components/ui/menu'

/** The two frequent actions stay in view; the rest sit under «Más acciones» so the title keeps its line. */
export function PlannerHeaderActions({
  programs,
  editable,
  onDraftCreated,
  onHistory,
  onReplaceTeacher,
  onReview,
  onNewDraft,
}: {
  programs: AcademicProgram[]
  editable: boolean
  onDraftCreated: (draftId: number) => void
  onHistory: () => void
  onReplaceTeacher: () => void
  onReview: () => void
  onNewDraft: () => void
}) {
  const [bootstrapOpen, setBootstrapOpen] = useState(false)
  return (
    <>
      <DesignationBootstrapDialog programs={programs} onContinue={onDraftCreated} open={bootstrapOpen} onOpenChange={setBootstrapOpen} showTrigger={false} />
      <Menu>
        <MenuTrigger render={<Button variant="outline" />}>
          Más acciones<ChevronDown aria-hidden="true" />
        </MenuTrigger>
        <MenuPopup align="end" className="min-w-56">
          <MenuItem onClick={() => setBootstrapOpen(true)}><Upload aria-hidden="true" />Importación inicial</MenuItem>
          <MenuItem onClick={onHistory}><History aria-hidden="true" />Historial de publicaciones</MenuItem>
          {editable && <MenuItem onClick={onReplaceTeacher}><UserRoundCog aria-hidden="true" />Reemplazar docente</MenuItem>}
        </MenuPopup>
      </Menu>
      {editable && <Button variant="outline" onClick={onReview}>Revisar publicación</Button>}
      <Button onClick={onNewDraft}><Plus aria-hidden="true" />Nuevo borrador</Button>
    </>
  )
}
