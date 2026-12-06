# Durable capital reservation and order-intent integrity — 2026-12-06

## Integration baseline
Independent branch from merged main 8c31b386fe002c326a61a0106efbd49824f3c9c1 (#167). At latest observation #168 and #169 remain open; paper staging 47582220004 and 47582769717 passed, production builds and static TypeScript passed, both EMA safety workflows 47582220017 and 47582769677 still running. No merge assumed.

## Implemented P0 increment
- Existing capital reservation primitive now validates bounded account-wide rows (500 maximum), owner/intent identities, positive safe integer paise, state and creation time before new reservation or replay. BigInt sum avoids floating-point aggregate errors. All owners' held and unknown reservations continue to count against the account budget. No release or expiry.
- Immediate transaction verifies inserted reservation and unchanged pre-existing account rows. Unknown retention transition verifies exact resulting state and all existing account rows; failed readback rolls back. Retention does not release funds.
- Read-only local reservation evidence: held/unknown/total paise and count, never broker margin, retry or release authority. Mixed-owner account, malformed rows, future creation time or overflow suppress totals. Existing authenticated owner recovery adapter adds this evidence inside its bound SQLite read transaction.
- Durable intent replay and evidence updates reject inconsistent broker ID, filled quantity, terminal flag, state or observation time; claim/readback checks initial unresolved state and timestamp, evidence update checks immutable intent fields and exact observation timestamp. No order dispatch introduced.
- Five focused regression fixtures: two separate connections to one WAL-backed file and reopen, account-wide budget and owner isolation, injected trigger tampering and rollback, mixed-owner/future evidence rejection, corrupt intent denial, immutable intent write readback. Tests are sequential connection-level coverage, not multi-process race or production-host evidence.

## Acceptance boundaries
500 reservations per account matches the existing recovery inspection bound. Full account snapshot readback chosen conservatively; bounded legacy accounts can be reviewed, exceeding cap denies new preparation and retention mutation. Existing rows are not repaired or deleted. No externally verified equity, NAV, Greek marks, broker contract, fee or calendar evidence added. No shared paper/live capital pool or unified dispatch gateway; no broker calls, actual orders, deployment configuration change, capital release, or NRML interlock bypass. Fresh exact-head CI required. Original 250-task plan preserved; no newly fully accepted task IDs, 50–100 target not achieved.
