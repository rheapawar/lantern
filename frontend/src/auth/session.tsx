// Session providers: dev (user picker) or oidc (Auth0, loaded lazily).
import { lazy, Suspense, useMemo, useState, type ReactNode } from 'react'
import { AUTH_MODE, getDevUser, setDevUser } from './core'
import { SessionContext, useExpired, type Session } from './context'

function DevProvider({ children }: { children: ReactNode }) {
  const [devUserId, setId] = useState<string | null>(getDevUser())
  const [expired] = useExpired(devUserId)
  const session = useMemo<Session>(() => {
    const pickDevUser = (id: string | null) => {
      setDevUser(id)
      setId(id)
    }
    return {
      mode: 'dev',
      ready: true,
      signedIn: devUserId !== null,
      identity: devUserId,
      expired,
      signIn: () => {},
      signOut: () => pickDevUser(null),
      devUserId,
      pickDevUser,
      configError: null,
    }
  }, [devUserId, expired])
  return <SessionContext.Provider value={session}>{children}</SessionContext.Provider>
}

// The Auth0 SDK is only downloaded in oidc mode.
const OidcProvider = lazy(() => import('./oidc'))

export function AuthProvider({ children }: { children: ReactNode }) {
  if (AUTH_MODE === 'dev') return <DevProvider>{children}</DevProvider>
  return (
    <Suspense fallback={<p className="shell-main muted">Loading sign-in…</p>}>
      <OidcProvider>{children}</OidcProvider>
    </Suspense>
  )
}

