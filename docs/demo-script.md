# TerraTrace — 5-minute demo script

Audience: non-technical stakeholders (producer, passport platform, DFI backer).
Prep: `docker compose up`, wait for the credential banner in the `api` logs.
Have two browser tabs ready: http://localhost:8080 and http://localhost:4100.

## 0:00 — What they're looking at

> "This is the field system for one copper corridor: Kharmagtai mine, the Undurshil
> weighbridge, the Gashuunsukhait border crossing. Every hand-off is captured on a
> phone — offline — signed by the person making it, and chained so nobody, including
> us, can quietly change history."

## 0:30 — A clean lot, mine to border

Log in as **Bataa (producer)** → open **CU-2026-0001**.

- Point at the green banner: *"Chain integrity verified — every hash, signature and
  photo recomputed."*
- Walk the timeline bottom-up: origin capture with photos + assay, pickup with seal
  number, weighbridge (-0.6%, normal moisture loss), delivery, border inspection,
  **cleared**. Note the two clocks on the origin event: captured 08:12, synced 14:03 —
  captured offline at the pit, synced when the device got signal.

## 1:30 — The system catches discrepancies by itself

Back to Lots → open **CU-2026-0002** (red flag on the card).

> "Same producer, next lot. At the weighbridge it was 5.2% lighter than at the mine.
> The system flagged it automatically at ingest — the chain is intact, the *cargo* is
> suspect. That's the difference between integrity and compliance, and buyers get both."

## 2:00 — Offline capture, live

Log in as **Saruul (transporter)** (second browser or logout/login).

1. **Sync** page → click **Simulate offline** (or use devtools offline).
2. **Capture** → Weighbridge on CU-2026-0002, enter a mass, attach any photo, **Sign & queue**.
3. Show the header pill: *Offline — 1 queued*. "The truck is in the Gobi. Nothing to
   send yet — but the record is already signed and timestamped on the device."
4. Go back online → pill flips to Syncing → Synced. Open the lot: the event is in the
   chain, anchored by the server.

## 3:00 — Try to tamper with it

> "Suppose someone with full database access edits that weighbridge mass."

Terminal, paste-ready:

```bash
docker compose exec db psql -U terratrace -d terratrace -c \
  "alter table custody_events disable trigger custody_events_append_only;
   update custody_events set payload = jsonb_set(payload,'{data,massKg}','24000')
   where seq = 3 and lot_id = (select id from lots where code='CU-2026-0001');
   alter table custody_events enable trigger custody_events_append_only;"
```

(First point out the trigger: a plain UPDATE is *refused by the database itself* —
that's why the attacker must disable the trigger.)

Reload CU-2026-0001: red banner — **event #3: payload_hash — payload content was
altered**. The verify endpoint names the exact event and the exact check.

> "And if they're clever and recompute all the hashes too? Then the custodian's
> signature fails instead — they'd need the transporter's private key, which never
> leaves the transporter's device. That scenario is a permanent automated test in
> the codebase."

Restore (or just note it): re-run the UPDATE with the original value `24650`.

## 4:00 — The downstream handoff

Tab 2: **VoltPass** (mock battery-passport platform, :4100).

- Pull `CU-2026-0001` → show: *Record hash recomputed by VoltPass: ✔ matches*,
  *chain integrity VALID*, the OECD / EU Battery Regulation / ISO 22095 mapping keys
  in the JSON.
- Clear the API key field → pull again → **refused (401)**.

> "This is exactly what Circulor or Minespider would consume — a standardized,
> hash-stamped record they can re-verify without trusting us."

## 4:40 — The certificate

Back in TerraTrace on CU-2026-0001 → **Share certificate** → open the link
(or http://localhost:8080/c/demo-cu-0001) → QR code, public page, integrity banner.

> "This is what rides with the shipping documents. Anyone — a customs officer, a
> buyer — scans it and sees the verified chain. No login, no app install."

## Q&A ammunition

- *Why not blockchain?* Same tamper-evidence (hash chain + signatures), none of the
  cost/latency/governance drag; anchoring the head hash to an external witness later
  is a one-endpoint addition if the consortium wants it.
- *What if the server operator is the attacker?* They can't forge field signatures;
  they could only append fake events signed by keys they control — which is why device
  keys belong to *custodian organizations*, and key attestation is the first
  post-pilot hardening item.
- *More minerals/corridors?* Data model is mineral- and site-generic already; it's a
  seed + UI-copy change.
