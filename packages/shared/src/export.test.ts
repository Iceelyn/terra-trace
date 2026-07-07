import { describe, expect, it } from 'vitest';
import { stampRecordHash, verifyRecordHash } from './export.js';

describe('record hash stamping', () => {
  it('stamps and verifies, independent of key order', () => {
    const stamped = stampRecordHash({ lot: { code: 'CU-2026-0001' }, custodyChain: [{ seq: 1 }] });
    expect(stamped.recordHash).toMatch(/^[0-9a-f]{64}$/);
    expect(verifyRecordHash(stamped).ok).toBe(true);
    // Reordered keys, same logical record.
    const reordered = JSON.parse('{"recordHash":"' + stamped.recordHash + '","custodyChain":[{"seq":1}],"lot":{"code":"CU-2026-0001"}}');
    expect(verifyRecordHash(reordered).ok).toBe(true);
  });

  it('rejects a modified record', () => {
    const stamped = stampRecordHash({ lot: { code: 'CU-2026-0001' }, massKg: 24800 });
    const tampered = { ...stamped, massKg: 30000 };
    const res = verifyRecordHash(tampered);
    expect(res.ok).toBe(false);
    expect(res.claimed).toBe(stamped.recordHash);
    expect(res.expected).not.toBe(stamped.recordHash);
  });

  it('rejects records without a hash or non-objects', () => {
    expect(verifyRecordHash({ a: 1 }).ok).toBe(false);
    expect(verifyRecordHash(null).ok).toBe(false);
    expect(verifyRecordHash([1]).ok).toBe(false);
  });
});
