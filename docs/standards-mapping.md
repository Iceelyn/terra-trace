# Standards mapping — TerraTrace provenance record → OECD / EU Battery Regulation / ISO 22095

The export record (`GET /api/export/v1/lots/:code/provenance`, schema
`terratrace.provenance/1.0`) is designed so a downstream battery-passport platform
or auditor can map every field mechanically. The record embeds machine-readable
mapping keys under `dueDiligence.oecd`, `dueDiligence.euBatteryRegulation`, and
`dueDiligence.iso22095`; this document is the human-readable companion.

> Scope note: TerraTrace covers the **upstream** segment (extraction site → export
> border). Fields a passport platform must add downstream (smelter, refiner, cell
> maker) are out of scope and marked accordingly.

## 1. OECD Due Diligence Guidance for Responsible Supply Chains of Minerals
(3rd edition; five-step framework + Annex II)

| OECD element | Guidance ref | TerraTrace field(s) | Notes |
|---|---|---|---|
| Establish chain of custody / traceability system | Step 1(C) | entire `custodyChain[]`, `integrity` | Cryptographically verifiable per-lot chain |
| Mine of origin identification | Step 1(C)(4), Supplement on 3TG §I | `origin.site` (name, country, coordinates) | GPS captured at origin event |
| Quantity (weight) and quality (assay) at extraction | Step 1(C)(4) | `custodyChain[].measurement.massKg`, `.assay` | Signed at capture |
| Dates of extraction / trade / handling | Step 1(C)(4) | `custodyChain[].capturedAt`, `.receivedAt` | Device and server clocks both preserved |
| Identification of upstream actors / custodians | Step 1(C)(4)–(5) | `custodyChain[].actor` (name, role, keyed identity) | Each hand-off signed by the custodian's device key |
| Transportation routes | Step 1(C)(4) | ordered `custodyChain[].site` + `gps` | Mine → weighbridge → border corridor |
| Taxes/fees/royalties paid points | Step 1(C)(4) | **not covered (MVP)** | Would attach documents at WEIGHBRIDGE/BORDER events |
| Red-flag identification & risk assessment | Step 2 | `flags[]` (e.g. `MASS_VARIANCE`) | Automatic discrepancy detection at ingest |
| Verifiability by third parties / audit | Step 4 | `integrity.headHash`, `recordHash`, `/verify` endpoint | Auditor recomputes everything from the record |
| Public reporting | Step 5 | shareable certificate (public short link) | Per-lot disclosure artifact |

## 2. EU Battery Regulation (EU) 2023/1542 — battery passport & due diligence

| Regulation element | Ref | TerraTrace field(s) | Notes |
|---|---|---|---|
| Battery due diligence policy — supply chain transparency for raw materials (cobalt, natural graphite, lithium, nickel — copper included as passport material data) | Art. 48–49, Annex X | `custodyChain[]`, `dueDiligence` | TerraTrace supplies the upstream evidence a passport platform aggregates |
| Chain-of-custody or traceability system identifying upstream actors | Annex X §2(a) | `custodyChain[].actor`, signatures | Signed hand-offs |
| Mine of origin, quantities, dates | Annex X §2(a) | `origin`, `custodyChain[].measurement`, timestamps | |
| Battery passport unique identifiers & data carriers | Art. 77, Annex XIII | `lot.code`, `recordHash`, certificate QR | Lot-level identifier + tamper-evident stamp; passport platform maps to battery-level |
| Raw-material provenance information in passport | Annex XIII §1 | whole record | Delivered via the export API |
| Third-party verification support | Art. 51 | `/verify`, `recordHash` | Notified-body style recomputation possible offline |

## 3. ISO 22095:2020 — Chain of custody, general terminology and models

| ISO 22095 concept | Ref | TerraTrace implementation |
|---|---|---|
| Chain-of-custody model | §6 | **Identity preserved** — each lot is a physically segregated, individually tracked unit; the record asserts `iso22095.model = "identity_preserved"` |
| Material identification | §7.2 | `lot.code`, `lot.mineral`, HS code `2603.00` (copper ores & concentrates) |
| Custodian & transfer of ownership/custody | §3.9, §7.4 | `custodyChain[]` typed events (`PICKUP`, `DELIVERY`), each signed by the receiving/acting custodian |
| Recording of input/output characteristics | §7.3 | `measurement.massKg`, `assay` at ORIGIN, WEIGHBRIDGE, BORDER_INSPECTION |
| Traceability of claims | §7.5 | every claim is inside a signed payload with a verifiable hash chain |
| Integrity of documentation | §7.6 | append-only store, `eventHash` chain, `recordHash`, verify endpoint |

## Record-level integrity semantics

- `recordHash` = SHA-256 of the RFC 8785-style canonical JSON of the record with
  the `recordHash` field removed. Any recipient can recompute it with ~20 lines of
  code (reference implementation in `packages/shared/src/export.ts`; the mock
  passport service does exactly this).
- `integrity.headHash` is the lot's chain head; `integrity.result` is the
  verification outcome at export time. A recipient who wants live verification
  calls the verify endpoint or replays the chain rules in
  `packages/shared/src/verify.ts`.
