import React, { useState, useEffect } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { apiRequest } from '../utils/api';
import { formatRupiah, formatDateTime, formatDate } from '../utils/formatters';
import { Modal } from '../components/Modal';
import {
  Wallet,
  TrendingUp,
  ArrowUpRight,
  ArrowDownRight,
  PlusCircle,
  MinusCircle,
  FileText,
  DollarSign,
  AlertCircle,
  Receipt
} from 'lucide-react';

export function Financials() {
  const { user, hasRole, hasPermission, lastSyncEvent } = useAuth();
  const [summary, setSummary] = useState(null);
  const [ledger, setLedger] = useState([]);
  const [expenses, setExpenses] = useState([]);
  const [activeTab, setActiveTab] = useState('ledger'); // 'ledger' | 'expenses'
  const [loading, setLoading] = useState(true);

  // Modals
  const [capitalModalOpen, setCapitalModalOpen] = useState(false);
  const [expenseModalOpen, setExpenseModalOpen] = useState(false);

  // Capital Form (Admin only)
  const [capitalType, setCapitalType] = useState('CAPITAL_IN');
  const [capitalAmount, setCapitalAmount] = useState(10000000);
  const [capitalDesc, setCapitalDesc] = useState('');

  // Expense Form
  const [expenseTitle, setExpenseTitle] = useState('');
  const [expenseCategory, setExpenseCategory] = useState('ATK_OPERASIONAL');
  const [expenseAmount, setExpenseAmount] = useState(250000);
  const [expenseDate, setExpenseDate] = useState(new Date().toISOString().slice(0, 10));
  const [expenseNotes, setExpenseNotes] = useState('');

  const loadFinancialData = async () => {
    try {
      const [sumRes, ledRes, expRes] = await Promise.all([
        apiRequest('/api/financial/summary'),
        apiRequest('/api/financial/ledger?limit=100'),
        apiRequest('/api/financial/expenses')
      ]);

      if (sumRes.summary) setSummary(sumRes.summary);
      if (ledRes.ledger) setLedger(ledRes.ledger);
      if (expRes.expenses) setExpenses(expRes.expenses);
    } catch (err) {
      console.error('Failed to load financials:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadFinancialData();
  }, [lastSyncEvent]);

  const handleCapitalSubmit = async (e) => {
    e.preventDefault();
    try {
      await apiRequest('/api/financial/capital', {
        method: 'POST',
        body: JSON.stringify({
          type: capitalType,
          amount: capitalAmount,
          description: capitalDesc
        })
      });
      setCapitalModalOpen(false);
      setCapitalDesc('');
      loadFinancialData();
    } catch (err) {
      alert(err.message);
    }
  };

  const handleExpenseSubmit = async (e) => {
    e.preventDefault();
    try {
      await apiRequest('/api/financial/expenses', {
        method: 'POST',
        body: JSON.stringify({
          title: expenseTitle,
          category: expenseCategory,
          amount: expenseAmount,
          expense_date: expenseDate,
          notes: expenseNotes
        })
      });
      setExpenseModalOpen(false);
      setExpenseTitle('');
      setExpenseNotes('');
      loadFinancialData();
    } catch (err) {
      alert(err.message);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900 tracking-tight flex items-center gap-2">
            <Wallet className="w-5 h-5 text-teal-700" />
            <span>Sistem &amp; Neraca Finansial Usaha</span>
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Pemisahan ketat modal usaha, piutang pokok, pendapatan laba (bunga/denda), dan biaya operasional.
          </p>
        </div>

        <div className="flex gap-2">
          {hasRole('ADMIN') && (
            <button
              onClick={() => setCapitalModalOpen(true)}
              className="flex items-center gap-2 px-3.5 py-2 bg-teal-600 hover:bg-teal-500 text-white font-semibold text-xs rounded-lg shadow-sm transition"
            >
              <DollarSign className="w-4 h-4" />
              <span>Setor / Tarik Modal</span>
            </button>
          )}

          {hasPermission('expense_manage') && (
            <button
              onClick={() => setExpenseModalOpen(true)}
              className="flex items-center gap-2 px-3.5 py-2 bg-rose-600 hover:bg-rose-500 text-white font-semibold text-xs rounded-lg shadow-sm transition"
            >
              <MinusCircle className="w-4 h-4" />
              <span>Catat Beban Operasional</span>
            </button>
          )}
        </div>
      </div>

      {/* Financial Architecture Cards (Strict Separation) */}
      {summary && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          {/* 1. Modal Usaha */}
          <div className="bg-white border border-slate-200 rounded-lg p-4 shadow-xs">
            <span className="text-xs text-slate-500 font-semibold block mb-1">1. Modal Usaha Bersih</span>
            <div className="text-xl font-extrabold text-slate-900 mb-2 font-mono">{formatRupiah(summary.netCapital)}</div>
            <div className="text-[11px] text-slate-600 space-y-0.5 border-t border-slate-100 pt-2 font-mono">
              <div className="flex justify-between">
                <span className="font-sans text-slate-500">Modal Masuk:</span>
                <span className="text-emerald-700 font-semibold">{formatRupiah(summary.capitalIn)}</span>
              </div>
              <div className="flex justify-between">
                <span className="font-sans text-slate-500">Modal Ditarik:</span>
                <span className="text-rose-700 font-semibold">{formatRupiah(summary.capitalOut)}</span>
              </div>
            </div>
          </div>

          {/* 2. Portofolio Pokok Pinjaman */}
          <div className="bg-white border border-slate-200 rounded-lg p-4 shadow-xs">
            <span className="text-xs text-slate-500 font-semibold block mb-1">2. Piutang Pokok Aktif</span>
            <div className="text-xl font-extrabold text-slate-900 mb-2 font-mono">{formatRupiah(summary.outstandingPrincipal)}</div>
            <div className="text-[11px] text-slate-600 space-y-0.5 border-t border-slate-100 pt-2 font-mono">
              <div className="flex justify-between">
                <span className="font-sans text-slate-500">Disalurkan:</span>
                <span className="text-teal-700 font-semibold">{formatRupiah(summary.principalDisbursedTotal)}</span>
              </div>
              <div className="flex justify-between">
                <span className="font-sans text-slate-500">Pokok Kembali:</span>
                <span className="text-emerald-700 font-semibold">{formatRupiah(summary.principalRepaidTotal)}</span>
              </div>
            </div>
          </div>

          {/* 3. Total Pendapatan Operasional (Laba Kotor) */}
          <div className="bg-white border border-slate-200 rounded-lg p-4 shadow-xs">
            <span className="text-xs text-slate-500 font-semibold block mb-1">3. Pendapatan Operasional</span>
            <div className="text-xl font-extrabold text-amber-700 mb-2 font-mono">{formatRupiah(summary.totalGrossRevenue)}</div>
            <div className="text-[11px] text-slate-600 space-y-0.5 border-t border-slate-100 pt-2 font-mono">
              <div className="flex justify-between">
                <span className="font-sans text-slate-500">Bunga Kontrak:</span>
                <span className="text-slate-800 font-semibold">{formatRupiah(summary.interestIncomeTotal)}</span>
              </div>
              <div className="flex justify-between">
                <span className="font-sans text-slate-500">Denda &amp; Admin:</span>
                <span className="text-slate-800 font-semibold">{formatRupiah(summary.penaltyIncomeTotal + summary.adminFeeIncomeTotal)}</span>
              </div>
            </div>
          </div>

          {/* 4. Keuntungan Bersih (Net Profit) */}
          <div className="bg-white border border-teal-300 rounded-lg p-4 shadow-xs bg-teal-50/20">
            <span className="text-xs text-teal-800 font-bold block mb-1">4. Laba Bersih (Net Profit)</span>
            <div className="text-xl font-extrabold text-teal-800 mb-2 font-mono">{formatRupiah(summary.netProfit)}</div>
            <div className="text-[11px] text-slate-600 space-y-0.5 border-t border-teal-100 pt-2 font-mono">
              <div className="flex justify-between">
                <span className="font-sans text-slate-500">Beban Operasional:</span>
                <span className="text-rose-700 font-semibold">-{formatRupiah(summary.operationalExpensesTotal)}</span>
              </div>
              <div className="flex justify-between">
                <span className="font-sans text-slate-500">Kas Riil Saat Ini:</span>
                <span className="text-teal-800 font-bold">{formatRupiah(summary.realCashBalance)}</span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Tabs Switcher: Ledger / Expenses */}
      <div className="flex border-b border-slate-200 gap-4">
        <button
          onClick={() => setActiveTab('ledger')}
          className={`pb-2.5 text-xs font-bold transition border-b-2 ${
            activeTab === 'ledger'
              ? 'border-teal-600 text-teal-700'
              : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          Buku Besar Kas &amp; Transaksi (General Ledger)
        </button>
        <button
          onClick={() => setActiveTab('expenses')}
          className={`pb-2.5 text-xs font-bold transition border-b-2 ${
            activeTab === 'expenses'
              ? 'border-teal-600 text-teal-700'
              : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          Daftar Beban Operasional Usaha
        </button>
      </div>

      {/* TAB CONTENT: GENERAL LEDGER */}
      {activeTab === 'ledger' && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden shadow-xs">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 uppercase font-semibold text-[10px] tracking-wider">
                  <th className="py-2.5 px-3.5">No. Jurnal</th>
                  <th className="py-2.5 px-3.5">Waktu</th>
                  <th className="py-2.5 px-3.5">Kategori Finansial</th>
                  <th className="py-2.5 px-3.5">Keterangan</th>
                  <th className="py-2.5 px-3.5">Arah Kas</th>
                  <th className="py-2.5 px-3.5 text-right">Nominal</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {ledger.map(item => (
                  <tr key={item.id} className="hover:bg-slate-50/80 transition">
                    <td className="py-2.5 px-3.5 font-mono font-bold text-teal-700">{item.entry_number}</td>
                    <td className="py-2.5 px-3.5 text-slate-600">{formatDateTime(item.entry_date)}</td>
                    <td className="py-2.5 px-3.5">
                      <span className="font-semibold text-slate-800">{item.category}</span>
                      <span className="block text-[10px] text-slate-500">
                        {item.is_revenue === 1 ? '(Laba)' : item.is_expense === 1 ? '(Beban)' : '(Modal/Pokok)'}
                      </span>
                    </td>
                    <td className="py-2.5 px-3.5 text-slate-600 max-w-xs">{item.description}</td>
                    <td className="py-2.5 px-3.5">
                      <span className={`px-2 py-0.5 rounded text-[10px] font-semibold border ${
                        item.direction === 'IN'
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          : 'bg-rose-50 text-rose-700 border-rose-200'
                      }`}>
                        {item.direction === 'IN' ? 'KAS MASUK' : 'KAS KELUAR'}
                      </span>
                    </td>
                    <td className={`py-2.5 px-3.5 text-right font-mono font-bold text-xs ${
                      item.direction === 'IN' ? 'text-emerald-700' : 'text-rose-700'
                    }`}>
                      {item.direction === 'IN' ? '+' : '-'}{formatRupiah(item.amount)}
                    </td>
                  </tr>
                ))}
                {ledger.length === 0 && (
                  <tr>
                    <td colSpan={6} className="text-center py-8 text-slate-500">
                      Buku besar kas masih kosong.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB CONTENT: OPERATIONAL EXPENSES */}
      {activeTab === 'expenses' && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden shadow-xs">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 uppercase font-semibold text-[10px] tracking-wider">
                  <th className="py-2.5 px-3.5">No. Beban</th>
                  <th className="py-2.5 px-3.5">Tanggal</th>
                  <th className="py-2.5 px-3.5">Judul Pengeluaran</th>
                  <th className="py-2.5 px-3.5">Kategori</th>
                  <th className="py-2.5 px-3.5">Dicatat Oleh</th>
                  <th className="py-2.5 px-3.5 text-right">Nominal</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {expenses.map(e => (
                  <tr key={e.id} className="hover:bg-slate-50/80 transition">
                    <td className="py-2.5 px-3.5 font-mono font-bold text-rose-700">{e.expense_number}</td>
                    <td className="py-2.5 px-3.5 text-slate-600">{formatDate(e.expense_date)}</td>
                    <td className="py-2.5 px-3.5 font-semibold text-slate-800">{e.title}</td>
                    <td className="py-2.5 px-3.5 text-slate-600">{e.category}</td>
                    <td className="py-2.5 px-3.5 text-slate-500">{e.creator_name || 'Staff'}</td>
                    <td className="py-2.5 px-3.5 text-right font-mono font-bold text-rose-700 text-xs">
                      {formatRupiah(e.amount)}
                    </td>
                  </tr>
                ))}
                {expenses.length === 0 && (
                  <tr>
                    <td colSpan={6} className="text-center py-8 text-slate-500">
                      Belum ada pencatatan beban operasional.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* CAPITAL INJECTION / WITHDRAWAL MODAL (Admin only) */}
      <Modal
        isOpen={capitalModalOpen}
        onClose={() => setCapitalModalOpen(false)}
        title="Pengelolaan Modal Usaha (Admin)"
      >
        <form onSubmit={handleCapitalSubmit} className="space-y-4 text-xs">
          <div>
            <label className="block text-slate-700 font-medium mb-1">Aksi Modal</label>
            <select
              value={capitalType}
              onChange={(e) => setCapitalType(e.target.value)}
              className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900 font-bold focus:outline-none focus:border-teal-500"
            >
              <option value="CAPITAL_IN">Setoran Tambahan Modal Usaha (+ Kas)</option>
              <option value="CAPITAL_OUT">Penarikan Modal Usaha / Dividen (- Kas)</option>
            </select>
          </div>

          <div>
            <label className="block text-slate-700 font-medium mb-1">Nominal (Rp)</label>
            <input
              type="number"
              min="100000"
              step="100000"
              value={capitalAmount}
              onChange={(e) => setCapitalAmount(Number(e.target.value))}
              required
              className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900 font-mono font-bold text-sm focus:outline-none focus:border-teal-500"
            />
          </div>

          <div>
            <label className="block text-slate-700 font-medium mb-1">Keterangan Setoran / Penarikan</label>
            <textarea
              value={capitalDesc}
              onChange={(e) => setCapitalDesc(e.target.value)}
              placeholder="Contoh: Tambahan modal ekspansi kas operasional dari rekening Owner"
              className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900 h-20 focus:outline-none focus:border-teal-500"
            ></textarea>
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setCapitalModalOpen(false)}
              className="px-4 py-2 bg-white border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-50 font-medium text-xs transition"
            >
              Batal
            </button>
            <button
              type="submit"
              className="px-4 py-2 bg-teal-600 hover:bg-teal-500 text-white font-semibold rounded-lg shadow-sm text-xs transition"
            >
              Simpan Mutasi Modal
            </button>
          </div>
        </form>
      </Modal>

      {/* OPERATIONAL EXPENSE MODAL */}
      <Modal
        isOpen={expenseModalOpen}
        onClose={() => setExpenseModalOpen(false)}
        title="Pencatatan Beban Operasional Usaha"
      >
        <form onSubmit={handleExpenseSubmit} className="space-y-4 text-xs">
          <div>
            <label className="block text-slate-700 font-medium mb-1">Judul Beban / Pengeluaran</label>
            <input
              type="text"
              value={expenseTitle}
              onChange={(e) => setExpenseTitle(e.target.value)}
              required
              placeholder="Contoh: Tagihan Listrik & WiFi Kantor / Beli Kertas & Tinta Thermal"
              className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:border-teal-500"
            />
          </div>

          <div className="grid grid-cols-2 gap-3.5">
            <div>
              <label className="block text-slate-700 font-medium mb-1">Kategori Beban</label>
              <select
                value={expenseCategory}
                onChange={(e) => setExpenseCategory(e.target.value)}
                className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:border-teal-500"
              >
                <option value="GAJI_KARYAWAN">Gaji &amp; Honor Karyawan</option>
                <option value="SEWA_TEMPAT">Sewa Tempat &amp; Kantor</option>
                <option value="LISTRIK_AIR_INTERNET">Listrik, Air &amp; Internet</option>
                <option value="ATK_OPERASIONAL">ATK, Kuitansi &amp; Perlengkapan</option>
                <option value="KEAMANAN_KEBERSIHAN">Keamanan &amp; Kebersihan</option>
                <option value="PAJAK_PERIZINAN">Pajak &amp; Retribusi</option>
                <option value="LAIN_LAIN">Biaya Operasional Lainnya</option>
              </select>
            </div>

            <div>
              <label className="block text-slate-700 font-medium mb-1">Nominal (Rp)</label>
              <input
                type="number"
                min="1000"
                step="5000"
                value={expenseAmount}
                onChange={(e) => setExpenseAmount(Number(e.target.value))}
                required
                className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900 font-mono font-bold focus:outline-none focus:border-teal-500"
              />
            </div>
          </div>

          <div>
            <label className="block text-slate-700 font-medium mb-1">Tanggal Beban</label>
            <input
              type="date"
              value={expenseDate}
              onChange={(e) => setExpenseDate(e.target.value)}
              required
              className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:border-teal-500"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setExpenseModalOpen(false)}
              className="px-4 py-2 bg-white border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-50 font-medium text-xs transition"
            >
              Batal
            </button>
            <button
              type="submit"
              className="px-4 py-2 bg-rose-600 hover:bg-rose-500 text-white font-semibold rounded-lg shadow-sm text-xs transition"
            >
              Simpan Pengeluaran
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
