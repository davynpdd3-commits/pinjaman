/**
 * TRANSACTION MANAGER
 * ===================
 * Atomic financial operations using SQLite IMMEDIATE transactions / savepoints,
 * optimistic locking, idempotency keys, immutable ledger entries,
 * reversal transactions, and duplicate-free overdue accrual syncing.
 */

import { db } from '../db.js';
import { logAudit } from '../audit.js';
import {
  addCalendarDays,
  normalizeDateStr,
  todayJakarta,
  toIntegerRupiah,
  calculateContractInterest,
  calculateOverdueCharges,
  calculateLoanBalances,
  allocatePaymentWithPolicy,
  generateTrxNumber,
  generateReceiptNumber,
  generateEntryNumber
} from './financial-engine.js';
import {
  buildContractPolicySnapshot,
  resolveTransactionPolicy
} from './financial-config.js';
import { getActiveFinancialConfig } from './config-service.js';

const txDepthMap = new WeakMap();
let savepointCounter = 0;

/**
 * Executes `fn` atomically inside a DB transaction (supports nested calls via SAVEPOINT).
 */
export function withTransaction(fn, targetDb = db) {
  const activeDb = targetDb || db;
  const depth = txDepthMap.get(activeDb) || 0;

  if (depth === 0) {
    activeDb.exec('BEGIN IMMEDIATE;');
    txDepthMap.set(activeDb, 1);
    try {
      const res = fn();
      activeDb.exec('COMMIT;');
      txDepthMap.set(activeDb, 0);
      return res;
    } catch (err) {
      try { activeDb.exec('ROLLBACK;'); } catch {}
      txDepthMap.set(activeDb, 0);
      throw err;
    }
  } else {
    const spName = `sp_${++savepointCounter}`;
    activeDb.exec(`SAVEPOINT ${spName};`);
    txDepthMap.set(activeDb, depth + 1);
    try {
      const res = fn();
      activeDb.exec(`RELEASE SAVEPOINT ${spName};`);
      txDepthMap.set(activeDb, depth);
      return res;
    } catch (err) {
      try { activeDb.exec(`ROLLBACK TO SAVEPOINT ${spName};`); } catch {}
      try { activeDb.exec(`RELEASE SAVEPOINT ${spName};`); } catch {}
      txDepthMap.set(activeDb, depth);
      throw err;
    }
  }
}

/**
 * Computes prior overdue-cycle accruals (cycles strictly different from `trx.due_date`)
 * so extensions never wipe or double-charge prior overdue periods.
 */
export function getPriorCyclesAccruedPenalty(transactionId, currentDueDate, targetDb = db) {
  const activeDb = targetDb || db;
  const row = activeDb.prepare(`
    SELECT COALESCE(SUM(amount), 0) as total
    FROM transaction_accruals
    WHERE transaction_id = ?
      AND cycle_due_date != ?
      AND accrual_type IN ('PENALTY_ONCE', 'PENALTY_DAILY', 'OVERDUE_INTEREST')
  `).get(transactionId, currentDueDate);
  return Math.max(0, toIntegerRupiah(row?.total || 0));
}

/**
 * Hydrates a transaction's total penalty including prior extended cycles for accurate read-only views.
 */
export function evaluateTransactionBalances(trx, asOfDate = null, options = {}, targetDb = db) {
  const activeDb = targetDb || db;
  const activeCfg = getActiveFinancialConfig(activeDb);
  const priorPenalty = getPriorCyclesAccruedPenalty(trx.id, trx.due_date, activeDb);

  // Temporarily isolate current cycle stored penalty vs prior cycles so calculateLoanBalances
  // evaluates current cycle deterministically and adds prior locked cycles.
  const currentCycleAccrued = activeDb.prepare(`
    SELECT COALESCE(SUM(amount), 0) as total
    FROM transaction_accruals
    WHERE transaction_id = ?
      AND cycle_due_date = ?
      AND accrual_type IN ('PENALTY_ONCE', 'PENALTY_DAILY', 'OVERDUE_INTEREST')
  `).get(trx.id, trx.due_date).total || 0;

  const syntheticTrx = {
    ...trx,
    current_penalty: Math.max(0, toIntegerRupiah(currentCycleAccrued))
  };

  const bal = calculateLoanBalances(syntheticTrx, activeCfg.config, asOfDate, options);

  // Combine prior cycles' locked accruals + current cycle's total charges
  const currentCycleTotal = Math.max(
    toIntegerRupiah(currentCycleAccrued),
    bal.basePenaltyAmount + bal.overdueInterestAmount
  );
  const combinedPenaltyCharges = priorPenalty + currentCycleTotal;
  const remainingPenalty = Math.max(0, combinedPenaltyCharges - bal.penaltyPaid);
  const totalOutstanding = bal.remainingPrincipal + bal.remainingInterest + remainingPenalty;

  return {
    ...bal,
    priorCyclesPenalty: priorPenalty,
    currentCyclePenalty: currentCycleTotal,
    totalPenaltyCharges: combinedPenaltyCharges,
    remainingPenalty,
    totalOutstanding,
    isFullyPaid: bal.remainingPrincipal === 0 && bal.remainingInterest === 0 && remainingPenalty === 0
  };
}

/**
 * Idempotently records overdue penalties & extra contractual interest in `transaction_accruals`
 * and updates `transactions.current_penalty` and `transactions.status` atomically.
 * Never modifies `principal_amount`. Never double-charges.
 */
export function syncSingleTransactionAccruals(trx, asOfDate = null, targetDb = db) {
  const activeDb = targetDb || db;
  const evalDateStr = normalizeDateStr(asOfDate || todayJakarta());
  const activeCfg = getActiveFinancialConfig(activeDb);
  const policy = resolveTransactionPolicy(trx, activeCfg.config);

  return withTransaction(() => {
    const freshTrx = activeDb.prepare('SELECT * FROM transactions WHERE id = ?').get(trx.id);
    if (!freshTrx || ['PAID', 'CANCELLED', 'AUCTIONED', 'ARCHIVED'].includes(freshTrx.status)) {
      return { updated: false, penaltyTotal: freshTrx?.current_penalty || 0 };
    }

    const remainingPrincipal = Math.max(
      0,
      toIntegerRupiah(freshTrx.principal_amount) - toIntegerRupiah(freshTrx.principal_paid)
    );
    if (remainingPrincipal <= 0) {
      return { updated: false, penaltyTotal: toIntegerRupiah(freshTrx.current_penalty) };
    }

    const overdue = calculateOverdueCharges({
      dueDate: freshTrx.due_date,
      asOfDate: evalDateStr,
      principalAmount: freshTrx.principal_amount,
      remainingPrincipal,
      policy
    });

    const insertAccrual = activeDb.prepare(`
      INSERT OR IGNORE INTO transaction_accruals (
        transaction_id, accrual_key, accrual_type, cycle_due_date,
        accrual_date, amount, policy_version, notes
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);

    if (overdue.billableDays >= overdue.penaltyStartDay) {
      if (policy.penalty_type === 'ONCE') {
        if (overdue.basePenaltyAmount > 0) {
          insertAccrual.run(
            freshTrx.id,
            `PENALTY_ONCE:due=${freshTrx.due_date}`,
            'PENALTY_ONCE',
            freshTrx.due_date,
            addCalendarDays(freshTrx.due_date, overdue.gracePeriodDays + overdue.penaltyStartDay),
            overdue.basePenaltyAmount,
            policy.config_version ?? null,
            `Denda keterlambatan satu kali untuk jatuh tempo ${freshTrx.due_date}`
          );
        }
      } else if (policy.penalty_type === 'DAILY') {
        const singleDayNominal = Math.max(0, toIntegerRupiah(policy.penalty_amount));
        if (singleDayNominal > 0) {
          for (let bday = overdue.penaltyStartDay; bday <= overdue.billableDays; bday++) {
            const chargeDate = addCalendarDays(freshTrx.due_date, overdue.gracePeriodDays + bday);
            insertAccrual.run(
              freshTrx.id,
              `PENALTY_DAILY:due=${freshTrx.due_date}:bday=${bday}`,
              'PENALTY_DAILY',
              freshTrx.due_date,
              chargeDate,
              singleDayNominal,
              policy.config_version ?? null,
              `Denda harian hari efektif ke-${bday} (jatuh tempo ${freshTrx.due_date})`
            );
          }
        }
      } else if (policy.penalty_type === 'LEGACY_PERCENT_DAILY') {
        const alreadyLegacy = activeDb.prepare(`
          SELECT COALESCE(SUM(amount), 0) as total
          FROM transaction_accruals
          WHERE transaction_id = ? AND cycle_due_date = ? AND accrual_type = 'PENALTY_DAILY'
        `).get(freshTrx.id, freshTrx.due_date).total || 0;
        const delta = Math.max(0, overdue.basePenaltyAmount - alreadyLegacy);
        if (delta > 0) {
          insertAccrual.run(
            freshTrx.id,
            `LEGACY_PENALTY:due=${freshTrx.due_date}:bday=${overdue.billableDays}`,
            'PENALTY_DAILY',
            freshTrx.due_date,
            evalDateStr,
            delta,
            policy.config_version ?? 0,
            `Denda keterlambatan persentase harian (kontrak lama hari ke-${overdue.billableDays})`
          );
        }
      }
    }

    // Additional contractual overdue interest (> N days threshold)
    if (overdue.overdueInterestEnabled && overdue.overdueInterestAmount > 0) {
      const alreadyInterest = activeDb.prepare(`
        SELECT COALESCE(SUM(amount), 0) as total
        FROM transaction_accruals
        WHERE transaction_id = ? AND cycle_due_date = ? AND accrual_type = 'OVERDUE_INTEREST'
      `).get(freshTrx.id, freshTrx.due_date).total || 0;

      const delta = Math.max(0, overdue.overdueInterestAmount - alreadyInterest);
      if (delta > 0) {
        insertAccrual.run(
          freshTrx.id,
          `OVERDUE_INTEREST:due=${freshTrx.due_date}:bday=${overdue.billableDays}`,
          'OVERDUE_INTEREST',
          freshTrx.due_date,
          evalDateStr,
          delta,
          policy.config_version ?? null,
          `Tambahan bunga keterlambatan (> ${overdue.overdueInterestAfterDays} hari efektif, hari ke-${overdue.billableDays})`
        );
      }
    }

    // Recompute authoritative penalty sum from ledgerized accruals
    // For legacy pre-migration transactions that already had `current_penalty` before any accrual rows existed,
    // preserve at least `freshTrx.current_penalty` if no accruals exist yet
    const totalAccruedPenalty = activeDb.prepare(`
      SELECT COALESCE(SUM(amount), 0) as total
      FROM transaction_accruals
      WHERE transaction_id = ?
        AND accrual_type IN ('PENALTY_ONCE', 'PENALTY_DAILY', 'OVERDUE_INTEREST')
    `).get(freshTrx.id).total || 0;

    const finalPenalty = totalAccruedPenalty > 0
      ? totalAccruedPenalty
      : Math.max(0, toIntegerRupiah(freshTrx.current_penalty));

    const newStatus = overdue.isOverdue ? 'OVERDUE' : 'ACTIVE';

    let updated = false;
    if (newStatus !== freshTrx.status || finalPenalty !== toIntegerRupiah(freshTrx.current_penalty)) {
      activeDb.prepare(`
        UPDATE transactions
        SET current_penalty = ?, status = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `).run(finalPenalty, newStatus, freshTrx.id);
      updated = true;
    }

    return { updated, newStatus, penaltyTotal: finalPenalty, overdue };
  }, activeDb);
}

/**
 * Syncs all ACTIVE and OVERDUE loans atomically.
 */
export function updateOverdueStatuses(asOfDate = null, targetDb = db) {
  const activeDb = targetDb || db;
  const activeTrxs = activeDb.prepare(`
    SELECT id, due_date, current_penalty, status
    FROM transactions
    WHERE status IN ('ACTIVE', 'OVERDUE')
  `).all();

  let updatedCount = 0;
  for (const trx of activeTrxs) {
    const res = syncSingleTransactionAccruals(trx, asOfDate, activeDb);
    if (res.updated) updatedCount++;
  }
  return updatedCount;
}

/**
 * Disburses a new loan atomically using the active financial configuration snapshot.
 */
export function disburseLoan({ data, customer, user, targetDb = db }) {
  const activeDb = targetDb || db;
  const {
    trx_type,
    collateral_id,
    principal_amount,
    interest_mode,
    interest_period,
    interest_rate_percent,
    interest_fixed_amount,
    interest_type, // Legacy param alias supported gracefully
    tenor_days,
    admin_fee,
    start_date,
    penalty_amount,
    penalty_type,
    penalty_rate_percent,
    grace_period_days,
    notes
  } = data;

  const principal = toIntegerRupiah(principal_amount);
  if (principal <= 0) throw new Error('Pokok pinjaman harus lebih dari Rp 0.');

  const tenorDaysNum = toIntegerRupiah(tenor_days);
  if (tenorDaysNum <= 0 || tenorDaysNum > 3650) {
    throw new Error('Tenor pinjaman harus antara 1 hingga 3650 hari.');
  }

  const adminFeeNum = Math.max(0, toIntegerRupiah(admin_fee || 0));
  const startDateStr = normalizeDateStr(start_date || todayJakarta());
  const dueDateStr = addCalendarDays(startDateStr, tenorDaysNum);

  const activeCfg = getActiveFinancialConfig(activeDb);

  const contractSnapshot = buildContractPolicySnapshot(
    activeCfg.config,
    {
      interest_mode: interest_mode || undefined,
      interest_period: interest_period || interest_type || undefined,
      interest_rate_percent: interest_rate_percent !== undefined && interest_rate_percent !== null && interest_rate_percent !== ''
        ? Number(interest_rate_percent) : undefined,
      interest_fixed_amount: interest_fixed_amount !== undefined && interest_fixed_amount !== null && interest_fixed_amount !== ''
        ? toIntegerRupiah(interest_fixed_amount) : undefined,
      penalty_amount: penalty_amount !== undefined && penalty_amount !== null && penalty_amount !== ''
        ? toIntegerRupiah(penalty_amount) : undefined,
      penalty_type: penalty_type || undefined,
      penalty_rate_percent: penalty_rate_percent !== undefined && penalty_rate_percent !== null && penalty_rate_percent !== ''
        ? Number(penalty_rate_percent) : undefined,
      grace_period_days: grace_period_days !== undefined && grace_period_days !== null && grace_period_days !== ''
        ? toIntegerRupiah(grace_period_days) : undefined
    },
    activeCfg.version
  );

  const interestCalc = calculateContractInterest({
    principalAmount: principal,
    remainingPrincipal: principal,
    tenorDays: tenorDaysNum,
    policy: contractSnapshot
  });

  const trxNumber = generateTrxNumber(trx_type);

  return withTransaction(() => {
    // 1. Validate collateral if attached
    if (collateral_id) {
      const col = activeDb.prepare('SELECT * FROM collaterals WHERE id = ?').get(collateral_id);
      if (!col) throw new Error('Barang jaminan tidak ditemukan.');
      if (col.status !== 'STORED') {
        throw new Error(`Barang jaminan berstatus ${col.status}, tidak dapat dijadikan agunan pinjaman baru.`);
      }
      if (Number(col.customer_id) !== Number(customer.id)) {
        throw new Error('Barang jaminan bukan milik nasabah yang dipilih.');
      }
      const existingActive = activeDb.prepare(`
        SELECT trx_number FROM transactions
        WHERE collateral_id = ? AND status IN ('ACTIVE', 'OVERDUE')
      `).get(collateral_id);
      if (existingActive) {
        throw new Error(`Barang jaminan ini masih terikat pada pinjaman aktif ${existingActive.trx_number}.`);
      }
      if (principal > toIntegerRupiah(col.max_loan_limit)) {
        throw new Error(
          `Nominal pinjaman (Rp ${principal.toLocaleString('id-ID')}) melebihi plafon maksimal agunan (Rp ${toIntegerRupiah(col.max_loan_limit).toLocaleString('id-ID')}).`
        );
      }
    }

    // 2. Check cash availability inside lock
    const cashRow = activeDb.prepare(`
      SELECT
        COALESCE(SUM(CASE WHEN direction = 'IN' THEN amount ELSE 0 END), 0) -
        COALESCE(SUM(CASE WHEN direction = 'OUT' THEN amount ELSE 0 END), 0) as cash_balance
      FROM financial_ledger
    `).get();
    const cashBalance = toIntegerRupiah(cashRow?.cash_balance || 0);
    if (cashBalance < principal) {
      throw new Error(
        `Kas riil tidak mencukupi. Saldo kas: Rp ${cashBalance.toLocaleString('id-ID')}, Diperlukan: Rp ${principal.toLocaleString('id-ID')}.`
      );
    }

    // 3. Insert transaction with immutable policy snapshot
    const trxResult = activeDb.prepare(`
      INSERT INTO transactions (
        trx_number, trx_type, customer_id, collateral_id,
        principal_amount, interest_mode, interest_period, interest_rate_percent,
        interest_fixed_amount, interest_type, tenor_days, admin_fee,
        start_date, due_date, original_due_date, interest_amount_total,
        penalty_amount, penalty_type, penalty_rate_percent, grace_period_days,
        status, config_version, policy_snapshot, version, notes, created_by
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?, 1, ?, ?)
    `).run(
      trxNumber, trx_type, customer.id, collateral_id || null,
      principal, contractSnapshot.interest_mode, contractSnapshot.interest_period,
      contractSnapshot.interest_rate_percent, contractSnapshot.interest_fixed_amount,
      contractSnapshot.interest_period, tenorDaysNum, adminFeeNum,
      startDateStr, dueDateStr, dueDateStr, interestCalc.totalInterest,
      contractSnapshot.penalty_amount, contractSnapshot.penalty_type,
      contractSnapshot.penalty_rate_percent, contractSnapshot.grace_period_days,
      activeCfg.version, JSON.stringify(contractSnapshot), notes || '', user.id
    );
    const trxId = Number(trxResult.lastInsertRowid);

    // 4. Ledger entries
    activeDb.prepare(`
      INSERT INTO financial_ledger (
        entry_number, category, amount, direction, is_revenue, is_expense,
        description, reference_id, created_by
      ) VALUES (?, 'LOAN_DISBURSEMENT', ?, 'OUT', 0, 0, ?, ?, ?)
    `).run(
      generateEntryNumber('CAIR'), principal,
      `Pencairan pinjaman pokok No: ${trxNumber} kepada nasabah ${customer.full_name}`,
      String(trxId), user.id
    );

    if (adminFeeNum > 0) {
      activeDb.prepare(`
        INSERT INTO financial_ledger (
          entry_number, category, amount, direction, is_revenue, is_expense,
          description, reference_id, created_by
        ) VALUES (?, 'ADMIN_FEE_INCOME', ?, 'IN', 1, 0, ?, ?, ?)
      `).run(
        generateEntryNumber('ADM'), adminFeeNum,
        `Pendapatan biaya admin pencairan pinjaman No: ${trxNumber}`,
        String(trxId), user.id
      );
    }

    // 5. Audit log
    logAudit({
      userId: user.id,
      userName: user.full_name || user.username,
      userRole: user.role,
      action: 'CREATE',
      entityType: 'TRANSACTION',
      entityId: String(trxId),
      description: `Pencairan ${trx_type} ${trxNumber} senilai Rp ${principal.toLocaleString('id-ID')} kepada ${customer.full_name} (Aturan v${activeCfg.version})`,
      newValues: { trxNumber, principal, totalInterest: interestCalc.totalInterest, dueDateStr, policySnapshot: contractSnapshot },
      targetDb: activeDb
    });

    return {
      trxId,
      trxNumber,
      principal,
      startDateStr,
      dueDateStr,
      totalInterest: interestCalc.totalInterest,
      policySnapshot: contractSnapshot
    };
  }, activeDb);
}

/**
 * Processes a payment atomically with idempotency, accrual sync, configurable allocation priority,
 * early settlement / partial payment rules, and optimistic locking.
 */
export function processPayment({
  transactionId,
  paymentAmount = null,
  manualSplit = null,
  paymentType = 'CICILAN_POKOK',
  paymentMethod = 'CASH',
  proofImagePath = null,
  notes = '',
  idempotencyKey = null,
  isEarlySettlement = false,
  asOfDate = null,
  user,
  targetDb = db
}) {
  const activeDb = targetDb || db;
  const evalDateStr = normalizeDateStr(asOfDate || todayJakarta());

  return withTransaction(() => {
    // 1. Idempotency check BEFORE any balance mutation
    if (idempotencyKey) {
      const existing = activeDb.prepare(`
        SELECT p.*, t.trx_number, t.principal_amount, t.principal_paid,
               c.full_name as customer_name, c.phone as customer_phone
        FROM payments p
        JOIN transactions t ON t.id = p.transaction_id
        JOIN customers c ON c.id = t.customer_id
        WHERE p.idempotency_key = ?
      `).get(idempotencyKey);

      if (existing) {
        return {
          duplicate: true,
          payment_id: existing.id,
          receipt_number: existing.receipt_number,
          is_fully_paid: Math.max(0, existing.principal_amount - existing.principal_paid) === 0,
          remaining_principal: Math.max(0, existing.principal_amount - existing.principal_paid),
          customer_name: existing.customer_name,
          customer_phone: existing.customer_phone,
          trx_number: existing.trx_number,
          allocatedPrincipal: existing.amount_principal,
          allocatedInterest: existing.amount_interest,
          allocatedPenalty: existing.amount_penalty,
          totalPaid: existing.total_paid
        };
      }
    }

    // 2. Fetch transaction & validate status
    const rawTrx = activeDb.prepare(`
      SELECT t.*, c.full_name as customer_name, c.phone as customer_phone
      FROM transactions t
      JOIN customers c ON c.id = t.customer_id
      WHERE t.id = ?
    `).get(transactionId);

    if (!rawTrx) throw new Error('Transaksi tidak ditemukan.');
    if (['PAID', 'CANCELLED', 'AUCTIONED', 'ARCHIVED'].includes(rawTrx.status)) {
      throw new Error(`Transaksi berstatus ${rawTrx.status}, tidak dapat menerima pembayaran.`);
    }

    // 3. Sync overdue accruals up to payment evaluation date
    syncSingleTransactionAccruals(rawTrx, evalDateStr, activeDb);

    // Re-read updated transaction (and lock version)
    const trx = activeDb.prepare(`
      SELECT t.*, c.full_name as customer_name, c.phone as customer_phone
      FROM transactions t
      JOIN customers c ON c.id = t.customer_id
      WHERE t.id = ?
    `).get(transactionId);

    const earlyFlag = Boolean(isEarlySettlement || paymentType === 'PELUNASAN_DIPERCEPAT');
    const balances = evaluateTransactionBalances(trx, evalDateStr, { isEarlySettlement: earlyFlag }, activeDb);

    // 4. Allocate payment according to configured priority or manual split
    const alloc = allocatePaymentWithPolicy({
      paymentAmount,
      remainingPrincipal: balances.remainingPrincipal,
      remainingInterest: balances.remainingInterest,
      remainingPenalty: balances.remainingPenalty,
      policy: balances.policy,
      manualSplit
    });

    if (alloc.overpayment > 0) {
      throw new Error(
        `Nominal pembayaran (Rp ${toIntegerRupiah(paymentAmount).toLocaleString('id-ID')}) melebihi total kewajiban (Rp ${balances.totalOutstanding.toLocaleString('id-ID')}). Kelebihan: Rp ${alloc.overpayment.toLocaleString('id-ID')}.`
      );
    }

    const totalPaid = alloc.allocatedPrincipal + alloc.allocatedInterest + alloc.allocatedPenalty;
    const receiptNumber = generateReceiptNumber();

    // 5. Insert payment record
    const payResult = activeDb.prepare(`
      INSERT INTO payments (
        receipt_number, transaction_id, payment_date, payment_type,
        amount_principal, amount_interest, amount_penalty,
        total_paid, payment_method, cashier_id, proof_image_path, notes,
        verified, idempotency_key
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
    `).run(
      receiptNumber, transactionId, `${evalDateStr} 12:00:00`, paymentType,
      alloc.allocatedPrincipal, alloc.allocatedInterest, alloc.allocatedPenalty,
      totalPaid, paymentMethod || 'CASH', user.id,
      proofImagePath, notes || '', idempotencyKey || null
    );
    const paymentId = Number(payResult.lastInsertRowid);

    // 6. Financial ledger entries
    if (alloc.allocatedPrincipal > 0) {
      activeDb.prepare(`
        INSERT INTO financial_ledger (
          entry_number, category, amount, direction, is_revenue, is_expense,
          description, reference_id, created_by
        ) VALUES (?, 'PRINCIPAL_REPAID', ?, 'IN', 0, 0, ?, ?, ?)
      `).run(
        generateEntryNumber('POKOK'), alloc.allocatedPrincipal,
        `Penerimaan pokok pinjaman No: ${trx.trx_number} (${receiptNumber})`,
        String(paymentId), user.id
      );
    }

    if (alloc.allocatedInterest > 0) {
      activeDb.prepare(`
        INSERT INTO financial_ledger (
          entry_number, category, amount, direction, is_revenue, is_expense,
          description, reference_id, created_by
        ) VALUES (?, 'INTEREST_INCOME', ?, 'IN', 1, 0, ?, ?, ?)
      `).run(
        generateEntryNumber('BUNGA'), alloc.allocatedInterest,
        `Pendapatan bunga transaksi No: ${trx.trx_number} (${receiptNumber})`,
        String(paymentId), user.id
      );
    }

    if (alloc.allocatedPenalty > 0) {
      activeDb.prepare(`
        INSERT INTO financial_ledger (
          entry_number, category, amount, direction, is_revenue, is_expense,
          description, reference_id, created_by
        ) VALUES (?, 'PENALTY_INCOME', ?, 'IN', 1, 0, ?, ?, ?)
      `).run(
        generateEntryNumber('DENDA'), alloc.allocatedPenalty,
        `Pendapatan denda keterlambatan transaksi No: ${trx.trx_number} (${receiptNumber})`,
        String(paymentId), user.id
      );
    }

    // 7. Update transaction cumulatives with optimistic version lock
    const newPrincipalPaid = toIntegerRupiah(trx.principal_paid) + alloc.allocatedPrincipal;
    const newInterestPaid = toIntegerRupiah(trx.interest_paid) + alloc.allocatedInterest;
    const newPenaltyPaid = toIntegerRupiah(trx.penalty_paid) + alloc.allocatedPenalty;
    const newEffectiveTotalInterest = earlyFlag && balances.earlySettlementDiscount > 0
      ? balances.effectiveTotalInterest
      : trx.interest_amount_total;

    const newStatus = alloc.isFullSettlement ? 'PAID' : trx.status;

    const updateInfo = activeDb.prepare(`
      UPDATE transactions SET
        principal_paid = ?,
        interest_paid = ?,
        penalty_paid = ?,
        interest_amount_total = ?,
        status = ?,
        version = version + 1,
        updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND version = ?
    `).run(
      newPrincipalPaid,
      newInterestPaid,
      newPenaltyPaid,
      newEffectiveTotalInterest,
      newStatus,
      transactionId,
      trx.version
    );

    if (updateInfo.changes === 0) {
      throw new Error('Konflik transaksi bersamaan terdeteksi. Silakan ulangi pencatatan pembayaran.');
    }

    // Release collateral ONLY when full settlement (principal + interest + penalty = 0)
    if (alloc.isFullSettlement && trx.collateral_id) {
      activeDb.prepare(
        "UPDATE collaterals SET status = 'RELEASED', updated_at = CURRENT_TIMESTAMP WHERE id = ?"
      ).run(trx.collateral_id);
    }

    // 8. Audit log
    logAudit({
      userId: user.id,
      userName: user.full_name || user.username,
      userRole: user.role,
      action: 'PAYMENT',
      entityType: 'PAYMENT',
      entityId: String(paymentId),
      description: `Pembayaran ${receiptNumber} (${paymentType}) untuk ${trx.trx_number}: Rp ${totalPaid.toLocaleString('id-ID')} (Pokok: ${alloc.allocatedPrincipal}, Bunga: ${alloc.allocatedInterest}, Denda: ${alloc.allocatedPenalty})`,
      newValues: {
        receiptNumber,
        allocatedPrincipal: alloc.allocatedPrincipal,
        allocatedInterest: alloc.allocatedInterest,
        allocatedPenalty: alloc.allocatedPenalty,
        isFullSettlement: alloc.isFullSettlement,
        allocationPriorityUsed: alloc.allocationPriorityUsed
      },
      targetDb: activeDb
    });

    return {
      duplicate: false,
      payment_id: paymentId,
      receipt_number: receiptNumber,
      is_fully_paid: alloc.isFullSettlement,
      remaining_principal: alloc.postRemainingPrincipal,
      remaining_interest: alloc.postRemainingInterest,
      remaining_penalty: alloc.postRemainingPenalty,
      new_status: newStatus,
      customer_name: trx.customer_name,
      customer_phone: trx.customer_phone,
      trx_number: trx.trx_number,
      allocatedPrincipal: alloc.allocatedPrincipal,
      allocatedInterest: alloc.allocatedInterest,
      allocatedPenalty: alloc.allocatedPenalty,
      totalPaid
    };
  }, activeDb);
}

/**
 * Extends a contract tenor atomically using its locked policy snapshot.
 * Freezes prior overdue charges before updating `due_date`.
 */
export function extendTransaction({ transactionId, extendDays, notes = '', asOfDate = null, user, targetDb = db }) {
  const activeDb = targetDb || db;
  const days = toIntegerRupiah(extendDays);
  if (days <= 0 || days > 365) {
    throw new Error('Perpanjangan tenor harus antara 1 hingga 365 hari.');
  }

  const evalDateStr = normalizeDateStr(asOfDate || todayJakarta());

  return withTransaction(() => {
    const trx = activeDb.prepare('SELECT * FROM transactions WHERE id = ?').get(transactionId);
    if (!trx) throw new Error('Transaksi tidak ditemukan.');
    if (['PAID', 'CANCELLED', 'AUCTIONED', 'ARCHIVED'].includes(trx.status)) {
      throw new Error(`Transaksi berstatus ${trx.status} tidak dapat diperpanjang.`);
    }

    // Freeze any overdue penalty/interest accrued in the ending cycle
    syncSingleTransactionAccruals(trx, evalDateStr, activeDb);

    const activeCfg = getActiveFinancialConfig(activeDb);
    const policy = resolveTransactionPolicy(trx, activeCfg.config);
    const remainingPrincipal = Math.max(
      0,
      toIntegerRupiah(trx.principal_amount) - toIntegerRupiah(trx.principal_paid)
    );

    const extInterestCalc = calculateContractInterest({
      principalAmount: trx.principal_amount,
      remainingPrincipal,
      tenorDays: days,
      policy
    });

    const newDueDateStr = addCalendarDays(trx.due_date, days);
    const newTotalInterest = toIntegerRupiah(trx.interest_amount_total) + extInterestCalc.totalInterest;
    const newTenor = toIntegerRupiah(trx.tenor_days) + days;
    const newStatus = newDueDateStr >= evalDateStr ? 'ACTIVE' : 'OVERDUE';

    // Record extension interest accrual deterministically
    activeDb.prepare(`
      INSERT OR IGNORE INTO transaction_accruals (
        transaction_id, accrual_key, accrual_type, cycle_due_date,
        accrual_date, amount, policy_version, notes
      ) VALUES (?, ?, 'EXTENSION_INTEREST', ?, ?, ?, ?, ?)
    `).run(
      trx.id,
      `EXT:${trx.due_date}->${newDueDateStr}`,
      newDueDateStr,
      evalDateStr,
      extInterestCalc.totalInterest,
      policy.config_version ?? null,
      `Tambahan bunga perpanjangan ${days} hari s/d ${newDueDateStr}`
    );

    const updated = activeDb.prepare(`
      UPDATE transactions SET
        due_date = ?,
        tenor_days = ?,
        interest_amount_total = ?,
        status = ?,
        version = version + 1,
        notes = COALESCE(NULLIF(notes, '') || ' | ', '') || ?,
        updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND version = ?
    `).run(
      newDueDateStr,
      newTenor,
      newTotalInterest,
      newStatus,
      `Perpanjangan ${days} hari s/d ${newDueDateStr}${notes ? ': ' + notes : ''}`,
      transactionId,
      trx.version
    );

    if (updated.changes === 0) {
      throw new Error('Konflik data transaksi saat perpanjangan. Silakan coba lagi.');
    }

    logAudit({
      userId: user.id,
      userName: user.full_name || user.username,
      userRole: user.role,
      action: 'EXTEND',
      entityType: 'TRANSACTION',
      entityId: String(trx.id),
      description: `Perpanjangan tenor ${trx.trx_number} +${days} hari hingga ${newDueDateStr} (tambahan bunga Rp ${extInterestCalc.totalInterest.toLocaleString('id-ID')})`,
      oldValues: { due_date: trx.due_date, interest_amount_total: trx.interest_amount_total },
      newValues: { due_date: newDueDateStr, additionalInterest: extInterestCalc.totalInterest, interest_amount_total: newTotalInterest },
      targetDb: activeDb
    });

    return {
      trxNumber: trx.trx_number,
      previousDueDate: trx.due_date,
      newDueDate: newDueDateStr,
      additionalInterest: extInterestCalc.totalInterest,
      newTotalInterest
    };
  }, activeDb);
}

/**
 * Cancels a loan transaction atomically (ADMIN-only).
 * Inserts compensating reversal ledger entries instead of mutating ledger history.
 */
export function cancelTransaction({ transactionId, reason, user, targetDb = db }) {
  const activeDb = targetDb || db;
  if (!reason || !String(reason).trim()) {
    throw new Error('Alasan pembatalan transaksi wajib diisi oleh Admin.');
  }

  return withTransaction(() => {
    const trx = activeDb.prepare('SELECT * FROM transactions WHERE id = ?').get(transactionId);
    if (!trx) throw new Error('Transaksi tidak ditemukan.');
    if (trx.status === 'CANCELLED') throw new Error('Transaksi sudah dibatalkan sebelumnya.');

    const netPayments = activeDb.prepare(`
      SELECT COALESCE(SUM(CASE WHEN is_reversal = 1 THEN -total_paid ELSE total_paid END), 0) as net_paid
      FROM payments WHERE transaction_id = ?
    `).get(transactionId).net_paid;

    if (toIntegerRupiah(netPayments) > 0) {
      throw new Error('Transaksi tidak dapat dibatalkan karena masih memiliki pembayaran aktif. Lakukan pembalikan pembayaran terlebih dahulu.');
    }

    // Return principal cash IN to ledger cleanly
    activeDb.prepare(`
      INSERT INTO financial_ledger (
        entry_number, category, amount, direction, is_revenue, is_expense,
        description, reference_id, created_by
      ) VALUES (?, 'PRINCIPAL_REPAID', ?, 'IN', 0, 0, ?, ?, ?)
    `).run(
      generateEntryNumber('BATAL'),
      toIntegerRupiah(trx.principal_amount),
      `Pembatalan transaksi ${trx.trx_number} oleh Admin: ${reason}`,
      String(transactionId),
      user.id
    );

    if (toIntegerRupiah(trx.admin_fee) > 0) {
      activeDb.prepare(`
        INSERT INTO financial_ledger (
          entry_number, category, amount, direction, is_revenue, is_expense,
          description, reference_id, created_by
        ) VALUES (?, 'REVERSAL', ?, 'OUT', 1, 0, ?, ?, ?)
      `).run(
        generateEntryNumber('REVADM'),
        toIntegerRupiah(trx.admin_fee),
        `Pembalikan biaya admin karena pembatalan ${trx.trx_number}: ${reason}`,
        String(transactionId),
        user.id
      );
    }

    if (trx.collateral_id) {
      activeDb.prepare(
        "UPDATE collaterals SET status = 'RELEASED', updated_at = CURRENT_TIMESTAMP WHERE id = ?"
      ).run(trx.collateral_id);
    }

    activeDb.prepare(`
      UPDATE transactions SET
        status = 'CANCELLED',
        cancelled_by = ?,
        cancellation_reason = ?,
        version = version + 1,
        updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(user.id, reason.trim(), transactionId);

    logAudit({
      userId: user.id,
      userName: user.full_name || user.username,
      userRole: user.role,
      action: 'CANCEL',
      entityType: 'TRANSACTION',
      entityId: String(transactionId),
      description: `Admin membatalkan transaksi ${trx.trx_number}. Alasan: ${reason}`,
      oldValues: { status: trx.status },
      newValues: { status: 'CANCELLED', reason },
      targetDb: activeDb
    });

    return { trxNumber: trx.trx_number, status: 'CANCELLED' };
  }, activeDb);
}

/**
 * Reverses an erroneous payment non-destructively (ADMIN-only).
 * Appends a REVERSAL payment + compensating OUT ledger entries and restores balances.
 */
export function reversePayment({ paymentId, reason, user, targetDb = db }) {
  const activeDb = targetDb || db;
  if (!reason || !String(reason).trim()) {
    throw new Error('Alasan pembalikan pembayaran wajib diisi.');
  }

  return withTransaction(() => {
    const orig = activeDb.prepare('SELECT * FROM payments WHERE id = ?').get(paymentId);
    if (!orig) throw new Error('Data pembayaran tidak ditemukan.');
    if (orig.is_reversal === 1 || orig.payment_type === 'REVERSAL') {
      throw new Error('Entri pembalikan tidak dapat dibalik ulang.');
    }

    const alreadyReversed = activeDb.prepare(
      'SELECT id FROM payments WHERE reversed_payment_id = ?'
    ).get(paymentId);
    if (alreadyReversed) {
      throw new Error('Pembayaran ini sudah pernah dibalik sebelumnya.');
    }

    const trx = activeDb.prepare('SELECT * FROM transactions WHERE id = ?').get(orig.transaction_id);
    if (!trx) throw new Error('Transaksi terkait tidak ditemukan.');

    const revReceipt = `REV-${orig.receipt_number}`;
    const revRes = activeDb.prepare(`
      INSERT INTO payments (
        receipt_number, transaction_id, payment_type,
        amount_principal, amount_interest, amount_penalty, total_paid,
        payment_method, cashier_id, notes, verified, is_reversal, reversed_payment_id
      ) VALUES (?, ?, 'REVERSAL', ?, ?, ?, ?, ?, ?, ?, 1, 1, ?)
    `).run(
      revReceipt,
      orig.transaction_id,
      orig.amount_principal,
      orig.amount_interest,
      orig.amount_penalty,
      orig.total_paid,
      orig.payment_method,
      user.id,
      `Pembalikan ${orig.receipt_number}: ${reason}`,
      orig.id
    );
    const revId = Number(revRes.lastInsertRowid);

    // Insert compensating OUT entries into immutable ledger
    if (orig.amount_principal > 0) {
      activeDb.prepare(`
        INSERT INTO financial_ledger (
          entry_number, category, amount, direction, is_revenue, is_expense,
          description, reference_id, created_by
        ) VALUES (?, 'REVERSAL', ?, 'OUT', 0, 0, ?, ?, ?)
      `).run(
        generateEntryNumber('REVPK'),
        orig.amount_principal,
        `Pembalikan pokok ${orig.receipt_number} (${trx.trx_number}): ${reason}`,
        String(revId),
        user.id
      );
    }

    if (orig.amount_interest > 0) {
      activeDb.prepare(`
        INSERT INTO financial_ledger (
          entry_number, category, amount, direction, is_revenue, is_expense,
          description, reference_id, created_by
        ) VALUES (?, 'REVERSAL', ?, 'OUT', 1, 0, ?, ?, ?)
      `).run(
        generateEntryNumber('REVBG'),
        orig.amount_interest,
        `Pembalikan pendapatan bunga ${orig.receipt_number} (${trx.trx_number}): ${reason}`,
        String(revId),
        user.id
      );
    }

    if (orig.amount_penalty > 0) {
      activeDb.prepare(`
        INSERT INTO financial_ledger (
          entry_number, category, amount, direction, is_revenue, is_expense,
          description, reference_id, created_by
        ) VALUES (?, 'REVERSAL', ?, 'OUT', 1, 0, ?, ?, ?)
      `).run(
        generateEntryNumber('REVDN'),
        orig.amount_penalty,
        `Pembalikan pendapatan denda ${orig.receipt_number} (${trx.trx_number}): ${reason}`,
        String(revId),
        user.id
      );
    }

    // Restore transaction paid amounts
    const restoredPrincipalPaid = Math.max(0, toIntegerRupiah(trx.principal_paid) - toIntegerRupiah(orig.amount_principal));
    const restoredInterestPaid = Math.max(0, toIntegerRupiah(trx.interest_paid) - toIntegerRupiah(orig.amount_interest));
    const restoredPenaltyPaid = Math.max(0, toIntegerRupiah(trx.penalty_paid) - toIntegerRupiah(orig.amount_penalty));

    const isStillPaidOff = restoredPrincipalPaid >= toIntegerRupiah(trx.principal_amount);
    const nextStatus = isStillPaidOff ? 'PAID' : (todayJakarta() > trx.due_date ? 'OVERDUE' : 'ACTIVE');

    activeDb.prepare(`
      UPDATE transactions SET
        principal_paid = ?,
        interest_paid = ?,
        penalty_paid = ?,
        status = ?,
        version = version + 1,
        updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(restoredPrincipalPaid, restoredInterestPaid, restoredPenaltyPaid, nextStatus, trx.id);

    if (!isStillPaidOff && trx.collateral_id) {
      activeDb.prepare(
        "UPDATE collaterals SET status = 'STORED', updated_at = CURRENT_TIMESTAMP WHERE id = ?"
      ).run(trx.collateral_id);
    }

    logAudit({
      userId: user.id,
      userName: user.full_name || user.username,
      userRole: user.role,
      action: 'REVERSAL',
      entityType: 'PAYMENT',
      entityId: String(orig.id),
      description: `Admin membalik pembayaran ${orig.receipt_number} sebesar Rp ${toIntegerRupiah(orig.total_paid).toLocaleString('id-ID')}. Alasan: ${reason}`,
      targetDb: activeDb
    });

    return {
      reversal_id: revId,
      reversal_receipt: revReceipt,
      restored_status: nextStatus
    };
  }, activeDb);
}
