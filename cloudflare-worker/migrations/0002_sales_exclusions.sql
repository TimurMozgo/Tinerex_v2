-- Keep test purchases in the audit ledger and REX accounting, but omit them from sales figures.
CREATE TABLE IF NOT EXISTS d1_sales_exclusions (
  code TEXT PRIMARY KEY,
  reason TEXT NOT NULL,
  created_at TEXT NOT NULL
);
