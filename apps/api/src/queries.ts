import type { Sql } from './db/client.js';

export interface LotSummary {
  id: string;
  code: string;
  mineral: string;
  status: string;
  mineSiteName: string;
  country: string;
  createdAt: string;
  eventCount: number;
  lastEventAt: string | null;
  criticalFlags: number;
  totalFlags: number;
}

export async function listLots(sql: Sql): Promise<LotSummary[]> {
  const rows = await sql`
    select l.id, l.code, l.mineral, l.status, l.created_at,
           s.name as site_name, s.country,
           (select count(*) from custody_events e where e.lot_id = l.id) as event_count,
           (select max(e.received_at) from custody_events e where e.lot_id = l.id) as last_event_at,
           (select count(*) from flags f where f.lot_id = l.id and f.severity = 'critical') as critical_flags,
           (select count(*) from flags f where f.lot_id = l.id) as total_flags
    from lots l join sites s on s.id = l.mine_site_id
    order by l.created_at desc
  `;
  return rows.map((r) => ({
    id: r.id as string,
    code: r.code as string,
    mineral: r.mineral as string,
    status: r.status as string,
    mineSiteName: r.site_name as string,
    country: r.country as string,
    createdAt: (r.created_at as Date).toISOString(),
    eventCount: Number(r.event_count),
    lastEventAt: r.last_event_at ? (r.last_event_at as Date).toISOString() : null,
    criticalFlags: Number(r.critical_flags),
    totalFlags: Number(r.total_flags),
  }));
}

export interface LotDetail {
  lot: {
    id: string;
    code: string;
    mineral: string;
    status: string;
    headHash: string | null;
    mineSite: { id: string; name: string; kind: string; country: string; lat: number; lng: number };
    createdAt: string;
  };
  events: {
    id: string;
    seq: number;
    type: string;
    actor: { id: string; name: string; role: string };
    site: { id: string; name: string; kind: string } | null;
    capturedAt: string;
    receivedAt: string;
    gps: unknown;
    data: Record<string, unknown>;
    photos: { sha256: string; mime: string }[];
    payloadHash: string;
    prevHash: string;
    eventHash: string;
    signature: string;
  }[];
  flags: {
    id: string;
    type: string;
    severity: string;
    eventSeq: number | null;
    detail: unknown;
    createdAt: string;
  }[];
}

export async function loadLotDetail(sql: Sql, lotId: string): Promise<LotDetail | null> {
  const lots = await sql`
    select l.id, l.code, l.mineral, l.status, l.head_hash, l.created_at,
           s.id as site_id, s.name as site_name, s.kind, s.country, s.lat, s.lng
    from lots l join sites s on s.id = l.mine_site_id
    where l.id = ${lotId}
  `;
  const lot = lots[0];
  if (!lot) return null;

  const events = await sql`
    select e.id, e.seq, e.type, e.payload, e.payload_hash, e.prev_hash, e.event_hash,
           e.signature, e.captured_at, e.received_at,
           u.id as actor_id, u.name as actor_name, u.role as actor_role,
           s.id as ev_site_id, s.name as ev_site_name, s.kind as ev_site_kind
    from custody_events e
    join users u on u.id = e.actor_user_id
    left join sites s on s.id = (e.payload ->> 'siteId')::uuid
    where e.lot_id = ${lotId} order by e.seq asc
  `;

  const flags = await sql`
    select f.id, f.type, f.severity, f.detail, f.created_at, e.seq as event_seq
    from flags f left join custody_events e on e.id = f.event_id
    where f.lot_id = ${lotId} order by f.created_at asc
  `;

  return {
    lot: {
      id: lot.id as string,
      code: lot.code as string,
      mineral: lot.mineral as string,
      status: lot.status as string,
      headHash: lot.head_hash ? (lot.head_hash as string).trim() : null,
      mineSite: {
        id: lot.site_id as string,
        name: lot.site_name as string,
        kind: lot.kind as string,
        country: lot.country as string,
        lat: lot.lat as number,
        lng: lot.lng as number,
      },
      createdAt: (lot.created_at as Date).toISOString(),
    },
    events: events.map((e) => {
      const p = e.payload as {
        capturedAt: string;
        gps: unknown;
        data: Record<string, unknown>;
        photos: { sha256: string; mime: string }[];
      };
      return {
        id: e.id as string,
        seq: Number(e.seq),
        type: e.type as string,
        actor: { id: e.actor_id as string, name: e.actor_name as string, role: e.actor_role as string },
        site: e.ev_site_id
          ? { id: e.ev_site_id as string, name: e.ev_site_name as string, kind: e.ev_site_kind as string }
          : null,
        capturedAt: p.capturedAt,
        receivedAt: (e.received_at as Date).toISOString(),
        gps: p.gps,
        data: p.data,
        photos: p.photos ?? [],
        payloadHash: (e.payload_hash as string).trim(),
        prevHash: (e.prev_hash as string).trim(),
        eventHash: (e.event_hash as string).trim(),
        signature: (e.signature as string).trim(),
      };
    }),
    flags: flags.map((f) => ({
      id: f.id as string,
      type: f.type as string,
      severity: f.severity as string,
      eventSeq: f.event_seq === null ? null : Number(f.event_seq),
      detail: f.detail,
      createdAt: (f.created_at as Date).toISOString(),
    })),
  };
}
