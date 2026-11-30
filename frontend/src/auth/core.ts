// Sign-in lives behind src/auth only. The rest of the app calls getToken() (the API client) and
// useAuth() / <AccountControl> / <SignInScreen> (the UI). Two modes, from VITE_AUTH_MODE:
//   dev  (default) - a user picker; sends `Authorization: Bearer dev:<user id>`
//   oidc           - hosted sign-in (Auth0); getToken() = getAccessTokenSilently()
// Roles always come from the API (GET /me), never from the token.

export type AuthMode = 'dev' | 'oidc'
export const AUTH_MODE: AuthMode = import.meta.env.VITE_AUTH_MODE === 'oidc' ? 'oidc' : 'dev'

// ---------- dev mode ----------

export interface DevUser {
  id: string
  name: string
}

// ids from config/users.yaml (never config/users.local.yaml)
export const DEV_USERS: DevUser[] = [
  { id: 'lead-rivera', name: 'Dr. Rivera (triage lead)' },
  { id: 'dr-okafor', name: 'Dr. Okafor' },
  { id: 'dr-lindqvist', name: 'Dr. Lindqvist' },
  { id: 'dr-haddad', name: 'Dr. Haddad' },
  { id: 'dr-chen', name: 'Dr. Chen' },
  { id: 'dr-moreau', name: 'Dr. Moreau' },
  { id: 'pcp-nguyen', name: 'Dr. Nguyen (PCP)' },
  { id: 'pcp-adeyemi', name: 'Dr. Adeyemi (PCP)' },
]

// Remembering the picked dev user is a UI convenience (allowed in localStorage); it is not a credential.
const KEY = 'lantern.devUser'
let devUser: string | null = null
try {
  devUser = localStorage.getItem(KEY)
} catch {
  devUser = null
}

export function getDevUser(): string | null {
  return devUser
}

export function setDevUser(id: string | null): void {
  devUser = id
  try {
    if (id) localStorage.setItem(KEY, id)
    else localStorage.removeItem(KEY)
  } catch {
    // storage blocked: keep the in-memory choice for this tab
  }
}

// ---------- oidc mode ----------

// set by the Auth0 bridge (src/auth/oidc.tsx); the session is not `ready` until it is, so no API call starts
// before there is a way to get a token
let tokenSource: (() => Promise<string | undefined>) | null = null
export function setTokenSource(fn: (() => Promise<string | undefined>) | null): void {
  tokenSource = fn
}

// ---------- the one thing the API client needs ----------

export async function getToken(): Promise<string | null> {
  if (AUTH_MODE === 'dev') return devUser ? `dev:${devUser}` : null
  if (!tokenSource) return null
  try {
    return (await tokenSource()) ?? null
  } catch (e) {
    // not signed in / session gone: the API answers 401 and the app asks to sign in again. Logged (never the
    // token) so a provider error such as "Missing Refresh Token" or "consent_required" can be seen.
    console.warn('sign-in: could not get an access token:', e instanceof Error ? e.message : e)
    return null
  }
}

// The client reports a 401 here; the session shows "sign in again". Keeps the client mode-agnostic.
export const UNAUTHORIZED_EVENT = 'lantern:unauthorized'
export function reportUnauthorized(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(UNAUTHORIZED_EVENT))
}

