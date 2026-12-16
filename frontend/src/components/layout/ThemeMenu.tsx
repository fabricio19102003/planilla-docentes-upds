import type { LucideIcon } from 'lucide-react'
import type { ReactElement } from 'react'

import { Menu, MenuPopup, MenuRadioGroup, MenuRadioItem, MenuTrigger } from '@/components/ui/menu'
import type { ThemePreference } from '@/lib/theme'

const focusNode = (node: HTMLElement | null) => node?.focus()

interface ThemeMenuProps {
  /** The trigger button, built by ThemeToggle (the stand-in shows the same one). */
  trigger: ReactElement
  triggerIcon: ReactElement
  options: { value: ThemePreference; label: string; Icon: LucideIcon }[]
  groupLabel: string
  titleLabel: string
  preference: ThemePreference
  onChange: (next: ThemePreference) => void
  /** Opens as soon as it mounts: the stand-in was already pressed. */
  defaultOpen: boolean
  /** Takes the focus as soon as it mounts: the stand-in had it. */
  focusOnMount: boolean
}

/** The popup half of ThemeToggle: its own chunk, loaded on the first hover, focus or press of the toggle. */
export function ThemeMenu({ trigger, triggerIcon, options, groupLabel, titleLabel, preference, onChange, defaultOpen, focusOnMount }: ThemeMenuProps) {
  return (
    <Menu defaultOpen={defaultOpen}>
      <MenuTrigger ref={focusOnMount ? focusNode : undefined} render={trigger}>
        {triggerIcon}
      </MenuTrigger>
      <MenuPopup align="end" className="min-w-40">
        <MenuRadioGroup aria-label={groupLabel} value={preference} onValueChange={(next) => onChange(next as ThemePreference)}>
          {options.map(({ value, label, Icon }) => (
            <MenuRadioItem key={value} value={value} aria-label={`${titleLabel}: ${label}`}>
              <span className="flex items-center gap-2"><Icon aria-hidden="true" />{label}</span>
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </MenuPopup>
    </Menu>
  )
}
