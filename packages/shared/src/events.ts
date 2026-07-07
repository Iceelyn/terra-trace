import { z } from 'zod';

export const EVENT_TYPES = ['ORIGIN', 'PICKUP', 'WEIGHBRIDGE', 'DELIVERY', 'BORDER_INSPECTION'] as const;
export type EventType = (typeof EVENT_TYPES)[number];

export const ROLES = ['producer', 'transporter', 'verifier', 'admin'] as const;
export type Role = (typeof ROLES)[number];

/** Which role is allowed to author each custody event type. Admin manages, never captures. */
export const EVENT_ROLE: Record<EventType, Role> = {
  ORIGIN: 'producer',
  PICKUP: 'transporter',
  WEIGHBRIDGE: 'transporter',
  DELIVERY: 'transporter',
  BORDER_INSPECTION: 'verifier',
};

export const sha256HexSchema = z.string().regex(/^[0-9a-f]{64}$/, 'lowercase sha-256 hex');
export const signatureHexSchema = z.string().regex(/^[0-9a-f]{128}$/, 'lowercase ed25519 signature hex');
export const pubKeyHexSchema = z.string().regex(/^[0-9a-f]{64}$/, 'lowercase ed25519 public key hex');

export const gpsSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  accuracyM: z.number().min(0).max(100000).optional(),
});
export type Gps = z.infer<typeof gpsSchema>;

export const photoRefSchema = z.object({
  sha256: sha256HexSchema,
  mime: z.enum(['image/jpeg', 'image/png', 'image/webp']),
});
export type PhotoRef = z.infer<typeof photoRefSchema>;

export const assaySchema = z.object({
  cuPct: z.number().min(0).max(100),
  moisturePct: z.number().min(0).max(100),
});

/**
 * The lot reference inside a signed payload. ORIGIN always carries a
 * client-generated `clientRef` (the server creates the lot at ingest and links
 * it). Later events reference the server `id` when known, or the same
 * `clientRef` when captured offline against a lot that has not synced yet.
 */
export const lotRefSchema = z
  .object({
    id: z.string().uuid().nullable(),
    clientRef: z.string().uuid().nullable(),
  })
  .refine((v) => v.id !== null || v.clientRef !== null, 'lot.id or lot.clientRef required');

const payloadBase = {
  v: z.literal(1),
  captureId: z.string().uuid(),
  lot: lotRefSchema,
  actor: z.object({
    userId: z.string().uuid(),
    deviceKeyId: z.string().uuid(),
  }),
  capturedAt: z.string().datetime({ offset: false }),
  siteId: z.string().uuid(),
  gps: gpsSchema.nullable(),
  photos: z.array(photoRefSchema).max(10),
};

const notes = z.string().max(2000).optional();

export const originPayloadSchema = z.object({
  ...payloadBase,
  type: z.literal('ORIGIN'),
  data: z.object({
    mineral: z.string().min(1).max(64),
    massKg: z.number().positive().max(1_000_000),
    assay: assaySchema,
    notes,
  }),
});

export const pickupPayloadSchema = z.object({
  ...payloadBase,
  type: z.literal('PICKUP'),
  data: z.object({
    sealNumber: z.string().min(1).max(64),
    vehicleId: z.string().max(64).optional(),
    notes,
  }),
});

export const weighbridgePayloadSchema = z.object({
  ...payloadBase,
  type: z.literal('WEIGHBRIDGE'),
  data: z.object({
    massKg: z.number().positive().max(1_000_000),
    ticketNumber: z.string().max(64).optional(),
    notes,
  }),
});

export const deliveryPayloadSchema = z.object({
  ...payloadBase,
  type: z.literal('DELIVERY'),
  data: z.object({
    sealNumber: z.string().min(1).max(64),
    sealIntact: z.boolean(),
    notes,
  }),
});

export const borderInspectionPayloadSchema = z.object({
  ...payloadBase,
  type: z.literal('BORDER_INSPECTION'),
  data: z.object({
    massKg: z.number().positive().max(1_000_000),
    sealIntact: z.boolean(),
    disposition: z.enum(['cleared', 'held']),
    notes,
  }),
});

export const eventPayloadSchema = z.discriminatedUnion('type', [
  originPayloadSchema,
  pickupPayloadSchema,
  weighbridgePayloadSchema,
  deliveryPayloadSchema,
  borderInspectionPayloadSchema,
]);
export type EventPayload = z.infer<typeof eventPayloadSchema>;

/** What the capturing device submits: the signed payload plus its hash and signature. */
export const eventEnvelopeSchema = z.object({
  payload: eventPayloadSchema,
  payloadHash: sha256HexSchema,
  signature: signatureHexSchema,
});
export type EventEnvelope = z.infer<typeof eventEnvelopeSchema>;
