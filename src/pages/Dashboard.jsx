import React, { useState, useEffect } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { apiRequest } from '../utils/api';
import { formatRupiah, formatDate } from '../utils/formatters';
import {
  Wallet,
  TrendingUp,
  ShieldAlert,
  ShieldCheck,
  CreditCard,
  PlusCircle,
  AlertTriangle,
  ArrowUpRight,
  ArrowDownRight,
  Clock,
  Sparkles
} from 'lucide-react';

export function Dashboard({ setTab, onSelectTransaction }) {
  const { user, hasPermission, lastSyncEvent } = useAuth();
  const [financial, setFinancial] = useState(null);
  const [recentTrx, setRecentTrx] = useState([]);
  const [overdueList, setOverdueList] = useState([]);
  const [loading, setLoading] = useState(true);

  const isAdmin = user?.role === 'ADMIN';

  const loadDashboardData = async () => {
    try {
      const [finRes, trxRes] = await Promise.all([
        isAdmin
          ? apiRequest('/api/financial/summary').catch(() => ({ summary: null }))
          : Promise.resolve({ summary: null }),
        apiRequest('/api/transactions?limit=10').catch(() => ({ transactions: [] }))
      ]);

      if (finRes.summary) {
        setFinancial(finRes.summary);
      }

      if (trxRes.transactions) {
        setRecentTrx(trxRes.transactions.slice(0, 5));
        const overdues = trxRes.transactions.filter(t => t.status === 'OVERDUE' || t.calculation?.daysOverdue > 0);
        setOverdueList(overdues);
      }
    } catch (err) {
      console.error('Failed to load dashboard:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadDashboardData();
  }, [lastSyncEvent]);

  return (
    <div className="space-y-4">
      {/* Welcome Banner - Clean & Professional Banking Look */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 sm:p-6 shadow-xs flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 bg-slate-100 text-slate-700 border border-slate-200 rounded text-[11px] font-medium mb-2">
            <span className="w-1.5 h-1.5 rounded-full bg-teal-600"></span>
            <span>Sistem Operasional Bisnis Gadai &amp; Pinjaman</span>
          </div>
          <h2 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight">
            Selamat Datang, {user?.full_name}
          </h2>
          <p className="text-xs sm:text-sm text-slate-600 mt-1 max-w-xl">
            Peran Anda saat ini: <strong className="text-slate-800 font-semibold">{user?.role}</strong>. Seluruh pergerakan kas dan transaksi tersimpan permanen di database.
          </p>
        </div>

        {/* Quick Actions */}
        <div className="flex flex-wrap gap-2.5 shrink-0">
          {hasPermission('transaction_create') && (
            <button
              onClick={() => setTab('transactions')}
              className="flex items-center gap-1.5 px-3.5 py-2 bg-teal-700 hover:bg-teal-800 text-white text-xs font-medium rounded-md shadow-xs transition"
            >
              <PlusCircle className="w-4 h-4" />
              <span>Gadai / Pinjaman Baru</span>
            </button>
          )}

          {hasPermission('payment_create') && (
            <button
              onClick={() => setTab('payments')}
              className="flex items-center gap-1.5 px-3.5 py-2 bg-slate-700 hover:bg-slate-600 text-white text-xs font-medium rounded-md shadow-xs transition"
            >
              <CreditCard className="w-4 h-4" />
              <span>Catat Pembayaran</span>
            </button>
          )}
        </div>
      </div>

      {/* Financial KPI Cards */}
      {financial && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3">
          {/* 1. Saldo Kas Riil */}
          <div className="bg-white border border-slate-200 rounded-lg p-3.5 shadow-xs">
            <div className="flex items-center justify-between text-slate-500 mb-1.5">
              <span className="text-xs font-medium">Saldo Kas Riil</span>
              <div className="p-1.5 bg-slate-100 text-slate-700 rounded-md">
                <Wallet className="w-3.5 h-3.5" />
              </div>
            </div>
            <div className="text-base sm:text-lg font-mono font-bold text-slate-900">
              {formatRupiah(financial.realCashBalance)}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              Uang Kas Siap Pakai
            </div>
          </div>

          {/* 2. Piutang Pokok Aktif */}
          <div className="bg-white border border-slate-200 rounded-lg p-3.5 shadow-xs">
            <div className="flex items-center justify-between text-slate-500 mb-1.5">
              <span className="text-xs font-medium">Piutang Pokok Aktif</span>
              <div className="p-1.5 bg-slate-100 text-slate-700 rounded-md">
                <ArrowUpRight className="w-3.5 h-3.5" />
              </div>
            </div>
            <div className="text-base sm:text-lg font-mono font-bold text-slate-900">
              {formatRupiah(financial.outstandingPrincipal)}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              {financial.counts?.active_loans || 0} pinjaman berjalan
            </div>
          </div>

          {/* 3. Nilai Agunan Tersimpan */}
          <div className="bg-white border border-slate-200 rounded-lg p-3.5 shadow-xs">
            <div className="flex items-center justify-between text-slate-500 mb-1.5">
              <span className="text-xs font-medium">Nilai Taksiran Agunan</span>
              <div className="p-1.5 bg-slate-100 text-slate-700 rounded-md">
                <ShieldCheck className="w-3.5 h-3.5" />
              </div>
            </div>
            <div className="text-base sm:text-lg font-mono font-bold text-slate-900">
              {formatRupiah(financial.totalCollateralValue)}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              Jaminan aman di brankas
            </div>
          </div>

          {/* 4. Total Pendapatan Kotor */}
          <div className="bg-white border border-slate-200 rounded-lg p-3.5 shadow-xs">
            <div className="flex items-center justify-between text-slate-500 mb-1.5">
              <span className="text-xs font-medium">Pendapatan Kotor</span>
              <div className="p-1.5 bg-slate-100 text-slate-700 rounded-md">
                <TrendingUp className="w-3.5 h-3.5" />
              </div>
            </div>
            <div className="text-base sm:text-lg font-mono font-bold text-slate-900">
              {formatRupiah(financial.totalGrossRevenue)}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              Bunga: {formatRupiah(financial.interestIncomeTotal)}
            </div>
          </div>

          {/* 5. Beban Operasional */}
          <div className="bg-white border border-slate-200 rounded-lg p-3.5 shadow-xs">
            <div className="flex items-center justify-between text-slate-500 mb-1.5">
              <span className="text-xs font-medium">Beban Operasional</span>
              <div className="p-1.5 bg-slate-100 text-slate-700 rounded-md">
                <ArrowDownRight className="w-3.5 h-3.5" />
              </div>
            </div>
            <div className="text-base sm:text-lg font-mono font-bold text-slate-900">
              {formatRupiah(financial.operationalExpensesTotal)}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              Gaji, sewa, listrik, dll
            </div>
          </div>

          {/* 6. Keuntungan Bersih (Net Profit) */}
          <div className="bg-white border border-teal-200 bg-teal-50/20 rounded-lg p-3.5 shadow-xs">
            <div className="flex items-center justify-between text-teal-800 mb-1.5">
              <span className="text-xs font-semibold">Laba Bersih Usaha</span>
              <div className="p-1.5 bg-teal-100 text-teal-800 rounded-md">
                <TrendingUp className="w-3.5 h-3.5" />
              </div>
            </div>
            <div className={`text-base sm:text-lg font-mono font-bold ${financial.netProfit >= 0 ? 'text-teal-800' : 'text-rose-700'}`}>
              {formatRupiah(financial.netProfit)}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              Murni Laba (Bukan Pokok)
            </div>
          </div>
        </div>
      )}

      {/* Overdue Warning Alert Box */}
      {overdueList.length > 0 && (
        <div className="bg-amber-50/80 border border-amber-200 rounded-lg p-4 shadow-xs">
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center gap-2 text-amber-900 font-bold text-xs sm:text-sm">
              <AlertTriangle className="w-4 h-4 text-amber-700" />
              <span>Peringatan Jatuh Tempo &amp; Keterlambatan ({overdueList.length})</span>
            </div>
            <button
              onClick={() => setTab('calendar')}
              className="text-xs font-medium text-amber-800 hover:text-amber-950 underline"
            >
              Lihat di Kalender &rarr;
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {overdueList.slice(0, 3).map(trx => (
              <div key={trx.id} className="bg-white border border-amber-200 p-3 rounded-md flex items-center justify-between text-xs shadow-2xs">
                <div>
                  <div className="font-semibold text-slate-900">{trx.customer_name}</div>
                  <div className="text-slate-500 font-mono text-[11px]">{trx.trx_number}</div>
                  <div className="text-rose-600 text-[10px] mt-0.5 font-medium">
                    Jatuh Tempo: {formatDate(trx.due_date)} ({trx.calculation?.daysOverdue || 0} hari lewat)
                  </div>
                </div>
                <div className="text-right">
                  <div className="font-mono font-bold text-slate-900">{formatRupiah(trx.calculation?.remainingPrincipal)}</div>
                  <div className="text-rose-600 font-medium font-mono text-[11px]">+ Denda {formatRupiah(trx.current_penalty)}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Recent Transactions Table */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 sm:p-5 shadow-xs">
        <div className="flex items-center justify-between mb-3.5">
          <div>
            <h3 className="font-bold text-slate-900 text-sm sm:text-base">Aktivitas Transaksi Terkini</h3>
            <p className="text-xs text-slate-500">Pembaruan transaksi langsung tersinkronisasi antarperangkat.</p>
          </div>
          <button
            onClick={() => setTab('transactions')}
            className="text-xs font-semibold text-teal-700 hover:text-teal-800"
          >
            Semua Transaksi &rarr;
          </button>
        </div>

        <div className="overflow-x-auto border border-slate-200 rounded-md">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="bg-slate-100/80 border-b border-slate-200 text-slate-600 uppercase font-semibold text-[10px] tracking-wider">
                <th className="py-2.5 px-3 whitespace-nowrap">No. Transaksi</th>
                <th className="py-2.5 px-3">Nasabah</th>
                <th className="py-2.5 px-3">Barang Jaminan</th>
                <th className="py-2.5 px-3 text-right whitespace-nowrap">Pokok Pinjaman</th>
                <th className="py-2.5 px-3 whitespace-nowrap">Jatuh Tempo</th>
                <th className="py-2.5 px-3 whitespace-nowrap">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {recentTrx.map(t => (
                <tr key={t.id} className="hover:bg-slate-50/75 transition-colors">
                  <td className="py-2.5 px-3 font-mono font-semibold text-slate-900 whitespace-nowrap">{t.trx_number}</td>
                  <td className="py-2.5 px-3 font-medium text-slate-900">{t.customer_name}</td>
                  <td className="py-2.5 px-3 text-slate-600">{t.collateral_name || '-'}</td>
                  <td className="py-2.5 px-3 text-right font-mono font-bold text-slate-900 whitespace-nowrap">{formatRupiah(t.principal_amount)}</td>
                  <td className="py-2.5 px-3 text-slate-600 whitespace-nowrap">{formatDate(t.due_date)}</td>
                  <td className="py-2.5 px-3 whitespace-nowrap">
                    <span className={`inline-flex items-center px-2 py-0.5 rounded text-[11px] font-medium border ${
                      t.status === 'ACTIVE'
                        ? 'bg-slate-100 text-slate-700 border-slate-300'
                        : t.status === 'OVERDUE'
                        ? 'bg-rose-50 text-rose-700 border-rose-200'
                        : t.status === 'PAID'
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        : 'bg-slate-100 text-slate-500 border-slate-200'
                    }`}>
                      {t.status}
                    </span>
                  </td>
                </tr>
              ))}
              {recentTrx.length === 0 && (
                <tr>
                  <td colSpan={6} className="text-center py-6 text-slate-500">
                    Belum ada transaksi pinjaman yang dibuat.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
