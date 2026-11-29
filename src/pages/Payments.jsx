import React, { useState, useEffect } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { apiRequest, generateIdempotencyKey } from '../utils/api';
import { formatRupiah, formatDateTime } from '../utils/formatters';
import { Modal } from '../components/Modal';
import { ReceiptModal } from '../components/ReceiptModal';
import {
  CreditCard,
  PlusCircle,
  Search,
  Printer,
  Camera,
  AlertCircle,
  FileCheck2,
  RotateCcw
} from 'lucide-react';

export function Payments() {
  const { hasPermission, hasRole, lastSyncEvent } = useAuth();
  const [payments, setPayments] = useState([]);
  const [activeLoans, setActiveLoans] = useState([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);

  const [payModalOpen, setPayModalOpen] = useState(false);
  const [receiptModalOpen, setReceiptModalOpen] = useState(false);
  const [selectedReceipt, setSelectedReceipt] = useState(null);

  const [selectedTrxId, setSelectedTrxId] = useState('');
  const [paymentType, setPaymentType] = useState('CICILAN_POKOK');
  const [allocationMode, setAllocationMode] = useState('AUTO'); // 'AUTO' | 'MANUAL'
  const [totalAmount, setTotalAmount] = useState(0);
  const [amountPrincipal, setAmountPrincipal] = useState(0);
  const [amountInterest, setAmountInterest] = useState(0);
  const [amountPenalty, setAmountPenalty] = useState(0);
  const [paymentMethod, setPaymentMethod] = useState('CASH');
  const [notes, setNotes] = useState('');
  const [proofFile, setProofFile] = useState(null);
  const [idempotencyKey, setIdempotencyKey] = useState('');
  const [formError, setFormError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const loadData = async () => {
    try {
      const [payRes, trxRes] = await Promise.all([
        apiRequest(`/api/payments?search=${encodeURIComponent(search)}`),
        apiRequest('/api/transactions?status=ACTIVE,OVERDUE')
      ]);

      if (payRes.payments) setPayments(payRes.payments);
      if (trxRes.transactions) setActiveLoans(trxRes.transactions);
    } catch (err) {
      console.error('Failed to load payments:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [search, lastSyncEvent]);

  const applySuggestedAmounts = (trx, type) => {
    if (!trx || !trx.calculation) return;
    const remPrincipal = trx.calculation.remainingPrincipal || 0;
    const remInterest = trx.calculation.remainingInterest || 0;
    const remPenalty = trx.calculation.remainingPenalty || 0;
    const totalAll = remPrincipal + remInterest + remPenalty;

    if (type === 'PELUNASAN_TOTAL' || type === 'PELUNASAN_DIPERCEPAT') {
      setTotalAmount(totalAll);
      setAmountPrincipal(remPrincipal);
      setAmountInterest(remInterest);
      setAmountPenalty(remPenalty);
    } else if (type === 'BAYAR_BUNGA') {
      setTotalAmount(remInterest);
      setAmountPrincipal(0);
      setAmountInterest(remInterest);
      setAmountPenalty(0);
    } else if (type === 'BAYAR_DENDA') {
      setTotalAmount(remPenalty);
      setAmountPrincipal(0);
      setAmountInterest(0);
      setAmountPenalty(remPenalty);
    } else {
      const partial = Math.min(500000, totalAll);
      setTotalAmount(partial);
      setAmountPrincipal(Math.min(500000, remPrincipal));
      setAmountInterest(0);
      setAmountPenalty(0);
    }
  };

  const openNewPaymentModal = () => {
    const first = activeLoans[0];
    setSelectedTrxId(first?.id || '');
    setPaymentType('CICILAN_POKOK');
    setAllocationMode('AUTO');
    setIdempotencyKey(generateIdempotencyKey('pay'));
    setFormError('');
    setNotes('');
    setProofFile(null);
    if (first) applySuggestedAmounts(first, 'CICILAN_POKOK');
    setPayModalOpen(true);
  };

  const handleLoanSelect = (trxId) => {
    setSelectedTrxId(trxId);
    const trx = activeLoans.find(t => String(t.id) === String(trxId));
    applySuggestedAmounts(trx, paymentType);
  };

  const handleTypeChange = (type) => {
    setPaymentType(type);
    const trx = activeLoans.find(t => String(t.id) === String(selectedTrxId));
    applySuggestedAmounts(trx, type);
  };

  const selectedTrx = activeLoans.find(t => String(t.id) === String(selectedTrxId));
  const totalCalculatedPay = allocationMode === 'AUTO'
    ? Math.trunc(Number(totalAmount) || 0)
    : Math.trunc(Number(amountPrincipal) || 0) + Math.trunc(Number(amountInterest) || 0) + Math.trunc(Number(amountPenalty) || 0);

  const handlePaymentSubmit = async (e) => {
    e.preventDefault();
    setFormError('');
    setSubmitting(true);

    try {
      const body = new FormData();
      body.append('transaction_id', selectedTrxId);
      body.append('payment_type', paymentType);
      body.append('payment_method', paymentMethod);
      body.append('notes', notes);
      body.append('idempotency_key', idempotencyKey);

      if (paymentType === 'PELUNASAN_DIPERCEPAT') {
        body.append('is_early_settlement', 'true');
      }

      if (allocationMode === 'AUTO') {
        body.append('total_amount', Math.trunc(Number(totalAmount) || 0));
      } else {
        body.append('amount_principal', Math.trunc(Number(amountPrincipal) || 0));
        body.append('amount_interest', Math.trunc(Number(amountInterest) || 0));
        body.append('amount_penalty', Math.trunc(Number(amountPenalty) || 0));
      }

      if (proofFile) body.append('proof_image', proofFile);

      const res = await apiRequest('/api/payments', {
        method: 'POST',
        headers: { 'Idempotency-Key': idempotencyKey },
        body
      });

      setPayModalOpen(false);
      await loadData();

      if (res.wa && !res.wa.delivered && res.wa.statusMessage) {
        console.info('[WA Status]', res.wa.statusMessage);
      }

      const receiptRes = await apiRequest(`/api/payments/${res.payment_id}`);
      setSelectedReceipt(receiptRes.payment);
      setReceiptModalOpen(true);
    } catch (err) {
      setFormError(err.message || 'Gagal membukukan pembayaran.');
    } finally {
      setSubmitting(false);
    }
  };

  const openReceipt = async (p) => {
    try {
      const res = await apiRequest(`/api/payments/${p.id}`);
      setSelectedReceipt(res.payment);
      setReceiptModalOpen(true);
    } catch (err) {
      alert(err.message);
    }
  };

  const handleVerify = async (paymentId) => {
    try {
      await apiRequest(`/api/payments/${paymentId}/verify`, { method: 'POST' });
      loadData();
    } catch (err) {
      alert(err.message);
    }
  };

  const handleReverse = async (p) => {
    const reason = prompt(`Otorisasi Admin: Masukkan alasan pembalikan (reversal) untuk kuitansi ${p.receipt_number}:`);
    if (!reason) return;
    try {
      const res = await apiRequest(`/api/payments/${p.id}/reverse`, {
        method: 'POST',
        body: JSON.stringify({ reason })
      });
      alert(res.message);
      loadData();
    } catch (err) {
      alert(err.message);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900 tracking-tight flex items-center gap-2">
            <CreditCard className="w-5 h-5 text-teal-700" />
            <span>Kasir &amp; Pembayaran Pinjaman</span>
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Penerimaan cicilan, pelunasan penuh/dipercepat dengan anti-double payment idempotency dan prioritas alokasi terkonfigurasi.
          </p>
        </div>

        {hasPermission('payment_create') && (
          <button
            onClick={openNewPaymentModal}
            className="flex items-center gap-2 px-4 py-2 bg-teal-600 hover:bg-teal-500 text-white font-semibold text-xs rounded-lg shadow-sm transition"
          >
            <PlusCircle className="w-4 h-4" />
            <span>Input Pembayaran Baru</span>
          </button>
        )}
      </div>

      {/* Search */}
      <div className="bg-white border border-slate-200 rounded-lg p-3 shadow-xs">
        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            placeholder="Cari No Kuitansi, No Transaksi, atau Nama Nasabah..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full bg-slate-50 border border-slate-200 rounded-md pl-9 pr-4 py-1.5 text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:border-teal-500 focus:ring-1 focus:ring-teal-500"
          />
        </div>
      </div>

      {/* Payments Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 uppercase font-semibold text-[10px] tracking-wider">
                <th className="py-2.5 px-3.5">No. Kuitansi</th>
                <th className="py-2.5 px-3.5">No. Transaksi</th>
                <th className="py-2.5 px-3.5">Nasabah</th>
                <th className="py-2.5 px-3.5">Tipe Pembayaran</th>
                <th className="py-2.5 px-3.5 text-right">Rincian (Pokok/Bunga/Denda)</th>
                <th className="py-2.5 px-3.5 text-right">Total Dibayar</th>
                <th className="py-2.5 px-3.5">Waktu &amp; Kasir</th>
                <th className="py-2.5 px-3.5 text-center">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {payments.map(p => (
                <tr key={p.id} className={`hover:bg-slate-50/80 transition ${p.is_reversal ? 'bg-rose-50/40' : ''}`}>
                  <td className="py-2.5 px-3.5 font-mono font-bold text-slate-900">{p.receipt_number}</td>
                  <td className="py-2.5 px-3.5 font-mono font-semibold text-teal-700 whitespace-nowrap">{p.trx_number}</td>
                  <td className="py-2.5 px-3.5 font-medium text-slate-900">{p.customer_name}</td>
                  <td className="py-2.5 px-3.5">
                    <span className={`inline-block px-2 py-0.5 rounded text-[10px] font-semibold border ${
                      p.is_reversal
                        ? 'bg-rose-50 text-rose-700 border-rose-200'
                        : 'bg-slate-100 text-slate-700 border-slate-200'
                    }`}>
                      {p.payment_type}
                    </span>
                  </td>
                  <td className="py-2.5 px-3.5 text-right text-[11px] font-mono">
                    <div className="text-slate-700"><span className="text-slate-400 font-sans">P: </span>{formatRupiah(p.amount_principal)}</div>
                    <div className="text-amber-700"><span className="text-slate-400 font-sans">B: </span>{formatRupiah(p.amount_interest)}</div>
                    {p.amount_penalty > 0 && <div className="text-rose-700 font-bold"><span className="text-rose-400 font-sans">D: </span>{formatRupiah(p.amount_penalty)}</div>}
                  </td>
                  <td className={`py-2.5 px-3.5 text-right font-mono font-bold text-xs ${p.is_reversal ? 'text-rose-600' : 'text-slate-900'}`}>
                    {p.is_reversal ? '-' : ''}{formatRupiah(p.total_paid)}
                  </td>
                  <td className="py-2.5 px-3.5">
                    <div className="text-slate-700">{formatDateTime(p.payment_date)}</div>
                    <div className="text-[10px] text-slate-500 font-semibold">{p.cashier_name || 'Kasir'}</div>
                  </td>
                  <td className="py-2.5 px-3.5 text-center">
                    <div className="flex items-center justify-center gap-1.5">
                      <button
                        onClick={() => openReceipt(p)}
                        className="flex items-center gap-1 px-2 py-1 bg-white hover:bg-slate-50 text-teal-700 border border-slate-200 font-semibold rounded text-xs transition shadow-2xs"
                        title="Buka / Cetak Kuitansi"
                      >
                        <Printer className="w-3.5 h-3.5" />
                        <span>Kuitansi</span>
                      </button>

                      {hasPermission('payment_verify') && p.verified !== 1 && (
                        <button
                          onClick={() => handleVerify(p.id)}
                          className="flex items-center gap-1 px-2 py-1 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 border border-emerald-200 font-semibold rounded text-xs transition"
                          title="Verifikasi Pembayaran"
                        >
                          <FileCheck2 className="w-3.5 h-3.5" />
                        </button>
                      )}

                      {hasRole('ADMIN') && !p.is_reversal && (
                        <button
                          onClick={() => handleReverse(p)}
                          className="flex items-center gap-1 px-2 py-1 bg-rose-50 text-rose-700 hover:bg-rose-100 border border-rose-200 font-semibold rounded text-xs transition"
                          title="Balik Pembayaran (Reversal Admin)"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
              {payments.length === 0 && (
                <tr>
                  <td colSpan={8} className="text-center py-8 text-slate-500">
                    Belum ada riwayat pembayaran yang tercatat.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* INPUT PAYMENT MODAL */}
      <Modal
        isOpen={payModalOpen}
        onClose={() => setPayModalOpen(false)}
        title="Pencatatan Pembayaran Kasir"
        maxWidth="max-w-2xl"
      >
        {formError && (
          <div className="mb-4 p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{formError}</span>
          </div>
        )}

        <form onSubmit={handlePaymentSubmit} className="space-y-4 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div className="sm:col-span-2">
              <label className="block text-slate-700 font-medium mb-1">Pilih Pinjaman (Aktif &amp; Jatuh Tempo)</label>
              <select
                value={selectedTrxId}
                onChange={(e) => handleLoanSelect(e.target.value)}
                required
                className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900 font-medium focus:outline-none focus:border-teal-500"
              >
                <option value="">-- Pilih Pinjaman Nasabah --</option>
                {activeLoans.map(t => (
                  <option key={t.id} value={t.id}>
                    [{t.status}] {t.trx_number} - {t.customer_name} (Total Kewajiban: {formatRupiah(t.calculation?.totalOutstanding ?? (t.principal_amount - t.principal_paid))})
                  </option>
                ))}
              </select>
            </div>

            {selectedTrx?.calculation && (
              <div className="sm:col-span-2 bg-slate-50 border border-slate-200 rounded-lg p-3 grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                <div>
                  <span className="text-slate-500 block">Sisa Pokok</span>
                  <span className="font-mono font-bold text-slate-900">{formatRupiah(selectedTrx.calculation.remainingPrincipal)}</span>
                </div>
                <div>
                  <span className="text-slate-500 block">Sisa Bunga</span>
                  <span className="font-mono font-bold text-amber-700">{formatRupiah(selectedTrx.calculation.remainingInterest)}</span>
                </div>
                <div>
                  <span className="text-slate-500 block">Sisa Denda ({selectedTrx.calculation.daysOverdue}h)</span>
                  <span className="font-mono font-bold text-rose-700">{formatRupiah(selectedTrx.calculation.remainingPenalty)}</span>
                </div>
                <div>
                  <span className="text-slate-500 block">Total Lunas</span>
                  <span className="font-mono font-bold text-teal-700">{formatRupiah(selectedTrx.calculation.totalOutstanding)}</span>
                </div>
              </div>
            )}

            <div>
              <label className="block text-slate-700 font-medium mb-1">Jenis Pembayaran</label>
              <select
                value={paymentType}
                onChange={(e) => handleTypeChange(e.target.value)}
                className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:border-teal-500"
              >
                <option value="CICILAN_POKOK">Cicilan / Pembayaran Sebagian</option>
                <option value="BAYAR_BUNGA">Pembayaran Bunga Saja</option>
                <option value="BAYAR_DENDA">Pembayaran Denda Keterlambatan</option>
                <option value="PERPANJANGAN">Bunga Perpanjangan Tenor</option>
                <option value="PELUNASAN_TOTAL">Pelunasan Total</option>
                <option value="PELUNASAN_DIPERCEPAT">Pelunasan Dipercepat</option>
              </select>
            </div>

            <div>
              <label className="block text-slate-700 font-medium mb-1">Mode Alokasi Nominal</label>
              <select
                value={allocationMode}
                onChange={(e) => setAllocationMode(e.target.value)}
                className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:border-teal-500"
              >
                <option value="AUTO">Otomatis Sesuai Prioritas Aturan Kontrak</option>
                <option value="MANUAL">Input Alokasi Manual (Pokok / Bunga / Denda)</option>
              </select>
            </div>

            {allocationMode === 'AUTO' ? (
              <div className="sm:col-span-2">
                <label className="block text-slate-700 font-medium mb-1">
                  Total Setoran Diterima Kasir (Rp) — Urutan:{' '}
                  <span className="text-teal-700 font-mono font-bold">
                    {(selectedTrx?.calculation?.allocationPriority || ['PENALTY', 'INTEREST', 'PRINCIPAL']).join(' → ')}
                  </span>
                </label>
                <input
                  type="number"
                  min="1"
                  step="1000"
                  value={totalAmount}
                  onChange={(e) => setTotalAmount(Math.trunc(Number(e.target.value) || 0))}
                  required
                  className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900 font-mono font-bold text-sm focus:outline-none focus:border-teal-500"
                />
              </div>
            ) : (
              <>
                <div>
                  <label className="block text-slate-700 font-medium mb-1">Alokasi Pokok (Rp)</label>
                  <input
                    type="number"
                    min="0"
                    step="1000"
                    value={amountPrincipal}
                    onChange={(e) => setAmountPrincipal(Math.trunc(Number(e.target.value) || 0))}
                    className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900 font-mono font-bold focus:outline-none focus:border-teal-500"
                  />
                </div>
                <div>
                  <label className="block text-slate-700 font-medium mb-1">Alokasi Bunga (Rp)</label>
                  <input
                    type="number"
                    min="0"
                    step="1000"
                    value={amountInterest}
                    onChange={(e) => setAmountInterest(Math.trunc(Number(e.target.value) || 0))}
                    className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-amber-700 font-mono font-bold focus:outline-none focus:border-teal-500"
                  />
                </div>
                <div>
                  <label className="block text-slate-700 font-medium mb-1">Alokasi Denda (Rp)</label>
                  <input
                    type="number"
                    min="0"
                    step="1000"
                    value={amountPenalty}
                    onChange={(e) => setAmountPenalty(Math.trunc(Number(e.target.value) || 0))}
                    className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-rose-700 font-mono font-bold focus:outline-none focus:border-teal-500"
                  />
                </div>
              </>
            )}

            <div>
              <label className="block text-slate-700 font-medium mb-1">Metode Pembayaran</label>
              <select
                value={paymentMethod}
                onChange={(e) => setPaymentMethod(e.target.value)}
                className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:border-teal-500"
              >
                <option value="CASH">Tunai (Cash di Kasir)</option>
                <option value="TRANSFER_BANK">Transfer Bank Resmi</option>
                <option value="QRIS">QRIS Dinamis</option>
              </select>
            </div>

            <div>
              <label className="block text-slate-700 font-medium mb-1 flex items-center gap-1.5">
                <Camera className="w-3.5 h-3.5 text-teal-700" />
                <span>Bukti Transfer / Slip (JPG/PNG/PDF max 5MB)</span>
              </label>
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp,application/pdf"
                onChange={(e) => setProofFile(e.target.files[0])}
                className="w-full text-xs text-slate-500 file:mr-3 file:py-1.5 file:px-3 file:rounded-md file:border file:border-slate-300 file:text-xs file:font-medium file:bg-slate-50 file:text-slate-700 hover:file:bg-slate-100"
              />
            </div>
          </div>

          <div className="bg-teal-50/80 p-3.5 rounded-lg border border-teal-200 flex items-center justify-between font-bold text-sm text-teal-900">
            <span>TOTAL DIBAYARKAN ({allocationMode}):</span>
            <span className="font-mono text-base font-extrabold text-teal-800">{formatRupiah(totalCalculatedPay)}</span>
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setPayModalOpen(false)}
              className="px-4 py-2 bg-white border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-50 font-medium text-xs transition"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={submitting || totalCalculatedPay <= 0}
              className="px-5 py-2 bg-teal-600 hover:bg-teal-500 text-white font-semibold text-xs rounded-lg shadow-sm transition disabled:opacity-50"
            >
              {submitting ? 'Memproses...' : 'Terbitkan Kuitansi & Simpan'}
            </button>
          </div>
        </form>
      </Modal>

      {selectedReceipt && (
        <ReceiptModal
          payment={selectedReceipt}
          onClose={() => setReceiptModalOpen(false)}
        />
      )}
    </div>
  );
}
