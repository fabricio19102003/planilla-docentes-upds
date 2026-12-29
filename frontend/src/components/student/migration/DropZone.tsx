import { Camera, Check, TriangleAlert, Upload } from 'lucide-react'
import { useId, type ChangeEvent, type DragEvent, type RefObject } from 'react'

import { buttonVariants } from '@/components/ui/button'
import { useFinePointer } from '@/components/student/use-fine-pointer'
import type { MessageKey } from '@/i18n/student/core'
import { useStudentT } from '@/i18n/student/useStudentLanguage'
import type { DocumentDraft } from '@/lib/documentDraft'
import { sideList, type Side } from '@/lib/documentFlow'
import { ACCEPT, MAX_FILE_BYTES, dropProblem, fileProblem, formatSize } from '@/lib/migrationSubmissions'
import type { DocumentKind } from '@/lib/studentDocument'
import { cn } from '@/lib/utils'
import { SideDrawing, Thumbnail } from './SideDrawing'
import { SIDE_COPY, countKey, faceOf, hintOf } from './sideCopy'

/** Both sides together, each saying whether it is missing or ready; a tap goes to it. */
export function SideStrip({ sides, draft, current, serverSide, onGo }: {
  sides: number | null
  draft: DocumentDraft
  current?: Side
  /** The side the server refused on the last send. */
  serverSide: Side | null
  onGo: (side: Side) => void
}) {
  const t = useStudentT()
  return (
    <div className="df-strip" data-one={sides !== 2 || undefined}>
      {sideList(sides).map((side) => {
        const picked = draft.files[side]
        const bad = draft.problems[side] !== null || serverSide === side
        const face = faceOf(side, sides)
        return (
          <button key={side} type="button" className="df-chip" data-bad={bad || undefined}
            aria-current={current === side ? 'step' : undefined} onClick={() => onGo(side)}>
            {picked ? <Thumbnail picked={picked} label={t(SIDE_COPY[face].preview)} /> : <SideDrawing kind={face} />}
            <span>
              <b>{t(SIDE_COPY[face].name)}</b>
              {bad ? <span className="df-miss">{t('docflow.invalid')}</span>
                : picked ? <span className="df-ready"><Check aria-hidden="true" />{t('docflow.ready')}</span>
                  : <span className="df-miss">{t('docflow.missing')}</span>}
            </span>
          </button>
        )
      })}
    </div>
  )
}

interface SideProps {
  side: Side
  sides: number | null
  draft: DocumentDraft
  /** A file the student picked or dropped, already checked: taken or refused with its reason. */
  onFile: (side: Side, file: File) => void
  onProblem: (side: Side, problem: string) => void
}

function useChoose({ side, onFile, onProblem }: Pick<SideProps, 'side' | 'onFile' | 'onProblem'>) {
  const t = useStudentT()
  return (files: FileList | null) => {
    const first = files?.[0]
    if (!first) return
    const problem = dropProblem(files.length, t) ?? fileProblem(first, t)
    if (problem) onProblem(side, problem)
    else onFile(side, first)
  }
}

/** One side on its own screen: what goes in it, the drawing or the chosen file, and what was wrong with a refused one. */
export function SideBody({ side, sides, kind, draft, serverError, onGo, onFile, onProblem, headingRef }: SideProps & {
  kind: DocumentKind
  serverError: { side: Side; message: string } | null
  onGo: (side: Side) => void
  headingRef: RefObject<HTMLHeadingElement | null>
}) {
  const t = useStudentT()
  const errorId = useId()
  const choose = useChoose({ side, onFile, onProblem })
  const face = faceOf(side, sides)
  const picked = draft.files[side]
  const refused = draft.problems[side] ?? (serverError?.side === side ? serverError.message : null)
  const drop = {
    onDragOver: (event: DragEvent) => event.preventDefault(),
    onDrop: (event: DragEvent) => {
      event.preventDefault()
      if (!draft.sending) choose(event.dataTransfer.files)
    },
  }
  return (
    <>
      <SideStrip sides={sides} draft={draft} current={side} serverSide={serverError?.side ?? null} onGo={onGo} />
      <p className="df-legend">{t(countKey(sides, draft.files))}</p>
      <h2 ref={headingRef} tabIndex={-1}>{t(SIDE_COPY[face].title)}</h2>
      <p className="df-lead">{t(hintOf(face, kind))}</p>
      {picked ? (
        <div {...drop}>
          <div className="df-shot"><Thumbnail picked={picked} label={t(SIDE_COPY[face].preview)} /></div>
          <p className="df-fname">{picked.file.name}</p>
        </div>
      ) : (
        <div className="df-hero" data-bad={refused ? true : undefined} {...drop}><SideDrawing kind={face} /></div>
      )}
      {refused && (
        <p id={errorId} className="df-err" role="alert">
          <TriangleAlert aria-hidden="true" /><span><span className="sr-only">{t(SIDE_COPY[face].name)}: </span>{refused}</span>
        </p>
      )}
      <p className="df-hint">{t('drop.hint', { max: formatSize(MAX_FILE_BYTES) })}</p>
    </>
  )
}

/** The actions of a side: on a phone the camera first; with a file, «Cambiar». */
export function SideButtons({ side, sides, draft, onFile, onProblem }: SideProps) {
  const t = useStudentT()
  const finePointer = useFinePointer()
  const choose = useChoose({ side, onFile, onProblem })
  const copy = SIDE_COPY[faceOf(side, sides)]
  const onChange = (event: ChangeEvent<HTMLInputElement>) => {
    choose(event.target.files)
    event.target.value = ''
  }
  const input = (label: MessageKey, camera = false) => (
    <input type="file" aria-label={t(label)} onChange={onChange} disabled={draft.sending}
      {...(camera ? { accept: 'image/*', capture: 'environment' as const } : { accept: ACCEPT })} />
  )
  if (draft.files[side]) {
    return (
      <label className={cn(buttonVariants({ variant: 'ghost' }), 'df-btn df-file df-btn-text')}>
        <span>{t('docflow.change')}</span>{input(copy.change)}
      </label>
    )
  }
  return (
    <>
      {!finePointer && (
        <label className={cn(buttonVariants(), 'df-btn df-file')}>
          <Camera aria-hidden="true" /><span>{t('doc.camera')}</span>{input(copy.camera, true)}
        </label>
      )}
      <label className={cn(buttonVariants({ variant: finePointer ? 'default' : 'outline' }), 'df-btn df-file')}>
        <Upload aria-hidden="true" /><span>{t('upl.browse')}</span>{input(copy.choose)}
      </label>
    </>
  )
}
