import QRCode from 'qrcode';
import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { ChainTimeline } from '../components/ChainTimeline';
import { api } from '../lib/api';
import { STATUS_LABEL, type CertificateData } from '../lib/types';

/** Public, unauthenticated provenance certificate — the QR / short-link target. */
export function Certificate() {
  const { token } = useParams<{ token: string }>();
  const [data, setData] = useState<CertificateData | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!token) return;
    api<CertificateData>(`/api/public/certificates/${token}`, { auth: false })
      .then(setData)
      .catch(() => setError('Certificate not found or connection unavailable.'));
    QRCode.toDataURL(window.location.href, { width: 168, margin: 1 })
      .then(setQr)
      .catch(() => {});
  }, [token]);

  if (error) return <div className="page"><div className="banner bad">{error}</div></div>;
  if (!data) return <div className="page"><p className="hint">Loading…</p></div>;
  const { lot, events, flags, verification } = data;
  const origin = events.find((e) => e.type === 'ORIGIN');
  const originData = (origin?.data ?? {}) as { massKg?: number; assay?: { cuPct?: number; moisturePct?: number } };

  return (
    <div className="page">
      <div className="cert-hero">
        <div style={{ fontWeight: 800, fontSize: 15, letterSpacing: 1, color: 'var(--copper)' }}>
          TERRATRACE PROVENANCE CERTIFICATE
        </div>
        <div className="code">{lot.code}</div>
        <p className="sub" style={{ marginTop: 4 }}>
          {lot.mineral.replace('_', ' ')} · {lot.mineSite.name}, {lot.mineSite.country} ·{' '}
          {STATUS_LABEL[lot.status] ?? lot.status}
        </p>
      </div>

      <div className="cert-qr">
        {qr && <img src={qr} alt="QR link to this certificate" />}
        <div className="kv" style={{ maxWidth: 380 }}>
          <dt>Origin mass</dt>
          <dd>{originData.massKg?.toLocaleString()} kg</dd>
          <dt>Assay</dt>
          <dd>
            Cu {originData.assay?.cuPct}% · moisture {originData.assay?.moisturePct}%
          </dd>
          <dt>Custody events</dt>
          <dd>{events.length}</dd>
          <dt>Chain head</dt>
          <dd>
            <code className="k">{lot.headHash?.slice(0, 20)}…</code>
          </dd>
        </div>
      </div>

      {verification.ok ? (
        <div className="banner ok">
          ✔ Integrity verified at {new Date(verification.verifiedAt).toLocaleString()} — every event hash, custodian
          signature and photo digest recomputed from stored data ({verification.algorithm}).
        </div>
      ) : (
        <div className="banner bad">
          ✘ INTEGRITY BROKEN — this record does not verify.
          {verification.breaks.map((b, i) => (
            <div key={i} className="detail">
              {b.seq !== null ? `event #${b.seq}: ` : ''}
              {b.check} — {b.detail}
            </div>
          ))}
        </div>
      )}

      {flags.length > 0 && (
        <div className="banner bad" style={{ background: 'var(--warn-bg)', color: 'var(--warn)', borderColor: '#ecd9a8' }}>
          ⚑ {flags.length} discrepancy flag{flags.length > 1 ? 's' : ''} on record
          {flags.map((f) => (
            <div key={f.id} className="detail">
              {f.type.replaceAll('_', ' ')}
              {f.type === 'MASS_VARIANCE' && typeof f.detail.deltaPct === 'number'
                ? ` — ${String(f.detail.deltaPct)}% vs previous measurement at event #${f.eventSeq}`
                : ''}
            </div>
          ))}
        </div>
      )}

      <div className="card">
        <h3>Chain of custody</h3>
        <ChainTimeline
          events={events}
          verification={verification}
          photoUrl={(sha) => `/api/public/certificates/${token}/photos/${sha}`}
        />
      </div>

      <p className="hint" style={{ textAlign: 'center' }}>
        Issued by TerraTrace · verify independently via the export API (OECD / EU 2023/1542 / ISO 22095 aligned record)
      </p>
    </div>
  );
}
