import express from 'express';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { authenticateToken, requireRoles } from '../auth.js';
import { createDatabaseBackup, listBackups, restoreDatabaseBackup } from '../backup.js';
import { getBackupsDir } from '../db.js';

export const backupRouter = express.Router();

// GET /api/backup (ADMIN only)
backupRouter.get('/', authenticateToken, requireRoles('ADMIN'), (req, res) => {
  const backups = listBackups();
  return res.json({ success: true, backups });
});

// POST /api/backup (ADMIN only)
backupRouter.post('/', authenticateToken, requireRoles('ADMIN'), (req, res) => {
  try {
    const result = createDatabaseBackup('MANUAL', req.user.id);
    return res.json({ success: true, message: 'Cadangan database berhasil dibuat.', backup: result });
  } catch (err) {
    return res.status(500).json({ success: false, error: 'Gagal membuat backup database: ' + err.message });
  }
});

// POST /api/backup/restore (ADMIN only)
backupRouter.post('/restore', authenticateToken, requireRoles('ADMIN'), (req, res) => {
  const { filename } = req.body;
  if (!filename) {
    return res.status(400).json({ success: false, error: 'Nama berkas cadangan wajib ditentukan.' });
  }

  try {
    const result = restoreDatabaseBackup(filename, req.user.id);
    return res.json({ success: true, message: 'Database berhasil dipulihkan dari cadangan.' });
  } catch (err) {
    return res.status(500).json({ success: false, error: 'Gagal memulihkan database: ' + err.message });
  }
});

// GET /api/backup/download/:filename (ADMIN only)
backupRouter.get('/download/:filename', authenticateToken, requireRoles('ADMIN'), (req, res) => {
  const rawName = String(req.params.filename || '');
  if (!rawName || rawName.includes('/') || rawName.includes('\\') || rawName.includes('..') || !rawName.endsWith('.sqlite')) {
    return res.status(400).json({ success: false, error: 'Nama berkas backup tidak valid.' });
  }

  const backupsDir = path.resolve(getBackupsDir());
  const filename = path.basename(rawName);
  const targetPath = path.resolve(backupsDir, filename);

  if (!targetPath.startsWith(backupsDir + path.sep)) {
    return res.status(403).json({ success: false, error: 'Akses path backup ditolak.' });
  }

  if (!fs.existsSync(targetPath)) {
    return res.status(404).json({ success: false, error: 'Berkas tidak ditemukan.' });
  }

  return res.download(targetPath, filename);
});
