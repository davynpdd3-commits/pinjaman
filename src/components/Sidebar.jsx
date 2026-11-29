import React from 'react';
import { useAuth } from '../contexts/AuthContext';
import { useCompany } from '../contexts/CompanyContext';
import {
  LayoutDashboard,
  ReceiptText,
  Users,
  ShieldCheck,
  CreditCard,
  CalendarDays,
  Wallet,
  FileSpreadsheet,
  History,
  Settings
} from 'lucide-react';

export function Sidebar({ currentTab, setTab }) {
  const { hasPermission, hasRole } = useAuth();
  const { company } = useCompany();

  const navItems = [
    { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, perm: 'dashboard_view' },
    { id: 'transactions', label: 'Transaksi Gadai', icon: ReceiptText, perm: 'transaction_view' },
    { id: 'customers', label: 'Data Nasabah', icon: Users, perm: 'customer_view' },
    { id: 'collaterals', label: 'Barang Jaminan', icon: ShieldCheck, perm: 'collateral_view' },
    { id: 'payments', label: 'Kasir & Pembayaran', icon: CreditCard, perm: 'payment_view' },
    { id: 'calendar', label: 'Kalender Jatuh Tempo', icon: CalendarDays, perm: 'transaction_view' },
    { id: 'financials', label: 'Finansial & Kas', icon: Wallet, perm: 'financial_view' },
    { id: 'reports', label: 'Laporan & Ekspor', icon: FileSpreadsheet, perm: 'report_view' },
    { id: 'audit', label: 'Audit Log Trail', icon: History, perm: 'audit_log_view' },
    {
      id: 'settings',
      label: hasRole('ADMIN') ? 'Pengaturan & Aturan' : 'Aturan Bunga & Denda',
      icon: Settings,
      check: () => hasRole('ADMIN') || hasPermission('financial_config_view')
    }
  ];

  const visibleItems = navItems.filter(item => {
    if (item.check) return item.check();
    if (item.role && !hasRole(...item.role)) return false;
    if (item.perm && !hasPermission(item.perm)) return false;
    return true;
  });

  return (
    <aside className="no-print hidden lg:flex flex-col w-60 bg-slate-900 border-r border-slate-800 p-3 shrink-0 shadow-sm">
      {/* Logo & Brand */}
      <div className="flex items-center gap-2.5 px-2 pb-3 mb-2 border-b border-slate-800">
        <img
          src={company?.logo_url || '/logo.jpg'}
          alt="Logo"
          className="w-9 h-9 rounded-md object-contain bg-[#F5F0E8] border border-slate-700 p-0.5 shrink-0"
        />
        <div className="min-w-0">
          <div className="text-xs font-bold text-white leading-tight truncate">
            {company?.company_name || 'Gadai Pro'}
          </div>
          <div className="text-[10px] text-slate-400 leading-tight">Sistem Gadai & Pinjaman</div>
        </div>
      </div>

      <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-2 px-3">
        Menu Operasional
      </div>
      <nav className="space-y-0.5">
        {visibleItems.map(item => {
          const Icon = item.icon;
          const isActive = currentTab === item.id;
          return (
            <button
              key={item.id}
              onClick={() => setTab(item.id)}
              className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-md text-xs font-medium transition ${
                isActive
                  ? 'bg-slate-800 text-teal-300 font-semibold border-l-2 border-teal-500 shadow-sm'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/60'
              }`}
            >
              <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-teal-400' : 'text-slate-400'}`} />
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="mt-auto pt-3 border-t border-slate-800">
        <div className="bg-slate-800/50 rounded-md p-2.5 border border-slate-800 text-xs text-slate-400">
          <div className="flex items-center gap-1.5 font-semibold text-slate-300 text-[11px] mb-0.5">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500"></span>
            Internal Enterprise
          </div>
          <p className="text-[10px] text-slate-400 leading-tight">
            Akses privat perusahaan. Seluruh transaksi terekam audit log.
          </p>
        </div>
      </div>
    </aside>
  );
}
