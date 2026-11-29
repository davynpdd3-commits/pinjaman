import React, { useState, useEffect } from 'react';
import { apiRequest } from '../utils/api';
import { formatDateTime } from '../utils/formatters';
import {
  History,
  Search,
  Filter,
  Shield,
  Clock,
  Eye,
  FileCode2
} from 'lucide-react';
import { Modal } from '../components/Modal';

export function AuditLogs() {
  const [logs, setLogs] = useState([]);
  const [search, setSearch] = useState('');
  const [actionFilter, setActionFilter] = useState('');
  const [entityFilter, setEntityFilter] = useState('');
  const [selectedLog, setSelectedLog] = useState(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [loading, setLoading] = useState(true);

  const loadAuditLogs = async () => {
    try {
      const res = await apiRequest(`/api/audit?search=${encodeURIComponent(search)}&action=${actionFilter}&entity_type=${entityFilter}&limit=200`);
      if (res.logs) setLogs(res.logs);
    } catch (err) {
      console.error('Failed to load audit logs:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAuditLogs();
  }, [search, actionFilter, entityFilter]);

  return (
    <div className="space-y-5">
      {/* Header */}
      <div>
        <h2 className="text-xl font-bold text-slate-900 tracking-tight flex items-center gap-2">
          <History className="w-5 h-5 text-teal-700" />
          <span>Audit Log Trail (Rekam Jejak Permanen)</span>
        </h2>
        <p className="text-xs text-slate-500 mt-0.5">
          Seluruh aktivitas login, transaksi, pencairan, pembayaran, pembatalan, dan perubahan pengaturan tercatat permanen.
        </p>
      </div>

      {/* Filter and Search Bar */}
      <div className="bg-white border border-slate-200 rounded-lg p-3 shadow-xs flex flex-col md:flex-row items-stretch md:items-center gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            placeholder="Cari deskripsi, nama pengguna, atau ID entitas..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full bg-slate-50 border border-slate-200 rounded-md pl-9 pr-4 py-1.5 text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:border-teal-500 focus:ring-1 focus:ring-teal-500"
          />
        </div>

        <div className="flex gap-2">
          <select
            value={actionFilter}
            onChange={(e) => setActionFilter(e.target.value)}
            className="bg-white border border-slate-200 rounded-md px-3 py-1.5 text-xs text-slate-700 focus:outline-none focus:border-teal-500"
          >
            <option value="">Semua Aksi</option>
            <option value="LOGIN">LOGIN</option>
            <option value="CREATE">CREATE</option>
            <option value="PAYMENT">PAYMENT</option>
            <option value="EXTEND">EXTEND</option>
            <option value="CANCEL">CANCEL</option>
            <option value="ARCHIVE">ARCHIVE</option>
            <option value="AUCTION">AUCTION</option>
            <option value="SETTINGS_CHANGE">SETTINGS_CHANGE</option>
            <option value="BACKUP">BACKUP</option>
            <option value="RESTORE">RESTORE</option>
          </select>

          <select
            value={entityFilter}
            onChange={(e) => setEntityFilter(e.target.value)}
            className="bg-white border border-slate-200 rounded-md px-3 py-1.5 text-xs text-slate-700 focus:outline-none focus:border-teal-500"
          >
            <option value="">Semua Entitas</option>
            <option value="TRANSACTION">TRANSACTION</option>
            <option value="PAYMENT">PAYMENT</option>
            <option value="CUSTOMER">CUSTOMER</option>
            <option value="COLLATERAL">COLLATERAL</option>
            <option value="FINANCIAL">FINANCIAL</option>
            <option value="USER">USER</option>
            <option value="SYSTEM">SYSTEM</option>
          </select>
        </div>
      </div>

      {/* Audit Log Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 uppercase font-semibold text-[10px] tracking-wider">
                <th className="py-2.5 px-3.5">Waktu</th>
                <th className="py-2.5 px-3.5">Pengguna &amp; Role</th>
                <th className="py-2.5 px-3.5">Aksi</th>
                <th className="py-2.5 px-3.5">Entitas</th>
                <th className="py-2.5 px-3.5">Keterangan Aktivitas</th>
                <th className="py-2.5 px-3.5">IP Address</th>
                <th className="py-2.5 px-3.5 text-center">Data</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-sans">
              {logs.map(log => (
                <tr key={log.id} className="hover:bg-slate-50/80 transition">
                  <td className="py-2.5 px-3.5 text-slate-600 font-mono text-[11px] whitespace-nowrap">
                    {formatDateTime(log.created_at)}
                  </td>
                  <td className="py-2.5 px-3.5">
                    <div className="font-semibold text-slate-900">{log.user_name}</div>
                    <span className="text-[10px] font-bold text-teal-700">{log.user_role}</span>
                  </td>
                  <td className="py-2.5 px-3.5">
                    <span className={`inline-block px-2 py-0.5 rounded text-[10px] font-bold border ${
                      log.action === 'CREATE'
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        : log.action === 'PAYMENT'
                        ? 'bg-teal-50 text-teal-700 border-teal-200'
                        : log.action === 'CANCEL'
                        ? 'bg-rose-50 text-rose-700 border-rose-200'
                        : log.action === 'LOGIN'
                        ? 'bg-sky-50 text-sky-700 border-sky-200'
                        : 'bg-slate-100 text-slate-700 border-slate-200'
                    }`}>
                      {log.action}
                    </span>
                  </td>
                  <td className="py-2.5 px-3.5 font-mono text-slate-700 text-[11px]">
                    {log.entity_type} {log.entity_id ? `(#${log.entity_id})` : ''}
                  </td>
                  <td className="py-2.5 px-3.5 text-slate-600 max-w-sm">
                    {log.description}
                  </td>
                  <td className="py-2.5 px-3.5 font-mono text-slate-500 text-[10px]">
                    {log.ip_address}
                  </td>
                  <td className="py-2.5 px-3.5 text-center">
                    {(log.old_values || log.new_values) ? (
                      <button
                        onClick={() => { setSelectedLog(log); setModalOpen(true); }}
                        className="p-1.5 rounded bg-white hover:bg-slate-50 text-teal-700 border border-slate-200 transition shadow-2xs"
                        title="Lihat Data Detail Perubahan JSON"
                      >
                        <FileCode2 className="w-3.5 h-3.5" />
                      </button>
                    ) : (
                      <span className="text-slate-400">-</span>
                    )}
                  </td>
                </tr>
              ))}
              {logs.length === 0 && (
                <tr>
                  <td colSpan={7} className="text-center py-8 text-slate-500">
                    Tidak ada catatan audit log yang cocok.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* JSON DETAIL MODAL */}
      {selectedLog && (
        <Modal
          isOpen={modalOpen}
          onClose={() => setModalOpen(false)}
          title={`Detail Audit Log #${selectedLog.id} (${selectedLog.action} ${selectedLog.entity_type})`}
        >
          <div className="space-y-3 text-xs">
            <p className="text-slate-700">{selectedLog.description}</p>

            {selectedLog.old_values && (
              <div>
                <span className="font-bold text-slate-700 block mb-1">Data Sebelum Perubahan (Old):</span>
                <pre className="p-3 bg-slate-50 rounded-lg text-amber-900 font-mono text-[11px] overflow-x-auto max-h-40 border border-slate-200">
                  {JSON.stringify(JSON.parse(selectedLog.old_values), null, 2)}
                </pre>
              </div>
            )}

            {selectedLog.new_values && (
              <div>
                <span className="font-bold text-slate-700 block mb-1">Data Sesudah Perubahan (New):</span>
                <pre className="p-3 bg-slate-50 rounded-lg text-emerald-900 font-mono text-[11px] overflow-x-auto max-h-40 border border-slate-200">
                  {JSON.stringify(JSON.parse(selectedLog.new_values), null, 2)}
                </pre>
              </div>
            )}
          </div>
        </Modal>
      )}
    </div>
  );
}
