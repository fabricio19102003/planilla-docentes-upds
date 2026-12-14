import { Kbd } from '@/components/ui/kbd'
import { SHORTCUT_LEGEND } from '@/lib/migrationReviewQueue'

/** The keyboard shortcuts of the review, always visible on a desktop; phones have no keyboard. */
export function ShortcutLegend() {
  return (
    <div role="note" aria-label="Atajos de teclado" className="flex shrink-0 flex-wrap items-center gap-x-3.5 gap-y-1.5 text-xs text-muted-foreground max-lg:hidden">
      {SHORTCUT_LEGEND.map((shortcut) => (
        <span key={shortcut.label} className="inline-flex items-center gap-1.5">
          <span className="inline-flex items-center gap-0.5">
            {shortcut.keys.map((key, index) => (
              <span key={key} className="inline-flex items-center gap-0.5">
                {index > 0 && shortcut.keys[0] === 'Ctrl' && '+'}
                <Kbd>{key}</Kbd>
              </span>
            ))}
          </span>
          {shortcut.label}
        </span>
      ))}
    </div>
  )
}
