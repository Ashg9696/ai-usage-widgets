import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export function openDb(dbPath, { reset = false } = {}) {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  if (reset) for (const ext of ['', '-wal', '-shm']) fs.rmSync(dbPath + ext, { force: true });

  const db = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    CREATE TABLE IF NOT EXISTS events (
      id TEXT PRIMARY KEY,
      source TEXT NOT NULL,
      model TEXT,
      ts INTEGER NOT NULL,
      input INTEGER DEFAULT 0,
      output INTEGER DEFAULT 0,
      cache_read INTEGER DEFAULT 0,
      cache_write INTEGER DEFAULT 0,
      reasoning INTEGER DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS events_source_ts ON events(source, ts);
    CREATE TABLE IF NOT EXISTS files (
      path TEXT PRIMARY KEY,
      offset INTEGER NOT NULL,
      size INTEGER NOT NULL,
      mtime REAL NOT NULL,
      meta TEXT
    );
    CREATE TABLE IF NOT EXISTS quota (
      source TEXT PRIMARY KEY,
      ts INTEGER NOT NULL,
      data TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS quota_history (
      source TEXT NOT NULL,
      win TEXT NOT NULL,
      ts INTEGER NOT NULL,
      used_percent REAL NOT NULL,
      PRIMARY KEY (source, win, ts)
    );
  `);

  const cols = db.prepare(`PRAGMA table_info(events)`).all().map((c) => c.name);
  if (!cols.includes('cost_cents')) db.exec(`ALTER TABLE events ADD COLUMN cost_cents REAL DEFAULT 0`);

  const st = {
    insertEvent: db.prepare(`INSERT OR REPLACE INTO events
      (id, source, model, ts, input, output, cache_read, cache_write, reasoning, cost_cents)
      VALUES (:id, :source, :model, :ts, :input, :output, :cache_read, :cache_write, :reasoning, :cost_cents)`),
    getFile: db.prepare(`SELECT * FROM files WHERE path = ?`),
    putFile: db.prepare(`INSERT OR REPLACE INTO files (path, offset, size, mtime, meta) VALUES (?, ?, ?, ?, ?)`),
    getQuota: db.prepare(`SELECT * FROM quota WHERE source = ?`),
    putQuota: db.prepare(`INSERT OR REPLACE INTO quota (source, ts, data) VALUES (?, ?, ?)`),
    putQuotaHist: db.prepare(`INSERT OR IGNORE INTO quota_history (source, win, ts, used_percent) VALUES (?, ?, ?, ?)`),
  };

  const DEFAULTS = { model: null, input: 0, output: 0, cache_read: 0, cache_write: 0, reasoning: 0, cost_cents: 0 };
  const insertEvent = (ev) => st.insertEvent.run({ ...DEFAULTS, ...ev });

  return { db, st, insertEvent };
}
