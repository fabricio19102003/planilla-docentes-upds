import { Link } from 'react-router-dom'
import {
  AlertCircle,
  CalendarClock,
  ClipboardCheck,
  Eye,
  Library,
  LoaderCircle,
  NotebookPen,
  RotateCw,
  SquareArrowOutUpRight,
  TriangleAlert,
  type LucideIcon,
} from 'lucide-react'

import { useStaffExamsHandoff } from '@/api/hooks/useExams'
import { PageHeader } from '@/components/shared/PageHeader'
import { StatusBadge } from '@/components/shared/StatusBadge'
import type { Tone } from '@/components/shared/tones'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import {
  EXAMS_FAILED_MESSAGE,
  EXAMS_UNAVAILABLE_MESSAGE,
  EXAMS_UNREACHABLE_MESSAGE,
  examsHandoffFailure,
} from '@/lib/examsHandoff'

type ExamsAccess = 'ready' | 'opening' | 'unavailable' | 'unreachable' | 'failed'

const ACCESS_BADGE: Record<ExamsAccess, { tone: Tone; label: string }> = {
  ready: { tone: 'success', label: 'Listo para abrir' },
  opening: { tone: 'info', label: 'Abriendo' },
  unavailable: { tone: 'warning', label: 'No configurado' },
  unreachable: { tone: 'warning', label: 'No disponible' },
  failed: { tone: 'destructive', label: 'No se pudo abrir' },
}

const CAPABILITIES: Array<{ icon: LucideIcon; title: string; description: string }> = [
  { icon: CalendarClock, title: 'Crear y programar exámenes', description: 'Prepara cada examen y fija cuándo se rinde.' },
  { icon: Library, title: 'Banco de preguntas', description: 'Guarda tus preguntas para reutilizarlas.' },
  { icon: Eye, title: 'Monitorear', description: 'Sigue el examen mientras tus estudiantes lo rinden.' },
  { icon: ClipboardCheck, title: 'Calificar', description: 'Revisa las respuestas y registra las notas.' },
]

const STEPS = [
  'Pulsas «Abrir sistema de exámenes».',
  'UPDS Cobija pide un acceso de un solo uso con tu sesión.',
  'El sistema de exámenes se abre ya con tu cuenta.',
]

/** `/portal/examenes`: the teacher opens the exam system on purpose, with a button, never on page load. */
export function DocenteExamsPage() {
  const { mutate, isPending, isSuccess, isError, error } = useStaffExamsHandoff()

  const access: ExamsAccess = isPending || isSuccess ? 'opening' : isError ? examsHandoffFailure(error) : 'ready'
  const badge = ACCESS_BADGE[access]

  const open = () => {
    if (access === 'opening' || access === 'unavailable') return
    mutate(undefined, { onSuccess: (url) => window.location.assign(url) })
  }

  const retryable = access === 'failed' || access === 'unreachable'
  const ButtonIcon = access === 'opening' ? LoaderCircle : retryable ? RotateCw : SquareArrowOutUpRight
  const buttonLabel = access === 'opening' ? 'Abriendo…' : retryable ? 'Intentar de nuevo' : 'Abrir sistema de exámenes'

  return (
    <div className="max-w-5xl">
      <PageHeader
        title="Exámenes"
        description="Sistema de exámenes de la universidad · se abre con tu sesión de UPDS Cobija"
      />
      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="gap-5 p-4 sm:p-6 lg:col-span-2" render={<section aria-labelledby="exams-system-heading" />}>
          <div className="flex flex-wrap items-start gap-3">
            <span aria-hidden="true" className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
              <NotebookPen className="size-5" />
            </span>
            <div className="min-w-0 flex-1">
              <h3 id="exams-system-heading" className="text-base font-semibold text-foreground">
                Sistema de exámenes
              </h3>
              <p className="text-sm text-muted-foreground">Se abre con tu sesión de UPDS Cobija: no necesitas otra contraseña.</p>
            </div>
            <StatusBadge tone={badge.tone}>{badge.label}</StatusBadge>
          </div>

          {access === 'opening' && (
            <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
              <LoaderCircle aria-hidden="true" className="size-4 animate-spin motion-reduce:animate-none" />
              Te estamos llevando al sistema de exámenes…
            </p>
          )}
          {access === 'unavailable' && (
            <Alert variant="warning">
              <TriangleAlert aria-hidden="true" />
              <AlertTitle>Acceso todavía no disponible</AlertTitle>
              <AlertDescription>{EXAMS_UNAVAILABLE_MESSAGE}</AlertDescription>
            </Alert>
          )}
          {access === 'unreachable' && (
            <Alert variant="warning">
              <TriangleAlert aria-hidden="true" />
              <AlertTitle>El sistema de exámenes no está disponible</AlertTitle>
              <AlertDescription>{EXAMS_UNREACHABLE_MESSAGE} No se modificó nada en tu cuenta.</AlertDescription>
            </Alert>
          )}
          {(access === 'failed') && (
            <Alert variant="error">
              <AlertCircle aria-hidden="true" />
              <AlertTitle>No se abrió el sistema de exámenes</AlertTitle>
              <AlertDescription>{EXAMS_FAILED_MESSAGE} No se modificó nada en tu cuenta.</AlertDescription>
            </Alert>
          )}

          <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
            <Button
              type="button"
              size="lg"
              onClick={open}
              aria-disabled={access === 'opening' || access === 'unavailable'}
              className="aria-disabled:cursor-not-allowed aria-disabled:opacity-64"
            >
              <ButtonIcon aria-hidden="true" className={access === 'opening' ? 'animate-spin motion-reduce:animate-none' : undefined} />
              {buttonLabel}
            </Button>
            {access === 'unavailable' && (
              <Button variant="outline" size="lg" render={<Link to="/portal/chat" />}>
                Escribir un mensaje
              </Button>
            )}
            {retryable && (
              <Button variant="outline" size="lg" render={<Link to="/portal" />}>
                Volver al inicio
              </Button>
            )}
          </div>
          <p className="-mt-2 text-sm text-muted-foreground">
            {access === 'unavailable'
              ? 'El botón se activa cuando el administrador termine la configuración.'
              : 'Te llevamos al sistema de exámenes y tu sesión de UPDS Cobija sigue abierta aquí.'}
          </p>

          <div className="border-t pt-5">
            <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Qué puedes hacer ahí</h4>
            <ul className="mt-3 grid gap-3 sm:grid-cols-2">
              {CAPABILITIES.map(({ icon: Icon, title, description }) => (
                <li key={title} className="flex items-start gap-3">
                  <span aria-hidden="true" className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                    <Icon className="size-4" />
                  </span>
                  <span className="min-w-0 text-sm">
                    <b className="block font-medium text-foreground">{title}</b>
                    <span className="text-muted-foreground">{description}</span>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </Card>

        <Card className="gap-3 self-start p-4 sm:p-6" render={<section aria-labelledby="exams-how-heading" />}>
          <h3 id="exams-how-heading" className="text-base font-semibold text-foreground">
            Qué pasa al abrirlo
          </h3>
          <ol className="space-y-3">
            {STEPS.map((step, index) => (
              <li key={step} className="flex items-start gap-3 text-sm text-muted-foreground">
                <span aria-hidden="true" className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary">
                  {index + 1}
                </span>
                <span className="pt-0.5">{step}</span>
              </li>
            ))}
          </ol>
        </Card>
      </div>
    </div>
  )
}
