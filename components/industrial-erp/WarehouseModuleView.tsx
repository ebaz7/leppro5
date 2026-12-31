import React, { useState, useEffect, useMemo, useDeferredValue, useRef, startTransition } from 'react';
import {
  Boxes,
  Plus,
  Trash2,
  Edit2,
  CheckCircle2,
  Clock,
  Printer,
  Search,
  Eye,
  FileText,
  Truck,
  ArrowRightLeft,
  RotateCcw,
  Check,
  X,
  AlertCircle,
  Warehouse as WhIcon,
  Layers,
  BarChart3,
  Hash,
  Download,
  Lock,
  Calculator,
  AlertTriangle,
  SlidersHorizontal,
  PackagePlus,
  BookOpen,
  Folder,
  FolderOpen,
  FolderPlus,
  Home,
  ChevronLeft,
  ChevronDown,
  ArrowRight,
  RefreshCw,
  Power,
  List,
  Package
} from 'lucide-react';
import {
  ErpSubViewId,
  IndustrialErpState,
  ErpCompanySummary,
  ErpWarehouse,
  ErpWarehouseGroup,
  ErpCommodityGroup,
  ErpItem,
  ErpCartonLabel,
  ErpProductionVoucher,
  ErpWarehouseDocument,
  ErpWarehouseDocType,
  ErpWarehouseDocItemLine,
  ErpCartonHistoryEvent,
  ErpHambaftLot,
  ERP_HAMBAFT_STAGE_META,
  getTodayJalali,
  getExactTimeNow
} from './types';
import {
  getNextPlainSequentialNumber,
  matchesSearchQuery,
  normalizeFaSearch,
  tokenizeFaSearch,
  resolveItemTareSpec
} from './erpCodeUtils';
import {
  PRODUCTION_FLOOR_WAREHOUSE_ID,
  PRODUCTION_FLOOR_WAREHOUSE_NAME,
  ensureProductionFloorWarehouse,
  getWarehouseTypeLabel,
  getDocTypePersianLabel,
  canDeleteWarehouse,
  validateCartonForSalesRemittance,
  validateCartonForTransfer,
  buildChronologicalKardex,
  computeBulkStockByKey,
  computeWeightedAverageCosting,
  buildWarehouseAccountingVoucher,
  normalizeGrade,
  normalizeHambaftKey,
  resolveRealHambaftCode
} from './warehouseLogic';
import { saveBlobAndOpenFile } from '../../services/fileService';
import { apiCall } from '../../services/apiService';
import { User } from '../../types';
import { SearchableItemPicker } from './SearchableItemPicker';
import { ErpOpenDocumentRequest } from './ErpDocumentInspectorWindow';

const DebouncedSearchInput: React.FC<{
  value: string;
  onDebouncedChange: (next: string) => void;
  placeholder: string;
  className?: string;
  delayMs?: number;
}> = React.memo(({ value, onDebouncedChange, placeholder, className = '', delayMs = 240 }) => {
  const [localValue, setLocalValue] = useState(value);
  const timerRef = useRef<number | null>(null);
  const lastEmittedRef = useRef(value);

  useEffect(() => {
    if (value !== lastEmittedRef.current) {
      lastEmittedRef.current = value;
      setLocalValue(value);
    }
  }, [value]);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  const handleChange = (next: string) => {
    setLocalValue(next);
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      lastEmittedRef.current = next;
      startTransition(() => {
        onDebouncedChange(next);
      });
    }, delayMs);
  };

  return (
    <div className="relative">
      <Search size={13} className="absolute right-2.5 top-3 text-slate-400 pointer-events-none" />
      <input
        type="text"
        placeholder={placeholder}
        value={localValue}
        onChange={e => handleChange(e.target.value)}
        className={className}
      />
      {localValue && (
        <button
          type="button"
          onClick={() => {
            if (timerRef.current !== null) window.clearTimeout(timerRef.current);
            setLocalValue('');
            lastEmittedRef.current = '';
            startTransition(() => onDebouncedChange(''));
          }}
          className="absolute left-2 top-2.5 text-slate-400 hover:text-slate-600 cursor-pointer"
          aria-label="پاک کردن جستجو"
        >
          <X size={13} />
        </button>
      )}
    </div>
  );
});

interface WarehouseModuleViewProps {
  activeSubView: ErpSubViewId;
  selectedCompany?: ErpCompanySummary;
  erpState: IndustrialErpState;
  setErpState?: React.Dispatch<React.SetStateAction<IndustrialErpState | null>>;
  persistErpState: (nextState: IndustrialErpState, toastText?: string) => Promise<void>;
  currentUser?: User;
  showToast?: (type: 'success' | 'error', text: string) => void;
  openSubViewTab?: (subId: ErpSubViewId) => void;
  onOpenDocumentWindow?: (req: ErpOpenDocumentRequest) => void;
  onSyncSayanWarehousesStock?: (opts?: { mode?: 'full' | 'incremental'; enableLiveSync?: boolean }) => Promise<void>;
  onToggleSayanWarehouseLive?: (enabled: boolean, intervalSeconds?: number) => Promise<void>;
  syncingSayanWarehouses?: boolean;
  togglingSayanWarehouseLive?: boolean;
  canSyncSayan?: boolean;
  requestedKardexHambaft?: { code: string; ts: number } | null;
}

const WAREHOUSE_TYPES: Array<{ value: ErpWarehouse['type']; label: string }> = [
  { value: 'PRODUCTION_FLOOR', label: 'انبار تولید (پای خط)' },
  { value: 'FINISHED_YARN', label: 'انبار محصول نهایی' },
  { value: 'RAW_MATERIAL', label: 'انبار مواد اولیه' },
  { value: 'PACKAGING', label: 'انبار ملزومات و بسته‌بندی' },
  { value: 'WASTE', label: 'انبار ضایعات و درجه ۳' },
  { value: 'GENERAL', label: 'انبار عمومی / مرکزی' }
];

// Module-level WeakMap caches so switching subviews or re-mounting never rebuilds heavy indexes for unchanged arrays
const WH_CARTON_BY_ID_CACHE = new WeakMap<ErpCartonLabel[], Map<string, ErpCartonLabel>>();
const WH_ITEM_HAYSTACK_CACHE = new WeakMap<ErpItem[], Map<string, string>>();
const EMPTY_CARTON_BY_ID_MAP = new Map<string, ErpCartonLabel>();
const EMPTY_ITEM_HAYSTACK_MAP = new Map<string, string>();

export const WarehouseModuleView: React.FC<WarehouseModuleViewProps> = ({
  activeSubView,
  selectedCompany,
  erpState,
  persistErpState,
  currentUser,
  showToast,
  openSubViewTab,
  onOpenDocumentWindow,
  onSyncSayanWarehousesStock,
  onToggleSayanWarehouseLive,
  syncingSayanWarehouses = false,
  togglingSayanWarehouseLive = false,
  canSyncSayan = false,
  requestedKardexHambaft = null
}) => {
  const warehouses: ErpWarehouse[] = useMemo(() => erpState.warehouses || [], [erpState.warehouses]);
  const warehouseNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (let i = 0; i < warehouses.length; i++) {
      map.set(warehouses[i].id, warehouses[i].name);
    }
    return map;
  }, [warehouses]);
  const nonProductionWarehouses: ErpWarehouse[] = useMemo(
    () =>
      warehouses.filter(
        w => w.id !== PRODUCTION_FLOOR_WAREHOUSE_ID && w.type !== 'PRODUCTION_FLOOR' && !w.isProductionFloor
      ),
    [warehouses]
  );
  const groups: ErpCommodityGroup[] = useMemo(() => erpState.commodityGroups || [], [erpState.commodityGroups]);
  const warehouseDocs: ErpWarehouseDocument[] = useMemo(
    () => erpState.warehouseDocuments || [],
    [erpState.warehouseDocuments]
  );
  const allCartons: ErpCartonLabel[] = useMemo(() => erpState.cartonLabels || [], [erpState.cartonLabels]);
  const allItems: ErpItem[] = useMemo(() => erpState.items || [], [erpState.items]);
  const actorName = currentUser?.fullName || 'مسئول انبار';

  const isStockOrKardexView =
    activeSubView === 'wh_stock_report' ||
    activeSubView === 'wh_kardex' ||
    activeSubView === 'wh_stocktaking' ||
    activeSubView === 'wh_cartable';
  const isKardexView = activeSubView === 'wh_kardex';
  const isWaccView = activeSubView === 'wacc_pricing' || activeSubView === 'wacc_riali_kardex';
  const needsCartonById = isKardexView || activeSubView === 'wh_archive';

  const cartonByIdMap = useMemo(() => {
    if (!needsCartonById || allCartons.length === 0) return EMPTY_CARTON_BY_ID_MAP;
    const cached = WH_CARTON_BY_ID_CACHE.get(allCartons);
    if (cached) return cached;
    const map = new Map<string, ErpCartonLabel>();
    for (let i = 0; i < allCartons.length; i++) {
      map.set(allCartons[i].id, allCartons[i]);
    }
    WH_CARTON_BY_ID_CACHE.set(allCartons, map);
    return map;
  }, [needsCartonById, allCartons]);

  const activeFyShamsi = useMemo(() => {
    const raw = String(
      erpState.cutoverConfig?.lastSayanWarehouseStockFyShamsi || erpState.activeFiscalYear || '1405'
    ).trim();
    const en = raw
      .replace(/[۰-۹]/g, d => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
      .replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
    const m = en.match(/^(\d{4})/);
    return m ? m[1] : '1405';
  }, [erpState.cutoverConfig?.lastSayanWarehouseStockFyShamsi, erpState.activeFiscalYear]);

  const sayanWhLiveCfg = erpState.cutoverConfig?.sayanWarehouseLiveSync;
  const isSayanWhLiveEnabled = Boolean(sayanWhLiveCfg?.enabled);
  const sayanWhIntervalSec = Number(sayanWhLiveCfg?.intervalSeconds || 120);
  const lastSayanWhSyncAt =
    sayanWhLiveCfg?.lastSyncAt || erpState.cutoverConfig?.lastSayanWarehouseStockSyncAt || null;

  const [sayanSyncPanelOpen, setSayanSyncPanelOpen] = useState(false);

  const renderSayanWarehouseLiveControls = (compact = false) => {
    if (!canSyncSayan || !onSyncSayanWarehousesStock) return null;
    return (
      <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200/90 dark:border-slate-800 px-3 py-2 print:hidden">
        <div className="flex items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 min-w-0 text-slate-600 dark:text-slate-300 truncate">
            <span className="font-black text-slate-800 dark:text-slate-100 shrink-0">سال {activeFyShamsi}</span>
            <span className="text-slate-300 dark:text-slate-600">·</span>
            <span className={`font-bold shrink-0 ${isSayanWhLiveEnabled ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-500'}`}>
              {isSayanWhLiveEnabled ? 'لایو سایان فعال' : 'سایان دستی'}
            </span>
            {lastSayanWhSyncAt && (
              <>
                <span className="text-slate-300 dark:text-slate-600 hidden sm:inline">·</span>
                <span className="text-[11px] text-slate-400 font-mono hidden sm:inline">
                  آخرین همگام‌سازی: {new Date(lastSayanWhSyncAt).toLocaleTimeString('fa-IR')}
                </span>
              </>
            )}
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() =>
                onSyncSayanWarehousesStock({ mode: 'incremental', enableLiveSync: isSayanWhLiveEnabled })
              }
              disabled={syncingSayanWarehouses}
              className="min-h-[34px] px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
              title="دریافت سریع تغییرات جدید انبار سایان"
            >
              <RefreshCw size={12} className={syncingSayanWarehouses ? 'animate-spin text-teal-600' : ''} />
              <span className="hidden sm:inline">بروزرسانی</span>
            </button>
            <button
              type="button"
              onClick={() => setSayanSyncPanelOpen(v => !v)}
              className="min-h-[34px] px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 hover:bg-slate-100 dark:bg-slate-800/80 text-slate-700 dark:text-slate-200 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
            >
              <span>ابزارهای سایان</span>
              <ChevronDown
                size={13}
                className={`transition-transform ${sayanSyncPanelOpen ? 'rotate-180' : ''}`}
              />
            </button>
          </div>
        </div>

        {sayanSyncPanelOpen && (
          <div className="mt-2.5 pt-2.5 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center gap-2 text-xs">
            {openSubViewTab && (
              <button
                type="button"
                onClick={() => openSubViewTab('mst_sayan_cutover')}
                className="min-h-[36px] px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-black inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Layers size={13} />
                <span>مرکز کانورت مرحله‌ای سایان</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => onSyncSayanWarehousesStock({ mode: 'full', enableLiveSync: true })}
              disabled={syncingSayanWarehouses}
              className="min-h-[36px] px-3 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-700 disabled:opacity-60 text-white text-[11px] font-black inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw size={13} className={syncingSayanWarehouses ? 'animate-spin' : ''} />
              <span>
                {syncingSayanWarehouses
                  ? 'در حال کانورت سایان...'
                  : compact
                  ? 'کانورت کامل انبار سایان'
                  : 'کانورت کامل انبار و اسناد سایان'}
              </span>
            </button>
            <button
              type="button"
              onClick={() =>
                onSyncSayanWarehousesStock({ mode: 'incremental', enableLiveSync: isSayanWhLiveEnabled })
              }
              disabled={syncingSayanWarehouses}
              className="min-h-[36px] px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <RefreshCw size={12} className={syncingSayanWarehouses ? 'animate-spin' : ''} />
              <span>دریافت تغییرات جدید</span>
            </button>
            {onToggleSayanWarehouseLive && (
              <div className="flex items-center gap-1.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-2 py-1 min-h-[36px]">
                <button
                  type="button"
                  onClick={() => onToggleSayanWarehouseLive(!isSayanWhLiveEnabled, sayanWhIntervalSec)}
                  disabled={togglingSayanWarehouseLive}
                  className={`px-2 py-0.5 rounded text-[11px] font-black inline-flex items-center gap-1 cursor-pointer ${
                    isSayanWhLiveEnabled
                      ? 'bg-emerald-600 text-white'
                      : 'bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200'
                  }`}
                >
                  <Power size={12} />
                  <span>{isSayanWhLiveEnabled ? 'لایو: فعال' : 'لایو: خاموش'}</span>
                </button>
                <select
                  value={sayanWhIntervalSec}
                  onChange={e => onToggleSayanWarehouseLive(isSayanWhLiveEnabled, Number(e.target.value))}
                  disabled={togglingSayanWarehouseLive}
                  className="bg-transparent text-[11px] font-bold text-slate-700 dark:text-slate-200 outline-none cursor-pointer"
                >
                  <option value={60}>هر ۱ دقیقه</option>
                  <option value={120}>هر ۲ دقیقه</option>
                  <option value={300}>هر ۵ دقیقه</option>
                  <option value={600}>هر ۱۰ دقیقه</option>
                </select>
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  const csvDownload = async (fileName: string, headers: string[], rows: Array<Array<string | number>>) => {
    const escapeCell = (val: string | number) => `"${String(val ?? '').replace(/"/g, '""')}"`;
    const csvBody =
      '\uFEFF' + [headers.map(escapeCell).join(','), ...rows.map(r => r.map(escapeCell).join(','))].join('\n');
    const blob = new Blob([csvBody], { type: 'text/csv;charset=utf-8;' });
    await saveBlobAndOpenFile(blob, fileName);
  };

  // -------------------------------------------------------------
  // 1. SUBVIEW: WH_WAREHOUSES (تعریف، ویرایش و حذف ایمن انبارها)
  // -------------------------------------------------------------
  const [showAddWhModal, setShowAddWhModal] = useState(false);
  const [whForm, setWhForm] = useState<Partial<ErpWarehouse>>({
    code: '',
    name: '',
    type: 'FINISHED_YARN',
    location: '',
    managerName: '',
    minStockKg: 0,
    assignedGroupIds: []
  });
  const [confirmDeleteWhId, setConfirmDeleteWhId] = useState<string | null>(null);
  const [whDeleteError, setWhDeleteError] = useState<string | null>(null);

  const warehouseGroups: ErpWarehouseGroup[] = useMemo(() => erpState.warehouseGroups || [], [erpState.warehouseGroups]);
  const [selectedWarehouseGroupId, setSelectedWarehouseGroupId] = useState<string | null>(null);
  const [expandedWarehouseGroupIds, setExpandedWarehouseGroupIds] = useState<Record<string, boolean>>({});
  const [showAddWhGroupModal, setShowAddWhGroupModal] = useState(false);
  const [whGroupForm, setWhGroupForm] = useState<Partial<ErpWarehouseGroup>>({
    code: '',
    name: '',
    parentId: null,
    isActive: true,
    description: ''
  });
  const [includeChildWarehouseGroups, setIncludeChildWarehouseGroups] = useState(true);

  const getWarehouseGroupPath = (groupId: string | null | undefined): ErpWarehouseGroup[] => {
    if (!groupId) return [];
    const path: ErpWarehouseGroup[] = [];
    const visited = new Set<string>();
    let currId: string | null | undefined = groupId;
    while (currId && !visited.has(currId)) {
      visited.add(currId);
      const found = warehouseGroups.find(g => g.id === currId);
      if (!found) break;
      path.unshift(found);
      currId = found.parentId || null;
    }
    return path;
  };

  const getDescendantWarehouseGroupIds = (rootId: string): string[] => {
    const result: string[] = [rootId];
    const queue: string[] = [rootId];
    const visited = new Set<string>([rootId]);
    while (queue.length > 0) {
      const current = queue.shift()!;
      const children = warehouseGroups.filter(g => (g.parentId || null) === current);
      for (const ch of children) {
        if (!visited.has(ch.id)) {
          visited.add(ch.id);
          result.push(ch.id);
          queue.push(ch.id);
        }
      }
    }
    return result;
  };

  const toggleWarehouseGroupExpand = (groupId: string) => {
    setExpandedWarehouseGroupIds(prev => ({ ...prev, [groupId]: !prev[groupId] }));
  };

  const whGroupTreeIndex = useMemo(() => {
    const groupById = new Map<string, ErpWarehouseGroup>();
    const childrenByParent = new Map<string, ErpWarehouseGroup[]>();
    const directWhCountByGroup = new Map<string, number>();

    for (let i = 0; i < warehouseGroups.length; i++) {
      const g = warehouseGroups[i];
      groupById.set(g.id, g);
      const pKey = g.parentId || '__ROOT__';
      let arr = childrenByParent.get(pKey);
      if (!arr) {
        arr = [];
        childrenByParent.set(pKey, arr);
      }
      arr.push(g);
    }

    for (let i = 0; i < warehouses.length; i++) {
      const gid = warehouses[i].warehouseGroupId;
      if (gid) directWhCountByGroup.set(gid, (directWhCountByGroup.get(gid) || 0) + 1);
    }

    const totalWhCountByGroup = new Map<string, number>();
    const computeTotal = (gid: string, visiting: Set<string>): number => {
      const cached = totalWhCountByGroup.get(gid);
      if (cached !== undefined) return cached;
      if (visiting.has(gid)) return 0;
      visiting.add(gid);
      let total = directWhCountByGroup.get(gid) || 0;
      const kids = childrenByParent.get(gid);
      if (kids) {
        for (let i = 0; i < kids.length; i++) {
          total += computeTotal(kids[i].id, visiting);
        }
      }
      visiting.delete(gid);
      totalWhCountByGroup.set(gid, total);
      return total;
    };
    for (let i = 0; i < warehouseGroups.length; i++) {
      computeTotal(warehouseGroups[i].id, new Set());
    }

    return { groupById, childrenByParent, totalWhCountByGroup };
  }, [warehouseGroups, warehouses]);

  const childWarehouseGroupsAtSelected = useMemo(() => {
    return whGroupTreeIndex.childrenByParent.get(selectedWarehouseGroupId || '__ROOT__') || [];
  }, [whGroupTreeIndex, selectedWarehouseGroupId]);

  const filteredWarehousesInTree = useMemo(() => {
    if (activeSubView !== 'wh_warehouses') return [];
    let list = warehouses;
    if (selectedWarehouseGroupId) {
      if (includeChildWarehouseGroups) {
        const allowedIds = new Set(getDescendantWarehouseGroupIds(selectedWarehouseGroupId));
        list = list.filter(w => w.warehouseGroupId && allowedIds.has(w.warehouseGroupId));
      } else {
        list = list.filter(w => w.warehouseGroupId === selectedWarehouseGroupId);
      }
    }
    return list;
  }, [activeSubView, warehouses, selectedWarehouseGroupId, includeChildWarehouseGroups, warehouseGroups]);

  const openCreateWarehouseGroupAt = (parentId: string | null) => {
    const siblingCount = warehouseGroups.filter(g => (g.parentId || null) === parentId).length + 1;
    const parentCode = parentId ? warehouseGroups.find(g => g.id === parentId)?.code || 'G' : 'WHG';
    setWhGroupForm({
      id: `whgrp_${Date.now()}`,
      code: `${parentCode}-${String(siblingCount).padStart(2, '0')}`,
      name: '',
      parentId: parentId || null,
      isActive: true,
      description: ''
    });
    setShowAddWhGroupModal(true);
  };

  const handleSaveWarehouseGroup = async () => {
    if (!whGroupForm.name?.trim() || !whGroupForm.code?.trim()) {
      showToast?.('error', 'لطفاً کد و نام گروه انبار را وارد نمایید');
      return;
    }
    if (whGroupForm.id && whGroupForm.parentId) {
      const descendants = getDescendantWarehouseGroupIds(whGroupForm.id);
      if (descendants.includes(whGroupForm.parentId)) {
        showToast?.('error', 'امکان انتخاب زیرگروه یا خود گروه به عنوان والد وجود ندارد');
        return;
      }
    }
    const newGroup: ErpWarehouseGroup = {
      id: whGroupForm.id || `whgrp_${Date.now()}`,
      code: whGroupForm.code.trim(),
      name: whGroupForm.name.trim(),
      parentId: whGroupForm.parentId || null,
      isActive: whGroupForm.isActive !== false,
      description: whGroupForm.description || ''
    };
    const currentGroups = warehouseGroups;
    const exists = currentGroups.some(g => g.id === newGroup.id);
    const updatedGroups = exists
      ? currentGroups.map(g => (g.id === newGroup.id ? newGroup : g))
      : [...currentGroups, newGroup];

    if (newGroup.parentId) {
      setExpandedWarehouseGroupIds(prev => ({ ...prev, [newGroup.parentId!]: true }));
    }
    await persistErpState(
      { ...erpState, warehouseGroups: updatedGroups },
      exists ? 'گروه انبار بروزرسانی شد' : 'گروه انبار جدید ایجاد شد'
    );
    setShowAddWhGroupModal(false);
    setSelectedWarehouseGroupId(newGroup.id);
  };

  const handleDeleteWarehouseGroup = async (groupId: string) => {
    const hasChildren = warehouseGroups.some(g => (g.parentId || null) === groupId);
    const hasWarehouses = warehouses.some(w => w.warehouseGroupId === groupId);
    if (hasChildren || hasWarehouses) {
      showToast?.('error', 'این گروه دارای زیرگروه یا انبار وابسته است و قابل حذف نیست.');
      return;
    }
    const updated = warehouseGroups.filter(g => g.id !== groupId);
    await persistErpState({ ...erpState, warehouseGroups: updated }, 'گروه انبار حذف گردید');
    if (selectedWarehouseGroupId === groupId) {
      setSelectedWarehouseGroupId(null);
    }
  };

  const handleSaveWarehouse = async () => {
    if (!whForm.name?.trim() || !whForm.code?.trim()) {
      showToast?.('error', 'لطفاً کد و نام انبار را وارد نمایید');
      return;
    }
    const duplicateCode = warehouses.find(
      w => w.id !== whForm.id && normalizeFaSearch(w.code) === normalizeFaSearch(whForm.code)
    );
    if (duplicateCode) {
      showToast?.('error', `کد انبار «${whForm.code}» قبلاً برای انبار «${duplicateCode.name}» ثبت شده است.`);
      return;
    }

    const newWh: ErpWarehouse = {
      id: whForm.id || `wh_${Date.now()}`,
      code: whForm.code.trim(),
      name: whForm.name.trim(),
      type: whForm.type || 'FINISHED_YARN',
      location: (whForm.location || '').trim(),
      managerName: (whForm.managerName || '').trim(),
      isProductionFloor: Boolean(whForm.isProductionFloor || whForm.type === 'PRODUCTION_FLOOR'),
      minStockKg: Math.max(0, Number(whForm.minStockKg || 0)),
      warehouseGroupId: whForm.warehouseGroupId || null,
      assignedGroupIds: whForm.assignedGroupIds || [],
      assignedItemIds: whForm.assignedItemIds || []
    };

    const exists = warehouses.some(w => w.id === newWh.id);
    const updated = exists ? warehouses.map(w => (w.id === newWh.id ? newWh : w)) : [...warehouses, newWh];
    await persistErpState({ ...erpState, warehouses: updated }, exists ? 'مشخصات انبار بروزرسانی شد' : 'انبار جدید با موفقیت ثبت شد');
    setShowAddWhModal(false);
    setWhForm({ code: '', name: '', type: 'FINISHED_YARN', location: '', managerName: '', minStockKg: 0, warehouseGroupId: null, assignedGroupIds: [], assignedItemIds: [] });
  };

  const handleConfirmDeleteWarehouse = async (wh: ErpWarehouse) => {
    const check = canDeleteWarehouse(wh.id, allCartons, warehouseDocs);
    if (!check.allowed) {
      setWhDeleteError(check.reason || 'این انبار قابل حذف نیست.');
      showToast?.('error', check.reason || 'انبار قابل حذف نیست');
      setConfirmDeleteWhId(null);
      return;
    }
    const updated = warehouses.filter(w => w.id !== wh.id);
    await persistErpState({ ...erpState, warehouses: updated }, `انبار «${wh.name}» حذف گردید.`);
    setConfirmDeleteWhId(null);
    setWhDeleteError(null);
  };

  const handleEnsureProdWarehouse = async () => {
    const { warehouses: nextWhs, productionWarehouse } = ensureProductionFloorWarehouse(warehouses, actorName);
    await persistErpState({ ...erpState, warehouses: nextWhs }, `«${productionWarehouse.name}» فعال و آماده است.`);
  };

  // -------------------------------------------------------------
  // 2. SUBVIEW: WH_OPENING_BALANCE (ثبت موجودی ابتدای دوره انبار)
  // -------------------------------------------------------------
  const [openingWhId, setOpeningWhId] = useState<string>('');
  const [openingItemId, setOpeningItemId] = useState<string>('');
  const [openingGrade, setOpeningGrade] = useState<'A' | 'B' | 'C'>('A');
  const [openingCartons, setOpeningCartons] = useState<number>(0);
  const [openingWeightKg, setOpeningWeightKg] = useState<number>(0);
  const [openingUnitCost, setOpeningUnitCost] = useState<number>(0);
  const [openingDate, setOpeningDate] = useState<string>(getTodayJalali());
  const [openingNotes, setOpeningNotes] = useState<string>('ثبت موجودی اول دوره انبار');
  const [openingGenerateCartons, setOpeningGenerateCartons] = useState<boolean>(false);

  useEffect(() => {
    if (!openingWhId && warehouses.length > 0) setOpeningWhId(warehouses[0].id);
  }, [warehouses, openingWhId]);

  useEffect(() => {
    if (!openingItemId && allItems.length > 0) {
      setOpeningItemId(allItems[0].id);
      setOpeningUnitCost(allItems[0].unitCost || 0);
    }
  }, [allItems, openingItemId]);

  const openingDocs = useMemo(() => {
    if (activeSubView !== 'wh_opening_balance') return [];
    return warehouseDocs.filter(d => d.docType === 'OPENING_BALANCE' && d.status !== 'CANCELLED');
  }, [activeSubView, warehouseDocs]);

  const handleRegisterOpeningBalance = async () => {
    const wh = warehouses.find(w => w.id === openingWhId);
    const item = allItems.find(i => i.id === openingItemId);
    if (!wh) {
      showToast?.('error', 'لطفاً انبار مورد نظر را انتخاب نمایید');
      return;
    }
    if (!item) {
      showToast?.('error', 'لطفاً کالا را انتخاب نمایید');
      return;
    }
    if (openingWeightKg <= 0) {
      showToast?.('error', 'وزن خالص موجودی ابتدای دوره باید بیشتر از صفر باشد');
      return;
    }

    const dateToday = openingDate.trim() || getTodayJalali();
    const exactTime = getExactTimeNow();
    const docNo = getNextPlainSequentialNumber(warehouseDocs.map(d => d.docNo), 1);
    const archiveCode = getNextPlainSequentialNumber(warehouseDocs.map(d => d.archiveCode), 1001);
    const docId = `whdoc_open_${Date.now()}`;
    const rate = Math.max(0, Number(openingUnitCost || item.unitCost || 0));
    const netKg = Number(Number(openingWeightKg).toFixed(3));
    const cartonQty = Math.max(0, Math.round(openingCartons));
    const totalCostRials = Math.round(netKg * rate);

    const createdCartons: ErpCartonLabel[] = [];
    let nextSerialCounter = erpState.nextSerialCounter || 1000;
    if (openingGenerateCartons && cartonQty > 0 && cartonQty <= 200) {
      const avgNet = Number((netKg / cartonQty).toFixed(3));
      const cleanDate = dateToday.replace(/\//g, '').slice(2);
      for (let i = 0; i < cartonQty; i++) {
        nextSerialCounter += 1;
        const thisNet = i === cartonQty - 1 ? Number((netKg - avgNet * (cartonQty - 1)).toFixed(3)) : avgNet;
        const refCode = `OPN-${String(nextSerialCounter).padStart(5, '0')}-${thisNet.toFixed(2)}`;
        createdCartons.push({
          id: `carton_opn_${Date.now()}_${i}`,
          serialNumber: `SN-${cleanDate}-${String(nextSerialCounter).padStart(5, '0')}`,
          referenceCode: refCode,
          qrPayload: `DLKAM-ERP|OPEN|REF:${refCode}|ITEM:${item.code}|NET:${thisNet}KG`,
          productId: item.id,
          productCode: item.code,
          productName: item.name,
          yarnCount: item.yarnCount || '150/48',
          colorName: item.colorName || 'سفید',
          lotNumber: `OPN-${docNo}`,
          machineCode: 'اول دوره',
          shift: 'ابتدای دوره',
          grade: openingGrade,
          grossWeightKg: Number((thisNet + 1.8).toFixed(3)),
          ...(() => {
            const tareSpec = resolveItemTareSpec(item, erpState.boms || []);
            return {
              conesCount: tareSpec.defaultConesPerCarton,
              coneWeightGrams: tareSpec.coneWeightGrams,
              cartonWeightGrams: tareSpec.cartonWeightGrams
            };
          })(),
          totalTareKg: 1.8,
          netWeightKg: thisNet,
          unitCostPerKg: rate,
          totalCostRials: Math.round(thisNet * rate),
          warehouseId: wh.id,
          status: 'IN_STOCK',
          isSalesLocked: false,
          openingDocId: docId,
          isOpeningLot: true,
          createdAt: Date.now() - 86400000,
          createdDateJalali: dateToday,
          createdTimeExact: exactTime,
          createdBy: actorName,
          history: [
            {
              id: `hist_opn_${Date.now()}_${i}`,
              stage: 'OPENING_BALANCE',
              title: `موجودی ابتدای دوره در ${wh.name}`,
              dateJalali: dateToday,
              timeExact: exactTime,
              actor: actorName,
              details: `سند ابتدای دوره ${docNo} | درجه ${openingGrade} | وزن ${thisNet} Kg`,
              docNo,
              archiveCode
            }
          ]
        });
      }
    }

    const line: ErpWarehouseDocItemLine = {
      id: `line_opn_${Date.now()}`,
      itemId: item.id,
      itemCode: item.code,
      itemName: item.name,
      grade: openingGrade,
      cartonsCount: cartonQty,
      grossWeightKg: netKg,
      netWeightKg: netKg,
      unitCostRials: rate,
      totalCostRials,
      notes: openingNotes
    };

    const newDoc: ErpWarehouseDocument = {
      id: docId,
      docNo,
      archiveCode,
      docType: 'OPENING_BALANCE',
      dateJalali: dateToday,
      timeExact: exactTime,
      createdAtMs: Date.now() - 3600000,
      targetWarehouseId: wh.id,
      targetWarehouseName: wh.name,
      cartonIds: createdCartons.map(c => c.id),
      docItems: [line],
      cartonsCount: cartonQty,
      totalGrossWeightKg: netKg,
      totalNetWeightKg: netKg,
      unitCostRials: rate,
      totalCostRials,
      status: 'COMPLETED',
      createdBy: actorName,
      notes: openingNotes || `ابتدای دوره ${item.name} در ${wh.name}`
    };

    await persistErpState(
      {
        ...erpState,
        cartonLabels: [...createdCartons, ...allCartons],
        warehouseDocuments: [newDoc, ...warehouseDocs],
        nextSerialCounter
      },
      `سند موجودی ابتدای دوره ${docNo} برای «${wh.name}» (${netKg} Kg) ثبت شد.`
    );
    setOpeningCartons(0);
    setOpeningWeightKg(0);
  };

  // -------------------------------------------------------------
  // 3. WH_PRODUCTION_DELIVERY & 4. WH_RECEIPT_PRODUCTION (دو مرحله ای با انبار تولید)
  // -------------------------------------------------------------
  const [deliveryTargetWhId, setDeliveryTargetWhId] = useState<string>('');
  const [deliveryDriver, setDeliveryDriver] = useState<string>('');
  const [deliveryPlate, setDeliveryPlate] = useState<string>('');
  const [deliveryNotes, setDeliveryNotes] = useState<string>('');
  const [targetWhForReceipt, setTargetWhForReceipt] = useState<string>('');

  useEffect(() => {
    if (!deliveryTargetWhId && nonProductionWarehouses.length > 0) {
      setDeliveryTargetWhId(nonProductionWarehouses[0].id);
    }
    if (!targetWhForReceipt && nonProductionWarehouses.length > 0) {
      setTargetWhForReceipt(nonProductionWarehouses[0].id);
    }
  }, [nonProductionWarehouses, deliveryTargetWhId, targetWhForReceipt]);

  // Vouchers standing inside Production Floor Warehouse waiting to be delivered to a destination warehouse
  const isProdTransferView =
    activeSubView === 'wh_production_delivery' || activeSubView === 'wh_receipt_production';

  const vouchersInProductionWh = useMemo(() => {
    if (!isProdTransferView) return [];
    return (erpState.productionVouchers || []).filter(
      v => v.status === 'IN_PRODUCTION_WAREHOUSE' || v.status === 'PENDING_WAREHOUSE_DELIVERY'
    );
  }, [isProdTransferView, erpState.productionVouchers]);

  // Delivery documents sent from Production Warehouse awaiting destination keeper's receipt confirmation
  const pendingProductionDeliveryDocs = useMemo(() => {
    if (!isProdTransferView) return [];
    return warehouseDocs.filter(
      d => d.docType === 'PRODUCTION_DELIVERY' && d.status === 'PENDING_RECEIPT'
    );
  }, [isProdTransferView, warehouseDocs]);

  const handleIssueProductionDelivery = async (voucher: ErpProductionVoucher) => {
    const targetWh = warehouses.find(w => w.id === deliveryTargetWhId);
    if (!targetWh || targetWh.id === PRODUCTION_FLOOR_WAREHOUSE_ID || targetWh.type === 'PRODUCTION_FLOOR') {
      showToast?.('error', 'لطفاً یک انبار مقصد غیر از انبار تولید انتخاب نمایید');
      return;
    }

    const { warehouses: nextWarehouses, productionWarehouse } = ensureProductionFloorWarehouse(warehouses, actorName);
    const dateToday = getTodayJalali();
    const exactTime = getExactTimeNow();
    const docNo = getNextPlainSequentialNumber(warehouseDocs.map(d => d.docNo), 1);
    const archiveCode = getNextPlainSequentialNumber(warehouseDocs.map(d => d.archiveCode), 1001);
    const docId = `whdoc_pdel_${Date.now()}`;

    const cartonIdSet = new Set(voucher.cartonIds || []);
    const updatedCartons = allCartons.map(c => {
      if (cartonIdSet.has(c.id) || c.productionVoucherNo === voucher.voucherNo) {
        const ev: ErpCartonHistoryEvent = {
          id: `hist_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          stage: 'PRODUCTION_DELIVERY',
          title: `تحویل از ${productionWarehouse.name} به ${targetWh.name}`,
          dateJalali: dateToday,
          timeExact: exactTime,
          actor: actorName,
          details: `سند تحویل تولید ${docNo} | در انتظار تایید رسید مسئول ${targetWh.name}`,
          docNo,
          archiveCode
        };
        return {
          ...c,
          status: 'IN_TRANSIT' as const,
          inTransitDocId: docId,
          history: [...(c.history || []), ev]
        };
      }
      return c;
    });

    const updatedVouchers = (erpState.productionVouchers || []).map(v =>
      v.id === voucher.id
        ? {
            ...v,
            status: 'PENDING_RECEIPT' as const,
            productionWarehouseId: productionWarehouse.id,
            deliveryDocId: docId,
            deliveryDocNo: docNo
          }
        : v
    );

    const newDoc: ErpWarehouseDocument = {
      id: docId,
      docNo,
      archiveCode,
      docType: 'PRODUCTION_DELIVERY',
      dateJalali: dateToday,
      timeExact: exactTime,
      createdAtMs: Date.now(),
      sourceWarehouseId: productionWarehouse.id,
      sourceWarehouseName: productionWarehouse.name,
      targetWarehouseId: targetWh.id,
      targetWarehouseName: targetWh.name,
      driverName: deliveryDriver,
      plateNumber: deliveryPlate,
      productionVoucherId: voucher.id,
      cartonIds: voucher.cartonIds || [],
      cartonsCount: voucher.cartonsCount,
      totalGrossWeightKg: voucher.totalGrossWeightKg,
      totalNetWeightKg: voucher.totalNetWeightKg,
      status: 'PENDING_RECEIPT',
      createdBy: actorName,
      notes: deliveryNotes || `تحویل از ${productionWarehouse.name} (${voucher.lineName}) به ${targetWh.name}`
    };

    await persistErpState(
      {
        ...erpState,
        warehouses: nextWarehouses,
        cartonLabels: updatedCartons,
        productionVouchers: updatedVouchers,
        warehouseDocuments: [newDoc, ...warehouseDocs]
      },
      `سند تحویل ${docNo} از انبار تولید به «${targetWh.name}» ثبت شد و در انتظار رسید مسئول انبار مقصد است.`
    );
  };

  // Confirm receipt of a PRODUCTION_DELIVERY doc (destination warehouse keeper)
  const handleConfirmProductionDeliveryReceipt = async (deliveryDoc: ErpWarehouseDocument) => {
    const tgtWhId = deliveryDoc.targetWarehouseId || targetWhForReceipt;
    const tgtWh = warehouses.find(w => w.id === tgtWhId);
    if (!tgtWh) {
      showToast?.('error', 'انبار مقصد یافت نشد');
      return;
    }

    const dateToday = getTodayJalali();
    const exactTime = getExactTimeNow();
    const docNo = getNextPlainSequentialNumber(warehouseDocs.map(d => d.docNo), 1);
    const archiveCode = getNextPlainSequentialNumber(warehouseDocs.map(d => d.archiveCode), 1001);
    const cartonIdSet = new Set(deliveryDoc.cartonIds || []);

    const updatedCartons = allCartons.map(c => {
      if (cartonIdSet.has(c.id)) {
        const histEvent: ErpCartonHistoryEvent = {
          id: `hist_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          stage: 'WAREHOUSE_RECEIPT',
          title: `رسید دریافت از تولید در ${tgtWh.name}`,
          dateJalali: dateToday,
          timeExact: exactTime,
          actor: actorName,
          details: `تایید دریافت قطعی از انبار تولید عطف به سند تحویل ${deliveryDoc.docNo}`,
          docNo,
          archiveCode
        };
        return {
          ...c,
          warehouseId: tgtWh.id,
          status: 'IN_STOCK' as const,
          inTransitDocId: undefined,
          history: [...(c.history || []), histEvent]
        };
      }
      return c;
    });

    const updatedVouchers = (erpState.productionVouchers || []).map(v =>
      v.id === deliveryDoc.productionVoucherId || v.deliveryDocId === deliveryDoc.id
        ? {
            ...v,
            status: 'DELIVERED_TO_WAREHOUSE' as const,
            deliveredWarehouseId: tgtWh.id,
            deliveredWarehouseName: tgtWh.name,
            deliveredDocNo: docNo
          }
        : v
    );

    const updatedDocs = warehouseDocs.map(d =>
      d.id === deliveryDoc.id
        ? { ...d, status: 'COMPLETED' as const, receiverUserName: actorName }
        : d
    );

    const newReceiptDoc: ErpWarehouseDocument = {
      id: `whdoc_rcp_${Date.now()}`,
      docNo,
      archiveCode,
      docType: 'RECEIPT_PRODUCTION',
      dateJalali: dateToday,
      timeExact: exactTime,
      createdAtMs: Date.now(),
      sourceWarehouseId: deliveryDoc.sourceWarehouseId || PRODUCTION_FLOOR_WAREHOUSE_ID,
      sourceWarehouseName: deliveryDoc.sourceWarehouseName || PRODUCTION_FLOOR_WAREHOUSE_NAME,
      targetWarehouseId: tgtWh.id,
      targetWarehouseName: tgtWh.name,
      productionVoucherId: deliveryDoc.productionVoucherId,
      referenceDocId: deliveryDoc.id,
      cartonIds: deliveryDoc.cartonIds || [],
      cartonsCount: deliveryDoc.cartonsCount,
      totalGrossWeightKg: deliveryDoc.totalGrossWeightKg,
      totalNetWeightKg: deliveryDoc.totalNetWeightKg,
      status: 'COMPLETED',
      receiverUserName: actorName,
      createdBy: actorName,
      notes: `رسید دریافت از تولید عطف به سند تحویل ${deliveryDoc.docNo} در ${tgtWh.name}`
    };

    await persistErpState(
      {
        ...erpState,
        cartonLabels: updatedCartons,
        productionVouchers: updatedVouchers,
        warehouseDocuments: [newReceiptDoc, ...updatedDocs]
      },
      `رسید دریافت از تولید ${docNo} با موفقیت ثبت شد و کالاها وارد «${tgtWh.name}» شدند.`
    );
  };

  // Rollback pending PRODUCTION_DELIVERY back into wh_production
  const handleCancelProductionDelivery = async (deliveryDoc: ErpWarehouseDocument) => {
    const srcWhId = deliveryDoc.sourceWarehouseId || PRODUCTION_FLOOR_WAREHOUSE_ID;
    const cartonIdSet = new Set(deliveryDoc.cartonIds || []);
    const updatedCartons = allCartons.map(c =>
      cartonIdSet.has(c.id)
        ? { ...c, warehouseId: srcWhId, status: 'IN_STOCK' as const, inTransitDocId: undefined }
        : c
    );
    const updatedVouchers = (erpState.productionVouchers || []).map(v =>
      v.id === deliveryDoc.productionVoucherId || v.deliveryDocId === deliveryDoc.id
        ? { ...v, status: 'IN_PRODUCTION_WAREHOUSE' as const, deliveryDocId: undefined, deliveryDocNo: undefined }
        : v
    );
    const updatedDocs = warehouseDocs.map(d =>
      d.id === deliveryDoc.id ? { ...d, status: 'CANCELLED' as const } : d
    );
    await persistErpState(
      {
        ...erpState,
        cartonLabels: updatedCartons,
        productionVouchers: updatedVouchers,
        warehouseDocuments: updatedDocs
      },
      `تحویل ${deliveryDoc.docNo} لغو شد و کارتن‌ها در انبار تولید باقی ماندند.`
    );
  };

  // Legacy direct receipt helper for old vouchers saved with PENDING_WAREHOUSE_DELIVERY
  const handleAcceptLegacyProductionReceipt = async (voucher: ErpProductionVoucher) => {
    const selWh = warehouses.find(w => w.id === targetWhForReceipt) || nonProductionWarehouses[0] || warehouses[0];
    if (!selWh) return;
    const dateToday = getTodayJalali();
    const exactTime = getExactTimeNow();
    const docNo = getNextPlainSequentialNumber(warehouseDocs.map(d => d.docNo), 1);
    const archiveCode = getNextPlainSequentialNumber(warehouseDocs.map(d => d.archiveCode), 1001);

    const updatedCartons = allCartons.map(c => {
      if (voucher.cartonIds?.includes(c.id) || c.productionVoucherNo === voucher.voucherNo) {
        const histEvent: ErpCartonHistoryEvent = {
          id: `hist_${Date.now()}_${Math.random()}`,
          stage: 'WAREHOUSE_RECEIPT',
          title: `رسید ورود به ${selWh.name}`,
          dateJalali: dateToday,
          timeExact: exactTime,
          actor: actorName,
          details: `ورود رسمی به ${selWh.name} طبق سند تولید ${voucher.voucherNo}`,
          docNo,
          archiveCode
        };
        return { ...c, warehouseId: selWh.id, status: 'IN_STOCK' as const, history: [...(c.history || []), histEvent] };
      }
      return c;
    });

    const updatedVouchers = (erpState.productionVouchers || []).map(v =>
      v.id === voucher.id
        ? {
            ...v,
            status: 'DELIVERED_TO_WAREHOUSE' as const,
            deliveredWarehouseId: selWh.id,
            deliveredWarehouseName: selWh.name,
            deliveredDocNo: docNo
          }
        : v
    );

    const newDoc: ErpWarehouseDocument = {
      id: `whdoc_${Date.now()}`,
      docNo,
      archiveCode,
      docType: 'RECEIPT_PRODUCTION',
      dateJalali: dateToday,
      timeExact: exactTime,
      createdAtMs: Date.now(),
      sourceWarehouseId: PRODUCTION_FLOOR_WAREHOUSE_ID,
      sourceWarehouseName: PRODUCTION_FLOOR_WAREHOUSE_NAME,
      targetWarehouseId: selWh.id,
      targetWarehouseName: selWh.name,
      productionVoucherId: voucher.id,
      cartonIds: voucher.cartonIds || [],
      cartonsCount: voucher.cartonsCount,
      totalGrossWeightKg: voucher.totalGrossWeightKg,
      totalNetWeightKg: voucher.totalNetWeightKg,
      status: 'COMPLETED',
      receiverUserName: actorName,
      createdBy: actorName,
      notes: `رسید دریافت از خط ${voucher.lineName} به ${selWh.name}`
    };

    await persistErpState(
      {
        ...erpState,
        cartonLabels: updatedCartons,
        productionVouchers: updatedVouchers,
        warehouseDocuments: [newDoc, ...warehouseDocs]
      },
      `رسید ورود انبار ${docNo} با موفقیت ثبت شد.`
    );
  };

  // -------------------------------------------------------------
  // 5. SUBVIEW: WH_SALES_REMITTANCE (حواله فروش + قفل دائمی بارکد)
  // -------------------------------------------------------------
  const [sourceWhForRemittance, setSourceWhForRemittance] = useState<string>('');
  const [customerName, setCustomerName] = useState<string>('');
  const [driverName, setDriverName] = useState<string>('');
  const [plateNumber, setPlateNumber] = useState<string>('');
  const [cartonSearchCode, setCartonSearchCode] = useState<string>('');
  const [selectedCartonsForSales, setSelectedCartonsForSales] = useState<ErpCartonLabel[]>([]);
  const [salesScanError, setSalesScanError] = useState<string | null>(null);

  useEffect(() => {
    if (!sourceWhForRemittance && warehouses.length > 0) {
      const def = nonProductionWarehouses[0] || warehouses[0];
      setSourceWhForRemittance(def.id);
    }
  }, [warehouses, nonProductionWarehouses, sourceWhForRemittance]);

  const availableCartonsInWh = useMemo(() => {
    if (activeSubView !== 'wh_sales_remittance' || !sourceWhForRemittance) return [];
    // O(N) precomputed lock sets instead of O(N^2) validateCartonForSalesRemittance per carton
    const lockedNormRefs = new Set<string>();
    const salesDocCartonIds = new Set<string>();
    for (let i = 0; i < warehouseDocs.length; i++) {
      const d = warehouseDocs[i];
      if (d && d.status !== 'CANCELLED' && d.docType === 'SALES_REMITTANCE' && Array.isArray(d.cartonIds)) {
        for (let j = 0; j < d.cartonIds.length; j++) {
          salesDocCartonIds.add(d.cartonIds[j]);
        }
      }
    }
    for (let i = 0; i < allCartons.length; i++) {
      const c = allCartons[i];
      if (
        c.isSalesLocked ||
        c.status === 'SOLD' ||
        c.status === 'REMITTED' ||
        c.remittanceId ||
        c.lockedByDocNo ||
        (salesDocCartonIds.has(c.id) && c.status !== 'RETURNED')
      ) {
        const nr = normalizeFaSearch(c.referenceCode);
        if (nr) lockedNormRefs.add(nr);
      }
    }
    const out: ErpCartonLabel[] = [];
    for (let i = 0; i < allCartons.length; i++) {
      const c = allCartons[i];
      if (c.warehouseId !== sourceWhForRemittance) continue;
      if (
        c.isSalesLocked ||
        c.status === 'SOLD' ||
        c.status === 'REMITTED' ||
        c.status === 'IN_TRANSIT' ||
        c.status === 'ADJUSTED_OUT' ||
        c.status === 'VOID' ||
        c.remittanceId ||
        c.lockedByDocNo
      ) {
        continue;
      }
      if (salesDocCartonIds.has(c.id) && c.status !== 'RETURNED') continue;
      const nr = normalizeFaSearch(c.referenceCode);
      if (nr && lockedNormRefs.has(nr)) continue;
      out.push(c);
    }
    return out;
  }, [activeSubView, allCartons, warehouseDocs, sourceWhForRemittance]);

  const handleAddCartonToRemittance = (carton: ErpCartonLabel) => {
    setSalesScanError(null);
    if (selectedCartonsForSales.some(c => c.id === carton.id)) {
      const msg = `کارتن ${carton.referenceCode} هم‌اکنون در لیست این حواله انتخاب شده است.`;
      setSalesScanError(msg);
      showToast?.('error', msg);
      return;
    }
    const check = validateCartonForSalesRemittance(carton, allCartons, warehouseDocs, sourceWhForRemittance);
    if (!check.allowed) {
      setSalesScanError(check.reason || 'این بارکد غیرقابل فروش است');
      showToast?.('error', check.reason || 'این بارکد غیرقابل فروش است');
      return;
    }
    setSelectedCartonsForSales(prev => [carton, ...prev]);
  };

  const handleScanCartonInput = (code: string) => {
    setSalesScanError(null);
    if (!code.trim()) return;
    const clean = normalizeFaSearch(code);
    // Search across ALL cartons first so already-sold/locked barcodes report exact lock error!
    const foundGlobal = allCartons.find(
      c =>
        normalizeFaSearch(c.referenceCode) === clean ||
        normalizeFaSearch(c.serialNumber) === clean ||
        normalizeFaSearch(c.qrPayload).includes(clean)
    );
    if (!foundGlobal) {
      const msg = `بارکد / کد ارجاع «${code}» در سیستم یافت نشد.`;
      setSalesScanError(msg);
      showToast?.('error', msg);
      return;
    }
    const check = validateCartonForSalesRemittance(foundGlobal, allCartons, warehouseDocs, sourceWhForRemittance);
    if (!check.allowed) {
      setSalesScanError(check.reason || 'صدور حواله برای این بارکد مجاز نیست.');
      showToast?.('error', check.reason || 'صدور حواله برای این بارکد مجاز نیست.');
      return;
    }
    handleAddCartonToRemittance(foundGlobal);
    setCartonSearchCode('');
    showToast?.('success', `کارتن ${foundGlobal.referenceCode} به لیست حواله افزوده شد`);
  };

  const remTotalNetWeight = useMemo(
    () => Number(selectedCartonsForSales.reduce((sum, c) => sum + c.netWeightKg, 0).toFixed(3)),
    [selectedCartonsForSales]
  );
  const remTotalGrossWeight = useMemo(
    () => Number(selectedCartonsForSales.reduce((sum, c) => sum + c.grossWeightKg, 0).toFixed(3)),
    [selectedCartonsForSales]
  );

  const handleIssueSalesRemittance = async () => {
    setSalesScanError(null);
    if (selectedCartonsForSales.length === 0) {
      showToast?.('error', 'لطفاً حداقل یک کارتن را برای صدور حواله فروش انتخاب نمایید');
      return;
    }
    if (!customerName.trim()) {
      showToast?.('error', 'لطفاً نام مشتری / خریدار را وارد نمایید');
      return;
    }

    // Re-validate every carton against latest state right before persisting
    for (const c of selectedCartonsForSales) {
      const latest = allCartons.find(x => x.id === c.id) || c;
      const check = validateCartonForSalesRemittance(latest, allCartons, warehouseDocs, sourceWhForRemittance);
      if (!check.allowed) {
        setSalesScanError(check.reason || 'بارکد قفل‌شده شناسایی شد');
        showToast?.('error', check.reason || 'بارکد قفل‌شده شناسایی شد');
        return;
      }
    }

    const selWh = warehouses.find(w => w.id === sourceWhForRemittance);
    const dateToday = getTodayJalali();
    const exactTime = getExactTimeNow();
    const docNo = getNextPlainSequentialNumber(warehouseDocs.map(d => d.docNo), 1);
    const archiveCode = getNextPlainSequentialNumber(warehouseDocs.map(d => d.archiveCode), 1001);
    const lockTimestamp = Date.now();
    const remCartonIds = selectedCartonsForSales.map(c => c.id);

    const updatedCartons = allCartons.map(c => {
      if (remCartonIds.includes(c.id)) {
        const histEvent: ErpCartonHistoryEvent = {
          id: `hist_${Date.now()}_${Math.random()}`,
          stage: 'SALES_REMITTANCE',
          title: `حواله فروش و قفل دائمی بارکد به ${customerName}`,
          dateJalali: dateToday,
          timeExact: exactTime,
          actor: actorName,
          details: `خروج از ${selWh?.name || 'انبار'} | حواله ${docNo} | قفل فروش فعال شد | راننده: ${driverName || '—'} | پلاک: ${plateNumber || '—'}`,
          docNo,
          archiveCode
        };
        return {
          ...c,
          status: 'SOLD' as const,
          isSalesLocked: true,
          lockedByDocNo: docNo,
          lockedAt: lockTimestamp,
          remittanceId: docNo,
          history: [...(c.history || []), histEvent]
        };
      }
      return c;
    });

    const newDoc: ErpWarehouseDocument = {
      id: `whdoc_${Date.now()}`,
      docNo,
      archiveCode,
      docType: 'SALES_REMITTANCE',
      dateJalali: dateToday,
      timeExact: exactTime,
      createdAtMs: lockTimestamp,
      sourceWarehouseId: sourceWhForRemittance,
      sourceWarehouseName: selWh?.name,
      partyName: customerName.trim(),
      driverName,
      plateNumber,
      cartonIds: remCartonIds,
      cartonsCount: selectedCartonsForSales.length,
      totalGrossWeightKg: remTotalGrossWeight,
      totalNetWeightKg: remTotalNetWeight,
      status: 'COMPLETED',
      createdBy: actorName,
      notes: `حواله فروش (خروج بدون فی) برای ${customerName.trim()} — بارکدها قفل شدند`
    };

    await persistErpState(
      {
        ...erpState,
        cartonLabels: updatedCartons,
        warehouseDocuments: [newDoc, ...warehouseDocs]
      },
      `حواله فروش ${docNo} صادر و تمامی ${remCartonIds.length} بارکد به‌صورت دائمی قفل شدند.`
    );
    setSelectedCartonsForSales([]);
    setDriverName('');
    setPlateNumber('');
  };

  // -------------------------------------------------------------
  // 6. WH_INTER_REMITTANCE & 7. WH_INTER_RECEIPT
  // -------------------------------------------------------------
  const [transferSourceWh, setTransferSourceWh] = useState<string>('');
  const [transferTargetWh, setTransferTargetWh] = useState<string>('');
  const [selectedCartonsForTransfer, setSelectedCartonsForTransfer] = useState<ErpCartonLabel[]>([]);
  const [transferDriver, setTransferDriver] = useState<string>('');
  const [transferPlate, setTransferPlate] = useState<string>('');
  const [activeReceivingWh, setActiveReceivingWh] = useState<string>('ALL');

  useEffect(() => {
    if (!transferSourceWh && warehouses.length > 0) setTransferSourceWh(warehouses[0].id);
    if (!transferTargetWh && warehouses.length > 1) {
      const other = warehouses.find(w => w.id !== (transferSourceWh || warehouses[0].id));
      if (other) setTransferTargetWh(other.id);
    }
  }, [warehouses, transferSourceWh, transferTargetWh]);

  const availableCartonsForTransfer = useMemo(() => {
    if (activeSubView !== 'wh_transfer' || !transferSourceWh) return [];
    return allCartons.filter(c => validateCartonForTransfer(c, transferSourceWh).allowed);
  }, [activeSubView, allCartons, transferSourceWh]);

  const handleIssueInterWhTransfer = async () => {
    if (transferSourceWh === transferTargetWh) {
      showToast?.('error', 'انبار مبدا و مقصد نمی‌توانند یکسان باشند');
      return;
    }
    if (selectedCartonsForTransfer.length === 0) {
      showToast?.('error', 'لطفاً حداقل یک کارتن را برای انتقال انتخاب نمایید');
      return;
    }
    for (const c of selectedCartonsForTransfer) {
      const check = validateCartonForTransfer(c, transferSourceWh);
      if (!check.allowed) {
        showToast?.('error', check.reason || 'کارتن قابل انتقال نیست');
        return;
      }
    }

    const srcWh = warehouses.find(w => w.id === transferSourceWh);
    const tgtWh = warehouses.find(w => w.id === transferTargetWh);
    const dateToday = getTodayJalali();
    const exactTime = getExactTimeNow();
    const docNo = getNextPlainSequentialNumber(warehouseDocs.map(d => d.docNo), 1);
    const archiveCode = getNextPlainSequentialNumber(warehouseDocs.map(d => d.archiveCode), 1001);
    const docId = `whdoc_trf_${Date.now()}`;

    const trfCartonIds = selectedCartonsForTransfer.map(c => c.id);
    const totNet = Number(selectedCartonsForTransfer.reduce((sum, c) => sum + c.netWeightKg, 0).toFixed(3));
    const totGross = Number(selectedCartonsForTransfer.reduce((sum, c) => sum + c.grossWeightKg, 0).toFixed(3));

    const updatedCartons = allCartons.map(c => {
      if (trfCartonIds.includes(c.id)) {
        const histEvent: ErpCartonHistoryEvent = {
          id: `hist_${Date.now()}_${Math.random()}`,
          stage: 'INTER_WH_TRANSFER',
          title: `حواله انتقال از ${srcWh?.name} به ${tgtWh?.name}`,
          dateJalali: dateToday,
          timeExact: exactTime,
          actor: actorName,
          details: `صدور حواله انتقال بین‌انبار ${docNo} | در حال حمل`,
          docNo,
          archiveCode
        };
        return {
          ...c,
          status: 'IN_TRANSIT' as const,
          inTransitDocId: docId,
          history: [...(c.history || []), histEvent]
        };
      }
      return c;
    });

    const newDoc: ErpWarehouseDocument = {
      id: docId,
      docNo,
      archiveCode,
      docType: 'INTER_WH_TRANSFER',
      dateJalali: dateToday,
      timeExact: exactTime,
      createdAtMs: Date.now(),
      sourceWarehouseId: transferSourceWh,
      sourceWarehouseName: srcWh?.name,
      targetWarehouseId: transferTargetWh,
      targetWarehouseName: tgtWh?.name,
      driverName: transferDriver,
      plateNumber: transferPlate,
      cartonIds: trfCartonIds,
      cartonsCount: selectedCartonsForTransfer.length,
      totalGrossWeightKg: totGross,
      totalNetWeightKg: totNet,
      status: 'PENDING_RECEIPT',
      createdBy: actorName,
      notes: `حواله انتقال از ${srcWh?.name} به ${tgtWh?.name}`
    };

    await persistErpState(
      {
        ...erpState,
        cartonLabels: updatedCartons,
        warehouseDocuments: [newDoc, ...warehouseDocs]
      },
      `حواله بین‌انبار ${docNo} ثبت شد و در انتظار تایید ورود در «${tgtWh?.name}» قرار گرفت.`
    );
    setSelectedCartonsForTransfer([]);
  };

  const pendingInterWhReceipts = useMemo(() => {
    if (activeSubView !== 'wh_inter_receipt') return [];
    return warehouseDocs.filter(
      d =>
        d.docType === 'INTER_WH_TRANSFER' &&
        d.status === 'PENDING_RECEIPT' &&
        (activeReceivingWh === 'ALL' || d.targetWarehouseId === activeReceivingWh)
    );
  }, [activeSubView, warehouseDocs, activeReceivingWh]);

  const handleConfirmInterWhReceipt = async (transferDoc: ErpWarehouseDocument) => {
    const tgtWh = warehouses.find(w => w.id === transferDoc.targetWarehouseId);
    const dateToday = getTodayJalali();
    const exactTime = getExactTimeNow();
    const docNo = getNextPlainSequentialNumber(warehouseDocs.map(d => d.docNo), 1);
    const archiveCode = getNextPlainSequentialNumber(warehouseDocs.map(d => d.archiveCode), 1001);

    const updatedCartons = allCartons.map(c => {
      if (transferDoc.cartonIds?.includes(c.id)) {
        const histEvent: ErpCartonHistoryEvent = {
          id: `hist_${Date.now()}_${Math.random()}`,
          stage: 'INTER_WH_RECEIPT',
          title: `رسید تایید ورود در ${tgtWh?.name}`,
          dateJalali: dateToday,
          timeExact: exactTime,
          actor: actorName,
          details: `تایید وصول در ${tgtWh?.name} عطف به حواله ${transferDoc.docNo}`,
          docNo,
          archiveCode
        };
        return {
          ...c,
          warehouseId: transferDoc.targetWarehouseId || tgtWh?.id || c.warehouseId,
          status: 'IN_STOCK' as const,
          inTransitDocId: undefined,
          history: [...(c.history || []), histEvent]
        };
      }
      return c;
    });

    const updatedDocs = warehouseDocs.map(d =>
      d.id === transferDoc.id ? { ...d, status: 'COMPLETED' as const, receiverUserName: actorName } : d
    );

    const newDoc: ErpWarehouseDocument = {
      id: `whdoc_${Date.now()}`,
      docNo,
      archiveCode,
      docType: 'INTER_WH_RECEIPT',
      dateJalali: dateToday,
      timeExact: exactTime,
      createdAtMs: Date.now(),
      sourceWarehouseId: transferDoc.sourceWarehouseId,
      sourceWarehouseName: transferDoc.sourceWarehouseName,
      targetWarehouseId: transferDoc.targetWarehouseId,
      targetWarehouseName: tgtWh?.name,
      referenceDocId: transferDoc.id,
      cartonIds: transferDoc.cartonIds,
      cartonsCount: transferDoc.cartonsCount,
      totalGrossWeightKg: transferDoc.totalGrossWeightKg,
      totalNetWeightKg: transferDoc.totalNetWeightKg,
      status: 'COMPLETED',
      receiverUserName: actorName,
      createdBy: actorName,
      notes: `رسید تایید ورود حواله انتقال ${transferDoc.docNo}`
    };

    await persistErpState(
      {
        ...erpState,
        cartonLabels: updatedCartons,
        warehouseDocuments: [newDoc, ...updatedDocs]
      },
      `رسید ورود ${docNo} ثبت شد و کارتن‌ها وارد انبار مقصد گردیدند.`
    );
  };

  const handleCancelInterWhTransfer = async (transferDoc: ErpWarehouseDocument) => {
    const idSet = new Set(transferDoc.cartonIds || []);
    const updatedCartons = allCartons.map(c =>
      idSet.has(c.id)
        ? {
            ...c,
            warehouseId: transferDoc.sourceWarehouseId || c.warehouseId,
            status: 'IN_STOCK' as const,
            inTransitDocId: undefined
          }
        : c
    );
    const updatedDocs = warehouseDocs.map(d =>
      d.id === transferDoc.id ? { ...d, status: 'CANCELLED' as const } : d
    );
    await persistErpState(
      { ...erpState, cartonLabels: updatedCartons, warehouseDocuments: updatedDocs },
      `حواله بین‌انبار ${transferDoc.docNo} لغو و کارتن‌ها به انبار مبدا برگشت داده شد.`
    );
  };

  // -------------------------------------------------------------
  // 8. WH_SALES_RETURN (رسید مرجوعی از فروش - حفظ قفل بارکد پیش‌فرض)
  // -------------------------------------------------------------
  const [returnTargetWh, setReturnTargetWh] = useState<string>('');
  const [returnCustomer, setReturnCustomer] = useState<string>('');
  const [returnReason, setReturnReason] = useState<string>('عدم تطابق شید رنگ / کیفیت');
  const [returnCartonCode, setReturnCartonCode] = useState<string>('');
  const [selectedCartonsForReturn, setSelectedCartonsForReturn] = useState<ErpCartonLabel[]>([]);
  const [allowUnlockOnReturn, setAllowUnlockOnReturn] = useState<boolean>(false);

  useEffect(() => {
    if (!returnTargetWh && nonProductionWarehouses.length > 0) {
      setReturnTargetWh(nonProductionWarehouses[0].id);
    }
  }, [nonProductionWarehouses, returnTargetWh]);

  const handleAddCartonToReturn = () => {
    if (!returnCartonCode.trim()) return;
    const clean = normalizeFaSearch(returnCartonCode);
    const found = allCartons.find(
      c =>
        normalizeFaSearch(c.referenceCode) === clean ||
        normalizeFaSearch(c.serialNumber) === clean ||
        normalizeFaSearch(c.qrPayload).includes(clean)
    );
    if (found) {
      if (selectedCartonsForReturn.some(c => c.id === found.id)) {
        showToast?.('error', 'این کارتن قبلاً اضافه شده است');
        return;
      }
      setSelectedCartonsForReturn(prev => [found, ...prev]);
      setReturnCartonCode('');
      showToast?.('success', `کارتن ${found.referenceCode} به لیست مرجوعی اضافه شد`);
    } else {
      showToast?.('error', 'کارتنی با این مشخصات یافت نشد');
    }
  };

  const handleIssueSalesReturn = async () => {
    if (selectedCartonsForReturn.length === 0) {
      showToast?.('error', 'لطفاً حداقل یک کارتن مرجوعی انتخاب نمایید');
      return;
    }
    const tgtWh = warehouses.find(w => w.id === returnTargetWh);
    const dateToday = getTodayJalali();
    const exactTime = getExactTimeNow();
    const docNo = getNextPlainSequentialNumber(warehouseDocs.map(d => d.docNo), 1);
    const archiveCode = getNextPlainSequentialNumber(warehouseDocs.map(d => d.archiveCode), 1001);
    const retCartonIds = selectedCartonsForReturn.map(c => c.id);
    const totNet = Number(selectedCartonsForReturn.reduce((sum, c) => sum + c.netWeightKg, 0).toFixed(3));
    const totGross = Number(selectedCartonsForReturn.reduce((sum, c) => sum + c.grossWeightKg, 0).toFixed(3));

    const updatedCartons = allCartons.map(c => {
      if (retCartonIds.includes(c.id)) {
        const histEvent: ErpCartonHistoryEvent = {
          id: `hist_${Date.now()}_${Math.random()}`,
          stage: 'SALES_RETURN',
          title: `رسید مرجوعی از فروش به ${tgtWh?.name}`,
          dateJalali: dateToday,
          timeExact: exactTime,
          actor: actorName,
          details: `علت مرجوعی: ${returnReason} | مشتری: ${returnCustomer || '—'}`,
          docNo,
          archiveCode
        };
        return {
          ...c,
          warehouseId: returnTargetWh || c.warehouseId,
          status: 'RETURNED' as const,
          isSalesLocked: allowUnlockOnReturn ? false : true,
          history: [...(c.history || []), histEvent]
        };
      }
      return c;
    });

    const newDoc: ErpWarehouseDocument = {
      id: `whdoc_${Date.now()}`,
      docNo,
      archiveCode,
      docType: 'SALES_RETURN',
      dateJalali: dateToday,
      timeExact: exactTime,
      createdAtMs: Date.now(),
      targetWarehouseId: returnTargetWh,
      targetWarehouseName: tgtWh?.name,
      partyName: returnCustomer || 'مشتری نامشخص',
      cartonIds: retCartonIds,
      cartonsCount: selectedCartonsForReturn.length,
      totalGrossWeightKg: totGross,
      totalNetWeightKg: totNet,
      status: 'COMPLETED',
      createdBy: actorName,
      notes: `مرجوعی از فروش به دلیل: ${returnReason}`
    };

    await persistErpState(
      {
        ...erpState,
        cartonLabels: updatedCartons,
        warehouseDocuments: [newDoc, ...warehouseDocs]
      },
      `رسید مرجوعی ${docNo} ثبت شد و کالا به موجودی انبار برگشت.`
    );
    setSelectedCartonsForReturn([]);
  };

  // -------------------------------------------------------------
  // 9. SUBVIEW: WH_STOCK_ADJUSTMENT (اصلاح دستی مانده انبار - افزایش / کاهش)
  // -------------------------------------------------------------
  const [adjMode, setAdjMode] = useState<'INCREASE' | 'DECREASE'>('INCREASE');
  const [adjWhId, setAdjWhId] = useState<string>('');
  const [adjItemId, setAdjItemId] = useState<string>('');
  const [adjGrade, setAdjGrade] = useState<'A' | 'B' | 'C'>('A');
  const [adjCartons, setAdjCartons] = useState<number>(0);
  const [adjWeightKg, setAdjWeightKg] = useState<number>(0);
  const [adjUnitCost, setAdjUnitCost] = useState<number>(0);
  const [adjReason, setAdjReason] = useState<string>('انبارگردانی و تطبیق موجودی فیزیکی');
  const [adjDate, setAdjDate] = useState<string>(getTodayJalali());
  const [adjSelectedCartonIds, setAdjSelectedCartonIds] = useState<string[]>([]);
  const [adjGenCartonsOnInc, setAdjGenCartonsOnInc] = useState<boolean>(false);

  useEffect(() => {
    if (!adjWhId && warehouses.length > 0) setAdjWhId(warehouses[0].id);
  }, [warehouses, adjWhId]);

  useEffect(() => {
    if (!adjItemId && allItems.length > 0) {
      setAdjItemId(allItems[0].id);
      setAdjUnitCost(allItems[0].unitCost || 0);
    }
  }, [allItems, adjItemId]);

  const adjCandidateCartons = useMemo(() => {
    if (activeSubView !== 'wh_adjustment') return [];
    return allCartons.filter(
      c =>
        c.warehouseId === adjWhId &&
        c.productId === adjItemId &&
        normalizeGrade(c.grade) === adjGrade &&
        (c.status === 'IN_STOCK' || c.status === 'RETURNED' || !c.status) &&
        !c.isSalesLocked
    );
  }, [activeSubView, allCartons, adjWhId, adjItemId, adjGrade]);

  const currentScopedStockForAdj = useMemo(() => {
    if (activeSubView !== 'wh_adjustment') return 0;
    const matchingCartons = allCartons.filter(
      c =>
        c.warehouseId === adjWhId &&
        c.productId === adjItemId &&
        normalizeGrade(c.grade) === adjGrade &&
        (c.status === 'IN_STOCK' || c.status === 'RETURNED' || !c.status)
    );
    const cartonKg = matchingCartons.reduce((s, c) => s + Number(c.netWeightKg || 0), 0);
    const bulkMap = computeBulkStockByKey(warehouseDocs, adjWhId);
    const bulkEntry = bulkMap.get(`${adjItemId}_${adjGrade}`);
    const bulkKg = bulkEntry?.bulkNetKg || 0;
    if (matchingCartons.length === 0 && !bulkEntry && adjGrade === 'A') {
      const targetItem = allItems.find(x => x.id === adjItemId);
      const byWh = targetItem?.stockByWarehouse;
      const fallbackKg = byWh && adjWhId && Object.prototype.hasOwnProperty.call(byWh, adjWhId)
        ? Number(byWh[adjWhId] || 0)
        : targetItem && targetItem.warehouseId === adjWhId
        ? Number(targetItem.stockQty || 0)
        : 0;
      if (fallbackKg > 0) return Number(fallbackKg.toFixed(3));
    }
    return Number((cartonKg + bulkKg).toFixed(3));
  }, [activeSubView, allCartons, allItems, warehouseDocs, adjWhId, adjItemId, adjGrade]);

  const adjustmentDocs = useMemo(() => {
    if (activeSubView !== 'wh_stock_adjustment') return [];
    return warehouseDocs.filter(
      d => (d.docType === 'STOCK_ADJUSTMENT_IN' || d.docType === 'STOCK_ADJUSTMENT_OUT') && d.status !== 'CANCELLED'
    );
  }, [activeSubView, warehouseDocs]);

  const handleApplyStockAdjustment = async () => {
    const wh = warehouses.find(w => w.id === adjWhId);
    const item = allItems.find(i => i.id === adjItemId);
    if (!wh || !item) {
      showToast?.('error', 'انبار و کالا را انتخاب نمایید');
      return;
    }
    if (!adjReason.trim()) {
      showToast?.('error', 'ذکر علت اصلاح مانده انبار الزامی است');
      return;
    }

    const selectedDecreaseCartons =
      adjMode === 'DECREASE' ? allCartons.filter(c => adjSelectedCartonIds.includes(c.id)) : [];

    const effectiveWeightKg =
      selectedDecreaseCartons.length > 0
        ? Number(selectedDecreaseCartons.reduce((s, c) => s + Number(c.netWeightKg || 0), 0).toFixed(3))
        : Number(Number(adjWeightKg || 0).toFixed(3));
    const effectiveCartons =
      selectedDecreaseCartons.length > 0 ? selectedDecreaseCartons.length : Math.max(0, Math.round(adjCartons));

    if (effectiveWeightKg <= 0) {
      showToast?.('error', 'لطفاً وزن اصلاحی (بیشتر از صفر) یا کارتن‌های مورد نظر را مشخص کنید');
      return;
    }

    if (adjMode === 'DECREASE' && selectedDecreaseCartons.length === 0 && effectiveWeightKg > currentScopedStockForAdj) {
      showToast?.(
        'error',
        `مقدار کاهش (${effectiveWeightKg} Kg) از موجودی فعلی (${currentScopedStockForAdj} Kg) بیشتر است و باعث منفی شدن انبار می‌شود.`
      );
      return;
    }

    const dateToday = adjDate.trim() || getTodayJalali();
    const exactTime = getExactTimeNow();
    const docNo = getNextPlainSequentialNumber(warehouseDocs.map(d => d.docNo), 1);
    const archiveCode = getNextPlainSequentialNumber(warehouseDocs.map(d => d.archiveCode), 1001);
    const docId = `whdoc_adj_${Date.now()}`;
    const rate = Math.max(0, Number(adjUnitCost || item.unitCost || 0));
    const totalVal = Math.round(effectiveWeightKg * rate);

    let updatedCartons = allCartons;
    const generatedCartons: ErpCartonLabel[] = [];
    let nextSerial = erpState.nextSerialCounter || 1000;

    if (adjMode === 'DECREASE' && selectedDecreaseCartons.length > 0) {
      const decIds = new Set(selectedDecreaseCartons.map(c => c.id));
      updatedCartons = allCartons.map(c => {
        if (decIds.has(c.id)) {
          const ev: ErpCartonHistoryEvent = {
            id: `hist_adj_${Date.now()}_${Math.random()}`,
            stage: 'STOCK_ADJUSTMENT',
            title: `کسر دستی موجودی از ${wh.name}`,
            dateJalali: dateToday,
            timeExact: exactTime,
            actor: actorName,
            details: `سند اصلاحی ${docNo} | علت: ${adjReason.trim()}`,
            docNo,
            archiveCode
          };
          return { ...c, status: 'ADJUSTED_OUT' as const, history: [...(c.history || []), ev] };
        }
        return c;
      });
    } else if (adjMode === 'INCREASE' && adjGenCartonsOnInc && effectiveCartons > 0 && effectiveCartons <= 200) {
      const avgNet = Number((effectiveWeightKg / effectiveCartons).toFixed(3));
      const cleanDate = dateToday.replace(/\//g, '').slice(2);
      for (let i = 0; i < effectiveCartons; i++) {
        nextSerial += 1;
        const thisNet = i === effectiveCartons - 1 ? Number((effectiveWeightKg - avgNet * (effectiveCartons - 1)).toFixed(3)) : avgNet;
        const refCode = `ADJ-${String(nextSerial).padStart(5, '0')}-${thisNet.toFixed(2)}`;
        generatedCartons.push({
          id: `carton_adj_${Date.now()}_${i}`,
          serialNumber: `SN-${cleanDate}-${String(nextSerial).padStart(5, '0')}`,
          referenceCode: refCode,
          qrPayload: `DLKAM-ERP|ADJ|REF:${refCode}|ITEM:${item.code}|NET:${thisNet}KG`,
          productId: item.id,
          productCode: item.code,
          productName: item.name,
          yarnCount: item.yarnCount || '150/48',
          colorName: item.colorName || 'سفید',
          lotNumber: `ADJ-${docNo}`,
          machineCode: 'اصلاحیه',
          shift: 'تعدیل',
          grade: adjGrade,
          grossWeightKg: Number((thisNet + 1.8).toFixed(3)),
          ...(() => {
            const tareSpec = resolveItemTareSpec(item, erpState.boms || []);
            return {
              conesCount: tareSpec.defaultConesPerCarton,
              coneWeightGrams: tareSpec.coneWeightGrams,
              cartonWeightGrams: tareSpec.cartonWeightGrams
            };
          })(),
          totalTareKg: 1.8,
          netWeightKg: thisNet,
          unitCostPerKg: rate,
          totalCostRials: Math.round(thisNet * rate),
          warehouseId: wh.id,
          status: 'IN_STOCK',
          isSalesLocked: false,
          createdAt: Date.now(),
          createdDateJalali: dateToday,
          createdTimeExact: exactTime,
          createdBy: actorName,
          history: [
            {
              id: `hist_adj_${Date.now()}_${i}`,
              stage: 'STOCK_ADJUSTMENT',
              title: `افزایش دستی موجودی در ${wh.name}`,
              dateJalali: dateToday,
              timeExact: exactTime,
              actor: actorName,
              details: `سند اصلاحی ${docNo} | علت: ${adjReason.trim()}`,
              docNo,
              archiveCode
            }
          ]
        });
      }
      updatedCartons = [...generatedCartons, ...allCartons];
    }

    const line: ErpWarehouseDocItemLine = {
      id: `line_adj_${Date.now()}`,
      itemId: item.id,
      itemCode: item.code,
      itemName: item.name,
      grade: adjGrade,
      cartonsCount: effectiveCartons,
      grossWeightKg: effectiveWeightKg,
      netWeightKg: effectiveWeightKg,
      unitCostRials: rate,
      totalCostRials: totalVal,
      notes: adjReason.trim()
    };

    const docType: ErpWarehouseDocType = adjMode === 'INCREASE' ? 'STOCK_ADJUSTMENT_IN' : 'STOCK_ADJUSTMENT_OUT';
    const newDoc: ErpWarehouseDocument = {
      id: docId,
      docNo,
      archiveCode,
      docType,
      dateJalali: dateToday,
      timeExact: exactTime,
      createdAtMs: Date.now(),
      sourceWarehouseId: adjMode === 'DECREASE' ? wh.id : undefined,
      sourceWarehouseName: adjMode === 'DECREASE' ? wh.name : undefined,
      targetWarehouseId: adjMode === 'INCREASE' ? wh.id : undefined,
      targetWarehouseName: adjMode === 'INCREASE' ? wh.name : undefined,
      cartonIds:
        adjMode === 'DECREASE'
          ? selectedDecreaseCartons.map(c => c.id)
          : generatedCartons.map(c => c.id),
      docItems: [line],
      cartonsCount: effectiveCartons,
      totalGrossWeightKg: effectiveWeightKg,
      totalNetWeightKg: effectiveWeightKg,
      unitCostRials: rate,
      totalCostRials: totalVal,
      adjustmentReason: adjReason.trim(),
      status: 'COMPLETED',
      createdBy: actorName,
      notes: `${adjMode === 'INCREASE' ? 'افزایش دستی' : 'کاهش دستی'} مانده انبار: ${adjReason.trim()}`
    };

    await persistErpState(
      {
        ...erpState,
        cartonLabels: updatedCartons,
        warehouseDocuments: [newDoc, ...warehouseDocs],
        nextSerialCounter: nextSerial
      },
      `سند اصلاح مانده انبار ${docNo} (${adjMode === 'INCREASE' ? '+' : '-'}${effectiveWeightKg} Kg) ثبت شد.`
    );
    setAdjCartons(0);
    setAdjWeightKg(0);
    setAdjSelectedCartonIds([]);
  };

  // -------------------------------------------------------------
  // 10. WH_RECEIPT_ISSUE (رسید خرید مواد و حواله مصرف خط تولید)
  // -------------------------------------------------------------
  const [riDocType, setRiDocType] = useState<'RECEIPT_PURCHASE' | 'ISSUE_PRODUCTION'>('RECEIPT_PURCHASE');
  const [riWhId, setRiWhId] = useState<string>('');
  const [riItemId, setRiItemId] = useState<string>('');
  const [riGrade, setRiGrade] = useState<'A' | 'B' | 'C'>('A');
  const [riWeightKg, setRiWeightKg] = useState<number>(0);
  const [riCartons, setRiCartons] = useState<number>(0);
  const [riUnitCost, setRiUnitCost] = useState<number>(0);
  const [riPartyOrLine, setRiPartyOrLine] = useState<string>('');
  const [riNotes, setRiNotes] = useState<string>('');

  useEffect(() => {
    if (!riWhId && warehouses.length > 0) setRiWhId(warehouses[0].id);
  }, [warehouses, riWhId]);
  useEffect(() => {
    if (!riItemId && allItems.length > 0) {
      setRiItemId(allItems[0].id);
      setRiUnitCost(allItems[0].unitCost || 0);
    }
  }, [allItems, riItemId]);

  const handleSaveReceiptOrIssue = async () => {
    const wh = warehouses.find(w => w.id === riWhId);
    const item = allItems.find(i => i.id === riItemId);
    if (!wh || !item) {
      showToast?.('error', 'لطفاً انبار و کالا را انتخاب نمایید');
      return;
    }
    if (riWeightKg <= 0) {
      showToast?.('error', 'وزن/مقدار باید بیشتر از صفر باشد');
      return;
    }

    const bulkMap = computeBulkStockByKey(warehouseDocs, wh.id);
    const cartonKg = allCartons
      .filter(c => c.warehouseId === wh.id && c.productId === item.id && (c.status === 'IN_STOCK' || c.status === 'RETURNED' || !c.status))
      .reduce((s, c) => s + Number(c.netWeightKg || 0), 0);
    const bulkKg = bulkMap.get(`${item.id}_${riGrade}`)?.bulkNetKg || 0;
    const availKg = Number((cartonKg + bulkKg).toFixed(3));

    if (riDocType === 'ISSUE_PRODUCTION' && riWeightKg > availKg) {
      showToast?.('error', `موجودی کافی در «${wh.name}» وجود ندارد (موجودی فعلی: ${availKg} Kg).`);
      return;
    }

    const dateToday = getTodayJalali();
    const exactTime = getExactTimeNow();
    const docNo = getNextPlainSequentialNumber(warehouseDocs.map(d => d.docNo), 1);
    const archiveCode = getNextPlainSequentialNumber(warehouseDocs.map(d => d.archiveCode), 1001);
    const netKg = Number(Number(riWeightKg).toFixed(3));
    const rate = Math.max(0, Number(riUnitCost || item.unitCost || 0));
    const line: ErpWarehouseDocItemLine = {
      id: `line_ri_${Date.now()}`,
      itemId: item.id,
      itemCode: item.code,
      itemName: item.name,
      grade: riGrade,
      cartonsCount: Math.max(0, Math.round(riCartons)),
      grossWeightKg: netKg,
      netWeightKg: netKg,
      unitCostRials: rate,
      totalCostRials: Math.round(netKg * rate),
      notes: riNotes
    };

    const newDoc: ErpWarehouseDocument = {
      id: `whdoc_ri_${Date.now()}`,
      docNo,
      archiveCode,
      docType: riDocType,
      dateJalali: dateToday,
      timeExact: exactTime,
      createdAtMs: Date.now(),
      sourceWarehouseId: riDocType === 'ISSUE_PRODUCTION' ? wh.id : undefined,
      sourceWarehouseName: riDocType === 'ISSUE_PRODUCTION' ? wh.name : undefined,
      targetWarehouseId: riDocType === 'RECEIPT_PURCHASE' ? wh.id : undefined,
      targetWarehouseName: riDocType === 'RECEIPT_PURCHASE' ? wh.name : undefined,
      partyName: riPartyOrLine || (riDocType === 'ISSUE_PRODUCTION' ? 'خط تولید کارخانه' : 'تامین‌کننده'),
      cartonIds: [],
      docItems: [line],
      cartonsCount: Math.max(0, Math.round(riCartons)),
      totalGrossWeightKg: netKg,
      totalNetWeightKg: netKg,
      unitCostRials: rate,
      totalCostRials: Math.round(netKg * rate),
      status: 'COMPLETED',
      createdBy: actorName,
      notes: riNotes || getDocTypePersianLabel(riDocType)
    };

    await persistErpState(
      { ...erpState, warehouseDocuments: [newDoc, ...warehouseDocs] },
      `${getDocTypePersianLabel(riDocType)} شماره ${docNo} ثبت شد.`
    );
    setRiWeightKg(0);
    setRiCartons(0);
  };

  // -------------------------------------------------------------
  // 11. WH_ARCHIVE & DOC MODAL
  // -------------------------------------------------------------
  const [archiveFilterType, setArchiveFilterType] = useState<string>('ALL');
  const [archiveWhFilter, setArchiveWhFilter] = useState<string>('ALL');
  const [archiveOpFilter, setArchiveOpFilter] = useState<string>('ALL');
  const [archiveActiveFyOnly, setArchiveActiveFyOnly] = useState<boolean>(true);
  const [archivePage, setArchivePage] = useState<number>(1);
  const [archiveSearchTerm, setArchiveSearchTerm] = useState<string>('');
  const [selectedDocForModal, setSelectedDocForModal] = useState<ErpWarehouseDocument | null>(null);
  const [isLoadingDocDetail, setIsLoadingDocDetail] = useState<boolean>(false);
  const [modalExtraCartons, setModalExtraCartons] = useState<ErpCartonLabel[]>([]);

  useEffect(() => {
    const doc = selectedDocForModal as any;
    if (!doc || !doc.id) {
      setModalExtraCartons([]);
      setIsLoadingDocDetail(false);
      return;
    }
    if (!doc._docItemsDeferred) {
      setModalExtraCartons([]);
      setIsLoadingDocDetail(false);
      return;
    }
    let cancelled = false;
    setIsLoadingDocDetail(true);
    const compId = selectedCompany?.id || erpState.companyId;
    const compName = selectedCompany?.name || erpState.companyName || '';
    apiCall<any>(
      `/industrial-erp/warehouse/doc-detail?companyId=${encodeURIComponent(compId)}&companyName=${encodeURIComponent(compName)}&docId=${encodeURIComponent(String(doc.id))}`,
      'GET'
    )
      .then((res) => {
        if (cancelled) return;
        if (res?.success && res?.document) {
          setSelectedDocForModal(res.document);
          setModalExtraCartons(Array.isArray(res.cartonLabels) ? res.cartonLabels : []);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setIsLoadingDocDetail(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedDocForModal?.id, (selectedDocForModal as any)?._docItemsDeferred, selectedCompany?.id, erpState.companyId]);

  useEffect(() => {
    setArchivePage(1);
  }, [archiveFilterType, archiveWhFilter, archiveOpFilter, archiveActiveFyOnly, archiveSearchTerm]);

  const archiveSayanOps = useMemo(() => {
    if (activeSubView !== 'wh_archive') return [];
    const map = new Map<string, string>();
    for (let i = 0; i < warehouseDocs.length; i++) {
      const d = warehouseDocs[i];
      if (d?.sayanOpCode) {
        map.set(String(d.sayanOpCode), d.sayanOpTitle || getDocTypePersianLabel(d.docType));
      }
    }
    return Array.from(map.entries())
      .map(([code, title]) => ({ code, title }))
      .sort((a, b) => Number(a.code) - Number(b.code) || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0));
  }, [activeSubView, warehouseDocs]);

  const getDocCartons = (doc: ErpWarehouseDocument): ErpCartonLabel[] => {
    const ids = doc.cartonIds || [];
    if (ids.length === 0) return [];
    const out: ErpCartonLabel[] = [];
    for (let i = 0; i < ids.length; i++) {
      const c = cartonByIdMap.get(ids[i]);
      if (c) out.push(c);
    }
    return out;
  };

  const filteredWarehouseDocs = useMemo(() => {
    if (activeSubView !== 'wh_archive') return [];
    return warehouseDocs.filter(d => {
      if (archiveActiveFyOnly) {
        const docFy = String(d.fiscalYearShamsi || d.dateJalali || '')
          .replace(/[۰-۹]/g, c => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(c)))
          .replace(/[٠-٩]/g, c => String('٠١٢٣٤٥٦٧٨٩'.indexOf(c)))
          .slice(0, 4);
        if (docFy && docFy !== activeFyShamsi) return false;
      }
      if (archiveFilterType !== 'ALL' && d.docType !== archiveFilterType) return false;
      if (archiveOpFilter !== 'ALL' && String(d.sayanOpCode || '') !== archiveOpFilter) return false;
      if (
        archiveWhFilter !== 'ALL' &&
        d.sourceWarehouseId !== archiveWhFilter &&
        d.targetWarehouseId !== archiveWhFilter
      ) {
        return false;
      }
      if (archiveSearchTerm.trim()) {
        const linkedCartons = getDocCartons(d);
        const statusText =
          d.status === 'COMPLETED' ? 'نهایی شده' : d.status === 'CANCELLED' ? 'لغو شده' : 'در انتظار تایید مقصد';
        const extraFields: unknown[] = [];
        for (const c of linkedCartons) {
          extraFields.push(c.referenceCode, c.serialNumber, c.productName, c.productCode, c.lotNumber, c.netWeightKg);
        }
        for (const ln of d.docItems || []) {
          extraFields.push(ln.itemCode, ln.itemName, ln.hambaft, ln.referenceCode, ln.barcode);
        }
        return matchesSearchQuery(archiveSearchTerm, [
          d.docNo,
          d.archiveCode,
          d.docType,
          getDocTypePersianLabel(d.docType),
          d.sayanOpCode,
          d.sayanOpTitle,
          d.periodType,
          d.approvalStatus,
          d.sendStatus,
          d.referenceText,
          d.sourceWarehouseName,
          d.targetWarehouseName,
          d.partyName,
          d.driverName,
          d.plateNumber,
          d.createdBy,
          d.receiverUserName,
          d.dateJalali,
          d.timeExact,
          d.notes,
          d.adjustmentReason,
          statusText,
          ...extraFields
        ]);
      }
      return true;
    });
  }, [
    activeSubView,
    warehouseDocs,
    cartonByIdMap,
    archiveActiveFyOnly,
    activeFyShamsi,
    archiveFilterType,
    archiveOpFilter,
    archiveWhFilter,
    archiveSearchTerm
  ]);

  const getDocTypeColorClass = (type: ErpWarehouseDocType) => {
    switch (type) {
      case 'OPENING_BALANCE':
        return 'text-cyan-700 dark:text-cyan-300';
      case 'PRODUCTION_DELIVERY':
        return 'text-orange-700 dark:text-orange-300';
      case 'RECEIPT_PRODUCTION':
      case 'RECEIPT_PURCHASE':
        return 'text-emerald-700 dark:text-emerald-300';
      case 'SALES_REMITTANCE':
        return 'text-blue-700 dark:text-blue-300';
      case 'INTER_WH_TRANSFER':
        return 'text-purple-700 dark:text-purple-300';
      case 'INTER_WH_RECEIPT':
        return 'text-indigo-700 dark:text-indigo-300';
      case 'SALES_RETURN':
      case 'STOCK_ADJUSTMENT_OUT':
      case 'ISSUE_PRODUCTION':
        return 'text-rose-700 dark:text-rose-300';
      case 'STOCK_ADJUSTMENT_IN':
        return 'text-teal-700 dark:text-teal-300';
      default:
        return 'text-slate-700 dark:text-slate-300';
    }
  };

  // -------------------------------------------------------------
  // 12. WH_TRACKING (رهگیری جامع کارتن با کد ارجاع / بارکد)
  // -------------------------------------------------------------
  const [trackingCodeInput, setTrackingCodeInput] = useState<string>('');
  const [trackedCarton, setTrackedCarton] = useState<ErpCartonLabel | null>(null);
  const [trackingWhFilter, setTrackingWhFilter] = useState<string>('ALL');
  const [trackingStatusFilter, setTrackingStatusFilter] = useState<'ALL' | 'IN_STOCK' | 'SOLD'>('ALL');
  const [trackingPage, setTrackingPage] = useState<number>(1);
  const [kardexPage, setKardexPage] = useState<number>(1);
  const [stockPage, setStockPage] = useState<number>(1);

  const handleTrackCarton = (codeToSearch?: string) => {
    const q = normalizeFaSearch(codeToSearch || trackingCodeInput);
    if (!q) return;
    const found = allCartons.find(
      c =>
        normalizeFaSearch(c.referenceCode) === q ||
        normalizeFaSearch(c.serialNumber) === q ||
        normalizeFaSearch(c.qrPayload).includes(q)
    );
    if (found) {
      setTrackedCarton(found);
      showToast?.('success', `کارتن با کد ارجاع ${found.referenceCode} یافت شد`);
    } else {
      setTrackedCarton(null);
      showToast?.('error', 'کارتنی با این کد ارجاع یا بارکد در سامانه یافت نشد');
    }
  };

  const filteredTrackingCartons = useMemo(() => {
    if (activeSubView !== 'wh_tracking') return [];
    const q = trackingCodeInput.trim();
    return allCartons.filter(c => {
      if (trackingWhFilter !== 'ALL' && c.warehouseId !== trackingWhFilter) return false;
      if (trackingStatusFilter === 'IN_STOCK') {
        if (c.status && c.status !== 'IN_STOCK' && c.status !== 'RETURNED') return false;
      } else if (trackingStatusFilter === 'SOLD') {
        if (c.status !== 'SOLD' && c.status !== 'REMITTED' && !c.isSalesLocked) return false;
      }
      if (q && !matchesSearchQuery(q, [c.referenceCode, c.serialNumber, c.productCode, c.productName, c.lotNumber, c.productionVoucherNo])) {
        return false;
      }
      return true;
    });
  }, [activeSubView, allCartons, trackingWhFilter, trackingStatusFilter, trackingCodeInput]);

  const trackingStats = useMemo(() => {
    if (activeSubView !== 'wh_tracking') {
      return { total: 0, inStockCount: 0, inStockKg: 0, soldCount: 0, soldKg: 0 };
    }
    let inStockCount = 0;
    let inStockKg = 0;
    let soldCount = 0;
    let soldKg = 0;
    for (const c of allCartons) {
      if (trackingWhFilter !== 'ALL' && c.warehouseId !== trackingWhFilter) continue;
      const kg = Number(c.netWeightKg || 0);
      if (c.status === 'SOLD' || c.status === 'REMITTED' || c.isSalesLocked) {
        soldCount++;
        soldKg += kg;
      } else if (c.status !== 'ADJUSTED_OUT') {
        inStockCount++;
        inStockKg += kg;
      }
    }
    return {
      total: inStockCount + soldCount,
      inStockCount,
      inStockKg: Number(inStockKg.toFixed(2)),
      soldCount,
      soldKg: Number(soldKg.toFixed(2))
    };
  }, [activeSubView, allCartons, trackingWhFilter]);

  useEffect(() => {
    setTrackingPage(1);
  }, [trackingCodeInput, trackingWhFilter, trackingStatusFilter]);

  useEffect(() => {
    if (activeSubView === 'wh_tracking' && !trackedCarton && allCartons.length > 0) {
      setTrackedCarton(allCartons[0]);
    }
  }, [activeSubView, allCartons, trackedCarton]);

  // -------------------------------------------------------------
  // 13. WH_STOCK_REPORT & WH_KARDEX (موجودی، کاردکس ورود/خروج/مانده وزن + گردش گروه‌ها)
  // -------------------------------------------------------------
  const [stockWhFilter, setStockWhFilter] = useState<string>('ALL');
  const [stockGradeFilter, setStockGradeFilter] = useState<'ALL' | 'A' | 'B' | 'C'>('ALL');
  const [kardexItemFilter, setKardexItemFilter] = useState<string>('ALL');
  const [kardexHambaftFilter, setKardexHambaftFilter] = useState<string>('ALL');
  const [showHambaftBreakdownPanel, setShowHambaftBreakdownPanel] = useState<boolean>(true);
  const [selectedCommodityGroupFilter, setSelectedCommodityGroupFilter] = useState<string>('ALL');
  const [expandedTurnoverGroupIds, setExpandedTurnoverGroupIds] = useState<Record<string, boolean>>({});
  const [showGroupTurnoverPanel, setShowGroupTurnoverPanel] = useState<boolean>(true);
  const [kardexSearch, setKardexSearch] = useState<string>('');
  const deferredKardexSearch = useDeferredValue(kardexSearch);
  const [kardexBrowseMode, setKardexBrowseMode] = useState<'TREE' | 'LIST' | 'ALL_LEDGER'>('TREE');
  const [kardexOnlyActiveItems, setKardexOnlyActiveItems] = useState<boolean>(true);
  const [kardexDirectionFilter, setKardexDirectionFilter] = useState<'ALL' | 'IN' | 'OUT' | 'OPENING'>('ALL');
  const [kardexDetailTab, setKardexDetailTab] = useState<'LEDGER' | 'CARTONS'>('LEDGER');
  const [kardexGroupSearch, setKardexGroupSearch] = useState<string>('');
  const [kardexCartonPage, setKardexCartonPage] = useState<number>(1);
  const [isCompactMobile, setIsCompactMobile] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth < 768 : false
  );
  const [remoteHambaftList, setRemoteHambaftList] = useState<
    Array<{
      hambaft: string;
      stage?: string | null;
      title?: string | null;
      registered?: boolean;
      linesCount: number;
      cartonsCount: number;
      inStockCartons: number;
      inStockKg: number;
    }>
  >([]);
  const registeredHambaftLots: ErpHambaftLot[] = useMemo(
    () => erpState.hambaftLots || [],
    [erpState.hambaftLots]
  );
  const lastRequestedHambaftTsRef = useRef<number>(0);
  useEffect(() => {
    if (
      requestedKardexHambaft &&
      requestedKardexHambaft.code &&
      requestedKardexHambaft.ts !== lastRequestedHambaftTsRef.current
    ) {
      lastRequestedHambaftTsRef.current = requestedKardexHambaft.ts;
      setKardexItemFilter('ALL');
      setKardexHambaftFilter(requestedKardexHambaft.code);
      setKardexDetailTab('LEDGER');
      setKardexPage(1);
    }
  }, [requestedKardexHambaft]);
  const remoteHambaftFetchedKeyRef = useRef<string>('');
  const itemKardexCacheRef = useRef<
    Map<
      string,
      {
        warehouseDocuments: ErpWarehouseDocument[];
        cartonLabels: ErpCartonLabel[];
        productionVouchers: ErpProductionVoucher[];
      }
    >
  >(new Map());
  const [remoteItemKardex, setRemoteItemKardex] = useState<{
    key: string;
    itemId: string;
    hambaft: string;
    warehouseDocuments: ErpWarehouseDocument[];
    cartonLabels: ErpCartonLabel[];
    productionVouchers: ErpProductionVoucher[];
  } | null>(null);
  const [isLoadingRemoteKardex, setIsLoadingRemoteKardex] = useState<boolean>(false);
  const [whNavHistory, setWhNavHistory] = useState<
    Array<{
      subView: ErpSubViewId;
      groupId: string;
      itemId: string;
      grade: 'ALL' | 'A' | 'B' | 'C';
    }>
  >([]);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(max-width: 767px)');
    const sync = () => setIsCompactMobile(mq.matches);
    sync();
    mq.addEventListener?.('change', sync);
    return () => mq.removeEventListener?.('change', sync);
  }, []);

  const normalizeCodeDigits = (val?: string | null): string =>
    String(val || '')
      .replace(/[۰-۹]/g, d => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
      .replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
      .trim();

  // Sayan group 00 ("مشخصات کالا": grade A/AA/B/C, twist Z/S, machine numbers 1..12) are lookup attributes, NOT warehouse stock items
  const isNonInventorySpecGroupDirect = (g?: ErpCommodityGroup | null): boolean => {
    if (!g) return false;
    const code = normalizeCodeDigits(g.code);
    if (code === '00' || code.startsWith('00')) return true;
    const name = normalizeFaSearch(g.name || '');
    if (
      name.includes('مشخصات کالا') ||
      name.includes('درجه کیفی') ||
      name.includes('گرید') ||
      name.includes('جهت تاب') ||
      name.includes('شماره دستگاه')
    ) {
      return true;
    }
    return false;
  };

  const nonInventorySpecGroupIds = useMemo(() => {
    const excluded = new Set<string>();
    const queue: string[] = [];
    for (const g of groups) {
      if (isNonInventorySpecGroupDirect(g)) {
        excluded.add(g.id);
        queue.push(g.id);
      }
    }
    while (queue.length > 0) {
      const cur = queue.shift()!;
      for (const g of groups) {
        if ((g.parentId || null) === cur && !excluded.has(g.id)) {
          excluded.add(g.id);
          queue.push(g.id);
        }
      }
    }
    return excluded;
  }, [groups]);

  const inventoryGroups = useMemo(
    () => groups.filter(g => !nonInventorySpecGroupIds.has(g.id)),
    [groups, nonInventorySpecGroupIds]
  );

  const isNonInventorySpecGroupName = (rawName?: string): boolean => {
    const gName = normalizeFaSearch(rawName || '');
    return (
      gName.includes('مشخصات کالا') ||
      gName.includes('درجه کیفی') ||
      gName.includes('گرید') ||
      gName.includes('جهت تاب') ||
      gName.includes('شماره دستگاه')
    );
  };

  const isNonInventorySpecItem = (it?: ErpItem | null): boolean => {
    if (!it) return false;
    if (it.groupId && nonInventorySpecGroupIds.has(it.groupId)) return true;
    const code = normalizeCodeDigits(it.code);
    const gCode = normalizeCodeDigits(it.groupCode);
    if (code.startsWith('00') || gCode.startsWith('00')) return true;
    return isNonInventorySpecGroupName(it.groupName);
  };

  const inventoryItems = useMemo(() => {
    const groupNameExcludedCache = new Map<string, boolean>();
    const out: ErpItem[] = [];
    for (let i = 0; i < allItems.length; i++) {
      const it = allItems[i];
      if (!it) continue;
      if (it.groupId && nonInventorySpecGroupIds.has(it.groupId)) continue;
      const code = normalizeCodeDigits(it.code);
      const gCode = normalizeCodeDigits(it.groupCode);
      if (code.startsWith('00') || gCode.startsWith('00')) continue;
      const rawGName = it.groupName || '';
      if (rawGName) {
        let excludedByName = groupNameExcludedCache.get(rawGName);
        if (excludedByName === undefined) {
          excludedByName = isNonInventorySpecGroupName(rawGName);
          groupNameExcludedCache.set(rawGName, excludedByName);
        }
        if (excludedByName) continue;
      }
      out.push(it);
    }
    return out;
  }, [allItems, nonInventorySpecGroupIds]);

  const pushWhNavSnapshot = () => {
    const snap = {
      subView: activeSubView,
      groupId: selectedCommodityGroupFilter,
      itemId: kardexItemFilter,
      grade: stockGradeFilter
    };
    setWhNavHistory(prev => {
      const top = prev[prev.length - 1];
      if (
        top &&
        top.subView === snap.subView &&
        top.groupId === snap.groupId &&
        top.itemId === snap.itemId &&
        top.grade === snap.grade
      ) {
        return prev;
      }
      return [...prev.slice(-29), snap];
    });
  };

  const handleSelectGroupNav = (nextGroupId: string) => {
    if (nextGroupId === selectedCommodityGroupFilter && kardexItemFilter === 'ALL') return;
    pushWhNavSnapshot();
    setSelectedCommodityGroupFilter(nextGroupId);
    setKardexItemFilter('ALL');
    if (nextGroupId !== 'ALL') {
      setExpandedTurnoverGroupIds(prev => ({ ...prev, [nextGroupId]: true }));
    }
  };

  const handleDrillToItemKardex = (itemId: string, grade?: 'A' | 'B' | 'C') => {
    pushWhNavSnapshot();
    setKardexItemFilter(itemId);
    setKardexDirectionFilter('ALL');
    setKardexDetailTab('LEDGER');
    setKardexPage(1);
    setKardexCartonPage(1);
    if (grade) setStockGradeFilter(grade);
    if (activeSubView !== 'wh_kardex' && openSubViewTab) {
      openSubViewTab('wh_kardex');
    }
  };

  const selectedGroupBreadcrumbPath = useMemo(() => {
    if (selectedCommodityGroupFilter === 'ALL') return [];
    const byId = new Map(inventoryGroups.map(g => [g.id, g]));
    const chain: ErpCommodityGroup[] = [];
    const seen = new Set<string>();
    let cur = byId.get(selectedCommodityGroupFilter);
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id);
      chain.unshift(cur);
      cur = cur.parentId ? byId.get(cur.parentId) : undefined;
    }
    return chain;
  }, [selectedCommodityGroupFilter, inventoryGroups]);

  const canGoBackStep =
    whNavHistory.length > 0 ||
    kardexItemFilter !== 'ALL' ||
    selectedCommodityGroupFilter !== 'ALL' ||
    activeSubView === 'wh_kardex';

  const handleGoBackStep = () => {
    if (whNavHistory.length > 0) {
      const prevSnap = whNavHistory[whNavHistory.length - 1];
      setWhNavHistory(prev => prev.slice(0, -1));
      setSelectedCommodityGroupFilter(prevSnap.groupId);
      setKardexItemFilter(prevSnap.itemId);
      setStockGradeFilter(prevSnap.grade);
      if (prevSnap.subView !== activeSubView && openSubViewTab) {
        openSubViewTab(prevSnap.subView);
      }
      return;
    }
    if (kardexItemFilter !== 'ALL') {
      setKardexItemFilter('ALL');
      return;
    }
    if (activeSubView === 'wh_kardex' && openSubViewTab) {
      openSubViewTab('wh_stock_report');
      return;
    }
    if (selectedCommodityGroupFilter !== 'ALL') {
      const curGrp = inventoryGroups.find(g => g.id === selectedCommodityGroupFilter);
      setSelectedCommodityGroupFilter(curGrp?.parentId || 'ALL');
    }
  };

  // Auto-guard: if active warehouse or group filter points to a removed/spec item, reset cleanly
  useEffect(() => {
    if (stockWhFilter !== 'ALL' && warehouses.length > 0 && !warehouses.some(w => w.id === stockWhFilter)) {
      setStockWhFilter('ALL');
    }
    if (trackingWhFilter !== 'ALL' && warehouses.length > 0 && !warehouses.some(w => w.id === trackingWhFilter)) {
      setTrackingWhFilter('ALL');
    }
    if (archiveWhFilter !== 'ALL' && warehouses.length > 0 && !warehouses.some(w => w.id === archiveWhFilter)) {
      setArchiveWhFilter('ALL');
    }
    if (
      selectedCommodityGroupFilter !== 'ALL' &&
      (nonInventorySpecGroupIds.has(selectedCommodityGroupFilter) ||
        (inventoryGroups.length > 0 && !inventoryGroups.some(g => g.id === selectedCommodityGroupFilter)))
    ) {
      setSelectedCommodityGroupFilter('ALL');
    }
  }, [
    warehouses,
    stockWhFilter,
    trackingWhFilter,
    archiveWhFilter,
    selectedCommodityGroupFilter,
    nonInventorySpecGroupIds,
    inventoryGroups
  ]);

  useEffect(() => {
    setKardexPage(1);
    setStockPage(1);
    setKardexCartonPage(1);
  }, [stockWhFilter, stockGradeFilter, kardexItemFilter, kardexHambaftFilter, selectedCommodityGroupFilter, kardexSearch]);

  const gradeLabelText = (g?: string) => {
    const gr = normalizeGrade(g);
    return gr === 'A' ? 'درجه A (۱)' : gr === 'B' ? 'درجه B (۲)' : 'درجه C (۳)';
  };

  const manualWarehouseDocs = useMemo(() => {
    if (!isStockOrKardexView) return [];
    return warehouseDocs.filter(
      d => !String(d.id || '').startsWith('whd_sayan_') && String((d as any).createdBy || '') !== 'SAYAN_MIRROR'
    );
  }, [isStockOrKardexView, warehouseDocs]);

  const hasAuthoritativeSayanStock = (item: ErpItem): boolean => {
    if (item.sayanStockAuthoritative) return true;
    const byWh = item.stockByWarehouse;
    if (!byWh) return false;
    for (const k in byWh) {
      if (Object.prototype.hasOwnProperty.call(byWh, k)) return true;
    }
    return false;
  };

  const getAuthoritativeSayanItemStock = (item: ErpItem, whFilter: string): number => {
    const byWh = item.stockByWarehouse;
    if (whFilter === 'ALL') {
      if (byWh) {
        let sum = 0;
        let hasAny = false;
        for (const k in byWh) {
          if (Object.prototype.hasOwnProperty.call(byWh, k)) {
            hasAny = true;
            sum += Number(byWh[k] || 0);
          }
        }
        if (hasAny) return Math.round(sum * 1000) / 1000;
      }
      return Math.round(Number(item.stockQty || 0) * 1000) / 1000;
    }
    if (byWh && Object.prototype.hasOwnProperty.call(byWh, whFilter)) {
      return Math.round(Number(byWh[whFilter] || 0) * 1000) / 1000;
    }
    if (!byWh && item.warehouseId === whFilter) {
      return Math.round(Number(item.stockQty || 0) * 1000) / 1000;
    }
    return 0;
  };

  const getDescendantCommodityGroupIds = (rootId: string): string[] => {
    const result: string[] = [rootId];
    const queue: string[] = [rootId];
    const visited = new Set<string>([rootId]);
    while (queue.length > 0) {
      const cur = queue.shift()!;
      for (const g of inventoryGroups) {
        if ((g.parentId || null) === cur && !visited.has(g.id)) {
          visited.add(g.id);
          result.push(g.id);
          queue.push(g.id);
        }
      }
    }
    return result;
  };

  const selectedCommodityGroupAllowedIds = useMemo(() => {
    if (selectedCommodityGroupFilter === 'ALL') return null;
    return new Set(getDescendantCommodityGroupIds(selectedCommodityGroupFilter));
  }, [selectedCommodityGroupFilter, inventoryGroups]);

  const selectedCommodityGroupCodeNorm = useMemo(() => {
    if (selectedCommodityGroupFilter === 'ALL') return '';
    const selGrp = inventoryGroups.find(g => g.id === selectedCommodityGroupFilter);
    return selGrp?.code ? normalizeCodeDigits(selGrp.code) : '';
  }, [selectedCommodityGroupFilter, inventoryGroups]);

  const resolvedItemGroupIdMap = useMemo(() => {
    const map = new Map<string, string>();
    if (inventoryGroups.length === 0 || inventoryItems.length === 0) return map;

    const groupById = new Map<string, ErpCommodityGroup>();
    const groupByExactCode = new Map<string, ErpCommodityGroup>();
    const groupCodeList: Array<{ code: string; id: string }> = [];
    const childrenByParentId = new Map<string, Array<{ id: string; cleanName: string; compactName: string }>>();

    const cleanGroupLabel = (raw?: string) =>
      normalizeFaSearch(String(raw || '').replace(/[*_]+/g, ' '))
        .replace(/\s+/g, ' ')
        .trim();

    for (let i = 0; i < inventoryGroups.length; i++) {
      const g = inventoryGroups[i];
      if (!g || nonInventorySpecGroupIds.has(g.id)) continue;
      groupById.set(g.id, g);
      const nc = normalizeCodeDigits(g.code);
      if (nc) {
        groupByExactCode.set(nc, g);
        groupCodeList.push({ code: nc, id: g.id });
      }
      if (g.parentId && !nonInventorySpecGroupIds.has(g.parentId)) {
        const cleanName = cleanGroupLabel(g.name);
        if (cleanName.length >= 3) {
          let arr = childrenByParentId.get(g.parentId);
          if (!arr) {
            arr = [];
            childrenByParentId.set(g.parentId, arr);
          }
          arr.push({ id: g.id, cleanName, compactName: cleanName.replace(/\s+/g, '') });
        }
      }
    }
    groupCodeList.sort((a, b) => b.code.length - a.code.length);
    childrenByParentId.forEach(arr => arr.sort((a, b) => b.cleanName.length - a.cleanName.length));

    const findLongestPrefixGroupId = (rawCode: string): { id: string; len: number } | null => {
      if (!rawCode) return null;
      const exact = groupByExactCode.get(rawCode);
      if (exact) return { id: exact.id, len: rawCode.length };
      for (let j = 0; j < groupCodeList.length; j++) {
        const entry = groupCodeList[j];
        if (rawCode.length >= entry.code.length && rawCode.startsWith(entry.code)) {
          return { id: entry.id, len: entry.code.length };
        }
      }
      return null;
    };

    for (let i = 0; i < inventoryItems.length; i++) {
      const it = inventoryItems[i];
      let targetGroupId = it.groupId && groupById.has(it.groupId) ? it.groupId : undefined;
      let targetCodeLen = targetGroupId ? normalizeCodeDigits(groupById.get(targetGroupId)?.code).length : 0;

      // Always prefer a deeper/more specific subgroup prefix from item.code or item.groupCode (e.g. 010201 over parent 0102)
      const itemCodeNorm = normalizeCodeDigits(it.code);
      const itemGroupCodeNorm = normalizeCodeDigits(it.groupCode);
      const byItemCode = findLongestPrefixGroupId(itemCodeNorm);
      if (byItemCode && byItemCode.len > targetCodeLen) {
        targetGroupId = byItemCode.id;
        targetCodeLen = byItemCode.len;
      }
      const byGroupCode = itemGroupCodeNorm && itemGroupCodeNorm !== itemCodeNorm
        ? findLongestPrefixGroupId(itemGroupCodeNorm)
        : null;
      if (byGroupCode && byGroupCode.len > targetCodeLen) {
        targetGroupId = byGroupCode.id;
        targetCodeLen = byGroupCode.len;
      }

      // If item still sits directly on a parent group that has child subgroups (e.g. 0102 POY -> 010201 POY 160),
      // match child subgroup title cleanly against item's groupName/name/yarnCount.
      if (targetGroupId) {
        let depthGuard = 0;
        while (depthGuard < 3) {
          const childCands = childrenByParentId.get(targetGroupId);
          if (!childCands || childCands.length === 0) break;
          const haystack = cleanGroupLabel(`${it.groupName || ''} ${it.name || ''} ${it.yarnCount || ''}`);
          if (!haystack) break;
          const compactHaystack = haystack.replace(/\s+/g, '');
          let matchedChildId = '';
          for (let c = 0; c < childCands.length; c++) {
            const ch = childCands[c];
            if (haystack.includes(ch.cleanName) || (ch.compactName.length >= 4 && compactHaystack.includes(ch.compactName))) {
              matchedChildId = ch.id;
              break;
            }
          }
          if (!matchedChildId || matchedChildId === targetGroupId) break;
          targetGroupId = matchedChildId;
          depthGuard++;
        }
      }

      if (targetGroupId) {
        map.set(it.id, targetGroupId);
      }
    }
    return map;
  }, [inventoryItems, inventoryGroups, nonInventorySpecGroupIds]);

  const itemMatchesSelectedGroup = (item: ErpItem): boolean => {
    if (!selectedCommodityGroupAllowedIds) return true;
    const resolvedGid = resolvedItemGroupIdMap.get(item.id);
    if (resolvedGid && selectedCommodityGroupAllowedIds.has(resolvedGid)) return true;
    if (item.groupId && selectedCommodityGroupAllowedIds.has(item.groupId)) return true;
    if (selectedCommodityGroupCodeNorm) {
      const itemGC = normalizeCodeDigits(item.groupCode);
      const itemC = normalizeCodeDigits(item.code);
      if (itemGC.startsWith(selectedCommodityGroupCodeNorm) || itemC.startsWith(selectedCommodityGroupCodeNorm)) {
        return true;
      }
    }
    return false;
  };

  const { invItemByIdMap, invItemByCodeMap } = useMemo(() => {
    const byId = new Map<string, ErpItem>();
    const byCode = new Map<string, ErpItem>();
    for (let i = 0; i < inventoryItems.length; i++) {
      const it = inventoryItems[i];
      byId.set(it.id, it);
      if (it.code) byCode.set(String(it.code).trim(), it);
    }
    return { invItemByIdMap: byId, invItemByCodeMap: byCode };
  }, [inventoryItems]);

  // Built LAZILY ONLY when user actually types a search query, and cached in module-level WeakMap!
  const hasKardexSearchQuery = deferredKardexSearch.trim().length > 0;
  const itemSearchHaystackMap = useMemo(() => {
    if (!isStockOrKardexView || !hasKardexSearchQuery) return EMPTY_ITEM_HAYSTACK_MAP;
    const cached = WH_ITEM_HAYSTACK_CACHE.get(inventoryItems);
    if (cached) return cached;
    const haystack = new Map<string, string>();
    for (let i = 0; i < inventoryItems.length; i++) {
      const it = inventoryItems[i];
      haystack.set(
        it.id,
        normalizeFaSearch(
          `${it.code || ''} ${it.name || ''} ${it.groupName || ''} ${it.yarnCount || ''} ${it.referenceCode || ''} ${it.barcode || ''} ${it.colorName || ''}`
        )
      );
    }
    WH_ITEM_HAYSTACK_CACHE.set(inventoryItems, haystack);
    return haystack;
  }, [isStockOrKardexView, hasKardexSearchQuery, inventoryItems]);

  const groupFilteredItemsForPicker = useMemo(() => {
    if (selectedCommodityGroupFilter === 'ALL') return inventoryItems;
    return inventoryItems.filter(itemMatchesSelectedGroup);
  }, [inventoryItems, selectedCommodityGroupFilter, selectedCommodityGroupAllowedIds, selectedCommodityGroupCodeNorm, resolvedItemGroupIdMap]);

  // Shared O(N) bulk stock map (computed ONCE per warehouse/FY filter instead of 3x)
  const scopedBulkStockMap = useMemo(() => {
    if (!isStockOrKardexView) return new Map();
    return computeBulkStockByKey(warehouseDocs, stockWhFilter, activeFyShamsi);
  }, [isStockOrKardexView, warehouseDocs, stockWhFilter, activeFyShamsi]);

  const scopedManualBulkStockMap = useMemo(() => {
    if (!isStockOrKardexView || manualWarehouseDocs.length === 0) return new Map();
    return computeBulkStockByKey(manualWarehouseDocs, stockWhFilter, activeFyShamsi);
  }, [isStockOrKardexView, manualWarehouseDocs, stockWhFilter, activeFyShamsi]);

  // Single O(N) pass over allCartons -> replaces O(Items x Cartons) 572M nested loop!
  const cartonStockIndex = useMemo(() => {
    type CartonGradeBucket = {
      inStockCount: number;
      inStockNetKg: number;
      inTransitCount: number;
      inTransitKg: number;
      soldCount: number;
      soldNetKg: number;
      returnedCount: number;
      returnedNetKg: number;
      manualInStockNetKg: number;
      totalScopedCount: number;
    };
    const byItemGrade = new Map<string, CartonGradeBucket>();
    const inStockCountByItem = new Map<string, number>();
    const cartonsByItemId = new Map<string, ErpCartonLabel[]>();

    if (!isStockOrKardexView) {
      return { byItemGrade, inStockCountByItem, cartonsByItemId };
    }

    for (let i = 0; i < allCartons.length; i++) {
      const c = allCartons[i];
      if (!c) continue;
      const it =
        (c.productId ? invItemByIdMap.get(c.productId) : undefined) ||
        (c.productCode ? invItemByCodeMap.get(String(c.productCode).trim()) : undefined);
      if (!it) continue;

      let list = cartonsByItemId.get(it.id);
      if (!list) {
        list = [];
        cartonsByItemId.set(it.id, list);
      }
      list.push(c);

      if (stockWhFilter !== 'ALL' && c.warehouseId !== stockWhFilter) continue;

      const g = normalizeGrade(c.grade || it.grade);
      const key = `${it.id}_${g}`;
      let b = byItemGrade.get(key);
      if (!b) {
        b = {
          inStockCount: 0,
          inStockNetKg: 0,
          inTransitCount: 0,
          inTransitKg: 0,
          soldCount: 0,
          soldNetKg: 0,
          returnedCount: 0,
          returnedNetKg: 0,
          manualInStockNetKg: 0,
          totalScopedCount: 0
        };
        byItemGrade.set(key, b);
      }
      const kg = Number(c.netWeightKg || 0);
      b.totalScopedCount += 1;

      const isManual = !String(c.id || '').startsWith('lbl_sayan_') && String((c as any).sourceSystem || '') !== 'SAYAN';
      if (c.status === 'IN_STOCK' || c.status === 'RETURNED' || !c.status) {
        b.inStockCount += 1;
        b.inStockNetKg += kg;
        if (isManual) b.manualInStockNetKg += kg;
        inStockCountByItem.set(it.id, (inStockCountByItem.get(it.id) || 0) + 1);
      }
      if (c.status === 'IN_TRANSIT') {
        b.inTransitCount += 1;
        b.inTransitKg += kg;
      }
      if (c.status === 'SOLD' || c.status === 'REMITTED') {
        b.soldCount += 1;
        b.soldNetKg += kg;
      }
      if (c.status === 'RETURNED') {
        b.returnedCount += 1;
        b.returnedNetKg += kg;
      }
    }

    return { byItemGrade, inStockCountByItem, cartonsByItemId };
  }, [isStockOrKardexView, allCartons, invItemByIdMap, invItemByCodeMap, stockWhFilter]);

  // Inverted index: itemId -> warehouseDocs touching this item (built ONCE on wh_kardex for instant <5ms per-item Kardex!)
  const warehouseDocsByItemIndex = useMemo(() => {
    const byItemId = new Map<string, ErpWarehouseDocument[]>();
    const docCountByItemId = new Map<string, number>();
    if (!isKardexView) return { byItemId, docCountByItemId };

    const pushDocForItem = (itemId: string, d: ErpWarehouseDocument) => {
      let arr = byItemId.get(itemId);
      if (!arr) {
        arr = [d];
        byItemId.set(itemId, arr);
        docCountByItemId.set(itemId, 1);
      } else {
        arr.push(d);
        docCountByItemId.set(itemId, arr.length);
      }
    };

    for (let i = 0; i < warehouseDocs.length; i++) {
      const d = warehouseDocs[i];
      if (!d || d.status === 'CANCELLED') continue;

      const itemsArr = d.docItems;
      const cartonsArr = d.cartonIds;
      const deferredItemIds: string[] | undefined =
        (d as any)._docItemsDeferred && Array.isArray((d as any).itemIds) ? (d as any).itemIds : undefined;
      const hasItems = Array.isArray(itemsArr) && itemsArr.length > 0;
      const hasCartons = Array.isArray(cartonsArr) && cartonsArr.length > 0;
      const hasDeferredIds = Array.isArray(deferredItemIds) && deferredItemIds.length > 0;

      // Fast path for the ~85% of documents with a single item line and no cartonIds (zero Set allocation!)
      if (hasItems && itemsArr.length === 1 && !hasCartons && !hasDeferredIds) {
        const ln = itemsArr[0];
        const resolvedId =
          (ln.itemId && invItemByIdMap.has(ln.itemId) ? ln.itemId : undefined) ||
          (ln.itemCode ? invItemByCodeMap.get(String(ln.itemCode).trim())?.id : undefined) ||
          ln.itemId;
        if (resolvedId) pushDocForItem(resolvedId, d);
        continue;
      }

      if (!hasItems && !hasCartons && !hasDeferredIds) continue;

      const seenItemsInDoc = new Set<string>();
      if (hasDeferredIds) {
        for (let j = 0; j < deferredItemIds.length; j++) {
          const rawKey = String(deferredItemIds[j] || '').trim();
          if (!rawKey) continue;
          const resolvedId =
            (invItemByIdMap.has(rawKey) ? rawKey : undefined) ||
            invItemByCodeMap.get(rawKey)?.id ||
            rawKey;
          if (resolvedId && !seenItemsInDoc.has(resolvedId)) {
            seenItemsInDoc.add(resolvedId);
            pushDocForItem(resolvedId, d);
          }
        }
      }
      if (hasItems) {
        for (let j = 0; j < itemsArr.length; j++) {
          const ln = itemsArr[j];
          const resolvedId =
            (ln.itemId && invItemByIdMap.has(ln.itemId) ? ln.itemId : undefined) ||
            (ln.itemCode ? invItemByCodeMap.get(String(ln.itemCode).trim())?.id : undefined) ||
            ln.itemId;
          if (resolvedId && !seenItemsInDoc.has(resolvedId)) {
            seenItemsInDoc.add(resolvedId);
            pushDocForItem(resolvedId, d);
          }
        }
      }
      if (hasCartons) {
        for (let j = 0; j < cartonsArr.length; j++) {
          const c = cartonByIdMap.get(cartonsArr[j]);
          if (!c) continue;
          const resolvedId =
            (c.productId && invItemByIdMap.has(c.productId) ? c.productId : undefined) ||
            (c.productCode ? invItemByCodeMap.get(String(c.productCode).trim())?.id : undefined) ||
            c.productId;
          if (resolvedId && !seenItemsInDoc.has(resolvedId)) {
            seenItemsInDoc.add(resolvedId);
            pushDocForItem(resolvedId, d);
          }
        }
      }
    }

    return { byItemId, docCountByItemId };
  }, [isKardexView, warehouseDocs, invItemByIdMap, invItemByCodeMap, cartonByIdMap]);

  // Lazy load lightweight distinct Hambaft (lot) list once when entering wh_kardex (<15KB!)
  useEffect(() => {
    if (!isKardexView) return;
    const compId = selectedCompany?.id || erpState.companyId;
    const compName = selectedCompany?.name || erpState.companyName || '';
    const rev = Number(erpState._revision || 0);
    const cacheKey = `${compId}:${rev}`;
    if (!compId || remoteHambaftFetchedKeyRef.current === cacheKey) return;
    remoteHambaftFetchedKeyRef.current = cacheKey;
    let cancelled = false;
    apiCall<any>(
      `/industrial-erp/warehouse/hambaft-list?companyId=${encodeURIComponent(compId)}&companyName=${encodeURIComponent(compName)}`,
      'GET'
    )
      .then((res) => {
        if (cancelled) return;
        if (res?.success && Array.isArray(res.hambafts)) {
          setRemoteHambaftList(res.hambafts);
        }
      })
      .catch(() => {
        if (!cancelled) remoteHambaftFetchedKeyRef.current = '';
      });
    return () => {
      cancelled = true;
    };
  }, [isKardexView, selectedCompany?.id, selectedCompany?.name, erpState.companyId, erpState.companyName, erpState._revision]);

  // Ultra-fast On-Demand Per-Item / Per-Hambaft Kardex loader (<50KB instead of 110MB!)
  useEffect(() => {
    if (!isKardexView || (kardexItemFilter === 'ALL' && kardexHambaftFilter === 'ALL')) {
      setIsLoadingRemoteKardex(false);
      return;
    }
    const compId = selectedCompany?.id || erpState.companyId;
    const compName = selectedCompany?.name || erpState.companyName || '';
    if (!compId) return;
    const rev = Number(erpState._revision || 0);
    const selItem = kardexItemFilter !== 'ALL' ? invItemByIdMap.get(kardexItemFilter) : undefined;
    const localDocs = kardexItemFilter !== 'ALL' ? warehouseDocsByItemIndex.byItemId.get(kardexItemFilter) || [] : [];
    const needsServerFetch =
      kardexHambaftFilter !== 'ALL' ||
      Boolean((erpState as any)._warehouseDocsSummaryOnly) ||
      Boolean((erpState as any)._cartonLabelsDeferred) ||
      localDocs.some((d: any) => Boolean(d?._docItemsDeferred));
    if (!needsServerFetch) {
      setIsLoadingRemoteKardex(false);
      return;
    }

    const reqItemId = kardexItemFilter !== 'ALL' ? kardexItemFilter : '';
    const reqItemCode = selItem?.code ? String(selItem.code).trim() : '';
    // When an item is selected, fetch the full item once (all its Hambafts) so switching Hambafts inside that item is 0ms instant!
    const reqHambaft = reqItemId ? '' : (kardexHambaftFilter !== 'ALL' ? kardexHambaftFilter : '');
    const cacheKey = `${compId}:${reqItemId}:${reqHambaft}:${rev}`;

    const cached = itemKardexCacheRef.current.get(cacheKey);
    if (cached) {
      setRemoteItemKardex({
        key: cacheKey,
        itemId: reqItemId,
        hambaft: reqHambaft,
        ...cached
      });
      setIsLoadingRemoteKardex(false);
      return;
    }

    let cancelled = false;
    setIsLoadingRemoteKardex(true);
    const qs = new URLSearchParams();
    qs.set('companyId', compId);
    if (compName) qs.set('companyName', compName);
    if (reqItemId) qs.set('itemId', reqItemId);
    if (reqItemCode) qs.set('itemCode', reqItemCode);
    if (reqHambaft) qs.set('hambaft', reqHambaft);

    apiCall<any>(`/industrial-erp/warehouse/item-kardex?${qs.toString()}`, 'GET')
      .then((res) => {
        if (cancelled) return;
        if (res?.success) {
          const payload = {
            warehouseDocuments: Array.isArray(res.warehouseDocuments) ? res.warehouseDocuments : [],
            cartonLabels: Array.isArray(res.cartonLabels) ? res.cartonLabels : [],
            productionVouchers: Array.isArray(res.productionVouchers) ? res.productionVouchers : []
          };
          if (itemKardexCacheRef.current.size > 40) {
            const firstKey = itemKardexCacheRef.current.keys().next().value;
            if (firstKey) itemKardexCacheRef.current.delete(firstKey);
          }
          itemKardexCacheRef.current.set(cacheKey, payload);
          setRemoteItemKardex({
            key: cacheKey,
            itemId: reqItemId,
            hambaft: reqHambaft,
            ...payload
          });
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setIsLoadingRemoteKardex(false);
      });

    return () => {
      cancelled = true;
    };
  }, [
    isKardexView,
    kardexItemFilter,
    kardexHambaftFilter,
    selectedCompany?.id,
    selectedCompany?.name,
    erpState.companyId,
    erpState.companyName,
    erpState._revision,
    (erpState as any)._warehouseDocsSummaryOnly,
    (erpState as any)._cartonLabelsDeferred,
    invItemByIdMap,
    warehouseDocsByItemIndex
  ]);

  // Instant barcode quick-match when user types a barcode/serial/lot in Kardex search (short-circuits after 6 hits)
  const barcodeQuickMatches = useMemo(() => {
    if (!isKardexView || kardexItemFilter !== 'ALL') return [];
    const tokens = tokenizeFaSearch(deferredKardexSearch);
    if (tokens.length === 0 || deferredKardexSearch.trim().length < 3) return [];
    const hits: Array<{ carton: ErpCartonLabel; item: ErpItem | undefined }> = [];
    for (let i = 0; i < allCartons.length; i++) {
      const c = allCartons[i];
      if (!c) continue;
      if (stockWhFilter !== 'ALL' && c.warehouseId !== stockWhFilter) continue;
      const hay = normalizeFaSearch(`${c.referenceCode || ''} ${c.serialNumber || ''} ${c.lotNumber || ''}`);
      let ok = true;
      for (let t = 0; t < tokens.length; t++) {
        if (!hay.includes(tokens[t])) {
          ok = false;
          break;
        }
      }
      if (ok) {
        const it =
          (c.productId ? invItemByIdMap.get(c.productId) : undefined) ||
          (c.productCode ? invItemByCodeMap.get(String(c.productCode).trim()) : undefined);
        hits.push({ carton: c, item: it });
        if (hits.length >= 6) break;
      }
    }
    return hits;
  }, [isKardexView, kardexItemFilter, deferredKardexSearch, allCartons, stockWhFilter, invItemByIdMap, invItemByCodeMap]);

  const stockSummaryRows = useMemo(() => {
    if (!isStockOrKardexView) return [];
    const gradesList: Array<'A' | 'B' | 'C'> = ['A', 'B', 'C'];
    const searchTokens = tokenizeFaSearch(deferredKardexSearch);
    const barcodeMatchedItemIds = new Set<string>();
    if (searchTokens.length > 0) {
      for (let i = 0; i < barcodeQuickMatches.length; i++) {
        const id = barcodeQuickMatches[i].item?.id;
        if (id) barcodeMatchedItemIds.add(id);
      }
    }

    const rows: Array<{
      key: string;
      item: ErpItem;
      grade: 'A' | 'B' | 'C';
      inStockCount: number;
      inStockNetKg: number;
      inTransitCount: number;
      inTransitKg: number;
      soldCount: number;
      soldNetKg: number;
      returnedCount: number;
      returnedNetKg: number;
      openingQty?: number;
      inflowQty?: number;
      outflowQty?: number;
      docCount?: number;
    }> = [];

    for (let i = 0; i < inventoryItems.length; i++) {
      const item = inventoryItems[i];
      if (kardexItemFilter !== 'ALL' && item.id !== kardexItemFilter) continue;
      if (!itemMatchesSelectedGroup(item)) continue;
      if (searchTokens.length > 0 && !barcodeMatchedItemIds.has(item.id)) {
        const hay = itemSearchHaystackMap.get(item.id) || '';
        let match = true;
        for (let t = 0; t < searchTokens.length; t++) {
          if (!hay.includes(searchTokens[t])) {
            match = false;
            break;
          }
        }
        if (!match) continue;
      }

      const isSayanAuth = hasAuthoritativeSayanStock(item);
      const itemDocCount = warehouseDocsByItemIndex.docCountByItemId.get(item.id) || 0;
      const defaultGrade = normalizeGrade(item.grade);

      for (let gIdx = 0; gIdx < gradesList.length; gIdx++) {
        const g = gradesList[gIdx];
        if (stockGradeFilter !== 'ALL' && g !== stockGradeFilter) continue;
        const isDefaultGrade = defaultGrade === g;
        const key = `${item.id}_${g}`;
        const cb = cartonStockIndex.byItemGrade.get(key);
        const bulk = scopedBulkStockMap.get(key);

        // Fast skip non-default grades with no carton or bulk movement (cuts 20k iterations -> ~6.8k!)
        if (!isDefaultGrade && !cb && !bulk) continue;

        const cartonKg = cb?.inStockNetKg || 0;
        const bulkKg = bulk?.bulkNetKg || 0;
        const totalCount = (cb?.inStockCount || 0) + (bulk?.bulkCartons || 0);
        let totalKg = Math.round((cartonKg + bulkKg) * 1000) / 1000;
        let openingQty: number | undefined;
        let inflowQty: number | undefined;
        let outflowQty: number | undefined;

        if (isSayanAuth && isDefaultGrade) {
          const sayanBaseKg = getAuthoritativeSayanItemStock(item, stockWhFilter);
          const manualCartonKg = cb?.manualInStockNetKg || 0;
          const manualBulk = scopedManualBulkStockMap.get(key);
          totalKg = Math.round((sayanBaseKg + manualCartonKg + (manualBulk?.bulkNetKg || 0)) * 1000) / 1000;
          const whTurn =
            stockWhFilter === 'ALL'
              ? item.sayanTurnover
              : item.sayanTurnover?.byWarehouse?.[stockWhFilter];
          if (whTurn) {
            openingQty = whTurn.openingQty;
            inflowQty = whTurn.inflowQty;
            outflowQty = whTurn.outflowQty;
          }
        } else if (!cb && !bulk && isDefaultGrade) {
          const syncedFallbackKg = getAuthoritativeSayanItemStock(item, stockWhFilter);
          if (Math.abs(syncedFallbackKg) > 0.0001) {
            totalKg = syncedFallbackKg;
          }
        }

        const hasWhPresence =
          isSayanAuth &&
          isDefaultGrade &&
          stockWhFilter !== 'ALL' &&
          Boolean(item.stockByWarehouse && Object.prototype.hasOwnProperty.call(item.stockByWarehouse, stockWhFilter));

        if (
          (cb && cb.totalScopedCount > 0) ||
          (bulk && (bulk.bulkNetKg !== 0 || bulk.bulkCartons !== 0)) ||
          Math.abs(totalKg) > 0.0001 ||
          hasWhPresence ||
          (isDefaultGrade && stockWhFilter === 'ALL')
        ) {
          rows.push({
            key,
            item,
            grade: g,
            inStockCount: Math.max(0, totalCount),
            inStockNetKg: totalKg,
            inTransitCount: cb?.inTransitCount || 0,
            inTransitKg: Math.round((cb?.inTransitKg || 0) * 1000) / 1000,
            soldCount: cb?.soldCount || 0,
            soldNetKg: Math.round((cb?.soldNetKg || 0) * 1000) / 1000,
            returnedCount: cb?.returnedCount || 0,
            returnedNetKg: Math.round((cb?.returnedNetKg || 0) * 1000) / 1000,
            openingQty,
            inflowQty,
            outflowQty,
            docCount: itemDocCount
          });
        }
      }
    }
    // Priority #1: Weight (inStockNetKg), Priority #2: Carton count (inStockCount), Priority #3: Turnover activity, then code (fast < / > instead of slow localeCompare)
    rows.sort((a, b) => {
      const aHasW = Math.abs(a.inStockNetKg) > 0.0001 ? 1 : 0;
      const bHasW = Math.abs(b.inStockNetKg) > 0.0001 ? 1 : 0;
      if (bHasW !== aHasW) return bHasW - aHasW;
      if (Math.abs(b.inStockNetKg - a.inStockNetKg) > 0.0001) return b.inStockNetKg - a.inStockNetKg;
      if (b.inStockCount !== a.inStockCount) return b.inStockCount - a.inStockCount;
      const aAct = Math.abs(a.inflowQty || 0) + Math.abs(a.outflowQty || 0) + (a.docCount || 0);
      const bAct = Math.abs(b.inflowQty || 0) + Math.abs(b.outflowQty || 0) + (b.docCount || 0);
      if (bAct !== aAct) return bAct - aAct;
      const ac = a.item.code || '';
      const bc = b.item.code || '';
      return ac < bc ? -1 : ac > bc ? 1 : 0;
    });
    return rows;
  }, [
    isStockOrKardexView,
    inventoryItems,
    cartonStockIndex,
    scopedBulkStockMap,
    scopedManualBulkStockMap,
    warehouseDocsByItemIndex,
    stockWhFilter,
    stockGradeFilter,
    kardexItemFilter,
    selectedCommodityGroupFilter,
    selectedCommodityGroupAllowedIds,
    selectedCommodityGroupCodeNorm,
    deferredKardexSearch,
    barcodeQuickMatches,
    itemSearchHaystackMap
  ]);

  const kardexExplorerItemRows = useMemo(() => {
    if (!isKardexView) return [];
    if (!kardexOnlyActiveItems || deferredKardexSearch.trim().length > 0) {
      return stockSummaryRows;
    }
    const active = stockSummaryRows.filter(
      r =>
        Math.abs(r.inStockNetKg) > 0.0001 ||
        r.inStockCount > 0 ||
        r.soldCount > 0 ||
        Math.abs(r.openingQty || 0) > 0.0001 ||
        Math.abs(r.inflowQty || 0) > 0.0001 ||
        Math.abs(r.outflowQty || 0) > 0.0001 ||
        (r.docCount || 0) > 0
    );
    return active.length > 0 ? active : stockSummaryRows;
  }, [isKardexView, stockSummaryRows, kardexOnlyActiveItems, deferredKardexSearch]);

  const stockGrandTotals = useMemo(() => {
    let totalWeightKg = 0;
    let totalCartons = 0;
    let totalOpeningKg = 0;
    let totalInflowKg = 0;
    let totalOutflowKg = 0;
    let activeItemsCount = 0;
    for (let i = 0; i < stockSummaryRows.length; i++) {
      const r = stockSummaryRows[i];
      totalWeightKg += Number(r.inStockNetKg || 0);
      totalCartons += Number(r.inStockCount || 0);
      totalOpeningKg += Number(r.openingQty || 0);
      totalInflowKg += Number(r.inflowQty || 0);
      totalOutflowKg += Number(r.outflowQty || 0);
      if (
        Math.abs(r.inStockNetKg) > 0.0001 ||
        r.inStockCount > 0 ||
        Math.abs(r.inflowQty || 0) > 0.0001 ||
        Math.abs(r.outflowQty || 0) > 0.0001 ||
        (r.docCount || 0) > 0
      ) {
        activeItemsCount++;
      }
    }
    return {
      totalWeightKg: Number(totalWeightKg.toFixed(3)),
      totalCartons,
      totalOpeningKg: Number(totalOpeningKg.toFixed(3)),
      totalInflowKg: Number(totalInflowKg.toFixed(3)),
      totalOutflowKg: Number(totalOutflowKg.toFixed(3)),
      activeItemsCount
    };
  }, [stockSummaryRows]);

  interface GroupTurnoverNode {
    group: ErpCommodityGroup;
    children: GroupTurnoverNode[];
    itemsCount: number;
    cartonsCount: number;
    openingQty: number;
    inflowQty: number;
    outflowQty: number;
    stockQty: number;
    primaryUnit: string;
  }

  const commodityGroupTurnoverTree = useMemo((): GroupTurnoverNode[] => {
    if (!isStockOrKardexView || inventoryGroups.length === 0) return [];
    const directStats = new Map<
      string,
      {
        itemsCount: number;
        cartonsCount: number;
        openingQty: number;
        inflowQty: number;
        outflowQty: number;
        stockQty: number;
        units: Map<string, number>;
      }
    >();

    // Reuse already-computed scopedBulkStockMap & cartonStockIndex (zero redundant 164k/85k scans!)
    const bulkCartonsByItemId = new Map<string, number>();
    scopedBulkStockMap.forEach((v, k) => {
      const itemId = String(k).split('_')[0];
      bulkCartonsByItemId.set(itemId, (bulkCartonsByItemId.get(itemId) || 0) + Math.max(0, Number(v.bulkCartons || 0)));
    });

    for (let i = 0; i < inventoryItems.length; i++) {
      const it = inventoryItems[i];
      const targetGroupId = resolvedItemGroupIdMap.get(it.id);
      if (!targetGroupId) continue;

      const whStock = getAuthoritativeSayanItemStock(it, stockWhFilter);
      const itemCartonCnt =
        (cartonStockIndex.inStockCountByItem.get(it.id) || 0) + (bulkCartonsByItemId.get(it.id) || 0);
      const turn = stockWhFilter === 'ALL' ? it.sayanTurnover : it.sayanTurnover?.byWarehouse?.[stockWhFilter];
      const hasPresence =
        stockWhFilter === 'ALL' ||
        Math.abs(whStock) > 0.0001 ||
        itemCartonCnt > 0 ||
        Boolean(turn && ((turn.openingQty || 0) !== 0 || (turn.inflowQty || 0) !== 0 || (turn.outflowQty || 0) !== 0));
      if (!hasPresence) continue;

      let cur = directStats.get(targetGroupId);
      if (!cur) {
        cur = {
          itemsCount: 0,
          cartonsCount: 0,
          openingQty: 0,
          inflowQty: 0,
          outflowQty: 0,
          stockQty: 0,
          units: new Map<string, number>()
        };
        directStats.set(targetGroupId, cur);
      }
      cur.itemsCount += 1;
      cur.cartonsCount += itemCartonCnt;
      cur.openingQty += Number(turn?.openingQty || 0);
      cur.inflowQty += Number(turn?.inflowQty || 0);
      cur.outflowQty += Number(turn?.outflowQty || 0);
      cur.stockQty += whStock;
      const u = it.unit || 'کیلوگرم';
      cur.units.set(u, (cur.units.get(u) || 0) + 1);
    }

    const byParent = new Map<string, ErpCommodityGroup[]>();
    for (let i = 0; i < inventoryGroups.length; i++) {
      const g = inventoryGroups[i];
      const pKey = g.parentId && !nonInventorySpecGroupIds.has(g.parentId) ? g.parentId : '__ROOT__';
      let arr = byParent.get(pKey);
      if (!arr) {
        arr = [];
        byParent.set(pKey, arr);
      }
      arr.push(g);
    }

    const sortNodesByWeightThenCartons = (nodes: GroupTurnoverNode[]) =>
      nodes.sort((a, b) => {
        const wDiff = Math.abs(b.stockQty) - Math.abs(a.stockQty);
        if (Math.abs(wDiff) > 0.0001) return wDiff;
        if (b.cartonsCount !== a.cartonsCount) return b.cartonsCount - a.cartonsCount;
        const ac = a.group.code || '';
        const bc = b.group.code || '';
        return ac < bc ? -1 : ac > bc ? 1 : 0;
      });

    const buildNode = (g: ErpCommodityGroup, visited: Set<string>): GroupTurnoverNode => {
      visited.add(g.id);
      const childGrps = (byParent.get(g.id) || []).filter(ch => !visited.has(ch.id));
      const children = sortNodesByWeightThenCartons(childGrps.map(ch => buildNode(ch, new Set(visited))));
      const direct = directStats.get(g.id);

      let itemsCount = direct?.itemsCount || 0;
      let cartonsCount = direct?.cartonsCount || 0;
      let openingQty = direct?.openingQty || 0;
      let inflowQty = direct?.inflowQty || 0;
      let outflowQty = direct?.outflowQty || 0;
      let stockQty = direct?.stockQty || 0;
      let primaryUnit = g.unitName || '';

      if (!primaryUnit && direct && direct.units.size > 0) {
        let bestU = '';
        let bestC = -1;
        direct.units.forEach((c, u) => {
          if (c > bestC) {
            bestC = c;
            bestU = u;
          }
        });
        primaryUnit = bestU;
      }

      for (const ch of children) {
        itemsCount += ch.itemsCount;
        cartonsCount += ch.cartonsCount;
        openingQty += ch.openingQty;
        inflowQty += ch.inflowQty;
        outflowQty += ch.outflowQty;
        stockQty += ch.stockQty;
        if (!primaryUnit && ch.primaryUnit) primaryUnit = ch.primaryUnit;
      }

      return {
        group: g,
        children,
        itemsCount,
        cartonsCount,
        openingQty: Math.round(openingQty * 1000) / 1000,
        inflowQty: Math.round(inflowQty * 1000) / 1000,
        outflowQty: Math.round(outflowQty * 1000) / 1000,
        stockQty: Math.round(stockQty * 1000) / 1000,
        primaryUnit: primaryUnit || 'کیلوگرم'
      };
    };

    const roots = byParent.get('__ROOT__') || [];
    return sortNodesByWeightThenCartons(
      roots.map(r => buildNode(r, new Set())).filter(n => n.itemsCount > 0 || n.children.length > 0)
    );
  }, [
    isStockOrKardexView,
    inventoryGroups,
    inventoryItems,
    nonInventorySpecGroupIds,
    resolvedItemGroupIdMap,
    scopedBulkStockMap,
    cartonStockIndex,
    stockWhFilter
  ]);

  const currentDrilldownSubgroupNodes = useMemo((): GroupTurnoverNode[] => {
    if (!isKardexView || commodityGroupTurnoverTree.length === 0) return [];
    if (selectedCommodityGroupFilter === 'ALL') return commodityGroupTurnoverTree;
    const findNode = (nodes: GroupTurnoverNode[]): GroupTurnoverNode | null => {
      for (let i = 0; i < nodes.length; i++) {
        if (nodes[i].group.id === selectedCommodityGroupFilter) return nodes[i];
        if (nodes[i].children.length > 0) {
          const hit = findNode(nodes[i].children);
          if (hit) return hit;
        }
      }
      return null;
    };
    const matched = findNode(commodityGroupTurnoverTree);
    return matched ? matched.children : [];
  }, [isKardexView, commodityGroupTurnoverTree, selectedCommodityGroupFilter]);

  const activeRemoteKardexMatch = useMemo(() => {
    if (!remoteItemKardex) return null;
    if (kardexItemFilter !== 'ALL') {
      return remoteItemKardex.itemId === kardexItemFilter ? remoteItemKardex : null;
    }
    if (kardexHambaftFilter !== 'ALL') {
      return !remoteItemKardex.itemId && remoteItemKardex.hambaft === kardexHambaftFilter
        ? remoteItemKardex
        : null;
    }
    return null;
  }, [remoteItemKardex, kardexItemFilter, kardexHambaftFilter]);

  const kardexResult = useMemo(() => {
    const emptyRes = {
      rows: [],
      openingCartons: 0,
      openingKg: 0,
      totalInCartons: 0,
      totalInKg: 0,
      totalOutCartons: 0,
      totalOutKg: 0,
      finalBalanceCartons: 0,
      finalBalanceKg: 0,
      finalBalanceValueRials: 0,
      hambaftBreakdown: []
    };
    if (!isKardexView) return emptyRes;

    // Standard ERP fast-path: do NOT compute 164k mixed-item rows unless an item/Hambaft is selected OR user explicitly chose ALL_LEDGER mode!
    if (kardexItemFilter === 'ALL' && kardexHambaftFilter === 'ALL' && kardexBrowseMode !== 'ALL_LEDGER') {
      return emptyRes;
    }

    // Ultra-fast O(1) slice when a single item is selected (prefers full on-demand server payload when available!)
    if (kardexItemFilter !== 'ALL') {
      const selItem = invItemByIdMap.get(kardexItemFilter);
      const localDocs = warehouseDocsByItemIndex.byItemId.get(kardexItemFilter) || [];
      const localCartons = cartonStockIndex.cartonsByItemId.get(kardexItemFilter) || [];
      const localProdVouchers = (erpState.productionVouchers || []).filter(
        v => v && (v.itemId === kardexItemFilter || (selItem?.code && v.itemCode === selItem.code))
      );

      let scopedDocs = localDocs;
      let scopedCartons = localCartons;
      let scopedProdVouchers = localProdVouchers;
      if (activeRemoteKardexMatch) {
        const docMap = new Map<string, ErpWarehouseDocument>();
        for (const d of activeRemoteKardexMatch.warehouseDocuments) if (d?.id) docMap.set(d.id, d);
        for (const d of localDocs) {
          if (d?.id && !docMap.has(d.id) && !(d as any)._docItemsDeferred) docMap.set(d.id, d);
        }
        scopedDocs = Array.from(docMap.values());

        const cartonMap = new Map<string, ErpCartonLabel>();
        for (const c of activeRemoteKardexMatch.cartonLabels) if (c?.id) cartonMap.set(c.id, c);
        for (const c of localCartons) if (c?.id && !cartonMap.has(c.id)) cartonMap.set(c.id, c);
        scopedCartons = Array.from(cartonMap.values());

        const prodMap = new Map<string, ErpProductionVoucher>();
        for (const v of activeRemoteKardexMatch.productionVouchers) if (v?.id) prodMap.set(v.id, v);
        for (const v of localProdVouchers) if (v?.id && !prodMap.has(v.id)) prodMap.set(v.id, v);
        scopedProdVouchers = Array.from(prodMap.values());
      }

      return buildChronologicalKardex({
        warehouses,
        items: selItem ? [selItem] : inventoryItems,
        productionVouchers: scopedProdVouchers,
        cartonLabels: scopedCartons,
        warehouseDocuments: scopedDocs,
        warehouseFilter: stockWhFilter,
        gradeFilter: stockGradeFilter,
        hambaftFilter: kardexHambaftFilter,
        itemFilter: kardexItemFilter,
        searchQuery: deferredKardexSearch,
        activeFiscalYear: activeFyShamsi,
        filterFiscalYearOnly: true
      });
    }

    // Dedicated Global Hambaft Report mode (fetches ONLY docs & cartons matching that Hambaft across all items!)
    if (kardexHambaftFilter !== 'ALL') {
      const allowedIds =
        selectedCommodityGroupFilter !== 'ALL'
          ? new Set(groupFilteredItemsForPicker.map(it => it.id))
          : null;
      const scopedDocs = activeRemoteKardexMatch ? activeRemoteKardexMatch.warehouseDocuments : warehouseDocs;
      const scopedCartons = activeRemoteKardexMatch ? activeRemoteKardexMatch.cartonLabels : allCartons;
      const scopedProdVouchers = activeRemoteKardexMatch ? activeRemoteKardexMatch.productionVouchers : [];
      return buildChronologicalKardex({
        warehouses,
        items: inventoryItems,
        productionVouchers: scopedProdVouchers,
        cartonLabels: scopedCartons,
        warehouseDocuments: scopedDocs,
        warehouseFilter: stockWhFilter,
        gradeFilter: stockGradeFilter,
        hambaftFilter: kardexHambaftFilter,
        itemFilter: 'ALL',
        allowedItemIds: allowedIds,
        searchQuery: deferredKardexSearch,
        activeFiscalYear: activeFyShamsi,
        filterFiscalYearOnly: true
      });
    }

    // Explicit ALL_LEDGER mode (power-user cross-item ledger / barcode-doc search)
    const allowedIds =
      selectedCommodityGroupFilter !== 'ALL'
        ? new Set(groupFilteredItemsForPicker.map(it => it.id))
        : null;

    return buildChronologicalKardex({
      warehouses,
      items: inventoryItems,
      productionVouchers: erpState.productionVouchers || [],
      cartonLabels: allCartons,
      warehouseDocuments: warehouseDocs,
      warehouseFilter: stockWhFilter,
      gradeFilter: stockGradeFilter,
      hambaftFilter: kardexHambaftFilter,
      itemFilter: 'ALL',
      allowedItemIds: allowedIds,
      searchQuery: deferredKardexSearch,
      activeFiscalYear: activeFyShamsi,
      filterFiscalYearOnly: true
    });
  }, [
    isKardexView,
    kardexBrowseMode,
    warehouses,
    inventoryItems,
    invItemByIdMap,
    warehouseDocsByItemIndex,
    cartonStockIndex,
    activeRemoteKardexMatch,
    erpState.productionVouchers,
    allCartons,
    warehouseDocs,
    stockWhFilter,
    stockGradeFilter,
    kardexHambaftFilter,
    kardexItemFilter,
    deferredKardexSearch,
    activeFyShamsi,
    selectedCommodityGroupFilter,
    groupFilteredItemsForPicker
  ]);

  const kardexScopedCartons = useMemo(() => {
    if (!isKardexView) return [];
    if (kardexItemFilter === 'ALL' && kardexHambaftFilter === 'ALL' && kardexBrowseMode !== 'ALL_LEDGER') return [];

    let sourceList: ErpCartonLabel[];
    if (activeRemoteKardexMatch) {
      const localFallback =
        kardexItemFilter !== 'ALL'
          ? cartonStockIndex.cartonsByItemId.get(kardexItemFilter) || []
          : [];
      const cmap = new Map<string, ErpCartonLabel>();
      for (const c of activeRemoteKardexMatch.cartonLabels) if (c?.id) cmap.set(c.id, c);
      for (const c of localFallback) if (c?.id && !cmap.has(c.id)) cmap.set(c.id, c);
      sourceList = Array.from(cmap.values());
    } else {
      sourceList =
        kardexItemFilter !== 'ALL'
          ? cartonStockIndex.cartonsByItemId.get(kardexItemFilter) || []
          : allCartons;
    }

    const normTargetHambaft = kardexHambaftFilter !== 'ALL' ? normalizeHambaftKey(kardexHambaftFilter) : '';
    const tokens = tokenizeFaSearch(deferredKardexSearch);
    const out: ErpCartonLabel[] = [];

    for (let i = 0; i < sourceList.length; i++) {
      const c = sourceList[i];
      if (!c) continue;
      const it =
        (c.productId ? invItemByIdMap.get(c.productId) : undefined) ||
        (c.productCode ? invItemByCodeMap.get(String(c.productCode).trim()) : undefined);
      if (it && isNonInventorySpecItem(it)) continue;
      if (!it && normalizeCodeDigits(c.productCode).startsWith('00')) continue;
      if (selectedCommodityGroupFilter !== 'ALL' && kardexItemFilter === 'ALL' && (!it || !itemMatchesSelectedGroup(it))) {
        continue;
      }
      if (stockWhFilter !== 'ALL' && c.warehouseId !== stockWhFilter) continue;
      if (stockGradeFilter !== 'ALL' && normalizeGrade(c.grade || it?.grade) !== stockGradeFilter) continue;
      if (normTargetHambaft) {
        const realLot = resolveRealHambaftCode(c.lotNumber, c.referenceCode, c.serialNumber);
        if (normalizeHambaftKey(realLot) !== normTargetHambaft) continue;
      }
      if (tokens.length > 0) {
        const hay = normalizeFaSearch(
          `${c.referenceCode || ''} ${c.serialNumber || ''} ${c.productCode || ''} ${c.productName || ''} ${c.lotNumber || ''} ${c.productionVoucherNo || ''} ${c.lockedByDocNo || ''}`
        );
        let ok = true;
        for (let t = 0; t < tokens.length; t++) {
          if (!hay.includes(tokens[t])) {
            ok = false;
            break;
          }
        }
        if (!ok) continue;
      }
      out.push(c);
    }
    return out;
  }, [
    isKardexView,
    kardexBrowseMode,
    activeRemoteKardexMatch,
    cartonStockIndex,
    allCartons,
    invItemByIdMap,
    invItemByCodeMap,
    nonInventorySpecGroupIds,
    kardexItemFilter,
    kardexHambaftFilter,
    selectedCommodityGroupFilter,
    selectedCommodityGroupAllowedIds,
    selectedCommodityGroupCodeNorm,
    stockWhFilter,
    stockGradeFilter,
    deferredKardexSearch
  ]);

  const availableHambaftOptions = useMemo(() => {
    if (!isKardexView) return [];
    const seen = new Set<string>();
    const options: Array<{ value: string; label: string }> = [];
    const stageShortMap = new Map(ERP_HAMBAFT_STAGE_META.map(s => [s.id, s.shortLabel]));
    const breakdownByNorm = new Map<string, { balanceCartons: number; balanceKg: number; grades: string[] }>();
    for (const hb of kardexResult.hambaftBreakdown || []) {
      const n = hb.normKey || normalizeHambaftKey(hb.hambaft);
      if (n) breakdownByNorm.set(n, { balanceCartons: hb.balanceCartons, balanceKg: hb.balanceKg, grades: hb.grades });
    }
    // 1. Always list registered Production Hambafts first (Chips -> POY -> Polyester -> Elastic/Spandex)
    for (const lot of registeredHambaftLots) {
      const code = String(lot?.code || '').trim();
      const norm = normalizeHambaftKey(code);
      if (!norm || seen.has(norm)) continue;
      seen.add(norm);
      const st = lot.stage === 'CUSTOM' && lot.customStageName ? lot.customStageName : stageShortMap.get(lot.stage) || '';
      const bd = breakdownByNorm.get(norm);
      const statStr = bd
        ? ` (${bd.balanceCartons} کارتن / ${bd.balanceKg.toLocaleString()} Kg)`
        : lot.title
        ? ` — ${lot.title}`
        : '';
      options.push({
        value: code,
        label: `${code}${st ? ` [${st}]` : ''}${statStr}`
      });
    }
    // 2. Include item-scoped real non-barcode Hambafts from Kardex breakdown
    for (const hb of kardexResult.hambaftBreakdown || []) {
      const real = resolveRealHambaftCode(hb.hambaft);
      const norm = normalizeHambaftKey(real);
      if (!real || !norm || seen.has(norm)) continue;
      seen.add(norm);
      const gradeStr = hb.grades.length > 0 ? ` · درجه ${hb.grades.join('/')}` : '';
      options.push({
        value: real,
        label: `${real}${gradeStr} (${hb.balanceCartons} کارتن / ${hb.balanceKg.toLocaleString()} Kg)`
      });
    }
    // 3. Include remote real non-barcode Hambafts
    for (const r of remoteHambaftList) {
      const real = r.registered ? String(r.hambaft || '').trim() : resolveRealHambaftCode(r.hambaft);
      const norm = normalizeHambaftKey(real);
      if (!real || !norm || seen.has(norm)) continue;
      seen.add(norm);
      const extra =
        r.inStockCartons > 0
          ? ` (${r.inStockCartons} کارتن / ${r.inStockKg.toLocaleString()} Kg)`
          : r.linesCount > 0
          ? ` (${r.linesCount} گردش)`
          : '';
      options.push({ value: real, label: `${real}${extra}` });
    }
    return options;
  }, [isKardexView, registeredHambaftLots, kardexResult.hambaftBreakdown, remoteHambaftList]);

  const activeSelectedHambaftTrace = useMemo(() => {
    if (!isKardexView || kardexHambaftFilter === 'ALL') return null;
    const targetNorm = normalizeHambaftKey(kardexHambaftFilter);
    const lotById = new Map(registeredHambaftLots.map(l => [l.id, l]));
    const current = registeredHambaftLots.find(l => normalizeHambaftKey(l.code) === targetNorm);
    if (!current) return null;
    const chainUp: ErpHambaftLot[] = [];
    const seen = new Set<string>([current.id]);
    let frontier = [current];
    for (let d = 0; d < 6; d++) {
      const next: ErpHambaftLot[] = [];
      for (const cur of frontier) {
        for (const pid of cur.parentHambaftIds || []) {
          if (seen.has(pid)) continue;
          const p = lotById.get(pid);
          if (p) {
            seen.add(pid);
            next.push(p);
          }
        }
      }
      if (next.length === 0) break;
      chainUp.unshift(...next);
      frontier = next;
    }
    const chainDown: ErpHambaftLot[] = [];
    frontier = [current];
    for (let d = 0; d < 6; d++) {
      const next: ErpHambaftLot[] = [];
      for (const cur of frontier) {
        for (const l of registeredHambaftLots) {
          if (seen.has(l.id)) continue;
          if ((l.parentHambaftIds || []).includes(cur.id)) {
            seen.add(l.id);
            next.push(l);
          }
        }
      }
      if (next.length === 0) break;
      chainDown.push(...next);
      frontier = next;
    }
    return { current, chainUp, chainDown };
  }, [isKardexView, kardexHambaftFilter, registeredHambaftLots]);

  // Single O(W + I + C + D) aggregation for all warehouse cards & low-stock alerts
  // Replaces the O(W * (3C + 3D + I)) ~12M-iteration loop that froze wh_warehouses on heavy Sayan datasets!
  const needsWarehouseCardStats = activeSubView === 'wh_warehouses' || isStockOrKardexView;
  const warehouseCardStatsMap = useMemo(() => {
    type WhCardStat = {
      totalCount: number;
      totalKg: number;
      delCheck: { allowed: boolean; reason?: string; activeCartonCount: number; pendingDocsCount: number };
    };
    const result = new Map<string, WhCardStat>();
    if (!needsWarehouseCardStats || warehouses.length === 0) return result;

    type WhAcc = {
      inStockCartonCount: number;
      inStockCartonKg: number;
      manualInStockCartonKg: number;
      activeCartonCount: number;
      pendingDocsCount: number;
      bulkCartons: number;
      bulkKg: number;
      manualBulkKg: number;
      hasBulkEntry: boolean;
      hasSayanAuthItem: boolean;
      sayanSumKg: number;
      syncedFallbackSumKg: number;
    };
    const accMap = new Map<string, WhAcc>();
    const getAcc = (whId: string): WhAcc => {
      let a = accMap.get(whId);
      if (!a) {
        a = {
          inStockCartonCount: 0,
          inStockCartonKg: 0,
          manualInStockCartonKg: 0,
          activeCartonCount: 0,
          pendingDocsCount: 0,
          bulkCartons: 0,
          bulkKg: 0,
          manualBulkKg: 0,
          hasBulkEntry: false,
          hasSayanAuthItem: false,
          sayanSumKg: 0,
          syncedFallbackSumKg: 0
        };
        accMap.set(whId, a);
      }
      return a;
    };

    // 1) Single pass over allItems (6,735 items)
    for (let i = 0; i < allItems.length; i++) {
      const it = allItems[i];
      if (!it) continue;
      const byWh = it.stockByWarehouse;
      const isSayanAuth = hasAuthoritativeSayanStock(it);
      if (byWh) {
        for (const whId in byWh) {
          if (!Object.prototype.hasOwnProperty.call(byWh, whId)) continue;
          const val = Number(byWh[whId] || 0);
          const a = getAcc(whId);
          if (isSayanAuth) {
            a.hasSayanAuthItem = true;
            a.sayanSumKg += val;
          }
          a.syncedFallbackSumKg += val;
        }
      } else if (it.warehouseId) {
        const a = getAcc(it.warehouseId);
        a.syncedFallbackSumKg += Number(it.stockQty || 0);
      }
    }

    // 2) Single pass over allCartons
    for (let i = 0; i < allCartons.length; i++) {
      const c = allCartons[i];
      if (!c || !c.warehouseId) continue;
      const st = c.status;
      const isInStock = st === 'IN_STOCK' || st === 'RETURNED' || !st;
      const isActive = isInStock || st === 'IN_TRANSIT';
      if (!isActive) continue;
      const a = getAcc(c.warehouseId);
      a.activeCartonCount += 1;
      if (isInStock) {
        const kg = Number(c.netWeightKg || 0);
        a.inStockCartonCount += 1;
        a.inStockCartonKg += kg;
        const isManual =
          !String(c.id || '').startsWith('lbl_sayan_') && String((c as any).sourceSystem || '') !== 'SAYAN';
        if (isManual) a.manualInStockCartonKg += kg;
      }
    }

    // 3) Single pass over warehouseDocs
    for (let i = 0; i < warehouseDocs.length; i++) {
      const d = warehouseDocs[i];
      if (!d || d.status === 'CANCELLED') continue;
      if (d.status === 'PENDING_RECEIPT') {
        if (d.sourceWarehouseId) getAcc(d.sourceWarehouseId).pendingDocsCount += 1;
        if (d.targetWarehouseId && d.targetWarehouseId !== d.sourceWarehouseId) {
          getAcc(d.targetWarehouseId).pendingDocsCount += 1;
        }
      }
      if (d.sayanDirection === 0) continue;
      if (d.cartonIds && d.cartonIds.length > 0) continue;
      const docItems = d.docItems;
      if (!Array.isArray(docItems) || docItems.length === 0) continue;

      const isOut =
        d.sayanOrigin && (d.sayanDirection === -1 || d.sayanDirection === 1)
          ? d.sayanDirection === -1
          : d.docType === 'SALES_REMITTANCE' ||
            d.docType === 'ISSUE_PRODUCTION' ||
            d.docType === 'STOCK_ADJUSTMENT_OUT' ||
            d.docType === 'INTER_WH_TRANSFER' ||
            d.docType === 'PRODUCTION_DELIVERY';
      const whId = isOut ? d.sourceWarehouseId || '' : d.targetWarehouseId || d.sourceWarehouseId || '';
      if (!whId) continue;

      const a = getAcc(whId);
      a.hasBulkEntry = true;
      const sign = isOut ? -1 : 1;
      const isManualDoc =
        !String(d.id || '').startsWith('whd_sayan_') && String((d as any).createdBy || '') !== 'SAYAN_MIRROR';
      for (let j = 0; j < docItems.length; j++) {
        const line = docItems[j];
        const netKg = Number(line.netWeightKg || 0) * sign;
        a.bulkCartons += Number(line.cartonsCount || 0) * sign;
        a.bulkKg += netKg;
        if (isManualDoc) a.manualBulkKg += netKg;
      }
    }

    // 4) Finalize O(W)
    for (let i = 0; i < warehouses.length; i++) {
      const whId = warehouses[i].id;
      const a = accMap.get(whId);
      if (!a) {
        result.set(whId, {
          totalCount: 0,
          totalKg: 0,
          delCheck: { allowed: true, activeCartonCount: 0, pendingDocsCount: 0 }
        });
        continue;
      }
      const totalCount = Math.max(0, a.inStockCartonCount + Math.max(0, a.bulkCartons));
      let totalKg: number;
      if (a.hasSayanAuthItem) {
        totalKg = Math.round((a.sayanSumKg + a.manualInStockCartonKg + a.manualBulkKg) * 1000) / 1000;
      } else {
        totalKg = Math.round((a.inStockCartonKg + a.bulkKg) * 1000) / 1000;
        if (a.inStockCartonCount === 0 && !a.hasBulkEntry && Math.abs(a.syncedFallbackSumKg) > 0.0001) {
          totalKg = Math.round(a.syncedFallbackSumKg * 1000) / 1000;
        }
      }
      const delCheck =
        a.activeCartonCount > 0
          ? {
              allowed: false,
              reason: `این انبار دارای ${a.activeCartonCount} کارتن موجود یا در حال انتقال است و قابل حذف نیست. ابتدا موجودی آن را منتقل یا تعدیل کنید.`,
              activeCartonCount: a.activeCartonCount,
              pendingDocsCount: 0
            }
          : a.pendingDocsCount > 0
          ? {
              allowed: false,
              reason: `این انبار دارای ${a.pendingDocsCount} سند در حال انتظار تایید است و قابل حذف نیست.`,
              activeCartonCount: 0,
              pendingDocsCount: a.pendingDocsCount
            }
          : { allowed: true, activeCartonCount: 0, pendingDocsCount: 0 };

      result.set(whId, { totalCount, totalKg, delCheck });
    }

    return result;
  }, [needsWarehouseCardStats, warehouses, allItems, allCartons, warehouseDocs]);

  const lowStockWarehouses = useMemo(() => {
    if (!isStockOrKardexView) return [];
    const trackedWhs = warehouses.filter(w => Number(w.minStockKg || 0) > 0);
    if (trackedWhs.length === 0) return [];
    const out: Array<{ warehouse: ErpWarehouse; currentKg: number; minKg: number }> = [];
    for (let i = 0; i < trackedWhs.length; i++) {
      const w = trackedWhs[i];
      const minKg = Number(w.minStockKg || 0);
      const curKg = warehouseCardStatsMap.get(w.id)?.totalKg || 0;
      if (curKg < minKg) out.push({ warehouse: w, currentKg: curKg, minKg });
    }
    return out;
  }, [isStockOrKardexView, warehouses, warehouseCardStatsMap]);

  // -------------------------------------------------------------
  // 14. WACC_PRICING & WACC_RIALI_KARDEX (حسابداری انبار)
  // -------------------------------------------------------------
  const [waccWhFilter, setWaccWhFilter] = useState<string>('ALL');
  const [voucherMode, setVoucherMode] = useState<'PRODUCTION_RECEIPT' | 'PURCHASE_RECEIPT' | 'SALES_COGS' | 'OPENING_INVENTORY' | 'ADJUSTMENT'>('PRODUCTION_RECEIPT');

  const waccSummary = useMemo(() => {
    if (!isWaccView) {
      return { itemSummaries: [], totalEndingValueRials: 0, totalOutValueRials: 0 };
    }
    return computeWeightedAverageCosting({
      warehouses,
      items: allItems,
      productionVouchers: erpState.productionVouchers || [],
      cartonLabels: allCartons,
      warehouseDocuments: warehouseDocs,
      warehouseFilter: waccWhFilter
    });
  }, [isWaccView, warehouses, allItems, erpState.productionVouchers, allCartons, warehouseDocs, waccWhFilter]);

  const handleApplyWaccToItems = async () => {
    if (waccSummary.itemSummaries.length === 0) {
      showToast?.('error', 'داده‌ای برای بروزرسانی میانگین موزون یافت نشد.');
      return;
    }
    const rateMap = new Map<string, number>();
    waccSummary.itemSummaries.forEach(s => {
      if (s.waccUnitCostRials > 0) rateMap.set(s.item.id, s.waccUnitCostRials);
    });
    const updatedItems = allItems.map(it => {
      const r = rateMap.get(it.id);
      return r ? { ...it, unitCost: r } : it;
    });
    await persistErpState({ ...erpState, items: updatedItems }, 'نرخ میانگین موزون (WACC) با موفقیت روی کاردکس کالاها اعمال شد.');
  };

  const handleIssueWarehouseAccountingVoucher = async () => {
    const val = voucherMode === 'SALES_COGS' ? waccSummary.totalOutValueRials : waccSummary.totalEndingValueRials;
    if (val <= 0) {
      showToast?.('error', 'مبلغ ریالی معتبری برای صدور سند حسابداری انبار وجود ندارد (ابتدا نرخ یا بهای تمام‌شده کالاها را مشخص کنید).');
      return;
    }
    const nextVoucherNo = erpState.nextVoucherNo || (erpState.vouchers?.length || 0) + 1;
    const whName =
      waccWhFilter === 'ALL' ? 'کل انبارهای شرکت' : warehouses.find(w => w.id === waccWhFilter)?.name || 'انبار';
    const newVoucher = buildWarehouseAccountingVoucher({
      nextVoucherNo,
      dateJalali: getTodayJalali(),
      createdBy: actorName,
      description: `سند اتوماتیک حسابداری انبار (${whName}) — شرکت ${selectedCompany?.name || ''}`,
      totalValueRials: val,
      mode: voucherMode,
      warehouseName: whName
    });

    await persistErpState(
      {
        ...erpState,
        vouchers: [newVoucher, ...(erpState.vouchers || [])],
        nextVoucherNo: nextVoucherNo + 1
      },
      `سند حسابداری متوازن شماره ${nextVoucherNo} به مبلغ ${val.toLocaleString()} ریال صادر و در دفتر روزنامه ثبت شد.`
    );
  };

  const hasProductionWarehouse = warehouses.some(
    w => w.id === PRODUCTION_FLOOR_WAREHOUSE_ID || w.isProductionFloor || w.type === 'PRODUCTION_FLOOR'
  );

  return (
    <div className="h-full flex flex-col min-h-0 bg-transparent overflow-hidden">
      {/* --------------------------------------------------------------------------------- */}
      {/* 1. WH_WAREHOUSES: DEFINE, EDIT & SAFE DELETE WAREHOUSES */}
      {/* --------------------------------------------------------------------------------- */}
      {activeSubView === 'wh_warehouses' && (() => {
        const currentPath = getWarehouseGroupPath(selectedWarehouseGroupId);
        const currentSelectedGroup = selectedWarehouseGroupId ? whGroupTreeIndex.groupById.get(selectedWarehouseGroupId) || null : null;

        const renderWarehouseGroupTreeBranch = (parentId: string | null, depth: number): React.ReactNode => {
          const branchGroups = whGroupTreeIndex.childrenByParent.get(parentId || '__ROOT__') || [];
          if (branchGroups.length === 0) return null;

          return (
            <div className={depth > 0 ? 'mr-3 pr-2 border-r border-slate-200 dark:border-slate-700 space-y-1 mt-1' : 'space-y-1'}>
              {branchGroups.map(g => {
                const children = whGroupTreeIndex.childrenByParent.get(g.id) || [];
                const hasChildren = children.length > 0;
                const isExpanded = Boolean(expandedWarehouseGroupIds[g.id]);
                const isSelected = selectedWarehouseGroupId === g.id;
                const totalBranchWhs = whGroupTreeIndex.totalWhCountByGroup.get(g.id) || 0;

                return (
                  <div key={g.id}>
                    <div
                      className={`group flex items-center justify-between gap-1 px-2 py-1.5 rounded-xl text-xs cursor-pointer transition-colors ${
                        isSelected
                          ? 'bg-teal-50 dark:bg-teal-950/50 text-teal-700 dark:text-teal-300 border border-teal-200 dark:border-teal-800 font-black'
                          : 'hover:bg-slate-100 dark:hover:bg-slate-800/70 text-slate-700 dark:text-slate-300 font-bold'
                      }`}
                    >
                      <div
                        className="flex items-center gap-1.5 flex-1 min-w-0"
                        onClick={() => {
                          setSelectedWarehouseGroupId(g.id);
                          setExpandedWarehouseGroupIds(prev => ({ ...prev, [g.id]: true }));
                        }}
                      >
                        <button
                          type="button"
                          onClick={e => {
                            e.stopPropagation();
                            toggleWarehouseGroupExpand(g.id);
                          }}
                          className={`p-0.5 rounded hover:bg-slate-200/70 dark:hover:bg-slate-700 ${hasChildren ? 'opacity-100' : 'opacity-20'}`}
                          title={isExpanded ? 'بستن شاخه' : 'باز کردن زیرگروه‌ها'}
                        >
                          {isExpanded ? <ChevronDown size={13} /> : <ChevronLeft size={13} />}
                        </button>
                        {isExpanded || isSelected ? (
                          <FolderOpen size={15} className={isSelected ? 'text-teal-600 shrink-0' : 'text-amber-500 shrink-0'} />
                        ) : (
                          <Folder size={15} className="text-amber-500 shrink-0" />
                        )}
                        <span className="truncate">{g.name}</span>
                        <span className="text-[10px] font-mono text-slate-400 shrink-0">({totalBranchWhs})</span>
                      </div>
                      <div className="flex items-center gap-0.5 shrink-0">
                        <button
                          type="button"
                          onClick={e => {
                            e.stopPropagation();
                            openCreateWarehouseGroupAt(g.id);
                          }}
                          className="p-1 rounded hover:bg-teal-100 dark:hover:bg-teal-900/40 text-teal-600"
                          title="افزودن زیرگروه در این شاخه"
                        >
                          <FolderPlus size={13} />
                        </button>
                        <button
                          type="button"
                          onClick={e => {
                            e.stopPropagation();
                            setWhGroupForm(g);
                            setShowAddWhGroupModal(true);
                          }}
                          className="p-1 rounded hover:bg-blue-100 dark:hover:bg-blue-900/40 text-slate-400 hover:text-blue-600"
                          title="ویرایش گروه"
                        >
                          <Edit2 size={12} />
                        </button>
                        <button
                          type="button"
                          onClick={e => {
                            e.stopPropagation();
                            handleDeleteWarehouseGroup(g.id);
                          }}
                          className="p-1 rounded hover:bg-rose-100 dark:hover:bg-rose-900/40 text-slate-400 hover:text-rose-600"
                          title="حذف گروه"
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </div>
                    {isExpanded && hasChildren && renderWarehouseGroupTreeBranch(g.id, depth + 1)}
                  </div>
                );
              })}
            </div>
          );
        };

        return (
          <div className="flex-1 min-h-0 h-full block p-3 sm:p-4 pb-24 lg:pb-10 space-y-4 overflow-y-auto overflow-x-hidden overscroll-y-contain touch-pan-y custom-scrollbar">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white dark:bg-slate-900 p-4 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm">
              <div>
                <h2 className="text-sm font-black text-slate-800 dark:text-slate-100 flex items-center gap-2">
                  <WhIcon className="w-5 h-5 text-teal-600" />
                  تعریف درختی انبارها، زیرگروه‌ها و تخصیص کالا
                </h2>
                <p className="text-xs text-slate-500 mt-1">
                  مدیریت ساختار سلسله‌مراتبی انبارها و گروه‌های انبار (شاخه ای و زیرگروه) مشابه تعریف کالاها
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {canSyncSayan && onSyncSayanWarehousesStock && (
                  <button
                    type="button"
                    onClick={() => onSyncSayanWarehousesStock({ mode: 'full', enableLiveSync: true })}
                    disabled={syncingSayanWarehouses}
                    className="min-h-[44px] px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white rounded-xl text-xs font-black flex items-center gap-1.5 cursor-pointer shadow-sm"
                  >
                    <RefreshCw size={15} className={syncingSayanWarehouses ? 'animate-spin' : ''} />
                    <span>{syncingSayanWarehouses ? 'در حال دریافت از سایان...' : 'کانورت کامل انبار و اسناد سایان'}</span>
                  </button>
                )}
                {!hasProductionWarehouse && (
                  <button
                    onClick={handleEnsureProdWarehouse}
                    className="min-h-[40px] px-3.5 py-2 bg-orange-600 hover:bg-orange-700 text-white rounded-xl text-xs font-black flex items-center gap-1.5 cursor-pointer"
                  >
                    <Plus size={15} />
                    ایجاد انبار تولید (پای خط)
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => openCreateWarehouseGroupAt(selectedWarehouseGroupId)}
                  className="min-h-[40px] px-3 py-2 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 rounded-xl text-xs font-black flex items-center gap-1.5 border border-slate-200 dark:border-slate-700 transition-colors cursor-pointer"
                >
                  <FolderPlus size={15} className="text-teal-600" />
                  <span>{selectedWarehouseGroupId ? 'افزودن زیرگروه انبار اینجا' : 'تعریف گروه انبار اصلی'}</span>
                </button>
                <button
                  onClick={() => {
                    setWhForm({
                      code: `WH-0${warehouses.length + 1}`,
                      name: '',
                      type: 'FINISHED_YARN',
                      location: '',
                      managerName: '',
                      minStockKg: 0,
                      warehouseGroupId: selectedWarehouseGroupId || null,
                      assignedGroupIds: []
                    });
                    setShowAddWhModal(true);
                  }}
                  className="min-h-[40px] px-4 py-2 bg-teal-600 hover:bg-teal-700 text-white rounded-xl text-xs font-black flex items-center gap-2 cursor-pointer"
                >
                  <Plus size={16} />
                  تعریف انبار جدید در این شاخه
                </button>
              </div>
            </div>

            {renderSayanWarehouseLiveControls(true)}

            {whDeleteError && (
              <div className="p-3 rounded-2xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 text-xs font-bold text-rose-800 dark:text-rose-200 flex items-center justify-between gap-2">
                <span>{whDeleteError}</span>
                <button onClick={() => setWhDeleteError(null)} className="p-1 cursor-pointer">
                  <X size={14} />
                </button>
              </div>
            )}

            {/* Split Tree Layout */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 flex-1 min-h-0">
              {/* Tree Panel */}
              <div className="lg:col-span-4 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 shadow-sm flex flex-col min-h-[320px]">
                <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2.5 mb-3">
                  <span className="text-xs font-black text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                    <FolderOpen size={15} className="text-teal-600" />
                    ساختار درختی گروه‌های انبار ({warehouseGroups.length})
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        const allExp: Record<string, boolean> = {};
                        warehouseGroups.forEach(g => { allExp[g.id] = true; });
                        setExpandedWarehouseGroupIds(allExp);
                      }}
                      className="text-[10px] font-bold px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200"
                    >
                      باز کردن همه
                    </button>
                    <button
                      type="button"
                      onClick={() => setExpandedWarehouseGroupIds({})}
                      className="text-[10px] font-bold px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200"
                    >
                      بستن
                    </button>
                  </div>
                </div>

                {/* Root Node */}
                <div
                  onClick={() => setSelectedWarehouseGroupId(null)}
                  className={`flex items-center justify-between px-2.5 py-2 rounded-xl text-xs cursor-pointer mb-2 transition-colors ${
                    selectedWarehouseGroupId === null
                      ? 'bg-teal-600 text-white font-black shadow-sm'
                      : 'bg-slate-50 dark:bg-slate-800/60 hover:bg-slate-100 text-slate-700 dark:text-slate-200 font-bold'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <Home size={14} />
                    <span>ریشه درخت (همه انبارها)</span>
                  </div>
                  <span className={`font-mono text-[10px] px-1.5 py-0.5 rounded ${selectedWarehouseGroupId === null ? 'bg-white/20 text-white' : 'bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300'}`}>
                    {warehouses.length}
                  </span>
                </div>

                {/* Tree Nodes */}
                <div className="flex-1 overflow-y-auto custom-scrollbar pr-0.5">
                  {warehouseGroups.length === 0 ? (
                    <div className="text-center py-8 px-3 border border-dashed border-slate-200 dark:border-slate-800 rounded-xl space-y-2">
                      <FolderPlus size={24} className="mx-auto text-slate-300" />
                      <p className="text-xs text-slate-400 font-bold">هنوز گروه انباری تعریف نشده است.</p>
                      <button
                        type="button"
                        onClick={() => openCreateWarehouseGroupAt(null)}
                        className="px-3 py-1.5 rounded-lg bg-teal-50 text-teal-600 text-[11px] font-black hover:bg-teal-100"
                      >
                        + ساخت اولین گروه انبار اصلی
                      </button>
                    </div>
                  ) : (
                    renderWarehouseGroupTreeBranch(null, 0)
                  )}
                </div>
              </div>

              {/* Right Workspace: Breadcrumb + Subgroups + Warehouses Grid */}
              <div className="lg:col-span-8 space-y-4 flex flex-col min-w-0">
                <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 shadow-sm space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5 text-xs">
                      <button
                        type="button"
                        onClick={() => setSelectedWarehouseGroupId(null)}
                        className={`px-2.5 py-1 rounded-lg font-bold flex items-center gap-1 transition-colors ${
                          selectedWarehouseGroupId === null ? 'bg-teal-100 text-teal-700 dark:bg-teal-950/60 dark:text-teal-300' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200'
                        }`}
                      >
                        <Home size={12} />
                        <span>ریشه</span>
                      </button>
                      {currentPath.map((node, idx) => (
                        <React.Fragment key={node.id}>
                          <ChevronLeft size={13} className="text-slate-400" />
                          <button
                            type="button"
                            onClick={() => setSelectedWarehouseGroupId(node.id)}
                            className={`px-2.5 py-1 rounded-lg font-bold transition-colors ${
                              idx === currentPath.length - 1
                                ? 'bg-teal-600 text-white'
                                : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200'
                            }`}
                          >
                            {node.name}
                          </button>
                        </React.Fragment>
                      ))}
                    </div>

                    {currentSelectedGroup && (
                      <button
                        type="button"
                        onClick={() => setSelectedWarehouseGroupId(currentSelectedGroup.parentId || null)}
                        className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 text-xs font-bold text-slate-600 dark:text-slate-300 flex items-center gap-1"
                      >
                        <ArrowRight size={13} />
                        <span>بازگشت یک سطح به بالا</span>
                      </button>
                    )}
                  </div>

                  {/* Direct Subgroups in current branch */}
                  <div>
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-[11px] font-black text-slate-500">
                        {selectedWarehouseGroupId ? `زیرگروه‌های انبار «${currentSelectedGroup?.name}» (${childWarehouseGroupsAtSelected.length})` : `گروه‌های انبار اصلی (${childWarehouseGroupsAtSelected.length})`}
                      </span>
                      <button
                        type="button"
                        onClick={() => openCreateWarehouseGroupAt(selectedWarehouseGroupId)}
                        className="text-[11px] font-black text-teal-600 hover:underline flex items-center gap-1"
                      >
                        <Plus size={12} />
                        <span>ایجاد زیرگروه انبار جدید</span>
                      </button>
                    </div>

                    {childWarehouseGroupsAtSelected.length > 0 && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-2.5">
                        {childWarehouseGroupsAtSelected.map(cg => {
                          const childBranchCount = (whGroupTreeIndex.childrenByParent.get(cg.id) || []).length;
                          const whCount = whGroupTreeIndex.totalWhCountByGroup.get(cg.id) || 0;
                          return (
                            <div
                              key={cg.id}
                              onClick={() => {
                                setSelectedWarehouseGroupId(cg.id);
                                setExpandedWarehouseGroupIds(prev => ({ ...prev, [cg.id]: true }));
                              }}
                              className="p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/50 hover:border-teal-400 hover:bg-teal-50/40 dark:hover:bg-teal-950/20 cursor-pointer transition-all flex items-center justify-between gap-2"
                            >
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5">
                                  <Folder size={15} className="text-amber-500 shrink-0" />
                                  <span className="font-black text-xs text-slate-800 dark:text-slate-100 truncate">{cg.name}</span>
                                </div>
                                <div className="text-[10px] text-slate-500 mt-1 flex items-center gap-2 font-bold">
                                  <span className="font-mono text-teal-600">{cg.code}</span>
                                  <span>• {childBranchCount} زیرگروه</span>
                                  <span>• {whCount} انبار</span>
                                </div>
                              </div>
                              <div className="flex items-center gap-1 shrink-0" onClick={e => e.stopPropagation()}>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setWhGroupForm(cg);
                                    setShowAddWhGroupModal(true);
                                  }}
                                  className="p-1 rounded hover:bg-blue-100 text-slate-400 hover:text-blue-600"
                                  title="ویرایش"
                                >
                                  <Edit2 size={12} />
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>

                {/* Warehouses Grid */}
                <div className="flex-1 min-h-0">
                  {filteredWarehousesInTree.length === 0 ? (
                    <div className="bg-white dark:bg-slate-900 rounded-2xl border border-dashed border-slate-300 dark:border-slate-800 p-8 text-center space-y-3">
                      <WhIcon size={24} className="mx-auto text-teal-600" />
                      <h4 className="font-black text-xs text-slate-800 dark:text-slate-100">
                        هیچ انباری در این شاخه یا زیرگروه وجود ندارد
                      </h4>
                      <button
                        onClick={() => {
                          setWhForm({
                            code: `WH-0${warehouses.length + 1}`,
                            name: '',
                            type: 'FINISHED_YARN',
                            location: '',
                            managerName: '',
                            minStockKg: 0,
                            warehouseGroupId: selectedWarehouseGroupId || null,
                            assignedGroupIds: []
                          });
                          setShowAddWhModal(true);
                        }}
                        className="px-4 py-2 bg-teal-600 hover:bg-teal-700 text-white rounded-xl text-xs font-black inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Plus size={14} />
                        <span>تعریف انبار در این شاخه</span>
                      </button>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      {filteredWarehousesInTree.map(w => {
                        const whStat = warehouseCardStatsMap.get(w.id);
                        const totalCount = whStat?.totalCount || 0;
                        const totalKg = whStat?.totalKg || 0;
                        const delCheck = whStat?.delCheck || { allowed: true, activeCartonCount: 0, pendingDocsCount: 0 };
                        const isConfirmingDel = confirmDeleteWhId === w.id;
                        const parentWg = w.warehouseGroupId ? whGroupTreeIndex.groupById.get(w.warehouseGroupId) : undefined;
                        const whMetaParts = [
                          `گروه انبار: ${parentWg ? parentWg.name : 'ریشه (بدون گروه)'}`,
                          w.location && String(w.location).trim() ? `موقعیت: ${w.location}` : '',
                          w.managerName && String(w.managerName).trim() ? `مسئول: ${w.managerName}` : ''
                        ].filter(Boolean);

                        return (
                          <div
                            key={w.id}
                            className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 flex flex-col justify-between space-y-3 shadow-sm"
                          >
                            <div className="space-y-2.5">
                              <div className="flex items-center justify-between gap-2">
                                <div className="flex items-center gap-2 text-xs">
                                  <span className="font-mono font-black text-teal-600 tabular-nums">{w.code}</span>
                                  <span className="text-slate-300">/</span>
                                  <span className="text-[11px] font-bold text-slate-500">{getWarehouseTypeLabel(w.type)}</span>
                                </div>
                                <div className="flex items-center gap-1 shrink-0">
                                  <button
                                    onClick={() => {
                                      setWhForm({ ...w });
                                      setShowAddWhModal(true);
                                    }}
                                    className="p-2 rounded-lg hover:bg-blue-50 dark:hover:bg-blue-950/40 text-blue-600 cursor-pointer"
                                    title="ویرایش انبار"
                                  >
                                    <Edit2 size={14} />
                                  </button>
                                  <button
                                    onClick={() => {
                                      if (!delCheck.allowed) {
                                        setWhDeleteError(delCheck.reason || 'امکان حذف این انبار وجود ندارد');
                                        showToast?.('error', delCheck.reason || 'امکان حذف نیست');
                                        return;
                                      }
                                      setWhDeleteError(null);
                                      setConfirmDeleteWhId(isConfirmingDel ? null : w.id);
                                    }}
                                    className="p-2 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/40 text-rose-600 cursor-pointer"
                                    title={delCheck.allowed ? 'حذف انبار' : delCheck.reason}
                                  >
                                    <Trash2 size={14} />
                                  </button>
                                </div>
                              </div>

                              <div>
                                <h3 className="font-black text-sm text-slate-800 dark:text-slate-100">{w.name}</h3>
                                <p className="text-xs text-slate-500 mt-0.5">
                                  {whMetaParts.join(' · ')}
                                </p>
                              </div>

                              <div className="bg-slate-50 dark:bg-slate-800/50 p-3 rounded-xl border border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs">
                                <div>
                                  <span className="text-slate-400 block text-[10px]">تعداد کل کارتن / بسته</span>
                                  <strong className="font-mono tabular-nums font-bold text-slate-800 dark:text-slate-200">
                                    {totalCount} کارتن
                                  </strong>
                                </div>
                                <div className="text-left">
                                  <span className="text-slate-400 block text-[10px]">مانده وزن خالص</span>
                                  <strong className="font-mono tabular-nums font-black text-emerald-600" dir="ltr">
                                    {totalKg.toLocaleString()} Kg
                                  </strong>
                                </div>
                              </div>

                              {Number(w.minStockKg || 0) > 0 && (
                                <div className="text-[11px] flex items-center justify-between text-slate-500 font-mono tabular-nums">
                                  <span>حداقل موجودی (نقطه سفارش):</span>
                                  <span className={totalKg < Number(w.minStockKg) ? 'text-rose-600 font-black' : 'text-emerald-600 font-bold'}>
                                    {Number(w.minStockKg).toLocaleString()} Kg {totalKg < Number(w.minStockKg) ? '— کمبود موجودی' : ''}
                                  </span>
                                </div>
                              )}

                              {isConfirmingDel && (
                                <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 text-xs space-y-2">
                                  <div className="font-bold text-rose-800 dark:text-rose-200">
                                    آیا انبار «{w.name}» برای همیشه حذف شود؟
                                  </div>
                                  <div className="flex justify-end gap-2">
                                    <button
                                      onClick={() => setConfirmDeleteWhId(null)}
                                      className="px-3 py-1.5 rounded-lg border border-slate-300 text-slate-600 font-bold cursor-pointer"
                                    >
                                      انصراف
                                    </button>
                                    <button
                                      onClick={() => handleConfirmDeleteWarehouse(w)}
                                      className="px-3 py-1.5 rounded-lg bg-rose-600 text-white font-black cursor-pointer"
                                    >
                                      تایید حذف
                                    </button>
                                  </div>
                                </div>
                              )}
                            </div>

                            <div className="pt-2 border-t border-slate-100 dark:border-slate-800 text-[11px] text-slate-500">
                              گروه‌های کالایی مجاز:{' '}
                              {w.assignedGroupIds && w.assignedGroupIds.length > 0
                                ? w.assignedGroupIds.map(gid => groups.find(g => g.id === gid)?.name || gid).join(' · ')
                                : 'همه گروه‌های کالایی'}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* --------------------------------------------------------------------------------- */}
      {/* 2. WH_OPENING_BALANCE: OPENING INVENTORY ENTRY PER WAREHOUSE */}
      {/* --------------------------------------------------------------------------------- */}
      {activeSubView === 'wh_opening_balance' && (
        <div className="flex-1 min-h-0 h-full block p-3 sm:p-4 pb-24 lg:pb-10 space-y-4 overflow-y-auto overflow-x-hidden overscroll-y-contain touch-pan-y custom-scrollbar">
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-4">
            <div className="border-b border-slate-100 dark:border-slate-800 pb-3">
              <h2 className="text-sm font-black text-slate-800 dark:text-slate-100 flex items-center gap-2">
                <PackagePlus className="w-5 h-5 text-cyan-600" />
                ثبت موجودی ابتدای دوره برای هر انبار
              </h2>
              <p className="text-xs text-slate-500 mt-1">
                کالا و انبار مورد نظر را انتخاب کنید تا مانده ابتدای دوره وزن و تعداد در کاردکس و تراز ریالی انبار لحاظ گردد.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              <div>
                <label className="font-bold block mb-1">انبار مقصد *</label>
                <select
                  value={openingWhId}
                  onChange={e => setOpeningWhId(e.target.value)}
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
                >
                  {warehouses.map(w => (
                    <option key={w.id} value={w.id}>
                      {w.code} — {w.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="font-bold block mb-1">انتخاب کالا *</label>
                <SearchableItemPicker
                  items={allItems}
                  value={openingItemId}
                  onChange={nextId => {
                    setOpeningItemId(nextId);
                    const it = allItems.find(x => x.id === nextId);
                    if (it) setOpeningUnitCost(it.unitCost || 0);
                  }}
                  warehouseId={openingWhId}
                  showStockBadge
                  placeholder={allItems.length === 0 ? 'ابتدا کالا تعریف کنید' : 'جستجو و انتخاب کالا...'}
                />
              </div>
              <div>
                <label className="font-bold block mb-1">درجه کیفی کالا</label>
                <select
                  value={openingGrade}
                  onChange={e => setOpeningGrade(e.target.value as any)}
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
                >
                  <option value="A">درجه A (درجه ۱)</option>
                  <option value="B">درجه B (درجه ۲)</option>
                  <option value="C">درجه C (ضایعات/درجه ۳)</option>
                </select>
              </div>
              <div>
                <label className="font-bold block mb-1">تاریخ سند ابتدای دوره</label>
                <input
                  type="text"
                  value={openingDate}
                  onChange={e => setOpeningDate(e.target.value)}
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono font-bold text-center"
                />
              </div>

              <div>
                <label className="font-bold block mb-1">وزن خالص (کیلوگرم) *</label>
                <input
                  type="number"
                  step="0.001"
                  value={openingWeightKg || ''}
                  onChange={e => setOpeningWeightKg(parseFloat(e.target.value) || 0)}
                  placeholder="مثلاً: 1250.5"
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-cyan-300 dark:border-cyan-700 bg-white dark:bg-slate-800 font-mono tabular-nums font-black"
                />
              </div>
              <div>
                <label className="font-bold block mb-1">تعداد کارتن / بسته (اختیاری)</label>
                <input
                  type="number"
                  value={openingCartons || ''}
                  onChange={e => setOpeningCartons(parseInt(e.target.value, 10) || 0)}
                  placeholder="مثلاً: 50"
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono tabular-nums font-bold"
                />
              </div>
              <div>
                <label className="font-bold block mb-1">فی واحد هر کیلو (ریال)</label>
                <input
                  type="number"
                  value={openingUnitCost || ''}
                  onChange={e => setOpeningUnitCost(parseInt(e.target.value, 10) || 0)}
                  placeholder="ریال"
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono tabular-nums font-bold"
                />
              </div>
              <div>
                <label className="font-bold block mb-1">شرح سند</label>
                <input
                  type="text"
                  value={openingNotes}
                  onChange={e => setOpeningNotes(e.target.value)}
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
                />
              </div>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
              <label className="flex items-center gap-2 text-xs font-bold text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={openingGenerateCartons}
                  onChange={e => setOpeningGenerateCartons(e.target.checked)}
                  className="accent-cyan-600 w-4 h-4"
                />
                <span>صدور بارکد و کارتن‌های قابل اسکن به‌ازای تعداد کارتن واردشده (حداکثر ۲۰۰ کارتن)</span>
              </label>

              <button
                onClick={handleRegisterOpeningBalance}
                className="min-h-[44px] px-6 py-2.5 rounded-xl bg-cyan-600 hover:bg-cyan-700 text-white text-xs font-black flex items-center justify-center gap-2 cursor-pointer"
              >
                <Check size={16} />
                ثبت سند موجودی ابتدای دوره انبار
              </button>
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 font-black text-xs text-slate-700 dark:text-slate-200">
              اسناد ابتدای دوره ثبت‌شده ({openingDocs.length} سند)
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-right text-xs">
                <thead className="bg-slate-50 dark:bg-slate-800/60 font-black text-slate-600 dark:text-slate-400">
                  <tr>
                    <th className="p-3">شماره سند</th>
                    <th className="p-3">تاریخ</th>
                    <th className="p-3">انبار</th>
                    <th className="p-3">کالا و درجه</th>
                    <th className="p-3 text-center">تعداد کارتن</th>
                    <th className="p-3 text-center">وزن خالص (Kg)</th>
                    <th className="p-3 text-center">ارزش کل (ریال)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {openingDocs.map(d => (
                    <tr key={d.id}>
                      <td className="p-3 font-mono font-bold text-cyan-600">{d.docNo}</td>
                      <td className="p-3 font-mono">{d.dateJalali}</td>
                      <td className="p-3 font-bold">{d.targetWarehouseName}</td>
                      <td className="p-3">{d.docItems?.[0]?.itemName || '—'} ({gradeLabelText(d.docItems?.[0]?.grade)})</td>
                      <td className="p-3 text-center font-mono tabular-nums">{d.cartonsCount}</td>
                      <td className="p-3 text-center font-mono tabular-nums font-black text-emerald-600" dir="ltr">
                        {d.totalNetWeightKg.toLocaleString()}
                      </td>
                      <td className="p-3 text-center font-mono tabular-nums" dir="ltr">
                        {(d.totalCostRials || 0).toLocaleString()}
                      </td>
                    </tr>
                  ))}
                  {openingDocs.length === 0 && (
                    <tr>
                      <td colSpan={7} className="p-8 text-center text-slate-400 font-bold">
                        هنوز سند موجودی ابتدای دوره‌ای ثبت نشده است.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* --------------------------------------------------------------------------------- */}
      {/* 3. WH_PRODUCTION_DELIVERY: تحویل کالا از انبار تولید به انبار مقصد */}
      {/* --------------------------------------------------------------------------------- */}
      {activeSubView === 'wh_production_delivery' && (
        <div className="flex-1 min-h-0 h-full block p-3 sm:p-4 pb-24 lg:pb-10 space-y-4 overflow-y-auto overflow-x-hidden overscroll-y-contain touch-pan-y custom-scrollbar">
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-3">
              <div>
                <h2 className="text-sm font-black text-slate-800 dark:text-slate-100 flex items-center gap-2">
                  <Truck className="w-5 h-5 text-teal-600" />
                  صدور سند تحویل کالا از «انبار تولید» به انبار مقصد
                </h2>
                <p className="text-xs text-slate-500 mt-1">
                  ۱) با ثبت عملکرد خط تولید، کالا خودکار وارد انبار تولید می‌شود. ۲) در این بخش سند تحویل به انبار مقصد (مانند انبار کارخانه) صادر می‌کنید تا مسئول انبار مقصد رسید آن را ثبت کند.
                </p>
              </div>
              {openSubViewTab && (
                <button
                  onClick={() => openSubViewTab('wh_receipt_production')}
                  className="min-h-[40px] px-4 py-2 rounded-xl bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 text-xs font-black shrink-0 cursor-pointer"
                >
                  رفتن به کارتابل رسید دریافت از تولید
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
              <div>
                <label className="font-bold block mb-1">انبار مقصد تحویل‌گیرنده *</label>
                <select
                  value={deliveryTargetWhId}
                  onChange={e => setDeliveryTargetWhId(e.target.value)}
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-teal-300 dark:border-teal-700 bg-teal-50/40 dark:bg-slate-800 font-black"
                >
                  {nonProductionWarehouses.map(w => (
                    <option key={w.id} value={w.id}>
                      {w.code} — {w.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="font-bold block mb-1">تحویل‌دهنده / متصدی حمل</label>
                <input
                  type="text"
                  value={deliveryDriver}
                  onChange={e => setDeliveryDriver(e.target.value)}
                  placeholder="نام متصدی سالن / لیفتراک"
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
                />
              </div>
              <div>
                <label className="font-bold block mb-1">شماره پالت / خودرو داخلی</label>
                <input
                  type="text"
                  value={deliveryPlate}
                  onChange={e => setDeliveryPlate(e.target.value)}
                  placeholder="کد پالت یا وسیله"
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
                />
              </div>
              <div>
                <label className="font-bold block mb-1">توضیحات</label>
                <input
                  type="text"
                  value={deliveryNotes}
                  onChange={e => setDeliveryNotes(e.target.value)}
                  placeholder="یادداشت سند تحویل"
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
                />
              </div>
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
            <h3 className="font-black text-xs text-slate-700 dark:text-slate-300">
              اسناد تولید موجود در انبار تولید و آماده صدور حواله تحویل ({vouchersInProductionWh.length} سند):
            </h3>
            {vouchersInProductionWh.length === 0 ? (
              <div className="py-10 text-center text-xs font-bold text-slate-400 border border-dashed border-slate-200 dark:border-slate-800 rounded-2xl">
                در حال حاضر موجودی جدیدی در انبار تولید منتظر تحویل به انبار مقصد نیست.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {vouchersInProductionWh.map(v => (
                  <div
                    key={v.id}
                    className="border border-slate-200 dark:border-slate-800 rounded-2xl p-4 bg-slate-50/50 dark:bg-slate-800/40 space-y-3 flex flex-col justify-between"
                  >
                    <div className="space-y-1.5 text-xs">
                      <div className="flex items-center justify-between font-mono">
                        <span className="font-black text-orange-600">{v.voucherNo}</span>
                        <span className="text-[11px] text-slate-400">بایگانی: {v.archiveCode}</span>
                      </div>
                      <h4 className="font-black text-sm text-slate-800 dark:text-slate-100">{v.itemName}</h4>
                      <div className="text-slate-500 space-y-1">
                        <div>خط: <strong className="text-slate-800 dark:text-slate-200">{v.lineName}</strong></div>
                        <div>تعداد: <strong className="font-mono tabular-nums">{v.cartonsCount} کارتن</strong> · وزن خالص: <strong className="font-mono tabular-nums text-emerald-600" dir="ltr">{v.totalNetWeightKg} Kg</strong></div>
                        <div>تاریخ و ساعت: <strong className="font-mono">{v.dateJalali} — {v.timeExact}</strong></div>
                      </div>
                    </div>
                    <button
                      onClick={() => handleIssueProductionDelivery(v)}
                      className="min-h-[44px] w-full py-2.5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-black flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <Truck size={15} />
                      صدور سند تحویل به {warehouses.find(w => w.id === deliveryTargetWhId)?.name || 'انبار مقصد'}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {pendingProductionDeliveryDocs.length > 0 && (
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
              <h3 className="font-black text-xs text-indigo-700 dark:text-indigo-300">
                سندهای تحویل ارسال‌شده در انتظار تایید رسید انبار مقصد ({pendingProductionDeliveryDocs.length} سند):
              </h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {pendingProductionDeliveryDocs.map(doc => (
                  <div key={doc.id} className="border border-indigo-200 dark:border-indigo-800 rounded-xl p-3 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="space-y-0.5">
                      <div className="font-mono font-black text-indigo-600">سند تحویل {doc.docNo} (بایگانی {doc.archiveCode})</div>
                      <div>مقصد: <strong>{doc.targetWarehouseName}</strong> · {doc.cartonsCount} کارتن · {doc.totalNetWeightKg} Kg</div>
                    </div>
                    <button
                      onClick={() => handleCancelProductionDelivery(doc)}
                      className="min-h-[38px] px-3 py-1.5 rounded-lg border border-rose-300 text-rose-600 hover:bg-rose-50 font-bold cursor-pointer shrink-0"
                    >
                      لغو تحویل (بازگشت به انبار تولید)
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* --------------------------------------------------------------------------------- */}
      {/* 4. WH_RECEIPT_PRODUCTION: رسید دریافت کالا از تولید توسط مسئول انبار مقصد */}
      {/* --------------------------------------------------------------------------------- */}
      {activeSubView === 'wh_receipt_production' && (
        <div className="flex-1 min-h-0 h-full block p-3 sm:p-4 pb-24 lg:pb-10 space-y-4 overflow-y-auto overflow-x-hidden overscroll-y-contain touch-pan-y custom-scrollbar">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white dark:bg-slate-900 p-4 rounded-2xl border border-slate-200 dark:border-slate-800">
            <div>
              <h2 className="text-sm font-black text-slate-800 dark:text-slate-100 flex items-center gap-2">
                <CheckCircle2 className="w-5 h-5 text-emerald-600" />
                رسید دریافت کالا از تولید (تایید ورود توسط مسئول انبار مقصد)
              </h2>
              <p className="text-xs text-slate-500 mt-1">
                کالاهایی که از «انبار تولید» به مقصد انبارهای کارخانه حواله تحویل خورده‌اند، با تایید مسئول انبار در این بخش رسماً وارد موجودی می‌شوند.
              </p>
            </div>
            {openSubViewTab && (
              <button
                onClick={() => openSubViewTab('wh_production_delivery')}
                className="min-h-[40px] px-3.5 py-2 rounded-xl bg-teal-50 hover:bg-teal-100 text-teal-700 border border-teal-200 text-xs font-black shrink-0 cursor-pointer"
              >
                ثبت تحویل جدید از انبار تولید
              </button>
            )}
          </div>

          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
            <h3 className="font-black text-xs text-slate-700 dark:text-slate-300">
              اسناد تحویل از تولید در انتظار تایید رسید ({pendingProductionDeliveryDocs.length} سند):
            </h3>

            {pendingProductionDeliveryDocs.length === 0 ? (
              <div className="py-10 text-center text-xs font-bold text-slate-400 border border-dashed border-slate-200 dark:border-slate-800 rounded-2xl">
                در حال حاضر سند تحویل تولیدی منتظر تایید رسید نیست. ابتدا از بخش «تحویل کالا از تولید به انبار مقصد» سند تحویل صادر نمایید.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {pendingProductionDeliveryDocs.map(doc => (
                  <div
                    key={doc.id}
                    className="border border-emerald-200 dark:border-emerald-900/50 rounded-2xl p-4 bg-emerald-50/20 dark:bg-slate-800/40 space-y-3 flex flex-col justify-between"
                  >
                    <div className="space-y-1.5 text-xs">
                      <div className="flex items-center justify-between font-mono">
                        <span className="font-black text-emerald-700 dark:text-emerald-300">حواله تحویل {doc.docNo}</span>
                        <span className="text-[11px] text-slate-400">کد بایگانی: {doc.archiveCode}</span>
                      </div>
                      <div className="text-slate-600 dark:text-slate-300 space-y-1">
                        <div>مبدا: <strong>{doc.sourceWarehouseName}</strong></div>
                        <div>انبار مقصد تحویل‌گیرنده: <strong className="text-slate-900 dark:text-white">{doc.targetWarehouseName}</strong></div>
                        <div>تعداد کارتن: <strong className="font-mono tabular-nums">{doc.cartonsCount} کارتن</strong> · وزن خالص: <strong className="font-mono tabular-nums text-emerald-600" dir="ltr">{doc.totalNetWeightKg} Kg</strong></div>
                        <div>تاریخ و ساعت: <strong className="font-mono">{doc.dateJalali} — {doc.timeExact}</strong></div>
                        {doc.notes && <div className="text-[11px] text-slate-500">{doc.notes}</div>}
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => handleConfirmProductionDeliveryReceipt(doc)}
                        className="flex-1 min-h-[44px] py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black flex items-center justify-center gap-2 cursor-pointer"
                      >
                        <Check size={16} />
                        تایید دریافت و ثبت رسید انبار
                      </button>
                      <button
                        onClick={() => handleCancelProductionDelivery(doc)}
                        className="min-h-[44px] px-3 py-2.5 rounded-xl border border-rose-300 text-rose-600 hover:bg-rose-50 text-xs font-bold cursor-pointer"
                        title="برگشت به انبار تولید"
                      >
                        برگشت
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {vouchersInProductionWh.some(v => v.status === 'PENDING_WAREHOUSE_DELIVERY') && (
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <h3 className="font-black text-xs text-amber-700 dark:text-amber-300">
                  سندهای تولید قدیمی در وضعیت انتظار مستقیم (سازگاری با داده‌های قبلی):
                </h3>
                <select
                  value={targetWhForReceipt}
                  onChange={e => setTargetWhForReceipt(e.target.value)}
                  className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-bold"
                >
                  {warehouses.map(w => (
                    <option key={w.id} value={w.id}>{w.name}</option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {vouchersInProductionWh
                  .filter(v => v.status === 'PENDING_WAREHOUSE_DELIVERY')
                  .map(v => (
                    <div key={v.id} className="border border-slate-200 dark:border-slate-800 rounded-xl p-3 flex items-center justify-between text-xs gap-2">
                      <div>
                        <div className="font-mono font-black text-orange-600">{v.voucherNo} — {v.itemName}</div>
                        <div>{v.cartonsCount} کارتن · {v.totalNetWeightKg} Kg</div>
                      </div>
                      <button
                        onClick={() => handleAcceptLegacyProductionReceipt(v)}
                        className="min-h-[40px] px-3 py-1.5 rounded-lg bg-emerald-600 text-white font-black cursor-pointer"
                      >
                        تایید رسید
                      </button>
                    </div>
                  ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* --------------------------------------------------------------------------------- */}
      {/* 5. WH_SALES_REMITTANCE: حواله فروش و قفل دائمی بارکد / کد ارجاع */}
      {/* --------------------------------------------------------------------------------- */}
      {(activeSubView === 'wh_sales_remittance' || activeSubView === 'wh_exit_remittance') && (
        <div className="flex-1 min-h-0 h-full block p-3 sm:p-4 pb-24 lg:pb-10 space-y-4 overflow-y-auto overflow-x-hidden overscroll-y-contain touch-pan-y custom-scrollbar">
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-4">
            <div className="border-b border-slate-100 dark:border-slate-800 pb-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-black text-slate-800 dark:text-slate-100 flex items-center gap-2">
                  <Truck className="w-5 h-5 text-blue-600" />
                  صدور حواله فروش کارخانه (خروج بدون فی + قفل دائمی بارکد)
                </h2>
                <p className="text-xs text-slate-500 mt-1">
                  هر بارکد / کد ارجاع پس از صدور حواله فروش به‌صورت دائمی قفل می‌شود و امکان صدور حواله فروش مجدد برای آن به‌هیچ‌وجه وجود ندارد.
                </p>
              </div>
              <div className="text-xs font-bold text-amber-700 dark:text-amber-300 flex items-center gap-1.5 shrink-0">
                <Lock size={14} />
                <span>قفل یکبارمصرف حواله فروش فعال است</span>
              </div>
            </div>

            {salesScanError && (
              <div className="p-3.5 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-300 dark:border-rose-800 text-xs font-black text-rose-800 dark:text-rose-200 flex items-start justify-between gap-2">
                <div className="flex items-start gap-2">
                  <AlertTriangle size={16} className="shrink-0 mt-0.5 text-rose-600" />
                  <span className="leading-relaxed">{salesScanError}</span>
                </div>
                <button onClick={() => setSalesScanError(null)} className="p-1 cursor-pointer">
                  <X size={14} />
                </button>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              <div>
                <label className="font-bold block mb-1">انبار مبدا خروج</label>
                <select
                  value={sourceWhForRemittance}
                  onChange={e => {
                    setSourceWhForRemittance(e.target.value);
                    setSelectedCartonsForSales([]);
                    setSalesScanError(null);
                  }}
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
                >
                  {warehouses.map(w => (
                    <option key={w.id} value={w.id}>{w.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="font-bold block mb-1">نام خریدار / مشتری *</label>
                <input
                  type="text"
                  value={customerName}
                  onChange={e => setCustomerName(e.target.value)}
                  placeholder="نام مشتری یا شرکت خریدار"
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
                />
              </div>
              <div>
                <label className="font-bold block mb-1">نام راننده حامل</label>
                <input
                  type="text"
                  value={driverName}
                  onChange={e => setDriverName(e.target.value)}
                  placeholder="نام راننده"
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
                />
              </div>
              <div>
                <label className="font-bold block mb-1">شماره پلاک خودرو</label>
                <input
                  type="text"
                  value={plateNumber}
                  onChange={e => setPlateNumber(e.target.value)}
                  placeholder="۱۲ الف ۳۴۵ ایران ۶۸"
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
                />
              </div>
            </div>

            <div className="p-3 bg-blue-50/50 dark:bg-blue-950/20 rounded-2xl border border-blue-200 dark:border-blue-800 flex flex-col sm:flex-row items-center gap-2">
              <span className="text-xs font-black text-blue-900 dark:text-blue-300 shrink-0">
                اسکن یا جستجوی بارکد / کد ارجاع:
              </span>
              <div className="flex-1 w-full flex items-center gap-2">
                <input
                  type="text"
                  placeholder="کد ارجاع یا بارکد کارتن را اسکن یا وارد کنید..."
                  value={cartonSearchCode}
                  onChange={e => setCartonSearchCode(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Enter') handleScanCartonInput(cartonSearchCode);
                  }}
                  className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-blue-300 bg-white dark:bg-slate-900 font-mono text-xs font-bold"
                />
                <button
                  onClick={() => handleScanCartonInput(cartonSearchCode)}
                  className="min-h-[40px] px-4 py-1.5 rounded-xl bg-blue-600 text-white text-xs font-bold shrink-0 cursor-pointer"
                >
                  افزودن
                </button>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-3 p-3 bg-slate-900 text-white rounded-xl text-xs">
              <div className="text-center">
                <span className="text-slate-400 block text-[10px]">تعداد انتخاب‌شده</span>
                <span className="text-base font-black font-mono tabular-nums">{selectedCartonsForSales.length} کارتن</span>
              </div>
              <div className="text-center border-x border-slate-700">
                <span className="text-slate-400 block text-[10px]">جمع ناخالص</span>
                <span className="text-base font-mono tabular-nums font-bold" dir="ltr">{remTotalGrossWeight} Kg</span>
              </div>
              <div className="text-center">
                <span className="text-emerald-400 block text-[10px]">جمع وزن خالص</span>
                <span className="text-base font-mono tabular-nums font-black text-emerald-400" dir="ltr">{remTotalNetWeight} Kg</span>
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <h4 className="text-xs font-black text-slate-700 dark:text-slate-300">کارتن‌های این حواله فروش:</h4>
                <button
                  onClick={handleIssueSalesRemittance}
                  disabled={selectedCartonsForSales.length === 0}
                  className="min-h-[44px] px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-black disabled:opacity-40 cursor-pointer"
                >
                  صدور حواله فروش و قفل دائمی بارکدها
                </button>
              </div>

              {selectedCartonsForSales.length > 0 && (
                <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden max-h-52 overflow-y-auto">
                  <table className="w-full text-right text-xs">
                    <thead className="bg-slate-100 dark:bg-slate-800 font-bold text-slate-600">
                      <tr>
                        <th className="p-2">کد ارجاع</th>
                        <th className="p-2">نام کالا</th>
                        <th className="p-2 text-center">درجه</th>
                        <th className="p-2 text-center">وزن خالص</th>
                        <th className="p-2 text-center">حذف</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {selectedCartonsForSales.map(c => (
                        <tr key={c.id}>
                          <td className="p-2 font-mono font-bold text-blue-600">{c.referenceCode}</td>
                          <td className="p-2">{c.productName}</td>
                          <td className="p-2 text-center font-bold">{c.grade}</td>
                          <td className="p-2 text-center font-mono tabular-nums font-black text-emerald-600">{c.netWeightKg} Kg</td>
                          <td className="p-2 text-center">
                            <button
                              onClick={() => setSelectedCartonsForSales(prev => prev.filter(x => x.id !== c.id))}
                              className="text-rose-600 p-1 rounded cursor-pointer"
                            >
                              <Trash2 size={14} />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="pt-2 border-t border-slate-100 dark:border-slate-800">
              <h4 className="text-xs font-black text-slate-700 dark:text-slate-300 mb-2">
                کارتن‌های آزاد و آماده فروش در {warehouses.find(w => w.id === sourceWhForRemittance)?.name} ({availableCartonsInWh.length} کارتن):
              </h4>
              <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 gap-2 max-h-48 overflow-y-auto p-1">
                {availableCartonsInWh.map(c => {
                  const isSelected = selectedCartonsForSales.some(x => x.id === c.id);
                  return (
                    <button
                      key={c.id}
                      onClick={() =>
                        isSelected
                          ? setSelectedCartonsForSales(prev => prev.filter(x => x.id !== c.id))
                          : handleAddCartonToRemittance(c)
                      }
                      className={`min-h-[60px] p-2 rounded-xl text-right text-xs border cursor-pointer ${
                        isSelected
                          ? 'bg-blue-600 text-white border-blue-600'
                          : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-blue-400'
                      }`}
                    >
                      <div className="font-mono font-bold text-[11px] truncate">{c.referenceCode}</div>
                      <div className="text-[10px] truncate opacity-80">{c.productName}</div>
                      <div className="font-mono tabular-nums font-black text-[11px] mt-1" dir="ltr">{c.netWeightKg} Kg</div>
                    </button>
                  );
                })}
                {availableCartonsInWh.length === 0 && (
                  <div className="col-span-full text-center text-xs text-slate-400 py-4 font-bold">
                    کارتن آزادی در این انبار یافت نشد.
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* --------------------------------------------------------------------------------- */}
      {/* 6. WH_INTER_REMITTANCE & 7. WH_INTER_RECEIPT */}
      {/* --------------------------------------------------------------------------------- */}
      {activeSubView === 'wh_inter_remittance' && (
        <div className="flex-1 min-h-0 h-full block p-3 sm:p-4 pb-24 lg:pb-10 space-y-4 overflow-y-auto overflow-x-hidden overscroll-y-contain touch-pan-y custom-scrollbar">
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-4">
            <div className="border-b border-slate-100 dark:border-slate-800 pb-3">
              <h2 className="text-sm font-black text-slate-800 dark:text-slate-100 flex items-center gap-2">
                <ArrowRightLeft className="w-5 h-5 text-purple-600" />
                حواله بین‌انبار (انتقال کالا بین دو انبار)
              </h2>
              <p className="text-xs text-slate-500 mt-1">
                کارتن‌های انتخاب‌شده پس از صدور حواله در وضعیت «در راه / انتظار تایید مقصد» قفل می‌شوند تا انباردار مقصد رسید آن‌ها را تایید کند.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
              <div>
                <label className="font-bold block mb-1">انبار مبدا</label>
                <select
                  value={transferSourceWh}
                  onChange={e => {
                    setTransferSourceWh(e.target.value);
                    setSelectedCartonsForTransfer([]);
                  }}
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
                >
                  {warehouses.map(w => (
                    <option key={w.id} value={w.id}>{w.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="font-bold block mb-1">انبار مقصد</label>
                <select
                  value={transferTargetWh}
                  onChange={e => setTransferTargetWh(e.target.value)}
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
                >
                  {warehouses.filter(w => w.id !== transferSourceWh).map(w => (
                    <option key={w.id} value={w.id}>{w.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="font-bold block mb-1">راننده</label>
                <input
                  type="text"
                  value={transferDriver}
                  onChange={e => setTransferDriver(e.target.value)}
                  placeholder="نام راننده"
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
                />
              </div>
              <div>
                <label className="font-bold block mb-1">پلاک خودرو</label>
                <input
                  type="text"
                  value={transferPlate}
                  onChange={e => setTransferPlate(e.target.value)}
                  placeholder="پلاک خودرو"
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
                />
              </div>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3 bg-purple-50 dark:bg-purple-950/30 rounded-xl border border-purple-200 dark:border-purple-800 text-xs">
              <div>
                <strong className="text-purple-900 dark:text-purple-300 font-mono tabular-nums">
                  {selectedCartonsForTransfer.length} کارتن
                </strong>{' '}
                انتخاب شده برای انتقال
              </div>
              <button
                onClick={handleIssueInterWhTransfer}
                disabled={selectedCartonsForTransfer.length === 0}
                className="min-h-[44px] px-5 py-2 bg-purple-600 hover:bg-purple-700 text-white rounded-xl text-xs font-black disabled:opacity-40 cursor-pointer"
              >
                ثبت حواله انتقال بین‌انبار
              </button>
            </div>

            <div>
              <h4 className="text-xs font-black text-slate-700 dark:text-slate-300 mb-2">
                کارتن‌های آماده انتقال در مبدا ({availableCartonsForTransfer.length} کارتن):
              </h4>
              <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 gap-2 max-h-56 overflow-y-auto p-1">
                {availableCartonsForTransfer.map(c => {
                  const isSel = selectedCartonsForTransfer.some(x => x.id === c.id);
                  return (
                    <button
                      key={c.id}
                      onClick={() =>
                        isSel
                          ? setSelectedCartonsForTransfer(prev => prev.filter(x => x.id !== c.id))
                          : setSelectedCartonsForTransfer(prev => [c, ...prev])
                      }
                      className={`min-h-[60px] p-2 rounded-xl text-right text-xs border cursor-pointer ${
                        isSel
                          ? 'bg-purple-600 text-white border-purple-600'
                          : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-purple-400'
                      }`}
                    >
                      <div className="font-mono font-bold text-[11px] truncate">{c.referenceCode}</div>
                      <div className="text-[10px] truncate opacity-80">{c.productName}</div>
                      <div className="font-mono tabular-nums font-black text-[11px] mt-1" dir="ltr">{c.netWeightKg} Kg</div>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}

      {activeSubView === 'wh_inter_receipt' && (
        <div className="flex-1 min-h-0 h-full block p-3 sm:p-4 pb-24 lg:pb-10 space-y-4 overflow-y-auto overflow-x-hidden overscroll-y-contain touch-pan-y custom-scrollbar">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white dark:bg-slate-900 p-4 rounded-2xl border border-slate-200 dark:border-slate-800">
            <div>
              <h2 className="text-sm font-black text-slate-800 dark:text-slate-100 flex items-center gap-2">
                <CheckCircle2 className="w-5 h-5 text-indigo-600" />
                رسید حواله بین‌انبار (تایید ورود کالا در انبار مقصد)
              </h2>
              <p className="text-xs text-slate-500 mt-1">تایید ورود رسمی کارتن‌های انتقالی توسط انباردار مقصد</p>
            </div>
            <select
              value={activeReceivingWh}
              onChange={e => setActiveReceivingWh(e.target.value)}
              className="min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-black"
            >
              <option value="ALL">همه انبارهای مقصد</option>
              {warehouses.map(w => (
                <option key={w.id} value={w.id}>{w.name}</option>
              ))}
            </select>
          </div>

          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
            {pendingInterWhReceipts.length === 0 ? (
              <div className="py-10 text-center text-xs font-bold text-slate-400 border border-dashed border-slate-200 dark:border-slate-800 rounded-2xl">
                حواله بین‌انباری در انتظار تایید ورود برای فیلتر انتخاب‌شده وجود ندارد.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {pendingInterWhReceipts.map(doc => (
                  <div key={doc.id} className="border border-indigo-200 dark:border-indigo-900/50 rounded-2xl p-4 bg-indigo-50/20 dark:bg-slate-800/40 space-y-3">
                    <div className="text-xs space-y-1">
                      <div className="flex justify-between font-mono">
                        <span className="font-black text-indigo-600">{doc.docNo}</span>
                        <span className="text-slate-400">بایگانی: {doc.archiveCode}</span>
                      </div>
                      <div>مبدا: <strong>{doc.sourceWarehouseName}</strong> ← مقصد: <strong>{doc.targetWarehouseName}</strong></div>
                      <div>تعداد: <strong className="font-mono tabular-nums">{doc.cartonsCount} کارتن</strong> · وزن: <strong className="font-mono tabular-nums text-emerald-600">{doc.totalNetWeightKg} Kg</strong></div>
                      <div className="text-slate-400 font-mono">{doc.dateJalali} — {doc.timeExact}</div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => handleConfirmInterWhReceipt(doc)}
                        className="flex-1 min-h-[44px] py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black cursor-pointer"
                      >
                        تایید ورود در انبار مقصد
                      </button>
                      <button
                        onClick={() => handleCancelInterWhTransfer(doc)}
                        className="min-h-[44px] px-3 py-2 rounded-xl border border-rose-300 text-rose-600 text-xs font-bold cursor-pointer"
                      >
                        لغو انتقال
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* --------------------------------------------------------------------------------- */}
      {/* 8. WH_SALES_RETURN */}
      {/* --------------------------------------------------------------------------------- */}
      {activeSubView === 'wh_sales_return' && (
        <div className="flex-1 min-h-0 h-full block p-3 sm:p-4 pb-24 lg:pb-10 space-y-4 overflow-y-auto overflow-x-hidden overscroll-y-contain touch-pan-y custom-scrollbar">
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-4">
            <div className="border-b border-slate-100 dark:border-slate-800 pb-3">
              <h2 className="text-sm font-black text-slate-800 dark:text-slate-100 flex items-center gap-2">
                <RotateCcw className="w-5 h-5 text-rose-600" />
                رسید مرجوعی از فروش به انبار
              </h2>
              <p className="text-xs text-slate-500 mt-1">
                ثبت کارتن‌های برگشت‌خورده از مشتری. برای جلوگیری از صدور حواله فروش تکراری روی بارکد مرجوعی، قفل فروش بارکد به‌صورت پیش‌فرض حفظ می‌گردد.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div>
                <label className="font-bold block mb-1">انبار تحویل‌گیرنده مرجوعی</label>
                <select
                  value={returnTargetWh}
                  onChange={e => setReturnTargetWh(e.target.value)}
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
                >
                  {warehouses.map(w => (
                    <option key={w.id} value={w.id}>{w.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="font-bold block mb-1">نام مشتری</label>
                <input
                  type="text"
                  value={returnCustomer}
                  onChange={e => setReturnCustomer(e.target.value)}
                  placeholder="نام مشتری"
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
                />
              </div>
              <div>
                <label className="font-bold block mb-1">علت مرجوعی</label>
                <input
                  type="text"
                  value={returnReason}
                  onChange={e => setReturnReason(e.target.value)}
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
                />
              </div>
            </div>

            <label className="flex items-center gap-2 text-xs font-bold text-amber-700 dark:text-amber-300 cursor-pointer">
              <input
                type="checkbox"
                checked={allowUnlockOnReturn}
                onChange={e => setAllowUnlockOnReturn(e.target.checked)}
                className="accent-amber-600 w-4 h-4"
              />
              <span>باز کردن قفل فروش بارکد پس از مرجوعی (فقط در صورت تایید کنترل کیفیت جهت فروش مجدد با همین کد)</span>
            </label>

            <div className="flex items-center gap-2 text-xs">
              <input
                type="text"
                placeholder="کد ارجاع یا بارکد کارتن مرجوعی..."
                value={returnCartonCode}
                onChange={e => setReturnCartonCode(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter') handleAddCartonToReturn();
                }}
                className="flex-1 min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono font-bold"
              />
              <button
                onClick={handleAddCartonToReturn}
                className="min-h-[40px] px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-xl font-bold cursor-pointer"
              >
                افزودن
              </button>
            </div>

            <div className="flex items-center justify-between pt-2">
              <span className="text-xs font-bold">کارتن‌های مرجوعی: {selectedCartonsForReturn.length} عدد</span>
              <button
                onClick={handleIssueSalesReturn}
                disabled={selectedCartonsForReturn.length === 0}
                className="min-h-[44px] px-5 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-xs font-black disabled:opacity-40 cursor-pointer"
              >
                ثبت نهایی رسید مرجوعی فروش
              </button>
            </div>

            {selectedCartonsForReturn.map(c => (
              <div key={c.id} className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/20 border border-rose-200 dark:border-rose-900/40 flex items-center justify-between text-xs">
                <div>
                  <span className="font-mono font-black text-rose-700 dark:text-rose-400 mr-2">{c.referenceCode}</span>
                  <span className="font-bold">{c.productName}</span>
                </div>
                <div className="flex items-center gap-3">
                  <span className="font-mono tabular-nums font-bold">{c.netWeightKg} Kg</span>
                  <button
                    onClick={() => setSelectedCartonsForReturn(prev => prev.filter(x => x.id !== c.id))}
                    className="text-rose-600 p-1 cursor-pointer"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* --------------------------------------------------------------------------------- */}
      {/* 9. WH_STOCK_ADJUSTMENT: اصلاح دستی مانده انبار (افزایش و کاهش) */}
      {/* --------------------------------------------------------------------------------- */}
      {activeSubView === 'wh_stock_adjustment' && (
        <div className="flex-1 min-h-0 h-full block p-3 sm:p-4 pb-24 lg:pb-10 space-y-4 overflow-y-auto overflow-x-hidden overscroll-y-contain touch-pan-y custom-scrollbar">
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-3">
              <div>
                <h2 className="text-sm font-black text-slate-800 dark:text-slate-100 flex items-center gap-2">
                  <SlidersHorizontal className="w-5 h-5 text-amber-600" />
                  اصلاح دستی مانده انبار (افزایش یا کاهش موجودی / انبارگردانی)
                </h2>
                <p className="text-xs text-slate-500 mt-1">
                  تعدیل دستی وزن و تعداد یا کسر کارتن‌های خاص با ثبت علت دقیق و اثر فوری در کاردکس انبار
                </p>
              </div>
              <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl text-xs font-black">
                <button
                  onClick={() => {
                    setAdjMode('INCREASE');
                    setAdjSelectedCartonIds([]);
                  }}
                  className={`min-h-[38px] px-4 py-1.5 rounded-lg cursor-pointer transition-colors ${
                    adjMode === 'INCREASE'
                      ? 'bg-emerald-600 text-white'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  افزایش موجودی (+)
                </button>
                <button
                  onClick={() => setAdjMode('DECREASE')}
                  className={`min-h-[38px] px-4 py-1.5 rounded-lg cursor-pointer transition-colors ${
                    adjMode === 'DECREASE'
                      ? 'bg-rose-600 text-white'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  کاهش موجودی (-)
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              <div>
                <label className="font-bold block mb-1">انبار مورد نظر *</label>
                <select
                  value={adjWhId}
                  onChange={e => {
                    setAdjWhId(e.target.value);
                    setAdjSelectedCartonIds([]);
                  }}
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
                >
                  {warehouses.map(w => (
                    <option key={w.id} value={w.id}>{w.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="font-bold block mb-1">کالا *</label>
                <SearchableItemPicker
                  items={allItems}
                  value={adjItemId}
                  onChange={nextId => {
                    setAdjItemId(nextId);
                    setAdjSelectedCartonIds([]);
                    const it = allItems.find(x => x.id === nextId);
                    if (it) setAdjUnitCost(it.unitCost || 0);
                  }}
                  warehouseId={adjWhId}
                  showStockBadge
                  placeholder="جستجو و انتخاب کالا..."
                />
              </div>
              <div>
                <label className="font-bold block mb-1">درجه کالا</label>
                <select
                  value={adjGrade}
                  onChange={e => {
                    setAdjGrade(e.target.value as any);
                    setAdjSelectedCartonIds([]);
                  }}
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
                >
                  <option value="A">درجه A</option>
                  <option value="B">درجه B</option>
                  <option value="C">درجه C</option>
                </select>
              </div>
              <div>
                <label className="font-bold block mb-1">موجودی فعلی این ترکیب در انبار</label>
                <div className="min-h-[40px] px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 font-mono tabular-nums font-black text-emerald-600 flex items-center" dir="ltr">
                  {currentScopedStockForAdj.toLocaleString()} Kg
                </div>
              </div>

              <div>
                <label className="font-bold block mb-1">
                  وزن {adjMode === 'INCREASE' ? 'افزایشی' : 'کاهشی'} (کیلوگرم) *
                </label>
                <input
                  type="number"
                  step="0.001"
                  disabled={adjMode === 'DECREASE' && adjSelectedCartonIds.length > 0}
                  value={
                    adjMode === 'DECREASE' && adjSelectedCartonIds.length > 0
                      ? Number(
                          allCartons
                            .filter(c => adjSelectedCartonIds.includes(c.id))
                            .reduce((s, c) => s + Number(c.netWeightKg || 0), 0)
                            .toFixed(3)
                        )
                      : adjWeightKg || ''
                  }
                  onChange={e => setAdjWeightKg(parseFloat(e.target.value) || 0)}
                  placeholder="Kg"
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-800 font-mono tabular-nums font-black"
                />
              </div>
              <div>
                <label className="font-bold block mb-1">تعداد کارتن اصلاحی</label>
                <input
                  type="number"
                  disabled={adjMode === 'DECREASE' && adjSelectedCartonIds.length > 0}
                  value={adjMode === 'DECREASE' && adjSelectedCartonIds.length > 0 ? adjSelectedCartonIds.length : adjCartons || ''}
                  onChange={e => setAdjCartons(parseInt(e.target.value, 10) || 0)}
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono tabular-nums font-bold"
                />
              </div>
              <div>
                <label className="font-bold block mb-1">تاریخ سند اصلاحی</label>
                <input
                  type="text"
                  value={adjDate}
                  onChange={e => setAdjDate(e.target.value)}
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono font-bold text-center"
                />
              </div>
              <div>
                <label className="font-bold block mb-1">نرخ واحد (ریال)</label>
                <input
                  type="number"
                  value={adjUnitCost || ''}
                  onChange={e => setAdjUnitCost(parseInt(e.target.value, 10) || 0)}
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono tabular-nums font-bold"
                />
              </div>
              <div className="sm:col-span-2 lg:col-span-4">
                <label className="font-bold block mb-1">علت و شرح اصلاح مانده انبار *</label>
                <input
                  type="text"
                  value={adjReason}
                  onChange={e => setAdjReason(e.target.value)}
                  placeholder="توضیح دقیق علت افزایش یا کاهش موجودی..."
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
                />
              </div>
            </div>

            {adjMode === 'INCREASE' && (
              <label className="flex items-center gap-2 text-xs font-bold text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={adjGenCartonsOnInc}
                  onChange={e => setAdjGenCartonsOnInc(e.target.checked)}
                  className="accent-emerald-600 w-4 h-4"
                />
                <span>صدور بارکد جدید برای کارتن‌های اضافه‌شده</span>
              </label>
            )}

            {adjMode === 'DECREASE' && adjCandidateCartons.length > 0 && (
              <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2">
                <div className="text-xs font-bold text-slate-600 dark:text-slate-300">
                  اختیاری: انتخاب کارتن‌های مشخص برای کسر مستقیم از انبار ({adjCandidateCartons.length} کارتن موجود):
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 gap-2 max-h-40 overflow-y-auto p-1">
                  {adjCandidateCartons.map(c => {
                    const sel = adjSelectedCartonIds.includes(c.id);
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() =>
                          setAdjSelectedCartonIds(prev => (sel ? prev.filter(x => x !== c.id) : [...prev, c.id]))
                        }
                        className={`p-2 rounded-xl border text-right text-xs cursor-pointer ${
                          sel ? 'bg-rose-600 text-white border-rose-600' : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700'
                        }`}
                      >
                        <div className="font-mono font-bold truncate">{c.referenceCode}</div>
                        <div className="font-mono tabular-nums text-[11px]" dir="ltr">{c.netWeightKg} Kg</div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="flex justify-end pt-2">
              <button
                onClick={handleApplyStockAdjustment}
                className={`min-h-[44px] px-6 py-2.5 rounded-xl text-white text-xs font-black flex items-center gap-2 cursor-pointer ${
                  adjMode === 'INCREASE' ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-rose-600 hover:bg-rose-700'
                }`}
              >
                <Check size={16} />
                {adjMode === 'INCREASE' ? 'ثبت سند اصلاحی افزایش موجودی' : 'ثبت سند اصلاحی کاهش موجودی'}
              </button>
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 font-black text-xs">
              تاریخچه اسناد اصلاح مانده انبار ({adjustmentDocs.length} سند)
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-right text-xs">
                <thead className="bg-slate-50 dark:bg-slate-800/60 font-black text-slate-600">
                  <tr>
                    <th className="p-3">سند</th>
                    <th className="p-3">نوع</th>
                    <th className="p-3">انبار</th>
                    <th className="p-3">کالا</th>
                    <th className="p-3 text-center">مقدار (Kg)</th>
                    <th className="p-3">علت اصلاح</th>
                    <th className="p-3 text-center">تاریخ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {adjustmentDocs.map(d => (
                    <tr key={d.id}>
                      <td className="p-3 font-mono font-bold">{d.docNo}</td>
                      <td className={`p-3 font-black ${getDocTypeColorClass(d.docType)}`}>
                        {d.docType === 'STOCK_ADJUSTMENT_IN' ? 'افزایش (+)' : 'کاهش (-)'}
                      </td>
                      <td className="p-3 font-bold">{d.targetWarehouseName || d.sourceWarehouseName}</td>
                      <td className="p-3">{d.docItems?.[0]?.itemName || 'کارتنی'}</td>
                      <td className="p-3 text-center font-mono tabular-nums font-black" dir="ltr">
                        {d.docType === 'STOCK_ADJUSTMENT_IN' ? `+${d.totalNetWeightKg}` : `-${d.totalNetWeightKg}`}
                      </td>
                      <td className="p-3 text-slate-500">{d.adjustmentReason || d.notes}</td>
                      <td className="p-3 text-center font-mono">{d.dateJalali}</td>
                    </tr>
                  ))}
                  {adjustmentDocs.length === 0 && (
                    <tr>
                      <td colSpan={7} className="p-8 text-center text-slate-400 font-bold">
                        هنوز سند اصلاح دستی ثبت نشده است.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* --------------------------------------------------------------------------------- */}
      {/* 10. WH_RECEIPT_ISSUE: رسید خرید و حواله مصرف خط تولید */}
      {/* --------------------------------------------------------------------------------- */}
      {activeSubView === 'wh_receipt_issue' && (
        <div className="flex-1 min-h-0 h-full block p-3 sm:p-4 pb-24 lg:pb-10 space-y-4 overflow-y-auto overflow-x-hidden overscroll-y-contain touch-pan-y custom-scrollbar">
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-3">
              <div>
                <h2 className="text-sm font-black text-slate-800 dark:text-slate-100 flex items-center gap-2">
                  <FileText className="w-5 h-5 text-emerald-600" />
                  رسید خرید مواد اولیه / حواله مصرف خط تولید
                </h2>
                <p className="text-xs text-slate-500 mt-1">ورود مواد اولیه (POY/مواد شیمیایی) یا خروج حواله مصرف به خطوط تولید</p>
              </div>
              <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl text-xs font-black">
                <button
                  onClick={() => setRiDocType('RECEIPT_PURCHASE')}
                  className={`min-h-[38px] px-4 py-1.5 rounded-lg cursor-pointer ${
                    riDocType === 'RECEIPT_PURCHASE' ? 'bg-emerald-600 text-white' : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  رسید خرید و ورود (+)
                </button>
                <button
                  onClick={() => setRiDocType('ISSUE_PRODUCTION')}
                  className={`min-h-[38px] px-4 py-1.5 rounded-lg cursor-pointer ${
                    riDocType === 'ISSUE_PRODUCTION' ? 'bg-rose-600 text-white' : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  حواله مصرف تولید (-)
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              <div>
                <label className="font-bold block mb-1">انبار</label>
                <select
                  value={riWhId}
                  onChange={e => setRiWhId(e.target.value)}
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
                >
                  {warehouses.map(w => (
                    <option key={w.id} value={w.id}>{w.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="font-bold block mb-1">کالا / ماده اولیه</label>
                <SearchableItemPicker
                  items={allItems}
                  value={riItemId}
                  onChange={nextId => {
                    setRiItemId(nextId);
                    const it = allItems.find(x => x.id === nextId);
                    if (it) setRiUnitCost(it.unitCost || 0);
                  }}
                  warehouseId={riWhId}
                  showStockBadge
                  placeholder="جستجو و انتخاب کالا یا ماده اولیه..."
                />
              </div>
              <div>
                <label className="font-bold block mb-1">وزن خالص (Kg)</label>
                <input
                  type="number"
                  step="0.001"
                  value={riWeightKg || ''}
                  onChange={e => setRiWeightKg(parseFloat(e.target.value) || 0)}
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono tabular-nums font-black"
                />
              </div>
              <div>
                <label className="font-bold block mb-1">فی هر کیلو (ریال)</label>
                <input
                  type="number"
                  value={riUnitCost || ''}
                  onChange={e => setRiUnitCost(parseInt(e.target.value, 10) || 0)}
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono tabular-nums font-bold"
                />
              </div>
              <div>
                <label className="font-bold block mb-1">تامین‌کننده / خط مصرف‌کننده</label>
                <input
                  type="text"
                  value={riPartyOrLine}
                  onChange={e => setRiPartyOrLine(e.target.value)}
                  placeholder="نام شرکت یا خط تولید"
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
                />
              </div>
              <div>
                <label className="font-bold block mb-1">تعداد کارتن / بسته</label>
                <input
                  type="number"
                  value={riCartons || ''}
                  onChange={e => setRiCartons(parseInt(e.target.value, 10) || 0)}
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono tabular-nums font-bold"
                />
              </div>
              <div>
                <label className="font-bold block mb-1">درجه</label>
                <select
                  value={riGrade}
                  onChange={e => setRiGrade(e.target.value as any)}
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
                >
                  <option value="A">درجه A</option>
                  <option value="B">درجه B</option>
                  <option value="C">درجه C</option>
                </select>
              </div>
              <div>
                <label className="font-bold block mb-1">شرح</label>
                <input
                  type="text"
                  value={riNotes}
                  onChange={e => setRiNotes(e.target.value)}
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
                />
              </div>
            </div>

            <div className="flex justify-end">
              <button
                onClick={handleSaveReceiptOrIssue}
                className="min-h-[44px] px-6 py-2.5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-black cursor-pointer"
              >
                ثبت {getDocTypePersianLabel(riDocType)}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* --------------------------------------------------------------------------------- */}
      {/* 11. WH_ARCHIVE: بایگانی و چاپ اسناد انبار (ایزوله سال مالی جاری + موبایل و دسکتاپ) */}
      {/* --------------------------------------------------------------------------------- */}
      {activeSubView === 'wh_archive' && (() => {
        const ARCHIVE_PAGE_SIZE = isCompactMobile ? 25 : 50;
        const totalArchivePages = Math.max(1, Math.ceil(filteredWarehouseDocs.length / ARCHIVE_PAGE_SIZE));
        const safeArchivePage = Math.min(archivePage, totalArchivePages);
        const pagedArchiveDocs = filteredWarehouseDocs.slice(
          (safeArchivePage - 1) * ARCHIVE_PAGE_SIZE,
          safeArchivePage * ARCHIVE_PAGE_SIZE
        );

        return (
          <div className="flex-1 min-h-0 h-full block p-3 sm:p-4 pb-24 lg:pb-10 space-y-3 overflow-y-auto overflow-x-hidden overscroll-y-contain touch-pan-y custom-scrollbar">
            {renderSayanWarehouseLiveControls()}

            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 bg-white dark:bg-slate-900 p-4 rounded-2xl border border-slate-200 dark:border-slate-800">
              <div>
                <h2 className="text-sm font-black text-slate-800 dark:text-slate-100 flex items-center gap-2">
                  <FileText className="w-5 h-5 text-teal-600" />
                  بایگانی جامع عملیات و اسناد انبارداری
                </h2>
                <p className="text-xs text-slate-500 mt-1">
                  اسناد انبار سال مالی جاری {activeFyShamsi} به همراه شماره سند، بایگانی، نام عملیات، نوع دوره، وضعیت تایید/ارسال، کد ارجاع/همبافت و واحد
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs">
                <div className="flex-1 sm:flex-initial">
                  <DebouncedSearchInput
                    value={archiveSearchTerm}
                    onDebouncedChange={setArchiveSearchTerm}
                    placeholder="جستجو سند، بایگانی، کد ارجاع، همبافت، کالا..."
                    className="w-full sm:w-64 min-h-[42px] pr-8 pl-6 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
                  />
                </div>
                <select
                  value={archiveWhFilter}
                  onChange={e => {
                    const val = e.target.value;
                    startTransition(() => setArchiveWhFilter(val));
                  }}
                  className="min-h-[42px] px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
                >
                  <option value="ALL">همه انبارها</option>
                  {warehouses.map(w => (
                    <option key={w.id} value={w.id}>{w.code ? `${w.code} — ` : ''}{w.name}</option>
                  ))}
                </select>
                {archiveSayanOps.length > 0 && (
                  <select
                    value={archiveOpFilter}
                    onChange={e => setArchiveOpFilter(e.target.value)}
                    className="min-h-[42px] px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
                  >
                    <option value="ALL">همه عملیات سایان</option>
                    {archiveSayanOps.map(op => (
                      <option key={op.code} value={op.code}>{op.code} — {op.title}</option>
                    ))}
                  </select>
                )}
                <button
                  type="button"
                  onClick={() => setArchiveActiveFyOnly(prev => !prev)}
                  className={`min-h-[42px] px-3 py-1.5 rounded-xl border font-black cursor-pointer ${
                    archiveActiveFyOnly
                      ? 'bg-teal-600 text-white border-teal-600'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                  }`}
                >
                  {archiveActiveFyOnly ? `فقط سال مالی ${activeFyShamsi}` : 'همه اسناد ثبت‌شده'}
                </button>
              </div>
            </div>

            <div className="flex items-center gap-1.5 overflow-x-auto pb-1 text-xs">
              {[
                { id: 'ALL', label: `همه (${filteredWarehouseDocs.length})` },
                { id: 'OPENING_BALANCE', label: 'ابتدای دوره' },
                { id: 'PRODUCTION_DELIVERY', label: 'تحویل از تولید' },
                { id: 'RECEIPT_PRODUCTION', label: 'رسید تولید' },
                { id: 'RECEIPT_PURCHASE', label: 'رسید خرید' },
                { id: 'ISSUE_PRODUCTION', label: 'مصرف/تحویل خط' },
                { id: 'SALES_REMITTANCE', label: 'حواله فروش' },
                { id: 'INTER_WH_TRANSFER', label: 'حواله بین‌انبار' },
                { id: 'INTER_WH_RECEIPT', label: 'رسید بین‌انبار' },
                { id: 'STOCK_ADJUSTMENT_IN', label: 'اصلاح افزایش (+)' },
                { id: 'STOCK_ADJUSTMENT_OUT', label: 'اصلاح کاهش (-)' },
                { id: 'SALES_RETURN', label: 'مرجوعی فروش' }
              ].map(tab => (
                <button
                  key={tab.id}
                  onClick={() => setArchiveFilterType(tab.id)}
                  className={`min-h-[40px] px-3 py-1.5 rounded-xl font-bold whitespace-nowrap cursor-pointer ${
                    archiveFilterType === tab.id
                      ? 'bg-teal-600 text-white'
                      : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden">
              <div className="px-4 py-2.5 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 bg-slate-50/70 dark:bg-slate-800/40 text-xs">
                <span className="font-black text-slate-700 dark:text-slate-200">
                  فهرست اسناد انبارداری ({filteredWarehouseDocs.length.toLocaleString('fa-IR')} سند)
                </span>
                {totalArchivePages > 1 && (
                  <div className="flex items-center gap-1.5 font-mono text-[11px]">
                    <button
                      type="button"
                      disabled={safeArchivePage <= 1}
                      onClick={() => setArchivePage(p => Math.max(1, p - 1))}
                      className="min-h-[34px] px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 disabled:opacity-40 cursor-pointer"
                    >
                      قبلی
                    </button>
                    <span className="font-bold">{safeArchivePage} / {totalArchivePages}</span>
                    <button
                      type="button"
                      disabled={safeArchivePage >= totalArchivePages}
                      onClick={() => setArchivePage(p => Math.min(totalArchivePages, p + 1))}
                      className="min-h-[34px] px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 disabled:opacity-40 cursor-pointer"
                    >
                      بعدی
                    </button>
                  </div>
                )}
              </div>

              {/* Mobile & Android Cards */}
              <div className="md:hidden divide-y divide-slate-100 dark:divide-slate-800">
                {pagedArchiveDocs.map(doc => {
                  const firstLine = doc.docItems?.[0];
                  const refOrHambaft = firstLine?.hambaft || firstLine?.referenceCode || doc.referenceText || '';
                  return (
                    <div key={doc.id} className="p-3.5 space-y-2 text-xs">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-mono font-black text-teal-600">{doc.docNo}</span>
                            <span className="text-[10px] font-mono text-slate-400">بایگانی: {doc.archiveCode}</span>
                          </div>
                          <div className={`font-black mt-0.5 ${getDocTypeColorClass(doc.docType)}`}>
                            {doc.sayanOpTitle || getDocTypePersianLabel(doc.docType)}
                          </div>
                        </div>
                        <div className="text-left shrink-0 font-mono">
                          <div className="font-black text-emerald-600" dir="ltr">
                            {doc.totalNetWeightKg.toLocaleString()} {firstLine?.unit || 'Kg'}
                          </div>
                          <div className="text-[10px] text-slate-400">{doc.dateJalali} {doc.timeExact}</div>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] bg-slate-50 dark:bg-slate-800/50 rounded-xl px-2.5 py-2">
                        <span className="font-bold truncate">
                          {doc.sourceWarehouseName || doc.targetWarehouseName || 'انبار'} {doc.partyName ? `· ${doc.partyName}` : ''}
                        </span>
                        <span className="text-[10px] font-bold text-slate-500">
                          {doc.periodType || 'عملیات عادی'} · {doc.approvalStatus || (doc.status === 'COMPLETED' ? 'نهایی' : 'در انتظار')}
                        </span>
                      </div>
                      {refOrHambaft && (
                        <div className="text-[10px] font-mono text-orange-600 dark:text-orange-400 truncate">
                          همبافت / ارجاع: {refOrHambaft}
                        </div>
                      )}
                      <button
                        type="button"
                        onClick={() => setSelectedDocForModal(doc)}
                        className="w-full min-h-[40px] rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 font-black flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <Eye size={14} />
                        <span>مشاهده جزئیات و اقلام سند</span>
                      </button>
                    </div>
                  );
                })}
                {pagedArchiveDocs.length === 0 && (
                  <div className="p-8 text-center text-slate-400 font-bold">سندی در سال مالی جاری یافت نشد.</div>
                )}
              </div>

              {/* Desktop Table */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-right text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-800/60 font-black text-slate-600 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="p-3">شماره / کد بایگانی</th>
                      <th className="p-3">نام عملیات / نوع دوره</th>
                      <th className="p-3">انبار / طرف حساب</th>
                      <th className="p-3">همبافت / ارجاع</th>
                      <th className="p-3 text-center">تعداد / مقدار</th>
                      <th className="p-3 text-center">تاریخ و ساعت</th>
                      <th className="p-3 text-center">وضعیت تایید / ارسال</th>
                      <th className="p-3 text-center">مشاهده / چاپ</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {pagedArchiveDocs.map(doc => {
                      const firstLine = doc.docItems?.[0];
                      const refOrHambaft = firstLine?.hambaft || firstLine?.referenceCode || doc.referenceText || '—';
                      return (
                        <tr
                          key={doc.id}
                          onClick={() =>
                            onOpenDocumentWindow?.({
                              docType: 'warehouse_doc',
                              docId: doc.id,
                              title: doc.sayanOpTitle || getDocTypePersianLabel(doc.docType),
                              docNumber: doc.docNo
                            })
                          }
                          title="کلیک برای باز کردن و ویرایش سند انبار در پنجره مستقل"
                          className="hover:bg-indigo-50/40 dark:hover:bg-slate-800/50 cursor-pointer transition-colors"
                        >
                          <td className="p-3 font-mono font-bold text-teal-600 whitespace-nowrap">
                            <div>{doc.docNo}</div>
                            <div className="text-[10px] text-slate-400">بایگانی: {doc.archiveCode}</div>
                          </td>
                          <td className="p-3">
                            <div className={`font-black ${getDocTypeColorClass(doc.docType)}`}>
                              {doc.sayanOpTitle || getDocTypePersianLabel(doc.docType)}
                            </div>
                            <div className="text-[10px] text-slate-400 font-bold">
                              {doc.sayanOpCode ? `عملیات ${doc.sayanOpCode} · ` : ''}{doc.periodType || 'جاری'}
                            </div>
                          </td>
                          <td className="p-3">
                            <div className="font-bold">
                              {doc.sourceWarehouseName && <span>از: {doc.sourceWarehouseName} </span>}
                              {doc.targetWarehouseName && <span className="text-slate-500">به: {doc.targetWarehouseName}</span>}
                            </div>
                            <div className="text-[10px] text-slate-500">{doc.partyName || '—'}</div>
                          </td>
                          <td className="p-3 font-mono text-[11px] text-orange-600 dark:text-orange-400 max-w-[160px] truncate">
                            {refOrHambaft}
                          </td>
                          <td className="p-3 text-center font-mono tabular-nums">
                            <div className="font-black text-emerald-600" dir="ltr">
                              {doc.totalNetWeightKg.toLocaleString()} {firstLine?.unit || 'Kg'}
                            </div>
                            {doc.cartonsCount > 0 && (
                              <div className="text-[10px] text-slate-400">{doc.cartonsCount} کارتن</div>
                            )}
                          </td>
                          <td className="p-3 text-center font-mono whitespace-nowrap">
                            <div>{doc.dateJalali}</div>
                            <div className="text-[10px] text-slate-400">{doc.timeExact || '00:00:00'}</div>
                          </td>
                          <td className="p-3 text-center text-[11px]">
                            <div className="font-bold">
                              {doc.approvalStatus || (doc.status === 'COMPLETED' ? 'نهایی' : doc.status === 'CANCELLED' ? 'لغو‌شده' : 'در انتظار رسید')}
                            </div>
                            {doc.sendStatus && <div className="text-[10px] text-slate-400">{doc.sendStatus}</div>}
                          </td>
                          <td className="p-3 text-center">
                            <div className="inline-flex items-center gap-1">
                              {onOpenDocumentWindow && (
                                <button
                                  type="button"
                                  onClick={e => {
                                    e.stopPropagation();
                                    onOpenDocumentWindow({
                                      docType: 'warehouse_doc',
                                      docId: doc.id,
                                      title: doc.sayanOpTitle || getDocTypePersianLabel(doc.docType),
                                      docNumber: doc.docNo
                                    });
                                  }}
                                  className="px-2 py-1.5 rounded-lg bg-indigo-50 dark:bg-indigo-950/50 hover:bg-indigo-100 text-indigo-700 dark:text-indigo-300 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                                  title="باز کردن در پنجره شناور و ویرایش"
                                >
                                  پنجره
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={e => {
                                  e.stopPropagation();
                                  setSelectedDocForModal(doc);
                                }}
                                className="px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Eye size={13} />
                                چاپ
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                    {pagedArchiveDocs.length === 0 && (
                      <tr>
                        <td colSpan={8} className="p-8 text-center text-slate-400 font-bold">
                          سندی در سال مالی جاری یافت نشد.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
              {totalArchivePages > 1 && (
                <div className="px-4 py-2.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-800/50 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="text-slate-600 dark:text-slate-300 font-bold">
                    نمایش {((safeArchivePage - 1) * ARCHIVE_PAGE_SIZE + 1).toLocaleString('fa-IR')} تا {Math.min(safeArchivePage * ARCHIVE_PAGE_SIZE, filteredWarehouseDocs.length).toLocaleString('fa-IR')} از {filteredWarehouseDocs.length.toLocaleString('fa-IR')} سند
                  </span>
                  <div className="flex items-center gap-1.5 font-mono text-[11px]">
                    <button
                      type="button"
                      disabled={safeArchivePage <= 1}
                      onClick={() => setArchivePage(1)}
                      className="min-h-[34px] px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-bold disabled:opacity-40 cursor-pointer"
                    >
                      اول
                    </button>
                    <button
                      type="button"
                      disabled={safeArchivePage <= 1}
                      onClick={() => setArchivePage(p => Math.max(1, p - 1))}
                      className="min-h-[34px] px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-bold disabled:opacity-40 cursor-pointer"
                    >
                      صفحه قبل
                    </button>
                    <span className="px-2 font-black text-slate-700 dark:text-slate-200">{safeArchivePage} / {totalArchivePages}</span>
                    <button
                      type="button"
                      disabled={safeArchivePage >= totalArchivePages}
                      onClick={() => setArchivePage(p => Math.min(totalArchivePages, p + 1))}
                      className="min-h-[34px] px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-bold disabled:opacity-40 cursor-pointer"
                    >
                      صفحه بعد
                    </button>
                    <button
                      type="button"
                      disabled={safeArchivePage >= totalArchivePages}
                      onClick={() => setArchivePage(totalArchivePages)}
                      className="min-h-[34px] px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-bold disabled:opacity-40 cursor-pointer"
                    >
                      آخر
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        );
      })()}

      {/* --------------------------------------------------------------------------------- */}
      {/* 12. WH_TRACKING: رهگیری جامع کارتن و وضعیت قفل بارکد */}
      {/* --------------------------------------------------------------------------------- */}
      {activeSubView === 'wh_tracking' && (() => {
        const TRACKING_PAGE_SIZE = 50;
        const totalPages = Math.max(1, Math.ceil(filteredTrackingCartons.length / TRACKING_PAGE_SIZE));
        const safePage = Math.min(trackingPage, totalPages);
        const pageItems = filteredTrackingCartons.slice((safePage - 1) * TRACKING_PAGE_SIZE, safePage * TRACKING_PAGE_SIZE);

        return (
          <div className="flex-1 min-h-0 h-full block p-3 sm:p-4 pb-24 lg:pb-10 space-y-3 overflow-y-auto overflow-x-hidden overscroll-y-contain touch-pan-y custom-scrollbar">
            {/* Compact KPI Strip */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
              <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 px-3.5 py-2.5">
                <div className="text-[11px] text-slate-500 font-bold">کل بارکدها / کد ارجاع</div>
                <div className="font-mono tabular-nums font-black text-base text-slate-900 dark:text-white mt-0.5">{trackingStats.total.toLocaleString('fa-IR')}</div>
              </div>
              <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 px-3.5 py-2.5">
                <div className="text-[11px] text-emerald-700 dark:text-emerald-400 font-bold">موجود در انبار</div>
                <div className="font-mono tabular-nums font-black text-base text-emerald-600 mt-0.5">{trackingStats.inStockCount.toLocaleString('fa-IR')} کارتن</div>
              </div>
              <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 px-3.5 py-2.5">
                <div className="text-[11px] text-blue-700 dark:text-blue-400 font-bold">وزن خالص موجود</div>
                <div className="font-mono tabular-nums font-black text-base text-blue-600 mt-0.5" dir="ltr">{trackingStats.inStockKg.toLocaleString()} Kg</div>
              </div>
              <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 px-3.5 py-2.5">
                <div className="text-[11px] text-rose-700 dark:text-rose-400 font-bold">خروج / فروش‌رفته</div>
                <div className="font-mono tabular-nums font-black text-base text-rose-600 mt-0.5">{trackingStats.soldCount.toLocaleString('fa-IR')} کارتن</div>
              </div>
            </div>

            {/* Search & Filters Bar */}
            <div className="bg-white dark:bg-slate-900 p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 flex flex-col lg:flex-row lg:items-center gap-2.5">
              <div className="flex-1 flex items-center gap-2">
                <div className="relative flex-1">
                  <Search size={14} className="absolute right-3 top-3 text-slate-400" />
                  <input
                    type="text"
                    placeholder="جستجوی فوری کد ارجاع، بارکد، نام یا کد کالا..."
                    value={trackingCodeInput}
                    onChange={e => setTrackingCodeInput(e.target.value)}
                    onKeyDown={e => {
                      if (e.key === 'Enter') handleTrackCarton();
                    }}
                    className="w-full min-h-[38px] pr-8 pl-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold text-xs"
                  />
                </div>
                <button
                  onClick={() => handleTrackCarton()}
                  className="min-h-[38px] px-4 py-1.5 bg-teal-600 hover:bg-teal-700 text-white rounded-lg text-xs font-black flex items-center gap-1.5 cursor-pointer shrink-0"
                >
                  <Search size={14} />
                  <span>ردیابی</span>
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <select
                  value={trackingWhFilter}
                  onChange={e => setTrackingWhFilter(e.target.value)}
                  className="min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
                >
                  <option value="ALL">همه انبارها ({warehouses.length})</option>
                  {warehouses.map(w => (
                    <option key={w.id} value={w.id}>{w.code ? `${w.code} — ` : ''}{w.name}</option>
                  ))}
                </select>
                <select
                  value={trackingStatusFilter}
                  onChange={e => setTrackingStatusFilter(e.target.value as any)}
                  className="min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
                >
                  <option value="ALL">همه وضعیت‌ها</option>
                  <option value="IN_STOCK">فقط موجود در انبار</option>
                  <option value="SOLD">فقط فروش‌رفته / خارج‌شده</option>
                </select>
              </div>
            </div>

            {/* Split Enterprise Workspace: Left/Right Directory + Selected Barcode Passport */}
            <div className="grid grid-cols-1 xl:grid-cols-12 gap-3 items-start">
              {/* Browsable Barcode / Reference Code Directory */}
              <div className="xl:col-span-7 bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
                <div className="px-3.5 py-2.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between bg-slate-50/70 dark:bg-slate-800/40 text-xs">
                  <span className="font-black text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                    <Hash size={14} className="text-teal-600" />
                    فهرست بارکدها و کدهای ارجاع ({filteredTrackingCartons.length.toLocaleString('fa-IR')} مورد)
                  </span>
                  {totalPages > 1 && (
                    <div className="flex items-center gap-1.5 font-mono text-[11px]">
                      <button
                        type="button"
                        disabled={safePage <= 1}
                        onClick={() => setTrackingPage(p => Math.max(1, p - 1))}
                        className="px-2 py-0.5 rounded border border-slate-200 dark:border-slate-700 disabled:opacity-40 cursor-pointer"
                      >
                        قبلی
                      </button>
                      <span>{safePage} / {totalPages}</span>
                      <button
                        type="button"
                        disabled={safePage >= totalPages}
                        onClick={() => setTrackingPage(p => Math.min(totalPages, p + 1))}
                        className="px-2 py-0.5 rounded border border-slate-200 dark:border-slate-700 disabled:opacity-40 cursor-pointer"
                      >
                        بعدی
                      </button>
                    </div>
                  )}
                </div>
                <div className="overflow-x-auto max-h-[540px] overflow-y-auto custom-scrollbar">
                  <table className="w-full text-right text-xs">
                    <thead className="sticky top-0 bg-slate-50 dark:bg-slate-800 font-black text-slate-600 dark:text-slate-300 border-b border-slate-200 dark:border-slate-700 z-10">
                      <tr>
                        <th className="p-2.5">کد ارجاع / بارکد</th>
                        <th className="p-2.5">کالا</th>
                        <th className="p-2.5">انبار</th>
                        <th className="p-2.5 text-center">وزن خالص</th>
                        <th className="p-2.5 text-center">وضعیت</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {pageItems.map(c => {
                        const isSel = trackedCarton?.id === c.id;
                        const whName = warehouses.find(w => w.id === c.warehouseId)?.name || 'انبار';
                        const isSold = c.status === 'SOLD' || c.status === 'REMITTED' || c.isSalesLocked;
                        return (
                          <tr
                            key={c.id}
                            onClick={() => setTrackedCarton(c)}
                            className={`cursor-pointer transition-colors ${
                              isSel
                                ? 'bg-teal-50 dark:bg-teal-950/40'
                                : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                            }`}
                          >
                            <td className="p-2.5 font-mono font-black text-teal-700 dark:text-teal-300 whitespace-nowrap">{c.referenceCode || c.serialNumber}</td>
                            <td className="p-2.5">
                              <div className="font-bold text-slate-800 dark:text-slate-100 truncate max-w-[180px]">{c.productName}</div>
                              <div className="text-[10px] font-mono text-slate-400">{c.productCode} · درجه {c.grade || 'A'}</div>
                            </td>
                            <td className="p-2.5 text-slate-600 dark:text-slate-300 truncate max-w-[120px]">{whName}</td>
                            <td className="p-2.5 text-center font-mono tabular-nums font-bold" dir="ltr">{Number(c.netWeightKg || 0).toLocaleString()} Kg</td>
                            <td className="p-2.5 text-center">
                              <span className={`px-2 py-0.5 rounded text-[10px] font-black ${
                                isSold
                                  ? 'bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300'
                                  : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
                              }`}>
                                {isSold ? 'خروج / فروش' : 'موجود'}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                      {pageItems.length === 0 && (
                        <tr>
                          <td colSpan={5} className="p-8 text-center text-slate-400 font-bold">
                            بارکد یا کد ارجاعی مطابق فیلتر انتخابی یافت نشد.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
                {totalPages > 1 && (
                  <div className="px-3.5 py-2 border-t border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-800/50 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
                    <span className="text-slate-600 dark:text-slate-300 font-bold">
                      صفحه {safePage} از {totalPages} ({filteredTrackingCartons.length.toLocaleString('fa-IR')} کارتن)
                    </span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={safePage <= 1}
                        onClick={() => setTrackingPage(1)}
                        className="min-h-[34px] px-2 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-bold disabled:opacity-40 cursor-pointer"
                      >
                        اول
                      </button>
                      <button
                        type="button"
                        disabled={safePage <= 1}
                        onClick={() => setTrackingPage(p => Math.max(1, p - 1))}
                        className="min-h-[34px] px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-bold disabled:opacity-40 cursor-pointer"
                      >
                        قبلی
                      </button>
                      <button
                        type="button"
                        disabled={safePage >= totalPages}
                        onClick={() => setTrackingPage(p => Math.min(totalPages, p + 1))}
                        className="min-h-[34px] px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-bold disabled:opacity-40 cursor-pointer"
                      >
                        بعدی
                      </button>
                      <button
                        type="button"
                        disabled={safePage >= totalPages}
                        onClick={() => setTrackingPage(totalPages)}
                        className="min-h-[34px] px-2 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-bold disabled:opacity-40 cursor-pointer"
                      >
                        آخر
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Selected Carton Passport & Full Movement Timeline */}
              <div className="xl:col-span-5 space-y-3">
                {trackedCarton ? (
                  <>
                    <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
                        <div className="min-w-0">
                          <h3 className="font-black text-sm text-slate-800 dark:text-slate-100 truncate">{trackedCarton.productName}</h3>
                          <div className="text-xs font-mono text-slate-500 mt-0.5">
                            کد ارجاع: <strong className="text-orange-600">{trackedCarton.referenceCode}</strong> · کد کالا: {trackedCarton.productCode}
                          </div>
                        </div>
                        <div className="text-xs font-black shrink-0">
                          {trackedCarton.isSalesLocked || trackedCarton.status === 'SOLD' ? (
                            <span className="text-rose-600 flex items-center gap-1">
                              <Lock size={14} />
                              خروج/فروش ({trackedCarton.lockedByDocNo || trackedCarton.productionVoucherNo || '—'})
                            </span>
                          ) : trackedCarton.status === 'IN_TRANSIT' ? (
                            <span className="text-amber-600">در حال انتقال بین انبار</span>
                          ) : trackedCarton.status === 'ADJUSTED_OUT' ? (
                            <span className="text-rose-600">کسرشده در اصلاح انبار</span>
                          ) : (
                            <span className="text-emerald-600">
                              موجود در «{warehouses.find(w => w.id === trackedCarton.warehouseId)?.name || 'انبار'}»
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs bg-slate-50 dark:bg-slate-800/40 p-3 rounded-lg font-mono tabular-nums">
                        <div>دوک/بوبین: <strong>{trackedCarton.conesCount || '—'}</strong></div>
                        <div>درجه: <strong>{trackedCarton.grade || 'A'}</strong></div>
                        <div>ناخالص: <strong>{trackedCarton.grossWeightKg} Kg</strong></div>
                        <div>خالص: <strong className="text-emerald-600">{trackedCarton.netWeightKg} Kg</strong></div>
                      </div>
                    </div>

                    <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-2.5">
                      <h4 className="font-black text-xs flex items-center gap-2 text-slate-700 dark:text-slate-200">
                        <Clock className="w-4 h-4 text-teal-600" />
                        تاریخچه کامل گردش بارکد ({(trackedCarton.history || []).length} رویداد)
                      </h4>
                      <div className="space-y-2 max-h-[340px] overflow-y-auto custom-scrollbar">
                        {(trackedCarton.history || []).map((ev, idx) => (
                          <div key={ev.id || idx} className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800 text-xs space-y-1">
                            <div className="flex items-center justify-between gap-2">
                              <strong className="font-black text-teal-700 dark:text-teal-300">{ev.title}</strong>
                              <span className="font-mono text-[11px] text-slate-500">{ev.dateJalali}</span>
                            </div>
                            <p className="text-slate-600 dark:text-slate-300">{ev.details}</p>
                            <div className="text-[10px] text-slate-400 font-mono">
                              مسئول: {ev.actor} {ev.docNo ? `| سند: ${ev.docNo}` : ''}
                            </div>
                          </div>
                        ))}
                        {(!trackedCarton.history || trackedCarton.history.length === 0) && (
                          <div className="text-xs text-slate-400 p-3 text-center">
                            ثبت اولیه در {trackedCarton.createdDateJalali || '—'} | سند: {trackedCarton.productionVoucherNo || '—'}
                          </div>
                        )}
                      </div>
                    </div>
                  </>
                ) : (
                  <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-8 text-center text-xs text-slate-400 font-bold">
                    یک بارکد یا کد ارجاع را از جدول انتخاب کنید یا در کادر بالا جستجو نمایید.
                  </div>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {/* --------------------------------------------------------------------------------- */}
      {/* 13. WH_STOCK_REPORT & WH_KARDEX (کاردکس ورود/خروج/مانده وزن + موجودی و نقطه سفارش) */}
      {/* --------------------------------------------------------------------------------- */}
      {(activeSubView === 'wh_stock_report' ||
        activeSubView === 'wh_kardex' ||
        activeSubView === 'wh_stocktaking' ||
        activeSubView === 'wh_cartable') && (
        <div className="flex-1 min-h-0 h-full block p-3 sm:p-4 pb-24 lg:pb-10 space-y-3.5 overflow-y-auto overflow-x-hidden overscroll-y-contain touch-pan-y custom-scrollbar">
          {renderSayanWarehouseLiveControls()}

          {/* Header & Multi-Filter Bar */}
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 bg-white dark:bg-slate-900 p-4 rounded-2xl border border-slate-200 dark:border-slate-800">
            <div>
              <h2 className="text-sm font-black text-slate-800 dark:text-slate-100 flex items-center gap-2">
                <BarChart3 className="w-5 h-5 text-teal-600" />
                {activeSubView === 'wh_kardex'
                  ? `کاردکس کالا و گردش بارکدها — سال مالی ${activeFyShamsi}`
                  : `گزارش موجودی انبار (اولویت وزن و کارتن) — سال مالی ${activeFyShamsi}`}
              </h2>
              <p className="text-xs text-slate-500 mt-1">
                {activeSubView === 'wh_kardex'
                  ? 'گردش بارکد کارتن‌ها، کد ارجاع/همبافت، تاریخ، ساعت، نام عملیات، وارده، صادره و مانده وزن لحظه‌ای'
                  : 'اولویت نمایش: ۱) وزن نهایی انبار (کیلوگرم) ۲) تعداد کارتن موجود — گروه مشخصات فنی (۰۰) از موجودی حذف شده است'}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <DebouncedSearchInput
                value={kardexSearch}
                onDebouncedChange={setKardexSearch}
                placeholder="جستجو بارکد، همبافت، سند، کالا..."
                className="w-48 sm:w-52 min-h-[40px] pr-7 pl-6 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
              />

              <select
                value={stockGradeFilter}
                onChange={e => {
                  const val = e.target.value as any;
                  startTransition(() => setStockGradeFilter(val));
                }}
                className="min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
              >
                <option value="ALL">همه درجه‌ها</option>
                <option value="A">درجه A</option>
                <option value="B">درجه B</option>
                <option value="C">درجه C</option>
              </select>

              {activeSubView === 'wh_kardex' && (
                <div className="flex items-center gap-1.5">
                  <select
                    value={kardexHambaftFilter}
                    onChange={e => {
                      const val = e.target.value;
                      startTransition(() => setKardexHambaftFilter(val));
                    }}
                    className="min-h-[40px] px-3 py-1.5 rounded-xl border border-indigo-200 dark:border-indigo-800 bg-indigo-50/60 dark:bg-indigo-950/40 text-indigo-900 dark:text-indigo-200 font-bold max-w-[230px]"
                    title="فیلتر و گزارش کاردکس بر اساس همبافت تولید"
                  >
                    <option value="ALL">
                      {availableHambaftOptions.length > 0
                        ? `همه همبافت‌های تولید (${availableHambaftOptions.length})`
                        : 'همبافت تولید (تعریف نشده)'}
                    </option>
                    {availableHambaftOptions.map(opt => (
                      <option key={opt.value} value={opt.value}>
                        همبافت: {opt.label}
                      </option>
                    ))}
                  </select>
                  {openSubViewTab && (
                    <button
                      type="button"
                      onClick={() => openSubViewTab('prd_hambaft')}
                      className="min-h-[40px] px-2.5 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-black whitespace-nowrap cursor-pointer"
                      title="تعریف و رهگیری همبافت‌ها در بخش تولید (چیپس ← POY ← پلی‌استر ← کش)"
                    >
                      + همبافت تولید
                    </button>
                  )}
                </div>
              )}

              <div className="min-w-[200px] sm:min-w-[240px]">
                <SearchableItemPicker
                  items={groupFilteredItemsForPicker}
                  value={kardexItemFilter}
                  onChange={val => {
                    pushWhNavSnapshot();
                    startTransition(() => {
                      setKardexItemFilter(val);
                      if (val !== kardexItemFilter) setKardexHambaftFilter('ALL');
                    });
                  }}
                  includeAllOption
                  allOptionLabel="همه کالاها"
                  warehouseId={stockWhFilter !== 'ALL' ? stockWhFilter : undefined}
                  showStockBadge
                  placeholder="انتخاب کالا..."
                />
              </div>

              <select
                value={stockWhFilter}
                onChange={e => {
                  const val = e.target.value;
                  startTransition(() => setStockWhFilter(val));
                }}
                className="min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
              >
                <option value="ALL">همه انبارها</option>
                {warehouses.map(w => (
                  <option key={w.id} value={w.id}>{w.code ? `${w.code} — ` : ''}{w.name}</option>
                ))}
              </select>

              {inventoryGroups.length > 0 && (
                <select
                  value={selectedCommodityGroupFilter}
                  onChange={e => handleSelectGroupNav(e.target.value)}
                  className="min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold max-w-[220px]"
                >
                  <option value="ALL">همه گروه‌ها و زیرگروه‌ها</option>
                  {inventoryGroups
                    .slice()
                    .sort((a, b) => String(a.code || '').localeCompare(String(b.code || '')))
                    .map(g => (
                      <option key={g.id} value={g.id}>
                        {g.parentId ? '↳ ' : ''}{g.code} — {g.name}
                      </option>
                    ))}
                </select>
              )}

              <button
                onClick={() => window.print()}
                className="min-h-[40px] px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-bold inline-flex items-center gap-1 cursor-pointer print:hidden"
              >
                <Printer size={14} />
                چاپ
              </button>

              <button
                onClick={() => {
                  if (activeSubView === 'wh_kardex' && (kardexItemFilter !== 'ALL' || kardexBrowseMode === 'ALL_LEDGER')) {
                    const selItCode = kardexItemFilter !== 'ALL' ? invItemByIdMap.get(kardexItemFilter)?.code || 'item' : 'all';
                    csvDownload(
                      `Kardex_${selItCode}_${selectedCompany?.id || 'erp'}_${activeFyShamsi}.csv`,
                      [
                        'کد بایگانی',
                        'شماره',
                        'تاریخ',
                        'ساعت',
                        'نام عملیات',
                        'نوع دوره',
                        'کد کالا',
                        'نام کالا',
                        'بارکد کارتن / همبافت',
                        'واحد',
                        'ضریب واحد',
                        'انبار/مسیر',
                        'مقدار ورود',
                        'مقدار خروج',
                        'مانده لحظه‌ای'
                      ],
                      kardexResult.rows.map(r => [
                        r.archiveCode,
                        r.docNo,
                        r.dateJalali,
                        r.timeExact || '00:00:00',
                        r.sayanOpTitle || r.txTitle,
                        r.periodType || 'جاری',
                        r.itemCode,
                        r.itemName,
                        [r.hambaft, ...(r.sampleRefCodes || [])].filter(Boolean).join(' | '),
                        r.unitName || 'کیلوگرم',
                        r.unitFactor || 1,
                        r.warehouseLabel,
                        r.inNetKg,
                        r.outNetKg,
                        r.runningBalanceKg
                      ])
                    );
                  } else {
                    const exportList = activeSubView === 'wh_kardex' ? kardexExplorerItemRows : stockSummaryRows;
                    csvDownload(
                      `StockReport_${selectedCompany?.id || 'erp'}_${activeFyShamsi}.csv`,
                      ['کد کالا', 'نام کالا', 'مانده وزن نهایی', 'کارتن موجود', 'واحد', 'گروه', 'درجه', 'اول دوره', 'وارده', 'صادره'],
                      exportList.map(r => [
                        r.item.code,
                        r.item.name,
                        r.inStockNetKg,
                        r.inStockCount,
                        r.item.unit || 'کیلوگرم',
                        r.item.groupName || '',
                        r.grade,
                        r.openingQty ?? 0,
                        r.inflowQty ?? r.inTransitKg,
                        r.outflowQty ?? r.soldNetKg
                      ])
                    );
                  }
                }}
                className="min-h-[40px] px-3 py-1.5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white font-bold inline-flex items-center gap-1 cursor-pointer print:hidden"
              >
                <Download size={14} />
                خروجی اکسل (CSV)
              </button>
            </div>
          </div>

          {/* Persistent Back-Step & Hierarchical Group Breadcrumb Bar (Desktop Web, Mobile Web & Android) */}
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs print:hidden">
            <div className="flex flex-wrap items-center gap-1.5 min-w-0">
              <button
                type="button"
                disabled={!canGoBackStep}
                onClick={handleGoBackStep}
                className="min-h-[40px] px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-teal-600 dark:hover:bg-teal-500 disabled:opacity-35 disabled:cursor-not-allowed text-white font-black inline-flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <ArrowRight size={14} />
                <span>بازگشت به مرحله قبل</span>
              </button>

              {activeSubView === 'wh_kardex' && openSubViewTab && (
                <button
                  type="button"
                  onClick={() => {
                    pushWhNavSnapshot();
                    openSubViewTab('wh_stock_report');
                  }}
                  className="min-h-[40px] px-3 py-1.5 rounded-xl bg-teal-50 hover:bg-teal-100 dark:bg-teal-950/50 dark:hover:bg-teal-900/50 border border-teal-200 dark:border-teal-800 text-teal-800 dark:text-teal-200 font-black inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                >
                  <Layers size={14} />
                  <span>گروه‌ها و موجودی انبار</span>
                </button>
              )}

              {activeSubView !== 'wh_kardex' && openSubViewTab && (
                <button
                  type="button"
                  onClick={() => {
                    pushWhNavSnapshot();
                    openSubViewTab('wh_kardex');
                  }}
                  className="min-h-[40px] px-3 py-1.5 rounded-xl bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-950/50 border border-indigo-200 dark:border-indigo-800 text-indigo-800 dark:text-indigo-200 font-black inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                >
                  <BookOpen size={14} />
                  <span>مشاهده کاردکس و گردش بارکدها</span>
                </button>
              )}

              {/* Clickable Breadcrumb Trail */}
              <div className="flex flex-wrap items-center gap-1 px-2 py-1 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/70">
                <button
                  type="button"
                  onClick={() => {
                    if (selectedCommodityGroupFilter !== 'ALL' || kardexItemFilter !== 'ALL') {
                      pushWhNavSnapshot();
                      setSelectedCommodityGroupFilter('ALL');
                      setKardexItemFilter('ALL');
                    }
                  }}
                  className={`min-h-[32px] px-2 py-1 rounded-lg inline-flex items-center gap-1 font-bold cursor-pointer ${
                    selectedCommodityGroupFilter === 'ALL' && kardexItemFilter === 'ALL'
                      ? 'bg-teal-600 text-white font-black'
                      : 'text-slate-700 dark:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-700'
                  }`}
                >
                  <Home size={13} />
                  <span>همه گروه‌ها</span>
                </button>
                {selectedGroupBreadcrumbPath.map((grp, idx) => {
                  const isLastGrp = idx === selectedGroupBreadcrumbPath.length - 1 && kardexItemFilter === 'ALL';
                  return (
                    <React.Fragment key={grp.id}>
                      <ChevronLeft size={13} className="text-slate-400 shrink-0" />
                      <button
                        type="button"
                        onClick={() => handleSelectGroupNav(grp.id)}
                        className={`min-h-[32px] px-2 py-1 rounded-lg font-bold cursor-pointer ${
                          isLastGrp
                            ? 'bg-teal-600 text-white font-black'
                            : 'text-slate-700 dark:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-700'
                        }`}
                      >
                        {grp.code} — {grp.name}
                      </button>
                    </React.Fragment>
                  );
                })}
                {kardexItemFilter !== 'ALL' && (() => {
                  const selIt = inventoryItems.find(it => it.id === kardexItemFilter);
                  return selIt ? (
                    <>
                      <ChevronLeft size={13} className="text-slate-400 shrink-0" />
                      <span className="min-h-[32px] px-2.5 py-1 rounded-lg bg-indigo-600 text-white font-black inline-flex items-center gap-1.5">
                        <span>{selIt.code} — {selIt.name}</span>
                        <button
                          type="button"
                          onClick={() => {
                            pushWhNavSnapshot();
                            setKardexItemFilter('ALL');
                          }}
                          className="p-0.5 rounded hover:bg-indigo-500 cursor-pointer"
                          title="حذف فیلتر کالا"
                        >
                          <X size={12} />
                        </button>
                      </span>
                    </>
                  ) : null;
                })()}
              </div>
            </div>

            {/* Weight-First & Carton-Second Live KPI Summary */}
            <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
              <div className="px-3 py-1.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200 font-black" dir="ltr">
                وزن موجود: {stockGrandTotals.totalWeightKg.toLocaleString()} Kg
              </div>
              <div className="px-3 py-1.5 rounded-xl bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800 text-sky-800 dark:text-sky-200 font-black">
                کارتن موجود: {stockGrandTotals.totalCartons.toLocaleString('fa-IR')} کارتن
              </div>
            </div>
          </div>

          {/* HIERARCHICAL COMMODITY GROUP & SUBGROUP TURNOVER TREE ("مرور گردش کالاها") */}
          {activeSubView !== 'wh_kardex' && commodityGroupTurnoverTree.length > 0 && (
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden">
              <div className="px-4 py-2.5 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 bg-slate-50/70 dark:bg-slate-800/40">
                <button
                  type="button"
                  onClick={() => setShowGroupTurnoverPanel(prev => !prev)}
                  className="text-xs font-black text-slate-800 dark:text-slate-100 flex items-center gap-2 cursor-pointer"
                >
                  <Layers size={15} className="text-teal-600" />
                  <span>مرور گردش گروه‌ها و زیرگروه‌های کالا — اولویت وزن و کارتن (سال مالی {activeFyShamsi})</span>
                  {showGroupTurnoverPanel ? <ChevronDown size={14} /> : <ChevronLeft size={14} />}
                </button>
                <div className="flex items-center gap-1.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => {
                      const next: Record<string, boolean> = {};
                      inventoryGroups.forEach(g => { next[g.id] = true; });
                      setExpandedTurnoverGroupIds(next);
                    }}
                    className="min-h-[34px] px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 font-bold cursor-pointer"
                  >
                    باز کردن زیرگروه‌ها
                  </button>
                  <button
                    type="button"
                    onClick={() => setExpandedTurnoverGroupIds({})}
                    className="min-h-[34px] px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 font-bold cursor-pointer"
                  >
                    جمع‌کردن
                  </button>
                </div>
              </div>

              {showGroupTurnoverPanel && (() => {
                const flatNodes: Array<{ node: GroupTurnoverNode; depth: number }> = [];
                const walk = (nodes: GroupTurnoverNode[], depth: number) => {
                  for (const n of nodes) {
                    flatNodes.push({ node: n, depth });
                    if (expandedTurnoverGroupIds[n.group.id] && n.children.length > 0) {
                      walk(n.children, depth + 1);
                    }
                  }
                };
                walk(commodityGroupTurnoverTree, 0);

                return (
                  <>
                    {/* Mobile & Android Expandable Group Cards (Weight #1, Cartons #2) */}
                    <div className="md:hidden divide-y divide-slate-100 dark:divide-slate-800">
                      {flatNodes.map(({ node, depth }) => {
                        const isExp = Boolean(expandedTurnoverGroupIds[node.group.id]);
                        const isSel = selectedCommodityGroupFilter === node.group.id;
                        return (
                          <div
                            key={node.group.id}
                            onClick={() => handleSelectGroupNav(isSel ? 'ALL' : node.group.id)}
                            className={`p-3 space-y-1.5 text-xs cursor-pointer ${
                              isSel ? 'bg-teal-50 dark:bg-teal-950/40' : ''
                            }`}
                            style={{ paddingRight: `${12 + depth * 16}px` }}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-1.5 min-w-0">
                                {node.children.length > 0 && (
                                  <button
                                    type="button"
                                    onClick={e => {
                                      e.stopPropagation();
                                      setExpandedTurnoverGroupIds(prev => ({
                                        ...prev,
                                        [node.group.id]: !prev[node.group.id]
                                      }));
                                    }}
                                    className="p-2 rounded-lg bg-slate-100 dark:bg-slate-800"
                                  >
                                    {isExp ? <ChevronDown size={13} /> : <ChevronLeft size={13} />}
                                  </button>
                                )}
                                <span className="font-mono font-black text-teal-600 shrink-0">{node.group.code}</span>
                                <span className="font-black text-slate-800 dark:text-slate-100 truncate">{node.group.name}</span>
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0">
                                <span className="font-mono font-black text-emerald-600" dir="ltr">
                                  {node.stockQty.toLocaleString()} {node.primaryUnit}
                                </span>
                                <span className="px-1.5 py-0.5 rounded-md bg-sky-50 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300 font-mono text-[10px] font-black">
                                  {node.cartonsCount.toLocaleString('fa-IR')} کارتن
                                </span>
                              </div>
                            </div>
                            <div className="flex flex-wrap items-center gap-3 text-[10px] font-mono text-slate-500">
                              <span>اول دوره: {node.openingQty.toLocaleString()}</span>
                              <span className="text-emerald-600">وارده: +{node.inflowQty.toLocaleString()}</span>
                              <span className="text-rose-600">صادره: -{node.outflowQty.toLocaleString()}</span>
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {/* Desktop Group Turnover Tree Table (Weight #1, Cartons #2) */}
                    <div className="hidden md:block overflow-x-auto max-h-[340px] overflow-y-auto custom-scrollbar">
                      <table className="w-full text-right text-xs">
                        <thead className="sticky top-0 bg-slate-50 dark:bg-slate-800 font-black text-slate-600 dark:text-slate-300 border-b border-slate-200 dark:border-slate-700 z-10">
                          <tr>
                            <th className="p-2.5">کد و عنوان گروه / زیرگروه</th>
                            <th className="p-2.5 text-center font-black text-emerald-700 dark:text-emerald-300">موجودی نهایی (وزن)</th>
                            <th className="p-2.5 text-center font-black text-sky-700 dark:text-sky-300">تعداد کارتن موجود</th>
                            <th className="p-2.5 text-center">اول دوره</th>
                            <th className="p-2.5 text-center text-emerald-600">وارده طی دوره</th>
                            <th className="p-2.5 text-center text-rose-600">صادره طی دوره</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                          {flatNodes.map(({ node, depth }) => {
                            const isExp = Boolean(expandedTurnoverGroupIds[node.group.id]);
                            const isSel = selectedCommodityGroupFilter === node.group.id;
                            const weightTone =
                              node.stockQty < -0.0001
                                ? 'text-rose-600 dark:text-rose-400'
                                : node.stockQty > 0.0001
                                ? 'text-emerald-700 dark:text-emerald-300'
                                : 'text-slate-500';
                            return (
                              <tr
                                key={node.group.id}
                                onClick={() => handleSelectGroupNav(isSel ? 'ALL' : node.group.id)}
                                className={`cursor-pointer transition-colors ${
                                  isSel ? 'bg-teal-50 dark:bg-teal-950/40' : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/40'
                                }`}
                              >
                                <td className="p-2.5">
                                  <div className="flex items-center gap-1.5" style={{ paddingRight: `${depth * 20}px` }}>
                                    {node.children.length > 0 ? (
                                      <button
                                        type="button"
                                        onClick={e => {
                                          e.stopPropagation();
                                          setExpandedTurnoverGroupIds(prev => ({
                                            ...prev,
                                            [node.group.id]: !prev[node.group.id]
                                          }));
                                        }}
                                        className="p-1 rounded hover:bg-slate-200 dark:hover:bg-slate-700"
                                      >
                                        {isExp ? <ChevronDown size={13} /> : <ChevronLeft size={13} />}
                                      </button>
                                    ) : (
                                      <span className="w-5 inline-block" />
                                    )}
                                    <Folder size={14} className={depth === 0 ? 'text-amber-500' : 'text-teal-500'} />
                                    <span className="font-mono font-black text-teal-600">{node.group.code}</span>
                                    <span className="font-bold text-slate-800 dark:text-slate-100">{node.group.name}</span>
                                  </div>
                                </td>
                                <td className={`p-2.5 text-center font-mono tabular-nums font-black ${weightTone}`} dir="ltr">
                                  {node.stockQty.toLocaleString()} {node.primaryUnit}
                                </td>
                                <td className="p-2.5 text-center font-mono tabular-nums font-black text-sky-700 dark:text-sky-300">
                                  {node.cartonsCount.toLocaleString('fa-IR')} کارتن
                                </td>
                                <td className="p-2.5 text-center font-mono tabular-nums" dir="ltr">{node.openingQty.toLocaleString()}</td>
                                <td className="p-2.5 text-center font-mono tabular-nums text-emerald-600 font-bold" dir="ltr">+{node.inflowQty.toLocaleString()}</td>
                                <td className="p-2.5 text-center font-mono tabular-nums text-rose-600 font-bold" dir="ltr">-{node.outflowQty.toLocaleString()}</td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </>
                );
              })()}
            </div>
          )}

          {/* Low stock alerts */}
          {lowStockWarehouses.length > 0 && (
            <div className="p-3 rounded-2xl bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-800 text-xs font-bold text-amber-900 dark:text-amber-200 flex items-center gap-2 flex-wrap">
              <AlertTriangle size={16} className="text-amber-600 shrink-0" />
              <span>هشدار نقطه سفارش انبار:</span>
              {lowStockWarehouses.map(al => (
                <span key={al.warehouse.id} className="font-mono">
                  {al.warehouse.name} ({al.currentKg} Kg / حداقل {al.minKg} Kg)
                </span>
              ))}
            </div>
          )}

          {/* KARDEX HUB: STANDARD FAST EXPLORER (GROUP TREE / FLAT ITEM LIST) -> DEDICATED PER-ITEM / PER-HAMBAFT KARDEX */}
          {activeSubView === 'wh_kardex' && (() => {
            const isItemSelected = kardexItemFilter !== 'ALL';
            const isHambaftSelected = kardexHambaftFilter !== 'ALL';
            const selectedKardexItem = isItemSelected ? invItemByIdMap.get(kardexItemFilter) || null : null;
            const showLedgerMode = isItemSelected || isHambaftSelected || kardexBrowseMode === 'ALL_LEDGER';

            // -----------------------------------------------------------------
            // STAGE A: FAST EXPLORER (GROUP TREE DRILLDOWN OR FLAT ITEM LIST)
            // -----------------------------------------------------------------
            if (!showLedgerMode) {
              const EXPLORER_PAGE_SIZE = isCompactMobile ? 25 : 50;
              const totalExplorerPages = Math.max(1, Math.ceil(kardexExplorerItemRows.length / EXPLORER_PAGE_SIZE));
              const safeExplorerPage = Math.min(stockPage, totalExplorerPages);
              const pagedExplorerItems = kardexExplorerItemRows.slice(
                (safeExplorerPage - 1) * EXPLORER_PAGE_SIZE,
                safeExplorerPage * EXPLORER_PAGE_SIZE
              );

              const groupSearchTokens = tokenizeFaSearch(kardexGroupSearch);
              const flatTreeNodes: Array<{ node: GroupTurnoverNode; depth: number }> = [];
              const walkTree = (nodes: GroupTurnoverNode[], depth: number) => {
                for (let i = 0; i < nodes.length; i++) {
                  const n = nodes[i];
                  if (groupSearchTokens.length > 0) {
                    const hay = normalizeFaSearch(`${n.group.code || ''} ${n.group.name || ''}`);
                    const selfMatch = groupSearchTokens.every(tok => hay.includes(tok));
                    if (selfMatch) flatTreeNodes.push({ node: n, depth });
                    if (n.children.length > 0) walkTree(n.children, depth + 1);
                  } else {
                    flatTreeNodes.push({ node: n, depth });
                    if (expandedTurnoverGroupIds[n.group.id] && n.children.length > 0) {
                      walkTree(n.children, depth + 1);
                    }
                  }
                }
              };
              walkTree(commodityGroupTurnoverTree, 0);

              const renderExplorerItemsList = () => (
                <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden">
                  <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 bg-slate-50/80 dark:bg-slate-800/50">
                    <div className="flex items-center gap-2 min-w-0">
                      <Package size={15} className="text-teal-600 shrink-0" />
                      <span className="text-xs font-black text-slate-800 dark:text-slate-100 truncate">
                        {selectedCommodityGroupFilter === 'ALL'
                          ? 'انتخاب کالا برای مشاهده کاردکس دقیق'
                          : `کالاهای گروه ${selectedGroupBreadcrumbPath[selectedGroupBreadcrumbPath.length - 1]?.name || ''}`}
                      </span>
                      <span className="px-2 py-0.5 rounded-lg bg-teal-50 dark:bg-teal-950/50 text-teal-700 dark:text-teal-300 font-mono text-[11px] font-black shrink-0">
                        {kardexExplorerItemRows.length.toLocaleString('fa-IR')} کالا
                      </span>
                    </div>
                    {totalExplorerPages > 1 && (
                      <div className="flex items-center gap-1 text-[11px] font-mono">
                        <button
                          type="button"
                          disabled={safeExplorerPage <= 1}
                          onClick={() => setStockPage(p => Math.max(1, p - 1))}
                          className="min-h-[34px] px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-bold disabled:opacity-40 cursor-pointer"
                        >
                          قبلی
                        </button>
                        <span className="px-1.5 font-black text-slate-700 dark:text-slate-200">
                          {safeExplorerPage} / {totalExplorerPages}
                        </span>
                        <button
                          type="button"
                          disabled={safeExplorerPage >= totalExplorerPages}
                          onClick={() => setStockPage(p => Math.min(totalExplorerPages, p + 1))}
                          className="min-h-[34px] px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-bold disabled:opacity-40 cursor-pointer"
                        >
                          بعدی
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Mobile & Android Touch Cards */}
                  <div className="md:hidden divide-y divide-slate-100 dark:divide-slate-800">
                    {pagedExplorerItems.map(row => {
                      const unitLbl = row.item.unit || 'کیلوگرم';
                      const stockTone =
                        row.inStockNetKg < -0.0001
                          ? 'text-rose-600 dark:text-rose-400'
                          : row.inStockNetKg > 0.0001
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-slate-500';
                      return (
                        <button
                          key={row.key}
                          type="button"
                          onClick={() => handleDrillToItemKardex(row.item.id, row.grade)}
                          className="w-full text-right p-3.5 space-y-1.5 text-xs active:bg-teal-50 dark:active:bg-teal-950/30 [content-visibility:auto] [contain-intrinsic-size:84px] cursor-pointer"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="font-black text-slate-800 dark:text-slate-100 truncate">{row.item.name}</div>
                              <div className="text-[11px] font-mono text-slate-500 mt-0.5 flex flex-wrap items-center gap-1.5">
                                <span className="text-teal-700 dark:text-teal-300 font-bold">{row.item.code}</span>
                                <span>·</span>
                                <span className="truncate max-w-[150px]">{row.item.groupName || 'عمومی'}</span>
                              </div>
                            </div>
                            <div className="text-left shrink-0 space-y-0.5">
                              <div className={`font-mono font-black ${stockTone}`} dir="ltr">
                                {row.inStockNetKg.toLocaleString()} {unitLbl}
                              </div>
                              {row.inStockCount > 0 && (
                                <div className="text-[10px] font-mono font-bold text-sky-600 dark:text-sky-400">
                                  {row.inStockCount.toLocaleString('fa-IR')} کارتن
                                </div>
                              )}
                            </div>
                          </div>
                          <div className="flex items-center justify-between gap-2 pt-1 text-[10px] font-mono text-slate-500">
                            <div className="flex items-center gap-2.5 flex-wrap">
                              {row.inflowQty !== undefined && (
                                <span className="text-emerald-600">وارده: +{row.inflowQty.toLocaleString()}</span>
                              )}
                              {row.outflowQty !== undefined && (
                                <span className="text-rose-600">صادره: -{row.outflowQty.toLocaleString()}</span>
                              )}
                              {(row.docCount || 0) > 0 && (
                                <span className="text-slate-500">{(row.docCount || 0).toLocaleString('fa-IR')} سند</span>
                              )}
                            </div>
                            <span className="px-2 py-0.5 rounded-lg bg-teal-600 text-white font-bold">
                              مشاهده کاردکس ←
                            </span>
                          </div>
                        </button>
                      );
                    })}
                    {pagedExplorerItems.length === 0 && (
                      <div className="p-8 text-center text-xs font-bold text-slate-400">
                        کالایی با این فیلتر یافت نشد.
                      </div>
                    )}
                  </div>

                  {/* Desktop Clean Table */}
                  <div className="hidden md:block overflow-x-auto">
                    <table className="w-full text-right text-xs">
                      <thead className="bg-slate-50 dark:bg-slate-800/80 font-black text-slate-600 dark:text-slate-300 border-b border-slate-200 dark:border-slate-700">
                        <tr>
                          <th className="p-2.5 whitespace-nowrap">کد کالا</th>
                          <th className="p-2.5">نام کالا و گروه</th>
                          <th className="p-2.5 text-center text-emerald-700 dark:text-emerald-300 whitespace-nowrap">مانده نهایی</th>
                          <th className="p-2.5 text-center text-sky-700 dark:text-sky-300 whitespace-nowrap">کارتن موجود</th>
                          <th className="p-2.5 text-center whitespace-nowrap">وارده</th>
                          <th className="p-2.5 text-center whitespace-nowrap">صادره</th>
                          <th className="p-2.5 text-center whitespace-nowrap">تعداد اسناد</th>
                          <th className="p-2.5 text-center whitespace-nowrap">عملیات</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {pagedExplorerItems.map(row => {
                          const unitLbl = row.item.unit || 'کیلوگرم';
                          const stockTone =
                            row.inStockNetKg < -0.0001
                              ? 'text-rose-600 dark:text-rose-400'
                              : row.inStockNetKg > 0.0001
                              ? 'text-emerald-700 dark:text-emerald-300'
                              : 'text-slate-500';
                          return (
                            <tr
                              key={row.key}
                              onClick={() => handleDrillToItemKardex(row.item.id, row.grade)}
                              className="hover:bg-teal-50/50 dark:hover:bg-teal-950/25 cursor-pointer transition-colors group"
                            >
                              <td className="p-2.5 font-mono font-black text-teal-700 dark:text-teal-300 whitespace-nowrap">
                                {row.item.code}
                              </td>
                              <td className="p-2.5 min-w-[200px]">
                                <div className="font-bold text-slate-800 dark:text-slate-100">{row.item.name}</div>
                                <div className="text-[10px] text-slate-400 flex items-center gap-1.5">
                                  <span>{row.item.groupName || 'عمومی'}</span>
                                  <span>·</span>
                                  <span>{gradeLabelText(row.grade)}</span>
                                </div>
                              </td>
                              <td className={`p-2.5 text-center font-mono tabular-nums font-black whitespace-nowrap ${stockTone}`} dir="ltr">
                                {row.inStockNetKg.toLocaleString()} {unitLbl}
                              </td>
                              <td className="p-2.5 text-center font-mono tabular-nums font-bold text-sky-700 dark:text-sky-300 whitespace-nowrap">
                                {row.inStockCount > 0 ? `${row.inStockCount.toLocaleString('fa-IR')} کارتن` : '—'}
                              </td>
                              <td className="p-2.5 text-center font-mono tabular-nums text-emerald-600 whitespace-nowrap" dir="ltr">
                                {row.inflowQty !== undefined && row.inflowQty !== 0 ? `+${row.inflowQty.toLocaleString()}` : '—'}
                              </td>
                              <td className="p-2.5 text-center font-mono tabular-nums text-rose-600 whitespace-nowrap" dir="ltr">
                                {row.outflowQty !== undefined && row.outflowQty !== 0 ? `-${row.outflowQty.toLocaleString()}` : '—'}
                              </td>
                              <td className="p-2.5 text-center font-mono tabular-nums text-slate-500 whitespace-nowrap">
                                {(row.docCount || 0) > 0 ? `${(row.docCount || 0).toLocaleString('fa-IR')} سند` : '—'}
                              </td>
                              <td className="p-2.5 text-center whitespace-nowrap">
                                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-teal-50 group-hover:bg-teal-600 text-teal-700 group-hover:text-white dark:bg-teal-950/50 dark:text-teal-300 dark:group-hover:bg-teal-600 dark:group-hover:text-white font-black text-[11px] transition-colors">
                                  <BookOpen size={12} />
                                  <span>کاردکس</span>
                                </span>
                              </td>
                            </tr>
                          );
                        })}
                        {pagedExplorerItems.length === 0 && (
                          <tr>
                            <td colSpan={8} className="p-8 text-center text-slate-400 font-bold">
                              کالایی با این فیلتر یافت نشد.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>

                  {totalExplorerPages > 1 && (
                    <div className="px-4 py-2.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="text-slate-500 font-bold">
                        نمایش {((safeExplorerPage - 1) * EXPLORER_PAGE_SIZE + 1).toLocaleString('fa-IR')} تا{' '}
                        {Math.min(safeExplorerPage * EXPLORER_PAGE_SIZE, kardexExplorerItemRows.length).toLocaleString('fa-IR')} از{' '}
                        {kardexExplorerItemRows.length.toLocaleString('fa-IR')} کالا
                      </span>
                      <div className="flex items-center gap-1.5 font-mono text-[11px]">
                        <button
                          type="button"
                          disabled={safeExplorerPage <= 1}
                          onClick={() => setStockPage(1)}
                          className="min-h-[34px] px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-bold disabled:opacity-40 cursor-pointer"
                        >
                          اول
                        </button>
                        <button
                          type="button"
                          disabled={safeExplorerPage <= 1}
                          onClick={() => setStockPage(p => Math.max(1, p - 1))}
                          className="min-h-[34px] px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-bold disabled:opacity-40 cursor-pointer"
                        >
                          قبلی
                        </button>
                        <span className="px-2 font-black">{safeExplorerPage} / {totalExplorerPages}</span>
                        <button
                          type="button"
                          disabled={safeExplorerPage >= totalExplorerPages}
                          onClick={() => setStockPage(p => Math.min(totalExplorerPages, p + 1))}
                          className="min-h-[34px] px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-bold disabled:opacity-40 cursor-pointer"
                        >
                          بعدی
                        </button>
                        <button
                          type="button"
                          disabled={safeExplorerPage >= totalExplorerPages}
                          onClick={() => setStockPage(totalExplorerPages)}
                          className="min-h-[34px] px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-bold disabled:opacity-40 cursor-pointer"
                        >
                          آخر
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );

              return (
                <div className="space-y-3.5">
                  {/* Clean Standard Mode Switcher + Active Filter Toggle */}
                  <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                    <div className="flex flex-wrap items-center gap-1.5 bg-slate-100 dark:bg-slate-800/80 p-1 rounded-xl">
                      <button
                        type="button"
                        onClick={() => setKardexBrowseMode('TREE')}
                        className={`min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs font-black inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                          kardexBrowseMode === 'TREE'
                            ? 'bg-teal-600 text-white shadow-xs'
                            : 'text-slate-600 dark:text-slate-300 hover:bg-white/60 dark:hover:bg-slate-700/60'
                        }`}
                      >
                        <Layers size={14} />
                        <span>مرور درختی گروه‌ها</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setKardexBrowseMode('LIST')}
                        className={`min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs font-black inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                          kardexBrowseMode === 'LIST'
                            ? 'bg-teal-600 text-white shadow-xs'
                            : 'text-slate-600 dark:text-slate-300 hover:bg-white/60 dark:hover:bg-slate-700/60'
                        }`}
                      >
                        <List size={14} />
                        <span>لیست کلی کالاها</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setKardexBrowseMode('ALL_LEDGER')}
                        className={`min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors text-slate-600 dark:text-slate-300 hover:bg-white/60 dark:hover:bg-slate-700/60`}
                      >
                        <FileText size={14} />
                        <span>ریز کل اسناد انبار</span>
                      </button>
                    </div>

                    <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-700 dark:text-slate-200 cursor-pointer select-none px-2 py-1 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-800/60">
                      <input
                        type="checkbox"
                        checked={kardexOnlyActiveItems}
                        onChange={e => {
                          setKardexOnlyActiveItems(e.target.checked);
                          setStockPage(1);
                        }}
                        className="w-4 h-4 accent-teal-600 rounded cursor-pointer"
                      />
                      <span>فقط کالاهای دارای موجودی یا گردش ({stockGrandTotals.activeItemsCount.toLocaleString('fa-IR')})</span>
                    </label>
                  </div>

                  {/* Instant Barcode Quick-Jump Matches when typing a barcode in search */}
                  {barcodeQuickMatches.length > 0 && (
                    <div className="bg-orange-50/80 dark:bg-orange-950/30 border border-orange-200 dark:border-orange-800 rounded-2xl p-3 space-y-2">
                      <div className="text-xs font-black text-orange-800 dark:text-orange-200 flex items-center gap-1.5">
                        <Hash size={14} />
                        <span>بارکد / همبافت منطبق با جستجوی شما یافت شد (پرش سریع به کاردکس کالا یا رهگیری بارکد):</span>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {barcodeQuickMatches.map(({ carton, item }) => (
                          <div
                            key={carton.id}
                            className="bg-white dark:bg-slate-900 border border-orange-200 dark:border-orange-800 rounded-xl px-3 py-2 text-xs flex flex-wrap items-center gap-2"
                          >
                            <span className="font-mono font-black text-orange-700 dark:text-orange-300">
                              {carton.referenceCode || carton.serialNumber}
                            </span>
                            <span className="text-slate-600 dark:text-slate-300 font-bold truncate max-w-[180px]">
                              {item?.name || carton.productName}
                            </span>
                            <span className="font-mono text-emerald-700 dark:text-emerald-300 font-black" dir="ltr">
                              {Number(carton.netWeightKg || 0).toLocaleString()} Kg
                            </span>
                            {item && (
                              <button
                                type="button"
                                onClick={() => handleDrillToItemKardex(item.id)}
                                className="px-2 py-1 rounded-lg bg-teal-600 hover:bg-teal-500 text-white font-black text-[11px] cursor-pointer"
                              >
                                کاردکس کالا
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                setTrackedCarton(carton);
                                openSubViewTab?.('wh_tracking');
                              }}
                              className="px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-bold text-[11px] cursor-pointer"
                            >
                              رهگیری
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Instant Scope KPI Strip */}
                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
                    <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-3">
                      <div className="text-[11px] text-slate-500 font-bold">کالاهای فعال در این نما</div>
                      <div className="font-mono tabular-nums font-black text-base text-slate-800 dark:text-slate-100 mt-1">
                        {stockGrandTotals.activeItemsCount.toLocaleString('fa-IR')}
                        <span className="text-[11px] text-slate-400 font-normal mr-1">
                          از {stockSummaryRows.length.toLocaleString('fa-IR')}
                        </span>
                      </div>
                    </div>
                    <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-3">
                      <div className="text-[11px] text-emerald-700 dark:text-emerald-300 font-bold">جمع وارده طی دوره</div>
                      <div className="font-mono tabular-nums font-black text-base text-emerald-600 mt-1" dir="ltr">
                        +{stockGrandTotals.totalInflowKg.toLocaleString()} Kg
                      </div>
                    </div>
                    <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-3">
                      <div className="text-[11px] text-rose-700 dark:text-rose-300 font-bold">جمع صادره طی دوره</div>
                      <div className="font-mono tabular-nums font-black text-base text-rose-600 mt-1" dir="ltr">
                        -{stockGrandTotals.totalOutflowKg.toLocaleString()} Kg
                      </div>
                    </div>
                    <div className="bg-slate-900 text-white rounded-xl p-3">
                      <div className="text-[11px] text-emerald-300 font-black">موجودی نهایی این سطح</div>
                      <div className="font-mono tabular-nums font-black text-base text-emerald-300 mt-1" dir="ltr">
                        {stockGrandTotals.totalWeightKg.toLocaleString()} Kg
                      </div>
                      <div className="text-[10px] text-slate-300 font-mono">
                        {stockGrandTotals.totalCartons.toLocaleString('fa-IR')} کارتن موجود
                      </div>
                    </div>
                  </div>

                  {/* MODE 1: HIERARCHICAL GROUP TREE + DRILLDOWN MASTER-DETAIL */}
                  {kardexBrowseMode === 'TREE' ? (
                    <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5 items-start">
                      {/* Right Column: Interactive Group & Subgroup Tree (Desktop Sidebar / Mobile Collapsible) */}
                      {commodityGroupTurnoverTree.length > 0 && (
                        <div className="lg:col-span-4 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden">
                          <div className="p-3 border-b border-slate-100 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-800/50 space-y-2">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-black text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                                <FolderOpen size={15} className="text-amber-500" />
                                <span>درخت گروه‌ها و زیرگروه‌ها</span>
                              </span>
                              <div className="flex items-center gap-1 text-[10px]">
                                <button
                                  type="button"
                                  onClick={() => {
                                    const next: Record<string, boolean> = {};
                                    inventoryGroups.forEach(g => {
                                      next[g.id] = true;
                                    });
                                    setExpandedTurnoverGroupIds(next);
                                  }}
                                  className="px-2 py-1 rounded-lg bg-slate-200/70 dark:bg-slate-700 font-bold cursor-pointer"
                                >
                                  باز همه
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setExpandedTurnoverGroupIds({})}
                                  className="px-2 py-1 rounded-lg bg-slate-200/70 dark:bg-slate-700 font-bold cursor-pointer"
                                >
                                  بستن
                                </button>
                              </div>
                            </div>
                            <DebouncedSearchInput
                              value={kardexGroupSearch}
                              onDebouncedChange={setKardexGroupSearch}
                              placeholder="جستجوی نام یا کد گروه..."
                              className="w-full min-h-[34px] pr-7 pl-7 py-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-bold focus:outline-none focus:border-teal-500"
                            />
                          </div>

                          <div className="max-h-[460px] lg:max-h-[600px] overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/80 custom-scrollbar">
                            <button
                              type="button"
                              onClick={() => handleSelectGroupNav('ALL')}
                              className={`w-full text-right px-3 py-2.5 flex items-center justify-between gap-2 text-xs cursor-pointer transition-colors ${
                                selectedCommodityGroupFilter === 'ALL'
                                  ? 'bg-teal-50 dark:bg-teal-950/50 text-teal-800 dark:text-teal-200 font-black'
                                  : 'hover:bg-slate-50 dark:hover:bg-slate-800/50 text-slate-700 dark:text-slate-200 font-bold'
                              }`}
                            >
                              <span className="flex items-center gap-1.5">
                                <Home size={14} className="text-teal-600" />
                                <span>همه گروه‌های کالا</span>
                              </span>
                              <span className="text-[11px] font-mono text-slate-500">
                                {inventoryItems.length.toLocaleString('fa-IR')} کالا
                              </span>
                            </button>

                            {flatTreeNodes.map(({ node, depth }) => {
                              const isExp = Boolean(expandedTurnoverGroupIds[node.group.id]);
                              const isSel = selectedCommodityGroupFilter === node.group.id;
                              return (
                                <div
                                  key={node.group.id}
                                  onClick={() => handleSelectGroupNav(node.group.id)}
                                  className={`px-2.5 py-2 flex items-center justify-between gap-2 text-xs cursor-pointer transition-colors ${
                                    isSel
                                      ? 'bg-teal-50 dark:bg-teal-950/50 text-teal-800 dark:text-teal-200 font-black'
                                      : 'hover:bg-slate-50 dark:hover:bg-slate-800/50 text-slate-700 dark:text-slate-200'
                                  }`}
                                  style={{ paddingRight: `${10 + depth * 16}px` }}
                                >
                                  <div className="flex items-center gap-1.5 min-w-0 flex-1">
                                    {node.children.length > 0 ? (
                                      <button
                                        type="button"
                                        onClick={e => {
                                          e.stopPropagation();
                                          setExpandedTurnoverGroupIds(prev => ({
                                            ...prev,
                                            [node.group.id]: !prev[node.group.id]
                                          }));
                                        }}
                                        className="p-1 rounded-md hover:bg-slate-200 dark:hover:bg-slate-700 shrink-0"
                                      >
                                        {isExp ? <ChevronDown size={13} /> : <ChevronLeft size={13} />}
                                      </button>
                                    ) : (
                                      <span className="w-5 shrink-0" />
                                    )}
                                    <Folder
                                      size={14}
                                      className={`shrink-0 ${depth === 0 ? 'text-amber-500' : 'text-teal-500'}`}
                                    />
                                    <span className="font-mono text-[11px] font-black text-teal-600 shrink-0">
                                      {node.group.code}
                                    </span>
                                    <span className="font-bold truncate">{node.group.name}</span>
                                  </div>
                                  <div className="text-left shrink-0">
                                    <div
                                      className={`font-mono text-[11px] font-black ${
                                        node.stockQty > 0.0001
                                          ? 'text-emerald-700 dark:text-emerald-300'
                                          : 'text-slate-400'
                                      }`}
                                      dir="ltr"
                                    >
                                      {node.stockQty.toLocaleString()}
                                    </div>
                                    <div className="text-[9px] font-mono text-slate-400">
                                      {node.itemsCount.toLocaleString('fa-IR')} کالا
                                    </div>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {/* Left Column: Direct Subgroup Drilldown Cards + Items List */}
                      <div
                        className={`${
                          commodityGroupTurnoverTree.length > 0 ? 'lg:col-span-8' : 'lg:col-span-12'
                        } space-y-3.5 min-w-0`}
                      >
                        {currentDrilldownSubgroupNodes.length > 0 && !deferredKardexSearch.trim() && (
                          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-3 space-y-2.5">
                            <div className="flex items-center justify-between gap-2 text-xs">
                              <span className="font-black text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                                <Folder size={14} className="text-amber-500" />
                                <span>
                                  {selectedCommodityGroupFilter === 'ALL'
                                    ? 'گروه‌های اصلی کالا (برای رفتن به زیرمجموعه کلیک کنید)'
                                    : 'زیرگروه‌های این دسته (ورود مرحله‌ای به زیرمجموعه)'}
                                </span>
                              </span>
                              <span className="text-[11px] font-mono text-slate-500">
                                {currentDrilldownSubgroupNodes.length.toLocaleString('fa-IR')} گروه
                              </span>
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-2">
                              {currentDrilldownSubgroupNodes.slice(0, 12).map(sub => (
                                <button
                                  key={sub.group.id}
                                  type="button"
                                  onClick={() => handleSelectGroupNav(sub.group.id)}
                                  className="text-right p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 hover:border-teal-400 hover:bg-teal-50/40 dark:hover:bg-teal-950/30 transition-colors cursor-pointer space-y-1"
                                >
                                  <div className="flex items-center justify-between gap-1.5">
                                    <div className="flex items-center gap-1.5 min-w-0">
                                      <Folder size={14} className="text-amber-500 shrink-0" />
                                      <span className="font-mono text-[11px] font-black text-teal-600 shrink-0">
                                        {sub.group.code}
                                      </span>
                                      <span className="text-xs font-black text-slate-800 dark:text-slate-100 truncate">
                                        {sub.group.name}
                                      </span>
                                    </div>
                                    <ChevronLeft size={14} className="text-slate-400 shrink-0" />
                                  </div>
                                  <div className="flex items-center justify-between gap-2 text-[10px] font-mono">
                                    <span className="text-slate-500">
                                      {sub.itemsCount.toLocaleString('fa-IR')} کالا
                                      {sub.children.length > 0 ? ` · ${sub.children.length} زیرگروه` : ''}
                                    </span>
                                    <span className="font-black text-emerald-700 dark:text-emerald-300" dir="ltr">
                                      {sub.stockQty.toLocaleString()} {sub.primaryUnit}
                                    </span>
                                  </div>
                                </button>
                              ))}
                            </div>
                          </div>
                        )}

                        {renderExplorerItemsList()}
                      </div>
                    </div>
                  ) : (
                    /* MODE 2: FLAT FULL SEARCHABLE ITEM LIST */
                    renderExplorerItemsList()
                  )}
                </div>
              );
            }

            // -----------------------------------------------------------------
            // STAGE B: DEDICATED PER-ITEM KARDEX (OR EXPLICIT ALL_LEDGER MODE)
            // -----------------------------------------------------------------
            const directionFilteredRows =
              kardexDirectionFilter === 'ALL'
                ? kardexResult.rows
                : kardexDirectionFilter === 'OPENING'
                ? kardexResult.rows.filter(r => r.isOpening)
                : kardexResult.rows.filter(r => !r.isOpening && r.direction === kardexDirectionFilter);

            const KARDEX_PAGE_SIZE = isCompactMobile ? 35 : 100;
            const totalKardexPages = Math.max(1, Math.ceil(directionFilteredRows.length / KARDEX_PAGE_SIZE));
            const safeKardexPage = Math.min(kardexPage, totalKardexPages);
            const pagedKardexRows = directionFilteredRows.slice(
              (safeKardexPage - 1) * KARDEX_PAGE_SIZE,
              safeKardexPage * KARDEX_PAGE_SIZE
            );

            const CARTON_PAGE_SIZE = isCompactMobile ? 25 : 50;
            const totalCartonPages = Math.max(1, Math.ceil(kardexScopedCartons.length / CARTON_PAGE_SIZE));
            const safeCartonPage = Math.min(kardexCartonPage, totalCartonPages);
            const pagedCartons = kardexScopedCartons.slice(
              (safeCartonPage - 1) * CARTON_PAGE_SIZE,
              safeCartonPage * CARTON_PAGE_SIZE
            );
            const inStockScopedCartons = kardexScopedCartons.filter(
              c => c.status === 'IN_STOCK' || c.status === 'RETURNED' || !c.status
            );
            const inStockScopedKg = Number(
              inStockScopedCartons.reduce((s, c) => s + Number(c.netWeightKg || 0), 0).toFixed(2)
            );
            const outScopedCartons = kardexScopedCartons.filter(c => c.status === 'SOLD' || c.status === 'REMITTED');
            const hambaftBreakdownRows = kardexResult.hambaftBreakdown || [];

            return (
            <div className="space-y-3.5">
              {isLoadingRemoteKardex && (
                <div className="flex items-center gap-2 px-3.5 py-2.5 rounded-xl bg-teal-50 dark:bg-teal-950/40 border border-teal-200 dark:border-teal-800 text-xs font-bold text-teal-800 dark:text-teal-200">
                  <RefreshCw size={14} className="animate-spin shrink-0" />
                  <span>در حال دریافت ریز کامل کاردکس، همبافت‌ها و بارکد کارتن‌ها از سرور...</span>
                </div>
              )}
              {/* Item Identity Header Card (or All-Ledger return banner) */}
              {isItemSelected && selectedKardexItem ? (
                <div className="bg-gradient-to-l from-teal-50 via-white to-white dark:from-teal-950/40 dark:via-slate-900 dark:to-slate-900 rounded-2xl border border-teal-200 dark:border-teal-800/80 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-start gap-3 min-w-0">
                    <button
                      type="button"
                      onClick={() => {
                        pushWhNavSnapshot();
                        setKardexItemFilter('ALL');
                      }}
                      className="min-h-[40px] px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white text-xs font-black inline-flex items-center gap-1.5 shrink-0 cursor-pointer print:hidden"
                    >
                      <ArrowRight size={14} />
                      <span>لیست کالاها</span>
                    </button>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="px-2 py-0.5 rounded-lg bg-teal-600 text-white font-mono text-xs font-black">
                          {selectedKardexItem.code}
                        </span>
                        <h3 className="text-sm sm:text-base font-black text-slate-900 dark:text-white truncate">
                          {selectedKardexItem.name}
                        </h3>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500 mt-1">
                        <span>گروه: <strong className="text-slate-700 dark:text-slate-200">{selectedKardexItem.groupName || 'عمومی'}</strong></span>
                        <span>·</span>
                        <span>واحد: <strong className="text-slate-700 dark:text-slate-200">{selectedKardexItem.unit || 'کیلوگرم'}</strong></span>
                        {(selectedKardexItem.referenceCode || selectedKardexItem.barcode) && (
                          <>
                            <span>·</span>
                            <span className="font-mono text-orange-600 dark:text-orange-400 font-bold">
                              بارکد: {selectedKardexItem.referenceCode || selectedKardexItem.barcode}
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0 text-xs print:hidden">
                    <button
                      type="button"
                      onClick={() => setKardexDetailTab('LEDGER')}
                      className={`min-h-[38px] px-3 py-1.5 rounded-xl font-black cursor-pointer transition-colors ${
                        kardexDetailTab === 'LEDGER'
                          ? 'bg-teal-600 text-white'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      کاردکس ({kardexResult.rows.length.toLocaleString('fa-IR')})
                    </button>
                    <button
                      type="button"
                      onClick={() => setKardexDetailTab('CARTONS')}
                      className={`min-h-[38px] px-3 py-1.5 rounded-xl font-black cursor-pointer transition-colors ${
                        kardexDetailTab === 'CARTONS'
                          ? 'bg-orange-600 text-white'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      بارکد کارتن‌ها ({kardexScopedCartons.length.toLocaleString('fa-IR')})
                    </button>
                  </div>
                </div>
              ) : isHambaftSelected ? (
                <div className="bg-gradient-to-l from-indigo-50 via-white to-white dark:from-indigo-950/40 dark:via-slate-900 dark:to-slate-900 rounded-2xl border border-indigo-200 dark:border-indigo-800/80 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-start gap-3 min-w-0">
                    <button
                      type="button"
                      onClick={() => startTransition(() => setKardexHambaftFilter('ALL'))}
                      className="min-h-[40px] px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-indigo-600 dark:hover:bg-indigo-500 text-white text-xs font-black inline-flex items-center gap-1.5 shrink-0 cursor-pointer print:hidden"
                    >
                      <ArrowRight size={14} />
                      <span>بازگشت</span>
                    </button>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="px-2 py-0.5 rounded-lg bg-indigo-600 text-white font-mono text-xs font-black">
                          همبافت: {kardexHambaftFilter}
                        </span>
                        {stockGradeFilter !== 'ALL' && (
                          <span className="px-2 py-0.5 rounded-lg bg-amber-100 dark:bg-amber-900/50 text-amber-800 dark:text-amber-200 text-xs font-black">
                            {gradeLabelText(stockGradeFilter)}
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-500 mt-1 font-bold">
                        گزارش اختصاصی تعداد کارتن، ریز کاردکس و جمع وزن بر اساس همبافت انتخاب‌شده
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0 text-xs print:hidden">
                    <button
                      type="button"
                      onClick={() => setKardexDetailTab('LEDGER')}
                      className={`min-h-[38px] px-3 py-1.5 rounded-xl font-black cursor-pointer ${
                        kardexDetailTab === 'LEDGER'
                          ? 'bg-teal-600 text-white'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      ریز کاردکس ({kardexResult.rows.length.toLocaleString('fa-IR')})
                    </button>
                    <button
                      type="button"
                      onClick={() => setKardexDetailTab('CARTONS')}
                      className={`min-h-[38px] px-3 py-1.5 rounded-xl font-black cursor-pointer ${
                        kardexDetailTab === 'CARTONS'
                          ? 'bg-orange-600 text-white'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      بارکد کارتن‌ها ({kardexScopedCartons.length.toLocaleString('fa-IR')})
                    </button>
                  </div>
                </div>
              ) : (
                <div className="bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 rounded-2xl p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="text-amber-900 dark:text-amber-200 font-bold">
                    در حال نمایش ریز کل اسناد انبار (همه کالاها با هم). برای مشاهده کاردکس دقیق و سریع هر کالا یا همبافت، از فیلتر همبافت یا لیست کالاها استفاده کنید.
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => setKardexBrowseMode('TREE')}
                      className="min-h-[36px] px-3 py-1.5 rounded-xl bg-teal-600 hover:bg-teal-500 text-white font-black cursor-pointer"
                    >
                      مرور درختی گروه‌ها
                    </button>
                    <button
                      type="button"
                      onClick={() => setKardexBrowseMode('LIST')}
                      className="min-h-[36px] px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-black cursor-pointer"
                    >
                      لیست کلی کالاها
                    </button>
                  </div>
                </div>
              )}

              {/* Production Hambaft Genealogy Strip when a registered Production Hambaft is active */}
              {activeSelectedHambaftTrace && (
                <div className="bg-indigo-50/70 dark:bg-indigo-950/30 border border-indigo-200 dark:border-indigo-800 rounded-2xl px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-black text-indigo-900 dark:text-indigo-200">زنجیره رهگیری همبافت:</span>
                    {activeSelectedHambaftTrace.chainUp.map(anc => {
                      const st = ERP_HAMBAFT_STAGE_META.find(s => s.id === anc.stage)?.shortLabel || anc.stage;
                      return (
                        <React.Fragment key={anc.id}>
                          <button
                            type="button"
                            onClick={() => startTransition(() => setKardexHambaftFilter(anc.code))}
                            className="font-mono font-bold text-slate-700 dark:text-slate-200 hover:underline cursor-pointer"
                          >
                            {st}: {anc.code}
                          </button>
                          <span className="text-slate-400">←</span>
                        </React.Fragment>
                      );
                    })}
                    <span className="font-mono font-black text-indigo-700 dark:text-indigo-300">
                      {(ERP_HAMBAFT_STAGE_META.find(s => s.id === activeSelectedHambaftTrace.current.stage)?.shortLabel ||
                        activeSelectedHambaftTrace.current.stage)}
                      : {activeSelectedHambaftTrace.current.code}
                    </span>
                    {activeSelectedHambaftTrace.chainDown.map(desc => {
                      const st = ERP_HAMBAFT_STAGE_META.find(s => s.id === desc.stage)?.shortLabel || desc.stage;
                      return (
                        <React.Fragment key={desc.id}>
                          <span className="text-slate-400">→</span>
                          <button
                            type="button"
                            onClick={() => startTransition(() => setKardexHambaftFilter(desc.code))}
                            className="font-mono font-bold text-emerald-700 dark:text-emerald-300 hover:underline cursor-pointer"
                          >
                            {st}: {desc.code}
                          </button>
                        </React.Fragment>
                      );
                    })}
                  </div>
                  {openSubViewTab && (
                    <button
                      type="button"
                      onClick={() => openSubViewTab('prd_hambaft')}
                      className="text-[11px] font-black text-indigo-700 dark:text-indigo-300 hover:underline cursor-pointer shrink-0"
                    >
                      مشاهده کامل در مدیریت همبافت‌ها ←
                    </button>
                  )}
                </div>
              )}

              {/* Hambaft & Grade Filter / Breakdown Report Bar */}
              {(hambaftBreakdownRows.length > 0 || isHambaftSelected) && (
                <div className="bg-white dark:bg-slate-900 rounded-2xl border border-indigo-200/80 dark:border-indigo-900/60 overflow-hidden">
                  <div className="px-3.5 py-2.5 bg-indigo-50/70 dark:bg-indigo-950/30 border-b border-indigo-100 dark:border-indigo-900/50 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      <Layers size={15} className="text-indigo-600 dark:text-indigo-400 shrink-0" />
                      <span className="font-black text-indigo-950 dark:text-indigo-100">
                        تفکیک و گزارش کاردکس بر اساس همبافت تولید و درجه
                      </span>
                      <span className="px-2 py-0.5 rounded-lg bg-white dark:bg-slate-900 border border-indigo-200 dark:border-indigo-800 font-mono text-[11px] font-black text-indigo-700 dark:text-indigo-300">
                        {hambaftBreakdownRows.length.toLocaleString('fa-IR')} همبافت
                      </span>
                      {isHambaftSelected && (
                        <button
                          type="button"
                          onClick={() => startTransition(() => setKardexHambaftFilter('ALL'))}
                          className="px-2 py-0.5 rounded-lg bg-rose-600 text-white text-[11px] font-black inline-flex items-center gap-1 cursor-pointer"
                        >
                          <X size={12} />
                          حذف فیلتر همبافت ({kardexHambaftFilter})
                        </button>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 print:hidden">
                      {(['ALL', 'A', 'B', 'C'] as const).map(gr => (
                        <button
                          key={gr}
                          type="button"
                          onClick={() => startTransition(() => setStockGradeFilter(gr))}
                          className={`px-2 py-1 rounded-lg text-[11px] font-black cursor-pointer ${
                            stockGradeFilter === gr
                              ? 'bg-indigo-600 text-white'
                              : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          {gr === 'ALL' ? 'همه درجات' : `درجه ${gr}`}
                        </button>
                      ))}
                      {hambaftBreakdownRows.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setShowHambaftBreakdownPanel(v => !v)}
                          className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-indigo-200 dark:border-indigo-800 text-indigo-700 dark:text-indigo-300 text-[11px] font-black cursor-pointer"
                        >
                          {showHambaftBreakdownPanel ? 'بستن جدول همبافت' : 'نمایش جدول همبافت'}
                        </button>
                      )}
                    </div>
                  </div>
                  {showHambaftBreakdownPanel && hambaftBreakdownRows.length > 0 && (
                    <div className="max-h-56 overflow-y-auto overflow-x-auto custom-scrollbar">
                      <table className="w-full text-right text-xs">
                        <thead className="bg-slate-50 dark:bg-slate-800/70 text-[11px] font-black text-slate-600 dark:text-slate-300 sticky top-0">
                          <tr>
                            <th className="p-2">همبافت / لات</th>
                            <th className="p-2 text-center">درجه</th>
                            <th className="p-2 text-center">تعداد گردش</th>
                            <th className="p-2 text-center">تعداد کارتن مانده</th>
                            <th className="p-2 text-center">جمع وارده</th>
                            <th className="p-2 text-center">جمع صادره</th>
                            <th className="p-2 text-center">جمع وزن مانده</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                          {hambaftBreakdownRows.slice(0, isCompactMobile ? 30 : 80).map(hb => {
                            const isSelectedRow =
                              isHambaftSelected &&
                              normalizeHambaftKey(kardexHambaftFilter) === hb.normKey;
                            return (
                              <tr
                                key={hb.normKey}
                                onClick={() =>
                                  startTransition(() =>
                                    setKardexHambaftFilter(isSelectedRow ? 'ALL' : hb.hambaft)
                                  )
                                }
                                className={`cursor-pointer [content-visibility:auto] [contain-intrinsic-size:40px] ${
                                  isSelectedRow
                                    ? 'bg-indigo-100/80 dark:bg-indigo-950/60 font-black'
                                    : 'hover:bg-indigo-50/50 dark:hover:bg-indigo-950/20'
                                }`}
                              >
                                <td className="p-2 font-mono font-black text-indigo-700 dark:text-indigo-300 whitespace-nowrap">
                                  {hb.hambaft}
                                </td>
                                <td className="p-2 text-center font-mono text-[11px]">
                                  {hb.grades.length > 0 ? hb.grades.join('، ') : '—'}
                                </td>
                                <td className="p-2 text-center font-mono tabular-nums text-slate-500">
                                  {hb.movementsCount.toLocaleString('fa-IR')}
                                </td>
                                <td className="p-2 text-center font-mono tabular-nums font-black text-sky-700 dark:text-sky-300" dir="ltr">
                                  {hb.balanceCartons.toLocaleString()} کارتن
                                </td>
                                <td className="p-2 text-center font-mono tabular-nums text-emerald-600" dir="ltr">
                                  +{(hb.openingKg + hb.inKg).toLocaleString()}
                                </td>
                                <td className="p-2 text-center font-mono tabular-nums text-rose-600" dir="ltr">
                                  -{hb.outKg.toLocaleString()}
                                </td>
                                <td className="p-2 text-center font-mono tabular-nums font-black text-slate-900 dark:text-white" dir="ltr">
                                  {hb.balanceKg.toLocaleString()} {selectedKardexItem?.unit || 'Kg'}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-3">
                  <div className="text-[11px] text-slate-500 font-bold">موجودی اول دوره</div>
                  <div className="font-mono tabular-nums font-black text-base text-slate-800 dark:text-slate-100 mt-1" dir="ltr">
                    {kardexResult.openingKg.toLocaleString()} {selectedKardexItem?.unit || 'Kg'}
                  </div>
                  <div className="text-[11px] text-slate-400 font-mono">{kardexResult.openingCartons} کارتن</div>
                </div>
                <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-3">
                  <div className="text-[11px] text-emerald-700 dark:text-emerald-300 font-bold">جمع کل وارده طی دوره</div>
                  <div className="font-mono tabular-nums font-black text-base text-emerald-600 mt-1" dir="ltr">
                    +{kardexResult.totalInKg.toLocaleString()} {selectedKardexItem?.unit || 'Kg'}
                  </div>
                  <div className="text-[11px] text-slate-400 font-mono">+{kardexResult.totalInCartons} کارتن</div>
                </div>
                <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-3">
                  <div className="text-[11px] text-rose-700 dark:text-rose-300 font-bold">جمع کل صادره طی دوره</div>
                  <div className="font-mono tabular-nums font-black text-base text-rose-600 mt-1" dir="ltr">
                    -{kardexResult.totalOutKg.toLocaleString()} {selectedKardexItem?.unit || 'Kg'}
                  </div>
                  <div className="text-[11px] text-slate-400 font-mono">-{kardexResult.totalOutCartons} کارتن</div>
                </div>
                <div className="bg-slate-900 text-white rounded-xl p-3">
                  <div className="text-[11px] text-emerald-300 font-black">مانده وزن نهایی و کارتن</div>
                  <div className="font-mono tabular-nums font-black text-lg text-emerald-300 mt-1" dir="ltr">
                    {kardexResult.finalBalanceKg.toLocaleString()} {selectedKardexItem?.unit || 'Kg'}
                  </div>
                  <div className="text-[11px] text-slate-300 font-mono">
                    {kardexResult.finalBalanceCartons} کارتن · {kardexScopedCartons.length.toLocaleString('fa-IR')} بارکد ثبت‌شده
                  </div>
                </div>
              </div>

              {((!isItemSelected && !isHambaftSelected) || kardexDetailTab === 'LEDGER') && (
              <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
                <div className="px-4 py-2.5 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 bg-slate-50/70 dark:bg-slate-800/40">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-black text-slate-700 dark:text-slate-200">
                      ریز کاردکس کالا و گردش بارکدها (وارده، صادره، سریال کارتن و مانده لحظه‌ای وزن)
                    </span>
                    <div className="flex items-center gap-1 text-[11px] print:hidden">
                      {(
                        [
                          { id: 'ALL', label: 'همه' },
                          { id: 'OPENING', label: 'اول دوره' },
                          { id: 'IN', label: 'وارده (+)' },
                          { id: 'OUT', label: 'صادره (-)' }
                        ] as const
                      ).map(tab => (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => {
                            setKardexDirectionFilter(tab.id);
                            setKardexPage(1);
                          }}
                          className={`px-2 py-1 rounded-lg font-bold cursor-pointer transition-colors ${
                            kardexDirectionFilter === tab.id
                              ? 'bg-teal-600 text-white'
                              : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          {tab.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 text-[11px] font-mono">
                    <span className="text-slate-500 font-bold">{directionFilteredRows.length.toLocaleString('fa-IR')} ردیف</span>
                    {totalKardexPages > 1 && (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={safeKardexPage <= 1}
                          onClick={() => setKardexPage(p => Math.max(1, p - 1))}
                          className="min-h-[34px] px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 disabled:opacity-40 cursor-pointer"
                        >
                          قبلی
                        </button>
                        <span className="font-bold">{safeKardexPage} / {totalKardexPages}</span>
                        <button
                          type="button"
                          disabled={safeKardexPage >= totalKardexPages}
                          onClick={() => setKardexPage(p => Math.min(totalKardexPages, p + 1))}
                          className="min-h-[34px] px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 disabled:opacity-40 cursor-pointer"
                        >
                          بعدی
                        </button>
                      </div>
                    )}
                  </div>
                </div>
                {/* Mobile & Android Card View for Kardex Movements */}
                <div className="md:hidden divide-y divide-slate-100 dark:divide-slate-800">
                  {pagedKardexRows.map((mv, idx) => (
                    <div key={mv.id} className="p-3.5 space-y-2 text-xs [content-visibility:auto] [contain-intrinsic-size:112px]">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-[10px] font-mono text-slate-400">#{(safeKardexPage - 1) * KARDEX_PAGE_SIZE + idx + 1}</span>
                            <span className="font-mono font-black text-teal-600">{mv.docNo}</span>
                            <span className="text-[10px] font-mono text-slate-400">بایگانی: {mv.archiveCode}</span>
                            <span className="font-mono text-[11px] text-slate-500">{mv.dateJalali} {mv.timeExact || ''}</span>
                          </div>
                          {!isItemSelected && (
                            <div className="font-black text-slate-800 dark:text-slate-100 mt-0.5 truncate">{mv.itemName}</div>
                          )}
                          <div className="text-[10px] font-mono text-slate-500">
                            {mv.itemCode} · {mv.unitName || 'کیلوگرم'} · {mv.periodType || 'جاری'}
                          </div>
                        </div>
                        <div className="text-left shrink-0">
                          <span className="block text-[10px] text-slate-400">مانده وزن</span>
                          <strong className="font-mono tabular-nums font-black text-slate-900 dark:text-white" dir="ltr">
                            {mv.runningBalanceKg.toLocaleString()} Kg
                          </strong>
                        </div>
                      </div>
                      <div className="flex items-center justify-between gap-2 text-[11px] bg-slate-50 dark:bg-slate-800/50 rounded-xl px-2.5 py-2">
                        <div className="min-w-0 truncate">
                          <div className="font-bold text-slate-700 dark:text-slate-200 truncate">{mv.sayanOpTitle || mv.txTitle}</div>
                          <div className="text-[10px] text-slate-500 truncate">{mv.warehouseLabel}</div>
                        </div>
                        <div className="shrink-0 font-mono tabular-nums font-black" dir="ltr">
                          {mv.direction === 'IN' ? (
                            <span className="text-emerald-600">
                              +{mv.inNetKg.toLocaleString()} Kg{mv.inCartons > 0 ? ` (${mv.inCartons} کارتن)` : ''}
                            </span>
                          ) : mv.direction === 'OUT' ? (
                            <span className="text-rose-600">
                              -{mv.outNetKg.toLocaleString()} Kg{mv.outCartons > 0 ? ` (${mv.outCartons} کارتن)` : ''}
                            </span>
                          ) : (
                            <span className="text-slate-500">موقت / انتقال</span>
                          )}
                        </div>
                      </div>
                      {(mv.hambaft || (mv.sampleRefCodes && mv.sampleRefCodes.length > 0)) && (
                        <div className="flex flex-wrap items-center gap-2 pt-0.5 text-[11px]">
                          {mv.sampleRefCodes && mv.sampleRefCodes.length > 0 && (
                            <span className="inline-flex items-center gap-1 font-mono text-slate-600 dark:text-slate-300">
                              <span className="text-[10px] font-sans font-bold text-slate-400">بارکد:</span>
                              <span className="font-bold text-orange-700 dark:text-orange-300">
                                {mv.sampleRefCodes.slice(0, 2).join('، ')}
                              </span>
                              {mv.sampleRefCodes.length > 2 && (
                                <span className="text-[10px] text-slate-400">+{mv.sampleRefCodes.length - 2}</span>
                              )}
                            </span>
                          )}
                          {mv.hambaft && (
                            <span className="inline-flex items-center gap-1 font-mono font-black text-indigo-700 dark:text-indigo-300">
                              <span className="text-[10px] font-sans font-bold text-indigo-500">همبافت تولید:</span>
                              <span>{mv.hambaft}</span>
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  ))}
                  {directionFilteredRows.length === 0 && (
                    <div className="p-8 text-center space-y-2.5">
                      <div className="text-slate-500 font-bold text-xs">
                        گردشی برای این کالا در سال مالی {activeFyShamsi} با فیلتر فعلی ثبت نشده است.
                      </div>
                    </div>
                  )}
                  {directionFilteredRows.length > 0 && (
                    <div className="p-3.5 bg-slate-900 text-white text-xs space-y-1">
                      <div className="font-black">جمع کل گردش و مانده نهایی ({directionFilteredRows.length.toLocaleString('fa-IR')} ردیف)</div>
                      <div className="flex items-center justify-between font-mono tabular-nums text-[11px]" dir="ltr">
                        <span className="text-emerald-300">+{(kardexResult.openingKg + kardexResult.totalInKg).toLocaleString()}</span>
                        <span className="text-rose-300">-{kardexResult.totalOutKg.toLocaleString()}</span>
                        <strong className="text-emerald-300">{kardexResult.finalBalanceKg.toLocaleString()}</strong>
                      </div>
                    </div>
                  )}
                </div>

                {/* Desktop Table View for Kardex */}
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-right text-xs">
                    <thead className="bg-slate-50 dark:bg-slate-800/60 font-black text-slate-600 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                      <tr>
                        <th className="p-2.5">#</th>
                        <th className="p-2.5">بایگانی / شماره</th>
                        <th className="p-2.5">تاریخ و ساعت</th>
                        <th className="p-2.5">نام عملیات / دوره</th>
                        {!isItemSelected && <th className="p-2.5">کالا</th>}
                        <th className="p-2.5">بارکد کارتن / همبافت</th>
                        <th className="p-2.5">انبار / مسیر</th>
                        <th className="p-2.5 text-center bg-emerald-50/60 dark:bg-emerald-950/20 text-emerald-700 dark:text-emerald-300">
                          ورود (وزن / کارتن)
                        </th>
                        <th className="p-2.5 text-center bg-rose-50/60 dark:bg-rose-950/20 text-rose-700 dark:text-rose-300">
                          خروج (وزن / کارتن)
                        </th>
                        <th className="p-2.5 text-center bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-white font-black">
                          مانده لحظه‌ای
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {pagedKardexRows.map((mv, idx) => (
                        <tr key={mv.id} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/30">
                          <td className="p-2.5 font-mono text-slate-400">{(safeKardexPage - 1) * KARDEX_PAGE_SIZE + idx + 1}</td>
                          <td className="p-2.5 font-mono whitespace-nowrap">
                            <div className="font-bold text-teal-600">{mv.docNo}</div>
                            <div className="text-[10px] text-slate-400">بایگانی: {mv.archiveCode}</div>
                          </td>
                          <td className="p-2.5 font-mono whitespace-nowrap">
                            <div className="font-bold">{mv.dateJalali}</div>
                            <div className="text-[10px] text-slate-400">{mv.timeExact || '00:00:00'}</div>
                          </td>
                          <td className="p-2.5">
                            <div className="font-bold">{mv.sayanOpTitle || mv.txTitle}</div>
                            <div className="text-[10px] text-slate-400">
                              {mv.sayanOpCode ? `کد ${mv.sayanOpCode} · ` : ''}{mv.periodType || 'جاری'}
                            </div>
                          </td>
                          {!isItemSelected && (
                            <td className="p-2.5">
                              <div className="font-bold">{mv.itemName}</div>
                              <div className="text-[10px] text-slate-400 font-mono">{mv.itemCode} · {gradeLabelText(mv.grade)}</div>
                            </td>
                          )}
                          <td className="p-2.5 max-w-[220px]">
                            <div className="flex flex-wrap items-center gap-1">
                              {(mv.sampleRefCodes || []).slice(0, 2).map(bc => (
                                <span
                                  key={bc}
                                  className="px-1.5 py-0.5 rounded bg-orange-50 dark:bg-orange-950/50 border border-orange-200 dark:border-orange-800 text-[10px] font-mono font-bold text-orange-700 dark:text-orange-300"
                                >
                                  {bc}
                                </span>
                              ))}
                              {mv.sampleRefCodes && mv.sampleRefCodes.length > 2 && (
                                <span className="text-[10px] font-mono text-slate-500">+{mv.sampleRefCodes.length - 2}</span>
                              )}
                              {mv.hambaft && (
                                <span className="px-1.5 py-0.5 rounded bg-indigo-50 dark:bg-indigo-950/50 text-[10px] font-mono text-indigo-700 dark:text-indigo-300">
                                  {mv.hambaft}
                                </span>
                              )}
                              {!mv.hambaft && (!mv.sampleRefCodes || mv.sampleRefCodes.length === 0) && (
                                <span className="text-slate-400 font-mono">—</span>
                              )}
                            </div>
                          </td>
                          <td className="p-2.5 text-slate-600 dark:text-slate-300 max-w-[180px] truncate">{mv.warehouseLabel}</td>
                          <td className="p-2.5 text-center font-mono tabular-nums font-black text-emerald-600 bg-emerald-50/30 dark:bg-emerald-950/10" dir="ltr">
                            {mv.direction === 'IN' ? `+${mv.inNetKg.toLocaleString()}${mv.inCartons > 0 ? ` (${mv.inCartons})` : ''}` : '—'}
                          </td>
                          <td className="p-2.5 text-center font-mono tabular-nums font-black text-rose-600 bg-rose-50/30 dark:bg-rose-950/10" dir="ltr">
                            {mv.direction === 'OUT' ? `-${mv.outNetKg.toLocaleString()}${mv.outCartons > 0 ? ` (${mv.outCartons})` : ''}` : '—'}
                          </td>
                          <td className="p-2.5 text-center font-mono tabular-nums font-black text-slate-900 dark:text-white bg-slate-50 dark:bg-slate-800/40" dir="ltr">
                            {mv.runningBalanceKg.toLocaleString()}{mv.runningBalanceCartons > 0 ? ` (${mv.runningBalanceCartons})` : ''}
                          </td>
                        </tr>
                      ))}
                      {directionFilteredRows.length === 0 && (
                        <tr>
                          <td colSpan={isItemSelected ? 9 : 10} className="p-8 text-center">
                            <div className="space-y-2.5">
                              <div className="text-slate-500 font-bold">
                                گردشی در سال مالی {activeFyShamsi} برای این کالا/فیلتر ثبت نشده است.
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </tbody>
                    {directionFilteredRows.length > 0 && (
                      <tfoot className="bg-slate-900 text-white font-black text-xs">
                        <tr>
                          <td colSpan={isItemSelected ? 6 : 7} className="p-3 text-right">
                            جمع کل گردش و مانده نهایی ({directionFilteredRows.length.toLocaleString('fa-IR')} ردیف)
                          </td>
                          <td className="p-3 text-center font-mono tabular-nums text-emerald-300" dir="ltr">
                            +{(kardexResult.openingKg + kardexResult.totalInKg).toLocaleString()}
                          </td>
                          <td className="p-3 text-center font-mono tabular-nums text-rose-300" dir="ltr">
                            -{kardexResult.totalOutKg.toLocaleString()}
                          </td>
                          <td className="p-3 text-center font-mono tabular-nums text-sm text-emerald-300" dir="ltr">
                            {kardexResult.finalBalanceKg.toLocaleString()}
                          </td>
                        </tr>
                      </tfoot>
                    )}
                  </table>
                </div>
                {totalKardexPages > 1 && (
                  <div className="px-4 py-2.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-800/50 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="text-slate-600 dark:text-slate-300 font-bold">
                      نمایش {((safeKardexPage - 1) * KARDEX_PAGE_SIZE + 1).toLocaleString('fa-IR')} تا {Math.min(safeKardexPage * KARDEX_PAGE_SIZE, directionFilteredRows.length).toLocaleString('fa-IR')} از {directionFilteredRows.length.toLocaleString('fa-IR')} ردیف کاردکس
                    </span>
                    <div className="flex items-center gap-1.5 font-mono text-[11px]">
                      <button
                        type="button"
                        disabled={safeKardexPage <= 1}
                        onClick={() => setKardexPage(1)}
                        className="min-h-[34px] px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-bold disabled:opacity-40 cursor-pointer"
                      >
                        اول
                      </button>
                      <button
                        type="button"
                        disabled={safeKardexPage <= 1}
                        onClick={() => setKardexPage(p => Math.max(1, p - 1))}
                        className="min-h-[34px] px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-bold disabled:opacity-40 cursor-pointer"
                      >
                        صفحه قبل
                      </button>
                      <span className="px-2 font-black text-slate-700 dark:text-slate-200">{safeKardexPage} / {totalKardexPages}</span>
                      <button
                        type="button"
                        disabled={safeKardexPage >= totalKardexPages}
                        onClick={() => setKardexPage(p => Math.min(totalKardexPages, p + 1))}
                        className="min-h-[34px] px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-bold disabled:opacity-40 cursor-pointer"
                      >
                        صفحه بعد
                      </button>
                      <button
                        type="button"
                        disabled={safeKardexPage >= totalKardexPages}
                        onClick={() => setKardexPage(totalKardexPages)}
                        className="min-h-[34px] px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-bold disabled:opacity-40 cursor-pointer"
                      >
                        آخر
                      </button>
                    </div>
                  </div>
                )}
              </div>
              )}

              {/* BARCODED CARTONS LIVE REGISTER FOR KARDEX ("گردش بارکدهای کارتن") */}
              {(((isItemSelected || isHambaftSelected) && kardexDetailTab === 'CARTONS') || (!isItemSelected && !isHambaftSelected && kardexScopedCartons.length > 0)) && (
                <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden">
                  <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 bg-orange-50/70 dark:bg-orange-950/20">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-black text-slate-800 dark:text-slate-100">
                        لیست بارکدهای کارتن ({kardexScopedCartons.length.toLocaleString('fa-IR')} کارتن)
                      </span>
                      <span className="px-2 py-0.5 rounded-lg bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-200 font-mono font-bold text-[11px]">
                        موجود: {inStockScopedCartons.length.toLocaleString('fa-IR')} کارتن ({inStockScopedKg.toLocaleString()} Kg)
                      </span>
                      <span className="px-2 py-0.5 rounded-lg bg-rose-100 dark:bg-rose-950/60 text-rose-800 dark:text-rose-200 font-mono font-bold text-[11px]">
                        خارج‌شده/فروش: {outScopedCartons.length.toLocaleString('fa-IR')} کارتن
                      </span>
                    </div>
                    {totalCartonPages > 1 && (
                      <div className="flex items-center gap-1 text-[11px] font-mono">
                        <button
                          type="button"
                          disabled={safeCartonPage <= 1}
                          onClick={() => setKardexCartonPage(p => Math.max(1, p - 1))}
                          className="min-h-[34px] px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-bold disabled:opacity-40 cursor-pointer"
                        >
                          قبلی
                        </button>
                        <span className="px-1.5 font-black">{safeCartonPage} / {totalCartonPages}</span>
                        <button
                          type="button"
                          disabled={safeCartonPage >= totalCartonPages}
                          onClick={() => setKardexCartonPage(p => Math.min(totalCartonPages, p + 1))}
                          className="min-h-[34px] px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-bold disabled:opacity-40 cursor-pointer"
                        >
                          بعدی
                        </button>
                      </div>
                    )}
                  </div>

                  {kardexScopedCartons.length === 0 ? (
                    <div className="p-8 text-center text-xs font-bold text-slate-400">
                      بارکد کارتنی برای این کالا ثبت نشده است.
                    </div>
                  ) : (
                    <>
                  {/* Mobile & Android Cards for Barcodes */}
                  <div className="md:hidden divide-y divide-slate-100 dark:divide-slate-800">
                    {pagedCartons.map(c => {
                      const whName = (c.warehouseId && warehouseNameById.get(c.warehouseId)) || 'انبار';
                      const isOut = c.status === 'SOLD' || c.status === 'REMITTED' || c.isSalesLocked;
                      return (
                        <div
                          key={c.id}
                          onClick={() => {
                            setTrackedCarton(c);
                            openSubViewTab?.('wh_tracking');
                          }}
                          className="p-3 space-y-1 text-xs cursor-pointer active:bg-slate-50 dark:active:bg-slate-800"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono font-black text-orange-600 dark:text-orange-400">
                              {c.referenceCode || c.serialNumber}
                            </span>
                            <span className="font-mono font-black text-emerald-700 dark:text-emerald-300" dir="ltr">
                              {Number(c.netWeightKg || 0).toLocaleString()} Kg
                            </span>
                          </div>
                          <div className="font-bold text-slate-800 dark:text-slate-100 truncate">{c.productName}</div>
                          <div className="flex items-center justify-between gap-2 text-[10px] font-mono text-slate-500">
                            <span>{whName}{c.lotNumber ? ` · همبافت: ${c.lotNumber}` : ''}</span>
                            <span className={isOut ? 'text-rose-600 font-bold' : 'text-emerald-600 font-bold'}>
                              {isOut ? 'فروش / خروج' : c.status === 'IN_TRANSIT' ? 'در انتقال' : 'موجود در انبار'}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Desktop Table for Barcodes */}
                  <div className="hidden md:block overflow-x-auto max-h-[420px] overflow-y-auto custom-scrollbar">
                    <table className="w-full text-right text-xs">
                      <thead className="sticky top-0 bg-slate-50 dark:bg-slate-800 font-black text-slate-600 dark:text-slate-300 border-b border-slate-200 dark:border-slate-700">
                        <tr>
                          <th className="p-2.5">بارکد / سریال کارتن</th>
                          <th className="p-2.5">کالا</th>
                          <th className="p-2.5 text-center text-emerald-700 dark:text-emerald-300">وزن خالص (Kg)</th>
                          <th className="p-2.5 text-center">ناخالص</th>
                          <th className="p-2.5">همبافت / لات</th>
                          <th className="p-2.5">انبار فعلی</th>
                          <th className="p-2.5 text-center">تاریخ</th>
                          <th className="p-2.5 text-center">وضعیت</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {pagedCartons.map(c => {
                          const whName = (c.warehouseId && warehouseNameById.get(c.warehouseId)) || 'انبار';
                          const isOut = c.status === 'SOLD' || c.status === 'REMITTED' || c.isSalesLocked;
                          return (
                            <tr
                              key={c.id}
                              onClick={() => {
                                setTrackedCarton(c);
                                openSubViewTab?.('wh_tracking');
                              }}
                              className="hover:bg-orange-50/50 dark:hover:bg-orange-950/20 cursor-pointer"
                              title="کلیک برای مشاهده رهگیری کامل این بارکد"
                            >
                              <td className="p-2.5 font-mono font-black text-orange-600 dark:text-orange-400">
                                {c.referenceCode || c.serialNumber}
                              </td>
                              <td className="p-2.5">
                                <div className="font-bold text-slate-800 dark:text-slate-100">{c.productName}</div>
                                <div className="text-[10px] font-mono text-slate-400">{c.productCode}</div>
                              </td>
                              <td className="p-2.5 text-center font-mono tabular-nums font-black text-emerald-700 dark:text-emerald-300" dir="ltr">
                                {Number(c.netWeightKg || 0).toLocaleString()}
                              </td>
                              <td className="p-2.5 text-center font-mono tabular-nums text-slate-500" dir="ltr">
                                {c.grossWeightKg ? Number(c.grossWeightKg).toLocaleString() : '—'}
                              </td>
                              <td className="p-2.5 font-mono text-slate-600 dark:text-slate-300">{c.lotNumber || '—'}</td>
                              <td className="p-2.5 text-slate-600 dark:text-slate-300">{whName}</td>
                              <td className="p-2.5 text-center font-mono text-slate-500">{c.createdDateJalali || '—'}</td>
                              <td className="p-2.5 text-center">
                                <span
                                  className={`px-2 py-0.5 rounded-lg text-[10px] font-black ${
                                    isOut
                                      ? 'bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300'
                                      : c.status === 'IN_TRANSIT'
                                      ? 'bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300'
                                      : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                                  }`}
                                >
                                  {isOut ? 'فروش / خروج' : c.status === 'IN_TRANSIT' ? 'در انتقال' : 'موجود'}
                                </span>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                    </>
                  )}
                </div>
              )}
            </div>
            );
          })()}

          {/* Stock Summary Table + Mobile Cards (Shown on wh_stock_report / wh_stocktaking / wh_cartable; wh_kardex has its own unified Explorer) */}
          {activeSubView !== 'wh_kardex' && (() => {
            const STOCK_PAGE_SIZE = isCompactMobile ? 25 : 50;
            const totalStockPages = Math.max(1, Math.ceil(stockSummaryRows.length / STOCK_PAGE_SIZE));
            const safeStockPage = Math.min(stockPage, totalStockPages);
            const pagedStockRows = stockSummaryRows.slice(
              (safeStockPage - 1) * STOCK_PAGE_SIZE,
              safeStockPage * STOCK_PAGE_SIZE
            );
            return (
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden">
            <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 bg-slate-100/80 dark:bg-slate-800/60">
              <span className="text-xs font-black text-slate-800 dark:text-slate-100">
                جدول موجودی لحظه‌ای کالاها — اولویت ۱: وزن نهایی | اولویت ۲: تعداد کارتن (برای دیدن کاردکس و بارکدها روی هر ردیف کلیک کنید)
              </span>
              <div className="flex items-center gap-2 text-[11px] font-mono">
                <span className="text-slate-600 dark:text-slate-300 font-bold">{stockSummaryRows.length.toLocaleString('fa-IR')} ردیف</span>
                {totalStockPages > 1 && (
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={safeStockPage <= 1}
                      onClick={() => setStockPage(p => Math.max(1, p - 1))}
                      className="min-h-[34px] px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-bold disabled:opacity-40 cursor-pointer"
                    >
                      قبلی
                    </button>
                    <span className="px-1.5 font-black text-slate-700 dark:text-slate-200">{safeStockPage} / {totalStockPages}</span>
                    <button
                      type="button"
                      disabled={safeStockPage >= totalStockPages}
                      onClick={() => setStockPage(p => Math.min(totalStockPages, p + 1))}
                      className="min-h-[34px] px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-bold disabled:opacity-40 cursor-pointer"
                    >
                      بعدی
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* Mobile & Android Card View (Weight #1, Cartons #2, tap to open Kardex) */}
            <div className="md:hidden divide-y divide-slate-100 dark:divide-slate-800">
              {pagedStockRows.map(row => {
                const unitLbl = row.item.unit || 'کیلوگرم';
                const stockTone =
                  row.inStockNetKg < -0.0001
                    ? 'text-rose-600 dark:text-rose-400'
                    : row.inStockNetKg > 0.0001
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-slate-500';
                return (
                  <div
                    key={row.key}
                    onClick={() => handleDrillToItemKardex(row.item.id, row.grade)}
                    className="p-3.5 space-y-1.5 text-xs cursor-pointer active:bg-teal-50/60 dark:active:bg-teal-950/30 [content-visibility:auto] [contain-intrinsic-size:88px]"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <strong className="font-black text-slate-800 dark:text-slate-100 truncate">{row.item.name}</strong>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className={`font-mono font-black ${stockTone}`} dir="ltr">
                          {row.inStockNetKg.toLocaleString()} {unitLbl}
                        </span>
                        <span className="px-1.5 py-0.5 rounded-md bg-sky-50 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300 font-mono text-[10px] font-black">
                          {row.inStockCount.toLocaleString('fa-IR')} کارتن
                        </span>
                      </div>
                    </div>
                    <div className="text-[11px] text-slate-500 font-mono flex items-center justify-between gap-2 flex-wrap">
                      <span>
                        {row.item.code} · {row.item.groupName || 'عمومی'}
                        {(row.item.referenceCode || row.item.barcode) ? ` · بارکد: ${row.item.referenceCode || row.item.barcode}` : ''}
                      </span>
                      <span className="text-teal-600 font-bold">کاردکس ←</span>
                    </div>
                    {(row.openingQty !== undefined || row.inflowQty !== undefined || row.outflowQty !== undefined) && (
                      <div className="text-[10px] font-mono text-slate-500 flex items-center gap-3 flex-wrap pt-0.5">
                        <span>اول دوره: {(row.openingQty || 0).toLocaleString()}</span>
                        <span className="text-emerald-600">وارده: +{(row.inflowQty || 0).toLocaleString()}</span>
                        <span className="text-rose-600">صادره: -{(row.outflowQty || 0).toLocaleString()}</span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Desktop Table View (Weight #1, Cartons #2, click row to open Kardex) */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-right text-xs">
                <thead className="bg-slate-100 dark:bg-slate-800 font-black text-slate-700 dark:text-slate-200 border-b-2 border-slate-300 dark:border-slate-700">
                  <tr>
                    <th className="p-3 whitespace-nowrap">کد کالا / بارکد</th>
                    <th className="p-3 whitespace-nowrap">نام کالا</th>
                    <th className="p-3 text-center font-black text-emerald-700 dark:text-emerald-300 whitespace-nowrap">مانده وزن نهایی</th>
                    <th className="p-3 text-center font-black text-sky-700 dark:text-sky-300 whitespace-nowrap">کارتن موجود</th>
                    <th className="p-3 whitespace-nowrap">گروه</th>
                    <th className="p-3 text-center whitespace-nowrap">درجه</th>
                    <th className="p-3 text-center whitespace-nowrap">وارده / در راه</th>
                    <th className="p-3 text-center whitespace-nowrap">صادره / فروش</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {pagedStockRows.map(row => {
                    const unitLbl = row.item.unit || 'کیلوگرم';
                    const stockTone =
                      row.inStockNetKg < -0.0001
                        ? 'text-rose-600 dark:text-rose-400'
                        : row.inStockNetKg > 0.0001
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-slate-500';
                    return (
                      <tr
                        key={row.key}
                        onClick={() => handleDrillToItemKardex(row.item.id, row.grade)}
                        className="hover:bg-teal-50/50 dark:hover:bg-teal-950/25 cursor-pointer transition-colors"
                        title="کلیک برای مشاهده کاردکس و گردش بارکدهای این کالا"
                      >
                        <td className="p-3 font-mono font-bold text-teal-600">
                          <div>{row.item.code}</div>
                          {(row.item.referenceCode || row.item.barcode) && (
                            <div className="text-[10px] text-orange-600 dark:text-orange-400">
                              بارکد: {row.item.referenceCode || row.item.barcode}
                            </div>
                          )}
                        </td>
                        <td className="p-3 font-bold text-slate-800 dark:text-slate-100">{row.item.name}</td>
                        <td className={`p-3 text-center font-mono tabular-nums font-black ${stockTone}`} dir="ltr">
                          {row.inStockNetKg.toLocaleString()} {unitLbl}
                        </td>
                        <td className="p-3 text-center font-mono tabular-nums font-black text-sky-700 dark:text-sky-300">
                          {row.inStockCount.toLocaleString('fa-IR')} کارتن
                        </td>
                        <td className="p-3 text-slate-500">{row.item.groupName || 'عمومی'}</td>
                        <td className="p-3 text-center font-bold">{gradeLabelText(row.grade)}</td>
                        <td className="p-3 text-center font-mono tabular-nums text-emerald-600" dir="ltr">
                          {row.inflowQty !== undefined
                            ? `+${row.inflowQty.toLocaleString()}`
                            : row.inTransitKg > 0
                            ? `${row.inTransitKg.toLocaleString()} (${row.inTransitCount})`
                            : '—'}
                        </td>
                        <td className="p-3 text-center font-mono tabular-nums text-rose-600" dir="ltr">
                          {row.outflowQty !== undefined
                            ? `-${row.outflowQty.toLocaleString()}`
                            : `${row.soldNetKg.toLocaleString()} (${row.soldCount})`}
                        </td>
                      </tr>
                    );
                  })}
                  {stockSummaryRows.length === 0 && (
                    <tr>
                      <td colSpan={8} className="p-8 text-center text-slate-400 font-bold">
                        موردی یافت نشد.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            {totalStockPages > 1 && (
              <div className="px-4 py-2.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-800/50 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-slate-600 dark:text-slate-300 font-bold">
                  نمایش {((safeStockPage - 1) * STOCK_PAGE_SIZE + 1).toLocaleString('fa-IR')} تا {Math.min(safeStockPage * STOCK_PAGE_SIZE, stockSummaryRows.length).toLocaleString('fa-IR')} از {stockSummaryRows.length.toLocaleString('fa-IR')} کالا
                </span>
                <div className="flex items-center gap-1.5 font-mono text-[11px]">
                  <button
                    type="button"
                    disabled={safeStockPage <= 1}
                    onClick={() => setStockPage(1)}
                    className="min-h-[34px] px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-bold disabled:opacity-40 cursor-pointer"
                  >
                    اول
                  </button>
                  <button
                    type="button"
                    disabled={safeStockPage <= 1}
                    onClick={() => setStockPage(p => Math.max(1, p - 1))}
                    className="min-h-[34px] px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-bold disabled:opacity-40 cursor-pointer"
                  >
                    صفحه قبل
                  </button>
                  <span className="px-2 font-black text-slate-700 dark:text-slate-200">{safeStockPage} / {totalStockPages}</span>
                  <button
                    type="button"
                    disabled={safeStockPage >= totalStockPages}
                    onClick={() => setStockPage(p => Math.min(totalStockPages, p + 1))}
                    className="min-h-[34px] px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-bold disabled:opacity-40 cursor-pointer"
                  >
                    صفحه بعد
                  </button>
                  <button
                    type="button"
                    disabled={safeStockPage >= totalStockPages}
                    onClick={() => setStockPage(totalStockPages)}
                    className="min-h-[34px] px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-bold disabled:opacity-40 cursor-pointer"
                  >
                    آخر
                  </button>
                </div>
              </div>
            )}
          </div>
            );
          })()}
        </div>
      )}

      {/* --------------------------------------------------------------------------------- */}
      {/* 14. WACC_PRICING & WACC_RIALI_KARDEX (حسابداری صنعتی و ریالی انبار) */}
      {/* --------------------------------------------------------------------------------- */}
      {(activeSubView === 'wacc_pricing' || activeSubView === 'wacc_riali_kardex') && (
        <div className="flex-1 min-h-0 h-full block p-3 sm:p-4 pb-24 lg:pb-10 space-y-4 overflow-y-auto overflow-x-hidden overscroll-y-contain touch-pan-y custom-scrollbar">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 bg-white dark:bg-slate-900 p-4 rounded-2xl border border-slate-200 dark:border-slate-800">
            <div>
              <h2 className="text-sm font-black text-slate-800 dark:text-slate-100 flex items-center gap-2">
                <Calculator className="w-5 h-5 text-cyan-600" />
                {activeSubView === 'wacc_pricing'
                  ? 'حسابداری انبار و قیمت‌گذاری به روش میانگین موزون (WACC)'
                  : 'کاردکس ریالی-مقداری و صدور سند حسابداری انبار'}
              </h2>
              <p className="text-xs text-slate-500 mt-1">
                محاسبه بهای تمام‌شده میانگین موزون (ریال/Kg) و صدور سند متوازن به دفتر روزنامه حسابداری
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <select
                value={waccWhFilter}
                onChange={e => setWaccWhFilter(e.target.value)}
                className="min-h-[38px] px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
              >
                <option value="ALL">کل انبارها</option>
                {warehouses.map(w => (
                  <option key={w.id} value={w.id}>{w.name}</option>
                ))}
              </select>
              <button
                onClick={handleApplyWaccToItems}
                className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-cyan-600 hover:bg-cyan-700 text-white font-black cursor-pointer"
              >
                اعمال نرخ WACC روی کالاها
              </button>
              <select
                value={voucherMode}
                onChange={e => setVoucherMode(e.target.value as any)}
                className="min-h-[38px] px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
              >
                <option value="PRODUCTION_RECEIPT">سند جذب تولید</option>
                <option value="PURCHASE_RECEIPT">سند خرید انبار</option>
                <option value="SALES_COGS">سند بهای تمام‌شده فروش</option>
                <option value="OPENING_INVENTORY">سند افتتاحیه انبار</option>
                <option value="ADJUSTMENT">سند کسر و اضافات انبار</option>
              </select>
              <button
                onClick={handleIssueWarehouseAccountingVoucher}
                className="min-h-[38px] px-4 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black inline-flex items-center gap-1.5 cursor-pointer"
              >
                <BookOpen size={14} />
                صدور سند حسابداری
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4">
              <div className="text-slate-500 font-bold">ارزش ریالی کل موجودی پایان دوره</div>
              <div className="font-mono tabular-nums font-black text-lg text-emerald-600 mt-1" dir="ltr">
                {waccSummary.totalEndingValueRials.toLocaleString()} ریال
              </div>
            </div>
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4">
              <div className="text-slate-500 font-bold">بهای تمام‌شده صادره / مصرف / فروش</div>
              <div className="font-mono tabular-nums font-black text-lg text-rose-600 mt-1" dir="ltr">
                {waccSummary.totalOutValueRials.toLocaleString()} ریال
              </div>
            </div>
            <div className="bg-slate-900 text-white rounded-2xl p-4">
              <div className="text-slate-300 font-bold">تعداد گروه‌های ارزیابی‌شده (کالا × درجه)</div>
              <div className="font-mono tabular-nums font-black text-lg text-cyan-300 mt-1">
                {waccSummary.itemSummaries.length} ردیف
              </div>
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-right text-xs">
                <thead className="bg-slate-50 dark:bg-slate-800/60 font-black text-slate-600 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="p-3">کد / نام کالا</th>
                    <th className="p-3 text-center">درجه</th>
                    <th className="p-3 text-center">اول دوره (Kg)</th>
                    <th className="p-3 text-center">وارده (Kg)</th>
                    <th className="p-3 text-center">صادره (Kg)</th>
                    <th className="p-3 text-center">مانده پایان (Kg)</th>
                    <th className="p-3 text-center text-cyan-600">نرخ میانگین موزون (ریال)</th>
                    <th className="p-3 text-center text-emerald-600 font-black">ارزش پایان دوره (ریال)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {waccSummary.itemSummaries.map(s => (
                    <tr key={`${s.item.id}_${s.grade}`}>
                      <td className="p-3 font-bold">
                        <div>{s.item.name}</div>
                        <div className="text-[10px] font-mono text-slate-400">{s.item.code}</div>
                      </td>
                      <td className="p-3 text-center font-bold">{s.grade}</td>
                      <td className="p-3 text-center font-mono tabular-nums">{s.openingKg.toLocaleString()}</td>
                      <td className="p-3 text-center font-mono tabular-nums text-emerald-600">+{s.inKg.toLocaleString()}</td>
                      <td className="p-3 text-center font-mono tabular-nums text-rose-600">-{s.outKg.toLocaleString()}</td>
                      <td className="p-3 text-center font-mono tabular-nums font-black">{s.endingKg.toLocaleString()}</td>
                      <td className="p-3 text-center font-mono tabular-nums font-bold text-cyan-600" dir="ltr">
                        {s.waccUnitCostRials.toLocaleString()}
                      </td>
                      <td className="p-3 text-center font-mono tabular-nums font-black text-emerald-600" dir="ltr">
                        {s.endingValueRials.toLocaleString()}
                      </td>
                    </tr>
                  ))}
                  {waccSummary.itemSummaries.length === 0 && (
                    <tr>
                      <td colSpan={8} className="p-8 text-center text-slate-400 font-bold">
                        گردش انباری برای محاسبه میانگین موزون ثبت نشده است.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* --------------------------------------------------------------------------------- */}
      {/* MODAL: ADD / EDIT WAREHOUSE */}
      {/* --------------------------------------------------------------------------------- */}
      {showAddWhModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 max-w-lg w-full p-6 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <h3 className="font-black text-sm text-slate-800 dark:text-slate-100">
                {whForm.id ? 'ویرایش اطلاعات انبار' : 'تعریف انبار جدید'}
              </h3>
              <button onClick={() => setShowAddWhModal(false)} className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-400 cursor-pointer">
                <X size={16} />
              </button>
            </div>
            <div className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-bold block mb-1">کد انبار *</label>
                  <input
                    type="text"
                    value={whForm.code || ''}
                    onChange={e => setWhForm({ ...whForm, code: e.target.value })}
                    placeholder="WH-01"
                    className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono font-bold"
                  />
                </div>
                <div>
                  <label className="font-bold block mb-1">نوع کاربری انبار</label>
                  <select
                    value={whForm.type || 'FINISHED_YARN'}
                    onChange={e => setWhForm({ ...whForm, type: e.target.value as ErpWarehouse['type'] })}
                    className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
                  >
                    {WAREHOUSE_TYPES.map(t => (
                      <option key={t.value} value={t.value}>{t.label}</option>
                    ))}
                  </select>
                </div>
              </div>
              <div>
                <label className="font-bold block mb-1">نام انبار *</label>
                <input
                  type="text"
                  value={whForm.name || ''}
                  onChange={e => setWhForm({ ...whForm, name: e.target.value })}
                  placeholder="مثال: انبار مرکزی کارخانه"
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="font-bold block mb-1">موقعیت انبار</label>
                  <input
                    type="text"
                    value={whForm.location || ''}
                    onChange={e => setWhForm({ ...whForm, location: e.target.value })}
                    placeholder="سوله شماره ۱"
                    className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
                  />
                </div>
                <div>
                  <label className="font-bold block mb-1">مسئول انبار</label>
                  <input
                    type="text"
                    value={whForm.managerName || ''}
                    onChange={e => setWhForm({ ...whForm, managerName: e.target.value })}
                    placeholder="نام انباردار"
                    className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
                  />
                </div>
                <div>
                  <label className="font-bold block mb-1">حداقل موجودی (نقطه سفارش Kg)</label>
                  <input
                    type="number"
                    value={whForm.minStockKg ?? 0}
                    onChange={e => setWhForm({ ...whForm, minStockKg: parseFloat(e.target.value) || 0 })}
                    className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono font-bold"
                  />
                </div>
              </div>
              <div>
                <label className="font-bold block mb-1">گروه انبار (شاخه)</label>
                <select
                  value={whForm.warehouseGroupId || ''}
                  onChange={e => setWhForm({ ...whForm, warehouseGroupId: e.target.value || null })}
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
                >
                  <option value="">بدون گروه (ریشه)</option>
                  {warehouseGroups.map(wg => (
                    <option key={wg.id} value={wg.id}>{wg.code} — {wg.name}</option>
                  ))}
                </select>
              </div>
              {groups.length > 0 && (
                <div>
                  <label className="font-bold block mb-1">گروه‌های کالایی مجاز (خالی = همه گروه‌ها)</label>
                  <div className="flex flex-wrap gap-1.5 p-2 rounded-xl border border-slate-200 dark:border-slate-700 max-h-28 overflow-y-auto">
                    {groups.map(g => {
                      const checked = (whForm.assignedGroupIds || []).includes(g.id);
                      return (
                        <button
                          key={g.id}
                          type="button"
                          onClick={() => {
                            const cur = whForm.assignedGroupIds || [];
                            setWhForm({
                              ...whForm,
                              assignedGroupIds: checked ? cur.filter(x => x !== g.id) : [...cur, g.id]
                            });
                          }}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border cursor-pointer ${
                            checked ? 'bg-teal-600 text-white border-teal-600' : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700'
                          }`}
                        >
                          {g.name}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                onClick={() => setShowAddWhModal(false)}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-bold text-slate-600 cursor-pointer"
              >
                انصراف
              </button>
              <button
                onClick={handleSaveWarehouse}
                className="min-h-[40px] px-5 py-2 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-black cursor-pointer"
              >
                ذخیره انبار
              </button>
            </div>
          </div>
        </div>
      )}

      {/* --------------------------------------------------------------------------------- */}
      {/* MODAL: ADD / EDIT WAREHOUSE GROUP */}
      {/* --------------------------------------------------------------------------------- */}
      {showAddWhGroupModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 max-w-md w-full p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <h3 className="font-black text-sm text-slate-800 dark:text-slate-100">
                {whGroupForm.id && warehouseGroups.some(g => g.id === whGroupForm.id) ? 'ویرایش گروه انبار' : 'تعریف گروه یا زیرگروه انبار'}
              </h3>
              <button onClick={() => setShowAddWhGroupModal(false)} className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-400 cursor-pointer">
                <X size={16} />
              </button>
            </div>
            <div className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-bold block mb-1">کد گروه *</label>
                  <input
                    type="text"
                    value={whGroupForm.code || ''}
                    onChange={e => setWhGroupForm({ ...whGroupForm, code: e.target.value })}
                    placeholder="WHG-01"
                    className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono font-bold"
                  />
                </div>
                <div>
                  <label className="font-bold block mb-1">گروه والد (بالاسری)</label>
                  <select
                    value={whGroupForm.parentId || ''}
                    onChange={e => setWhGroupForm({ ...whGroupForm, parentId: e.target.value || null })}
                    className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
                  >
                    <option value="">گروه اصلی (بدون والد)</option>
                    {warehouseGroups
                      .filter(g => g.id !== whGroupForm.id)
                      .map(g => (
                        <option key={g.id} value={g.id}>{g.code} — {g.name}</option>
                      ))}
                  </select>
                </div>
              </div>
              <div>
                <label className="font-bold block mb-1">نام گروه انبار *</label>
                <input
                  type="text"
                  value={whGroupForm.name || ''}
                  onChange={e => setWhGroupForm({ ...whGroupForm, name: e.target.value })}
                  placeholder="مثال: انبارهای مرکزی و سوله‌ها"
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
                />
              </div>
              <div>
                <label className="font-bold block mb-1">توضیحات</label>
                <textarea
                  value={whGroupForm.description || ''}
                  onChange={e => setWhGroupForm({ ...whGroupForm, description: e.target.value })}
                  rows={2}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold resize-none"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                onClick={() => setShowAddWhGroupModal(false)}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-bold text-slate-600 cursor-pointer"
              >
                انصراف
              </button>
              <button
                onClick={handleSaveWarehouseGroup}
                className="min-h-[40px] px-5 py-2 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-black cursor-pointer"
              >
                ذخیره گروه انبار
              </button>
            </div>
          </div>
        </div>
      )}

      {/* --------------------------------------------------------------------------------- */}
      {/* MODAL: VIEW & PRINT WAREHOUSE DOCUMENT DETAILS */}
      {/* --------------------------------------------------------------------------------- */}
      {selectedDocForModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 max-w-2xl w-full p-6 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <div>
                <h3 className="font-black text-sm text-slate-800 dark:text-slate-100 flex items-center gap-2">
                  <FileText className="w-5 h-5 text-teal-600" />
                  {selectedDocForModal.sayanOpTitle || getDocTypePersianLabel(selectedDocForModal.docType)} — شماره {selectedDocForModal.docNo}
                </h3>
                <span className="text-xs text-slate-400 font-mono">
                  {selectedCompany?.name || ''} · کد بایگانی: {selectedDocForModal.archiveCode}
                  {selectedDocForModal.periodType ? ` · ${selectedDocForModal.periodType}` : ''}
                </span>
              </div>
              <button onClick={() => setSelectedDocForModal(null)} className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-400 cursor-pointer print:hidden">
                <X size={16} />
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-slate-50 dark:bg-slate-800/40 p-3 rounded-2xl text-xs">
              <div>انبار مبدا: <strong>{selectedDocForModal.sourceWarehouseName || '—'}</strong></div>
              <div>انبار مقصد: <strong>{selectedDocForModal.targetWarehouseName || '—'}</strong></div>
              <div>طرف حساب: <strong>{selectedDocForModal.partyName || '—'}</strong></div>
              <div>تاریخ / ساعت: <strong className="font-mono">{selectedDocForModal.dateJalali} {selectedDocForModal.timeExact}</strong></div>
              <div>وضعیت تایید: <strong>{selectedDocForModal.approvalStatus || (selectedDocForModal.status === 'COMPLETED' ? 'نهایی' : 'در انتظار')}</strong></div>
              <div>وضعیت ارسال: <strong>{selectedDocForModal.sendStatus || '—'}</strong></div>
              <div>جمع مقدار / وزن: <strong className="font-mono tabular-nums text-emerald-600">{selectedDocForModal.totalNetWeightKg} {selectedDocForModal.docItems?.[0]?.unit || 'Kg'}</strong></div>
              <div>ثبت‌کننده: <strong>{selectedDocForModal.createdBy}</strong></div>
            </div>

            {(selectedDocForModal.notes || selectedDocForModal.referenceText) && (
              <div className="text-xs text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-800/30 p-2.5 rounded-xl space-y-1">
                {selectedDocForModal.notes && <div>شرح: {selectedDocForModal.notes}</div>}
                {selectedDocForModal.referenceText && <div className="font-mono text-orange-600">ارجاع: {selectedDocForModal.referenceText}</div>}
              </div>
            )}

            <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto max-h-64 overflow-y-auto">
              {isLoadingDocDetail ? (
                <div className="p-6 text-center text-xs font-bold text-teal-700 dark:text-teal-300 flex items-center justify-center gap-2">
                  <RefreshCw size={14} className="animate-spin" />
                  <span>در حال بارگذاری کامل اقلام این سند انبار...</span>
                </div>
              ) : (() => {
                const modalCartonPool = modalExtraCartons.length > 0 ? modalExtraCartons : allCartons;
                const matchedCartons = modalCartonPool.filter(c => selectedDocForModal.cartonIds?.includes(c.id));
                return (
              <table className="w-full text-right text-xs">
                <thead className="bg-slate-100 dark:bg-slate-800 font-bold text-slate-600">
                  <tr>
                    <th className="p-2">ردیف</th>
                    <th className="p-2">کد کالا / ارجاع / همبافت</th>
                    <th className="p-2">نام کالا</th>
                    <th className="p-2 text-center">واحد / ضریب</th>
                    <th className="p-2 text-center">تعداد / مقدار</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {matchedCartons.length > 0
                    ? matchedCartons.map((c, i) => (
                          <tr key={c.id}>
                            <td className="p-2 text-slate-400 font-mono">{i + 1}</td>
                            <td className="p-2 font-mono font-bold text-teal-600">{c.referenceCode}</td>
                            <td className="p-2">{c.productName}</td>
                            <td className="p-2 text-center font-mono">کیلوگرم (×1)</td>
                            <td className="p-2 text-center font-mono tabular-nums font-black text-emerald-600">{c.netWeightKg} Kg</td>
                          </tr>
                        ))
                    : (selectedDocForModal.docItems || []).map((ln, i) => (
                        <tr key={ln.id || i}>
                          <td className="p-2 text-slate-400 font-mono">{i + 1}</td>
                          <td className="p-2 font-mono">
                            <div className="font-bold text-teal-600">{ln.itemCode}</div>
                            {(ln.hambaft || ln.referenceCode || ln.barcode) && (
                              <div className="text-[10px] text-orange-600">
                                همبافت/ارجاع: {ln.hambaft || ln.referenceCode || ln.barcode}
                              </div>
                            )}
                          </td>
                          <td className="p-2">{ln.itemName} (درجه {ln.grade})</td>
                          <td className="p-2 text-center font-mono">{ln.unit || 'کیلوگرم'} (×{ln.unitFactor || 1})</td>
                          <td className="p-2 text-center font-mono tabular-nums font-black text-emerald-600">
                            {ln.netWeightKg} {ln.unit || 'Kg'}{ln.cartonsCount > 0 ? ` (${ln.cartonsCount} کارتن)` : ''}
                          </td>
                        </tr>
                      ))}
                </tbody>
              </table>
                );
              })()}
            </div>

            <div className="flex justify-end gap-2 pt-2 print:hidden">
              <button
                onClick={() => window.print()}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-black inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Printer size={14} />
                چاپ سند رسمی انبار
              </button>
              <button
                onClick={() => setSelectedDocForModal(null)}
                className="min-h-[40px] px-5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-white text-xs font-black cursor-pointer"
              >
                بستن
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
