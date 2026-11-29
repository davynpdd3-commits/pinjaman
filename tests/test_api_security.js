/**
 * ISOLATED HTTP API, RBAC, SECURITY, WHATSAPP & CONCURRENCY TESTS
 * ==============================================================
 * Sets PINJAMAN_DB_PATH to an isolated temp directory BEFORE importing server
 * so `data/pinjaman.sqlite` is NEVER modified by automated tests.
 * Dispatches HTTP requests directly through Express app pipeline via in-memory
 * IncomingMessage/ServerResponse streams (works inside sandbox without TCP sockets).
 */

import fs from 'fs';
import os from 'os';
import path from 'path';
import http from 'node:http';
import { PassThrough, Readable } from 'node:stream';
import assert from 'node:assert/strict';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pinjaman-api-test-'));
process.env.PINJAMAN_DB_PATH = path.join(tmpDir, 'api_test.sqlite');
process.env.PINJAMAN_BACKUPS_DIR = path.join(tmpDir, 'backups');
process.env.PINJAMAN_NO_LISTEN = '1';
process.env.JWT_SECRET = 'test-only-super-secret-jwt-key-2026';

const { app } = await import('../server/index.js');
const { resetRateLimits } = await import('../server/middleware/rate-limiter.js');
const { resetLoginAttempts } = await import('../server/routes/authRoutes.js');
const { db, closeDatabase } = await import('../server/db.js');

let passed = 0;
let failed = 0;
const createdUploadFiles = [];

async function test(name, fn) {
  try {
    await fn();
    console.log(`[PASS] ${name}`);
    passed++;
  } catch (err) {
    console.error(`[FAIL] ${name}`);
    console.error(`       ${err.message}`);
    failed++;
  }
}

/**
 * Invokes the full Express app pipeline (CORS, JSON, Multer, RateLimit, JWT Auth, Routes, Static)
 * using real Node HTTP IncomingMessage / ServerResponse streams.
 */
async function api(urlPath, { method = 'GET', token = null, body = null, headers = {} } = {}) {
  const reqHeaders = {};
  for (const [k, v] of Object.entries(headers)) {
    reqHeaders[k.toLowerCase()] = String(v);
  }
  if (token) reqHeaders['authorization'] = `Bearer ${token}`;

  let rawBodyBuffer = Buffer.alloc(0);
  if (body instanceof FormData) {
    const webReq = new Request('http://localhost' + urlPath, { method, body });
    reqHeaders['content-type'] = webReq.headers.get('content-type');
    rawBodyBuffer = Buffer.from(await webReq.arrayBuffer());
    reqHeaders['content-length'] = String(rawBodyBuffer.length);
  } else if (body !== null && body !== undefined) {
    if (!reqHeaders['content-type']) reqHeaders['content-type'] = 'application/json';
    rawBodyBuffer = Buffer.from(JSON.stringify(body), 'utf8');
    reqHeaders['content-length'] = String(rawBodyBuffer.length);
  }

  return new Promise((resolve, reject) => {
    const socket = new PassThrough();
    socket.remoteAddress = '127.0.0.1';
    socket.destroyed = false;

    const req = new http.IncomingMessage(socket);
    req.url = urlPath;
    req.method = method;
    req.headers = reqHeaders;
    if (rawBodyBuffer.length > 0) {
      req.push(rawBodyBuffer);
    }
    req.push(null);

    const res = new http.ServerResponse(req);
    const chunks = [];
    let ended = false;

    res.assignSocket(socket);
    const origWrite = res.write.bind(res);
    const origEnd = res.end.bind(res);

    res.write = (chunk, encoding, cb) => {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), typeof encoding === 'string' ? encoding : 'utf8'));
      if (typeof encoding === 'function') encoding();
      else if (typeof cb === 'function') cb();
      return true;
    };

    res.end = (chunk, encoding, cb) => {
      if (chunk && typeof chunk !== 'function') {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), typeof encoding === 'string' ? encoding : 'utf8'));
      }
      if (!ended) {
        ended = true;
        const fullBuf = Buffer.concat(chunks);
        // Strip HTTP status/headers if ServerResponse prepended wire headers onto socket, wait: overriding res.write bypasses socket wire framing cleanly; check if header leaked in first chunk
        let text = fullBuf.toString('utf8');
        if (text.startsWith('HTTP/1.1 ')) {
          const splitIdx = text.indexOf('\r\n\r\n');
          if (splitIdx !== -1) text = text.slice(splitIdx + 4);
        }
        let json = null;
        try { json = JSON.parse(text); } catch {}
        resolve({ status: res.statusCode, headers: res.getHeaders(), json, text, buffer: fullBuf });
      }
      if (typeof chunk === 'function') chunk();
      else if (typeof encoding === 'function') encoding();
      else if (typeof cb === 'function') cb();
      return res;
    };

    app(req, res, (err) => {
      if (err) reject(err);
      else if (!ended) res.end();
    });
  });
}

console.log('=================================================================');
console.log('   ISOLATED HTTP API, RBAC, UPLOAD SECURITY & CONCURRENCY SUITE  ');
console.log('=================================================================\n');

try {
  const tokens = {};
  await test('Login all 4 roles via HTTP API', async () => {
    for (const [u, p] of [['owner', 'owner123'], ['admin', 'admin123'], ['kasir', 'kasir123'], ['staff', 'staff123']]) {
      const r = await api('/api/auth/login', { method: 'POST', body: { username: u, password: p } });
      assert.equal(r.status, 200, `Login ${u} failed: ${r.text}`);
      assert.ok(r.json?.token);
      tokens[u] = r.json.token;
    }
  });

  await test('Financial Config RBAC: Admin (Owner) edits, Operasional read-only', async () => {
    const rAdminGet = await api('/api/financial/config', { token: tokens.admin });
    assert.equal(rAdminGet.status, 200);
    assert.equal(rAdminGet.json.can_edit, true);

    const rOwnerGet = await api('/api/financial/config', { token: tokens.owner });
    assert.equal(rOwnerGet.status, 200);
    assert.equal(rOwnerGet.json.can_edit, true);

    const rKasirGet = await api('/api/financial/config', { token: tokens.kasir });
    assert.equal(rKasirGet.status, 200);
    assert.equal(rKasirGet.json.can_edit, false);

    const rStaffGet = await api('/api/financial/config', { token: tokens.staff });
    assert.equal(rStaffGet.status, 200);
    assert.equal(rStaffGet.json.can_edit, false);

    for (const role of ['kasir', 'staff']) {
      const deny = await api('/api/financial/config', {
        method: 'PUT',
        token: tokens[role],
        body: { penalty_amount: 50000 }
      });
      assert.equal(deny.status, 403, `${role} should receive 403 on PUT /api/financial/config`);
    }

    const bad = await api('/api/financial/config', {
      method: 'PUT',
      token: tokens.owner,
      body: { penalty_amount: -1000 }
    });
    assert.equal(bad.status, 400);

    const ok = await api('/api/financial/config', {
      method: 'PUT',
      token: tokens.owner,
      body: {
        default_interest_mode: 'PERCENTAGE',
        default_interest_period: 'WEEKLY',
        penalty_amount: 15000,
        change_note: 'Uji perubahan aturan via API'
      }
    });
    assert.equal(ok.status, 200);
    assert.equal(ok.json.active.version, 2);

    const hist = await api('/api/financial/config/history', { token: tokens.admin });
    assert.equal(hist.status, 200);
    assert.equal(hist.json.history.length, 2);
  });

  await test('End-to-End API Transaction, Idempotent Double-Submit Protection & Reversal', async () => {
    const custRes = await api('/api/customers', {
      method: 'POST',
      token: tokens.staff,
      body: {
        nik: '3171000000000099',
        full_name: 'Ahmad Uji API',
        phone: '081355556666',
        address: 'Jl. Gatot Subroto Jakarta'
      }
    });
    assert.equal(custRes.status, 200);
    const custId = custRes.json.customer_id;

    const colRes = await api('/api/collaterals', {
      method: 'POST',
      token: tokens.staff,
      body: {
        customer_id: custId,
        type: 'EMAS_PERHIASAN',
        name: 'Antam 10g',
        appraised_value: 12000000,
        max_loan_limit: 9000000
      }
    });
    assert.equal(colRes.status, 200);
    const colId = colRes.json.collateral_id;

    const trxRes = await api('/api/transactions', {
      method: 'POST',
      token: tokens.admin,
      body: {
        trx_type: 'GADAI',
        customer_id: custId,
        collateral_id: colId,
        principal_amount: 4000000,
        interest_mode: 'FLAT',
        interest_period: 'MONTHLY',
        interest_rate_percent: 2.5,
        tenor_days: 30,
        admin_fee: 25000,
        start_date: '2026-11-20'
      }
    });
    assert.equal(trxRes.status, 200);
    const trxId = trxRes.json.transaction_id;

    const idemp = 'http-pay-concurrent-001';
    const [p1, p2] = await Promise.all([
      api('/api/payments', {
        method: 'POST',
        token: tokens.kasir,
        headers: { 'Idempotency-Key': idemp },
        body: { transaction_id: trxId, payment_type: 'CICILAN_POKOK', total_amount: 500000 }
      }),
      api('/api/payments', {
        method: 'POST',
        token: tokens.kasir,
        headers: { 'Idempotency-Key': idemp },
        body: { transaction_id: trxId, payment_type: 'CICILAN_POKOK', total_amount: 500000 }
      })
    ]);
    assert.equal(p1.status, 200);
    assert.equal(p2.status, 200);
    assert.equal(p1.json.receipt_number, p2.json.receipt_number);
    assert.ok(p1.json.duplicate || p2.json.duplicate, 'One of concurrent requests must be flagged duplicate');

    const payCount = db.prepare('SELECT COUNT(*) as c FROM payments WHERE transaction_id = ?').get(trxId).c;
    assert.equal(payCount, 1);

    const revDeny = await api(`/api/payments/${p1.json.payment_id}/reverse`, {
      method: 'POST',
      token: tokens.kasir,
      body: { reason: 'Coba kasir' }
    });
    assert.equal(revDeny.status, 403);

    const revOk = await api(`/api/payments/${p1.json.payment_id}/reverse`, {
      method: 'POST',
      token: tokens.owner,
      body: { reason: 'Salah ketik kasir' }
    });
    assert.equal(revOk.status, 200);

    const aucDirectDeny = await api(`/api/collaterals/${colId}/auction`, {
      method: 'POST',
      token: tokens.kasir,
      body: { auction_proceeds: 10000000, buyer_name: 'Toko X' }
    });
    assert.equal(aucDirectDeny.status, 403);

    const aucReq = await api(`/api/collaterals/${colId}/auction-request`, {
      method: 'POST',
      token: tokens.kasir,
      body: { reason: 'Nasabah menunggak melampaui batas kontrak' }
    });
    assert.equal(aucReq.status, 200);
  });

  await test('Upload Validation rejects spoofed executable and protects /uploads with JWT', async () => {
    const spoofForm = new FormData();
    spoofForm.append('nik', '3171000000000055');
    spoofForm.append('full_name', 'Spoof Test');
    spoofForm.append('phone', '0811111111');
    spoofForm.append('address', 'Jakarta');
    spoofForm.append('ktp_photo', new Blob(['<script>alert(1)</script>'], { type: 'image/jpeg' }), 'fake.jpg');

    const spoofRes = await api('/api/customers', { method: 'POST', token: tokens.staff, body: spoofForm });
    assert.equal(spoofRes.status, 400);

    const validPngBytes = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
      0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52
    ]);
    const okForm = new FormData();
    okForm.append('nik', '3171000000000056');
    okForm.append('full_name', 'Valid Upload Customer');
    okForm.append('phone', '08122223333');
    okForm.append('address', 'Bandung');
    okForm.append('ktp_photo', new Blob([validPngBytes], { type: 'image/png' }), 'ktp.png');

    const okRes = await api('/api/customers', { method: 'POST', token: tokens.staff, body: okForm });
    assert.equal(okRes.status, 200);
    const cust = await api(`/api/customers/${okRes.json.customer_id}`, { token: tokens.owner });
    const ktpUrl = cust.json.customer.ktp_photo_path;
    assert.ok(ktpUrl);
    createdUploadFiles.push(path.resolve('.' + ktpUrl));

    const unauthRes = await api(ktpUrl);
    assert.equal(unauthRes.status, 401);

    const authRes = await api(`${ktpUrl}?token=${encodeURIComponent(tokens.owner)}`);
    assert.equal(authRes.status, 200);

    // Path traversal attempts must be blocked even with a valid token
    const trav1 = await api(`/uploads/%2e%2e/data/pinjaman.sqlite?token=${encodeURIComponent(tokens.owner)}`);
    assert.equal(trav1.status, 403);
    const trav2 = await api(`/uploads/subdir/secret.png?token=${encodeURIComponent(tokens.owner)}`);
    assert.equal(trav2.status, 403);
  });

  await test('WhatsApp token encrypted at rest, never exposed via GET/PUT/audit, env var supported', async () => {
    const rawSecret = 'super-secret-wa-token-xyz-987';
    const putRes = await api('/api/company', {
      method: 'PUT',
      token: tokens.owner,
      body: {
        wa_api_provider: 'fonnte',
        wa_api_endpoint: 'https://mock-gateway.local/send',
        wa_api_token: rawSecret
      }
    });
    assert.equal(putRes.status, 200);
    assert.equal(putRes.json.company.wa_api_token, undefined, 'PUT /api/company must never return wa_api_token');
    assert.equal(putRes.json.company.wa_api_token_configured, true);
    assert.equal(putRes.json.company.wa_api_token_source, 'ENCRYPTED_STORE');
    assert.ok(!putRes.text.includes(rawSecret), 'PUT response body must not contain raw token');

    // Stored DB value must be encrypted (not plaintext)
    const dbRow = db.prepare('SELECT wa_api_token FROM company_settings WHERE id = 1').get();
    assert.ok(dbRow.wa_api_token.startsWith('enc:v1:'), 'Token in SQLite must be AES-GCM encrypted');
    assert.ok(!dbRow.wa_api_token.includes(rawSecret), 'DB must not store plaintext token');

    // Neither unauthenticated nor authenticated GET /api/company may expose wa_api_token
    for (const tok of [null, tokens.owner, tokens.admin]) {
      const getRes = await api('/api/company', { token: tok });
      assert.equal(getRes.status, 200);
      assert.equal(getRes.json.company.wa_api_token, undefined);
      assert.equal(getRes.json.company.wa_api_token_configured, true);
      assert.ok(!getRes.text.includes(rawSecret), 'GET /api/company must never leak raw token');
    }

    // Audit log must redact wa_api_token
    const auditRes = await api('/api/audit', { token: tokens.owner });
    assert.equal(auditRes.status, 200);
    assert.ok(!auditRes.text.includes(rawSecret), 'Audit logs must never leak raw WA token');

    // Reset back to direct mode & empty token for subsequent tests without wiping assertions
    const resetRes = await api('/api/company', {
      method: 'PUT',
      token: tokens.owner,
      body: { wa_api_provider: 'direct', wa_api_endpoint: '', clear_wa_api_token: true }
    });
    assert.equal(resetRes.status, 200);
    assert.equal(resetRes.json.company.wa_api_token_configured, false);
  });

  await test('Notification queue retries with mocked gateway (no real WA requests) & env var token', async () => {
    const origFetch = globalThis.fetch;
    const origEnvToken = process.env.WA_API_TOKEN;
    const origEnvProv = process.env.WA_API_PROVIDER;
    const origEnvEndp = process.env.WA_API_ENDPOINT;

    let callCount = 0;
    let seenAuthHeader = null;
    try {
      process.env.WA_API_PROVIDER = 'fonnte';
      process.env.WA_API_ENDPOINT = 'https://mock-wa.local/send';
      process.env.WA_API_TOKEN = 'env-wa-secret-token-456';

      // Verify GET /api/company reflects ENV token source without exposing secret
      const envCheck = await api('/api/company', { token: tokens.owner });
      assert.equal(envCheck.json.company.wa_api_token_source, 'ENV');
      assert.ok(!envCheck.text.includes('env-wa-secret-token-456'));

      // 1st call fails (502), 2nd call (retry) succeeds (200)
      globalThis.fetch = async (url, init) => {
        callCount++;
        seenAuthHeader = init?.headers?.Authorization;
        if (callCount === 1) {
          return new Response(JSON.stringify({ error: 'Upstream timeout', echoed: 'env-wa-secret-token-456' }), { status: 502 });
        }
        return new Response(JSON.stringify({ id: 'mock-msg-ok' }), { status: 200 });
      };

      const sendFail = await api('/api/wa/send', {
        method: 'POST',
        token: tokens.admin,
        body: { phone: '081277779999', message: 'Uji retry antrean', idempotency_key: 'wa-retry-test-1' }
      });
      assert.equal(sendFail.status, 200);
      assert.equal(sendFail.json.status, 'FAILED');
      assert.equal(seenAuthHeader, 'env-wa-secret-token-456');

      // Ensure echoed secret was redacted in DB notification_queue.api_response
      const failedRow = db.prepare('SELECT * FROM notification_queue WHERE id = ?').get(sendFail.json.queueId);
      assert.ok(!String(failedRow.api_response).includes('env-wa-secret-token-456'), 'Token must be redacted in api_response');

      // Retry immediately while next_retry_at IS NULL -> should succeed via mocked fetch
      const retryRes = await api('/api/wa/retry', { method: 'POST', token: tokens.owner });
      assert.equal(retryRes.status, 200);
      assert.equal(retryRes.json.retried, 1);
      assert.equal(retryRes.json.succeeded, 1);

      const sentRow = db.prepare('SELECT * FROM notification_queue WHERE id = ?').get(sendFail.json.queueId);
      assert.equal(sentRow.status, 'SENT');
      assert.equal(sentRow.retry_count, 1);
      assert.equal(sentRow.next_retry_at, null);
    } finally {
      globalThis.fetch = origFetch;
      if (origEnvToken === undefined) delete process.env.WA_API_TOKEN; else process.env.WA_API_TOKEN = origEnvToken;
      if (origEnvProv === undefined) delete process.env.WA_API_PROVIDER; else process.env.WA_API_PROVIDER = origEnvProv;
      if (origEnvEndp === undefined) delete process.env.WA_API_ENDPOINT; else process.env.WA_API_ENDPOINT = origEnvEndp;
    }
  });

  await test('Login.jsx exposes zero default credentials or demo passwords in frontend source', () => {
    const loginSrc = fs.readFileSync(path.resolve('src/pages/Login.jsx'), 'utf8');
    for (const leaked of ['owner123', 'admin123', 'kasir123', 'staff123', 'setDemoRole']) {
      assert.ok(!loginSrc.includes(leaked), `Login.jsx must not contain '${leaked}'`);
    }
  });

  await test('WhatsApp Notification Queue reports honest status & prevents duplicate sends', async () => {
    const wa1 = await api('/api/wa/send', {
      method: 'POST',
      token: tokens.admin,
      body: {
        phone: '081299998888',
        message: 'Tes pengingat jujur',
        idempotency_key: 'wa-test-once-1'
      }
    });
    assert.equal(wa1.status, 200);
    assert.equal(wa1.json.delivered, false);
    assert.equal(wa1.json.deliveryMethod, 'LINK');
    assert.equal(wa1.json.status, 'PENDING');

    const waDup = await api('/api/wa/send', {
      method: 'POST',
      token: tokens.admin,
      body: {
        phone: '081299998888',
        message: 'Tes pengingat jujur',
        idempotency_key: 'wa-test-once-1'
      }
    });
    assert.equal(waDup.json.duplicate, true);
  });

  await test('Account lockout triggers after repeated failed login attempts', async () => {
    resetLoginAttempts();
    resetRateLimits();
    for (let i = 0; i < 5; i++) {
      const badLogin = await api('/api/auth/login', {
        method: 'POST',
        body: { username: 'kasir', password: 'wrongpassword' }
      });
      assert.equal(badLogin.status, 401);
    }
    const locked = await api('/api/auth/login', {
      method: 'POST',
      body: { username: 'kasir', password: 'kasir123' }
    });
    assert.equal(locked.status, 429);
  });
} finally {
  for (const f of createdUploadFiles) {
    try { if (fs.existsSync(f)) fs.unlinkSync(f); } catch {}
  }
  closeDatabase();
  fs.rmSync(tmpDir, { recursive: true, force: true });
}

console.log('\n=================================================================');
console.log(`API & SECURITY TEST SUMMARY: ${passed} PASSED, ${failed} FAILED`);
console.log('=================================================================\n');

if (failed > 0) process.exit(1);
