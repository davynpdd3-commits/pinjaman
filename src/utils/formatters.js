// Currency formatter: Rp 1.500.000
export function formatRupiah(amount) {
  const num = Number(amount) || 0;
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0
  }).format(num);
}

// Date formatter: "26 Nov 2026"
export function formatDate(dateString) {
  if (!dateString) return '-';
  const d = new Date(dateString);
  if (isNaN(d.getTime())) return '-';
  return d.toLocaleDateString('id-ID', {
    day: 'numeric',
    month: 'short',
    year: 'numeric'
  });
}

// Date and Time formatter: "26 Nov 2026, 14:30"
export function formatDateTime(dateString) {
  if (!dateString) return '-';
  const d = new Date(dateString);
  if (isNaN(d.getTime())) return '-';
  return d.toLocaleDateString('id-ID', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
}

// NIK Masking helper
export function maskNik(nik, role) {
  if (!nik) return '-';
  if (role === 'ADMIN') return nik;
  if (nik.length <= 8) return '****' + nik.slice(-4);
  return nik.slice(0, 4) + '********' + nik.slice(-4);
}

// Clean phone number to WhatsApp international format
export function formatPhoneWA(phone) {
  if (!phone) return '';
  let cleaned = phone.replace(/[^0-9]/g, '');
  if (cleaned.startsWith('0')) {
    cleaned = '62' + cleaned.slice(1);
  }
  return cleaned;
}
