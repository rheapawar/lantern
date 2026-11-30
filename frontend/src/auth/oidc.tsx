// Hosted sign-in (Auth0 single-page-app SDK). Loaded only when VITE_AUTH_MODE=oidc.
// Config comes from frontend/.env.local (gitignored, never committed):
//   VITE_OIDC_DOMAIN, VITE_OIDC_CLIENT_ID, VITE_OIDC_AUDIENCE (must equal the API's OIDC_AUDIENCE)
// Tokens stay in memory (no localStorage: the API is the record); refresh tokens keep the session alive.
import { Auth0Provider, useAuth0 } from '@auth0/auth0-react'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { setTokenSource } from './core'
import { SessionContext, useExpired, type Session } from './context'

const env = import.meta.env
// tolerate a pasted 'https://tenant.auth0.com/' - the SDK wants the bare host (a trailing '/' gives //authorize)
const DOMAIN = (env.VITE_OIDC_DOMAIN as string | undefined)?.trim().replace(/^https?:\/\//, '').replace(/\/+$/, '') || undefined
const CLIENT_ID = env.VITE_OIDC_CLIENT_ID as string | undefined
const AUDIENCE = env.VITE_OIDC_AUDIENCE as string | undefined
const RETURN_TO = window.location.origin

function missingConfig(): string | null {
  const missing = [
    !DOMAIN && 'VITE_OIDC_DOMAIN',
    !CLIENT_ID && 'VITE_OIDC_CLIENT_ID',
    !AUDIENCE && 'VITE_OIDC_AUDIENCE',
  ].filter(Boolean)
  return missing.length ? `Sign-in isn’t configured. Set ${missing.join(', ')} in frontend/.env.local.` : null
}

function Bridge({ children }: { children: ReactNode }) {
  const { isLoading, isAuthenticated, user, loginWithRedirect, logout, getAccessTokenSilently } = useAuth0()
  // `sub` only identifies the session change; it is never shown
  const identity = isAuthenticated ? (user?.sub ?? 'signed-in') : null
  const [expired] = useExpired(identity)

  // The API client reads the token through setTokenSource. React runs a child's effects before its parent's,
  // so App's GET /me could otherwise go out before this effect has run - with no token. `sourceReady` turns true
  // only after the source is set, and `ready` waits for it, so App never calls the API before a token exists.
  const [sourceReady, setSourceReady] = useState(false)
  useEffect(() => {
    setTokenSource(isAuthenticated ? () => getAccessTokenSilently() : null)
    setSourceReady(isAuthenticated)
    return () => setTokenSource(null)
  }, [isAuthenticated, getAccessTokenSilently])

  const session = useMemo<Session>(() => ({
    mode: 'oidc',
    ready: !isLoading && (!isAuthenticated || sourceReady),
    signedIn: isAuthenticated,
    identity,
    expired,
    // always show the login page (not a silent re-login with whoever signed in last), so switching between
    // the demo's accounts works
    signIn: () => void loginWithRedirect({ authorizationParams: { prompt: 'login' } }),
    signOut: () => void logout({ logoutParams: { returnTo: RETURN_TO } }),
    devUserId: null,
    pickDevUser: () => {},
    configError: null,
  }), [isLoading, isAuthenticated, sourceReady, identity, expired, loginWithRedirect, logout])

  return <SessionContext.Provider value={session}>{children}</SessionContext.Provider>
}

// shown instead of crashing when .env.local is incomplete
function Unconfigured({ message, children }: { message: string; children: ReactNode }) {
  const session: Session = {
    mode: 'oidc', ready: true, signedIn: false, identity: null, expired: false,
    signIn: () => {}, signOut: () => {}, devUserId: null, pickDevUser: () => {}, configError: message,
  }
  return <SessionContext.Provider value={session}>{children}</SessionContext.Provider>
}

export default function OidcProvider({ children }: { children: ReactNode }) {
  const problem = missingConfig()
  if (problem) return <Unconfigured message={problem}>{children}</Unconfigured>
  return (
    <Auth0Provider
      domain={DOMAIN!}
      clientId={CLIENT_ID!}
      authorizationParams={{ redirect_uri: RETURN_TO, audience: AUDIENCE }}
      cacheLocation="memory"
      useRefreshTokens
      onRedirectCallback={() => {
        // drop ?code=&state= from the address bar, land on the queue / PCP home
        window.history.replaceState({}, document.title, window.location.pathname + '#/')
      }}
    >
      <Bridge>{children}</Bridge>
    </Auth0Provider>
  )
}
