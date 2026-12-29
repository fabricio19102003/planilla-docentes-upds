import type { MessageKey } from '@/i18n/student/core'
import type { DocumentDraft } from '@/lib/documentDraft'
import { missingSides, type Side } from '@/lib/documentFlow'
import type { DocumentKind } from '@/lib/studentDocument'
import type { DrawingKind } from './SideDrawing'

// A document with one side is the whole entry sheet; with two, a card with front and back.
export type Face = DrawingKind

export const faceOf = (side: Side, sides: number | null): Face => (sides === 1 ? 'sheet' : side)

export const SIDE_COPY: Record<Face, Record<'name' | 'title' | 'camera' | 'choose' | 'change' | 'preview', MessageKey>> = {
  front: { name: 'doc.front', title: 'docflow.title.front', camera: 'doc.cameraFront', choose: 'doc.inputFront', change: 'docflow.change.front', preview: 'docflow.preview.front' },
  back: { name: 'doc.back', title: 'docflow.title.back', camera: 'doc.cameraBack', choose: 'doc.inputBack', change: 'docflow.change.back', preview: 'docflow.preview.back' },
  sheet: { name: 'docflow.step.sheet', title: 'docflow.title.sheet', camera: 'docflow.camera.sheet', choose: 'docflow.choose.sheet', change: 'docflow.change.sheet', preview: 'docflow.preview.sheet' },
}

export const sideName = (side: Side, sides: number | null): MessageKey => SIDE_COPY[faceOf(side, sides)].name

export function hintOf(face: Face, kind: DocumentKind): MessageKey {
  if (face === 'sheet') return 'docflow.hint.sheet'
  if (face === 'front') return kind === 'cedula' ? 'doc.frontHint' : 'docflow.hint.front'
  return kind === 'cedula' ? 'doc.backHint' : 'docflow.hint.back'
}

export function countKey(sides: number | null, files: DocumentDraft['files']): MessageKey {
  const missing = missingSides({ sides, files: { front: files.front !== null, back: files.back !== null } })
  if (missing.length === 0) return sides === 2 ? 'docflow.count.both' : 'docflow.count.one'
  if (sides !== 2) return 'docflow.count.missingFile'
  if (missing.length === 2) return 'docflow.count.missingBoth'
  return missing[0] === 'front' ? 'docflow.count.missingFront' : 'docflow.count.missingBack'
}
