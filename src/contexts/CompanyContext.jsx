import React, { createContext, useContext, useState, useEffect } from 'react';
import { apiRequest } from '../utils/api';

const CompanyContext = createContext(null);

export function CompanyProvider({ children }) {
  const [company, setCompany] = useState({
    company_name: 'CASH URGENT SERVICE',
    slogan: 'Layanan Cepat, Aman & Terpercaya',
    logo_url: '/logo.jpg',
    address: 'Jl. Sudirman No. 88, Pusat Bisnis, Jakarta',
    phone: '021-5551234',
    whatsapp: '081234567890',
    email: 'info@cashurgentservice.co.id',
    primary_color: '#0f766e',
    accent_color: '#d97706',
    currency_symbol: 'Rp',
    default_interest_rate: 2.5,
    default_penalty_rate: 0.5,
    default_grace_days: 3,
    footer_receipt_note: 'Barang jaminan yang tidak ditebus/diperpanjang setelah 14 hari jatuh tempo akan diproses sesuai ketentuan.'
  });

  const loadCompany = async () => {
    try {
      const res = await apiRequest('/api/company');
      if (res.company) {
        setCompany(res.company);
        applyThemeColors(res.company.primary_color, res.company.accent_color);
        document.title = `${res.company.company_name} - Sistem Operasional`;
      }
    } catch (err) {
      console.log('Using default company branding');
    }
  };

  const applyThemeColors = (primary, accent) => {
    if (!primary) return;
    const root = document.documentElement;
    root.style.setProperty('--primary', primary);
    root.style.setProperty('--accent', accent || '#d97706');
    // Also update meta theme-color for mobile browser header
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.setAttribute('content', primary);
  };

  useEffect(() => {
    loadCompany();
  }, []);

  return (
    <CompanyContext.Provider value={{ company, setCompany, reloadCompany: loadCompany }}>
      {children}
    </CompanyContext.Provider>
  );
}

export function useCompany() {
  return useContext(CompanyContext);
}
