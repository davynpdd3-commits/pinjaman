import express from 'express';
import { db } from '../db.js';
import { authenticateToken, requirePermission, requireRoles } from '../auth.js';
import { auditFromReq } from '../audit.js';
import { getFinancialSummary } from '../financial.js';
import {
  getActiveFinancialConfig,
  getFinancialConfigHistory,
  updateFinancialConfig
} from '../engine/config-service.js';
import {
  INTEREST_MODES,
  INTEREST_PERIODS,
  PENALTY_TYPES,
  ROUNDING_POLICIES,
  PERIOD_CALC_MODES,
  EARLY_SETTLEMENT_MODES,
  ALLOCATION_BUCKETS,
  validateFinancialConfig,
  buildContractPolicySnapshot
} from '../engine/financial-config.js';
import {
  calculateContractInterest,
  calculateOverdueCharges,
  generateEntryNumber,
  toIntegerRupiah,
  todayJakarta
} from '../engine/financial-engine.js';
import { withTransaction } from '../engine/transaction-manager.js';
import { createUploader, validateUploadedMagicBytes, handleUploadError } from '../middleware/upload-validator.js';

const upload = createUploader('biaya');

export const financialRouter = express.Router();

// GET /api/financial/summary (ADMIN only)
financialRouter.get('/summary', authenticateToken, requireRoles('ADMIN'), requirePermission('financial_view'), (req, res) => {
  const { start_date, end_date } = req.query;
  const summary = getFinancialSummary(start_date || null, end_date || null);
  return res.json({ success: true, summary });
});

// GET /api/financial/config (ADMIN full, OPERASIONAL read-only active defaults)
financialRouter.get('/config', authenticateToken, requirePermission('financial_config_view'), (req, res) => {
  const active = getActiveFinancialConfig();
  const canEdit = req.user.role === 'ADMIN';
  return res.json({
    success: true,
    can_edit: canEdit,
    active,
    options: {
      interest_modes: INTEREST_MODES,
      interest_periods: INTEREST_PERIODS,
      penalty_types: PENALTY_TYPES,
      rounding_policies: ROUNDING_POLICIES,
      period_calculation_modes: PERIOD_CALC_MODES,
      early_settlement_modes: EARLY_SETTLEMENT_MODES,
      allocation_buckets: ALLOCATION_BUCKETS
    }
  });
});

// GET /api/financial/config/history (ADMIN only or financial_config_view)
financialRouter.get('/config/history', authenticateToken, requirePermission('financial_config_view'), (req, res) => {
  const history = getFinancialConfigHistory();
  return res.json({ success: true, history });
});

// PUT /api/financial/config (ADMIN ONLY)
financialRouter.put('/config', authenticateToken, requireRoles('ADMIN'), requirePermission('financial_config_manage'), (req, res) => {
  try {
    const { change_note, ...configUpdates } = req.body;
    const ip = String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '127.0.0.1');
    const updated = updateFinancialConfig({
      updates: configUpdates,
      changeNote: change_note || '',
      user: req.user,
      ipAddress: ip
    });

    return res.json({
      success: true,
      message: `Aturan finansial berhasil diperbarui ke Versi ${updated.version}. Pinjaman lama tetap mengikuti snapshot kontrak masing-masing.`,
      active: updated
    });
  } catch (err) {
    return res.status(400).json({ success: false, error: err.message });
  }
});

// POST /api/financial/config/preview (Live exact integer calculator using backend engine)
financialRouter.post('/config/preview', authenticateToken, requirePermission('financial_config_view'), (req, res) => {
  try {
    const {
      principal_amount = 5000000,
      tenor_days = 30,
      days_overdue = 8,
      contract_overrides = {},
      candidate_config = null
    } = req.body;

    const current = getActiveFinancialConfig();
    const effectiveConfig = candidate_config
      ? validateFinancialConfig(candidate_config, current.config)
      : current.config;

    const snapshot = buildContractPolicySnapshot(effectiveConfig, contract_overrides, current.version);
    const interest = calculateContractInterest({
      principalAmount: principal_amount,
      remainingPrincipal: principal_amount,
      tenorDays: tenor_days,
      policy: snapshot
    });

    const overdueDay1 = calculateOverdueCharges({
      dueDate: '2026-01-01',
      asOfDate: '2026-01-02',
      principalAmount: principal_amount,
      remainingPrincipal: principal_amount,
      policy: snapshot
    });

    const overdueDay7 = calculateOverdueCharges({
      dueDate: '2026-01-01',
      asOfDate: '2026-01-08',
      principalAmount: principal_amount,
      remainingPrincipal: principal_amount,
      policy: snapshot
    });

    const overdueDayN = calculateOverdueCharges({
      dueDate: '2026-01-01',
      asOfDate: `2026-01-${String(Math.min(28, 1 + Math.max(0, Number(days_overdue) || 0))).padStart(2, '0')}`,
      principalAmount: principal_amount,
      remainingPrincipal: principal_amount,
      policy: snapshot
    });

    return res.json({
      success: true,
      snapshot,
      interest,
      samples: {
        day1: overdueDay1,
        day7: overdueDay7,
        custom: overdueDayN
      }
    });
  } catch (err) {
    return res.status(400).json({ success: false, error: err.message });
  }
});

// GET /api/financial/ledger (ADMIN only)
financialRouter.get('/ledger', authenticateToken, requireRoles('ADMIN'), requirePermission('financial_view'), (req, res) => {
  const { category, direction, start_date, end_date, limit } = req.query;

  let query = `
    SELECT l.*, u.full_name as creator_name
    FROM financial_ledger l
    LEFT JOIN users u ON u.id = l.created_by
    WHERE 1=1
  `;
  const params = [];

  if (category) {
    query += ` AND l.category = ?`;
    params.push(category);
  }
  if (direction) {
    query += ` AND l.direction = ?`;
    params.push(direction);
  }
  if (start_date) {
    query += ` AND DATE(l.entry_date) >= DATE(?)`;
    params.push(start_date);
  }
  if (end_date) {
    query += ` AND DATE(l.entry_date) <= DATE(?)`;
    params.push(end_date);
  }

  query += ` ORDER BY l.id DESC LIMIT ?`;
  params.push(Number(limit) || 200);

  const rows = db.prepare(query).all(...params);
  return res.json({ success: true, ledger: rows });
});

// POST /api/financial/capital (ADMIN only, Atomic)
financialRouter.post('/capital', authenticateToken, requireRoles('ADMIN'), (req, res) => {
  const { type, amount, description } = req.body;

  if (!['CAPITAL_IN', 'CAPITAL_OUT'].includes(type)) {
    return res.status(400).json({ success: false, error: 'Tipe mutasi modal tidak valid.' });
  }

  const numAmount = toIntegerRupiah(amount);
  if (numAmount <= 0) {
    return res.status(400).json({ success: false, error: 'Nominal mutasi modal harus lebih dari Rp 0.' });
  }

  try {
    const entryNumber = withTransaction(() => {
      if (type === 'CAPITAL_OUT') {
        const finSummary = getFinancialSummary();
        if (finSummary.realCashBalance < numAmount) {
          throw new Error(`Saldo kas tidak mencukupi untuk penarikan modal. Saldo saat ini: Rp ${finSummary.realCashBalance.toLocaleString('id-ID')}`);
        }
      }

      const code = generateEntryNumber(type === 'CAPITAL_IN' ? 'MODALIN' : 'MODALOUT');
      const direction = type === 'CAPITAL_IN' ? 'IN' : 'OUT';

      db.prepare(`
        INSERT INTO financial_ledger (
          entry_number, category, amount, direction, is_revenue, is_expense,
          description, created_by
        ) VALUES (?, ?, ?, ?, 0, 0, ?, ?)
      `).run(
        code, type, numAmount, direction,
        description || (type === 'CAPITAL_IN' ? 'Setoran Modal Usaha oleh ADMIN' : 'Penarikan Modal Usaha oleh ADMIN'),
        req.user.id
      );

      return code;
    });

    auditFromReq(req, 'SETTINGS_CHANGE', 'FINANCIAL', entryNumber, `ADMIN melakukan ${type === 'CAPITAL_IN' ? 'Setoran Modal' : 'Penarikan Modal'} sebesar Rp ${numAmount.toLocaleString('id-ID')}`);

    return res.json({
      success: true,
      message: type === 'CAPITAL_IN' ? 'Setoran modal berhasil dicatat.' : 'Penarikan modal berhasil dicatat.',
      entry_number: entryNumber
    });
  } catch (err) {
    return res.status(400).json({ success: false, error: err.message });
  }
});

// GET /api/financial/expenses (ADMIN only)
financialRouter.get('/expenses', authenticateToken, requireRoles('ADMIN'), requirePermission('financial_view'), (req, res) => {
  const { category, start_date, end_date } = req.query;

  let query = `
    SELECT e.*, u.full_name as creator_name
    FROM operational_expenses e
    LEFT JOIN users u ON u.id = e.created_by
    WHERE 1=1
  `;
  const params = [];

  if (category) {
    query += ` AND e.category = ?`;
    params.push(category);
  }
  if (start_date) {
    query += ` AND e.expense_date >= ?`;
    params.push(start_date);
  }
  if (end_date) {
    query += ` AND e.expense_date <= ?`;
    params.push(end_date);
  }

  query += ` ORDER BY e.id DESC`;

  const expenses = db.prepare(query).all(...params);
  return res.json({ success: true, expenses });
});

// POST /api/financial/expenses (ADMIN only, Atomic + validated receipt upload)
financialRouter.post(
  '/expenses',
  authenticateToken,
  requireRoles('ADMIN'),
  requirePermission('expense_manage'),
  upload.single('receipt_photo'),
  validateUploadedMagicBytes,
  handleUploadError,
  (req, res) => {
    const { title, category, amount, expense_date, notes } = req.body;
    const numAmount = toIntegerRupiah(amount);

    if (!title || !category || numAmount <= 0) {
      return res.status(400).json({ success: false, error: 'Judul, Kategori Beban, dan Nominal (> 0) harus diisi.' });
    }

    try {
      const expenseNumber = `BIAYA-${Date.now().toString(36).toUpperCase()}`;
      const receiptPath = req.file ? `/uploads/${req.file.filename}` : null;
      const expDate = expense_date || todayJakarta();

      const expenseId = withTransaction(() => {
        const finSummary = getFinancialSummary();
        if (finSummary.realCashBalance < numAmount) {
          throw new Error(`Saldo kas riil tidak mencukupi untuk pengeluaran ini. Saldo: Rp ${finSummary.realCashBalance.toLocaleString('id-ID')}`);
        }

        const expResult = db.prepare(`
          INSERT INTO operational_expenses (
            expense_number, expense_date, title, category, amount,
            receipt_photo_path, notes, created_by
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `).run(expenseNumber, expDate, title.trim(), category, numAmount, receiptPath, notes || '', req.user.id);

        const expId = Number(expResult.lastInsertRowid);

        db.prepare(`
          INSERT INTO financial_ledger (
            entry_number, category, amount, direction, is_revenue, is_expense,
            description, reference_id, created_by
          ) VALUES (?, 'OPERATIONAL_EXPENSE', ?, 'OUT', 0, 1, ?, ?, ?)
        `).run(
          generateEntryNumber('BEBAN'), numAmount,
          `Beban Operasional: ${title} (${category}) [${expenseNumber}]`,
          String(expId), req.user.id
        );

        return expId;
      });

      auditFromReq(req, 'CREATE', 'FINANCIAL', expenseId, `Mencatat pengeluaran operasional: ${title} (Rp ${numAmount.toLocaleString('id-ID')})`);

      return res.json({
        success: true,
        message: 'Pengeluaran operasional berhasil dicatat.',
        expense_number: expenseNumber,
        expense_id: expenseId
      });
    } catch (err) {
      return res.status(400).json({ success: false, error: err.message });
    }
  }
);
