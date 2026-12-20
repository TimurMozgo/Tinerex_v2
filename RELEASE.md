# TinerEX 20261220-maintenance1

Add a full-screen maintenance view in dark and light themes. Exact copy: «Скоро вернёмся 💙» and «Обновляем Tinerex, чтобы пользоваться приложением было ещё удобнее.» Three dots pulse sequentially; reduced-motion mode uses opacity only. The close button closes Telegram Mini App.

Administrators 6088315974 and 1246079025 control the maintenance switch at the top of the admin panel and retain access. Runtime status is read from Cloudflare KV without a Sheets round trip on session startup. KV propagation may take about a minute; authoritative Sheets transaction guards block customer order creation, receipts, case opening, prize withdrawal and inventory choices immediately after enabling. Existing open clients poll runtime status every 15 seconds, switch to the full-screen gate on MAINTENANCE errors, and reload after reopening. Background fulfillment of existing requests continues.

Validation: 86 automated tests pass. Both themes inspected at 390×844; sequential animation delays 0 / 0.25 / 0.5 seconds verified. Production maintenance remains OFF by default. No real orders, draws or gifts used for testing.
