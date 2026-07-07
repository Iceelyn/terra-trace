import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { ChainTimeline } from '../components/ChainTimeline';
import { api, isOffline } from '../lib/api';
import { useDataVersion, useOutbox, useSession } from '../lib/hooks';
import { STATUS_LABEL, type LotDetail, type VerifyReport } from '../lib/types';

export function LotDetailPage() {
  const { id } = useParams<{ id: string }>();
  const [detail, setDetail] = useState<LotDetail | null>(null);
  const [verification, setVerification] = useState<VerifyReport | null>(null);
  const [verifyOffline, setVerifyOffline] = useState(false);
  const [certUrl, setCertUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const dataVersion = useDataVersion();
  const session = useSession();
  const { items } = useOutbox();

  const pendingForLot = items.filter(
    (i) => i.status === 'pending' && (i.envelope.payload.lot.id === id || i.lotDisplay === detail?.lot.code),
  );

  useEffect(() => {
    if (!id) return;
    api<LotDetail>(`/api/lots/${id}`, { cacheKey: `lot.${id}` })
      .then(setDetail)
      .catch(() => setError('This lot has not been viewed online yet, so there is no offline copy.'));
    api<VerifyReport>(`/api/lots/${id}/verify`)
      .then((r) => {
        setVerification(r);
        setVerifyOffline(false);
      })
      .catch(() => setVerifyOffline(true));
  }, [id, dataVersion]);

  async function makeCertificate() {
    const res = await api<{ token: string; url: string }>(`/api/lots/${id}/certificate`, { method: 'POST' });
    setCertUrl(`${window.location.origin}/c/${res.token}`);
  }

  if (error) return <div className="banner info">{error}</div>;
  if (!detail) return <p className="hint">Loading…</p>;
  const { lot, events, flags } = detail;
  const canShare = session && ['producer', 'verifier', 'admin'].includes(session.user.role);

  return (
    <>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'start', flexWrap: 'wrap', gap: 10 }}>
        <div>
          <h1>{lot.code}</h1>
          <p className="sub">
            {lot.mineral.replace('_', ' ')} · {lot.mineSite.name}, {lot.mineSite.country} ·{' '}
            <span className="chip">{STATUS_LABEL[lot.status] ?? lot.status}</span>
          </p>
        </div>
        {canShare && (
          <div style={{ textAlign: 'right' }}>
            <button className="primary" onClick={() => void makeCertificate()} disabled={isOffline()}>
              Share certificate
            </button>
            {certUrl && (
              <div className="card" style={{ marginTop: 8 }}>
                <a href={certUrl} target="_blank" rel="noreferrer">
                  {certUrl}
                </a>
              </div>
            )}
          </div>
        )}
      </div>

      {verification ? (
        verification.ok ? (
          <div className="banner ok">
            ✔ Chain integrity verified — {verification.checkedEvents} events, every hash, signature and photo recomputed
            <div className="detail" style={{ fontFamily: 'var(--mono)' }}>
              head {verification.headHash}
            </div>
          </div>
        ) : (
          <div className="banner bad">
            ✘ INTEGRITY BROKEN — {verification.breaks.length} problem{verification.breaks.length > 1 ? 's' : ''} found
            {verification.breaks.map((b, i) => (
              <div key={i} className="detail">
                {b.seq !== null ? `event #${b.seq}: ` : ''}
                {b.check} — {b.detail}
              </div>
            ))}
          </div>
        )
      ) : verifyOffline ? (
        <div className="banner info">Integrity verification needs a connection — showing last known data.</div>
      ) : null}

      {flags.length > 0 && (
        <div className="card">
          <h3>Flags</h3>
          {flags.map((f) => (
            <div key={f.id} style={{ marginBottom: 6 }}>
              <span className={`chip ${f.severity === 'critical' ? 'bad' : 'warn'}`}>
                {f.type.replaceAll('_', ' ')}
              </span>{' '}
              <span className="hint">
                {f.type === 'MASS_VARIANCE' && typeof f.detail.deltaPct === 'number'
                  ? `${f.detail.deltaPct > 0 ? '+' : ''}${String(f.detail.deltaPct)}% vs previous measurement (tolerance ±${String(f.detail.tolerancePct)}%) at event #${f.eventSeq}`
                  : `at event #${f.eventSeq ?? '—'}`}
              </span>
            </div>
          ))}
        </div>
      )}

      <div className="card">
        <h3>Custody chain</h3>
        <ChainTimeline
          events={events}
          verification={verification}
          photoUrl={(sha) => `/api/photos/${sha}?access_token=${encodeURIComponent(session?.token ?? '')}`}
          pendingItems={pendingForLot}
        />
      </div>
    </>
  );
}
