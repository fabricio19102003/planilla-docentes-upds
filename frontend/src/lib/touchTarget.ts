/**
 * Dense tables keep small icons and 16 px checkboxes; the area that answers a tap or a click is made larger around them
 * (a 36 px square) without moving anything. The checkbox already is `relative`, so its `after` box is anchored to it.
 */
export const CHECKBOX_HIT_AREA = 'after:absolute after:-inset-2.5'

/** Icon-only buttons of a table row: 32 px at every width (the base `icon-sm` shrinks to 28 px from `sm`). */
export const ROW_ICON_BUTTON = 'size-8 sm:size-8'
