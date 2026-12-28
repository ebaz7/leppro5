import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Banknote,
  Barcode,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Database,
  Download,
  ExternalLink,
  Eye,
  Factory,
  FileSpreadsheet,
  FolderTree,
  GitBranch,
  HelpCircle,
  Landmark,
  Layers,
  Package,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  ShieldAlert,
  ShoppingBag,
  SlidersHorizontal,
  Square,
  Trash2,
  Users,
  Warehouse as WarehouseIcon
} from 'lucide-react';
import { apiCall, getAuthToken, getEffectiveApiUrl } from '../../services/apiService';
import { User } from '../../types';
import {
  ErpCompanySummary,
  ErpSubViewId,
  ErpWarehouseType,
  IndustrialErpState,
  SayanFieldMappingRule,
  SayanSchemaBlueprint,
  SayanStageMappingProfile
} from './types';
import { SayanTenStageLiveSyncPanel, type TenStageLiveSyncStatusResponse } from './SayanTenStageLiveSyncPanel';

export type StagedMigrationStageId =
  | 'commodity_groups'
  | 'items'
  | 'warehouses'
  | 'warehouse_docs'
  | 'cartons_weighbridge'
  | 'production'
  | 'sales_orders_trade'
  | 'accounting'
  | 'treasury_cheques'
  | 'payroll_fixed_assets';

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
    description: 'دریافت اسناد انبار و موجودی سال مالی جاری صرفاً برای انبارهای تاییدشده با شناسه یکتای سایان',
    targetSubView: 'wh_archive',
    targetLabel: 'مشاهده بایگانی اسناد انبار',
    icon: FileSpreadsheet
  },
  {
    id: 'cartons_weighbridge',
    stepNum: 5,
    title: 'سریال کارتن‌ها، بارکد و باسکول',
    shortTitle: '۵. کارتن و باسکول',
    description: 'استخراج سریال کارتن‌ها، بارکدهای کالا و توزین خطوط تولید با حفظ لیبل‌های دستی دلکام',
    targetSubView: 'prd_line_perf',
    targetLabel: 'مشاهده کارتن‌ها و باسکول',
    icon: Barcode
  },
  {
    id: 'production',
    stepNum: 6,
    title: 'تولید، خطوط و BOM',
    shortTitle: '۶. تولید و BOM',
    description: 'استخراج مستقل خطوط واقعی تولید، فرمول‌های ساخت (BOM) و اسناد تولید بدون دستکاری انبارها',
    targetSubView: 'prd_lines',
    targetLabel: 'مشاهده خطوط تولید',
    icon: Factory
  },
  {
    id: 'sales_orders_trade',
    stepNum: 7,
    title: 'سفارشات، حواله‌ها و خرید و فروش',
    shortTitle: '۷. فروش و سفارشات',
    description: 'ورود کامل سفارشات، حواله‌های خروج و فاکتورهای خرید و فروش ۱۴۰۵ با جلوگیری از دوباره‌شماری',
    targetSubView: 'com_sales',
    targetLabel: 'مشاهده اسناد خرید و فروش',
    icon: ShoppingBag
  },
  {
    id: 'accounting',
    stepNum: 8,
    title: 'مالی، سرفصل‌ها و اسناد',
    shortTitle: '۸. مالی و اسناد',
    description: 'استخراج کامل سرفصل‌های کل/معین/تفصیل، اشخاص و اسناد متوازن حسابداری سال ۱۴۰۵ سایان',
    targetSubView: 'fin_chart',
    targetLabel: 'مشاهده سرفصل‌ها و اسناد مالی',
    icon: Landmark
  },
  {
    id: 'treasury_cheques',
    stepNum: 9,
    title: 'خزانه‌داری، چک‌ها، صندوق و بانک',
    shortTitle: '۹. خزانه و چک‌ها',
    description: 'شناسایی حساب‌های بانکی و صندوق‌ها و استخراج رسید، پرداخت و چک‌های صیادی دریافتی و پرداختی',
    targetSubView: 'trs_banks',
    targetLabel: 'مشاهده خزانه‌داری و چک‌ها',
    icon: Banknote
  },
  {
    id: 'payroll_fixed_assets',
    stepNum: 10,
    title: 'حقوق و دستمزد و دارایی ثابت',
    shortTitle: '۱۰. حقوق و اموال',
    description: 'استخراج پرونده پرسنل، فیش‌های حقوقی ثبت‌شده و سرفصل‌های دارایی ثابت و ماشین‌آلات',
    targetSubView: 'pay_employees',
    targetLabel: 'مشاهده پرسنل و دارایی ثابت',
    icon: Users
  }
];

const WAREHOUSE_TYPE_OPTIONS: { value: ErpWarehouseType; label: string }[] = [
  { value: 'FINISHED_YARN', label: 'انبار محصول نهایی / فروش' },
  { value: 'PRODUCTION_FLOOR', label: 'انبار تولید (پای خط)' },
  { value: 'RAW_MATERIAL', label: 'انبار مواد اولیه' },
  { value: 'PACKAGING', label: 'انبار ملزومات، قطعات و بسته‌بندی' },
  { value: 'WASTE', label: 'انبار ضایعات' },
  { value: 'GENERAL', label: 'انبار عمومی' }
];

const ITEM_CATEGORY_LABELS: Record<string, string> = {
  RAW_MATERIAL: 'مواد اولیه',
  FINISHED_YARN: 'نخ و محصول نهایی',
  FINISHED_GOOD: 'محصول نهایی',
  SEMI_FINISHED: 'نیمه‌ساخته',
  PACKAGING: 'بسته‌بندی و ملزومات',
  SPARE_PART: 'قطعات یدکی',
  WASTE: 'ضایعات'
};

const TRANSFORM_RULE_OPTIONS: { value: SayanFieldMappingRule['transformRule']; label: string }[] = [
  { value: 'direct', label: 'انتقال مستقیم مقدار' },
  { value: 'jalali_date', label: 'تبدیل تاریخ میلادی به شمسی' },
  { value: 'number_en', label: 'تبدیل عدد و ارقام استاندارد' },
  { value: 'lookup_group', label: 'تطبیق با درخت گروه کالا' },
  { value: 'lookup_warehouse', label: 'تطبیق با کد انبار تاییدشده' },
  { value: 'serial_tag', label: 'شناسه یکتای ضدتکرار (۱۴۰۵)' },
  { value: 'debit_credit_balance', label: 'کنترل توازن بدهکار و بستانکار' },
  { value: 'custom_note', label: 'توضیحات تکمیلی' }
];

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

  // Schema Discovery & Mapping Workbench State
  const [scanningSchema, setScanningSchema] = useState<boolean>(false);
  const [blueprintExpanded, setBlueprintExpanded] = useState<boolean>(false);
  const [blueprintTab, setBlueprintTab] = useState<'domains' | 'tables' | 'fks' | 'questions'>('domains');
  const [mappingEditorOpen, setMappingEditorOpen] = useState<boolean>(true);
  const [savingMapping, setSavingMapping] = useState<boolean>(false);
  const [editedMappingByStage, setEditedMappingByStage] = useState<Record<string, SayanStageMappingProfile>>({});
  const [questionAnswers, setQuestionAnswers] = useState<Record<string, string>>(
    () => erpState.cutoverConfig?.sayanStagedMigration?.questionAnswers || {}
  );

  // Step 0 Reset inline modal
  const [showRawResetModal, setShowRawResetModal] = useState<boolean>(false);
  const [resettingCompany, setResettingCompany] = useState<boolean>(false);

  // Stage 1 controls
  const [groupSourceMode, setGroupSourceMode] = useState<'auto' | 'gnr03_coding' | 'ind02_tree' | 'act07_17'>('auto');
  const [groupSearch, setGroupSearch] = useState<string>('');
  const [expandedGroupIds, setExpandedGroupIds] = useState<Set<string>>(new Set());

  // Stage 2 controls
  const [itemSearch, setItemSearch] = useState<string>('');
  const [formulaSearch, setFormulaSearch] = useState<string>('');
  const [formulaFilterMode, setFormulaFilterMode] = useState<'all' | 'with_bom' | 'with_item'>('all');
  const [expandedFormulaCode, setExpandedFormulaCode] = useState<string>('');

  // Stage 3 controls
  const [selectedWhCodes, setSelectedWhCodes] = useState<Set<string>>(new Set());
  const [whTypeOverrides, setWhTypeOverrides] = useState<Record<string, ErpWarehouseType>>({});
  const [createAutoWhGroups, setCreateAutoWhGroups] = useState<boolean>(false);

  // Stage 4 controls
  const [expandedStage4WhCode, setExpandedStage4WhCode] = useState<string | null>('11');

  // Stage 7, 9, 10 controls
  const [stage7PreviewTab, setStage7PreviewTab] = useState<'ops' | 'trade' | 'remittances' | 'orders'>('ops');
  const [stage9PreviewTab, setStage9PreviewTab] = useState<'ops' | 'cheques' | 'docs' | 'banks'>('ops');
  const [stage10PreviewTab, setStage10PreviewTab] = useState<'monthly' | 'slips' | 'employees' | 'assets'>('monthly');

  const [serverLiveStatus, setServerLiveStatus] = useState<TenStageLiveSyncStatusResponse | null>(null);
  const autoSyncedServerRevRef = React.useRef<number>(0);

  useEffect(() => {
    setServerLiveStatus(null);
    autoSyncedServerRevRef.current = 0;
  }, [selectedCompany.id]);

  const stageMeta = STAGES.find(s => s.id === activeStage) || STAGES[0];
  const stagedConfig = erpState.cutoverConfig?.sayanStagedMigration;
  const schemaBlueprint: SayanSchemaBlueprint | null = stagedConfig?.schemaBlueprint || null;
  const stageStatuses = useMemo(() => {
    const localStages = stagedConfig?.stages || {};
    const serverStages = serverLiveStatus?.stagedMigrationStages || {};
    if (!serverLiveStatus || serverLiveStatus.companyId !== selectedCompany.id) {
      return localStages;
    }
    const serverRev = Number(serverLiveStatus.revision || 0);
    const localRev = Number(erpState._revision || 0);
    return serverRev >= localRev
      ? { ...localStages, ...serverStages }
      : { ...serverStages, ...localStages };
  }, [stagedConfig?.stages, serverLiveStatus, selectedCompany.id, erpState._revision]);
  const activePreview = previewByStage[activeStage] || null;

  useEffect(() => {
    if (stagedConfig?.questionAnswers) {
      setQuestionAnswers(stagedConfig.questionAnswers);
    }
  }, [stagedConfig?.questionAnswers]);

  const handleServerStatusLoaded = React.useCallback(
    (status: TenStageLiveSyncStatusResponse) => {
      if (!status || status.companyId !== selectedCompany.id) return;
      setServerLiveStatus(status);
      const serverRev = Number(status.revision || 0);
      const localRev = Number(erpState._revision || 0);
      if (
        serverRev > 0 &&
        localRev > 0 &&
        serverRev > localRev &&
        autoSyncedServerRevRef.current < serverRev &&
        onForceReloadFromServer
      ) {
        autoSyncedServerRevRef.current = serverRev;
        void onForceReloadFromServer();
      }
    },
    [selectedCompany.id, erpState._revision, onForceReloadFromServer]
  );

  const activeMappingProfile: SayanStageMappingProfile = useMemo(() => {
    if (editedMappingByStage[activeStage]) return editedMappingByStage[activeStage];
    if (activePreview?.mappingProfile) return activePreview.mappingProfile;
    const saved = stagedConfig?.mappingProfiles?.[activeStage];
    if (saved) return saved;
    const bpDefault = schemaBlueprint?.defaultMappingProfiles?.[activeStage];
    if (bpDefault) return bpDefault;
    return { stageId: activeStage, activeFyOnly: true, fieldMappings: [] };
  }, [activeStage, editedMappingByStage, activePreview, stagedConfig, schemaBlueprint]);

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

  const liveCounts = useMemo(() => {
    const sc =
      serverLiveStatus && serverLiveStatus.companyId === selectedCompany.id
        ? serverLiveStatus.collectionCounts || null
        : null;
    const pick = (key: string, localLen: number) =>
      sc && typeof sc[key] === 'number' ? sc[key] : localLen;
    return {
      groups: pick('commodityGroups', (erpState.commodityGroups || []).length),
      items: pick('items', (erpState.items || []).length),
      warehouses: pick('warehouses', (erpState.warehouses || []).length),
      whDocs: pick('warehouseDocuments', (erpState.warehouseDocuments || []).length),
      cartons: pick('cartonLabels', (erpState.cartonLabels || []).length),
      prodLines: pick('productionLines', (erpState.productionLines || []).length),
      tradeDocs: pick('tradeDocs', (erpState.tradeDocs || []).length),
      coa: pick('chartOfAccounts', (erpState.chartOfAccounts || []).length),
      vouchers: pick('vouchers', (erpState.vouchers || []).length),
      treasuryDocs: pick('treasuryDocs', (erpState.treasuryDocs || []).length),
      employeesAssets:
        pick('employees', (erpState.employees || []).length) +
        pick('fixedAssets', (erpState.fixedAssets || []).length)
    };
  }, [erpState, serverLiveStatus, selectedCompany.id]);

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

  // Discover live Sayan SQL schema, FKs & bidirectional blueprint
  const handleDiscoverSayanSchema = async () => {
    setScanningSchema(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await apiCall<{
        success: boolean;
        blueprint?: SayanSchemaBlueprint;
        state?: IndustrialErpState;
        message?: string;
        error?: string;
      }>('/industrial-erp/sayan-staged/discover-schema', 'POST', {
        companyId: selectedCompany.id,
        scannedBy: currentUser.fullName || currentUser.username || 'مدیر سیستم'
      });

      if (!res?.success || !res.blueprint) {
        throw new Error(res?.error || 'خطا در کشف ساختار زنده دیتابیس سایان');
      }

      if (res.state && onApplyAuthoritativeState) {
        onApplyAuthoritativeState(res.state);
      } else if (onForceReloadFromServer) {
        await onForceReloadFromServer();
      }

      setBlueprintExpanded(true);
      notify(
        'success',
        `اسکن کامل سایان انجام شد: ${res.blueprint.nonEmptyTables} جدول دارای داده (${Number(res.blueprint.totalRows || 0).toLocaleString('en-US')} رکورد) و ${res.blueprint.foreignKeysCount} ارتباط کشف گردید.`
      );
    } catch (err: any) {
      notify('error', err?.message || 'عدم امکان اسکن ساختار زنده دیتابیس سایان.');
    } finally {
      setScanningSchema(false);
    }
  };

  // Authenticated download of Blueprint Report (TXT or JSON)
  const handleDownloadBlueprintReport = async (format: 'txt' | 'json') => {
    try {
      const token = getAuthToken();
      const url = getEffectiveApiUrl(
        `/industrial-erp/sayan-staged/schema-report?companyId=${encodeURIComponent(selectedCompany.id)}&format=${format}`
      );
      const response = await fetch(url, {
        headers: token ? { Authorization: `Bearer ${token}` } : {}
      });
      if (!response.ok) {
        throw new Error('گزارش ساختار هنوز آماده نیست؛ ابتدا دکمه اسکن ساختار را بزنید.');
      }
      const blob = await response.blob();
      const downloadUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = downloadUrl;
      link.download = `sayan-delkam-schema-blueprint.${format}`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(downloadUrl);
    } catch (err: any) {
      notify('error', err?.message || 'خطا در دانلود گزارش ساختار سایان');
    }
  };

  // Save editable mapping profile for active stage
  const handleSaveStageMapping = async () => {
    setSavingMapping(true);
    setErrorMsg(null);
    try {
      const res = await apiCall<{
        success: boolean;
        state?: IndustrialErpState;
        mappingProfile?: SayanStageMappingProfile;
        message?: string;
        error?: string;
      }>('/industrial-erp/sayan-staged/save-mapping', 'POST', {
        companyId: selectedCompany.id,
        stage: activeStage,
        mappingProfile: activeMappingProfile,
        questionAnswers
      });
      if (!res?.success) throw new Error(res?.error || 'خطا در ذخیره نگاشت مرحله');
      if (res.state && onApplyAuthoritativeState) {
        onApplyAuthoritativeState(res.state);
      }
      notify('success', `نگاشت دوطرفه «${stageMeta.title}» ذخیره شد و در پیش‌نمایش و ثبت نهایی اعمال می‌شود.`);
    } catch (err: any) {
      notify('error', err?.message || 'خطا در ذخیره جدول نگاشت.');
    } finally {
      setSavingMapping(false);
    }
  };

  const updateMappingRule = (ruleId: string, patch: Partial<SayanFieldMappingRule>) => {
    setEditedMappingByStage(prev => {
      const current = prev[activeStage] || activeMappingProfile;
      const nextRules = (current.fieldMappings || []).map(rule =>
        rule.id === ruleId ? { ...rule, ...patch } : rule
      );
      return {
        ...prev,
        [activeStage]: { ...current, stageId: activeStage, fieldMappings: nextRules }
      };
    });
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
        options.sourceMode = questionAnswers.q_group_tree_source || groupSourceMode;
      }
      if (targetStage === 'warehouse_docs' && selectedWhCodes.size > 0 && !options.selectedWarehouseCodes) {
        options.selectedWarehouseCodes = Array.from(selectedWhCodes);
      }
      if (editedMappingByStage[targetStage]) {
        options.mappingProfile = editedMappingByStage[targetStage];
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

      if (res.preview.mappingProfile && !editedMappingByStage[targetStage]) {
        setEditedMappingByStage(prev => ({ ...prev, [targetStage]: res.preview.mappingProfile }));
      }

      if (targetStage === 'commodity_groups') {
        const roots = (res.preview.groups || []).filter((g: PreviewGroupNode) => !g.parentId);
        setExpandedGroupIds(new Set(roots.slice(0, 5).map((r: PreviewGroupNode) => r.id)));
      }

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
      const options: Record<string, any> = {
        mappingProfile: activeMappingProfile
      };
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

      let res = await apiCall<{
        success: boolean;
        async?: boolean;
        jobId?: string;
        job?: { status?: string; progressMessage?: string; result?: any; error?: string };
        state?: IndustrialErpState;
        counts?: Record<string, any>;
        message?: string;
        error?: string;
      }>('/industrial-erp/sayan-staged/commit', {
        method: 'POST',
        retries: 0,
        body: {
          companyId: selectedCompany.id,
          stage: activeStage,
          options,
          confirmedBy: currentUser.fullName || currentUser.username || 'مدیر سیستم',
          asyncJob: true
        }
      });

      if (!res?.success) {
        throw new Error(res?.error || 'خطا در ثبت نهایی این مرحله');
      }

      if (res.async && res.jobId) {
        setSuccessMsg(res.job?.progressMessage || 'در حال استخراج اطلاعات زنده از سایان و ثبت در دیتابیس مرکزی...');
        const deadline = Date.now() + 18 * 60 * 1000;
        let finalState: IndustrialErpState | undefined;
        let jobCompleted = false;
        let consecutivePollErrors = 0;
        while (Date.now() < deadline) {
          await new Promise(r => setTimeout(r, 2000));
          let poll: {
            success: boolean;
            job?: { status?: string; progressMessage?: string; result?: any; error?: string };
          };
          try {
            poll = await apiCall<{
              success: boolean;
              job?: { status?: string; progressMessage?: string; result?: any; error?: string };
            }>(`/industrial-erp/sayan-staged/commit-status/${encodeURIComponent(res.jobId)}`, {
              method: 'GET',
              retries: 2
            });
            consecutivePollErrors = 0;
          } catch (pollErr: any) {
            if (Number(pollErr?.status) === 404) {
              if (onForceReloadFromServer) {
                try {
                  await onForceReloadFromServer();
                } catch {}
              }
              throw new Error(
                'شناسه عملیات ثبت در سرور یافت نشد (احتمالاً سرور در حین ذخیره‌سازی حجم بالا ری‌استارت شده یا نسخه سرور نیاز به به‌روزرسانی دارد). وضعیت فعلی از دیتابیس مرکزی بازخوانی شد.'
              );
            }
            consecutivePollErrors++;
            if (consecutivePollErrors >= 5) {
              throw pollErr;
            }
            continue;
          }
          const job = poll?.job;
          if (!job) {
            if (onForceReloadFromServer) {
              try {
                await onForceReloadFromServer();
              } catch {}
            }
            throw new Error('وضعیت عملیات ثبت مرحله در سرور یافت نشد. وضعیت فعلی بازخوانی شد.');
          }
          if (job.status === 'done') {
            finalState = job.result?.omitStatePayload ? undefined : job.result?.state;
            jobCompleted = true;
            break;
          }
          if (job.status === 'error') {
            throw new Error(job.error || 'خطا در ثبت نهایی این مرحله در سرور');
          }
          if (job.progressMessage) {
            setSuccessMsg(job.progressMessage);
          }
        }
        if (!jobCompleted && Date.now() >= deadline) {
          throw new Error('زمان انتظار برای تکمیل ثبت نهایی به پایان رسید. لطفاً چند لحظه بعد وضعیت مرحله را بررسی کنید.');
        }
        res = { success: true, state: finalState };
      }

      if (res.state && onApplyAuthoritativeState) {
        onApplyAuthoritativeState(res.state);
      } else if (onForceReloadFromServer) {
        await onForceReloadFromServer();
      }

      notify(
        'success',
        `مرحله ${stageMeta.stepNum} (${stageMeta.title}) با موفقیت تایید و با شناسه یکتای سایان در دلکام ذخیره شد.`
      );
    } catch (err: any) {
      if (Number(err?.status) === 404) {
        notify(
          'error',
          'مسیر ثبت نهایی یا بررسی وضعیت مرحله روی سرور یافت نشد (خطای 404). لطفاً پس از به‌روزرسانی و ری‌استارت سرویس سرور، مجدداً تلاش کنید.'
        );
      } else {
        notify('error', err?.message || 'خطا در ثبت نهایی مرحله.');
      }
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
        'شرکت ۱۰۰٪ خام و صفر شد (بدون سرفصل پیش‌فرض و بدون سینک خودکار). اکنون از اسکن ساختار یا مرحله ۱ شروع کنید.'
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
      {/* STEP 0: COMPANY RAW EMPTY RESET + SCHEMA SCAN TOOLBAR + LIVE STATS */}
      <div className="bg-white dark:bg-slate-900 sm:rounded-xl border-y sm:border border-slate-200 dark:border-slate-800 p-4 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2 flex-wrap">
              <Layers size={18} className="text-teal-600 dark:text-teal-400 shrink-0" />
              <h2 className="text-sm sm:text-base font-black text-slate-900 dark:text-white">
                میزکار ۱۰ مرحله‌ای کشف ساختار و کانورت دقیق سایان — {selectedCompany.name}
              </h2>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              ابتدا ساختار زنده دیتابیس سایان اسکن و با معماری دلکام مقایسه می‌شود؛ سپس در هر یک از ۱۰ مرحله، جدول نگاشت دوطرفه را بررسی یا ویرایش کرده و بعد از پیش‌نمایش زنده تایید نهایی کنید.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleDiscoverSayanSchema}
              disabled={scanningSchema}
              className="min-h-[44px] px-4 py-2 rounded-lg bg-teal-600 hover:bg-teal-700 text-white text-xs font-black flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 transition-colors"
            >
              {scanningSchema ? <RefreshCw size={15} className="animate-spin" /> : <GitBranch size={15} />}
              <span>{scanningSchema ? 'در حال اسکن زنده سایان...' : schemaBlueprint ? 'اسکن مجدد ساختار سایان' : 'اسکن زنده ساختار دیتابیس سایان'}</span>
            </button>

            <button
              type="button"
              onClick={() => setShowRawResetModal(true)}
              className="min-h-[44px] px-3.5 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-black flex items-center justify-center gap-2 cursor-pointer transition-colors"
            >
              <RotateCcw size={15} />
              <span>خام‌سازی ۱۰۰٪ شرکت</span>
            </button>
          </div>
        </div>

        {/* Clean Single-Elevation Tabular Counts Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
          <div className="px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-800">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">پیشرفت مراحل</div>
            <div className="text-sm font-black font-mono tabular-nums text-teal-700 dark:text-teal-400 mt-0.5">
              {confirmedStagesCount} / {STAGES.length}
            </div>
          </div>
          <div className="px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-800">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">گروه · کالا</div>
            <div className="text-sm font-black font-mono tabular-nums text-slate-900 dark:text-white mt-0.5">
              {liveCounts.groups.toLocaleString('en-US')} · {liveCounts.items.toLocaleString('en-US')}
            </div>
          </div>
          <div className="px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-800">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">انبار · اسناد انبار</div>
            <div className="text-sm font-black font-mono tabular-nums text-slate-900 dark:text-white mt-0.5">
              {liveCounts.warehouses} · {liveCounts.whDocs.toLocaleString('en-US')}
            </div>
          </div>
          <div className="px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-800">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">کارتن · خط تولید</div>
            <div className="text-sm font-black font-mono tabular-nums text-slate-900 dark:text-white mt-0.5">
              {liveCounts.cartons.toLocaleString('en-US')} · {liveCounts.prodLines}
            </div>
          </div>
          <div className="px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-800">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">بازرگانی · مالی</div>
            <div className="text-sm font-black font-mono tabular-nums text-slate-900 dark:text-white mt-0.5">
              {liveCounts.tradeDocs} · {liveCounts.vouchers}
            </div>
          </div>
          <div className="px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-800">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">خزانه · پرسنل/اموال</div>
            <div className="text-sm font-black font-mono tabular-nums text-slate-900 dark:text-white mt-0.5">
              {liveCounts.treasuryDocs} · {liveCounts.employeesAssets}
            </div>
          </div>
        </div>

        {/* Schema Blueprint Explorer & Download Bar */}
        {schemaBlueprint && (
          <div className="rounded-xl border border-teal-200 dark:border-teal-900/60 bg-teal-50/40 dark:bg-teal-950/20 p-3.5 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs">
                <Database size={16} className="text-teal-700 dark:text-teal-400 shrink-0" />
                <span className="font-black text-slate-900 dark:text-white">
                  نقشه زنده کشف‌شده سایان (سال {schemaBlueprint.fiscalYearShamsi}):
                </span>
                <span className="font-mono tabular-nums text-slate-600 dark:text-slate-300">
                  {schemaBlueprint.nonEmptyTables}/{schemaBlueprint.totalTables} جدول فعال ·{' '}
                  {Number(schemaBlueprint.totalRows || 0).toLocaleString('en-US')} رکورد ·{' '}
                  {schemaBlueprint.foreignKeysCount} ارتباط FK
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => handleDownloadBlueprintReport('txt')}
                  className="min-h-[34px] px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 flex items-center gap-1 cursor-pointer"
                >
                  <Download size={13} />
                  <span>گزارش فارسی (TXT)</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleDownloadBlueprintReport('json')}
                  className="min-h-[34px] px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 flex items-center gap-1 cursor-pointer"
                >
                  <Download size={13} />
                  <span>نقشه JSON</span>
                </button>
                <button
                  type="button"
                  onClick={() => setBlueprintExpanded(v => !v)}
                  className="min-h-[34px] px-2.5 py-1 rounded-lg bg-slate-900 dark:bg-slate-800 text-white text-[11px] font-bold cursor-pointer"
                >
                  {blueprintExpanded ? 'بستن جزئیات نقشه' : 'مشاهده نقشه و سوالات'}
                </button>
              </div>
            </div>

            {blueprintExpanded && (
              <div className="space-y-3 pt-2 border-t border-teal-200/70 dark:border-teal-900/50">
                <div className="flex flex-wrap gap-1.5">
                  {[
                    { id: 'domains' as const, label: 'مقایسه ۱۰ حوزه سایان ↔ دلکام' },
                    { id: 'tables' as const, label: `جداول دارای داده (${schemaBlueprint.nonEmptyTables})` },
                    { id: 'fks' as const, label: `روابط جداول (${schemaBlueprint.foreignKeysCount})` },
                    { id: 'questions' as const, label: `ابهام‌ها و سوالات (${schemaBlueprint.questionsForUser?.length || 0})` }
                  ].map(tab => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setBlueprintTab(tab.id)}
                      className={`px-3 py-1.5 rounded-lg text-[11px] font-bold cursor-pointer transition-colors ${
                        blueprintTab === tab.id
                          ? 'bg-teal-600 text-white'
                          : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                {blueprintTab === 'domains' && (
                  <div className="overflow-x-auto bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg">
                    <table className="w-full text-right text-xs">
                      <thead className="bg-slate-50 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300">
                        <tr>
                          <th className="py-2 px-3 font-bold">حوزه سیستم (سمت سایان)</th>
                          <th className="py-2 px-3 font-bold">جداول فعال</th>
                          <th className="py-2 px-3 font-bold">مجموع رکورد</th>
                          <th className="py-2 px-3 font-bold">مقصد در معماری دلکام</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {Object.values(schemaBlueprint.domainSummary || {})
                          .filter(d => d.domain !== 'unmapped_other' || d.tablesCount > 0)
                          .map(dom => (
                            <tr key={dom.domain}>
                              <td className="py-2 px-3 font-bold">{dom.title}</td>
                              <td className="py-2 px-3 font-mono tabular-nums">{dom.nonEmptyCount} / {dom.tablesCount}</td>
                              <td className="py-2 px-3 font-mono tabular-nums font-bold text-teal-700 dark:text-teal-400">
                                {Number(dom.totalRows || 0).toLocaleString('en-US')}
                              </td>
                              <td className="py-2 px-3 font-mono text-[11px] text-slate-600 dark:text-slate-300" dir="ltr">
                                {dom.delkamTargets.join(', ') || '—'}
                              </td>
                            </tr>
                          ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {blueprintTab === 'tables' && (
                  <div className="overflow-x-auto max-h-[280px] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg">
                    <table className="w-full text-right text-xs">
                      <thead className="bg-slate-50 dark:bg-slate-800/80 sticky top-0">
                        <tr>
                          <th className="py-2 px-3 font-bold">نام جدول سایان</th>
                          <th className="py-2 px-3 font-bold">حوزه</th>
                          <th className="py-2 px-3 font-bold">ردیف</th>
                          <th className="py-2 px-3 font-bold">ستون</th>
                          <th className="py-2 px-3 font-bold">نمونه ستون‌ها و مقادیر</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {(schemaBlueprint.tables || [])
                          .filter(t => t.rowCount > 0)
                          .slice(0, 80)
                          .map(t => (
                            <tr key={`${t.schemaName}.${t.tableName}`}>
                              <td className="py-2 px-3 font-mono font-bold text-teal-700 dark:text-teal-400">{t.tableName}</td>
                              <td className="py-2 px-3">{t.domainTitle}</td>
                              <td className="py-2 px-3 font-mono tabular-nums">{t.rowCount.toLocaleString('en-US')}</td>
                              <td className="py-2 px-3 font-mono tabular-nums">{t.columnCount}</td>
                              <td className="py-2 px-3 text-[11px] text-slate-500 max-w-md truncate">
                                {(t.columns || [])
                                  .slice(0, 5)
                                  .map(c => `${c.name}${c.sampleValues?.[0] ? `(${c.sampleValues[0]})` : ''}`)
                                  .join(' · ')}
                              </td>
                            </tr>
                          ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {blueprintTab === 'fks' && (
                  <div className="max-h-[240px] overflow-y-auto bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-3 space-y-1 text-xs">
                    {(schemaBlueprint.foreignKeys || []).length === 0 ? (
                      <div className="text-slate-500">در پایگاه داده سایان روابط بین جداول از طریق کدهای Field_* برقرار است (FK صریح تعریف نشده است).</div>
                    ) : (
                      schemaBlueprint.foreignKeys.slice(0, 80).map((fk, i) => (
                        <div key={`${fk.fkName}_${i}`} className="font-mono text-[11px] text-slate-700 dark:text-slate-200" dir="ltr">
                          {fk.parentTable}.{fk.parentColumn} ➔ {fk.refTable}.{fk.refColumn}
                        </div>
                      ))
                    )}
                  </div>
                )}

                {blueprintTab === 'questions' && (
                  <div className="space-y-2.5">
                    {(schemaBlueprint.questionsForUser || []).map(q => (
                      <div key={q.id} className="p-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2 text-xs">
                        <div className="flex items-start gap-2 font-bold text-slate-900 dark:text-white">
                          <HelpCircle size={15} className="text-amber-600 shrink-0 mt-0.5" />
                          <span>{q.question}</span>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {q.options.map(opt => {
                            const selectedVal = questionAnswers[q.id] || q.suggestedAnswer;
                            const isPicked = selectedVal === opt.value;
                            return (
                              <button
                                key={opt.value}
                                type="button"
                                onClick={() => setQuestionAnswers(prev => ({ ...prev, [q.id]: opt.value }))}
                                className={`px-3 py-1.5 rounded-lg border text-[11px] font-bold cursor-pointer ${
                                  isPicked
                                    ? 'bg-teal-600 text-white border-teal-600'
                                    : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
                                }`}
                              >
                                {opt.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {isCompanyCompletelyEmpty && (
          <div className="px-3.5 py-2.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-800 dark:text-emerald-300 flex items-center gap-2">
            <CheckCircle2 size={15} className="shrink-0" />
            <span>
              این شرکت اکنون ۱۰۰٪ خام و خالی است. با خیال راحت پس از اسکن ساختار، مراحل ۱ تا ۱۰ را یکی‌یکی بررسی و تایید کنید.
            </span>
          </div>
        )}
      </div>

      {/* 10-STAGE INDEPENDENT LIVE SYNC CONTROLS (PER-STAGE TOGGLE + CUSTOM TIMER) */}
      <SayanTenStageLiveSyncPanel
        companyId={selectedCompany.id}
        companyName={selectedCompany.name}
        onStatusLoaded={handleServerStatusLoaded}
        onRefreshState={() => {
          void onForceReloadFromServer?.();
        }}
        showToast={showToast ? (t, m) => showToast(t, m) : undefined}
      />

      {/* MOBILE / ANDROID HORIZONTAL 10-STAGE SELECTOR */}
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

      {/* MAIN 2-COLUMN WORKSPACE (DESKTOP 10-STAGE RAIL + EDITABLE MAPPING & PREVIEW PANEL) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        <aside className="hidden lg:block lg:col-span-3 bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-2.5 space-y-1 sticky top-3">
          <div className="px-2 py-1.5 text-[11px] font-bold text-slate-500 dark:text-slate-400">
            ترتیب ۱۰ مرحله کانورت دوطرفه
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
                className={`w-full text-right px-2.5 py-2 rounded-lg border transition-colors flex items-start gap-2 cursor-pointer ${
                  isActive
                    ? 'bg-teal-50 dark:bg-teal-950/40 border-teal-500 text-teal-950 dark:text-teal-100'
                    : 'bg-transparent border-transparent hover:bg-slate-50 dark:hover:bg-slate-800/60 text-slate-700 dark:text-slate-200'
                }`}
              >
                <div
                  className={`w-6 h-6 rounded-md flex items-center justify-center shrink-0 mt-0.5 text-[11px] font-mono font-black ${
                    isConfirmed
                      ? 'bg-emerald-600 text-white'
                      : isActive
                      ? 'bg-teal-600 text-white'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {isConfirmed ? <CheckCircle2 size={14} /> : s.stepNum}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-xs font-black truncate">{s.title}</span>
                    <Icon size={13} className={isActive ? 'text-teal-600 dark:text-teal-400 shrink-0' : 'text-slate-400 shrink-0'} />
                  </div>
                  <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                    {isConfirmed ? 'تایید و ذخیره شده' : 'در انتظار بررسی نگاشت'}
                  </div>
                </div>
              </button>
            );
          })}
        </aside>

        {/* Active Stage Panel */}
        <section className="lg:col-span-9 bg-white dark:bg-slate-900 sm:rounded-xl border-y sm:border border-slate-200 dark:border-slate-800 p-4 sm:p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 pb-4 border-b border-slate-100 dark:border-slate-800">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                <span className="font-mono font-bold text-teal-700 dark:text-teal-400">
                  مرحله {stageMeta.stepNum} از {STAGES.length}
                </span>
                <span>·</span>
                <span>
                  {stageStatuses[activeStage]?.status === 'confirmed'
                    ? 'تایید و ذخیره شده در دلکام (با شناسه یکتای سایان)'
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

          {/* EDITABLE BIDIRECTIONAL MAPPING TABLE FOR CURRENT STAGE */}
          {activeMappingProfile.fieldMappings.length > 0 && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/30 p-3 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setMappingEditorOpen(v => !v)}
                  className="flex items-center gap-2 text-xs font-black text-slate-800 dark:text-slate-100 cursor-pointer"
                >
                  <SlidersHorizontal size={14} className="text-teal-600 dark:text-teal-400" />
                  <span>جدول پیشنهاد نگاشت دوطرفه (سایان ↔ دلکام) — قابل ویرایش قبل از ثبت</span>
                </button>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleSaveStageMapping}
                    disabled={savingMapping}
                    className="min-h-[34px] px-3 py-1 rounded-lg bg-slate-900 dark:bg-slate-700 hover:bg-slate-800 text-white text-[11px] font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <Save size={13} />
                    <span>{savingMapping ? 'در حال ذخیره...' : 'ذخیره نگاشت این مرحله'}</span>
                  </button>
                </div>
              </div>

              {mappingEditorOpen && (
                <>
                  {activeMappingProfile.notes && (
                    <div className="text-[11px] text-slate-600 dark:text-slate-300">{activeMappingProfile.notes}</div>
                  )}
                  <div className="overflow-x-auto bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg">
                    <table className="w-full text-right text-xs">
                      <thead className="bg-slate-50 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300">
                        <tr>
                          <th className="py-2 px-2.5 font-bold w-10">فعال</th>
                          <th className="py-2 px-2.5 font-bold">جدول و ستون سایان</th>
                          <th className="py-2 px-2.5 font-bold">فیلد مقصد در دلکام</th>
                          <th className="py-2 px-2.5 font-bold">قانون تبدیل</th>
                          <th className="py-2 px-2.5 font-bold">اطمینان / نمونه</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {activeMappingProfile.fieldMappings.map(rule => (
                          <tr key={rule.id} className={rule.enabled ? '' : 'opacity-50'}>
                            <td className="py-2 px-2.5 text-center">
                              <input
                                type="checkbox"
                                checked={rule.enabled}
                                onChange={e => updateMappingRule(rule.id, { enabled: e.target.checked })}
                                className="w-4 h-4 accent-teal-600 cursor-pointer"
                              />
                            </td>
                            <td className="py-2 px-2.5">
                              <div className="font-mono text-[11px] font-bold text-teal-700 dark:text-teal-400">
                                {rule.sayanTable}
                              </div>
                              <div className="font-mono text-[10px] text-slate-500">{rule.sayanColumn}</div>
                            </td>
                            <td className="py-2 px-2.5 space-y-1">
                              <div className="font-bold text-slate-800 dark:text-slate-100">{rule.delkamLabel}</div>
                              <input
                                type="text"
                                dir="ltr"
                                value={`${rule.delkamCollection}.${rule.delkamField}`}
                                onChange={e => {
                                  const parts = e.target.value.split('.');
                                  if (parts.length >= 2) {
                                    updateMappingRule(rule.id, {
                                      delkamCollection: parts[0],
                                      delkamField: parts.slice(1).join('.')
                                    });
                                  } else {
                                    updateMappingRule(rule.id, { delkamField: e.target.value });
                                  }
                                }}
                                className="w-full px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono text-[11px]"
                              />
                            </td>
                            <td className="py-2 px-2.5">
                              <select
                                value={rule.transformRule}
                                onChange={e =>
                                  updateMappingRule(rule.id, {
                                    transformRule: e.target.value as SayanFieldMappingRule['transformRule']
                                  })
                                }
                                className="px-2 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-[11px] font-bold"
                              >
                                {TRANSFORM_RULE_OPTIONS.map(opt => (
                                  <option key={opt.value} value={opt.value}>
                                    {opt.label}
                                  </option>
                                ))}
                              </select>
                            </td>
                            <td className="py-2 px-2.5 text-[11px] text-slate-500">
                              <span
                                className={`inline-block font-bold ml-1 ${
                                  rule.confidence === 'high'
                                    ? 'text-emerald-700 dark:text-emerald-400'
                                    : rule.confidence === 'medium'
                                    ? 'text-amber-700 dark:text-amber-400'
                                    : 'text-rose-700 dark:text-rose-400'
                                }`}
                              >
                                {rule.confidence === 'high' ? 'دقیق' : rule.confidence === 'medium' ? 'تطبیقی' : 'نیاز به بررسی'}
                              </span>
                              {rule.sayanSample ? <span className="truncate block max-w-[160px]">{rule.sayanSample}</span> : null}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </div>
          )}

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
            <div className="py-9 px-4 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 text-center space-y-3">
              <Database size={26} className="mx-auto text-slate-400" />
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
              <div className="space-y-2">
                <div className="text-xs font-bold text-slate-700 dark:text-slate-200">
                  انتخاب منبع درخت گروه کالاها در سایان (منبع فعال:{' '}
                  <span className="font-mono text-teal-700 dark:text-teal-400">{activePreview.effectiveSource}</span>)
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
                  placeholder="جستجو در درخت گروه کالاها..."
                  className="w-full min-h-[42px] pr-9 pl-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 text-xs text-slate-900 dark:text-white"
                />
              </div>

              <div className="max-h-[400px] overflow-y-auto pr-1 custom-scrollbar">
                {(activePreview.groups || []).length === 0 ? (
                  <div className="py-8 text-center text-xs text-slate-500">
                    در این منبع گروه کالایی یافت نشد.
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
              {activePreview.stats?.sourcePriority === 'GNR_TBL_003' && (
                <div className="px-3 py-2 rounded-lg bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200/80 dark:border-emerald-900 text-[11px] text-emerald-800 dark:text-emerald-300 flex flex-wrap gap-x-4 gap-y-1">
                  <span className="font-bold">منبع قطعی کالاها: GNR_TBL_003</span>
                  <span>کدفنی (GNR_TBL_019): <b className="font-mono tabular-nums">{Number(activePreview.stats?.technicalCodesCount || 0).toLocaleString('en-US')}</b></span>
                  <span>دارای بهای تمام‌شده (PRC_TBL_008): <b className="font-mono tabular-nums">{Number(activePreview.stats?.costedItemsCount || 0).toLocaleString('en-US')}</b></span>
                  <span>واحد تخصیص‌یافته (GNR_TBL_028): <b className="font-mono tabular-nums">{Number(activePreview.stats?.assignedUnitsCount || 0).toLocaleString('en-US')}</b></span>
                </div>
              )}

              <div className="relative">
                <Search size={15} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={itemSearch}
                  onChange={e => setItemSearch(e.target.value)}
                  placeholder="جستجو در پیش‌نمایش کالاها..."
                  className="w-full min-h-[42px] pr-9 pl-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 text-xs text-slate-900 dark:text-white"
                />
              </div>

              <div className="overflow-x-auto max-h-[360px] border border-slate-200 dark:border-slate-800 rounded-lg">
                <table className="w-full text-right text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 sticky top-0">
                    <tr>
                      <th className="py-2.5 px-3 font-bold">کد کالا</th>
                      <th className="py-2.5 px-3 font-bold">نام کالا</th>
                      <th className="py-2.5 px-3 font-bold">واحد</th>
                      <th className="py-2.5 px-3 font-bold">گروه متصل</th>
                      <th className="py-2.5 px-3 font-bold">دسته</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {filteredStage2Items.map((it: any) => (
                      <tr key={it.code}>
                        <td className="py-2 px-3 font-mono tabular-nums font-bold text-teal-700 dark:text-teal-400">{it.code}</td>
                        <td className="py-2 px-3 font-medium">{it.name}</td>
                        <td className="py-2 px-3 text-slate-500">{it.unit}</td>
                        <td className="py-2 px-3 text-slate-600 dark:text-slate-300">
                          {it.groupName ? `${it.groupCode} · ${it.groupName}` : '—'}
                        </td>
                        <td className="py-2 px-3 text-slate-500">{ITEM_CATEGORY_LABELS[it.category] || it.category}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* ================= STAGE 3: WAREHOUSES ================= */}
          {!loadingPreview && activeStage === 'warehouses' && activePreview && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs text-slate-600 dark:text-slate-300 tabular-nums">
                  تعداد انبارهای سایان: <strong className="font-mono">{activePreview.stats?.total || 0}</strong> · انتخاب‌شده:{' '}
                  <strong className="font-mono text-teal-700 dark:text-teal-400">{selectedWhCodes.size}</strong>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => setSelectedWhCodes(new Set((activePreview.warehouses || []).map((w: any) => w.code)))}
                    className="min-h-[34px] px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-bold cursor-pointer"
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
                    className="min-h-[34px] px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-bold cursor-pointer"
                  >
                    فقط دارای سند {activePreview.fiscalYearShamsi}
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedWhCodes(new Set())}
                    className="min-h-[34px] px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-bold cursor-pointer"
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
                      className={`p-3 rounded-lg border flex flex-col md:flex-row md:items-center justify-between gap-3 ${
                        checked ? 'border-teal-500/70 bg-teal-50/40 dark:bg-teal-950/20' : 'border-slate-200 dark:border-slate-800 opacity-75'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() =>
                          setSelectedWhCodes(prev => {
                            const next = new Set(prev);
                            if (next.has(w.code)) next.delete(w.code);
                            else next.add(w.code);
                            return next;
                          })
                        }
                        className="flex items-start gap-3 text-right flex-1 min-w-0 cursor-pointer"
                      >
                        <span className="mt-0.5 text-teal-600 dark:text-teal-400 shrink-0">
                          {checked ? <CheckSquare size={18} /> : <Square size={18} className="text-slate-400" />}
                        </span>
                        <div>
                          <div className="font-bold text-xs">
                            <span className="font-mono text-teal-700 dark:text-teal-400 ml-2">کد {w.code}</span>
                            {w.name}
                          </div>
                          <div className="text-[11px] text-slate-500 tabular-nums mt-0.5">
                            اسناد {activePreview.fiscalYearShamsi}: {Number(w.docsCountInActiveFy || 0)} · اقلام: {Number(w.activeItemsCountInActiveFy || 0)}
                          </div>
                        </div>
                      </button>
                      <select
                        value={currentType}
                        onChange={e => setWhTypeOverrides(prev => ({ ...prev, [w.code]: e.target.value as ErpWarehouseType }))}
                        className="min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-bold"
                      >
                        {WAREHOUSE_TYPE_OPTIONS.map(opt => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  );
                })}
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={createAutoWhGroups}
                  onChange={e => setCreateAutoWhGroups(e.target.checked)}
                  className="w-4 h-4 accent-teal-600"
                />
                <span>ساخت گروه‌بندی خودکار انبارها بر اساس نوع</span>
              </label>
            </div>
          )}

          {/* ================= STAGE 4: WAREHOUSE DOCS ================= */}
          {!loadingPreview && activeStage === 'warehouse_docs' && activePreview && (() => {
            const hasUnitSplit = Boolean(activePreview.stats?.hasUnitBreakdown);
            const hasMixedUnits = Boolean(activePreview.stats?.hasMixedUnits);
            const kgTotals = activePreview.stats?.kgTotals || null;
            const otherUnitTotals: any[] = activePreview.stats?.otherUnitTotals || [];
            const dispOpening = hasUnitSplit ? Number(kgTotals?.openingQty || 0) : Number(activePreview.stats?.totalOpeningQty || 0);
            const dispInflow = hasUnitSplit ? Number(kgTotals?.inflowQty || 0) : Number(activePreview.stats?.totalInflowQty || 0);
            const dispOutflow = hasUnitSplit ? Number(kgTotals?.outflowQty || 0) : Number(activePreview.stats?.totalOutflowQty || 0);
            const dispClosing = hasUnitSplit ? Number(kgTotals?.closingQty || 0) : Number(activePreview.stats?.totalClosingQty || 0);
            const dispNet = hasUnitSplit ? Number(kgTotals?.netStockQty || 0) : Number(activePreview.stats?.totalNetStockQty || 0);
            const headerFlagRows: any[] = activePreview.headerFlagsDiagnostic || [];
            const nonZeroFlagRows = headerFlagRows.filter(
              (f: any) => Number(f.f15) !== 0 || Number(f.f16) !== 0 || Number(f.f19) !== 0 || Number(f.f21) !== 0
            );
            return (
            <div className="space-y-4">
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 text-xs">
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-800">
                  <div className="text-[11px] text-slate-500">سال مالی</div>
                  <div className="text-base font-black font-mono mt-0.5">{activePreview.fiscalYearShamsi}</div>
                </div>
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-800">
                  <div className="text-[11px] text-slate-500">تعداد اسناد</div>
                  <div className="text-base font-black font-mono text-teal-700 dark:text-teal-400 mt-0.5">
                    {(activePreview.stats?.totalDocs || 0).toLocaleString('en-US')}
                  </div>
                  {Number(activePreview.stats?.totalClosingDocs || 0) > 0 && (
                    <div className="text-[10px] text-slate-500 mt-0.5">
                      شامل {Number(activePreview.stats.totalClosingDocs).toLocaleString('en-US')} سند اختتامیه
                    </div>
                  )}
                </div>
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-800">
                  <div className="text-[11px] text-slate-500">
                    افتتاحیه {hasUnitSplit ? '(کیلوگرم)' : '(۱۰/۸۱)'}
                  </div>
                  <div className="text-base font-black font-mono text-sky-700 dark:text-sky-400 mt-0.5" dir="ltr">
                    {dispOpening.toLocaleString('en-US')}
                  </div>
                </div>
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-800">
                  <div className="text-[11px] text-slate-500">
                    جمع ورود (+) {hasUnitSplit ? '(کیلوگرم)' : ''}
                  </div>
                  <div className="text-base font-black font-mono text-emerald-700 dark:text-emerald-400 mt-0.5" dir="ltr">
                    {dispInflow.toLocaleString('en-US')}
                  </div>
                  {hasUnitSplit && (
                    <div className="text-[10px] text-slate-500 mt-0.5 tabular-nums" dir="ltr">
                      با افتتاحیه: {(dispOpening + dispInflow).toLocaleString('en-US', { maximumFractionDigits: 3 })}
                    </div>
                  )}
                </div>
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-800">
                  <div className="text-[11px] text-slate-500">
                    جمع خروج (-) {hasUnitSplit ? '(کیلوگرم)' : ''}
                  </div>
                  <div className="text-base font-black font-mono text-rose-700 dark:text-rose-400 mt-0.5" dir="ltr">
                    {dispOutflow.toLocaleString('en-US')}
                  </div>
                </div>
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-800">
                  <div className="text-[11px] text-slate-500">
                    مانده خالص {hasUnitSplit ? '(کیلوگرم)' : ''}
                  </div>
                  <div className="text-base font-black font-mono text-emerald-700 dark:text-emerald-400 mt-0.5" dir="ltr">
                    {dispNet.toLocaleString('en-US')}
                  </div>
                  {Number(activePreview.stats?.totalClosingDocs || 0) > 0 && (
                    <div className="text-[10px] text-slate-500 mt-0.5 tabular-nums" dir="ltr">
                      اختتامیه: {dispClosing.toLocaleString('en-US')}
                    </div>
                  )}
                </div>
              </div>

              {hasMixedUnits && (
                <div className="px-3 py-2 rounded-lg bg-sky-50 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800 text-[11px] text-sky-900 dark:text-sky-200 flex flex-wrap items-center gap-x-4 gap-y-1">
                  <span className="font-bold">تفکیک واحدها فعال است (کیلوگرم با عدد جمع نمی‌شود):</span>
                  {otherUnitTotals.map((u: any) => (
                    <span key={u.unitName} className="font-mono tabular-nums" dir="ltr">
                      {u.unitName}: {Number(u.netStockQty || 0).toLocaleString('en-US')}
                      <span className="text-slate-500 dark:text-slate-400"> (ورود با افتتاحیه {Number(u.inflowWithOpeningQty || 0).toLocaleString('en-US')} / خروج {Number(u.outflowQty || 0).toLocaleString('en-US')})</span>
                    </span>
                  ))}
                </div>
              )}

              {Number(activePreview.stats?.totalUnclassifiedDocs || 0) > 0 && (
                <div className="px-3 py-2 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-[11px] text-amber-800 dark:text-amber-300 font-bold">
                  هشدار: {Number(activePreview.stats.totalUnclassifiedDocs).toLocaleString('fa-IR')} سند دارای کد عملیات با جهت نامشخص هستند و در جدول تفکیک عملیات زیر مشخص شده‌اند.
                </div>
              )}

              <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg">
                <table className="w-full text-right text-xs min-w-[900px]">
                  <thead className="bg-slate-50 dark:bg-slate-800/80">
                    <tr>
                      <th className="py-2 px-2 font-bold w-8"></th>
                      <th className="py-2 px-3 font-bold">کد انبار</th>
                      <th className="py-2 px-3 font-bold">نام انبار</th>
                      <th className="py-2 px-3 font-bold">اسناد</th>
                      <th className="py-2 px-3 font-bold">اقلام</th>
                      <th className="py-2 px-3 font-bold">افتتاحیه{hasUnitSplit ? ' (ک‌گ)' : ''}</th>
                      <th className="py-2 px-3 font-bold">ورود (+){hasUnitSplit ? ' (ک‌گ)' : ''}</th>
                      <th className="py-2 px-3 font-bold">خروج (-){hasUnitSplit ? ' (ک‌گ)' : ''}</th>
                      <th className="py-2 px-3 font-bold">سند اختتامیه</th>
                      <th className="py-2 px-3 font-bold">مانده خالص{hasUnitSplit ? ' (ک‌گ)' : ''}</th>
                      <th className="py-2 px-3 font-bold">سایر واحدها</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {(activePreview.warehouseSummary || []).map((w: any) => {
                      const hasClosing = Number(w.closingDocsCount || 0) > 0;
                      const wHasUnit = Boolean(w.hasUnitBreakdown);
                      const openingVal = wHasUnit ? Number(w.kgOpeningQty || 0) : Number(w.openingQty || 0);
                      const inflowVal = wHasUnit ? Number(w.kgInflowQty || 0) : Number(w.inflowQty || 0);
                      const outflowVal = wHasUnit ? Number(w.kgOutflowQty || 0) : Number(w.outflowQty || 0);
                      const closingVal = wHasUnit ? Number(w.kgClosingQty || 0) : Number(w.closingQty || 0);
                      const netVal = wHasUnit ? Number(w.kgNetStockQty || 0) : Number(w.netStockQty || 0);
                      const hasVariance = hasClosing && !wHasUnit && Math.abs(Number(w.closingVariance || 0)) > 0.001;
                      const isExpanded = expandedStage4WhCode === w.code;
                      const hasDetails = (w.majorGroups || []).length > 0 || (w.unitBreakdown || []).length > 0;
                      return (
                        <React.Fragment key={w.code}>
                          <tr
                            className={`${hasDetails ? 'cursor-pointer hover:bg-slate-50/80 dark:hover:bg-slate-800/40' : ''}`}
                            onClick={() => hasDetails && setExpandedStage4WhCode(isExpanded ? null : w.code)}
                          >
                            <td className="py-2 px-2 text-center text-slate-400">
                              {hasDetails ? (
                                isExpanded ? <ChevronDown className="w-3.5 h-3.5 inline" /> : <ChevronLeft className="w-3.5 h-3.5 inline" />
                              ) : null}
                            </td>
                            <td className="py-2 px-3 font-mono font-bold text-teal-700 dark:text-teal-400">{w.code}</td>
                            <td className="py-2 px-3 font-bold">
                              {w.name}
                              {Number(w.unitMismatchItemsCount || 0) > 0 && (
                                <span className="mr-1.5 text-[10px] font-normal text-amber-600 dark:text-amber-400">
                                  ({w.unitMismatchItemsCount} اختلاف واحد سند/کالا)
                                </span>
                              )}
                            </td>
                            <td className="py-2 px-3 font-mono tabular-nums">{Number(w.docsCount || 0).toLocaleString('en-US')}</td>
                            <td className="py-2 px-3 font-mono tabular-nums">{Number(w.itemsCount || 0).toLocaleString('en-US')}</td>
                            <td className="py-2 px-3 font-mono tabular-nums text-sky-700 dark:text-sky-400" dir="ltr">
                              {openingVal.toLocaleString('en-US')}
                            </td>
                            <td className="py-2 px-3 font-mono tabular-nums text-emerald-700 dark:text-emerald-400" dir="ltr">
                              <div>{inflowVal.toLocaleString('en-US')}</div>
                              {wHasUnit && openingVal !== 0 && (
                                <div className="text-[10px] text-slate-500">
                                  کل: {(openingVal + inflowVal).toLocaleString('en-US', { maximumFractionDigits: 3 })}
                                </div>
                              )}
                            </td>
                            <td className="py-2 px-3 font-mono tabular-nums text-rose-700 dark:text-rose-400" dir="ltr">
                              {outflowVal.toLocaleString('en-US')}
                            </td>
                            <td className="py-2 px-3 font-mono tabular-nums" dir="ltr">
                              {hasClosing ? (
                                <div>
                                  <div className="font-bold text-slate-700 dark:text-slate-200">
                                    {closingVal.toLocaleString('en-US')}
                                  </div>
                                  {hasVariance && (
                                    <div className="text-[10px] text-amber-600 dark:text-amber-400">
                                      اختلاف: {Number(w.closingVariance || 0).toLocaleString('en-US')}
                                    </div>
                                  )}
                                </div>
                              ) : (
                                <span className="text-slate-400">—</span>
                              )}
                            </td>
                            <td className={`py-2 px-3 font-mono tabular-nums font-bold ${netVal < -0.001 ? 'text-rose-700 dark:text-rose-400' : ''}`} dir="ltr">
                              {netVal.toLocaleString('en-US')}
                            </td>
                            <td className="py-2 px-3 text-[11px] font-mono tabular-nums">
                              {(w.nonKgUnits || []).length > 0 ? (
                                <div className="space-y-0.5">
                                  {(w.nonKgUnits || []).map((u: any) => (
                                    <div key={u.unitName} className="whitespace-nowrap" dir="ltr">
                                      <span className="text-slate-500">{u.unitName}:</span>{' '}
                                      <span className="font-bold text-indigo-700 dark:text-indigo-300">
                                        {Number(u.netStockQty || 0).toLocaleString('en-US')}
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              ) : (
                                <span className="text-slate-400">—</span>
                              )}
                            </td>
                          </tr>
                          {isExpanded && (w.majorGroups || []).length > 0 && (
                            <tr className="bg-slate-50/70 dark:bg-slate-900/50">
                              <td colSpan={11} className="p-3">
                                <div className="text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-2">
                                  تفکیک گروه‌ها و واحدها برای انبار {w.code} ({w.name}) — مقایسه مستقیم با «مرور گردش کالاها» سایان
                                </div>
                                <div className="overflow-x-auto border border-slate-200 dark:border-slate-700 rounded-md bg-white dark:bg-slate-950">
                                  <table className="w-full text-right text-[11px] min-w-[700px]">
                                    <thead className="bg-slate-100/80 dark:bg-slate-800/80">
                                      <tr>
                                        <th className="py-1.5 px-2.5 font-bold">کد گروه</th>
                                        <th className="py-1.5 px-2.5 font-bold">عنوان گروه</th>
                                        <th className="py-1.5 px-2.5 font-bold">واحد</th>
                                        <th className="py-1.5 px-2.5 font-bold">اقلام</th>
                                        <th className="py-1.5 px-2.5 font-bold">افتتاحیه</th>
                                        <th className="py-1.5 px-2.5 font-bold">ورود دوره</th>
                                        <th className="py-1.5 px-2.5 font-bold">ورود کل (مثل سایان)</th>
                                        <th className="py-1.5 px-2.5 font-bold">خروج (-)</th>
                                        <th className="py-1.5 px-2.5 font-bold">مانده خالص</th>
                                      </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                                      {(w.majorGroups || []).map((g: any) => (
                                        <tr key={`${w.code}_${g.groupCode}_${g.unitName}`}>
                                          <td className="py-1.5 px-2.5 font-mono font-bold text-teal-700 dark:text-teal-400">{g.groupCode}</td>
                                          <td className="py-1.5 px-2.5 font-bold">{g.groupName}</td>
                                          <td className="py-1.5 px-2.5">
                                            <span className={g.isKg ? 'text-emerald-700 dark:text-emerald-400 font-bold' : 'text-indigo-700 dark:text-indigo-300 font-bold'}>
                                              {g.unitName}
                                            </span>
                                            {g.unitCode && <span className="text-slate-400 font-mono mr-1">({g.unitCode})</span>}
                                          </td>
                                          <td className="py-1.5 px-2.5 font-mono tabular-nums">{Number(g.itemsCount || 0).toLocaleString('en-US')}</td>
                                          <td className="py-1.5 px-2.5 font-mono tabular-nums text-sky-700 dark:text-sky-400" dir="ltr">{Number(g.openingQty || 0).toLocaleString('en-US')}</td>
                                          <td className="py-1.5 px-2.5 font-mono tabular-nums text-emerald-700 dark:text-emerald-400" dir="ltr">{Number(g.inflowQty || 0).toLocaleString('en-US')}</td>
                                          <td className="py-1.5 px-2.5 font-mono tabular-nums font-bold text-emerald-800 dark:text-emerald-300" dir="ltr">{Number(g.inflowWithOpeningQty || 0).toLocaleString('en-US')}</td>
                                          <td className="py-1.5 px-2.5 font-mono tabular-nums text-rose-700 dark:text-rose-400" dir="ltr">{Number(g.outflowQty || 0).toLocaleString('en-US')}</td>
                                          <td className={`py-1.5 px-2.5 font-mono tabular-nums font-bold ${Number(g.netStockQty || 0) < -0.001 ? 'text-rose-700 dark:text-rose-400' : ''}`} dir="ltr">{Number(g.netStockQty || 0).toLocaleString('en-US')}</td>
                                        </tr>
                                      ))}
                                    </tbody>
                                  </table>
                                </div>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {nonZeroFlagRows.length > 0 && (
                <details className="border border-amber-200 dark:border-amber-800 rounded-lg bg-amber-50/50 dark:bg-amber-950/20 px-3 py-2 text-[11px]">
                  <summary className="cursor-pointer font-bold text-amber-900 dark:text-amber-300">
                    تشخیص وضعیت‌های سربرگ اسناد سایان (STR_TBL_010) — {nonZeroFlagRows.length} گروه دارای فلگ غیرصفر (احتمال اسناد رزرو/موقت)
                  </summary>
                  <div className="overflow-x-auto mt-2">
                    <table className="w-full text-right font-mono text-[11px] min-w-[600px]">
                      <thead className="text-slate-600 dark:text-slate-300">
                        <tr>
                          <th className="py-1 px-2">انبار</th>
                          <th className="py-1 px-2">F15</th>
                          <th className="py-1 px-2">F16</th>
                          <th className="py-1 px-2">F19</th>
                          <th className="py-1 px-2">F21</th>
                          <th className="py-1 px-2">تعداد سند</th>
                          <th className="py-1 px-2">افتتاحیه</th>
                          <th className="py-1 px-2">ورود</th>
                          <th className="py-1 px-2">خروج</th>
                          <th className="py-1 px-2">مانده</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-amber-200/60 dark:divide-amber-800/40">
                        {nonZeroFlagRows.map((f: any, idx: number) => (
                          <tr key={`${f.warehouseCode}_${f.f15}_${f.f16}_${f.f19}_${f.f21}_${idx}`}>
                            <td className="py-1 px-2 font-bold">{f.warehouseCode}</td>
                            <td className="py-1 px-2">{f.f15}</td>
                            <td className="py-1 px-2">{f.f16}</td>
                            <td className="py-1 px-2">{f.f19}</td>
                            <td className="py-1 px-2">{f.f21}</td>
                            <td className="py-1 px-2">{Number(f.docsCount || 0).toLocaleString('en-US')}</td>
                            <td className="py-1 px-2" dir="ltr">{Number(f.openingQty || 0).toLocaleString('en-US')}</td>
                            <td className="py-1 px-2" dir="ltr">{Number(f.inflowQty || 0).toLocaleString('en-US')}</td>
                            <td className="py-1 px-2" dir="ltr">{Number(f.outflowQty || 0).toLocaleString('en-US')}</td>
                            <td className="py-1 px-2 font-bold" dir="ltr">{Number(f.netStockQty || 0).toLocaleString('en-US')}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </details>
              )}

              {(activePreview.opSummary || []).length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-bold text-slate-600 dark:text-slate-300">
                    تفکیک انواع اسناد انبار و جهت محاسباتی (STR_TBL_006)
                  </div>
                  <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg max-h-[260px]">
                    <table className="w-full text-right text-xs min-w-[600px]">
                      <thead className="bg-slate-50 dark:bg-slate-800/80 sticky top-0">
                        <tr>
                          <th className="py-2 px-3 font-bold">کد عملیات</th>
                          <th className="py-2 px-3 font-bold">عنوان عملیات</th>
                          <th className="py-2 px-3 font-bold">نوع / جهت موثر</th>
                          <th className="py-2 px-3 font-bold">تعداد سند</th>
                          <th className="py-2 px-3 font-bold">تعداد ردیف</th>
                          <th className="py-2 px-3 font-bold">جمع مقدار</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {(activePreview.opSummary || []).map((op: any) => {
                          const roleLabel = op.isOpening
                            ? 'افتتاحیه (+)'
                            : op.isClosing
                              ? 'اختتامیه (مرجع)'
                              : op.direction === 1
                                ? 'ورود (+)'
                                : op.direction === -1
                                  ? 'خروج (-)'
                                  : op.isNeutral
                                    ? 'خنثی / غیرموثر'
                                    : 'نامشخص (۰)';
                          const roleClass = op.isOpening
                            ? 'text-sky-700 dark:text-sky-400'
                            : op.isClosing
                              ? 'text-slate-600 dark:text-slate-300'
                              : op.direction === 1
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : op.direction === -1
                                  ? 'text-rose-700 dark:text-rose-400'
                                  : 'text-amber-700 dark:text-amber-400';
                          return (
                            <tr key={`${op.opCode}_${op.rawDirection}`}>
                              <td className="py-1.5 px-3 font-mono font-bold text-teal-700 dark:text-teal-400">{op.opCode}</td>
                              <td className="py-1.5 px-3 font-bold">{op.opTitle}</td>
                              <td className={`py-1.5 px-3 font-bold ${roleClass}`}>{roleLabel}</td>
                              <td className="py-1.5 px-3 font-mono tabular-nums">{Number(op.docsCount || 0).toLocaleString('en-US')}</td>
                              <td className="py-1.5 px-3 font-mono tabular-nums">{Number(op.linesCount || 0).toLocaleString('en-US')}</td>
                              <td className="py-1.5 px-3 font-mono tabular-nums font-bold" dir="ltr">{Number(op.totalQty || 0).toLocaleString('en-US')}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
            );
          })()}

          {/* ================= STAGE 5: CARTONS, BARCODES & WEIGHBRIDGE ================= */}
          {!loadingPreview && activeStage === 'cartons_weighbridge' && activePreview && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                <div className="p-3 rounded-lg bg-teal-50/70 dark:bg-teal-950/30 border border-teal-200 dark:border-teal-800">
                  <div className="text-[11px] text-teal-800 dark:text-teal-300 font-bold">کل بارکدهای کارتن در سایان (STR_TBL_011)</div>
                  <div className="text-base font-black font-mono text-teal-700 dark:text-teal-300 mt-0.5">
                    {(activePreview.stats?.totalCartons || 0).toLocaleString('en-US')}
                  </div>
                </div>
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-800">
                  <div className="text-[11px] text-slate-500">جمع وزن خالص بارکدها (Kg)</div>
                  <div className="text-base font-black font-mono mt-0.5" dir="ltr">
                    {Number(activePreview.stats?.totalNetWeightKg || 0).toLocaleString('en-US')}
                  </div>
                </div>
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-800">
                  <div className="text-[11px] text-slate-500">کل ردیف‌های بارکددار سال مالی</div>
                  <div className="text-base font-black font-mono mt-0.5">
                    {(activePreview.stats?.totalBarcodeLines || 0).toLocaleString('en-US')}
                  </div>
                </div>
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-800">
                  <div className="text-[11px] text-slate-500">بارکد مرجع کالا (GNR_TBL_007)</div>
                  <div className="text-base font-black font-mono mt-0.5">
                    {(activePreview.stats?.barcodesDiscovered || 0).toLocaleString('en-US')}
                  </div>
                </div>
              </div>

              <div className="px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-[11px] text-slate-600 dark:text-slate-300 font-bold">
                جدول زیر نمونه ۱۵۰ بارکد اخیر جهت کنترل صحت نگاشت است. با کلیک روی «تایید و ذخیره نهایی مرحله ۵»، تمامی{' '}
                <span className="font-mono text-teal-700 dark:text-teal-300 font-black">
                  {(activePreview.stats?.totalCartons || 0).toLocaleString('fa-IR')}
                </span>{' '}
                بارکد کارتن سال مالی فعال به‌صورت کامل و صفحه‌بندی‌شده از سایان استخراج و در دیتابیس مرکزی ذخیره می‌شوند.
              </div>
              {Number(activePreview.productionLabelTableStats?.labelRowsCount || 0) > 0 && (
                <div className="px-3 py-2 rounded-lg bg-indigo-50/70 dark:bg-indigo-950/30 border border-indigo-200/80 dark:border-indigo-900 text-[11px] text-indigo-800 dark:text-indigo-300 flex flex-wrap gap-x-4 gap-y-1">
                  <span className="font-bold">جداول لیبل باسکول خط تولید شناسایی‌شده (فاز تکمیلی):</span>
                  <span>هدر لیبل (IND_TBL_032): <b className="font-mono tabular-nums">{Number(activePreview.productionLabelTableStats.labelHeadersCount || 0).toLocaleString('en-US')}</b></span>
                  <span>ردیف لیبل کارتن (IND_TBL_033): <b className="font-mono tabular-nums">{Number(activePreview.productionLabelTableStats.labelRowsCount || 0).toLocaleString('en-US')}</b></span>
                  <span>پارامترهای لیبل (IND_TBL_034): <b className="font-mono tabular-nums">{Number(activePreview.productionLabelTableStats.labelParamsCount || 0).toLocaleString('en-US')}</b></span>
                </div>
              )}

              <div className="overflow-x-auto max-h-[340px] border border-slate-200 dark:border-slate-800 rounded-lg">
                <table className="w-full text-right text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-800/80 sticky top-0">
                    <tr>
                      <th className="py-2 px-3 font-bold">بارکد / سریال کارتن</th>
                      <th className="py-2 px-3 font-bold">کالا</th>
                      <th className="py-2 px-3 font-bold">انبار</th>
                      <th className="py-2 px-3 font-bold">پارت / همبافت</th>
                      <th className="py-2 px-3 font-bold">وزن خالص (Kg)</th>
                      <th className="py-2 px-3 font-bold">وضعیت</th>
                      <th className="py-2 px-3 font-bold">تاریخ</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {(activePreview.sampleCartons || []).slice(0, 100).map((c: any) => (
                      <tr key={c.id}>
                        <td className="py-2 px-3 font-mono font-bold text-teal-700 dark:text-teal-400">{c.serialNumber}</td>
                        <td className="py-2 px-3">
                          <div className="font-bold">{c.productName}</div>
                          {c.productCode && <div className="text-[10px] font-mono text-slate-400">{c.productCode}</div>}
                        </td>
                        <td className="py-2 px-3 text-[11px]">{c.warehouseName || c.warehouseCode || '—'}</td>
                        <td className="py-2 px-3 font-mono text-[11px]">{c.lotNumber || '—'}</td>
                        <td className="py-2 px-3 font-mono tabular-nums font-bold" dir="ltr">{c.netWeightKg}</td>
                        <td className="py-2 px-3 text-[11px] font-bold">
                          {c.status === 'SOLD' ? 'فروش‌رفته' : c.status === 'IN_TRANSIT' ? 'در انتقال' : 'موجود'}
                        </td>
                        <td className="py-2 px-3 font-mono tabular-nums">{c.createdDateJalali}</td>
                      </tr>
                    ))}
                    {(activePreview.sampleCartons || []).length === 0 && (
                      <tr>
                        <td colSpan={7} className="py-6 text-center text-slate-400 font-bold">
                          بارکد کارتن در فیلدهای بارکد STR_TBL_011 برای این سال مالی یافت نشد.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* ================= STAGE 6: PRODUCTION ================= */}
          {!loadingPreview && activeStage === 'production' && activePreview && (
            <div className="space-y-4">
              <div className="grid grid-cols-3 gap-2 text-xs">
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-800">
                  <div className="text-[11px] text-slate-500">خطوط واقعی کشف‌شده</div>
                  <div className="text-base font-black font-mono mt-0.5">{activePreview.stats?.linesCount || 0}</div>
                </div>
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-800">
                  <div className="text-[11px] text-slate-500">اسناد تولید</div>
                  <div className="text-base font-black font-mono text-teal-700 dark:text-teal-400 mt-0.5">
                    {(activePreview.stats?.totalProductionDocs || 0).toLocaleString('en-US')}
                  </div>
                </div>
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-800">
                  <div className="text-[11px] text-slate-500">فرمول‌های BOM</div>
                  <div className="text-base font-black font-mono mt-0.5">{(activePreview.stats?.bomRecipesCount || 0).toLocaleString('en-US')}</div>
                </div>
              </div>

              {Array.isArray(activePreview.realSayanLines) && activePreview.realSayanLines.length > 0 && (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-black text-emerald-700 dark:text-emerald-300">
                      جدول واقعی «تعریف خطوط تولید» کشف‌شده از سایان: {activePreview.realLinesSourceTable || 'IND_TBL_*'}
                    </span>
                    {activePreview.realLinesDetectedMapping && (
                      <span className="font-mono text-[11px] text-slate-500">
                        کد: {activePreview.realLinesDetectedMapping.codeCol} · عنوان: {activePreview.realLinesDetectedMapping.nameCol}
                      </span>
                    )}
                  </div>
                  <div className="overflow-x-auto border border-emerald-200 dark:border-emerald-900/50 rounded-lg">
                    <table className="w-full text-right text-xs">
                      <thead className="bg-emerald-50/70 dark:bg-emerald-950/30">
                        <tr>
                          <th className="py-2 px-3 font-bold">کد خط</th>
                          <th className="py-2 px-3 font-bold">عنوان خط تولید</th>
                          <th className="py-2 px-3 font-bold">مبنا</th>
                          <th className="py-2 px-3 font-bold">کنترل مبنا</th>
                          <th className="py-2 px-3 font-bold">وضعیت</th>
                          <th className="py-2 px-3 font-bold">توضیحات</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {activePreview.realSayanLines.map((rl: any) => (
                          <tr key={rl.id || rl.code}>
                            <td className="py-2 px-3 font-mono font-black text-emerald-700 dark:text-emerald-300">{rl.code}</td>
                            <td className="py-2 px-3 font-bold">{rl.name}</td>
                            <td className="py-2 px-3 text-slate-600 dark:text-slate-300">{rl.basisMode || '—'}</td>
                            <td className="py-2 px-3 text-slate-600 dark:text-slate-300">{rl.basisControl || '—'}</td>
                            <td className="py-2 px-3">
                              <span className={`px-2 py-0.5 rounded text-[11px] font-bold ${rl.isActive ? 'bg-emerald-100 text-emerald-700' : 'bg-rose-100 text-rose-700'}`}>
                                {rl.isActive ? 'فعال' : 'غیرفعال'}
                              </span>
                            </td>
                            <td className="py-2 px-3 text-slate-500">{rl.notes || '—'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {Array.isArray(activePreview.realLineConfigs) && activePreview.realLineConfigs.length > 0 && (
                <div className="space-y-2">
                  <div className="text-xs font-black text-slate-700 dark:text-slate-200">
                    تنظیمات و کسر ظرف استاندارد خطوط تولید (IND_TBL_011 + IND_TBL_015 + IND_TBL_037)
                  </div>
                  <div className="overflow-x-auto border border-slate-200 dark:border-slate-700 rounded-lg">
                    <table className="w-full text-right text-xs">
                      <thead className="bg-slate-50 dark:bg-slate-800/80">
                        <tr>
                          <th className="py-2 px-3 font-bold">کد</th>
                          <th className="py-2 px-3 font-bold">خط تولید</th>
                          <th className="py-2 px-3 font-bold">گروه کالا</th>
                          <th className="py-2 px-3 font-bold">پیشوند سریال</th>
                          <th className="py-2 px-3 font-bold">بوبین (Kg)</th>
                          <th className="py-2 px-3 font-bold">کارتن/پالت (Kg)</th>
                          <th className="py-2 px-3 font-bold">صفحه (Kg)</th>
                          <th className="py-2 px-3 font-bold">شرینگ (Kg)</th>
                          <th className="py-2 px-3 font-bold">عملیات</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {activePreview.realLineConfigs.map((lc: any) => (
                          <tr key={lc.lineCode}>
                            <td className="py-1.5 px-3 font-mono font-bold text-indigo-700 dark:text-indigo-300">{lc.lineCode}</td>
                            <td className="py-1.5 px-3 font-bold">{lc.lineName}</td>
                            <td className="py-1.5 px-3 font-mono text-[11px]">{(lc.itemGroupPrefixes || []).join(', ') || '—'}</td>
                            <td className="py-1.5 px-3 font-mono text-[11px]" dir="ltr">{lc.serialPrefix || '—'}</td>
                            <td className="py-1.5 px-3 font-mono tabular-nums">{lc.tareDefaults?.bobbinWeightKg ?? '—'}</td>
                            <td className="py-1.5 px-3 font-mono tabular-nums">
                              {lc.tareDefaults?.cartonOrPalletWeightKg ?? '—'}
                              {lc.tareDefaults?.cartonOrPalletLabel ? <span className="text-[10px] text-slate-400 mr-1">({lc.tareDefaults.cartonOrPalletLabel})</span> : null}
                            </td>
                            <td className="py-1.5 px-3 font-mono tabular-nums">{lc.tareDefaults?.sheetWeightKg ?? '—'}</td>
                            <td className="py-1.5 px-3 font-mono tabular-nums">{lc.tareDefaults?.shrinkWeightKg ?? '—'}</td>
                            <td className="py-1.5 px-3 font-mono text-[11px]">{(lc.opCodes || []).join(' / ') || '—'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {Array.isArray(activePreview.realSayanFormulas) && activePreview.realSayanFormulas.length > 0 && (() => {
                const summary = activePreview.realBomsSummary || {};
                const qNorm = formulaSearch.trim().toLowerCase();
                const filteredFormulas = activePreview.realSayanFormulas.filter((rf: any) => {
                  if (formulaFilterMode === 'with_bom' && Number(rf.componentsCount || 0) === 0) return false;
                  if (formulaFilterMode === 'with_item' && !rf.finishedItemCode) return false;
                  if (!qNorm) return true;
                  const hay = [
                    rf.code,
                    rf.title,
                    rf.groupPath,
                    rf.formulaGroupName,
                    rf.finishedItemCode,
                    rf.finishedItemName,
                    ...(Array.isArray(rf.components) ? rf.components.map((c: any) => `${c.compCode} ${c.compName} ${c.slotName}`) : [])
                  ].join(' ').toLowerCase();
                  return hay.includes(qNorm);
                });
                const basisLabel = (b: string) =>
                  b === 'PER_CONE' ? 'به ازای بوبین' : b === 'PER_CARTON' ? 'به ازای کارتن/پالت' : b === 'PERCENT_OF_NET' ? 'درصد خالص' : 'به ازای کیلو خالص';

                return (
                  <div className="space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-black text-indigo-700 dark:text-indigo-300">
                        فرمول‌های تولید (BOM) سایان: {activePreview.realBomsSourceTable || 'IND_TBL_002'}
                        {activePreview.realBomsDetailTable ? ` + ${activePreview.realBomsDetailTable}` : ''}
                        {' + IND_TBL_004 + IND_TBL_021 + IND_TBL_022'}
                      </span>
                      <span className="font-mono text-[11px] text-slate-500">
                        {filteredFormulas.length.toLocaleString('en-US')} / {activePreview.realSayanFormulas.length.toLocaleString('en-US')} فرمول
                      </span>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 text-center">
                      <div className="rounded-lg border border-indigo-200 dark:border-indigo-900/50 bg-indigo-50/50 dark:bg-indigo-950/20 px-2 py-1.5">
                        <div className="text-[10px] text-slate-500">کل فرمول‌ها</div>
                        <div className="font-mono font-black text-sm text-indigo-700 dark:text-indigo-300">{Number(summary.totalFormulas ?? activePreview.realSayanFormulas.length).toLocaleString('en-US')}</div>
                      </div>
                      <div className="rounded-lg border border-emerald-200 dark:border-emerald-900/50 bg-emerald-50/50 dark:bg-emerald-950/20 px-2 py-1.5">
                        <div className="text-[10px] text-slate-500">دارای لیست مواد</div>
                        <div className="font-mono font-black text-sm text-emerald-700 dark:text-emerald-300">{Number(summary.formulasWithBomRows ?? 0).toLocaleString('en-US')}</div>
                      </div>
                      <div className="rounded-lg border border-sky-200 dark:border-sky-900/50 bg-sky-50/50 dark:bg-sky-950/20 px-2 py-1.5">
                        <div className="text-[10px] text-slate-500">ردیف مواد BOM</div>
                        <div className="font-mono font-black text-sm text-sky-700 dark:text-sky-300">{Number(summary.totalBomRows ?? 0).toLocaleString('en-US')}</div>
                      </div>
                      <div className="rounded-lg border border-amber-200 dark:border-amber-900/50 bg-amber-50/50 dark:bg-amber-950/20 px-2 py-1.5">
                        <div className="text-[10px] text-slate-500">پارامترهای [FP*]</div>
                        <div className="font-mono font-black text-sm text-amber-700 dark:text-amber-300">{Number(summary.totalParameters ?? 0).toLocaleString('en-US')}</div>
                      </div>
                      <div className="rounded-lg border border-purple-200 dark:border-purple-900/50 bg-purple-50/50 dark:bg-purple-950/20 px-2 py-1.5">
                        <div className="text-[10px] text-slate-500">متصل به کالا (۰۲۱)</div>
                        <div className="font-mono font-black text-sm text-purple-700 dark:text-purple-300">{Number(summary.formulasWithItemLinks ?? 0).toLocaleString('en-US')}</div>
                      </div>
                      <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/40 px-2 py-1.5">
                        <div className="text-[10px] text-slate-500">گروه‌های درختی</div>
                        <div className="font-mono font-black text-sm text-slate-700 dark:text-slate-200">{Number(summary.totalGroups ?? activePreview.realBomsGroupsCount ?? 0).toLocaleString('en-US')}</div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        value={formulaSearch}
                        onChange={(e) => setFormulaSearch(e.target.value)}
                        placeholder="جستجوی کد فرمول، نام محصول، گروه یا ماده اولیه..."
                        className="flex-1 min-w-[200px] px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                      />
                      <div className="flex items-center gap-1">
                        {([
                          ['all', 'همه'],
                          ['with_bom', 'دارای مواد'],
                          ['with_item', 'متصل به کالا']
                        ] as const).map(([key, label]) => (
                          <button
                            key={key}
                            type="button"
                            onClick={() => setFormulaFilterMode(key)}
                            className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold border transition ${
                              formulaFilterMode === key
                                ? 'bg-indigo-600 text-white border-indigo-600'
                                : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-300 dark:border-slate-700'
                            }`}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="overflow-x-auto max-h-96 border border-indigo-200 dark:border-indigo-900/50 rounded-lg">
                      <table className="w-full text-right text-xs">
                        <thead className="bg-indigo-50/70 dark:bg-indigo-950/30 sticky top-0 z-10">
                          <tr>
                            <th className="py-2 px-3 font-bold">کد فرمول</th>
                            <th className="py-2 px-3 font-bold">عنوان / مسیر درختی</th>
                            <th className="py-2 px-3 font-bold">کالای خروجی (۰۲۱)</th>
                            <th className="py-2 px-3 font-bold">خط تولید</th>
                            <th className="py-2 px-3 font-bold">مقدار / سری</th>
                            <th className="py-2 px-3 font-bold">مواد</th>
                            <th className="py-2 px-3 font-bold">پارامتر</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                          {filteredFormulas.map((rf: any, idx: number) => {
                            const isExp = expandedFormulaCode === rf.code;
                            return (
                              <React.Fragment key={`${rf.code || 'f'}_${idx}`}>
                                <tr
                                  onClick={() => setExpandedFormulaCode(isExp ? '' : rf.code)}
                                  className={`cursor-pointer hover:bg-indigo-50/40 dark:hover:bg-indigo-950/20 ${isExp ? 'bg-indigo-50/60 dark:bg-indigo-950/30' : ''}`}
                                >
                                  <td className="py-2 px-3 font-mono font-black text-indigo-700 dark:text-indigo-300 whitespace-nowrap">
                                    <span className="inline-block ml-1 text-[10px]">{isExp ? '▼' : '◀'}</span>
                                    {rf.code}
                                    {rf.isGroupTemplate ? (
                                      <span className="mr-1 px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[9px] font-bold">الگوی گروه</span>
                                    ) : null}
                                  </td>
                                  <td className="py-2 px-3">
                                    <div className="font-bold">{rf.title}</div>
                                    {rf.groupPath ? <div className="text-[10px] text-slate-500">{rf.groupPath}</div> : null}
                                  </td>
                                  <td className="py-2 px-3 text-[11px]">
                                    {rf.finishedItemCode ? (
                                      <div>
                                        <span className="font-mono font-bold text-purple-700 dark:text-purple-300">{rf.finishedItemCode}</span>
                                        {rf.finishedItemName ? <div className="text-[10px] text-slate-500">{rf.finishedItemName}</div> : null}
                                      </div>
                                    ) : (
                                      <span className="text-slate-400">—</span>
                                    )}
                                  </td>
                                  <td className="py-2 px-3 text-[11px] text-slate-600 dark:text-slate-300">
                                    {(rf.linkedLineNames || []).join('، ') || '—'}
                                  </td>
                                  <td className="py-2 px-3 font-mono text-[11px] text-slate-600 dark:text-slate-300 whitespace-nowrap" dir="ltr">
                                    {[rf.formulaQtyExpr, rf.formulaSerialExpr].filter(Boolean).join(' / ') || '—'}
                                  </td>
                                  <td className="py-2 px-3 font-mono tabular-nums font-bold">
                                    <span className={Number(rf.componentsCount || 0) > 0 ? 'text-emerald-700 dark:text-emerald-300' : 'text-slate-400'}>
                                      {Number(rf.componentsCount || 0).toLocaleString('en-US')}
                                    </span>
                                  </td>
                                  <td className="py-2 px-3 font-mono tabular-nums text-amber-700 dark:text-amber-300">
                                    {Number(rf.parametersCount || 0).toLocaleString('en-US')}
                                  </td>
                                </tr>
                                {isExp && (
                                  <tr className="bg-slate-50/90 dark:bg-slate-900/70">
                                    <td colSpan={7} className="p-3 space-y-3">
                                      {Array.isArray(rf.components) && rf.components.length > 0 ? (
                                        <div>
                                          <div className="text-[11px] font-black text-emerald-700 dark:text-emerald-300 mb-1.5">
                                            لیست مواد مصرفی BOM ({rf.components.length} ردیف از IND_TBL_003):
                                          </div>
                                          <div className="overflow-x-auto border border-emerald-200 dark:border-emerald-900/40 rounded">
                                            <table className="w-full text-[11px] text-right">
                                              <thead className="bg-emerald-50/70 dark:bg-emerald-950/30">
                                                <tr>
                                                  <th className="py-1.5 px-2">#</th>
                                                  <th className="py-1.5 px-2">اسلات (۰۲۲)</th>
                                                  <th className="py-1.5 px-2">کد ماده</th>
                                                  <th className="py-1.5 px-2">نام ماده (GNR_TBL_003)</th>
                                                  <th className="py-1.5 px-2">ضریب / مقدار</th>
                                                  <th className="py-1.5 px-2">مبنای مصرف</th>
                                                  <th className="py-1.5 px-2">فرمول اصلی سایان</th>
                                                </tr>
                                              </thead>
                                              <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800">
                                                {rf.components.map((c: any, ci: number) => (
                                                  <tr key={`${rf.code}_c_${ci}`}>
                                                    <td className="py-1 px-2 font-mono">{c.sortOrder || ci + 1}</td>
                                                    <td className="py-1 px-2 text-slate-500">{c.slotName || '—'}</td>
                                                    <td className="py-1 px-2 font-mono font-bold">{c.compCode}</td>
                                                    <td className="py-1 px-2 font-bold">{c.compName}</td>
                                                    <td className="py-1 px-2 font-mono font-black text-indigo-700 dark:text-indigo-300">{c.qty}</td>
                                                    <td className="py-1 px-2 text-slate-600 dark:text-slate-300">
                                                      {basisLabel(c.consumptionBasis)}
                                                      {c.paramTitle ? ` (${c.paramTitle})` : ''}
                                                    </td>
                                                    <td className="py-1 px-2 font-mono text-[10px] text-slate-500" dir="ltr">
                                                      {c.rawExpr || '—'}
                                                      {c.hadTypoFix ? <span className="mr-1 text-amber-600 font-bold">(اصلاح اعشار)</span> : null}
                                                    </td>
                                                  </tr>
                                                ))}
                                              </tbody>
                                            </table>
                                          </div>
                                        </div>
                                      ) : (
                                        <div className="text-[11px] text-slate-500">
                                          برای این فرمول ردیف مستقیمی در IND_TBL_003 ثبت نشده است
                                          {rf.inheritedFromGroupCode ? ` (گروه والد ${rf.inheritedFromGroupCode} دارای الگوی مشترک است)` : ''}.
                                          {Array.isArray(rf.slots) && rf.slots.length > 0 ? ` اسلات‌های تعریف‌شده در IND_TBL_022: ${rf.slots.map((s: any) => s.slotName).filter(Boolean).join('، ')}` : ''}
                                        </div>
                                      )}

                                      {Array.isArray(rf.parameters) && rf.parameters.length > 0 && (
                                        <div>
                                          <div className="text-[11px] font-black text-amber-700 dark:text-amber-300 mb-1.5">
                                            پارامترهای فرمول ({rf.parameters.length} مورد از IND_TBL_004):
                                          </div>
                                          <div className="flex flex-wrap gap-1.5">
                                            {rf.parameters.map((p: any, pi: number) => (
                                              <span
                                                key={`${rf.code}_p_${pi}`}
                                                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-amber-200 dark:border-amber-800/60 bg-white dark:bg-slate-800 text-[10px]"
                                              >
                                                <span className="font-mono font-black text-amber-700 dark:text-amber-300" dir="ltr">[{p.fpCode}]</span>
                                                <span className="font-bold">{p.title}</span>
                                                {p.defaultValue ? <span className="font-mono text-slate-500">={p.defaultValue}</span> : null}
                                                {p.isSerial ? <span className="text-indigo-600 font-bold">(سری)</span> : p.isOutput ? <span className="text-emerald-600 font-bold">(خروجی)</span> : null}
                                              </span>
                                            ))}
                                          </div>
                                        </div>
                                      )}
                                    </td>
                                  </tr>
                                )}
                              </React.Fragment>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                );
              })()}

              {(activePreview.stats?.bomRecipesCount || 0) === 0 && (
                <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-xs text-amber-800 dark:text-amber-300 flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold">
                    فرمول‌های تولید در این پیش‌نمایش کشف نشدند
                    {activePreview.realBomsDiagnostics?.scannedTables
                      ? ` (جداول بررسی‌شده: ${Number(activePreview.realBomsDiagnostics.scannedTables).toLocaleString('fa-IR')} | نمونه‌گیری موفق: ${Number(activePreview.realBomsDiagnostics.sampledCount || 0).toLocaleString('fa-IR')} | ناموفق/تایم‌اوت: ${Number(activePreview.realBomsDiagnostics.failedCount || 0).toLocaleString('fa-IR')})`
                      : ''}.
                  </span>
                  <span className="text-[11px] font-normal">
                    هنگام همگام‌سازی سنگین اسناد ممکن است SQL Server تایم‌اوت دهد؛ پس از اتمام، دوباره پیش‌نمایش را بزنید.
                  </span>
                </div>
              )}

              {Number(activePreview.productionCardsTableStats?.cardsCountAll || 0) > 0 && (
                <div className="px-3 py-2 rounded-lg bg-indigo-50/70 dark:bg-indigo-950/30 border border-indigo-200/80 dark:border-indigo-900 text-[11px] text-indigo-800 dark:text-indigo-300 flex flex-wrap gap-x-4 gap-y-1">
                  <span className="font-bold">جداول کارت تولید سایان (فاز تکمیلی):</span>
                  <span>کارت سال فعال (IND_TBL_005): <b className="font-mono tabular-nums">{Number(activePreview.productionCardsTableStats.cardsCountFy || 0).toLocaleString('en-US')}</b></span>
                  <span>کل کارت‌ها: <b className="font-mono tabular-nums">{Number(activePreview.productionCardsTableStats.cardsCountAll || 0).toLocaleString('en-US')}</b></span>
                  <span>ردیف‌های کارت (IND_TBL_006): <b className="font-mono tabular-nums">{Number(activePreview.productionCardsTableStats.cardLinesAll || 0).toLocaleString('en-US')}</b></span>
                  <span>پارامترهای محاسبه (IND_TBL_010): <b className="font-mono tabular-nums">{Number(activePreview.productionCardsTableStats.cardParamsAll || 0).toLocaleString('en-US')}</b></span>
                  <span>فیلدهای پویا (IND_TBL_028): <b className="font-mono tabular-nums">{Number(activePreview.productionCardsTableStats.dynamicCardFields || 0).toLocaleString('en-US')}</b></span>
                </div>
              )}

              <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg">
                <table className="w-full text-right text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-800/80">
                    <tr>
                      <th className="py-2 px-3 font-bold">کد عملیات</th>
                      <th className="py-2 px-3 font-bold">نام عملیات تولید</th>
                      <th className="py-2 px-3 font-bold">عنوان در سایان (STR_TBL_006)</th>
                      <th className="py-2 px-3 font-bold">اسناد</th>
                      <th className="py-2 px-3 font-bold">جمع مقدار (Kg)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {(activePreview.discoveredLines || []).map((ln: any) => (
                      <tr key={ln.opCode}>
                        <td className="py-2 px-3 font-mono font-bold text-teal-700 dark:text-teal-400">{ln.opCode}</td>
                        <td className="py-2 px-3 font-bold">{ln.lineName}</td>
                        <td className="py-2 px-3 text-slate-500">{ln.opTitle}</td>
                        <td className="py-2 px-3 font-mono tabular-nums">{Number(ln.docsCount).toLocaleString('en-US')}</td>
                        <td className="py-2 px-3 font-mono tabular-nums font-bold" dir="ltr">{Number(ln.totalQtyKg).toLocaleString('en-US')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* ================= STAGE 7: SALES ORDERS, REMITTANCES & TRADE ================= */}
          {!loadingPreview && activeStage === 'sales_orders_trade' && activePreview && (() => {
            const st = activePreview.stats || {};
            const opRows: any[] = Array.isArray(activePreview.opBreakdown) ? activePreview.opBreakdown : [];
            const sampleTrades: any[] = Array.isArray(activePreview.sampleTradeDocs) ? activePreview.sampleTradeDocs : [];
            const sampleRems: any[] = Array.isArray(activePreview.sampleRemittances) ? activePreview.sampleRemittances : [];
            const sampleOrds: any[] = Array.isArray(activePreview.sampleSalesOrders) ? activePreview.sampleSalesOrders : [];

            const formatRialCompact = (val: number) => {
              const n = Math.round(Number(val) || 0);
              if (!n) return '0 ریال';
              return `${n.toLocaleString('en-US')} ریال`;
            };

            const docTypeBadge = (docType: string, opTitle?: string) => {
              if (docType === 'SALES') {
                return (
                  <span className="inline-flex items-center px-2 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 font-bold text-[11px]">
                    {opTitle || 'فاکتور فروش'}
                  </span>
                );
              }
              if (docType === 'SALES_RETURN') {
                return (
                  <span className="inline-flex items-center px-2 py-0.5 rounded bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800 font-bold text-[11px]">
                    {opTitle || 'مرجوعی فروش'}
                  </span>
                );
              }
              if (docType === 'PURCHASE') {
                return (
                  <span className="inline-flex items-center px-2 py-0.5 rounded bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 font-bold text-[11px]">
                    {opTitle || 'فاکتور خرید'}
                  </span>
                );
              }
              if (docType === 'PURCHASE_RETURN') {
                return (
                  <span className="inline-flex items-center px-2 py-0.5 rounded bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800 font-bold text-[11px]">
                    {opTitle || 'مرجوعی خرید'}
                  </span>
                );
              }
              return <span className="text-[11px] font-bold">{opTitle || docType}</span>;
            };

            return (
              <div className="space-y-4">
                {/* Full-Year Exact KPI Grid */}
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 text-xs">
                  <div className="p-3 rounded-lg bg-emerald-50/70 dark:bg-emerald-950/25 border border-emerald-200/80 dark:border-emerald-900">
                    <div className="text-[11px] text-emerald-800 dark:text-emerald-300 font-bold">فاکتور فروش (کد ۱۲)</div>
                    <div className="text-lg font-black font-mono tabular-nums text-emerald-700 dark:text-emerald-400 mt-0.5">
                      {(st.salesCount || 0).toLocaleString('en-US')}
                    </div>
                    <div className="text-[10px] text-slate-600 dark:text-slate-400 font-mono tabular-nums mt-0.5 truncate" dir="ltr" title={formatRialCompact(st.salesTotalAmount)}>
                      {formatRialCompact(st.salesTotalAmount)}
                    </div>
                  </div>

                  <div className="p-3 rounded-lg bg-rose-50/60 dark:bg-rose-950/20 border border-rose-200/70 dark:border-rose-900">
                    <div className="text-[11px] text-rose-800 dark:text-rose-300 font-bold">مرجوعی فروش (کد ۱۳)</div>
                    <div className="text-lg font-black font-mono tabular-nums text-rose-700 dark:text-rose-400 mt-0.5">
                      {(st.salesReturnCount || 0).toLocaleString('en-US')}
                    </div>
                    <div className="text-[10px] text-slate-600 dark:text-slate-400 font-mono tabular-nums mt-0.5 truncate" dir="ltr" title={formatRialCompact(st.salesReturnAmount)}>
                      {formatRialCompact(st.salesReturnAmount)}
                    </div>
                  </div>

                  <div className="p-3 rounded-lg bg-indigo-50/60 dark:bg-indigo-950/25 border border-indigo-200/80 dark:border-indigo-900">
                    <div className="text-[11px] text-indigo-800 dark:text-indigo-300 font-bold">فاکتور خرید و قطعات (۱۴/۱۶)</div>
                    <div className="text-lg font-black font-mono tabular-nums text-indigo-700 dark:text-indigo-400 mt-0.5">
                      {(st.purchaseCount || 0).toLocaleString('en-US')}
                    </div>
                    <div className="text-[10px] text-slate-600 dark:text-slate-400 font-mono tabular-nums mt-0.5 truncate" dir="ltr" title={formatRialCompact(st.purchaseTotalAmount)}>
                      {formatRialCompact(st.purchaseTotalAmount)}
                    </div>
                  </div>

                  <div className="p-3 rounded-lg bg-amber-50/60 dark:bg-amber-950/20 border border-amber-200/80 dark:border-amber-900">
                    <div className="text-[11px] text-amber-800 dark:text-amber-300 font-bold">مرجوعی خرید (۱۵/۱۸)</div>
                    <div className="text-lg font-black font-mono tabular-nums text-amber-700 dark:text-amber-400 mt-0.5">
                      {(st.purchaseReturnCount || 0).toLocaleString('en-US')}
                    </div>
                    <div className="text-[10px] text-slate-600 dark:text-slate-400 font-mono tabular-nums mt-0.5 truncate" dir="ltr" title={formatRialCompact(st.purchaseReturnAmount)}>
                      {formatRialCompact(st.purchaseReturnAmount)}
                    </div>
                  </div>

                  <div className="p-3 rounded-lg bg-teal-50/70 dark:bg-teal-950/25 border border-teal-200/80 dark:border-teal-900">
                    <div className="text-[11px] text-teal-800 dark:text-teal-300 font-bold">حواله فروش انبار (کد ۲۳)</div>
                    <div className="text-lg font-black font-mono tabular-nums text-teal-700 dark:text-teal-400 mt-0.5">
                      {(st.remittancesCount || 0).toLocaleString('en-US')}
                    </div>
                    <div className="text-[10px] text-slate-600 dark:text-slate-400 mt-0.5 truncate">
                      فاکتورشده: {(st.invoicedRemittancesCount || 0).toLocaleString('en-US')} · مانده: {(st.pendingRemittancesCount || 0).toLocaleString('en-US')}
                    </div>
                  </div>

                  <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700">
                    <div className="text-[11px] text-slate-700 dark:text-slate-300 font-bold">پیش‌فاکتور و سفارشات</div>
                    <div className="text-lg font-black font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
                      {(st.salesOrdersCount || 0).toLocaleString('en-US')}
                    </div>
                    <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                      پیش‌فاکتور ۱۱: {(st.proformaCount || 0).toLocaleString('en-US')} · سفارشات: {(st.ordersSubsys3Count || 0).toLocaleString('en-US')}
                    </div>
                  </div>
                </div>

                {/* Uncapped Full-Year Notice */}
                <div className="px-3 py-2 rounded-lg bg-teal-50/60 dark:bg-teal-950/25 border border-teal-200/70 dark:border-teal-900 text-[11px] text-teal-900 dark:text-teal-200 flex flex-wrap items-center justify-between gap-2">
                  <span>
                    آمار بالا تعداد و مبلغ دقیق کل سال مالی <strong>{activePreview.fiscalYearShamsi}</strong> در ۳ زیرسیستم سایان (خرید و فروش، حواله فروش انبار کد ۲۳، دریافت سفارشات) است. با کلیک روی «تایید و ذخیره نهایی»، ۱۰۰٪ تمام اسناد و ردیف‌ها به‌صورت صفحه‌بندی‌شده و بدون هیچ سقف تعدادی در دیتابیس مرکزی ذخیره می‌شوند.
                  </span>
                  <span className="font-mono text-[11px] font-bold shrink-0">
                    جمع اسناد: {((st.tradeDocsCount || 0) + (st.remittancesCount || 0) + (st.salesOrdersCount || 0)).toLocaleString('en-US')} سند
                  </span>
                </div>

                {/* 4-Tab Inspection Bar */}
                <div className="flex flex-wrap gap-1.5 border-b border-slate-200 dark:border-slate-800 pb-2">
                  {[
                    { id: 'ops' as const, label: 'تفکیک سرفصل‌ها و عملیات سایان', count: opRows.length },
                    { id: 'trade' as const, label: 'فاکتورهای خرید و فروش', count: st.tradeDocsCount || sampleTrades.length },
                    { id: 'remittances' as const, label: 'حواله‌های فروش (کد ۲۳)', count: st.remittancesCount || sampleRems.length },
                    { id: 'orders' as const, label: 'پیش‌فاکتورها و سفارشات', count: st.salesOrdersCount || sampleOrds.length }
                  ].map((tab) => {
                    const isActive = stage7PreviewTab === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setStage7PreviewTab(tab.id)}
                        className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-bold transition-colors flex items-center gap-1.5 ${
                          isActive
                            ? 'bg-teal-700 text-white shadow-sm'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                        }`}
                      >
                        <span>{tab.label}</span>
                        <span
                          className={`font-mono text-[11px] px-1.5 py-0.5 rounded ${
                            isActive ? 'bg-white/20 text-white' : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          {Number(tab.count || 0).toLocaleString('en-US')}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {/* TAB 1: Exact Sayan Operation Breakdown */}
                {stage7PreviewTab === 'ops' && (
                  <div className="overflow-x-auto max-h-[380px] border border-slate-200 dark:border-slate-800 rounded-lg">
                    <table className="w-full text-right text-xs">
                      <thead className="bg-slate-50 dark:bg-slate-800/80 sticky top-0 z-10">
                        <tr>
                          <th className="py-2 px-3 font-bold">زیرسیستم سایان</th>
                          <th className="py-2 px-3 font-bold">کد</th>
                          <th className="py-2 px-3 font-bold">عنوان عملیات (STR_TBL_006)</th>
                          <th className="py-2 px-3 font-bold">تعداد سند</th>
                          <th className="py-2 px-3 font-bold">تعداد ردیف</th>
                          <th className="py-2 px-3 font-bold">جمع مقدار / وزن</th>
                          <th className="py-2 px-3 font-bold">مبلغ خالص (ریال)</th>
                          <th className="py-2 px-3 font-bold">مقصد در دلکام</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {opRows.length === 0 ? (
                          <tr>
                            <td colSpan={8} className="py-8 text-center text-slate-400">
                              سندی در سال مالی جاری یافت نشد.
                            </td>
                          </tr>
                        ) : (
                          opRows.map((op) => (
                            <tr key={op.key} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                              <td className="py-2 px-3 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                                <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 ml-1">
                                  {op.subSystem}
                                </span>
                                {op.subSystemTitle}
                              </td>
                              <td className="py-2 px-3 font-mono font-black text-teal-700 dark:text-teal-400">{op.opCode}</td>
                              <td className="py-2 px-3 font-bold text-slate-900 dark:text-slate-100">{op.opTitle}</td>
                              <td className="py-2 px-3 font-mono font-black tabular-nums text-slate-900 dark:text-slate-100">
                                {Number(op.docsCount || 0).toLocaleString('en-US')}
                              </td>
                              <td className="py-2 px-3 font-mono tabular-nums text-slate-600 dark:text-slate-400">
                                {Number(op.linesCount || 0).toLocaleString('en-US')}
                              </td>
                              <td className="py-2 px-3 font-mono tabular-nums text-slate-700 dark:text-slate-300" dir="ltr">
                                {Number(op.totalQty || 0).toLocaleString('en-US', { maximumFractionDigits: 2 })}
                              </td>
                              <td className="py-2 px-3 font-mono font-bold tabular-nums text-emerald-700 dark:text-emerald-400" dir="ltr">
                                {Number(op.totalNetPayable || 0).toLocaleString('en-US')}
                              </td>
                              <td className="py-2 px-3 text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap">
                                {op.delkamTarget}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                )}

                {/* TAB 2: Sample Trade Invoices (SubSystem 2) */}
                {stage7PreviewTab === 'trade' && (
                  <div className="overflow-x-auto max-h-[380px] border border-slate-200 dark:border-slate-800 rounded-lg">
                    <table className="w-full text-right text-xs">
                      <thead className="bg-slate-50 dark:bg-slate-800/80 sticky top-0 z-10">
                        <tr>
                          <th className="py-2 px-3 font-bold">شماره / بایگانی</th>
                          <th className="py-2 px-3 font-bold">عملیات / نوع</th>
                          <th className="py-2 px-3 font-bold">تاریخ</th>
                          <th className="py-2 px-3 font-bold">طرف حساب</th>
                          <th className="py-2 px-3 font-bold">ردیف</th>
                          <th className="py-2 px-3 font-bold">مالیات (ریال)</th>
                          <th className="py-2 px-3 font-bold">مبلغ خالص (ریال)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {sampleTrades.length === 0 ? (
                          <tr>
                            <td colSpan={7} className="py-8 text-center text-slate-400">
                              فاکتور خرید یا فروشی در پیش‌نمایش یافت نشد.
                            </td>
                          </tr>
                        ) : (
                          sampleTrades.map((td) => (
                            <tr key={td.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                              <td className="py-2 px-3 font-mono whitespace-nowrap">
                                <span className="font-black text-teal-700 dark:text-teal-400">{td.docNo}</span>
                                {td.archiveCode && td.archiveCode !== td.docNo && (
                                  <span className="text-[10px] text-slate-400 mr-1.5">({td.archiveCode})</span>
                                )}
                              </td>
                              <td className="py-2 px-3 whitespace-nowrap">
                                <div className="flex items-center gap-1.5">
                                  {docTypeBadge(td.docType, td.sayanOpTitle)}
                                  {td.isOfficial === 'official' && (
                                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-sky-100 dark:bg-sky-900/40 text-sky-700 dark:text-sky-300 font-bold">
                                      رسمی
                                    </span>
                                  )}
                                  {td.isOfficial === 'unofficial' && (
                                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                                      غیررسمی
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td className="py-2 px-3 font-mono tabular-nums whitespace-nowrap">{td.dateJalali}</td>
                              <td className="py-2 px-3 max-w-[220px] truncate" title={td.partyName}>
                                {td.partyName}
                                {td.partyCode && <span className="font-mono text-[10px] text-slate-400 mr-1">({td.partyCode})</span>}
                              </td>
                              <td className="py-2 px-3 font-mono tabular-nums text-slate-500">{td.lineCount || 0}</td>
                              <td className="py-2 px-3 font-mono tabular-nums text-slate-500" dir="ltr">
                                {Number(td.taxAmount || 0).toLocaleString('en-US')}
                              </td>
                              <td className="py-2 px-3 font-mono font-bold tabular-nums text-emerald-700 dark:text-emerald-400" dir="ltr">
                                {Number(td.netTotalAmount || 0).toLocaleString('en-US')}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                )}

                {/* TAB 3: Sample Sales Exit Remittances (SubSystem 1 Op 23) */}
                {stage7PreviewTab === 'remittances' && (
                  <div className="overflow-x-auto max-h-[380px] border border-slate-200 dark:border-slate-800 rounded-lg">
                    <table className="w-full text-right text-xs">
                      <thead className="bg-slate-50 dark:bg-slate-800/80 sticky top-0 z-10">
                        <tr>
                          <th className="py-2 px-3 font-bold">شماره / بایگانی</th>
                          <th className="py-2 px-3 font-bold">تاریخ</th>
                          <th className="py-2 px-3 font-bold">مشتری</th>
                          <th className="py-2 px-3 font-bold">انبار مبدا</th>
                          <th className="py-2 px-3 font-bold">ردیف</th>
                          <th className="py-2 px-3 font-bold">وزن خالص (Kg)</th>
                          <th className="py-2 px-3 font-bold">وضعیت فاکتور (STR_TBL_021)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {sampleRems.length === 0 ? (
                          <tr>
                            <td colSpan={7} className="py-8 text-center text-slate-400">
                              حواله فروشی در سال مالی جاری یافت نشد.
                            </td>
                          </tr>
                        ) : (
                          sampleRems.map((rem) => (
                            <tr key={rem.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                              <td className="py-2 px-3 font-mono whitespace-nowrap">
                                <span className="font-black text-teal-700 dark:text-teal-400">{rem.remittanceNo}</span>
                                {rem.archiveCode && rem.archiveCode !== rem.remittanceNo && (
                                  <span className="text-[10px] text-slate-400 mr-1.5">({rem.archiveCode})</span>
                                )}
                              </td>
                              <td className="py-2 px-3 font-mono tabular-nums whitespace-nowrap">{rem.dateJalali}</td>
                              <td className="py-2 px-3 max-w-[220px] truncate" title={rem.customerName}>
                                {rem.customerName}
                              </td>
                              <td className="py-2 px-3 text-slate-600 dark:text-slate-300 whitespace-nowrap">{rem.warehouseName}</td>
                              <td className="py-2 px-3 font-mono tabular-nums text-slate-500">{rem.lineCount || 0}</td>
                              <td className="py-2 px-3 font-mono font-bold tabular-nums" dir="ltr">
                                {Number(rem.totalNetWeightKg || 0).toLocaleString('en-US', { maximumFractionDigits: 2 })}
                              </td>
                              <td className="py-2 px-3 whitespace-nowrap">
                                {rem.status === 'INVOICED' ? (
                                  <span className="inline-flex items-center px-2 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 font-bold text-[11px]">
                                    فاکتور شده{rem.linkedInvoiceNo ? ` (#${rem.linkedInvoiceNo})` : ''}
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center px-2 py-0.5 rounded bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800 font-bold text-[11px]">
                                    در انتظار صدور فاکتور
                                  </span>
                                )}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                )}

                {/* TAB 4: Sample Proformas & Commercial Orders */}
                {stage7PreviewTab === 'orders' && (
                  <div className="overflow-x-auto max-h-[380px] border border-slate-200 dark:border-slate-800 rounded-lg">
                    <table className="w-full text-right text-xs">
                      <thead className="bg-slate-50 dark:bg-slate-800/80 sticky top-0 z-10">
                        <tr>
                          <th className="py-2 px-3 font-bold">شماره / بایگانی</th>
                          <th className="py-2 px-3 font-bold">عملیات / نوع</th>
                          <th className="py-2 px-3 font-bold">تاریخ</th>
                          <th className="py-2 px-3 font-bold">طرف حساب</th>
                          <th className="py-2 px-3 font-bold">ردیف</th>
                          <th className="py-2 px-3 font-bold">مبلغ (ریال)</th>
                          <th className="py-2 px-3 font-bold">وضعیت</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {sampleOrds.length === 0 ? (
                          <tr>
                            <td colSpan={7} className="py-8 text-center text-slate-400">
                              پیش‌فاکتور یا سفارش بازرگانی در سال مالی جاری یافت نشد.
                            </td>
                          </tr>
                        ) : (
                          sampleOrds.map((ord) => (
                            <tr key={ord.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                              <td className="py-2 px-3 font-mono whitespace-nowrap">
                                <span className="font-black text-teal-700 dark:text-teal-400">{ord.orderNo}</span>
                                {ord.archiveCode && ord.archiveCode !== ord.orderNo && (
                                  <span className="text-[10px] text-slate-400 mr-1.5">({ord.archiveCode})</span>
                                )}
                              </td>
                              <td className="py-2 px-3 whitespace-nowrap">
                                <span
                                  className={`inline-flex items-center px-2 py-0.5 rounded font-bold text-[11px] border ${
                                    ord.orderType === 'PURCHASE_ORDER'
                                      ? 'bg-violet-50 dark:bg-violet-950/40 text-violet-700 dark:text-violet-300 border-violet-200 dark:border-violet-800'
                                      : 'bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-800'
                                  }`}
                                >
                                  {ord.sayanOpTitle || (ord.orderType === 'PURCHASE_ORDER' ? 'سفارش خرید' : 'پیش‌فاکتور فروش')}
                                </span>
                              </td>
                              <td className="py-2 px-3 font-mono tabular-nums whitespace-nowrap">{ord.dateJalali}</td>
                              <td className="py-2 px-3 max-w-[220px] truncate" title={ord.partyName}>
                                {ord.partyName}
                              </td>
                              <td className="py-2 px-3 font-mono tabular-nums text-slate-500">{ord.lineCount || 0}</td>
                              <td className="py-2 px-3 font-mono font-bold tabular-nums" dir="ltr">
                                {Number(ord.netTotalAmount || 0).toLocaleString('en-US')}
                              </td>
                              <td className="py-2 px-3 whitespace-nowrap">
                                {ord.status === 'CONVERTED_TO_INVOICE' ? (
                                  <span className="inline-flex items-center px-2 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 text-[11px] font-bold">
                                    تبدیل شده
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-[11px] font-bold">
                                    باز / کارتابل
                                  </span>
                                )}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            );
          })()}

          {/* ================= STAGE 8: ACCOUNTING ================= */}
          {!loadingPreview && activeStage === 'accounting' && activePreview && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs">
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-800">
                  <div className="text-[11px] text-slate-500">گروه حساب</div>
                  <div className="text-base font-black font-mono mt-0.5">{activePreview.stats?.groupsCount || 0}</div>
                </div>
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-800">
                  <div className="text-[11px] text-slate-500">کل</div>
                  <div className="text-base font-black font-mono mt-0.5">{activePreview.stats?.kolCount || 0}</div>
                </div>
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-800">
                  <div className="text-[11px] text-slate-500">معین</div>
                  <div className="text-base font-black font-mono mt-0.5">{activePreview.stats?.moeinCount || 0}</div>
                </div>
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-800">
                  <div className="text-[11px] text-slate-500">تفصیل</div>
                  <div className="text-base font-black font-mono mt-0.5">{(activePreview.stats?.tafsiliCount || 0).toLocaleString('en-US')}</div>
                </div>
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-800 col-span-2 sm:col-span-1">
                  <div className="text-[11px] text-slate-500">اسناد {activePreview.fiscalYearShamsi}</div>
                  <div className="text-base font-black font-mono text-teal-700 dark:text-teal-400 mt-0.5">
                    {(activePreview.stats?.totalVouchers || 0).toLocaleString('en-US')}
                  </div>
                </div>
              </div>
              {activePreview.extendedAuditStats && (
                <div className="px-3 py-2 rounded-lg bg-indigo-50/70 dark:bg-indigo-950/30 border border-indigo-200/80 dark:border-indigo-900 text-[11px] text-indigo-800 dark:text-indigo-300 flex flex-wrap gap-x-4 gap-y-1">
                  <span className="font-bold">جداول کنترلی حسابداری سایان (فاز تکمیلی):</span>
                  <span>سال‌های مالی (ACT_TBL_011): <b className="font-mono tabular-nums">{Number(activePreview.extendedAuditStats.fiscalYearsCount || 0).toLocaleString('en-US')}</b> (بسته: {Number(activePreview.extendedAuditStats.closedFiscalYearsCount || 0).toLocaleString('en-US')})</span>
                  <span>قوانین سند خودکار (ACT_TBL_013): <b className="font-mono tabular-nums">{Number(activePreview.extendedAuditStats.autoPostingRulesCount || 0).toLocaleString('en-US')}</b></span>
                  <span>تاریخ‌های قفل (ACT_TBL_022): <b className="font-mono tabular-nums">{Number(activePreview.extendedAuditStats.lockDatesCount || 0).toLocaleString('en-US')}</b></span>
                  <span>اسنپ‌شات‌ها (ACT_TBL_023/024): <b className="font-mono tabular-nums">{Number(activePreview.extendedAuditStats.snapshotsCount || 0).toLocaleString('en-US')} / {Number(activePreview.extendedAuditStats.snapshotLinesCount || 0).toLocaleString('en-US')}</b></span>
                </div>
              )}

              {(activePreview.sampleVouchers || []).length > 0 && (
                <div className="overflow-x-auto max-h-[300px] border border-slate-200 dark:border-slate-800 rounded-lg">
                  <table className="w-full text-right text-xs">
                    <thead className="bg-slate-50 dark:bg-slate-800/80 sticky top-0">
                      <tr>
                        <th className="py-2 px-3 font-bold">شماره سند</th>
                        <th className="py-2 px-3 font-bold">تاریخ</th>
                        <th className="py-2 px-3 font-bold">نوع</th>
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
                          <td className="py-2 px-3 font-mono tabular-nums" dir="ltr">{Number(v.totalDebit || 0).toLocaleString('en-US')}</td>
                          <td className="py-2 px-3 font-mono tabular-nums" dir="ltr">{Number(v.totalCredit || 0).toLocaleString('en-US')}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* ================= STAGE 9: TREASURY & CHEQUES (BUR_TBL_*) ================= */}
          {!loadingPreview && activeStage === 'treasury_cheques' && activePreview && (() => {
            const st = activePreview.stats || {};
            const opRows: any[] = Array.isArray(activePreview.opBreakdown) ? activePreview.opBreakdown : [];
            const sampleCheques: any[] = Array.isArray(activePreview.sampleCheques) ? activePreview.sampleCheques : [];
            const sampleDocs: any[] = Array.isArray(activePreview.sampleTreasuryDocs) ? activePreview.sampleTreasuryDocs : [];
            const sampleBanks: any[] = Array.isArray(activePreview.sampleBanks) ? activePreview.sampleBanks : [];
            const sampleBooks: any[] = Array.isArray(activePreview.sampleChequeBooks) ? activePreview.sampleChequeBooks : [];
            const trsStatusBadge = (s: string) => {
              if (s === 'CLEARED') return 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-900';
              if (s === 'BOUNCED') return 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-900';
              if (s === 'ENDORSED') return 'bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/40 dark:text-indigo-300 dark:border-indigo-900';
              if (s === 'IN_BANK_COLLECTION') return 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-900';
              return 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700';
            };
            const accountTypeLabel = (t: string) =>
              t === 'CASHBOX' ? 'صندوق' : t === 'PETTY_CASH' ? 'تنخواه' : 'حساب بانکی';

            return (
              <div className="space-y-4">
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 text-xs">
                  <div className="p-3 rounded-lg bg-teal-50/70 dark:bg-teal-950/30 border border-teal-200/80 dark:border-teal-900">
                    <div className="text-[11px] text-teal-800 dark:text-teal-300 font-bold">اسناد خزانه ({activePreview.fiscalYearShamsi})</div>
                    <div className="text-base font-black font-mono text-teal-700 dark:text-teal-300 mt-0.5">
                      {Number(st.treasuryDocsCount || 0).toLocaleString('en-US')}
                    </div>
                    <div className="text-[10px] text-teal-700/80 dark:text-teal-400 mt-0.5">
                      {activePreview.sourceMode === 'BUR_NATIVE' ? 'مستقیم از BUR_TBL_008' : 'حالت پشتیبان ACT'}
                    </div>
                  </div>
                  <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-800">
                    <div className="text-[11px] text-slate-500">دریافت / پرداخت</div>
                    <div className="text-sm font-black font-mono mt-0.5 text-slate-800 dark:text-slate-100">
                      <span className="text-emerald-600 dark:text-emerald-400">{Number(st.receiptsCount || 0).toLocaleString('en-US')}</span>
                      <span className="mx-1 text-slate-400">/</span>
                      <span className="text-rose-600 dark:text-rose-400">{Number(st.paymentsCount || 0).toLocaleString('en-US')}</span>
                    </div>
                    <div className="text-[10px] text-slate-500 mt-0.5">واگذاری و چک: {Number(st.transfersCount || 0).toLocaleString('en-US')}</div>
                  </div>
                  <div className="p-3 rounded-lg bg-indigo-50/70 dark:bg-indigo-950/30 border border-indigo-200/80 dark:border-indigo-900">
                    <div className="text-[11px] text-indigo-800 dark:text-indigo-300 font-bold">برگه‌های چک (BUR_TBL_012)</div>
                    <div className="text-base font-black font-mono text-indigo-700 dark:text-indigo-300 mt-0.5">
                      {Number(st.chequesCount || 0).toLocaleString('en-US')}
                    </div>
                    <div className="text-[10px] text-indigo-700/80 dark:text-indigo-400 mt-0.5">
                      صیادی: {Number(st.withSayadCount || 0).toLocaleString('en-US')} · وصول‌شده: {Number(st.clearedChequesCount || 0).toLocaleString('en-US')}
                    </div>
                  </div>
                  <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-800">
                    <div className="text-[11px] text-slate-500">دسته‌چک‌ها (BUR_TBL_011)</div>
                    <div className="text-base font-black font-mono mt-0.5">
                      {Number(st.chequeBooksCount || 0).toLocaleString('en-US')}
                    </div>
                    <div className="text-[10px] text-slate-500 mt-0.5">برگشتی: {Number(st.bouncedChequesCount || 0).toLocaleString('en-US')}</div>
                  </div>
                  <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-800">
                    <div className="text-[11px] text-slate-500">بانک، صندوق و تنخواه</div>
                    <div className="text-base font-black font-mono mt-0.5">
                      {Number(st.totalAccountsCount || st.bankAccountsCount || 0).toLocaleString('en-US')}
                    </div>
                    <div className="text-[10px] text-slate-500 mt-0.5">
                      بانک {st.bankAccountsCount || 0} · صندوق {st.cashboxesCount || 0} · تنخواه {st.pettyCashCount || 0}
                    </div>
                  </div>
                  <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-800">
                    <div className="text-[11px] text-slate-500">جمع گردش خزانه (ریال)</div>
                    <div className="text-xs font-black font-mono tabular-nums mt-1 text-slate-800 dark:text-slate-100" dir="ltr">
                      {Number(st.totalTreasuryAmountRials || 0).toLocaleString('en-US')}
                    </div>
                  </div>
                </div>
                {activePreview.extendedAuditStats && (
                  <div className="px-3 py-2 rounded-lg bg-indigo-50/70 dark:bg-indigo-950/30 border border-indigo-200/80 dark:border-indigo-900 text-[11px] text-indigo-800 dark:text-indigo-300 flex flex-wrap gap-x-4 gap-y-1">
                    <span className="font-bold">جداول تکمیلی خزانه سایان (فاز تکمیلی):</span>
                    <span>عناوین عملیات (BUR_TBL_015): <b className="font-mono tabular-nums">{Number(activePreview.extendedAuditStats.opTitlesCount || 0).toLocaleString('en-US')}</b></span>
                    <span>لینک تسویه به سند/فاکتور (BUR_TBL_010): <b className="font-mono tabular-nums">{Number(activePreview.extendedAuditStats.voucherLinksCount || 0).toLocaleString('en-US')}</b></span>
                    <span>گروه بانک و صندوق (GNR_TBL_004): <b className="font-mono tabular-nums">{Number(activePreview.extendedAuditStats.bankCashGroupsCount || 0).toLocaleString('en-US')}</b></span>
                  </div>
                )}

                {/* 4 Responsive Sub-Tabs */}
                <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-200 dark:border-slate-800 pb-2">
                  {[
                    { id: 'ops', label: `تفکیک عملیات خزانه (${opRows.length})` },
                    { id: 'cheques', label: `برگه‌های چک و صیادی (${Number(st.chequesCount || 0).toLocaleString('en-US')})` },
                    { id: 'docs', label: `آخرین اسناد خزانه (${sampleDocs.length})` },
                    { id: 'banks', label: `بانک‌ها، صندوق و دسته‌چک (${sampleBanks.length + sampleBooks.length})` }
                  ].map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setStage9PreviewTab(tab.id as any)}
                      className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                        stage9PreviewTab === tab.id
                          ? 'bg-teal-600 text-white shadow-xs'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                {/* TAB 1: OP BREAKDOWN */}
                {stage9PreviewTab === 'ops' && (
                  <div className="overflow-x-auto max-h-[340px] border border-slate-200 dark:border-slate-800 rounded-lg">
                    <table className="w-full text-right text-xs">
                      <thead className="bg-slate-50 dark:bg-slate-800/80 sticky top-0">
                        <tr>
                          <th className="py-2 px-3 font-bold">کد عملیات</th>
                          <th className="py-2 px-3 font-bold">عنوان عملیات (BUR_TBL_004)</th>
                          <th className="py-2 px-3 font-bold">تعداد سند</th>
                          <th className="py-2 px-3 font-bold">تعداد ردیف</th>
                          <th className="py-2 px-3 font-bold">ردیف چکی</th>
                          <th className="py-2 px-3 font-bold">جمع مبلغ (ریال)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {opRows.map((op: any) => (
                          <tr key={`bur_op_${op.opCode}`} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                            <td className="py-2 px-3 font-mono font-black text-teal-700 dark:text-teal-400">{op.opCode}</td>
                            <td className="py-2 px-3 font-bold">{op.opTitle}</td>
                            <td className="py-2 px-3 font-mono font-bold tabular-nums">{Number(op.docsCount || 0).toLocaleString('en-US')}</td>
                            <td className="py-2 px-3 font-mono tabular-nums text-slate-600 dark:text-slate-400">{Number(op.rowsCount || 0).toLocaleString('en-US')}</td>
                            <td className="py-2 px-3 font-mono tabular-nums text-indigo-600 dark:text-indigo-400">{Number(op.chequeRowsCount || 0).toLocaleString('en-US')}</td>
                            <td className="py-2 px-3 font-mono tabular-nums font-bold" dir="ltr">{Number(op.totalAmountRials || 0).toLocaleString('en-US')}</td>
                          </tr>
                        ))}
                        {opRows.length === 0 && (
                          <tr>
                            <td colSpan={6} className="py-6 text-center text-slate-400">عملیات خزانه‌ای در سال مالی فعال یافت نشد.</td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                )}

                {/* TAB 2: CHEQUES LEDGER */}
                {stage9PreviewTab === 'cheques' && (
                  <div className="overflow-x-auto max-h-[340px] border border-slate-200 dark:border-slate-800 rounded-lg">
                    <table className="w-full text-right text-xs">
                      <thead className="bg-slate-50 dark:bg-slate-800/80 sticky top-0">
                        <tr>
                          <th className="py-2 px-3 font-bold">سریال چک</th>
                          <th className="py-2 px-3 font-bold">شناسه صیادی</th>
                          <th className="py-2 px-3 font-bold">سررسید</th>
                          <th className="py-2 px-3 font-bold">بانک</th>
                          <th className="py-2 px-3 font-bold">صادرکننده / طرف حساب</th>
                          <th className="py-2 px-3 font-bold">وضعیت</th>
                          <th className="py-2 px-3 font-bold">مبلغ (ریال)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {sampleCheques.slice(0, 80).map((c: any) => (
                          <tr key={c.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                            <td className="py-2 px-3 font-mono font-bold text-indigo-700 dark:text-indigo-400">{c.chequeSerial}</td>
                            <td className="py-2 px-3 font-mono text-[11px]">{c.sayadiId || '—'}</td>
                            <td className="py-2 px-3 font-mono tabular-nums">{c.dueDateJalali}</td>
                            <td className="py-2 px-3">{c.bankName}</td>
                            <td className="py-2 px-3">{c.partyName || c.drawerName}</td>
                            <td className="py-2 px-3">
                              <span className={`inline-block px-2 py-0.5 rounded border text-[10px] font-bold ${trsStatusBadge(c.chequeStatus)}`}>
                                {c.statusText}
                              </span>
                            </td>
                            <td className="py-2 px-3 font-mono tabular-nums font-bold" dir="ltr">{Number(c.amountRials || 0).toLocaleString('en-US')}</td>
                          </tr>
                        ))}
                        {sampleCheques.length === 0 && (
                          <tr>
                            <td colSpan={7} className="py-6 text-center text-slate-400">برگه چکی در سال مالی فعال یافت نشد.</td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                )}

                {/* TAB 3: SAMPLE TREASURY DOCS */}
                {stage9PreviewTab === 'docs' && (
                  <div className="overflow-x-auto max-h-[340px] border border-slate-200 dark:border-slate-800 rounded-lg">
                    <table className="w-full text-right text-xs">
                      <thead className="bg-slate-50 dark:bg-slate-800/80 sticky top-0">
                        <tr>
                          <th className="py-2 px-3 font-bold">بایگانی / سند</th>
                          <th className="py-2 px-3 font-bold">تاریخ</th>
                          <th className="py-2 px-3 font-bold">عملیات</th>
                          <th className="py-2 px-3 font-bold">طرف حساب</th>
                          <th className="py-2 px-3 font-bold">سریال چک</th>
                          <th className="py-2 px-3 font-bold">مبلغ (ریال)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {sampleDocs.slice(0, 80).map((t: any) => (
                          <tr key={t.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                            <td className="py-2 px-3 font-mono font-bold text-teal-700 dark:text-teal-400">{t.archiveCode || t.docNo}</td>
                            <td className="py-2 px-3 font-mono tabular-nums">{t.dateJalali}</td>
                            <td className="py-2 px-3 font-bold">{t.opTitle || t.docType}</td>
                            <td className="py-2 px-3">{t.partyName}</td>
                            <td className="py-2 px-3 font-mono">{t.chequeSerial || '—'}</td>
                            <td className="py-2 px-3 font-mono tabular-nums font-bold" dir="ltr">{Number(t.amountRials || 0).toLocaleString('en-US')}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {/* TAB 4: BANK ACCOUNTS, CASHBOXES & CHEQUE BOOKS */}
                {stage9PreviewTab === 'banks' && (
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                    <div className="overflow-x-auto max-h-[320px] border border-slate-200 dark:border-slate-800 rounded-lg">
                      <div className="px-3 py-2 bg-slate-50 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-800 text-xs font-black">
                        حساب‌های بانکی، صندوق‌ها و تنخواه‌داران ({sampleBanks.length})
                      </div>
                      <table className="w-full text-right text-xs">
                        <thead className="bg-slate-50/70 dark:bg-slate-800/60 sticky top-0">
                          <tr>
                            <th className="py-2 px-3 font-bold">کد</th>
                            <th className="py-2 px-3 font-bold">عنوان</th>
                            <th className="py-2 px-3 font-bold">نوع</th>
                            <th className="py-2 px-3 font-bold">مانده (ریال)</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                          {sampleBanks.map((b: any) => (
                            <tr key={b.id}>
                              <td className="py-2 px-3 font-mono text-teal-700 dark:text-teal-400">{b.code}</td>
                              <td className="py-2 px-3 font-medium">{b.bankName}</td>
                              <td className="py-2 px-3 text-[11px] text-slate-500">{accountTypeLabel(b.accountType)}</td>
                              <td className="py-2 px-3 font-mono tabular-nums font-bold" dir="ltr">{Number(b.balanceRials || 0).toLocaleString('en-US')}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    <div className="overflow-x-auto max-h-[320px] border border-slate-200 dark:border-slate-800 rounded-lg">
                      <div className="px-3 py-2 bg-slate-50 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-800 text-xs font-black">
                        دسته‌چک‌های ثبت‌شده در سایان — BUR_TBL_011 ({sampleBooks.length})
                      </div>
                      <table className="w-full text-right text-xs">
                        <thead className="bg-slate-50/70 dark:bg-slate-800/60 sticky top-0">
                          <tr>
                            <th className="py-2 px-3 font-bold">کد</th>
                            <th className="py-2 px-3 font-bold">حساب بانکی</th>
                            <th className="py-2 px-3 font-bold">از سریال تا</th>
                            <th className="py-2 px-3 font-bold">برگ</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                          {sampleBooks.map((cb: any) => (
                            <tr key={cb.id}>
                              <td className="py-2 px-3 font-mono font-bold text-indigo-700 dark:text-indigo-400">{cb.series}</td>
                              <td className="py-2 px-3">{cb.bankName}</td>
                              <td className="py-2 px-3 font-mono text-[11px]" dir="ltr">{cb.fromSerial} .. {cb.toSerial}</td>
                              <td className="py-2 px-3 font-mono font-bold">{cb.leavesCount}</td>
                            </tr>
                          ))}
                          {sampleBooks.length === 0 && (
                            <tr>
                              <td colSpan={4} className="py-6 text-center text-slate-400">دسته‌چکی در BUR_TBL_011 یافت نشد.</td>
                            </tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>
            );
          })()}

          {/* ================= STAGE 10: PAYROLL (PAY_TBL_*) & FIXED ASSETS ================= */}
          {!loadingPreview && activeStage === 'payroll_fixed_assets' && activePreview && (() => {
            const st = activePreview.stats || {};
            const monthlyRows: any[] = Array.isArray(activePreview.monthlyBreakdown) ? activePreview.monthlyBreakdown : [];
            const sampleSlips: any[] = Array.isArray(activePreview.samplePayrollSlips) ? activePreview.samplePayrollSlips : [];
            const sampleEmps: any[] = Array.isArray(activePreview.sampleEmployees) ? activePreview.sampleEmployees : [];
            const sampleAssets: any[] = Array.isArray(activePreview.sampleFixedAssets) ? activePreview.sampleFixedAssets : [];

            return (
              <div className="space-y-4">
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2 text-xs">
                  <div className="p-3 rounded-lg bg-teal-50/70 dark:bg-teal-950/30 border border-teal-200/80 dark:border-teal-900">
                    <div className="text-[11px] text-teal-800 dark:text-teal-300 font-bold">پرسنل (PAY_TBL_007)</div>
                    <div className="text-base font-black font-mono text-teal-700 dark:text-teal-300 mt-0.5">
                      {Number(st.activeEmployeesCount || st.employeesCount || 0).toLocaleString('en-US')}
                      <span className="text-[11px] font-normal text-slate-500 mr-1">فعال</span>
                    </div>
                    <div className="text-[10px] text-teal-700/80 dark:text-teal-400 mt-0.5">
                      کل پرسنل: {Number(st.employeesCount || 0).toLocaleString('en-US')} (غیرفعال: {st.inactiveEmployeesCount || 0})
                    </div>
                  </div>
                  <div className="p-3 rounded-lg bg-indigo-50/70 dark:bg-indigo-950/30 border border-indigo-200/80 dark:border-indigo-900">
                    <div className="text-[11px] text-indigo-800 dark:text-indigo-300 font-bold">
                      فیش‌های حقوق سال {activePreview.targetPayrollYear || activePreview.fiscalYearShamsi}
                    </div>
                    <div className="text-base font-black font-mono text-indigo-700 dark:text-indigo-300 mt-0.5">
                      {Number(st.payrollSlipsCount || 0).toLocaleString('en-US')}
                    </div>
                    <div className="text-[10px] text-indigo-700/80 dark:text-indigo-400 mt-0.5">
                      {st.monthsCount || 0} ماه · {Number(st.totalTimesheetEntries || 0).toLocaleString('en-US')} رکورد کارکرد
                    </div>
                  </div>
                  <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-800">
                    <div className="text-[11px] text-slate-500">جمع ناخالص حقوق (ریال)</div>
                    <div className="text-xs font-black font-mono tabular-nums mt-1 text-slate-800 dark:text-slate-100" dir="ltr">
                      {Number(st.totalGrossRials || 0).toLocaleString('en-US')}
                    </div>
                  </div>
                  <div className="p-3 rounded-lg bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200/80 dark:border-emerald-900">
                    <div className="text-[11px] text-emerald-800 dark:text-emerald-300 font-bold">جمع خالص پرداختی (ریال)</div>
                    <div className="text-xs font-black font-mono tabular-nums mt-1 text-emerald-700 dark:text-emerald-300" dir="ltr">
                      {Number(st.totalNetPayableRials || 0).toLocaleString('en-US')}
                    </div>
                  </div>
                  <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-800 col-span-2 sm:col-span-1">
                    <div className="text-[11px] text-slate-500">دارایی‌های ثابت ({st.fixedAssetsCount || 0})</div>
                    <div className="text-xs font-black font-mono tabular-nums mt-1 text-slate-800 dark:text-slate-100" dir="ltr">
                      {Number(st.fixedAssetsTotalCostRials || 0).toLocaleString('en-US')}
                    </div>
                    <div className="text-[10px] text-slate-500 mt-0.5">دارای بهای ثبت‌شده: {st.fixedAssetsWithCostCount || 0}</div>
                  </div>
                </div>
                {activePreview.extendedAuditStats && (
                  <div className="px-3 py-2 rounded-lg bg-indigo-50/70 dark:bg-indigo-950/30 border border-indigo-200/80 dark:border-indigo-900 text-[11px] text-indigo-800 dark:text-indigo-300 flex flex-wrap gap-x-4 gap-y-1">
                    <span className="font-bold">جداول تکمیلی حقوق و دستمزد سایان (فاز تکمیلی):</span>
                    <span>آیتم‌های حقوقی (PAY_TBL_002): <b className="font-mono tabular-nums">{Number(activePreview.extendedAuditStats.itemDefsCount || 0).toLocaleString('en-US')}</b></span>
                    <span>جدول/پله مالیاتی (PAY_TBL_005/012): <b className="font-mono tabular-nums">{Number(activePreview.extendedAuditStats.taxTablesCount || 0).toLocaleString('en-US')} / {Number(activePreview.extendedAuditStats.taxBracketsCount || 0).toLocaleString('en-US')}</b></span>
                    <span>اقلام حکم (PAY_TBL_010): <b className="font-mono tabular-nums">{Number(activePreview.extendedAuditStats.fixedWageItemsCount || 0).toLocaleString('en-US')}</b></span>
                    <span>ریز فیش (PAY_TBL_014): <b className="font-mono tabular-nums">{Number(activePreview.extendedAuditStats.payslipLinesCount || 0).toLocaleString('en-US')}</b></span>
                    <span>تردد/اضافه‌کار (PAY_TBL_027): <b className="font-mono tabular-nums">{Number(activePreview.extendedAuditStats.attendanceLogsCount || 0).toLocaleString('en-US')}</b></span>
                    <span>قوانین کار (PAY_TBL_033): <b className="font-mono tabular-nums">{Number(activePreview.extendedAuditStats.laborLawConfigsCount || 0).toLocaleString('en-US')}</b></span>
                  </div>
                )}

                {activePreview.fellBackToLatestYear && (
                  <div className="px-3 py-2 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 text-xs text-amber-800 dark:text-amber-300">
                    برای سال {activePreview.fiscalYearShamsi} هنوز فیش حقوقی در PAY_TBL_013 ثبت نشده بود؛ آخرین سال محاسبه‌شده ({activePreview.targetPayrollYear}) نمایش داده شده است.
                  </div>
                )}

                {/* 4 Responsive Sub-Tabs */}
                <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-200 dark:border-slate-800 pb-2">
                  {[
                    { id: 'monthly', label: `خلاصه ماهانه حقوق و کارکرد (${monthlyRows.length} ماه)` },
                    { id: 'slips', label: `فیش‌های محاسبه‌شده (${sampleSlips.length})` },
                    { id: 'employees', label: `لیست پرسنل و احکام (${st.employeesCount || 0})` },
                    { id: 'assets', label: `دارایی‌های ثابت (${st.fixedAssetsCount || 0})` }
                  ].map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setStage10PreviewTab(tab.id as any)}
                      className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                        stage10PreviewTab === tab.id
                          ? 'bg-teal-600 text-white shadow-xs'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                {/* TAB 1: MONTHLY PAYROLL & TIMESHEETS SUMMARY */}
                {stage10PreviewTab === 'monthly' && (
                  <div className="overflow-x-auto max-h-[340px] border border-slate-200 dark:border-slate-800 rounded-lg">
                    <table className="w-full text-right text-xs">
                      <thead className="bg-slate-50 dark:bg-slate-800/80 sticky top-0">
                        <tr>
                          <th className="py-2 px-3 font-bold">سال / ماه</th>
                          <th className="py-2 px-3 font-bold">تعداد فیش محاسبه‌شده</th>
                          <th className="py-2 px-3 font-bold">پرسنل کارکرد (PAY_TBL_009)</th>
                          <th className="py-2 px-3 font-bold">جمع ناخالص (ریال)</th>
                          <th className="py-2 px-3 font-bold">جمع کسورات (ریال)</th>
                          <th className="py-2 px-3 font-bold">جمع خالص پرداختی (ریال)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {monthlyRows.map((m: any) => (
                          <tr key={`pay_m_${m.periodId}`} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                            <td className="py-2 px-3 font-mono font-black text-teal-700 dark:text-teal-400">{m.yearMonth}</td>
                            <td className="py-2 px-3 font-mono font-bold tabular-nums">{Number(m.slipsCount || 0).toLocaleString('en-US')}</td>
                            <td className="py-2 px-3 font-mono tabular-nums text-slate-600 dark:text-slate-400">
                              {Number(m.timesheetEmployees || 0).toLocaleString('en-US')} نفر ({Number(m.timesheetEntries || 0).toLocaleString('en-US')} ردیف)
                            </td>
                            <td className="py-2 px-3 font-mono tabular-nums" dir="ltr">{Number(m.totalGrossRials || 0).toLocaleString('en-US')}</td>
                            <td className="py-2 px-3 font-mono tabular-nums text-rose-600 dark:text-rose-400" dir="ltr">{Number(m.totalDeductionsRials || 0).toLocaleString('en-US')}</td>
                            <td className="py-2 px-3 font-mono tabular-nums font-bold text-emerald-700 dark:text-emerald-400" dir="ltr">{Number(m.totalNetPayableRials || 0).toLocaleString('en-US')}</td>
                          </tr>
                        ))}
                        {monthlyRows.length === 0 && (
                          <tr>
                            <td colSpan={6} className="py-6 text-center text-slate-400">دوره ماهانه حقوقی در PAY_TBL_013 یافت نشد.</td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                )}

                {/* TAB 2: SAMPLE CALCULATED SLIPS */}
                {stage10PreviewTab === 'slips' && (
                  <div className="overflow-x-auto max-h-[340px] border border-slate-200 dark:border-slate-800 rounded-lg">
                    <table className="w-full text-right text-xs">
                      <thead className="bg-slate-50 dark:bg-slate-800/80 sticky top-0">
                        <tr>
                          <th className="py-2 px-2.5 font-bold">ماه</th>
                          <th className="py-2 px-2.5 font-bold">کد پرسنلی</th>
                          <th className="py-2 px-2.5 font-bold">نام کامل</th>
                          <th className="py-2 px-2.5 font-bold">کارکرد</th>
                          <th className="py-2 px-2.5 font-bold">اضافه‌کار</th>
                          <th className="py-2 px-2.5 font-bold">حقوق پایه</th>
                          <th className="py-2 px-2.5 font-bold">کارانه</th>
                          <th className="py-2 px-2.5 font-bold">بیمه</th>
                          <th className="py-2 px-2.5 font-bold">مالیات</th>
                          <th className="py-2 px-2.5 font-bold">خالص پرداختی</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {sampleSlips.slice(0, 80).map((s: any) => (
                          <tr key={s.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                            <td className="py-2 px-2.5 font-mono font-bold text-indigo-700 dark:text-indigo-400">{s.yearMonth}</td>
                            <td className="py-2 px-2.5 font-mono font-bold text-teal-700 dark:text-teal-400">{s.personnelCode}</td>
                            <td className="py-2 px-2.5 font-medium whitespace-nowrap">{s.employeeName}</td>
                            <td className="py-2 px-2.5 font-mono tabular-nums">{s.workedDays} روز</td>
                            <td className="py-2 px-2.5 font-mono tabular-nums">{s.overtimeDurationText || `${s.overtimeHours || 0}h`}</td>
                            <td className="py-2 px-2.5 font-mono tabular-nums" dir="ltr">{Number(s.baseSalaryRials || 0).toLocaleString('en-US')}</td>
                            <td className="py-2 px-2.5 font-mono tabular-nums" dir="ltr">{Number(s.karaneBonusRials || 0).toLocaleString('en-US')}</td>
                            <td className="py-2 px-2.5 font-mono tabular-nums text-rose-600 dark:text-rose-400" dir="ltr">{Number(s.insuranceEmployeeRials || 0).toLocaleString('en-US')}</td>
                            <td className="py-2 px-2.5 font-mono tabular-nums text-rose-600 dark:text-rose-400" dir="ltr">{Number(s.taxRials || 0).toLocaleString('en-US')}</td>
                            <td className="py-2 px-2.5 font-mono tabular-nums font-bold text-emerald-700 dark:text-emerald-400" dir="ltr">{Number(s.netPayableRials || 0).toLocaleString('en-US')}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {/* TAB 3: EMPLOYEES MASTER */}
                {stage10PreviewTab === 'employees' && (
                  <div className="overflow-x-auto max-h-[340px] border border-slate-200 dark:border-slate-800 rounded-lg">
                    <table className="w-full text-right text-xs">
                      <thead className="bg-slate-50 dark:bg-slate-800/80 sticky top-0">
                        <tr>
                          <th className="py-2 px-3 font-bold">کد پرسنلی</th>
                          <th className="py-2 px-3 font-bold">نام و نام خانوادگی</th>
                          <th className="py-2 px-3 font-bold">کد ملی</th>
                          <th className="py-2 px-3 font-bold">شغل / محل خدمت</th>
                          <th className="py-2 px-3 font-bold">دستمزد روزانه (حکم)</th>
                          <th className="py-2 px-3 font-bold">وضعیت</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {sampleEmps.slice(0, 120).map((emp: any) => (
                          <tr key={emp.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                            <td className="py-2 px-3 font-mono font-bold text-teal-700 dark:text-teal-400">{emp.personnelCode}</td>
                            <td className="py-2 px-3 font-medium">{emp.fullName}</td>
                            <td className="py-2 px-3 font-mono text-[11px]">{emp.nationalId || '—'}</td>
                            <td className="py-2 px-3 text-[11px] text-slate-600 dark:text-slate-400">
                              {[emp.jobTitle, emp.department].filter(Boolean).join(' · ')}
                            </td>
                            <td className="py-2 px-3 font-mono tabular-nums" dir="ltr">
                              {emp.dailyWageRials ? Number(emp.dailyWageRials).toLocaleString('en-US') : '—'}
                            </td>
                            <td className="py-2 px-3">
                              <span
                                className={`inline-block px-2 py-0.5 rounded text-[10px] font-bold ${
                                  emp.isActive !== false
                                    ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
                                    : 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400'
                                }`}
                              >
                                {emp.isActive !== false ? 'فعال' : 'غیرفعال'}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {/* TAB 4: FIXED ASSETS */}
                {stage10PreviewTab === 'assets' && (
                  <div className="overflow-x-auto max-h-[340px] border border-slate-200 dark:border-slate-800 rounded-lg">
                    <table className="w-full text-right text-xs">
                      <thead className="bg-slate-50 dark:bg-slate-800/80 sticky top-0">
                        <tr>
                          <th className="py-2 px-3 font-bold">کد تفصیلی</th>
                          <th className="py-2 px-3 font-bold">عنوان دارایی ثابت</th>
                          <th className="py-2 px-3 font-bold">طبقه</th>
                          <th className="py-2 px-3 font-bold">بهای تمام‌شده (ریال)</th>
                          <th className="py-2 px-3 font-bold">ارزش دفتری (ریال)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {sampleAssets.slice(0, 80).map((ast: any) => (
                          <tr key={ast.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                            <td className="py-2 px-3 font-mono text-teal-700 dark:text-teal-400">{ast.tafziliCode || ast.assetCode}</td>
                            <td className="py-2 px-3 font-medium">{ast.title}</td>
                            <td className="py-2 px-3 text-[11px] text-slate-500">{ast.category}</td>
                            <td className="py-2 px-3 font-mono tabular-nums font-bold" dir="ltr">{Number(ast.costRials || 0).toLocaleString('en-US')}</td>
                            <td className="py-2 px-3 font-mono tabular-nums" dir="ltr">{Number(ast.bookValueRials || 0).toLocaleString('en-US')}</td>
                          </tr>
                        ))}
                        {sampleAssets.length === 0 && (
                          <tr>
                            <td colSpan={5} className="py-6 text-center text-slate-400">دارایی ثابتی یافت نشد.</td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            );
          })()}

          {/* STAGE ACTION FOOTER (CONFIRM / CLEAR ISOLATED) */}
          <div className="pt-4 border-t border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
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
                    فقط داده‌های سایانِ مرحله «{stageMeta.title}» پاک شود؟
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

      {/* STEP 0: 100% RAW EMPTY RESET MODAL */}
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
                  قبل از پاکسازی، یک بکاپ ایمنی خودکار ذخیره می‌شود و کل داده‌های مالی، انبار، کارتن‌ها، فروش، خزانه و حقوق این شرکت صفر می‌شود.
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setShowRawResetModal(false)}
                disabled={resettingCompany}
                className="min-h-[44px] px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-bold cursor-pointer"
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
                <span>{resettingCompany ? 'در حال خام‌سازی...' : 'بله، ۱۰۰٪ خام و صفر شود'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default SayanStagedMigrationCenter;
