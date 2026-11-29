import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { apiRequest, BASE_URL } from '../utils/api';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(() => {
    try {
      const saved = localStorage.getItem('user');
      return saved ? JSON.parse(saved) : null;
    } catch {
      return null;
    }
  });
  const [loading, setLoading] = useState(true);
  const [syncStatus, setSyncStatus] = useState('online'); // 'online' | 'syncing' | 'offline'
  const [lastSyncEvent, setLastSyncEvent] = useState(null);

  // Check valid token on startup
  useEffect(() => {
    const initAuth = async () => {
      const token = localStorage.getItem('token');
      if (!token) {
        setLoading(false);
        return;
      }

      try {
        const res = await apiRequest(BASE_URL ? `${BASE_URL}/api/auth/me` : '/api/auth/me');
        if (res.user) {
          setUser(res.user);
          localStorage.setItem('user', JSON.stringify(res.user));
        }
      } catch (err) {
        localStorage.removeItem('token');
        localStorage.removeItem('user');
        setUser(null);
      } finally {
        setLoading(false);
      }
    };

    initAuth();
  }, []);

  // Real-time Server-Sent Events (SSE) listener for multi-device synchronization
  useEffect(() => {
    if (!user) return;

    let eventSource;
    try {
      const sseUrl = BASE_URL ? `${BASE_URL}/api/sync/events` : '/api/sync/events';
      eventSource = new EventSource(sseUrl);

      eventSource.onopen = () => {
        setSyncStatus('online');
      };

      eventSource.onmessage = (e) => {
        try {
          const data = JSON.parse(e.data);
          setLastSyncEvent(data);
          // Set quick syncing flash
          setSyncStatus('syncing');
          setTimeout(() => setSyncStatus('online'), 800);
        } catch (err) {
          console.error('SSE parse error:', err);
        }
      };

      eventSource.onerror = () => {
        setSyncStatus('offline');
      };
    } catch (err) {
      console.log('SSE not supported or connection error:', err);
    }

    return () => {
      if (eventSource) {
        eventSource.close();
      }
    };
  }, [user]);

  const login = async (username, password) => {
    const res = await apiRequest(BASE_URL ? `${BASE_URL}/api/auth/login` : '/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password })
    });

    localStorage.setItem('token', res.token);
    localStorage.setItem('user', JSON.stringify(res.user));
    setUser(res.user);
    return res.user;
  };

  const logout = async () => {
    try {
      await apiRequest(BASE_URL ? `${BASE_URL}/api/auth/logout` : '/api/auth/logout', { method: 'POST' });
    } catch {}
    localStorage.removeItem('token');
    localStorage.removeItem('user');
    setUser(null);
  };

  const hasPermission = useCallback((permKey) => {
    if (!user) return false;
    if (user.role === 'ADMIN') return true;
    if (user.permissions && user.permissions.includes('*')) return true;
    return Boolean(user.permissions && user.permissions.includes(permKey));
  }, [user]);

  const hasRole = useCallback((...roles) => {
    if (!user) return false;
    return roles.includes(user.role);
  }, [user]);

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        login,
        logout,
        hasPermission,
        hasRole,
        syncStatus,
        lastSyncEvent
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
