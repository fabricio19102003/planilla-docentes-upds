import { FileSpreadsheet, Upload, X } from 'lucide-react'
import { useRef, useState } from 'react'

import { Button } from '@/components/ui/button'
import { MAX_REPORT_FILES, addReportFiles } from '@/lib/payments'
import { cn } from '@/lib/utils'

const ACCEPT = '.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

function size(bytes: number): string {
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`
}

/** Several report files at once, dropped or chosen; the list says what will be imported. */
export function ReportFilesDrop({ files, onChange, disabled }: { files: File[]; onChange: (files: File[]) => void; disabled?: boolean }) {
  const input = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)
  const [problems, setProblems] = useState<string[]>([])

  const add = (incoming: FileList | null) => {
    if (!incoming || disabled) return
    const result = addReportFiles(files, Array.from(incoming))
    setProblems(result.problems)
    onChange(result.files)
  }

  return (
    <div className="space-y-3">
      <div
        onDragOver={(event) => { event.preventDefault(); setDragging(true) }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => { event.preventDefault(); setDragging(false); add(event.dataTransfer.files) }}
        className={cn(
          'grid justify-items-center gap-2 rounded-xl border-2 border-dashed px-4 py-6 text-center transition-colors motion-reduce:transition-none',
          dragging ? 'border-primary bg-primary/10' : 'border-input',
        )}
      >
        <span aria-hidden="true" className="grid size-11 place-items-center rounded-full bg-primary/10 text-tone-primary-foreground"><Upload className="size-5" /></span>
        <p className="text-sm font-medium text-foreground">Arrastra aquí los reportes del portal de pagos</p>
        <p className="text-xs text-muted-foreground">Un archivo .xlsx por plantilla: hasta {MAX_REPORT_FILES}, de 10 MB cada uno y 20 MB entre todos.</p>
        <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={() => input.current?.click()}>Elegir archivos</Button>
        <input
          ref={input} type="file" multiple accept={ACCEPT} className="sr-only" tabIndex={-1} aria-label="Reportes del portal de pagos (.xlsx)"
          onChange={(event) => { add(event.target.files); event.target.value = '' }}
        />
      </div>
      {problems.length > 0 && (
        <ul role="alert" className="space-y-0.5 text-sm text-destructive-foreground">{problems.map((problem) => <li key={problem}>{problem}</li>)}</ul>
      )}
      {files.length > 0 && (
        <ul aria-label="Archivos elegidos" className="divide-y rounded-lg border">
          {files.map((file) => (
            <li key={`${file.name}-${file.size}`} className="flex items-center gap-2 px-3 py-1.5 text-sm">
              <FileSpreadsheet aria-hidden="true" className="size-4 shrink-0 text-success-foreground" />
              <span className="min-w-0 flex-1 truncate font-medium text-foreground">{file.name}</span>
              <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{size(file.size)}</span>
              <Button type="button" variant="ghost" size="icon-sm" disabled={disabled} aria-label={`Quitar ${file.name}`}
                onClick={() => { setProblems([]); onChange(files.filter((other) => other !== file)) }}>
                <X aria-hidden="true" />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
