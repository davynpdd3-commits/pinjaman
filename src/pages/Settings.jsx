import React, { useState, useEffect } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { useCompany } from '../contexts/CompanyContext';
import { apiRequest, BASE_URL } from '../utils/api';
import { formatDateTime } from '../utils/formatters';
import { Modal } from '../components/Modal';
import { FinancialRulesSettings } from '../components/FinancialRulesSettings';
import {
  Settings as SettingsIcon,
  Building,
  MessageSquare,
  Users,
  ShieldCheck,
  Database,
  Save,
  Download,
  RotateCcw,
  PlusCircle,
  CheckCircle,
  Palette,
  Sliders
} from 'lucide-react';

export function Settings() {
  const { user, hasRole, hasPermission } = useAuth();
  const { company, reloadCompany } = useCompany();
  const isAdmin = hasRole('ADMIN');

  // Admin defaults to branding or financial rules; Operasional defaults to financial rules
  const [activeTab, setActiveTab] = useState(isAdmin ? 'financial_rules' : 'financial_rules');

  const [brandingForm, setBrandingForm] = useState({ ...company });
  const [logoFile, setLogoFile] = useState(null);
  const [saveSuccess, setSaveSuccess] = useState('');

  const [users, setUsers] = useState([]);
  const [addUserModal, setAddUserModal] = useState(false);
  const [newUser, setNewUser] = useState({
    username: '', password: '', full_name: '', role: 'OPERASIONAL', phone: ''
  });

  const [permissions, setPermissions] = useState([]);
  const [backups, setBackups] = useState([]);
  const [backupLoading, setBackupLoading] = useState(false);

  useEffect(() => {
    setBrandingForm({ ...company });
  }, [company]);

  const loadSettingsData = async () => {
    if (!isAdmin) return;
    try {
      const [uRes, pRes, bRes] = await Promise.all([
        apiRequest('/api/users').catch(() => ({ users: [] })),
        apiRequest('/api/users/permissions').catch(() => ({ permissions: [] })),
        apiRequest('/api/backup').catch(() => ({ backups: [] }))
      ]);

      if (uRes.users) setUsers(uRes.users);
      if (pRes.permissions) setPermissions(pRes.permissions);
      if (bRes.backups) setBackups(bRes.backups);
    } catch (err) {
      console.error('Failed to load settings data:', err);
    }
  };

  useEffect(() => {
    loadSettingsData();
  }, [activeTab, isAdmin]);

  const handleBrandingSave = async (e) => {
    e.preventDefault();
    setSaveSuccess('');
    try {
      if (logoFile) {
        const logoData = new FormData();
        logoData.append('logo', logoFile);
        await apiRequest('/api/company/logo', {
          method: 'POST',
          body: logoData
        });
      }

      const payload = { ...brandingForm };
      if (!payload.wa_api_token || !String(payload.wa_api_token).trim()) {
        delete payload.wa_api_token;
      }

      await apiRequest('/api/company', {
        method: 'PUT',
        body: JSON.stringify(payload)
      });

      setSaveSuccess('Pengaturan dan identitas perusahaan berhasil disimpan.');
      setBrandingForm(prev => ({ ...prev, wa_api_token: '' }));
      reloadCompany();
      setTimeout(() => setSaveSuccess(''), 3000);
    } catch (err) {
      alert(err.message);
    }
  };

  const handleCreateUser = async (e) => {
    e.preventDefault();
    try {
      await apiRequest('/api/users', {
        method: 'POST',
        body: JSON.stringify(newUser)
      });
      setAddUserModal(false);
      setNewUser({ username: '', password: '', full_name: '', role: 'OPERASIONAL', phone: '' });
      loadSettingsData();
    } catch (err) {
      alert(err.message);
    }
  };

  const togglePermission = async (role, key, currentAllowed) => {
    const updated = permissions.map(p => {
      if (p.role === role && p.permission_key === key) {
        return { ...p, allowed: currentAllowed === 1 ? 0 : 1 };
      }
      return p;
    });
    setPermissions(updated);

    try {
      await apiRequest('/api/users/permissions', {
        method: 'PUT',
        body: JSON.stringify({
          updates: [{ role, permission_key: key, allowed: currentAllowed === 1 ? 0 : 1 }]
        })
      });
    } catch (err) {
      alert(err.message);
      loadSettingsData();
    }
  };

  const handleManualBackup = async () => {
    setBackupLoading(true);
    try {
      await apiRequest('/api/backup', { method: 'POST' });
      loadSettingsData();
      alert('Pencadangan database terverifikasi berhasil dibuat!');
    } catch (err) {
      alert('Gagal membuat backup: ' + err.message);
    } finally {
      setBackupLoading(false);
    }
  };

  const handleDownloadBackup = async (filename) => {
    try {
      const token = localStorage.getItem('token');
      const res = await fetch(`${BASE_URL}/api/backup/download/${encodeURIComponent(filename)}`, {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (!res.ok) throw new Error('Gagal mengunduh file backup.');
      const blob = await res.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
    } catch (err) {
      alert(err.message);
    }
  };

  const handleRestore = async (filename) => {
    if (!confirm(`PERINGATAN: Apakah Anda yakin ingin memulihkan database dari cadangan "${filename}"? Tindakan ini akan menggantikan data database saat ini (salinan darurat otomatis akan disimpan).`)) {
      return;
    }

    try {
      await apiRequest('/api/backup/restore', {
        method: 'POST',
        body: JSON.stringify({ filename })
      });
      alert('Database berhasil dipulihkan dan diverifikasi!');
      window.location.reload();
    } catch (err) {
      alert('Gagal memulihkan database: ' + err.message);
    }
  };

  const permissionKeysList = [
    'financial_config_view',
    'financial_config_manage',
    'transaction_create',
    'transaction_cancel',
    'transaction_extend',
    'payment_create',
    'payment_verify',
    'payment_reverse',
    'customer_create',
    'collateral_create',
    'collateral_auction',
    'collateral_auction_approve',
    'capital_manage',
    'expense_manage',
    'report_export',
    'backup_manage'
  ];

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-xl font-bold text-slate-900 tracking-tight flex items-center gap-2">
          <SettingsIcon className="w-5 h-5 text-teal-700" />
          <span>{isAdmin ? 'Pengaturan Sistem, Aturan Finansial & Hak Akses' : 'Aturan Bunga, Denda & Pembayaran'}</span>
        </h2>
        <p className="text-xs text-slate-500 mt-0.5">
          {isAdmin
            ? 'Atur aturan bunga/denda, identitas perusahaan, gateway WhatsApp, hak akses peran, dan cadangan database.'
            : 'Tampilan aturan finansial yang berlaku sesuai hak akses peran Anda.'}
        </p>
      </div>

      {saveSuccess && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-emerald-800 text-xs flex items-center gap-2">
          <CheckCircle className="w-4 h-4 text-emerald-600" />
          <span>{saveSuccess}</span>
        </div>
      )}

      {/* Tabs */}
      <div className="flex flex-wrap border-b border-slate-200 gap-2 pb-3">
        {(isAdmin || hasPermission('financial_config_view')) && (
          <button
            onClick={() => setActiveTab('financial_rules')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-semibold transition whitespace-nowrap ${
              activeTab === 'financial_rules'
                ? 'bg-teal-50 border-teal-300 text-teal-800 shadow-2xs'
                : 'bg-white border-slate-200 text-slate-600 hover:text-slate-900 hover:bg-slate-50'
            }`}
          >
            <Sliders className="w-4 h-4 shrink-0 text-teal-700" />
            <span>Aturan Bunga, Denda &amp; Pembayaran</span>
          </button>
        )}

        {isAdmin && (
          <>
            <button
              onClick={() => setActiveTab('branding')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-semibold transition whitespace-nowrap ${
                activeTab === 'branding'
                  ? 'bg-teal-50 border-teal-300 text-teal-800 shadow-2xs'
                  : 'bg-white border-slate-200 text-slate-600 hover:text-slate-900 hover:bg-slate-50'
              }`}
            >
              <Building className="w-4 h-4 shrink-0 text-teal-700" />
              <span>Identitas &amp; Branding</span>
            </button>

            <button
              onClick={() => setActiveTab('wa')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-semibold transition whitespace-nowrap ${
                activeTab === 'wa'
                  ? 'bg-teal-50 border-teal-300 text-teal-800 shadow-2xs'
                  : 'bg-white border-slate-200 text-slate-600 hover:text-slate-900 hover:bg-slate-50'
              }`}
            >
              <MessageSquare className="w-4 h-4 shrink-0 text-teal-700" />
              <span>Gateway WhatsApp</span>
            </button>

            <button
              onClick={() => setActiveTab('users')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-semibold transition whitespace-nowrap ${
                activeTab === 'users'
                  ? 'bg-teal-50 border-teal-300 text-teal-800 shadow-2xs'
                  : 'bg-white border-slate-200 text-slate-600 hover:text-slate-900 hover:bg-slate-50'
              }`}
            >
              <Users className="w-4 h-4 shrink-0 text-teal-700" />
              <span>Pengguna &amp; Role</span>
            </button>

            <button
              onClick={() => setActiveTab('permissions')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-semibold transition whitespace-nowrap ${
                activeTab === 'permissions'
                  ? 'bg-teal-50 border-teal-300 text-teal-800 shadow-2xs'
                  : 'bg-white border-slate-200 text-slate-600 hover:text-slate-900 hover:bg-slate-50'
              }`}
            >
              <ShieldCheck className="w-4 h-4 shrink-0 text-teal-700" />
              <span>Matriks Hak Akses</span>
            </button>

            <button
              onClick={() => setActiveTab('backup')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-semibold transition whitespace-nowrap ${
                activeTab === 'backup'
                  ? 'bg-teal-50 border-teal-300 text-teal-800 shadow-2xs'
                  : 'bg-white border-slate-200 text-slate-600 hover:text-slate-900 hover:bg-slate-50'
              }`}
            >
              <Database className="w-4 h-4 shrink-0 text-teal-700" />
              <span>Backup &amp; Restore Database</span>
            </button>
          </>
        )}
      </div>

      {/* 0. FINANCIAL RULES CONFIGURATOR */}
      {activeTab === 'financial_rules' && <FinancialRulesSettings />}

      {/* 1. BRANDING TAB */}
      {isAdmin && activeTab === 'branding' && (
        <form onSubmit={handleBrandingSave} className="bg-white border border-slate-200 rounded-lg p-5 shadow-xs space-y-4 text-xs">
          <h3 className="font-bold text-slate-900 text-sm mb-3">Identitas Perusahaan &amp; Desain</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-slate-700 font-medium mb-1">Nama Perusahaan / Bisnis</label>
              <input
                type="text"
                value={brandingForm.company_name}
                onChange={(e) => setBrandingForm({ ...brandingForm, company_name: e.target.value })}
                required
                className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900 font-bold focus:outline-none focus:border-teal-500"
              />
            </div>

            <div>
              <label className="block text-slate-700 font-medium mb-1">Slogan / Motto</label>
              <input
                type="text"
                value={brandingForm.slogan}
                onChange={(e) => setBrandingForm({ ...brandingForm, slogan: e.target.value })}
                className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:border-teal-500"
              />
            </div>

            <div>
              <label className="block text-slate-700 font-medium mb-1">Nomor Telepon Kantor</label>
              <input
                type="text"
                value={brandingForm.phone}
                onChange={(e) => setBrandingForm({ ...brandingForm, phone: e.target.value })}
                className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:border-teal-500"
              />
            </div>

            <div>
              <label className="block text-slate-700 font-medium mb-1">Nomor WhatsApp Resmi</label>
              <input
                type="text"
                value={brandingForm.whatsapp}
                onChange={(e) => setBrandingForm({ ...brandingForm, whatsapp: e.target.value })}
                className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:border-teal-500"
              />
            </div>

            <div>
              <label className="block text-slate-700 font-medium mb-1">Email Resmi</label>
              <input
                type="email"
                value={brandingForm.email}
                onChange={(e) => setBrandingForm({ ...brandingForm, email: e.target.value })}
                className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:border-teal-500"
              />
            </div>

            <div>
              <label className="block text-slate-700 font-medium mb-1">Logo Perusahaan</label>
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={(e) => setLogoFile(e.target.files[0])}
                className="w-full text-xs text-slate-500 file:mr-3 file:py-1.5 file:px-3 file:rounded-md file:border file:border-slate-300 file:text-xs file:font-medium file:bg-slate-50 file:text-slate-700 hover:file:bg-slate-100"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-slate-700 font-medium mb-1">Alamat Kantor Lengkap</label>
              <input
                type="text"
                value={brandingForm.address}
                onChange={(e) => setBrandingForm({ ...brandingForm, address: e.target.value })}
                className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:border-teal-500"
              />
            </div>

            <div>
              <label className="block text-slate-700 font-medium mb-1 flex items-center gap-1.5">
                <Palette className="w-3.5 h-3.5 text-teal-700" />
                <span>Warna Tema Utama (Primary)</span>
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  value={brandingForm.primary_color || '#0f766e'}
                  onChange={(e) => setBrandingForm({ ...brandingForm, primary_color: e.target.value })}
                  className="w-10 h-8 rounded border border-slate-300 cursor-pointer bg-white"
                />
                <input
                  type="text"
                  value={brandingForm.primary_color}
                  onChange={(e) => setBrandingForm({ ...brandingForm, primary_color: e.target.value })}
                  className="w-28 bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-slate-900 font-mono focus:outline-none focus:border-teal-500"
                />
              </div>
            </div>

            <div>
              <label className="block text-slate-700 font-medium mb-1 flex items-center gap-1.5">
                <Palette className="w-3.5 h-3.5 text-amber-700" />
                <span>Warna Aksen (Accent)</span>
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  value={brandingForm.accent_color || '#d97706'}
                  onChange={(e) => setBrandingForm({ ...brandingForm, accent_color: e.target.value })}
                  className="w-10 h-8 rounded border border-slate-300 cursor-pointer bg-white"
                />
                <input
                  type="text"
                  value={brandingForm.accent_color}
                  onChange={(e) => setBrandingForm({ ...brandingForm, accent_color: e.target.value })}
                  className="w-28 bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-slate-900 font-mono focus:outline-none focus:border-teal-500"
                />
              </div>
            </div>

            <div className="sm:col-span-2">
              <label className="block text-slate-700 font-medium mb-1">Catatan Kaki Kuitansi / Bukti Bayar</label>
              <textarea
                value={brandingForm.footer_receipt_note}
                onChange={(e) => setBrandingForm({ ...brandingForm, footer_receipt_note: e.target.value })}
                className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900 h-16 focus:outline-none focus:border-teal-500"
              ></textarea>
            </div>
          </div>

          <div className="flex justify-end pt-2 border-t border-slate-100">
            <button
              type="submit"
              className="flex items-center gap-2 px-4 py-2 bg-teal-600 hover:bg-teal-500 text-white font-semibold text-xs rounded-lg shadow-sm transition"
            >
              <Save className="w-4 h-4" />
              <span>Simpan Identitas Perusahaan</span>
            </button>
          </div>
        </form>
      )}

      {/* 2. WHATSAPP GATEWAY TAB */}
      {isAdmin && activeTab === 'wa' && (
        <form onSubmit={handleBrandingSave} className="bg-white border border-slate-200 rounded-lg p-5 shadow-xs space-y-4 text-xs">
          <h3 className="font-bold text-slate-900 text-sm mb-1">Konfigurasi Pengiriman WhatsApp</h3>
          <p className="text-slate-500 text-xs mb-4">
            Pilih Meta WhatsApp Business Cloud API resmi untuk pengiriman otomatis penuh, atau mode link manual wa.me (tanpa klaim terkirim otomatis).
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-slate-700 font-medium mb-1">Metode Provider WhatsApp</label>
              <select
                value={brandingForm.wa_api_provider}
                onChange={(e) => setBrandingForm({ ...brandingForm, wa_api_provider: e.target.value })}
                className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900 font-medium focus:outline-none focus:border-teal-500"
              >
                <option value="direct">Direct Link (wa.me Manual - Tanpa API)</option>
                <option value="official">Meta WhatsApp Business Cloud API Resmi</option>
                <option value="fonnte">Fonnte WhatsApp API Gateway</option>
                <option value="waha">WAHA / Custom Webhook Gateway</option>
              </select>
            </div>

            <div>
              <label className="block text-slate-700 font-medium mb-1">API Endpoint URL</label>
              <input
                type="text"
                placeholder="https://graph.facebook.com/v19.0/PHONE_ID/messages"
                value={brandingForm.wa_api_endpoint || ''}
                onChange={(e) => setBrandingForm({ ...brandingForm, wa_api_endpoint: e.target.value })}
                className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900 font-mono focus:outline-none focus:border-teal-500"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-slate-700 font-medium mb-1">
                API Token / Authorization Key
                {company.wa_api_token_configured && (
                  <span className="ml-2 text-[10px] font-medium px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
                    {company.wa_api_token_source === 'ENV'
                      ? 'Dikonfigurasi via Env Var (WA_API_TOKEN)'
                      : 'Tersimpan Terenkripsi'}
                  </span>
                )}
              </label>
              <input
                type="password"
                autoComplete="new-password"
                placeholder={
                  company.wa_api_token_configured
                    ? '•••••••••••••••• (kosongkan jika tidak diubah)'
                    : 'Masukkan API Token Gateway Anda (atau set WA_API_TOKEN di env)'
                }
                value={brandingForm.wa_api_token || ''}
                onChange={(e) => setBrandingForm({ ...brandingForm, wa_api_token: e.target.value })}
                className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900 font-mono focus:outline-none focus:border-teal-500"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-slate-700 font-medium mb-1">Template: Pengingat Jatuh Tempo</label>
              <textarea
                value={brandingForm.wa_template_due_reminder || ''}
                onChange={(e) => setBrandingForm({ ...brandingForm, wa_template_due_reminder: e.target.value })}
                className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900 h-20 font-mono text-[11px] focus:outline-none focus:border-teal-500"
              ></textarea>
            </div>

            <div className="sm:col-span-2">
              <label className="block text-slate-700 font-medium mb-1">Template: Peringatan Keterlambatan &amp; Denda</label>
              <textarea
                value={brandingForm.wa_template_overdue || ''}
                onChange={(e) => setBrandingForm({ ...brandingForm, wa_template_overdue: e.target.value })}
                className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900 h-20 font-mono text-[11px] focus:outline-none focus:border-teal-500"
              ></textarea>
            </div>
          </div>

          <div className="flex justify-end pt-2 border-t border-slate-100">
            <button
              type="submit"
              className="flex items-center gap-2 px-4 py-2 bg-teal-600 hover:bg-teal-500 text-white font-semibold text-xs rounded-lg shadow-sm transition"
            >
              <Save className="w-4 h-4" />
              <span>Simpan Konfigurasi WhatsApp</span>
            </button>
          </div>
        </form>
      )}

      {/* 3. USER MANAGEMENT TAB */}
      {isAdmin && activeTab === 'users' && (
        <div className="bg-white border border-slate-200 rounded-lg p-5 shadow-xs space-y-4">
          <div className="flex items-center justify-between mb-2">
            <div>
              <h3 className="font-bold text-slate-900 text-sm">Daftar Pengguna Sistem Operasional</h3>
              <p className="text-xs text-slate-500">Semua pengguna dapat login secara bersamaan dari perangkat berbeda.</p>
            </div>
            <button
              onClick={() => setAddUserModal(true)}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-teal-600 hover:bg-teal-500 text-white font-semibold text-xs rounded-lg shadow-sm transition"
            >
              <PlusCircle className="w-4 h-4" />
              <span>Tambah Pengguna</span>
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-600 uppercase font-semibold text-[10px]">
                  <th className="py-2.5 px-3">Nama Lengkap</th>
                  <th className="py-2.5 px-3">Username</th>
                  <th className="py-2.5 px-3">Peran (Role)</th>
                  <th className="py-2.5 px-3">No. HP</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-3">Login Terakhir</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {users.map(u => (
                  <tr key={u.id} className="hover:bg-slate-50">
                    <td className="py-2.5 px-3 font-semibold text-slate-900">{u.full_name}</td>
                    <td className="py-2.5 px-3 font-mono text-teal-700 font-semibold">{u.username}</td>
                    <td className="py-2.5 px-3">
                      <span className="font-bold text-slate-700">{u.role}</span>
                    </td>
                    <td className="py-2.5 px-3 text-slate-600">{u.phone || '-'}</td>
                    <td className="py-2.5 px-3">
                      <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                        {u.status}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-slate-600">{formatDateTime(u.last_login)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 4. PERMISSIONS MATRIX TAB */}
      {isAdmin && activeTab === 'permissions' && (
        <div className="bg-white border border-slate-200 rounded-lg p-5 shadow-xs space-y-4 text-xs">
          <div>
            <h3 className="font-bold text-slate-900 text-sm">Matriks Hak Akses Peran (Permission Matrix)</h3>
            <p className="text-slate-500">Admin memiliki akses penuh dan dapat mengatur izin peran Operasional.</p>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-700 font-semibold">
                  <th className="py-2.5 px-4">Izin Fitur Operasional</th>
                  <th className="py-2.5 px-4 text-center">Admin (Akses Penuh)</th>
                  <th className="py-2.5 px-4 text-center">Operasional</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {permissionKeysList.map(key => {
                  const getPerm = (role) => permissions.find(p => p.role === role && p.permission_key === key)?.allowed === 1;
                  const isAdminLockedKey = key === 'financial_config_manage' || key === 'payment_reverse' || key === 'collateral_auction_approve';

                  return (
                    <tr key={key} className="hover:bg-slate-50">
                      <td className="py-2 px-4 font-mono font-medium text-slate-700">{key}</td>
                      <td className="py-2 px-4 text-center">
                        <span className="text-emerald-700 font-bold">Penuh</span>
                      </td>
                      {['OPERASIONAL'].map(role => {
                        const allowed = getPerm(role);
                        return (
                          <td key={role} className="py-2 px-4 text-center">
                            <button
                              disabled={isAdminLockedKey}
                              onClick={() => togglePermission(role, key, allowed ? 1 : 0)}
                              className={`px-2.5 py-0.5 rounded font-bold text-[10px] transition border ${
                                isAdminLockedKey
                                  ? 'bg-slate-100 text-slate-400 border-slate-200 cursor-not-allowed'
                                  : allowed
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
                                  : 'bg-rose-50 text-rose-700 border-rose-200 hover:bg-rose-100'
                              }`}
                            >
                              {isAdminLockedKey ? 'KHUSUS ADMIN' : allowed ? 'IZINKAN' : 'DIBLOKIR'}
                            </button>
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 5. DATABASE BACKUP & RESTORE TAB */}
      {isAdmin && activeTab === 'backup' && (
        <div className="bg-white border border-slate-200 rounded-lg p-5 shadow-xs space-y-4 text-xs">
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 pb-3 border-b border-slate-100">
            <div>
              <h3 className="font-bold text-slate-900 text-sm">Pencadangan &amp; Pemulihan Basis Data (Backup &amp; Restore)</h3>
              <p className="text-slate-500">Setiap backup menggunakan VACUUM INTO dan diverifikasi integritas SQLite secara otomatis.</p>
            </div>
            <button
              onClick={handleManualBackup}
              disabled={backupLoading}
              className="flex items-center gap-2 px-4 py-2 bg-teal-600 hover:bg-teal-500 text-white font-semibold text-xs rounded-lg shadow-sm transition disabled:opacity-50"
            >
              <Database className="w-4 h-4" />
              <span>{backupLoading ? 'Membuat Cadangan...' : 'Backup Database Sekarang'}</span>
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-600 uppercase font-semibold text-[10px]">
                  <th className="py-2.5 px-3">Nama Berkas Cadangan</th>
                  <th className="py-2.5 px-3">Ukuran File</th>
                  <th className="py-2.5 px-3">Tipe Backup</th>
                  <th className="py-2.5 px-3">Tanggal &amp; Waktu</th>
                  <th className="py-2.5 px-3 text-center">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {backups.map(b => (
                  <tr key={b.id} className="hover:bg-slate-50">
                    <td className="py-2.5 px-3 font-mono font-semibold text-slate-800">{b.filename}</td>
                    <td className="py-2.5 px-3 text-slate-600">{Math.round(b.filesize / 1024)} KB</td>
                    <td className="py-2.5 px-3">
                      <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-slate-100 text-teal-800 border border-slate-200">
                        {b.backup_type}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-slate-600">{formatDateTime(b.created_at)}</td>
                    <td className="py-2.5 px-3 text-center">
                      <div className="flex items-center justify-center gap-1.5">
                        <button
                          onClick={() => handleDownloadBackup(b.filename)}
                          className="p-1 rounded bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 shadow-2xs transition"
                          title="Unduh Berkas SQLite"
                        >
                          <Download className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => handleRestore(b.filename)}
                          className="flex items-center gap-1 px-2 py-1 rounded bg-rose-50 text-rose-700 hover:bg-rose-100 border border-rose-200 font-semibold text-xs transition"
                          title="Pulihkan Database Dari Berkas Ini"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>Restore</span>
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
                {backups.length === 0 && (
                  <tr>
                    <td colSpan={5} className="text-center py-6 text-slate-500">
                      Belum ada cadangan database.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ADD USER MODAL */}
      <Modal
        isOpen={addUserModal}
        onClose={() => setAddUserModal(false)}
        title="Tambah Pengguna Baru"
      >
        <form onSubmit={handleCreateUser} className="space-y-4 text-xs">
          <div>
            <label className="block text-slate-700 font-medium mb-1">Nama Lengkap</label>
            <input
              type="text"
              value={newUser.full_name}
              onChange={(e) => setNewUser({ ...newUser, full_name: e.target.value })}
              required
              className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:border-teal-500"
            />
          </div>

          <div>
            <label className="block text-slate-700 font-medium mb-1">Username Login</label>
            <input
              type="text"
              value={newUser.username}
              onChange={(e) => setNewUser({ ...newUser, username: e.target.value })}
              required
              className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900 font-mono focus:outline-none focus:border-teal-500"
            />
          </div>

          <div>
            <label className="block text-slate-700 font-medium mb-1">Kata Sandi (Password)</label>
            <input
              type="password"
              value={newUser.password}
              onChange={(e) => setNewUser({ ...newUser, password: e.target.value })}
              required
              minLength={8}
              className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:border-teal-500"
            />
          </div>

          <div>
            <label className="block text-slate-700 font-medium mb-1">Peran Akses (Role)</label>
            <select
              value={newUser.role}
              onChange={(e) => setNewUser({ ...newUser, role: e.target.value })}
              className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900 font-medium focus:outline-none focus:border-teal-500"
            >
              <option value="OPERASIONAL">Operasional (Layanan Harian)</option>
              <option value="ADMIN">Admin (Akses Penuh / Owner)</option>
            </select>
          </div>

          <div>
            <label className="block text-slate-700 font-medium mb-1">Nomor HP</label>
            <input
              type="text"
              value={newUser.phone}
              onChange={(e) => setNewUser({ ...newUser, phone: e.target.value })}
              className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:border-teal-500"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setAddUserModal(false)}
              className="px-4 py-2 bg-white border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-50 font-medium text-xs transition"
            >
              Batal
            </button>
            <button
              type="submit"
              className="px-5 py-2 bg-teal-600 hover:bg-teal-500 text-white font-semibold text-xs rounded-lg shadow-sm transition"
            >
              Simpan Pengguna
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
