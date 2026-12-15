import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Database,
  Eye,
  Factory,
  FileSpreadsheet,
  FolderTree,
  Landmark,
  Layers,
  Package,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  Trash2,
  Warehouse as WarehouseIcon,
  ExternalLink,
  AlertTriangle,
  CheckSquare,
  Square
} from 'lucide-react';
import { apiCall } from '../../services/apiService';
import { User } from '../../types';
import {
  ErpCompanySummary,
  ErpSubViewId,
  IndustrialErpState,
  ErpWarehouseType
} from './types';

export type StagedMigrationStageId =
  | 'commodity_groups'
  | 'items'
  | 'warehouses'
  | 'warehouse_docs'
  | 'production'
  | 'accounting';

interface StageDefinition {
  id: StagedMigrationStageId;
  stepNum: number;
  title: string;
  shortTitle: string;
  description: string;
  targetSubView: ErpSubViewId;
  targetLabel: string;
  icon: React.ComponentType<{ size?: number; className?: string }>;
}

const STAGES: StageDefinition[] = [
  {
    id: 'commodity_groups',
    stepNum: 1,
    title: 'درخت گروه کالاها',
    shortTitle: '۱. گروه کالاها',
    description: 'استخراج ساختار درختی واقعی سرگروه‌ها و زیرگروه‌ها از سایان بدون ساخت گروه تخت یا تکراری',
    targetSubView: 'prd_items',
    targetLabel: 'مشاهده در تعریف کالا و گروه‌ها',
    icon: FolderTree
  },
  {
    id: 'items',
    stepNum: 2,
    title: 'لیست کالاها و کدینگ',
    shortTitle: '۲. کالاها',
    description: 'خواندن کالاهای واقعی سایان و اتصال دقیق به درخت گروه کالاهای تاییدشده در مرحله ۱',
    targetSubView: 'prd_items',
    targetLabel: 'مشاهده لیست کالاها',
    icon: Package
  },
  {
    id: 'warehouses',
    stepNum: 3,
    title: 'تعریف انبارها و تخصیص',
    shortTitle: '۳. انبارها',
    description: 'نمایش همه انبارهای واقعی جدول انبار سایان با تیک انتخاب دلخواه و تعیین نوع هر انبار',
    targetSubView: 'wh_warehouses',
    targetLabel: 'مشاهده در تعریف انبارها',
    icon: WarehouseIcon
  },
  {
    id: 'warehouse_docs',
    stepNum: 4,
    title: 'اسناد و موجودی انبار',
    shortTitle: '۴. اسناد انبار',
    description: 'دریافت اسناد انبار و موجودی سال مالی جاری صرفاً برای انبارهای تاییدشده مرحله ۳',
    targetSubView: 'wh_docs_archive',
    targetLabel: 'مشاهده بایگانی اسناد انبار',
    icon: FileSpreadsheet
  },
  {
    id: 'production',
    stepNum: 5,
    title: 'تولید، خطوط و BOM',
    shortTitle: '۵. تولید و BOM',
    description: 'استخراج مستقل خطوط واقعی تولید، فرمول‌های ساخت (BOM) و اسناد تولید بدون دستکاری انبارها',
    targetSubView: 'prd_lines',
    targetLabel: 'مشاهده خطوط تولید',
    icon: Factory
  },
  {
    id: 'accounting',
    stepNum: 6,
    title: 'مالی، سرفصل‌ها و اسناد',
    shortTitle: '۶. مالی و اسناد',
    description: 'استخراج کامل سرفصل‌های کل/معین/تفصیل، اشخاص و اسناد حسابداری سال مالی جاری سایان',
    targetSubView: 'acc_coa',
    targetLabel: 'مشاهده سرفصل‌ها و اسناد مالی',
    icon: Landmark
  }
];

const WAREHOUSE_TYPE_OPTIONS: { value: ErpWarehouseType; label: string }[] = [
  { value: 'FINISHED_YARN', label: 'انبار محصول نهایی / فروش' },
  { value: 'PRODUCTION_FLOOR', label: 'انبار تولید (پای خط)' },
  { value: 'RAW_MATERIAL', label: 'انبار مواد اولیه' },
  { value: 'PACKAGING_SPARES', label: 'انبار ملزومات، قطعات و بسته‌بندی' },
  { value: 'WASTE', label: 'انبار ضایعات' },
  { value: 'GENERAL', label: 'انبار عمومی' }
];

const ITEM_CATEGORY_LABELS: Record<string, string> = {
  RAW_MATERIAL: 'مواد اولیه',
  FINISHED_GOOD: 'محصول نهایی',
  SEMI_FINISHED: 'نیمه‌ساخته',
  PACKAGING: 'بسته‌بندی و ملزومات',
  SPARE_PART: 'قطعات یدکی',
  WASTE: 'ضایعات'
};

interface SayanStagedMigrationCenterProps {
  selectedCompany: ErpCompanySummary;
  erpState: IndustrialErpState;
  currentUser: User;
  onApplyAuthoritativeState?: (nextState: IndustrialErpState) => void;
  onForceReloadFromServer?: () => Promise<void> | void;
  onRawEmptyResetCompany?: () => Promise<void>;
  openSubViewTab?: (viewId: ErpSubViewId) => void;
  showToast?: (type: 'success' | 'error' | 'info', msg: string) => void;
}

interface PreviewGroupNode {
  id: string;
  code: string;
  name: string;
  parentId: string | null;
  parentCode?: string | null;
  sayanSourceTable?: string;
}

export const SayanStagedMigrationCenter: React.FC<SayanStagedMigrationCenterProps> = ({
  selectedCompany,
  erpState,
  currentUser,
  onApplyAuthoritativeState,
  onForceReloadFromServer,
  onRawEmptyResetCompany,
  openSubViewTab,
  showToast
}) => {
  const [activeStage, setActiveStage] = useState<StagedMigrationStageId>('commodity_groups');
  const [previewByStage, setPreviewByStage] = useState<Record<string, any>>({});
  const [loadingPreview, setLoadingPreview] = useState<boolean>(false);
  const [committingStage, setCommittingStage] = useState<boolean>(false);
  const [clearingStage, setClearingStage] = useState<boolean>(false);
  const [confirmClearStageOpen, setConfirmClearStageOpen] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Step 0 Reset inline modal
  const [showRawResetModal, setShowRawResetModal] = useState<boolean>(false);
  const [resettingCompany, setResettingCompany] = useState<boolean>(false);

  // Stage 1 controls
  const [groupSourceMode, setGroupSourceMode] = useState<'auto' | 'gnr03_coding' | 'ind02_tree' | 'act07_17'>('auto');
  const [groupSearch, setGroupSearch] = useState<string>('');
  const [expandedGroupIds, setExpandedGroupIds] = useState<Set<string>>(new Set());

  // Stage 2 controls
  const [itemSearch, setItemSearch] = useState<string>('');

  // Stage 3 controls
  const [selectedWhCodes, setSelectedWhCodes] = useState<Set<string>>(new Set());
  const [whTypeOverrides, setWhTypeOverrides] = useState<Record<string, ErpWarehouseType>>({});
  const [createAutoWhGroups, setCreateAutoWhGroups] = useState<boolean>(false);

  const stageMeta = STAGES.find(s => s.id === activeStage) || STAGES[0];
  const stagedConfig = erpState.cutoverConfig?.sayanStagedMigration;
  const stageStatuses = stagedConfig?.stages || {};
  const activePreview = previewByStage[activeStage] || null;

  const isCompanyCompletelyEmpty = useMemo(() => {
    return (
      (erpState.commodityGroups || []).length === 0 &&
      (erpState.items || []).length === 0 &&
      (erpState.warehouses || []).length === 0 &&
      (erpState.warehouseDocuments || []).length === 0 &&
      (erpState.productionLines || []).length === 0 &&
      (erpState.vouchers || []).length === 0 &&
      (erpState.chartOfAccounts || []).length === 0
    );
  }, [erpState]);

  const liveCounts = useMemo(
    () => ({
      groups: (erpState.commodityGroups || []).length,
      items: (erpState.items || []).length,
      warehouses: (erpState.warehouses || []).length,
      whDocs: (erpState.warehouseDocuments || []).length,
      prodLines: (erpState.productionLines || []).length,
      boms: (erpState.boms || []).length,
      coa: (erpState.chartOfAccounts || []).length,
      vouchers: (erpState.vouchers || []).length
    }),
    [erpState]
  );

  const notify = (type: 'success' | 'error' | 'info', msg: string) => {
    if (type === 'error') {
      setErrorMsg(msg);
      setSuccessMsg(null);
    } else if (type === 'success') {
      setSuccessMsg(msg);
      setErrorMsg(null);
    }
    showToast?.(type, msg);
  };

  // Fetch read-only live preview from Sayan
  const handlePreviewStage = async (
    targetStage: StagedMigrationStageId = activeStage,
    overrideOptions?: Record<string, any>
  ) => {
    setLoadingPreview(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const options: Record<string, any> = { ...(overrideOptions || {}) };
      if (targetStage === 'commodity_groups' && !options.sourceMode) {
        options.sourceMode = groupSourceMode;
      }
      if (targetStage === 'warehouse_docs' && selectedWhCodes.size > 0 && !options.selectedWarehouseCodes) {
        options.selectedWarehouseCodes = Array.from(selectedWhCodes);
      }

      const res = await apiCall<{ success: boolean; preview?: any; error?: string }>(
        '/industrial-erp/sayan-staged/preview',
        'POST',
        {
          companyId: selectedCompany.id,
          stage: targetStage,
          options
        }
      );

      if (!res?.success || !res.preview) {
        throw new Error(res?.error || 'خطا در دریافت پیش‌نمایش زنده از دیتابیس سایان');
      }

      setPreviewByStage(prev => ({ ...prev, [targetStage]: res.preview }));

      // Initialize Stage 1 expanded roots (auto-expand top 3 roots so user immediately sees tree depth!)
      if (targetStage === 'commodity_groups') {
        const roots = (res.preview.groups || []).filter((g: PreviewGroupNode) => !g.parentId);
        setExpandedGroupIds(new Set(roots.slice(0, 5).map((r: PreviewGroupNode) => r.id)));
      }

      // Initialize Stage 3 checkboxes (select all real warehouses by default, or previously confirmed codes)
      if (targetStage === 'warehouses') {
        const whs: any[] = res.preview.warehouses || [];
        const savedCodes = stagedConfig?.selectedWarehouseCodes || [];
        if (savedCodes.length > 0) {
          const validSaved = savedCodes.filter(c => whs.some(w => w.code === c));
          setSelectedWhCodes(new Set(validSaved.length > 0 ? validSaved : whs.map(w => w.code)));
        } else {
          setSelectedWhCodes(new Set(whs.map(w => w.code)));
        }
        const initialTypes: Record<string, ErpWarehouseType> = {};
        whs.forEach(w => {
          initialTypes[w.code] = (w.type || 'GENERAL') as ErpWarehouseType;
        });
        setWhTypeOverrides(initialTypes);
      }

      showToast?.('info', `پیش‌نمایش زنده «${STAGES.find(s => s.id === targetStage)?.title}» از سایان دریافت شد.`);
    } catch (err: any) {
      notify('error', err?.message || 'عدم امکان اتصال به سرور سایان برای دریافت پیش‌نمایش.');
    } finally {
      setLoadingPreview(false);
    }
  };

  // Confirm & commit ONLY the active stage
  const handleCommitStage = async () => {
    if (activeStage === 'warehouses' && selectedWhCodes.size === 0) {
      notify('error', 'حداقل یک انبار را با تیک انتخاب کنید تا ثبت نهایی انجام شود.');
      return;
    }

    setCommittingStage(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const options: Record<string, any> = {};
      if (activeStage === 'commodity_groups') {
        options.sourceMode = activePreview?.effectiveSource || groupSourceMode;
      } else if (activeStage === 'warehouses') {
        options.selectedWarehouseCodes = Array.from(selectedWhCodes);
        options.typeOverrides = whTypeOverrides;
        options.createAutoGroups = createAutoWhGroups;
      } else if (activeStage === 'warehouse_docs') {
        const confirmedCodes =
          stagedConfig?.selectedWarehouseCodes && stagedConfig.selectedWarehouseCodes.length > 0
            ? stagedConfig.selectedWarehouseCodes
            : Array.from(selectedWhCodes);
        if (confirmedCodes.length > 0) {
          options.selectedWarehouseCodes = confirmedCodes;
        }
      }

      const res = await apiCall<{
        success: boolean;
        state?: IndustrialErpState;
        counts?: Record<string, any>;
        message?: string;
        error?: string;
      }>('/industrial-erp/sayan-staged/commit', 'POST', {
        companyId: selectedCompany.id,
        stage: activeStage,
        options,
        confirmedBy: currentUser.fullName || currentUser.username || 'مدیر سیستم'
      });

      if (!res?.success) {
        throw new Error(res?.error || 'خطا در ثبت نهایی این مرحله');
      }

      if (res.state && onApplyAuthoritativeState) {
        onApplyAuthoritativeState(res.state);
      } else if (onForceReloadFromServer) {
        await onForceReloadFromServer();
      }

      notify(
        'success',
        `مرحله ${stageMeta.stepNum} (${stageMeta.title}) با موفقیت تایید و در دیتابیس دلکام ذخیره شد.`
      );
    } catch (err: any) {
      notify('error', err?.message || 'خطا در ثبت نهایی مرحله.');
    } finally {
      setCommittingStage(false);
    }
  };

  // Clear ONLY the active stage slice
  const handleClearSingleStage = async () => {
    setClearingStage(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await apiCall<{
        success: boolean;
        state?: IndustrialErpState;
        message?: string;
        error?: string;
      }>('/industrial-erp/sayan-staged/clear-stage', 'POST', {
        companyId: selectedCompany.id,
        stage: activeStage
      });

      if (!res?.success) {
        throw new Error(res?.error || 'خطا در پاکسازی این مرحله');
      }

      if (res.state && onApplyAuthoritativeState) {
        onApplyAuthoritativeState(res.state);
      } else if (onForceReloadFromServer) {
        await onForceReloadFromServer();
      }

      setConfirmClearStageOpen(false);
      notify('success', res.message || `داده‌های مرحله «${stageMeta.title}» به‌صورت مستقل پاکسازی شد.`);
    } catch (err: any) {
      notify('error', err?.message || 'خطا در پاکسازی مرحله.');
    } finally {
      setClearingStage(false);
    }
  };

  // Step 0: 100% Raw Empty Reset
  const handleExecuteRawReset = async () => {
    setResettingCompany(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      if (onRawEmptyResetCompany) {
        await onRawEmptyResetCompany();
      } else {
        const res = await apiCall<{ success: boolean; state?: IndustrialErpState; message?: string; error?: string }>(
          '/industrial-erp/clear-company-data',
          'POST',
          {
            companyId: selectedCompany.id,
            companyName: selectedCompany.name,
            rawEmpty: true
          }
        );
        if (!res?.success) throw new Error(res?.error || 'خطا در خام‌سازی شرکت');
        if (res.state && onApplyAuthoritativeState) {
          onApplyAuthoritativeState(res.state);
        } else if (onForceReloadFromServer) {
          await onForceReloadFromServer();
        }
      }

      setPreviewByStage({});
      setSelectedWhCodes(new Set());
      setShowRawResetModal(false);
      setActiveStage('commodity_groups');
      notify(
        'success',
        'شرکت ۱۰۰٪ خام و صفر شد (بدون سرفصل پیش‌فرض و بدون سینک خودکار). اکنون از مرحله ۱ شروع کنید.'
      );
    } catch (err: any) {
      notify('error', err?.message || 'خطا در خام‌سازی ۱۰۰٪ شرکت.');
    } finally {
      setResettingCompany(false);
    }
  };

  // Stage 1 Tree Computation
  const stage1TreeData = useMemo(() => {
    const groups: PreviewGroupNode[] = activeStage === 'commodity_groups' ? activePreview?.groups || [] : [];
    const byId = new Map<string, PreviewGroupNode>();
    const childrenByParent = new Map<string, PreviewGroupNode[]>();

    groups.forEach(g => byId.set(g.id, g));
    groups.forEach(g => {
      const pKey = g.parentId && byId.has(g.parentId) ? g.parentId : '__ROOT__';
      const arr = childrenByParent.get(pKey) || [];
      arr.push(g);
      childrenByParent.set(pKey, arr);
    });

    const query = groupSearch.trim().toLowerCase();
    const visibleIds = new Set<string>();
    if (query) {
      groups.forEach(g => {
        if (g.name.toLowerCase().includes(query) || g.code.toLowerCase().includes(query)) {
          visibleIds.add(g.id);
          let cur: PreviewGroupNode | undefined = g;
          let guard = 0;
          while (cur?.parentId && byId.has(cur.parentId) && guard < 12) {
            visibleIds.add(cur.parentId);
            cur = byId.get(cur.parentId);
            guard++;
          }
        }
      });
    }

    return { groups, byId, childrenByParent, visibleIds, isSearching: Boolean(query) };
  }, [activeStage, activePreview, groupSearch]);

  const toggleGroupExpand = (id: string) => {
    setExpandedGroupIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const renderGroupTreeBranch = (parentKey: string, depth: number): React.ReactNode => {
    const nodes = stage1TreeData.childrenByParent.get(parentKey) || [];
    const filtered = stage1TreeData.isSearching
      ? nodes.filter(n => stage1TreeData.visibleIds.has(n.id))
      : nodes;
    if (filtered.length === 0) return null;

    return (
      <div className={depth > 0 ? 'mr-4 sm:mr-6 border-r border-slate-200 dark:border-slate-700 pr-2.5 space-y-1 mt-1' : 'space-y-1.5'}>
        {filtered.map(node => {
          const kids = stage1TreeData.childrenByParent.get(node.id) || [];
          const hasKids = kids.length > 0;
          const isOpen = stage1TreeData.isSearching || expandedGroupIds.has(node.id);

          return (
            <div key={node.id}>
              <div
                onClick={() => hasKids && toggleGroupExpand(node.id)}
                className={`min-h-[40px] px-2.5 py-1.5 rounded-lg border flex items-center justify-between gap-2 text-xs transition-colors ${
                  depth === 0
                    ? 'bg-slate-50 dark:bg-slate-800/70 border-slate-200 dark:border-slate-700 font-bold text-slate-900 dark:text-slate-100'
                    : 'bg-white dark:bg-slate-900 border-slate-200/70 dark:border-slate-800 text-slate-700 dark:text-slate-200'
                } ${hasKids ? 'cursor-pointer hover:border-teal-400 dark:hover:border-teal-600' : ''}`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  {hasKids ? (
                    <span className="text-slate-400 shrink-0">
                      {isOpen ? <ChevronDown size={15} /> : <ChevronLeft size={15} />}
                    </span>
                  ) : (
                    <span className="w-[15px] shrink-0 text-center text-slate-300 dark:text-slate-600">•</span>
                  )}
                  <span className="font-mono tabular-nums text-[11px] font-bold text-teal-700 dark:text-teal-400 shrink-0">
                    {node.code}
                  </span>
                  <span className="truncate">{node.name}</span>
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                  {hasKids ? `${kids.length} زیرگروه` : 'برگ'}
                </div>
              </div>
              {hasKids && isOpen && renderGroupTreeBranch(node.id, depth + 1)}
            </div>
          );
        })}
      </div>
    );
  };

  // Filtered Stage 2 sample items
  const filteredStage2Items = useMemo(() => {
    if (activeStage !== 'items' || !activePreview?.sampleItems) return [];
    const q = itemSearch.trim().toLowerCase();
    const list: any[] = activePreview.sampleItems || [];
    if (!q) return list.slice(0, 120);
    return list
      .filter(
        it =>
          String(it.code || '').toLowerCase().includes(q) ||
          String(it.name || '').toLowerCase().includes(q) ||
          String(it.groupName || '').toLowerCase().includes(q)
      )
      .slice(0, 120);
  }, [activeStage, activePreview, itemSearch]);

  const confirmedStagesCount = STAGES.filter(s => stageStatuses[s.id]?.status === 'confirmed').length;
  const nextStageIdx = STAGES.findIndex(s => s.id === activeStage) + 1;
  const nextStageDef = nextStageIdx < STAGES.length ? STAGES[nextStageIdx] : null;

  return (
    <div className="space-y-4">
      {/* STEP 0: COMPANY RAW EMPTY RESET & LIVE STATUS STRIP */}
      <div className="bg-white dark:bg-slate-900 sm:rounded-xl border-y sm:border border-slate-200 dark:border-slate-800 p-4 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2 flex-wrap">
              <Layers size={18} className="text-teal-600 dark:text-teal-400 shrink-0" />
              <h2 className="text-sm sm:text-base font-black text-slate-900 dark:text-white">
                مرکز کانورت مرحله‌ای و تاییدی سایان — {selectedCompany.name}
              </h2>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              هر بخش کاملاً جداگانه از دیتابیس سایان خوانده می‌شود، پیش‌نمایش زنده می‌بینید و تا دکمه تایید نهایی را نزنید هیچ داده‌ای در دلکام نوشته نمی‌شود.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setShowRawResetModal(true)}
              className="min-h-[44px] px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-black flex items-center justify-center gap-2 cursor-pointer transition-colors"
            >
              <RotateCcw size={15} />
              <span>مرحله ۰: خام‌سازی ۱۰۰٪ این شرکت</span>
            </button>
          </div>
        </div>

        {/* Clean Single-Elevation Tabular Counts Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
          <div className="px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-800">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">پیشرفت مراحل</div>
            <div className="text-sm font-black font-mono tabular-nums text-teal-700 dark:text-teal-400 mt-0.5">
              {confirmedStagesCount} / {STAGES.length}
            </div>
          </div>
          <div className="px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-800">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">گروه کالا</div>
            <div className="text-sm font-black font-mono tabular-nums text-slate-900 dark:text-white mt-0.5">
              {liveCounts.groups.toLocaleString('en-US')}
            </div>
          </div>
          <div className="px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-800">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">کالاها</div>
            <div className="text-sm font-black font-mono tabular-nums text-slate-900 dark:text-white mt-0.5">
              {liveCounts.items.toLocaleString('en-US')}
            </div>
          </div>
          <div className="px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-800">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">انبارها</div>
            <div className="text-sm font-black font-mono tabular-nums text-slate-900 dark:text-white mt-0.5">
              {liveCounts.warehouses.toLocaleString('en-US')}
            </div>
          </div>
          <div className="px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-800">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">اسناد انبار</div>
            <div className="text-sm font-black font-mono tabular-nums text-slate-900 dark:text-white mt-0.5">
              {liveCounts.whDocs.toLocaleString('en-US')}
            </div>
          </div>
          <div className="px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-800">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">خطوط · BOM</div>
            <div className="text-sm font-black font-mono tabular-nums text-slate-900 dark:text-white mt-0.5">
              {liveCounts.prodLines} · {liveCounts.boms}
            </div>
          </div>
          <div className="px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-800 col-span-2 sm:col-span-1">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">سرفصل · سند مالی</div>
            <div className="text-sm font-black font-mono tabular-nums text-slate-900 dark:text-white mt-0.5">
              {liveCounts.coa} · {liveCounts.vouchers}
            </div>
          </div>
        </div>

        {isCompanyCompletelyEmpty && (
          <div className="px-3.5 py-2.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-800 dark:text-emerald-300 flex items-center gap-2">
            <CheckCircle2 size={15} className="shrink-0" />
            <span>
              این شرکت اکنون ۱۰۰٪ خام و خالی است (حتی بدون سرفصل پیش‌فرض). با خیال راحت مرحله ۱ تا ۶ را یکی‌یکی پیش‌نمایش بگیرید و تایید کنید.
            </span>
          </div>
        )}
      </div>

      {/* MOBILE / ANDROID HORIZONTAL STAGE SELECTOR */}
      <div className="lg:hidden overflow-x-auto pb-1 -mx-0.5 px-0.5">
        <div className="flex items-center gap-2 min-w-max">
          {STAGES.map(s => {
            const isConfirmed = stageStatuses[s.id]?.status === 'confirmed';
            const isActive = activeStage === s.id;
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => {
                  setActiveStage(s.id);
                  setConfirmClearStageOpen(false);
                  setErrorMsg(null);
                  setSuccessMsg(null);
                }}
                className={`min-h-[44px] px-3.5 py-2 rounded-lg border text-xs font-bold flex items-center gap-2 shrink-0 cursor-pointer transition-colors ${
                  isActive
                    ? 'bg-teal-600 text-white border-teal-600'
                    : isConfirmed
                    ? 'bg-emerald-50 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                    : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-800'
                }`}
              >
                {isConfirmed && !isActive && <CheckCircle2 size={14} className="text-emerald-600 dark:text-emerald-400" />}
                <span>{s.shortTitle}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* MAIN 2-COLUMN WORKSPACE (DESKTOP RAIL + LIVE PREVIEW PANEL) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Desktop Vertical 6-Stage Rail */}
        <aside className="hidden lg:block lg:col-span-3 bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-2.5 space-y-1.5 sticky top-3">
          <div className="px-2 py-1.5 text-[11px] font-bold text-slate-500 dark:text-slate-400">
            ترتیب ۶ مرحله مستقل کانورت
          </div>
          {STAGES.map(s => {
            const Icon = s.icon;
            const info = stageStatuses[s.id];
            const isConfirmed = info?.status === 'confirmed';
            const isActive = activeStage === s.id;

            return (
              <button
                key={s.id}
                type="button"
                onClick={() => {
                  setActiveStage(s.id);
                  setConfirmClearStageOpen(false);
                  setErrorMsg(null);
                  setSuccessMsg(null);
                }}
                className={`w-full text-right px-3 py-2.5 rounded-lg border transition-colors flex items-start gap-2.5 cursor-pointer ${
                  isActive
                    ? 'bg-teal-50 dark:bg-teal-950/40 border-teal-500 text-teal-950 dark:text-teal-100'
                    : 'bg-transparent border-transparent hover:bg-slate-50 dark:hover:bg-slate-800/60 text-slate-700 dark:text-slate-200'
                }`}
              >
                <div
                  className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 mt-0.5 text-xs font-mono font-black ${
                    isConfirmed
                      ? 'bg-emerald-600 text-white'
                      : isActive
                      ? 'bg-teal-600 text-white'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {isConfirmed ? <CheckCircle2 size={15} /> : s.stepNum}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-xs font-black truncate">{s.title}</span>
                    <Icon size={14} className={isActive ? 'text-teal-600 dark:text-teal-400 shrink-0' : 'text-slate-400 shrink-0'} />
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                    {isConfirmed
                      ? `تایید شده · ${info.confirmedAt ? new Date(info.confirmedAt).toLocaleTimeString('fa-IR', { hour: '2-digit', minute: '2-digit' }) : ''}`
                      : 'در انتظار پیش‌نمایش و تایید'}
                  </div>
                </div>
              </button>
            );
          })}
        </aside>

        {/* Active Stage Inspection & Confirm Panel */}
        <section className="lg:col-span-9 bg-white dark:bg-slate-900 sm:rounded-xl border-y sm:border border-slate-200 dark:border-slate-800 p-4 sm:p-5 space-y-4">
          {/* Stage Header + Primary Preview Trigger */}
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 pb-4 border-b border-slate-100 dark:border-slate-800">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                <span className="font-mono font-bold text-teal-700 dark:text-teal-400">
                  مرحله {stageMeta.stepNum} از {STAGES.length}
                </span>
                <span>·</span>
                <span>
                  {stageStatuses[activeStage]?.status === 'confirmed'
                    ? 'تایید و ذخیره شده در دلکام'
                    : 'هنوز نهایی نشده'}
                </span>
              </div>
              <h3 className="text-base font-black text-slate-900 dark:text-white">{stageMeta.title}</h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">{stageMeta.description}</p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => handlePreviewStage(activeStage)}
                disabled={loadingPreview || committingStage}
                className="min-h-[44px] px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-teal-600 dark:hover:bg-teal-700 text-white text-xs font-black flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 transition-colors"
              >
                {loadingPreview ? <RefreshCw size={15} className="animate-spin" /> : <Eye size={15} />}
                <span>
                  {loadingPreview
                    ? 'در حال خواندن از سایان...'
                    : activePreview
                    ? 'بروزرسانی پیش‌نمایش زنده'
                    : 'دریافت پیش‌نمایش زنده از سایان'}
                </span>
              </button>

              {openSubViewTab && (
                <button
                  type="button"
                  onClick={() => openSubViewTab(stageMeta.targetSubView)}
                  className="min-h-[44px] px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <ExternalLink size={14} />
                  <span>{stageMeta.targetLabel}</span>
                </button>
              )}
            </div>
          </div>

          {/* Feedback Alerts */}
          {errorMsg && (
            <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-800 dark:text-rose-200 flex items-start gap-2">
              <AlertTriangle size={16} className="shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}
          {successMsg && (
            <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-800 dark:text-emerald-200 flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2">
                <CheckCircle2 size={16} className="shrink-0" />
                <span>{successMsg}</span>
              </div>
              {nextStageDef && (
                <button
                  type="button"
                  onClick={() => {
                    setActiveStage(nextStageDef.id);
                    setSuccessMsg(null);
                    setErrorMsg(null);
                  }}
                  className="min-h-[36px] px-3 py-1 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-black flex items-center gap-1 cursor-pointer"
                >
                  <span>برو به مرحله {nextStageDef.stepNum}: {nextStageDef.title}</span>
                  <ChevronLeft size={14} />
                </button>
              )}
            </div>
          )}

          {/* EMPTY PREVIEW PROMPT */}
          {!activePreview && !loadingPreview && (
            <div className="py-10 px-4 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 text-center space-y-3">
              <Database size={28} className="mx-auto text-slate-400" />
              <div className="space-y-1 max-w-md mx-auto">
                <div className="text-sm font-black text-slate-800 dark:text-slate-100">
                  آماده خواندن پیش‌نمایش زنده «{stageMeta.title}» از سایان
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  این دکمه فقط به‌صورت خواندنی (Read-Only) از دیتابیس سایان استعلام می‌گیرد و تا زمانی که نتیجه را نبینید و تایید نکنید هیچ تغییری در دلکام اعمال نمی‌شود.
                </p>
              </div>
              <button
                type="button"
                onClick={() => handlePreviewStage(activeStage)}
                className="min-h-[44px] px-5 py-2.5 rounded-lg bg-teal-600 hover:bg-teal-700 text-white text-xs font-black inline-flex items-center gap-2 cursor-pointer"
              >
                <Eye size={15} />
                <span>دریافت پیش‌نمایش زنده مرحله {stageMeta.stepNum}</span>
              </button>
            </div>
          )}

          {/* LOADING STATE */}
          {loadingPreview && (
            <div className="py-12 text-center space-y-2">
              <RefreshCw size={24} className="mx-auto text-teal-600 animate-spin" />
              <div className="text-xs font-bold text-slate-600 dark:text-slate-300">
                در حال استعلام مستقیم و خواندنی از جداول سایان...
              </div>
            </div>
          )}

          {/* ================= STAGE 1: COMMODITY GROUPS TREE ================= */}
          {!loadingPreview && activeStage === 'commodity_groups' && activePreview && (
            <div className="space-y-4">
              {/* Source Strategy Selector with Live Comparison Counts */}
              <div className="space-y-2">
                <div className="text-xs font-bold text-slate-700 dark:text-slate-200">
                  انتخاب منبع درخت گروه کالاها در سایان (منبع فعال: <span className="font-mono text-teal-700 dark:text-teal-400">{activePreview.effectiveSource}</span>)
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-2">
                  {[
                    { id: 'auto' as const, label: 'انتخاب هوشمند خودکار', desc: 'بهترین درخت چندسطحی واقعی' },
                    ...(activePreview.availableSources || []).map((src: any) => ({
                      id: src.id as 'gnr03_coding' | 'ind02_tree' | 'act07_17',
                      label: src.label,
                      desc: `${src.rootCount} سرگروه · ${src.subGroupCount} زیرگروه · عمق ${src.maxDepth}`
                    }))
                  ].map(opt => {
                    const isSelected = groupSourceMode === opt.id;
                    const isEffective = activePreview.effectiveSource === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          setGroupSourceMode(opt.id);
                          handlePreviewStage('commodity_groups', { sourceMode: opt.id });
                        }}
                        className={`text-right p-3 rounded-lg border transition-colors cursor-pointer ${
                          isSelected || (groupSourceMode === 'auto' && isEffective)
                            ? 'border-teal-500 bg-teal-50/70 dark:bg-teal-950/30'
                            : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/40'
                        }`}
                      >
                        <div className="text-xs font-black text-slate-900 dark:text-white truncate">{opt.label}</div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums mt-1">{opt.desc}</div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Tree Stats + Search + Expand/Collapse */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <div className="text-xs text-slate-600 dark:text-slate-300 tabular-nums">
                  کل گروه‌ها: <strong className="font-mono">{activePreview.stats?.total || 0}</strong> · سرگروه اصلی:{' '}
                  <strong className="font-mono text-teal-700 dark:text-teal-400">{activePreview.stats?.rootCount || 0}</strong> · زیرگروه:{' '}
                  <strong className="font-mono">{activePreview.stats?.subGroupCount || 0}</strong> · عمق درخت:{' '}
                  <strong className="font-mono">{activePreview.stats?.maxDepth || 0}</strong>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setExpandedGroupIds(new Set((activePreview.groups || []).map((g: any) => g.id)))}
                    className="min-h-[36px] px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    باز کردن همه
                  </button>
                  <button
                    type="button"
                    onClick={() => setExpandedGroupIds(new Set())}
                    className="min-h-[36px] px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    بستن همه
                  </button>
                </div>
              </div>

              <div className="relative">
                <Search size={15} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={groupSearch}
                  onChange={e => setGroupSearch(e.target.value)}
                  placeholder="جستجو در درخت گروه کالاها (مثلاً: کش، پلی استر، DTY یا کد گروه)..."
                  className="w-full min-h-[42px] pr-9 pl-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 text-xs text-slate-900 dark:text-white"
                />
              </div>

              {/* Interactive Tree Inspector */}
              <div className="max-h-[420px] overflow-y-auto pr-1 custom-scrollbar">
                {(activePreview.groups || []).length === 0 ? (
                  <div className="py-8 text-center text-xs text-slate-500">
                    در این منبع گروه کالایی یافت نشد. یکی دیگر از منابع بالا را انتخاب کنید.
                  </div>
                ) : (
                  renderGroupTreeBranch('__ROOT__', 0)
                )}
              </div>
            </div>
          )}

          {/* ================= STAGE 2: ITEMS LIST ================= */}
          {!loadingPreview && activeStage === 'items' && activePreview && (
            <div className="space-y-4">
              {Number(activePreview.confirmedGroupsCount || 0) === 0 && (
                <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-xs text-amber-800 dark:text-amber-300 flex items-start gap-2">
                  <AlertTriangle size={16} className="shrink-0 mt-0.5" />
                  <span>
                    هنوز هیچ گروه کالایی از مرحله ۱ تایید نشده است. توصیه می‌شود ابتدا مرحله ۱ (درخت گروه کالاها) را تایید کنید تا کالاها دقیقاً زیر گروه خودشان قرار بگیرند.
                  </span>
                </div>
              )}

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-800">
                  <div className="text-[11px] text-slate-500">کل کالاهای یافت‌شده</div>
                  <div className="text-base font-black font-mono tabular-nums mt-0.5">
                    {(activePreview.stats?.total || 0).toLocaleString('en-US')}
                  </div>
                </div>
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-800">
                  <div className="text-[11px] text-slate-500">متصل به گروه مرحله ۱</div>
                  <div className="text-base font-black font-mono tabular-nums text-emerald-700 dark:text-emerald-400 mt-0.5">
                    {(activePreview.stats?.matchedGroupCount || 0).toLocaleString('en-US')}
                  </div>
                </div>
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-800">
                  <div className="text-[11px] text-slate-500">بدون گروه متصل</div>
                  <div className="text-base font-black font-mono tabular-nums text-amber-700 dark:text-amber-400 mt-0.5">
                    {(activePreview.stats?.unmatchedGroupCount || 0).toLocaleString('en-US')}
                  </div>
                </div>
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-800">
                  <div className="text-[11px] text-slate-500">قطعات یدکی (03*)</div>
                  <div className="text-base font-black font-mono tabular-nums mt-0.5">
                    {(activePreview.stats?.partsItemsCount || 0).toLocaleString('en-US')}
                  </div>
                </div>
              </div>

              <div className="relative">
                <Search size={15} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={itemSearch}
                  onChange={e => setItemSearch(e.target.value)}
                  placeholder="جستجو در پیش‌نمایش کالاها (کد کالا، نام کالا یا نام گروه)..."
                  className="w-full min-h-[42px] pr-9 pl-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 text-xs text-slate-900 dark:text-white"
                />
              </div>

              <div className="overflow-x-auto max-h-[380px] border border-slate-200 dark:border-slate-800 rounded-lg">
                <table className="w-full text-right text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 sticky top-0">
                    <tr>
                      <th className="py-2.5 px-3 font-bold">کد کالا</th>
                      <th className="py-2.5 px-3 font-bold">نام کالا</th>
                      <th className="py-2.5 px-3 font-bold">واحد</th>
                      <th className="py-2.5 px-3 font-bold">گروه متصل (مرحله ۱)</th>
                      <th className="py-2.5 px-3 font-bold">دسته</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {filteredStage2Items.map((it: any) => (
                      <tr key={it.code} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                        <td className="py-2 px-3 font-mono tabular-nums font-bold text-teal-700 dark:text-teal-400">
                          {it.code}
                        </td>
                        <td className="py-2 px-3 font-medium text-slate-800 dark:text-slate-100">{it.name}</td>
                        <td className="py-2 px-3 text-slate-500">{it.unit}</td>
                        <td className="py-2 px-3 text-slate-600 dark:text-slate-300">
                          {it.groupName ? `${it.groupCode} · ${it.groupName}` : '— بدون گروه'}
                        </td>
                        <td className="py-2 px-3 text-slate-500">
                          {ITEM_CATEGORY_LABELS[it.category] || it.category}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="text-[11px] text-slate-500 tabular-nums">
                نمایش {filteredStage2Items.length} نمونه از کل {(activePreview.totalItemsAvailable || 0).toLocaleString('en-US')} کالا — در زمان تایید، کل کالاهای واقعی ثبت می‌شوند.
              </div>
            </div>
          )}

          {/* ================= STAGE 3: ALL REAL WAREHOUSES WITH CHECKBOXES ================= */}
          {!loadingPreview && activeStage === 'warehouses' && activePreview && (
            <div className="space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="text-xs text-slate-600 dark:text-slate-300 tabular-nums">
                  تعداد کل انبارهای واقعی سایان: <strong className="font-mono">{activePreview.stats?.total || 0}</strong> ·
                  انتخاب‌شده برای ورود به دلکام:{' '}
                  <strong className="font-mono text-teal-700 dark:text-teal-400">{selectedWhCodes.size}</strong>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setSelectedWhCodes(new Set((activePreview.warehouses || []).map((w: any) => w.code)))}
                    className="min-h-[36px] px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-bold hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    انتخاب همه
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setSelectedWhCodes(
                        new Set(
                          (activePreview.warehouses || [])
                            .filter((w: any) => Number(w.docsCountInActiveFy || 0) > 0)
                            .map((w: any) => w.code)
                        )
                      )
                    }
                    className="min-h-[36px] px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-bold hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    فقط دارای سند در {activePreview.fiscalYearShamsi || '1405'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedWhCodes(new Set())}
                    className="min-h-[36px] px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-bold hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    لغو همه
                  </button>
                </div>
              </div>

              <div className="space-y-2">
                {(activePreview.warehouses || []).map((w: any) => {
                  const checked = selectedWhCodes.has(w.code);
                  const currentType = whTypeOverrides[w.code] || w.type || 'GENERAL';
                  return (
                    <div
                      key={w.code}
                      className={`p-3 rounded-lg border transition-colors flex flex-col md:flex-row md:items-center justify-between gap-3 ${
                        checked
                          ? 'border-teal-500/70 bg-teal-50/40 dark:bg-teal-950/20'
                          : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 opacity-75'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedWhCodes(prev => {
                            const next = new Set(prev);
                            if (next.has(w.code)) next.delete(w.code);
                            else next.add(w.code);
                            return next;
                          });
                        }}
                        className="flex items-start gap-3 text-right flex-1 min-w-0 cursor-pointer"
                      >
                        <span className="mt-0.5 text-teal-600 dark:text-teal-400 shrink-0">
                          {checked ? <CheckSquare size={18} /> : <Square size={18} className="text-slate-400" />}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-mono font-black text-xs text-teal-700 dark:text-teal-400 tabular-nums">
                              کد {w.code}
                            </span>
                            <span className="text-sm font-black text-slate-900 dark:text-white">{w.name}</span>
                            {!w.isActiveInSayan && (
                              <span className="text-[11px] text-amber-700 dark:text-amber-400">· غیرفعال در سایان</span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                            اسناد سال {activePreview.fiscalYearShamsi || '1405'}: {Number(w.docsCountInActiveFy || 0).toLocaleString('en-US')} سند ·
                            اقلام فعال: {Number(w.activeItemsCountInActiveFy || 0).toLocaleString('en-US')} کالا
                            {w.location ? ` · موقعیت: ${w.location}` : ''}
                          </div>
                        </div>
                      </button>

                      <div className="flex items-center gap-2 shrink-0 mr-7 md:mr-0">
                        <label className="text-[11px] text-slate-500 shrink-0">نوع انبار:</label>
                        <select
                          value={currentType}
                          onChange={e =>
                            setWhTypeOverrides(prev => ({ ...prev, [w.code]: e.target.value as ErpWarehouseType }))
                          }
                          className="min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-bold text-slate-800 dark:text-slate-100"
                        >
                          {WAREHOUSE_TYPE_OPTIONS.map(opt => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  );
                })}
              </div>

              <label className="flex items-center gap-2.5 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={createAutoWhGroups}
                  onChange={e => setCreateAutoWhGroups(e.target.checked)}
                  className="w-4 h-4 accent-teal-600 rounded"
                />
                <span>
                  ساخت گروه‌بندی خودکار انبارها بر اساس نوع (در صورت خاموش بودن، هیچ گروه خالی WHG ساخته نمی‌شود و همه انبارها تمیز در ریشه قرار می‌گیرند)
                </span>
              </label>
            </div>
          )}

          {/* ================= STAGE 4: WAREHOUSE DOCS & STOCK ================= */}
          {!loadingPreview && activeStage === 'warehouse_docs' && activePreview && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-800">
                  <div className="text-[11px] text-slate-500">سال مالی فعال سایان</div>
                  <div className="text-base font-black font-mono tabular-nums mt-0.5">
                    {activePreview.fiscalYearShamsi || '1405'}
                  </div>
                </div>
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-800">
                  <div className="text-[11px] text-slate-500">تعداد کل اسناد انبار</div>
                  <div className="text-base font-black font-mono tabular-nums text-teal-700 dark:text-teal-400 mt-0.5">
                    {(activePreview.stats?.totalDocs || 0).toLocaleString('en-US')}
                  </div>
                </div>
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-800 col-span-2 sm:col-span-1">
                  <div className="text-[11px] text-slate-500">جمع مانده خالص انبارها</div>
                  <div className="text-base font-black font-mono tabular-nums text-emerald-700 dark:text-emerald-400 mt-0.5" dir="ltr">
                    {Number(activePreview.stats?.totalNetStockQty || 0).toLocaleString('en-US')}
                  </div>
                </div>
              </div>

              {/* Per-Warehouse Summary */}
              <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg">
                <table className="w-full text-right text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300">
                    <tr>
                      <th className="py-2.5 px-3 font-bold">کد انبار</th>
                      <th className="py-2.5 px-3 font-bold">نام انبار</th>
                      <th className="py-2.5 px-3 font-bold">تعداد اسناد</th>
                      <th className="py-2.5 px-3 font-bold">اقلام دارای گردش</th>
                      <th className="py-2.5 px-3 font-bold">مانده خالص</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {(activePreview.warehouseSummary || []).map((w: any) => (
                      <tr key={w.code}>
                        <td className="py-2 px-3 font-mono font-bold text-teal-700 dark:text-teal-400">{w.code}</td>
                        <td className="py-2 px-3 font-bold">{w.name}</td>
                        <td className="py-2 px-3 font-mono tabular-nums">{Number(w.docsCount).toLocaleString('en-US')}</td>
                        <td className="py-2 px-3 font-mono tabular-nums">{Number(w.itemsCount).toLocaleString('en-US')}</td>
                        <td className="py-2 px-3 font-mono tabular-nums font-bold text-emerald-700 dark:text-emerald-400" dir="ltr">
                          {Number(w.netStockQty).toLocaleString('en-US')}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Operation Breakdown */}
              {(activePreview.opSummary || []).length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-xs font-bold text-slate-700 dark:text-slate-300">تفکیک نوع عملیات انبار (STR_TBL_006)</div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 text-xs">
                    {(activePreview.opSummary || []).map((op: any) => (
                      <div
                        key={op.opCode}
                        className="px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-800 flex items-center justify-between gap-2"
                      >
                        <span className="truncate">
                          <span className="font-mono font-bold text-teal-700 dark:text-teal-400 ml-1.5">{op.opCode}</span>
                          {op.opTitle}
                        </span>
                        <span className="font-mono tabular-nums font-bold shrink-0">{op.docsCount}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ================= STAGE 5: PRODUCTION ================= */}
          {!loadingPreview && activeStage === 'production' && activePreview && (
            <div className="space-y-4">
              <div className="grid grid-cols-3 gap-2 text-xs">
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-800">
                  <div className="text-[11px] text-slate-500">خطوط واقعی کشف‌شده</div>
                  <div className="text-base font-black font-mono tabular-nums mt-0.5">
                    {activePreview.stats?.linesCount || 0}
                  </div>
                </div>
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-800">
                  <div className="text-[11px] text-slate-500">اسناد تولید سال {activePreview.fiscalYearShamsi || '1405'}</div>
                  <div className="text-base font-black font-mono tabular-nums text-teal-700 dark:text-teal-400 mt-0.5">
                    {(activePreview.stats?.totalProductionDocs || 0).toLocaleString('en-US')}
                  </div>
                </div>
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-800">
                  <div className="text-[11px] text-slate-500">فرمول‌های ساخت (BOM)</div>
                  <div className="text-base font-black font-mono tabular-nums mt-0.5">
                    {(activePreview.stats?.bomRecipesCount || 0).toLocaleString('en-US')}
                  </div>
                </div>
              </div>

              <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg">
                <table className="w-full text-right text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300">
                    <tr>
                      <th className="py-2.5 px-3 font-bold">کد عملیات</th>
                      <th className="py-2.5 px-3 font-bold">نام خط تولید</th>
                      <th className="py-2.5 px-3 font-bold">عنوان عملیات سایان</th>
                      <th className="py-2.5 px-3 font-bold">تعداد سند</th>
                      <th className="py-2.5 px-3 font-bold">جمع مقدار (Kg)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {(activePreview.discoveredLines || []).map((ln: any) => (
                      <tr key={ln.opCode}>
                        <td className="py-2 px-3 font-mono font-bold text-teal-700 dark:text-teal-400">{ln.opCode}</td>
                        <td className="py-2 px-3 font-bold">{ln.lineName}</td>
                        <td className="py-2 px-3 text-slate-500">{ln.opTitle}</td>
                        <td className="py-2 px-3 font-mono tabular-nums">{Number(ln.docsCount).toLocaleString('en-US')}</td>
                        <td className="py-2 px-3 font-mono tabular-nums font-bold" dir="ltr">
                          {Number(ln.totalQtyKg).toLocaleString('en-US')}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* ================= STAGE 6: ACCOUNTING ================= */}
          {!loadingPreview && activeStage === 'accounting' && activePreview && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs">
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-800">
                  <div className="text-[11px] text-slate-500">گروه حساب</div>
                  <div className="text-base font-black font-mono tabular-nums mt-0.5">{activePreview.stats?.groupsCount || 0}</div>
                </div>
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-800">
                  <div className="text-[11px] text-slate-500">سرفصل کل</div>
                  <div className="text-base font-black font-mono tabular-nums mt-0.5">{activePreview.stats?.kolCount || 0}</div>
                </div>
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-800">
                  <div className="text-[11px] text-slate-500">سرفصل معین</div>
                  <div className="text-base font-black font-mono tabular-nums mt-0.5">{activePreview.stats?.moeinCount || 0}</div>
                </div>
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-800">
                  <div className="text-[11px] text-slate-500">حساب تفصیل</div>
                  <div className="text-base font-black font-mono tabular-nums mt-0.5">{(activePreview.stats?.tafsiliCount || 0).toLocaleString('en-US')}</div>
                </div>
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-800 col-span-2 sm:col-span-1">
                  <div className="text-[11px] text-slate-500">اسناد سال {activePreview.fiscalYearShamsi || '1405'}</div>
                  <div className="text-base font-black font-mono tabular-nums text-teal-700 dark:text-teal-400 mt-0.5">
                    {(activePreview.stats?.totalVouchers || 0).toLocaleString('en-US')}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 space-y-2">
                  <div className="font-bold text-slate-700 dark:text-slate-200">تفکیک نوع اسناد سایان</div>
                  {(activePreview.byType || []).map((t: any) => (
                    <div key={t.code} className="flex items-center justify-between text-xs py-1 border-b border-slate-100 dark:border-slate-800 last:border-0">
                      <span>{t.label}</span>
                      <span className="font-mono tabular-nums font-bold">{Number(t.docsCount).toLocaleString('en-US')}</span>
                    </div>
                  ))}
                </div>
                <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 space-y-2">
                  <div className="font-bold text-slate-700 dark:text-slate-200">تفکیک صادرشده از ماژول</div>
                  {(activePreview.bySource || []).map((m: any) => (
                    <div key={m.code} className="flex items-center justify-between text-xs py-1 border-b border-slate-100 dark:border-slate-800 last:border-0">
                      <span>{m.label}</span>
                      <span className="font-mono tabular-nums font-bold">{Number(m.docsCount).toLocaleString('en-US')}</span>
                    </div>
                  ))}
                </div>
              </div>

              {(activePreview.sampleVouchers || []).length > 0 && (
                <div className="overflow-x-auto max-h-[300px] border border-slate-200 dark:border-slate-800 rounded-lg">
                  <table className="w-full text-right text-xs">
                    <thead className="bg-slate-50 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 sticky top-0">
                      <tr>
                        <th className="py-2 px-3 font-bold">شماره سند</th>
                        <th className="py-2 px-3 font-bold">تاریخ</th>
                        <th className="py-2 px-3 font-bold">نوع</th>
                        <th className="py-2 px-3 font-bold">صادرشده از</th>
                        <th className="py-2 px-3 font-bold">بدهکار</th>
                        <th className="py-2 px-3 font-bold">بستانکار</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {(activePreview.sampleVouchers || []).slice(0, 30).map((v: any) => (
                        <tr key={`${v.archiveCode}_${v.voucherNo}`}>
                          <td className="py-2 px-3 font-mono font-bold text-teal-700 dark:text-teal-400">{v.voucherNo}</td>
                          <td className="py-2 px-3 font-mono tabular-nums">{v.dateJalali}</td>
                          <td className="py-2 px-3">{v.typeLabel}</td>
                          <td className="py-2 px-3 text-slate-500">{v.sourceLabel}</td>
                          <td className="py-2 px-3 font-mono tabular-nums" dir="ltr">
                            {Number(v.totalDebit || 0).toLocaleString('en-US')}
                          </td>
                          <td className="py-2 px-3 font-mono tabular-nums" dir="ltr">
                            {Number(v.totalCredit || 0).toLocaleString('en-US')}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* ================= STAGE ACTION FOOTER (CONFIRM / CLEAR ISOLATED) ================= */}
          <div className="pt-4 border-t border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            {/* Left: Isolated Clear Single Stage */}
            <div>
              {!confirmClearStageOpen ? (
                <button
                  type="button"
                  onClick={() => setConfirmClearStageOpen(true)}
                  disabled={clearingStage || committingStage}
                  className="min-h-[44px] px-3.5 py-2 rounded-lg border border-rose-200 dark:border-rose-900 text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Trash2 size={14} />
                  <span>پاکسازی فقط مرحله {stageMeta.stepNum}</span>
                </button>
              ) : (
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-xs font-bold text-rose-700 dark:text-rose-300">
                    فقط داده‌های «{stageMeta.title}» پاک شود؟
                  </span>
                  <button
                    type="button"
                    onClick={handleClearSingleStage}
                    disabled={clearingStage}
                    className="min-h-[38px] px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-black cursor-pointer"
                  >
                    {clearingStage ? 'در حال پاکسازی...' : 'بله، پاک شود'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClearStageOpen(false)}
                    className="min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-bold cursor-pointer"
                  >
                    انصراف
                  </button>
                </div>
              )}
            </div>

            {/* Right: Final Stage Confirm Button */}
            <div className="flex items-center gap-2 flex-wrap justify-end">
              {stageMeta.stepNum > 1 && (
                <button
                  type="button"
                  onClick={() => setActiveStage(STAGES[stageMeta.stepNum - 2].id)}
                  className="min-h-[44px] px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-1 cursor-pointer"
                >
                  <ChevronRight size={14} />
                  <span>مرحله قبل</span>
                </button>
              )}

              <button
                type="button"
                onClick={handleCommitStage}
                disabled={!activePreview || committingStage || loadingPreview || (activeStage === 'warehouses' && selectedWhCodes.size === 0)}
                className="min-h-[44px] px-5 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 dark:disabled:bg-slate-800 disabled:text-slate-500 text-white text-xs font-black flex items-center justify-center gap-2 cursor-pointer transition-colors"
              >
                {committingStage ? <RefreshCw size={15} className="animate-spin" /> : <CheckCircle2 size={15} />}
                <span>
                  {committingStage
                    ? 'در حال ثبت نهایی در دیتابیس دلکام...'
                    : `تایید و ذخیره نهایی مرحله ${stageMeta.stepNum} (${stageMeta.title})`}
                </span>
              </button>
            </div>
          </div>
        </section>
      </div>

      {/* STEP 0: 100% RAW EMPTY RESET CONFIRMATION MODAL */}
      {showRawResetModal && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 max-w-lg w-full p-5 space-y-4 shadow-xl">
            <div className="flex items-start gap-3">
              <div className="w-11 h-11 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 flex items-center justify-center text-rose-600 dark:text-rose-400 shrink-0">
                <ShieldAlert size={22} />
              </div>
              <div>
                <h3 className="text-sm font-black text-slate-900 dark:text-white">
                  خام‌سازی ۱۰۰٪ بخش حسابداری و انبار شرکت «{selectedCompany.name}»
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                  قبل از پاکسازی، یک بکاپ ایمنی خودکار در آرشیو همین شرکت ذخیره می‌شود. سپس کل داده‌های این شرکت به وضعیت ۱۰۰٪ خالی برمی‌گردد:
                </p>
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-xs text-slate-700 dark:text-slate-200 space-y-1.5 leading-relaxed">
              <div>• صفر شدن کامل گروه کالاها، کالاها، انبارها، گروه‌های انبار، اسناد انبار و کارتن‌ها</div>
              <div>• صفر شدن کامل خطوط تولید، فرمول‌های BOM، اسناد تولید، سرفصل‌های حسابداری (حتی پیش‌فرض‌ها) و اسناد مالی</div>
              <div>• متوقف شدن تمام سینک‌های خودکار لایو سایان برای جلوگیری از بازگشت داده‌های قبلی</div>
              <div className="font-bold text-emerald-700 dark:text-emerald-400 pt-1">
                دیتابیس سایر شرکت‌ها، کاربران، سفارشات، چت‌ها و تنظیمات اصلی دلکام ۱۰۰٪ محفوظ می‌ماند.
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setShowRawResetModal(false)}
                disabled={resettingCompany}
                className="min-h-[44px] px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 cursor-pointer"
              >
                انصراف
              </button>
              <button
                type="button"
                onClick={handleExecuteRawReset}
                disabled={resettingCompany}
                className="min-h-[44px] px-5 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-black flex items-center gap-2 cursor-pointer disabled:opacity-50"
              >
                {resettingCompany ? <RefreshCw size={14} className="animate-spin" /> : <Trash2 size={14} />}
                <span>{resettingCompany ? 'در حال خام‌سازی ۱۰۰٪...' : 'بله، ۱۰۰٪ خام و صفر شود'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
