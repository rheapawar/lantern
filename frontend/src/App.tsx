// Step 1 smoke screen: proves auth header, client and mock layer are wired. Replaced by the queue in step 2.
import { useEffect, useState } from 'react'
import { api, ApiError } from './api/client'
import type { QueueView, User } from './api/schema'
import { DEV_USERS, getDevUser, setDevUser } from './auth'
import { API_MODE } from './config'

const VIEWS: QueueView[] = ['mine', 'tagged', 'unassigned', 'all']

export default function App() {
  const [userId, setUserId] = useState<string | null>(getDevUser())
  const [me, setMe] = useState<User | null>(null)
  const [counts, setCounts] = useState<Record<string, string>>({})

  useEffect(() => {
    setMe(null)
    setCounts({})
    if (!userId) return
    api.me().then(setMe, () => setMe(null))
    for (const v of VIEWS) {
      api.queue(v, 'any').then(
        (rows) => setCounts((c) => ({ ...c, [v]: rows.map((r) => r.case_id).join(', ') || '(none)' })),
        (e: ApiError) => setCounts((c) => ({ ...c, [v]: `${e.status} ${e.message}` })),
      )
    }
  }, [userId])

  return (
    <main style={{ padding: 16, maxWidth: 900 }}>
      <h1>Lantern</h1>
      <p>API mode: <strong>{API_MODE}</strong></p>
      <label>
        Signed in as (dev){' '}
        <select
          value={userId ?? ''}
          onChange={(e) => {
            const id = e.target.value || null
            setDevUser(id)
            setUserId(id)
          }}
        >
          <option value="">— pick a user —</option>
          {DEV_USERS.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
        </select>
      </label>
      {me && <p>/me: {me.name} — {me.role}, {me.subspecialty}</p>}
      {userId && (
        <ul>
          {VIEWS.map((v) => <li key={v}><code>/queue?view={v}&amp;state=any</code>: {counts[v] ?? '…'}</li>)}
        </ul>
      )}
    </main>
  )
}
