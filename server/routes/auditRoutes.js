import express from 'express';
import { db } from '../db.js';
import { authenticateToken, requireRoles } from '../auth.js';

export const auditRouter = express.Router();

// GET /api/audit (ADMIN only)
auditRouter.get('/', authenticateToken, requireRoles('ADMIN'), (req, res) => {
  const { action, entity_type, user_id, start_date, end_date, search, limit } = req.query;

  let query = `
    SELECT * FROM audit_logs
    WHERE 1=1
  `;
  const params = [];

  if (action) {
    query += ` AND action = ?`;
    params.push(action);
  }

  if (entity_type) {
    query += ` AND entity_type = ?`;
    params.push(entity_type);
  }

  if (user_id) {
    query += ` AND user_id = ?`;
    params.push(user_id);
  }

  if (start_date) {
    query += ` AND created_at >= ?`;
    params.push(start_date);
  }

  if (end_date) {
    query += ` AND created_at <= ?`;
    params.push(end_date);
  }

  if (search) {
    query += ` AND (description LIKE ? OR user_name LIKE ? OR entity_id LIKE ?)`;
    const s = `%${search}%`;
    params.push(s, s, s);
  }

  query += ` ORDER BY id DESC LIMIT ?`;
  params.push(Number(limit) || 200);

  const logs = db.prepare(query).all(...params);

  return res.json({ success: true, logs });
});
