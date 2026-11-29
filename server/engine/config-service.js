/**
 * FINANCIAL CONFIGURATION SERVICE
 * ===============================
 * Reads, validates, versions, and audits financial rule configurations
 * stored in `financial_configs`. Zero silent mutations or retroactive edits.
 */

import { db } from '../db.js';
import { logAudit } from '../audit.js';
import {
  getDefaultFinancialConfig,
  validateFinancialConfig
} from './financial-config.js';

/**
 * Ensures `financial_configs` exists (safety guard for minimal test DBs).
 */
function ensureConfigTable(targetDb) {
  targetDb.exec(`
    CREATE TABLE IF NOT EXISTS financial_configs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      version INTEGER NOT NULL UNIQUE,
      is_active INTEGER NOT NULL DEFAULT 1,
      config_json TEXT NOT NULL,
      change_note TEXT DEFAULT '',
      changed_by INTEGER REFERENCES users(id),
      changed_by_name TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `);
}

/**
 * Retrieves the currently active validated financial configuration from DB.
 * @param {import('node:sqlite').DatabaseSync} [targetDb]
 * @returns {Object} { version, config, change_note, changed_by, changed_by_name, created_at }
 */
export function getActiveFinancialConfig(targetDb = db) {
  const activeDb = targetDb || db;
  ensureConfigTable(activeDb);

  let row = activeDb.prepare(
    'SELECT * FROM financial_configs WHERE is_active = 1 ORDER BY version DESC LIMIT 1'
  ).get();

  if (!row) {
    const def = getDefaultFinancialConfig();
    activeDb.prepare(`
      INSERT INTO financial_configs (version, is_active, config_json, change_note, changed_by_name)
      VALUES (1, 1, ?, ?, 'SYSTEM')
    `).run(JSON.stringify(def), 'Konfigurasi finansial default sistem.');
    row = activeDb.prepare(
      'SELECT * FROM financial_configs WHERE is_active = 1 ORDER BY version DESC LIMIT 1'
    ).get();
  }

  return {
    id: row.id,
    version: row.version,
    config: validateFinancialConfig(JSON.parse(row.config_json)),
    change_note: row.change_note,
    changed_by: row.changed_by,
    changed_by_name: row.changed_by_name,
    created_at: row.created_at
  };
}

/**
 * Returns immutable historical log of all financial rule versions.
 */
export function getFinancialConfigHistory(targetDb = db) {
  const activeDb = targetDb || db;
  ensureConfigTable(activeDb);

  const rows = activeDb.prepare(
    'SELECT * FROM financial_configs ORDER BY version DESC'
  ).all();

  return rows.map(r => ({
    id: r.id,
    version: r.version,
    is_active: r.is_active === 1,
    config: JSON.parse(r.config_json),
    change_note: r.change_note,
    changed_by: r.changed_by,
    changed_by_name: r.changed_by_name,
    created_at: r.created_at
  }));
}

/**
 * Updates financial configuration by creating a NEW immutable version row.
 * Never alters existing transactions' `policy_snapshot` (non-retroactive guarantee).
 * Strictly limited to ADMIN role.
 */
export function updateFinancialConfig({
  updates,
  changeNote = '',
  user,
  ipAddress = '127.0.0.1',
  targetDb = db
}) {
  const activeDb = targetDb || db;
  if (!user || user.role !== 'ADMIN') {
    throw new Error('Hanya Admin yang diizinkan mengubah konfigurasi finansial.');
  }

  const current = getActiveFinancialConfig(activeDb);
  const nextConfig = validateFinancialConfig(updates, current.config);
  const nextVersion = current.version + 1;

  activeDb.exec('BEGIN IMMEDIATE;');
  try {
    activeDb.prepare('UPDATE financial_configs SET is_active = 0 WHERE is_active = 1').run();
    activeDb.prepare(`
      INSERT INTO financial_configs (
        version, is_active, config_json, change_note, changed_by, changed_by_name
      ) VALUES (?, 1, ?, ?, ?, ?)
    `).run(
      nextVersion,
      JSON.stringify(nextConfig),
      changeNote || `Pembaruan aturan finansial ke v${nextVersion} oleh ${user.full_name}`,
      user.id,
      user.full_name || user.username
    );

    logAudit({
      userId: user.id,
      userName: user.full_name || user.username,
      userRole: user.role,
      action: 'SETTINGS_CHANGE',
      entityType: 'SYSTEM',
      entityId: `financial_config_v${nextVersion}`,
      description: `Admin mengubah konfigurasi finansial ke v${nextVersion}: ${changeNote || 'Pembaruan aturan bunga/denda/pembayaran'}`,
      oldValues: current.config,
      newValues: nextConfig,
      ipAddress,
      targetDb: activeDb
    });

    activeDb.exec('COMMIT;');
  } catch (err) {
    try { activeDb.exec('ROLLBACK;'); } catch {}
    throw err;
  }

  return getActiveFinancialConfig(activeDb);
}
