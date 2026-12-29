import { Download, Save, Upload } from 'lucide-react'
import { useRef, useState } from 'react'

import {
  useDownloadLettersTemplate, useImportSaadsLetters, useSaadsLetters, useSaveSaadsLetters,
} from '@/api/hooks/useSaads'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { LETTER_PATTERN, importErrorList, type SaadsLetterEntry, type SaadsLetterGroup } from '@/lib/saadsAudit'
import { apiErrorMessage } from '@/lib/userCredentials'

const groupKey = (groupId: number) => `${groupId}|`
const subjectKey = (groupId: number, subjectCode: string) => `${groupId}|${subjectCode}`

function LetterInput({ id, label, value, placeholder, onChange }: {
  id: string; label: string; value: string; placeholder?: string; onChange: (value: string) => void
}) {
  const invalid = value !== '' && !LETTER_PATTERN.test(value)
  return (
    <Input id={id} aria-label={label} aria-invalid={invalid || undefined} value={value} maxLength={3} placeholder={placeholder}
      className="w-20 text-center font-mono text-base font-semibold uppercase"
      onChange={(event) => onChange(event.target.value.toUpperCase().replace(/[^A-Z]/g, ''))} />
  )
}

function GroupEditor({ group, drafts, setDraft }: {
  group: SaadsLetterGroup; drafts: Record<string, string>; setDraft: (key: string, value: string) => void
}) {
  const defaultValue = drafts[groupKey(group.group_id)] ?? group.default_letter ?? ''
  return (
    <details className="rounded-lg border" open={group.semester <= 1}>
      <summary className="flex cursor-pointer flex-wrap items-center gap-2 px-4 py-2.5 text-sm font-medium text-foreground">
        {group.group_code} · {group.shift}
        {defaultValue ? <Badge variant="info" size="sm">Letra del grupo: {defaultValue}</Badge> : <Badge variant="secondary" size="sm">Sin letra de grupo</Badge>}
      </summary>
      <div className="space-y-3 border-t px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <Label htmlFor={`letter-group-${group.group_id}`} className="text-sm">Letra por defecto del grupo (todas sus materias)</Label>
          <LetterInput id={`letter-group-${group.group_id}`} label={`Letra por defecto de ${group.group_code}`} value={defaultValue}
            onChange={(value) => setDraft(groupKey(group.group_id), value)} />
        </div>
        <table className="w-full text-sm">
          <caption className="sr-only">Materias de {group.group_code}</caption>
          <thead>
            <tr className="text-left text-xs text-muted-foreground">
              <th scope="col" className="py-1 pr-3 font-medium">Código SAADS</th>
              <th scope="col" className="py-1 pr-3 font-medium">Materia</th>
              <th scope="col" className="py-1 font-medium">Letra</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {group.subjects.map((subject) => {
              const key = subjectKey(group.group_id, subject.subject_code)
              const own = drafts[key] ?? (subject.source === 'subject' ? subject.letter ?? '' : '')
              const inherited = own === '' && defaultValue !== ''
              return (
                <tr key={subject.subject_code}>
                  <td className="py-1.5 pr-3 font-mono text-xs">{subject.saads_code}</td>
                  <td className="py-1.5 pr-3">{subject.name}</td>
                  <td className="py-1.5">
                    <span className="flex items-center gap-2">
                      <LetterInput id={`letter-${key}`} label={`Letra de ${subject.name} en ${group.group_code}`} value={own} placeholder={defaultValue || '—'}
                        onChange={(value) => setDraft(key, value)} />
                      {inherited && <span className="text-xs text-muted-foreground">{defaultValue} (del grupo)</span>}
                    </span>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </details>
  )
}

function TemplateImport({ windowId }: { windowId: number }) {
  const importer = useImportSaadsLetters(windowId)
  const input = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<File | null>(null)
  const rowErrors = importer.isError ? importErrorList(importer.error) : importer.data?.errors ?? []
  return (
    <div className="space-y-3">
      <form className="flex flex-wrap items-end gap-3" onSubmit={(event) => {
        event.preventDefault()
        if (file) importer.mutate(file, { onSuccess: () => { setFile(null); if (input.current) input.current.value = '' } })
      }}>
        <div className="min-w-64 flex-1">
          <Label htmlFor="letters-file">Archivo de la plantilla de letras (.xlsx)</Label>
          <Input id="letters-file" ref={input} type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            onChange={(event) => { importer.reset(); setFile(event.target.files?.[0] ?? null) }} />
        </div>
        <Button type="submit" disabled={!file || importer.isPending}><Upload aria-hidden="true" />Importar plantilla</Button>
      </form>
      {importer.isError && (
        <Alert variant="error" role="alert">
          <AlertTitle>{apiErrorMessage(importer.error, 'No se pudo importar la plantilla. No se cambió ninguna letra.')}</AlertTitle>
          {rowErrors.length > 0 && (
            <AlertDescription>
              <ul className="mt-1 max-h-48 list-disc space-y-0.5 overflow-y-auto pl-5" aria-label="Errores de la plantilla">
                {rowErrors.map((error) => <li key={error}>{error}</li>)}
              </ul>
            </AlertDescription>
          )}
        </Alert>
      )}
      {importer.data && (
        <Alert variant={importer.data.errors.length > 0 ? 'error' : 'success'} role="status">
          <AlertTitle>{importer.data.errors.length > 0 ? 'No se aplicó la plantilla.' : `Plantilla importada: ${importer.data.applied} letra(s) aplicadas.`}</AlertTitle>
          {importer.data.errors.length > 0 && (
            <AlertDescription>
              <ul className="mt-1 max-h-48 list-disc space-y-0.5 overflow-y-auto pl-5" aria-label="Errores de la plantilla">
                {importer.data.errors.map((error) => <li key={error}>{error}</li>)}
              </ul>
            </AlertDescription>
          )}
        </Alert>
      )}
    </div>
  )
}

/** The SAADS letter of each subject of each group of the window: edited here or loaded from the Excel template. */
export function SaadsLettersCard({ windowId }: { windowId: number }) {
  const letters = useSaadsLetters(windowId)
  const save = useSaveSaadsLetters(windowId)
  const template = useDownloadLettersTemplate()
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const setDraft = (key: string, value: string) => setDrafts((current) => ({ ...current, [key]: value }))
  const groups = letters.data?.groups ?? []

  const entries: SaadsLetterEntry[] = []
  for (const group of groups) {
    const groupDraft = drafts[groupKey(group.group_id)]
    if (groupDraft !== undefined && groupDraft !== (group.default_letter ?? '')) {
      entries.push({ group_id: group.group_id, subject_code: null, letter: groupDraft || null })
    }
    for (const subject of group.subjects) {
      const draft = drafts[subjectKey(group.group_id, subject.subject_code)]
      if (draft !== undefined && draft !== (subject.source === 'subject' ? subject.letter ?? '' : '')) {
        entries.push({ group_id: group.group_id, subject_code: subject.subject_code, letter: draft || null })
      }
    }
  }
  const invalid = Object.values(drafts).some((value) => value !== '' && !LETTER_PATTERN.test(value))
  const semesters = [...new Set(groups.map((group) => group.semester))].sort((a, b) => a - b)

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
        <div>
          <CardTitle className="text-base">Letras SAADS</CardTitle>
          <CardDescription>
            La letra que el SAADS asigna a cada materia de cada grupo (1 a 3 letras mayúsculas). Se muestra en cada ticket para registrar más rápido.
            Una letra por defecto del grupo vale para todas sus materias; la de una materia la reemplaza.
          </CardDescription>
        </div>
        <Button variant="outline" disabled={template.isPending} onClick={() => template.mutate(windowId)}>
          <Download aria-hidden="true" />Descargar plantilla
        </Button>
      </CardHeader>
      <CardContent className="space-y-4">
        {template.isError && <Alert variant="error" role="alert"><AlertTitle>No se pudo descargar la plantilla.</AlertTitle></Alert>}
        <TemplateImport windowId={windowId} />
        {letters.isError && <Alert variant="error" role="alert"><AlertTitle>{apiErrorMessage(letters.error, 'No se pudieron cargar las letras.')}</AlertTitle></Alert>}
        {!letters.data && !letters.isError && <p role="status" className="text-sm text-muted-foreground">Cargando letras…</p>}
        {letters.data && groups.length === 0 && (
          <p className="text-sm text-muted-foreground">
            Todavía no hay grupos listos en esta ventana. Carga la letra que el SAADS asigna a cada materia de cada grupo; se muestra en cada ticket para registrar más rápido.
          </p>
        )}
        {semesters.map((semester) => (
          <section key={semester} className="space-y-2" aria-label={`Semestre ${semester}`}>
            <h3 className="text-sm font-semibold text-foreground">Semestre {semester}</h3>
            {groups.filter((group) => group.semester === semester).map((group) => (
              <GroupEditor key={group.group_id} group={group} drafts={drafts} setDraft={setDraft} />
            ))}
          </section>
        ))}
        {groups.length > 0 && (
          <div className="flex flex-wrap items-center gap-3 border-t pt-3">
            <Button disabled={save.isPending || entries.length === 0 || invalid}
              onClick={() => save.mutate(entries, { onSuccess: () => setDrafts({}) })}>
              <Save aria-hidden="true" />Guardar letras{entries.length > 0 ? ` (${entries.length})` : ''}
            </Button>
            {invalid && <p role="alert" className="text-sm text-destructive-foreground">Cada letra debe tener de 1 a 3 letras mayúsculas.</p>}
            {save.isSuccess && entries.length === 0 && <span role="status" className="text-sm text-muted-foreground">Letras guardadas.</span>}
          </div>
        )}
        {save.isError && <Alert variant="error" role="alert"><AlertTitle>{apiErrorMessage(save.error, 'No se pudieron guardar las letras.')}</AlertTitle></Alert>}
      </CardContent>
    </Card>
  )
}
