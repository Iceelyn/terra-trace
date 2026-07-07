import { EXPORT_SCHEMA_ID, stampRecordHash, type VerifyReport } from '@terratrace/shared';
import type { Sql } from './db/client.js';
import { verifyLot } from './verifyLot.js';

/**
 * Build the standardized provenance record for downstream passport platforms.
 * Field semantics and regulatory mapping: docs/standards-mapping.md. The record
 * is stamped with recordHash = SHA-256(canonical(record)) so recipients can
 * re-verify integrity offline (see packages/shared/src/export.ts).
 */
export async function buildProvenanceRecord(
  sql: Sql,
  lotCode: string,
): Promise<Record<string, unknown> | null> {
  const lots = await sql`
    select l.id, l.code, l.mineral, l.status, l.head_hash, l.created_at,
           s.name as site_name, s.country, s.lat, s.lng, s.kind
    from lots l join sites s on s.id = l.mine_site_id
    where l.code = ${lotCode}
  `;
  const lot = lots[0];
  if (!lot) return null;
  const lotId = lot.id as string;

  const events = await sql`
    select e.seq, e.type, e.payload, e.payload_hash, e.prev_hash, e.event_hash,
           e.signature, e.captured_at, e.received_at,
           u.name as actor_name, u.role as actor_role,
           k.public_key,
           s.name as site_name, s.kind as site_kind, s.country as site_country
    from custody_events e
    join users u on u.id = e.actor_user_id
    join device_keys k on k.id = e.device_key_id
    join sites s on s.id = (e.payload ->> 'siteId')::uuid
    where e.lot_id = ${lotId} order by e.seq asc
  `;

  const flags = await sql`
    select f.type, f.severity, f.detail, f.created_at, e.seq as event_seq
    from flags f left join custody_events e on e.id = f.event_id
    where f.lot_id = ${lotId} order by f.created_at asc
  `;

  const verification = (await verifyLot(sql, lotId)) as VerifyReport;

  const massTrail = events
    .filter((e) => (e.payload as { data?: { massKg?: number } }).data?.massKg !== undefined)
    .map((e) => ({
      seq: Number(e.seq),
      type: e.type as string,
      massKg: (e.payload as { data: { massKg: number } }).data.massKg,
      capturedAt: e.payload ? (e.payload as { capturedAt: string }).capturedAt : null,
    }));
  const originEvent = events.find((e) => e.type === 'ORIGIN');
  const originPayload = originEvent?.payload as
    | { data: { massKg: number; assay: { cuPct: number; moisturePct: number } }; capturedAt: string; gps: unknown }
    | undefined;

  const record: Record<string, unknown> = {
    schema: EXPORT_SCHEMA_ID,
    generatedAt: new Date().toISOString(),
    generator: 'TerraTrace MVP',
    lot: {
      code: lot.code as string,
      mineral: lot.mineral as string,
      hsCode: '2603.00',
      status: lot.status as string,
      createdAt: (lot.created_at as Date).toISOString(),
      currentMassKg: massTrail.length > 0 ? massTrail[massTrail.length - 1]!.massKg : null,
    },
    origin: {
      site: {
        name: lot.site_name as string,
        kind: lot.kind as string,
        country: lot.country as string,
        lat: lot.lat as number,
        lng: lot.lng as number,
      },
      capturedAt: originPayload?.capturedAt ?? null,
      gps: originPayload?.gps ?? null,
      initialMassKg: originPayload?.data.massKg ?? null,
      assay: originPayload?.data.assay ?? null,
    },
    massTrailKg: massTrail,
    custodyChain: events.map((e) => {
      const p = e.payload as {
        captureId: string;
        capturedAt: string;
        gps: unknown;
        data: Record<string, unknown>;
        photos: { sha256: string; mime: string }[];
        actor: { deviceKeyId: string };
      };
      return {
        seq: Number(e.seq),
        type: e.type as string,
        actor: { name: e.actor_name as string, role: e.actor_role as string },
        site: { name: e.site_name as string, kind: e.site_kind as string, country: e.site_country as string },
        capturedAt: p.capturedAt,
        receivedAt: (e.received_at as Date).toISOString(),
        gps: p.gps,
        data: p.data,
        photos: p.photos,
        integrity: {
          payloadHash: (e.payload_hash as string).trim(),
          prevHash: (e.prev_hash as string).trim(),
          eventHash: (e.event_hash as string).trim(),
          signature: (e.signature as string).trim(),
          signerPublicKey: (e.public_key as string).trim(),
          signatureAlgorithm: 'Ed25519 over SHA-256(canonical payload)',
        },
      };
    }),
    flags: flags.map((f) => ({
      type: f.type as string,
      severity: f.severity as string,
      eventSeq: f.event_seq === null ? null : Number(f.event_seq),
      detail: f.detail,
      createdAt: (f.created_at as Date).toISOString(),
    })),
    integrity: {
      headHash: verification.headHash,
      result: verification.ok ? 'VALID' : 'BROKEN',
      breaks: verification.breaks,
      checkedEvents: verification.checkedEvents,
      verifiedAt: verification.verifiedAt,
      algorithm: verification.algorithm,
      note: 'Recompute: docs/standards-mapping.md#record-level-integrity-semantics',
    },
    dueDiligence: {
      oecd: {
        framework: 'OECD Due Diligence Guidance for Responsible Mineral Supply Chains, 3rd ed.',
        chainOfCustodyRef: 'Step 1(C)',
        mineOfOrigin: 'origin.site',
        quantitiesAndDates: 'massTrailKg, custodyChain[].capturedAt',
        upstreamActors: 'custodyChain[].actor',
        redFlags: 'flags',
      },
      euBatteryRegulation: {
        regulation: '(EU) 2023/1542',
        supplyChainDueDiligence: 'Art. 48-49, Annex X',
        passportDataCarrier: 'Art. 77, Annex XIII',
        provenanceFields: 'origin, custodyChain, integrity',
      },
      iso22095: {
        standard: 'ISO 22095:2020',
        model: 'identity_preserved',
        custodianTransfers: 'custodyChain[] (PICKUP, DELIVERY)',
        documentationIntegrity: 'integrity, recordHash',
      },
    },
  };

  return stampRecordHash(record);
}
