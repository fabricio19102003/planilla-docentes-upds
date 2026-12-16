import { Suspense } from 'react'
import { Outlet, useLocation } from 'react-router-dom'
import { Header } from './Header'
import { AppSidebar } from './Sidebar'
import { SidebarProvider } from '@/components/ui/sidebar'
import { RouteFallback } from './RouteFallback'

// The sidebar state is persisted by the coss sidebar in the `sidebar_state` cookie.
function readSidebarOpen(): boolean {
  const match = document.cookie.match(/(?:^|;\s*)sidebar_state=(true|false)/)
  return match ? match[1] === 'true' : true
}

export function Layout() {
  const { pathname } = useLocation()
  return (
    <SidebarProvider defaultOpen={readSidebarOpen()}>
      <AppSidebar />
      <div className="flex min-w-0 flex-1 flex-col bg-canvas">
        <Header />
        <main key={pathname} className="page-enter min-w-0 overflow-x-clip p-3 sm:p-4 md:p-6">
          {/* The shell stays on screen while the chunk of the next page loads. */}
          <Suspense fallback={<RouteFallback />}>
            <Outlet />
          </Suspense>
        </main>
      </div>
    </SidebarProvider>
  )
}
