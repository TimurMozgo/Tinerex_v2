-- Apply to a NEW database only. Imported data remains blocked until verification.
CREATE TABLE d1_meta (
 id INTEGER PRIMARY KEY CHECK (id=1), revision INTEGER NOT NULL DEFAULT 0,
 commit_token TEXT NOT NULL DEFAULT '', import_state TEXT NOT NULL DEFAULT 'pending',
 source_hash TEXT NOT NULL DEFAULT '', snapshot_id TEXT NOT NULL DEFAULT ''
);
INSERT INTO d1_meta(id) VALUES(1);
CREATE TABLE d1_collections (
 name TEXT PRIMARY KEY, row_count INTEGER NOT NULL, hidden INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE d1_records (
 collection TEXT NOT NULL REFERENCES d1_collections(name), position INTEGER NOT NULL CHECK(position>0),
 data TEXT NOT NULL CHECK(json_valid(data) AND json_type(data)='array'),
 PRIMARY KEY(collection,position)
);
CREATE TABLE d1_reports (
 id INTEGER PRIMARY KEY AUTOINCREMENT, revision INTEGER NOT NULL, collection TEXT NOT NULL,
 position INTEGER NOT NULL, data TEXT NOT NULL, delivered_at TEXT,
 UNIQUE(revision,collection,position)
);
CREATE INDEX d1_reports_pending ON d1_reports(id) WHERE delivered_at IS NULL;
-- Read-only SQL views for diagnostics/reporting; compatibility rows retain ALL legacy fields.
CREATE VIEW orders AS SELECT collection,position,json_extract(data,'$[0]') code,
 json_extract(data,'$[1]') request_id,json_extract(data,'$[2]') user_id,
 json_extract(data,'$[7]') uah_amount,json_extract(data,'$[8]') quantity,
 json_extract(data,'$[11]') status,data
 FROM d1_records WHERE collection IN ('TinerEX Заявки','TinerEX Черновики') AND position>1;
CREATE VIEW balances AS SELECT position,json_extract(data,'$[0]') user_id,
 json_extract(data,'$[5]') stored_rex,data FROM d1_records
 WHERE collection='TinerEX Пользователи' AND position>1;
