// Sign-in UI. Shows only the signed-in person's own name (from GET /me), never tokens or emails.
import { DEV_USERS } from './core'
import { useAuth } from './context'

function DevPicker({ id }: { id: string }) {
  const auth = useAuth()
  return (
    <select
      id={id}
      value={auth.devUserId ?? ''}
      onChange={(e) => auth.pickDevUser(e.target.value || null)}
    >
      <option value="">— pick a user —</option>
      {DEV_USERS.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
    </select>
  )
}

// header, top right
export function AccountControl({ name }: { name: string | null }) {
  const auth = useAuth()
  if (auth.mode === 'dev') {
    return (
      <label className="user-picker">
        Signed in as (dev)
        <DevPicker id="dev-user-header" />
      </label>
    )
  }
  if (!auth.signedIn) return null
  return (
    <div className="user-picker">
      {name && <span>{name}</span>}
      <button type="button" className="btn" onClick={auth.signOut}>Sign out</button>
    </div>
  )
}

// main area, when nobody is signed in (or the session ended)
export function SignInScreen() {
  const auth = useAuth()
  if (auth.configError) {
    return (
      <div className="empty-state">
        <h2>Sign-in isn’t set up</h2>
        <p className="error-box" role="alert">{auth.configError}</p>
      </div>
    )
  }
  if (auth.mode === 'dev') {
    return (
      <div className="empty-state">
        <h2>Welcome to Lantern</h2>
        <p>Development sign-in: pick who you are.</p>
        <p><label htmlFor="dev-user-main" className="sr-only">User</label><DevPicker id="dev-user-main" /></p>
      </div>
    )
  }
  return (
    <div className="empty-state">
      <h2>{auth.expired ? 'Your session ended' : 'Welcome to Lantern'}</h2>
      <p>{auth.expired ? 'Sign in again to carry on.' : 'Sign in with your work account.'}</p>
      <p><button type="button" className="btn btn-primary" onClick={auth.signIn}>Sign in</button></p>
    </div>
  )
}
