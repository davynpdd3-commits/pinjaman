import React, { useState, useEffect } from 'react';
import { useCompany } from '../contexts/CompanyContext';
import { apiRequest, BASE_URL } from '../utils/api';
import { formatRupiah, formatDateTime, formatDate } from '../utils/formatters';
import {
  FileSpreadsheet,
  Download,
  Printer,
  TrendingUp,
  FileText,
  Calendar,
  CheckCircle2
} from 'lucide-react';

export function Reports() {
  const { company } = useCompany();
  const [reportData, setReportData] = useState(null);
  const [loading, setLoading] = useState(true);

  const loadReport = async () => {
    try {
      const res = await apiRequest('/api/reports/financial');
      if (res.summary) setReportData(res);
    } catch (err) {
      console.error('Failed to load report:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadReport();
  }, []);

  const handleDownloadExcel = async () => {
    try {
      const token = localStorage.getItem('token');
      const response = await fetch(`${BASE_URL}/api/reports/excel`, {
        headers: {
          'Authorization': `Bearer ${token}`
        }
      });
      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `Laporan_Keuangan_${new Date().toISOString().slice(0, 10)}.xlsx`;
      document.body.appendChild(a);
      a.click();
      a.remove();
    } catch (err) {
      alert('Gagal mengunduh berkas Excel: ' + err.message);
    }
  };

  const handlePrint = () => {
    window.print();
  };

  const summary = reportData?.summary;

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="no-print flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900 tracking-tight flex items-center gap-2">
            <FileSpreadsheet className="w-5 h-5 text-teal-700" />
            <span>Laporan Keuangan &amp; Ekspor Resmi</span>
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Ekspor neraca keuangan, laba rugi, buku kas, dan daftar portofolio ke Excel (.xlsx) atau cetak PDF.
          </p>
        </div>

        <div className="flex gap-2">
          <button
            onClick={handleDownloadExcel}
            className="flex items-center gap-2 px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-xs rounded-lg shadow-sm transition"
          >
            <Download className="w-4 h-4" />
            <span>Ekspor Excel (.XLSX)</span>
          </button>

          <button
            onClick={handlePrint}
            className="flex items-center gap-2 px-4 py-2 bg-teal-600 hover:bg-teal-500 text-white font-semibold text-xs rounded-lg shadow-sm transition"
          >
            <Printer className="w-4 h-4" />
            <span>Cetak / Simpan PDF</span>
          </button>
        </div>
      </div>

      {/* Official Printable Report Sheet */}
      {summary && (
        <div className="bg-white text-slate-900 rounded-lg p-6 sm:p-10 shadow-xs print-page border border-slate-200">
          {/* Company Official Letterhead */}
          <div className="border-b-2 border-slate-900 pb-4 mb-6 flex items-start justify-between">
            <div>
              <h1 className="text-xl font-black uppercase text-slate-900 tracking-tight">{company.company_name}</h1>
              <p className="text-xs text-slate-600 font-medium">{company.slogan}</p>
              <p className="text-xs text-slate-600 mt-1">{company.address}</p>
              <p className="text-xs text-slate-600">Telp/WA: {company.phone} | {company.whatsapp} | Email: {company.email}</p>
            </div>
            {company.logo_url && (
              <img src={company.logo_url} alt="Logo" className="w-16 h-16 object-contain" />
            )}
          </div>

          <div className="text-center mb-6">
            <h2 className="text-base font-extrabold uppercase underline tracking-wider text-slate-900">
              LAPORAN KEUANGAN & LABA RUGI OPERASIONAL
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Dicetak pada: {formatDateTime(new Date())} | Sistem Operasional Gadai Pro
            </p>
          </div>

          {/* Section 1: Modal Usaha & Likuiditas Kas */}
          <div className="mb-6">
            <h3 className="text-xs font-bold uppercase bg-slate-100 p-2 text-slate-800 rounded mb-2">
              I. STRUKTUR PERMODALAN & LIKUIDITAS KAS
            </h3>
            <table className="w-full text-xs">
              <tbody className="divide-y divide-slate-200">
                <tr>
                  <td className="py-1.5 text-slate-600">Total Setoran Modal Usaha (Capital In)</td>
                  <td className="py-1.5 text-right font-semibold">{formatRupiah(summary.capitalIn)}</td>
                </tr>
                <tr>
                  <td className="py-1.5 text-slate-600">Total Penarikan Modal Usaha (Capital Out)</td>
                  <td className="py-1.5 text-right font-semibold text-rose-600">-{formatRupiah(summary.capitalOut)}</td>
                </tr>
                <tr className="font-bold bg-slate-50">
                  <td className="py-2 text-slate-900">MODAL USAHA BERSIH (NET CAPITAL)</td>
                  <td className="py-2 text-right text-slate-900">{formatRupiah(summary.netCapital)}</td>
                </tr>
                <tr className="font-bold bg-teal-50">
                  <td className="py-2 text-teal-900">SALDO KAS FISIK & REKENING (REAL CASH ON HAND)</td>
                  <td className="py-2 text-right text-teal-800">{formatRupiah(summary.realCashBalance)}</td>
                </tr>
              </tbody>
            </table>
          </div>

          {/* Section 2: Portofolio Pinjaman */}
          <div className="mb-6">
            <h3 className="text-xs font-bold uppercase bg-slate-100 p-2 text-slate-800 rounded mb-2">
              II. PORTOFOLIO PIUTANG PINJAMAN & AGUNAN (BUKAN PENDAPATAN LABA)
            </h3>
            <table className="w-full text-xs">
              <tbody className="divide-y divide-slate-200">
                <tr>
                  <td className="py-1.5 text-slate-600">Total Pokok Pinjaman Disalurkan</td>
                  <td className="py-1.5 text-right font-semibold">{formatRupiah(summary.principalDisbursedTotal)}</td>
                </tr>
                <tr>
                  <td className="py-1.5 text-slate-600">Total Pokok Pinjaman yang Telah Kembali (Asset Recovery)</td>
                  <td className="py-1.5 text-right font-semibold text-emerald-600">{formatRupiah(summary.principalRepaidTotal)}</td>
                </tr>
                <tr className="font-bold bg-slate-50">
                  <td className="py-2 text-slate-900">SISA PIUTANG POKOK AKTIF DI NASABAH</td>
                  <td className="py-2 text-right text-slate-900">{formatRupiah(summary.outstandingPrincipal)}</td>
                </tr>
                <tr>
                  <td className="py-1.5 text-slate-600">Total Nilai Taksiran Agunan Tersimpan di Brankas</td>
                  <td className="py-1.5 text-right font-semibold text-amber-700">{formatRupiah(summary.totalCollateralValue)}</td>
                </tr>
              </tbody>
            </table>
          </div>

          {/* Section 3: Pendapatan Laba & Biaya Operasional (P&L) */}
          <div className="mb-8">
            <h3 className="text-xs font-bold uppercase bg-slate-100 p-2 text-slate-800 rounded mb-2">
              III. PENDAPATAN OPERASIONAL & PERHITUNGAN LABA BERSIH (PROFIT & LOSS)
            </h3>
            <table className="w-full text-xs">
              <tbody className="divide-y divide-slate-200">
                <tr>
                  <td className="py-1.5 text-slate-600">Pendapatan Sewa Modal / Bunga Pinjaman</td>
                  <td className="py-1.5 text-right font-semibold text-emerald-600">{formatRupiah(summary.interestIncomeTotal)}</td>
                </tr>
                <tr>
                  <td className="py-1.5 text-slate-600">Pendapatan Denda Keterlambatan</td>
                  <td className="py-1.5 text-right font-semibold text-emerald-600">{formatRupiah(summary.penaltyIncomeTotal)}</td>
                </tr>
                <tr>
                  <td className="py-1.5 text-slate-600">Pendapatan Biaya Administrasi</td>
                  <td className="py-1.5 text-right font-semibold text-emerald-600">{formatRupiah(summary.adminFeeIncomeTotal)}</td>
                </tr>
                <tr className="font-bold bg-emerald-50 text-emerald-950">
                  <td className="py-2">TOTAL PENDAPATAN KOTOR (GROSS REVENUE)</td>
                  <td className="py-2 text-right">{formatRupiah(summary.totalGrossRevenue)}</td>
                </tr>
                <tr>
                  <td className="py-2 text-rose-700 font-semibold">Total Pengeluaran Beban Operasional Usaha</td>
                  <td className="py-2 text-right font-semibold text-rose-700">-{formatRupiah(summary.operationalExpensesTotal)}</td>
                </tr>
                <tr className="font-extrabold text-sm bg-slate-800 text-white">
                  <td className="py-3 px-2">KEUNTUNGAN BERSIH OPERASIONAL (NET PROFIT)</td>
                  <td className="py-3 px-2 text-right text-teal-300">{formatRupiah(summary.netProfit)}</td>
                </tr>
              </tbody>
            </table>
          </div>

          {/* Signatures */}
          <div className="grid grid-cols-2 text-center text-xs pt-4 border-t border-slate-200">
            <div>
              <p className="text-slate-500 mb-14">Dibuat & Diverifikasi,</p>
              <p className="font-bold border-t border-slate-400 mx-10 pt-1">Admin Operasional</p>
            </div>
            <div>
              <p className="text-slate-500 mb-14">Mengetahui & Menyetujui,</p>
              <p className="font-bold border-t border-slate-400 mx-10 pt-1">Pemilik Usaha (Owner)</p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
