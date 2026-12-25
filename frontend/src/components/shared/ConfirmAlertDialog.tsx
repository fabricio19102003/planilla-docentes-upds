import { useRef, useState, type ReactNode, type RefObject } from 'react'

import { Button } from '@/components/ui/button'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import {
  AlertDialog,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'

import { ConfirmSummaryDetails, type ConfirmDetails } from './ConfirmSummaryDetails'

/** `ConfirmSummary` from `@/lib/planillaGenerationGuard` is assignable to this type. */
export interface ConfirmAlertSummary extends ConfirmDetails {
  title: string
  confirmLabel: string
  /** `destructive` paints the confirm button in the destructive variant. */
  tone?: 'default' | 'destructive'
  /** The confirm button stays disabled until the administrator types `expected` (for example, a count). */
  typedConfirmation?: { label: string; expected: string }
  /** The confirm button stays disabled while what it would do is not known. */
  blocked?: boolean
}

export interface ConfirmAlertDialogProps {
  /** The dialog is open while a summary is set; pass `null` to close it. */
  summary: ConfirmAlertSummary | null
  /** Disables both buttons and ignores dismissal while the action runs. */
  pending?: boolean
  /** Muted line under the title. Defaults to a generic review prompt. */
  description?: string
  cancelLabel?: string
  /** Extra content under the summary, such as a loading or failure notice. */
  children?: ReactNode
  onConfirm: () => void
  onCancel: () => void
}

/**
 * AlertDialog confirmation for irreversible or payroll-changing actions (S11): `role="alertdialog"`, focus on «Cancelar».
 * It does not close itself on confirm: clear `summary` when the action settles.
 *
 * @example
 * <ConfirmAlertDialog
 *   summary={pending ? { title: 'Eliminar usuario', confirmLabel: 'Eliminar', tone: 'destructive',
 *     rows: [{ label: 'Usuario', value: user.full_name }], consequence: 'No se puede deshacer.' } : null}
 *   pending={mutation.isPending}
 *   onConfirm={() => mutation.mutate(user.id)}
 *   onCancel={() => setPending(false)}
 * />
 */
export function ConfirmAlertDialog({
  summary,
  pending = false,
  description = 'Revisa el resumen antes de continuar.',
  cancelLabel = 'Cancelar',
  children,
  onConfirm,
  onCancel,
}: ConfirmAlertDialogProps) {
  // Focus opens on the safe action, so Enter or Space never confirms by accident.
  const cancelRef = useRef<HTMLButtonElement>(null)
  return (
    <AlertDialog
      open={summary !== null}
      onOpenChange={(open) => {
        if (!open && !pending) onCancel()
      }}
    >
      <AlertDialogPopup className="max-w-md" initialFocus={cancelRef}>
        {summary && (
          <ConfirmBody
            summary={summary}
            pending={pending}
            description={description}
            cancelLabel={cancelLabel}
            cancelRef={cancelRef}
            onConfirm={onConfirm}
            onCancel={onCancel}
          >
            {children}
          </ConfirmBody>
        )}
      </AlertDialogPopup>
    </AlertDialog>
  )
}

/** Mounted only while the dialog is open, so the typed confirmation starts empty every time. */
function ConfirmBody({
  summary,
  pending,
  description,
  cancelLabel,
  cancelRef,
  children,
  onConfirm,
  onCancel,
}: Pick<ConfirmAlertDialogProps, 'children'> & Required<Pick<ConfirmAlertDialogProps, 'pending' | 'description' | 'cancelLabel' | 'onConfirm' | 'onCancel'>> & {
  summary: ConfirmAlertSummary
  cancelRef: RefObject<HTMLButtonElement | null>
}) {
  const [typed, setTyped] = useState('')
  const destructive = summary.tone === 'destructive'
  const required = summary.typedConfirmation
  const confirmed = !required || typed.trim() === required.expected

  return (
    <>
      <AlertDialogHeader>
        <AlertDialogTitle>{summary.title}</AlertDialogTitle>
        <AlertDialogDescription>{description}</AlertDialogDescription>
      </AlertDialogHeader>

      <div className="space-y-4 px-6 pb-6">
        <ConfirmSummaryDetails
          rows={summary.rows}
          items={summary.items}
          warning={summary.warning}
          consequence={summary.consequence}
        />
        {children}
        {required && (
          <Field>
            <FieldLabel htmlFor="confirm-typed-value">{required.label}</FieldLabel>
            <Input
              id="confirm-typed-value"
              inputMode="numeric"
              autoComplete="off"
              value={typed}
              onChange={(event) => setTyped(event.target.value)}
              disabled={pending}
            />
          </Field>
        )}
      </div>

      <AlertDialogFooter>
        <Button ref={cancelRef} type="button" variant="outline" onClick={onCancel} disabled={pending}>
          {cancelLabel}
        </Button>
        <Button
          type="button"
          variant={destructive ? 'destructive' : 'default'}
          onClick={onConfirm}
          loading={pending}
          disabled={!confirmed || summary.blocked}
        >
          {summary.confirmLabel}
        </Button>
      </AlertDialogFooter>
    </>
  )
}
