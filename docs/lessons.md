# Lessons & decisions log

One entry per decision or correction, with the reason. Newest last.

1. **Two-layer integrity (device signature + server hash chain)** — offline capture
   means the device cannot know its chain position (`prev_hash`) at signing time.
   Splitting authenticity (custodian signs the payload hash, offline) from ordering
   (server assigns seq/prev_hash at ingest, per spec "server as source of truth for
   chain ordering") keeps both properties honest instead of pretending devices can
   sign chain positions they can't see.

2. **@noble/ed25519 + @noble/hashes everywhere instead of WebCrypto/node:crypto** —
   one pure-TS implementation shared by browser, server, tests, and the mock
   passport guarantees byte-identical hashing/signing in all four places; WebCrypto
   Ed25519 support still varies by browser.

3. **No ORM; hand-written SQL migrations + postgres.js** — the schema is ~10 tables
   and the security-relevant parts (append-only trigger, `FOR UPDATE` chain
   serialization) are plain SQL anyway. An ORM would add a dependency without
   removing any real work. Zod validates at the boundaries.

4. **Photos stored in Postgres bytea behind a `PhotoStore` interface** — dropping
   MinIO removes a whole container and failure mode from the 5-minute demo; the
   integrity design only depends on photo SHA-256, so an S3 swap later is contained
   to one module. Enforced 8 MB cap.

5. **Per-device keys (trust-on-first-use), not per-user keys** — seeded events are
   signed by seed-generated device keys; a browser can't have those private keys,
   so it registers its own device key on first login. Modeling keys per device with
   revocation is also simply the correct shape for field hardware.

6. **SPA served by the API container** — single origin removes CORS from the demo
   and makes the PWA service-worker scope trivial. Vite dev mode proxies `/api`.

7. **Seed photos generated programmatically (pure-JS PNG encoder)** — no binary
   assets in git, deterministic seeds, no ImageMagick/PIL dependency in the
   container.

8. **`received_at` included in the chained header** — the server clock is part of
   what the chain attests (arrival order); device `captured_at` stays inside the
   signed payload. Both clocks are preserved and displayed rather than merged.

9. **Zod v3 (not v4) + fastify-type-provider-zod v4** — proven pairing for
   request validation + OpenAPI generation from one schema set; not worth
   fighting bleeding-edge type-provider compatibility in an MVP.

10. **Admin cannot capture custody events** — separation of duties: the party able
    to manage users/keys must not be able to author field evidence. Verify report
    includes a `role` check so a role change after the fact is also caught.

11. **PWA runtime caching scoped to GET /api/lots\*** — network-first with cache
    fallback makes the lot list/detail browsable offline after first visit, without
    accidentally caching auth or export endpoints.

12. **Tamper test disables the append-only trigger via ALTER TABLE, then restores
    it** — the test must bypass the trigger to simulate an attacker with DB
    superpowers; catching that attacker is exactly the verifier's job, and the
    trigger's own behavior is asserted separately (UPDATE/DELETE raise).

13. **Ed25519 signatures are over the 32-byte payload hash, not the payload** —
    signing a fixed-length digest keeps the signed message unambiguous and lets the
    verifier check signatures without re-canonicalizing twice; payload-hash
    recomputation is its own separate check with its own failure code.

14. **Mass-variance flag threshold 2%** (industry-typical weighbridge tolerance for
    concentrate moisture loss/scale drift) — evaluated at ingest against the most
    recent prior mass, recorded as a `flags` row so it is queryable and appears in
    the export; the seeded demo has one in-tolerance variance (-0.6%) and one
    violating lot (-5.2%).

15. **postgres.js JSON gotcha: a JS string parameter written to a jsonb column is
    JSON-encoded** — `set payload = ${text}::jsonb` stores a jsonb *string scalar*,
    not the parsed object (found via failing tamper-test restores). Rule adopted:
    every jsonb write goes through `sql.json(object)`; jsonb membership queries use
    `jsonb_array_elements` with text params instead of `@>` with stringified JSON.

16. **Terminal lot statuses are sticky** — a browser e2e run exposed that appending a
    weighbridge event to a cleared lot silently reopened it to `in_transit`. Now a
    cleared/held lot keeps its status on late events (still recorded — the chain is
    append-only) and gets an `EVENT_AFTER_CLEARANCE` warning flag instead; a fresh
    BORDER_INSPECTION can still update the disposition. Caught by watching the real
    UI, not the tests — screenshots earn their keep.

17. **Fastify 5 + swagger UI pinned to Zod-generated OpenAPI** — the OpenAPI doc is
    produced from the same schemas that actually validate requests, so the docs
    cannot drift from behavior.
