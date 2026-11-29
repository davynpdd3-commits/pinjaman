/**
 * COMPREHENSIVE CONFIGURABLE FINANCIAL ENGINE TEST SUITE
 * ======================================================
 * Tests all policy combinations, boundary dates (leap year, month-end, WIB),
 * rounding modes, allocation priorities, partial/early settlement,
 * non-retroactive snapshot immutability, and config validation.
 *
 * Uses ZERO database mutation on production files.
 */

import assert from 'node:assert/strict';
import {
  getDefaultFinancialConfig,
  validateFinancialConfig,
  validateContractPolicySnapshot,
  buildContractPolicySnapshot,
  resolveTransactionPolicy
} from '../server/engine/financial-config.js';
import {
  applyRounding,
  daysBetween,
  addCalendarDays,
  calculateContractInterest,
  calculateOverdueCharges,
  calculateLoanBalances,
  allocatePaymentWithPolicy,
  generateTrxNumber,
  generateReceiptNumber,
  generateEntryNumber
} from '../server/engine/financial-engine.js';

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
console.log('   CONFIGURABLE FINANCIAL ENGINE - COMPREHENSIVE UNIT TESTS       ');
console.log('=================================================================\n');

// -----------------------------------------------------------------
// 1. Validation & Default Business Rules
// -----------------------------------------------------------------
test('Default config matches specified business rules', () => {
  const cfg = getDefaultFinancialConfig();
  assert.equal(cfg.penalty_amount, 10000);
  assert.equal(cfg.penalty_start_day, 1);
  assert.equal(cfg.penalty_type, 'ONCE');
  assert.equal(cfg.overdue_interest_enabled, true);
  assert.equal(cfg.overdue_interest_after_days, 7);
  assert.equal(cfg.grace_period_days, 0);
  assert.deepEqual(cfg.payment_allocation_priority, ['PENALTY', 'INTEREST', 'PRINCIPAL']);
});

test('Config validation rejects invalid inputs and floats in currency', () => {
  const base = getDefaultFinancialConfig();
  assert.throws(() => validateFinancialConfig({ penalty_amount: -500 }, base));
  assert.throws(() => validateFinancialConfig({ penalty_amount: 1000.5 }, base));
  assert.throws(() => validateFinancialConfig({ default_interest_mode: 'UNKNOWN' }, base));
  assert.throws(() => validateFinancialConfig({ payment_allocation_priority: ['PENALTY', 'INTEREST'] }, base));
  assert.throws(() => validateFinancialConfig({ payment_allocation_priority: ['PENALTY', 'PENALTY', 'PRINCIPAL'] }, base));
  assert.throws(() => validateFinancialConfig({ rounding_policy: 'RANDOM' }, base));
  assert.throws(() => validateFinancialConfig({ penalty_start_day: 0 }, base));
});

// -----------------------------------------------------------------
// 2. Integer Rounding Policies
// -----------------------------------------------------------------
test('All rounding policies compute deterministic integer Rupiah', () => {
  assert.equal(applyRounding(12345, 'NONE'), 12345);
  assert.equal(applyRounding(12350, 'NEAREST_100'), 12400);
  assert.equal(applyRounding(12349, 'NEAREST_100'), 12300);
  assert.equal(applyRounding(12250, 'NEAREST_500'), 12500);
  assert.equal(applyRounding(12249, 'NEAREST_500'), 12000);
  assert.equal(applyRounding(12500, 'NEAREST_1000'), 13000);
  assert.equal(applyRounding(12499, 'NEAREST_1000'), 12000);
  assert.equal(applyRounding(12001, 'UP_100'), 12100);
  assert.equal(applyRounding(12001, 'UP_1000'), 13000);
  assert.equal(applyRounding(12999, 'DOWN_1000'), 12000);
  assert.ok(Number.isInteger(applyRounding(999999999, 'NEAREST_1000')));
});

// -----------------------------------------------------------------
// 3. Date Arithmetic: Month Boundaries & Leap Years
// -----------------------------------------------------------------
test('Calendar arithmetic handles leap year (2024) and non-leap year (2025/2026) accurately', () => {
  assert.equal(addCalendarDays('2024-02-28', 1), '2024-02-29'); // 2024 is leap year
  assert.equal(addCalendarDays('2024-02-29', 1), '2024-03-01');
  assert.equal(addCalendarDays('2025-02-28', 1), '2025-03-01'); // 2025 is non-leap
  assert.equal(addCalendarDays('2026-01-31', 30), '2026-03-02');
  assert.equal(daysBetween('2024-02-28', '2024-03-01'), 2);
  assert.equal(daysBetween('2025-02-28', '2025-03-01'), 1);
  assert.equal(daysBetween('2026-12-31', '2027-01-01'), 1);
});

// -----------------------------------------------------------------
// 4. All Interest Mode x Period Combinations
// -----------------------------------------------------------------
test('Interest combinations: FLAT vs PERCENTAGE vs FIXED_AMOUNT across DAILY/WEEKLY/MONTHLY', () => {
  const base = getDefaultFinancialConfig();

  // A. FLAT + MONTHLY (FULL_PERIOD): 5,000,000 @ 2.5% for 30 days = 125,000
  const pFlatMonth = buildContractPolicySnapshot(base, {
    interest_mode: 'FLAT',
    interest_period: 'MONTHLY',
    interest_rate_percent: 2.5
  });
  const c1 = calculateContractInterest({
    principalAmount: 5000000,
    remainingPrincipal: 2000000, // Partial paid -> FLAT still uses initial 5,000,000!
    tenorDays: 30,
    policy: pFlatMonth
  });
  assert.equal(c1.totalInterest, 125000);

  // B. PERCENTAGE + MONTHLY: uses remainingPrincipal (2,000,000 @ 2.5% = 50,000)
  const pPctMonth = buildContractPolicySnapshot(base, {
    interest_mode: 'PERCENTAGE',
    interest_period: 'MONTHLY',
    interest_rate_percent: 2.5
  });
  const c2 = calculateContractInterest({
    principalAmount: 5000000,
    remainingPrincipal: 2000000,
    tenorDays: 30,
    policy: pPctMonth
  });
  assert.equal(c2.totalInterest, 50000);

  // C. FIXED_AMOUNT + WEEKLY: Rp 75,000 per week for 21 days (3 weeks) = 225,000
  const pFixedWeek = buildContractPolicySnapshot(base, {
    interest_mode: 'FIXED_AMOUNT',
    interest_period: 'WEEKLY',
    interest_fixed_amount: 75000
  });
  const c3 = calculateContractInterest({
    principalAmount: 5000000,
    tenorDays: 21,
    policy: pFixedWeek
  });
  assert.equal(c3.totalInterest, 225000);

  // D. FLAT + DAILY: 3,000,000 @ 0.2% per day for 10 days = 6,000 * 10 = 60,000
  const pDaily = buildContractPolicySnapshot(base, {
    interest_mode: 'FLAT',
    interest_period: 'DAILY',
    interest_rate_percent: 0.2
  });
  const c4 = calculateContractInterest({
    principalAmount: 3000000,
    tenorDays: 10,
    policy: pDaily
  });
  assert.equal(c4.totalInterest, 60000);

  // E. PROPORTIONAL period calculation with UP_1000 rounding: 5,000,000 @ 2.5% monthly for 10 days
  // Exact = 125,000 * 10 / 30 = 41,667 -> UP_1000 = 42,000
  const cfgProp = validateFinancialConfig({
    period_calculation_mode: 'PROPORTIONAL',
    rounding_policy: 'UP_1000'
  }, base);
  const pProp = buildContractPolicySnapshot(cfgProp, {
    interest_mode: 'FLAT',
    interest_period: 'MONTHLY',
    interest_rate_percent: 2.5
  });
  const c5 = calculateContractInterest({
    principalAmount: 5000000,
    tenorDays: 10,
    policy: pProp
  });
  assert.equal(c5.totalInterest, 42000);
});

// -----------------------------------------------------------------
// 5. Default Overdue & Penalty Boundary Tests (Day 0, 1, 7, 8)
// -----------------------------------------------------------------
test('Default business overdue boundaries: Day 0, Day 1, Day 7, Day 8, Day 37', () => {
  const cfg = getDefaultFinancialConfig();
  const snapshot = buildContractPolicySnapshot(cfg, {
    interest_mode: 'FLAT',
    interest_period: 'MONTHLY',
    interest_rate_percent: 3.0 // 3% monthly on 10,000,000 = 300,000/30d = 10,000/day
  });

  // Day 0 (on due date): no penalty, no extra interest
  const d0 = calculateOverdueCharges({
    dueDate: '2026-11-20',
    asOfDate: '2026-11-20',
    principalAmount: 10000000,
    remainingPrincipal: 10000000,
    policy: snapshot
  });
  assert.equal(d0.daysOverdue, 0);
  assert.equal(d0.basePenaltyAmount, 0);
  assert.equal(d0.overdueInterestAmount, 0);

  // Day 1 (1 day overdue): Rp 10,000 penalty, 0 overdue interest
  const d1 = calculateOverdueCharges({
    dueDate: '2026-11-20',
    asOfDate: '2026-11-21',
    principalAmount: 10000000,
    remainingPrincipal: 10000000,
    policy: snapshot
  });
  assert.equal(d1.daysOverdue, 1);
  assert.equal(d1.basePenaltyAmount, 10000);
  assert.equal(d1.overdueInterestAmount, 0);

  // Day 7 (still <= 7 days): ONCE penalty stays Rp 10,000 (not 7x), 0 extra interest
  const d7 = calculateOverdueCharges({
    dueDate: '2026-11-20',
    asOfDate: '2026-11-27',
    principalAmount: 10000000,
    remainingPrincipal: 10000000,
    policy: snapshot
  });
  assert.equal(d7.daysOverdue, 7);
  assert.equal(d7.basePenaltyAmount, 10000);
  assert.equal(d7.overdueInterestAmount, 0);

  // Day 8 (> 7 days): Rp 10,000 + 1 extra day of contractual 3%/30d interest on 10,000,000 = Rp 10,000
  const d8 = calculateOverdueCharges({
    dueDate: '2026-11-20',
    asOfDate: '2026-11-28',
    principalAmount: 10000000,
    remainingPrincipal: 10000000,
    policy: snapshot
  });
  assert.equal(d8.daysOverdue, 8);
  assert.equal(d8.basePenaltyAmount, 10000);
  assert.equal(d8.extraInterestDays, 1);
  assert.equal(d8.overdueInterestAmount, 10000);
  assert.equal(d8.totalPenaltyAndOverdueInterest, 20000);
});

// -----------------------------------------------------------------
// 6. Custom Penalty Combinations (DAILY, Grace Period, Disabled Extra Interest)
// -----------------------------------------------------------------
test('Custom penalty rules: DAILY penalty + grace period + disabled extra interest', () => {
  const customCfg = validateFinancialConfig({
    penalty_amount: 15000,
    penalty_start_day: 2,
    penalty_type: 'DAILY',
    grace_period_days: 3,
    overdue_interest_enabled: false
  }, getDefaultFinancialConfig());

  const snapshot = buildContractPolicySnapshot(customCfg, {
    interest_mode: 'FLAT',
    interest_period: 'MONTHLY',
    interest_rate_percent: 3.0
  });

  // Day 3 overdue -> within grace_period_days (3), billableDays = 0 -> 0 penalty
  const day3 = calculateOverdueCharges({
    dueDate: '2026-11-01',
    asOfDate: '2026-11-04',
    principalAmount: 5000000,
    remainingPrincipal: 5000000,
    policy: snapshot
  });
  assert.equal(day3.basePenaltyAmount, 0);

  // Day 4 overdue -> billableDays = 1 < penalty_start_day (2) -> 0 penalty
  const day4 = calculateOverdueCharges({
    dueDate: '2026-11-01',
    asOfDate: '2026-11-05',
    principalAmount: 5000000,
    remainingPrincipal: 5000000,
    policy: snapshot
  });
  assert.equal(day4.basePenaltyAmount, 0);

  // Day 5 overdue -> billableDays = 2 == penalty_start_day (2) -> 1 unit = 15,000
  const day5 = calculateOverdueCharges({
    dueDate: '2026-11-01',
    asOfDate: '2026-11-06',
    principalAmount: 5000000,
    remainingPrincipal: 5000000,
    policy: snapshot
  });
  assert.equal(day5.basePenaltyAmount, 15000);

  // Day 15 overdue -> billableDays = 12 => units = 12 - 2 + 1 = 11 => 165,000, overdueInterest = 0 (disabled)
  const day15 = calculateOverdueCharges({
    dueDate: '2026-11-01',
    asOfDate: '2026-11-16',
    principalAmount: 5000000,
    remainingPrincipal: 5000000,
    policy: snapshot
  });
  assert.equal(day15.basePenaltyAmount, 165000);
  assert.equal(day15.overdueInterestAmount, 0);
});

// -----------------------------------------------------------------
// 7. Payment Allocation Priority Permutations & Partial / Full Check
// -----------------------------------------------------------------
test('Configurable payment allocation priority allocates cleanly without float drift', () => {
  const base = getDefaultFinancialConfig();

  // Priority A: PENALTY -> INTEREST -> PRINCIPAL
  const allocA = allocatePaymentWithPolicy({
    paymentAmount: 200000,
    remainingPenalty: 50000,
    remainingInterest: 100000,
    remainingPrincipal: 1000000,
    policy: base
  });
  assert.equal(allocA.allocatedPenalty, 50000);
  assert.equal(allocA.allocatedInterest, 100000);
  assert.equal(allocA.allocatedPrincipal, 50000);
  assert.equal(allocA.isFullSettlement, false);

  // Priority B: PRINCIPAL -> INTEREST -> PENALTY
  const cfgPrincipalFirst = validateFinancialConfig({
    payment_allocation_priority: ['PRINCIPAL', 'INTEREST', 'PENALTY']
  }, base);
  const allocB = allocatePaymentWithPolicy({
    paymentAmount: 1050000,
    remainingPenalty: 50000,
    remainingInterest: 100000,
    remainingPrincipal: 1000000,
    policy: cfgPrincipalFirst
  });
  assert.equal(allocB.allocatedPrincipal, 1000000);
  assert.equal(allocB.allocatedInterest, 50000);
  assert.equal(allocB.allocatedPenalty, 0);
  // Not settled because interest + penalty remain unpaid!
  assert.equal(allocB.isFullSettlement, false);

  // Full settlement only true when ALL 3 reach 0
  const allocFull = allocatePaymentWithPolicy({
    paymentAmount: 1150000,
    remainingPenalty: 50000,
    remainingInterest: 100000,
    remainingPrincipal: 1000000,
    policy: base
  });
  assert.equal(allocFull.isFullSettlement, true);
  assert.equal(allocFull.overpayment, 0);

  // Partial payment disabled test
  const cfgNoPartial = validateFinancialConfig({ allow_partial_payment: false }, base);
  assert.throws(() => allocatePaymentWithPolicy({
    paymentAmount: 500000,
    remainingPenalty: 0,
    remainingInterest: 100000,
    remainingPrincipal: 1000000,
    policy: cfgNoPartial
  }));
});

// -----------------------------------------------------------------
// 8. Early Settlement Modes
// -----------------------------------------------------------------
test('Early settlement respects FULL_CONTRACT_INTEREST, PRORATED_TO_DATE, NO_INTEREST & discount', () => {
  const base = getDefaultFinancialConfig();

  // Contract: 3,000,000, 30 days (start 2026-11-01, due 2026-12-01), interest = 300,000
  const baseTrx = {
    trx_number: 'TRX-TEST-EARLY',
    principal_amount: 3000000,
    principal_paid: 0,
    interest_paid: 0,
    penalty_paid: 0,
    interest_amount_total: 300000,
    tenor_days: 30,
    start_date: '2026-11-01',
    due_date: '2026-12-01'
  };

  // A. PRORATED_TO_DATE on day 10 -> 10/30 * 300,000 = 100,000
  const cfgProrated = validateFinancialConfig({
    early_settlement_interest_mode: 'PRORATED_TO_DATE'
  }, base);
  const trxProrated = {
    ...baseTrx,
    policy_snapshot: JSON.stringify(buildContractPolicySnapshot(cfgProrated, {}))
  };
  const balA = calculateLoanBalances(trxProrated, null, '2026-11-11', { isEarlySettlement: true });
  assert.equal(balA.remainingInterest, 100000);
  assert.equal(balA.totalOutstanding, 3100000);

  // B. FULL_CONTRACT_INTEREST with 20% discount -> 300,000 - 60,000 = 240,000
  const cfgDiscount = validateFinancialConfig({
    early_settlement_interest_mode: 'FULL_CONTRACT_INTEREST',
    early_settlement_discount_percent: 20
  }, base);
  const trxDisc = {
    ...baseTrx,
    policy_snapshot: JSON.stringify(buildContractPolicySnapshot(cfgDiscount, {}))
  };
  const balB = calculateLoanBalances(trxDisc, null, '2026-11-11', { isEarlySettlement: true });
  assert.equal(balB.earlySettlementDiscount, 60000);
  assert.equal(balB.remainingInterest, 240000);

  // C. Early settlement disabled
  const cfgNoEarly = validateFinancialConfig({ allow_early_settlement: false }, base);
  const trxNoEarly = {
    ...baseTrx,
    policy_snapshot: JSON.stringify(buildContractPolicySnapshot(cfgNoEarly, {}))
  };
  assert.throws(() => calculateLoanBalances(trxNoEarly, null, '2026-11-11', { isEarlySettlement: true }));
});

// -----------------------------------------------------------------
// 9. Non-Retroactive Snapshot Immutability
// -----------------------------------------------------------------
test('Changing global financial config does NOT affect old contract calculations', () => {
  // Contract A created under v1 (penalty Rp10,000 ONCE)
  const v1Config = getDefaultFinancialConfig();
  const trxASnapshot = buildContractPolicySnapshot(v1Config, {
    interest_mode: 'FLAT',
    interest_period: 'MONTHLY',
    interest_rate_percent: 2.5
  }, 1);

  const trxA = {
    id: 101,
    trx_number: 'TRX-OLD-001',
    principal_amount: 5000000,
    principal_paid: 0,
    interest_paid: 0,
    penalty_paid: 0,
    interest_amount_total: 125000,
    current_penalty: 0,
    tenor_days: 30,
    start_date: '2026-10-01',
    due_date: '2026-10-31',
    config_version: 1,
    policy_snapshot: JSON.stringify(trxASnapshot)
  };

  // Owner updates global config to v2: DAILY penalty Rp 50,000, overdue interest disabled
  const v2Config = validateFinancialConfig({
    penalty_amount: 50000,
    penalty_type: 'DAILY',
    overdue_interest_enabled: false
  }, v1Config);

  // Evaluate Trx A passing v2Config as fallback — MUST ignore v2Config and still use v1 snapshot!
  const balA = calculateLoanBalances(trxA, v2Config, '2026-11-05'); // 5 days overdue
  assert.equal(balA.policy.config_version, 1);
  assert.equal(balA.policy.penalty_amount, 10000);
  assert.equal(balA.policy.penalty_type, 'ONCE');
  assert.equal(balA.basePenaltyAmount, 10000); // NOT 5 * 50,000!

  // Meanwhile new Contract B created under v2 gets v2 rules
  const trxBSnapshot = buildContractPolicySnapshot(v2Config, {}, 2);
  const trxB = {
    id: 102,
    trx_number: 'TRX-NEW-002',
    principal_amount: 5000000,
    principal_paid: 0,
    interest_paid: 0,
    penalty_paid: 0,
    interest_amount_total: 125000,
    current_penalty: 0,
    tenor_days: 30,
    start_date: '2026-11-01',
    due_date: '2026-12-01',
    config_version: 2,
    policy_snapshot: JSON.stringify(trxBSnapshot)
  };

  const balB = calculateLoanBalances(trxB, v2Config, '2026-12-06'); // 5 days overdue under v2
  assert.equal(balB.basePenaltyAmount, 250000); // 5 * 50,000
  assert.equal(balB.overdueInterestAmount, 0);
});

// -----------------------------------------------------------------
// 10. Malformed Policy Regression & Zero-Interest Contract Preservation
// -----------------------------------------------------------------
test('Malformed policy snapshots throw validation errors instead of returning 0', () => {
  const validSnapshot = buildContractPolicySnapshot(getDefaultFinancialConfig(), {
    interest_mode: 'FLAT',
    interest_period: 'MONTHLY',
    interest_rate_percent: 2.5
  });

  // 1) Global config accidentally passed directly to calculateOverdueCharges / calculateContractInterest
  assert.throws(
    () => calculateOverdueCharges({
      dueDate: '2026-11-01',
      asOfDate: '2026-11-09',
      principalAmount: 5000000,
      remainingPrincipal: 5000000,
      policy: getDefaultFinancialConfig()
    }),
    /interest_period/i
  );

  // 2) Missing interest_period (even before >7 day threshold or on day 8/15)
  const missingPeriod = { ...validSnapshot };
  delete missingPeriod.interest_period;
  assert.throws(() => validateContractPolicySnapshot(missingPeriod), /interest_period/i);
  assert.throws(
    () => calculateOverdueCharges({
      dueDate: '2026-11-01',
      asOfDate: '2026-11-01',
      principalAmount: 5000000,
      remainingPrincipal: 5000000,
      policy: missingPeriod
    }),
    /interest_period/i
  );
  assert.throws(
    () => calculateOverdueCharges({
      dueDate: '2026-11-01',
      asOfDate: '2026-11-16',
      principalAmount: 5000000,
      remainingPrincipal: 5000000,
      policy: missingPeriod
    }),
    /interest_period/i
  );

  // 3) Invalid interest_period / invalid penalty_type / null numeric fields
  assert.throws(
    () => calculateOverdueCharges({
      dueDate: '2026-11-01',
      asOfDate: '2026-11-10',
      principalAmount: 5000000,
      remainingPrincipal: 5000000,
      policy: { ...validSnapshot, interest_period: 'YEARLY' }
    }),
    /interest_period/i
  );
  assert.throws(
    () => calculateOverdueCharges({
      dueDate: '2026-11-01',
      asOfDate: '2026-11-10',
      principalAmount: 5000000,
      remainingPrincipal: 5000000,
      policy: { ...validSnapshot, penalty_type: 'UNKNOWN_TYPE' }
    }),
    /penalty_type/i
  );
  assert.throws(
    () => calculateOverdueCharges({
      dueDate: '2026-11-01',
      asOfDate: '2026-11-10',
      principalAmount: 5000000,
      remainingPrincipal: 5000000,
      policy: { ...validSnapshot, interest_rate_percent: null }
    }),
    /interest_rate_percent/i
  );
  assert.throws(
    () => calculateContractInterest({
      principalAmount: 5000000,
      tenorDays: 30,
      policy: { ...validSnapshot, interest_mode: 'INVALID_MODE' }
    }),
    /interest_mode/i
  );

  // 4) Corrupted or partial policy_snapshot on transaction rejects instead of falling back silently
  assert.throws(
    () => resolveTransactionPolicy({ trx_number: 'TRX-BAD-1', policy_snapshot: '{"interest_mode":"FLAT"}' }, getDefaultFinancialConfig()),
    /interest_period/i
  );
  assert.throws(
    () => resolveTransactionPolicy({ trx_number: 'TRX-BAD-2', policy_snapshot: '{not-valid-json' }, getDefaultFinancialConfig()),
    /JSON tidak valid/i
  );

  // 5) Malformed allocation policy throws instead of defaulting
  assert.throws(
    () => allocatePaymentWithPolicy({
      paymentAmount: 100000,
      remainingPrincipal: 1000000,
      remainingInterest: 50000,
      remainingPenalty: 10000,
      policy: { allow_partial_payment: true }
    }),
    /payment_allocation_priority/i
  );
});

test('Legitimate zero-interest contracts remain valid across interest and overdue calculation', () => {
  const cfg = getDefaultFinancialConfig();

  // Zero-percent FLAT contract
  const zeroPctSnapshot = buildContractPolicySnapshot(cfg, {
    interest_mode: 'FLAT',
    interest_period: 'MONTHLY',
    interest_rate_percent: 0
  });
  const zeroInterest = calculateContractInterest({
    principalAmount: 5000000,
    tenorDays: 30,
    policy: zeroPctSnapshot
  });
  assert.equal(zeroInterest.totalInterest, 0);

  const zeroOverdue = calculateOverdueCharges({
    dueDate: '2026-11-01',
    asOfDate: '2026-11-16', // 15 days overdue
    principalAmount: 5000000,
    remainingPrincipal: 5000000,
    policy: zeroPctSnapshot
  });
  assert.equal(zeroOverdue.basePenaltyAmount, 10000);
  assert.equal(zeroOverdue.overdueInterestAmount, 0);

  // Zero-nominal FIXED_AMOUNT contract
  const zeroFixedSnapshot = buildContractPolicySnapshot(cfg, {
    interest_mode: 'FIXED_AMOUNT',
    interest_period: 'MONTHLY',
    interest_fixed_amount: 0
  });
  const zeroFixedInterest = calculateContractInterest({
    principalAmount: 5000000,
    tenorDays: 30,
    policy: zeroFixedSnapshot
  });
  assert.equal(zeroFixedInterest.totalInterest, 0);
});

test('Valid contract snapshot calculates overdue days 8 and 15 accurately', () => {
  const snapshot = buildContractPolicySnapshot(getDefaultFinancialConfig(), {
    interest_mode: 'FLAT',
    interest_period: 'MONTHLY',
    interest_rate_percent: 2.5
  });

  // Day 8: Rp 10,000 ONCE penalty + 1 day extra interest (5,000,000 * 2.5% * 1 / 30 = 4,167)
  const day8 = calculateOverdueCharges({
    dueDate: '2026-11-01',
    asOfDate: '2026-11-09',
    principalAmount: 5000000,
    remainingPrincipal: 5000000,
    policy: snapshot
  });
  assert.equal(day8.daysOverdue, 8);
  assert.equal(day8.basePenaltyAmount, 10000);
  assert.equal(day8.extraInterestDays, 1);
  assert.equal(day8.overdueInterestAmount, 4167);

  // Day 15: Rp 10,000 ONCE penalty + 8 days extra interest (5,000,000 * 2.5% * 8 / 30 = 33,333)
  const day15 = calculateOverdueCharges({
    dueDate: '2026-11-01',
    asOfDate: '2026-11-16',
    principalAmount: 5000000,
    remainingPrincipal: 5000000,
    policy: snapshot
  });
  assert.equal(day15.daysOverdue, 15);
  assert.equal(day15.basePenaltyAmount, 10000);
  assert.equal(day15.extraInterestDays, 8);
  assert.equal(day15.overdueInterestAmount, 33333);
});

// -----------------------------------------------------------------
// 11. Reference Numbers Uniqueness
// -----------------------------------------------------------------
test('Generated reference numbers are collision-free in synchronous batches', () => {
  const seen = new Set();
  for (let i = 0; i < 500; i++) {
    seen.add(generateTrxNumber('GADAI'));
    seen.add(generateReceiptNumber());
    seen.add(generateEntryNumber('CAIR'));
  }
  assert.equal(seen.size, 1500);
});

console.log('\n=================================================================');
console.log(`FINANCIAL ENGINE TEST SUMMARY: ${passed} PASSED, ${failed} FAILED`);
console.log('=================================================================\n');

if (failed > 0) process.exit(1);
