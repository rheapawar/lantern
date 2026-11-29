import { API_BASE_URL } from '../config'
import { getToken, reportUnauthorized } from '../auth/core'
import type {
  CardView, CommentIn, DemoPatient, EventIn, Job, PcpReferral, QueueRow, QueueState, QueueView, ReasonOption,
  ReferralIn, SendIn, SpecialistInput, SuggestionIn, TagIn, User,
} from './schema'

export class ApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

// FastAPI errors: {detail: "text"} or, for validation, {detail: [{loc, msg, type}]}
function errorText(body: unknown, status: number): string {
  const detail = (body as { detail?: unknown } | null)?.detail
  if (typeof detail === 'string') return detail
  if (Array.isArray(detail)) {
    return detail
      .map((d: { loc?: unknown[]; msg?: string }) =>
        d.loc ? `${d.loc.filter((p) => p !== 'body').join('.')}: ${d.msg}` : String(d.msg))
      .join('; ')
  }
  return `Request failed (${status})`
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = {}
  const token = await getToken()
  if (token) headers.Authorization = `Bearer ${token}`
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  const res = await fetch(API_BASE_URL + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (res.status === 204) return undefined as T
  const data = await res.json().catch(() => null)
  if (res.status === 401) reportUnauthorized()
  if (!res.ok) throw new ApiError(res.status, errorText(data, res.status))
  return data as T
}

const c = (id: string) => `/cards/${encodeURIComponent(id)}`

export const api = {
  me: () => request<User>('GET', '/me'),
  specialists: () => request<User[]>('GET', '/specialists'),
  queue: (view: QueueView = 'mine', state: QueueState = 'open') =>
    request<QueueRow[]>('GET', `/queue?view=${view}&state=${state}`),
  card: (id: string) => request<CardView>('GET', c(id)),
  assign: (id: string, user_id: string) => request<CardView>('POST', `${c(id)}/assign`, { user_id }),
  comment: (id: string, body: CommentIn) => request<CardView>('POST', `${c(id)}/comments`, body),
  tag: (id: string, body: TagIn) => request<CardView>('POST', `${c(id)}/tags`, body),
  untag: (id: string, userId: string) =>
    request<CardView>('DELETE', `${c(id)}/tags/${encodeURIComponent(userId)}`),
  saveInput: (id: string, input: SpecialistInput) => request<CardView>('PUT', `${c(id)}/specialist`, input),
  suggest: (id: string, body: SuggestionIn) => request<CardView>('POST', `${c(id)}/suggestions`, body),
  decide: (id: string, sid: string, decision: 'accept' | 'reject') =>
    request<CardView>('POST', `${c(id)}/suggestions/${encodeURIComponent(sid)}/${decision}`),
  send: (id: string, body: SendIn) => request<CardView>('POST', `${c(id)}/send`, body),
  event: (body: EventIn) => request<void>('POST', '/events', body),
  // PCP side
  patients: () => request<DemoPatient[]>('GET', '/referrals/patients'),
  reasons: () => request<ReasonOption[]>('GET', '/referrals/reasons'),
  refer: (body: ReferralIn) => request<Job>('POST', '/referrals', body),
  job: (jobId: string) => request<Job>('GET', `/referrals/${encodeURIComponent(jobId)}`),
  myReferrals: () => request<PcpReferral[]>('GET', '/referrals/mine'),
}
