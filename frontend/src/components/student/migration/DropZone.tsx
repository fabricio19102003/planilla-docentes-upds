import { Camera } from 'lucide-react'
import { useEffect, useId, useMemo, useRef, type DragEvent } from 'react'

import { FileUpload, type FileUploadItem } from '@/components/beui/file-upload'
import { useFinePointer } from '@/components/student/use-fine-pointer'
import { LocaleProvider } from '@/lib/beui/i18n'
import { useStudentLanguage } from '@/i18n/student/useStudentLanguage'
import { ACCEPT, MAX_FILE_BYTES, dropProblem, fileProblem, formatSize, uploadQueueState, type UploadPhase } from '@/lib/migrationSubmissions'

interface DropZoneProps {
  /** The chosen file, shown as the only row of the queue until it is removed. */
  file: File | null
  phase: UploadPhase
  /** Real upload percent while sending; null while the browser does not know the total. */
  percent: number | null
  /** Why the upload failed, shown on the row. */
  error: string | null
  /** Why the last chosen file was not taken (type, size, several files). */
  problem: string | null
  disabled?: boolean
  /** Heading of the drop area and accessible name of its file input, when there is more than one zone. */
  title?: string
  inputLabel?: string
  cameraLabel?: string
  /** False for a zone that must leave a pasted file to another one. */
  acceptsPaste?: boolean
  onFile: (file: File) => void
  onRemove: () => void
  onRetry: () => void
  onProblem: (message: string | null) => void
}

const LOCALES = { es: 'es-BO', 'pt-BR': 'pt-BR' } as const

/** The beUI upload queue, limited to one file: drag, drop, paste, browse or, on phones, the camera; the row shows the real upload progress. */
export function DropZone({ file, phase, percent, error, problem, disabled = false, title, inputLabel, cameraLabel, acceptsPaste = true, onFile, onRemove, onRetry, onProblem }: DropZoneProps) {
  const { lang, t } = useStudentLanguage()
  const finePointer = useFinePointer()
  const problemId = useId()
  // The queue keeps the first file of a drop; how many came with it decides whether to ask for one at a time.
  const offered = useRef(1)

  const choose = (files: File[], count: number) => {
    const first = files[0]
    const message = dropProblem(count, t) ?? (first ? fileProblem(first, t) : null)
    onProblem(message)
    if (!message && first) onFile(first)
  }

  const chooseRef = useRef(choose)
  useEffect(() => {
    chooseRef.current = choose
  })
  // A pasted screenshot or file anywhere on the page goes to the queue, unless it is full or the upload is running.
  useEffect(() => {
    if (disabled || file || !acceptsPaste) return undefined
    const onPaste = (event: ClipboardEvent) => {
      const files = Array.from(event.clipboardData?.files ?? [])
      if (files.length === 0) return
      event.preventDefault()
      chooseRef.current(files, files.length)
    }
    document.addEventListener('paste', onPaste)
    return () => document.removeEventListener('paste', onPaste)
  }, [disabled, file, acceptsPaste])

  const item = useMemo<FileUploadItem[]>(() => {
    if (!file) return []
    const state = uploadQueueState(phase, percent, error)
    return [{ id: `${file.name}-${file.size}-${file.lastModified}`, name: file.name, size: file.size, type: file.type, file, ...state }]
  }, [file, phase, percent, error])

  return (
    <div className="gt-zone">
    <div className="gt-upload" onDropCapture={(event: DragEvent) => { offered.current = event.dataTransfer.files.length }}
      onChangeCapture={() => { offered.current = 1 }}>
      <LocaleProvider locale={LOCALES[lang]}>
        <FileUpload
          value={item}
          onValueChange={() => undefined}
          multiple={false}
          maxFiles={1}
          accept={ACCEPT}
          disabled={disabled}
          variant="centered"
          classNames={phase === 'error' ? { meta: 'text-destructive-foreground' } : undefined}
          title={title ?? t('drop.idle')}
          description={t('drop.hint', { max: formatSize(MAX_FILE_BYTES) })}
          browseLabel={t('upl.browse')}
          labels={{
            input: inputLabel ?? t('upl.input'),
            limitTitle: t('upl.limitTitle'),
            limitDescription: t('upl.limitDescription'),
            queued: t('upl.queued'),
            uploading: t('upl.uploading'),
            success: t('upl.success'),
            error: t('upl.error'),
            retry: t('upl.retry'),
            remove: t('upl.remove'),
            progress: t('upl.progress'),
          }}
          onFilesAdded={(_items, files) => { choose(files, offered.current); offered.current = 1 }}
          onRemove={onRemove}
          onRetry={onRetry}
        />
      </LocaleProvider>
      {problem && <p id={problemId} className="gt-upload-problem" role="alert">{problem}</p>}
    </div>
    {/* `capture` opens the camera straight away; the zone above still offers the gallery and PDF files. */}
    {!finePointer && !file && !disabled && (
      <label className="gt-camera">
        <Camera aria-hidden="true" />{cameraLabel ?? t('doc.camera')}
        <input type="file" accept="image/*" capture="environment" className="gt-sr"
          onChange={(event) => {
            const files = Array.from(event.target.files ?? [])
            if (files.length > 0) choose(files, files.length)
            event.target.value = ''
          }} />
      </label>
    )}
    </div>
  )
}
