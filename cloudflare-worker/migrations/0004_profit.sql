-- Admin's USD buy rate history and the USD purchase cost of each new order (tables are also created on first use).
CREATE TABLE IF NOT EXISTS buy_rates (from_ms INTEGER PRIMARY KEY, rate REAL NOT NULL, set_by TEXT);
CREATE TABLE IF NOT EXISTS order_costs (code TEXT PRIMARY KEY, asset TEXT NOT NULL, uah REAL NOT NULL, cost_usd REAL, created_ms INTEGER NOT NULL);
