import { Link, useRouteError } from 'react-router-dom'
import { authEnabled, login } from '../auth/auth'
import { ApiError } from '../data/http/client'
import { Button, buttonClass } from '@martia_es/react'

/** The service refused the credentials (expired, revoked, or none): offer to sign in again instead of a dead end. */
const isAuthFailure = (e: unknown) => e instanceof ApiError && e.status === 401

export default function RouteError() {
  const e = useRouteError()
  const auth = isAuthFailure(e)
  return (
    <div className="page" style={{ padding: 56 }}>
      <div className="card martia-card martia-card--flush"><div className="empty martia-empty">
        {auth && (
          <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ opacity: 0.55 }}>
            <circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" />
          </svg>
        )}
        <h3>{auth ? 'Oops, your session expired' : 'Something went wrong.'}</h3>
        {auth && <p className="muted" style={{ maxWidth: 420 }}>For your security you were signed out. Sign in again to pick up where you left off.</p>}
        <p className="muted" style={auth ? { fontSize: 12 } : undefined}>{e instanceof Error ? e.message : 'Unknown error.'}</p>
        {auth && !authEnabled() && (
          <p className="muted" style={{ maxWidth: 520 }}>The service asks for sign-in, but this app is running without it. Start it with <span className="mono">VITE_AUTH=oidc</span> (for example <span className="mono">make dev</span>), or run the service without authentication.</p>
        )}
        <div className="row wrap" style={{ gap: 8, justifyContent: 'center' }}>
          {auth && authEnabled()
            ? <Button  onClick={() => login()}>Sign in again</Button>
            : <Link className={buttonClass({ variant: 'primary' })} to="/catalog">Back to the catalog</Link>}
        </div>
      </div></div>
    </div>
  )
}
