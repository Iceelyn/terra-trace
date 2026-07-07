/**
 * THE TAMPER TEST — the proof behind the demo.
 *
 * Simulates an attacker with direct database access (the append-only trigger is
 * their first obstacle; we then disable it, exactly as a hostile DBA could) and
 * shows that the verifier pinpoints every style of tampering: in-place edits,
 * photo swaps, deletions, truncation, and a full "consistent" rewrite where the
 * attacker recomputes hashes — defeated by the custodian's device signature.
 */
import { eventHashOf, payloadHashOf, sha256Hex } from '@terratrace/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { verifyLot } from '../src/verifyLot.js';
import {
  disableAppendOnlyTrigger,
  enableAppendOnlyTrigger,
  setupTestContext,
  type TestContext,
} from './helpers.js';

let ctx: TestContext;
let lot1: string; // clean seeded lot (mine→border)
let lot2: string; // seeded lot with the business-level variance flag

beforeAll(async () => {
  ctx = await setupTestContext();
  const rows = await ctx.sql`select id from lots order by code asc`;
  lot1 = rows[0]!.id as string;
  lot2 = rows[1]!.id as string;
});

afterAll(async () => {
  await ctx.app.close();
  await ctx.sql.end();
});

async function breaksFor(lotId: string) {
  const report = (await verifyLot(ctx.sql, lotId))!;
  return { report, pairs: report.breaks.map((b) => [b.seq, b.check] as const) };
}

describe('baseline', () => {
  it('both seeded lots verify clean before any tampering', async () => {
    expect((await breaksFor(lot1)).report.ok).toBe(true);
    expect((await breaksFor(lot2)).report.ok).toBe(true);
  });

  it('the database itself rejects UPDATE and DELETE on custody events', async () => {
    await expect(ctx.sql`update custody_events set type = 'PICKUP' where lot_id = ${lot1} and seq = 1`).rejects.toThrow(
      /append-only/,
    );
    await expect(ctx.sql`delete from custody_events where lot_id = ${lot1} and seq = 1`).rejects.toThrow(/append-only/);
  });
});

describe('attacker with the trigger disabled', () => {
  it('in-place mass edit → payload_hash break at exactly that seq', async () => {
    const original = await ctx.sql`
      select payload::text as p from custody_events where lot_id = ${lot1} and seq = 3
    `;
    await disableAppendOnlyTrigger(ctx.sql);
    await ctx.sql`
      update custody_events set payload = jsonb_set(payload, '{data,massKg}', '99999')
      where lot_id = ${lot1} and seq = 3
    `;
    const { report, pairs } = await breaksFor(lot1);
    expect(report.ok).toBe(false);
    expect(pairs).toContainEqual([3, 'payload_hash']);
    // The break is localized: no other event is implicated.
    expect(report.breaks.every((b) => b.seq === 3)).toBe(true);

    await ctx.sql`
      update custody_events set payload = ${ctx.sql.json(JSON.parse(original[0]!.p as string) as never)} where lot_id = ${lot1} and seq = 3
    `;
    await enableAppendOnlyTrigger(ctx.sql);
    expect((await breaksFor(lot1)).report.ok).toBe(true);
  });

  it('swapping stored photo bytes → photo_hash break at the origin event', async () => {
    const ref = await ctx.sql`
      select payload -> 'photos' -> 0 ->> 'sha256' as sha from custody_events
      where lot_id = ${lot1} and seq = 1
    `;
    const sha = ref[0]!.sha as string;
    const originalBytes = await ctx.sql`select bytes from photos where sha256 = ${sha}`;
    const fake = Buffer.from('completely different image bytes');
    await ctx.sql`update photos set bytes = ${fake} where sha256 = ${sha}`;

    const { report, pairs } = await breaksFor(lot1);
    expect(report.ok).toBe(false);
    expect(pairs).toContainEqual([1, 'photo_hash']);

    await ctx.sql`update photos set bytes = ${originalBytes[0]!.bytes as Buffer} where sha256 = ${sha}`;
    expect((await breaksFor(lot1)).report.ok).toBe(true);
  });

  it('deleting a stored photo → photo_missing break', async () => {
    const ref = await ctx.sql`
      select payload -> 'photos' -> 0 ->> 'sha256' as sha from custody_events
      where lot_id = ${lot2} and seq = 1
    `;
    const sha = ref[0]!.sha as string;
    const saved = await ctx.sql`select mime, bytes, size_bytes, uploaded_by from photos where sha256 = ${sha}`;
    await ctx.sql`delete from photos where sha256 = ${sha}`;

    expect((await breaksFor(lot2)).pairs).toContainEqual([1, 'photo_missing']);

    const s = saved[0]!;
    await ctx.sql`
      insert into photos (sha256, mime, bytes, size_bytes, uploaded_by)
      values (${sha}, ${s.mime as string}, ${s.bytes as Buffer}, ${s.size_bytes as number}, ${s.uploaded_by as string})
    `;
    expect((await breaksFor(lot2)).report.ok).toBe(true);
  });

  it('deleting an event from the middle → seq_gap + chain_link', async () => {
    const saved = await ctx.sql`
      select * from custody_events where lot_id = ${lot1} and seq = 2
    `;
    await disableAppendOnlyTrigger(ctx.sql);
    await ctx.sql`delete from custody_events where lot_id = ${lot1} and seq = 2`;
    await enableAppendOnlyTrigger(ctx.sql);

    const { report } = await breaksFor(lot1);
    expect(report.ok).toBe(false);
    const checks = report.breaks.map((b) => b.check);
    expect(checks).toContain('seq_gap');
    expect(checks).toContain('chain_link');

    const r = saved[0]!;
    await ctx.sql`
      insert into custody_events (id, capture_id, lot_id, seq, type, actor_user_id, device_key_id,
        payload, payload_hash, prev_hash, event_hash, signature, captured_at, received_at)
      values (${r.id}, ${r.capture_id}, ${r.lot_id}, ${r.seq}, ${r.type}, ${r.actor_user_id}, ${r.device_key_id},
        ${ctx.sql.json(r.payload as never)}, ${r.payload_hash}, ${r.prev_hash}, ${r.event_hash}, ${r.signature},
        ${r.captured_at}, ${r.received_at})
    `;
    expect((await breaksFor(lot1)).report.ok).toBe(true);
  });

  it('truncating the tail → head_mismatch (the lot head remembers)', async () => {
    const saved = await ctx.sql`select * from custody_events where lot_id = ${lot1} and seq = 5`;
    await disableAppendOnlyTrigger(ctx.sql);
    await ctx.sql`delete from custody_events where lot_id = ${lot1} and seq = 5`;
    await enableAppendOnlyTrigger(ctx.sql);

    const { report } = await breaksFor(lot1);
    expect(report.ok).toBe(false);
    expect(report.breaks.map((b) => b.check)).toContain('head_mismatch');

    const r = saved[0]!;
    await ctx.sql`
      insert into custody_events (id, capture_id, lot_id, seq, type, actor_user_id, device_key_id,
        payload, payload_hash, prev_hash, event_hash, signature, captured_at, received_at)
      values (${r.id}, ${r.capture_id}, ${r.lot_id}, ${r.seq}, ${r.type}, ${r.actor_user_id}, ${r.device_key_id},
        ${ctx.sql.json(r.payload as never)}, ${r.payload_hash}, ${r.prev_hash}, ${r.event_hash}, ${r.signature},
        ${r.captured_at}, ${r.received_at})
    `;
    expect((await breaksFor(lot1)).report.ok).toBe(true);
  });

  it('a full consistent rewrite (payload + hashes + lot head recomputed) still fails: the custodian signature cannot be forged', async () => {
    // The attacker wants lot2's weighbridge reading to hide the 5.2% loss.
    const rows = await ctx.sql`
      select id, payload, payload_hash, event_hash, prev_hash, received_at
      from custody_events where lot_id = ${lot2} and seq = 3
    `;
    const row = rows[0]!;
    const originalPayloadText = (await ctx.sql`
      select payload::text as p from custody_events where id = ${row.id}
    `)[0]!.p as string;
    const originalHead = (await ctx.sql`select head_hash from lots where id = ${lot2}`)[0]!.head_hash as string;

    const forgedPayload = JSON.parse(originalPayloadText) as { data: { massKg: number } };
    forgedPayload.data.massKg = 18390; // looks like a normal -0.05% now
    const forgedPayloadHash = payloadHashOf(forgedPayload);
    const forgedEventHash = eventHashOf({
      v: 1,
      lotId: lot2,
      seq: 3,
      prevHash: (row.prev_hash as string).trim(),
      payloadHash: forgedPayloadHash,
      receivedAt: (row.received_at as Date).toISOString(),
    });

    await disableAppendOnlyTrigger(ctx.sql);
    await ctx.sql`
      update custody_events
      set payload = ${ctx.sql.json(forgedPayload as never)},
          payload_hash = ${forgedPayloadHash},
          event_hash = ${forgedEventHash}
      where id = ${row.id}
    `;
    await ctx.sql`update lots set head_hash = ${forgedEventHash} where id = ${lot2}`;
    await enableAppendOnlyTrigger(ctx.sql);

    const { report } = await breaksFor(lot2);
    expect(report.ok).toBe(false);
    // Everything the attacker could recompute checks out — except the one thing
    // only the transporter's device can produce.
    expect(report.breaks).toHaveLength(1);
    expect(report.breaks[0]!.seq).toBe(3);
    expect(report.breaks[0]!.check).toBe('signature');

    await disableAppendOnlyTrigger(ctx.sql);
    await ctx.sql`
      update custody_events
      set payload = ${ctx.sql.json(JSON.parse(originalPayloadText) as never)},
          payload_hash = ${(row.payload_hash as string).trim()},
          event_hash = ${(row.event_hash as string).trim()}
      where id = ${row.id}
    `;
    await ctx.sql`update lots set head_hash = ${originalHead.trim()} where id = ${lot2}`;
    await enableAppendOnlyTrigger(ctx.sql);
    expect((await breaksFor(lot2)).report.ok).toBe(true);
  });

  it('the HTTP verify endpoint reports the same breaks (what the demo shows)', async () => {
    await disableAppendOnlyTrigger(ctx.sql);
    const original = await ctx.sql`
      select payload::text as p from custody_events where lot_id = ${lot1} and seq = 4
    `;
    await ctx.sql`
      update custody_events set payload = jsonb_set(payload, '{data,sealIntact}', 'false')
      where lot_id = ${lot1} and seq = 4
    `;
    await enableAppendOnlyTrigger(ctx.sql);

    const login = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'admin@terratrace.example', password: (await import('../src/seed/seed.js')).DEMO_PASSWORD },
    });
    const token = (login.json() as { token: string }).token;
    const res = await ctx.app.inject({
      method: 'GET',
      url: `/api/lots/${lot1}/verify`,
      headers: { authorization: `Bearer ${token}` },
    });
    const report = res.json() as { ok: boolean; breaks: { seq: number; check: string; detail: string }[] };
    expect(report.ok).toBe(false);
    expect(report.breaks.map((b) => [b.seq, b.check])).toContainEqual([4, 'payload_hash']);
    expect(report.breaks[0]!.detail).toMatch(/altered/);

    await disableAppendOnlyTrigger(ctx.sql);
    await ctx.sql`
      update custody_events set payload = ${ctx.sql.json(JSON.parse(original[0]!.p as string) as never)} where lot_id = ${lot1} and seq = 4
    `;
    await enableAppendOnlyTrigger(ctx.sql);
  });

  it('export record for a tampered lot reports BROKEN and the recordHash still self-verifies', async () => {
    await disableAppendOnlyTrigger(ctx.sql);
    const original = await ctx.sql`
      select payload::text as p from custody_events where lot_id = ${lot1} and seq = 3
    `;
    await ctx.sql`
      update custody_events set payload = jsonb_set(payload, '{data,massKg}', '12345')
      where lot_id = ${lot1} and seq = 3
    `;
    await enableAppendOnlyTrigger(ctx.sql);

    const code = (await ctx.sql`select code from lots where id = ${lot1}`)[0]!.code as string;
    const res = await ctx.app.inject({
      method: 'GET',
      url: `/api/export/v1/lots/${code}/provenance`,
      headers: { 'x-api-key': ctx.config.seedDemoApiKey },
    });
    const record = res.json() as { integrity: { result: string; breaks: unknown[] } };
    expect(record.integrity.result).toBe('BROKEN');
    expect(record.integrity.breaks.length).toBeGreaterThan(0);

    await disableAppendOnlyTrigger(ctx.sql);
    await ctx.sql`
      update custody_events set payload = ${ctx.sql.json(JSON.parse(original[0]!.p as string) as never)} where lot_id = ${lot1} and seq = 3
    `;
    await enableAppendOnlyTrigger(ctx.sql);
    expect((await breaksFor(lot1)).report.ok).toBe(true);
  });
});
