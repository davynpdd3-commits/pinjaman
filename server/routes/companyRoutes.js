import express from 'express';
import { db } from '../db.js';
import { authenticateToken, requireRoles } from '../auth.js';
import { auditFromReq } from '../audit.js';
import { createUploader, validateUploadedMagicBytes, handleUploadError } from '../middleware/upload-validator.js';
import { encryptSecret, resolveWhatsAppConfig } from '../secrets.js';

const upload = createUploader('logo');

function sanitizeCompanyResponse(settings) {
  const responseData = { ...settings };
  const waCfg = resolveWhatsAppConfig(settings);
  // wa_api_token is write-only — never expose it in any HTTP response
  delete responseData.wa_api_token;
  responseData.wa_api_token_configured = Boolean(waCfg.token);
  responseData.wa_api_token_source = waCfg.tokenSource;
  if (process.env.WA_API_PROVIDER) {
    responseData.wa_api_provider_env_override = process.env.WA_API_PROVIDER;
  }
  return responseData;
}

function redactAuditCompany(record) {
  if (!record) return record;
  const copy = { ...record };
  if ('wa_api_token' in copy) {
    copy.wa_api_token = copy.wa_api_token ? '[REDACTED]' : '';
  }
  return copy;
}

export const companyRouter = express.Router();

companyRouter.get('/', (req, res) => {
  const settings = db.prepare('SELECT * FROM company_settings WHERE id = 1').get();
  return res.json({ success: true, company: sanitizeCompanyResponse(settings) });
});

companyRouter.put('/', authenticateToken, requireRoles('ADMIN'), (req, res) => {
  const current = db.prepare('SELECT * FROM company_settings WHERE id = 1').get();
  const fields = [
    'company_name', 'slogan', 'logo_url', 'address', 'phone', 'whatsapp',
    'email', 'primary_color', 'accent_color', 'currency_symbol',
    'default_interest_rate', 'default_penalty_rate', 'default_grace_days',
    'footer_receipt_note', 'wa_api_provider', 'wa_api_endpoint', 'wa_api_token',
    'wa_template_loan_created', 'wa_template_due_reminder', 'wa_template_overdue',
    'wa_template_payment_receipt'
  ];

  const updates = {};
  for (const f of fields) {
    if (f === 'wa_api_token') {
      if (req.body.clear_wa_api_token === true) {
        updates.wa_api_token = '';
      } else if (typeof req.body.wa_api_token === 'string' && req.body.wa_api_token.trim() !== '') {
        updates.wa_api_token = encryptSecret(req.body.wa_api_token.trim());
      } else {
        updates.wa_api_token = current.wa_api_token;
      }
      continue;
    }
    updates[f] = req.body[f] !== undefined ? req.body[f] : current[f];
  }

  db.prepare(`
    UPDATE company_settings SET
      company_name = ?, slogan = ?, logo_url = ?, address = ?, phone = ?, whatsapp = ?,
      email = ?, primary_color = ?, accent_color = ?, currency_symbol = ?,
      default_interest_rate = ?, default_penalty_rate = ?, default_grace_days = ?,
      footer_receipt_note = ?, wa_api_provider = ?, wa_api_endpoint = ?, wa_api_token = ?,
      wa_template_loan_created = ?, wa_template_due_reminder = ?, wa_template_overdue = ?,
      wa_template_payment_receipt = ?, updated_at = CURRENT_TIMESTAMP
    WHERE id = 1
  `).run(
    updates.company_name, updates.slogan, updates.logo_url, updates.address, updates.phone, updates.whatsapp,
    updates.email, updates.primary_color, updates.accent_color, updates.currency_symbol,
    Number(updates.default_interest_rate), Number(updates.default_penalty_rate), Number(updates.default_grace_days),
    updates.footer_receipt_note, updates.wa_api_provider, updates.wa_api_endpoint, updates.wa_api_token,
    updates.wa_template_loan_created, updates.wa_template_due_reminder, updates.wa_template_overdue,
    updates.wa_template_payment_receipt
  );

  auditFromReq(
    req,
    'SETTINGS_CHANGE',
    'SYSTEM',
    '1',
    'ADMIN memperbarui identitas dan pengaturan perusahaan.',
    redactAuditCompany(current),
    redactAuditCompany(updates)
  );

  const updated = db.prepare('SELECT * FROM company_settings WHERE id = 1').get();
  return res.json({ success: true, company: sanitizeCompanyResponse(updated), message: 'Identitas perusahaan berhasil diperbarui.' });
});

companyRouter.post(
  '/logo',
  authenticateToken,
  requireRoles('ADMIN'),
  upload.single('logo'),
  validateUploadedMagicBytes,
  handleUploadError,
  (req, res) => {
    if (!req.file) {
      return res.status(400).json({ success: false, error: 'Tidak ada berkas logo yang diunggah.' });
    }

    const logoUrl = `/uploads/${req.file.filename}`;
    db.prepare('UPDATE company_settings SET logo_url = ?, updated_at = CURRENT_TIMESTAMP WHERE id = 1').run(logoUrl);

    auditFromReq(req, 'SETTINGS_CHANGE', 'SYSTEM', '1', `ADMIN mengunggah logo baru: ${req.file.filename}`);
    return res.json({ success: true, logo_url: logoUrl, message: 'Logo berhasil diperbarui.' });
  }
);
