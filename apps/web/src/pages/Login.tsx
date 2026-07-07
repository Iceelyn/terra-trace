import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, ApiError } from '../lib/api';
import { ensureDeviceKey } from '../lib/keys';
import { setSession, type Session } from '../lib/session';

const DEMO_USERS = [
  { role: 'Producer', name: 'Bataa Erdene', desc: 'Kharmagtai South Mine', email: 'bataa@kharmagtai-mining.mn' },
  { role: 'Transporter', name: 'Saruul Gantulga', desc: 'Gobi Trans LLC', email: 'saruul@gobitrans.mn' },
  { role: 'Verifier', name: 'Oyunaa Tsend', desc: 'Border officer, Gashuunsukhait', email: 'oyunaa@customs.gov.mn' },
  { role: 'Admin', name: 'TerraTrace Admin', desc: 'Platform administration', email: 'admin@terratrace.example' },
];
const DEMO_PASSWORD = 'TerraDemo!2026';

export function Login() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();

  async function doLogin(em: string, pw: string) {
    setBusy(true);
    setError(null);
    try {
      const session = await api<Session>('/api/auth/login', {
        method: 'POST',
        body: { email: em, password: pw },
        auth: false,
      });
      setSession(session);
      // Field roles sign captures with a per-device key; make sure one exists
      // and is registered while we are online.
      if (session.user.role !== 'admin') {
        await ensureDeviceKey(session.user.id);
      }
      navigate('/');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Login needs a network connection.');
      setSession(null);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login-wrap">
      <div className="login-logo">
        Terra<span>Trace</span>
      </div>
      <p className="login-sub">Upstream mineral provenance — mine to border, tamper-evident.</p>

      <div className="role-cards">
        {DEMO_USERS.map((u) => (
          <button key={u.email} className="role-card" disabled={busy} onClick={() => void doLogin(u.email, DEMO_PASSWORD)}>
            <span>
              <span className="r-name">{u.name}</span>
              <br />
              <span className="r-desc">{u.desc}</span>
            </span>
            <span className="chip">{u.role}</span>
          </button>
        ))}
      </div>

      <div className="card">
        <h3>Or sign in manually</h3>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void doLogin(email, password);
          }}
        >
          <label>Email</label>
          <input value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" />
          <label>Password</label>
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
          <div style={{ marginTop: 14 }}>
            <button className="primary" disabled={busy || !email || !password}>
              Sign in
            </button>
          </div>
        </form>
        {error && <p className="err">{error}</p>}
        <p className="hint" style={{ marginTop: 10 }}>
          Demo password for all users: <code className="k">{DEMO_PASSWORD}</code>
        </p>
      </div>
    </div>
  );
}
