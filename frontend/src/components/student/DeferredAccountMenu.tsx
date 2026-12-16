import { ChevronDown, GraduationCap } from 'lucide-react'
import { Suspense, cloneElement } from 'react'

import { Button } from '@/components/ui/button'
import { useLoadOnIntent } from '@/hooks/use-load-on-intent'
import { useStudentT } from '@/i18n/student/useStudentLanguage'
import { lazyNamed } from '@/lib/lazyNamed'
import { initials } from './account-initials'
import type { AccountProfile } from './AccountMenu'

// The popup (floating-ui, base-ui menu) is a separate chunk: the shell paints with this plain button, which has the
// markup of the menu trigger, and swaps in the real menu on the first hover, focus or press.
const AccountMenu = lazyNamed(() => import('./AccountMenu'), 'AccountMenu')

interface DeferredAccountMenuProps {
  profile: AccountProfile | undefined
  onChangePassword: () => void
  onLogout: () => void
}

/** Account menu of the student header; the popup code loads on first use. */
export function DeferredAccountMenu({ profile, onChangePassword, onLogout }: DeferredAccountMenuProps) {
  const t = useStudentT()
  const { intent, handlers } = useLoadOnIntent()

  const button = (
    <Button
      type="button"
      variant="outline"
      aria-label={profile ? t('shell.accountOf', { name: profile.full_name }) : t('shell.account')}
      className="sps-account h-11 gap-2 border-brand-foreground/30 bg-brand-foreground/10 px-1.5 text-brand-foreground hover:bg-brand-foreground/20 hover:text-brand-foreground active:scale-95 motion-reduce:active:scale-100 sm:h-10 md:pr-3"
    />
  )
  const content = (
    <>
      <span aria-hidden="true" className="sps-avatar">
        {profile ? initials(profile.full_name) : <GraduationCap />}
      </span>
      {profile && <span className="hidden max-w-48 truncate text-sm font-extrabold md:inline">{profile.full_name}</span>}
      <ChevronDown aria-hidden="true" className="sps-chevron hidden md:block" />
    </>
  )
  const standIn = cloneElement(button, { ...handlers, 'aria-haspopup': 'menu', 'aria-expanded': false } as object, content)
  if (!intent) return standIn

  return (
    <Suspense fallback={standIn}>
      <AccountMenu
        trigger={button}
        triggerContent={content}
        profile={profile}
        onChangePassword={onChangePassword}
        onLogout={onLogout}
        defaultOpen={intent === 'press' || intent === 'touch'}
        focusOnMount={intent === 'focus'}
      />
    </Suspense>
  )
}
