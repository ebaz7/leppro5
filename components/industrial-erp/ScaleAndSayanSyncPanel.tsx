import React, { useState } from 'react';
import {
  Scale,
  Plug,
  Unplug,
  Wifi,
  Keyboard,
  RefreshCw,
  ChevronDown,
  ChevronUp,
  Database,
  ShieldCheck,
  History,
  CheckCircle2,
  AlertTriangle,
  X,
  Save,
  Eye
} from 'lucide-react';
import {
  ErpScaleConnectionConfig,
  ErpScaleConnectionMode,
  ErpSayanProductionSyncMode,
  ErpSayanProductionWriteConfig
} from './types';
import { ScaleReadingResult, isWebSerialSupported } from '../../utils/digitalScaleReader';
import { apiCall } from '../../services/apiService';

interface ScaleAndSayanSyncPanelProps {
  scaleConnection: ErpScaleConnectionConfig;
  onChangeScaleConnection: (next: ErpScaleConnectionConfig) => void;
  onSaveScaleConnection: (next: ErpScaleConnectionConfig) => Promise<void>;
  serialConnected: boolean;
  serialStatusText: string;
  liveScaleReading: ScaleReadingResult | null;
  onConnectSerial: () => Promise<void>;
  onDisconnectSerial: () => Promise<void>;
  onTestReadScale: () => Promise<void>;
  sayanWriteConfig: ErpSayanProductionWriteConfig | null;
  canManageSayanWrite: boolean;
  onSayanWriteConfigUpdated: (cfg: ErpSayanProductionWriteConfig) => void;
  showToast?: (type: 'success' | 'error', text: string) => void;
  onPreviewCurrentBatchSayanPayload?: () => Promise<void>;
  hasBatchCartons?: boolean;
}

const SYNC_MODE_META: Record<
  ErpSayanProductionSyncMode,
  { label: string; shortLabel: string; badgeClass: string; desc: string }
> = {
  DRY_RUN: {
    label: 'پیش‌نمایش آزمایشی (DRY RUN — ایمن)',
    shortLabel: 'آزمایشی (DRY RUN)',
    badgeClass: 'bg-sky-100 text-sky-800 border-sky-300 dark:bg-sky-950/50 dark:text-sky-300 dark:border-sky-800',
    desc: 'هیچ داده‌ای روی دیتابیس سایان نوشته نمی‌شود؛ فقط ساختار داده، سری ساخت سایان و حذف فیلدهای اضافه دلکام بررسی می‌گردد.'
  },
  PRODUCTION_DOCS_ONLY: {
    label: 'ثبت مستقیم اسناد تولید و مصرف (STR_TBL_010 / 011)',
    shortLabel: 'اسناد تولید و مصرف',
    badgeClass: 'bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800',
    desc: 'سند تولید و سند مصرف مواد اولیه (در صورت وجود فرمول ساخت) مستقیماً در سایان ثبت می‌شود.'
  },
  FULL_SYNC: {
    label: 'ثبت کامل (عملکرد خط + کارت تولید + اسناد)',
    shortLabel: 'ثبت کامل سایان',
    badgeClass: 'bg-indigo-100 text-indigo-800 border-indigo-300 dark:bg-indigo-950/50 dark:text-indigo-300 dark:border-indigo-800',
    desc: 'نیازمند کشف و تایید نام واقعی جداول IND_TBL در LepanBaft است؛ تا قبل از تایید، هیچ حدسی زده نمی‌شود.'
  }
};

export const ScaleAndSayanSyncPanel: React.FC<ScaleAndSayanSyncPanelProps> = ({
  scaleConnection,
  onChangeScaleConnection,
  onSaveScaleConnection,
  serialConnected,
  serialStatusText,
  liveScaleReading,
  onConnectSerial,
  onDisconnectSerial,
  onTestReadScale,
  sayanWriteConfig,
  canManageSayanWrite,
  onSayanWriteConfigUpdated,
  showToast,
  onPreviewCurrentBatchSayanPayload,
  hasBatchCartons = false
}) => {
  const [expanded, setExpanded] = useState<boolean>(false);
  const [savingScale, setSavingScale] = useState<boolean>(false);
  const [savingSayan, setSavingSayan] = useState<boolean>(false);
  const [discovering, setDiscovering] = useState<boolean>(false);
  const [discoveryReport, setDiscoveryReport] = useState<any | null>(null);
  const [runningSmokeTest, setRunningSmokeTest] = useState<boolean>(false);
  const [smokeTestReport, setSmokeTestReport] = useState<any | null>(null);
  const [showLogsModal, setShowLogsModal] = useState<boolean>(false);
  const [loadingLogs, setLoadingLogs] = useState<boolean>(false);
  const [syncLogs, setSyncLogs] = useState<any[]>([]);
  const [draftSayan, setDraftSayan] = useState<ErpSayanProductionWriteConfig | null>(null);

  const webSerialOk = isWebSerialSupported();
  const activeSayan = draftSayan || sayanWriteConfig;
  const activeMode: ErpSayanProductionSyncMode = activeSayan?.mode || 'DRY_RUN';
  const modeMeta = SYNC_MODE_META[activeMode] || SYNC_MODE_META.DRY_RUN;

  const ensureDraft = (): ErpSayanProductionWriteConfig => {
    if (draftSayan) return draftSayan;
    return (
      sayanWriteConfig || {
        mode: 'DRY_RUN',
        autoSyncOnFinalize: false,
        fiscalYear: null,
        defaultWarehouseCode: '',
        defaultSubSystem: null,
        defaultOwnerGuid: '',
        serialPrefix: 'PO-F',
        lineMappings: {},
        indTablesMapping: {
          verified: false,
          performanceHeaderTable: '',
          performanceDetailTable: '',
          cardHeaderTable: '',
          cardDetailTable: '',
          columns: {},
          verifiedAt: null,
          verifiedBy: ''
        }
      }
    );
  };

  const handleSaveScale = async () => {
    setSavingScale(true);
    try {
      await onSaveScaleConnection(scaleConnection);
    } finally {
      setSavingScale(false);
    }
  };

  const handleSaveSayan = async () => {
    if (!canManageSayanWrite) {
      showToast?.('error', 'فقط مدیر سیستم یا کاربر دارای مجوز تنظیمات مجاز به ذخیره تنظیمات سایان است.');
      return;
    }
    const payload = ensureDraft();
    setSavingSayan(true);
    try {
      const res = await apiCall<any>('/industrial-erp/sayan-production-write/config', 'POST', {
        mode: payload.mode,
        autoSyncOnFinalize: payload.autoSyncOnFinalize,
        fiscalYear: payload.fiscalYear || null,
        defaultWarehouseCode: payload.defaultWarehouseCode || '',
        defaultSubSystem: payload.defaultSubSystem || null,
        defaultOwnerGuid: payload.defaultOwnerGuid || '',
        serialPrefix: payload.serialPrefix || 'PO-F'
      });
      if (res?.success && res?.config) {
        onSayanWriteConfigUpdated(res.config);
        setDraftSayan(null);
        showToast?.('success', res.message || 'تنظیمات اتصال مستقیم تولید به سایان ذخیره شد.');
      } else {
        showToast?.('error', res?.error || 'خطا در ذخیره تنظیمات سایان');
      }
    } catch (e: any) {
      showToast?.('error', e?.message || 'خطا در ذخیره تنظیمات سایان');
    } finally {
      setSavingSayan(false);
    }
  };

  const handleDiscoverSayan = async () => {
    setDiscovering(true);
    try {
      const res = await apiCall<any>('/industrial-erp/sayan-production-write/discover', 'GET');
      if (res?.success) {
        setDiscoveryReport(res);
        showToast?.(
          'success',
          `بررسی فقط‌خواندنی انجام شد: ${res.opCodes?.length || 0} عملیات تولید، ${res.warehouses?.length || 0} انبار و ${res.totalIndTablesFound || 0} جدول IND_TBL شناسایی شد.`
        );
      } else {
        showToast?.('error', res?.error || 'خطا در بررسی ساختار جداول سایان');
      }
    } catch (e: any) {
      showToast?.('error', e?.message || 'خطا در بررسی ساختار جداول سایان');
    } finally {
      setDiscovering(false);
    }
  };

  const handleOpenLogs = async () => {
    setShowLogsModal(true);
    setLoadingLogs(true);
    try {
      const res = await apiCall<any>('/industrial-erp/sayan-production-write/logs?limit=50', 'GET');
      setSyncLogs(Array.isArray(res?.logs) ? res.logs : []);
    } catch (e: any) {
      showToast?.('error', e?.message || 'خطا در دریافت تاریخچه همگام‌سازی سایان');
    } finally {
      setLoadingLogs(false);
    }
  };

  const handleRunSmokeTest = async () => {
    if (!canManageSayanWrite) {
      showToast?.('error', 'فقط مدیر سیستم یا کاربر دارای مجوز تنظیمات مجاز به اجرای تست ثبت و حذف است.');
      return;
    }
    setRunningSmokeTest(true);
    setSmokeTestReport(null);
    try {
      const res = await apiCall<any>('/industrial-erp/sayan-production-write/smoke-test', 'POST', {});
      setSmokeTestReport(res);
      if (res?.success) {
        showToast?.('success', res.message || 'تست ثبت، بازخوانی و حذف پاک از سایان با موفقیت انجام شد.');
      } else {
        showToast?.('error', res?.message || res?.error || 'تست زنده سایان ناموفق بود.');
      }
    } catch (e: any) {
      const msg = e?.message || 'خطا در اجرای تست ثبت و حذف روی سایان';
      setSmokeTestReport({ success: false, message: msg, steps: [] });
      showToast?.('error', msg);
    } finally {
      setRunningSmokeTest(false);
    }
  };

  return (
    <div className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-800/40 overflow-hidden">
      {/* Compact Header Strip */}
      <button
        type="button"
        onClick={() => setExpanded(prev => !prev)}
        className="w-full px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-right hover:bg-slate-100/70 dark:hover:bg-slate-800/70 transition-colors cursor-pointer"
      >
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="inline-flex items-center gap-1.5 font-black text-slate-800 dark:text-slate-100">
            <Scale size={15} className="text-orange-600" />
            اتصال ترازو و ثبت مستقیم در سایان
          </span>

          <span
            className={`px-2 py-0.5 rounded-lg text-[10px] font-black border ${
              scaleConnection.mode === 'WEB_SERIAL'
                ? serialConnected
                  ? 'bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-950/50 dark:text-emerald-300'
                  : 'bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-950/50 dark:text-amber-300'
                : scaleConnection.mode === 'LAN_BRIDGE'
                ? 'bg-blue-100 text-blue-800 border-blue-300 dark:bg-blue-950/50 dark:text-blue-300'
                : 'bg-slate-200 text-slate-700 border-slate-300 dark:bg-slate-700 dark:text-slate-200'
            }`}
          >
            {scaleConnection.mode === 'WEB_SERIAL'
              ? serialConnected
                ? 'ترازو USB متصل'
                : 'ترازو USB قطع'
              : scaleConnection.mode === 'LAN_BRIDGE'
              ? 'ترازو پل شبکه (LAN)'
              : 'وزن‌دهی دستی'}
          </span>

          {liveScaleReading && scaleConnection.mode !== 'MANUAL' && (
            <span
              className={`px-2 py-0.5 rounded-lg text-[10px] font-mono font-black ${
                liveScaleReading.stable
                  ? 'bg-emerald-600 text-white'
                  : 'bg-amber-500 text-white'
              }`}
              dir="ltr"
            >
              {liveScaleReading.weightKg.toFixed(3)} kg • {liveScaleReading.stable ? 'پایدار' : 'نوسان'}
            </span>
          )}

          <span className={`px-2 py-0.5 rounded-lg text-[10px] font-black border ${modeMeta.badgeClass}`}>
            سایان: {modeMeta.shortLabel}
          </span>

          {activeSayan?.autoSyncOnFinalize && (
            <span className="px-2 py-0.5 rounded-lg text-[10px] font-black bg-orange-100 text-orange-800 border border-orange-300 dark:bg-orange-950/50 dark:text-orange-300">
              ارسال خودکار روشن
            </span>
          )}
        </div>

        <div className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-600 dark:text-slate-300">
          <span>{expanded ? 'بستن پنل' : 'تنظیمات و تست'}</span>
          {expanded ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
        </div>
      </button>

      {expanded && (
        <div className="border-t border-slate-200 dark:border-slate-700 p-3.5 space-y-4 bg-white dark:bg-slate-900">
          {/* 1. Digital Scale Connection Section */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-xs font-black text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                <Plug size={14} className="text-orange-600" />
                ۱. تنظیمات اتصال ترازوی دیجیتال / باسکول
              </h4>
              <label className="inline-flex items-center gap-1.5 text-[11px] font-bold text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(scaleConnection.useSayanSerialFormat)}
                  onChange={e =>
                    onChangeScaleConnection({
                      ...scaleConnection,
                      useSayanSerialFormat: e.target.checked
                    })
                  }
                  className="rounded border-slate-300 text-orange-600 focus:ring-orange-500"
                />
                <span>استفاده از فرمت سری ساخت سایان روی لیبل (PO-F-شماره-ردیف-وزن)</span>
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {(
                [
                  { id: 'WEB_SERIAL', label: 'پورت سریال USB/COM (دسکتاپ)', icon: Plug },
                  { id: 'LAN_BRIDGE', label: 'پل شبکه محلی (دسکتاپ / موبایل / اندروید)', icon: Wifi },
                  { id: 'MANUAL', label: 'ورود دستی وزن (همه دستگاه‌ها)', icon: Keyboard }
                ] as Array<{ id: ErpScaleConnectionMode; label: string; icon: any }>
              ).map(opt => {
                const Icon = opt.icon;
                const active = scaleConnection.mode === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onChangeScaleConnection({ ...scaleConnection, mode: opt.id })}
                    className={`min-h-[42px] px-3 py-2 rounded-xl border text-[11px] font-black flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                      active
                        ? 'bg-orange-600 text-white border-orange-600 shadow-xs'
                        : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-orange-400'
                    }`}
                  >
                    <Icon size={14} className="shrink-0" />
                    <span className="truncate">{opt.label}</span>
                  </button>
                );
              })}
            </div>

            {scaleConnection.mode === 'WEB_SERIAL' && (
              <div className="space-y-2.5 p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700">
                {!webSerialOk && (
                  <div className="text-[11px] font-bold text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 rounded-lg px-2.5 py-2 flex items-start gap-2">
                    <AlertTriangle size={14} className="shrink-0 mt-0.5" />
                    <span>
                      مرورگر فعلی از Web Serial پشتیبانی نمی‌کند. در کامپیوتر دسکتاپ از مرورگر Chrome یا Edge استفاده کنید و در موبایل/اندروید حالت «پل شبکه محلی» یا «ورود دستی» را انتخاب نمایید.
                    </span>
                  </div>
                )}

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 mb-1">Baud Rate</label>
                    <select
                      value={scaleConnection.baudRate || 9600}
                      onChange={e =>
                        onChangeScaleConnection({ ...scaleConnection, baudRate: Number(e.target.value) || 9600 })
                      }
                      className="w-full px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-xs font-bold"
                    >
                      {[2400, 4800, 9600, 19200, 38400, 57600, 115200].map(b => (
                        <option key={b} value={b}>{b}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 mb-1">Data Bits</label>
                    <select
                      value={scaleConnection.dataBits || 8}
                      onChange={e =>
                        onChangeScaleConnection({
                          ...scaleConnection,
                          dataBits: Number(e.target.value) === 7 ? 7 : 8
                        })
                      }
                      className="w-full px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-xs font-bold"
                    >
                      <option value={8}>8</option>
                      <option value={7}>7</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 mb-1">Stop Bits</label>
                    <select
                      value={scaleConnection.stopBits || 1}
                      onChange={e =>
                        onChangeScaleConnection({
                          ...scaleConnection,
                          stopBits: Number(e.target.value) === 2 ? 2 : 1
                        })
                      }
                      className="w-full px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-xs font-bold"
                    >
                      <option value={1}>1</option>
                      <option value={2}>2</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 mb-1">Parity</label>
                    <select
                      value={scaleConnection.parity || 'none'}
                      onChange={e =>
                        onChangeScaleConnection({
                          ...scaleConnection,
                          parity: (e.target.value as 'none' | 'even' | 'odd') || 'none'
                        })
                      }
                      className="w-full px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-xs font-bold"
                    >
                      <option value="none">none</option>
                      <option value="even">even</option>
                      <option value="odd">odd</option>
                    </select>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    {!serialConnected ? (
                      <button
                        type="button"
                        onClick={onConnectSerial}
                        disabled={!webSerialOk}
                        className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black flex items-center gap-1.5 disabled:opacity-40 cursor-pointer"
                      >
                        <Plug size={13} />
                        اتصال به پورت ترازو
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={onDisconnectSerial}
                        className="px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-black flex items-center gap-1.5 cursor-pointer"
                      >
                        <Unplug size={13} />
                        قطع اتصال ترازو
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={onTestReadScale}
                      className="px-3 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                    >
                      <RefreshCw size={13} />
                      اعمال وزن فعلی
                    </button>
                  </div>
                  <span className="text-[11px] font-bold text-slate-500">
                    {serialStatusText || (serialConnected ? 'متصل' : 'قطع')}
                  </span>
                </div>

                {liveScaleReading?.rawFrame && (
                  <div className="text-[10px] font-mono text-slate-500 bg-white dark:bg-slate-900 rounded-lg px-2.5 py-1 border border-slate-200 dark:border-slate-700" dir="ltr">
                    RAW: {liveScaleReading.rawFrame}
                  </div>
                )}
              </div>
            )}

            {scaleConnection.mode === 'LAN_BRIDGE' && (
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 space-y-2">
                <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300">
                  آدرس پل شبکه محلی ترازو (مثال: http://192.168.1.50:8787/weight)
                </label>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    dir="ltr"
                    value={scaleConnection.bridgeUrl || ''}
                    onChange={e => onChangeScaleConnection({ ...scaleConnection, bridgeUrl: e.target.value })}
                    placeholder="http://192.168.1.50:8787/weight"
                    className="flex-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-xs"
                  />
                  <button
                    type="button"
                    onClick={onTestReadScale}
                    className="px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <RefreshCw size={13} />
                    تست خواندن وزن
                  </button>
                </div>
                <p className="text-[10px] text-slate-500">
                  این حالت روی دسکتاپ، موبایل وب و اندروید بدون نیاز به کابل مستقیم کار می‌کند.
                </p>
              </div>
            )}

            <div className="flex justify-end">
              <button
                type="button"
                onClick={handleSaveScale}
                disabled={savingScale}
                className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-900 dark:bg-slate-700 dark:hover:bg-slate-600 text-white text-[11px] font-black flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
              >
                <Save size={13} />
                {savingScale ? 'در حال ذخیره...' : 'ذخیره تنظیمات ترازو'}
              </button>
            </div>
          </div>

          <hr className="border-slate-200 dark:border-slate-700" />

          {/* 2. Direct Sayan Sync Section */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-xs font-black text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                <Database size={14} className="text-indigo-600" />
                ۲. همگام‌سازی مستقیم با سایان (جدا از فیلدهای اختصاصی دلکام)
              </h4>
              <div className="flex flex-wrap items-center gap-1.5">
                {onPreviewCurrentBatchSayanPayload && (
                  <button
                    type="button"
                    onClick={onPreviewCurrentBatchSayanPayload}
                    disabled={!hasBatchCartons}
                    className="px-2.5 py-1.5 rounded-xl bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 border border-sky-200 dark:border-sky-800 text-[11px] font-black inline-flex items-center gap-1 disabled:opacity-40 cursor-pointer"
                  >
                    <Eye size={13} />
                    پیش‌نمایش داده ارسالی
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleOpenLogs}
                  className="px-2.5 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                >
                  <History size={13} />
                  تاریخچه ارسال
                </button>
              </div>
            </div>

            {/* Delkam Extras Strict Isolation Banner */}
            <div className="p-2.5 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/25 border border-emerald-200 dark:border-emerald-800 text-[11px] text-emerald-800 dark:text-emerald-300 flex items-start gap-2">
              <ShieldCheck size={15} className="shrink-0 mt-0.5 text-emerald-600" />
              <span>
                <strong>جداسازی کامل داده‌های اضافه دلکام:</strong> تمام فیلدهای اختصاصی که بعد از تست اولیه در دلکام اضافه شوند (بخش <code>delkamExtras</code>) فقط در دلکام ذخیره می‌گردند و قبل از ارسال به سایان به‌طور کامل حذف می‌شوند.
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {(['DRY_RUN', 'PRODUCTION_DOCS_ONLY', 'FULL_SYNC'] as ErpSayanProductionSyncMode[]).map(m => {
                const meta = SYNC_MODE_META[m];
                const isSelected = activeMode === m;
                return (
                  <button
                    key={m}
                    type="button"
                    disabled={!canManageSayanWrite}
                    onClick={() => setDraftSayan({ ...ensureDraft(), mode: m })}
                    className={`p-2.5 rounded-xl border text-right transition-all cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed ${
                      isSelected
                        ? 'border-indigo-600 bg-indigo-50/70 dark:bg-indigo-950/40 ring-1 ring-indigo-500'
                        : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/40 hover:border-indigo-400'
                    }`}
                  >
                    <div className="text-[11px] font-black text-slate-800 dark:text-slate-100">{meta.shortLabel}</div>
                    <div className="text-[10px] text-slate-500 mt-1 leading-relaxed">{meta.desc}</div>
                  </button>
                );
              })}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
              <div>
                <label className="block text-[10px] font-bold text-slate-500 mb-1">کد انبار تولید در سایان</label>
                <input
                  type="text"
                  dir="ltr"
                  disabled={!canManageSayanWrite}
                  value={activeSayan?.defaultWarehouseCode || ''}
                  onChange={e => setDraftSayan({ ...ensureDraft(), defaultWarehouseCode: e.target.value })}
                  placeholder="مثلاً کد انبار تولید"
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono text-xs disabled:opacity-60"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-500 mb-1">پیشوند سری ساخت سایان</label>
                <input
                  type="text"
                  dir="ltr"
                  disabled={!canManageSayanWrite}
                  value={activeSayan?.serialPrefix || 'PO-F'}
                  onChange={e => setDraftSayan({ ...ensureDraft(), serialPrefix: e.target.value })}
                  placeholder="PO-F"
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono text-xs disabled:opacity-60"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-500 mb-1">سال مالی (خالی = تشخیص خودکار)</label>
                <input
                  type="number"
                  dir="ltr"
                  disabled={!canManageSayanWrite}
                  value={activeSayan?.fiscalYear ?? ''}
                  onChange={e =>
                    setDraftSayan({
                      ...ensureDraft(),
                      fiscalYear: e.target.value ? Number(e.target.value) || null : null
                    })
                  }
                  placeholder="خودکار"
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono text-xs disabled:opacity-60"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-700 dark:text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  disabled={!canManageSayanWrite}
                  checked={Boolean(activeSayan?.autoSyncOnFinalize)}
                  onChange={e => setDraftSayan({ ...ensureDraft(), autoSyncOnFinalize: e.target.checked })}
                  className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                />
                <span>ارسال خودکار به سایان هنگام «ثبت نهایی و صدور سند تولید»</span>
              </label>

              {canManageSayanWrite && (
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleDiscoverSayan}
                    disabled={discovering}
                    className="px-3 py-1.5 rounded-xl bg-indigo-50 dark:bg-indigo-950/40 hover:bg-indigo-100 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 text-[11px] font-black inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw size={13} className={discovering ? 'animate-spin' : ''} />
                    {discovering ? 'در حال بررسی سایان...' : 'کشف ساختار جداول سایان (فقط‌خواندنی)'}
                  </button>
                  <button
                    type="button"
                    onClick={handleRunSmokeTest}
                    disabled={runningSmokeTest}
                    className="px-3 py-1.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 hover:bg-emerald-100 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 text-[11px] font-black inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    title="یک سند تستی با سری ساخت PO-TEST در سایان ثبت، بازخوانی و بررسی عدم نشت delkamExtras کرده و بلافاصله پاک می‌کند"
                  >
                    <ShieldCheck size={13} className={runningSmokeTest ? 'animate-pulse' : ''} />
                    {runningSmokeTest ? 'در حال تست ثبت و حذف...' : 'تست ثبت و حذف پاک در سایان'}
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveSayan}
                    disabled={savingSayan}
                    className="px-3.5 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-black inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <Save size={13} />
                    {savingSayan ? 'در حال ذخیره...' : 'ذخیره تنظیمات سایان'}
                  </button>
                </div>
              )}
            </div>

            {/* Live Self-Cleaning Smoke Test Report */}
            {smokeTestReport && (
              <div
                className={`mt-2 p-3 rounded-xl border space-y-2 text-[11px] ${
                  smokeTestReport.success
                    ? 'bg-emerald-50/70 dark:bg-emerald-950/25 border-emerald-300 dark:border-emerald-800'
                    : 'bg-rose-50/70 dark:bg-rose-950/25 border-rose-300 dark:border-rose-800'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className={`font-black flex items-center gap-1.5 ${smokeTestReport.success ? 'text-emerald-800 dark:text-emerald-300' : 'text-rose-800 dark:text-rose-300'}`}>
                    {smokeTestReport.success ? <CheckCircle2 size={14} /> : <AlertTriangle size={14} />}
                    {smokeTestReport.message || (smokeTestReport.success ? 'تست موفق بود' : 'تست ناموفق بود')}
                  </div>
                  <button
                    type="button"
                    onClick={() => setSmokeTestReport(null)}
                    className="text-slate-400 hover:text-slate-600 cursor-pointer"
                  >
                    <X size={14} />
                  </button>
                </div>
                {Array.isArray(smokeTestReport.steps) && smokeTestReport.steps.length > 0 && (
                  <div className="space-y-1 font-mono text-[10px]" dir="ltr">
                    {smokeTestReport.steps.map((st: any, idx: number) => (
                      <div key={idx} className="flex items-center justify-between gap-2 bg-white/80 dark:bg-slate-900/70 px-2 py-1 rounded-md border border-slate-200/70 dark:border-slate-700">
                        <span className={st.ok ? 'text-emerald-700 dark:text-emerald-400 font-bold' : 'text-rose-700 dark:text-rose-400 font-bold'}>
                          {st.ok ? 'PASS' : 'FAIL'} • {st.step}
                        </span>
                        <span className="text-slate-500 truncate max-w-[320px]">
                          {st.serial ? `serial=${st.serial}` : st.remainCount !== undefined ? `remain=${st.remainCount}` : st.excludedCount !== undefined ? `stripped=${st.excludedCount}` : st.fiscalYear ? `fy=${st.fiscalYear}, sub=${st.subSystem}, wh=${st.warehouseCode}` : st.error || ''}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Live Schema Discovery Report */}
            {discoveryReport && (
              <div className="mt-2 p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-indigo-200 dark:border-indigo-800 space-y-2.5 text-[11px]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-black text-indigo-800 dark:text-indigo-300 flex items-center gap-1.5">
                    <CheckCircle2 size={14} className={discoveryReport.gatewayReady ? 'text-emerald-600' : 'text-amber-600'} />
                    گزارش کشف ساختار زنده سایان (فقط‌خواندنی)
                  </div>
                  <button
                    type="button"
                    onClick={() => setDiscoveryReport(null)}
                    className="text-slate-400 hover:text-slate-600 cursor-pointer"
                  >
                    <X size={14} />
                  </button>
                </div>

                {discoveryReport.liveMeta && (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 bg-white dark:bg-slate-900 p-2 rounded-lg border border-slate-200 dark:border-slate-700">
                    <div>
                      <span className="text-[10px] text-slate-400 block">سال مالی فعال</span>
                      <span className="font-mono font-black">{discoveryReport.liveMeta.fiscalYear || '—'}</span>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-400 block">زیرسیستم (Field_018)</span>
                      <span className="font-mono font-black">{discoveryReport.liveMeta.subSystem || '—'}</span>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-400 block">انبار آخرین سند</span>
                      <span className="font-mono font-black">{discoveryReport.liveMeta.warehouseCode || '—'}</span>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-400 block">وضعیت درگاه</span>
                      <span className={`font-black ${discoveryReport.gatewayReady ? 'text-emerald-600' : 'text-amber-600'}`}>
                        {discoveryReport.gatewayReady ? 'آماده' : 'ناقص'}
                      </span>
                    </div>
                  </div>
                )}

                {Array.isArray(discoveryReport.errors) && discoveryReport.errors.length > 0 && (
                  <div className="text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/30 p-2 rounded-lg border border-rose-200 dark:border-rose-800 space-y-0.5">
                    {discoveryReport.errors.map((err: string, idx: number) => (
                      <div key={idx} className="font-mono text-[10px]" dir="ltr">{err}</div>
                    ))}
                  </div>
                )}

                {Array.isArray(discoveryReport.warehouses) && discoveryReport.warehouses.length > 0 && (
                  <div>
                    <div className="font-bold text-slate-600 dark:text-slate-300 mb-1">انبارهای شناسایی‌شده (برای انتخاب کد انبار تولید):</div>
                    <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto">
                      {discoveryReport.warehouses.slice(0, 20).map((w: any, idx: number) => (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => {
                            if (canManageSayanWrite) {
                              setDraftSayan({ ...ensureDraft(), defaultWarehouseCode: String(w.Code || '').trim() });
                            }
                          }}
                          className="px-2 py-0.5 rounded-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:border-indigo-400 text-[10px] font-bold cursor-pointer"
                        >
                          {w.Code} — {w.Title}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {Array.isArray(discoveryReport.indCandidateTables) && discoveryReport.indCandidateTables.length > 0 && (
                  <div>
                    <div className="font-bold text-slate-600 dark:text-slate-300 mb-1">
                      جداول کاندیدای عملکرد خط / کارت تولید ({discoveryReport.totalIndTablesFound} مورد):
                    </div>
                    <div className="max-h-36 overflow-y-auto space-y-1 bg-white dark:bg-slate-900 p-2 rounded-lg border border-slate-200 dark:border-slate-700">
                      {discoveryReport.indCandidateTables.map((t: any, idx: number) => (
                        <div key={idx} className="text-[10px] font-mono border-b border-slate-100 dark:border-slate-800 pb-1 last:border-b-0" dir="ltr">
                          <span className="font-black text-indigo-600">{t.name}</span> ({t.columnCount} cols)
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Sync Logs Modal */}
      {showLogsModal && (
        <div
          className="fixed inset-0 z-[120] bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-3"
          onClick={() => setShowLogsModal(false)}
        >
          <div
            className="w-full max-w-2xl max-h-[80vh] flex flex-col bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-2xl overflow-hidden"
            onClick={e => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
              <h3 className="text-xs font-black text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                <History size={15} className="text-indigo-600" />
                تاریخچه همگام‌سازی تولید و لیبل با سایان
              </h3>
              <button
                type="button"
                onClick={() => setShowLogsModal(false)}
                className="p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-3 space-y-2 text-xs">
              {loadingLogs ? (
                <div className="py-10 text-center text-slate-400">در حال بارگذاری...</div>
              ) : syncLogs.length === 0 ? (
                <div className="py-10 text-center text-slate-400">هنوز گزارشی ثبت نشده است.</div>
              ) : (
                syncLogs.map(log => (
                  <div
                    key={log.id}
                    className="p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 space-y-1"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono font-black text-slate-800 dark:text-slate-100">
                        سند دلکام #{log.voucherNo || '—'} ({log.cartonsCount || 0} کارتن / {Number(log.totalNetWeightKg || 0).toFixed(2)} kg)
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-md text-[10px] font-black ${
                          log.status === 'SYNCED'
                            ? 'bg-emerald-100 text-emerald-700'
                            : log.status === 'DRY_RUN_READY'
                            ? 'bg-sky-100 text-sky-700'
                            : 'bg-amber-100 text-amber-800'
                        }`}
                      >
                        {log.status} • {log.mode}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-600 dark:text-slate-300">
                      {log.message || log.error || ''}
                    </div>
                    <div className="flex flex-wrap items-center gap-3 text-[10px] text-slate-400 font-mono">
                      <span>{log.actor || '—'}</span>
                      <span>{log.timestamp ? new Date(log.timestamp).toLocaleString('fa-IR') : ''}</span>
                      {log.sayanOutputDocNo && <span>سند تولید سایان: {log.sayanOutputDocNo}</span>}
                      {log.sayanConsumptionDocNo && <span>سند مصرف سایان: {log.sayanConsumptionDocNo}</span>}
                      {log.excludedDelkamExtraKeysCount > 0 && (
                        <span className="text-emerald-600 font-bold">
                          {log.excludedDelkamExtraKeysCount} فیلد اضافه دلکام حذف شد
                        </span>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
