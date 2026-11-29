import { db } from './db.js';

/**
 * Log any sensitive, financial, or transactional action to the permanent audit trail.
 */
export function logAudit({
  userId = null,
  userName = 'SYSTEM',
  userRole = 'SYSTEM',
  action,
  entityType,
  entityId = null,
  description,
  oldValues = null,
  newValues = null,
  ipAddress = '127.0.0.1',
  targetDb = db
}) {
  try {
    const activeDb = targetDb || db;
    const stmt = activeDb.prepare(`
      INSERT INTO audit_logs (
        user_id, user_name, user_role, action, entity_type, entity_id,
        description, old_values, new_values, ip_address
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    stmt.run(
      userId,
      userName,
      userRole,
      action,
      entityType,
      entityId ? String(entityId) : null,
      description,
      oldValues ? JSON.stringify(oldValues) : null,
      newValues ? JSON.stringify(newValues) : null,
      ipAddress
    );
  } catch (err) {
    console.error('Audit log write error:', err);
  }
}

/**
 * Express middleware helper to extract user and client IP
 */
export function auditFromReq(req, action, entityType, entityId, description, oldValues, newValues) {
  const ip = req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '127.0.0.1';
  logAudit({
    userId: req.user?.id,
    userName: req.user?.full_name || req.user?.username || 'ANONYMOUS',
    userRole: req.user?.role || 'GUEST',
    action,
    entityType,
    entityId,
    description,
    oldValues,
    newValues,
    ipAddress: String(ip)
  });
}
