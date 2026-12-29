import { Check } from 'lucide-react'

import type { Side } from '@/lib/documentFlow'
import type { PickedFile } from '@/lib/documentDraft'

export type DrawingKind = Side | 'sheet'

const BACK_TEXT = [[15, 86], [25, 70], [35, 80], [45, 56]]
const CODE_BLOCKS = [[117, 19], [131, 19], [124, 26], [117, 33], [138, 33], [131, 38]]
const BARS = [14, 19, 22, 29, 32, 38, 45, 48, 53, 60, 64, 71, 74, 80, 86, 89, 96, 103, 106, 112, 119, 122, 128, 135, 141]

/** A generic picture of what goes in each file: a card's face, its reverse, or a whole sheet. It copies no real document. */
export function SideDrawing({ kind }: { kind: DrawingKind }) {
  return (
    <svg className="df-draw" viewBox="0 0 160 101" aria-hidden="true" focusable="false">
      {kind === 'sheet' ? (
        <>
          <rect className="df-base" x="45" y="3" width="70" height="95" rx="5" />
          <rect className="df-key" x="54" y="13" width="40" height="6" rx="3" />
          {[27, 36, 45, 54, 63].map((y, index) => <rect key={y} className="df-line" x="54" y={y} width={index % 2 ? 44 : 52} height="4" rx="2" />)}
          <rect className="df-soft" x="54" y="74" width="52" height="15" rx="3" />
        </>
      ) : (
        <rect className="df-base" x="2" y="2" width="156" height="97" rx="10" />
      )}
      {kind === 'front' && (
        <>
          <rect className="df-soft" x="14" y="18" width="44" height="62" rx="6" />
          <circle className="df-key" cx="36" cy="40" r="11" />
          <path className="df-key" d="M19 80c1-30 33-30 34 0z" />
          <rect className="df-key" x="70" y="24" width="72" height="8" rx="4" />
          <rect className="df-key" x="70" y="38" width="52" height="8" rx="4" />
          <rect className="df-line" x="70" y="58" width="70" height="4" rx="2" />
          <rect className="df-line" x="70" y="69" width="44" height="4" rx="2" />
        </>
      )}
      {kind === 'back' && (
        <>
          {BACK_TEXT.map(([y, width]) => <rect key={y} className="df-line" x="14" y={y} width={width} height="4" rx="2" />)}
          <rect className="df-soft" x="112" y="14" width="34" height="34" rx="4" />
          {CODE_BLOCKS.map(([x, y]) => <rect key={`${x}-${y}`} className="df-key" x={x} y={y} width="7" height="6" />)}
          {BARS.map((x, index) => <rect key={x} className="df-bar" x={x} y="66" width={index % 3 ? 2 : 4} height="21" />)}
        </>
      )}
    </svg>
  )
}

/** The chosen file of a side as it looks on the desk: its picture, or a clear «PDF». */
export function Thumbnail({ picked, label }: { picked: PickedFile; label: string }) {
  return (
    <span className="df-photo" role="img" aria-label={label}>
      {picked.url ? <img src={picked.url} alt="" /> : <span className="df-pdf">PDF</span>}
      <span className="df-tick" aria-hidden="true"><Check /></span>
    </span>
  )
}
