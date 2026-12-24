# D1 cutover — 24 December 2026

The production Worker now uses Cloudflare D1 as the business source of truth. Google Sheets receives asynchronous reports; editing report tabs does not change operating balances or settings. Existing admin actions remain available.

A frozen snapshot of all 15 legacy business collections (727 rows including headers) was imported into a new database. Every row and cell, effective REX/crypto balances, inventory, withdrawals, referral openings, archived UAH fields and initial report patches passed verification before activation. The original workbook tabs remain archived and write-frozen. Private snapshots are kept outside Git.

Database: `tinerex-business-20261224`. Apps Script report deployment: version 30. Worker business rules remain `20261222-rewards2`. Never switch writes back to the stale Sheets archive after D1 activation; see `cloudflare-worker/D1-MIGRATION.md`.

Validation: 112 passing tests, JavaScript syntax checks, generated business-engine freshness, full production snapshot/import parity and live `/release` compatibility check. The migration preserves legacy algorithms, so large collection scans and global transaction contention still need performance monitoring. No guaranteed latency target is claimed.

UI changes: anchored training highlights, typing animation, gold navigation buttons and red close confirmation, Telegram haptic feedback, updated support wording, and the Siyaniye pearl banner with a matching button.
