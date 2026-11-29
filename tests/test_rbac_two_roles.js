/**
 * TWO-ROLE RBAC & CASH URGENT SERVICE SPECIFICATION TESTS
 * =======================================================
 * Verifies that:
 * 1. Only two roles exist in the database: ADMIN and OPERASIONAL.
 * 2. Any attempt to insert or use legacy roles (OWNER, KASIR, STAFF) violates CHECK constraint.
 * 3. ADMIN role has full operational, financial, and administrative authority.
 * 4. OPERASIONAL role can perform daily tasks (customers, loans, payments, collateral)
 *    but is strictly BLOCKED from administrative endpoints.
 * 5. Company branding defaults to CASH URGENT SERVICE across system.
 */

import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { bootstrapDatabase } from '../server/bootstrap.js';
import { TWO_ROLE_PERMISSIONS } from '../server/migrations/003_cash_urgent_rebrand_and_two_roles.js';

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
console.log('     TWO-ROLE RBAC & CASH URGENT SERVICE TEST SUITE               ');
console.log('=================================================================\n');

const memDb = new DatabaseSync(':memory:');
memDb.exec('PRAGMA foreign_keys = ON;');
bootstrapDatabase(memDb, { dbPath: ':memory:', createBackup: false });

test('Database enforces CHECK(role IN ("ADMIN", "OPERASIONAL"))', () => {
  // Legacy roles must fail CHECK constraint
  for (const invalidRole of ['OWNER', 'KASIR', 'STAFF', 'SUPERADMIN', 'USER']) {
    assert.throws(() => {
      memDb.prepare(`
        INSERT INTO users (username, password_hash, full_name, role)
        VALUES (?, 'hash', 'Test Invalid', ?)
      `).run(`user_${invalidRole.toLowerCase()}`, invalidRole);
    }, /CHECK constraint failed/);
  }

  // Valid 2 roles succeed
  memDb.prepare(`
    INSERT INTO users (username, password_hash, full_name, role)
    VALUES ('test_admin_ok', 'hash', 'Test Admin', 'ADMIN')
  `).run();

  memDb.prepare(`
    INSERT INTO users (username, password_hash, full_name, role)
    VALUES ('test_op_ok', 'hash', 'Test Operasional', 'OPERASIONAL')
  `).run();

  const count = memDb.prepare("SELECT COUNT(*) as c FROM users WHERE role IN ('ADMIN', 'OPERASIONAL')").get().c;
  assert.ok(count >= 2);
});

test('Company settings defaulted to CASH URGENT SERVICE', () => {
  const company = memDb.prepare('SELECT * FROM company_settings WHERE id = 1').get();
  assert.equal(company.company_name, 'CASH URGENT SERVICE');
  assert.equal(company.email, 'info@cashurgentservice.co.id');
  assert.equal(company.logo_url, '/logo.jpg');
});

test('Role permissions matrix only contains ADMIN and OPERASIONAL', () => {
  const strayRoles = memDb.prepare("SELECT DISTINCT role FROM role_permissions WHERE role NOT IN ('ADMIN', 'OPERASIONAL')").all();
  assert.equal(strayRoles.length, 0, 'No stray legacy roles in role_permissions');

  // Verify ADMIN has full access across all registered permissions
  const adminPerms = memDb.prepare("SELECT permission_key, allowed FROM role_permissions WHERE role = 'ADMIN'").all();
  for (const p of adminPerms) {
    assert.equal(p.allowed, 1, `ADMIN must have allowed=1 for ${p.permission_key}`);
  }

  // Verify OPERASIONAL has proper restrictions
  const sensitivePerms = [
    'financial_summary_view',
    'financial_view',
    'financial_config_manage',
    'capital_manage',
    'expense_manage',
    'payment_reverse',
    'collateral_auction_approve',
    'transaction_cancel',
    'transaction_archive',
    'customer_delete',
    'settings_company',
    'settings_users',
    'settings_permissions',
    'audit_log_view',
    'backup_manage',
    'report_export'
  ];

  for (const key of sensitivePerms) {
    const row = memDb.prepare("SELECT allowed FROM role_permissions WHERE role = 'OPERASIONAL' AND permission_key = ?").get(key);
    assert.equal(row?.allowed || 0, 0, `OPERASIONAL must NOT have permission ${key}`);
  }

  // Verify OPERASIONAL has core operational permissions
  const opPerms = [
    'dashboard_view',
    'customer_view',
    'customer_create',
    'customer_edit',
    'collateral_view',
    'collateral_create',
    'collateral_edit',
    'collateral_auction',
    'transaction_view',
    'transaction_create',
    'transaction_approve',
    'transaction_extend',
    'payment_view',
    'payment_create',
    'financial_config_view'
  ];

  for (const key of opPerms) {
    const row = memDb.prepare("SELECT allowed FROM role_permissions WHERE role = 'OPERASIONAL' AND permission_key = ?").get(key);
    assert.equal(row?.allowed, 1, `OPERASIONAL must have permission ${key}`);
  }
});

test('TWO_ROLE_PERMISSIONS definition covers all features', () => {
  assert.ok(TWO_ROLE_PERMISSIONS.length >= 25);
  for (const item of TWO_ROLE_PERMISSIONS) {
    assert.ok(item.key && typeof item.key === 'string');
    assert.ok(Array.isArray(item.roles));
    assert.ok(item.roles.includes('ADMIN'), 'Every permission must be grantable to ADMIN');
  }
});

console.log(`\nTWO-ROLE RBAC TEST SUMMARY: ${passed} PASSED, ${failed} FAILED`);
if (failed > 0) process.exit(1);
