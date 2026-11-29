import React, { useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { useCompany } from '../contexts/CompanyContext';
import { Lock, User, ArrowRight, AlertCircle } from 'lucide-react';

export function Login() {
  const { login } = useAuth();
  const { company } = useCompany();

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);

    try {
      await login(username, password);
    } catch (err) {
      setError(err.message || 'Gagal masuk. Periksa kembali username dan sandi.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-100 flex flex-col justify-center items-center px-4 py-8">
      <div className="w-full max-w-sm bg-white border border-slate-200 rounded-lg p-6 sm:p-7 shadow-sm">
        {/* Company Header */}
        <div className="text-center mb-5">
          {company.logo_url ? (
            <img src={company.logo_url} alt="Logo" className="w-16 h-16 mx-auto mb-3 object-contain rounded-lg bg-[#F5F0E8] p-1.5 border border-slate-200 shadow-xs" />
          ) : (
            <img src="/logo.jpg" alt="Logo" className="w-16 h-16 mx-auto mb-3 object-contain rounded-lg bg-[#F5F0E8] p-1.5 border border-slate-200 shadow-xs" />
          )}
          <h1 className="text-lg font-bold text-slate-900 tracking-tight">{company.company_name}</h1>
          <p className="text-xs text-slate-500 mt-0.5">Sistem Operasional Layanan Dana &amp; Pinjaman</p>
        </div>

        {error && (
          <div className="mb-4 p-2.5 rounded-md bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-3.5 text-xs">
          <div>
            <label className="block font-medium text-slate-700 mb-1">Username Pengguna</label>
            <div className="relative">
              <User className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                required
                className="w-full bg-white border border-slate-300 rounded-md pl-9 pr-3 py-2 text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-1 focus:ring-teal-700 focus:border-teal-700 transition"
                placeholder="Masukkan username"
              />
            </div>
          </div>

          <div>
            <label className="block font-medium text-slate-700 mb-1">Kata Sandi</label>
            <div className="relative">
              <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                className="w-full bg-white border border-slate-300 rounded-md pl-9 pr-3 py-2 text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-1 focus:ring-teal-700 focus:border-teal-700 transition"
                placeholder="Masukkan kata sandi"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full py-2.5 bg-slate-900 hover:bg-slate-800 text-white font-medium rounded-md text-xs transition flex items-center justify-center gap-2 shadow-xs disabled:opacity-50 mt-2"
          >
            {loading ? (
              <span>Memproses...</span>
            ) : (
              <>
                <span>Masuk ke Sistem</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </>
            )}
          </button>
        </form>

        <div className="mt-5 pt-3.5 border-t border-slate-100 text-center text-[11px] text-slate-500">
          Hubungi Admin jika Anda memerlukan akun atau lupa kata sandi.
        </div>

        <div className="mt-2 text-center text-[10px] text-slate-400">
          Sistem Terenkripsi &amp; Dilindungi Audit Log Permanen
        </div>
      </div>
    </div>
  );
}
