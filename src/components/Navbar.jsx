import React from 'react';
import { useAuth } from '../contexts/AuthContext';
import { useCompany } from '../contexts/CompanyContext';
import { LogOut, Wifi, WifiOff, RefreshCw, Shield, User as UserIcon, Smartphone } from 'lucide-react';

export function Navbar({ onInstallClick, canInstall }) {
  const { user, logout, syncStatus } = useAuth();
  const { company } = useCompany();

  return (
    <header className="no-print bg-slate-900 border-b border-slate-800 sticky top-0 z-30 px-4 py-2.5 flex items-center justify-between shadow-sm">
      {/* Brand & Logo */}
      <div className="flex items-center gap-3">
        {company.logo_url ? (
          <img src={company.logo_url} alt="Logo" className="w-9 h-9 rounded-md object-contain bg-[#F5F0E8] border border-slate-700 p-0.5" />
        ) : (
          <img src="/logo.jpg" alt="Logo" className="w-9 h-9 rounded-md object-contain bg-[#F5F0E8] border border-slate-700 p-0.5" />
        )}
        <div>
          <h1 className="font-bold text-white text-sm tracking-tight leading-none">
            {company.company_name}
          </h1>
          <p className="text-[11px] text-slate-400 hidden sm:block mt-0.5 leading-none">
            {company.slogan || 'Sistem Operasional Internal Gadai & Pinjaman'}
          </p>
        </div>
      </div>

      {/* Right Controls */}
      <div className="flex items-center gap-2 sm:gap-3">
        {/* PWA Install Button if available */}
        {canInstall && (
          <button
            onClick={onInstallClick}
            className="hidden sm:flex items-center gap-1.5 px-2.5 py-1 bg-amber-500/10 text-amber-400 border border-amber-500/30 rounded-md text-xs font-medium hover:bg-amber-500/20 transition"
            title="Install aplikasi di perangkat"
          >
            <Smartphone className="w-3.5 h-3.5" />
            <span>Install PWA</span>
          </button>
        )}

        {/* Real-time Sync Status Indicator */}
        <div
          className={`flex items-center gap-1.5 px-2 py-0.5 rounded text-[11px] font-medium border ${
            syncStatus === 'online'
              ? 'bg-emerald-950/40 text-emerald-300 border-emerald-800/60'
              : syncStatus === 'syncing'
              ? 'bg-sky-950/40 text-sky-300 border-sky-800/60 animate-pulse'
              : 'bg-rose-950/40 text-rose-300 border-rose-800/60'
          }`}
          title="Status Sinkronisasi Data Antarperangkat"
        >
          {syncStatus === 'online' && <Wifi className="w-3 h-3 text-emerald-400" />}
          {syncStatus === 'syncing' && <RefreshCw className="w-3 h-3 text-sky-400 animate-spin" />}
          {syncStatus === 'offline' && <WifiOff className="w-3 h-3 text-rose-400" />}
          <span className="hidden md:inline">
            {syncStatus === 'online' ? 'Tersinkronisasi' : syncStatus === 'syncing' ? 'Memperbarui...' : 'Offline'}
          </span>
        </div>

        {/* User Badge */}
        {user && (
          <div className="flex items-center gap-2 border-l border-slate-800 pl-2 sm:pl-3">
            <div className="text-right hidden sm:block">
              <div className="text-xs font-semibold text-slate-200 leading-tight">{user.full_name}</div>
              <div className="text-[10px] uppercase font-bold tracking-wider text-teal-400 leading-tight">{user.role}</div>
            </div>
            <div className="w-7 h-7 rounded-md bg-slate-800 border border-slate-700 flex items-center justify-center text-slate-300 font-semibold text-xs">
              {user.role === 'ADMIN' ? <Shield className="w-3.5 h-3.5 text-amber-400" /> : <UserIcon className="w-3.5 h-3.5" />}
            </div>
            <button
              onClick={logout}
              className="p-1.5 text-slate-400 hover:text-rose-400 hover:bg-slate-800 rounded-md transition"
              title="Keluar dari akun"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        )}
      </div>
    </header>
  );
}
