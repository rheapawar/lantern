// Session shape, context and hooks (no components, so fast refresh keeps working).
import { createContext, useContext, useEffect, useState } from 'react'
import { UNAUTHORIZED_EVENT, type AuthMode } from './core'

export interface Session {
  mode: AuthMode
  ready: boolean          // the sign-in provider has finished loading
  signedIn: boolean
  identity: string | null // changes whenever the signed-in person changes (refetch /me on change)
  expired: boolean        // the API said 401: ask to sign in again
  signIn: () => void
  signOut: () => void
  // dev mode only
  devUserId: string | null
  pickDevUser: (id: string | null) => void
  // oidc mode only: what's missing from .env.local, if anything
  configError: string | null
}

export const SessionContext = createContext<Session | null>(null)

export function useAuth(): Session {
  const s = useContext(SessionContext)
  if (!s) throw new Error('useAuth outside <AuthProvider>')
  return s
}

export function useExpired(identity: string | null): [boolean, (v: boolean) => void] {
  const [expired, setExpired] = useState(false)
  useEffect(() => {
    const on = () => setExpired(true)
    window.addEventListener(UNAUTHORIZED_EVENT, on)
    return () => window.removeEventListener(UNAUTHORIZED_EVENT, on)
  }, [])
  // a new identity starts fresh
  useEffect(() => setExpired(false), [identity])
  return [expired, setExpired]
}

