# Adaptive Swing v2 — Phase 9 isolated NRML paper lifecycle and reconciliation

> **Not a live NRML trading feature.** This is an offline, deterministic **SIMULATION** using simulated broker evidence. It does not connect to Upstox, persist account data, change the existing EMA MIS paper/live paths, place protective stops, place GTT, modify orders, trade overnight or close anything at 15:15.

## Why this phase matters

Expiry- and regime-sensitive research from Phases 3–8 describes possible entries and exits, but **an option held overnight cannot be safely managed only by a target and trailing-stop formula**. A production system must recover after a crash, know the original account and instrument, reconcile actual broker net holdings, distinguish a pending stop cancellation from a confirmed cancellation, prevent duplicate SELL orders, detect partial fills, and escalate expiry or gap risk.

**Phase 9 models those required safety invariants in an isolated paper journal before any broker integration.** It deliberately accepts **only** `SIMULATED_BROKER_FIXTURE` evidence and all outputs keep `brokerAuthenticated=false`, `brokerStopInstalled=false`, `executionAuthorized=false`, and `productionSafe=false`. A mock snapshot saying `ACTIVE_NATIVE_SELL` is not a real protective order. This is a feasibility and regression artifact, not real account verification.

## Lifecycle and fail-closed states

The pure module `src/server/engine/ema15m/adaptivePositionalPaperJournal.ts` exports:

- `emptyAdaptivePositionalPaperJournal()`: create an empty serializable in-memory journal.
- `appendAdaptivePositionalPaperEvent(journal,eventId,event)`: deterministically append a sequenced SHA-256 hash-chain entry, without mutating the input or performing storage/network I/O.
- `replayAdaptivePositionalPaperJournal(journal,asOf,policy,declaredSessions)`: replay and audit the journal at an explicit time. It returns an operator-facing status/reasons, never an order instruction.

Paper events are `OPEN_PAPER_NRML`, `MOCK_BROKER_SNAPSHOT`, `OPTION_L1_OBSERVED`, `RECOVERY_STARTED`, `OPERATOR_EXIT_REVIEW_REQUESTED`, and `SIMULATED_EXIT_FILL`. Unknown events, altered hashes, reordered/duplicate IDs, invalid timestamps and a second open are rejected.

The recorded paper entry is always a **long option** with positive ASK premium, specific `instrumentKey`, stable simulated account scope, expiry, an integer option lot size and an exact multiple-of-lot paper quantity. No MIS-to-NRML conversion is inferred or performed.

### Recovery and reconciliation

After `RECOVERY_STARTED`, the engine clears prior mock snapshots and quotes. It **cannot** go back to `RECONCILED_PAPER_HOLD` without a **newer**, fresh, same-account/contract, full-view `SIMULATED_BROKER_FIXTURE` snapshot plus a later fresh L1 option bid.

A safe simulated hold requires matching net long quantity, zero short quantity, an apparently active SELL protection matching the *remaining* paper quantity, a nonempty mock protection order ID, a positive stop trigger and **zero other unresolved SELL orders**. A cancelled, pending-cancel, rejected, unknown or absent protective stop blocks the simulated "protected" classification. This is still not broker authentication.

### Exit review and simulated fills

- An operator review request records intent but **never creates an order**. No exchange/broker SELL is dispatched.
- Each hypothetical paper fill requires a distinct **post-request** option L1 quote with sufficient recorded bid quantity, no stale delay, a price matching the observed bid and a whole lot. It cannot fill at the stop trigger/option-mid/same earlier quote, exceed outstanding request/position quantity, or reuse the same quote for another fill.
- After a paper partial exit, the old quantity and stop are no longer reconciled. A new mock snapshot is needed before a protected partial-position state can be displayed.
- After the final simulated fill, paper state stays `PAPER_CLOSED_PENDING_RECONCILIATION` until a later mock snapshot reports **zero position and no active/pending SELL protection**. A cancellation *request* alone is not enough.
- Stop breach, expiry proximity (using externally declared session dates), or stress beyond the configured overnight loss limit causes `EXIT_REVIEW`. It does **not** force an exit or claim protection will fill.

### Explicit exchange calendar and restart-safe journaling

The policy has a predeclared maximum snapshot age, quote age, maximum simulated fill delay, minimum sessions before expiry, percentage gap stress and maximum stressed loss in INR. Dates use explicit original session windows instead of inferring 1W=7 tradable days or applying MIS 15:15 square-off to overnight NRML.

Journal hash chaining catches accidental edits in the recorded event sequence. **It is not** a digital signature, independent exchange data authentication, encrypted ledger, ACID database, or proof that files were saved. The caller must **atomically** persist journal writes, back up the records, re-fetch broker state and GTT/orderbook **for any future production implementation**. This PR contains neither durable database migration nor real broker fetching.

## Offline CLI

The script `scripts/audit-adaptive-positional-paper.ts` performs a **read-only** audit of a previously saved *simulated* JSON journal:

```bash
npx tsx scripts/audit-adaptive-positional-paper.ts \
  /secure/simulated-paper-journal.json \
  --as-of 2026-11-16T09:30:00.000Z \
  --policy /secure/predeclared-paper-policy.json \
  --calendar /secure/independently-declared-sessions.json
```

It has **no write or live broker capability**. It prints state, risk and mock reconciliation flags without printing account IDs, raw market data, or contract key. It exits nonzero for invalid/stale/blocking states. The required input is an externally persisted, serialized journal from the pure module. No file is automatically created by the source code; the journal must be supplied.

Illustrative policy structure (**not optimized stop or gap settings**):

```json
{
  "maxSnapshotAgeMinutes": 10,
  "maxQuoteAgeMinutes": 5,
  "minDeclaredSessionsBeforeExpiry": 2,
  "maximumStressedLossINR": 5000,
  "overnightGapStressPercent": 30,
  "maxSimulatedFillDelaySeconds": 30
}
```

These values are for illustration, **not** risk controls suitable for live orders. A broker-native stop does not guarantee a fill price, and a market order is not magically executable at last quote bid.

## Remaining production blockers

1. Obtain and audit authentic licensed historical option L1 time-stamped feed data for OOS performance evaluation (Phases 5–8 are still research only). No real profitability results were produced in this phase.
2. Define a **separate** real NRML architecture requiring explicit user/operator approval, broker account isolation and consistent restart-persistent data with transactional locks and idempotency keys.
3. Authenticate broker positions, orders, untriggered GTT instructions, partial fills and cancel/replace *from the broker's own authoritative API*. This phase has **none** of those connectors.
4. Independently validate exchange/holiday and expiry dates, broker order capabilities, MIS/NRML product handling, after-market placement, lot sizes, execution slippage, margin and regulations.
5. Make sure an actual NRML position can never enter the old MIS 15:15 forced-exit path before any real rollout.

**No production activation, historical edge or broker-operational safety claim is made.** The original MIS paper service and live EMA23/50 execution remain untouched.


## 2026-12-17 — owner-scoped hypothetical portfolio reservation review (staged)
Descendant of #258. #257–258 each passed production build, full regression, invariant safety and paper RC1 smoke; both container jobs failed during Docker Hub OAuth token fetch (HTTP 429) before compilation, including the #257 retry. No check bypass. Adds read-only reservation snapshot inside the existing authenticated owner journal list transaction. Clean simulated HOLD uses residual premium cost; unreconciled, review-required or pending closed scenarios conservatively retain original opening debit until simulated reconciliation, and clean closed scenarios contribute zero. Never credits simulated exit proceeds. Totals and four horizon buckets include unreconciled debit, known journal stress and unknown stress counts; incomplete stress is null, not zero. Browser cross-checks the snapshot against existing validated list, review queue and horizon evidence; owner-keyed panel invalidates on requests/mutations and after 60 seconds from receipt. Structured opening risk preview consumes read-only snapshot reservations, blocks on missing snapshot/unknown stress and retains explicit hypothetical capital, limits, bid/depth inputs. Four authored regression cases; six project/module documents updated; fresh CI required. This is a conservative diagnostic across independent simulations, not an actual shared cash ledger, transactional admission control, verified account capital, automatic capital release or order permission. Existing stress is the journal's modeled loss, not a synchronized portfolio forecast. P01 12/50 formally accepted, 38 partial. Independent evidence, broker and hosted acceptance outstanding; MIS and live NRML gates unchanged.


## 2026-12-19 — atomic hypothetical paper capital admission (staged)
#259 exact head passed all five CI jobs including container; merged #257–259 through 3d7cf502cc8d7563a6ad6ab03915ab585fdd8552. New owner-scoped create-once opt-in admission policy persisted with a SHA-256 integrity digest; authenticated endpoint and explicit dashboard confirmation. Central durable scenario creation uses its existing SQLite immediate write transaction to recompute the latest reservation snapshot, check total/horizon/position debit, hypothetical capital and full-premium-loss ceilings, and insert only if within limits. Unknown modeled stress is not zero: hard admission assumes loss of all reserved premium. No simulated proceeds credit; no client-supplied exposure or quote needed for hard debit admission. Invalid/corrupt evidence, policy tampering during insert, lock contention and overbudget creation fail closed. Unconfigured owners retain existing independent simulation behavior. Five authored regression cases cover separate DB connections, competing writer lock, policy replacement, hierarchy/limits, owner/session isolation and rollback. Six documents updated; fresh CI required. Policy cannot be edited or removed through API; no real funded ledger or broker margin. Reconciliation changes may increase derived reservations after admission; future openings then block rather than forcing exits. This is an admission-time guard, not continuous portfolio enforcement or automatic capital release. Existing paper journal recovery and exit paths remain available. P01 remains 12/50 accepted, 38 partial; independent data, operator review, broker and hosted acceptance outstanding. MIS and live NRML safety gates unchanged.


## 2026-12-20 — portfolio breach monitoring (staged)
#260 passed all five CI jobs and merged at b2a8fa6b757aefb7c2dab3c4d29d3c6518cdaaf9. Owner list now derives hard-limit headroom/excess and revision-bound recovery review targets from the same reservation and admission policy snapshot. Browser independently recomputes diagnostics, polls every 30 seconds while mounted, aborts after 10 seconds, clears unavailable evidence, pauses during journal mutation, and links to existing manual journal review. Unknown modeled stress remains explicit. No background worker, automatic exits, capital release or live authority; existing atomic opening guard remains authoritative. Two regression cases authored; fresh CI pending. P01 remains 12/50 accepted, 38 partial; independent historical, broker and hosted evidence outstanding.


## Durable paper breach incident worker (staged)
Descendant of #261: fixes TS2322 JSX key prop compatibility found in invariant and staging lint. Adds local SQLite incident persistence, unique open incident per owner, immediate transaction observation, repeated breach update, resolution only on valid clear report, and bounded rotating scan of 20 configured active owners per 30-second tick. Opt-in PAPER_BREACH_WORKER_ENABLED=true, disabled in paper staging and locked RC. One authored regression case; fresh CI required. No external notifications, incident dashboard, automatic exits or live authority. Historical incidents retained without pruning in this batch; unavailable evidence leaves open incidents unchanged. P01 remains 12/50 accepted, 38 partial.


## Owner incident history and acknowledgment (staged)
#262 passed all five CI jobs and merged at a4e95c8d6b4acc0e1c9b1d33d244b8f8d8029228. Adds authenticated owner-scoped latest 100 incident history (open first), persistent create-once acknowledgment, expected last-seen conflict protection, independent resolution, dashboard refresh and explicit acknowledgment. Worker configuration shown separately from unverified runtime health. One authored regression case; fresh CI required. No notification delivery, retention cleanup, broker orders or capital release. P01 remains 12/50 accepted, 38 partial.


## Local incident notification outbox and observation health (staged)
Descendant of #263. Atomic OPENED/RESOLVED outbox events keyed by incident and event kind, owner-scoped latest 100 event history, per-owner last worker observation and outcome, dashboard validation and display. Extended lifecycle regression assertions for duplicate prevention. Historical incidents are not backfilled. No external dispatch, delivery retry, or liveness guarantee; those remain pending. Fresh CI required; P01 12/50 accepted, 38 partial. No live authority changes.


## Local notification delivery and retry (staged)
#264 passed 5/5 CI and merged at cae2864cbb746bcc0ff1e34c818d4f83a9fcfdb5. Adds atomic local inbox delivery, bounded 20-event batches, active owner filtering, unique delivery identity, rollback-safe retry with 30-second exponential backoff and five-attempt ceiling, owner inbox display and observation age at render. One regression case authored; fresh CI pending. No external transport, manual dead-letter recovery, independent heartbeat guarantee or live execution. P01 remains 12/50 accepted, 38 partial.


## Exhausted local notification recovery (staged)
Descendant of #265. Owner-scoped exhausted delivery history, authenticated stale-safe retry endpoint, one additional five-attempt cycle per event enforced by persistent unique audit, dashboard controls and regression case. No external delivery or independent worker heartbeat added. Fresh CI required; P01 remains 12/50 accepted, 38 partial. No live authority changes.
