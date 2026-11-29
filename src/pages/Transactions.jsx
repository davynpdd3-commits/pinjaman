import React, { useState, useEffect } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { apiRequest } from '../utils/api';
import { formatRupiah, formatDate } from '../utils/formatters';
import { Modal } from '../components/Modal';
import { SPKModal } from '../components/SPKModal';
import {
  ReceiptText,
  PlusCircle,
  Search,
  Eye,
  AlertCircle,
  FileText,
  MessageCircle,
  XCircle,
  Clock,
  ShieldAlert
} from 'lucide-react';

export function Transactions() {
  const { hasPermission, hasRole, lastSyncEvent } = useAuth();
  const [transactions, setTransactions] = useState([]);
  const [customers, setCustomers] = useState([]);
  const [collaterals, setCollaterals] = useState([]);
  const [activePolicy, setActivePolicy] = useState(null);
  const [loading, setLoading] = useState(true);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('');

  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [detailModalOpen, setDetailModalOpen] = useState(false);
  const [extendModalOpen, setExtendModalOpen] = useState(false);
  const [cancelModalOpen, setCancelModalOpen] = useState(false);
  const [spkModalOpen, setSpkModalOpen] = useState(false);
  const [selectedTrx, setSelectedTrx] = useState(null);

  const [formData, setFormData] = useState({
    trx_type: 'GADAI',
    customer_id: '',
    collateral_id: '',
    principal_amount: 1000000,
    interest_mode: 'FLAT',
    interest_period: 'MONTHLY',
    interest_rate_percent: 2.5,
    interest_fixed_amount: 0,
    tenor_days: 30,
    admin_fee: 25000,
    penalty_type: 'ONCE',
    penalty_amount: 10000,
    grace_period_days: 0,
    start_date: new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Jakarta' }),
    notes: ''
  });
  const [previewCalc, setPreviewCalc] = useState(null);
  const [formError, setFormError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [extendDays, setExtendDays] = useState(30);
  const [extendNotes, setExtendNotes] = useState('');
  const [cancelReason, setCancelReason] = useState('');

  const loadData = async () => {
    try {
      const [trxRes, custRes, colRes, cfgRes] = await Promise.all([
        apiRequest(`/api/transactions?search=${encodeURIComponent(search)}&status=${statusFilter}&trx_type=${typeFilter}`),
        apiRequest('/api/customers'),
        apiRequest('/api/collaterals?status=STORED'),
        apiRequest('/api/financial/config').catch(() => null)
      ]);

      if (trxRes.transactions) setTransactions(trxRes.transactions);
      if (custRes.customers) setCustomers(custRes.customers);
      if (colRes.collaterals) setCollaterals(colRes.collaterals);
      if (cfgRes?.active?.config) {
        setActivePolicy(cfgRes.active);
      }
    } catch (err) {
      console.error('Error fetching transactions data:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [search, statusFilter, typeFilter, lastSyncEvent]);

  const openCreateModal = () => {
    if (activePolicy?.config) {
      const c = activePolicy.config;
      setFormData(prev => ({
        ...prev,
        interest_mode: c.default_interest_mode,
        interest_period: c.default_interest_period,
        interest_rate_percent: c.default_interest_rate_percent,
        interest_fixed_amount: c.default_interest_fixed_amount,
        penalty_type: c.penalty_type,
        penalty_amount: c.penalty_amount,
        grace_period_days: c.grace_period_days,
        start_date: new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Jakarta' })
      }));
    }
    setFormError('');
    setCreateModalOpen(true);
  };

  // Fetch exact preview from backend financial engine whenever form changes while modal open
  useEffect(() => {
    if (!createModalOpen) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const res = await apiRequest('/api/financial/config/preview', {
          method: 'POST',
          body: JSON.stringify({
            principal_amount: Number(formData.principal_amount) || 0,
            tenor_days: Number(formData.tenor_days) || 30,
            contract_overrides: {
              interest_mode: formData.interest_mode,
              interest_period: formData.interest_period,
              interest_rate_percent: Number(formData.interest_rate_percent) || 0,
              interest_fixed_amount: Number(formData.interest_fixed_amount) || 0,
              penalty_type: formData.penalty_type,
              penalty_amount: Number(formData.penalty_amount) || 0,
              grace_period_days: Number(formData.grace_period_days) || 0
            }
          })
        });
        if (!cancelled) setPreviewCalc(res.interest);
      } catch {
        if (!cancelled) setPreviewCalc(null);
      }
    }, 200);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [
    createModalOpen,
    formData.principal_amount,
    formData.tenor_days,
    formData.interest_mode,
    formData.interest_period,
    formData.interest_rate_percent,
    formData.interest_fixed_amount,
    formData.penalty_type,
    formData.penalty_amount,
    formData.grace_period_days
  ]);

  const calculatedDueDate = () => {
    const startStr = formData.start_date || new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Jakarta' });
    const [y, m, d] = startStr.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d + (Number(formData.tenor_days) || 30)));
    return dt.toISOString().slice(0, 10);
  };

  const handleCreateSubmit = async (e) => {
    e.preventDefault();
    setFormError('');
    setSubmitting(true);

    try {
      const res = await apiRequest('/api/transactions', {
        method: 'POST',
        body: JSON.stringify(formData)
      });

      setCreateModalOpen(false);
      await loadData();

      if (res.transaction_id) {
        const detail = await apiRequest(`/api/transactions/${res.transaction_id}`);
        if (detail.transaction) {
          setSelectedTrx(detail.transaction);
          setSpkModalOpen(true);
        }
      }
    } catch (err) {
      setFormError(err.message || 'Gagal membuat transaksi pinjaman.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleExtendSubmit = async (e) => {
    e.preventDefault();
    try {
      const res = await apiRequest(`/api/transactions/${selectedTrx.id}/extend`, {
        method: 'POST',
        body: JSON.stringify({ extend_days: extendDays, notes: extendNotes })
      });
      setExtendModalOpen(false);
      setExtendNotes('');
      await loadData();
      alert(res.message);
    } catch (err) {
      alert(err.message);
    }
  };

  const handleCancelSubmit = async (e) => {
    e.preventDefault();
    if (!cancelReason) {
      alert('Alasan pembatalan wajib diisi.');
      return;
    }

    try {
      await apiRequest(`/api/transactions/${selectedTrx.id}/cancel`, {
        method: 'POST',
        body: JSON.stringify({ reason: cancelReason })
      });
      setCancelModalOpen(false);
      setCancelReason('');
      loadData();
    } catch (err) {
      alert(err.message);
    }
  };

  const sendWAReminder = async (trx) => {
    try {
      const res = await apiRequest('/api/wa/reminder', {
        method: 'POST',
        body: JSON.stringify({ transaction_id: trx.id })
      });
      if (res.delivered) {
        alert(res.statusMessage);
      } else if (res.directLink) {
        alert(res.statusMessage);
        window.open(res.directLink, '_blank');
      } else {
        alert(res.statusMessage || 'Pengingat WhatsApp diproses.');
      }
    } catch (err) {
      alert(err.message);
    }
  };

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 bg-white border border-slate-200 rounded-lg p-4 shadow-xs">
        <div>
          <h2 className="text-lg sm:text-xl font-bold text-slate-900 tracking-tight flex items-center gap-2">
            <ReceiptText className="w-5 h-5 text-teal-700" />
            <span>Manajemen Transaksi Pinjaman &amp; Gadai</span>
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Snapshot aturan kontrak aktif: <span className="font-semibold text-slate-700">Policy v{activePolicy?.version || 1}</span> • Perhitungan akurat integer Rupiah
          </p>
        </div>

        {hasPermission('transaction_create') && (
          <button
            onClick={openCreateModal}
            className="flex items-center gap-1.5 px-3.5 py-2 bg-teal-700 hover:bg-teal-800 text-white font-medium text-xs rounded-md shadow-xs transition shrink-0"
          >
            <PlusCircle className="w-4 h-4" />
            <span>Pencairan Pinjaman Baru</span>
          </button>
        )}
      </div>

      {/* Compact Filter Bar */}
      <div className="bg-white border border-slate-200 rounded-lg p-3 shadow-xs flex flex-col md:flex-row items-stretch md:items-center gap-2.5">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            placeholder="Cari No. Transaksi, Nama Nasabah, Kode Nasabah, atau Jaminan..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full bg-slate-50 border border-slate-300 rounded-md pl-9 pr-3 py-1.5 text-xs text-slate-900 placeholder-slate-400 focus:bg-white focus:outline-none focus:ring-1 focus:ring-teal-700 focus:border-teal-700"
          />
        </div>

        <div className="flex gap-2 shrink-0">
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="bg-slate-50 border border-slate-300 rounded-md px-2.5 py-1.5 text-xs text-slate-700 focus:bg-white focus:outline-none focus:ring-1 focus:ring-teal-700 focus:border-teal-700"
          >
            <option value="">Semua Status</option>
            <option value="ACTIVE">Aktif</option>
            <option value="OVERDUE">Terlambat (Denda)</option>
            <option value="PAID">Lunas</option>
            <option value="CANCELLED">Dibatalkan</option>
            <option value="AUCTIONED">Dilelang</option>
          </select>

          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            className="bg-slate-50 border border-slate-300 rounded-md px-2.5 py-1.5 text-xs text-slate-700 focus:bg-white focus:outline-none focus:ring-1 focus:ring-teal-700 focus:border-teal-700"
          >
            <option value="">Semua Jenis</option>
            <option value="GADAI">Gadai Barang</option>
            <option value="PINJAMAN_CICILAN">Pinjaman Cicilan</option>
          </select>
        </div>
      </div>

      {/* Professional Financial Table */}
      <div className="bg-white border border-slate-200 rounded-lg shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="bg-slate-100/80 border-b border-slate-200 text-slate-600 font-semibold text-[11px] uppercase tracking-wider">
                <th className="py-2.5 px-3.5 whitespace-nowrap">No. Transaksi</th>
                <th className="py-2.5 px-3">Nasabah</th>
                <th className="py-2.5 px-3">Barang Jaminan</th>
                <th className="py-2.5 px-3 text-right whitespace-nowrap">Pokok Pinjaman</th>
                <th className="py-2.5 px-3 text-right whitespace-nowrap">Bunga Kontrak</th>
                <th className="py-2.5 px-3 text-right whitespace-nowrap">Sisa Pokok</th>
                <th className="py-2.5 px-3 whitespace-nowrap">Jatuh Tempo</th>
                <th className="py-2.5 px-3 whitespace-nowrap">Status</th>
                <th className="py-2.5 px-3 text-center whitespace-nowrap">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {transactions.map(t => (
                <tr key={t.id} className="hover:bg-slate-50/75 transition-colors">
                  {/* 1. No Transaksi */}
                  <td className="py-2.5 px-3.5 whitespace-nowrap">
                    <div className="font-mono font-semibold text-slate-900 leading-tight">
                      {t.trx_number}
                    </div>
                    <div className="flex items-center gap-1.5 mt-0.5">
                      <span className="text-[10px] text-slate-600 bg-slate-100 px-1.5 py-0.2 rounded border border-slate-200 font-mono">
                        {t.trx_type}
                      </span>
                      {t.config_version !== null && (
                        <span className="text-[10px] text-slate-500 font-medium">
                          v{t.config_version}
                        </span>
                      )}
                    </div>
                  </td>

                  {/* 2. Nasabah */}
                  <td className="py-2.5 px-3 min-w-[140px]">
                    <div className="font-medium text-slate-900 leading-tight">{t.customer_name}</div>
                    <div className="text-[11px] text-slate-500 font-mono mt-0.5">{t.customer_phone}</div>
                  </td>

                  {/* 3. Jaminan */}
                  <td className="py-2.5 px-3 min-w-[150px]">
                    <div className="font-medium text-slate-800 leading-tight">{t.collateral_name || 'Tanpa Jaminan'}</div>
                    {t.collateral_val > 0 && (
                      <div className="text-[11px] text-slate-500 font-mono mt-0.5">
                        Taksir: {formatRupiah(t.collateral_val)}
                      </div>
                    )}
                  </td>

                  {/* 4. Pokok Pinjaman */}
                  <td className="py-2.5 px-3 text-right font-mono font-semibold text-slate-900 whitespace-nowrap">
                    {formatRupiah(t.principal_amount)}
                  </td>

                  {/* 5. Bunga Kontrak */}
                  <td className="py-2.5 px-3 text-right whitespace-nowrap">
                    <div className="font-mono font-medium text-slate-800">
                      {formatRupiah(t.calculation?.calculatedInterest ?? t.interest_amount_total)}
                    </div>
                    <div className="text-[10px] text-slate-500">
                      {t.interest_mode || 'FLAT'} • {t.interest_rate_percent}%
                    </div>
                  </td>

                  {/* 6. Sisa Pokok */}
                  <td className="py-2.5 px-3 text-right font-mono font-bold text-slate-900 whitespace-nowrap">
                    {formatRupiah(t.principal_amount - t.principal_paid)}
                  </td>

                  {/* 7. Jatuh Tempo */}
                  <td className="py-2.5 px-3 whitespace-nowrap">
                    <div className="font-medium text-slate-800">{formatDate(t.due_date)}</div>
                    <div className="text-[11px] text-slate-500">Tenor: {t.tenor_days} hari</div>
                  </td>

                  {/* 8. Status & Denda */}
                  <td className="py-2.5 px-3 whitespace-nowrap">
                    <span className={`inline-flex items-center px-2 py-0.5 rounded text-[11px] font-medium border ${
                      t.status === 'ACTIVE'
                        ? 'bg-slate-100 text-slate-700 border-slate-300'
                        : t.status === 'OVERDUE'
                        ? 'bg-rose-50 text-rose-700 border-rose-200'
                        : t.status === 'PAID'
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        : t.status === 'CANCELLED'
                        ? 'bg-slate-100 text-slate-400 border-slate-200 line-through'
                        : 'bg-amber-50 text-amber-700 border-amber-200'
                    }`}>
                      {t.status}
                    </span>
                    {Number(t.calculation?.remainingPenalty ?? t.current_penalty) > 0 && (
                      <div className="text-[11px] text-rose-600 font-semibold font-mono mt-0.5">
                        Denda: {formatRupiah(t.calculation?.remainingPenalty ?? t.current_penalty)}
                      </div>
                    )}
                  </td>

                  {/* 9. Aksi */}
                  <td className="py-2.5 px-3 text-center whitespace-nowrap">
                    <div className="flex items-center justify-center gap-1">
                      <button
                        onClick={() => { setSelectedTrx(t); setDetailModalOpen(true); }}
                        className="p-1 rounded border border-slate-200 text-slate-600 hover:text-slate-900 hover:bg-slate-100 transition"
                        title="Lihat Detail Transaksi"
                      >
                        <Eye className="w-3.5 h-3.5" />
                      </button>

                      <button
                        onClick={() => { setSelectedTrx(t); setSpkModalOpen(true); }}
                        className="p-1 rounded border border-teal-200 text-teal-700 bg-teal-50/50 hover:bg-teal-100 transition"
                        title="Cetak Surat Perjanjian Kredit (SPK)"
                      >
                        <FileText className="w-3.5 h-3.5" />
                      </button>

                      <button
                        onClick={() => sendWAReminder(t)}
                        className="p-1 rounded border border-emerald-200 text-emerald-700 bg-emerald-50/50 hover:bg-emerald-100 transition"
                        title="Siapkan Pengingat WhatsApp"
                      >
                        <MessageCircle className="w-3.5 h-3.5" />
                      </button>

                      {t.status !== 'PAID' && t.status !== 'CANCELLED' && hasPermission('transaction_extend') && (
                        <button
                          onClick={() => { setSelectedTrx(t); setExtendModalOpen(true); }}
                          className="p-1 rounded border border-amber-200 text-amber-700 bg-amber-50/50 hover:bg-amber-100 transition"
                          title="Perpanjang Tenor Pinjaman"
                        >
                          <Clock className="w-3.5 h-3.5" />
                        </button>
                      )}

                      {t.status !== 'PAID' && t.status !== 'CANCELLED' && hasRole('ADMIN') && (
                        <button
                          onClick={() => { setSelectedTrx(t); setCancelModalOpen(true); }}
                          className="p-1 rounded border border-rose-200 text-rose-700 bg-rose-50/50 hover:bg-rose-100 transition"
                          title="Batalkan Transaksi (Otorisasi Admin)"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
              {transactions.length === 0 && (
                <tr>
                  <td colSpan={9} className="text-center py-10 text-slate-500">
                    Tidak ada transaksi yang cocok dengan kriteria pencarian.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* CREATE LOAN MODAL */}
      <Modal
        isOpen={createModalOpen}
        onClose={() => setCreateModalOpen(false)}
        title="Pencairan Pinjaman / Gadai Baru"
        maxWidth="max-w-3xl"
      >
        {formError && (
          <div className="mb-4 p-3 rounded-md bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
            <span>{formError}</span>
          </div>
        )}

        <form onSubmit={handleCreateSubmit} className="space-y-4 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-slate-700 font-medium mb-1">Jenis Transaksi</label>
              <select
                value={formData.trx_type}
                onChange={(e) => setFormData({ ...formData, trx_type: e.target.value })}
                className="w-full bg-white border border-slate-300 rounded-md px-3 py-2 text-slate-900 focus:outline-none focus:ring-1 focus:ring-teal-700 focus:border-teal-700"
              >
                <option value="GADAI">Gadai Barang / Agunan</option>
                <option value="PINJAMAN_CICILAN">Pinjaman Tunai Cicilan</option>
              </select>
            </div>

            <div>
              <label className="block text-slate-700 font-medium mb-1">Pilih Nasabah</label>
              <select
                value={formData.customer_id}
                onChange={(e) => setFormData({ ...formData, customer_id: e.target.value })}
                required
                className="w-full bg-white border border-slate-300 rounded-md px-3 py-2 text-slate-900 focus:outline-none focus:ring-1 focus:ring-teal-700 focus:border-teal-700"
              >
                <option value="">-- Pilih Nasabah Terdaftar --</option>
                {customers.map(c => (
                  <option key={c.id} value={c.id}>{c.full_name} ({c.customer_code})</option>
                ))}
              </select>
            </div>

            {formData.trx_type === 'GADAI' && (
              <div className="sm:col-span-2">
                <label className="block text-slate-700 font-medium mb-1">Pilih Barang Jaminan (Agunan)</label>
                <select
                  value={formData.collateral_id}
                  onChange={(e) => {
                    const col = collaterals.find(c => String(c.id) === e.target.value);
                    setFormData({
                      ...formData,
                      collateral_id: e.target.value,
                      principal_amount: col ? Math.min(formData.principal_amount, col.max_loan_limit) : formData.principal_amount
                    });
                  }}
                  required
                  className="w-full bg-white border border-slate-300 rounded-md px-3 py-2 text-slate-900 focus:outline-none focus:ring-1 focus:ring-teal-700 focus:border-teal-700"
                >
                  <option value="">-- Pilih Barang Jaminan --</option>
                  {collaterals.map(c => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.type}) - Taksiran: {formatRupiah(c.appraised_value)} (Maks: {formatRupiah(c.max_loan_limit)})
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label className="block text-slate-700 font-medium mb-1">Pokok Pinjaman (Rp)</label>
              <input
                type="number"
                min="50000"
                step="50000"
                value={formData.principal_amount}
                onChange={(e) => setFormData({ ...formData, principal_amount: Math.trunc(Number(e.target.value) || 0) })}
                required
                className="w-full bg-white border border-slate-300 rounded-md px-3 py-2 text-slate-900 font-mono font-bold focus:outline-none focus:ring-1 focus:ring-teal-700 focus:border-teal-700"
              />
            </div>

            <div>
              <label className="block text-slate-700 font-medium mb-1">Tenor (Hari)</label>
              <input
                type="number"
                min="1"
                max="3650"
                value={formData.tenor_days}
                onChange={(e) => setFormData({ ...formData, tenor_days: Math.trunc(Number(e.target.value) || 1) })}
                required
                className="w-full bg-white border border-slate-300 rounded-md px-3 py-2 text-slate-900 focus:outline-none focus:ring-1 focus:ring-teal-700 focus:border-teal-700"
              />
            </div>

            <div>
              <label className="block text-slate-700 font-medium mb-1">Jenis Bunga Kontrak</label>
              <select
                value={formData.interest_mode}
                onChange={(e) => setFormData({ ...formData, interest_mode: e.target.value })}
                className="w-full bg-white border border-slate-300 rounded-md px-3 py-2 text-slate-900 focus:outline-none focus:ring-1 focus:ring-teal-700 focus:border-teal-700"
              >
                <option value="FLAT">Flat (% Pokok Awal)</option>
                <option value="PERCENTAGE">Persentase (% Sisa Pokok)</option>
                <option value="FIXED_AMOUNT">Nominal Tetap (Rp)</option>
              </select>
            </div>

            <div>
              <label className="block text-slate-700 font-medium mb-1">Periode Bunga</label>
              <select
                value={formData.interest_period}
                onChange={(e) => setFormData({ ...formData, interest_period: e.target.value })}
                className="w-full bg-white border border-slate-300 rounded-md px-3 py-2 text-slate-900 focus:outline-none focus:ring-1 focus:ring-teal-700 focus:border-teal-700"
              >
                <option value="DAILY">Harian (1 Hari)</option>
                <option value="WEEKLY">Mingguan (7 Hari)</option>
                <option value="PER_15_DAYS">Per 15 Hari</option>
                <option value="MONTHLY">Bulanan (30 Hari)</option>
              </select>
            </div>

            {formData.interest_mode !== 'FIXED_AMOUNT' ? (
              <div>
                <label className="block text-slate-700 font-medium mb-1">Tarif Bunga (%)</label>
                <input
                  type="number"
                  step="0.1"
                  value={formData.interest_rate_percent}
                  onChange={(e) => setFormData({ ...formData, interest_rate_percent: Number(e.target.value) })}
                  required
                  className="w-full bg-white border border-slate-300 rounded-md px-3 py-2 text-slate-900 focus:outline-none focus:ring-1 focus:ring-teal-700 focus:border-teal-700"
                />
              </div>
            ) : (
              <div>
                <label className="block text-slate-700 font-medium mb-1">Bunga Nominal Tetap (Rp / Periode)</label>
                <input
                  type="number"
                  step="1000"
                  value={formData.interest_fixed_amount}
                  onChange={(e) => setFormData({ ...formData, interest_fixed_amount: Math.trunc(Number(e.target.value) || 0) })}
                  required
                  className="w-full bg-white border border-slate-300 rounded-md px-3 py-2 text-slate-900 font-mono font-bold focus:outline-none focus:ring-1 focus:ring-teal-700 focus:border-teal-700"
                />
              </div>
            )}

            <div>
              <label className="block text-slate-700 font-medium mb-1">Biaya Administrasi (Rp)</label>
              <input
                type="number"
                step="5000"
                value={formData.admin_fee}
                onChange={(e) => setFormData({ ...formData, admin_fee: Math.trunc(Number(e.target.value) || 0) })}
                className="w-full bg-white border border-slate-300 rounded-md px-3 py-2 text-slate-900 font-mono focus:outline-none focus:ring-1 focus:ring-teal-700 focus:border-teal-700"
              />
            </div>

            <div>
              <label className="block text-slate-700 font-medium mb-1">Denda Kontrak (Rp)</label>
              <input
                type="number"
                step="1000"
                value={formData.penalty_amount}
                onChange={(e) => setFormData({ ...formData, penalty_amount: Math.trunc(Number(e.target.value) || 0) })}
                className="w-full bg-white border border-slate-300 rounded-md px-3 py-2 text-slate-900 font-mono focus:outline-none focus:ring-1 focus:ring-teal-700 focus:border-teal-700"
              />
            </div>

            <div>
              <label className="block text-slate-700 font-medium mb-1">Grace Period (Hari)</label>
              <input
                type="number"
                min="0"
                value={formData.grace_period_days}
                onChange={(e) => setFormData({ ...formData, grace_period_days: Math.trunc(Number(e.target.value) || 0) })}
                className="w-full bg-white border border-slate-300 rounded-md px-3 py-2 text-slate-900 focus:outline-none focus:ring-1 focus:ring-teal-700 focus:border-teal-700"
              />
            </div>
          </div>

          <div className="bg-slate-50 p-3.5 rounded-md border border-slate-200 space-y-1.5 text-slate-700 text-xs">
            <div className="font-semibold text-slate-900 text-xs mb-1 flex items-center justify-between">
              <span>Rincian Snapshot Kontrak (Policy v{activePolicy?.version || 1})</span>
              <span className="text-[10px] text-teal-700 font-mono font-medium">Validasi Engine</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-600">Pokok Pinjaman:</span>
              <span className="font-mono font-semibold text-slate-900">{formatRupiah(formData.principal_amount)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-600">Bunga Kontrak ({formData.interest_mode} • {formData.interest_period}):</span>
              <span className="font-mono font-semibold text-slate-900">
                {previewCalc ? formatRupiah(previewCalc.totalInterest) : 'Menghitung...'}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-600">Biaya Administrasi:</span>
              <span className="font-mono text-slate-800">{formatRupiah(formData.admin_fee)}</span>
            </div>
            <div className="flex justify-between pt-1.5 border-t border-slate-200 font-bold text-slate-900">
              <span>Tanggal Jatuh Tempo:</span>
              <span className="text-teal-700 font-mono">{formatDate(calculatedDueDate())}</span>
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setCreateModalOpen(false)}
              className="px-3.5 py-2 bg-white border border-slate-300 text-slate-700 rounded-md hover:bg-slate-50 font-medium transition"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 bg-teal-700 hover:bg-teal-800 text-white font-medium rounded-md shadow-xs disabled:opacity-50 transition"
            >
              {submitting ? 'Memproses...' : 'Cairkan Pinjaman'}
            </button>
          </div>
        </form>
      </Modal>

      {/* EXTEND TENOR MODAL */}
      <Modal
        isOpen={extendModalOpen}
        onClose={() => setExtendModalOpen(false)}
        title="Perpanjangan Tenor Pinjaman"
      >
        <form onSubmit={handleExtendSubmit} className="space-y-4 text-xs">
          <p className="text-slate-700">
            Perpanjang tenor untuk transaksi <strong className="font-mono text-slate-900">{selectedTrx?.trx_number}</strong> ({selectedTrx?.customer_name}).
          </p>

          <div>
            <label className="block text-slate-700 font-medium mb-1">Tambah Tenor (Hari)</label>
            <input
              type="number"
              min="1"
              value={extendDays}
              onChange={(e) => setExtendDays(Number(e.target.value))}
              required
              className="w-full bg-white border border-slate-300 rounded-md px-3 py-2 text-slate-900 focus:outline-none focus:ring-1 focus:ring-teal-700 focus:border-teal-700"
            />
          </div>

          <div>
            <label className="block text-slate-700 font-medium mb-1">Catatan Perpanjangan</label>
            <textarea
              value={extendNotes}
              onChange={(e) => setExtendNotes(e.target.value)}
              placeholder="Contoh: Nasabah memperpanjang masa pinjaman sesuai ketentuan kontrak"
              className="w-full bg-white border border-slate-300 rounded-md px-3 py-2 text-slate-900 h-20 focus:outline-none focus:ring-1 focus:ring-teal-700 focus:border-teal-700"
            ></textarea>
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setExtendModalOpen(false)}
              className="px-3.5 py-2 bg-white border border-slate-300 text-slate-700 rounded-md hover:bg-slate-50 font-medium transition"
            >
              Batal
            </button>
            <button
              type="submit"
              className="px-4 py-2 bg-teal-700 hover:bg-teal-800 text-white font-medium rounded-md shadow-xs transition"
            >
              Simpan Perpanjangan
            </button>
          </div>
        </form>
      </Modal>

      {/* CANCEL MODAL */}
      <Modal
        isOpen={cancelModalOpen}
        onClose={() => setCancelModalOpen(false)}
        title="Otorisasi Pembatalan Transaksi"
      >
        <form onSubmit={handleCancelSubmit} className="space-y-4 text-xs">
          <div className="p-3 bg-rose-50 border border-rose-200 rounded-md text-rose-800 flex items-start gap-2.5">
            <ShieldAlert className="w-5 h-5 shrink-0 text-rose-600 mt-0.5" />
            <div>
              <strong className="block font-semibold">Peringatan Otorisasi Administrator (Admin):</strong>
              Pembatalan akan membalik jurnal pencairan di Buku Kas secara permanen dan melepas agunan.
            </div>
          </div>

          <div>
            <label className="block text-slate-700 font-medium mb-1">Alasan Pembatalan Resmi</label>
            <textarea
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              required
              placeholder="Tuliskan alasan pembatalan transaksi secara rinci..."
              className="w-full bg-white border border-slate-300 rounded-md px-3 py-2 text-slate-900 h-24 focus:outline-none focus:ring-1 focus:ring-teal-700 focus:border-teal-700"
            ></textarea>
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setCancelModalOpen(false)}
              className="px-3.5 py-2 bg-white border border-slate-300 text-slate-700 rounded-md hover:bg-slate-50 font-medium transition"
            >
              Kembali
            </button>
            <button
              type="submit"
              className="px-4 py-2 bg-rose-700 hover:bg-rose-800 text-white font-medium rounded-md shadow-xs transition"
            >
              Konfirmasi Batalkan
            </button>
          </div>
        </form>
      </Modal>

      {/* DETAIL MODAL */}
      {selectedTrx && (
        <Modal
          isOpen={detailModalOpen}
          onClose={() => setDetailModalOpen(false)}
          title={`Detail Transaksi: ${selectedTrx.trx_number}`}
        >
          <div className="space-y-3.5 text-xs">
            <div className="grid grid-cols-2 gap-3 bg-slate-50 p-4 rounded-md border border-slate-200">
              <div>
                <span className="text-slate-500 block text-[11px]">Nama Nasabah</span>
                <span className="font-semibold text-slate-900 text-sm">{selectedTrx.customer_name}</span>
              </div>
              <div className="text-right">
                <span className="text-slate-500 block text-[11px]">Nomor HP / WA</span>
                <span className="font-mono text-slate-800">{selectedTrx.customer_phone}</span>
              </div>
              <div>
                <span className="text-slate-500 block text-[11px]">Pokok Pinjaman</span>
                <span className="font-mono font-bold text-slate-900 text-sm">{formatRupiah(selectedTrx.principal_amount)}</span>
              </div>
              <div className="text-right">
                <span className="text-slate-500 block text-[11px]">Sisa Pokok</span>
                <span className="font-mono font-bold text-slate-900 text-sm">
                  {formatRupiah(selectedTrx.calculation?.remainingPrincipal ?? (selectedTrx.principal_amount - selectedTrx.principal_paid))}
                </span>
              </div>
              <div>
                <span className="text-slate-500 block text-[11px]">Sisa Bunga Kontrak</span>
                <span className="font-mono text-slate-800 font-semibold">{formatRupiah(selectedTrx.calculation?.remainingInterest)}</span>
              </div>
              <div className="text-right">
                <span className="text-slate-500 block text-[11px]">Denda Berjalan</span>
                <span className="font-mono text-rose-700 font-semibold">{formatRupiah(selectedTrx.calculation?.remainingPenalty)}</span>
              </div>
              <div>
                <span className="text-slate-500 block text-[11px]">Tanggal Pencairan</span>
                <span className="text-slate-800 font-medium">{formatDate(selectedTrx.start_date)}</span>
              </div>
              <div className="text-right">
                <span className="text-slate-500 block text-[11px]">Tanggal Jatuh Tempo</span>
                <span className="font-medium text-slate-900">{formatDate(selectedTrx.due_date)}</span>
              </div>
            </div>

            {selectedTrx.policy_snapshot_parsed && (
              <div className="bg-slate-50 p-3 rounded-md border border-slate-200 text-[11px] text-slate-700">
                <div className="font-semibold text-slate-900 mb-0.5">
                  Snapshot Aturan Kontrak (Policy v{selectedTrx.policy_snapshot_parsed.config_version ?? selectedTrx.config_version}):
                </div>
                <div className="text-slate-600">
                  Bunga: {selectedTrx.policy_snapshot_parsed.interest_mode} ({selectedTrx.policy_snapshot_parsed.interest_period}) •
                  Denda: {formatRupiah(selectedTrx.policy_snapshot_parsed.penalty_amount)} ({selectedTrx.policy_snapshot_parsed.penalty_type}, grace {selectedTrx.policy_snapshot_parsed.grace_period_days} hari)
                </div>
              </div>
            )}
          </div>
        </Modal>
      )}

      {selectedTrx && (
        <SPKModal
          transaction={selectedTrx}
          onClose={() => setSpkModalOpen(false)}
        />
      )}
    </div>
  );
}
