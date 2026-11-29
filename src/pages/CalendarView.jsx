import React, { useState, useEffect } from 'react';
import { apiRequest } from '../utils/api';
import { formatRupiah, formatDate } from '../utils/formatters';
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  AlertTriangle,
  Clock,
  MessageCircle,
  CreditCard
} from 'lucide-react';

export function CalendarView({ setTab }) {
  const [currentDate, setCurrentDate] = useState(new Date());
  const [events, setEvents] = useState([]);
  const [selectedDayEvents, setSelectedDayEvents] = useState([]);
  const [selectedDayStr, setSelectedDayStr] = useState('');

  const year = currentDate.getFullYear();
  const month = currentDate.getMonth() + 1;

  const loadCalendarEvents = async () => {
    try {
      const res = await apiRequest(`/api/transactions/calendar?year=${year}&month=${month}`);
      if (res.events) {
        setEvents(res.events);
      }
    } catch (err) {
      console.error('Failed to load calendar events:', err);
    }
  };

  useEffect(() => {
    loadCalendarEvents();
  }, [currentDate]);

  // Calendar Grid Math
  const daysInMonth = new Date(year, month, 0).getDate();
  const firstDayIndex = new Date(year, month - 1, 1).getDay(); // 0 is Sun

  const prevMonth = () => {
    setCurrentDate(new Date(year, month - 2, 1));
  };

  const nextMonth = () => {
    setCurrentDate(new Date(year, month, 1));
  };

  const monthNames = [
    'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
    'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
  ];

  const handleDayClick = (day) => {
    const dayStr = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    setSelectedDayStr(dayStr);
    const matched = events.filter(e => e.due_date === dayStr);
    setSelectedDayEvents(matched);
  };

  const sendWAReminder = async (trx) => {
    try {
      const res = await apiRequest('/api/wa/reminder', {
        method: 'POST',
        body: JSON.stringify({ transaction_id: trx.id })
      });
      if (res.directLink) {
        window.open(res.directLink, '_blank');
      } else {
        alert('Notifikasi pengingat WhatsApp dikirim.');
      }
    } catch (err) {
      alert(err.message);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900 tracking-tight flex items-center gap-2">
            <CalendarDays className="w-5 h-5 text-teal-700" />
            <span>Kalender Jatuh Tempo Terintegrasi</span>
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Pantau seluruh pinjaman yang mendekati jatuh tempo dan tindaklanjuti penagihan tepat waktu.
          </p>
        </div>

        <div className="flex items-center gap-1 bg-white border border-slate-200 p-1 rounded-lg shadow-2xs">
          <button
            onClick={prevMonth}
            className="p-1 text-slate-500 hover:text-slate-800 rounded hover:bg-slate-100 transition"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <span className="text-xs font-bold text-slate-800 px-2.5">
            {monthNames[month - 1]} {year}
          </span>
          <button
            onClick={nextMonth}
            className="p-1 text-slate-500 hover:text-slate-800 rounded hover:bg-slate-100 transition"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Calendar Grid */}
        <div className="lg:col-span-2 bg-white border border-slate-200 rounded-lg p-4 shadow-xs">
          <div className="grid grid-cols-7 gap-1 text-center font-semibold text-slate-500 text-[11px] mb-2 py-1 bg-slate-50 rounded-md">
            <div>Min</div>
            <div>Sen</div>
            <div>Sel</div>
            <div>Rab</div>
            <div>Kam</div>
            <div>Jum</div>
            <div>Sab</div>
          </div>

          <div className="grid grid-cols-7 gap-1.5">
            {/* Empty slots for starting day */}
            {Array.from({ length: firstDayIndex }).map((_, i) => (
              <div key={`empty-${i}`} className="h-16 sm:h-20 bg-slate-50/50 rounded-md border border-slate-100"></div>
            ))}

            {/* Days in Month */}
            {Array.from({ length: daysInMonth }).map((_, i) => {
              const day = i + 1;
              const dateStr = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
              const dayEvents = events.filter(e => e.due_date === dateStr);
              const isSelected = selectedDayStr === dateStr;

              const hasOverdue = dayEvents.some(e => e.status === 'OVERDUE' || (new Date() > new Date(e.due_date)));

              return (
                <div
                  key={day}
                  onClick={() => handleDayClick(day)}
                  className={`h-16 sm:h-20 p-1.5 rounded-md border flex flex-col justify-between cursor-pointer transition ${
                    isSelected
                      ? 'border-teal-500 bg-teal-50/50 shadow-2xs'
                      : 'border-slate-100 bg-white hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className={`text-xs font-bold ${isSelected ? 'text-teal-800' : 'text-slate-700'}`}>
                      {day}
                    </span>
                    {dayEvents.length > 0 && (
                      <span className={`w-2 h-2 rounded-full ${hasOverdue ? 'bg-rose-500' : 'bg-amber-500'}`}></span>
                    )}
                  </div>

                  {dayEvents.length > 0 && (
                    <div className="space-y-0.5">
                      <div className={`px-1 py-0.5 rounded text-[10px] font-bold truncate text-center border ${
                        hasOverdue
                          ? 'bg-rose-50 text-rose-700 border-rose-200'
                          : 'bg-amber-50 text-amber-800 border-amber-200'
                      }`}>
                        {dayEvents.length} Pinjaman
                      </div>
                      <div className="text-[9px] text-slate-500 font-mono text-center hidden sm:block truncate">
                        {formatRupiah(dayEvents.reduce((acc, curr) => acc + (curr.principal_amount - curr.principal_paid), 0))}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Selected Date Details Sidebar */}
        <div className="bg-white border border-slate-200 rounded-lg p-4 shadow-xs flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 mb-3">
              <h3 className="font-bold text-slate-900 text-sm">
                {selectedDayStr ? formatDate(selectedDayStr) : 'Pilih Tanggal'}
              </h3>
              <span className="text-xs font-semibold text-teal-700">
                {selectedDayEvents.length} Transaksi
              </span>
            </div>

            <div className="space-y-2.5 max-h-[460px] overflow-y-auto pr-1">
              {selectedDayEvents.map(e => (
                <div key={e.id} className="bg-slate-50 border border-slate-200 p-3 rounded-lg text-xs space-y-2">
                  <div className="flex items-start justify-between">
                    <div>
                      <div className="font-bold text-slate-900 text-xs">{e.customer_name}</div>
                      <div className="font-mono text-[10px] text-teal-700 font-semibold">{e.trx_number}</div>
                    </div>
                    <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold border ${
                      e.status === 'OVERDUE'
                        ? 'bg-rose-50 text-rose-700 border-rose-200'
                        : 'bg-amber-50 text-amber-800 border-amber-200'
                    }`}>
                      {e.status}
                    </span>
                  </div>

                  <div className="bg-white p-2 rounded border border-slate-200 space-y-0.5 text-slate-700 text-[11px] font-mono">
                    <div className="flex justify-between">
                      <span className="text-slate-500 font-sans">Sisa Pokok:</span>
                      <span className="font-bold text-slate-900">{formatRupiah(e.principal_amount - e.principal_paid)}</span>
                    </div>
                    {e.current_penalty > 0 && (
                      <div className="flex justify-between text-rose-700 font-semibold">
                        <span className="font-sans">Denda Berjalan:</span>
                        <span>+{formatRupiah(e.current_penalty)}</span>
                      </div>
                    )}
                    {e.collateral_name && (
                      <div className="text-[10px] text-slate-500 font-sans truncate">
                        Agunan: {e.collateral_name}
                      </div>
                    )}
                  </div>

                  <div className="flex gap-2 pt-1">
                    <button
                      onClick={() => sendWAReminder(e)}
                      className="flex-1 flex items-center justify-center gap-1.5 py-1 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 font-semibold rounded text-xs transition"
                    >
                      <MessageCircle className="w-3.5 h-3.5" />
                      <span>Ingatkan WA</span>
                    </button>
                    <button
                      onClick={() => setTab('payments')}
                      className="flex-1 flex items-center justify-center gap-1.5 py-1 bg-teal-600 hover:bg-teal-500 text-white font-semibold rounded text-xs transition shadow-2xs"
                    >
                      <CreditCard className="w-3.5 h-3.5" />
                      <span>Bayar</span>
                    </button>
                  </div>
                </div>
              ))}

              {selectedDayEvents.length === 0 && (
                <div className="text-center py-12 text-slate-500 text-xs">
                  {selectedDayStr
                    ? 'Tidak ada pinjaman jatuh tempo pada tanggal ini.'
                    : 'Klik salah satu tanggal pada kalender untuk melihat rincian jatuh tempo.'}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
