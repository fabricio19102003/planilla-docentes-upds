import { Check } from 'lucide-react'

import { Meter } from '@/components/student'
import { useStudentT } from '@/i18n/student/useStudentLanguage'
import { RichText } from '@/i18n/student/RichText'
import type { GroupOption } from '@/lib/reenrollmentState'
import { groupLabel } from '@/lib/studentPortalState'
import { ShiftGlyph } from './ShiftGlyph'
import { groupSeats, isExtraGroup, orderGroups, shiftTurnoName } from './reenrollment-view'

interface GroupCardsProps {
  groups: GroupOption[]
  mainGroup: number | null
  onChange: (id: number) => void
  disabled: boolean
}

/**
 * Rich radio cards for the semester group: turno icon, seats meter, animated selected state. Native radios keep the keyboard
 * semantics. Regular shifts come first; a special group (EXTRA) comes last and says what it is.
 */
export function GroupCards({ groups, mainGroup, onChange, disabled }: GroupCardsProps) {
  const t = useStudentT()
  return (
    <div className="rm-groups" role="presentation">
      {orderGroups(groups).map((group) => {
        const selected = mainGroup === group.id
        const extra = isExtraGroup(group)
        const unavailable = group.is_full && !selected
        const seats = groupSeats(group, t)
        return (
          <label key={group.id} data-selected={selected ? '' : undefined} data-full={group.is_full ? '' : undefined} data-extra={extra ? '' : undefined}
            className="sp-radio-card rm-group">
            <input type="radio" name="main-group" value={group.id} checked={selected} className="rm-group-input"
              aria-label={groupLabel(group, t)} disabled={disabled || unavailable} onChange={() => onChange(group.id)} />
            <span className="rm-group-top">
              <span aria-hidden="true" className="sp-radio-icon rm-group-tile"><ShiftGlyph shift={group.shift} /></span>
              <span className="rm-group-code">{group.code}</span>
              <span aria-hidden="true" className="rm-group-check"><Check /></span>
            </span>
            <span className="rm-group-name">{extra ? t('groupCard.extraName') : shiftTurnoName(group.shift, t)}</span>
            {extra && <span className="rm-group-extra">{t('groupCard.extra')}</span>}
            {seats && (
              <span className="rm-group-seats" data-tone={seats.tone}>
                <span className="rm-group-seats-text">
                  <RichText text={t('groupCard.seats', { free: seats.free, capacity: seats.capacity })} />
                  {seats.full ? <span className="rm-group-flag">{t('groupCard.noSeats')}</span> : seats.tone === 'warn' ? <span className="rm-group-flag">{t('groupCard.almostFull')}</span> : null}
                </span>
                <Meter value={seats.occupied} max={seats.capacity} segments={seats.segments} tone={seats.tone}
                  label={t('groupCard.seatsLabel', { code: group.code })} valueText={seats.text} />
              </span>
            )}
          </label>
        )
      })}
    </div>
  )
}
