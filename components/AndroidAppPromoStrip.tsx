import React, { useState, useEffect } from 'react';
import { Smartphone, Download, X } from 'lucide-react';
import { isAndroidWebBrowser } from '../utils/platformDetection';
import { getEffectiveApiUrl } from '../services/apiService';

const DISMISS_STORAGE_KEY = 'dlkam_android_promo_dismissed_until';
const DISMISS_DURATION_MS = 24 * 60 * 60 * 1000; // 24 hours

export const AndroidAppPromoStrip: React.FC = () => {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (!isAndroidWebBrowser()) return;
    try {
      const until = Number(localStorage.getItem(DISMISS_STORAGE_KEY) || '0');
      if (until > Date.now()) return;
    } catch {}
    setVisible(true);
  }, []);

  if (!visible) return null;

  const downloadUrl = getEffectiveApiUrl('/api/downloads/latest-android');

  const handleDismiss = () => {
    setVisible(false);
    try {
      localStorage.setItem(DISMISS_STORAGE_KEY, String(Date.now() + DISMISS_DURATION_MS));
    } catch {}
  };

  return (
    <div className="px-2 pt-2 no-print shrink-0" dir="rtl">
      <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-emerald-50/95 dark:bg-emerald-950/60 border border-emerald-200/80 dark:border-emerald-800/70 shadow-sm backdrop-blur-md">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-7 h-7 rounded-lg bg-emerald-600 text-white flex items-center justify-center shrink-0">
            <Smartphone size={14} />
          </div>
          <div className="min-w-0">
            <p className="text-[11px] font-bold text-emerald-950 dark:text-emerald-100 truncate">
              اپلیکیشن اندروید دلکام آماده دانلود است
            </p>
            <p className="text-[10px] text-emerald-700/90 dark:text-emerald-300/80 truncate">
              سرعت بیشتر و اعلان‌های فوری روی گوشی
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <a
            href={downloadUrl}
            download
            className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold transition-colors whitespace-nowrap"
          >
            <Download size={12} />
            <span>دانلود اپ</span>
          </a>
          <button
            type="button"
            onClick={handleDismiss}
            aria-label="بستن اعلان دانلود اپلیکیشن اندروید"
            className="p-1 rounded-lg text-emerald-700/80 dark:text-emerald-300/80 hover:bg-emerald-200/60 dark:hover:bg-emerald-900/50 transition-colors"
          >
            <X size={14} />
          </button>
        </div>
      </div>
    </div>
  );
};
