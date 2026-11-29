import React, { useState, useEffect } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { apiRequest, getAuthenticatedFileUrl } from '../utils/api';
import { formatRupiah, formatDate, maskNik } from '../utils/formatters';
import { Modal } from '../components/Modal';
import {
  Users,
  UserPlus,
  Search,
  Phone,
  MapPin,
  Briefcase,
  AlertCircle,
  Eye,
  Camera,
  FileCheck,
  ShieldAlert
} from 'lucide-react';

export function Customers() {
  const { user, hasPermission, lastSyncEvent } = useAuth();
  const [customers, setCustomers] = useState([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);

  // Modals
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [detailModalOpen, setDetailModalOpen] = useState(false);
  const [selectedCust, setSelectedCust] = useState(null);

  // Form State
  const [formData, setFormData] = useState({
    nik: '',
    full_name: '',
    phone: '',
    email: '',
    address: '',
    occupation: '',
    emergency_contact_name: '',
    emergency_contact_phone: '',
    emergency_contact_relation: '',
    notes: ''
  });
  const [ktpFile, setKtpFile] = useState(null);
  const [selfieFile, setSelfieFile] = useState(null);
  const [formError, setFormError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const loadCustomers = async () => {
    try {
      const res = await apiRequest(`/api/customers?search=${encodeURIComponent(search)}`);
      if (res.customers) setCustomers(res.customers);
    } catch (err) {
      console.error('Failed to load customers:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadCustomers();
  }, [search, lastSyncEvent]);

  const handleAddSubmit = async (e) => {
    e.preventDefault();
    setFormError('');
    setSubmitting(true);

    try {
      const body = new FormData();
      Object.keys(formData).forEach(k => body.append(k, formData[k]));
      if (ktpFile) body.append('ktp_photo', ktpFile);
      if (selfieFile) body.append('selfie_photo', selfieFile);

      await apiRequest('/api/customers', {
        method: 'POST',
        body
      });

      setAddModalOpen(false);
      setFormData({
        nik: '', full_name: '', phone: '', email: '', address: '',
        occupation: '', emergency_contact_name: '', emergency_contact_phone: '',
        emergency_contact_relation: '', notes: ''
      });
      setKtpFile(null);
      setSelfieFile(null);
      loadCustomers();
    } catch (err) {
      setFormError(err.message || 'Gagal menambahkan nasabah.');
    } finally {
      setSubmitting(false);
    }
  };

  const openDetail = async (c) => {
    try {
      const res = await apiRequest(`/api/customers/${c.id}`);
      setSelectedCust(res.customer);
      setDetailModalOpen(true);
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
            <Users className="w-5 h-5 text-teal-700" />
            <span>Data Nasabah (KYC)</span>
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Manajemen identitas nasabah, verifikasi KTP, kontak darurat, dan riwayat pinjaman.
          </p>
        </div>

        {hasPermission('customer_create') && (
          <button
            onClick={() => setAddModalOpen(true)}
            className="flex items-center gap-2 px-4 py-2 bg-teal-600 hover:bg-teal-500 text-white font-semibold text-xs rounded-lg shadow-sm transition"
          >
            <UserPlus className="w-4 h-4" />
            <span>Tambah Nasabah Baru</span>
          </button>
        )}
      </div>

      {/* Search Bar */}
      <div className="bg-white border border-slate-200 rounded-lg p-3 shadow-xs">
        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            placeholder="Cari berdasarkan Nama, Kode Nasabah, NIK, atau Nomor HP..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full bg-slate-50 border border-slate-200 rounded-md pl-9 pr-4 py-1.5 text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:border-teal-500 focus:ring-1 focus:ring-teal-500"
          />
        </div>
      </div>

      {/* Customer Grid Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {customers.map(c => (
          <div key={c.id} className="bg-white border border-slate-200 rounded-lg p-4 shadow-xs flex flex-col justify-between hover:border-slate-300 transition">
            <div>
              <div className="flex items-start justify-between mb-3">
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-md bg-teal-50 border border-teal-200 text-teal-800 font-bold flex items-center justify-center text-sm">
                    {c.full_name.charAt(0)}
                  </div>
                  <div>
                    <h3 className="font-bold text-slate-900 text-sm leading-tight">{c.full_name}</h3>
                    <span className="font-mono text-[10px] text-teal-700 font-semibold">{c.customer_code}</span>
                  </div>
                </div>
                <span className={`px-2 py-0.5 rounded text-[10px] font-bold border ${
                  c.status === 'ACTIVE'
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    : 'bg-rose-50 text-rose-700 border-rose-200'
                }`}>
                  {c.status}
                </span>
              </div>

              <div className="space-y-1.5 text-xs text-slate-600 mb-4">
                <div className="flex items-center gap-2">
                  <FileCheck className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <span className="font-mono text-slate-700">NIK: {c.nik}</span>
                </div>
                <div className="flex items-center gap-2">
                  <Phone className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <span className="text-slate-800">{c.phone}</span>
                </div>
                <div className="flex items-center gap-2">
                  <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <span className="truncate text-slate-600">{c.address}</span>
                </div>
                {c.occupation && (
                  <div className="flex items-center gap-2">
                    <Briefcase className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <span className="text-slate-600">{c.occupation}</span>
                  </div>
                )}
              </div>
            </div>

            <div className="pt-3 border-t border-slate-100 flex items-center justify-between text-xs">
              <span className="text-[11px] text-slate-500 font-medium">
                {c.active_loans_count || 0} Pinjaman Aktif
              </span>
              <button
                onClick={() => openDetail(c)}
                className="flex items-center gap-1.5 px-2.5 py-1 bg-white hover:bg-slate-50 text-teal-700 font-semibold rounded text-xs border border-slate-200 transition shadow-2xs"
              >
                <Eye className="w-3.5 h-3.5" />
                <span>Lihat Profil</span>
              </button>
            </div>
          </div>
        ))}
        {customers.length === 0 && (
          <div className="col-span-full text-center py-12 text-slate-500 text-xs bg-white border border-slate-200 rounded-lg">
            Tidak ada data nasabah yang sesuai.
          </div>
        )}
      </div>

      {/* ADD CUSTOMER MODAL */}
      <Modal
        isOpen={addModalOpen}
        onClose={() => setAddModalOpen(false)}
        title="Registrasi Nasabah Baru"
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
              <label className="block text-slate-700 font-medium mb-1">Nomor Induk Kependudukan (NIK)</label>
              <input
                type="text"
                maxLength="16"
                value={formData.nik}
                onChange={(e) => setFormData({ ...formData, nik: e.target.value })}
                required
                placeholder="16 Digit NIK KTP"
                className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900 font-mono focus:outline-none focus:border-teal-500"
              />
            </div>

            <div>
              <label className="block text-slate-700 font-medium mb-1">Nama Lengkap (Sesuai KTP)</label>
              <input
                type="text"
                value={formData.full_name}
                onChange={(e) => setFormData({ ...formData, full_name: e.target.value })}
                required
                placeholder="Nama nasabah"
                className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:border-teal-500"
              />
            </div>

            <div>
              <label className="block text-slate-700 font-medium mb-1">Nomor HP / WhatsApp Aktif</label>
              <input
                type="tel"
                value={formData.phone}
                onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                required
                placeholder="Contoh: 08123456789"
                className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:border-teal-500"
              />
            </div>

            <div>
              <label className="block text-slate-700 font-medium mb-1">Pekerjaan / Sumber Penghasilan</label>
              <input
                type="text"
                value={formData.occupation}
                onChange={(e) => setFormData({ ...formData, occupation: e.target.value })}
                placeholder="Wiraswasta / Karyawan / PNS"
                className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:border-teal-500"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-slate-700 font-medium mb-1">Alamat Lengkap Domisili</label>
              <textarea
                value={formData.address}
                onChange={(e) => setFormData({ ...formData, address: e.target.value })}
                required
                placeholder="Alamat lengkap, RT/RW, Kelurahan, Kecamatan, Kota"
                className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900 h-16 focus:outline-none focus:border-teal-500"
              ></textarea>
            </div>

            {/* Emergency Contacts */}
            <div>
              <label className="block text-slate-700 font-medium mb-1">Nama Kontak Darurat</label>
              <input
                type="text"
                value={formData.emergency_contact_name}
                onChange={(e) => setFormData({ ...formData, emergency_contact_name: e.target.value })}
                placeholder="Nama keluarga / kerabat"
                className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:border-teal-500"
              />
            </div>

            <div>
              <label className="block text-slate-700 font-medium mb-1">No. HP Kontak Darurat</label>
              <input
                type="tel"
                value={formData.emergency_contact_phone}
                onChange={(e) => setFormData({ ...formData, emergency_contact_phone: e.target.value })}
                placeholder="Nomor telepon kerabat"
                className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:border-teal-500"
              />
            </div>

            {/* Upload KTP & Selfie */}
            <div>
              <label className="block text-slate-700 font-medium mb-1 flex items-center gap-1.5">
                <Camera className="w-3.5 h-3.5 text-teal-700" />
                <span>Foto KTP Nasabah</span>
              </label>
              <input
                type="file"
                accept="image/*"
                onChange={(e) => setKtpFile(e.target.files[0])}
                className="w-full text-xs text-slate-500 file:mr-3 file:py-1.5 file:px-3 file:rounded-md file:border file:border-slate-300 file:text-xs file:font-medium file:bg-slate-50 file:text-slate-700 hover:file:bg-slate-100"
              />
            </div>

            <div>
              <label className="block text-slate-700 font-medium mb-1 flex items-center gap-1.5">
                <Camera className="w-3.5 h-3.5 text-teal-700" />
                <span>Foto Selfie Nasabah</span>
              </label>
              <input
                type="file"
                accept="image/*"
                onChange={(e) => setSelfieFile(e.target.files[0])}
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
              {submitting ? 'Menyimpan...' : 'Simpan Data Nasabah'}
            </button>
          </div>
        </form>
      </Modal>

      {/* DETAIL MODAL */}
      {selectedCust && (
        <Modal
          isOpen={detailModalOpen}
          onClose={() => setDetailModalOpen(false)}
          title={`Profil Nasabah: ${selectedCust.full_name}`}
        >
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-2 gap-3 bg-slate-50 p-4 rounded-lg border border-slate-200">
              <div>
                <span className="text-slate-500 block text-[11px]">Kode Nasabah:</span>
                <span className="font-mono font-bold text-teal-700">{selectedCust.customer_code}</span>
              </div>
              <div>
                <span className="text-slate-500 block text-[11px]">NIK:</span>
                <span className="font-mono font-bold text-slate-900">{selectedCust.raw_nik || selectedCust.nik}</span>
              </div>
              <div>
                <span className="text-slate-500 block text-[11px]">Nomor Telepon / WA:</span>
                <span className="font-semibold text-slate-800">{selectedCust.phone}</span>
              </div>
              <div>
                <span className="text-slate-500 block text-[11px]">Pekerjaan:</span>
                <span className="text-slate-800">{selectedCust.occupation || '-'}</span>
              </div>
              <div className="col-span-2">
                <span className="text-slate-500 block text-[11px]">Alamat:</span>
                <span className="text-slate-800">{selectedCust.address}</span>
              </div>
              <div className="col-span-2 pt-2 border-t border-slate-200">
                <span className="text-slate-500 block text-[11px]">Kontak Darurat:</span>
                <span className="text-slate-800 font-medium">
                  {selectedCust.emergency_contact_name || '-'} ({selectedCust.emergency_contact_phone || '-'})
                </span>
              </div>
            </div>

            {/* Photos Preview */}
            <div className="grid grid-cols-2 gap-3">
              {selectedCust.ktp_photo_path && (
                <div className="bg-slate-50 p-2 rounded-lg border border-slate-200 text-center">
                  <span className="text-[10px] text-slate-500 block mb-1">Foto KTP</span>
                  <img src={getAuthenticatedFileUrl(selectedCust.ktp_photo_path)} alt="KTP" className="w-full h-32 object-cover rounded-md" />
                </div>
              )}
              {selectedCust.selfie_photo_path && (
                <div className="bg-slate-50 p-2 rounded-lg border border-slate-200 text-center">
                  <span className="text-[10px] text-slate-500 block mb-1">Foto Selfie</span>
                  <img src={getAuthenticatedFileUrl(selectedCust.selfie_photo_path)} alt="Selfie" className="w-full h-32 object-cover rounded-md" />
                </div>
              )}
            </div>

            {/* Loans History */}
            <div>
              <h4 className="font-bold text-slate-900 mb-2">Riwayat Transaksi Pinjaman:</h4>
              <div className="space-y-1.5 max-h-40 overflow-y-auto">
                {selectedCust.loans?.map(l => (
                  <div key={l.id} className="bg-slate-50 p-2.5 rounded-lg border border-slate-200 flex items-center justify-between">
                    <div>
                      <div className="font-mono font-semibold text-teal-700">{l.trx_number}</div>
                      <div className="text-[10px] text-slate-500">Jatuh Tempo: {formatDate(l.due_date)}</div>
                    </div>
                    <div className="text-right">
                      <div className="font-mono font-bold text-slate-900">{formatRupiah(l.principal_amount)}</div>
                      <span className="text-[10px] font-semibold text-emerald-700">{l.status}</span>
                    </div>
                  </div>
                ))}
                {(!selectedCust.loans || selectedCust.loans.length === 0) && (
                  <p className="text-slate-500 text-center py-2 bg-slate-50 border border-slate-200 rounded-md">Belum ada riwayat transaksi.</p>
                )}
              </div>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
