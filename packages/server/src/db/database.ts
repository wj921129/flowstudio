import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';

export interface DatabaseMigration {
  version: number;
  name: string;
  up: (db: Database.Database) => void;
}

export const CURRENT_DB_VERSION = 4;

export const DEFAULT_DATABASE_MIGRATIONS: DatabaseMigration[] = [
  {
    version: 1,
    name: 'initial_schema',
    up: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS diagrams (
          id TEXT PRIMARY KEY,
          title TEXT NOT NULL,
          description TEXT NOT NULL DEFAULT '',
          thumbnail TEXT NOT NULL DEFAULT '',
          ydoc_state BLOB,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_diagrams_updated_at ON diagrams(updated_at DESC);

        CREATE TABLE IF NOT EXISTS snapshots (
          id TEXT PRIMARY KEY,
          diagram_id TEXT NOT NULL,
          ydoc_state BLOB NOT NULL,
          label TEXT NOT NULL,
          trigger_type TEXT NOT NULL,
          created_at TEXT NOT NULL,
          FOREIGN KEY(diagram_id) REFERENCES diagrams(id) ON DELETE CASCADE
        );

        CREATE INDEX IF NOT EXISTS idx_snapshots_diagram_id ON snapshots(diagram_id, created_at DESC);

        CREATE TABLE IF NOT EXISTS ai_batches (
          batch_id TEXT PRIMARY KEY,
          diagram_id TEXT NOT NULL,
          agent_name TEXT,
          summary TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'active',
          diffs TEXT NOT NULL DEFAULT '[]',
          created_at TEXT NOT NULL,
          FOREIGN KEY(diagram_id) REFERENCES diagrams(id) ON DELETE CASCADE
        );

        CREATE INDEX IF NOT EXISTS idx_ai_batches_diagram_id ON ai_batches(diagram_id, created_at DESC);
      `);
    },
  },
  {
    version: 2,
    name: 'add_edit_sign_and_admin_sessions',
    up: (db) => {
      const cols = db.pragma('table_info(diagrams)') as Array<{ name: string }>;
      if (!cols.some((c) => c.name === 'edit_sign')) {
        db.exec(`ALTER TABLE diagrams ADD COLUMN edit_sign TEXT NOT NULL DEFAULT '';`);
      }
      db.exec(`
        CREATE TABLE IF NOT EXISTS admin_sessions (
          token_hash TEXT PRIMARY KEY,
          expires_at INTEGER NOT NULL,
          created_at TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_admin_sessions_expires_at ON admin_sessions(expires_at);
      `);
    },
  },
  {
    version: 3,
    name: 'add_folders_and_diagram_folder_id',
    up: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS folders (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL UNIQUE,
          sort_order INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_folders_sort_order ON folders(sort_order ASC, created_at ASC);
      `);
      const cols = db.pragma('table_info(diagrams)') as Array<{ name: string }>;
      if (!cols.some((c) => c.name === 'folder_id')) {
        db.exec(`ALTER TABLE diagrams ADD COLUMN folder_id TEXT REFERENCES folders(id) ON DELETE SET NULL;`);
      }
      db.exec(`CREATE INDEX IF NOT EXISTS idx_diagrams_folder_id ON diagrams(folder_id);`);
    },
  },
  {
    version: 4,
    name: 'add_user_signatures_and_owner_sign_hash',
    up: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS user_signatures (
          id TEXT PRIMARY KEY,
          sign_hash TEXT NOT NULL UNIQUE,
          sign_prefix TEXT NOT NULL,
          label TEXT NOT NULL DEFAULT '',
          source TEXT NOT NULL DEFAULT 'self',
          status TEXT NOT NULL DEFAULT 'active',
          created_at TEXT NOT NULL,
          last_used_at TEXT
        );

        CREATE INDEX IF NOT EXISTS idx_user_signatures_status ON user_signatures(status, created_at DESC);
      `);
      const cols = db.pragma('table_info(diagrams)') as Array<{ name: string }>;
      if (!cols.some((c) => c.name === 'owner_sign_hash')) {
        db.exec(`ALTER TABLE diagrams ADD COLUMN owner_sign_hash TEXT NOT NULL DEFAULT '';`);
      }
      db.exec(`CREATE INDEX IF NOT EXISTS idx_diagrams_owner_sign_hash ON diagrams(owner_sign_hash);`);
    },
  },
];

export function runDatabaseMigrations(
  db: Database.Database,
  migrations: DatabaseMigration[] = DEFAULT_DATABASE_MIGRATIONS,
): void {
  const currentVersion = (db.pragma('user_version', { simple: true }) as number) || 0;
  const sorted = [...migrations].sort((a, b) => a.version - b.version);

  for (const migration of sorted) {
    if (migration.version > currentVersion) {
      db.transaction(() => {
        migration.up(db);
      })();
      db.pragma(`user_version = ${migration.version}`);
    }
  }
}

export function initDatabase(dbPath: string = 'data/flowstudio.sqlite'): Database.Database {
  if (dbPath !== ':memory:') {
    const dir = path.dirname(dbPath);
    if (dir && !fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }
  const db = new Database(dbPath);

  db.pragma('journal_mode = WAL');
  db.pragma('busy_timeout = 5000');
  db.pragma('foreign_keys = ON');

  runDatabaseMigrations(db);

  return db;
}
