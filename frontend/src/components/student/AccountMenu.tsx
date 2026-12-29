import { ClipboardCheck, IdCard, KeyRound, LifeBuoy, LogOut, NotebookPen } from 'lucide-react'
import type { ReactElement, ReactNode } from 'react'

import { Menu, MenuGroup, MenuGroupLabel, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from '@/components/ui/menu'
import { useStudentT } from '@/i18n/student/useStudentLanguage'
import { initials } from './account-initials'

const focusNode = (node: HTMLElement | null) => node?.focus()

export interface AccountProfile {
  full_name: string
  document_number?: string | null
  curriculum_plan?: string | null
}

interface AccountMenuProps {
  /** The trigger button, built by DeferredAccountMenu (the stand-in shows the same one). */
  trigger: ReactElement
  triggerContent: ReactNode
  profile: AccountProfile | undefined
  onChangePassword: () => void
  onOpenExams: () => void
  onOpenHelp: () => void
  helpUnread: number
  onLogout: () => void
  /** Opens as soon as it mounts: the stand-in was already pressed. */
  defaultOpen: boolean
  /** Takes the focus as soon as it mounts: the stand-in had it. */
  focusOnMount: boolean
}

/** The popup half of the account menu of the student shell: its own chunk, loaded on the first hover, focus or press. */
export function AccountMenu({ trigger, triggerContent, profile, onChangePassword, onOpenExams, onOpenHelp, helpUnread, onLogout, defaultOpen, focusOnMount }: AccountMenuProps) {
  const t = useStudentT()
  return (
    <Menu defaultOpen={defaultOpen}>
      <MenuTrigger ref={focusOnMount ? focusNode : undefined} render={trigger}>
        {triggerContent}
      </MenuTrigger>
      <MenuPopup align="end" sideOffset={10} className="sp-glass-sheet sps-menu">
        <MenuGroup>
          {profile && (
            <MenuGroupLabel className="sps-menu-head">
              <span aria-hidden="true" className="sps-avatar sps-avatar--lg">{initials(profile.full_name)}</span>
              <span className="sps-menu-who">
                <b className="truncate">{profile.full_name}</b>
                {profile.document_number && <span><IdCard aria-hidden="true" />{t('shell.doc', { number: profile.document_number })}</span>}
                {profile.curriculum_plan && <span><ClipboardCheck aria-hidden="true" />{t('shell.plan', { plan: profile.curriculum_plan })}</span>}
              </span>
            </MenuGroupLabel>
          )}
          <MenuItem className="sps-menu-item min-h-11 sm:min-h-11 md:hidden" onClick={onOpenExams}>
            <NotebookPen aria-hidden="true" />{t('nav.exams')}
          </MenuItem>
          <MenuItem className="sps-menu-item min-h-11 sm:min-h-11" onClick={onOpenHelp}>
            <LifeBuoy aria-hidden="true" />{t('nav.help')}
            {helpUnread > 0 && (
              <span className="ml-auto min-w-5 rounded-full bg-destructive px-1.5 text-center text-xs font-bold text-white">
                <span aria-hidden="true">{helpUnread > 9 ? '9+' : helpUnread}</span>
                <span className="sr-only">{t('shell.helpUnread', { count: helpUnread })}</span>
              </span>
            )}
          </MenuItem>
          <MenuItem className="sps-menu-item min-h-11 sm:min-h-11" onClick={onChangePassword}>
            <KeyRound aria-hidden="true" />{t('shell.changePassword')}
          </MenuItem>
          <MenuSeparator />
          <MenuItem className="sps-menu-item sps-menu-item--danger min-h-11 sm:min-h-11" onClick={onLogout}>
            <LogOut aria-hidden="true" />{t('shell.logout')}
          </MenuItem>
        </MenuGroup>
      </MenuPopup>
    </Menu>
  )
}
