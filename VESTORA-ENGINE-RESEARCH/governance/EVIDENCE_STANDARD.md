# Evidence standard

| Class | Requirement |
|---|---|
| VERIFIED | Observed on Vestora AND reproduced by our code across ≥2 independent observations (or one observation pinning ≥5 independent numbers), with a regression test. |
| HIGH CONFIDENCE | Reproduces one observation exactly, or the method is stated verbatim by Vestora; internal implementation not proven. |
| HYPOTHESIS | Plausible explanation, not yet discriminated from alternatives. Listed with the test that would decide it. |
| UNKNOWN | Insufficient evidence. Listed in `research/UNKNOWN_AND_UNVERIFIED.md` with the access needed. |
| INDEPENDENT | Our own design. Never presented as Vestora's. |

Formula record fields (used in `research/EVIDENCE_LOG.md` and engine docs): ID · feature · expression · inputs · output · reference observations · test cases · tolerance · class · limitations.

Tolerances: Rp values displayed as integers → |Δ| ≤ 0.6; percentages displayed to 0.01 → |Δ| ≤ 0.006 pp; ratios displayed to 0.1× → rounding window only.

Rules: one observation is never VERIFIED on its own; a code comment cites the evidence ID; no fabricated numbers, endpoints or schemas — inferred infrastructure is labelled HYPOTHESIS.
