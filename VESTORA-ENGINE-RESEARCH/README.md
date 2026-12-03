# Vestora engine research

Black-box research of Vestora's analytical engines and an independent, tested reconstruction in [`../engines`](../engines).

Start here: [PROJECT_STATUS.md](PROJECT_STATUS.md) · [research/EVIDENCE_LOG.md](research/EVIDENCE_LOG.md) · [research/UNKNOWN_AND_UNVERIFIED.md](research/UNKNOWN_AND_UNVERIFIED.md)

| Folder | Contents |
|---|---|
| governance/ | methodology, evidence standard, security, licence/compliance |
| research/ | reconnaissance, feature inventory, data sources, evidence log, unknowns/hypotheses, confidence, tool evaluation, observation scripts |
| data-engine/ | pipeline, schema, point-in-time, validation (one file) |
| fundamental-engine/ | formulas + financial health; scoring model |
| valuation-engine/ | DCF, fair value, assumptions, implementation (one file) |
| bandarmology-engine/ | broker analytics + price-level flow |
| quant-engine/ | strategies & signal evaluation |
| backtest-engine/ | methodology, metrics, bias prevention |
| ai-engine/ | grounded tool architecture |
| reconstruction/ | architecture, API proposal, integration plan |
| verification/ | test strategy & parity matrix |

Several requested files were merged where separate files would have been near-empty (noted in each header).

Run: `npm run test:engines` (from repo root).
