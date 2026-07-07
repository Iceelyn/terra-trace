import type { VerifyReport } from '@terratrace/shared';
import { EVENT_LABEL, type LotEvent } from '../lib/types';
import type { OutboxItem } from '../lib/outbox';

function short(hash: string): string {
  return `${hash.slice(0, 10)}…`;
}

function fmt(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function DataLine({ data }: { data: Record<string, unknown> }) {
  const parts: string[] = [];
  if (typeof data.massKg === 'number') parts.push(`${data.massKg.toLocaleString()} kg`);
  const assay = data.assay as { cuPct?: number; moisturePct?: number } | undefined;
  if (assay?.cuPct !== undefined) parts.push(`Cu ${assay.cuPct}%`);
  if (assay?.moisturePct !== undefined) parts.push(`H₂O ${assay.moisturePct}%`);
  if (typeof data.sealNumber === 'string') parts.push(`seal ${data.sealNumber}`);
  if (data.sealIntact === true) parts.push('seal intact');
  if (data.sealIntact === false) parts.push('SEAL BROKEN');
  if (typeof data.disposition === 'string') parts.push(String(data.disposition));
  if (typeof data.ticketNumber === 'string') parts.push(`ticket ${data.ticketNumber}`);
  if (typeof data.vehicleId === 'string') parts.push(`vehicle ${data.vehicleId}`);
  return (
    <div className="ev-data">
      {parts.map((p) => (
        <span key={p}>
          <b>{p}</b>
        </span>
      ))}
      {typeof data.notes === 'string' && <div className="hint">{data.notes}</div>}
    </div>
  );
}

export interface TimelineProps {
  events: LotEvent[];
  verification?: VerifyReport | null;
  /** builds the URL for a photo (authed app vs public certificate paths differ) */
  photoUrl: (sha256: string) => string;
  pendingItems?: OutboxItem[];
  showHashes?: boolean;
}

export function ChainTimeline({ events, verification, photoUrl, pendingItems = [], showHashes = true }: TimelineProps) {
  const breaksBySeq = new Map<number, string[]>();
  for (const b of verification?.breaks ?? []) {
    if (b.seq !== null) breaksBySeq.set(b.seq, [...(breaksBySeq.get(b.seq) ?? []), `${b.check}: ${b.detail}`]);
  }

  return (
    <ol className="timeline">
      {events.map((ev) => {
        const broken = breaksBySeq.get(ev.seq);
        const offlineDelayMs = new Date(ev.receivedAt).getTime() - new Date(ev.capturedAt).getTime();
        const syncedLater = offlineDelayMs > 30 * 60 * 1000;
        return (
          <li key={ev.id}>
            <span className="dot" style={broken ? { background: 'var(--bad)' } : undefined} />
            <div className="ev-head">
              <b>{EVENT_LABEL[ev.type] ?? ev.type}</b>
              <span className="ev-meta">
                #{ev.seq} · {ev.actor.name} ({ev.actor.role}) · {ev.site?.name ?? 'unknown site'}
              </span>
              {broken ? <span className="chip bad">integrity break</span> : <span className="chip ok">signed ✓</span>}
            </div>
            <div className="ev-meta">
              captured {fmt(ev.capturedAt)}
              {syncedLater ? ` · synced ${fmt(ev.receivedAt)} (captured offline)` : ''}
              {ev.gps ? ` · ${ev.gps.lat.toFixed(4)}, ${ev.gps.lng.toFixed(4)}` : ' · no GPS'}
            </div>
            <DataLine data={ev.data} />
            {broken && (
              <div className="banner bad" style={{ marginTop: 6 }}>
                {broken.map((b) => (
                  <div key={b} className="detail">
                    {b}
                  </div>
                ))}
              </div>
            )}
            {ev.photos.length > 0 && (
              <div className="photo-strip">
                {ev.photos.map((p) => (
                  <a key={p.sha256} href={photoUrl(p.sha256)} target="_blank" rel="noreferrer" title={`sha256 ${p.sha256}`}>
                    <img src={photoUrl(p.sha256)} alt="evidence" loading="lazy" />
                  </a>
                ))}
              </div>
            )}
            {showHashes && (
              <div className="hashes">
                {short(ev.prevHash)} → <b>{short(ev.eventHash)}</b> · sig {short(ev.signature)}
              </div>
            )}
          </li>
        );
      })}
      {pendingItems.map((item) => (
        <li key={item.captureId} className="pending">
          <span className="dot" />
          <div className="ev-head">
            <b>{EVENT_LABEL[item.envelope.payload.type] ?? item.envelope.payload.type}</b>
            <span className="chip pending">pending sync</span>
          </div>
          <div className="ev-meta">
            captured {fmt(item.envelope.payload.capturedAt)} · signed on this device, waiting for connection
          </div>
          <DataLine data={item.envelope.payload.data as Record<string, unknown>} />
        </li>
      ))}
    </ol>
  );
}
