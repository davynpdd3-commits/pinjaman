/**
 * FINANCIAL DOMAIN FACADE
 * =======================
 * Bridges legacy route helpers (`calculateInterestAndPenalty`, `updateOverdueTransactions`,
 * `getFinancialSummary`) directly to the centralized integer Rupiah Financial Engine,
 * Config Service, and Transaction Manager.
 */

import { db } from './db.js';
import { toIntegerRupiah } from './engine/financial-engine.js';
import {
  evaluateTransactionBalances,
  updateOverdueStatuses
} from './engine/transaction-manager.js';

/**
 * Calculates current interest, overdue days, and penalty for a transaction
 * strictly using its contract snapshot (or active validated config).
 */
export function calculateInterestAndPenalty(trx, asOfDate = new Date(), targetDb = db) {
  const bal = evaluateTransactionBalances(trx, asOfDate, {}, targetDb);

  return {
    calculatedInterest: bal.contractedInterest,
    daysOverdue: bal.daysOverdue,
    billableOverdueDays: bal.billableOverdueDays,
    basePenaltyAmount: bal.basePenaltyAmount,
    overdueInterestAmount: bal.overdueInterestAmount,
    accruedPenalty: bal.totalPenaltyCharges,
    remainingPrincipal: bal.remainingPrincipal,
    remainingInterest: bal.remainingInterest,
    remainingPenalty: bal.remainingPenalty,
    totalOutstanding: bal.totalOutstanding,
    policyVersion: bal.policy?.config_version ?? null,
    interestMode: bal.policy?.interest_mode,
    interestPeriod: bal.policy?.interest_period,
    penaltyType: bal.policy?.penalty_type,
    allocationPriority: bal.policy?.payment_allocation_priority,
    isEarlySettlementEligible: bal.isEarlySettlementEligible,
    isPartialPaymentAllowed: bal.isPartialPaymentAllowed
  };
}

/**
 * Periodically or on-demand updates overdue status & accruals across all active contracts.
 */
export function updateOverdueTransactions(asOfDate = null, targetDb = db) {
  return updateOverdueStatuses(asOfDate, targetDb);
}

/**
 * Calculates complete business financial balance sheet & KPI summary in integer Rupiah.
 * Properly handles optional `startDate` and `endDate` filters for flow metrics (period P&L),
 * while computing accurate point-in-time cash/receivable balances.
 * Accounts for REVERSAL ledger entries accurately (netting reversed income/outflows).
 */
export function getFinancialSummary(startDate = null, endDate = null, targetDb = db) {
  const activeDb = targetDb || db;

  let periodFilter = '';
  const periodParams = [];
  if (startDate) {
    periodFilter += ' AND DATE(entry_date) >= DATE(?)';
    periodParams.push(startDate);
  }
  if (endDate) {
    periodFilter += ' AND DATE(entry_date) <= DATE(?)';
    periodParams.push(endDate);
  }

  // Point-in-time balance sheet filter (up to endDate if given)
  let asOfFilter = '';
  const asOfParams = [];
  if (endDate) {
    asOfFilter = ' AND DATE(entry_date) <= DATE(?)';
    asOfParams.push(endDate);
  }

  const sumQuery = (sql, params = []) => {
    const val = activeDb.prepare(sql).get(...params)?.total || 0;
    return toIntegerRupiah(val);
  };

  // 1. Capital
  const capitalIn = sumQuery(
    `SELECT COALESCE(SUM(amount), 0) as total FROM financial_ledger WHERE category = 'CAPITAL_IN'${asOfFilter}`,
    asOfParams
  );
  const capitalOut = sumQuery(
    `SELECT COALESCE(SUM(amount), 0) as total FROM financial_ledger WHERE category = 'CAPITAL_OUT'${asOfFilter}`,
    asOfParams
  );
  const netCapital = capitalIn - capitalOut;

  // 2. Principal portfolio (Asset / Receivable)
  const principalDisbursedTotal = sumQuery(
    `SELECT COALESCE(SUM(amount), 0) as total FROM financial_ledger WHERE category = 'LOAN_DISBURSEMENT'${periodFilter}`,
    periodParams
  );
  const principalRepaidTotal = sumQuery(
    `SELECT COALESCE(SUM(amount), 0) as total FROM financial_ledger WHERE category = 'PRINCIPAL_REPAID'${periodFilter}`,
    periodParams
  );
  const principalReversalTotal = sumQuery(
    `SELECT COALESCE(SUM(amount), 0) as total FROM financial_ledger WHERE category = 'REVERSAL' AND is_revenue = 0 AND is_expense = 0${periodFilter}`,
    periodParams
  );

  // Outstanding principal asset as of endDate (all-time balance up to endDate)
  const allTimeDisbursed = sumQuery(
    `SELECT COALESCE(SUM(amount), 0) as total FROM financial_ledger WHERE category = 'LOAN_DISBURSEMENT'${asOfFilter}`,
    asOfParams
  );
  const allTimeRepaid = sumQuery(
    `SELECT COALESCE(SUM(amount), 0) as total FROM financial_ledger WHERE category = 'PRINCIPAL_REPAID'${asOfFilter}`,
    asOfParams
  );
  const allTimeRevPrincipal = sumQuery(
    `SELECT COALESCE(SUM(amount), 0) as total FROM financial_ledger WHERE category = 'REVERSAL' AND is_revenue = 0 AND is_expense = 0${asOfFilter}`,
    asOfParams
  );
  const outstandingPrincipal = Math.max(0, allTimeDisbursed - Math.max(0, allTimeRepaid - allTimeRevPrincipal));

  // 3. Revenue items (net of revenue reversals!)
  const interestIncomeTotal = sumQuery(
    `SELECT COALESCE(SUM(amount), 0) as total FROM financial_ledger WHERE category = 'INTEREST_INCOME'${periodFilter}`,
    periodParams
  );
  const penaltyIncomeTotal = sumQuery(
    `SELECT COALESCE(SUM(amount), 0) as total FROM financial_ledger WHERE category = 'PENALTY_INCOME'${periodFilter}`,
    periodParams
  );
  const adminFeeIncomeTotal = sumQuery(
    `SELECT COALESCE(SUM(amount), 0) as total FROM financial_ledger WHERE category = 'ADMIN_FEE_INCOME'${periodFilter}`,
    periodParams
  );
  const auctionProceedsTotal = sumQuery(
    `SELECT COALESCE(SUM(amount), 0) as total FROM financial_ledger WHERE category = 'AUCTION_PROCEEDS'${periodFilter}`,
    periodParams
  );
  const revenueReversalsTotal = sumQuery(
    `SELECT COALESCE(SUM(amount), 0) as total FROM financial_ledger WHERE category = 'REVERSAL' AND is_revenue = 1${periodFilter}`,
    periodParams
  );

  // 4. Operational expenses
  const operationalExpensesTotal = sumQuery(
    `SELECT COALESCE(SUM(amount), 0) as total FROM financial_ledger WHERE category = 'OPERATIONAL_EXPENSE'${periodFilter}`,
    periodParams
  );

  // 5. Real Cash Balance (IN minus OUT up to endDate)
  const totalCashIn = sumQuery(
    `SELECT COALESCE(SUM(amount), 0) as total FROM financial_ledger WHERE direction = 'IN'${asOfFilter}`,
    asOfParams
  );
  const totalCashOut = sumQuery(
    `SELECT COALESCE(SUM(amount), 0) as total FROM financial_ledger WHERE direction = 'OUT'${asOfFilter}`,
    asOfParams
  );
  const realCashBalance = totalCashIn - totalCashOut;

  // 6. Revenue & Net Profit (NEVER counts loan principal as revenue!)
  const totalGrossRevenue = Math.max(
    0,
    interestIncomeTotal + penaltyIncomeTotal + adminFeeIncomeTotal + auctionProceedsTotal - revenueReversalsTotal
  );
  const netProfit = totalGrossRevenue - operationalExpensesTotal;

  // 7. Collateral appraised value under active/overdue loans
  const totalCollateralValue = sumQuery(`
    SELECT COALESCE(SUM(c.appraised_value), 0) as total
    FROM collaterals c
    JOIN transactions t ON t.collateral_id = c.id
    WHERE t.status IN ('ACTIVE', 'OVERDUE')
  `);

  const counts = activeDb.prepare(`
    SELECT
      COUNT(CASE WHEN status = 'ACTIVE' THEN 1 END) as active_loans,
      COUNT(CASE WHEN status = 'OVERDUE' THEN 1 END) as overdue_loans,
      COUNT(CASE WHEN status = 'PAID' THEN 1 END) as paid_loans,
      COUNT(*) as total_loans
    FROM transactions
  `).get();

  return {
    filter: { startDate, endDate },
    netCapital,
    capitalIn,
    capitalOut,
    principalDisbursedTotal,
    principalRepaidTotal: Math.max(0, principalRepaidTotal - principalReversalTotal),
    outstandingPrincipal,
    interestIncomeTotal,
    penaltyIncomeTotal,
    adminFeeIncomeTotal,
    auctionProceedsTotal,
    revenueReversalsTotal,
    totalGrossRevenue,
    operationalExpensesTotal,
    realCashBalance,
    netProfit,
    totalCollateralValue,
    counts
  };
}
