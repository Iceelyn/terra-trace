import { describe, expect, it } from 'vitest';
import { GENESIS_HASH, eventHashOf, payloadHashOf } from './chain.js';
import { generateKeyPair, sha256Hex, signHashHex } from './crypto.js';
import type { EventPayload } from './events.js';
import { verifyLotChain, type VerifiableEvent, type VerifyInput } from './verify.js';

/** Build a small, fully valid two-actor chain entirely in memory. */
function buildFixture() {
  const lotId = '11111111-1111-4111-8111-111111111111';
  const siteId = '22222222-2222-4222-8222-222222222222';
  const producer = { id: '33333333-3333-4333-8333-333333333333', role: 'producer' };
  const transporter = { id: '44444444-4444-4444-8444-444444444444', role: 'transporter' };
  const producerKey = { id: '55555555-5555-4555-8555-555555555555', ...generateKeyPair() };
  const transporterKey = { id: '66666666-6666-4666-8666-666666666666', ...generateKeyPair() };

  const photoBytes = new TextEncoder().encode('fake-jpeg-bytes');
  const photoSha = sha256Hex(photoBytes);

  const payloads: EventPayload[] = [
    {
      v: 1,
      captureId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
      lot: { id: null, clientRef: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc' },
      type: 'ORIGIN',
      actor: { userId: producer.id, deviceKeyId: producerKey.id },
      capturedAt: '2026-07-01T08:00:00.000Z',
      siteId,
      gps: { lat: 43.61, lng: 106.32, accuracyM: 8 },
      photos: [{ sha256: photoSha, mime: 'image/jpeg' }],
      data: { mineral: 'copper_concentrate', massKg: 24800, assay: { cuPct: 26.4, moisturePct: 8.1 } },
    },
    {
      v: 1,
      captureId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2',
      lot: { id: lotId, clientRef: null },
      type: 'PICKUP',
      actor: { userId: transporter.id, deviceKeyId: transporterKey.id },
      capturedAt: '2026-07-01T11:30:00.000Z',
      siteId,
      gps: { lat: 43.6, lng: 106.33 },
      photos: [],
      data: { sealNumber: 'SL-0451' },
    },
    {
      v: 1,
      captureId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3',
      lot: { id: lotId, clientRef: null },
      type: 'WEIGHBRIDGE',
      actor: { userId: transporter.id, deviceKeyId: transporterKey.id },
      capturedAt: '2026-07-02T09:15:00.000Z',
      siteId,
      gps: { lat: 43.2, lng: 106.9 },
      photos: [],
      data: { massKg: 24650, ticketNumber: 'WB-1189' },
    },
  ];

  const keyFor = (p: EventPayload) => (p.actor.userId === producer.id ? producerKey : transporterKey);

  let prevHash = GENESIS_HASH;
  const events: VerifiableEvent[] = payloads.map((payload, i) => {
    const seq = i + 1;
    const payloadHash = payloadHashOf(payload);
    const receivedAt = `2026-07-0${i + 2}T12:00:00.000Z`;
    const eventHash = eventHashOf({ v: 1, lotId, seq, prevHash, payloadHash, receivedAt });
    const ev: VerifiableEvent = {
      id: `eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee${seq}`,
      captureId: payload.captureId,
      lotId,
      seq,
      type: payload.type,
      actorUserId: payload.actor.userId,
      deviceKeyId: payload.actor.deviceKeyId,
      payload: JSON.parse(JSON.stringify(payload)),
      payloadHash,
      prevHash,
      eventHash,
      signature: signHashHex(payloadHash, keyFor(payload).privateKey),
      receivedAt,
    };
    prevHash = eventHash;
    return ev;
  });

  const input: VerifyInput = {
    lotId,
    lotHeadHash: events[events.length - 1]!.eventHash,
    events,
    keys: new Map([
      [producerKey.id, { id: producerKey.id, userId: producer.id, publicKey: producerKey.publicKey }],
      [transporterKey.id, { id: transporterKey.id, userId: transporter.id, publicKey: transporterKey.publicKey }],
    ]),
    actors: new Map([
      [producer.id, producer],
      [transporter.id, transporter],
    ]),
    photoDigests: new Map([[photoSha, photoSha]]),
  };
  return { input, photoSha };
}

const clone = (i: VerifyInput): VerifyInput => ({
  ...i,
  events: i.events.map((e) => ({ ...e, payload: JSON.parse(JSON.stringify(e.payload)) })),
  keys: new Map(i.keys),
  actors: new Map(i.actors),
  photoDigests: new Map(i.photoDigests),
});

describe('verifyLotChain', () => {
  it('passes a sound chain', () => {
    const { input } = buildFixture();
    const report = verifyLotChain(input);
    expect(report.breaks).toEqual([]);
    expect(report.ok).toBe(true);
    expect(report.checkedEvents).toBe(3);
  });

  it('catches payload mutation (mass edited in place) at the exact seq', () => {
    const { input } = buildFixture();
    const t = clone(input);
    (t.events[2]!.payload as { data: { massKg: number } }).data.massKg = 26000;
    const report = verifyLotChain(t);
    expect(report.ok).toBe(false);
    expect(report.breaks.map((b) => [b.seq, b.check])).toContainEqual([3, 'payload_hash']);
  });

  it('catches a re-hashed payload whose signature no longer verifies', () => {
    const { input } = buildFixture();
    const t = clone(input);
    const ev = t.events[2]!;
    (ev.payload as { data: { massKg: number } }).data.massKg = 26000;
    ev.payloadHash = payloadHashOf(ev.payload); // attacker recomputes the hash…
    const report = verifyLotChain(t);
    // …but cannot forge the custodian signature, and the chain hash breaks too.
    const checks = report.breaks.filter((b) => b.seq === 3).map((b) => b.check);
    expect(checks).toContain('signature');
    expect(checks).toContain('event_hash');
  });

  it('catches photo replacement and photo deletion', () => {
    const { input, photoSha } = buildFixture();
    const swapped = clone(input);
    swapped.photoDigests.set(photoSha, sha256Hex('different-bytes'));
    expect(verifyLotChain(swapped).breaks.map((b) => [b.seq, b.check])).toContainEqual([1, 'photo_hash']);

    const missing = clone(input);
    missing.photoDigests.set(photoSha, null);
    expect(verifyLotChain(missing).breaks.map((b) => [b.seq, b.check])).toContainEqual([1, 'photo_missing']);
  });

  it('catches a deleted event (chain link + seq gap)', () => {
    const { input } = buildFixture();
    const t = clone(input);
    t.events.splice(1, 1);
    const checks = verifyLotChain(t).breaks.map((b) => b.check);
    expect(checks).toContain('seq_gap');
    expect(checks).toContain('chain_link');
  });

  it('catches truncation of the tail via head_mismatch', () => {
    const { input } = buildFixture();
    const t = clone(input);
    t.events.pop();
    const checks = verifyLotChain(t).breaks.map((b) => b.check);
    expect(checks).toContain('head_mismatch');
  });

  it('catches an event signed by a key not belonging to the actor', () => {
    const { input } = buildFixture();
    const t = clone(input);
    const ev = t.events[1]!;
    const key = t.keys.get(ev.deviceKeyId)!;
    t.keys.set(ev.deviceKeyId, { ...key, userId: '99999999-9999-4999-8999-999999999999' });
    expect(verifyLotChain(t).breaks.map((b) => [b.seq, b.check])).toContainEqual([2, 'key_binding']);
  });

  it('catches a role violation (actor demoted/never allowed)', () => {
    const { input } = buildFixture();
    const t = clone(input);
    const producerId = t.events[0]!.actorUserId;
    t.actors.set(producerId, { id: producerId, role: 'transporter' });
    expect(verifyLotChain(t).breaks.map((b) => [b.seq, b.check])).toContainEqual([1, 'role']);
  });

  it('flags an empty chain and a null head', () => {
    const { input } = buildFixture();
    const t = clone(input);
    t.events = [];
    t.lotHeadHash = null;
    const report = verifyLotChain(t);
    expect(report.ok).toBe(false);
    expect(report.breaks.map((b) => b.check)).toContain('empty_chain');
  });
});
