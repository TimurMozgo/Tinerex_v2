# TinerEX 20261220-auto1

Gift withdrawals send automatically after the client confirms. No administrator approval or manual expense input is required. The confirmed opening is the durable queue; Workers start delivery in the background and the minute scheduler recovers unfinished work.

Every send requires a durable single-use claim. Exact catalog, stored recipient, nominal Stars price, and reserve coverage are checked. Insufficient balance or a pre-send service failure keeps the gift queued with a two-minute retry delay. Both administrators receive a durable, deduplicated alert. Explicit non-balance refusals and unknown outcomes require review; unknown outcomes never resend automatically. Successful delivery repairs bookkeeping from the sent ledger without resending.

The owner-authorized smoke test creates at most one 15-Star heart for 6088315974 under a fixed immutable request key. It spends no customer gift fund and awards no Tinerex.

Validation: 81 automated tests passed. Apps Script v23 and Worker 20261220-auto1 published. Real delivery result is recorded separately in ignored work/auto-owner-test.json.
