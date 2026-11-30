// Usage events. Fire-and-forget: a failed event never interrupts the clinician.
import { api } from './api/client'
import type { EventType } from './api/schema'

export function track(type: EventType, case_id?: string, ref?: string): void {
  api.event({ type, case_id: case_id ?? null, ref: ref ?? null, at: new Date().toISOString() }).catch(() => {})
}

// source_viewed is debounced: it counts only after the source has been shown for DWELL ms,
// and the same ref on the same card is not re-sent within REPEAT ms.
const DWELL = 400
const REPEAT = 10_000
let timer: ReturnType<typeof setTimeout> | undefined
const lastSent = new Map<string, number>()

export function sourceShown(case_id: string, ref: string): void {
  clearTimeout(timer)
  timer = setTimeout(() => {
    const key = `${case_id}|${ref}`
    const now = Date.now()
    if (now - (lastSent.get(key) ?? 0) < REPEAT) return
    lastSent.set(key, now)
    track('source_viewed', case_id, ref)
  }, DWELL)
}

export function sourceHidden(): void {
  clearTimeout(timer)
}
