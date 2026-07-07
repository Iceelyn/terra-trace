import { isForcedOffline, setForcedOffline } from '../lib/api';
import { useOnline, useOutbox } from '../lib/hooks';
import { discard, retry, syncNow } from '../lib/outbox';
import { EVENT_LABEL } from '../lib/types';

export function Sync() {
  const online = useOnline();
  const { items, syncing, lastResult } = useOutbox();

  return (
    <>
      <h1>Sync</h1>
      <p className="sub">Captures are signed on-device and queued here until the server anchors them into the chain.</p>

      <div className="card">
        <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
          <span className={`chip ${online ? 'ok' : 'bad'}`}>{online ? 'Connection: online' : 'Connection: offline'}</span>
          <button className="primary" disabled={!online || syncing || items.length === 0} onClick={() => void syncNow()}>
            {syncing ? 'Syncing…' : 'Sync now'}
          </button>
          <button onClick={() => setForcedOffline(!isForcedOffline())}>
            {isForcedOffline() ? 'Disable simulated offline' : 'Simulate offline (demo)'}
          </button>
          {lastResult && <span className="hint">{lastResult}</span>}
        </div>
      </div>

      <div className="card">
        <h3>Outbox ({items.length})</h3>
        {items.length === 0 && <p className="hint">Everything is synced — the server chain is the source of truth.</p>}
        {items.map((item) => (
          <div key={item.captureId} className="outbox-item">
            <div>
              <b>{EVENT_LABEL[item.envelope.payload.type] ?? item.envelope.payload.type}</b>{' '}
              <span className="hint">on {item.lotDisplay}</span>
              <div className="hint">
                captured {new Date(item.envelope.payload.capturedAt).toLocaleString()} · {item.photos.length} photo
                {item.photos.length === 1 ? '' : 's'} · signed ✓
              </div>
              {item.error && <div className="err">{item.error}</div>}
            </div>
            <div style={{ display: 'flex', gap: 6 }}>
              {item.status === 'error' ? (
                <>
                  <button onClick={() => void retry(item.captureId)}>Retry</button>
                  <button onClick={() => void discard(item.captureId)}>Discard</button>
                </>
              ) : (
                <span className="chip pending">pending</span>
              )}
            </div>
          </div>
        ))}
      </div>
    </>
  );
}
