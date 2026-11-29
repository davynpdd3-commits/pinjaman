/**
 * VERSIONED DATABASE MIGRATION RUNNER
 * ====================================
 * Runs pending schema migrations cleanly with:
 * - Version tracking in `schema_migrations`
 * - Automatic verified backup before modifying an existing non-empty file database
 */

import fs from 'fs';
import { createDatabaseBackup } from '../backup.js';
import { MIGRATION_001 } from './001_configurable_financial_and_integrity.js';
import { MIGRATION_002 } from './002_notification_queue_schema_fix.js';
import { MIGRATION_003 } from './003_cash_urgent_rebrand_and_two_roles.js';

const MIGRATIONS = [
  MIGRATION_001,
  MIGRATION_002,
  MIGRATION_003
];

/**
 * Ensures `schema_migrations` exists and executes any unapplied migrations.
 *
 * @param {import('node:sqlite').DatabaseSync} targetDb
 * @param {Object} [options]
 * @param {string} [options.dbPath] - File path of DB (':memory:' skips disk backup)
 * @param {boolean} [options.createBackup=true] - Whether to create pre-migration backup
 * @param {string} [options.backupsDir] - Optional custom backups directory
 * @returns {Object} { applied: number[], backupCreated: string|null }
 */
export function runMigrations(targetDb, options = {}) {
  const { dbPath = ':memory:', createBackup = true, backupsDir = null } = options;

  targetDb.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `);

  const appliedVersions = new Set(
    targetDb.prepare('SELECT version FROM schema_migrations').all().map(r => r.version)
  );

  const pending = MIGRATIONS.filter(m => !appliedVersions.has(m.version));
  if (pending.length === 0) {
    return { applied: [], backupCreated: null };
  }

  let backupFilename = null;

  // Guard: If running against an existing file DB that already has core tables, create verified backup first!
  const isFileDb = dbPath && dbPath !== ':memory:' && fs.existsSync(dbPath);
  if (isFileDb && createBackup) {
    const existingTables = targetDb
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'transactions'")
      .get();

    if (existingTables) {
      const backupRes = createDatabaseBackup('PRE_MIGRATION_AUTO', null, targetDb, backupsDir);
      backupFilename = backupRes.filename;
    }
  }

  const appliedNow = [];
  for (const migration of pending) {
    migration.up(targetDb);
    targetDb
      .prepare('INSERT INTO schema_migrations (version, name) VALUES (?, ?)')
      .run(migration.version, migration.name);
    appliedNow.push(migration.version);
  }

  return { applied: appliedNow, backupCreated: backupFilename };
}
