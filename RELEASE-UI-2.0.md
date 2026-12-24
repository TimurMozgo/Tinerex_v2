# TinerEX UI 2.0 — 24 December 2026

Black theme across Home, Luck, Profile, profile sections and the three checkout stages for Stars and crypto. Remove the light/dark setting and clear the obsolete saved theme preference.

Home keeps the original gold Stars and blue crypto cards side by side, with the daily case below. Luck retains all five original cases and live prices. Case contents use original gift assets, centered titles, colored prize cards and a fixed opening action; case illustrations are omitted from this sheet.

Profile actions use two columns with full-width Support. Inventory shows two gifts per row and distinguishes available gifts from queued withdrawals. The bottom navigation is black, with white active ordinary tabs and gold Luck.

This release updates the frontend only. Backend, API routes, accounting keys, case probabilities, gift assets and business compatibility release 20261222-rewards2 are unchanged.

Validation: 89 existing tests, release consistency checks, local mobile verification at 320 and 390 pixels, checkout flows with local fixtures, case pricing/countdown/disabled states, and removal of stored light-theme preference.
