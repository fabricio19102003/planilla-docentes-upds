import { useState } from 'react'

import { DocumentTypesPanel } from '@/components/migration-documents/DocumentTypesPanel'
import { ReviewWorkspace } from '@/components/migration-documents/ReviewWorkspace'
import { PageHeader } from '@/components/shared/PageHeader'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { cn } from '@/lib/utils'

type Tab = 'uploaded' | 'types'

/**
 * From `lg` the review of the uploaded documents is as tall as the screen below the app header (3.5rem + the 1.5rem padding
 * of `main`, both sides): the queue, the viewer and the decision each scroll inside their own pane. On a short screen the
 * page keeps a minimum height and scrolls; below `lg` the page scrolls as usual (queue → detail).
 */
const REVIEW_PAGE = 'lg:flex lg:h-[calc(100dvh-6.75rem)] lg:min-h-[44rem] lg:flex-col lg:gap-4 lg:space-y-0'

export function MigrationDocumentsPage() {
  const [tab, setTab] = useState<Tab>('uploaded')
  const [view, setView] = useState<'list' | 'detail'>('list')
  const reviewing = tab === 'uploaded'
  // On a phone the open document takes the whole screen: the page header and the tabs step aside.
  const hideChrome = reviewing && view === 'detail'
  return (
    <div className={cn('space-y-5', reviewing && REVIEW_PAGE)}>
      <PageHeader
        className={cn(reviewing && 'lg:mb-0', hideChrome && 'max-lg:hidden')}
        title="Documentos migratorios"
        description="Un estudiante extranjero está regularizado cuando tiene un documento subido por él aprobado y vigente, o cuando tiene registrados todos los documentos activos de la lista de tipos y ninguno está vencido."
      />
      <Tabs value={tab} onValueChange={(value) => setTab(value as Tab)} className={cn(reviewing && 'lg:min-h-0 lg:flex-1')}>
        <TabsList variant="underline" aria-label="Documentos migratorios" className={cn(hideChrome && 'max-lg:hidden')}>
          <TabsTrigger value="uploaded">Documentos subidos</TabsTrigger>
          <TabsTrigger value="types">Tipos de documento</TabsTrigger>
        </TabsList>
        <TabsContent value="uploaded" className={cn('pt-3', reviewing && 'lg:flex lg:min-h-0 lg:flex-1 lg:flex-col')}>
          <ReviewWorkspace view={view} onViewChange={setView} />
        </TabsContent>
        <TabsContent value="types" className="pt-4"><DocumentTypesPanel /></TabsContent>
      </Tabs>
    </div>
  )
}
