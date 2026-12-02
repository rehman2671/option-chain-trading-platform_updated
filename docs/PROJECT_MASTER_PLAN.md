# DeltaChain AI — Master project development plan

**Control baseline:** 2026-11-24; 5 mega phases, 50 scoped tasks per phase, 250 planned tasks. Use the existing Google AI Studio deployment workflow. Do not add unrelated hosting, change live positions, or expand the phase count for routine fixes.

## Project objectives and constraints

- Repair the audited 17 module groups: auth/users, frontend, market feed, option chain/expiry, EMA15M, Telegram, paper, live Upstox, basket, autonomous, quant, risk, research, AI narration, SQLite, deployment and CI.
- Preserve working features, authentication, paper accounts, broker reconciliation, notification settings and the existing source architecture where safe. Legacy unsafe live routes may be quarantined while their replacement is verified.
- Separate MIS from positional NRML. Target 1/2/4/8-week holding-horizon research and adaptive profit protection, not a rigid +100-point activation rule. Never certify simulated performance as actual profit or release NRML without documented evidence.
- Development streams: backend/security, trading/risk, market data/storage, UI/tests. Shared files have one integration owner. Implement independent packages without waiting on unrelated external evidence.
- A phase is a scope, not a promise of 50 tasks in one execution. Merge reviewable, independently verified work; no stacked speculative PR chains. Keep all discovered bugs inside the existing five-phase backlog.

## Five-phase scope

Each numbered range covers five tasks; prefix IDs with P01–P05 to avoid collisions.

| Phase | IDs | Work package (five tasks) |
|---|---|---|
| P01 Critical repair | 01–05 | Central auth; mutation protection; admin permissions; input validation; rate limits |
| | 06–10 | Account isolation; password persistence; disabled status; session revocation; secure token handling |
| | 11–15 | Reset protection; scoped deletion; atomic transactions; write readback; failure handling |
| | 16–20 | Common execution gateway; caller authorization; mode validation; release interlocks; idempotency |
| | 21–25 | Server margin; listed contracts; partial fills; rollback reconciliation; unresolved exposure quarantine |
| | 26–30 | Exit verification; duplicate entry; restart recovery; safe rearm; circuit-breaker authorization |
| | 31–35 | Option premium; effective lot; instrument key; strict mode; unknown outcome |
| | 36–40 | Account capital; portfolio Greeks; persistent drawdown; real diagnostics; unified kill switch |
| | 41–45 | Mock isolation; stale signals; paper/live separation; duplicate crossover; MIS/NRML segregation |
| | 46–50 | Unauthorized API; cross-account; destructive action; broker simulation; combined integration tests |
| P02 Data & reliability | 01–05 | Connection supervision; token expiry; reconnect backoff; resubscribe; heartbeat |
| | 06–10 | Original timestamps; dedupe; sequence; stale rejection; latency |
| | 11–15 | Candle slots; completeness; gaps; recovery; closed-bar reconciliation |
| | 16–20 | Listed master; exchange expiry; effective lots; holidays; expired rejection |
| | 21–25 | Bid/ask; depth; freshness; IV/Greeks; synthetic isolation |
| | 26–30 | Provenance; clocks; liquidity; missing-data warnings; eligibility |
| | 31–35 | Outbox; event ID; controlled retries; ambiguous delivery; restart recovery |
| | 36–40 | Category controls; latency; missed counts; diagnostics; notification history |
| | 41–45 | Independent workers; overlap; ownership; graceful shutdown; restart health |
| | 46–50 | Storage config; backups; recovery tools; runtime health; AI Studio smoke |
| P03 Paper & research | 01–05 | Bid/ask fills; depth; partials; slippage; rejections |
| | 06–10 | Quantity; lots; brokerage; statutory costs; net P&L |
| | 11–15 | Isolated strategies; allocation; margin reserve; exposure; equity curves |
| | 16–20 | Licensed importer; clocks; contract identity; gaps; provenance |
| | 21–25 | No look-ahead; expiry; entry time; exit time; shared strategy logic |
| | 26–30 | Modeled labels; genuine separation; historical costs; reproducibility; invalid rejection |
| | 31–35 | Baseline; regime; adaptive trailing; contract selection; combined variant |
| | 36–40 | Train; validation; untouched OOS; stability; overfit checks |
| | 41–45 | Overnight; volatility; liquidity; loss streaks; Monte Carlo |
| | 46–50 | Expectancy; drawdown; profit factor; risk-adjusted returns; leaderboard |
| P04 Adaptive positional | 01–05 | Bull; bear; sideways; volatility; reversal regimes |
| | 06–10 | Multi-timeframe; strength; momentum; false breakout; no trade |
| | 11–15 | Delta; theta; IV; spread; liquidity |
| | 16–20 | 1W; 2W; 4W; 8W; holding vs expiry |
| | 21–25 | Volatility stop; premium risk; structure; sizing; gaps |
| | 26–30 | Early protection; peak; adaptive trail; momentum exit; giveback |
| | 31–35 | Overnight; weekend; expiry; roll; events |
| | 36–40 | Correlation; concurrency; allocation; regime budgets; drawdown sizing |
| | 41–45 | Native protection evidence; close-only; reconciliation; restart; partial-fill conservation |
| | 46–50 | Paper NRML; MIS compatibility; settings; versioning; multi-horizon tests |
| P05 Integration & release | 01–05 | Consolidated API; freshness; labels; cancellation; errors |
| | 06–10 | Position; partial fill; pending order; product labels; controls |
| | 11–15 | Leaderboard; horizons; equity; drawdown; alert latency |
| | 16–20 | Settings validation; risk permissions; alert categories; strategy config; audit |
| | 21–25 | Cache; memory; indexes; batched writes; job isolation |
| | 26–30 | Narration auth; rate limits; model config; attribution; advisory safeguards |
| | 31–35 | Dedup logic; types; contract service; financial math; compatibility |
| | 36–40 | Unit; API; browser; concurrency; fault injection |
| | 41–45 | Install; migration; restart; runtime security; AI Studio smoke |
| | 46–50 | Rollback; operator guide; monitoring runbook; blockers; acceptance |

## Gates and anti-stuck rule

1. P01: reject unauthorized orders/destructive actions and misleading closure; preserve actual exposure until broker reconciliation. P02: verify data clocks, complete bars, source labels and hosting/Telegram evidence. P03: reproducible realistic simulations; distinguish missing actual evidence. P04: paper positional and MIS separation, no premature live release. P05: full cross-module and hosted acceptance.
2. Use `docs/MEGA_PHASE_01_CRITICAL_REPAIR.md` for task detail and `docs/PROJECT_PROGRESS_TRACKER.md` for current phase/CI/release status. Record exact PR head, CI runs, changed scope, tests, decisions and blockers. Distinguish implemented, partial, outstanding, CI verified, merged and deployed.
3. If CI fails, identify actual failure, repair and retest. Do not waive checks or claim a future merge. Isolate independently safe work if needed. External blockers only stop their dependent release gate; no fake source data or broker evidence.
4. Issues #17–#22 remain the separate external evidence track (licensed data, calendar/masters, independent validation, broker NRML protection, OOS, actual AI Studio operations). CI success is source acceptance, not proof of profitable trading, device delivery or hosted durability.

## Current implementation checkpoint — 2026-11-25 IST

#143–#150 merged with PR CI; #151 passed exact-head CI but has merge conflicts in shared tracking documents. Its source and tests are carried onto current main with an atomic preparation journal joining intent, reservation, risk evidence and restart recovery. See [integration batch](MEGA_PHASE_01_GATEWAY_INTEGRATION.md) and [current tracker](PROJECT_PROGRESS_TRACKER.md). Main scope 12 scoped merged, 38 partial, 0 untouched; full phase acceptance pending. The preparation journal is not a live execution gateway. Preserve the 250-task plan, Google AI Studio deployment architecture and MIS/NRML safety gates.

## Owner binding and runtime recovery checkpoint — 2026-11-25 IST

#152 merged with both exact-head workflows successful; #151 closed as superseded. Main 050e0acdac18c9f812ebb72eb9a116a589721cd7. #153 repaired paper staging passed; full/invariant CI pending. New [owner binding and recovery batch](MEGA_PHASE_01_OWNER_BINDING_RUNTIME_RECOVERY.md) integrates normal runtime SQLite schema, explicit deployment-owned account mapping, owner-only authenticated recovery and unresolved account quarantine. No live dispatch/release authority. Existing 250-task scope and Google AI Studio architecture unchanged.

## Authenticated candidate journal integration — 2026-11-25 IST

#153 passed both exact-head workflows but conflicts with latest main documents. Consolidate its native broker and projected risk code with #154 owner-bound runtime recovery on the same #154 base, retaining all source/tests and detailed ledgers. [Authenticated candidate journal](MEGA_PHASE_01_AUTHENTICATED_CANDIDATE_JOURNAL.md) joins explicit server policy, active session, exact listing, projected risk and immutable receipt with atomic reservation. #154 regression still running. No scope expansion or live dispatch. Five phases/250 tasks unchanged; main 12 scoped merged, 38 partial, zero untouched.

## Verified #154 merge — 2026-11-25 IST

#154 exact head 89ea5d3b88feb403180cfd3b461cc8c97eac4a4f passed full EMA safety 45486135932 and paper staging 45486136044. Merged main at 9ad93498d18713ee322c3589eaeec47c226e3e3b. #155 includes the verified #154 head as an ancestor and the #153 source/tests plus new joined preparation; fresh combined CI still required. #153 remains open until replacement integration verified. Main scope unchanged 12/38/0, no full acceptance, no hosted verification. Supersedes earlier pending #154 statements.

## Cross-phase consolidated execution checkpoint — 2026-11-25 IST

#155 merged at 0ac7d551748792c3ad69f6ced1911f728a275df4 after both exact-head workflows passed (45489074855, 45489074822); #153 closed superseded. #156 exact head 698f5c5f72211228dfc06c8c1271c76962cb58c8: 45492390122 EMA15M safety checks: in_progress/pending; 45492390081 Paper staging RC1 integration smoke (NO live broker): completed/success. Conflicts after #155 merge resolved on combined branch based on current main; #156 source/tests/report preserved and database integration joined without discarding candidate journal.

[150-task execution register](MEGA_BATCH_150_TASK_EXECUTION_REGISTER.md) maps first 150 existing IDs, distinguishes baseline, advanced/affected and unverified work, and lists P05 impacts. Actual integrated changes: owner-only recovery and browser session boundary, native connection race/freshness and exact-expiry chain validation, truthful quote/snapshot provenance, closed-bar/expiry/depth replay, reproducible research metrics and explicit unverified OOS/sample status in UI. Five new test cases plus preserved #156 fixtures. Fresh combined CI required. No new fully accepted tasks claimed; P01 remains 12 scoped merged / 38 partial / 0 untouched, other phases not fully reassessed. 100–200 verified task target not met. Continue independent packages rather than waiting on external proof; licensed data, broker NAV/Greeks, verified release/reset, actual protected NRML and hosted Google AI Studio remain gated. No live broker or hosting change. This supersedes previous pending #155 status.

## Feed, research and positional continuation — 2026-11-25 IST

#156 exact head 698f5c5f72211228dfc06c8c1271c76962cb58c8 passed both 45492390081 and 45492390122; conflicts after #155 merge resolved by carrying its source/tests in #157. #157 exact head 561bbcc9f36e9f300b0e7568c3383b3d0523c431 passed paper staging 45496702836, production build and EMA invariant jobs in 45496702831; full regression running. Current main remains 0ac7d551748792c3ad69f6ced1911f728a275df4. New descendant branch does not interrupt #157 CI.

[Cross-phase feed/research/positional report](MEGA_BATCH_FEED_RESEARCH_POSITIONAL.md) records actual changes to active stream, feed, quote storage, research promotion/quality endpoints, overfit/parameter stability, four-horizon research ranking and offline NRML risk review, plus four new fixture cases. Unsupported promotion is explicitly blocked; real historical and broker evidence not invented. No live order or hosting change. New combined CI pending. 50–100 verified task target not achieved; affected IDs are partial only, not newly completed. P01 remains 12 scoped merged/38 partial/0 untouched. Keep original 250-task plan, independent packages and Google AI Studio acceptance gate.

## Verified merge, regression repair and stored-replay integration — 2026-11-25 IST

#157 exact head 561bbcc9f36e9f300b0e7568c3383b3d0523c431 passed 45496702831 and 45496702836; merged main 9a36ad719211ae888d8a85d5fa8b85473aa92c06. #156 closed superseded (source/tests preserved). #158 original head 01c3f344aa7ef9b05512a9f7e91c4c22c58b6a00 passed paper staging 45500589701 and production build, but full and invariant regression in 45500589342 failed. Two Phase77/78 partial-fill fixtures showed only two-lot indicative bid depth for an original three-lot hypothetical position; positive fixtures now provide three lots (actual residual position/stop still two). Integration quote provenance and parameter stability tests now expect unverified source and unavailable empirical evidence instead of fabricated OK/plateau. No safety guard loosened. Repair commits 66593f1, 122e5bc, 086825b, d993172. Fresh CI mandatory.

Actual follow-up changes on the same #158 branch:
- P03-26/27/29/30/36/37/38/39/40, P05-01/02/03/21/31/32/33/36/39/44: select exactly one completed, current strategy-version stored replay with explicit replay ID if ambiguous; reject legacy provenance, duplicate IDs, chronology, overlaps, invalid civil offset times, invalid P&L/cost and aggregate/count mismatch. Compute bounded expanding chronological descriptive partitions with one embargoed trade before each later partition; each later segment is disjoint. This is a fixed replay, not actual model training or independent OOS. Existing authenticated research API now feeds exact stored samples to deterministic bootstrap and partition functions; UI exposes replay selection and descriptive results, no promotion/ruin/capital claim. Numeric legacy Sharpe sentinel remains unavailable. Existing shared research catalog, not personal broker position data. Some stored rows with naive timestamp formats or ambiguous replay identity fail closed. True training/OOS, data/cost provenance and strategy approval remain pending.
- P01-14/15/26/45/47/50, P03-01/02/05/06/08/09/10, P04-26/27/28/30/31/45, P05-02/03/16/21/37/39/40/44: actual MIS modeled paper monitor skips NRML, rejects invalid spot/premium/quantity and missing contract, isolates estimator errors per trade, validates trailing config, and logs exit success only on confirmed persisted closure. This is still modeled MIS pricing, not realistic depth fills or a new NRML executor. Invalid trailing settings fall back to existing fixed SL/TP logic. No live order, capital release, reset or broker safety bypass.
- Five stored sample/partition/bootstrap tests and one runtime paper-monitor fixture committed. No claim of fresh passing tests until exact-head CI.

Main 9a36ad719211ae888d8a85d5fa8b85473aa92c06. P01 12 scoped merged / 38 partial / 0 untouched retained pending task-level acceptance; P02–P05 baseline not reassessed fully. User target 50–100 fully completed tasks per batch not achieved. Existing five phases/250 tasks and Google AI Studio deployment unchanged. #158 remains one combined merge candidate; no new overlapping PR. This checkpoint supersedes previous CI pending statements for #157 and #156.

## 2026-12-01 — historical integrity and depth-based paper scenario checkpoint

#158 exact head 54cd0abaf8dbdcf1bde25fdf0159d793146b78d9 passed [EMA/full regression/build](https://github.com/rehman2671/option-chain-trading-platform_updated/actions/runs/45579866800) and [paper staging](https://github.com/rehman2671/option-chain-trading-platform_updated/actions/runs/45579866817); merged main 8c699774568d7932a769e7e90d7cdf8e4476e477. [New consolidated historical and paper report](MEGA_BATCH_HISTORICAL_INTEGRITY_PAPER.md) details interval-isolated native candle archive, strict timestamps/OHLC/duplicate checks, atomic persistence, no fabricated volume or synthetic historical fallback, bounded and token-fenced sync, actual depth-side scenario replay, explicit assumed friction, complete bounded stored research sample, legacy backtester censoring and truthful UI. Six new tests committed, exact-head CI pending. Existing legacy mixed data not rewritten; actual exchange history, effective fees/lots, full gap recovery, live Greeks/NAV, active gateway, capital release and protected NRML remain unverified. Legacy replay now one-unit descriptive only; no target/stop/independent OOS certification. No live broker or hosting change. Task impacts are partial; no 50–100 fully accepted tasks claimed. P01 baseline 12/38/0 retained, original 250-task scope unchanged. Supersedes prior #158 pending status.

## 2026-12-01 — owner capital evidence and observed gap recovery

#159 head 8d3937cc154891f6e1e192f5e909e96fc36a889e paper staging 46521395717 and build job 142210814446 passed; full regression/invariant within 46521395831 running at this checkpoint. Main remains 8c699774568d7932a769e7e90d7cdf8e4476e477. [Owner capital and gap recovery report](MEGA_BATCH_OWNER_CAPITAL_AND_GAP_RECOVERY.md) records descendant implementation: terminal zero-fill owner-scoped review, durable latest metadata, strict session/target recheck, rate-limited review endpoint, existing recovery dashboard reconciliation/review controls, and targeted native 15m interior-gap repair with supervisor route and bounded refetch. Seven new tests committed; fresh combined CI required. Capital stays reserved; no flat certification, reset, retry or live dispatch. Actual fees/lots, NAV/Greek source, active gateway, positional execution, notifications and hosted acceptance pending. Task cross-references partial, not 50–100 completed. P01 baseline 12/38/0 retained, original 250 tasks unchanged. Google AI Studio architecture preserved.

## 2026-12-01 — notification reliability, durable risk and native entry identity

#159 head 8d3937cc154891f6e1e192f5e909e96fc36a889e paper/build/full regression passed; invariant still running (46521395831). #160 head c1651eb0200fbffeedb0e38125513f92423bc1d4 paper/build passed; regression/invariant running (46523895136). Main remains 8c699774568d7932a769e7e90d7cdf8e4476e477. [Detailed consolidated report](MEGA_BATCH_NOTIFICATION_RISK_RECOVERY.md) records durable per-signal notification claims, independent channel handling, owner-specific destination lookup, honest SMTP acceptance, bounded native order transport and native account/session preflight fences, corruption-safe durable drawdown checks and seven focused fixtures. No new live dispatch authority, risk reset, retry or capital release; independent NAV/exposure, broker source and actual hosted acceptance pending. No actual broker order/notification sent. Fresh combined CI required. Original 250-task scope unchanged, partial cross-references not 50–100 completed tasks; P01 baseline 12/38/0 retained.

## 2026-12-01 — verified historical merge and durable positional paper lifecycle

#159 exact head 8d3937cc154891f6e1e192f5e909e96fc36a889e passed 46521395831 and 46521395717; merged main 6e11277e398237c6e8a5941886ed68d487624dd1. #160/#161 paper and build passed; full/invariant workflows 46523895136 and 46525271779 running at checkpoint. [Durable positional paper implementation report](MEGA_BATCH_DURABLE_POSITIONAL_PAPER.md) records owner-bound persistent hypothetical 1/2/4/8-week scenario journal, fixed policy/calendar/debit limit, revision/tail checks, strict event/clock/whole-lot boundaries, post-partial simulated reconciliation, full residual depth, continuous arming and profitable overnight trail-breach review, authenticated create/list/read/append API and read-only paper dashboard. Nine new regression fixtures committed; fresh combined CI required. No actual orders, automated positional executor, real fills, verified fees/lots, capital release/reset or live NRML authority. Broker NAV/Greeks, independent evidence and Google AI Studio hosted acceptance pending. Affected IDs partial only, 50–100 fully verified target not met. P01 12/38/0 baseline retained; original 250-task scope unchanged.

## 2026-12-01 — verified #160/#161 merge and positional paper workflow completion increment

#160 exact head c1651eb0200fbffeedb0e38125513f92423bc1d4 passed 46523895059 and 46523895136; merged main 662c49df47340e6ddef360c5c55e84e9c6edad02. #161 exact head 268225c49948f1bb45c90c337a5ee6e59c8b5571 passed 46525271955 and 46525271779; merged main 44bce6c9258077ea6e9d67530e61a738319fe6d4. #162 original head 49e4118e758765c0faa73e0ad02a105674991984 passed full regression and production build, but paper-staging RC1 and invariant jobs failed TS2322 on the keyed positional panel. React.FC typing aligned with existing recovery panel. Fresh exact-head CI required.

Follow-up implementation in #162: bounded atomic batch append (1–16 explicit events, whole transaction rollback on any invalid event), owner/session and optimistic revision/hash fences retained; explicit operator-triggered simulated exit derives quantity and bid from pending exit and stored first eligible post-request quote, then applies existing replay/session/depth/latency guards. No user-provided fill price/quantity accepted by derived exit endpoint. Conservative integer-paise hypothetical opening debit, simulated proceeds, gross closed P&L and residual premium cost; no actual realized P&L, actual fees or broker fills certified. Authenticated POST /api/auth/positional-paper/:scenarioId/event-batch and /simulate-exit, existing create/read/list/append preserved. Browser advanced JSON creation/event authoring, explicit derived simulation, cash-flow display, request fencing and refresh-on-unconfirmed outcome; no automatic synthetic calendar, automatic strategy signal integration or live execution. Two new regression cases for atomic rollback and derived exit/cash accounting; existing nine scenario/risk tests passed prior full regression. P01-06/09/10/14/15/19/26/28/29/35/45/46/47/50, P03-01–15, P04-16–20/26–50, P05-01–03/16/21/31–33/36–40/44 partial impact only. Exact-head CI, browser HTTP end-to-end, actual market/fee/lot/calendar evidence, auto signal executor, common live gateway, broker NAV/Greeks, independent capital release/reset and hosted Google AI Studio acceptance remain pending. No actual broker/notification action or hosting change. 50–100 fully verified task target not achieved. Original 250-task plan unchanged; P01 scoped baseline 12/38/0 retained pending task-level reassessment.

## 2026-12-01 — adaptive paper signal-to-scenario and confirmed premium risk

#162 head 1029ef3650ca6f7c6b9ab22cb5f1a20e348b493d paper staging 46612463945 and build passed; full regression/invariant 46612464178 running at checkpoint. Main 44bce6c9258077ea6e9d67530e61a738319fe6d4. [New adaptive paper signal entry report](MEGA_BATCH_ADAPTIVE_PAPER_SIGNAL_ENTRY.md) records explicit simulated causal regime-to-ranked-contract-to-next-L1 scenario creation, aligned opt-in horizon bands, full-depth/debit validation, atomic owner-bound signal receipt/deduplication, authenticated routes and advanced JSON paper dashboard, confirmed two-observation high-water ratchets and stored residual premium-risk review with confirmation reset after partial/recovery. Nine new tests committed; exact-head combined CI required. No actual source authentication, automatic native paper worker, fee/lot proof, live order or capital release/reset. 50–100 fully verified task target not met; IDs partial only. P01 baseline 12/38/0 retained; original 250 tasks unchanged; Google AI Studio deployment architecture preserved.

## 2026-12-01 — #162 verified merge and #163 regression correction
#162 exact head 1029ef3650ca6f7c6b9ab22cb5f1a20e348b493d passed both 46612463945 and 46612464178; merged main 1d29eaa83d13876165af0e67cb8b47863fbcbd4c. #163 original head c9e7f7574ca8db851b8dec0d5ecbc3fe49d63d6b paper staging 46614885652, production build and invariant safety passed; full regression 46614885711 failed one prior assertion: observed bids 80/82, entry 50, two-observation lower-confirmed peak gain 30 (not 32), trail 70. Corrected expectation and asserted trail; shallow/deferred depth and live-authority denials retained. Fresh exact-head CI required. No new completed task count claimed; original 250 tasks and all live NRML gates unchanged.

## 2026-12-01 — native paper observation capture and #163 regression repair
#162 passed both exact-head workflows and merged main 1d29eaa83d13876165af0e67cb8b47863fbcbd4c. #163 original full regression had one stale expectation (confirmed bid 80, not isolated 82; gain 30 and trail 70); corrected without relaxing guard. Corrected head c3a0d8d61f01184054873d7f98fb9ab4a3077b0b paper 46621449613 passed, EMA workflow 46621449993 running at checkpoint. [Native paper observation report](MEGA_BATCH_NATIVE_PAPER_OBSERVATIONS.md) records separate durable owner-bound exact-key native quote history, session/epoch/revision/depth/timestamp/single-flight fences, authenticated explicit capture/read routes and historical-only dashboard, provider contract/chain/quote GET hardening and six new mocked regression fixtures. No actual broker requests or orders, no verified source/listing/calendar/fees, no automatic native worker or journal fills, no release/reset authority. Fresh CI and hosted acceptance required; task IDs partial, not 50–100 completed. Original 250 tasks and Google AI Studio architecture unchanged; P01 12/38/0 baseline retained.

## 2026-12-01 — verified adaptive/native archive merges and opt-in observation worker
#163 corrected head c3a0d8d61f01184054873d7f98fb9ab4a3077b0b passed both CI workflows and merged d310114719bdea4d3ccd0dc977681840d00794c4; #164 head 7c1134246d72c7c2a15ca46de251dfc82fd5c74c passed both workflows and merged main 40d54b3ea5b1566f0717fd21555879bc710a1ade. [Native observation worker report](MEGA_BATCH_NATIVE_PAPER_WORKER.md) records durable explicit opt-in owner schedules, identity/session/revision/generation/lease fences, bounded cadence/attempts/expiry, shutdown and restart rearm, default-off ordinary AI Studio startup (never locked staging), authenticated start/stop/status endpoints and separate dashboard controls. Four new mocked regression cases committed; fresh CI required. Native read-only capture only, no actual broker requests during development, no hypothetical journal fill, automatic adaptive native entry, actual source/calendar/fee/lot certification, real broker NAV/Greeks, common gateway, release/reset or live NRML authority. Hosted verification remains pending. Original 250 tasks unchanged; P01 baseline 12/38/0 retained; IDs partial only, 50–100 fully verified target not achieved.

## 2026-12-02 — verified worker merge and native risk/manual paper integrity
#165 exact head 87132bf3742c1a66cc6fc2af3976e9ba2b9f8145 passed 46673804475/46673804495; merged main a7cbf206a628a5cb0f8eaab3c45a0df0bf4d3f0e. [Native risk evidence report](MEGA_BATCH_NATIVE_PAPER_RISK_EVIDENCE.md) records archive revision/session/depth validation, isolated causal native observation premium review with account/local-generation and partial/recovery reset, fresh full-depth hypothetical exit estimate and explicit assumed fees (entry fees excluded), owner API and advanced dashboard. Manual paper endpoint explicit ownership/pagination/price/reason/method/readback, atomic targeted open-leg risk mutation, bounded form values, UUIDs, local admission single-flight and session recheck. Seven focused tests committed; exact-head CI and hosted acceptance pending. No actual source/fees/lots/calendar authentication, actual orders/fills, automatic native adaptive entry, durable cross-process margin ledger, broker NAV/Greeks, release/reset or live NRML authorization. Original 250 tasks unchanged; P01 12/38/0 baseline retained, cross-references partial only, 50–100 fully verified target not achieved. Google AI Studio architecture preserved.

## 2026-12-03 — #166 CI repair and complete bounded paper admission snapshot
#166 original exact head 0feee87271b1913d05173466452eb190439fb8df: production build and full regression passed in 46724326588; invariant typecheck and paper RC1 typecheck failed TS2322 (unknown risk-edit value), container 46724326718 first boot/open/close passed but restart verifier rejected new UUID IDs. Corrected explicit null/type guard (fe7754f) and strict v4 UUID test at creation and restart (06bee56), retaining exact closed-position ID readback and no-broker assertions.
Additional manual paper admission implementation bfc464c/bdecab7: strict owner-scoped raw SQLite financial snapshot of all rows (not the 200-row UI page), bounded 1000-row limit including proposed legs, fail closed on malformed open positions or invalid P&L; no wildcard/global owner. Per-leg modeled standalone margin with existing cushion, no assumed hedge offset or unrealized gain credit, existing losses accounted for, new basket checked separately. SHA-256 snapshot compare inside immediate transaction with the existing atomic insert; changed ledger, over-limit history or failed write aborts. No automatic retry; response distinguishes admission estimate from legacy basket preview. Three focused SQLite tests (0a11fc9) cover >200 rows, owner isolation, invalid lots, history limits, stale snapshot, rollback and no hedge credits. These are modeled virtual estimates, not exchange margin or complete capital accounting; shared-file multi-process behavior and UI ledger totals still need independent verification. 1000-row cap and conservative standalone reserve are chosen interim policy (no new manual paper admission beyond limit; existing positions may still close). No actual orders, source validation, live NRML gate changes, or Google AI Studio deployment action. Fresh exact-head CI required; no newly accepted task IDs claimed. P01 baseline 12 scoped merged/38 partial/0 untouched, original 250 tasks unchanged. Partial impacts P01-06/09/10/14/15/19/26/28/35/45/46/47/50; P04-26–35; P05-01–03/16/21/31–33/36–40/44. Target of 50–100 accepted tasks not achieved.
