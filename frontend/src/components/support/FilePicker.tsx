import { FileText, Paperclip, X } from 'lucide-react'
import { useRef, useState } from 'react'

import { Button } from '@/components/ui/button'
import { CHAT_ACCEPT, formatFileSize, validateAttachments, type AttachmentMessages } from '@/lib/chat'

export interface FilePickerWords {
  add: string
  hint: string
  list: string
  remove: (name: string) => string
  problems?: AttachmentMessages
}

/** Images and PDF of one message, under the rules of the chat attachments. */
export function FilePicker({ files, onChange, words, disabled }: {
  files: File[]; onChange: (files: File[]) => void; words: FilePickerWords; disabled?: boolean
}) {
  const input = useRef<HTMLInputElement>(null)
  const [problems, setProblems] = useState<string[]>([])
  return (
    <div className="space-y-2">
      <input ref={input} type="file" multiple hidden accept={CHAT_ACCEPT} data-testid="support-file-input"
        onChange={(event) => {
          const { accepted, errors } = validateAttachments(files, Array.from(event.target.files ?? []), words.problems)
          event.target.value = ''
          onChange([...files, ...accepted])
          setProblems(errors)
        }} />
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" size="sm" className="pointer-coarse:h-11" disabled={disabled} onClick={() => input.current?.click()}>
          <Paperclip aria-hidden="true" />{words.add}
        </Button>
        <span className="text-xs text-muted-foreground">{words.hint}</span>
      </div>
      {problems.length > 0 && (
        <ul role="alert" className="list-none space-y-0.5 p-0 text-xs font-medium text-destructive-foreground">
          {problems.map((problem) => <li key={problem} className="wrap-anywhere">{problem}</li>)}
        </ul>
      )}
      {files.length > 0 && (
        <ul aria-label={words.list} className="flex list-none flex-wrap gap-2 p-0">
          {files.map((file, index) => (
            <li key={`${file.name}-${index}`} className="flex max-w-full items-center gap-1.5 rounded-full border bg-muted/60 py-1 pe-1 ps-2.5 text-xs">
              <FileText className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span className="min-w-0 max-w-40 truncate">{file.name}</span>
              <span className="shrink-0 text-muted-foreground">{formatFileSize(file.size)}</span>
              <button type="button" aria-label={words.remove(file.name)} disabled={disabled}
                className="grid size-6 shrink-0 place-items-center rounded-full outline-none hover:bg-foreground/10 focus-visible:ring-2 focus-visible:ring-ring"
                onClick={() => { onChange(files.filter((_, i) => i !== index)); setProblems([]) }}>
                <X className="size-3.5" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
