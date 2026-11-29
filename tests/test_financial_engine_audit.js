/**
 * FINANCIAL ENGINE CORRECTNESS AUDIT
 * ===================================
 * Dedicated tests for:
 * 1. Overdue penalty / interest at exact day boundaries (0, 1, 7, 8, 15 days)
 * 2. Idempotency: recalculating the same overdue transaction must NOT
 *    duplicate penalty or interest accruals.
 * 3. Partial payment: outstanding balance reduces correctly.
 * 4. Full settlement: pays all principal + interest + penalty, marks PAID.
 * 5. transaction_accruals schema & unique constraints.
 * 6. notification_queue schema & required indexes.
 * 7. DB initialization on fresh in-memory DB.
 * 8. DB initialization on existing DB (idempotent).
 * 9. Config service: loading active config, versioning, non-retroactivity.
 *
 * Run: node tests/test_financial_engine_audit.js
 */

import { DatabaseSync } from 'node:sqlite';
import { initDatabase } from '../server/db.js';
import {
  calculateOverdueCharges,
  calculateContractInterest,
  calculateLoanBalances,
  allocatePaymentWithPolicy,
  addCalendarDays,
  normalizeDateStr,
  toIntegerRupiah
} from '../server/engine/financial-engine.js';
import { getDefaultFinancialConfig, validateFinancialConfig, buildContractPolicySnapshot } from '../server/engine/financial-config.js';
import { getActiveFinancialConfig, updateFinancialConfig } from '../server/engine/config-service.js';
import {
  syncSingleTransactionAccruals,
  getPriorCyclesAccruedPenalty,
  evaluateTransactionBalances,
  disburseLoan,
  processPayment
} from '../server/engine/transaction-manager.js';

// ─── Helpers ────────────────────────────────────────────────────────────────

let passed = 0;
let failed = 0;
const failures = [];

function assert(condition, label, extra = '') {
  if (condition) {
    console.log(`  [PASS] ${label}`);
    passed++;
  } else {
    const msg = extra ? `${label} | ${extra}` : label;
    console.error(`  [FAIL] ${msg}`);
    failed++;
    failures.push(msg);
  }
}

function assertEqual(actual, expected, label) {
  const ok = actual === expected;
  assert(ok, label, ok ? '' : `actual=${JSON.stringify(actual)}, expected=${JSON.stringify(expected)}`);
}

function section(title) {
  console.log(`\n${'─'.repeat(60)}`);
  console.log(`  ${title}`);
  console.log('─'.repeat(60));
}

/** Creates a fresh in-memory SQLite DB fully initialized */
function freshDb() {
  const memDb = new DatabaseSync(':memory:');
  memDb.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
  `);
  initDatabase(memDb, { dbPath: ':memory:' });
  return memDb;
}

/** Builds a minimal synthetic transaction object for engine calculations */
function makeTrx({
  id = 1,
  principal = 5_000_000,
  principalPaid = 0,
  interestPaid = 0,
  penaltyPaid = 0,
  currentPenalty = 0,
  tenorDays = 30,
  startDate = '2026-11-01',
  dueDate = '2026-12-01',
  interestTotal = 125_000,
  policySnapshot = null,
  status = 'ACTIVE'
} = {}) {
  const DEFAULT_POLICY = getDefaultFinancialConfig();
  return {
    id,
    trx_number: `TEST-TRX-${id}`,
    trx_type: 'GADAI',
    customer_id: 1,
    principal_amount: principal,
    principal_paid: principalPaid,
    interest_paid: interestPaid,
    penalty_paid: penaltyPaid,
    current_penalty: currentPenalty,
    tenor_days: tenorDays,
    start_date: startDate,
    due_date: dueDate,
    original_due_date: dueDate,
    interest_amount_total: interestTotal,
    status,
    version: 1,
    policy_snapshot: policySnapshot ? JSON.stringify(policySnapshot) : JSON.stringify(DEFAULT_POLICY)
  };
}

// ─── Default policy shorthand ─────────────────────────────────────────────
// buildContractPolicySnapshot converts global config → contract policy snapshot shape
// (fields: interest_mode, interest_period, penalty_type, etc. — NOT default_interest_mode etc.)
const DEFAULT_GLOBAL_CFG = getDefaultFinancialConfig();
const DEFAULT_POLICY = buildContractPolicySnapshot(DEFAULT_GLOBAL_CFG, {}, null);

// ─────────────────────────────────────────────────────────────────────────────
//  SECTION 1: Overdue Penalty at Exact Day Boundaries
// ─────────────────────────────────────────────────────────────────────────────
section('1. Overdue Charges at Exact Day Boundaries');
console.log('  Config: penalty_type=ONCE, penalty_amount=10000, grace_period=0,');
console.log('          penalty_start_day=1, overdue_interest_after_days=7,');
console.log('          interest_rate=2.5% MONTHLY, overdue_interest_enabled=true');

const DUE_DATE = '2026-11-01';
const PRINCIPAL = 5_000_000;

// Case 1a: 0 days overdue — evaluation ON the due date
{
  const r = calculateOverdueCharges({
    dueDate: DUE_DATE,
    asOfDate: '2026-11-01',
    principalAmount: PRINCIPAL,
    remainingPrincipal: PRINCIPAL,
    policy: DEFAULT_POLICY
  });
  assertEqual(r.daysOverdue, 0, '0 days overdue: daysOverdue=0');
  assertEqual(r.billableDays, 0, '0 days overdue: billableDays=0');
  assertEqual(r.basePenaltyAmount, 0, '0 days overdue: penalty=Rp0');
  assertEqual(r.overdueInterestAmount, 0, '0 days overdue: overdueInterest=Rp0');
  assertEqual(r.isOverdue, false, '0 days overdue: isOverdue=false');
}

// Case 1b: 1 day overdue — 1 billable day, penalty_start_day=1 so penalty fires
{
  const r = calculateOverdueCharges({
    dueDate: DUE_DATE,
    asOfDate: '2026-11-02',
    principalAmount: PRINCIPAL,
    remainingPrincipal: PRINCIPAL,
    policy: DEFAULT_POLICY
  });
  assertEqual(r.daysOverdue, 1, '1 day overdue: daysOverdue=1');
  assertEqual(r.billableDays, 1, '1 day overdue: billableDays=1 (no grace period)');
  assertEqual(r.basePenaltyAmount, 10_000, '1 day overdue: ONCE penalty=Rp10,000');
  assertEqual(r.overdueInterestAmount, 0, '1 day overdue: no overdue interest yet (threshold=7)');
}

// Case 1c: 7 days overdue — penalty=Rp10,000, overdue interest NOT yet triggered (billableDays=7, threshold=7, condition is >7)
{
  const r = calculateOverdueCharges({
    dueDate: DUE_DATE,
    asOfDate: '2026-11-08',
    principalAmount: PRINCIPAL,
    remainingPrincipal: PRINCIPAL,
    policy: DEFAULT_POLICY
  });
  assertEqual(r.daysOverdue, 7, '7 days overdue: daysOverdue=7');
  assertEqual(r.billableDays, 7, '7 days overdue: billableDays=7');
  assertEqual(r.basePenaltyAmount, 10_000, '7 days overdue: ONCE penalty=Rp10,000');
  // billableDays(7) > afterDays(7) is FALSE → no overdue interest at exactly 7
  assertEqual(r.overdueInterestAmount, 0, '7 days overdue: no extra interest (billableDays=7 is NOT >7)');
}

// Case 1d: 8 days overdue — penalty=Rp10,000 + 1 day of extra contractual interest
// Extra interest: 1 extra day, PROPORTIONAL, 2.5%/30 days × Rp5,000,000 = 125000/30 = 4167 (rounded)
{
  const r = calculateOverdueCharges({
    dueDate: DUE_DATE,
    asOfDate: '2026-11-09',
    principalAmount: PRINCIPAL,
    remainingPrincipal: PRINCIPAL,
    policy: DEFAULT_POLICY
  });
  assertEqual(r.daysOverdue, 8, '8 days overdue: daysOverdue=8');
  assertEqual(r.billableDays, 8, '8 days overdue: billableDays=8');
  assertEqual(r.basePenaltyAmount, 10_000, '8 days overdue: ONCE penalty=Rp10,000');
  assertEqual(r.extraInterestDays, 1, '8 days overdue: extraInterestDays=1');
  // 2.5% * 5,000,000 / 30 = 125,000 / 30 ≈ 4167 (BigInt half-up)
  const expectedExtra = Math.round(125_000 / 30); // = 4167
  assertEqual(r.overdueInterestAmount, expectedExtra, `8 days overdue: extra interest=${expectedExtra} (2.5%/30d × Rp5M)`);
  assert(r.overdueInterestEnabled, '8 days overdue: overdueInterestEnabled=true');
}

// Case 1e: 15 days overdue — penalty remains ONCE=Rp10,000, 8 extra interest days
// Extra: 8 days × (2.5%/30) × 5M = 8 × 4167 = 33333 (BigInt proportional)
{
  const r = calculateOverdueCharges({
    dueDate: DUE_DATE,
    asOfDate: '2026-11-16',
    principalAmount: PRINCIPAL,
    remainingPrincipal: PRINCIPAL,
    policy: DEFAULT_POLICY
  });
  assertEqual(r.daysOverdue, 15, '15 days overdue: daysOverdue=15');
  assertEqual(r.billableDays, 15, '15 days overdue: billableDays=15');
  assertEqual(r.basePenaltyAmount, 10_000, '15 days overdue: ONCE penalty still=Rp10,000 (not compounding)');
  assertEqual(r.extraInterestDays, 8, '15 days overdue: extraInterestDays=8');
  // 2.5% × 5,000,000 × 8 / 30 = 1,000,000 × 8 / 30 / 400 = 33333
  // Using BigInt proportional: scaledRatioInt(5000000 * 8, 25000, 1000000 * 30) = 33333
  const expectedExtra15 = Math.round(5_000_000 * 8 * 0.025 / 30); // 33333
  assertEqual(r.overdueInterestAmount, expectedExtra15,
    `15 days overdue: extra interest=${expectedExtra15} (2.5%/30d × Rp5M × 8 days)`);
}

// ─────────────────────────────────────────────────────────────────────────────
//  SECTION 2: Idempotency — Recalculate must NOT double-charge accruals
// ─────────────────────────────────────────────────────────────────────────────
section('2. Accrual Idempotency (No Duplicate Penalty/Interest)');

{
  const testDb = freshDb();
  const cfg = getActiveFinancialConfig(testDb);
  const ownerUser = testDb.prepare("SELECT * FROM users WHERE role IN ('ADMIN', 'OWNER')").get();
  const customer = testDb.prepare("SELECT * FROM customers LIMIT 1").get() ||
    (() => {
      testDb.prepare(`
        INSERT INTO customers (customer_code, nik, full_name, phone, address, created_by)
        VALUES ('NSB-IDEM-001','3200000000000001','Test Nasabah','08111111111','Jl Test',?)
      `).run(ownerUser.id);
      return testDb.prepare("SELECT * FROM customers ORDER BY id DESC LIMIT 1").get();
    })();

  // Create a loan that is 10 days overdue
  const loanDisbursed = disburseLoan({
    data: {
      trx_type: 'GADAI',
      principal_amount: 5_000_000,
      interest_mode: 'FLAT',
      interest_period: 'MONTHLY',
      interest_rate_percent: 2.5,
      tenor_days: 1,  // due tomorrow from start
      start_date: '2026-11-01',
      admin_fee: 0,
    },
    customer,
    user: ownerUser,
    targetDb: testDb
  });

  const trx = testDb.prepare('SELECT * FROM transactions WHERE id = ?').get(loanDisbursed.trxId);

  // Sync accruals: first run
  syncSingleTransactionAccruals(trx, '2026-11-12', testDb); // 11 days overdue
  const countAfterFirst = testDb.prepare(
    'SELECT COUNT(*) as c FROM transaction_accruals WHERE transaction_id = ?'
  ).get(trx.id).c;
  const sumAfterFirst = testDb.prepare(
    'SELECT COALESCE(SUM(amount),0) as s FROM transaction_accruals WHERE transaction_id = ?'
  ).get(trx.id).s;

  // Sync accruals: second run (same date) — must be idempotent
  syncSingleTransactionAccruals(trx, '2026-11-12', testDb);
  const countAfterSecond = testDb.prepare(
    'SELECT COUNT(*) as c FROM transaction_accruals WHERE transaction_id = ?'
  ).get(trx.id).c;
  const sumAfterSecond = testDb.prepare(
    'SELECT COALESCE(SUM(amount),0) as s FROM transaction_accruals WHERE transaction_id = ?'
  ).get(trx.id).s;

  // Sync accruals: third run (same date) — still idempotent
  syncSingleTransactionAccruals(trx, '2026-11-12', testDb);
  const countAfterThird = testDb.prepare(
    'SELECT COUNT(*) as c FROM transaction_accruals WHERE transaction_id = ?'
  ).get(trx.id).c;

  assertEqual(countAfterSecond, countAfterFirst,
    `Idempotency: accrual row count unchanged after 2nd sync (count=${countAfterFirst})`);
  assertEqual(countAfterThird, countAfterFirst,
    `Idempotency: accrual row count unchanged after 3rd sync (count=${countAfterFirst})`);
  assertEqual(sumAfterSecond, sumAfterFirst,
    `Idempotency: total accrued amount unchanged after 2nd sync (sum=${sumAfterFirst})`);
  assert(sumAfterFirst > 0, `Idempotency: accruals are non-zero (sum=${sumAfterFirst})`);

  // Verify unique constraint: attempt direct duplicate insert must fail
  let uniqueConstraintHeld = false;
  try {
    const penaltyKey = `PENALTY_ONCE:due=${trx.due_date}`;
    testDb.prepare(`
      INSERT INTO transaction_accruals
        (transaction_id, accrual_key, accrual_type, cycle_due_date, accrual_date, amount)
      VALUES (?, ?, 'PENALTY_ONCE', ?, '2026-11-12', 10000)
    `).run(trx.id, penaltyKey, trx.due_date);
  } catch (e) {
    if (e.message && (e.message.includes('UNIQUE') || e.message.includes('unique'))) {
      uniqueConstraintHeld = true;
    }
  }
  assert(uniqueConstraintHeld, 'transaction_accruals UNIQUE(transaction_id, accrual_key) constraint enforced');
  testDb.close();
}

// ─────────────────────────────────────────────────────────────────────────────
//  SECTION 3: Partial Payment — Outstanding Balance Reduces Correctly
// ─────────────────────────────────────────────────────────────────────────────
section('3. Partial Payment Reduces Outstanding Balance Correctly');

{
  const testDb = freshDb();
  const ownerUser = testDb.prepare("SELECT * FROM users WHERE role IN ('ADMIN', 'OWNER')").get();
  testDb.prepare(`
    INSERT INTO customers (customer_code, nik, full_name, phone, address, created_by)
    VALUES ('NSB-PAY-001','3200000000000002','Nasabah Bayar','08122222222','Jl Bayar',?)
  `).run(ownerUser.id);
  const customer = testDb.prepare("SELECT * FROM customers ORDER BY id DESC LIMIT 1").get();

  const loan = disburseLoan({
    data: {
      trx_type: 'GADAI',
      principal_amount: 10_000_000,
      interest_mode: 'FLAT',
      interest_period: 'MONTHLY',
      interest_rate_percent: 2.5,
      tenor_days: 30,
      start_date: '2026-10-01',
      admin_fee: 0,
    },
    customer,
    user: ownerUser,
    targetDb: testDb
  });
  // 10M × 2.5% = 250,000 interest total (1 full period FULL_PERIOD)

  const trxBefore = testDb.prepare('SELECT * FROM transactions WHERE id = ?').get(loan.trxId);
  const cfg = getActiveFinancialConfig(testDb);

  // No overdue on 2026-10-15 (before due 2026-10-31)
  const balBefore = calculateLoanBalances(trxBefore, cfg.config, '2026-10-15');
  assertEqual(balBefore.remainingPrincipal, 10_000_000, 'Before partial payment: remainingPrincipal=10,000,000');
  assertEqual(balBefore.remainingInterest, 250_000, 'Before partial payment: remainingInterest=250,000');
  assertEqual(balBefore.remainingPenalty, 0, 'Before partial payment: remainingPenalty=0');
  assertEqual(balBefore.totalOutstanding, 10_250_000, 'Before partial payment: totalOutstanding=10,250,000');

  // Pay Rp 3,000,000 (partial). Policy priority: PENALTY → INTEREST → PRINCIPAL
  // No penalty, so: 250,000 to interest, 2,750,000 to principal
  const payResult = processPayment({
    transactionId: loan.trxId,
    paymentAmount: 3_000_000,
    paymentType: 'CICILAN_POKOK',
    user: ownerUser,
    asOfDate: '2026-10-15',
    targetDb: testDb
  });

  assertEqual(payResult.duplicate, false, 'Partial payment: not a duplicate');
  assertEqual(payResult.allocatedInterest, 250_000, 'Partial payment: 250,000 allocated to interest first');
  assertEqual(payResult.allocatedPrincipal, 2_750_000, 'Partial payment: 2,750,000 allocated to principal');
  assertEqual(payResult.allocatedPenalty, 0, 'Partial payment: 0 allocated to penalty');
  assertEqual(payResult.is_fully_paid, false, 'Partial payment: not fully paid');
  assertEqual(payResult.remaining_principal, 7_250_000, 'Partial payment: remaining principal=7,250,000');

  // Re-evaluate balances after payment
  const trxAfter = testDb.prepare('SELECT * FROM transactions WHERE id = ?').get(loan.trxId);
  const balAfter = calculateLoanBalances(trxAfter, cfg.config, '2026-10-15');
  assertEqual(balAfter.remainingPrincipal, 7_250_000, 'After partial payment: remainingPrincipal=7,250,000');
  assertEqual(balAfter.remainingInterest, 0, 'After partial payment: interest fully paid');
  assertEqual(balAfter.totalOutstanding, 7_250_000, 'After partial payment: totalOutstanding=7,250,000');

  testDb.close();
}

// ─────────────────────────────────────────────────────────────────────────────
//  SECTION 4: Full Settlement — Must Clear All Components
// ─────────────────────────────────────────────────────────────────────────────
section('4. Full Settlement Clears Principal + Interest + Penalty');

{
  const testDb = freshDb();
  const ownerUser = testDb.prepare("SELECT * FROM users WHERE role IN ('ADMIN', 'OWNER')").get();
  testDb.prepare(`
    INSERT INTO customers (customer_code, nik, full_name, phone, address, created_by)
    VALUES ('NSB-SETTLE-001','3200000000000003','Nasabah Lunas','08133333333','Jl Lunas',?)
  `).run(ownerUser.id);
  const customer = testDb.prepare("SELECT * FROM customers ORDER BY id DESC LIMIT 1").get();

  const loan = disburseLoan({
    data: {
      trx_type: 'GADAI',
      principal_amount: 2_000_000,
      interest_mode: 'FLAT',
      interest_period: 'MONTHLY',
      interest_rate_percent: 2.5,
      tenor_days: 1,  // due next day
      start_date: '2026-11-01',
      admin_fee: 0,
    },
    customer,
    user: ownerUser,
    targetDb: testDb
  });

  // Evaluate 10 days overdue (2026-11-02 due, eval on 2026-11-12)
  // penalty=10,000 (ONCE), extra interest=3 days (days 8,9,10 → extraInterestDays=3)
  // 2.5% × 2M / 30 × 3 = 5000
  const evalDate = '2026-11-12';
  const cfg = getActiveFinancialConfig(testDb);
  const trxFresh = testDb.prepare('SELECT * FROM transactions WHERE id = ?').get(loan.trxId);

  // Sync accruals first
  syncSingleTransactionAccruals(trxFresh, evalDate, testDb);
  const trxAfterSync = testDb.prepare('SELECT * FROM transactions WHERE id = ?').get(loan.trxId);

  const bal = evaluateTransactionBalances(trxAfterSync, evalDate, {}, testDb);
  assert(bal.remainingPrincipal > 0, `Full settle setup: principal outstanding=${bal.remainingPrincipal}`);
  assert(bal.totalOutstanding > 0, `Full settle setup: totalOutstanding=${bal.totalOutstanding}`);

  // Full settlement: pay exactly totalOutstanding
  const settleResult = processPayment({
    transactionId: loan.trxId,
    paymentAmount: bal.totalOutstanding,
    paymentType: 'PELUNASAN_TOTAL',
    user: ownerUser,
    asOfDate: evalDate,
    targetDb: testDb
  });

  assertEqual(settleResult.is_fully_paid, true, 'Full settlement: is_fully_paid=true');
  assertEqual(settleResult.remaining_principal, 0, 'Full settlement: remaining_principal=0');
  assertEqual(settleResult.new_status, 'PAID', 'Full settlement: transaction status=PAID');
  assertEqual(settleResult.allocatedPrincipal, 2_000_000, 'Full settlement: principal fully allocated');
  assert(settleResult.allocatedInterest > 0, `Full settlement: interest allocated=${settleResult.allocatedInterest}`);
  assert(settleResult.allocatedPenalty > 0, `Full settlement: penalty allocated=${settleResult.allocatedPenalty}`);

  // Confirm DB status
  const finalTrx = testDb.prepare('SELECT * FROM transactions WHERE id = ?').get(loan.trxId);
  assertEqual(finalTrx.status, 'PAID', 'Full settlement: DB row status=PAID');
  assertEqual(finalTrx.principal_paid, 2_000_000, 'Full settlement: principal_paid=2,000,000 in DB');

  // Attempting another payment must be rejected
  let rejectOk = false;
  try {
    processPayment({
      transactionId: loan.trxId,
      paymentAmount: 1000,
      paymentType: 'CICILAN_POKOK',
      user: ownerUser,
      asOfDate: evalDate,
      targetDb: testDb
    });
  } catch (e) {
    rejectOk = e.message.includes('PAID');
  }
  assert(rejectOk, 'Full settlement: subsequent payment rejected with PAID status error');

  testDb.close();
}

// ─────────────────────────────────────────────────────────────────────────────
//  SECTION 5: transaction_accruals Schema & Unique Constraints
// ─────────────────────────────────────────────────────────────────────────────
section('5. transaction_accruals Schema & Unique Constraints');

{
  const testDb = freshDb();

  // Table must exist
  const tbl = testDb.prepare(
    "SELECT name FROM sqlite_master WHERE type='table' AND name='transaction_accruals'"
  ).get();
  assert(!!tbl, 'transaction_accruals table exists');

  // All required columns
  const cols = testDb.prepare("PRAGMA table_info(transaction_accruals)").all();
  const colNames = cols.map(c => c.name);
  for (const col of ['id','transaction_id','accrual_key','accrual_type','cycle_due_date','accrual_date','amount','policy_version','notes']) {
    assert(colNames.includes(col), `transaction_accruals has column '${col}'`);
  }

  // CHECK constraint on accrual_type
  const validTypes = ['PENALTY_ONCE','PENALTY_DAILY','OVERDUE_INTEREST','EXTENSION_INTEREST'];
  let checkConstraintWorks = false;
  try {
    testDb.prepare(`
      INSERT INTO transaction_accruals
        (transaction_id, accrual_key, accrual_type, cycle_due_date, accrual_date, amount)
      VALUES (1, 'BAD_KEY', 'INVALID_TYPE', '2026-01-01', '2026-01-01', 100)
    `).run();
  } catch (e) {
    checkConstraintWorks = true;
  }
  assert(checkConstraintWorks, "transaction_accruals CHECK(accrual_type IN (...)) enforced");

  // Required indexes exist
  const indexes = testDb.prepare(
    "SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='transaction_accruals'"
  ).all().map(i => i.name);
  assert(indexes.includes('idx_accruals_tx'), 'Index idx_accruals_tx exists');
  assert(indexes.includes('idx_accruals_cycle'), 'Index idx_accruals_cycle exists');
  assert(indexes.includes('idx_accruals_type'), 'Index idx_accruals_type exists');

  testDb.close();
}

// ─────────────────────────────────────────────────────────────────────────────
//  SECTION 6: notification_queue Schema & Required Indexes
// ─────────────────────────────────────────────────────────────────────────────
section('6. notification_queue Schema & Required Indexes');

{
  const testDb = freshDb();

  const tbl = testDb.prepare(
    "SELECT name FROM sqlite_master WHERE type='table' AND name='notification_queue'"
  ).get();
  assert(!!tbl, 'notification_queue table exists');

  const cols = testDb.prepare("PRAGMA table_info(notification_queue)").all();
  const colNames = cols.map(c => c.name);
  for (const col of ['id','phone','message','template_type','delivery_method','status',
    'provider','api_response','error_message','attachment_path',
    'reference_type','reference_id','idempotency_key','sent_at','retry_count',
    'next_retry_at','created_by','created_at']) {
    assert(colNames.includes(col), `notification_queue has column '${col}'`);
  }

  // CHECK constraint on status
  let statusCheckOk = false;
  try {
    testDb.prepare(`
      INSERT INTO notification_queue (phone, message, delivery_method, status)
      VALUES ('628111111111', 'test', 'LINK', 'BOGUS_STATUS')
    `).run();
  } catch (e) {
    statusCheckOk = true;
  }
  assert(statusCheckOk, "notification_queue CHECK(status IN (...)) enforced");

  // UNIQUE on idempotency_key
  let idempKeyOk = false;
  try {
    testDb.prepare(`
      INSERT INTO notification_queue (phone, message, delivery_method, status, idempotency_key)
      VALUES ('628111111111', 'msg1', 'LINK', 'PENDING', 'KEY-DUPE-1')
    `).run();
    testDb.prepare(`
      INSERT INTO notification_queue (phone, message, delivery_method, status, idempotency_key)
      VALUES ('628111111111', 'msg2', 'LINK', 'PENDING', 'KEY-DUPE-1')
    `).run();
  } catch (e) {
    if (e.message && (e.message.includes('UNIQUE') || e.message.includes('unique'))) {
      idempKeyOk = true;
    }
  }
  assert(idempKeyOk, 'notification_queue UNIQUE(idempotency_key) enforced');

  // Required indexes
  const indexes = testDb.prepare(
    "SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='notification_queue'"
  ).all().map(i => i.name);
  assert(indexes.includes('idx_notif_status'), 'Index idx_notif_status exists');
  assert(indexes.includes('idx_notif_phone'), 'Index idx_notif_phone exists');
  assert(indexes.includes('idx_notif_idempotency'), 'Index idx_notif_idempotency exists');

  testDb.close();
}

// ─────────────────────────────────────────────────────────────────────────────
//  SECTION 7: DB Initialization — Fresh In-Memory DB
// ─────────────────────────────────────────────────────────────────────────────
section('7. DB Initialization — Fresh In-Memory DB');

{
  const testDb = freshDb();

  // Core tables must all exist
  const requiredTables = [
    'company_settings','users','role_permissions','customers','collaterals',
    'transactions','payments','financial_ledger','operational_expenses',
    'audit_logs','backup_history','transaction_accruals','notification_queue'
  ];
  for (const tbl of requiredTables) {
    const row = testDb.prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name=?"
    ).get(tbl);
    assert(!!row, `Fresh DB: table '${tbl}' created`);
  }

  // Default users seeded
  const userCount = testDb.prepare('SELECT COUNT(*) as c FROM users').get().c;
  assertEqual(userCount, 4, 'Fresh DB: 4 default users seeded (owner, admin, kasir, staff)');

  // Default capital entry seeded
  const ledgerEntry = testDb.prepare(
    "SELECT * FROM financial_ledger WHERE entry_number='JRN-MODAL-001'"
  ).get();
  assert(!!ledgerEntry, 'Fresh DB: initial capital entry JRN-MODAL-001 seeded');
  assertEqual(ledgerEntry.amount, 100_000_000, 'Fresh DB: capital amount=100,000,000');
  assertEqual(ledgerEntry.direction, 'IN', 'Fresh DB: capital direction=IN');

  // Permissions seeded for all 4 roles
  const permCount = testDb.prepare('SELECT COUNT(*) as c FROM role_permissions').get().c;
  assert(permCount > 0, `Fresh DB: role_permissions seeded (${permCount} entries)`);

  // company_settings row exists
  const settings = testDb.prepare('SELECT * FROM company_settings WHERE id=1').get();
  assert(!!settings, 'Fresh DB: company_settings row id=1 exists');

  testDb.close();
}

// ─────────────────────────────────────────────────────────────────────────────
//  SECTION 8: DB Initialization — Existing DB (Idempotent Re-Init)
// ─────────────────────────────────────────────────────────────────────────────
section('8. DB Initialization — Existing DB Is Idempotent');

{
  const testDb = freshDb();
  const userCountBefore = testDb.prepare('SELECT COUNT(*) as c FROM users').get().c;
  const ledgerCountBefore = testDb.prepare('SELECT COUNT(*) as c FROM financial_ledger').get().c;
  const permCountBefore = testDb.prepare('SELECT COUNT(*) as c FROM role_permissions').get().c;

  // Run initDatabase a second time on the same DB — must NOT throw or duplicate data
  let reinitOk = true;
  let reinitError = null;
  try {
    initDatabase(testDb, { dbPath: ':memory:' });
  } catch (e) {
    reinitOk = false;
    reinitError = e.message;
  }
  assert(reinitOk, `Re-init on existing DB does not throw (error=${reinitError})`);

  const userCountAfter = testDb.prepare('SELECT COUNT(*) as c FROM users').get().c;
  const ledgerCountAfter = testDb.prepare('SELECT COUNT(*) as c FROM financial_ledger').get().c;
  const permCountAfter = testDb.prepare('SELECT COUNT(*) as c FROM role_permissions').get().c;

  assertEqual(userCountAfter, userCountBefore,
    `Re-init does not duplicate users (before=${userCountBefore}, after=${userCountAfter})`);
  assertEqual(ledgerCountAfter, ledgerCountBefore,
    `Re-init does not duplicate ledger entries (before=${ledgerCountBefore}, after=${ledgerCountAfter})`);
  assertEqual(permCountAfter, permCountBefore,
    `Re-init does not duplicate role_permissions (before=${permCountBefore}, after=${permCountAfter})`);

  testDb.close();
}

// ─────────────────────────────────────────────────────────────────────────────
//  SECTION 9: Config Service — Active Config, Versioning, Non-Retroactivity
// ─────────────────────────────────────────────────────────────────────────────
section('9. Financial Config Service — Versioning & Non-Retroactivity');

{
  const testDb = freshDb();
  const ownerUser = testDb.prepare("SELECT * FROM users WHERE role IN ('ADMIN', 'OWNER')").get();

  // Active config defaults must be valid
  const activeCfg = getActiveFinancialConfig(testDb);
  assertEqual(activeCfg.version, 1, 'Config v1 is active on fresh DB');
  assertEqual(activeCfg.config.penalty_amount, 10_000, 'Default penalty_amount=10,000');
  assertEqual(activeCfg.config.penalty_type, 'ONCE', 'Default penalty_type=ONCE');
  assertEqual(activeCfg.config.penalty_start_day, 1, 'Default penalty_start_day=1');
  assertEqual(activeCfg.config.overdue_interest_after_days, 7, 'Default overdue_interest_after_days=7');
  assertEqual(activeCfg.config.grace_period_days, 0, 'Default grace_period_days=0');
  assertEqual(activeCfg.config.default_interest_rate_percent, 2.5, 'Default interest_rate_percent=2.5');

  // Owner can update config → creates new version
  const updatedCfg = updateFinancialConfig({
    updates: { ...activeCfg.config, penalty_amount: 25_000 },
    changeNote: 'Audit test: bump penalty to 25k',
    user: ownerUser,
    targetDb: testDb
  });
  assertEqual(updatedCfg.version, 2, 'After update: config is now v2');
  assertEqual(updatedCfg.config.penalty_amount, 25_000, 'Updated penalty_amount=25,000 in v2');

  // Old v1 must still be in history (non-destructive versioning)
  const history = testDb.prepare('SELECT * FROM financial_configs ORDER BY version ASC').all();
  assertEqual(history.length, 2, 'Config history has 2 versions');
  assertEqual(history[0].version, 1, 'History v1 preserved');
  assertEqual(history[0].is_active, 0, 'History v1 is now inactive');
  assertEqual(history[1].version, 2, 'History v2 is new');
  assertEqual(history[1].is_active, 1, 'History v2 is active');

  // Non-admin must be rejected
  const kasirUser = testDb.prepare("SELECT * FROM users WHERE role IN ('OPERASIONAL', 'KASIR')").get();
  let ownerOnlyOk = false;
  try {
    updateFinancialConfig({
      updates: { ...updatedCfg.config, penalty_amount: 5000 },
      changeNote: 'Kasir attempting to change config',
      user: kasirUser,
      targetDb: testDb
    });
  } catch (e) {
    ownerOnlyOk = e.message.includes('Admin') || e.message.includes('Owner');
  }
  assert(ownerOnlyOk, 'Only ADMIN role can update financial config');

  // Non-retroactivity: existing loan uses its own snapshot, NOT the updated global config
  testDb.prepare(`
    INSERT INTO customers (customer_code, nik, full_name, phone, address, created_by)
    VALUES ('NSB-CFG-001','3200000000000004','Cfg Test','08144444444','Jl Cfg',?)
  `).run(ownerUser.id);
  const customer = testDb.prepare("SELECT * FROM customers ORDER BY id DESC LIMIT 1").get();

  // Loan created under v2 (penalty_amount=25,000)
  const loanUnderV2 = disburseLoan({
    data: {
      trx_type: 'GADAI',
      principal_amount: 1_000_000,
      interest_mode: 'FLAT',
      interest_period: 'MONTHLY',
      interest_rate_percent: 2.5,
      tenor_days: 1,
      start_date: '2026-11-01',
      admin_fee: 0,
    },
    customer,
    user: ownerUser,
    targetDb: testDb
  });

  // Now update config to v3 with penalty_amount=50,000
  updateFinancialConfig({
    updates: { ...updatedCfg.config, penalty_amount: 50_000 },
    changeNote: 'Audit test: bump to 50k for future loans',
    user: ownerUser,
    targetDb: testDb
  });

  // Evaluate the existing v2 loan — should still use 25,000 from its snapshot
  const v2Trx = testDb.prepare('SELECT * FROM transactions WHERE id = ?').get(loanUnderV2.trxId);
  const overdueResult = calculateOverdueCharges({
    dueDate: v2Trx.due_date,
    asOfDate: addCalendarDays(v2Trx.due_date, 5),  // 5 days overdue
    principalAmount: v2Trx.principal_amount,
    remainingPrincipal: v2Trx.principal_amount,
    policy: JSON.parse(v2Trx.policy_snapshot)
  });
  // Snapshot from v2 has penalty_amount=25,000
  assertEqual(overdueResult.basePenaltyAmount, 25_000,
    'Non-retroactivity: existing v2 loan uses penalty=25,000 from its snapshot, not v3 global 50,000');

  testDb.close();
}

// ─────────────────────────────────────────────────────────────────────────────
//  SECTION 10: Payment Allocation Priority Validation
// ─────────────────────────────────────────────────────────────────────────────
section('10. Payment Allocation Priority (PENALTY → INTEREST → PRINCIPAL)');

{
  // Default policy: PENALTY first, then INTEREST, then PRINCIPAL
  const remaining = { principal: 5_000_000, interest: 125_000, penalty: 10_000 };
  const totalOwed = 5_135_000;

  // Pay only Rp 10,000 — should go entirely to penalty
  const r1 = allocatePaymentWithPolicy({
    paymentAmount: 10_000,
    remainingPrincipal: remaining.principal,
    remainingInterest: remaining.interest,
    remainingPenalty: remaining.penalty,
    policy: DEFAULT_POLICY
  });
  assertEqual(r1.allocatedPenalty, 10_000, 'Priority: Rp10,000 payment → all to penalty');
  assertEqual(r1.allocatedInterest, 0, 'Priority: Rp10,000 payment → 0 to interest');
  assertEqual(r1.allocatedPrincipal, 0, 'Priority: Rp10,000 payment → 0 to principal');
  assertEqual(r1.isFullSettlement, false, 'Priority: partial payment → not settled');

  // Pay Rp 135,000 — penalty 10k + interest 125k
  const r2 = allocatePaymentWithPolicy({
    paymentAmount: 135_000,
    remainingPrincipal: remaining.principal,
    remainingInterest: remaining.interest,
    remainingPenalty: remaining.penalty,
    policy: DEFAULT_POLICY
  });
  assertEqual(r2.allocatedPenalty, 10_000, 'Priority: 135k payment → 10,000 to penalty');
  assertEqual(r2.allocatedInterest, 125_000, 'Priority: 135k payment → 125,000 to interest');
  assertEqual(r2.allocatedPrincipal, 0, 'Priority: 135k payment → 0 to principal');

  // Full settlement
  const r3 = allocatePaymentWithPolicy({
    paymentAmount: totalOwed,
    remainingPrincipal: remaining.principal,
    remainingInterest: remaining.interest,
    remainingPenalty: remaining.penalty,
    policy: DEFAULT_POLICY
  });
  assertEqual(r3.allocatedPenalty, 10_000, 'Full settle: 10,000 to penalty');
  assertEqual(r3.allocatedInterest, 125_000, 'Full settle: 125,000 to interest');
  assertEqual(r3.allocatedPrincipal, 5_000_000, 'Full settle: 5,000,000 to principal');
  assertEqual(r3.overpayment, 0, 'Full settle: overpayment=0');
  assertEqual(r3.isFullSettlement, true, 'Full settle: isFullSettlement=true');

  // Overpayment guard: paying 1 more than owed
  const r4 = allocatePaymentWithPolicy({
    paymentAmount: totalOwed + 1,
    remainingPrincipal: remaining.principal,
    remainingInterest: remaining.interest,
    remainingPenalty: remaining.penalty,
    policy: DEFAULT_POLICY
  });
  assertEqual(r4.overpayment, 1, 'Overpayment: 1 Rupiah excess correctly detected');
}

// ─────────────────────────────────────────────────────────────────────────────
//  SECTION 11: Interest Calculation Verification (BigInt Precision)
// ─────────────────────────────────────────────────────────────────────────────
section('11. Interest Calculation Precision (BigInt, No Float Drift)');

{
  // 2.5% monthly flat on Rp 5,000,000 for 30 days (1 period)
  const r1 = calculateContractInterest({
    principalAmount: 5_000_000,
    tenorDays: 30,
    policy: DEFAULT_POLICY  // FULL_PERIOD mode → ceil(30/30)=1 period
  });
  assertEqual(r1.periodsCount, 1, 'Interest: 30-day tenor = 1 monthly period');
  assertEqual(r1.totalInterest, 125_000, 'Interest: 2.5% × Rp5M × 1 period = Rp125,000');

  // 2.5% monthly for 60 days → 2 periods
  const r2 = calculateContractInterest({
    principalAmount: 5_000_000,
    tenorDays: 60,
    policy: DEFAULT_POLICY
  });
  assertEqual(r2.periodsCount, 2, 'Interest: 60-day tenor = 2 monthly periods');
  assertEqual(r2.totalInterest, 250_000, 'Interest: 2.5% × Rp5M × 2 periods = Rp250,000');

  // 2.5% monthly for 31 days → ceil(31/30)=2 periods in FULL_PERIOD mode
  const r3 = calculateContractInterest({
    principalAmount: 5_000_000,
    tenorDays: 31,
    policy: DEFAULT_POLICY
  });
  assertEqual(r3.periodsCount, 2, 'Interest: 31-day tenor = 2 periods (FULL_PERIOD ceiling)');
  assertEqual(r3.totalInterest, 250_000, 'Interest: 2.5% × Rp5M × 2 periods (31 days) = Rp250,000');

  // PROPORTIONAL mode: 15 days at 2.5%/month
  const proportionalPolicy = buildContractPolicySnapshot(
    { ...DEFAULT_GLOBAL_CFG, period_calculation_mode: 'PROPORTIONAL' }, {}, null
  );
  const r4 = calculateContractInterest({
    principalAmount: 5_000_000,
    tenorDays: 15,
    policy: proportionalPolicy
  });
  // 2.5% × 5M × 15/30 = 62,500
  assertEqual(r4.totalInterest, 62_500, 'Interest PROPORTIONAL: 2.5% × Rp5M × 15/30 = Rp62,500');
}

// ─────────────────────────────────────────────────────────────────────────────
//  SECTION 12: Grace Period Interaction
// ─────────────────────────────────────────────────────────────────────────────
section('12. Grace Period Correctly Defers Penalty Start');

{
  const policyWith3DaysGrace = buildContractPolicySnapshot(
    { ...DEFAULT_GLOBAL_CFG, grace_period_days: 3 }, {}, null
  );

  // 3 days overdue but within grace → penalty=0
  const r1 = calculateOverdueCharges({
    dueDate: '2026-11-01',
    asOfDate: '2026-11-04',  // 3 days overdue
    principalAmount: 5_000_000,
    remainingPrincipal: 5_000_000,
    policy: policyWith3DaysGrace
  });
  assertEqual(r1.daysOverdue, 3, 'Grace(3): daysOverdue=3');
  assertEqual(r1.billableDays, 0, 'Grace(3): billableDays=0 (3-3=0)');
  assertEqual(r1.basePenaltyAmount, 0, 'Grace(3): penalty=0 within grace period');

  // 4 days overdue → 1 billable day → penalty fires
  const r2 = calculateOverdueCharges({
    dueDate: '2026-11-01',
    asOfDate: '2026-11-05',  // 4 days overdue
    principalAmount: 5_000_000,
    remainingPrincipal: 5_000_000,
    policy: policyWith3DaysGrace
  });
  assertEqual(r2.billableDays, 1, 'Grace(3): 4 days overdue → 1 billable day');
  assertEqual(r2.basePenaltyAmount, 10_000, 'Grace(3): penalty=Rp10,000 fires after grace');
}

// ─────────────────────────────────────────────────────────────────────────────
//  FINAL SUMMARY
// ─────────────────────────────────────────────────────────────────────────────
console.log('\n' + '═'.repeat(60));
console.log(`  FINANCIAL ENGINE AUDIT COMPLETE`);
console.log('═'.repeat(60));
console.log(`  Total:  ${passed + failed}`);
console.log(`  PASSED: ${passed}`);
console.log(`  FAILED: ${failed}`);
if (failures.length > 0) {
  console.log('\n  FAILURES:');
  failures.forEach((f, i) => console.error(`    ${i + 1}. ${f}`));
}
console.log('═'.repeat(60));
process.exit(failed > 0 ? 1 : 0);
