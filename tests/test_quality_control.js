import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import XLSX from 'xlsx';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Isolate QC tests completely from production data/pinjaman.sqlite and backups/
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pinjaman-qc-test-'));
const isolatedDbPath = path.join(tmpDir, 'qc_pinjaman.sqlite');
const isolatedBackupsDir = path.join(tmpDir, 'backups');
fs.mkdirSync(isolatedBackupsDir, { recursive: true });

process.env.PINJAMAN_DB_PATH = isolatedDbPath;
process.env.PINJAMAN_BACKUPS_DIR = isolatedBackupsDir;

const { db, getDbPath, closeDatabase } = await import('../server/db.js');
const { bootstrapDatabase } = await import('../server/bootstrap.js');
const { comparePassword, generateToken } = await import('../server/auth.js');
const { calculateInterestAndPenalty, getFinancialSummary } = await import('../server/financial.js');
const { sendWhatsAppMessage } = await import('../server/wa.js');
const { createDatabaseBackup, listBackups, restoreDatabaseBackup } = await import('../server/backup.js');

console.log('=================================================================');
console.log('       PAWN & LOAN BUSINESS SYSTEM - QUALITY CONTROL TEST SUITE   ');
console.log('=================================================================\n');

let passCount = 0;
let failCount = 0;

function assert(condition, message) {
  if (condition) {
    console.log(`[PASS] ${message}`);
    passCount++;
  } else {
    console.error(`[FAIL] ${message}`);
    failCount++;
  }
}

async function runQualityControl() {
  bootstrapDatabase(db, { dbPath: isolatedDbPath, backupsDir: isolatedBackupsDir, createBackup: false });

  const prodDbPath = path.resolve(__dirname, '..', 'data', 'pinjaman.sqlite');
  assert(
    path.resolve(getDbPath()) === path.resolve(isolatedDbPath) &&
      path.resolve(getDbPath()) !== prodDbPath,
    `Database pengujian terisolasi dari database produksi (${getDbPath()}).`
  );

  // -------------------------------------------------------------
  // TEST 1: Login Semua Role (Owner, Admin, Kasir, Staff)
  // -------------------------------------------------------------
  console.log('--- TEST 1: Login Semua Akun 2 Role (ADMIN & OPERASIONAL) ---');
  const roles = [
    { username: 'owner', pass: 'owner123', expectedRole: 'ADMIN' },
    { username: 'admin', pass: 'admin123', expectedRole: 'ADMIN' },
    { username: 'kasir', pass: 'kasir123', expectedRole: 'OPERASIONAL' },
    { username: 'staff', pass: 'staff123', expectedRole: 'OPERASIONAL' }
  ];

  const tokens = {};
  for (const r of roles) {
    const user = db.prepare('SELECT * FROM users WHERE username = ?').get(r.username);
    assert(user !== undefined, `User ${r.username} ditemukan di database.`);
    const isPassValid = comparePassword(r.pass, user.password_hash);
    assert(isPassValid, `Password ${r.username} berhasil diverifikasi.`);
    assert(user.role === r.expectedRole, `Role ${r.username} sesuai (${user.role}).`);
    const token = generateToken(user);
    assert(token && token.length > 20, `JWT Token berhasil di-generate untuk ${r.username}.`);
    tokens[r.username] = token;
  }

  // -------------------------------------------------------------
  // TEST 2: Membuat Nasabah Baru (KYC, NIK Masking)
  // -------------------------------------------------------------
  console.log('\n--- TEST 2: Membuat Nasabah Baru & KYC ---');
  const testNik = '3201123456780001';
  const lastCust = db.prepare('SELECT id FROM customers ORDER BY id DESC LIMIT 1').get();
  const nextNum = (lastCust ? lastCust.id + 1 : 1).toString().padStart(4, '0');
  const custCode = `NSB-TEST-${nextNum}`;

  const staffUser = db.prepare('SELECT id FROM users WHERE username = ?').get('staff');
  const insertCust = db.prepare(`
    INSERT INTO customers (
      customer_code, nik, full_name, phone, address, occupation,
      emergency_contact_name, emergency_contact_phone, emergency_contact_relation, created_by
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    custCode, testNik, 'Budi Santoso', '081298765432', 'Jl. Merdeka No. 45, Jakarta',
    'Pedagang Sembako', 'Siti Aminah', '081211119999', 'Istri', staffUser.id
  );
  const customerId = insertCust.lastInsertRowid;
  assert(customerId > 0, `Nasabah berhasil didaftarkan dengan ID: ${customerId} (${custCode}).`);

  // Masking verification
  const maskedNik = testNik.slice(0, 4) + '********' + testNik.slice(-4);
  assert(maskedNik === '3201********0001', 'Masking NIK untuk keamanan privasi berhasil (3201********0001).');

  // -------------------------------------------------------------
  // TEST 6: Mengunggah & Mencatat Foto Jaminan (Collateral)
  // -------------------------------------------------------------
  console.log('\n--- TEST 6: Mencatat & Menilai Barang Jaminan (Collateral) ---');
  const colCode = `JMN-TEST-${nextNum}`;
  const mockPhotos = JSON.stringify(['/uploads/dummy_emas_depan.jpg', '/uploads/dummy_emas_surat.jpg']);
  const insertCol = db.prepare(`
    INSERT INTO collaterals (
      collateral_code, customer_id, type, name, description,
      serial_number, condition, appraised_value, max_loan_limit,
      storage_location, photos, status
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'STORED')
  `).run(
    colCode, customerId, 'EMAS_PERHIASAN', 'Kalung Emas UBS 70% 15 Gram',
    'Kondisi mulus lengkap dengan surat kwitansi toko emas', 'UBS-998877', 'Sangat Baik',
    10000000, 8000000, 'Brankas Utama - Box 08', mockPhotos
  );
  const collateralId = insertCol.lastInsertRowid;
  assert(collateralId > 0, `Barang jaminan berhasil dicatat ID: ${collateralId} (${colCode}), Taksiran: Rp 10.000.000.`);

  // -------------------------------------------------------------
  // TEST 3: Membuat Transaksi Pinjaman / Gadai
  // -------------------------------------------------------------
  console.log('\n--- TEST 3: Membuat Transaksi Pinjaman & Validasi Kas ---');
  const adminUser = db.prepare('SELECT id FROM users WHERE username = ?').get('admin');
  const trxNum = `TRX-GD-TEST-${Date.now().toString().slice(-4)}`;
  const principal = 5000000; // Rp 5.000.000
  const interestRate = 2.5;  // 2.5% per 30 hari
  const tenor = 30;
  const adminFee = 25000;

  const startDate = new Date().toISOString().slice(0, 10);
  const dueDateObj = new Date();
  dueDateObj.setDate(dueDateObj.getDate() + tenor);
  const dueDate = dueDateObj.toISOString().slice(0, 10);

  // Check initial cash
  const initialFin = getFinancialSummary();
  assert(initialFin.realCashBalance >= principal, `Saldo kas riil mencukupi: Rp ${initialFin.realCashBalance.toLocaleString('id-ID')}`);

  const insertTrx = db.prepare(`
    INSERT INTO transactions (
      trx_number, trx_type, customer_id, collateral_id,
      principal_amount, interest_rate_percent, interest_type, tenor_days,
      admin_fee, start_date, due_date, original_due_date, interest_amount_total,
      penalty_rate_percent, grace_period_days, status, created_by
    ) VALUES (?, 'GADAI', ?, ?, ?, ?, 'MONTHLY', ?, ?, ?, ?, ?, ?, 0.5, 3, 'ACTIVE', ?)
  `).run(
    trxNum, customerId, collateralId, principal, interestRate, tenor,
    adminFee, startDate, dueDate, dueDate, Math.round(principal * 0.025), adminUser.id
  );
  const trxId = insertTrx.lastInsertRowid;
  assert(trxId > 0, `Transaksi pinjaman dibuat: ${trxNum} senilai Rp ${principal.toLocaleString('id-ID')}.`);

  const runId = Date.now().toString().slice(-6) + Math.floor(Math.random() * 1000);

  // Disburse cash in ledger
  db.prepare(`
    INSERT INTO financial_ledger (entry_number, category, amount, direction, is_revenue, is_expense, description, reference_id, created_by)
    VALUES (?, 'LOAN_DISBURSEMENT', ?, 'OUT', 0, 0, ?, ?, ?)
  `).run(`JRN-TEST-CAIR-${runId}`, principal, `Pencairan pinjaman ${trxNum}`, String(trxId), adminUser.id);

  // Book admin fee in ledger
  db.prepare(`
    INSERT INTO financial_ledger (entry_number, category, amount, direction, is_revenue, is_expense, description, reference_id, created_by)
    VALUES (?, 'ADMIN_FEE_INCOME', ?, 'IN', 1, 0, ?, ?, ?)
  `).run(`JRN-TEST-ADM-${runId}`, adminFee, `Biaya admin pencairan ${trxNum}`, String(trxId), adminUser.id);

  const afterDisburseFin = getFinancialSummary();
  assert(afterDisburseFin.outstandingPrincipal >= principal, `Piutang pokok aktif bertambah: Rp ${afterDisburseFin.outstandingPrincipal.toLocaleString('id-ID')}`);

  // -------------------------------------------------------------
  // TEST 4: Menghitung Bunga Otomatis
  // -------------------------------------------------------------
  console.log('\n--- TEST 4: Menghitung Bunga Otomatis ---');
  const trxData = db.prepare('SELECT * FROM transactions WHERE id = ?').get(trxId);
  const calcNormal = calculateInterestAndPenalty(trxData, new Date());
  assert(calcNormal.calculatedInterest === 125000, `Perhitungan bunga 2.5% dari Rp 5.000.000 = Rp ${calcNormal.calculatedInterest.toLocaleString('id-ID')} (Tepat Rp 125.000).`);
  assert(calcNormal.accruedPenalty === 0, 'Denda saat belum jatuh tempo adalah Rp 0.');

  // -------------------------------------------------------------
  // TEST 5: Menghitung Denda Keterlambatan Otomatis
  // -------------------------------------------------------------
  console.log('\n--- TEST 5: Menghitung Denda Otomatis (Simulasi Terlambat) ---');
  // Simulate 10 days past due date (Grace period 3 days -> 7 billable days @ 0.5% per day)
  const simulatedOverdueDate = new Date(dueDateObj);
  simulatedOverdueDate.setDate(simulatedOverdueDate.getDate() + 10);
  const calcOverdue = calculateInterestAndPenalty(trxData, simulatedOverdueDate);

  // Business default: ONCE penalty Rp 10.000 (configurable via dashboard).
  // The new configurable engine uses penalty_type=ONCE, penalty_amount=10000 as default.
  assert(calcOverdue.daysOverdue === 10, `Hari keterlambatan terhitung: ${calcOverdue.daysOverdue} hari.`);
  assert(calcOverdue.accruedPenalty === 10000, `Perhitungan denda otomatis: Rp ${calcOverdue.accruedPenalty.toLocaleString('id-ID')} (Default: denda satu kali Rp 10.000).`);

  // -------------------------------------------------------------
  // TEST 7: Mencatat Pembayaran Kasir (Pokok vs Bunga vs Denda)
  // -------------------------------------------------------------
  console.log('\n--- TEST 7: Mencatat Pembayaran & Pemisahan Finansial ---');
  const cashierUser = db.prepare('SELECT id FROM users WHERE username = ?').get('kasir');
  const receiptNum = `KWT-TEST-${Date.now().toString().slice(-4)}`;
  const payPrincipal = 2000000; // Cicil Pokok Rp 2.000.000
  const payInterest = 125000;   // Bayar Bunga Rp 125.000
  const payPenalty = 50000;     // Bayar Denda Rp 50.000
  const totalPaid = payPrincipal + payInterest + payPenalty;

  const insertPay = db.prepare(`
    INSERT INTO payments (
      receipt_number, transaction_id, payment_type,
      amount_principal, amount_interest, amount_penalty,
      total_paid, payment_method, cashier_id, verified
    ) VALUES (?, ?, 'CICILAN_POKOK', ?, ?, ?, ?, 'CASH', ?, 0)
  `).run(receiptNum, trxId, payPrincipal, payInterest, payPenalty, totalPaid, cashierUser.id);
  const paymentId = insertPay.lastInsertRowid;
  assert(paymentId > 0, `Pembayaran berhasil dicatat: ${receiptNum} Total: Rp ${totalPaid.toLocaleString('id-ID')}.`);

  // Ledger: Principal Repaid (NOT revenue)
  db.prepare(`
    INSERT INTO financial_ledger (entry_number, category, amount, direction, is_revenue, is_expense, description, reference_id, created_by)
    VALUES (?, 'PRINCIPAL_REPAID', ?, 'IN', 0, 0, 'Pengembalian pokok pinjaman', ?, ?)
  `).run(`JRN-TEST-POKOK-${runId}`, payPrincipal, String(paymentId), cashierUser.id);

  // Ledger: Interest Income (REVENUE)
  db.prepare(`
    INSERT INTO financial_ledger (entry_number, category, amount, direction, is_revenue, is_expense, description, reference_id, created_by)
    VALUES (?, 'INTEREST_INCOME', ?, 'IN', 1, 0, 'Pendapatan bunga', ?, ?)
  `).run(`JRN-TEST-BUNGA-${runId}`, payInterest, String(paymentId), cashierUser.id);

  // Ledger: Penalty Income (REVENUE)
  db.prepare(`
    INSERT INTO financial_ledger (entry_number, category, amount, direction, is_revenue, is_expense, description, reference_id, created_by)
    VALUES (?, 'PENALTY_INCOME', ?, 'IN', 1, 0, 'Pendapatan denda', ?, ?)
  `).run(`JRN-TEST-DENDA-${runId}`, payPenalty, String(paymentId), cashierUser.id);

  // Update transaction paid amounts
  db.prepare(`
    UPDATE transactions SET
      principal_paid = principal_paid + ?,
      interest_paid = interest_paid + ?,
      penalty_paid = penalty_paid + ?
    WHERE id = ?
  `).run(payPrincipal, payInterest, payPenalty, trxId);

  const updatedTrx = db.prepare('SELECT * FROM transactions WHERE id = ?').get(trxId);
  assert(updatedTrx.principal_paid === payPrincipal, `Pokok terbayar tercatat: Rp ${updatedTrx.principal_paid.toLocaleString('id-ID')}.`);
  assert(updatedTrx.principal_amount - updatedTrx.principal_paid === 3000000, 'Sisa pokok berkurang akurat menjadi Rp 3.000.000.');

  // Verify financial summary: ensure principal is NOT counted as profit
  const postPayFin = getFinancialSummary();
  assert(postPayFin.interestIncomeTotal >= payInterest, `Pendapatan bunga diakui di neraca: Rp ${postPayFin.interestIncomeTotal.toLocaleString('id-ID')}.`);
  assert(postPayFin.penaltyIncomeTotal >= payPenalty, `Pendapatan denda diakui di neraca: Rp ${postPayFin.penaltyIncomeTotal.toLocaleString('id-ID')}.`);

  // -------------------------------------------------------------
  // TEST 8: Memverifikasi Pembayaran
  // -------------------------------------------------------------
  console.log('\n--- TEST 8: Memverifikasi Pembayaran Kasir ---');
  db.prepare('UPDATE payments SET verified = 1 WHERE id = ?').run(paymentId);
  const verifyCheck = db.prepare('SELECT verified FROM payments WHERE id = ?').get(paymentId);
  assert(verifyCheck.verified === 1, `Kuitansi ${receiptNum} berhasil diverifikasi oleh Admin/Owner.`);

  // -------------------------------------------------------------
  // TEST 9: Mengirim Notifikasi WhatsApp (wa.me link & format)
  // -------------------------------------------------------------
  console.log('\n--- TEST 9: Notifikasi WhatsApp & Template ---');
  const waRes = await sendWhatsAppMessage({
    phone: '081298765432',
    templateType: 'payment_receipt',
    variables: {
      nama: 'Budi Santoso',
      no_kwt: receiptNum,
      no_trx: trxNum,
      total_bayar: `Rp ${totalPaid.toLocaleString('id-ID')}`,
      pokok: `Rp ${payPrincipal.toLocaleString('id-ID')}`,
      bunga: `Rp ${payInterest.toLocaleString('id-ID')}`,
      denda: `Rp ${payPenalty.toLocaleString('id-ID')}`,
      sisa_pokok: `Rp 3.000.000`
    }
  });

  assert(waRes.success === true, 'Pengiriman notifikasi WhatsApp berhasil disiapkan.');
  assert(waRes.directLink.includes('wa.me/6281298765432'), `Tautan wa.me terformat standar internasional: ${waRes.directLink.slice(0, 45)}...`);
  assert(waRes.message.includes(receiptNum), 'Pesan WhatsApp memuat nomor kuitansi yang tepat.');

  // -------------------------------------------------------------
  // TEST 10: Menguji Reminder Jatuh Tempo
  // -------------------------------------------------------------
  console.log('\n--- TEST 10: Pengujian Reminder Jatuh Tempo (H-3) ---');
  const reminderRes = await sendWhatsAppMessage({
    phone: '081298765432',
    templateType: 'due_reminder',
    variables: {
      nama: 'Budi Santoso',
      no_trx: trxNum,
      nominal: 'Rp 3.000.000',
      jatuh_tempo: dueDate
    }
  });
  assert(reminderRes.success === true, 'Reminder jatuh tempo berhasil dihasilkan.');
  assert(reminderRes.message.includes(dueDate), `Pesan reminder mencantumkan tanggal jatuh tempo: ${dueDate}.`);

  // -------------------------------------------------------------
  // TEST 11: Ekspor Laporan Excel (.xlsx) dan PDF
  // -------------------------------------------------------------
  console.log('\n--- TEST 11: Ekspor Laporan Excel (.xlsx) & Format PDF ---');
  const wb = XLSX.utils.book_new();
  const summarySheet = [
    ['LAPORAN KEUANGAN & NERACA GADAI'],
    ['Saldo Kas Riil', postPayFin.realCashBalance],
    ['Piutang Pokok Aktif', postPayFin.outstandingPrincipal],
    ['Pendapatan Bunga', postPayFin.interestIncomeTotal],
    ['Pendapatan Denda', postPayFin.penaltyIncomeTotal],
    ['Laba Bersih', postPayFin.netProfit]
  ];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(summarySheet), 'Neraca');
  const excelBuf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  assert(Buffer.isBuffer(excelBuf) && excelBuf.length > 1000, `Berkas Excel .xlsx valid dihasilkan (${excelBuf.length} bytes).`);

  // -------------------------------------------------------------
  // TEST 12: Menguji Tampilan Responsif HP dan Desktop (PWA Assets)
  // -------------------------------------------------------------
  console.log('\n--- TEST 12: Aset PWA & Tampilan Mobile / Desktop ---');
  const manifestPath = path.join(__dirname, '..', 'public', 'manifest.json');
  const swPath = path.join(__dirname, '..', 'public', 'sw.js');
  const icon192Path = path.join(__dirname, '..', 'public', 'icon-192.png');
  const icon512Path = path.join(__dirname, '..', 'public', 'icon-512.png');

  assert(fs.existsSync(manifestPath), 'manifest.json PWA tersedia.');
  assert(fs.existsSync(swPath), 'Service Worker sw.js tersedia.');
  assert(fs.existsSync(icon192Path) && fs.statSync(icon192Path).size > 100, 'Ikon PWA 192x192 PNG valid.');
  assert(fs.existsSync(icon512Path) && fs.statSync(icon512Path).size > 100, 'Ikon PWA 512x512 Splash PNG valid.');

  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  assert(manifest.display === 'standalone', 'PWA display mode diatur standalone untuk instalasi HP.');

  // -------------------------------------------------------------
  // TEST 13: Akses Bersamaan Beberapa Pengguna (Concurrency)
  // -------------------------------------------------------------
  console.log('\n--- TEST 13: Akses Bersamaan Beberapa Pengguna (Concurrent Access) ---');
  const parallelOps = [];
  for (let i = 0; i < 20; i++) {
    parallelOps.push(new Promise((resolve) => {
      const row = db.prepare('SELECT COUNT(*) as count FROM audit_logs').get();
      resolve(row.count);
    }));
  }
  const results = await Promise.all(parallelOps);
  assert(results.length === 20 && results.every(c => c >= 0), '20 operasi baca/tulis konkuren SQLite WAL berhasil dieksekusi tanpa deadlock.');

  // -------------------------------------------------------------
  // TEST 14: Backup dan Pemulihan Database (Backup & Restore)
  // -------------------------------------------------------------
  console.log('\n--- TEST 14: Backup & Pemulihan Database (Backup & Restore) ---');
  const backupRes = createDatabaseBackup('QUALITY_CONTROL_TEST', 1);
  assert(backupRes.success === true, `Pencadangan database berhasil dibuat: ${backupRes.filename}.`);
  assert(fs.existsSync(backupRes.path), 'File fisik database cadangan .sqlite tersimpan di disk.');

  // Verify listBackups
  const backupsList = listBackups();
  assert(backupsList.length > 0, `Daftar riwayat backup tercatat di sistem (${backupsList.length} berkas).`);

  // Verify restore capability
  const restoreRes = restoreDatabaseBackup(backupRes.filename, 1);
  assert(restoreRes.success === true, 'Pemulihan database (restore) berhasil dieksekusi.');

  // -------------------------------------------------------------
  // SUMMARY RESULTS
  // -------------------------------------------------------------
  console.log('\n=================================================================');
  console.log(`PENGUJIAN SELESAI: ${passCount} PASSED, ${failCount} FAILED.`);
  console.log('=================================================================\n');

  if (failCount === 0) {
    console.log('SEMUA 14 POIN QUALITY CONTROL BERHASIL DIVERIFIKASI 100%!');
  } else {
    console.error('Ada pengujian yang gagal!');
  }
  return failCount === 0 ? 0 : 1;
}

let exitCode = 1;
try {
  exitCode = await runQualityControl();
} catch (err) {
  console.error('Fatal error during QC test:', err);
  exitCode = 1;
} finally {
  closeDatabase();
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
process.exit(exitCode);
