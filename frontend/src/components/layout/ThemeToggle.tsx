import { Monitor, Moon, Sun, type LucideIcon } from 'lucide-react'
import { Suspense, cloneElement } from 'react'

import { Button } from '@/components/ui/button'
import { useTheme } from '@/context/ThemeContext'
import { useLoadOnIntent } from '@/hooks/use-load-on-intent'
import { lazyNamed } from '@/lib/lazyNamed'
import type { ThemePreference } from '@/lib/theme'
import { cn } from '@/lib/utils'

// The menu popup (floating-ui, base-ui menu) is a separate chunk: the toggle paints as a plain button and swaps in the
// menu on the first hover, focus or press.
const ThemeMenu = lazyNamed(() => import('./ThemeMenu'), 'ThemeMenu')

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
  const standIn = cloneElement(button, { ...handlers, 'aria-haspopup': 'menu', 'aria-expanded': false } as object, icon)
  if (!intent) return standIn

  return (
    <Suspense fallback={standIn}>
      <ThemeMenu
        trigger={button}
        triggerIcon={icon}
        options={options}
        groupLabel={labels.group}
        titleLabel={labels.title}
        preference={preference}
        onChange={setPreference}
        defaultOpen={intent === 'press' || intent === 'touch'}
        focusOnMount={intent === 'focus'}
      />
    </Suspense>
  )
}
