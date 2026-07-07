import { sha256Hex, verifyRecordHash } from '@terratrace/shared';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEMO_PASSWORD } from '../src/seed/seed.js';
import {
  auth,
  login,
  loginWithDevice,
  setupTestContext,
  signedEnvelope,
  type TestContext,
  type TestDevice,
} from './helpers.js';

const PRODUCER = 'bataa@kharmagtai-mining.mn';
const TRANSPORTER = 'saruul@gobitrans.mn';
const VERIFIER = 'oyunaa@customs.gov.mn';
const ADMIN = 'admin@terratrace.example';

let ctx: TestContext;
let producerDev: TestDevice;
let transporterDev: TestDevice;
let lots: { id: string; code: string; status: string; criticalFlags: number }[];
let mineSiteId: string;
let weighbridgeSiteId: string;

beforeAll(async () => {
  ctx = await setupTestContext();
  producerDev = await loginWithDevice(ctx.app, PRODUCER, DEMO_PASSWORD);
  transporterDev = await loginWithDevice(ctx.app, TRANSPORTER, DEMO_PASSWORD);
  const res = await ctx.app.inject({ method: 'GET', url: '/api/lots', headers: auth(producerDev.token) });
  lots = (res.json() as typeof lots).sort((a, b) => a.code.localeCompare(b.code));
  const sites = await ctx.app.inject({ method: 'GET', url: '/api/sites', headers: auth(producerDev.token) });
  const siteList = sites.json() as { id: string; kind: string }[];
  mineSiteId = siteList.find((s) => s.kind === 'mine')!.id;
  weighbridgeSiteId = siteList.find((s) => s.kind === 'weighbridge')!.id;
});

afterAll(async () => {
  await ctx.app.close();
  await ctx.sql.end();
});

describe('auth & rbac', () => {
  it('rejects bad credentials and missing tokens', async () => {
    const bad = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: PRODUCER, password: 'wrong' },
    });
    expect(bad.statusCode).toBe(401);
    const noToken = await ctx.app.inject({ method: 'GET', url: '/api/lots' });
    expect(noToken.statusCode).toBe(401);
  });

  it('gates admin endpoints by role', async () => {
    const asProducer = await ctx.app.inject({
      method: 'GET',
      url: '/api/admin/users',
      headers: auth(producerDev.token),
    });
    expect(asProducer.statusCode).toBe(403);

    const adminToken = await login(ctx.app, ADMIN, DEMO_PASSWORD);
    const asAdmin = await ctx.app.inject({ method: 'GET', url: '/api/admin/users', headers: auth(adminToken) });
    expect(asAdmin.statusCode).toBe(200);
    expect((asAdmin.json() as unknown[]).length).toBe(4);
  });
});

describe('seeded corridor data', () => {
  it('has the clean lot cleared and the discrepancy lot flagged', () => {
    expect(lots).toHaveLength(2);
    expect(lots[0]!.status).toBe('cleared');
    expect(lots[0]!.criticalFlags).toBe(0);
    expect(lots[1]!.status).toBe('in_transit');
    expect(lots[1]!.criticalFlags).toBeGreaterThanOrEqual(1);
  });

  it('lot 1 has the full mine→border chain and verifies clean', async () => {
    const detail = await ctx.app.inject({
      method: 'GET',
      url: `/api/lots/${lots[0]!.id}`,
      headers: auth(producerDev.token),
    });
    const d = detail.json() as { events: { type: string; photos: unknown[] }[] };
    expect(d.events.map((e) => e.type)).toEqual([
      'ORIGIN',
      'PICKUP',
      'WEIGHBRIDGE',
      'DELIVERY',
      'BORDER_INSPECTION',
    ]);
    expect(d.events[0]!.photos).toHaveLength(2);

    const verify = await ctx.app.inject({
      method: 'GET',
      url: `/api/lots/${lots[0]!.id}/verify`,
      headers: auth(producerDev.token),
    });
    const report = verify.json() as { ok: boolean; checkedEvents: number };
    expect(report.ok).toBe(true);
    expect(report.checkedEvents).toBe(5);
  });

  it('lot 2 carries a MASS_VARIANCE flag with the computed delta, chain still intact', async () => {
    const detail = await ctx.app.inject({
      method: 'GET',
      url: `/api/lots/${lots[1]!.id}`,
      headers: auth(producerDev.token),
    });
    const d = detail.json() as { flags: { type: string; severity: string; detail: { deltaPct: number } }[] };
    const flag = d.flags.find((f) => f.type === 'MASS_VARIANCE');
    expect(flag).toBeDefined();
    expect(flag!.severity).toBe('critical');
    expect(flag!.detail.deltaPct).toBeLessThan(-2);

    const verify = await ctx.app.inject({
      method: 'GET',
      url: `/api/lots/${lots[1]!.id}/verify`,
      headers: auth(producerDev.token),
    });
    expect((verify.json() as { ok: boolean }).ok).toBe(true);
  });
});

describe('capture flow', () => {
  const clientLotRef = randomUUID();
  let newLotId: string;

  it('creates a lot from an offline-style ORIGIN capture (clientRef only)', async () => {
    const envelope = signedEnvelope(producerDev, {
      type: 'ORIGIN',
      lot: { id: null, clientRef: clientLotRef },
      siteId: mineSiteId,
      capturedAt: new Date().toISOString(),
      gps: { lat: 43.61, lng: 106.32, accuracyM: 10 },
      photos: [],
      data: { mineral: 'copper_concentrate', massKg: 20000, assay: { cuPct: 24.8, moisturePct: 9.0 } },
    });
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/events',
      headers: auth(producerDev.token),
      payload: envelope,
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { lotId: string; seq: number; lotCode: string; deduplicated: boolean };
    expect(body.seq).toBe(1);
    expect(body.lotCode).toMatch(/^CU-\d{4}-\d{4}$/);
    newLotId = body.lotId;
  });

  it('resolves later offline captures by clientRef and flags a big mass variance', async () => {
    const envelope = signedEnvelope(transporterDev, {
      type: 'WEIGHBRIDGE',
      lot: { id: null, clientRef: clientLotRef },
      siteId: weighbridgeSiteId,
      capturedAt: new Date().toISOString(),
      gps: null,
      photos: [],
      data: { massKg: 17000 }, // -15% vs 20000
    });
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/events',
      headers: auth(transporterDev.token),
      payload: envelope,
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { seq: number; flags: { type: string }[] };
    expect(body.seq).toBe(2);
    expect(body.flags.map((f) => f.type)).toContain('MASS_VARIANCE');

    // Replaying the identical envelope must not duplicate the chain entry.
    const replay = await ctx.app.inject({
      method: 'POST',
      url: '/api/events',
      headers: auth(transporterDev.token),
      payload: envelope,
    });
    expect(replay.statusCode).toBe(200);
    const replayed = replay.json() as { seq: number; deduplicated: boolean };
    expect(replayed.deduplicated).toBe(true);
    expect(replayed.seq).toBe(2);

    const verify = await ctx.app.inject({
      method: 'GET',
      url: `/api/lots/${newLotId}/verify`,
      headers: auth(producerDev.token),
    });
    expect((verify.json() as { ok: boolean; checkedEvents: number }).checkedEvents).toBe(2);
    expect((verify.json() as { ok: boolean }).ok).toBe(true);
  });

  it('enforces capture RBAC: producer cannot author WEIGHBRIDGE', async () => {
    const envelope = signedEnvelope(producerDev, {
      type: 'WEIGHBRIDGE',
      lot: { id: newLotId, clientRef: null },
      siteId: weighbridgeSiteId,
      capturedAt: new Date().toISOString(),
      gps: null,
      photos: [],
      data: { massKg: 17000 },
    });
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/events',
      headers: auth(producerDev.token),
      payload: envelope,
    });
    expect(res.statusCode).toBe(403);
    expect((res.json() as { error: string }).error).toBe('role_forbidden');
  });

  it('rejects a forged signature and a mismatched payload hash', async () => {
    const good = signedEnvelope(transporterDev, {
      type: 'WEIGHBRIDGE',
      lot: { id: newLotId, clientRef: null },
      siteId: weighbridgeSiteId,
      capturedAt: new Date().toISOString(),
      gps: null,
      photos: [],
      data: { massKg: 16990 },
    });

    const forged = { ...good, signature: good.signature.replace(/^../, good.signature.startsWith('00') ? '11' : '00') };
    const res1 = await ctx.app.inject({
      method: 'POST',
      url: '/api/events',
      headers: auth(transporterDev.token),
      payload: forged,
    });
    expect(res1.statusCode).toBe(400);
    expect((res1.json() as { error: string }).error).toBe('bad_signature');

    const mismatched = { ...good, payloadHash: sha256Hex('other') };
    const res2 = await ctx.app.inject({
      method: 'POST',
      url: '/api/events',
      headers: auth(transporterDev.token),
      payload: mismatched,
    });
    expect(res2.statusCode).toBe(400);
    expect((res2.json() as { error: string }).error).toBe('payload_hash_mismatch');
  });

  it("rejects signing with another user's device key", async () => {
    const envelope = signedEnvelope(
      { ...transporterDev, deviceKeyId: producerDev.deviceKeyId, privateKey: producerDev.privateKey },
      {
        type: 'WEIGHBRIDGE',
        lot: { id: newLotId, clientRef: null },
        siteId: weighbridgeSiteId,
        capturedAt: new Date().toISOString(),
        gps: null,
        photos: [],
        data: { massKg: 16990 },
      },
    );
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/events',
      headers: auth(transporterDev.token),
      payload: envelope,
    });
    expect(res.statusCode).toBe(403);
    expect((res.json() as { error: string }).error).toBe('device_key_owner');
  });

  it('handles content-addressed photo upload: hash check, dedup, ingest precondition', async () => {
    const bytes = Buffer.from('not-really-a-jpeg-but-bytes-are-bytes');
    const sha = sha256Hex(new Uint8Array(bytes));

    const wrongUrl = await ctx.app.inject({
      method: 'PUT',
      url: `/api/photos/${'0'.repeat(64)}`,
      headers: { ...auth(transporterDev.token), 'content-type': 'image/jpeg' },
      payload: bytes,
    });
    expect(wrongUrl.statusCode).toBe(400);

    const eventWithMissingPhoto = signedEnvelope(transporterDev, {
      type: 'WEIGHBRIDGE',
      lot: { id: newLotId, clientRef: null },
      siteId: weighbridgeSiteId,
      capturedAt: new Date().toISOString(),
      gps: null,
      photos: [{ sha256: sha, mime: 'image/jpeg' }],
      data: { massKg: 16985 },
    });
    const notYet = await ctx.app.inject({
      method: 'POST',
      url: '/api/events',
      headers: auth(transporterDev.token),
      payload: eventWithMissingPhoto,
    });
    expect(notYet.statusCode).toBe(409);

    const ok = await ctx.app.inject({
      method: 'PUT',
      url: `/api/photos/${sha}`,
      headers: { ...auth(transporterDev.token), 'content-type': 'image/jpeg' },
      payload: bytes,
    });
    expect(ok.statusCode).toBe(200);
    expect((ok.json() as { deduplicated: boolean }).deduplicated).toBe(false);

    const again = await ctx.app.inject({
      method: 'PUT',
      url: `/api/photos/${sha}`,
      headers: { ...auth(transporterDev.token), 'content-type': 'image/jpeg' },
      payload: bytes,
    });
    expect((again.json() as { deduplicated: boolean }).deduplicated).toBe(true);

    const nowOk = await ctx.app.inject({
      method: 'POST',
      url: '/api/events',
      headers: auth(transporterDev.token),
      payload: eventWithMissingPhoto,
    });
    expect(nowOk.statusCode).toBe(200);
  });
});

describe('downstream export API', () => {
  it('refuses without a key and with a wrong key', async () => {
    const none = await ctx.app.inject({ method: 'GET', url: '/api/export/v1/lots' });
    expect(none.statusCode).toBe(401);
    const wrong = await ctx.app.inject({
      method: 'GET',
      url: '/api/export/v1/lots',
      headers: { 'x-api-key': 'tt_live_nope' },
    });
    expect(wrong.statusCode).toBe(403);
  });

  it('returns a standardized, hash-stamped record that re-verifies offline', async () => {
    const key = ctx.config.seedDemoApiKey;
    const list = await ctx.app.inject({ method: 'GET', url: '/api/export/v1/lots', headers: { 'x-api-key': key } });
    expect(list.statusCode).toBe(200);
    const codes = (list.json() as { code: string }[]).map((l) => l.code);
    expect(codes.length).toBeGreaterThanOrEqual(2);

    const res = await ctx.app.inject({
      method: 'GET',
      url: `/api/export/v1/lots/${lots[0]!.code}/provenance`,
      headers: { 'x-api-key': key },
    });
    expect(res.statusCode).toBe(200);
    const record = res.json() as Record<string, unknown>;
    expect(record.schema).toBe('terratrace.provenance/1.0');
    expect((record.custodyChain as unknown[]).length).toBe(5);
    expect((record.integrity as { result: string }).result).toBe('VALID');
    expect((record.dueDiligence as { iso22095: { model: string } }).iso22095.model).toBe('identity_preserved');
    // The recipient-side check the mock passport performs:
    expect(verifyRecordHash(record).ok).toBe(true);

    const missing = await ctx.app.inject({
      method: 'GET',
      url: '/api/export/v1/lots/CU-1999-9999/provenance',
      headers: { 'x-api-key': key },
    });
    expect(missing.statusCode).toBe(404);
  });
});

describe('shareable certificates', () => {
  it('issues a share link (role-gated) and serves the public certificate', async () => {
    const forbidden = await ctx.app.inject({
      method: 'POST',
      url: `/api/lots/${lots[0]!.id}/certificate`,
      headers: auth(transporterDev.token),
    });
    expect(forbidden.statusCode).toBe(403);

    const created = await ctx.app.inject({
      method: 'POST',
      url: `/api/lots/${lots[0]!.id}/certificate`,
      headers: auth(producerDev.token),
    });
    expect(created.statusCode).toBe(200);
    const { token } = created.json() as { token: string };

    const cert = await ctx.app.inject({ method: 'GET', url: `/api/public/certificates/${token}` });
    expect(cert.statusCode).toBe(200);
    const body = cert.json() as {
      lot: { code: string };
      verification: { ok: boolean };
      events: { photos: { sha256: string }[] }[];
    };
    expect(body.lot.code).toBe(lots[0]!.code);
    expect(body.verification.ok).toBe(true);

    const photoSha = body.events[0]!.photos[0]!.sha256;
    const photo = await ctx.app.inject({ method: 'GET', url: `/api/public/certificates/${token}/photos/${photoSha}` });
    expect(photo.statusCode).toBe(200);
    expect(photo.headers['content-type']).toContain('image/');

    const bogus = await ctx.app.inject({ method: 'GET', url: '/api/public/certificates/nope-nope' });
    expect(bogus.statusCode).toBe(404);
  });
});

describe('openapi', () => {
  it('serves the generated spec', async () => {
    const res = await ctx.app.inject({ method: 'GET', url: '/openapi.json' });
    expect(res.statusCode).toBe(200);
    const spec = res.json() as { openapi: string; paths: Record<string, unknown> };
    expect(spec.openapi).toMatch(/^3\./);
    expect(Object.keys(spec.paths)).toEqual(
      expect.arrayContaining(['/api/events', '/api/lots/{id}/verify', '/api/export/v1/lots/{code}/provenance']),
    );
  });
});

describe('terminal status stickiness', () => {
  it('a late event on a cleared lot is recorded and flagged, but does not reopen the lot', async () => {
    const envelope = signedEnvelope(transporterDev, {
      type: 'WEIGHBRIDGE',
      lot: { id: lots[0]!.id, clientRef: null },
      siteId: weighbridgeSiteId,
      capturedAt: new Date().toISOString(),
      gps: null,
      photos: [],
      data: { massKg: 24620 },
    });
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/events',
      headers: auth(transporterDev.token),
      payload: envelope,
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { flags: { type: string }[] };
    expect(body.flags.map((f) => f.type)).toContain('EVENT_AFTER_CLEARANCE');

    const detail = await ctx.app.inject({
      method: 'GET',
      url: `/api/lots/${lots[0]!.id}`,
      headers: auth(producerDev.token),
    });
    expect((detail.json() as { lot: { status: string } }).lot.status).toBe('cleared');

    const verify = await ctx.app.inject({
      method: 'GET',
      url: `/api/lots/${lots[0]!.id}/verify`,
      headers: auth(producerDev.token),
    });
    expect((verify.json() as { ok: boolean }).ok).toBe(true);
  });
});
