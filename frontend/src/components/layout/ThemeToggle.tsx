import { Monitor, Moon, Sun, type LucideIcon } from 'lucide-react'
import { cloneElement, useEffect, useState, type KeyboardEvent, type PointerEvent } from 'react'

import { Button } from '@/components/ui/button'
import { useTheme } from '@/context/ThemeContext'
import { useLoadOnIntent } from '@/hooks/use-load-on-intent'
import type { ThemePreference } from '@/lib/theme'
import { cn } from '@/lib/utils'
import type { ThemeMenu as ThemeMenuComponent } from './ThemeMenu'

// The menu popup (floating-ui, base-ui menu) is a separate chunk: the toggle paints as a plain button, the chunk starts
// loading on the first hover, focus or press, and the menu replaces the button once it is there. The button stays in
// the page meanwhile (no Suspense fallback remount), so the focus stays on it and a press made before the chunk
// arrives is remembered and opens the menu as soon as it mounts.
const loadThemeMenu = () => import('./ThemeMenu')

/** Keys that open the menu from its trigger. */
const OPEN_KEYS = ['Enter', ' ', 'ArrowDown']

const OPTIONS: { value: ThemePreference; label: string; Icon: LucideIcon }[] = [
  { value: 'light', label: 'Claro', Icon: Sun },
  { value: 'dark', label: 'Oscuro', Icon: Moon },
  { value: 'system', label: 'Sistema', Icon: Monitor },
]

const VARIANT_CLASS = {
  default: '',
  // Sits on the dark brand band, like the "Salir" button.
  brand: 'border-brand-foreground/30 bg-brand-foreground/10 text-brand-foreground hover:bg-brand-foreground/20 hover:text-brand-foreground',
} as const

/** Visible texts; the staff portal uses the Spanish defaults, the student portal passes its translation. */
export type ThemeToggleLabels = { title: string; group: string } & Record<ThemePreference, string>

const DEFAULT_LABELS: ThemeToggleLabels = { title: 'Tema', group: 'Tema de la interfaz', light: 'Claro', dark: 'Oscuro', system: 'Sistema' }

export function ThemeToggle({ variant = 'default', className, labels = DEFAULT_LABELS }: {
  variant?: keyof typeof VARIANT_CLASS; className?: string; labels?: ThemeToggleLabels
}) {
  const { preference, setPreference } = useTheme()
  const options = OPTIONS.map((option) => ({ ...option, label: labels[option.value] }))
  const current = options.find((option) => option.value === preference) ?? options[2]
  const CurrentIcon = current.Icon
  const { intent, handlers } = useLoadOnIntent()
  const [menu, setMenu] = useState<{ Component: typeof ThemeMenuComponent } | null>(null)
  const [openRequested, setOpenRequested] = useState(false)
  const [focused, setFocused] = useState(false)

  useEffect(() => {
    if (!intent && !openRequested) return
    let current = true
    loadThemeMenu().then(
      ({ ThemeMenu: Component }) => { if (current) setMenu({ Component }) },
      // The chunk did not arrive: the next press asks again.
      () => { if (current) setOpenRequested(false) },
    )
    return () => { current = false }
  }, [intent, openRequested])

  const button = (
    <Button
      type="button"
      variant={variant === 'brand' ? 'outline' : 'ghost'}
      size="icon"
      aria-label={`${labels.title}: ${current.label}`}
      title={`${labels.title}: ${current.label}`}
      className={cn(VARIANT_CLASS[variant], className)}
    />
  )
  const icon = <CurrentIcon aria-hidden="true" />
  const standIn = cloneElement(button, {
    ...handlers,
    onFocus: () => { setFocused(true); handlers.onFocus() },
    onBlur: () => setFocused(false),
    onPointerDown: (event: PointerEvent) => {
      handlers.onPointerDown(event)
      // A touch opens on the click that follows, as the real trigger does.
      if (event.pointerType !== 'touch') setOpenRequested(true)
    },
    onKeyDown: (event: KeyboardEvent) => {
      if (!OPEN_KEYS.includes(event.key)) return
      if (event.key === 'ArrowDown') event.preventDefault()
      setOpenRequested(true)
    },
    onClick: () => setOpenRequested(true),
    'aria-haspopup': 'menu',
    'aria-expanded': false,
    // Tells the tooltip wrapped around the toggle that a press is waiting for the menu: it must not remount the toggle.
    'data-open-pending': openRequested ? 'true' : undefined,
  } as object, icon)
  if (!menu) return standIn

  return (
    <menu.Component
      trigger={button}
      triggerIcon={icon}
      options={options}
      groupLabel={labels.group}
      titleLabel={labels.title}
      preference={preference}
      onChange={setPreference}
      defaultOpen={openRequested}
      focusOnMount={focused}
    />
  )
}
