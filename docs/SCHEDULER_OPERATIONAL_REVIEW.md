# Scheduler operational review (shared SQLite)

Scope: paper maintenance, current IST daily research and hourly calibration checkpoints, and asynchronous scheduled candidate evaluation. These controls do not establish live readiness, broker exposure, or model quality.

1. A signed-in SUPERADMIN may GET /api/quant/scheduler/operational-status. The response is read-only and no-store. UNKNOWN (503) indicates unverified storage or evidence; REVIEW_REQUIRED indicates an active/failed marker requiring review, not proof that a worker is dead. LOCAL_STATUS_AVAILABLE only means the selected local checkpoints were readable. EMPTY refers to the current window, not historical absence.
2. Do not retry an ambiguous daily claim or clear a RUNNING marker based on age. Manual research is separate and may change research history; do not use it as proof of automatic completion.
3. For an unresolved marker, suspend the affected scheduler by stopping ALL application workers using the database and prevent automatic restarts during review. For an actual hosted deployment, verify worker shutdown through the deployment control plane; no assumed Hostinger dependency.
4. Preserve evidence using the existing WAL-aware verified SQLite backup script with an explicit canonical source and a new destination in a private directory. Verify the reported snapshot digest and retain scheduler timestamps, worker logs and persisted research/audit evidence. Do not copy an active SQLite database file without its WAL.
5. Escalate to a supervisor/developer to compare durable claims against actual worker and database evidence. A backup, old timestamp or callback return does not authorize reset, broker dispatch, retry, capital release or automatic takeover.
6. There is intentionally no reset API or supported offline claim mutation command in this batch. A future explicit reconciliation procedure must establish exclusive worker shutdown and preserve original evidence; until then retain the ambiguous marker. Independent database replicas require a separate coordination service.

Do not change NRML positional holding or live trading safety gates to work around a scheduler incident.
