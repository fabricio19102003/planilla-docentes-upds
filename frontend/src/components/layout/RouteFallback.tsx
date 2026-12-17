/** Shown while the chunk of a lazy route loads: the same spinner as the session check of ProtectedRoute. */
export function RouteFallback() {
  return (
    <div role="status" className="flex min-h-[40vh] flex-1 items-center justify-center p-6">
      <div className="text-center">
        <div className="mx-auto mb-3 size-8 animate-spin rounded-full border-2 border-brand/30 border-t-brand motion-reduce:animate-none" />
        <p className="text-sm text-muted-foreground">Cargando...</p>
      </div>
    </div>
  )
}
