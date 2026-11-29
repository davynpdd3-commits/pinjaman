import React, { useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import {
  LayoutDashboard,
  ReceiptText,
  Users,
  CreditCard,
  Menu,
  X,
  ShieldCheck,
  CalendarDays,
  Wallet,
  FileSpreadsheet,
  History,
  Settings
} from 'lucide-react';

export function MobileNav({ currentTab, setTab }) {
  const { hasPermission, hasRole } = useAuth();
  const [drawerOpen, setDrawerOpen] = useState(false);

  const mainTabs = [
    { id: 'dashboard', label: 'Beranda', icon: LayoutDashboard },
    { id: 'transactions', label: 'Transaksi', icon: ReceiptText },
    { id: 'customers', label: 'Nasabah', icon: Users },
    { id: 'payments', label: 'Kasir', icon: CreditCard }
  ];

  const moreTabs = [
    { id: 'collaterals', label: 'Barang Jaminan', icon: ShieldCheck, perm: 'collateral_view' },
    { id: 'calendar', label: 'Kalender Jatuh Tempo', icon: CalendarDays, perm: 'transaction_view' },
    { id: 'financials', label: 'Finansial & Kas', icon: Wallet, perm: 'financial_view' },
    { id: 'reports', label: 'Laporan & Ekspor', icon: FileSpreadsheet, perm: 'report_view' },
    { id: 'audit', label: 'Audit Log Trail', icon: History, perm: 'audit_log_view' },
    {
      id: 'settings',
      label: hasRole('ADMIN') ? 'Pengaturan & Backup' : 'Aturan Bunga/Denda',
      icon: Settings,
      check: () => hasRole('ADMIN') || hasPermission('financial_config_view')
    }
  ];

  const filteredMore = moreTabs.filter(item => {
    if (item.check) return item.check();
    if (item.role && !hasRole(...item.role)) return false;
    if (item.perm && !hasPermission(item.perm)) return false;
    return true;
  });

  return (
    <>
      {drawerOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex flex-col justify-end">
          <div className="bg-slate-900 border-t border-slate-800 rounded-t-xl p-4 max-h-[75vh] overflow-y-auto shadow-2xl">
            <div className="flex items-center justify-between pb-3 border-b border-slate-800">
              <div className="flex items-center gap-2.5">
                <img src="/logo.jpg" alt="Logo" className="w-8 h-8 rounded-md object-contain bg-[#F5F0E8] p-0.5 border border-slate-700 shrink-0" />
                <span className="font-bold text-white text-sm">Menu Lainnya</span>
              </div>
              <button
                onClick={() => setDrawerOpen(false)}
                className="p-1 rounded-md bg-slate-800 text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2 pt-3">
              {filteredMore.map(item => {
                const Icon = item.icon;
                const isActive = currentTab === item.id;
                return (
                  <button
                    key={item.id}
                    onClick={() => {
                      setTab(item.id);
                      setDrawerOpen(false);
                    }}
                    className={`flex items-center gap-2.5 p-2.5 rounded-md text-left font-medium text-xs transition border ${
                      isActive
                        ? 'bg-slate-800 text-teal-300 border-teal-500/50'
                        : 'bg-slate-800/50 text-slate-300 border-slate-700/60 hover:bg-slate-800'
                    }`}
                  >
                    <Icon className="w-4 h-4 text-teal-400 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      <nav className="no-print lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-slate-900/98 border-t border-slate-800 px-2 py-1 flex items-center justify-around shadow-lg">
        {mainTabs.map(tab => {
          const Icon = tab.icon;
          const isActive = currentTab === tab.id;
          return (
            <button
              key={tab.id}
              onClick={() => {
                setTab(tab.id);
                setDrawerOpen(false);
              }}
              className={`flex flex-col items-center justify-center py-1 px-2.5 rounded-md transition ${
                isActive ? 'text-teal-400 font-semibold' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Icon className="w-4 h-4 mb-0.5" />
              <span className="text-[10px] leading-none">{tab.label}</span>
            </button>
          );
        })}
        <button
          onClick={() => setDrawerOpen(true)}
          className={`flex flex-col items-center justify-center py-1 px-2.5 rounded-md transition ${
            drawerOpen ? 'text-teal-400 font-semibold' : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          <Menu className="w-4 h-4 mb-0.5" />
          <span className="text-[10px] leading-none">Lainnya</span>
        </button>
      </nav>
    </>
  );
}
