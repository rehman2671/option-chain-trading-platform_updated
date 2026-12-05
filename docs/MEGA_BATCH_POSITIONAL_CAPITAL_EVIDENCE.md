# Owner-level hypothetical positional capital evidence — 2026-12-06

## Integration baseline
Independent branch starts from merged #167 main 8c31b386fe002c326a61a0106efbd49824f3c9c1. #168 exact head 21b8e373aac392954bfae8cd20c7cace5c96cd2d remains open: paper staging 47582220004 passed, EMA safety 47582220017 still running at observation. No merge assumed.

## Implemented
- Existing authenticated positional-paper list now returns owner-scoped scenario exposure over one bounded SQLite snapshot (100 scenarios), with each journal decoded, hash/revision validated, replayed at evaluation time, and remaining quantity matched against simulated exits.
- Complete totals plus four fixed holding-horizon buckets: scenario counts, open/closed simulated scenario counts, assumed opening debit, simulated proceeds, gross closed P&L and remaining premium cost. No addition of quantities across different contracts. BigInt arithmetic, safe integer bounds and cash-flow reconciliation; invalid or corrupted journal suppresses the complete aggregate rather than silently dropping exposure. Valid list items remain reviewable when another payload is malformed. Empty owner is explicitly zero.
- Cash-flow calculation rejects impossible aggregate exited quantity. No expiry-based automatic release; only simulated journal fills reduce residual cost. Shared funded capital, actual broker NAV/margin, actual realized P&L, fees and verified returns are expressly not represented. Independent research scenarios may overlap and must not be counted as concurrent funded positions.
- Positional dashboard validates source and negative authority flags, horizon/count consistency, exact integer-paise identities and bucket totals. Shows horizon table, excludes fees, invalidates summary on mutations and refresh, and displays unavailable state instead of partial aggregate. Existing scenario and native observation functions retained.
- Three focused regression cases for four horizons, owner/session isolation, empty owner, corrupt journal and browser parser denial of authoritative/inconsistent totals. Fresh exact-head CI required. No broker actions or live authority.

## Limitations and next priorities
Independent simulated scenarios are not a shared capital reservation ledger. No actual market/fee/calendar/lot provenance, multi-process deployment acceptance, native adaptive entry, or protected live NRML release implemented by this increment. No actual hosted Google AI Studio test, no deployment settings changed. Scenario count cap and additive list payload were retained/chosen for bounded backward compatibility. No new fully accepted task IDs; 50–100 task target not met. Original 250-task scope retained.
