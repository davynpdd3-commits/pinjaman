import React from 'react';
import { useCompany } from '../contexts/CompanyContext';
import { formatRupiah, formatDateTime, formatDate, formatPhoneWA } from '../utils/formatters';
import { Printer, MessageCircle, X, CheckCircle } from 'lucide-react';

export function ReceiptModal({ payment, onClose }) {
  const { company } = useCompany();

  if (!payment) return null;

  const handlePrint = () => {
    window.print();
  };

  const handleSendWA = () => {
    const phone = formatPhoneWA(payment.customer_phone);
    const msg = `*KUITANSI PEMBAYARAN RESMI*\n${company.company_name}\n\nNo Kuitansi: ${payment.receipt_number}\nNo Transaksi: ${payment.trx_number}\nNasabah: ${payment.customer_name}\nTanggal: ${formatDateTime(payment.payment_date)}\n\n*Rincian Pembayaran:*\n- Pokok: ${formatRupiah(payment.amount_principal)}\n- Bunga: ${formatRupiah(payment.amount_interest)}\n- Denda: ${formatRupiah(payment.amount_penalty)}\n*TOTAL DIBAYAR: ${formatRupiah(payment.total_paid)}*\n\nStatus Pinjaman: ${payment.trx_status === 'PAID' ? 'LUNAS' : 'AKTIF'}\nKasir: ${payment.cashier_name || 'Kasir'}\n\nTerima kasih telah mempercayai ${company.company_name}.`;
    const url = `https://wa.me/${phone}?text=${encodeURIComponent(msg)}`;
    window.open(url, '_blank');
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-white text-slate-900 rounded-2xl w-full max-w-lg shadow-2xl overflow-hidden print-page">
        {/* Action Bar (Hidden when printing) */}
        <div className="no-print bg-slate-900 text-white px-5 py-3 flex items-center justify-between border-b border-slate-800">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <CheckCircle className="w-4 h-4 text-emerald-400" />
            <span>Kuitansi Pembayaran Digital</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={handleSendWA}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold rounded-lg transition"
            >
              <MessageCircle className="w-3.5 h-3.5" />
              <span>Kirim WA</span>
            </button>
            <button
              onClick={handlePrint}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-teal-600 hover:bg-teal-500 text-white text-xs font-semibold rounded-lg transition"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Cetak / PDF</span>
            </button>
            <button
              onClick={onClose}
              className="p-1.5 text-slate-400 hover:text-white rounded-lg"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Printable Receipt Paper */}
        <div className="p-6 text-sm">
          {/* Header */}
          <div className="text-center border-b-2 border-slate-900 pb-4 mb-4">
            <img
              src={company.logo_url || '/logo.jpg'}
              alt="Logo"
              className="w-14 h-14 mx-auto mb-2 object-contain"
            />
            <h2 className="text-lg font-black tracking-tight uppercase text-slate-900">{company.company_name}</h2>
            <p className="text-xs text-slate-600 leading-tight">{company.address}</p>
            <p className="text-xs text-slate-600">Telp / WA: {company.phone} | {company.whatsapp}</p>
          </div>

          <div className="text-center mb-4">
            <span className="inline-block px-3 py-1 bg-slate-100 rounded-md font-bold text-xs uppercase tracking-wider text-slate-800">
              Kuitansi Bukti Pembayaran
            </span>
          </div>

          {/* Meta Info */}
          <div className="grid grid-cols-2 gap-2 text-xs mb-4 bg-slate-50 p-3 rounded-lg border border-slate-200">
            <div>
              <span className="text-slate-500 block">No Kuitansi:</span>
              <span className="font-bold font-mono text-slate-800">{payment.receipt_number}</span>
            </div>
            <div className="text-right">
              <span className="text-slate-500 block">Tanggal & Waktu:</span>
              <span className="font-semibold text-slate-800">{formatDateTime(payment.payment_date)}</span>
            </div>
            <div>
              <span className="text-slate-500 block">No Transaksi:</span>
              <span className="font-mono text-slate-800">{payment.trx_number}</span>
            </div>
            <div className="text-right">
              <span className="text-slate-500 block">Metode Pembayaran:</span>
              <span className="font-semibold text-slate-800">{payment.payment_method || 'TUNAI (CASH)'}</span>
            </div>
          </div>

          {/* Customer Info */}
          <div className="mb-4 text-xs border-b border-slate-200 pb-3">
            <div className="flex justify-between py-0.5">
              <span className="text-slate-500">Diterima Dari:</span>
              <span className="font-bold text-slate-900">{payment.customer_name}</span>
            </div>
            <div className="flex justify-between py-0.5">
              <span className="text-slate-500">No. WhatsApp / HP:</span>
              <span className="text-slate-800">{payment.customer_phone}</span>
            </div>
            {payment.collateral_name && (
              <div className="flex justify-between py-0.5">
                <span className="text-slate-500">Barang Jaminan:</span>
                <span className="text-slate-800">{payment.collateral_name}</span>
              </div>
            )}
          </div>

          {/* Payment Breakdown */}
          <div className="space-y-1.5 text-xs mb-4">
            <div className="flex justify-between py-1 border-b border-slate-100">
              <span className="text-slate-600">Alokasi Pokok Pinjaman</span>
              <span className="font-semibold">{formatRupiah(payment.amount_principal)}</span>
            </div>
            <div className="flex justify-between py-1 border-b border-slate-100">
              <span className="text-slate-600">Alokasi Pembayaran Bunga</span>
              <span className="font-semibold">{formatRupiah(payment.amount_interest)}</span>
            </div>
            <div className="flex justify-between py-1 border-b border-slate-100">
              <span className="text-slate-600">Alokasi Denda Keterlambatan</span>
              <span className="font-semibold">{formatRupiah(payment.amount_penalty)}</span>
            </div>
            <div className="flex justify-between py-2 border-t-2 border-slate-900 font-bold text-base text-slate-900">
              <span>TOTAL DIBAYAR</span>
              <span className="text-teal-700">{formatRupiah(payment.total_paid)}</span>
            </div>
          </div>

          {/* Footer Note */}
          <div className="text-[10px] text-slate-500 mb-6 bg-slate-50 p-2.5 rounded border border-slate-200 text-center">
            {company.footer_receipt_note || 'Harap simpan kuitansi ini sebagai bukti sah pembayaran.'}
          </div>

          {/* Signatures */}
          <div className="grid grid-cols-2 text-center text-xs pt-2">
            <div>
              <p className="text-slate-500 mb-12">Penyetor / Nasabah,</p>
              <p className="font-bold border-t border-slate-400 mx-6 pt-1">{payment.customer_name}</p>
            </div>
            <div>
              <p className="text-slate-500 mb-12">Kasir / Penerima,</p>
              <p className="font-bold border-t border-slate-400 mx-6 pt-1">{payment.cashier_name || 'Kasir Operasional'}</p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
