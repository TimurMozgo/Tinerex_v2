# D1 migration

`DATA_BACKEND` defaults to `sheets`. Setting it to `d1` routes **all** business actions to the `DB` binding, including schedulers, operators, inventory, withdrawals, referral rewards and Stars gift leases. There is deliberately no write fallback to Sheets. Authentication and price validation remain in the Worker.

The business engine is generated from `google-apps-script/TinerexInstall.gs` by `npm run build:d1`. The adapter preserves every legacy column and applies one atomic D1 batch to the operation, balances and report outbox. A global revision check retries concurrent conflicts up to eight times; exhausted requests return 503. Retrying uses the original request ID. A verified import and matching business-source hash are required before serving D1 actions.

## Current limits

This first migration retains the existing business algorithms to avoid changing balances during the move. Collections are loaded on demand; the append-only audit log is not scanned. Orders, users and openings still use the old collection scans in memory. It removes synchronous Apps Script/Sheets from the request path, but is **not a promise of constant-time queries or measured production latency**. Large histories and concurrent load need staging benchmarks before enabling production. A native indexed-query implementation can follow after migration parity is established. Global revision contention and row-number shifts when moving drafts are known scaling limits.

## Local checks

Run `npm run test:d1`, `npm test`, `npm run check`, and `node scripts/check-release.mjs`. The D1 tests use real SQLite transactions with a D1 API adapter, not a deployed Cloudflare database. They do not certify Cloudflare latency or production data parity.

## Verified cutover procedure

1. Create a **new** D1 database; add `[[d1_databases]]` with `binding="DB"`, its actual name/ID and `migrations_dir="migrations"` to the deployment config. Do not invent an ID or reuse an unrelated database. Keep `DATA_BACKEND="sheets"` until final verification.
2. Install both `TinerexInstall.gs` and `D1Reports.gs`. Pause Worker cron and all other old writers. Temporarily stop requests, including admins: normal maintenance alone allows admin writes. Set Apps Script property `D1_CUTOVER_FROZEN=1`; it blocks both legacy transports. Drain in-flight requests and external gift sends. Resolve or preserve uncertain gift leases; never resend an uncertain gift automatically.
3. Manually run `exportD1Snapshot`. It creates a private base64 snapshot tab in the bound workbook, preserves all `TinerEX ` tabs, and sets `D1_SNAPSHOT_ID`. Keep the old workbook intact. Copy the export tab, decode its ordered chunks, and save the JSON into ignored `work/`; it contains personal/financial data. Never commit it or put it in public assets.
4. Run `node scripts/d1-migration.mjs prepare work/snapshot.json work/d1-import`. Inspect the manifest (effective REX in tenths, crypto balances, gifts, withdrawals, referral openings and archived UAH). Missing IDs, malformed rows and reconciliation errors stop preparation.
5. Apply `migrations/0001_business.sql` and the generated `import.sql` to the NEW DB. They leave it `pending`; no runtime traffic can use it. A failed partial import must be discarded and retried in another clean staging database, not merged into a live DB.
6. Execute the generated `verify.sql` against that database and save the JSON result. Run `node scripts/d1-migration.mjs verify work/snapshot.json work/d1-result.json work/d1-import`. It compares every cell, row position, collection, snapshot identity and recomputed balances. Only a match produces `activate.sql`. Apply it and confirm exactly one metadata row changed to `verified`.
7. Enable `DATA_BACKEND="d1"`, publish the approved Worker, then run authenticated staging/smoke checks before reopening traffic and cron. Keep legacy writers frozen. No automatic fallback is allowed: once D1 accepts writes, the old workbook is stale. Roll back code against D1, or freeze and perform a separately verified reverse migration; never simply switch writes back to Sheets.

## Reports and ongoing operations

The scheduled job delivers up to 10 pending row patches per tick through the existing signed transport. It sends no request-time Sheets writes. Receipts must acknowledge the exact batch; failure leaves durable pending rows for retry. Apps Script writes separate `D1 TinerEX …` report tabs; version numbers reject duplicate/older deliveries. Original tabs stay archived. Report columns are a version column plus original fields; row 2 contains the original headers. **Editing reports does not edit working balances/settings.** Use the existing admin operations, or a separately audited D1 operation where no admin endpoint exists.

Monitor pending report count/oldest age, D1 errors and revision retries before release. Initial reports may take many minutes for large exports; report latency must not be confused with missing operational data. Retain the export and outbox until parity is verified. Report delivery never triggers payments or gift sends.

After business-rule changes regenerate the engine, test it, and deliberately update the verified source hash as part of a reviewed migration. A mismatch fails closed rather than silently running an unverified ruleset.


