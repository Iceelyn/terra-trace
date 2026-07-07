import { randomUUID } from 'node:crypto';
import {
  eventEnvelopeSchema,
  generateKeyPair,
  payloadHashOf,
  sha256Hex,
  signHashHex,
  type EventPayload,
  type Role,
} from '@terratrace/shared';
import type { Config } from '../config.js';
import type { Sql } from '../db/client.js';
import { ingestEvent } from '../ingest.js';
import { hashPassword } from '../passwords.js';
import { generatePhotoPng, type PhotoTheme } from './photoGen.js';

export const DEMO_PASSWORD = 'TerraDemo!2026';

const USERS: { email: string; name: string; role: Role }[] = [
  { email: 'bataa@kharmagtai-mining.mn', name: 'Bataa Erdene', role: 'producer' },
  { email: 'saruul@gobitrans.mn', name: 'Saruul Gantulga', role: 'transporter' },
  { email: 'oyunaa@customs.gov.mn', name: 'Oyunaa Tsend', role: 'verifier' },
  { email: 'admin@terratrace.example', name: 'TerraTrace Admin', role: 'admin' },
];

const SITES = [
  { name: 'Kharmagtai South Mine', kind: 'mine', country: 'MN', lat: 43.6121, lng: 106.3184 },
  { name: 'Undurshil Weighbridge', kind: 'weighbridge', country: 'MN', lat: 43.0512, 'lng': 107.1027 },
  { name: 'Gashuunsukhait Border Terminal', kind: 'border', country: 'MN', lat: 42.4418, lng: 107.3521 },
] as const;

interface SeedActor {
  id: string;
  role: Role;
  deviceKeyId: string;
  privateKey: string;
}

export async function seed(sql: Sql, config: Config, log: (msg: string) => void): Promise<void> {
  // Users + sites are idempotent upserts; lot history is seeded once.
  const userIds = new Map<string, string>();
  for (const u of USERS) {
    const rows = await sql`
      insert into users (email, name, role, password_hash)
      values (${u.email}, ${u.name}, ${u.role}, ${hashPassword(DEMO_PASSWORD)})
      on conflict (email) do update set name = excluded.name
      returning id
    `;
    userIds.set(u.role, rows[0]!.id as string);
  }

  const siteIds = new Map<string, string>();
  for (const s of SITES) {
    const existing = await sql`select id from sites where name = ${s.name}`;
    const row =
      existing[0] ??
      (
        await sql`insert into sites (name, kind, country, lat, lng)
                  values (${s.name}, ${s.kind}, ${s.country}, ${s.lat}, ${s.lng}) returning id`
      )[0];
    siteIds.set(s.kind, row!.id as string);
  }

  await sql`
    insert into api_keys (name, key_hash) values ('mock-passport (demo)', ${sha256Hex(config.seedDemoApiKey)})
    on conflict (key_hash) do nothing
  `;

  const already = await sql`select 1 from lots limit 1`;
  if (already.length > 0) {
    log('seed: lots already present, skipping history creation');
    printCredentials(config, log);
    return;
  }

  // Seed device keys: generated here, private halves discarded after signing —
  // exactly like a real field device, history is signed at "capture" time.
  const actors = new Map<Role, SeedActor>();
  for (const role of ['producer', 'transporter', 'verifier'] as Role[]) {
    const kp = generateKeyPair();
    const rows = await sql`
      insert into device_keys (user_id, public_key, label)
      values (${userIds.get(role)!}, ${kp.publicKey}, 'seed field device')
      returning id
    `;
    actors.set(role, {
      id: userIds.get(role)!,
      role,
      deviceKeyId: rows[0]!.id as string,
      privateKey: kp.privateKey,
    });
  }

  const uploadPhoto = async (theme: PhotoTheme, seedNum: number): Promise<{ sha256: string; mime: 'image/png' }> => {
    const png = generatePhotoPng(theme, seedNum);
    const sha = sha256Hex(new Uint8Array(png));
    await sql`
      insert into photos (sha256, mime, bytes, size_bytes, uploaded_by)
      values (${sha}, 'image/png', ${png}, ${png.length}, ${userIds.get('producer')!})
      on conflict (sha256) do nothing
    `;
    return { sha256: sha, mime: 'image/png' };
  };

  const daysAgo = (d: number, hh: number, mm: number): Date => {
    const t = new Date();
    t.setUTCDate(t.getUTCDate() - d);
    t.setUTCHours(hh, mm, Math.floor(Math.random() * 50), 0);
    return t;
  };

  const capture = async (
    actor: SeedActor,
    payloadBase: Omit<EventPayload, 'v' | 'captureId' | 'actor' | 'capturedAt'>,
    capturedAt: Date,
    receivedAt: Date,
  ) => {
    const payload = eventEnvelopeSchema.shape.payload.parse({
      v: 1,
      captureId: randomUUID(),
      actor: { userId: actor.id, deviceKeyId: actor.deviceKeyId },
      ...payloadBase,
      capturedAt: capturedAt.toISOString(),
    });
    const payloadHash = payloadHashOf(payload);
    const signature = signHashHex(payloadHash, actor.privateKey);
    return ingestEvent(
      sql,
      { payload, payloadHash, signature },
      { id: actor.id, role: actor.role },
      { receivedAtOverride: receivedAt },
    );
  };

  const producer = actors.get('producer')!;
  const transporter = actors.get('transporter')!;
  const verifier = actors.get('verifier')!;
  const mine = siteIds.get('mine')!;
  const weighbridge = siteIds.get('weighbridge')!;
  const border = siteIds.get('border')!;
  const jitter = () => (Math.random() - 0.5) * 0.002;

  // ---- Lot 1: clean mine→border chain, one realistic in-tolerance variance ----
  const orePhoto1 = await uploadPhoto('ore', 101);
  const orePhoto2 = await uploadPhoto('ore', 102);
  const borderPhoto1 = await uploadPhoto('border', 103);
  const lot1Ref = randomUUID();

  // Captured at the mine at 08:12, synced when the device got signal at 14:03 —
  // the offline gap is part of the story the timestamps tell.
  const origin1 = await capture(
    producer,
    {
      type: 'ORIGIN',
      lot: { id: null, clientRef: lot1Ref },
      siteId: mine,
      gps: { lat: 43.6121 + jitter(), lng: 106.3184 + jitter(), accuracyM: 6 },
      photos: [orePhoto1, orePhoto2],
      data: {
        mineral: 'copper_concentrate',
        massKg: 24800,
        assay: { cuPct: 26.4, moisturePct: 8.1 },
        notes: 'Stockpile bay 3, batch KH-S3-118. Loaded on belt scale.',
      },
    },
    daysAgo(6, 8, 12),
    daysAgo(6, 14, 3),
  );
  const lot1 = origin1.lotId;
  log(`seed: created lot ${origin1.lotCode}`);

  await capture(
    transporter,
    {
      type: 'PICKUP',
      lot: { id: lot1, clientRef: null },
      siteId: mine,
      gps: { lat: 43.6119 + jitter(), lng: 106.3187 + jitter(), accuracyM: 9 },
      photos: [],
      data: { sealNumber: 'SL-0451', vehicleId: 'UB 3477 TRA', notes: 'Container sealed at loading bay.' },
    },
    daysAgo(5, 9, 40),
    daysAgo(5, 15, 22),
  );

  await capture(
    transporter,
    {
      type: 'WEIGHBRIDGE',
      lot: { id: lot1, clientRef: null },
      siteId: weighbridge,
      gps: { lat: 43.0512 + jitter(), lng: 107.1027 + jitter(), accuracyM: 4 },
      photos: [],
      // -0.6% vs origin: normal moisture loss + scale tolerance, no flag.
      data: { massKg: 24650, ticketNumber: 'WB-1189' },
    },
    daysAgo(4, 11, 5),
    daysAgo(4, 11, 6),
  );

  await capture(
    transporter,
    {
      type: 'DELIVERY',
      lot: { id: lot1, clientRef: null },
      siteId: border,
      gps: { lat: 42.4418 + jitter(), lng: 107.3521 + jitter(), accuracyM: 7 },
      photos: [],
      data: { sealNumber: 'SL-0451', sealIntact: true, notes: 'Handed over to bonded yard.' },
    },
    daysAgo(3, 16, 45),
    daysAgo(3, 16, 47),
  );

  await capture(
    verifier,
    {
      type: 'BORDER_INSPECTION',
      lot: { id: lot1, clientRef: null },
      siteId: border,
      gps: { lat: 42.4420 + jitter(), lng: 107.3519 + jitter(), accuracyM: 5 },
      photos: [borderPhoto1],
      data: { massKg: 24645, sealIntact: true, disposition: 'cleared', notes: 'Docs OK. Assay certificate matches.' },
    },
    daysAgo(2, 10, 30),
    daysAgo(2, 10, 31),
  );

  // ---- Lot 2: -5.2% at the weighbridge → automatic MASS_VARIANCE flag ----
  const orePhoto3 = await uploadPhoto('ore', 201);
  const lot2Ref = randomUUID();
  const origin2 = await capture(
    producer,
    {
      type: 'ORIGIN',
      lot: { id: null, clientRef: lot2Ref },
      siteId: mine,
      gps: { lat: 43.6124 + jitter(), lng: 106.3181 + jitter(), accuracyM: 8 },
      photos: [orePhoto3],
      data: {
        mineral: 'copper_concentrate',
        massKg: 18400,
        assay: { cuPct: 25.1, moisturePct: 8.9 },
        notes: 'Stockpile bay 1, batch KH-S1-119.',
      },
    },
    daysAgo(2, 7, 55),
    daysAgo(2, 13, 40),
  );
  const lot2 = origin2.lotId;
  log(`seed: created lot ${origin2.lotCode}`);

  await capture(
    transporter,
    {
      type: 'PICKUP',
      lot: { id: lot2, clientRef: null },
      siteId: mine,
      gps: { lat: 43.6120 + jitter(), lng: 106.3185 + jitter(), accuracyM: 11 },
      photos: [],
      data: { sealNumber: 'SL-0463', vehicleId: 'UB 5921 TRA' },
    },
    daysAgo(1, 10, 15),
    daysAgo(1, 14, 2),
  );

  const wb2 = await capture(
    transporter,
    {
      type: 'WEIGHBRIDGE',
      lot: { id: lot2, clientRef: null },
      siteId: weighbridge,
      gps: { lat: 43.0510 + jitter(), lng: 107.1030 + jitter(), accuracyM: 5 },
      photos: [],
      // -5.2% vs origin — beyond the 2% tolerance, triggers a critical flag.
      data: { massKg: 17443, ticketNumber: 'WB-1204', notes: 'Driver reports no stops.' },
    },
    daysAgo(0, 9, 20),
    daysAgo(0, 9, 21),
  );
  log(`seed: lot ${origin2.lotCode} weighbridge variance flags: ${wb2.flags.map((f) => f.type).join(', ') || 'none (unexpected!)'}`);

  // A ready-made share link so the certificate demo is one click.
  await sql`
    insert into share_links (token, lot_id, created_by)
    values ('demo-cu-0001', ${lot1}, ${userIds.get('producer')!})
    on conflict (token) do nothing
  `;

  printCredentials(config, log);
}

function printCredentials(config: Config, log: (msg: string) => void): void {
  log('');
  log('════════════════════════════════════════════════════════════════');
  log('  TerraTrace demo credentials');
  log('════════════════════════════════════════════════════════════════');
  log(`  Web app ..................... ${config.publicBaseUrl}`);
  log(`  API docs .................... ${config.publicBaseUrl}/docs`);
  log('');
  for (const u of USERS) {
    log(`  ${u.role.padEnd(12)} ${u.email.padEnd(32)} password: ${DEMO_PASSWORD}`);
  }
  log('');
  log(`  Downstream export API key ... ${config.seedDemoApiKey}`);
  log(`     curl -H "X-API-Key: ${config.seedDemoApiKey}" ${config.publicBaseUrl}/api/export/v1/lots`);
  log(`  Demo certificate ............ ${config.publicBaseUrl}/c/demo-cu-0001`);
  log(`  Mock passport platform ...... http://localhost:4100`);
  log('════════════════════════════════════════════════════════════════');
}
