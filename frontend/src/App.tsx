import { lazy, Suspense, useEffect, useState } from 'react'
import { api, ApiError } from './api/client'
import type { User } from './api/schema'
import { AccountControl, SignInScreen, useAuth } from './auth'
import { API_MODE } from './config'
import { CardScreen } from './card/CardScreen'
import { FIRST_STEP, isStep, type StepId } from './card/steps'
import { PcpHome } from './pcp/PcpHome'
import { QueueScreen } from './queue/QueueScreen'

// Tiny hash router: #/ (queue) and #/cards/:id. Hash keeps it working on any static host.
type Route = { name: 'queue' } | { name: 'card'; id: string; step: StepId } | { name: 'internal' }

function parse(hash: string): Route {
  if (hash === '#/internal') return { name: 'internal' }
  // #/cards/<id> or #/cards/<id>/<step>; the id is percent-encoded, so it never contains a '/'
  const m = /^#\/cards\/([^/]+)(?:\/([a-z]+))?$/.exec(hash)
  if (!m) return { name: 'queue' }
  return { name: 'card', id: decodeURIComponent(m[1]), step: isStep(m[2]) ? m[2] : FIRST_STEP }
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

// the scorecards are big; only load them when someone opens the page
const InternalPage = lazy(() => import('./internal/InternalPage').then((m) => ({ default: m.InternalPage })))

type Me =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'ok'; user: User }
  | { kind: 'error'; status: number | null; message: string }

export default function App() {
  const route = useRoute()
  const auth = useAuth()
  const [me, setMe] = useState<Me>({ kind: 'idle' })

  // who am I, whenever the signed-in person changes. Roles come from here, never from the token.
  useEffect(() => {
    if (!auth.ready || !auth.signedIn) {
      setMe({ kind: 'idle' })
      return
    }
    let live = true
    setMe({ kind: 'loading' })
    api.me().then(
      (user) => { if (live) setMe({ kind: 'ok', user }) },
      (e: unknown) => {
        if (!live) return
        setMe(e instanceof ApiError
          ? { kind: 'error', status: e.status, message: e.message }
          : { kind: 'error', status: null, message: 'Could not reach the server.' })
      },
    )
    return () => { live = false }
  }, [auth.ready, auth.signedIn, auth.identity])

  const user = me.kind === 'ok' ? me.user : null
  const needSignIn = auth.ready && (!auth.signedIn || auth.expired || (me.kind === 'error' && me.status === 401))

  return (
    <>
      <header className="shell-header">
        <a className="wordmark" href="#/">Lantern<span className="wordmark-dot" aria-hidden="true" /></a>
        {user && user.role !== 'pcp' && (
          <nav className="shell-nav" aria-label="Main">
            <a href="#/" aria-current={route.name !== 'internal' ? 'page' : undefined}>Queue</a>
            <a href="#/internal" aria-current={route.name === 'internal' ? 'page' : undefined}>Evaluation</a>
          </nav>
        )}
        <span className="shell-spacer" />
        {API_MODE === 'mock' && <span className="mode-pill">Mock data</span>}
        <AccountControl name={user?.name ?? null} />
      </header>

      <main className="shell-main">
        {!auth.ready && <p className="muted" aria-live="polite">Loading…</p>}
        {needSignIn && <SignInScreen />}
        {!needSignIn && me.kind === 'loading' && <p className="muted" aria-live="polite">Loading…</p>}
        {!needSignIn && me.kind === 'error' && (
          <div className="empty-state">
            <h2>{me.status === 403 ? 'You’re signed in, but not on Lantern’s user list' : 'Couldn’t load your account'}</h2>
            <p className="error-box" role="alert">{me.message}{me.status ? ` (${me.status})` : ''}</p>
            {auth.mode === 'oidc' && <p><button type="button" className="btn" onClick={auth.signOut}>Sign out</button></p>}
          </div>
        )}
        {!needSignIn && user && user.role === 'pcp' && <PcpHome me={user} />}
        {!needSignIn && user && user.role !== 'pcp' && route.name === 'queue' && <QueueScreen key={user.id} me={user} />}
        {!needSignIn && user && user.role !== 'pcp' && route.name === 'card' && (
          // the key leaves out the step: changing step must not reload the card
          <CardScreen key={`${user.id}|${route.id}`} id={route.id} meId={user.id} step={route.step} />
        )}
        {!needSignIn && user && user.role !== 'pcp' && route.name === 'internal' && (
          <Suspense fallback={<p className="muted">Loading…</p>}><InternalPage /></Suspense>
        )}
      </main>
    </>
  )
}
