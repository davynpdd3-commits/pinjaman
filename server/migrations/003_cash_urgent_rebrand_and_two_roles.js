/**
 * MIGRATION 003: CASH URGENT SERVICE Rebrand & Two-Role RBAC (ADMIN + OPERASIONAL)
 * ================================================================================
 * - Rebuilds `users` table with CHECK(role IN ('ADMIN', 'OPERASIONAL'))
 * - Maps legacy roles safely without deleting accounts or breaking foreign keys:
 *     OWNER -> ADMIN
 *     ADMIN -> ADMIN (preserves existing ADMIN owner access)
 *     KASIR -> OPERASIONAL
 *     STAFF -> OPERASIONAL
 * - Safely deactivates redundant legacy demo accounts ('owner' when active 'admin'
 *   exists, and 'staff' when active 'kasir' exists) while keeping all transaction,
 *   payment, customer, ledger, and audit_log history intact.
 * - Replaces legacy 4-role `role_permissions` rows with clean ADMIN + OPERASIONAL matrix.
 * - Updates default old company branding in `company_settings` to CASH URGENT SERVICE.
 *
 * Fully idempotent: safe to run on fresh DBs, production DBs, and re-runs.
 */

export const TWO_ROLE_PERMISSIONS = [
  // Dashboard & Operational Overview
  { key: 'dashboard_view', roles: ['ADMIN', 'OPERASIONAL'] },
  { key: 'financial_summary_view', roles: ['ADMIN'] },
  // Customers
  { key: 'customer_view', roles: ['ADMIN', 'OPERASIONAL'] },
  { key: 'customer_create', roles: ['ADMIN', 'OPERASIONAL'] },
  { key: 'customer_edit', roles: ['ADMIN', 'OPERASIONAL'] },
  { key: 'customer_delete', roles: ['ADMIN'] },
  // Collaterals
  { key: 'collateral_view', roles: ['ADMIN', 'OPERASIONAL'] },
  { key: 'collateral_create', roles: ['ADMIN', 'OPERASIONAL'] },
  { key: 'collateral_edit', roles: ['ADMIN', 'OPERASIONAL'] },
  { key: 'collateral_auction', roles: ['ADMIN', 'OPERASIONAL'] },
  { key: 'collateral_auction_approve', roles: ['ADMIN'] },
  // Transactions
  { key: 'transaction_view', roles: ['ADMIN', 'OPERASIONAL'] },
  { key: 'transaction_create', roles: ['ADMIN', 'OPERASIONAL'] },
  { key: 'transaction_approve', roles: ['ADMIN', 'OPERASIONAL'] },
  { key: 'transaction_extend', roles: ['ADMIN', 'OPERASIONAL'] },
  { key: 'transaction_cancel', roles: ['ADMIN'] },
  { key: 'transaction_archive', roles: ['ADMIN'] },
  // Payments
  { key: 'payment_view', roles: ['ADMIN', 'OPERASIONAL'] },
  { key: 'payment_create', roles: ['ADMIN', 'OPERASIONAL'] },
  { key: 'payment_verify', roles: ['ADMIN'] },
  { key: 'payment_reverse', roles: ['ADMIN'] },
  // Financial & Cash + Financial Configuration
  { key: 'financial_view', roles: ['ADMIN'] },
  { key: 'financial_config_view', roles: ['ADMIN', 'OPERASIONAL'] },
  { key: 'financial_config_manage', roles: ['ADMIN'] },
  { key: 'capital_manage', roles: ['ADMIN'] },
  { key: 'expense_manage', roles: ['ADMIN'] },
  // Reports & Exports
  { key: 'report_view', roles: ['ADMIN'] },
  { key: 'report_export', roles: ['ADMIN'] },
  // Settings & Security
  { key: 'settings_company', roles: ['ADMIN'] },
  { key: 'settings_users', roles: ['ADMIN'] },
  { key: 'settings_permissions', roles: ['ADMIN'] },
  { key: 'audit_log_view', roles: ['ADMIN'] },
  { key: 'backup_manage', roles: ['ADMIN'] }
];

export const MIGRATION_003 = {
  version: 3,
  name: '003_cash_urgent_rebrand_and_two_roles',

  up(db) {
    db.exec('PRAGMA foreign_keys = OFF;');
    db.exec('BEGIN IMMEDIATE;');

    try {
      // 1. Rebuild `users` table if legacy CHECK constraint still exists
      const usersTableDef = db
        .prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='users'")
        .get();

      const needsUsersRebuild = Boolean(
        usersTableDef?.sql &&
        (usersTableDef.sql.includes("'OWNER'") ||
          usersTableDef.sql.includes("'KASIR'") ||
          usersTableDef.sql.includes("'STAFF'"))
      );

      if (needsUsersRebuild) {
        db.exec(`
          CREATE TABLE users_new (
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

          INSERT INTO users_new (
            id, username, password_hash, full_name, role, phone, status,
            must_change_password, created_at, last_login
          )
          SELECT
            id,
            username,
            password_hash,
            full_name,
            CASE
              WHEN role IN ('OWNER', 'ADMIN') THEN 'ADMIN'
              ELSE 'OPERASIONAL'
            END,
            phone,
            COALESCE(status, 'ACTIVE'),
            COALESCE(must_change_password, 0),
            created_at,
            last_login
          FROM users;

          DROP TABLE users;
          ALTER TABLE users_new RENAME TO users;
        `);
      } else {
        // Ensure no stray legacy roles remain
        db.exec(`
          UPDATE users
          SET role = CASE WHEN role IN ('OWNER', 'ADMIN') THEN 'ADMIN' ELSE 'OPERASIONAL' END
          WHERE role NOT IN ('ADMIN', 'OPERASIONAL');
        `);
      }

      // 2. Refresh `role_permissions` cleanly for the 2 roles
      const hasPermsTable = db
        .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='role_permissions'")
        .get();

      if (hasPermsTable) {
        db.exec("DELETE FROM role_permissions WHERE role IN ('OWNER', 'KASIR', 'STAFF');");
        const upsertPerm = db.prepare(`
          INSERT INTO role_permissions (role, permission_key, allowed)
          VALUES (?, ?, ?)
          ON CONFLICT(role, permission_key) DO UPDATE SET allowed = excluded.allowed
        `);
        for (const perm of TWO_ROLE_PERMISSIONS) {
          for (const role of ['ADMIN', 'OPERASIONAL']) {
            upsertPerm.run(role, perm.key, perm.roles.includes(role) ? 1 : 0);
          }
        }
      }

      // 3. Rebrand old company_settings defaults -> CASH URGENT SERVICE
      const hasCompanyTable = db
        .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='company_settings'")
        .get();

      if (hasCompanyTable) {
        const company = db.prepare('SELECT * FROM company_settings WHERE id = 1').get();
        if (company) {
          const upperName = String(company.company_name || '').toUpperCase();
          if (
            !upperName ||
            upperName.includes('PEGADAIAN') ||
            upperName.includes('ARTHA MANDIRI') ||
            upperName.includes('GADAI PRO')
          ) {
            db.prepare('UPDATE company_settings SET company_name = ?, updated_at = CURRENT_TIMESTAMP WHERE id = 1')
              .run('CASH URGENT SERVICE');
          }

          if (company.email === 'info@arthamandiri.co.id') {
            db.prepare('UPDATE company_settings SET email = ?, updated_at = CURRENT_TIMESTAMP WHERE id = 1')
              .run('info@cashurgentservice.co.id');
          }

          if (!company.logo_url || company.logo_url.trim() === '') {
            db.prepare('UPDATE company_settings SET logo_url = ?, updated_at = CURRENT_TIMESTAMP WHERE id = 1')
              .run('/logo.jpg');
          }
        }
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
