import { GENESIS_HASH, eventHashOf, payloadHashOf } from './chain.js';
import { verifyHashSignature } from './crypto.js';
import { EVENT_ROLE, eventPayloadSchema, type EventType } from './events.js';

/**
 * Pure chain verifier. The API, tests, and any auditor with a dump of the rows
 * run this same code. It recomputes every hash, signature, and link from stored
 * data and reports every break it finds (it does not stop at the first).
 */

export interface VerifiableEvent {
  id: string;
  captureId: string;
  lotId: string;
  seq: number;
  type: string;
  actorUserId: string;
  deviceKeyId: string;
  /** stored payload (parsed JSON) */
  payload: unknown;
  payloadHash: string;
  prevHash: string;
  eventHash: string;
  signature: string;
  /** server clock at ingest, ISO 8601 with milliseconds */
  receivedAt: string;
}

export interface KeyInfo {
  id: string;
  userId: string;
  publicKey: string;
}

export interface ActorInfo {
  id: string;
  role: string;
}

export type BreakCheck =
  | 'payload_schema'
  | 'payload_hash'
  | 'signature'
  | 'key_missing'
  | 'key_binding'
  | 'binding'
  | 'role'
  | 'photo_missing'
  | 'photo_hash'
  | 'chain_link'
  | 'event_hash'
  | 'seq_gap'
  | 'head_mismatch'
  | 'empty_chain';

export interface VerifyBreak {
  seq: number | null;
  eventId: string | null;
  check: BreakCheck;
  detail: string;
}

export interface VerifyReport {
  ok: boolean;
  lotId: string;
  checkedEvents: number;
  headHash: string | null;
  breaks: VerifyBreak[];
  verifiedAt: string;
  algorithm: 'SHA-256 hash chain + Ed25519 signatures';
}

export interface VerifyInput {
  lotId: string;
  /** head_hash stored on the lot row (null if lot has no events yet) */
  lotHeadHash: string | null;
  /** events ordered by seq ascending */
  events: VerifiableEvent[];
  /** device_key_id -> key info */
  keys: Map<string, KeyInfo>;
  /** user_id -> actor info */
  actors: Map<string, ActorInfo>;
  /**
   * claimed photo sha256 -> sha256 recomputed from the stored bytes,
   * or null when no stored object exists for that hash.
   */
  photoDigests: Map<string, string | null>;
}

export function verifyLotChain(input: VerifyInput): VerifyReport {
  const breaks: VerifyBreak[] = [];
  const add = (seq: number | null, eventId: string | null, check: BreakCheck, detail: string) =>
    breaks.push({ seq, eventId, check, detail });

  if (input.events.length === 0) {
    add(null, null, 'empty_chain', 'lot has no custody events');
  }

  let prevEventHash = GENESIS_HASH;
  input.events.forEach((ev, i) => {
    const expectedSeq = i + 1;
    if (ev.seq !== expectedSeq) {
      add(ev.seq, ev.id, 'seq_gap', `expected seq ${expectedSeq}, found ${ev.seq}`);
    }

    // 1. Payload hash: does the stored payload still hash to the signed value?
    const recomputedPayloadHash = safePayloadHash(ev.payload);
    if (recomputedPayloadHash === null) {
      add(ev.seq, ev.id, 'payload_hash', 'stored payload is not canonicalizable JSON');
    } else if (recomputedPayloadHash !== ev.payloadHash) {
      add(
        ev.seq,
        ev.id,
        'payload_hash',
        `stored payload hashes to ${recomputedPayloadHash.slice(0, 12)}…, signed hash is ${ev.payloadHash.slice(0, 12)}… — payload content was altered`,
      );
    }

    // 2. Custodian signature over the signed payload hash.
    const key = input.keys.get(ev.deviceKeyId);
    if (!key) {
      add(ev.seq, ev.id, 'key_missing', `device key ${ev.deviceKeyId} is not registered`);
    } else {
      if (key.userId !== ev.actorUserId) {
        add(ev.seq, ev.id, 'key_binding', `device key ${ev.deviceKeyId} belongs to a different user than the recorded actor`);
      }
      if (!verifyHashSignature(ev.payloadHash, ev.signature, key.publicKey)) {
        add(ev.seq, ev.id, 'signature', 'Ed25519 signature does not verify against the custodian device key');
      }
    }

    // 3. Payload schema + binding between payload fields and the indexed columns.
    const parsed = eventPayloadSchema.safeParse(ev.payload);
    if (!parsed.success) {
      add(ev.seq, ev.id, 'payload_schema', `payload does not match schema: ${parsed.error.issues[0]?.message ?? 'invalid'}`);
    } else {
      const p = parsed.data;
      if (p.captureId !== ev.captureId) add(ev.seq, ev.id, 'binding', 'payload captureId differs from stored capture_id column');
      if (p.type !== ev.type) add(ev.seq, ev.id, 'binding', `payload type ${p.type} differs from stored type ${ev.type}`);
      if (p.actor.userId !== ev.actorUserId) add(ev.seq, ev.id, 'binding', 'payload actor differs from stored actor_user_id column');
      if (p.actor.deviceKeyId !== ev.deviceKeyId) add(ev.seq, ev.id, 'binding', 'payload device key differs from stored device_key_id column');

      // 4. Role gate: the recorded actor must hold the role for this event type.
      const actor = input.actors.get(ev.actorUserId);
      const requiredRole = EVENT_ROLE[p.type as EventType];
      if (!actor) {
        add(ev.seq, ev.id, 'role', `actor ${ev.actorUserId} does not exist`);
      } else if (actor.role !== requiredRole) {
        add(ev.seq, ev.id, 'role', `event type ${p.type} requires role ${requiredRole}, actor has role ${actor.role}`);
      }

      // 5. Photo evidence: stored bytes must hash to what the custodian signed.
      for (const photo of p.photos) {
        const digest = input.photoDigests.get(photo.sha256);
        if (digest === undefined || digest === null) {
          add(ev.seq, ev.id, 'photo_missing', `photo ${photo.sha256.slice(0, 12)}… referenced in signed payload has no stored object`);
        } else if (digest !== photo.sha256) {
          add(ev.seq, ev.id, 'photo_hash', `stored photo bytes hash to ${digest.slice(0, 12)}…, signed reference is ${photo.sha256.slice(0, 12)}… — photo was replaced`);
        }
      }
    }

    // 6. Chain link + anchored event hash.
    if (ev.prevHash !== prevEventHash) {
      add(ev.seq, ev.id, 'chain_link', `prev_hash does not match predecessor event hash (expected ${prevEventHash.slice(0, 12)}…, found ${ev.prevHash.slice(0, 12)}…)`);
    }
    const recomputedEventHash = eventHashOf({
      v: 1,
      lotId: ev.lotId,
      seq: ev.seq,
      prevHash: ev.prevHash,
      payloadHash: ev.payloadHash,
      receivedAt: ev.receivedAt,
    });
    if (recomputedEventHash !== ev.eventHash) {
      add(ev.seq, ev.id, 'event_hash', 'stored event_hash does not match recomputed chain header hash');
    }
    prevEventHash = ev.eventHash;
  });

  // 7. Lot head must equal the last event hash.
  const lastHash = input.events.length > 0 ? input.events[input.events.length - 1]!.eventHash : null;
  if (input.lotHeadHash !== lastHash) {
    add(null, null, 'head_mismatch', `lot head_hash ${String(input.lotHeadHash).slice(0, 12)}… does not match last event hash ${String(lastHash).slice(0, 12)}…`);
  }

  return {
    ok: breaks.length === 0,
    lotId: input.lotId,
    checkedEvents: input.events.length,
    headHash: input.lotHeadHash,
    breaks,
    verifiedAt: new Date().toISOString(),
    algorithm: 'SHA-256 hash chain + Ed25519 signatures',
  };
}

function safePayloadHash(payload: unknown): string | null {
  try {
    return payloadHashOf(payload);
  } catch {
    return null;
  }
}
