/**
 * FILE UPLOAD VALIDATION MIDDLEWARE
 * =================================
 * Enforces extension/MIME whitelist, file size cap, sanitized random filenames,
 * and magic-byte binary signature verification.
 */

import multer from 'multer';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const uploadsDir = path.join(__dirname, '..', '..', 'uploads');

const ALLOWED_TYPES = {
  'image/jpeg': ['.jpg', '.jpeg'],
  'image/png': ['.png'],
  'image/webp': ['.webp'],
  'application/pdf': ['.pdf']
};

const MAX_FILE_SIZE = 5 * 1024 * 1024; // 5 MB

function matchesMagicBytes(filePath, mimetype) {
  try {
    const fd = fs.openSync(filePath, 'r');
    const buf = Buffer.alloc(12);
    const bytesRead = fs.readSync(fd, buf, 0, 12, 0);
    fs.closeSync(fd);

    if (bytesRead < 4) return false;

    if (mimetype === 'image/jpeg') {
      return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
    }
    if (mimetype === 'image/png') {
      return buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
    }
    if (mimetype === 'image/webp') {
      return bytesRead >= 12 &&
        buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
        buf.subarray(8, 12).toString('ascii') === 'WEBP';
    }
    if (mimetype === 'application/pdf') {
      return buf.subarray(0, 5).toString('ascii') === '%PDF-';
    }
    return false;
  } catch {
    return false;
  }
}

function fileFilter(req, file, cb) {
  const ext = path.extname(file.originalname).toLowerCase();
  const allowedExts = ALLOWED_TYPES[file.mimetype];

  if (!allowedExts) {
    return cb(new Error(`Tipe file '${file.mimetype}' tidak diizinkan. Hanya JPG, PNG, WebP, dan PDF.`), false);
  }

  if (!allowedExts.includes(ext)) {
    return cb(new Error(`Ekstensi file '${ext}' tidak sesuai dengan tipe '${file.mimetype}'.`), false);
  }

  cb(null, true);
}

function secureFilename(prefix) {
  return (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const rand = crypto.randomBytes(8).toString('hex');
    const ts = Date.now();
    cb(null, `${prefix}_${ts}_${rand}${ext}`);
  };
}

export function createUploader(prefix = 'file') {
  if (!fs.existsSync(uploadsDir)) {
    fs.mkdirSync(uploadsDir, { recursive: true });
  }
  const storage = multer.diskStorage({
    destination: (req, file, cb) => cb(null, uploadsDir),
    filename: secureFilename(prefix)
  });

  return multer({
    storage,
    fileFilter,
    limits: {
      fileSize: MAX_FILE_SIZE,
      files: 5
    }
  });
}

/**
 * Post-upload magic byte inspection: deletes invalid/spoofed files immediately.
 */
export function validateUploadedMagicBytes(req, res, next) {
  const filesToCheck = [];
  if (req.file) filesToCheck.push(req.file);
  if (Array.isArray(req.files)) {
    filesToCheck.push(...req.files);
  } else if (req.files && typeof req.files === 'object') {
    for (const arr of Object.values(req.files)) {
      if (Array.isArray(arr)) filesToCheck.push(...arr);
    }
  }

  for (const f of filesToCheck) {
    if (!matchesMagicBytes(f.path, f.mimetype)) {
      // Remove all uploaded files from this rejected request
      for (const cleanup of filesToCheck) {
        try { if (fs.existsSync(cleanup.path)) fs.unlinkSync(cleanup.path); } catch {}
      }
      return res.status(400).json({
        success: false,
        error: `Konten file '${f.originalname}' tidak valid atau tidak cocok dengan format ${f.mimetype}.`
      });
    }
  }

  next();
}

export function handleUploadError(err, req, res, next) {
  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      return res.status(400).json({
        success: false,
        error: 'Ukuran file melebihi batas maksimal 5 MB.'
      });
    }
    if (err.code === 'LIMIT_FILE_COUNT') {
      return res.status(400).json({
        success: false,
        error: 'Jumlah file melebihi batas maksimal.'
      });
    }
    return res.status(400).json({ success: false, error: err.message });
  }

  if (err && err.message && (err.message.includes('Tipe file') || err.message.includes('Ekstensi file'))) {
    return res.status(400).json({ success: false, error: err.message });
  }

  next(err);
}
