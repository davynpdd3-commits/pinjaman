import { DatabaseSync } from 'node:sqlite';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import bcrypt from 'bcryptjs';
import { TWO_ROLE_PERMISSIONS } from './migrations/003_cash_urgent_rebrand_and_two_roles.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const defaultDataDir = path.join(__dirname, '..', 'data');
const defaultBackupsDir = path.join(__dirname, '..', 'backups');
const defaultUploadsDir = path.join(__dirname, '..', 'uploads');

[defaultDataDir, defaultBackupsDir, defaultUploadsDir].forEach(dir => {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
});

let currentDbPath = process.env.PINJAMAN_DB_PATH
  ? path.resolve(process.env.PINJAMAN_DB_PATH)
  : path.join(defaultDataDir, 'pinjaman.sqlite');

export function openConnection(targetPath = currentDbPath) {
  const dir = path.dirname(targetPath);
  if (targetPath !== ':memory:' && !fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const conn = new DatabaseSync(targetPath);
  conn.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    PRAGMA synchronous = NORMAL;
    PRAGMA busy_timeout = 5000;
  `);
  return conn;
}

export let db = openConnection(currentDbPath);

export function getDbPath() {
  return currentDbPath;
}

export function getBackupsDir() {
  return process.env.PINJAMAN_BACKUPS_DIR
    ? path.resolve(process.env.PINJAMAN_BACKUPS_DIR)
    : defaultBackupsDir;
}

export function closeDatabase() {
  try {
    db.close();
  } catch {
    // already closed
  }
}

export function reopenDatabase(newPath = currentDbPath) {
  closeDatabase();
  currentDbPath = newPath;
  db = openConnection(currentDbPath);
  return db;
}

/**
 * Initializes base schema (for fresh DB) + executes pending migrations.
 */
export function initDatabase(targetDb = db, options = {}) {
  const activeDb = targetDb || db;
  const dbFilePath = options.dbPath ?? (activeDb === db ? currentDbPath : ':memory:');

  // Base DDL (safe idempotent tables)
  activeDb.exec(`
    CREATE TABLE IF NOT EXISTS company_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      company_name TEXT NOT NULL DEFAULT 'CASH URGENT SERVICE',
      slogan TEXT DEFAULT 'Solusi Cepat, Aman & Terpercaya',
      logo_url TEXT DEFAULT '/logo.jpg',
      address TEXT DEFAULT 'Jl. Sudirman No. 88, Pusat Bisnis, Jakarta',
      phone TEXT DEFAULT '021-5551234',
      whatsapp TEXT DEFAULT '081234567890',
      email TEXT DEFAULT 'info@cashurgentservice.co.id',
      primary_color TEXT DEFAULT '#0f766e',
      accent_color TEXT DEFAULT '#d97706',
      currency_symbol TEXT DEFAULT 'Rp',
      default_interest_rate REAL DEFAULT 2.5,
      default_penalty_rate REAL DEFAULT 0.5,
      default_grace_days INTEGER DEFAULT 0,
      footer_receipt_note TEXT DEFAULT 'Barang jaminan yang tidak ditebus/diperpanjang setelah 14 hari jatuh tempo akan dilelang sesuai ketentuan.',
      wa_api_provider TEXT DEFAULT 'direct',
      wa_api_endpoint TEXT DEFAULT '',
      wa_api_token TEXT DEFAULT '',
      wa_template_loan_created TEXT DEFAULT 'Halo {{nama}}, transaksi pinjaman/gadai Anda No: {{no_trx}} senilai {{nominal}} dengan jatuh tempo {{jatuh_tempo}} telah aktif. Terima kasih telah mempercayai {{perusahaan}}.',
      wa_template_due_reminder TEXT DEFAULT 'Halo {{nama}}, pengingat dari {{perusahaan}}: Pinjaman/Gadai No: {{no_trx}} senilai {{nominal}} akan jatuh tempo pada {{jatuh_tempo}}. Mohon lakukan pembayaran/perpanjangan tepat waktu.',
      wa_template_overdue TEXT DEFAULT 'PERINGATAN: Halo {{nama}}, pinjaman No: {{no_trx}} telah melewati jatuh tempo sejak {{jatuh_tempo}}. Denda berjalan saat ini: {{denda}}. Segera hubungi kasir {{perusahaan}} di {{kontak}}.',
      wa_template_payment_receipt TEXT DEFAULT 'PEMBAYARAN DITERIMA: Terima kasih {{nama}}, pembayaran No Kuitansi: {{no_kwt}} untuk transaksi {{no_trx}} senilai {{total_bayar}} (Pokok: {{pokok}}, Bunga: {{bunga}}, Denda: {{denda}}) telah berhasil dibukukan. Sisa pokok: {{sisa_pokok}}.',
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    INSERT OR IGNORE INTO company_settings (id) VALUES (1);

    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      full_name TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('ADMIN', 'OPERASIONAL')),
      phone TEXT,
      status TEXT DEFAULT 'ACTIVE',
      must_change_password INTEGER DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      last_login DATETIME
    );

    CREATE TABLE IF NOT EXISTS role_permissions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      role TEXT NOT NULL,
      permission_key TEXT NOT NULL,
      allowed INTEGER DEFAULT 1,
      UNIQUE(role, permission_key)
    );

    CREATE TABLE IF NOT EXISTS customers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      customer_code TEXT UNIQUE NOT NULL,
      nik TEXT NOT NULL,
      full_name TEXT NOT NULL,
      phone TEXT NOT NULL,
      email TEXT,
      address TEXT NOT NULL,
      occupation TEXT,
      emergency_contact_name TEXT,
      emergency_contact_phone TEXT,
      emergency_contact_relation TEXT,
      ktp_photo_path TEXT,
      selfie_photo_path TEXT,
      status TEXT DEFAULT 'ACTIVE',
      notes TEXT,
      wa_consent INTEGER DEFAULT 1,
      created_by INTEGER REFERENCES users(id),
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS collaterals (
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

    CREATE TABLE IF NOT EXISTS transactions (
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

    CREATE TABLE IF NOT EXISTS payments (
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

    CREATE TABLE IF NOT EXISTS financial_ledger (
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

    CREATE TABLE IF NOT EXISTS operational_expenses (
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

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER,
      user_name TEXT,
      user_role TEXT,
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT,
      description TEXT NOT NULL,
      old_values TEXT,
      new_values TEXT,
      ip_address TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS backup_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      filename TEXT NOT NULL,
      filesize INTEGER NOT NULL,
      backup_type TEXT NOT NULL DEFAULT 'MANUAL',
      status TEXT NOT NULL DEFAULT 'SUCCESS',
      verified INTEGER DEFAULT 0,
      checksum TEXT,
      created_by INTEGER REFERENCES users(id),
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX IF NOT EXISTS idx_customers_code ON customers(customer_code);
    CREATE INDEX IF NOT EXISTS idx_transactions_trx_num ON transactions(trx_number);
    CREATE INDEX IF NOT EXISTS idx_transactions_status ON transactions(status);
    CREATE INDEX IF NOT EXISTS idx_transactions_due_date ON transactions(due_date);
    CREATE INDEX IF NOT EXISTS idx_payments_trx ON payments(transaction_id);
    CREATE INDEX IF NOT EXISTS idx_payments_receipt ON payments(receipt_number);
    CREATE INDEX IF NOT EXISTS idx_ledger_category ON financial_ledger(category);
    CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at);

    CREATE TABLE IF NOT EXISTS transaction_accruals (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      transaction_id INTEGER NOT NULL REFERENCES transactions(id),
      accrual_key TEXT NOT NULL,
      accrual_type TEXT NOT NULL CHECK(accrual_type IN ('PENALTY_ONCE','PENALTY_DAILY','OVERDUE_INTEREST','EXTENSION_INTEREST')),
      cycle_due_date DATE NOT NULL,
      accrual_date DATE NOT NULL,
      amount INTEGER NOT NULL,
      policy_version INTEGER,
      notes TEXT,
      UNIQUE(transaction_id, accrual_key)
    );
    CREATE INDEX IF NOT EXISTS idx_accruals_tx ON transaction_accruals(transaction_id);
    CREATE INDEX IF NOT EXISTS idx_accruals_cycle ON transaction_accruals(cycle_due_date);
    CREATE INDEX IF NOT EXISTS idx_accruals_type ON transaction_accruals(accrual_type);

    CREATE TABLE IF NOT EXISTS notification_queue (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      phone TEXT NOT NULL,
      message TEXT NOT NULL,
      template_type TEXT,
      delivery_method TEXT NOT NULL DEFAULT 'LINK',
      status TEXT NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING','SENT','FAILED','SKIPPED','RETRYING')),
      provider TEXT DEFAULT 'direct',
      api_response TEXT,
      error_message TEXT,
      attachment_path TEXT,
      reference_type TEXT,
      reference_id TEXT,
      idempotency_key TEXT UNIQUE,
      sent_at DATETIME,
      retry_count INTEGER DEFAULT 0,
      max_retries INTEGER DEFAULT 3,
      next_retry_at DATETIME,
      created_by INTEGER REFERENCES users(id),
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_notif_status ON notification_queue(status);
    CREATE INDEX IF NOT EXISTS idx_notif_phone ON notification_queue(phone);
    CREATE INDEX IF NOT EXISTS idx_notif_idempotency ON notification_queue(idempotency_key);
  `);

  // Run migrations synchronously via dynamic helper or exported hook
  // (Executed explicitly via migrateDatabase so backup/safety is controlled)
  if (options.runMigrationsFn) {
    options.runMigrationsFn(activeDb, dbFilePath);
  }

  // Seed initial 2-role accounts if database is completely empty
  const countUsers = activeDb.prepare('SELECT COUNT(*) as count FROM users').get().count;
  if (countUsers === 0) {
    const salt = bcrypt.genSaltSync(10);
    const hasEnvAdminPass = Boolean(process.env.INITIAL_ADMIN_PASSWORD && process.env.INITIAL_ADMIN_PASSWORD.length >= 8);
    const initialAdminPass = hasEnvAdminPass
      ? process.env.INITIAL_ADMIN_PASSWORD
      : 'admin123';

    const insertUser = activeDb.prepare(`
      INSERT INTO users (username, password_hash, full_name, role, phone, must_change_password)
      VALUES (?, ?, ?, ?, ?, ?)
    `);

    // Seed 4 accounts under 2-role system (ADMIN & OPERASIONAL)
    insertUser.run(
      'admin',
      bcrypt.hashSync(initialAdminPass, salt),
      'Administrator Utama (Pemilik)',
      'ADMIN',
      '081211112222',
      hasEnvAdminPass ? 0 : 0
    );

    insertUser.run('owner', bcrypt.hashSync('owner123', salt), 'Owner (Admin Akun)', 'ADMIN', '081299998888', 0);
    insertUser.run('kasir', bcrypt.hashSync('kasir123', salt), 'Kasir (Operasional Akun)', 'OPERASIONAL', '081277776666', 0);
    insertUser.run('staff', bcrypt.hashSync('staff123', salt), 'Staff (Operasional Akun)', 'OPERASIONAL', '081255556666', 0);

    const adminUser = activeDb.prepare('SELECT id FROM users WHERE username = ?').get('admin');
    activeDb.prepare(`
      INSERT INTO financial_ledger (entry_number, category, amount, direction, is_revenue, is_expense, description, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run('JRN-MODAL-001', 'CAPITAL_IN', 100000000, 'IN', 0, 0, 'Setoran Modal Awal Usaha oleh ADMIN', adminUser.id);
  }

  seedDefaultPermissions(activeDb);
}

export function seedDefaultPermissions(activeDb = db) {
  const stmt = activeDb.prepare(`
    INSERT OR IGNORE INTO role_permissions (role, permission_key, allowed)
    VALUES (?, ?, ?)
  `);

  const roles = ['ADMIN', 'OPERASIONAL'];
  for (const perm of TWO_ROLE_PERMISSIONS) {
    for (const r of roles) {
      const allowed = perm.roles.includes(r) ? 1 : 0;
      stmt.run(r, perm.key, allowed);
    }
  }
}
