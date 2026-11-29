/**
 * AUTHENTICATED UPLOADS MIDDLEWARE
 * ================================
 * Protects private KYC (KTP, selfie), collateral photos, and payment slips
 * from unauthenticated access while permitting public company logo files.
 */

import path from 'path';
import { fileURLToPath } from 'url';
import jwt from 'jsonwebtoken';
import { db } from '../db.js';
import { getJwtSecret } from '../auth.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const uploadsRoot = path.resolve(__dirname, '..', '..', 'uploads');

export function authenticateUploads(req, res, next) {
  let decodedPath;
  try {
    decodedPath = decodeURIComponent(req.path || '');
  } catch {
    return res.status(400).json({ success: false, error: 'Path file tidak valid.' });
  }

  const safeBase = path.basename(decodedPath);

  // Guard against traversal, backslashes, null bytes, or nested paths
  if (
    !safeBase ||
    decodedPath.includes('..') ||
    decodedPath.includes('\\') ||
    decodedPath.includes('\0') ||
    decodedPath !== `/${safeBase}`
  ) {
    return res.status(403).json({ success: false, error: 'Akses path file ditolak.' });
  }

  const resolvedFile = path.resolve(uploadsRoot, safeBase);
  if (!resolvedFile.startsWith(uploadsRoot + path.sep)) {
    return res.status(403).json({ success: false, error: 'Akses path file ditolak.' });
  }

  // Allow company branding logo to render on login screen
  if (/^logo_\d+_[a-f0-9]+\.(png|jpe?g|webp)$/i.test(safeBase) || /^logo_\d+\.(png|jpe?g|webp)$/i.test(safeBase)) {
    return next();
  }

  let token = null;
  const authHeader = req.headers['authorization'];
  if (authHeader && authHeader.startsWith('Bearer ')) {
    token = authHeader.split(' ')[1];
  }

  if (!token && req.query.token) {
    token = String(req.query.token);
  }

  if (!token) {
    return res.status(401).json({
      success: false,
      error: 'Akses dokumen sensitif memerlukan autentikasi.'
    });
  }

  try {
    const decoded = jwt.verify(token, getJwtSecret());
    const user = db.prepare('SELECT id, status FROM users WHERE id = ?').get(decoded.id);
    if (!user || user.status !== 'ACTIVE') {
      return res.status(403).json({ success: false, error: 'Akun tidak aktif.' });
    }
    req.user = user;
    next();
  } catch {
    return res.status(403).json({ success: false, error: 'Token tidak valid atau kedaluwarsa.' });
  }
}
