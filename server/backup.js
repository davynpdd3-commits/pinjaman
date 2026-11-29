import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { DatabaseSync } from 'node:sqlite';
import { db, getDbPath, getBackupsDir, reopenDatabase, closeDatabase } from './db.js';
import { logAudit } from './audit.js';

const REQUIRED_CORE_TABLES = [
  'users',
  'customers',
  'transactions',
  'payments',
  'financial_ledger',
  'audit_logs'
];

/**
 * Verifies a SQLite backup file by running `PRAGMA integrity_check`
 * and ensuring all required core tables exist cleanly.
 *
 * @param {string} filePath - Absolute path to .sqlite backup file
 * @returns {Object} { ok, integrity, tables }
 */
export function verifyBackupFile(filePath) {
  if (!fs.existsSync(filePath)) {
    throw new Error(`File backup tidak ditemukan: ${filePath}`);
  }

  let testConn = null;
  try {
    testConn = new DatabaseSync(filePath, { readOnly: true });
    const integrity = testConn.prepare('PRAGMA integrity_check;').get();
    const integrityValue = integrity ? Object.values(integrity)[0] : null;
    if (integrityValue !== 'ok') {
      throw new Error(`Integritas SQLite gagal: ${integrityValue}`);
    }

    const tables = testConn
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all()
      .map(r => r.name);

    const missing = REQUIRED_CORE_TABLES.filter(t => !tables.includes(t));
    if (missing.length > 0) {
      throw new Error(`Tabel inti hilang dalam backup: ${missing.join(', ')}`);
    }

    return { ok: true, integrity: integrityValue, tables };
  } finally {
    if (testConn) {
      try { testConn.close(); } catch {}
    }
  }
}

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex');
}

function applyBackupRetention(backupsDir, keepLatest, excludeFilename) {
  if (!Number.isFinite(keepLatest) || keepLatest <= 0) {
    return [];
  }

  const entries = fs.readdirSync(backupsDir)
    .filter(name => /^backup_pinjaman_.*\.sqlite$/.test(name))
    .map(name => {
      const fullPath = path.join(backupsDir, name);
      const stat = fs.statSync(fullPath);
      return { name, fullPath, mtimeMs: stat.mtimeMs };
    })
    .sort((a, b) => {
      if (b.mtimeMs !== a.mtimeMs) return b.mtimeMs - a.mtimeMs;
      return b.name.localeCompare(a.name);
    });

  const keepSet = new Set(entries.slice(0, keepLatest).map(e => e.name));
  if (excludeFilename) keepSet.add(excludeFilename);

  const pruned = [];
  for (const entry of entries) {
    if (!keepSet.has(entry.name)) {
      try {
        fs.unlinkSync(entry.fullPath);
        pruned.push(entry.name);
      } catch {
        // Ignore transient unlink errors on older backup files
      }
    }
  }
  return pruned;
}

/**
 * Creates a verified consistent SQLite backup using `VACUUM INTO`
 * (or WAL checkpoint + copy fallback for read-only/custom states),
 * then enforces configurable backup retention.
 */
export function createDatabaseBackup(backupType = 'MANUAL', userId = null, targetDb = db, customBackupsDir = null, options = {}) {
  const activeDb = targetDb || db;
  const backupsDir = customBackupsDir || getBackupsDir();
  const parsedRetention = parseInt(String(options.keepLatest ?? process.env.PINJAMAN_BACKUP_RETENTION ?? '30'), 10);
  const keepLatest = options.skipRetention ? 0 : parsedRetention;

  if (!fs.existsSync(backupsDir)) {
    fs.mkdirSync(backupsDir, { recursive: true });
  }

  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const suffix = crypto.randomBytes(2).toString('hex');
  const filename = `backup_pinjaman_${timestamp}_${suffix}.sqlite`;
  const targetPath = path.join(backupsDir, filename);

  // Use SQLite atomic VACUUM INTO (escapes single quotes for safety)
  const escapedTarget = targetPath.replace(/'/g, "''");
  activeDb.exec(`VACUUM INTO '${escapedTarget}';`);

  // Verify the backup file immediately before marking SUCCESS
  verifyBackupFile(targetPath);

  const stats = fs.statSync(targetPath);
  const checksum = sha256File(targetPath);

  // Check columns of backup_history in case pre-migration schema lacks checksum/verified
  const cols = activeDb.prepare('PRAGMA table_info(backup_history)').all().map(c => c.name);
  if (cols.includes('verified') && cols.includes('checksum')) {
    activeDb.prepare(`
      INSERT INTO backup_history (filename, filesize, backup_type, status, verified, checksum, created_by)
      VALUES (?, ?, ?, 'SUCCESS', 1, ?, ?)
    `).run(filename, stats.size, backupType, checksum, userId);
  } else {
    activeDb.prepare(`
      INSERT INTO backup_history (filename, filesize, backup_type, status, created_by)
      VALUES (?, ?, ?, 'SUCCESS', ?)
    `).run(filename, stats.size, backupType, userId);
  }

  const pruned = applyBackupRetention(backupsDir, keepLatest, filename);

  logAudit({
    userId,
    userName: 'BACKUP_SERVICE',
    userRole: 'SYSTEM',
    action: 'BACKUP',
    entityType: 'SYSTEM',
    entityId: filename,
    description: `Pencadangan database terverifikasi (${backupType}): ${filename} (${Math.round(stats.size / 1024)} KB, SHA256: ${checksum.slice(0, 12)})${pruned.length ? `, rotasi ${pruned.length} backup lama` : ''}`,
    targetDb: activeDb
  });

  return {
    success: true,
    verified: true,
    checksum,
    filename,
    filesize: stats.size,
    path: targetPath,
    pruned,
    createdAt: new Date().toISOString()
  };
}

export function listBackups(targetDb = db) {
  const activeDb = targetDb || db;
  return activeDb.prepare(`
    SELECT b.*, u.full_name as creator_name
    FROM backup_history b
    LEFT JOIN users u ON u.id = b.created_by
    ORDER BY b.created_at DESC
  `).all();
}

/**
 * Safely restores the database from a verified backup:
 * 1. Prevents directory traversal
 * 2. Verifies target backup integrity BEFORE replacing live DB
 * 3. Creates a pre-restore safety backup of current state
 * 4. Closes live connection, cleans stale WAL/SHM, copies restored DB, reopens cleanly
 */
export function restoreDatabaseBackup(filename, userId, customBackupsDir = null, customDbPath = null) {
  if (!filename || typeof filename !== 'string' || filename.includes('/') || filename.includes('\\') || filename.includes('..') || !filename.endsWith('.sqlite')) {
    throw new Error('Nama file backup tidak valid.');
  }

  const safeName = path.basename(filename);
  const backupsDir = path.resolve(customBackupsDir || getBackupsDir());
  const targetPath = path.resolve(backupsDir, safeName);
  if (!targetPath.startsWith(backupsDir + path.sep)) {
    throw new Error('Path file backup tidak diizinkan.');
  }

  const dbPath = path.resolve(customDbPath || getDbPath());
  const isLiveTarget = !customDbPath || dbPath === path.resolve(getDbPath());

  if (!fs.existsSync(targetPath)) {
    throw new Error('File backup tidak ditemukan.');
  }

  // Verify backup integrity before touching target DB
  verifyBackupFile(targetPath);

  if (isLiveTarget) {
    // Create emergency safety backup of current live DB state
    createDatabaseBackup('PRE_RESTORE_SAFETY', userId, db, backupsDir);

    try {
      db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
    } catch {}

    closeDatabase();
  } else if (fs.existsSync(dbPath)) {
    // Isolated restore test path: operate strictly on customDbPath, never touching singleton db
    const isolatedConn = new DatabaseSync(dbPath);
    try {
      createDatabaseBackup('PRE_RESTORE_SAFETY', userId, isolatedConn, backupsDir);
      try {
        isolatedConn.exec('PRAGMA wal_checkpoint(TRUNCATE);');
      } catch {}
    } finally {
      isolatedConn.close();
    }
  }

  // Remove stale WAL/SHM journal files if present
  for (const suffix of ['-wal', '-shm']) {
    const journalPath = `${dbPath}${suffix}`;
    if (fs.existsSync(journalPath)) {
      fs.unlinkSync(journalPath);
    }
  }

  fs.copyFileSync(targetPath, dbPath);

  if (isLiveTarget) {
    reopenDatabase(dbPath);
    logAudit({
      userId,
      userName: 'RESTORE_SERVICE',
      userRole: 'OWNER',
      action: 'RESTORE',
      entityType: 'SYSTEM',
      entityId: safeName,
      description: `Pemulihan (restore) database terverifikasi berhasil dari berkas: ${safeName}`
    });
  } else {
    verifyBackupFile(dbPath);
    const restoredConn = new DatabaseSync(dbPath);
    try {
      logAudit({
        userId,
        userName: 'RESTORE_SERVICE',
        userRole: 'OWNER',
        action: 'RESTORE',
        entityType: 'SYSTEM',
        entityId: safeName,
        description: `Pemulihan (restore) database terverifikasi berhasil dari berkas: ${safeName}`,
        targetDb: restoredConn
      });
    } finally {
      restoredConn.close();
    }
  }

  return { success: true, verified: true, message: 'Database berhasil dipulihkan dan diverifikasi.' };
}
