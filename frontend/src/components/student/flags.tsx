import type { SVGProps } from 'react'

type FlagProps = Omit<SVGProps<SVGSVGElement>, 'children'> & { title: string }

/** Spain: red, yellow, red bands in 1:2:1 (simplified, without the coat of arms). Inline SVG: emoji flags do not render on Windows. */
export function SpainFlag({ title, ...props }: FlagProps) {
  return (
    <svg viewBox="0 0 30 20" role="img" aria-label={title} focusable="false" {...props}>
      <rect width="30" height="5" y="0" fill="#c60b1e" />
      <rect width="30" height="10" y="5" fill="#ffc400" />
      <rect width="30" height="5" y="15" fill="#c60b1e" />
    </svg>
  )
}

/** Bolivia: red, yellow and green bands (without the coat of arms). */
export function BoliviaFlag({ title, ...props }: FlagProps) {
  return (
    <svg viewBox="0 0 30 20" role="img" aria-label={title} focusable="false" {...props}>
      <rect width="30" height="6.67" y="0" fill="#d52b1e" />
      <rect width="30" height="6.67" y="6.67" fill="#f9e300" />
      <rect width="30" height="6.66" y="13.34" fill="#007934" />
    </svg>
  )
}

/** Brazil: green field, yellow rhombus and blue disc (simplified, without the motto band). */
export function BrazilFlag({ title, ...props }: FlagProps) {
  return (
    <svg viewBox="0 0 30 20" role="img" aria-label={title} focusable="false" {...props}>
      <rect width="30" height="20" fill="#009b3a" />
      <polygon points="15,2 27.5,10 15,18 2.5,10" fill="#ffdf00" />
      <circle cx="15" cy="10" r="4.6" fill="#002776" />
    </svg>
  )
}
