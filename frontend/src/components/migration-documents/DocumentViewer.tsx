import { Download, ExternalLink, RotateCcw, RotateCw, TriangleAlert, ZoomIn, ZoomOut } from 'lucide-react'
import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react'

import { openStaffSubmissionFile } from '@/api/hooks/useMigrationDocuments'
import type { DocumentPreview } from '@/api/hooks/useMigrationReviewQueue'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { ALTERNATIVE_SHORT, boliviaDate, boliviaTime, fitLayout, type ReviewQueueItem } from '@/lib/migrationReviewQueue'
import { formatSize, fileTypeLabel } from '@/lib/migrationSubmissions'
import { apiErrorMessage } from '@/lib/userCredentials'
import { cn } from '@/lib/utils'

const TOOL_BUTTON = 'text-white hover:bg-white/15 hover:text-white data-pressed:bg-white/15'

function ToolGroup({ label, title, children }: { label: string; title?: string; children: ReactNode }) {
  return <div role="group" aria-label={label} title={title} className="flex items-center gap-0.5 rounded-lg bg-white/10 p-0.5">{children}</div>
}

function ToolButton({ label, children, className, ...props }: { label: string; children: ReactNode } & Omit<ComponentProps<typeof Button>, 'children'>) {
  return <Button variant="ghost" size="icon-sm" aria-label={label} className={cn(TOOL_BUTTON, 'disabled:text-white/60', className)} {...props}>{children}</Button>
}

/** The picture scaled to the view: 100% fits (never enlarges), the box keeps the scroll area exact while zoomed or turned. */
function ImageCanvas({ url, alt, zoom, rotation, onBroken }: { url: string; alt: string; zoom: number; rotation: number; onBroken: () => void }) {
  const canvas = useRef<HTMLDivElement>(null)
  const [viewport, setViewport] = useState({ w: 640, h: 440 })
  const [natural, setNatural] = useState<{ url: string; w: number; h: number } | null>(null)

  useEffect(() => {
    const node = canvas.current
    if (!node) return
    const measure = () => setViewport({ w: node.clientWidth, h: node.clientHeight })
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  const size = natural && natural.url === url ? natural : null
  const layout = size ? fitLayout({ natural: size, rotation, zoom, viewport }) : null
  return (
    <div
      ref={canvas}
      role="region"
      tabIndex={0}
      aria-label="Vista del documento. Usa las flechas para desplazarte cuando está ampliado."
      className="relative min-h-0 flex-1 overflow-auto bg-neutral-800 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring max-lg:h-[46dvh] max-lg:min-h-72 max-lg:flex-none"
    >
      <div className="flex min-h-full min-w-full p-5">
        <div className="relative m-auto flex-none" style={layout ? { width: layout.boxW, height: layout.boxH } : undefined}>
          <img
            src={url}
            alt={alt}
            onError={onBroken}
            onLoad={(event) => setNatural({ url, w: event.currentTarget.naturalWidth, h: event.currentTarget.naturalHeight })}
            className={cn('max-w-none rounded-sm bg-card shadow-lg motion-safe:transition-transform motion-safe:duration-150', layout ? 'absolute top-1/2 left-1/2 origin-center' : 'max-h-[60dvh] opacity-0')}
            style={layout && size ? { width: size.w, height: size.h, transform: `translate(-50%, -50%) rotate(${rotation}deg) scale(${layout.scale})` } : undefined}
          />
        </div>
      </div>
    </div>
  )
}

function Overlay({ children }: { children: ReactNode }) {
  return <div className="absolute inset-0 grid place-items-center bg-neutral-800 p-5">{children}</div>
}

function Message({ role, title, children, actions }: { role: 'alert' | 'status'; title: string; children: ReactNode; actions: ReactNode }) {
  return (
    <div role={role} className="grid max-w-sm gap-2 rounded-2xl bg-card p-4 text-card-foreground shadow-lg">
      <h3 className="flex items-center gap-2 text-base font-semibold"><TriangleAlert aria-hidden="true" className="size-4 text-warning-foreground" />{title}</h3>
      <p className="text-sm text-muted-foreground">{children}</p>
      <div className="mt-1 flex flex-wrap gap-2">{actions}</div>
    </div>
  )
}

function CompareStrip({ item }: { item: ReviewQueueItem }) {
  const rows: [string, string, string?][] = [
    ['Nombre', item.student.full_name],
    ['N.º de documento', item.student.document_number],
    ['Nacionalidad', item.student.nationality ?? 'Sin registrar'],
    ['Tipo elegido', ALTERNATIVE_SHORT[item.alternative], item.alternative_label],
  ]
  return (
    <section aria-labelledby="compare-heading" className="grid shrink-0 grid-cols-2 gap-x-3 gap-y-2 border-t bg-card px-3.5 py-2.5 sm:grid-cols-4">
      <h3 id="compare-heading" className="col-span-full -mb-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">Comparar con el registro</h3>
      {rows.map(([label, value, title]) => (
        <dl key={label} className="m-0 min-w-0">
          <dt className="text-xs text-muted-foreground">{label}</dt>
          <dd className="m-0 truncate text-sm font-semibold" title={title ?? value}>{value}</dd>
        </dl>
      ))}
    </section>
  )
}

export interface DocumentViewerProps {
  item: ReviewQueueItem
  preview: DocumentPreview
  zoom: number
  rotation: number
  onZoom: (direction: 1 | -1) => void
  onZoomFit: () => void
  onRotate: (direction: 1 | -1) => void
  /** The file was opened or downloaded outside the page: it counts as seen when this browser cannot draw it. */
  onOpened: () => void
}

/** The large viewer: images with zoom, rotation and fit; PDFs inline; fallbacks to download or open in a tab; and the registered data to compare. */
export function DocumentViewer({ item, preview, zoom, rotation, onZoom, onZoomFit, onRotate, onOpened }: DocumentViewerProps) {
  const { status } = preview
  const [openError, setOpenError] = useState<string | null>(null)
  const isImage = preview.kind === 'image'
  const canAdjust = status === 'ready' && isImage
  const fileError = (error: unknown) => setOpenError(apiErrorMessage(error, 'No se pudo abrir el archivo.'))
  const openTab = () => { onOpened(); setOpenError(null); openStaffSubmissionFile(item.id).catch(fileError) }
  const download = () => { onOpened(); setOpenError(null); openStaffSubmissionFile(item.id, true, item.original_name).catch(fileError) }
  const waiting = status === 'loading'

  return (
    <>
      <div className="flex shrink-0 flex-wrap items-center gap-2 bg-neutral-800 px-3 py-2 text-white">
        <div className="flex min-w-0 flex-1 basis-36 flex-col leading-tight">
          <b className="truncate text-sm font-semibold" title={item.original_name}>{item.original_name}</b>
          <small className="text-xs text-white/75">{fileTypeLabel(item.content_type)} · {formatSize(item.size_bytes)} · subido el {boliviaDate(item.created_at)} {boliviaTime(item.created_at)}</small>
        </div>
        <ToolGroup label="Zoom" title={isImage ? undefined : 'El visor del PDF tiene sus propios controles'}>
          <ToolButton label="Alejar (−)" disabled={!canAdjust} onClick={() => onZoom(-1)}><ZoomOut aria-hidden="true" /></ToolButton>
          <ToolButton label="Ajustar a la vista (0)" disabled={!canAdjust} onClick={onZoomFit} className="min-w-12 px-2 text-xs tabular-nums">{zoom}%</ToolButton>
          <ToolButton label="Acercar (+)" disabled={!canAdjust} onClick={() => onZoom(1)}><ZoomIn aria-hidden="true" /></ToolButton>
        </ToolGroup>
        <ToolGroup label="Girar" title={isImage ? undefined : 'El visor del PDF tiene sus propios controles'}>
          <ToolButton label="Girar a la izquierda ([)" disabled={!canAdjust} onClick={() => onRotate(-1)}><RotateCcw aria-hidden="true" /></ToolButton>
          <ToolButton label="Girar a la derecha (])" disabled={!canAdjust} onClick={() => onRotate(1)}><RotateCw aria-hidden="true" /></ToolButton>
        </ToolGroup>
        <ToolGroup label="Archivo">
          <ToolButton label={`Descargar ${item.original_name}`} title="Descargar" onClick={download}><Download aria-hidden="true" /></ToolButton>
          <ToolButton label="Abrir en una pestaña nueva" title="Abrir en una pestaña nueva" onClick={openTab} className="max-lg:hidden"><ExternalLink aria-hidden="true" /></ToolButton>
        </ToolGroup>
      </div>

      <div className="relative flex min-h-0 flex-1 flex-col">
        {status === 'ready' && preview.url && isImage && (
          <ImageCanvas url={preview.url} alt={`${item.alternative_label} de ${item.student.full_name}`} zoom={zoom} rotation={rotation} onBroken={preview.markBroken} />
        )}
        {status === 'ready' && preview.url && preview.kind === 'pdf' && (
          <object
            data={preview.url}
            type="application/pdf"
            aria-label={`PDF de ${item.student.full_name}`}
            onError={preview.markBroken}
            className="min-h-0 flex-1 bg-neutral-800 max-lg:h-[60dvh] max-lg:flex-none"
          >
            <p className="p-4 text-sm text-white">Este navegador no muestra el PDF aquí. Ábrelo en una pestaña nueva o descárgalo.</p>
          </object>
        )}
        {waiting && (
          <div role="status" aria-label="Cargando documento" className="grid flex-1 place-items-center bg-neutral-800 text-white max-lg:h-[46dvh] max-lg:min-h-72 max-lg:flex-none">
            <Spinner aria-hidden="true" className="size-7" />
          </div>
        )}
        {status === 'external' && (
          <Overlay>
            <Message
              role="status"
              title="Este navegador no muestra PDF aquí"
              actions={(
                <>
                  <Button size="sm" onClick={openTab}><ExternalLink aria-hidden="true" />Abrir en una pestaña nueva</Button>
                  <Button size="sm" variant="outline" onClick={download}><Download aria-hidden="true" />Descargar</Button>
                </>
              )}
            >
              Ábrelo en una pestaña nueva o descárgalo para revisarlo; después podrás aprobarlo.
            </Message>
          </Overlay>
        )}
        {status === 'failed' && (
          <Overlay>
            <Message
              role="alert"
              title="No se pudo cargar la vista previa"
              actions={(
                <>
                  <Button size="sm" onClick={preview.retry}>Reintentar</Button>
                  <Button size="sm" variant="outline" onClick={download}><Download aria-hidden="true" />Descargar</Button>
                </>
              )}
            >
              {item.status === 'en_revision' ? 'El documento sigue en revisión: no se guardó ningún cambio.' : 'No se guardó ningún cambio.'} Reintenta o descarga el archivo para verlo fuera de esta pantalla.
            </Message>
          </Overlay>
        )}
      </div>
      {openError && <p role="alert" className="m-0 shrink-0 border-t bg-card px-3.5 py-2 text-sm text-destructive-foreground">{openError}</p>}
      <CompareStrip item={item} />
    </>
  )
}
