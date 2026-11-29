/**
 * NOTIFICATION SERVICE
 * ====================
 * Provider-independent WhatsApp notification service supporting:
 * - Official Meta WhatsApp Business Cloud API
 * - Local Indonesian gateways (Fonnte, Wablas, WAHA)
 * - Direct wa.me manual links (explicitly marked PENDING/LINK, never falsely "sent")
 * Includes queue, retry mechanism, delivery logs, duplicate prevention,
 * customer consent enforcement, and attachment references.
 */

import { db } from '../db.js';
import { resolveWhatsAppConfig, redactSecret } from '../secrets.js';

export function formatPhoneNumber(phone) {
  if (!phone) return '';
  let cleaned = String(phone).replace(/[^0-9]/g, '');
  if (cleaned.startsWith('0')) {
    cleaned = '62' + cleaned.slice(1);
  } else if (cleaned.startsWith('8')) {
    cleaned = '62' + cleaned;
  }
  return cleaned;
}

export function replacePlaceholders(template, variables) {
  let result = String(template || '');
  for (const [key, value] of Object.entries(variables || {})) {
    result = result.replace(new RegExp(`{{${key}}}`, 'g'), value ?? '');
  }
  return result;
}

export function generateDirectWALink(phone, message) {
  const formattedPhone = formatPhoneNumber(phone);
  return `https://wa.me/${formattedPhone}?text=${encodeURIComponent(message)}`;
}

async function dispatchToProvider({ waConfig, formattedPhone, message, attachmentUrl = null }) {
  const { provider, endpoint, token } = waConfig;

  if (provider === 'official') {
    // Meta WhatsApp Business Cloud API v19+ format
    const headers = {
      'Content-Type': 'application/json',
      'Authorization': token.startsWith('Bearer ')
        ? token
        : `Bearer ${token}`
    };

    const payload = attachmentUrl
      ? {
          messaging_product: 'whatsapp',
          to: formattedPhone,
          type: 'document',
          document: {
            link: attachmentUrl,
            caption: message
          }
        }
      : {
          messaging_product: 'whatsapp',
          to: formattedPhone,
          type: 'text',
          text: { body: message }
        };

    const response = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload)
    });
    const data = await response.json().catch(() => ({}));
    return { ok: response.ok, status: response.status, data };
  }

  // Generic gateway (Fonnte / Wablas / WAHA)
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': token
    },
    body: JSON.stringify({
      target: formattedPhone,
      phone: formattedPhone,
      to: formattedPhone,
      message,
      ...(attachmentUrl ? { url: attachmentUrl, file: attachmentUrl } : {})
    })
  });
  const data = await response.json().catch(() => ({}));
  return { ok: response.ok, status: response.status, data };
}

export async function queueNotification({
  phone,
  customerId = null,
  message = null,
  templateType = null,
  variables = {},
  attachmentPath = null,
  attachmentUrl = null,
  referenceType = null,
  referenceId = null,
  idempotencyKey = null,
  userId = null,
  targetDb = db
}) {
  const activeDb = targetDb || db;
  const settings = activeDb.prepare('SELECT * FROM company_settings WHERE id = 1').get();
  const formattedPhone = formatPhoneNumber(phone);

  // Check customer WhatsApp consent if customerId available
  if (customerId) {
    const cust = activeDb.prepare('SELECT wa_consent FROM customers WHERE id = ?').get(customerId);
    if (cust && cust.wa_consent === 0) {
      return {
        success: true,
        delivered: false,
        deliveryMethod: 'SKIPPED_NO_CONSENT',
        status: 'SKIPPED',
        message: null,
        directLink: null,
        statusMessage: 'Notifikasi dilewati karena nasabah belum memberikan izin WhatsApp.'
      };
    }
  }

  let finalMessage = message;
  if (!finalMessage && templateType && settings[`wa_template_${templateType}`]) {
    finalMessage = replacePlaceholders(settings[`wa_template_${templateType}`], {
      perusahaan: settings.company_name,
      kontak: settings.phone || settings.whatsapp,
      ...variables
    });
  }

  if (!finalMessage) {
    return { success: false, error: 'Pesan atau template tidak tersedia.' };
  }

  // Duplicate prevention
  if (idempotencyKey) {
    const existing = activeDb.prepare(
      'SELECT id, status, delivery_method, message FROM notification_queue WHERE idempotency_key = ?'
    ).get(idempotencyKey);

    if (existing) {
      return {
        success: true,
        duplicate: true,
        delivered: existing.status === 'SENT',
        deliveryMethod: 'SKIPPED_DUPLICATE',
        status: existing.status,
        message: existing.message,
        directLink: generateDirectWALink(phone, existing.message),
        queueId: existing.id,
        statusMessage: 'Notifikasi duplikat dicegah (sudah pernah diproses).'
      };
    }
  }

  const directLink = generateDirectWALink(phone, finalMessage);
  const waConfig = resolveWhatsAppConfig(settings);
  const useApi = waConfig.provider !== 'direct' &&
    Boolean(waConfig.endpoint) &&
    Boolean(waConfig.token);

  let deliveryMethod = 'LINK';
  let status = 'PENDING';
  let apiResponse = null;
  let errorMessage = null;
  let sentAt = null;

  if (useApi) {
    try {
      const apiRes = await dispatchToProvider({
        waConfig,
        formattedPhone,
        message: finalMessage,
        attachmentUrl
      });
      apiResponse = redactSecret(JSON.stringify(apiRes.data), waConfig.token);

      if (apiRes.ok) {
        deliveryMethod = 'API';
        status = 'SENT';
        sentAt = new Date().toISOString();
      } else {
        deliveryMethod = 'API_FAILED';
        status = 'FAILED';
        errorMessage = `Gateway HTTP ${apiRes.status}`;
      }
    } catch (err) {
      deliveryMethod = 'API_FAILED';
      status = 'FAILED';
      errorMessage = redactSecret(err.message, waConfig.token);
    }
  }

  const res = activeDb.prepare(`
    INSERT INTO notification_queue (
      phone, message, template_type, delivery_method, status, provider,
      api_response, error_message, attachment_path, reference_type, reference_id,
      idempotency_key, sent_at, created_by
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    formattedPhone, finalMessage, templateType, deliveryMethod, status,
    waConfig.provider || 'direct', apiResponse, errorMessage,
    attachmentPath || null, referenceType, referenceId ? String(referenceId) : null,
    idempotencyKey || null, sentAt, userId
  );

  return {
    success: true,
    delivered: status === 'SENT',
    deliveryMethod,
    status,
    provider: waConfig.provider || 'direct',
    directLink,
    message: finalMessage,
    queueId: Number(res.lastInsertRowid),
    statusMessage: status === 'SENT'
      ? `Pesan WhatsApp berhasil dikirim otomatis via ${waConfig.provider}.`
      : status === 'FAILED'
      ? `Gagal mengirim via API (${errorMessage}). Gunakan tautan manual wa.me atau jalankan retry.`
      : 'Tautan WhatsApp manual (wa.me) disiapkan — pesan belum terkirim otomatis sampai dibuka kasir/admin.'
  };
}

export async function retryFailedNotifications(targetDb = db) {
  const activeDb = targetDb || db;
  const settings = activeDb.prepare('SELECT * FROM company_settings WHERE id = 1').get();
  const waConfig = resolveWhatsAppConfig(settings);
  if (waConfig.provider === 'direct' || !waConfig.endpoint || !waConfig.token) {
    return { retried: 0, succeeded: 0, message: 'Provider API belum dikonfigurasi.' };
  }

  const failedRows = activeDb.prepare(`
    SELECT * FROM notification_queue
    WHERE status = 'FAILED'
      AND COALESCE(retry_count, 0) < COALESCE(max_retries, 3)
      AND (next_retry_at IS NULL OR next_retry_at <= CURRENT_TIMESTAMP)
    ORDER BY id ASC LIMIT 20
  `).all();

  let succeeded = 0;
  for (const row of failedRows) {
    try {
      const apiRes = await dispatchToProvider({
        waConfig,
        formattedPhone: row.phone,
        message: row.message
      });
      const safeApiResponse = redactSecret(JSON.stringify(apiRes.data), waConfig.token);

      if (apiRes.ok) {
        activeDb.prepare(`
          UPDATE notification_queue
          SET status = 'SENT', delivery_method = 'API', retry_count = COALESCE(retry_count, 0) + 1,
              api_response = ?, error_message = NULL, sent_at = CURRENT_TIMESTAMP,
              next_retry_at = NULL
          WHERE id = ?
        `).run(safeApiResponse, row.id);
        succeeded++;
      } else {
        // Exponential back-off: 2^retry_count minutes capped at 60 min
        activeDb.prepare(`
          UPDATE notification_queue
          SET retry_count = COALESCE(retry_count, 0) + 1, error_message = ?, api_response = ?,
              next_retry_at = datetime('now', '+' || MIN(CAST(POWER(2, COALESCE(retry_count, 0)) AS INTEGER), 60) || ' minutes')
          WHERE id = ?
        `).run(`HTTP ${apiRes.status}`, safeApiResponse, row.id);
      }
    } catch (err) {
      activeDb.prepare(`
        UPDATE notification_queue
        SET retry_count = COALESCE(retry_count, 0) + 1, error_message = ?,
            next_retry_at = datetime('now', '+' || MIN(CAST(POWER(2, COALESCE(retry_count, 0)) AS INTEGER), 60) || ' minutes')
        WHERE id = ?
      `).run(redactSecret(err.message, waConfig.token), row.id);
    }
  }

  return { retried: failedRows.length, succeeded };
}

export function listNotificationLogs(limit = 100, targetDb = db) {
  const activeDb = targetDb || db;
  return activeDb.prepare(`
    SELECT * FROM notification_queue
    ORDER BY id DESC LIMIT ?
  `).all(limit);
}
