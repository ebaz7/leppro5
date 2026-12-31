import type {
  ErpWarehouse,
  ErpItem,
  ErpBom,
  ErpBomComponent,
  ErpBomConsumptionBasis,
  ErpCartonLabel,
  ErpProductionVoucher,
  ErpWarehouseDocument,
  ErpWarehouseDocType,
  ErpVoucher,
  ErpVoucherLine,
  ErpTradeDoc
} from './types';
import { matchesSearchQuery, normalizeFaSearch } from './erpCodeUtils';

/**
 * Guards against corrupted Sayan unit costs on both ends:
 * - Upper bound: legacy STR_TBL_011 imports where Field_007 (total line amount in Rials,
 *   e.g. 27,318,901,889 Rials for a 10-ton batch) was mistakenly stored as a per-kg unit cost.
 * - Lower bound: stale/symbolic PRC_TBL_008 or divided-down values (e.g. 13 or 20 Rials/kg)
 *   that are physically impossible for textile yarns, rubber, packaging, or chemicals in Rials.
 */
export function isLikelyCorruptedSayanUnitCost(
  rate: number,
  item?: Pick<ErpItem, 'code' | 'category' | 'sayanOrigin'> | null
): boolean {
  const numericRate = Number(rate || 0);
  if (!Number.isFinite(numericRate) || numericRate <= 0) return false;
  if (numericRate >= 200_000_000) return true;
  const code = String(item?.code || '').trim();
  const cat = String(item?.category || '').trim();
  const isTextileOrIndustrialMaterial =
    Boolean(item?.sayanOrigin) ||
    cat === 'RAW_MATERIAL' ||
    cat === 'FINISHED_YARN' ||
    cat === 'PACKAGING' ||
    cat === 'CHEMICAL' ||
    cat === 'SEMI_FINISHED' ||
    /^(01|02|04|15|16)/.test(code);
  if (!isTextileOrIndustrialMaterial) return false;
  return numericRate > 50_000_000 || numericRate < 1_000;
}

export function resolveSafeLineUnitCostRials(params: {
  rawUnitCost?: number;
  rawTotalCost?: number;
  netKg: number;
  fallbackItemUnitCost?: number;
  item?: Pick<ErpItem, 'code' | 'category' | 'sayanOrigin'> | null;
}): number {
  const netKg = Number(params.netKg || 0);
  const rawUnit = Number(params.rawUnitCost || 0);
  const rawTotal = Number(params.rawTotalCost || 0);
  const fallback = Number(params.fallbackItemUnitCost || 0);
  const item = params.item;

  // Legacy Sayan bug: total line value (Field_007) copied verbatim into both unitCostRials and totalCostRials
  if (
    rawTotal > 0 &&
    netKg > 1.05 &&
    rawUnit > 0 &&
    Math.abs(rawUnit - rawTotal) <= Math.max(1, rawTotal * 0.0001)
  ) {
    const derived = Math.round(rawTotal / netKg);
    if (derived > 0 && !isLikelyCorruptedSayanUnitCost(derived, item)) {
      return derived;
    }
    // If rawTotal was actually a valid per-kg rate accidentally copied into totalCostRials, keep rawUnit
    if (rawUnit > 0 && !isLikelyCorruptedSayanUnitCost(rawUnit, item)) {
      return Math.round(rawUnit);
    }
  }

  if (rawUnit > 0 && !isLikelyCorruptedSayanUnitCost(rawUnit, item)) {
    return Math.round(rawUnit);
  }

  if (rawTotal > 0 && netKg > 0) {
    const derived = Math.round(rawTotal / netKg);
    if (derived > 0 && !isLikelyCorruptedSayanUnitCost(derived, item)) {
      return derived;
    }
  }

  if (fallback > 0 && !isLikelyCorruptedSayanUnitCost(fallback, item)) {
    return Math.round(fallback);
  }

  return 0;
}

export const PRODUCTION_FLOOR_WAREHOUSE_ID = 'wh_production';
export const PRODUCTION_FLOOR_WAREHOUSE_CODE = 'WH-PRD';
export const PRODUCTION_FLOOR_WAREHOUSE_NAME = 'انبار تولید (پای خط)';

export function ensureProductionFloorWarehouse(
  warehouses: ErpWarehouse[] = [],
  operatorName = 'سرپرست تولید'
): { warehouses: ErpWarehouse[]; productionWarehouse: ErpWarehouse } {
  const existing = warehouses.find(
    w =>
      w.id === PRODUCTION_FLOOR_WAREHOUSE_ID ||
      w.isProductionFloor === true ||
      w.type === 'PRODUCTION_FLOOR' ||
      w.code === PRODUCTION_FLOOR_WAREHOUSE_CODE
  );
  if (existing) {
    const normalized: ErpWarehouse = {
      ...existing,
      type: existing.type || 'PRODUCTION_FLOOR',
      isProductionFloor: true
    };
    const nextList = warehouses.map(w => (w.id === existing.id ? normalized : w));
    return { warehouses: nextList, productionWarehouse: normalized };
  }

  const created: ErpWarehouse = {
    id: PRODUCTION_FLOOR_WAREHOUSE_ID,
    code: PRODUCTION_FLOOR_WAREHOUSE_CODE,
    name: PRODUCTION_FLOOR_WAREHOUSE_NAME,
    type: 'PRODUCTION_FLOOR',
    location: 'سالن خطوط تولید',
    managerName: operatorName || 'سرپرست تولید',
    isProductionFloor: true,
    minStockKg: 0,
    assignedGroupIds: []
  };
  return { warehouses: [created, ...warehouses], productionWarehouse: created };
}

export function getWarehouseTypeLabel(type?: ErpWarehouse['type']): string {
  switch (type) {
    case 'PRODUCTION_FLOOR':
      return 'انبار تولید (پای خط)';
    case 'FINISHED_YARN':
      return 'انبار محصول نهایی';
    case 'RAW_MATERIAL':
      return 'انبار مواد اولیه';
    case 'PACKAGING':
      return 'انبار ملزومات و بسته‌بندی';
    case 'WASTE':
      return 'انبار ضایعات و درجه ۳';
    default:
      return 'انبار عمومی / مرکزی';
  }
}

export function getDocTypePersianLabel(type: ErpWarehouseDocType): string {
  switch (type) {
    case 'OPENING_BALANCE':
      return 'سند موجودی ابتدای دوره';
    case 'PRODUCTION_DELIVERY':
      return 'حواله تحویل از خط تولید به انبار';
    case 'RECEIPT_PRODUCTION':
      return 'رسید دریافت کالا از تولید';
    case 'RECEIPT_PURCHASE':
      return 'رسید خرید و ورود مواد/کالا';
    case 'ISSUE_PRODUCTION':
      return 'حواله مصرف و تحویل به خط تولید';
    case 'SALES_REMITTANCE':
      return 'حواله فروش کارخانه (خروج بدون فی)';
    case 'INTER_WH_TRANSFER':
      return 'حواله بین انبار (انتقال)';
    case 'INTER_WH_RECEIPT':
      return 'رسید حواله بین انبار (تایید ورود)';
    case 'SALES_RETURN':
      return 'رسید مرجوعی از فروش';
    case 'STOCK_ADJUSTMENT_IN':
      return 'سند اصلاحی افزایش موجودی انبار';
    case 'STOCK_ADJUSTMENT_OUT':
      return 'سند اصلاحی کاهش موجودی انبار';
    default:
      return String(type);
  }
}

export function canDeleteWarehouse(
  warehouseId: string,
  cartonLabels: ErpCartonLabel[] = [],
  warehouseDocuments: ErpWarehouseDocument[] = []
): { allowed: boolean; reason?: string; activeCartonCount: number; pendingDocsCount: number } {
  const activeCartons = cartonLabels.filter(
    c =>
      c.warehouseId === warehouseId &&
      (c.status === 'IN_STOCK' || c.status === 'RETURNED' || c.status === 'IN_TRANSIT' || !c.status)
  );
  if (activeCartons.length > 0) {
    return {
      allowed: false,
      reason: `این انبار دارای ${activeCartons.length} کارتن موجود یا در حال انتقال است و قابل حذف نیست. ابتدا موجودی آن را منتقل یا تعدیل کنید.`,
      activeCartonCount: activeCartons.length,
      pendingDocsCount: 0
    };
  }

  const pendingDocs = warehouseDocuments.filter(
    d =>
      d.status === 'PENDING_RECEIPT' &&
      (d.sourceWarehouseId === warehouseId || d.targetWarehouseId === warehouseId)
  );
  if (pendingDocs.length > 0) {
    return {
      allowed: false,
      reason: `این انبار دارای ${pendingDocs.length} سند در حال انتظار تایید است و قابل حذف نیست.`,
      activeCartonCount: 0,
      pendingDocsCount: pendingDocs.length
    };
  }

  return { allowed: true, activeCartonCount: 0, pendingDocsCount: 0 };
}

export interface CartonSalesValidationResult {
  allowed: boolean;
  reason?: string;
  lockedByDocNo?: string;
}

export function validateCartonForSalesRemittance(
  carton: ErpCartonLabel | undefined | null,
  allCartons: ErpCartonLabel[] = [],
  warehouseDocuments: ErpWarehouseDocument[] = [],
  sourceWarehouseId?: string
): CartonSalesValidationResult {
  if (!carton) {
    return { allowed: false, reason: 'کارتن با این بارکد یا کد ارجاع در سامانه یافت نشد.' };
  }

  if (carton.isSalesLocked) {
    const docRef = carton.lockedByDocNo || carton.remittanceId || 'ثبت‌شده';
    return {
      allowed: false,
      lockedByDocNo: docRef,
      reason: `این بارکد/کد ارجاع (${carton.referenceCode}) قبلاً در حواله فروش شماره ${docRef} صادر و به‌صورت دائمی قفل شده است و امکان صدور مجدد ندارد.`
    };
  }

  if (carton.status === 'SOLD' || carton.status === 'REMITTED') {
    const docRef = carton.lockedByDocNo || carton.remittanceId || 'قبلی';
    return {
      allowed: false,
      lockedByDocNo: docRef,
      reason: `کارتن ${carton.referenceCode} قبلاً فروش رفته / حواله خروج (${docRef}) صادر شده و قفل است.`
    };
  }

  if (carton.status === 'IN_TRANSIT') {
    return {
      allowed: false,
      reason: `کارتن ${carton.referenceCode} در وضعیت «در راه / در انتظار تایید ورود انبار مقصد» قرار دارد و قابل فروش نیست.`
    };
  }

  if (carton.status === 'ADJUSTED_OUT' || carton.status === 'VOID') {
    return {
      allowed: false,
      reason: `کارتن ${carton.referenceCode} از موجودی انبار کسر یا ابطال شده است و قابلیت صدور حواله فروش ندارد.`
    };
  }

  // Cross-check active warehouse documents to enforce single-use sales lock
  const normRef = normalizeFaSearch(carton.referenceCode);
  const matchingIds = new Set<string>([carton.id]);
  if (normRef) {
    for (const other of allCartons) {
      if (normalizeFaSearch(other.referenceCode) === normRef) {
        if (
          other.isSalesLocked ||
          other.status === 'SOLD' ||
          other.status === 'REMITTED' ||
          other.remittanceId ||
          other.lockedByDocNo
        ) {
          const docRef = other.lockedByDocNo || other.remittanceId || 'قبلی';
          return {
            allowed: false,
            lockedByDocNo: docRef,
            reason: `کد ارجاع تکراری ${carton.referenceCode} قبلاً در حواله فروش ${docRef} استفاده و قفل شده است.`
          };
        }
        matchingIds.add(other.id);
      }
    }
  }

  // Check if a non-cancelled SALES_REMITTANCE references this carton without a subsequent SALES_RETURN unlocking it
  const salesDocs = warehouseDocuments.filter(
    d =>
      d.status !== 'CANCELLED' &&
      d.docType === 'SALES_REMITTANCE' &&
      Array.isArray(d.cartonIds) &&
      d.cartonIds.some(cid => matchingIds.has(cid))
  );
  if (salesDocs.length > 0 && carton.status !== 'RETURNED') {
    const firstDoc = salesDocs[0];
    return {
      allowed: false,
      lockedByDocNo: firstDoc.docNo,
      reason: `بارکد ${carton.referenceCode} در حواله فروش شماره ${firstDoc.docNo} ثبت و قفل شده است.`
    };
  }

  if (carton.remittanceId || carton.lockedByDocNo) {
    const docRef = carton.lockedByDocNo || carton.remittanceId;
    return {
      allowed: false,
      lockedByDocNo: docRef,
      reason: `بارکد ${carton.referenceCode} به حواله فروش ${docRef} متصل و قفل است.`
    };
  }

  if (sourceWarehouseId && carton.warehouseId !== sourceWarehouseId) {
    return {
      allowed: false,
      reason: `کارتن ${carton.referenceCode} در انبار مبدا انتخاب‌شده قرار ندارد.`
    };
  }

  return { allowed: true };
}

export function validateCartonForTransfer(
  carton: ErpCartonLabel | undefined | null,
  sourceWarehouseId?: string
): { allowed: boolean; reason?: string } {
  if (!carton) return { allowed: false, reason: 'کارتن یافت نشد.' };
  if (carton.status === 'IN_TRANSIT') {
    return { allowed: false, reason: `کارتن ${carton.referenceCode} هم‌اکنون در حال انتقال است.` };
  }
  if (carton.isSalesLocked || carton.status === 'SOLD' || carton.status === 'REMITTED') {
    return { allowed: false, reason: `کارتن ${carton.referenceCode} حواله فروش خورده و قفل است.` };
  }
  if (carton.status === 'ADJUSTED_OUT' || carton.status === 'VOID') {
    return { allowed: false, reason: `کارتن ${carton.referenceCode} کسر یا ابطال شده است.` };
  }
  if (sourceWarehouseId && carton.warehouseId !== sourceWarehouseId) {
    return { allowed: false, reason: `کارتن ${carton.referenceCode} در انبار مبدا انتخاب‌شده نیست.` };
  }
  return { allowed: true };
}

const PERSIAN_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';

const NON_ASCII_DIGIT_RE = /[۰-۹٠-٩]/g;

function toAsciiDigits(val: unknown): string {
  if (val === null || val === undefined) return '';
  const s = String(val);
  if (!NON_ASCII_DIGIT_RE.test(s)) return s;
  return s.replace(NON_ASCII_DIGIT_RE, ch => {
    const pIdx = PERSIAN_DIGITS.indexOf(ch);
    if (pIdx >= 0) return String(pIdx);
    const aIdx = ARABIC_DIGITS.indexOf(ch);
    return aIdx >= 0 ? String(aIdx) : ch;
  });
}

export function parseJalaliSortKey(dateJalali?: string, timeExact?: string, createdAtMs?: number): number {
  if (typeof createdAtMs === 'number' && Number.isFinite(createdAtMs) && createdAtMs > 100000000000) {
    return createdAtMs;
  }
  const dateClean = toAsciiDigits(dateJalali).replace(/[^0-9/]/g, '');
  const parts = dateClean.split('/').filter(Boolean).map(p => parseInt(p, 10) || 0);
  const y = parts[0] || 1405;
  const m = parts[1] || 1;
  const d = parts[2] || 1;

  const timeClean = toAsciiDigits(timeExact).replace(/[^0-9:]/g, '');
  const tParts = timeClean.split(':').filter(Boolean).map(p => parseInt(p, 10) || 0);
  const hh = tParts[0] || 0;
  const mm = tParts[1] || 0;
  const ss = tParts[2] || 0;

  return (((y * 100 + m) * 100 + d) * 1000000) + hh * 10000 + mm * 100 + ss;
}

export function normalizeGrade(g?: string): 'A' | 'B' | 'C' {
  const up = String(g || 'A').trim().toUpperCase();
  if (up === 'B') return 'B';
  if (up === 'C') return 'C';
  return 'A';
}

function extractJalaliYearStr(dateJalali?: string): string {
  const clean = toAsciiDigits(dateJalali).trim();
  const m = clean.match(/^(\d{4})/);
  return m ? m[1] : '';
}

export interface KardexMovementRow {
  id: string;
  sortKey: number;
  isOpening: boolean;
  dateJalali: string;
  timeExact: string;
  docNo: string;
  archiveCode: string;
  docType: ErpWarehouseDocType | 'PRODUCTION_VOUCHER';
  txTitle: string;
  itemId: string;
  itemCode: string;
  itemName: string;
  grade: 'A' | 'B' | 'C';
  warehouseLabel: string;
  direction: 'IN' | 'OUT' | 'TRANSFER';
  inCartons: number;
  inNetKg: number;
  outCartons: number;
  outNetKg: number;
  runningBalanceCartons: number;
  runningBalanceKg: number;
  unitCostRials: number;
  lineValueRials: number;
  runningBalanceValueRials: number;
  sampleRefCodes: string[];
  notes?: string;
  sayanOpCode?: string;
  sayanOpTitle?: string;
  periodType?: string;
  unitName?: string;
  unitFactor?: number;
  hambaft?: string;
  referenceText?: string;
}

export interface KardexHambaftSummary {
  hambaft: string;
  normKey: string;
  grades: string[];
  openingCartons: number;
  openingKg: number;
  inCartons: number;
  inKg: number;
  outCartons: number;
  outKg: number;
  balanceCartons: number;
  balanceKg: number;
  movementsCount: number;
}

export function normalizeHambaftKey(raw?: string | null): string {
  return toAsciiDigits(String(raw || ''))
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();
}

const CARTON_BARCODE_PATTERN = /^[A-Z]{1,4}\d?-[A-Z0-9]{1,4}-\d{3,}-\d+(?:-\d+(?:\.\d+)?)?$/i;
const PLACEHOLDER_LOT_PATTERN = /^(SAYAN-LOT|LOT-\d+|FY\d{2,4}-\d+|SN-\d+-\d+|0+|-+)$/i;

/**
 * Distinguishes a real Production Hambaft (همبافت) from individual carton barcodes / Sayan reference codes
 * (e.g. P0-F-10119-13-9.48) or placeholder auto-generated Sayan lot tokens.
 */
export function isLikelyCartonBarcode(candidate?: string | null, refCode?: string | null, barcode?: string | null): boolean {
  const c = normalizeHambaftKey(candidate);
  if (!c) return true;
  if (PLACEHOLDER_LOT_PATTERN.test(c)) return true;
  if (CARTON_BARCODE_PATTERN.test(c)) return true;
  const r = normalizeHambaftKey(refCode);
  const b = normalizeHambaftKey(barcode);
  if ((r && c === r) || (b && c === b)) return true;
  return false;
}

export function resolveRealHambaftCode(
  candidate?: string | null,
  refCode?: string | null,
  barcode?: string | null
): string | undefined {
  const raw = String(candidate || '').trim();
  if (!raw) return undefined;
  if (isLikelyCartonBarcode(raw, refCode, barcode)) return undefined;
  return raw;
}

export interface KardexResult {
  rows: KardexMovementRow[];
  openingCartons: number;
  openingKg: number;
  totalInCartons: number;
  totalInKg: number;
  totalOutCartons: number;
  totalOutKg: number;
  finalBalanceCartons: number;
  finalBalanceKg: number;
  finalBalanceValueRials: number;
  hambaftBreakdown?: KardexHambaftSummary[];
}

export function buildChronologicalKardex(params: {
  warehouses: ErpWarehouse[];
  items: ErpItem[];
  productionVouchers: ErpProductionVoucher[];
  cartonLabels: ErpCartonLabel[];
  warehouseDocuments: ErpWarehouseDocument[];
  warehouseFilter?: string;
  gradeFilter?: 'ALL' | 'A' | 'B' | 'C';
  hambaftFilter?: string;
  itemFilter?: string;
  allowedItemIds?: Set<string> | null;
  searchQuery?: string;
  activeFiscalYear?: string;
  filterFiscalYearOnly?: boolean;
}): KardexResult {
  const {
    warehouses = [],
    items = [],
    productionVouchers = [],
    cartonLabels = [],
    warehouseDocuments = [],
    warehouseFilter = 'ALL',
    gradeFilter = 'ALL',
    hambaftFilter = 'ALL',
    itemFilter = 'ALL',
    allowedItemIds = null,
    searchQuery = '',
    activeFiscalYear,
    filterFiscalYearOnly = true
  } = params;

  const normalizedTargetFy = toAsciiDigits(activeFiscalYear || '').trim();
  const normalizedTargetHambaft =
    hambaftFilter && hambaftFilter !== 'ALL' ? normalizeHambaftKey(hambaftFilter) : '';
  const hasSayanWarehouseDocs = warehouseDocuments.some(
    d => d && d.status !== 'CANCELLED' && (String(d.id || '').startsWith('whd_sayan_') || d.createdBy === 'SAYAN_MIRROR')
  );

  const cartonById = new Map<string, ErpCartonLabel>();
  const cartonsByVoucherNo = new Map<string, ErpCartonLabel[]>();
  for (const c of cartonLabels) {
    cartonById.set(c.id, c);
    if (c.productionVoucherNo) {
      let bucket = cartonsByVoucherNo.get(c.productionVoucherNo);
      if (!bucket) {
        bucket = [];
        cartonsByVoucherNo.set(c.productionVoucherNo, bucket);
      }
      bucket.push(c);
    }
  }
  const itemById = new Map<string, ErpItem>();
  const itemByCode = new Map<string, ErpItem>();
  for (const it of items) {
    itemById.set(it.id, it);
    if (it.code) itemByCode.set(it.code, it);
  }
  const whById = new Map<string, ErpWarehouse>();
  for (const w of warehouses) {
    whById.set(w.id, w);
  }
  const deliveryDocVoucherIds = new Set<string>();
  const legacyReceiptDocByVoucherId = new Map<string, ErpWarehouseDocument>();
  for (const d of warehouseDocuments) {
    if (!d || d.status === 'CANCELLED' || !d.productionVoucherId) continue;
    if (d.docType === 'PRODUCTION_DELIVERY') {
      deliveryDocVoucherIds.add(d.productionVoucherId);
    } else if (d.docType === 'RECEIPT_PRODUCTION' && !legacyReceiptDocByVoucherId.has(d.productionVoucherId)) {
      legacyReceiptDocByVoucherId.set(d.productionVoucherId, d);
    }
  }

  type RawMv = Omit<KardexMovementRow, 'runningBalanceCartons' | 'runningBalanceKg' | 'runningBalanceValueRials'> & {
    priority: number;
  };
  const rawList: RawMv[] = [];

  // 1. Production Vouchers (initial entry into production warehouse when line performance is finalized)
  for (let vIdx = 0; vIdx < productionVouchers.length; vIdx++) {
    const v = productionVouchers[vIdx];
    if (!v) continue;
    // Prevent double-counting Sayan production vouchers when Sayan warehouse docs (op 73/74/etc.) are present
    if (hasSayanWarehouseDocs && (String(v.id || '').startsWith('prdv_sayan_') || v.sayanSource === true)) {
      continue;
    }
    if (normalizedTargetFy && filterFiscalYearOnly !== false) {
      const vYear = extractJalaliYearStr(v.dateJalali);
      if (vYear && vYear !== normalizedTargetFy) continue;
    }
    const prodWhId = v.productionWarehouseId || PRODUCTION_FLOOR_WAREHOUSE_ID;
    const voucherCartons: ErpCartonLabel[] = [];
    const seenVoucherCartonIds = new Set<string>();
    if (Array.isArray(v.cartonIds)) {
      for (const cid of v.cartonIds) {
        const c = cartonById.get(cid);
        if (c && !seenVoucherCartonIds.has(c.id)) {
          seenVoucherCartonIds.add(c.id);
          voucherCartons.push(c);
        }
      }
    }
    if (v.voucherNo) {
      const byVNo = cartonsByVoucherNo.get(v.voucherNo);
      if (byVNo) {
        for (const c of byVNo) {
          if (!seenVoucherCartonIds.has(c.id)) {
            seenVoucherCartonIds.add(c.id);
            voucherCartons.push(c);
          }
        }
      }
    }
    const itemObj = itemById.get(v.itemId) || (v.itemCode ? itemByCode.get(v.itemCode) : undefined);

    // Check legacy vouchers where cartons went straight to another warehouse via RECEIPT_PRODUCTION without PRODUCTION_DELIVERY
    const hasDeliveryDoc = Boolean(v.deliveryDocId) || deliveryDocVoucherIds.has(v.id);
    const legacyReceiptDoc = legacyReceiptDocByVoucherId.get(v.id);
    const isLegacyDirectReceipt = !v.productionWarehouseId && !hasDeliveryDoc && Boolean(legacyReceiptDoc);

    // In single-warehouse mode, a legacy direct voucher only affects legacyReceiptDoc.targetWarehouseId via that receipt doc (avoid double entry in receipt wh)
    if (warehouseFilter !== 'ALL') {
      if (isLegacyDirectReceipt) {
        // Handled cleanly by the RECEIPT_PRODUCTION doc in section 2
        continue;
      }
      if (prodWhId !== warehouseFilter) {
        continue;
      }
    }

    const byGrade: Record<'A' | 'B' | 'C', ErpCartonLabel[]> = { A: [], B: [], C: [] };
    for (const c of voucherCartons) {
      byGrade[normalizeGrade(c.grade || itemObj?.grade)].push(c);
    }

    const gradesPresent = (['A', 'B', 'C'] as const).filter(g => byGrade[g].length > 0);
    if (gradesPresent.length === 0) {
      const g = normalizeGrade(itemObj?.grade);
      if (
        (gradeFilter === 'ALL' || g === gradeFilter) &&
        (itemFilter === 'ALL' || v.itemId === itemFilter)
      ) {
        const unitCost = Number(itemObj?.unitCost || 0);
        const netKg = Number(Number(v.totalNetWeightKg || 0).toFixed(3));
        const whName = whById.get(prodWhId)?.name || PRODUCTION_FLOOR_WAREHOUSE_NAME;
        rawList.push({
          id: `prd_${v.id}_${g}`,
          priority: 1,
          sortKey: parseJalaliSortKey(v.dateJalali, v.timeExact, undefined) + vIdx * 0.001,
          isOpening: false,
          dateJalali: v.dateJalali,
          timeExact: v.timeExact,
          docNo: v.voucherNo,
          archiveCode: v.archiveCode,
          docType: 'PRODUCTION_VOUCHER',
          txTitle: `تولید خط (${v.lineName}) — ورود به ${whName}`,
          itemId: v.itemId,
          itemCode: v.itemCode,
          itemName: v.itemName,
          grade: g,
          warehouseLabel: whName,
          direction: 'IN',
          inCartons: Number(v.cartonsCount || 0),
          inNetKg: netKg,
          outCartons: 0,
          outNetKg: 0,
          unitCostRials: unitCost,
          lineValueRials: Math.round(netKg * unitCost),
          sampleRefCodes: []
        });
      }
    } else {
      for (const g of gradesPresent) {
        if (gradeFilter !== 'ALL' && g !== gradeFilter) continue;
        if (itemFilter !== 'ALL' && v.itemId !== itemFilter) continue;
        const list = byGrade[g];
        const netKg = Number(list.reduce((s, c) => s + Number(c.netWeightKg || 0), 0).toFixed(3));
        const unitCost = Number(list[0]?.unitCostPerKg || itemObj?.unitCost || 0);
        const whName = whById.get(prodWhId)?.name || PRODUCTION_FLOOR_WAREHOUSE_NAME;
        const maxCreated = list.reduce((mx, c) => Math.max(mx, Number(c.createdAt) || 0), 0);
        rawList.push({
          id: `prd_${v.id}_${g}`,
          priority: 1,
          sortKey: parseJalaliSortKey(v.dateJalali, v.timeExact, maxCreated || undefined),
          isOpening: false,
          dateJalali: v.dateJalali,
          timeExact: v.timeExact,
          docNo: v.voucherNo,
          archiveCode: v.archiveCode,
          docType: 'PRODUCTION_VOUCHER',
          txTitle: `تولید خط (${v.lineName}) — ورود به ${whName}`,
          itemId: v.itemId,
          itemCode: v.itemCode,
          itemName: v.itemName,
          grade: g,
          warehouseLabel: whName,
          direction: 'IN',
          inCartons: list.length,
          inNetKg: netKg,
          outCartons: 0,
          outNetKg: 0,
          unitCostRials: unitCost,
          lineValueRials: Math.round(netKg * unitCost),
          sampleRefCodes: list.map(c => c.referenceCode)
        });
      }
    }
  }

  // 2. Warehouse Documents
  const selectedFilterItem = itemFilter !== 'ALL' ? itemById.get(itemFilter) || null : null;
  const itemIdByCode = allowedItemIds ? new Map<string, string>(items.map(it => [String(it.code || '').trim(), it.id])) : null;
  const matchesItemFilter = (id?: string, code?: string) => {
    if (itemFilter !== 'ALL') {
      if (id && id === itemFilter) return true;
      if (selectedFilterItem && code && String(code).trim() === String(selectedFilterItem.code || '').trim()) return true;
      return false;
    }
    if (allowedItemIds) {
      if (id && allowedItemIds.has(id)) return true;
      if (code && itemIdByCode) {
        const mappedId = itemIdByCode.get(String(code).trim());
        if (mappedId && allowedItemIds.has(mappedId)) return true;
      }
      return false;
    }
    return true;
  };
  const prodVoucherIdSet = new Set(productionVouchers.map(v => v.id));

  for (let dIdx = 0; dIdx < warehouseDocuments.length; dIdx++) {
    const d = warehouseDocuments[dIdx];
    if (!d || d.status === 'CANCELLED') continue;

    if (normalizedTargetFy && filterFiscalYearOnly !== false) {
      const docFy = toAsciiDigits(d.fiscalYearShamsi || '').trim() || extractJalaliYearStr(d.dateJalali);
      if (docFy && docFy !== normalizedTargetFy) continue;
    }

    const hasLinkedProdVoucher = Boolean(d.productionVoucherId && prodVoucherIdSet.has(d.productionVoucherId));
    const isInterWhTransferDoc =
      d.docType === 'PRODUCTION_DELIVERY' ||
      d.docType === 'INTER_WH_TRANSFER' ||
      d.docType === 'INTER_WH_RECEIPT' ||
      (d.docType === 'RECEIPT_PRODUCTION' && hasLinkedProdVoucher);

    let direction: 'IN' | 'OUT' | 'TRANSFER';
    if (d.sayanOrigin && (d.sayanDirection === 0 || d.sayanDirection === 1 || d.sayanDirection === -1)) {
      if (d.sayanDirection === 0) {
        if (warehouseFilter !== 'ALL' && d.sourceWarehouseId !== warehouseFilter && d.targetWarehouseId !== warehouseFilter) {
          continue;
        }
        direction = 'TRANSFER';
      } else if (d.sayanDirection === -1) {
        if (warehouseFilter !== 'ALL' && d.sourceWarehouseId !== warehouseFilter) continue;
        direction = 'OUT';
      } else {
        if (warehouseFilter !== 'ALL' && d.targetWarehouseId !== warehouseFilter && d.sourceWarehouseId !== warehouseFilter) {
          continue;
        }
        direction = 'IN';
      }
    } else if (warehouseFilter === 'ALL') {
      if (isInterWhTransferDoc) {
        direction = 'TRANSFER';
      } else if (
        d.docType === 'SALES_REMITTANCE' ||
        d.docType === 'ISSUE_PRODUCTION' ||
        d.docType === 'STOCK_ADJUSTMENT_OUT'
      ) {
        direction = 'OUT';
      } else {
        direction = 'IN';
      }
    } else {
      const touchesSource = d.sourceWarehouseId === warehouseFilter;
      const touchesTarget = d.targetWarehouseId === warehouseFilter;
      if (!touchesSource && !touchesTarget) continue;

      if (d.docType === 'PRODUCTION_DELIVERY' || d.docType === 'INTER_WH_TRANSFER') {
        if (!touchesSource) continue;
        direction = 'OUT';
      } else if (d.docType === 'RECEIPT_PRODUCTION' || d.docType === 'INTER_WH_RECEIPT') {
        if (!touchesTarget) continue;
        direction = 'IN';
      } else if (
        d.docType === 'SALES_REMITTANCE' ||
        d.docType === 'ISSUE_PRODUCTION' ||
        d.docType === 'STOCK_ADJUSTMENT_OUT'
      ) {
        direction = 'OUT';
      } else {
        direction = 'IN';
      }
    }

    const docCartons = (d.cartonIds || [])
      .map(cid => cartonById.get(cid))
      .filter((c): c is ErpCartonLabel => Boolean(c));

    const isSameWhSingleSide = d.sourceWarehouseName && d.sourceWarehouseName === d.targetWarehouseName;
    const whLabel = isSameWhSingleSide
      ? [d.sourceWarehouseName, d.partyName ? `(${d.partyName})` : ''].filter(Boolean).join(' ')
      : [
          d.sourceWarehouseName ? `از ${d.sourceWarehouseName}` : '',
          d.targetWarehouseName ? `به ${d.targetWarehouseName}` : '',
          d.partyName ? `(${d.partyName})` : ''
        ]
          .filter(Boolean)
          .join(' ');

    const docSortKey = parseJalaliSortKey(d.dateJalali, d.timeExact, d.createdAtMs);
    const isOpening = d.docType === 'OPENING_BALANCE';
    const priority = isOpening ? 0 : 1;

    // For Sayan mirrored documents, docItems carries exact per-document historical weight, cost, and barcode/referenceCode
    const preferDocItems =
      (d.createdBy === 'SAYAN_MIRROR' || String(d.id || '').startsWith('whd_sayan_')) &&
      Array.isArray(d.docItems) &&
      d.docItems.length > 0;

    if (!preferDocItems && docCartons.length > 0) {
      const grouped = new Map<
        string,
        { itemId: string; itemCode: string; itemName: string; grade: 'A' | 'B' | 'C'; cartons: ErpCartonLabel[] }
      >();
      for (const c of docCartons) {
        const g = normalizeGrade(c.grade);
        if (gradeFilter !== 'ALL' && g !== gradeFilter) continue;
        if (!matchesItemFilter(c.productId, c.productCode)) continue;
        const k = `${c.productId}_${g}`;
        const ex = grouped.get(k);
        if (ex) {
          ex.cartons.push(c);
        } else {
          grouped.set(k, {
            itemId: c.productId,
            itemCode: c.productCode,
            itemName: c.productName,
            grade: g,
            cartons: [c]
          });
        }
      }

      grouped.forEach(group => {
        const netKg = Number(group.cartons.reduce((s, c) => s + Number(c.netWeightKg || 0), 0).toFixed(3));
        const cartonsCount = group.cartons.length;
        const unitCost = Number(d.unitCostRials || group.cartons[0]?.unitCostPerKg || itemById.get(group.itemId)?.unitCost || 0);
        rawList.push({
          id: `wh_${d.id}_${group.itemId}_${group.grade}`,
          priority,
          sortKey: docSortKey + (dIdx + 1) * 0.001,
          isOpening,
          dateJalali: d.dateJalali,
          timeExact: d.timeExact,
          docNo: d.docNo,
          archiveCode: d.archiveCode,
          docType: d.docType,
          txTitle: d.sayanOpTitle || getDocTypePersianLabel(d.docType),
          itemId: group.itemId,
          itemCode: group.itemCode,
          itemName: group.itemName,
          grade: group.grade,
          warehouseLabel: whLabel || 'انبار',
          direction,
          inCartons: direction === 'IN' ? cartonsCount : 0,
          inNetKg: direction === 'IN' ? netKg : 0,
          outCartons: direction === 'OUT' ? cartonsCount : 0,
          outNetKg: direction === 'OUT' ? netKg : 0,
          unitCostRials: unitCost,
          lineValueRials: Math.round(netKg * unitCost),
          sampleRefCodes: group.cartons.map(c => c.referenceCode).filter(Boolean),
          notes: d.notes || d.adjustmentReason,
          sayanOpCode: d.sayanOpCode,
          sayanOpTitle: d.sayanOpTitle || getDocTypePersianLabel(d.docType),
          periodType: d.periodType,
          unitName: itemById.get(group.itemId)?.unit || 'کیلوگرم',
          unitFactor: 1,
          hambaft: resolveRealHambaftCode(
            group.cartons[0]?.lotNumber,
            group.cartons[0]?.referenceCode,
            group.cartons[0]?.serialNumber
          ),
          referenceText: d.referenceText
        });
      });
    } else if (Array.isArray(d.docItems) && d.docItems.length > 0) {
      for (const line of d.docItems) {
        const g = normalizeGrade(line.grade);
        if (gradeFilter !== 'ALL' && g !== gradeFilter) continue;
        if (!matchesItemFilter(line.itemId, line.itemCode)) continue;
        const netKg = Number(Number(line.netWeightKg || 0).toFixed(3));
        const cartonsCount = Number(line.cartonsCount || 0);
        const matchedItem = itemById.get(line.itemId);
        const unitCost = resolveSafeLineUnitCostRials({
          rawUnitCost: line.unitCostRials ?? d.unitCostRials,
          rawTotalCost: line.totalCostRials,
          netKg,
          fallbackItemUnitCost: matchedItem?.unitCost,
          item: matchedItem
        });
        const lineRefCode = String(line.referenceCode || line.barcode || '').trim();
        const realLineHambaft = resolveRealHambaftCode(line.hambaft, line.referenceCode, line.barcode);
        rawList.push({
          id: `wh_line_${d.id}_${line.id}`,
          priority,
          sortKey: docSortKey + (dIdx + 1) * 0.001,
          isOpening,
          dateJalali: d.dateJalali,
          timeExact: d.timeExact,
          docNo: d.docNo,
          archiveCode: d.archiveCode,
          docType: d.docType,
          txTitle: d.sayanOpTitle || getDocTypePersianLabel(d.docType),
          itemId: line.itemId,
          itemCode: line.itemCode,
          itemName: line.itemName,
          grade: g,
          warehouseLabel: whLabel || 'انبار',
          direction,
          inCartons: direction === 'IN' ? cartonsCount : 0,
          inNetKg: direction === 'IN' ? netKg : 0,
          outCartons: direction === 'OUT' ? cartonsCount : 0,
          outNetKg: direction === 'OUT' ? netKg : 0,
          unitCostRials: unitCost,
          lineValueRials: Math.round(netKg * unitCost),
          sampleRefCodes: lineRefCode ? [lineRefCode] : [],
          notes: line.notes || d.notes || d.adjustmentReason,
          sayanOpCode: d.sayanOpCode,
          sayanOpTitle: d.sayanOpTitle || getDocTypePersianLabel(d.docType),
          periodType: d.periodType,
          unitName: line.unit || itemById.get(line.itemId)?.unit || 'کیلوگرم',
          unitFactor: line.unitFactor || 1,
          hambaft: realLineHambaft,
          referenceText: d.referenceText
        });
      }
    }
  }

  // Sort chronologically ascending (oldest / opening balance first -> latest at bottom)
  rawList.sort((a, b) => {
    if (a.priority !== b.priority) return a.priority - b.priority;
    return a.sortKey - b.sortKey;
  });

  // Aggregate Hambaft (Lot) breakdown BEFORE applying hambaftFilter so the selector & summary table stay complete!
  const hambaftMap = new Map<string, KardexHambaftSummary & { _gradeSet: Set<string> }>();
  for (let i = 0; i < rawList.length; i++) {
    const mv = rawList[i];
    const label = String(mv.hambaft || '').trim();
    const normKey = normalizeHambaftKey(label);
    if (!normKey) continue;
    let bucket = hambaftMap.get(normKey);
    if (!bucket) {
      bucket = {
        hambaft: label,
        normKey,
        grades: [],
        _gradeSet: new Set<string>(),
        openingCartons: 0,
        openingKg: 0,
        inCartons: 0,
        inKg: 0,
        outCartons: 0,
        outKg: 0,
        balanceCartons: 0,
        balanceKg: 0,
        movementsCount: 0
      };
      hambaftMap.set(normKey, bucket);
    }
    if (mv.grade) bucket._gradeSet.add(mv.grade);
    bucket.movementsCount += 1;
    if (mv.direction === 'IN') {
      bucket.balanceCartons += mv.inCartons;
      bucket.balanceKg = Number((bucket.balanceKg + mv.inNetKg).toFixed(3));
      if (mv.isOpening) {
        bucket.openingCartons += mv.inCartons;
        bucket.openingKg = Number((bucket.openingKg + mv.inNetKg).toFixed(3));
      } else {
        bucket.inCartons += mv.inCartons;
        bucket.inKg = Number((bucket.inKg + mv.inNetKg).toFixed(3));
      }
    } else if (mv.direction === 'OUT') {
      bucket.balanceCartons -= mv.outCartons;
      bucket.balanceKg = Number((bucket.balanceKg - mv.outNetKg).toFixed(3));
      bucket.outCartons += mv.outCartons;
      bucket.outKg = Number((bucket.outKg + mv.outNetKg).toFixed(3));
    }
  }
  const hambaftBreakdown: KardexHambaftSummary[] = Array.from(hambaftMap.values())
    .map(({ _gradeSet, ...rest }) => ({
      ...rest,
      grades: Array.from(_gradeSet).sort()
    }))
    .sort((a, b) => Math.abs(b.balanceKg) - Math.abs(a.balanceKg) || b.movementsCount - a.movementsCount);

  const effectiveRawList = normalizedTargetHambaft
    ? rawList.filter(mv => normalizeHambaftKey(mv.hambaft) === normalizedTargetHambaft)
    : rawList;

  let runningCartons = 0;
  let runningKg = 0;
  let runningValueRials = 0;

  let openingCartons = 0;
  let openingKg = 0;
  let totalInCartons = 0;
  let totalInKg = 0;
  let totalOutCartons = 0;
  let totalOutKg = 0;

  const withBalances: KardexMovementRow[] = effectiveRawList.map(mv => {
    if (mv.direction === 'IN') {
      runningCartons += mv.inCartons;
      runningKg = Number((runningKg + mv.inNetKg).toFixed(3));
      runningValueRials += mv.lineValueRials;
      if (mv.isOpening) {
        openingCartons += mv.inCartons;
        openingKg = Number((openingKg + mv.inNetKg).toFixed(3));
      } else {
        totalInCartons += mv.inCartons;
        totalInKg = Number((totalInKg + mv.inNetKg).toFixed(3));
      }
    } else if (mv.direction === 'OUT') {
      runningCartons -= mv.outCartons;
      runningKg = Number((runningKg - mv.outNetKg).toFixed(3));
      runningValueRials -= mv.lineValueRials;
      totalOutCartons += mv.outCartons;
      totalOutKg = Number((totalOutKg + mv.outNetKg).toFixed(3));
    }

    return {
      ...mv,
      runningBalanceCartons: runningCartons,
      runningBalanceKg: runningKg,
      runningBalanceValueRials: Math.round(runningValueRials)
    };
  });

  const filteredRows = searchQuery.trim()
    ? withBalances.filter(mv =>
        matchesSearchQuery(searchQuery, [
          mv.docNo,
          mv.archiveCode,
          mv.itemCode,
          mv.itemName,
          mv.txTitle,
          mv.sayanOpCode,
          mv.sayanOpTitle,
          mv.periodType,
          mv.unitName,
          mv.hambaft,
          mv.referenceText,
          mv.warehouseLabel,
          mv.grade,
          mv.notes,
          ...mv.sampleRefCodes
        ])
      )
    : withBalances;

  return {
    rows: filteredRows,
    openingCartons,
    openingKg,
    totalInCartons,
    totalInKg,
    totalOutCartons,
    totalOutKg,
    finalBalanceCartons: runningCartons,
    finalBalanceKg: runningKg,
    finalBalanceValueRials: Math.round(runningValueRials),
    hambaftBreakdown
  };
}

export interface BulkStockAdjustmentSummary {
  itemId: string;
  grade: 'A' | 'B' | 'C';
  warehouseId: string;
  bulkCartons: number;
  bulkNetKg: number;
  totalValueRials: number;
}

export function computeBulkStockByKey(
  warehouseDocuments: ErpWarehouseDocument[] = [],
  warehouseFilter = 'ALL',
  activeFiscalYear?: string
): Map<string, BulkStockAdjustmentSummary> {
  const map = new Map<string, BulkStockAdjustmentSummary>();
  const normalizedTargetFy = activeFiscalYear ? toAsciiDigits(activeFiscalYear).trim() : '';

  for (let i = 0; i < warehouseDocuments.length; i++) {
    const d = warehouseDocuments[i];
    if (!d || d.status === 'CANCELLED') continue;
    if (d.sayanDirection === 0) continue; // Temporary warehouse requests (ops 19/82) do not change physical stock
    if (d.cartonIds && d.cartonIds.length > 0) continue; // Carton-tracked docs are represented by cartonLabels (prevents double-counting)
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
    if (warehouseFilter !== 'ALL' && whId !== warehouseFilter) continue;

    if (normalizedTargetFy) {
      let docFy = d.fiscalYearShamsi || '';
      if (docFy.length === 4 && docFy.charCodeAt(0) >= 48 && docFy.charCodeAt(0) <= 57) {
        if (docFy !== normalizedTargetFy) continue;
      } else {
        const rawDate = d.dateJalali || '';
        if (
          !docFy &&
          rawDate.length >= 4 &&
          rawDate.charCodeAt(0) >= 48 &&
          rawDate.charCodeAt(0) <= 57 &&
          rawDate.charCodeAt(3) >= 48 &&
          rawDate.charCodeAt(3) <= 57
        ) {
          docFy = rawDate.slice(0, 4);
        } else {
          docFy = toAsciiDigits(docFy).trim() || extractJalaliYearStr(rawDate);
        }
        if (docFy && docFy !== normalizedTargetFy) continue;
      }
    }

    const sign = isOut ? -1 : 1;
    for (let j = 0; j < docItems.length; j++) {
      const line = docItems[j];
      const g = normalizeGrade(line.grade);
      const key = `${line.itemId}_${g}`;
      const netKg = Number(line.netWeightKg || 0) * sign;
      const cartons = Number(line.cartonsCount || 0) * sign;
      const val =
        Number(line.totalCostRials ?? Math.round((line.netWeightKg || 0) * (line.unitCostRials || 0))) * sign;

      let cur = map.get(key);
      if (!cur) {
        cur = {
          itemId: line.itemId,
          grade: g,
          warehouseId: whId,
          bulkCartons: cartons,
          bulkNetKg: netKg,
          totalValueRials: Math.round(val)
        };
        map.set(key, cur);
      } else {
        cur.bulkCartons += cartons;
        cur.bulkNetKg += netKg;
        cur.totalValueRials += Math.round(val);
      }
    }
  }

  // Round once per key instead of 250k+ per-line string conversions
  map.forEach(cur => {
    cur.bulkNetKg = Math.round(cur.bulkNetKg * 1000) / 1000;
  });

  return map;
}

export interface WaccItemSummary {
  item: ErpItem;
  grade: 'A' | 'B' | 'C';
  openingKg: number;
  openingValueRials: number;
  inKg: number;
  inValueRials: number;
  outKg: number;
  outValueRials: number;
  endingKg: number;
  waccUnitCostRials: number;
  endingValueRials: number;
}

export function computeWeightedAverageCosting(params: {
  warehouses: ErpWarehouse[];
  items: ErpItem[];
  productionVouchers: ErpProductionVoucher[];
  cartonLabels: ErpCartonLabel[];
  warehouseDocuments: ErpWarehouseDocument[];
  warehouseFilter?: string;
}): { itemSummaries: WaccItemSummary[]; totalEndingValueRials: number; totalOutValueRials: number } {
  const kardex = buildChronologicalKardex({
    warehouses: params.warehouses,
    items: params.items,
    productionVouchers: params.productionVouchers,
    cartonLabels: params.cartonLabels,
    warehouseDocuments: params.warehouseDocuments,
    warehouseFilter: params.warehouseFilter || 'ALL',
    gradeFilter: 'ALL',
    itemFilter: 'ALL'
  });

  const itemById = new Map<string, ErpItem>();
  params.items.forEach(it => itemById.set(it.id, it));

  const bucketMap = new Map<
    string,
    {
      item: ErpItem;
      grade: 'A' | 'B' | 'C';
      openingKg: number;
      openingVal: number;
      inKg: number;
      inVal: number;
      pricedInKg: number;
      pricedInVal: number;
      outKg: number;
      outVal: number;
      qty: number;
      val: number;
      avgRate: number;
    }
  >();

  for (const row of kardex.rows) {
    const item = itemById.get(row.itemId);
    if (!item) continue;
    const key = `${row.itemId}_${row.grade}`;
    const b = bucketMap.get(key) || {
      item,
      grade: row.grade,
      openingKg: 0,
      openingVal: 0,
      inKg: 0,
      inVal: 0,
      pricedInKg: 0,
      pricedInVal: 0,
      outKg: 0,
      outVal: 0,
      qty: 0,
      val: 0,
      avgRate: 0
    };

    const rawRate = row.unitCostRials > 0 ? row.unitCostRials : item.unitCost || 0;
    const rate = isLikelyCorruptedSayanUnitCost(rawRate, item) ? 0 : Math.round(rawRate);

    if (row.direction === 'IN') {
      const prevQty = b.qty;
      const inQty = Math.max(0, Number(row.inNetKg || 0));
      const effectiveRate = rate > 0 ? rate : b.avgRate;
      const addVal = Math.round(inQty * effectiveRate);
      if (effectiveRate > 0 && inQty > 0) {
        b.pricedInKg = Number((b.pricedInKg + inQty).toFixed(3));
        b.pricedInVal += addVal;
        if (prevQty > 0 && b.avgRate > 0) {
          b.avgRate = Math.round((prevQty * b.avgRate + inQty * effectiveRate) / (prevQty + inQty));
        } else {
          // Reset moving average cleanly when recovering from zero or negative stock
          b.avgRate = Math.round(effectiveRate);
        }
      }
      b.qty = Number((prevQty + inQty).toFixed(3));
      b.val = b.qty > 0 && b.avgRate > 0 ? Math.round(b.qty * b.avgRate) : 0;
      if (row.isOpening) {
        b.openingKg = Number((b.openingKg + inQty).toFixed(3));
        b.openingVal += addVal;
      } else {
        b.inKg = Number((b.inKg + inQty).toFixed(3));
        b.inVal += addVal;
      }
    } else if (row.direction === 'OUT') {
      const outQty = Math.max(0, Number(row.outNetKg || 0));
      const currentWacc = b.avgRate > 0 ? b.avgRate : rate;
      const issueVal = Math.round(outQty * currentWacc);
      b.qty = Number((b.qty - outQty).toFixed(3));
      b.val = b.qty > 0 && currentWacc > 0 ? Math.round(b.qty * currentWacc) : 0;
      b.outKg = Number((b.outKg + outQty).toFixed(3));
      b.outVal += issueVal;
    }

    bucketMap.set(key, b);
  }

  const summaries: WaccItemSummary[] = [];
  let totalEndingValueRials = 0;
  let totalOutValueRials = 0;

  bucketMap.forEach(b => {
    const safeItemBase = isLikelyCorruptedSayanUnitCost(b.item.unitCost || 0, b.item)
      ? 0
      : Math.round(Number(b.item.unitCost || 0));
    const wacc =
      b.avgRate > 0
        ? Math.round(b.avgRate)
        : b.pricedInKg > 0 && b.pricedInVal > 0
        ? Math.round(b.pricedInVal / b.pricedInKg)
        : safeItemBase;
    const endVal = b.qty > 0 && wacc > 0 ? Math.max(0, Math.round(b.qty * wacc)) : 0;
    totalEndingValueRials += endVal;
    totalOutValueRials += Math.round(b.outVal);
    summaries.push({
      item: b.item,
      grade: b.grade,
      openingKg: b.openingKg,
      openingValueRials: Math.round(b.openingVal),
      inKg: b.inKg,
      inValueRials: Math.round(b.inVal),
      outKg: b.outKg,
      outValueRials: Math.round(b.outVal),
      endingKg: b.qty,
      waccUnitCostRials: wacc,
      endingValueRials: endVal
    });
  });

  return { itemSummaries: summaries, totalEndingValueRials, totalOutValueRials };
}

export interface ItemLiveStockAndWaccInfo {
  itemId: string;
  itemCode: string;
  itemName: string;
  unit: string;
  waccUnitCostRials: number;
  costSource: 'WACC_WAREHOUSE' | 'ITEM_BASE_COST';
  productionWhStockQty: number;
  totalCompanyStockQty: number;
}

export function computeItemLiveWaccMap(params: {
  warehouses: ErpWarehouse[];
  items: ErpItem[];
  productionVouchers: ErpProductionVoucher[];
  cartonLabels: ErpCartonLabel[];
  warehouseDocuments: ErpWarehouseDocument[];
  tradeDocs?: ErpTradeDoc[];
  productionWarehouseId?: string;
}): Map<string, ItemLiveStockAndWaccInfo> {
  const {
    warehouses = [],
    items = [],
    productionVouchers = [],
    cartonLabels = [],
    warehouseDocuments = [],
    tradeDocs = []
  } = params;

  const prodWh = warehouses.find(
    w =>
      w.id === (params.productionWarehouseId || PRODUCTION_FLOOR_WAREHOUSE_ID) ||
      w.isProductionFloor ||
      w.type === 'PRODUCTION_FLOOR'
  );
  const prodWhId = prodWh?.id || PRODUCTION_FLOOR_WAREHOUSE_ID;

  const globalWacc = computeWeightedAverageCosting({
    warehouses,
    items,
    productionVouchers,
    cartonLabels,
    warehouseDocuments,
    warehouseFilter: 'ALL'
  });

  const prodWhWacc = computeWeightedAverageCosting({
    warehouses,
    items,
    productionVouchers,
    cartonLabels,
    warehouseDocuments,
    warehouseFilter: prodWhId
  });

  const itemById = new Map<string, ErpItem>();
  items.forEach(it => itemById.set(it.id, it));

  // Weighted-average purchase cost from Stage-7 Purchase Invoices (accurate unitPrice = totalPrice / qty)
  const purchaseWaccByItem = new Map<string, { qty: number; val: number }>();
  for (const doc of tradeDocs) {
    if (!doc || doc.docType !== 'PURCHASE' || !Array.isArray(doc.items)) continue;
    for (const line of doc.items) {
      if (!line || !line.itemId) continue;
      const qty = Number(line.qty || 0);
      if (qty <= 0) continue;
      const it = itemById.get(line.itemId);
      const safeRate = resolveSafeLineUnitCostRials({
        rawUnitCost: line.unitPrice || line.costPrice,
        rawTotalCost: line.totalPrice,
        netKg: qty,
        item: it
      });
      if (safeRate <= 0) continue;
      const cur = purchaseWaccByItem.get(line.itemId) || { qty: 0, val: 0 };
      cur.qty = Number((cur.qty + qty).toFixed(3));
      cur.val += Math.round(qty * safeRate);
      purchaseWaccByItem.set(line.itemId, cur);
    }
  }

  type AggBucket = {
    totalQty: number;
    posQty: number;
    posVal: number;
    inQty: number;
    inVal: number;
    rateSum: number;
    rateCount: number;
  };

  const accumulateSummary = (map: Map<string, AggBucket>, s: WaccItemSummary) => {
    const cur = map.get(s.item.id) || {
      totalQty: 0,
      posQty: 0,
      posVal: 0,
      inQty: 0,
      inVal: 0,
      rateSum: 0,
      rateCount: 0
    };
    cur.totalQty = Number((cur.totalQty + s.endingKg).toFixed(3));
    if (s.endingKg > 0 && s.endingValueRials > 0 && s.waccUnitCostRials > 0) {
      cur.posQty = Number((cur.posQty + s.endingKg).toFixed(3));
      cur.posVal += s.endingValueRials;
    }
    const bucketInQty = Number((s.openingKg + s.inKg).toFixed(3));
    const bucketInVal = s.openingValueRials + s.inValueRials;
    if (bucketInQty > 0 && bucketInVal > 0) {
      cur.inQty = Number((cur.inQty + bucketInQty).toFixed(3));
      cur.inVal += bucketInVal;
    }
    if (s.waccUnitCostRials > 0 && !isLikelyCorruptedSayanUnitCost(s.waccUnitCostRials, s.item)) {
      cur.rateSum += s.waccUnitCostRials;
      cur.rateCount += 1;
    }
    map.set(s.item.id, cur);
  };

  const globalByItem = new Map<string, AggBucket>();
  for (const s of globalWacc.itemSummaries) {
    accumulateSummary(globalByItem, s);
  }

  const prodByItem = new Map<string, AggBucket>();
  for (const s of prodWhWacc.itemSummaries) {
    accumulateSummary(prodByItem, s);
  }

  const result = new Map<string, ItemLiveStockAndWaccInfo>();
  for (const it of items) {
    const g = globalByItem.get(it.id);
    const p = prodByItem.get(it.id);
    const purch = purchaseWaccByItem.get(it.id);

    let waccRate = 0;
    let source: 'WACC_WAREHOUSE' | 'ITEM_BASE_COST' = 'ITEM_BASE_COST';

    // Priority 1: Weighted-average purchase invoice rate from Stage-7 tradeDocs (actual invoiced price)
    if (purch && purch.qty > 0 && purch.val > 0) {
      const purchRate = Math.round(purch.val / purch.qty);
      if (!isLikelyCorruptedSayanUnitCost(purchRate, it)) {
        waccRate = purchRate;
        source = 'WACC_WAREHOUSE';
      }
    }

    // Priority 2: WACC in Production Floor Warehouse if positive stock/value exists
    if (waccRate <= 0 && p && p.posQty > 0 && p.posVal > 0) {
      const r = Math.round(p.posVal / p.posQty);
      if (!isLikelyCorruptedSayanUnitCost(r, it)) {
        waccRate = r;
        source = 'WACC_WAREHOUSE';
      }
    }
    if (waccRate <= 0 && p && p.inQty > 0 && p.inVal > 0) {
      const r = Math.round(p.inVal / p.inQty);
      if (!isLikelyCorruptedSayanUnitCost(r, it)) {
        waccRate = r;
        source = 'WACC_WAREHOUSE';
      }
    }

    // Priority 3: Company-wide WACC across all warehouses (positive stock buckets only)
    if (waccRate <= 0 && g && g.posQty > 0 && g.posVal > 0) {
      const r = Math.round(g.posVal / g.posQty);
      if (!isLikelyCorruptedSayanUnitCost(r, it)) {
        waccRate = r;
        source = 'WACC_WAREHOUSE';
      }
    }
    if (waccRate <= 0 && g && g.inQty > 0 && g.inVal > 0) {
      const r = Math.round(g.inVal / g.inQty);
      if (!isLikelyCorruptedSayanUnitCost(r, it)) {
        waccRate = r;
        source = 'WACC_WAREHOUSE';
      }
    }
    if (waccRate <= 0 && g && g.rateCount > 0) {
      const r = Math.round(g.rateSum / g.rateCount);
      if (!isLikelyCorruptedSayanUnitCost(r, it)) {
        waccRate = r;
        source = 'WACC_WAREHOUSE';
      }
    }

    // Priority 4: Defined standard unitCost on the item (from PRC_TBL_008 / manual, sanity-guarded)
    if (waccRate <= 0) {
      const baseCost = Math.round(Number(it.unitCost || 0));
      waccRate = isLikelyCorruptedSayanUnitCost(baseCost, it) ? 0 : baseCost;
      source = 'ITEM_BASE_COST';
    }

    const prodStock = p ? p.totalQty : 0;
    const totalStock = g && (g.inQty > 0 || g.totalQty !== 0) ? g.totalQty : Number(it.stockQty || 0);

    result.set(it.id, {
      itemId: it.id,
      itemCode: it.code,
      itemName: it.name,
      unit: it.unit || 'کیلوگرم',
      waccUnitCostRials: waccRate,
      costSource: source,
      productionWhStockQty: prodStock,
      totalCompanyStockQty: totalStock
    });
  }

  return result;
}

export function resolveComponentDefinedItem(comp: Partial<ErpBomComponent>, items: ErpItem[] = []): ErpItem | undefined {
  if (!comp) return undefined;
  if (comp.itemId) {
    const byId = items.find(i => i.id === comp.itemId);
    if (byId) return byId;
  }
  if (comp.itemCode) {
    const cleanCode = normalizeFaSearch(comp.itemCode);
    const byCode = items.find(i => normalizeFaSearch(i.code) === cleanCode);
    if (byCode) return byCode;
  }
  if (comp.itemName) {
    const cleanName = normalizeFaSearch(comp.itemName);
    const byName = items.find(i => normalizeFaSearch(i.name) === cleanName);
    if (byName) return byName;
  }
  return undefined;
}

export interface EvaluatedBomComponentResult {
  componentId: string;
  itemId: string;
  itemCode: string;
  itemName: string;
  isDefinedItem: boolean;
  category: ErpBomComponent['category'];
  consumptionBasis: ErpBomConsumptionBasis;
  inputQtyOrPercent: number;
  wastePercent: number;
  unit: string;
  effectiveQtyPerKgOutput: number;
  batchConsumedQty: number;
  waccUnitCostRials: number;
  costSource: 'WACC_WAREHOUSE' | 'ITEM_BASE_COST' | 'BOM_MANUAL';
  costPerKgOutputRials: number;
  batchTotalCostRials: number;
  productionWhStockQty: number;
  totalCompanyStockQty: number;
  hasSufficientProdWhStock: boolean;
}

export interface EvaluatedBomBatchSummary {
  components: EvaluatedBomComponentResult[];
  rawMaterialsCostPerKgRials: number;
  directLaborPerKgRials: number;
  factoryOverheadPerKgRials: number;
  cogmPerKgRials: number;
  batchNetWeightKg: number;
  batchCartonsCount: number;
  batchConesCount: number;
  batchRawMaterialsCostRials: number;
  batchDirectLaborCostRials: number;
  batchFactoryOverheadCostRials: number;
  batchTotalCogmRials: number;
}

export function evaluateBomCostAndConsumption(params: {
  bom?: Partial<ErpBom> | null;
  items: ErpItem[];
  waccMap: Map<string, ItemLiveStockAndWaccInfo>;
  batchNetWeightKg?: number;
  batchCartonsCount?: number;
  batchConesCount?: number;
  fallbackItemUnitCost?: number;
}): EvaluatedBomBatchSummary {
  const {
    bom,
    items = [],
    waccMap,
    batchNetWeightKg = 24,
    batchCartonsCount = 1,
    batchConesCount = bom?.defaultConesPerCarton ?? 6,
    fallbackItemUnitCost = 0
  } = params;

  const netKg = Math.max(0, Number(batchNetWeightKg || 0));
  const cartons = Math.max(0, Number(batchCartonsCount || 0));
  const cones = Math.max(0, Number(batchConesCount || 0));
  const stdCartonNetKg = netKg > 0 && cartons > 0 ? netKg / cartons : 24;
  const stdConesPerCarton = Math.max(1, Number(bom?.defaultConesPerCarton ?? 6));

  if (!bom || !Array.isArray(bom.components)) {
    const unitCogm = Math.max(0, Math.round(fallbackItemUnitCost));
    return {
      components: [],
      rawMaterialsCostPerKgRials: unitCogm,
      directLaborPerKgRials: 0,
      factoryOverheadPerKgRials: 0,
      cogmPerKgRials: unitCogm,
      batchNetWeightKg: netKg,
      batchCartonsCount: cartons,
      batchConesCount: cones,
      batchRawMaterialsCostRials: Math.round(netKg * unitCogm),
      batchDirectLaborCostRials: 0,
      batchFactoryOverheadCostRials: 0,
      batchTotalCogmRials: Math.round(netKg * unitCogm)
    };
  }

  const evaluatedComponents: EvaluatedBomComponentResult[] = [];
  let rawMaterialsCostPerKgRials = 0;
  let batchRawMaterialsCostRials = 0;

  for (const comp of bom.components) {
    const matchedItem = resolveComponentDefinedItem(comp, items);
    const liveInfo = matchedItem ? waccMap.get(matchedItem.id) : undefined;
    const basis: ErpBomConsumptionBasis = comp.consumptionBasis || 'PER_KG_NET';
    const wastePct = Math.max(0, Number(comp.wastePercent ?? 0));
    const wasteMultiplier = 1 + wastePct / 100;

    let inputVal = Number(comp.qtyPerKgOutput || 0);
    if (basis === 'PERCENT_OF_NET') {
      inputVal = Number(comp.consumptionPercent ?? (comp.qtyPerKgOutput <= 5 ? comp.qtyPerKgOutput * 100 : comp.qtyPerKgOutput));
    }

    let effectiveQtyPerKgOutput = 0;
    let batchConsumedQty = 0;

    if (basis === 'PER_KG_NET') {
      effectiveQtyPerKgOutput = Number((inputVal * wasteMultiplier).toFixed(5));
      batchConsumedQty = Number((netKg * effectiveQtyPerKgOutput).toFixed(3));
    } else if (basis === 'PERCENT_OF_NET') {
      effectiveQtyPerKgOutput = Number(((inputVal / 100) * wasteMultiplier).toFixed(5));
      batchConsumedQty = Number((netKg * effectiveQtyPerKgOutput).toFixed(3));
    } else if (basis === 'PER_CARTON') {
      const perCarton = inputVal * wasteMultiplier;
      batchConsumedQty = Number((cartons * perCarton).toFixed(3));
      effectiveQtyPerKgOutput =
        netKg > 0 ? Number((batchConsumedQty / netKg).toFixed(5)) : Number((perCarton / stdCartonNetKg).toFixed(5));
    } else if (basis === 'PER_CONE') {
      const perCone = inputVal * wasteMultiplier;
      batchConsumedQty = Number((cones * perCone).toFixed(3));
      effectiveQtyPerKgOutput =
        netKg > 0
          ? Number((batchConsumedQty / netKg).toFixed(5))
          : Number(((perCone * stdConesPerCarton) / stdCartonNetKg).toFixed(5));
    }

    let waccUnitCostRials = 0;
    let costSource: 'WACC_WAREHOUSE' | 'ITEM_BASE_COST' | 'BOM_MANUAL' = 'BOM_MANUAL';
    const rawCompUnitCost = Number(comp.unitCostRials || 0);
    const safeCompUnitCost = isLikelyCorruptedSayanUnitCost(rawCompUnitCost, matchedItem || { code: comp.itemCode || '', category: 'RAW_MATERIAL', sayanOrigin: true })
      ? 0
      : Math.round(rawCompUnitCost);
    const rawItemUnitCost = Number(matchedItem?.unitCost || 0);
    const safeItemUnitCost = isLikelyCorruptedSayanUnitCost(rawItemUnitCost, matchedItem)
      ? 0
      : Math.round(rawItemUnitCost);

    if (liveInfo && liveInfo.waccUnitCostRials > 0 && !isLikelyCorruptedSayanUnitCost(liveInfo.waccUnitCostRials, matchedItem)) {
      waccUnitCostRials = liveInfo.waccUnitCostRials;
      costSource = liveInfo.costSource;
    } else if (safeCompUnitCost > 0) {
      waccUnitCostRials = safeCompUnitCost;
      costSource = 'BOM_MANUAL';
    } else if (safeItemUnitCost > 0) {
      waccUnitCostRials = safeItemUnitCost;
      costSource = 'ITEM_BASE_COST';
    }

    const costPerKgOutputRials = Math.round(effectiveQtyPerKgOutput * waccUnitCostRials);
    const batchTotalCostRials = Math.round(batchConsumedQty * waccUnitCostRials);

    rawMaterialsCostPerKgRials += costPerKgOutputRials;
    batchRawMaterialsCostRials += batchTotalCostRials;

    const prodStock = liveInfo ? liveInfo.productionWhStockQty : 0;
    const totalStock = liveInfo ? liveInfo.totalCompanyStockQty : Number(matchedItem?.stockQty || 0);

    evaluatedComponents.push({
      componentId: comp.id,
      itemId: matchedItem?.id || comp.itemId || '',
      itemCode: matchedItem?.code || comp.itemCode || '',
      itemName: matchedItem?.name || comp.itemName || '',
      isDefinedItem: Boolean(matchedItem),
      category: comp.category || 'RAW_MATERIAL',
      consumptionBasis: basis,
      inputQtyOrPercent: inputVal,
      wastePercent: wastePct,
      unit: matchedItem?.unit || comp.unit || 'کیلوگرم',
      effectiveQtyPerKgOutput,
      batchConsumedQty,
      waccUnitCostRials,
      costSource,
      costPerKgOutputRials,
      batchTotalCostRials,
      productionWhStockQty: prodStock,
      totalCompanyStockQty: totalStock,
      hasSufficientProdWhStock: prodStock >= batchConsumedQty
    });
  }

  const directLaborPerKgRials = Math.max(0, Math.round(Number(bom.directLaborPerKg || 0)));
  const factoryOverheadPerKgRials = Math.max(0, Math.round(Number(bom.factoryOverheadPerKg || 0)));
  const cogmPerKgRials = rawMaterialsCostPerKgRials + directLaborPerKgRials + factoryOverheadPerKgRials;

  const batchDirectLaborCostRials = Math.round(netKg * directLaborPerKgRials);
  const batchFactoryOverheadCostRials = Math.round(netKg * factoryOverheadPerKgRials);
  const batchTotalCogmRials = batchRawMaterialsCostRials + batchDirectLaborCostRials + batchFactoryOverheadCostRials;

  return {
    components: evaluatedComponents,
    rawMaterialsCostPerKgRials,
    directLaborPerKgRials,
    factoryOverheadPerKgRials,
    cogmPerKgRials,
    batchNetWeightKg: netKg,
    batchCartonsCount: cartons,
    batchConesCount: cones,
    batchRawMaterialsCostRials,
    batchDirectLaborCostRials,
    batchFactoryOverheadCostRials,
    batchTotalCogmRials
  };
}

export function buildWarehouseAccountingVoucher(params: {
  nextVoucherNo: number;
  dateJalali: string;
  createdBy: string;
  description: string;
  totalValueRials: number;
  mode: 'PRODUCTION_RECEIPT' | 'PURCHASE_RECEIPT' | 'SALES_COGS' | 'OPENING_INVENTORY' | 'ADJUSTMENT';
  warehouseName?: string;
}): ErpVoucher {
  const amt = Math.max(0, Math.round(params.totalValueRials));
  const whLabel = params.warehouseName || 'انبار مرکزی';
  const lines: ErpVoucherLine[] = [];

  if (params.mode === 'PRODUCTION_RECEIPT') {
    lines.push(
      {
        id: `vl_wh1_${Date.now()}`,
        accountCode: '1103',
        accountTitle: 'موجودی مواد و کالا (محصول نهایی)',
        tafziliName: whLabel,
        debit: amt,
        credit: 0,
        description: params.description
      },
      {
        id: `vl_wh2_${Date.now()}`,
        accountCode: '6101',
        accountTitle: 'بهای تولید در جریان / جذب تولید',
        tafziliName: whLabel,
        debit: 0,
        credit: amt,
        description: params.description
      }
    );
  } else if (params.mode === 'PURCHASE_RECEIPT') {
    lines.push(
      {
        id: `vl_wh1_${Date.now()}`,
        accountCode: '1103',
        accountTitle: 'موجودی مواد اولیه و کالا',
        tafziliName: whLabel,
        debit: amt,
        credit: 0,
        description: params.description
      },
      {
        id: `vl_wh2_${Date.now()}`,
        accountCode: '2101',
        accountTitle: 'حساب‌های پرداختنی تجاری',
        tafziliName: whLabel,
        debit: 0,
        credit: amt,
        description: params.description
      }
    );
  } else if (params.mode === 'SALES_COGS') {
    lines.push(
      {
        id: `vl_wh1_${Date.now()}`,
        accountCode: '60',
        accountTitle: 'بهای تمام‌شده کالای فروش‌رفته',
        tafziliName: whLabel,
        debit: amt,
        credit: 0,
        description: params.description
      },
      {
        id: `vl_wh2_${Date.now()}`,
        accountCode: '1103',
        accountTitle: 'موجودی مواد و کالا',
        tafziliName: whLabel,
        debit: 0,
        credit: amt,
        description: params.description
      }
    );
  } else if (params.mode === 'OPENING_INVENTORY') {
    lines.push(
      {
        id: `vl_wh1_${Date.now()}`,
        accountCode: '1103',
        accountTitle: 'موجودی مواد و کالا (ابتدای دوره)',
        tafziliName: whLabel,
        debit: amt,
        credit: 0,
        description: params.description
      },
      {
        id: `vl_wh2_${Date.now()}`,
        accountCode: '3101',
        accountTitle: 'تراز افتتاحیه دوره مالی',
        tafziliName: whLabel,
        debit: 0,
        credit: amt,
        description: params.description
      }
    );
  } else {
    lines.push(
      {
        id: `vl_wh1_${Date.now()}`,
        accountCode: '1103',
        accountTitle: 'موجودی مواد و کالا (تعدیل انبار)',
        tafziliName: whLabel,
        debit: amt,
        credit: 0,
        description: params.description
      },
      {
        id: `vl_wh2_${Date.now()}`,
        accountCode: '70',
        accountTitle: 'کسر و اضافات انبار',
        tafziliName: whLabel,
        debit: 0,
        credit: amt,
        description: params.description
      }
    );
  }

  return {
    id: `vch_wh_${Date.now()}`,
    voucherNo: params.nextVoucherNo,
    dateJalali: params.dateJalali,
    type: 'PRODUCTION',
    status: 'FINALIZED',
    description: params.description,
    createdBy: params.createdBy,
    createdAt: Date.now(),
    lines
  };
}
