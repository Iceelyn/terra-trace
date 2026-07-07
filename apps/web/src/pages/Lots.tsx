import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api';
import { useDataVersion, useOutbox } from '../lib/hooks';
import { STATUS_LABEL, type LotSummary } from '../lib/types';

export function Lots() {
  const [lots, setLots] = useState<LotSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const dataVersion = useDataVersion();
  const { items } = useOutbox();
  const pendingLots = items.filter((i) => i.envelope.payload.type === 'ORIGIN' && i.status === 'pending');

  useEffect(() => {
    api<LotSummary[]>('/api/lots', { cacheKey: 'lots' })
      .then(setLots)
      .catch(() => setError('No connection and no cached lot list yet. Data will appear after the first online visit.'));
  }, [dataVersion]);

  return (
    <>
      <h1>Lots</h1>
      <p className="sub">Copper concentrate — Kharmagtai → Gashuunsukhait corridor</p>
      {error && <div className="banner info">{error}</div>}
      <div className="lot-grid">
        {pendingLots.map((p) => (
          <div key={p.captureId} className="card lot-card">
            <div className="row">
              <span className="code">New lot (queued)</span>
              <span className="chip pending">pending sync</span>
            </div>
            <div className="meta">
              Origin capture, {(p.envelope.payload.data as { massKg?: number }).massKg?.toLocaleString()} kg — will
              receive its lot code when synced
            </div>
          </div>
        ))}
        {lots?.map((lot) => (
          <Link key={lot.id} to={`/lots/${lot.id}`} className="card lot-card">
            <div className="row">
              <span className="code">{lot.code}</span>
              <span className={`chip ${lot.status === 'cleared' ? 'ok' : lot.status === 'held' ? 'bad' : ''}`}>
                {STATUS_LABEL[lot.status] ?? lot.status}
              </span>
            </div>
            <div className="meta">
              {lot.mineSiteName} · {lot.eventCount} events
              {lot.lastEventAt ? ` · last ${new Date(lot.lastEventAt).toLocaleDateString()}` : ''}
            </div>
            <div className="meta" style={{ marginTop: 8 }}>
              {lot.criticalFlags > 0 ? (
                <span className="chip bad">⚑ {lot.criticalFlags} critical flag{lot.criticalFlags > 1 ? 's' : ''}</span>
              ) : lot.totalFlags > 0 ? (
                <span className="chip warn">⚑ {lot.totalFlags} flag{lot.totalFlags > 1 ? 's' : ''}</span>
              ) : (
                <span className="chip ok">No flags</span>
              )}
            </div>
          </Link>
        ))}
      </div>
      {lots?.length === 0 && pendingLots.length === 0 && <p className="hint">No lots yet.</p>}
    </>
  );
}
