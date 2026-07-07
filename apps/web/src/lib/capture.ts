import {
  eventPayloadSchema,
  payloadHashOf,
  sha256Hex,
  signHashHex,
  type EventPayload,
  type PhotoRef,
} from '@terratrace/shared';
import type { DeviceKey } from './keys';
import { enqueue, type OutboxPhoto } from './outbox';

export interface CaptureInput {
  type: EventPayload['type'];
  lot: { id: string | null; clientRef: string | null };
  siteId: string;
  gps: { lat: number; lng: number; accuracyM?: number } | null;
  data: Record<string, unknown>;
  photoFiles: File[];
  lotDisplay: string;
}

/**
 * The single capture path, online or offline: hash photos, build + canonicalize
 * + sign the payload on-device, then enqueue. Sync happens opportunistically.
 */
export async function captureEvent(device: DeviceKey, input: CaptureInput): Promise<string> {
  const photos: OutboxPhoto[] = [];
  const photoRefs: PhotoRef[] = [];
  for (const file of input.photoFiles) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const sha256 = sha256Hex(bytes);
    const mime = (['image/jpeg', 'image/png', 'image/webp'].includes(file.type) ? file.type : 'image/jpeg') as PhotoRef['mime'];
    photos.push({ sha256, mime, blob: file });
    photoRefs.push({ sha256, mime });
  }

  const captureId = crypto.randomUUID();
  const payload = eventPayloadSchema.parse({
    v: 1,
    captureId,
    lot: input.lot,
    type: input.type,
    actor: { userId: device.userId, deviceKeyId: device.deviceKeyId },
    capturedAt: new Date().toISOString(),
    siteId: input.siteId,
    gps: input.gps,
    photos: photoRefs,
    data: input.data,
  });
  const payloadHash = payloadHashOf(payload);
  const signature = signHashHex(payloadHash, device.privateKey);

  await enqueue({
    captureId,
    envelope: { payload, payloadHash, signature },
    photos,
    label: input.type,
    lotDisplay: input.lotDisplay,
  });
  return captureId;
}
