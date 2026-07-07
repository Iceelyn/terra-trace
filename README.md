# TerraTrace

**Upstream chain-of-custody for critical minerals.** Field-captured, cryptographically
tamper-evident provenance for copper-concentrate lots along one corridor
(mine → weighbridge → border), exported as a standards-aligned record to downstream
battery-passport platforms.

Not a blockchain, not a passport platform, not a native app — an offline-capable PWA,
a strictly-typed API, Postgres, and an integrity design you can audit in one file.

## Run it

```bash
docker compose up
```

Wait for the seed banner in the `api` logs — it prints all demo credentials. Then:

| What | Where |
|---|---|
| Web app (PWA) | http://localhost:8080 |
| API docs (OpenAPI/Swagger) | http://localhost:8080/docs |
| Public demo certificate | http://localhost:8080/c/demo-cu-0001 |
| VoltPass — mock downstream passport platform | http://localhost:4100 |

Demo logins (password for all: `TerraDemo!2026`):

| Role | Email |
|---|---|
| producer | bataa@kharmagtai-mining.mn |
| transporter | saruul@gobitrans.mn |
| verifier | oyunaa@customs.gov.mn |
| admin | admin@terratrace.example |

Downstream demo API key: `tt_demo_2f8c1a4be9d7c305`

```bash
curl -H "X-API-Key: tt_demo_2f8c1a4be9d7c305" \
  http://localhost:8080/api/export/v1/lots/CU-2026-0001/provenance | jq .
```

The seed creates two believable lots: **CU-2026-0001** (clean five-event chain with
photos, GPS, and an in-tolerance -0.6% weighbridge variance, cleared at the border) and
**CU-2026-0002** (a -5.2% mass loss at the weighbridge that trips an automatic
`MASS_VARIANCE` flag).

A 5-minute walkthrough for stakeholders: [docs/demo-script.md](docs/demo-script.md).

## The integrity design in one paragraph

Every capture is **signed on the device that made it** (Ed25519 over the SHA-256 of the
canonicalized payload — including the SHA-256 of each photo), then **anchored by the
server into a per-lot hash chain** (`event_hash = SHA-256(lotId, seq, prev_hash,
payload_hash, received_at)`); the lot row keeps the chain head. Custody events are
**append-only at the database level** (a trigger rejects UPDATE/DELETE). The verifier
(`GET /api/lots/:id/verify`, pure function in `packages/shared/src/verify.ts`) recomputes
every hash, signature, photo digest, and link from stored data and names the exact seq
and check that broke. Even an attacker who rewrites payload, hashes, and chain head
consistently is caught — they cannot forge the custodian's device signature. The proof
is executable: `apps/api/test/tamper.test.ts`. Full rationale: [docs/design.md](docs/design.md).

## Offline capture

Mine sites have no signal, so capture never depends on one: the payload is built, hashed
and signed on-device, then queued in an IndexedDB outbox (photo blobs included) and
drained whenever a connection exists — photos first, then the event. The client-generated
`captureId` is unique server-side, so retries can never duplicate a chain entry; the
server assigns `seq` at arrival (it is the ordering authority) while the signed payload
preserves the device-clock `capturedAt`. Lots created offline (`ORIGIN`) get a client
reference that later captures can point at before the lot even exists server-side. The
header pill shows Offline / N queued / Syncing / Synced, and the Sync page has a
**Simulate offline** toggle so the demo needs no devtools.

Try it: log in as the transporter → Sync → Simulate offline → Capture a weighbridge
event with a photo → watch it queue → go back online → watch it anchor into the chain.

## Standards alignment

The export record (`terratrace.provenance/1.0`) is stamped with
`recordHash = SHA-256(canonical(record))` so any recipient re-verifies it offline —
the mock passport service does exactly that. Field-by-field mapping to **OECD Due
Diligence Guidance**, **EU Battery Regulation 2023/1542** (Art. 39/48–49, Annex X/XIII),
and **ISO 22095** (identity-preserved chain of custody):
[docs/standards-mapping.md](docs/standards-mapping.md).

## Repository layout

```
packages/shared        canonical JSON, SHA-256/Ed25519, event schemas (Zod),
                       the chain verifier, record-hash stamping — one implementation
                       shared by server, browser, tests, and the mock consumer
apps/api               Fastify 5 + Postgres. SQL migrations (append-only trigger),
                       ingest/chain anchoring, verify, flags, export, certificates,
                       OpenAPI (generated from the same Zod schemas), seed
apps/web               React 18 + Vite PWA. Device keys, IndexedDB outbox,
                       chain timeline, integrity badge, QR certificate
apps/mock-passport     "VoltPass" — downstream consumer that pulls the record with an
                       API key and independently recomputes recordHash
docs/                  design, standards mapping, demo script, lessons log
```

## Development

Requirements: Node ≥ 22, pnpm 10, Docker (for Postgres).

```bash
pnpm install
pnpm build                                       # all workspaces (topological)
docker compose -f docker-compose.test.yml up -d  # throwaway Postgres :5433
pnpm test                                        # unit + integration + tamper suite
pnpm --filter @terratrace/api dev                # API on :8080 (uses local Postgres)
pnpm --filter @terratrace/web dev                # Vite on :5173, proxies /api → :8080
pnpm --filter @terratrace/mock-passport dev      # VoltPass on :4100
```

For the API in dev you need a Postgres at `postgres://terratrace:terratrace@localhost:5432/terratrace`
(e.g. `docker compose up db`), then `pnpm db:migrate && pnpm db:seed`.

Tests: `packages/shared` covers canonicalization, signing, and the verifier against
every tamper class in-memory; `apps/api` runs HTTP-level integration tests plus the
end-to-end **tamper suite against real Postgres** (disables the append-only trigger the
way a hostile DBA would, mutates rows, asserts the verifier names the exact break, and
proves the trigger blocks normal UPDATE/DELETE). CI runs all of it on every push.

## API surface (summary)

| Endpoint | Auth | Purpose |
|---|---|---|
| `POST /api/auth/login`, `GET /api/auth/me`, `POST /api/devices` | — / JWT | sessions, device key registration |
| `GET /api/lots`, `GET /api/lots/:id`, `GET /api/sites` | JWT | corridor data |
| `PUT /api/photos/:sha256`, `GET /api/photos/:sha256` | JWT (field roles) | content-addressed evidence |
| `POST /api/events` | JWT (role-gated per event type) | anchor a signed capture; idempotent on captureId |
| `GET /api/lots/:id/verify` | JWT | full integrity recomputation with named breaks |
| `POST /api/lots/:id/certificate` | JWT (producer/verifier/admin) | mint public share link |
| `GET /api/public/certificates/:token[...]` | none (unguessable token) | public certificate + scoped photos |
| `GET /api/export/v1/lots`, `GET /api/export/v1/lots/:code/provenance` | X-API-Key | standardized, hash-stamped record |
| `GET /api/admin/users`, `GET/POST /api/admin/api-keys` | JWT (admin) | administration |
| `GET /docs`, `GET /openapi.json`, `GET /healthz` | none | docs & health |

## Deliberate scope calls

- **Photos live in Postgres** behind a small store interface (the integrity check only
  needs their SHA-256); swapping to S3/MinIO later touches one module — and the demo
  has one fewer container to fail.
- **Trust-on-first-use device keys**, one per browser+user, revocable server-side. A real
  deployment adds admin attestation; the data model already supports it.
- **JWT + scrypt, no SSO/KMS**; single tenant; one mineral in the UI while the data model
  is mineral-agnostic — all per the pilot scope.
- The full decision log, including corrections made along the way, is in
  [docs/lessons.md](docs/lessons.md).
