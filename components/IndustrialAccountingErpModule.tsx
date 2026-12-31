import React, { useState, useEffect } from 'react';
import {
  Scale,
  Factory,
  Boxes,
  ShoppingCart,
  Plus,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  Truck,
  Package,
  ArrowLeftRight,
  Landmark,
  CreditCard,
  ClipboardList,
  Cpu,
  Building2,
  ChevronDown,
  ChevronLeft,
  FolderKanban,
  Maximize2,
  Minimize2,
  LogOut,
  X,
  Unlock,
  Layers,
  Download,
  Bot,
  Trash2,
  Archive,
  Upload,
  RotateCcw,
  FileArchive,
  History,
  ShieldCheck,
  Server,
  FileSpreadsheet,
  Users,
  Menu,
  MoreVertical,
  Search,
  SlidersHorizontal,
  Activity,
  Copy,
  Check
} from 'lucide-react';
import { apiCall, getEffectiveApiUrl, getAuthToken, getServerHost } from '../services/apiService';
import { saveBlobAndOpenFile } from '../services/fileService';
import { getSettings } from '../services/storageService';
import { getRolePermissions } from '../services/authService';
import { User, UserRole } from '../types';
import {
  ErpCompanySummary,
  ErpMainCategoryId,
  ErpSubViewId,
  IndustrialErpState,
  ErpCutoverConfig,
  ERP_SIDEBAR_TREE,
  SUBVIEW_TITLES,
  getTodayJalali
} from './industrial-erp/types';
import { lazyWithRetry } from '../utils/lazyWithRetry';
import { recordFrontendDiagnostic, recordZoneLoadMetric } from '../utils/diagnosticLogger';
import { createDefaultIndustrialErpState } from './industrial-erp/defaultState';
import {
  readErpStateFromIndexedDb,
  readErpCartonsFromIndexedDb,
  readAllErpZonesFromIndexedDb,
  writeErpStateToIndexedDb,
  writeErpZoneToIndexedDb,
  clearErpStateFromIndexedDb
} from '../services/erpLocalCache';

const loadWarehouseModule = () =>
  import('./industrial-erp/WarehouseModuleView').then(m => ({ default: m.WarehouseModuleView }));
const loadCommercialModule = () =>
  import('./industrial-erp/CommercialTradeModuleView').then(m => ({ default: m.CommercialTradeModuleView }));
const loadProductionModule = () =>
  import('./industrial-erp/ProductionBomModuleView').then(m => ({ default: m.ProductionBomModuleView }));
const loadTreasuryModule = () =>
  import('./industrial-erp/TreasuryBankingModuleView').then(m => ({ default: m.TreasuryBankingModuleView }));
const loadFinanceModule = () =>
  import('./industrial-erp/FinancialAccountingModuleView').then(m => ({ default: m.FinancialAccountingModuleView }));
const loadPayrollMasterModule = () =>
  import('./industrial-erp/PayrollAssetsMasterModuleView').then(m => ({ default: m.PayrollAssetsMasterModuleView }));

const CARTON_HEAVY_SUBVIEWS = new Set<string>([
  'wh_tracking',
  'wh_stocktaking',
  'wh_cartable',
  'wh_sales_remittance',
  'wh_inter_remittance',
  'wh_inter_receipt',
  'wh_sales_return',
  'wh_archive',
  'prd_archive',
  'prd_line_perf',
  'wacc_pricing',
  'wacc_riali_kardex'
]);

const WarehouseModuleView = lazyWithRetry(loadWarehouseModule, 'WarehouseModuleView');
const CommercialTradeModuleView = lazyWithRetry(loadCommercialModule, 'CommercialTradeModuleView');
const ProductionBomModuleView = lazyWithRetry(loadProductionModule, 'ProductionBomModuleView');
const TreasuryBankingModuleView = lazyWithRetry(loadTreasuryModule, 'TreasuryBankingModuleView');
const FinancialAccountingModuleView = lazyWithRetry(loadFinanceModule, 'FinancialAccountingModuleView');
const PayrollAssetsMasterModuleView = lazyWithRetry(loadPayrollMasterModule, 'PayrollAssetsMasterModuleView');

type ErpDomainKey = 'warehouse' | 'commercial' | 'production' | 'treasury' | 'finance' | 'payroll_master';

const ALL_ERP_ZONES: ErpDomainKey[] = [
  'warehouse',
  'production',
  'finance',
  'treasury',
  'commercial',
  'payroll_master'
];

const ERP_DOMAIN_LOADER_MAP: Record<ErpDomainKey, () => Promise<any>> = {
  warehouse: loadWarehouseModule,
  commercial: loadCommercialModule,
  production: loadProductionModule,
  treasury: loadTreasuryModule,
  finance: loadFinanceModule,
  payroll_master: loadPayrollMasterModule
};

// GTA6-style spatial adjacency: prefetch the most strongly cross-linked accounting zones first while idle
const ERP_ZONE_ADJACENCY: Record<ErpDomainKey, ErpDomainKey[]> = {
  finance: ['treasury', 'commercial', 'warehouse', 'payroll_master', 'production'],
  treasury: ['finance', 'commercial', 'warehouse', 'payroll_master', 'production'],
  warehouse: ['production', 'commercial', 'finance', 'treasury', 'payroll_master'],
  production: ['warehouse', 'commercial', 'finance', 'treasury', 'payroll_master'],
  commercial: ['warehouse', 'finance', 'treasury', 'production', 'payroll_master'],
  payroll_master: ['finance', 'treasury', 'warehouse', 'production', 'commercial']
};

const DOC_TYPE_TO_ERP_ZONE: Record<string, ErpDomainKey> = {
  voucher: 'finance',
  warehouse_doc: 'warehouse',
  remittance: 'warehouse',
  trade_doc: 'commercial',
  sales_order: 'commercial',
  treasury_doc: 'treasury',
  production_voucher: 'production',
  payroll_slip: 'payroll_master'
};

const resolveErpDomainKey = (subId: ErpSubViewId | string): ErpDomainKey => {
  const s = String(subId || '');
  if (s.startsWith('wh_') || s.startsWith('wacc_')) return 'warehouse';
  if (s.startsWith('com_') || s.startsWith('ord_')) return 'commercial';
  if (s.startsWith('prd_')) return 'production';
  if (s.startsWith('trs_')) return 'treasury';
  if (s.startsWith('fin_')) return 'finance';
  return 'payroll_master';
};

const getLoadedZonesFromState = (state: IndustrialErpState | null | undefined): Set<ErpDomainKey> => {
  if (!state) return new Set();
  const marker = (state as any)._loadedZones;
  if (Array.isArray(marker)) {
    return new Set(
      marker.filter((z): z is ErpDomainKey => ALL_ERP_ZONES.includes(z as ErpDomainKey))
    );
  }
  // Legacy full/core state (no _loadedZones array or 'ALL') already includes every zone's collections
  return new Set(ALL_ERP_ZONES);
};

const isZoneLoadedInState = (state: IndustrialErpState | null | undefined, zone: ErpDomainKey): boolean => {
  if (!state) return false;
  return getLoadedZonesFromState(state).has(zone);
};

const isAllZonesLoadedInState = (state: IndustrialErpState | null | undefined): boolean => {
  if (!state) return false;
  const loaded = getLoadedZonesFromState(state);
  return ALL_ERP_ZONES.every(z => loaded.has(z));
};

const getStaleZonesFromState = (state: IndustrialErpState | null | undefined): Set<ErpDomainKey> => {
  if (!state) return new Set();
  const marker = (state as any)._staleZones;
  if (Array.isArray(marker)) {
    return new Set(
      marker.filter((z): z is ErpDomainKey => ALL_ERP_ZONES.includes(z as ErpDomainKey))
    );
  }
  return new Set();
};

const isZoneStaleInState = (state: IndustrialErpState | null | undefined, zone: ErpDomainKey): boolean => {
  if (!state) return false;
  return getStaleZonesFromState(state).has(zone);
};

const mergeZoneSliceIntoState = (
  prevState: IndustrialErpState | null,
  zoneSlice: any,
  compId: string,
  compName: string
): IndustrialErpState => {
  const canonicalId = zoneSlice.companyId || compId;
  const targetZone = zoneSlice._zone as ErpDomainKey;
  const zoneCols: string[] = Array.isArray(zoneSlice._zoneCollections) ? zoneSlice._zoneCollections : [];

  const serverRev = Number(zoneSlice._revision || 0);
  const prevRev = Number(prevState?._revision || 0);
  const serverClearedAt = Number(zoneSlice?.cutoverConfig?.lastClearedAt || 0);
  const prevClearedAt = Number((prevState as any)?.cutoverConfig?.lastClearedAt || 0);
  const sameCompanySameEpoch = Boolean(
    prevState &&
      (prevState.companyId === canonicalId ||
        getCandidateCacheKeys(canonicalId, zoneSlice.companyName || compName).includes(prevState.companyId)) &&
      serverClearedAt <= prevClearedAt
  );
  const sameRevision = Boolean(sameCompanySameEpoch && (prevRev === 0 || serverRev === prevRev));

  const base: any = sameCompanySameEpoch
    ? { ...prevState }
    : { ...createDefaultIndustrialErpState(canonicalId, zoneSlice.companyName || compName) };

  base.companyId = canonicalId;
  base.companyName = zoneSlice.companyName || base.companyName || compName;
  if (zoneSlice.activeFiscalYear !== undefined) base.activeFiscalYear = zoneSlice.activeFiscalYear;
  if (Array.isArray(zoneSlice.fiscalYears)) base.fiscalYears = zoneSlice.fiscalYears;
  if (zoneSlice.cutoverConfig !== undefined) base.cutoverConfig = zoneSlice.cutoverConfig;
  if (zoneSlice.labelTemplateConfig !== undefined) base.labelTemplateConfig = zoneSlice.labelTemplateConfig;
  if (Array.isArray(zoneSlice.hambaftLots)) base.hambaftLots = zoneSlice.hambaftLots;
  if (Array.isArray(zoneSlice.warehouseGroups)) base.warehouseGroups = zoneSlice.warehouseGroups;
  base._revision = serverRev;
  if (zoneSlice._storageEngine) base._storageEngine = zoneSlice._storageEngine;
  if (zoneSlice._pgConnected !== undefined) base._pgConnected = zoneSlice._pgConnected;
  if (zoneSlice._warehouseDocsSummaryOnly !== undefined) {
    base._warehouseDocsSummaryOnly = Boolean(zoneSlice._warehouseDocsSummaryOnly);
  }

  for (const col of zoneCols) {
    if (col === 'cartonLabels') {
      const incomingCartons = Array.isArray(zoneSlice.cartonLabels) ? zoneSlice.cartonLabels : [];
      if (
        zoneSlice._cartonLabelsDeferred === true &&
        sameCompanySameEpoch &&
        prevState &&
        !(prevState as any)._cartonLabelsDeferred &&
        Array.isArray(prevState.cartonLabels) &&
        prevState.cartonLabels.length > incomingCartons.length
      ) {
        const mergedCartonMap = new Map<string, any>();
        for (const c of prevState.cartonLabels) {
          if (c?.id) mergedCartonMap.set(String(c.id), c);
        }
        for (const c of incomingCartons) {
          if (c?.id) mergedCartonMap.set(String(c.id), c);
        }
        base.cartonLabels = Array.from(mergedCartonMap.values());
        base._cartonLabelsDeferred = true;
      } else {
        base.cartonLabels = incomingCartons;
        base._cartonLabelsDeferred = Boolean(zoneSlice._cartonLabelsDeferred);
      }
      if (typeof zoneSlice._cartonLabelsTotalCount === 'number') {
        base._cartonLabelsTotalCount = zoneSlice._cartonLabelsTotalCount;
      }
    } else if (zoneSlice[col] !== undefined) {
      base[col] = zoneSlice[col];
    }
  }

  // Keep previously loaded zones visible even when server revision ticks (e.g. live Sayan sync!),
  // and track older zones in _staleZones so switching to them refreshes silently without blanking the UI!
  if (sameCompanySameEpoch) {
    const nextLoaded = getLoadedZonesFromState(prevState);
    const nextStale = sameRevision ? getStaleZonesFromState(prevState) : new Set<ErpDomainKey>(nextLoaded);
    if (ALL_ERP_ZONES.includes(targetZone)) {
      nextLoaded.add(targetZone);
      nextStale.delete(targetZone);
    }
    base._loadedZones = ALL_ERP_ZONES.every(z => nextLoaded.has(z)) ? 'ALL' : Array.from(nextLoaded);
    base._staleZones = Array.from(nextStale);
  } else {
    base._loadedZones = ALL_ERP_ZONES.includes(targetZone) ? [targetZone] : 'ALL';
    base._staleZones = [];
  }

  return base as IndustrialErpState;
};

const ErpDomainLoadingFallback: React.FC<{ title: string }> = ({ title }) => (
  <div className="flex-1 flex items-center justify-center p-8 bg-slate-50 dark:bg-slate-950">
    <div className="flex items-center gap-3 px-4 py-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-bold text-slate-600 dark:text-slate-300">
      <RefreshCw size={15} className="animate-spin text-indigo-600 dark:text-indigo-400" />
      <span>در حال آماده‌سازی «{title}»...</span>
    </div>
  </div>
);

// Freeze hidden Keep-Alive domain subtrees so background Sayan syncs & tab switches never re-render 5 inactive modules simultaneously
const ErpDomainKeepAlivePane = React.memo<{ isActive: boolean; children: React.ReactNode }>(
  ({ isActive, children }) => (
    <div className={isActive ? 'flex-1 min-h-0 flex flex-col overflow-hidden' : 'hidden'}>
      {children}
    </div>
  ),
  (prev, next) => !prev.isActive && !next.isActive
);

// Re-export types so any external imports remain 100% backward-compatible
export * from './industrial-erp/types';
import {
  ErpFloatingWindowManager,
  ErpFloatingWindowItem,
  buildWindowId
} from './industrial-erp/ErpFloatingWindowManager';
import { ErpOpenDocumentRequest } from './industrial-erp/ErpDocumentInspectorWindow';

// Isolated Error Boundary so an issue in one module never crashes other ERP modules
class ErpDomainErrorBoundary extends React.Component<
  { moduleTitle: string; children: React.ReactNode },
  { hasError: boolean; errorMsg: string }
> {
  constructor(props: { moduleTitle: string; children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, errorMsg: '' };
  }

  static getDerivedStateFromError(error: any) {
    return { hasError: true, errorMsg: error?.message || 'خطای غیرمنتظره در ماژول' };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    recordFrontendDiagnostic('error', 'erp_domain_crash', error?.message || `ERP module crash: ${this.props.moduleTitle}`, {
      moduleTitle: this.props.moduleTitle,
      stack: error?.stack?.slice(0, 1200),
      componentStack: info?.componentStack?.slice(0, 1000)
    });
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 rounded-2xl p-6 text-center space-y-3">
          <AlertTriangle size={28} className="mx-auto text-rose-600" />
          <div className="font-black text-sm text-rose-800 dark:text-rose-300">
            خطا در بارگذاری ماژول مستقل «{this.props.moduleTitle}»
          </div>
          <p className="text-xs text-rose-600 dark:text-rose-400 font-mono">{this.state.errorMsg}</p>
          <button
            onClick={() => this.setState({ hasError: false, errorMsg: '' })}
            className="px-4 py-2 rounded-xl bg-rose-600 text-white font-bold text-xs cursor-pointer"
          >
            تلاش مجدد بارگذاری این بخش
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

interface IndustrialAccountingErpModuleProps {
  currentUser: User;
  settings?: any;
  financialYear?: string;
  isActiveTab?: boolean;
}

const normCompKey = (nameStr: string) =>
  String(nameStr || '')
    .trim()
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/\u200c/g, ' ')
    .replace(/\s+/g, ' ');

const makeStableCompanyId = (nameStr: string) => {
  const clean = normCompKey(nameStr);
  let hash = 0;
  for (let i = 0; i < clean.length; i++) {
    hash = ((hash << 5) - hash) + clean.charCodeAt(i);
    hash |= 0;
  }
  return 'comp_' + Math.abs(hash).toString(36);
};

const isCompanyExplicitlyDisabledInSettings = (
  comp: { id?: string; name?: string } | null | undefined,
  sysSettingsObj: any
): boolean => {
  if (!comp) return false;
  const rawComps = Array.isArray(sysSettingsObj?.companies) ? sysSettingsObj.companies : [];
  const targetId = String(comp.id || '').trim();
  const targetKey = normCompKey(comp.name || '');
  return rawComps.some((c: any) => {
    if (!c || c.isAccountingEnabled !== false) return false;
    const cId = String(c.id || '').trim();
    const cKey = normCompKey(c.name || '');
    const cStableId = cKey ? makeStableCompanyId(cKey) : '';
    return (
      (targetId && cId && targetId === cId) ||
      (targetId && cStableId && targetId === cStableId) ||
      (targetKey && cKey && targetKey === cKey)
    );
  });
};

const getCandidateCacheKeys = (companyId: string, companyName: string): string[] => {
  const keys = new Set<string>();
  if (companyId) keys.add(companyId);
  if (companyName) {
    keys.add(makeStableCompanyId(companyName));
    if (companyName.includes('لپان') || companyName.includes('لیان')) {
      keys.add('comp_lepan');
    }
  }
  return Array.from(keys);
};

// Module-level RAM cache: enables 0ms synchronous hydration across split-screen, company switch, or Keep-Alive recovery
// without hitting IndexedDB or /api/industrial-erp/state redundantly (critical for 50+ concurrent accounting users)
const ERP_RAM_STATE_CACHE = new Map<string, { state: IndustrialErpState; syncedAt: number }>();

const getRamCachedErpState = (
  companyId: string,
  companyName: string
): { state: IndustrialErpState; syncedAt: number } | null => {
  const keys = getCandidateCacheKeys(companyId, companyName);
  for (const k of keys) {
    const hit = ERP_RAM_STATE_CACHE.get(k);
    if (hit && hit.state && Array.isArray(hit.state.items)) {
      return hit;
    }
  }
  return null;
};

const setRamCachedErpState = (state: IndustrialErpState, aliasId?: string, syncedAt = Date.now()) => {
  if (!state || !state.companyId) return;
  const entry = { state, syncedAt };
  const keys = getCandidateCacheKeys(state.companyId, state.companyName || '');
  if (aliasId && !keys.includes(aliasId)) keys.push(aliasId);
  for (const k of keys) {
    ERP_RAM_STATE_CACHE.set(k, entry);
  }
};

const clearRamCachedErpState = (candidateKeys: string[]) => {
  for (const k of candidateKeys) {
    if (k) ERP_RAM_STATE_CACHE.delete(k);
  }
};

const getSyncMetaStorageKey = (companyId: string) => `delcom_erp_sync_meta_${companyId}`;

interface ErpSyncMetaRecord {
  companyId: string;
  revision: number;
  lastClearedAt: number;
  syncedAt: number;
}

const readErpSyncMeta = (candidateKeys: string[]): ErpSyncMetaRecord | null => {
  try {
    let best: ErpSyncMetaRecord | null = null;
    for (const key of candidateKeys) {
      if (!key) continue;
      const raw = localStorage.getItem(getSyncMetaStorageKey(key));
      if (!raw) continue;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') continue;
      const rec: ErpSyncMetaRecord = {
        companyId: String(parsed.companyId || key),
        revision: Number(parsed.revision || 0),
        lastClearedAt: Number(parsed.lastClearedAt || 0),
        syncedAt: Number(parsed.syncedAt || 0)
      };
      if (
        !best ||
        rec.lastClearedAt > best.lastClearedAt ||
        (rec.lastClearedAt === best.lastClearedAt && rec.revision > best.revision) ||
        (rec.lastClearedAt === best.lastClearedAt && rec.revision === best.revision && rec.syncedAt > best.syncedAt)
      ) {
        best = rec;
      }
    }
    return best;
  } catch {
    return null;
  }
};

const writeErpSyncMeta = (
  companyId: string,
  companyName: string,
  revision: number,
  lastClearedAt: number,
  syncedAt: number,
  extraAliasId?: string
) => {
  if (!companyId) return;
  try {
    const payload = JSON.stringify({
      companyId,
      revision: Number(revision || 0),
      lastClearedAt: Number(lastClearedAt || 0),
      syncedAt: Number(syncedAt || Date.now())
    });
    const keys = new Set(getCandidateCacheKeys(companyId, companyName));
    keys.add(companyId);
    if (extraAliasId) keys.add(extraAliasId);
    keys.forEach(k => {
      if (k) localStorage.setItem(getSyncMetaStorageKey(k), payload);
    });
  } catch {}
};

const removeLegacyLocalStorageSnapshots = (keys: string[]) => {
  try {
    keys.forEach(k => {
      if (k) localStorage.removeItem(`delcom_erp_state_${k}`);
    });
  } catch {}
};

const removeErpSyncMeta = (keys: string[]) => {
  try {
    keys.forEach(k => {
      if (k) localStorage.removeItem(getSyncMetaStorageKey(k));
    });
  } catch {}
};

const isOversizedForLocalStorage = (st: IndustrialErpState | null | undefined): boolean => {
  if (!st || typeof st !== 'object') return false;
  const itemsLen = Array.isArray(st.items) ? st.items.length : 0;
  const cartonsLen = Array.isArray(st.cartonLabels) ? st.cartonLabels.length : 0;
  const whDocsLen = Array.isArray(st.warehouseDocuments) ? st.warehouseDocuments.length : 0;
  const vouchersLen = Array.isArray(st.vouchers) ? st.vouchers.length : 0;
  const tradeDocsLen = Array.isArray(st.tradeDocs) ? st.tradeDocs.length : 0;
  const treasuryLen = Array.isArray(st.treasuryDocs) ? st.treasuryDocs.length : 0;
  const payrollLen = Array.isArray(st.payrollSlips) ? st.payrollSlips.length : 0;
  return (
    itemsLen > 800 ||
    cartonsLen > 1200 ||
    whDocsLen > 800 ||
    vouchersLen > 800 ||
    tradeDocsLen > 800 ||
    treasuryLen > 800 ||
    payrollLen > 800
  );
};

const compareErpStateFreshness = (
  a: IndustrialErpState | null | undefined,
  b: IndustrialErpState | null | undefined
): number => {
  if (!a && !b) return 0;
  if (a && !b) return 1;
  if (!a && b) return -1;
  const aClear = Number((a as any)?.cutoverConfig?.lastClearedAt || 0);
  const bClear = Number((b as any)?.cutoverConfig?.lastClearedAt || 0);
  if (aClear !== bClear) return aClear - bClear;
  const aRev = Number(a?._revision || 0);
  const bRev = Number(b?._revision || 0);
  if (aRev !== bRev) return aRev - bRev;
  const aZones = getLoadedZonesFromState(a).size;
  const bZones = getLoadedZonesFromState(b).size;
  return aZones - bZones;
};

const getCachedLocalStorageErpState = (companyId: string, companyName: string): IndustrialErpState | null => {
  try {
    const candidates = getCandidateCacheKeys(companyId, companyName);
    let best: IndustrialErpState | null = null;
    for (const key of candidates) {
      const raw = localStorage.getItem(`delcom_erp_state_${key}`);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.items)) {
          const hydrated: IndustrialErpState = {
            ...createDefaultIndustrialErpState(companyId, companyName),
            ...parsed,
            companyId: parsed.companyId || companyId,
            companyName: parsed.companyName || companyName
          };
          if (!best || compareErpStateFreshness(hydrated, best) > 0) {
            best = hydrated;
          }
        }
      }
    }
    return best;
  } catch {}
  return null;
};

const getCachedCompanyErpState = (companyId: string, companyName: string): IndustrialErpState => {
  return getCachedLocalStorageErpState(companyId, companyName) || createDefaultIndustrialErpState(companyId, companyName);
};

const hasRealCachedRevision = (st: IndustrialErpState | null | undefined): boolean => {
  if (!st || typeof st !== 'object') return false;
  if (Number(st._revision || 0) > 0) return true;
  if (Number((st as any)?.cutoverConfig?.lastClearedAt || 0) > 0) return true;
  if (Array.isArray(st.warehouseDocuments) && st.warehouseDocuments.length > 5) return true;
  if (Array.isArray(st.vouchers) && st.vouchers.length > 5) return true;
  if (Array.isArray(st.items) && st.items.length > 15) return true;
  return false;
};

const ERP_FRESH_CACHE_SKIP_MS = 120_000;
const ERP_IDB_META_SKIP_MS = 90_000;

const getPendingSyncStorageKey = (companyId: string) => `delcom_erp_pending_sync_${companyId}`;

const getConnectedCentralServerLabel = (): string => {
  const configured = getServerHost();
  if (configured) return configured;
  if (typeof window !== 'undefined' && window.location?.origin) {
    return window.location.origin;
  }
  return 'سرور مرکزی';
};

export const IndustrialAccountingErpModule: React.FC<IndustrialAccountingErpModuleProps> = ({
  currentUser,
  settings,
  financialYear,
  isActiveTab = true
}) => {
  // Multi-Company State (Synced 100% with Settings companies just like Secretariat)
  const [companies, setCompanies] = useState<ErpCompanySummary[]>([]);
  const [selectedCompany, setSelectedCompany] = useState<ErpCompanySummary | null>(() => {
    try {
      const raw = localStorage.getItem('delcom_erp_selected_company');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.id && parsed.name) {
          if (isCompanyExplicitlyDisabledInSettings(parsed, settings)) {
            localStorage.removeItem('delcom_erp_selected_company');
            return null;
          }
          return parsed;
        }
      }
    } catch {}
    return null;
  });
  const [showNewCompanyModal, setShowNewCompanyModal] = useState(false);
  const [newCompanyForm, setNewCompanyForm] = useState({
    name: '',
    registrationNumber: '',
    nationalId: '',
    economicCode: '',
    address: '',
    phone: '',
    activeFiscalYear: financialYear || '1405'
  });

  // Standalone ERP Shell Navigation State
  const [expandedCategory, setExpandedCategory] = useState<ErpMainCategoryId | null>('WAREHOUSE');
  const [sidebarSearch, setSidebarSearch] = useState<string>('');
  const [showTopToolsDropdown, setShowTopToolsDropdown] = useState<boolean>(false);
  const [showPerfCheckModal, setShowPerfCheckModal] = useState<boolean>(false);
  const [perfCheckRunning, setPerfCheckRunning] = useState<boolean>(false);
  const [perfCheckResult, setPerfCheckResult] = useState<any | null>(null);
  const [perfCheckError, setPerfCheckError] = useState<string | null>(null);
  const [perfCheckCopied, setPerfCheckCopied] = useState<boolean>(false);
  const [loadingElapsedSec, setLoadingElapsedSec] = useState<number>(0);
  const [activeSubView, setActiveSubView] = useState<ErpSubViewId>('prd_line_perf');
  const [openTabs, setOpenTabs] = useState<ErpSubViewId[]>([
    'prd_line_perf',
    'wh_sales_remittance',
    'wh_tracking',
    'wh_kardex'
  ]);
  const [isErpFullScreen, setIsErpFullScreen] = useState<boolean>(false);
  const [showMobileErpDrawer, setShowMobileErpDrawer] = useState<boolean>(false);
  const [showMobileTopActions, setShowMobileTopActions] = useState<boolean>(false);
  const [showWorkflowRibbon, setShowWorkflowRibbon] = useState<boolean>(false);
  const [mountedDomains, setMountedDomains] = useState<Record<ErpDomainKey, boolean>>(() => ({
    warehouse: false,
    commercial: false,
    production: true,
    treasury: false,
    finance: false,
    payroll_master: false
  }));
  const [floatingWindows, setFloatingWindows] = useState<ErpFloatingWindowItem[]>([]);
  const nextWindowZRef = React.useRef<number>(70);
  const syncCompanyStateRef = React.useRef<
    ((compId: string, compName: string, options?: { silent?: boolean; force?: boolean; full?: boolean; core?: boolean; zone?: ErpDomainKey }) => Promise<void>) | null
  >(null);

  const openDocumentWindow = React.useCallback((req: ErpOpenDocumentRequest) => {
    // GTA6 cross-module dependency guard: if user opens a linked document from another zone, stream that zone immediately
    const neededZone = DOC_TYPE_TO_ERP_ZONE[req.docType];
    const curComp = selectedCompanyRef.current;
    const curState = erpStateRef.current;
    if (neededZone && curComp && curState && !isZoneLoadedInState(curState, neededZone)) {
      void syncCompanyStateRef.current?.(curComp.id, curComp.name, { silent: true, zone: neededZone });
    }

    const windowId = buildWindowId(req);
    setFloatingWindows(prev => {
      const existing = prev.find(w => w.windowId === windowId);
      const z = ++nextWindowZRef.current;
      if (existing) {
        return prev.map(w =>
          w.windowId === windowId
            ? {
                ...w,
                windowState: w.windowState === 'minimized' ? 'normal' : w.windowState,
                initialMode: req.initialMode || w.initialMode,
                zIndex: z
              }
            : w
        );
      }
      const cascadeIdx = prev.length % 6;
      const baseX = typeof window !== 'undefined' ? Math.max(24, Math.round((window.innerWidth - 920) / 2) + cascadeIdx * 24) : 80 + cascadeIdx * 24;
      const baseY = 48 + cascadeIdx * 28;
      return [
        ...prev,
        {
          windowId,
          docType: req.docType,
          docId: req.docId,
          title: req.title || 'مشاهده سند',
          docNumber: req.docNumber || '',
          initialMode: req.initialMode || 'view',
          windowState: 'normal',
          zIndex: z,
          x: baseX,
          y: baseY
        }
      ];
    });
  }, []);

  const focusFloatingWindow = React.useCallback((windowId: string) => {
    const z = ++nextWindowZRef.current;
    setFloatingWindows(prev => prev.map(w => (w.windowId === windowId ? { ...w, zIndex: z } : w)));
  }, []);

  const minimizeFloatingWindow = React.useCallback((windowId: string) => {
    setFloatingWindows(prev => prev.map(w => (w.windowId === windowId ? { ...w, windowState: 'minimized' } : w)));
  }, []);

  const toggleMaximizeFloatingWindow = React.useCallback((windowId: string) => {
    const z = ++nextWindowZRef.current;
    setFloatingWindows(prev =>
      prev.map(w =>
        w.windowId === windowId
          ? { ...w, windowState: w.windowState === 'maximized' ? 'normal' : 'maximized', zIndex: z }
          : w
      )
    );
  }, []);

  const restoreFloatingWindow = React.useCallback((windowId: string) => {
    const z = ++nextWindowZRef.current;
    setFloatingWindows(prev =>
      prev.map(w => (w.windowId === windowId ? { ...w, windowState: 'normal', zIndex: z } : w))
    );
  }, []);

  const moveFloatingWindow = React.useCallback((windowId: string, x: number, y: number) => {
    setFloatingWindows(prev => prev.map(w => (w.windowId === windowId ? { ...w, x, y } : w)));
  }, []);

  const closeFloatingWindow = React.useCallback((windowId: string) => {
    setFloatingWindows(prev => prev.filter(w => w.windowId !== windowId));
  }, []);

  useEffect(() => {
    const dk = resolveErpDomainKey(activeSubView);
    setMountedDomains(prev => (prev[dk] ? prev : { ...prev, [dk]: true }));
  }, [activeSubView]);

  useEffect(() => {
    const dk = resolveErpDomainKey(activeSubView);
    setMountedDomains({
      warehouse: dk === 'warehouse',
      commercial: dk === 'commercial',
      production: dk === 'production',
      treasury: dk === 'treasury',
      finance: dk === 'finance',
      payroll_master: dk === 'payroll_master'
    });
    setFloatingWindows([]);
  }, [selectedCompany?.id]);

  // Selected Company ERP Database State (0ms RAM Cache -> async IndexedDB hydration; never flash frozen old localStorage!)
  const [erpState, setErpState] = useState<IndustrialErpState | null>(() => {
    try {
      const raw = localStorage.getItem('delcom_erp_selected_company');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.id && parsed.name) {
          const ramHit = getRamCachedErpState(parsed.id, parsed.name);
          if (ramHit && hasRealCachedRevision(ramHit.state)) return ramHit.state;
        }
      }
    } catch {}
    return null;
  });
  const [isHydratingCompanyState, setIsHydratingCompanyState] = useState<boolean>(() => {
    try {
      const raw = localStorage.getItem('delcom_erp_selected_company');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.id && parsed.name) {
          const ramHit = getRamCachedErpState(parsed.id, parsed.name);
          if (ramHit && hasRealCachedRevision(ramHit.state)) return false;
          return true;
        }
      }
    } catch {}
    return false;
  });
  const [loading, setLoading] = useState<boolean>(false);
  const [, setSaving] = useState<boolean>(false);
  const [syncStatus, setSyncStatus] = useState<'synced' | 'syncing' | 'pending' | 'offline'>('synced');
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const [syncErrorMsg, setSyncErrorMsg] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const erpStateRef = React.useRef<IndustrialErpState | null>(erpState);
  erpStateRef.current = erpState;
  const selectedCompanyRef = React.useRef<ErpCompanySummary | null>(selectedCompany);
  selectedCompanyRef.current = selectedCompany;
  const activeSubViewRef = React.useRef<ErpSubViewId>(activeSubView);
  activeSubViewRef.current = activeSubView;
  const isActiveTabRef = React.useRef<boolean>(isActiveTab);
  isActiveTabRef.current = isActiveTab;
  const lastAutoSyncAtRef = React.useRef<number>(0);
  const syncInFlightRef = React.useRef<boolean>(false);
  const syncAbortControllerRef = React.useRef<AbortController | null>(null);
  const syncSeqRef = React.useRef<number>(0);
  const lastCompaniesSseFetchAtRef = React.useRef<number>(0);
  const sseSyncTimerRef = React.useRef<number | null>(null);
  const failedZoneAttemptRef = React.useRef<Map<string, number>>(new Map());
  const consecutiveSyncFailuresRef = React.useRef<number>(0);
  const cartonHydrationKeyRef = React.useRef<string | null>(null);
  const queuedSyncRef = React.useRef<{
    compId: string;
    compName: string;
    options?: { silent?: boolean; force?: boolean; full?: boolean; core?: boolean; zone?: ErpDomainKey };
  } | null>(null);

  const cacheWriteTimerRef = React.useRef<number | null>(null);

  const persistToBrowserCache = React.useCallback((stateToCache: IndustrialErpState, aliasId?: string, forceDiskWrite = false) => {
    if (!stateToCache || !stateToCache.companyId) return;
    setRamCachedErpState(stateToCache, aliasId);
    // Never overwrite a complete multi-zone IndexedDB snapshot with a partial single-zone slice
    if (!forceDiskWrite && !isAllZonesLoadedInState(stateToCache)) {
      return;
    }
    const canonicalId = stateToCache.companyId;
    const aliases = getCandidateCacheKeys(canonicalId, stateToCache.companyName || '');
    if (aliasId && aliasId !== canonicalId) aliases.push(aliasId);

    // Debounce + idle-schedule cache persistence so heavy Sayan payloads (6,735+ items, thousands of docs)
    // never block React paint/interaction frames or pile up concurrent structured-clone transactions.
    if (cacheWriteTimerRef.current !== null) {
      window.clearTimeout(cacheWriteTimerRef.current);
      cacheWriteTimerRef.current = null;
    }

    cacheWriteTimerRef.current = window.setTimeout(() => {
      cacheWriteTimerRef.current = null;
      const runCacheWrite = () => {
        // 1. Primary unlimited cache: IndexedDB (async structured clone — supports 100MB+)
        void writeErpStateToIndexedDb(stateToCache, aliases);

        // 2. Secondary localStorage mirror ONLY for lightweight companies; remove obsolete snapshots for large companies
        // so frozen old localStorage data can NEVER mask newer IndexedDB records on reload!
        try {
          if (isOversizedForLocalStorage(stateToCache)) {
            removeLegacyLocalStorageSnapshots(aliases);
            return;
          }
          const serialized = JSON.stringify(stateToCache);
          if (serialized.length <= 2_500_000) {
            localStorage.setItem(`delcom_erp_state_${canonicalId}`, serialized);
            if (aliasId && aliasId !== canonicalId) {
              localStorage.setItem(`delcom_erp_state_${aliasId}`, serialized);
            }
          } else {
            removeLegacyLocalStorageSnapshots(aliases);
          }
        } catch {
          removeLegacyLocalStorageSnapshots(aliases);
        }
      };

      const ric = (window as any).requestIdleCallback;
      if (typeof ric === 'function') {
        ric(runCacheWrite, { timeout: 1500 });
      } else {
        runCacheWrite();
      }
    }, 350);
  }, []);

  // Sayan Cutover & Barcode Sync Shared Handlers
  const [cutoffDateInput, setCutoffDateInput] = useState<string>('1405/08/20');
  const [syncingBarcodes, setSyncingBarcodes] = useState<boolean>(false);
  const [syncingSayanWarehouses, setSyncingSayanWarehouses] = useState<boolean>(false);
  const [togglingSayanWarehouseLive, setTogglingSayanWarehouseLive] = useState<boolean>(false);
  const [syncingSayanProduction, setSyncingSayanProduction] = useState<boolean>(false);
  const [togglingSayanProductionLive, setTogglingSayanProductionLive] = useState<boolean>(false);
  const [syncingSayanAccounting, setSyncingSayanAccounting] = useState<boolean>(false);
  const [togglingSayanAccountingLive, setTogglingSayanAccountingLive] = useState<boolean>(false);
  const [importingTrialBalance, setImportingTrialBalance] = useState<boolean>(false);
  const [backingUpToBot, setBackingUpToBot] = useState<boolean>(false);
  const [clearingData, setClearingData] = useState<boolean>(false);
  const [showClearConfirmModal, setShowClearConfirmModal] = useState<boolean>(false);

  // Per-Company Isolated Backup & Restore Manager State
  interface CompanyBackupSnapshotMeta {
    id: string;
    fileName: string;
    format: 'json' | 'json.gz' | 'zip' | 'dlk';
    backupKind: 'auto' | 'manual' | 'bot' | 'pre_restore' | 'pre_clear';
    sizeBytes: number;
    compressedSizeBytes: number;
    recordCounts?: Record<string, number> | null;
    checksumSha256?: string | null;
    createdBy?: string;
    createdAtMs: number;
    createdDateJalali?: string;
  }
  const [showCompanyBackupModal, setShowCompanyBackupModal] = useState<boolean>(false);
  const [companyBackupsList, setCompanyBackupsList] = useState<CompanyBackupSnapshotMeta[]>([]);
  const [loadingCompanyBackups, setLoadingCompanyBackups] = useState<boolean>(false);
  const [creatingCompanyBackup, setCreatingCompanyBackup] = useState<boolean>(false);
  const [restoringCompanyBackup, setRestoringCompanyBackup] = useState<boolean>(false);
  const [confirmRestoreFileName, setConfirmRestoreFileName] = useState<string | null>(null);
  const [pendingUploadBackup, setPendingUploadBackup] = useState<{ fileName: string; base64: string; allowCrossCompany: boolean } | null>(null);
  const [backupModalStatus, setBackupModalStatus] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);

  const loadCompanyBackupsList = async (compId: string, compName?: string) => {
    setLoadingCompanyBackups(true);
    try {
      const targetName = compName || selectedCompanyRef.current?.name || '';
      const res = await apiCall<{ success: boolean; backups?: CompanyBackupSnapshotMeta[]; error?: string }>(
        `/industrial-erp/company-backups?companyId=${encodeURIComponent(compId)}&companyName=${encodeURIComponent(targetName)}&_t=${Date.now()}`
      );
      if (res?.success && Array.isArray(res.backups)) {
        setCompanyBackupsList(res.backups);
      } else if (res?.error) {
        setBackupModalStatus({ type: 'error', text: res.error });
      }
    } catch (err: any) {
      setBackupModalStatus({
        type: 'error',
        text: err?.message || 'خطا در دریافت فهرست آرشیو بکاپ‌های شرکت از سرور مرکزی'
      });
    } finally {
      setLoadingCompanyBackups(false);
    }
  };

  const openCompanyBackupModal = () => {
    if (!selectedCompany) return;
    setConfirmRestoreFileName(null);
    setPendingUploadBackup(null);
    setBackupModalStatus(null);
    setShowCompanyBackupModal(true);
    loadCompanyBackupsList(selectedCompany.id, selectedCompany.name);
  };

  const handleBackupToBot = async () => {
    if (!selectedCompany) return;
    setBackingUpToBot(true);
    setBackupModalStatus({ type: 'info', text: 'در حال آماده‌سازی فایل فشرده اختصاصی شرکت و ارسال همزمان به بات‌های بله و تلگرام...' });
    try {
      const res = await apiCall<{
        success: boolean;
        message?: string;
        error?: string;
        filename?: string;
        snapshotFileName?: string;
        botResult?: any;
      }>('/industrial-erp/backup-to-bot', 'POST', {
        companyId: selectedCompany.id,
        companyName: selectedCompany.name,
        createdBy: currentUser.fullName
      });
      if (res && res.success) {
        const msg = res.message || `بکاپ اختصاصی شرکت با موفقیت به بات ارسال گردید (${res.filename || ''})`;
        setBackupModalStatus({ type: 'success', text: msg });
        showToast('success', msg);
        await loadCompanyBackupsList(selectedCompany.id, selectedCompany.name);
      } else {
        const errText = res?.message || res?.error || 'خطا در ارسال فایل پشتیبان به بات';
        setBackupModalStatus({ type: 'error', text: errText });
        showToast('error', errText);
        if (res?.snapshotFileName) {
          await loadCompanyBackupsList(selectedCompany.id, selectedCompany.name);
        }
      }
    } catch (err: any) {
      const errText = err?.message || 'خطا در برقراری ارتباط با سرور پشتیبان‌گیری';
      setBackupModalStatus({ type: 'error', text: errText });
      showToast('error', errText);
    } finally {
      setBackingUpToBot(false);
    }
  };

  const handleCreateIsolatedSnapshot = async () => {
    if (!selectedCompany) return;
    setCreatingCompanyBackup(true);
    setBackupModalStatus({ type: 'info', text: 'در حال ثبت نسخه بکاپ فشرده اختصاصی شرکت روی سرور مرکزی...' });
    try {
      const res = await apiCall<{ success: boolean; message?: string; error?: string; snapshot?: CompanyBackupSnapshotMeta }>(
        '/industrial-erp/create-company-backup',
        'POST',
        {
          companyId: selectedCompany.id,
          companyName: selectedCompany.name,
          createdBy: currentUser.fullName
        }
      );
      if (res?.success) {
        const msg = res.message || 'نسخه پشتیبان فشرده اختصاصی این شرکت روی سرور ذخیره شد.';
        setBackupModalStatus({ type: 'success', text: msg });
        showToast('success', msg);
        await loadCompanyBackupsList(selectedCompany.id, selectedCompany.name);
      } else {
        const errText = res?.error || res?.message || 'خطا در ثبت نسخه پشتیبان شرکت';
        setBackupModalStatus({ type: 'error', text: errText });
        showToast('error', errText);
      }
    } catch (err: any) {
      const errText = err?.message || 'خطا در ایجاد فایل پشتیبان روی سرور';
      setBackupModalStatus({ type: 'error', text: errText });
      showToast('error', errText);
    } finally {
      setCreatingCompanyBackup(false);
    }
  };

  const handleDownloadBackup = async (format: 'json' | 'zip' | 'gz' | 'sql' | 'dlk' = 'zip', specificFileName?: string) => {
    if (!selectedCompany) return;
    setBackupModalStatus({ type: 'info', text: 'در حال آماده‌سازی و دریافت فایل پشتیبان از سرور مرکزی...' });
    try {
      const compNameParam = `&companyName=${encodeURIComponent(selectedCompany.name)}`;
      const relativeEndpoint = specificFileName
        ? `/industrial-erp/company-backups/download?companyId=${encodeURIComponent(selectedCompany.id)}${compNameParam}&fileName=${encodeURIComponent(specificFileName)}`
        : `/industrial-erp/download-backup?companyId=${encodeURIComponent(selectedCompany.id)}${compNameParam}&format=${format}`;
      const targetUrl = getEffectiveApiUrl(relativeEndpoint);
      const token = getAuthToken();
      const response = await fetch(targetUrl, {
        headers: token ? { Authorization: `Bearer ${token}` } : {}
      });
      if (!response.ok) {
        let serverError = '';
        try {
          const ct = response.headers.get('content-type') || '';
          if (ct.includes('application/json')) {
            const errJson = await response.json();
            serverError = errJson?.error || errJson?.message || '';
          } else {
            serverError = (await response.text()).slice(0, 180);
          }
        } catch {}
        throw new Error(serverError || `خطای سرور هنگام دانلود (کد ${response.status})`);
      }

      const blob = await response.blob();
      if (!blob || blob.size === 0) {
        throw new Error('فایل دریافت‌شده از سرور خالی است.');
      }

      const ext = format === 'gz' ? 'json.gz' : format;
      const prefix = format === 'sql' ? 'ERP_Postgres' : 'ERP_Backup';
      const downloadFileName =
        specificFileName ||
        `${prefix}_${selectedCompany.id}_${new Date().toISOString().slice(0, 10)}.${ext}`;

      const savedOk = await saveBlobAndOpenFile(blob, downloadFileName);
      if (!savedOk) {
        throw new Error('ذخیره فایل در حافظه دستگاه با خطا مواجه شد.');
      }
      const msg = `فایل پشتیبان اختصاصی شرکت «${selectedCompany.name}» (${downloadFileName}) با موفقیت ذخیره شد.`;
      setBackupModalStatus({ type: 'success', text: msg });
      showToast('success', msg);
    } catch (err: any) {
      // Offline emergency fallback when exporting raw JSON of current active state
      if (format === 'json' && !specificFileName && erpStateRef.current) {
        try {
          const emergencyEnvelope = {
            schema: 'DELKAM_ERP_COMPANY_BACKUP_V1',
            companyId: selectedCompany.id,
            companyName: selectedCompany.name,
            exportedAt: Date.now(),
            exportedDateJalali: getTodayJalali(),
            source: 'client-cache-fallback',
            state: erpStateRef.current
          };
          const fallbackBlob = new Blob([JSON.stringify(emergencyEnvelope, null, 2)], { type: 'application/json' });
          const fallbackName = `ERP_Backup_${selectedCompany.id}_${new Date().toISOString().slice(0, 10)}_offline.json`;
          const savedOk = await saveBlobAndOpenFile(fallbackBlob, fallbackName);
          if (savedOk) {
            const warnMsg = `سرور پاسخ نداد (${err?.message || 'خطای شبکه'})، اما نسخه JSON از داده‌های فعلی شرکت دانلود شد.`;
            setBackupModalStatus({ type: 'info', text: warnMsg });
            showToast('success', warnMsg);
            return;
          }
        } catch {}
      }
      const errText = err?.message || 'خطا در دانلود فایل پشتیبان';
      setBackupModalStatus({ type: 'error', text: errText });
      showToast('error', errText);
    }
  };

  const handleRestoreFromSnapshotFile = async (fileName: string) => {
    if (!selectedCompany) return;
    setRestoringCompanyBackup(true);
    try {
      const res = await apiCall<{ success: boolean; state?: IndustrialErpState; message?: string; error?: string }>(
        '/industrial-erp/restore-company-backup',
        'POST',
        {
          companyId: selectedCompany.id,
          companyName: selectedCompany.name,
          fileName,
          restoredBy: currentUser.fullName
        }
      );
      if (res?.success && res.state) {
        erpStateRef.current = res.state;
        setErpState(res.state);
        setIsHydratingCompanyState(false);
        persistToBrowserCache(res.state, selectedCompany.id);
        setConfirmRestoreFileName(null);
        await loadCompanyBackupsList(selectedCompany.id, selectedCompany.name);
        const msg = res.message || `داده‌های شرکت «${selectedCompany.name}» با موفقیت بازیابی شد.`;
        setBackupModalStatus({ type: 'success', text: msg });
        showToast('success', msg);
      } else {
        const errText = res?.error || 'خطا در بازیابی بکاپ شرکت';
        setBackupModalStatus({ type: 'error', text: errText });
        showToast('error', errText);
      }
    } catch (err: any) {
      const errText = err?.message || 'خطا در بازیابی نسخه پشتیبان';
      setBackupModalStatus({ type: 'error', text: errText });
      showToast('error', errText);
    } finally {
      setRestoringCompanyBackup(false);
    }
  };

  const handleUploadBackupFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const base64 = result.includes(',') ? result.split(',')[1] : result;
      if (base64) {
        setPendingUploadBackup({ fileName: file.name, base64, allowCrossCompany: false });
      }
    };
    reader.readAsDataURL(file);
  };

  const handleConfirmUploadedBackupRestore = async () => {
    if (!selectedCompany || !pendingUploadBackup) return;
    setRestoringCompanyBackup(true);
    try {
      const res = await apiCall<{ success: boolean; state?: IndustrialErpState; message?: string; error?: string }>(
        '/industrial-erp/restore-company-backup',
        'POST',
        {
          companyId: selectedCompany.id,
          companyName: selectedCompany.name,
          backupContentBase64: pendingUploadBackup.base64,
          allowCrossCompanyImport: pendingUploadBackup.allowCrossCompany,
          restoredBy: currentUser.fullName
        }
      );
      if (res?.success && res.state) {
        erpStateRef.current = res.state;
        setErpState(res.state);
        setIsHydratingCompanyState(false);
        persistToBrowserCache(res.state, selectedCompany.id);
        setPendingUploadBackup(null);
        await loadCompanyBackupsList(selectedCompany.id, selectedCompany.name);
        const msg = res.message || 'فایل پشتیبان اختصاصی با موفقیت روی همین شرکت بازیابی شد.';
        setBackupModalStatus({ type: 'success', text: msg });
        showToast('success', msg);
      } else {
        const errText = res?.error || 'فایل پشتیبان با این شرکت همخوانی ندارد یا معتبر نیست.';
        setBackupModalStatus({ type: 'error', text: errText });
        showToast('error', errText);
      }
    } catch (err: any) {
      const errText = err?.message || 'خطا در بازیابی فایل انتخاب‌شده';
      setBackupModalStatus({ type: 'error', text: errText });
      showToast('error', errText);
    } finally {
      setRestoringCompanyBackup(false);
    }
  };

  const handleClearCompanyData = async () => {
    if (!selectedCompany) return;
    setClearingData(true);
    try {
      const res = await apiCall<{ success: boolean; message: string; state: IndustrialErpState }>(
        '/industrial-erp/clear-company-data',
        'POST',
        { companyId: selectedCompany.id, companyName: selectedCompany.name, rawEmpty: true }
      );
      if (res && res.success && res.state) {
        const canonicalId = res.state.companyId || selectedCompany.id;
        const candidateKeys = Array.from(new Set([
          ...getCandidateCacheKeys(selectedCompany.id, selectedCompany.name),
          ...getCandidateCacheKeys(canonicalId, selectedCompany.name),
          canonicalId,
          selectedCompany.id
        ]));
        try {
          candidateKeys.forEach(k => {
            localStorage.removeItem(`delcom_erp_state_${k}`);
            localStorage.removeItem(getPendingSyncStorageKey(k));
          });
          removeErpSyncMeta(candidateKeys);
        } catch {}
        clearRamCachedErpState(candidateKeys);
        void clearErpStateFromIndexedDb(candidateKeys).then(() => {
          persistToBrowserCache(res.state, selectedCompany.id);
        });
        setRamCachedErpState(res.state, selectedCompany.id);
        erpStateRef.current = res.state;
        setErpState(res.state);
        setIsHydratingCompanyState(false);
        setSyncStatus('synced');
        setLastSyncedAt(Date.now());
        setSyncErrorMsg(null);
        setShowClearConfirmModal(false);
        fetchCompaniesList().catch(() => {});
        showToast('success', res.message || 'داده‌های شرکت خام و صفر گردید. دیتابیس اصلی برنامه کاملاً سالم و دست‌نخورده است.');
      } else {
        showToast('error', 'خطا در خام‌سازی داده‌های شرکت');
      }
    } catch (err: any) {
      showToast('error', err?.message || 'خطا در پردازش درخواست');
    } finally {
      setClearingData(false);
    }
  };

  // Granular Access Matrix (strictly synced with Settings RolePermissions & ManageUsers)
  const isAdmin = currentUser.role === UserRole.ADMIN;
  const rolePerms = React.useMemo(
    () => getRolePermissions(currentUser.role, settings || null, currentUser),
    [currentUser, settings]
  );

  const canWeighAndPrintLabel = isAdmin || rolePerms.canErpWeighAndLabel === true;
  const canIssueRemittance = isAdmin || rolePerms.canErpWarehouseDocs === true;
  const canCreateSalesFromRemittance =
    isAdmin || rolePerms.canErpCreateSalesFromRemittance === true || rolePerms.canErpApproveSales === true;
  const canViewCostPrice = isAdmin || rolePerms.canErpCalculateCost === true || rolePerms.canErpViewFinancialAmounts === true;
  const canViewFinancialAmounts = isAdmin || rolePerms.canErpViewFinancialAmounts === true;
  const canManageMasterData = isAdmin || rolePerms.canErpManageMasterData === true;
  const canSyncSayan = isAdmin || rolePerms.canErpSyncWithSayan === true || rolePerms.canErpManageCompanies === true;
  const canEditSyncedDocuments = isAdmin || rolePerms.canErpEditSyncedDocuments === true;
  const canManageCompanies = isAdmin || rolePerms.canErpManageCompanies === true;
  const canManageCompanyBackups =
    isAdmin || rolePerms.canErpManageCompanies === true || rolePerms.canErpFinancialStatements === true;

  const canAccessSubView = React.useCallback(
    (subId: ErpSubViewId): boolean => {
      if (isAdmin) return true;
      switch (subId) {
        case 'prd_lines':
          return rolePerms.canErpProductionLines === true || rolePerms.canErpManageMasterData === true;
        case 'prd_items':
        case 'wh_items':
        case 'wh_warehouses':
          return rolePerms.canErpManageMasterData === true;
        case 'prd_bom':
          return rolePerms.canErpManageBom === true || rolePerms.canErpCalculateCost === true;
        case 'prd_hambaft':
          return (
            rolePerms.canErpProductionLines === true ||
            rolePerms.canErpWeighAndLabel === true ||
            rolePerms.canErpManageBom === true ||
            rolePerms.canErpManageMasterData === true ||
            rolePerms.canErpViewWarehouse === true
          );
        case 'prd_line_perf':
        case 'wh_weighbridge':
          return (
            rolePerms.canErpWeighAndLabel === true ||
            rolePerms.canErpProductionLines === true ||
            rolePerms.canErpCancelLabel === true
          );
        case 'prd_archive':
          return (
            rolePerms.canErpProductionLines === true ||
            rolePerms.canErpWeighAndLabel === true ||
            rolePerms.canErpViewWarehouse === true
          );
        case 'wh_opening_balance':
        case 'wh_production_delivery':
        case 'wh_receipt_production':
        case 'wh_sales_remittance':
        case 'wh_exit_remittance':
        case 'wh_inter_remittance':
        case 'wh_inter_receipt':
        case 'wh_sales_return':
        case 'wh_stock_adjustment':
        case 'wh_receipt_issue':
        case 'wh_archive':
        case 'wh_cartable':
        case 'wh_stocktaking':
          return rolePerms.canErpWarehouseDocs === true;
        case 'wh_stock_report':
        case 'wh_kardex':
        case 'wh_tracking':
          return rolePerms.canErpViewWarehouse === true || rolePerms.canErpWarehouseDocs === true;
        case 'wacc_pricing':
        case 'wacc_riali_kardex':
          return rolePerms.canErpWarehouseAccounting === true || rolePerms.canErpCalculateCost === true;
        case 'fin_chart':
        case 'fin_tafsili':
        case 'fin_layers':
          return rolePerms.canErpManageChartOfAccounts === true;
        case 'fin_voucher_new':
          return rolePerms.canErpCreateVoucher === true || rolePerms.canErpEditVoucher === true;
        case 'fin_supporting_docs':
        case 'fin_voucher_list':
          return (
            rolePerms.canErpCreateVoucher === true ||
            rolePerms.canErpEditVoucher === true ||
            rolePerms.canErpApproveVoucher === true ||
            rolePerms.canErpDeleteVoucher === true ||
            rolePerms.canErpViewLedgersAndTraz === true
          );
        case 'fin_ledger_review':
        case 'fin_trial_balance':
          return rolePerms.canErpViewLedgersAndTraz === true;
        case 'fin_financial_statements':
        case 'fin_year_end':
        case 'fin_settings':
          return rolePerms.canErpFinancialStatements === true;
        case 'trs_banks':
        case 'trs_chequebooks':
        case 'trs_doc_new':
        case 'trs_cheque_ops':
        case 'trs_archive':
          return rolePerms.canErpTreasury === true;
        case 'ord_new':
        case 'ord_cartable':
          return rolePerms.canErpOrders === true;
        case 'com_tehran_pricing':
        case 'com_sales':
          return rolePerms.canErpCreateSalesFromRemittance === true || rolePerms.canErpApproveSales === true;
        case 'com_purchases':
          return rolePerms.canErpCreatePurchase === true || rolePerms.canErpApprovePurchase === true;
        case 'com_returns':
          return rolePerms.canErpManageReturns === true;
        case 'pay_employees':
        case 'pay_slips':
        case 'ast_management':
          return rolePerms.canErpPayrollAndAssets === true;
        case 'mst_companies':
          return rolePerms.canErpManageCompanies === true;
        case 'mst_sayan_cutover':
          return rolePerms.canErpSyncWithSayan === true || rolePerms.canErpManageCompanies === true;
        default:
          return rolePerms.canAccessIndustrialErp === true;
      }
    },
    [isAdmin, rolePerms]
  );

  const [requestedKardexHambaft, setRequestedKardexHambaft] = React.useState<{ code: string; ts: number } | null>(null);
  const handleOpenKardexForHambaft = React.useCallback((hambaftCode: string) => {
    const clean = String(hambaftCode || '').trim();
    if (!clean) return;
    setRequestedKardexHambaft({ code: clean, ts: Date.now() });
    openSubViewTab('wh_kardex');
  }, [openSubViewTab]);

  const visibleSidebarTree = React.useMemo(() => {
    return ERP_SIDEBAR_TREE.map(cat => ({
      ...cat,
      groups: cat.groups
        .map(grp => ({
          ...grp,
          items: grp.items.filter(item => canAccessSubView(item.id))
        }))
        .filter(grp => grp.items.length > 0)
    })).filter(cat => cat.groups.length > 0);
  }, [canAccessSubView]);

  const firstAllowedSubView: ErpSubViewId | null = React.useMemo(() => {
    for (const cat of visibleSidebarTree) {
      for (const grp of cat.groups) {
        if (grp.items.length > 0) return grp.items[0].id;
      }
    }
    return null;
  }, [visibleSidebarTree]);

  useEffect(() => {
    if (!firstAllowedSubView) return;
    setOpenTabs(prev => {
      const allowed = prev.filter(id => canAccessSubView(id));
      if (allowed.length === 0) return [firstAllowedSubView];
      return allowed.length === prev.length ? prev : allowed;
    });
    if (!canAccessSubView(activeSubView)) {
      setActiveSubView(firstAllowedSubView);
      const parentCat = visibleSidebarTree.find(cat =>
        cat.groups.some(g => g.items.some(it => it.id === firstAllowedSubView))
      );
      if (parentCat) setExpandedCategory(parentCat.id);
    }
  }, [activeSubView, canAccessSubView, firstAllowedSubView, visibleSidebarTree]);

  const showToast = (type: 'success' | 'error', text: string) => {
    setToastMsg({ type, text });
    setTimeout(() => setToastMsg(null), 4500);
  };

  const openSubViewTab = (subId: ErpSubViewId) => {
    let targetId = subId;
    if (subId === 'wh_weighbridge') targetId = 'prd_line_perf';
    if (subId === 'wh_exit_remittance') targetId = 'wh_sales_remittance';

    if (!canAccessSubView(targetId)) {
      showToast('error', 'شما مجوز دسترسی به این بخش از حسابداری صنعتی را ندارید.');
      return;
    }

    const dk = resolveErpDomainKey(targetId);
    React.startTransition(() => {
      setMountedDomains(prev => (prev[dk] ? prev : { ...prev, [dk]: true }));
      setActiveSubView(targetId);
      setOpenTabs(prev => (prev.includes(targetId) ? prev : [...prev, targetId]));
    });
    const parentCat = visibleSidebarTree.find(cat =>
      cat.groups.some(g => g.items.some(it => it.id === targetId))
    );
    if (parentCat) {
      setExpandedCategory(parentCat.id);
    }
  };

  const closeSubViewTab = (subId: ErpSubViewId, e: React.MouseEvent) => {
    e.stopPropagation();
    if (openTabs.length <= 1) return;
    const next = openTabs.filter(t => t !== subId);
    React.startTransition(() => {
      setOpenTabs(next);
      if (activeSubView === subId) {
        setActiveSubView(next[next.length - 1]);
      }
    });
  };

  const extractSettingsCompanies = (sysSettingsObj: any): any[] => {
    const companyMap = new Map<string, any>();
    const rawComps = Array.isArray(sysSettingsObj?.companies) ? sysSettingsObj.companies : [];
    const rawNames = Array.isArray(sysSettingsObj?.companyNames) ? sysSettingsObj.companyNames : [];
    const normRawNames = new Set(rawNames.map((n: string) => normCompKey(n)).filter(Boolean));

    rawComps.forEach((c: any) => {
      if (c && c.name && String(c.name).trim()) {
        const cleanName = String(c.name).trim();
        const key = normCompKey(cleanName);
        if (!key) return;
        if (c.id === 'comp_arian' && !normRawNames.has(key) && normRawNames.size > 0) return;
        const existing = companyMap.get(key);
        const mergedIsEnabled =
          c.isAccountingEnabled === false || existing?.isAccountingEnabled === false
            ? false
            : c.isAccountingEnabled !== false;
        companyMap.set(key, {
          ...(existing || {}),
          ...c,
          id: c.id || existing?.id || makeStableCompanyId(cleanName),
          name: cleanName,
          isAccountingEnabled: mergedIsEnabled
        });
      }
    });

    rawNames.forEach((name: string) => {
      if (name && String(name).trim()) {
        const cleanName = String(name).trim();
        const key = normCompKey(cleanName);
        if (key && !companyMap.has(key)) {
          companyMap.set(key, {
            id: makeStableCompanyId(cleanName),
            name: cleanName,
            isAccountingEnabled: true
          });
        }
      }
    });

    let merged = Array.from(companyMap.values());
    if (merged.length > 1 && merged.some(c => normCompKey(c.name) !== 'شرکت اصلی')) {
      merged = merged.filter(
        c =>
          normCompKey(c.name) !== 'شرکت اصلی' ||
          c.logo ||
          c.registrationNumber ||
          c.nationalId ||
          c.address ||
          c.economicCode ||
          (c.banks && c.banks.length > 0)
      );
    }
    if (merged.length > 1 && merged.some(c => c.id !== 'comp_arian')) {
      merged = merged.filter(c => c.id !== 'comp_arian');
    }
    return merged.filter(c => c.isAccountingEnabled !== false);
  };

  const buildDisabledCompanySets = (sysSettingsObj: any) => {
    const disabledIds = new Set<string>();
    const disabledNames = new Set<string>();
    const rawComps = Array.isArray(sysSettingsObj?.companies) ? sysSettingsObj.companies : [];
    rawComps.forEach((c: any) => {
      if (c && c.isAccountingEnabled === false) {
        if (c.id) disabledIds.add(String(c.id).trim());
        if (c.name) {
          const clean = String(c.name).trim();
          const key = normCompKey(clean);
          disabledNames.add(clean);
          if (key) {
            disabledNames.add(key);
            disabledIds.add(makeStableCompanyId(key));
          }
          disabledIds.add(makeStableCompanyId(clean));
        }
      }
    });
    return { disabledIds, disabledNames };
  };

  const fetchCompaniesList = async () => {
    try {
      // 1. Instant local render from available settings
      const effectiveSettings = settings || {};
      const localComps = extractSettingsCompanies(effectiveSettings);
      const localDisabled = buildDisabledCompanySets(effectiveSettings);
      if (selectedCompanyRef.current && isCompanyExplicitlyDisabledInSettings(selectedCompanyRef.current, effectiveSettings)) {
        setSelectedCompany(null);
        try {
          localStorage.removeItem('delcom_erp_selected_company');
        } catch {}
      }
      if (localComps.length > 0) {
        const mappedLocal: ErpCompanySummary[] = localComps.map((sc: any) => ({
          id: sc.id || makeStableCompanyId(sc.name),
          name: sc.name,
          logo: sc.logo || undefined,
          registrationNumber: sc.registrationNumber || '-',
          nationalId: sc.nationalId || '-',
          economicCode: sc.economicCode || '-',
          address: sc.address || '-',
          phone: sc.phone || '-',
          activeFiscalYear: financialYear || '1405',
          fiscalYears: ['1405', '1404'],
          allowedUserIds: sc.erpAllowedUserIds || [],
          stats: undefined
        }));
        setCompanies(prev => {
          if (prev.length === 0) return mappedLocal;
          const filtered = prev.filter(
            p =>
              !localDisabled.disabledIds.has(String(p.id || '').trim()) &&
              !localDisabled.disabledNames.has(normCompKey(p.name)) &&
              mappedLocal.some(m => m.id === p.id || normCompKey(m.name) === normCompKey(p.name))
          );
          return filtered.length > 0 ? filtered : mappedLocal;
        });
      } else if (Array.isArray(effectiveSettings?.companies) && effectiveSettings.companies.length > 0) {
        setCompanies([]);
      }

      // 2. Fetch fresh settings & ERP companies asynchronously
      const [erpRes, freshSettings] = await Promise.all([
        apiCall<any>(`/industrial-erp/companies?_t=${Date.now()}`).catch(() => null),
        getSettings().catch(() => null)
      ]);

      const latestSettings = freshSettings || settings || {};
      const { disabledIds, disabledNames } = buildDisabledCompanySets(latestSettings);

      const rawErpList: ErpCompanySummary[] = Array.isArray(erpRes)
        ? erpRes
        : Array.isArray(erpRes?.companies)
        ? erpRes.companies
        : [];
      const erpList = rawErpList.filter(
        ec =>
          !disabledIds.has(String(ec.id || '').trim()) &&
          !disabledNames.has(String(ec.name || '').trim()) &&
          !disabledNames.has(normCompKey(ec.name || ''))
      );

      const settingsComps = extractSettingsCompanies(latestSettings);
      const hasAuthoritativeSettings = Boolean(
        freshSettings || (Array.isArray(latestSettings?.companies) && latestSettings.companies.length > 0)
      );

      let nextCompanies: ErpCompanySummary[] | null = null;

      if (settingsComps.length > 0) {
        nextCompanies = settingsComps.map((sc: any) => {
          const scKey = normCompKey(sc.name);
          const matchedErp = erpList.find(
            ec => ec.id === sc.id || normCompKey(ec.name) === scKey
          );
          return {
            id: matchedErp?.id || sc.id || makeStableCompanyId(sc.name),
            name: matchedErp?.name || sc.name,
            logo: sc.logo || matchedErp?.logo || undefined,
            registrationNumber: sc.registrationNumber || matchedErp?.registrationNumber || '-',
            nationalId: sc.nationalId || matchedErp?.nationalId || '-',
            economicCode: sc.economicCode || matchedErp?.economicCode || '-',
            address: sc.address || matchedErp?.address || '-',
            phone: sc.phone || matchedErp?.phone || '-',
            activeFiscalYear: matchedErp?.activeFiscalYear || financialYear || '1405',
            fiscalYears: matchedErp?.fiscalYears || ['1405', '1404'],
            allowedUserIds: sc.erpAllowedUserIds || matchedErp?.allowedUserIds || [],
            stats: matchedErp?.stats
          };
        });
      } else if (hasAuthoritativeSettings) {
        // Every company in authoritative Settings has accounting disabled!
        nextCompanies = [];
      } else if (erpList.length > 0) {
        nextCompanies = erpList;
      } else if (erpRes !== null) {
        nextCompanies = [];
      }

      if (nextCompanies !== null) {
        setCompanies(nextCompanies);

        // Reconcile cached selectedCompany with enabled companies & central server ID
        const curSel = selectedCompanyRef.current;
        if (curSel) {
          const curSelKey = normCompKey(curSel.name);
          const isExplicitlyDisabled =
            disabledIds.has(String(curSel.id || '').trim()) ||
            disabledNames.has(String(curSel.name || '').trim()) ||
            disabledNames.has(curSelKey);
          const reconciled = nextCompanies.find(
            c => c.id === curSel.id || normCompKey(c.name) === curSelKey
          );
          if (isExplicitlyDisabled || ((hasAuthoritativeSettings || erpRes !== null) && !reconciled)) {
            setSelectedCompany(null);
            try {
              localStorage.removeItem('delcom_erp_selected_company');
            } catch {}
          } else if (reconciled && reconciled.id !== curSel.id) {
            setSelectedCompany(reconciled);
            try {
              localStorage.setItem('delcom_erp_selected_company', JSON.stringify(reconciled));
              localStorage.setItem('delcom_erp_last_selected_company_id', reconciled.id);
              localStorage.setItem('delcom_erp_last_selected_company_name', reconciled.name);
            } catch {}
          }
        }
      }
    } catch {
      // Quietly ignore network failures when listing companies offline
    } finally {
      setLoading(false);
    }
  };

  const hydrateCartonLabelsInBackground = async (
    compId: string,
    compName: string,
    expectedRevision: number,
    expectedClearedAt?: number
  ) => {
    if (!compId) return;
    const inflightKey = `${compId}:${expectedRevision || 0}:${expectedClearedAt || 0}`;
    if (cartonHydrationKeyRef.current === inflightKey) return;
    cartonHydrationKeyRef.current = inflightKey;

    try {
      // 1) Try local split IndexedDB carton store FIRST — instant <30ms hydration with ZERO network transfer!
      // Note: readErpCartonsFromIndexedDb returns ErpCartonLabel[] | null directly.
      const localCartons = await readErpCartonsFromIndexedDb(
        compId,
        expectedRevision > 0 ? expectedRevision : undefined,
        expectedClearedAt && expectedClearedAt > 0 ? expectedClearedAt : undefined
      );

      if (Array.isArray(localCartons) && localCartons.length > 0) {
        const curSel = selectedCompanyRef.current;
        const curState = erpStateRef.current;
        if (!curSel || !curState) return;
        const sameCompany = curSel.id === compId || curState.companyId === compId;
        if (!sameCompany) return;

        const hydratedState: IndustrialErpState = {
          ...curState,
          cartonLabels: localCartons,
          _cartonLabelsDeferred: false,
          _cartonLabelsTotalCount: localCartons.length
        } as any;
        erpStateRef.current = hydratedState;
        setErpState(hydratedState);
        return;
      }

      // 2) Cache miss or newer server revision -> stream cartons from server once (no retry storm!)
      const cartonParams = new URLSearchParams();
      cartonParams.set('companyId', compId);
      cartonParams.set('companyName', compName);
      if (expectedRevision > 0) cartonParams.set('ifRevision', String(expectedRevision));
      cartonParams.set('_t', String(Date.now()));
      const res = await apiCall<{
        unchanged?: boolean;
        companyId?: string;
        _revision?: number;
        cartonLabels?: any[];
        totalCount?: number;
      }>(
        `/industrial-erp/state/cartons?${cartonParams.toString()}`,
        { method: 'GET', retries: 0, timeoutMs: 25000 }
      );

      const curSel = selectedCompanyRef.current;
      const curState = erpStateRef.current;
      if (!curSel || !curState) return;
      const sameCompany = curSel.id === compId || curState.companyId === compId || (res?.companyId && curState.companyId === res.companyId);
      if (!sameCompany) return;

      if (res && Array.isArray(res.cartonLabels)) {
        // Merge safely so any carton created on the client while background hydration ran is never lost
        const serverMap = new Map<string, any>();
        for (const c of res.cartonLabels) {
          if (c && c.id) serverMap.set(String(c.id), c);
        }
        if (Array.isArray(curState.cartonLabels) && Number(curState._revision || 0) > Number(res._revision || 0)) {
          for (const localC of curState.cartonLabels) {
            if (localC && localC.id && !serverMap.has(String(localC.id))) {
              serverMap.set(String(localC.id), localC);
            }
          }
        }
        const mergedCartons = Array.from(serverMap.values());
        const hydratedState: IndustrialErpState = {
          ...curState,
          cartonLabels: mergedCartons,
          _cartonLabelsDeferred: false,
          _cartonLabelsTotalCount: mergedCartons.length
        } as any;
        erpStateRef.current = hydratedState;
        setErpState(hydratedState);
        persistToBrowserCache(hydratedState, curSel.id);
      }
    } catch {
      // Silent background failure — next sync or manual refresh retries cleanly
    } finally {
      if (cartonHydrationKeyRef.current === inflightKey) {
        cartonHydrationKeyRef.current = null;
      }
    }
  };

  const syncCompanyStateFromServer = async (
    compId: string,
    compName: string,
    options?: { silent?: boolean; force?: boolean; full?: boolean; core?: boolean; zone?: ErpDomainKey }
  ) => {
    if (!compId) return;
    const silent = Boolean(options?.silent);
    const force = Boolean(options?.force);
    const fullMode = Boolean(options?.full);
    const coreMode = Boolean(options?.core);
    const targetZone: ErpDomainKey = options?.zone || resolveErpDomainKey(activeSubViewRef.current);
    const useZoneMode = !fullMode && !coreMode;

    // Allow manual force refresh or company switch to abort a hung/stale request immediately (never trap user on همگام‌سازی...!)
    if (syncInFlightRef.current) {
      const activeCompChanged =
        selectedCompanyRef.current &&
        selectedCompanyRef.current.id !== compId;
      const shouldAbortAndPreempt = (!silent && force) || Boolean(activeCompChanged);
      if (shouldAbortAndPreempt && syncAbortControllerRef.current) {
        try {
          syncAbortControllerRef.current.abort();
        } catch {}
        syncAbortControllerRef.current = null;
        syncInFlightRef.current = false;
        queuedSyncRef.current = null;
      } else {
        queuedSyncRef.current = {
          compId,
          compName,
          options: {
            silent: queuedSyncRef.current?.options?.silent === false ? false : options?.silent,
            force: Boolean(queuedSyncRef.current?.options?.force || options?.force),
            full: Boolean(queuedSyncRef.current?.options?.full || options?.full),
            core: Boolean(queuedSyncRef.current?.options?.core || options?.core),
            zone: options?.zone || queuedSyncRef.current?.options?.zone
          }
        };
        return;
      }
    }

    const mySeq = ++syncSeqRef.current;
    const abortController = new AbortController();
    syncAbortControllerRef.current = abortController;
    syncInFlightRef.current = true;
    const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();

    try {
      setSyncStatus('syncing');

      const candidateKeys = getCandidateCacheKeys(compId, compName);
      let hasPendingLocal = false;
      try {
        hasPendingLocal = candidateKeys.some(k => localStorage.getItem(getPendingSyncStorageKey(k)) === '1');
      } catch {}

      const currentLocalBeforeFetch = erpStateRef.current;
      const sameCompanyLocal =
        Boolean(currentLocalBeforeFetch) &&
        (currentLocalBeforeFetch!.companyId === compId ||
          candidateKeys.includes(String(currentLocalBeforeFetch!.companyId || '')));
      const localRevForCheck = sameCompanyLocal ? Number(currentLocalBeforeFetch?._revision || 0) : 0;
      const localClearedAtForCheck = sameCompanyLocal
        ? Number((currentLocalBeforeFetch as any)?.cutoverConfig?.lastClearedAt || 0)
        : 0;
      const targetZoneAlreadyFresh =
        sameCompanyLocal &&
        (useZoneMode
          ? isZoneLoadedInState(currentLocalBeforeFetch, targetZone) && !isZoneStaleInState(currentLocalBeforeFetch, targetZone)
          : isAllZonesLoadedInState(currentLocalBeforeFetch) && getStaleZonesFromState(currentLocalBeforeFetch).size === 0);

      // GTA6-style spatial zone streaming + ifRevision short-circuit:
      // - When targetZone is ALREADY loaded & fresh and revision matches server -> 120 bytes in <5ms!
      // - When entering an unloaded/stale zone or cold browser -> mode=zone streams ONLY active zone + linked tables!
      const queryParams = new URLSearchParams();
      queryParams.set('companyId', compId);
      queryParams.set('companyName', compName);
      if (useZoneMode) {
        queryParams.set('mode', 'zone');
        queryParams.set('zone', targetZone);
      } else if (!fullMode) {
        queryParams.set('mode', 'core');
      }
      if (!hasPendingLocal && !(force && !silent) && localRevForCheck > 0 && targetZoneAlreadyFresh) {
        queryParams.set('ifRevision', String(localRevForCheck));
        queryParams.set('ifClearedAt', String(localClearedAtForCheck));
      }
      queryParams.set('_t', String(Date.now()));

      let serverData = await apiCall<
        IndustrialErpState & {
          unchanged?: boolean;
          _zone?: ErpDomainKey;
          _zoneCollections?: string[];
          _storageEngine?: string;
          _pgConnected?: boolean;
          _cartonLabelsDeferred?: boolean;
          _cartonLabelsTotalCount?: number;
        }
      >(`/industrial-erp/state?${queryParams.toString()}`, {
        method: 'GET',
        retries: 1,
        timeoutMs: 65000,
        signal: abortController.signal
      });

      if (mySeq !== syncSeqRef.current) return;

      const elapsedMs = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedAt;
      recordZoneLoadMetric(`erp:${useZoneMode ? targetZone : fullMode ? 'full' : 'core'}`, elapsedMs, {
        companyId: compId,
        unchanged: Boolean((serverData as any)?.unchanged)
      });

      // Clear failure cooldown marker and consecutive failure counter on successful response
      failedZoneAttemptRef.current.delete(`${compId}:${targetZone}`);
      consecutiveSyncFailuresRef.current = 0;

      // Fast path: server confirms our IndexedDB/in-memory state is already 100% up-to-date!
      if (serverData && (serverData as any).unchanged === true) {
        const nowSyncMs = Date.now();
        lastAutoSyncAtRef.current = nowSyncMs;
        if (currentLocalBeforeFetch) {
          setRamCachedErpState(currentLocalBeforeFetch, compId, nowSyncMs);
          writeErpSyncMeta(
            currentLocalBeforeFetch.companyId || compId,
            compName,
            Number(serverData._revision || localRevForCheck || 0),
            Number((serverData as any)?._lastClearedAt ?? localClearedAtForCheck ?? 0),
            nowSyncMs,
            compId
          );
        }
        setIsHydratingCompanyState(false);
        setSyncStatus('synced');
        setLastSyncedAt(nowSyncMs);
        setSyncErrorMsg(null);
        if (!silent) {
          showToast('success', `اطلاعات شرکت «${compName}» به‌روز است (نسخه سرور: v${serverData._revision || localRevForCheck || 1}).`);
        }
        return;
      }

      // 2. If there are unsent local changes queued for this company, push & merge them ONLY if full state is present
      if (hasPendingLocal) {
        try {
          const idbQueued = await readErpStateFromIndexedDb(candidateKeys);
          const queuedState = idbQueued?.state || getCachedLocalStorageErpState(compId, compName);
          if (queuedState && isAllZonesLoadedInState(queuedState)) {
            const serverClearedAt = Number((serverData as any)?.cutoverConfig?.lastClearedAt || 0);
            const queuedClearedAt = Number((queuedState as any)?.cutoverConfig?.lastClearedAt || 0);
            if (serverClearedAt > 0 && queuedClearedAt < serverClearedAt) {
              try {
                candidateKeys.forEach(k => {
                  localStorage.removeItem(getPendingSyncStorageKey(k));
                  localStorage.removeItem(`delcom_erp_state_${k}`);
                });
              } catch {}
              void clearErpStateFromIndexedDb(candidateKeys);
            } else {
              const pushRes = await apiCall<{ success: boolean; state?: IndustrialErpState }>(
                '/industrial-erp/save-state',
                {
                  method: 'POST',
                  retries: 0,
                  timeoutMs: 30000,
                  body: {
                    companyId: serverData?.companyId || compId,
                    companyName: compName,
                    state: {
                      ...queuedState,
                      _revision: queuedState._revision || serverData?._revision || 0
                    }
                  }
                }
              );
              if (pushRes?.success) {
                try {
                  candidateKeys.forEach(k => localStorage.removeItem(getPendingSyncStorageKey(k)));
                } catch {}
                if (pushRes.state) {
                  serverData = pushRes.state as any;
                }
              }
            }
          } else {
            try {
              candidateKeys.forEach(k => localStorage.removeItem(getPendingSyncStorageKey(k)));
            } catch {}
          }
        } catch {
          // Even if pushing pending local changes had a transient issue, still apply the fetched serverData below
        }
      }

      if (mySeq !== syncSeqRef.current) return;

      const isZoneSliceResponse = Boolean(
        serverData &&
          typeof serverData === 'object' &&
          (serverData as any)._zone &&
          Array.isArray((serverData as any)._zoneCollections)
      );

      if (
        serverData &&
        typeof serverData === 'object' &&
        (isZoneSliceResponse || Array.isArray(serverData.items))
      ) {
        const canonicalId = serverData.companyId || compId;
        if (canonicalId !== compId && selectedCompanyRef.current && selectedCompanyRef.current.id === compId) {
          const reconciled = { ...selectedCompanyRef.current, id: canonicalId };
          setSelectedCompany(reconciled);
          try {
            localStorage.setItem('delcom_erp_selected_company', JSON.stringify(reconciled));
            localStorage.setItem('delcom_erp_last_selected_company_id', canonicalId);
          } catch {}
        }

        const currentLocal = erpStateRef.current;
        const serverRev = Number(serverData._revision || 0);
        const localRev = Number(currentLocal?._revision || 0);
        const serverClearedAt = Number((serverData as any)?.cutoverConfig?.lastClearedAt || 0);
        const localClearedAt = Number((currentLocal as any)?.cutoverConfig?.lastClearedAt || 0);
        const isNewerClear = serverClearedAt > localClearedAt;
        const companyChanged =
          !currentLocal ||
          (currentLocal.companyId !== canonicalId &&
            !getCandidateCacheKeys(canonicalId, compName).includes(currentLocal.companyId));
        const incomingZoneKey = isZoneSliceResponse ? ((serverData as any)._zone as ErpDomainKey) : null;
        const incomingZoneNotLoaded = Boolean(incomingZoneKey && !isZoneLoadedInState(currentLocal, incomingZoneKey));
        const incomingZoneWasStale = Boolean(incomingZoneKey && isZoneStaleInState(currentLocal, incomingZoneKey));

        const shouldApply =
          force ||
          companyChanged ||
          isNewerClear ||
          localRev === 0 ||
          incomingZoneNotLoaded ||
          incomingZoneWasStale ||
          (serverRev > 0 && serverRev > localRev);

        const appliedNowMs = Date.now();
        if (shouldApply) {
          let nextStateToApply: IndustrialErpState;
          if (isZoneSliceResponse) {
            nextStateToApply = mergeZoneSliceIntoState(currentLocal, serverData, canonicalId, compName);
            // Persist EVERY zone slice individually to IndexedDB immediately so Android/Mobile/Web never cold-start!
            const zoneAliases = Array.from(new Set([...candidateKeys, compId, canonicalId]));
            void writeErpZoneToIndexedDb(canonicalId, compName, (serverData as any)._zone, serverData, zoneAliases);
            // Remove any stale frozen legacy localStorage snapshot once real zone data is stored in IndexedDB
            removeLegacyLocalStorageSnapshots(zoneAliases);
          } else {
            nextStateToApply = { ...serverData, _loadedZones: 'ALL', _staleZones: [] } as any;
            // If server sent a fast core slice while we already had full cartons for the same company & epoch,
            // keep full cartons visible until background carton hydration refreshes them cleanly.
            if (
              (serverData as any)._cartonLabelsDeferred === true &&
              !companyChanged &&
              !isNewerClear &&
              currentLocal &&
              !(currentLocal as any)._cartonLabelsDeferred &&
              Array.isArray(currentLocal.cartonLabels) &&
              currentLocal.cartonLabels.length > (Array.isArray(serverData.cartonLabels) ? serverData.cartonLabels.length : 0)
            ) {
              const mergedCartonMap = new Map<string, any>();
              for (const c of currentLocal.cartonLabels) {
                if (c?.id) mergedCartonMap.set(String(c.id), c);
              }
              for (const c of serverData.cartonLabels || []) {
                if (c?.id) mergedCartonMap.set(String(c.id), c);
              }
              nextStateToApply = {
                ...nextStateToApply,
                cartonLabels: Array.from(mergedCartonMap.values()),
                _cartonLabelsDeferred: true
              } as any;
            }
          }

          erpStateRef.current = nextStateToApply;
          setErpState(nextStateToApply);
          setIsHydratingCompanyState(false);
          persistToBrowserCache(nextStateToApply, compId);
          writeErpSyncMeta(
            canonicalId,
            compName,
            Number(nextStateToApply._revision || serverRev || 0),
            Number((nextStateToApply as any)?.cutoverConfig?.lastClearedAt || serverClearedAt || 0),
            appliedNowMs,
            compId
          );
        } else {
          if (currentLocal) {
            setRamCachedErpState(currentLocal, compId, appliedNowMs);
            writeErpSyncMeta(
              canonicalId,
              compName,
              Number(currentLocal._revision || serverRev || 0),
              Number((currentLocal as any)?.cutoverConfig?.lastClearedAt || serverClearedAt || 0),
              appliedNowMs,
              compId
            );
          }
          setIsHydratingCompanyState(false);
        }
        lastAutoSyncAtRef.current = appliedNowMs;
        setSyncStatus('synced');
        setLastSyncedAt(appliedNowMs);
        setSyncErrorMsg(null);
        if (!silent) {
          showToast('success', `اطلاعات شرکت «${compName}» با سرور مرکزی همگام شد (نسخه سرور: v${serverRev || 1}).`);
        }
      } else {
        // Unexpected payload (neither unchanged, nor zone slice, nor items array): never stay trapped loading!
        failedZoneAttemptRef.current.set(`${compId}:${targetZone}`, Date.now());
        setIsHydratingCompanyState(false);
        setSyncStatus('offline');
        setSyncErrorMsg('پاسخ نامعتبر از سرور مرکزی دریافت شد. لطفاً مجدداً تلاش کنید.');
        if (!silent) {
          showToast('error', 'پاسخ نامعتبر از سرور مرکزی دریافت شد.');
        }
      }
    } catch (err: any) {
      // Ignore superseded / intentionally cancelled requests so we never flash fake offline errors
      if (err?.isCallerAborted || mySeq !== syncSeqRef.current) {
        return;
      }
      failedZoneAttemptRef.current.set(`${compId}:${targetZone}`, Date.now());
      consecutiveSyncFailuresRef.current += 1;
      let hasPending = false;
      try {
        hasPending = localStorage.getItem(getPendingSyncStorageKey(compId)) === '1';
      } catch {}
      const errText = err?.message || 'خطا در اتصال به سرور مرکزی';
      const isBrowserOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
      const hasUsableLocalData = Boolean(
        erpStateRef.current &&
        (erpStateRef.current.companyId === compId || (erpStateRef.current.items && erpStateRef.current.items.length > 0))
      );
      // Do not alarm the user with 'عدم اتصال' on a single transient silent background blip when valid cached state is on screen
      if (silent && hasUsableLocalData && !isBrowserOffline && consecutiveSyncFailuresRef.current < 2) {
        setSyncStatus(hasPending ? 'pending' : 'synced');
      } else {
        setSyncStatus(hasPending ? 'pending' : 'offline');
        setSyncErrorMsg(errText);
      }
      // Do not keep user trapped behind loading shield if server is unreachable
      setIsHydratingCompanyState(false);
      if (!silent) {
        showToast('error', `خطا در همگام‌سازی با سرور مرکزی: ${errText}`);
      }
    } finally {
      if (mySeq === syncSeqRef.current) {
        syncInFlightRef.current = false;
        syncAbortControllerRef.current = null;
        if (queuedSyncRef.current) {
          const nextReq = queuedSyncRef.current;
          queuedSyncRef.current = null;
          void syncCompanyStateFromServer(nextReq.compId, nextReq.compName, nextReq.options);
        }
      }
    }
  };
  syncCompanyStateRef.current = syncCompanyStateFromServer;

  // Authoritative server reload used right after Sayan Mirror Conversion finishes:
  // clears stale local pendingSync flags so empty local cache can never overwrite newly converted PostgreSQL data.
  const forceReloadActiveCompanyFromServer = async () => {
    const comp = selectedCompanyRef.current;
    if (!comp?.id) return;
    try {
      const candidateKeys = getCandidateCacheKeys(comp.id, comp.name);
      candidateKeys.forEach((k) => {
        try {
          localStorage.removeItem(getPendingSyncStorageKey(k));
        } catch {}
      });
    } catch {}
    await syncCompanyStateFromServer(comp.id, comp.name, { force: true, silent: false, core: true });
    fetchCompaniesList();
  };

  const hydrateCompanyFromCacheThenSync = async (comp: ErpCompanySummary) => {
    const candidateKeys = getCandidateCacheKeys(comp.id, comp.name);
    const activeZone = resolveErpDomainKey(activeSubViewRef.current);
    const ramHit = getRamCachedErpState(comp.id, comp.name);
    if (ramHit && hasRealCachedRevision(ramHit.state)) {
      erpStateRef.current = ramHit.state;
      setErpState(ramHit.state);
      setIsHydratingCompanyState(false);
      setLoading(false);
      const zoneFresh = isZoneLoadedInState(ramHit.state, activeZone) && !isZoneStaleInState(ramHit.state, activeZone);
      // If RAM state already has activeZone fresh and was synced recently, skip redundant network check (SSE handles live updates!)
      if (zoneFresh && ramHit.syncedAt > 0 && Date.now() - ramHit.syncedAt < ERP_FRESH_CACHE_SKIP_MS) {
        lastAutoSyncAtRef.current = ramHit.syncedAt;
        setLastSyncedAt(ramHit.syncedAt);
        setSyncStatus('synced');
        setSyncErrorMsg(null);
        return;
      }
      void syncCompanyStateFromServer(comp.id, comp.name, { silent: true, zone: activeZone });
      return;
    }

    // ALWAYS check IndexedDB (full snapshot + per-zone slices) BEFORE legacy localStorage so a frozen
    // old localStorage snapshot can NEVER mask newer real server data on reload!
    setIsHydratingCompanyState(true);
    let bestCached: IndustrialErpState | null = null;
    let bestSourceWasIdb = false;

    try {
      const [idbRecord, zoneCache] = await Promise.all([
        readErpStateFromIndexedDb(candidateKeys),
        readAllErpZonesFromIndexedDb(candidateKeys)
      ]);
      if (selectedCompanyRef.current?.id !== comp.id) return;

      if (idbRecord?.state && hasRealCachedRevision(idbRecord.state)) {
        bestCached = {
          ...createDefaultIndustrialErpState(comp.id, comp.name),
          ...idbRecord.state,
          companyId: idbRecord.state.companyId || comp.id,
          companyName: idbRecord.state.companyName || comp.name
        };
        bestSourceWasIdb = true;
      }

      if (zoneCache && zoneCache.zones.length > 0) {
        let rebuilt: IndustrialErpState | null = null;
        // Apply oldest first so newest revision wins header & marks older zones stale
        const ascZones = [...zoneCache.zones].sort(
          (a, b) => Number(a.revision || 0) - Number(b.revision || 0) || Number(a.savedAt || 0) - Number(b.savedAt || 0)
        );
        for (const zr of ascZones) {
          rebuilt = mergeZoneSliceIntoState(rebuilt, zr.slice, zoneCache.canonicalId || comp.id, zoneCache.companyName || comp.name);
        }
        if (rebuilt && hasRealCachedRevision(rebuilt)) {
          if (!bestCached || compareErpStateFreshness(rebuilt, bestCached) > 0) {
            bestCached = rebuilt;
            bestSourceWasIdb = true;
          }
        }
      }
    } catch {}

    if (selectedCompanyRef.current?.id !== comp.id) return;

    // Only consider legacy localStorage if it is strictly NEWER than IndexedDB (and clean it up if stale!)
    const localLs = getCachedLocalStorageErpState(comp.id, comp.name);
    if (localLs && hasRealCachedRevision(localLs)) {
      if (!bestCached || compareErpStateFreshness(localLs, bestCached) > 0) {
        bestCached = localLs;
        bestSourceWasIdb = false;
      } else if (bestSourceWasIdb) {
        removeLegacyLocalStorageSnapshots(candidateKeys);
      }
    }

    if (bestCached && hasRealCachedRevision(bestCached)) {
      const meta = readErpSyncMeta(candidateKeys);
      const cachedRev = Number(bestCached._revision || 0);
      const cachedClearedAt = Number((bestCached as any)?.cutoverConfig?.lastClearedAt || 0);
      const metaMatches =
        Boolean(meta) &&
        meta!.revision === cachedRev &&
        meta!.lastClearedAt === cachedClearedAt;
      const effectiveSyncedAt = metaMatches ? meta!.syncedAt : 0;

      erpStateRef.current = bestCached;
      setErpState(bestCached);
      setRamCachedErpState(bestCached, comp.id, effectiveSyncedAt);
      setIsHydratingCompanyState(false);
      setLoading(false);
      if (effectiveSyncedAt > 0) {
        setLastSyncedAt(effectiveSyncedAt);
        lastAutoSyncAtRef.current = effectiveSyncedAt;
      }

      const zoneFresh = isZoneLoadedInState(bestCached, activeZone) && !isZoneStaleInState(bestCached, activeZone);
      if (zoneFresh && effectiveSyncedAt > 0 && Date.now() - effectiveSyncedAt < ERP_IDB_META_SKIP_MS) {
        setSyncStatus('synced');
        setSyncErrorMsg(null);
        return;
      }
      void syncCompanyStateFromServer(comp.id, comp.name, { silent: true, zone: activeZone });
      return;
    }

    setLoading(false);
    // Cold device with zero cached data: stream ONLY the active accounting zone from PostgreSQL
    void syncCompanyStateFromServer(comp.id, comp.name, { silent: true, zone: activeZone });
  };

  const handleSelectCompany = (comp: ErpCompanySummary) => {
    setSelectedCompany(comp);
    try {
      localStorage.setItem('delcom_erp_selected_company', JSON.stringify(comp));
      localStorage.setItem('delcom_erp_last_selected_company_id', comp.id);
      localStorage.setItem('delcom_erp_last_selected_company_name', comp.name);
    } catch {}

    const ramHit = getRamCachedErpState(comp.id, comp.name);
    if (ramHit && hasRealCachedRevision(ramHit.state)) {
      erpStateRef.current = ramHit.state;
      setErpState(ramHit.state);
      setIsHydratingCompanyState(false);
    } else {
      // Wait cleanly for IndexedDB hydration in useEffect instead of flashing frozen old localStorage!
      erpStateRef.current = null;
      setErpState(null);
      setIsHydratingCompanyState(true);
    }
    setLoading(false);
  };

  // Hard 28s failsafe watchdog: guarantees Desktop Web, Mobile Web, and Android can NEVER remain stuck forever
  // on the company loading card even if WebView storage, CDN streaming, or sleep/wake interrupts a sync.
  useEffect(() => {
    const comp = selectedCompany;
    if (!comp?.id) {
      setLoadingElapsedSec(0);
      return;
    }
    const candKeys = getCandidateCacheKeys(comp.id, comp.name);
    const matchesCurrent = Boolean(
      erpState && (erpState.companyId === comp.id || candKeys.includes(erpState.companyId))
    );
    const isBlockedLoading = isHydratingCompanyState || (!matchesCurrent && syncStatus === 'syncing');
    if (!isBlockedLoading) {
      setLoadingElapsedSec(0);
      return;
    }

    const startedMs = Date.now();
    const tickId = window.setInterval(() => {
      const elapsed = Math.floor((Date.now() - startedMs) / 1000);
      setLoadingElapsedSec(elapsed);
      if (elapsed >= 28) {
        window.clearInterval(tickId);
        try {
          if (syncAbortControllerRef.current) {
            syncAbortControllerRef.current.abort();
            syncAbortControllerRef.current = null;
          }
        } catch {}
        syncSeqRef.current += 1;
        syncInFlightRef.current = false;
        setIsHydratingCompanyState(false);
        setSyncStatus('offline');
        setSyncErrorMsg('زمان انتظار دریافت اطلاعات از سرور مرکزی به پایان رسید (بیش از ۲۸ ثانیه). وضعیت اینترنت یا سرور را بررسی و دوباره تلاش کنید.');
      }
    }, 1000);

    return () => {
      window.clearInterval(tickId);
    };
  }, [selectedCompany?.id, selectedCompany?.name, erpState?.companyId, isHydratingCompanyState, syncStatus]);

  const runErpPerfCheck = async () => {
    const comp = selectedCompanyRef.current || selectedCompany;
    setShowPerfCheckModal(true);
    setPerfCheckRunning(true);
    setPerfCheckError(null);
    setPerfCheckCopied(false);
    const clientStart = typeof performance !== 'undefined' ? performance.now() : Date.now();
    try {
      const qs = new URLSearchParams();
      if (comp?.id) qs.set('companyId', comp.id);
      const querySuffix = qs.toString() ? `?${qs.toString()}` : '';
      const serverReport = await apiCall<any>(`/industrial-erp/perf-check${querySuffix}`, {
        method: 'GET',
        retries: 0,
        timeoutMs: 25000
      });
      const clientElapsedMs = Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - clientStart);
      const activeSt = erpStateRef.current;
      const ramHit = comp?.id ? Boolean(getRamCachedErpState(comp.id, comp.name)) : false;
      setPerfCheckResult({
        checkedAt: new Date().toISOString(),
        clientRoundTripMs: clientElapsedMs,
        client: {
          companyId: comp?.id || null,
          companyName: comp?.name || null,
          activeSubView: activeSubViewRef.current,
          activeZone: resolveErpDomainKey(activeSubViewRef.current),
          syncStatus,
          isHydratingCompanyState,
          ramCached: ramHit,
          loadedZones: (activeSt as any)?._loadedZones || [],
          revision: Number(activeSt?._revision || 0),
          itemCount: Array.isArray(activeSt?.items) ? activeSt!.items.length : 0,
          bomCount: Array.isArray(activeSt?.boms) ? activeSt!.boms.length : 0,
          online: typeof navigator !== 'undefined' ? navigator.onLine : true,
          viewportWidth: typeof window !== 'undefined' ? window.innerWidth : 0
        },
        server: serverReport
      });
    } catch (err: any) {
      setPerfCheckError(err?.message || 'اجرای تست سرعت با خطا مواجه شد.');
    } finally {
      setPerfCheckRunning(false);
    }
  };

  const handleCopyPerfReport = async () => {
    const payloadText = JSON.stringify(
      perfCheckResult || { error: perfCheckError || 'no-data', checkedAt: new Date().toISOString() },
      null,
      2
    );
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(payloadText);
      } else {
        const ta = document.createElement('textarea');
        ta.value = payloadText;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      setPerfCheckCopied(true);
      showToast('success', 'گزارش سرعت در حافظه کپی شد.');
      window.setTimeout(() => setPerfCheckCopied(false), 2500);
    } catch {
      showToast('error', 'کپی خودکار انجام نشد؛ می‌توانید متن داخل کادر را دستی انتخاب و کپی کنید.');
    }
  };

  useEffect(() => {
    if (selectedCompany && isCompanyExplicitlyDisabledInSettings(selectedCompany, settings)) {
      setSelectedCompany(null);
      try {
        localStorage.removeItem('delcom_erp_selected_company');
      } catch {}
    }
    fetchCompaniesList();
  }, [settings?.companies, settings?.companyNames, selectedCompany?.id]);

  // GTA6 On-Demand Zone Loader: if user switches to a zone not yet streamed (or stale after a revision bump), fetch ONLY that zone!
  useEffect(() => {
    if (!selectedCompany || !erpState || isHydratingCompanyState) return;
    const candidateKeys = getCandidateCacheKeys(selectedCompany.id, selectedCompany.name);
    if (erpState.companyId !== selectedCompany.id && !candidateKeys.includes(erpState.companyId)) return;
    const activeZone = resolveErpDomainKey(activeSubView);
    const needLoad = !isZoneLoadedInState(erpState, activeZone) || isZoneStaleInState(erpState, activeZone);
    if (!needLoad) return;
    const lastFailAt = failedZoneAttemptRef.current.get(`${selectedCompany.id}:${activeZone}`) || 0;
    if (Date.now() - lastFailAt < 15000) return;
    void syncCompanyStateFromServer(selectedCompany.id, selectedCompany.name, {
      silent: true,
      zone: activeZone
    });
  }, [activeSubView, selectedCompany?.id, selectedCompany?.name, erpState?.companyId, (erpState as any)?._loadedZones, (erpState as any)?._staleZones, isHydratingCompanyState]);

  // GTA6 Spatial Idle Prefetcher (Server-Safe for 50+ Concurrent Users):
  // 1) Preloads nearest 2 JS UI chunks locally (zero DB/API load)
  // 2) Lazily warms ONLY the single primary adjacent zone's data once after 2.8s idle
  // Other zones stream cleanly on-demand when clicked with loading skeleton (eliminates 6x server burst on login!).
  useEffect(() => {
    if (!isActiveTab || !selectedCompany || !erpState || isHydratingCompanyState) return;
    const activeZone = resolveErpDomainKey(activeSubView);
    const neighbors = ERP_ZONE_ADJACENCY[activeZone] || ALL_ERP_ZONES;
    const compId = selectedCompany.id;
    const compName = selectedCompany.name;
    let cancelled = false;
    const timers: number[] = [];
    const idleIds: any[] = [];

    const executeWarm = () => {
      if (cancelled) return;
      neighbors.slice(0, 2).forEach((z) => {
        ERP_DOMAIN_LOADER_MAP[z]?.().catch(() => {});
      });
      const primaryNeighbor = neighbors[0];
      const curState = erpStateRef.current;
      const curComp = selectedCompanyRef.current;
      if (
        primaryNeighbor &&
        curComp &&
        curComp.id === compId &&
        curState &&
        curState.companyId === compId &&
        !isZoneLoadedInState(curState, primaryNeighbor) &&
        !syncInFlightRef.current
      ) {
        syncCompanyStateFromServer(compId, compName, { silent: true, zone: primaryNeighbor }).catch(() => {});
      }
    };

    timers.push(
      window.setTimeout(() => {
        if (cancelled) return;
        const ric = (window as any).requestIdleCallback;
        if (typeof ric === 'function') {
          idleIds.push(ric(executeWarm, { timeout: 2500 }));
        } else {
          executeWarm();
        }
      }, 2800)
    );

    return () => {
      cancelled = true;
      timers.forEach(t => window.clearTimeout(t));
      if (typeof (window as any).cancelIdleCallback === 'function') {
        idleIds.forEach(id => (window as any).cancelIdleCallback(id));
      }
    };
  }, [isActiveTab, activeSubView, selectedCompany?.id, selectedCompany?.name, isHydratingCompanyState, Boolean(erpState)]);

  // Strict On-Demand Carton Hydration (GTA6 rule):
  // NEVER download 30MB+ of carton labels while user is in Finance, Treasury, Commercial, or Payroll.
  // Hydrate ONLY when entering a carton/kardex/production-archive subview (split IndexedDB <30ms first, network on cache miss).
  useEffect(() => {
    if (!selectedCompany || !erpState || (erpState as any)._cartonLabelsDeferred !== true) return;
    if (!CARTON_HEAVY_SUBVIEWS.has(String(activeSubView || ''))) return;
    const compId = erpState.companyId || selectedCompany.id;
    const compName = selectedCompany.name;
    const rev = Number(erpState._revision || 0);
    const clearedAt = Number((erpState as any)?.cutoverConfig?.lastClearedAt || 0);

    void hydrateCartonLabelsInBackground(compId, compName, rev, clearedAt);
  }, [
    activeSubView,
    (erpState as any)?._cartonLabelsDeferred,
    erpState?._revision,
    (erpState as any)?.cutoverConfig?.lastClearedAt,
    selectedCompany?.id,
    selectedCompany?.name
  ]);

  useEffect(() => {
    if (!selectedCompany) return;

    void hydrateCompanyFromCacheThenSync(selectedCompany);

    const triggerSilentSync = (bypassThrottle = false) => {
      const cur = selectedCompanyRef.current;
      if (!cur) return;
      if (!isActiveTabRef.current && !bypassThrottle) return;
      const now = Date.now();
      if (!bypassThrottle && now - lastAutoSyncAtRef.current < 15000) return;
      lastAutoSyncAtRef.current = now;
      syncCompanyStateFromServer(cur.id, cur.name, { silent: true });
    };

    const handleWindowFocusOrOnline = () => triggerSilentSync(false);

    // Real-time SSE event listener from server (jittered & coalesced so 50+ users never stampede PostgreSQL!)
    const handleRealtimeErpUpdate = (ev: Event) => {
      const detail = (ev as CustomEvent)?.detail;
      const cur = selectedCompanyRef.current;
      if (!cur || !detail) return;
      if (typeof document !== 'undefined' && document.hidden) return;
      if (!isActiveTabRef.current) return;
      const sameId = detail.companyId === cur.id;
      const sameName =
        detail.companyName && cur.name && String(detail.companyName).trim() === String(cur.name).trim();
      if (!sameId && !sameName) return;

      const incomingRev = Number(detail.revision || 0);
      const localRev = Number(erpStateRef.current?._revision || 0);
      if (!incomingRev || incomingRev > localRev) {
        if (sseSyncTimerRef.current !== null) {
          window.clearTimeout(sseSyncTimerRef.current);
        }
        const jitterMs = 1200 + Math.floor(Math.random() * 2000);
        sseSyncTimerRef.current = window.setTimeout(() => {
          sseSyncTimerRef.current = null;
          const activeCur = selectedCompanyRef.current;
          if (!activeCur || !isActiveTabRef.current) return;
          lastAutoSyncAtRef.current = Date.now();
          void syncCompanyStateFromServer(activeCur.id, activeCur.name, { silent: true });
          // Throttle GET /companies to at most once every 60s on SSE events
          if (Date.now() - lastCompaniesSseFetchAtRef.current > 60000) {
            lastCompaniesSseFetchAtRef.current = Date.now();
            void fetchCompaniesList();
          }
        }, jitterMs);
      }
    };

    const handleVisibilityChange = () => {
      if (typeof document !== 'undefined' && !document.hidden) {
        triggerSilentSync(false);
      }
    };

    const handleCrossTabStorageSync = (ev: StorageEvent) => {
      const cur = selectedCompanyRef.current;
      if (!cur || !ev.key) return;
      if (ev.key === `delcom_erp_state_${cur.id}` && ev.newValue) {
        try {
          const parsed = JSON.parse(ev.newValue);
          if (
            parsed &&
            Array.isArray(parsed.items) &&
            compareErpStateFreshness(parsed, erpStateRef.current) > 0
          ) {
            erpStateRef.current = parsed;
            setErpState(parsed);
            setRamCachedErpState(parsed, cur.id);
            setIsHydratingCompanyState(false);
          }
        } catch {}
      }
    };

    window.addEventListener('ERP_STATE_UPDATED_REALTIME', handleRealtimeErpUpdate);
    window.addEventListener('focus', handleWindowFocusOrOnline);
    window.addEventListener('online', handleWindowFocusOrOnline);
    window.addEventListener('storage', handleCrossTabStorageSync);
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }

    // Jittered 60-75s lightweight ifRevision safety poll (120 bytes when unchanged) — SSE already pushes instant changes,
    // protecting the server smoothly when 50-200 concurrent accounting users are active.
    const pollIntervalMs = 60000 + Math.floor(Math.random() * 15000);
    const pollInterval = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      if (!isActiveTabRef.current) return;
      triggerSilentSync(false);
    }, pollIntervalMs);

    return () => {
      window.removeEventListener('ERP_STATE_UPDATED_REALTIME', handleRealtimeErpUpdate);
      window.removeEventListener('focus', handleWindowFocusOrOnline);
      window.removeEventListener('online', handleWindowFocusOrOnline);
      window.removeEventListener('storage', handleCrossTabStorageSync);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
      clearInterval(pollInterval);
      if (sseSyncTimerRef.current !== null) {
        window.clearTimeout(sseSyncTimerRef.current);
        sseSyncTimerRef.current = null;
      }
    };
  }, [selectedCompany?.id]);

  // Calm exponential recovery when a slow/mobile request fell into 'offline' (avoids endless flashing همگام‌سازی...)
  useEffect(() => {
    if (syncStatus !== 'offline' || !selectedCompany?.id) return;
    let attempt = 0;
    let timerId: number | null = null;
    let cancelled = false;
    const schedule = () => {
      if (cancelled || attempt >= 4) return;
      const delayMs = attempt === 0 ? 15000 : attempt === 1 ? 30000 : 60000;
      attempt += 1;
      timerId = window.setTimeout(() => {
        if (cancelled) return;
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          schedule();
          return;
        }
        const cur = selectedCompanyRef.current;
        if (
          cur &&
          isActiveTabRef.current &&
          (typeof document === 'undefined' || !document.hidden) &&
          !syncInFlightRef.current
        ) {
          void syncCompanyStateRef.current?.(cur.id, cur.name, { silent: true });
        }
        schedule();
      }, delayMs);
    };
    schedule();
    return () => {
      cancelled = true;
      if (timerId !== null) window.clearTimeout(timerId);
    };
  }, [syncStatus, selectedCompany?.id]);

  const ERP_TRACKED_COLLECTIONS = [
    'productionLines',
    'commodityGroups',
    'warehouses',
    'warehouseGroups',
    'items',
    'boms',
    'productionOrders',
    'cartonLabels',
    'productionVouchers',
    'warehouseDocuments',
    'warehouseDocs',
    'salesOrders',
    'remittances',
    'tradeDocs',
    'parties',
    'bankAccounts',
    'chequeBooks',
    'treasuryDocs',
    'employees',
    'payrollSlips',
    'fixedAssets',
    'chartOfAccounts',
    'vouchers'
  ] as const;

  const persistErpState = async (nextState: IndustrialErpState, successToast?: string) => {
    const activeComp = selectedCompanyRef.current || selectedCompany;
    if (!activeComp) return;

    const prevState = erpStateRef.current;
    const deletedIds: Record<string, string[]> = {};
    const changedCollections: Record<string, any[]> = {};
    const headerPatch: Record<string, any> = {};
    const canUseDeltaPatch = Boolean(prevState && prevState.companyId === activeComp.id && Number(prevState._revision || 0) > 0);

    if (prevState && prevState.companyId === activeComp.id) {
      for (const col of ERP_TRACKED_COLLECTIONS) {
        const prevArr: any[] = Array.isArray((prevState as any)[col]) ? (prevState as any)[col] : [];
        const nextArr: any[] = Array.isArray((nextState as any)[col]) ? (nextState as any)[col] : [];
        const refChanged = (prevState as any)[col] !== (nextState as any)[col];
        if (refChanged || prevArr.length !== nextArr.length) {
          changedCollections[col] = nextArr;
          if (prevArr.length > 0) {
            const nextIdSet = new Set(nextArr.map(r => r?.id).filter(Boolean));
            const removed = prevArr.map(r => r?.id).filter((id): id is string => Boolean(id) && !nextIdSet.has(id));
            if (removed.length > 0) {
              deletedIds[col] = removed;
            }
          }
        }
      }
      const headerKeys = ['companyName', 'activeFiscalYear', 'fiscalYears', 'cutoverConfig', 'labelTemplateConfig', 'hambaftLots', 'warehouseGroups'] as const;
      for (const hk of headerKeys) {
        if ((prevState as any)[hk] !== (nextState as any)[hk]) {
          headerPatch[hk] = (nextState as any)[hk];
        }
      }
    }

    const baseRevision = Number(nextState._revision ?? prevState?._revision ?? 0) || undefined;
    const isPartialCartons = Boolean((prevState as any)?._cartonLabelsDeferred && changedCollections.cartonLabels);
    const preservedLoadedZones = (prevState as any)?._loadedZones;

    const stateToSave: IndustrialErpState = {
      ...nextState,
      companyId: activeComp.id,
      _revision: baseRevision,
      ...(preservedLoadedZones !== undefined ? { _loadedZones: preservedLoadedZones } : {}),
      ...(Object.keys(deletedIds).length > 0 ? { _deletedIds: deletedIds } : {})
    } as any;

    // 1. Immediate memory update & non-blocking IndexedDB backup + pending flag
    erpStateRef.current = stateToSave;
    setErpState(stateToSave);
    persistToBrowserCache(stateToSave, activeComp.id);
    try {
      localStorage.setItem(getPendingSyncStorageKey(activeComp.id), '1');
    } catch {}

    // 2. Fast Surgical Delta Save (<150ms) when previous revision is known, with safe full-state fallback
    try {
      setSaving(true);
      setSyncStatus('syncing');

      let saveSuccess = false;
      let mergedConcurrently = false;
      let canonicalId = activeComp.id;
      let finalSavedState: IndustrialErpState = stateToSave;

      if (canUseDeltaPatch && (Object.keys(changedCollections).length > 0 || Object.keys(headerPatch).length > 0)) {
        try {
          const patchRes = await apiCall<{
            success: boolean;
            companyId?: string;
            _revision?: number;
            mergedConcurrently?: boolean;
            rejectedStalePreClear?: boolean;
            updatedCollections?: Record<string, any[]>;
            state?: IndustrialErpState;
          }>('/industrial-erp/save-patch', 'POST', {
            companyId: activeComp.id,
            companyName: activeComp.name,
            _baseRevision: baseRevision,
            _clientClearedAt: Number((stateToSave as any)?.cutoverConfig?.lastClearedAt || 0),
            _partialCartons: isPartialCartons,
            headerPatch,
            changedCollections,
            _deletedIds: deletedIds
          });

          if (patchRes?.success) {
            saveSuccess = true;
            mergedConcurrently = Boolean(patchRes.mergedConcurrently);
            canonicalId = patchRes.companyId || activeComp.id;
            if (patchRes.rejectedStalePreClear && patchRes.state) {
              finalSavedState = { ...patchRes.state, _loadedZones: 'ALL' } as any;
            } else {
              const patchedNext: IndustrialErpState = {
                ...stateToSave,
                companyId: canonicalId,
                _revision: patchRes._revision ?? ((baseRevision || 0) + 1),
                ...(preservedLoadedZones !== undefined ? { _loadedZones: preservedLoadedZones } : {}),
                ...(patchRes.updatedCollections || {})
              } as any;
              delete (patchedNext as any)._deletedIds;
              finalSavedState = patchedNext;
            }
          }
        } catch (patchErr: any) {
          // Only fall back to full save-state if patch endpoint is unavailable (404/405); rethrow real network/validation errors
          const msg = String(patchErr?.message || '');
          if (!msg.includes('404') && !msg.includes('405')) {
            throw patchErr;
          }
        }
      }

      if (!saveSuccess) {
        // Safety guard: NEVER overwrite an existing server company with a partial single-zone state via full save-state
        if (!isAllZonesLoadedInState(stateToSave) && Number(baseRevision || 0) > 0) {
          throw new Error('سرویس ذخیره جزئی در دسترس نیست؛ برای حفظ ایمنی سایر بخش‌های حسابداری، ذخیره کامل متوقف شد.');
        }
        const saveRes = await apiCall<{ success: boolean; mergedConcurrently?: boolean; state?: IndustrialErpState }>(
          '/industrial-erp/save-state',
          'POST',
          {
            companyId: activeComp.id,
            companyName: activeComp.name,
            state: stateToSave
          }
        );
        if (!saveRes?.success) {
          throw new Error('پاسخ معتبر از سرور مرکزی دریافت نشد');
        }
        saveSuccess = true;
        mergedConcurrently = Boolean(saveRes.mergedConcurrently);
        if (saveRes.state) {
          canonicalId = saveRes.state.companyId || activeComp.id;
          finalSavedState = { ...saveRes.state, _loadedZones: 'ALL' } as any;
        }
      }

      try {
        localStorage.removeItem(getPendingSyncStorageKey(activeComp.id));
        if (canonicalId !== activeComp.id) {
          localStorage.removeItem(getPendingSyncStorageKey(canonicalId));
        }
      } catch {}

      if (canonicalId !== activeComp.id && selectedCompanyRef.current && selectedCompanyRef.current.id === activeComp.id) {
        const reconciled = { ...selectedCompanyRef.current, id: canonicalId };
        setSelectedCompany(reconciled);
        try {
          localStorage.setItem('delcom_erp_selected_company', JSON.stringify(reconciled));
          localStorage.setItem('delcom_erp_last_selected_company_id', canonicalId);
        } catch {}
      }

      const savedNowMs = Date.now();
      erpStateRef.current = finalSavedState;
      setErpState(finalSavedState);
      persistToBrowserCache(finalSavedState, activeComp.id);
      writeErpSyncMeta(
        canonicalId,
        activeComp.name,
        Number(finalSavedState._revision || 0),
        Number((finalSavedState as any)?.cutoverConfig?.lastClearedAt || 0),
        savedNowMs,
        activeComp.id
      );

      setSyncStatus('synced');
      setLastSyncedAt(savedNowMs);
      setSyncErrorMsg(null);
      if (successToast) {
        showToast(
          'success',
          mergedConcurrently
            ? `${successToast} (ادغام همزمان با سرور مرکزی انجام شد)`
            : successToast
        );
      }
    } catch (err: any) {
      setSyncStatus('pending');
      setSyncErrorMsg(err?.message || 'عدم ارتباط با سرور مرکزی');
      showToast(
        'error',
        `خطا در ارسال به سرور مرکزی (${err?.message || 'قطع شبکه'}). تغییرات موقتاً در این دستگاه صف‌بندی شد تا پس از اتصال مجدد همگام شود.`
      );
    } finally {
      setSaving(false);
    }
  };

  const handleCreateOrSaveCompany = async () => {
    if (!newCompanyForm.name.trim()) {
      showToast('error', 'نام شرکت الزامی است.');
      return;
    }
    try {
      setSaving(true);
      await apiCall<any>('/industrial-erp/companies', 'POST', newCompanyForm);
      await fetchCompaniesList();
      setShowNewCompanyModal(false);
      setNewCompanyForm({
        name: '',
        registrationNumber: '',
        nationalId: '',
        economicCode: '',
        address: '',
        phone: '',
        activeFiscalYear: financialYear || '1405'
      });
      showToast('success', `شرکت «${newCompanyForm.name}» در تنظیمات سیستم و حسابداری ثبت گردید.`);
    } catch (err: any) {
      showToast('error', err?.message || 'خطا در ثبت شرکت');
    } finally {
      setSaving(false);
    }
  };

  const applyAuthoritativeSyncState = (nextState: IndustrialErpState | undefined) => {
    if (!nextState || typeof nextState !== 'object') return;
    erpStateRef.current = nextState;
    setErpState(nextState);
    setIsHydratingCompanyState(false);
    const canonicalId = nextState.companyId || selectedCompany?.id || '';
    const compName = nextState.companyName || selectedCompany?.name || '';
    persistToBrowserCache(nextState, selectedCompany?.id);
    try {
      const candidateKeys = getCandidateCacheKeys(canonicalId || selectedCompany?.id || '', compName);
      candidateKeys.forEach(k => localStorage.removeItem(getPendingSyncStorageKey(k)));
    } catch {}
    setSyncStatus('synced');
    setLastSyncedAt(Date.now());
    setSyncErrorMsg(null);
  };

  const handleSyncSayanBarcodes = async () => {
    if (!selectedCompany) return;
    try {
      setSyncingBarcodes(true);
      const res = await apiCall<any>('/industrial-erp/sync-sayan-inventory-barcodes', 'POST', {
        companyId: selectedCompany.id
      });
      if (res?.state) applyAuthoritativeSyncState(res.state);
      showToast('success', res?.message || 'بارکدها و موجودی کارتن‌های سایان به این شرکت منتقل شد.');
    } catch (err: any) {
      showToast('error', err?.message || 'خطا در دریافت بارکدها از سایان');
    } finally {
      setSyncingBarcodes(false);
    }
  };

  const handleSyncSayanWarehousesStock = async (opts?: {
    mode?: 'full' | 'incremental';
    enableLiveSync?: boolean;
  }) => {
    if (!selectedCompany) return;
    try {
      setSyncingSayanWarehouses(true);
      const res = await apiCall<any>('/industrial-erp/sync-sayan-warehouses-stock', 'POST', {
        companyId: selectedCompany.id,
        mode: opts?.mode || 'full',
        includePartsWarehouses: true,
        enableLiveSync: opts?.enableLiveSync !== undefined ? opts.enableLiveSync : true
      });
      if (res?.state) applyAuthoritativeSyncState(res.state);
      showToast('success', res?.message || 'انبارها، گروه‌های کالا و بایگانی اسناد سال جاری سایان با موفقیت منتقل شد.');
    } catch (err: any) {
      showToast('error', err?.message || 'خطا در دریافت انبارها و اسناد از سایان');
    } finally {
      setSyncingSayanWarehouses(false);
    }
  };

  const handleToggleSayanWarehouseLive = async (enabled: boolean, intervalSeconds?: number) => {
    if (!selectedCompany) return;
    try {
      setTogglingSayanWarehouseLive(true);
      const res = await apiCall<any>('/industrial-erp/sayan-warehouse-live-config', 'POST', {
        companyId: selectedCompany.id,
        enabled,
        ...(intervalSeconds ? { intervalSeconds } : {})
      });
      if (res?.config) {
        setErpState(prev =>
          prev
            ? {
                ...prev,
                cutoverConfig: {
                  ...(prev.cutoverConfig || ({} as any)),
                  sayanWarehouseLiveSync: {
                    ...(prev.cutoverConfig?.sayanWarehouseLiveSync || {}),
                    enabled: res.config.enabled,
                    intervalSeconds: res.config.intervalSeconds,
                    companyId: res.config.companyId,
                    fiscalYear: res.config.fiscalYear,
                    fiscalYearShamsi: res.config.fiscalYearShamsi
                  }
                }
              }
            : prev
        );
      }
      showToast(
        'success',
        res?.message || (enabled ? 'دریافت زنده خودکار انبارهای سایان فعال شد.' : 'دریافت زنده خودکار انبارهای سایان متوقف شد.')
      );
    } catch (err: any) {
      showToast('error', err?.message || 'خطا در تغییر وضعیت همگام‌سازی زنده انبار');
    } finally {
      setTogglingSayanWarehouseLive(false);
    }
  };

  const handleSyncSayanProduction = async (opts?: {
    mode?: 'full' | 'incremental';
    fiscalYear?: number | 'ALL' | null;
    enableLiveSync?: boolean;
    resetBeforeSync?: boolean;
  }) => {
    if (!selectedCompany) return;
    const effectiveMode = opts?.mode || 'full';
    const effectiveReset = opts?.resetBeforeSync !== undefined ? opts.resetBeforeSync : effectiveMode === 'full';
    try {
      setSyncingSayanProduction(true);
      if (effectiveReset) {
        try {
          const candidateKeys = getCandidateCacheKeys(selectedCompany.id, selectedCompany.name);
          candidateKeys.forEach(k => {
            localStorage.removeItem(`delcom_erp_state_${k}`);
            localStorage.removeItem(getPendingSyncStorageKey(k));
          });
          removeErpSyncMeta(candidateKeys);
          clearRamCachedErpState(candidateKeys);
          void clearErpStateFromIndexedDb(candidateKeys);
        } catch {}
      }
      const res = await apiCall<any>('/industrial-erp/sync-sayan-production', 'POST', {
        companyId: selectedCompany.id,
        mode: effectiveMode,
        resetBeforeSync: effectiveReset,
        fiscalYear: opts?.fiscalYear ?? null,
        enableLiveSync: opts?.enableLiveSync !== undefined ? opts.enableLiveSync : true
      });
      if (res?.state) {
        applyAuthoritativeSyncState(res.state);
      } else if (res?.alreadyRunning) {
        // Refresh fresh server state after a short pause if another sync was just finishing
        setTimeout(() => {
          void syncCompanyStateFromServer(selectedCompany.id, selectedCompany.name, { force: true });
        }, 4000);
      }
      showToast('success', res?.message || 'کش قبلی تولید پاکسازی و اسناد تولید سایان از ابتدا کانورت و ثبت شدند.');
    } catch (err: any) {
      showToast('error', err?.message || 'خطا در کانورت اسناد تولید از سایان');
    } finally {
      setSyncingSayanProduction(false);
    }
  };

  const handleToggleSayanProductionLive = async (enabled: boolean, intervalSeconds?: number) => {
    if (!selectedCompany) return;
    try {
      setTogglingSayanProductionLive(true);
      const res = await apiCall<any>('/industrial-erp/sayan-production-live-config', 'POST', {
        companyId: selectedCompany.id,
        enabled,
        ...(intervalSeconds ? { intervalSeconds } : {})
      });
      if (res?.config) {
        setErpState(prev =>
          prev
            ? {
                ...prev,
                cutoverConfig: {
                  ...(prev.cutoverConfig || ({} as any)),
                  sayanProductionLiveSync: {
                    ...(prev.cutoverConfig?.sayanProductionLiveSync || {}),
                    enabled: res.config.enabled,
                    intervalSeconds: res.config.intervalSeconds,
                    companyId: res.config.companyId
                  }
                }
              }
            : prev
        );
      }
      showToast(
        'success',
        res?.message || (enabled ? 'ثبت زنده خودکار تولید از سایان فعال شد.' : 'ثبت زنده خودکار تولید متوقف شد.')
      );
    } catch (err: any) {
      showToast('error', err?.message || 'خطا در تغییر وضعیت همگام‌سازی زنده تولید');
    } finally {
      setTogglingSayanProductionLive(false);
    }
  };

  const handleSyncSayanAccounting = async (opts?: {
    mode?: 'full' | 'incremental';
    fiscalYear?: number | 'ALL' | null;
    enableLiveSync?: boolean;
    resetBeforeSync?: boolean;
  }) => {
    if (!selectedCompany) return;
    const effectiveMode = opts?.mode || 'full';
    const effectiveReset = opts?.resetBeforeSync !== undefined ? opts.resetBeforeSync : effectiveMode === 'full';
    try {
      setSyncingSayanAccounting(true);
      if (effectiveReset) {
        try {
          const candidateKeys = getCandidateCacheKeys(selectedCompany.id, selectedCompany.name);
          candidateKeys.forEach(k => {
            localStorage.removeItem(`delcom_erp_state_${k}`);
            localStorage.removeItem(getPendingSyncStorageKey(k));
          });
          removeErpSyncMeta(candidateKeys);
          clearRamCachedErpState(candidateKeys);
          void clearErpStateFromIndexedDb(candidateKeys);
        } catch {}
      }
      const res = await apiCall<any>('/industrial-erp/sync-sayan-accounting', 'POST', {
        companyId: selectedCompany.id,
        mode: effectiveMode,
        resetBeforeSync: effectiveReset,
        fiscalYear: opts?.fiscalYear ?? null,
        enableLiveSync: opts?.enableLiveSync !== undefined ? opts.enableLiveSync : true
      });
      if (res?.state) {
        applyAuthoritativeSyncState(res.state);
      } else if (res?.alreadyRunning) {
        setTimeout(() => {
          void syncCompanyStateFromServer(selectedCompany.id, selectedCompany.name, { force: true });
        }, 4000);
      }
      showToast('success', res?.message || 'کدینگ حساب‌ها و اسناد مالی سایان با موفقیت کانورت و ثبت شدند.');
    } catch (err: any) {
      showToast('error', err?.message || 'خطا در کانورت بخش مالی و حسابداری از سایان');
    } finally {
      setSyncingSayanAccounting(false);
    }
  };

  const handleToggleSayanAccountingLive = async (enabled: boolean, intervalSeconds?: number) => {
    if (!selectedCompany) return;
    try {
      setTogglingSayanAccountingLive(true);
      const res = await apiCall<any>('/industrial-erp/sayan-accounting-live-config', 'POST', {
        companyId: selectedCompany.id,
        enabled,
        ...(intervalSeconds ? { intervalSeconds } : {})
      });
      if (res?.config) {
        setErpState(prev =>
          prev
            ? {
                ...prev,
                cutoverConfig: {
                  ...(prev.cutoverConfig || ({} as any)),
                  sayanAccountingLiveSync: {
                    ...(prev.cutoverConfig?.sayanAccountingLiveSync || {}),
                    enabled: res.config.enabled,
                    intervalSeconds: res.config.intervalSeconds,
                    companyId: res.config.companyId
                  }
                }
              }
            : prev
        );
      }
      showToast(
        'success',
        res?.message || (enabled ? 'ثبت زنده خودکار اسناد مالی از سایان فعال شد.' : 'ثبت زنده خودکار اسناد مالی متوقف شد.')
      );
    } catch (err: any) {
      showToast('error', err?.message || 'خطا در تغییر وضعیت همگام‌سازی زنده مالی');
    } finally {
      setTogglingSayanAccountingLive(false);
    }
  };

  const handleImportSayanTrialBalance = async () => {
    if (!selectedCompany) return;
    try {
      setImportingTrialBalance(true);
      const res = await apiCall<any>('/industrial-erp/import-sayan-trial-balance', 'POST', {
        companyId: selectedCompany.id,
        cutoffDateJalali: cutoffDateInput.trim(),
        importedBy: currentUser.fullName
      });
      if (res?.state) applyAuthoritativeSyncState(res.state);
      showToast('success', res?.message || 'تراز افتتاحیه از سایان با موفقیت به این شرکت منتقل شد.');
    } catch (err: any) {
      showToast('error', err?.message || 'خطا در انتقال تراز از سایان');
    } finally {
      setImportingTrialBalance(false);
    }
  };

  const handleToggleCutoverStage = async (stageKey: keyof ErpCutoverConfig) => {
    if (!erpState || !selectedCompany) return;
    const currentCfg: ErpCutoverConfig = erpState.cutoverConfig || {
      stage1FactoryWarehouseActive: true,
      stage2TehranPricingInvoiceActive: true,
      stage3PaymentOrdersAutoVoucherActive: false,
      lastSayanBarcodeSyncAt: null,
      lastSayanBarcodeSyncCount: 0,
      lastTrialBalanceCutoffDate: '',
      lastTrialBalanceImportAt: null,
      defaultPaymentBankAccountCode: '110101',
      defaultReceivableAccountCode: '110201',
      defaultPayableAccountCode: '210101'
    };
    const nextCfg = {
      ...currentCfg,
      [stageKey]: !currentCfg[stageKey]
    };
    try {
      const res = await apiCall<any>('/industrial-erp/update-cutover-config', 'POST', {
        companyId: selectedCompany.id,
        cutoverConfig: nextCfg
      });
      if (res?.state) applyAuthoritativeSyncState(res.state);
      showToast('success', 'تنظیمات مرحله جایگزینی سایان برای این شرکت ذخیره شد.');
    } catch {
      showToast('error', 'خطا در ذخیره تنظیمات');
    }
  };

  // ============================================================================
  // STEP 1: MULTI-COMPANY SELECTION PORTAL (EXACTLY LIKE SECRETARIAT MODULE)
  // ============================================================================
  if (!selectedCompany || isCompanyExplicitlyDisabledInSettings(selectedCompany, settings)) {
    const visibleCompanies = companies.filter(comp => {
      if (isCompanyExplicitlyDisabledInSettings(comp, settings)) return false;
      if (isAdmin) return true;
      if (!comp.allowedUserIds || comp.allowedUserIds.length === 0) return true;
      return comp.allowedUserIds.includes(currentUser.id);
    });

    return (
      <div
        className="flex-1 min-h-0 h-full w-full overflow-y-auto overflow-x-hidden overscroll-y-contain custom-scrollbar touch-pan-y"
        style={{ WebkitOverflowScrolling: 'touch' }}
        dir="rtl"
      >
        <div className="max-w-6xl mx-auto pt-6 pb-32 md:pb-36 px-4 space-y-8 animate-fade-in">
        {toastMsg && (
          <div
            className={`fixed top-5 left-1/2 -translate-x-1/2 z-50 px-5 py-3 rounded-xl shadow-xl font-bold text-xs flex items-center gap-2 ${
              toastMsg.type === 'success' ? 'bg-emerald-600 text-white' : 'bg-rose-600 text-white'
            }`}
          >
            {toastMsg.type === 'success' ? <CheckCircle2 size={16} /> : <AlertTriangle size={16} />}
            <span>{toastMsg.text}</span>
          </div>
        )}

        <div data-erp-topbar="true" className="bg-gradient-to-l from-slate-900 via-indigo-950 to-slate-900 text-white rounded-3xl p-6 md:p-8 shadow-xl border border-indigo-500/20 flex flex-col md:flex-row items-center justify-between gap-6">
          <div className="flex items-center gap-4">
            <div className="w-16 h-16 rounded-2xl bg-indigo-500/20 border border-indigo-400/30 flex items-center justify-center text-indigo-300 shrink-0">
              <Building2 size={34} />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-xl md:text-2xl font-black">
                  سامانه جامع حسابداری صنعتی، انبار و ERP چندشرکتی
                </h1>
                <span className="px-2.5 py-0.5 rounded-md bg-emerald-500/20 border border-emerald-400/30 text-emerald-300 text-[11px] font-bold">
                  همگام با شرکت‌های تعریف‌شده در تنظیمات سیستم
                </span>
                <span className="px-2.5 py-0.5 rounded-md bg-blue-500/20 border border-blue-400/30 text-blue-200 text-[11px] font-mono font-bold flex items-center gap-1">
                  <Server size={12} />
                  <span>سرور مرکزی: {getConnectedCentralServerLabel()}</span>
                </span>
              </div>
              <p className="text-xs md:text-sm text-slate-300 mt-1.5 leading-relaxed">
                کلیه کاربران در وب، ویندوز و اندروید مستقیماً به دیتابیس همین سرور مرکزی متصل هستند. شرکت مورد نظر را جهت ورود انتخاب نمایید.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={fetchCompaniesList}
              className="px-3.5 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-white font-bold text-xs flex items-center gap-1.5 border border-white/20 cursor-pointer"
              title="بروزرسانی لیست شرکت‌ها از تنظیمات"
            >
              <RefreshCw size={15} />
              <span>بروزرسانی از تنظیمات</span>
            </button>
          </div>
        </div>

        {visibleCompanies.length === 0 ? (
          <div className="bg-white dark:bg-slate-900 text-center p-10 rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 text-slate-500 font-bold">
            هیچ شرکتی با حسابداری فعال یافت نشد. لطفاً در بخش «تنظیمات سیستم» شرکت را تعریف کرده یا گزینه «فعال در حسابداری و تولید» را روشن نمایید.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {visibleCompanies.map(comp => (
              <div
                key={comp.id}
                onClick={() => handleSelectCompany(comp)}
                className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-6 flex flex-col justify-between cursor-pointer shadow-sm hover:shadow-xl hover:border-indigo-400 transition-all duration-200 relative group overflow-hidden"
              >
                <div className="absolute top-0 right-0 h-1.5 w-full bg-gradient-to-l from-indigo-600 to-emerald-500" />

                <div className="space-y-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <div className="w-12 h-12 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200 dark:border-indigo-800 flex items-center justify-center text-indigo-700 dark:text-indigo-300 font-black text-lg shrink-0">
                        {comp.logo ? (
                          <img src={comp.logo} alt={comp.name} className="w-full h-full object-cover rounded-xl" />
                        ) : (
                          comp.name.charAt(0)
                        )}
                      </div>
                      <div>
                        <h3 className="font-black text-slate-900 dark:text-white text-base group-hover:text-indigo-600 transition-colors">
                          {comp.name}
                        </h3>
                        <span className="text-[11px] text-slate-500 font-mono block mt-0.5">
                          شناسه ملی: {comp.nationalId || '-'}
                        </span>
                      </div>
                    </div>
                    <span className="px-2.5 py-1 rounded-lg bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 font-black text-[11px] border border-indigo-200 dark:border-indigo-800">
                      سال مالی {comp.activeFiscalYear || '1405'}
                    </span>
                  </div>

                  <div className="text-xs text-slate-500 dark:text-slate-400 border-t border-slate-100 dark:border-slate-800 pt-3 space-y-1">
                    <div className="flex justify-between">
                      <span>شماره ثبت:</span>
                      <span className="font-mono font-bold text-slate-700 dark:text-slate-300">{comp.registrationNumber || '-'}</span>
                    </div>
                    <div className="flex justify-between">
                      <span>کد اقتصادی:</span>
                      <span className="font-mono font-bold text-slate-700 dark:text-slate-300">{comp.economicCode || '-'}</span>
                    </div>
                    <div className="truncate text-[11px] text-slate-400 pt-1">{comp.address || '-'}</div>
                  </div>

                  {comp.stats && (
                    <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-100 dark:border-slate-800 text-center">
                      <div className="bg-slate-50 dark:bg-slate-800/60 rounded-lg p-2">
                        <div className="text-[10px] text-slate-500">اسناد مالی</div>
                        <div className="font-black text-xs text-indigo-600 font-mono mt-0.5">{comp.stats.vouchersCount}</div>
                      </div>
                      <div className="bg-slate-50 dark:bg-slate-800/60 rounded-lg p-2">
                        <div className="text-[10px] text-slate-500">کارتن موجود</div>
                        <div className="font-black text-xs text-emerald-600 font-mono mt-0.5">{comp.stats.inStockCartonsCount}</div>
                      </div>
                      <div className="bg-slate-50 dark:bg-slate-800/60 rounded-lg p-2">
                        <div className="text-[10px] text-slate-500">خروج بدون فی</div>
                        <div className="font-black text-xs text-amber-600 font-mono mt-0.5">{comp.stats.pendingRemittancesCount}</div>
                      </div>
                    </div>
                  )}
                </div>

                <div className="mt-5 pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-indigo-600 dark:text-indigo-400 font-black text-xs">
                  <span className="flex items-center gap-1.5">
                    <Unlock size={14} className="text-emerald-600" />
                    <span>ورود به نرم‌افزار حسابداری این شرکت</span>
                  </span>
                  <ChevronLeft size={16} />
                </div>
              </div>
            ))}
          </div>
        )}

        {showNewCompanyModal && (
          <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4">
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 max-w-lg w-full p-6 space-y-4 shadow-2xl">
              <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
                <h3 className="font-black text-sm text-slate-900 dark:text-white flex items-center gap-2">
                  <Building2 size={18} className="text-indigo-600" />
                  <span>تعریف شرکت جدید با دیتابیس حسابداری و انبار مستقل</span>
                </h3>
                <button onClick={() => setShowNewCompanyModal(false)} className="text-slate-400 hover:text-slate-700 cursor-pointer">
                  <X size={18} />
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div className="sm:col-span-2">
                  <label className="font-bold text-slate-600 dark:text-slate-300 block mb-1">نام رسمی شرکت *</label>
                  <input
                    type="text"
                    value={newCompanyForm.name}
                    onChange={e => setNewCompanyForm({ ...newCompanyForm, name: e.target.value })}
                    placeholder="مثلاً: شرکت ریسندگی و نساجی پارس نخ"
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-bold"
                  />
                </div>
                <div>
                  <label className="font-bold text-slate-600 dark:text-slate-300 block mb-1">شناسه ملی</label>
                  <input
                    type="text"
                    value={newCompanyForm.nationalId}
                    onChange={e => setNewCompanyForm({ ...newCompanyForm, nationalId: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono"
                  />
                </div>
                <div>
                  <label className="font-bold text-slate-600 dark:text-slate-300 block mb-1">شماره ثبت</label>
                  <input
                    type="text"
                    value={newCompanyForm.registrationNumber}
                    onChange={e => setNewCompanyForm({ ...newCompanyForm, registrationNumber: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono"
                  />
                </div>
                <div>
                  <label className="font-bold text-slate-600 dark:text-slate-300 block mb-1">کد اقتصادی</label>
                  <input
                    type="text"
                    value={newCompanyForm.economicCode}
                    onChange={e => setNewCompanyForm({ ...newCompanyForm, economicCode: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono"
                  />
                </div>
                <div>
                  <label className="font-bold text-slate-600 dark:text-slate-300 block mb-1">سال مالی فعال</label>
                  <input
                    type="text"
                    value={newCompanyForm.activeFiscalYear}
                    onChange={e => setNewCompanyForm({ ...newCompanyForm, activeFiscalYear: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono font-bold"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="font-bold text-slate-600 dark:text-slate-300 block mb-1">نشانی دفتر مرکزی / کارخانه</label>
                  <input
                    type="text"
                    value={newCompanyForm.address}
                    onChange={e => setNewCompanyForm({ ...newCompanyForm, address: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
                <button
                  onClick={() => setShowNewCompanyModal(false)}
                  className="px-4 py-2 rounded-xl border border-slate-300 text-xs font-bold text-slate-600 cursor-pointer"
                >
                  انصراف
                </button>
                <button
                  onClick={handleCreateOrSaveCompany}
                  className="px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black cursor-pointer"
                >
                  ایجاد شرکت و راه‌اندازی دیتابیس مستقل
                </button>
              </div>
            </div>
          </div>
        )}
        </div>
      </div>
    );
  }

  // ============================================================================
  // STEP 2: FULL STANDALONE ENTERPRISE ERP WORKSPACE WITH DEDICATED RIGHT SIDEBAR
  // ============================================================================
  // Match ERP state by canonical ID or alias key so ID reconciliation never flashes an empty default state (0 از 0)
  const selectedCompanyCandidateKeys = getCandidateCacheKeys(selectedCompany.id, selectedCompany.name);
  const hasMatchingErpState = Boolean(
    erpState &&
      (erpState.companyId === selectedCompany.id || selectedCompanyCandidateKeys.includes(erpState.companyId))
  );
  const currentErpState: IndustrialErpState = hasMatchingErpState
    ? (erpState as IndustrialErpState)
    : createDefaultIndustrialErpState(selectedCompany.id, selectedCompany.name);
  const activeDomainKeyForRender = resolveErpDomainKey(activeSubView);
  const isActiveZoneLoaded = hasMatchingErpState && isZoneLoadedInState(erpState, activeDomainKeyForRender);

  const [showAllRibbonShortcuts, setShowAllRibbonShortcuts] = useState<boolean>(false);
  const [isErpSidebarCollapsed, setIsErpSidebarCollapsed] = useState<boolean>(false);

  const allQuickRibbonShortcuts: { id: ErpSubViewId; label: string; icon: any; color: string }[] = [
    { id: 'mst_persons', label: 'تعریف اشخاص و طرف‌حساب‌ها', icon: Users, color: 'text-emerald-700 bg-emerald-50 border-emerald-200' },
    { id: 'mst_banks', label: 'بانک‌ها، صندوق‌ها و تنخواه', icon: Landmark, color: 'text-sky-700 bg-sky-50 border-sky-200' },
    { id: 'prd_line_perf', label: 'عملکرد خط و باسکول (ورود به انبار تولید)', icon: Scale, color: 'text-orange-700 bg-orange-50 border-orange-200' },
    { id: 'wh_production_delivery', label: 'تحویل تولید به انبار مقصد', icon: Truck, color: 'text-teal-700 bg-teal-50 border-teal-200' },
    { id: 'wh_receipt_production', label: 'رسید دریافت از تولید', icon: CheckCircle2, color: 'text-emerald-700 bg-emerald-50 border-emerald-200' },
    { id: 'wh_sales_remittance', label: 'حواله فروش (قفل بارکد)', icon: Truck, color: 'text-blue-700 bg-blue-50 border-blue-200' },
    { id: 'wh_opening_balance', label: 'موجودی ابتدای دوره', icon: Plus, color: 'text-cyan-700 bg-cyan-50 border-cyan-200' },
    { id: 'wh_stock_adjustment', label: 'اصلاح دستی مانده انبار', icon: ArrowLeftRight, color: 'text-amber-700 bg-amber-50 border-amber-200' },
    { id: 'wh_kardex', label: 'کاردکس کالا (مانده وزن)', icon: Layers, color: 'text-indigo-700 bg-indigo-50 border-indigo-200' },
    { id: 'wh_inter_remittance', label: 'حواله بین‌انبار', icon: ArrowLeftRight, color: 'text-purple-700 bg-purple-50 border-purple-200' },
    { id: 'wh_inter_receipt', label: 'رسید حواله بین‌انبار', icon: CheckCircle2, color: 'text-indigo-600 bg-indigo-50 border-indigo-200' },
    { id: 'wh_tracking', label: 'رهگیری بارکد/ارجاع', icon: Layers, color: 'text-teal-700 bg-teal-50 border-teal-200' },
    { id: 'wh_warehouses', label: 'انبارها (ویرایش/حذف)', icon: Boxes, color: 'text-teal-600 bg-teal-50 border-teal-200' },
    { id: 'wh_stock_report', label: 'موجودی و نقطه سفارش', icon: Boxes, color: 'text-emerald-700 bg-emerald-50 border-emerald-200' },
    { id: 'wacc_pricing', label: 'حسابداری انبار (میانگین موزون)', icon: FileSpreadsheet, color: 'text-cyan-700 bg-cyan-50 border-cyan-200' },
    { id: 'fin_voucher_new', label: 'صدور سند دوبل / اتوماتیک', icon: FileSpreadsheet, color: 'text-emerald-700 bg-emerald-50 border-emerald-200' },
    { id: 'fin_chart', label: 'درختواره کدینگ حسابداری', icon: Layers, color: 'text-indigo-700 bg-indigo-50 border-indigo-200' },
    { id: 'fin_voucher_list', label: 'بایگانی اسناد حسابداری', icon: Archive, color: 'text-slate-700 bg-slate-100 border-slate-300' },
    { id: 'prd_hambaft', label: 'همبافت و رهگیری تولید', icon: Layers, color: 'text-indigo-700 bg-indigo-50 border-indigo-200' },
    { id: 'prd_archive', label: 'بایگانی تولید', icon: FolderKanban, color: 'text-amber-600 bg-amber-50 border-amber-200' },
    { id: 'wh_archive', label: 'بایگانی اسناد انبار', icon: FolderKanban, color: 'text-cyan-600 bg-cyan-50 border-cyan-200' }
  ];
  const quickRibbonShortcuts = allQuickRibbonShortcuts.filter(sc => canAccessSubView(sc.id));

  // Determine which isolated domain module handles the activeSubView
  const safeSubView = String(activeSubView || '');
  const isWarehouseDomain =
    safeSubView.startsWith('wh_') || safeSubView.startsWith('wacc_');
  const isCommercialDomain =
    safeSubView.startsWith('com_') || safeSubView.startsWith('ord_');
  const isProductionDomain = safeSubView.startsWith('prd_');
  const isTreasuryDomain = safeSubView.startsWith('trs_');
  const isFinanceDomain = safeSubView.startsWith('fin_');
  const isPayrollAssetsMasterDomain =
    safeSubView.startsWith('pay_') ||
    safeSubView.startsWith('ast_') ||
    safeSubView.startsWith('mst_');

  // Context-Aware Step-by-Step Workflow for the Active Section (Progressive Disclosure)
  const activeDomainWorkflow = React.useMemo(() => {
    if (safeSubView.startsWith('mst_')) {
      return {
        domainTitle: 'مسیر گام‌به‌گام اطلاعات پایه مشترک',
        steps: [
          { id: 'mst_persons' as ErpSubViewId, stepNum: 'گام ۱', title: 'تعریف اشخاص و طرف‌حساب‌ها', subtitle: 'مشتری، تامین‌کننده، تفصیلی شناور' },
          { id: 'mst_banks' as ErpSubViewId, stepNum: 'گام ۲', title: 'تعریف بانک، صندوق و تنخواه', subtitle: 'حساب‌های بانکی، شبا و POS' },
          { id: 'mst_companies' as ErpSubViewId, stepNum: 'گام ۳', title: 'شرکت‌ها و دوره مالی', subtitle: 'تنظیمات شرکت و سال مالی' },
          { id: 'mst_sayan_cutover' as ErpSubViewId, stepNum: 'گام ۴', title: 'مهاجرت و سینک از سایان', subtitle: 'انتقال مانده‌ها و بارکدها' }
        ]
      };
    }
    if (isProductionDomain) {
      return {
        domainTitle: 'مسیر گام‌به‌گام تولید و رهگیری همبافت',
        steps: [
          { id: 'prd_lines' as ErpSubViewId, stepNum: 'گام ۱', title: 'خطوط تولید و فرمول BOM', subtitle: 'تعریف خط، کالا و فرمول ساخت' },
          { id: 'prd_hambaft' as ErpSubViewId, stepNum: 'گام ۲', title: 'تعریف و رهگیری همبافت‌ها', subtitle: 'چیپس ← POY ← پلی‌استر ← کش' },
          { id: 'prd_line_perf' as ErpSubViewId, stepNum: 'گام ۳', title: 'توزین باسکول و بارکد پالت', subtitle: 'ثبت تولید با همبافت و چاپ لیبل' },
          { id: 'prd_archive' as ErpSubViewId, stepNum: 'گام ۴', title: 'بایگانی و گزارشات تولید', subtitle: 'مرور پالت‌ها و انحرافات' }
        ]
      };
    }
    if (isWarehouseDomain) {
      return {
        domainTitle: 'مسیر گام‌به‌گام انبارها و حسابداری انبار',
        steps: [
          { id: 'wh_production_delivery' as ErpSubViewId, stepNum: 'گام ۱', title: 'تحویل تولید به انبار', subtitle: 'خروج از سالن تولید' },
          { id: 'wh_receipt_production' as ErpSubViewId, stepNum: 'گام ۲', title: 'رسید قطعی انبار مقصد', subtitle: 'ورود بارکد به موجودی' },
          { id: 'wh_sales_remittance' as ErpSubViewId, stepNum: 'گام ۳', title: 'صدور حواله فروش (قفل بارکد)', subtitle: 'اسکن و خروج بار' },
          { id: 'wh_kardex' as ErpSubViewId, stepNum: 'گام ۴', title: 'کاردکس و قیمت‌گذاری انبار', subtitle: 'کنترل مانده وزنی و ریالی' }
        ]
      };
    }
    if (isCommercialDomain) {
      return {
        domainTitle: 'مسیر گام‌به‌گام بازرگانی، فروش و تدارکات',
        steps: [
          { id: 'com_tehran_pricing' as ErpSubViewId, stepNum: 'گام ۱', title: 'نرخ‌نامه و قیمت‌گذاری فروش', subtitle: 'اعلام نرخ روزانه دفتر تهران' },
          { id: 'ord_sales' as ErpSubViewId, stepNum: 'گام ۲', title: 'ثبت سفارش مشتری', subtitle: 'رزرو بار و پیش‌فاکتور' },
          { id: 'com_sales' as ErpSubViewId, stepNum: 'گام ۳', title: 'صدور فاکتور رسمی فروش', subtitle: 'تبدیل حواله انبار به فاکتور' },
          { id: 'com_purchases' as ErpSubViewId, stepNum: 'گام ۴', title: 'فاکتور خرید و برگشتی‌ها', subtitle: 'تدارکات مواد اولیه' }
        ]
      };
    }
    if (isTreasuryDomain) {
      return {
        domainTitle: 'مسیر گام‌به‌گام خزانه‌داری و چک صیادی',
        steps: [
          { id: 'trs_banks' as ErpSubViewId, stepNum: 'گام ۱', title: 'بانک‌ها، صندوق و تنخواه', subtitle: 'معرفی حساب‌ها و مانده' },
          { id: 'trs_chequebooks' as ErpSubViewId, stepNum: 'گام ۲', title: 'تعریف دسته‌چک صیادی', subtitle: 'ثبت برگه‌های چک شرکت' },
          { id: 'trs_vouchers' as ErpSubViewId, stepNum: 'گام ۳', title: 'اسناد دریافت و پرداخت', subtitle: 'حواله، چک و واریز' },
          { id: 'trs_reconciliation' as ErpSubViewId, stepNum: 'گام ۴', title: 'مغایرت‌گیری بانکی', subtitle: 'تطبیق صورتحساب بانک' }
        ]
      };
    }
    if (isPayrollAssetsMasterDomain) {
      return {
        domainTitle: 'مسیر گام‌به‌گام حقوق، دستمزد و اموال',
        steps: [
          { id: 'pay_employees' as ErpSubViewId, stepNum: 'گام ۱', title: 'پرونده پرسنل و احکام', subtitle: 'حقوق پایه و مزایا' },
          { id: 'pay_slips' as ErpSubViewId, stepNum: 'گام ۲', title: 'محاسبه فیش حقوق و بیمه', subtitle: 'فایل دیسکت بیمه و مالیات' },
          { id: 'ast_management' as ErpSubViewId, stepNum: 'گام ۳', title: 'اموال و دارایی‌های ثابت', subtitle: 'پلاک‌گذاری و استهلاک' },
          { id: 'mst_persons' as ErpSubViewId, stepNum: 'گام ۴', title: 'تفصیلی اشخاص و بانک‌ها', subtitle: 'اتصال به حسابداری مالی' }
        ]
      };
    }
    return {
      domainTitle: 'مسیر گام‌به‌گام حسابداری مالی و دفاتر قانونی',
      steps: [
        { id: 'fin_chart' as ErpSubViewId, stepNum: 'گام ۱', title: 'درختواره کدینگ ۴ سطحی', subtitle: 'گروه، کل، معین و تفصیلی' },
        { id: 'fin_voucher_new' as ErpSubViewId, stepNum: 'گام ۲', title: 'صدور سند حسابداری دوبل', subtitle: 'ثبت دستی یا اتوماتیک' },
        { id: 'fin_voucher_list' as ErpSubViewId, stepNum: 'گام ۳', title: 'بایگانی و قطعی‌سازی اسناد', subtitle: 'کنترل تراز و تایید سند' },
        { id: 'fin_trial_balance' as ErpSubViewId, stepNum: 'گام ۴', title: 'تراز آزمایشی و صورت‌های مالی', subtitle: 'تراز ۴/۶ ستونی و سود و زیان' }
      ]
    };
  }, [
    activeSubView,
    isCommercialDomain,
    isPayrollAssetsMasterDomain,
    isProductionDomain,
    isTreasuryDomain,
    isWarehouseDomain
  ]);

  const allowedWorkflowSteps = activeDomainWorkflow.steps.filter(st => canAccessSubView(st.id));
  const currentStepIdx = allowedWorkflowSteps.findIndex(st => st.id === activeSubView);

  return (
    <div
      data-erp-shell="true"
      className={`${
        isErpFullScreen
          ? 'fixed inset-0 z-50 bg-slate-100 dark:bg-slate-950 flex flex-col overflow-hidden'
          : 'flex-1 flex flex-col min-h-0 h-full bg-slate-100 dark:bg-slate-950 overflow-hidden'
      }`}
      dir="rtl"
    >
      {toastMsg && (
        <div
          className={`fixed top-4 left-1/2 -translate-x-1/2 z-[60] px-5 py-3 rounded-xl shadow-2xl font-bold text-xs flex items-center gap-2 ${
            toastMsg.type === 'success' ? 'bg-emerald-600 text-white' : 'bg-rose-600 text-white'
          }`}
        >
          {toastMsg.type === 'success' ? <CheckCircle2 size={16} /> : <AlertTriangle size={16} />}
          <span>{toastMsg.text}</span>
        </div>
      )}

      {/* TOP ERP SYSTEM TITLE BAR (UNIFIED COMPACT HEADER) */}
      <div data-erp-topbar="true" className="bg-slate-900 text-white px-2.5 sm:px-4 py-1.5 sm:py-2 flex flex-col md:flex-row md:items-center justify-between gap-1.5 border-b border-slate-800 shrink-0 relative">
        <div className="flex items-center justify-between gap-2 min-w-0">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            {/* Mobile / Tablet ERP Sidebar Drawer Trigger */}
            <button
              type="button"
              onClick={() => setShowMobileErpDrawer(true)}
              className="lg:hidden min-h-[38px] min-w-[38px] px-2.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white shadow-xs shrink-0 cursor-pointer flex items-center justify-center gap-1.5"
              title="باز کردن منوی ماژول‌های حسابداری صنعتی"
            >
              <Menu size={16} />
              <span className="text-[11px] font-black hidden xs:inline">منو</span>
            </button>

            <div className="w-7 h-7 rounded-lg bg-indigo-600 hidden sm:flex items-center justify-center font-black text-xs shrink-0">
              {selectedCompany.name.charAt(0)}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-col sm:flex-row sm:items-center gap-0.5 sm:gap-2 min-w-0">
                <span className="font-black text-xs sm:text-sm text-white truncate">{selectedCompany.name}</span>
                <div className="flex items-center gap-1.5 shrink-0">
                  <span className="text-[10px] sm:text-[11px] font-mono tabular-nums text-slate-300 shrink-0">
                    سال {currentErpState.activeFiscalYear || selectedCompany.activeFiscalYear || '1405'}
                  </span>
                  <button
                    type="button"
                    onClick={() => syncCompanyStateFromServer(selectedCompany.id, selectedCompany.name, { silent: false, force: true })}
                    className={`px-2 py-0.5 rounded-md text-[10px] font-bold border cursor-pointer transition-colors shrink-0 whitespace-nowrap ${
                      syncStatus === 'synced'
                        ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30 hover:bg-emerald-500/20'
                        : syncStatus === 'syncing'
                        ? 'bg-blue-500/20 text-blue-200 border-blue-400/30'
                        : syncStatus === 'pending'
                        ? 'bg-amber-500/20 text-amber-200 border-amber-400/40 hover:bg-amber-500/30'
                        : 'bg-rose-500/20 text-rose-200 border-rose-400/40 hover:bg-rose-500/30'
                    }`}
                    title={syncErrorMsg ? `خطا: ${syncErrorMsg} (برای تلاش مجدد کلیک کنید)` : 'برای همگام‌سازی فوری با سرور مرکزی کلیک کنید'}
                  >
                    {syncStatus === 'synced'
                      ? 'همگام'
                      : syncStatus === 'syncing'
                      ? 'در حال همگام‌سازی...'
                      : syncStatus === 'pending'
                      ? 'در صف ارسال ↻'
                      : 'آفلاین ↻'}
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Mobile Quick Actions Strip */}
          <div className="flex md:hidden items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => syncCompanyStateFromServer(selectedCompany.id, selectedCompany.name, { silent: false, force: true })}
              className="min-h-[38px] min-w-[38px] rounded-lg bg-emerald-600/25 text-emerald-100 border border-emerald-400/35 flex items-center justify-center cursor-pointer"
              title={syncStatus === 'syncing' ? 'لغو درخواست فعلی و شروع مجدد همگام‌سازی' : 'همگام‌سازی با سرور'}
            >
              <RefreshCw size={15} className={syncStatus === 'syncing' ? 'animate-spin' : ''} />
            </button>
            <button
              type="button"
              onClick={() => setShowMobileTopActions(prev => !prev)}
              className={`min-h-[38px] min-w-[38px] rounded-lg border flex items-center justify-center cursor-pointer transition-colors ${
                showMobileTopActions
                  ? 'bg-indigo-600 text-white border-indigo-400'
                  : 'bg-slate-800 text-slate-200 border-slate-700'
              }`}
              title="ابزارهای شرکت و بکاپ"
            >
              <MoreVertical size={15} />
            </button>
            <button
              type="button"
              onClick={() => setSelectedCompany(null)}
              className="min-h-[38px] min-w-[38px] rounded-lg bg-rose-600/20 text-rose-200 border border-rose-500/35 flex items-center justify-center cursor-pointer"
              title="تغییر شرکت"
            >
              <LogOut size={15} />
            </button>
          </div>
        </div>

        {/* Action Toolbar: Calm Sayan-style Primary Actions + Clean Tools Dropdown on Desktop, Touch Grid on Mobile/Android */}
        <div className={`${showMobileTopActions ? 'grid grid-cols-2 gap-1.5 pt-2 border-t border-slate-800' : 'hidden'} md:flex md:items-center md:gap-1.5 md:pt-0 md:border-t-0`}>
          <button
            onClick={() => syncCompanyStateFromServer(selectedCompany.id, selectedCompany.name, { silent: false, force: true })}
            className="min-h-[36px] md:min-h-[30px] px-2.5 py-1 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/35 text-emerald-200 border border-emerald-500/30 text-[11px] font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
            title={syncStatus === 'syncing' ? 'لغو درخواست فعلی و شروع مجدد همگام‌سازی' : 'دریافت آخرین داده‌ها از دیتابیس سرور مرکزی و ارسال تغییرات معوق'}
          >
            <RefreshCw size={13} className={syncStatus === 'syncing' ? 'animate-spin' : ''} />
            <span>همگام‌سازی</span>
          </button>

          {/* Desktop Dropdown for Secondary Admin / Sayan / Backup Tools (Keeps Top Bar Calm & Clean!) */}
          <div className="hidden md:block relative">
            <button
              type="button"
              onClick={() => setShowTopToolsDropdown(prev => !prev)}
              className={`min-h-[30px] px-2.5 py-1 rounded-lg border text-[11px] font-bold flex items-center gap-1.5 cursor-pointer transition-colors ${
                showTopToolsDropdown
                  ? 'bg-indigo-600 text-white border-indigo-400'
                  : 'bg-slate-800 hover:bg-slate-700 text-slate-200 border-slate-700'
              }`}
              title="ابزارهای سایان، بکاپ، منوی اصلی و مدیریت شرکت"
            >
              <SlidersHorizontal size={13} />
              <span>ابزارها و بکاپ</span>
              <ChevronDown size={12} className={`transition-transform ${showTopToolsDropdown ? 'rotate-180' : ''}`} />
            </button>
            {showTopToolsDropdown && (
              <>
                <div className="fixed inset-0 z-40" onClick={() => setShowTopToolsDropdown(false)} />
                <div className="absolute left-0 top-full mt-1.5 w-56 rounded-xl bg-slate-900 border border-slate-700 shadow-2xl py-1.5 z-50 text-xs">
                  {canSyncSayan && (
                    <>
                      <button
                        type="button"
                        onClick={() => { setShowTopToolsDropdown(false); openSubViewTab('mst_sayan_cutover'); }}
                        className="w-full px-3 py-2 text-right hover:bg-slate-800 text-teal-300 font-black flex items-center gap-2 cursor-pointer border-b border-slate-800"
                      >
                        <Layers size={13} />
                        <span>مرکز کانورت مرحله‌ای سایان (۶ بخش)</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => { setShowTopToolsDropdown(false); handleSyncSayanAccounting({ mode: 'full', resetBeforeSync: true, enableLiveSync: true }); }}
                        disabled={syncingSayanAccounting}
                        className="w-full px-3 py-2 text-right hover:bg-slate-800 text-indigo-300 font-bold flex items-center gap-2 cursor-pointer disabled:opacity-50"
                      >
                        <RefreshCw size={13} className={syncingSayanAccounting ? 'animate-spin' : ''} />
                        <span>کانورت کامل مالی و اسناد سایان (زنده)</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => { setShowTopToolsDropdown(false); handleSyncSayanProduction({ mode: 'full', enableLiveSync: true }); }}
                        disabled={syncingSayanProduction}
                        className="w-full px-3 py-2 text-right hover:bg-slate-800 text-orange-300 font-bold flex items-center gap-2 cursor-pointer disabled:opacity-50"
                      >
                        <RefreshCw size={13} className={syncingSayanProduction ? 'animate-spin' : ''} />
                        <span>کانورت کامل تولید از سایان (زنده)</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => { setShowTopToolsDropdown(false); handleSyncSayanWarehousesStock({ mode: 'full', enableLiveSync: true }); }}
                        disabled={syncingSayanWarehouses}
                        className="w-full px-3 py-2 text-right hover:bg-slate-800 text-teal-300 font-bold flex items-center gap-2 cursor-pointer disabled:opacity-50"
                      >
                        <RefreshCw size={13} className={syncingSayanWarehouses ? 'animate-spin' : ''} />
                        <span>کانورت کامل انبار و اسناد سایان (زنده)</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => { setShowTopToolsDropdown(false); handleSyncSayanBarcodes(); }}
                        disabled={syncingBarcodes}
                        className="w-full px-3 py-2 text-right hover:bg-slate-800 text-emerald-300 font-bold flex items-center gap-2 cursor-pointer disabled:opacity-50"
                      >
                        <RefreshCw size={13} className={syncingBarcodes ? 'animate-spin' : ''} />
                        <span>سینک بارکدها و موجودی سایان</span>
                      </button>
                    </>
                  )}
                  {canManageCompanyBackups && (
                    <button
                      type="button"
                      onClick={() => { setShowTopToolsDropdown(false); handleBackupToBot(); }}
                      disabled={backingUpToBot}
                      className="w-full px-3 py-2 text-right hover:bg-slate-800 text-indigo-300 font-bold flex items-center gap-2 cursor-pointer disabled:opacity-50"
                    >
                      <Bot size={13} className={backingUpToBot ? 'animate-spin' : ''} />
                      <span>ارسال بکاپ به ربات</span>
                    </button>
                  )}
                  {canManageCompanyBackups && (
                    <button
                      type="button"
                      onClick={() => { setShowTopToolsDropdown(false); openCompanyBackupModal(); }}
                      className="w-full px-3 py-2 text-right hover:bg-slate-800 text-slate-200 font-bold flex items-center gap-2 cursor-pointer"
                    >
                      <Archive size={13} className="text-emerald-400" />
                      <span>آرشیو و بازیابی بکاپ</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setShowTopToolsDropdown(false);
                      window.dispatchEvent(new CustomEvent('TOGGLE_ERP_SIDEBAR_SWAP', { detail: { swapped: false } }));
                      showToast('success', 'سایدبار اصلی برنامه نمایش داده شد.');
                    }}
                    className="w-full px-3 py-2 text-right hover:bg-slate-800 text-blue-300 font-bold flex items-center gap-2 cursor-pointer"
                  >
                    <ArrowLeftRight size={13} />
                    <span>بازگشت به منوی اصلی دلکام</span>
                  </button>
                  {isAdmin && (
                    <button
                      type="button"
                      onClick={() => { setShowTopToolsDropdown(false); void runErpPerfCheck(); }}
                      className="w-full px-3 py-2 text-right hover:bg-slate-800 text-cyan-300 font-bold flex items-center gap-2 cursor-pointer"
                    >
                      <Activity size={13} />
                      <span>تست سرعت حسابداری</span>
                    </button>
                  )}
                  {canManageCompanies && (
                    <div className="border-t border-slate-800 mt-1 pt-1">
                      <button
                        type="button"
                        onClick={() => { setShowTopToolsDropdown(false); setShowClearConfirmModal(true); }}
                        className="w-full px-3 py-2 text-right hover:bg-rose-950/50 text-amber-300 font-bold flex items-center gap-2 cursor-pointer"
                      >
                        <Trash2 size={13} />
                        <span>خام‌سازی داده‌های شرکت</span>
                      </button>
                    </div>
                  )}
                </div>
              </>
            )}
          </div>

          {/* Mobile/Android Touch Buttons inside Collapsible Top Drawer */}
          <button
            onClick={() => {
              window.dispatchEvent(new CustomEvent('TOGGLE_ERP_SIDEBAR_SWAP', { detail: { swapped: false } }));
              showToast('success', 'سایدبار اصلی برنامه نمایش داده شد.');
              setShowMobileTopActions(false);
            }}
            className="md:hidden min-h-[36px] px-2.5 py-1 rounded-lg bg-blue-600/20 text-blue-200 border border-blue-400/30 text-[11px] font-bold flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <ArrowLeftRight size={13} />
            <span>منوی اصلی</span>
          </button>

          {canSyncSayan && (
            <>
              <button
                onClick={() => { openSubViewTab('mst_sayan_cutover'); setShowMobileTopActions(false); }}
                className="md:hidden min-h-[44px] px-2.5 py-1 rounded-lg bg-teal-600/25 text-teal-200 border border-teal-400/40 text-[11px] font-black flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Layers size={13} />
                <span>کانورت مرحله‌ای (۶ بخش)</span>
              </button>
              <button
                onClick={() => { handleSyncSayanAccounting({ mode: 'full', resetBeforeSync: true, enableLiveSync: true }); setShowMobileTopActions(false); }}
                disabled={syncingSayanAccounting}
                className="md:hidden min-h-[44px] px-2.5 py-1 rounded-lg bg-indigo-600/20 text-indigo-200 border border-indigo-500/30 text-[11px] font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw size={13} className={syncingSayanAccounting ? 'animate-spin' : ''} />
                <span>کانورت مالی سایان</span>
              </button>
              <button
                onClick={() => { handleSyncSayanProduction({ mode: 'full', enableLiveSync: true }); setShowMobileTopActions(false); }}
                disabled={syncingSayanProduction}
                className="md:hidden min-h-[40px] px-2.5 py-1 rounded-lg bg-orange-600/20 text-orange-200 border border-orange-500/30 text-[11px] font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw size={13} className={syncingSayanProduction ? 'animate-spin' : ''} />
                <span>کانورت تولید سایان</span>
              </button>
              <button
                onClick={() => { handleSyncSayanWarehousesStock({ mode: 'full', enableLiveSync: true }); setShowMobileTopActions(false); }}
                disabled={syncingSayanWarehouses}
                className="md:hidden min-h-[44px] px-2.5 py-1 rounded-lg bg-teal-600/20 text-teal-200 border border-teal-500/30 text-[11px] font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw size={13} className={syncingSayanWarehouses ? 'animate-spin' : ''} />
                <span>انبار و اسناد زنده سایان</span>
              </button>
              <button
                onClick={() => { handleSyncSayanBarcodes(); setShowMobileTopActions(false); }}
                disabled={syncingBarcodes}
                className="md:hidden min-h-[40px] px-2.5 py-1 rounded-lg bg-emerald-600/20 text-emerald-300 border border-emerald-500/30 text-[11px] font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw size={13} className={syncingBarcodes ? 'animate-spin' : ''} />
                <span>سینک بارکد</span>
              </button>
            </>
          )}

          {canManageCompanyBackups && (
            <button
              onClick={() => { handleBackupToBot(); setShowMobileTopActions(false); }}
              disabled={backingUpToBot}
              className="md:hidden min-h-[36px] px-2.5 py-1 rounded-lg bg-indigo-600/20 text-indigo-200 border border-indigo-400/30 text-[11px] font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Bot size={13} className={backingUpToBot ? 'animate-spin' : ''} />
              <span>بکاپ به بات</span>
            </button>
          )}

          {canManageCompanyBackups && (
            <button
              onClick={() => { openCompanyBackupModal(); setShowMobileTopActions(false); }}
              className="md:hidden min-h-[36px] px-2.5 py-1 rounded-lg bg-slate-800 text-slate-200 border border-slate-700 text-[11px] font-bold flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Archive size={13} className="text-emerald-400" />
              <span>آرشیو بکاپ</span>
            </button>
          )}

          {canManageCompanies && (
            <button
              onClick={() => { setShowClearConfirmModal(true); setShowMobileTopActions(false); }}
              className="md:hidden min-h-[36px] px-2.5 py-1 rounded-lg bg-amber-500/10 text-amber-300 border border-amber-500/30 text-[11px] font-bold flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Trash2 size={13} />
              <span>خام‌سازی</span>
            </button>
          )}

          {isAdmin && (
            <button
              type="button"
              onClick={() => { setShowMobileTopActions(false); void runErpPerfCheck(); }}
              className="md:hidden min-h-[36px] px-2.5 py-1 rounded-lg bg-cyan-600/20 text-cyan-200 border border-cyan-500/30 text-[11px] font-bold flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Activity size={13} />
              <span>تست سرعت</span>
            </button>
          )}

          <button
            onClick={() => { setIsErpFullScreen(prev => !prev); setShowMobileTopActions(false); }}
            className="min-h-[36px] md:min-h-[30px] px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-[11px] font-bold flex items-center justify-center gap-1.5 cursor-pointer"
            title={isErpFullScreen ? 'خروج از تمام‌صفحه' : 'نمایش تمام‌صفحه مستقل'}
          >
            {isErpFullScreen ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
            <span>{isErpFullScreen ? 'خروج تمام‌صفحه' : 'تمام‌صفحه'}</span>
          </button>

          <button
            onClick={() => setSelectedCompany(null)}
            className="hidden md:flex min-h-[30px] px-2.5 py-1 rounded-lg bg-rose-600/15 hover:bg-rose-600/30 text-rose-300 border border-rose-500/30 text-[11px] font-bold items-center gap-1.5 cursor-pointer"
          >
            <LogOut size={13} />
            <span>تغییر شرکت</span>
          </button>
        </div>
      </div>

      {/* OPTIONAL EXPANDED WORKFLOW STEPPER & QUICK SHORTCUTS (Hidden by default to maximize workspace like Sayan!) */}
      {(showWorkflowRibbon || showAllRibbonShortcuts) && (
        <div data-erp-ribbon="true" className="bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-3 py-2 shrink-0 space-y-2">
          {showWorkflowRibbon && allowedWorkflowSteps.length > 0 && (
            <div className="flex items-center justify-between gap-2 overflow-x-auto no-scrollbar">
              <div className="flex items-center gap-1.5">
                {allowedWorkflowSteps.map((st, idx) => {
                  const isAct = activeSubView === st.id;
                  const isPast = currentStepIdx > idx;
                  return (
                    <React.Fragment key={st.id}>
                      <button
                        type="button"
                        onClick={() => openSubViewTab(st.id)}
                        className={`px-2.5 py-1 rounded-lg border text-right transition flex items-center gap-1.5 shrink-0 cursor-pointer ${
                          isAct
                            ? 'bg-indigo-600 text-white border-indigo-500'
                            : isPast
                            ? 'bg-emerald-500/10 text-emerald-800 dark:text-emerald-300 border-emerald-500/30 hover:bg-emerald-500/20'
                            : 'bg-slate-50 dark:bg-slate-800/80 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        <span className="text-[10px] font-black opacity-80">{st.stepNum}</span>
                        <span className="text-[11px] font-black whitespace-nowrap">{st.title}</span>
                      </button>
                      {idx < allowedWorkflowSteps.length - 1 && (
                        <ChevronLeft size={12} className="text-slate-400 shrink-0" />
                      )}
                    </React.Fragment>
                  );
                })}
              </div>
              <button
                type="button"
                onClick={() => setShowWorkflowRibbon(false)}
                className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 cursor-pointer shrink-0"
                title="بستن راهنمای گام‌به‌گام"
              >
                <X size={13} />
              </button>
            </div>
          )}

          {showAllRibbonShortcuts && (
            <div className="flex items-center gap-1.5 flex-wrap max-h-40 overflow-y-auto">
              {quickRibbonShortcuts.map(sc => {
                const Icon = sc.icon;
                const isActive = activeSubView === sc.id;
                return (
                  <button
                    key={sc.id}
                    onClick={() => {
                      openSubViewTab(sc.id);
                      setShowAllRibbonShortcuts(false);
                    }}
                    className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold flex items-center gap-1.5 shrink-0 transition cursor-pointer ${
                      isActive
                        ? 'bg-slate-900 text-white border-slate-900 dark:bg-indigo-600 dark:border-indigo-500'
                        : `${sc.color} dark:bg-slate-800 dark:text-slate-200 dark:border-slate-700 hover:opacity-90`
                    }`}
                  >
                    <Icon size={13} />
                    <span>{sc.label}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* MOBILE & ANDROID SLIDE-OVER ERP DRAWER */}
      {showMobileErpDrawer && (
        <div
          className="fixed inset-0 z-[120] lg:hidden flex bg-black/60 backdrop-blur-xs"
          dir="rtl"
          onClick={() => setShowMobileErpDrawer(false)}
        >
          <aside
            data-erp-sidebar="true"
            className="w-[84vw] max-w-[320px] h-full bg-slate-100 dark:bg-slate-900 border-l border-slate-300 dark:border-slate-700 shadow-2xl flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div data-erp-sidebar-header="true" className="p-3.5 bg-slate-900 text-white border-b border-slate-800 flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2">
                <div className="w-7 h-7 rounded-lg bg-indigo-600 flex items-center justify-center font-black text-xs">
                  {selectedCompany.name.charAt(0)}
                </div>
                <div>
                  <div className="font-black text-xs">منوی جامع سیستم‌های ERP</div>
                  <div className="text-[10px] text-slate-400 truncate max-w-[175px]">{selectedCompany.name}</div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowMobileErpDrawer(false)}
                className="p-1.5 rounded-lg bg-slate-800 text-slate-300 hover:text-white cursor-pointer"
                title="بستن منو"
              >
                <X size={16} />
              </button>
            </div>

            <div className="p-2 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 shrink-0">
              <div className="relative">
                <Search size={13} className="absolute right-2.5 top-2.5 text-slate-400" />
                <input
                  type="text"
                  value={sidebarSearch}
                  onChange={e => setSidebarSearch(e.target.value)}
                  placeholder="جستجو در منو (کاردکس، بارکد، سند...)"
                  className="w-full pr-8 pl-6 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-bold"
                />
                {sidebarSearch && (
                  <button
                    type="button"
                    onClick={() => setSidebarSearch('')}
                    className="absolute left-2 top-2 text-slate-400 hover:text-slate-600 cursor-pointer"
                  >
                    <X size={13} />
                  </button>
                )}
              </div>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-slate-200 dark:divide-slate-800 pb-28">
              {visibleSidebarTree.map(cat => {
                const CatIcon = cat.icon;
                const q = sidebarSearch.trim().toLowerCase();
                const filteredGroups = q
                  ? cat.groups
                      .map(grp => ({
                        ...grp,
                        items: grp.items.filter(sub => sub.label.toLowerCase().includes(q) || grp.groupTitle.toLowerCase().includes(q) || cat.title.toLowerCase().includes(q))
                      }))
                      .filter(grp => grp.items.length > 0)
                  : cat.groups;
                if (q && filteredGroups.length === 0) return null;
                const isExpanded = Boolean(q) || expandedCategory === cat.id;
                return (
                  <div key={cat.id} data-erp-sidebar-cat="true" className="bg-white dark:bg-slate-900">
                    <button
                      type="button"
                      onClick={() => setExpandedCategory(prev => (prev === cat.id ? null : cat.id))}
                      className={`w-full px-3.5 py-2.5 flex items-center justify-between text-right font-black text-xs transition cursor-pointer ${
                        isExpanded
                          ? 'bg-slate-100 dark:bg-slate-800/80 text-slate-900 dark:text-white border-r-[3px] border-indigo-600'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-800/50 text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      <div className="flex items-center gap-2.5">
                        <CatIcon size={15} className={cat.color} />
                        <span>{cat.title}</span>
                      </div>
                      <ChevronDown
                        size={14}
                        className={`transition-transform duration-150 ${isExpanded ? 'rotate-180 text-indigo-600' : 'text-slate-400'}`}
                      />
                    </button>

                    {isExpanded && (
                      <div data-erp-sidebar-body="true" className="bg-slate-50/70 dark:bg-slate-950/60 pb-1.5">
                        {filteredGroups.map((grp, gIdx) => (
                          <div key={gIdx}>
                            <div data-erp-sidebar-group="true" className="px-3.5 pt-2 pb-1 text-[10px] font-black text-slate-500 dark:text-slate-400">
                              {grp.groupTitle}
                            </div>
                            <div className="space-y-1 px-2">
                              {grp.items.map(sub => {
                                const isSubActive = activeSubView === sub.id;
                                return (
                                  <button
                                    key={sub.id}
                                    type="button"
                                    onClick={() => {
                                      openSubViewTab(sub.id);
                                      setShowMobileErpDrawer(false);
                                    }}
                                    className={`w-full min-h-[44px] px-3 py-2.5 rounded-xl text-right text-xs flex items-center justify-between transition cursor-pointer ${
                                      isSubActive
                                        ? 'bg-indigo-600 text-white font-black'
                                        : 'text-slate-700 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 font-bold'
                                    }`}
                                  >
                                    <span className="truncate">{sub.label}</span>
                                    <ChevronLeft size={14} className={isSubActive ? 'text-white' : 'text-slate-400'} />
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </aside>
        </div>
      )}

      {/* MAIN BODY: RIGHT-HAND DEDICATED ERP SIDEBAR (Desktop) + LEFT WORKSPACE */}
      <div className="flex-1 flex flex-col lg:flex-row overflow-hidden min-h-0">
        {/* DEDICATED STANDALONE ERP RIGHT SIDEBAR (Desktop lg+, Sayan-style Clean Tree + Instant Search) */}
        {!isErpSidebarCollapsed && (
        <aside data-erp-sidebar="true" className="hidden lg:flex lg:w-64 xl:w-72 bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 flex-col shrink-0 overflow-hidden">
          <div data-erp-sidebar-header="true" className="p-2 bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 space-y-1.5 shrink-0">
            <div className="flex items-center justify-between px-1 text-[11px] font-black text-slate-700 dark:text-slate-200">
              <span>سیستم‌های ERP</span>
              <button
                onClick={() => setIsErpSidebarCollapsed(true)}
                className="text-[10px] text-slate-500 hover:text-slate-800 dark:hover:text-white font-bold cursor-pointer"
                title="جمع‌کردن منوی راست"
              >
                بستن ✕
              </button>
            </div>
            <div className="relative">
              <Search size={13} className="absolute right-2.5 top-2 text-slate-400" />
              <input
                type="text"
                value={sidebarSearch}
                onChange={e => setSidebarSearch(e.target.value)}
                placeholder="جستجو در منو (کاردکس، بارکد، سند...)"
                className="w-full pr-7 pl-6 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-[11px] font-bold focus:outline-none focus:border-indigo-500"
              />
              {sidebarSearch && (
                <button
                  type="button"
                  onClick={() => setSidebarSearch('')}
                  className="absolute left-2 top-2 text-slate-400 hover:text-slate-600 cursor-pointer"
                >
                  <X size={12} />
                </button>
              )}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-slate-200/80 dark:divide-slate-800 custom-scrollbar">
            {visibleSidebarTree.map(cat => {
              const CatIcon = cat.icon;
              const q = sidebarSearch.trim().toLowerCase();
              const filteredGroups = q
                ? cat.groups
                    .map(grp => ({
                      ...grp,
                      items: grp.items.filter(sub => sub.label.toLowerCase().includes(q) || grp.groupTitle.toLowerCase().includes(q) || cat.title.toLowerCase().includes(q))
                    }))
                    .filter(grp => grp.items.length > 0)
                : cat.groups;
              if (q && filteredGroups.length === 0) return null;
              const isExpanded = Boolean(q) || expandedCategory === cat.id;
              return (
                <div key={cat.id} data-erp-sidebar-cat="true" className="bg-white dark:bg-slate-900">
                  <button
                    onClick={() => setExpandedCategory(prev => (prev === cat.id ? null : cat.id))}
                    className={`w-full px-3 py-2 flex items-center justify-between text-right font-black text-xs transition cursor-pointer ${
                      isExpanded
                        ? 'bg-slate-100/90 dark:bg-slate-800/80 text-slate-900 dark:text-white border-r-[3px] border-indigo-600'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/50 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <CatIcon size={15} className={cat.color} />
                      <span>{cat.title}</span>
                    </div>
                    <ChevronDown
                      size={13}
                      className={`transition-transform duration-150 ${isExpanded ? 'rotate-180 text-indigo-600' : 'text-slate-400'}`}
                    />
                  </button>

                  {isExpanded && (
                    <div data-erp-sidebar-body="true" className="bg-slate-50/60 dark:bg-slate-950/60 pb-1.5">
                      {filteredGroups.map((grp, gIdx) => (
                        <div key={gIdx}>
                          <div data-erp-sidebar-group="true" className="px-3 pt-2 pb-0.5 text-[10px] font-black text-slate-500 dark:text-slate-400">
                            {grp.groupTitle}
                          </div>
                          <div className="space-y-0.5 px-1.5">
                            {grp.items.map(sub => {
                              const isSubActive = activeSubView === sub.id;
                              return (
                                <button
                                  key={sub.id}
                                  onClick={() => openSubViewTab(sub.id)}
                                  className={`w-full px-2.5 py-1.5 rounded-md text-right text-[11px] flex items-center justify-between transition cursor-pointer ${
                                    isSubActive
                                      ? 'bg-indigo-600 text-white font-black'
                                      : 'text-slate-700 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 font-bold'
                                  }`}
                                >
                                  <span className="truncate">{sub.label}</span>
                                  <ChevronLeft size={11} className={isSubActive ? 'text-white' : 'text-slate-400'} />
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </aside>
        )}

        {/* LEFT WORKSPACE AREA (UNIFIED SAYAN-STYLE MDI TABS + VIEWPORT CONTROLS + ISOLATED ACTIVE MODULE VIEW) */}
        <main data-erp-main="true" className="flex-1 flex flex-col overflow-hidden bg-slate-50 dark:bg-slate-950 min-h-0">
          {/* UNIFIED MDI OPEN TABS & COMPACT WORKSPACE CONTROLS BAR */}
          <div data-erp-tabs="true" className="bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-2 flex items-center justify-between gap-1.5 sm:gap-2 shrink-0">
            <div className="flex-1 flex items-center gap-0.5 overflow-x-auto no-scrollbar py-1 min-w-0">
              {isErpSidebarCollapsed && (
                <button
                  type="button"
                  onClick={() => setIsErpSidebarCollapsed(false)}
                  className="hidden lg:flex px-2 py-1 ml-1 rounded-md bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 text-[11px] font-black items-center gap-1 cursor-pointer shrink-0"
                  title="نمایش منوی سیستم‌ها"
                >
                  <Menu size={12} />
                  <span>منو</span>
                </button>
              )}
              {openTabs.map(tabId => {
                const isTabActive = activeSubView === tabId;
                return (
                  <div
                    key={tabId}
                    onClick={() => React.startTransition(() => setActiveSubView(tabId))}
                    className={`min-h-[34px] px-2.5 py-1.5 rounded-t-md text-[11px] font-bold flex items-center gap-1.5 cursor-pointer border-b-2 transition shrink-0 max-w-[60vw] sm:max-w-none ${
                      isTabActive
                        ? 'bg-slate-50 dark:bg-slate-800 text-indigo-700 dark:text-indigo-300 border-indigo-600 font-black'
                        : 'bg-transparent text-slate-600 dark:text-slate-400 border-transparent hover:bg-slate-100 dark:hover:bg-slate-800/60'
                    }`}
                  >
                    <span className="truncate">{SUBVIEW_TITLES[tabId] || tabId}</span>
                    {openTabs.length > 1 && (
                      <button
                        onClick={e => closeSubViewTab(tabId, e)}
                        className="p-0.5 rounded hover:bg-rose-100 dark:hover:bg-rose-900/50 hover:text-rose-600 cursor-pointer shrink-0"
                      >
                        <X size={11} />
                      </button>
                    )}
                  </div>
                );
              })}
              {openTabs.length > 2 && (
                <button
                  type="button"
                  onClick={() => setOpenTabs([activeSubView])}
                  className="px-2 py-1 mr-1 rounded text-[10px] font-bold text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer shrink-0 whitespace-nowrap"
                  title="بستن سایر پنجره‌های باز"
                >
                  بستن بقیه
                </button>
              )}
            </div>

            <div className="flex items-center gap-1 shrink-0 py-1">
              <button
                type="button"
                onClick={() => setShowWorkflowRibbon(prev => !prev)}
                className={`min-h-[34px] px-2 sm:px-2.5 py-1 rounded-md border text-[10px] font-bold cursor-pointer transition whitespace-nowrap ${
                  showWorkflowRibbon
                    ? 'bg-indigo-600 text-white border-indigo-500'
                    : 'bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100'
                }`}
                title="نمایش یا مخفی کردن راهنمای گام‌به‌گام"
              >
                <span className="sm:hidden">مسیر</span>
                <span className="hidden sm:inline">مسیر کار</span>
              </button>
              <button
                type="button"
                onClick={() => setShowAllRibbonShortcuts(prev => !prev)}
                className={`min-h-[34px] px-2 sm:px-2.5 py-1 rounded-md border text-[10px] font-bold flex items-center gap-1 cursor-pointer transition whitespace-nowrap ${
                  showAllRibbonShortcuts
                    ? 'bg-indigo-600 text-white border-indigo-500'
                    : 'bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100'
                }`}
                title="میانبرهای سریع"
              >
                <Layers size={11} className="shrink-0" />
                <span className="sm:hidden">میانبر</span>
                <span className="hidden sm:inline">میانبرها</span>
              </button>
            </div>
          </div>

          {/* Compact Sync Error Banner (calm amber when cached data is already usable; rose when no data loaded) */}
          {syncErrorMsg && syncStatus === 'offline' && (
            <div
              className={`border-b px-3 py-2 flex items-center justify-between gap-2 text-xs shrink-0 ${
                hasMatchingErpState && hasRealCachedRevision(currentErpState)
                  ? 'bg-amber-50 dark:bg-amber-950/50 border-amber-200 dark:border-amber-900 text-amber-900 dark:text-amber-100'
                  : 'bg-rose-50 dark:bg-rose-950/60 border-rose-200 dark:border-rose-900 text-rose-800 dark:text-rose-200'
              }`}
            >
              <div className="flex items-center gap-2 min-w-0 font-bold">
                <AlertTriangle
                  size={14}
                  className={`shrink-0 ${
                    hasMatchingErpState && hasRealCachedRevision(currentErpState)
                      ? 'text-amber-600 dark:text-amber-400'
                      : 'text-rose-600 dark:text-rose-400'
                  }`}
                />
                <span className="truncate">
                  {hasMatchingErpState && hasRealCachedRevision(currentErpState)
                    ? 'ارتباط لحظه‌ای با سرور برقرار نشد؛ آخرین اطلاعات ذخیره‌شده نمایش داده می‌شود.'
                    : `خطای همگام‌سازی: ${syncErrorMsg}`}
                </span>
              </div>
              <button
                type="button"
                onClick={() => syncCompanyStateFromServer(selectedCompany.id, selectedCompany.name, { silent: false, force: true })}
                className={`min-h-[32px] px-3 rounded-lg text-white font-black text-[11px] shrink-0 flex items-center gap-1 cursor-pointer ${
                  hasMatchingErpState && hasRealCachedRevision(currentErpState)
                    ? 'bg-amber-600 hover:bg-amber-700'
                    : 'bg-rose-600 hover:bg-rose-700'
                }`}
              >
                <RefreshCw size={12} />
                <span>تلاش مجدد</span>
              </button>
            </div>
          )}

          {/* ACTIVE SUBVIEW CONTENT CONTAINER (ISOLATED DOMAIN COMPONENTS) */}
          <div className="flex-1 min-h-0 overflow-hidden flex flex-col">
            {isHydratingCompanyState || (!hasMatchingErpState && syncStatus === 'syncing') ? (
              <div className="flex-1 flex flex-col items-center justify-center p-6 sm:p-8 text-center bg-slate-50/80 dark:bg-slate-950/80">
                <div className="max-w-md w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-sm space-y-4">
                  <div className="w-12 h-12 rounded-2xl bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200 dark:border-indigo-800 flex items-center justify-center mx-auto">
                    <RefreshCw size={22} className="text-indigo-600 dark:text-indigo-400 animate-spin" />
                  </div>
                  <div className="space-y-1.5">
                    <div className="font-black text-sm text-slate-800 dark:text-white">
                      در حال بارگذاری اطلاعات شرکت «{selectedCompany.name}» از دیتابیس مرکزی...
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                      اطلاعات شرکت شما کاملاً امن و محفوظ است؛ پس از دریافت اولیه، هر بخش در حافظه سریع دستگاه ذخیره می‌شود تا مراجعات بعدی آنی باز شود.
                    </p>
                  </div>
                  <div className="h-1.5 w-full bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                    <div className="h-full w-2/3 bg-indigo-600 rounded-full animate-pulse" />
                  </div>
                  {loadingElapsedSec >= 4 && (
                    <div className="pt-1 space-y-2.5">
                      <div className="text-[11px] font-bold text-amber-600 dark:text-amber-400">
                        زمان سپری‌شده: {loadingElapsedSec} ثانیه (حداکثر انتظار ۲۸ ثانیه)
                      </div>
                      <div className="flex flex-wrap items-center justify-center gap-2">
                        <button
                          type="button"
                          onClick={() => syncCompanyStateFromServer(selectedCompany.id, selectedCompany.name, { silent: false, force: true })}
                          className="min-h-[38px] px-3.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <RefreshCw size={13} />
                          <span>شروع مجدد</span>
                        </button>
                        {isAdmin && (
                          <button
                            type="button"
                            onClick={() => void runErpPerfCheck()}
                            className="min-h-[38px] px-3.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 border border-slate-300 dark:border-slate-700 font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer"
                          >
                            <Activity size={13} />
                            <span>تست سرعت</span>
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            ) : !hasMatchingErpState && !hasRealCachedRevision(currentErpState) && (syncStatus === 'offline' || Boolean(syncErrorMsg)) ? (
              <div className="flex-1 flex flex-col items-center justify-center p-6 sm:p-8 text-center bg-slate-50 dark:bg-slate-950">
                <div className="max-w-md w-full bg-white dark:bg-slate-900 border border-rose-200 dark:border-rose-900 rounded-2xl p-6 shadow-sm space-y-4">
                  <div className="w-12 h-12 rounded-2xl bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 flex items-center justify-center mx-auto">
                    <AlertTriangle size={24} className="text-rose-600 dark:text-rose-400" />
                  </div>
                  <div className="space-y-1.5">
                    <div className="font-black text-sm text-slate-800 dark:text-white">
                      عدم دریافت اطلاعات شرکت «{selectedCompany.name}» از سرور مرکزی
                    </div>
                    <p className="text-xs text-rose-600 dark:text-rose-300 font-bold leading-relaxed">
                      {syncErrorMsg || 'ارتباط با دیتابیس مرکزی برقرار نشد.'}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      اطلاعات واقعی شما در سرور محفوظ است و صفر نشده است. لطفاً پس از اطمینان از اتصال، تلاش مجدد بزنید.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => syncCompanyStateFromServer(selectedCompany.id, selectedCompany.name, { silent: false, force: true })}
                      className="min-h-[42px] px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-black text-xs inline-flex items-center gap-2 cursor-pointer shadow-sm"
                    >
                      <RefreshCw size={15} />
                      <span>تلاش مجدد همگام‌سازی</span>
                    </button>
                    {isAdmin && (
                      <button
                        type="button"
                        onClick={() => void runErpPerfCheck()}
                        className="min-h-[42px] px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 border border-slate-300 dark:border-slate-700 font-black text-xs inline-flex items-center gap-2 cursor-pointer"
                      >
                        <Activity size={15} />
                        <span>تست سرعت و گزارش</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ) : !firstAllowedSubView || !canAccessSubView(activeSubView) ? (
              <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
                <AlertTriangle size={36} className="text-amber-500 mb-3" />
                <div className="font-black text-sm text-slate-800 dark:text-white mb-1">
                  عدم دسترسی به زیربخش‌های حسابداری صنعتی
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md">
                  هیچ زیرمجموعه‌ای از حسابداری صنعتی برای نقش یا حساب کاربری شما فعال نشده است. لطفاً از مدیر سیستم بخواهید در بخش «تنظیمات دسترسی‌ها» مجوزهای مربوطه را فعال نماید.
                </p>
              </div>
            ) : hasMatchingErpState && !isActiveZoneLoaded ? (
              <div className="flex-1 flex items-center justify-center p-6 sm:p-8 bg-slate-50 dark:bg-slate-950">
                <div className="max-w-md w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 text-center shadow-sm space-y-3">
                  {syncStatus === 'offline' ? (
                    <>
                      <div className="w-11 h-11 rounded-xl bg-rose-50 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400 flex items-center justify-center mx-auto">
                        <AlertTriangle size={20} />
                      </div>
                      <div className="font-black text-sm text-slate-800 dark:text-white">
                        خطا در دریافت اطلاعات «{SUBVIEW_TITLES[activeSubView] || 'این بخش'}»
                      </div>
                      <p className="text-xs text-rose-600 dark:text-rose-300">
                        {syncErrorMsg || 'ارتباط با سرور مرکزی قطع یا کند بود.'}
                      </p>
                      <button
                        type="button"
                        onClick={() => syncCompanyStateFromServer(selectedCompany.id, selectedCompany.name, { silent: false, force: true, zone: activeDomainKeyForRender })}
                        className="min-h-[40px] px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-black text-xs inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <RefreshCw size={14} />
                        <span>تلاش مجدد</span>
                      </button>
                    </>
                  ) : (
                    <>
                      <div className="w-11 h-11 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center mx-auto">
                        <RefreshCw size={20} className="animate-spin" />
                      </div>
                      <div className="font-black text-sm text-slate-800 dark:text-white">
                        در حال دریافت سریع اطلاعات «{SUBVIEW_TITLES[activeSubView] || 'این بخش'}»...
                      </div>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        اطلاعات این بخش به‌صورت هوشمند از سرور مرکزی در حال بارگذاری است و بلافاصله نمایش داده می‌شود.
                      </p>
                    </>
                  )}
                </div>
              </div>
            ) : (
              <>
                {(mountedDomains.warehouse || isWarehouseDomain) && (
                  <ErpDomainKeepAlivePane isActive={isWarehouseDomain}>
                    <ErpDomainErrorBoundary moduleTitle="انبارداری، حواله‌ها و رهگیری کارتن">
                      <React.Suspense fallback={<ErpDomainLoadingFallback title="انبارداری و کاردکس" />}>
                        <WarehouseModuleView
                          activeSubView={activeSubView}
                          selectedCompany={selectedCompany}
                          erpState={currentErpState}
                          setErpState={setErpState}
                          persistErpState={persistErpState}
                          currentUser={currentUser}
                          showToast={showToast}
                          openSubViewTab={openSubViewTab}
                          onOpenDocumentWindow={openDocumentWindow}
                          onSyncSayanWarehousesStock={handleSyncSayanWarehousesStock}
                          onToggleSayanWarehouseLive={handleToggleSayanWarehouseLive}
                          syncingSayanWarehouses={syncingSayanWarehouses}
                          togglingSayanWarehouseLive={togglingSayanWarehouseLive}
                          canSyncSayan={canSyncSayan}
                          requestedKardexHambaft={requestedKardexHambaft}
                        />
                      </React.Suspense>
                    </ErpDomainErrorBoundary>
                  </ErpDomainKeepAlivePane>
                )}

                {(mountedDomains.commercial || isCommercialDomain) && (
                  <ErpDomainKeepAlivePane isActive={isCommercialDomain}>
                    <ErpDomainErrorBoundary moduleTitle="بازرگانی، خرید و فروش و دفتر تهران">
                      <React.Suspense fallback={<ErpDomainLoadingFallback title="بازرگانی و فروش" />}>
                        <CommercialTradeModuleView
                          activeSubView={activeSubView}
                          selectedCompany={selectedCompany}
                          erpState={currentErpState}
                          setErpState={setErpState}
                          persistErpState={persistErpState}
                          currentUser={currentUser}
                          showToast={showToast}
                          onOpenDocumentWindow={openDocumentWindow}
                          canCreateSalesFromRemittance={canCreateSalesFromRemittance}
                          canViewFinancialAmounts={canViewFinancialAmounts}
                        />
                      </React.Suspense>
                    </ErpDomainErrorBoundary>
                  </ErpDomainKeepAlivePane>
                )}

                {(mountedDomains.production || isProductionDomain) && (
                  <ErpDomainKeepAlivePane isActive={isProductionDomain}>
                    <ErpDomainErrorBoundary moduleTitle="عملکرد خط تولید، توزین باسکول و فرمول ساخت (BOM)">
                      <React.Suspense fallback={<ErpDomainLoadingFallback title="تولید و کالاها" />}>
                        <ProductionBomModuleView
                          activeSubView={activeSubView}
                          selectedCompany={selectedCompany}
                          erpState={currentErpState}
                          setErpState={setErpState}
                          persistErpState={persistErpState}
                          currentUser={currentUser}
                          showToast={showToast}
                          openSubViewTab={openSubViewTab}
                          onOpenDocumentWindow={openDocumentWindow}
                          onSyncSayanProduction={handleSyncSayanProduction}
                          onToggleSayanProductionLive={handleToggleSayanProductionLive}
                          syncingSayanProduction={syncingSayanProduction}
                          togglingSayanProductionLive={togglingSayanProductionLive}
                          canSyncSayan={canSyncSayan}
                          isSyncing={syncStatus === 'syncing'}
                          syncError={syncErrorMsg}
                          onRetrySync={() => syncCompanyStateFromServer(selectedCompany.id, selectedCompany.name, { silent: false, force: true, zone: 'production' })}
                          onOpenKardexForHambaft={handleOpenKardexForHambaft}
                        />
                      </React.Suspense>
                    </ErpDomainErrorBoundary>
                  </ErpDomainKeepAlivePane>
                )}

                {(mountedDomains.treasury || isTreasuryDomain) && (
                  <ErpDomainKeepAlivePane isActive={isTreasuryDomain}>
                    <ErpDomainErrorBoundary moduleTitle="خزانه‌داری، بانک و عملیات چک">
                      <React.Suspense fallback={<ErpDomainLoadingFallback title="خزانه‌داری و چک" />}>
                        <TreasuryBankingModuleView
                          activeSubView={activeSubView}
                          selectedCompany={selectedCompany}
                          erpState={currentErpState}
                          persistErpState={persistErpState}
                          currentUser={currentUser}
                          openSubViewTab={openSubViewTab}
                          onOpenDocumentWindow={openDocumentWindow}
                        />
                      </React.Suspense>
                    </ErpDomainErrorBoundary>
                  </ErpDomainKeepAlivePane>
                )}

                {(mountedDomains.finance || isFinanceDomain) && (
                  <ErpDomainKeepAlivePane isActive={isFinanceDomain}>
                    <ErpDomainErrorBoundary moduleTitle="مالی و حسابداری">
                      <React.Suspense fallback={<ErpDomainLoadingFallback title="مالی و حسابداری" />}>
                        <FinancialAccountingModuleView
                          activeSubView={activeSubView}
                          selectedCompany={selectedCompany}
                          erpState={currentErpState}
                          persistErpState={persistErpState}
                          currentUser={currentUser}
                          showToast={showToast}
                          openSubViewTab={openSubViewTab}
                          onOpenDocumentWindow={openDocumentWindow}
                          canAccessSubView={canAccessSubView}
                          cutoffDateInput={cutoffDateInput}
                          setCutoffDateInput={setCutoffDateInput}
                          importingTrialBalance={importingTrialBalance}
                          handleImportSayanTrialBalance={handleImportSayanTrialBalance}
                          handleToggleCutoverStage={handleToggleCutoverStage}
                          onSyncSayanAccounting={handleSyncSayanAccounting}
                          onToggleSayanAccountingLive={handleToggleSayanAccountingLive}
                          syncingSayanAccounting={syncingSayanAccounting}
                          togglingSayanAccountingLive={togglingSayanAccountingLive}
                          canSyncSayan={canSyncSayan}
                        />
                      </React.Suspense>
                    </ErpDomainErrorBoundary>
                  </ErpDomainKeepAlivePane>
                )}

                {(mountedDomains.payroll_master || isPayrollAssetsMasterDomain) && (
                  <ErpDomainKeepAlivePane isActive={isPayrollAssetsMasterDomain}>
                    <ErpDomainErrorBoundary moduleTitle="حقوق و دستمزد، دارایی ثابت و اطلاعات پایه">
                      <React.Suspense fallback={<ErpDomainLoadingFallback title="حقوق، اموال و اطلاعات پایه" />}>
                        <PayrollAssetsMasterModuleView
                          activeSubView={activeSubView}
                          selectedCompany={selectedCompany}
                          companies={companies}
                          setSelectedCompany={setSelectedCompany}
                          erpState={currentErpState}
                          persistErpState={persistErpState}
                          currentUser={currentUser}
                          cutoffDateInput={cutoffDateInput}
                          setCutoffDateInput={setCutoffDateInput}
                          importingTrialBalance={importingTrialBalance}
                          handleImportSayanTrialBalance={handleImportSayanTrialBalance}
                          handleToggleCutoverStage={handleToggleCutoverStage}
                          openSubViewTab={openSubViewTab}
                          onOpenDocumentWindow={openDocumentWindow}
                          onForceReloadFromServer={forceReloadActiveCompanyFromServer}
                          onApplyAuthoritativeSyncState={applyAuthoritativeSyncState}
                          onRawEmptyResetCompany={handleClearCompanyData}
                          showToast={showToast as any}
                        />
                      </React.Suspense>
                    </ErpDomainErrorBoundary>
                  </ErpDomainKeepAlivePane>
                )}
              </>
            )}
          </div>

          {/* BOTTOM STATUS BAR (DESKTOP ONLY — PREVENTS COLLISION WITH MOBILE BOTTOM DOCK) */}
          <div data-erp-tabs="true" className="hidden lg:flex bg-slate-100 dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 px-4 py-1.5 items-center justify-between gap-2 text-[11px] text-slate-600 dark:text-slate-400 shrink-0">
            <div className="flex items-center gap-3 flex-wrap">
              <span className="font-black text-slate-900 dark:text-white">
                {selectedCompany.name} (دیتابیس مرکزی مستقل)
              </span>
              <span>|</span>
              <span>سال مالی فعال: {currentErpState.activeFiscalYear || '1405'}</span>
              <span>|</span>
              <span>بخش فعال: {SUBVIEW_TITLES[activeSubView]}</span>
              {lastSyncedAt && (
                <>
                  <span>|</span>
                  <span className="font-mono">
                    آخرین همگام‌سازی: {new Date(lastSyncedAt).toLocaleTimeString('fa-IR')} (v{currentErpState._revision || 1})
                  </span>
                </>
              )}
            </div>
            <div className="font-mono">
              امروز: {getTodayJalali()} | کاربر: {currentUser.fullName}
            </div>
          </div>
        </main>
      </div>

      {/* MODAL: CLEAR COMPANY DEMO/SAMPLE DATA (RAW INITIALIZATION) */}
      {showClearConfirmModal && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 max-w-lg w-full p-6 shadow-2xl space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-12 h-12 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-amber-500 shrink-0">
                <Trash2 size={24} />
              </div>
              <div className="flex-1">
                <h3 className="font-black text-sm text-slate-800 dark:text-slate-100">
                  خام‌سازی داده‌های شرکت «{selectedCompany.name}»
                </h3>
                <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                  آیا اطمینان دارید که می‌خواهید کل داده‌های این شرکت (حتی سرفصل‌های حسابداری پیش‌فرض، انبارها، کالاها و گروه‌ها) ۱۰۰٪ خام و خالی شود؟
                </p>
              </div>
            </div>

            <div className="bg-emerald-50 dark:bg-emerald-950/30 p-3.5 rounded-2xl border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-800 dark:text-emerald-300 space-y-1">
              <div className="font-black flex items-center gap-1.5">
                <CheckCircle2 size={15} />
                تضمین بکاپ خودکار و سلامت سایر بخش‌های دلکام:
              </div>
              <p className="text-[11px] leading-relaxed">
                ابتدا یک بکاپ ایمنی خودکار گرفته می‌شود؛ سپس <strong>فقط اقلام، گروه‌ها، خطوط، انبارها، فرمول‌ها، اسناد و سرفصل‌های همین شرکت</strong> ۱۰۰٪ خالی و سینک‌های خودکار سایان متوقف می‌گردد تا آماده کانورت مرحله‌ای شوید. دیتابیس اصلی دلکام دست‌نخورده می‌ماند.
              </p>
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
              <button
                onClick={() => setShowClearConfirmModal(false)}
                disabled={clearingData}
                className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-600 dark:text-slate-400 hover:bg-slate-100 cursor-pointer"
              >
                انصراف
              </button>
              <button
                onClick={handleClearCompanyData}
                disabled={clearingData}
                className="px-5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-black flex items-center gap-2 cursor-pointer shadow-sm disabled:opacity-50"
              >
                <Trash2 size={14} className={clearingData ? 'animate-spin' : ''} />
                <span>{clearingData ? 'در حال پاکسازی...' : 'بله، داده‌های این شرکت خام شود'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: PER-COMPANY ISOLATED BACKUP & RESTORE CENTER */}
      {showCompanyBackupModal && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4">
          <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 max-w-2xl w-full max-h-[90vh] flex flex-col shadow-2xl overflow-hidden">
            {/* Header */}
            <div className="p-4 sm:p-5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0 bg-slate-50 dark:bg-slate-950/60">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-11 h-11 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center text-emerald-600 dark:text-emerald-400 shrink-0">
                  <Archive size={22} />
                </div>
                <div className="min-w-0">
                  <h3 className="font-black text-sm text-slate-900 dark:text-white truncate">
                    مرکز بکاپ و بازیابی اختصاصی «{selectedCompany.name}»
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                    بکاپ و بازیابی مجزا با فشرده‌سازی ستونی ۳۰ ساله (حجم تضمینی زیر ۱۰ مگابایت)
                  </p>
                </div>
              </div>
              <button
                onClick={() => setShowCompanyBackupModal(false)}
                className="p-2 rounded-xl text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-800 cursor-pointer shrink-0"
              >
                <X size={18} />
              </button>
            </div>

            {/* Body */}
            <div className="p-4 sm:p-5 overflow-y-auto space-y-5 flex-1">
              {backupModalStatus && (
                <div
                  className={`p-3 rounded-2xl border text-xs font-bold flex items-start gap-2 ${
                    backupModalStatus.type === 'success'
                      ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
                      : backupModalStatus.type === 'error'
                      ? 'bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200'
                      : 'bg-blue-50 dark:bg-blue-950/30 border-blue-200 dark:border-blue-800 text-blue-800 dark:text-blue-200'
                  }`}
                >
                  {backupModalStatus.type === 'success' ? (
                    <CheckCircle2 size={16} className="shrink-0 mt-0.5" />
                  ) : backupModalStatus.type === 'error' ? (
                    <AlertTriangle size={16} className="shrink-0 mt-0.5" />
                  ) : (
                    <RefreshCw size={16} className="shrink-0 mt-0.5 animate-spin" />
                  )}
                  <span className="flex-1 leading-relaxed">{backupModalStatus.text}</span>
                </div>
              )}

              {/* Quick Export / Snapshot Actions */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  onClick={handleCreateIsolatedSnapshot}
                  disabled={creatingCompanyBackup}
                  className="min-h-[44px] px-4 py-3 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 transition-colors"
                >
                  <History size={16} className={creatingCompanyBackup ? 'animate-spin' : ''} />
                  <span>{creatingCompanyBackup ? 'در حال ایجاد نسخه فشرده...' : 'ثبت نسخه بکاپ آنی روی سرور'}</span>
                </button>

                <button
                  onClick={handleBackupToBot}
                  disabled={backingUpToBot}
                  className="min-h-[44px] px-4 py-3 rounded-2xl bg-indigo-600 hover:bg-indigo-700 text-white font-black text-xs flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 transition-colors"
                >
                  <Bot size={16} className={backingUpToBot ? 'animate-spin' : ''} />
                  <span>{backingUpToBot ? 'در حال ارسال...' : 'ارسال بکاپ فشرده این شرکت به بات'}</span>
                </button>

                <button
                  onClick={() => handleDownloadBackup('zip')}
                  className="min-h-[44px] px-4 py-2.5 rounded-2xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 border border-slate-200 dark:border-slate-700 font-bold text-xs flex items-center justify-center gap-2 cursor-pointer transition-colors"
                >
                  <FileArchive size={15} className="text-indigo-600 dark:text-indigo-400" />
                  <span>دانلود بکاپ کامل فوق‌فشرده (ZIP زیر ۱۰ مگابایت)</span>
                </button>

                <button
                  onClick={() => handleDownloadBackup('sql')}
                  className="min-h-[44px] px-4 py-2.5 rounded-2xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 border border-slate-200 dark:border-slate-700 font-bold text-xs flex items-center justify-center gap-2 cursor-pointer transition-colors"
                >
                  <Download size={15} className="text-blue-600 dark:text-blue-400" />
                  <span>دانلود اسکریپت PostgreSQL (.SQL)</span>
                </button>

                <button
                  onClick={() => handleDownloadBackup('json')}
                  className="sm:col-span-2 min-h-[40px] px-4 py-2 rounded-2xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 border border-slate-200 dark:border-slate-700 font-bold text-xs flex items-center justify-center gap-2 cursor-pointer transition-colors"
                >
                  <Download size={15} className="text-emerald-600 dark:text-emerald-400" />
                  <span>دانلود مستقیم فایل پرتابل (JSON)</span>
                </button>
              </div>

              {/* Upload Backup File For This Company Only */}
              <div className="bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <div className="font-black text-xs text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                      <Upload size={14} className="text-indigo-600" />
                      <span>بازیابی از فایل بکاپ اختصاصی شرکت</span>
                    </div>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      فرمت‌های مجاز: <span className="font-mono">.zip</span>، <span className="font-mono">.dlk</span>، <span className="font-mono">.sql</span>، <span className="font-mono">.json.gz</span> یا <span className="font-mono">.json</span> (پیش از بازیابی، بکاپ ایمنی خودکار گرفته می‌شود)
                    </p>
                  </div>
                  <label className="px-3.5 py-2 rounded-xl bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-950/60 dark:hover:bg-indigo-900/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 font-black text-xs flex items-center justify-center gap-1.5 cursor-pointer shrink-0">
                    <Upload size={14} />
                    <span>انتخاب فایل بکاپ</span>
                    <input
                      type="file"
                      accept=".sql,.json,.gz,.zip,.dlk,application/sql,application/json,application/zip,application/gzip,application/octet-stream"
                      onChange={handleUploadBackupFileSelect}
                      className="hidden"
                    />
                  </label>
                </div>

                {pendingUploadBackup && (
                  <div className="bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 rounded-xl p-3 space-y-2.5">
                    <div className="text-xs font-bold text-amber-900 dark:text-amber-200">
                      فایل آماده بازیابی روی شرکت «{selectedCompany.name}»: <span className="font-mono">{pendingUploadBackup.fileName}</span>
                    </div>
                    <label className="flex items-center gap-2 text-[11px] text-amber-800 dark:text-amber-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={pendingUploadBackup.allowCrossCompany}
                        onChange={e =>
                          setPendingUploadBackup(prev => (prev ? { ...prev, allowCrossCompany: e.target.checked } : null))
                        }
                        className="rounded"
                      />
                      <span>در صورتی که فایل متعلق به شرکت دیگری است اجازه انتقال به این شرکت داده شود</span>
                    </label>
                    <div className="flex items-center justify-end gap-2">
                      <button
                        onClick={() => setPendingUploadBackup(null)}
                        disabled={restoringCompanyBackup}
                        className="px-3 py-1.5 rounded-lg border border-amber-300 text-xs font-bold text-amber-800 dark:text-amber-200 cursor-pointer"
                      >
                        انصراف
                      </button>
                      <button
                        onClick={handleConfirmUploadedBackupRestore}
                        disabled={restoringCompanyBackup}
                        className="px-4 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-black flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        <RotateCcw size={13} className={restoringCompanyBackup ? 'animate-spin' : ''} />
                        <span>{restoringCompanyBackup ? 'در حال بازیابی...' : 'تایید و بازیابی فایل'}</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Saved Per-Company Snapshots Archive */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <h4 className="font-black text-xs text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                    <ShieldCheck size={15} className="text-emerald-600" />
                    <span>آرشیو بکاپ‌های خودکار و دستی این شرکت ({companyBackupsList.length})</span>
                  </h4>
                  <button
                    onClick={() => loadCompanyBackupsList(selectedCompany.id)}
                    disabled={loadingCompanyBackups}
                    className="text-[11px] font-bold text-indigo-600 dark:text-indigo-400 hover:underline flex items-center gap-1 cursor-pointer"
                  >
                    <RefreshCw size={12} className={loadingCompanyBackups ? 'animate-spin' : ''} />
                    <span>بروزرسانی لیست</span>
                  </button>
                </div>

                {loadingCompanyBackups && companyBackupsList.length === 0 ? (
                  <div className="text-center py-8 text-xs text-slate-400 font-bold">در حال دریافت آرشیو بکاپ‌های شرکت...</div>
                ) : companyBackupsList.length === 0 ? (
                  <div className="text-center py-8 rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 text-xs text-slate-500 font-bold">
                    هنوز نسخه پشتیبانی در آرشیو اختصاصی این شرکت ذخیره نشده است. با دکمه بالا می‌توانید اولین بکاپ فشرده را ایجاد کنید.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {companyBackupsList.map(bkp => {
                      const kindLabel =
                        bkp.backupKind === 'auto'
                          ? 'خودکار'
                          : bkp.backupKind === 'pre_restore'
                          ? 'ایمنی پیش از بازیابی'
                          : bkp.backupKind === 'pre_clear'
                          ? 'ایمنی پیش از خام‌سازی'
                          : bkp.backupKind === 'bot'
                          ? 'ارسال به بات'
                          : 'دستی';
                      const sizeLabel = bkp.compressedSizeBytes >= 1024 * 1024
                        ? `${(bkp.compressedSizeBytes / (1024 * 1024)).toFixed(2)} MB`
                        : `${(bkp.compressedSizeBytes / 1024).toFixed(1)} KB`;
                      const isConfirming = confirmRestoreFileName === bkp.fileName;

                      return (
                        <div
                          key={bkp.fileName}
                          className="p-3 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 flex flex-col gap-2"
                        >
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                            <div className="min-w-0 space-y-1">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 text-[10px] font-black">
                                  {kindLabel}
                                </span>
                                <span className="font-mono text-[11px] font-bold text-slate-800 dark:text-slate-200 truncate">
                                  {bkp.fileName}
                                </span>
                              </div>
                              <div className="text-[10px] text-slate-500 flex items-center gap-3 flex-wrap font-mono">
                                <span>{bkp.createdDateJalali || new Date(bkp.createdAtMs).toLocaleString('fa-IR')}</span>
                                <span>حجم فشرده: {sizeLabel}</span>
                                {bkp.recordCounts && (
                                  <span>
                                    کارتن: {bkp.recordCounts.cartonLabels ?? 0} | اسناد: {bkp.recordCounts.vouchers ?? 0} | کالا: {bkp.recordCounts.items ?? 0}
                                  </span>
                                )}
                              </div>
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                onClick={() => handleDownloadBackup(bkp.format === 'zip' ? 'zip' : bkp.format === 'dlk' ? 'dlk' : 'gz', bkp.fileName)}
                                className="px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                              >
                                <Download size={13} />
                                <span>دانلود</span>
                              </button>
                              {!bkp.fileName.endsWith('.zip') && (
                                <button
                                  onClick={() => setConfirmRestoreFileName(isConfirming ? null : bkp.fileName)}
                                  className="px-2.5 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800 text-[11px] font-black flex items-center gap-1 cursor-pointer"
                                >
                                  <RotateCcw size={13} />
                                  <span>بازیابی</span>
                                </button>
                              )}
                            </div>
                          </div>

                          {isConfirming && (
                            <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-amber-50/70 dark:bg-amber-950/20 p-2.5 rounded-xl">
                              <span className="text-[11px] font-bold text-amber-900 dark:text-amber-200">
                                داده‌های فعلی شرکت «{selectedCompany.name}» با این نسخه جایگزین شود؟ (نسخه فعلی پیش از بازیابی ذخیره می‌شود)
                              </span>
                              <div className="flex items-center gap-1.5 shrink-0 self-end sm:self-auto">
                                <button
                                  onClick={() => setConfirmRestoreFileName(null)}
                                  disabled={restoringCompanyBackup}
                                  className="px-2.5 py-1 rounded-lg border border-slate-300 text-[11px] font-bold text-slate-600 cursor-pointer"
                                >
                                  لغو
                                </button>
                                <button
                                  onClick={() => handleRestoreFromSnapshotFile(bkp.fileName)}
                                  disabled={restoringCompanyBackup}
                                  className="px-3 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-black cursor-pointer disabled:opacity-50"
                                >
                                  {restoringCompanyBackup ? 'در حال بازیابی...' : 'تایید نهایی بازیابی'}
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
      {showPerfCheckModal && (
        <div
          className="fixed inset-0 z-[120] bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4"
          dir="rtl"
          onClick={() => !perfCheckRunning && setShowPerfCheckModal(false)}
        >
          <div
            className="w-full max-w-2xl max-h-[88vh] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl shadow-2xl flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 bg-slate-900 text-white">
              <div className="flex items-center gap-2 min-w-0">
                <Activity size={17} className="text-cyan-400 shrink-0" />
                <div className="min-w-0">
                  <div className="font-black text-xs sm:text-sm truncate">گزارش تست سرعت حسابداری صنعتی</div>
                  <div className="text-[10px] text-slate-300 truncate">فقط زمان‌بندی و حجم پاسخ؛ بدون اطلاعات تجاری یا رمز عبور</div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowPerfCheckModal(false)}
                className="w-8 h-8 rounded-lg hover:bg-slate-800 flex items-center justify-center cursor-pointer shrink-0"
                title="بستن"
              >
                <X size={16} />
              </button>
            </div>

            <div className="p-4 overflow-y-auto space-y-3 text-xs flex-1">
              {perfCheckRunning ? (
                <div className="py-10 flex flex-col items-center justify-center gap-3 text-slate-600 dark:text-slate-300">
                  <RefreshCw size={24} className="animate-spin text-indigo-600" />
                  <div className="font-bold">در حال اندازه‌گیری سرعت سرور و دیتابیس با توکن نشست فعلی...</div>
                </div>
              ) : perfCheckError ? (
                <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200 space-y-1">
                  <div className="font-black">خطا در اجرای تست سرعت</div>
                  <div className="font-bold text-[11px]">{perfCheckError}</div>
                </div>
              ) : perfCheckResult ? (
                <>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700">
                      <div className="text-[10px] text-slate-500 dark:text-slate-400">زمان رفت‌وبرگشت کلاینت</div>
                      <div className="font-black text-sm text-indigo-600 dark:text-indigo-300 mt-0.5">{perfCheckResult.clientRoundTripMs} ms</div>
                    </div>
                    <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700">
                      <div className="text-[10px] text-slate-500 dark:text-slate-400">زمان کل تست سرور</div>
                      <div className="font-black text-sm text-slate-800 dark:text-white mt-0.5">{perfCheckResult.server?.totalBenchMs ?? '-'} ms</div>
                    </div>
                    <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700">
                      <div className="text-[10px] text-slate-500 dark:text-slate-400">نسخه شرکت (rev)</div>
                      <div className="font-black text-sm text-emerald-600 dark:text-emerald-400 mt-0.5">v{perfCheckResult.server?.revision ?? '-'}</div>
                    </div>
                    <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700">
                      <div className="text-[10px] text-slate-500 dark:text-slate-400">وضعیت دیتابیس</div>
                      <div className="font-black text-sm text-slate-800 dark:text-white mt-0.5">
                        {perfCheckResult.server?.pgHealth?.connected
                          ? 'سالم'
                          : perfCheckResult.server?.pgHealth?.configured === false
                            ? 'حالت فایل'
                            : 'دارای خطا'}
                      </div>
                    </div>
                  </div>

                  {Array.isArray(perfCheckResult.server?.zones) && perfCheckResult.server.zones.length > 0 && (
                    <div className="overflow-x-auto border border-slate-200 dark:border-slate-700 rounded-xl">
                      <table className="w-full text-[11px] text-right">
                        <thead className="bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-bold">
                          <tr>
                            <th className="px-2.5 py-2">بخش</th>
                            <th className="px-2.5 py-2">کش</th>
                            <th className="px-2.5 py-2">زمان (ms)</th>
                            <th className="px-2.5 py-2">حجم gzip</th>
                            <th className="px-2.5 py-2">حجم خام</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                          {perfCheckResult.server.zones.map((z: any) => (
                            <tr key={String(z.zone)} className="text-slate-800 dark:text-slate-200">
                              <td className="px-2.5 py-1.5 font-mono font-bold">{z.zone}</td>
                              <td className="px-2.5 py-1.5">{z.cacheHit ? 'HIT' : 'MISS'}</td>
                              <td className="px-2.5 py-1.5 font-bold">{z.fetchMs ?? '-'}</td>
                              <td className="px-2.5 py-1.5 font-mono">{typeof z.gzipBytes === 'number' ? `${Math.round(z.gzipBytes / 1024)} KB` : '-'}</td>
                              <td className="px-2.5 py-1.5 font-mono">{typeof z.jsonBytes === 'number' ? `${(z.jsonBytes / 1024 / 1024).toFixed(2)} MB` : '-'}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  <div className="space-y-1">
                    <div className="text-[11px] font-bold text-slate-600 dark:text-slate-300">گزارش کامل (برای ارسال جهت بررسی):</div>
                    <textarea
                      readOnly
                      dir="ltr"
                      value={JSON.stringify(perfCheckResult, null, 2)}
                      className="w-full h-44 rounded-xl bg-slate-950 text-emerald-300 font-mono text-[10px] p-2.5 border border-slate-700 resize-none"
                    />
                  </div>
                </>
              ) : null}
            </div>

            <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/80 flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => void runErpPerfCheck()}
                disabled={perfCheckRunning}
                className="min-h-[38px] px-3.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw size={13} className={perfCheckRunning ? 'animate-spin' : ''} />
                <span>اجرای مجدد</span>
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleCopyPerfReport()}
                  disabled={perfCheckRunning || (!perfCheckResult && !perfCheckError)}
                  className="min-h-[38px] px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {perfCheckCopied ? <Check size={13} /> : <Copy size={13} />}
                  <span>{perfCheckCopied ? 'کپی شد' : 'کپی گزارش'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowPerfCheckModal(false)}
                  className="min-h-[38px] px-3.5 rounded-xl bg-slate-200 hover:bg-slate-300 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 font-bold text-xs cursor-pointer"
                >
                  بستن
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      {/* STACKABLE FLOATING DOCUMENT WINDOWS + BOTTOM MINIMIZED DOCK + MOBILE TOUCH SHEETS */}
      <ErpFloatingWindowManager
        windows={floatingWindows}
        onFocusWindow={focusFloatingWindow}
        onMinimizeWindow={minimizeFloatingWindow}
        onToggleMaximizeWindow={toggleMaximizeFloatingWindow}
        onRestoreWindow={restoreFloatingWindow}
        onMoveWindow={moveFloatingWindow}
        onCloseWindow={closeFloatingWindow}
        erpState={currentErpState}
        currentUser={currentUser}
        canEditSyncedDocuments={canEditSyncedDocuments}
        canViewFinancialAmounts={canViewFinancialAmounts}
        persistErpState={persistErpState}
        showToast={showToast}
      />
    </div>
  );
};

export default IndustrialAccountingErpModule;
