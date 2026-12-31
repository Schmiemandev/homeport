import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

/** Everything homeport stores lives in this one folder: back it up as a whole. */
export function dataDir(): string {
  return path.resolve(/* turbopackIgnore: true */ process.env.HOMEPORT_DATA ?? "./data");
}

/**
 * Each entry moves the database one version up. Never change an entry that has
 * been released: add a new one at the end.
 */
const migrations: string[] = [
  `
  CREATE TABLE settings (name TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
  CREATE TABLE sessions (token_hash TEXT PRIMARY KEY, expires_at INTEGER NOT NULL) STRICT;
  CREATE TABLE login_failures (ip TEXT NOT NULL, at INTEGER NOT NULL) STRICT;
  CREATE TABLE apps (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    package_name TEXT NOT NULL UNIQUE,
    created_at INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE app_keys (
    key TEXT PRIMARY KEY,
    app_id INTEGER NOT NULL REFERENCES apps(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE upload_tokens (
    id INTEGER PRIMARY KEY,
    app_id INTEGER NOT NULL REFERENCES apps(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    created_at INTEGER NOT NULL,
    last_used_at INTEGER
  ) STRICT;
  CREATE TABLE releases (
    id INTEGER PRIMARY KEY,
    app_id INTEGER NOT NULL REFERENCES apps(id) ON DELETE CASCADE,
    version_code INTEGER NOT NULL,
    version_name TEXT NOT NULL,
    min_sdk INTEGER NOT NULL,
    notes TEXT NOT NULL,
    sha256 TEXT NOT NULL,
    size INTEGER NOT NULL,
    certificates TEXT NOT NULL,
    warnings TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('draft', 'published', 'withdrawn')),
    created_at INTEGER NOT NULL,
    published_at INTEGER,
    UNIQUE (app_id, version_code)
  ) STRICT;
  CREATE TABLE devices (
    app_id INTEGER NOT NULL REFERENCES apps(id) ON DELETE CASCADE,
    device_id TEXT NOT NULL,
    label TEXT NOT NULL DEFAULT '',
    version_code INTEGER NOT NULL,
    sdk INTEGER,
    first_seen_at INTEGER NOT NULL,
    last_seen_at INTEGER NOT NULL,
    PRIMARY KEY (app_id, device_id)
  ) STRICT;
  `,
  `
  CREATE TABLE known_browsers (token_hash TEXT PRIMARY KEY, expires_at INTEGER NOT NULL) STRICT;
  `,
  `
  CREATE TABLE registrations (
    package_name TEXT NOT NULL,
    certificate TEXT NOT NULL,
    state TEXT NOT NULL,
    checked_at INTEGER NOT NULL,
    PRIMARY KEY (package_name, certificate)
  ) STRICT;
  `,
  `
  ALTER TABLE upload_tokens ADD COLUMN can_publish INTEGER NOT NULL DEFAULT 0;
  `,
];

export function openDatabase(file: string): DatabaseSync {
  const db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
  // The version is read inside the transaction, so two processes starting at
  // the same moment can't both run a migration.
  db.exec("BEGIN IMMEDIATE");
  try {
    const { user_version: from } = db.prepare("PRAGMA user_version").get() as { user_version: number };
    if (from > migrations.length) {
      throw new Error("The database was made by a newer homeport. Update homeport first.");
    }
    for (const step of migrations.slice(from)) db.exec(step);
    db.exec(`PRAGMA user_version = ${migrations.length}`);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    db.close();
    throw error;
  }
  return db;
}

// Kept on globalThis so hot reloading in development doesn't open it again.
const shared = globalThis as typeof globalThis & { homeportDb?: DatabaseSync };

export function db(): DatabaseSync {
  if (!shared.homeportDb) {
    mkdirSync(dataDir(), { recursive: true, mode: 0o700 });
    shared.homeportDb = openDatabase(path.join(dataDir(), "homeport.db"));
  }
  return shared.homeportDb;
}
