import type { User, UserRef } from '../api/schema'

// mirrors config/users.yaml
export const USERS: User[] = [
  { id: 'lead-rivera', name: 'Dr. Rivera (triage lead)', email: 'triage@example.org', role: 'triage_lead', subspecialty: 'general_cardiology' },
  { id: 'dr-okafor', name: 'Dr. Okafor', email: 'okafor@example.org', role: 'specialist', subspecialty: 'general_cardiology' },
  { id: 'dr-lindqvist', name: 'Dr. Lindqvist', email: 'lindqvist@example.org', role: 'specialist', subspecialty: 'electrophysiology' },
  { id: 'dr-haddad', name: 'Dr. Haddad', email: 'haddad@example.org', role: 'specialist', subspecialty: 'heart_failure' },
  { id: 'dr-chen', name: 'Dr. Chen', email: 'chen@example.org', role: 'specialist', subspecialty: 'hypertension_preventive' },
  { id: 'dr-moreau', name: 'Dr. Moreau', email: 'moreau@example.org', role: 'specialist', subspecialty: 'interventional' },
  { id: 'pcp-nguyen', name: 'Dr. Nguyen (PCP)', email: 'nguyen@example.org', role: 'pcp', subspecialty: null },
  { id: 'pcp-adeyemi', name: 'Dr. Adeyemi (PCP)', email: 'adeyemi@example.org', role: 'pcp', subspecialty: null },
]

export function findUser(id: string | null | undefined): User | undefined {
  return USERS.find((u) => u.id === id)
}

export function ref(id: string): UserRef {
  const u = findUser(id)
  if (!u) throw new Error(`mock: unknown user ${id}`)
  return { id: u.id, name: u.name, subspecialty: u.subspecialty ?? null }
}
