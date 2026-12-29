import { ChevronDown, GraduationCap } from 'lucide-react'
import { cloneElement, useEffect, useState, type KeyboardEvent, type PointerEvent } from 'react'

import { Button } from '@/components/ui/button'
import { useLoadOnIntent } from '@/hooks/use-load-on-intent'
import { useStudentT } from '@/i18n/student/useStudentLanguage'
import { initials } from './account-initials'
import type { AccountMenu as AccountMenuComponent, AccountProfile } from './AccountMenu'

// The popup (floating-ui, base-ui menu) is a separate chunk: the shell paints with this plain button, which has the
// markup of the menu trigger. The chunk starts loading on the first hover, focus or press and the real menu replaces
// the button once it is there. The button stays in the page meanwhile (no Suspense fallback remount), so the focus
// stays on it and a press made before the chunk arrives is remembered and opens the menu as soon as it mounts.
const loadAccountMenu = () => import('./AccountMenu')

/** Keys that open the menu from its trigger. */
const OPEN_KEYS = ['Enter', ' ', 'ArrowDown']

interface DeferredAccountMenuProps {
  profile: AccountProfile | undefined
  onChangePassword: () => void
  /** Exámenes is not a tab of the phone bar: the account menu offers it there. */
  onOpenExams: () => void
  /** «Ayuda» lives in this menu, on every page, so neither bar gets wider. */
  onOpenHelp: () => void
  helpUnread: number
  onLogout: () => void
}

/** Account menu of the student header; the popup code loads on first use. */
export function DeferredAccountMenu({ profile, onChangePassword, onOpenExams, onOpenHelp, helpUnread, onLogout }: DeferredAccountMenuProps) {
  const t = useStudentT()
  const { intent, handlers } = useLoadOnIntent()
  const [menu, setMenu] = useState<{ Component: typeof AccountMenuComponent } | null>(null)
  const [openRequested, setOpenRequested] = useState(false)
  const [focused, setFocused] = useState(false)

  useEffect(() => {
    if (!intent && !openRequested) return
    let current = true
    loadAccountMenu().then(
      ({ AccountMenu: Component }) => { if (current) setMenu({ Component }) },
      // The chunk did not arrive: the next press asks again.
      () => { if (current) setOpenRequested(false) },
    )
    return () => { current = false }
  }, [intent, openRequested])

  const button = (
    <Button
      type="button"
      variant="outline"
      aria-label={profile ? t('shell.accountOf', { name: profile.full_name }) : t('shell.account')}
      className="sps-account relative h-11 gap-2 border-brand-foreground/30 bg-brand-foreground/10 px-1.5 text-brand-foreground hover:bg-brand-foreground/20 hover:text-brand-foreground active:scale-95 motion-reduce:active:scale-100 sm:h-10 md:pr-3"
    />
  )
  const content = (
    <>
      <span aria-hidden="true" className="sps-avatar">
        {profile ? initials(profile.full_name) : <GraduationCap />}
      </span>
      {profile && <span className="hidden max-w-48 truncate text-sm font-extrabold md:inline">{profile.full_name}</span>}
      <ChevronDown aria-hidden="true" className="sps-chevron hidden md:block" />
      {helpUnread > 0 && <span aria-hidden="true" data-testid="help-unread-dot" className="absolute -right-1 -top-1 size-3 rounded-full border-2 border-brand bg-destructive" />}
    </>
  )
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
  } as object, content)
  if (!menu) return standIn

  return (
    <menu.Component
      trigger={button}
      triggerContent={content}
      profile={profile}
      onChangePassword={onChangePassword}
      onOpenExams={onOpenExams}
      onOpenHelp={onOpenHelp}
      helpUnread={helpUnread}
      onLogout={onLogout}
      defaultOpen={openRequested}
      focusOnMount={focused}
    />
  )
}
