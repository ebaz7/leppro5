import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import {
    RefreshCw,
    Search,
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
    ChevronDown,
    ChevronLeft,
    ChevronRight,
    ChevronsLeft,
    ChevronsRight,
    Layers,
    Box
} from 'lucide-react';
import toast from 'react-hot-toast';
import * as XLSX from 'xlsx';
import { apiCall, getAuthToken, getServerHost } from '../services/apiService';
import { getUsers } from '../services/authService';
import { saveBlobAndOpenFile, saveWorkbookAndOpen } from '../services/fileService';
import { User } from '../types';
import { MultiGroupIdInput, parseGroupIdList } from './MultiGroupIdInput';

interface SayanWarehouseOption {
    code: string;
    name: string;
    isDefault?: boolean;
}

type SectionKey = 'raw' | 'product' | 'other' | 'packaging';

interface TurnoverItem {
    warehouseCode: string;
    warehouseName: string;
    itemCode: string;
    itemName: string;
    majorCode?: string;
    majorCategoryName?: string;
    sectionKey?: SectionKey;
    sectionOrder?: number;
    isPackaging?: boolean;
    groupCode: string;
    groupName: string;
    unitName?: string;
    openingQty: number;
    inflowQty: number;
    outflowQty: number;
    netChangeQty: number;
    stockQty: number;
    docsCount: number;
    lastMoveDate: string;
    lastMoveShamsi: string;
}

interface SummaryBlock {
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

interface WarehouseSummary extends SummaryBlock {
    warehouseCode: string;
    warehouseName: string;
    mainItemsCount?: number;
    mainTotalStock?: number;
    packagingItemsCount?: number;
    packagingTotalStock?: number;
}

interface GroupBucket extends SummaryBlock {
    groupCode: string;
    groupName: string;
    majorCode: string;
    majorCategoryName: string;
    sectionKey: SectionKey;
    sectionOrder: number;
    isPackaging: boolean;
    primaryUnit: string;
    hasMixedUnits?: boolean;
    items: TurnoverItem[];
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
    summary: SummaryBlock;
    mainSummary?: SummaryBlock;
    packagingSummary?: SummaryBlock;
    byWarehouse: WarehouseSummary[];
    groups?: GroupBucket[];
    mainGroups?: GroupBucket[];
    packagingGroups?: GroupBucket[];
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

type SortField = 'stockQty' | 'inflowQty' | 'outflowQty' | 'netChangeQty' | 'itemName' | 'warehouseCode';
type SectionFilter = 'all' | 'raw' | 'product' | 'packaging';

const FALLBACK_GROUP_NAMES: Record<string, string> = {
    '0101': 'چیپس',
    '0102': 'POY',
    '0103': 'DTY / پلی‌استر',
    '0104': 'لاستیک',
    '0105': 'لاکرا',
    '0106': 'پلی‌استر اسپان',
    '0107': 'مستربچ',
    '0108': 'نایلون اولیه',
    '0201': 'کارتن',
    '0202': 'دوک و آداپتور',
    '0203': 'روغن',
    '0204': 'نایلون بسته‌بندی',
    '0205': 'پالت',
    '0206': 'شرینگ',
    '0207': 'تسمه بسته‌بندی',
    '0208': 'سرپالت',
    '0209': 'آب و ملزومات',
    '0401': 'اسپاندکس (کاور)',
    '0402': 'کش',
    '0403': 'اسپاندکس جوشی (ساپورت)',
    '0405': 'پلی‌استر شوایتر',
    '0407': 'نایلون تولیدی',
    '0408': 'نخ ملت',
    '0409': 'الیاف',
    '0410': 'FDY'
};

const round3 = (n: number) => Math.round((Number(n) || 0) * 1000) / 1000;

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

const inferItemCategory = (it: TurnoverItem) => {
    const code = String(it.itemCode || '').trim();
    const grp = String(it.groupCode || code.substring(0, 4)).trim();
    const major = String(it.majorCode || code.substring(0, 2)).trim();
    const isPackaging = typeof it.isPackaging === 'boolean'
        ? it.isPackaging
        : (code.startsWith('02') || grp.startsWith('02'));

    let sectionKey: SectionKey = it.sectionKey || 'other';
    let sectionOrder = it.sectionOrder || 3;
    let majorCategoryName = it.majorCategoryName || 'سایر گروه‌ها';

    if (isPackaging) {
        sectionKey = 'packaging';
        sectionOrder = 4;
        majorCategoryName = 'مواد کمکی و بسته‌بندی';
    } else if (major === '01') {
        sectionKey = 'raw';
        sectionOrder = 1;
        majorCategoryName = it.majorCategoryName || 'مواد اولیه';
    } else if (major === '04') {
        sectionKey = 'product';
        sectionOrder = 2;
        majorCategoryName = it.majorCategoryName || 'محصولات';
    }

    const groupName = it.groupName && !/^گروه 02\d{2}$/.test(it.groupName)
        ? it.groupName
        : (FALLBACK_GROUP_NAMES[grp] || it.groupName || (grp ? `گروه ${grp}` : 'سایر'));

    const unitName = it.unitName || (
        (grp === '0201' || grp === '0202' || grp === '0205' || grp === '0208') ? 'عدد' : 'کیلوگرم'
    );

    return {
        ...it,
        majorCode: major,
        majorCategoryName,
        sectionKey,
        sectionOrder,
        isPackaging,
        groupCode: grp || 'other',
        groupName,
        unitName
    };
};

const SayanGoodsTurnoverTab: React.FC<{
    defaultDateFrom?: string;
    defaultDateTo?: string;
}> = ({ defaultDateTo = '' }) => {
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
    const [sectionFilter, setSectionFilter] = useState<SectionFilter>('all');
    const [sortField, setSortField] = useState<SortField>('stockQty');
    const [sortAsc, setSortAsc] = useState<boolean>(false);
    const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});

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
    const [sendingManual, setSendingManual] = useState<boolean>(false);
    const [currentPage, setCurrentPage] = useState<number>(1);
    const [pageSize, setPageSize] = useState<number>(25);

    const requestSeqRef = useRef<number>(0);
    const lastCreatedJobIdRef = useRef<string | null>(null);
    const listTopRef = useRef<HTMLDivElement | null>(null);

    useEffect(() => {
        apiCall('/sayan/goods-turnover/warehouses')
            .then((res: any) => {
                if (res?.warehouses && Array.isArray(res.warehouses) && res.warehouses.length > 0) {
                    setWarehouses(res.warehouses);
                }
            })
            .catch(() => {});
    }, []);

    const normWhCode = (val: string | number | undefined | null): string => {
        const cleaned = String(val ?? '')
            .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
            .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
            .trim();
        return /^\d+$/.test(cleaned) ? String(parseInt(cleaned, 10)) : cleaned;
    };

    const fetchTurnover = useCallback(async (
        overrideWh?: string[],
        overrideFlags?: { onlyWithStock?: boolean; onlyNegative?: boolean }
    ) => {
        const targetWh = (overrideWh && overrideWh.length > 0 ? overrideWh : selectedWarehouses).map(normWhCode).filter(Boolean);
        if (targetWh.length === 0) {
            toast.error('حداقل یک انبار را انتخاب نمایید.');
            return;
        }
        const effectiveWithStock = overrideFlags?.onlyWithStock !== undefined ? overrideFlags.onlyWithStock : onlyWithStock;
        const effectiveOnlyNeg = overrideFlags?.onlyNegative !== undefined ? overrideFlags.onlyNegative : onlyNegative;
        const seq = ++requestSeqRef.current;
        const allowedSet = new Set(targetWh);

        setLoading(true);
        setErrorMsg('');
        try {
            const params = new URLSearchParams();
            params.set('warehouses', targetWh.join(','));
            if (dateFrom.trim()) params.set('dateFrom', dateFrom.trim());
            if (dateTo.trim()) params.set('dateTo', dateTo.trim());
            if (effectiveWithStock) params.set('onlyWithStock', 'true');
            if (effectiveOnlyNeg) params.set('onlyNegative', 'true');
            params.set('excludePartsItems', 'true');
            params.set('_t', String(Date.now()));

            const data: any = await apiCall(`/sayan/goods-turnover?${params.toString()}`, {
                cache: false,
                dedup: false
            });
            // Drop stale responses so an earlier ['11','12'] fetch never overwrites a single-warehouse selection
            if (seq !== requestSeqRef.current) return;

            if (data && data.success) {
                const strictItems = Array.isArray(data.items)
                    ? data.items.filter((it: TurnoverItem) => allowedSet.has(normWhCode(it.warehouseCode)))
                    : [];
                const strictByWh = Array.isArray(data.byWarehouse)
                    ? data.byWarehouse.filter((w: WarehouseSummary) => allowedSet.has(normWhCode(w.warehouseCode)))
                    : [];
                const strictSelectedMeta = Array.isArray(data.meta?.selectedWarehouses)
                    ? data.meta.selectedWarehouses.filter((w: { code: string }) => allowedSet.has(normWhCode(w.code)))
                    : [];
                setReport({
                    ...data,
                    meta: {
                        ...data.meta,
                        selectedWarehouses: strictSelectedMeta
                    },
                    byWarehouse: strictByWh,
                    items: strictItems
                });
                setCurrentPage(1);
            } else {
                throw new Error(data?.error || 'خطا در دریافت گزارش مرور گردش کالاها');
            }
        } catch (err: any) {
            if (seq !== requestSeqRef.current) return;
            const msg = err?.message || 'عدم امکان اتصال به پایگاه داده سایان ERP';
            setErrorMsg(msg);
            toast.error(msg);
        } finally {
            if (seq === requestSeqRef.current) {
                setLoading(false);
            }
        }
    }, [selectedWarehouses, dateFrom, dateTo, onlyWithStock, onlyNegative]);

    useEffect(() => {
        fetchTurnover(['11', '12']);
    }, []);

    useEffect(() => {
        setCurrentPage(1);
    }, [searchQuery, sectionFilter, sortField, sortAsc, pageSize]);

    const toggleWarehouse = (code: string) => {
        const normCode = normWhCode(code);
        const exists = selectedWarehouses.map(normWhCode).includes(normCode);
        if (exists && selectedWarehouses.length === 1) {
            toast('حداقل یک انبار باید انتخاب بماند.', { icon: 'ℹ️' });
            return;
        }
        const next = exists
            ? selectedWarehouses.filter((c) => normWhCode(c) !== normCode)
            : [...selectedWarehouses, normCode].sort();
        setSelectedWarehouses(next);
        fetchTurnover(next);
    };

    const applyPreset = (codes: string[]) => {
        const cleanCodes = codes.map(normWhCode).filter(Boolean);
        setSelectedWarehouses(cleanCodes);
        fetchTurnover(cleanCodes);
    };

    const selectedWarehouseSet = useMemo(
        () => new Set(selectedWarehouses.map(normWhCode)),
        [selectedWarehouses]
    );

    // Strictly enforce selectedWarehouses client-side so unselected warehouses (e.g. 12 when only 11 is chosen) NEVER leak into stats or tables
    const normalizedItems = useMemo(() => {
        const rawList = report?.items || [];
        return rawList
            .filter((it) => selectedWarehouseSet.size === 0 || selectedWarehouseSet.has(normWhCode(it.warehouseCode)))
            .map(inferItemCategory);
    }, [report?.items, selectedWarehouseSet]);

    const visibleByWarehouse = useMemo(() => {
        const rawByWh = report?.byWarehouse || [];
        return rawByWh.filter((w) => selectedWarehouseSet.size === 0 || selectedWarehouseSet.has(normWhCode(w.warehouseCode)));
    }, [report?.byWarehouse, selectedWarehouseSet]);

    const filteredBySearch = useMemo(() => {
        const q = searchQuery.trim().toLowerCase().replace(/ي/g, 'ی').replace(/ك/g, 'ک');
        return normalizedItems.filter((it) => {
            if (sectionFilter === 'raw' && it.sectionKey !== 'raw') return false;
            if (sectionFilter === 'product' && it.sectionKey !== 'product') return false;
            if (sectionFilter === 'packaging' && !it.isPackaging) return false;
            if (!q) return true;
            const hay = `${it.itemName} ${it.itemCode} ${it.groupName} ${it.groupCode} ${it.majorCategoryName || ''} ${it.warehouseName} ${it.warehouseCode}`
                .toLowerCase()
                .replace(/ي/g, 'ی')
                .replace(/ك/g, 'ک');
            return hay.includes(q);
        });
    }, [normalizedItems, searchQuery, sectionFilter]);

    // Build grouped buckets cleanly, sorting items INSIDE each group while keeping Main Groups before Packaging Groups at the end
    const { mainGroups, packagingGroups, orderedItems } = useMemo(() => {
        const sortItemsInsideGroup = (arr: TurnoverItem[]) => {
            return [...arr].sort((a, b) => {
                let cmp = 0;
                if (sortField === 'itemName') cmp = a.itemName.localeCompare(b.itemName, 'fa');
                else if (sortField === 'warehouseCode') cmp = a.warehouseCode.localeCompare(b.warehouseCode);
                else cmp = (Number(a[sortField]) || 0) - (Number(b[sortField]) || 0);
                if (cmp !== 0) return sortAsc ? cmp : -cmp;
                return a.itemCode.localeCompare(b.itemCode);
            });
        };

        const grpMap = new Map<string, {
            groupCode: string;
            groupName: string;
            majorCode: string;
            majorCategoryName: string;
            sectionKey: SectionKey;
            sectionOrder: number;
            isPackaging: boolean;
            unitCounts: Record<string, number>;
            items: TurnoverItem[];
        }>();

        filteredBySearch.forEach((it) => {
            const order = it.sectionOrder || 3;
            const key = `${order}_${it.groupCode}`;
            if (!grpMap.has(key)) {
                grpMap.set(key, {
                    groupCode: it.groupCode,
                    groupName: it.groupName,
                    majorCode: it.majorCode || '',
                    majorCategoryName: it.majorCategoryName || 'سایر گروه‌ها',
                    sectionKey: it.sectionKey || 'other',
                    sectionOrder: order,
                    isPackaging: Boolean(it.isPackaging),
                    unitCounts: {},
                    items: []
                });
            }
            const bucket = grpMap.get(key)!;
            const u = it.unitName || 'کیلوگرم';
            bucket.unitCounts[u] = (bucket.unitCounts[u] || 0) + 1;
            bucket.items.push(it);
        });

        const builtGroups: GroupBucket[] = Array.from(grpMap.values())
            .sort((a, b) => {
                if (a.sectionOrder !== b.sectionOrder) return a.sectionOrder - b.sectionOrder;
                return a.groupCode.localeCompare(b.groupCode);
            })
            .map((g) => {
                const sorted = sortItemsInsideGroup(g.items);
                const unitEntries = Object.entries(g.unitCounts).sort((a, b) => b[1] - a[1]);
                const primaryUnit = unitEntries[0]?.[0] || 'کیلوگرم';
                return {
                    groupCode: g.groupCode,
                    groupName: g.groupName,
                    majorCode: g.majorCode,
                    majorCategoryName: g.majorCategoryName,
                    sectionKey: g.sectionKey,
                    sectionOrder: g.sectionOrder,
                    isPackaging: g.isPackaging,
                    primaryUnit,
                    hasMixedUnits: unitEntries.length > 1,
                    activeItemsCount: sorted.length,
                    positiveItemsCount: sorted.filter((i) => i.stockQty > 0.0001).length,
                    negativeItemsCount: sorted.filter((i) => i.stockQty < -0.0001).length,
                    zeroItemsCount: sorted.filter((i) => Math.abs(i.stockQty) <= 0.0001).length,
                    totalOpening: round3(sorted.reduce((s, i) => s + i.openingQty, 0)),
                    totalInflow: round3(sorted.reduce((s, i) => s + i.inflowQty, 0)),
                    totalOutflow: round3(sorted.reduce((s, i) => s + i.outflowQty, 0)),
                    totalNetChange: round3(sorted.reduce((s, i) => s + i.netChangeQty, 0)),
                    totalStock: round3(sorted.reduce((s, i) => s + i.stockQty, 0)),
                    positiveStockSum: round3(sorted.filter((i) => i.stockQty > 0.0001).reduce((s, i) => s + i.stockQty, 0)),
                    negativeStockSum: round3(sorted.filter((i) => i.stockQty < -0.0001).reduce((s, i) => s + i.stockQty, 0)),
                    items: sorted
                };
            });

        const mGroups = builtGroups.filter((g) => !g.isPackaging);
        const pGroups = builtGroups.filter((g) => g.isPackaging);
        const ordered = [
            ...mGroups.flatMap((g) => g.items),
            ...pGroups.flatMap((g) => g.items)
        ];

        return { mainGroups: mGroups, packagingGroups: pGroups, orderedItems: ordered };
    }, [filteredBySearch, sortField, sortAsc]);

    // Section counts on the full fetched dataset (independent of section tab filter)
    const sectionCounts = useMemo(() => {
        const rawCount = normalizedItems.filter((i) => i.sectionKey === 'raw').length;
        const productCount = normalizedItems.filter((i) => i.sectionKey === 'product').length;
        const pkgCount = normalizedItems.filter((i) => i.isPackaging).length;
        return {
            all: normalizedItems.length,
            raw: rawCount,
            product: productCount,
            packaging: pkgCount
        };
    }, [normalizedItems]);

    const mainSummary = useMemo(() => {
        const mItems = normalizedItems.filter((i) => !i.isPackaging);
        return {
            activeItemsCount: mItems.length,
            positiveItemsCount: mItems.filter((i) => i.stockQty > 0.0001).length,
            negativeItemsCount: mItems.filter((i) => i.stockQty < -0.0001).length,
            zeroItemsCount: mItems.filter((i) => Math.abs(i.stockQty) <= 0.0001).length,
            totalOpening: round3(mItems.reduce((s, i) => s + i.openingQty, 0)),
            totalInflow: round3(mItems.reduce((s, i) => s + i.inflowQty, 0)),
            totalOutflow: round3(mItems.reduce((s, i) => s + i.outflowQty, 0)),
            totalNetChange: round3(mItems.reduce((s, i) => s + i.netChangeQty, 0)),
            totalStock: round3(mItems.reduce((s, i) => s + i.stockQty, 0)),
            positiveStockSum: round3(mItems.filter((i) => i.stockQty > 0.0001).reduce((s, i) => s + i.stockQty, 0)),
            negativeStockSum: round3(mItems.filter((i) => i.stockQty < -0.0001).reduce((s, i) => s + i.stockQty, 0))
        };
    }, [normalizedItems]);

    const packagingSummary = useMemo(() => {
        const pItems = normalizedItems.filter((i) => i.isPackaging);
        return {
            activeItemsCount: pItems.length,
            positiveItemsCount: pItems.filter((i) => i.stockQty > 0.0001).length,
            negativeItemsCount: pItems.filter((i) => i.stockQty < -0.0001).length,
            zeroItemsCount: pItems.filter((i) => Math.abs(i.stockQty) <= 0.0001).length,
            totalOpening: round3(pItems.reduce((s, i) => s + i.openingQty, 0)),
            totalInflow: round3(pItems.reduce((s, i) => s + i.inflowQty, 0)),
            totalOutflow: round3(pItems.reduce((s, i) => s + i.outflowQty, 0)),
            totalNetChange: round3(pItems.reduce((s, i) => s + i.netChangeQty, 0)),
            totalStock: round3(pItems.reduce((s, i) => s + i.stockQty, 0)),
            positiveStockSum: round3(pItems.filter((i) => i.stockQty > 0.0001).reduce((s, i) => s + i.stockQty, 0)),
            negativeStockSum: round3(pItems.filter((i) => i.stockQty < -0.0001).reduce((s, i) => s + i.stockQty, 0))
        };
    }, [normalizedItems]);

    const handleSort = (field: SortField) => {
        if (sortField === field) {
            setSortAsc((v) => !v);
        } else {
            setSortField(field);
            setSortAsc(field === 'itemName' || field === 'warehouseCode');
        }
    };

    const toggleGroupCollapse = (groupKey: string) => {
        setCollapsedGroups((prev) => ({
            ...prev,
            [groupKey]: !prev[groupKey]
        }));
    };

    const setAllGroupsCollapsed = (collapsed: boolean) => {
        if (!collapsed) {
            setCollapsedGroups({});
            return;
        }
        const next: Record<string, boolean> = {};
        [...mainGroups, ...packagingGroups].forEach((g) => {
            next[`${g.sectionOrder}_${g.groupCode}`] = true;
        });
        setCollapsedGroups(next);
    };

    const handleExportExcel = async () => {
        if (!orderedItems.length) {
            toast.error('ردیفی برای خروجی اکسل وجود ندارد.');
            return;
        }
        try {
            const rows: Record<string, any>[] = [];
            let rowCounter = 0;

            mainGroups.forEach((grp) => {
                grp.items.forEach((it) => {
                    rowCounter += 1;
                    rows.push({
                        'ردیف': rowCounter,
                        'بخش اصلی': it.majorCategoryName || 'مواد و محصولات',
                        'کد گروه': it.groupCode,
                        'نام گروه': it.groupName,
                        'کد انبار': it.warehouseCode,
                        'نام انبار': it.warehouseName,
                        'کد کالا': it.itemCode,
                        'نام کالا': it.itemName,
                        'واحد': it.unitName || 'کیلوگرم',
                        'مانده اول دوره': it.openingQty,
                        'جمع وارده (+)': it.inflowQty,
                        'جمع صادره (-)': it.outflowQty,
                        'خالص گردش دوره': it.netChangeQty,
                        'مانده نهایی': it.stockQty,
                        'تعداد اسناد': it.docsCount,
                        'آخرین تاریخ گردش': it.lastMoveShamsi
                    });
                });
            });

            if (packagingGroups.length > 0 && mainGroups.length > 0) {
                rows.push({
                    'ردیف': '',
                    'بخش اصلی': '--- بخش مواد کمکی و بسته‌بندی (کارتن، دوک و ...) ---',
                    'کد گروه': '',
                    'نام گروه': '',
                    'کد انبار': '',
                    'نام انبار': '',
                    'کد کالا': '',
                    'نام کالا': '',
                    'واحد': '',
                    'مانده اول دوره': '',
                    'جمع وارده (+)': '',
                    'جمع صادره (-)': '',
                    'خالص گردش دوره': '',
                    'مانده نهایی': '',
                    'تعداد اسناد': '',
                    'آخرین تاریخ گردش': ''
                });
            }

            packagingGroups.forEach((grp) => {
                grp.items.forEach((it) => {
                    rowCounter += 1;
                    rows.push({
                        'ردیف': rowCounter,
                        'بخش اصلی': 'مواد کمکی و بسته‌بندی',
                        'کد گروه': it.groupCode,
                        'نام گروه': it.groupName,
                        'کد انبار': it.warehouseCode,
                        'نام انبار': it.warehouseName,
                        'کد کالا': it.itemCode,
                        'نام کالا': it.itemName,
                        'واحد': it.unitName || grp.primaryUnit || 'عدد',
                        'مانده اول دوره': it.openingQty,
                        'جمع وارده (+)': it.inflowQty,
                        'جمع صادره (-)': it.outflowQty,
                        'خالص گردش دوره': it.netChangeQty,
                        'مانده نهایی': it.stockQty,
                        'تعداد اسناد': it.docsCount,
                        'آخرین تاریخ گردش': it.lastMoveShamsi
                    });
                });
            });

            const groupSummaryRows = [...mainGroups, ...packagingGroups].map((g) => ({
                'بخش': g.isPackaging ? 'مواد کمکی و بسته‌بندی (انتهای گزارش)' : g.majorCategoryName,
                'کد گروه': g.groupCode,
                'نام گروه': g.groupName,
                'واحد غالب': g.primaryUnit,
                'تعداد اقلام فعال': g.activeItemsCount,
                'جمع اول دوره': g.totalOpening,
                'جمع وارده (+)': g.totalInflow,
                'جمع صادره (-)': g.totalOutflow,
                'خالص گردش': g.totalNetChange,
                'جمع مانده نهایی': g.totalStock
            }));

            const wb = XLSX.utils.book_new();
            const ws = XLSX.utils.json_to_sheet(rows);
            XLSX.utils.book_append_sheet(wb, ws, 'مرور گردش کالاهای فعال');
            const wsSummary = XLSX.utils.json_to_sheet(groupSummaryRows);
            XLSX.utils.book_append_sheet(wb, wsSummary, 'خلاصه گروه‌ها');
            const whLabel = selectedWarehouses.join('-');
            await saveWorkbookAndOpen(XLSX, wb, `Sayan_Goods_Turnover_Grouped_WH_${whLabel}.xlsx`);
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
        lastCreatedJobIdRef.current = null;
        setSchedTitle(`مرور گردش کالاهای فعال - ${selectedNames || selectedWarehouses.join('، ')}`);
        setIsScheduleModalOpen(true);
        if (!schedBaleGroup.trim() && !schedTgGroup.trim() && !schedWaGroup.trim()) {
            apiCall('/settings')
                .then((s: any) => {
                    if (!s) return;
                    if (!schedBaleGroup.trim() && s.warehouseBaleGroupId) setSchedBaleGroup(String(s.warehouseBaleGroupId));
                    if (!schedTgGroup.trim() && s.warehouseTelegramGroupId) setSchedTgGroup(String(s.warehouseTelegramGroupId));
                    if (!schedWaGroup.trim() && s.warehouseWhatsappGroupId) setSchedWaGroup(String(s.warehouseWhatsappGroupId));
                })
                .catch(() => {});
        }
        if (systemUsers.length === 0) {
            getUsers()
                .then((u) => { if (Array.isArray(u)) setSystemUsers(u); })
                .catch(() => {});
        }
    };

    const ensurePlatformEnabled = (pl: 'telegram' | 'bale' | 'whatsapp') => {
        setSchedPlatforms((prev) => (prev.includes(pl) ? prev : [...prev, pl]));
    };

    const collectEffectivePersonsAndPlatforms = () => {
        const persons: DirectPerson[] = [...schedPersons];
        const draftBale = manualPersonBale.trim();
        const draftTg = manualPersonTg.trim();
        const draftWa = manualPersonWa.trim();
        if (draftBale || draftTg || draftWa) {
            persons.push({
                id: `p_draft_${Date.now()}`,
                name: manualPersonName.trim() || 'گیرنده مستقیم',
                telegramChatId: draftTg,
                baleChatId: draftBale,
                whatsappNumber: draftWa
            });
        }
        const platformSet = new Set<'telegram' | 'bale' | 'whatsapp'>(schedPlatforms);
        if (parseGroupIdList(schedBaleGroup).length > 0 || persons.some((p) => Boolean(p.baleChatId?.trim()))) {
            platformSet.add('bale');
        }
        if (parseGroupIdList(schedTgGroup).length > 0 || persons.some((p) => Boolean(p.telegramChatId?.trim()))) {
            platformSet.add('telegram');
        }
        if (parseGroupIdList(schedWaGroup).length > 0 || persons.some((p) => Boolean(p.whatsappNumber?.trim()))) {
            platformSet.add('whatsapp');
        }
        const platforms = Array.from(platformSet);
        return {
            persons,
            platforms: platforms.length > 0 ? platforms : (['bale', 'telegram'] as ('telegram' | 'bale' | 'whatsapp')[]),
            baleIds: parseGroupIdList(schedBaleGroup),
            tgIds: parseGroupIdList(schedTgGroup),
            waIds: parseGroupIdList(schedWaGroup)
        };
    };

    const handleAddSystemUser = (u: User) => {
        const tg = String((u as any).telegramChatId || (u as any).telegramId || '').trim();
        const bale = String((u as any).baleChatId || (u as any).baleId || '').trim();
        const wa = String(u.phoneNumber || (u as any).phone || (u as any).whatsappNumber || '').trim();
        if (!tg && !bale && !wa) {
            toast.error(`برای ${u.fullName || u.username} هیچ شناسه تلگرام، بله یا شماره تماسی ثبت نشده است.`);
            return;
        }
        if (schedPersons.some((p) => p.userId === u.id)) return;
        if (bale) ensurePlatformEnabled('bale');
        if (tg) ensurePlatformEnabled('telegram');
        if (wa) ensurePlatformEnabled('whatsapp');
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
        if (!manualPersonTg.trim() && !manualPersonBale.trim() && !manualPersonWa.trim()) {
            toast.error('حداقل یک شناسه (تلگرام، بله یا شماره واتساپ) برای این شخص وارد نمایید.');
            return;
        }
        const bale = manualPersonBale.trim();
        const tg = manualPersonTg.trim();
        const wa = manualPersonWa.trim();
        if (bale) ensurePlatformEnabled('bale');
        if (tg) ensurePlatformEnabled('telegram');
        if (wa) ensurePlatformEnabled('whatsapp');
        setSchedPersons((prev) => [
            ...prev,
            {
                id: `p_${Date.now()}`,
                name: manualPersonName.trim() || 'گیرنده مستقیم',
                telegramChatId: tg,
                baleChatId: bale,
                whatsappNumber: wa
            }
        ]);
        setManualPersonName('');
        setManualPersonTg('');
        setManualPersonBale('');
        setManualPersonWa('');
    };

    const handleSendManualNow = async () => {
        const { persons, platforms, baleIds, tgIds, waIds } = collectEffectivePersonsAndPlatforms();
        const hasGroup = baleIds.length > 0 || tgIds.length > 0 || waIds.length > 0;
        if (!hasGroup && persons.length === 0) {
            toast.error('حداقل یک گروه یا یک شخص دریافت‌کننده مستقیم مشخص کنید.');
            return;
        }
        setSendingManual(true);
        try {
            const res: any = await apiCall('/sayan/goods-turnover/send-bot', {
                method: 'POST',
                body: {
                    warehouses: selectedWarehouses,
                    dateFrom: dateFrom.trim() || undefined,
                    dateTo: dateTo.trim() || undefined,
                    search: searchQuery.trim() || undefined,
                    onlyWithStock,
                    onlyNegative,
                    excludePartsItems: true,
                    botPlatforms: platforms,
                    telegramGroup: tgIds.join(', '),
                    baleGroup: baleIds.join(', '),
                    whatsappGroup: waIds.join(', '),
                    personalRecipients: persons,
                    attachPdf: true
                },
                timeoutMs: 180000,
                retries: 0
            });
            if (res && res.success === false) {
                throw new Error(res.error || 'ارسال به بات ناموفق بود.');
            }
            if (Array.isArray(res?.errors) && res.errors.length > 0) {
                toast(res?.message || `گزارش ارسال شد ولی برخی مقاصد خطا داشتند: ${res.errors.join(' | ')}`, { icon: '⚠️' });
            } else {
                toast.success(res?.message || 'گزارش با موفقیت به مقصدهای انتخاب‌شده ارسال شد.');
            }
        } catch (err: any) {
            toast.error(`خطا در ارسال دستی گزارش: ${err?.message || err}`);
        } finally {
            setSendingManual(false);
        }
    };

    const handleSaveBotSchedule = async (executeImmediately: boolean = false) => {
        if (!schedTitle.trim()) {
            toast.error('عنوان گزارش را وارد نمایید.');
            return;
        }
        const { persons, platforms, baleIds, tgIds, waIds } = collectEffectivePersonsAndPlatforms();
        const hasGroup = baleIds.length > 0 || tgIds.length > 0 || waIds.length > 0;
        if (!hasGroup && persons.length === 0) {
            toast.error('حداقل یک گروه یا یک شخص دریافت‌کننده مستقیم مشخص کنید.');
            return;
        }
        setSavingSchedule(true);
        try {
            const parts = (schedTime || '08:30').split(':').map((x) => parseInt(x, 10) || 0);
            const sendHour = Math.min(23, Math.max(0, parts[0] || 8));
            const sendMinute = Math.min(59, Math.max(0, parts[1] || 30));

            const jobPayload = {
                title: schedTitle.trim(),
                module: 'inventory',
                reportType: 'sayan_goods_turnover',
                selectedWarehouses,
                dateFrom: dateFrom.trim() || undefined,
                dateTo: dateTo.trim() || undefined,
                onlyWithStock,
                onlyNegative,
                botPlatforms: platforms,
                telegramGroup: tgIds.join(', '),
                baleGroup: baleIds.join(', '),
                whatsappGroup: waIds.join(', '),
                personalRecipients: persons,
                scheduleType: 'daily_custom',
                sendTime: `${String(sendHour).padStart(2, '0')}:${String(sendMinute).padStart(2, '0')}`,
                sendHour,
                sendMinute,
                cronExpression: `${sendMinute} ${sendHour} * * *`,
                attachPdf: true,
                attachExcel: false,
                attachImage: false,
                enabled: true
            };

            let targetJobId = lastCreatedJobIdRef.current;
            if (targetJobId) {
                await apiCall(`/report-delivery/jobs/${targetJobId}`, 'PUT', jobPayload);
            } else {
                const created: any = await apiCall('/report-delivery/jobs', 'POST', jobPayload);
                targetJobId = created?.id || null;
                lastCreatedJobIdRef.current = targetJobId;
            }

            if (executeImmediately && targetJobId) {
                const execRes: any = await apiCall('/report-delivery/execute-now', {
                    method: 'POST',
                    body: { jobId: targetJobId },
                    timeoutMs: 180000,
                    retries: 0
                });
                toast.success(execRes?.message || 'زمان‌بندی ثبت شد و گزارش همین لحظه از طریق بات ارسال گردید');
            } else {
                toast.success('زمان‌بندی ارسال خودکار در بخش آمار بات ثبت شد');
            }
            lastCreatedJobIdRef.current = null;
            setIsScheduleModalOpen(false);
        } catch (err: any) {
            toast.error(`خطا در ثبت زمان‌بندی بات: ${err?.message || err}`);
        } finally {
            setSavingSchedule(false);
        }
    };

    const renderDesktopGroupSection = (
        groupList: (GroupBucket & { _pageOffset?: number; _isContinuedFromPrev?: boolean; _continuesNext?: boolean })[],
        isPackagingSection: boolean
    ) => {
        if (!groupList.length) return null;

        return (
            <div className="overflow-x-auto rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900">
                <table className="w-full text-right text-xs border-collapse">
                    <thead>
                        <tr className={isPackagingSection
                            ? 'bg-amber-950 text-amber-50 dark:bg-amber-950/90'
                            : 'bg-slate-900 text-white dark:bg-zinc-950'
                        }>
                            <th className="p-2.5 text-center w-10">#</th>
                            <th className="p-2.5 cursor-pointer hover:opacity-90 whitespace-nowrap" onClick={() => handleSort('warehouseCode')}>
                                <span className="inline-flex items-center gap-1">انبار <ArrowUpDown className="w-3 h-3" /></span>
                            </th>
                            <th className="p-2.5 whitespace-nowrap">کد کالا</th>
                            <th className="p-2.5 cursor-pointer hover:opacity-90 whitespace-nowrap" onClick={() => handleSort('itemName')}>
                                <span className="inline-flex items-center gap-1">نام کالا و واحد <ArrowUpDown className="w-3 h-3" /></span>
                            </th>
                            <th className="p-2.5 text-left whitespace-nowrap">اول دوره</th>
                            <th className="p-2.5 text-left cursor-pointer hover:opacity-90 whitespace-nowrap" onClick={() => handleSort('inflowQty')}>
                                <span className="inline-flex items-center gap-1">وارده (+) <ArrowUpDown className="w-3 h-3" /></span>
                            </th>
                            <th className="p-2.5 text-left cursor-pointer hover:opacity-90 whitespace-nowrap" onClick={() => handleSort('outflowQty')}>
                                <span className="inline-flex items-center gap-1">صادره (-) <ArrowUpDown className="w-3 h-3" /></span>
                            </th>
                            <th className="p-2.5 text-left cursor-pointer hover:opacity-90 whitespace-nowrap" onClick={() => handleSort('netChangeQty')}>
                                <span className="inline-flex items-center gap-1">خالص گردش <ArrowUpDown className="w-3 h-3" /></span>
                            </th>
                            <th className="p-2.5 text-left cursor-pointer hover:opacity-90 whitespace-nowrap" onClick={() => handleSort('stockQty')}>
                                <span className="inline-flex items-center gap-1">مانده نهایی <ArrowUpDown className="w-3 h-3" /></span>
                            </th>
                            <th className="p-2.5 text-center whitespace-nowrap">اسناد</th>
                            <th className="p-2.5 text-center whitespace-nowrap">آخرین گردش</th>
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-zinc-800">
                        {groupList.map((grp) => {
                            const gKey = `${grp.sectionOrder}_${grp.groupCode}`;
                            const isCollapsed = Boolean(collapsedGroups[gKey]);

                            return (
                                <React.Fragment key={gKey}>
                                    <tr
                                        onClick={() => toggleGroupCollapse(gKey)}
                                        className={`cursor-pointer transition-colors ${
                                            isPackagingSection
                                                ? 'bg-amber-50/90 hover:bg-amber-100/80 dark:bg-amber-950/35 dark:hover:bg-amber-950/55 border-y border-amber-200 dark:border-amber-800/70'
                                                : 'bg-slate-100/90 hover:bg-slate-200/70 dark:bg-zinc-800/85 dark:hover:bg-zinc-800 border-y border-slate-200 dark:border-zinc-700'
                                        }`}
                                    >
                                        <td colSpan={4} className="p-2.5">
                                            <div className="flex items-center gap-2 min-h-[28px]">
                                                <span className="p-1 rounded-md bg-white/80 dark:bg-zinc-900/80 border border-slate-200 dark:border-zinc-700 text-slate-700 dark:text-slate-200">
                                                    {isCollapsed ? <ChevronLeft className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                                                </span>
                                                <div className="min-w-0">
                                                    <div className="flex items-center gap-2 flex-wrap">
                                                        <span className="text-xs font-black text-slate-900 dark:text-white">{grp.groupName}</span>
                                                        {grp._isContinuedFromPrev && (
                                                            <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-indigo-100 dark:bg-indigo-900/60 text-indigo-700 dark:text-indigo-200">
                                                                ادامه از صفحه قبل
                                                            </span>
                                                        )}
                                                        {grp._continuesNext && (
                                                            <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-900/60 text-amber-800 dark:text-amber-200">
                                                                ادامه در صفحه بعد
                                                            </span>
                                                        )}
                                                        <span className="text-[11px] font-bold text-slate-600 dark:text-slate-300">
                                                            {grp.majorCategoryName} · کد {grp.groupCode} · {fmtNum(grp.activeItemsCount, 0)} قلم · {grp.primaryUnit}
                                                        </span>
                                                    </div>
                                                </div>
                                            </div>
                                        </td>
                                        <td className="p-2.5 text-left font-mono tabular-nums font-bold text-slate-700 dark:text-slate-200" dir="ltr">
                                            {fmtNum(grp.totalOpening)}
                                        </td>
                                        <td className="p-2.5 text-left font-mono tabular-nums font-bold text-emerald-700 dark:text-emerald-400" dir="ltr">
                                            +{fmtNum(grp.totalInflow)}
                                        </td>
                                        <td className="p-2.5 text-left font-mono tabular-nums font-bold text-rose-700 dark:text-rose-400" dir="ltr">
                                            -{fmtNum(grp.totalOutflow)}
                                        </td>
                                        <td className={`p-2.5 text-left font-mono tabular-nums font-bold ${grp.totalNetChange < -0.0001 ? 'text-rose-700 dark:text-rose-400' : grp.totalNetChange > 0.0001 ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-500'}`} dir="ltr">
                                            {fmtSigned(grp.totalNetChange)}
                                        </td>
                                        <td className={`p-2.5 text-left font-mono tabular-nums font-black ${grp.totalStock < -0.0001 ? 'text-rose-700 dark:text-rose-300' : 'text-slate-900 dark:text-white'}`} dir="ltr">
                                            {fmtSigned(grp.totalStock)} <span className="text-[10px] font-sans font-semibold text-slate-500 dark:text-slate-400">{grp.primaryUnit}</span>
                                        </td>
                                        <td colSpan={2} className="p-2.5 text-center text-[10px] font-bold text-slate-500 dark:text-slate-400">
                                            {isCollapsed ? 'نمایش اقلام' : 'جمع کل گروه'}
                                        </td>
                                    </tr>

                                    {!isCollapsed && grp.items.map((it, itemIdx) => {
                                        const displayRowNum = (grp._pageOffset || 0) + itemIdx + 1;
                                        return (
                                            <tr key={`${it.warehouseCode}_${it.itemCode}`} className="hover:bg-slate-50 dark:hover:bg-zinc-800/50 transition-colors">
                                                <td className="p-2.5 text-center text-slate-500 dark:text-slate-400 font-mono tabular-nums">{fmtNum(displayRowNum, 0)}</td>
                                                <td className="p-2.5 whitespace-nowrap text-[11px] font-bold text-slate-700 dark:text-slate-300">
                                                    {it.warehouseName} ({it.warehouseCode})
                                                </td>
                                                <td className="p-2.5 font-mono tabular-nums text-[11px] text-slate-600 dark:text-slate-300">{it.itemCode}</td>
                                                <td className="p-2.5">
                                                    <div className="font-extrabold text-slate-900 dark:text-white">{it.itemName}</div>
                                                    <div className="text-[10px] text-slate-500 dark:text-slate-400">
                                                        {it.groupName} · واحد: {it.unitName || grp.primaryUnit}
                                                    </div>
                                                </td>
                                                <td className="p-2.5 text-left font-mono tabular-nums text-slate-700 dark:text-slate-300" dir="ltr">{fmtNum(it.openingQty)}</td>
                                                <td className="p-2.5 text-left font-mono tabular-nums font-bold text-emerald-700 dark:text-emerald-400" dir="ltr">+{fmtNum(it.inflowQty)}</td>
                                                <td className="p-2.5 text-left font-mono tabular-nums font-bold text-rose-700 dark:text-rose-400" dir="ltr">-{fmtNum(it.outflowQty)}</td>
                                                <td className={`p-2.5 text-left font-mono tabular-nums font-bold ${it.netChangeQty < 0 ? 'text-rose-600 dark:text-rose-400' : it.netChangeQty > 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-400'}`} dir="ltr">
                                                    {fmtSigned(it.netChangeQty)}
                                                </td>
                                                <td className={`p-2.5 text-left font-mono tabular-nums font-black ${it.stockQty < -0.0001 ? 'text-rose-700 dark:text-rose-300 bg-rose-50/70 dark:bg-rose-950/35' : it.stockQty > 0.0001 ? 'text-emerald-800 dark:text-emerald-300' : 'text-slate-400'}`} dir="ltr">
                                                    {fmtSigned(it.stockQty)} <span className="text-[10px] font-sans font-medium opacity-75">{it.unitName || grp.primaryUnit}</span>
                                                </td>
                                                <td className="p-2.5 text-center font-mono tabular-nums text-slate-600 dark:text-slate-300">{fmtNum(it.docsCount, 0)}</td>
                                                <td className="p-2.5 text-center font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400">{it.lastMoveShamsi}</td>
                                            </tr>
                                        );
                                    })}
                                </React.Fragment>
                            );
                        })}
                    </tbody>
                </table>
            </div>
        );
    };

    const renderMobileGroupSection = (
        groupList: (GroupBucket & { _pageOffset?: number; _isContinuedFromPrev?: boolean; _continuesNext?: boolean })[],
        isPackagingSection: boolean
    ) => {
        if (!groupList.length) return null;

        return (
            <div className="space-y-3">
                {groupList.map((grp) => {
                    const gKey = `${grp.sectionOrder}_${grp.groupCode}`;
                    const isCollapsed = Boolean(collapsedGroups[gKey]);

                    return (
                        <div
                            key={`m_${gKey}`}
                            className={`rounded-2xl border overflow-hidden ${
                                isPackagingSection
                                    ? 'border-amber-300 dark:border-amber-700/70 bg-amber-50/40 dark:bg-amber-950/15'
                                    : 'border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900'
                            }`}
                        >
                            <button
                                type="button"
                                onClick={() => toggleGroupCollapse(gKey)}
                                className={`w-full p-3.5 text-right flex items-center justify-between gap-2 min-h-[48px] cursor-pointer transition-colors ${
                                    isPackagingSection
                                        ? 'bg-amber-100/70 dark:bg-amber-950/45 border-b border-amber-200 dark:border-amber-800/70'
                                        : 'bg-slate-100/80 dark:bg-zinc-800/90 border-b border-slate-200 dark:border-zinc-700'
                                }`}
                            >
                                <div className="min-w-0">
                                    <div className="text-xs font-black text-slate-900 dark:text-white flex items-center gap-1.5 flex-wrap">
                                        <span className="truncate">{grp.groupName}</span>
                                        {grp._isContinuedFromPrev && (
                                            <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-indigo-100 dark:bg-indigo-900/60 text-indigo-700 dark:text-indigo-200">
                                                ادامه از قبل
                                            </span>
                                        )}
                                        {grp._continuesNext && (
                                            <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-900/60 text-amber-800 dark:text-amber-200">
                                                ادامه در بعد
                                            </span>
                                        )}
                                    </div>
                                    <div className="text-[10px] font-bold text-slate-600 dark:text-slate-300 mt-0.5">
                                        {grp.majorCategoryName} · کد {grp.groupCode} · {fmtNum(grp.activeItemsCount, 0)} قلم
                                    </div>
                                </div>
                                <div className="flex items-center gap-2 shrink-0">
                                    <div className="text-left" dir="ltr">
                                        <div className={`text-xs font-mono tabular-nums font-black ${grp.totalStock < -0.0001 ? 'text-rose-700 dark:text-rose-300' : 'text-slate-900 dark:text-white'}`}>
                                            {fmtSigned(grp.totalStock)}
                                        </div>
                                        <div className="text-[10px] text-slate-500 dark:text-slate-400">{grp.primaryUnit}</div>
                                    </div>
                                    {isCollapsed ? <ChevronLeft className="w-4 h-4 text-slate-500" /> : <ChevronDown className="w-4 h-4 text-slate-500" />}
                                </div>
                            </button>

                            {!isCollapsed && (
                                <div className="divide-y divide-slate-100 dark:divide-zinc-800">
                                    {grp.items.map((it) => (
                                        <div key={`m_${it.warehouseCode}_${it.itemCode}`} className="p-3 space-y-2 bg-white dark:bg-zinc-900">
                                            <div className="flex items-start justify-between gap-2">
                                                <div className="min-w-0">
                                                    <div className="text-xs font-black text-slate-900 dark:text-white leading-snug">{it.itemName}</div>
                                                    <div className="text-[10px] text-slate-500 dark:text-slate-400 font-mono mt-0.5">
                                                        {it.itemCode} · {it.warehouseName} ({it.warehouseCode})
                                                    </div>
                                                </div>
                                                <div className={`px-2 py-1 rounded-lg text-xs font-mono tabular-nums font-black shrink-0 ${
                                                    it.stockQty < -0.0001
                                                        ? 'bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border border-rose-300 dark:border-rose-800'
                                                        : 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800'
                                                }`} dir="ltr">
                                                    {fmtSigned(it.stockQty)} {it.unitName || grp.primaryUnit}
                                                </div>
                                            </div>
                                            <div className="grid grid-cols-3 gap-1.5 pt-1.5 border-t border-slate-100 dark:border-zinc-800 text-[11px]">
                                                <div>
                                                    <span className="text-[10px] text-slate-500 dark:text-slate-400 block">وارده (+)</span>
                                                    <span className="font-mono tabular-nums font-bold text-emerald-700 dark:text-emerald-400" dir="ltr">+{fmtNum(it.inflowQty)}</span>
                                                </div>
                                                <div>
                                                    <span className="text-[10px] text-slate-500 dark:text-slate-400 block">صادره (-)</span>
                                                    <span className="font-mono tabular-nums font-bold text-rose-700 dark:text-rose-400" dir="ltr">-{fmtNum(it.outflowQty)}</span>
                                                </div>
                                                <div>
                                                    <span className="text-[10px] text-slate-500 dark:text-slate-400 block">خالص گردش</span>
                                                    <span className={`font-mono tabular-nums font-bold ${it.netChangeQty < 0 ? 'text-rose-600 dark:text-rose-400' : 'text-blue-700 dark:text-blue-400'}`} dir="ltr">
                                                        {fmtSigned(it.netChangeQty)}
                                                    </span>
                                                </div>
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            )}
                        </div>
                    );
                })}
            </div>
        );
    };

    const hasAnyVisibleRows = mainGroups.length > 0 || packagingGroups.length > 0;

    // Flatten groups while preserving full group totals & row offsets, then paginate cleanly without long scroll
    const totalFilteredItems = orderedItems.length;
    const totalPages = Math.max(1, Math.ceil(totalFilteredItems / pageSize));
    const safeCurrentPage = Math.min(currentPage, totalPages);
    const pageStartIdx = (safeCurrentPage - 1) * pageSize;
    const pageEndIdx = Math.min(totalFilteredItems, pageStartIdx + pageSize);

    const buildPagedGroupSlice = (
        allGrps: GroupBucket[],
        globalBaseOffset: number
    ) => {
        const sliced: (GroupBucket & { _pageOffset: number; _isContinuedFromPrev: boolean; _continuesNext: boolean })[] = [];
        let cursor = globalBaseOffset;
        for (const grp of allGrps) {
            const grpStart = cursor;
            const grpEnd = cursor + grp.items.length;
            cursor = grpEnd;
            if (grpEnd <= pageStartIdx || grpStart >= pageEndIdx) continue;
            const sliceFrom = Math.max(0, pageStartIdx - grpStart);
            const sliceTo = Math.min(grp.items.length, pageEndIdx - grpStart);
            sliced.push({
                ...grp,
                items: grp.items.slice(sliceFrom, sliceTo),
                _pageOffset: grpStart + sliceFrom,
                _isContinuedFromPrev: sliceFrom > 0,
                _continuesNext: sliceTo < grp.items.length
            });
        }
        return sliced;
    };

    const mainItemsTotalCount = mainGroups.reduce((s, g) => s + g.items.length, 0);
    const pagedMainGroups = buildPagedGroupSlice(mainGroups, 0);
    const pagedPackagingGroups = buildPagedGroupSlice(packagingGroups, mainItemsTotalCount);

    const goToPage = (page: number) => {
        const target = Math.max(1, Math.min(totalPages, page));
        setCurrentPage(target);
        if (listTopRef.current) {
            listTopRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
    };

    const renderPaginationBar = (position: 'top' | 'bottom') => {
        if (!totalFilteredItems) return null;
        const pageNumbers: number[] = [];
        const windowStart = Math.max(1, safeCurrentPage - 2);
        const windowEnd = Math.min(totalPages, windowStart + 4);
        for (let p = Math.max(1, windowEnd - 4); p <= windowEnd; p++) {
            pageNumbers.push(p);
        }

        return (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 p-3 rounded-2xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800">
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600 dark:text-slate-300 font-bold">
                    <span>
                        نمایش ردیف <span className="font-mono text-slate-900 dark:text-white">{fmtNum(pageStartIdx + 1, 0)}</span> تا{' '}
                        <span className="font-mono text-slate-900 dark:text-white">{fmtNum(pageEndIdx, 0)}</span> از{' '}
                        <span className="font-mono text-indigo-700 dark:text-indigo-300">{fmtNum(totalFilteredItems, 0)}</span> قلم
                    </span>
                    <span className="text-slate-300 dark:text-zinc-700">|</span>
                    <span className="inline-flex items-center gap-1.5">
                        <span className="text-[11px]">تعداد در صفحه:</span>
                        <select
                            value={pageSize}
                            onChange={(e) => {
                                setPageSize(Number(e.target.value) || 25);
                                setCurrentPage(1);
                            }}
                            aria-label="تعداد ردیف در هر صفحه"
                            className="px-2 py-1 rounded-lg border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-800 text-xs font-mono font-bold text-slate-900 dark:text-white min-h-[34px]"
                        >
                            {[15, 25, 50, 100].map((sz) => (
                                <option key={sz} value={sz}>{fmtNum(sz, 0)}</option>
                            ))}
                        </select>
                    </span>
                </div>

                {totalPages > 1 && (
                    <div className="flex items-center justify-between sm:justify-end gap-1.5 flex-wrap">
                        <button
                            type="button"
                            onClick={() => goToPage(1)}
                            disabled={safeCurrentPage <= 1}
                            className="px-2 py-1.5 rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 disabled:opacity-35 cursor-pointer min-h-[38px] min-w-[38px] inline-flex items-center justify-center"
                            title="صفحه اول"
                            aria-label="صفحه اول"
                        >
                            <ChevronsRight className="w-4 h-4" />
                        </button>
                        <button
                            type="button"
                            onClick={() => goToPage(safeCurrentPage - 1)}
                            disabled={safeCurrentPage <= 1}
                            className="px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 disabled:opacity-35 cursor-pointer text-xs font-bold min-h-[38px] inline-flex items-center gap-1"
                        >
                            <ChevronRight className="w-4 h-4" />
                            <span>قبلی</span>
                        </button>

                        <div className="flex items-center gap-1">
                            {pageNumbers.map((p) => (
                                <button
                                    key={`${position}-p-${p}`}
                                    type="button"
                                    onClick={() => goToPage(p)}
                                    className={`min-w-[36px] min-h-[36px] px-2 rounded-xl text-xs font-mono font-black transition-all cursor-pointer border ${
                                        p === safeCurrentPage
                                            ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm'
                                            : 'bg-white dark:bg-zinc-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-zinc-700 hover:bg-slate-100 dark:hover:bg-zinc-800'
                                    }`}
                                >
                                    {fmtNum(p, 0)}
                                </button>
                            ))}
                        </div>

                        <button
                            type="button"
                            onClick={() => goToPage(safeCurrentPage + 1)}
                            disabled={safeCurrentPage >= totalPages}
                            className="px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 disabled:opacity-35 cursor-pointer text-xs font-bold min-h-[38px] inline-flex items-center gap-1"
                        >
                            <span>بعدی</span>
                            <ChevronLeft className="w-4 h-4" />
                        </button>
                        <button
                            type="button"
                            onClick={() => goToPage(totalPages)}
                            disabled={safeCurrentPage >= totalPages}
                            className="px-2 py-1.5 rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 disabled:opacity-35 cursor-pointer min-h-[38px] min-w-[38px] inline-flex items-center justify-center"
                            title="صفحه آخر"
                            aria-label="صفحه آخر"
                        >
                            <ChevronsLeft className="w-4 h-4" />
                        </button>
                    </div>
                )}
            </div>
        );
    };

    return (
        <div className="p-3 sm:p-6 space-y-4 sm:space-y-5 dir-rtl text-right">
            {/* Header Banner */}
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 bg-gradient-to-l from-indigo-50 via-blue-50/60 to-white dark:from-zinc-800 dark:via-zinc-900 dark:to-zinc-900 p-4 rounded-2xl border border-indigo-100 dark:border-zinc-700">
                <div className="space-y-1">
                    <div className="flex items-center gap-2.5 flex-wrap">
                        <div className="p-2 rounded-xl bg-indigo-600 text-white shrink-0">
                            <Warehouse className="w-5 h-5" />
                        </div>
                        <h2 className="text-sm sm:text-lg font-black text-slate-900 dark:text-white">
                            مرور گردش کالاهای فعال انبارها (سایان ERP)
                        </h2>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-300">
                        تفکیک خودکار بر اساس گروه‌های کالا · بدون انبار ملزومات و قطعات (کد ۱۴ و ۱۸) · بخش مواد کمکی بسته‌بندی در انتهای گزارش جدا شده است
                    </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                    <button
                        type="button"
                        onClick={() => fetchTurnover()}
                        disabled={loading}
                        className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black flex items-center gap-1.5 transition-all cursor-pointer disabled:opacity-50 min-h-[44px] whitespace-nowrap shrink-0"
                    >
                        <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
                        <span>استعلام زنده سایان</span>
                    </button>

                    <button
                        type="button"
                        onClick={openScheduleModal}
                        className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black flex items-center gap-1.5 transition-all cursor-pointer min-h-[44px] whitespace-nowrap shrink-0"
                    >
                        <Bot className="w-4 h-4" />
                        <span>زمان‌بندی ارسال در بات</span>
                    </button>

                    <button
                        type="button"
                        onClick={handleExportPdf}
                        disabled={exportingPdf || !orderedItems.length}
                        className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-900 dark:bg-zinc-700 dark:hover:bg-zinc-600 text-white text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer disabled:opacity-40 min-h-[44px] whitespace-nowrap shrink-0"
                    >
                        {exportingPdf ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Printer className="w-3.5 h-3.5" />}
                        <span>خروجی PDF</span>
                    </button>

                    <button
                        type="button"
                        onClick={handleExportExcel}
                        disabled={!orderedItems.length}
                        className="px-3.5 py-2 rounded-xl bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/50 dark:hover:bg-emerald-950 text-emerald-800 dark:text-emerald-200 border border-emerald-200 dark:border-emerald-800 text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer disabled:opacity-40 min-h-[44px] whitespace-nowrap shrink-0"
                    >
                        <FileSpreadsheet className="w-3.5 h-3.5" />
                        <span>اکسل</span>
                    </button>
                </div>
            </div>

            {/* Warehouse Quick Presets + Filters */}
            <div className="bg-slate-50/90 dark:bg-zinc-800/50 rounded-2xl border border-slate-200 dark:border-zinc-700 p-3.5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-xs font-black text-slate-800 dark:text-slate-200">
                        <Filter className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                        <span>انتخاب انبارها (تجمیعی یا تکی):</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                        <button
                            type="button"
                            onClick={() => applyPreset(['11', '12'])}
                            className={`px-3 py-2 rounded-xl text-[11px] font-black transition-all cursor-pointer border min-h-[40px] whitespace-nowrap ${
                                selectedWarehouses.length === 2 && selectedWarehouses.includes('11') && selectedWarehouses.includes('12')
                                    ? 'bg-indigo-600 text-white border-indigo-600'
                                    : 'bg-white dark:bg-zinc-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-zinc-700 hover:border-indigo-400'
                            }`}
                        >
                            هر دو: انبار کارخانه + انبار تولید
                        </button>
                        <button
                            type="button"
                            onClick={() => applyPreset(['11'])}
                            className={`px-3 py-2 rounded-xl text-[11px] font-black transition-all cursor-pointer border min-h-[40px] whitespace-nowrap ${
                                selectedWarehouses.length === 1 && selectedWarehouses[0] === '11'
                                    ? 'bg-blue-600 text-white border-blue-600'
                                    : 'bg-white dark:bg-zinc-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-zinc-700 hover:border-blue-400'
                            }`}
                        >
                            فقط انبار کارخانه (۱۱)
                        </button>
                        <button
                            type="button"
                            onClick={() => applyPreset(['12'])}
                            className={`px-3 py-2 rounded-xl text-[11px] font-black transition-all cursor-pointer border min-h-[40px] whitespace-nowrap ${
                                selectedWarehouses.length === 1 && selectedWarehouses[0] === '12'
                                    ? 'bg-purple-600 text-white border-purple-600'
                                    : 'bg-white dark:bg-zinc-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-zinc-700 hover:border-purple-400'
                            }`}
                        >
                            فقط انبار تولید (۱۲)
                        </button>
                    </div>
                </div>

                {/* All non-parts active warehouses */}
                <div className="flex flex-wrap items-center gap-2">
                    {warehouses.map((wh) => {
                        const active = selectedWarehouses.includes(wh.code);
                        return (
                            <button
                                key={wh.code}
                                type="button"
                                onClick={() => toggleWarehouse(wh.code)}
                                className={`px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 border transition-all cursor-pointer min-h-[40px] whitespace-nowrap ${
                                    active
                                        ? 'bg-indigo-100 dark:bg-indigo-950/60 text-indigo-800 dark:text-indigo-200 border-indigo-400 dark:border-indigo-600'
                                        : 'bg-white dark:bg-zinc-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-zinc-700 hover:bg-slate-100 dark:hover:bg-zinc-800'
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
                            className="w-full pr-9 pl-8 py-2.5 rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs font-bold text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-indigo-500 min-h-[42px]"
                        />
                        <Search className="w-4 h-4 text-slate-400 absolute right-3 top-3" />
                        {searchQuery && (
                            <button type="button" onClick={() => setSearchQuery('')} className="absolute left-2.5 top-3 text-slate-400 hover:text-slate-600 cursor-pointer">
                                <X className="w-3.5 h-3.5" />
                            </button>
                        )}
                    </div>

                    <input
                        type="text"
                        value={dateFrom}
                        onChange={(e) => setDateFrom(e.target.value)}
                        placeholder="از تاریخ شمسی (مثلاً 1405/01/01)"
                        className="px-3 py-2.5 rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs font-mono text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-indigo-500 min-h-[42px]"
                        dir="ltr"
                    />

                    <input
                        type="text"
                        value={dateTo}
                        onChange={(e) => setDateTo(e.target.value)}
                        placeholder="تا تاریخ شمسی (پیش‌فرض امروز)"
                        className="px-3 py-2.5 rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs font-mono text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-indigo-500 min-h-[42px]"
                        dir="ltr"
                    />

                    <div className="flex items-center gap-2">
                        <label className="flex items-center gap-1.5 text-[11px] font-bold text-slate-700 dark:text-slate-200 cursor-pointer select-none bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-700 rounded-xl px-2.5 py-2.5 flex-1 justify-center min-h-[42px]">
                            <input
                                type="checkbox"
                                checked={onlyWithStock}
                                onChange={(e) => {
                                    const checked = e.target.checked;
                                    const nextNeg = checked ? false : onlyNegative;
                                    setOnlyWithStock(checked);
                                    if (checked) setOnlyNegative(false);
                                    fetchTurnover(selectedWarehouses, { onlyWithStock: checked, onlyNegative: nextNeg });
                                }}
                                className="w-3.5 h-3.5 rounded text-indigo-600"
                            />
                            <span>دارای مانده</span>
                        </label>
                        <label className="flex items-center gap-1.5 text-[11px] font-bold text-rose-700 dark:text-rose-300 cursor-pointer select-none bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 rounded-xl px-2.5 py-2.5 flex-1 justify-center min-h-[42px]">
                            <input
                                type="checkbox"
                                checked={onlyNegative}
                                onChange={(e) => {
                                    const checked = e.target.checked;
                                    const nextStock = checked ? false : onlyWithStock;
                                    setOnlyNegative(checked);
                                    if (checked) setOnlyWithStock(false);
                                    fetchTurnover(selectedWarehouses, { onlyWithStock: nextStock, onlyNegative: checked });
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

            {/* KPI Cards: Main Production Materials/Products Separated Cleanly from Packaging */}
            {report && (
                <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-2.5 sm:gap-3">
                    <div className="p-3.5 rounded-2xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800">
                        <div className="text-[11px] font-bold text-slate-500 dark:text-slate-400 flex items-center justify-between">
                            <span>مواد اولیه و محصولات</span>
                            <Package className="w-4 h-4 text-indigo-500" />
                        </div>
                        <div className="text-lg font-black tabular-nums text-slate-900 dark:text-white mt-1">
                            {fmtNum(mainSummary.activeItemsCount, 0)} <span className="text-xs font-bold text-slate-400">قلم</span>
                        </div>
                        <div className="text-[10px] font-bold mt-1 text-slate-500 dark:text-slate-400">
                            <span className="text-emerald-600 dark:text-emerald-400">مثبت {fmtNum(mainSummary.positiveItemsCount, 0)}</span>
                            <span> · </span>
                            <span className="text-rose-600 dark:text-rose-400">منفی {fmtNum(mainSummary.negativeItemsCount, 0)}</span>
                        </div>
                    </div>

                    <div className="p-3.5 rounded-2xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/60">
                        <div className="text-[11px] font-bold text-emerald-700 dark:text-emerald-300 flex items-center justify-between">
                            <span>وارده مواد و محصول (+)</span>
                            <TrendingUp className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                        </div>
                        <div className="text-base sm:text-lg font-black tabular-nums text-emerald-800 dark:text-emerald-200 mt-1 font-mono" dir="ltr">
                            +{fmtNum(mainSummary.totalInflow)} kg
                        </div>
                        <div className="text-[10px] text-emerald-700/80 dark:text-emerald-400 mt-1">اول دوره: {fmtNum(mainSummary.totalOpening)} ک‌گ</div>
                    </div>

                    <div className="p-3.5 rounded-2xl bg-rose-50/70 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/60">
                        <div className="text-[11px] font-bold text-rose-700 dark:text-rose-300 flex items-center justify-between">
                            <span>صادره مواد و محصول (-)</span>
                            <TrendingDown className="w-4 h-4 text-rose-600 dark:text-rose-400" />
                        </div>
                        <div className="text-base sm:text-lg font-black tabular-nums text-rose-800 dark:text-rose-200 mt-1 font-mono" dir="ltr">
                            -{fmtNum(mainSummary.totalOutflow)} kg
                        </div>
                        <div className="text-[10px] text-rose-700/80 dark:text-rose-400 mt-1">خروج از انبار</div>
                    </div>

                    <div className={`p-3.5 rounded-2xl border ${
                        mainSummary.totalNetChange < -0.0001
                            ? 'bg-amber-50/80 dark:bg-amber-950/30 border-amber-300 dark:border-amber-800'
                            : 'bg-blue-50/80 dark:bg-blue-950/30 border-blue-200 dark:border-blue-800'
                    }`}>
                        <div className="text-[11px] font-bold text-slate-700 dark:text-slate-300">خالص گردش وزنی اصلی</div>
                        <div className={`text-base sm:text-lg font-black tabular-nums mt-1 font-mono ${mainSummary.totalNetChange < 0 ? 'text-rose-700 dark:text-rose-300' : 'text-blue-800 dark:text-blue-200'}`} dir="ltr">
                            {fmtSigned(mainSummary.totalNetChange)} kg
                        </div>
                        <div className="text-[10px] font-bold mt-1 text-slate-600 dark:text-slate-400">
                            {mainSummary.totalNetChange >= 0 ? 'تراز گردش مثبت' : 'تراز گردش منفی'}
                        </div>
                    </div>

                    <div className={`p-3.5 rounded-2xl border-2 ${
                        mainSummary.totalStock < -0.0001
                            ? 'bg-rose-100/80 dark:bg-rose-950/50 border-rose-400 dark:border-rose-700'
                            : 'bg-indigo-50/90 dark:bg-indigo-950/40 border-indigo-400 dark:border-indigo-700'
                    }`}>
                        <div className="text-[11px] font-black text-slate-800 dark:text-slate-200">تراز نهایی وزنی اصلی</div>
                        <div className={`text-base sm:text-lg font-black tabular-nums mt-1 font-mono ${mainSummary.totalStock < 0 ? 'text-rose-700 dark:text-rose-300' : 'text-indigo-800 dark:text-indigo-200'}`} dir="ltr">
                            {fmtSigned(mainSummary.totalStock)} kg
                        </div>
                        <div className="text-[10px] font-bold text-slate-600 dark:text-slate-400 mt-1">
                            {report?.meta?.dateFromShamsi} تا {report?.meta?.dateToShamsi}
                        </div>
                    </div>

                    <button
                        type="button"
                        onClick={() => setSectionFilter((prev) => prev === 'packaging' ? 'all' : 'packaging')}
                        className="p-3.5 rounded-2xl bg-amber-50/90 dark:bg-amber-950/35 border border-amber-300 dark:border-amber-700/80 text-right hover:bg-amber-100/80 dark:hover:bg-amber-950/55 transition-colors cursor-pointer"
                    >
                        <div className="text-[11px] font-black text-amber-900 dark:text-amber-200 flex items-center justify-between">
                            <span>مواد کمکی بسته‌بندی</span>
                            <Box className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                        </div>
                        <div className="text-lg font-black tabular-nums text-amber-950 dark:text-amber-100 mt-1">
                            {fmtNum(packagingSummary.activeItemsCount, 0)} <span className="text-xs font-bold text-amber-700 dark:text-amber-300">قلم</span>
                        </div>
                        <div className="text-[10px] font-bold text-amber-800/90 dark:text-amber-300 mt-1 truncate">
                            کارتن، دوک و ... (انتهای گزارش)
                        </div>
                    </button>
                </div>
            )}

            {/* Per-Warehouse Rollup Strip */}
            {report && visibleByWarehouse.length > 0 && (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                    {visibleByWarehouse.map((w) => {
                        const whMainStock = w.mainTotalStock !== undefined ? w.mainTotalStock : w.totalStock;
                        return (
                            <div key={w.warehouseCode} className="p-3.5 rounded-2xl bg-slate-50 dark:bg-zinc-800/60 border border-slate-200 dark:border-zinc-700 flex flex-col gap-1.5">
                                <div className="flex items-center justify-between">
                                    <span className="text-xs font-black text-slate-900 dark:text-white">
                                        {w.warehouseName} · کد {w.warehouseCode}
                                    </span>
                                    <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400">
                                        {fmtNum(w.activeItemsCount, 0)} قلم فعال
                                    </span>
                                </div>
                                <div className="grid grid-cols-3 gap-1.5 text-[11px] pt-1.5 border-t border-slate-200/70 dark:border-zinc-700">
                                    <div>
                                        <span className="text-slate-500 dark:text-slate-400 block text-[10px]">وارده کل (+)</span>
                                        <span className="font-mono tabular-nums font-bold text-emerald-700 dark:text-emerald-400" dir="ltr">+{fmtNum(w.totalInflow)}</span>
                                    </div>
                                    <div>
                                        <span className="text-slate-500 dark:text-slate-400 block text-[10px]">صادره کل (-)</span>
                                        <span className="font-mono tabular-nums font-bold text-rose-700 dark:text-rose-400" dir="ltr">-{fmtNum(w.totalOutflow)}</span>
                                    </div>
                                    <div>
                                        <span className="text-slate-500 dark:text-slate-400 block text-[10px]">مانده مواد و محصول</span>
                                        <span className={`font-mono tabular-nums font-black ${whMainStock < 0 ? 'text-rose-700 dark:text-rose-400' : 'text-indigo-700 dark:text-indigo-300'}`} dir="ltr">
                                            {fmtSigned(whMainStock)} ک‌گ
                                        </span>
                                    </div>
                                </div>
                            </div>
                        );
                    })}
                </div>
            )}

            {/* Category Segmentation Tabs + Group Expand/Collapse Controls */}
            {!loading && normalizedItems.length > 0 && (
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 bg-white dark:bg-zinc-900 p-2.5 rounded-2xl border border-slate-200 dark:border-zinc-800">
                    <div className="flex flex-wrap items-center gap-1.5">
                        {([
                            { id: 'all', label: `همه گروه‌ها (${fmtNum(sectionCounts.all, 0)})` },
                            { id: 'raw', label: `مواد اولیه (${fmtNum(sectionCounts.raw, 0)})` },
                            { id: 'product', label: `محصولات (${fmtNum(sectionCounts.product, 0)})` },
                            { id: 'packaging', label: `مواد کمکی بسته‌بندی (${fmtNum(sectionCounts.packaging, 0)})` }
                        ] as { id: SectionFilter; label: string }[]).map((tab) => {
                            const active = sectionFilter === tab.id;
                            return (
                                <button
                                    key={tab.id}
                                    type="button"
                                    onClick={() => setSectionFilter(tab.id)}
                                    className={`px-3 py-2 rounded-xl text-xs font-bold transition-colors cursor-pointer min-h-[40px] whitespace-nowrap shrink-0 ${
                                        active
                                            ? (tab.id === 'packaging'
                                                ? 'bg-amber-600 text-white'
                                                : 'bg-indigo-600 text-white')
                                            : 'bg-slate-100 dark:bg-zinc-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-zinc-700'
                                    }`}
                                >
                                    {tab.label}
                                </button>
                            );
                        })}
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                        <button
                            type="button"
                            onClick={() => setAllGroupsCollapsed(false)}
                            className="px-3 py-2 rounded-xl text-[11px] font-bold bg-slate-100 dark:bg-zinc-800 hover:bg-slate-200 dark:hover:bg-zinc-700 text-slate-700 dark:text-slate-200 cursor-pointer min-h-[38px] whitespace-nowrap"
                        >
                            باز کردن همه گروه‌ها
                        </button>
                        <button
                            type="button"
                            onClick={() => setAllGroupsCollapsed(true)}
                            className="px-3 py-2 rounded-xl text-[11px] font-bold bg-slate-100 dark:bg-zinc-800 hover:bg-slate-200 dark:hover:bg-zinc-700 text-slate-700 dark:text-slate-200 cursor-pointer min-h-[38px] whitespace-nowrap"
                        >
                            جمع کردن گروه‌ها
                        </button>
                    </div>
                </div>
            )}

            {/* Loading State */}
            {loading && (
                <div className="py-12 text-center text-slate-500 dark:text-slate-400 text-xs font-bold flex flex-col items-center gap-2">
                    <RefreshCw className="w-7 h-7 animate-spin text-indigo-600" />
                    <span>در حال استعلام مرور گردش کالاهای فعال از پایگاه داده سایان ERP...</span>
                </div>
            )}

            {/* Anchor + Top Pagination Bar */}
            {!loading && hasAnyVisibleRows && (
                <div ref={listTopRef} className="scroll-mt-20">
                    {renderPaginationBar('top')}
                </div>
            )}

            {/* Main Sections: Production & Raw Material Groups FIRST */}
            {!loading && pagedMainGroups.length > 0 && (
                <section className="space-y-3" aria-label="بخش مواد اولیه و محصولات">
                    <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-2xl bg-indigo-50/80 dark:bg-indigo-950/35 border border-indigo-200 dark:border-indigo-800/70">
                        <div className="flex items-center gap-2">
                            <Layers className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
                            <h3 className="text-xs sm:text-sm font-black text-slate-900 dark:text-white">
                                دسته‌بندی گروه‌های مواد اولیه و محصولات
                            </h3>
                        </div>
                        <div className="text-[11px] font-bold text-slate-600 dark:text-slate-300">
                            {fmtNum(mainGroups.length, 0)} گروه · {fmtNum(mainGroups.reduce((s, g) => s + g.activeItemsCount, 0), 0)} قلم
                        </div>
                    </div>

                    <div className="hidden md:block">
                        {renderDesktopGroupSection(pagedMainGroups, false)}
                    </div>
                    <div className="md:hidden">
                        {renderMobileGroupSection(pagedMainGroups, false)}
                    </div>
                </section>
            )}

            {/* Packaging & Auxiliary Materials Section: ALWAYS SEPARATED AT THE VERY END */}
            {!loading && pagedPackagingGroups.length > 0 && (
                <section
                    className={`space-y-3 ${pagedMainGroups.length > 0 ? 'mt-6 pt-6 border-t-2 border-amber-300/80 dark:border-amber-700/70' : ''}`}
                    aria-label="بخش مواد کمکی بسته‌بندی"
                >
                    <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-3 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-700/80">
                        <div className="flex items-center gap-2">
                            <Box className="w-4 h-4 text-amber-700 dark:text-amber-300 shrink-0" />
                            <div>
                                <h3 className="text-xs sm:text-sm font-black text-amber-950 dark:text-amber-100">
                                    بخش انتهایی: انبار مواد کمکی و بسته‌بندی (کارتن، دوک، آداپتور و سایر ملزومات)
                                </h3>
                                <p className="text-[11px] text-amber-800 dark:text-amber-300">
                                    جدا شده از وزن نخ و مواد اولیه جهت دقت کامل در گزارش‌گیری انبار
                                </p>
                            </div>
                        </div>
                        <div className="text-[11px] font-black text-amber-900 dark:text-amber-200">
                            {fmtNum(packagingGroups.length, 0)} گروه · {fmtNum(packagingGroups.reduce((s, g) => s + g.activeItemsCount, 0), 0)} قلم
                        </div>
                    </div>

                    <div className="hidden md:block">
                        {renderDesktopGroupSection(pagedPackagingGroups, true)}
                    </div>
                    <div className="md:hidden">
                        {renderMobileGroupSection(pagedPackagingGroups, true)}
                    </div>
                </section>
            )}

            {/* Bottom Pagination Bar */}
            {!loading && hasAnyVisibleRows && totalPages > 1 && renderPaginationBar('bottom')}

            {!loading && !hasAnyVisibleRows && !errorMsg && (
                <div className="py-12 text-center bg-slate-50 dark:bg-zinc-800/40 rounded-2xl border border-dashed border-slate-300 dark:border-zinc-700 text-xs text-slate-500 dark:text-slate-400 font-bold">
                    هیچ کالای فعالی با فیلترهای فعلی یافت نشد.
                </div>
            )}

            {/* Quick Bot Auto-Schedule Modal */}
            {isScheduleModalOpen && createPortal(
                <div className="fixed inset-0 bg-slate-900/75 backdrop-blur-sm z-[100000015] flex items-center justify-center p-3 sm:p-4 dir-rtl">
                    <div
                        onClick={(e) => e.stopPropagation()}
                        onMouseDown={(e) => e.stopPropagation()}
                        className="bg-white dark:bg-zinc-900 rounded-3xl max-w-xl w-full max-h-[92vh] flex flex-col shadow-2xl border border-slate-200 dark:border-zinc-700 overflow-hidden text-right"
                    >
                        <div className="p-4 sm:p-5 border-b border-slate-100 dark:border-zinc-800 flex items-center justify-between bg-slate-900 text-white shrink-0">
                            <div className="flex items-center gap-2">
                                <Bot className="w-5 h-5 text-emerald-400" />
                                <h3 className="text-sm font-black text-white">زمان‌بندی ارسال خودکار مرور گردش کالاها در بات</h3>
                            </div>
                            <button type="button" onClick={() => setIsScheduleModalOpen(false)} className="p-1.5 text-slate-300 hover:text-white cursor-pointer">
                                <X className="w-5 h-5" />
                            </button>
                        </div>

                        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4 text-xs">
                            <div className="p-3 rounded-2xl bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800 text-indigo-900 dark:text-indigo-200 font-bold">
                                انبارهای انتخاب‌شده برای این زمان‌بندی: {warehouses.filter((w) => selectedWarehouses.includes(w.code)).map((w) => `${w.name} (${w.code})`).join(' + ')}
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
                                        className="w-full p-2.5 rounded-xl border border-blue-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 font-mono font-black text-center text-slate-900 dark:text-white"
                                    />
                                </div>
                            </div>

                            {/* Platforms */}
                            <div className="flex flex-wrap items-center gap-3 p-2.5 rounded-xl bg-slate-50 dark:bg-zinc-800/60 border border-slate-200 dark:border-zinc-700">
                                <span className="font-bold text-slate-700 dark:text-slate-300">پیام‌رسان‌ها:</span>
                                {(['bale', 'telegram', 'whatsapp'] as const).map((pl) => (
                                    <label key={pl} className="flex items-center gap-1.5 font-bold cursor-pointer text-slate-800 dark:text-slate-200">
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

                            {/* Multi-Group Targets */}
                            <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-zinc-800/50 border border-slate-200 dark:border-zinc-700 space-y-3">
                                <div className="font-black text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                                    <Users className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                                    <span>گروه‌های مقصد (امکان ثبت چند گروه همزمان برای هر پیام‌رسان):</span>
                                </div>
                                <MultiGroupIdInput
                                    label="گروه‌های بله"
                                    value={schedBaleGroup}
                                    onChange={(v) => {
                                        setSchedBaleGroup(v);
                                        if (parseGroupIdList(v).length > 0) ensurePlatformEnabled('bale');
                                    }}
                                    placeholder="مثلاً: 5647872444 یا @bale_group"
                                    accent="emerald"
                                />
                                <MultiGroupIdInput
                                    label="گروه‌های تلگرام"
                                    value={schedTgGroup}
                                    onChange={(v) => {
                                        setSchedTgGroup(v);
                                        if (parseGroupIdList(v).length > 0) ensurePlatformEnabled('telegram');
                                    }}
                                    placeholder="مثلاً: -100123456789 یا @telegram_group"
                                    accent="blue"
                                />
                                <MultiGroupIdInput
                                    label="گروه‌ها / شماره‌های واتساپ"
                                    value={schedWaGroup}
                                    onChange={(v) => {
                                        setSchedWaGroup(v);
                                        if (parseGroupIdList(v).length > 0) ensurePlatformEnabled('whatsapp');
                                    }}
                                    placeholder="مثلاً: 12036301234567890@g.us"
                                    accent="green"
                                />
                            </div>

                            {/* Direct Personal Recipients */}
                            <div className="p-3 rounded-2xl bg-emerald-50/60 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-800 space-y-2.5">
                                <div className="font-black text-emerald-900 dark:text-emerald-200 flex items-center gap-1.5">
                                    <UserPlus className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                                    <span>اشخاص دریافت‌کننده مستقیم (علاوه بر گروه):</span>
                                </div>

                                {schedPersons.length > 0 && (
                                    <div className="flex flex-wrap gap-1.5">
                                        {schedPersons.map((p) => (
                                            <span key={p.id} className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-white dark:bg-zinc-800 border border-emerald-300 dark:border-emerald-700 text-[11px] font-bold text-slate-800 dark:text-slate-100">
                                                <span>{p.name}</span>
                                                {p.baleChatId && <span className="text-[10px] font-mono text-emerald-600 dark:text-emerald-400">بله:{p.baleChatId}</span>}
                                                {p.telegramChatId && <span className="text-[10px] font-mono text-blue-600 dark:text-blue-400">تل:{p.telegramChatId}</span>}
                                                {p.whatsappNumber && <span className="text-[10px] font-mono text-green-600 dark:text-green-400">واتساپ:{p.whatsappNumber}</span>}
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
                                        {systemUsers.map((u) => {
                                            const hasBale = Boolean((u as any).baleChatId || (u as any).baleId);
                                            const hasTg = Boolean((u as any).telegramChatId || (u as any).telegramId);
                                            const hasWa = Boolean(u.phoneNumber || (u as any).phone || (u as any).whatsappNumber);
                                            const tags = [hasBale ? 'بله' : '', hasTg ? 'تلگرام' : '', hasWa ? 'واتساپ' : ''].filter(Boolean);
                                            return (
                                                <option key={u.id} value={u.id}>
                                                    {u.fullName || u.username}{tags.length > 0 ? ` (${tags.join('، ')})` : ''}
                                                </option>
                                            );
                                        })}
                                    </select>
                                )}

                                <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5">
                                    <input
                                        type="text"
                                        value={manualPersonName}
                                        onChange={(e) => setManualPersonName(e.target.value)}
                                        placeholder="نام شخص"
                                        className="p-2 rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-slate-900 dark:text-white"
                                    />
                                    <input
                                        type="text"
                                        value={manualPersonBale}
                                        onChange={(e) => setManualPersonBale(e.target.value)}
                                        placeholder="آیدی بله"
                                        className="p-2 rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 font-mono text-left dir-ltr text-slate-900 dark:text-white"
                                    />
                                    <input
                                        type="text"
                                        value={manualPersonTg}
                                        onChange={(e) => setManualPersonTg(e.target.value)}
                                        placeholder="آیدی تلگرام"
                                        className="p-2 rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 font-mono text-left dir-ltr text-slate-900 dark:text-white"
                                    />
                                    <input
                                        type="text"
                                        value={manualPersonWa}
                                        onChange={(e) => setManualPersonWa(e.target.value)}
                                        placeholder="شماره واتساپ"
                                        className="p-2 rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 font-mono text-left dir-ltr text-slate-900 dark:text-white"
                                    />
                                    <button
                                        type="button"
                                        onClick={handleAddManualPerson}
                                        className="col-span-2 sm:col-span-1 px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black cursor-pointer"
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
                                className="px-4 py-2 rounded-xl bg-slate-200 dark:bg-zinc-800 text-slate-700 dark:text-slate-200 font-bold text-xs cursor-pointer min-h-[40px]"
                            >
                                انصراف
                            </button>
                            <button
                                type="button"
                                disabled={sendingManual || savingSchedule}
                                onClick={handleSendManualNow}
                                className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-black text-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50 min-h-[40px]"
                            >
                                {sendingManual ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                                <span>{sendingManual ? 'در حال ارسال...' : 'ارسال دستی الان'}</span>
                            </button>
                            <button
                                type="button"
                                disabled={savingSchedule || sendingManual}
                                onClick={() => handleSaveBotSchedule(false)}
                                className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-black text-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50 min-h-[40px]"
                            >
                                <Clock className="w-4 h-4" />
                                <span>ثبت زمان‌بندی خودکار</span>
                            </button>
                            <button
                                type="button"
                                disabled={savingSchedule || sendingManual}
                                onClick={() => handleSaveBotSchedule(true)}
                                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50 min-h-[40px]"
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
