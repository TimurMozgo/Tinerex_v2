import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';

// Keep the existing database path so previous support reply mappings remain available.
const dbPath = path.resolve(process.env.DB_PATH || './data/tinerex.sqlite');
fs.mkdirSync(path.dirname(dbPath), { recursive: true });
export const db = new Database(dbPath);
db.pragma('journal_mode = WAL');
db.exec(`
  CREATE TABLE IF NOT EXISTS support_messages (
    admin_chat_id TEXT NOT NULL,
    admin_message_id INTEGER NOT NULL,
    customer_id TEXT NOT NULL,
    customer_message_id INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (admin_chat_id, admin_message_id)
  );
  CREATE INDEX IF NOT EXISTS idx_support_messages_customer
    ON support_messages(customer_id, created_at DESC);
`);
