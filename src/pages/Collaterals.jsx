import React, { useState, useEffect } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { apiRequest, getAuthenticatedFileUrl } from '../utils/api';
import { formatRupiah, formatDate } from '../utils/formatters';
import { Modal } from '../components/Modal';
import {
  ShieldCheck,
  PlusCircle,
  Search,
  Camera,
  Gavel,
  CheckCircle,
  AlertCircle,
  MapPin,
  Box,
  Eye
} from 'lucide-react';

export function Collaterals() {
  const { hasPermission, hasRole, lastSyncEvent } = useAuth();
  const [collaterals, setCollaterals] = useState([]);
  const [customers, setCustomers] = useState([]);
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');

  // Modals
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [detailModalOpen, setDetailModalOpen] = useState(false);
  const [auctionModalOpen, setAuctionModalOpen] = useState(false);
  const [selectedCol, setSelectedCol] = useState(null);

  // Add Form
  const [formData, setFormData] = useState({
    customer_id: '',
    type: 'EMAS_PERHIASAN',
    name: '',
    description: '',
    serial_number: '',
    condition: 'Sangat Baik',
    appraised_value: 1000000,
    max_loan_limit: 800000,
    storage_location: 'Brankas A - Kotak 01'
  });
  const [photoFiles, setPhotoFiles] = useState([]);
  const [formError, setFormError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Auction Form
  const [auctionProceeds, setAuctionProceeds] = useState(0);
  const [buyerName, setBuyerName] = useState('');

  const loadData = async () => {
    try {
      const [colRes, custRes] = await Promise.all([
        apiRequest(`/api/collaterals?search=${encodeURIComponent(search)}&type=${typeFilter}&status=${statusFilter}`),
        apiRequest('/api/customers')
      ]);
      if (colRes.collaterals) setCollaterals(colRes.collaterals);
      if (custRes.customers) setCustomers(custRes.customers);
    } catch (err) {
      console.error('Failed to load collaterals:', err);
    }
  };

  useEffect(() => {
    loadData();
  }, [search, typeFilter, statusFilter, lastSyncEvent]);

  const handleAddSubmit = async (e) => {
    e.preventDefault();
    setFormError('');
    setSubmitting(true);

    try {
      const body = new FormData();
      Object.keys(formData).forEach(k => body.append(k, formData[k]));
      photoFiles.forEach(file => body.append('photos', file));

      await apiRequest('/api/collaterals', {
        method: 'POST',
        body
      });

      setAddModalOpen(false);
      setFormData({
        customer_id: '', type: 'EMAS_PERHIASAN', name: '', description: '',
        serial_number: '', condition: 'Sangat Baik', appraised_value: 1000000,
        max_loan_limit: 800000, storage_location: 'Brankas A - Kotak 01'
      });
      setPhotoFiles([]);
      loadData();
    } catch (err) {
      setFormError(err.message || 'Gagal menyimpan barang jaminan.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleAuctionSubmit = async (e) => {
    e.preventDefault();
    try {
      if (hasRole('ADMIN')) {
        await apiRequest(`/api/collaterals/${selectedCol.id}/auction`, {
          method: 'POST',
          body: JSON.stringify({
            auction_proceeds: auctionProceeds,
            buyer_name: buyerName
          })
        });
      } else {
        await apiRequest(`/api/collaterals/${selectedCol.id}/auction-request`, {
          method: 'POST',
          body: JSON.stringify({
            reason: `Ajuan lelang taksiran Rp ${auctionProceeds} - Pembeli: ${buyerName || 'Umum'}`
          })
        });
        alert('Pengajuan lelang dikirim ke Admin untuk otorisasi.');
      }
      setAuctionModalOpen(false);
      loadData();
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
            <ShieldCheck className="w-5 h-5 text-teal-700" />
            <span>Inventaris Barang Jaminan (Agunan)</span>
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Pencatatan fisik barang jaminan, taksiran nilai, lokasi brankas, dan pengelolaan lelang.
          </p>
        </div>

        {hasPermission('collateral_create') && (
          <button
            onClick={() => setAddModalOpen(true)}
            className="flex items-center gap-2 px-4 py-2 bg-teal-600 hover:bg-teal-500 text-white font-semibold text-xs rounded-lg shadow-sm transition"
          >
            <PlusCircle className="w-4 h-4" />
            <span>Input &amp; Taksir Jaminan Baru</span>
          </button>
        )}
      </div>

      {/* Filter Bar */}
      <div className="bg-white border border-slate-200 rounded-lg p-3 shadow-xs flex flex-col md:flex-row items-stretch md:items-center gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            placeholder="Cari nama barang, no seri / rangka, atau nama nasabah..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full bg-slate-50 border border-slate-200 rounded-md pl-9 pr-4 py-1.5 text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:border-teal-500 focus:ring-1 focus:ring-teal-500"
          />
        </div>

        <div className="flex gap-2">
          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            className="bg-white border border-slate-200 rounded-md px-3 py-1.5 text-xs text-slate-700 focus:outline-none focus:border-teal-500"
          >
            <option value="">Semua Kategori</option>
            <option value="EMAS_PERHIASAN">Emas &amp; Logam Mulia</option>
            <option value="KENDARAAN_MOTOR">Kendaraan Motor</option>
            <option value="KENDARAAN_MOBIL">Kendaraan Mobil</option>
            <option value="ELEKTRONIK_HP_LAPTOP">Elektronik / Laptop / HP</option>
            <option value="SERTIFIKAT">Sertifikat Tanah / Bangunan</option>
          </select>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="bg-white border border-slate-200 rounded-md px-3 py-1.5 text-xs text-slate-700 focus:outline-none focus:border-teal-500"
          >
            <option value="">Semua Status</option>
            <option value="STORED">Tersimpan di Brankas</option>
            <option value="RELEASED">Sudah Dilepas (Lunas)</option>
            <option value="AUCTIONED">Sudah Dilelang</option>
          </select>
        </div>
      </div>

      {/* Collaterals Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {collaterals.map(col => (
          <div key={col.id} className="bg-white border border-slate-200 rounded-lg overflow-hidden shadow-xs flex flex-col justify-between hover:border-slate-300 transition">
            {/* Image Thumbnail or Default Icon */}
            <div className="h-36 bg-slate-100 relative flex items-center justify-center overflow-hidden border-b border-slate-200">
              {col.photos && col.photos.length > 0 ? (
                <img src={getAuthenticatedFileUrl(col.photos[0])} alt={col.name} className="w-full h-full object-cover" />
              ) : (
                <div className="text-center p-4">
                  <Box className="w-8 h-8 text-slate-400 mx-auto mb-1" />
                  <span className="text-[11px] text-slate-400 font-medium">Foto Belum Diunggah</span>
                </div>
              )}
              <span className={`absolute top-2.5 right-2.5 px-2 py-0.5 rounded text-[10px] font-bold shadow-2xs ${
                col.status === 'STORED'
                  ? 'bg-emerald-600 text-white'
                  : col.status === 'RELEASED'
                  ? 'bg-slate-600 text-white'
                  : 'bg-rose-600 text-white'
              }`}>
                {col.status === 'STORED' ? 'DI BRANKAS' : col.status === 'RELEASED' ? 'DILEPAS' : 'DILELANG'}
              </span>
            </div>

            <div className="p-4 flex-1 flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <span className="font-mono text-[10px] text-teal-700 font-bold">{col.collateral_code}</span>
                  <span className="text-[10px] text-slate-500 uppercase font-semibold">{col.type}</span>
                </div>

                <h3 className="font-bold text-slate-900 text-sm mb-1">{col.name}</h3>
                <p className="text-xs text-slate-500 mb-3 line-clamp-2">{col.description || 'Tidak ada catatan kondisi.'}</p>

                <div className="space-y-1 text-xs mb-3 bg-slate-50 p-2.5 rounded-md border border-slate-200">
                  <div className="flex justify-between">
                    <span className="text-slate-500">Pemilik (Nasabah):</span>
                    <span className="font-semibold text-slate-800">{col.customer_name}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">Nilai Taksiran:</span>
                    <span className="font-mono font-bold text-teal-800">{formatRupiah(col.appraised_value)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">Plafon Maksimal:</span>
                    <span className="font-mono font-semibold text-amber-800">{formatRupiah(col.max_loan_limit)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">Lokasi Simpan:</span>
                    <span className="text-slate-700">{col.storage_location || 'Brankas'}</span>
                  </div>
                </div>
              </div>

              {/* Action Buttons */}
              <div className="pt-3 border-t border-slate-100 flex items-center justify-between">
                <button
                  onClick={() => { setSelectedCol(col); setDetailModalOpen(true); }}
                  className="flex items-center gap-1.5 text-xs text-teal-700 hover:text-teal-800 font-semibold"
                >
                  <Eye className="w-3.5 h-3.5" />
                  <span>Lihat Detail</span>
                </button>

                {col.status === 'STORED' && (hasRole('ADMIN') || hasPermission('collateral_auction')) && (
                  <button
                    onClick={() => { setSelectedCol(col); setAuctionProceeds(col.appraised_value); setAuctionModalOpen(true); }}
                    className="flex items-center gap-1.5 px-2.5 py-1 bg-rose-50 text-rose-700 hover:bg-rose-100 text-xs font-semibold rounded border border-rose-200 transition"
                  >
                    <Gavel className="w-3.5 h-3.5" />
                    <span>{hasRole('ADMIN') ? 'Setujui Lelang (Admin)' : 'Ajukan Lelang'}</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        ))}
        {collaterals.length === 0 && (
          <div className="col-span-full text-center py-12 text-slate-500 text-xs bg-white border border-slate-200 rounded-lg">
            Tidak ada barang jaminan yang ditemukan.
          </div>
        )}
      </div>

      {/* ADD COLLATERAL MODAL */}
      <Modal
        isOpen={addModalOpen}
        onClose={() => setAddModalOpen(false)}
        title="Input &amp; Taksir Barang Jaminan Baru"
        maxWidth="max-w-2xl"
      >
        {formError && (
          <div className="mb-4 p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{formError}</span>
          </div>
        )}

        <form onSubmit={handleAddSubmit} className="space-y-4 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-slate-700 font-medium mb-1">Pilih Pemilik (Nasabah)</label>
              <select
                value={formData.customer_id}
                onChange={(e) => setFormData({ ...formData, customer_id: e.target.value })}
                required
                className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:border-teal-500"
              >
                <option value="">-- Pilih Nasabah --</option>
                {customers.map(c => (
                  <option key={c.id} value={c.id}>{c.full_name} ({c.customer_code})</option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-slate-700 font-medium mb-1">Kategori Jaminan</label>
              <select
                value={formData.type}
                onChange={(e) => setFormData({ ...formData, type: e.target.value })}
                className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:border-teal-500"
              >
                <option value="EMAS_PERHIASAN">Emas &amp; Perhiasan</option>
                <option value="KENDARAAN_MOTOR">Kendaraan Motor (BPKB &amp; Unit)</option>
                <option value="KENDARAAN_MOBIL">Kendaraan Mobil (BPKB &amp; Unit)</option>
                <option value="ELEKTRONIK_HP_LAPTOP">Laptop / Smartphone / Elektronik</option>
                <option value="SERTIFIKAT">Sertifikat Hak Milik (SHM/SHGB)</option>
                <option value="LAINNYA">Lain-lain</option>
              </select>
            </div>

            <div className="sm:col-span-2">
              <label className="block text-slate-700 font-medium mb-1">Nama / Merk / Tipe Barang</label>
              <input
                type="text"
                value={formData.name}
                onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                required
                placeholder="Contoh: Kalung Emas 70% 12.5 Gram / MacBook Pro M2 16GB"
                className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:border-teal-500"
              />
            </div>

            <div>
              <label className="block text-slate-700 font-medium mb-1">Nilai Taksiran Pasar (Rp)</label>
              <input
                type="number"
                step="50000"
                value={formData.appraised_value}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  setFormData({
                    ...formData,
                    appraised_value: val,
                    max_loan_limit: Math.round(val * 0.8) // Default LTV 80%
                  });
                }}
                required
                className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900 font-mono font-bold focus:outline-none focus:border-teal-500"
              />
            </div>

            <div>
              <label className="block text-slate-700 font-medium mb-1">Plafon Pinjaman Maksimal (LTV Rp)</label>
              <input
                type="number"
                step="50000"
                value={formData.max_loan_limit}
                onChange={(e) => setFormData({ ...formData, max_loan_limit: Number(e.target.value) })}
                required
                className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900 font-mono font-bold focus:outline-none focus:border-teal-500"
              />
            </div>

            <div>
              <label className="block text-slate-700 font-medium mb-1">No. Seri / Rangka / Mesin / IMEI</label>
              <input
                type="text"
                value={formData.serial_number}
                onChange={(e) => setFormData({ ...formData, serial_number: e.target.value })}
                placeholder="No unik pengenal barang"
                className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900 font-mono focus:outline-none focus:border-teal-500"
              />
            </div>

            <div>
              <label className="block text-slate-700 font-medium mb-1">Lokasi Penyimpanan Fisik</label>
              <input
                type="text"
                value={formData.storage_location}
                onChange={(e) => setFormData({ ...formData, storage_location: e.target.value })}
                placeholder="Contoh: Brankas A - Kotak 12"
                className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:border-teal-500"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-slate-700 font-medium mb-1 flex items-center gap-1.5">
                <Camera className="w-3.5 h-3.5 text-teal-700" />
                <span>Unggah Foto Fisik Barang Jaminan (Bisa Pilih Hingga 5 Foto)</span>
              </label>
              <input
                type="file"
                multiple
                accept="image/*"
                onChange={(e) => setPhotoFiles(Array.from(e.target.files))}
                className="w-full text-xs text-slate-500 file:mr-3 file:py-1.5 file:px-3 file:rounded-md file:border file:border-slate-300 file:text-xs file:font-medium file:bg-slate-50 file:text-slate-700 hover:file:bg-slate-100"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setAddModalOpen(false)}
              className="px-4 py-2 bg-white border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-50 font-medium text-xs transition"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-5 py-2 bg-teal-600 hover:bg-teal-500 text-white font-semibold text-xs rounded-lg shadow-sm transition disabled:opacity-50"
            >
              {submitting ? 'Menyimpan...' : 'Simpan Barang Jaminan'}
            </button>
          </div>
        </form>
      </Modal>

      {/* AUCTION MODAL */}
      <Modal
        isOpen={auctionModalOpen}
        onClose={() => setAuctionModalOpen(false)}
        title="Eksekusi Lelang Barang Jaminan"
      >
        <form onSubmit={handleAuctionSubmit} className="space-y-4 text-xs">
          <p className="text-slate-700">
            Lelang barang jaminan <strong>{selectedCol?.name}</strong> ({selectedCol?.collateral_code}) milik <strong>{selectedCol?.customer_name}</strong>.
          </p>

          <div>
            <label className="block text-slate-700 font-medium mb-1">Hasil Bersih Lelang (Rp)</label>
            <input
              type="number"
              step="50000"
              value={auctionProceeds}
              onChange={(e) => setAuctionProceeds(Number(e.target.value))}
              required
              className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900 font-mono font-bold text-sm focus:outline-none focus:border-teal-500"
            />
          </div>

          <div>
            <label className="block text-slate-700 font-medium mb-1">Nama Pemenang / Pembeli Lelang</label>
            <input
              type="text"
              value={buyerName}
              onChange={(e) => setBuyerName(e.target.value)}
              placeholder="Contoh: Toko Emas Sejahtera / Bpk Hendra"
              className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:border-teal-500"
            />
          </div>

          <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-amber-800 text-[11px]">
            Hasil lelang akan otomatis dibukukan ke dalam Kas Keuangan (Financial Ledger) sebagai penerimaan hasil lelang, dan status barang akan diperbarui menjadi AUCTIONED.
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setAuctionModalOpen(false)}
              className="px-4 py-2 bg-white border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-50 font-medium text-xs transition"
            >
              Batal
            </button>
            <button
              type="submit"
              className="px-4 py-2 bg-rose-600 hover:bg-rose-500 text-white font-semibold rounded-lg shadow-sm text-xs transition"
            >
              Konfirmasi Selesai Lelang
            </button>
          </div>
        </form>
      </Modal>

      {/* DETAIL MODAL */}
      {selectedCol && (
        <Modal
          isOpen={detailModalOpen}
          onClose={() => setDetailModalOpen(false)}
          title={`Detail Jaminan: ${selectedCol.name}`}
        >
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-2 gap-3 bg-slate-50 p-4 rounded-lg border border-slate-200">
              <div>
                <span className="text-slate-500 block text-[11px]">Kode Agunan:</span>
                <span className="font-mono font-bold text-teal-700">{selectedCol.collateral_code}</span>
              </div>
              <div>
                <span className="text-slate-500 block text-[11px]">Pemilik (Nasabah):</span>
                <span className="font-semibold text-slate-900">{selectedCol.customer_name}</span>
              </div>
              <div>
                <span className="text-slate-500 block text-[11px]">Nilai Taksiran:</span>
                <span className="font-mono font-bold text-teal-800 text-sm">{formatRupiah(selectedCol.appraised_value)}</span>
              </div>
              <div>
                <span className="text-slate-500 block text-[11px]">Plafon Maksimal:</span>
                <span className="font-mono font-bold text-amber-800 text-sm">{formatRupiah(selectedCol.max_loan_limit)}</span>
              </div>
              <div>
                <span className="text-slate-500 block text-[11px]">Nomor Seri / IMEI:</span>
                <span className="font-mono text-slate-800">{selectedCol.serial_number || '-'}</span>
              </div>
              <div>
                <span className="text-slate-500 block text-[11px]">Lokasi Brankas:</span>
                <span className="font-semibold text-slate-900">{selectedCol.storage_location}</span>
              </div>
            </div>

            {/* Photo Gallery */}
            {selectedCol.photos && selectedCol.photos.length > 0 && (
              <div>
                <h4 className="font-bold text-slate-900 mb-2">Dokumentasi Foto Jaminan:</h4>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {selectedCol.photos.map((p, idx) => (
                    <a key={idx} href={getAuthenticatedFileUrl(p)} target="_blank" rel="noreferrer" className="block rounded-lg overflow-hidden border border-slate-200 hover:border-teal-500 transition">
                      <img src={getAuthenticatedFileUrl(p)} alt={`Foto ${idx+1}`} className="w-full h-24 object-cover" />
                    </a>
                  ))}
                </div>
              </div>
            )}
          </div>
        </Modal>
      )}
    </div>
  );
}
