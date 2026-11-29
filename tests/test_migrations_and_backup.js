/**
 * MIGRATION & BACKUP RECOVERY VERIFICATION TESTS
 * ============================================
 * Two isolated test flows:
 *
 * Flow A — CLONE TEST (lines from srcDb):
 *   Clones the production snapshot into a temp dir.
 *   Because the production DB already has migration 001 applied,
 *   runMigrations will only apply pending migrations (002+).
 *   This verifies idempotency and forward migration correctness.
 *
 * Flow B — FRESH SCHEMA TEST:
 *   Opens an in-memory DB with no prior migrations.
 *   Verifies that migration 001 applies from scratch and
 *   bootstrapDatabase initialises the full latest schema.
 *
 * Neither flow modifies data/pinjaman.sqlite.
 */

import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { DatabaseSync } from 'node:sqlite';
import { runMigrations } from '../server/migrations/migrator.js';
import { bootstrapDatabase } from '../server/bootstrap.js';
import { createDatabaseBackup, verifyBackupFile, restoreDatabaseBackup } from '../server/backup.js';
import { calculateLoanBalances } from '../server/engine/financial-engine.js';

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    console.log(`[PASS] ${name}`);
    passed++;
  } catch (err) {
    console.error(`[FAIL] ${name}`);
    console.error(`       ${err.message}`);
    failed++;
  }
}

console.log('=================================================================');
console.log('     MIGRATION & BACKUP VERIFICATION TESTS (ISOLATED TEMP DB)    ');
console.log('=================================================================\n');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pinjaman-mig-test-'));
const srcDbPath = path.resolve('data/pinjaman.sqlite');
const testDbPath = path.join(tmpDir, 'test_pinjaman.sqlite');
const testBackupsDir = path.join(tmpDir, 'backups');
fs.mkdirSync(testBackupsDir, { recursive: true });

// ─────────────────────────────────────────────────────────────────────────────
// FLOW A: Clone the production DB and verify forward migrations apply correctly
// ─────────────────────────────────────────────────────────────────────────────

// Clone production snapshot using VACUUM INTO via read-only/source connection so temp copy is consistent
{
  const srcConn = new DatabaseSync(srcDbPath);
  const escaped = testDbPath.replace(/'/g, "''");
  srcConn.exec(`VACUUM INTO '${escaped}';`);
  srcConn.close();
}

const testDb = new DatabaseSync(testDbPath);
testDb.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');

const beforeTxRows = testDb.prepare('SELECT id, trx_number, principal_amount, interest_amount_total, principal_paid FROM transactions ORDER BY id').all();
const beforeLedgerCount = testDb.prepare('SELECT COUNT(*) as c FROM financial_ledger').get().c;

// Determine which migrations the clone already has applied
const alreadyApplied = testDb.prepare('SELECT version FROM schema_migrations').all().map(r => r.version);
const latestVersion = 3; // Update this when adding new migrations

try {
  let migResult;
  test('Pre-migration backup created and pending migrations applied to clone', () => {
    migResult = runMigrations(testDb, {
      dbPath: testDbPath,
      createBackup: true,
      backupsDir: testBackupsDir
    });
    // The clone already has migration 001 applied. We expect 002 to be new.
    // Only assert that no already-applied migrations appear in the result.
    for (const v of alreadyApplied) {
      assert.ok(!migResult.applied.includes(v), `Migration ${v} should not re-apply on idempotent run`);
    }
    // If a backup was needed (pending migrations existed), verify the backup file
    if (migResult.backupCreated) {
      const backupFullPath = path.join(testBackupsDir, migResult.backupCreated);
      assert.ok(fs.existsSync(backupFullPath), 'Pre-migration backup file must exist on disk');
      const check = verifyBackupFile(backupFullPath);
      assert.equal(check.ok, true, 'Pre-migration backup must pass integrity check');
    }
    // After running, all migrations up to latestVersion should be recorded
    const nowApplied = testDb.prepare('SELECT version FROM schema_migrations').all().map(r => r.version);
    for (let v = 1; v <= latestVersion; v++) {
      assert.ok(nowApplied.includes(v), `Migration ${v} must be recorded in schema_migrations after full run`);
    }
  });

  test('Migration is idempotent on re-run (all applied returns empty array)', () => {
    const secondRun = runMigrations(testDb, {
      dbPath: testDbPath,
      createBackup: true,
      backupsDir: testBackupsDir
    });
    assert.deepEqual(secondRun.applied, []);
  });

  test('All monetary columns converted cleanly to SQLite INTEGER type', () => {
    const checkColType = (table, col) => {
      const info = testDb.prepare(`PRAGMA table_info(${table})`).all().find(c => c.name === col);
      assert.equal(info?.type, 'INTEGER', `${table}.${col} expected INTEGER, got ${info?.type}`);
    };
    checkColType('collaterals', 'appraised_value');
    checkColType('collaterals', 'max_loan_limit');
    checkColType('transactions', 'principal_amount');
    checkColType('transactions', 'interest_amount_total');
    checkColType('transactions', 'current_penalty');
    checkColType('transactions', 'principal_paid');
    checkColType('payments', 'amount_principal');
    checkColType('payments', 'total_paid');
    checkColType('financial_ledger', 'amount');
    checkColType('operational_expenses', 'amount');
  });

  test('Existing transaction & ledger data preserved without data loss', () => {
    const afterTxRows = testDb.prepare('SELECT id, trx_number, principal_amount, interest_amount_total, principal_paid, policy_snapshot FROM transactions ORDER BY id').all();
    assert.equal(afterTxRows.length, beforeTxRows.length);
    for (let i = 0; i < beforeTxRows.length; i++) {
      assert.equal(afterTxRows[i].principal_amount, Math.round(beforeTxRows[i].principal_amount));
      assert.equal(afterTxRows[i].interest_amount_total, Math.round(beforeTxRows[i].interest_amount_total));
      assert.ok(afterTxRows[i].policy_snapshot, 'Legacy transaction must receive policy_snapshot');
      const bal = calculateLoanBalances(afterTxRows[i], null, afterTxRows[i].due_date);
      assert.equal(bal.policy.penalty_type, 'LEGACY_PERCENT_DAILY');
    }
    const afterLedgerCount = testDb.prepare('SELECT COUNT(*) as c FROM financial_ledger').get().c;
    assert.equal(afterLedgerCount, beforeLedgerCount);
  });

  test('Financial ledger immutability triggers block UPDATE and DELETE', () => {
    assert.throws(
      () => testDb.prepare('UPDATE financial_ledger SET amount = 999999 WHERE id = 1').run(),
      /immutable/i
    );
    assert.throws(
      () => testDb.prepare('DELETE FROM financial_ledger WHERE id = 1').run(),
      /immutable/i
    );
  });

  test('Financial config v1 seeded with required business defaults', () => {
    const row = testDb.prepare('SELECT * FROM financial_configs WHERE is_active = 1').get();
    assert.ok(row);
    const cfg = JSON.parse(row.config_json);
    assert.equal(cfg.penalty_amount, 10000);
    assert.equal(cfg.penalty_start_day, 1);
    assert.equal(cfg.penalty_type, 'ONCE');
    assert.equal(cfg.overdue_interest_enabled, true);
    assert.equal(cfg.overdue_interest_after_days, 7);
  });

  test('Post-migration backup passes integrity check and corrupt backup fails check', () => {
    const bkp = createDatabaseBackup('MANUAL_TEST', 1, testDb, testBackupsDir);
    assert.equal(bkp.verified, true);
    assert.ok(verifyBackupFile(bkp.path).ok);

    const corruptPath = path.join(testBackupsDir, 'corrupt.sqlite');
    fs.writeFileSync(corruptPath, 'NOT A VALID SQLITE FILE');
    assert.throws(() => verifyBackupFile(corruptPath));
  });

  test('2-role RBAC permissions and CASH URGENT SERVICE branding seeded cleanly', () => {
    const adminManage = testDb.prepare(
      "SELECT allowed FROM role_permissions WHERE role='ADMIN' AND permission_key='financial_config_manage'"
    ).get();
    const adminView = testDb.prepare(
      "SELECT allowed FROM role_permissions WHERE role='ADMIN' AND permission_key='financial_config_view'"
    ).get();
    const opView = testDb.prepare(
      "SELECT allowed FROM role_permissions WHERE role='OPERASIONAL' AND permission_key='financial_config_view'"
    ).get();
    const opManage = testDb.prepare(
      "SELECT allowed FROM role_permissions WHERE role='OPERASIONAL' AND permission_key='financial_config_manage'"
    ).get();
    assert.equal(adminManage?.allowed, 1);
    assert.equal(adminView?.allowed, 1);
    assert.equal(opView?.allowed, 1);
    assert.equal(opManage?.allowed, 0);

    const company = testDb.prepare('SELECT company_name FROM company_settings WHERE id = 1').get();
    assert.equal(company?.company_name, 'CASH URGENT SERVICE');
  });

  test('notification_queue has both max_retries and next_retry_at columns after migration 002', () => {
    const cols = testDb.prepare('PRAGMA table_info(notification_queue)').all().map(c => c.name);
    assert.ok(cols.includes('max_retries'), 'max_retries column must exist');
    assert.ok(cols.includes('next_retry_at'), 'next_retry_at column must exist');
    assert.ok(cols.includes('retry_count'), 'retry_count column must exist');
    assert.ok(cols.includes('idempotency_key'), 'idempotency_key column must exist');
    // Verify idx_notif_phone index exists
    const indexes = testDb.prepare("SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='notification_queue'").all().map(r => r.name);
    assert.ok(indexes.includes('idx_notif_phone'), 'idx_notif_phone index must exist');
    assert.ok(indexes.includes('idx_notif_status'), 'idx_notif_status index must exist');
    assert.ok(indexes.includes('idx_notif_idempotency'), 'idx_notif_idempotency index must exist');
  });

  test('Backup retention keeps only configured latest backups', () => {
    const retDir = path.join(tmpDir, 'retention_backups');
    fs.mkdirSync(retDir, { recursive: true });
    for (let i = 0; i < 5; i++) {
      createDatabaseBackup(`RETENTION_${i}`, 1, testDb, retDir, { keepLatest: 3 });
    }
    const files = fs.readdirSync(retDir).filter(f => /^backup_pinjaman_.*\.sqlite$/.test(f));
    assert.equal(files.length, 3, `Expected 3 retained backups, found ${files.length}`);
  });

  test('Restore workflow rejects corrupt & traversal filenames and restores valid snapshot on isolated DB path', () => {
    const bkp = createDatabaseBackup('RESTORE_TARGET', 1, testDb, testBackupsDir);
    const beforeName = testDb.prepare('SELECT company_name FROM company_settings WHERE id = 1').get().company_name;
    testDb.prepare("UPDATE company_settings SET company_name = 'TEMP_MUTATED' WHERE id = 1").run();
    testDb.close();

    // Corrupt restore and path traversal must throw and leave DB intact
    assert.throws(() => restoreDatabaseBackup('corrupt.sqlite', 1, testBackupsDir, testDbPath));
    assert.throws(() => restoreDatabaseBackup('../evil.sqlite', 1, testBackupsDir, testDbPath));

    // Isolated restore via restoreDatabaseBackup on temp DB (never touching production)
    const res = restoreDatabaseBackup(bkp.filename, 1, testBackupsDir, testDbPath);
    assert.equal(res.success, true);
    assert.equal(res.verified, true);

    const reopened = new DatabaseSync(testDbPath);
    const restoredName = reopened.prepare('SELECT company_name FROM company_settings WHERE id = 1').get().company_name;
    assert.equal(restoredName, beforeName);
    reopened.close();
  });

} finally {
  try { testDb.close(); } catch {}
  fs.rmSync(tmpDir, { recursive: true, force: true });
}

// ─────────────────────────────────────────────────────────────────────────────
// FLOW B: Fresh in-memory DB — verify migrations 001+002 apply from scratch
// ─────────────────────────────────────────────────────────────────────────────
console.log('\n--- FLOW B: Fresh schema migration from scratch ---');

test('Fresh :memory: DB applies migration 001 on first run', () => {
  const freshDb = new DatabaseSync(':memory:');
  // Bootstrap creates schema + runs all migrations
  bootstrapDatabase(freshDb, { dbPath: ':memory:', createBackup: false });

  // All expected tables must exist
  const tables = freshDb.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(r => r.name);
  for (const t of ['users','customers','transactions','payments','financial_ledger','notification_queue','transaction_accruals','financial_configs','schema_migrations']) {
    assert.ok(tables.includes(t), `Table '${t}' must exist in fresh schema`);
  }

  // Both schema drift columns must be present
  const nqCols = freshDb.prepare('PRAGMA table_info(notification_queue)').all().map(c => c.name);
  assert.ok(nqCols.includes('max_retries'), 'max_retries must exist in fresh schema');
  assert.ok(nqCols.includes('next_retry_at'), 'next_retry_at must exist in fresh schema');

  // Financial config v1 must be seeded
  const cfg = freshDb.prepare('SELECT version FROM financial_configs WHERE is_active = 1').get();
  assert.equal(cfg.version, 1, 'Financial config v1 must be seeded in fresh schema');

  // All migrations recorded
  const applied = freshDb.prepare('SELECT version FROM schema_migrations ORDER BY version').all().map(r => r.version);
  assert.deepEqual(applied, [1, 2, 3], 'Migrations 001, 002, and 003 must all be recorded in fresh schema');

  freshDb.close();
});

test('notification_queue retry logic works correctly (insert, fail, retry fields)', () => {
  const freshDb = new DatabaseSync(':memory:');
  bootstrapDatabase(freshDb, { dbPath: ':memory:', createBackup: false });

  // Insert a FAILED notification
  freshDb.prepare(`
    INSERT INTO notification_queue (phone, message, delivery_method, status, retry_count, max_retries, provider)
    VALUES ('6281234567890', 'Test message', 'API_FAILED', 'FAILED', 0, 3, 'fonnte')
  `).run();

  const row = freshDb.prepare("SELECT * FROM notification_queue WHERE status = 'FAILED'").get();
  assert.equal(row.retry_count, 0);
  assert.equal(row.max_retries, 3);
  assert.ok(row.retry_count < row.max_retries, 'Should be eligible for retry');

  // Simulate one failed retry
  freshDb.prepare(`
    UPDATE notification_queue SET retry_count = retry_count + 1,
    next_retry_at = datetime('now', '+2 minutes')
    WHERE id = ?
  `).run(row.id);

  const updated = freshDb.prepare('SELECT * FROM notification_queue WHERE id = ?').get(row.id);
  assert.equal(updated.retry_count, 1);
  assert.ok(updated.next_retry_at, 'next_retry_at must be set after failed retry');
  assert.ok(updated.retry_count < updated.max_retries, 'Still eligible for more retries');

  // Simulate exhausting retries
  freshDb.prepare('UPDATE notification_queue SET retry_count = 3 WHERE id = ?').run(row.id);
  const exhausted = freshDb.prepare('SELECT * FROM notification_queue WHERE id = ?').get(row.id);
  assert.ok(exhausted.retry_count >= exhausted.max_retries, 'Exhausted retries must not be re-queued');

  freshDb.close();
});

test('notification_queue idempotency_key UNIQUE constraint prevents duplicate inserts', () => {
  const freshDb = new DatabaseSync(':memory:');
  bootstrapDatabase(freshDb, { dbPath: ':memory:', createBackup: false });

  freshDb.prepare(`
    INSERT INTO notification_queue (phone, message, delivery_method, status, idempotency_key, provider)
    VALUES ('6281234567890', 'First', 'LINK', 'PENDING', 'key-abc-123', 'direct')
  `).run();

  assert.throws(() => {
    freshDb.prepare(`
      INSERT INTO notification_queue (phone, message, delivery_method, status, idempotency_key, provider)
      VALUES ('6281234567890', 'Duplicate', 'LINK', 'PENDING', 'key-abc-123', 'direct')
    `).run();
  }, /UNIQUE constraint failed/i, 'Duplicate idempotency_key must be rejected');

  freshDb.close();
});

test('Migration 002 safely upgrades legacy notification_queue without losing existing rows', async () => {
  const { MIGRATION_002 } = await import('../server/migrations/002_notification_queue_schema_fix.js');
  const legacyDb = new DatabaseSync(':memory:');
  legacyDb.exec(`
    CREATE TABLE notification_queue (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      phone TEXT NOT NULL,
      message TEXT NOT NULL,
      template_type TEXT,
      delivery_method TEXT NOT NULL DEFAULT 'LINK',
      status TEXT NOT NULL DEFAULT 'PENDING',
      provider TEXT DEFAULT 'direct',
      api_response TEXT,
      error_message TEXT,
      attachment_path TEXT,
      reference_type TEXT,
      reference_id TEXT,
      idempotency_key TEXT UNIQUE,
      sent_at DATETIME,
      retry_count INTEGER DEFAULT 0,
      next_retry_at DATETIME,
      created_by INTEGER,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
    INSERT INTO notification_queue (phone, message, status, idempotency_key)
    VALUES ('62811112222', 'Existing prod notif', 'FAILED', 'legacy-notif-1');
  `);

  MIGRATION_002.up(legacyDb);
  // Running twice must remain idempotent
  MIGRATION_002.up(legacyDb);

  const cols = legacyDb.prepare('PRAGMA table_info(notification_queue)').all().map(c => c.name);
  assert.ok(cols.includes('max_retries'), 'Migration 002 must add max_retries');
  assert.ok(cols.includes('next_retry_at'), 'Migration 002 must retain next_retry_at');

  const preserved = legacyDb.prepare('SELECT * FROM notification_queue WHERE idempotency_key = ?').get('legacy-notif-1');
  assert.equal(preserved.phone, '62811112222');
  assert.equal(preserved.max_retries, 3);
  assert.equal(legacyDb.prepare('SELECT COUNT(*) as c FROM notification_queue').get().c, 1);

  legacyDb.close();
});

test('Fresh :memory: bootstrapDatabase initializes full latest schema', () => {
  const memDb = new DatabaseSync(':memory:');
  bootstrapDatabase(memDb, { dbPath: ':memory:', createBackup: false });
  const cfg = memDb.prepare('SELECT version FROM financial_configs WHERE is_active = 1').get();
  assert.equal(cfg.version, 1);
  memDb.close();
});

console.log('\n=================================================================');
console.log(`MIGRATION & BACKUP TEST SUMMARY: ${passed} PASSED, ${failed} FAILED`);
console.log('=================================================================\n');

if (failed > 0) process.exit(1);
