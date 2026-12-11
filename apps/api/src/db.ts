import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';

export type DB = Database.Database;

export function openDb(file = path.join(config.dataDir, 'app.db')): DB {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  // Deleted content is overwritten with zeros on disk, not just unlinked from the b-tree.
  db.pragma('secure_delete = ON');
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS documents (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      name_key TEXT NOT NULL,
      version INTEGER NOT NULL DEFAULT 1,
      -- processing | ready | failed | superseded (an old version while its replacement is processed)
      status TEXT NOT NULL,
      error TEXT,
      replaces_id TEXT,
      -- same for every version of one document; citations store it so deleting removes all derived answers
      lineage_id TEXT NOT NULL,
      mime TEXT,
      size INTEGER,
      content_hash TEXT,
      pages INTEGER,
      chunk_count INTEGER NOT NULL DEFAULT 0,
      summary TEXT,
      warnings TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS documents_user ON documents(user_id, name_key);
    CREATE TABLE IF NOT EXISTS chunks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      page INTEGER,
      ord INTEGER NOT NULL,
      text TEXT NOT NULL,
      embedding BLOB NOT NULL,
      embed_model TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS chunks_user_doc ON chunks(user_id, document_id);
    CREATE VIRTUAL TABLE IF NOT EXISTS chunks_fts USING fts5(text, tokenize = 'porter unicode61');
    -- FTS rows share rowid with chunks.id; keep them in step.
    CREATE TRIGGER IF NOT EXISTS chunks_fts_del AFTER DELETE ON chunks BEGIN
      DELETE FROM chunks_fts WHERE rowid = old.id;
    END;
    CREATE TABLE IF NOT EXISTS chats (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      role TEXT NOT NULL,
      content TEXT NOT NULL,
      -- answered | not_found | redacted | error   (assistant messages only)
      status TEXT,
      citations TEXT NOT NULL DEFAULT '[]',
      warnings TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS messages_chat ON messages(chat_id, created_at);
  `);
  return db;
}

/** Flush the WAL into the main file and truncate it, so deleted pages don't linger in the -wal file. */
export function checkpoint(db: DB) {
  try { db.pragma('wal_checkpoint(TRUNCATE)'); } catch { /* busy: next checkpoint will do it */ }
}
