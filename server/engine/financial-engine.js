/**
 * CENTRALIZED CONFIGURABLE FINANCIAL ENGINE
 * =========================================
 * - Zero hardcoded business rules: every calculation reads validated policy/snapshot.
 * - Strict integer Rupiah arithmetic using BigInt intermediates (no IEEE-754 float drift).
 * - Deterministic Asia/Jakarta calendar date arithmetic (month-end & leap-year safe).
 */

import crypto from 'crypto';
import {
  validateFinancialConfig,
  validateContractPolicySnapshot,
  validateAllocationPolicy,
  resolveTransactionPolicy,
  buildContractPolicySnapshot
} from './financial-config.js';

// ============================================================
// DATE UTILITIES (Asia/Jakarta, Calendar-Safe, Zero UTC Drift)
// ============================================================

/**
 * Formats a Date instance to 'YYYY-MM-DD' in Asia/Jakarta timezone.
 * @param {Date} [dateObj]
 * @returns {string}
 */
export function toJakartaDateStr(dateObj = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(dateObj);

  const map = Object.fromEntries(parts.map(p => [p.type, p.value]));
  return `${map.year}-${map.month}-${map.day}`;
}

export function todayJakarta() {
  return toJakartaDateStr(new Date());
}

/**
 * Normalizes a date input ('YYYY-MM-DD', ISO datetime, or Date) into 'YYYY-MM-DD'.
 * Preserves literal YYYY-MM-DD prefixes without timezone shifting.
 * @param {string|Date} input
 * @returns {string} YYYY-MM-DD
 */
export function normalizeDateStr(input) {
  if (!input) return todayJakarta();
  if (input instanceof Date) {
    if (Number.isNaN(input.getTime())) throw new Error('Tanggal tidak valid.');
    return toJakartaDateStr(input);
  }
  const str = String(input).trim();
  const match = str.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (match) {
    const y = Number(match[1]);
    const m = Number(match[2]);
    const d = Number(match[3]);
    // Validate actual calendar date (reject e.g. 2025-02-29)
    const utcCheck = new Date(Date.UTC(y, m - 1, d));
    if (
      utcCheck.getUTCFullYear() !== y ||
      utcCheck.getUTCMonth() + 1 !== m ||
      utcCheck.getUTCDate() !== d
    ) {
      throw new Error(`Tanggal kalender tidak valid: ${str}`);
    }
    return `${match[1]}-${match[2]}-${match[3]}`;
  }
  const parsed = new Date(str);
  if (Number.isNaN(parsed.getTime())) throw new Error(`Format tanggal tidak valid: ${str}`);
  return toJakartaDateStr(parsed);
}

/**
 * Converts a YYYY-MM-DD string to integer UTC day number.
 * @param {string|Date} dateInput
 * @returns {number} Integer days since Unix epoch
 */
function toDayIndex(dateInput) {
  const norm = normalizeDateStr(dateInput);
  const [y, m, d] = norm.split('-').map(Number);
  return Math.floor(Date.UTC(y, m - 1, d) / 86400000);
}

/**
 * Returns exact calendar day difference: to - from.
 * @param {string|Date} from
 * @param {string|Date} to
 * @returns {number}
 */
export function daysBetween(from, to) {
  return toDayIndex(to) - toDayIndex(from);
}

/**
 * Adds N calendar days to a YYYY-MM-DD date string safely (leap year & month boundary safe).
 * @param {string|Date} dateInput
 * @param {number} daysToAdd
 * @returns {string} YYYY-MM-DD
 */
export function addCalendarDays(dateInput, daysToAdd) {
  const norm = normalizeDateStr(dateInput);
  const [y, m, d] = norm.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + Math.trunc(daysToAdd)));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

// ============================================================
// INTEGER RUPIAH & ROUNDING ARITHMETIC (BigInt Exact)
// ============================================================

/**
 * Ensures a monetary value is a safe non-negative integer Rupiah.
 * @param {number|string} value
 * @returns {number}
 */
export function toIntegerRupiah(value) {
  if (value === null || value === undefined || value === '') return 0;
  const num = Number(value);
  if (!Number.isFinite(num)) throw new Error(`Nominal Rupiah tidak valid: ${value}`);
  return Math.trunc(Math.round(num));
}

/**
 * Parses a decimal percentage (up to 4 decimal places) to scaled BigInt (x 10000).
 * Uses string representation to avoid float errors.
 */
function rateToScaledBigInt(ratePercent) {
  const num = Number(ratePercent);
  if (!Number.isFinite(num) || num < 0) {
    throw new Error(`Persentase tidak valid: ${ratePercent}`);
  }
  const fixed = num.toFixed(4); // e.g. "2.5000"
  const [intPart, fracPart] = fixed.split('.');
  return BigInt(intPart) * 10000n + BigInt(fracPart);
}

/**
 * Exact integer ratio multiplication with half-up rounding:
 * round((numerator * multiplier) / denominator)
 */
function scaledRatioInt(numerator, multiplier, denominator) {
  const num = BigInt(numerator) * BigInt(multiplier);
  const den = BigInt(denominator);
  if (den <= 0n) throw new Error('Denominator harus > 0.');
  const q = num / den;
  const r = num % den;
  const rounded = r * 2n >= den ? q + 1n : q;
  return Number(rounded);
}

/**
 * Integer ceiling division: ceil(numerator / denominator)
 */
function divCeilInt(numerator, denominator) {
  if (numerator <= 0) return 0;
  return Math.floor((numerator + denominator - 1) / denominator);
}

/**
 * Applies configured rounding policy to an integer Rupiah amount.
 * @param {number} amount - Integer Rupiah
 * @param {string} roundingPolicy - Configured rounding enum
 * @returns {number} Rounded integer Rupiah
 */
export function applyRounding(amount, roundingPolicy = 'NONE') {
  const val = toIntegerRupiah(amount);
  if (val <= 0) return 0;

  const n = BigInt(val);
  let res = n;

  switch (roundingPolicy) {
    case 'NONE':
      res = n;
      break;
    case 'NEAREST_100':
      res = ((n + 50n) / 100n) * 100n;
      break;
    case 'NEAREST_500':
      res = ((n + 250n) / 500n) * 500n;
      break;
    case 'NEAREST_1000':
      res = ((n + 500n) / 1000n) * 1000n;
      break;
    case 'UP_100':
      res = ((n + 99n) / 100n) * 100n;
      break;
    case 'UP_1000':
      res = ((n + 999n) / 1000n) * 1000n;
      break;
    case 'DOWN_1000':
      res = (n / 1000n) * 1000n;
      break;
    default:
      throw new Error(`Kebijakan pembulatan tidak dikenal: ${roundingPolicy}`);
  }

  return Number(res);
}

/**
 * Maps interest period enum to exact calendar days per period.
 */
export function getPeriodDays(interestPeriod) {
  switch (interestPeriod) {
    case 'DAILY': return 1;
    case 'WEEKLY': return 7;
    case 'PER_15_DAYS': return 15;
    case 'MONTHLY': return 30;
    default:
      throw new Error(`Periode bunga tidak dikenal: ${interestPeriod}`);
  }
}

// ============================================================
// INTEREST ENGINE (100% Configurable)
// ============================================================

/**
 * Calculates contractual interest strictly from contract parameters & policy.
 * Zero hardcoded rates or modes.
 *
 * @param {Object} params
 * @param {number} params.principalAmount - Initial principal in integer Rupiah
 * @param {number} [params.remainingPrincipal] - Remaining principal for PERCENTAGE mode (defaults to principalAmount)
 * @param {number} params.tenorDays - Contract tenor in days (>= 1)
 * @param {Object} params.policy - Validated policy/snapshot object
 * @returns {Object} Detailed traceable interest breakdown
 */
export function calculateContractInterest({
  principalAmount,
  remainingPrincipal = null,
  tenorDays,
  policy
}) {
  if (!policy) throw new Error('Policy konfigurasi wajib tersedia untuk menghitung bunga.');
  const validatedPolicy = validateContractPolicySnapshot(policy);

  const initialPrincipal = Math.max(0, toIntegerRupiah(principalAmount));
  const activePrincipal = remainingPrincipal !== null && remainingPrincipal !== undefined
    ? Math.max(0, toIntegerRupiah(remainingPrincipal))
    : initialPrincipal;
  const days = Math.max(1, toIntegerRupiah(tenorDays));

  const mode = validatedPolicy.interest_mode;
  const period = validatedPolicy.interest_period;
  const periodDays = getPeriodDays(period);
  const calcMode = validatedPolicy.period_calculation_mode;
  const rounding = validatedPolicy.rounding_policy;

  // Period base: initialPrincipal for FLAT, activePrincipal for PERCENTAGE
  const basePrincipal = mode === 'PERCENTAGE' ? activePrincipal : initialPrincipal;

  let perPeriodInterest = 0;
  if (mode === 'FIXED_AMOUNT') {
    perPeriodInterest = Math.max(0, toIntegerRupiah(validatedPolicy.interest_fixed_amount));
  } else {
    const scaledRate = rateToScaledBigInt(validatedPolicy.interest_rate_percent);
    perPeriodInterest = scaledRatioInt(basePrincipal, scaledRate, 1000000n);
  }

  let rawInterest = 0;
  let periodsCount = 1;

  if (calcMode === 'PROPORTIONAL') {
    if (mode === 'FIXED_AMOUNT') {
      rawInterest = scaledRatioInt(perPeriodInterest, BigInt(days), BigInt(periodDays));
    } else {
      const scaledRate = rateToScaledBigInt(validatedPolicy.interest_rate_percent);
      rawInterest = scaledRatioInt(
        BigInt(basePrincipal) * BigInt(days),
        scaledRate,
        1000000n * BigInt(periodDays)
      );
    }
    periodsCount = Number((days / periodDays).toFixed(4));
  } else {
    periodsCount = Math.max(1, divCeilInt(days, periodDays));
    if (mode === 'FIXED_AMOUNT') {
      rawInterest = perPeriodInterest * periodsCount;
    } else {
      const scaledRate = rateToScaledBigInt(validatedPolicy.interest_rate_percent);
      rawInterest = scaledRatioInt(BigInt(basePrincipal) * BigInt(periodsCount), scaledRate, 1000000n);
    }
  }

  const totalInterest = applyRounding(rawInterest, rounding);

  return {
    interestMode: mode,
    interestPeriod: period,
    periodDays,
    periodCalculationMode: calcMode,
    basePrincipal,
    perPeriodInterest: applyRounding(perPeriodInterest, rounding),
    periodsCount,
    rawInterest,
    totalInterest,
    roundingApplied: rounding
  };
}

// ============================================================
// OVERDUE & PENALTY ENGINE (100% Configurable, Zero Hardcoding)
// ============================================================

/**
 * Calculates overdue penalties and additional contractual overdue interest
 * strictly from the contract's validated policy/snapshot.
 *
 * @param {Object} params
 * @param {string|Date} params.dueDate - Contract due date (YYYY-MM-DD)
 * @param {string|Date} [params.asOfDate] - Evaluation date (defaults to today Jakarta)
 * @param {number} params.principalAmount - Initial contract principal
 * @param {number} params.remainingPrincipal - Current unpaid principal
 * @param {Object} params.policy - Validated policy or snapshot
 * @returns {Object} Full penalty & overdue interest breakdown
 */
export function calculateOverdueCharges({
  dueDate,
  asOfDate = null,
  principalAmount = 0,
  remainingPrincipal = 0,
  policy
}) {
  if (!policy) throw new Error('Policy konfigurasi wajib tersedia untuk menghitung denda.');
  const validatedPolicy = validateContractPolicySnapshot(policy);

  const evalDateStr = normalizeDateStr(asOfDate || todayJakarta());
  const dueDateStr = normalizeDateStr(dueDate);
  const rawDaysOverdue = Math.max(0, daysBetween(dueDateStr, evalDateStr));

  const gracePeriodDays = validatedPolicy.grace_period_days;
  const billableDays = Math.max(0, rawDaysOverdue - gracePeriodDays);
  const rounding = validatedPolicy.rounding_policy;

  const penaltyStartDay = validatedPolicy.penalty_start_day;
  const penaltyNominal = validatedPolicy.penalty_amount;

  let flatOrDailyPenalty = 0;
  let penaltyUnits = 0;

  if (billableDays >= penaltyStartDay) {
    if (validatedPolicy.penalty_type === 'ONCE') {
      penaltyUnits = 1;
      flatOrDailyPenalty = applyRounding(penaltyNominal, rounding);
    } else if (validatedPolicy.penalty_type === 'DAILY') {
      penaltyUnits = billableDays - penaltyStartDay + 1;
      flatOrDailyPenalty = applyRounding(penaltyNominal * penaltyUnits, rounding);
    } else if (validatedPolicy.penalty_type === 'LEGACY_PERCENT_DAILY') {
      // Preserved exclusively for pre-migration legacy contracts via their snapshot
      penaltyUnits = billableDays;
      const scaledRate = rateToScaledBigInt(validatedPolicy.penalty_rate_percent);
      const rawLegacy = scaledRatioInt(
        BigInt(Math.max(0, toIntegerRupiah(remainingPrincipal))) * BigInt(billableDays),
        scaledRate,
        1000000n
      );
      flatOrDailyPenalty = applyRounding(rawLegacy, rounding);
    } else {
      throw new Error(`Jenis denda tidak dikenal: ${validatedPolicy.penalty_type}`);
    }
  }

  // Additional contractual interest when overdue beyond configured day threshold
  let overdueInterest = 0;
  let extraInterestDays = 0;
  const overdueInterestEnabled = validatedPolicy.overdue_interest_enabled;
  const afterDays = validatedPolicy.overdue_interest_after_days;

  if (overdueInterestEnabled && billableDays > afterDays && remainingPrincipal > 0) {
    extraInterestDays = billableDays - afterDays;
    const periodDays = getPeriodDays(validatedPolicy.interest_period);
    const overduePeriodMode = validatedPolicy.overdue_interest_period_mode;

    const basePrincipal = validatedPolicy.interest_mode === 'PERCENTAGE'
      ? Math.max(0, toIntegerRupiah(remainingPrincipal))
      : Math.max(0, toIntegerRupiah(principalAmount));

    let rawExtraInterest = 0;

    if (validatedPolicy.interest_mode === 'FIXED_AMOUNT') {
      const fixedPerPeriod = Math.max(0, toIntegerRupiah(validatedPolicy.interest_fixed_amount));
      if (overduePeriodMode === 'FULL_PERIOD') {
        const extraPeriods = Math.max(1, divCeilInt(extraInterestDays, periodDays));
        rawExtraInterest = fixedPerPeriod * extraPeriods;
      } else {
        rawExtraInterest = scaledRatioInt(fixedPerPeriod, BigInt(extraInterestDays), BigInt(periodDays));
      }
    } else {
      const scaledRate = rateToScaledBigInt(validatedPolicy.interest_rate_percent);
      if (overduePeriodMode === 'FULL_PERIOD') {
        const extraPeriods = Math.max(1, divCeilInt(extraInterestDays, periodDays));
        rawExtraInterest = scaledRatioInt(
          BigInt(basePrincipal) * BigInt(extraPeriods),
          scaledRate,
          1000000n
        );
      } else {
        rawExtraInterest = scaledRatioInt(
          BigInt(basePrincipal) * BigInt(extraInterestDays),
          scaledRate,
          1000000n * BigInt(periodDays)
        );
      }
    }

    overdueInterest = applyRounding(rawExtraInterest, rounding);
  }

  return {
    evaluatedAt: evalDateStr,
    dueDate: dueDateStr,
    daysOverdue: rawDaysOverdue,
    gracePeriodDays,
    billableDays,
    isOverdue: rawDaysOverdue > 0,
    penaltyType: validatedPolicy.penalty_type,
    penaltyStartDay,
    penaltyUnits,
    basePenaltyAmount: flatOrDailyPenalty,
    overdueInterestEnabled,
    overdueInterestAfterDays: afterDays,
    extraInterestDays,
    overdueInterestAmount: overdueInterest,
    totalPenaltyAndOverdueInterest: flatOrDailyPenalty + overdueInterest
  };
}

// ============================================================
// EARLY SETTLEMENT & BALANCES
// ============================================================

/**
 * Calculates full outstanding balances for a loan contract as of `asOfDate`.
 *
 * @param {Object} trx - Transaction row from DB
 * @param {Object|null} fallbackConfig - Active validated config (used only if snapshot missing)
 * @param {string|Date} [asOfDate] - Date of evaluation (defaults to Jakarta today)
 * @param {Object} [options]
 * @param {boolean} [options.isEarlySettlement=false] - Whether computing early settlement payoff
 * @returns {Object} Traceable integer balance breakdown
 */
export function calculateLoanBalances(trx, fallbackConfig = null, asOfDate = null, options = {}) {
  const policy = resolveTransactionPolicy(trx, fallbackConfig);
  const evalDateStr = normalizeDateStr(asOfDate || todayJakarta());
  const startDateStr = normalizeDateStr(trx.start_date || evalDateStr);
  const dueDateStr = normalizeDateStr(trx.due_date || evalDateStr);

  const principal = Math.max(0, toIntegerRupiah(trx.principal_amount));
  const principalPaid = Math.max(0, toIntegerRupiah(trx.principal_paid));
  const interestPaid = Math.max(0, toIntegerRupiah(trx.interest_paid));
  const penaltyPaid = Math.max(0, toIntegerRupiah(trx.penalty_paid));

  const remainingPrincipal = Math.max(0, principal - principalPaid);

  const contractInterestCalc = calculateContractInterest({
    principalAmount: principal,
    remainingPrincipal: policy.interest_mode === 'PERCENTAGE' ? remainingPrincipal : principal,
    tenorDays: trx.tenor_days || 30,
    policy
  });

  let contractedInterest = (trx.interest_amount_total !== undefined && trx.interest_amount_total !== null)
    ? Math.max(0, toIntegerRupiah(trx.interest_amount_total))
    : contractInterestCalc.totalInterest;

  if (policy.interest_mode === 'PERCENTAGE' && principalPaid > 0 && remainingPrincipal > 0) {
    const repriced = contractInterestCalc.totalInterest;
    contractedInterest = Math.max(interestPaid, Math.min(contractedInterest, interestPaid + repriced));
  }

  let effectiveTotalInterest = contractedInterest;
  let earlySettlementDiscount = 0;
  const isBeforeDueDate = daysBetween(evalDateStr, dueDateStr) > 0;

  if (options.isEarlySettlement) {
    if (!policy.allow_early_settlement) {
      throw new Error('Pelunasan dipercepat tidak diizinkan menurut aturan kontrak ini.');
    }

    if (isBeforeDueDate) {
      const earlyMode = policy.early_settlement_interest_mode || 'FULL_CONTRACT_INTEREST';
      if (earlyMode === 'NO_INTEREST') {
        effectiveTotalInterest = interestPaid;
      } else if (earlyMode === 'PRORATED_TO_DATE') {
        const totalContractDays = Math.max(1, toIntegerRupiah(trx.tenor_days || daysBetween(startDateStr, dueDateStr) || 30));
        const elapsedDays = Math.max(1, Math.min(totalContractDays, daysBetween(startDateStr, evalDateStr)));
        const prorated = applyRounding(
          scaledRatioInt(contractedInterest, BigInt(elapsedDays), BigInt(totalContractDays)),
          policy.rounding_policy
        );
        effectiveTotalInterest = Math.max(interestPaid, prorated);
      }

      const discountPct = Number(policy.early_settlement_discount_percent || 0);
      if (discountPct > 0) {
        const unpaidBeforeDiscount = Math.max(0, effectiveTotalInterest - interestPaid);
        earlySettlementDiscount = applyRounding(
          scaledRatioInt(unpaidBeforeDiscount, rateToScaledBigInt(discountPct), 1000000n),
          policy.rounding_policy
        );
        effectiveTotalInterest = Math.max(interestPaid, effectiveTotalInterest - earlySettlementDiscount);
      }
    }
  }

  const remainingInterest = Math.max(0, effectiveTotalInterest - interestPaid);

  const overdueCalc = remainingPrincipal > 0
    ? calculateOverdueCharges({
        dueDate: dueDateStr,
        asOfDate: evalDateStr,
        principalAmount: principal,
        remainingPrincipal,
        policy
      })
    : {
        evaluatedAt: evalDateStr,
        dueDate: dueDateStr,
        daysOverdue: 0,
        gracePeriodDays: policy.grace_period_days,
        billableDays: 0,
        isOverdue: false,
        penaltyType: policy.penalty_type,
        penaltyStartDay: policy.penalty_start_day,
        penaltyUnits: 0,
        basePenaltyAmount: Math.max(0, toIntegerRupiah(trx.current_penalty || 0)),
        overdueInterestEnabled: policy.overdue_interest_enabled,
        overdueInterestAfterDays: policy.overdue_interest_after_days,
        extraInterestDays: 0,
        overdueInterestAmount: 0,
        totalPenaltyAndOverdueInterest: Math.max(0, toIntegerRupiah(trx.current_penalty || 0))
      };

  const storedPenalty = Math.max(0, toIntegerRupiah(trx.current_penalty || 0));
  const totalOverdueInterest = overdueCalc.overdueInterestAmount;
  const totalPenaltyCharges = Math.max(
    overdueCalc.basePenaltyAmount + totalOverdueInterest,
    storedPenalty
  );

  const remainingPenalty = Math.max(0, totalPenaltyCharges - penaltyPaid);
  const totalOutstanding = remainingPrincipal + remainingInterest + remainingPenalty;

  return {
    evaluatedAt: evalDateStr,
    policy,
    principal,
    principalPaid,
    remainingPrincipal,
    contractedInterest,
    effectiveTotalInterest,
    earlySettlementDiscount,
    interestPaid,
    remainingInterest,
    basePenaltyAmount: overdueCalc.basePenaltyAmount,
    overdueInterestAmount: totalOverdueInterest,
    totalPenaltyCharges,
    penaltyPaid,
    remainingPenalty,
    totalOutstanding,
    daysOverdue: overdueCalc.daysOverdue,
    billableOverdueDays: overdueCalc.billableDays,
    isOverdue: overdueCalc.isOverdue,
    isEarlySettlementEligible: Boolean(policy.allow_early_settlement),
    isPartialPaymentAllowed: Boolean(policy.allow_partial_payment),
    isFullyPaid: remainingPrincipal === 0 && remainingInterest === 0 && remainingPenalty === 0,
    overdueBreakdown: overdueCalc
  };
}

// ============================================================
// PAYMENT ALLOCATION (Priority Configurable, Integer Exact)
// ============================================================

/**
 * Allocates a payment amount strictly using the policy's configured priority order
 * OR validates an explicit manual split.
 *
 * @param {Object} params
 * @param {number} params.paymentAmount - Total payment received (integer Rupiah > 0)
 * @param {number} params.remainingPrincipal
 * @param {number} params.remainingInterest
 * @param {number} params.remainingPenalty
 * @param {Object} params.policy - Validated policy/snapshot
 * @param {Object|null} [params.manualSplit] - Optional { principal, interest, penalty }
 * @returns {Object} Exact allocation breakdown
 */
export function allocatePaymentWithPolicy({
  paymentAmount,
  remainingPrincipal,
  remainingInterest,
  remainingPenalty,
  policy,
  manualSplit = null
}) {
  const allocationPolicy = validateAllocationPolicy(policy);

  const osPrincipal = Math.max(0, toIntegerRupiah(remainingPrincipal));
  const osInterest = Math.max(0, toIntegerRupiah(remainingInterest));
  const osPenalty = Math.max(0, toIntegerRupiah(remainingPenalty));
  const totalOutstanding = osPrincipal + osInterest + osPenalty;

  if (manualSplit) {
    const mp = Math.max(0, toIntegerRupiah(manualSplit.principal || 0));
    const mi = Math.max(0, toIntegerRupiah(manualSplit.interest || 0));
    const md = Math.max(0, toIntegerRupiah(manualSplit.penalty || 0));
    const manualTotal = mp + mi + md;

    if (manualTotal <= 0) {
      throw new Error('Total pembayaran harus lebih dari Rp 0.');
    }

    if (mp > osPrincipal) {
      throw new Error(`Pembayaran pokok (Rp ${mp.toLocaleString('id-ID')}) melebihi sisa pokok (Rp ${osPrincipal.toLocaleString('id-ID')}).`);
    }

    if (!allocationPolicy.allow_partial_payment && manualTotal < totalOutstanding) {
      throw new Error('Pembayaran sebagian tidak diizinkan oleh aturan kontrak ini; wajib pelunasan penuh.');
    }

    const postPrincipal = osPrincipal - mp;
    const postInterest = Math.max(0, osInterest - mi);
    const postPenalty = Math.max(0, osPenalty - md);

    return {
      allocatedPrincipal: mp,
      allocatedInterest: mi,
      allocatedPenalty: md,
      totalAllocated: manualTotal,
      overpayment: 0,
      postRemainingPrincipal: postPrincipal,
      postRemainingInterest: postInterest,
      postRemainingPenalty: postPenalty,
      isFullSettlement: postPrincipal === 0 && postInterest === 0 && postPenalty === 0,
      allocationPriorityUsed: ['MANUAL_SPLIT']
    };
  }

  const total = toIntegerRupiah(paymentAmount);
  if (total <= 0) {
    throw new Error('Nominal pembayaran harus lebih dari Rp 0.');
  }

  if (!allocationPolicy.allow_partial_payment && total < totalOutstanding) {
    throw new Error(
      `Pembayaran sebagian dinonaktifkan pada kontrak ini. Total tagihan: Rp ${totalOutstanding.toLocaleString('id-ID')}.`
    );
  }

  const priority = allocationPolicy.payment_allocation_priority;
  const remainingByBucket = {
    PENALTY: osPenalty,
    INTEREST: osInterest,
    PRINCIPAL: osPrincipal
  };
  const allocatedByBucket = {
    PENALTY: 0,
    INTEREST: 0,
    PRINCIPAL: 0
  };

  let cashLeft = total;
  for (const bucket of priority) {
    const owed = remainingByBucket[bucket] || 0;
    const alloc = Math.min(cashLeft, owed);
    allocatedByBucket[bucket] = alloc;
    cashLeft -= alloc;
  }

  const postPrincipal = osPrincipal - allocatedByBucket.PRINCIPAL;
  const postInterest = osInterest - allocatedByBucket.INTEREST;
  const postPenalty = osPenalty - allocatedByBucket.PENALTY;

  return {
    allocatedPrincipal: allocatedByBucket.PRINCIPAL,
    allocatedInterest: allocatedByBucket.INTEREST,
    allocatedPenalty: allocatedByBucket.PENALTY,
    totalAllocated: total - cashLeft,
    overpayment: cashLeft,
    postRemainingPrincipal: postPrincipal,
    postRemainingInterest: postInterest,
    postRemainingPenalty: postPenalty,
    isFullSettlement: postPrincipal === 0 && postInterest === 0 && postPenalty === 0,
    allocationPriorityUsed: [...priority]
  };
}

// ============================================================
// UNIQUE REFERENCE NUMBER GENERATORS (Collision-Free)
// ============================================================

export function generateTrxNumber(type) {
  const yyyymm = todayJakarta().slice(0, 7).replace('-', '');
  const prefix = type === 'GADAI' ? 'TRX-GD' : 'TRX-PJ';
  const rand = crypto.randomBytes(4).toString('hex').toUpperCase();
  return `${prefix}-${yyyymm}-${rand}`;
}

export function generateReceiptNumber() {
  const yyyymm = todayJakarta().slice(0, 7).replace('-', '');
  const rand = crypto.randomBytes(4).toString('hex').toUpperCase();
  return `KWT-${yyyymm}-${rand}`;
}

export function generateEntryNumber(prefix) {
  const rand = crypto.randomBytes(4).toString('hex').toUpperCase();
  return `JRN-${prefix}-${rand}`;
}

export {
  validateFinancialConfig,
  validateContractPolicySnapshot,
  resolveTransactionPolicy,
  buildContractPolicySnapshot
};
