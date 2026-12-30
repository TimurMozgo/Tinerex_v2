CREATE TABLE IF NOT EXISTS purchase_limits (
  asset TEXT PRIMARY KEY,
  min_uah REAL NOT NULL,
  max_uah REAL NOT NULL,
  min_coin REAL NOT NULL,
  max_coin REAL NOT NULL
);
