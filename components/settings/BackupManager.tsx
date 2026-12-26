import React, { useRef, useState, useEffect, useCallback } from 'react';
import {
    Database,
    DownloadCloud,
    UploadCloud,
    Clock,
    Loader2,
    ShieldCheck,
    FileJson,
    RefreshCw,
    FolderOpen,
    FileArchive,
    Save,
    Zap,
    Send,
    Server,
    Lock,
    FileCode,
    Building2,
    FolderUp,
    HardDrive,
    AlertTriangle,
    CheckCircle2
} from 'lucide-react';
import { apiCall, LS_KEYS, getServerHost, resolveImageUrl, getAuthToken } from '../../services/apiService';
import { saveBlobAndOpenFile, downloadAndOpenFile } from '../../services/fileService';
import { isElectronServerMode } from '../../utils/platformDetection';
import { SystemSettings } from '../../types';

interface BackupManagerProps {
    settings?: SystemSettings;
    onSettingsPatch?: (patch: Partial<SystemSettings>) => void;
    onSettingsSaved?: (saved: Partial<SystemSettings>) => void;
}

type BackupCenterTab = 'smart' | 'accounting' | 'uploads';

interface ErpCompanyOption {
    id: string;
    name: string;
    code?: string;
    fiscalYear?: string;
}

const formatBytes = (bytes: number): string => {
    const num = Number(bytes || 0);
    if (!Number.isFinite(num) || num <= 0) return '0 B';
    if (num < 1024) return `${num} B`;
    if (num < 1024 * 1024) return `${(num / 1024).toFixed(1)} KB`;
    if (num < 1024 * 1024 * 1024) return `${(num / (1024 * 1024)).toFixed(2)} MB`;
    return `${(num / (1024 * 1024 * 1024)).toFixed(2)} GB`;
};

const readFileAsBase64Raw = (file: File): Promise<string> => {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
            const str = String(reader.result || '');
            const idx = str.indexOf(',');
            resolve(idx >= 0 ? str.slice(idx + 1) : str);
        };
        reader.onerror = () => reject(reader.error || new Error('خطا در خواندن فایل'));
        reader.readAsDataURL(file);
    });
};

const BackupManager: React.FC<BackupManagerProps> = ({ settings: parentSettings, onSettingsPatch, onSettingsSaved }) => {
    const [activeTab, setActiveTab] = useState<BackupCenterTab>('smart');
    const isElectronServer = isElectronServerMode();

    // =========================================================================
    // TAB 1: SMART MANAGEMENT STATE
    // =========================================================================
    const fileInputRef = useRef<HTMLInputElement>(null);
    const [restoring, setRestoring] = useState(false);
    const [downloading, setDownloading] = useState(false);
    const [downloadingSql, setDownloadingSql] = useState(false);
    const [message, setMessage] = useState('');
    const [statusBanner, setStatusBanner] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);

    // Database Optimization States
    const [optimizing, setOptimizing] = useState(false);
    const [optProgress, setOptProgress] = useState({ current: 0, total: 0, savedBytes: 0, originalBytes: 0, updatedCount: 0 });
    const [optStatus, setOptStatus] = useState('');

    // Core PostgreSQL Health State
    const [coreDbHealth, setCoreDbHealth] = useState<any>(null);
    const [loadingHealth, setLoadingHealth] = useState(false);

    // Auto Backup List
    const [autoBackups, setAutoBackups] = useState<any[]>([]);
    const [loadingBackups, setLoadingBackups] = useState(false);

    // Backup Configuration
    const [backupInterval, setBackupInterval] = useState(parentSettings?.backupIntervalHours || 3);
    const [backupMode, setBackupMode] = useState<'full' | 'db-only'>((parentSettings?.backupMode as 'full' | 'db-only') || 'full');
    const [backupBotSendEnabled, setBackupBotSendEnabled] = useState(!!parentSettings?.backupBotSendEnabled);
    const [backupAdminTelegramChatId, setBackupAdminTelegramChatId] = useState(parentSettings?.backupAdminTelegramChatId || '');
    const [backupAdminTelegramChatId2, setBackupAdminTelegramChatId2] = useState(parentSettings?.backupAdminTelegramChatId2 || '');
    const [backupAdminTelegramChatId3, setBackupAdminTelegramChatId3] = useState(parentSettings?.backupAdminTelegramChatId3 || '');
    const [backupAdminBaleChatId, setBackupAdminBaleChatId] = useState(parentSettings?.backupAdminBaleChatId || '');
    const [backupAdminBaleChatId2, setBackupAdminBaleChatId2] = useState(parentSettings?.backupAdminBaleChatId2 || '');
    const [backupAdminBaleChatId3, setBackupAdminBaleChatId3] = useState(parentSettings?.backupAdminBaleChatId3 || '');
    const [savingSettings, setSavingSettings] = useState(false);
    const [sendingToBots, setSendingToBots] = useState(false);

    // =========================================================================
    // TAB 2: PER-COMPANY ACCOUNTING BACKUP & RESTORE STATE
    // =========================================================================
    const companyRestoreFileRef = useRef<HTMLInputElement>(null);
    const [companies, setCompanies] = useState<ErpCompanyOption[]>([]);
    const [selectedCompanyId, setSelectedCompanyId] = useState<string>('');
    const [loadingCompanies, setLoadingCompanies] = useState(false);
    const [companyBackups, setCompanyBackups] = useState<any[]>([]);
    const [loadingCompanyBackups, setLoadingCompanyBackups] = useState(false);
    const [creatingCompanyBackup, setCreatingCompanyBackup] = useState(false);
    const [restoringCompanyBackup, setRestoringCompanyBackup] = useState(false);
    const [allowCrossCompanyImport, setAllowCrossCompanyImport] = useState(false);
    const [companyStatusBanner, setCompanyStatusBanner] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);

    // =========================================================================
    // TAB 3: SEPARATE UPLOADS/ FOLDER BACKUP & RESTORE STATE
    // =========================================================================
    const uploadsZipInputRef = useRef<HTMLInputElement>(null);
    const uploadsFolderInputRef = useRef<HTMLInputElement>(null);
    const [uploadsStats, setUploadsStats] = useState<any>(null);
    const [loadingUploadsStats, setLoadingUploadsStats] = useState(false);
    const [downloadingUploadsZip, setDownloadingUploadsZip] = useState(false);
    const [uploadsRestoreMode, setUploadsRestoreMode] = useState<'merge' | 'replace'>('merge');
    const [restoringUploads, setRestoringUploads] = useState(false);
    const [uploadsRestoreProgress, setUploadsRestoreProgress] = useState<string>('');
    const [uploadsBanner, setUploadsBanner] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);

    const syncToParent = (patch: Partial<SystemSettings>) => {
        if (onSettingsPatch) onSettingsPatch(patch);
    };

    const getApiBaseUrl = () => {
        const host = getServerHost() || '';
        return host ? `${host.replace(/\/+$/, '')}/api` : '/api';
    };

    useEffect(() => {
        fetchCoreDbHealth();
        fetchAutoBackups();
        loadBackupSettings();
    }, []);

    useEffect(() => {
        if (activeTab === 'accounting' && companies.length === 0) {
            fetchCompanies();
        }
        if (activeTab === 'uploads') {
            fetchUploadsStats();
        }
    }, [activeTab]);

    const fetchCoreDbHealth = async () => {
        setLoadingHealth(true);
        try {
            const data = await apiCall<any>(`/core-db/health?_t=${Date.now()}`);
            setCoreDbHealth(data);
        } catch (e) {
            console.error('Failed to load core DB health', e);
        } finally {
            setLoadingHealth(false);
        }
    };

    const fetchCompanies = async () => {
        setLoadingCompanies(true);
        setCompanyStatusBanner(null);
        try {
            const data = await apiCall<any>(`/industrial-erp/companies?_t=${Date.now()}`);
            const list: ErpCompanyOption[] = Array.isArray(data)
                ? data
                : Array.isArray(data?.companies)
                ? data.companies
                : [];
            setCompanies(list);
            if (list.length > 0) {
                const nextId = selectedCompanyId && list.some(c => c.id === selectedCompanyId) ? selectedCompanyId : list[0].id;
                setSelectedCompanyId(nextId);
                await fetchCompanyBackups(nextId);
            }
        } catch (err: any) {
            setCompanyStatusBanner({ type: 'error', text: `خطا در دریافت لیست شرکت‌ها: ${err?.message || 'خطای شبکه'}` });
        } finally {
            setLoadingCompanies(false);
        }
    };

    const fetchCompanyBackups = useCallback(async (companyId: string) => {
        if (!companyId) return;
        setLoadingCompanyBackups(true);
        try {
            const data = await apiCall<{ success: boolean; backups?: any[] }>(
                `/industrial-erp/company-backups?companyId=${encodeURIComponent(companyId)}&_t=${Date.now()}`
            );
            setCompanyBackups(Array.isArray(data?.backups) ? data.backups : []);
        } catch (err: any) {
            setCompanyBackups([]);
            setCompanyStatusBanner({ type: 'error', text: `خطا در خواندن بکاپ‌های شرکت: ${err?.message || 'خطای سرور'}` });
        } finally {
            setLoadingCompanyBackups(false);
        }
    }, []);

    const handleCompanyChange = (nextId: string) => {
        setSelectedCompanyId(nextId);
        setCompanyStatusBanner(null);
        fetchCompanyBackups(nextId);
    };

    const handleCreateCompanyBackup = async () => {
        if (!selectedCompanyId) return;
        setCreatingCompanyBackup(true);
        setCompanyStatusBanner(null);
        try {
            const comp = companies.find(c => c.id === selectedCompanyId);
            const res = await apiCall<any>('/industrial-erp/create-company-backup', 'POST', {
                companyId: selectedCompanyId,
                companyName: comp?.name || ''
            });
            if (res?.success) {
                setCompanyStatusBanner({
                    type: 'success',
                    text: res.message || 'بکاپ اختصاصی این شرکت با موفقیت در آرشیو ذخیره شد.'
                });
                await fetchCompanyBackups(selectedCompanyId);
            } else {
                throw new Error(res?.error || 'ایجاد بکاپ ناموفق بود');
            }
        } catch (err: any) {
            setCompanyStatusBanner({ type: 'error', text: `خطا در ایجاد بکاپ شرکت: ${err?.message || 'خطای سرور'}` });
        } finally {
            setCreatingCompanyBackup(false);
        }
    };

    const handleDownloadCompanySnapshot = async (fileName: string) => {
        if (!selectedCompanyId || !fileName) return;
        const url = resolveImageUrl(
            `/api/industrial-erp/company-backups/download?companyId=${encodeURIComponent(selectedCompanyId)}&fileName=${encodeURIComponent(fileName)}`
        );
        await downloadAndOpenFile(url, fileName);
    };

    const handleRestoreCompanySnapshot = async (fileName: string) => {
        const comp = companies.find(c => c.id === selectedCompanyId);
        if (
            !confirm(
                `آیا از بازگردانی بکاپ «${fileName}» برای شرکت «${comp?.name || selectedCompanyId}» اطمینان دارید؟\n\nاین عملیات صرفاً دیتابیس حسابداری همین شرکت را بازگردانی می‌کند و بخش «مدیریت هوشمند»، سایر شرکت‌ها و پوشه آپلودها کاملاً دست‌نخورده می‌مانند.`
            )
        ) {
            return;
        }
        setRestoringCompanyBackup(true);
        setCompanyStatusBanner(null);
        try {
            const res = await apiCall<any>('/industrial-erp/restore-company-backup', 'POST', {
                companyId: selectedCompanyId,
                companyName: comp?.name || '',
                fileName,
                allowCrossCompanyImport
            });
            if (res?.success) {
                setCompanyStatusBanner({
                    type: 'success',
                    text: res.message || `بکاپ حسابداری شرکت «${comp?.name || selectedCompanyId}» با موفقیت بازگردانی شد.`
                });
            } else {
                throw new Error(res?.error || 'بازگردانی شرکت ناموفق بود');
            }
        } catch (err: any) {
            setCompanyStatusBanner({ type: 'error', text: `خطا در بازگردانی شرکت: ${err?.message || 'خطای سرور'}` });
        } finally {
            setRestoringCompanyBackup(false);
        }
    };

    const handleCompanyFileRestoreChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file || !selectedCompanyId) return;
        const comp = companies.find(c => c.id === selectedCompanyId);
        if (
            !confirm(
                `فایل «${file.name}» روی دیتابیس حسابداری شرکت «${comp?.name || selectedCompanyId}» بازگردانی شود؟\n\nتوجه: مدیریت هوشمند، سایر شرکت‌ها و پوشه آپلودها تغییر نخواهند کرد.`
            )
        ) {
            return;
        }

        setRestoringCompanyBackup(true);
        setCompanyStatusBanner(null);
        try {
            const b64 = await readFileAsBase64Raw(file);
            const res = await apiCall<any>('/industrial-erp/restore-company-backup', 'POST', {
                companyId: selectedCompanyId,
                companyName: comp?.name || '',
                backupContentBase64: b64,
                allowCrossCompanyImport
            });
            if (res?.success) {
                setCompanyStatusBanner({
                    type: 'success',
                    text: res.message || `فایل بکاپ با موفقیت روی شرکت «${comp?.name || selectedCompanyId}» بازگردانی شد.`
                });
                await fetchCompanyBackups(selectedCompanyId);
            } else {
                throw new Error(res?.error || 'فایل بکاپ نامعتبر یا متعلق به شرکت دیگر است');
            }
        } catch (err: any) {
            setCompanyStatusBanner({ type: 'error', text: `خطا در بازگردانی فایل بکاپ شرکت: ${err?.message || 'خطای سرور'}` });
        } finally {
            setRestoringCompanyBackup(false);
        }
    };

    const fetchUploadsStats = async () => {
        setLoadingUploadsStats(true);
        try {
            const res = await apiCall<any>(`/uploads-backup/stats?_t=${Date.now()}`);
            if (res?.success) {
                setUploadsStats(res);
            }
        } catch (err: any) {
            setUploadsBanner({ type: 'error', text: `خطا در خواندن آمار پوشه آپلودها: ${err?.message || 'خطای شبکه'}` });
        } finally {
            setLoadingUploadsStats(false);
        }
    };

    const handleDownloadUploadsZip = async () => {
        setDownloadingUploadsZip(true);
        setUploadsBanner(null);
        try {
            const token = getAuthToken();
            const response = await fetch(`${getApiBaseUrl()}/uploads-backup/download`, {
                headers: token ? { Authorization: `Bearer ${token}` } : {}
            });
            if (!response.ok) {
                const errText = await response.text().catch(() => '');
                throw new Error(errText || `خطای سرور (${response.status})`);
            }
            const blob = await response.blob();
            const dateStr = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
            await saveBlobAndOpenFile(blob, `Uploads_Backup_${dateStr}.zip`);
            setUploadsBanner({
                type: 'success',
                text: 'آرشیو کامل پوشه آپلودها (کاملاً مستقل از دیتابیس‌ها) با موفقیت دانلود شد.'
            });
        } catch (err: any) {
            setUploadsBanner({ type: 'error', text: `خطا در دانلود آرشیو آپلودها: ${err?.message || 'خطای شبکه'}` });
        } finally {
            setDownloadingUploadsZip(false);
        }
    };

    const handleUploadsZipFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file) return;

        const modeLabel = uploadsRestoreMode === 'replace' ? 'جایگزینی کامل (پاکسازی پوشه فعلی و بازنویسی)' : 'ادغام هوشمند (حفظ فایل‌های فعلی + افزودن فایل‌های بکاپ)';
        if (!confirm(`آیا مایل به بازگردانی فایل «${file.name}» در پوشه آپلودها با روش «${modeLabel}» هستید؟\n\nاین عملیات هیچ تغییری در دیتابیس مدیریت هوشمند یا حسابداری شرکت‌ها نمی‌دهد.`)) {
            return;
        }

        setRestoringUploads(true);
        setUploadsRestoreProgress('در حال آپلود و استخراج امن آرشیو ZIP روی سرور...');
        setUploadsBanner(null);
        try {
            const formData = new FormData();
            formData.append('mode', uploadsRestoreMode);
            formData.append('file', file);

            const token = getAuthToken();
            const response = await fetch(`${getApiBaseUrl()}/uploads-backup/restore-zip?mode=${encodeURIComponent(uploadsRestoreMode)}`, {
                method: 'POST',
                headers: token ? { Authorization: `Bearer ${token}` } : {},
                body: formData
            });
            const data = await response.json().catch(() => ({}));
            if (!response.ok || !data?.success) {
                throw new Error(data?.error || `خطای سرور (${response.status})`);
            }

            setUploadsBanner({
                type: 'success',
                text: `بازگردانی پوشه آپلودها با موفقیت انجام شد: ${Number(data.restoredCount || 0).toLocaleString()} فایل (${formatBytes(data.restoredBytes || 0)}) بازگردانی شد.`
            });
            await fetchUploadsStats();
        } catch (err: any) {
            setUploadsBanner({ type: 'error', text: `خطا در بازگردانی ZIP آپلودها: ${err?.message || 'خطای سرور'}` });
        } finally {
            setRestoringUploads(false);
            setUploadsRestoreProgress('');
        }
    };

    const handleUploadsLocalFolderSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const fileList = e.target.files ? Array.from(e.target.files) : [];
        e.target.value = '';
        if (fileList.length === 0) return;

        const modeLabel = uploadsRestoreMode === 'replace' ? 'جایگزینی کامل' : 'ادغام';
        if (!confirm(`تعداد ${fileList.length.toLocaleString()} فایل از پوشه انتخاب‌شده با حالت «${modeLabel}» به پوشه uploads سرور بازگردانی شود؟`)) {
            return;
        }

        setRestoringUploads(true);
        setUploadsBanner(null);
        try {
            const BATCH_SIZE = 20;
            let totalRestored = 0;
            let totalBytes = 0;
            let totalSkipped = 0;

            for (let i = 0; i < fileList.length; i += BATCH_SIZE) {
                const chunk = fileList.slice(i, i + BATCH_SIZE);
                const doneCount = Math.min(fileList.length, i + chunk.length);
                setUploadsRestoreProgress(`در حال انتقال فایل‌های پوشه: ${doneCount.toLocaleString()} از ${fileList.length.toLocaleString()} ...`);

                const serialized = [];
                for (const f of chunk) {
                    const rawRel = (f as any).webkitRelativePath || f.name;
                    const parts = String(rawRel).replace(/\\/g, '/').split('/').filter(Boolean);
                    // Strip top-level chosen folder name (e.g., "uploads/chat/a.jpg" -> "chat/a.jpg")
                    const relPath = parts.length > 1 ? parts.slice(1).join('/') : parts[0];
                    if (!relPath) continue;
                    const dataBase64 = await readFileAsBase64Raw(f);
                    serialized.push({ relativePath: relPath, dataBase64 });
                }

                // Only apply 'replace' wipe on the very first batch! Subsequent batches must 'merge'.
                const batchMode = i === 0 ? uploadsRestoreMode : 'merge';
                const res = await apiCall<any>('/uploads-backup/restore-files', 'POST', {
                    mode: batchMode,
                    files: serialized
                });
                if (!res?.success) {
                    throw new Error(res?.error || 'خطا در انتقال دسته فایل‌ها');
                }
                totalRestored += Number(res.restoredCount || 0);
                totalBytes += Number(res.restoredBytes || 0);
                totalSkipped += Number(res.skippedCount || 0);
            }

            setUploadsBanner({
                type: 'success',
                text: `انتقال پوشه آپلودها تکمیل شد: ${totalRestored.toLocaleString()} فایل (${formatBytes(totalBytes)}) ذخیره شد${totalSkipped > 0 ? ` و ${totalSkipped} فایل غیرمجاز رد شد` : ''}.`
            });
            await fetchUploadsStats();
        } catch (err: any) {
            setUploadsBanner({ type: 'error', text: `خطا در بازگردانی پوشه محلی: ${err?.message || 'خطای شبکه'}` });
        } finally {
            setRestoringUploads(false);
            setUploadsRestoreProgress('');
        }
    };

    const handleDirectElectronServerFolderRestore = async () => {
        const api = (window as any).electronAPI;
        if (!api || typeof api.pickLocalFolder !== 'function') return;
        const folderPath = await api.pickLocalFolder();
        if (!folderPath) return;

        const modeLabel = uploadsRestoreMode === 'replace' ? 'جایگزینی کامل' : 'ادغام';
        if (!confirm(`مسیر محلی زیر مستقیماً روی پوشه uploads سرور با حالت «${modeLabel}» کپی شود؟\n\n${folderPath}`)) {
            return;
        }

        setRestoringUploads(true);
        setUploadsRestoreProgress('در حال کپی مستقیم فایل‌ها از دیسک ویندوز به پوشه uploads سرور...');
        setUploadsBanner(null);
        try {
            const res = await apiCall<any>('/uploads-backup/restore-local-dir', 'POST', {
                folderPath,
                mode: uploadsRestoreMode
            });
            if (!res?.success) throw new Error(res?.error || 'کپی محلی ناموفق بود');
            setUploadsBanner({
                type: 'success',
                text: `بازگردانی مستقیم پوشه ویندوز انجام شد: ${Number(res.restoredCount || 0).toLocaleString()} فایل (${formatBytes(res.restoredBytes || 0)}).`
            });
            await fetchUploadsStats();
        } catch (err: any) {
            setUploadsBanner({ type: 'error', text: `خطا در بازگردانی مستقیم پوشه ویندوز: ${err?.message || 'خطای سرور'}` });
        } finally {
            setRestoringUploads(false);
            setUploadsRestoreProgress('');
        }
    };

    const handleSendToBots = async (mode: 'auto' | 'db' | 'full' = 'auto') => {
        setSendingToBots(true);
        try {
            const data = await apiCall<any>('/backups/send-to-bot', 'POST', {
                reason: 'پشتیبان دستی ارسالی از پنل تنظیمات',
                mode
            });

            if (data && data.success) {
                const tgStatus = data.botSendResult?.tgSent ? 'تلگرام: ارسال شد' : 'تلگرام: تنظیم نشده یا ارسال نشد';
                const baleStatus = data.botSendResult?.baleSent ? 'بله: ارسال شد' : 'بله: تنظیم نشده یا ارسال نشد';

                alert(`فایل پشتیبان با موفقیت ایجاد و به ربات‌ها ارسال گردید!\n\nنام فایل: ${data.filename}\n\nوضعیت ارسال:\n${tgStatus}\n${baleStatus}`);
                fetchAutoBackups();
            } else {
                const errMsg = data?.error || data?.message || (data?.botSendResult?.errors?.join('\n')) || 'پاسخ نامشخص از ربات';
                alert('خطا در ارسال بکاپ به ربات:\n' + errMsg + '\n\nلطفاً اطمینان حاصل کنید که توکن ربات و شناسه چت ادمین در تب پیام‌رسان‌ها به درستی تنظیم شده باشد.');
            }
        } catch (e: any) {
            alert('خطا در ارتباط با سرور: ' + (e.message || 'مشکل در برقراری ارتباط'));
        } finally {
            setSendingToBots(false);
        }
    };

    const loadBackupSettings = async () => {
        try {
            const loaded = await apiCall<any>(`/settings?_t=${Date.now()}`);
            if (loaded) {
                const patch: Partial<SystemSettings> = {
                    backupIntervalHours: loaded.backupIntervalHours || 3,
                    backupMode: loaded.backupMode || 'full',
                    backupBotSendEnabled: !!loaded.backupBotSendEnabled,
                    backupAdminTelegramChatId: loaded.backupAdminTelegramChatId || '',
                    backupAdminTelegramChatId2: loaded.backupAdminTelegramChatId2 || '',
                    backupAdminTelegramChatId3: loaded.backupAdminTelegramChatId3 || '',
                    backupAdminBaleChatId: loaded.backupAdminBaleChatId || '',
                    backupAdminBaleChatId2: loaded.backupAdminBaleChatId2 || '',
                    backupAdminBaleChatId3: loaded.backupAdminBaleChatId3 || ''
                };
                setBackupInterval(patch.backupIntervalHours || 3);
                setBackupMode((patch.backupMode as 'full' | 'db-only') || 'full');
                setBackupBotSendEnabled(!!patch.backupBotSendEnabled);
                setBackupAdminTelegramChatId(patch.backupAdminTelegramChatId || '');
                setBackupAdminTelegramChatId2(patch.backupAdminTelegramChatId2 || '');
                setBackupAdminTelegramChatId3(patch.backupAdminTelegramChatId3 || '');
                setBackupAdminBaleChatId(patch.backupAdminBaleChatId || '');
                setBackupAdminBaleChatId2(patch.backupAdminBaleChatId2 || '');
                setBackupAdminBaleChatId3(patch.backupAdminBaleChatId3 || '');
                syncToParent(patch);
            }
        } catch (e) { console.error('Load settings failed', e); }
    };

    const saveBackupSettings = async (e?: React.MouseEvent) => {
        if (e) {
            e.preventDefault();
            e.stopPropagation();
        }
        setSavingSettings(true);
        setStatusBanner(null);
        const payload: Partial<SystemSettings> = {
            backupIntervalHours: backupInterval,
            backupMode: backupMode,
            backupBotSendEnabled,
            backupAdminTelegramChatId: backupAdminTelegramChatId.trim(),
            backupAdminTelegramChatId2: backupAdminTelegramChatId2.trim(),
            backupAdminTelegramChatId3: backupAdminTelegramChatId3.trim(),
            backupAdminBaleChatId: backupAdminBaleChatId.trim(),
            backupAdminBaleChatId2: backupAdminBaleChatId2.trim(),
            backupAdminBaleChatId3: backupAdminBaleChatId3.trim()
        };
        try {
            syncToParent(payload);
            const saved = await apiCall<any>('/settings', 'POST', payload);
            const confirmedPatch: Partial<SystemSettings> = {
                backupIntervalHours: saved?.backupIntervalHours ?? payload.backupIntervalHours,
                backupMode: saved?.backupMode ?? payload.backupMode,
                backupBotSendEnabled: saved?.backupBotSendEnabled ?? payload.backupBotSendEnabled,
                backupAdminTelegramChatId: saved?.backupAdminTelegramChatId ?? payload.backupAdminTelegramChatId ?? '',
                backupAdminTelegramChatId2: saved?.backupAdminTelegramChatId2 ?? payload.backupAdminTelegramChatId2 ?? '',
                backupAdminTelegramChatId3: saved?.backupAdminTelegramChatId3 ?? payload.backupAdminTelegramChatId3 ?? '',
                backupAdminBaleChatId: saved?.backupAdminBaleChatId ?? payload.backupAdminBaleChatId ?? '',
                backupAdminBaleChatId2: saved?.backupAdminBaleChatId2 ?? payload.backupAdminBaleChatId2 ?? '',
                backupAdminBaleChatId3: saved?.backupAdminBaleChatId3 ?? payload.backupAdminBaleChatId3 ?? ''
            };
            setBackupAdminTelegramChatId(confirmedPatch.backupAdminTelegramChatId || '');
            setBackupAdminTelegramChatId2(confirmedPatch.backupAdminTelegramChatId2 || '');
            setBackupAdminTelegramChatId3(confirmedPatch.backupAdminTelegramChatId3 || '');
            setBackupAdminBaleChatId(confirmedPatch.backupAdminBaleChatId || '');
            setBackupAdminBaleChatId2(confirmedPatch.backupAdminBaleChatId2 || '');
            setBackupAdminBaleChatId3(confirmedPatch.backupAdminBaleChatId3 || '');
            syncToParent(confirmedPatch);
            if (onSettingsSaved) onSettingsSaved(confirmedPatch);
            setStatusBanner({ type: 'success', text: 'تنظیمات بکاپ و شناسه‌های ادمین با موفقیت ذخیره شد.' });
            setTimeout(() => setStatusBanner(null), 5000);
        } catch (err: any) {
            setStatusBanner({ type: 'error', text: `خطا در ذخیره تنظیمات بکاپ: ${err?.message || 'خطای شبکه'}` });
        } finally {
            setSavingSettings(false);
        }
    };

    const fetchAutoBackups = async () => {
        setLoadingBackups(true);
        try {
            const data = await apiCall<any[]>('/backups/list');
            setAutoBackups(data || []);
        } catch (e) {
            console.error('Failed to load backups', e);
        } finally {
            setLoadingBackups(false);
        }
    };

    const getLocalJSON = (key: string, defaultVal: any = []) => {
        try {
            const item = localStorage.getItem(key);
            return item ? JSON.parse(item) : defaultVal;
        } catch (e) { return defaultVal; }
    };

    const downloadBlob = (blob: Blob, filename: string) => {
        saveBlobAndOpenFile(blob, filename);
    };

    const handleDownloadBackup = async () => {
        setDownloading(true);
        setMessage('');

        try {
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), 60000);

            const token = getAuthToken();
            const response = await fetch(`${getApiBaseUrl()}/full-backup`, {
                headers: token ? { Authorization: `Bearer ${token}` } : {},
                signal: controller.signal
            });
            clearTimeout(timeoutId);

            if (!response.ok) throw new Error(`Server Download Failed (${response.status})`);

            const blob = await response.blob();
            const dateStr = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
            await saveBlobAndOpenFile(blob, `Smart_Management_Backup_${dateStr}.zip`);
        } catch (e) {
            console.warn('Server unreachable or timeout, switching to Offline Mode...', e);
            try {
                let offlineData: any = {};
                try {
                    const [secLogs, delays, incidents, permits] = await Promise.all([
                        apiCall('/security/logs').catch(() => []),
                        apiCall('/security/delays').catch(() => []),
                        apiCall('/security/incidents').catch(() => []),
                        apiCall('/exit-permits').catch(() => [])
                    ]);
                    offlineData.securityLogs = secLogs;
                    offlineData.personnelDelays = delays;
                    offlineData.securityIncidents = incidents;
                    offlineData.exitPermits = permits;
                } catch {}

                const localData = {
                    settings: getLocalJSON(LS_KEYS.SETTINGS, {}),
                    users: getLocalJSON(LS_KEYS.USERS, []),
                    orders: getLocalJSON(LS_KEYS.ORDERS, []),
                    warehouseItems: getLocalJSON(LS_KEYS.WH_ITEMS, []),
                    warehouseTransactions: getLocalJSON(LS_KEYS.WH_TX, []),
                    tradeRecords: getLocalJSON(LS_KEYS.TRADE, []),
                    messages: getLocalJSON(LS_KEYS.CHAT, []),
                    groups: getLocalJSON(LS_KEYS.GROUPS, []),
                    tasks: getLocalJSON(LS_KEYS.TASKS, []),
                    exitPermits: offlineData.exitPermits || [],
                    securityLogs: offlineData.securityLogs || [],
                    personnelDelays: offlineData.personnelDelays || [],
                    securityIncidents: offlineData.securityIncidents || [],
                    meta: {
                        source: 'offline_browser_cache',
                        date: new Date().toISOString(),
                        note: 'Offline Mode - JSON Data Only (No Files)'
                    }
                };

                const jsonStr = JSON.stringify(localData, null, 2);
                const blob = new Blob([jsonStr], { type: 'application/json' });
                const dateStr = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
                downloadBlob(blob, `Offline_Cache_Backup_${dateStr}.json`);
                alert('ارتباط با سرور برای دانلود ZIP برقرار نشد. فایل پشتیبان JSON (داده‌های متنی) ذخیره شد.');
            } catch {
                alert('خطا در ایجاد بکاپ آفلاین.');
            }
        } finally {
            setDownloading(false);
        }
    };

    const handleDownloadSqlBackup = async () => {
        setDownloadingSql(true);
        setStatusBanner(null);
        try {
            const token = getAuthToken();
            const response = await fetch(`${getApiBaseUrl()}/full-backup?format=sql`, {
                headers: token ? { Authorization: `Bearer ${token}` } : {}
            });
            if (!response.ok) throw new Error(`Server Download Failed (${response.status})`);
            const blob = await response.blob();
            const dateStr = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
            await saveBlobAndOpenFile(blob, `Smart_Management_Postgres_${dateStr}.sql`);
            setStatusBanner({
                type: 'success',
                text: 'فایل اسکریپت PostgreSQL بخش «مدیریت هوشمند» (جدا از حسابداری شرکت‌ها) با موفقیت دانلود شد.'
            });
        } catch (err: any) {
            setStatusBanner({
                type: 'error',
                text: 'خطا در دریافت فایل SQL از سرور: ' + (err?.message || 'خطای شبکه')
            });
        } finally {
            setDownloadingSql(false);
        }
    };

    const handleRestoreClick = () => {
        if (confirm('هشدار بازگردانی بخش مدیریت هوشمند:\n\nاین عملیات صرفاً داده‌های بخش مدیریت هوشمند (کارتابل، حواله‌ها، چک صیادی، بازرگانی، انبار، گفتگو، کاربران و تنظیمات) را جایگزین می‌کند و پیش از اجرا یک بکاپ ایمنی خودکار می‌گیرد.\n\nنکته مهم: اطلاعات «حسابداری شرکت‌ها» و «پوشه آپلودها» (در حالت انتخابی جدا) دست‌نخورده باقی می‌مانند.')) {
            fileInputRef.current?.click();
        }
    };

    const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;

        setRestoring(true);
        setMessage('');
        setStatusBanner(null);

        const reader = new FileReader();
        reader.onload = async (ev) => {
            const base64 = ev.target?.result as string;
            try {
                const response = await apiCall<{ success: boolean; mode?: string; recordCounts?: Record<string, number>; pgVerifiedCounts?: { users?: number; orders?: number; items?: number; kv?: number } | null; storageEngine?: string; message?: string; error?: string }>('/emergency-restore', 'POST', { fileData: base64 });
                if (response.success) {
                    try {
                        Object.values(LS_KEYS).forEach((k) => {
                            try { localStorage.removeItem(k); } catch {}
                        });
                    } catch {}
                    const modeMsg = response.mode === 'zip' ? '(کامل به همراه فایل‌ها)' : '(دیتابیس PostgreSQL)';
                    const rc = response.recordCounts || {};
                    const pgv = response.pgVerifiedCounts;
                    const countsMsg = pgv
                        ? `\nتأیید‌شده در PostgreSQL: ${pgv.orders ?? 0} دستور پرداخت | ${pgv.users ?? 0} کاربر | ${pgv.items ?? 0} رکورد`
                        : (rc.orders !== undefined || rc.users !== undefined)
                            ? `\nتعداد بازیابی‌شده: ${rc.orders ?? 0} دستور پرداخت | ${rc.users ?? 0} کاربر | موتور: ${response.storageEngine || '-'}`
                            : '';
                    alert(`بازگردانی مجزای مدیریت هوشمند ${modeMsg} با موفقیت انجام شد.${countsMsg}\nاطلاعات حسابداری شرکت‌ها کاملاً دست‌نخورده باقی ماند.\nسیستم جهت اعمال تغییرات رفرش می‌شود.`);
                    window.location.reload();
                } else {
                    throw new Error(response.error || 'Restore failed on server');
                }
            } catch (error: any) {
                setMessage('خطا در بازگردانی: ' + (error?.message || 'فایل نامعتبر است.'));
                setRestoring(false);
            }
        };
        reader.readAsDataURL(file);
        e.target.value = '';
    };

    const handleDownloadAutoBackup = async (filename: string) => {
        const apiPath = `/api/backups/download/${encodeURIComponent(filename)}`;
        const url = resolveImageUrl(apiPath);
        await downloadAndOpenFile(url, filename);
    };

    const handleOptimizeDatabase = async () => {
        if (!confirm('عملیات سبک‌سازی دیتابیس:\n\nآیا مایل به اسکن و فشرده‌سازی هوشمند پیوست‌های قدیمی هستید؟\nهیچ سندی حذف نخواهد شد، فقط تصاویر خام به JPEG فشرده تبدیل می‌شوند.')) {
            return;
        }

        setOptimizing(true);
        setOptStatus('در حال دریافت اطلاعات حواله‌های خروج از سرور...');
        setOptProgress({ current: 0, total: 0, savedBytes: 0, originalBytes: 0, updatedCount: 0 });

        try {
            const permits = await apiCall<any[]>('/exit-permits');
            if (!permits || permits.length === 0) {
                alert('هیچ برگه خروجی جهت بهینه‌سازی پیدا نشد.');
                setOptimizing(false);
                return;
            }

            setOptProgress(prev => ({ ...prev, total: permits.length }));
            let totalSaved = 0;
            let totalOriginal = 0;
            let updatedCount = 0;

            const compressFn = (base64Str: string, maxDim: number = 1200, quality: number = 0.7): Promise<string> => {
                return new Promise((resolve) => {
                    const img = new Image();
                    img.src = base64Str;
                    img.onload = () => {
                        let width = img.width;
                        let height = img.height;
                        if (width > maxDim || height > maxDim) {
                            if (width > height) {
                                height = Math.round((height * maxDim) / width);
                                width = maxDim;
                            } else {
                                width = Math.round((width * maxDim) / height);
                                height = maxDim;
                            }
                        }
                        const canvas = document.createElement('canvas');
                        canvas.width = width;
                        canvas.height = height;
                        const ctx = canvas.getContext('2d');
                        if (ctx) {
                            ctx.fillStyle = '#ffffff';
                            ctx.fillRect(0, 0, width, height);
                            ctx.drawImage(img, 0, 0, width, height);
                            resolve(canvas.toDataURL('image/jpeg', quality));
                        } else {
                            resolve(base64Str);
                        }
                    };
                    img.onerror = () => resolve(base64Str);
                });
            };

            for (let i = 0; i < permits.length; i++) {
                const permit = permits[i];
                let permitChanged = false;
                const updatedAttachments = [];

                setOptStatus(`در حال پایش و بهینه‌سازی برگه شماره ${permit.permitNumber || i + 1}...`);
                setOptProgress(prev => ({ ...prev, current: i + 1 }));

                if (permit.attachments && permit.attachments.length > 0) {
                    for (const att of permit.attachments) {
                        const isBase64Image = att.data && att.data.startsWith('data:image/');
                        const originalLength = att.data ? att.data.length : 0;

                        if (isBase64Image && originalLength > 150000) {
                            try {
                                const compressedData = await compressFn(att.data);
                                const newLength = compressedData.length;

                                if (newLength < originalLength) {
                                    totalOriginal += originalLength;
                                    totalSaved += (originalLength - newLength);
                                    const newName = att.fileName.replace(/\.[^/.]+$/, '') + '.jpg';
                                    updatedAttachments.push({
                                        fileName: newName,
                                        data: compressedData
                                    });
                                    permitChanged = true;
                                } else {
                                    updatedAttachments.push(att);
                                }
                            } catch {
                                updatedAttachments.push(att);
                            }
                        } else {
                            updatedAttachments.push(att);
                        }
                    }
                }

                if (permitChanged) {
                    updatedCount++;
                    setOptProgress(prev => ({
                        ...prev,
                        updatedCount,
                        originalBytes: totalOriginal,
                        savedBytes: totalSaved
                    }));

                    await apiCall(`/exit-permits/${permit.id}`, 'PUT', {
                        ...permit,
                        attachments: updatedAttachments
                    });
                }
            }

            const savedMb = (totalSaved / 1024 / 1024 * 0.75).toFixed(1);
            if (updatedCount > 0) {
                alert(`بهینه‌سازی پایان یافت! ${updatedCount} برگه خروج فشرده‌سازی شدند (~${savedMb} MB آزاد شد).`);
            } else {
                alert('تمامی پیوست‌ها از قبل فشرده و سبک بوده‌اند.');
            }
        } catch (err: any) {
            alert('خطا در اجرای بهینه‌سازی دیتابیس: ' + err.message);
        } finally {
            setOptimizing(false);
            setOptStatus('');
        }
    };

    const isPgActive = coreDbHealth?.storageEngine === 'postgresql' || coreDbHealth?.smartManagement?.connected;
    const smartStats = coreDbHealth?.smartManagement || {};
    const erpStats = coreDbHealth?.companyAccounting || {};

    return (
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm p-4 sm:p-6 mb-6 space-y-5" dir="rtl">
            {/* Header & 3-Way Isolation Subtitle */}
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
                <div className="space-y-1">
                    <h3 className="font-black text-slate-900 dark:text-white flex items-center gap-2 text-base sm:text-lg">
                        <Database size={22} className="text-blue-600 shrink-0" />
                        <span>مرکز بکاپ‌گیری و بازگردانی ۳گانه تفکیک‌شده</span>
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                        بکاپ و بازیابی هر بخش کاملاً مستقل است تا بازگردانی یک بخش، هیچ تغییری در دو بخش دیگر ایجاد نکند.
                    </p>
                </div>

                {/* 3 Independent Segmented Tabs */}
                <div className="grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 shrink-0">
                    <button
                        type="button"
                        onClick={() => setActiveTab('smart')}
                        className={`min-h-[44px] px-3 py-2 rounded-lg text-xs font-black flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                            activeTab === 'smart'
                                ? 'bg-slate-900 text-white dark:bg-blue-600'
                                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                        }`}
                    >
                        <Server size={15} />
                        <span>۱. مدیریت هوشمند</span>
                    </button>
                    <button
                        type="button"
                        onClick={() => setActiveTab('accounting')}
                        className={`min-h-[44px] px-3 py-2 rounded-lg text-xs font-black flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                            activeTab === 'accounting'
                                ? 'bg-slate-900 text-white dark:bg-indigo-600'
                                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                        }`}
                    >
                        <Building2 size={15} />
                        <span>۲. حسابداری شرکت‌ها</span>
                    </button>
                    <button
                        type="button"
                        onClick={() => setActiveTab('uploads')}
                        className={`min-h-[44px] px-3 py-2 rounded-lg text-xs font-black flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                            activeTab === 'uploads'
                                ? 'bg-slate-900 text-white dark:bg-emerald-600'
                                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                        }`}
                    >
                        <FolderUp size={15} />
                        <span>۳. پوشه آپلودها</span>
                    </button>
                </div>
            </div>

            {/* ================================================================= */}
            {/* TAB 1: SMART MANAGEMENT (مدیریت هوشمند)                           */}
            {/* ================================================================= */}
            {activeTab === 'smart' && (
                <div className="space-y-5 animate-fade-in">
                    <div className="flex justify-end">
                        <button
                            type="button"
                            onClick={fetchCoreDbHealth}
                            disabled={loadingHealth}
                            className="min-h-[40px] px-3.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors"
                        >
                            <RefreshCw size={14} className={loadingHealth ? 'animate-spin' : ''} />
                            <span>بروزرسانی وضعیت سرور</span>
                        </button>
                    </div>

                    {/* PostgreSQL Engine Status Card */}
                    <div
                        className={`rounded-xl p-4 border ${
                            isPgActive
                                ? 'bg-emerald-50/70 dark:bg-emerald-950/20 border-emerald-200 dark:border-emerald-800/70'
                                : 'bg-amber-50/70 dark:bg-amber-950/20 border-amber-200 dark:border-amber-800/70'
                        }`}
                    >
                        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                            <div className="flex items-start gap-3">
                                <div className={`p-2.5 rounded-lg shrink-0 ${isPgActive ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/50 dark:text-emerald-300' : 'bg-amber-100 text-amber-700'}`}>
                                    <Server size={20} />
                                </div>
                                <div className="space-y-1">
                                    <div className="flex flex-wrap items-center gap-2">
                                        <span className="text-xs sm:text-sm font-black text-slate-800 dark:text-white">
                                            موتور ذخیره‌سازی بخش «مدیریت هوشمند»:
                                        </span>
                                        <span className={`px-2 py-0.5 rounded text-[11px] font-black ${isPgActive ? 'bg-emerald-600 text-white' : 'bg-amber-600 text-white'}`}>
                                            {isPgActive ? 'PostgreSQL فعال' : 'حالت پشتیبان JSON'}
                                        </span>
                                    </div>
                                    <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
                                        {isPgActive
                                            ? `تمامی داده‌های مدیریت هوشمند در جداول اختصاصی smart_* روی سرور PostgreSQL (${smartStats.database || 'دیتابیس مرکزی'}) ذخیره می‌شوند.`
                                            : (smartStats.lastError ? `اتصال PostgreSQL برقرار نیست: ${smartStats.lastError}` : 'در حال استفاده از ذخیره محلی تا زمان اتصال PostgreSQL.')}
                                    </p>
                                </div>
                            </div>

                            {isPgActive && (
                                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 shrink-0 tabular-nums">
                                    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg px-3 py-2 text-center">
                                        <div className="text-[10px] text-slate-500">جداول هوشمند</div>
                                        <div className="text-xs font-black text-slate-800 dark:text-white font-mono">{smartStats.smartTablesCount || 4}</div>
                                    </div>
                                    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg px-3 py-2 text-center">
                                        <div className="text-[10px] text-slate-500">کل رکوردها</div>
                                        <div className="text-xs font-black text-emerald-700 dark:text-emerald-300 font-mono">{(smartStats.collectionItemsCount || 0).toLocaleString()}</div>
                                    </div>
                                    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg px-3 py-2 text-center">
                                        <div className="text-[10px] text-slate-500">حجم دیتابیس</div>
                                        <div className="text-xs font-black text-slate-800 dark:text-white font-mono">
                                            {smartStats.databaseSizeBytes ? `${(smartStats.databaseSizeBytes / (1024 * 1024)).toFixed(1)} MB` : '—'}
                                        </div>
                                    </div>
                                    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg px-3 py-2 text-center">
                                        <div className="text-[10px] text-slate-500">جداول حسابداری</div>
                                        <div className="text-xs font-black text-indigo-700 dark:text-indigo-300 font-mono">{erpStats.tablesCount || 25} (مجزا)</div>
                                    </div>
                                </div>
                            )}
                        </div>

                        <div className="mt-3 pt-3 border-t border-slate-200/70 dark:border-slate-800 grid grid-cols-1 md:grid-cols-2 gap-2.5 text-[11px]">
                            <div className="flex items-start gap-2 bg-white/80 dark:bg-slate-900/60 rounded-lg p-2.5 border border-slate-200/70 dark:border-slate-800">
                                <Lock size={15} className="text-blue-600 shrink-0 mt-0.5" />
                                <span className="text-slate-700 dark:text-slate-200 leading-relaxed">
                                    <strong>امنیت لایه API:</strong> کلاینت‌ها فقط از طریق توکن امضاشده و API سرور به داده‌ها دسترسی دارند.
                                </span>
                            </div>
                            <div className="flex items-start gap-2 bg-white/80 dark:bg-slate-900/60 rounded-lg p-2.5 border border-slate-200/70 dark:border-slate-800">
                                <ShieldCheck size={15} className="text-emerald-600 shrink-0 mt-0.5" />
                                <span className="text-slate-700 dark:text-slate-200 leading-relaxed">
                                    <strong>تفکیک ۳گانه بکاپ:</strong> بکاپ این بخش روی حسابداری شرکت‌ها و آرشیو مستقل <span dir="ltr" className="font-mono">uploads/</span> بازنویسی انجام نمی‌دهد.
                                </span>
                            </div>
                        </div>
                    </div>

                    {statusBanner && (
                        <div className={`p-3 rounded-lg border text-xs font-bold ${
                            statusBanner.type === 'success'
                                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                                : statusBanner.type === 'error'
                                ? 'bg-rose-50 border-rose-200 text-rose-800'
                                : 'bg-blue-50 border-blue-200 text-blue-800'
                        }`}>
                            {statusBanner.text}
                        </div>
                    )}

                    {/* Auto-Backup Configuration */}
                    <div className="bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-700 rounded-xl p-4">
                        <div className="flex items-start gap-3 mb-3">
                            <div className="bg-emerald-100 dark:bg-emerald-900/40 p-2 rounded-lg text-emerald-700 dark:text-emerald-300 shrink-0">
                                <Clock size={18} />
                            </div>
                            <div className="flex-1">
                                <div className="flex justify-between items-center mb-2">
                                    <span className="text-sm font-bold text-slate-900 dark:text-white block">پشتیبان‌گیری خودکار</span>
                                    <button type="button" onClick={saveBackupSettings} disabled={savingSettings} className="min-h-[38px] bg-emerald-600 text-white text-xs font-bold px-3.5 py-1.5 rounded-lg hover:bg-emerald-700 flex items-center gap-1.5 cursor-pointer disabled:opacity-50">
                                        {savingSettings ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />} ذخیره تنظیمات
                                    </button>
                                </div>
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-3">
                                    <div className="bg-white dark:bg-slate-900 p-2.5 rounded-lg border border-slate-200 dark:border-slate-700">
                                        <label className="text-[11px] text-slate-500 block mb-1">بازه زمانی (ساعت)</label>
                                        <select
                                            value={backupInterval}
                                            onChange={e => {
                                                const val = Number(e.target.value);
                                                setBackupInterval(val);
                                                syncToParent({ backupIntervalHours: val });
                                            }}
                                            className="w-full text-xs font-bold text-slate-800 dark:text-white bg-transparent min-h-[36px]"
                                        >
                                            {[1, 2, 3, 6, 12, 24, 48].map(h => <option key={h} value={h}>{h} ساعت</option>)}
                                        </select>
                                    </div>
                                    <div className="bg-white dark:bg-slate-900 p-2.5 rounded-lg border border-slate-200 dark:border-slate-700">
                                        <label className="text-[11px] text-slate-500 block mb-1">نوع بکاپ زمان‌بندی‌شده</label>
                                        <select
                                            value={backupMode}
                                            onChange={e => {
                                                const val = e.target.value as 'full' | 'db-only';
                                                setBackupMode(val);
                                                syncToParent({ backupMode: val });
                                            }}
                                            className="w-full text-xs font-bold text-slate-800 dark:text-white bg-transparent min-h-[36px]"
                                        >
                                            <option value="full">کامل (دیتابیس + فایل‌ها)</option>
                                            <option value="db-only">فقط دیتابیس (سریع‌تر)</option>
                                        </select>
                                    </div>
                                </div>

                                <div className="pt-3 border-t border-slate-200 dark:border-slate-700">
                                    <label className="flex items-center gap-2 cursor-pointer select-none mb-3">
                                        <input
                                            type="checkbox"
                                            checked={backupBotSendEnabled}
                                            onChange={e => {
                                                const checked = e.target.checked;
                                                setBackupBotSendEnabled(checked);
                                                syncToParent({ backupBotSendEnabled: checked });
                                            }}
                                            className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 w-4 h-4"
                                        />
                                        <span className="text-xs font-bold text-slate-800 dark:text-slate-100">ارسال خودکار فایل بکاپ به ربات‌های بله و تلگرام برای ادمین</span>
                                    </label>

                                    {backupBotSendEnabled && (
                                        <div className="space-y-3 mb-2">
                                            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                                                {[
                                                    { label: 'شناسه چت تلگرام ادمین اول', val: backupAdminTelegramChatId, set: setBackupAdminTelegramChatId, key: 'backupAdminTelegramChatId', ph: '12345678' },
                                                    { label: 'شناسه چت تلگرام ادمین دوم', val: backupAdminTelegramChatId2, set: setBackupAdminTelegramChatId2, key: 'backupAdminTelegramChatId2', ph: 'اختیاری' },
                                                    { label: 'شناسه چت تلگرام ادمین سوم', val: backupAdminTelegramChatId3, set: setBackupAdminTelegramChatId3, key: 'backupAdminTelegramChatId3', ph: 'اختیاری' },
                                                    { label: 'شناسه چت بله ادمین اول', val: backupAdminBaleChatId, set: setBackupAdminBaleChatId, key: 'backupAdminBaleChatId', ph: '1065384434' },
                                                    { label: 'شناسه چت بله ادمین دوم', val: backupAdminBaleChatId2, set: setBackupAdminBaleChatId2, key: 'backupAdminBaleChatId2', ph: 'اختیاری' },
                                                    { label: 'شناسه چت بله ادمین سوم', val: backupAdminBaleChatId3, set: setBackupAdminBaleChatId3, key: 'backupAdminBaleChatId3', ph: 'اختیاری' }
                                                ].map(f => (
                                                    <div key={f.key} className="bg-white dark:bg-slate-900 p-2.5 rounded-lg border border-slate-200 dark:border-slate-700">
                                                        <label className="text-[10px] font-bold text-slate-500 block mb-1">{f.label}</label>
                                                        <input
                                                            type="text"
                                                            dir="ltr"
                                                            placeholder={f.ph}
                                                            value={f.val}
                                                            onChange={e => {
                                                                const v = e.target.value;
                                                                f.set(v);
                                                                syncToParent({ [f.key]: v } as any);
                                                            }}
                                                            className="w-full min-h-[38px] text-xs font-mono font-bold bg-transparent border-0 border-b border-slate-300 dark:border-slate-700 focus:border-blue-600 focus:ring-0 p-1 text-slate-900 dark:text-white"
                                                        />
                                                    </div>
                                                ))}
                                            </div>
                                        </div>
                                    )}
                                </div>
                            </div>
                        </div>

                        <div className="bg-white dark:bg-slate-900 rounded-lg border border-slate-200 dark:border-slate-700 overflow-hidden mt-3">
                            <div className="p-2.5 bg-slate-100 dark:bg-slate-800 flex justify-between items-center">
                                <span className="text-xs font-bold text-slate-800 dark:text-white flex items-center gap-1.5">
                                    <FolderOpen size={14} /> آرشیو بکاپ‌های خودکار
                                </span>
                                <button type="button" onClick={fetchAutoBackups} className="text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700 p-1 rounded cursor-pointer">
                                    <RefreshCw size={14} className={loadingBackups ? 'animate-spin' : ''} />
                                </button>
                            </div>
                            <div className="max-h-36 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                                {loadingBackups ? (
                                    <div className="p-4 text-center text-xs text-slate-400">در حال بارگذاری...</div>
                                ) : autoBackups.length === 0 ? (
                                    <div className="p-4 text-center text-xs text-slate-400">هیچ بکاپ خودکاری یافت نشد.</div>
                                ) : (
                                    autoBackups.map((backup, idx) => (
                                        <div key={idx} className="flex justify-between items-center p-2.5 text-xs hover:bg-slate-50 dark:hover:bg-slate-800/50 text-slate-800 dark:text-slate-200">
                                            <div className="flex flex-col">
                                                <span className="font-bold font-mono">{backup.name}</span>
                                                <span className="text-[10px] text-slate-400 tabular-nums">{new Date(backup.date).toLocaleString('fa-IR')} — {formatBytes(backup.size)}</span>
                                            </div>
                                            <button type="button" onClick={() => handleDownloadAutoBackup(backup.name)} className="text-blue-600 hover:underline font-bold px-2 py-1 cursor-pointer">
                                                دانلود
                                            </button>
                                        </div>
                                    ))
                                )}
                            </div>
                        </div>
                    </div>

                    {/* Smart Download & Restore Grid */}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                        <div className="space-y-3">
                            <h4 className="text-sm font-bold text-slate-800 dark:text-slate-100">تهیه نسخه پشتیبان مجزای «مدیریت هوشمند»</h4>
                            <button
                                type="button"
                                onClick={handleDownloadBackup}
                                disabled={downloading}
                                className="w-full min-h-[48px] flex items-center justify-between bg-blue-50 hover:bg-blue-100 dark:bg-blue-950/30 dark:hover:bg-blue-950/50 text-blue-900 dark:text-blue-200 px-4 py-3 rounded-xl text-xs sm:text-sm font-bold transition-colors border border-blue-200 dark:border-blue-800 cursor-pointer disabled:opacity-50"
                            >
                                <span className="flex items-center gap-2">
                                    {downloading ? <Loader2 size={18} className="animate-spin" /> : <DownloadCloud size={18} />}
                                    دانلود بکاپ فشرده مدیریت هوشمند (ZIP)
                                </span>
                                <span className="text-[10px] bg-white dark:bg-slate-900 px-2 py-1 rounded border border-blue-200 dark:border-blue-800 font-mono shrink-0 flex items-center gap-1">
                                    <FileArchive size={12} /> ZIP
                                </span>
                            </button>

                            <button
                                type="button"
                                onClick={handleDownloadSqlBackup}
                                disabled={downloadingSql}
                                className="w-full min-h-[46px] flex items-center justify-between bg-slate-50 hover:bg-slate-100 dark:bg-slate-800/80 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 px-4 py-3 rounded-xl text-xs sm:text-sm font-bold transition-colors border border-slate-200 dark:border-slate-700 cursor-pointer disabled:opacity-50"
                            >
                                <span className="flex items-center gap-2">
                                    {downloadingSql ? <Loader2 size={18} className="animate-spin" /> : <FileCode size={18} className="text-indigo-600" />}
                                    دانلود اسکریپت خالص PostgreSQL (.SQL)
                                </span>
                                <span className="text-[10px] bg-indigo-50 text-indigo-700 px-2 py-1 rounded border border-indigo-200 font-mono shrink-0">.SQL</span>
                            </button>

                            <button
                                type="button"
                                onClick={() => handleSendToBots('db')}
                                disabled={sendingToBots}
                                className="w-full min-h-[48px] flex items-center justify-between bg-slate-900 hover:bg-slate-800 dark:bg-indigo-600 dark:hover:bg-indigo-700 text-white px-4 py-3 rounded-xl text-xs sm:text-sm font-bold transition-colors cursor-pointer disabled:opacity-50"
                            >
                                <span className="flex items-center gap-2">
                                    {sendingToBots ? <Loader2 size={18} className="animate-spin" /> : <Send size={18} />}
                                    ارسال دیتابیس مدیریت هوشمند به ربات‌ها
                                </span>
                                <span className="text-[10px] bg-white/15 px-2 py-1 rounded font-mono shrink-0">DB BOT</span>
                            </button>

                            <div className="text-[11px] text-slate-500 leading-relaxed bg-slate-50 dark:bg-slate-800/40 p-3 rounded-lg border border-slate-200 dark:border-slate-800">
                                <div className="flex items-center gap-1.5 font-bold text-slate-700 dark:text-slate-200 mb-1">
                                    <FileJson size={13} /> تفکیک داده‌های بکاپ:
                                </div>
                                برای بکاپ/بازگردانی اختصاصی شرکت‌های حسابداری به تب <strong>«۲. حسابداری شرکت‌ها»</strong> و برای پوشه فایل‌ها به تب <strong>«۳. پوشه آپلودها»</strong> بروید.
                            </div>
                        </div>

                        <div className="border-r-0 md:border-r border-slate-200 dark:border-slate-800 md:pr-5">
                            <h4 className="text-sm font-bold text-slate-800 dark:text-slate-100 mb-2">بازیابی مجزای مدیریت هوشمند</h4>
                            <input type="file" ref={fileInputRef} className="hidden" onChange={handleFileChange} accept=".json,.txt,.zip,.sql,.gz,.dlk" />

                            <button
                                type="button"
                                onClick={handleRestoreClick}
                                disabled={restoring}
                                className="w-full min-h-[168px] flex flex-col items-center justify-center gap-3 bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/20 dark:hover:bg-amber-950/40 text-amber-900 dark:text-amber-200 border-2 border-dashed border-amber-300 dark:border-amber-700 px-4 py-4 rounded-xl text-sm font-bold transition-colors disabled:opacity-50 cursor-pointer"
                            >
                                {restoring ? <Loader2 size={34} className="animate-spin" /> : <UploadCloud size={34} />}
                                <span>{restoring ? 'در حال بازگردانی روی PostgreSQL...' : 'انتخاب فایل بکاپ مدیریت هوشمند (ZIP / SQL / JSON)'}</span>
                                {!restoring && (
                                    <span className="text-[11px] opacity-80 font-normal bg-white/80 dark:bg-slate-900/70 px-3 py-1 rounded">
                                        بکاپ ایمنی خودکار پیش از بازگردانی • بدون تغییر در حسابداری شرکت‌ها
                                    </span>
                                )}
                            </button>

                            {message && (
                                <div className="mt-2 text-xs text-rose-700 bg-rose-50 p-2.5 rounded-lg text-center font-bold border border-rose-200">
                                    {message}
                                </div>
                            )}
                        </div>
                    </div>

                    {/* Database Optimization Tool */}
                    <div className="pt-5 border-t border-slate-200 dark:border-slate-800">
                        <h4 className="text-sm font-bold text-slate-800 dark:text-slate-100 mb-3 flex items-center gap-1.5">
                            <Zap size={16} className="text-amber-500" />
                            <span>سبک‌سازی و بهینه‌سازی حجم دیتابیس (فشرده‌ساز پیوست‌ها)</span>
                        </h4>

                        <div className="bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-700 rounded-xl p-4 flex flex-col md:flex-row items-center justify-between gap-4">
                            <div className="space-y-1 text-right flex-1">
                                <span className="text-xs font-bold text-slate-800 dark:text-white block">فشرده‌سازی خودکار تصاویر حواله‌های خروج و پیوست‌ها</span>
                                <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                                    تصاویر حجیم ذخیره‌شده درون اسناد را بدون حذف هیچ مدرکی به JPEG بهینه تبدیل می‌کند تا سرعت سرور و سبک‌بودن بکاپ حفظ شود.
                                </p>
                            </div>

                            <button
                                type="button"
                                onClick={handleOptimizeDatabase}
                                disabled={optimizing}
                                className="min-h-[44px] bg-amber-600 hover:bg-amber-700 text-white px-5 py-2.5 rounded-lg text-xs font-black transition-colors flex items-center gap-2 shrink-0 disabled:opacity-50 cursor-pointer"
                            >
                                {optimizing ? <Loader2 size={16} className="animate-spin" /> : <Zap size={16} />}
                                {optimizing ? 'در حال بهینه‌سازی...' : 'بهینه‌سازی و سبک‌سازی دیتابیس'}
                            </button>
                        </div>

                        {optimizing && (
                            <div className="mt-3 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl p-4 space-y-2 tabular-nums">
                                <div className="flex justify-between items-center text-xs">
                                    <span className="text-slate-500 font-bold">{optStatus}</span>
                                    <span className="text-indigo-600 font-black" dir="ltr">
                                        {optProgress.current} / {optProgress.total} ({Math.round((optProgress.current / (optProgress.total || 1)) * 100)}%)
                                    </span>
                                </div>
                                <div className="w-full bg-slate-100 dark:bg-slate-800 rounded-full h-2 overflow-hidden">
                                    <div className="bg-amber-500 h-2 rounded-full transition-all duration-300" style={{ width: `${(optProgress.current / (optProgress.total || 1)) * 100}%` }} />
                                </div>
                            </div>
                        )}
                    </div>
                </div>
            )}

            {/* ================================================================= */}
            {/* TAB 2: PER-COMPANY ACCOUNTING BACKUP & RESTORE                    */}
            {/* ================================================================= */}
            {activeTab === 'accounting' && (
                <div className="space-y-5 animate-fade-in">
                    <div className="p-4 rounded-xl bg-indigo-50/70 dark:bg-indigo-950/20 border border-indigo-200 dark:border-indigo-800 flex flex-col md:flex-row md:items-center justify-between gap-3">
                        <div className="space-y-1">
                            <div className="text-sm font-black text-indigo-950 dark:text-indigo-100 flex items-center gap-2">
                                <Building2 size={18} className="text-indigo-600" />
                                <span>بکاپ و بازگردانی مجزای حسابداری هر شرکت</span>
                            </div>
                            <p className="text-xs text-indigo-800/80 dark:text-indigo-300/80 leading-relaxed">
                                هر شرکت حسابداری بایگانی اختصاصی خود را دارد. بازگردانی یک شرکت، هیچ اثری روی شرکت‌های دیگر، مدیریت هوشمند یا پوشه آپلودها ندارد.
                            </p>
                        </div>
                        <button
                            type="button"
                            onClick={fetchCompanies}
                            disabled={loadingCompanies}
                            className="min-h-[42px] px-3.5 py-2 rounded-lg bg-white dark:bg-slate-900 border border-indigo-200 dark:border-indigo-800 text-xs font-bold text-indigo-700 dark:text-indigo-300 flex items-center gap-1.5 cursor-pointer shrink-0"
                        >
                            <RefreshCw size={14} className={loadingCompanies ? 'animate-spin' : ''} />
                            <span>بروزرسانی لیست شرکت‌ها</span>
                        </button>
                    </div>

                    {companyStatusBanner && (
                        <div className={`p-3 rounded-lg border text-xs font-bold flex items-center gap-2 ${
                            companyStatusBanner.type === 'success'
                                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                                : companyStatusBanner.type === 'error'
                                ? 'bg-rose-50 border-rose-200 text-rose-800'
                                : 'bg-blue-50 border-blue-200 text-blue-800'
                        }`}>
                            {companyStatusBanner.type === 'success' ? <CheckCircle2 size={16} /> : <AlertTriangle size={16} />}
                            <span>{companyStatusBanner.text}</span>
                        </div>
                    )}

                    {/* Company Selector + Create Snapshot */}
                    <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-end">
                        <div className="lg:col-span-6 space-y-1.5">
                            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300">انتخاب شرکت حسابداری</label>
                            <select
                                value={selectedCompanyId}
                                onChange={e => handleCompanyChange(e.target.value)}
                                className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs sm:text-sm font-bold text-slate-900 dark:text-white"
                            >
                                {companies.length === 0 ? (
                                    <option value="">شرکتی یافت نشد</option>
                                ) : (
                                    companies.map(c => (
                                        <option key={c.id} value={c.id}>
                                            {c.name} {c.code ? `(${c.code})` : ''}
                                        </option>
                                    ))
                                )}
                            </select>
                        </div>

                        <div className="lg:col-span-6 flex flex-wrap items-center gap-2">
                            <button
                                type="button"
                                onClick={handleCreateCompanyBackup}
                                disabled={!selectedCompanyId || creatingCompanyBackup || restoringCompanyBackup}
                                className="min-h-[44px] flex-1 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                            >
                                {creatingCompanyBackup ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />}
                                <span>{creatingCompanyBackup ? 'در حال ساخت اسنپ‌شات...' : 'ایجاد بکاپ فوری همین شرکت'}</span>
                            </button>

                            <input
                                ref={companyRestoreFileRef}
                                type="file"
                                accept=".dlk,.zip,.gz,.json"
                                className="hidden"
                                onChange={handleCompanyFileRestoreChange}
                            />
                            <button
                                type="button"
                                onClick={() => companyRestoreFileRef.current?.click()}
                                disabled={!selectedCompanyId || restoringCompanyBackup}
                                className="min-h-[44px] flex-1 px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-black flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                            >
                                {restoringCompanyBackup ? <Loader2 size={15} className="animate-spin" /> : <UploadCloud size={15} />}
                                <span>{restoringCompanyBackup ? 'در حال بازگردانی...' : 'آپلود و بازگردانی فایل بکاپ شرکت'}</span>
                            </button>
                        </div>
                    </div>

                    <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer select-none">
                        <input
                            type="checkbox"
                            checked={allowCrossCompanyImport}
                            onChange={e => setAllowCrossCompanyImport(e.target.checked)}
                            className="w-4 h-4 accent-indigo-600 rounded"
                        />
                        <span>اجازه بازگردانی بکاپ صادرشده از شرکت دیگر روی شرکت انتخاب‌شده فعلی</span>
                    </label>

                    {/* Snapshots Table */}
                    <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                        <div className="px-4 py-2.5 bg-slate-50 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                            <span className="text-xs font-black text-slate-800 dark:text-white">
                                آرشیو بکاپ‌های اختصاصی شرکت ({companyBackups.length} مورد)
                            </span>
                            <button
                                type="button"
                                onClick={() => selectedCompanyId && fetchCompanyBackups(selectedCompanyId)}
                                className="text-xs font-bold text-indigo-600 dark:text-indigo-400 flex items-center gap-1 cursor-pointer"
                            >
                                <RefreshCw size={13} className={loadingCompanyBackups ? 'animate-spin' : ''} />
                                <span>بروزرسانی</span>
                            </button>
                        </div>

                        {loadingCompanyBackups ? (
                            <div className="p-8 text-center text-xs text-slate-400">در حال بارگذاری لیست بکاپ‌های شرکت...</div>
                        ) : companyBackups.length === 0 ? (
                            <div className="p-8 text-center text-xs text-slate-400">
                                هنوز بکاپ اختصاصی برای این شرکت ذخیره نشده است. روی «ایجاد بکاپ فوری همین شرکت» کلیک کنید.
                            </div>
                        ) : (
                            <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-[360px] overflow-y-auto">
                                {companyBackups.map((snap: any) => (
                                    <div key={snap.fileName} className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 hover:bg-slate-50 dark:hover:bg-slate-800/40">
                                        <div className="min-w-0">
                                            <div className="font-mono text-xs font-bold text-slate-900 dark:text-white truncate">{snap.fileName}</div>
                                            <div className="text-[11px] text-slate-500 tabular-nums mt-0.5">
                                                {snap.createdDateJalali || (snap.createdAt ? new Date(snap.createdAt).toLocaleString('fa-IR') : '—')} ·{' '}
                                                {formatBytes(snap.sizeBytes || snap.size || 0)}
                                                {snap.createdBy ? ` · توسط ${snap.createdBy}` : ''}
                                            </div>
                                        </div>
                                        <div className="flex items-center gap-2 shrink-0">
                                            <button
                                                type="button"
                                                onClick={() => handleDownloadCompanySnapshot(snap.fileName)}
                                                className="min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer flex items-center gap-1"
                                            >
                                                <DownloadCloud size={14} />
                                                <span>دانلود</span>
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => handleRestoreCompanySnapshot(snap.fileName)}
                                                disabled={restoringCompanyBackup}
                                                className="min-h-[38px] px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-black cursor-pointer disabled:opacity-50 flex items-center gap-1"
                                            >
                                                <UploadCloud size={14} />
                                                <span>بازگردانی</span>
                                            </button>
                                        </div>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>
                </div>
            )}

            {/* ================================================================= */}
            {/* TAB 3: SEPARATE UPLOADS/ FOLDER BACKUP & RESTORE                  */}
            {/* ================================================================= */}
            {activeTab === 'uploads' && (
                <div className="space-y-5 animate-fade-in">
                    <div className="p-4 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-800 flex flex-col md:flex-row md:items-center justify-between gap-3">
                        <div className="space-y-1">
                            <div className="text-sm font-black text-emerald-950 dark:text-emerald-100 flex items-center gap-2">
                                <FolderUp size={18} className="text-emerald-600" />
                                <span>مدیریت مستقل پوشه آپلودها (uploads/) — خارج از بکاپ دیتابیس</span>
                            </div>
                            <p className="text-xs text-emerald-800/80 dark:text-emerald-300/80 leading-relaxed">
                                تصاویر کالاها، اسکن چک‌ها، حواله‌ها، فایل‌های گفتگو و آرشیو مستندات در پوشه uploads نگهداری می‌شوند. دانلود و بازگردانی آن بدون محدودیت حجم و کاملاً مستقل از دیتابیس انجام می‌شود.
                            </p>
                        </div>
                        <button
                            type="button"
                            onClick={fetchUploadsStats}
                            disabled={loadingUploadsStats}
                            className="min-h-[42px] px-3.5 py-2 rounded-lg bg-white dark:bg-slate-900 border border-emerald-200 dark:border-emerald-800 text-xs font-bold text-emerald-700 dark:text-emerald-300 flex items-center gap-1.5 cursor-pointer shrink-0"
                        >
                            <RefreshCw size={14} className={loadingUploadsStats ? 'animate-spin' : ''} />
                            <span>بروزرسانی آمار</span>
                        </button>
                    </div>

                    {uploadsBanner && (
                        <div className={`p-3 rounded-lg border text-xs font-bold flex items-center gap-2 ${
                            uploadsBanner.type === 'success'
                                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                                : uploadsBanner.type === 'error'
                                ? 'bg-rose-50 border-rose-200 text-rose-800'
                                : 'bg-blue-50 border-blue-200 text-blue-800'
                        }`}>
                            {uploadsBanner.type === 'success' ? <CheckCircle2 size={16} /> : <AlertTriangle size={16} />}
                            <span>{uploadsBanner.text}</span>
                        </div>
                    )}

                    {/* Uploads Stats Summary */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 tabular-nums">
                        <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800">
                            <div className="text-[11px] text-slate-500">تعداد کل فایل‌ها</div>
                            <div className="text-lg font-black font-mono text-slate-900 dark:text-white mt-0.5">
                                {Number(uploadsStats?.totalFiles || 0).toLocaleString()}
                            </div>
                        </div>
                        <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800">
                            <div className="text-[11px] text-slate-500">حجم کل پوشه uploads</div>
                            <div className="text-lg font-black font-mono text-emerald-700 dark:text-emerald-400 mt-0.5" dir="ltr">
                                {formatBytes(uploadsStats?.totalBytes || 0)}
                            </div>
                        </div>
                        <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800 col-span-2">
                            <div className="text-[11px] text-slate-500 mb-1">تفکیک پوشه‌های فرعی</div>
                            <div className="flex flex-wrap gap-2 text-[11px] font-mono">
                                {(uploadsStats?.categories || []).slice(0, 6).map((cat: any) => (
                                    <span key={cat.name} className="px-2 py-0.5 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200">
                                        {cat.name}: {cat.filesCount} ({formatBytes(cat.bytes)})
                                    </span>
                                ))}
                                {(uploadsStats?.categories || []).length === 0 && <span className="text-slate-400">پوشه خالی است</span>}
                            </div>
                        </div>
                    </div>

                    {/* Actions: Download ZIP vs Restore (ZIP / Folder / Local Windows Folder) */}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                        {/* Download Card */}
                        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-3 bg-slate-50/50 dark:bg-slate-800/20">
                            <h4 className="text-sm font-black text-slate-800 dark:text-white">دانلود بکاپ کامل پوشه uploads</h4>
                            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                                تمام زیرپوشه‌ها و فایل‌های آپلودشده با ساختار دقیق مسیرها به صورت مستقیم (Streaming ZIP) دانلود می‌شوند.
                            </p>
                            <button
                                type="button"
                                onClick={handleDownloadUploadsZip}
                                disabled={downloadingUploadsZip}
                                className="w-full min-h-[48px] px-4 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-black flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                            >
                                {downloadingUploadsZip ? <Loader2 size={18} className="animate-spin" /> : <DownloadCloud size={18} />}
                                <span>{downloadingUploadsZip ? 'در حال بسته‌بندی Streaming ZIP...' : 'دانلود آرشیو کامل پوشه آپلودها (.ZIP)'}</span>
                            </button>
                        </div>

                        {/* Restore Card */}
                        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-3 bg-slate-50/50 dark:bg-slate-800/20">
                            <h4 className="text-sm font-black text-slate-800 dark:text-white">بازگردانی پوشه آپلودها (ZIP یا پوشه کامل)</h4>

                            <div className="grid grid-cols-2 gap-2 text-xs">
                                <button
                                    type="button"
                                    onClick={() => setUploadsRestoreMode('merge')}
                                    className={`min-h-[40px] px-3 py-2 rounded-lg border font-bold cursor-pointer transition-colors ${
                                        uploadsRestoreMode === 'merge'
                                            ? 'bg-emerald-600 text-white border-emerald-600'
                                            : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                                    }`}
                                >
                                    ادغام (حفظ فایل‌های فعلی)
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setUploadsRestoreMode('replace')}
                                    className={`min-h-[40px] px-3 py-2 rounded-lg border font-bold cursor-pointer transition-colors ${
                                        uploadsRestoreMode === 'replace'
                                            ? 'bg-rose-600 text-white border-rose-600'
                                            : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                                    }`}
                                >
                                    جایگزینی کامل (پاکسازی قبلی)
                                </button>
                            </div>

                            <input
                                ref={uploadsZipInputRef}
                                type="file"
                                accept=".zip"
                                className="hidden"
                                onChange={handleUploadsZipFileSelected}
                            />
                            <input
                                ref={uploadsFolderInputRef}
                                type="file"
                                multiple
                                {...({ webkitdirectory: '', directory: '' } as any)}
                                className="hidden"
                                onChange={handleUploadsLocalFolderSelected}
                            />

                            <div className="flex flex-col gap-2">
                                <button
                                    type="button"
                                    onClick={() => uploadsZipInputRef.current?.click()}
                                    disabled={restoringUploads}
                                    className="w-full min-h-[44px] px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-700 text-white text-xs font-black flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                                >
                                    {restoringUploads ? <Loader2 size={16} className="animate-spin" /> : <FileArchive size={16} />}
                                    <span>بازگردانی از فایل آرشیو ZIP آپلودها</span>
                                </button>

                                <button
                                    type="button"
                                    onClick={() => uploadsFolderInputRef.current?.click()}
                                    disabled={restoringUploads}
                                    className="w-full min-h-[44px] px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-white text-xs font-bold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                                >
                                    <FolderOpen size={16} />
                                    <span>انتخاب پوشه محلی uploads جهت آپلود دسته‌ای</span>
                                </button>

                                {isElectronServer && (
                                    <button
                                        type="button"
                                        onClick={handleDirectElectronServerFolderRestore}
                                        disabled={restoringUploads}
                                        className="w-full min-h-[44px] px-4 py-2 rounded-lg bg-teal-600 hover:bg-teal-700 text-white text-xs font-black flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                                    >
                                        <HardDrive size={16} />
                                        <span>انتخاب مستقیم پوشه ویندوزی (بدون آپلود شبکه — ویژه سرور ویندوز)</span>
                                    </button>
                                )}
                            </div>

                            {uploadsRestoreProgress && (
                                <div className="p-2.5 rounded-lg bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800 text-xs font-bold text-blue-800 dark:text-blue-200 flex items-center gap-2">
                                    <Loader2 size={14} className="animate-spin shrink-0" />
                                    <span>{uploadsRestoreProgress}</span>
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default BackupManager;
