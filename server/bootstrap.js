/**
 * DATABASE BOOTSTRAPPER
 * =====================
 * Clean, cycle-free entry point that runs schema initialization
 * plus versioned migrations (with automatic pre-migration backup).
 */

import { db, initDatabase, getDbPath, getBackupsDir } from './db.js';
import { runMigrations } from './migrations/migrator.js';

export function bootstrapDatabase(targetDb = db, options = {}) {
  const activeDb = targetDb || db;
  const dbPath = options.dbPath ?? (activeDb === db ? getDbPath() : ':memory:');
  const backupsDir = options.backupsDir ?? getBackupsDir();

  // First run versioned migrations if any pre-existing tables need upgrading,
  // or initialize fresh schema + ensure v1 tables exist cleanly.
  const hasTransactions = activeDb
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'transactions'")
    .get();

  let migResult = { applied: [], backupCreated: null };
  if (hasTransactions) {
    migResult = runMigrations(activeDb, {
      dbPath,
      createBackup: options.createBackup !== false,
      backupsDir
    });
  }

  initDatabase(activeDb, { dbPath });

  // Ensure v1 migration & config rows also exist on a brand new empty DB
  migResult = runMigrations(activeDb, {
    dbPath,
    createBackup: options.createBackup !== false,
    backupsDir
  });

  return migResult;
}
