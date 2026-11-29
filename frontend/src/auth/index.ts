// Sign-in lives behind this module only. The rest of the app calls getToken().
// Dev mode: pick a user, send `Authorization: Bearer dev:<user id>`.
// Real sign-in (hosted OIDC) later replaces this file and nothing else.

export interface DevUser {
  id: string
  name: string
}

// ids from config/users.yaml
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

const KEY = 'lantern.devUser'
let current: string | null = null

try {
  current = localStorage.getItem(KEY)
} catch {
  current = null
}

export function getDevUser(): string | null {
  return current
}

export function setDevUser(id: string | null): void {
  current = id
  try {
    if (id) localStorage.setItem(KEY, id)
    else localStorage.removeItem(KEY)
  } catch {
    // storage blocked: keep the in-memory choice for this tab
  }
}

export function getToken(): string | null {
  return current ? `dev:${current}` : null
}
