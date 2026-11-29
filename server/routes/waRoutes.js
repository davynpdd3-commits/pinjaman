import express from 'express';
import { db } from '../db.js';
import { authenticateToken, requirePermission, requireRoles } from '../auth.js';
import { sendWhatsAppMessage, retryFailedNotifications, listNotificationLogs } from '../wa.js';
import { calculateInterestAndPenalty } from '../financial.js';

export const waRouter = express.Router();

// POST /api/wa/send
waRouter.post('/send', authenticateToken, async (req, res) => {
  const { phone, message, templateType, variables, customer_id, idempotency_key } = req.body;

  if (!phone) {
    return res.status(400).json({ success: false, error: 'Nomor WhatsApp wajib diisi.' });
  }

  const result = await sendWhatsAppMessage({
    phone,
    customerId: customer_id || null,
    message,
    templateType,
    variables,
    idempotencyKey: idempotency_key || null,
    userId: req.user.id
  });
  return res.json(result);
});

// POST /api/wa/reminder
waRouter.post('/reminder', authenticateToken, async (req, res) => {
  const { transaction_id, idempotency_key } = req.body;
  if (!transaction_id) {
    return res.status(400).json({ success: false, error: 'ID Transaksi wajib diisi.' });
  }

  const trx = db.prepare(`
    SELECT t.*, c.id as cust_id, c.full_name as customer_name, c.phone as customer_phone
    FROM transactions t
    JOIN customers c ON c.id = t.customer_id
    WHERE t.id = ?
  `).get(transaction_id);

  if (!trx) {
    return res.status(404).json({ success: false, error: 'Transaksi tidak ditemukan.' });
  }

  const calc = calculateInterestAndPenalty(trx);
  const isOverdue = calc.daysOverdue > 0 || trx.status === 'OVERDUE';
  const templateType = isOverdue ? 'overdue' : 'due_reminder';

  const result = await sendWhatsAppMessage({
    phone: trx.customer_phone,
    customerId: trx.cust_id,
    templateType,
    referenceType: 'TRANSACTION',
    referenceId: trx.id,
    idempotencyKey: idempotency_key || null,
    userId: req.user.id,
    variables: {
      nama: trx.customer_name,
      no_trx: trx.trx_number,
      nominal: `Rp ${calc.remainingPrincipal.toLocaleString('id-ID')}`,
      jatuh_tempo: trx.due_date,
      denda: `Rp ${calc.remainingPenalty.toLocaleString('id-ID')}`
    }
  });

  return res.json({
    ...result,
    message_preview: result.message
  });
});

// GET /api/wa/logs
waRouter.get('/logs', authenticateToken, requirePermission('audit_log_view'), (req, res) => {
  const logs = listNotificationLogs(Number(req.query.limit) || 100);
  return res.json({ success: true, logs });
});

// POST /api/wa/retry
waRouter.post('/retry', authenticateToken, requireRoles('ADMIN'), async (req, res) => {
  const result = await retryFailedNotifications();
  return res.json({ success: true, ...result });
});
