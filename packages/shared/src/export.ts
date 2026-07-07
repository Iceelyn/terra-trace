import { canonicalJson } from './canonical.js';
import { sha256Hex } from './crypto.js';

export const EXPORT_SCHEMA_ID = 'terratrace.provenance/1.0';

/**
 * Stamp a provenance record with its own integrity hash:
 * recordHash = SHA-256(canonical(record without recordHash)).
 * Any recipient can recompute this offline (see verifyRecordHash).
 */
export function stampRecordHash<T extends Record<string, unknown>>(
  record: T,
): T & { recordHash: string } {
  const { recordHash: _drop, ...rest } = record as Record<string, unknown>;
  return { ...record, recordHash: sha256Hex(canonicalJson(rest)) };
}

export function verifyRecordHash(record: unknown): {
  ok: boolean;
  expected: string | null;
  claimed: string | null;
} {
  if (typeof record !== 'object' || record === null || Array.isArray(record)) {
    return { ok: false, expected: null, claimed: null };
  }
  const { recordHash, ...rest } = record as Record<string, unknown>;
  const claimed = typeof recordHash === 'string' ? recordHash : null;
  let expected: string | null = null;
  try {
    expected = sha256Hex(canonicalJson(rest));
  } catch {
    return { ok: false, expected: null, claimed };
  }
  return { ok: claimed !== null && claimed === expected, expected, claimed };
}
