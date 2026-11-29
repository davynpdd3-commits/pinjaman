import React, { useState, useEffect } from 'react';
import { Download, X, Smartphone, Check, Share } from 'lucide-react';

export function PWAInstallBanner() {
  const [deferredPrompt, setDeferredPrompt] = useState(null);
  const [showBanner, setShowBanner] = useState(false);
  const [isIOS, setIsIOS] = useState(false);
  const [showIOSGuide, setShowIOSGuide] = useState(false);
  const [isInstalled, setIsInstalled] = useState(false);

  useEffect(() => {
    // Check if already installed
    if (window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true) {
      setIsInstalled(true);
      return;
    }

    // Detect iOS
    const userAgent = window.navigator.userAgent.toLowerCase();
    const isIosDevice = /iphone|ipad|ipod/.test(userAgent);
    setIsIOS(isIosDevice);

    const handleBeforeInstall = (e) => {
      e.preventDefault();
      setDeferredPrompt(e);
      setShowBanner(true);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstall);

    // If iOS and not installed, show after short delay
    if (isIosDevice && !window.navigator.standalone) {
      const dismissed = localStorage.getItem('pwa_ios_dismissed');
      if (!dismissed) {
        setShowBanner(true);
      }
    }

    return () => window.removeEventListener('beforeinstallprompt', handleBeforeInstall);
  }, []);

  const handleInstallClick = async () => {
    if (isIOS) {
      setShowIOSGuide(true);
      return;
    }

    if (!deferredPrompt) return;

    deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      setIsInstalled(true);
    }
    setDeferredPrompt(null);
    setShowBanner(false);
  };

  const handleDismiss = () => {
    setShowBanner(false);
    if (isIOS) {
      localStorage.setItem('pwa_ios_dismissed', 'true');
    }
  };

  if (isInstalled || !showBanner) return null;

  return (
    <>
      <div className="no-print bg-slate-900 border-b border-slate-800 px-4 py-2 flex items-center justify-between text-xs text-slate-200 shadow-sm">
        <div className="flex items-center gap-2.5">
          <div className="w-6 h-6 rounded-md bg-teal-500/20 border border-teal-500/30 flex items-center justify-center text-teal-400 shrink-0">
            <Smartphone className="w-3.5 h-3.5" />
          </div>
          <div>
            <span className="font-semibold text-white block leading-tight">Install Aplikasi CASH URGENT SERVICE</span>
            <span className="text-[11px] text-slate-400">
              Akses cepat tanpa browser bar di Android, iPhone, dan Desktop.
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={handleInstallClick}
            className="flex items-center gap-1.5 px-3 py-1 bg-teal-600 hover:bg-teal-500 text-white font-semibold rounded-md shadow-2xs text-xs transition"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Install</span>
          </button>
          <button
            onClick={handleDismiss}
            className="p-1 text-slate-400 hover:text-white rounded"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* iOS Install Guidance Modal */}
      {showIOSGuide && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg p-6 w-full max-w-sm text-center shadow-xl text-slate-900">
            <div className="w-10 h-10 bg-teal-50 text-teal-700 border border-teal-200 rounded-md flex items-center justify-center mx-auto mb-3">
              <Share className="w-5 h-5" />
            </div>
            <h4 className="font-bold text-slate-900 text-sm mb-2">Cara Install di iPhone / Safari</h4>
            <ol className="text-xs text-slate-600 text-left space-y-1.5 mb-5 list-decimal pl-5">
              <li>Ketuk tombol <strong>Share / Bagikan</strong> di bagian bawah browser Safari (ikon kotak bertanda panah ke atas).</li>
              <li>Gulir ke bawah dan pilih <strong>"Add to Home Screen" (Tambah ke Layar Utama)</strong>.</li>
              <li>Ketuk <strong>"Add" (Tambah)</strong> di sudut kanan atas.</li>
            </ol>
            <button
              onClick={() => setShowIOSGuide(false)}
              className="w-full py-2 bg-teal-600 hover:bg-teal-500 text-white font-semibold rounded-lg text-xs transition"
            >
              Mengerti
            </button>
          </div>
        </div>
      )}
    </>
  );
}
