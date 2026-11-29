/**
 * ONE-TIME SCRIPT: Apply pending migrations to production database.
 * Safe: creates automatic backup before modifying.
 * Run: node scripts/run_migration_production.mjs
 */
import { DatabaseSync } from 'node:sqlite';
import { runMigrations } from '../server/migrations/migrator.js';
import { getDbPath } from '../server/db.js';

const dbPath = getDbPath();
console.log('=== PRODUCTION MIGRATION RUNNER ===');
console.log('DB path:', dbPath);

const db = new DatabaseSync(dbPath);

// Pre-migration snapshot
const before = {};
for (const t of ['users','customers','collaterals','transactions','payments','financial_ledger','audit_logs']) {
  try { before[t] = db.prepare('SELECT COUNT(*) as c FROM ' + t).get().c; } catch { before[t] = null; }
}
console.log('Row counts BEFORE:', JSON.stringify(before));

const result = runMigrations(db, { dbPath, createBackup: true });
console.log('Migration result:', JSON.stringify(result, null, 2));

// Post-migration verification
const userCols = db.prepare('PRAGMA table_info(users)').all().map(c => c.name);
const transCols = db.prepare('PRAGMA table_info(transactions)').all().map(c => c.name);
const paymentCols = db.prepare('PRAGMA table_info(payments)').all().map(c => c.name);
const applied = db.prepare('SELECT version, name, applied_at FROM schema_migrations').all();

console.log('users cols:', JSON.stringify(userCols));
console.log('transactions cols (new):', JSON.stringify(transCols.filter(c => ['policy_snapshot','config_version','interest_mode','interest_period','penalty_amount','version'].includes(c))));
console.log('payments cols (new):', JSON.stringify(paymentCols.filter(c => ['idempotency_key','is_reversal','reversed_payment_id'].includes(c))));
console.log('schema_migrations:', JSON.stringify(applied));

const after = {};
for (const t of ['users','customers','collaterals','transactions','payments','financial_ledger','audit_logs']) {
  try { after[t] = db.prepare('SELECT COUNT(*) as c FROM ' + t).get().c; } catch { after[t] = null; }
}
console.log('Row counts AFTER:', JSON.stringify(after));

const unchanged = JSON.stringify(before) === JSON.stringify(after);
console.log('Row counts unchanged:', unchanged ? 'YES ✓' : 'NO — INVESTIGATE!');

db.close();
console.log('=== DONE ===');
