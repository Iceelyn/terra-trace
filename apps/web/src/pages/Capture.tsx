import { EVENT_ROLE, type EventType } from '@terratrace/shared';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../lib/api';
import { captureEvent } from '../lib/capture';
import { useDataVersion, useOnline, useOutbox, useSession } from '../lib/hooks';
import { getDeviceKey } from '../lib/keys';
import { EVENT_LABEL, type LotSummary, type Site } from '../lib/types';

const SITE_FOR_EVENT: Record<EventType, Site['kind'][]> = {
  ORIGIN: ['mine'],
  PICKUP: ['mine'],
  WEIGHBRIDGE: ['weighbridge'],
  DELIVERY: ['border'],
  BORDER_INSPECTION: ['border'],
};

export function Capture() {
  const session = useSession();
  const online = useOnline();
  const navigate = useNavigate();
  const dataVersion = useDataVersion();
  const { items } = useOutbox();

  const role = session?.user.role;
  const myTypes = useMemo(
    () => (Object.keys(EVENT_ROLE) as EventType[]).filter((t) => EVENT_ROLE[t] === role),
    [role],
  );

  const [type, setType] = useState<EventType | ''>('');
  const [lots, setLots] = useState<LotSummary[]>([]);
  const [sites, setSites] = useState<Site[]>([]);
  const [lotChoice, setLotChoice] = useState('');
  const [siteId, setSiteId] = useState('');
  const [gps, setGps] = useState<{ lat: number; lng: number; accuracyM?: number } | null>(null);
  const [gpsErr, setGpsErr] = useState<string | null>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [sealIntact, setSealIntact] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pendingOrigins = items.filter((i) => i.envelope.payload.type === 'ORIGIN' && i.status === 'pending');

  useEffect(() => {
    api<LotSummary[]>('/api/lots', { cacheKey: 'lots' }).then(setLots).catch(() => {});
    api<Site[]>('/api/sites', { cacheKey: 'sites' }).then(setSites).catch(() => {});
  }, [dataVersion]);

  useEffect(() => {
    if (myTypes.length === 1) setType(myTypes[0]!);
  }, [myTypes]);

  useEffect(() => {
    // Preselect the natural site for the event type.
    if (!type) return;
    const match = sites.find((s) => SITE_FOR_EVENT[type].includes(s.kind));
    if (match) setSiteId(match.id);
  }, [type, sites]);

  function grabGps() {
    setGpsErr(null);
    navigator.geolocation.getCurrentPosition(
      (pos) =>
        setGps({
          lat: Number(pos.coords.latitude.toFixed(6)),
          lng: Number(pos.coords.longitude.toFixed(6)),
          accuracyM: Math.round(pos.coords.accuracy),
        }),
      (err) => setGpsErr(`GPS unavailable (${err.message}) — enter coordinates manually.`),
      { enableHighAccuracy: true, timeout: 8000 },
    );
  }

  const f = (k: string) => fields[k] ?? '';
  const setF = (k: string, v: string) => setFields((s) => ({ ...s, [k]: v }));

  async function submit() {
    if (!session || !type) return;
    setBusy(true);
    setError(null);
    try {
      const device = await getDeviceKey(session.user.id);
      if (!device) throw new Error('No signing key on this device — log in once while online.');

      let lot: { id: string | null; clientRef: string | null };
      let lotDisplay: string;
      if (type === 'ORIGIN') {
        lot = { id: null, clientRef: crypto.randomUUID() };
        lotDisplay = 'new lot';
      } else if (lotChoice.startsWith('ref:')) {
        lot = { id: null, clientRef: lotChoice.slice(4) };
        lotDisplay = 'queued lot';
      } else {
        const chosen = lots.find((l) => l.id === lotChoice);
        if (!chosen) throw new Error('Choose a lot.');
        lot = { id: chosen.id, clientRef: null };
        lotDisplay = chosen.code;
      }

      const data: Record<string, unknown> = {};
      const num = (k: string) => (f(k) === '' ? undefined : Number(f(k)));
      if (type === 'ORIGIN') {
        data.mineral = 'copper_concentrate';
        data.massKg = num('massKg');
        data.assay = { cuPct: num('cuPct'), moisturePct: num('moisturePct') };
      } else if (type === 'WEIGHBRIDGE') {
        data.massKg = num('massKg');
        if (f('ticketNumber')) data.ticketNumber = f('ticketNumber');
      } else if (type === 'PICKUP') {
        data.sealNumber = f('sealNumber');
        if (f('vehicleId')) data.vehicleId = f('vehicleId');
      } else if (type === 'DELIVERY') {
        data.sealNumber = f('sealNumber');
        data.sealIntact = sealIntact;
      } else if (type === 'BORDER_INSPECTION') {
        data.massKg = num('massKg');
        data.sealIntact = sealIntact;
        data.disposition = f('disposition') || 'cleared';
      }
      if (f('notes')) data.notes = f('notes');

      await captureEvent(device, {
        type,
        lot,
        siteId,
        gps,
        data,
        photoFiles: files,
        lotDisplay,
      });
      navigate('/sync');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  if (!session) return null;
  if (myTypes.length === 0) return <div className="banner info">Your role does not capture custody events.</div>;

  return (
    <>
      <h1>Capture event</h1>
      <p className="sub">
        Signed on this device with your key — works fully offline and syncs when a connection returns.
        {!online && <b> You are offline: the capture will queue.</b>}
      </p>

      <div className="card">
        <label>Event type</label>
        <select value={type} onChange={(e) => setType(e.target.value as EventType)}>
          {myTypes.length > 1 && <option value="">choose…</option>}
          {myTypes.map((t) => (
            <option key={t} value={t}>
              {EVENT_LABEL[t]}
            </option>
          ))}
        </select>

        {type && type !== 'ORIGIN' && (
          <>
            <label>Lot</label>
            <select value={lotChoice} onChange={(e) => setLotChoice(e.target.value)}>
              <option value="">choose…</option>
              {lots.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.code} — {l.mineSiteName}
                </option>
              ))}
              {pendingOrigins.map((p) => (
                <option key={p.captureId} value={`ref:${p.envelope.payload.lot.clientRef ?? ''}`}>
                  New lot (queued on this device)
                </option>
              ))}
            </select>
          </>
        )}

        {type && (
          <>
            <label>Site</label>
            <select value={siteId} onChange={(e) => setSiteId(e.target.value)}>
              <option value="">choose…</option>
              {sites.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.kind})
                </option>
              ))}
            </select>

            {(type === 'ORIGIN' || type === 'WEIGHBRIDGE' || type === 'BORDER_INSPECTION') && (
              <div className="form-row">
                <div>
                  <label>Mass (kg)</label>
                  <input type="number" min="1" value={f('massKg')} onChange={(e) => setF('massKg', e.target.value)} />
                </div>
                {type === 'ORIGIN' ? (
                  <div className="form-row">
                    <div>
                      <label>Cu %</label>
                      <input type="number" step="0.1" value={f('cuPct')} onChange={(e) => setF('cuPct', e.target.value)} />
                    </div>
                    <div>
                      <label>Moisture %</label>
                      <input
                        type="number"
                        step="0.1"
                        value={f('moisturePct')}
                        onChange={(e) => setF('moisturePct', e.target.value)}
                      />
                    </div>
                  </div>
                ) : type === 'WEIGHBRIDGE' ? (
                  <div>
                    <label>Ticket #</label>
                    <input value={f('ticketNumber')} onChange={(e) => setF('ticketNumber', e.target.value)} />
                  </div>
                ) : null}
              </div>
            )}

            {(type === 'PICKUP' || type === 'DELIVERY') && (
              <div className="form-row">
                <div>
                  <label>Seal number</label>
                  <input value={f('sealNumber')} onChange={(e) => setF('sealNumber', e.target.value)} />
                </div>
                {type === 'PICKUP' ? (
                  <div>
                    <label>Vehicle</label>
                    <input value={f('vehicleId')} onChange={(e) => setF('vehicleId', e.target.value)} />
                  </div>
                ) : null}
              </div>
            )}

            {(type === 'DELIVERY' || type === 'BORDER_INSPECTION') && (
              <div style={{ marginTop: 12 }}>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, margin: 0 }}>
                  <input
                    type="checkbox"
                    style={{ width: 'auto' }}
                    checked={sealIntact}
                    onChange={(e) => setSealIntact(e.target.checked)}
                  />
                  Seal intact
                </label>
              </div>
            )}

            {type === 'BORDER_INSPECTION' && (
              <>
                <label>Disposition</label>
                <select value={f('disposition') || 'cleared'} onChange={(e) => setF('disposition', e.target.value)}>
                  <option value="cleared">cleared</option>
                  <option value="held">held</option>
                </select>
              </>
            )}

            <label>GPS</label>
            <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
              <button type="button" onClick={grabGps}>
                📍 Capture position
              </button>
              {gps ? (
                <span className="chip mono">
                  {gps.lat}, {gps.lng} (±{gps.accuracyM ?? '?'} m)
                </span>
              ) : (
                <span className="hint">or enter manually:</span>
              )}
              <input
                style={{ width: 120 }}
                placeholder="lat"
                value={gps?.lat ?? ''}
                onChange={(e) => setGps({ lat: Number(e.target.value), lng: gps?.lng ?? 0 })}
              />
              <input
                style={{ width: 120 }}
                placeholder="lng"
                value={gps?.lng ?? ''}
                onChange={(e) => setGps({ lat: gps?.lat ?? 0, lng: Number(e.target.value) })}
              />
            </div>
            {gpsErr && <p className="hint">{gpsErr}</p>}

            <label>Photo evidence</label>
            <input
              type="file"
              accept="image/*"
              multiple
              onChange={(e) => setFiles([...(e.target.files ?? [])])}
            />
            {files.length > 0 && (
              <p className="hint">
                {files.length} photo{files.length > 1 ? 's' : ''} — hashed and included in the signed record
              </p>
            )}

            <label>Notes</label>
            <textarea rows={2} value={f('notes')} onChange={(e) => setF('notes', e.target.value)} />

            <div style={{ marginTop: 16 }}>
              <button className="primary" disabled={busy || !siteId} onClick={() => void submit()}>
                {online ? 'Sign & submit' : 'Sign & queue (offline)'}
              </button>
            </div>
            {error && <p className="err">{error}</p>}
          </>
        )}
      </div>
    </>
  );
}
