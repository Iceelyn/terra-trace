# TerraTrace — Design

**Upstream chain-of-custody for critical minerals.** MVP scope: copper concentrate,
one corridor (mine → weighbridge → border), tamper-evident per-lot provenance,
offline-first field capture, standards-aligned export to downstream passport platforms.

## Architecture

pnpm/TypeScript monorepo, one `docker compose up`:

```
┌─────────────────────────┐     ┌──────────────────────┐
│  apps/web  (React PWA)  │     │ apps/mock-passport   │
│  offline outbox (IDB)   │     │ downstream consumer  │
│  device Ed25519 keys    │     │ (Circulor stand-in)  │
└───────────┬─────────────┘     └──────────┬───────────┘
            │ HTTPS (JWT)                  │ X-API-Key
┌───────────▼──────────────────────────────▼───────────┐
│  apps/api  (Fastify 5 + Zod, serves the built SPA)   │
│  auth / RBAC / chain anchoring / verify / export     │
└───────────────────────┬──────────────────────────────┘
                        │ SQL (postgres.js)
              ┌─────────▼─────────┐
              │  Postgres 16      │  append-only custody_events
              │  photos as bytea  │  (trigger-enforced)
              └───────────────────┘
```

- **`packages/shared`** — canonical JSON, SHA-256, Ed25519 (noble), event/payload
  schemas (Zod), the chain verifier, and the export-record hash. Used by API, web,
  mock passport, and tests, so every party computes identical bytes.
- **`apps/api`** — Fastify 5, strict TypeScript, `fastify-type-provider-zod`
  (OpenAPI generated from the same Zod schemas that validate requests),
  hand-written SQL migrations run by a small tracked migrator, seed script.
  Serves the built web app so the demo is a single origin (no CORS).
- **`apps/web`** — React 18 + Vite PWA. Service worker precaches the shell;
  IndexedDB outbox holds signed events + photo blobs captured offline.
- **`apps/mock-passport`** — a stand-in for Circulor/Sourcemap/Minespider: pulls a
  lot's standardized record with an API key, independently recomputes the record
  hash, and displays it.

### Deliberate simplifications (documented, reversible)
- **Photos in Postgres (`bytea`)**, behind a `PhotoStore` interface — one fewer
  container than MinIO; the integrity scheme only depends on the photo SHA-256,
  so swapping to S3 later touches one module.
- **No ORM.** ~10 tables; hand-written SQL via `postgres.js` with Zod-validated
  boundaries is more transparent than an ORM layer, and the append-only trigger
  and verifier queries are plain SQL anyway.
- **JWT (HS256, env secret) + scrypt passwords.** No SSO/KMS per scope discipline.
- **Trust-on-first-use device keys**: a browser generates its Ed25519 keypair on
  first login and registers the public key. Production would attest/approve keys;
  the data model (per-device keys, revocable) already supports that.

## Data model

```
users            id, email, name, role {producer|transporter|verifier|admin}, password_hash
sites            id, name, kind {mine|weighbridge|border}, country, lat, lng
device_keys      id, user_id, public_key (ed25519 hex), label, created_at, revoked_at
lots             id, code (CU-2026-0001), mineral, mine_site_id, status, head_hash, created_at
custody_events   id, capture_id (client uuid, UNIQUE), lot_id, seq, type, actor_user_id,
                 device_key_id, payload (jsonb), payload_hash, prev_hash, event_hash,
                 signature, captured_at (device clock), received_at (server clock)
                 UNIQUE(lot_id, seq)  ← chain position
photos           sha256 (pk), mime, bytes, size_bytes, uploaded_by, created_at
flags            id, lot_id, event_id, type, severity, detail (jsonb), created_at
share_links      token (pk), lot_id, created_by, created_at
api_keys         id, name, key_hash (sha256), created_at, last_used_at
```

Event types along the corridor, with role gating:

| type              | role        | required data                          |
|-------------------|-------------|----------------------------------------|
| ORIGIN            | producer    | mineral, massKg, assay (Cu%, moisture), GPS, photos |
| PICKUP            | transporter | sealNumber, GPS                        |
| WEIGHBRIDGE       | transporter | massKg, GPS                            |
| DELIVERY          | transporter | sealNumber check, GPS                  |
| BORDER_INSPECTION | verifier    | massKg, seal check, disposition, photos |

**Append-only is enforced in the database**: a trigger on `custody_events` raises on
any UPDATE or DELETE. The application never needs to be trusted for this property.

## Integrity design (the core)

Two layers, because offline capture and chain ordering have different authorities:

1. **Content authenticity — signed at the device, offline.**
   The capturing device builds the event payload (type, actor, capturedAt, GPS,
   measurements, photo SHA-256 list, client capture UUID), canonicalizes it
   (RFC 8785-style: sorted keys, no whitespace, no NaN/undefined), hashes it
   (`payload_hash = SHA-256(canonical(payload))`), and signs that hash with the
   custodian's device Ed25519 key. This happens entirely offline; the signature
   travels with the event through the outbox.

2. **Chain ordering — anchored by the server, which is the source of truth.**
   On ingest the server verifies the signature and payload hash, assigns the next
   `seq` for the lot (serialized with `SELECT … FOR UPDATE` on the lot row), and
   computes
   `event_hash = SHA-256(canonical({v, lotId, seq, prevHash, payloadHash, receivedAt}))`
   where `prevHash` is the previous event's `event_hash` (genesis: 64 zero chars).
   The lot's `head_hash` is updated to the new event hash.

**The verifier** (`GET /api/lots/:id/verify`, same code in `packages/shared`)
recomputes everything from stored data and pinpoints the first thing wrong per event:

- `payload_hash` recomputed from stored payload JSON,
- Ed25519 signature over the payload hash, against the registered device key,
- device key belongs to the recorded actor; actor's role is allowed for the type,
- every photo referenced in the payload: stored bytes re-hashed and compared,
- `prev_hash` links to predecessor's `event_hash`; `event_hash` recomputed;
  `seq` contiguous from 1; lot `head_hash` matches the last event.

Report: `{ ok, checkedEvents, breaks: [{ seq, eventId, check, detail }] }` where
`check ∈ {payload_hash, signature, key_binding, role, photo_hash, photo_missing,
chain_link, event_hash, seq_gap, head_mismatch}`.

**Tamper test (the demo proof):** an integration test seeds a clean lot (verify → ok),
then simulates an attacker with direct DB access — disables the append-only trigger,
mutates a mass value / swaps photo bytes / rewrites an event hash to try to cover
tracks, re-enables the trigger — and asserts the verifier names the exact seq and
check that broke, for each tamper style.

What this scheme does **not** claim: it is not a public ledger; a server admin who
also controls every private key could rebuild a lot's chain wholesale. Mitigation
path (out of MVP scope, noted in the export record): periodic head-hash anchoring
to an external witness. Custodian signatures mean the server alone *cannot* forge
events attributed to field actors — that is the trust boundary that matters for
this pilot.

## Offline sync design

- The PWA precaches the app shell; lot lists/details use network-first caching so
  the last-seen state is browsable offline.
- Capture always writes to an **IndexedDB outbox** first (signed envelope + photo
  blobs), then the sync engine drains it: for each item in capture order, upload
  photos (`PUT /api/photos/:sha256`, idempotent — server verifies the hash), then
  `POST /api/events`.
- **Idempotency:** the client-generated `capture_id` is UNIQUE; replaying a synced
  event returns the stored result (200, `deduplicated: true`) — retries and flaky
  networks cannot duplicate chain entries.
- **Ordering:** the server assigns `seq` at arrival. Device `captured_at` is
  preserved and displayed; if events arrive out of capture order the chain is
  still linear and honest about both clocks. An ORIGIN captured offline creates
  the lot at sync time (client sends a `clientLotRef` UUID; other offline events
  for that pending lot reference the same ref and are resolved at sync).
- **UI:** header badge (Offline / N pending / Syncing / Synced), a sync drawer
  listing outbox items with per-item state and errors, pending events rendered as
  ghost entries in the lot timeline.

## Standards alignment

The export record (`GET /api/export/v1/lots/:code/provenance`, API-key scoped)
is a self-describing JSON document with a `recordHash` stamp =
SHA-256 of the canonicalized record (minus the stamp itself), so any recipient
can re-verify integrity offline. Field-by-field mapping to OECD Due Diligence
Guidance (Annex II risks + 5-step framework), EU Battery Regulation 2023/1542
(Art. 39 + Annex XIII passport data points), and ISO 22095 chain-of-custody
(identity-preserved model) lives in [standards-mapping.md](./standards-mapping.md);
the record embeds the mapping keys under `dueDiligence.*` so a downstream platform
can consume it mechanically.

## Demo path (5 minutes)

1. `docker compose up` → seed prints demo credentials + API key.
2. Log in as producer → lot CU-2026-0001, full mine→border chain, green integrity
   badge. Lot CU-2026-0002 shows a red **mass-variance flag** (-5.2% at weighbridge).
3. DevTools → Offline. Capture a weighbridge event with photo. Badge: "1 pending".
   Online → watch it sync and appear in the chain.
4. Certificate button → QR / short link → public certificate page.
5. Mock passport (:4100) → pull CU-2026-0001 with its API key → standardized
   record, recomputed hash matches. Remove the key → 401.
6. `pnpm test` → the tamper test: mutate a row in SQL, verifier names the break.
