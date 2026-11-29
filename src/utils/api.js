const BASE_URL = '';

export async function apiRequest(endpoint, options = {}) {
  const token = localStorage.getItem('token');
  const headers = { ...options.headers };

  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  if (!(options.body instanceof FormData) && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }

  try {
    const res = await fetch(`${BASE_URL}${endpoint}`, {
      ...options,
      headers
    });

    if (res.status === 401 || res.status === 403) {
      const data = await res.json().catch(() => ({}));
      if (data.error && (data.error.includes('kedaluwarsa') || data.error.includes('Token tidak disediakan'))) {
        localStorage.removeItem('token');
        localStorage.removeItem('user');
        window.location.href = '/login';
        throw new Error(data.error);
      }
      throw new Error(data.error || 'Akses ditolak.');
    }

    const contentType = res.headers.get('content-type');
    if (contentType && (contentType.includes('spreadsheet') || contentType.includes('octet-stream'))) {
      if (!res.ok) throw new Error('Unduhan gagal.');
      return await res.blob();
    }

    let data;
    try {
      data = await res.json();
    } catch {
      throw new Error(`Server mengembalikan respon tidak valid (Status ${res.status}). Silakan coba beberapa saat lagi.`);
    }
    if (!res.ok || data.success === false) {
      throw new Error(data.error || 'Terjadi kesalahan sistem.');
    }

    return data;
  } catch (err) {
    console.error(`API Error on [${endpoint}]:`, err);
    throw err;
  }
}

/**
 * Appends JWT token to protected /uploads/* file URLs for <img> and document links.
 */
export function getAuthenticatedFileUrl(filePath) {
  if (!filePath) return '';
  if (!filePath.startsWith('/uploads/') || filePath.startsWith('/uploads/logo_')) {
    return filePath;
  }
  const token = localStorage.getItem('token');
  if (!token) return filePath;
  const sep = filePath.includes('?') ? '&' : '?';
  return `${filePath}${sep}token=${encodeURIComponent(token)}`;
}

/**
 * Generates a unique idempotency key for mutation submissions.
 */
export function generateIdempotencyKey(prefix = 'req') {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}
