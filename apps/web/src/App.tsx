import type { ReactNode } from 'react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import { setForcedOffline, isForcedOffline } from './lib/api';
import { useOnline, useOutbox, useSession } from './lib/hooks';
import { setSession } from './lib/session';

export function RequireAuth({ children }: { children: ReactNode }) {
  const session = useSession();
  if (!session) {
    // Full reload keeps this simple; login is always an online operation.
    window.location.href = '/login';
    return null;
  }
  return <>{children}</>;
}

export function SyncPill() {
  const online = useOnline();
  const { items, syncing } = useOutbox();
  const pending = items.filter((i) => i.status === 'pending').length;
  const errors = items.filter((i) => i.status === 'error').length;

  let dot = 'green';
  let label = 'Synced';
  if (!online) {
    dot = 'red';
    label = pending > 0 ? `Offline — ${pending} queued` : 'Offline';
  } else if (syncing) {
    dot = 'purple';
    label = 'Syncing…';
  } else if (pending > 0) {
    dot = 'purple';
    label = `${pending} pending`;
  } else if (errors > 0) {
    dot = 'red';
    label = `${errors} failed`;
  }
  return (
    <Link to="/sync" style={{ textDecoration: 'none' }}>
      <span className="sync-pill" title="Sync status — click for details">
        <span className={`dot ${dot}`} />
        {label}
      </span>
    </Link>
  );
}

export function App() {
  const session = useSession();
  const navigate = useNavigate();
  if (!session) return null;
  const { role } = session.user;
  const canCapture = role === 'producer' || role === 'transporter' || role === 'verifier';

  return (
    <>
      <header className="app-header">
        <Link to="/" className="logo">
          Terra<span>Trace</span>
        </Link>
        <nav>
          <NavLink to="/" end>
            Lots
          </NavLink>
          {canCapture && <NavLink to="/capture">Capture</NavLink>}
          <NavLink to="/sync">Sync</NavLink>
          {role === 'admin' && <NavLink to="/admin">Admin</NavLink>}
          <a href="/docs" target="_blank" rel="noreferrer">
            API
          </a>
        </nav>
        <SyncPill />
        <div className="who">
          <b>{session.user.name}</b>
          {role}
        </div>
        <button
          className="ghost"
          style={{ color: '#c8ccd4' }}
          onClick={() => {
            setSession(null);
            setForcedOffline(false);
            navigate('/login');
          }}
        >
          Log out
        </button>
      </header>
      <main className="page">
        <Outlet />
      </main>
      {isForcedOffline() && (
        <div
          style={{
            position: 'fixed',
            bottom: 16,
            left: '50%',
            transform: 'translateX(-50%)',
            background: '#7c2d12',
            color: '#fff',
            padding: '8px 18px',
            borderRadius: 999,
            fontWeight: 600,
            fontSize: 13,
          }}
        >
          Simulated offline mode —{' '}
          <button className="ghost" style={{ color: '#fdba74', padding: 0 }} onClick={() => setForcedOffline(false)}>
            go back online
          </button>
        </div>
      )}
    </>
  );
}
