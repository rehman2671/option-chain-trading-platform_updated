# Adaptive v2 Phase79 — original option L1 premium-path coverage (OFFLINE ONLY)

**DRAFT · Research only · stacked on Phase78 PR #83.** No authenticated market source, raw vendor licence, genuine client receiveAt, real broker buy/sell, GTT/stop writer, automated 1W–8W ranking or positional forced 15:15 exit.

## What this phase adds

Phase75 tests HANDCRAFTED +50/+70 option-premium reversals and hypothetical full-debit loss. Phase79 computes a **descriptive coverage and quote-path census** from a separately supplied original native CSV archive (Phase22 column grammar) and the exact original Phase66 all-listed catalog (including NO_ENTRY). It does not turn synthetic fixtures into historical facts. Missing quotes remain censored; their absence is **never** zero price, a fill, a stop hit, or a profitable trade. Even when an operator labels an archive `UNVERIFIED_EXTERNAL_SOURCE_CANDIDATE`, it remains unverified.

Pure API: `auditPhase79OriginalPremiumPathCoverage(input, pins)`.

- Input: original native 9-column option best BID/ASK/depth CSV bytes; a frozen original 1W/2W/4W/8W CE/PE listing catalog (NO_ENTRY preserved); owner-declared session open/close list; preregistered premium-point threshold and minimum depth/freshness rules. Original raw CSV bytes, list and policy are separately SHA-256 pinned, **not authenticated** by the hash.
- Market marks: compare recorded `eventAt` and claimed `originalAvailableAt` to original `decisionAt`; do not use any quote arriving *after* the decision to price a fictional entry. Best ASK is only an indicative observed decision mark, not an executed option BUY. BID depths are in **underlying option units**, converted to one listed lot via metadata for filtering. Client timing labels are owner-supplied and cannot prove an actual historical strategy-client receipt.
- Reversal: count a quoted BID peak at least +50 premium points but under +100 premium-point alert, with subsequent quoted giveback >=20 premium points (example **test** thresholds only, never optimal or configured for production). NIFTY underlying points and option PREMIUM points are not interchangeable.
- Overnight gap: compare **only the first depth-qualified BID** in the immediately next owner-declared session's bounded opening window after a prior-session peak. Do not manufacture a fill at theoretical trailing alert. No first valid open quote means the overnight price observation is missing, not a confirmed gap-through-stop.
- Holding availability: every originally listed CE/PE alternative, including NO_ENTRY, requires at least one depth-qualified closing BID in every owner-declared session through its claimed expiry, plus recent declared sessions near the expiry. Missing/zero-depth records and missing terminal expiry region count as censored coverage. A supplier-provided calendar itself could omit holidays, weekends, emergency/special sessions or whole periods: this module **does not authenticate official exchange sessions**, so apparent full coverage is only *declared-session* coverage.
- Aggregation: by owner-claimed regime × 1W/2W/4W/8W × CE/PE, with original all-listed, NO_ENTRY, entry-mark-available, premium giveback, next-open gap and missing-close denominators. No raw option tokens, trade IDs, actual prices, broker credentials or PnL in aggregate reports. No choice or auto-ranking of one horizon over another.

## Important source & execution separation

**Phase29 / Phase78 broker read-only archives and Phase79 historical market CSV are different data domains.** A correct SHA of either does not authenticate its origin. A matching broker order-state record does not establish guaranteed overnight stop survivability; a historical best BID does not prove a broker execution at the observed price. No results are connected to the live trading engine, database, routes, scheduler, or UI. Existing EMA23/50 MIS intraday 15:15 remains as-is; 1W–8W positional NRML does not force a 15:15 exit.

All `sourceAndResearchLicenceIndependentlyAuthenticated`, `originalStrategyClientReceiveClockAuthenticated`, `officialExchangeExpiryAndSessionCalendarAuthenticated`, `actualEntryAndExitFillsVerified`, `realOutOfSampleOptionReturnOrProfitabilityProven`, `nativeBrokerNrmlGttStopChildAckVerified`, `bestContractOrHorizonAuthorized`, `executionAuthorized`, and `productionSafe` outputs **stay false**; `nativeOrderInstruction` stays null. A descriptive `...CLAIMED_L1_COVERAGE...` status is **not a green trading signal**.

## Tests

`src/quant/tests/ema15m_adaptive_phase79_original_premium_path_coverage.test.ts` includes 24 adversarial tests. Data are synthetic, including simulated +70 to +20 premium reversal, next-open gap below hypothetical trail, nonexistent/missing quote, zero BID depth, explicit NO_ENTRY, original SHA mismatches, source clock after decision, duplicate records/sequence, bad spread, missing expiry region, threshold tampering, denominator or horizon replacement. It uses the repository's strict Phase22 CSV parser in GitHub CI; the local isolated runner previously used a *simplified test shim* for the parser and type definitions, so **only repository CI validates full integration**.

Dedicated workflow: `.github/workflows/adaptive-phase79-premium-path-coverage.yml`, plus Phase50–79 focused and broad EMA regression/production build. All complete checks must be reviewed before considering merging this draft. Passing synthetic tests proves defensive code behavior only.

## External data to acquire before research eligibility

1. A genuine legally licensed, independently authenticated original historical option best BID/ASK and displayed depth feed **for all originally listed CE and PE, all candidate 1W/2W/4W/8W tenors**, including decisions with NO_ENTRY, full holding dates and last tradable session.
2. Independently authenticated historical exchange instrument/lot/expiry/session/holiday master and research-use licence terms. Never publish licence-restricted raw tape to public GitHub.
3. Genuine contemporaneous strategy-client receipt timestamps (only if originally captured), separated from retrospectively downloaded archive timestamps. Otherwise causal original entry backtesting is **not** available; retrospective analysis must stay separate and labeled.
4. Untouched multi-cycle OOS evaluation by market regimes and matched contracts, with spreads/depth, theta/IV, overnight gap-through-stop, slippage and full premium debit risk; no backtest PnL invented for zero depth or unavailable path.
5. Broker-sanctioned test environment evidence for native NRML stop/GTT child order exchange ACK, partial fill, cancel, restart, gap nonfill, holiday and expiry handling; written human risk, capital and release sign-off.

Release issues #17–#22, especially stop-lifecycle #20, remain OPEN. Nothing in Phase79 enables live broker actions or marks the strategy profitable/production-ready.


## 2026-12-16 — private historical dataset ingestion and research workflow (staged)
Descendant of #253; #252–253 initially 3/5 CI each. Adds offline Phase79 dataset workflow accepting independently SHA-256-pinned exact UTF-8 JSON configuration and separately pinned original native L1 CSV; validates envelope, size, source bytes and existing catalog/session/policy/request pins before running audit/export or deterministic replay. Adds `npm run research:phase79` CLI, bounded file reads, distinct private source paths, checkout-external absolute paths, create-only 0600 aggregate evidence output, sanitized status/digest output, and dashboard-compatible 5 MiB export bound. Four authored regression cases cover generated fixture export/replay/dashboard compatibility, changed bytes, malformed inputs, repinned policy changes and bounds. Four trackers and Phase79 module documentation updated; fresh CI required. No server upload, raw data publication, broker calls or live activation. Supplied revision is declared, not independently authenticated; genuine licensed market data, untouched OOS, verified exchange calendar, broker and hosted evidence remain outstanding. P01 remains 12/50 accepted, 38 partial. MIS and live NRML safety gates unchanged.

### Private offline runner
Configuration is exact UTF-8 JSON with `schemaVersion: PHASE79_PRIVATE_RESEARCH_WORKFLOW_V1`, `input` (the existing Phase79 input excluding `originalNativeL1Csv`), `pins` (Phase79Pins), optional `comparison` and `fixedAlerts`. Keep the original native CSV separate. Independently retain the SHA-256 of the exact config bytes, all existing input and policy pins, the declared 40-hex Git revision and the resulting envelope hash. Do not derive replacement pins after observing validation results. All files must be absolute paths outside the checkout; output must not exist. The configuration/CSV/export caps are 16/50/5 MiB respectively.

```sh
npm run research:phase79 -- export /private/config.json /private/native.csv <config-sha256> <declared-revision> /private/evidence.json
npm run research:phase79 -- verify /private/config.json /private/native.csv <config-sha256> <declared-revision> /private/evidence.json <independently-retained-envelope-sha256>
```

The runner returns a nonzero exit status for blocked export or nonmatching replay. Standard output contains only status and permitted digests, not private input rows. Browser dashboard import checks envelope integrity, not full replay. File mode 0600 is requested on creation; keep the containing directory private as well. No authentication of external sources or trading authorization is implied.


## 2026-12-16 — separate later-dataset frozen holdout evaluation (staged)
Descendant of #254. Initial CI: #252 4/5, #253 3/5, #254 3/5 safety/staging plus 3/3 dependency-evidence jobs. Adds separately SHA-pinned holdout plan binding calibration and later config digests, previous aggregate envelope and declared revision; replays calibration before evaluating a distinct later dataset. Requires unchanged base research policy and dataset kind, distinct native CSV/catalog hashes, embargo separation after prior declared sessions, expiries and outcome cutoff, and later sessions/expiries within holdout bounds. Holdout-side candidate/policy requests rejected; frozen training-selected candidate and baseline cost scenario reused per horizon-side cell. Complete response coverage and original minimum pair/date counts required for descriptive positive/nonpositive outcome; no test-driven reselection, no automatic promotion. Four authored regression cases cover later performance reversal, positive outcomes, overlapping dates, changed pins and injected holdout requests. Four trackers and Phase79 module docs updated; fresh CI required. Backend API only; no CLI/UI for this separate evaluation yet. Separation and provenance digests are internal consistency, not independent licence/source/revision authentication or proof of untouched OOS. Actual licensed data, calendar, broker and hosted evidence outstanding. P01 12/50 accepted, 38 partial; MIS and live NRML authorization unchanged.


## 2026-12-16 — separate holdout runner, frozen evidence and dashboard (staged)
Descendant of #255. Initial CI: #252 4/5, #253 3/5, #254–255 6/8 including dependency evidence. Adds versioned aggregate holdout envelope binding the separately pinned plan, declared revision, report digest and envelope digest. Full offline replay recomputes prior calibration and later evaluation; detects modified or repinned reports against original inputs. New private CLI reads bounded plan/config/CSV files outside checkout, produces create-only 0600 JSON and sanitized status/digests, and supports verification. EMA Adaptive Research tab gains account-keyed browser-local holdout evidence panel with separate hash/revision pins, eight unique horizon-side rows, frozen candidate, matched/original counts, observed dates and exact modeled net paise; checked JSON download, stale async invalidation and clear controls. Four authored regression cases and five documents updated; fresh CI required. Browser checks integrity only, not source authentication, untouched OOS, replay or actual profitability. No raw dataset upload, broker calls or strategy activation. P01 remains 12/50 accepted, 38 partial; independent licensed market data, verified calendar, broker and hosted evidence outstanding. MIS and live NRML safety gates unchanged.

### Separate holdout evidence runner
Use `SeparateHoldoutPlan` (schema `PHASE79_SEPARATE_HOLDOUT_V1`) with independently retained `hashPhase79Object(plan)` (SHA-256 of exact JSON.stringify serialization), calibration/holdout config byte hashes, prior envelope hash, declared engine revision, dates and embargo. Holdout config must contain no comparison or fixed-alert request. All private files must use absolute checkout-external paths; output must not already exist. Plan limit 64 KiB, each config 16 MiB, each CSV 50 MiB, aggregate output 5 MiB.

```sh
npm run research:phase79:holdout -- export /private/plan.json <plan-sha256> /private/cal-config.json /private/cal.csv /private/hold-config.json /private/hold.csv /private/holdout-evidence.json
npm run research:phase79:holdout -- verify /private/plan.json <plan-sha256> /private/cal-config.json /private/cal.csv /private/hold-config.json /private/hold.csv /private/holdout-evidence.json <independent-envelope-sha256>
```

A successful command means descriptive evidence exported or exact replay matched, never a positive return requirement. Review the aggregate in Adaptive Research using separately retained envelope hash and revision. Keep the containing directory private. No licence, actual fills, untouched OOS or trading authorization is implied.
