import { FileImage, FileText, FileUp, X } from 'lucide-react'
import { useEffect, useId, useRef, useState, type DragEvent, type KeyboardEvent } from 'react'

import { useStudentT } from '@/i18n/student/useStudentLanguage'
import { ACCEPT, MAX_FILE_BYTES, dropProblem, fileKind, fileTypeLabel, formatSize } from '@/lib/migrationSubmissions'

interface DropZoneProps {
  file: File | null
  /** Why the chosen file cannot be uploaded (type, size), shown before any upload. */
  problem: string | null
  disabled?: boolean
  onFile: (file: File | null) => void
  /** Called when a drop carries a problem of its own (several files). */
  onDropProblem: (message: string | null) => void
}

/** Thumbnail of the chosen file: an image shows through an object URL, revoked on cleanup; remount (key) per file. */
function FileThumb({ file }: { file: File }) {
  const [url, setUrl] = useState<string | null>(null)
  const isImage = fileKind(file.type) === 'image'
  useEffect(() => {
    if (!isImage) return undefined
    const objectUrl = URL.createObjectURL(file)
    // The object URL is a browser resource that must be released on cleanup, so it is created and revoked together here.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setUrl(objectUrl)
    return () => URL.revokeObjectURL(objectUrl)
  }, [file, isImage])
  const Icon = fileKind(file.type) === 'pdf' ? FileText : FileImage
  return <span className="gt-file-thumb" aria-hidden="true">{url ? <img src={url} alt="" /> : <Icon />}</span>
}

/** Drag-and-drop area that also opens the file picker with a click, Enter or Space. */
export function DropZone({ file, problem, disabled = false, onFile, onDropProblem }: DropZoneProps) {
  const t = useStudentT()
  const input = useRef<HTMLInputElement>(null)
  const id = useId()
  const [over, setOver] = useState(false)
  const open = () => { if (!disabled) input.current?.click() }

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      open()
    }
  }
  const stop = (event: DragEvent) => { event.preventDefault(); event.stopPropagation() }
  const onDragLeave = (event: DragEvent<HTMLDivElement>) => {
    stop(event)
    // Entering a child fires a leave on the zone: only a real exit clears the state.
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false)
  }
  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    stop(event)
    setOver(false)
    if (disabled) return
    const files = event.dataTransfer.files
    const message = dropProblem(files.length, t)
    onDropProblem(message)
    if (!message && files.length === 1) onFile(files[0])
  }

  return (
    <div className="gt-drop-wrap">
      <div
        role="button"
        tabIndex={disabled ? -1 : 0}
        aria-labelledby={`${id}-label`}
        aria-describedby={`${id}-hint${problem ? ` ${id}-problem` : ''}`}
        aria-disabled={disabled || undefined}
        className="gt-drop"
        data-over={over}
        data-filled={file !== null}
        data-invalid={problem !== null}
        onClick={open}
        onKeyDown={onKeyDown}
        onDragEnter={(event) => { stop(event); if (!disabled) setOver(true) }}
        onDragOver={(event) => { stop(event); if (!disabled) setOver(true) }}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
      >
        <span aria-hidden="true" className="gt-drop-icon"><FileUp /></span>
        <span id={`${id}-label`} className="gt-drop-title">
          {over ? t('drop.over') : file ? t('drop.change') : t('drop.idle')}
        </span>
        <span id={`${id}-hint`} className="gt-drop-hint">{t('drop.hint', { max: formatSize(MAX_FILE_BYTES) })}</span>
        <input ref={input} type="file" accept={ACCEPT} tabIndex={-1} aria-hidden="true" className="gt-drop-input" disabled={disabled}
          onClick={(event) => event.stopPropagation()}
          onChange={(event) => { onDropProblem(null); onFile(event.target.files?.[0] ?? null); event.target.value = '' }} />
      </div>
      {problem && <p id={`${id}-problem`} className="gt-drop-problem" role="alert">{problem}</p>}
      {file && (
        <div className="gt-file" data-invalid={problem !== null}>
          <FileThumb key={`${file.name}-${file.size}-${file.lastModified}`} file={file} />
          <span className="gt-file-meta">
            <b className="gt-file-name">{file.name}</b>
            <small>{fileTypeLabel(file.type, t)} · {formatSize(file.size)}</small>
          </span>
          <button type="button" className="gt-file-clear" disabled={disabled} onClick={() => { onDropProblem(null); onFile(null) }}>
            <X aria-hidden="true" /><span className="gt-sr">{t('drop.remove')}</span>
          </button>
        </div>
      )}
    </div>
  )
}
