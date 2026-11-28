import { useEffect, useState } from 'react'
import { api, ApiError } from './api/client'
import type { User } from './api/schema'
import { DEV_USERS, getDevUser, setDevUser } from './auth'
import { API_MODE } from './config'
import { QueueScreen } from './queue/QueueScreen'

// Tiny hash router: #/ (queue) and #/cards/:id. Hash keeps it working on any static host.
type Route = { name: 'queue' } | { name: 'card'; id: string }

function parse(hash: string): Route {
  const m = /^#\/cards\/(.+)$/.exec(hash)
  return m ? { name: 'card', id: decodeURIComponent(m[1]) } : { name: 'queue' }
}

function useRoute(): Route {
  const [route, setRoute] = useState(() => parse(window.location.hash))
  useEffect(() => {
    const on = () => setRoute(parse(window.location.hash))
    window.addEventListener('hashchange', on)
    return () => window.removeEventListener('hashchange', on)
  }, [])
  return route
}

export default function App() {
  const route = useRoute()
  const [userId, setUserId] = useState<string | null>(getDevUser())
  const [me, setMe] = useState<User | null>(null)
  const [meError, setMeError] = useState<string | null>(null)

  useEffect(() => {
    setMe(null)
    setMeError(null)
    if (!userId) return
    let live = true
    api.me().then(
      (u) => { if (live) setMe(u) },
      (e: unknown) => {
        if (live) setMeError(e instanceof ApiError ? `${e.message} (${e.status})` : 'Could not reach the server.')
      },
    )
    return () => { live = false }
  }, [userId])

  return (
    <>
      <header className="shell-header">
        <a className="wordmark" href="#/">Lantern<span className="wordmark-dot" aria-hidden="true" /></a>
        <span className="shell-spacer" />
        {API_MODE === 'mock' && <span className="mode-pill">Mock data</span>}
        <label className="user-picker">
          Signed in as (dev)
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
      </header>

      <main className="shell-main">
        {!userId && (
          <div className="empty-state">
            <h2>Welcome to Lantern</h2>
            <p>Pick a user in the top right to see their queue.</p>
          </div>
        )}
        {meError && <p className="error-box" role="alert">{meError}</p>}
        {me && route.name === 'queue' && <QueueScreen key={me.id} me={me} />}
        {me && route.name === 'card' && (
          <div className="empty-state">
            <h2>{route.id}</h2>
            <p>The card view comes in step 3.</p>
            <p><a href="#/">← Back to queue</a></p>
          </div>
        )}
      </main>
    </>
  )
}
