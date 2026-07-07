import { useEffect, useState } from 'react';
import { api } from '../lib/api';

interface AdminUser {
  id: string;
  email: string;
  name: string;
  role: string;
  activeKeys: number;
}

interface ApiKey {
  id: string;
  name: string;
  createdAt: string;
  lastUsedAt: string | null;
}

export function Admin() {
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [keys, setKeys] = useState<ApiKey[]>([]);
  const [newKeyName, setNewKeyName] = useState('');
  const [createdKey, setCreatedKey] = useState<{ name: string; key: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = () => {
    api<AdminUser[]>('/api/admin/users').then(setUsers).catch((e) => setError(String(e)));
    api<ApiKey[]>('/api/admin/api-keys').then(setKeys).catch(() => {});
  };
  useEffect(refresh, []);

  async function createKey() {
    const res = await api<{ name: string; key: string }>('/api/admin/api-keys', {
      method: 'POST',
      body: { name: newKeyName },
    });
    setCreatedKey(res);
    setNewKeyName('');
    refresh();
  }

  return (
    <>
      <h1>Administration</h1>
      <p className="sub">Users, device keys, and downstream consumer API keys.</p>
      {error && <div className="banner bad">{error}</div>}

      <div className="card">
        <h3>Users</h3>
        <table className="plain">
          <thead>
            <tr>
              <th>Name</th>
              <th>Email</th>
              <th>Role</th>
              <th>Active device keys</th>
            </tr>
          </thead>
          <tbody>
            {users.map((u) => (
              <tr key={u.id}>
                <td>{u.name}</td>
                <td>{u.email}</td>
                <td>
                  <span className="chip">{u.role}</span>
                </td>
                <td>{u.activeKeys}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="card">
        <h3>Downstream API keys</h3>
        <p className="hint">
          Read-only access to <code className="k">/api/export/v1/…</code> — the standardized provenance records
          consumed by battery-passport platforms. Keys are stored hashed; the plaintext appears once.
        </p>
        <table className="plain">
          <thead>
            <tr>
              <th>Name</th>
              <th>Created</th>
              <th>Last used</th>
            </tr>
          </thead>
          <tbody>
            {keys.map((k) => (
              <tr key={k.id}>
                <td>{k.name}</td>
                <td>{new Date(k.createdAt).toLocaleDateString()}</td>
                <td>{k.lastUsedAt ? new Date(k.lastUsedAt).toLocaleString() : 'never'}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div style={{ display: 'flex', gap: 10, marginTop: 14 }}>
          <input
            placeholder="key name, e.g. circulor-pilot"
            value={newKeyName}
            onChange={(e) => setNewKeyName(e.target.value)}
            style={{ maxWidth: 320 }}
          />
          <button className="primary" disabled={!newKeyName} onClick={() => void createKey()}>
            Create key
          </button>
        </div>
        {createdKey && (
          <div className="banner ok" style={{ marginTop: 12 }}>
            Key “{createdKey.name}” created — copy it now, it will not be shown again:
            <div className="detail">
              <code className="k">{createdKey.key}</code>
            </div>
          </div>
        )}
      </div>
    </>
  );
}
