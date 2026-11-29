import React, { useState } from 'react';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { CompanyProvider } from './contexts/CompanyContext';
import { Navbar } from './components/Navbar';
import { Sidebar } from './components/Sidebar';
import { MobileNav } from './components/MobileNav';
import { PWAInstallBanner } from './components/PWAInstallBanner';

import { Login } from './pages/Login';
import { Dashboard } from './pages/Dashboard';
import { Transactions } from './pages/Transactions';
import { Customers } from './pages/Customers';
import { Collaterals } from './pages/Collaterals';
import { Payments } from './pages/Payments';
import { CalendarView } from './pages/CalendarView';
import { Financials } from './pages/Financials';
import { Reports } from './pages/Reports';
import { Settings } from './pages/Settings';
import { AuditLogs } from './pages/AuditLogs';

function MainApp() {
  const { user, loading } = useAuth();
  const [currentTab, setTab] = useState('dashboard');

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center text-slate-700">
        <div className="flex flex-col items-center gap-3">
          <div className="w-8 h-8 border-3 border-teal-700 border-t-transparent rounded-full animate-spin"></div>
          <span className="text-xs font-semibold tracking-wider text-slate-500">MEMUAT SISTEM OPERASIONAL...</span>
        </div>
      </div>
    );
  }

  if (!user) {
    return <Login />;
  }

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col text-slate-900">
      {/* PWA Installation Prompt Bar */}
      <PWAInstallBanner />

      {/* Top Navbar */}
      <Navbar />

      {/* Main Container */}
      <div className="flex-1 flex overflow-hidden">
        {/* Desktop Sidebar */}
        <Sidebar currentTab={currentTab} setTab={setTab} />

        {/* Content Page Area */}
        <main className="flex-1 overflow-y-auto p-4 sm:p-5 lg:p-6 pb-20 lg:pb-8">
          {currentTab === 'dashboard' && <Dashboard setTab={setTab} />}
          {currentTab === 'transactions' && <Transactions />}
          {currentTab === 'customers' && <Customers />}
          {currentTab === 'collaterals' && <Collaterals />}
          {currentTab === 'payments' && <Payments />}
          {currentTab === 'calendar' && <CalendarView setTab={setTab} />}
          {currentTab === 'financials' && <Financials />}
          {currentTab === 'reports' && <Reports />}
          {currentTab === 'audit' && <AuditLogs />}
          {currentTab === 'settings' && <Settings />}
        </main>
      </div>

      {/* Mobile Bottom Navigation */}
      <MobileNav currentTab={currentTab} setTab={setTab} />
    </div>
  );
}

export function App() {
  return (
    <CompanyProvider>
      <AuthProvider>
        <MainApp />
      </AuthProvider>
    </CompanyProvider>
  );
}

export default App;
