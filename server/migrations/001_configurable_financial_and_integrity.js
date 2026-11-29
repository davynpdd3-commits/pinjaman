/**
 * MIGRATION 001: Configurable Financial Engine + Integer Rupiah + Integrity Tables
 * ==============================================================================
 * - Rebuilds monetary columns from REAL -> INTEGER safely via CAST(ROUND(col) AS INTEGER)
 * - Creates `financial_configs`, `transaction_accruals`, and `notification_queue`
 * - Adds `policy_snapshot`, `config_version`, `interest_mode`, `interest_period`,
 *   `interest_fixed_amount`, `penalty_amount`, `penalty_type`, `version` to transactions
 * - Adds `idempotency_key`, `is_reversal`, `reversed_payment_id` to payments
 * - Adds `must_change_password` to users and `wa_consent` to customers
 * - Adds immutability triggers on `financial_ledger`
 * - Backfills legacy `policy_snapshot` on pre-existing transactions so old loans are untouched
 */

import { getDefaultFinancialConfig, validateFinancialConfig } from '../engine/financial-config.js';

export const MIGRATION_001 = {
  version: 1,
  name: '001_configurable_financial_and_integrity',

  up(db) {
    // PRAGMA foreign_keys MUST be toggled outside an active transaction
    db.exec('PRAGMA foreign_keys = OFF;');
    db.exec('BEGIN IMMEDIATE;');

    try {
      // 1. Add missing columns to existing minor tables safely
      const userCols = db.prepare('PRAGMA table_info(users)').all().map(c => c.name);
      if (!userCols.includes('must_change_password')) {
        db.exec('ALTER TABLE users ADD COLUMN must_change_password INTEGER DEFAULT 0;');
      }

      const custCols = db.prepare('PRAGMA table_info(customers)').all().map(c => c.name);
      if (!custCols.includes('wa_consent')) {
        db.exec('ALTER TABLE customers ADD COLUMN wa_consent INTEGER DEFAULT 1;');
      }

      const backupCols = db.prepare('PRAGMA table_info(backup_history)').all().map(c => c.name);
      if (!backupCols.includes('verified')) {
        db.exec('ALTER TABLE backup_history ADD COLUMN verified INTEGER DEFAULT 0;');
      }
      if (!backupCols.includes('checksum')) {
        db.exec('ALTER TABLE backup_history ADD COLUMN checksum TEXT;');
      }

      // 2. Rebuild `collaterals` (REAL -> INTEGER currency + auction workflow columns)
      const colCols = db.prepare('PRAGMA table_info(collaterals)').all();
      const colValueType = colCols.find(c => c.name === 'appraised_value')?.type;
      const hasAuctionCols = colCols.some(c => c.name === 'auction_status');

      if (colValueType !== 'INTEGER' || !hasAuctionCols) {
        db.exec(`
          CREATE TABLE collaterals_new (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            collateral_code TEXT UNIQUE NOT NULL,
            customer_id INTEGER NOT NULL REFERENCES customers(id),
            type TEXT NOT NULL,
            name TEXT NOT NULL,
            description TEXT,
            serial_number TEXT,
            condition TEXT,
            appraised_value INTEGER NOT NULL,
            max_loan_limit INTEGER NOT NULL,
            storage_location TEXT,
            photos TEXT DEFAULT '[]',
            status TEXT DEFAULT 'STORED',
            auction_status TEXT DEFAULT 'NONE',
            auction_approved_by INTEGER REFERENCES users(id),
            auction_approved_at DATETIME,
            auction_request_note TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
          );

          INSERT INTO collaterals_new (
            id, collateral_code, customer_id, type, name, description,
            serial_number, condition, appraised_value, max_loan_limit,
            storage_location, photos, status, created_at, updated_at
          )
          SELECT
            id, collateral_code, customer_id, type, name, description,
            serial_number, condition,
            CAST(ROUND(appraised_value) AS INTEGER),
            CAST(ROUND(max_loan_limit) AS INTEGER),
            storage_location, photos, status, created_at, updated_at
          FROM collaterals;

          DROP TABLE collaterals;
          ALTER TABLE collaterals_new RENAME TO collaterals;
        `);
      }

      // 3. Rebuild `transactions` (REAL -> INTEGER currency + configurable policy snapshot + version)
      const trxCols = db.prepare('PRAGMA table_info(transactions)').all();
      const trxPrincipalType = trxCols.find(c => c.name === 'principal_amount')?.type;
      const hasSnapshotCol = trxCols.some(c => c.name === 'policy_snapshot');

      if (trxPrincipalType !== 'INTEGER' || !hasSnapshotCol) {
        db.exec(`
          CREATE TABLE transactions_new (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            trx_number TEXT UNIQUE NOT NULL,
            trx_type TEXT NOT NULL CHECK(trx_type IN ('GADAI', 'PINJAMAN_CICILAN')),
            customer_id INTEGER NOT NULL REFERENCES customers(id),
            collateral_id INTEGER REFERENCES collaterals(id),
            principal_amount INTEGER NOT NULL,
            interest_mode TEXT NOT NULL DEFAULT 'FLAT',
            interest_period TEXT NOT NULL DEFAULT 'MONTHLY',
            interest_rate_percent REAL NOT NULL,
            interest_fixed_amount INTEGER NOT NULL DEFAULT 0,
            interest_type TEXT NOT NULL DEFAULT 'MONTHLY',
            tenor_days INTEGER NOT NULL,
            admin_fee INTEGER DEFAULT 0,
            start_date DATE NOT NULL,
            due_date DATE NOT NULL,
            original_due_date DATE NOT NULL,
            interest_amount_total INTEGER NOT NULL,
            penalty_amount INTEGER DEFAULT 10000,
            penalty_type TEXT DEFAULT 'ONCE',
            penalty_rate_percent REAL DEFAULT 0.5,
            grace_period_days INTEGER DEFAULT 0,
            current_penalty INTEGER DEFAULT 0,
            principal_paid INTEGER DEFAULT 0,
            interest_paid INTEGER DEFAULT 0,
            penalty_paid INTEGER DEFAULT 0,
            status TEXT NOT NULL DEFAULT 'ACTIVE',
            config_version INTEGER,
            policy_snapshot TEXT,
            version INTEGER NOT NULL DEFAULT 1,
            notes TEXT,
            created_by INTEGER REFERENCES users(id),
            approved_by INTEGER REFERENCES users(id),
            cancelled_by INTEGER REFERENCES users(id),
            cancellation_reason TEXT,
            digital_docs TEXT DEFAULT '[]',
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
          );

          INSERT INTO transactions_new (
            id, trx_number, trx_type, customer_id, collateral_id,
            principal_amount, interest_mode, interest_period, interest_rate_percent,
            interest_fixed_amount, interest_type, tenor_days, admin_fee,
            start_date, due_date, original_due_date, interest_amount_total,
            penalty_amount, penalty_type, penalty_rate_percent, grace_period_days,
            current_penalty, principal_paid, interest_paid, penalty_paid,
            status, notes, created_by, approved_by, cancelled_by,
            cancellation_reason, digital_docs, created_at, updated_at
          )
          SELECT
            id, trx_number, trx_type, customer_id, collateral_id,
            CAST(ROUND(principal_amount) AS INTEGER),
            'FLAT',
            COALESCE(interest_type, 'MONTHLY'),
            interest_rate_percent,
            0,
            COALESCE(interest_type, 'MONTHLY'),
            tenor_days,
            CAST(ROUND(COALESCE(admin_fee, 0)) AS INTEGER),
            start_date, due_date, original_due_date,
            CAST(ROUND(interest_amount_total) AS INTEGER),
            10000,
            'LEGACY_PERCENT_DAILY',
            COALESCE(penalty_rate_percent, 0.5),
            COALESCE(grace_period_days, 3),
            CAST(ROUND(COALESCE(current_penalty, 0)) AS INTEGER),
            CAST(ROUND(COALESCE(principal_paid, 0)) AS INTEGER),
            CAST(ROUND(COALESCE(interest_paid, 0)) AS INTEGER),
            CAST(ROUND(COALESCE(penalty_paid, 0)) AS INTEGER),
            status, notes, created_by, approved_by, cancelled_by,
            cancellation_reason, digital_docs, created_at, updated_at
          FROM transactions;

          DROP TABLE transactions;
          ALTER TABLE transactions_new RENAME TO transactions;

          CREATE INDEX IF NOT EXISTS idx_transactions_trx_num ON transactions(trx_number);
          CREATE INDEX IF NOT EXISTS idx_transactions_status ON transactions(status);
          CREATE INDEX IF NOT EXISTS idx_transactions_due_date ON transactions(due_date);
        `);
      }

      // 4. Rebuild `payments` (REAL -> INTEGER + idempotency_key + reversal support)
      const payCols = db.prepare('PRAGMA table_info(payments)').all();
      const payTotalType = payCols.find(c => c.name === 'total_paid')?.type;
      const hasIdempotencyCol = payCols.some(c => c.name === 'idempotency_key');

      if (payTotalType !== 'INTEGER' || !hasIdempotencyCol) {
        db.exec(`
          CREATE TABLE payments_new (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            receipt_number TEXT UNIQUE NOT NULL,
            transaction_id INTEGER NOT NULL REFERENCES transactions(id),
            payment_date DATETIME DEFAULT CURRENT_TIMESTAMP,
            payment_type TEXT NOT NULL CHECK(payment_type IN ('CICILAN_POKOK', 'BAYAR_BUNGA', 'PERPANJANGAN', 'BAYAR_DENDA', 'PELUNASAN_TOTAL', 'PELUNASAN_DIPERCEPAT', 'REVERSAL')),
            amount_principal INTEGER DEFAULT 0,
            amount_interest INTEGER DEFAULT 0,
            amount_penalty INTEGER DEFAULT 0,
            total_paid INTEGER NOT NULL,
            payment_method TEXT NOT NULL DEFAULT 'CASH',
            cashier_id INTEGER NOT NULL REFERENCES users(id),
            proof_image_path TEXT,
            notes TEXT,
            verified INTEGER DEFAULT 1,
            idempotency_key TEXT UNIQUE,
            is_reversal INTEGER DEFAULT 0,
            reversed_payment_id INTEGER REFERENCES payments(id),
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
          );

          INSERT INTO payments_new (
            id, receipt_number, transaction_id, payment_date, payment_type,
            amount_principal, amount_interest, amount_penalty, total_paid,
            payment_method, cashier_id, proof_image_path, notes, verified, created_at
          )
          SELECT
            id, receipt_number, transaction_id, payment_date, payment_type,
            CAST(ROUND(COALESCE(amount_principal, 0)) AS INTEGER),
            CAST(ROUND(COALESCE(amount_interest, 0)) AS INTEGER),
            CAST(ROUND(COALESCE(amount_penalty, 0)) AS INTEGER),
            CAST(ROUND(total_paid) AS INTEGER),
            payment_method, cashier_id, proof_image_path, notes, verified, created_at
          FROM payments;

          DROP TABLE payments;
          ALTER TABLE payments_new RENAME TO payments;

          CREATE INDEX IF NOT EXISTS idx_payments_trx ON payments(transaction_id);
          CREATE INDEX IF NOT EXISTS idx_payments_receipt ON payments(receipt_number);
          CREATE INDEX IF NOT EXISTS idx_payments_idempotency ON payments(idempotency_key);
        `);
      }

      // 5. Rebuild `financial_ledger` (REAL -> INTEGER + Immutability Triggers)
      const ledgerCols = db.prepare('PRAGMA table_info(financial_ledger)').all();
      const ledgerAmtType = ledgerCols.find(c => c.name === 'amount')?.type;
      const hasLedgerImmutability = db.prepare(
        "SELECT COUNT(*) as c FROM sqlite_master WHERE type='trigger' AND name='trg_ledger_no_update'"
      ).get().c > 0;

      if (ledgerAmtType !== 'INTEGER' || !hasLedgerImmutability) {
        db.exec(`
          CREATE TABLE financial_ledger_new (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            entry_number TEXT UNIQUE NOT NULL,
            entry_date DATETIME DEFAULT CURRENT_TIMESTAMP,
            category TEXT NOT NULL CHECK(category IN (
              'CAPITAL_IN',
              'CAPITAL_OUT',
              'LOAN_DISBURSEMENT',
              'PRINCIPAL_REPAID',
              'INTEREST_INCOME',
              'PENALTY_INCOME',
              'ADMIN_FEE_INCOME',
              'OPERATIONAL_EXPENSE',
              'AUCTION_PROCEEDS',
              'REVERSAL'
            )),
            amount INTEGER NOT NULL,
            direction TEXT NOT NULL CHECK(direction IN ('IN', 'OUT')),
            is_revenue INTEGER NOT NULL DEFAULT 0,
            is_expense INTEGER NOT NULL DEFAULT 0,
            description TEXT NOT NULL,
            reference_id TEXT,
            created_by INTEGER REFERENCES users(id),
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
          );

          INSERT INTO financial_ledger_new (
            id, entry_number, entry_date, category, amount, direction,
            is_revenue, is_expense, description, reference_id, created_by, created_at
          )
          SELECT
            id, entry_number, entry_date, category,
            CAST(ROUND(amount) AS INTEGER),
            direction, is_revenue, is_expense, description, reference_id, created_by, created_at
          FROM financial_ledger;

          DROP TABLE financial_ledger;
          ALTER TABLE financial_ledger_new RENAME TO financial_ledger;

          CREATE INDEX IF NOT EXISTS idx_ledger_category ON financial_ledger(category);
          CREATE INDEX IF NOT EXISTS idx_ledger_date ON financial_ledger(entry_date);

          CREATE TRIGGER trg_ledger_no_update
          BEFORE UPDATE ON financial_ledger
          BEGIN
            SELECT RAISE(ABORT, 'Financial ledger bersifat immutable dan tidak dapat diubah.');
          END;

          CREATE TRIGGER trg_ledger_no_delete
          BEFORE DELETE ON financial_ledger
          BEGIN
            SELECT RAISE(ABORT, 'Financial ledger bersifat immutable dan tidak dapat dihapus.');
          END;
        `);
      }

      // 6. Rebuild `operational_expenses` (REAL -> INTEGER)
      const expCols = db.prepare('PRAGMA table_info(operational_expenses)').all();
      const expAmtType = expCols.find(c => c.name === 'amount')?.type;

      if (expAmtType !== 'INTEGER') {
        db.exec(`
          CREATE TABLE operational_expenses_new (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            expense_number TEXT UNIQUE NOT NULL,
            expense_date DATE NOT NULL,
            title TEXT NOT NULL,
            category TEXT NOT NULL,
            amount INTEGER NOT NULL,
            receipt_photo_path TEXT,
            notes TEXT,
            created_by INTEGER REFERENCES users(id),
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
          );

          INSERT INTO operational_expenses_new (
            id, expense_number, expense_date, title, category, amount,
            receipt_photo_path, notes, created_by, created_at
          )
          SELECT
            id, expense_number, expense_date, title, category,
            CAST(ROUND(amount) AS INTEGER),
            receipt_photo_path, notes, created_by, created_at
          FROM operational_expenses;

          DROP TABLE operational_expenses;
          ALTER TABLE operational_expenses_new RENAME TO operational_expenses;
        `);
      }

      // 7. Create `financial_configs` (Versioned Financial Policy & History)
      db.exec(`
        CREATE TABLE IF NOT EXISTS financial_configs (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          version INTEGER NOT NULL UNIQUE,
          is_active INTEGER NOT NULL DEFAULT 1,
          config_json TEXT NOT NULL,
          change_note TEXT DEFAULT '',
          changed_by INTEGER REFERENCES users(id),
          changed_by_name TEXT,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS idx_fin_config_active ON financial_configs(is_active);
      `);

      // Seed default configuration v1 if none exists
      const cfgCount = db.prepare('SELECT COUNT(*) as c FROM financial_configs').get().c;
      if (cfgCount === 0) {
        const defaultCfg = getDefaultFinancialConfig();
        db.prepare(`
          INSERT INTO financial_configs (
            version, is_active, config_json, change_note, changed_by_name
          ) VALUES (1, 1, ?, ?, 'SYSTEM')
        `).run(
          JSON.stringify(defaultCfg),
          'Inisialisasi konfigurasi finansial default (Denda Rp10.000 hari ke-1 sekali per periode, tambahan bunga >7 hari mengikuti kontrak).'
        );
      }

      // 8. Create `transaction_accruals` (Idempotent penalty & overdue interest ledger per cycle/day)
      db.exec(`
        CREATE TABLE IF NOT EXISTS transaction_accruals (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          transaction_id INTEGER NOT NULL REFERENCES transactions(id),
          accrual_key TEXT NOT NULL,
          accrual_type TEXT NOT NULL CHECK(accrual_type IN ('PENALTY_ONCE','PENALTY_DAILY','OVERDUE_INTEREST','EXTENSION_INTEREST')),
          cycle_due_date DATE NOT NULL,
          accrual_date DATE NOT NULL,
          amount INTEGER NOT NULL,
          policy_version INTEGER,
          notes TEXT DEFAULT '',
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          UNIQUE(transaction_id, accrual_key)
        );
        CREATE INDEX IF NOT EXISTS idx_accruals_trx ON transaction_accruals(transaction_id);
        CREATE INDEX IF NOT EXISTS idx_accruals_cycle ON transaction_accruals(transaction_id, cycle_due_date);
      `);

      // 9. Create `notification_queue`
      db.exec(`
        CREATE TABLE IF NOT EXISTS notification_queue (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          phone TEXT NOT NULL,
          message TEXT NOT NULL,
          template_type TEXT,
          delivery_method TEXT NOT NULL DEFAULT 'LINK',
          status TEXT NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING','SENT','FAILED','RETRIED','SKIPPED')),
          provider TEXT DEFAULT 'direct',
          api_response TEXT,
          error_message TEXT,
          retry_count INTEGER DEFAULT 0,
          max_retries INTEGER DEFAULT 3,
          attachment_path TEXT,
          reference_type TEXT,
          reference_id TEXT,
          idempotency_key TEXT UNIQUE,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          sent_at DATETIME,
          created_by INTEGER REFERENCES users(id)
        );
        CREATE INDEX IF NOT EXISTS idx_notif_status ON notification_queue(status);
        CREATE INDEX IF NOT EXISTS idx_notif_idempotency ON notification_queue(idempotency_key);
      `);

      // 10. Backfill policy_snapshot on any existing pre-migration transactions
      //     so legacy contracts retain their exact pre-migration formula without retroactive alteration
      const legacyTrxs = db.prepare('SELECT * FROM transactions WHERE policy_snapshot IS NULL').all();
      const baseDefaults = getDefaultFinancialConfig();
      const updateSnapStmt = db.prepare(
        'UPDATE transactions SET config_version = 0, policy_snapshot = ? WHERE id = ?'
      );
      for (const trx of legacyTrxs) {
        const legacySnapshot = validateFinancialConfig({
          ...baseDefaults,
          default_interest_mode: 'FLAT',
          default_interest_period: trx.interest_type || 'MONTHLY',
          default_interest_rate_percent: Number(trx.interest_rate_percent) || 2.5,
          penalty_amount: 10000,
          penalty_type: 'LEGACY_PERCENT_DAILY',
          penalty_rate_percent: Number(trx.penalty_rate_percent) || 0.5,
          grace_period_days: Number(trx.grace_period_days) || 3,
          overdue_interest_enabled: false
        });
        const contractSnap = {
          config_version: 0,
          interest_mode: 'FLAT',
          interest_period: trx.interest_type || 'MONTHLY',
          interest_rate_percent: Number(trx.interest_rate_percent) || 2.5,
          interest_fixed_amount: 0,
          period_calculation_mode: 'FULL_PERIOD',
          penalty_amount: legacySnapshot.penalty_amount,
          penalty_start_day: 1,
          penalty_type: 'LEGACY_PERCENT_DAILY',
          penalty_rate_percent: Number(trx.penalty_rate_percent) || 0.5,
          overdue_interest_enabled: false,
          overdue_interest_after_days: 7,
          overdue_interest_period_mode: 'PROPORTIONAL',
          grace_period_days: Number(trx.grace_period_days) || 3,
          rounding_policy: 'NONE',
          allow_partial_payment: true,
          allow_early_settlement: true,
          early_settlement_interest_mode: 'FULL_CONTRACT_INTEREST',
          early_settlement_discount_percent: 0,
          payment_allocation_priority: ['PENALTY', 'INTEREST', 'PRINCIPAL']
        };
        updateSnapStmt.run(JSON.stringify(contractSnap), trx.id);
      }

      // 11. Seed RBAC permissions added in v1
      const newPerms = [
        { key: 'financial_config_view', roles: ['OWNER', 'ADMIN', 'KASIR'] },
        { key: 'financial_config_manage', roles: ['OWNER'] },
        { key: 'payment_reverse', roles: ['OWNER'] },
        { key: 'collateral_auction_approve', roles: ['OWNER'] }
      ];
      const permStmt = db.prepare(`
        INSERT OR IGNORE INTO role_permissions (role, permission_key, allowed)
        VALUES (?, ?, ?)
      `);
      for (const p of newPerms) {
        for (const r of ['OWNER', 'ADMIN', 'KASIR', 'STAFF']) {
          permStmt.run(r, p.key, p.roles.includes(r) ? 1 : 0);
        }
      }

      // 12. Verify SQLite foreign key consistency before committing
      const fkViolations = db.prepare('PRAGMA foreign_key_check;').all();
      if (fkViolations.length > 0) {
        throw new Error(`Pelanggaran foreign key terdeteksi saat migrasi: ${JSON.stringify(fkViolations)}`);
      }

      db.exec('COMMIT;');
    } catch (err) {
      try { db.exec('ROLLBACK;'); } catch {}
      throw err;
    } finally {
      db.exec('PRAGMA foreign_keys = ON;');
    }
  }
};
