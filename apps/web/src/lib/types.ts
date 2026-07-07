import type { VerifyReport } from '@terratrace/shared';

export interface LotSummary {
  id: string;
  code: string;
  mineral: string;
  status: string;
  mineSiteName: string;
  country: string;
  createdAt: string;
  eventCount: number;
  lastEventAt: string | null;
  criticalFlags: number;
  totalFlags: number;
}

export interface Site {
  id: string;
  name: string;
  kind: 'mine' | 'weighbridge' | 'border';
  country: string;
  lat: number;
  lng: number;
}

export interface LotEvent {
  id: string;
  seq: number;
  type: string;
  actor: { id: string; name: string; role: string };
  site: { id: string; name: string; kind: string } | null;
  capturedAt: string;
  receivedAt: string;
  gps: { lat: number; lng: number; accuracyM?: number } | null;
  data: Record<string, unknown>;
  photos: { sha256: string; mime: string }[];
  payloadHash: string;
  prevHash: string;
  eventHash: string;
  signature: string;
}

export interface LotFlag {
  id: string;
  type: string;
  severity: string;
  eventSeq: number | null;
  detail: Record<string, unknown>;
  createdAt: string;
}

export interface LotDetail {
  lot: {
    id: string;
    code: string;
    mineral: string;
    status: string;
    headHash: string | null;
    mineSite: Site & { kind: string };
    createdAt: string;
  };
  events: LotEvent[];
  flags: LotFlag[];
}

export type { VerifyReport };

export interface CertificateData extends LotDetail {
  verification: VerifyReport;
}

export const STATUS_LABEL: Record<string, string> = {
  at_mine: 'At mine',
  in_transit: 'In transit',
  at_border: 'At border',
  cleared: 'Cleared',
  held: 'Held',
};

export const EVENT_LABEL: Record<string, string> = {
  ORIGIN: 'Origin capture',
  PICKUP: 'Pickup',
  WEIGHBRIDGE: 'Weighbridge',
  DELIVERY: 'Delivery',
  BORDER_INSPECTION: 'Border inspection',
};
