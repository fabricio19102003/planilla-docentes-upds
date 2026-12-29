import { ArrowLeft, Plus } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'

import { useAdminAnswers, useAdminCategories, useDeleteAnswer, useSaveAnswer, useSaveCategory } from '@/api/hooks/useSupport'
import { ConfirmAlertDialog } from '@/components/shared/ConfirmAlertDialog'
import { PageHeader } from '@/components/shared/PageHeader'
import { AnswerList } from '@/components/support/AnswerList'
import { Alert, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { SegmentedControl, SegmentedControlItem } from '@/components/ui/segmented-control'
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Sheet, SheetHeader, SheetPanel, SheetPopup, SheetTitle } from '@/components/ui/sheet'
import { Textarea } from '@/components/ui/textarea'
import {
  answerPayload, answerProblem, byOrder, canSwitchOff, categoryPayload, inLanguage,
  type AdminAnswer, type AdminCategory, type AnswerForm, type CategoryForm,
} from '@/lib/supportStaff'
import { apiErrorMessage } from '@/lib/userCredentials'

type Lang = 'es' | 'pt-BR'

function Field({ id, label, value, onChange, area, type }: {
  id: string; label: string; value: string; onChange: (value: string) => void; area?: boolean; type?: string
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      {area ? <Textarea id={id} rows={4} maxLength={4000} value={value} onChange={(event) => onChange(event.target.value)} />
        : <Input id={id} type={type} maxLength={200} value={value} onChange={(event) => onChange(event.target.value)} />}
    </div>
  )
}

function Toggle({ label, checked, disabled, describedBy, onChange }: {
  label: string; checked: boolean; disabled?: boolean; describedBy?: string; onChange: (checked: boolean) => void
}) {
  return (
    <label className="flex cursor-pointer items-center gap-2 text-sm font-medium">
      <Checkbox checked={checked} disabled={disabled} aria-describedby={describedBy} onCheckedChange={(value) => onChange(value === true)} />{label}
    </label>
  )
}

function CategoryEditor({ category, next, onClose }: { category: AdminCategory | null; next: number; onClose: () => void }) {
  const save = useSaveCategory()
  const [form, setForm] = useState<CategoryForm>({
    name: category?.name ?? '', name_pt: category?.name_pt ?? '', sort_order: String(category?.sort_order ?? next), is_active: category?.is_active ?? true,
  })
  const set = (patch: Partial<CategoryForm>) => setForm((current) => ({ ...current, ...patch }))
  const locked = !canSwitchOff(category)
  return (
    <form className="space-y-4" onSubmit={(event) => {
      event.preventDefault()
      if (form.name.trim()) save.mutate({ id: category?.id ?? null, body: categoryPayload(form) }, { onSuccess: onClose })
    }}>
      <Field id="category-name" label="Nombre en español" value={form.name} onChange={(name) => set({ name })} />
      <Field id="category-name-pt" label="Nombre en portugués (opcional)" value={form.name_pt} onChange={(name_pt) => set({ name_pt })} />
      <Field id="category-order" label="Orden" type="number" value={form.sort_order} onChange={(sort_order) => set({ sort_order })} />
      <Toggle label="Activa" checked={form.is_active} disabled={locked} describedBy={locked ? 'category-locked' : undefined} onChange={(is_active) => set({ is_active })} />
      {locked && <p id="category-locked" className="text-xs text-muted-foreground">No se puede desactivar: la pantalla «No puedo entrar» usa esta categoría.</p>}
      {save.isError && <Alert variant="error" role="alert"><AlertTitle>{apiErrorMessage(save.error, 'No se pudo guardar la categoría.')}</AlertTitle></Alert>}
      <Button type="submit" disabled={!form.name.trim()} loading={save.isPending}>Guardar categoría</Button>
    </form>
  )
}

function Preview({ form }: { form: AnswerForm }) {
  const [lang, setLang] = useState<Lang>('es')
  const items: { value: Lang; label: string }[] = [{ value: 'es', label: 'Español' }, { value: 'pt-BR', label: 'Português' }]
  return (
    <section aria-label="Cómo lo ve el estudiante" className="space-y-2 rounded-xl border bg-muted/30 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">Cómo lo ve el estudiante</h3>
        <SegmentedControl aria-label="Idioma de la vista previa">
          {items.map((item) => (
            <SegmentedControlItem key={item.value} type="button" aria-pressed={lang === item.value} data-pressed={lang === item.value ? '' : undefined}
              onClick={() => setLang(item.value)}>{item.label}</SegmentedControlItem>
          ))}
        </SegmentedControl>
      </div>
      <AnswerList answers={[{
        id: 0,
        question: inLanguage(lang, form.question, form.question_pt) || 'La pregunta aparece aquí',
        answer: inLanguage(lang, form.answer, form.answer_pt) || 'Y aquí la respuesta.',
      }]} />
    </section>
  )
}

function AnswerEditor({ answer, categories, onClose }: { answer: AdminAnswer | null; categories: AdminCategory[]; onClose: () => void }) {
  const save = useSaveAnswer()
  const [form, setForm] = useState<AnswerForm>({
    category_id: String(answer?.category_id ?? categories[0]?.id ?? ''), question: answer?.question ?? '', answer: answer?.answer ?? '',
    question_pt: answer?.question_pt ?? '', answer_pt: answer?.answer_pt ?? '', sort_order: String(answer?.sort_order ?? 0), is_active: answer?.is_active ?? true,
  })
  const set = (patch: Partial<AnswerForm>) => setForm((current) => ({ ...current, ...patch }))
  const problem = answerProblem(form)
  const items = categories.map((category) => ({ value: String(category.id), label: category.name }))
  return (
    <form className="space-y-4" onSubmit={(event) => {
      event.preventDefault()
      if (!problem) save.mutate({ id: answer?.id ?? null, body: answerPayload(form) }, { onSuccess: onClose })
    }}>
      <div className="space-y-1.5">
        <Label htmlFor="answer-category">Categoría</Label>
        <Select value={form.category_id} items={items} onValueChange={(value) => set({ category_id: value ?? '' })}>
          <SelectTrigger id="answer-category"><SelectValue /></SelectTrigger>
          <SelectPopup>{items.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}</SelectPopup>
        </Select>
      </div>
      <Field id="answer-question" label="Pregunta en español" value={form.question} onChange={(question) => set({ question })} />
      <Field id="answer-text" label="Respuesta en español" area value={form.answer} onChange={(text) => set({ answer: text })} />
      <Field id="answer-question-pt" label="Pregunta en portugués (opcional)" value={form.question_pt} onChange={(question_pt) => set({ question_pt })} />
      <Field id="answer-text-pt" label="Respuesta en portugués (opcional)" area value={form.answer_pt} onChange={(answer_pt) => set({ answer_pt })} />
      <Field id="answer-order" label="Orden" type="number" value={form.sort_order} onChange={(sort_order) => set({ sort_order })} />
      <Toggle label="Activa" checked={form.is_active} onChange={(is_active) => set({ is_active })} />
      <Preview form={form} />
      {save.isError && <Alert variant="error" role="alert"><AlertTitle>{apiErrorMessage(save.error, 'No se pudo guardar la respuesta.')}</AlertTitle></Alert>}
      {problem && <p id="answer-problem" className="text-xs text-muted-foreground">{problem}</p>}
      <Button type="submit" disabled={problem !== null} aria-describedby={problem ? 'answer-problem' : undefined} loading={save.isPending}>Guardar respuesta</Button>
    </form>
  )
}

type Editing = { kind: 'category'; item: AdminCategory | null } | { kind: 'answer'; item: AdminAnswer | null }

/** The categories and common answers the student reads before writing. */
export function SupportSettingsPage() {
  const categories = useAdminCategories()
  const answers = useAdminAnswers()
  const remove = useDeleteAnswer()
  const [editing, setEditing] = useState<Editing | null>(null)
  const [deleting, setDeleting] = useState<AdminAnswer | null>(null)
  const list = byOrder(categories.data ?? [])
  const error = categories.error ?? answers.error ?? remove.error
  const close = () => setEditing(null)

  return (
    <div className="space-y-5">
      <PageHeader
        title="Ajustes de soporte"
        description="Categorías y respuestas comunes. Sin texto en portugués se muestra el español."
        actions={(
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" render={<Link to="/support" />}><ArrowLeft aria-hidden="true" />Volver a Soporte</Button>
            <Button variant="outline" onClick={() => setEditing({ kind: 'category', item: null })}><Plus aria-hidden="true" />Nueva categoría</Button>
            <Button disabled={list.length === 0} onClick={() => setEditing({ kind: 'answer', item: null })}><Plus aria-hidden="true" />Nueva respuesta</Button>
          </div>
        )}
      />
      {error && <Alert variant="error" role="alert"><AlertTitle>{apiErrorMessage(error, 'No se pudo completar.')}</AlertTitle></Alert>}
      {categories.isPending && <p role="status" className="text-sm text-muted-foreground">Cargando…</p>}
      {list.map((category) => {
        const own = byOrder((answers.data ?? []).filter((answer) => answer.category_id === category.id))
        return (
          <Card key={category.id} role="group" aria-label={category.name}>
            <CardHeader>
              <CardTitle className="flex flex-wrap items-center gap-2 text-base">
                <span className="min-w-0 wrap-anywhere">{category.name}</span>
                <Badge variant={category.is_active ? 'success' : 'outline'}>{category.is_active ? 'Activa' : 'Inactiva'}</Badge>
                <Button size="sm" variant="outline" className="ml-auto" aria-label={`Editar la categoría ${category.name}`}
                  onClick={() => setEditing({ kind: 'category', item: category })}>Editar</Button>
              </CardTitle>
              <CardDescription>{category.name_pt || 'Sin nombre en portugués'} · orden {category.sort_order}</CardDescription>
            </CardHeader>
            <CardContent>
              {own.length === 0 ? <p className="text-sm text-muted-foreground">Sin respuestas comunes.</p> : (
                <ul className="list-none divide-y rounded-lg border p-0">
                  {own.map((answer) => (
                    <li key={answer.id} className="flex flex-wrap items-center gap-2 px-3 py-2">
                      <span className="min-w-0 flex-1 basis-48 text-sm font-medium wrap-anywhere">{answer.question}</span>
                      {!answer.is_active && <Badge variant="outline">Inactiva</Badge>}
                      {!answer.answer_pt && <Badge variant="outline">Solo español</Badge>}
                      <Button size="sm" variant="ghost" aria-label={`Editar la respuesta ${answer.question}`} onClick={() => setEditing({ kind: 'answer', item: answer })}>Editar</Button>
                      <Button size="sm" variant="ghost" aria-label={`Eliminar la respuesta ${answer.question}`} onClick={() => { remove.reset(); setDeleting(answer) }}>Eliminar</Button>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        )
      })}
      <Sheet open={editing !== null} onOpenChange={(open) => { if (!open) close() }}>
        <SheetPopup className="sm:max-w-xl">
          <SheetHeader className="border-b">
            <SheetTitle>
              {editing?.kind === 'category' ? (editing.item ? 'Editar categoría' : 'Nueva categoría') : editing?.item ? 'Editar respuesta' : 'Nueva respuesta'}
            </SheetTitle>
          </SheetHeader>
          <SheetPanel>
            {editing?.kind === 'category' && <CategoryEditor category={editing.item} next={list.length + 1} onClose={close} />}
            {editing?.kind === 'answer' && <AnswerEditor answer={editing.item} categories={list} onClose={close} />}
          </SheetPanel>
        </SheetPopup>
      </Sheet>
      <ConfirmAlertDialog
        summary={deleting ? {
          title: 'Eliminar la respuesta', rows: [{ label: 'Pregunta', value: deleting.question }],
          consequence: 'Los estudiantes dejan de verla. No se puede deshacer.', confirmLabel: 'Eliminar', tone: 'destructive',
        } : null}
        pending={remove.isPending}
        onConfirm={() => deleting && remove.mutate(deleting.id, { onSettled: () => setDeleting(null) })}
        onCancel={() => setDeleting(null)}
      />
    </div>
  )
}
