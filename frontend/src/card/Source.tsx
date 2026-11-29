// A value with its source. Hover or keyboard focus shows value, unit, date, how long ago, display and ref.
import { useId, useState, type ReactNode } from 'react'
import { sourceHidden, sourceShown } from '../events'
import { agoLabel, formatValue } from './format'

export interface SourceInfo {
  value?: unknown
  unit?: string | null
  date?: string | null
  days_ago?: number | null
  display?: string | null
  ref?: string | null
  from_note?: boolean
}

export function Source({ caseId, src, children }: { caseId: string; src: SourceInfo; children?: ReactNode }) {
  const [open, setOpen] = useState(false)
  const id = useId()
  const ago = agoLabel(src.days_ago)

  const show = () => {
    setOpen(true)
    if (src.ref) sourceShown(caseId, src.ref)
  }
  const hide = () => {
    setOpen(false)
    sourceHidden()
  }

  return (
    <span className="src" onMouseEnter={show} onMouseLeave={hide}>
      <button
        type="button"
        className="src-trigger"
        aria-describedby={open ? id : undefined}
        onFocus={show}
        onBlur={hide}
        onKeyDown={(e) => { if (e.key === 'Escape') hide() }}
      >
        {children ?? formatValue(src.value, src.unit)}
      </button>
      {open && (
        <span role="tooltip" id={id} className="src-tip">
          <span className="src-tip-value">{formatValue(src.value, src.unit)}</span>
          {(src.date || ago) && (
            <span>{[src.date, ago].filter(Boolean).join(' · ')}</span>
          )}
          {src.display && <span>{src.display}</span>}
          {src.from_note && <span>From the referral note</span>}
          {src.ref && <span className="src-tip-ref">{src.ref}</span>}
        </span>
      )}
    </span>
  )
}
