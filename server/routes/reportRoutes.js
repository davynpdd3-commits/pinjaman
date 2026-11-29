import express from 'express';
import XLSX from 'xlsx';
import { db } from '../db.js';
import { authenticateToken, requirePermission } from '../auth.js';
import { getFinancialSummary } from '../financial.js';

export const reportRouter = express.Router();

// GET /api/reports/financial
reportRouter.get('/financial', authenticateToken, requirePermission('report_view'), (req, res) => {
  const summary = getFinancialSummary();
  const settings = db.prepare('SELECT company_name, phone, address FROM company_settings WHERE id = 1').get();

  return res.json({
    success: true,
    company: settings,
    summary,
    generated_at: new Date().toISOString()
  });
});

// GET /api/reports/excel (Unduh berkas Excel .xlsx komprehensif)
reportRouter.get('/excel', authenticateToken, requirePermission('report_export'), (req, res) => {
  const summary = getFinancialSummary();
  const settings = db.prepare('SELECT company_name, address FROM company_settings WHERE id = 1').get();

  const wb = XLSX.utils.book_new();

  // Sheet 1: Ringkasan Eksekutif & Laba Rugi
  const ringkasanData = [
    [settings.company_name.toUpperCase()],
    ['LAPORAN KEUANGAN & LABA RUGI OPERASIONAL'],
    [`Tanggal Cetak: ${new Date().toLocaleString('id-ID')}`],
    [],
    ['KOMPONEN FINANSIAL', 'NOMINAL (RUPIAH)', 'KETERANGAN'],
    ['1. Modal Usaha Bersih', summary.netCapital, 'Total modal disetor dikurangi penarikan'],
    ['   - Modal Disetor', summary.capitalIn, 'Akumulasi injeksi modal'],
    ['   - Penarikan Modal', summary.capitalOut, 'Akumulasi dividen/penarikan modal'],
    [],
    ['2. Portofolio Pinjaman (Bukan Keuntungan)', '', ''],
    ['   - Pokok Pinjaman Disalurkan', summary.principalDisbursedTotal, 'Piutang pokok yang keluar ke nasabah'],
    ['   - Pokok Yang Sudah Kembali', summary.principalRepaidTotal, 'Pengembalian pokok pinjaman (Asset Recovery)'],
    ['   - Sisa Piutang Pokok Aktif', summary.outstandingPrincipal, 'Piutang berjalan di tangan nasabah'],
    [],
    ['3. PENDAPATAN OPERASIONAL (REVENUE)', '', ''],
    ['   - Pendapatan Bunga', summary.interestIncomeTotal, 'Pendapatan murni dari bunga pinjaman'],
    ['   - Pendapatan Denda', summary.penaltyIncomeTotal, 'Pendapatan murni dari denda keterlambatan'],
    ['   - Pendapatan Biaya Admin', summary.adminFeeIncomeTotal, 'Pendapatan biaya administrasi pencairan'],
    ['TOTAL PENDAPATAN KOTOR', summary.totalGrossRevenue, 'Bunga + Denda + Admin'],
    [],
    ['4. BEBAN OPERASIONAL (EXPENSES)', '', ''],
    ['   - Total Pengeluaran Operasional', summary.operationalExpensesTotal, 'Gaji, sewa, listrik, atk, dll'],
    [],
    ['5. KEUNTUNGAN BERSIH (NET PROFIT)', summary.netProfit, 'Total Pendapatan Kotor - Beban Operasional'],
    [],
    ['6. SALDO KAS RIIL (CASH IN HAND/BANK)', summary.realCashBalance, 'Kas fisik & rekening yang tersedia saat ini'],
    ['7. Total Nilai Taksiran Agunan Tersimpan', summary.totalCollateralValue, 'Total taksiran jaminan aktif di brankas']
  ];
  const wsRingkasan = XLSX.utils.aoa_to_sheet(ringkasanData);
  XLSX.utils.book_append_sheet(wb, wsRingkasan, 'Ringkasan Laba Rugi');

  // Sheet 2: Portofolio Pinjaman & Gadai
  const transactions = db.prepare(`
    SELECT t.trx_number as 'No Transaksi', t.trx_type as 'Jenis',
           c.full_name as 'Nasabah', c.phone as 'No HP',
           col.name as 'Barang Jaminan',
           t.principal_amount as 'Pokok Pinjaman',
           t.interest_amount_total as 'Total Bunga',
           t.current_penalty as 'Denda Berjalan',
           t.principal_paid as 'Pokok Dibayar',
           t.interest_paid as 'Bunga Dibayar',
           t.penalty_paid as 'Denda Dibayar',
           (t.principal_amount - t.principal_paid) as 'Sisa Pokok',
           t.start_date as 'Tgl Pencairan',
           t.due_date as 'Jatuh Tempo',
           t.status as 'Status'
    FROM transactions t
    JOIN customers c ON c.id = t.customer_id
    LEFT JOIN collaterals col ON col.id = t.collateral_id
    ORDER BY t.id DESC
  `).all();
  const wsTransactions = XLSX.utils.json_to_sheet(transactions);
  XLSX.utils.book_append_sheet(wb, wsTransactions, 'Portofolio Pinjaman');

  // Sheet 3: Riwayat Pembayaran & Kuitansi
  const payments = db.prepare(`
    SELECT p.receipt_number as 'No Kuitansi', t.trx_number as 'No Transaksi',
           c.full_name as 'Nasabah', p.payment_date as 'Tgl Pembayaran',
           p.payment_type as 'Jenis Bayar', p.amount_principal as 'Bayar Pokok',
           p.amount_interest as 'Bayar Bunga', p.amount_penalty as 'Bayar Denda',
           p.total_paid as 'Total Dibayar', p.payment_method as 'Metode',
           u.full_name as 'Kasir'
    FROM payments p
    JOIN transactions t ON t.id = p.transaction_id
    JOIN customers c ON c.id = t.customer_id
    LEFT JOIN users u ON u.id = p.cashier_id
    ORDER BY p.id DESC
  `).all();
  const wsPayments = XLSX.utils.json_to_sheet(payments);
  XLSX.utils.book_append_sheet(wb, wsPayments, 'Riwayat Pembayaran');

  // Sheet 4: Inventaris Barang Jaminan (Agunan)
  const collaterals = db.prepare(`
    SELECT c.collateral_code as 'Kode Agunan', c.name as 'Nama Barang',
           c.type as 'Kategori', cust.full_name as 'Pemilik (Nasabah)',
           c.condition as 'Kondisi', c.appraised_value as 'Nilai Taksiran',
           c.max_loan_limit as 'Plafon Maksimal', c.storage_location as 'Lokasi Simpan',
           c.status as 'Status Jaminan'
    FROM collaterals c
    JOIN customers cust ON cust.id = c.customer_id
    ORDER BY c.id DESC
  `).all();
  const wsCollaterals = XLSX.utils.json_to_sheet(collaterals);
  XLSX.utils.book_append_sheet(wb, wsCollaterals, 'Inventaris Agunan');

  // Sheet 5: Buku Kas / Financial Ledger
  const ledger = db.prepare(`
    SELECT entry_number as 'No Jurnal', entry_date as 'Tanggal',
           category as 'Kategori', direction as 'Arah Kas',
           amount as 'Nominal', description as 'Keterangan'
    FROM financial_ledger
    ORDER BY id DESC
  `).all();
  const wsLedger = XLSX.utils.json_to_sheet(ledger);
  XLSX.utils.book_append_sheet(wb, wsLedger, 'Buku Kas Ledger');

  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  const filename = `Laporan_Keuangan_Gadai_${new Date().toISOString().slice(0, 10)}.xlsx`;

  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  return res.send(buf);
});
