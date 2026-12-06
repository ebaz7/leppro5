import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { createPortal } from 'react-dom';
import {
    RefreshCw,
    Search,
    Download,
    FileSpreadsheet,
    Printer,
    Package,
    TrendingUp,
    TrendingDown,
    Filter,
    Check,
    X,
    Bot,
    Clock,
    UserPlus,
    Users,
    AlertTriangle,
    Warehouse,
    ArrowUpDown,
    Send,
    MessageSquare,
    Sparkles
} from 'lucide-react';
import toast from 'react-hot-toast';
import * as XLSX from 'xlsx';
import { apiCall, getAuthToken, getServerHost } from '../services/apiService';
import { getUsers } from '../services/authService';
import { saveBlobAndOpenFile, saveWorkbookAndOpen } from '../services/fileService';
import { User } from '../types';

interface SayanWarehouseOption {
    code: string;
    name: string;
    isDefault?: boolean;
}

interface TurnoverItem {
    warehouseCode: string;
    warehouseName: string;
    itemCode: string;
    itemName: string;
    groupCode: string;
    groupName: string;
    openingQty: number;
    inflowQty: number;
    outflowQty: number;
    netChangeQty: number;
    stockQty: number;
    docsCount: number;
    lastMoveDate: string;
    lastMoveShamsi: string;
}

interface WarehouseSummary {
    warehouseCode: string;
    warehouseName: string;
    activeItemsCount: number;
    positiveItemsCount: number;
    negativeItemsCount: number;
    zeroItemsCount: number;
    totalOpening: number;
    totalInflow: number;
    totalOutflow: number;
    totalNetChange: number;
    totalStock: number;
    positiveStockSum: number;
    negativeStockSum: number;
}

interface TurnoverResponse {
    success: boolean;
    meta: {
        fiscalYear: number;
        dateFromGreg: string | null;
        dateToGreg: string;
        dateFromShamsi: string;
        dateToShamsi: string;
        generatedAtShamsi: string;
        selectedWarehouses: { code: string; name: string }[];
        excludedWarehouses: string[];
    };
    summary: {
        activeItemsCount: number;
        positiveItemsCount: number;
        negativeItemsCount: number;
        zeroItemsCount: number;
        totalOpening: number;
        totalInflow: number;
        totalOutflow: number;
        totalNetChange: number;
        totalStock: number;
        positiveStockSum: number;
        negativeStockSum: number;
    };
    byWarehouse: WarehouseSummary[];
    items: TurnoverItem[];
}

interface DirectPerson {
    id: string;
    name: string;
    userId?: string;
    telegramChatId?: string;
    baleChatId?: string;
    whatsappNumber?: string;
}

const fmtNum = (val: number, maxDec = 1) => {
    const n = Number(val) || 0;
    return n.toLocaleString('fa-IR', { maximumFractionDigits: maxDec });
};

const fmtSigned = (val: number, maxDec = 1) => {
    const n = Number(val) || 0;
    const absStr = Math.abs(n).toLocaleString('fa-IR', { maximumFractionDigits: maxDec });
    if (n > 0.0001) return `+${absStr}`;
    if (n < -0.0001) return `-${absStr}`;
    return '۰';
};

const SayanGoodsTurnoverTab: React.FC<{
    defaultDateFrom?: string;
    defaultDateTo?: string;
}> = ({ defaultDateFrom = '', defaultDateTo = '' }) => {
    const [warehouses, setWarehouses] = useState<SayanWarehouseOption[]>([
        { code: '11', name: 'انبار کارخانه', isDefault: true },
        { code: '12', name: 'انبار تولید', isDefault: true }
    ]);
    const [selectedWarehouses, setSelectedWarehouses] = useState<string[]>(['11', '12']);
    const [dateFrom, setDateFrom] = useState<string>('');
    const [dateTo, setDateTo] = useState<string>(defaultDateTo || '');
    const [searchQuery, setSearchQuery] = useState<string>('');
    const [onlyWithStock, setOnlyWithStock] = useState<boolean>(false);
    const [onlyNegative, setOnlyNegative] = useState<boolean>(false);
    const [sortField, setSortField] = useState<'stockQty' | 'inflowQty' | 'outflowQty' | 'netChangeQty' | 'itemName' | 'warehouseCode'>('stockQty');
    const [sortAsc, setSortAsc] = useState<boolean>(false);

    const [report, setReport] = useState<TurnoverResponse | null>(null);
    const [loading, setLoading] = useState<boolean>(false);
    const [errorMsg, setErrorMsg] = useState<string>('');
    const [exportingPdf, setExportingPdf] = useState<boolean>(false);

    // Quick Bot Auto-Schedule Modal State
    const [isScheduleModalOpen, setIsScheduleModalOpen] = useState<boolean>(false);
    const [systemUsers, setSystemUsers] = useState<User[]>([]);
    const [schedTitle, setSchedTitle] = useState<string>('گزارش مرور گردش کالاهای فعال انبار کارخانه و تولید');
    const [schedTime, setSchedTime] = useState<string>('08:30');
    const [schedPlatforms, setSchedPlatforms] = useState<('telegram' | 'bale' | 'whatsapp')[]>(['bale', 'telegram']);
    const [schedTgGroup, setSchedTgGroup] = useState<string>('');
    const [schedBaleGroup, setSchedBaleGroup] = useState<string>('');
    const [schedWaGroup, setSchedWaGroup] = useState<string>('');
    const [schedPersons, setSchedPersons] = useState<DirectPerson[]>([]);
    const [manualPersonName, setManualPersonName] = useState<string>('');
    const [manualPersonTg, setManualPersonTg] = useState<string>('');
    const [manualPersonBale, setManualPersonBale] = useState<string>('');
    const [manualPersonWa, setManualPersonWa] = useState<string>('');
    const [savingSchedule, setSavingSchedule] = useState<boolean>(false);

    useEffect(() => {
        apiCall('/sayan/goods-turnover/warehouses')
            .then((res: any) => {
                if (res?.warehouses && Array.isArray(res.warehouses) && res.warehouses.length > 0) {
                    setWarehouses(res.warehouses);
                }
            })
            .catch(() => {});
    }, []);

    const fetchTurnover = useCallback(async (overrideWh?: string[]) => {
        const targetWh = overrideWh && overrideWh.length > 0 ? overrideWh : selectedWarehouses;
        if (targetWh.length === 0) {
            toast.error('حداقل یک انبار را انتخاب نمایید.');
            return;
        }
        setLoading(true);
        setErrorMsg('');
        try {
            const params = new URLSearchParams();
            params.set('warehouses', targetWh.join(','));
            if (dateFrom.trim()) params.set('dateFrom', dateFrom.trim());
            if (dateTo.trim()) params.set('dateTo', dateTo.trim());
            if (onlyWithStock) params.set('onlyWithStock', 'true');
            if (onlyNegative) params.set('onlyNegative', 'true');
            params.set('excludePartsItems', 'true');

            const data: any = await apiCall(`/sayan/goods-turnover?${params.toString()}`);
            if (data && data.success) {
                setReport(data);
            } else {
                throw new Error(data?.error || 'خطا در دریافت گزارش مرور گردش کالاها');
            }
        } catch (err: any) {
            const msg = err?.message || 'عدم امکان اتصال به پایگاه داده سایان ERP';
            setErrorMsg(msg);
            toast.error(msg);
        } finally {
            setLoading(false);
        }
    }, [selectedWarehouses, dateFrom, dateTo, onlyWithStock, onlyNegative]);

    useEffect(() => {
        fetchTurnover(['11', '12']);
    }, []);

    const toggleWarehouse = (code: string) => {
        setSelectedWarehouses((prev) => {
            if (prev.includes(code)) {
                if (prev.length === 1) {
                    toast('حداقل یک انبار باید انتخاب بماند.', { icon: 'ℹ️' });
                    return prev;
                }
                const next = prev.filter((c) => c !== code);
                fetchTurnover(next);
                return next;
            }
            const next = [...prev, code].sort();
            fetchTurnover(next);
            return next;
        });
    };

    const applyPreset = (codes: string[]) => {
        setSelectedWarehouses(codes);
        fetchTurnover(codes);
    };

    const filteredItems = useMemo(() => {
        const list = report?.items || [];
        const q = searchQuery.trim().toLowerCase().replace(/ي/g, 'ی').replace(/ك/g, 'ک');
        const filtered = !q
            ? list
            : list.filter((it) => {
                const hay = `${it.itemName} ${it.itemCode} ${it.groupName} ${it.warehouseName} ${it.warehouseCode}`
                    .toLowerCase()
                    .replace(/ي/g, 'ی')
                    .replace(/ك/g, 'ک');
                return hay.includes(q);
            });

        return [...filtered].sort((a, b) => {
            let cmp = 0;
            if (sortField === 'itemName') cmp = a.itemName.localeCompare(b.itemName, 'fa');
            else if (sortField === 'warehouseCode') cmp = a.warehouseCode.localeCompare(b.warehouseCode);
            else cmp = (Number(a[sortField]) || 0) - (Number(b[sortField]) || 0);
            return sortAsc ? cmp : -cmp;
        });
    }, [report?.items, searchQuery, sortField, sortAsc]);

    const handleSort = (field: typeof sortField) => {
        if (sortField === field) {
            setSortAsc((v) => !v);
        } else {
            setSortField(field);
            setSortAsc(field === 'itemName' || field === 'warehouseCode');
        }
    };

    const handleExportExcel = async () => {
        if (!filteredItems.length) {
            toast.error('ردیفی برای خروجی اکسل وجود ندارد.');
            return;
        }
        try {
            const rows = filteredItems.map((it, idx) => ({
                'ردیف': idx + 1,
                'کد انبار': it.warehouseCode,
                'نام انبار': it.warehouseName,
                'کد کالا': it.itemCode,
                'نام کالا': it.itemName,
                'گروه کالا': it.groupName,
                'مانده اول دوره': it.openingQty,
                'جمع وارده (+)': it.inflowQty,
                'جمع صادره (-)': it.outflowQty,
                'خالص گردش دوره': it.netChangeQty,
                'مانده نهایی (وزن)': it.stockQty,
                'تعداد اسناد': it.docsCount,
                'آخرین تاریخ گردش': it.lastMoveShamsi
            }));
            const wb = XLSX.utils.book_new();
            const ws = XLSX.utils.json_to_sheet(rows);
            XLSX.utils.book_append_sheet(wb, ws, 'مرور گردش کالاهای فعال');
            const whLabel = selectedWarehouses.join('-');
            await saveWorkbookAndOpen(XLSX, wb, `Sayan_Goods_Turnover_WH_${whLabel}.xlsx`);
        } catch (err: any) {
            toast.error(`خطا در خروجی اکسل: ${err?.message || err}`);
        }
    };

    const handleExportPdf = async () => {
        if (exportingPdf) return;
        setExportingPdf(true);
        try {
            const host = getServerHost();
            const url = `${host ? host.replace(/\/+$/, '') : ''}/api/sayan/goods-turnover/export-pdf`;
            const token = getAuthToken();
            const headers: Record<string, string> = { 'Content-Type': 'application/json' };
            if (token) headers['Authorization'] = `Bearer ${token}`;

            const resp = await fetch(url, {
                method: 'POST',
                headers,
                credentials: 'include',
                body: JSON.stringify({
                    warehouses: selectedWarehouses,
                    dateFrom: dateFrom.trim() || undefined,
                    dateTo: dateTo.trim() || undefined,
                    search: searchQuery.trim() || undefined,
                    onlyWithStock,
                    onlyNegative,
                    excludePartsItems: true
                })
            });
            if (!resp.ok) {
                const errJson = await resp.json().catch(() => ({}));
                throw new Error(errJson?.error || `خطا در تولید PDF (HTTP ${resp.status})`);
            }
            const blob = await resp.blob();
            const whLabel = selectedWarehouses.join('-');
            await saveBlobAndOpenFile(blob, `Sayan_Active_Goods_Turnover_WH_${whLabel}.pdf`);
        } catch (err: any) {
            toast.error(err?.message || 'خطا در تولید فایل PDF');
        } finally {
            setExportingPdf(false);
        }
    };

    const openScheduleModal = () => {
        const selectedNames = warehouses
            .filter((w) => selectedWarehouses.includes(w.code))
            .map((w) => w.name)
            .join(' و ');
        setSchedTitle(`مرور گردش کالاهای فعال - ${selectedNames || selectedWarehouses.join('، ')}`);
        setIsScheduleModalOpen(true);
        if (systemUsers.length === 0) {
            getUsers()
                .then((u) => { if (Array.isArray(u)) setSystemUsers(u); })
                .catch(() => {});
        }
    };

    const handleAddSystemUser = (u: User) => {
        const tg = String((u as any).telegramChatId || (u as any).telegramId || '').trim();
        const bale = String((u as any).baleChatId || (u as any).baleId || '').trim();
        const wa = String(u.phoneNumber || '').trim();
        if (!tg && !bale && !wa) {
            toast.error(`برای ${u.fullName || u.username} هیچ شناسه تلگرام، بله یا شماره تماسی ثبت نشده است.`);
            return;
        }
        if (schedPersons.some((p) => p.userId === u.id)) return;
        setSchedPersons((prev) => [
            ...prev,
            {
                id: `u_${u.id}`,
                userId: u.id,
                name: u.fullName || u.username,
                telegramChatId: tg,
                baleChatId: bale,
                whatsappNumber: wa
            }
        ]);
    };

    const handleAddManualPerson = () => {
        if (!manualPersonName.trim()) {
            toast.error('نام شخص را وارد نمایید.');
            return;
        }
        if (!manualPersonTg.trim() && !manualPersonBale.trim() && !manualPersonWa.trim()) {
            toast.error('حداقل یک شناسه (تلگرام، بله یا واتساپ) برای این شخص وارد نمایید.');
            return;
        }
        setSchedPersons((prev) => [
            ...prev,
            {
                id: `p_${Date.now()}`,
                name: manualPersonName.trim(),
                telegramChatId: manualPersonTg.trim(),
                baleChatId: manualPersonBale.trim(),
                whatsappNumber: manualPersonWa.trim()
            }
        ]);
        setManualPersonName('');
        setManualPersonTg('');
        setManualPersonBale('');
        setManualPersonWa('');
    };

    const handleSaveBotSchedule = async (executeImmediately: boolean = false) => {
        if (!schedTitle.trim()) {
            toast.error('عنوان گزارش را وارد نمایید.');
            return;
        }
        const hasGroup = Boolean(schedTgGroup.trim() || schedBaleGroup.trim() || schedWaGroup.trim());
        if (!hasGroup && schedPersons.length === 0) {
            toast.error('حداقل یک گروه یا یک شخص دریافت‌کننده مستقیم مشخص کنید.');
            return;
        }
        setSavingSchedule(true);
        try {
            const parts = (schedTime || '08:30').split(':').map((x) => parseInt(x, 10) || 0);
            const sendHour = Math.min(23, Math.max(0, parts[0] || 8));
            const sendMinute = Math.min(59, Math.max(0, parts[1] || 30));

            const created: any = await apiCall('/report-delivery/jobs', 'POST', {
                title: schedTitle.trim(),
                module: 'inventory',
                reportType: 'sayan_goods_turnover',
                selectedWarehouses,
                onlyWithStock,
                onlyNegative,
                botPlatforms: schedPlatforms.length > 0 ? schedPlatforms : ['bale', 'telegram'],
                telegramGroup: schedTgGroup.trim(),
                baleGroup: schedBaleGroup.trim(),
                whatsappGroup: schedWaGroup.trim(),
                personalRecipients: schedPersons,
                scheduleType: 'daily_custom',
                sendTime: `${String(sendHour).padStart(2, '0')}:${String(sendMinute).padStart(2, '0')}`,
                sendHour,
                sendMinute,
                cronExpression: `${sendMinute} ${sendHour} * * *`,
                attachPdf: true,
                attachExcel: false,
                attachImage: false,
                enabled: true
            });

            if (executeImmediately && created?.id) {
                await apiCall('/report-delivery/execute-now', 'POST', { jobId: created.id });
                toast.success('زمان‌بندی ثبت شد و گزارش همین لحظه از طریق بات ارسال گردید ✓');
            } else {
                toast.success('زمان‌بندی ارسال خودکار در بخش آمار بات (Report Delivery Engine) ثبت شد ✓');
            }
            setIsScheduleModalOpen(false);
        } catch (err: any) {
            toast.error(`خطا در ثبت زمان‌بندی بات: ${err?.message || err}`);
        } finally {
            setSavingSchedule(false);
        }
    };

    const summary = report?.summary;

    return (
        <div className="p-3 sm:p-6 space-y-4 sm:space-y-5 dir-rtl text-right">
            {/* Header Banner */}
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 bg-gradient-to-l from-indigo-50 via-blue-50/60 to-white dark:from-zinc-800 dark:via-zinc-900 dark:to-zinc-900 p-4 rounded-2xl border border-indigo-100 dark:border-zinc-700">
                <div className="space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                        <div className="p-2 rounded-xl bg-indigo-600 text-white shadow-sm">
                            <Warehouse className="w-5 h-5" />
                        </div>
                        <h2 className="text-sm sm:text-lg font-black text-slate-900 dark:text-white">
                            مرور گردش کالاهای فعال انبارها (سایان ERP)
                        </h2>
                        <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300 border border-rose-200 dark:border-rose-800">
                            بدون انبار ملزومات و قطعات (۱۴ و ۱۸)
                        </span>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-400">
                        گزارش مستقیم از جداول اسناد انبار سایان (STR_TBL_010 / 011 / 006) — قابل تنظیم به صورت تجمیعی یا تفکیکی برای هر انبار و ارسال خودکار توسط بات
                    </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                    <button
                        type="button"
                        onClick={() => fetchTurnover()}
                        disabled={loading}
                        className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black flex items-center gap-1.5 shadow-sm transition-all cursor-pointer disabled:opacity-50 min-h-[40px]"
                    >
                        <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
                        <span>استعلام زنده سایان</span>
                    </button>

                    <button
                        type="button"
                        onClick={openScheduleModal}
                        className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black flex items-center gap-1.5 shadow-sm transition-all cursor-pointer min-h-[40px]"
                    >
                        <Bot className="w-4 h-4" />
                        <span>زمان‌بندی ارسال خودکار در بات</span>
                    </button>

                    <button
                        type="button"
                        onClick={handleExportPdf}
                        disabled={exportingPdf || !filteredItems.length}
                        className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-900 text-white text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer disabled:opacity-40 min-h-[40px]"
                    >
                        {exportingPdf ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Printer className="w-3.5 h-3.5" />}
                        <span>خروجی PDF</span>
                    </button>

                    <button
                        type="button"
                        onClick={handleExportExcel}
                        disabled={!filteredItems.length}
                        className="px-3 py-2 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer disabled:opacity-40 min-h-[40px]"
                    >
                        <FileSpreadsheet className="w-3.5 h-3.5" />
                        <span>اکسل</span>
                    </button>
                </div>
            </div>

            {/* Warehouse Quick Presets + Individual Warehouse Selector */}
            <div className="bg-slate-50/90 dark:bg-zinc-800/50 rounded-2xl border border-slate-200 dark:border-zinc-700 p-3.5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-xs font-black text-slate-800 dark:text-slate-200">
                        <Filter className="w-4 h-4 text-indigo-600" />
                        <span>انتخاب انبارها (تجمیعی یا تکی — انبار قطعات به‌صورت خودکار حذف شده است):</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                        <button
                            type="button"
                            onClick={() => applyPreset(['11', '12'])}
                            className={`px-3 py-1.5 rounded-xl text-[11px] font-black transition-all cursor-pointer border ${
                                selectedWarehouses.length === 2 && selectedWarehouses.includes('11') && selectedWarehouses.includes('12')
                                    ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                                    : 'bg-white dark:bg-zinc-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-zinc-700 hover:border-indigo-400'
                            }`}
                        >
                            هر دو: انبار کارخانه + انبار تولید
                        </button>
                        <button
                            type="button"
                            onClick={() => applyPreset(['11'])}
                            className={`px-3 py-1.5 rounded-xl text-[11px] font-black transition-all cursor-pointer border ${
                                selectedWarehouses.length === 1 && selectedWarehouses[0] === '11'
                                    ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                                    : 'bg-white dark:bg-zinc-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-zinc-700 hover:border-blue-400'
                            }`}
                        >
                            فقط انبار کارخانه (۱۱)
                        </button>
                        <button
                            type="button"
                            onClick={() => applyPreset(['12'])}
                            className={`px-3 py-1.5 rounded-xl text-[11px] font-black transition-all cursor-pointer border ${
                                selectedWarehouses.length === 1 && selectedWarehouses[0] === '12'
                                    ? 'bg-purple-600 text-white border-purple-600 shadow-xs'
                                    : 'bg-white dark:bg-zinc-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-zinc-700 hover:border-purple-400'
                            }`}
                        >
                            فقط انبار تولید (۱۲)
                        </button>
                    </div>
                </div>

                {/* All non-parts active warehouses chips */}
                <div className="flex flex-wrap items-center gap-2">
                    {warehouses.map((wh) => {
                        const active = selectedWarehouses.includes(wh.code);
                        return (
                            <button
                                key={wh.code}
                                type="button"
                                onClick={() => toggleWarehouse(wh.code)}
                                className={`px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 border transition-all cursor-pointer ${
                                    active
                                        ? 'bg-indigo-100 dark:bg-indigo-950/60 text-indigo-800 dark:text-indigo-200 border-indigo-400 dark:border-indigo-600'
                                        : 'bg-white dark:bg-zinc-900 text-slate-600 dark:text-slate-400 border-slate-200 dark:border-zinc-700 hover:bg-slate-100'
                                }`}
                            >
                                <span className={`w-4 h-4 rounded-md flex items-center justify-center border ${
                                    active ? 'bg-indigo-600 border-indigo-600 text-white' : 'border-slate-300 dark:border-zinc-600'
                                }`}>
                                    {active && <Check className="w-3 h-3 stroke-[3]" />}
                                </span>
                                <span>{wh.name}</span>
                                <span className="font-mono text-[10px] opacity-75">({wh.code})</span>
                            </button>
                        );
                    })}
                </div>

                {/* Date Range + Search + Toggles */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 pt-1">
                    <div className="lg:col-span-2 relative">
                        <input
                            type="text"
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            placeholder="جستجو در نام کالا، کد کالا، گروه یا انبار..."
                            className="w-full pr-9 pl-8 py-2 rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs font-bold text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-indigo-500"
                        />
                        <Search className="w-4 h-4 text-slate-400 absolute right-3 top-2.5" />
                        {searchQuery && (
                            <button type="button" onClick={() => setSearchQuery('')} className="absolute left-2.5 top-2.5 text-slate-400 hover:text-slate-600 cursor-pointer">
                                <X className="w-3.5 h-3.5" />
                            </button>
                        )}
                    </div>

                    <input
                        type="text"
                        value={dateFrom}
                        onChange={(e) => setDateFrom(e.target.value)}
                        placeholder="از تاریخ شمسی (مثلاً 1405/01/01)"
                        className="px-3 py-2 rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs font-mono text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-indigo-500"
                        dir="ltr"
                    />

                    <input
                        type="text"
                        value={dateTo}
                        onChange={(e) => setDateTo(e.target.value)}
                        placeholder="تا تاریخ شمسی (پیش‌فرض امروز)"
                        className="px-3 py-2 rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs font-mono text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-indigo-500"
                        dir="ltr"
                    />

                    <div className="flex items-center gap-2">
                        <label className="flex items-center gap-1.5 text-[11px] font-bold text-slate-700 dark:text-slate-300 cursor-pointer select-none bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-700 rounded-xl px-2.5 py-2 flex-1 justify-center">
                            <input
                                type="checkbox"
                                checked={onlyWithStock}
                                onChange={(e) => {
                                    setOnlyWithStock(e.target.checked);
                                    if (e.target.checked) setOnlyNegative(false);
                                }}
                                className="w-3.5 h-3.5 rounded text-indigo-600"
                            />
                            <span>دارای مانده</span>
                        </label>
                        <label className="flex items-center gap-1.5 text-[11px] font-bold text-rose-700 dark:text-rose-300 cursor-pointer select-none bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 rounded-xl px-2.5 py-2 flex-1 justify-center">
                            <input
                                type="checkbox"
                                checked={onlyNegative}
                                onChange={(e) => {
                                    setOnlyNegative(e.target.checked);
                                    if (e.target.checked) setOnlyWithStock(false);
                                }}
                                className="w-3.5 h-3.5 rounded text-rose-600"
                            />
                            <span>فقط منفی</span>
                        </label>
                    </div>
                </div>
            </div>

            {errorMsg && (
                <div className="p-3.5 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200 text-xs font-bold flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    <span>{errorMsg}</span>
                </div>
            )}

            {/* Emphasized Weight KPI Cards */}
            {summary && (
                <div className="grid grid-cols-2 lg:grid-cols-5 gap-2.5 sm:gap-3">
                    <div className="p-3.5 rounded-2xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 shadow-2xs">
                        <div className="text-[11px] font-bold text-slate-500 flex items-center justify-between">
                            <span>کالاهای فعال</span>
                            <Package className="w-4 h-4 text-indigo-500" />
                        </div>
                        <div className="text-lg font-black text-slate-900 dark:text-white mt-1">
                            {fmtNum(summary.activeItemsCount, 0)} <span className="text-xs font-bold text-slate-400">قلم</span>
                        </div>
                        <div className="text-[10px] font-bold mt-1 flex items-center gap-2">
                            <span className="text-emerald-600">مثبت: {fmtNum(summary.positiveItemsCount, 0)}</span>
                            <span className="text-rose-600">منفی: {fmtNum(summary.negativeItemsCount, 0)}</span>
                        </div>
                    </div>

                    <div className="p-3.5 rounded-2xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/60">
                        <div className="text-[11px] font-bold text-emerald-700 dark:text-emerald-300 flex items-center justify-between">
                            <span>جمع وارده دوره (+)</span>
                            <TrendingUp className="w-4 h-4 text-emerald-600" />
                        </div>
                        <div className="text-base sm:text-lg font-black text-emerald-800 dark:text-emerald-200 mt-1 font-mono" dir="ltr">
                            +{fmtNum(summary.totalInflow)} kg
                        </div>
                        <div className="text-[10px] text-emerald-700/80 dark:text-emerald-400 mt-1">اول دوره: {fmtNum(summary.totalOpening)} ک‌گ</div>
                    </div>

                    <div className="p-3.5 rounded-2xl bg-rose-50/70 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/60">
                        <div className="text-[11px] font-bold text-rose-700 dark:text-rose-300 flex items-center justify-between">
                            <span>جمع صادره دوره (-)</span>
                            <TrendingDown className="w-4 h-4 text-rose-600" />
                        </div>
                        <div className="text-base sm:text-lg font-black text-rose-800 dark:text-rose-200 mt-1 font-mono" dir="ltr">
                            -{fmtNum(summary.totalOutflow)} kg
                        </div>
                        <div className="text-[10px] text-rose-700/80 dark:text-rose-400 mt-1">کسر از موجودی انبار</div>
                    </div>

                    <div className={`p-3.5 rounded-2xl border ${
                        summary.totalNetChange < -0.0001
                            ? 'bg-amber-50/80 dark:bg-amber-950/30 border-amber-300 dark:border-amber-800'
                            : 'bg-blue-50/80 dark:bg-blue-950/30 border-blue-200 dark:border-blue-800'
                    }`}>
                        <div className="text-[11px] font-bold text-slate-700 dark:text-slate-300">خالص گردش وزنی دوره</div>
                        <div className={`text-base sm:text-lg font-black mt-1 font-mono ${summary.totalNetChange < 0 ? 'text-rose-700 dark:text-rose-300' : 'text-blue-800 dark:text-blue-200'}`} dir="ltr">
                            {fmtSigned(summary.totalNetChange)} kg
                        </div>
                        <div className="text-[10px] font-bold mt-1 text-slate-600 dark:text-slate-400">
                            {summary.totalNetChange >= 0 ? 'تراز گردش مثبت (+)' : 'تراز گردش منفی (-)'}
                        </div>
                    </div>

                    <div className={`col-span-2 lg:col-span-1 p-3.5 rounded-2xl border-2 ${
                        summary.totalStock < -0.0001
                            ? 'bg-rose-100/80 dark:bg-rose-950/50 border-rose-400 dark:border-rose-700'
                            : 'bg-indigo-50/90 dark:bg-indigo-950/40 border-indigo-400 dark:border-indigo-700'
                    }`}>
                        <div className="text-[11px] font-black text-slate-800 dark:text-slate-200">⚖️ تراز نهایی وزنی کل</div>
                        <div className={`text-base sm:text-lg font-black mt-1 font-mono ${summary.totalStock < 0 ? 'text-rose-700 dark:text-rose-300' : 'text-indigo-800 dark:text-indigo-200'}`} dir="ltr">
                            {fmtSigned(summary.totalStock)} kg
                        </div>
                        <div className="text-[10px] font-bold text-slate-600 dark:text-slate-400 mt-1">
                            {report?.meta?.dateFromShamsi} تا {report?.meta?.dateToShamsi}
                        </div>
                    </div>
                </div>
            )}

            {/* Per-Warehouse Rollup Strip */}
            {report && report.byWarehouse.length > 0 && (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                    {report.byWarehouse.map((w) => (
                        <div key={w.warehouseCode} className="p-3 rounded-2xl bg-slate-50 dark:bg-zinc-800/60 border border-slate-200 dark:border-zinc-700 flex flex-col gap-1.5">
                            <div className="flex items-center justify-between">
                                <span className="text-xs font-black text-slate-900 dark:text-white flex items-center gap-1.5">
                                    <span className="px-2 py-0.5 rounded-md bg-indigo-600 text-white font-mono text-[10px]">{w.warehouseCode}</span>
                                    {w.warehouseName}
                                </span>
                                <span className="text-[10px] font-bold text-slate-500">{fmtNum(w.activeItemsCount, 0)} کالای فعال</span>
                            </div>
                            <div className="grid grid-cols-3 gap-1.5 text-[11px] pt-1 border-t border-slate-200/70 dark:border-zinc-700">
                                <div>
                                    <span className="text-slate-400 block text-[10px]">وارده (+)</span>
                                    <span className="font-mono font-bold text-emerald-700 dark:text-emerald-400" dir="ltr">+{fmtNum(w.totalInflow)}</span>
                                </div>
                                <div>
                                    <span className="text-slate-400 block text-[10px]">صادره (-)</span>
                                    <span className="font-mono font-bold text-rose-700 dark:text-rose-400" dir="ltr">-{fmtNum(w.totalOutflow)}</span>
                                </div>
                                <div>
                                    <span className="text-slate-400 block text-[10px]">مانده نهایی</span>
                                    <span className={`font-mono font-black ${w.totalStock < 0 ? 'text-rose-700 dark:text-rose-400' : 'text-indigo-700 dark:text-indigo-300'}`} dir="ltr">
                                        {fmtSigned(w.totalStock)} ک‌گ
                                    </span>
                                </div>
                            </div>
                        </div>
                    ))}
                </div>
            )}

            {/* Loading State */}
            {loading && (
                <div className="py-12 text-center text-slate-500 text-xs font-bold flex flex-col items-center gap-2">
                    <RefreshCw className="w-7 h-7 animate-spin text-indigo-600" />
                    <span>در حال استعلام مرور گردش کالاهای فعال از پایگاه داده سایان ERP...</span>
                </div>
            )}

            {/* Desktop Table */}
            {!loading && filteredItems.length > 0 && (
                <div className="hidden md:block overflow-x-auto rounded-2xl border border-slate-200 dark:border-zinc-800">
                    <table className="w-full text-right text-xs border-collapse">
                        <thead>
                            <tr className="bg-slate-900 text-white">
                                <th className="p-2.5 text-center w-10">#</th>
                                <th className="p-2.5 cursor-pointer hover:bg-slate-800" onClick={() => handleSort('warehouseCode')}>
                                    <span className="inline-flex items-center gap-1">انبار <ArrowUpDown className="w-3 h-3" /></span>
                                </th>
                                <th className="p-2.5">کد کالا</th>
                                <th className="p-2.5 cursor-pointer hover:bg-slate-800" onClick={() => handleSort('itemName')}>
                                    <span className="inline-flex items-center gap-1">نام کالا <ArrowUpDown className="w-3 h-3" /></span>
                                </th>
                                <th className="p-2.5 text-left">اول دوره</th>
                                <th className="p-2.5 text-left cursor-pointer hover:bg-slate-800" onClick={() => handleSort('inflowQty')}>
                                    <span className="inline-flex items-center gap-1">وارده (+) <ArrowUpDown className="w-3 h-3" /></span>
                                </th>
                                <th className="p-2.5 text-left cursor-pointer hover:bg-slate-800" onClick={() => handleSort('outflowQty')}>
                                    <span className="inline-flex items-center gap-1">صادره (-) <ArrowUpDown className="w-3 h-3" /></span>
                                </th>
                                <th className="p-2.5 text-left cursor-pointer hover:bg-slate-800" onClick={() => handleSort('netChangeQty')}>
                                    <span className="inline-flex items-center gap-1">خالص گردش <ArrowUpDown className="w-3 h-3" /></span>
                                </th>
                                <th className="p-2.5 text-left cursor-pointer hover:bg-slate-800" onClick={() => handleSort('stockQty')}>
                                    <span className="inline-flex items-center gap-1">مانده نهایی (وزن) <ArrowUpDown className="w-3 h-3" /></span>
                                </th>
                                <th className="p-2.5 text-center">اسناد</th>
                                <th className="p-2.5 text-center">آخرین گردش</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-zinc-800 bg-white dark:bg-zinc-900">
                            {filteredItems.map((it, idx) => (
                                <tr key={`${it.warehouseCode}_${it.itemCode}`} className="hover:bg-indigo-50/40 dark:hover:bg-zinc-800/60 transition-colors">
                                    <td className="p-2.5 text-center text-slate-400 font-mono">{fmtNum(idx + 1, 0)}</td>
                                    <td className="p-2.5 whitespace-nowrap">
                                        <span className="px-2 py-0.5 rounded-lg bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 text-[11px] font-bold">
                                            {it.warehouseName} ({it.warehouseCode})
                                        </span>
                                    </td>
                                    <td className="p-2.5 font-mono text-[11px] text-slate-600 dark:text-slate-300">{it.itemCode}</td>
                                    <td className="p-2.5 font-extrabold text-slate-900 dark:text-white">
                                        <div>{it.itemName}</div>
                                        <div className="text-[10px] text-slate-400 font-medium">{it.groupName}</div>
                                    </td>
                                    <td className="p-2.5 text-left font-mono text-slate-600 dark:text-slate-300" dir="ltr">{fmtNum(it.openingQty)}</td>
                                    <td className="p-2.5 text-left font-mono font-bold text-emerald-700 dark:text-emerald-400" dir="ltr">+{fmtNum(it.inflowQty)}</td>
                                    <td className="p-2.5 text-left font-mono font-bold text-rose-700 dark:text-rose-400" dir="ltr">-{fmtNum(it.outflowQty)}</td>
                                    <td className={`p-2.5 text-left font-mono font-bold ${it.netChangeQty < 0 ? 'text-rose-600' : it.netChangeQty > 0 ? 'text-emerald-600' : 'text-slate-400'}`} dir="ltr">
                                        {fmtSigned(it.netChangeQty)}
                                    </td>
                                    <td className={`p-2.5 text-left font-mono font-black ${it.stockQty < -0.0001 ? 'text-rose-700 bg-rose-50/70 dark:bg-rose-950/40' : it.stockQty > 0.0001 ? 'text-emerald-800 dark:text-emerald-300' : 'text-slate-400'}`} dir="ltr">
                                        {fmtSigned(it.stockQty)}
                                    </td>
                                    <td className="p-2.5 text-center font-mono text-slate-600 dark:text-slate-300">{fmtNum(it.docsCount, 0)}</td>
                                    <td className="p-2.5 text-center font-mono text-[11px] text-slate-500">{it.lastMoveShamsi}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}

            {/* Mobile & Android Responsive Cards */}
            {!loading && filteredItems.length > 0 && (
                <div className="md:hidden space-y-2.5">
                    {filteredItems.map((it) => (
                        <div key={`m_${it.warehouseCode}_${it.itemCode}`} className="p-3 rounded-2xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 shadow-2xs space-y-2">
                            <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0">
                                    <div className="text-xs font-black text-slate-900 dark:text-white leading-snug">{it.itemName}</div>
                                    <div className="text-[10px] text-slate-500 font-mono mt-0.5">{it.itemCode} • {it.warehouseName} ({it.warehouseCode})</div>
                                </div>
                                <span className={`px-2 py-1 rounded-xl text-xs font-mono font-black shrink-0 ${
                                    it.stockQty < -0.0001
                                        ? 'bg-rose-100 text-rose-700 border border-rose-300'
                                        : 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                                }`} dir="ltr">
                                    {fmtSigned(it.stockQty)} kg
                                </span>
                            </div>
                            <div className="grid grid-cols-3 gap-1.5 pt-2 border-t border-slate-100 dark:border-zinc-800 text-[11px]">
                                <div>
                                    <span className="text-[10px] text-slate-400 block">وارده (+)</span>
                                    <span className="font-mono font-bold text-emerald-700" dir="ltr">+{fmtNum(it.inflowQty)}</span>
                                </div>
                                <div>
                                    <span className="text-[10px] text-slate-400 block">صادره (-)</span>
                                    <span className="font-mono font-bold text-rose-700" dir="ltr">-{fmtNum(it.outflowQty)}</span>
                                </div>
                                <div>
                                    <span className="text-[10px] text-slate-400 block">خالص گردش</span>
                                    <span className={`font-mono font-bold ${it.netChangeQty < 0 ? 'text-rose-600' : 'text-blue-700'}`} dir="ltr">
                                        {fmtSigned(it.netChangeQty)}
                                    </span>
                                </div>
                            </div>
                        </div>
                    ))}
                </div>
            )}

            {!loading && filteredItems.length === 0 && !errorMsg && (
                <div className="py-12 text-center bg-slate-50 dark:bg-zinc-800/40 rounded-2xl border border-dashed border-slate-300 dark:border-zinc-700 text-xs text-slate-500 font-bold">
                    هیچ کالای فعالی با فیلترهای فعلی یافت نشد.
                </div>
            )}

            {/* Quick Bot Auto-Schedule Modal */}
            {isScheduleModalOpen && createPortal(
                <div className="fixed inset-0 bg-slate-900/75 backdrop-blur-sm z-[100000015] flex items-center justify-center p-3 sm:p-4 dir-rtl">
                    <div className="bg-white dark:bg-zinc-900 rounded-3xl max-w-xl w-full max-h-[92vh] flex flex-col shadow-2xl border border-slate-200 dark:border-zinc-700 overflow-hidden text-right">
                        <div className="p-4 sm:p-5 border-b border-slate-100 dark:border-zinc-800 flex items-center justify-between bg-slate-900 text-white shrink-0">
                            <div className="flex items-center gap-2">
                                <Bot className="w-5 h-5 text-emerald-400" />
                                <h3 className="text-sm font-black text-white">زمان‌بندی ارسال خودکار مرور گردش کالاها در بات</h3>
                            </div>
                            <button type="button" onClick={() => setIsScheduleModalOpen(false)} className="p-1 text-slate-300 hover:text-white cursor-pointer">
                                <X className="w-5 h-5" />
                            </button>
                        </div>

                        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4 text-xs">
                            <div className="p-3 rounded-2xl bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800 text-indigo-900 dark:text-indigo-200 font-bold">
                                🏭 انبارهای انتخاب‌شده برای این زمان‌بندی: {warehouses.filter((w) => selectedWarehouses.includes(w.code)).map((w) => `${w.name} (${w.code})`).join(' + ')}
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                                <div className="sm:col-span-2">
                                    <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">عنوان گزارش در آمار بات:</label>
                                    <input
                                        type="text"
                                        value={schedTitle}
                                        onChange={(e) => setSchedTitle(e.target.value)}
                                        className="w-full p-2.5 rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 font-bold text-slate-900 dark:text-white outline-none focus:border-indigo-500"
                                    />
                                </div>
                                <div>
                                    <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">ساعت ارسال (تهران):</label>
                                    <input
                                        type="time"
                                        value={schedTime}
                                        onChange={(e) => setSchedTime(e.target.value)}
                                        className="w-full p-2.5 rounded-xl border border-blue-300 bg-white dark:bg-zinc-800 font-mono font-black text-center text-slate-900 dark:text-white"
                                    />
                                </div>
                            </div>

                            {/* Platforms */}
                            <div className="flex flex-wrap items-center gap-3 p-2.5 rounded-xl bg-slate-50 dark:bg-zinc-800/60 border border-slate-200 dark:border-zinc-700">
                                <span className="font-bold text-slate-700 dark:text-slate-300">پیام‌رسان‌ها:</span>
                                {(['bale', 'telegram', 'whatsapp'] as const).map((pl) => (
                                    <label key={pl} className="flex items-center gap-1.5 font-bold cursor-pointer">
                                        <input
                                            type="checkbox"
                                            checked={schedPlatforms.includes(pl)}
                                            onChange={(e) => {
                                                setSchedPlatforms((prev) =>
                                                    e.target.checked ? [...prev, pl] : prev.filter((x) => x !== pl)
                                                );
                                            }}
                                            className="w-4 h-4 rounded text-indigo-600"
                                        />
                                        <span>{pl === 'bale' ? 'بله' : pl === 'telegram' ? 'تلگرام' : 'واتساپ'}</span>
                                    </label>
                                ))}
                            </div>

                            {/* Group Targets */}
                            <div className="p-3 rounded-2xl bg-slate-50 dark:bg-zinc-800/50 border border-slate-200 dark:border-zinc-700 space-y-2">
                                <div className="font-black text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                                    <Users className="w-4 h-4 text-blue-600" />
                                    <span>گروه‌های مقصد (اختیاری در صورت انتخاب اشخاص):</span>
                                </div>
                                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                                    <input
                                        type="text"
                                        value={schedBaleGroup}
                                        onChange={(e) => setSchedBaleGroup(e.target.value)}
                                        placeholder="شناسه گروه بله"
                                        className="p-2 rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 font-mono text-left dir-ltr"
                                    />
                                    <input
                                        type="text"
                                        value={schedTgGroup}
                                        onChange={(e) => setSchedTgGroup(e.target.value)}
                                        placeholder="شناسه گروه تلگرام"
                                        className="p-2 rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 font-mono text-left dir-ltr"
                                    />
                                    <input
                                        type="text"
                                        value={schedWaGroup}
                                        onChange={(e) => setSchedWaGroup(e.target.value)}
                                        placeholder="گروه واتساپ"
                                        className="p-2 rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 font-mono text-left dir-ltr"
                                    />
                                </div>
                            </div>

                            {/* Direct Personal Recipients */}
                            <div className="p-3 rounded-2xl bg-emerald-50/60 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-800 space-y-2.5">
                                <div className="font-black text-emerald-900 dark:text-emerald-200 flex items-center gap-1.5">
                                    <UserPlus className="w-4 h-4 text-emerald-600" />
                                    <span>اشخاص دریافت‌کننده مستقیم (علاوه بر گروه):</span>
                                </div>

                                {schedPersons.length > 0 && (
                                    <div className="flex flex-wrap gap-1.5">
                                        {schedPersons.map((p) => (
                                            <span key={p.id} className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-white dark:bg-zinc-800 border border-emerald-300 dark:border-emerald-700 text-[11px] font-bold text-slate-800 dark:text-slate-100">
                                                <span>👤 {p.name}</span>
                                                {p.baleChatId && <span className="text-[10px] font-mono text-emerald-600">بله:{p.baleChatId}</span>}
                                                {p.telegramChatId && <span className="text-[10px] font-mono text-blue-600">تل:{p.telegramChatId}</span>}
                                                <button type="button" onClick={() => setSchedPersons((prev) => prev.filter((x) => x.id !== p.id))} className="text-rose-500 hover:text-rose-700 cursor-pointer">
                                                    <X className="w-3.5 h-3.5" />
                                                </button>
                                            </span>
                                        ))}
                                    </div>
                                )}

                                {systemUsers.length > 0 && (
                                    <select
                                        defaultValue=""
                                        onChange={(e) => {
                                            const u = systemUsers.find((x) => x.id === e.target.value);
                                            if (u) handleAddSystemUser(u);
                                            e.target.value = '';
                                        }}
                                        className="w-full p-2 rounded-xl border border-emerald-300 dark:border-emerald-700 bg-white dark:bg-zinc-900 font-bold text-slate-800 dark:text-white"
                                    >
                                        <option value="">+ انتخاب سریع از کاربران سیستم...</option>
                                        {systemUsers.map((u) => (
                                            <option key={u.id} value={u.id}>
                                                {u.fullName || u.username}
                                                {((u as any).baleChatId || (u as any).telegramChatId) ? ` (${[(u as any).baleChatId ? 'بله' : '', (u as any).telegramChatId ? 'تلگرام' : ''].filter(Boolean).join('، ')})` : ''}
                                            </option>
                                        ))}
                                    </select>
                                )}

                                <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                                    <input
                                        type="text"
                                        value={manualPersonName}
                                        onChange={(e) => setManualPersonName(e.target.value)}
                                        placeholder="نام شخص"
                                        className="p-2 rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
                                    />
                                    <input
                                        type="text"
                                        value={manualPersonBale}
                                        onChange={(e) => setManualPersonBale(e.target.value)}
                                        placeholder="آیدی بله"
                                        className="p-2 rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 font-mono text-left dir-ltr"
                                    />
                                    <input
                                        type="text"
                                        value={manualPersonTg}
                                        onChange={(e) => setManualPersonTg(e.target.value)}
                                        placeholder="آیدی تلگرام"
                                        className="p-2 rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 font-mono text-left dir-ltr"
                                    />
                                    <button
                                        type="button"
                                        onClick={handleAddManualPerson}
                                        className="px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black cursor-pointer"
                                    >
                                        + افزودن شخص
                                    </button>
                                </div>
                            </div>
                        </div>

                        <div className="p-4 border-t border-slate-100 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-900 flex flex-wrap items-center justify-end gap-2 shrink-0">
                            <button
                                type="button"
                                onClick={() => setIsScheduleModalOpen(false)}
                                className="px-4 py-2 rounded-xl bg-slate-200 dark:bg-zinc-800 text-slate-700 dark:text-slate-200 font-bold text-xs cursor-pointer"
                            >
                                انصراف
                            </button>
                            <button
                                type="button"
                                disabled={savingSchedule}
                                onClick={() => handleSaveBotSchedule(false)}
                                className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-black text-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                            >
                                <Clock className="w-4 h-4" />
                                <span>ثبت زمان‌بندی خودکار</span>
                            </button>
                            <button
                                type="button"
                                disabled={savingSchedule}
                                onClick={() => handleSaveBotSchedule(true)}
                                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                            >
                                <Send className="w-4 h-4" />
                                <span>ثبت و ارسال تستی الان</span>
                            </button>
                        </div>
                    </div>
                </div>,
                document.body
            )}
        </div>
    );
};

export default SayanGoodsTurnoverTab;
