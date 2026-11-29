import React from 'react';
import { useCompany } from '../contexts/CompanyContext';
import { formatRupiah, formatDate } from '../utils/formatters';
import { Printer, X, FileText } from 'lucide-react';

export function SPKModal({ transaction, onClose }) {
  const { company } = useCompany();

  if (!transaction) return null;

  const handlePrint = () => {
    window.print();
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-white text-slate-900 rounded-2xl w-full max-w-2xl shadow-2xl overflow-hidden print-page">
        {/* Action Header */}
        <div className="no-print bg-slate-900 text-white px-5 py-3 flex items-center justify-between border-b border-slate-800">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <FileText className="w-4 h-4 text-teal-400" />
            <span>Surat Perjanjian Gadai & Pinjaman (SPK)</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={handlePrint}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-teal-600 hover:bg-teal-500 text-white text-xs font-semibold rounded-lg transition"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Cetak Dokumen</span>
            </button>
            <button
              onClick={onClose}
              className="p-1.5 text-slate-400 hover:text-white rounded-lg"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Printable Contract */}
        <div className="p-8 text-xs leading-relaxed text-slate-800">
          <div className="text-center border-b-2 border-slate-900 pb-3 mb-4">
            <img
              src={company.logo_url || '/logo.jpg'}
              alt="Logo"
              className="w-12 h-12 mx-auto mb-2 object-contain"
            />
            <h1 className="text-base font-extrabold uppercase text-slate-900">{company.company_name}</h1>
            <p className="text-[11px] text-slate-600">{company.address} | Telp: {company.phone}</p>
          </div>

          <div className="text-center mb-6">
            <h2 className="text-sm font-bold tracking-wider uppercase underline">
              SURAT BUKTI KREDIT / GADAI (SPK)
            </h2>
            <p className="font-mono text-xs font-semibold text-slate-700">Nomor: {transaction.trx_number}</p>
          </div>

          <p className="mb-3">
            Pada hari ini telah disepakati perjanjian pinjaman/gadai antara <strong>{company.company_name}</strong> (selaku Pihak Pertama/Kreditur) dengan nasabah di bawah ini (selaku Pihak Kedua/Debitur):
          </p>

          {/* Customer Details */}
          <div className="bg-slate-50 p-3 rounded-lg border border-slate-200 mb-4 space-y-1">
            <div className="grid grid-cols-3">
              <span className="text-slate-500">Nama Lengkap</span>
              <span className="col-span-2 font-bold">: {transaction.customer_name}</span>
            </div>
            <div className="grid grid-cols-3">
              <span className="text-slate-500">Nomor KTP / NIK</span>
              <span className="col-span-2 font-mono">: {transaction.nik || '-'}</span>
            </div>
            <div className="grid grid-cols-3">
              <span className="text-slate-500">Nomor Telepon / WA</span>
              <span className="col-span-2">: {transaction.customer_phone}</span>
            </div>
            <div className="grid grid-cols-3">
              <span className="text-slate-500">Alamat Tempat Tinggal</span>
              <span className="col-span-2">: {transaction.customer_address || '-'}</span>
            </div>
          </div>

          {/* Loan & Collateral Details */}
          <h3 className="font-bold text-slate-900 mb-1 border-b border-slate-200 pb-1">DETAIL PINJAMAN & JAMINAN</h3>
          <div className="grid grid-cols-2 gap-4 mb-4">
            <div className="space-y-1">
              <div className="flex justify-between">
                <span className="text-slate-500">Pokok Pinjaman:</span>
                <span className="font-bold">{formatRupiah(transaction.principal_amount)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Sewa Modal / Bunga:</span>
                <span className="font-semibold">{transaction.interest_rate_percent}% ({formatRupiah(transaction.interest_amount_total)})</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Biaya Administrasi:</span>
                <span className="font-semibold">{formatRupiah(transaction.admin_fee)}</span>
              </div>
            </div>
            <div className="space-y-1">
              <div className="flex justify-between">
                <span className="text-slate-500">Tanggal Pencairan:</span>
                <span className="font-semibold">{formatDate(transaction.start_date)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Tanggal Jatuh Tempo:</span>
                <span className="font-bold text-red-600">{formatDate(transaction.due_date)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Masa Tenor:</span>
                <span className="font-semibold">{transaction.tenor_days} Hari</span>
              </div>
            </div>
          </div>

          {/* Collateral Details */}
          {transaction.collateral_name && (
            <div className="bg-amber-50/60 p-3 rounded-lg border border-amber-200 mb-4">
              <span className="font-bold text-amber-900 block mb-1">Barang Jaminan yang Diserahkan:</span>
              <p className="font-medium text-slate-800">
                {transaction.collateral_name} ({transaction.collateral_type})
              </p>
              <div className="text-[11px] text-slate-600 mt-1">
                Kondisi: {transaction.collateral_condition || 'Baik'} | No. Seri/Rangka: {transaction.collateral_serial || '-'} | Taksiran: {formatRupiah(transaction.collateral_val)}
              </div>
            </div>
          )}

          {/* Legal Clauses */}
          <div className="text-[10px] text-slate-600 space-y-1 mb-6 border-t border-slate-200 pt-2">
            <p className="font-bold text-slate-700">KETENTUAN DAN KESEPAKATAN:</p>
            <p>1. Debitur wajib melunasi pinjaman beserta bunga selambat-lambatnya pada tanggal jatuh tempo yang tertera.</p>
            <p>2. Perpanjangan tenor dapat dilakukan dengan membayar biaya sewa modal (bunga) dan denda yang timbul.</p>
            <p>3. Apabila melewati tanggal jatuh tempo ditambah masa tenggang ({transaction.grace_period_days || 3} hari), dikenakan denda keterlambatan sebesar {transaction.penalty_rate_percent || 0.5}% per hari.</p>
            <p>4. Apabila setelah 14 (empat belas) hari dari tanggal jatuh tempo Debitur tidak melakukan pelunasan/perpanjangan, Kreditur berhak penuh melakukan eksekusi/lelang barang jaminan tanpa tuntutan hukum.</p>
          </div>

          {/* Signatures */}
          <div className="grid grid-cols-2 text-center pt-2">
            <div>
              <p className="text-slate-500 mb-14">Pihak Pertama (Kreditur),</p>
              <p className="font-bold border-t border-slate-400 mx-8 pt-1">{company.company_name}</p>
            </div>
            <div>
              <p className="text-slate-500 mb-14">Pihak Kedua (Debitur),</p>
              <p className="font-bold border-t border-slate-400 mx-8 pt-1">{transaction.customer_name}</p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
