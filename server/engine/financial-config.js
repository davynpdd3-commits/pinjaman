/**
 * FINANCIAL CONFIGURATION SCHEMA & VALIDATOR
 * ==========================================
 * Single source of truth for configurable business rules,
 * validation, default enterprise configuration, and contract snapshots.
 *
 * All currency values are strictly INTEGER Rupiah.
 */

export const INTEREST_MODES = ['FLAT', 'PERCENTAGE', 'FIXED_AMOUNT'];
export const INTEREST_PERIODS = ['DAILY', 'WEEKLY', 'PER_15_DAYS', 'MONTHLY'];
export const PENALTY_TYPES = ['ONCE', 'DAILY', 'LEGACY_PERCENT_DAILY'];
export const ROUNDING_POLICIES = [
  'NONE',
  'NEAREST_100',
  'NEAREST_500',
  'NEAREST_1000',
  'UP_100',
  'UP_1000',
  'DOWN_1000'
];
export const PERIOD_CALC_MODES = ['FULL_PERIOD', 'PROPORTIONAL'];
export const EARLY_SETTLEMENT_MODES = ['FULL_CONTRACT_INTEREST', 'PRORATED_TO_DATE', 'NO_INTEREST'];
export const ALLOCATION_BUCKETS = ['PENALTY', 'INTEREST', 'PRINCIPAL'];

/**
 * Factory for the business default financial configuration.
 * Returned fresh as a validated immutable object.
 *
 * Business Defaults:
 * - Penalty: Rp 10,000 flat
 * - Penalty starts on 1st overdue day (grace_period_days = 0, penalty_start_day = 1)
 * - Penalty type: ONCE per overdue period
 * - Additional contractual interest enabled after > 7 overdue days
 */
export function getDefaultFinancialConfig() {
  return validateFinancialConfig({
    // 1. Interest Rules
    default_interest_mode: 'FLAT',
    default_interest_period: 'MONTHLY',
    default_interest_rate_percent: 2.5,
    default_interest_fixed_amount: 0,
    period_calculation_mode: 'FULL_PERIOD',

    // 2. Penalty Rules
    penalty_amount: 10000,
    penalty_start_day: 1,
    penalty_type: 'ONCE',
    penalty_rate_percent: 0.5, // Only used if explicitly selecting legacy mode
    overdue_interest_enabled: true,
    overdue_interest_after_days: 7, // > 7 days => starts on day 8
    overdue_interest_period_mode: 'PROPORTIONAL', // Follows contractual rate proportionally per extra day, rounded via rounding_policy

    // 3. Grace Period & Rounding
    grace_period_days: 0,
    rounding_policy: 'NONE',

    // 4. Payment Rules
    allow_partial_payment: true,
    allow_early_settlement: true,
    early_settlement_interest_mode: 'FULL_CONTRACT_INTEREST',
    early_settlement_discount_percent: 0,
    payment_allocation_priority: ['PENALTY', 'INTEREST', 'PRINCIPAL']
  });
}

function assertBoolean(val, fieldName) {
  if (typeof val === 'boolean') return val;
  if (val === 1 || val === '1' || val === 'true') return true;
  if (val === 0 || val === '0' || val === 'false') return false;
  throw new Error(`Konfigurasi '${fieldName}' harus berupa boolean (true/false).`);
}

function assertIntegerRange(val, fieldName, min, max) {
  if (
    val === null ||
    val === undefined ||
    typeof val === 'boolean' ||
    typeof val === 'object' ||
    (typeof val === 'string' && val.trim() === '')
  ) {
    throw new Error(`Konfigurasi '${fieldName}' wajib berupa bilangan bulat (integer).`);
  }
  const num = Number(val);
  if (!Number.isFinite(num) || !Number.isInteger(num)) {
    throw new Error(`Konfigurasi '${fieldName}' harus berupa bilangan bulat (integer).`);
  }
  if (num < min || num > max) {
    throw new Error(`Konfigurasi '${fieldName}' harus di antara ${min} dan ${max}.`);
  }
  return num;
}

function assertNumberRange(val, fieldName, min, max) {
  if (
    val === null ||
    val === undefined ||
    typeof val === 'boolean' ||
    typeof val === 'object' ||
    (typeof val === 'string' && val.trim() === '')
  ) {
    throw new Error(`Konfigurasi '${fieldName}' wajib berupa angka valid.`);
  }
  const num = Number(val);
  if (!Number.isFinite(num)) {
    throw new Error(`Konfigurasi '${fieldName}' harus berupa angka valid.`);
  }
  if (num < min || num > max) {
    throw new Error(`Konfigurasi '${fieldName}' harus di antara ${min} dan ${max}.`);
  }
  // Normalize to max 4 decimal places cleanly
  return Math.round(num * 10000) / 10000;
}

function assertEnum(val, fieldName, allowedValues) {
  if (!allowedValues.includes(val)) {
    throw new Error(`Konfigurasi '${fieldName}' tidak valid ('${val}'). Pilihan: ${allowedValues.join(', ')}.`);
  }
  return val;
}

function assertAllocationPriority(arr) {
  if (!Array.isArray(arr) || arr.length !== 3) {
    throw new Error("Konfigurasi 'payment_allocation_priority' harus berisi tepat 3 urutan komponen.");
  }
  const unique = new Set(arr);
  for (const bucket of ALLOCATION_BUCKETS) {
    if (!unique.has(bucket)) {
      throw new Error(`'payment_allocation_priority' wajib mencakup PENALTY, INTEREST, dan PRINCIPAL.`);
    }
  }
  return Object.freeze([...arr]);
}

/**
 * Strictly validates and normalizes a complete or partial financial configuration.
 * Missing fields fall back to baseline defaults ONLY during explicit bootstrap/merge,
 * or rejects invalid values immediately.
 *
 * @param {Object} rawInput
 * @param {Object} [baseConfig] - Existing validated config for partial updates
 * @returns {Readonly<Object>} Frozen validated configuration object
 */
export function validateFinancialConfig(rawInput, baseConfig = null) {
  if (!rawInput || typeof rawInput !== 'object') {
    throw new Error('Objek konfigurasi finansial tidak valid.');
  }

  const merged = baseConfig ? { ...baseConfig, ...rawInput } : { ...rawInput };

  const validated = {
    // 1. Interest settings
    default_interest_mode: assertEnum(
      merged.default_interest_mode,
      'default_interest_mode',
      INTEREST_MODES
    ),
    default_interest_period: assertEnum(
      merged.default_interest_period,
      'default_interest_period',
      INTEREST_PERIODS
    ),
    default_interest_rate_percent: assertNumberRange(
      merged.default_interest_rate_percent,
      'default_interest_rate_percent',
      0,
      100
    ),
    default_interest_fixed_amount: assertIntegerRange(
      merged.default_interest_fixed_amount ?? 0,
      'default_interest_fixed_amount',
      0,
      1000000000
    ),
    period_calculation_mode: assertEnum(
      merged.period_calculation_mode ?? 'FULL_PERIOD',
      'period_calculation_mode',
      PERIOD_CALC_MODES
    ),

    // 2. Penalty settings
    penalty_amount: assertIntegerRange(
      merged.penalty_amount,
      'penalty_amount',
      0,
      1000000000
    ),
    penalty_start_day: assertIntegerRange(
      merged.penalty_start_day,
      'penalty_start_day',
      1,
      365
    ),
    penalty_type: assertEnum(
      merged.penalty_type,
      'penalty_type',
      PENALTY_TYPES
    ),
    penalty_rate_percent: assertNumberRange(
      merged.penalty_rate_percent ?? 0,
      'penalty_rate_percent',
      0,
      100
    ),
    overdue_interest_enabled: assertBoolean(
      merged.overdue_interest_enabled,
      'overdue_interest_enabled'
    ),
    overdue_interest_after_days: assertIntegerRange(
      merged.overdue_interest_after_days,
      'overdue_interest_after_days',
      0,
      365
    ),
    overdue_interest_period_mode: assertEnum(
      merged.overdue_interest_period_mode ?? 'PROPORTIONAL',
      'overdue_interest_period_mode',
      PERIOD_CALC_MODES
    ),

    // 3. Grace period & rounding
    grace_period_days: assertIntegerRange(
      merged.grace_period_days,
      'grace_period_days',
      0,
      90
    ),
    rounding_policy: assertEnum(
      merged.rounding_policy,
      'rounding_policy',
      ROUNDING_POLICIES
    ),

    // 4. Payment settings
    allow_partial_payment: assertBoolean(
      merged.allow_partial_payment,
      'allow_partial_payment'
    ),
    allow_early_settlement: assertBoolean(
      merged.allow_early_settlement,
      'allow_early_settlement'
    ),
    early_settlement_interest_mode: assertEnum(
      merged.early_settlement_interest_mode ?? 'FULL_CONTRACT_INTEREST',
      'early_settlement_interest_mode',
      EARLY_SETTLEMENT_MODES
    ),
    early_settlement_discount_percent: assertNumberRange(
      merged.early_settlement_discount_percent ?? 0,
      'early_settlement_discount_percent',
      0,
      100
    ),
    payment_allocation_priority: assertAllocationPriority(
      merged.payment_allocation_priority
    )
  };

  return Object.freeze(validated);
}

/**
 * Builds an immutable contract policy snapshot stored inside each loan transaction
 * at origination time, combining global config with contract-specific choices.
 *
 * @param {Object} activeConfig - Validated global financial configuration
 * @param {Object} contractParams - Contract-level parameters from disbursement
 * @param {number|null} [configVersion] - Active config version number
 * @returns {Readonly<Object>} Frozen contract snapshot
 */
export function buildContractPolicySnapshot(activeConfig, contractParams = {}, configVersion = null) {
  const cfg = validateFinancialConfig(activeConfig);

  const interestMode = contractParams.interest_mode
    ? assertEnum(contractParams.interest_mode, 'interest_mode', INTEREST_MODES)
    : cfg.default_interest_mode;

  const interestPeriod = contractParams.interest_period
    ? assertEnum(contractParams.interest_period, 'interest_period', INTEREST_PERIODS)
    : (contractParams.interest_type && INTEREST_PERIODS.includes(contractParams.interest_type)
      ? contractParams.interest_type
      : cfg.default_interest_period);

  const ratePercent = contractParams.interest_rate_percent !== undefined
    ? assertNumberRange(contractParams.interest_rate_percent, 'interest_rate_percent', 0, 100)
    : cfg.default_interest_rate_percent;

  const fixedAmount = contractParams.interest_fixed_amount !== undefined
    ? assertIntegerRange(contractParams.interest_fixed_amount, 'interest_fixed_amount', 0, 1000000000)
    : cfg.default_interest_fixed_amount;

  const gracePeriodDays = contractParams.grace_period_days !== undefined
    ? assertIntegerRange(contractParams.grace_period_days, 'grace_period_days', 0, 90)
    : cfg.grace_period_days;

  const penaltyAmount = contractParams.penalty_amount !== undefined
    ? assertIntegerRange(contractParams.penalty_amount, 'penalty_amount', 0, 1000000000)
    : cfg.penalty_amount;

  const penaltyType = contractParams.penalty_type
    ? assertEnum(contractParams.penalty_type, 'penalty_type', PENALTY_TYPES)
    : cfg.penalty_type;

  const penaltyRatePercent = contractParams.penalty_rate_percent !== undefined
    ? assertNumberRange(contractParams.penalty_rate_percent, 'penalty_rate_percent', 0, 100)
    : cfg.penalty_rate_percent;

  return validateContractPolicySnapshot({
    config_version: configVersion,
    // Contract interest settings
    interest_mode: interestMode,
    interest_period: interestPeriod,
    interest_rate_percent: ratePercent,
    interest_fixed_amount: fixedAmount,
    period_calculation_mode: cfg.period_calculation_mode,

    // Penalty rules captured at contract creation
    penalty_amount: penaltyAmount,
    penalty_start_day: cfg.penalty_start_day,
    penalty_type: penaltyType,
    penalty_rate_percent: penaltyRatePercent,
    overdue_interest_enabled: cfg.overdue_interest_enabled,
    overdue_interest_after_days: cfg.overdue_interest_after_days,
    overdue_interest_period_mode: cfg.overdue_interest_period_mode,

    // Grace & rounding
    grace_period_days: gracePeriodDays,
    rounding_policy: cfg.rounding_policy,

    // Payment rules
    allow_partial_payment: cfg.allow_partial_payment,
    allow_early_settlement: cfg.allow_early_settlement,
    early_settlement_interest_mode: cfg.early_settlement_interest_mode,
    early_settlement_discount_percent: cfg.early_settlement_discount_percent,
    payment_allocation_priority: cfg.payment_allocation_priority
  });
}

/**
 * Strictly validates a contract policy snapshot before any interest, overdue,
 * or balance calculation runs. Never silently replaces missing fields with defaults.
 * Preserves legitimate zero-interest contracts (explicit 0% or Rp 0).
 *
 * @param {Object} rawPolicy - Contract policy snapshot object
 * @returns {Readonly<Object>} Frozen validated contract policy snapshot
 */
export function validateContractPolicySnapshot(rawPolicy) {
  if (!rawPolicy || typeof rawPolicy !== 'object' || Array.isArray(rawPolicy)) {
    throw new Error('Contract policy snapshot tidak valid atau kosong.');
  }

  if (
    ('default_interest_mode' in rawPolicy || 'default_interest_period' in rawPolicy) &&
    !('interest_period' in rawPolicy)
  ) {
    throw new Error(
      "Objek konfigurasi global diterima, namun kalkulasi membutuhkan contract policy snapshot yang memiliki 'interest_period' dan 'interest_mode'."
    );
  }

  const interestMode = assertEnum(rawPolicy.interest_mode, 'interest_mode', INTEREST_MODES);
  const interestPeriod = assertEnum(rawPolicy.interest_period, 'interest_period', INTEREST_PERIODS);

  const interestRatePercent =
    interestMode === 'FIXED_AMOUNT' && rawPolicy.interest_rate_percent === undefined
      ? 0
      : assertNumberRange(rawPolicy.interest_rate_percent, 'interest_rate_percent', 0, 100);

  const interestFixedAmount =
    interestMode !== 'FIXED_AMOUNT' && rawPolicy.interest_fixed_amount === undefined
      ? 0
      : assertIntegerRange(rawPolicy.interest_fixed_amount, 'interest_fixed_amount', 0, 1000000000);

  const periodCalculationMode = assertEnum(
    rawPolicy.period_calculation_mode,
    'period_calculation_mode',
    PERIOD_CALC_MODES
  );

  const penaltyType = assertEnum(rawPolicy.penalty_type, 'penalty_type', PENALTY_TYPES);
  const penaltyAmount =
    penaltyType === 'LEGACY_PERCENT_DAILY' && rawPolicy.penalty_amount === undefined
      ? 0
      : assertIntegerRange(rawPolicy.penalty_amount, 'penalty_amount', 0, 1000000000);
  const penaltyStartDay = assertIntegerRange(rawPolicy.penalty_start_day, 'penalty_start_day', 1, 365);
  const penaltyRatePercent =
    penaltyType !== 'LEGACY_PERCENT_DAILY' && rawPolicy.penalty_rate_percent === undefined
      ? 0
      : assertNumberRange(rawPolicy.penalty_rate_percent, 'penalty_rate_percent', 0, 100);

  const overdueInterestEnabled = assertBoolean(
    rawPolicy.overdue_interest_enabled,
    'overdue_interest_enabled'
  );
  const overdueInterestAfterDays = assertIntegerRange(
    rawPolicy.overdue_interest_after_days,
    'overdue_interest_after_days',
    0,
    365
  );
  const overdueInterestPeriodMode = assertEnum(
    rawPolicy.overdue_interest_period_mode,
    'overdue_interest_period_mode',
    PERIOD_CALC_MODES
  );

  const gracePeriodDays = assertIntegerRange(rawPolicy.grace_period_days, 'grace_period_days', 0, 90);
  const roundingPolicy = assertEnum(rawPolicy.rounding_policy, 'rounding_policy', ROUNDING_POLICIES);
  const allowPartialPayment = assertBoolean(rawPolicy.allow_partial_payment, 'allow_partial_payment');
  const allowEarlySettlement = assertBoolean(rawPolicy.allow_early_settlement, 'allow_early_settlement');
  const earlySettlementInterestMode = assertEnum(
    rawPolicy.early_settlement_interest_mode,
    'early_settlement_interest_mode',
    EARLY_SETTLEMENT_MODES
  );
  const earlySettlementDiscountPercent = assertNumberRange(
    rawPolicy.early_settlement_discount_percent,
    'early_settlement_discount_percent',
    0,
    100
  );
  const paymentAllocationPriority = assertAllocationPriority(rawPolicy.payment_allocation_priority);

  return Object.freeze({
    config_version: rawPolicy.config_version ?? null,
    interest_mode: interestMode,
    interest_period: interestPeriod,
    interest_rate_percent: interestRatePercent,
    interest_fixed_amount: interestFixedAmount,
    period_calculation_mode: periodCalculationMode,
    penalty_amount: penaltyAmount,
    penalty_start_day: penaltyStartDay,
    penalty_type: penaltyType,
    penalty_rate_percent: penaltyRatePercent,
    overdue_interest_enabled: overdueInterestEnabled,
    overdue_interest_after_days: overdueInterestAfterDays,
    overdue_interest_period_mode: overdueInterestPeriodMode,
    grace_period_days: gracePeriodDays,
    rounding_policy: roundingPolicy,
    allow_partial_payment: allowPartialPayment,
    allow_early_settlement: allowEarlySettlement,
    early_settlement_interest_mode: earlySettlementInterestMode,
    early_settlement_discount_percent: earlySettlementDiscountPercent,
    payment_allocation_priority: paymentAllocationPriority
  });
}

/**
 * Validates payment allocation policy fields on either a contract snapshot
 * or a global financial config object.
 *
 * @param {Object} rawPolicy
 * @returns {{ allow_partial_payment: boolean, payment_allocation_priority: readonly string[] }}
 */
export function validateAllocationPolicy(rawPolicy) {
  if (!rawPolicy || typeof rawPolicy !== 'object' || Array.isArray(rawPolicy)) {
    throw new Error('Policy konfigurasi wajib tersedia untuk alokasi pembayaran.');
  }
  return {
    allow_partial_payment: assertBoolean(rawPolicy.allow_partial_payment, 'allow_partial_payment'),
    payment_allocation_priority: assertAllocationPriority(rawPolicy.payment_allocation_priority)
  };
}

/**
 * Resolves the effective policy for an existing transaction.
 * Strictly prioritizes `trx.policy_snapshot` so rule updates never apply retroactively.
 *
 * @param {Object} trx - Transaction record
 * @param {Object|null} [fallbackConfig] - Fallback config if legacy row has no snapshot
 * @returns {Readonly<Object>}
 */
export function resolveTransactionPolicy(trx, fallbackConfig = null) {
  const hasSnapshot =
    trx &&
    trx.policy_snapshot !== undefined &&
    trx.policy_snapshot !== null &&
    trx.policy_snapshot !== '';

  if (hasSnapshot) {
    let parsed;
    if (typeof trx.policy_snapshot === 'string') {
      try {
        parsed = JSON.parse(trx.policy_snapshot);
      } catch (err) {
        throw new Error(
          `Snapshot kebijakan kontrak transaksi ${trx?.trx_number || trx?.id || ''} rusak (JSON tidak valid): ${err.message}`
        );
      }
    } else {
      parsed = trx.policy_snapshot;
    }

    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error(
        `Snapshot kebijakan kontrak transaksi ${trx?.trx_number || trx?.id || ''} tidak valid.`
      );
    }

    return validateContractPolicySnapshot({
      ...parsed,
      config_version: parsed.config_version ?? trx.config_version ?? null
    });
  }

  if (!fallbackConfig) {
    throw new Error(`Transaksi ${trx?.trx_number || trx?.id || ''} tidak memiliki policy_snapshot dan fallbackConfig tidak diberikan.`);
  }

  return buildContractPolicySnapshot(fallbackConfig, {
    interest_mode: trx?.interest_mode || undefined,
    interest_period: trx?.interest_period || trx?.interest_type || undefined,
    interest_rate_percent: trx?.interest_rate_percent ?? undefined,
    interest_fixed_amount: trx?.interest_fixed_amount ?? undefined,
    grace_period_days: trx?.grace_period_days ?? undefined,
    penalty_rate_percent: trx?.penalty_rate_percent ?? undefined
  });
}
