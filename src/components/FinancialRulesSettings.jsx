import React, { useState, useEffect } from 'react';
import { apiRequest } from '../utils/api';
import { formatRupiah, formatDateTime } from '../utils/formatters';
import {
  Sliders,
  Save,
  Lock,
  CheckCircle,
  AlertCircle,
  History,
  ArrowUp,
  ArrowDown,
  Calculator,
  ShieldAlert
} from 'lucide-react';

const INTEREST_MODE_LABELS = {
  FLAT: 'Flat (% Pokok Awal per Periode)',
  PERCENTAGE: 'Persentase (% Sisa Pokok Berjalan)',
  FIXED_AMOUNT: 'Nominal Tetap (Rupiah per Periode)'
};

const INTEREST_PERIOD_LABELS = {
  DAILY: 'Harian (1 Hari / Periode)',
  WEEKLY: 'Mingguan (7 Hari / Periode)',
  PER_15_DAYS: 'Per 15 Hari',
  MONTHLY: 'Bulanan (30 Hari / Periode)'
};

const PENALTY_TYPE_LABELS = {
  ONCE: 'Satu Kali per Periode Keterlambatan',
  DAILY: 'Harian (Dikalikan Jumlah Hari Terlambat)',
  LEGACY_PERCENT_DAILY: 'Legacy (% Harian Kontrak Lama)'
};

const ROUNDING_LABELS = {
  NONE: 'Tanpa Pembulatan Tambahan (Rp 1 Utuh)',
  NEAREST_100: 'Kelipatan Rp 100 Terdekat',
  NEAREST_500: 'Kelipatan Rp 500 Terdekat',
  NEAREST_1000: 'Kelipatan Rp 1.000 Terdekat',
  UP_100: 'Bulatkan ke Atas Rp 100',
  UP_1000: 'Bulatkan ke Atas Rp 1.000',
  DOWN_1000: 'Bulatkan ke Bawah Rp 1.000'
};

const BUCKET_LABELS = {
  PENALTY: 'Denda & Bunga Keterlambatan',
  INTEREST: 'Bunga / Sewa Modal Kontrak',
  PRINCIPAL: 'Pokok Pinjaman'
};

export function FinancialRulesSettings() {
  const [config, setConfig] = useState(null);
  const [version, setVersion] = useState(1);
  const [canEdit, setCanEdit] = useState(false);
  const [history, setHistory] = useState([]);
  const [changeNote, setChangeNote] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  // Live simulator inputs & output
  const [simPrincipal, setSimPrincipal] = useState(5000000);
  const [simTenor, setSimTenor] = useState(30);
  const [simDaysOverdue, setSimDaysOverdue] = useState(10);
  const [simResult, setSimResult] = useState(null);

  const loadConfigAndHistory = async () => {
    setError('');
    try {
      const [cfgRes, histRes] = await Promise.all([
        apiRequest('/api/financial/config'),
        apiRequest('/api/financial/config/history')
      ]);

      if (cfgRes.active) {
        setConfig(cfgRes.active.config);
        setVersion(cfgRes.active.version);
        setCanEdit(Boolean(cfgRes.can_edit));
      }
      if (histRes.history) {
        setHistory(histRes.history);
      }
    } catch (err) {
      setError(err.message || 'Gagal memuat konfigurasi finansial.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadConfigAndHistory();
  }, []);

  // Run preview via backend engine whenever config or simulator parameters change
  useEffect(() => {
    if (!config) return;
    let cancelled = false;

    const timer = setTimeout(async () => {
      try {
        const res = await apiRequest('/api/financial/config/preview', {
          method: 'POST',
          body: JSON.stringify({
            principal_amount: Number(simPrincipal) || 0,
            tenor_days: Number(simTenor) || 30,
            days_overdue: Number(simDaysOverdue) || 0,
            candidate_config: config
          })
        });
        if (!cancelled) setSimResult(res);
      } catch {
        // Ignore transient invalid partial typing while editing
      }
    }, 250);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [config, simPrincipal, simTenor, simDaysOverdue]);

  const movePriority = (index, direction) => {
    if (!canEdit || !config) return;
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= config.payment_allocation_priority.length) return;
    const copy = [...config.payment_allocation_priority];
    const [moved] = copy.splice(index, 1);
    copy.splice(targetIdx, 0, moved);
    setConfig({ ...config, payment_allocation_priority: copy });
  };

  const handleSave = async (e) => {
    e.preventDefault();
    if (!canEdit) return;
    setError('');
    setSuccess('');
    setSaving(true);

    try {
      const res = await apiRequest('/api/financial/config', {
        method: 'PUT',
        body: JSON.stringify({
          ...config,
          change_note: changeNote
        })
      });
      setSuccess(res.message || 'Konfigurasi finansial berhasil diperbarui.');
      setChangeNote('');
      await loadConfigAndHistory();
    } catch (err) {
      setError(err.message || 'Gagal menyimpan konfigurasi finansial.');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return <div className="p-8 text-center text-slate-400 text-xs">Memuat konfigurasi aturan finansial...</div>;
  }

  if (!config) {
    return (
      <div className="p-4 rounded-2xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs flex items-center gap-2">
        <AlertCircle className="w-4 h-4" />
        <span>{error || 'Anda tidak memiliki akses melihat konfigurasi finansial.'}</span>
      </div>
    );
  }

  return (
    <div className="space-y-5 text-xs">
      {/* Status & Mode Banner */}
      <div className={`p-4 rounded-lg border flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
        canEdit
          ? 'bg-teal-50 border-teal-200 text-teal-900'
          : 'bg-amber-50 border-amber-200 text-amber-900'
      }`}>
        <div className="flex items-start gap-2.5">
          {canEdit ? <Sliders className="w-4 h-4 text-teal-700 shrink-0 mt-0.5" /> : <Lock className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />}
          <div>
            <div className="font-bold text-sm">
              {canEdit
                ? `Konfigurasi Aturan Finansial Aktif (Versi v${version})`
                : `Mode Lihat Saja — Aturan Finansial Aktif (Versi v${version})`}
            </div>
            <p className="text-[11px] opacity-85 mt-0.5">
              {canEdit
                ? 'Perubahan aturan hanya berlaku untuk pinjaman baru ke depan. Kontrak pinjaman lama tetap menggunakan snapshot aturan saat kontrak dibuat.'
                : 'Hanya Admin yang diizinkan mengubah aturan bunga, denda, dan prioritas pembayaran.'}
            </p>
          </div>
        </div>
        <span className="px-2.5 py-0.5 rounded bg-white border border-teal-200 font-mono text-[11px] font-bold text-teal-800 self-start sm:self-center shadow-2xs">
          POLICY v{version}
        </span>
      </div>

      {error && (
        <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {success && (
        <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 flex items-center gap-2">
          <CheckCircle className="w-4 h-4 shrink-0" />
          <span>{success}</span>
        </div>
      )}

      <form onSubmit={handleSave} className="space-y-5">
        {/* 1. PENGATURAN BUNGA */}
        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4 shadow-xs">
          <div>
            <h3 className="font-bold text-slate-900 text-sm">1. Pengaturan Bunga Default Kontrak</h3>
            <p className="text-[11px] text-slate-500">
              Menentukan jenis, periode, besaran default, dan cara hitung bunga saat transaksi baru dibuat.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
            <div>
              <label className="block text-slate-700 font-medium mb-1">Jenis Bunga</label>
              <select
                disabled={!canEdit}
                value={config.default_interest_mode}
                onChange={(e) => setConfig({ ...config, default_interest_mode: e.target.value })}
                className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:border-teal-500 disabled:opacity-60"
              >
                {Object.entries(INTEREST_MODE_LABELS).map(([k, lbl]) => (
                  <option key={k} value={k}>{lbl}</option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-slate-700 font-medium mb-1">Periode Bunga</label>
              <select
                disabled={!canEdit}
                value={config.default_interest_period}
                onChange={(e) => setConfig({ ...config, default_interest_period: e.target.value })}
                className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:border-teal-500 disabled:opacity-60"
              >
                {Object.entries(INTEREST_PERIOD_LABELS).map(([k, lbl]) => (
                  <option key={k} value={k}>{lbl}</option>
                ))}
              </select>
            </div>

            {config.default_interest_mode !== 'FIXED_AMOUNT' ? (
              <div>
                <label className="block text-slate-700 font-medium mb-1">Besaran Bunga (%)</label>
                <input
                  type="number"
                  step="0.05"
                  min="0"
                  max="100"
                  disabled={!canEdit}
                  value={config.default_interest_rate_percent}
                  onChange={(e) => setConfig({ ...config, default_interest_rate_percent: Number(e.target.value) })}
                  className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900 font-mono font-bold focus:outline-none focus:border-teal-500 disabled:opacity-60"
                />
              </div>
            ) : (
              <div>
                <label className="block text-slate-700 font-medium mb-1">Bunga Nominal Tetap (Rp / Periode)</label>
                <input
                  type="number"
                  step="1000"
                  min="0"
                  disabled={!canEdit}
                  value={config.default_interest_fixed_amount}
                  onChange={(e) => setConfig({ ...config, default_interest_fixed_amount: Math.trunc(Number(e.target.value) || 0) })}
                  className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900 font-mono font-bold focus:outline-none focus:border-teal-500 disabled:opacity-60"
                />
              </div>
            )}

            <div>
              <label className="block text-slate-700 font-medium mb-1">Perhitungan Pecahan Tenor</label>
              <select
                disabled={!canEdit}
                value={config.period_calculation_mode}
                onChange={(e) => setConfig({ ...config, period_calculation_mode: e.target.value })}
                className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:border-teal-500 disabled:opacity-60"
              >
                <option value="FULL_PERIOD">Penuh per Periode (Ceil)</option>
                <option value="PROPORTIONAL">Proporsional Harian</option>
              </select>
            </div>
          </div>
        </div>

        {/* 2. PENGATURAN DENDA & KETERLAMBATAN */}
        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4 shadow-xs">
          <div>
            <h3 className="font-bold text-slate-900 text-sm">2. Pengaturan Denda &amp; Tambahan Bunga Keterlambatan</h3>
            <p className="text-[11px] text-slate-500">
              Default usaha: Denda Rp 10.000 mulai hari keterlambatan ke-1 sekali per periode, tambahan bunga dimulai setelah terlambat &gt; 7 hari.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
            <div>
              <label className="block text-slate-700 font-medium mb-1">Nominal Denda Dasar (Rp Integer)</label>
              <input
                type="number"
                step="1000"
                min="0"
                disabled={!canEdit}
                value={config.penalty_amount}
                onChange={(e) => setConfig({ ...config, penalty_amount: Math.trunc(Number(e.target.value) || 0) })}
                className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900 font-mono font-bold focus:outline-none focus:border-teal-500 disabled:opacity-60"
              />
            </div>

            <div>
              <label className="block text-slate-700 font-medium mb-1">Hari Mulai Kena Denda (Hari Terlambat ke-)</label>
              <input
                type="number"
                min="1"
                max="365"
                disabled={!canEdit}
                value={config.penalty_start_day}
                onChange={(e) => setConfig({ ...config, penalty_start_day: Math.max(1, Math.trunc(Number(e.target.value) || 1)) })}
                className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900 font-mono font-bold focus:outline-none focus:border-teal-500 disabled:opacity-60"
              />
            </div>

            <div>
              <label className="block text-slate-700 font-medium mb-1">Jenis Pembebanan Denda</label>
              <select
                disabled={!canEdit}
                value={config.penalty_type}
                onChange={(e) => setConfig({ ...config, penalty_type: e.target.value })}
                className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:border-teal-500 disabled:opacity-60"
              >
                <option value="ONCE">{PENALTY_TYPE_LABELS.ONCE}</option>
                <option value="DAILY">{PENALTY_TYPE_LABELS.DAILY}</option>
              </select>
            </div>

            <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 flex items-center justify-between">
              <div>
                <div className="font-semibold text-slate-800">Tambahan Bunga Keterlambatan</div>
                <div className="text-[10px] text-slate-500">Mengikuti tarif &amp; metode kontrak pinjaman</div>
              </div>
              <input
                type="checkbox"
                disabled={!canEdit}
                checked={Boolean(config.overdue_interest_enabled)}
                onChange={(e) => setConfig({ ...config, overdue_interest_enabled: e.target.checked })}
                className="w-4 h-4 accent-teal-600 cursor-pointer"
              />
            </div>

            <div>
              <label className="block text-slate-700 font-medium mb-1">Batas Hari Sebelum Tambahan Bunga (&gt; N hari)</label>
              <input
                type="number"
                min="0"
                max="365"
                disabled={!canEdit || !config.overdue_interest_enabled}
                value={config.overdue_interest_after_days}
                onChange={(e) => setConfig({ ...config, overdue_interest_after_days: Math.max(0, Math.trunc(Number(e.target.value) || 0)) })}
                className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900 font-mono font-bold focus:outline-none focus:border-teal-500 disabled:opacity-50"
              />
              <span className="text-[10px] text-slate-500">Default 7 &rarr; mulai berjalan di hari ke-8 keterlambatan efektif.</span>
            </div>

            <div>
              <label className="block text-slate-700 font-medium mb-1">Metode Hitung Tambahan Bunga</label>
              <select
                disabled={!canEdit || !config.overdue_interest_enabled}
                value={config.overdue_interest_period_mode}
                onChange={(e) => setConfig({ ...config, overdue_interest_period_mode: e.target.value })}
                className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:border-teal-500 disabled:opacity-50"
              >
                <option value="PROPORTIONAL">Proporsional Harian Sesuai Kontrak</option>
                <option value="FULL_PERIOD">Penuh per Periode Kontrak (Ceil)</option>
              </select>
            </div>
          </div>
        </div>

        {/* 3. MASA TENGGANG & PEMBULATAN */}
        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4 shadow-xs">
          <h3 className="font-bold text-slate-900 text-sm">3. Masa Tenggang &amp; Kebijakan Pembulatan</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-slate-700 font-medium mb-1">Masa Tenggang / Grace Period (Hari)</label>
              <input
                type="number"
                min="0"
                max="90"
                disabled={!canEdit}
                value={config.grace_period_days}
                onChange={(e) => setConfig({ ...config, grace_period_days: Math.max(0, Math.trunc(Number(e.target.value) || 0)) })}
                className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900 font-mono font-bold focus:outline-none focus:border-teal-500 disabled:opacity-60"
              />
              <span className="text-[10px] text-slate-500">0 = langsung dihitung terlambat tepat keesokan hari setelah jatuh tempo.</span>
            </div>

            <div>
              <label className="block text-slate-700 font-medium mb-1">Kebijakan Pembulatan Rupiah</label>
              <select
                disabled={!canEdit}
                value={config.rounding_policy}
                onChange={(e) => setConfig({ ...config, rounding_policy: e.target.value })}
                className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:border-teal-500 disabled:opacity-60"
              >
                {Object.entries(ROUNDING_LABELS).map(([k, lbl]) => (
                  <option key={k} value={k}>{lbl}</option>
                ))}
              </select>
            </div>
          </div>
        </div>

        {/* 4. PENGATURAN PEMBAYARAN & PRIORITAS ALOKASI */}
        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4 shadow-xs">
          <h3 className="font-bold text-slate-900 text-sm">4. Pengaturan Pembayaran &amp; Prioritas Alokasi</h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-3">
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 flex items-center justify-between">
                <div>
                  <div className="font-semibold text-slate-800">Izinkan Pembayaran Sebagian (Cicilan)</div>
                  <div className="text-[10px] text-slate-500">Jika nonaktif, pembayaran harus langsung pelunasan penuh</div>
                </div>
                <input
                  type="checkbox"
                  disabled={!canEdit}
                  checked={Boolean(config.allow_partial_payment)}
                  onChange={(e) => setConfig({ ...config, allow_partial_payment: e.target.checked })}
                  className="w-4 h-4 accent-teal-600"
                />
              </div>

              <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 flex items-center justify-between">
                <div>
                  <div className="font-semibold text-slate-800">Izinkan Pelunasan Dipercepat</div>
                  <div className="text-[10px] text-slate-500">Membolehkan nasabah melunasi sebelum tanggal jatuh tempo</div>
                </div>
                <input
                  type="checkbox"
                  disabled={!canEdit}
                  checked={Boolean(config.allow_early_settlement)}
                  onChange={(e) => setConfig({ ...config, allow_early_settlement: e.target.checked })}
                  className="w-4 h-4 accent-teal-600"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-700 font-medium mb-1">Bunga Pelunasan Dipercepat</label>
                  <select
                    disabled={!canEdit || !config.allow_early_settlement}
                    value={config.early_settlement_interest_mode}
                    onChange={(e) => setConfig({ ...config, early_settlement_interest_mode: e.target.value })}
                    className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-2 text-slate-900 focus:outline-none focus:border-teal-500 disabled:opacity-50"
                  >
                    <option value="FULL_CONTRACT_INTEREST">Bunga Kontrak Penuh</option>
                    <option value="PRORATED_TO_DATE">Proporsional Hari Berjalan</option>
                    <option value="NO_INTEREST">Tanpa Tambahan Bunga Sisa</option>
                  </select>
                </div>

                <div>
                  <label className="block text-slate-700 font-medium mb-1">Diskon Bunga Dipercepat (%)</label>
                  <input
                    type="number"
                    min="0"
                    max="100"
                    step="1"
                    disabled={!canEdit || !config.allow_early_settlement}
                    value={config.early_settlement_discount_percent}
                    onChange={(e) => setConfig({ ...config, early_settlement_discount_percent: Number(e.target.value) || 0 })}
                    className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900 font-mono font-bold focus:outline-none focus:border-teal-500 disabled:opacity-50"
                  />
                </div>
              </div>
            </div>

            {/* Priority allocation ordering */}
            <div className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 space-y-2.5">
              <div className="font-semibold text-slate-800">Urutan Prioritas Alokasi Pembayaran</div>
              <p className="text-[11px] text-slate-500">
                Setiap setoran otomatis yang dicatat kasir akan dipotong secara berurutan dari #1 ke #3.
              </p>
              <div className="space-y-1.5">
                {(config.payment_allocation_priority || []).map((bucket, idx) => (
                  <div
                    key={bucket}
                    className="flex items-center justify-between bg-white border border-slate-200 rounded-md px-3 py-1.5 shadow-2xs"
                  >
                    <div className="flex items-center gap-2">
                      <span className="w-5 h-5 rounded bg-teal-50 text-teal-800 border border-teal-200 font-bold flex items-center justify-center text-xs">
                        {idx + 1}
                      </span>
                      <span className="font-semibold text-slate-800 text-xs">{BUCKET_LABELS[bucket] || bucket}</span>
                    </div>
                    {canEdit && (
                      <div className="flex gap-1">
                        <button
                          type="button"
                          onClick={() => movePriority(idx, -1)}
                          disabled={idx === 0}
                          className="p-1 rounded bg-slate-50 border border-slate-200 text-slate-600 hover:bg-slate-100 disabled:opacity-30"
                          title="Naikkan prioritas"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => movePriority(idx, 1)}
                          disabled={idx === 2}
                          className="p-1 rounded bg-slate-50 border border-slate-200 text-slate-600 hover:bg-slate-100 disabled:opacity-30"
                          title="Turunkan prioritas"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* LIVE BACKEND SIMULATOR */}
        <div className="bg-white border border-teal-200 rounded-lg p-5 space-y-3.5 bg-teal-50/15 shadow-xs">
          <div className="flex items-center gap-2">
            <Calculator className="w-4 h-4 text-teal-700" />
            <h3 className="font-bold text-slate-900 text-sm">Simulasi Langsung Engine Finansial (Integer Rupiah)</h3>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-slate-600 mb-1 font-medium">Simulasi Pokok (Rp)</label>
              <input
                type="number"
                step="100000"
                value={simPrincipal}
                onChange={(e) => setSimPrincipal(Number(e.target.value))}
                className="w-full bg-white border border-slate-300 rounded-lg px-3 py-1.5 text-slate-900 font-mono font-bold focus:outline-none focus:border-teal-500"
              />
            </div>
            <div>
              <label className="block text-slate-600 mb-1 font-medium">Tenor (Hari)</label>
              <input
                type="number"
                value={simTenor}
                onChange={(e) => setSimTenor(Number(e.target.value))}
                className="w-full bg-white border border-slate-300 rounded-lg px-3 py-1.5 text-slate-900 font-mono focus:outline-none focus:border-teal-500"
              />
            </div>
            <div>
              <label className="block text-slate-600 mb-1 font-medium">Uji Keterlambatan (Hari)</label>
              <input
                type="number"
                min="0"
                max="27"
                value={simDaysOverdue}
                onChange={(e) => setSimDaysOverdue(Number(e.target.value))}
                className="w-full bg-white border border-slate-300 rounded-lg px-3 py-1.5 text-slate-900 font-mono focus:outline-none focus:border-teal-500"
              />
            </div>
          </div>

          {simResult && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-white p-3.5 rounded-lg border border-slate-200">
              <div>
                <span className="text-slate-500 block text-[11px]">Bunga Kontrak Normal:</span>
                <span className="font-mono font-bold text-teal-700 text-sm">{formatRupiah(simResult.interest.totalInterest)}</span>
              </div>
              <div>
                <span className="text-slate-500 block text-[11px]">Terlambat Hari ke-1:</span>
                <span className="font-mono font-bold text-amber-700 text-sm">{formatRupiah(simResult.samples.day1.totalPenaltyAndOverdueInterest)}</span>
              </div>
              <div>
                <span className="text-slate-500 block text-[11px]">Terlambat Hari ke-7:</span>
                <span className="font-mono font-bold text-amber-700 text-sm">{formatRupiah(simResult.samples.day7.totalPenaltyAndOverdueInterest)}</span>
              </div>
              <div>
                <span className="text-slate-500 block text-[11px]">Terlambat {simDaysOverdue} Hari:</span>
                <span className="font-mono font-bold text-rose-700 text-sm">{formatRupiah(simResult.samples.custom.totalPenaltyAndOverdueInterest)}</span>
                <span className="block text-[10px] text-slate-500">
                  (Denda: {formatRupiah(simResult.samples.custom.basePenaltyAmount)} + Bunga Telat: {formatRupiah(simResult.samples.custom.overdueInterestAmount)})
                </span>
              </div>
            </div>
          )}
        </div>

        {/* ADMIN SAVE BAR */}
        {canEdit && (
          <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col sm:flex-row items-stretch sm:items-end gap-3 shadow-xs">
            <div className="flex-1">
              <label className="block text-slate-700 font-medium mb-1">Alasan / Catatan Perubahan Aturan</label>
              <input
                type="text"
                placeholder="Contoh: Penyesuaian denda harian dan masa tenggang 2027"
                value={changeNote}
                onChange={(e) => setChangeNote(e.target.value)}
                required
                className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:border-teal-500"
              />
            </div>
            <button
              type="submit"
              disabled={saving}
              className="flex items-center justify-center gap-2 px-5 py-2.5 bg-teal-600 hover:bg-teal-500 text-white font-semibold text-xs rounded-lg shadow-sm transition disabled:opacity-50"
            >
              <Save className="w-4 h-4" />
              <span>{saving ? 'Menyimpan...' : 'Simpan Versi Aturan Baru'}</span>
            </button>
          </div>
        )}
      </form>

      {/* CONFIGURATION VERSION HISTORY */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3 shadow-xs">
        <div className="flex items-center gap-2">
          <History className="w-4 h-4 text-teal-700" />
          <h3 className="font-bold text-slate-900 text-sm">Riwayat Perubahan Aturan Finansial (Audit Versi)</h3>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-600 uppercase font-semibold text-[10px]">
                <th className="py-2.5 px-3">Versi</th>
                <th className="py-2.5 px-3">Waktu Perubahan</th>
                <th className="py-2.5 px-3">Diubah Oleh</th>
                <th className="py-2.5 px-3">Ringkasan Aturan</th>
                <th className="py-2.5 px-3">Catatan</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {history.map(item => (
                <tr key={item.version} className="hover:bg-slate-50">
                  <td className="py-2.5 px-3 whitespace-nowrap">
                    <span className={`px-2 py-0.5 rounded text-[10px] font-bold border ${
                      item.is_active
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        : 'bg-slate-100 text-slate-600 border-slate-200'
                    }`}>
                      v{item.version} {item.is_active ? 'AKTIF' : ''}
                    </span>
                  </td>
                  <td className="py-2.5 px-3 text-slate-600 whitespace-nowrap">{formatDateTime(item.created_at)}</td>
                  <td className="py-2.5 px-3 font-semibold text-slate-800">{item.changed_by_name || 'SYSTEM'}</td>
                  <td className="py-2.5 px-3 text-slate-700">
                    <div>
                      Bunga: <strong>{item.config.default_interest_mode}</strong> ({item.config.default_interest_period}) —{' '}
                      {item.config.default_interest_mode === 'FIXED_AMOUNT'
                        ? formatRupiah(item.config.default_interest_fixed_amount)
                        : `${item.config.default_interest_rate_percent}%`}
                    </div>
                    <div className="text-[11px] text-slate-500 font-mono">
                      Denda: {formatRupiah(item.config.penalty_amount)} ({item.config.penalty_type}, mulai h+{item.config.penalty_start_day}, grace {item.config.grace_period_days}h)
                      {' | '}Bunga Telat: {item.config.overdue_interest_enabled ? `> ${item.config.overdue_interest_after_days}h` : 'Nonaktif'}
                    </div>
                  </td>
                  <td className="py-2.5 px-3 text-slate-500 max-w-xs">{item.change_note}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
