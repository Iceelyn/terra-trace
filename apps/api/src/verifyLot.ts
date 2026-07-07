import {
  sha256Hex,
  verifyLotChain,
  type ActorInfo,
  type KeyInfo,
  type VerifiableEvent,
  type VerifyReport,
} from '@terratrace/shared';
import type { Sql } from './db/client.js';

/**
 * Load everything the pure verifier needs from storage and run it.
 * Photo digests are recomputed from the stored bytes — a swapped photo is
 * caught even though its row still carries the old primary key.
 */
export async function verifyLot(sql: Sql, lotId: string): Promise<VerifyReport | null> {
  const lots = await sql`select id, head_hash from lots where id = ${lotId}`;
  const lot = lots[0];
  if (!lot) return null;

  const rows = await sql`
    select id, capture_id, lot_id, seq, type, actor_user_id, device_key_id,
           payload, payload_hash, prev_hash, event_hash, signature, received_at
    from custody_events where lot_id = ${lotId} order by seq asc
  `;

  const events: VerifiableEvent[] = rows.map((r) => ({
    id: r.id as string,
    captureId: r.capture_id as string,
    lotId: r.lot_id as string,
    seq: Number(r.seq),
    type: r.type as string,
    actorUserId: r.actor_user_id as string,
    deviceKeyId: r.device_key_id as string,
    payload: r.payload,
    payloadHash: (r.payload_hash as string).trim(),
    prevHash: (r.prev_hash as string).trim(),
    eventHash: (r.event_hash as string).trim(),
    signature: (r.signature as string).trim(),
    receivedAt: (r.received_at as Date).toISOString(),
  }));

  const keyIds = [...new Set(events.map((e) => e.deviceKeyId))];
  const actorIds = [...new Set(events.map((e) => e.actorUserId))];

  const keys = new Map<string, KeyInfo>();
  if (keyIds.length > 0) {
    for (const k of await sql`select id, user_id, public_key from device_keys where id in ${sql(keyIds)}`) {
      keys.set(k.id as string, {
        id: k.id as string,
        userId: k.user_id as string,
        publicKey: (k.public_key as string).trim(),
      });
    }
  }

  const actors = new Map<string, ActorInfo>();
  if (actorIds.length > 0) {
    for (const a of await sql`select id, role from users where id in ${sql(actorIds)}`) {
      actors.set(a.id as string, { id: a.id as string, role: a.role as string });
    }
  }

  const photoShas = new Set<string>();
  for (const ev of events) {
    const photos = (ev.payload as { photos?: { sha256?: unknown }[] } | null)?.photos;
    if (Array.isArray(photos)) {
      for (const p of photos) {
        if (typeof p?.sha256 === 'string') photoShas.add(p.sha256);
      }
    }
  }
  const photoDigests = new Map<string, string | null>();
  for (const sha of photoShas) photoDigests.set(sha, null);
  if (photoShas.size > 0) {
    for (const p of await sql`select sha256, bytes from photos where sha256 in ${sql([...photoShas])}`) {
      photoDigests.set((p.sha256 as string).trim(), sha256Hex(new Uint8Array(p.bytes as Buffer)));
    }
  }

  return verifyLotChain({
    lotId: lot.id as string,
    lotHeadHash: lot.head_hash ? (lot.head_hash as string).trim() : null,
    events,
    keys,
    actors,
    photoDigests,
  });
}
