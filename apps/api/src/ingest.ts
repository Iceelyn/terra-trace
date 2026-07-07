import {
  EVENT_ROLE,
  GENESIS_HASH,
  eventHashOf,
  payloadHashOf,
  verifyHashSignature,
  type EventEnvelope,
  type Role,
} from '@terratrace/shared';
import type { Sql } from './db/client.js';

/** Mass change between consecutive measurements beyond this triggers a flag. */
export const MASS_VARIANCE_TOLERANCE_PCT = 2;

export class IngestError extends Error {
  constructor(
    public statusCode: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

export interface IngestActor {
  id: string;
  role: Role;
}

export interface IngestResult {
  eventId: string;
  lotId: string;
  lotCode: string;
  seq: number;
  eventHash: string;
  deduplicated: boolean;
  flags: { type: string; severity: string; detail: Record<string, unknown> }[];
}

interface IngestOptions {
  /** Seed-only: backdate the server clock for believable demo history. */
  receivedAtOverride?: Date;
}

/**
 * Anchor a signed capture into its lot chain. Used by the POST /api/events
 * route and (with receivedAtOverride) by the seed, so seeded history goes
 * through exactly the same rules as live captures.
 */
export async function ingestEvent(
  sql: Sql,
  envelope: EventEnvelope,
  actor: IngestActor,
  opts: IngestOptions = {},
): Promise<IngestResult> {
  const { payload, payloadHash, signature } = envelope;

  // -- Stateless checks first ------------------------------------------------
  if (payloadHashOf(payload) !== payloadHash) {
    throw new IngestError(400, 'payload_hash_mismatch', 'payloadHash does not match canonical payload');
  }
  if (payload.actor.userId !== actor.id) {
    throw new IngestError(403, 'actor_mismatch', 'payload actor is not the authenticated user');
  }
  const requiredRole = EVENT_ROLE[payload.type];
  if (actor.role !== requiredRole) {
    throw new IngestError(403, 'role_forbidden', `event type ${payload.type} requires role ${requiredRole}`);
  }

  const keys = await sql`
    select id, user_id, public_key, revoked_at from device_keys where id = ${payload.actor.deviceKeyId}
  `;
  const key = keys[0];
  if (!key) throw new IngestError(400, 'unknown_device_key', 'device key is not registered');
  if (key.user_id !== actor.id) throw new IngestError(403, 'device_key_owner', 'device key belongs to another user');
  if (key.revoked_at) throw new IngestError(403, 'device_key_revoked', 'device key has been revoked');
  if (!verifyHashSignature(payloadHash, signature, (key.public_key as string).trim())) {
    throw new IngestError(400, 'bad_signature', 'signature does not verify against the device key');
  }

  const site = await sql`select id from sites where id = ${payload.siteId}`;
  if (site.length === 0) throw new IngestError(400, 'unknown_site', 'siteId does not exist');

  for (const photo of payload.photos) {
    const rows = await sql`select 1 from photos where sha256 = ${photo.sha256}`;
    if (rows.length === 0) {
      throw new IngestError(409, 'photo_not_uploaded', `photo ${photo.sha256} must be uploaded before the event`);
    }
  }

  // -- Transactional chain append ---------------------------------------------
  try {
    return await sql.begin(async (tx) => appendToChain(tx as unknown as Sql, envelope, actor, opts));
  } catch (err) {
    // A concurrent replay of the same capture can race the unique(capture_id)
    // index; resolve it as idempotent success.
    if (isUniqueViolation(err, 'custody_events_capture_id_key')) {
      const existing = await findExisting(sql, payload.captureId);
      if (existing) return existing;
    }
    if (isUniqueViolation(err, 'lots_client_lot_ref_key')) {
      throw new IngestError(409, 'lot_exists', 'a lot with this clientRef already exists');
    }
    throw err;
  }
}

async function appendToChain(
  tx: Sql,
  envelope: EventEnvelope,
  actor: IngestActor,
  opts: IngestOptions,
): Promise<IngestResult> {
  const { payload, payloadHash, signature } = envelope;

  const existing = await findExisting(tx, payload.captureId);
  if (existing) return existing;

  // Resolve (or, for ORIGIN, create) the lot, locking its row to serialize
  // chain appends. The server is the source of truth for ordering.
  let lot: { id: string; code: string; head_hash: string | null; status: string };
  if (payload.type === 'ORIGIN') {
    if (!payload.lot.clientRef) {
      throw new IngestError(400, 'origin_needs_client_ref', 'ORIGIN must carry lot.clientRef');
    }
    const dupe = await tx`
      select id from lots where client_lot_ref = ${payload.lot.clientRef}
    `;
    if (dupe.length > 0) {
      throw new IngestError(409, 'lot_exists', 'a lot with this clientRef already exists');
    }
    const codeRow = await tx`
      select 'CU-' || to_char(now(), 'YYYY') || '-' || lpad(nextval('lot_code_seq')::text, 4, '0') as code
    `;
    const created = await tx`
      insert into lots (code, mineral, mine_site_id, status, client_lot_ref, created_by)
      values (${codeRow[0]!.code}, ${payload.data.mineral}, ${payload.siteId}, 'at_mine', ${payload.lot.clientRef}, ${actor.id})
      returning id, code, head_hash, status
    `;
    lot = created[0] as typeof lot;
  } else {
    const rows = payload.lot.id
      ? await tx`select id, code, head_hash, status from lots where id = ${payload.lot.id} for update`
      : await tx`select id, code, head_hash, status from lots where client_lot_ref = ${payload.lot.clientRef} for update`;
    if (rows.length === 0) {
      throw new IngestError(409, 'lot_not_found', 'lot does not exist (has its ORIGIN synced yet?)');
    }
    lot = rows[0] as typeof lot;
  }

  const seqRow = await tx`
    select coalesce(max(seq), 0) + 1 as next from custody_events where lot_id = ${lot.id}
  `;
  const seq = Number(seqRow[0]!.next);
  const prevHash = lot.head_hash?.trim() || GENESIS_HASH;
  const receivedAt = opts.receivedAtOverride ?? new Date();
  const receivedAtIso = receivedAt.toISOString();
  const eventHash = eventHashOf({
    v: 1,
    lotId: lot.id,
    seq,
    prevHash,
    payloadHash,
    receivedAt: receivedAtIso,
  });

  const inserted = await tx`
    insert into custody_events
      (capture_id, lot_id, seq, type, actor_user_id, device_key_id, payload,
       payload_hash, prev_hash, event_hash, signature, captured_at, received_at)
    values
      (${payload.captureId}, ${lot.id}, ${seq}, ${payload.type}, ${actor.id},
       ${payload.actor.deviceKeyId}, ${tx.json(payload as never)}, ${payloadHash},
       ${prevHash}, ${eventHash}, ${signature}, ${payload.capturedAt}, ${receivedAtIso})
    returning id
  `;
  const eventId = inserted[0]!.id as string;

  // Terminal statuses are sticky: a cleared (or held) lot does not silently
  // reopen — the late event is recorded (append-only) and flagged instead.
  const terminal = (lot.status === 'cleared' || lot.status === 'held') && payload.type !== 'BORDER_INSPECTION';
  const nextStatus = terminal ? lot.status : statusAfter(payload);
  await tx`update lots set head_hash = ${eventHash}, status = ${nextStatus} where id = ${lot.id}`;

  const flags = await evaluateFlags(tx, lot.id, eventId, payload);
  if (terminal) {
    await tx`
      insert into flags (lot_id, event_id, type, severity, detail)
      values (${lot.id}, ${eventId}, 'EVENT_AFTER_CLEARANCE', 'warning',
              ${tx.json({ lotStatus: lot.status, eventType: payload.type } as never)})
    `;
    flags.push({ type: 'EVENT_AFTER_CLEARANCE', severity: 'warning', detail: { lotStatus: lot.status, eventType: payload.type } });
  }

  return {
    eventId,
    lotId: lot.id,
    lotCode: lot.code,
    seq,
    eventHash,
    deduplicated: false,
    flags,
  };
}

function statusAfter(payload: EventEnvelope['payload']): string {
  switch (payload.type) {
    case 'ORIGIN':
      return 'at_mine';
    case 'PICKUP':
    case 'WEIGHBRIDGE':
      return 'in_transit';
    case 'DELIVERY':
      return 'at_border';
    case 'BORDER_INSPECTION':
      return payload.data.disposition === 'cleared' ? 'cleared' : 'held';
  }
}

async function evaluateFlags(
  tx: Sql,
  lotId: string,
  eventId: string,
  payload: EventEnvelope['payload'],
): Promise<IngestResult['flags']> {
  const created: IngestResult['flags'] = [];
  const add = async (type: string, severity: 'warning' | 'critical', detail: Record<string, unknown>) => {
    await tx`
      insert into flags (lot_id, event_id, type, severity, detail)
      values (${lotId}, ${eventId}, ${type}, ${severity}, ${tx.json(detail as never)})
    `;
    created.push({ type, severity, detail });
  };

  const massKg =
    payload.type === 'WEIGHBRIDGE' || payload.type === 'BORDER_INSPECTION' ? payload.data.massKg : null;
  if (massKg !== null) {
    // Most recent prior mass measurement in this chain (ORIGIN / WEIGHBRIDGE / BORDER).
    const prior = await tx`
      select payload -> 'data' ->> 'massKg' as mass, seq, type
      from custody_events
      where lot_id = ${lotId} and id <> ${eventId} and payload -> 'data' ? 'massKg'
      order by seq desc
      limit 1
    `;
    const priorMass = prior[0] ? Number(prior[0].mass) : null;
    if (priorMass !== null && priorMass > 0) {
      const deltaPct = ((massKg - priorMass) / priorMass) * 100;
      if (Math.abs(deltaPct) > MASS_VARIANCE_TOLERANCE_PCT) {
        await add('MASS_VARIANCE', 'critical', {
          priorMassKg: priorMass,
          priorSeq: Number(prior[0]!.seq),
          priorType: prior[0]!.type,
          measuredMassKg: massKg,
          deltaPct: Math.round(deltaPct * 100) / 100,
          tolerancePct: MASS_VARIANCE_TOLERANCE_PCT,
        });
      }
    }
  }

  if ((payload.type === 'DELIVERY' || payload.type === 'BORDER_INSPECTION') && payload.data.sealIntact === false) {
    await add('SEAL_BROKEN', 'critical', { eventType: payload.type });
  }
  if (payload.type === 'BORDER_INSPECTION' && payload.data.disposition === 'held') {
    await add('HELD_AT_BORDER', 'warning', {});
  }
  return created;
}

async function findExisting(sql: Sql, captureId: string): Promise<IngestResult | null> {
  const rows = await sql`
    select e.id, e.lot_id, e.seq, e.event_hash, l.code
    from custody_events e join lots l on l.id = e.lot_id
    where e.capture_id = ${captureId}
  `;
  const row = rows[0];
  if (!row) return null;
  return {
    eventId: row.id as string,
    lotId: row.lot_id as string,
    lotCode: row.code as string,
    seq: Number(row.seq),
    eventHash: (row.event_hash as string).trim(),
    deduplicated: true,
    flags: [],
  };
}

function isUniqueViolation(err: unknown, constraint: string): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    (err as { code?: string }).code === '23505' &&
    (err as { constraint_name?: string }).constraint_name === constraint
  );
}
