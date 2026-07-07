import { canonicalJson } from './canonical.js';
import { sha256Hex } from './crypto.js';

/** prev_hash of the first event in every lot chain. */
export const GENESIS_HASH = '0'.repeat(64);

/** Hash of a signed event payload: SHA-256 over its canonical JSON. */
export function payloadHashOf(payload: unknown): string {
  return sha256Hex(canonicalJson(payload));
}

/**
 * The server-anchored chain header. `receivedAt` is the server clock (ISO 8601,
 * millisecond precision) — the chain attests arrival order; the device clock
 * lives inside the signed payload as `capturedAt`.
 */
export interface ChainHeader {
  v: 1;
  lotId: string;
  seq: number;
  prevHash: string;
  payloadHash: string;
  receivedAt: string;
}

export function eventHashOf(header: ChainHeader): string {
  return sha256Hex(
    canonicalJson({
      v: header.v,
      lotId: header.lotId,
      seq: header.seq,
      prevHash: header.prevHash,
      payloadHash: header.payloadHash,
      receivedAt: header.receivedAt,
    }),
  );
}
