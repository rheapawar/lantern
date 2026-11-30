// The specialist's working input with debounced autosave (PUT /cards/{id}/specialist).
// The draft is the source of truth on screen; the server's reply only updates the rest of the card,
// so typing is never overwritten by a slower save coming back.
import { useCallback, useEffect, useRef, useState } from 'react'
import { api, ApiError } from '../api/client'
import type { CardView, SpecialistInput } from '../api/schema'

export const SAVE_DEBOUNCE_MS = 800

export type SaveState =
  | { kind: 'idle' }
  | { kind: 'pending' }
  | { kind: 'saving' }
  | { kind: 'saved'; at: Date }
  | { kind: 'error'; status: number | null; message: string }

// The draft starts as exactly what the server has saved. New cards arrive with the pathway pre-ticks
// already in selected_tests (contract 0.5), so there is no client-side seeding. Every field is carried,
// including urgency_note, because a save replaces the whole input.
export function initialDraft(view: CardView): SpecialistInput {
  const s = view.specialist
  return {
    selected_tests: [...(s.selected_tests ?? [])],
    selected_options: [...(s.selected_options ?? [])],
    interim_plan_text: s.interim_plan_text ?? '',
    chosen_fit: s.chosen_fit ?? null,
    urgency_confirmed: s.urgency_confirmed ?? null,
    urgency_note: s.urgency_note ?? '',
  }
}

export function useDraft(
  view: CardView,
  onSaved: (v: CardView) => void,
  onLocked: () => void,
) {
  const caseId = view.card.case_id
  const [draft, setDraft] = useState<SpecialistInput>(() => initialDraft(view))
  const [save, setSave] = useState<SaveState>({ kind: 'idle' })

  const latest = useRef(draft)
  const dirty = useRef(false)
  const inflight = useRef(false)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const cb = useRef({ onSaved, onLocked })
  cb.current = { onSaved, onLocked }

  const flush = useCallback(async (): Promise<void> => {
    clearTimeout(timer.current)
    if (!dirty.current || inflight.current) return
    dirty.current = false
    inflight.current = true
    setSave({ kind: 'saving' })
    let failed = false
    try {
      const v = await api.saveInput(caseId, latest.current)
      cb.current.onSaved(v)
      setSave(dirty.current ? { kind: 'pending' } : { kind: 'saved', at: new Date() })
    } catch (e) {
      failed = true
      const status = e instanceof ApiError ? e.status : null
      // keep the change so Retry (or the next edit) re-sends it - except when the card is locked,
      // where re-sending can never succeed
      dirty.current = status !== 409
      const message =
        status === 409 ? 'This card was already sent and is locked. Your last change was not saved.'
        : status === 422 ? `Not saved: ${(e as ApiError).message}`
        : status === 403 ? 'Not saved: only the owner can change this card.'
        : 'Not saved: could not reach the server.'
      setSave({ kind: 'error', status, message })
      if (status === 409) cb.current.onLocked()
    } finally {
      inflight.current = false
      // edits made while this save was in flight go out next
      if (!failed && dirty.current) timer.current = setTimeout(() => void flush(), SAVE_DEBOUNCE_MS)
    }
  }, [caseId])

  const update = useCallback((patch: Partial<SpecialistInput>) => {
    const next = { ...latest.current, ...patch }
    latest.current = next
    dirty.current = true
    setDraft(next)
    setSave({ kind: 'pending' })
    clearTimeout(timer.current)
    timer.current = setTimeout(() => void flush(), SAVE_DEBOUNCE_MS)
  }, [flush])

  // leaving the card: send what's pending; closing the tab with unsaved work: ask first
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (dirty.current || inflight.current) e.preventDefault()
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload)
      void flush()
    }
  }, [flush])

  // the server changed the input itself (e.g. the owner accepted a suggestion): take its copy.
  // Callers flush() first so no local edit is lost.
  const replace = useCallback((input: SpecialistInput) => {
    clearTimeout(timer.current)
    const next = initialDraft({ ...view, specialist: input })
    latest.current = next
    dirty.current = false
    setDraft(next)
    setSave({ kind: 'saved', at: new Date() })
  }, [view])

  return { draft, update, save, retry: flush, flush, replace }
}
