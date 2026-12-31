import React, { useState, useEffect, useMemo, useRef, useDeferredValue } from 'react';
import {
  Factory,
  Plus,
  Trash2,
  Edit2,
  CheckCircle2,
  Scale,
  QrCode,
  Printer,
  RefreshCw,
  Search,
  Eye,
  FileText,
  Clock,
  Layers,
  Sparkles,
  ArrowRight,
  Filter,
  Check,
  X,
  AlertCircle,
  Calculator,
  Copy,
  Sliders,
  Package,
  Boxes,
  Lock,
  Unlock,
  Folder,
  FolderOpen,
  FolderPlus,
  ChevronDown,
  ChevronLeft,
  Power,
  Palette,
  Settings2,
  Home,
  Barcode,
  Truck
} from 'lucide-react';
import QRCode from 'qrcode';
import {
  ErpSubViewId,
  IndustrialErpState,
  ErpCompanySummary,
  ErpProductionLine,
  ErpCommodityGroup,
  ErpItem,
  ErpCartonLabel,
  ErpProductionVoucher,
  ErpBom,
  ErpBomComponent,
  ErpBomConsumptionBasis,
  ErpProductionConsumedLine,
  ErpWarehouseDocument,
  ErpWarehouseDocItemLine,
  ErpBarcodeType,
  ErpLabelTemplateConfig,
  DEFAULT_LABEL_TEMPLATE_CONFIG,
  ErpHambaftLot,
  ERP_HAMBAFT_STAGE_META,
  getTodayJalali,
  getExactTimeNow
} from './types';
import { ProductionHambaftManagerView } from './ProductionHambaftManagerView';
import { CartonLabelCard } from './BarcodeRenderer';
import {
  buildCartonReferenceCode,
  deriveLineReferencePrefix,
  getNextPlainSequentialNumber,
  matchesSearchQuery,
  normalizeFaSearch,
  tokenizeFaSearch,
  getBomFinishedItemIds,
  getBomsForItem,
  resolveItemTareSpec
} from './erpCodeUtils';
import {
  filterItemsForProductionLine,
  resolveLineItemGroupRule
} from './productionLineItemFilter';

// Module-level WeakMap cache so 6,735+ Sayan items are normalized at most once per array reference and ONLY when searched
const PRD_ITEMS_HAYSTACK_CACHE = new WeakMap<ErpItem[], Map<string, string>>();
const getOrBuildPrdItemsHaystack = (items: ErpItem[]): Map<string, string> => {
  const cached = PRD_ITEMS_HAYSTACK_CACHE.get(items);
  if (cached) return cached;
  const map = new Map<string, string>();
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (!it?.id) continue;
    map.set(
      it.id,
      normalizeFaSearch(
        `${it.code || ''} ${it.name || ''} ${it.yarnCount || ''} ${it.colorName || ''} ${it.groupName || ''} ${it.grade || ''} ${it.referenceCode || ''} ${it.barcode || ''}`
      )
    );
  }
  PRD_ITEMS_HAYSTACK_CACHE.set(items, map);
  return map;
};
import {
  ensureProductionFloorWarehouse,
  PRODUCTION_FLOOR_WAREHOUSE_ID,
  PRODUCTION_FLOOR_WAREHOUSE_NAME,
  computeItemLiveWaccMap,
  evaluateBomCostAndConsumption,
  resolveComponentDefinedItem
} from './warehouseLogic';
import { User } from '../../types';
import { SearchableItemPicker } from './SearchableItemPicker';
import { ErpOpenDocumentRequest } from './ErpDocumentInspectorWindow';
import { apiCall } from '../../services/apiService';
import { ScaleAndSayanSyncPanel } from './ScaleAndSayanSyncPanel';
import {
  ErpScaleConnectionConfig,
  ErpSayanProductionWriteConfig
} from './types';
import {
  WebSerialScaleSession,
  ScaleReadingResult,
  readWeightFromBridgeUrl,
  formatSayanBatchSerial
} from '../../utils/digitalScaleReader';

interface ProductionBomModuleViewProps {
  activeSubView: ErpSubViewId;
  selectedCompany?: ErpCompanySummary;
  erpState: IndustrialErpState;
  setErpState?: React.Dispatch<React.SetStateAction<IndustrialErpState | null>>;
  persistErpState: (nextState: IndustrialErpState, toastText?: string) => Promise<void>;
  currentUser?: User;
  showToast?: (type: 'success' | 'error', text: string) => void;
  openSubViewTab?: (subId: ErpSubViewId) => void;
  onOpenDocumentWindow?: (req: ErpOpenDocumentRequest) => void;
  onSyncSayanProduction?: (opts?: {
    mode?: 'full' | 'incremental';
    fiscalYear?: number | 'ALL' | null;
    enableLiveSync?: boolean;
    resetBeforeSync?: boolean;
  }) => Promise<void>;
  onToggleSayanProductionLive?: (enabled: boolean, intervalSeconds?: number) => Promise<void>;
  syncingSayanProduction?: boolean;
  togglingSayanProductionLive?: boolean;
  canSyncSayan?: boolean;
  isSyncing?: boolean;
  syncError?: string | null;
  onRetrySync?: () => void;
  onOpenKardexForHambaft?: (hambaftCode: string) => void;
}

const SAYAN_PROD_OP_OPTIONS: Array<{ code: string; label: string }> = [
  { code: '60', label: '۶۰ — درخواست مواد' },
  { code: '61', label: '۶۱ — سند تولید کارت POY' },
  { code: '62', label: '۶۲ — سند مصرف کارت POY' },
  { code: '63', label: '۶۳ — اعلامیه ضایعات' },
  { code: '65', label: '۶۵ — تحویل کالای تولید شده به انبار' },
  { code: '67', label: '۶۷ — سند تولید کارت DTY' },
  { code: '68', label: '۶۸ — سند مصرف کارت DTY' },
  { code: '70', label: '۷۰ — سند تولید کارت شوایتر' },
  { code: '71', label: '۷۱ — سند مصرف کارت شوایتر' },
  { code: '73', label: '۷۳ — سند تولید کارت اسپاندکس' },
  { code: '74', label: '۷۴ — سند مصرف کارت اسپاندکس' },
  { code: '76', label: '۷۶ — سند تولید کارت ساپورت' },
  { code: '77', label: '۷۷ — سند مصرف کارت ساپورت' },
  { code: '79', label: '۷۹ — سند تولید کارت کش' },
  { code: '80', label: '۸۰ — سند مصرف کارت کش' }
];

export const ProductionBomModuleView: React.FC<ProductionBomModuleViewProps> = ({
  activeSubView,
  selectedCompany,
  erpState,
  setErpState,
  persistErpState,
  currentUser,
  showToast,
  openSubViewTab,
  onOpenDocumentWindow,
  onSyncSayanProduction,
  onToggleSayanProductionLive,
  syncingSayanProduction = false,
  togglingSayanProductionLive = false,
  canSyncSayan = false,
  isSyncing = false,
  syncError = null,
  onRetrySync,
  onOpenKardexForHambaft
}) => {
  // Production lines (Clean/Raw from ERP state)
  const lines: ErpProductionLine[] = useMemo(() => {
    return erpState.productionLines || [];
  }, [erpState.productionLines]);

  const activeLines: ErpProductionLine[] = useMemo(() => {
    return lines.filter(l => l.isActive !== false);
  }, [lines]);

  // Commodity groups (Clean/Raw from ERP state)
  const groups: ErpCommodityGroup[] = useMemo(() => {
    return erpState.commodityGroups || [];
  }, [erpState.commodityGroups]);

  // All yarn / production items & active-only yarn items for weighing
  const yarnItems: ErpItem[] = useMemo(() => {
    return erpState.items.filter(i => i.category === 'FINISHED_YARN' || i.category === 'RAW_MATERIAL');
  }, [erpState.items]);

  const activeYarnItems: ErpItem[] = useMemo(() => {
    return yarnItems.filter(i => i.isActive !== false);
  }, [yarnItems]);

  // Live Weighted Average Cost (WACC) — Active-View Gated so prd_items/prd_lines/prd_archive switch in <5ms!
  const needsWaccCalc =
    activeSubView === 'prd_line_perf' ||
    activeSubView === 'prd_bom' ||
    activeSubView === 'prd_orders';
  const itemWaccMap = useMemo(() => {
    if (!needsWaccCalc) return new Map();
    return computeItemLiveWaccMap({
      warehouses: erpState.warehouses || [],
      items: erpState.items || [],
      productionVouchers: erpState.productionVouchers || [],
      cartonLabels: erpState.cartonLabels || [],
      warehouseDocuments: erpState.warehouseDocuments || [],
      tradeDocs: erpState.tradeDocs || []
    });
  }, [
    needsWaccCalc,
    erpState.warehouses,
    erpState.items,
    erpState.productionVouchers,
    erpState.cartonLabels,
    erpState.warehouseDocuments,
    erpState.tradeDocs
  ]);

  // Label Template & Scale Config (Persisted in ERP state per company)
  const labelTemplate: ErpLabelTemplateConfig = useMemo(() => {
    const saved = erpState.labelTemplateConfig;
    if (!saved) return DEFAULT_LABEL_TEMPLATE_CONFIG;
    return {
      ...DEFAULT_LABEL_TEMPLATE_CONFIG,
      ...saved,
      fields: {
        ...DEFAULT_LABEL_TEMPLATE_CONFIG.fields,
        ...(saved.fields || {})
      }
    };
  }, [erpState.labelTemplateConfig]);

  const lockTareWeightsGlobally = Boolean(erpState.scaleConfig?.lockTareWeightsGlobally);
  const lockConesCountGlobally = Boolean(erpState.scaleConfig?.lockConesCountGlobally);

  // -------------------------------------------------------------
  // TAB 1: PRODUCTION LINES STATE
  // -------------------------------------------------------------
  const [showAddLineModal, setShowAddLineModal] = useState(false);
  const [lineForm, setLineForm] = useState<Partial<ErpProductionLine>>({
    code: '',
    name: '',
    referencePrefix: '',
    machineType: '',
    supervisorName: currentUser?.fullName || '',
    isActive: true,
    notes: ''
  });

  const handleSaveLine = async () => {
    if (!lineForm.name || !lineForm.code) {
      showToast?.('error', 'لطفاً کد و عنوان خط تولید را وارد نمایید');
      return;
    }
    const cleanCustomPrefix = (lineForm.referencePrefix || '')
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '')
      .slice(0, 6);
    const newLine: ErpProductionLine = {
      id: lineForm.id || `pl_${Date.now()}`,
      code: lineForm.code,
      name: lineForm.name,
      ...(cleanCustomPrefix ? { referencePrefix: cleanCustomPrefix } : {}),
      machineType: lineForm.machineType || '',
      supervisorName: lineForm.supervisorName || '',
      isActive: lineForm.isActive !== false,
      notes: lineForm.notes || ''
    };
    const currentLines = erpState.productionLines && erpState.productionLines.length > 0 ? erpState.productionLines : lines;
    const exists = currentLines.some(l => l.id === newLine.id);
    const updatedLines = exists ? currentLines.map(l => l.id === newLine.id ? newLine : l) : [...currentLines, newLine];

    await persistErpState({ ...erpState, productionLines: updatedLines }, 'خط تولید با موفقیت ذخیره شد');
    setShowAddLineModal(false);
    setLineForm({ code: '', name: '', referencePrefix: '', machineType: '', supervisorName: currentUser?.fullName || '', isActive: true, notes: '' });
  };

  const handleDeleteLine = async (id: string) => {
    if (!confirm('آیا از حذف این خط تولید اطمینان دارید؟')) return;
    const currentLines = erpState.productionLines && erpState.productionLines.length > 0 ? erpState.productionLines : lines;
    const updated = currentLines.filter(l => l.id !== id);
    await persistErpState({ ...erpState, productionLines: updated }, 'خط تولید حذف شد');
  };

  // -------------------------------------------------------------
  // TAB 2: HIERARCHICAL COMMODITY TREE & ITEMS STATE
  // -------------------------------------------------------------
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);
  const [expandedGroupIds, setExpandedGroupIds] = useState<Record<string, boolean>>({});
  const [itemSearch, setItemSearch] = useState<string>('');
  const [itemStatusFilter, setItemStatusFilter] = useState<'ALL' | 'ACTIVE' | 'INACTIVE'>('ALL');
  const [itemGradeFilter, setItemGradeFilter] = useState<'ALL' | 'NONE' | 'A' | 'B' | 'C'>('ALL');
  const [includeChildGroupsItems, setIncludeChildGroupsItems] = useState<boolean>(true);
  const [showInlineSubgroupBox, setShowInlineSubgroupBox] = useState<boolean>(false);
  const [inlineSubgroupName, setInlineSubgroupName] = useState<string>('');
  const [inlineSubgroupCode, setInlineSubgroupCode] = useState<string>('');

  const [showAddGroupModal, setShowAddGroupModal] = useState(false);
  const [groupForm, setGroupForm] = useState<Partial<ErpCommodityGroup>>({
    code: '',
    name: '',
    parentId: null,
    isActive: true,
    description: ''
  });

  const [showAddItemModal, setShowAddItemModal] = useState(false);
  const [itemForm, setItemForm] = useState<Partial<ErpItem>>({
    code: '',
    name: '',
    category: 'FINISHED_YARN',
    groupId: '',
    unit: 'کیلوگرم',
    yarnCount: '150/48',
    grade: '',
    colorName: 'سفید خام',
    stockQty: 0,
    unitCost: 1250000,
    salesPrice: 1450000,
    isActive: true
  });

  // O(G + I) Precomputed Commodity Tree Index — eliminates O(G^2 + G*I) freeze on 6,735+ Sayan items
  const needsCommodityTreeIndex =
    activeSubView === 'prd_items' || showAddGroupModal || showAddItemModal;

  const groupTreeIndex = useMemo(() => {
    const byId = new Map<string, ErpCommodityGroup>();
    const childrenByParent = new Map<string | null, ErpCommodityGroup[]>();
    const directItemCountByGroup = new Map<string, number>();
    const subtreeItemCountByGroup = new Map<string, number>();
    const descendantIdsByGroup = new Map<string, Set<string>>();
    const ordered: Array<{ group: ErpCommodityGroup; depth: number }> = [];

    if (!needsCommodityTreeIndex) {
      return {
        byId,
        childrenByParent,
        directItemCountByGroup,
        subtreeItemCountByGroup,
        descendantIdsByGroup,
        ordered
      };
    }

    for (let i = 0; i < groups.length; i++) {
      const g = groups[i];
      if (!g?.id) continue;
      byId.set(g.id, g);
      const pKey = g.parentId || null;
      let bucket = childrenByParent.get(pKey);
      if (!bucket) {
        bucket = [];
        childrenByParent.set(pKey, bucket);
      }
      bucket.push(g);
    }

    const itemsArr = erpState.items || [];
    for (let i = 0; i < itemsArr.length; i++) {
      const gid = itemsArr[i]?.groupId;
      if (gid) {
        directItemCountByGroup.set(gid, (directItemCountByGroup.get(gid) || 0) + 1);
      }
    }

    const visitedOrder = new Set<string>();
    const computeSubtree = (groupId: string, depth: number, stack: Set<string>): { count: number; desc: Set<string> } => {
      const existingDesc = descendantIdsByGroup.get(groupId);
      if (existingDesc) {
        return { count: subtreeItemCountByGroup.get(groupId) || 0, desc: existingDesc };
      }
      const desc = new Set<string>([groupId]);
      let total = directItemCountByGroup.get(groupId) || 0;
      const children = childrenByParent.get(groupId) || [];
      stack.add(groupId);
      for (let i = 0; i < children.length; i++) {
        const ch = children[i];
        if (!ch?.id || stack.has(ch.id)) continue;
        if (!visitedOrder.has(ch.id)) {
          visitedOrder.add(ch.id);
          ordered.push({ group: ch, depth: depth + 1 });
        }
        const sub = computeSubtree(ch.id, depth + 1, stack);
        total += sub.count;
        sub.desc.forEach(dId => desc.add(dId));
      }
      stack.delete(groupId);
      subtreeItemCountByGroup.set(groupId, total);
      descendantIdsByGroup.set(groupId, desc);
      return { count: total, desc };
    };

    const roots = childrenByParent.get(null) || [];
    const cycleGuard = new Set<string>();
    for (let i = 0; i < roots.length; i++) {
      const r = roots[i];
      if (!r?.id || visitedOrder.has(r.id)) continue;
      visitedOrder.add(r.id);
      ordered.push({ group: r, depth: 0 });
      computeSubtree(r.id, 0, cycleGuard);
    }
    // Include any orphan groups whose parentId points to a missing group safely
    for (let i = 0; i < groups.length; i++) {
      const g = groups[i];
      if (!g?.id || visitedOrder.has(g.id)) continue;
      visitedOrder.add(g.id);
      ordered.push({ group: g, depth: 0 });
      computeSubtree(g.id, 0, cycleGuard);
    }

    return {
      byId,
      childrenByParent,
      directItemCountByGroup,
      subtreeItemCountByGroup,
      descendantIdsByGroup,
      ordered
    };
  }, [needsCommodityTreeIndex, groups, erpState.items]);

  const groupByIdMap = groupTreeIndex.byId;
  const orderedGroupsWithDepth = groupTreeIndex.ordered;

  // Tree hierarchy helpers (O(depth) / O(1) via precomputed index)
  const getGroupPath = (groupId: string | null | undefined): ErpCommodityGroup[] => {
    if (!groupId) return [];
    const path: ErpCommodityGroup[] = [];
    const visited = new Set<string>();
    let currId: string | null | undefined = groupId;
    while (currId && !visited.has(currId)) {
      visited.add(currId);
      const found = groupByIdMap.get(currId) || groups.find(g => g.id === currId);
      if (!found) break;
      path.unshift(found);
      currId = found.parentId || null;
    }
    return path;
  };

  const getDescendantGroupIds = (rootId: string): string[] => {
    const precomputed = groupTreeIndex.descendantIdsByGroup.get(rootId);
    if (precomputed) return Array.from(precomputed);
    const result: string[] = [rootId];
    const queue: string[] = [rootId];
    const visited = new Set<string>([rootId]);
    while (queue.length > 0) {
      const current = queue.shift()!;
      const children = groupTreeIndex.childrenByParent.get(current) || groups.filter(g => (g.parentId || null) === current);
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

  const getGroupHierarchyLabel = (g: ErpCommodityGroup): string => {
    const path = getGroupPath(g.id);
    return path.map(p => p.name).join(' / ');
  };

  const renderGradeBadge = (g?: string) => {
    const gradeVal = (g || '').trim().toUpperCase();
    if (!gradeVal) {
      return <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-500 border border-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700">بدون درجه</span>;
    }
    if (gradeVal === 'A') {
      return <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800">درجه A</span>;
    }
    if (gradeVal === 'B') {
      return <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-amber-50 text-amber-700 border border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800">درجه B</span>;
    }
    return <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-rose-50 text-rose-700 border border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800">درجه C</span>;
  };

  const toggleGroupExpand = (groupId: string) => {
    setExpandedGroupIds(prev => ({ ...prev, [groupId]: !prev[groupId] }));
  };

  const deferredItemSearch = useDeferredValue(itemSearch);
  const [itemsPage, setItemsPage] = useState<number>(1);
  const ITEMS_PAGE_SIZE = 50;

  useEffect(() => {
    setItemsPage(1);
  }, [selectedGroupId, includeChildGroupsItems, itemStatusFilter, itemGradeFilter, deferredItemSearch]);

  const childGroupsAtSelected = useMemo(() => {
    if (activeSubView !== 'prd_items') return [];
    return groupTreeIndex.childrenByParent.get(selectedGroupId || null) || [];
  }, [activeSubView, groupTreeIndex, selectedGroupId]);

  const filteredItemsInTree = useMemo(() => {
    if (activeSubView !== 'prd_items') return [];
    const allItems = erpState.items || [];
    const allowedIds =
      selectedGroupId && includeChildGroupsItems
        ? groupTreeIndex.descendantIdsByGroup.get(selectedGroupId) || new Set([selectedGroupId])
        : null;
    const searchTokens = deferredItemSearch.trim() ? tokenizeFaSearch(deferredItemSearch) : [];
    const haystackMap = searchTokens.length > 0 ? getOrBuildPrdItemsHaystack(allItems) : null;

    const out: ErpItem[] = [];
    for (let i = 0; i < allItems.length; i++) {
      const item = allItems[i];
      if (!item) continue;
      if (selectedGroupId) {
        if (allowedIds) {
          if (!item.groupId || !allowedIds.has(item.groupId)) continue;
        } else if (item.groupId !== selectedGroupId) {
          continue;
        }
      }
      if (itemStatusFilter === 'ACTIVE' && item.isActive === false) continue;
      if (itemStatusFilter === 'INACTIVE' && item.isActive !== false) continue;
      if (itemGradeFilter === 'NONE') {
        if ((item.grade || '').trim()) continue;
      } else if (itemGradeFilter !== 'ALL') {
        if ((item.grade || '').trim().toUpperCase() !== itemGradeFilter) continue;
      }
      if (searchTokens.length > 0 && haystackMap) {
        const hay = haystackMap.get(item.id) || '';
        let matched = true;
        for (let t = 0; t < searchTokens.length; t++) {
          if (!hay.includes(searchTokens[t])) {
            matched = false;
            break;
          }
        }
        if (!matched) continue;
      }
      out.push(item);
    }
    return out;
  }, [
    activeSubView,
    erpState.items,
    selectedGroupId,
    includeChildGroupsItems,
    itemStatusFilter,
    itemGradeFilter,
    deferredItemSearch,
    groupTreeIndex
  ]);

  const totalItemsPages = Math.max(1, Math.ceil(filteredItemsInTree.length / ITEMS_PAGE_SIZE));
  const safeItemsPage = Math.min(itemsPage, totalItemsPages);
  const pagedItemsInTree = useMemo(() => {
    const start = (safeItemsPage - 1) * ITEMS_PAGE_SIZE;
    return filteredItemsInTree.slice(start, start + ITEMS_PAGE_SIZE);
  }, [filteredItemsInTree, safeItemsPage]);

  const openCreateGroupAt = (parentId: string | null) => {
    const parentGroup = parentId ? groups.find(g => g.id === parentId) : null;
    const siblingCount = groups.filter(g => (g.parentId || null) === parentId).length + 1;
    const suggestedCode = parentGroup
      ? `${parentGroup.code}-${String(siblingCount).padStart(2, '0')}`
      : `GRP-${String(siblingCount).padStart(2, '0')}`;
    setGroupForm({
      code: suggestedCode,
      name: '',
      parentId: parentId || null,
      isActive: true,
      description: ''
    });
    setShowAddGroupModal(true);
  };

  const openCreateItemAt = (groupId: string | null) => {
    const seq = (erpState.items?.length || 0) + 1;
    setItemForm({
      code: `YN-${String(3000 + seq)}`,
      name: '',
      category: 'FINISHED_YARN',
      groupId: groupId || '',
      unit: 'کیلوگرم',
      yarnCount: '150/48',
      grade: '',
      colorName: 'سفید خام',
      stockQty: 0,
      unitCost: 1250000,
      salesPrice: 1450000,
      isActive: true
    });
    setShowAddItemModal(true);
    setShowInlineSubgroupBox(false);
    setInlineSubgroupName('');
    setInlineSubgroupCode('');
  };

  const handleQuickCreateSubgroupInItemModal = async () => {
    const cleanName = inlineSubgroupName.trim();
    if (!cleanName) {
      showToast?.('error', 'لطفاً نام زیرگروه را وارد نمایید');
      return;
    }
    const parentId = itemForm.groupId || selectedGroupId || null;
    const parentGroup = parentId ? groups.find(g => g.id === parentId) : null;
    const siblingCount = groups.filter(g => (g.parentId || null) === parentId).length + 1;
    const code =
      inlineSubgroupCode.trim() ||
      (parentGroup ? `${parentGroup.code}-${String(siblingCount).padStart(2, '0')}` : `GRP-${String(siblingCount).padStart(2, '0')}`);
    const newGroup: ErpCommodityGroup = {
      id: `grp_${Date.now()}`,
      code,
      name: cleanName,
      parentId,
      isActive: true,
      description: ''
    };
    const updatedGroups = [...groups, newGroup];
    if (parentId) {
      setExpandedGroupIds(prev => ({ ...prev, [parentId]: true }));
    }
    setSelectedGroupId(newGroup.id);
    setItemForm(prev => ({ ...prev, groupId: newGroup.id }));
    setShowInlineSubgroupBox(false);
    setInlineSubgroupName('');
    setInlineSubgroupCode('');
    await persistErpState(
      { ...erpState, commodityGroups: updatedGroups },
      `زیرگروه «${cleanName}» ایجاد و انتخاب شد؛ اکنون مشخصات کالا را ثبت کنید`
    );
  };

  const handleSaveGroup = async () => {
    if (!groupForm.name?.trim() || !groupForm.code?.trim()) {
      showToast?.('error', 'لطفاً کد و نام گروه را وارد نمایید');
      return;
    }
    // Prevent circular parent assignment
    if (groupForm.id && groupForm.parentId) {
      const descendants = getDescendantGroupIds(groupForm.id);
      if (descendants.includes(groupForm.parentId)) {
        showToast?.('error', 'امکان انتخاب زیرگروه یا خود گروه به عنوان گروه والد وجود ندارد');
        return;
      }
    }
    const newGroup: ErpCommodityGroup = {
      id: groupForm.id || `grp_${Date.now()}`,
      code: groupForm.code.trim(),
      name: groupForm.name.trim(),
      parentId: groupForm.parentId || null,
      isActive: groupForm.isActive !== false,
      description: groupForm.description || ''
    };
    const currentGroups = erpState.commodityGroups && erpState.commodityGroups.length > 0 ? erpState.commodityGroups : groups;
    const exists = currentGroups.some(g => g.id === newGroup.id);
    const updatedGroups = exists ? currentGroups.map(g => g.id === newGroup.id ? newGroup : g) : [...currentGroups, newGroup];
    if (newGroup.parentId) {
      setExpandedGroupIds(prev => ({ ...prev, [newGroup.parentId!]: true }));
    }
    await persistErpState({ ...erpState, commodityGroups: updatedGroups }, 'گروه / زیرگروه کالایی با موفقیت ذخیره شد');
    setShowAddGroupModal(false);
    setGroupForm({ code: '', name: '', parentId: null, isActive: true, description: '' });
  };

  const handleDeleteGroup = async (groupId: string) => {
    const hasChildren = groups.some(g => (g.parentId || null) === groupId);
    const hasItems = erpState.items.some(i => i.groupId === groupId);
    if (hasChildren) {
      showToast?.('error', 'این گروه دارای زیرگروه است. ابتدا زیرگروه‌ها را حذف یا منتقل کنید.');
      return;
    }
    if (hasItems) {
      showToast?.('error', 'در این گروه کالا تعریف شده است. ابتدا کالاها را منتقل یا حذف کنید.');
      return;
    }
    if (!confirm('آیا از حذف این گروه کالایی اطمینان دارید؟')) return;
    const updatedGroups = groups.filter(g => g.id !== groupId);
    if (selectedGroupId === groupId) setSelectedGroupId(null);
    await persistErpState({ ...erpState, commodityGroups: updatedGroups }, 'گروه کالایی حذف شد');
  };

  const handleSaveItem = async () => {
    if (!itemForm.name?.trim() || !itemForm.code?.trim()) {
      showToast?.('error', 'لطفاً کد و نام کالا را وارد نمایید');
      return;
    }
    const selGroup = groups.find(g => g.id === itemForm.groupId);
    const existingItem = itemForm.id ? erpState.items.find(i => i.id === itemForm.id) : undefined;
    const newItem: ErpItem = {
      id: itemForm.id || `itm_${Date.now()}`,
      code: itemForm.code.trim(),
      name: itemForm.name.trim(),
      category: itemForm.category || 'FINISHED_YARN',
      groupId: itemForm.groupId || '',
      groupName: selGroup?.name || '',
      unit: itemForm.unit || 'کیلوگرم',
      warehouseId: itemForm.warehouseId || erpState.warehouses?.[0]?.id || 'wh_finished',
      stockQty: Number(itemForm.stockQty || 0),
      unitCost: Number(itemForm.unitCost || 0),
      salesPrice: Number(itemForm.salesPrice || 0),
      yarnCount: itemForm.yarnCount || '',
      grade: (itemForm.grade || '') as ErpItem['grade'],
      colorName: itemForm.colorName || '',
      defaultConesPerCarton: existingItem?.defaultConesPerCarton ?? itemForm.defaultConesPerCarton ?? 6,
      cartonWeightGrams: existingItem?.cartonWeightGrams ?? itemForm.cartonWeightGrams ?? 1450,
      coneWeightGrams: existingItem?.coneWeightGrams ?? itemForm.coneWeightGrams ?? 110,
      isActive: itemForm.isActive !== false,
      isTareLocked: existingItem?.isTareLocked ?? Boolean(itemForm.isTareLocked)
    };
    const exists = erpState.items.some(i => i.id === newItem.id);
    const updatedItems = exists ? erpState.items.map(i => i.id === newItem.id ? newItem : i) : [...erpState.items, newItem];
    await persistErpState({ ...erpState, items: updatedItems }, 'کالای تولیدی با موفقیت ذخیره شد');
    setShowAddItemModal(false);
    setItemForm({
      code: '',
      name: '',
      category: 'FINISHED_YARN',
      groupId: '',
      unit: 'کیلوگرم',
      yarnCount: '150/48',
      grade: '',
      colorName: 'سفید خام',
      stockQty: 0,
      unitCost: 1250000,
      salesPrice: 1450000,
      isActive: true
    });
  };

  const handleToggleItemActive = async (item: ErpItem) => {
    const nextActive = item.isActive === false;
    const updatedItems = erpState.items.map(i => i.id === item.id ? { ...i, isActive: nextActive } : i);
    await persistErpState(
      { ...erpState, items: updatedItems },
      nextActive ? `کالای «${item.name}» فعال شد` : `کالای «${item.name}» غیرفعال شد و از لیست توزین خارج گردید`
    );
  };

  const handleDeleteItem = async (item: ErpItem) => {
    if (!confirm(`آیا از حذف کالای «${item.name}» اطمینان دارید؟`)) return;
    const updatedItems = erpState.items.filter(i => i.id !== item.id);
    await persistErpState({ ...erpState, items: updatedItems }, 'کالا با موفقیت حذف شد');
  };

  // -------------------------------------------------------------
  // TAB 3: WEIGHBRIDGE & SEQUENTIAL CARTON WEIGHING & LABEL PRINT
  // -------------------------------------------------------------
  // Step 1: Line Selection
  const [selectedLineId, setSelectedLineId] = useState<string>(activeLines[0]?.id || lines[0]?.id || '');
  const [showAllProductionGroups, setShowAllProductionGroups] = useState<boolean>(false);
  // Step 2: Commodity Selection (Active items matching selected line's Sayan commodity group)
  const [selectedItemId, setSelectedItemId] = useState<string>('');
  // Step 3: Cones Count
  const [conesCount, setConesCount] = useState<number>(6);
  // Step 4: Tare weights (editable unless locked)
  const [cartonTareGrams, setCartonTareGrams] = useState<number>(1450);
  const [coneTareGrams, setConeTareGrams] = useState<number>(110);
  const [selectedHambaftId, setSelectedHambaftId] = useState<string>('');
  const [lotNumber, setLotNumber] = useState<string>('');
  const [shiftName, setShiftName] = useState<string>('شیفت صبح A');
  const [grade, setGrade] = useState<'A' | 'B' | 'C'>('A');

  const registeredHambaftLots = useMemo(
    () => erpState.hambaftLots || [],
    [erpState.hambaftLots]
  );
  const activeHambaftLots = useMemo(
    () => registeredHambaftLots.filter(h => h.status !== 'COMPLETED'),
    [registeredHambaftLots]
  );
  const selectedHambaftObj = useMemo(
    () => registeredHambaftLots.find(h => h.id === selectedHambaftId) || null,
    [registeredHambaftLots, selectedHambaftId]
  );

  // Step 5: Gross weight from scale (real Web Serial / LAN Bridge / Manual)
  const [grossWeightKg, setGrossWeightKg] = useState<number>(25.61);
  const [isScaleReadingLive, setIsScaleReadingLive] = useState<boolean>(false);

  // Real Scale Session & Connection Config
  const serialSessionRef = useRef<WebSerialScaleSession | null>(null);
  const [scaleConnection, setScaleConnection] = useState<ErpScaleConnectionConfig>(() => ({
    mode: erpState.scaleConfig?.connection?.mode || 'MANUAL',
    baudRate: erpState.scaleConfig?.connection?.baudRate || 9600,
    dataBits: erpState.scaleConfig?.connection?.dataBits === 7 ? 7 : 8,
    stopBits: erpState.scaleConfig?.connection?.stopBits === 2 ? 2 : 1,
    parity: erpState.scaleConfig?.connection?.parity || 'none',
    bridgeUrl: erpState.scaleConfig?.connection?.bridgeUrl || '',
    useSayanSerialFormat: Boolean(erpState.scaleConfig?.connection?.useSayanSerialFormat ?? true)
  }));
  const [serialConnected, setSerialConnected] = useState<boolean>(false);
  const [serialStatusText, setSerialStatusText] = useState<string>('قطع');
  const [liveScaleReading, setLiveScaleReading] = useState<ScaleReadingResult | null>(null);

  // Sayan Direct Production Write Config & Preview Modal
  const [sayanWriteConfig, setSayanWriteConfig] = useState<ErpSayanProductionWriteConfig | null>(null);
  const [canManageSayanWrite, setCanManageSayanWrite] = useState<boolean>(false);
  const [sayanPreviewModalData, setSayanPreviewModalData] = useState<{
    sayanPayload: any;
    excludedDelkamExtraKeys: string[];
    message: string;
  } | null>(null);
  const [syncingVoucherId, setSyncingVoucherId] = useState<string | null>(null);
  const [voucherToDelete, setVoucherToDelete] = useState<ErpProductionVoucher | null>(null);
  const [deletingVoucher, setDeletingVoucher] = useState<boolean>(false);

  const canDeleteManualVoucher = (v: ErpProductionVoucher): boolean => {
    const isSayan = Boolean(v.sayanSource || String(v.id || '').startsWith('prdv_sayan_'));
    if (isSayan) return false;
    const role = String(currentUser?.role || '').toUpperCase();
    if (role === 'ADMIN' || canSyncSayan) return true;
    const userLabel = String(currentUser?.fullName || currentUser?.username || '').trim();
    return Boolean(userLabel && v.operatorName && v.operatorName.trim() === userLabel);
  };

  const handleConfirmDeleteVoucher = async () => {
    if (!voucherToDelete || deletingVoucher) return;
    setDeletingVoucher(true);
    try {
      const targetId = voucherToDelete.id;
      const nextVouchers = (erpState.productionVouchers || []).filter(v => v.id !== targetId);
      const linkedCartonIdSet = new Set(Array.isArray(voucherToDelete.cartonIds) ? voucherToDelete.cartonIds : []);
      const nextCartons =
        linkedCartonIdSet.size > 0 || (erpState.cartonLabels || []).some(c => c.productionVoucherId === targetId)
          ? (erpState.cartonLabels || []).filter(
              c => !(c.sayanSource !== true && (linkedCartonIdSet.has(c.id) || c.productionVoucherId === targetId))
            )
          : erpState.cartonLabels;
      await persistErpState(
        {
          ...erpState,
          productionVouchers: nextVouchers,
          cartonLabels: nextCartons
        },
        `سند تولید «${voucherToDelete.voucherNo || voucherToDelete.archiveCode || targetId}» به‌صورت دائمی حذف شد.`
      );
      if (selectedVoucherForView?.id === targetId) {
        setSelectedVoucherForView(null);
      }
      setVoucherToDelete(null);
    } catch (err: any) {
      showToast?.('error', err?.message || 'خطا در حذف سند تولید');
    } finally {
      setDeletingVoucher(false);
    }
  };

  useEffect(() => {
    if (erpState.scaleConfig?.connection) {
      setScaleConnection({
        mode: erpState.scaleConfig.connection.mode || 'MANUAL',
        baudRate: erpState.scaleConfig.connection.baudRate || 9600,
        dataBits: erpState.scaleConfig.connection.dataBits === 7 ? 7 : 8,
        stopBits: erpState.scaleConfig.connection.stopBits === 2 ? 2 : 1,
        parity: erpState.scaleConfig.connection.parity || 'none',
        bridgeUrl: erpState.scaleConfig.connection.bridgeUrl || '',
        useSayanSerialFormat: Boolean(erpState.scaleConfig.connection.useSayanSerialFormat ?? true)
      });
    }
  }, [erpState.scaleConfig?.connection]);

  useEffect(() => {
    let active = true;
    apiCall<any>('/industrial-erp/sayan-production-write/config', 'GET')
      .then(res => {
        if (!active || !res?.success) return;
        setSayanWriteConfig(res.config || null);
        setCanManageSayanWrite(Boolean(res.canManage));
      })
      .catch(() => {
        // Silent offline fallback: local weighing & label printing keep working normally
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    return () => {
      if (serialSessionRef.current) {
        serialSessionRef.current.disconnect().catch(() => {});
      }
    };
  }, []);

  const handleSaveScaleConnection = async (nextConn: ErpScaleConnectionConfig) => {
    setScaleConnection(nextConn);
    await persistErpState(
      {
        ...erpState,
        scaleConfig: {
          ...(erpState.scaleConfig || { lockTareWeightsGlobally: false }),
          connection: nextConn
        }
      },
      'تنظیمات اتصال ترازوی دیجیتال ذخیره شد'
    );
  };

  const handleConnectSerialScale = async () => {
    try {
      if (!serialSessionRef.current) {
        serialSessionRef.current = new WebSerialScaleSession();
      }
      await serialSessionRef.current.connect({
        baudRate: scaleConnection.baudRate,
        dataBits: scaleConnection.dataBits,
        stopBits: scaleConnection.stopBits,
        parity: scaleConnection.parity,
        onReading: reading => {
          setLiveScaleReading(reading);
          if (reading.stable && reading.weightKg > 0) {
            setGrossWeightKg(Number(reading.weightKg.toFixed(3)));
          }
        },
        onStatusChange: (status, msg) => {
          setSerialConnected(status === 'CONNECTED');
          setSerialStatusText(msg || status);
          if (status === 'ERROR' && msg) {
            showToast?.('error', msg);
          }
        }
      });
      setSerialConnected(true);
      showToast?.('success', 'ترازوی دیجیتال با موفقیت متصل شد.');
    } catch (err: any) {
      setSerialConnected(false);
      setSerialStatusText('عدم اتصال');
      showToast?.('error', err?.message || 'امکان اتصال به پورت سریال ترازو وجود ندارد.');
    }
  };

  const handleDisconnectSerialScale = async () => {
    if (serialSessionRef.current) {
      await serialSessionRef.current.disconnect();
    }
    setSerialConnected(false);
    setSerialStatusText('قطع شده توسط کاربر');
    showToast?.('success', 'اتصال پورت سریال ترازو قطع شد.');
  };

  // Label Designer Modal State
  const [showLabelDesignerModal, setShowLabelDesignerModal] = useState<boolean>(false);
  const [designerDraft, setDesignerDraft] = useState<ErpLabelTemplateConfig>(labelTemplate);

  // Keep selected line & selected active item synced if state updates
  useEffect(() => {
    const candidateLines = activeLines.length > 0 ? activeLines : lines;
    if (candidateLines.length === 0) {
      if (selectedLineId) setSelectedLineId('');
    } else if (!candidateLines.some(l => l.id === selectedLineId)) {
      setSelectedLineId(candidateLines[0].id);
    }
  }, [activeLines, lines, selectedLineId]);

  const selectedLineObj = useMemo(() => {
    return lines.find(l => l.id === selectedLineId) || null;
  }, [lines, selectedLineId]);

  const selectedLineGroupRule = useMemo(() => {
    return resolveLineItemGroupRule(selectedLineObj);
  }, [selectedLineObj]);

  // Reset manual override whenever the operator switches production lines
  useEffect(() => {
    setShowAllProductionGroups(false);
  }, [selectedLineId]);

  const lineFilteredProductionItems: ErpItem[] = useMemo(() => {
    return filterItemsForProductionLine(erpState.items || [], selectedLineObj, {
      allowAllProductionGroups: showAllProductionGroups
    });
  }, [erpState.items, selectedLineObj, showAllProductionGroups]);

  useEffect(() => {
    if (lineFilteredProductionItems.length === 0) {
      if (selectedItemId) setSelectedItemId('');
    } else if (!lineFilteredProductionItems.some(i => i.id === selectedItemId)) {
      setSelectedItemId(lineFilteredProductionItems[0].id);
    }
  }, [lineFilteredProductionItems, selectedItemId]);

  const selectedItemObj = useMemo(() => {
    return lineFilteredProductionItems.find(i => i.id === selectedItemId) || null;
  }, [lineFilteredProductionItems, selectedItemId]);

  const [selectedBomId, setSelectedBomId] = useState<string>('');

  const selectedItemTareSpec = useMemo(() => {
    return resolveItemTareSpec(selectedItemObj, erpState.boms || [], selectedBomId);
  }, [selectedItemObj, erpState.boms, selectedBomId]);

  // Keep selectedBomId synced with matching BOMs of the selected item
  useEffect(() => {
    const matching = selectedItemTareSpec.matchingBoms;
    if (matching.length === 0) {
      if (selectedBomId) setSelectedBomId('');
    } else if (!matching.some(b => b.id === selectedBomId)) {
      setSelectedBomId(selectedItemTareSpec.bom?.id || matching[0].id);
    }
  }, [selectedItemTareSpec.matchingBoms, selectedItemTareSpec.bom, selectedBomId]);

  // Tare weights are locked if the assigned BOM (or legacy item) is locked OR global scale lock is active
  const isTareLocked = Boolean(selectedItemTareSpec.isTareLocked || lockTareWeightsGlobally);
  const isConesLocked = Boolean(selectedItemTareSpec.isTareLocked && lockConesCountGlobally) || lockConesCountGlobally;

  // Auto-populate tare & cones from active BOM (with legacy item fallback) when item/BOM changes
  useEffect(() => {
    const itm = erpState.items.find(i => i.id === selectedItemId);
    if (itm) {
      setConesCount(selectedItemTareSpec.defaultConesPerCarton);
      setCartonTareGrams(selectedItemTareSpec.cartonWeightGrams);
      setConeTareGrams(selectedItemTareSpec.coneWeightGrams);
      if (itm.grade === 'A' || itm.grade === 'B' || itm.grade === 'C') {
        setGrade(itm.grade);
      }
    }
  }, [
    selectedItemId,
    selectedItemTareSpec.defaultConesPerCarton,
    selectedItemTareSpec.cartonWeightGrams,
    selectedItemTareSpec.coneWeightGrams,
    erpState.items,
    isTareLocked
  ]);

  const handleToggleGlobalTareLock = async () => {
    const nextLocked = !lockTareWeightsGlobally;
    await persistErpState(
      {
        ...erpState,
        scaleConfig: {
          ...(erpState.scaleConfig || { lockTareWeightsGlobally: false }),
          lockTareWeightsGlobally: nextLocked
        }
      },
      nextLocked
        ? 'وزن کارتن خالی و وزن دوک روی باسکول برای همه کالاها قفل شد'
        : 'قفل سراسری وزن کارتن و دوک روی باسکول برداشته شد'
    );
  };

  const handleQuickChangeBarcodeType = async (nextType: ErpBarcodeType) => {
    const updatedTemplate: ErpLabelTemplateConfig = {
      ...labelTemplate,
      barcodeType: nextType
    };
    const labelName = nextType === 'LINEAR_1D' ? 'بارکد خطی (قدیمی کارخانه)' : nextType === 'QR_2D' ? 'بارکد دوبعدی QR' : 'ترکیبی (خطی + QR)';
    await persistErpState(
      { ...erpState, labelTemplateConfig: updatedTemplate },
      `نوع بارکد لیبل به «${labelName}» تغییر یافت`
    );
  };

  const handleOpenLabelDesigner = () => {
    setDesignerDraft({
      ...labelTemplate,
      fields: { ...labelTemplate.fields }
    });
    setShowLabelDesignerModal(true);
  };

  const handleSaveLabelTemplate = async () => {
    await persistErpState(
      { ...erpState, labelTemplateConfig: designerDraft },
      'قالب و تنظیمات اختصاصی چاپ لیبل با موفقیت ذخیره شد'
    );
    setShowLabelDesignerModal(false);
  };

  // Net weight auto-calculation:
  // Tare (Kg) = (CartonTare + Cones * ConeTare) / 1000
  // Net (Kg) = Gross - Tare
  const calculatedTareKg = useMemo(() => {
    const grams = cartonTareGrams + conesCount * coneTareGrams;
    return Number((grams / 1000).toFixed(3));
  }, [cartonTareGrams, conesCount, coneTareGrams]);

  const calculatedNetKg = useMemo(() => {
    const net = grossWeightKg - calculatedTareKg;
    return Number(Math.max(0, net).toFixed(3));
  }, [grossWeightKg, calculatedTareKg]);

  // Current Weighing Batch (سلسله کارتن‌های وزن شده در این نوبت)
  const [currentBatchCartons, setCurrentBatchCartons] = useState<ErpCartonLabel[]>([]);
  const [singlePrintCarton, setSinglePrintCarton] = useState<ErpCartonLabel | null>(null);
  const [qrCodeDataUrls, setQrCodeDataUrls] = useState<Record<string, string>>({});
  const [isBatchPrinting, setIsBatchPrinting] = useState<boolean>(false);

  // Generate QR Code data url helper
  const generateCartonQr = async (carton: ErpCartonLabel): Promise<string> => {
    try {
      const payload = `DLKAM-ERP|REF:${carton.referenceCode}|ITEM:${carton.productCode}|LOT:${carton.lotNumber}|NET:${carton.netWeightKg}KG|GROSS:${carton.grossWeightKg}KG|CONES:${carton.conesCount}|DATE:${carton.createdDateJalali}|TIME:${carton.createdTimeExact || '14:00'}`;
      const url = await QRCode.toDataURL(payload, { width: 140, margin: 1 });
      return url;
    } catch {
      return '';
    }
  };

  // Real Digital Scale read handler (Web Serial / LAN Bridge / Manual fallback)
  const handleReadFromScale = async () => {
    if (scaleConnection.mode === 'WEB_SERIAL') {
      const latest = serialSessionRef.current?.getLatestReading() || liveScaleReading;
      if (!serialConnected) {
        showToast?.('error', 'ترازوی USB/COM هنوز متصل نیست. از پنل «تنظیمات ترازو و اتصال سایان» دکمه اتصال را بزنید یا وزن را دستی وارد نمایید.');
        return;
      }
      if (!latest || latest.weightKg <= 0) {
        showToast?.('error', 'هنوز دیتای وزن معتبری از پورت سریال ترازو دریافت نشده است.');
        return;
      }
      setGrossWeightKg(Number(latest.weightKg.toFixed(3)));
      showToast?.(
        'success',
        `وزن ${latest.weightKg.toFixed(3)} کیلوگرم (${latest.stable ? 'پایدار' : 'در حال نوسان'}) از ترازوی متصل خوانده شد.`
      );
      return;
    }

    if (scaleConnection.mode === 'LAN_BRIDGE') {
      setIsScaleReadingLive(true);
      try {
        const reading = await readWeightFromBridgeUrl(scaleConnection.bridgeUrl || '');
        setLiveScaleReading(reading);
        setGrossWeightKg(Number(reading.weightKg.toFixed(3)));
        showToast?.(
          'success',
          `وزن ${reading.weightKg.toFixed(3)} کیلوگرم (${reading.stable ? 'پایدار' : 'در حال نوسان'}) از پل شبکه ترازو خوانده شد.`
        );
      } catch (err: any) {
        showToast?.('error', err?.message || 'خطا در خواندن وزن از پل شبکه ترازو.');
      } finally {
        setIsScaleReadingLive(false);
      }
      return;
    }

    showToast?.('error', 'حالت ترازو روی «ورود دستی» است. برای خواندن مستقیم، در پنل بالا حالت پورت سریال USB یا پل شبکه را انتخاب کنید.');
  };

  // Add carton to current batch (توزین متوالی)
  const handleAddCartonToBatch = async () => {
    const currentLine = lines.find(l => l.id === selectedLineId);
    const currentItem = erpState.items.find(i => i.id === selectedItemId);
    if (!currentItem) {
      showToast?.('error', 'لطفاً کالای فعال را انتخاب نمایید');
      return;
    }
    if (currentItem.isActive === false) {
      showToast?.('error', 'این کالا غیرفعال است و مجاز به ثبت توزین نمی‌باشد');
      return;
    }

    // Enforce locked tare weights & cones count from active BOM definition (with legacy fallback)
    const tareSpec = resolveItemTareSpec(currentItem, erpState.boms || [], selectedBomId);
    const lockedByBomOrGlobal = Boolean(tareSpec.isTareLocked || lockTareWeightsGlobally);
    const effectiveCartonGrams = lockedByBomOrGlobal ? tareSpec.cartonWeightGrams : cartonTareGrams;
    const effectiveConeGrams = lockedByBomOrGlobal ? tareSpec.coneWeightGrams : coneTareGrams;
    const effectiveConesCount = lockConesCountGlobally ? tareSpec.defaultConesPerCarton : conesCount;
    const effectiveTareKg = Number(((effectiveCartonGrams + effectiveConesCount * effectiveConeGrams) / 1000).toFixed(3));
    const effectiveNetKg = Number(Math.max(0, grossWeightKg - effectiveTareKg).toFixed(3));

    if (grossWeightKg <= effectiveTareKg) {
      showToast?.('error', 'وزن ناخالص باید از مجموع وزن ظرف و دوک‌ها بیشتر باشد');
      return;
    }

    const nextCounter = (erpState.nextSerialCounter || 1000) + currentBatchCartons.length + 1;
    const dateToday = getTodayJalali();
    const exactTime = getExactTimeNow();
    const cleanDateParts = dateToday.replace(/\//g, '').slice(2); // e.g. 050820
    const serialNumber = `SN-${cleanDateParts}-${String(nextCounter).padStart(5, '0')}`;
    const nextPerfNo = getNextPlainSequentialNumber((erpState.productionVouchers || []).map(v => v.voucherNo), 1);
    const referenceCode = scaleConnection.useSayanSerialFormat
      ? formatSayanBatchSerial(
          sayanWriteConfig?.serialPrefix || 'PO-F',
          nextPerfNo,
          currentBatchCartons.length + 1,
          effectiveNetKg
        )
      : buildCartonReferenceCode(currentLine, nextCounter, effectiveNetKg);
    const qrPayload = `DLKAM-ERP|REF:${referenceCode}|ITEM:${currentItem.code}|LOT:${lotNumber}|NET:${effectiveNetKg}KG|CONES:${effectiveConesCount}|TIME:${exactTime}`;

    // Evaluate active BOM COGM (Cost of Goods Manufactured) using live Weighted Average Cost (WACC)
    const activeBom = tareSpec.bom;
    const cartonCostEval = activeBom
      ? evaluateBomCostAndConsumption({
          bom: activeBom,
          items: erpState.items || [],
          waccMap: itemWaccMap,
          batchNetWeightKg: effectiveNetKg,
          batchCartonsCount: 1,
          batchConesCount: effectiveConesCount,
          fallbackItemUnitCost: Number(currentItem.unitCost || 0)
        })
      : null;
    const effectiveUnitCostPerKg =
      cartonCostEval && cartonCostEval.cogmPerKgRials > 0
        ? cartonCostEval.cogmPerKgRials
        : Number(currentItem.unitCost || 0);
    const effectiveTotalCostRials =
      cartonCostEval && cartonCostEval.batchTotalCogmRials > 0
        ? cartonCostEval.batchTotalCogmRials
        : Math.round(effectiveUnitCostPerKg * effectiveNetKg);

    const newCarton: ErpCartonLabel = {
      id: `carton_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      serialNumber,
      referenceCode,
      qrPayload,
      productId: currentItem.id,
      productCode: currentItem.code,
      productName: currentItem.name,
      yarnCount: currentItem.yarnCount || '150/48',
      colorName: currentItem.colorName || 'سفید خام',
      lotNumber: lotNumber.trim(),
      hambaftId: selectedHambaftObj?.id || undefined,
      machineCode: currentLine?.name || 'TMT-01',
      shift: shiftName,
      grade,
      grossWeightKg,
      conesCount: effectiveConesCount,
      coneWeightGrams: effectiveConeGrams,
      cartonWeightGrams: effectiveCartonGrams,
      totalTareKg: effectiveTareKg,
      netWeightKg: effectiveNetKg,
      unitCostPerKg: effectiveUnitCostPerKg,
      totalCostRials: effectiveTotalCostRials,
      warehouseId: PRODUCTION_FLOOR_WAREHOUSE_ID,
      status: 'IN_STOCK',
      isSalesLocked: false,
      createdAt: Date.now(),
      createdDateJalali: dateToday,
      createdTimeExact: exactTime,
      createdBy: currentUser?.fullName || 'اپراتور خط تولید',
      productionLineId: selectedLineId,
      productionLineName: currentLine?.name || '',
      barcodeType: labelTemplate.barcodeType,
      history: [
        {
          id: `hist_${Date.now()}`,
          stage: 'PRODUCTION_WEIGHING',
          title: `توزین باسکول خط و ورود خودکار به ${PRODUCTION_FLOOR_WAREHOUSE_NAME}`,
          dateJalali: dateToday,
          timeExact: exactTime,
          actor: currentUser?.fullName || 'اپراتور خط',
          details: `توزین در ${currentLine?.name || 'خط'} | ناخالص: ${grossWeightKg} Kg | خالص: ${effectiveNetKg} Kg | دوک: ${effectiveConesCount} | فی تمام‌شده: ${effectiveUnitCostPerKg.toLocaleString()} ریال | انبار: ${PRODUCTION_FLOOR_WAREHOUSE_NAME}`
        }
      ]
    };

    // Pre-generate QR
    const qrUrl = await generateCartonQr(newCarton);
    setQrCodeDataUrls(prev => ({ ...prev, [newCarton.id]: qrUrl }));
    setCurrentBatchCartons(prev => [newCarton, ...prev]);

    // Prepare next gross weight with slight variation so operator can quickly weigh next
    const nextGross = Number((25.5 + (Math.floor(Math.random() * 30) - 15) / 100).toFixed(2));
    setGrossWeightKg(nextGross);
    showToast?.('success', `کارتن با کد ارجاع ${referenceCode} در بچ جاری ثبت شد`);
  };

  // Batch summary totals
  const batchTotalCartons = currentBatchCartons.length;
  const batchTotalNetWeight = useMemo(() => {
    return Number(currentBatchCartons.reduce((sum, c) => sum + c.netWeightKg, 0).toFixed(3));
  }, [currentBatchCartons]);
  const batchTotalGrossWeight = useMemo(() => {
    return Number(currentBatchCartons.reduce((sum, c) => sum + c.grossWeightKg, 0).toFixed(3));
  }, [currentBatchCartons]);
  const batchTotalCones = useMemo(() => {
    return currentBatchCartons.reduce((sum, c) => sum + (c.conesCount || 0), 0);
  }, [currentBatchCartons]);

  // Live BOM consumption & COGM preview for the current weighing station / batch
  const activeWeighingBom = selectedItemTareSpec.bom;
  const liveBatchOrSingleEval = useMemo(() => {
    if (!activeWeighingBom) return null;
    const targetNetKg = currentBatchCartons.length > 0 ? batchTotalNetWeight : calculatedNetKg;
    const targetCartons = currentBatchCartons.length > 0 ? batchTotalCartons : 1;
    const targetCones = currentBatchCartons.length > 0 ? batchTotalCones : conesCount;
    return evaluateBomCostAndConsumption({
      bom: activeWeighingBom,
      items: erpState.items || [],
      waccMap: itemWaccMap,
      batchNetWeightKg: targetNetKg,
      batchCartonsCount: targetCartons,
      batchConesCount: targetCones
    });
  }, [
    activeWeighingBom,
    erpState.items,
    itemWaccMap,
    currentBatchCartons.length,
    batchTotalNetWeight,
    batchTotalCartons,
    batchTotalCones,
    calculatedNetKg,
    conesCount
  ]);

  // Finalize Batch & Generate Production Voucher with automatic placement in Production Floor Warehouse
  // AND automatic deduction of consumed BOM materials from Production Floor Warehouse (ISSUE_PRODUCTION)
  const handleFinalizeBatchAndIssueVoucher = async () => {
    if (currentBatchCartons.length === 0) {
      showToast?.('error', 'هیچ کارتنی برای ثبت نهایی در این نوبت وزن‌کشی نشده است');
      return;
    }

    const currentLine = lines.find(l => l.id === selectedLineId);
    const currentItem = erpState.items.find(i => i.id === selectedItemId);
    const dateToday = getTodayJalali();
    const exactTime = getExactTimeNow();
    const existingVouchers = erpState.productionVouchers || [];
    const voucherNo = getNextPlainSequentialNumber(existingVouchers.map(v => v.voucherNo), 1);
    const archiveCode = getNextPlainSequentialNumber(existingVouchers.map(v => v.archiveCode), 1001);

    const { warehouses: nextWarehouses, productionWarehouse } = ensureProductionFloorWarehouse(
      erpState.warehouses || [],
      currentUser?.fullName || 'سرپرست تولید'
    );

    const totalConesInBatch = currentBatchCartons.reduce((sum, c) => sum + (c.conesCount || 0), 0);
    const activeBom = selectedItemTareSpec.bom;
    const batchEval = activeBom
      ? evaluateBomCostAndConsumption({
          bom: activeBom,
          items: erpState.items || [],
          waccMap: itemWaccMap,
          batchNetWeightKg: batchTotalNetWeight,
          batchCartonsCount: currentBatchCartons.length,
          batchConesCount: totalConesInBatch,
          fallbackItemUnitCost: Number(currentItem?.unitCost || 0)
        })
      : null;

    const finalUnitCostPerKg =
      batchEval && batchEval.cogmPerKgRials > 0
        ? batchEval.cogmPerKgRials
        : Number(currentItem?.unitCost || 0);
    const finalTotalProductionCost =
      batchEval && batchEval.batchTotalCogmRials > 0
        ? batchEval.batchTotalCogmRials
        : Math.round(finalUnitCostPerKg * batchTotalNetWeight);

    // Stamp cartons with voucher, archive code, calculated COGM, and automatic entry into Production Floor Warehouse
    const finalizedCartons = currentBatchCartons.map(c => ({
      ...c,
      warehouseId: productionWarehouse.id,
      status: 'IN_STOCK' as const,
      isSalesLocked: false,
      productionVoucherNo: voucherNo,
      productionArchiveCode: archiveCode,
      unitCostPerKg: finalUnitCostPerKg,
      totalCostRials: Math.round(c.netWeightKg * finalUnitCostPerKg)
    }));

    // Build automatic ISSUE_PRODUCTION warehouse document to deduct consumed BOM materials from Production Floor Warehouse
    const consumedLines: ErpProductionConsumedLine[] = (batchEval?.components || [])
      .filter(l => l.batchConsumedQty > 0)
      .map(l => ({
        itemId: l.itemId,
        itemCode: l.itemCode,
        itemName: l.itemName,
        unit: l.unit,
        consumptionBasis: l.consumptionBasis,
        consumedQty: l.batchConsumedQty,
        waccUnitCostRials: l.waccUnitCostRials,
        totalCostRials: l.batchTotalCostRials
      }));

    const existingDocs = erpState.warehouseDocuments || [];
    let consumptionDoc: ErpWarehouseDocument | null = null;
    if (consumedLines.length > 0) {
      const nextDocNo = getNextPlainSequentialNumber(existingDocs.map(d => d.docNo), 1);
      const nextDocArchive = getNextPlainSequentialNumber(existingDocs.map(d => d.archiveCode), 5001);
      const docItems: ErpWarehouseDocItemLine[] = consumedLines.map((cl, idx) => ({
        id: `docline_${Date.now()}_${idx}`,
        itemId: cl.itemId,
        itemCode: cl.itemCode,
        itemName: cl.itemName,
        grade: 'A',
        cartonsCount: cl.consumptionBasis === 'PER_CARTON' ? Math.round(cl.consumedQty) : 0,
        grossWeightKg: cl.consumedQty,
        netWeightKg: cl.consumedQty,
        unitCostRials: cl.waccUnitCostRials,
        totalCostRials: cl.totalCostRials,
        hambaft: lotNumber.trim() || undefined,
        hambaftId: selectedHambaftObj?.id || undefined,
        notes: `کسر خودکار مصرف تولید سند ${voucherNo} (${currentItem?.name || ''}) طبق فرمول ${activeBom?.code || ''}`
      }));

      consumptionDoc = {
        id: `whdoc_prd_consume_${Date.now()}`,
        docNo: nextDocNo,
        archiveCode: nextDocArchive,
        docType: 'ISSUE_PRODUCTION',
        dateJalali: dateToday,
        timeExact: exactTime,
        createdAtMs: Date.now(),
        sourceWarehouseId: productionWarehouse.id,
        sourceWarehouseName: productionWarehouse.name,
        partyName: `${currentLine?.name || 'خط تولید'} — تولید ${currentItem?.name || ''} (سند تولید ${voucherNo})`,
        productionVoucherId: `prdv_${Date.now()}`,
        cartonIds: [],
        cartonsCount: 0,
        totalGrossWeightKg: Number(consumedLines.reduce((s, x) => s + x.consumedQty, 0).toFixed(3)),
        totalNetWeightKg: Number(consumedLines.reduce((s, x) => s + x.consumedQty, 0).toFixed(3)),
        totalCostRials: consumedLines.reduce((s, x) => s + x.totalCostRials, 0),
        status: 'COMPLETED',
        createdBy: currentUser?.fullName || 'سیستم اتوماتیک تولید (BOM)',
        notes: `حواله مصرف خودکار خط تولید بابت تولید ${batchTotalNetWeight} کیلوگرم (${finalizedCartons.length} کارتن / ${totalConesInBatch} دوک) محصول «${currentItem?.name || ''}» بر اساس فرمول ساخت ${activeBom?.code || ''} (${activeBom?.title || ''}) به نرخ میانگین موزون انبار`,
        docItems
      };
    }

    // Update item stocks & Weighted Average Cost of finished product in erpState.items
    const consumedByItemId = new Map<string, number>();
    for (const cl of consumedLines) {
      if (cl.itemId) {
        consumedByItemId.set(cl.itemId, (consumedByItemId.get(cl.itemId) || 0) + cl.consumedQty);
      }
    }

    const updatedItems = (erpState.items || []).map(itm => {
      let nextStock = Number(itm.stockQty || 0);
      let nextUnitCost = Number(itm.unitCost || 0);

      // If this item is the finished product being produced: update its stock and WACC unitCost
      if (itm.id === selectedItemId) {
        const oldStock = Math.max(0, nextStock);
        const oldCost = Math.max(0, nextUnitCost);
        const addedKg = batchTotalNetWeight;
        if (addedKg > 0 && finalUnitCostPerKg > 0) {
          nextUnitCost = Math.round(
            (oldStock * oldCost + addedKg * finalUnitCostPerKg) / (oldStock + addedKg)
          );
        }
        nextStock = Number((nextStock + addedKg).toFixed(3));
      }

      // If this item was consumed as a BOM component: deduct from its stockQty
      const consumedQty = consumedByItemId.get(itm.id);
      if (consumedQty && consumedQty > 0) {
        nextStock = Number((nextStock - consumedQty).toFixed(3));
      }

      if (nextStock !== itm.stockQty || nextUnitCost !== itm.unitCost) {
        return {
          ...itm,
          stockQty: nextStock,
          unitCost: nextUnitCost
        };
      }
      return itm;
    });

    const newVoucher: ErpProductionVoucher = {
      id: `prdv_${Date.now()}`,
      voucherNo,
      archiveCode,
      dateJalali: dateToday,
      timeExact: exactTime,
      lineId: selectedLineId,
      lineName: currentLine?.name || '',
      itemId: selectedItemId,
      itemCode: currentItem?.code || '',
      itemName: currentItem?.name || '',
      cartonsCount: finalizedCartons.length,
      totalGrossWeightKg: batchTotalGrossWeight,
      totalTareKg: Number((batchTotalGrossWeight - batchTotalNetWeight).toFixed(3)),
      totalNetWeightKg: batchTotalNetWeight,
      operatorName: currentUser?.fullName || 'اپراتور خط تولید',
      cartonIds: finalizedCartons.map(c => c.id),
      status: 'IN_PRODUCTION_WAREHOUSE',
      productionWarehouseId: productionWarehouse.id,
      bomId: activeBom?.id,
      bomCode: activeBom?.code,
      bomTitle: activeBom?.title,
      consumptionDocId: consumptionDoc?.id,
      consumptionDocNo: consumptionDoc?.docNo,
      consumedMaterials: consumedLines,
      rawMaterialsCostRials: batchEval?.batchRawMaterialsCostRials ?? 0,
      directLaborCostRials: batchEval?.batchDirectLaborCostRials ?? 0,
      factoryOverheadCostRials: batchEval?.batchFactoryOverheadCostRials ?? 0,
      unitCostPerKgRials: finalUnitCostPerKg,
      totalProductionCostRials: finalTotalProductionCost,
      hambaftId: selectedHambaftObj?.id || undefined,
      hambaftCode: lotNumber.trim() || undefined,
      notes: `تولید نوبت ${shiftName} در ${currentLine?.name} — ورود خودکار به ${productionWarehouse.name}${
        lotNumber.trim() ? ` | همبافت: ${lotNumber.trim()}` : ''
      }${
        consumptionDoc
          ? ` | کسر خودکار مواد مصرفی طی حواله مصرف شماره ${consumptionDoc.docNo} | بهای تمام‌شده هر کیلو: ${finalUnitCostPerKg.toLocaleString()} ریال`
          : ''
      }`
    };

    const nextState: IndustrialErpState = {
      ...erpState,
      warehouses: nextWarehouses,
      items: updatedItems,
      cartonLabels: [...finalizedCartons, ...erpState.cartonLabels],
      productionVouchers: [newVoucher, ...(erpState.productionVouchers || [])],
      warehouseDocuments: consumptionDoc ? [consumptionDoc, ...existingDocs] : existingDocs,
      nextSerialCounter: (erpState.nextSerialCounter || 1000) + finalizedCartons.length
    };

    await persistErpState(
      nextState,
      consumptionDoc
        ? `سند تولید ${voucherNo} ثبت شد؛ مواد مصرفی طبق فرمول (${activeBom?.code}) از «${productionWarehouse.name}» کسر و بهای تمام‌شده (${finalUnitCostPerKg.toLocaleString()} ریال/کیلو) محاسبه گردید.`
        : `سند تولید ${voucherNo} (${finalizedCartons.length} کارتن) ثبت و موجودی وارد «${productionWarehouse.name}» شد.`
    );
    setCurrentBatchCartons([]);

    // Non-blocking optional auto-sync to Sayan (local Delkam save & label print ALWAYS succeed first!)
    if (sayanWriteConfig?.autoSyncOnFinalize) {
      await handleSyncVoucherToSayan(newVoucher, finalizedCartons, nextState);
    }
  };

  // Strip Delkam-only extras on client before sending to server (server also enforces strict allow-list!)
  const stripDelkamExtrasForTransport = <T extends Record<string, any>>(obj: T): Omit<T, 'delkamExtras'> => {
    if (!obj || typeof obj !== 'object') return obj;
    const { delkamExtras: _ignored, ...rest } = obj as any;
    return rest;
  };

  const handleSyncVoucherToSayan = async (
    voucher: ErpProductionVoucher,
    cartonsOverride?: ErpCartonLabel[],
    stateOverride?: IndustrialErpState,
    modeOverride?: 'DRY_RUN' | 'PRODUCTION_DOCS_ONLY' | 'FULL_SYNC'
  ) => {
    const targetState = stateOverride || erpState;
    const linkedCartons = cartonsOverride || (targetState.cartonLabels || []).filter(c => voucher.cartonIds?.includes(c.id));
    setSyncingVoucherId(voucher.id);
    try {
      const res = await apiCall<any>('/industrial-erp/sayan-production-write/sync', 'POST', {
        voucher: stripDelkamExtrasForTransport(voucher),
        cartons: linkedCartons.map(c => stripDelkamExtrasForTransport(c)),
        modeOverride
      });

      const updatedVoucher: ErpProductionVoucher = {
        ...voucher,
        sayanSyncStatus: res?.sayanSyncStatus || (res?.success ? 'SYNCED' : 'PENDING_RETRY'),
        sayanSyncMode: res?.mode || modeOverride || sayanWriteConfig?.mode || 'DRY_RUN',
        sayanPerformanceNo: res?.sayanPerformanceNo || voucher.sayanPerformanceNo,
        sayanOutputDocNo: res?.sayanOutputDocNo || voucher.sayanOutputDocNo,
        sayanOutputArchiveCode: res?.sayanOutputArchiveCode || voucher.sayanOutputArchiveCode,
        sayanConsumptionDocNo: res?.sayanConsumptionDocNo || voucher.sayanConsumptionDocNo,
        sayanConsumptionArchiveCode: res?.sayanConsumptionArchiveCode || voucher.sayanConsumptionArchiveCode,
        sayanSyncedAt: res?.sayanSyncedAt || voucher.sayanSyncedAt,
        sayanSyncError: res?.success ? undefined : res?.sayanSyncError || res?.message
      };

      const nextVouchers = (targetState.productionVouchers || []).map(v =>
        v.id === voucher.id ? updatedVoucher : v
      );
      await persistErpState({ ...targetState, productionVouchers: nextVouchers });

      if (res?.mode === 'DRY_RUN') {
        setSayanPreviewModalData({
          sayanPayload: res.sayanPayload,
          excludedDelkamExtraKeys: res.excludedDelkamExtraKeys || [],
          message: res.message || 'پیش‌نمایش آزمایشی آماده شد.'
        });
        showToast?.('success', res.message || 'پیش‌نمایش آزمایشی سایان آماده شد.');
      } else if (res?.success) {
        showToast?.('success', res.message || 'تولید با موفقیت در سایان ثبت شد.');
      } else {
        showToast?.('error', res?.message || 'ارسال به سایان انجام نشد؛ سند در دلکام محفوظ است و در صف تلاش مجدد قرار گرفت.');
      }
    } catch (err: any) {
      showToast?.('error', err?.message || 'خطا در ارتباط با سایان (سند و لیبل در دلکام محفوظ است).');
    } finally {
      setSyncingVoucherId(null);
    }
  };

  const handlePreviewCurrentBatchSayanPayload = async () => {
    if (currentBatchCartons.length === 0) {
      showToast?.('error', 'ابتدا حداقل یک کارتن به نوبت فعلی اضافه نمایید.');
      return;
    }
    const currentLine = lines.find(l => l.id === selectedLineId);
    const currentItem = erpState.items.find(i => i.id === selectedItemId);
    const previewVoucher: ErpProductionVoucher = {
      id: `preview_${Date.now()}`,
      voucherNo: getNextPlainSequentialNumber((erpState.productionVouchers || []).map(v => v.voucherNo), 1),
      archiveCode: getNextPlainSequentialNumber((erpState.productionVouchers || []).map(v => v.archiveCode), 1001),
      dateJalali: getTodayJalali(),
      timeExact: getExactTimeNow(),
      lineId: selectedLineId,
      lineName: currentLine?.name || '',
      itemId: selectedItemId,
      itemCode: currentItem?.code || '',
      itemName: currentItem?.name || '',
      cartonsCount: currentBatchCartons.length,
      totalGrossWeightKg: batchTotalGrossWeight,
      totalTareKg: Number((batchTotalGrossWeight - batchTotalNetWeight).toFixed(3)),
      totalNetWeightKg: batchTotalNetWeight,
      operatorName: currentUser?.fullName || 'اپراتور خط تولید',
      cartonIds: currentBatchCartons.map(c => c.id),
      status: 'IN_PRODUCTION_WAREHOUSE'
    };
    try {
      const res = await apiCall<any>('/industrial-erp/sayan-production-write/sync', 'POST', {
        voucher: stripDelkamExtrasForTransport(previewVoucher),
        cartons: currentBatchCartons.map(c => stripDelkamExtrasForTransport(c)),
        modeOverride: 'DRY_RUN'
      });
      if (res?.sayanPayload) {
        setSayanPreviewModalData({
          sayanPayload: res.sayanPayload,
          excludedDelkamExtraKeys: res.excludedDelkamExtraKeys || [],
          message: res.message || 'پیش‌نمایش آزمایشی آماده شد.'
        });
      } else {
        showToast?.('error', res?.error || 'خطا در ساخت پیش‌نمایش سایان');
      }
    } catch (err: any) {
      showToast?.('error', err?.message || 'خطا در ساخت پیش‌نمایش سایان');
    }
  };

  // -------------------------------------------------------------
  // TAB 4: PRODUCTION ARCHIVE (UNIFIED SINGLE-STAGE + FULL 16-OP SAYAN ARCHIVE)
  // -------------------------------------------------------------
  const [selectedVoucherForView, setSelectedVoucherForView] = useState<ErpProductionVoucher | null>(null);
  const [archiveSearch, setArchiveSearch] = useState<string>('');
  const [archiveGradeFilter, setArchiveGradeFilter] = useState<'ALL' | 'A' | 'B' | 'C'>('ALL');
  const [archiveViewMode, setArchiveViewMode] = useState<'UNIFIED' | 'RAW_DOCS'>('UNIFIED');
  const [archiveLineFilter, setArchiveLineFilter] = useState<string>('ALL');
  const [archiveOpFilter, setArchiveOpFilter] = useState<string>('ALL');
  const [archiveSourceFilter, setArchiveSourceFilter] = useState<'ALL' | 'SAYAN' | 'DELKAM'>('ALL');
  const [archivePage, setArchivePage] = useState<number>(1);
  const ARCHIVE_PAGE_SIZE = 50;

  const vouchersList = useMemo(() => {
    return erpState.productionVouchers || [];
  }, [erpState.productionVouchers]);

  const sayanLiveSyncMeta = erpState.cutoverConfig?.sayanProductionLiveSync;
  const isSayanProdLiveEnabled = Boolean(sayanLiveSyncMeta?.enabled);
  const sayanProdIntervalSec = sayanLiveSyncMeta?.intervalSeconds || 120;

  // O(N) pre-indexed maps so 14,500+ Sayan production vouchers render & filter instantaneously across Desktop, Mobile & Android!
  const itemByIdOrCodeMap = useMemo(() => {
    const m = new Map<string, ErpItem>();
    for (const it of erpState.items || []) {
      if (it.id) m.set(it.id, it);
      if (it.code) m.set(it.code, it);
    }
    return m;
  }, [erpState.items]);

  const cartonsIndex = useMemo(() => {
    const byId = new Map<string, ErpCartonLabel>();
    const byVoucherNo = new Map<string, ErpCartonLabel[]>();
    for (const c of erpState.cartonLabels || []) {
      if (c.id) byId.set(c.id, c);
      if (c.productionVoucherNo) {
        const list = byVoucherNo.get(c.productionVoucherNo);
        if (list) list.push(c);
        else byVoucherNo.set(c.productionVoucherNo, [c]);
      }
    }
    return { byId, byVoucherNo };
  }, [erpState.cartonLabels]);

  const getVoucherCartons = (v: ErpProductionVoucher): ErpCartonLabel[] => {
    const seen = new Set<string>();
    const out: ErpCartonLabel[] = [];
    for (const cid of v.cartonIds || []) {
      const c = cartonsIndex.byId.get(cid);
      if (c && !seen.has(c.id)) {
        seen.add(c.id);
        out.push(c);
      }
    }
    const byNo = v.voucherNo ? cartonsIndex.byVoucherNo.get(v.voucherNo) : undefined;
    if (byNo) {
      for (const c of byNo) {
        if (!seen.has(c.id)) {
          seen.add(c.id);
          out.push(c);
        }
      }
    }
    return out;
  };

  // Summary KPIs for the Production Archive header
  const productionArchiveStats = useMemo(() => {
    let totalRawDocs = 0;
    let unifiedCardsCount = 0;
    let totalProducedKg = 0;
    let totalConsumedKg = 0;
    let sayanCount = 0;
    for (const v of vouchersList) {
      const isSayan = Boolean(v.sayanSource || String(v.id || '').startsWith('prdv_sayan_'));
      if (isSayan) sayanCount++;
      const linkedCount = Array.isArray(v.sayanLinkedDocs) && v.sayanLinkedDocs.length > 0 ? v.sayanLinkedDocs.length : 1;
      totalRawDocs += linkedCount;
      const isOutput = !isSayan || v.sayanDocCategory === 'UNIFIED_CARD' || v.sayanDocCategory === 'STANDALONE_OUTPUT';
      if (isOutput) {
        unifiedCardsCount++;
        totalProducedKg += Number(v.totalNetWeightKg || 0);
      }
      totalConsumedKg += Number(v.totalConsumedKg || 0);
    }
    return {
      totalVouchers: vouchersList.length,
      sayanCount,
      totalRawDocs,
      unifiedCardsCount,
      totalProducedKg: Math.round(totalProducedKg * 100) / 100,
      totalConsumedKg: Math.round(totalConsumedKg * 100) / 100
    };
  }, [vouchersList]);

  const filteredVouchers = useMemo(() => {
    const q = archiveSearch.trim();
    return vouchersList.filter(v => {
      const isSayan = Boolean(v.sayanSource || String(v.id || '').startsWith('prdv_sayan_'));
      if (archiveSourceFilter === 'SAYAN' && !isSayan) return false;
      if (archiveSourceFilter === 'DELKAM' && isSayan) return false;
      if (archiveLineFilter !== 'ALL' && v.lineId !== archiveLineFilter && v.lineName !== archiveLineFilter) return false;
      if (archiveOpFilter !== 'ALL') {
        const hasOp =
          v.sayanOpCode === archiveOpFilter ||
          (Array.isArray(v.sayanLinkedDocs) && v.sayanLinkedDocs.some(d => d.opCode === archiveOpFilter));
        if (!hasOp) return false;
      }
      const itemObj = itemByIdOrCodeMap.get(v.itemId) || itemByIdOrCodeMap.get(v.itemCode);
      if (archiveGradeFilter !== 'ALL') {
        const linkedCartons = getVoucherCartons(v);
        const hasGrade = linkedCartons.length > 0
          ? linkedCartons.some(c => (c.grade || itemObj?.grade || '') === archiveGradeFilter)
          : (itemObj?.grade || '') === archiveGradeFilter;
        if (!hasGrade) return false;
      }
      if (!q) return true;
      const linkedCartons = getVoucherCartons(v);
      const linkedDocFields: unknown[] = [];
      for (const ld of v.sayanLinkedDocs || []) {
        linkedDocFields.push(ld.archiveCode, ld.docNo, ld.subCode, ld.opCode, ld.opTitle, ld.referenceText);
      }
      const cartonFields: unknown[] = [];
      for (const c of linkedCartons) {
        cartonFields.push(c.referenceCode, c.serialNumber, c.lotNumber, c.netWeightKg);
      }
      return matchesSearchQuery(q, [
        v.voucherNo,
        v.archiveCode,
        v.sayanProductionCardNo,
        v.sayanSubCode,
        v.sayanOpCode,
        v.sayanOpTitle,
        v.referenceText,
        v.lineName,
        v.itemName,
        v.itemCode,
        v.operatorName,
        v.warehouseName,
        v.deliveredWarehouseName,
        v.deliveredDocNo,
        v.dateJalali,
        v.timeExact,
        v.notes,
        v.totalNetWeightKg,
        ...linkedDocFields,
        ...cartonFields
      ]);
    });
  }, [
    vouchersList,
    itemByIdOrCodeMap,
    cartonsIndex,
    archiveSearch,
    archiveGradeFilter,
    archiveLineFilter,
    archiveOpFilter,
    archiveSourceFilter
  ]);

  // Flat list of every converted Sayan production document (ops 60..80) for Tab 2 ("همه اسناد تولید سایان")
  const flattenedRawProductionDocs = useMemo(() => {
    if (archiveViewMode !== 'RAW_DOCS') return [];
    const q = archiveSearch.trim();
    const out: Array<{
      key: string;
      parentVoucher: ErpProductionVoucher;
      archiveCode: string;
      docNo: string;
      subCode: string;
      opCode: string;
      opTitle: string;
      warehouseCode: string;
      warehouseName: string;
      dateJalali: string;
      timeExact: string;
      referenceText: string;
      lineName: string;
      itemSummary: string;
      totalQty: number;
      amountRials: number;
    }> = [];

    for (const v of filteredVouchers) {
      if (Array.isArray(v.sayanLinkedDocs) && v.sayanLinkedDocs.length > 0) {
        for (const ld of v.sayanLinkedDocs) {
          if (archiveOpFilter !== 'ALL' && ld.opCode !== archiveOpFilter) continue;
          const firstLine = ld.lines?.[0];
          const itemSummary = firstLine
            ? ld.lines.length > 1
              ? `${firstLine.itemName} (+${ld.lines.length - 1})`
              : firstLine.itemName
            : v.itemName;
          if (
            q &&
            !matchesSearchQuery(q, [
              ld.archiveCode,
              ld.docNo,
              ld.subCode,
              ld.opCode,
              ld.opTitle,
              ld.referenceText,
              ld.warehouseName,
              ld.dateJalali,
              v.lineName,
              itemSummary
            ])
          ) {
            continue;
          }
          out.push({
            key: `${v.id}_${ld.archiveCode}_${ld.opCode}`,
            parentVoucher: v,
            archiveCode: ld.archiveCode,
            docNo: ld.docNo,
            subCode: ld.subCode || '',
            opCode: ld.opCode,
            opTitle: ld.opTitle,
            warehouseCode: ld.warehouseCode || v.warehouseCode || '12',
            warehouseName: ld.warehouseName || v.warehouseName || 'انبار تولید',
            dateJalali: ld.dateJalali || v.dateJalali,
            timeExact: ld.timeExact || v.timeExact,
            referenceText: ld.referenceText || v.referenceText || '',
            lineName: v.lineName,
            itemSummary,
            totalQty: Number(ld.totalQty || 0),
            amountRials: Number(ld.amountRials || 0)
          });
        }
      } else {
        out.push({
          key: v.id,
          parentVoucher: v,
          archiveCode: v.archiveCode,
          docNo: v.voucherNo,
          subCode: v.sayanSubCode || '',
          opCode: v.sayanOpCode || 'DELKAM',
          opTitle: v.sayanOpTitle || 'ثبت تولید دلکام',
          warehouseCode: v.warehouseCode || '12',
          warehouseName: v.warehouseName || PRODUCTION_FLOOR_WAREHOUSE_NAME,
          dateJalali: v.dateJalali,
          timeExact: v.timeExact,
          referenceText: v.referenceText || v.notes || '',
          lineName: v.lineName,
          itemSummary: v.itemName,
          totalQty: Number(v.totalNetWeightKg || 0),
          amountRials: Number(v.totalProductionCostRials || 0)
        });
      }
    }
    return out;
  }, [archiveViewMode, filteredVouchers, archiveOpFilter, archiveSearch]);

  useEffect(() => {
    setArchivePage(1);
  }, [archiveSearch, archiveGradeFilter, archiveLineFilter, archiveOpFilter, archiveSourceFilter, archiveViewMode]);

  const activeArchiveTotalCount =
    archiveViewMode === 'UNIFIED' ? filteredVouchers.length : flattenedRawProductionDocs.length;
  const archiveTotalPages = Math.max(1, Math.ceil(activeArchiveTotalCount / ARCHIVE_PAGE_SIZE));
  const safeArchivePage = Math.min(archivePage, archiveTotalPages);
  const pagedUnifiedVouchers = useMemo(() => {
    const start = (safeArchivePage - 1) * ARCHIVE_PAGE_SIZE;
    return filteredVouchers.slice(start, start + ARCHIVE_PAGE_SIZE);
  }, [filteredVouchers, safeArchivePage]);
  const pagedRawDocs = useMemo(() => {
    const start = (safeArchivePage - 1) * ARCHIVE_PAGE_SIZE;
    return flattenedRawProductionDocs.slice(start, start + ARCHIVE_PAGE_SIZE);
  }, [flattenedRawProductionDocs, safeArchivePage]);

  // -------------------------------------------------------------
  // TAB 5: COMPREHENSIVE BOM MANAGEMENT & COST ENGINE
  // -------------------------------------------------------------
  const finishedYarns = useMemo(() => erpState.items.filter(i => i.category === 'FINISHED_YARN'), [erpState.items]);
  const bomAssignableItems = useMemo(() => {
    const list = erpState.items.filter(i => i.category === 'FINISHED_YARN' || i.category === 'RAW_MATERIAL');
    return [...list].sort((a, b) => {
      if (a.category === b.category) return (a.code || '').localeCompare(b.code || '');
      return a.category === 'FINISHED_YARN' ? -1 : 1;
    });
  }, [erpState.items]);
  const allBoms = useMemo(() => erpState.boms || [], [erpState.boms]);

  const [bomSearch, setBomSearch] = useState<string>('');
  const deferredBomSearch = useDeferredValue(bomSearch);
  const [bomProductFilter, setBomProductFilter] = useState<string>('ALL');
  const [bomPage, setBomPage] = useState<number>(1);
  const BOM_PAGE_SIZE = 25;
  const [bomModalItemSearch, setBomModalItemSearch] = useState<string>('');
  const deferredBomModalItemSearch = useDeferredValue(bomModalItemSearch);
  const [showAddEditBomModal, setShowAddEditBomModal] = useState<boolean>(false);
  const [editingBom, setEditingBom] = useState<Partial<ErpBom> | null>(null);
  const [showSimulationModal, setShowSimulationModal] = useState<boolean>(false);
  const [simulationBom, setSimulationBom] = useState<ErpBom | null>(null);
  const [simulationBatchQtyKg, setSimulationBatchQtyKg] = useState<number>(5000);

  // O(1) item lookup map so BOM search, filter & table never do linear erpState.items.find() over 6,735+ items!
  const itemByIdMap = useMemo(() => {
    const map = new Map<string, ErpItem>();
    const list = erpState.items || [];
    for (let i = 0; i < list.length; i++) {
      const it = list[i];
      if (it?.id) map.set(it.id, it);
    }
    return map;
  }, [erpState.items]);

  const getBomAssignedItemsList = (bom: Partial<ErpBom>): ErpItem[] => {
    const ids = getBomFinishedItemIds(bom);
    const out: ErpItem[] = [];
    for (let i = 0; i < ids.length; i++) {
      const found = itemByIdMap.get(ids[i]);
      if (found) out.push(found);
    }
    return out;
  };

  // Pre-build normalized search haystack, assigned item list, and product filter options ONCE per (allBoms, itemByIdMap)
  const { bomSearchHaystackMap, bomAssignedIdsMap, bomAssignedItemsMap, bomFilterProductOptions } = useMemo(() => {
    const haystackMap = new Map<string, string>();
    const idsMap = new Map<string, string[]>();
    const itemsMap = new Map<string, ErpItem[]>();
    const usedItemIds = new Set<string>();

    for (let i = 0; i < allBoms.length; i++) {
      const b = allBoms[i];
      if (!b?.id) continue;
      const assignedIds = getBomFinishedItemIds(b);
      idsMap.set(b.id, assignedIds);
      const assignedItems: ErpItem[] = [];
      const parts: string[] = [
        b.code || '',
        b.title || '',
        b.finishedItemName || '',
        b.finishedItemCode || '',
        ...(b.finishedItemNames || []),
        ...(b.finishedItemCodes || [])
      ];
      for (let j = 0; j < assignedIds.length; j++) {
        const aid = assignedIds[j];
        usedItemIds.add(aid);
        const it = itemByIdMap.get(aid);
        if (it) {
          assignedItems.push(it);
          parts.push(it.code || '', it.name || '', it.yarnCount || '', it.colorName || '');
        }
      }
      itemsMap.set(b.id, assignedItems);
      haystackMap.set(b.id, normalizeFaSearch(parts.join(' ')));
    }

    const filterOptions: ErpItem[] = [];
    usedItemIds.forEach(id => {
      const it = itemByIdMap.get(id);
      if (it) filterOptions.push(it);
    });
    filterOptions.sort((a, b) => (a.code || '').localeCompare(b.code || ''));

    return {
      bomSearchHaystackMap: haystackMap,
      bomAssignedIdsMap: idsMap,
      bomAssignedItemsMap: itemsMap,
      bomFilterProductOptions: filterOptions
    };
  }, [allBoms, itemByIdMap]);

  // Reset BOM page whenever search or product filter changes
  useEffect(() => {
    setBomPage(1);
  }, [deferredBomSearch, bomProductFilter]);

  // Filtered BOMs list — pure O(BOMs) substring match on pre-normalized haystack (zero linear item scans!)
  const filteredBoms = useMemo(() => {
    const tokens = tokenizeFaSearch(deferredBomSearch);
    const filterByProduct = bomProductFilter !== 'ALL';
    if (tokens.length === 0 && !filterByProduct) return allBoms;
    const out: ErpBom[] = [];
    for (let i = 0; i < allBoms.length; i++) {
      const b = allBoms[i];
      if (!b?.id) continue;
      if (filterByProduct) {
        const ids = bomAssignedIdsMap.get(b.id) || [];
        if (!ids.includes(bomProductFilter)) continue;
      }
      if (tokens.length > 0) {
        const hay = bomSearchHaystackMap.get(b.id) || '';
        let ok = true;
        for (let t = 0; t < tokens.length; t++) {
          if (!hay.includes(tokens[t])) {
            ok = false;
            break;
          }
        }
        if (!ok) continue;
      }
      out.push(b);
    }
    return out;
  }, [allBoms, bomSearchHaystackMap, bomAssignedIdsMap, deferredBomSearch, bomProductFilter]);

  const totalBomPages = Math.max(1, Math.ceil(filteredBoms.length / BOM_PAGE_SIZE));
  const safeBomPage = Math.min(bomPage, totalBomPages);
  const paginatedBoms = useMemo(() => {
    const start = (safeBomPage - 1) * BOM_PAGE_SIZE;
    return filteredBoms.slice(start, start + BOM_PAGE_SIZE);
  }, [filteredBoms, safeBomPage]);

  // Lazy per-BOM cost evaluation cache: invalidated ONLY when BOMs/items/WACC change — NEVER on bomSearch keystrokes!
  const bomEvalCache = useMemo(
    () => new Map<string, ReturnType<typeof evaluateBomCostAndConsumption>>(),
    [allBoms, erpState.items, itemWaccMap]
  );

  // Pre-filtered modal items for assigning BOM to finished products (uses WeakMap haystack + deferred query)
  const bomModalVisibleItems = useMemo(() => {
    if (!showAddEditBomModal) return [];
    const tokens = tokenizeFaSearch(deferredBomModalItemSearch);
    if (tokens.length === 0) return bomAssignableItems;
    const hayMap = getOrBuildPrdItemsHaystack(erpState.items || []);
    const out: ErpItem[] = [];
    for (let i = 0; i < bomAssignableItems.length; i++) {
      const itm = bomAssignableItems[i];
      const hay = hayMap.get(itm.id) || normalizeFaSearch(`${itm.code || ''} ${itm.name || ''} ${itm.yarnCount || ''} ${itm.colorName || ''} ${itm.groupName || ''}`);
      let ok = true;
      for (let t = 0; t < tokens.length; t++) {
        if (!hay.includes(tokens[t])) {
          ok = false;
          break;
        }
      }
      if (ok) out.push(itm);
    }
    return out;
  }, [showAddEditBomModal, deferredBomModalItemSearch, bomAssignableItems, erpState.items]);

  // All defined items that can be used as BOM components (prioritizing RAW_MATERIAL and PACKAGING first)
  const bomComponentCandidateItems = useMemo(() => {
    const list = [...(erpState.items || [])];
    const orderRank = (cat?: string) => {
      if (cat === 'RAW_MATERIAL') return 1;
      if (cat === 'PACKAGING') return 2;
      if (cat === 'WASTE') return 3;
      return 4;
    };
    return list.sort((a, b) => {
      const rA = orderRank(a.category);
      const rB = orderRank(b.category);
      if (rA !== rB) return rA - rB;
      return (a.code || '').localeCompare(b.code || '');
    });
  }, [erpState.items]);

  const handleOpenAddBom = () => {
    const preselectedIds = bomProductFilter !== 'ALL' ? [bomProductFilter] : [];
    const primaryProduct = preselectedIds.length > 0 ? erpState.items.find(i => i.id === preselectedIds[0]) : undefined;

    // Try to pre-populate default components from actual defined items in the system if available
    const rawCandidate = bomComponentCandidateItems.find(i => i.category === 'RAW_MATERIAL');
    const packCandidate = bomComponentCandidateItems.find(i => i.category === 'PACKAGING');

    const defaultComponents: ErpBomComponent[] = [];
    if (rawCandidate) {
      const wacc = itemWaccMap.get(rawCandidate.id)?.waccUnitCostRials ?? Number(rawCandidate.unitCost || 0);
      defaultComponents.push({
        id: `cmp_${Date.now()}_1`,
        itemId: rawCandidate.id,
        itemCode: rawCandidate.code,
        itemName: rawCandidate.name,
        category: 'RAW_MATERIAL',
        consumptionBasis: 'PERCENT_OF_NET',
        consumptionPercent: 98.5,
        qtyPerKgOutput: 0.985,
        unit: rawCandidate.unit || 'کیلوگرم',
        unitCostRials: wacc,
        wastePercent: 2.5,
        totalCostRials: Math.round(0.985 * 1.025 * wacc)
      });
    }
    if (packCandidate) {
      const wacc = itemWaccMap.get(packCandidate.id)?.waccUnitCostRials ?? Number(packCandidate.unitCost || 0);
      defaultComponents.push({
        id: `cmp_${Date.now()}_2`,
        itemId: packCandidate.id,
        itemCode: packCandidate.code,
        itemName: packCandidate.name,
        category: 'PACKAGING',
        consumptionBasis: 'PER_CARTON',
        qtyPerKgOutput: 1,
        unit: packCandidate.unit || 'عدد',
        unitCostRials: wacc,
        wastePercent: 0,
        totalCostRials: Math.round((1 / 23.5) * wacc)
      });
    }

    const newBom: Partial<ErpBom> = {
      code: `BOM-${String(allBoms.length + 1).padStart(3, '0')}`,
      title: primaryProduct ? `فرمول استاندارد تولید ${primaryProduct.name}` : 'فرمول ساخت نخ تکسچره',
      finishedItemId: primaryProduct?.id || '',
      finishedItemCode: primaryProduct?.code || '',
      finishedItemName: primaryProduct?.name || '',
      finishedItemIds: preselectedIds,
      finishedItemCodes: primaryProduct ? [primaryProduct.code] : [],
      finishedItemNames: primaryProduct ? [primaryProduct.name] : [],
      defaultConesPerCarton: primaryProduct?.defaultConesPerCarton ?? 6,
      cartonWeightGrams: primaryProduct?.cartonWeightGrams ?? 1450,
      coneWeightGrams: primaryProduct?.coneWeightGrams ?? 110,
      isTareLocked: Boolean(primaryProduct?.isTareLocked),
      version: 'V1.0',
      wastePercent: 2.5,
      directLaborPerKg: 155000,
      factoryOverheadPerKg: 185000,
      status: 'ACTIVE',
      components: defaultComponents
    };
    setBomModalItemSearch('');
    setEditingBom(newBom);
    setShowAddEditBomModal(true);
  };

  const handleOpenEditBom = (bom: ErpBom) => {
    const assignedIds = getBomFinishedItemIds(bom);
    const primaryItem = assignedIds.length > 0 ? erpState.items.find(i => i.id === assignedIds[0]) : undefined;
    const cloned: Partial<ErpBom> = JSON.parse(JSON.stringify(bom));
    cloned.finishedItemIds = assignedIds;
    cloned.defaultConesPerCarton = bom.defaultConesPerCarton ?? primaryItem?.defaultConesPerCarton ?? 6;
    cloned.cartonWeightGrams = bom.cartonWeightGrams ?? primaryItem?.cartonWeightGrams ?? 1450;
    cloned.coneWeightGrams = bom.coneWeightGrams ?? primaryItem?.coneWeightGrams ?? 110;
    cloned.isTareLocked = bom.isTareLocked !== undefined ? Boolean(bom.isTareLocked) : Boolean(primaryItem?.isTareLocked);
    // Resolve any component that wasn't yet linked by itemId to a defined item & refresh live WACC if unitCostRials is 0
    cloned.components = (cloned.components || []).map(comp => {
      const matched = resolveComponentDefinedItem(comp, erpState.items || []);
      const waccInfo = matched ? itemWaccMap.get(matched.id) : undefined;
      const effectiveCost =
        waccInfo && waccInfo.waccUnitCostRials > 0
          ? waccInfo.waccUnitCostRials
          : Number(comp.unitCostRials || matched?.unitCost || 0);
      return {
        ...comp,
        itemId: matched?.id || comp.itemId,
        itemCode: matched?.code || comp.itemCode,
        itemName: matched?.name || comp.itemName,
        unit: matched?.unit || comp.unit || 'کیلوگرم',
        consumptionBasis: comp.consumptionBasis || 'PER_KG_NET',
        consumptionPercent:
          comp.consumptionBasis === 'PERCENT_OF_NET'
            ? comp.consumptionPercent ?? Number(((comp.qtyPerKgOutput || 0) * 100).toFixed(2))
            : comp.consumptionPercent,
        unitCostRials: effectiveCost
      };
    });
    setBomModalItemSearch('');
    setEditingBom(cloned);
    setShowAddEditBomModal(true);
  };

  const handleDuplicateBom = async (sourceBom: ErpBom) => {
    const assignedIds = getBomFinishedItemIds(sourceBom);
    const newBom: ErpBom = {
      ...sourceBom,
      id: `bom_${Date.now()}`,
      code: `${sourceBom.code || 'BOM'}-V2`,
      title: `${sourceBom.title || sourceBom.finishedItemName} (نسخه کپی)`,
      finishedItemIds: assignedIds,
      version: 'V2.0',
      createdAt: Date.now(),
      updatedAt: Date.now()
    };
    const nextBoms = [...allBoms, newBom];
    await persistErpState({ ...erpState, boms: nextBoms }, 'نسخه جدید فرمول ساخت با موفقیت ایجاد گردید');
  };

  const handleToggleBomTareLock = async (bom: ErpBom) => {
    const nextLock = !bom.isTareLocked;
    const nextBoms = allBoms.map(b =>
      b.id === bom.id
        ? {
            ...b,
            isTareLocked: nextLock,
            defaultConesPerCarton: b.defaultConesPerCarton ?? 6,
            cartonWeightGrams: b.cartonWeightGrams ?? 1450,
            coneWeightGrams: b.coneWeightGrams ?? 110,
            updatedAt: Date.now()
          }
        : b
    );
    await persistErpState(
      { ...erpState, boms: nextBoms },
      nextLock
        ? `وزن دوک و کارتن فرمول «${bom.title || bom.code}» قفل شد`
        : `قفل وزن دوک و کارتن فرمول «${bom.title || bom.code}» باز شد`
    );
  };

  const handleDeleteBom = async (bomId: string) => {
    if (!confirm('آیا از حذف این فرمول ساخت اطمینان دارید؟')) return;
    const nextBoms = allBoms.filter(b => b.id !== bomId);
    await persistErpState({ ...erpState, boms: nextBoms }, 'فرمول ساخت با موفقیت حذف گردید');
  };

  const handleAddComponentToEditingBom = () => {
    if (!editingBom) return;
    const firstDefined = bomComponentCandidateItems[0];
    const wacc = firstDefined ? itemWaccMap.get(firstDefined.id)?.waccUnitCostRials ?? Number(firstDefined.unitCost || 0) : 0;
    const defaultCategory: ErpBomComponent['category'] =
      firstDefined?.category === 'PACKAGING'
        ? 'PACKAGING'
        : 'RAW_MATERIAL';
    const defaultBasis: ErpBomConsumptionBasis =
      firstDefined?.category === 'PACKAGING' ? 'PER_CARTON' : 'PER_KG_NET';

    const newComp: ErpBomComponent = {
      id: `cmp_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      itemId: firstDefined?.id || '',
      itemCode: firstDefined?.code || '',
      itemName: firstDefined?.name || '',
      category: defaultCategory,
      consumptionBasis: defaultBasis,
      consumptionPercent: undefined,
      qtyPerKgOutput: 1,
      unit: firstDefined?.unit || 'کیلوگرم',
      unitCostRials: wacc,
      wastePercent: 0,
      totalCostRials: wacc
    };
    setEditingBom({
      ...editingBom,
      components: [...(editingBom.components || []), newComp]
    });
  };

  const handleSelectDefinedItemForComponent = (idx: number, selectedItemIdForComp: string) => {
    if (!editingBom || !editingBom.components) return;
    const matched = (erpState.items || []).find(i => i.id === selectedItemIdForComp);
    if (!matched) {
      handleUpdateComponentInEditingBom(idx, { itemId: '', itemCode: '' });
      return;
    }
    const waccInfo = itemWaccMap.get(matched.id);
    const liveWacc = waccInfo ? waccInfo.waccUnitCostRials : Number(matched.unitCost || 0);
    const mappedCat: ErpBomComponent['category'] =
      matched.category === 'PACKAGING'
        ? 'PACKAGING'
        : matched.category === 'RAW_MATERIAL'
        ? 'RAW_MATERIAL'
        : 'AUXILIARY';
    const currentComp = editingBom.components[idx];
    const suggestedBasis: ErpBomConsumptionBasis =
      currentComp?.consumptionBasis ||
      (matched.category === 'PACKAGING'
        ? matched.name.includes('دوک')
          ? 'PER_CONE'
          : 'PER_CARTON'
        : 'PER_KG_NET');

    handleUpdateComponentInEditingBom(idx, {
      itemId: matched.id,
      itemCode: matched.code,
      itemName: matched.name,
      unit: matched.unit || 'کیلوگرم',
      category: mappedCat,
      consumptionBasis: suggestedBasis,
      unitCostRials: liveWacc
    });
  };

  const handleSyncEditingBomWithWarehouseWacc = () => {
    if (!editingBom || !editingBom.components) return;
    const nextComps = editingBom.components.map(comp => {
      const matched = resolveComponentDefinedItem(comp, erpState.items || []);
      if (!matched) return comp;
      const waccInfo = itemWaccMap.get(matched.id);
      const liveWacc = waccInfo ? waccInfo.waccUnitCostRials : Number(matched.unitCost || 0);
      return {
        ...comp,
        itemId: matched.id,
        itemCode: matched.code,
        itemName: matched.name,
        unit: matched.unit || comp.unit,
        unitCostRials: liveWacc
      };
    });
    setEditingBom({ ...editingBom, components: nextComps });
    showToast?.('success', 'نرخ تمامی اجزای فرمول از میانگین موزون لحظه‌ای انبار (WACC) بروزرسانی شد');
  };

  const handleUpdateComponentInEditingBom = (idx: number, updates: Partial<ErpBomComponent>) => {
    if (!editingBom || !editingBom.components) return;
    const nextComps = [...editingBom.components];
    const target = { ...nextComps[idx], ...updates };
    const basis: ErpBomConsumptionBasis = target.consumptionBasis || 'PER_KG_NET';
    if (basis === 'PERCENT_OF_NET') {
      const pct = Number(target.consumptionPercent ?? (target.qtyPerKgOutput || 0) * 100);
      target.consumptionPercent = pct;
      target.qtyPerKgOutput = Number((pct / 100).toFixed(6));
    }
    const wasteFactor = 1 + Math.max(0, Number(target.wastePercent || 0)) / 100;
    const conesPerCarton = Math.max(1, Number(editingBom.defaultConesPerCarton ?? 6));
    const stdCartonNetKg = 23.5;
    let effectiveQtyPerKg = Number(target.qtyPerKgOutput || 0) * wasteFactor;
    if (basis === 'PERCENT_OF_NET') {
      effectiveQtyPerKg = (Number(target.consumptionPercent || 0) / 100) * wasteFactor;
    } else if (basis === 'PER_CARTON') {
      effectiveQtyPerKg = (Number(target.qtyPerKgOutput || 0) * wasteFactor) / stdCartonNetKg;
    } else if (basis === 'PER_CONE') {
      effectiveQtyPerKg = (Number(target.qtyPerKgOutput || 0) * conesPerCarton * wasteFactor) / stdCartonNetKg;
    }
    const unitCost = Number(target.unitCostRials || 0);
    target.totalCostRials = Math.round(effectiveQtyPerKg * unitCost);
    nextComps[idx] = target;
    setEditingBom({ ...editingBom, components: nextComps });
  };

  const handleRemoveComponentFromEditingBom = (idx: number) => {
    if (!editingBom || !editingBom.components) return;
    const nextComps = editingBom.components.filter((_, i) => i !== idx);
    setEditingBom({ ...editingBom, components: nextComps });
  };

  const handleSaveBom = async () => {
    if (!editingBom?.title?.trim() || !editingBom?.code?.trim()) {
      showToast?.('error', 'لطفاً کد و عنوان فرمول ساخت (BOM) را وارد نمایید');
      return;
    }
    const comps = (editingBom.components || []).filter(c => (c.itemName || '').trim() || c.itemId);
    if (comps.length === 0) {
      showToast?.('error', 'لطفاً حداقل یک کالای مصرفی از کالاهای تعریف‌شده سیستم به فرمول اضافه نمایید');
      return;
    }
    const evalResult = evaluateBomCostAndConsumption({
      bom: editingBom,
      items: erpState.items || [],
      waccMap: itemWaccMap,
      batchNetWeightKg: 23.5,
      batchCartonsCount: 1,
      batchConesCount: Math.max(1, Number(editingBom.defaultConesPerCarton ?? 6))
    });
    const totalMaterialsCost = evalResult.rawMaterialsCostPerKgRials;
    const labor = evalResult.directLaborPerKgRials;
    const overhead = evalResult.factoryOverheadPerKgRials;
    const totalCostPerKg = evalResult.cogmPerKgRials;

    // Normalize components with their evaluated totalCostRials per 1 kg output
    const normalizedComps: ErpBomComponent[] = comps.map((c, idx) => {
      const lineEval = evalResult.components[idx];
      return {
        ...c,
        itemId: lineEval?.itemId || c.itemId,
        itemCode: lineEval?.itemCode || c.itemCode,
        itemName: lineEval?.itemName || c.itemName,
        unit: lineEval?.unit || c.unit,
        unitCostRials: lineEval?.waccUnitCostRials ?? c.unitCostRials,
        totalCostRials: lineEval?.costPerKgOutputRials ?? c.totalCostRials
      };
    });

    const selectedIds = Array.from(new Set(getBomFinishedItemIds(editingBom)));
    const selectedProducts = selectedIds
      .map(id => erpState.items.find(i => i.id === id))
      .filter((x): x is ErpItem => Boolean(x));
    const primaryProduct = selectedProducts[0];

    const savedBom: ErpBom = {
      id: editingBom.id || `bom_${Date.now()}`,
      code: editingBom.code.trim(),
      title: editingBom.title.trim(),
      finishedItemId: selectedIds[0] || '',
      finishedItemCode: primaryProduct?.code || editingBom.finishedItemCode || '',
      finishedItemName:
        selectedProducts.length > 0
          ? selectedProducts.map(p => p.name).join('، ')
          : editingBom.finishedItemName?.trim() || 'فرمول عمومی تولید',
      finishedItemIds: selectedIds,
      finishedItemCodes: selectedProducts.map(p => p.code),
      finishedItemNames: selectedProducts.map(p => p.name),
      defaultConesPerCarton: Math.max(1, Number(editingBom.defaultConesPerCarton ?? 6)),
      cartonWeightGrams: Math.max(0, Number(editingBom.cartonWeightGrams ?? 1450)),
      coneWeightGrams: Math.max(0, Number(editingBom.coneWeightGrams ?? 110)),
      isTareLocked: Boolean(editingBom.isTareLocked),
      version: editingBom.version || 'V1.0',
      wastePercent: Number(editingBom.wastePercent || 0),
      directLaborPerKg: labor,
      factoryOverheadPerKg: overhead,
      components: normalizedComps,
      totalRawMaterialsCostPerKg: totalMaterialsCost,
      totalCostPerKg: totalCostPerKg,
      status: (editingBom.status as any) || 'ACTIVE',
      updatedAt: Date.now(),
      createdAt: editingBom.createdAt || Date.now(),
      createdBy: currentUser?.fullName || 'مدیر فنی',
      notes: editingBom.notes || ''
    };

    const exists = allBoms.some(b => b.id === savedBom.id);
    const nextBoms = exists
      ? allBoms.map(b => (b.id === savedBom.id ? savedBom : b))
      : [...allBoms, savedBom];

    // Also update the base unitCost of assigned finished products if their unitCost was not yet set or to reflect BOM COGM
    const assignedSet = new Set(selectedIds);
    const nextItems = (erpState.items || []).map(itm => {
      if (assignedSet.has(itm.id) && totalCostPerKg > 0) {
        return { ...itm, unitCost: totalCostPerKg };
      }
      return itm;
    });

    await persistErpState(
      { ...erpState, boms: nextBoms, items: nextItems },
      `فرمول ساخت (${savedBom.code}) با بهای تمام‌شده میانگین موزون ${totalCostPerKg.toLocaleString()} ریال/کیلو ذخیره شد`
    );
    setShowAddEditBomModal(false);
    setEditingBom(null);
  };

  // Offline Thermal & Document Print Helper (hidden iframe - avoids window.open popup blockers & preserves Tailwind + SVG)
  const handlePrintElement = (id: string, isThermalLabel = false) => {
    const el = document.getElementById(id);
    if (!el) return;

    const existingFrame = document.getElementById('erp-hidden-print-frame') as HTMLIFrameElement | null;
    if (existingFrame) existingFrame.remove();

    const iframe = document.createElement('iframe');
    iframe.id = 'erp-hidden-print-frame';
    iframe.className = 'fixed -top-[9999px] -left-[9999px] w-0 h-0 opacity-0 pointer-events-none';
    document.body.appendChild(iframe);

    const doc = iframe.contentWindow?.document;
    if (!doc) return;

    const headStyles = Array.from(document.querySelectorAll('style, link[rel="stylesheet"]'))
      .map(node => node.outerHTML)
      .join('\n');

    const pageRule = isThermalLabel
      ? `@page { size: ${labelTemplate.labelWidthMm || 100}mm ${labelTemplate.labelHeightMm || 70}mm; margin: 2mm; }`
      : `@page { size: auto; margin: 10mm; }`;

    doc.open();
    doc.write(`
      <!doctype html>
      <html dir="rtl" lang="fa">
        <head>
          <meta charset="utf-8" />
          <title>چاپ صنعتی کارخانه</title>
          ${headStyles}
          <style>
            ${pageRule}
            html, body {
              background: #ffffff !important;
              color: #0f172a !important;
              font-family: Tahoma, 'Vazirmatn', sans-serif !important;
              margin: 0 !important;
              padding: ${isThermalLabel ? '0' : '8px'} !important;
              -webkit-print-color-adjust: exact !important;
              print-color-adjust: exact !important;
            }
            .label-card {
              break-inside: avoid;
              page-break-inside: avoid;
              ${isThermalLabel ? `width: 100%; box-sizing: border-box; margin-bottom: 4mm;` : 'margin-bottom: 12px;'}
            }
            ${isThermalLabel ? `.label-card:not(:last-child) { page-break-after: always; break-after: page; }` : ''}
          </style>
        </head>
        <body>${el.innerHTML}</body>
      </html>
    `);
    doc.close();

    setTimeout(() => {
      try {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
      } catch {
        window.print();
      }
      setTimeout(() => {
        iframe.remove();
      }, 1500);
    }, 300);
  };

  return (
    <div className="h-full flex flex-col min-h-0 bg-transparent overflow-hidden">
      {/* --------------------------------------------------------------------------------- */}
      {/* 0. SUBVIEW: PRD_HAMBAFT (مدیریت و رهگیری زنجیره‌ای همبافت‌ها) */}
      {/* --------------------------------------------------------------------------------- */}
      {activeSubView === 'prd_hambaft' && (
        <ProductionHambaftManagerView
          erpState={erpState}
          persistErpState={persistErpState}
          currentUser={currentUser}
          showToast={showToast}
          openSubViewTab={openSubViewTab}
          onSelectForWeighing={(lot: ErpHambaftLot) => {
            setSelectedHambaftId(lot.id);
            setLotNumber(lot.code);
            if (lot.lineId) setSelectedLineId(lot.lineId);
            if (lot.itemId) setSelectedItemId(lot.itemId);
            if (lot.grade) setGrade(lot.grade);
            openSubViewTab?.('prd_line_perf');
            showToast?.('success', `همبافت ${lot.code} برای توزین و چاپ لیبل انتخاب شد.`);
          }}
          onOpenKardexForHambaft={onOpenKardexForHambaft}
        />
      )}

      {/* --------------------------------------------------------------------------------- */}
      {/* 1. SUBVIEW: PRD_LINES (تعریف خطوط تولید) */}
      {/* --------------------------------------------------------------------------------- */}
      {activeSubView === 'prd_lines' && (
        <div className="flex-1 min-h-0 block p-3 sm:p-4 pb-24 lg:pb-10 space-y-4 overflow-y-auto overflow-x-hidden overscroll-y-contain custom-scrollbar touch-pan-y">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white dark:bg-slate-900 p-4 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm">
            <div>
              <h2 className="text-sm font-black text-slate-800 dark:text-slate-100 flex items-center gap-2">
                <Factory className="w-5 h-5 text-orange-600" />
                تعریف خطوط تولید و ماشین‌آلات کارخانه
              </h2>
              <p className="text-xs text-slate-500 mt-1">مدیریت خطوط فعال، کدینگ ماشین‌آلات، سرپرست شیفت و همگام‌سازی زنده خطوط تولید سایان</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {canSyncSayan && onSyncSayanProduction && (
                <button
                  type="button"
                  onClick={() => onSyncSayanProduction({ mode: 'full', resetBeforeSync: true, enableLiveSync: true })}
                  disabled={syncingSayanProduction}
                  title="پاکسازی کش قبلی تولید و بارگذاری کاملاً خام و مجدد خطوط و اسناد از سایان"
                  className="min-h-[42px] px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-black flex items-center gap-2 shadow-sm transition-colors cursor-pointer disabled:opacity-60"
                >
                  <RefreshCw size={15} className={syncingSayanProduction ? 'animate-spin' : ''} />
                  <span>{syncingSayanProduction ? 'در حال پاکسازی کش و کانورت از سایان...' : 'کانورت خام خطوط و تولید از سایان'}</span>
                </button>
              )}
              <button
                onClick={() => {
                  setLineForm({ code: `PL-0${lines.length + 1}`, name: '', machineType: '', supervisorName: currentUser?.fullName || '', isActive: true, notes: '' });
                  setShowAddLineModal(true);
                }}
                className="min-h-[42px] px-4 py-2 bg-orange-600 hover:bg-orange-700 text-white rounded-xl text-xs font-black flex items-center gap-2 shadow-sm transition-colors cursor-pointer"
              >
                <Plus size={16} />
                تعریف خط تولید جدید
              </button>
            </div>
          </div>

          {lines.length === 0 ? (
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-dashed border-slate-300 dark:border-slate-800 p-10 text-center space-y-3">
              <div className="w-14 h-14 rounded-2xl bg-orange-50 dark:bg-orange-950/40 text-orange-600 border border-orange-200 dark:border-orange-800 flex items-center justify-center mx-auto">
                <Factory size={28} />
              </div>
              <h3 className="font-black text-sm text-slate-800 dark:text-slate-100">
                هیچ خط تولیدی برای این شرکت تعریف نشده است
              </h3>
              <p className="text-xs text-slate-500 max-w-md mx-auto leading-relaxed">
                دیتابیس در وضعیت کاملاً خام قرار دارد. جهت شروع عملیات ثبت توزین و رهگیری کارتن‌ها، اولین خط تولید کارخانه را اضافه فرمایید.
              </p>
              <button
                onClick={() => {
                  setLineForm({ code: 'PL-01', name: '', machineType: '', supervisorName: currentUser?.fullName || '', isActive: true, notes: '' });
                  setShowAddLineModal(true);
                }}
                className="px-5 py-2.5 bg-orange-600 hover:bg-orange-700 text-white rounded-xl text-xs font-black inline-flex items-center gap-1.5 shadow-sm transition-colors cursor-pointer"
              >
                <Plus size={15} />
                <span>تعریف اولین خط تولید</span>
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
              {lines.map(line => {
                const lineVouchers = (erpState.productionVouchers || []).filter(
                  (v: any) =>
                    v.lineId === line.id ||
                    v.productionLineId === line.id ||
                    (line.name && (v.lineName === line.name || v.productionLineName === line.name))
                );
                const computedRawDocsCount = lineVouchers.reduce(
                  (acc: number, v: any) =>
                    acc +
                    (Array.isArray(v.sayanLinkedDocs) && v.sayanLinkedDocs.length > 0
                      ? v.sayanLinkedDocs.length
                      : Array.isArray(v.sayanSourceDocs) && v.sayanSourceDocs.length > 0
                      ? v.sayanSourceDocs.length
                      : 1),
                  0
                );
                const lineRawDocsCount = computedRawDocsCount > 0 ? computedRawDocsCount : Number(line.sayanDocCount || 0);
                const computedProducedKg =
                  Math.round(
                    lineVouchers.reduce((acc: number, v: any) => acc + (Number(v.totalNetWeightKg ?? v.producedNetWeightKg) || 0), 0) * 10
                  ) / 10;
                const lineProducedKg = computedProducedKg > 0 ? computedProducedKg : Number(line.sayanProducedKg || 0);
                const isSayanLine = Boolean(line.sayanOrigin || String(line.id || '').startsWith('pl_sayan_'));
                return (
                <div key={line.id} className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 shadow-sm flex flex-col justify-between">
                  <div>
                    <div className="flex items-center justify-between mb-2">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-mono text-xs font-black px-2 py-0.5 rounded bg-orange-50 dark:bg-orange-950/40 text-orange-600 border border-orange-200 dark:border-orange-800">
                          {line.code}
                        </span>
                        <span
                          className="font-mono text-[10px] font-black px-1.5 py-0.5 rounded bg-indigo-50 dark:bg-indigo-950/40 text-indigo-600 border border-indigo-200 dark:border-indigo-800"
                          title="پیشوند کد ارجاع کارتن‌های این خط"
                        >
                          کد: {deriveLineReferencePrefix(line.name, line.code, line.referencePrefix)}
                        </span>
                        {isSayanLine && (
                          <span
                            className="text-[10px] font-black px-1.5 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800"
                            title={line.sayanSourceTable ? `منبع سایان: ${line.sayanSourceTable}` : 'سایان'}
                          >
                            {line.sayanSourceTable ? `سایان (${line.sayanSourceTable})` : 'سایان'}
                          </span>
                        )}
                      </div>
                      <span className={`text-[10px] font-black px-2 py-0.5 rounded-full ${line.isActive ? 'bg-emerald-50 text-emerald-600' : 'bg-rose-50 text-rose-600'}`}>
                        {line.isActive ? 'فعال در خط' : 'غیرفعال'}
                      </span>
                    </div>
                    <h3 className="font-black text-sm text-slate-800 dark:text-slate-100 mb-1.5">{line.name}</h3>
                    <div className="grid grid-cols-2 gap-1.5 mb-2.5 text-[11px]">
                      <div className="rounded-lg bg-slate-50 dark:bg-slate-800/70 px-2 py-1.5 border border-slate-100 dark:border-slate-800">
                        <div className="text-slate-400 text-[10px]">اسناد تولید</div>
                        <div className="font-mono font-black text-slate-800 dark:text-slate-100">
                          {lineRawDocsCount.toLocaleString('fa-IR')} سند
                        </div>
                      </div>
                      <div className="rounded-lg bg-emerald-50/60 dark:bg-emerald-950/20 px-2 py-1.5 border border-emerald-100 dark:border-emerald-900/40">
                        <div className="text-slate-400 text-[10px]">جمع تولید (Kg)</div>
                        <div className="font-mono font-black text-emerald-700 dark:text-emerald-300" dir="ltr">
                          {lineProducedKg.toLocaleString('fa-IR')}
                        </div>
                      </div>
                    </div>
                    <div className="text-xs text-slate-500 space-y-1 mb-3">
                      {(line.basisMode || line.basisControl) && (
                        <div className="flex flex-wrap gap-2 text-[11px]">
                          {line.basisMode && (
                            <span>مبنا: <span className="font-bold text-slate-700 dark:text-slate-300">{line.basisMode}</span></span>
                          )}
                          {line.basisControl && (
                            <span>کنترل مبنا: <span className="font-bold text-slate-700 dark:text-slate-300">{line.basisControl}</span></span>
                          )}
                        </div>
                      )}
                      {line.machineType && (
                        <div>عملیات / تکنولوژی: <span className="font-bold text-slate-700 dark:text-slate-300">{line.machineType}</span></div>
                      )}
                      {line.supervisorName && (
                        <div>سرپرست: <span className="font-bold text-slate-700 dark:text-slate-300">{line.supervisorName}</span></div>
                      )}
                      {line.notes && <div className="text-[11px] text-slate-400 leading-relaxed">{line.notes}</div>}
                    </div>
                  </div>
                  <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                    <button
                      onClick={() => {
                        setLineForm(line);
                        setShowAddLineModal(true);
                      }}
                      className="p-1.5 rounded-lg text-slate-500 hover:text-blue-600 hover:bg-blue-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                      title="ویرایش"
                    >
                      <Edit2 size={15} />
                    </button>
                    <button
                      onClick={() => handleDeleteLine(line.id)}
                      className="p-1.5 rounded-lg text-slate-500 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                      title="حذف"
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* --------------------------------------------------------------------------------- */}
      {/* 2. SUBVIEW: PRD_ITEMS (نمای درختی سلسله‌مراتبی کالاها و گروه‌ها + فعال/غیرفعال + قفل وزن) */}
      {/* --------------------------------------------------------------------------------- */}
      {activeSubView === 'prd_items' && (() => {
        const currentPath = getGroupPath(selectedGroupId);
        const currentSelectedGroup = selectedGroupId ? groupByIdMap.get(selectedGroupId) || null : null;

        const renderTreeBranch = (parentId: string | null, depth: number): React.ReactNode => {
          const branchGroups = groupTreeIndex.childrenByParent.get(parentId) || [];
          if (branchGroups.length === 0) return null;

          return (
            <div className={depth > 0 ? 'mr-3 pr-2 border-r border-slate-200 dark:border-slate-700 space-y-1 mt-1' : 'space-y-1'}>
              {branchGroups.map(g => {
                const children = groupTreeIndex.childrenByParent.get(g.id) || [];
                const hasChildren = children.length > 0;
                const isExpanded = Boolean(expandedGroupIds[g.id]);
                const isSelected = selectedGroupId === g.id;
                const totalBranchItems = groupTreeIndex.subtreeItemCountByGroup.get(g.id) || 0;

                return (
                  <div key={g.id}>
                    <div
                      className={`group flex items-center justify-between gap-1 px-2 py-1.5 rounded-xl text-xs cursor-pointer transition-colors ${
                        isSelected
                          ? 'bg-orange-50 dark:bg-orange-950/50 text-orange-700 dark:text-orange-300 border border-orange-200 dark:border-orange-800 font-black'
                          : 'hover:bg-slate-100 dark:hover:bg-slate-800/70 text-slate-700 dark:text-slate-300 font-bold'
                      }`}
                    >
                      <div
                        className="flex items-center gap-1.5 flex-1 min-w-0"
                        onClick={() => {
                          setSelectedGroupId(g.id);
                          setExpandedGroupIds(prev => ({ ...prev, [g.id]: true }));
                        }}
                      >
                        <button
                          type="button"
                          onClick={e => {
                            e.stopPropagation();
                            toggleGroupExpand(g.id);
                          }}
                          className={`p-0.5 rounded hover:bg-slate-200/70 dark:hover:bg-slate-700 ${hasChildren ? 'opacity-100' : 'opacity-20'}`}
                          title={isExpanded ? 'بستن شاخه' : 'باز کردن زیرگروه‌ها'}
                        >
                          {isExpanded ? <ChevronDown size={13} /> : <ChevronLeft size={13} />}
                        </button>
                        {isExpanded || isSelected ? (
                          <FolderOpen size={15} className={isSelected ? 'text-orange-600 shrink-0' : 'text-amber-500 shrink-0'} />
                        ) : (
                          <Folder size={15} className="text-amber-500 shrink-0" />
                        )}
                        <span className="truncate">{g.name}</span>
                        <span className="text-[10px] font-mono text-slate-400 shrink-0">({totalBranchItems})</span>
                      </div>
                      <div className="flex items-center gap-0.5 shrink-0">
                        <button
                          type="button"
                          onClick={e => {
                            e.stopPropagation();
                            openCreateGroupAt(g.id);
                          }}
                          className="p-1 rounded hover:bg-orange-100 dark:hover:bg-orange-900/40 text-orange-600"
                          title="افزودن زیرگروه در این شاخه"
                        >
                          <FolderPlus size={13} />
                        </button>
                        <button
                          type="button"
                          onClick={e => {
                            e.stopPropagation();
                            setGroupForm(g);
                            setShowAddGroupModal(true);
                          }}
                          className="p-1 rounded hover:bg-blue-100 dark:hover:bg-blue-900/40 text-slate-400 hover:text-blue-600"
                          title="ویرایش گروه"
                        >
                          <Edit2 size={12} />
                        </button>
                      </div>
                    </div>
                    {isExpanded && hasChildren && renderTreeBranch(g.id, depth + 1)}
                  </div>
                );
              })}
            </div>
          );
        };

        return (
          <div className="flex-1 min-h-0 block p-3 sm:p-4 pb-24 lg:pb-10 space-y-4 overflow-y-auto overflow-x-hidden overscroll-y-contain custom-scrollbar touch-pan-y">
            {/* Top Header */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white dark:bg-slate-900 p-4 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm">
              <div>
                <h2 className="text-sm font-black text-slate-800 dark:text-slate-100 flex items-center gap-2">
                  <Layers className="w-5 h-5 text-orange-600" />
                  تعریف درختی کالاها، زیرگروه‌ها و وضعیت فعال/غیرفعال
                </h2>
                <p className="text-xs text-slate-500 mt-1">
                  تعریف سلسله‌مراتبی کالاها بدون اجبار به تعیین درجه (تعیین درجه هنگام تولید و لیبل، و تنظیم وزن دوک و کارتن در فرمول تولید BOM)
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => openCreateGroupAt(selectedGroupId)}
                  className="px-3 py-2 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 rounded-xl text-xs font-black flex items-center gap-1.5 border border-slate-200 dark:border-slate-700 transition-colors cursor-pointer"
                >
                  <FolderPlus size={15} className="text-amber-600" />
                  <span>{selectedGroupId ? 'افزودن زیرگروه همینجا' : 'تعریف گروه اصلی'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => openCreateItemAt(selectedGroupId)}
                  className="px-3.5 py-2 bg-orange-600 hover:bg-orange-700 text-white rounded-xl text-xs font-black flex items-center gap-1.5 shadow-sm transition-colors cursor-pointer"
                >
                  <Plus size={15} />
                  <span>{selectedGroupId ? 'افزودن کالا در این شاخه' : 'تعریف کالای جدید'}</span>
                </button>
              </div>
            </div>

            {/* Split Tree Layout */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
              {/* Tree Panel */}
              <div className="lg:col-span-4 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 shadow-sm flex flex-col min-h-[320px] lg:max-h-[calc(100vh-260px)]">
                <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2.5 mb-3">
                  <span className="text-xs font-black text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                    <FolderOpen size={15} className="text-orange-600" />
                    ساختار درختی گروه‌ها ({groups.length})
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        const allExpanded: Record<string, boolean> = {};
                        groups.forEach(g => { allExpanded[g.id] = true; });
                        setExpandedGroupIds(allExpanded);
                      }}
                      className="text-[10px] font-bold px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200"
                    >
                      باز کردن همه
                    </button>
                    <button
                      type="button"
                      onClick={() => setExpandedGroupIds({})}
                      className="text-[10px] font-bold px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200"
                    >
                      بستن
                    </button>
                  </div>
                </div>

                {/* Root Node */}
                <div
                  onClick={() => setSelectedGroupId(null)}
                  className={`flex items-center justify-between px-2.5 py-2 rounded-xl text-xs cursor-pointer mb-2 transition-colors ${
                    selectedGroupId === null
                      ? 'bg-orange-600 text-white font-black shadow-sm'
                      : 'bg-slate-50 dark:bg-slate-800/60 hover:bg-slate-100 text-slate-700 dark:text-slate-200 font-bold'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <Home size={14} />
                    <span>ریشه درخت (همه کالاها و گروه‌ها)</span>
                  </div>
                  <span className={`font-mono text-[10px] px-1.5 py-0.5 rounded ${selectedGroupId === null ? 'bg-white/20 text-white' : 'bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300'}`}>
                    {erpState.items.length}
                  </span>
                </div>

                {/* Tree Nodes */}
                <div className="flex-1 overflow-y-auto custom-scrollbar pr-0.5">
                  {groups.length === 0 ? (
                    <div className="text-center py-8 px-3 border border-dashed border-slate-200 dark:border-slate-800 rounded-xl space-y-2">
                      <FolderPlus size={24} className="mx-auto text-slate-300" />
                      <p className="text-xs text-slate-400 font-bold">هنوز گروهی تعریف نشده است.</p>
                      <button
                        type="button"
                        onClick={() => openCreateGroupAt(null)}
                        className="px-3 py-1.5 rounded-lg bg-orange-50 text-orange-600 text-[11px] font-black hover:bg-orange-100"
                      >
                        + ساخت اولین گروه اصلی
                      </button>
                    </div>
                  ) : (
                    renderTreeBranch(null, 0)
                  )}
                </div>
              </div>

              {/* Right Workspace: Breadcrumb + Direct Children + Items Table */}
              <div className="lg:col-span-8 space-y-4 flex flex-col min-w-0">
                {/* Breadcrumb & Child Sub-Groups Cards */}
                <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 shadow-sm space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5 text-xs">
                      <button
                        type="button"
                        onClick={() => setSelectedGroupId(null)}
                        className={`px-2.5 py-1 rounded-lg font-bold flex items-center gap-1 transition-colors ${
                          selectedGroupId === null ? 'bg-orange-100 text-orange-700 dark:bg-orange-950/60 dark:text-orange-300' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200'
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
                            onClick={() => setSelectedGroupId(node.id)}
                            className={`px-2.5 py-1 rounded-lg font-bold transition-colors ${
                              idx === currentPath.length - 1
                                ? 'bg-orange-600 text-white'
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
                        onClick={() => setSelectedGroupId(currentSelectedGroup.parentId || null)}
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
                        {selectedGroupId ? `زیرگروه‌های «${currentSelectedGroup?.name}» (${childGroupsAtSelected.length})` : `گروه‌های اصلی سطح اول (${childGroupsAtSelected.length})`}
                      </span>
                      <button
                        type="button"
                        onClick={() => openCreateGroupAt(selectedGroupId)}
                        className="text-[11px] font-black text-orange-600 hover:underline flex items-center gap-1"
                      >
                        <Plus size={12} />
                        <span>ایجاد زیرگروه جدید در این مسیر</span>
                      </button>
                    </div>

                    {childGroupsAtSelected.length > 0 ? (
                      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-2.5">
                        {childGroupsAtSelected.map(cg => {
                          const childBranchCount = (groupTreeIndex.childrenByParent.get(cg.id) || []).length;
                          const itemCount = groupTreeIndex.subtreeItemCountByGroup.get(cg.id) || 0;
                          return (
                            <div
                              key={cg.id}
                              onClick={() => {
                                setSelectedGroupId(cg.id);
                                setExpandedGroupIds(prev => ({ ...prev, [cg.id]: true }));
                              }}
                              className="p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/50 hover:border-orange-400 hover:bg-orange-50/40 dark:hover:bg-orange-950/20 cursor-pointer transition-all flex items-center justify-between gap-2"
                            >
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5">
                                  <Folder size={15} className="text-amber-500 shrink-0" />
                                  <span className="font-black text-xs text-slate-800 dark:text-slate-100 truncate">{cg.name}</span>
                                </div>
                                <div className="text-[10px] text-slate-500 mt-1 flex items-center gap-2 font-bold">
                                  <span className="font-mono text-orange-600">{cg.code}</span>
                                  <span>• {childBranchCount} زیرگروه</span>
                                  <span>• {itemCount} کالا</span>
                                </div>
                              </div>
                              <div className="flex items-center gap-1 shrink-0" onClick={e => e.stopPropagation()}>
                                <button
                                  type="button"
                                  onClick={() => openCreateGroupAt(cg.id)}
                                  className="px-1.5 py-0.5 rounded bg-orange-50 text-orange-600 hover:bg-orange-100 text-[10px] font-black"
                                  title="ایجاد زیرگروه داخل این گروه"
                                >
                                  + زیرگروه
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openCreateItemAt(cg.id)}
                                  className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 hover:bg-emerald-100 text-[10px] font-black"
                                  title="تعریف کالا داخل این گروه"
                                >
                                  + کالا
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setGroupForm(cg);
                                    setShowAddGroupModal(true);
                                  }}
                                  className="p-1 rounded text-slate-400 hover:text-blue-600 hover:bg-blue-50"
                                  title="ویرایش"
                                >
                                  <Edit2 size={13} />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteGroup(cg.id)}
                                  className="p-1 rounded text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                                  title="حذف گروه"
                                >
                                  <Trash2 size={13} />
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="text-[11px] text-slate-400 bg-slate-50 dark:bg-slate-800/30 rounded-xl px-3 py-2 border border-dashed border-slate-200 dark:border-slate-800">
                        زیرگروهی در این سطح وجود ندارد. می‌توانید همینجا زیرگروه بسازید یا مستقیماً کالا تعریف کنید.
                      </div>
                    )}
                  </div>
                </div>

                {/* Items Filter & Table */}
                <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden flex flex-col">
                  <div className="p-3.5 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2.5">
                    <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[200px]">
                      <div className="relative flex-1 max-w-xs">
                        <Search size={14} className="absolute right-3 top-2.5 text-slate-400" />
                        <input
                          type="text"
                          placeholder="جستجو کد، نام، نمره، رنگ..."
                          value={itemSearch}
                          onChange={e => setItemSearch(e.target.value)}
                          className="w-full pr-8 pl-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-bold"
                        />
                      </div>

                      <select
                        value={itemStatusFilter}
                        onChange={e => setItemStatusFilter(e.target.value as any)}
                        className="px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-bold"
                      >
                        <option value="ALL">همه وضعیت‌ها</option>
                        <option value="ACTIVE">فقط کالاهای فعال</option>
                        <option value="INACTIVE">فقط کالاهای غیرفعال</option>
                      </select>

                      <select
                        value={itemGradeFilter}
                        onChange={e => setItemGradeFilter(e.target.value as any)}
                        className="px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-bold"
                      >
                        <option value="ALL">همه درجه‌ها</option>
                        <option value="NONE">بدون درجه</option>
                        <option value="A">درجه A</option>
                        <option value="B">درجه B</option>
                        <option value="C">درجه C</option>
                      </select>

                      {selectedGroupId && (
                        <label className="flex items-center gap-1.5 text-[11px] font-bold text-slate-600 dark:text-slate-300 cursor-pointer select-none bg-slate-50 dark:bg-slate-800 px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700">
                          <input
                            type="checkbox"
                            checked={includeChildGroupsItems}
                            onChange={e => setIncludeChildGroupsItems(e.target.checked)}
                            className="accent-orange-600 rounded"
                          />
                          <span>نمایش کالاهای زیرمجموعه</span>
                        </label>
                      )}
                    </div>

                    <span className="text-[11px] font-medium text-slate-500 tabular-nums whitespace-nowrap">
                      {filteredItemsInTree.length.toLocaleString('fa-IR')} کالا · صفحه {safeItemsPage.toLocaleString('fa-IR')} از {totalItemsPages.toLocaleString('fa-IR')}
                    </span>
                  </div>

                  {/* Desktop Clean High-Density Financial Grid (Xero / Linear inspired — 50 rows/page, zero vertical wrapping) */}
                  <div className="hidden md:block overflow-x-auto">
                    <table className="w-full text-right text-xs border-collapse">
                      <thead className="bg-slate-50/90 dark:bg-slate-900/80 text-[11px] font-semibold text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800 sticky top-0 z-10">
                        <tr>
                          <th className="py-2.5 px-3 whitespace-nowrap w-[140px]">کد کالا</th>
                          <th className="py-2.5 px-3">نام کالا</th>
                          <th className="py-2.5 px-3 whitespace-nowrap">گروه</th>
                          <th className="py-2.5 px-3 whitespace-nowrap">مشخصات / درجه</th>
                          <th className="py-2.5 px-3 whitespace-nowrap">فرمول (BOM)</th>
                          <th className="py-2.5 px-3 whitespace-nowrap w-[88px]">وضعیت</th>
                          <th className="py-2.5 px-3 text-left whitespace-nowrap w-[84px]">عملیات</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                        {pagedItemsInTree.map(item => {
                          const isItemActive = item.isActive !== false;
                          const itemGroup = item.groupId ? groupByIdMap.get(item.groupId) : undefined;
                          const groupLabel = itemGroup ? itemGroup.name : (item.groupName || 'بدون گروه');
                          const itemTareSpec = resolveItemTareSpec(item, allBoms);
                          const gradeLabel = (item.grade || '').trim().toUpperCase();

                          return (
                            <tr
                              key={item.id}
                              onClick={() => {
                                setItemForm({ ...item, grade: item.grade || '', isActive: item.isActive !== false });
                                setShowAddItemModal(true);
                              }}
                              className={`h-[42px] cursor-pointer transition-colors ${
                                isItemActive
                                  ? 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                                  : 'bg-slate-50/60 dark:bg-slate-900/50 opacity-60'
                              }`}
                            >
                              <td className="py-2 px-3 font-mono tabular-nums font-semibold text-indigo-700 dark:text-indigo-400 whitespace-nowrap">
                                {item.code}
                              </td>
                              <td className="py-2 px-3 text-slate-900 dark:text-slate-100 font-semibold max-w-[260px]">
                                <div className="truncate" title={item.name}>{item.name}</div>
                                {item.colorName && (
                                  <div className="text-[11px] font-normal text-slate-500 truncate">{item.colorName}</div>
                                )}
                              </td>
                              <td className="py-2 px-3 text-[11px] text-slate-500 dark:text-slate-400 max-w-[160px] truncate" title={groupLabel}>
                                {groupLabel}
                              </td>
                              <td className="py-2 px-3 whitespace-nowrap text-[11px] text-slate-600 dark:text-slate-300 tabular-nums">
                                <span>{item.yarnCount || '—'}</span>
                                {gradeLabel && (
                                  <>
                                    <span className="mx-1.5 text-slate-300 dark:text-slate-600">·</span>
                                    <span className={gradeLabel === 'A' ? 'text-emerald-700 dark:text-emerald-400 font-semibold' : gradeLabel === 'B' ? 'text-amber-700 dark:text-amber-400 font-semibold' : 'text-rose-700 dark:text-rose-400 font-semibold'}>
                                      درجه {gradeLabel}
                                    </span>
                                  </>
                                )}
                              </td>
                              <td className="py-2 px-3 whitespace-nowrap" onClick={e => e.stopPropagation()}>
                                {itemTareSpec.bom ? (
                                  <span className="text-[11px] font-mono tabular-nums text-indigo-700 dark:text-indigo-300 font-medium inline-flex items-center gap-1">
                                    <span>{itemTareSpec.bom.code}</span>
                                    <span className="text-slate-400">·</span>
                                    <span className="text-slate-500">{itemTareSpec.defaultConesPerCarton} دوک</span>
                                    {itemTareSpec.isTareLocked && <Lock size={11} className="text-amber-600" />}
                                  </span>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => openSubViewTab?.('prd_bom')}
                                    className="text-[11px] font-medium text-slate-500 hover:text-indigo-600 dark:text-slate-400 dark:hover:text-indigo-400 underline-offset-2 hover:underline whitespace-nowrap cursor-pointer"
                                  >
                                    تنظیم BOM
                                  </button>
                                )}
                              </td>
                              <td className="py-2 px-3 whitespace-nowrap" onClick={e => e.stopPropagation()}>
                                <button
                                  type="button"
                                  onClick={() => handleToggleItemActive(item)}
                                  className={`text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap cursor-pointer ${
                                    isItemActive
                                      ? 'text-emerald-700 dark:text-emerald-400 hover:text-emerald-800'
                                      : 'text-rose-600 dark:text-rose-400 hover:text-rose-700'
                                  }`}
                                  title={isItemActive ? 'کلیک برای غیرفعال کردن کالا' : 'کلیک برای فعال کردن کالا'}
                                >
                                  <Power size={12} />
                                  <span>{isItemActive ? 'فعال' : 'غیرفعال'}</span>
                                </button>
                              </td>
                              <td className="py-2 px-3 whitespace-nowrap text-left" onClick={e => e.stopPropagation()}>
                                <div className="inline-flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setItemForm({ ...item, grade: item.grade || '', isActive: item.isActive !== false });
                                      setShowAddItemModal(true);
                                    }}
                                    className="p-1.5 rounded-md text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 dark:hover:bg-slate-800 cursor-pointer"
                                    title="ویرایش کالا"
                                  >
                                    <Edit2 size={14} />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteItem(item)}
                                    className="p-1.5 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-slate-800 cursor-pointer"
                                    title="حذف کالا"
                                  >
                                    <Trash2 size={14} />
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                        {pagedItemsInTree.length === 0 && (
                          <tr>
                            <td colSpan={7} className="p-8 text-center text-slate-400 font-medium">
                              هیچ کالایی در این شاخه یا فیلتر یافت نشد. از دکمه «افزودن کالا» استفاده فرمایید.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>

                  {/* Mobile & Android Touch-First List View (44px+ touch targets, zero horizontal scroll) */}
                  <div className="md:hidden divide-y divide-slate-100 dark:divide-slate-800">
                    {pagedItemsInTree.map(item => {
                      const isItemActive = item.isActive !== false;
                      const itemGroup = item.groupId ? groupByIdMap.get(item.groupId) : undefined;
                      const groupLabel = itemGroup ? itemGroup.name : (item.groupName || 'بدون گروه');
                      return (
                        <div
                          key={item.id}
                          onClick={() => {
                            setItemForm({ ...item, grade: item.grade || '', isActive: item.isActive !== false });
                            setShowAddItemModal(true);
                          }}
                          className={`p-3.5 flex items-center justify-between gap-3 active:bg-slate-50 dark:active:bg-slate-800/50 ${!isItemActive ? 'opacity-60' : ''}`}
                        >
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="font-semibold text-xs text-slate-900 dark:text-slate-100 truncate">{item.name}</div>
                            <div className="text-[11px] text-slate-500 flex items-center gap-1.5 flex-wrap tabular-nums">
                              <span className="font-mono text-indigo-600 dark:text-indigo-400 font-semibold">{item.code}</span>
                              <span>·</span>
                              <span className="truncate max-w-[140px]">{groupLabel}</span>
                              <span>·</span>
                              <span className={isItemActive ? 'text-emerald-600' : 'text-rose-600'}>{isItemActive ? 'فعال' : 'غیرفعال'}</span>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={e => {
                              e.stopPropagation();
                              setItemForm({ ...item, grade: item.grade || '', isActive: item.isActive !== false });
                              setShowAddItemModal(true);
                            }}
                            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
                            title="ویرایش کالا"
                          >
                            <Edit2 size={16} />
                          </button>
                        </div>
                      );
                    })}
                    {pagedItemsInTree.length === 0 && (
                      <div className="p-8 text-center text-xs text-slate-400">
                        هیچ کالایی در این شاخه یا فیلتر یافت نشد.
                      </div>
                    )}
                  </div>

                  {/* Fast Pagination Footer */}
                  {totalItemsPages > 1 && (
                    <div className="px-3 py-2.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/60 flex items-center justify-between gap-2 text-xs">
                      <span className="text-slate-500 tabular-nums">
                        نمایش {(((safeItemsPage - 1) * ITEMS_PAGE_SIZE) + 1).toLocaleString('fa-IR')} تا {Math.min(safeItemsPage * ITEMS_PAGE_SIZE, filteredItemsInTree.length).toLocaleString('fa-IR')} از {filteredItemsInTree.length.toLocaleString('fa-IR')}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={safeItemsPage <= 1}
                          onClick={() => setItemsPage(p => Math.max(1, p - 1))}
                          className="min-h-[34px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-semibold disabled:opacity-40 cursor-pointer hover:bg-slate-50"
                        >
                          قبلی
                        </button>
                        <span className="px-2 font-mono tabular-nums text-slate-600 dark:text-slate-300">
                          {safeItemsPage} / {totalItemsPages}
                        </span>
                        <button
                          type="button"
                          disabled={safeItemsPage >= totalItemsPages}
                          onClick={() => setItemsPage(p => Math.min(totalItemsPages, p + 1))}
                          className="min-h-[34px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-semibold disabled:opacity-40 cursor-pointer hover:bg-slate-50"
                        >
                          بعدی
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* --------------------------------------------------------------------------------- */}
      {/* 3. SUBVIEW: PRD_LINE_PERF (عملکرد خط تولید و توزین باسکول و چاپ لیبل 1D/2D) */}
      {/* --------------------------------------------------------------------------------- */}
      {activeSubView === 'prd_line_perf' && (
        <div className="flex-1 min-h-0 block p-3 sm:p-4 pb-24 lg:pb-10 space-y-4 overflow-y-auto overflow-x-hidden overscroll-y-contain custom-scrollbar touch-pan-y">
          {/* Header Step Indicator & Scale Station */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            {/* Left/Middle Column: Digital Weighing Station */}
            <div className="lg:col-span-8 space-y-4">
              <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 shadow-sm space-y-4">
                <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-3">
                  <div className="flex items-center gap-2">
                    <div className="p-2 rounded-xl bg-orange-600 text-white shadow-sm">
                      <Scale size={20} />
                    </div>
                    <div>
                      <h2 className="text-sm font-black text-slate-800 dark:text-slate-100">
                        میز توزین دیجیتال خط تولید، کسر خودکار وزن دوک و کارتن و چاپ لیبل
                      </h2>
                      <span className="text-xs text-slate-500">پشتیبانی از بارکد خطی قدیم کارخانه (1D Code128) و بارکد دوبعدی QR به صورت کاملاً آفلاین</span>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={handleToggleGlobalTareLock}
                      className={`px-3 py-1.5 rounded-xl text-xs font-black flex items-center gap-1.5 border transition-colors cursor-pointer ${
                        lockTareWeightsGlobally
                          ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border-amber-300 dark:border-amber-700'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-200'
                      }`}
                      title="قفل سراسری وزن کارتن خالی و وزن هر دوک تا اپراتور نتواند روی باسکول تغییر دهد"
                    >
                      {lockTareWeightsGlobally ? <Lock size={14} /> : <Unlock size={14} />}
                      <span>{lockTareWeightsGlobally ? 'وزن دوک و کارتن قفل است' : 'قفل وزن دوک و کارتن'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={handleOpenLabelDesigner}
                      className="px-3 py-1.5 rounded-xl bg-indigo-50 dark:bg-indigo-950/40 hover:bg-indigo-100 text-indigo-700 dark:text-indigo-300 text-xs font-black flex items-center gap-1.5 border border-indigo-200 dark:border-indigo-800 transition-colors cursor-pointer"
                    >
                      <Palette size={14} />
                      <span>طراحی خاص لیبل</span>
                    </button>

                    <button
                      onClick={handleReadFromScale}
                      disabled={isScaleReadingLive}
                      className="px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-black flex items-center gap-1.5 transition-colors border border-slate-200/80 dark:border-slate-700"
                    >
                      <RefreshCw size={14} className={isScaleReadingLive ? 'animate-spin text-orange-600' : ''} />
                      <span>{isScaleReadingLive ? 'در حال خواندن...' : 'خواندن از باسکول'}</span>
                    </button>
                  </div>
                </div>

                {/* Barcode Mode Quick Bar */}
                <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 dark:bg-slate-800/50 p-2.5 rounded-xl border border-slate-200/70 dark:border-slate-700 text-xs">
                  <div className="flex items-center gap-1.5 font-black text-slate-700 dark:text-slate-200">
                    <Barcode size={16} className="text-orange-600" />
                    <span>نوع بارکد لیبل کارخانه:</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {[
                      { id: 'LINEAR_1D' as ErpBarcodeType, label: 'خطی 1D (لیبل قدیم کارخانه)' },
                      { id: 'QR_2D' as ErpBarcodeType, label: 'دوبعدی (QR Code)' },
                      { id: 'BOTH' as ErpBarcodeType, label: 'ترکیبی (خطی + QR)' }
                    ].map(mode => (
                      <button
                        key={mode.id}
                        type="button"
                        onClick={() => handleQuickChangeBarcodeType(mode.id)}
                        className={`px-3 py-1 rounded-lg text-[11px] font-black transition-all cursor-pointer ${
                          labelTemplate.barcodeType === mode.id
                            ? 'bg-orange-600 text-white shadow-sm'
                            : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:border-orange-400'
                        }`}
                      >
                        {mode.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Real Digital Scale & Direct Sayan Production Sync Panel */}
                <ScaleAndSayanSyncPanel
                  scaleConnection={scaleConnection}
                  onChangeScaleConnection={setScaleConnection}
                  onSaveScaleConnection={handleSaveScaleConnection}
                  serialConnected={serialConnected}
                  serialStatusText={serialStatusText}
                  liveScaleReading={liveScaleReading}
                  onConnectSerial={handleConnectSerialScale}
                  onDisconnectSerial={handleDisconnectSerialScale}
                  onTestReadScale={handleReadFromScale}
                  sayanWriteConfig={sayanWriteConfig}
                  canManageSayanWrite={canManageSayanWrite}
                  onSayanWriteConfigUpdated={setSayanWriteConfig}
                  showToast={showToast}
                  onPreviewCurrentBatchSayanPayload={handlePreviewCurrentBatchSayanPayload}
                  hasBatchCartons={currentBatchCartons.length > 0}
                />

                {/* Step 1 & 2: Line & Commodity Selection */}
                {(lines.length === 0 || activeYarnItems.length === 0) && (
                  <div className="bg-amber-50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-900/30 p-3 rounded-xl flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-amber-800 dark:text-amber-300">
                    <div className="flex items-center gap-2">
                      <AlertCircle size={16} className="text-amber-600 shrink-0" />
                      <span>
                        {lines.length === 0
                          ? 'هیچ خط تولیدی تعریف نشده است.'
                          : yarnItems.length === 0
                          ? 'هیچ کالایی تعریف نشده است. ابتدا کالا را تعریف فرمایید.'
                          : 'همه کالاهای تعریف‌شده در وضعیت غیرفعال هستند. حداقل یک کالا را فعال نمایید.'}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {lines.length === 0 && (
                        <button
                          type="button"
                          onClick={() => openSubViewTab?.('prd_lines')}
                          className="px-2.5 py-1 bg-amber-600 hover:bg-amber-700 text-white rounded-lg font-bold text-[11px] cursor-pointer"
                        >
                          + تعریف خط تولید
                        </button>
                      )}
                      {activeYarnItems.length === 0 && (
                        <button
                          type="button"
                          onClick={() => openSubViewTab?.('prd_items')}
                          className="px-2.5 py-1 bg-amber-600 hover:bg-amber-700 text-white rounded-lg font-bold text-[11px] cursor-pointer"
                        >
                          + مدیریت کالاها
                        </button>
                      )}
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div>
                    <label className="font-black text-slate-700 dark:text-slate-300 block mb-1">
                      ۱. انتخاب خط تولید کارخانه:
                    </label>
                    <select
                      value={selectedLineId}
                      onChange={e => setSelectedLineId(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-black text-xs text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-orange-500"
                    >
                      {(activeLines.length > 0 ? activeLines : lines).length === 0 ? (
                        <option value="">(هیچ خط تولیدی تعریف نشده است - محیط خام)</option>
                      ) : (
                        (activeLines.length > 0 ? activeLines : lines).map(line => (
                          <option key={line.id} value={line.id}>
                            {line.code} — {line.name} {line.machineType ? `(${line.machineType})` : ''}
                          </option>
                        ))
                      )}
                    </select>
                  </div>

                  <div>
                    <div className="flex items-center justify-between gap-2 mb-1 flex-wrap">
                      <label className="font-black text-slate-700 dark:text-slate-300">
                        ۲. انتخاب کالای فعال تولیدی (نخ روی باسکول):
                      </label>
                      {!selectedLineGroupRule.isGenericFallback && (
                        <button
                          type="button"
                          onClick={() => setShowAllProductionGroups(prev => !prev)}
                          className="text-[10px] font-bold text-indigo-600 dark:text-indigo-300 hover:underline cursor-pointer"
                        >
                          {showAllProductionGroups ? 'فقط گروه این خط' : 'سایر گروه‌های تولیدی'}
                        </button>
                      )}
                    </div>
                    <SearchableItemPicker
                      items={lineFilteredProductionItems}
                      value={selectedItemId}
                      onChange={setSelectedItemId}
                      showStockBadge
                      placeholder={
                        lineFilteredProductionItems.length === 0
                          ? `(کالایی در ${selectedLineGroupRule.shortLabel} یافت نشد)`
                          : `جستجو در ${showAllProductionGroups ? '۶ گروه تولیدی' : selectedLineGroupRule.shortLabel} (${lineFilteredProductionItems.length.toLocaleString('fa-IR')} کالا)...`
                      }
                      getItemExtraLabel={item => {
                        const spec = resolveItemTareSpec(item, allBoms);
                        return spec.isTareLocked ? 'کسر ظرف قفل 🔒' : undefined;
                      }}
                    />
                    <div className="mt-1.5 flex items-center justify-between gap-2 flex-wrap text-[10px]">
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-bold border ${
                          lineFilteredProductionItems.length === 0
                            ? 'bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800 text-amber-700 dark:text-amber-300'
                            : showAllProductionGroups
                            ? 'bg-indigo-50 dark:bg-indigo-950/30 border-indigo-200 dark:border-indigo-800 text-indigo-700 dark:text-indigo-300'
                            : 'bg-teal-50 dark:bg-teal-950/30 border-teal-200 dark:border-teal-800 text-teal-700 dark:text-teal-300'
                        }`}
                      >
                        {showAllProductionGroups
                          ? '۶ گروه تولیدی سایان (بدون اقلام غیرتولیدی)'
                          : selectedLineGroupRule.label}
                        {' · '}
                        {lineFilteredProductionItems.length.toLocaleString('fa-IR')} کالا
                      </span>
                      {lineFilteredProductionItems.length === 0 && !showAllProductionGroups && activeYarnItems.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setShowAllProductionGroups(true)}
                          className="text-[10px] font-black text-amber-700 dark:text-amber-300 hover:underline cursor-pointer"
                        >
                          نمایش همه ۶ گروه تولیدی
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                {/* Active BOM Tare Source Banner / Selector */}
                {selectedItemObj && (
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-3 py-2 rounded-xl bg-indigo-50/70 dark:bg-indigo-950/30 border border-indigo-200/80 dark:border-indigo-800 text-[11px]">
                    <div className="flex flex-wrap items-center gap-2">
                      <Sparkles size={14} className="text-indigo-600 shrink-0" />
                      {selectedItemTareSpec.matchingBoms.length > 1 ? (
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-black text-indigo-800 dark:text-indigo-300">فرمول تولید فعال:</span>
                          <select
                            value={selectedItemTareSpec.bom?.id || ''}
                            onChange={e => setSelectedBomId(e.target.value)}
                            className="px-2 py-1 rounded-lg border border-indigo-300 dark:border-indigo-700 bg-white dark:bg-slate-900 font-bold text-[11px]"
                          >
                            {selectedItemTareSpec.matchingBoms.map(b => (
                              <option key={b.id} value={b.id}>
                                {b.code} — {b.title} ({b.defaultConesPerCarton ?? 6} دوک | {b.cartonWeightGrams ?? 1450}g / {b.coneWeightGrams ?? 110}g {b.isTareLocked ? '🔒' : ''})
                              </option>
                            ))}
                          </select>
                        </div>
                      ) : selectedItemTareSpec.bom ? (
                        <span className="font-bold text-indigo-800 dark:text-indigo-300">
                          مبنای وزن دوک و کارتن از فرمول تولید:{' '}
                          <strong className="font-mono">{selectedItemTareSpec.bom.code}</strong> ({selectedItemTareSpec.bom.title})
                        </span>
                      ) : (
                        <span className="font-bold text-amber-700 dark:text-amber-300">
                          برای این کالا هنوز فرمول تولید (BOM) متصل نشده است (مقادیر پیش‌فرض اعمال می‌شود).
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => openSubViewTab?.('prd_bom')}
                      className="text-[11px] font-black text-indigo-700 dark:text-indigo-300 hover:underline shrink-0 self-end sm:self-auto cursor-pointer"
                    >
                      مدیریت فرمول‌های تولید (BOM) ←
                    </button>
                  </div>
                )}

                {/* Step 3, 4, 5: Cones, Locked/Unlocked Tare & Scale Reading */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                  <div>
                    <label className="font-bold text-slate-600 dark:text-slate-400 flex items-center justify-between mb-1">
                      <span>تعداد دوک در کارتن</span>
                      {isConesLocked && <Lock size={12} className="text-amber-600" />}
                    </label>
                    <input
                      type="number"
                      value={conesCount}
                      disabled={isConesLocked}
                      readOnly={isConesLocked}
                      onChange={e => setConesCount(Math.max(1, parseInt(e.target.value) || 1))}
                      className={`w-full px-3 py-2 rounded-xl border font-black text-center ${
                        isConesLocked
                          ? 'border-amber-300 bg-amber-50/70 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300 cursor-not-allowed'
                          : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800'
                      }`}
                    />
                  </div>
                  <div>
                    <label className="font-bold text-slate-600 dark:text-slate-400 flex items-center justify-between mb-1">
                      <span>وزن کارتن خالی (گرم)</span>
                      {isTareLocked && (
                        <span className="inline-flex items-center gap-0.5 text-[10px] font-black text-amber-600">
                          <Lock size={11} /> قفل
                        </span>
                      )}
                    </label>
                    <input
                      type="number"
                      value={cartonTareGrams}
                      disabled={isTareLocked}
                      readOnly={isTareLocked}
                      onChange={e => {
                        if (!isTareLocked) setCartonTareGrams(Math.max(0, parseInt(e.target.value) || 0));
                      }}
                      className={`w-full px-3 py-2 rounded-xl border font-mono font-bold text-center ${
                        isTareLocked
                          ? 'border-amber-300 bg-amber-50/70 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300 cursor-not-allowed'
                          : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800'
                      }`}
                    />
                  </div>
                  <div>
                    <label className="font-bold text-slate-600 dark:text-slate-400 flex items-center justify-between mb-1">
                      <span>وزن هر دوک (گرم)</span>
                      {isTareLocked && (
                        <span className="inline-flex items-center gap-0.5 text-[10px] font-black text-amber-600">
                          <Lock size={11} /> قفل
                        </span>
                      )}
                    </label>
                    <input
                      type="number"
                      value={coneTareGrams}
                      disabled={isTareLocked}
                      readOnly={isTareLocked}
                      onChange={e => {
                        if (!isTareLocked) setConeTareGrams(Math.max(0, parseInt(e.target.value) || 0));
                      }}
                      className={`w-full px-3 py-2 rounded-xl border font-mono font-bold text-center ${
                        isTareLocked
                          ? 'border-amber-300 bg-amber-50/70 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300 cursor-not-allowed'
                          : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800'
                      }`}
                    />
                  </div>
                  <div className="col-span-2 sm:col-span-1">
                    <div className="flex items-center justify-between gap-1 mb-1">
                      <label className="font-bold text-slate-600 dark:text-slate-400">همبافت تولید (Lot)</label>
                      {openSubViewTab && (
                        <button
                          type="button"
                          onClick={() => openSubViewTab('prd_hambaft')}
                          className="text-[10px] font-black text-indigo-600 hover:underline cursor-pointer"
                        >
                          + مدیریت همبافت
                        </button>
                      )}
                    </div>
                    {activeHambaftLots.length > 0 ? (
                      <select
                        value={selectedHambaftId}
                        onChange={e => {
                          const id = e.target.value;
                          setSelectedHambaftId(id);
                          const found = registeredHambaftLots.find(h => h.id === id);
                          if (found) {
                            setLotNumber(found.code);
                            if (found.grade) setGrade(found.grade);
                          } else {
                            setLotNumber('');
                          }
                        }}
                        className="w-full px-2.5 py-2 rounded-xl border border-indigo-200 dark:border-indigo-800 bg-indigo-50/60 dark:bg-indigo-950/40 text-indigo-900 dark:text-indigo-200 font-mono font-bold text-xs"
                      >
                        <option value="">— بدون همبافت (یا ورود دستی) —</option>
                        {activeHambaftLots.map(lot => {
                          const st = ERP_HAMBAFT_STAGE_META.find(s => s.id === lot.stage)?.shortLabel || lot.stage;
                          return (
                            <option key={lot.id} value={lot.id}>
                              {lot.code} ({st}){lot.title ? ` — ${lot.title}` : ''}
                            </option>
                          );
                        })}
                      </select>
                    ) : (
                      <input
                        type="text"
                        value={lotNumber}
                        onChange={e => {
                          setSelectedHambaftId('');
                          setLotNumber(e.target.value);
                        }}
                        placeholder="کد همبافت تولید..."
                        className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono font-bold text-center"
                      />
                    )}
                  </div>
                </div>

                {isTareLocked && (
                  <div className="text-[11px] font-bold text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 rounded-xl px-3 py-2 flex items-center gap-2">
                    <Lock size={14} className="shrink-0" />
                    <span>
                      وزن کارتن خالی ({cartonTareGrams} گرم) و وزن هر دوک ({coneTareGrams} گرم) در{' '}
                      {selectedItemTareSpec.isTareLocked ? 'فرمول تولید (BOM)' : 'تنظیمات باسکول'} قفل شده است و اپراتور مجاز به تغییر آن نمی‌باشد.
                    </span>
                  </div>
                )}

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
                  <div>
                    <label className="font-bold text-slate-600 dark:text-slate-400 block mb-1">شیفت کاری</label>
                    <select
                      value={shiftName}
                      onChange={e => setShiftName(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
                    >
                      <option value="شیفت صبح A">شیفت صبح A</option>
                      <option value="شیفت عصر B">شیفت عصر B</option>
                      <option value="شیفت شب C">شیفت شب C</option>
                    </select>
                  </div>
                  <div>
                    <label className="font-bold text-slate-600 dark:text-slate-400 block mb-1">درجه کیفی کالا (تولید)</label>
                    <select
                      value={grade}
                      onChange={e => setGrade(e.target.value as any)}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold text-center"
                    >
                      <option value="A">درجه A (درجه ۱ ممتاز)</option>
                      <option value="B">درجه B (درجه ۲ معمولی)</option>
                      <option value="C">درجه C (درجه ۳ / ضایعاتی)</option>
                    </select>
                  </div>
                  <div>
                    <label className="font-bold text-slate-600 dark:text-slate-400 block mb-1">وزن ناخالص ترازو (Kg)</label>
                    <input
                      type="number"
                      step="0.01"
                      value={grossWeightKg}
                      onChange={e => setGrossWeightKg(parseFloat(e.target.value) || 0)}
                      className="w-full px-3 py-2 rounded-xl border-2 border-orange-500 bg-orange-50/50 dark:bg-orange-950/20 font-mono font-black text-center text-sm text-orange-700 dark:text-orange-400"
                    />
                  </div>
                </div>

                {/* Live Weights Calculation HUD */}
                <div className="grid grid-cols-3 gap-3 p-4 rounded-2xl bg-gradient-to-r from-slate-900 to-slate-800 text-white shadow-md">
                  <div className="text-center">
                    <span className="text-[10px] text-slate-400 font-bold block">وزن ناخالص (Gross)</span>
                    <span className="text-base sm:text-xl font-mono font-black text-amber-400" dir="ltr">{grossWeightKg.toFixed(2)} Kg</span>
                  </div>
                  <div className="text-center border-x border-slate-700">
                    <span className="text-[10px] text-slate-400 font-bold block">کسر ظرف و دوک (Tare)</span>
                    <span className="text-base sm:text-xl font-mono font-black text-rose-400" dir="ltr">-{calculatedTareKg.toFixed(3)} Kg</span>
                  </div>
                  <div className="text-center">
                    <span className="text-[10px] text-emerald-400 font-bold block">وزن خالص نخ (Net)</span>
                    <span className="text-base sm:text-xl font-mono font-black text-emerald-400" dir="ltr">{calculatedNetKg.toFixed(3)} Kg</span>
                  </div>
                </div>

                {/* Add to batch action */}
                <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-2">
                  <span className="text-xs text-slate-500">
                    💡 با فشردن دکمه زیر، کارتن در صف وزن‌کشی نوبت ثبت شده و باسکول بلافاصله آماده وزن کارتن بعدی می‌شود.
                  </span>
                  <button
                    onClick={handleAddCartonToBatch}
                    className="w-full sm:w-auto px-6 py-3 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-black flex items-center justify-center gap-2 shadow-md shadow-emerald-600/20 active:scale-95 transition-all"
                  >
                    <Plus size={16} />
                    ثبت این کارتن و وزن‌کشی کارتن بعدی (Enter)
                  </button>
                </div>
              </div>
            </div>

            {/* Right Column: Live Thermal Label Preview */}
            <div className="lg:col-span-4 space-y-4">
              <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 shadow-sm space-y-3">
                <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2">
                  <h3 className="text-xs font-black text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                    {labelTemplate.barcodeType === 'QR_2D' ? (
                      <QrCode size={16} className="text-orange-600" />
                    ) : (
                      <Barcode size={16} className="text-orange-600" />
                    )}
                    پیش‌نمایش زنده لیبل کارتن
                  </h3>
                  <div className="flex items-center gap-2">
                    <span className="text-[10px] font-mono font-bold text-slate-400">
                      {labelTemplate.labelWidthMm}x{labelTemplate.labelHeightMm} mm
                    </span>
                    <button
                      type="button"
                      onClick={handleOpenLabelDesigner}
                      className="text-[10px] font-black text-indigo-600 hover:underline flex items-center gap-0.5 cursor-pointer"
                    >
                      <Settings2 size={12} />
                      <span>سفارشی‌سازی</span>
                    </button>
                  </div>
                </div>

                <div id="single-carton-label-preview">
                  <CartonLabelCard
                    companyName={selectedCompany?.name || 'شرکت تولیدی و صنعتی'}
                    template={labelTemplate}
                    carton={{
                      productName: selectedItemObj?.name || 'کالای انتخاب نشده',
                      productCode: selectedItemObj?.code || 'YN-0000',
                      yarnCount: selectedItemObj?.yarnCount || '150/48',
                      colorName: selectedItemObj?.colorName || 'سفید خام',
                      machineCode: lines.find(l => l.id === selectedLineId)?.name || 'خط تولید ۱',
                      shift: shiftName,
                      lotNumber,
                      conesCount,
                      grade,
                      grossWeightKg,
                      totalTareKg: calculatedTareKg,
                      netWeightKg: calculatedNetKg,
                      referenceCode: buildCartonReferenceCode(
                        lines.find(l => l.id === selectedLineId),
                        (erpState.nextSerialCounter || 1000) + currentBatchCartons.length + 1,
                        calculatedNetKg
                      ),
                      serialNumber: `SN-05-${String((erpState.nextSerialCounter || 1000) + currentBatchCartons.length + 1).padStart(5, '0')}`,
                      createdDateJalali: getTodayJalali(),
                      createdTimeExact: getExactTimeNow(),
                      createdBy: currentUser?.fullName || 'اپراتور خط'
                    }}
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Sequential Weighing Table (بچ کارتن‌های جاری) */}
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden space-y-3 p-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-3">
              <div>
                <h3 className="text-xs font-black text-slate-800 dark:text-slate-100 flex items-center gap-2">
                  <CheckCircle2 size={16} className="text-emerald-600" />
                  کارتن‌های وزن‌شده در این نوبت (آماده صدور سند تولید و چاپ دسته‌ای)
                </h3>
                <span className="text-[11px] text-slate-500">امکان ثبت متوالی تا ۵۰ الی ۱۰۰ کارتن پشت‌سرهم بدون خروج از صفحه</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setIsBatchPrinting(true)}
                  disabled={currentBatchCartons.length === 0}
                  className="px-3 py-1.5 rounded-xl bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400 hover:bg-blue-100 text-xs font-black flex items-center gap-1.5 border border-blue-200 dark:border-blue-800 disabled:opacity-40 transition-colors"
                >
                  <Printer size={14} />
                  چاپ دسته‌ای کلیه لیبل‌ها ({currentBatchCartons.length})
                </button>
                <button
                  onClick={handleFinalizeBatchAndIssueVoucher}
                  disabled={currentBatchCartons.length === 0}
                  className="px-4 py-1.5 rounded-xl bg-orange-600 hover:bg-orange-700 text-white text-xs font-black flex items-center gap-1.5 shadow-sm disabled:opacity-40 transition-colors"
                >
                  <FileText size={14} />
                  ثبت نهایی و صدور سند تولید
                </button>
              </div>
            </div>

            {/* Batch Stats Summary */}
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 bg-slate-50 dark:bg-slate-800/40 p-3 rounded-xl border border-slate-100 dark:border-slate-800 text-xs">
              <div>
                <span className="text-slate-400 block text-[10px]">تعداد کارتن / دوک این نوبت:</span>
                <span className="font-black text-sm text-slate-800 dark:text-slate-100">
                  {batchTotalCartons} کارتن ({batchTotalCones} دوک)
                </span>
              </div>
              <div>
                <span className="text-slate-400 block text-[10px]">مجموع وزن خالص لیبل‌ها:</span>
                <span className="font-mono font-black text-sm text-emerald-600" dir="ltr">{batchTotalNetWeight.toFixed(3)} Kg</span>
              </div>
              <div>
                <span className="text-slate-400 block text-[10px]">مجموع وزن ناخالص:</span>
                <span className="font-mono font-black text-sm text-slate-700 dark:text-slate-300" dir="ltr">{batchTotalGrossWeight.toFixed(3)} Kg</span>
              </div>
              <div>
                <span className="text-slate-400 block text-[10px]">بهای تمام‌شده هر کیلو (COGM):</span>
                <span className="font-mono font-black text-sm text-indigo-600 dark:text-indigo-400" dir="ltr">
                  {(liveBatchOrSingleEval?.cogmPerKgRials || selectedItemObj?.unitCost || 0).toLocaleString()} ریال
                </span>
              </div>
              <div>
                <span className="text-slate-400 block text-[10px]">ارزش کل تولید این نوبت:</span>
                <span className="font-mono font-black text-sm text-orange-600" dir="ltr">
                  {Math.round(
                    batchTotalNetWeight * (liveBatchOrSingleEval?.cogmPerKgRials || selectedItemObj?.unitCost || 0)
                  ).toLocaleString()}{' '}
                  ریال
                </span>
              </div>
            </div>

            {/* Live Automatic BOM Material Deduction & WACC Costing Preview */}
            {activeWeighingBom && liveBatchOrSingleEval && liveBatchOrSingleEval.components.length > 0 && (
              <div className="p-3.5 rounded-2xl border border-indigo-200 dark:border-indigo-800/80 bg-indigo-50/40 dark:bg-indigo-950/20 space-y-2.5 text-xs">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Calculator size={16} className="text-indigo-600 shrink-0" />
                    <div>
                      <span className="font-black text-slate-800 dark:text-slate-100">
                        محاسبه استاندارد حسابداری: کسر خودکار مواد مصرفی از «{PRODUCTION_FLOOR_WAREHOUSE_NAME}» و بهای تمام‌شده (میانگین موزون WACC)
                      </span>
                      <span className="block text-[11px] text-slate-500">
                        بر اساس فرمول <strong className="font-mono text-indigo-600">{activeWeighingBom.code}</strong> برای{' '}
                        {currentBatchCartons.length > 0
                          ? `کل بچ جاری (${batchTotalNetWeight.toFixed(3)} Kg خالص در ${batchTotalCartons} کارتن و ${batchTotalCones} دوک)`
                          : `لیبل فعلی روی باسکول (${calculatedNetKg.toFixed(3)} Kg خالص در ۱ کارتن و ${conesCount} دوک)`}
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0 self-start sm:self-auto">
                    <span className="px-2.5 py-1 rounded-xl bg-white dark:bg-slate-900 border border-indigo-200 dark:border-indigo-800 text-[11px] font-black text-emerald-600" dir="ltr">
                      COGM: {liveBatchOrSingleEval.cogmPerKgRials.toLocaleString()} Rials/Kg
                    </span>
                  </div>
                </div>

                <div className="overflow-x-auto border border-indigo-200/70 dark:border-indigo-800/70 rounded-xl bg-white dark:bg-slate-900">
                  <table className="w-full text-right text-[11px]">
                    <thead className="bg-indigo-50/70 dark:bg-indigo-950/40 font-black text-slate-600 dark:text-slate-300 border-b border-indigo-100 dark:border-indigo-800">
                      <tr>
                        <th className="p-2">کالای مصرفی (تعریف‌شده در سیستم)</th>
                        <th className="p-2 text-center">مبنای مصرف در فرمول</th>
                        <th className="p-2 text-center font-black text-rose-600">مقدار کسر از انبار تولید</th>
                        <th className="p-2 text-center">موجودی فعلی انبار تولید</th>
                        <th className="p-2 text-center">نرخ میانگین موزون (WACC)</th>
                        <th className="p-2 text-center font-black text-emerald-600">سهم در بهای تمام‌شده</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {liveBatchOrSingleEval.components.map((line, i) => {
                        const isLowStock = !line.hasSufficientProdWhStock;
                        const basisText =
                          line.consumptionBasis === 'PERCENT_OF_NET'
                            ? `${line.inputQtyOrPercent}% وزن خالص لیبل`
                            : line.consumptionBasis === 'PER_CARTON'
                            ? `${line.inputQtyOrPercent} ${line.unit} در هر کارتن`
                            : line.consumptionBasis === 'PER_CONE'
                            ? `${line.inputQtyOrPercent} ${line.unit} در هر دوک`
                            : `${line.inputQtyOrPercent} ${line.unit} در هر کیلو خالص`;
                        return (
                          <tr key={`${line.itemId}_${i}`}>
                            <td className="p-2 font-bold text-slate-800 dark:text-slate-100">
                              <span className="font-mono text-orange-600 ml-1.5">{line.itemCode}</span>
                              <span>{line.itemName}</span>
                              {!line.isDefinedItem && (
                                <span className="mr-1.5 px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[9px] font-black">
                                  نیاز به تطبیق با کالای سیستم
                                </span>
                              )}
                            </td>
                            <td className="p-2 text-center text-slate-600 dark:text-slate-300">
                              {basisText}
                              {line.wastePercent > 0 ? ` (+${line.wastePercent}% پرت)` : ''}
                            </td>
                            <td className="p-2 text-center font-mono font-black text-rose-600" dir="ltr">
                              -{line.batchConsumedQty.toLocaleString()} {line.unit}
                            </td>
                            <td className="p-2 text-center font-mono" dir="ltr">
                              <span className={isLowStock ? 'text-amber-600 font-black' : 'text-slate-600 dark:text-slate-300 font-bold'}>
                                {line.productionWhStockQty.toLocaleString()} {line.unit}
                              </span>
                            </td>
                            <td className="p-2 text-center font-mono text-slate-700 dark:text-slate-200" dir="ltr">
                              {line.waccUnitCostRials.toLocaleString()} ریال
                            </td>
                            <td className="p-2 text-center font-mono font-black text-emerald-600" dir="ltr">
                              {line.batchTotalCostRials.toLocaleString()} ریال
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {currentBatchCartons.length === 0 ? (
              <div className="py-8 text-center text-xs font-bold text-slate-400 border border-dashed border-slate-200 dark:border-slate-800 rounded-xl">
                هنوز کارتنی در این نوبت وزن‌کشی نشده است. وزن ناخالص را وارد نموده و دکمه «ثبت این کارتن» را بزنید.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-right text-xs">
                  <thead className="bg-slate-100/60 dark:bg-slate-800/60 font-black text-slate-600 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="p-2.5">ردیف</th>
                      <th className="p-2.5">کد ارجاع (بارکد)</th>
                      <th className="p-2.5">کالای تولیدی</th>
                      <th className="p-2.5 text-center">درجه کالا</th>
                      <th className="p-2.5 text-center">خط / شیفت</th>
                      <th className="p-2.5 text-center">دوک</th>
                      <th className="p-2.5 text-center">وزن ناخالص</th>
                      <th className="p-2.5 text-center">کسر ظرف</th>
                      <th className="p-2.5 text-center font-black text-emerald-600">وزن خالص</th>
                      <th className="p-2.5 text-center">ساعت ثبت</th>
                      <th className="p-2.5 text-center">عملیات</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {currentBatchCartons.map((carton, idx) => (
                      <tr key={carton.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/30">
                        <td className="p-2.5 text-slate-400 font-mono">{idx + 1}</td>
                        <td className="p-2.5 font-mono font-bold text-orange-600">{carton.referenceCode}</td>
                        <td className="p-2.5 font-bold text-slate-800 dark:text-slate-200">{carton.productName}</td>
                        <td className="p-2.5 text-center">{renderGradeBadge(carton.grade)}</td>
                        <td className="p-2.5 text-center text-slate-500">{carton.machineCode} — {carton.shift}</td>
                        <td className="p-2.5 text-center">{carton.conesCount}</td>
                        <td className="p-2.5 text-center font-mono" dir="ltr">{carton.grossWeightKg.toFixed(2)}</td>
                        <td className="p-2.5 text-center font-mono text-rose-500" dir="ltr">-{carton.totalTareKg.toFixed(3)}</td>
                        <td className="p-2.5 text-center font-mono font-black text-emerald-600" dir="ltr">{carton.netWeightKg.toFixed(3)} Kg</td>
                        <td className="p-2.5 text-center font-mono text-slate-400">{carton.createdTimeExact}</td>
                        <td className="p-2.5 text-center">
                          <button
                            onClick={() => {
                              setSinglePrintCarton(carton);
                            }}
                            className="p-1 rounded text-slate-500 hover:text-blue-600 hover:bg-blue-50 mr-1"
                            title="چاپ تکی لیبل"
                          >
                            <Printer size={14} />
                          </button>
                          <button
                            onClick={() => {
                              setCurrentBatchCartons(prev => prev.filter(c => c.id !== carton.id));
                            }}
                            className="p-1 rounded text-slate-500 hover:text-rose-600 hover:bg-rose-50"
                            title="حذف از بچ"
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
        </div>
      )}

      {/* --------------------------------------------------------------------------------- */}
      {/* 4. SUBVIEW: PRD_ARCHIVE (بایگانی یکپارچه و کامل اسناد تولید + کانورت زنده سایان) */}
      {/* --------------------------------------------------------------------------------- */}
      {activeSubView === 'prd_archive' && (
        <div className="flex-1 min-h-0 block p-3 sm:p-4 pb-24 lg:pb-10 space-y-3 sm:space-y-4 overflow-y-auto overflow-x-hidden overscroll-y-contain custom-scrollbar touch-pan-y">
          {/* Stage-1 Sayan Production One-Click Conversion & Live Auto-Sync Control Bar */}
          <div className="bg-white dark:bg-slate-900 p-4 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm space-y-3">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-black text-slate-800 dark:text-slate-100 flex items-center gap-2">
                  <FileText className="w-5 h-5 text-orange-600 shrink-0" />
                  <span>بایگانی جامع و یکپارچه اسناد تولید (دلکام + ثبت زنده سایان)</span>
                </h2>
                <p className="text-xs text-slate-500 mt-1">
                  تبدیل خودکار کل اسناد تولید سایان (عملیات ۶۰ تا ۸۰: POY، DTY، شوایتر، اسپاندکس، ساپورت، کش، ضایعات و تحویل انبار) به کارت‌های تولید یکپارچه بدون مراحل اضافه
                </p>
              </div>

              {canSyncSayan && onSyncSayanProduction && (
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onSyncSayanProduction({ mode: 'full', resetBeforeSync: true, enableLiveSync: true })}
                    disabled={syncingSayanProduction}
                    title="پاکسازی کامل کش قبلی تولید و کانورت مجدد از ابتدا از سرور سایان"
                    className="min-h-[44px] px-4 py-2 rounded-xl bg-orange-600 hover:bg-orange-700 text-white text-xs font-black inline-flex items-center justify-center gap-2 shadow-sm transition-colors cursor-pointer disabled:opacity-60"
                  >
                    <RefreshCw size={15} className={syncingSayanProduction ? 'animate-spin' : ''} />
                    <span>{syncingSayanProduction ? 'در حال پاکسازی کش و کانورت...' : 'کانورت کامل و خام از سایان'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => onSyncSayanProduction({ mode: 'incremental', enableLiveSync: isSayanProdLiveEnabled })}
                    disabled={syncingSayanProduction}
                    className="min-h-[44px] px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60"
                    title="دریافت سریع اسناد تولید جدید ثبت‌شده در سایان"
                  >
                    <RefreshCw size={14} className={syncingSayanProduction ? 'animate-spin' : ''} />
                    <span>دریافت اسناد جدید</span>
                  </button>

                  {onToggleSayanProductionLive && (
                    <div className="flex items-center gap-1.5 bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 rounded-xl px-2.5 py-1.5 min-h-[44px]">
                      <button
                        type="button"
                        onClick={() => onToggleSayanProductionLive(!isSayanProdLiveEnabled, sayanProdIntervalSec)}
                        disabled={togglingSayanProductionLive}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-black inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                          isSayanProdLiveEnabled
                            ? 'bg-emerald-600 text-white'
                            : 'bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        <Power size={13} />
                        <span>{isSayanProdLiveEnabled ? 'ثبت زنده: فعال' : 'ثبت زنده: خاموش'}</span>
                      </button>
                      <select
                        value={sayanProdIntervalSec}
                        onChange={e => onToggleSayanProductionLive(isSayanProdLiveEnabled, Number(e.target.value))}
                        disabled={togglingSayanProductionLive}
                        className="bg-transparent text-[11px] font-bold text-slate-600 dark:text-slate-300 outline-none cursor-pointer"
                        title="بازه دریافت زنده از سایان"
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

            {/* Compact KPI Strip */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 pt-1">
              <div className="p-3 rounded-xl bg-orange-50/70 dark:bg-orange-950/30 border border-orange-200/70 dark:border-orange-900/50">
                <div className="text-[11px] font-bold text-slate-500">کارت‌های تولید یکپارچه</div>
                <div className="text-base font-black text-orange-700 dark:text-orange-300 font-mono mt-0.5">
                  {productionArchiveStats.unifiedCardsCount.toLocaleString('fa-IR')}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-indigo-50/70 dark:bg-indigo-950/30 border border-indigo-200/70 dark:border-indigo-900/50">
                <div className="text-[11px] font-bold text-slate-500">کل اسناد تبدیل‌شده (۶۰ تا ۸۰)</div>
                <div className="text-base font-black text-indigo-700 dark:text-indigo-300 font-mono mt-0.5">
                  {productionArchiveStats.totalRawDocs.toLocaleString('fa-IR')}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200/70 dark:border-emerald-900/50">
                <div className="text-[11px] font-bold text-slate-500">مجموع تولید ثبت‌شده (Kg)</div>
                <div className="text-base font-black text-emerald-700 dark:text-emerald-300 font-mono mt-0.5" dir="ltr">
                  {productionArchiveStats.totalProducedKg.toLocaleString('fa-IR')}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-rose-50/70 dark:bg-rose-950/30 border border-rose-200/70 dark:border-rose-900/50">
                <div className="text-[11px] font-bold text-slate-500">مجموع مواد مصرفی (Kg)</div>
                <div className="text-base font-black text-rose-700 dark:text-rose-300 font-mono mt-0.5" dir="ltr">
                  {productionArchiveStats.totalConsumedKg.toLocaleString('fa-IR')}
                </div>
              </div>
            </div>

            {/* View Mode Tabs & Filters */}
            <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-1.5 bg-slate-100 dark:bg-slate-800 p-1 rounded-xl w-full xl:w-auto">
                <button
                  type="button"
                  onClick={() => setArchiveViewMode('UNIFIED')}
                  className={`flex-1 xl:flex-none min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-black transition-colors cursor-pointer ${
                    archiveViewMode === 'UNIFIED'
                      ? 'bg-white dark:bg-slate-900 text-orange-600 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  کارت‌های یکپارچه ({filteredVouchers.length.toLocaleString('fa-IR')})
                </button>
                <button
                  type="button"
                  onClick={() => setArchiveViewMode('RAW_DOCS')}
                  className={`flex-1 xl:flex-none min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-black transition-colors cursor-pointer ${
                    archiveViewMode === 'RAW_DOCS'
                      ? 'bg-white dark:bg-slate-900 text-indigo-600 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  بایگانی ریز اسناد سایان (۶۰ تا ۸۰)
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={archiveLineFilter}
                  onChange={e => setArchiveLineFilter(e.target.value)}
                  className="min-h-[38px] px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-bold"
                >
                  <option value="ALL">همه خطوط تولید</option>
                  {lines.map(l => (
                    <option key={l.id} value={l.id}>{l.name}</option>
                  ))}
                </select>

                <select
                  value={archiveOpFilter}
                  onChange={e => setArchiveOpFilter(e.target.value)}
                  className="min-h-[38px] px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-bold"
                >
                  {(() => {
                    const opMap = new Map<string, string>();
                    for (const op of SAYAN_PROD_OP_OPTIONS) opMap.set(op.code, op.label);
                    for (const v of erpState.productionVouchers || []) {
                      const rawOp = String((v as any).sayanOpCode || '').trim();
                      if (rawOp && !opMap.has(rawOp)) {
                        opMap.set(rawOp, `${rawOp} — ${(v as any).sayanOpTitle || `عملیات ${rawOp}`}`);
                      }
                      for (const sd of v.sayanSourceDocs || []) {
                        const sdOp = String(sd.opCode || '').trim();
                        if (sdOp && !opMap.has(sdOp)) {
                          opMap.set(sdOp, `${sdOp} — ${sd.opTitle || `عملیات ${sdOp}`}`);
                        }
                      }
                    }
                    const sortedOps = Array.from(opMap.entries())
                      .map(([code, label]) => ({ code, label }))
                      .sort((a, b) => (Number(a.code) || 0) - (Number(b.code) || 0));
                    return (
                      <>
                        <option value="ALL">همه عملیات‌های تولید ({sortedOps.length.toLocaleString('fa-IR')})</option>
                        {sortedOps.map(op => (
                          <option key={op.code} value={op.code}>{op.label}</option>
                        ))}
                      </>
                    );
                  })()}
                </select>

                <select
                  value={archiveSourceFilter}
                  onChange={e => setArchiveSourceFilter(e.target.value as any)}
                  className="min-h-[38px] px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-bold"
                >
                  <option value="ALL">همه منابع</option>
                  <option value="SAYAN">تبدیل‌شده از سایان</option>
                  <option value="DELKAM">ثبت مستقیم دلکام</option>
                </select>

                <select
                  value={archiveGradeFilter}
                  onChange={e => setArchiveGradeFilter(e.target.value as any)}
                  className="min-h-[38px] px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-bold"
                >
                  <option value="ALL">همه درجه‌ها</option>
                  <option value="A">درجه A</option>
                  <option value="B">درجه B</option>
                  <option value="C">درجه C</option>
                </select>

                <div className="relative flex-1 sm:flex-none min-w-[200px]">
                  <Search size={14} className="absolute right-3 top-3 text-slate-400" />
                  <input
                    type="text"
                    placeholder="جستجو: شماره کارت، کد بایگانی، کد فرعی، محصول، خط..."
                    value={archiveSearch}
                    onChange={e => setArchiveSearch(e.target.value)}
                    className="w-full sm:w-72 min-h-[38px] pr-8 pl-7 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-bold"
                  />
                  {archiveSearch && (
                    <button
                      type="button"
                      onClick={() => setArchiveSearch('')}
                      className="absolute left-2 top-2.5 text-slate-400 hover:text-slate-600 cursor-pointer"
                      title="پاک کردن جستجو"
                    >
                      <X size={14} />
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* VIEW 1: UNIFIED SINGLE-STAGE PRODUCTION CARDS & VOUCHERS */}
          {archiveViewMode === 'UNIFIED' && (
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden">
              {/* Desktop Enterprise Table */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-right text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-800/60 font-black text-slate-600 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="p-3">سند / کارت تولید</th>
                      <th className="p-3">خط تولید</th>
                      <th className="p-3">محصول / شرح عملیات</th>
                      <th className="p-3 text-center">تولید خالص (Kg)</th>
                      <th className="p-3 text-center">مصرف مواد (Kg)</th>
                      <th className="p-3 text-center">راندمان / ضایعات</th>
                      <th className="p-3 text-center">تاریخ و ساعت</th>
                      <th className="p-3 text-center">منبع / وضعیت</th>
                      <th className="p-3 text-center">عملیات</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {pagedUnifiedVouchers.map(v => {
                      const isSayan = Boolean(v.sayanSource || String(v.id || '').startsWith('prdv_sayan_'));
                      const linkedCount = v.sayanLinkedDocs?.length || 0;
                      const consumedKg = Number(v.totalConsumedKg || 0);
                      const wasteKg = Number(v.wasteQtyKg || 0);
                      return (
                        <tr
                          key={v.id}
                          onClick={() => {
                            setSelectedVoucherForView(null);
                            onOpenDocumentWindow?.({
                              docType: 'production_voucher',
                              docId: v.id,
                              title: `سند تولید ${v.lineName || ''}`,
                              docNumber: v.sayanProductionCardNo ? String(v.sayanProductionCardNo) : String(v.voucherNo || '')
                            });
                          }}
                          title="کلیک برای باز کردن و ویرایش سند تولید در پنجره مستقل"
                          className="hover:bg-indigo-50/40 dark:hover:bg-slate-800/50 cursor-pointer transition-colors"
                        >
                          <td className="p-3">
                            <div className="font-mono font-black text-orange-600">
                              {v.sayanProductionCardNo ? `کارت #${v.sayanProductionCardNo}` : v.voucherNo}
                            </div>
                            <div className="text-[10px] font-mono text-slate-400 mt-0.5">
                              بایگانی: {v.archiveCode}
                              {v.sayanSubCode ? ` • فرعی: ${v.sayanSubCode}` : ''}
                            </div>
                          </td>
                          <td className="p-3">
                            <div className="font-bold text-slate-800 dark:text-slate-200">{v.lineName}</div>
                            {v.sayanOpTitle && (
                              <div className="text-[10px] text-slate-400 mt-0.5 truncate max-w-[180px]" title={v.sayanOpTitle}>
                                {v.sayanOpTitle}
                              </div>
                            )}
                          </td>
                          <td className="p-3">
                            <div className="font-bold text-slate-800 dark:text-slate-100">{v.itemName}</div>
                            {v.itemCode && (
                              <div className="text-[10px] font-mono text-slate-400 mt-0.5">{v.itemCode}</div>
                            )}
                          </td>
                          <td className="p-3 text-center font-mono font-black text-emerald-600" dir="ltr">
                            {Number(v.totalNetWeightKg || 0).toLocaleString('fa-IR')}
                          </td>
                          <td className="p-3 text-center font-mono font-bold text-rose-600" dir="ltr">
                            {consumedKg > 0 ? consumedKg.toLocaleString('fa-IR') : '—'}
                          </td>
                          <td className="p-3 text-center">
                            {v.yieldPercent !== undefined ? (
                              <div className="font-mono text-[11px] font-black text-indigo-600" dir="ltr">
                                {v.yieldPercent}%
                              </div>
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                            {wasteKg > 0 && (
                              <div className="text-[10px] font-mono text-amber-600" dir="ltr">
                                پرت: {wasteKg.toLocaleString('fa-IR')}
                              </div>
                            )}
                          </td>
                          <td className="p-3 text-center">
                            <div className="font-bold font-mono">{v.dateJalali}</div>
                            <div className="text-[10px] text-slate-400 font-mono">{v.timeExact}</div>
                          </td>
                          <td className="p-3 text-center">
                            <div className="flex flex-col items-center gap-0.5">
                              <span className={`text-[10px] font-black px-2 py-0.5 rounded-md ${
                                isSayan
                                  ? 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/40 dark:text-indigo-300'
                                  : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
                              }`}>
                                {isSayan ? `سایان (${linkedCount > 1 ? `${linkedCount} سند ادغام‌شده` : `عملیات ${v.sayanOpCode || '—'}`})` : 'دلکام'}
                              </span>
                              {!isSayan && v.sayanSyncStatus && (
                                <span
                                  className={`text-[9px] font-black px-1.5 py-0.5 rounded ${
                                    v.sayanSyncStatus === 'SYNCED'
                                      ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
                                      : v.sayanSyncStatus === 'DRY_RUN_READY'
                                      ? 'bg-sky-100 text-sky-700 dark:bg-sky-950/50 dark:text-sky-300'
                                      : 'bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300'
                                  }`}
                                  title={v.sayanSyncError || ''}
                                >
                                  {v.sayanSyncStatus === 'SYNCED'
                                    ? `ثبت‌شده در سایان${v.sayanOutputDocNo ? ` #${v.sayanOutputDocNo}` : ''}`
                                    : v.sayanSyncStatus === 'DRY_RUN_READY'
                                    ? 'آزمایشی (DRY RUN)'
                                    : v.sayanSyncStatus === 'PENDING_SCHEMA_MAPPING'
                                    ? 'نیازمند مپینگ جداول'
                                    : 'در صف ارسال به سایان'}
                                </span>
                              )}
                              <span className="text-[10px] text-slate-500">
                                {v.status === 'DELIVERED_TO_WAREHOUSE'
                                  ? `تحویل به ${v.deliveredWarehouseName || 'انبار'}`
                                  : v.warehouseName || 'انبار تولید'}
                              </span>
                            </div>
                          </td>
                          <td className="p-3 text-center" onClick={e => e.stopPropagation()}>
                            <div className="flex items-center justify-center gap-1.5">
                              {!isSayan && v.sayanSyncStatus !== 'SYNCED' && (
                                <button
                                  type="button"
                                  disabled={syncingVoucherId === v.id}
                                  onClick={e => {
                                    e.stopPropagation();
                                    handleSyncVoucherToSayan(v);
                                  }}
                                  className="px-2 py-1.5 rounded-lg bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 text-[10px] font-black inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                                  title="ارسال / تلاش مجدد ثبت این سند تولید در سایان (بدون فیلدهای اضافه دلکام)"
                                >
                                  <RefreshCw size={11} className={syncingVoucherId === v.id ? 'animate-spin' : ''} />
                                  ارسال سایان
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={e => {
                                  e.stopPropagation();
                                  setSelectedVoucherForView(v);
                                }}
                                className="px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-orange-50 hover:text-orange-700 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Eye size={13} />
                                <span>جزئیات</span>
                              </button>
                              {!isSayan && (v.status === 'IN_PRODUCTION_WAREHOUSE' || v.status === 'PENDING_WAREHOUSE_DELIVERY') && openSubViewTab && (
                                <button
                                  type="button"
                                  onClick={e => {
                                    e.stopPropagation();
                                    openSubViewTab('wh_production_delivery');
                                  }}
                                  className="px-2.5 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-700 text-white text-xs font-black inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <Truck size={13} />
                                  <span>تحویل</span>
                                </button>
                              )}
                              {canDeleteManualVoucher(v) && (
                                <button
                                  type="button"
                                  onClick={e => {
                                    e.stopPropagation();
                                    setVoucherToDelete(v);
                                  }}
                                  className="px-2 py-1.5 rounded-lg bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 hover:bg-rose-100 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                                  title="حذف دائمی این سند دستی/تستی دلکام"
                                >
                                  <Trash2 size={13} />
                                  <span>حذف</span>
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                    {pagedUnifiedVouchers.length === 0 && (
                      <tr>
                        <td colSpan={9} className="p-10 text-center text-slate-400 font-bold">
                          هیچ سند تولیدی یافت نشد. برای دریافت کل تولیدهای سایان روی «کانورت کامل تولید از سایان» کلیک کنید.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              {/* Mobile Web & Android Touch-Friendly Cards */}
              <div className="md:hidden divide-y divide-slate-100 dark:divide-slate-800">
                {pagedUnifiedVouchers.map(v => {
                  const isSayan = Boolean(v.sayanSource || String(v.id || '').startsWith('prdv_sayan_'));
                  const consumedKg = Number(v.totalConsumedKg || 0);
                  return (
                    <div key={v.id} className="p-3.5 space-y-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-mono font-black text-xs text-orange-600">
                            {v.sayanProductionCardNo ? `کارت تولید #${v.sayanProductionCardNo}` : `سند ${v.voucherNo}`}
                            <span className="text-slate-400 font-normal mr-1.5">({v.archiveCode})</span>
                          </div>
                          <div className="font-black text-sm text-slate-800 dark:text-slate-100 mt-0.5 truncate">
                            {v.itemName}
                          </div>
                          <div className="text-[11px] text-slate-500 mt-0.5">{v.lineName}</div>
                        </div>
                        <div className="text-left shrink-0">
                          <div className="font-mono text-xs font-bold text-slate-700 dark:text-slate-300">{v.dateJalali}</div>
                          <div className="font-mono text-[10px] text-slate-400">{v.timeExact}</div>
                        </div>
                      </div>

                      <div className="grid grid-cols-3 gap-2 text-center bg-slate-50 dark:bg-slate-800/50 rounded-xl p-2 text-[11px]">
                        <div>
                          <div className="text-slate-400 text-[10px]">تولید (Kg)</div>
                          <div className="font-mono font-black text-emerald-600" dir="ltr">
                            {Number(v.totalNetWeightKg || 0).toLocaleString('fa-IR')}
                          </div>
                        </div>
                        <div>
                          <div className="text-slate-400 text-[10px]">مصرف (Kg)</div>
                          <div className="font-mono font-black text-rose-600" dir="ltr">
                            {consumedKg > 0 ? consumedKg.toLocaleString('fa-IR') : '—'}
                          </div>
                        </div>
                        <div>
                          <div className="text-slate-400 text-[10px]">راندمان</div>
                          <div className="font-mono font-black text-indigo-600" dir="ltr">
                            {v.yieldPercent !== undefined ? `${v.yieldPercent}%` : '—'}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[10px] font-bold text-slate-500">
                          {isSayan ? `${v.sayanLinkedDocs?.length || 1} سند سایان • ${v.warehouseName || 'انبار تولید'}` : 'ثبت مستقیم دلکام'}
                        </span>
                        <div className="flex items-center gap-1.5">
                          {canDeleteManualVoucher(v) && (
                            <button
                              type="button"
                              onClick={() => setVoucherToDelete(v)}
                              className="min-h-[40px] px-3 py-1.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 text-xs font-black inline-flex items-center gap-1 cursor-pointer"
                              title="حذف دائمی سند دستی/تستی"
                            >
                              <Trash2 size={14} />
                              <span>حذف</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setSelectedVoucherForView(v)}
                            className="min-h-[40px] px-3.5 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-100 text-xs font-black inline-flex items-center gap-1.5 cursor-pointer"
                          >
                            <Eye size={14} />
                            <span>جزئیات کامل</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
                {pagedUnifiedVouchers.length === 0 && (
                  <div className="p-8 text-center text-xs text-slate-400 font-bold">
                    هیچ سند تولیدی یافت نشد.
                  </div>
                )}
              </div>
            </div>
          )}

          {/* VIEW 2: FULL FLAT ARCHIVE OF ALL 16 SAYAN PRODUCTION OPERATIONS (60..80) */}
          {archiveViewMode === 'RAW_DOCS' && (
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden">
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-right text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-800/60 font-black text-slate-600 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="p-3">کد بایگانی</th>
                      <th className="p-3">شماره</th>
                      <th className="p-3">کد فرعی</th>
                      <th className="p-3">عملیات تولید</th>
                      <th className="p-3">انبار</th>
                      <th className="p-3">تاریخ و ساعت</th>
                      <th className="p-3">ارجاع / کارت تولید</th>
                      <th className="p-3">کالا / اقلام</th>
                      <th className="p-3 text-center">مقدار (Kg)</th>
                      <th className="p-3 text-center">مشاهده</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {pagedRawDocs.map(row => (
                      <tr key={row.key} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/30 transition-colors">
                        <td className="p-3 font-mono font-bold text-slate-700 dark:text-slate-200">{row.archiveCode}</td>
                        <td className="p-3 font-mono font-black text-orange-600">{row.docNo}</td>
                        <td className="p-3 font-mono text-slate-500">{row.subCode || '—'}</td>
                        <td className="p-3">
                          <span className="font-mono text-[10px] font-black px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 ml-1.5">
                            {row.opCode}
                          </span>
                          <span className="font-bold text-slate-800 dark:text-slate-100">{row.opTitle}</span>
                        </td>
                        <td className="p-3 text-slate-600 dark:text-slate-300">
                          {row.warehouseName} ({row.warehouseCode})
                        </td>
                        <td className="p-3 font-mono">
                          <div className="font-bold">{row.dateJalali}</div>
                          <div className="text-[10px] text-slate-400">{row.timeExact}</div>
                        </td>
                        <td className="p-3 text-slate-600 dark:text-slate-300 max-w-[200px] truncate" title={row.referenceText}>
                          {row.referenceText || '—'}
                        </td>
                        <td className="p-3 font-bold text-slate-800 dark:text-slate-200 max-w-[220px] truncate" title={row.itemSummary}>
                          {row.itemSummary}
                        </td>
                        <td className="p-3 text-center font-mono font-black text-emerald-600" dir="ltr">
                          {row.totalQty.toLocaleString('fa-IR')}
                        </td>
                        <td className="p-3 text-center">
                          <button
                            type="button"
                            onClick={() => setSelectedVoucherForView(row.parentVoucher)}
                            className="px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-indigo-50 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Eye size={13} />
                            <span>سند</span>
                          </button>
                        </td>
                      </tr>
                    ))}
                    {pagedRawDocs.length === 0 && (
                      <tr>
                        <td colSpan={10} className="p-10 text-center text-slate-400 font-bold">
                          سندی در بایگانی اسناد تولید یافت نشد.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              <div className="md:hidden divide-y divide-slate-100 dark:divide-slate-800">
                {pagedRawDocs.map(row => (
                  <div key={row.key} className="p-3.5 space-y-1.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-black text-slate-800 dark:text-slate-100">
                        <span className="font-mono text-orange-600 ml-1">[{row.opCode}]</span>
                        {row.opTitle}
                      </span>
                      <span className="font-mono text-[11px] font-black text-emerald-600" dir="ltr">
                        {row.totalQty.toLocaleString('fa-IR')} Kg
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-600 dark:text-slate-300 font-bold">{row.itemSummary}</div>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-500">
                      <span className="font-mono">بایگانی: {row.archiveCode} • ش: {row.docNo}{row.subCode ? ` • فرعی: ${row.subCode}` : ''}</span>
                      <span className="font-mono">{row.dateJalali} {row.timeExact}</span>
                    </div>
                    <div className="flex items-center justify-between pt-1">
                      <span className="text-[10px] text-slate-400 truncate max-w-[65%]">{row.referenceText || row.warehouseName}</span>
                      <button
                        type="button"
                        onClick={() => setSelectedVoucherForView(row.parentVoucher)}
                        className="min-h-[38px] px-3 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 font-black text-[11px] cursor-pointer"
                      >
                        مشاهده کارت
                      </button>
                    </div>
                  </div>
                ))}
                {pagedRawDocs.length === 0 && (
                  <div className="p-8 text-center text-xs text-slate-400 font-bold">سندی یافت نشد.</div>
                )}
              </div>
            </div>
          )}

          {/* Fast Pagination Bar (for 14,527+ rows across Desktop, Mobile & Android) */}
          {activeArchiveTotalCount > ARCHIVE_PAGE_SIZE && (
            <div className="flex flex-wrap items-center justify-between gap-2 bg-white dark:bg-slate-900 px-4 py-3 rounded-2xl border border-slate-200 dark:border-slate-800 text-xs">
              <div className="font-bold text-slate-500">
                نمایش {((safeArchivePage - 1) * ARCHIVE_PAGE_SIZE + 1).toLocaleString('fa-IR')} تا{' '}
                {Math.min(safeArchivePage * ARCHIVE_PAGE_SIZE, activeArchiveTotalCount).toLocaleString('fa-IR')} از{' '}
                <strong className="text-slate-800 dark:text-slate-100">{activeArchiveTotalCount.toLocaleString('fa-IR')}</strong> ردیف
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setArchivePage(1)}
                  disabled={safeArchivePage <= 1}
                  className="min-h-[38px] px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 font-bold disabled:opacity-40 cursor-pointer"
                >
                  اول
                </button>
                <button
                  type="button"
                  onClick={() => setArchivePage(p => Math.max(1, p - 1))}
                  disabled={safeArchivePage <= 1}
                  className="min-h-[38px] px-3 py-1 rounded-lg border border-slate-200 dark:border-slate-700 font-bold disabled:opacity-40 cursor-pointer"
                >
                  قبلی
                </button>
                <span className="px-2.5 font-mono font-black text-slate-700 dark:text-slate-200">
                  {safeArchivePage.toLocaleString('fa-IR')} / {archiveTotalPages.toLocaleString('fa-IR')}
                </span>
                <button
                  type="button"
                  onClick={() => setArchivePage(p => Math.min(archiveTotalPages, p + 1))}
                  disabled={safeArchivePage >= archiveTotalPages}
                  className="min-h-[38px] px-3 py-1 rounded-lg border border-slate-200 dark:border-slate-700 font-bold disabled:opacity-40 cursor-pointer"
                >
                  بعدی
                </button>
                <button
                  type="button"
                  onClick={() => setArchivePage(archiveTotalPages)}
                  disabled={safeArchivePage >= archiveTotalPages}
                  className="min-h-[38px] px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 font-bold disabled:opacity-40 cursor-pointer"
                >
                  آخر
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* --------------------------------------------------------------------------------- */}
      {/* 5. SUBVIEW: PRD_BOM (تعریف فرمول‌های تولید BOM) */}
      {/* --------------------------------------------------------------------------------- */}
      {activeSubView === 'prd_bom' && (
        <div className="flex-1 min-h-0 block p-2.5 sm:p-4 pb-32 lg:pb-10 space-y-3 sm:space-y-4 overflow-y-auto overflow-x-hidden overscroll-y-contain custom-scrollbar touch-pan-y">
          {/* Top BOM Header */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white dark:bg-slate-900 p-3.5 sm:p-4 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm">
            <div className="min-w-0">
              <h2 className="text-[13px] sm:text-sm font-black text-slate-800 dark:text-slate-100 flex items-center gap-2 leading-snug">
                <Sparkles className="w-5 h-5 text-orange-600 shrink-0" />
                <span>مهندسی فرمول‌های ساخت و تولید (BOM) و آنالیز بهای تمام‌شده</span>
              </h2>
              <p className="text-[11px] sm:text-xs text-slate-500 mt-1 leading-relaxed">
                تعریف ساختار محصول، تخصیص مواد اولیه (POY)، روغن اسپین فینیش، کارتن و دوک، ضایعات استاندارد و سربار کارخانه
              </p>
            </div>
            <div className="grid grid-cols-1 sm:flex sm:flex-wrap items-stretch sm:items-center gap-2 w-full sm:w-auto shrink-0">
              {canSyncSayan && onSyncSayanProduction && (
                <button
                  type="button"
                  onClick={() => onSyncSayanProduction({ mode: 'full', resetBeforeSync: true, enableLiveSync: true })}
                  disabled={syncingSayanProduction}
                  title="پاکسازی کش قبلی تولید و فرمول‌ها و بارگذاری مجدد از سایان"
                  className="min-h-[42px] sm:min-h-[40px] px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-black flex items-center justify-center gap-1.5 shadow-sm transition-colors cursor-pointer disabled:opacity-60"
                >
                  <RefreshCw size={14} className={syncingSayanProduction ? 'animate-spin shrink-0' : 'shrink-0'} />
                  <span className="truncate">{syncingSayanProduction ? 'در حال پاکسازی و کانورت...' : 'کانورت خام فرمول و تولید سایان'}</span>
                </button>
              )}
              <div className="grid grid-cols-2 sm:flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const targetBom = filteredBoms[0] || allBoms[0];
                    if (targetBom) {
                      setSimulationBom(targetBom);
                      setShowSimulationModal(true);
                    } else {
                      showToast?.('error', 'ابتدا باید حداقل یک فرمول ساخت (BOM) تعریف نمایید');
                    }
                  }}
                  className="min-h-[42px] sm:min-h-[40px] px-3 py-2 bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 hover:bg-indigo-100 rounded-xl text-xs font-black flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                  title="شبیه‌سازی سفارش تولید و محاسبه مواد مورد نیاز"
                >
                  <Calculator size={15} className="shrink-0" />
                  <span className="truncate">شبیه‌سازی بچ</span>
                </button>
                <button
                  type="button"
                  onClick={handleOpenAddBom}
                  className="min-h-[42px] sm:min-h-[40px] px-3.5 py-2 bg-orange-600 hover:bg-orange-700 text-white rounded-xl text-xs font-black flex items-center justify-center gap-1.5 shadow-sm transition-colors cursor-pointer"
                >
                  <Plus size={15} className="shrink-0" />
                  <span className="truncate">فرمول جدید (BOM)</span>
                </button>
              </div>
            </div>
          </div>

          {/* Search & Filter Bar (Full-width stacked on Mobile/Android, single row on Desktop) */}
          <div className="bg-white dark:bg-slate-900 p-3 sm:p-3.5 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3">
            <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 w-full sm:w-auto flex-1 min-w-0">
              <div className="relative w-full sm:max-w-sm lg:max-w-md min-w-0">
                <Search size={16} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
                <input
                  type="text"
                  placeholder="جستجو در کد، عنوان فرمول یا نام کالا..."
                  value={bomSearch}
                  onChange={e => setBomSearch(e.target.value)}
                  className="w-full min-h-[44px] sm:min-h-[40px] pr-10 pl-9 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-[13px] sm:text-xs font-bold text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-orange-500 focus:bg-white dark:focus:bg-slate-900 transition-colors"
                />
                {bomSearch && (
                  <button
                    type="button"
                    onClick={() => setBomSearch('')}
                    className="absolute left-2 top-1/2 -translate-y-1/2 w-7 h-7 rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 dark:hover:bg-slate-700 cursor-pointer"
                    title="پاک کردن جستجو"
                  >
                    <X size={14} />
                  </button>
                )}
              </div>

              {bomFilterProductOptions.length > 0 && (
                <div className="flex items-center gap-2 w-full sm:w-auto min-w-0">
                  <Filter size={15} className="text-slate-400 shrink-0" />
                  <select
                    value={bomProductFilter}
                    onChange={e => setBomProductFilter(e.target.value)}
                    className="w-full sm:w-auto sm:max-w-[260px] min-w-0 min-h-[44px] sm:min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-[13px] sm:text-xs font-bold text-slate-800 dark:text-slate-100 focus:outline-none focus:border-orange-500"
                  >
                    <option value="ALL">تمام محصولات نهایی</option>
                    {bomFilterProductOptions.map(y => (
                      <option key={y.id} value={y.id}>{y.code} — {y.name}</option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            <div className="text-slate-500 dark:text-slate-400 text-[11px] font-bold flex items-center justify-between sm:justify-end gap-1.5 shrink-0 border-t border-slate-100 dark:border-slate-800 pt-2 sm:border-t-0 sm:pt-0">
              <span>تعداد فرمول‌ها:</span>
              <span className="font-mono font-black text-slate-800 dark:text-slate-100 bg-slate-100 dark:bg-slate-800 px-2 py-0.5 rounded-lg">
                {filteredBoms.length} از {allBoms.length}
              </span>
            </div>
          </div>

          {/* BOM Table / Loading / Error / Empty State */}
          {allBoms.length === 0 && isSyncing ? (
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-indigo-200 dark:border-indigo-900 p-10 text-center space-y-3">
              <div className="w-14 h-14 rounded-2xl bg-indigo-50 dark:bg-indigo-950/50 text-indigo-600 dark:text-indigo-400 border border-indigo-200 dark:border-indigo-800 flex items-center justify-center mx-auto">
                <RefreshCw size={26} className="animate-spin" />
              </div>
              <h3 className="font-black text-sm text-slate-800 dark:text-slate-100">
                در حال دریافت فرمول‌های ساخت (BOM) از سرور مرکزی...
              </h3>
              <p className="text-xs text-slate-500 max-w-md mx-auto leading-relaxed">
                لطفاً چند لحظه شکیبا باشید؛ تا پایان دریافت اطلاعات، عدد صفر نمایش داده شده به معنی خالی بودن دیتابیس نیست.
              </p>
            </div>
          ) : allBoms.length === 0 && syncError ? (
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-rose-200 dark:border-rose-900 p-10 text-center space-y-3">
              <div className="w-14 h-14 rounded-2xl bg-rose-50 dark:bg-rose-950/50 text-rose-600 dark:text-rose-400 border border-rose-200 dark:border-rose-800 flex items-center justify-center mx-auto">
                <AlertCircle size={26} />
              </div>
              <h3 className="font-black text-sm text-slate-800 dark:text-slate-100">
                خطا در دریافت فرمول‌های ساخت (BOM) از سرور مرکزی
              </h3>
              <p className="text-xs text-rose-600 dark:text-rose-300 font-bold max-w-md mx-auto leading-relaxed">
                {syncError}
              </p>
              {onRetrySync && (
                <button
                  type="button"
                  onClick={onRetrySync}
                  className="min-h-[40px] px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-black inline-flex items-center gap-1.5 shadow-sm transition-colors cursor-pointer"
                >
                  <RefreshCw size={14} />
                  <span>تلاش مجدد همگام‌سازی</span>
                </button>
              )}
            </div>
          ) : allBoms.length === 0 ? (
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-dashed border-slate-300 dark:border-slate-800 p-10 text-center space-y-3">
              <div className="w-14 h-14 rounded-2xl bg-orange-50 dark:bg-orange-950/40 text-orange-600 border border-orange-200 dark:border-orange-800 flex items-center justify-center mx-auto">
                <Sparkles size={28} />
              </div>
              <h3 className="font-black text-sm text-slate-800 dark:text-slate-100">
                هیچ فرمول ساختی (BOM) برای این شرکت ثبت نشده است
              </h3>
              <p className="text-xs text-slate-500 max-w-md mx-auto leading-relaxed">
                دیتابیس در وضعیت کاملاً خام قرار دارد. می‌توانید با کلیک بر روی دکمه زیر، اولین فرمول تولید، وزن دوک و کارتن و تخصیص چندکالایی کارخانه خود را تعریف فرمایید.
              </p>
              <button
                onClick={handleOpenAddBom}
                className="px-5 py-2.5 bg-orange-600 hover:bg-orange-700 text-white rounded-xl text-xs font-black inline-flex items-center gap-1.5 shadow-sm transition-colors cursor-pointer"
              >
                <Plus size={15} />
                <span>تعریف اولین فرمول ساخت (BOM)</span>
              </button>
            </div>
          ) : (
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden">
              {/* Mobile & Android Card List (zero horizontal scroll across 13 columns) */}
              <div className="md:hidden divide-y divide-slate-100 dark:divide-slate-800">
                {paginatedBoms.map(bom => {
                  const conesVal = bom.defaultConesPerCarton ?? 6;
                  let bomLiveEval = bomEvalCache.get(bom.id);
                  if (!bomLiveEval) {
                    bomLiveEval = evaluateBomCostAndConsumption({
                      bom,
                      items: erpState.items || [],
                      waccMap: itemWaccMap,
                      batchNetWeightKg: 23.5,
                      batchCartonsCount: 1,
                      batchConesCount: conesVal
                    });
                    bomEvalCache.set(bom.id, bomLiveEval);
                  }
                  const grandTotal = bomLiveEval.cogmPerKgRials;
                  const assignedItems = bomAssignedItemsMap.get(bom.id) || [];
                  const cartonGramsVal = bom.cartonWeightGrams ?? 1450;
                  const coneGramsVal = bom.coneWeightGrams ?? 110;
                  return (
                    <div key={bom.id} className="p-3.5 space-y-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-mono font-black text-xs text-orange-600">{bom.code}</span>
                            <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-mono text-[10px] font-bold text-slate-600 dark:text-slate-300">
                              {bom.version || 'V1.0'}
                            </span>
                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-black ${bom.status === 'ACTIVE' || !bom.status ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300' : 'bg-slate-100 text-slate-500'}`}>
                              {bom.status === 'ACTIVE' || !bom.status ? 'فعال' : 'پیش‌نویس'}
                            </span>
                          </div>
                          <div className="font-black text-[13px] text-slate-800 dark:text-slate-100 mt-1 leading-snug">
                            {bom.title}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleToggleBomTareLock(bom)}
                          className={`min-h-[34px] px-2.5 rounded-xl text-[10px] font-black inline-flex items-center gap-1 border shrink-0 cursor-pointer ${
                            bom.isTareLocked
                              ? 'bg-amber-50 text-amber-700 border-amber-300 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800'
                              : 'bg-slate-50 text-slate-500 border-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700'
                          }`}
                        >
                          {bom.isTareLocked ? <Lock size={11} /> : <Unlock size={11} />}
                          <span>{bom.isTareLocked ? 'قفل' : 'آزاد'}</span>
                        </button>
                      </div>

                      {assignedItems.length > 0 ? (
                        <div className="flex flex-wrap gap-1">
                          {assignedItems.slice(0, 3).map(ai => (
                            <span
                              key={ai.id}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[10px] font-bold text-slate-700 dark:text-slate-200"
                            >
                              <span className="font-mono text-orange-600">{ai.code}</span>
                              <span className="truncate max-w-[140px]">{ai.name}</span>
                            </span>
                          ))}
                          {assignedItems.length > 3 && (
                            <span className="px-2 py-0.5 rounded-lg bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 text-[10px] font-black">
                              +{assignedItems.length - 3} کالا
                            </span>
                          )}
                        </div>
                      ) : (
                        bom.finishedItemName && (
                          <div className="text-[11px] text-slate-500 font-bold">
                            {bom.finishedItemCode ? `${bom.finishedItemCode} — ` : ''}{bom.finishedItemName}
                          </div>
                        )
                      )}

                      <div className="grid grid-cols-3 gap-1.5 text-center bg-slate-50 dark:bg-slate-800/50 rounded-xl p-2 border border-slate-100 dark:border-slate-800">
                        <div>
                          <div className="text-[10px] text-slate-400 font-bold">اقلام / دوک</div>
                          <div className="font-mono font-black text-[11px] text-slate-800 dark:text-slate-100 mt-0.5">
                            {(bom.components || []).length} / {conesVal}
                          </div>
                        </div>
                        <div>
                          <div className="text-[10px] text-slate-400 font-bold">ضایعات</div>
                          <div className="font-mono font-black text-[11px] text-amber-600 mt-0.5">
                            {bom.wastePercent}%
                          </div>
                        </div>
                        <div>
                          <div className="text-[10px] text-slate-400 font-bold">کارتن/دوک</div>
                          <div className="font-mono font-bold text-[10px] text-slate-700 dark:text-slate-200 mt-0.5" dir="ltr">
                            {cartonGramsVal}g/{coneGramsVal}g
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="text-[11px] text-slate-500 font-bold">بهای تمام‌شده هر کیلو:</span>
                        <span className={`font-mono font-black ${grandTotal > 0 ? 'text-emerald-600' : 'text-amber-600'}`} dir="ltr">
                          {grandTotal > 0 ? `${grandTotal.toLocaleString()} ریال` : 'بدون نرخ'}
                        </span>
                      </div>

                      <div className="grid grid-cols-4 gap-1.5 pt-1">
                        <button
                          type="button"
                          onClick={() => {
                            setSimulationBom(bom);
                            setShowSimulationModal(true);
                          }}
                          className="min-h-[40px] rounded-xl bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 flex items-center justify-center gap-1 text-[11px] font-black cursor-pointer"
                        >
                          <Calculator size={14} />
                          <span>بچ</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDuplicateBom(bom)}
                          className="min-h-[40px] rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 flex items-center justify-center gap-1 text-[11px] font-bold cursor-pointer"
                        >
                          <Copy size={14} />
                          <span>کپی</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleOpenEditBom(bom)}
                          className="min-h-[40px] rounded-xl bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800 flex items-center justify-center gap-1 text-[11px] font-black cursor-pointer"
                        >
                          <Edit2 size={14} />
                          <span>ویرایش</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteBom(bom.id)}
                          className="min-h-[40px] rounded-xl bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-300 border border-rose-200 dark:border-rose-800 flex items-center justify-center gap-1 text-[11px] font-black cursor-pointer"
                        >
                          <Trash2 size={14} />
                          <span>حذف</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
                {filteredBoms.length === 0 && (
                  <div className="p-8 text-center text-slate-400 text-xs font-bold">
                    فرمول ساختی مطابق فیلتر انتخابی یافت نشد.
                  </div>
                )}
              </div>

              {/* Desktop / Tablet Full 13-column Table */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-right text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-800/60 font-black text-slate-600 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="p-3">کد فرمول</th>
                      <th className="p-3">عنوان فرمول ساخت</th>
                      <th className="p-3">محصولات تخصیص‌یافته</th>
                      <th className="p-3 text-center">وزن دوک / کارتن و قفل</th>
                      <th className="p-3 text-center">نسخه</th>
                      <th className="p-3 text-center">تعداد اقلام</th>
                      <th className="p-3 text-center">ضایعات (%)</th>
                      <th className="p-3 text-center">بهای مواد (ریال)</th>
                      <th className="p-3 text-center">دستمزد مستقیم</th>
                      <th className="p-3 text-center">سربار ساخت</th>
                      <th className="p-3 text-center font-black text-emerald-600">بهای تمام‌شده هر کیلو</th>
                      <th className="p-3 text-center">وضعیت</th>
                      <th className="p-3 text-center">عملیات</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {paginatedBoms.map(bom => {
                      const conesVal = bom.defaultConesPerCarton ?? 6;
                      let bomLiveEval = bomEvalCache.get(bom.id);
                      if (!bomLiveEval) {
                        bomLiveEval = evaluateBomCostAndConsumption({
                          bom,
                          items: erpState.items || [],
                          waccMap: itemWaccMap,
                          batchNetWeightKg: 23.5,
                          batchCartonsCount: 1,
                          batchConesCount: conesVal
                        });
                        bomEvalCache.set(bom.id, bomLiveEval);
                      }
                      const totalMat = bomLiveEval.rawMaterialsCostPerKgRials;
                      const labor = bomLiveEval.directLaborPerKgRials;
                      const overhead = bomLiveEval.factoryOverheadPerKgRials;
                      const grandTotal = bomLiveEval.cogmPerKgRials;
                      const assignedItems = bomAssignedItemsMap.get(bom.id) || [];
                      const cartonGramsVal = bom.cartonWeightGrams ?? 1450;
                      const coneGramsVal = bom.coneWeightGrams ?? 110;

                      return (
                        <tr key={bom.id} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/30 transition-colors">
                          <td className="p-3 font-mono font-bold text-orange-600">{bom.code}</td>
                          <td className="p-3 font-bold text-slate-800 dark:text-slate-200">{bom.title}</td>
                          <td className="p-3">
                            {assignedItems.length > 0 ? (
                              <div className="flex flex-wrap gap-1 max-w-[240px]">
                                {assignedItems.slice(0, 3).map(ai => (
                                  <span
                                    key={ai.id}
                                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[10px] font-bold text-slate-700 dark:text-slate-200"
                                    title={`${ai.code} — ${ai.name}`}
                                  >
                                    <span className="font-mono text-orange-600">{ai.code}</span>
                                    <span className="truncate max-w-[110px]">{ai.name}</span>
                                  </span>
                                ))}
                                {assignedItems.length > 3 && (
                                  <span
                                    className="px-2 py-0.5 rounded-lg bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 text-[10px] font-black"
                                    title={assignedItems.map(x => `${x.code} - ${x.name}`).join(' | ')}
                                  >
                                    +{assignedItems.length - 3} کالای دیگر
                                  </span>
                                )}
                              </div>
                            ) : (
                              <div>
                                <span className="font-bold text-slate-700 dark:text-slate-300 block">{bom.finishedItemName || 'تخصیص داده نشده'}</span>
                                {bom.finishedItemCode && (
                                  <span className="font-mono text-[10px] text-slate-400">{bom.finishedItemCode}</span>
                                )}
                              </div>
                            )}
                          </td>
                          <td className="p-3 text-center">
                            <div className="flex flex-col items-center gap-1">
                              <span className="font-mono text-[10px] text-slate-600 dark:text-slate-300 font-bold">
                                {conesVal} دوک | {cartonGramsVal}g / {coneGramsVal}g
                              </span>
                              <button
                                type="button"
                                onClick={() => handleToggleBomTareLock(bom)}
                                className={`px-2 py-0.5 rounded-lg text-[10px] font-black inline-flex items-center gap-1 border transition-colors cursor-pointer ${
                                  bom.isTareLocked
                                    ? 'bg-amber-50 text-amber-700 border-amber-300 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800'
                                    : 'bg-slate-50 text-slate-500 border-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700 hover:bg-slate-100'
                                }`}
                                title={bom.isTareLocked ? 'کلیک برای باز کردن قفل وزن دوک و کارتن' : 'کلیک برای قفل کردن وزن دوک و کارتن روی باسکول'}
                              >
                                {bom.isTareLocked ? <Lock size={10} /> : <Unlock size={10} />}
                                <span>{bom.isTareLocked ? 'قفل' : 'آزاد'}</span>
                              </button>
                            </div>
                          </td>
                          <td className="p-3 text-center font-mono font-bold">
                            <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px]">{bom.version || 'V1.0'}</span>
                          </td>
                          <td className="p-3 text-center font-bold">
                            {(bom.components || []).length} قلم
                          </td>
                          <td className="p-3 text-center font-mono font-bold text-amber-600">
                            {bom.wastePercent}%
                          </td>
                          <td className="p-3 text-center font-mono font-bold text-slate-700 dark:text-slate-300" dir="ltr">
                            {totalMat.toLocaleString()}
                          </td>
                          <td className="p-3 text-center font-mono text-slate-500" dir="ltr">
                            {labor.toLocaleString()}
                          </td>
                          <td className="p-3 text-center font-mono text-slate-500" dir="ltr">
                            {overhead.toLocaleString()}
                          </td>
                          <td
                            className={`p-3 text-center font-mono font-black ${
                              grandTotal > 0
                                ? 'text-emerald-600 bg-emerald-50/40 dark:bg-emerald-950/20'
                                : 'text-amber-600 bg-amber-50/50 dark:bg-amber-950/20'
                            }`}
                            dir="ltr"
                          >
                            {grandTotal > 0 ? `${grandTotal.toLocaleString()} ریال` : 'بدون نرخ خرید/بها'}
                          </td>
                          <td className="p-3 text-center">
                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-black ${bom.status === 'ACTIVE' || !bom.status ? 'bg-emerald-50 text-emerald-600' : 'bg-slate-100 text-slate-500'}`}>
                              {bom.status === 'ACTIVE' || !bom.status ? 'فرمول فعال' : 'پیش‌نویس'}
                            </span>
                          </td>
                          <td className="p-3 text-center">
                            <div className="flex items-center justify-center gap-1">
                              <button
                                onClick={() => {
                                  setSimulationBom(bom);
                                  setShowSimulationModal(true);
                                }}
                                className="p-1.5 rounded-lg text-indigo-600 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 transition-colors"
                                title="شبیه‌سازی بچ تولید بر اساس این فرمول"
                              >
                                <Calculator size={14} />
                              </button>
                              <button
                                onClick={() => handleDuplicateBom(bom)}
                                className="p-1.5 rounded-lg text-slate-500 hover:text-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                                title="تکثیر / نسخه کپی"
                              >
                                <Copy size={14} />
                              </button>
                              <button
                                onClick={() => handleOpenEditBom(bom)}
                                className="p-1.5 rounded-lg text-blue-600 hover:bg-blue-50 dark:hover:bg-slate-800 transition-colors"
                                title="ویرایش فرمول، کالاهای متصل و وزن دوک/کارتن"
                              >
                                <Edit2 size={14} />
                              </button>
                              <button
                                onClick={() => handleDeleteBom(bom.id)}
                                className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-50 dark:hover:bg-slate-800 transition-colors"
                                title="حذف فرمول"
                              >
                                <Trash2 size={14} />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                    {filteredBoms.length === 0 && (
                      <tr>
                        <td colSpan={13} className="p-8 text-center text-slate-400 font-bold">
                          فرمول ساختی مطابق فیلتر انتخابی یافت نشد.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
              {totalBomPages > 1 && (
                <div className="px-3 sm:px-4 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 flex flex-col sm:flex-row items-center justify-between gap-2.5 text-xs">
                  <div className="text-slate-500 font-bold">
                    نمایش <span className="font-mono text-slate-800 dark:text-slate-100">{(safeBomPage - 1) * BOM_PAGE_SIZE + 1}</span> تا{' '}
                    <span className="font-mono text-slate-800 dark:text-slate-100">{Math.min(safeBomPage * BOM_PAGE_SIZE, filteredBoms.length)}</span> از{' '}
                    <span className="font-mono text-slate-800 dark:text-slate-100">{filteredBoms.length}</span> فرمول
                  </div>
                  <div className="flex items-center justify-center gap-2 w-full sm:w-auto">
                    <button
                      type="button"
                      disabled={safeBomPage <= 1}
                      onClick={() => setBomPage(p => Math.max(1, p - 1))}
                      className="flex-1 sm:flex-none min-h-[40px] sm:min-h-[36px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-black text-slate-700 dark:text-slate-200 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                    >
                      صفحه قبل
                    </button>
                    <span className="font-mono font-black text-slate-700 dark:text-slate-200 px-2 shrink-0">
                      {safeBomPage} / {totalBomPages}
                    </span>
                    <button
                      type="button"
                      disabled={safeBomPage >= totalBomPages}
                      onClick={() => setBomPage(p => Math.min(totalBomPages, p + 1))}
                      className="flex-1 sm:flex-none min-h-[40px] sm:min-h-[36px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-black text-slate-700 dark:text-slate-200 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                    >
                      صفحه بعد
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* --------------------------------------------------------------------------------- */}
      {/* MODAL: ADD / EDIT LINE */}
      {/* --------------------------------------------------------------------------------- */}
      {showAddLineModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 max-w-md w-full p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <h3 className="font-black text-sm text-slate-800 dark:text-slate-100">
                {lineForm.id ? 'ویرایش خط تولید' : 'تعریف خط تولید جدید'}
              </h3>
              <button onClick={() => setShowAddLineModal(false)} className="p-1 rounded-lg hover:bg-slate-100 text-slate-400">
                <X size={16} />
              </button>
            </div>
            <div className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-bold block mb-1">کد خط تولید</label>
                  <input
                    type="text"
                    value={lineForm.code}
                    onChange={e => setLineForm({ ...lineForm, code: e.target.value })}
                    placeholder="مثال: PL-05"
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono font-bold"
                  />
                </div>
                <div>
                  <label className="font-bold block mb-1">پیشوند کد ارجاع (اختیاری)</label>
                  <input
                    type="text"
                    value={lineForm.referencePrefix || ''}
                    onChange={e => setLineForm({ ...lineForm, referencePrefix: e.target.value.toUpperCase() })}
                    placeholder={`خودکار: ${deriveLineReferencePrefix(lineForm.name, lineForm.code)}`}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono font-bold uppercase"
                    dir="ltr"
                  />
                </div>
              </div>
              <div>
                <label className="font-bold block mb-1">نام خط تولید</label>
                <input
                  type="text"
                  value={lineForm.name}
                  onChange={e => setLineForm({ ...lineForm, name: e.target.value })}
                  placeholder="مثال: خط پی او وای ۱ (POY)"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
                />
                <span className="text-[10px] text-slate-400 block mt-1" dir="ltr">
                  نمونه کد ارجاع: {buildCartonReferenceCode(lineForm, 1001, 24.835)}
                </span>
              </div>
              <div>
                <label className="font-bold block mb-1">نوع ماشین / تکنولوژی</label>
                <input
                  type="text"
                  value={lineForm.machineType}
                  onChange={e => setLineForm({ ...lineForm, machineType: e.target.value })}
                  placeholder="مثال: تکسچرایزینگ ۲۸۸ چشمه"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
                />
              </div>
              <div>
                <label className="font-bold block mb-1">سرپرست خط</label>
                <input
                  type="text"
                  value={lineForm.supervisorName}
                  onChange={e => setLineForm({ ...lineForm, supervisorName: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
                />
              </div>
              <div>
                <label className="font-bold block mb-1">توضیحات تکمیلی</label>
                <textarea
                  value={lineForm.notes}
                  onChange={e => setLineForm({ ...lineForm, notes: e.target.value })}
                  rows={2}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                onClick={() => setShowAddLineModal(false)}
                className="px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-bold text-slate-600"
              >
                انصراف
              </button>
              <button
                onClick={handleSaveLine}
                className="px-5 py-2 rounded-xl bg-orange-600 hover:bg-orange-700 text-white text-xs font-black shadow-sm"
              >
                ذخیره اطلاعات خط
              </button>
            </div>
          </div>
        </div>
      )}

      {/* --------------------------------------------------------------------------------- */}
      {/* MODAL: ADD / EDIT COMMODITY GROUP (HIERARCHICAL) */}
      {/* --------------------------------------------------------------------------------- */}
      {showAddGroupModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 max-w-md w-full p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <h3 className="font-black text-sm text-slate-800 dark:text-slate-100 flex items-center gap-2">
                <FolderPlus size={17} className="text-orange-600" />
                {groupForm.id ? 'ویرایش گروه / زیرگروه کالایی' : 'تعریف گروه / زیرگروه جدید'}
              </h3>
              <button onClick={() => setShowAddGroupModal(false)} className="p-1 rounded-lg hover:bg-slate-100 text-slate-400">
                <X size={16} />
              </button>
            </div>
            <div className="space-y-3 text-xs">
              <div>
                <label className="font-bold block mb-1">گروه والد (سلسله‌مراتب درختی)</label>
                <select
                  value={groupForm.parentId || ''}
                  onChange={e => setGroupForm({ ...groupForm, parentId: e.target.value || null })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
                >
                  <option value="">(گروه ریشه - سطح اول)</option>
                  {orderedGroupsWithDepth
                    .filter(({ group: g }) => g.id !== groupForm.id)
                    .map(({ group: g, depth }) => (
                      <option key={g.id} value={g.id}>
                        {`${'— '.repeat(depth)}${g.name} (${g.code})`}
                      </option>
                    ))}
                </select>
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div className="col-span-1">
                  <label className="font-bold block mb-1">کد گروه *</label>
                  <input
                    type="text"
                    value={groupForm.code || ''}
                    onChange={e => setGroupForm({ ...groupForm, code: e.target.value })}
                    placeholder="GRP-01"
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono font-bold"
                  />
                </div>
                <div className="col-span-2">
                  <label className="font-bold block mb-1">عنوان گروه / زیرگروه *</label>
                  <input
                    type="text"
                    value={groupForm.name || ''}
                    onChange={e => setGroupForm({ ...groupForm, name: e.target.value })}
                    placeholder="مثال: نخ DTY سفید ۱۰۰/۳۶"
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
                  />
                </div>
              </div>
              <div>
                <label className="font-bold block mb-1">توضیحات</label>
                <textarea
                  rows={2}
                  value={groupForm.description || ''}
                  onChange={e => setGroupForm({ ...groupForm, description: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                onClick={() => setShowAddGroupModal(false)}
                className="px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-bold text-slate-600"
              >
                انصراف
              </button>
              <button
                onClick={handleSaveGroup}
                className="px-5 py-2 rounded-xl bg-orange-600 hover:bg-orange-700 text-white text-xs font-black shadow-sm"
              >
                ذخیره گروه
              </button>
            </div>
          </div>
        </div>
      )}

      {/* --------------------------------------------------------------------------------- */}
      {/* MODAL: ADD / EDIT ITEM */}
      {/* --------------------------------------------------------------------------------- */}
      {showAddItemModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 max-w-lg w-full p-6 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto custom-scrollbar">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <h3 className="font-black text-sm text-slate-800 dark:text-slate-100">
                {itemForm.id ? 'ویرایش مشخصات کالا' : 'تعریف کالای تولیدی جدید'}
              </h3>
              <button onClick={() => setShowAddItemModal(false)} className="p-1 rounded-lg hover:bg-slate-100 text-slate-400">
                <X size={16} />
              </button>
            </div>
            <div className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-bold block mb-1">کد کالا</label>
                  <input
                    type="text"
                    value={itemForm.code || ''}
                    onChange={e => setItemForm({ ...itemForm, code: e.target.value })}
                    placeholder="مثال: YN-3005"
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono font-bold"
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="font-bold">شاخه / گروه در درخت کالا</label>
                    <button
                      type="button"
                      onClick={() => setShowInlineSubgroupBox(prev => !prev)}
                      className="text-[11px] font-black text-orange-600 hover:text-orange-700 dark:text-orange-400 inline-flex items-center gap-1 cursor-pointer"
                    >
                      <FolderPlus size={12} />
                      <span>{showInlineSubgroupBox ? 'بستن فرم زیرگروه' : '+ زیرگروه جدید'}</span>
                    </button>
                  </div>
                  <select
                    value={itemForm.groupId || ''}
                    onChange={e => setItemForm({ ...itemForm, groupId: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
                  >
                    <option value="">انتخاب گروه / زیرگروه کالایی...</option>
                    {orderedGroupsWithDepth.map(({ group: g, depth }) => (
                      <option key={g.id} value={g.id}>
                        {`${'↳ '.repeat(depth)}${g.name} (${g.code})`}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {showInlineSubgroupBox && (
                <div className="p-3 rounded-2xl border border-amber-200 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-black text-amber-800 dark:text-amber-300 flex items-center gap-1.5">
                      <FolderPlus size={13} />
                      ایجاد سریع زیرگروه زیر شاخه فعلی (
                      {itemForm.groupId
                        ? groups.find(g => g.id === itemForm.groupId)?.name || 'شاخه انتخاب‌شده'
                        : 'گروه ریشه'}
                      )
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <input
                      type="text"
                      value={inlineSubgroupCode}
                      onChange={e => setInlineSubgroupCode(e.target.value)}
                      placeholder="کد زیرگروه (اختیاری)"
                      className="px-2.5 py-1.5 rounded-xl border border-amber-200 dark:border-amber-800 bg-white dark:bg-slate-900 font-mono font-bold text-xs"
                    />
                    <input
                      type="text"
                      value={inlineSubgroupName}
                      onChange={e => setInlineSubgroupName(e.target.value)}
                      placeholder="نام زیرگروه جدید (مثلاً نخ خام ۱۵۰/۴۸)"
                      className="sm:col-span-2 px-2.5 py-1.5 rounded-xl border border-amber-200 dark:border-amber-800 bg-white dark:bg-slate-900 font-bold text-xs"
                    />
                  </div>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowInlineSubgroupBox(false)}
                      className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[11px] font-bold text-slate-600"
                    >
                      انصراف
                    </button>
                    <button
                      type="button"
                      onClick={handleQuickCreateSubgroupInItemModal}
                      className="px-3 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-black cursor-pointer"
                    >
                      ثبت و انتخاب زیرگروه
                    </button>
                  </div>
                </div>
              )}

              <div>
                <label className="font-bold block mb-1">نام و عنوان کامل کالا</label>
                <input
                  type="text"
                  value={itemForm.name || ''}
                  onChange={e => setItemForm({ ...itemForm, name: e.target.value })}
                  placeholder="مثال: نخ تکسچره پلی‌استر DTY 150/48 NIM سفید / نخ POY / دوک مقوایی"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="font-bold block mb-1">ماهیت / دسته‌بندی کالا</label>
                  <select
                    value={itemForm.category || 'FINISHED_YARN'}
                    onChange={e => {
                      const nextCat = e.target.value as ErpItem['category'];
                      const nextUnit =
                        nextCat === 'PACKAGING' && (itemForm.unit === 'کیلوگرم' || !itemForm.unit)
                          ? 'عدد'
                          : itemForm.unit || 'کیلوگرم';
                      setItemForm({ ...itemForm, category: nextCat, unit: nextUnit });
                    }}
                    className="w-full px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
                  >
                    <option value="FINISHED_YARN">محصول نهایی / نخ تولیدی</option>
                    <option value="RAW_MATERIAL">ماده اولیه مصرفی (POY، رنگ، روغن و...)</option>
                    <option value="PACKAGING">ملزومات بسته‌بندی (کارتن، دوک، نایلون و...)</option>
                    <option value="WASTE">ضایعات تولید</option>
                  </select>
                </div>
                <div>
                  <label className="font-bold block mb-1">واحد سنجش انبار و مصرف</label>
                  <select
                    value={itemForm.unit || 'کیلوگرم'}
                    onChange={e => setItemForm({ ...itemForm, unit: e.target.value })}
                    className="w-full px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold text-center"
                  >
                    <option value="کیلوگرم">کیلوگرم (Kg)</option>
                    <option value="عدد">عدد (Pcs)</option>
                    <option value="ست">ست / بسته</option>
                    <option value="گرم">گرم (g)</option>
                    <option value="لیتر">لیتر (L)</option>
                    <option value="متر">متر (m)</option>
                  </select>
                </div>
                <div>
                  <label className="font-bold block mb-1">نرخ پایه / میانگین اولیه (ریال)</label>
                  <input
                    type="number"
                    min={0}
                    value={itemForm.unitCost ?? 0}
                    onChange={e => setItemForm({ ...itemForm, unitCost: Math.max(0, parseFloat(e.target.value) || 0) })}
                    placeholder="نرخ هر واحد (ریال)"
                    className="w-full px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono font-bold text-center"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="font-bold block mb-1">نمره نخ / مشخصه فنی</label>
                  <input
                    type="text"
                    value={itemForm.yarnCount || ''}
                    onChange={e => setItemForm({ ...itemForm, yarnCount: e.target.value })}
                    placeholder="150/48"
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono font-bold text-center"
                  />
                </div>
                <div>
                  <label className="font-bold block mb-1">رنگ / نوع</label>
                  <input
                    type="text"
                    value={itemForm.colorName || ''}
                    onChange={e => setItemForm({ ...itemForm, colorName: e.target.value })}
                    placeholder="سفید خام"
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold text-center"
                  />
                </div>
                <div>
                  <label className="font-bold block mb-1">درجه کالا (اختیاری)</label>
                  <select
                    value={itemForm.grade || ''}
                    onChange={e => setItemForm({ ...itemForm, grade: e.target.value as any })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold text-center"
                  >
                    <option value="">بدون درجه (تعیین هنگام تولید و لیبل)</option>
                    <option value="A">درجه A (درجه ۱ ممتاز)</option>
                    <option value="B">درجه B (درجه ۲ معمولی)</option>
                    <option value="C">درجه C (درجه ۳ / ضایعاتی)</option>
                  </select>
                </div>
              </div>

              {/* Info card directing tare weights & lock to BOM */}
              <div className="p-3 bg-indigo-50/60 dark:bg-indigo-950/20 rounded-2xl border border-indigo-200 dark:border-indigo-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[11px]">
                <div className="text-indigo-900 dark:text-indigo-200 leading-relaxed">
                  <strong className="block font-black">تنظیم وزن دوک، کارتن و قفل آن‌ها در «فرمول تولید (BOM)»:</strong>
                  <span className="text-indigo-700/90 dark:text-indigo-300/80">
                    وزن کارتن خالی، وزن هر دوک، تعداد دوک و قفل بودن روی باسکول در بخش فرمول تولید تعریف شده و قابل تخصیص به چندین کالا است.
                  </span>
                </div>
                {openSubViewTab && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowAddItemModal(false);
                      openSubViewTab('prd_bom');
                    }}
                    className="px-2.5 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-indigo-300 dark:border-indigo-700 text-indigo-700 dark:text-indigo-300 font-black shrink-0 hover:bg-indigo-100 cursor-pointer"
                  >
                    رفتن به فرمول تولید (BOM)
                  </button>
                )}
              </div>

              {/* Active switch */}
              <div className="pt-1">
                <label className="flex items-center gap-2 p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={itemForm.isActive !== false}
                    onChange={e => setItemForm({ ...itemForm, isActive: e.target.checked })}
                    className="accent-emerald-600 w-4 h-4"
                  />
                  <div>
                    <span className="font-black block text-slate-800 dark:text-slate-100">کالا فعال است</span>
                    <span className="text-[10px] text-slate-500">نمایش در لیست توزین باسکول</span>
                  </div>
                </label>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                onClick={() => setShowAddItemModal(false)}
                className="px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-bold text-slate-600"
              >
                انصراف
              </button>
              <button
                onClick={handleSaveItem}
                className="px-5 py-2 rounded-xl bg-orange-600 hover:bg-orange-700 text-white text-xs font-black shadow-sm"
              >
                ذخیره کالا
              </button>
            </div>
          </div>
        </div>
      )}

      {/* --------------------------------------------------------------------------------- */}
      {/* MODAL: VIEW PRODUCTION VOUCHER DETAILS & CARTONS */}
      {/* --------------------------------------------------------------------------------- */}
      {selectedVoucherForView && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={e => {
            if (e.target === e.currentTarget) setSelectedVoucherForView(null);
          }}
        >
          <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 max-w-2xl w-full p-6 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto custom-scrollbar">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <div>
                <h3 className="font-black text-sm text-slate-800 dark:text-slate-100 flex items-center gap-2">
                  <FileText className="w-5 h-5 text-orange-600" />
                  جزئیات سند تولید {selectedVoucherForView.voucherNo}
                </h3>
                <span className="text-xs text-slate-400 font-mono">کد بایگانی: {selectedVoucherForView.archiveCode}</span>
              </div>
              <button onClick={() => setSelectedVoucherForView(null)} className="p-1 rounded-lg hover:bg-slate-100 text-slate-400">
                <X size={16} />
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-slate-50 dark:bg-slate-800/40 p-3 rounded-2xl text-xs">
              <div>خط: <strong className="font-bold text-slate-800 dark:text-slate-200">{selectedVoucherForView.lineName}</strong></div>
              <div>محصول: <strong className="font-bold text-slate-800 dark:text-slate-200">{selectedVoucherForView.itemName}</strong></div>
              <div>تاریخ: <strong className="font-bold">{selectedVoucherForView.dateJalali}</strong></div>
              <div>ساعت دقیق: <strong className="font-mono text-orange-600">{selectedVoucherForView.timeExact}</strong></div>
              <div>تعداد کارتن: <strong className="font-bold">{selectedVoucherForView.cartonsCount}</strong></div>
              <div>وزن ناخالص: <strong className="font-mono">{selectedVoucherForView.totalGrossWeightKg} Kg</strong></div>
              <div>وزن خالص کل: <strong className="font-mono text-emerald-600">{selectedVoucherForView.totalNetWeightKg} Kg</strong></div>
              <div>ثبت‌کننده: <strong>{selectedVoucherForView.operatorName}</strong></div>
              {selectedVoucherForView.bomCode && (
                <div>فرمول ساخت: <strong className="font-mono text-indigo-600">{selectedVoucherForView.bomCode}</strong></div>
              )}
              {selectedVoucherForView.consumptionDocNo && (
                <div>حواله مصرف انبار تولید: <strong className="font-mono text-rose-600">#{selectedVoucherForView.consumptionDocNo}</strong></div>
              )}
              {selectedVoucherForView.unitCostPerKgRials ? (
                <div>بهای تمام‌شده هر کیلو: <strong className="font-mono text-emerald-600">{selectedVoucherForView.unitCostPerKgRials.toLocaleString()} ریال</strong></div>
              ) : null}
              {selectedVoucherForView.totalProductionCostRials ? (
                <div>بهای کل تولید بچ: <strong className="font-mono text-orange-600">{selectedVoucherForView.totalProductionCostRials.toLocaleString()} ریال</strong></div>
              ) : null}
            </div>

            {selectedVoucherForView.consumedMaterials && selectedVoucherForView.consumedMaterials.length > 0 && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-black text-indigo-700 dark:text-indigo-300">
                    اقلام و مواد اولیه کسرشده از «{PRODUCTION_FLOOR_WAREHOUSE_NAME}» طبق فرمول تولید (به نرخ میانگین موزون WACC):
                  </h4>
                  {selectedVoucherForView.consumptionDocNo && (
                    <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded bg-rose-50 dark:bg-rose-950/40 text-rose-600 border border-rose-200 dark:border-rose-800">
                      حواله مصرف انبار: #{selectedVoucherForView.consumptionDocNo}
                    </span>
                  )}
                </div>
                <div className="border border-indigo-200 dark:border-indigo-800 rounded-xl overflow-hidden">
                  <table className="w-full text-right text-[11px]">
                    <thead className="bg-indigo-50/70 dark:bg-indigo-950/40 font-bold text-slate-600 dark:text-slate-300">
                      <tr>
                        <th className="p-2">کد و نام کالای مصرفی</th>
                        <th className="p-2 text-center">مقدار کسرشده</th>
                        <th className="p-2 text-center">نرخ میانگین موزون (ریال)</th>
                        <th className="p-2 text-center">جمع بهای مصرفی (ریال)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {selectedVoucherForView.consumedMaterials.map((cm, idx) => (
                        <tr key={`${cm.itemId}_${idx}`}>
                          <td className="p-2 font-bold">
                            <span className="font-mono text-orange-600 ml-1">{cm.itemCode}</span>
                            <span>{cm.itemName}</span>
                          </td>
                          <td className="p-2 text-center font-mono font-black text-rose-600" dir="ltr">
                            -{cm.consumedQty.toLocaleString()} {cm.unit}
                          </td>
                          <td className="p-2 text-center font-mono" dir="ltr">
                            {cm.waccUnitCostRials.toLocaleString()}
                          </td>
                          <td className="p-2 text-center font-mono font-black text-emerald-600" dir="ltr">
                            {cm.totalCostRials.toLocaleString()}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {selectedVoucherForView.outputLines && selectedVoucherForView.outputLines.length > 0 && (
              <div className="space-y-1.5">
                <h4 className="text-xs font-black text-emerald-700 dark:text-emerald-300">
                  اقلام تولیدی / خروجی ثبت‌شده در این کارت ({selectedVoucherForView.outputLines.length} قلم):
                </h4>
                <div className="border border-emerald-200 dark:border-emerald-800 rounded-xl overflow-hidden">
                  <table className="w-full text-right text-[11px]">
                    <thead className="bg-emerald-50/70 dark:bg-emerald-950/40 font-bold text-slate-600 dark:text-slate-300">
                      <tr>
                        <th className="p-2">کد و نام محصول</th>
                        <th className="p-2 text-center">مقدار / وزن خالص</th>
                        <th className="p-2 text-center">بارکد / ارجاع</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {selectedVoucherForView.outputLines.map((ol, idx) => (
                        <tr key={`${ol.itemCode}_${idx}`}>
                          <td className="p-2 font-bold">
                            <span className="font-mono text-orange-600 ml-1">{ol.itemCode}</span>
                            <span>{ol.itemName}</span>
                          </td>
                          <td className="p-2 text-center font-mono font-black text-emerald-600" dir="ltr">
                            +{Number(ol.qty || 0).toLocaleString('fa-IR')} {ol.unit}
                          </td>
                          <td className="p-2 text-center font-mono text-slate-500" dir="ltr">
                            {ol.barcode || '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {selectedVoucherForView.sayanLinkedDocs && selectedVoucherForView.sayanLinkedDocs.length > 0 && (
              <div className="space-y-1.5">
                <h4 className="text-xs font-black text-slate-700 dark:text-slate-300">
                  اسناد مرجع سایان ادغام‌شده در این کارت ({selectedVoucherForView.sayanLinkedDocs.length} سند):
                </h4>
                <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto">
                  <table className="w-full text-right text-[11px]">
                    <thead className="bg-slate-100 dark:bg-slate-800 font-bold text-slate-600 dark:text-slate-300">
                      <tr>
                        <th className="p-2">کد بایگانی</th>
                        <th className="p-2">شماره</th>
                        <th className="p-2">کد فرعی</th>
                        <th className="p-2">عملیات</th>
                        <th className="p-2 text-center">مقدار (Kg)</th>
                        <th className="p-2 text-center">تاریخ و ساعت</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {selectedVoucherForView.sayanLinkedDocs.map((ld, idx) => (
                        <tr key={`${ld.archiveCode}_${ld.opCode}_${idx}`}>
                          <td className="p-2 font-mono font-bold">{ld.archiveCode}</td>
                          <td className="p-2 font-mono font-black text-orange-600">{ld.docNo}</td>
                          <td className="p-2 font-mono text-slate-500">{ld.subCode || '—'}</td>
                          <td className="p-2 font-bold">
                            <span className="font-mono text-[10px] ml-1">[{ld.opCode}]</span>
                            {ld.opTitle}
                          </td>
                          <td className="p-2 text-center font-mono font-black" dir="ltr">
                            {Number(ld.totalQty || 0).toLocaleString('fa-IR')}
                          </td>
                          <td className="p-2 text-center font-mono text-[10px]">
                            {ld.dateJalali} {ld.timeExact}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {getVoucherCartons(selectedVoucherForView).length > 0 && (
              <>
                <h4 className="text-xs font-black text-slate-700 dark:text-slate-300">فهرست کارتن‌های ثبت شده در این سند:</h4>
                <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden max-h-60 overflow-y-auto">
                  <table className="w-full text-right text-xs">
                    <thead className="bg-slate-100 dark:bg-slate-800 font-bold text-slate-600">
                      <tr>
                        <th className="p-2">ردیف</th>
                        <th className="p-2">کد ارجاع</th>
                        <th className="p-2 text-center">درجه کالا</th>
                        <th className="p-2 text-center">دوک</th>
                        <th className="p-2 text-center">وزن ناخالص</th>
                        <th className="p-2 text-center">وزن خالص</th>
                        <th className="p-2 text-center">وضعیت</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {getVoucherCartons(selectedVoucherForView).map((c, i) => (
                        <tr key={c.id}>
                          <td className="p-2 text-slate-400 font-mono">{i + 1}</td>
                          <td className="p-2 font-mono font-bold text-orange-600">{c.referenceCode}</td>
                          <td className="p-2 text-center">{renderGradeBadge(c.grade)}</td>
                          <td className="p-2 text-center">{c.conesCount}</td>
                          <td className="p-2 text-center font-mono">{c.grossWeightKg.toFixed(2)}</td>
                          <td className="p-2 text-center font-mono font-black text-emerald-600">{c.netWeightKg.toFixed(3)} Kg</td>
                          <td className="p-2 text-center">
                            <span className="text-[11px] font-bold text-slate-600 dark:text-slate-300">
                              {c.isSalesLocked || c.status === 'SOLD'
                                ? 'حواله فروش (قفل)'
                                : c.status === 'IN_TRANSIT'
                                ? 'در انتظار تایید رسید انبار'
                                : c.status === 'ADJUSTED_OUT'
                                ? 'کسر تعدیل انبار'
                                : c.warehouseId === PRODUCTION_FLOOR_WAREHOUSE_ID
                                ? 'در انبار تولید'
                                : 'موجود در انبار'}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                onClick={() => setSelectedVoucherForView(null)}
                className="min-h-[42px] px-5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-white text-xs font-black shadow-sm cursor-pointer"
              >
                بستن
              </button>
            </div>
          </div>
        </div>
      )}

      {/* --------------------------------------------------------------------------------- */}
      {/* MODAL / SHEET: BATCH PRINT STICKERS */}
      {/* --------------------------------------------------------------------------------- */}
      {isBatchPrinting && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 max-w-3xl w-full p-6 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto custom-scrollbar">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <div>
                <h3 className="font-black text-sm text-slate-800 dark:text-slate-100 flex items-center gap-2">
                  <Printer className="w-5 h-5 text-orange-600" />
                  چاپ دسته‌ای کلیه لیبل‌های کارتن ({currentBatchCartons.length} کارتن)
                </h3>
                <span className="text-xs text-slate-500">
                  سایز لیبل: {labelTemplate.labelWidthMm}x{labelTemplate.labelHeightMm} mm | نوع بارکد:{' '}
                  {labelTemplate.barcodeType === 'LINEAR_1D' ? 'خطی 1D' : labelTemplate.barcodeType === 'QR_2D' ? 'دوبعدی QR' : 'خطی + QR'}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleOpenLabelDesigner}
                  className="px-2.5 py-1.5 rounded-xl bg-indigo-50 text-indigo-700 text-xs font-black flex items-center gap-1 hover:bg-indigo-100"
                >
                  <Palette size={13} />
                  <span>طراحی لیبل</span>
                </button>
                <button onClick={() => setIsBatchPrinting(false)} className="p-1 rounded-lg hover:bg-slate-100 text-slate-400">
                  <X size={16} />
                </button>
              </div>
            </div>

            <div id="batch-labels-print-container" className="space-y-4">
              {currentBatchCartons.map((carton, idx) => (
                <CartonLabelCard
                  key={carton.id}
                  carton={carton}
                  companyName={selectedCompany?.name || 'شرکت تولیدی و صنعتی'}
                  template={labelTemplate}
                  qrDataUrl={qrCodeDataUrls[carton.id]}
                  batchIndexLabel={`ردیف ${idx + 1} از ${currentBatchCartons.length}`}
                />
              ))}
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                onClick={() => setIsBatchPrinting(false)}
                className="px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-bold text-slate-600"
              >
                انصراف
              </button>
              <button
                onClick={() => handlePrintElement('batch-labels-print-container', true)}
                className="px-6 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-black shadow-md flex items-center gap-1.5"
              >
                <Printer size={15} />
                ارسال به چاپگر لیبل‌زن
              </button>
            </div>
          </div>
        </div>
      )}

      {/* --------------------------------------------------------------------------------- */}
      {/* MODAL: SINGLE LABEL PRINT */}
      {/* --------------------------------------------------------------------------------- */}
      {singlePrintCarton && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 max-w-md w-full p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <h3 className="font-black text-sm text-slate-800 dark:text-slate-100 flex items-center gap-2">
                <Printer size={16} className="text-orange-600" />
                چاپ لیبل کارتن {singlePrintCarton.referenceCode}
              </h3>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleOpenLabelDesigner}
                  className="px-2 py-1 rounded-lg bg-indigo-50 text-indigo-700 text-[11px] font-black flex items-center gap-1 hover:bg-indigo-100"
                >
                  <Palette size={12} />
                  <span>طراحی</span>
                </button>
                <button onClick={() => setSinglePrintCarton(null)} className="p-1 rounded-lg hover:bg-slate-100 text-slate-400">
                  <X size={16} />
                </button>
              </div>
            </div>

            <div id="single-carton-print-box">
              <CartonLabelCard
                carton={singlePrintCarton}
                companyName={selectedCompany?.name || 'شرکت تولیدی و صنعتی'}
                template={labelTemplate}
                qrDataUrl={qrCodeDataUrls[singlePrintCarton.id]}
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                onClick={() => setSinglePrintCarton(null)}
                className="px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-bold text-slate-600"
              >
                انصراف
              </button>
              <button
                onClick={() => handlePrintElement('single-carton-print-box', true)}
                className="px-6 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-black shadow-md flex items-center gap-1.5"
              >
                <Printer size={15} />
                چاپ لیبل
              </button>
            </div>
          </div>
        </div>
      )}

      {/* --------------------------------------------------------------------------------- */}
      {/* MODAL: CUSTOM LABEL DESIGNER & PRINT FIELD SELECTOR */}
      {/* --------------------------------------------------------------------------------- */}
      {showLabelDesignerModal && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 max-w-5xl w-full p-5 sm:p-6 shadow-2xl space-y-4 my-6 max-h-[92vh] overflow-y-auto custom-scrollbar">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-xl bg-indigo-50 dark:bg-indigo-950/40 text-indigo-600 flex items-center justify-center border border-indigo-200 dark:border-indigo-800">
                  <Palette size={20} />
                </div>
                <div>
                  <h3 className="font-black text-sm text-slate-800 dark:text-slate-100">
                    طراح اختصاصی لیبل کارتن و تعیین دقیق اقلام چاپی
                  </h3>
                  <p className="text-xs text-slate-400">انتخاب نوع بارکد (خطی قدیم کارخانه / دوبعدی QR)، ابعاد برچسب و مشخص کردن فیلدهای روی چاپ</p>
                </div>
              </div>
              <button onClick={() => setShowLabelDesignerModal(false)} className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 self-end sm:self-auto">
                <X size={18} />
              </button>
            </div>

            {/* Quick Presets */}
            <div className="flex flex-wrap items-center gap-2 bg-slate-50 dark:bg-slate-800/50 p-3 rounded-2xl border border-slate-200/70 dark:border-slate-700 text-xs">
              <span className="font-black text-slate-600 dark:text-slate-300">الگوهای آماده:</span>
              <button
                type="button"
                onClick={() =>
                  setDesignerDraft({
                    ...DEFAULT_LABEL_TEMPLATE_CONFIG,
                    barcodeType: 'LINEAR_1D',
                    fields: {
                      ...DEFAULT_LABEL_TEMPLATE_CONFIG.fields,
                      showHeaderSubtitle: false,
                      showYarnCount: true,
                      showColorName: true,
                      showShift: false,
                      showOperator: false,
                      showSerialNumber: false,
                      showFooterNote: false
                    }
                  })
                }
                className="px-3 py-1.5 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:border-orange-500 font-bold"
              >
                طرح قدیم کارخانه (خطی 1D مینیمال)
              </button>
              <button
                type="button"
                onClick={() =>
                  setDesignerDraft({
                    ...DEFAULT_LABEL_TEMPLATE_CONFIG,
                    barcodeType: 'BOTH'
                  })
                }
                className="px-3 py-1.5 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:border-orange-500 font-bold"
              >
                طرح کامل صنعتی (خطی + QR)
              </button>
              <button
                type="button"
                onClick={() =>
                  setDesignerDraft({
                    ...DEFAULT_LABEL_TEMPLATE_CONFIG,
                    barcodeType: 'QR_2D'
                  })
                }
                className="px-3 py-1.5 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:border-orange-500 font-bold"
              >
                طرح استاندارد دوبعدی (QR 2D)
              </button>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              {/* Settings & Field Checkboxes */}
              <div className="lg:col-span-7 space-y-4 text-xs">
                {/* Barcode & Dimensions */}
                <div className="p-3.5 rounded-2xl border border-slate-200 dark:border-slate-700 space-y-3">
                  <h4 className="font-black text-slate-800 dark:text-slate-100">۱. تنظیمات بارکد و ابعاد لیبل حرارتی</h4>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <div>
                      <label className="text-[11px] font-bold text-slate-500 block mb-1">نوع بارکد</label>
                      <select
                        value={designerDraft.barcodeType}
                        onChange={e => setDesignerDraft({ ...designerDraft, barcodeType: e.target.value as ErpBarcodeType })}
                        className="w-full px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
                      >
                        <option value="LINEAR_1D">بارکد خطی 1D (قدیم کارخانه)</option>
                        <option value="QR_2D">بارکد دوبعدی (QR)</option>
                        <option value="BOTH">هر دو (خطی + QR)</option>
                      </select>
                    </div>
                    <div>
                      <label className="text-[11px] font-bold text-slate-500 block mb-1">محتوای بارکد خطی</label>
                      <select
                        value={designerDraft.barcodeValueSource}
                        onChange={e => setDesignerDraft({ ...designerDraft, barcodeValueSource: e.target.value as any })}
                        className="w-full px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
                      >
                        <option value="referenceCode">کد ارجاع (پیشوند خط + سریال + وزن خالص)</option>
                        <option value="serialNumber">شماره سریال (SN-...)</option>
                        <option value="productCode">کد کالا</option>
                      </select>
                    </div>
                    <div>
                      <label className="text-[11px] font-bold text-slate-500 block mb-1">ارتفاع بارکد خطی (px)</label>
                      <input
                        type="number"
                        min={24}
                        max={84}
                        value={designerDraft.linearBarcodeHeightPx}
                        onChange={e => setDesignerDraft({ ...designerDraft, linearBarcodeHeightPx: Math.max(24, Math.min(84, parseInt(e.target.value) || 44)) })}
                        className="w-full px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono font-bold text-center"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    <div>
                      <label className="text-[11px] font-bold text-slate-500 block mb-1">عرض لیبل (mm)</label>
                      <input
                        type="number"
                        min={40}
                        max={210}
                        value={designerDraft.labelWidthMm}
                        onChange={e => setDesignerDraft({ ...designerDraft, labelWidthMm: parseInt(e.target.value) || 100 })}
                        className="w-full px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono font-bold text-center"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] font-bold text-slate-500 block mb-1">طول لیبل (mm)</label>
                      <input
                        type="number"
                        min={30}
                        max={297}
                        value={designerDraft.labelHeightMm}
                        onChange={e => setDesignerDraft({ ...designerDraft, labelHeightMm: parseInt(e.target.value) || 70 })}
                        className="w-full px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono font-bold text-center"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] font-bold text-slate-500 block mb-1">سایز فونت</label>
                      <select
                        value={designerDraft.fontSizeScale}
                        onChange={e => setDesignerDraft({ ...designerDraft, fontSizeScale: e.target.value as any })}
                        className="w-full px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
                      >
                        <option value="SMALL">کوچک (فشرده)</option>
                        <option value="MEDIUM">متوسط (استاندارد)</option>
                        <option value="LARGE">بزرگ (خوانا)</option>
                      </select>
                    </div>
                    <div>
                      <label className="text-[11px] font-bold text-slate-500 block mb-1">نوع کادر</label>
                      <select
                        value={designerDraft.borderStyle}
                        onChange={e => setDesignerDraft({ ...designerDraft, borderStyle: e.target.value as any })}
                        className="w-full px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
                      >
                        <option value="SOLID">خط ممتد استاندارد</option>
                        <option value="DOUBLE">کادر دوخطه ضخیم</option>
                        <option value="NONE">حاشیه نازک</option>
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <div>
                      <label className="text-[11px] font-bold text-slate-500 block mb-1">تیتر سفارشی بالا (اختیاری)</label>
                      <input
                        type="text"
                        value={designerDraft.headerTitle}
                        onChange={e => setDesignerDraft({ ...designerDraft, headerTitle: e.target.value })}
                        placeholder={selectedCompany?.name || 'نام شرکت'}
                        className="w-full px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] font-bold text-slate-500 block mb-1">زیرتیتر لیبل</label>
                      <input
                        type="text"
                        value={designerDraft.headerSubtitle}
                        onChange={e => setDesignerDraft({ ...designerDraft, headerSubtitle: e.target.value })}
                        className="w-full px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] font-bold text-slate-500 block mb-1">متن پاورقی (Footer)</label>
                      <input
                        type="text"
                        value={designerDraft.footerNote}
                        onChange={e => setDesignerDraft({ ...designerDraft, footerNote: e.target.value })}
                        placeholder="مثال: ساخت ایران - کنترل کیفیت تایید شده"
                        className="w-full px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
                      />
                    </div>
                  </div>

                  <label className="flex items-center gap-2 text-xs font-bold cursor-pointer pt-1">
                    <input
                      type="checkbox"
                      checked={designerDraft.showBarcodeHumanText}
                      onChange={e => setDesignerDraft({ ...designerDraft, showBarcodeHumanText: e.target.checked })}
                      className="accent-orange-600 w-4 h-4"
                    />
                    <span>نمایش حروف و اعداد خوانای کد زیر بارکد خطی</span>
                  </label>
                </div>

                {/* Toggleable Fields */}
                <div className="p-3.5 rounded-2xl border border-slate-200 dark:border-slate-700 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <h4 className="font-black text-slate-800 dark:text-slate-100">۲. تعیین فیلدهایی که روی لیبل پرینت می‌شوند</h4>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          const allOn = { ...designerDraft.fields };
                          (Object.keys(allOn) as (keyof typeof allOn)[]).forEach(k => { allOn[k] = true; });
                          setDesignerDraft({ ...designerDraft, fields: allOn });
                        }}
                        className="text-[10px] font-black text-emerald-600 hover:underline"
                      >
                        انتخاب همه
                      </button>
                      <span className="text-slate-300">|</span>
                      <button
                        type="button"
                        onClick={() => {
                          const minFields = { ...designerDraft.fields };
                          (Object.keys(minFields) as (keyof typeof minFields)[]).forEach(k => { minFields[k] = false; });
                          minFields.showCompanyName = true;
                          minFields.showProductName = true;
                          minFields.showNetWeight = true;
                          minFields.showReferenceCode = true;
                          setDesignerDraft({ ...designerDraft, fields: minFields });
                        }}
                        className="text-[10px] font-black text-slate-500 hover:underline"
                      >
                        حداقل فیلدها
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {[
                      { key: 'showCompanyName', label: 'نام شرکت / کارخانه' },
                      { key: 'showHeaderSubtitle', label: 'زیرتیتر بالای لیبل' },
                      { key: 'showProductName', label: 'نام کالا (نخ)' },
                      { key: 'showProductCode', label: 'کد کالا' },
                      { key: 'showYarnCount', label: 'نمره نخ' },
                      { key: 'showColorName', label: 'رنگ نخ' },
                      { key: 'showMachineLine', label: 'خط تولید / ماشین' },
                      { key: 'showShift', label: 'شیفت کاری' },
                      { key: 'showLotNumber', label: 'شماره لات (Lot)' },
                      { key: 'showConesCount', label: 'تعداد دوک' },
                      { key: 'showGrade', label: 'گرید کیفی (A/B/C)' },
                      { key: 'showGrossWeight', label: 'وزن ناخالص (Gross)' },
                      { key: 'showTareWeight', label: 'وزن ظرف و دوک (Tare)' },
                      { key: 'showNetWeight', label: 'وزن خالص (Net)' },
                      { key: 'showReferenceCode', label: 'کد ارجاع کارتن' },
                      { key: 'showSerialNumber', label: 'شماره سریال (SN)' },
                      { key: 'showDate', label: 'تاریخ تولید' },
                      { key: 'showTime', label: 'ساعت دقیق توزین' },
                      { key: 'showOperator', label: 'نام اپراتور توزین' },
                      { key: 'showFooterNote', label: 'متن پاورقی دلخواه' }
                    ].map(item => {
                      const k = item.key as keyof ErpLabelTemplateConfig['fields'];
                      return (
                        <label
                          key={item.key}
                          className={`flex items-center gap-2 p-2 rounded-xl border text-[11px] font-bold cursor-pointer transition-colors ${
                            designerDraft.fields[k]
                              ? 'bg-orange-50/70 dark:bg-orange-950/30 border-orange-300 dark:border-orange-800 text-slate-800 dark:text-slate-100'
                              : 'bg-slate-50 dark:bg-slate-800/40 border-slate-200 dark:border-slate-700 text-slate-500'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={Boolean(designerDraft.fields[k])}
                            onChange={e =>
                              setDesignerDraft({
                                ...designerDraft,
                                fields: { ...designerDraft.fields, [k]: e.target.checked }
                              })
                            }
                            className="accent-orange-600 w-3.5 h-3.5"
                          />
                          <span>{item.label}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Live WYSIWYG Label Preview */}
              <div className="lg:col-span-5 flex flex-col justify-between bg-slate-100/70 dark:bg-slate-800/40 rounded-2xl border border-slate-200 dark:border-slate-700 p-4 space-y-3">
                <div className="flex items-center justify-between text-xs font-black text-slate-700 dark:text-slate-200">
                  <span>پیش‌نمایش زنده خروجی چاپ:</span>
                  <span className="font-mono text-[11px] text-slate-500">
                    {designerDraft.labelWidthMm} × {designerDraft.labelHeightMm} mm
                  </span>
                </div>

                <div className="my-auto">
                  <CartonLabelCard
                    companyName={selectedCompany?.name || 'شرکت تولیدی و صنعتی'}
                    template={designerDraft}
                    carton={{
                      productName: selectedItemObj?.name || 'نخ تکسچره پلی‌استر DTY 150/48 NIM',
                      productCode: selectedItemObj?.code || 'YN-3001',
                      yarnCount: selectedItemObj?.yarnCount || '150/48',
                      colorName: selectedItemObj?.colorName || 'سفید خام',
                      machineCode: lines.find(l => l.id === selectedLineId)?.name || 'خط تکسچره ۱',
                      shift: shiftName || 'شیفت صبح A',
                      lotNumber: lotNumber || 'L405-88',
                      conesCount: conesCount || 6,
                      grade: grade || 'A',
                      grossWeightKg: grossWeightKg || 25.61,
                      totalTareKg: calculatedTareKg || 2.11,
                      netWeightKg: calculatedNetKg || 23.5,
                      referenceCode: buildCartonReferenceCode(
                        lines.find(l => l.id === selectedLineId),
                        1001,
                        calculatedNetKg || 23.5
                      ),
                      serialNumber: 'SN-050820-01001',
                      createdDateJalali: getTodayJalali(),
                      createdTimeExact: getExactTimeNow(),
                      createdBy: currentUser?.fullName || 'اپراتور خط'
                    }}
                  />
                </div>

                <div className="text-[11px] text-slate-500 leading-relaxed bg-white dark:bg-slate-900 p-2.5 rounded-xl border border-slate-200 dark:border-slate-700">
                  بارکد خطی با استاندارد صنعتی <strong>Code 128B</strong> و بارکد دوبعدی <strong>QR</strong> به صورت کاملاً آفلاین بدون نیاز به اینترنت رندر و چاپ می‌شوند.
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setShowLabelDesignerModal(false)}
                className="px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-bold text-slate-600 dark:text-slate-300"
              >
                انصراف
              </button>
              <button
                type="button"
                onClick={handleSaveLabelTemplate}
                className="px-6 py-2 rounded-xl bg-orange-600 hover:bg-orange-700 text-white text-xs font-black shadow-md flex items-center gap-1.5"
              >
                <CheckCircle2 size={15} />
                <span>ذخیره طراحی و اعمال در چاپ لیبل‌ها</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* --------------------------------------------------------------------------------- */}
      {/* MODAL: ADD / EDIT BOM (FORMULA & COST ENGINE) */}
      {/* --------------------------------------------------------------------------------- */}
      {showAddEditBomModal && editingBom && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4">
          <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 max-w-[96vw] xl:max-w-[1440px] w-full max-h-[90vh] sm:max-h-[92vh] flex flex-col overflow-hidden shadow-2xl">
            {/* Fixed Modal Header */}
            <div className="shrink-0 px-4 sm:px-6 py-3.5 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-orange-50 dark:bg-orange-950/40 text-orange-600 flex items-center justify-center border border-orange-200 dark:border-orange-800 shrink-0">
                  <Sparkles size={20} />
                </div>
                <div className="min-w-0">
                  <h3 className="font-black text-sm text-slate-800 dark:text-slate-100 truncate">
                    {editingBom.id ? 'ویرایش فرمول ساخت و آنالیز بهای تمام‌شده (BOM)' : 'تعریف فرمول ساخت جدید (BOM)'}
                  </h3>
                  <p className="text-xs text-slate-400 truncate">تنظیم مصرف مواد اولیه، ضایعات استاندارد، سربار کارخانه و ملزومات بسته‌بندی</p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleSaveBom}
                  className="hidden sm:inline-flex px-4 py-1.5 rounded-xl bg-orange-600 hover:bg-orange-700 text-white text-xs font-black shadow-xs items-center gap-1.5 cursor-pointer"
                >
                  <CheckCircle2 size={14} />
                  <span>ذخیره فرمول</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowAddEditBomModal(false);
                    setEditingBom(null);
                  }}
                  className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 cursor-pointer"
                  title="بستن پنجره"
                >
                  <X size={18} />
                </button>
              </div>
            </div>

            {/* Scrollable Modal Body */}
            <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar p-4 sm:p-6 space-y-4">
              {/* Basic Info Fields */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 text-xs">
              <div>
                <label className="font-bold block mb-1">کد فرمول *</label>
                <input
                  type="text"
                  dir="ltr"
                  value={editingBom.code || ''}
                  onChange={e => setEditingBom({ ...editingBom, code: e.target.value })}
                  placeholder="BOM-001"
                  className="erp-compact-input w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono font-black text-center"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="font-bold block mb-1">عنوان فرمول ساخت *</label>
                <input
                  type="text"
                  value={editingBom.title || ''}
                  onChange={e => setEditingBom({ ...editingBom, title: e.target.value })}
                  placeholder="مثال: فرمول استاندارد نخ تکسچره DTY 150/48"
                  className="erp-compact-input w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
                />
              </div>

              <div>
                <label className="font-bold block mb-1">نسخه / وضعیت</label>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    dir="ltr"
                    value={editingBom.version || 'V1.0'}
                    onChange={e => setEditingBom({ ...editingBom, version: e.target.value })}
                    className="erp-compact-input w-1/2 px-2 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono font-bold text-center"
                  />
                  <select
                    value={editingBom.status || 'ACTIVE'}
                    onChange={e => setEditingBom({ ...editingBom, status: e.target.value as any })}
                    className="erp-compact-input w-1/2 px-2 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold text-center"
                  >
                    <option value="ACTIVE">فعال</option>
                    <option value="DRAFT">پیش‌نویس</option>
                    <option value="ARCHIVED">بایگانی</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="font-bold block mb-1">ضایعات استاندارد کل (%)</label>
                <input
                  type="number"
                  step="0.1"
                  dir="ltr"
                  value={editingBom.wastePercent ?? 2.5}
                  onChange={e => setEditingBom({ ...editingBom, wastePercent: parseFloat(e.target.value) || 0 })}
                  className="no-spinner erp-compact-input w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono font-black text-center text-amber-600"
                />
              </div>

              <div className="grid grid-cols-2 gap-2 sm:col-span-2 lg:col-span-1">
                <div>
                  <label className="font-bold block mb-1 truncate" title="دستمزد مستقیم هر کیلو (ریال)">دستمزد/کیلو (ریال)</label>
                  <input
                    type="number"
                    dir="ltr"
                    value={editingBom.directLaborPerKg ?? 0}
                    onChange={e => setEditingBom({ ...editingBom, directLaborPerKg: parseFloat(e.target.value) || 0 })}
                    className="no-spinner erp-compact-input w-full px-2 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono font-black text-center"
                  />
                </div>
                <div>
                  <label className="font-bold block mb-1 truncate" title="سربار کارخانه هر کیلو (ریال)">سربار/کیلو (ریال)</label>
                  <input
                    type="number"
                    dir="ltr"
                    value={editingBom.factoryOverheadPerKg ?? 0}
                    onChange={e => setEditingBom({ ...editingBom, factoryOverheadPerKg: parseFloat(e.target.value) || 0 })}
                    className="no-spinner erp-compact-input w-full px-2 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono font-black text-center"
                  />
                </div>
              </div>
            </div>

            {/* Multi-Product Assignment Section */}
            {(() => {
              const selectedIds = getBomFinishedItemIds(editingBom);
              const selectedSet = new Set(selectedIds);
              const visibleItems = bomModalVisibleItems;
              const BOM_MODAL_VISIBLE_CAP = 80;
              const renderedModalItems = visibleItems.slice(0, BOM_MODAL_VISIBLE_CAP);
              const toggleItemSelection = (itemId: string) => {
                const nextIds = selectedSet.has(itemId)
                  ? selectedIds.filter(id => id !== itemId)
                  : [...selectedIds, itemId];
                const primary = nextIds.length > 0 ? itemByIdMap.get(nextIds[0]) : undefined;
                setEditingBom({
                  ...editingBom,
                  finishedItemIds: nextIds,
                  finishedItemId: primary?.id || '',
                  finishedItemCode: primary?.code || '',
                  finishedItemName: primary?.name || ''
                });
              };
              const selectAllVisible = () => {
                const merged = Array.from(new Set([...selectedIds, ...visibleItems.map(i => i.id)]));
                const primary = merged.length > 0 ? erpState.items.find(i => i.id === merged[0]) : undefined;
                setEditingBom({
                  ...editingBom,
                  finishedItemIds: merged,
                  finishedItemId: primary?.id || '',
                  finishedItemCode: primary?.code || '',
                  finishedItemName: primary?.name || ''
                });
              };
              const clearAllSelection = () => {
                setEditingBom({
                  ...editingBom,
                  finishedItemIds: [],
                  finishedItemId: '',
                  finishedItemCode: '',
                  finishedItemName: ''
                });
              };

              return (
                <div className="p-3.5 rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 space-y-2.5 text-xs">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <span className="font-black text-slate-800 dark:text-slate-100 block">
                        تخصیص فرمول تولید به کالاها (امکان انتخاب یک یا چند کالا):
                      </span>
                      <span className="text-[11px] text-slate-500">
                        کالاهای انتخاب‌شده هنگام توزین باسکول، وزن دوک/کارتن و وضعیت قفل این فرمول را به صورت خودکار دریافت می‌کنند.
                      </span>
                    </div>
                    <span className="px-2.5 py-1 rounded-full bg-indigo-100 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 font-black text-[11px] shrink-0 self-start sm:self-auto">
                      {selectedIds.length} کالا انتخاب شده
                    </span>
                  </div>

                  {bomAssignableItems.length > 0 ? (
                    <>
                      {selectedIds.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {selectedIds.map(id => {
                            const itm = itemByIdMap.get(id);
                            if (!itm) return null;
                            return (
                              <span
                                key={id}
                                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-white dark:bg-slate-900 border border-orange-200 dark:border-orange-800 text-[11px] font-bold shadow-xs"
                              >
                                <span className="font-mono text-orange-600">{itm.code}</span>
                                <span className="text-slate-800 dark:text-slate-100">{itm.name}</span>
                                <button
                                  type="button"
                                  onClick={() => toggleItemSelection(id)}
                                  className="text-slate-400 hover:text-rose-600 cursor-pointer"
                                  title="حذف از این فرمول"
                                >
                                  <X size={12} />
                                </button>
                              </span>
                            );
                          })}
                        </div>
                      )}

                      <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                        <div className="relative flex-1 min-w-0">
                          <Search size={15} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
                          <input
                            type="text"
                            value={bomModalItemSearch}
                            onChange={e => setBomModalItemSearch(e.target.value)}
                            placeholder="جستجوی کالا برای تخصیص (کد، نام، نمره، رنگ)..."
                            className="w-full min-h-[42px] sm:min-h-[38px] pr-10 pl-9 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[13px] sm:text-xs font-bold text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-orange-500"
                          />
                          {bomModalItemSearch && (
                            <button
                              type="button"
                              onClick={() => setBomModalItemSearch('')}
                              className="absolute left-2 top-1/2 -translate-y-1/2 w-7 h-7 rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-700 cursor-pointer"
                              title="پاک کردن"
                            >
                              <X size={13} />
                            </button>
                          )}
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={selectAllVisible}
                            className="flex-1 sm:flex-none min-h-[40px] sm:min-h-[38px] px-3 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px] font-black text-emerald-700 dark:text-emerald-400 hover:border-emerald-400 cursor-pointer"
                          >
                            انتخاب همه ({visibleItems.length})
                          </button>
                          {selectedIds.length > 0 && (
                            <button
                              type="button"
                              onClick={clearAllSelection}
                              className="flex-1 sm:flex-none min-h-[40px] sm:min-h-[38px] px-3 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px] font-bold text-rose-600 hover:border-rose-400 cursor-pointer"
                            >
                              پاک کردن انتخاب
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1.5 max-h-40 overflow-y-auto custom-scrollbar pr-0.5">
                        {renderedModalItems.map(itm => {
                          const isChecked = selectedSet.has(itm.id);
                          return (
                            <label
                              key={itm.id}
                              className={`flex items-center gap-2 p-2 rounded-xl border text-[11px] cursor-pointer transition-colors ${
                                isChecked
                                  ? 'bg-orange-50/80 dark:bg-orange-950/30 border-orange-300 dark:border-orange-700 font-black text-slate-900 dark:text-slate-100'
                                  : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 font-bold text-slate-600 dark:text-slate-300 hover:border-slate-300'
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={isChecked}
                                onChange={() => toggleItemSelection(itm.id)}
                                className="accent-orange-600 w-3.5 h-3.5 shrink-0"
                              />
                              <div className="min-w-0 flex-1">
                                <div className="truncate">{itm.name}</div>
                                <div className="text-[10px] font-mono text-slate-400 truncate">
                                  {itm.code} {itm.yarnCount ? `• ${itm.yarnCount}` : ''} {itm.colorName ? `• ${itm.colorName}` : ''}
                                </div>
                              </div>
                            </label>
                          );
                        })}
                        {visibleItems.length > BOM_MODAL_VISIBLE_CAP && (
                          <div className="col-span-full py-2 text-center text-[11px] text-amber-700 dark:text-amber-300 font-bold">
                            نمایش {BOM_MODAL_VISIBLE_CAP} مورد اول از {visibleItems.length} کالا؛ برای یافتن سریع‌تر، کد یا نام کالا را جستجو کنید.
                          </div>
                        )}
                        {visibleItems.length === 0 && (
                          <div className="col-span-full py-3 text-center text-[11px] text-slate-400 font-bold">
                            کالایی با این مشخصات یافت نشد.
                          </div>
                        )}
                      </div>
                    </>
                  ) : (
                    <input
                      type="text"
                      value={editingBom.finishedItemName || ''}
                      onChange={e => setEditingBom({ ...editingBom, finishedItemName: e.target.value })}
                      placeholder="نام محصول تولیدی (مثال: نخ DTY 150/48)"
                      className="erp-compact-input w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-bold"
                    />
                  )}
                </div>
              );
            })()}

            {/* BOM Packaging Tare Weights & Lock Section */}
            <div className="p-3.5 rounded-2xl border border-orange-200 dark:border-orange-800 bg-orange-50/50 dark:bg-orange-950/20 space-y-3 text-xs">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <h4 className="font-black text-orange-900 dark:text-orange-200">
                    پارامترهای بسته‌بندی، وزن دوک و کارتن و قفل باسکول:
                  </h4>
                  <p className="text-[11px] text-orange-700/80 dark:text-orange-300/80">
                    این مقادیر هنگام توزین خط تولید برای تمام کالاهای متصل به این فرمول اعمال می‌شوند.
                  </p>
                </div>
                <span className="font-mono text-[11px] font-black px-2.5 py-1 rounded-xl bg-white dark:bg-slate-900 border border-orange-200 dark:border-orange-800 text-orange-700 dark:text-orange-300 shrink-0 self-start sm:self-auto" dir="ltr">
                  Tare: {(
                    ((editingBom.cartonWeightGrams ?? 1450) +
                      (editingBom.defaultConesPerCarton ?? 6) * (editingBom.coneWeightGrams ?? 110)) /
                    1000
                  ).toFixed(3)} Kg
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 items-end">
                <div>
                  <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300 block mb-1">تعداد دوک پیش‌فرض</label>
                  <input
                    type="number"
                    min={1}
                    dir="ltr"
                    value={editingBom.defaultConesPerCarton ?? 6}
                    onChange={e => setEditingBom({ ...editingBom, defaultConesPerCarton: Math.max(1, parseInt(e.target.value) || 1) })}
                    className="no-spinner erp-compact-input w-full px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono font-black text-sm text-center"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300 block mb-1">وزن کارتن خالی (گرم)</label>
                  <input
                    type="number"
                    min={0}
                    dir="ltr"
                    value={editingBom.cartonWeightGrams ?? 1450}
                    onChange={e => setEditingBom({ ...editingBom, cartonWeightGrams: Math.max(0, parseInt(e.target.value) || 0) })}
                    className="no-spinner erp-compact-input w-full px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono font-black text-sm text-center"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300 block mb-1">وزن هر دوک (گرم)</label>
                  <input
                    type="number"
                    min={0}
                    dir="ltr"
                    value={editingBom.coneWeightGrams ?? 110}
                    onChange={e => setEditingBom({ ...editingBom, coneWeightGrams: Math.max(0, parseInt(e.target.value) || 0) })}
                    className="no-spinner erp-compact-input w-full px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono font-black text-sm text-center"
                  />
                </div>
                <label className="flex items-center gap-2 p-2 rounded-xl border border-amber-300 dark:border-amber-700 bg-amber-50/90 dark:bg-amber-950/40 cursor-pointer h-[38px]">
                  <input
                    type="checkbox"
                    checked={Boolean(editingBom.isTareLocked)}
                    onChange={e => setEditingBom({ ...editingBom, isTareLocked: e.target.checked })}
                    className="accent-amber-600 w-4 h-4 shrink-0"
                  />
                  <span className="font-black text-[11px] text-amber-900 dark:text-amber-200 truncate">
                    قفل وزن دوک و کارتن
                  </span>
                </label>
              </div>
            </div>

            {/* Components Section (Spacious Responsive Grid Row Layout - 100% Visible Digits & Labels) */}
            <div className="space-y-3 pt-2 border-t border-slate-100 dark:border-slate-800">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <h4 className="text-xs font-black text-slate-800 dark:text-slate-100">
                    اجزای مصرفی فرمول تولید (انتخاب از کالاهای تعریف‌شده سیستم و کسر خودکار از «{PRODUCTION_FLOOR_WAREHOUSE_NAME}»):
                  </h4>
                  <p className="text-[11px] text-slate-500">
                    هر قلم مصرفی را از کالاهای تعریف‌شده انتخاب کرده و مبنای کسر (وزن در ۱ کیلو، درصد از وزن خالص لیبل، تعداد در هر کارتن یا تعداد در هر دوک) را تعیین کنید.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => openCreateItemAt(selectedGroupId)}
                    className="px-2.5 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 text-[11px] font-bold flex items-center gap-1 hover:bg-slate-200 cursor-pointer"
                    title="تعریف کالای ماده اولیه یا بسته‌بندی جدید در درخت کالا"
                  >
                    <Plus size={13} />
                    <span>تعریف کالای جدید در سیستم</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleSyncEditingBomWithWarehouseWacc}
                    className="px-2.5 py-1.5 rounded-xl bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 text-[11px] font-black flex items-center gap-1 hover:bg-indigo-100 cursor-pointer"
                    title="بروزرسانی نرخ واحد کلیه اقلام از میانگین موزون لحظه‌ای انبار (WACC)"
                  >
                    <RefreshCw size={13} />
                    <span>بروزرسانی نرخ از میانگین موزون انبار</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleAddComponentToEditingBom}
                    className="px-3 py-1.5 rounded-xl bg-orange-600 hover:bg-orange-700 text-white text-xs font-black flex items-center gap-1 shadow-xs cursor-pointer"
                  >
                    <Plus size={14} />
                    <span>افزودن جزء مصرفی به فرمول</span>
                  </button>
                </div>
              </div>

              <div className="border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden bg-slate-50/40 dark:bg-slate-900/40">
                {/* Desktop Column Header Bar */}
                <div className="hidden lg:grid lg:grid-cols-[36px_minmax(0,2.5fr)_minmax(0,1.45fr)_minmax(0,0.95fr)_minmax(0,0.75fr)_minmax(0,0.75fr)_minmax(0,1.35fr)_minmax(0,1.05fr)_48px] gap-2.5 px-3 py-2.5 bg-slate-100 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-700 text-[11px] font-black text-slate-700 dark:text-slate-300 items-center">
                  <div className="text-center">ردیف</div>
                  <div>انتخاب کالای مصرفی (از کالاهای تعریف‌شده سیستم)</div>
                  <div>مبنای مصرف و کسر از انبار</div>
                  <div className="text-center">مقدار / درصد</div>
                  <div className="text-center">پرت جزء (%)</div>
                  <div className="text-center">واحد</div>
                  <div className="text-center">نرخ میانگین موزون (ریال)</div>
                  <div className="text-center">سهم در ۱ کیلو محصول</div>
                  <div className="text-center">حذف</div>
                </div>

                {/* Component Rows */}
                <div className="divide-y divide-slate-200/80 dark:divide-slate-800">
                  {(editingBom.components || []).map((comp, idx) => {
                    const matchedItem = resolveComponentDefinedItem(comp, erpState.items || []);
                    const waccInfo = matchedItem ? itemWaccMap.get(matchedItem.id) : undefined;
                    const basis: ErpBomConsumptionBasis = comp.consumptionBasis || 'PER_KG_NET';
                    const conesPerCarton = Math.max(1, Number(editingBom.defaultConesPerCarton ?? 6));
                    const stdCartonNetKg = 23.5;
                    const wasteFactor = 1 + Math.max(0, Number(comp.wastePercent || 0)) / 100;
                    let effectivePer1Kg = Number(comp.qtyPerKgOutput || 0) * wasteFactor;
                    if (basis === 'PERCENT_OF_NET') {
                      const pct = Number(comp.consumptionPercent ?? (comp.qtyPerKgOutput || 0) * 100);
                      effectivePer1Kg = (pct / 100) * wasteFactor;
                    } else if (basis === 'PER_CARTON') {
                      effectivePer1Kg = (Number(comp.qtyPerKgOutput || 0) * wasteFactor) / stdCartonNetKg;
                    } else if (basis === 'PER_CONE') {
                      effectivePer1Kg = (Number(comp.qtyPerKgOutput || 0) * conesPerCarton * wasteFactor) / stdCartonNetKg;
                    }
                    const effectiveRate =
                      waccInfo && waccInfo.costSource === 'WACC_WAREHOUSE' && waccInfo.waccUnitCostRials > 0
                        ? waccInfo.waccUnitCostRials
                        : Number(comp.unitCostRials || matchedItem?.unitCost || 0);
                    const totalPartPerKg = Math.round(effectivePer1Kg * effectiveRate);

                    return (
                      <div
                        key={comp.id || idx}
                        className="p-3 bg-white dark:bg-slate-900 hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-[36px_minmax(0,2.5fr)_minmax(0,1.45fr)_minmax(0,0.95fr)_minmax(0,0.75fr)_minmax(0,0.75fr)_minmax(0,1.35fr)_minmax(0,1.05fr)_48px] gap-2.5 items-start"
                      >
                        {/* 1. Row Index */}
                        <div className="flex items-center justify-between lg:justify-center sm:col-span-2 lg:col-span-1 pt-0 lg:pt-1">
                          <span className="w-7 h-7 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono font-black text-xs text-slate-700 dark:text-slate-200 flex items-center justify-center">
                            {idx + 1}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleRemoveComponentFromEditingBom(idx)}
                            className="lg:hidden px-2.5 py-1 rounded-lg text-xs font-bold text-rose-600 bg-rose-50 dark:bg-rose-950/40 flex items-center gap-1 cursor-pointer"
                          >
                            <Trash2 size={13} />
                            <span>حذف ردیف</span>
                          </button>
                        </div>

                        {/* 2. Defined Item Selector */}
                        <div className="sm:col-span-2 lg:col-span-1 space-y-1.5 min-w-0">
                          <label className="lg:hidden block text-[11px] font-bold text-slate-600 dark:text-slate-300">
                            انتخاب کالای مصرفی (از کالاهای تعریف‌شده):
                          </label>
                          <SearchableItemPicker
                            items={bomComponentCandidateItems}
                            value={matchedItem?.id || comp.itemId || ''}
                            onChange={nextId => handleSelectDefinedItemForComponent(idx, nextId)}
                            showStockBadge={false}
                            placeholder="-- انتخاب کالا از فهرست کالاهای تعریف‌شده --"
                            getItemExtraLabel={itm => {
                              const info = itemWaccMap.get(itm.id);
                              const prdStock = info?.productionWhStockQty ?? 0;
                              return `تولید: ${prdStock} ${itm.unit || 'Kg'}`;
                            }}
                          />
                          {matchedItem ? (
                            <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                              <span className="px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 font-black">
                                کالای متصل: {matchedItem.code}
                              </span>
                              <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 font-mono font-bold">
                                موجودی انبار تولید: {(waccInfo?.productionWhStockQty ?? 0).toLocaleString()} {matchedItem.unit}
                              </span>
                            </div>
                          ) : (
                            <input
                              type="text"
                              value={comp.itemName}
                              onChange={e => handleUpdateComponentInEditingBom(idx, { itemName: e.target.value })}
                              placeholder="نام قلم یا انتخاب از لیست بالا..."
                              className="erp-compact-input w-full px-2.5 py-1.5 rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50/40 dark:bg-amber-950/20 text-xs font-bold"
                            />
                          )}
                          {(comp.sayanFormulaExpr || comp.sayanSlotName) && (
                            <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-indigo-700 dark:text-indigo-300">
                              {comp.sayanSlotName ? (
                                <span className="px-1.5 py-0.5 rounded bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800/60 font-bold">
                                  اسلات: {comp.sayanSlotName}
                                </span>
                              ) : null}
                              {comp.sayanFormulaExpr ? (
                                <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono" dir="ltr">
                                  {comp.sayanFormulaExpr}
                                </span>
                              ) : null}
                            </div>
                          )}
                        </div>

                        {/* 3. Consumption Basis */}
                        <div className="min-w-0">
                          <label className="lg:hidden block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                            مبنای مصرف و کسر از انبار:
                          </label>
                          <select
                            value={basis}
                            onChange={e => {
                              const nextBasis = e.target.value as ErpBomConsumptionBasis;
                              if (nextBasis === 'PERCENT_OF_NET') {
                                const pct = comp.consumptionPercent ?? Number(((comp.qtyPerKgOutput || 1) * 100).toFixed(2));
                                handleUpdateComponentInEditingBom(idx, {
                                  consumptionBasis: nextBasis,
                                  consumptionPercent: pct,
                                  qtyPerKgOutput: Number((pct / 100).toFixed(6))
                                });
                              } else if (nextBasis === 'PER_CARTON' || nextBasis === 'PER_CONE') {
                                handleUpdateComponentInEditingBom(idx, {
                                  consumptionBasis: nextBasis,
                                  qtyPerKgOutput: comp.qtyPerKgOutput && comp.qtyPerKgOutput >= 1 ? comp.qtyPerKgOutput : 1,
                                  unit: matchedItem?.unit || 'عدد'
                                });
                              } else {
                                handleUpdateComponentInEditingBom(idx, {
                                  consumptionBasis: nextBasis
                                });
                              }
                            }}
                            className="erp-compact-input w-full px-2.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-black text-xs text-slate-900 dark:text-slate-100"
                          >
                            <option value="PER_KG_NET">ضریب در ۱ کیلو خالص</option>
                            <option value="PERCENT_OF_NET">درصد از وزن خالص لیبل (%)</option>
                            <option value="PER_CARTON">تعداد در هر کارتن تولیدی</option>
                            <option value="PER_CONE">تعداد در هر دوک داخل کارتن</option>
                          </select>
                        </div>

                        {/* 4. Quantity / Percentage */}
                        <div className="min-w-0">
                          <label className="lg:hidden block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                            مقدار / درصد مصرف:
                          </label>
                          {basis === 'PERCENT_OF_NET' ? (
                            <div>
                              <input
                                type="number"
                                step="0.1"
                                dir="ltr"
                                value={comp.consumptionPercent ?? Number(((comp.qtyPerKgOutput || 0) * 100).toFixed(2))}
                                onChange={e => {
                                  const pct = parseFloat(e.target.value) || 0;
                                  handleUpdateComponentInEditingBom(idx, {
                                    consumptionPercent: pct,
                                    qtyPerKgOutput: Number((pct / 100).toFixed(6))
                                  });
                                }}
                                className="no-spinner erp-compact-input w-full px-2.5 py-2 rounded-xl border border-indigo-300 dark:border-indigo-700 bg-indigo-50/40 dark:bg-indigo-950/20 text-center font-mono font-black text-sm text-indigo-700 dark:text-indigo-300"
                              />
                              <span className="block text-[10px] text-center text-slate-500 mt-1 font-mono font-bold" dir="ltr">
                                {(Number(comp.consumptionPercent ?? (comp.qtyPerKgOutput || 0) * 100) / 100).toFixed(3)} Kg/Kg
                              </span>
                            </div>
                          ) : (
                            <div>
                              <input
                                type="number"
                                step={basis === 'PER_KG_NET' ? '0.001' : '1'}
                                dir="ltr"
                                value={comp.qtyPerKgOutput}
                                onChange={e => handleUpdateComponentInEditingBom(idx, { qtyPerKgOutput: parseFloat(e.target.value) || 0 })}
                                className="no-spinner erp-compact-input w-full px-2.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-center font-mono font-black text-sm text-slate-900 dark:text-white"
                              />
                              <span className="block text-[10px] text-center text-slate-500 mt-1 font-bold">
                                {basis === 'PER_CARTON'
                                  ? 'در هر کارتن'
                                  : basis === 'PER_CONE'
                                  ? `در هر دوک (×${conesPerCarton})`
                                  : 'در هر ۱ کیلو خالص'}
                              </span>
                            </div>
                          )}
                        </div>

                        {/* 5. Component Waste Percent */}
                        <div className="min-w-0">
                          <label className="lg:hidden block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                            پرت جزء (%):
                          </label>
                          <input
                            type="number"
                            step="0.1"
                            min={0}
                            dir="ltr"
                            value={comp.wastePercent ?? 0}
                            onChange={e => handleUpdateComponentInEditingBom(idx, { wastePercent: Math.max(0, parseFloat(e.target.value) || 0) })}
                            className="no-spinner erp-compact-input w-full px-2.5 py-2 rounded-xl border border-amber-300 dark:border-amber-700 bg-amber-50/30 dark:bg-amber-950/20 text-center font-mono font-black text-sm text-amber-700 dark:text-amber-300"
                          />
                          <span className="block text-[10px] text-center text-amber-700/80 dark:text-amber-400 mt-1 font-mono font-bold">
                            {Number(comp.wastePercent || 0)}% پرت
                          </span>
                        </div>

                        {/* 6. Unit */}
                        <div className="min-w-0">
                          <label className="lg:hidden block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                            واحد شمارش:
                          </label>
                          <input
                            type="text"
                            value={comp.unit}
                            onChange={e => handleUpdateComponentInEditingBom(idx, { unit: e.target.value })}
                            placeholder="کیلوگرم"
                            className="erp-compact-input w-full px-2 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-center font-black text-xs text-slate-800 dark:text-slate-100"
                          />
                        </div>

                        {/* 7. Unit Cost / WACC (Rials) */}
                        <div className="min-w-0">
                          <label className="lg:hidden block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                            نرخ میانگین موزون (ریال):
                          </label>
                          <input
                            type="number"
                            dir="ltr"
                            value={comp.unitCostRials || 0}
                            onChange={e => handleUpdateComponentInEditingBom(idx, { unitCostRials: parseFloat(e.target.value) || 0 })}
                            className="no-spinner erp-compact-input w-full px-2.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-center font-mono font-black text-sm text-slate-900 dark:text-white"
                          />
                          <div className="mt-1 text-center space-y-0.5">
                            <span className="block text-[10px] font-mono font-black text-slate-600 dark:text-slate-300" dir="ltr">
                              {Number(comp.unitCostRials || 0).toLocaleString()} ریال
                            </span>
                            {waccInfo && (
                              <span className="block text-[10px] font-bold text-indigo-600 dark:text-indigo-400">
                                {waccInfo.costSource === 'WACC_WAREHOUSE'
                                  ? `میانگین موزون انبار: ${waccInfo.waccUnitCostRials.toLocaleString()}`
                                  : `نرخ پایه کالا: ${waccInfo.waccUnitCostRials.toLocaleString()}`}
                              </span>
                            )}
                          </div>
                        </div>

                        {/* 8. Cost Share per 1 Kg Output */}
                        <div className="min-w-0">
                          <label className="lg:hidden block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                            سهم در ۱ کیلو محصول:
                          </label>
                          <div
                            className="px-2.5 py-2 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/60 text-center font-mono font-black text-xs text-emerald-800 dark:text-emerald-300 min-h-[36px] flex items-center justify-center"
                            dir="ltr"
                          >
                            {totalPartPerKg.toLocaleString()} ریال
                          </div>
                        </div>

                        {/* 9. Delete Button (Desktop) */}
                        <div className="hidden lg:flex items-center justify-center pt-0.5">
                          <button
                            type="button"
                            onClick={() => handleRemoveComponentFromEditingBom(idx)}
                            className="w-9 h-9 rounded-xl flex items-center justify-center bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-600 dark:text-rose-400 hover:bg-rose-600 hover:text-white cursor-pointer transition-colors shrink-0"
                            title="حذف این جزء از فرمول"
                          >
                            <Trash2 size={15} />
                          </button>
                        </div>
                      </div>
                    );
                  })}

                  {(editingBom.components || []).length === 0 && (
                    <div className="p-8 text-center text-slate-400 font-bold text-xs">
                      هنوز هیچ جزء مصرفی به این فرمول افزوده نشده است. دکمه «افزودن جزء مصرفی به فرمول» را بزنید.
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Live Cost Calculation Engine Bar (Accounting Standard WACC + Direct Labor + Factory Overhead = COGM) */}
            {(() => {
              const liveModalEval = evaluateBomCostAndConsumption({
                bom: editingBom,
                items: erpState.items || [],
                waccMap: itemWaccMap,
                batchNetWeightKg: 23.5,
                batchCartonsCount: 1,
                batchConesCount: Math.max(1, Number(editingBom.defaultConesPerCarton ?? 6))
              });
              const totalMaterialsCost = liveModalEval.rawMaterialsCostPerKgRials;
              const labor = liveModalEval.directLaborPerKgRials;
              const overhead = liveModalEval.factoryOverheadPerKgRials;
              const totalCostPerKg = liveModalEval.cogmPerKgRials;

              return (
                <div className="bg-gradient-to-l from-slate-900 via-indigo-950 to-slate-900 text-white p-4 rounded-2xl border border-indigo-500/20 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                  <div>
                    <span className="text-slate-400 block text-[10px]">بهای مواد مصرفی هر کیلو (میانگین موزون WACC):</span>
                    <strong className="font-mono font-black text-sm text-amber-300" dir="ltr">{totalMaterialsCost.toLocaleString()} ریال</strong>
                  </div>
                  <div>
                    <span className="text-slate-400 block text-[10px]">دستمزد مستقیم هر کیلو:</span>
                    <strong className="font-mono font-black text-sm text-blue-300" dir="ltr">{labor.toLocaleString()} ریال</strong>
                  </div>
                  <div>
                    <span className="text-slate-400 block text-[10px]">سربار ساخت هر کیلو:</span>
                    <strong className="font-mono font-black text-sm text-purple-300" dir="ltr">{overhead.toLocaleString()} ریال</strong>
                  </div>
                  <div className="bg-emerald-500/20 p-2 rounded-xl border border-emerald-400/30">
                    <span className="text-emerald-300 block text-[10px] font-bold">بهای تمام‌شده ۱ کیلو محصول نهایی (COGM):</span>
                    <strong className="font-mono font-black text-base text-emerald-400" dir="ltr">{totalCostPerKg.toLocaleString()} ریال</strong>
                  </div>
                </div>
              );
            })()}

              {/* Notes */}
              <div>
                <label className="font-bold text-xs block mb-1">یادداشت‌ها و مشخصات فنی فرمول</label>
                <textarea
                  value={editingBom.notes || ''}
                  onChange={e => setEditingBom({ ...editingBom, notes: e.target.value })}
                  placeholder="توضیحات تکمیلی، استاندارد آزمایشگاهی، رطوبت مجاز و..."
                  rows={2}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-bold"
                />
              </div>
            </div>

            {/* Fixed Footer Buttons */}
            <div className="shrink-0 px-4 sm:px-6 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-900/95 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setShowAddEditBomModal(false);
                  setEditingBom(null);
                }}
                className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-bold text-slate-600 dark:text-slate-400 hover:bg-slate-100 cursor-pointer"
              >
                انصراف
              </button>
              <button
                type="button"
                onClick={handleSaveBom}
                className="px-6 py-2 rounded-xl bg-orange-600 hover:bg-orange-700 text-white text-xs font-black shadow-md flex items-center gap-1.5 cursor-pointer"
              >
                <CheckCircle2 size={15} />
                <span>ذخیره رسمی فرمول ساخت (BOM)</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* --------------------------------------------------------------------------------- */}
      {/* MODAL: BOM BATCH SIMULATION & REQUIREMENTS CALCULATOR */}
      {/* --------------------------------------------------------------------------------- */}
      {showSimulationModal && simulationBom && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4">
          <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 max-w-4xl w-full max-h-[90vh] sm:max-h-[92vh] overflow-y-auto custom-scrollbar p-5 sm:p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-xl bg-indigo-50 dark:bg-indigo-950/40 text-indigo-600 flex items-center justify-center border border-indigo-200 dark:border-indigo-800">
                  <Calculator size={20} />
                </div>
                <div>
                  <h3 className="font-black text-sm text-slate-800 dark:text-slate-100">
                    شبیه‌سازی سفارش تولید، محاسبه مواد مصرفی و بهای تمام‌شده (میانگین موزون WACC)
                  </h3>
                  <p className="text-xs text-slate-400">محاسبه دقیق اقلام کسرشونده از انبار تولید بر اساس وزن، درصد، کارتن و دوک</p>
                </div>
              </div>
              <button
                onClick={() => {
                  setShowSimulationModal(false);
                  setSimulationBom(null);
                }}
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            {/* Inputs: Select BOM & Batch Target Kg */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs bg-slate-50 dark:bg-slate-800/40 p-4 rounded-2xl border border-slate-100 dark:border-slate-800">
              <div>
                <label className="font-bold block mb-1">فرمول ساخت انتخابی:</label>
                <select
                  value={simulationBom.id}
                  onChange={e => {
                    const sel = allBoms.find(b => b.id === e.target.value);
                    if (sel) setSimulationBom(sel);
                  }}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-bold"
                >
                  {allBoms.map(b => (
                    <option key={b.id} value={b.id}>{b.code} — {b.title}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="font-bold block mb-1">حجم کل سفارش تولید (کیلوگرم نخ خالص):</label>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    step="100"
                    value={simulationBatchQtyKg}
                    onChange={e => setSimulationBatchQtyKg(Math.max(1, parseFloat(e.target.value) || 0))}
                    className="flex-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono font-black text-indigo-600 text-sm"
                  />
                  <div className="flex gap-1">
                    {[1000, 5000, 10000, 25000].map(val => (
                      <button
                        key={val}
                        type="button"
                        onClick={() => setSimulationBatchQtyKg(val)}
                        className={`px-2 py-1 rounded-lg text-[10px] font-bold border ${simulationBatchQtyKg === val ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white dark:bg-slate-800 border-slate-200 text-slate-600'}`}
                      >
                        {(val / 1000)}t
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            {/* Simulation Results Printable Card */}
            <div id="bom-simulation-ticket" className="space-y-4">
              {(() => {
                const simAssignedItems = getBomAssignedItemsList(simulationBom);
                const batchKg = simulationBatchQtyKg;
                const estCartons = Math.max(1, Math.round(batchKg / 23.5));
                const conesPerCarton = Math.max(1, Number(simulationBom.defaultConesPerCarton ?? 6));
                const estCones = estCartons * conesPerCarton;
                const simEval = evaluateBomCostAndConsumption({
                  bom: simulationBom,
                  items: erpState.items || [],
                  waccMap: itemWaccMap,
                  batchNetWeightKg: batchKg,
                  batchCartonsCount: estCartons,
                  batchConesCount: estCones
                });

                const costPerKg = simEval.cogmPerKgRials;
                const batchMaterialsCost = simEval.batchRawMaterialsCostRials;
                const batchLaborCost = simEval.batchDirectLaborCostRials;
                const batchOverheadCost = simEval.batchFactoryOverheadCostRials;
                const batchTotalCost = simEval.batchTotalCogmRials;

                return (
                  <>
                    {simAssignedItems.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5 bg-indigo-50/50 dark:bg-indigo-950/20 px-3 py-2 rounded-xl border border-indigo-200/70 dark:border-indigo-800 text-[11px]">
                        <span className="font-black text-indigo-800 dark:text-indigo-300">کالاهای متصل به این فرمول:</span>
                        {simAssignedItems.map(ai => (
                          <span key={ai.id} className="px-2 py-0.5 rounded-lg bg-white dark:bg-slate-900 border border-indigo-200 dark:border-indigo-800 font-bold">
                            {ai.code} — {ai.name}
                          </span>
                        ))}
                      </div>
                    )}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                      <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-800 border border-slate-100 dark:border-slate-800">
                        <span className="text-slate-400 block text-[10px]">تولید نخ خالص هدف:</span>
                        <strong className="font-mono font-black text-sm text-slate-800 dark:text-slate-100" dir="ltr">
                          {batchKg.toLocaleString()} Kg (~{estCartons} کارتن)
                        </strong>
                      </div>
                      <div className="p-3 rounded-2xl bg-amber-50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-900/30">
                        <span className="text-amber-700 dark:text-amber-400 block text-[10px]">ضایعات استاندارد:</span>
                        <strong className="font-mono font-black text-sm text-amber-700 dark:text-amber-300" dir="ltr">
                          {((batchKg * (simulationBom.wastePercent || 0)) / 100).toFixed(1)} Kg ({simulationBom.wastePercent}%)
                        </strong>
                      </div>
                      <div className="p-3 rounded-2xl bg-blue-50 dark:bg-blue-950/20 border border-blue-200 dark:border-blue-900/30">
                        <span className="text-blue-700 dark:text-blue-400 block text-[10px]">بهای تمام‌شده هر کیلو (COGM):</span>
                        <strong className="font-mono font-black text-sm text-blue-700 dark:text-blue-300" dir="ltr">{costPerKg.toLocaleString()} ریال</strong>
                      </div>
                      <div className="p-3 rounded-2xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800">
                        <span className="text-emerald-700 dark:text-emerald-300 block text-[10px] font-bold">کل بهای تمام‌شده سفارش:</span>
                        <strong className="font-mono font-black text-sm text-emerald-600" dir="ltr">{batchTotalCost.toLocaleString()} ریال</strong>
                      </div>
                    </div>

                    {/* Breakdown Table */}
                    <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-2xl">
                      <table className="w-full text-right text-xs">
                        <thead className="bg-slate-50 dark:bg-slate-800/60 font-black text-slate-600 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                          <tr>
                            <th className="p-2.5 text-center">ردیف</th>
                            <th className="p-2.5">کالای مصرفی</th>
                            <th className="p-2.5 text-center">مبنای مصرف</th>
                            <th className="p-2.5 text-center font-black text-indigo-600">کل مقدار مورد نیاز در بچ</th>
                            <th className="p-2.5 text-center">موجودی انبار تولید</th>
                            <th className="p-2.5 text-center">نرخ میانگین موزون (ریال)</th>
                            <th className="p-2.5 text-center font-black text-emerald-600">مجموع هزینه قلم (ریال)</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                          {simEval.components.map((line, idx) => {
                            const basisLabel =
                              line.consumptionBasis === 'PERCENT_OF_NET'
                                ? `${line.inputQtyOrPercent}% وزن خالص`
                                : line.consumptionBasis === 'PER_CARTON'
                                ? `${line.inputQtyOrPercent} در هر کارتن`
                                : line.consumptionBasis === 'PER_CONE'
                                ? `${line.inputQtyOrPercent} در هر دوک`
                                : `${line.inputQtyOrPercent} در هر کیلو`;
                            return (
                              <tr key={`${line.itemId}_${idx}`} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/30">
                                <td className="p-2.5 text-center font-mono text-slate-400">{idx + 1}</td>
                                <td className="p-2.5 font-bold text-slate-800 dark:text-slate-200">
                                  <span className="font-mono text-orange-600 ml-1">{line.itemCode}</span>
                                  <span>{line.itemName}</span>
                                </td>
                                <td className="p-2.5 text-center text-[11px] text-slate-500">
                                  {basisLabel}
                                  {line.wastePercent > 0 ? ` (+${line.wastePercent}% پرت)` : ''}
                                </td>
                                <td className="p-2.5 text-center font-mono font-black text-indigo-600 bg-indigo-50/40 dark:bg-indigo-950/20" dir="ltr">
                                  {line.batchConsumedQty.toLocaleString()} {line.unit}
                                </td>
                                <td className="p-2.5 text-center font-mono" dir="ltr">
                                  {line.productionWhStockQty.toLocaleString()} {line.unit}
                                </td>
                                <td className="p-2.5 text-center font-mono text-slate-500" dir="ltr">
                                  {line.waccUnitCostRials.toLocaleString()}
                                </td>
                                <td className="p-2.5 text-center font-mono font-bold text-slate-800 dark:text-slate-200" dir="ltr">
                                  {line.batchTotalCostRials.toLocaleString()}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                        <tfoot className="bg-slate-50 dark:bg-slate-800 font-bold border-t border-slate-200 dark:border-slate-800">
                          <tr>
                            <td colSpan={6} className="p-2.5 text-left font-black">مجموع بهای کل مواد مصرفی بچ (به نرخ میانگین موزون):</td>
                            <td className="p-2.5 text-center font-mono font-black text-emerald-600" dir="ltr">
                              {batchMaterialsCost.toLocaleString()} ریال
                            </td>
                          </tr>
                          <tr>
                            <td colSpan={6} className="p-2.5 text-left">مجموع هزینه دستمزد مستقیم بچ:</td>
                            <td className="p-2.5 text-center font-mono" dir="ltr">
                              {batchLaborCost.toLocaleString()} ریال
                            </td>
                          </tr>
                          <tr>
                            <td colSpan={6} className="p-2.5 text-left">مجموع هزینه سربار ساخت بچ:</td>
                            <td className="p-2.5 text-center font-mono" dir="ltr">
                              {batchOverheadCost.toLocaleString()} ریال
                            </td>
                          </tr>
                          <tr className="bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 font-black">
                            <td colSpan={6} className="p-3 text-left text-sm">جمع کل بهای تمام‌شده تولید این سفارش (COGM):</td>
                            <td className="p-3 text-center font-mono text-base" dir="ltr">
                              {batchTotalCost.toLocaleString()} ریال
                            </td>
                          </tr>
                        </tfoot>
                      </table>
                    </div>
                  </>
                );
              })()}
            </div>

            {/* Footer */}
            <div className="flex items-center justify-between pt-3 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => handlePrintElement('bom-simulation-ticket')}
                className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 text-xs font-black text-slate-700 dark:text-slate-300 flex items-center gap-1.5 cursor-pointer"
              >
                <Printer size={15} />
                <span>چاپ کارنامه مواد و برآورد بهای سفارش</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setShowSimulationModal(false);
                  setSimulationBom(null);
                }}
                className="px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black cursor-pointer shadow-sm"
              >
                بستن پنجره شبیه‌سازی
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Sayan DRY_RUN Payload Isolation Preview Modal */}
      {sayanPreviewModalData && (
        <div
          className="fixed inset-0 z-[130] bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-3"
          onClick={() => setSayanPreviewModalData(null)}
        >
          <div
            className="w-full max-w-2xl max-h-[85vh] flex flex-col bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-2xl overflow-hidden"
            onClick={e => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h3 className="text-xs font-black text-slate-800 dark:text-slate-100">
                  پیش‌نمایش داده ارسالی به سایان (DRY RUN — بدون ثبت واقعی)
                </h3>
                <p className="text-[10px] text-slate-500 mt-0.5">{sayanPreviewModalData.message}</p>
              </div>
              <button
                type="button"
                onClick={() => setSayanPreviewModalData(null)}
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-4 space-y-3 text-xs">
              <div className="p-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 text-[11px] font-bold">
                {sayanPreviewModalData.excludedDelkamExtraKeys.length > 0
                  ? `فیلدهای اختصاصی دلکام که قبل از ارسال به سایان حذف شدند: ${sayanPreviewModalData.excludedDelkamExtraKeys.join(' ، ')}`
                  : 'تضمین جداسازی فعال است: هیچ فیلد اضافی دلکام (delkamExtras) در این بسته ارسالی وجود ندارد.'}
              </div>
              <pre
                dir="ltr"
                className="p-3 rounded-xl bg-slate-950 text-emerald-300 text-[11px] font-mono overflow-x-auto max-h-[50vh]"
              >
                {JSON.stringify(sayanPreviewModalData.sayanPayload, null, 2)}
              </pre>
            </div>
            <div className="px-4 py-2.5 border-t border-slate-100 dark:border-slate-800 flex justify-end">
              <button
                type="button"
                onClick={() => setSayanPreviewModalData(null)}
                className="px-4 py-1.5 rounded-xl bg-slate-800 text-white text-xs font-black cursor-pointer"
              >
                بستن
              </button>
            </div>
          </div>
        </div>
      )}
      {voucherToDelete && (
        <div
          className="fixed inset-0 z-[1300] bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => !deletingVoucher && setVoucherToDelete(null)}
        >
          <div
            className="w-full max-w-md bg-white dark:bg-slate-900 rounded-2xl border border-rose-200 dark:border-rose-900/60 shadow-2xl overflow-hidden"
            onClick={e => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-rose-700 dark:text-rose-400 font-black text-sm">
                <Trash2 size={18} />
                <span>حذف دائمی سند تولید دلکام</span>
              </div>
              <button
                type="button"
                disabled={deletingVoucher}
                onClick={() => setVoucherToDelete(null)}
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-50"
              >
                <X size={16} />
              </button>
            </div>
            <div className="p-5 space-y-3 text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
              <p className="font-bold">
                آیا از حذف دائمی سند تولید دستی/تستی زیر اطمینان دارید؟
              </p>
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-1 text-[11px]">
                <div><span className="text-slate-400">شماره / بایگانی: </span><span className="font-mono font-black">{voucherToDelete.voucherNo} / {voucherToDelete.archiveCode}</span></div>
                <div><span className="text-slate-400">محصول: </span><span className="font-black">{voucherToDelete.itemName}</span> ({voucherToDelete.itemCode})</div>
                <div><span className="text-slate-400">خط تولید: </span><span>{voucherToDelete.lineName}</span></div>
                <div><span className="text-slate-400">وزن خالص: </span><span className="font-mono font-bold">{Number(voucherToDelete.totalNetWeightKg || 0).toLocaleString('fa-IR')} KG</span></div>
              </div>
              <p className="text-[11px] text-rose-600 dark:text-rose-400 font-bold">
                این سند از دیتابیس اصلی سرور، کش مرورگر و حافظه حذف می‌شود و دیگر بازنمی‌گردد. (اسناد سایان دست‌نخورده می‌مانند.)
              </p>
            </div>
            <div className="px-5 py-3.5 border-t border-slate-100 dark:border-slate-800 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={deletingVoucher}
                onClick={() => setVoucherToDelete(null)}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                انصراف
              </button>
              <button
                type="button"
                disabled={deletingVoucher}
                onClick={handleConfirmDeleteVoucher}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-black inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Trash2 size={14} />
                <span>{deletingVoucher ? 'در حال حذف...' : 'بله، حذف دائمی شود'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
