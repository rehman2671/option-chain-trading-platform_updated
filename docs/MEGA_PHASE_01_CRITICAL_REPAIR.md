# Mega Phase 01 — critical repair batch acceptance

Base: main 52f5e862c2f6232b0dc0b7863b5d42bbe2fb7b95 (includes verified Telegram PR #143).
One consolidated repair PR, not another series of research phases.

## Scope and operational compatibility

- Mandatory login for normal paper ledger API; operator-owned rows only. Old anonymous rows remain available for authorized migration/administrative investigation; they are not silently assigned or deleted. Paper reset is strictly account-scoped.
- Sensitive admin diagnostics and global live EMA data are supervisor-only. Existing basket/autonomous namespace login middleware was already present and is retained (corrects the initial audit characterization). Selected expensive endpoints are rate-limited. Cookie-authenticated browser mutations require same request origin where supplied; confirm proxy topology/AI Studio iframe behaviour during hosted acceptance.
- Environment initial passwords now bootstrap existing managed identities only when no hash exists; normal password changes and disabled status survive restart. Missing/invalid environment credentials still disable configured accounts in production. Re-enabling a disabled account requires an authorized admin action. Update existing passwords through authorized password-reset workflow, not by changing the initial environment variable. A disabled master account needs an owner-approved recovery procedure; do not delete DB or bypass MFA.
- Persisted session version revokes earlier session JWTs on logout (all sessions of that identity), password/reset, role, account-status and MFA changes. Existing pre-version JWTs require re-login. URL-carried session credentials are rejected; browser token storage hardening is still pending.
- Legacy basket and generic quant live order paths are quarantined regardless of environment flags until a reviewed unified gateway exists. Practice/shadow and dry-run functionality remain available, subject to validation. Existing legacy live/unknown basket exposure must be reconciled through the broker by authorized operator; do not simulate an exit, auto-reverse or infer closure. Existing EMA MIS broker safety/exit routes and NRML interlocks remain unchanged. No real broker action taken.
- Autonomous completion needs matching full fill set and durable owner-scoped basket readback; unresolved exposure remains locally visible and disarmed. Re-arming/deleting position-bearing strategies is restricted.
- Legacy drawdown status API no longer mutates global state from caller numbers; unverified diagnostic PASSED claims removed. Real account risk provenance/persistent risk controls remain outstanding.
- Mock crossover is an explicitly isolated diagnostic response/Telegram test, not a persisted market candle, paper trade or normal strategy signal. Live entry from normal EMA candle finalization is suppressed if source is not live or slot freshness is unverified/over 30s. The legacy paper forced square-off scans explicit MIS only, not NRML. Existing historical contamination is not silently deleted.
- No hosting migration, live NRML release, order placement or production database changes performed.

## Historical task tracker (initial repair baseline)

Status S = scoped implementation present, awaiting exact-head CI and merge (not completed/accepted); P = partial containment or prerequisite; O = outstanding. No task is marked accepted before CI.

| IDs | S | P | O |
|---|---|---|---|
| 01–05 API | — | 01,02,03,04,05 | — |
| 06–10 users | 07,08,09 | 06,10 | — |
| 11–15 DB | 11,12 | 13,14,15 | — |
| 16–20 gateway | — | 16,17,18,19,20 | — |
| 21–25 basket | — | 21,25 | 22,23,24 |
| 26–30 autonomous | 26 | 27,28,29,30 | — |
| 31–35 quant | 34 | — | 31,32,33,35 |
| 36–40 risk | — | 38,39,40 | 36,37 |
| 41–45 EMA | 41,45 | 42,43,44 | — |
| 46–50 tests | 46,47,48 | 49,50 | — |

S: 12 scoped implementations/tests; P: 29 partially addressed; O: 9 outstanding. All 50 task IDs remain unaccepted until their own gates pass.
Remaining source work includes unified broker gateway and evidence-backed contract IDs, complete atomic multi-leg persistence, actual server-side broker funds/Greeks, unknown/partial-fill reconciliation and rollback, durable drawdown/kill-state, robust idempotency, comprehensive route inventory and browser token lifecycle. Containment is not equivalent to implementation of live execution.
Test coverage added: pure mode and basket validation, read-only drawdown projection, account reset/lookup/close isolation, persisted session version, cookie origin guard, built-server smoke for guest/role denial and revoked bearer replay. Full broker simulation and end-to-end hosted validation remain pending.

## 2026-11-24 — continuation and CI repair

- Initial head f956a101bc2276c045169b593cc993abb786a4e1: EMA safety run [45442607640](https://github.com/rehman2671/option-chain-trading-platform_updated/actions/runs/45442607640) failed TypeScript TS2367 and full regression; paper staging run [45442607684](https://github.com/rehman2671/option-chain-trading-platform_updated/actions/runs/45442607684) failed TypeScript. Production bundle and paper container jobs passed.
- Corrected unreachable LIVE_REAL comparison after quarantine (ccb72160); preserved kill-switch precedence and explicit rejection (1b0cd47b); replaced legacy mocked auth fixture with actual persisted user/session (6f1fe899). Existing assertions remain enabled.
- Added owner-scoped atomic manual paper group creation with per-row readback and rollback on duplicate or invalid/unconfirmed write (f9e4e88c, 2a100dbd). Regression verifies successful batch and rollback when later leg collides (0b9e128b). P01-13 moves from outstanding to partial: other multi-leg writers, capital reservation and concurrency remain.
- No claim that repaired head passed CI. PR #144 remains the only active repair batch. Check latest head before merge.

## Consolidated follow-up — 2026-11-25 IST

[Portfolio, capital reservation and risk work package](MEGA_PHASE_01_PORTFOLIO_RESERVATION_RISK.md) records exact affected IDs, implementation boundaries and tests. #146 merged with both workflows green; authoritative latest main counts 12 scoped merged / 37 partial / 1 outstanding. Proposed new batch advances P01-37 to partial only, not complete. Combined scope 12/38/0, zero fully accepted. Historical tables/checkpoints in this file remain as recorded; see tracker latest checkpoint. No live order or deployment.

## Merge rule
Require both exact-head EMA15M safety and paper staging RC workflows complete success (including full regression and lint). Do not modify tests to bypass real safety requirements. If failed, fix or isolate within this mega phase; no arbitrary live release. After merge verify main combined CI. External release issues #17–#22 remain open.

## Integration checkpoint — 2026-11-24

PR #144 exact head 8c65a26485c29435f70eb98d3d96c9056c02c8a9 passed both workflow runs 45449638093 and 45449638090; merged to main 0d7dec455addc2c13271c5869c8eb6439d786fc3. The original scope table remains the historical #144 ledger. Its 12 scoped implementations/tests are merged with PR CI; main combined CI is still pending. Independent #145/#146 advance 22,23,24,31,32,33,35,36 to partial in proposed combined scope only. P01-37 requires actual complete account Greek evidence. Combined proposed counts 12 scoped merged, 37 partial, 1 outstanding, no phase acceptance. See PROJECT_PROGRESS_TRACKER.md for current statuses.

Risk-control follow-up: P01-30/40 already partial, strengthened by durable reset readback, no supervisor secret stored in operator field, truthful local halt action labels and preservation of autonomous position-bearing state when disarmed. No broker cancellation/exit or live release implied. Existing DB or backup rows may contain a former reset secret; owner should rotate QUANT_SUPERVISOR_RESET_KEY via the existing secret settings, review protected historical records and backups, and not expose credentials. No production data accessed or modified. Persistent drawdown, actual portfolio Greek inputs, unified live gateway, account isolation and atomic risk reservations remain open. Regression test added; exact-head CI required before merge.

## 2026-11-25 IST — merged and independent repair checkpoint

- #145 exact-head workflows 45451535514 and 45451535534 passed; merged at 76f01d296f8f6a9dc1cac30a726b846b71c9ea34. #147 exact-head workflows 45455579578 and 45455579558 passed; merged at 1005bb047770e488b6473133659f1e36b1e82141.
- Main scope: 12 scoped implementations, 33 partial, 5 outstanding (23,24,35,36,37). Combined proposed scope across #146/#148 remains 12/37/1. Neither count means full acceptance. #146/#148 paper staging passed, regression pending at checkpoint; no reset of their CI.
- Exposure controller explicit numerical gate now rejects nonfinite Greeks/capital, nonpositive capital/peak, negative margin and invalid position counts, and retains legitimate zero margin rather than substituting 165000. Added negative regression tests; independent repair branch, CI pending. Existing default/synthetic caller risk, direct report input provenance, actual Greek aggregation, actual single-trade risk and full gateway remain unresolved. P01-36/39 scope is partial at most; P01-37 remains outstanding. No additional task acceptance or live release.

## Current integrated scope — 2026-11-25 IST

#148/#149/#150 merged after successful exact-head CI. Main now has 12 scoped implementations merged and 38 partial tasks, no untouched IDs; full acceptance remains pending. Scoped IDs: 07,08,09,11,12,26,34,41,45,46,47,48. All other P01 IDs remain partial. #151 green but merge conflicts; source/tests incorporated into a replacement integration branch, subject to fresh CI. See [gateway integration](MEGA_PHASE_01_GATEWAY_INTEGRATION.md), [durable intent/auth](MEGA_PHASE_01_DURABLE_INTENT_AUTH_RECOVERY.md) and [current tracker](PROJECT_PROGRESS_TRACKER.md). Atomic preparation and reconciliation are integrated internally, but actual broker source, active gateway dispatch and capital release are not authorized. This checkpoint supersedes historical counts and status above.

## Runtime recovery continuation — 2026-11-25 IST

#152 merged with both exact-head workflows passed; #151 closed as superseded. #153 repaired paper staging passed, full regression pending. [Owner binding and runtime recovery](MEGA_PHASE_01_OWNER_BINDING_RUNTIME_RECOVERY.md) records new runtime schema initialization, authenticated owner-only recovery endpoint, account-wide unresolved reservation quarantine, regression fixtures and configuration constraints. Main counts 12 scoped merged / 38 partial / 0 untouched. No full phase acceptance or authorization to dispatch/release. This checkpoint supersedes earlier pending #152 status.

## Combined candidate risk and owner-bound journal continuation — 2026-11-25 IST

#153 exact-head CI passed but documentation conflict prevents independent merge; combined branch on #154 head preserves both packages and test history (all #153 source/test changes copied, detailed reports retained). #154 paper staging and production build passed, full/invariant running. [Authenticated candidate journal](MEGA_PHASE_01_AUTHENTICATED_CANDIDATE_JOURNAL.md) adds server-only risk policy, original-session binding, exact candidate receipt and atomic reservation, rollback and restart tests. One unresolved preparation per account pending independent release. This is non-dispatch internal integration, no live order authority. Main remains 12 scoped merged / 38 partial / 0 untouched. No full acceptance; fresh combined CI required.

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
