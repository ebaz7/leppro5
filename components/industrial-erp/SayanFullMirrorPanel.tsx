import React, { useEffect, useState, useCallback, useRef } from 'react';
import {
  Database,
  RefreshCw,
  ShieldCheck,
  Barcode,
  Send,
  Download,
  Square,
  Play,
  Clock,
  CheckCircle2,
  AlertTriangle,
  Archive,
  Power,
  SlidersHorizontal,
  ChevronDown,
  ChevronUp,
  Layers,
  HardDrive,
  FileCode2,
  ExternalLink
} from 'lucide-react';
import { apiCall, getEffectiveApiUrl } from '../../services/apiService';
import { ErpCompanySummary, ErpSubViewId, IndustrialErpState } from './types';
import { User } from '../../types';

interface SayanMirrorConfig {
  enabled: boolean;
  targetCompanyId: string;
  targetCompanyName: string;
  fiscalYearCode: string;
  dailySyncTime: string;
  syncIntervalHours: number;
  syncLabels: boolean;
  syncAccountingDocs: boolean;
  syncWarehouseAndTrade: boolean;
  syncTreasuryCheques: boolean;
  sendCompressedBackupToBots: boolean;
  sendDelkamConvertedBackupToBots?: boolean;
  autoSendBackupToBots?: boolean;
  autoSendBackupTime?: string;
  autoSendIntervalHours?: number;
  autoSendOnlyIfChanged?: boolean;
  includeRawTablesInBackup: boolean;
  watermarks?: {
    lastActHeaderId?: number;
    lastActLineId?: number;
    lastStrHeaderId?: number;
    lastStrLineId?: number;
    lastChequeId?: number;
    lastFullSyncAt?: string | null;
    lastIncrementalSyncAt?: string | null;
    lastBackupAt?: string | null;
  };
  lastRunSummary?: any;
}

interface SayanMirrorCacheSummary {
  fiscalYearCode: string;
  tablesCount: number;
  totalRows: number;
  totalSizeMb: number;
  updatedAt: string | null;
}

interface SayanMirrorCacheStats {
  unchangedTables: number;
  deltaTables: number;
  tailRefreshedTables: number;
  fullExtractedTables: number;
  reusedCachedRows: number;
  fetchedNewOrChangedRows: number;
  totalChangesDetected: number;
}

export type SayanMirrorSectionKey =
  | 'master'
  | 'parties'
  | 'labels_warehouse'
  | 'accounting'
  | 'treasury'
  | 'merge_backup';

interface SayanMirrorSectionStatus {
  status: 'pending' | 'running' | 'done' | 'error' | string;
  updatedAt?: string | null;
  details?: string;
  error?: string | null;
}

const SECTION_CARDS_META: Array<{
  key: SayanMirrorSectionKey;
  stepNo: string;
  title: string;
  desc: string;
}> = [
  { key: 'master', stepNo: '۱', title: 'انبارها، کالاها و فرمول تولید', desc: 'سال‌های مالی، واحدها، گروه‌های انبار/کالا و BOM تولید' },
  { key: 'parties', stepNo: '۲', title: 'اشخاص، تفصیلی و مراکز هزینه', desc: 'مشتریان، تامین‌کنندگان، مراکز هزینه (گروه ۱۶) و بانک‌ها' },
  { key: 'labels_warehouse', stepNo: '۳', title: 'لیبل‌ها، حواله‌ها و سفارش/فاکتور', desc: 'بارکد کارتن، انتقال بین‌انباری، سفارش فروش و تخفیف/ارزش‌افزوده' },
  { key: 'accounting', stepNo: '۴', title: 'کدینگ ۵ سطحی و اسناد حسابداری', desc: 'گروه/کل/معین/تفصیلی، مرکز هزینه آرتیکل و اسناد پشتیبان' },
  { key: 'treasury', stepNo: '۵', title: 'چک‌ها، دسته‌چک و خزانه‌داری', desc: 'چک صیادی، دسته‌چک، دریافت/پرداخت نقد و حواله بانکی' },
  { key: 'merge_backup', stepNo: '۶', title: 'ادغام استریم دیسک و بکاپ نهایی', desc: 'ادغام استریم سایان + بکاپ بخش‌بندی‌شده دلکام و ارسال به بات' }
];

interface SayanMirrorRuntime {
  running: boolean;
  aborted: boolean;
  mode: string | null;
  currentSection?: string | null;
  sectionStatuses?: Partial<Record<SayanMirrorSectionKey, SayanMirrorSectionStatus>>;
  startedAt: string | null;
  finishedAt: string | null;
  progressPercent: number;
  phase: string;
  companyId: string;
  companyName: string;
  completenessPercent?: number;
  expectedSqlRowsTotal?: number;
  counts: {
    accounts: number;
    parties: number;
    costCenters?: number;
    banks: number;
    warehouses: number;
    warehouseGroups?: number;
    commodityGroups: number;
    items: number;
    boms?: number;
    labels: number;
    vouchers: number;
    voucherLines: number;
    supportingDocs?: number;
    treasuryDocs: number;
    chequeBooks?: number;
    warehouseDocs: number;
    tradeDocs: number;
    salesOrders?: number;
    rawTablesExtracted: number;
    rawRowsTotal: number;
  };
  backupInfo: {
    backupKind?: 'pure_sayan' | 'delkam_erp';
    fileName: string;
    sizeMb: number;
    rawJsonBytes?: number;
    compressionRatioPercent?: number;
    completenessPercent?: number;
    checksumSha256?: string;
    botDispatchStatus?: { attempted?: boolean; success?: boolean; message?: string };
  } | null;
  delkamBackupInfo?: {
    backupKind?: 'delkam_erp';
    fileName: string;
    sizeMb: number;
    compressionRatioPercent?: number;
    checksumSha256?: string;
    botDispatchStatus?: { attempted?: boolean; success?: boolean; message?: string };
  } | null;
  cacheStats?: SayanMirrorCacheStats;
  logs: { ts: string; timeFa: string; level: string; message: string }[];
  error: string | null;
}

interface SavedMirrorBackup {
  backupKind?: 'pure_sayan' | 'delkam_erp' | 'native_mssql';
  nativeFormat?: 'bak' | 'mdf_ldf';
  databaseName?: string;
  captureMethod?: string;
  compressedFolderSummary?: {
    folder?: string;
    compressedFilesCount?: number;
    freedGb?: number;
  } | null;
  fileName: string;
  sizeBytes: number;
  sizeMb: number;
  createdAtMs: number;
  createdDateJalali: string;
  companyName: string;
  mode: string;
  rawEstimatedBytes: number;
  compressionRatioPercent: number;
  completenessPercent?: number;
  checksumSha256: string;
  counts?: any;
  botDispatchStatus?: { success?: boolean; message?: string } | null;
}

interface NativeMssqlInfo {
  connected: boolean;
  gatewayUrl: string;
  databaseName: string;
  sqlVersion: string;
  recoveryModel: string;
  mdfFiles: Array<{ logicalName: string; physicalPath: string; sizeMb: number }>;
  ldfFiles: Array<{ logicalName: string; physicalPath: string; sizeMb: number }>;
  totalDataSizeMb: number;
  totalLogSizeMb: number;
  totalSizeMb: number;
  canDirectLocalBackup: boolean;
  inspectionError?: string | null;
  config?: {
    backupFormat?: 'bak' | 'mdf_ldf';
    nativeBackupDir?: string;
    sqlInstanceName?: string;
    databaseNameOverride?: string;
    sendToBots?: boolean;
  };
  runtime?: {
    running: boolean;
    phase: string;
    progressPercent: number;
    error: string | null;
    lastBackup: any;
  };
}

interface SayanFullMirrorPanelProps {
  selectedCompany: ErpCompanySummary;
  companies: ErpCompanySummary[];
  currentUser: User;
  erpState?: IndustrialErpState;
  onMirrorDataUpdated?: () => void | Promise<void>;
  openSubViewTab?: (viewId: ErpSubViewId) => void;
}

export const SayanFullMirrorPanel: React.FC<SayanFullMirrorPanelProps> = ({
  selectedCompany,
  companies,
  currentUser,
  erpState,
  onMirrorDataUpdated,
  openSubViewTab
}) => {
  const [config, setConfig] = useState<SayanMirrorConfig | null>(null);
  const [runtime, setRuntime] = useState<SayanMirrorRuntime | null>(null);
  const [cacheSummary, setCacheSummary] = useState<SayanMirrorCacheSummary | null>(null);
  const [savedBackups, setSavedBackups] = useState<SavedMirrorBackup[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [savingConfig, setSavingConfig] = useState<boolean>(false);
  const [startingMode, setStartingMode] = useState<string | null>(null);
  const [sendingFileName, setSendingFileName] = useState<string | null>(null);
  const [showMobileConfig, setShowMobileConfig] = useState<boolean>(false);
  const [runningSequential, setRunningSequential] = useState<boolean>(false);
  const [reloadingErpState, setReloadingErpState] = useState<boolean>(false);
  const [banner, setBanner] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);

  // Native Microsoft SQL Server (.bak / .mdf + .ldf) state
  const [nativeInfo, setNativeInfo] = useState<NativeMssqlInfo | null>(null);
  const [nativeLoading, setNativeLoading] = useState<boolean>(false);
  const [nativeFormat, setNativeFormat] = useState<'bak' | 'mdf_ldf'>('mdf_ldf');
  const [nativeBackupDirInput, setNativeBackupDirInput] = useState<string>('D:\\Hooshkar\\Bakup');
  const [nativeDbOverrideInput, setNativeDbOverrideInput] = useState<string>('');
  const [nativeSqlInstanceInput, setNativeSqlInstanceInput] = useState<string>('.');
  const [showNativeSettings, setShowNativeSettings] = useState<boolean>(false);
  const [runningNativeBackup, setRunningNativeBackup] = useState<boolean>(false);

  const pollTimerRef = useRef<number | null>(null);
  const nativePollRef = useRef<number | null>(null);
  const prevMirrorRunningRef = useRef<boolean>(false);
  const seqCancelRef = useRef<boolean>(false);

  const fetchStatus = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await apiCall<{
        success: boolean;
        config: SayanMirrorConfig;
        runtime: SayanMirrorRuntime;
        cacheSummary?: SayanMirrorCacheSummary;
        savedBackups: SavedMirrorBackup[];
      }>('/sayan-mirror/status');
      if (res?.success) {
        setConfig(res.config);
        setRuntime(res.runtime);
        setCacheSummary(res.cacheSummary || null);
        setSavedBackups(Array.isArray(res.savedBackups) ? res.savedBackups : []);
      }
    } catch (err: any) {
      if (!silent) {
        setBanner({ type: 'error', text: err?.message || 'خطا در دریافت وضعیت همگام‌سازی سایان' });
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  const fetchNativeMssqlInfo = useCallback(async (silent = false) => {
    if (!silent) setNativeLoading(true);
    try {
      const res = await apiCall<NativeMssqlInfo & { success: boolean }>('/sayan-mirror/native-mssql/info');
      if (res?.success) {
        setNativeInfo(res);
        if (!silent && res.config) {
          setNativeFormat(res.config.backupFormat === 'bak' ? 'bak' : 'mdf_ldf');
          setNativeBackupDirInput(res.config.nativeBackupDir || 'D:\\Hooshkar\\Bakup');
          setNativeDbOverrideInput(res.config.databaseNameOverride || '');
          setNativeSqlInstanceInput(res.config.sqlInstanceName || '.');
        }
      }
    } catch {
      // keep silent if gateway unreachable
    } finally {
      if (!silent) setNativeLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchStatus(false);
    fetchNativeMssqlInfo(false);
    return () => {
      if (pollTimerRef.current) window.clearInterval(pollTimerRef.current);
      if (nativePollRef.current) window.clearInterval(nativePollRef.current);
    };
  }, [fetchStatus, fetchNativeMssqlInfo]);

  useEffect(() => {
    if (pollTimerRef.current) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    if (runtime?.running) {
      pollTimerRef.current = window.setInterval(() => {
        fetchStatus(true);
      }, 2200);
    }
    return () => {
      if (pollTimerRef.current) {
        window.clearInterval(pollTimerRef.current);
        pollTimerRef.current = null;
      }
    };
  }, [runtime?.running, fetchStatus]);

  // Auto-reload active company's ERP state from PostgreSQL as soon as conversion finishes!
  useEffect(() => {
    const isNowRunning = Boolean(runtime?.running);
    if (prevMirrorRunningRef.current && !isNowRunning && !runtime?.error) {
      if (typeof onMirrorDataUpdated === 'function') {
        Promise.resolve(onMirrorDataUpdated()).catch(() => {});
      }
    }
    prevMirrorRunningRef.current = isNowRunning;
  }, [runtime?.running, runtime?.error, onMirrorDataUpdated]);

  // Poll native MSSQL backup runtime when active
  useEffect(() => {
    if (nativePollRef.current) {
      window.clearInterval(nativePollRef.current);
      nativePollRef.current = null;
    }
    if (nativeInfo?.runtime?.running) {
      nativePollRef.current = window.setInterval(() => {
        fetchNativeMssqlInfo(true);
        fetchStatus(true);
      }, 2500);
    }
    return () => {
      if (nativePollRef.current) {
        window.clearInterval(nativePollRef.current);
        nativePollRef.current = null;
      }
    };
  }, [nativeInfo?.runtime?.running, fetchNativeMssqlInfo, fetchStatus]);

  const handleManualReloadErpState = async () => {
    if (typeof onMirrorDataUpdated !== 'function') return;
    setReloadingErpState(true);
    try {
      await Promise.resolve(onMirrorDataUpdated());
      setBanner({ type: 'success', text: `اطلاعات شرکت «${selectedCompany.name}» از دیتابیس مرکزی بازخوانی شد و در تمام منوها به‌روز است.` });
    } catch (err: any) {
      setBanner({ type: 'error', text: err?.message || 'خطا در بازخوانی اطلاعات شرکت از دیتابیس مرکزی' });
    } finally {
      setReloadingErpState(false);
    }
  };

  const handleSaveNativeMssqlConfig = async () => {
    try {
      const res = await apiCall<{ success: boolean; message?: string }>(
        '/sayan-mirror/native-mssql/config',
        'POST',
        {
          backupFormat: nativeFormat,
          nativeBackupDir: nativeBackupDirInput.trim(),
          databaseNameOverride: nativeDbOverrideInput.trim(),
          sqlInstanceName: nativeSqlInstanceInput.trim() || '.'
        }
      );
      if (res?.success) {
        setBanner({ type: 'success', text: res.message || 'تنظیمات بکاپ رسمی SQL Server ذخیره شد.' });
        fetchNativeMssqlInfo(false);
      }
    } catch (err: any) {
      setBanner({ type: 'error', text: err?.message || 'خطا در ذخیره تنظیمات بکاپ SQL Server' });
    }
  };

  const handleRunNativeMssqlBackup = async () => {
    setRunningNativeBackup(true);
    setBanner(null);
    try {
      const res = await apiCall<{ success: boolean; message?: string; error?: string }>(
        '/sayan-mirror/native-mssql/run',
        'POST',
        {
          format: nativeFormat,
          sendToBots: true,
          initiatedBy: currentUser?.fullName || currentUser?.username || 'مدیر سیستم'
        }
      );
      if (res?.success) {
        setBanner({ type: 'info', text: res.message || 'عملیات بکاپ رسمی SQL Server آغاز شد...' });
        setTimeout(() => {
          fetchNativeMssqlInfo(true);
          fetchStatus(true);
        }, 700);
      } else {
        setBanner({ type: 'error', text: res?.error || res?.message || 'شروع بکاپ SQL Server ناموفق بود.' });
      }
    } catch (err: any) {
      setBanner({ type: 'error', text: err?.message || 'خطا در اجرای بکاپ SQL Server' });
    } finally {
      setRunningNativeBackup(false);
    }
  };

  const getNativeAgentScriptUrl = () => {
    const dbParam = encodeURIComponent(nativeDbOverrideInput.trim() || nativeInfo?.databaseName || 'LepanBaft');
    const dirParam = encodeURIComponent(nativeBackupDirInput.trim() || 'D:\\Hooshkar\\Bakup');
    return getEffectiveApiUrl(`/sayan-mirror/native-mssql/agent-script?format=${encodeURIComponent(nativeFormat)}&db=${dbParam}&backupDir=${dirParam}`);
  };

  const getNativeOneClickBatUrl = () => {
    const dbParam = encodeURIComponent(nativeDbOverrideInput.trim() || nativeInfo?.databaseName || 'LepanBaft');
    const dirParam = encodeURIComponent(nativeBackupDirInput.trim() || 'D:\\Hooshkar\\Bakup');
    return getEffectiveApiUrl(`/sayan-mirror/native-mssql/launcher-bat?format=${encodeURIComponent(nativeFormat)}&db=${dbParam}&backupDir=${dirParam}`);
  };

  const handleSaveConfig = async (patch: Partial<SayanMirrorConfig>, customToast?: string) => {
    setSavingConfig(true);
    setBanner(null);
    try {
      const res = await apiCall<{ success: boolean; config: SayanMirrorConfig; message?: string }>(
        '/sayan-mirror/config',
        'POST',
        patch
      );
      if (res?.success) {
        setConfig(res.config);
        setBanner({ type: 'success', text: customToast || res.message || 'تنظیمات با موفقیت ذخیره شد.' });
      }
    } catch (err: any) {
      setBanner({ type: 'error', text: err?.message || 'خطا در ذخیره تنظیمات' });
    } finally {
      setSavingConfig(false);
    }
  };

  const handleRunSync = async (
    mode: 'full' | 'incremental' | 'labels_only' | 'pure_sayan_backup' | 'backup_only',
    forceFullRefresh = false,
    section: 'all' | SayanMirrorSectionKey = 'all'
  ) => {
    if (!config) return;
    setStartingMode(section !== 'all' ? `sec_${section}` : forceFullRefresh ? `${mode}_force` : mode);
    setBanner(null);
    try {
      // Always honor the active company when running from this company's ERP workspace if target wasn't explicitly set
      const targetCompanyId = selectedCompany?.id || config.targetCompanyId;
      const sendBackupVal =
        section === 'merge_backup' || mode === 'pure_sayan_backup' || mode === 'backup_only'
          ? Boolean(config.sendCompressedBackupToBots)
          : section === 'all'
          ? config.sendCompressedBackupToBots
          : false;
      const res = await apiCall<{ success: boolean; message?: string; error?: string }>(
        '/sayan-mirror/run',
        'POST',
        {
          mode,
          section,
          companyId: targetCompanyId,
          fiscalYearCode: config.fiscalYearCode,
          sendBackup: sendBackupVal,
          forceFullRefresh,
          initiatedBy: currentUser?.fullName || currentUser?.username || 'مدیر سیستم'
        }
      );
      if (res?.success) {
        setBanner({ type: 'info', text: res.message || 'عملیات آغاز شد...' });
        setTimeout(() => fetchStatus(true), 600);
        return true;
      } else {
        setBanner({ type: 'error', text: res?.error || res?.message || 'شروع عملیات ناموفق بود.' });
        return false;
      }
    } catch (err: any) {
      setBanner({ type: 'error', text: err?.message || 'خطا در اجرای همگام‌سازی سایان' });
      return false;
    } finally {
      setStartingMode(null);
    }
  };

  const handleRunSection = async (sectionKey: SayanMirrorSectionKey) => {
    await handleRunSync('full', false, sectionKey);
  };

  const handleRunAllSectionsSequentially = async () => {
    if (!config || runningSequential || runtime?.running) return;
    seqCancelRef.current = false;
    setRunningSequential(true);
    setBanner({ type: 'info', text: 'شروع اجرای خودکار و بخش‌به‌بخش ۶ مرحله سایان + ادغام نهایی روی دیسک...' });

    try {
      const orderedSections: SayanMirrorSectionKey[] = [
        'master',
        'parties',
        'labels_warehouse',
        'accounting',
        'treasury',
        'merge_backup'
      ];

      for (const sec of orderedSections) {
        if (seqCancelRef.current) break;
        const ok = await handleRunSync('full', false, sec);
        if (!ok) break;

        // Wait for backend section completion cleanly before starting next stage
        let completed = false;
        while (!seqCancelRef.current) {
          await new Promise((r) => window.setTimeout(r, 1800));
          if (seqCancelRef.current) break;
          const st = await apiCall<{ success: boolean; runtime: SayanMirrorRuntime; config: SayanMirrorConfig; cacheSummary?: SayanMirrorCacheSummary; savedBackups: SavedMirrorBackup[] }>('/sayan-mirror/status');
          if (st?.success) {
            setRuntime(st.runtime);
            setConfig(st.config);
            if (st.cacheSummary) setCacheSummary(st.cacheSummary);
            if (Array.isArray(st.savedBackups)) setSavedBackups(st.savedBackups);
            if (!st.runtime?.running) {
              const secState = st.runtime?.sectionStatuses?.[sec];
              if (st.runtime?.error || secState?.status === 'error') {
                setBanner({ type: 'error', text: secState?.error || st.runtime?.error || `بخش ${sec} با خطا متوقف شد.` });
                return;
              }
              completed = true;
              if (typeof onMirrorDataUpdated === 'function') {
                Promise.resolve(onMirrorDataUpdated()).catch(() => {});
              }
              break;
            }
          }
        }
        if (!completed) break;
      }

      if (!seqCancelRef.current) {
        if (typeof onMirrorDataUpdated === 'function') {
          await Promise.resolve(onMirrorDataUpdated()).catch(() => {});
        }
        setBanner({ type: 'success', text: `هر ۶ بخش سایان به‌صورت واقعی در دیتابیس شرکت «${selectedCompany.name}» ذخیره و در تمام منوهای حسابداری و انبار بارگذاری شد.` });
      }
    } catch (err: any) {
      setBanner({ type: 'error', text: err?.message || 'خطا در اجرای مرحله‌ای بخش‌ها' });
    } finally {
      setRunningSequential(false);
    }
  };

  const handleStopSync = async () => {
    seqCancelRef.current = true;
    setRunningSequential(false);
    try {
      const res = await apiCall<{ success: boolean; message?: string }>('/sayan-mirror/stop', 'POST', {});
      setBanner({ type: 'info', text: res?.message || 'درخواست توقف ارسال شد.' });
      fetchStatus(true);
    } catch (err: any) {
      setBanner({ type: 'error', text: err?.message || 'خطا در توقف عملیات' });
    }
  };

  const handleResendBackupToBots = async (fileName: string) => {
    setSendingFileName(fileName);
    setBanner(null);
    try {
      const res = await apiCall<{ success: boolean; message?: string; error?: string }>(
        '/sayan-mirror/backups/send-to-bots',
        'POST',
        { fileName }
      );
      setBanner({
        type: res?.success ? 'success' : 'error',
        text: res?.message || res?.error || 'نتیجه ارسال مشخص نشد.'
      });
    } catch (err: any) {
      setBanner({ type: 'error', text: err?.message || 'خطا در ارسال به بات' });
    } finally {
      setSendingFileName(null);
    }
  };

  const getDownloadUrl = (fileName: string) => {
    return getEffectiveApiUrl(`/sayan-mirror/backups/download?file=${encodeURIComponent(String(fileName || ''))}`);
  };

  if (loading && !config) {
    return (
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 text-xs font-bold text-slate-600 dark:text-slate-300 flex items-center gap-2">
        <RefreshCw size={15} className="animate-spin text-indigo-600" />
        <span>در حال بارگذاری مرکز تبدیل کامل دیتابیس سایان و بکاپ فوق‌فشرده...</span>
      </div>
    );
  }

  const isRunning = Boolean(runtime?.running);
  const autoEnabled = Boolean(config?.enabled);

  return (
    <div className="bg-white dark:bg-slate-900 sm:rounded-xl border-y sm:border border-slate-200 dark:border-slate-800 p-3 sm:p-4 md:p-5 space-y-4">
      {/* Header + Master Toggle */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-3.5">
        <div className="space-y-1 min-w-0">
          <div className="flex items-center gap-2">
            <ShieldCheck size={18} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
            <h3 className="font-black text-xs sm:text-sm md:text-base text-slate-900 dark:text-white leading-snug">
              مرکز تبدیل ۱۰۰٪ دیتابیس سایان به دلکام و بکاپ استریم سرور
            </h3>
          </div>
          <p className="text-[11px] sm:text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
            کانورت کامل جداول سایان (کدینگ ۵ سطحی، اسناد، مراکز هزینه، خزانه و دسته‌چک، فرمول تولید و لیبل‌ها) به{' '}
            <span className="font-black text-emerald-700 dark:text-emerald-400">
              {config?.targetCompanyName || selectedCompany.name}
            </span>{' '}
            + ادغام استریم دیسک و بکاپ بخش‌بندی‌شده <span className="font-mono font-bold">DLK3BR00</span>.
          </p>
        </div>

        {/* Instant Master ON/OFF Toggle */}
        <div className="flex items-center justify-between lg:justify-end gap-3 bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 shrink-0">
          <div className="text-right">
            <div className="text-xs font-black text-slate-900 dark:text-white flex items-center gap-1.5">
              <Power size={13} className={autoEnabled ? 'text-emerald-600' : 'text-slate-400'} />
              <span>همگام‌سازی خودکار روزانه</span>
            </div>
            <div className="text-[10px] text-slate-500 dark:text-slate-400">
              {autoEnabled ? `فعال — هر شب ساعت ${config?.dailySyncTime || '23:15'}` : 'متوقف — اجرا با کنترل دستی'}
            </div>
          </div>
          <button
            type="button"
            disabled={savingConfig}
            onClick={() => handleSaveConfig({ enabled: !autoEnabled })}
            className={`relative inline-flex h-7 w-12 items-center rounded-full transition-colors cursor-pointer shrink-0 ${
              autoEnabled ? 'bg-emerald-600' : 'bg-slate-300 dark:bg-slate-600'
            }`}
            aria-label="تغییر وضعیت همگام‌سازی خودکار روزانه سایان"
          >
            <span
              className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
                autoEnabled ? '-translate-x-1' : '-translate-x-6'
              }`}
            />
          </button>
        </div>
      </div>

      {/* Feedback Banner */}
      {banner && (
        <div
          className={`p-3 rounded-xl text-xs font-bold flex items-center gap-2 border ${
            banner.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200 border-emerald-200 dark:border-emerald-800'
              : banner.type === 'error'
              ? 'bg-rose-50 dark:bg-rose-950/40 text-rose-800 dark:text-rose-200 border-rose-200 dark:border-rose-800'
              : 'bg-indigo-50 dark:bg-indigo-950/40 text-indigo-800 dark:text-indigo-200 border-indigo-200 dark:border-indigo-800'
          }`}
        >
          {banner.type === 'error' ? <AlertTriangle size={15} className="shrink-0" /> : <CheckCircle2 size={15} className="shrink-0" />}
          <span>{banner.text}</span>
        </div>
      )}

      {/* LIVE VERIFICATION BAR: ACTUAL DATA LOADED IN THIS COMPANY'S ERP MENUS */}
      {erpState && (
        <div className="rounded-xl border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50/40 dark:bg-emerald-950/20 p-3 sm:p-3.5 space-y-2.5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="space-y-0.5">
              <div className="text-xs font-black text-emerald-900 dark:text-emerald-200 flex items-center gap-1.5">
                <CheckCircle2 size={14} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
                <span>داده‌های واقعی بارگذاری‌شده در منوهای «{selectedCompany.name}» (قابل مشاهده مستقیم)</span>
              </div>
              <div className="text-[11px] text-emerald-800/80 dark:text-emerald-300/80">
                روی هر کارت کلیک کنید تا مستقیماً همان منو با اسناد، لیبل‌ها و موجودی کانورت‌شده باز شود.
              </div>
            </div>
            {onMirrorDataUpdated && (
              <button
                type="button"
                disabled={reloadingErpState}
                onClick={handleManualReloadErpState}
                className="min-h-[38px] px-3 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-emerald-300 dark:border-emerald-700 text-emerald-800 dark:text-emerald-200 font-black text-[11px] flex items-center justify-center gap-1.5 hover:bg-emerald-100/70 dark:hover:bg-emerald-950/60 cursor-pointer shrink-0"
              >
                <RefreshCw size={13} className={reloadingErpState ? 'animate-spin' : ''} />
                <span>{reloadingErpState ? 'در حال بازخوانی...' : 'بازخوانی فوری از دیتابیس مرکزی'}</span>
              </button>
            )}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-8 gap-2">
            {[
              { label: 'اسناد حسابداری', val: (erpState.vouchers || []).length, view: 'fin_voucher_list' as ErpSubViewId },
              { label: 'لیبل‌های کارتن', val: (erpState.cartonLabels || []).length, view: 'wh_tracking' as ErpSubViewId },
              {
                label: 'موجودی کل (Kg)',
                val: Math.round((erpState.items || []).reduce((s, it) => s + Math.max(0, Number(it.stockQty || 0)), 0)),
                view: 'wh_stock_report' as ErpSubViewId
              },
              { label: 'انبارها / کالاها', val: `${(erpState.warehouses || []).length} / ${(erpState.items || []).length}`, view: 'wh_items' as ErpSubViewId },
              { label: 'حواله‌های انبار', val: (erpState.warehouseDocuments || []).length, view: 'wh_archive' as ErpSubViewId },
              { label: 'خزانه و چک‌ها', val: (erpState.treasuryDocs || []).length, view: 'trs_archive' as ErpSubViewId },
              { label: 'فاکتور خرید/فروش', val: (erpState.tradeDocs || []).length, view: 'com_sales' as ErpSubViewId },
              { label: 'اشخاص / BOM', val: `${(erpState.parties || []).length} / ${(erpState.boms || []).length}`, view: 'mst_persons' as ErpSubViewId }
            ].map((card) => (
              <button
                key={card.label}
                type="button"
                onClick={() => openSubViewTab && openSubViewTab(card.view)}
                className="text-right rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:border-emerald-400 dark:hover:border-emerald-600 p-2 transition-colors cursor-pointer group"
              >
                <div className="flex items-center justify-between gap-1 text-[10px] font-bold text-slate-500 dark:text-slate-400">
                  <span className="truncate">{card.label}</span>
                  {openSubViewTab && <ExternalLink size={10} className="shrink-0 opacity-60 group-hover:opacity-100 text-emerald-600" />}
                </div>
                <div className="text-xs sm:text-sm font-black font-mono tabular-nums text-slate-900 dark:text-white mt-0.5 truncate">
                  {typeof card.val === 'number' ? card.val.toLocaleString('fa-IR') : card.val}
                </div>
              </button>
            ))}
          </div>

          {config && config.targetCompanyId && config.targetCompanyId !== selectedCompany.id && (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-2 border-t border-emerald-200 dark:border-emerald-800/60 text-[11px] font-bold text-amber-800 dark:text-amber-200">
              <span>
                توجه: شرکت مقصد زمان‌بند خودکار روی «{config.targetCompanyName || config.targetCompanyId}» تنظیم است، اما کانورت دستی روی شرکت فعال «{selectedCompany.name}» اعمال می‌شود.
              </span>
              <button
                type="button"
                onClick={() =>
                  handleSaveConfig(
                    { targetCompanyId: selectedCompany.id, targetCompanyName: selectedCompany.name },
                    `شرکت مقصد زمان‌بند خودکار روی «${selectedCompany.name}» تنظیم شد.`
                  )
                }
                className="px-2.5 py-1 rounded-lg bg-amber-600 text-white text-[11px] font-black cursor-pointer shrink-0"
              >
                تنظیم زمان‌بند روی «{selectedCompany.name}»
              </button>
            </div>
          )}
        </div>
      )}

      {/* NATIVE MICROSOFT SQL SERVER BACKUP (.BAK / .MDF + .LDF COMPRESSED ZIP) */}
      <div className="rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-800/40 p-3.5 sm:p-4 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
          <div className="space-y-0.5 min-w-0">
            <div className="flex items-center gap-2">
              <HardDrive size={16} className="text-teal-600 dark:text-teal-400 shrink-0" />
              <h4 className="font-black text-xs sm:text-sm text-slate-900 dark:text-white">
                بکاپ زنده MDF + LDF مایکروسافت SQL Server + فشرده‌سازی امن پوشه D:\Hooshkar\Bakup
              </h4>
            </div>
            <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
              ابتدا فایل‌های حجیم <span className="font-mono font-bold">{nativeBackupDirInput || 'D:\\Hooshkar\\Bakup'}</span> را از کوچک به بزرگ با تایید ۱۰۰٪ SHA-256 فشرده کرده (آزادسازی ۴۰+ گیگابایت فضا بدون آسیب به فایل‌ها)، سپس بروزترین فایل‌های زنده <span className="font-mono font-bold">.MDF + .LDF</span> را بدون قطعی SQL (با VSS و بدون کپی اضافه روی هارد) فشرده و در تکه‌های ۱۵ مگابایتی به دلکام و بات تلگرام/بله ارسال می‌کند.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setShowNativeSettings((prev) => !prev)}
              className="min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
            >
              <SlidersHorizontal size={13} />
              <span>تنظیمات مسیر SQL</span>
            </button>
            <button
              type="button"
              disabled={nativeLoading}
              onClick={() => fetchNativeMssqlInfo(false)}
              className="min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
            >
              <RefreshCw size={13} className={nativeLoading ? 'animate-spin' : ''} />
              <span>بررسی SQL</span>
            </button>
          </div>
        </div>

        {/* Detected SQL Server Database & Physical .MDF / .LDF File Paths */}
        {nativeInfo && (
          <div className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 p-2.5 text-[11px] space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-black text-slate-800 dark:text-slate-100">
                دیتابیس سایان:{' '}
                <span className="font-mono text-teal-700 dark:text-teal-400">
                  {nativeInfo.databaseName || 'LepanBaft'}
                </span>
              </span>
              {nativeInfo.totalSizeMb > 0 && (
                <span className="font-mono font-bold text-slate-600 dark:text-slate-300 tabular-nums">
                  MDF: {nativeInfo.totalDataSizeMb} MB | LDF: {nativeInfo.totalLogSizeMb} MB
                </span>
              )}
            </div>
            {(nativeInfo.mdfFiles?.length > 0 || nativeInfo.ldfFiles?.length > 0) && (
              <div className="space-y-0.5 font-mono text-[10px] text-slate-600 dark:text-slate-400 break-all">
                {nativeInfo.mdfFiles.map((f) => (
                  <div key={f.physicalPath}>MDF ({f.sizeMb} MB): {f.physicalPath}</div>
                ))}
                {nativeInfo.ldfFiles.map((f) => (
                  <div key={f.physicalPath}>LDF ({f.sizeMb} MB): {f.physicalPath}</div>
                ))}
              </div>
            )}
            {nativeInfo.inspectionError && (
              <div className="text-[11px] text-amber-700 dark:text-amber-300 font-bold">
                {nativeInfo.inspectionError}
              </div>
            )}
          </div>
        )}

        {/* Format Selector + 1-Click Windows .BAT Launcher + .PS1 Agent + Server Run */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-2 items-stretch">
          <div className="lg:col-span-3 grid grid-cols-2 gap-1 bg-slate-200/70 dark:bg-slate-900 p-1 rounded-xl">
            <button
              type="button"
              onClick={() => setNativeFormat('mdf_ldf')}
              className={`min-h-[40px] px-2 py-1.5 rounded-lg text-[11px] font-black cursor-pointer transition-colors ${
                nativeFormat === 'mdf_ldf'
                  ? 'bg-teal-600 text-white'
                  : 'text-slate-700 dark:text-slate-300 hover:bg-white/70 dark:hover:bg-slate-800'
              }`}
            >
              MDF + LDF زنده (بروزترین)
            </button>
            <button
              type="button"
              onClick={() => setNativeFormat('bak')}
              className={`min-h-[40px] px-2 py-1.5 rounded-lg text-[11px] font-black cursor-pointer transition-colors ${
                nativeFormat === 'bak'
                  ? 'bg-teal-600 text-white'
                  : 'text-slate-700 dark:text-slate-300 hover:bg-white/70 dark:hover:bg-slate-800'
              }`}
            >
              فایل .BAK فشرده
            </button>
          </div>

          <a
            href={getNativeOneClickBatUrl()}
            target="_blank"
            rel="noreferrer"
            className="lg:col-span-5 min-h-[44px] px-3.5 py-2 rounded-xl bg-teal-600 hover:bg-teal-700 text-white font-black text-xs flex items-center justify-center gap-1.5 transition-colors text-center"
            title="فایل .BAT را روی سرور ویندوز سایان دابل‌کلیک کنید تا پوشه D:\Hooshkar\Bakup را با تایید SHA-256 فشرده کند و آخرین MDF+LDF را فشرده و خودکار ارسال کند"
          >
            <Download size={15} className="shrink-0" />
            <span>دانلود اجرای ۱-کلیک ویندوز (.BAT) — فشرده‌سازی Bakup + ارسال MDF/LDF</span>
          </a>

          <a
            href={getNativeAgentScriptUrl()}
            target="_blank"
            rel="noreferrer"
            className="lg:col-span-2 min-h-[44px] px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-teal-400 dark:border-teal-700 text-teal-800 dark:text-teal-300 hover:bg-teal-50 dark:hover:bg-teal-950/40 font-black text-xs flex items-center justify-center gap-1 transition-colors"
            title="اسکریپت PowerShell آماده برای اجرای دستی یا زمان‌بندی Task Scheduler"
          >
            <FileCode2 size={14} className="shrink-0" />
            <span>اسکریپت .PS1</span>
          </a>

          <button
            type="button"
            disabled={runningNativeBackup || Boolean(nativeInfo?.runtime?.running)}
            onClick={handleRunNativeMssqlBackup}
            className="lg:col-span-2 min-h-[44px] px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-900 dark:bg-slate-700 dark:hover:bg-slate-600 disabled:opacity-50 text-white font-black text-xs flex items-center justify-center gap-1 cursor-pointer transition-colors"
          >
            <HardDrive size={14} className="shrink-0" />
            <span>{nativeInfo?.runtime?.running || runningNativeBackup ? 'در حال اجرا...' : 'اجرای مستقیم'}</span>
          </button>
        </div>

        {/* Native Backup Live Runtime Feedback */}
        {nativeInfo?.runtime && (nativeInfo.runtime.running || nativeInfo.runtime.error || nativeInfo.runtime.lastBackup) && (
          <div
            className={`rounded-lg border p-2.5 text-xs font-bold ${
              nativeInfo.runtime.error
                ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200'
                : 'bg-teal-50 dark:bg-teal-950/30 border-teal-200 dark:border-teal-800 text-teal-900 dark:text-teal-200'
            }`}
          >
            <div>
              {nativeInfo.runtime.running
                ? `${nativeInfo.runtime.phase} (${nativeInfo.runtime.progressPercent}%)`
                : nativeInfo.runtime.error
                ? nativeInfo.runtime.error
                : `آخرین بکاپ رسمی SQL: ${nativeInfo.runtime.lastBackup?.fileName} (${nativeInfo.runtime.lastBackup?.sizeMb} MB)`}
            </div>
          </div>
        )}

        {/* Collapsible Native SQL Server Path Settings */}
        {showNativeSettings && (
          <div className="grid grid-cols-1 md:grid-cols-4 gap-2.5 pt-2.5 border-t border-slate-200 dark:border-slate-700">
            <div className="space-y-1">
              <label className="block text-[10px] font-black text-slate-600 dark:text-slate-400">نام دیتابیس SQL (اختیاری)</label>
              <input
                type="text"
                value={nativeDbOverrideInput}
                onChange={(e) => setNativeDbOverrideInput(e.target.value)}
                placeholder={nativeInfo?.databaseName || 'SayanDB'}
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono text-slate-900 dark:text-white"
              />
            </div>
            <div className="space-y-1">
              <label className="block text-[10px] font-black text-slate-600 dark:text-slate-400">نام SQL Instance</label>
              <input
                type="text"
                value={nativeSqlInstanceInput}
                onChange={(e) => setNativeSqlInstanceInput(e.target.value)}
                placeholder=". یا .\\SQLEXPRESS"
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono text-slate-900 dark:text-white"
              />
            </div>
            <div className="space-y-1">
              <label className="block text-[10px] font-black text-slate-600 dark:text-slate-400">پوشه بکاپ روی سرور SQL / UNC</label>
              <input
                type="text"
                value={nativeBackupDirInput}
                onChange={(e) => setNativeBackupDirInput(e.target.value)}
                placeholder="مثال: D:\\SayanBackups"
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono text-slate-900 dark:text-white"
              />
            </div>
            <div className="flex items-end">
              <button
                type="button"
                onClick={handleSaveNativeMssqlConfig}
                className="w-full min-h-[38px] px-3 py-2 rounded-lg bg-slate-900 dark:bg-teal-600 text-white text-xs font-black cursor-pointer"
              >
                ذخیره تنظیمات SQL
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Mobile Collapsible Config Toggle */}
      {config && (
        <div className="md:hidden">
          <button
            type="button"
            onClick={() => setShowMobileConfig((prev) => !prev)}
            className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 text-slate-800 dark:text-slate-100 text-xs font-black flex items-center justify-between gap-2 cursor-pointer"
          >
            <span className="flex items-center gap-2">
              <SlidersHorizontal size={15} className="text-emerald-600" />
              <span>تنظیمات شرکت مقصد، سال مالی و زمان‌بند خودکار</span>
            </span>
            {showMobileConfig ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
          </button>
        </div>
      )}

      {/* Configuration Grid, Checkboxes & Auto Bot-Send Scheduler (Collapsible on Mobile) */}
      {config && (
        <div className={showMobileConfig ? 'block space-y-4' : 'hidden md:block space-y-4'}>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="space-y-1">
            <label className="block text-[11px] font-black text-slate-700 dark:text-slate-300">
              شرکت مقصد در حسابداری دلکام
            </label>
            <select
              value={config.targetCompanyId}
              onChange={(e) => {
                const chosen = companies.find((c) => c.id === e.target.value);
                handleSaveConfig({
                  targetCompanyId: e.target.value,
                  targetCompanyName: chosen?.name || config.targetCompanyName
                });
              }}
              className="w-full px-3 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white text-xs font-bold"
            >
              {companies.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1">
            <label className="block text-[11px] font-black text-slate-700 dark:text-slate-300">
              سال مالی سایان (دوره)
            </label>
            <select
              value={config.fiscalYearCode}
              onChange={(e) => handleSaveConfig({ fiscalYearCode: e.target.value })}
              className="w-full px-3 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white text-xs font-bold"
            >
              <option value="ALL">همه سال‌های مالی — ۱۰۰٪ کامل بدون سقف (پیشنهادی)</option>
              <option value="4">کد ۴ — سال مالی ۱۴۰۵ (جاری)</option>
              <option value="3">کد ۳ — سال مالی ۱۴۰۴</option>
              <option value="2">کد ۲ — سال مالی ۱۴۰۳</option>
            </select>
          </div>

          <div className="space-y-1">
            <label className="block text-[11px] font-black text-slate-700 dark:text-slate-300">
              ساعت اجرای خودکار روزانه (تهران)
            </label>
            <div className="flex items-center gap-1.5">
              <Clock size={14} className="text-slate-400 shrink-0" />
              <input
                type="time"
                value={config.dailySyncTime}
                onChange={(e) => handleSaveConfig({ dailySyncTime: e.target.value })}
                className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white text-xs font-mono font-bold"
              />
            </div>
          </div>

          <div className="space-y-1">
            <label className="block text-[11px] font-black text-slate-700 dark:text-slate-300">
              همگام‌سازی دوره‌ای اضافه (در طول روز)
            </label>
            <select
              value={String(config.syncIntervalHours || 0)}
              onChange={(e) => handleSaveConfig({ syncIntervalHours: Number(e.target.value) })}
              className="w-full px-3 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white text-xs font-bold"
            >
              <option value="0">فقط یکبار در شبانه‌روز (ساعت تعیین‌شده)</option>
              <option value="4">هر ۴ ساعت + بکاپ شبانه</option>
              <option value="6">هر ۶ ساعت + بکاپ شبانه</option>
              <option value="12">هر ۱۲ ساعت + بکاپ شبانه</option>
            </select>
          </div>
        </div>

        {/* Scope Checkboxes */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 bg-slate-50 dark:bg-slate-800/50 rounded-xl p-3 border border-slate-200 dark:border-slate-800">
          {[
            { key: 'syncLabels' as const, label: 'فراخوانی ۱۰۰٪ کل لیبل‌ها و بارکدهای کارتن (بدون سقف)' },
            { key: 'syncAccountingDocs' as const, label: 'کانورت ۱۰۰٪ تمام اسناد حسابداری، کدینگ و اشخاص' },
            { key: 'syncWarehouseAndTrade' as const, label: 'کانورت ۱۰۰٪ حواله‌های انبار و فاکتورهای خرید/فروش' },
            { key: 'syncTreasuryCheques' as const, label: 'کانورت ۱۰۰٪ چک‌ها و اسناد خزانه‌داری' },
            { key: 'sendCompressedBackupToBots' as const, label: 'ارسال جداگانه بکاپ خام ۱۰۰٪ خود سایان به بات بله و تلگرام' },
            { key: 'sendDelkamConvertedBackupToBots' as const, label: 'ارسال جداگانه بکاپ حسابداری دلکام (لپان) به بات‌ها' }
          ].map((item) => (
            <label
              key={item.key}
              className="flex items-center gap-2 text-xs font-bold text-slate-800 dark:text-slate-200 cursor-pointer py-1"
            >
              <input
                type="checkbox"
                checked={Boolean(config[item.key])}
                onChange={(e) => handleSaveConfig({ [item.key]: e.target.checked })}
                className="h-4 w-4 rounded accent-emerald-600 shrink-0"
              />
              <span>{item.label}</span>
            </label>
          ))}
        </div>

        {/* Dedicated Automatic Bot-Send Backup Schedule + Smart Cache Status */}
        <div className="rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50/60 dark:bg-amber-950/20 p-3.5 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-0.5">
              <div className="text-xs font-black text-amber-900 dark:text-amber-200 flex items-center gap-1.5">
                <Send size={14} className="text-amber-600 dark:text-amber-400 shrink-0" />
                <span>ارسال خودکار بکاپ کامل سایان به بات (بله و تلگرام) با کش هوشمند</span>
              </div>
              <div className="text-[11px] text-amber-800/80 dark:text-amber-300/80">
                {config.autoSendBackupToBots
                  ? `فعال — بررسی سریع تغییرات و ارسال کل بکاپ کامل هر روز ساعت ${config.autoSendBackupTime || '23:30'} تهران${
                      config.autoSendIntervalHours ? ` + هر ${config.autoSendIntervalHours} ساعت` : ''
                    }`
                  : 'غیرفعال — با روشن کردن این گزینه، سیستم فقط ردیف‌های جدید و تغییرات را سریع چک کرده و کل بکاپ ۱۰۰٪ را خودکار به بات می‌فرستد.'}
              </div>
            </div>
            <button
              type="button"
              disabled={savingConfig}
              onClick={() => handleSaveConfig({ autoSendBackupToBots: !config.autoSendBackupToBots })}
              className={`relative inline-flex h-8 w-14 items-center rounded-full transition-colors cursor-pointer shrink-0 ${
                config.autoSendBackupToBots ? 'bg-amber-600' : 'bg-slate-300 dark:bg-slate-600'
              }`}
              aria-label="تغییر وضعیت ارسال خودکار بکاپ به بات"
            >
              <span
                className={`inline-block h-6 w-6 transform rounded-full bg-white shadow transition-transform ${
                  config.autoSendBackupToBots ? '-translate-x-1' : '-translate-x-7'
                }`}
              />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 pt-2 border-t border-amber-200/70 dark:border-amber-800/50">
            <div className="space-y-1">
              <label className="block text-[11px] font-black text-slate-700 dark:text-slate-300">
                ساعت ارسال خودکار روزانه به بات (تهران)
              </label>
              <input
                type="time"
                value={config.autoSendBackupTime || '23:30'}
                onChange={(e) => handleSaveConfig({ autoSendBackupTime: e.target.value })}
                className="w-full px-3 py-2 rounded-xl border border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white text-xs font-mono font-bold"
              />
            </div>

            <div className="space-y-1">
              <label className="block text-[11px] font-black text-slate-700 dark:text-slate-300">
                بازه تکرار اضافه ارسال به بات
              </label>
              <select
                value={String(config.autoSendIntervalHours || 0)}
                onChange={(e) => handleSaveConfig({ autoSendIntervalHours: Number(e.target.value) })}
                className="w-full px-3 py-2 rounded-xl border border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white text-xs font-bold"
              >
                <option value="0">فقط یکبار در شبانه‌روز (ساعت بالا)</option>
                <option value="4">هر ۴ ساعت</option>
                <option value="6">هر ۶ ساعت</option>
                <option value="12">هر ۱۲ ساعت</option>
              </select>
            </div>

            <div className="flex items-end">
              <label className="flex items-center gap-2 text-xs font-bold text-slate-800 dark:text-slate-200 cursor-pointer py-2 px-2.5 rounded-xl bg-white/80 dark:bg-slate-900/60 border border-amber-200 dark:border-amber-800 w-full">
                <input
                  type="checkbox"
                  checked={Boolean(config.autoSendOnlyIfChanged)}
                  onChange={(e) => handleSaveConfig({ autoSendOnlyIfChanged: e.target.checked })}
                  className="h-4 w-4 rounded accent-amber-600 shrink-0"
                />
                <span>فقط در صورت تغییر در سایان ارسال شود</span>
              </label>
            </div>
          </div>

          {/* Smart Local Cache Status Bar */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-2 border-t border-amber-200/70 dark:border-amber-800/50 text-[11px]">
            <div className="flex items-center gap-2 flex-wrap font-bold text-emerald-800 dark:text-emerald-300">
              <span className="px-2 py-0.5 rounded-md bg-emerald-100 dark:bg-emerald-900/50 border border-emerald-300 dark:border-emerald-700">
                {cacheSummary && cacheSummary.tablesCount > 0
                  ? `کش هوشمند فعال: ${cacheSummary.tablesCount.toLocaleString('fa-IR')} جدول | ${cacheSummary.totalRows.toLocaleString('fa-IR')} ردیف (${cacheSummary.totalSizeMb} MB)`
                  : 'کش هوشمند آماده — در اولین استخراج ذخیره می‌شود و دفعات بعد فقط تغییرات و جدیدها دریافت می‌شوند'}
              </span>
              {runtime?.cacheStats && (runtime.cacheStats.unchangedTables > 0 || runtime.cacheStats.fetchedNewOrChangedRows > 0) && (
                <span className="px-2 py-0.5 rounded-md bg-sky-100 dark:bg-sky-900/40 text-sky-800 dark:text-sky-200">
                  آخرین اجرا: {runtime.cacheStats.unchangedTables.toLocaleString('fa-IR')} جدول از کش |{' '}
                  {runtime.cacheStats.fetchedNewOrChangedRows.toLocaleString('fa-IR')} ردیف جدید/تغییریافته
                </span>
              )}
            </div>
            {cacheSummary && cacheSummary.tablesCount > 0 && !isRunning && (
              <button
                type="button"
                disabled={startingMode !== null}
                onClick={() => handleRunSync('pure_sayan_backup', true)}
                className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 font-bold text-[11px] flex items-center gap-1 self-start sm:self-auto cursor-pointer shrink-0"
                title="در صورت نیاز، کل جداول را دوباره از صفر استخراج و کش را بازسازی می‌کند"
              >
                <RefreshCw size={12} />
                <span>بازسازی کش از صفر</span>
              </button>
            )}
          </div>
        </div>
        </div>
      )}


      {/* Action Buttons */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-2">
        <button
          type="button"
          disabled={isRunning || startingMode !== null}
          onClick={() => handleRunSync('full')}
          className="min-h-[44px] px-3.5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-black text-xs flex items-center justify-center gap-2 cursor-pointer transition-colors"
        >
          <Database size={15} className="shrink-0" />
          <span>{startingMode === 'full' ? 'در حال شروع...' : 'کانورت ۱۰۰٪ کل سایان + بکاپ جدا'}</span>
        </button>

        <button
          type="button"
          disabled={isRunning || startingMode !== null}
          onClick={() => handleRunSync('incremental')}
          className="min-h-[44px] px-3.5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white font-black text-xs flex items-center justify-center gap-2 cursor-pointer transition-colors"
        >
          <Play size={15} className="shrink-0" />
          <span>{startingMode === 'incremental' ? 'در حال شروع...' : 'همگام‌سازی سریع اسناد امروز'}</span>
        </button>

        <button
          type="button"
          disabled={isRunning || startingMode !== null}
          onClick={() => handleRunSync('labels_only')}
          className="min-h-[44px] px-3.5 py-2.5 rounded-xl bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white font-black text-xs flex items-center justify-center gap-2 cursor-pointer transition-colors"
        >
          <Barcode size={15} className="shrink-0" />
          <span>{startingMode === 'labels_only' ? 'در حال شروع...' : 'فراخوانی کل لیبل‌ها (بدون سقف)'}</span>
        </button>

        {isRunning ? (
          <button
            type="button"
            onClick={handleStopSync}
            className="min-h-[44px] px-3.5 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-black text-xs flex items-center justify-center gap-2 cursor-pointer transition-colors"
          >
            <Square size={14} className="shrink-0" />
            <span>توقف اضطراری عملیات</span>
          </button>
        ) : (
          <button
            type="button"
            disabled={startingMode !== null}
            onClick={() => handleRunSync('pure_sayan_backup')}
            className="min-h-[44px] px-3.5 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white font-black text-xs flex items-center justify-center gap-2 cursor-pointer transition-colors"
          >
            <Send size={14} className="shrink-0" />
            <span>{startingMode === 'pure_sayan_backup' ? 'در حال شروع...' : 'بکاپ استریم ۱۰۰٪ سایان ← بات'}</span>
          </button>
        )}
      </div>

      {/* Modular 6-Stage Section-by-Section Conversion + Low-RAM Disk Merge */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/30 p-3 sm:p-3.5 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="space-y-0.5">
            <h4 className="font-black text-xs sm:text-sm text-slate-900 dark:text-white flex items-center gap-1.5">
              <Layers size={15} className="text-emerald-600 shrink-0" />
              <span>اجرای مرحله‌ای ۶ بخش (کم‌مصرف) + ادغام استریم دیسک</span>
            </h4>
            <p className="text-[11px] text-slate-600 dark:text-slate-400">
              هر بخش جداگانه در دیتابیس ذخیره و در مرحله ۶ بدون فشار رم روی دیسک ادغام می‌شود.
            </p>
          </div>
          <button
            type="button"
            disabled={isRunning || runningSequential || startingMode !== null}
            onClick={handleRunAllSectionsSequentially}
            className="min-h-[40px] px-3.5 py-2 rounded-xl bg-teal-600 hover:bg-teal-700 disabled:opacity-50 text-white font-black text-xs flex items-center justify-center gap-1.5 cursor-pointer shrink-0 transition-colors"
          >
            <Play size={14} />
            <span>{runningSequential ? 'در حال اجرای پشت‌سرهم...' : 'اجرای خودکار ۶ بخش پشت‌سرهم'}</span>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {SECTION_CARDS_META.map((sec) => {
            const st = runtime?.sectionStatuses?.[sec.key];
            const status = st?.status || 'pending';
            const isSecRunning = status === 'running' || startingMode === `sec_${sec.key}`;
            const statusLabel =
              status === 'running'
                ? 'در حال اجرا'
                : status === 'done'
                ? 'تکمیل شد'
                : status === 'error'
                ? 'خطا'
                : 'در انتظار';
            const badgeCls =
              status === 'running'
                ? 'bg-sky-100 text-sky-800 dark:bg-sky-900/60 dark:text-sky-200'
                : status === 'done'
                ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/60 dark:text-emerald-200'
                : status === 'error'
                ? 'bg-rose-100 text-rose-800 dark:bg-rose-900/60 dark:text-rose-200'
                : 'bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-300';

            return (
              <div
                key={sec.key}
                className={`rounded-xl border p-3 bg-white dark:bg-slate-900 flex flex-col justify-between gap-2.5 ${
                  status === 'running'
                    ? 'border-sky-400 dark:border-sky-600 ring-1 ring-sky-400/40'
                    : status === 'done'
                    ? 'border-emerald-300 dark:border-emerald-800'
                    : status === 'error'
                    ? 'border-rose-300 dark:border-rose-800'
                    : 'border-slate-200 dark:border-slate-700'
                }`}
              >
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-black text-slate-900 dark:text-white">
                      {sec.stepNo}. {sec.title}
                    </span>
                    <span className={`px-2 py-0.5 rounded-md text-[10px] font-black shrink-0 ${badgeCls}`}>
                      {statusLabel}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug">{sec.desc}</p>
                  {st?.details && (
                    <div className="text-[11px] font-bold text-emerald-700 dark:text-emerald-400 truncate">
                      {st.details}
                    </div>
                  )}
                  {st?.error && (
                    <div className="text-[11px] font-bold text-rose-600 dark:text-rose-400 line-clamp-2">
                      {st.error}
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  disabled={isRunning || runningSequential || startingMode !== null}
                  onClick={() => handleRunSection(sec.key)}
                  className="w-full py-2 px-3 rounded-lg bg-slate-100 hover:bg-emerald-600 hover:text-white dark:bg-slate-800 dark:hover:bg-emerald-600 disabled:opacity-50 text-slate-800 dark:text-slate-200 font-black text-[11px] flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                >
                  {isSecRunning ? <RefreshCw size={12} className="animate-spin" /> : <Play size={12} />}
                  <span>{isSecRunning ? 'در حال اجرا...' : status === 'done' ? 'اجرای مجدد بخش' : 'اجرای این بخش'}</span>
                </button>
              </div>
            );
          })}
        </div>
      </div>

      {/* Live Progress & Counters */}
      {runtime && (runtime.running || runtime.startedAt) && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 p-4 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="text-xs font-black text-slate-900 dark:text-white flex items-center gap-2">
              <RefreshCw size={14} className={runtime.running ? 'animate-spin text-emerald-600' : 'text-slate-500'} />
              <span>{runtime.phase}</span>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              {runtime.cacheStats && (runtime.cacheStats.unchangedTables > 0 || runtime.cacheStats.deltaTables > 0 || runtime.cacheStats.tailRefreshedTables > 0 || runtime.cacheStats.fetchedNewOrChangedRows > 0) && (
                <span className="px-2 py-0.5 rounded-md bg-sky-100 dark:bg-sky-900/50 text-sky-800 dark:text-sky-200 text-[11px] font-black">
                  کش هوشمند: {(runtime.cacheStats.unchangedTables || 0).toLocaleString('fa-IR')} جدول از کش | {(runtime.cacheStats.fetchedNewOrChangedRows || 0).toLocaleString('fa-IR')} ردیف جدید/تغییریافته
                </span>
              )}
              {(runtime.counts?.rawTablesExtracted > 0 || (runtime.counts as any)?.completenessPercent > 0 || (runtime.completenessPercent ?? 0) > 0) && (
                <span className="px-2 py-0.5 rounded-md bg-emerald-100 dark:bg-emerald-900/50 text-emerald-800 dark:text-emerald-200 text-[11px] font-black">
                  پوشش تاییدشده: {(runtime.counts as any)?.completenessPercent ?? runtime.completenessPercent ?? 100}% ({(runtime.counts.rawTablesExtracted || 0).toLocaleString('fa-IR')} جدول | {(runtime.counts.rawRowsTotal || 0).toLocaleString('fa-IR')} ردیف)
                </span>
              )}
              <span className="text-xs font-mono font-black text-emerald-700 dark:text-emerald-400">
                {runtime.progressPercent}%
              </span>
            </div>
          </div>

          <div className="w-full h-2.5 bg-slate-200 dark:bg-slate-700 rounded-full overflow-hidden">
            <div
              className={`h-full transition-all duration-300 ${runtime.error ? 'bg-rose-500' : 'bg-emerald-600'}`}
              style={{ width: `${Math.min(100, Math.max(0, runtime.progressPercent || 0))}%` }}
            />
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-6 gap-2 text-center">
            {[
              { label: 'اسناد حسابداری', val: runtime.counts?.vouchers },
              { label: 'آرتیکل‌ها', val: runtime.counts?.voucherLines },
              { label: 'کل لیبل‌ها', val: runtime.counts?.labels },
              { label: 'اشخاص / مراکز هزینه', val: (runtime.counts?.parties || 0) + (runtime.counts?.costCenters || 0) },
              { label: 'کالاها / فرمول تولید', val: (runtime.counts?.items || 0) + (runtime.counts?.boms || 0) },
              { label: 'خزانه / دسته‌چک', val: (runtime.counts?.treasuryDocs || 0) + (runtime.counts?.chequeBooks || 0) },
              { label: 'حواله / فاکتور / سفارش', val: (runtime.counts?.warehouseDocs || 0) + (runtime.counts?.tradeDocs || 0) + (runtime.counts?.salesOrders || 0) },
              { label: 'سرفصل کدینگ', val: runtime.counts?.accounts }
            ].map((stat) => (
              <div
                key={stat.label}
                className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 px-2 py-2"
              >
                <div className="text-[10px] text-slate-500 dark:text-slate-400 font-bold truncate">{stat.label}</div>
                <div className="text-sm font-black font-mono tabular-nums text-slate-900 dark:text-white mt-0.5">
                  {Number(stat.val || 0).toLocaleString('fa-IR')}
                </div>
              </div>
            ))}
          </div>

          {runtime.backupInfo && (
            <div className="p-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs font-bold text-amber-900 dark:text-amber-200 flex flex-wrap items-center justify-between gap-2">
              <span>
                بکاپ خام ۱۰۰٪ جداگانه خود سایان: <span className="font-mono">{runtime.backupInfo.fileName}</span> ({runtime.backupInfo.sizeMb} MB — کاهش حجم{' '}
                {runtime.backupInfo.compressionRatioPercent || 0}%)
              </span>
              {runtime.backupInfo.botDispatchStatus?.message && (
                <span className="text-[11px]">{runtime.backupInfo.botDispatchStatus.message}</span>
              )}
            </div>
          )}

          {runtime.delkamBackupInfo && (
            <div className="p-2.5 rounded-lg bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800 text-xs font-bold text-indigo-900 dark:text-indigo-200 flex flex-wrap items-center justify-between gap-2">
              <span>
                بکاپ حسابداری دلکام (لپان): <span className="font-mono">{runtime.delkamBackupInfo.fileName}</span> ({runtime.delkamBackupInfo.sizeMb} MB — کاهش حجم{' '}
                {runtime.delkamBackupInfo.compressionRatioPercent || 0}%)
              </span>
              {runtime.delkamBackupInfo.botDispatchStatus?.message && (
                <span className="text-[11px]">{runtime.delkamBackupInfo.botDispatchStatus.message}</span>
              )}
            </div>
          )}

          {runtime.logs.length > 0 && (
            <div className="max-h-36 overflow-y-auto rounded-lg bg-slate-900 text-slate-100 p-2.5 font-mono text-[11px] space-y-1">
              {runtime.logs.slice(-12).map((l, idx) => (
                <div
                  key={`${l.ts}_${idx}`}
                  className={
                    l.level === 'error'
                      ? 'text-rose-400'
                      : l.level === 'warn'
                      ? 'text-amber-300'
                      : 'text-emerald-300'
                  }
                >
                  [{l.timeFa}] {l.message}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Saved Compressed Sayan Mirror Backups Archive */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between">
          <h4 className="font-black text-xs text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
            <Archive size={15} className="text-emerald-600" />
            <span>آرشیو بکاپ‌های فوق‌فشرده (تفکیک‌شده: بکاپ خام خود سایان / بکاپ دلکام) ({savedBackups.length})</span>
          </h4>
          <button
            type="button"
            onClick={() => fetchStatus(false)}
            className="text-[11px] font-bold text-indigo-600 dark:text-indigo-400 hover:underline flex items-center gap-1 cursor-pointer"
          >
            <RefreshCw size={12} />
            <span>بروزرسانی</span>
          </button>
        </div>

        {savedBackups.length === 0 ? (
          <div className="text-center py-5 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 text-xs text-slate-500 dark:text-slate-400 font-bold">
            هنوز بکاپ فوق‌فشرده‌ای ساخته نشده است. با دکمه سبز (کانورت کامل + بکاپ جدا) یا دکمه نارنجی (بکاپ ۱۰۰٪ خود سایان) شروع کنید.
          </div>
        ) : (
          <div className="space-y-2">
            {(savedBackups || []).filter((b) => Boolean(b && (b.fileName || b.backupKind))).map((b, idx) => {
              const safeFileName = String(b?.fileName || '');
              const isNativeMssql =
                b?.backupKind === 'native_mssql' ||
                safeFileName.startsWith('SayanNative_') ||
                safeFileName.startsWith('SayanMSSQL_') ||
                safeFileName.endsWith('.bak.zip') ||
                safeFileName.endsWith('.bak.gz') ||
                safeFileName.endsWith('.bak.7z');
              const isPureSayan = !isNativeMssql && (b?.backupKind === 'pure_sayan' || safeFileName.startsWith('SayanPureDB_'));
              return (
              <div
                key={safeFileName || `backup_${idx}`}
                className="p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/60 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span
                      className={`px-2 py-0.5 rounded-md text-[10px] font-black shrink-0 ${
                        isNativeMssql
                          ? 'bg-teal-100 dark:bg-teal-900/60 text-teal-800 dark:text-teal-200'
                          : isPureSayan
                          ? 'bg-amber-100 dark:bg-amber-900/60 text-amber-800 dark:text-amber-200'
                          : 'bg-indigo-100 dark:bg-indigo-900/60 text-indigo-800 dark:text-indigo-200'
                      }`}
                    >
                      {isNativeMssql
                        ? b?.nativeFormat === 'mdf_ldf'
                          ? 'بکاپ زنده SQL Server (MDF+LDF فشرده)'
                          : 'بکاپ رسمی SQL Server (.BAK فشرده)'
                        : isPureSayan
                        ? 'بکاپ خام ۱۰۰٪ خود سایان'
                        : 'بکاپ حسابداری دلکام (لپان)'}
                    </span>
                    <span className="font-mono text-xs font-black text-slate-900 dark:text-white truncate">
                      {safeFileName || 'فایل بکاپ بدون نام'}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-600 dark:text-slate-300 flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span>تاریخ: {b.createdDateJalali || '-'}</span>
                    <span className="font-mono font-bold text-emerald-700 dark:text-emerald-400">
                      حجم فشرده: {Number(b.sizeMb || 0)} MB
                    </span>
                    {isNativeMssql && b.databaseName && (
                      <span className="font-mono font-bold text-teal-700 dark:text-teal-300">
                        دیتابیس: {b.databaseName}
                      </span>
                    )}
                    {isNativeMssql && b.compressedFolderSummary && Number(b.compressedFolderSummary.freedGb || 0) > 0 && (
                      <span className="font-bold text-emerald-700 dark:text-emerald-300">
                        آزادسازی دیسک: {b.compressedFolderSummary.freedGb} GB ({b.compressedFolderSummary.compressedFilesCount} فایل)
                      </span>
                    )}
                    {Number(b.compressionRatioPercent || 0) > 0 && (
                      <span>کاهش حجم: {b.compressionRatioPercent}%</span>
                    )}
                    {isPureSayan && typeof b.completenessPercent === 'number' && (
                      <span className="font-bold text-amber-700 dark:text-amber-300">پوشش: {b.completenessPercent}%</span>
                    )}
                    {b.counts && !isNativeMssql && (
                      isPureSayan ? (
                        <span>
                          جداول: {Number(b.counts.rawTablesExtracted ?? 0).toLocaleString('fa-IR')} | ردیف خام: {Number(b.counts.rawRowsTotal ?? 0).toLocaleString('fa-IR')}
                        </span>
                      ) : (
                        <span>
                          اسناد: {Number(b.counts.erpVouchers ?? 0).toLocaleString('fa-IR')} | لیبل: {Number(b.counts.erpCartonLabels ?? 0).toLocaleString('fa-IR')}
                        </span>
                      )
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {safeFileName && (
                    <>
                      <a
                        href={getDownloadUrl(safeFileName)}
                        target="_blank"
                        rel="noreferrer"
                        className="px-3 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 text-slate-800 dark:text-slate-200 text-xs font-bold flex items-center gap-1 hover:bg-slate-100 dark:hover:bg-slate-700"
                      >
                        <Download size={13} />
                        <span>دانلود</span>
                      </a>
                      <button
                        type="button"
                        disabled={sendingFileName === safeFileName}
                        onClick={() => handleResendBackupToBots(safeFileName)}
                        className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1 cursor-pointer"
                      >
                        <Send size={13} />
                        <span>{sendingFileName === safeFileName ? 'ارسال...' : 'ارسال به بات'}</span>
                      </button>
                    </>
                  )}
                </div>
              </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
