/**
 * TRANSACTION INTEGRITY, ACCRUAL IDEMPOTENCY & CONFIG HISTORY TESTS
 * ==================================================================
 * Runs completely on isolated in-memory SQLite (zero changes to production DB).
 */

import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { bootstrapDatabase } from '../server/bootstrap.js';
import { getActiveFinancialConfig, getFinancialConfigHistory, updateFinancialConfig } from '../server/engine/config-service.js';
import {
  disburseLoan,
  processPayment,
  extendTransaction,
  cancelTransaction,
  reversePayment,
  syncSingleTransactionAccruals,
  updateOverdueStatuses,
  evaluateTransactionBalances
} from '../server/engine/transaction-manager.js';
import { getFinancialSummary } from '../server/financial.js';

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
console.log('  TRANSACTION INTEGRITY & ACCRUAL IDEMPOTENCY TEST SUITE         ');
console.log('=================================================================\n');

const memDb = new DatabaseSync(':memory:');
memDb.exec('PRAGMA foreign_keys = ON;');
bootstrapDatabase(memDb, { dbPath: ':memory:', createBackup: false });

const admin = memDb.prepare("SELECT * FROM users WHERE role = 'ADMIN'").get();
const owner = admin;
const kasir = memDb.prepare("SELECT * FROM users WHERE role = 'OPERASIONAL'").get();
const operasional = kasir;

// Seed a customer and collaterals
memDb.prepare(`
  INSERT INTO customers (customer_code, nik, full_name, phone, address, created_by)
  VALUES ('NSB-0001', '3201000000000001', 'Siti Rahma', '081200001111', 'Jl. Asia Afrika No. 1', ?)
`).run(admin.id);
const cust = memDb.prepare('SELECT * FROM customers WHERE id = 1').get();

memDb.prepare(`
  INSERT INTO collaterals (collateral_code, customer_id, type, name, appraised_value, max_loan_limit, status)
  VALUES
    ('JMN-0001', ?, 'EMAS_PERHIASAN', 'Cincin Emas 10g', 10000000, 8000000, 'STORED'),
    ('JMN-0002', ?, 'ELEKTRONIK', 'MacBook Pro M3', 20000000, 15000000, 'STORED')
`).run(cust.id, cust.id);

test('Only ADMIN can update financial configuration (OPERASIONAL blocked)', () => {
  assert.throws(() => updateFinancialConfig({
    updates: { penalty_amount: 99000 },
    user: operasional,
    targetDb: memDb
  }), /Admin/);
});

let trxA;
test('Disburse loan A atomically locks v1 snapshot, ledger, and validates collateral max limit', () => {
  // Exceeds max_loan_limit (8,000,000) -> rejected atomically
  assert.throws(() => disburseLoan({
    data: {
      trx_type: 'GADAI',
      collateral_id: 1,
      principal_amount: 9000000,
      tenor_days: 30
    },
    customer: cust,
    user: admin,
    targetDb: memDb
  }), /plafon maksimal/);

  // Valid loan A: 5,000,000 @ 3% MONTHLY, start 2026-10-01 -> due 2026-10-31, admin 50,000
  trxA = disburseLoan({
    data: {
      trx_type: 'GADAI',
      collateral_id: 1,
      principal_amount: 5000000,
      interest_mode: 'FLAT',
      interest_period: 'MONTHLY',
      interest_rate_percent: 3.0,
      tenor_days: 30,
      admin_fee: 50000,
      start_date: '2026-10-01'
    },
    customer: cust,
    user: admin,
    targetDb: memDb
  });

  assert.equal(trxA.dueDateStr, '2026-10-31');
  assert.equal(trxA.totalInterest, 150000);

  // Cannot attach the same active collateral to another loan
  assert.throws(() => disburseLoan({
    data: {
      trx_type: 'GADAI',
      collateral_id: 1,
      principal_amount: 1000000,
      tenor_days: 30
    },
    customer: cust,
    user: admin,
    targetDb: memDb
  }), /masih terikat/);

  const summary = getFinancialSummary(null, null, memDb);
  // Cash: 100M initial - 5M principal + 50k admin = 95,050,000
  assert.equal(summary.realCashBalance, 95050000);
  assert.equal(summary.outstandingPrincipal, 5000000);
  assert.equal(summary.adminFeeIncomeTotal, 50000);
  assert.equal(summary.netProfit, 50000);
});

test('Accrual sync charges Rp 10,000 ONCE on day 1..7 and extra interest on day 8 without duplicates', () => {
  const rowA = memDb.prepare('SELECT * FROM transactions WHERE id = ?').get(trxA.trxId);

  // Day 1 overdue (2026-11-01): Rp 10,000 flat penalty
  for (let repeat = 0; repeat < 5; repeat++) {
    syncSingleTransactionAccruals(rowA, '2026-11-01', memDb);
  }
  let updated = memDb.prepare('SELECT current_penalty, status FROM transactions WHERE id = ?').get(trxA.trxId);
  assert.equal(updated.status, 'OVERDUE');
  assert.equal(updated.current_penalty, 10000);

  // Day 7 overdue (2026-11-07): still Rp 10,000 (no extra interest yet, no duplicate penalty)
  syncSingleTransactionAccruals(rowA, '2026-11-07', memDb);
  updated = memDb.prepare('SELECT current_penalty FROM transactions WHERE id = ?').get(trxA.trxId);
  assert.equal(updated.current_penalty, 10000);

  // Day 8 overdue (2026-11-08): 1 extra day of 3% monthly on 5,000,000 = 150,000 / 30 = 5,000
  // Repeated calls must remain 15,000 (10,000 + 5,000), never 20,000 or 25,000!
  for (let repeat = 0; repeat < 5; repeat++) {
    syncSingleTransactionAccruals(rowA, '2026-11-08', memDb);
  }
  updated = memDb.prepare('SELECT current_penalty FROM transactions WHERE id = ?').get(trxA.trxId);
  assert.equal(updated.current_penalty, 15000);
});

test('Payment idempotency key prevents accidental double payment & double ledger booking', () => {
  const idempKey = 'pay-req-unique-1001';
  const beforeLedger = memDb.prepare('SELECT COUNT(*) as c FROM financial_ledger').get().c;

  // Pay Rp 100,000 on 2026-11-08 -> priority PENALTY (15,000) -> INTEREST (85,000) -> PRINCIPAL (0)
  const first = processPayment({
    transactionId: trxA.trxId,
    paymentAmount: 100000,
    paymentType: 'CICILAN_POKOK',
    idempotencyKey: idempKey,
    asOfDate: '2026-11-08',
    user: kasir,
    targetDb: memDb
  });
  assert.equal(first.duplicate, false);
  assert.equal(first.allocatedPenalty, 15000);
  assert.equal(first.allocatedInterest, 85000);
  assert.equal(first.allocatedPrincipal, 0);

  const afterFirstLedger = memDb.prepare('SELECT COUNT(*) as c FROM financial_ledger').get().c;
  assert.equal(afterFirstLedger, beforeLedger + 2); // 1 PENALTY_INCOME + 1 INTEREST_INCOME

  // Re-submit exact same idempotencyKey -> returns existing receipt without inserting payment or ledger!
  const replay = processPayment({
    transactionId: trxA.trxId,
    paymentAmount: 100000,
    paymentType: 'CICILAN_POKOK',
    idempotencyKey: idempKey,
    asOfDate: '2026-11-08',
    user: kasir,
    targetDb: memDb
  });
  assert.equal(replay.duplicate, true);
  assert.equal(replay.receipt_number, first.receipt_number);
  assert.equal(memDb.prepare('SELECT COUNT(*) as c FROM financial_ledger').get().c, afterFirstLedger);
});

test('Owner updates config to v2: old contract A unaffected, new contract B uses v2', () => {
  const newCfg = updateFinancialConfig({
    updates: {
      penalty_amount: 25000,
      penalty_type: 'DAILY',
      overdue_interest_enabled: false,
      grace_period_days: 0
    },
    changeNote: 'Denda harian Rp 25.000 tanpa tambahan bunga keterlambatan mulai v2',
    user: owner,
    targetDb: memDb
  });

  assert.equal(newCfg.version, 2);
  const history = getFinancialConfigHistory(memDb);
  assert.equal(history.length, 2);
  assert.equal(history[0].is_active, true);
  assert.equal(history[1].is_active, false);

  // Contract A evaluated 2 days later (day 10 overdue = 3 extra interest days * 5,000 + 10,000 flat = 25,000)
  // MUST follow its v1 snapshot, NOT v2 DAILY Rp 25,000!
  const rowA = memDb.prepare('SELECT * FROM transactions WHERE id = ?').get(trxA.trxId);
  const balA = evaluateTransactionBalances(rowA, '2026-11-10', {}, memDb);
  assert.equal(balA.policy.penalty_type, 'ONCE');
  assert.equal(balA.basePenaltyAmount, 10000);
  assert.equal(balA.overdueInterestAmount, 15000); // 3 extra days * 5,000

  // Contract B created under v2 uses DAILY Rp 25,000 and NO overdue interest
  const trxB = disburseLoan({
    data: {
      trx_type: 'GADAI',
      collateral_id: 2,
      principal_amount: 4000000,
      interest_mode: 'FIXED_AMOUNT',
      interest_period: 'WEEKLY',
      interest_fixed_amount: 100000,
      tenor_days: 14,
      start_date: '2026-11-01'
    },
    customer: cust,
    user: admin,
    targetDb: memDb
  });
  assert.equal(trxB.dueDateStr, '2026-11-15');
  assert.equal(trxB.totalInterest, 200000); // 2 weeks * 100,000

  const rowB = memDb.prepare('SELECT * FROM transactions WHERE id = ?').get(trxB.trxId);
  syncSingleTransactionAccruals(rowB, '2026-11-25', memDb); // 10 days overdue under v2 DAILY
  const updatedB = memDb.prepare('SELECT current_penalty FROM transactions WHERE id = ?').get(trxB.trxId);
  assert.equal(updatedB.current_penalty, 250000); // 10 * 25,000, 0 extra interest
});

test('Extending overdue contract preserves Cycle 1 accruals & allows Cycle 2 overdue charge cleanly', () => {
  // Extend Trx A on 2026-11-08 (currently total penalty charged in cycle 1 = 15,000) for +30 days
  const extRes = extendTransaction({
    transactionId: trxA.trxId,
    extendDays: 30,
    notes: 'Nasabah memperpanjang tenor',
    asOfDate: '2026-11-08',
    user: admin,
    targetDb: memDb
  });
  assert.equal(extRes.newDueDate, '2026-11-30');
  assert.equal(extRes.additionalInterest, 150000);

  // Pay remaining interest & penalty & full principal later on 2026-12-01 (1 day overdue in cycle 2!)
  const rowA = memDb.prepare('SELECT * FROM transactions WHERE id = ?').get(trxA.trxId);
  syncSingleTransactionAccruals(rowA, '2026-12-01', memDb);
  const rowAAfter = memDb.prepare('SELECT * FROM transactions WHERE id = ?').get(trxA.trxId);
  const balCycle2 = evaluateTransactionBalances(rowAAfter, '2026-12-01', {}, memDb);
  // Cycle 1 had 15,000 (15,000 already paid in idemp payment) + Cycle 2 adds 10,000 -> remainingPenalty = 10,000!
  assert.equal(balCycle2.priorCyclesPenalty, 15000);
  assert.equal(balCycle2.currentCyclePenalty, 10000);
  assert.equal(balCycle2.remainingPenalty, 10000);
});

test('Full settlement releases collateral and non-destructive payment reversal restores state', () => {
  const rowA = memDb.prepare('SELECT * FROM transactions WHERE id = ?').get(trxA.trxId);
  const bal = evaluateTransactionBalances(rowA, '2026-12-01', {}, memDb);

  const settle = processPayment({
    transactionId: trxA.trxId,
    paymentAmount: bal.totalOutstanding,
    paymentType: 'PELUNASAN_TOTAL',
    idempotencyKey: 'settle-trxA',
    asOfDate: '2026-12-01',
    user: kasir,
    targetDb: memDb
  });
  assert.equal(settle.is_fully_paid, true);
  assert.equal(settle.new_status, 'PAID');
  const colStatusAfterSettle = memDb.prepare('SELECT status FROM collaterals WHERE id = 1').get().status;
  assert.equal(colStatusAfterSettle, 'RELEASED');

  // Cannot reverse as KASIR/ADMIN? Permission checked at route; manager performs reversal when called by OWNER:
  const summaryBeforeRev = getFinancialSummary(null, null, memDb);
  const rev = reversePayment({
    paymentId: settle.payment_id,
    reason: 'Salah input metode / jumlah setoran',
    user: owner,
    targetDb: memDb
  });
  assert.ok(rev.reversal_id > 0);
  const colStatusAfterRev = memDb.prepare('SELECT status FROM collaterals WHERE id = 1').get().status;
  assert.equal(colStatusAfterRev, 'STORED');

  const summaryAfterRev = getFinancialSummary(null, null, memDb);
  // Cash & netProfit after reversal must equal exact amount deducted by reversal!
  assert.equal(summaryBeforeRev.realCashBalance - summaryAfterRev.realCashBalance, settle.totalPaid);
  assert.equal(
    summaryBeforeRev.netProfit - summaryAfterRev.netProfit,
    settle.allocatedInterest + settle.allocatedPenalty
  );
});

test('Cancel transaction blocked while active payments exist, works on payment-free loan', () => {
  // trxA still has the first Rp 100,000 non-reversed payment -> cannot cancel!
  assert.throws(() => cancelTransaction({
    transactionId: trxA.trxId,
    reason: 'Coba batal paksa',
    user: owner,
    targetDb: memDb
  }), /masih memiliki pembayaran/);

  // Create Loan C with 0 payments & cancel -> balances return cleanly
  const cashBeforeC = getFinancialSummary(null, null, memDb).realCashBalance;
  const trxC = disburseLoan({
    data: {
      trx_type: 'PINJAMAN_CICILAN',
      principal_amount: 1000000,
      tenor_days: 30,
      admin_fee: 10000,
      start_date: '2026-11-20'
    },
    customer: cust,
    user: admin,
    targetDb: memDb
  });
  cancelTransaction({
    transactionId: trxC.trxId,
    reason: 'Nasabah membatalkan pencairan sebelum serah terima tunai',
    user: owner,
    targetDb: memDb
  });
  const afterCancelSummary = getFinancialSummary(null, null, memDb);
  assert.equal(afterCancelSummary.realCashBalance, cashBeforeC);
});

memDb.close();

console.log('\n=================================================================');
console.log(`TRANSACTION INTEGRITY TEST SUMMARY: ${passed} PASSED, ${failed} FAILED`);
console.log('=================================================================\n');

if (failed > 0) process.exit(1);
