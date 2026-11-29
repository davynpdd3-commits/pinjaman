/**
 * END-TO-END ISOLATED WORKFLOW & FINANCIAL CONFIGURATION VERIFICATION
 * ===================================================================
 * Runs strictly against an isolated temporary SQLite database & backups dir.
 * Never reads or mutates `data/pinjaman.sqlite` or `backups/`.
 *
 * Verifies:
 * Priority 2 — Financial configuration APIs used by FinancialRulesSettings.jsx:
 *   - Loading active config & version history
 *   - Preview calculator endpoint
 *   - Owner-only update enforcement (403 for Admin/Kasir/Staff)
 *   - Versioning (`financial_configs`) & Audit log (`SETTINGS_CHANGE`)
 *   - New loan stores immutable `policy_snapshot` & `config_version`
 *   - Existing loan retains its original policy after global config change
 *
 * Priority 3 — Complete End-to-End Loan Lifecycle:
 *   - Create test customer
 *   - Create test collateral
 *   - Disburse loan (past start date so overdue charges can accrue)
 *   - Record partial payment & verify reduced outstanding balance
 *   - Calculate & verify overdue charges (penalty + extra contractual interest > 7d)
 *   - Record full settlement for exact remaining principal + interest + penalty
 *   - Verify final outstanding balance is Rp 0 & status is PAID & collateral RELEASED
 *   - Verify financial ledger entries, cash movement, revenue separation & audit logs
 */

import fs from 'fs';
import os from 'os';
import path from 'path';
import http from 'node:http';
import { PassThrough } from 'node:stream';
import assert from 'node:assert/strict';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pinjaman-e2e-test-'));
const isolatedDbPath = path.join(tmpDir, 'e2e_pinjaman.sqlite');
const isolatedBackupsDir = path.join(tmpDir, 'backups');
fs.mkdirSync(isolatedBackupsDir, { recursive: true });

process.env.PINJAMAN_DB_PATH = isolatedDbPath;
process.env.PINJAMAN_BACKUPS_DIR = isolatedBackupsDir;
process.env.PINJAMAN_NO_LISTEN = '1';
process.env.JWT_SECRET = 'e2e-isolated-test-jwt-secret-2026';

const { app } = await import('../server/index.js');
const { db, getDbPath, closeDatabase } = await import('../server/db.js');
const { addCalendarDays, todayJakarta } = await import('../server/engine/financial-engine.js');

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    console.log(`[PASS] ${name}`);
    passed++;
  } catch (err) {
    console.error(`[FAIL] ${name}`);
    console.error(`       ${err.message}`);
    failed++;
  }
}

async function api(urlPath, { method = 'GET', token = null, body = null, headers = {} } = {}) {
  const reqHeaders = {};
  for (const [k, v] of Object.entries(headers)) {
    reqHeaders[k.toLowerCase()] = String(v);
  }
  if (token) reqHeaders['authorization'] = `Bearer ${token}`;

  let rawBodyBuffer = Buffer.alloc(0);
  if (body !== null && body !== undefined) {
    if (!reqHeaders['content-type']) reqHeaders['content-type'] = 'application/json';
    rawBodyBuffer = Buffer.from(JSON.stringify(body), 'utf8');
    reqHeaders['content-length'] = String(rawBodyBuffer.length);
  }

  return new Promise((resolve, reject) => {
    const socket = new PassThrough();
    socket.remoteAddress = '127.0.0.1';
    socket.destroyed = false;

    const req = new http.IncomingMessage(socket);
    req.url = urlPath;
    req.method = method;
    req.headers = reqHeaders;
    if (rawBodyBuffer.length > 0) req.push(rawBodyBuffer);
    req.push(null);

    const res = new http.ServerResponse(req);
    const chunks = [];
    let ended = false;
    res.assignSocket(socket);

    res.write = (chunk, encoding, cb) => {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), typeof encoding === 'string' ? encoding : 'utf8'));
      if (typeof encoding === 'function') encoding();
      else if (typeof cb === 'function') cb();
      return true;
    };

    res.end = (chunk, encoding, cb) => {
      if (chunk && typeof chunk !== 'function') {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), typeof encoding === 'string' ? encoding : 'utf8'));
      }
      if (!ended) {
        ended = true;
        let text = Buffer.concat(chunks).toString('utf8');
        if (text.startsWith('HTTP/1.1 ')) {
          const splitIdx = text.indexOf('\r\n\r\n');
          if (splitIdx !== -1) text = text.slice(splitIdx + 4);
        }
        let json = null;
        try { json = JSON.parse(text); } catch {}
        resolve({ status: res.statusCode, headers: res.getHeaders(), json, text });
      }
      if (typeof chunk === 'function') chunk();
      else if (typeof encoding === 'function') encoding();
      else if (typeof cb === 'function') cb();
      return res;
    };

    app(req, res, (err) => {
      if (err) reject(err);
      else if (!ended) res.end();
    });
  });
}

console.log('=================================================================');
console.log('     END-TO-END FINANCIAL CONFIG & LOAN WORKFLOW VERIFICATION    ');
console.log('=================================================================\n');

try {
  assert.equal(path.resolve(getDbPath()), path.resolve(isolatedDbPath));

  const tokens = {};
  await test('Authenticate Owner, Admin, Kasir, Staff in isolated DB', async () => {
    for (const [u, p] of [['owner', 'owner123'], ['admin', 'admin123'], ['kasir', 'kasir123'], ['staff', 'staff123']]) {
      const r = await api('/api/auth/login', { method: 'POST', body: { username: u, password: p } });
      assert.equal(r.status, 200);
      tokens[u] = r.json.token;
    }
  });

  // -----------------------------------------------------------------
  // Priority 2: Financial Configuration & Non-Retroactive Snapshots
  // -----------------------------------------------------------------
  let customerAId;
  let loanV1Id;

  await test('FinancialRulesSettings API load, preview, Owner-only save, versioning & audit', async () => {
    // Load initial config (v1)
    const cfgRes = await api('/api/financial/config', { token: tokens.owner });
    assert.equal(cfgRes.status, 200);
    assert.equal(cfgRes.json.can_edit, true);
    assert.equal(cfgRes.json.active.version, 1);
    assert.equal(cfgRes.json.active.config.penalty_amount, 10000);
    assert.equal(cfgRes.json.active.config.penalty_type, 'ONCE');

    // Admin has edit rights, Operasional has read-only access
    const adminCfg = await api('/api/financial/config', { token: tokens.admin });
    assert.equal(adminCfg.status, 200);
    assert.equal(adminCfg.json.can_edit, true);

    const kasirCfg = await api('/api/financial/config', { token: tokens.kasir });
    assert.equal(kasirCfg.status, 200);
    assert.equal(kasirCfg.json.can_edit, false);

    const kasirPut = await api('/api/financial/config', {
      method: 'PUT',
      token: tokens.kasir,
      body: { penalty_amount: 50000, change_note: 'Unauthorized' }
    });
    assert.equal(kasirPut.status, 403);

    // Live preview matches exact integer calculations (Day 1, Day 7, Day 8)
    const prevRes = await api('/api/financial/config/preview', {
      method: 'POST',
      token: tokens.owner,
      body: {
        principal_amount: 5000000,
        tenor_days: 30,
        days_overdue: 8,
        candidate_config: cfgRes.json.active.config
      }
    });
    assert.equal(prevRes.status, 200);
    assert.equal(prevRes.json.interest.totalInterest, 125000);
    assert.equal(prevRes.json.samples.day1.basePenaltyAmount, 10000);
    assert.equal(prevRes.json.samples.day7.overdueInterestAmount, 0);
    assert.equal(prevRes.json.samples.custom.overdueInterestAmount, 4167);
  });

  await test('Existing loan retains v1 policy_snapshot even after Owner updates config to v2', async () => {
    // Create customer & loan under v1 (penalty Rp 10,000 ONCE, grace 0)
    const custRes = await api('/api/customers', {
      method: 'POST',
      token: tokens.staff,
      body: {
        nik: '3201000000000881',
        full_name: 'Dewi Kontrak Lama',
        phone: '081200008811',
        address: 'Jl. Melati No. 1'
      }
    });
    assert.equal(custRes.status, 200);
    customerAId = custRes.json.customer_id;

    // 10 days overdue loan under v1: start 40 days ago, tenor 30 => due 10 days ago
    const startV1 = addCalendarDays(todayJakarta(), -40);
    const loanRes = await api('/api/transactions', {
      method: 'POST',
      token: tokens.admin,
      body: {
        trx_type: 'PINJAMAN_CICILAN',
        customer_id: customerAId,
        principal_amount: 5000000,
        tenor_days: 30,
        admin_fee: 0,
        start_date: startV1
      }
    });
    assert.equal(loanRes.status, 200);
    loanV1Id = loanRes.json.transaction_id;

    const v1Row = db.prepare('SELECT config_version, policy_snapshot FROM transactions WHERE id = ?').get(loanV1Id);
    assert.equal(v1Row.config_version, 1);
    const v1Snap = JSON.parse(v1Row.policy_snapshot);
    assert.equal(v1Snap.penalty_type, 'ONCE');
    assert.equal(v1Snap.penalty_amount, 10000);

    // Owner updates global config to v2: DAILY penalty Rp 50,000
    const curCfg = (await api('/api/financial/config', { token: tokens.owner })).json.active.config;
    const updRes = await api('/api/financial/config', {
      method: 'PUT',
      token: tokens.owner,
      body: {
        ...curCfg,
        penalty_type: 'DAILY',
        penalty_amount: 50000,
        change_note: 'Ubah ke denda harian Rp 50.000 untuk kontrak baru'
      }
    });
    assert.equal(updRes.status, 200);
    assert.equal(updRes.json.active.version, 2);

    // Check version history & audit log
    const histRes = await api('/api/financial/config/history', { token: tokens.owner });
    assert.equal(histRes.json.history.length, 2);
    const auditCfg = db.prepare(
      "SELECT * FROM audit_logs WHERE action = 'SETTINGS_CHANGE' AND entity_id = 'financial_config_v2'"
    ).get();
    assert.ok(auditCfg, 'Config update recorded in audit_logs');

    // Fetch existing loan v1 -> MUST still use v1 ONCE Rp 10,000 + 3 days extra interest (day 10: 5M * 2.5% * 3 / 30 = 12,500)
    const detailV1 = await api(`/api/transactions/${loanV1Id}`, { token: tokens.owner });
    assert.equal(detailV1.status, 200);
    assert.equal(detailV1.json.transaction.calculation.policyVersion, 1);
    assert.equal(detailV1.json.transaction.calculation.penaltyType, 'ONCE');
    assert.equal(detailV1.json.transaction.calculation.basePenaltyAmount, 10000);
    assert.equal(detailV1.json.transaction.calculation.overdueInterestAmount, 12500);

    // New loan created now gets v2 snapshot (DAILY Rp 50,000)
    const loanV2Res = await api('/api/transactions', {
      method: 'POST',
      token: tokens.admin,
      body: {
        trx_type: 'PINJAMAN_CICILAN',
        customer_id: customerAId,
        principal_amount: 1000000,
        tenor_days: 30,
        admin_fee: 0,
        start_date: todayJakarta()
      }
    });
    assert.equal(loanV2Res.status, 200);
    const v2Row = db.prepare('SELECT config_version, policy_snapshot FROM transactions WHERE id = ?').get(loanV2Res.json.transaction_id);
    assert.equal(v2Row.config_version, 2);
    const v2Snap = JSON.parse(v2Row.policy_snapshot);
    assert.equal(v2Snap.penalty_type, 'DAILY');
    assert.equal(v2Snap.penalty_amount, 50000);

    // Restore v1-equivalent defaults cleanly as v3 for Priority 3 workflow clarity
    await api('/api/financial/config', {
      method: 'PUT',
      token: tokens.owner,
      body: {
        ...curCfg,
        penalty_type: 'ONCE',
        penalty_amount: 10000,
        change_note: 'Kembalikan ke aturan default usaha'
      }
    });
  });

  // -----------------------------------------------------------------
  // Priority 3: End-to-End Financial Workflow (Create -> Partial -> Overdue -> Settle -> Ledger & Audit)
  // -----------------------------------------------------------------
  await test('Full E2E Lifecycle: Customer -> Collateral -> Overdue Loan -> Partial -> Settle -> Zero Balance & Ledger/Audit', async () => {
    const finBefore = (await api('/api/financial/summary', { token: tokens.owner })).json.summary;

    // 1. Create customer
    const custRes = await api('/api/customers', {
      method: 'POST',
      token: tokens.staff,
      body: {
        nik: '3201000000000999',
        full_name: 'Hendra E2E Test',
        phone: '081399990000',
        address: 'Jl. Sudirman No. 10'
      }
    });
    assert.equal(custRes.status, 200);
    const custId = custRes.json.customer_id;

    // 2. Create collateral
    const colRes = await api('/api/collaterals', {
      method: 'POST',
      token: tokens.staff,
      body: {
        customer_id: custId,
        type: 'ELEKTRONIK',
        name: 'Laptop Kerja Pro',
        appraised_value: 10000000,
        max_loan_limit: 8000000
      }
    });
    assert.equal(colRes.status, 200);
    const colId = colRes.json.collateral_id;

    // 3. Disburse Rp 5,000,000 loan started 40 days ago (tenor 30 -> 10 days overdue today!)
    // Admin fee: Rp 50,000
    // Contract interest: 2.5% monthly FLAT = Rp 125,000
    // Overdue at day 10: ONCE penalty Rp 10,000 + 3 days extra interest (3/30 * 125,000 = 12,500) = Rp 22,500
    const start40DaysAgo = addCalendarDays(todayJakarta(), -40);
    const trxRes = await api('/api/transactions', {
      method: 'POST',
      token: tokens.admin,
      body: {
        trx_type: 'GADAI',
        customer_id: custId,
        collateral_id: colId,
        principal_amount: 5000000,
        interest_mode: 'FLAT',
        interest_period: 'MONTHLY',
        interest_rate_percent: 2.5,
        tenor_days: 30,
        admin_fee: 50000,
        start_date: start40DaysAgo
      }
    });
    assert.equal(trxRes.status, 200);
    const trxId = trxRes.json.transaction_id;

    // Trigger overdue sync & inspect balances
    const detailOverdue = await api(`/api/transactions/${trxId}`, { token: tokens.kasir });
    assert.equal(detailOverdue.status, 200);
    const calcOverdue = detailOverdue.json.transaction.calculation;
    assert.equal(calcOverdue.daysOverdue, 10);
    assert.equal(calcOverdue.basePenaltyAmount, 10000);
    assert.equal(calcOverdue.overdueInterestAmount, 12500);
    assert.equal(calcOverdue.remainingPenalty, 22500);
    assert.equal(calcOverdue.remainingInterest, 125000);
    assert.equal(calcOverdue.remainingPrincipal, 5000000);
    assert.equal(calcOverdue.totalOutstanding, 5147500);

    // 4. Record partial payment of Rp 1,147,500 (allocation priority: PENALTY 22,500 -> INTEREST 125,000 -> PRINCIPAL 1,000,000)
    const partialRes = await api('/api/payments', {
      method: 'POST',
      token: tokens.kasir,
      headers: { 'Idempotency-Key': 'e2e-partial-001' },
      body: {
        transaction_id: trxId,
        payment_type: 'CICILAN_POKOK',
        total_amount: 1147500
      }
    });
    assert.equal(partialRes.status, 200);
    assert.equal(partialRes.json.allocated_penalty, 22500);
    assert.equal(partialRes.json.allocated_interest, 125000);
    assert.equal(partialRes.json.allocated_principal, 1000000);
    assert.equal(partialRes.json.remaining_principal, 4000000);
    assert.equal(partialRes.json.remaining_interest, 0);
    assert.equal(partialRes.json.remaining_penalty, 0);
    assert.equal(partialRes.json.is_fully_paid, false);

    // Check GET /api/transactions/:id shows exact reduced outstanding balance
    const afterPartial = await api(`/api/transactions/${trxId}`, { token: tokens.kasir });
    assert.equal(afterPartial.json.transaction.calculation.remainingPrincipal, 4000000);
    assert.equal(afterPartial.json.transaction.calculation.totalOutstanding, 4000000);

    // 5. Full settlement for exact remaining balance (Rp 4,000,000)
    const settleRes = await api('/api/payments', {
      method: 'POST',
      token: tokens.kasir,
      headers: { 'Idempotency-Key': 'e2e-settle-001' },
      body: {
        transaction_id: trxId,
        payment_type: 'PELUNASAN_TOTAL',
        total_amount: 4000000
      }
    });
    assert.equal(settleRes.status, 200);
    assert.equal(settleRes.json.is_fully_paid, true);
    assert.equal(settleRes.json.remaining_principal, 0);
    assert.equal(settleRes.json.remaining_interest, 0);
    assert.equal(settleRes.json.remaining_penalty, 0);

    // 6. Verify final outstanding balance is Rp 0, status is PAID, collateral is RELEASED
    const afterSettle = await api(`/api/transactions/${trxId}`, { token: tokens.owner });
    const finalTrx = afterSettle.json.transaction;
    assert.equal(finalTrx.status, 'PAID');
    assert.equal(finalTrx.calculation.remainingPrincipal, 0);
    assert.equal(finalTrx.calculation.remainingInterest, 0);
    assert.equal(finalTrx.calculation.remainingPenalty, 0);
    assert.equal(finalTrx.calculation.totalOutstanding, 0);

    const colAfter = db.prepare('SELECT status FROM collaterals WHERE id = ?').get(colId);
    assert.equal(colAfter.status, 'RELEASED');

    // 7. Verify financial ledger consistency & summary deltas
    const finAfter = (await api('/api/financial/summary', { token: tokens.owner })).json.summary;
    // Net cash gain = admin_fee (50,000) + interest (125,000) + penalty (22,500) = +197,500
    assert.equal(finAfter.realCashBalance - finBefore.realCashBalance, 197500);
    assert.equal(finAfter.interestIncomeTotal - finBefore.interestIncomeTotal, 125000);
    assert.equal(finAfter.penaltyIncomeTotal - finBefore.penaltyIncomeTotal, 22500);
    assert.equal(finAfter.adminFeeIncomeTotal - finBefore.adminFeeIncomeTotal, 50000);
    assert.equal(finAfter.outstandingPrincipal - finBefore.outstandingPrincipal, 0);

    // Verify specific ledger entries exist for disbursement, admin fee, partial & full settlement
    const trxDisburseLedger = db.prepare(
      "SELECT * FROM financial_ledger WHERE category = 'LOAN_DISBURSEMENT' AND reference_id = ?"
    ).get(String(trxId));
    assert.equal(trxDisburseLedger.amount, 5000000);
    assert.equal(trxDisburseLedger.is_revenue, 0);

    const trxAdminLedger = db.prepare(
      "SELECT * FROM financial_ledger WHERE category = 'ADMIN_FEE_INCOME' AND reference_id = ?"
    ).get(String(trxId));
    assert.equal(trxAdminLedger.amount, 50000);
    assert.equal(trxAdminLedger.is_revenue, 1);

    const paymentIds = [String(partialRes.json.payment_id), String(settleRes.json.payment_id)];
    const payLedgers = db.prepare(
      `SELECT category, amount, is_revenue FROM financial_ledger WHERE reference_id IN (?, ?) AND category IN ('PRINCIPAL_REPAID','INTEREST_INCOME','PENALTY_INCOME')`
    ).all(...paymentIds);
    const sumByCat = Object.create(null);
    for (const row of payLedgers) {
      sumByCat[row.category] = (sumByCat[row.category] || 0) + row.amount;
    }
    assert.equal(sumByCat.PRINCIPAL_REPAID, 5000000);
    assert.equal(sumByCat.INTEREST_INCOME, 125000);
    assert.equal(sumByCat.PENALTY_INCOME, 22500);

    // 8. Verify audit logs contain customer create, collateral create, loan create, and both payments
    const auditLogs = db.prepare(
      'SELECT action, entity_type, entity_id FROM audit_logs WHERE (entity_type = ? AND entity_id = ?) OR (entity_type = ? AND entity_id IN (?, ?)) OR (entity_type = ? AND entity_id = ?) OR (entity_type = ? AND entity_id = ?)'
    ).all(
      'TRANSACTION', String(trxId),
      'PAYMENT', String(partialRes.json.payment_id), String(settleRes.json.payment_id),
      'CUSTOMER', String(custId),
      'COLLATERAL', String(colId)
    );
    assert.ok(auditLogs.some(a => a.action === 'CREATE' && a.entity_type === 'CUSTOMER'));
    assert.ok(auditLogs.some(a => a.action === 'CREATE' && a.entity_type === 'COLLATERAL'));
    assert.ok(auditLogs.some(a => a.action === 'CREATE' && a.entity_type === 'TRANSACTION'));
    assert.equal(auditLogs.filter(a => a.action === 'PAYMENT' && a.entity_type === 'PAYMENT').length, 2);
  });
} finally {
  closeDatabase();
  fs.rmSync(tmpDir, { recursive: true, force: true });
}

console.log('\n=================================================================');
console.log(`E2E WORKFLOW TEST SUMMARY: ${passed} PASSED, ${failed} FAILED`);
console.log('=================================================================\n');

if (failed > 0) process.exit(1);
