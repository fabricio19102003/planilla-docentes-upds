import { AlertCircle, LoaderCircle } from 'lucide-react'

import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'

interface ExamsHandoffCardProps {
  title: string
  /** Shown while UPDS Cobija prepares the access. */
  pendingMessage: string
  /** When set the handoff failed: plain message with a retry and a way back. */
  errorMessage?: string
  retryLabel: string
  backLabel: string
  onRetry: () => void
  onBack: () => void
  /** The page was reached again with Back: nothing is sent until the person chooses. */
  returning?: boolean
  returningMessage?: string
  openLabel?: string
  backToPortalLabel?: string
  onOpen?: () => void
}

export function ExamsHandoffCard({
  title,
  pendingMessage,
  errorMessage,
  retryLabel,
  backLabel,
  onRetry,
  onBack,
  returning = false,
  returningMessage,
  openLabel,
  backToPortalLabel,
  onOpen,
}: ExamsHandoffCardProps) {
  return (
    <Card className="mx-auto w-full max-w-md gap-4 p-6 text-center">
      <h1 className="text-xl font-semibold">{title}</h1>
      {returning ? (
        <>
          <p className="text-sm text-muted-foreground">{returningMessage}</p>
          <div className="flex flex-col gap-2 sm:flex-row sm:justify-center">
            <Button type="button" onClick={onOpen}>
              {openLabel}
            </Button>
            <Button type="button" variant="outline" onClick={onBack}>
              {backToPortalLabel}
            </Button>
          </div>
        </>
      ) : errorMessage ? (
        <>
          <Alert variant="error" role="alert">
            <AlertCircle aria-hidden="true" />
            <AlertDescription>{errorMessage}</AlertDescription>
          </Alert>
          <div className="flex flex-col gap-2 sm:flex-row sm:justify-center">
            <Button type="button" onClick={onRetry}>
              {retryLabel}
            </Button>
            <Button type="button" variant="outline" onClick={onBack}>
              {backLabel}
            </Button>
          </div>
        </>
      ) : (
        <p role="status" className="flex items-center justify-center gap-2 text-sm text-muted-foreground">
          <LoaderCircle aria-hidden="true" className="size-4 animate-spin motion-reduce:animate-none" />
          {pendingMessage}
        </p>
      )}
    </Card>
  )
}
