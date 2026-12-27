import React, { useEffect, useState } from 'react';
import { KeyRound, Copy, Check, Trash2, ShieldCheck, RefreshCw, AlertTriangle } from 'lucide-react';
import { apiCall } from '../../services/apiService';

interface DiagStatus {
  active: boolean;
  expired: boolean;
  source: 'env' | 'settings' | 'none';
  allowWrite: boolean;
  expiresAt: string | null;
  createdAt: string | null;
  createdBy: string;
  keyPreview: string;
}

export const SayanDiagKeyCard: React.FC = () => {
  const [status, setStatus] = useState<DiagStatus | null>(null);
  const [isAllowed, setIsAllowed] = useState<boolean>(true);
  const [loading, setLoading] = useState<boolean>(true);
  const [busy, setBusy] = useState<boolean>(false);
  const [ttlHours, setTtlHours] = useState<number>(24);
  const [allowWrite, setAllowWrite] = useState<boolean>(true);
  const [generatedKey, setGeneratedKey] = useState<string>('');
  const [copied, setCopied] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const loadStatus = async () => {
    setLoading(true);
    try {
      const res = await apiCall<{ success: boolean; status: DiagStatus }>('/admin/sayan-diag/status', 'GET');
      if (res?.success && res.status) {
        setStatus(res.status);
        setIsAllowed(true);
      }
    } catch (e: any) {
      if (e?.status === 403 || /403|مدیر سیستم/.test(String(e?.message || ''))) {
        setIsAllowed(false);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadStatus();
  }, []);

  const handleGenerate = async () => {
    setBusy(true);
    setFeedback(null);
    setCopied(false);
    try {
      const res = await apiCall<{ success: boolean; key?: string; status?: DiagStatus; message?: string; error?: string }>(
        '/admin/sayan-diag/generate',
        'POST',
        { ttlHours, allowWrite }
      );
      if (res?.success && res.key) {
        setGeneratedKey(res.key);
        if (res.status) setStatus(res.status);
        setFeedback({
          type: 'success',
          text: res.message || 'کلید موقت ساخته شد. همین الان کپی کنید؛ فقط یک‌بار نمایش داده می‌شود.'
        });
      } else {
        setFeedback({ type: 'error', text: res?.error || 'خطا در ساخت کلید موقت' });
      }
    } catch (e: any) {
      setFeedback({ type: 'error', text: e?.message || 'خطا در ساخت کلید موقت' });
    } finally {
      setBusy(false);
    }
  };

  const handleRevoke = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await apiCall<{ success: boolean; status?: DiagStatus; message?: string; error?: string }>(
        '/admin/sayan-diag/revoke',
        'POST',
        {}
      );
      if (res?.success) {
        setGeneratedKey('');
        setCopied(false);
        if (res.status) setStatus(res.status);
        setFeedback({ type: 'success', text: res.message || 'کلید موقت لغو و غیرفعال شد.' });
      } else {
        setFeedback({ type: 'error', text: res?.error || 'خطا در لغو کلید موقت' });
      }
    } catch (e: any) {
      setFeedback({ type: 'error', text: e?.message || 'خطا در لغو کلید موقت' });
    } finally {
      setBusy(false);
    }
  };

  const handleCopy = async () => {
    if (!generatedKey) return;
    try {
      await navigator.clipboard.writeText(generatedKey);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      setFeedback({ type: 'error', text: 'کپی خودکار انجام نشد؛ کلید را انتخاب و دستی کپی کنید.' });
    }
  };

  if (!isAllowed) return null;

  return (
    <div className="mt-5 p-4 rounded-xl bg-white dark:bg-gray-800/80 border border-indigo-200 dark:border-indigo-900/60 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="p-2 rounded-lg bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-300">
            <KeyRound size={16} />
          </div>
          <div>
            <h4 className="text-xs font-black text-gray-800 dark:text-gray-100">
              کلید موقت اتصال مستقیم و تست سایان (خارج از گیت‌هاب)
            </h4>
            <p className="text-[11px] text-gray-500 dark:text-gray-400">
              فقط اثرانگشت (Hash) کلید روی سرور ذخیره می‌شود، بدون نیاز به دستکاری `.env` یا ری‌استارت.
            </p>
          </div>
        </div>

        {loading ? (
          <span className="text-[10px] font-bold text-gray-400">در حال بررسی...</span>
        ) : status?.active ? (
          <span className="px-2.5 py-1 rounded-lg text-[10px] font-black bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 inline-flex items-center gap-1">
            <ShieldCheck size={12} />
            فعال {status.allowWrite ? '(خواندن + ثبت تستی)' : '(فقط‌خواندنی)'}
          </span>
        ) : (
          <span className="px-2.5 py-1 rounded-lg text-[10px] font-black bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-300">
            {status?.expired ? 'منقضی شده' : 'غیرفعال'}
          </span>
        )}
      </div>

      {status?.active && (
        <div className="flex flex-wrap items-center gap-3 text-[11px] text-gray-600 dark:text-gray-300 bg-gray-50 dark:bg-gray-900/50 rounded-lg px-3 py-2 border border-gray-200 dark:border-gray-700">
          <span className="font-mono" dir="ltr">{status.keyPreview}</span>
          {status.expiresAt && (
            <span>
              انقضا: <strong className="font-mono">{new Date(status.expiresAt).toLocaleString('fa-IR')}</strong>
            </span>
          )}
          <span className="text-[10px] text-gray-400">
            منبع: {status.source === 'env' ? 'فایل .env سرور' : 'تنظیمات پنل'}
          </span>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2.5">
        <select
          value={ttlHours}
          onChange={(e) => setTtlHours(Number(e.target.value) || 24)}
          disabled={busy}
          className="min-h-[40px] px-3 py-1.5 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900 text-xs font-bold text-gray-800 dark:text-gray-100"
        >
          <option value={4}>اعتبار ۴ ساعت</option>
          <option value={24}>اعتبار ۲۴ ساعت</option>
          <option value={72}>اعتبار ۷۲ ساعت</option>
        </select>

        <label className="min-h-[40px] inline-flex items-center gap-2 px-3 py-1.5 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900 text-xs font-bold text-gray-700 dark:text-gray-200 cursor-pointer">
          <input
            type="checkbox"
            checked={allowWrite}
            onChange={(e) => setAllowWrite(e.target.checked)}
            disabled={busy}
            className="rounded border-gray-300 text-indigo-600 focus:ring-indigo-500"
          />
          <span>اجازه ثبت/ویرایش/حذف تستی اسناد سایان</span>
        </label>

        <button
          type="button"
          onClick={handleGenerate}
          disabled={busy}
          className="min-h-[40px] px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
        >
          <RefreshCw size={14} className={busy ? 'animate-spin' : ''} />
          {status?.active && status.source === 'settings' ? 'ساخت کلید جدید' : 'ساخت کلید موقت'}
        </button>

        {status?.active && status.source === 'settings' && (
          <button
            type="button"
            onClick={handleRevoke}
            disabled={busy}
            className="min-h-[40px] px-3.5 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800 text-xs font-black inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <Trash2 size={14} />
            لغو فوری
          </button>
        )}
      </div>

      {generatedKey && (
        <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-700 space-y-2">
          <div className="flex items-center gap-1.5 text-[11px] font-black text-amber-800 dark:text-amber-300">
            <AlertTriangle size={14} />
            این کلید فقط یک‌بار نمایش داده می‌شود — کپی کنید و بفرستید:
          </div>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              readOnly
              dir="ltr"
              value={generatedKey}
              onFocus={(e) => e.currentTarget.select()}
              className="flex-1 min-h-[40px] px-3 py-2 rounded-lg bg-white dark:bg-gray-900 border border-amber-300 dark:border-amber-700 font-mono text-xs text-gray-900 dark:text-gray-100"
            />
            <button
              type="button"
              onClick={handleCopy}
              className="min-h-[40px] px-4 py-2 rounded-lg bg-gray-900 hover:bg-black text-white text-xs font-black inline-flex items-center justify-center gap-1.5 cursor-pointer shrink-0"
            >
              {copied ? <Check size={14} className="text-emerald-400" /> : <Copy size={14} />}
              {copied ? 'کپی شد!' : 'کپی کلید'}
            </button>
          </div>
        </div>
      )}

      {feedback && (
        <div
          className={`text-[11px] font-bold px-3 py-2 rounded-lg border ${
            feedback.type === 'success'
              ? 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/30 dark:text-emerald-300 dark:border-emerald-800'
              : 'bg-rose-50 text-rose-800 border-rose-200 dark:bg-rose-950/30 dark:text-rose-300 dark:border-rose-800'
          }`}
        >
          {feedback.text}
        </div>
      )}
    </div>
  );
};
