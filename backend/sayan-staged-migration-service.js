import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { getDb } from './db-manager.js';
import { querySayanDirect } from './sayan-parts-service.js';
import {
  getFyCodeForGregorianDate,
  getTodayTehranGregorian,
  gregorianToShamsiStr,
  buildSayanOpFlagsCte
} from './sayan-goods-turnover-service.js';
import {
  isGuidLike,
  isValidSayanItemCode,
  isValidSayanItemName,
  sanitizeErpStateCollections
} from './erp-state-sanitizer.js';
import {
  MAJOR_CATEGORY_NAMES,
  STANDARD_GROUP_NAMES,
  PARTS_SUBGROUP_NAMES,
  WAREHOUSE_GROUP_DEFS,
  resolveSayanWarehouseOpMeta,
  importSayanReportsWarehousesAndStockIntoErp
} from './sayan-erp-warehouse-import-service.js';
import {
  classifySayanProductionOp,
  SAYAN_PRODUCTION_OP_DEFS,
  discoverRealSayanProductionLinesFromSql,
  importSayanProductionIntoErp
} from './sayan-erp-production-import-service.js';
import {
  SAYAN_VOUCHER_TYPE_MAP,
  SAYAN_SOURCE_MODULE_MAP,
  importSayanAccountingIntoErp
} from './sayan-erp-accounting-import-service.js';
import {
  assertSafeSayanReadOnlySql,
  buildDefaultMappingProfiles,
  discoverLiveSayanSchemaBlueprint,
  formatSchemaBlueprintReport
} from './sayan-schema-discovery-service.js';

export {
  assertSafeSayanReadOnlySql,
  buildDefaultMappingProfiles,
  discoverLiveSayanSchemaBlueprint,
  formatSchemaBlueprintReport
};

const inferWarehouseType = (code, name = '') => {
  const c = String(code || '').trim();
  const n = String(name || '').replace(/ي/g, 'ی').replace(/ك/g, 'ک').toLowerCase();
  if (c === '12' || n.includes('تولید') || n.includes('پای خط') || n.includes('سالن')) return 'PRODUCTION_FLOOR';
  if (c === '13' || n.includes('ضایعات') || n.includes('پرت')) return 'WASTE';
  if (c === '14' || c === '18' || n.includes('قطعات') || n.includes('ملزومات') || n.includes('بسته')) return 'PACKAGING';
  if (n.includes('مواد اولیه')) return 'RAW_MATERIAL';
  return 'FINISHED_YARN';
};

const inferItemCategory = (itemCode = '', hintName = '') => {
  const c = String(itemCode || '').trim();
  const n = String(hintName || '').replace(/ي/g, 'ی').replace(/ك/g, 'ک').toLowerCase();
  if (c.startsWith('05') || n.includes('ضایعات')) return 'WASTE';
  if (c.startsWith('02') || c.startsWith('03') || n.includes('بسته') || n.includes('کارتن') || n.includes('دوک') || n.includes('قطعات')) return 'PACKAGING';
  if (c.startsWith('01') || n.includes('مواد اولیه') || n.includes('چیپس') || n.includes('poy')) return 'RAW_MATERIAL';
  return 'FINISHED_YARN';
};

const inferItemUnit = (itemCode = '', groupCode = '', unitFromSql = '', itemName = '') => {
  const u = String(unitFromSql || '').trim();
  if (u && !isGuidLike(u)) return u;
  const g = String(groupCode || '');
  const c = String(itemCode || '');
  const n = String(itemName || '').replace(/ي/g, 'ی').replace(/ك/g, 'ک');
  if (g === '0203' || g === '0209' || n.includes('روغن')) return 'لیتر';
  if (g === '0204' || g === '0206' || g === '0207') return 'کیلوگرم';
  if (c.startsWith('02') || c.startsWith('03')) return 'عدد';
  return 'کیلوگرم';
};

/**
 * Step-by-Step Isolated Sayan -> Delkam 10-Stage Migration Workbench (مرکز کشف و کانورت ۱۰ مرحله‌ای سایان)
 *
 * Strictly READ-ONLY against Sayan SQL Server (`WITH (NOLOCK)` SELECT queries only).
 * Every stage follows Schema Scan -> Editable Bidirectional Mapping -> Live Preview -> Confirm (Commit):
 *   1. `commodity_groups`     — Hierarchical commodity group tree
 *   2. `items`                — Real Sayan items linked strictly to Stage-1 groups
 *   3. `warehouses`           — Real STR_TBL_001 warehouses with checkboxes & types
 *   4. `warehouse_docs`       — Active-FY warehouse docs & stock balances
 *   5. `cartons_weighbridge`  — Carton serials, barcodes & weighbridge records
 *   6. `production`           — Production lines, BOMs & active-FY production vouchers
 *   7. `sales_orders_trade`   — Sales orders, exit remittances & purchase/sales invoices
 *   8. `accounting`           — Chart of Accounts (کل/معین/تفصیل), parties & balanced FY vouchers
 *   9. `treasury_cheques`     — Banks, cashboxes, cheque books & treasury receipts/payments
 *  10. `payroll_fixed_assets` — Employees, payroll slips & fixed assets
 */

export const STAGED_MIGRATION_STAGE_IDS = [
  'commodity_groups',
  'items',
  'warehouses',
  'warehouse_docs',
  'cartons_weighbridge',
  'production',
  'sales_orders_trade',
  'accounting',
  'treasury_cheques',
  'payroll_fixed_assets'
];

const toEnDigits = (s) =>
  String(s ?? '')
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));

const safeTrim = (v) => (v === null || v === undefined ? '' : String(v).trim());
const safeNum = (v, fallback = 0) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};
const round3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;

const normalizePersian = (s) =>
  toEnDigits(String(s ?? ''))
    .replace(/[\u064B-\u065F\u0670]/g, '')
    .replace(/\u064A/g, '\u06CC')
    .replace(/\u0643/g, '\u06A9')
    .replace(/\u200C/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const hasPersianChars = (s) => /[\u0600-\u06FF]/.test(String(s || ''));

const normalizeSayanCode = (raw) => {
  let c = toEnDigits(safeTrim(raw));
  if (!c) return '';
  if (c.startsWith('17') && c.length >= 4 && /^\d+$/.test(c)) {
    c = c.slice(2);
  }
  return c;
};

const normalizeQueryRows = (raw) => {
  if (Array.isArray(raw)) return raw;
  if (raw && Array.isArray(raw.recordset)) return raw.recordset;
  if (raw && Array.isArray(raw.rows)) return raw.rows;
  return [];
};

const sleepMs = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const querySayanSafe = async (db, sql, timeoutMs = 45000, maxRetries = 3) => {
  let attempt = 0;
  let lastErr = null;
  while (attempt <= maxRetries) {
    try {
      const res = await querySayanDirect(db, sql, timeoutMs);
      return normalizeQueryRows(res);
    } catch (err) {
      lastErr = err;
      const msg = String(err?.message || err || '');
      const isRetryable =
        err?.name === 'TimeoutError' ||
        err?.name === 'AbortError' ||
        msg.includes('مهلت زمان') ||
        msg.includes('429') ||
        msg.toLowerCase().includes('timeout') ||
        msg.toLowerCase().includes('timed out') ||
        msg.toLowerCase().includes('econnreset') ||
        msg.toLowerCase().includes('socket hang up') ||
        msg.includes('502') ||
        msg.includes('503') ||
        msg.includes('504');
      if (!isRetryable || attempt >= maxRetries) throw err;
      await sleepMs(Math.min(5000, 800 * Math.pow(2, attempt)));
      attempt++;
    }
  }
  throw lastErr;
};

const resolveShamsiYearForFy = (fyCode) => {
  const n = Number(fyCode);
  if (!Number.isInteger(n) || n < 1 || n > 30) return '1405';
  return String(1401 + n);
};

/**
 * Resolves active Sayan fiscal year code from live STR_TBL_010 / ACT_TBL_008 row distribution.
 */
export const resolveLiveActiveFyCode = async (db, requestedFy = null) => {
  const explicit = parseInt(toEnDigits(String(requestedFy ?? '')), 10);
  if (Number.isInteger(explicit) && explicit >= 1 && explicit <= 30) {
    return { fyCode: explicit, shamsiYear: resolveShamsiYearForFy(explicit), source: 'explicit' };
  }
  const fallbackFy = getFyCodeForGregorianDate(getTodayTehranGregorian());
  try {
    const rows = await querySayanSafe(
      db,
      `
      SELECT TOP 10
        Field_004 AS FyCode,
        COUNT(*) AS DocCount,
        MAX(Field_008) AS MaxDate
      FROM STR_TBL_010 WITH (NOLOCK)
      WHERE Field_018 = 1 AND Field_004 IS NOT NULL
      GROUP BY Field_004
      ORDER BY Field_004 DESC
      `,
      15000
    );
    const valid = (rows || [])
      .map((r) => ({ fy: parseInt(toEnDigits(String(r.FyCode ?? '')), 10), cnt: Number(r.DocCount || 0) }))
      .filter((x) => Number.isInteger(x.fy) && x.fy >= 1 && x.fy <= 30 && x.cnt > 0);
    if (valid.length > 0) {
      const exactToday = valid.find((x) => x.fy === fallbackFy);
      const chosen = exactToday || valid[0];
      return { fyCode: chosen.fy, shamsiYear: resolveShamsiYearForFy(chosen.fy), source: 'sayan_live' };
    }
  } catch {
    // fallback below
  }
  return { fyCode: fallbackFy, shamsiYear: resolveShamsiYearForFy(fallbackFy), source: 'calendar_fallback' };
};

// ============================================================================
// STAGE 1: PURE COMMODITY GROUP TREE BUILDER (FIXES 402 FLAT GROUPS & کش TREE!)
// ============================================================================

/**
 * Cleans and resolves parent-child pointers on any candidate commodity group list,
 * breaks cycles, and guarantees ZERO polluted flat groups (e.g. code='160 POY سفید').
 */
const finalizeCleanCommodityGroupTree = (rawNodes = []) => {
  const byId = new Map();
  const byCode = new Map();

  for (const node of rawNodes) {
    if (!node) continue;
    const code = safeTrim(node.code);
    const name = safeTrim(node.name);
    if (!code || !name || isGuidLike(code) || isGuidLike(name)) continue;
    // STRICT GUARD: never accept Persian text as a group code (the root cause of 'گروه 160 POY سفید')
    if (hasPersianChars(code)) continue;
    const id = node.id || `grp_sayan_${code}`;
    const clean = {
      id,
      code,
      name,
      parentId: node.parentId || null,
      parentCode: node.parentCode || null,
      levelDepth: Number(node.levelDepth || 1),
      unitCode: node.unitCode || undefined,
      unitName: node.unitName || undefined,
      sayanOrigin: true,
      sayanSourceTable: node.sayanSourceTable || undefined,
      isActive: true,
      description: node.description || 'گروه کالایی رسمی سایان'
    };
    byId.set(id, clean);
    byCode.set(code, clean);
  }

  // Resolve parentId safely (either direct id match or parentCode match) and remove broken/cyclic parent refs
  let orphanParentsFixed = 0;
  for (const node of byId.values()) {
    let parent = null;
    if (node.parentId && byId.has(node.parentId)) {
      parent = byId.get(node.parentId);
    } else if (node.parentCode && byCode.has(node.parentCode)) {
      parent = byCode.get(node.parentCode);
    }
    if (parent && parent.id !== node.id) {
      node.parentId = parent.id;
      node.parentCode = parent.code;
    } else {
      if (node.parentId || node.parentCode) orphanParentsFixed++;
      node.parentId = null;
      node.parentCode = null;
    }
  }

  // Break any cycle & compute exact levelDepth from root
  let maxDepth = 0;
  for (const node of byId.values()) {
    const visited = new Set([node.id]);
    let cur = node;
    let depth = 1;
    while (cur.parentId && byId.has(cur.parentId)) {
      if (visited.has(cur.parentId)) {
        cur.parentId = null;
        cur.parentCode = null;
        break;
      }
      visited.add(cur.parentId);
      cur = byId.get(cur.parentId);
      depth++;
    }
    node.levelDepth = depth;
    if (depth > maxDepth) maxDepth = depth;
  }

  const list = Array.from(byId.values()).sort((a, b) => {
    if (a.levelDepth !== b.levelDepth) return a.levelDepth - b.levelDepth;
    return a.code.localeCompare(b.code, 'en', { numeric: true });
  });

  const rootCount = list.filter((g) => !g.parentId).length;
  const subGroupCount = list.length - rootCount;

  return {
    groups: list,
    stats: {
      total: list.length,
      rootCount,
      subGroupCount,
      maxDepth,
      orphanParentsFixed
    }
  };
};

/**
 * Strategy A: IND_TBL_002 authentic industrial commodity tree (e.g. کش -> کش 110 -> کش 110 سفید uv)
 * Fixes the historical bug where Field_008 was null/empty or Field_009 pointed to Field_001 instead of Field_008!
 */
export const buildInd02CommodityGroupTree = (ind02Rows = []) => {
  const parsed = [];
  const byRowPk = new Map();
  const byField008 = new Map();
  const byField004 = new Map();

  for (const r of ind02Rows || []) {
    if (!r || typeof r !== 'object') continue;
    const pk = toEnDigits(safeTrim(r.RowId ?? r.Field_001));
    const title = safeTrim(r.GroupName ?? r.Field_003);
    const code08 = toEnDigits(safeTrim(r.GroupCode ?? r.Field_008));
    const parent09 = toEnDigits(safeTrim(r.ParentCode ?? r.Field_009));
    const parent02 = toEnDigits(safeTrim(r.ParentIdCol ?? r.Field_002));
    const altCode04 = toEnDigits(safeTrim(r.AltCode ?? r.Field_004));

    if (!title || isGuidLike(title) || /^\d+$/.test(title)) continue;
    // Skip corrupted rows whose explicit code column itself contains Persian text (never fall back to pk to mask bad rows)
    if (code08 && hasPersianChars(code08)) continue;

    // Clean non-Persian canonical code: prefer numeric/alphanumeric Field_008, then Field_004, then pk (Field_001)
    const cleanCode =
      code08 && !isGuidLike(code08)
        ? code08
        : altCode04 && !hasPersianChars(altCode04) && !isGuidLike(altCode04)
        ? altCode04
        : pk && !hasPersianChars(pk)
        ? pk
        : '';
    if (!cleanCode) continue;

    const entry = {
      pk,
      code08,
      altCode04,
      cleanCode,
      id: `grp_sayan_ind_${cleanCode}`,
      name: title,
      parent09: parent09 && parent09 !== '0' && parent09 !== '-1' ? parent09 : '',
      parent02: parent02 && parent02 !== '0' && parent02 !== '-1' ? parent02 : ''
    };
    parsed.push(entry);
    if (pk) byRowPk.set(pk, entry);
    if (code08 && !hasPersianChars(code08)) byField008.set(code08, entry);
    if (altCode04 && !hasPersianChars(altCode04)) byField004.set(altCode04, entry);
  }

  // Resolve parent by checking Field_009 against Field_008, Field_001, Field_004; then fallback to Field_002 against Field_001/Field_008;
  // then prefix hierarchy if numeric codes have strict 2-digit prefix parents (e.g. 1201 -> 12).
  const rawNodes = [];
  for (const e of parsed) {
    let parentEntry = null;
    if (e.parent09) {
      parentEntry = byField008.get(e.parent09) || byRowPk.get(e.parent09) || byField004.get(e.parent09) || null;
    }
    if (!parentEntry && e.parent02 && e.parent02 !== e.pk) {
      parentEntry = byRowPk.get(e.parent02) || byField008.get(e.parent02) || null;
    }
    if (!parentEntry && /^\d{4,}$/.test(e.cleanCode)) {
      for (let len = e.cleanCode.length - 2; len >= 2; len -= 2) {
        const pref = e.cleanCode.slice(0, len);
        if (byField008.has(pref)) {
          parentEntry = byField008.get(pref);
          break;
        }
      }
    }
    if (parentEntry && parentEntry.id === e.id) parentEntry = null;

    rawNodes.push({
      id: e.id,
      code: e.cleanCode,
      name: e.name,
      parentId: parentEntry ? parentEntry.id : null,
      parentCode: parentEntry ? parentEntry.cleanCode : null,
      sayanSourceTable: 'IND_TBL_002',
      description: 'درخت گروه‌بندی صنعتی سایان (IND_TBL_002)'
    });
  }

  return finalizeCleanCommodityGroupTree(rawNodes);
};

/**
 * Strategy B: GNR_TBL_003 hierarchical numeric coding tree (2-digit major -> 4-digit group -> 6-digit subgroup)
 * Enriched with canonical Persian names and ACT_TBL_007 (17*) titles when GNR_TBL_003 lacks a parent label.
 */
export const buildGnr03CommodityGroupTree = ({
  gnr03Rows = [],
  act07Rows = [],
  unitNameByCode = new Map()
}) => {
  const titleByCode = new Map();
  const unitByCode = new Map();

  for (const r of act07Rows || []) {
    const rawFull = toEnDigits(safeTrim(r.FullCode ?? r.Field_003));
    const title = safeTrim(r.Title ?? r.Field_006);
    if (!rawFull.startsWith('17') || rawFull.length <= 2) continue;
    const stripped = rawFull.slice(2);
    if (!/^\d{2,6}$/.test(stripped) || !title || isGuidLike(title) || /^\d+$/.test(title)) continue;
    titleByCode.set(stripped, title);
  }

  for (const r of gnr03Rows || []) {
    const code = normalizeSayanCode(r.GroupCode ?? r.Field_003);
    const title = safeTrim(r.GroupName ?? r.Field_008 ?? r.Field_004);
    const uCode = toEnDigits(safeTrim(r.UnitCode ?? r.Field_007));
    if (!/^\d{2,6}$/.test(code) || !title || isGuidLike(title) || /^\d+$/.test(title)) continue;
    titleByCode.set(code, title);
    if (uCode) unitByCode.set(code, uCode);
  }

  const rawNodesMap = new Map();
  const ensurePrefixNode = (code) => {
    if (!/^\d{2,6}$/.test(code)) return;
    if (rawNodesMap.has(code)) return;
    let parentCode = null;
    if (code.length === 4) {
      parentCode = code.slice(0, 2);
      ensurePrefixNode(parentCode);
    } else if (code.length === 6) {
      parentCode = code.slice(0, 4);
      ensurePrefixNode(parentCode);
    } else if (code.length === 3 || code.length === 5) {
      parentCode = code.slice(0, code.length - 1);
      if (parentCode.length >= 2) ensurePrefixNode(parentCode);
      else parentCode = null;
    }

    const name =
      titleByCode.get(code) ||
      PARTS_SUBGROUP_NAMES[code] ||
      STANDARD_GROUP_NAMES[code] ||
      (code.length === 2 ? MAJOR_CATEGORY_NAMES[code] : '') ||
      `گروه ${code}`;
    const uCode = unitByCode.get(code) || '';
    const uName = unitNameByCode.get(uCode) || '';

    rawNodesMap.set(code, {
      id: `grp_sayan_${code}`,
      code,
      name,
      parentId: parentCode ? `grp_sayan_${parentCode}` : null,
      parentCode,
      unitCode: uCode || undefined,
      unitName: uName || undefined,
      sayanSourceTable: 'GNR_TBL_003',
      description: 'درخت کدینگ کالایی سایان (GNR_TBL_003)'
    });
  };

  for (const code of titleByCode.keys()) {
    ensurePrefixNode(code);
  }

  return finalizeCleanCommodityGroupTree(Array.from(rawNodesMap.values()));
};

/**
 * Strategy C: ACT_TBL_007 (17*) pure accounting inventory hierarchy tree
 */
export const buildAct07InventoryGroupTree = (act07Rows = []) => {
  const parentSet = new Set();
  const rows = [];

  for (const r of act07Rows || []) {
    const full = toEnDigits(safeTrim(r.FullCode ?? r.Field_003));
    const grp = toEnDigits(safeTrim(r.ParentCode ?? r.Field_004));
    const title = safeTrim(r.Title ?? r.Field_006);
    if (!full.startsWith('17') || full.length <= 2) continue;
    if (!title || isGuidLike(title) || /^\d+$/.test(title)) continue;
    if (grp.startsWith('17') && grp.length > 2) parentSet.add(grp);
    rows.push({ full, grp, title });
  }

  const rawNodes = [];
  for (const r of rows) {
    const stripped = r.full.slice(2);
    if (!/^\d{2,6}$/.test(stripped) && !parentSet.has(r.full)) continue;
    const parentStripped =
      r.grp.startsWith('17') && r.grp.length > 2
        ? r.grp.slice(2)
        : stripped.length > 2
        ? stripped.slice(0, stripped.length - 2)
        : null;
    rawNodes.push({
      id: `grp_sayan_${stripped}`,
      code: stripped,
      name: r.title,
      parentId: parentStripped ? `grp_sayan_${parentStripped}` : null,
      parentCode: parentStripped || null,
      sayanSourceTable: 'ACT_TBL_007',
      description: 'درخت تفصیلی موجودی کالا سایان (ACT_TBL_007 - 17*)'
    });
  }

  return finalizeCleanCommodityGroupTree(rawNodes);
};

/**
 * Master Stage-1 Tree Selector: builds all 3 authentic Sayan group trees, inspects hierarchy quality,
 * and returns the selected clean tree + comparison stats for transparent user inspection in Preview!
 */
export const buildSayanCommodityGroupsPreviewData = ({
  sourceMode = 'auto',
  gnr03Rows = [],
  ind02Rows = [],
  act07Rows = [],
  unitNameByCode = new Map()
}) => {
  const gnrTree = buildGnr03CommodityGroupTree({ gnr03Rows, act07Rows, unitNameByCode });
  const indTree = buildInd02CommodityGroupTree(ind02Rows);
  const actTree = buildAct07InventoryGroupTree(act07Rows);

  const candidates = {
    gnr03_coding: gnrTree,
    ind02_tree: indTree,
    act07_17: actTree
  };

  let effectiveSource = sourceMode;
  if (!candidates[effectiveSource]) {
    // Auto-select the cleanest true multi-level hierarchy (high subgroup-to-root ratio, never a flat 400-root dump!)
    const scoreTree = (t) => {
      if (!t || t.stats.total === 0) return -1;
      const ratio = t.stats.rootCount > 0 ? t.stats.subGroupCount / t.stats.rootCount : 0;
      const depthBonus = t.stats.maxDepth >= 2 ? 100 : 0;
      const cleanRootBonus = t.stats.rootCount <= 40 ? 60 : t.stats.rootCount <= 80 ? 20 : -50;
      return depthBonus + cleanRootBonus + Math.min(80, ratio * 15) + Math.min(40, t.stats.total / 10);
    };
    const ranked = [
      { key: 'gnr03_coding', score: scoreTree(gnrTree) + (gnrTree.stats.total > 0 ? 15 : 0) },
      { key: 'ind02_tree', score: scoreTree(indTree) },
      { key: 'act07_17', score: scoreTree(actTree) }
    ].sort((a, b) => b.score - a.score);
    effectiveSource = ranked[0].score > 0 ? ranked[0].key : 'gnr03_coding';
  }

  const chosen = candidates[effectiveSource] || gnrTree;

  return {
    effectiveSource,
    requestedSource: sourceMode,
    groups: chosen.groups,
    stats: chosen.stats,
    availableSources: [
      {
        id: 'gnr03_coding',
        label: 'کدینگ رسمی کالایی انبار (GNR_TBL_003)',
        ...gnrTree.stats
      },
      {
        id: 'ind02_tree',
        label: 'درخت گروه‌بندی صنعتی (IND_TBL_002)',
        ...indTree.stats
      },
      {
        id: 'act07_17',
        label: 'درخت تفصیلی انبار حسابداری (ACT_TBL_007 - 17*)',
        ...actTree.stats
      }
    ]
  };
};

// ============================================================================
// STAGE 2: PURE ITEMS EXTRACTOR (LINKED STRICTLY TO CONFIRMED STAGE-1 GROUPS!)
// ============================================================================

export const buildSayanItemsPreviewData = ({
  confirmedGroups = [],
  str04Rows = [],
  ind22Rows = [],
  gnr03ItemRows = [],
  ind21Rows = [],
  gnr07BarcodeRows = [],
  unitNameByCode = new Map()
}) => {
  const groupByCode = new Map();
  const groupById = new Map();
  for (const g of confirmedGroups || []) {
    if (!g) continue;
    const code = safeTrim(g.code);
    if (code) groupByCode.set(code, g);
    if (g.id) groupById.set(String(g.id), g);
  }

  const ind21GroupCodeByItemCode = new Map();
  for (const r of ind21Rows || []) {
    const itemCode = toEnDigits(safeTrim(r.ItemCode ?? r.Field_004));
    const grpCode = toEnDigits(safeTrim(r.GroupCode ?? r.Field_003));
    if (isValidSayanItemCode(itemCode) && grpCode) {
      ind21GroupCodeByItemCode.set(itemCode, grpCode);
    }
  }

  const barcodeByItemCode = new Map();
  for (const r of gnr07BarcodeRows || []) {
    const code = normalizeSayanCode(r.ItemCode ?? r.Field_003);
    const bc = safeTrim(r.Barcode ?? r.Field_005 ?? r.Field_006);
    if (isValidSayanItemCode(code) && bc && !isGuidLike(bc) && bc !== code) {
      barcodeByItemCode.set(code, bc);
    }
  }

  const resolveMatchingGroup = (itemCode) => {
    const indGrpCode = ind21GroupCodeByItemCode.get(itemCode);
    if (indGrpCode) {
      const byInd = groupByCode.get(indGrpCode) || groupById.get(`grp_sayan_ind_${indGrpCode}`) || groupById.get(`grp_sayan_${indGrpCode}`);
      if (byInd) return byInd;
    }
    // Longest numeric prefix match against confirmed Stage-1 groups (6 -> 4 -> 2)
    for (const len of [6, 5, 4, 3, 2]) {
      if (itemCode.length > len) {
        const pref = itemCode.slice(0, len);
        const match = groupByCode.get(pref) || groupById.get(`grp_sayan_${pref}`) || groupById.get(`grp_sayan_ind_${pref}`);
        if (match) return match;
      }
    }
    return null;
  };

  const itemMap = new Map();
  const upsertCandidate = (rawCode, rawName, rawUnitCode = '', priority = 1) => {
    const code = normalizeSayanCode(rawCode);
    if (!isValidSayanItemCode(code)) return;
    // Skip short 2-4 digit group headers that aren't leaf items
    if (/^\d{1,4}$/.test(code) && groupByCode.has(code)) return;
    const cleanName = safeTrim(rawName);
    if (!isValidSayanItemName(cleanName, code)) return;

    const existing = itemMap.get(code);
    const unitCode = toEnDigits(safeTrim(rawUnitCode));
    if (existing) {
      if (priority > existing._priority) {
        existing.name = cleanName;
        existing._priority = priority;
      }
      if (unitCode && !existing.unitCode) {
        existing.unitCode = unitCode;
        existing.unit = inferItemUnit(code, code.slice(0, 4), unitNameByCode.get(unitCode), existing.name);
      }
      return;
    }

    const matchedGroup = resolveMatchingGroup(code);
    const unit = inferItemUnit(code, code.slice(0, 4), unitNameByCode.get(unitCode), cleanName);
    const barcode = barcodeByItemCode.get(code) || '';
    const category = inferItemCategory(code, matchedGroup?.name || cleanName);

    itemMap.set(code, {
      id: `itm_sayan_${code}`,
      code,
      name: cleanName,
      category,
      groupId: matchedGroup?.id || null,
      groupCode: matchedGroup?.code || code.slice(0, 4) || code.slice(0, 2),
      groupName: matchedGroup?.name || '',
      unit,
      unitCode: unitCode || undefined,
      isSayanParts: code.startsWith('03'),
      warehouseId: '',
      stockQty: 0,
      stockByWarehouse: {},
      referenceCode: barcode || undefined,
      barcode: barcode || undefined,
      unitCost: 0,
      salesPrice: 0,
      yarnCount: code,
      colorName: '',
      grade: 'A',
      coneWeightGrams: 110,
      cartonWeightGrams: 1450,
      defaultConesPerCarton: 6,
      isActive: true,
      sayanOrigin: true,
      _priority: priority
    });
  };

  // Priority order: STR_TBL_004 (highest) -> IND_TBL_022 -> GNR_TBL_003 (leaf rows len >= 6)
  for (const r of gnr03ItemRows || []) {
    upsertCandidate(r.ItemCode ?? r.Field_003, r.ItemName ?? r.Field_008 ?? r.Field_004, r.UnitCode ?? r.Field_007, 1);
  }
  for (const r of ind22Rows || []) {
    upsertCandidate(r.ItemCode ?? r.Field_005, r.ItemName ?? r.Field_004, r.UnitCode ?? r.Field_006 ?? r.Field_007, 2);
  }
  for (const r of str04Rows || []) {
    upsertCandidate(r.ItemCode ?? r.Field_004, r.ItemName ?? r.Field_003, r.UnitCode ?? '', 3);
  }

  const items = Array.from(itemMap.values())
    .map(({ _priority, ...rest }) => rest)
    .sort((a, b) => a.code.localeCompare(b.code, 'en', { numeric: true }));

  const matchedCount = items.filter((it) => Boolean(it.groupId)).length;
  const unmatchedCount = items.length - matchedCount;
  const byCategory = {};
  for (const it of items) {
    byCategory[it.category] = (byCategory[it.category] || 0) + 1;
  }

  return {
    items,
    stats: {
      total: items.length,
      matchedGroupCount: matchedCount,
      unmatchedGroupCount: unmatchedCount,
      partsItemsCount: items.filter((it) => it.isSayanParts).length,
      byCategory
    }
  };
};

// ============================================================================
// STAGE 3: ALL REAL STR_TBL_001 WAREHOUSES WITH USER CHECKBOXES (ZERO FAKE SEEDS!)
// ============================================================================

export const buildSayanWarehousesPreviewData = ({
  str01Rows = [],
  activityRows = [],
  str27Rows = [],
  confirmedGroups = [],
  confirmedItems = []
}) => {
  const activityByWhCode = new Map();
  for (const r of activityRows || []) {
    const code = toEnDigits(safeTrim(r.WarehouseCode));
    if (!code) continue;
    activityByWhCode.set(code, {
      docsCount: Number(r.DocsCount || 0),
      activeItemsCount: Number(r.ActiveItemsCount || 0)
    });
  }

  const groupByCode = new Map((confirmedGroups || []).map((g) => [safeTrim(g.code), g]));
  const itemByCode = new Map((confirmedItems || []).map((it) => [safeTrim(it.code), it]));
  const assignedGroupsByWh = new Map();
  const assignedItemsByWh = new Map();

  for (const r of str27Rows || []) {
    const whCode = toEnDigits(safeTrim(r.WarehouseCode ?? r.Field_003));
    if (!whCode) continue;
    if (!assignedGroupsByWh.has(whCode)) assignedGroupsByWh.set(whCode, new Set());
    if (!assignedItemsByWh.has(whCode)) assignedItemsByWh.set(whCode, new Set());
    for (const rawTarget of [r.Target1 ?? r.Field_004, r.Target2 ?? r.Field_005]) {
      const tCode = normalizeSayanCode(rawTarget);
      if (!tCode || isGuidLike(tCode)) continue;
      if (groupByCode.has(tCode)) assignedGroupsByWh.get(whCode).add(groupByCode.get(tCode).id);
      if (itemByCode.has(tCode)) assignedItemsByWh.get(whCode).add(itemByCode.get(tCode).id);
    }
  }

  const whMap = new Map();
  for (const r of str01Rows || []) {
    const code = toEnDigits(safeTrim(r.WarehouseCode ?? r.Field_003 ?? r.code));
    if (!code || !/^[A-Za-z0-9_-]{1,16}$/.test(code) || isGuidLike(code)) continue;
    const rawName = safeTrim(r.WarehouseName ?? r.Field_004 ?? r.name);
    if (isGuidLike(rawName)) continue;
    const name = rawName || `انبار ${code}`;
    const isActiveFlag = r.IsActiveFlag === undefined || r.IsActiveFlag === null ? true : Number(r.IsActiveFlag) !== 0;
    const rawLocation = safeTrim(r.LocationCol ?? r.AddressCol ?? r.Field_007 ?? r.Field_008);
    const location = rawLocation && !isGuidLike(rawLocation) && !/^\d+$/.test(rawLocation) ? rawLocation : '';
    const whType = inferWarehouseType(code, name);
    const act = activityByWhCode.get(code) || { docsCount: 0, activeItemsCount: 0 };

    whMap.set(code, {
      id: `wh_sayan_${code}`,
      code,
      name,
      type: whType,
      warehouseGroupId: null,
      location,
      managerName: '',
      isProductionFloor: code === '12' || whType === 'PRODUCTION_FLOOR',
      assignedGroupIds: Array.from(assignedGroupsByWh.get(code) || []),
      assignedItemIds: Array.from(assignedItemsByWh.get(code) || []),
      isActiveInSayan: isActiveFlag,
      docsCountInActiveFy: act.docsCount,
      activeItemsCountInActiveFy: act.activeItemsCount,
      sayanOrigin: true
    });
  }

  const warehouses = Array.from(whMap.values()).sort((a, b) =>
    a.code.localeCompare(b.code, 'en', { numeric: true })
  );

  return {
    warehouses,
    stats: {
      total: warehouses.length,
      activeInSayanCount: warehouses.filter((w) => w.isActiveInSayan).length,
      withActivityCount: warehouses.filter((w) => w.docsCountInActiveFy > 0).length
    }
  };
};

// ============================================================================
// LIVE SAYAN PREVIEW DISPATCHER (100% READ-ONLY — ZERO WRITES TO DELKAM!)
// ============================================================================

const fetchUnitLookup = async (db) => {
  const unitNameByCode = new Map([
    ['11', 'عدد'],
    ['12', 'کیلوگرم'],
    ['13', 'متر'],
    ['14', 'لیتر'],
    ['15', 'بسته']
  ]);
  const rows = await querySayanSafe(
    db,
    `SELECT RTRIM(LTRIM(CAST(Field_006 AS NVARCHAR(32)))) AS UnitCode, RTRIM(LTRIM(CAST(Field_003 AS NVARCHAR(64)))) AS UnitName FROM GNR_TBL_002 WITH (NOLOCK)`,
    15000
  ).catch(() => []);
  for (const r of rows) {
    const c = toEnDigits(safeTrim(r.UnitCode));
    const n = safeTrim(r.UnitName);
    if (c && n && !isGuidLike(n)) unitNameByCode.set(c, n);
  }
  return unitNameByCode;
};

export const previewSayanStage = async ({
  db: dbArg = null,
  stage,
  erpState,
  options = {}
}) => {
  const db = dbArg || getDb();
  if (!STAGED_MIGRATION_STAGE_IDS.includes(stage)) {
    throw new Error(`مرحله نامعتبر است: ${stage}`);
  }

  const fyInfo = await resolveLiveActiveFyCode(db, options.fiscalYear);
  const { fyCode, shamsiYear } = fyInfo;

  // STAGE 1: COMMODITY GROUPS TREE
  if (stage === 'commodity_groups') {
    const sourceMode = safeTrim(options.sourceMode) || 'auto';
    const [unitNameByCode, gnr03Rows, ind02Rows, act07Rows] = await Promise.all([
      fetchUnitLookup(db),
      querySayanSafe(
        db,
        `
        SELECT
          RTRIM(LTRIM(CAST(Field_003 AS NVARCHAR(64)))) AS GroupCode,
          RTRIM(LTRIM(CAST(Field_008 AS NVARCHAR(250)))) AS GroupName,
          RTRIM(LTRIM(CAST(Field_007 AS NVARCHAR(32)))) AS UnitCode
        FROM GNR_TBL_003 WITH (NOLOCK)
        WHERE LEN(RTRIM(LTRIM(CAST(Field_003 AS NVARCHAR(64))))) BETWEEN 2 AND 6
        `,
        25000
      ).catch(() => []),
      querySayanSafe(
        db,
        `
        SELECT
          RTRIM(LTRIM(CAST(Field_001 AS NVARCHAR(64)))) AS RowId,
          RTRIM(LTRIM(CAST(Field_002 AS NVARCHAR(64)))) AS ParentIdCol,
          RTRIM(LTRIM(CAST(Field_003 AS NVARCHAR(250)))) AS GroupName,
          RTRIM(LTRIM(CAST(Field_004 AS NVARCHAR(64)))) AS AltCode,
          RTRIM(LTRIM(CAST(Field_008 AS NVARCHAR(64)))) AS GroupCode,
          RTRIM(LTRIM(CAST(Field_009 AS NVARCHAR(64)))) AS ParentCode
        FROM IND_TBL_002 WITH (NOLOCK)
        `,
        25000
      ).catch(() => []),
      querySayanSafe(
        db,
        `
        SELECT
          RTRIM(LTRIM(CAST(Field_003 AS NVARCHAR(64)))) AS FullCode,
          RTRIM(LTRIM(CAST(Field_004 AS NVARCHAR(64)))) AS ParentCode,
          RTRIM(LTRIM(CAST(Field_006 AS NVARCHAR(250)))) AS Title
        FROM ACT_TBL_007 WITH (NOLOCK)
        WHERE RTRIM(LTRIM(CAST(Field_003 AS NVARCHAR(64)))) LIKE '17%'
          AND LEN(RTRIM(LTRIM(CAST(Field_003 AS NVARCHAR(64))))) BETWEEN 4 AND 8
        `,
        25000
      ).catch(() => [])
    ]);

    const result = buildSayanCommodityGroupsPreviewData({
      sourceMode,
      gnr03Rows,
      ind02Rows,
      act07Rows,
      unitNameByCode
    });

    return {
      stage,
      fiscalYear: fyCode,
      fiscalYearShamsi: shamsiYear,
      mappingProfile: getEffectiveMappingProfileForStage(erpState, stage, options?.mappingProfile),
      ...result
    };
  }

  // STAGE 2: ITEMS LIST LINKED TO CONFIRMED STAGE-1 GROUPS
  if (stage === 'items') {
    const confirmedGroups = Array.isArray(erpState?.commodityGroups) ? erpState.commodityGroups : [];
    const [unitNameByCode, str04Rows, ind22Rows, gnr03ItemRows, ind21Rows, gnr07BarcodeRows] = await Promise.all([
      fetchUnitLookup(db),
      querySayanSafe(
        db,
        `
        SELECT
          RTRIM(LTRIM(CAST(Field_004 AS NVARCHAR(64)))) AS ItemCode,
          RTRIM(LTRIM(CAST(Field_003 AS NVARCHAR(250)))) AS ItemName
        FROM STR_TBL_004 WITH (NOLOCK)
        WHERE Field_004 IS NOT NULL
        `,
        30000
      ).catch(() => []),
      querySayanSafe(
        db,
        `
        SELECT
          RTRIM(LTRIM(CAST(Field_005 AS NVARCHAR(64)))) AS ItemCode,
          RTRIM(LTRIM(CAST(Field_004 AS NVARCHAR(250)))) AS ItemName,
          RTRIM(LTRIM(CAST(Field_006 AS NVARCHAR(32)))) AS UnitCode
        FROM IND_TBL_022 WITH (NOLOCK)
        WHERE Field_005 IS NOT NULL
        `,
        30000
      ).catch(() => []),
      querySayanSafe(
        db,
        `
        SELECT
          RTRIM(LTRIM(CAST(Field_003 AS NVARCHAR(64)))) AS ItemCode,
          RTRIM(LTRIM(CAST(Field_008 AS NVARCHAR(250)))) AS ItemName,
          RTRIM(LTRIM(CAST(Field_007 AS NVARCHAR(32)))) AS UnitCode
        FROM GNR_TBL_003 WITH (NOLOCK)
        WHERE LEN(RTRIM(LTRIM(CAST(Field_003 AS NVARCHAR(64))))) >= 6
        `,
        30000
      ).catch(() => []),
      querySayanSafe(
        db,
        `
        SELECT DISTINCT
          RTRIM(LTRIM(CAST(Field_004 AS NVARCHAR(64)))) AS ItemCode,
          RTRIM(LTRIM(CAST(Field_003 AS NVARCHAR(64)))) AS GroupCode
        FROM IND_TBL_021 WITH (NOLOCK)
        WHERE Field_004 IS NOT NULL AND Field_003 IS NOT NULL
        `,
        25000
      ).catch(() => []),
      querySayanSafe(
        db,
        `
        SELECT
          RTRIM(LTRIM(CAST(Field_003 AS NVARCHAR(64)))) AS ItemCode,
          RTRIM(LTRIM(CAST(Field_005 AS NVARCHAR(100)))) AS Barcode
        FROM GNR_TBL_007 WITH (NOLOCK)
        WHERE Field_003 IS NOT NULL AND Field_005 IS NOT NULL
        `,
        20000
      ).catch(() => [])
    ]);

    const result = buildSayanItemsPreviewData({
      confirmedGroups,
      str04Rows,
      ind22Rows,
      gnr03ItemRows,
      ind21Rows,
      gnr07BarcodeRows,
      unitNameByCode
    });

    return {
      stage,
      fiscalYear: fyCode,
      fiscalYearShamsi: shamsiYear,
      mappingProfile: getEffectiveMappingProfileForStage(erpState, stage, options?.mappingProfile),
      confirmedGroupsCount: confirmedGroups.length,
      stats: result.stats,
      sampleItems: result.items.slice(0, 300),
      totalItemsAvailable: result.items.length
    };
  }

  // STAGE 3: ALL REAL STR_TBL_001 WAREHOUSES WITH CHECKBOXES
  if (stage === 'warehouses') {
    const [str01Rows, activityRows, str27Rows] = await Promise.all([
      querySayanSafe(
        db,
        `
        SELECT
          RTRIM(LTRIM(CAST(Field_001 AS NVARCHAR(32)))) AS WarehouseId,
          RTRIM(LTRIM(CAST(Field_003 AS NVARCHAR(32)))) AS WarehouseCode,
          RTRIM(LTRIM(CAST(Field_004 AS NVARCHAR(200)))) AS WarehouseName,
          ISNULL(TRY_CAST(Field_006 AS INT), 1) AS IsActiveFlag,
          RTRIM(LTRIM(CAST(ISNULL(Field_007, '') AS NVARCHAR(200)))) AS LocationCol,
          RTRIM(LTRIM(CAST(ISNULL(Field_008, '') AS NVARCHAR(200)))) AS AddressCol
        FROM STR_TBL_001 WITH (NOLOCK)
        ORDER BY TRY_CAST(Field_003 AS INT), Field_003
        `,
        20000
      ),
      querySayanSafe(
        db,
        `
        SELECT
          RTRIM(LTRIM(CAST(t10.Field_011 AS NVARCHAR(32)))) AS WarehouseCode,
          COUNT(DISTINCT t10.Field_005) AS DocsCount,
          COUNT(DISTINCT t11.Field_005) AS ActiveItemsCount
        FROM STR_TBL_010 t10 WITH (NOLOCK)
        LEFT JOIN STR_TBL_011 t11 WITH (NOLOCK)
          ON t11.Field_004 = t10.Field_005
          AND t11.Field_003 = t10.Field_004
          AND t11.Field_012 = t10.Field_018
        WHERE t10.Field_004 = ${fyCode}
          AND t10.Field_018 = 1
        GROUP BY RTRIM(LTRIM(CAST(t10.Field_011 AS NVARCHAR(32))))
        `,
        25000
      ).catch(() => []),
      querySayanSafe(
        db,
        `
        SELECT
          RTRIM(LTRIM(CAST(Field_003 AS NVARCHAR(32)))) AS WarehouseCode,
          RTRIM(LTRIM(CAST(Field_004 AS NVARCHAR(64)))) AS Target1,
          RTRIM(LTRIM(CAST(Field_005 AS NVARCHAR(64)))) AS Target2
        FROM STR_TBL_027 WITH (NOLOCK)
        `,
        15000
      ).catch(() => [])
    ]);

    const result = buildSayanWarehousesPreviewData({
      str01Rows,
      activityRows,
      str27Rows,
      confirmedGroups: erpState?.commodityGroups || [],
      confirmedItems: erpState?.items || []
    });

    return {
      stage,
      fiscalYear: fyCode,
      fiscalYearShamsi: shamsiYear,
      mappingProfile: getEffectiveMappingProfileForStage(erpState, stage, options?.mappingProfile),
      ...result
    };
  }

  // STAGE 4: WAREHOUSE DOCUMENTS & ACTIVE-FY STOCK PREVIEW (SCOPED TO CONFIRMED WAREHOUSES)
  if (stage === 'warehouse_docs') {
    const selectedCodes = Array.isArray(options.selectedWarehouseCodes) && options.selectedWarehouseCodes.length > 0
      ? options.selectedWarehouseCodes.map((c) => toEnDigits(safeTrim(c))).filter((c) => /^[A-Za-z0-9_-]{1,16}$/.test(c))
      : (erpState?.warehouses || [])
          .filter((w) => w && (String(w.id || '').startsWith('wh_sayan_') || w.sayanOrigin))
          .map((w) => toEnDigits(safeTrim(w.code)))
          .filter((c) => /^[A-Za-z0-9_-]{1,16}$/.test(c));

    const whFilterSql =
      selectedCodes.length > 0
        ? `AND RTRIM(LTRIM(CAST(t10.Field_011 AS NVARCHAR(32)))) IN (${selectedCodes.map((c) => `'${c}'`).join(', ')})`
        : '';

    const opCodeExpr = `RTRIM(LTRIM(CAST(t10.Field_009 AS NVARCHAR(16))))`;
    const dirExpr = `ISNULL(TRY_CAST(s06.Field_010 AS INT), 0)`;
    const qtyExpr = `ISNULL(TRY_CAST(t11.Field_006 AS FLOAT), 0)`;
    const whCodeExpr = `RTRIM(LTRIM(CAST(t10.Field_011 AS NVARCHAR(32))))`;
    const itemCodeExpr = `RTRIM(LTRIM(CAST(t11.Field_005 AS NVARCHAR(64))))`;
    const majorGroupExpr = `LEFT(${itemCodeExpr}, 2)`;
    const lineUnitExpr = `RTRIM(LTRIM(CAST(t11.Field_036 AS NVARCHAR(32))))`;
    const resolvedUnitExpr = `COALESCE(NULLIF(${lineUnitExpr}, ''), NULLIF(g03.DefaultUnitCode, ''), NULLIF(grp2.DefaultUnitCode, ''), N'')`;
    const opFlagsCte = buildSayanOpFlagsCte(fyCode);

    const resolveUnitLabel = (unitCodeRaw, unitNameRaw, majorCode) => {
      const c = toEnDigits(safeTrim(unitCodeRaw));
      const n = safeTrim(unitNameRaw);
      if (n && !isGuidLike(n)) return n;
      if (c === '12') return 'کیلوگرم';
      if (c === '11') return 'عدد';
      if (c === '13') return 'متر';
      if (c === '14') return 'لیتر';
      if (c === '15') return 'بسته';
      if (c) return `واحد ${c}`;
      return majorCode === '01' || majorCode === '04' || majorCode === '05' ? 'کیلوگرم' : 'سایر';
    };

    const isKgUnit = (unitCodeRaw, unitNameRaw) => {
      const c = toEnDigits(safeTrim(unitCodeRaw));
      const n = safeTrim(unitNameRaw).replace(/ي/g, 'ی').replace(/ك/g, 'ک').toLowerCase();
      return c === '12' || n === 'کیلوگرم' || n === 'کیلو' || n === 'kg';
    };

    const [byWarehouseRows, byOpRows, sampleDocRows, byUnitGroupRows, headerFlagRows] = await Promise.all([
      querySayanSafe(
        db,
        `
        WITH ${opFlagsCte}
        SELECT
          ${whCodeExpr} AS WarehouseCode,
          COALESCE(NULLIF(RTRIM(LTRIM(CAST(w.Field_004 AS NVARCHAR(200)))), ''), N'انبار ' + ${whCodeExpr}) AS WarehouseName,
          COUNT(DISTINCT t10.Field_005) AS DocsCount,
          COUNT(DISTINCT CASE WHEN ISNULL(op.IsClosing, 0) = 0 AND ISNULL(op.IsNeutral, 0) = 0 THEN t10.Field_005 ELSE NULL END) AS MovementDocsCount,
          COUNT(DISTINCT CASE WHEN ISNULL(op.IsClosing, 0) = 1 THEN t10.Field_005 ELSE NULL END) AS ClosingDocsCount,
          COUNT(DISTINCT t11.Field_005) AS ItemsCount,
          SUM(CASE WHEN ISNULL(op.IsOpening, 0) = 1 THEN ${qtyExpr} ELSE 0 END) AS OpeningQty,
          SUM(CASE WHEN ISNULL(op.IsOpening, 0) = 0 AND ISNULL(op.IsClosing, 0) = 0 AND ISNULL(op.EffectiveDir, 0) = 1 THEN ${qtyExpr} ELSE 0 END) AS InflowQty,
          SUM(CASE WHEN ISNULL(op.IsOpening, 0) = 0 AND ISNULL(op.IsClosing, 0) = 0 AND ISNULL(op.EffectiveDir, 0) = -1 THEN ${qtyExpr} ELSE 0 END) AS OutflowQty,
          SUM(CASE WHEN ISNULL(op.IsClosing, 0) = 1 THEN ${qtyExpr} ELSE 0 END) AS ClosingQty,
          SUM(ISNULL(op.EffectiveDir, 0) * ${qtyExpr}) AS NetStockQty
        FROM STR_TBL_011 t11 WITH (NOLOCK)
        INNER JOIN STR_TBL_010 t10 WITH (NOLOCK)
          ON t11.Field_004 = t10.Field_005
          AND t11.Field_003 = t10.Field_004
          AND t11.Field_012 = t10.Field_018
        LEFT JOIN OpFlags op
          ON op.OpCode = ${opCodeExpr}
        LEFT JOIN STR_TBL_001 w WITH (NOLOCK)
          ON RTRIM(LTRIM(CAST(w.Field_003 AS NVARCHAR(32)))) = ${whCodeExpr}
        WHERE t11.Field_003 = ${fyCode}
          AND t10.Field_004 = ${fyCode}
          AND t10.Field_018 = 1
          AND t11.Field_012 = 1
          ${whFilterSql}
        GROUP BY ${whCodeExpr}, w.Field_004
        ORDER BY ${whCodeExpr}
        `,
        45000
      ),
      querySayanSafe(
        db,
        `
        SELECT
          ${opCodeExpr} AS OpCode,
          COALESCE(NULLIF(RTRIM(LTRIM(CAST(s06.Field_004 AS NVARCHAR(200)))), ''), N'عملیات ' + ${opCodeExpr}) AS OpTitle,
          ${dirExpr} AS RawDirection,
          COUNT(DISTINCT t10.Field_005) AS DocsCount,
          COUNT(t11.Field_001) AS LinesCount,
          SUM(${qtyExpr}) AS TotalQty
        FROM STR_TBL_010 t10 WITH (NOLOCK)
        LEFT JOIN STR_TBL_011 t11 WITH (NOLOCK)
          ON t11.Field_004 = t10.Field_005
          AND t11.Field_003 = t10.Field_004
          AND t11.Field_012 = t10.Field_018
        LEFT JOIN STR_TBL_006 s06 WITH (NOLOCK)
          ON ${opCodeExpr} = RTRIM(LTRIM(CAST(s06.Field_003 AS NVARCHAR(16))))
        WHERE t10.Field_004 = ${fyCode}
          AND t10.Field_018 = 1
          ${whFilterSql}
        GROUP BY ${opCodeExpr}, s06.Field_004, s06.Field_010
        ORDER BY COUNT(DISTINCT t10.Field_005) DESC
        `,
        25000
      ),
      querySayanSafe(
        db,
        `
        SELECT TOP 120
          RTRIM(LTRIM(CAST(t10.Field_006 AS NVARCHAR(32)))) AS DocNo,
          RTRIM(LTRIM(CAST(t10.Field_005 AS NVARCHAR(32)))) AS ArchiveCode,
          t10.Field_008 AS DocDate,
          ${opCodeExpr} AS OpCode,
          COALESCE(NULLIF(RTRIM(LTRIM(CAST(s06.Field_004 AS NVARCHAR(200)))), ''), ${opCodeExpr}) AS OpTitle,
          ${dirExpr} AS RawDirection,
          ${whCodeExpr} AS WarehouseCode,
          COALESCE(NULLIF(RTRIM(LTRIM(CAST(w.Field_004 AS NVARCHAR(200)))), ''), N'انبار ' + ${whCodeExpr}) AS WarehouseName,
          COALESCE(NULLIF(RTRIM(LTRIM(COALESCE(g01.Field_006, '') + ' ' + COALESCE(g01.Field_007, ''))), ''), NULLIF(RTRIM(LTRIM(ISNULL(g01.Field_008, ''))), ''), '') AS PartyName
        FROM STR_TBL_010 t10 WITH (NOLOCK)
        LEFT JOIN STR_TBL_006 s06 WITH (NOLOCK) ON ${opCodeExpr} = RTRIM(LTRIM(CAST(s06.Field_003 AS NVARCHAR(16))))
        LEFT JOIN STR_TBL_001 w WITH (NOLOCK) ON RTRIM(LTRIM(CAST(w.Field_003 AS NVARCHAR(32)))) = ${whCodeExpr}
        LEFT JOIN GNR_TBL_001 g01 WITH (NOLOCK) ON RTRIM(LTRIM(CAST(g01.Field_003 AS NVARCHAR(64)))) = RTRIM(LTRIM(CAST(t10.Field_010 AS NVARCHAR(64))))
        WHERE t10.Field_004 = ${fyCode}
          AND t10.Field_018 = 1
          ${whFilterSql}
        ORDER BY CAST(t10.Field_001 AS BIGINT) DESC
        `,
        25000
      ),
      querySayanSafe(
        db,
        `
        WITH ${opFlagsCte},
        UnitDict AS (
          SELECT
            RTRIM(LTRIM(CAST(Field_006 AS NVARCHAR(32)))) AS UnitCode,
            MAX(RTRIM(LTRIM(CAST(Field_003 AS NVARCHAR(64))))) AS UnitName
          FROM GNR_TBL_002 WITH (NOLOCK)
          GROUP BY RTRIM(LTRIM(CAST(Field_006 AS NVARCHAR(32))))
        ),
        GroupDict AS (
          SELECT
            RTRIM(LTRIM(CAST(Field_003 AS NVARCHAR(64)))) AS ItemOrGroupCode,
            MAX(RTRIM(LTRIM(CAST(Field_007 AS NVARCHAR(32))))) AS DefaultUnitCode,
            MAX(RTRIM(LTRIM(CAST(Field_008 AS NVARCHAR(200))))) AS Title
          FROM GNR_TBL_003 WITH (NOLOCK)
          GROUP BY RTRIM(LTRIM(CAST(Field_003 AS NVARCHAR(64))))
        )
        SELECT
          ${whCodeExpr} AS WarehouseCode,
          ${majorGroupExpr} AS MajorGroupCode,
          MAX(grp2.Title) AS MajorGroupName,
          ${resolvedUnitExpr} AS UnitCode,
          MAX(u.UnitName) AS UnitName,
          ${lineUnitExpr} AS LineUnitCode,
          MAX(NULLIF(g03.DefaultUnitCode, '')) AS ItemUnitCode,
          MAX(NULLIF(grp2.DefaultUnitCode, '')) AS GroupUnitCode,
          COUNT(DISTINCT t11.Field_005) AS ItemsCount,
          SUM(CASE WHEN ISNULL(op.IsOpening, 0) = 1 THEN ${qtyExpr} ELSE 0 END) AS OpeningQty,
          SUM(CASE WHEN ISNULL(op.IsOpening, 0) = 0 AND ISNULL(op.IsClosing, 0) = 0 AND ISNULL(op.EffectiveDir, 0) = 1 THEN ${qtyExpr} ELSE 0 END) AS InflowQty,
          SUM(CASE WHEN ISNULL(op.IsOpening, 0) = 0 AND ISNULL(op.IsClosing, 0) = 0 AND ISNULL(op.EffectiveDir, 0) = -1 THEN ${qtyExpr} ELSE 0 END) AS OutflowQty,
          SUM(CASE WHEN ISNULL(op.IsClosing, 0) = 1 THEN ${qtyExpr} ELSE 0 END) AS ClosingQty,
          SUM(ISNULL(op.EffectiveDir, 0) * ${qtyExpr}) AS NetStockQty
        FROM STR_TBL_011 t11 WITH (NOLOCK)
        INNER JOIN STR_TBL_010 t10 WITH (NOLOCK)
          ON t11.Field_004 = t10.Field_005
          AND t11.Field_003 = t10.Field_004
          AND t11.Field_012 = t10.Field_018
        LEFT JOIN OpFlags op
          ON op.OpCode = ${opCodeExpr}
        LEFT JOIN GroupDict g03
          ON g03.ItemOrGroupCode = ${itemCodeExpr}
        LEFT JOIN GroupDict grp2
          ON grp2.ItemOrGroupCode = ${majorGroupExpr}
        LEFT JOIN UnitDict u
          ON u.UnitCode = ${resolvedUnitExpr}
        WHERE t11.Field_003 = ${fyCode}
          AND t10.Field_004 = ${fyCode}
          AND t10.Field_018 = 1
          AND t11.Field_012 = 1
          ${whFilterSql}
        GROUP BY ${whCodeExpr}, ${majorGroupExpr}, ${resolvedUnitExpr}, ${lineUnitExpr}
        ORDER BY ${whCodeExpr}, ${majorGroupExpr}, ${resolvedUnitExpr}
        `,
        45000
      ).catch(() => []),
      querySayanSafe(
        db,
        `
        WITH ${opFlagsCte}
        SELECT
          ${whCodeExpr} AS WarehouseCode,
          ISNULL(TRY_CAST(t10.Field_015 AS INT), 0) AS F15,
          ISNULL(TRY_CAST(t10.Field_016 AS INT), 0) AS F16,
          ISNULL(TRY_CAST(t10.Field_019 AS INT), 0) AS F19,
          ISNULL(TRY_CAST(t10.Field_021 AS INT), 0) AS F21,
          COUNT(DISTINCT t10.Field_005) AS DocsCount,
          SUM(CASE WHEN ISNULL(op.IsOpening, 0) = 1 THEN ${qtyExpr} ELSE 0 END) AS OpeningQty,
          SUM(CASE WHEN ISNULL(op.IsOpening, 0) = 0 AND ISNULL(op.IsClosing, 0) = 0 AND ISNULL(op.EffectiveDir, 0) = 1 THEN ${qtyExpr} ELSE 0 END) AS InflowQty,
          SUM(CASE WHEN ISNULL(op.IsOpening, 0) = 0 AND ISNULL(op.IsClosing, 0) = 0 AND ISNULL(op.EffectiveDir, 0) = -1 THEN ${qtyExpr} ELSE 0 END) AS OutflowQty,
          SUM(ISNULL(op.EffectiveDir, 0) * ${qtyExpr}) AS NetStockQty
        FROM STR_TBL_011 t11 WITH (NOLOCK)
        INNER JOIN STR_TBL_010 t10 WITH (NOLOCK)
          ON t11.Field_004 = t10.Field_005
          AND t11.Field_003 = t10.Field_004
          AND t11.Field_012 = t10.Field_018
        LEFT JOIN OpFlags op
          ON op.OpCode = ${opCodeExpr}
        WHERE t11.Field_003 = ${fyCode}
          AND t10.Field_004 = ${fyCode}
          AND t10.Field_018 = 1
          AND t11.Field_012 = 1
          ${whFilterSql}
        GROUP BY
          ${whCodeExpr},
          ISNULL(TRY_CAST(t10.Field_015 AS INT), 0),
          ISNULL(TRY_CAST(t10.Field_016 AS INT), 0),
          ISNULL(TRY_CAST(t10.Field_019 AS INT), 0),
          ISNULL(TRY_CAST(t10.Field_021 AS INT), 0)
        ORDER BY ${whCodeExpr}, COUNT(DISTINCT t10.Field_005) DESC
        `,
        30000
      ).catch(() => [])
    ]);

    const unitGroupsByWh = new Map();
    const globalUnitMap = new Map();

    for (const r of byUnitGroupRows || []) {
      const whCode = toEnDigits(safeTrim(r.WarehouseCode));
      const groupCode = toEnDigits(safeTrim(r.MajorGroupCode)) || 'other';
      const unitCode = toEnDigits(safeTrim(r.UnitCode || r.LineUnitCode || r.ItemUnitCode || r.GroupUnitCode));
      const unitName = resolveUnitLabel(unitCode, r.UnitName, groupCode);
      const isKg = isKgUnit(unitCode, unitName);
      const groupName =
        MAJOR_CATEGORY_NAMES[groupCode] ||
        safeTrim(r.MajorGroupName) ||
        (groupCode === 'other' ? 'بدون کد گروه' : `گروه ${groupCode}`);

      const openingQty = round3(r.OpeningQty);
      const inflowQty = round3(r.InflowQty);
      const outflowQty = round3(r.OutflowQty);
      const closingQty = round3(r.ClosingQty);
      const netStockQty = round3(r.NetStockQty);
      const itemsCount = Number(r.ItemsCount || 0);

      if (!unitGroupsByWh.has(whCode)) {
        unitGroupsByWh.set(whCode, {
          unitMap: new Map(),
          groupMap: new Map(),
          mismatchLinesCount: 0
        });
      }
      const bucket = unitGroupsByWh.get(whCode);

      const lineU = toEnDigits(safeTrim(r.LineUnitCode));
      const itemU = toEnDigits(safeTrim(r.ItemUnitCode));
      if (lineU && itemU && lineU !== itemU) {
        bucket.mismatchLinesCount += itemsCount;
      }

      if (!bucket.unitMap.has(unitName)) {
        bucket.unitMap.set(unitName, {
          unitCode,
          unitName,
          isKg,
          itemsCount: 0,
          openingQty: 0,
          inflowQty: 0,
          inflowWithOpeningQty: 0,
          outflowQty: 0,
          closingQty: 0,
          netStockQty: 0
        });
      }
      const uAgg = bucket.unitMap.get(unitName);
      uAgg.itemsCount += itemsCount;
      uAgg.openingQty = round3(uAgg.openingQty + openingQty);
      uAgg.inflowQty = round3(uAgg.inflowQty + inflowQty);
      uAgg.inflowWithOpeningQty = round3(uAgg.openingQty + uAgg.inflowQty);
      uAgg.outflowQty = round3(uAgg.outflowQty + outflowQty);
      uAgg.closingQty = round3(uAgg.closingQty + closingQty);
      uAgg.netStockQty = round3(uAgg.netStockQty + netStockQty);

      const gKey = `${groupCode}__${unitName}`;
      if (!bucket.groupMap.has(gKey)) {
        bucket.groupMap.set(gKey, {
          groupCode,
          groupName,
          unitCode,
          unitName,
          lineUnitCode: lineU,
          itemUnitCode: itemU,
          groupUnitCode: toEnDigits(safeTrim(r.GroupUnitCode)),
          isKg,
          itemsCount: 0,
          openingQty: 0,
          inflowQty: 0,
          inflowWithOpeningQty: 0,
          outflowQty: 0,
          closingQty: 0,
          netStockQty: 0
        });
      }
      const gAgg = bucket.groupMap.get(gKey);
      gAgg.itemsCount += itemsCount;
      gAgg.openingQty = round3(gAgg.openingQty + openingQty);
      gAgg.inflowQty = round3(gAgg.inflowQty + inflowQty);
      gAgg.inflowWithOpeningQty = round3(gAgg.openingQty + gAgg.inflowQty);
      gAgg.outflowQty = round3(gAgg.outflowQty + outflowQty);
      gAgg.closingQty = round3(gAgg.closingQty + closingQty);
      gAgg.netStockQty = round3(gAgg.netStockQty + netStockQty);

      if (!globalUnitMap.has(unitName)) {
        globalUnitMap.set(unitName, {
          unitCode,
          unitName,
          isKg,
          itemsCount: 0,
          openingQty: 0,
          inflowQty: 0,
          inflowWithOpeningQty: 0,
          outflowQty: 0,
          closingQty: 0,
          netStockQty: 0
        });
      }
      const globalU = globalUnitMap.get(unitName);
      globalU.itemsCount += itemsCount;
      globalU.openingQty = round3(globalU.openingQty + openingQty);
      globalU.inflowQty = round3(globalU.inflowQty + inflowQty);
      globalU.inflowWithOpeningQty = round3(globalU.openingQty + globalU.inflowQty);
      globalU.outflowQty = round3(globalU.outflowQty + outflowQty);
      globalU.closingQty = round3(globalU.closingQty + closingQty);
      globalU.netStockQty = round3(globalU.netStockQty + netStockQty);
    }

    const headerFlagsByWh = new Map();
    for (const r of headerFlagRows || []) {
      const whCode = toEnDigits(safeTrim(r.WarehouseCode));
      if (!headerFlagsByWh.has(whCode)) headerFlagsByWh.set(whCode, []);
      headerFlagsByWh.get(whCode).push({
        f15: Number(r.F15 || 0),
        f16: Number(r.F16 || 0),
        f19: Number(r.F19 || 0),
        f21: Number(r.F21 || 0),
        docsCount: Number(r.DocsCount || 0),
        openingQty: round3(r.OpeningQty),
        inflowQty: round3(r.InflowQty),
        outflowQty: round3(r.OutflowQty),
        netStockQty: round3(r.NetStockQty)
      });
    }

    const hasUnitBreakdown = (byUnitGroupRows || []).length > 0;

    const warehouseSummary = (byWarehouseRows || []).map((r) => {
      const whCode = toEnDigits(safeTrim(r.WarehouseCode));
      const openingQty = round3(r.OpeningQty);
      const inflowQty = round3(r.InflowQty);
      const outflowQty = round3(r.OutflowQty);
      const closingQty = round3(r.ClosingQty);
      const closingDocsCount = Number(r.ClosingDocsCount || 0);
      const netStockQty = round3(r.NetStockQty);
      const closingVariance = closingDocsCount > 0 ? round3(closingQty - netStockQty) : 0;

      const bucket = unitGroupsByWh.get(whCode);
      const unitBreakdown = bucket
        ? Array.from(bucket.unitMap.values()).sort((a, b) => {
            if (a.isKg !== b.isKg) return a.isKg ? -1 : 1;
            return Math.abs(b.netStockQty) - Math.abs(a.netStockQty);
          })
        : [];
      const kgEntry = unitBreakdown.find((u) => u.isKg) || null;
      const nonKgUnits = unitBreakdown.filter((u) => !u.isKg);
      const majorGroups = bucket
        ? Array.from(bucket.groupMap.values()).sort((a, b) => {
            const c = a.groupCode.localeCompare(b.groupCode);
            if (c !== 0) return c;
            if (a.isKg !== b.isKg) return a.isKg ? -1 : 1;
            return a.unitName.localeCompare(b.unitName);
          })
        : [];

      return {
        code: whCode,
        name: safeTrim(r.WarehouseName),
        docsCount: Number(r.DocsCount || 0),
        movementDocsCount: Number(r.MovementDocsCount || 0),
        closingDocsCount,
        itemsCount: Number(r.ItemsCount || 0),
        openingQty,
        inflowQty,
        outflowQty,
        closingQty,
        closingVariance,
        netStockQty,
        hasUnitBreakdown: unitBreakdown.length > 0,
        hasNonKgUnits: nonKgUnits.length > 0,
        unitMismatchItemsCount: bucket?.mismatchLinesCount || 0,
        kgOpeningQty: kgEntry ? kgEntry.openingQty : 0,
        kgInflowQty: kgEntry ? kgEntry.inflowQty : 0,
        kgInflowWithOpeningQty: kgEntry ? kgEntry.inflowWithOpeningQty : 0,
        kgOutflowQty: kgEntry ? kgEntry.outflowQty : 0,
        kgClosingQty: kgEntry ? kgEntry.closingQty : 0,
        kgNetStockQty: kgEntry ? kgEntry.netStockQty : 0,
        kgItemsCount: kgEntry ? kgEntry.itemsCount : 0,
        unitBreakdown,
        nonKgUnits,
        majorGroups,
        headerFlags: headerFlagsByWh.get(whCode) || []
      };
    });

    const opSummary = (byOpRows || []).map((r) => {
      const opCode = toEnDigits(safeTrim(r.OpCode));
      const rawTitle = safeTrim(r.OpTitle);
      const rawDirection = Number(r.RawDirection || 0);
      const meta = resolveSayanWarehouseOpMeta(opCode, rawDirection, rawTitle);
      return {
        opCode,
        opTitle: meta.opTitle || rawTitle,
        rawDirection,
        direction: meta.direction,
        periodType: meta.periodType,
        isOpening: Boolean(meta.isOpening),
        isClosing: Boolean(meta.isClosing),
        isNeutral: Boolean(meta.isNeutral),
        docsCount: Number(r.DocsCount || 0),
        linesCount: Number(r.LinesCount || 0),
        totalQty: round3(r.TotalQty)
      };
    });

    const totalDocs = opSummary.reduce((acc, x) => acc + x.docsCount, 0);
    const totalClosingDocs = opSummary.filter((x) => x.isClosing).reduce((acc, x) => acc + x.docsCount, 0);
    const totalMovementDocs = opSummary.filter((x) => !x.isClosing && !x.isNeutral).reduce((acc, x) => acc + x.docsCount, 0);
    const totalUnclassifiedDocs = opSummary.filter((x) => !x.isOpening && !x.isClosing && x.direction === 0 && !x.isNeutral).reduce((acc, x) => acc + x.docsCount, 0);

    const globalUnits = Array.from(globalUnitMap.values()).sort((a, b) => {
      if (a.isKg !== b.isKg) return a.isKg ? -1 : 1;
      return Math.abs(b.netStockQty) - Math.abs(a.netStockQty);
    });
    const kgTotals = globalUnits.find((u) => u.isKg) || {
      unitCode: '12',
      unitName: 'کیلوگرم',
      isKg: true,
      itemsCount: 0,
      openingQty: 0,
      inflowQty: 0,
      inflowWithOpeningQty: 0,
      outflowQty: 0,
      closingQty: 0,
      netStockQty: 0
    };
    const otherUnitTotals = globalUnits.filter((u) => !u.isKg);

    const headerFlagsDiagnostic = warehouseSummary
      .flatMap((w) =>
        (w.headerFlags || []).map((f) => ({
          warehouseCode: w.code,
          warehouseName: w.name,
          ...f
        }))
      );

    return {
      stage,
      fiscalYear: fyCode,
      fiscalYearShamsi: shamsiYear,
      mappingProfile: getEffectiveMappingProfileForStage(erpState, stage, options?.mappingProfile),
      selectedWarehouseCodes: selectedCodes,
      stats: {
        totalDocs,
        totalMovementDocs,
        totalClosingDocs,
        totalUnclassifiedDocs,
        warehousesCount: warehouseSummary.length,
        hasUnitBreakdown,
        hasMixedUnits: otherUnitTotals.length > 0,
        kgTotals,
        otherUnitTotals,
        unitTotals: globalUnits,
        totalOpeningQty: round3(warehouseSummary.reduce((acc, x) => acc + x.openingQty, 0)),
        totalInflowQty: round3(warehouseSummary.reduce((acc, x) => acc + x.inflowQty, 0)),
        totalOutflowQty: round3(warehouseSummary.reduce((acc, x) => acc + x.outflowQty, 0)),
        totalClosingQty: round3(warehouseSummary.reduce((acc, x) => acc + x.closingQty, 0)),
        totalNetStockQty: round3(warehouseSummary.reduce((acc, x) => acc + x.netStockQty, 0))
      },
      warehouseSummary,
      headerFlagsDiagnostic,
      opSummary,
      sampleDocs: (sampleDocRows || []).map((r) => {
        const opCode = toEnDigits(safeTrim(r.OpCode));
        const rawTitle = safeTrim(r.OpTitle);
        const meta = resolveSayanWarehouseOpMeta(opCode, Number(r.RawDirection || 0), rawTitle);
        return {
          docNo: toEnDigits(safeTrim(r.DocNo || r.ArchiveCode)),
          archiveCode: toEnDigits(safeTrim(r.ArchiveCode)),
          dateJalali: gregorianToShamsiStr(r.DocDate),
          opCode,
          opTitle: meta.opTitle || rawTitle,
          direction: meta.direction,
          periodType: meta.periodType,
          warehouseCode: toEnDigits(safeTrim(r.WarehouseCode)),
          warehouseName: safeTrim(r.WarehouseName),
          partyName: safeTrim(r.PartyName)
        };
      })
    };
  }

  // STAGE 5: PRODUCTION LINES, BOMS & PRODUCTION DOCS PREVIEW
  if (stage === 'production') {
    const [opRows, bomCountRows, sampleRows, realLinesDiscovery] = await Promise.all([
      querySayanSafe(
        db,
        `
        SELECT
          RTRIM(LTRIM(CAST(t10.Field_009 AS NVARCHAR(16)))) AS OpCode,
          COALESCE(NULLIF(RTRIM(LTRIM(CAST(s06.Field_004 AS NVARCHAR(200)))), ''), RTRIM(LTRIM(CAST(t10.Field_009 AS NVARCHAR(16))))) AS OpTitle,
          ISNULL(TRY_CAST(s06.Field_010 AS INT), 0) AS Direction,
          COUNT(DISTINCT t10.Field_005) AS DocsCount,
          SUM(ISNULL(TRY_CAST(t11.Field_006 AS FLOAT), 0)) AS TotalQty,
          MAX(CASE WHEN RTRIM(LTRIM(CAST(t10.Field_011 AS NVARCHAR(32)))) = '12' THEN 1 ELSE 0 END) AS UsedInProdWarehouse
        FROM STR_TBL_010 t10 WITH (NOLOCK)
        INNER JOIN STR_TBL_011 t11 WITH (NOLOCK)
          ON t11.Field_004 = t10.Field_005 AND t11.Field_003 = t10.Field_004 AND t11.Field_012 = t10.Field_018
        LEFT JOIN STR_TBL_006 s06 WITH (NOLOCK)
          ON RTRIM(LTRIM(CAST(t10.Field_009 AS NVARCHAR(16)))) = RTRIM(LTRIM(CAST(s06.Field_003 AS NVARCHAR(16))))
        WHERE t10.Field_004 = ${fyCode}
          AND t10.Field_018 = 1
          AND (
            RTRIM(LTRIM(CAST(t10.Field_011 AS NVARCHAR(32)))) = '12'
            OR RTRIM(LTRIM(CAST(t10.Field_009 AS NVARCHAR(16)))) IN ('37','40','42','44','60','61','62','63','64','65','66','67','68','69','70','71','72','73','74','75','76','77','78','79')
          )
        GROUP BY RTRIM(LTRIM(CAST(t10.Field_009 AS NVARCHAR(16)))), s06.Field_004, s06.Field_010
        ORDER BY COUNT(DISTINCT t10.Field_005) DESC
        `,
        30000
      ),
      querySayanSafe(
        db,
        `
        SELECT COUNT(DISTINCT RTRIM(LTRIM(CAST(Field_004 AS NVARCHAR(64))))) AS BomFinishedCount, COUNT(*) AS BomComponentsCount
        FROM IND_TBL_021 WITH (NOLOCK)
        WHERE Field_004 IS NOT NULL AND Field_005 IS NOT NULL AND ISNULL(TRY_CAST(Field_007 AS FLOAT), 0) > 0
        `,
        20000
      ).catch(() => []),
      querySayanSafe(
        db,
        `
        SELECT TOP 80
          RTRIM(LTRIM(CAST(t10.Field_006 AS NVARCHAR(32)))) AS DocNo,
          t10.Field_008 AS DocDate,
          RTRIM(LTRIM(CAST(t10.Field_009 AS NVARCHAR(16)))) AS OpCode,
          COALESCE(NULLIF(RTRIM(LTRIM(CAST(s06.Field_004 AS NVARCHAR(200)))), ''), RTRIM(LTRIM(CAST(t10.Field_009 AS NVARCHAR(16))))) AS OpTitle,
          RTRIM(LTRIM(CAST(t11.Field_005 AS NVARCHAR(64)))) AS ItemCode,
          COALESCE(NULLIF(RTRIM(LTRIM(CAST(s04.Field_003 AS NVARCHAR(250)))), ''), NULLIF(RTRIM(LTRIM(CAST(t22.Field_004 AS NVARCHAR(250)))), ''), RTRIM(LTRIM(CAST(t11.Field_005 AS NVARCHAR(64))))) AS ItemName,
          ISNULL(TRY_CAST(t11.Field_006 AS FLOAT), 0) AS Qty
        FROM STR_TBL_010 t10 WITH (NOLOCK)
        INNER JOIN STR_TBL_011 t11 WITH (NOLOCK)
          ON t11.Field_004 = t10.Field_005 AND t11.Field_003 = t10.Field_004 AND t11.Field_012 = t10.Field_018
        LEFT JOIN STR_TBL_006 s06 WITH (NOLOCK) ON RTRIM(LTRIM(CAST(t10.Field_009 AS NVARCHAR(16)))) = RTRIM(LTRIM(CAST(s06.Field_003 AS NVARCHAR(16))))
        LEFT JOIN STR_TBL_004 s04 WITH (NOLOCK) ON RTRIM(LTRIM(CAST(s04.Field_004 AS NVARCHAR(64)))) = RTRIM(LTRIM(CAST(t11.Field_005 AS NVARCHAR(64))))
        LEFT JOIN IND_TBL_022 t22 WITH (NOLOCK) ON RTRIM(LTRIM(CAST(t22.Field_005 AS NVARCHAR(64)))) = RTRIM(LTRIM(CAST(t11.Field_005 AS NVARCHAR(64))))
        WHERE t10.Field_004 = ${fyCode}
          AND t10.Field_018 = 1
          AND RTRIM(LTRIM(CAST(t10.Field_009 AS NVARCHAR(16)))) IN ('60','61','62','63','64','65','66','67','68','69','70','71','72','73','74','75','76','77','78','79')
        ORDER BY CAST(t10.Field_001 AS BIGINT) DESC
        `,
        25000
      ).catch(() => []),
      discoverRealSayanProductionLinesFromSql(db).catch(() => ({
        sourceTable: '',
        columns: [],
        lines: [],
        opToLineCode: {},
        assignmentTables: []
      }))
    ]);

    const discoveredLines = [];
    for (const r of opRows || []) {
      const code = toEnDigits(safeTrim(r.OpCode));
      const title = safeTrim(r.OpTitle);
      const dir = safeNum(r.Direction, 0);
      const cls = classifySayanProductionOp(code, title, dir, Boolean(r.UsedInProdWarehouse)) || SAYAN_PRODUCTION_OP_DEFS[code];
      if (!cls) continue;
      discoveredLines.push({
        opCode: code,
        opTitle: title || cls.title,
        lineKey: cls.lineKey || code,
        lineName: cls.lineName || title || `خط ${code}`,
        role: cls.role || 'OUTPUT',
        docsCount: Number(r.DocsCount || 0),
        totalQtyKg: round3(r.TotalQty)
      });
    }

    const totalProductionDocs = discoveredLines.reduce((acc, x) => acc + x.docsCount, 0);
    const bomFinishedCount = Number(bomCountRows?.[0]?.BomFinishedCount || 0);
    const realSayanLines = Array.isArray(realLinesDiscovery?.lines) ? realLinesDiscovery.lines : [];

    return {
      stage,
      fiscalYear: fyCode,
      fiscalYearShamsi: shamsiYear,
      mappingProfile: getEffectiveMappingProfileForStage(erpState, stage, options?.mappingProfile),
      stats: {
        linesCount: realSayanLines.length > 0 ? realSayanLines.length : discoveredLines.length,
        realMasterLinesCount: realSayanLines.length,
        totalProductionDocs,
        bomRecipesCount: bomFinishedCount
      },
      realLinesSourceTable: realLinesDiscovery?.sourceTable || '',
      realLinesColumns: realLinesDiscovery?.columns || [],
      realLinesDetectedMapping: realLinesDiscovery?.detectedMapping || null,
      realSayanLines,
      realLinesAssignmentTables: realLinesDiscovery?.assignmentTables || [],
      discoveredLines,
      sampleProductionDocs: (sampleRows || []).map((r) => ({
        docNo: toEnDigits(safeTrim(r.DocNo)),
        dateJalali: gregorianToShamsiStr(r.DocDate),
        opCode: toEnDigits(safeTrim(r.OpCode)),
        opTitle: safeTrim(r.OpTitle),
        itemCode: toEnDigits(safeTrim(r.ItemCode)),
        itemName: safeTrim(r.ItemName),
        qtyKg: round3(r.Qty)
      }))
    };
  }

  // STAGE 6: ACCOUNTING (CHART OF ACCOUNTS + VOUCHERS) PREVIEW
  if (stage === 'accounting') {
    const [coaCounts, voucherTypeSummary, voucherSourceSummary, sampleVouchers] = await Promise.all([
      querySayanSafe(
        db,
        `
        SELECT
          (SELECT COUNT(*) FROM ACT_TBL_004 WITH (NOLOCK)) AS GroupsCount,
          (SELECT COUNT(*) FROM ACT_TBL_005 WITH (NOLOCK)) AS KolCount,
          (SELECT COUNT(*) FROM ACT_TBL_006 WITH (NOLOCK)) AS MoeinCount,
          (SELECT COUNT(*) FROM ACT_TBL_007 WITH (NOLOCK) WHERE RTRIM(LTRIM(CAST(Field_003 AS NVARCHAR(64)))) NOT LIKE '17%') AS TafsiliCount
        `,
        20000
      ).catch(() => []),
      querySayanSafe(
        db,
        `
        SELECT
          RTRIM(LTRIM(CAST(ISNULL(Field_010, 0) AS NVARCHAR(16)))) AS VoucherTypeCode,
          COUNT(*) AS DocsCount
        FROM ACT_TBL_008 WITH (NOLOCK)
        WHERE Field_004 = ${fyCode}
        GROUP BY RTRIM(LTRIM(CAST(ISNULL(Field_010, 0) AS NVARCHAR(16))))
        ORDER BY COUNT(*) DESC
        `,
        25000
      ).catch(() => []),
      querySayanSafe(
        db,
        `
        SELECT
          RTRIM(LTRIM(CAST(ISNULL(Field_012, 1) AS NVARCHAR(16)))) AS SourceModuleCode,
          COUNT(*) AS DocsCount
        FROM ACT_TBL_008 WITH (NOLOCK)
        WHERE Field_004 = ${fyCode}
        GROUP BY RTRIM(LTRIM(CAST(ISNULL(Field_012, 1) AS NVARCHAR(16))))
        ORDER BY COUNT(*) DESC
        `,
        25000
      ).catch(() => []),
      querySayanSafe(
        db,
        `
        SELECT TOP 80
          RTRIM(LTRIM(CAST(h.Field_005 AS NVARCHAR(32)))) AS ArchiveCode,
          RTRIM(LTRIM(CAST(h.Field_006 AS NVARCHAR(32)))) AS VoucherNo,
          h.Field_008 AS DocDate,
          RTRIM(LTRIM(CAST(ISNULL(h.Field_010, 0) AS NVARCHAR(16)))) AS VoucherTypeCode,
          RTRIM(LTRIM(CAST(ISNULL(h.Field_012, 1) AS NVARCHAR(16)))) AS SourceModuleCode,
          RTRIM(LTRIM(CAST(ISNULL(h.Field_009, '') AS NVARCHAR(300)))) AS Description,
          ISNULL(SUM(ISNULL(TRY_CAST(l.Field_009 AS FLOAT), 0)), 0) AS TotalDebit,
          ISNULL(SUM(ISNULL(TRY_CAST(l.Field_010 AS FLOAT), 0)), 0) AS TotalCredit
        FROM ACT_TBL_008 h WITH (NOLOCK)
        LEFT JOIN ACT_TBL_009 l WITH (NOLOCK)
          ON l.Field_003 = h.Field_004 AND l.Field_004 = h.Field_005
        WHERE h.Field_004 = ${fyCode}
        GROUP BY h.Field_001, h.Field_005, h.Field_006, h.Field_008, h.Field_010, h.Field_012, h.Field_009
        ORDER BY CAST(h.Field_001 AS BIGINT) DESC
        `,
        30000
      ).catch(() => [])
    ]);

    const c0 = coaCounts?.[0] || {};
    const byType = (voucherTypeSummary || []).map((r) => {
      const code = toEnDigits(safeTrim(r.VoucherTypeCode)) || '0';
      return {
        code,
        label: SAYAN_VOUCHER_TYPE_MAP[code]?.label || `نوع ${code}`,
        docsCount: Number(r.DocsCount || 0)
      };
    });
    const bySource = (voucherSourceSummary || []).map((r) => {
      const code = toEnDigits(safeTrim(r.SourceModuleCode)) || '1';
      return {
        code,
        label: SAYAN_SOURCE_MODULE_MAP[code]?.label || `ماژول ${code}`,
        docsCount: Number(r.DocsCount || 0)
      };
    });
    const totalVouchers = byType.reduce((acc, x) => acc + x.docsCount, 0);

    return {
      stage,
      fiscalYear: fyCode,
      fiscalYearShamsi: shamsiYear,
      mappingProfile: getEffectiveMappingProfileForStage(erpState, stage, options?.mappingProfile),
      stats: {
        groupsCount: Number(c0.GroupsCount || 0),
        kolCount: Number(c0.KolCount || 0),
        moeinCount: Number(c0.MoeinCount || 0),
        tafsiliCount: Number(c0.TafsiliCount || 0),
        totalVouchers
      },
      byType,
      bySource,
      sampleVouchers: (sampleVouchers || []).map((r) => {
        const tCode = toEnDigits(safeTrim(r.VoucherTypeCode)) || '0';
        const mCode = toEnDigits(safeTrim(r.SourceModuleCode)) || '1';
        return {
          voucherNo: toEnDigits(safeTrim(r.VoucherNo || r.ArchiveCode)),
          archiveCode: toEnDigits(safeTrim(r.ArchiveCode)),
          dateJalali: gregorianToShamsiStr(r.DocDate),
          typeLabel: SAYAN_VOUCHER_TYPE_MAP[tCode]?.label || 'روزانه',
          sourceLabel: SAYAN_SOURCE_MODULE_MAP[mCode]?.label || 'مالی و حسابداری',
          description: safeTrim(r.Description),
          totalDebit: Math.round(safeNum(r.TotalDebit, 0)),
          totalCredit: Math.round(safeNum(r.TotalCredit, 0))
        };
      })
    };
  }

  // STAGE 5 (Extended): CARTONS, BARCODES & PRODUCTION WEIGHBRIDGE (REAL AGGREGATE COUNTS + SAMPLE PREVIEW)
  if (stage === 'cartons_weighbridge') {
    const profile = getEffectiveMappingProfileForStage(erpState, stage, options?.mappingProfile);
    const bpTables = erpState?.cutoverConfig?.sayanStagedMigration?.schemaBlueprint?.tables || [];
    const candTbl = safeTrim(profile?.sourceTableOverride) || bpTables.find((t) => t.domain === 'cartons_weighbridge' && t.rowCount > 0)?.tableName || '';
    const safeCandName = /^[A-Za-z0-9_]{1,64}$/.test(candTbl) ? candTbl : '';

    const [str11BarcodeStatsRows, str11BarcodeSampleRows, gnr07CountRows, gnr07Rows, dedicatedCountRows, dedicatedRows] = await Promise.all([
      querySayanSafe(
        db,
        `
        SELECT
          COUNT(*) AS TotalBarcodeLines,
          COUNT(DISTINCT COALESCE(
            NULLIF(RTRIM(LTRIM(CAST(t11.Field_028 AS NVARCHAR(100)))), ''),
            NULLIF(RTRIM(LTRIM(CAST(t11.Field_011 AS NVARCHAR(100)))), '')
          )) AS TotalDistinctBarcodes,
          SUM(ISNULL(TRY_CAST(t11.Field_006 AS FLOAT), 0)) AS TotalNetWeightKg
        FROM STR_TBL_011 t11 WITH (NOLOCK)
        WHERE t11.Field_003 = ${fyCode}
          AND t11.Field_012 = 1
          AND (
            NULLIF(RTRIM(LTRIM(CAST(t11.Field_028 AS NVARCHAR(100)))), '') IS NOT NULL
            OR NULLIF(RTRIM(LTRIM(CAST(t11.Field_011 AS NVARCHAR(100)))), '') IS NOT NULL
          )
        `,
        60000
      ).catch(() => []),
      querySayanSafe(
        db,
        `
        SELECT TOP 200
          CAST(t11.Field_001 AS BIGINT) AS LineId,
          t10.Field_001 AS HeaderId,
          RTRIM(LTRIM(CAST(t10.Field_005 AS NVARCHAR(32)))) AS ArchiveCode,
          RTRIM(LTRIM(CAST(t10.Field_006 AS NVARCHAR(32)))) AS DocNo,
          t10.Field_008 AS DocDate,
          RTRIM(LTRIM(CAST(t10.Field_009 AS NVARCHAR(16)))) AS OpCode,
          ISNULL(TRY_CAST(s06.Field_010 AS INT), 0) AS Direction,
          RTRIM(LTRIM(CAST(t10.Field_011 AS NVARCHAR(32)))) AS WarehouseCode,
          RTRIM(LTRIM(CAST(t11.Field_005 AS NVARCHAR(64)))) AS ItemCode,
          COALESCE(
            NULLIF(RTRIM(LTRIM(CAST(s04.Field_003 AS NVARCHAR(250)))), ''),
            NULLIF(RTRIM(LTRIM(CAST(t22.Field_004 AS NVARCHAR(250)))), ''),
            RTRIM(LTRIM(CAST(t11.Field_005 AS NVARCHAR(64))))
          ) AS ItemName,
          ISNULL(TRY_CAST(t11.Field_006 AS FLOAT), 0) AS NetQty,
          COALESCE(
            NULLIF(RTRIM(LTRIM(CAST(t11.Field_028 AS NVARCHAR(100)))), ''),
            NULLIF(RTRIM(LTRIM(CAST(t11.Field_011 AS NVARCHAR(100)))), '')
          ) AS Barcode,
          RTRIM(LTRIM(CAST(ISNULL(t11.Field_031, '') AS NVARCHAR(350)))) AS DetailNote
        FROM STR_TBL_011 t11 WITH (NOLOCK)
        INNER JOIN STR_TBL_010 t10 WITH (NOLOCK)
          ON t11.Field_004 = t10.Field_005 AND t11.Field_003 = t10.Field_004 AND t11.Field_012 = t10.Field_018
        LEFT JOIN STR_TBL_006 s06 WITH (NOLOCK) ON RTRIM(LTRIM(CAST(s06.Field_003 AS NVARCHAR(16)))) = RTRIM(LTRIM(CAST(t10.Field_009 AS NVARCHAR(16))))
        LEFT JOIN STR_TBL_004 s04 WITH (NOLOCK) ON RTRIM(LTRIM(CAST(s04.Field_004 AS NVARCHAR(64)))) = RTRIM(LTRIM(CAST(t11.Field_005 AS NVARCHAR(64))))
        LEFT JOIN IND_TBL_022 t22 WITH (NOLOCK) ON RTRIM(LTRIM(CAST(t22.Field_005 AS NVARCHAR(64)))) = RTRIM(LTRIM(CAST(t11.Field_005 AS NVARCHAR(64))))
        WHERE t11.Field_003 = ${fyCode}
          AND t10.Field_004 = ${fyCode}
          AND t10.Field_018 = 1
          AND t11.Field_012 = 1
          AND (
            NULLIF(RTRIM(LTRIM(CAST(t11.Field_028 AS NVARCHAR(100)))), '') IS NOT NULL
            OR NULLIF(RTRIM(LTRIM(CAST(t11.Field_011 AS NVARCHAR(100)))), '') IS NOT NULL
          )
        ORDER BY CAST(t11.Field_001 AS BIGINT) DESC
        `,
        60000
      ).catch(() => []),
      querySayanSafe(
        db,
        `SELECT COUNT(*) AS TotalGnr07 FROM GNR_TBL_007 WITH (NOLOCK) WHERE Field_003 IS NOT NULL AND Field_005 IS NOT NULL`,
        25000
      ).catch(() => []),
      querySayanSafe(
        db,
        `
        SELECT TOP 200
          RTRIM(LTRIM(CAST(g.Field_003 AS NVARCHAR(64)))) AS ItemCode,
          RTRIM(LTRIM(CAST(g.Field_005 AS NVARCHAR(100)))) AS Barcode,
          COALESCE(NULLIF(RTRIM(LTRIM(CAST(s04.Field_003 AS NVARCHAR(250)))), ''), RTRIM(LTRIM(CAST(g.Field_003 AS NVARCHAR(64))))) AS ItemName
        FROM GNR_TBL_007 g WITH (NOLOCK)
        LEFT JOIN STR_TBL_004 s04 WITH (NOLOCK) ON RTRIM(LTRIM(CAST(s04.Field_004 AS NVARCHAR(64)))) = RTRIM(LTRIM(CAST(g.Field_003 AS NVARCHAR(64))))
        WHERE g.Field_003 IS NOT NULL AND g.Field_005 IS NOT NULL
        `,
        25000
      ).catch(() => []),
      safeCandName
        ? querySayanSafe(db, `SELECT COUNT(*) AS Cnt FROM [dbo].[${safeCandName}] WITH (NOLOCK)`, 20000).catch(() => [])
        : Promise.resolve([]),
      safeCandName
        ? querySayanSafe(db, `SELECT TOP 150 * FROM [dbo].[${safeCandName}] WITH (NOLOCK)`, 25000).catch(() => [])
        : Promise.resolve([])
    ]);

    const stat0 = str11BarcodeStatsRows?.[0] || {};
    const liveDistinctBarcodes = Number(stat0.TotalDistinctBarcodes || 0);
    const liveTotalBarcodeLines = Number(stat0.TotalBarcodeLines || 0);
    const liveTotalNetWeightKg = round3(stat0.TotalNetWeightKg || 0);
    const liveGnr07Count = Number(gnr07CountRows?.[0]?.TotalGnr07 || (gnr07Rows || []).length || 0);
    const liveDedicatedCount = Number(dedicatedCountRows?.[0]?.Cnt || (dedicatedRows || []).length || 0);

    const result = buildSayanCartonsPreviewData({
      gnr07Rows,
      prodLineDocRows: str11BarcodeSampleRows,
      dedicatedRows,
      dedicatedTableName: safeCandName,
      confirmedItems: erpState?.items || [],
      confirmedWarehouses: erpState?.warehouses || [],
      fyCode,
      shamsiYear,
      mappingProfile: profile,
      overrideStats: {
        totalCartons: Math.max(liveDistinctBarcodes, (dedicatedRows || []).length, 0),
        totalBarcodeLines: liveTotalBarcodeLines,
        totalNetWeightKg: liveTotalNetWeightKg > 0 ? liveTotalNetWeightKg : undefined,
        barcodesDiscovered: liveGnr07Count,
        dedicatedTableRows: liveDedicatedCount
      }
    });

    return {
      stage,
      fiscalYear: fyCode,
      fiscalYearShamsi: shamsiYear,
      mappingProfile: profile,
      ...result
    };
  }

  // STAGE 7 (Extended): SALES ORDERS, REMITTANCES & PURCHASE/SALES DOCS
  // Authoritative multi-subsystem extraction across active FY:
  //   - Field_018 = 2 (خرید و فروش): Op 11 پیش‌فاکتور، 12 فاکتور فروش، 13 مرجوعی فروش، 14 فاکتور خرید، 15 مرجوعی خرید، 16 فاکتور خرید قطعات، 18 مرجوعی خرید قطعات
  //   - Field_018 = 1 (انبارداری):   Op 23 حواله فروش (خروج انبار برای فروش) + STR_TBL_021 لینک به فاکتور فروش
  //   - Field_018 = 3 (دریافت سفارشات): درخواست خرید / پیش‌فاکتور خرید / سفارشات (Op 50..57 و سایر عملیات سفارشات) + STR_TBL_029
  if (stage === 'sales_orders_trade') {
    const profile = getEffectiveMappingProfileForStage(erpState, stage, options?.mappingProfile);

    const [opSummaryRows, remLinkSummaryRows, sampleTradeRows, sampleRemRows, sampleOrderRows] = await Promise.all([
      querySayanSafe(db, buildStage7OpSummarySql(fyCode), 45000).catch(() => []),
      querySayanSafe(db, buildStage7RemLinkSummarySql(fyCode), 35000).catch(() => []),
      querySayanSafe(db, buildStage7SampleTradeHeadersSql(fyCode, 100), 40000).catch(() => []),
      querySayanSafe(db, buildStage7SampleRemHeadersSql(fyCode, 80), 40000).catch(() => []),
      querySayanSafe(db, buildStage7SampleOrderHeadersSql(fyCode, 80), 40000).catch(() => [])
    ]);

    const result = buildSayanSalesTradePreviewData({
      opSummaryRows,
      remLinkSummaryRows,
      sampleTradeRows,
      sampleRemRows,
      sampleOrderRows,
      confirmedWarehouses: erpState?.warehouses || [],
      confirmedParties: erpState?.parties || [],
      fyCode,
      shamsiYear,
      mappingProfile: profile
    });

    return {
      stage,
      fiscalYear: fyCode,
      fiscalYearShamsi: shamsiYear,
      mappingProfile: profile,
      ...result
    };
  }

  // STAGE 9 (Extended): TREASURY, CHEQUES, CASHBOXES & BANK ACCOUNTS
  if (stage === 'treasury_cheques') {
    const profile = getEffectiveMappingProfileForStage(erpState, stage, options?.mappingProfile);
    const bpTables = erpState?.cutoverConfig?.sayanStagedMigration?.schemaBlueprint?.tables || [];
    const trsCand = safeTrim(profile?.sourceTableOverride) || bpTables.find((t) => t.domain === 'treasury_cheques' && t.rowCount > 0)?.tableName || '';
    const safeTrsTbl = /^[A-Za-z0-9_]{1,64}$/.test(trsCand) ? trsCand : '';

    const [bankTafsilRows, treasuryVoucherRows, dedicatedTrsRows] = await Promise.all([
      querySayanSafe(
        db,
        `
        SELECT TOP 300
          RTRIM(LTRIM(CAST(Field_003 AS NVARCHAR(64)))) AS Code,
          RTRIM(LTRIM(CAST(Field_004 AS NVARCHAR(64)))) AS ParentCode,
          RTRIM(LTRIM(CAST(Field_006 AS NVARCHAR(250)))) AS Title
        FROM ACT_TBL_007 WITH (NOLOCK)
        WHERE Field_006 IS NOT NULL
          AND (
            Field_006 LIKE N'%بانک%'
            OR Field_006 LIKE N'%صندوق%'
            OR Field_006 LIKE N'%تنخواه%'
            OR Field_006 LIKE N'%ملت%'
            OR Field_006 LIKE N'%ملی%'
            OR Field_006 LIKE N'%صادرات%'
            OR Field_006 LIKE N'%تجارت%'
            OR Field_006 LIKE N'%سپه%'
            OR Field_006 LIKE N'%پاسارگاد%'
            OR Field_006 LIKE N'%سامان%'
            OR Field_006 LIKE N'%پارسیان%'
            OR Field_006 LIKE N'%کشاورزی%'
          )
        `,
        25000
      ).catch(() => []),
      querySayanSafe(
        db,
        `
        SELECT TOP 400
          h.Field_001 AS HeaderId,
          RTRIM(LTRIM(CAST(h.Field_005 AS NVARCHAR(32)))) AS ArchiveCode,
          RTRIM(LTRIM(CAST(h.Field_006 AS NVARCHAR(32)))) AS VoucherNo,
          h.Field_008 AS DocDate,
          RTRIM(LTRIM(CAST(ISNULL(h.Field_012, 1) AS NVARCHAR(16)))) AS SourceModuleCode,
          RTRIM(LTRIM(CAST(ISNULL(h.Field_009, '') AS NVARCHAR(300)))) AS HeaderDesc,
          RTRIM(LTRIM(CAST(ISNULL(l.Field_005, '') AS NVARCHAR(64)))) AS MoeinCode,
          RTRIM(LTRIM(CAST(ISNULL(l.Field_006, '') AS NVARCHAR(64)))) AS TafsilCode,
          RTRIM(LTRIM(CAST(ISNULL(t7.Field_006, '') AS NVARCHAR(200)))) AS TafsilTitle,
          ISNULL(TRY_CAST(l.Field_009 AS FLOAT), 0) AS Debit,
          ISNULL(TRY_CAST(l.Field_010 AS FLOAT), 0) AS Credit,
          RTRIM(LTRIM(CAST(ISNULL(l.Field_011, '') AS NVARCHAR(300)))) AS LineDesc
        FROM ACT_TBL_008 h WITH (NOLOCK)
        INNER JOIN ACT_TBL_009 l WITH (NOLOCK) ON l.Field_003 = h.Field_004 AND l.Field_004 = h.Field_005
        LEFT JOIN ACT_TBL_007 t7 WITH (NOLOCK) ON RTRIM(LTRIM(CAST(t7.Field_003 AS NVARCHAR(64)))) = RTRIM(LTRIM(CAST(l.Field_006 AS NVARCHAR(64))))
        WHERE h.Field_004 = ${fyCode}
          AND (
            h.Field_012 = 5
            OR h.Field_009 LIKE N'%چک%'
            OR h.Field_009 LIKE N'%دریافت%'
            OR h.Field_009 LIKE N'%پرداخت%'
            OR h.Field_009 LIKE N'%خزانه%'
            OR l.Field_011 LIKE N'%چک%'
            OR l.Field_011 LIKE N'%صیاد%'
          )
        ORDER BY CAST(h.Field_001 AS BIGINT) DESC
        `,
        35000
      ).catch(() => []),
      safeTrsTbl
        ? querySayanSafe(db, `SELECT TOP 200 * FROM [dbo].[${safeTrsTbl}] WITH (NOLOCK)`, 20000).catch(() => [])
        : Promise.resolve([])
    ]);

    const result = buildSayanTreasuryPreviewData({
      bankTafsilRows,
      treasuryVoucherRows,
      dedicatedTrsRows,
      fyCode,
      shamsiYear,
      mappingProfile: profile
    });

    return {
      stage,
      fiscalYear: fyCode,
      fiscalYearShamsi: shamsiYear,
      mappingProfile: profile,
      ...result
    };
  }

  // STAGE 10 (Extended): PAYROLL & FIXED ASSETS
  if (stage === 'payroll_fixed_assets') {
    const profile = getEffectiveMappingProfileForStage(erpState, stage, options?.mappingProfile);
    const [personRows, salaryVoucherRows, assetTafsilRows] = await Promise.all([
      querySayanSafe(
        db,
        `
        SELECT TOP 400
          RTRIM(LTRIM(CAST(Field_003 AS NVARCHAR(64)))) AS Code,
          RTRIM(LTRIM(CAST(ISNULL(Field_006, '') AS NVARCHAR(120)))) AS FirstName,
          RTRIM(LTRIM(CAST(ISNULL(Field_007, '') AS NVARCHAR(120)))) AS LastName,
          RTRIM(LTRIM(CAST(ISNULL(Field_008, '') AS NVARCHAR(200)))) AS OrgName,
          RTRIM(LTRIM(CAST(ISNULL(Field_011, '') AS NVARCHAR(32)))) AS NationalId,
          RTRIM(LTRIM(CAST(ISNULL(Field_014, '') AS NVARCHAR(64)))) AS Phone
        FROM GNR_TBL_001 WITH (NOLOCK)
        WHERE Field_003 IS NOT NULL
        `,
        25000
      ).catch(() => []),
      querySayanSafe(
        db,
        `
        SELECT TOP 300
          h.Field_001 AS HeaderId,
          RTRIM(LTRIM(CAST(h.Field_006 AS NVARCHAR(32)))) AS VoucherNo,
          h.Field_008 AS DocDate,
          RTRIM(LTRIM(CAST(ISNULL(h.Field_009, '') AS NVARCHAR(300)))) AS HeaderDesc,
          RTRIM(LTRIM(CAST(ISNULL(l.Field_006, '') AS NVARCHAR(64)))) AS TafsilCode,
          RTRIM(LTRIM(CAST(ISNULL(t7.Field_006, '') AS NVARCHAR(200)))) AS TafsilTitle,
          ISNULL(TRY_CAST(l.Field_009 AS FLOAT), 0) AS Debit,
          ISNULL(TRY_CAST(l.Field_010 AS FLOAT), 0) AS Credit,
          RTRIM(LTRIM(CAST(ISNULL(l.Field_011, '') AS NVARCHAR(300)))) AS LineDesc
        FROM ACT_TBL_008 h WITH (NOLOCK)
        INNER JOIN ACT_TBL_009 l WITH (NOLOCK) ON l.Field_003 = h.Field_004 AND l.Field_004 = h.Field_005
        LEFT JOIN ACT_TBL_007 t7 WITH (NOLOCK) ON RTRIM(LTRIM(CAST(t7.Field_003 AS NVARCHAR(64)))) = RTRIM(LTRIM(CAST(l.Field_006 AS NVARCHAR(64))))
        WHERE h.Field_004 = ${fyCode}
          AND (
            h.Field_009 LIKE N'%حقوق%'
            OR h.Field_009 LIKE N'%دستمزد%'
            OR h.Field_009 LIKE N'%بیمه%'
            OR l.Field_011 LIKE N'%حقوق%'
          )
        ORDER BY CAST(h.Field_001 AS BIGINT) DESC
        `,
        30000
      ).catch(() => []),
      querySayanSafe(
        db,
        `
        SELECT TOP 300
          RTRIM(LTRIM(CAST(t7.Field_003 AS NVARCHAR(64)))) AS Code,
          RTRIM(LTRIM(CAST(t7.Field_006 AS NVARCHAR(250)))) AS Title,
          ISNULL((SELECT SUM(ISNULL(TRY_CAST(l.Field_009 AS FLOAT), 0)) FROM ACT_TBL_009 l WITH (NOLOCK) WHERE l.Field_003 = ${fyCode} AND RTRIM(LTRIM(CAST(l.Field_006 AS NVARCHAR(64)))) = RTRIM(LTRIM(CAST(t7.Field_003 AS NVARCHAR(64))))), 0) AS TotalCost
        FROM ACT_TBL_007 t7 WITH (NOLOCK)
        WHERE t7.Field_006 LIKE N'%ماشین%'
           OR t7.Field_006 LIKE N'%تجهیزات%'
           OR t7.Field_006 LIKE N'%ساختمان%'
           OR t7.Field_006 LIKE N'%خودرو%'
           OR t7.Field_006 LIKE N'%وانت%'
           OR t7.Field_006 LIKE N'%لیفتراک%'
           OR t7.Field_006 LIKE N'%اثاثیه%'
           OR t7.Field_006 LIKE N'%دارایی%'
        `,
        25000
      ).catch(() => [])
    ]);

    const result = buildSayanPayrollAssetsPreviewData({
      personRows,
      salaryVoucherRows,
      assetTafsilRows,
      fyCode,
      shamsiYear,
      mappingProfile: profile
    });

    return {
      stage,
      fiscalYear: fyCode,
      fiscalYearShamsi: shamsiYear,
      mappingProfile: profile,
      ...result
    };
  }

  throw new Error(`مرحله پشتیبانی نمی‌شود: ${stage}`);
};

// ============================================================================
// ISOLATED STAGE COMMITS (EACH STAGE WRITES STRICTLY ITS OWN SLICE!)
// ============================================================================

const markStageConfirmed = (erpState, stage, { confirmedBy = 'مدیر سیستم', counts = {}, extra = {} }) => {
  erpState.cutoverConfig = erpState.cutoverConfig || {};
  const prevMig = erpState.cutoverConfig.sayanStagedMigration || { stages: {}, selectedWarehouseCodes: [] };
  erpState.cutoverConfig.sayanStagedMigration = {
    ...prevMig,
    ...extra,
    stages: {
      ...(prevMig.stages || {}),
      [stage]: {
        status: 'confirmed',
        confirmedAt: Date.now(),
        confirmedBy,
        counts
      }
    }
  };
};

/**
 * Pure commit helpers (exported for 100% deterministic unit testing without live SQL!)
 */
export const applyStage1CommodityGroupsCommit = (erpState, previewResult, { confirmedBy = 'مدیر سیستم' } = {}) => {
  const existingManual = (Array.isArray(erpState.commodityGroups) ? erpState.commodityGroups : []).filter((g) => {
    if (!g) return false;
    const id = safeTrim(g.id);
    const code = safeTrim(g.code);
    if (id.startsWith('grp_sayan_') || g.sayanOrigin) return false;
    if (/^GRP-0[1-9]$/i.test(code)) return false;
    return true;
  });

  const nextGroups = [...existingManual, ...(previewResult.groups || [])];
  erpState.commodityGroups = nextGroups;
  markStageConfirmed(erpState, 'commodity_groups', {
    confirmedBy,
    counts: {
      total: (previewResult.groups || []).length,
      rootCount: previewResult.stats?.rootCount || 0,
      subGroupCount: previewResult.stats?.subGroupCount || 0,
      source: previewResult.effectiveSource
    }
  });
  return {
    sectionKey: 'labels_warehouse',
    partialPayload: {
      companyName: erpState.companyName,
      activeFiscalYear: erpState.activeFiscalYear,
      fiscalYears: erpState.fiscalYears,
      cutoverConfig: erpState.cutoverConfig,
      commodityGroups: erpState.commodityGroups
    },
    counts: {
      commodityGroups: nextGroups.length,
      rootCount: previewResult.stats?.rootCount || 0,
      subGroupCount: previewResult.stats?.subGroupCount || 0
    }
  };
};

export const applyStage2ItemsCommit = (erpState, itemsPreviewResult, { confirmedBy = 'مدیر سیستم' } = {}) => {
  const existingManual = (Array.isArray(erpState.items) ? erpState.items : []).filter((it) => {
    if (!it) return false;
    const id = safeTrim(it.id);
    return !id.startsWith('itm_sayan_') && !it.sayanOrigin;
  });
  const existingByCode = new Map(
    (Array.isArray(erpState.items) ? erpState.items : []).map((it) => [toEnDigits(safeTrim(it?.code)), it])
  );

  // Preserve any existing stockByWarehouse if Stage 4 already ran
  const freshSayanItems = (itemsPreviewResult.items || []).map((it) => {
    const prev = existingByCode.get(it.code);
    if (prev && prev.stockByWarehouse && Object.keys(prev.stockByWarehouse).length > 0) {
      return {
        ...it,
        warehouseId: prev.warehouseId || it.warehouseId,
        stockQty: prev.stockQty ?? it.stockQty,
        stockByWarehouse: prev.stockByWarehouse,
        sayanTurnover: prev.sayanTurnover
      };
    }
    return it;
  });

  erpState.items = [...existingManual, ...freshSayanItems];
  markStageConfirmed(erpState, 'items', {
    confirmedBy,
    counts: {
      total: freshSayanItems.length,
      matchedGroupCount: itemsPreviewResult.stats?.matchedGroupCount || 0,
      unmatchedGroupCount: itemsPreviewResult.stats?.unmatchedGroupCount || 0
    }
  });

  return {
    sectionKey: 'labels_warehouse',
    partialPayload: {
      companyName: erpState.companyName,
      activeFiscalYear: erpState.activeFiscalYear,
      fiscalYears: erpState.fiscalYears,
      cutoverConfig: erpState.cutoverConfig,
      items: erpState.items
    },
    counts: {
      items: erpState.items.length,
      matchedGroupCount: itemsPreviewResult.stats?.matchedGroupCount || 0,
      unmatchedGroupCount: itemsPreviewResult.stats?.unmatchedGroupCount || 0
    }
  };
};

export const applyStage3WarehousesCommit = (
  erpState,
  warehousesPreviewResult,
  {
    selectedWarehouseCodes = [],
    typeOverrides = {},
    createAutoGroups = false,
    confirmedBy = 'مدیر سیستم'
  } = {}
) => {
  const selectedSet = new Set(
    (Array.isArray(selectedWarehouseCodes) ? selectedWarehouseCodes : [])
      .map((c) => toEnDigits(safeTrim(c)))
      .filter(Boolean)
  );
  const allCandidates = Array.isArray(warehousesPreviewResult?.warehouses)
    ? warehousesPreviewResult.warehouses
    : [];
  const chosenSayan =
    selectedSet.size > 0
      ? allCandidates.filter((w) => selectedSet.has(toEnDigits(safeTrim(w.code))))
      : allCandidates;

  const builtWhGroupsMap = new Map();
  const finalizedSayanWarehouses = chosenSayan.map((w) => {
    const finalType = safeTrim(typeOverrides?.[w.code]) || w.type || inferWarehouseType(w.code, w.name);
    let wgId = null;
    if (createAutoGroups) {
      const def = WAREHOUSE_GROUP_DEFS[finalType] || WAREHOUSE_GROUP_DEFS.GENERAL;
      if (!builtWhGroupsMap.has(def.id)) {
        builtWhGroupsMap.set(def.id, {
          id: def.id,
          code: def.code,
          name: def.name,
          parentId: null,
          isActive: true,
          sayanOrigin: true,
          description: 'گروه‌بندی انبارهای رسمی سایان'
        });
      }
      wgId = def.id;
    }
    return {
      id: w.id || `wh_sayan_${w.code}`,
      code: w.code,
      name: w.name,
      type: finalType,
      warehouseGroupId: wgId,
      location: w.location || '',
      managerName: w.managerName || '',
      isProductionFloor: finalType === 'PRODUCTION_FLOOR' || w.code === '12',
      assignedGroupIds: Array.isArray(w.assignedGroupIds) ? w.assignedGroupIds : [],
      assignedItemIds: Array.isArray(w.assignedItemIds) ? w.assignedItemIds : [],
      sayanOrigin: true
    };
  });

  // Preserve ONLY genuine manual Delkam warehouses (strictly strip fake 102/WH-PRD/wh_main templates)
  const existingManualWarehouses = (Array.isArray(erpState.warehouses) ? erpState.warehouses : []).filter((w) => {
    if (!w) return false;
    const id = safeTrim(w.id);
    if (id.startsWith('wh_sayan_') || w.sayanOrigin) return false;
    return true;
  });

  erpState.warehouses = [...existingManualWarehouses, ...finalizedSayanWarehouses];
  // Strictly strip empty synthetic WHG-* groups while keeping genuine manual warehouse groups
  const existingManualWhGroups = (Array.isArray(erpState.warehouseGroups) ? erpState.warehouseGroups : []).filter((g) => {
    if (!g) return false;
    const id = safeTrim(g.id);
    const code = safeTrim(g.code).toUpperCase();
    if (id.startsWith('whg_sayan_') || g.sayanOrigin || /^WHG-(FIN|RAW|PRD|WST|PKG|GEN)$/.test(code)) return false;
    return true;
  });
  erpState.warehouseGroups = [...existingManualWhGroups, ...Array.from(builtWhGroupsMap.values())];

  // Run sanitizer with pruneTemplateSeeds: true so fake 102 / WH-PRD can NEVER survive!
  sanitizeErpStateCollections(erpState, {
    hasRealSayanWarehouses: finalizedSayanWarehouses.length > 0,
    pruneTemplateSeeds: true
  });

  const confirmedCodes = finalizedSayanWarehouses.map((w) => w.code);
  markStageConfirmed(erpState, 'warehouses', {
    confirmedBy,
    extra: { selectedWarehouseCodes: confirmedCodes },
    counts: {
      warehouses: finalizedSayanWarehouses.length,
      warehouseGroups: builtWhGroupsMap.size,
      selectedCodes: confirmedCodes
    }
  });

  return {
    sectionKey: 'labels_warehouse',
    allowEmptyWarehouses: true,
    partialPayload: {
      companyName: erpState.companyName,
      activeFiscalYear: erpState.activeFiscalYear,
      fiscalYears: erpState.fiscalYears,
      cutoverConfig: erpState.cutoverConfig,
      warehouseGroups: erpState.warehouseGroups,
      warehouses: erpState.warehouses
    },
    counts: {
      warehouses: erpState.warehouses.length,
      warehouseGroups: erpState.warehouseGroups.length
    }
  };
};

/**
 * Full Live Commit Dispatcher for any of the 6 isolated stages.
 */
export const commitSayanStage = async ({
  db: dbArg = null,
  stage,
  companyId,
  options = {},
  confirmedBy = 'مدیر سیستم',
  hooks,
  onProgress = null
}) => {
  const reportProgress = (msg) => {
    try {
      if (typeof onProgress === 'function' && msg) onProgress(msg);
    } catch {
      // ignore progress callback errors
    }
  };
  const db = dbArg || getDb();
  if (!STAGED_MIGRATION_STAGE_IDS.includes(stage)) {
    throw new Error(`مرحله نامعتبر است: ${stage}`);
  }

  const loaded = await hooks.loadCompanyState(db, companyId);
  const { erpState, companyId: canonicalCompanyId, companyName, settingsCompany } = loaded;
  const fyInfo = await resolveLiveActiveFyCode(db, options.fiscalYear);

  // STAGE 1 COMMIT: ONLY commodityGroups
  if (stage === 'commodity_groups') {
    const preview = await previewSayanStage({ db, stage: 'commodity_groups', erpState, options });
    const applied = applyStage1CommodityGroupsCommit(erpState, preview, { confirmedBy });
    const finalState = await hooks.persistStageSection({
      db,
      companyId: canonicalCompanyId,
      companyName,
      settingsCompany,
      erpState,
      sectionKey: applied.sectionKey,
      partialPayload: applied.partialPayload
    });
    return {
      stage,
      fiscalYear: fyInfo.fyCode,
      fiscalYearShamsi: fyInfo.shamsiYear,
      counts: applied.counts,
      state: finalState
    };
  }

  // STAGE 2 COMMIT: ONLY items (linked to Stage-1 commodityGroups)
  if (stage === 'items') {
    const [unitNameByCode, str04Rows, ind22Rows, gnr03ItemRows, ind21Rows, gnr07BarcodeRows] = await Promise.all([
      fetchUnitLookup(db),
      querySayanSafe(db, `SELECT RTRIM(LTRIM(CAST(Field_004 AS NVARCHAR(64)))) AS ItemCode, RTRIM(LTRIM(CAST(Field_003 AS NVARCHAR(250)))) AS ItemName FROM STR_TBL_004 WITH (NOLOCK) WHERE Field_004 IS NOT NULL`, 30000).catch(() => []),
      querySayanSafe(db, `SELECT RTRIM(LTRIM(CAST(Field_005 AS NVARCHAR(64)))) AS ItemCode, RTRIM(LTRIM(CAST(Field_004 AS NVARCHAR(250)))) AS ItemName, RTRIM(LTRIM(CAST(Field_006 AS NVARCHAR(32)))) AS UnitCode FROM IND_TBL_022 WITH (NOLOCK) WHERE Field_005 IS NOT NULL`, 30000).catch(() => []),
      querySayanSafe(db, `SELECT RTRIM(LTRIM(CAST(Field_003 AS NVARCHAR(64)))) AS ItemCode, RTRIM(LTRIM(CAST(Field_008 AS NVARCHAR(250)))) AS ItemName, RTRIM(LTRIM(CAST(Field_007 AS NVARCHAR(32)))) AS UnitCode FROM GNR_TBL_003 WITH (NOLOCK) WHERE LEN(RTRIM(LTRIM(CAST(Field_003 AS NVARCHAR(64))))) >= 6`, 30000).catch(() => []),
      querySayanSafe(db, `SELECT DISTINCT RTRIM(LTRIM(CAST(Field_004 AS NVARCHAR(64)))) AS ItemCode, RTRIM(LTRIM(CAST(Field_003 AS NVARCHAR(64)))) AS GroupCode FROM IND_TBL_021 WITH (NOLOCK) WHERE Field_004 IS NOT NULL AND Field_003 IS NOT NULL`, 25000).catch(() => []),
      querySayanSafe(db, `SELECT RTRIM(LTRIM(CAST(Field_003 AS NVARCHAR(64)))) AS ItemCode, RTRIM(LTRIM(CAST(Field_005 AS NVARCHAR(100)))) AS Barcode FROM GNR_TBL_007 WITH (NOLOCK) WHERE Field_003 IS NOT NULL AND Field_005 IS NOT NULL`, 20000).catch(() => [])
    ]);

    const itemsPreview = buildSayanItemsPreviewData({
      confirmedGroups: erpState.commodityGroups || [],
      str04Rows,
      ind22Rows,
      gnr03ItemRows,
      ind21Rows,
      gnr07BarcodeRows,
      unitNameByCode
    });
    const applied = applyStage2ItemsCommit(erpState, itemsPreview, { confirmedBy });
    const finalState = await hooks.persistStageSection({
      db,
      companyId: canonicalCompanyId,
      companyName,
      settingsCompany,
      erpState,
      sectionKey: applied.sectionKey,
      partialPayload: applied.partialPayload
    });
    return {
      stage,
      fiscalYear: fyInfo.fyCode,
      fiscalYearShamsi: fyInfo.shamsiYear,
      counts: applied.counts,
      state: finalState
    };
  }

  // STAGE 3 COMMIT: ONLY warehouses (+ optional clean warehouseGroups)
  if (stage === 'warehouses') {
    const preview = await previewSayanStage({ db, stage: 'warehouses', erpState, options });
    const applied = applyStage3WarehousesCommit(erpState, preview, {
      selectedWarehouseCodes: options.selectedWarehouseCodes || [],
      typeOverrides: options.typeOverrides || {},
      createAutoGroups: Boolean(options.createAutoGroups),
      confirmedBy
    });
    const finalState = await hooks.persistStageSection({
      db,
      companyId: canonicalCompanyId,
      companyName,
      settingsCompany,
      erpState,
      sectionKey: applied.sectionKey,
      partialPayload: applied.partialPayload,
      pgOptions: { allowEmptyWarehouses: true }
    });
    return {
      stage,
      fiscalYear: fyInfo.fyCode,
      fiscalYearShamsi: fyInfo.shamsiYear,
      counts: applied.counts,
      state: finalState
    };
  }

  // STAGE 4 COMMIT: ONLY warehouseDocuments & stockByWarehouse (STRICTLY preserving confirmed Stage 1/2/3!)
  if (stage === 'warehouse_docs') {
    const confirmedWhSnapshot = JSON.parse(JSON.stringify(erpState.warehouses || []));
    const confirmedWhGroupsSnapshot = JSON.parse(JSON.stringify(erpState.warehouseGroups || []));
    const confirmedCommGroupsSnapshot = JSON.parse(JSON.stringify(erpState.commodityGroups || []));

    const selectedCodes =
      Array.isArray(options.selectedWarehouseCodes) && options.selectedWarehouseCodes.length > 0
        ? options.selectedWarehouseCodes.map((c) => toEnDigits(safeTrim(c))).filter(Boolean)
        : Array.isArray(erpState.cutoverConfig?.sayanStagedMigration?.selectedWarehouseCodes) &&
          erpState.cutoverConfig.sayanStagedMigration.selectedWarehouseCodes.length > 0
        ? erpState.cutoverConfig.sayanStagedMigration.selectedWarehouseCodes
        : confirmedWhSnapshot.filter((w) => w?.sayanOrigin).map((w) => toEnDigits(safeTrim(w.code)));

    const selectedCodeSet = new Set(selectedCodes);

    // Clear old Sayan warehouseDocuments before fresh active-FY import (preserve manual Delkam docs)
    erpState.warehouseDocuments = (Array.isArray(erpState.warehouseDocuments) ? erpState.warehouseDocuments : []).filter(
      (d) => d && !(String(d.id || '').startsWith('whd_sayan_') || d.createdBy === 'SAYAN_MIRROR' || d.sayanOrigin === true)
    );

    const syncRes = await importSayanReportsWarehousesAndStockIntoErp({
      db,
      erpState,
      fiscalYear: fyInfo.fyCode,
      includePartsWarehouses: true,
      incremental: false,
      includeDocuments: true,
      includeBarcodes: false,
      warehouseCodesFilter: selectedCodes,
      skipGroupsMetadata: true,
      onProgress: reportProgress
    });

    // Restore Stage 1 & Stage 3 snapshots STRICTLY so Stage 4 NEVER alters confirmed groups or warehouses!
    erpState.commodityGroups = confirmedCommGroupsSnapshot;
    erpState.warehouseGroups = confirmedWhGroupsSnapshot;
    if (confirmedWhSnapshot.length > 0) {
      erpState.warehouses = confirmedWhSnapshot;
    }

    // Filter docs & stockByWarehouse strictly to the user's confirmed Stage-3 warehouses when specified
    if (selectedCodeSet.size > 0) {
      const allowedWhIds = new Set(
        erpState.warehouses
          .filter((w) => selectedCodeSet.has(toEnDigits(safeTrim(w.code))) || !w.sayanOrigin)
          .map((w) => w.id)
      );
      erpState.warehouseDocuments = (erpState.warehouseDocuments || []).filter((d) => {
        if (!d) return false;
        const isSayanDoc = String(d.id || '').startsWith('whd_sayan_') || d.sayanOrigin === true;
        if (!isSayanDoc) return true;
        const srcOk = d.sourceWarehouseId && allowedWhIds.has(d.sourceWarehouseId);
        const tgtOk = d.targetWarehouseId && allowedWhIds.has(d.targetWarehouseId);
        return Boolean(srcOk || tgtOk);
      });
      for (const it of erpState.items || []) {
        if (it?.stockByWarehouse && typeof it.stockByWarehouse === 'object') {
          const filteredMap = {};
          let sum = 0;
          for (const [wid, qty] of Object.entries(it.stockByWarehouse)) {
            if (allowedWhIds.has(wid)) {
              filteredMap[wid] = qty;
              sum += Number(qty || 0);
            }
          }
          it.stockByWarehouse = filteredMap;
          if (it.sayanOrigin) it.stockQty = round3(sum);
        }
      }
    }

    const activeDocsCount = (erpState.warehouseDocuments || []).filter((d) => d?.sayanOrigin).length;
    markStageConfirmed(erpState, 'warehouse_docs', {
      confirmedBy,
      counts: {
        docsConverted: activeDocsCount,
        fiscalYearShamsi: fyInfo.shamsiYear,
        warehousesScoped: selectedCodeSet.size
      }
    });

    const finalState = await hooks.persistStageSection({
      db,
      companyId: canonicalCompanyId,
      companyName,
      settingsCompany,
      erpState,
      sectionKey: 'labels_warehouse',
      partialPayload: {
        companyName: erpState.companyName,
        activeFiscalYear: erpState.activeFiscalYear,
        fiscalYears: erpState.fiscalYears,
        cutoverConfig: erpState.cutoverConfig,
        items: erpState.items,
        warehouseDocuments: erpState.warehouseDocuments
      }
    });

    return {
      stage,
      fiscalYear: fyInfo.fyCode,
      fiscalYearShamsi: fyInfo.shamsiYear,
      counts: {
        docsConverted: activeDocsCount,
        itemsUpdated: syncRes?.itemsSynced || 0
      },
      state: finalState
    };
  }

  // STAGE 5 COMMIT: ONLY productionLines, boms, productionVouchers, productionOrders
  if (stage === 'production') {
    const confirmedWhSnapshot = JSON.parse(JSON.stringify(erpState.warehouses || []));
    const confirmedWhGroupsSnapshot = JSON.parse(JSON.stringify(erpState.warehouseGroups || []));
    const confirmedCommGroupsSnapshot = JSON.parse(JSON.stringify(erpState.commodityGroups || []));
    const confirmedItemsSnapshot = JSON.parse(JSON.stringify(erpState.items || []));

    const res = await importSayanProductionIntoErp({
      db,
      erpState,
      fiscalYear: fyInfo.fyCode,
      incremental: false,
      resetBeforeSync: true
    });

    // Strictly restore confirmed Stage 1-3 snapshots so Stage 5 NEVER mutates warehouses, warehouseGroups, or commodityGroups
    erpState.warehouses = confirmedWhSnapshot;
    erpState.warehouseGroups = confirmedWhGroupsSnapshot;
    erpState.commodityGroups = confirmedCommGroupsSnapshot;
    if (confirmedItemsSnapshot.length > 0 && erpState.items.length < confirmedItemsSnapshot.length) {
      erpState.items = confirmedItemsSnapshot;
    }

    markStageConfirmed(erpState, 'production', {
      confirmedBy,
      counts: {
        productionLines: (erpState.productionLines || []).length,
        boms: (erpState.boms || []).length,
        productionVouchers: (erpState.productionVouchers || []).length
      }
    });

    const finalState = await hooks.persistStageSection({
      db,
      companyId: canonicalCompanyId,
      companyName,
      settingsCompany,
      erpState,
      sectionKey: 'production',
      partialPayload: {
        companyName: erpState.companyName,
        activeFiscalYear: erpState.activeFiscalYear,
        fiscalYears: erpState.fiscalYears,
        nextSerialCounter: erpState.nextSerialCounter,
        cutoverConfig: erpState.cutoverConfig,
        productionLines: erpState.productionLines,
        boms: erpState.boms,
        productionOrders: erpState.productionOrders,
        productionVouchers: erpState.productionVouchers
      }
    });

    return {
      stage,
      fiscalYear: fyInfo.fyCode,
      fiscalYearShamsi: fyInfo.shamsiYear,
      counts: {
        productionLines: res?.linesSynced || (finalState?.productionLines || []).length,
        boms: res?.bomsSynced || (finalState?.boms || []).length,
        productionVouchers: res?.vouchersSynced || (finalState?.productionVouchers || []).length
      },
      state: finalState
    };
  }

  // STAGE 6 COMMIT: ONLY chartOfAccounts, vouchers, parties, bankAccounts
  if (stage === 'accounting') {
    const res = await importSayanAccountingIntoErp({
      db,
      erpState,
      fiscalYear: fyInfo.fyCode,
      incremental: false,
      resetBeforeSync: true
    });

    erpState.cutoverConfig = erpState.cutoverConfig || {};
    erpState.cutoverConfig.rawEmptyReset = false;
    erpState.cutoverConfig.chartOfAccountsCustomized = true;
    markStageConfirmed(erpState, 'accounting', {
      confirmedBy,
      counts: {
        chartOfAccounts: (erpState.chartOfAccounts || []).length,
        vouchers: (erpState.vouchers || []).length,
        parties: (erpState.parties || []).length
      }
    });

    const finalState = await hooks.persistStageSection({
      db,
      companyId: canonicalCompanyId,
      companyName,
      settingsCompany,
      erpState,
      sectionKey: 'accounting',
      partialPayload: {
        companyName: erpState.companyName,
        activeFiscalYear: erpState.activeFiscalYear,
        fiscalYears: erpState.fiscalYears,
        nextVoucherNo: erpState.nextVoucherNo,
        cutoverConfig: erpState.cutoverConfig,
        chartOfAccounts: erpState.chartOfAccounts,
        vouchers: erpState.vouchers,
        parties: erpState.parties,
        bankAccounts: erpState.bankAccounts
      }
    });

    return {
      stage,
      fiscalYear: fyInfo.fyCode,
      fiscalYearShamsi: fyInfo.shamsiYear,
      counts: {
        chartOfAccounts: res?.accountsSynced || (finalState?.chartOfAccounts || []).length,
        vouchers: res?.vouchersSynced || (finalState?.vouchers || []).length,
        parties: (finalState?.parties || []).length
      },
      state: finalState
    };
  }

  // STAGE 5 (Extended): CARTONS, BARCODES & WEIGHBRIDGE FULL PAGINATED COMMIT (ALL THOUSANDS OF BARCODES!)
  if (stage === 'cartons_weighbridge') {
    const profile = getEffectiveMappingProfileForStage(erpState, stage, options?.mappingProfile);
    const bpTables = erpState?.cutoverConfig?.sayanStagedMigration?.schemaBlueprint?.tables || [];
    const candTbl = safeTrim(profile?.sourceTableOverride) || bpTables.find((t) => t.domain === 'cartons_weighbridge' && t.rowCount > 0)?.tableName || '';
    const safeCandName = /^[A-Za-z0-9_]{1,64}$/.test(candTbl) ? candTbl : '';

    reportProgress('در حال استخراج کامل بارکد مرجع کالاها از GNR_TBL_007...');
    const gnr07Rows = await querySayanSafe(
      db,
      `
      SELECT
        RTRIM(LTRIM(CAST(g.Field_003 AS NVARCHAR(64)))) AS ItemCode,
        RTRIM(LTRIM(CAST(g.Field_005 AS NVARCHAR(100)))) AS Barcode,
        COALESCE(NULLIF(RTRIM(LTRIM(CAST(s04.Field_003 AS NVARCHAR(250)))), ''), RTRIM(LTRIM(CAST(g.Field_003 AS NVARCHAR(64))))) AS ItemName
      FROM GNR_TBL_007 g WITH (NOLOCK)
      LEFT JOIN STR_TBL_004 s04 WITH (NOLOCK) ON RTRIM(LTRIM(CAST(s04.Field_004 AS NVARCHAR(64)))) = RTRIM(LTRIM(CAST(g.Field_003 AS NVARCHAR(64))))
      WHERE g.Field_003 IS NOT NULL AND g.Field_005 IS NOT NULL
      `,
      45000
    ).catch(() => []);

    // Stream paginated keyset extraction DIRECTLY into cartonMap (zero 153k-row buffer in RAM!)
    const itemByCode = new Map((erpState?.items || []).map((it) => [normalizeSayanCode(it?.code), it]));
    const whByCode = new Map((erpState?.warehouses || []).map((w) => [toEnDigits(safeTrim(w?.code)), w]));
    const disabledTargets = new Set(
      (profile?.fieldMappings || [])
        .filter((r) => r && r.enabled === false)
        .map((r) => r.delkamField)
    );
    const cartonMap = new Map();
    const foldCtx = {
      itemByCode,
      whByCode,
      disabledTargets,
      fyCode: fyInfo.fyCode,
      shamsiYear: fyInfo.shamsiYear,
      seq: 1
    };

    const dedicatedRows = safeCandName
      ? await querySayanSafe(db, `SELECT TOP 25000 * FROM [dbo].[${safeCandName}] WITH (NOLOCK)`, 90000).catch(() => [])
      : [];
    if (dedicatedRows.length > 0) {
      foldSayanDedicatedCartonRowsIntoMap(cartonMap, dedicatedRows, safeCandName, foldCtx);
    }

    const PAGE_SIZE_BARCODES = 2000;
    const MAX_BARCODE_PAGES = 300;
    let cursorLineId = 0;
    let totalLinesFetched = 0;

    for (let page = 0; page < MAX_BARCODE_PAGES; page++) {
      reportProgress(
        `در حال استخراج و تجمیع بارکد کارتن‌ها از سایان (${totalLinesFetched.toLocaleString('fa-IR')} ردیف دریافت شده | ${cartonMap.size.toLocaleString('fa-IR')} بارکد یکتا)...`
      );
      const batch = await querySayanSafe(
        db,
        `
        SELECT TOP ${PAGE_SIZE_BARCODES}
          CAST(t11.Field_001 AS BIGINT) AS LineId,
          t10.Field_001 AS HeaderId,
          RTRIM(LTRIM(CAST(t10.Field_005 AS NVARCHAR(32)))) AS ArchiveCode,
          RTRIM(LTRIM(CAST(t10.Field_006 AS NVARCHAR(32)))) AS DocNo,
          t10.Field_008 AS DocDate,
          RTRIM(LTRIM(CAST(t10.Field_009 AS NVARCHAR(16)))) AS OpCode,
          ISNULL(TRY_CAST(s06.Field_010 AS INT), 0) AS Direction,
          RTRIM(LTRIM(CAST(t10.Field_011 AS NVARCHAR(32)))) AS WarehouseCode,
          RTRIM(LTRIM(CAST(t11.Field_005 AS NVARCHAR(64)))) AS ItemCode,
          COALESCE(
            NULLIF(RTRIM(LTRIM(CAST(s04.Field_003 AS NVARCHAR(250)))), ''),
            NULLIF(RTRIM(LTRIM(CAST(t22.Field_004 AS NVARCHAR(250)))), ''),
            RTRIM(LTRIM(CAST(t11.Field_005 AS NVARCHAR(64))))
          ) AS ItemName,
          ISNULL(TRY_CAST(t11.Field_006 AS FLOAT), 0) AS NetQty,
          COALESCE(
            NULLIF(RTRIM(LTRIM(CAST(t11.Field_028 AS NVARCHAR(100)))), ''),
            NULLIF(RTRIM(LTRIM(CAST(t11.Field_011 AS NVARCHAR(100)))), '')
          ) AS Barcode,
          RTRIM(LTRIM(CAST(ISNULL(t11.Field_031, '') AS NVARCHAR(350)))) AS DetailNote
        FROM STR_TBL_011 t11 WITH (NOLOCK)
        INNER JOIN STR_TBL_010 t10 WITH (NOLOCK)
          ON t11.Field_004 = t10.Field_005 AND t11.Field_003 = t10.Field_004 AND t11.Field_012 = t10.Field_018
        LEFT JOIN STR_TBL_006 s06 WITH (NOLOCK) ON RTRIM(LTRIM(CAST(s06.Field_003 AS NVARCHAR(16)))) = RTRIM(LTRIM(CAST(t10.Field_009 AS NVARCHAR(16))))
        LEFT JOIN STR_TBL_004 s04 WITH (NOLOCK) ON RTRIM(LTRIM(CAST(s04.Field_004 AS NVARCHAR(64)))) = RTRIM(LTRIM(CAST(t11.Field_005 AS NVARCHAR(64))))
        LEFT JOIN IND_TBL_022 t22 WITH (NOLOCK) ON RTRIM(LTRIM(CAST(t22.Field_005 AS NVARCHAR(64)))) = RTRIM(LTRIM(CAST(t11.Field_005 AS NVARCHAR(64))))
        WHERE t11.Field_003 = ${fyInfo.fyCode}
          AND t10.Field_004 = ${fyInfo.fyCode}
          AND t10.Field_018 = 1
          AND t11.Field_012 = 1
          AND (
            NULLIF(RTRIM(LTRIM(CAST(t11.Field_028 AS NVARCHAR(100)))), '') IS NOT NULL
            OR NULLIF(RTRIM(LTRIM(CAST(t11.Field_011 AS NVARCHAR(100)))), '') IS NOT NULL
          )
          AND CAST(t11.Field_001 AS BIGINT) > ${cursorLineId}
        ORDER BY CAST(t11.Field_001 AS BIGINT) ASC
        `,
        90000,
        3
      );
      if (!Array.isArray(batch) || batch.length === 0) break;
      totalLinesFetched += batch.length;
      foldSayanCartonRowsIntoMap(cartonMap, batch, foldCtx);
      const lastLineId = safeNum(batch[batch.length - 1]?.LineId, cursorLineId);
      if (lastLineId <= cursorLineId || batch.length < PAGE_SIZE_BARCODES) break;
      cursorLineId = lastLineId;
      await sleepMs(60);
    }

    reportProgress(`در حال آماده‌سازی ${cartonMap.size.toLocaleString('fa-IR')} بارکد یکتا (از ${totalLinesFetched.toLocaleString('fa-IR')} ردیف) برای ذخیره دائمی...`);
    const cartonLabels = Array.from(cartonMap.values());
    cartonMap.clear();
    const totalNetWeightKg = round3(cartonLabels.reduce((acc, c) => acc + safeNum(c.netWeightKg, 0), 0));
    const barcodesAll = [];
    for (const r of gnr07Rows || []) {
      const itemCode = normalizeSayanCode(r.ItemCode);
      const bc = safeTrim(r.Barcode);
      if (!itemCode || !bc || isGuidLike(bc)) continue;
      barcodesAll.push({ itemCode, barcode: bc, itemName: safeTrim(r.ItemName) });
    }
    const fullExtracted = {
      cartonLabels,
      barcodesAll,
      stats: {
        totalCartons: cartonLabels.length,
        totalBarcodeLines: totalLinesFetched,
        barcodesDiscovered: barcodesAll.length,
        dedicatedTableRows: dedicatedRows.length,
        totalNetWeightKg
      }
    };

    const applied = applyStageCartonsCommit(erpState, fullExtracted, { confirmedBy });
    reportProgress(`در حال ذخیره ${(applied.counts?.cartonLabels || 0).toLocaleString('fa-IR')} بارکد کارتن در دیتابیس مرکزی PostgreSQL...`);
    const finalState = await hooks.persistStageSection({
      db,
      companyId: canonicalCompanyId,
      companyName,
      settingsCompany,
      erpState,
      sectionKey: applied.sectionKey,
      partialPayload: applied.partialPayload,
      pgOptions: { onProgress: reportProgress }
    });
    const omitStatePayload = (applied.counts?.totalCartonsInErp || 0) > 2000;
    return {
      stage,
      fiscalYear: fyInfo.fyCode,
      fiscalYearShamsi: fyInfo.shamsiYear,
      counts: applied.counts,
      revision: finalState?._revision || null,
      omitStatePayload,
      ...(omitStatePayload ? {} : { state: finalState })
    };
  }

  // STAGE 7 (Extended): SALES ORDERS, REMITTANCES & TRADE DOCS COMMIT
  // FULL, UNCAPPED, KEYSET-PAGINATED extraction across SubSystem 2 (خرید و فروش), SubSystem 1 Op 23 (حواله فروش), and SubSystem 3 (دریافت سفارشات)
  if (stage === 'sales_orders_trade') {
    const fyNum = fyInfo.fyCode;
    reportProgress(`در حال دریافت فرهنگ عملیات و کدینگ کالاهای بازرگانی سال مالی ${fyInfo.shamsiYear} از سایان...`);

    const [opDictRows, itemLookupRows, str021Links, str029Links] = await Promise.all([
      querySayanSafe(db, buildStage7OpDictSql(), 35000).catch(() => []),
      querySayanSafe(db, buildStage7ItemNamesLookupSql(), 45000).catch(() => []),
      querySayanSafe(db, buildStage7Str021LinksSql(fyNum), 45000).catch(() => []),
      querySayanSafe(db, buildStage7Str029LinksSql(fyNum), 35000).catch(() => [])
    ]);

    // 1. Keyset-paginate ALL relevant STR_TBL_010 headers (SubSystem 2, SubSystem 3, and SubSystem 1 sales remittances Op 23)
    const HEADER_PAGE_SIZE = 1500;
    const MAX_HEADER_PAGES = 100;
    let cursorHeaderId = 0;
    const allHeaderRows = [];

    for (let page = 0; page < MAX_HEADER_PAGES; page++) {
      reportProgress(
        `در حال استخراج سرستون فاکتورها، حواله‌های فروش و سفارشات سال ${fyInfo.shamsiYear} (${allHeaderRows.length.toLocaleString('fa-IR')} سند دریافت شده)...`
      );
      const batch = await querySayanSafe(
        db,
        buildStage7HeadersPageSql(fyNum, cursorHeaderId, HEADER_PAGE_SIZE),
        60000,
        3
      );
      if (!Array.isArray(batch) || batch.length === 0) break;
      allHeaderRows.push(...batch);
      const lastId = safeNum(batch[batch.length - 1]?.HeaderId, cursorHeaderId);
      if (lastId <= cursorHeaderId || batch.length < HEADER_PAGE_SIZE) break;
      cursorHeaderId = lastId;
      await sleepMs(60);
    }

    // Collect distinct matched SubSystem 1 remittance archive numbers so Pass 2B only reads sales exit remittance lines
    const matchedRemArchiveNos = [];
    const seenRemArch = new Set();
    for (const h of allHeaderRows) {
      const sub = safeNum(h.SubSystem, 0);
      if (sub !== 1) continue;
      const cls = classifySayanStage7Operation(sub, h.OpCode, h.OpTitle);
      if (cls.bucket !== 'REMITTANCE') continue;
      const archNum = parseInt(toEnDigits(safeTrim(h.ArchiveCode)), 10);
      if (Number.isFinite(archNum) && archNum > 0 && !seenRemArch.has(archNum)) {
        seenRemArch.add(archNum);
        matchedRemArchiveNos.push(archNum);
      }
    }

    // 2A. Keyset-paginate ALL active STR_TBL_011 lines for SubSystem 2 & 3 (خرید و فروش + دریافت سفارشات)
    const LINE_PAGE_SIZE = 2500;
    const MAX_LINE_PAGES = 250;
    let cursorLineId = 0;
    const allLineRows = [];

    for (let page = 0; page < MAX_LINE_PAGES; page++) {
      reportProgress(
        `در حال استخراج اقلام فاکتورها و سفارشات سایان (${allLineRows.length.toLocaleString('fa-IR')} ردیف دریافت شده از ${allHeaderRows.length.toLocaleString('fa-IR')} سند)...`
      );
      const batch = await querySayanSafe(
        db,
        buildStage7TradeOrderLinesPageSql(fyNum, cursorLineId, LINE_PAGE_SIZE),
        60000,
        3
      );
      if (!Array.isArray(batch) || batch.length === 0) break;
      allLineRows.push(...batch);
      const lastLineId = safeNum(batch[batch.length - 1]?.LineId, cursorLineId);
      if (lastLineId <= cursorLineId || batch.length < LINE_PAGE_SIZE) break;
      cursorLineId = lastLineId;
      await sleepMs(50);
    }

    // 2B. Chunk-fetch active STR_TBL_011 lines for matched SubSystem 1 Sales Exit Remittances (Op 23)
    const REM_ARCH_CHUNK = 200;
    for (let i = 0; i < matchedRemArchiveNos.length; i += REM_ARCH_CHUNK) {
      const chunk = matchedRemArchiveNos.slice(i, i + REM_ARCH_CHUNK);
      reportProgress(
        `در حال استخراج ردیف‌های حواله فروش انبار (${Math.min(i + chunk.length, matchedRemArchiveNos.length).toLocaleString('fa-IR')} از ${matchedRemArchiveNos.length.toLocaleString('fa-IR')} حواله | ${allLineRows.length.toLocaleString('fa-IR')} ردیف کل)...`
      );
      const batch = await querySayanSafe(
        db,
        buildStage7RemLinesChunkSql(fyNum, chunk),
        60000,
        3
      );
      if (Array.isArray(batch) && batch.length > 0) {
        allLineRows.push(...batch);
      }
      await sleepMs(50);
    }

    reportProgress(
      `در حال پردازش و تطبیق ${allHeaderRows.length.toLocaleString('fa-IR')} سند و ${allLineRows.length.toLocaleString('fa-IR')} ردیف بازرگانی با کدینگ دلکام...`
    );

    const fullExtracted = buildSayanSalesTradeCommitData({
      headerRows: allHeaderRows,
      lineRows: allLineRows,
      opDictRows,
      itemLookupRows,
      str021Links,
      str029Links,
      confirmedWarehouses: erpState?.warehouses || [],
      confirmedItems: erpState?.items || [],
      confirmedParties: erpState?.parties || [],
      fyCode: fyNum,
      shamsiYear: fyInfo.shamsiYear
    });

    const applied = applyStageSalesTradeCommit(erpState, fullExtracted, { confirmedBy });
    reportProgress(
      `در حال ذخیره دائمی ${(applied.counts?.tradeDocs || 0).toLocaleString('fa-IR')} فاکتور، ${(applied.counts?.remittances || 0).toLocaleString('fa-IR')} حواله فروش و ${(applied.counts?.salesOrders || 0).toLocaleString('fa-IR')} پیش‌فاکتور/سفارش در PostgreSQL...`
    );
    const finalState = await hooks.persistStageSection({
      db,
      companyId: canonicalCompanyId,
      companyName,
      settingsCompany,
      erpState,
      sectionKey: applied.sectionKey,
      partialPayload: applied.partialPayload,
      pgOptions: { onProgress: reportProgress }
    });
    const totalCommittedDocs =
      (applied.counts?.tradeDocs || 0) +
      (applied.counts?.remittances || 0) +
      (applied.counts?.salesOrders || 0);
    const omitStatePayload = totalCommittedDocs > 500;
    return {
      stage,
      fiscalYear: fyInfo.fyCode,
      fiscalYearShamsi: fyInfo.shamsiYear,
      counts: applied.counts,
      revision: finalState?._revision || null,
      omitStatePayload,
      ...(omitStatePayload ? {} : { state: finalState })
    };
  }

  // STAGE 9 (Extended): TREASURY, CHEQUES & BANK ACCOUNTS COMMIT
  if (stage === 'treasury_cheques') {
    const preview = await previewSayanStage({ db, stage: 'treasury_cheques', erpState, options });
    const applied = applyStageTreasuryCommit(erpState, preview, { confirmedBy });
    const finalState = await hooks.persistStageSection({
      db,
      companyId: canonicalCompanyId,
      companyName,
      settingsCompany,
      erpState,
      sectionKey: applied.sectionKey,
      partialPayload: applied.partialPayload
    });
    return {
      stage,
      fiscalYear: fyInfo.fyCode,
      fiscalYearShamsi: fyInfo.shamsiYear,
      counts: applied.counts,
      state: finalState
    };
  }

  // STAGE 10 (Extended): PAYROLL & FIXED ASSETS COMMIT
  if (stage === 'payroll_fixed_assets') {
    const preview = await previewSayanStage({ db, stage: 'payroll_fixed_assets', erpState, options });
    const applied = applyStagePayrollAssetsCommit(erpState, preview, { confirmedBy });
    const finalState = await hooks.persistStageSection({
      db,
      companyId: canonicalCompanyId,
      companyName,
      settingsCompany,
      erpState,
      sectionKey: applied.sectionKey,
      partialPayload: applied.partialPayload
    });
    return {
      stage,
      fiscalYear: fyInfo.fyCode,
      fiscalYearShamsi: fyInfo.shamsiYear,
      counts: applied.counts,
      state: finalState
    };
  }

  throw new Error(`مرحله پشتیبانی نمی‌شود: ${stage}`);
};

// Async commit job tracker so large multi-thousand-record stages (e.g. Stage 4 warehouse_docs,
// Stage 5 cartons_weighbridge with 85k+ barcodes) never hit reverse-proxy 60s HTTP timeout (500/504)
// and survive process restarts without returning cryptic 404 errors.
const __sayanStageDir = path.dirname(fileURLToPath(import.meta.url));
const SAYAN_STAGE_JOBS_DATA_DIR = process.env.DELKAM_DATA_DIR
  ? path.resolve(process.env.DELKAM_DATA_DIR)
  : path.join(__sayanStageDir, '..');
const SAYAN_STAGE_JOBS_FILE = path.join(SAYAN_STAGE_JOBS_DATA_DIR, 'sayan_stage_commit_jobs.json');
const sayanStageCommitJobs = new Map();
const MAX_STAGE_COMMIT_JOBS = 40;
let lastJobsDiskWriteAt = 0;

const sanitizeJobForPersistence = (job) => {
  if (!job || typeof job !== 'object') return null;
  let compactResult = null;
  if (job.status === 'done' && job.result && typeof job.result === 'object') {
    compactResult = {
      stage: job.result.stage,
      fiscalYear: job.result.fiscalYear,
      fiscalYearShamsi: job.result.fiscalYearShamsi,
      counts: job.result.counts || null,
      revision: job.result.revision ?? job.result.state?._revision ?? null,
      omitStatePayload: true
    };
  }
  return {
    jobId: job.jobId,
    stage: job.stage,
    companyId: job.companyId || null,
    status: job.status,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
    finishedAt: job.finishedAt,
    progressMessage: job.progressMessage,
    customProgress: Boolean(job.customProgress),
    pid: job.pid || process.pid,
    result: compactResult,
    error: job.status === 'error' ? job.error : null
  };
};

const persistStageCommitJobsToDisk = (force = false) => {
  const now = Date.now();
  if (!force && now - lastJobsDiskWriteAt < 1500) return;
  lastJobsDiskWriteAt = now;
  try {
    const arr = Array.from(sayanStageCommitJobs.values())
      .map(sanitizeJobForPersistence)
      .filter(Boolean)
      .slice(-MAX_STAGE_COMMIT_JOBS);
    const tmp = `${SAYAN_STAGE_JOBS_FILE}.tmp_${process.pid}_${now}`;
    fs.writeFileSync(tmp, JSON.stringify({ jobs: arr, updatedAt: now }), 'utf8');
    fs.renameSync(tmp, SAYAN_STAGE_JOBS_FILE);
  } catch {
    // non-fatal disk persistence warning
  }
};

const loadStageCommitJobsFromDisk = () => {
  try {
    if (!fs.existsSync(SAYAN_STAGE_JOBS_FILE)) return;
    const raw = fs.readFileSync(SAYAN_STAGE_JOBS_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    const list = Array.isArray(parsed?.jobs) ? parsed.jobs : [];
    for (const j of list) {
      if (!j?.jobId || sayanStageCommitJobs.has(j.jobId)) continue;
      // Any job left as 'running' from a different PID means the server restarted mid-commit.
      if (j.status === 'running' && j.pid && j.pid !== process.pid) {
        j.status = 'error';
        j.finishedAt = Date.now();
        j.error = 'سرور در حین ذخیره حجم بالای این مرحله ری‌استارت شد؛ لطفاً وضعیت مرحله را بررسی کرده و در صورت نیاز مجدداً ثبت کنید.';
      }
      sayanStageCommitJobs.set(j.jobId, j);
    }
  } catch {
    // ignore corrupt/missing jobs file
  }
};

loadStageCommitJobsFromDisk();

const pruneOldStageCommitJobs = () => {
  if (sayanStageCommitJobs.size <= MAX_STAGE_COMMIT_JOBS) return;
  const entries = Array.from(sayanStageCommitJobs.entries()).sort((a, b) => (a[1]?.createdAt || 0) - (b[1]?.createdAt || 0));
  const removeCount = entries.length - MAX_STAGE_COMMIT_JOBS;
  for (let i = 0; i < removeCount; i++) {
    sayanStageCommitJobs.delete(entries[i][0]);
  }
};

const stripOversizedStateFromJobResult = (result) => {
  if (!result || typeof result !== 'object') return result;
  const cartonLen = Number(
    result?.counts?.totalCartonsInErp ??
    (Array.isArray(result?.state?.cartonLabels) ? result.state.cartonLabels.length : 0)
  );
  if (result.omitStatePayload || cartonLen > 2000) {
    return {
      stage: result.stage,
      fiscalYear: result.fiscalYear,
      fiscalYearShamsi: result.fiscalYearShamsi,
      counts: result.counts || null,
      revision: result.revision ?? result.state?._revision ?? null,
      omitStatePayload: true
    };
  }
  return result;
};

export const startSayanStageCommitJob = ({
  db = null,
  stage,
  companyId,
  options = {},
  confirmedBy = 'مدیر سیستم',
  hooks
}) => {
  pruneOldStageCommitJobs();
  const jobId = `stgjob_${stage}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const job = {
    jobId,
    stage,
    companyId: companyId || null,
    status: 'running',
    pid: process.pid,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    finishedAt: null,
    progressMessage: 'در حال استخراج اطلاعات زنده از دیتابیس سایان و ثبت در دیتابیس مرکزی...',
    result: null,
    error: null
  };
  sayanStageCommitJobs.set(jobId, job);
  persistStageCommitJobsToDisk(true);

  (async () => {
    try {
      const result = await commitSayanStage({
        db: db || getDb(),
        stage,
        companyId,
        options,
        confirmedBy,
        hooks,
        onProgress: (msg) => {
          if (msg && job.status === 'running') {
            job.progressMessage = msg;
            job.customProgress = true;
            job.updatedAt = Date.now();
            persistStageCommitJobsToDisk(false);
          }
        }
      });
      job.status = 'done';
      job.finishedAt = Date.now();
      job.updatedAt = Date.now();
      job.progressMessage = 'ثبت نهایی با موفقیت انجام شد.';
      job.result = stripOversizedStateFromJobResult(result);
      persistStageCommitJobsToDisk(true);
    } catch (err) {
      console.error(`[Sayan Staged Commit Job ${jobId}] FAILED:`, err);
      job.status = 'error';
      job.finishedAt = Date.now();
      job.updatedAt = Date.now();
      job.error = err?.message || 'خطا در ثبت نهایی مرحله کانورت سایان';
      persistStageCommitJobsToDisk(true);
    }
  })();

  return job;
};

export const getSayanStageCommitJobStatus = (jobId) => {
  const key = String(jobId || '').trim();
  if (!key) return null;
  let job = sayanStageCommitJobs.get(key);
  if (!job) {
    // Re-read disk file in case another worker process created or updated this job
    loadStageCommitJobsFromDisk();
    job = sayanStageCommitJobs.get(key);
  }
  if (!job) return null;
  let effectiveMsg = job.progressMessage;
  if (job.status === 'running') {
    const elapsedSec = Math.max(1, Math.round((Date.now() - job.createdAt) / 1000));
    job.updatedAt = Date.now();
    if (job.customProgress) {
      effectiveMsg = `${job.progressMessage} (${elapsedSec} ثانیه)`;
    } else {
      effectiveMsg =
        elapsedSec > 15
          ? `در حال ذخیره اسناد و ردیف‌ها در PostgreSQL مرکزی (${elapsedSec} ثانیه)... لطفاً منتظر بمانید.`
          : 'در حال استخراج اطلاعات از سایان و آماده‌سازی تراکنش PostgreSQL...';
    }
  }
  return {
    jobId: job.jobId,
    stage: job.stage,
    companyId: job.companyId,
    status: job.status,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
    finishedAt: job.finishedAt,
    progressMessage: effectiveMsg,
    result: job.status === 'done' ? job.result : null,
    error: job.status === 'error' ? job.error : null
  };
};

/**
 * Isolated per-stage clear helper — resets ONLY the requested stage without disturbing any other confirmed stage!
 */
export const clearSingleSayanStage = async ({
  db: dbArg = null,
  stage,
  companyId,
  hooks
}) => {
  const db = dbArg || getDb();
  if (!STAGED_MIGRATION_STAGE_IDS.includes(stage)) {
    throw new Error(`مرحله نامعتبر است: ${stage}`);
  }
  const loaded = await hooks.loadCompanyState(db, companyId);
  const { erpState, companyId: canonicalCompanyId, companyName, settingsCompany } = loaded;

  erpState.cutoverConfig = erpState.cutoverConfig || {};
  const prevMig = erpState.cutoverConfig.sayanStagedMigration || { stages: {}, selectedWarehouseCodes: [] };
  const nextStages = { ...(prevMig.stages || {}) };
  delete nextStages[stage];
  erpState.cutoverConfig.sayanStagedMigration = {
    ...prevMig,
    stages: nextStages,
    ...(stage === 'warehouses' ? { selectedWarehouseCodes: [] } : {})
  };

  let sectionKey = 'labels_warehouse';
  let partialPayload = {
    companyName: erpState.companyName,
    activeFiscalYear: erpState.activeFiscalYear,
    fiscalYears: erpState.fiscalYears,
    cutoverConfig: erpState.cutoverConfig
  };
  let pgOptions = {};

  if (stage === 'commodity_groups') {
    erpState.commodityGroups = [];
    partialPayload.commodityGroups = [];
  } else if (stage === 'items') {
    erpState.items = [];
    partialPayload.items = [];
  } else if (stage === 'warehouses') {
    erpState.warehouses = [];
    erpState.warehouseGroups = [];
    partialPayload.warehouses = [];
    partialPayload.warehouseGroups = [];
    pgOptions = { allowEmptyWarehouses: true };
  } else if (stage === 'warehouse_docs') {
    erpState.warehouseDocuments = [];
    erpState.items = (erpState.items || []).map((it) => ({ ...it, stockQty: 0, stockByWarehouse: {} }));
    partialPayload.warehouseDocuments = [];
    partialPayload.items = erpState.items;
  } else if (stage === 'production') {
    sectionKey = 'production';
    erpState.productionLines = [];
    erpState.boms = [];
    erpState.productionOrders = [];
    erpState.productionVouchers = [];
    partialPayload.productionLines = [];
    partialPayload.boms = [];
    partialPayload.productionOrders = [];
    partialPayload.productionVouchers = [];
  } else if (stage === 'accounting') {
    sectionKey = 'accounting';
    erpState.cutoverConfig.rawEmptyReset = true;
    erpState.cutoverConfig.chartOfAccountsCustomized = true;
    erpState.chartOfAccounts = [];
    erpState.vouchers = [];
    partialPayload.chartOfAccounts = [];
    partialPayload.vouchers = [];
  } else if (stage === 'cartons_weighbridge') {
    sectionKey = 'labels_warehouse';
    erpState.cartonLabels = (erpState.cartonLabels || []).filter((c) => c && !String(c.id || '').startsWith('crt_sayan_') && !c.sayanOrigin);
    partialPayload.cartonLabels = erpState.cartonLabels;
  } else if (stage === 'sales_orders_trade') {
    sectionKey = 'labels_warehouse';
    erpState.salesOrders = (erpState.salesOrders || []).filter((x) => x && !String(x.id || '').startsWith('ord_sayan_') && !x.sayanOrigin);
    erpState.remittances = (erpState.remittances || []).filter((x) => x && !String(x.id || '').startsWith('rem_sayan_') && !x.sayanOrigin);
    erpState.tradeDocs = (erpState.tradeDocs || []).filter((x) => x && !String(x.id || '').startsWith('td_sayan_') && !x.sayanOrigin);
    partialPayload.salesOrders = erpState.salesOrders;
    partialPayload.remittances = erpState.remittances;
    partialPayload.tradeDocs = erpState.tradeDocs;
  } else if (stage === 'treasury_cheques') {
    sectionKey = 'treasury';
    erpState.bankAccounts = (erpState.bankAccounts || []).filter((x) => x && !String(x.id || '').startsWith('bnk_sayan_') && !x.sayanOrigin);
    erpState.chequeBooks = (erpState.chequeBooks || []).filter((x) => x && !String(x.id || '').startsWith('chq_sayan_') && !x.sayanOrigin);
    erpState.treasuryDocs = (erpState.treasuryDocs || []).filter((x) => x && !String(x.id || '').startsWith('trs_sayan_') && !x.sayanOrigin);
    partialPayload.bankAccounts = erpState.bankAccounts;
    partialPayload.chequeBooks = erpState.chequeBooks;
    partialPayload.treasuryDocs = erpState.treasuryDocs;
  } else if (stage === 'payroll_fixed_assets') {
    sectionKey = 'payroll_assets';
    erpState.employees = (erpState.employees || []).filter((x) => x && !String(x.id || '').startsWith('emp_sayan_') && !x.sayanOrigin);
    erpState.payrollSlips = (erpState.payrollSlips || []).filter((x) => x && !String(x.id || '').startsWith('slp_sayan_') && !x.sayanOrigin);
    erpState.fixedAssets = (erpState.fixedAssets || []).filter((x) => x && !String(x.id || '').startsWith('ast_sayan_') && !x.sayanOrigin);
    partialPayload.employees = erpState.employees;
    partialPayload.payrollSlips = erpState.payrollSlips;
    partialPayload.fixedAssets = erpState.fixedAssets;
  }

  const finalState = await hooks.persistStageSection({
    db,
    companyId: canonicalCompanyId,
    companyName,
    settingsCompany,
    erpState,
    sectionKey,
    partialPayload,
    pgOptions
  });

  return { stage, state: finalState };
};

// ============================================================================
// EDITABLE MAPPING PROFILE HELPERS & 4 EXTENDED STAGE PURE BUILDERS (STAGES 5, 7, 9, 10)
// ============================================================================

export const getEffectiveMappingProfileForStage = (erpState, stage, overrideProfile = null) => {
  if (overrideProfile && Array.isArray(overrideProfile.fieldMappings)) {
    return overrideProfile;
  }
  const saved = erpState?.cutoverConfig?.sayanStagedMigration?.mappingProfiles?.[stage];
  if (saved && Array.isArray(saved.fieldMappings) && saved.fieldMappings.length > 0) {
    return saved;
  }
  const fromBp = erpState?.cutoverConfig?.sayanStagedMigration?.schemaBlueprint?.defaultMappingProfiles?.[stage];
  if (fromBp && Array.isArray(fromBp.fieldMappings) && fromBp.fieldMappings.length > 0) {
    return fromBp;
  }
  return buildDefaultMappingProfiles([])[stage] || { stageId: stage, fieldMappings: [] };
};

export const discoverAndSaveCompanySayanSchema = async ({
  db: dbArg = null,
  companyId,
  scannedBy = 'مدیر سیستم',
  hooks
}) => {
  const db = dbArg || getDb();
  const loaded = await hooks.loadCompanyState(db, companyId);
  const { erpState, companyId: canonicalCompanyId, companyName, settingsCompany } = loaded;
  const fyInfo = await resolveLiveActiveFyCode(db, null);

  const blueprint = await discoverLiveSayanSchemaBlueprint({
    db,
    fyCode: fyInfo.fyCode,
    fiscalYearShamsi: fyInfo.shamsiYear,
    scannedBy
  });

  erpState.cutoverConfig = erpState.cutoverConfig || {};
  const prevMig = erpState.cutoverConfig.sayanStagedMigration || { stages: {}, selectedWarehouseCodes: [] };
  const mergedProfiles = {
    ...(blueprint.defaultMappingProfiles || {}),
    ...(prevMig.mappingProfiles || {})
  };
  erpState.cutoverConfig.sayanStagedMigration = {
    ...prevMig,
    schemaBlueprint: blueprint,
    mappingProfiles: mergedProfiles
  };

  const finalState = await hooks.persistStageSection({
    db,
    companyId: canonicalCompanyId,
    companyName,
    settingsCompany,
    erpState,
    sectionKey: 'labels_warehouse',
    partialPayload: {
      companyName: erpState.companyName,
      activeFiscalYear: erpState.activeFiscalYear,
      fiscalYears: erpState.fiscalYears,
      cutoverConfig: erpState.cutoverConfig
    }
  });

  return { blueprint, state: finalState };
};

export const saveStageMappingProfile = async ({
  db: dbArg = null,
  companyId,
  stage,
  mappingProfile,
  questionAnswers = null,
  updatedBy = 'مدیر سیستم',
  hooks
}) => {
  const db = dbArg || getDb();
  if (!STAGED_MIGRATION_STAGE_IDS.includes(stage)) {
    throw new Error(`مرحله نامعتبر است: ${stage}`);
  }
  const loaded = await hooks.loadCompanyState(db, companyId);
  const { erpState, companyId: canonicalCompanyId, companyName, settingsCompany } = loaded;
  erpState.cutoverConfig = erpState.cutoverConfig || {};
  const prevMig = erpState.cutoverConfig.sayanStagedMigration || { stages: {}, selectedWarehouseCodes: [] };
  const cleanProfile = {
    ...(mappingProfile || {}),
    stageId: stage,
    updatedAt: Date.now(),
    updatedBy,
    fieldMappings: Array.isArray(mappingProfile?.fieldMappings) ? mappingProfile.fieldMappings : []
  };

  erpState.cutoverConfig.sayanStagedMigration = {
    ...prevMig,
    mappingProfiles: {
      ...(prevMig.mappingProfiles || {}),
      [stage]: cleanProfile
    },
    ...(questionAnswers && typeof questionAnswers === 'object'
      ? { questionAnswers: { ...(prevMig.questionAnswers || {}), ...questionAnswers } }
      : {})
  };

  const finalState = await hooks.persistStageSection({
    db,
    companyId: canonicalCompanyId,
    companyName,
    settingsCompany,
    erpState,
    sectionKey: 'labels_warehouse',
    partialPayload: {
      companyName: erpState.companyName,
      activeFiscalYear: erpState.activeFiscalYear,
      fiscalYears: erpState.fiscalYears,
      cutoverConfig: erpState.cutoverConfig
    }
  });

  return { stage, mappingProfile: cleanProfile, state: finalState };
};

const parseSayanCartonNoteFields = (noteRaw = '') => {
  const txt = toEnDigits(String(noteRaw || ''));
  const out = { lot: '', grossWeightKg: 0, conesCount: 0, grade: '' };
  if (!txt) return out;
  const lotMatch = txt.match(/(?:همبافت|سری ساخت)\s*[:：]\s*([^|،\n]+)/i);
  if (lotMatch && lotMatch[1]) out.lot = safeTrim(lotMatch[1]).slice(0, 48);
  const grossMatch = txt.match(/وزن\s*ناخالص\s*[:：]\s*([0-9]+(?:\.[0-9]+)?)/i);
  if (grossMatch && grossMatch[1]) out.grossWeightKg = round3(grossMatch[1]);
  const bobbinMatch = txt.match(/تعداد\s*بوبین\s*[:：]\s*(\d+)/i);
  if (bobbinMatch && bobbinMatch[1]) out.conesCount = parseInt(bobbinMatch[1], 10) || 0;
  const gradeMatch = txt.match(/گرید\s*[:：]\s*([^|،\n]+)/i);
  if (gradeMatch && gradeMatch[1]) {
    const g = safeTrim(gradeMatch[1]).toUpperCase();
    if (g.includes('00011006') || g === 'B') out.grade = 'B';
    else if (g.includes('00011007') || g === 'C') out.grade = 'C';
    else out.grade = 'A';
  }
  return out;
};

const foldSayanDedicatedCartonRowsIntoMap = (cartonMap, dedicatedRows, dedicatedTableName, ctx) => {
  const { disabledTargets, fyCode, shamsiYear } = ctx;
  for (const row of dedicatedRows || []) {
    if (!row || typeof row !== 'object') continue;
    const vals = Object.values(row).map((v) => safeTrim(v)).filter(Boolean);
    const serial = vals.find((v) => /^[A-Za-z0-9_-]{6,48}$/.test(v)) || `CRT-${fyCode}-${ctx.seq}`;
    const numWeight = Object.values(row).map((v) => Number(v)).find((n) => Number.isFinite(n) && n > 0 && n < 500) || 0;
    const key = `sayan:carton:${dedicatedTableName}:${serial}`;
    if (cartonMap.has(key)) continue;
    cartonMap.set(key, {
      id: `crt_sayan_${serial}`,
      serialNumber: serial,
      referenceCode: serial,
      qrPayload: `SAYAN|${serial}`,
      productId: '',
      productCode: '',
      productName: vals[1] || `کارتن سایان (${dedicatedTableName})`,
      yarnCount: '',
      colorName: '',
      lotNumber: disabledTargets.has('lotNumber') ? '' : `LOT-${shamsiYear}`,
      machineCode: '',
      shift: 'A',
      grade: 'A',
      grossWeightKg: disabledTargets.has('grossWeightKg') ? 0 : round3(numWeight),
      conesCount: 6,
      coneWeightGrams: 110,
      cartonWeightGrams: 1450,
      totalTareKg: 0,
      netWeightKg: round3(numWeight),
      unitCostPerKg: 0,
      totalCostRials: 0,
      warehouseId: '',
      status: 'IN_STOCK',
      createdAt: Date.now(),
      createdDateJalali: `${shamsiYear}/01/01`,
      createdTimeExact: '08:00',
      createdBy: 'SAYAN_MIRROR',
      sourceSystem: 'SAYAN',
      sayanOrigin: true,
      sayanSourceKey: key
    });
    ctx.seq++;
  }
};

export const foldSayanCartonRowsIntoMap = (cartonMap, rows, ctx) => {
  const { itemByCode, whByCode, disabledTargets, fyCode, shamsiYear } = ctx;
  const nowMs = Date.now();
  for (const r of rows || []) {
    const docNo = toEnDigits(safeTrim(r.DocNo || r.ArchiveCode));
    const itemCode = normalizeSayanCode(r.ItemCode);
    const netQty = round3(r.NetQty);
    const rawBarcode = safeTrim(r.Barcode);
    if (!itemCode || (!rawBarcode && (!docNo || netQty <= 0))) continue;
    if (rawBarcode && (rawBarcode === '0' || isGuidLike(rawBarcode))) continue;

    const serial = rawBarcode || `SY-${shamsiYear}-${docNo}-${itemCode}`.slice(0, 64);
    const normSerialKey = serial.toLowerCase();
    const key = `sayan:carton:bc:${fyCode}:${normSerialKey}`;
    const matchedItem = itemByCode.get(itemCode);
    const whCode = toEnDigits(safeTrim(r.WarehouseCode));
    const matchedWh = whByCode.get(whCode);
    const dateJalali = gregorianToShamsiStr(r.DocDate) || `${shamsiYear}/01/01`;
    const opCode = toEnDigits(safeTrim(r.OpCode));
    const direction = Number(r.Direction || 0);
    const parsedNote = parseSayanCartonNoteFields(r.DetailNote || r.LineNote || '');

    let status = 'IN_STOCK';
    if (direction === -1) {
      if (opCode === '22' || opCode === '23' || opCode === '24') status = 'SOLD';
      else if (opCode === '25') status = 'IN_TRANSIT';
      else status = 'REMITTED';
    } else if (opCode === '27' || opCode === '28') {
      status = 'RETURNED';
    }

    const grossKg = parsedNote.grossWeightKg > 0 ? parsedNote.grossWeightKg : round3(netQty);
    const safeIdSuffix = normSerialKey.replace(/[^a-z0-9_-]/g, '_').slice(0, 56);
    const prev = cartonMap.get(key);

    // Chronological upsert: preserve earliest production/inflow info while updating latest live warehouse & status
    cartonMap.set(key, {
      id: prev?.id || `crt_sayan_${fyCode}_${safeIdSuffix}_${r.LineId || ctx.seq}`,
      serialNumber: serial,
      referenceCode: serial,
      qrPayload: `SAYAN|${serial}|${itemCode}|${netQty}`,
      productId: matchedItem?.id || prev?.productId || '',
      productCode: itemCode,
      productName: matchedItem?.name || safeTrim(r.ItemName) || prev?.productName || itemCode,
      yarnCount: matchedItem?.yarnCount || itemCode,
      colorName: matchedItem?.colorName || '',
      lotNumber: disabledTargets.has('lotNumber') ? '' : (parsedNote.lot || prev?.lotNumber || `LOT-${docNo}`),
      machineCode: opCode ? `OP-${opCode}` : (prev?.machineCode || ''),
      shift: 'A',
      grade: parsedNote.grade || matchedItem?.grade || prev?.grade || 'A',
      grossWeightKg: disabledTargets.has('grossWeightKg') ? 0 : (grossKg > 0 ? grossKg : (prev?.grossWeightKg || 0)),
      conesCount: parsedNote.conesCount || matchedItem?.defaultConesPerCarton || prev?.conesCount || 6,
      coneWeightGrams: matchedItem?.coneWeightGrams || 110,
      cartonWeightGrams: matchedItem?.cartonWeightGrams || 1450,
      totalTareKg: grossKg > netQty ? round3(grossKg - netQty) : 0,
      netWeightKg: netQty > 0 ? netQty : (prev?.netWeightKg || 0),
      unitCostPerKg: 0,
      totalCostRials: 0,
      warehouseId: matchedWh?.id || prev?.warehouseId || '',
      warehouseCode: whCode || prev?.warehouseCode || '',
      warehouseName: matchedWh?.name || prev?.warehouseName || (whCode ? `انبار ${whCode}` : ''),
      status,
      createdAt: prev?.createdAt || nowMs,
      createdDateJalali: prev?.createdDateJalali || dateJalali,
      lastMoveDateJalali: dateJalali,
      lastOpCode: opCode,
      createdTimeExact: '08:00',
      createdBy: 'SAYAN_MIRROR',
      productionVoucherNo: prev?.productionVoucherNo || docNo,
      productionArchiveCode: prev?.productionArchiveCode || toEnDigits(safeTrim(r.ArchiveCode)),
      sourceSystem: 'SAYAN',
      sayanOrigin: true,
      sayanSourceKey: key
    });
    ctx.seq++;
  }
};

export const buildSayanCartonsPreviewData = ({
  gnr07Rows = [],
  prodLineDocRows = [],
  dedicatedRows = [],
  dedicatedTableName = '',
  confirmedItems = [],
  confirmedWarehouses = [],
  fyCode = 4,
  shamsiYear = '1405',
  mappingProfile = null,
  overrideStats = null
}) => {
  const itemByCode = new Map((confirmedItems || []).map((it) => [normalizeSayanCode(it?.code), it]));
  const whByCode = new Map((confirmedWarehouses || []).map((w) => [toEnDigits(safeTrim(w?.code)), w]));
  const disabledTargets = new Set(
    (mappingProfile?.fieldMappings || [])
      .filter((r) => r && r.enabled === false)
      .map((r) => r.delkamField)
  );

  const cartonMap = new Map();
  const foldCtx = { itemByCode, whByCode, disabledTargets, fyCode, shamsiYear, seq: 1 };
  foldSayanDedicatedCartonRowsIntoMap(cartonMap, dedicatedRows, dedicatedTableName, foldCtx);
  foldSayanCartonRowsIntoMap(cartonMap, prodLineDocRows, foldCtx);

  // SKU-level master barcodes from GNR_TBL_007 (enrich items.barcode during commit)
  const barcodesList = [];
  for (const r of gnr07Rows || []) {
    const itemCode = normalizeSayanCode(r.ItemCode);
    const bc = safeTrim(r.Barcode);
    if (!itemCode || !bc || isGuidLike(bc)) continue;
    barcodesList.push({ itemCode, barcode: bc, itemName: safeTrim(r.ItemName) });
  }

  const cartonLabels = Array.from(cartonMap.values());
  const computedNetWeight = round3(cartonLabels.reduce((acc, c) => acc + safeNum(c.netWeightKg, 0), 0));
  const totalCartonsStat =
    overrideStats && Number.isFinite(Number(overrideStats.totalCartons))
      ? Number(overrideStats.totalCartons)
      : cartonLabels.length;
  const totalNetWeightStat =
    overrideStats && Number.isFinite(Number(overrideStats.totalNetWeightKg))
      ? round3(overrideStats.totalNetWeightKg)
      : computedNetWeight;
  const barcodesDiscoveredStat =
    overrideStats && Number.isFinite(Number(overrideStats.barcodesDiscovered))
      ? Number(overrideStats.barcodesDiscovered)
      : barcodesList.length;
  const dedicatedTableRowsStat =
    overrideStats && Number.isFinite(Number(overrideStats.dedicatedTableRows))
      ? Number(overrideStats.dedicatedTableRows)
      : (dedicatedRows || []).length;

  return {
    cartonLabels,
    barcodesAll: barcodesList,
    barcodesSample: barcodesList.slice(0, 100),
    stats: {
      totalCartons: totalCartonsStat,
      totalBarcodeLines: Number(overrideStats?.totalBarcodeLines || (prodLineDocRows || []).length || 0),
      barcodesDiscovered: barcodesDiscoveredStat,
      dedicatedTableRows: dedicatedTableRowsStat,
      totalNetWeightKg: totalNetWeightStat
    },
    sampleCartons: cartonLabels.slice(0, 150)
  };
};

export const applyStageCartonsCommit = (erpState, previewResult, { confirmedBy = 'مدیر سیستم' } = {}) => {
  const existingManual = (Array.isArray(erpState.cartonLabels) ? erpState.cartonLabels : []).filter(
    (c) => c && !String(c.id || '').startsWith('crt_sayan_') && !c.sayanOrigin
  );
  const incoming = Array.isArray(previewResult?.cartonLabels) ? previewResult.cartonLabels : [];
  erpState.cartonLabels = [...existingManual, ...incoming];

  // Also enrich confirmed items with master SKU barcode from GNR_TBL_007 if empty
  const gnrMap = new Map();
  for (const b of previewResult?.barcodesAll || previewResult?.barcodesSample || []) {
    if (b?.itemCode && b?.barcode && !gnrMap.has(b.itemCode)) {
      gnrMap.set(b.itemCode, b.barcode);
    }
  }
  let itemsBarcodeEnriched = 0;
  if (gnrMap.size > 0 && Array.isArray(erpState.items)) {
    for (const it of erpState.items) {
      if (!it || it.barcode) continue;
      const bc = gnrMap.get(normalizeSayanCode(it.code));
      if (bc) {
        it.barcode = bc;
        itemsBarcodeEnriched++;
      }
    }
  }

  markStageConfirmed(erpState, 'cartons_weighbridge', {
    confirmedBy,
    counts: {
      cartonLabels: incoming.length,
      itemsBarcodeEnriched,
      totalNetWeightKg: previewResult?.stats?.totalNetWeightKg || 0
    }
  });
  return {
    sectionKey: 'labels_warehouse',
    partialPayload: {
      companyName: erpState.companyName,
      activeFiscalYear: erpState.activeFiscalYear,
      fiscalYears: erpState.fiscalYears,
      cutoverConfig: erpState.cutoverConfig,
      cartonLabels: erpState.cartonLabels,
      ...(itemsBarcodeEnriched > 0 ? { items: erpState.items } : {})
    },
    counts: {
      cartonLabels: incoming.length,
      itemsBarcodeEnriched,
      totalCartonsInErp: erpState.cartonLabels.length
    }
  };
};

// ================= STAGE 7: MULTI-SUBSYSTEM SALES, PURCHASE, REMITTANCES & ORDERS =================

const STAGE7_SUBSYSTEM_TITLES = {
  1: 'انبارداری (حواله فروش)',
  2: 'خرید و فروش',
  3: 'دریافت سفارشات'
};

export const classifySayanStage7Operation = (subSystem, opCode, opTitle = '') => {
  const sub = Number(subSystem) || 0;
  const code = toEnDigits(safeTrim(opCode));
  const title = safeTrim(opTitle);
  const norm = normalizePersian(title);
  const isParts = norm.includes('لوازم') || norm.includes('قطعات') || norm.includes('یدکی') || norm.includes('مصرفی');
  const isReturn = norm.includes('مرجوع') || norm.includes('برگشت');
  const isProforma = norm.includes('پیش فاکتور') || norm.includes('پیشفاکتور');

  if (sub === 2) {
    if (code === '11' || isProforma) {
      const orderType = norm.includes('خرید') ? 'PURCHASE_ORDER' : 'SALES_ORDER';
      return {
        bucket: 'SALES_ORDER',
        orderType,
        docType: null,
        subtype: 'PROFORMA',
        categoryKey: 'PROFORMA',
        categoryLabel: title || 'پیش فاکتور',
        delkamTarget: 'پیش‌فاکتور و سفارشات (salesOrders)',
        subSystem: 2,
        subSystemTitle: STAGE7_SUBSYSTEM_TITLES[2]
      };
    }
    if (code === '12' || (norm.includes('فاکتور فروش') && !isReturn && !isProforma)) {
      return {
        bucket: 'TRADE_DOC',
        docType: 'SALES',
        orderType: null,
        subtype: 'STANDARD',
        categoryKey: 'SALES',
        categoryLabel: title || 'فاکتور فروش',
        delkamTarget: 'فاکتور فروش (tradeDocs)',
        subSystem: 2,
        subSystemTitle: STAGE7_SUBSYSTEM_TITLES[2]
      };
    }
    if (code === '13' || (isReturn && norm.includes('فروش'))) {
      return {
        bucket: 'TRADE_DOC',
        docType: 'SALES_RETURN',
        orderType: null,
        subtype: 'STANDARD',
        categoryKey: 'SALES_RETURN',
        categoryLabel: title || 'مرجوعی فروش',
        delkamTarget: 'مرجوعی فروش (tradeDocs)',
        subSystem: 2,
        subSystemTitle: STAGE7_SUBSYSTEM_TITLES[2]
      };
    }
    if (code === '16' || (norm.includes('خرید') && !isReturn && isParts)) {
      return {
        bucket: 'TRADE_DOC',
        docType: 'PURCHASE',
        orderType: null,
        subtype: 'SPARE_PARTS',
        categoryKey: 'PURCHASE_PARTS',
        categoryLabel: title || 'فاکتور خرید لوازم و قطعات یدکی مصرفی',
        delkamTarget: 'فاکتور خرید قطعات (tradeDocs)',
        subSystem: 2,
        subSystemTitle: STAGE7_SUBSYSTEM_TITLES[2]
      };
    }
    if (code === '14' || (norm.includes('خرید') && !isReturn)) {
      return {
        bucket: 'TRADE_DOC',
        docType: 'PURCHASE',
        orderType: null,
        subtype: 'STANDARD',
        categoryKey: 'PURCHASE',
        categoryLabel: title || 'فاکتور خرید',
        delkamTarget: 'فاکتور خرید (tradeDocs)',
        subSystem: 2,
        subSystemTitle: STAGE7_SUBSYSTEM_TITLES[2]
      };
    }
    if (code === '18' || (isReturn && norm.includes('خرید') && isParts)) {
      return {
        bucket: 'TRADE_DOC',
        docType: 'PURCHASE_RETURN',
        orderType: null,
        subtype: 'SPARE_PARTS',
        categoryKey: 'PURCHASE_RETURN_PARTS',
        categoryLabel: title || 'مرجوعی خرید لوازم و قطعات یدکی مصرفی',
        delkamTarget: 'مرجوعی خرید قطعات (tradeDocs)',
        subSystem: 2,
        subSystemTitle: STAGE7_SUBSYSTEM_TITLES[2]
      };
    }
    if (code === '15' || (isReturn && norm.includes('خرید'))) {
      return {
        bucket: 'TRADE_DOC',
        docType: 'PURCHASE_RETURN',
        orderType: null,
        subtype: 'STANDARD',
        categoryKey: 'PURCHASE_RETURN',
        categoryLabel: title || 'مرجوعی خرید',
        delkamTarget: 'مرجوعی خرید (tradeDocs)',
        subSystem: 2,
        subSystemTitle: STAGE7_SUBSYSTEM_TITLES[2]
      };
    }
    if (norm.includes('سفارش')) {
      const orderType = norm.includes('خرید') ? 'PURCHASE_ORDER' : 'SALES_ORDER';
      return {
        bucket: 'SALES_ORDER',
        orderType,
        docType: null,
        subtype: 'ORDER',
        categoryKey: orderType,
        categoryLabel: title || 'سفارش بازرگانی',
        delkamTarget: 'پیش‌فاکتور و سفارشات (salesOrders)',
        subSystem: 2,
        subSystemTitle: STAGE7_SUBSYSTEM_TITLES[2]
      };
    }
    const fallbackType = isReturn
      ? norm.includes('خرید')
        ? 'PURCHASE_RETURN'
        : 'SALES_RETURN'
      : norm.includes('خرید')
        ? 'PURCHASE'
        : 'SALES';
    return {
      bucket: 'TRADE_DOC',
      docType: fallbackType,
      orderType: null,
      subtype: isParts ? 'SPARE_PARTS' : 'STANDARD',
      categoryKey: fallbackType,
      categoryLabel: title || `عملیات ${code}`,
      delkamTarget: 'اسناد خرید و فروش (tradeDocs)',
      subSystem: 2,
      subSystemTitle: STAGE7_SUBSYSTEM_TITLES[2]
    };
  }

  if (sub === 1) {
    const isSalesRemittance =
      code === '23' ||
      (norm.includes('حواله فروش') && !norm.includes('کنسل') && !norm.includes('رسید') && !isReturn);
    if (isSalesRemittance) {
      return {
        bucket: 'REMITTANCE',
        docType: null,
        orderType: null,
        subtype: 'SALES_EXIT',
        categoryKey: 'SALES_REMITTANCE',
        categoryLabel: title || 'حواله فروش',
        delkamTarget: 'حواله خروج فروش (remittances)',
        subSystem: 1,
        subSystemTitle: STAGE7_SUBSYSTEM_TITLES[1]
      };
    }
    return {
      bucket: 'IGNORE',
      docType: null,
      orderType: null,
      subtype: 'WAREHOUSE_ONLY',
      categoryKey: 'IGNORE',
      categoryLabel: title || `انبار ${code}`,
      delkamTarget: 'مرحله ۴ (اسناد انبار)',
      subSystem: 1,
      subSystemTitle: STAGE7_SUBSYSTEM_TITLES[1]
    };
  }

  if (sub === 3) {
    if (norm.includes('فاکتور خرید') && !isProforma && !isReturn) {
      return {
        bucket: 'TRADE_DOC',
        docType: 'PURCHASE',
        orderType: null,
        subtype: isParts ? 'SPARE_PARTS' : 'STANDARD',
        categoryKey: isParts ? 'PURCHASE_PARTS' : 'PURCHASE',
        categoryLabel: title || 'فاکتور خرید',
        delkamTarget: 'فاکتور خرید (tradeDocs)',
        subSystem: 3,
        subSystemTitle: STAGE7_SUBSYSTEM_TITLES[3]
      };
    }
    if (isReturn && norm.includes('خرید')) {
      return {
        bucket: 'TRADE_DOC',
        docType: 'PURCHASE_RETURN',
        orderType: null,
        subtype: isParts ? 'SPARE_PARTS' : 'STANDARD',
        categoryKey: isParts ? 'PURCHASE_RETURN_PARTS' : 'PURCHASE_RETURN',
        categoryLabel: title || 'مرجوعی خرید',
        delkamTarget: 'مرجوعی خرید (tradeDocs)',
        subSystem: 3,
        subSystemTitle: STAGE7_SUBSYSTEM_TITLES[3]
      };
    }
    const isPurchaseOrder =
      code === '53' ||
      code === '57' ||
      norm.includes('خرید') ||
      norm.includes('تامین') ||
      norm.includes('تأمین') ||
      norm.includes('درخواست کالا');
    const orderType = isPurchaseOrder ? 'PURCHASE_ORDER' : 'SALES_ORDER';
    return {
      bucket: 'SALES_ORDER',
      orderType,
      docType: null,
      subtype: isProforma ? 'PROFORMA' : code === '53' ? 'PURCHASE_REQUEST' : 'ORDER',
      categoryKey: orderType,
      categoryLabel: title || (isPurchaseOrder ? 'سفارش / درخواست خرید' : 'سفارش فروش'),
      delkamTarget: 'سفارشات و درخواست‌ها (salesOrders)',
      subSystem: 3,
      subSystemTitle: STAGE7_SUBSYSTEM_TITLES[3]
    };
  }

  return {
    bucket: 'IGNORE',
    docType: null,
    orderType: null,
    subtype: 'UNKNOWN',
    categoryKey: 'IGNORE',
    categoryLabel: title || code,
    delkamTarget: 'نامشخص',
    subSystem: sub,
    subSystemTitle: `زیرسیستم ${sub}`
  };
};

const STAGE7_S06_DEDUP_SQL = `
  (
    SELECT
      RTRIM(LTRIM(CAST(Field_003 AS NVARCHAR(16)))) AS OpCode,
      ISNULL(TRY_CAST(Field_018 AS INT), 0) AS SubSystem,
      MIN(RTRIM(LTRIM(CAST(Field_004 AS NVARCHAR(200))))) AS OpTitle,
      MIN(ISNULL(TRY_CAST(Field_010 AS INT), 0)) AS Direction
    FROM STR_TBL_006 WITH (NOLOCK)
    WHERE Field_003 IS NOT NULL
    GROUP BY RTRIM(LTRIM(CAST(Field_003 AS NVARCHAR(16)))), ISNULL(TRY_CAST(Field_018 AS INT), 0)
  ) s06
`;

const STAGE7_S06_ANY_SQL = `
  (
    SELECT
      RTRIM(LTRIM(CAST(Field_003 AS NVARCHAR(16)))) AS OpCode,
      MIN(RTRIM(LTRIM(CAST(Field_004 AS NVARCHAR(200))))) AS OpTitle,
      MIN(ISNULL(TRY_CAST(Field_010 AS INT), 0)) AS Direction
    FROM STR_TBL_006 WITH (NOLOCK)
    WHERE Field_003 IS NOT NULL AND Field_004 IS NOT NULL
    GROUP BY RTRIM(LTRIM(CAST(Field_003 AS NVARCHAR(16))))
  ) s06Any
`;

const STAGE7_ACT007_DEDUP_SQL = `
  (
    SELECT
      RTRIM(LTRIM(CAST(Field_005 AS NVARCHAR(64)))) AS Code,
      MIN(RTRIM(LTRIM(CAST(Field_006 AS NVARCHAR(250))))) AS Title
    FROM ACT_TBL_007 WITH (NOLOCK)
    WHERE Field_005 IS NOT NULL AND Field_006 IS NOT NULL AND LEN(RTRIM(LTRIM(CAST(Field_006 AS NVARCHAR(250))))) > 0
    GROUP BY RTRIM(LTRIM(CAST(Field_005 AS NVARCHAR(64))))
  ) act
`;

const STAGE7_REM_MATCH_CLAUSE = `
  (
    RTRIM(LTRIM(CAST(t10.Field_009 AS NVARCHAR(16)))) = '23'
    OR (
      COALESCE(s06.OpTitle, s06Any.OpTitle, N'') LIKE N'%حواله فروش%'
      AND COALESCE(s06.OpTitle, s06Any.OpTitle, N'') NOT LIKE N'%کنسل%'
      AND COALESCE(s06.OpTitle, s06Any.OpTitle, N'') NOT LIKE N'%رسید%'
    )
  )
`;

export const buildStage7OpSummarySql = (fyCode) => `
  SELECT
    ISNULL(TRY_CAST(t10.Field_018 AS INT), 0) AS SubSystem,
    RTRIM(LTRIM(CAST(t10.Field_009 AS NVARCHAR(16)))) AS OpCode,
    COALESCE(
      NULLIF(s06.OpTitle, ''),
      NULLIF(s06Any.OpTitle, ''),
      RTRIM(LTRIM(CAST(t10.Field_009 AS NVARCHAR(16))))
    ) AS OpTitle,
    COUNT(*) AS DocCount,
    ISNULL(SUM(ISNULL(ln.LineCount, 0)), 0) AS LineCount,
    ISNULL(SUM(ISNULL(ln.TotalQty, 0)), 0) AS TotalQty,
    ISNULL(SUM(ISNULL(ln.TotalLineAmount, 0)), 0) AS TotalLineAmount,
    ISNULL(SUM(ISNULL(TRY_CAST(t10.Field_024 AS FLOAT), 0)), 0) AS TotalDiscount,
    ISNULL(SUM(ISNULL(TRY_CAST(t10.Field_025 AS FLOAT), 0)), 0) AS TotalTax,
    ISNULL(SUM(ISNULL(TRY_CAST(t10.Field_026 AS FLOAT), 0)), 0) AS TotalSubtotal,
    ISNULL(SUM(
      CASE
        WHEN ISNULL(TRY_CAST(t10.Field_040 AS FLOAT), 0) > 0 THEN TRY_CAST(t10.Field_040 AS FLOAT)
        WHEN ISNULL(TRY_CAST(t10.Field_037 AS FLOAT), 0) > 0 THEN TRY_CAST(t10.Field_037 AS FLOAT)
        WHEN ISNULL(ln.TotalLineAmount, 0) > 0 THEN (ln.TotalLineAmount - ISNULL(TRY_CAST(t10.Field_024 AS FLOAT), 0) + ISNULL(TRY_CAST(t10.Field_025 AS FLOAT), 0))
        ELSE ISNULL(TRY_CAST(t10.Field_026 AS FLOAT), 0)
      END
    ), 0) AS TotalNetPayable
  FROM STR_TBL_010 t10 WITH (NOLOCK)
  LEFT JOIN ${STAGE7_S06_DEDUP_SQL}
    ON s06.OpCode = RTRIM(LTRIM(CAST(t10.Field_009 AS NVARCHAR(16))))
   AND s06.SubSystem = ISNULL(TRY_CAST(t10.Field_018 AS INT), 0)
  LEFT JOIN ${STAGE7_S06_ANY_SQL}
    ON s06Any.OpCode = RTRIM(LTRIM(CAST(t10.Field_009 AS NVARCHAR(16))))
  LEFT JOIN (
    SELECT
      Field_004 AS ArchiveNo,
      Field_012 AS SubSystem,
      COUNT(*) AS LineCount,
      ISNULL(SUM(TRY_CAST(Field_006 AS FLOAT)), 0) AS TotalQty,
      ISNULL(SUM(TRY_CAST(Field_007 AS FLOAT)), 0) AS TotalLineAmount
    FROM STR_TBL_011 WITH (NOLOCK)
    WHERE Field_003 = ${fyCode}
      AND Field_012 IN (1, 2, 3)
      AND ISNULL(Field_009, 0) = 0
    GROUP BY Field_004, Field_012
  ) ln ON ln.ArchiveNo = t10.Field_005 AND ln.SubSystem = t10.Field_018
  WHERE t10.Field_004 = ${fyCode}
    AND (
      t10.Field_018 IN (2, 3)
      OR (t10.Field_018 = 1 AND ${STAGE7_REM_MATCH_CLAUSE})
    )
  GROUP BY
    ISNULL(TRY_CAST(t10.Field_018 AS INT), 0),
    RTRIM(LTRIM(CAST(t10.Field_009 AS NVARCHAR(16)))),
    COALESCE(
      NULLIF(s06.OpTitle, ''),
      NULLIF(s06Any.OpTitle, ''),
      RTRIM(LTRIM(CAST(t10.Field_009 AS NVARCHAR(16))))
    )
  ORDER BY
    ISNULL(TRY_CAST(t10.Field_018 AS INT), 0) ASC,
    RTRIM(LTRIM(CAST(t10.Field_009 AS NVARCHAR(16)))) ASC
`;

export const buildStage7RemLinkSummarySql = (fyCode) => `
  SELECT
    COUNT(*) AS TotalRemittances,
    SUM(CASE WHEN lk.RemArchiveNo IS NOT NULL THEN 1 ELSE 0 END) AS InvoicedRemittances,
    SUM(CASE WHEN lk.RemArchiveNo IS NULL THEN 1 ELSE 0 END) AS PendingRemittances
  FROM STR_TBL_010 t10 WITH (NOLOCK)
  LEFT JOIN ${STAGE7_S06_DEDUP_SQL}
    ON s06.OpCode = RTRIM(LTRIM(CAST(t10.Field_009 AS NVARCHAR(16))))
   AND s06.SubSystem = 1
  LEFT JOIN ${STAGE7_S06_ANY_SQL}
    ON s06Any.OpCode = RTRIM(LTRIM(CAST(t10.Field_009 AS NVARCHAR(16))))
  LEFT JOIN (
    SELECT DISTINCT rem.Field_004 AS RemArchiveNo
    FROM STR_TBL_011 rem WITH (NOLOCK)
    INNER JOIN STR_TBL_021 m WITH (NOLOCK)
      ON m.Field_007 = rem.Field_001 AND m.Field_005 = 2
    WHERE rem.Field_003 = ${fyCode}
      AND rem.Field_012 = 1
  ) lk ON lk.RemArchiveNo = t10.Field_005
  WHERE t10.Field_004 = ${fyCode}
    AND t10.Field_018 = 1
    AND ${STAGE7_REM_MATCH_CLAUSE}
`;

export const buildStage7SampleTradeHeadersSql = (fyCode, limit = 100) => `
  SELECT TOP ${Math.min(Math.max(Number(limit) || 100, 10), 200)}
    t10.Field_001 AS HeaderId,
    ISNULL(TRY_CAST(t10.Field_018 AS INT), 2) AS SubSystem,
    RTRIM(LTRIM(CAST(t10.Field_005 AS NVARCHAR(32)))) AS ArchiveCode,
    RTRIM(LTRIM(CAST(t10.Field_006 AS NVARCHAR(32)))) AS DocNo,
    t10.Field_008 AS DocDate,
    RTRIM(LTRIM(CAST(t10.Field_009 AS NVARCHAR(16)))) AS OpCode,
    COALESCE(
      NULLIF(s06.OpTitle, ''),
      NULLIF(s06Any.OpTitle, ''),
      RTRIM(LTRIM(CAST(t10.Field_009 AS NVARCHAR(16))))
    ) AS OpTitle,
    RTRIM(LTRIM(CAST(ISNULL(t10.Field_010, '') AS NVARCHAR(64)))) AS PartyCode,
    COALESCE(
      NULLIF(RTRIM(LTRIM(COALESCE(g01.Field_006, '') + ' ' + COALESCE(g01.Field_007, ''))), ''),
      NULLIF(RTRIM(LTRIM(ISNULL(g01.Field_008, ''))), ''),
      NULLIF(act.Title, ''),
      RTRIM(LTRIM(CAST(ISNULL(t10.Field_010, '') AS NVARCHAR(64))))
    ) AS PartyName,
    RTRIM(LTRIM(CAST(ISNULL(t10.Field_011, '') AS NVARCHAR(32)))) AS WarehouseCode,
    ISNULL(RTRIM(LTRIM(CAST(w.Field_004 AS NVARCHAR(200)))), '') AS WarehouseName,
    ISNULL(TRY_CAST(t10.Field_024 AS FLOAT), 0) AS DiscountAmount,
    ISNULL(TRY_CAST(t10.Field_025 AS FLOAT), 0) AS TaxAmount,
    ISNULL(TRY_CAST(t10.Field_026 AS FLOAT), 0) AS SubtotalAmount,
    ISNULL(TRY_CAST(t10.Field_037 AS FLOAT), 0) AS GrandTotal,
    ISNULL(TRY_CAST(t10.Field_040 AS FLOAT), 0) AS PayableTotal,
    ISNULL(RTRIM(LTRIM(CAST(pType.InvTypeLabel AS NVARCHAR(100)))), '') AS InvTypeLabel,
    ISNULL(ln.LineCount, 0) AS LineCount,
    ISNULL(ln.TotalQty, 0) AS TotalQty,
    ISNULL(ln.TotalLineAmount, 0) AS TotalLineAmount,
    RTRIM(LTRIM(CAST(ISNULL(t10.Field_029, '') AS NVARCHAR(300)))) AS HeaderDesc,
    RTRIM(LTRIM(CAST(ISNULL(t10.Field_017, '') AS NVARCHAR(300)))) AS Note
  FROM STR_TBL_010 t10 WITH (NOLOCK)
  LEFT JOIN ${STAGE7_S06_DEDUP_SQL}
    ON s06.OpCode = RTRIM(LTRIM(CAST(t10.Field_009 AS NVARCHAR(16))))
   AND s06.SubSystem = ISNULL(TRY_CAST(t10.Field_018 AS INT), 2)
  LEFT JOIN ${STAGE7_S06_ANY_SQL}
    ON s06Any.OpCode = RTRIM(LTRIM(CAST(t10.Field_009 AS NVARCHAR(16))))
  LEFT JOIN GNR_TBL_001 g01 WITH (NOLOCK)
    ON RTRIM(LTRIM(CAST(g01.Field_003 AS NVARCHAR(64)))) = RTRIM(LTRIM(CAST(t10.Field_010 AS NVARCHAR(64))))
  LEFT JOIN ${STAGE7_ACT007_DEDUP_SQL}
    ON act.Code = COALESCE(NULLIF(RTRIM(LTRIM(CAST(ISNULL(g01.Field_030, '') AS NVARCHAR(64)))), ''), RTRIM(LTRIM(CAST(t10.Field_010 AS NVARCHAR(64)))))
  LEFT JOIN STR_TBL_001 w WITH (NOLOCK)
    ON RTRIM(LTRIM(CAST(w.Field_003 AS NVARCHAR(32)))) = RTRIM(LTRIM(CAST(t10.Field_011 AS NVARCHAR(32))))
  LEFT JOIN (
    SELECT Field_004 AS ArchiveNo, Field_007 AS SubSystem, MIN(RTRIM(LTRIM(CAST(Field_006 AS NVARCHAR(100))))) AS InvTypeLabel
    FROM STR_TBL_013 WITH (NOLOCK)
    WHERE Field_003 = ${fyCode} AND Field_005 = 336
    GROUP BY Field_004, Field_007
  ) pType ON pType.ArchiveNo = t10.Field_005 AND pType.SubSystem = t10.Field_018
  LEFT JOIN (
    SELECT
      Field_004 AS ArchiveNo,
      Field_012 AS SubSystem,
      COUNT(*) AS LineCount,
      ISNULL(SUM(TRY_CAST(Field_006 AS FLOAT)), 0) AS TotalQty,
      ISNULL(SUM(TRY_CAST(Field_007 AS FLOAT)), 0) AS TotalLineAmount
    FROM STR_TBL_011 WITH (NOLOCK)
    WHERE Field_003 = ${fyCode} AND Field_012 = 2 AND ISNULL(Field_009, 0) = 0
    GROUP BY Field_004, Field_012
  ) ln ON ln.ArchiveNo = t10.Field_005 AND ln.SubSystem = t10.Field_018
  WHERE t10.Field_004 = ${fyCode}
    AND t10.Field_018 = 2
    AND RTRIM(LTRIM(CAST(t10.Field_009 AS NVARCHAR(16)))) <> '11'
    AND COALESCE(s06.OpTitle, s06Any.OpTitle, N'') NOT LIKE N'%پیش%فاکتور%'
  ORDER BY t10.Field_008 DESC, CAST(t10.Field_001 AS BIGINT) DESC
`;

export const buildStage7SampleRemHeadersSql = (fyCode, limit = 80) => `
  SELECT TOP ${Math.min(Math.max(Number(limit) || 80, 10), 200)}
    t10.Field_001 AS HeaderId,
    1 AS SubSystem,
    RTRIM(LTRIM(CAST(t10.Field_005 AS NVARCHAR(32)))) AS ArchiveCode,
    RTRIM(LTRIM(CAST(t10.Field_006 AS NVARCHAR(32)))) AS DocNo,
    t10.Field_008 AS DocDate,
    RTRIM(LTRIM(CAST(t10.Field_009 AS NVARCHAR(16)))) AS OpCode,
    COALESCE(
      NULLIF(s06.OpTitle, ''),
      NULLIF(s06Any.OpTitle, ''),
      N'حواله فروش'
    ) AS OpTitle,
    RTRIM(LTRIM(CAST(ISNULL(t10.Field_010, '') AS NVARCHAR(64)))) AS PartyCode,
    COALESCE(
      NULLIF(RTRIM(LTRIM(COALESCE(g01.Field_006, '') + ' ' + COALESCE(g01.Field_007, ''))), ''),
      NULLIF(RTRIM(LTRIM(ISNULL(g01.Field_008, ''))), ''),
      NULLIF(act.Title, ''),
      RTRIM(LTRIM(CAST(ISNULL(t10.Field_010, '') AS NVARCHAR(64))))
    ) AS PartyName,
    RTRIM(LTRIM(CAST(ISNULL(t10.Field_011, '') AS NVARCHAR(32)))) AS WarehouseCode,
    ISNULL(RTRIM(LTRIM(CAST(w.Field_004 AS NVARCHAR(200)))), '') AS WarehouseName,
    ISNULL(ln.LineCount, 0) AS LineCount,
    ISNULL(ln.TotalQty, 0) AS TotalNetWeightKg,
    ISNULL(CAST(lk.InvArchiveNo AS NVARCHAR(32)), '') AS LinkedInvArchiveNo,
    ISNULL(RTRIM(LTRIM(CAST(lk.InvDocNo AS NVARCHAR(32)))), '') AS LinkedInvDocNo,
    RTRIM(LTRIM(CAST(ISNULL(t10.Field_029, '') AS NVARCHAR(300)))) AS HeaderDesc
  FROM STR_TBL_010 t10 WITH (NOLOCK)
  LEFT JOIN ${STAGE7_S06_DEDUP_SQL}
    ON s06.OpCode = RTRIM(LTRIM(CAST(t10.Field_009 AS NVARCHAR(16))))
   AND s06.SubSystem = 1
  LEFT JOIN ${STAGE7_S06_ANY_SQL}
    ON s06Any.OpCode = RTRIM(LTRIM(CAST(t10.Field_009 AS NVARCHAR(16))))
  LEFT JOIN GNR_TBL_001 g01 WITH (NOLOCK)
    ON RTRIM(LTRIM(CAST(g01.Field_003 AS NVARCHAR(64)))) = RTRIM(LTRIM(CAST(t10.Field_010 AS NVARCHAR(64))))
  LEFT JOIN ${STAGE7_ACT007_DEDUP_SQL}
    ON act.Code = COALESCE(NULLIF(RTRIM(LTRIM(CAST(ISNULL(g01.Field_030, '') AS NVARCHAR(64)))), ''), RTRIM(LTRIM(CAST(t10.Field_010 AS NVARCHAR(64)))))
  LEFT JOIN STR_TBL_001 w WITH (NOLOCK)
    ON RTRIM(LTRIM(CAST(w.Field_003 AS NVARCHAR(32)))) = RTRIM(LTRIM(CAST(t10.Field_011 AS NVARCHAR(32))))
  LEFT JOIN (
    SELECT
      Field_004 AS ArchiveNo,
      COUNT(*) AS LineCount,
      ISNULL(SUM(TRY_CAST(Field_006 AS FLOAT)), 0) AS TotalQty
    FROM STR_TBL_011 WITH (NOLOCK)
    WHERE Field_003 = ${fyCode} AND Field_012 = 1 AND ISNULL(Field_009, 0) = 0
    GROUP BY Field_004
  ) ln ON ln.ArchiveNo = t10.Field_005
  LEFT JOIN (
    SELECT
      rem.Field_004 AS RemArchiveNo,
      MIN(m.Field_004) AS InvArchiveNo,
      MIN(invH.Field_006) AS InvDocNo
    FROM STR_TBL_011 rem WITH (NOLOCK)
    INNER JOIN STR_TBL_021 m WITH (NOLOCK) ON m.Field_007 = rem.Field_001 AND m.Field_005 = 2
    LEFT JOIN STR_TBL_010 invH WITH (NOLOCK)
      ON invH.Field_004 = m.Field_003 AND invH.Field_005 = m.Field_004 AND invH.Field_018 = 2
    WHERE rem.Field_003 = ${fyCode} AND rem.Field_012 = 1
    GROUP BY rem.Field_004
  ) lk ON lk.RemArchiveNo = t10.Field_005
  WHERE t10.Field_004 = ${fyCode}
    AND t10.Field_018 = 1
    AND ${STAGE7_REM_MATCH_CLAUSE}
  ORDER BY t10.Field_008 DESC, CAST(t10.Field_001 AS BIGINT) DESC
`;

export const buildStage7SampleOrderHeadersSql = (fyCode, limit = 80) => `
  SELECT TOP ${Math.min(Math.max(Number(limit) || 80, 10), 200)}
    t10.Field_001 AS HeaderId,
    ISNULL(TRY_CAST(t10.Field_018 AS INT), 3) AS SubSystem,
    RTRIM(LTRIM(CAST(t10.Field_005 AS NVARCHAR(32)))) AS ArchiveCode,
    RTRIM(LTRIM(CAST(t10.Field_006 AS NVARCHAR(32)))) AS DocNo,
    t10.Field_008 AS DocDate,
    RTRIM(LTRIM(CAST(t10.Field_009 AS NVARCHAR(16)))) AS OpCode,
    COALESCE(
      NULLIF(s06.OpTitle, ''),
      NULLIF(s06Any.OpTitle, ''),
      RTRIM(LTRIM(CAST(t10.Field_009 AS NVARCHAR(16))))
    ) AS OpTitle,
    RTRIM(LTRIM(CAST(ISNULL(t10.Field_010, '') AS NVARCHAR(64)))) AS PartyCode,
    COALESCE(
      NULLIF(RTRIM(LTRIM(COALESCE(g01.Field_006, '') + ' ' + COALESCE(g01.Field_007, ''))), ''),
      NULLIF(RTRIM(LTRIM(ISNULL(g01.Field_008, ''))), ''),
      NULLIF(act.Title, ''),
      RTRIM(LTRIM(CAST(ISNULL(t10.Field_010, '') AS NVARCHAR(64))))
    ) AS PartyName,
    ISNULL(TRY_CAST(t10.Field_024 AS FLOAT), 0) AS DiscountAmount,
    ISNULL(TRY_CAST(t10.Field_025 AS FLOAT), 0) AS TaxAmount,
    ISNULL(TRY_CAST(t10.Field_026 AS FLOAT), 0) AS SubtotalAmount,
    ISNULL(TRY_CAST(t10.Field_037 AS FLOAT), 0) AS GrandTotal,
    ISNULL(TRY_CAST(t10.Field_040 AS FLOAT), 0) AS PayableTotal,
    ISNULL(ln.LineCount, 0) AS LineCount,
    ISNULL(ln.TotalQty, 0) AS TotalQty,
    ISNULL(ln.TotalLineAmount, 0) AS TotalLineAmount,
    ISNULL(c29.TargetDocId, 0) AS ConvertedTargetDocId,
    RTRIM(LTRIM(CAST(ISNULL(t10.Field_029, '') AS NVARCHAR(300)))) AS HeaderDesc,
    RTRIM(LTRIM(CAST(ISNULL(t10.Field_017, '') AS NVARCHAR(300)))) AS Note
  FROM STR_TBL_010 t10 WITH (NOLOCK)
  LEFT JOIN ${STAGE7_S06_DEDUP_SQL}
    ON s06.OpCode = RTRIM(LTRIM(CAST(t10.Field_009 AS NVARCHAR(16))))
   AND s06.SubSystem = ISNULL(TRY_CAST(t10.Field_018 AS INT), 3)
  LEFT JOIN ${STAGE7_S06_ANY_SQL}
    ON s06Any.OpCode = RTRIM(LTRIM(CAST(t10.Field_009 AS NVARCHAR(16))))
  LEFT JOIN GNR_TBL_001 g01 WITH (NOLOCK)
    ON RTRIM(LTRIM(CAST(g01.Field_003 AS NVARCHAR(64)))) = RTRIM(LTRIM(CAST(t10.Field_010 AS NVARCHAR(64))))
  LEFT JOIN ${STAGE7_ACT007_DEDUP_SQL}
    ON act.Code = COALESCE(NULLIF(RTRIM(LTRIM(CAST(ISNULL(g01.Field_030, '') AS NVARCHAR(64)))), ''), RTRIM(LTRIM(CAST(t10.Field_010 AS NVARCHAR(64)))))
  LEFT JOIN (
    SELECT
      Field_004 AS ArchiveNo,
      Field_012 AS SubSystem,
      COUNT(*) AS LineCount,
      ISNULL(SUM(TRY_CAST(Field_006 AS FLOAT)), 0) AS TotalQty,
      ISNULL(SUM(TRY_CAST(Field_007 AS FLOAT)), 0) AS TotalLineAmount
    FROM STR_TBL_011 WITH (NOLOCK)
    WHERE Field_003 = ${fyCode} AND Field_012 IN (2, 3) AND ISNULL(Field_009, 0) = 0
    GROUP BY Field_004, Field_012
  ) ln ON ln.ArchiveNo = t10.Field_005 AND ln.SubSystem = t10.Field_018
  LEFT JOIN (
    SELECT Field_003 AS BaseDocId, MAX(ISNULL(TRY_CAST(Field_009 AS BIGINT), 0)) AS TargetDocId
    FROM STR_TBL_029 WITH (NOLOCK)
    WHERE Field_004 = ${fyCode} AND Field_006 = 3 AND ISNULL(TRY_CAST(Field_009 AS BIGINT), 0) > 0
    GROUP BY Field_003
  ) c29 ON c29.BaseDocId = t10.Field_001
  WHERE t10.Field_004 = ${fyCode}
    AND (
      t10.Field_018 = 3
      OR (
        t10.Field_018 = 2
        AND (
          RTRIM(LTRIM(CAST(t10.Field_009 AS NVARCHAR(16)))) = '11'
          OR COALESCE(s06.OpTitle, s06Any.OpTitle, N'') LIKE N'%پیش%فاکتور%'
          OR COALESCE(s06.OpTitle, s06Any.OpTitle, N'') LIKE N'%سفارش%'
        )
      )
    )
  ORDER BY t10.Field_008 DESC, CAST(t10.Field_001 AS BIGINT) DESC
`;

export const buildStage7OpDictSql = () => `
  SELECT
    RTRIM(LTRIM(CAST(Field_003 AS NVARCHAR(16)))) AS OpCode,
    ISNULL(TRY_CAST(Field_018 AS INT), 0) AS SubSystem,
    MIN(RTRIM(LTRIM(CAST(Field_004 AS NVARCHAR(200))))) AS OpTitle,
    MIN(ISNULL(TRY_CAST(Field_010 AS INT), 0)) AS Direction
  FROM STR_TBL_006 WITH (NOLOCK)
  WHERE Field_003 IS NOT NULL
  GROUP BY RTRIM(LTRIM(CAST(Field_003 AS NVARCHAR(16)))), ISNULL(TRY_CAST(Field_018 AS INT), 0)
`;

export const buildStage7ItemNamesLookupSql = () => `
  SELECT
    RTRIM(LTRIM(CAST(Field_005 AS NVARCHAR(64)))) AS ItemCode,
    MIN(RTRIM(LTRIM(CAST(Field_004 AS NVARCHAR(250))))) AS ItemName
  FROM IND_TBL_022 WITH (NOLOCK)
  WHERE Field_005 IS NOT NULL AND Field_004 IS NOT NULL
  GROUP BY RTRIM(LTRIM(CAST(Field_005 AS NVARCHAR(64))))
  UNION ALL
  SELECT
    RTRIM(LTRIM(CAST(Field_003 AS NVARCHAR(64)))) AS ItemCode,
    MIN(RTRIM(LTRIM(CAST(Field_008 AS NVARCHAR(250))))) AS ItemName
  FROM GNR_TBL_003 WITH (NOLOCK)
  WHERE Field_003 IS NOT NULL AND Field_008 IS NOT NULL
  GROUP BY RTRIM(LTRIM(CAST(Field_003 AS NVARCHAR(64))))
`;

export const buildStage7Str021LinksSql = (fyCode) => `
  SELECT
    rem.Field_004 AS RemArchiveNo,
    MIN(m.Field_004) AS InvArchiveNo,
    MIN(invH.Field_006) AS InvDocNo,
    COUNT(DISTINCT rem.Field_001) AS LinkedLineCount
  FROM STR_TBL_011 rem WITH (NOLOCK)
  INNER JOIN STR_TBL_021 m WITH (NOLOCK)
    ON m.Field_007 = rem.Field_001 AND m.Field_005 = 2
  LEFT JOIN STR_TBL_010 invH WITH (NOLOCK)
    ON invH.Field_004 = m.Field_003 AND invH.Field_005 = m.Field_004 AND invH.Field_018 = 2
  WHERE rem.Field_003 = ${fyCode}
    AND rem.Field_012 = 1
  GROUP BY rem.Field_004
`;

export const buildStage7Str029LinksSql = (fyCode) => `
  SELECT
    Field_003 AS BaseDocId,
    Field_005 AS BaseArchiveNo,
    Field_006 AS BaseSubSystem,
    RTRIM(LTRIM(CAST(ISNULL(Field_007, '') AS NVARCHAR(16)))) AS BaseOpCode,
    MAX(ISNULL(TRY_CAST(Field_009 AS BIGINT), 0)) AS TargetDocId
  FROM STR_TBL_029 WITH (NOLOCK)
  WHERE Field_004 = ${fyCode}
    AND Field_006 = 3
    AND ISNULL(TRY_CAST(Field_009 AS BIGINT), 0) > 0
  GROUP BY Field_003, Field_005, Field_006, RTRIM(LTRIM(CAST(ISNULL(Field_007, '') AS NVARCHAR(16))))
`;

export const buildStage7HeadersPageSql = (fyCode, cursorHeaderId = 0, pageSize = 1500) => `
  SELECT TOP ${Math.min(Math.max(Number(pageSize) || 1500, 100), 3000)}
    CAST(t10.Field_001 AS BIGINT) AS HeaderId,
    ISNULL(TRY_CAST(t10.Field_018 AS INT), 0) AS SubSystem,
    RTRIM(LTRIM(CAST(t10.Field_005 AS NVARCHAR(32)))) AS ArchiveCode,
    RTRIM(LTRIM(CAST(t10.Field_006 AS NVARCHAR(32)))) AS DocNo,
    RTRIM(LTRIM(CAST(ISNULL(t10.Field_007, '') AS NVARCHAR(64)))) AS SubCode,
    t10.Field_008 AS DocDate,
    RTRIM(LTRIM(CAST(t10.Field_009 AS NVARCHAR(16)))) AS OpCode,
    COALESCE(
      NULLIF(s06.OpTitle, ''),
      NULLIF(s06Any.OpTitle, ''),
      RTRIM(LTRIM(CAST(t10.Field_009 AS NVARCHAR(16))))
    ) AS OpTitle,
    RTRIM(LTRIM(CAST(ISNULL(t10.Field_010, '') AS NVARCHAR(64)))) AS PartyCode,
    COALESCE(
      NULLIF(RTRIM(LTRIM(COALESCE(g01.Field_006, '') + ' ' + COALESCE(g01.Field_007, ''))), ''),
      NULLIF(RTRIM(LTRIM(ISNULL(g01.Field_008, ''))), ''),
      NULLIF(act.Title, ''),
      RTRIM(LTRIM(CAST(ISNULL(t10.Field_010, '') AS NVARCHAR(64))))
    ) AS PartyName,
    RTRIM(LTRIM(CAST(ISNULL(t10.Field_011, '') AS NVARCHAR(32)))) AS WarehouseCode,
    ISNULL(RTRIM(LTRIM(CAST(w.Field_004 AS NVARCHAR(200)))), '') AS WarehouseName,
    ISNULL(TRY_CAST(t10.Field_024 AS FLOAT), 0) AS DiscountAmount,
    ISNULL(TRY_CAST(t10.Field_025 AS FLOAT), 0) AS TaxAmount,
    ISNULL(TRY_CAST(t10.Field_026 AS FLOAT), 0) AS SubtotalAmount,
    ISNULL(TRY_CAST(t10.Field_037 AS FLOAT), 0) AS GrandTotal,
    ISNULL(TRY_CAST(t10.Field_040 AS FLOAT), 0) AS PayableTotal,
    ISNULL(RTRIM(LTRIM(CAST(pType.InvTypeLabel AS NVARCHAR(100)))), '') AS InvTypeLabel,
    RTRIM(LTRIM(CAST(ISNULL(t10.Field_029, '') AS NVARCHAR(350)))) AS HeaderDesc,
    RTRIM(LTRIM(CAST(ISNULL(t10.Field_017, '') AS NVARCHAR(350)))) AS Note
  FROM STR_TBL_010 t10 WITH (NOLOCK)
  LEFT JOIN ${STAGE7_S06_DEDUP_SQL}
    ON s06.OpCode = RTRIM(LTRIM(CAST(t10.Field_009 AS NVARCHAR(16))))
   AND s06.SubSystem = ISNULL(TRY_CAST(t10.Field_018 AS INT), 0)
  LEFT JOIN ${STAGE7_S06_ANY_SQL}
    ON s06Any.OpCode = RTRIM(LTRIM(CAST(t10.Field_009 AS NVARCHAR(16))))
  LEFT JOIN GNR_TBL_001 g01 WITH (NOLOCK)
    ON RTRIM(LTRIM(CAST(g01.Field_003 AS NVARCHAR(64)))) = RTRIM(LTRIM(CAST(t10.Field_010 AS NVARCHAR(64))))
  LEFT JOIN ${STAGE7_ACT007_DEDUP_SQL}
    ON act.Code = COALESCE(NULLIF(RTRIM(LTRIM(CAST(ISNULL(g01.Field_030, '') AS NVARCHAR(64)))), ''), RTRIM(LTRIM(CAST(t10.Field_010 AS NVARCHAR(64)))))
  LEFT JOIN STR_TBL_001 w WITH (NOLOCK)
    ON RTRIM(LTRIM(CAST(w.Field_003 AS NVARCHAR(32)))) = RTRIM(LTRIM(CAST(t10.Field_011 AS NVARCHAR(32))))
  LEFT JOIN (
    SELECT Field_004 AS ArchiveNo, Field_007 AS SubSystem, MIN(RTRIM(LTRIM(CAST(Field_006 AS NVARCHAR(100))))) AS InvTypeLabel
    FROM STR_TBL_013 WITH (NOLOCK)
    WHERE Field_003 = ${fyCode} AND Field_005 = 336
    GROUP BY Field_004, Field_007
  ) pType ON pType.ArchiveNo = t10.Field_005 AND pType.SubSystem = t10.Field_018
  WHERE t10.Field_004 = ${fyCode}
    AND (
      t10.Field_018 IN (2, 3)
      OR (t10.Field_018 = 1 AND ${STAGE7_REM_MATCH_CLAUSE})
    )
    AND CAST(t10.Field_001 AS BIGINT) > ${Math.max(0, Math.floor(Number(cursorHeaderId) || 0))}
  ORDER BY CAST(t10.Field_001 AS BIGINT) ASC
`;

export const buildStage7TradeOrderLinesPageSql = (fyCode, cursorLineId = 0, pageSize = 2500) => `
  SELECT TOP ${Math.min(Math.max(Number(pageSize) || 2500, 100), 5000)}
    CAST(Field_001 AS BIGINT) AS LineId,
    ISNULL(TRY_CAST(Field_012 AS INT), 2) AS SubSystem,
    RTRIM(LTRIM(CAST(Field_004 AS NVARCHAR(32)))) AS ArchiveCode,
    RTRIM(LTRIM(CAST(ISNULL(Field_005, '') AS NVARCHAR(64)))) AS ItemCode,
    ISNULL(TRY_CAST(Field_006 AS FLOAT), 0) AS Qty,
    ISNULL(TRY_CAST(Field_007 AS FLOAT), 0) AS LineAmount,
    RTRIM(LTRIM(CAST(ISNULL(Field_028, '') AS NVARCHAR(100)))) AS BatchCode,
    RTRIM(LTRIM(CAST(ISNULL(Field_031, '') AS NVARCHAR(350)))) AS SpecNote
  FROM STR_TBL_011 WITH (NOLOCK)
  WHERE Field_003 = ${fyCode}
    AND Field_012 IN (2, 3)
    AND ISNULL(Field_009, 0) = 0
    AND CAST(Field_001 AS BIGINT) > ${Math.max(0, Math.floor(Number(cursorLineId) || 0))}
  ORDER BY CAST(Field_001 AS BIGINT) ASC
`;

export const buildStage7RemLinesChunkSql = (fyCode, archiveNos = []) => {
  const cleanNums = (archiveNos || [])
    .map((n) => parseInt(String(n), 10))
    .filter((n) => Number.isFinite(n) && n > 0);
  if (cleanNums.length === 0) return 'SELECT TOP 0 1 AS LineId';
  return `
    SELECT
      CAST(Field_001 AS BIGINT) AS LineId,
      1 AS SubSystem,
      RTRIM(LTRIM(CAST(Field_004 AS NVARCHAR(32)))) AS ArchiveCode,
      RTRIM(LTRIM(CAST(ISNULL(Field_005, '') AS NVARCHAR(64)))) AS ItemCode,
      ISNULL(TRY_CAST(Field_006 AS FLOAT), 0) AS Qty,
      ISNULL(TRY_CAST(Field_007 AS FLOAT), 0) AS LineAmount,
      RTRIM(LTRIM(CAST(ISNULL(Field_028, '') AS NVARCHAR(100)))) AS BatchCode,
      RTRIM(LTRIM(CAST(ISNULL(Field_031, '') AS NVARCHAR(350)))) AS SpecNote
    FROM STR_TBL_011 WITH (NOLOCK)
    WHERE Field_003 = ${fyCode}
      AND Field_012 = 1
      AND ISNULL(Field_009, 0) = 0
      AND Field_004 IN (${cleanNums.join(',')})
    ORDER BY Field_004 ASC, CAST(Field_001 AS BIGINT) ASC
  `;
};

const resolveStage7EffectiveNetTotal = ({ payableTotal = 0, grandTotal = 0, subtotalAmount = 0, discountAmount = 0, taxAmount = 0, lineAmountSum = 0 }) => {
  const pay = Math.round(safeNum(payableTotal, 0));
  if (pay > 0) return pay;
  const grand = Math.round(safeNum(grandTotal, 0));
  if (grand > 0) return grand;
  const lineSum = Math.round(safeNum(lineAmountSum, 0));
  if (lineSum > 0) {
    return Math.max(0, Math.round(lineSum - safeNum(discountAmount, 0) + safeNum(taxAmount, 0)));
  }
  const sub = Math.round(safeNum(subtotalAmount, 0));
  return sub > 0 ? Math.max(0, Math.round(sub - safeNum(discountAmount, 0) + safeNum(taxAmount, 0))) : 0;
};

const parseStage7CartonCountFromNote = (specNote = '') => {
  const txt = toEnDigits(String(specNote || ''));
  const m = txt.match(/تعداد\s*کارتن\s*[:：]?\s*(\d+)/);
  if (m) {
    const n = parseInt(m[1], 10);
    if (Number.isFinite(n) && n > 0) return n;
  }
  return 1;
};

const detectStage7OfficialFlag = (invTypeLabel = '') => {
  const norm = normalizePersian(invTypeLabel);
  if (!norm) return null;
  if (norm.includes('غیر')) return 'unofficial';
  if (norm.includes('رسمی')) return 'official';
  return null;
};

const buildStage7PartyFallbackMap = (confirmedParties = []) => {
  const map = new Map();
  for (const p of confirmedParties || []) {
    const name = safeTrim(p?.name);
    if (!name) continue;
    const code = toEnDigits(safeTrim(p?.code));
    const taf = toEnDigits(safeTrim(p?.tafziliCode));
    if (code) map.set(code, name);
    if (taf) map.set(taf, name);
  }
  return map;
};

const resolveStage7PartyName = (rawPartyName, rawPartyCode, partyFallbackMap) => {
  const code = toEnDigits(safeTrim(rawPartyCode));
  const raw = safeTrim(rawPartyName);
  if (raw && raw !== code && !isGuidLike(raw)) return raw;
  if (code && partyFallbackMap.has(code)) return partyFallbackMap.get(code);
  return raw || (code ? `طرف حساب ${code}` : 'طرف حساب سایان');
};

export const buildSayanSalesTradePreviewData = ({
  opSummaryRows = [],
  remLinkSummaryRows = [],
  sampleTradeRows = [],
  sampleRemRows = [],
  sampleOrderRows = [],
  confirmedWarehouses = [],
  confirmedParties = [],
  fyCode = 4,
  shamsiYear = '1405'
}) => {
  const whByCode = new Map((confirmedWarehouses || []).map((w) => [toEnDigits(safeTrim(w?.code)), w]));
  const partyFallbackMap = buildStage7PartyFallbackMap(confirmedParties);

  const opBreakdown = [];
  let tradeDocsCount = 0;
  let salesCount = 0;
  let salesReturnCount = 0;
  let purchaseCount = 0;
  let purchasePartsCount = 0;
  let purchaseReturnCount = 0;
  let purchaseReturnPartsCount = 0;
  let remittancesCount = 0;
  let salesOrdersCount = 0;
  let proformaCount = 0;
  let ordersSubsys3Count = 0;
  let purchaseOrdersCount = 0;

  let salesTotalAmount = 0;
  let salesReturnAmount = 0;
  let purchaseTotalAmount = 0;
  let purchaseReturnAmount = 0;
  let totalDiscountAmount = 0;
  let totalTaxAmount = 0;
  let totalRemittancesNetWeightKg = 0;
  let totalTradeLinesCount = 0;
  let totalRemittanceLinesCount = 0;

  for (const r of opSummaryRows || []) {
    const sub = safeNum(r.SubSystem, 0);
    const opCode = toEnDigits(safeTrim(r.OpCode));
    const opTitle = safeTrim(r.OpTitle) || opCode;
    const cls = classifySayanStage7Operation(sub, opCode, opTitle);
    if (cls.bucket === 'IGNORE') continue;

    const docsCount = Math.round(safeNum(r.DocCount, 0));
    const linesCount = Math.round(safeNum(r.LineCount, 0));
    const totalQty = round3(r.TotalQty);
    const totalDiscount = Math.round(safeNum(r.TotalDiscount, 0));
    const totalTax = Math.round(safeNum(r.TotalTax, 0));
    const totalNetPayable = Math.round(safeNum(r.TotalNetPayable, 0));

    opBreakdown.push({
      key: `${sub}_${opCode}`,
      subSystem: sub,
      subSystemTitle: cls.subSystemTitle,
      opCode,
      opTitle,
      bucket: cls.bucket,
      docType: cls.docType,
      orderType: cls.orderType,
      subtype: cls.subtype,
      categoryKey: cls.categoryKey,
      categoryLabel: cls.categoryLabel,
      delkamTarget: cls.delkamTarget,
      docsCount,
      linesCount,
      totalQty,
      totalDiscount,
      totalTax,
      totalNetPayable
    });

    if (cls.bucket === 'TRADE_DOC') {
      tradeDocsCount += docsCount;
      totalTradeLinesCount += linesCount;
      totalDiscountAmount += totalDiscount;
      totalTaxAmount += totalTax;
      if (cls.docType === 'SALES') {
        salesCount += docsCount;
        salesTotalAmount += totalNetPayable;
      } else if (cls.docType === 'SALES_RETURN') {
        salesReturnCount += docsCount;
        salesReturnAmount += totalNetPayable;
      } else if (cls.docType === 'PURCHASE') {
        purchaseCount += docsCount;
        if (cls.subtype === 'SPARE_PARTS') purchasePartsCount += docsCount;
        purchaseTotalAmount += totalNetPayable;
      } else if (cls.docType === 'PURCHASE_RETURN') {
        purchaseReturnCount += docsCount;
        if (cls.subtype === 'SPARE_PARTS') purchaseReturnPartsCount += docsCount;
        purchaseReturnAmount += totalNetPayable;
      }
    } else if (cls.bucket === 'REMITTANCE') {
      remittancesCount += docsCount;
      totalRemittanceLinesCount += linesCount;
      totalRemittancesNetWeightKg = round3(totalRemittancesNetWeightKg + totalQty);
    } else if (cls.bucket === 'SALES_ORDER') {
      salesOrdersCount += docsCount;
      if (sub === 2 && cls.subtype === 'PROFORMA') proformaCount += docsCount;
      if (sub === 3) ordersSubsys3Count += docsCount;
      if (cls.orderType === 'PURCHASE_ORDER') purchaseOrdersCount += docsCount;
    }
  }

  // Sort opBreakdown cleanly: SubSystem 2 (خرید و فروش) first, then SubSystem 1 (حواله فروش), then SubSystem 3 (سفارشات)
  const subOrder = { 2: 1, 1: 2, 3: 3 };
  opBreakdown.sort((a, b) => {
    const sa = subOrder[a.subSystem] || 9;
    const sb = subOrder[b.subSystem] || 9;
    if (sa !== sb) return sa - sb;
    return Number(a.opCode || 0) - Number(b.opCode || 0) || a.opCode.localeCompare(b.opCode);
  });

  const remLinkRow = (remLinkSummaryRows || [])[0] || {};
  const invoicedRemittancesCount = Math.round(safeNum(remLinkRow.InvoicedRemittances, 0));
  const pendingRemittancesCount = Math.max(
    0,
    remLinkRow.PendingRemittances != null
      ? Math.round(safeNum(remLinkRow.PendingRemittances, 0))
      : remittancesCount - invoicedRemittancesCount
  );

  const sampleTradeDocs = [];
  for (const r of sampleTradeRows || []) {
    const sub = safeNum(r.SubSystem, 2);
    const opCode = toEnDigits(safeTrim(r.OpCode));
    const opTitle = safeTrim(r.OpTitle) || opCode;
    const cls = classifySayanStage7Operation(sub, opCode, opTitle);
    if (cls.bucket !== 'TRADE_DOC') continue;
    const archCode = toEnDigits(safeTrim(r.ArchiveCode));
    const docNo = toEnDigits(safeTrim(r.DocNo || archCode));
    const partyCode = toEnDigits(safeTrim(r.PartyCode));
    const whCode = toEnDigits(safeTrim(r.WarehouseCode));
    const matchedWh = whByCode.get(whCode);
    const discountAmount = Math.round(safeNum(r.DiscountAmount, 0));
    const taxAmount = Math.round(safeNum(r.TaxAmount, 0));
    const netTotalAmount = resolveStage7EffectiveNetTotal({
      payableTotal: r.PayableTotal,
      grandTotal: r.GrandTotal,
      subtotalAmount: r.SubtotalAmount,
      discountAmount,
      taxAmount,
      lineAmountSum: r.TotalLineAmount
    });

    sampleTradeDocs.push({
      id: `td_sayan_${fyCode}_${sub}_${opCode}_${archCode}`,
      archiveCode: archCode,
      docNo: docNo || archCode,
      docType: cls.docType,
      sayanOpCode: opCode,
      sayanOpTitle: opTitle,
      sayanSubSystem: sub,
      sayanSubtype: cls.subtype,
      categoryLabel: cls.categoryLabel,
      isOfficial: detectStage7OfficialFlag(r.InvTypeLabel),
      dateJalali: gregorianToShamsiStr(r.DocDate) || `${shamsiYear}/01/01`,
      partyName: resolveStage7PartyName(r.PartyName, partyCode, partyFallbackMap),
      partyCode,
      warehouseId: matchedWh?.id || '',
      warehouseName: matchedWh?.name || safeTrim(r.WarehouseName) || '',
      lineCount: Math.round(safeNum(r.LineCount, 0)),
      totalQty: round3(r.TotalQty),
      discountAmount,
      taxAmount,
      netTotalAmount,
      notes: safeTrim(r.HeaderDesc || r.Note)
    });
  }

  const sampleRemittances = [];
  for (const r of sampleRemRows || []) {
    const opCode = toEnDigits(safeTrim(r.OpCode || '23'));
    const opTitle = safeTrim(r.OpTitle) || 'حواله فروش';
    const archCode = toEnDigits(safeTrim(r.ArchiveCode));
    const docNo = toEnDigits(safeTrim(r.DocNo || archCode));
    const partyCode = toEnDigits(safeTrim(r.PartyCode));
    const whCode = toEnDigits(safeTrim(r.WarehouseCode));
    const matchedWh = whByCode.get(whCode);
    const linkedInvArch = toEnDigits(safeTrim(r.LinkedInvArchiveNo));
    const linkedInvNo = toEnDigits(safeTrim(r.LinkedInvDocNo));

    sampleRemittances.push({
      id: `rem_sayan_${fyCode}_${archCode}`,
      archiveCode: archCode,
      remittanceNo: docNo || archCode,
      sayanOpCode: opCode,
      sayanOpTitle: opTitle,
      dateJalali: gregorianToShamsiStr(r.DocDate) || `${shamsiYear}/01/01`,
      customerName: resolveStage7PartyName(r.PartyName, partyCode, partyFallbackMap),
      customerCode: partyCode,
      warehouseCode: whCode,
      warehouseName: matchedWh?.name || safeTrim(r.WarehouseName) || (whCode ? `انبار ${whCode}` : '-'),
      lineCount: Math.round(safeNum(r.LineCount, 0)),
      totalNetWeightKg: round3(r.TotalNetWeightKg),
      status: linkedInvArch ? 'INVOICED' : 'PENDING_INVOICE',
      linkedInvoiceNo: linkedInvNo || linkedInvArch || null,
      linkedInvoiceArchiveNo: linkedInvArch || null,
      notes: safeTrim(r.HeaderDesc)
    });
  }

  const sampleSalesOrders = [];
  for (const r of sampleOrderRows || []) {
    const sub = safeNum(r.SubSystem, 3);
    const opCode = toEnDigits(safeTrim(r.OpCode));
    const opTitle = safeTrim(r.OpTitle) || opCode;
    const cls = classifySayanStage7Operation(sub, opCode, opTitle);
    if (cls.bucket !== 'SALES_ORDER') continue;
    const archCode = toEnDigits(safeTrim(r.ArchiveCode));
    const docNo = toEnDigits(safeTrim(r.DocNo || archCode));
    const partyCode = toEnDigits(safeTrim(r.PartyCode));
    const netTotalAmount = resolveStage7EffectiveNetTotal({
      payableTotal: r.PayableTotal,
      grandTotal: r.GrandTotal,
      subtotalAmount: r.SubtotalAmount,
      discountAmount: r.DiscountAmount,
      taxAmount: r.TaxAmount,
      lineAmountSum: r.TotalLineAmount
    });
    const isConverted = safeNum(r.ConvertedTargetDocId, 0) > 0;

    sampleSalesOrders.push({
      id: `ord_sayan_${fyCode}_${sub}_${opCode}_${archCode}`,
      archiveCode: archCode,
      orderNo: docNo || archCode,
      orderType: cls.orderType || 'SALES_ORDER',
      sayanOpCode: opCode,
      sayanOpTitle: opTitle,
      sayanSubSystem: sub,
      sayanSubtype: cls.subtype,
      categoryLabel: cls.categoryLabel,
      dateJalali: gregorianToShamsiStr(r.DocDate) || `${shamsiYear}/01/01`,
      partyName: resolveStage7PartyName(r.PartyName, partyCode, partyFallbackMap),
      partyCode,
      lineCount: Math.round(safeNum(r.LineCount, 0)),
      totalQty: round3(r.TotalQty),
      netTotalAmount,
      status: isConverted ? 'CONVERTED_TO_INVOICE' : 'PENDING_CARTABLE',
      notes: safeTrim(r.HeaderDesc || r.Note)
    });
  }

  return {
    opBreakdown,
    tradeDocs: sampleTradeDocs,
    remittances: sampleRemittances,
    salesOrders: sampleSalesOrders,
    stats: {
      tradeDocsCount,
      salesCount,
      salesReturnCount,
      purchaseCount,
      purchasePartsCount,
      purchaseReturnCount,
      purchaseReturnPartsCount,
      remittancesCount,
      invoicedRemittancesCount,
      pendingRemittancesCount,
      salesOrdersCount,
      proformaCount,
      ordersSubsys3Count,
      purchaseOrdersCount,
      salesTotalAmount: Math.round(salesTotalAmount),
      salesReturnAmount: Math.round(salesReturnAmount),
      purchaseTotalAmount: Math.round(purchaseTotalAmount),
      purchaseReturnAmount: Math.round(purchaseReturnAmount),
      totalDiscountAmount: Math.round(totalDiscountAmount),
      totalTaxAmount: Math.round(totalTaxAmount),
      totalRemittancesNetWeightKg: round3(totalRemittancesNetWeightKg),
      totalTradeLinesCount,
      totalRemittanceLinesCount,
      fullYearExactStats: true
    },
    sampleTradeDocs,
    sampleRemittances,
    sampleSalesOrders
  };
};

export const buildSayanSalesTradeCommitData = ({
  headerRows = [],
  lineRows = [],
  opDictRows = [],
  itemLookupRows = [],
  str021Links = [],
  str029Links = [],
  confirmedWarehouses = [],
  confirmedItems = [],
  confirmedParties = [],
  fyCode = 4,
  shamsiYear = '1405'
}) => {
  const whByCode = new Map((confirmedWarehouses || []).map((w) => [toEnDigits(safeTrim(w?.code)), w]));
  const itemByCode = new Map((confirmedItems || []).map((it) => [normalizeSayanCode(it?.code), it]));
  const partyFallbackMap = buildStage7PartyFallbackMap(confirmedParties);

  // Build item name fallback map from IND_TBL_022 + GNR_TBL_003
  const itemNameByCode = new Map();
  for (const r of itemLookupRows || []) {
    const code = normalizeSayanCode(r.ItemCode);
    const name = safeTrim(r.ItemName);
    if (code && name && !isGuidLike(name) && !itemNameByCode.has(code)) {
      itemNameByCode.set(code, name);
    }
  }

  // Build OpTitle dictionary keyed by `${sub}_${opCode}` with fallback by opCode
  const opTitleBySubCode = new Map();
  const opTitleByCode = new Map();
  for (const r of opDictRows || []) {
    const sub = safeNum(r.SubSystem, 0);
    const code = toEnDigits(safeTrim(r.OpCode));
    const title = safeTrim(r.OpTitle);
    if (!code || !title) continue;
    opTitleBySubCode.set(`${sub}_${code}`, title);
    if (!opTitleByCode.has(code)) opTitleByCode.set(code, title);
  }

  // Index STR_TBL_021 links: RemArchiveNo -> { invArchiveNo, invDocNo } and InvArchiveNo -> RemArchiveNo
  const remToInvLink = new Map();
  const invToRemLink = new Map();
  for (const lk of str021Links || []) {
    const remArch = toEnDigits(safeTrim(lk.RemArchiveNo));
    const invArch = toEnDigits(safeTrim(lk.InvArchiveNo));
    const invDocNo = toEnDigits(safeTrim(lk.InvDocNo || invArch));
    if (remArch && invArch) {
      remToInvLink.set(remArch, { invArchiveNo: invArch, invDocNo });
      if (!invToRemLink.has(invArch)) invToRemLink.set(invArch, remArch);
    }
  }

  // Index STR_TBL_029 conversion links: BaseDocId -> TargetDocId
  const convertedOrderDocIds = new Set();
  for (const lk of str029Links || []) {
    const baseId = safeNum(lk.BaseDocId, 0);
    const targetId = safeNum(lk.TargetDocId, 0);
    if (baseId > 0 && targetId > 0) convertedOrderDocIds.add(String(baseId));
  }

  // Group all STR_TBL_011 lines by `${SubSystem}_${ArchiveCode}`
  const linesByDocKey = new Map();
  for (const l of lineRows || []) {
    const sub = safeNum(l.SubSystem, 0);
    const arch = toEnDigits(safeTrim(l.ArchiveCode));
    if (!sub || !arch) continue;
    const key = `${sub}_${arch}`;
    let arr = linesByDocKey.get(key);
    if (!arr) {
      arr = [];
      linesByDocKey.set(key, arr);
    }
    arr.push(l);
  }

  // Pre-build invArchiveNo -> tradeDocId map so remittances can point directly to Delkam's invoiceId
  const salesInvIdByArchive = new Map();
  for (const h of headerRows || []) {
    const sub = safeNum(h.SubSystem, 0);
    const opCode = toEnDigits(safeTrim(h.OpCode));
    const opTitle = safeTrim(h.OpTitle) || opTitleBySubCode.get(`${sub}_${opCode}`) || opTitleByCode.get(opCode) || opCode;
    const cls = classifySayanStage7Operation(sub, opCode, opTitle);
    if (sub === 2 && cls.bucket === 'TRADE_DOC' && cls.docType === 'SALES') {
      const arch = toEnDigits(safeTrim(h.ArchiveCode));
      if (arch) salesInvIdByArchive.set(arch, `td_sayan_${fyCode}_${sub}_${opCode}_${arch}`);
    }
  }

  const tradeDocs = [];
  const remittances = [];
  const salesOrders = [];
  const seenTradeIds = new Set();
  const seenRemIds = new Set();
  const seenOrderIds = new Set();
  const nowTs = Date.now();

  let salesCount = 0;
  let salesReturnCount = 0;
  let purchaseCount = 0;
  let purchaseReturnCount = 0;
  let invoicedRemittancesCount = 0;
  let salesTotalAmount = 0;
  let purchaseTotalAmount = 0;

  for (const h of headerRows || []) {
    const sub = safeNum(h.SubSystem, 0);
    const opCode = toEnDigits(safeTrim(h.OpCode));
    const opTitle = safeTrim(h.OpTitle) || opTitleBySubCode.get(`${sub}_${opCode}`) || opTitleByCode.get(opCode) || opCode;
    const cls = classifySayanStage7Operation(sub, opCode, opTitle);
    if (cls.bucket === 'IGNORE') continue;

    const archCode = toEnDigits(safeTrim(h.ArchiveCode));
    const docNo = toEnDigits(safeTrim(h.DocNo || archCode));
    if (!archCode && !docNo) continue;

    const headerId = String(h.HeaderId || '');
    const dateJalali = gregorianToShamsiStr(h.DocDate) || `${shamsiYear}/01/01`;
    const partyCode = toEnDigits(safeTrim(h.PartyCode));
    const partyName = resolveStage7PartyName(h.PartyName, partyCode, partyFallbackMap);
    const whCode = toEnDigits(safeTrim(h.WarehouseCode));
    const matchedWh = whByCode.get(whCode);
    const headerNoteRaw = [safeTrim(h.HeaderDesc), safeTrim(h.Note)].filter(Boolean).join(' · ');
    const docLines = linesByDocKey.get(`${sub}_${archCode}`) || [];

    if (cls.bucket === 'TRADE_DOC') {
      const id = `td_sayan_${fyCode}_${sub}_${opCode}_${archCode}`;
      if (seenTradeIds.has(id)) continue;
      seenTradeIds.add(id);

      let lineAmountSum = 0;
      const items = [];
      for (const l of docLines) {
        const itemCode = normalizeSayanCode(l.ItemCode);
        if (!itemCode) continue;
        const matchedItem = itemByCode.get(itemCode);
        const qty = round3(l.Qty);
        const totalPrice = Math.round(safeNum(l.LineAmount, 0));
        const unitPrice = qty > 0 && totalPrice > 0 ? Math.round(totalPrice / qty) : 0;
        lineAmountSum += totalPrice;
        items.push({
          itemId: matchedItem?.id || itemCode,
          itemCode,
          itemName: matchedItem?.name || itemNameByCode.get(itemCode) || itemCode,
          qty,
          unit: matchedItem?.unit || 'کیلوگرم',
          unitPrice,
          totalPrice
        });
      }

      const discountAmount = Math.round(safeNum(h.DiscountAmount, 0));
      const taxAmount = Math.round(safeNum(h.TaxAmount, 0));
      const subtotalAmount = Math.round(safeNum(h.SubtotalAmount, 0)) || Math.round(lineAmountSum);
      const netTotalAmount = resolveStage7EffectiveNetTotal({
        payableTotal: h.PayableTotal,
        grandTotal: h.GrandTotal,
        subtotalAmount,
        discountAmount,
        taxAmount,
        lineAmountSum
      });
      const linkedRemArch = sub === 2 && cls.docType === 'SALES' ? invToRemLink.get(archCode) || null : null;
      const officialMode = detectStage7OfficialFlag(h.InvTypeLabel);

      tradeDocs.push({
        id,
        docNo: docNo || archCode,
        docType: cls.docType,
        dateJalali,
        partyName,
        partyCode,
        warehouseId: matchedWh?.id || '',
        remittanceId: linkedRemArch ? `rem_sayan_${fyCode}_${linkedRemArch}` : undefined,
        items,
        discountAmount,
        taxAmount,
        netTotalAmount,
        notes: `[سایان ${shamsiYear} · کد ${opCode}] ${opTitle}${officialMode === 'official' ? ' (رسمی)' : officialMode === 'unofficial' ? ' (غیررسمی)' : ''}${headerNoteRaw ? ` · ${headerNoteRaw}` : ''}`,
        createdAt: nowTs,
        createdBy: 'SAYAN_MIRROR',
        sayanOrigin: true,
        sayanSourceKey: `sayan:td:${fyCode}:${sub}:${opCode}:${archCode}`,
        sayanDocId: headerId,
        sayanArchiveCode: archCode,
        sayanOpCode: opCode,
        sayanOpTitle: opTitle,
        sayanSubSystem: sub,
        sayanSubtype: cls.subtype,
        sayanOfficialMode: officialMode,
        subtotalAmount
      });

      if (cls.docType === 'SALES') {
        salesCount++;
        salesTotalAmount += netTotalAmount;
      } else if (cls.docType === 'SALES_RETURN') {
        salesReturnCount++;
      } else if (cls.docType === 'PURCHASE') {
        purchaseCount++;
        purchaseTotalAmount += netTotalAmount;
      } else if (cls.docType === 'PURCHASE_RETURN') {
        purchaseReturnCount++;
      }
      continue;
    }

    if (cls.bucket === 'REMITTANCE') {
      const id = `rem_sayan_${fyCode}_${archCode}`;
      if (seenRemIds.has(id)) continue;
      seenRemIds.add(id);

      // Group remittance lines by itemCode (preserving carton count & net weight cleanly)
      const remItemGroups = new Map();
      for (const l of docLines) {
        const itemCode = normalizeSayanCode(l.ItemCode);
        if (!itemCode) continue;
        const matchedItem = itemByCode.get(itemCode);
        const netKg = round3(l.Qty);
        const lineAmt = Math.round(safeNum(l.LineAmount, 0));
        const unitPrice = netKg > 0 && lineAmt > 0 ? Math.round(lineAmt / netKg) : 0;
        const cartonsCnt = parseStage7CartonCountFromNote(l.SpecNote);
        const batchBc = safeTrim(l.BatchCode);

        if (!remItemGroups.has(itemCode)) {
          remItemGroups.set(itemCode, {
            productId: matchedItem?.id || itemCode,
            productCode: itemCode,
            productName: matchedItem?.name || itemNameByCode.get(itemCode) || itemCode,
            cartonIds: [],
            cartonsCount: 0,
            grossWeightKg: 0,
            netWeightKg: 0,
            unitCostPerKg: unitPrice,
            unitPrice
          });
        }
        const g = remItemGroups.get(itemCode);
        g.netWeightKg = round3(g.netWeightKg + netKg);
        g.grossWeightKg = round3(g.grossWeightKg + netKg);
        g.cartonsCount += cartonsCnt;
        if (batchBc && g.cartonIds.length < 500) g.cartonIds.push(batchBc);
        if (unitPrice > 0 && g.unitPrice === 0) {
          g.unitPrice = unitPrice;
          g.unitCostPerKg = unitPrice;
        }
      }

      const invLink = remToInvLink.get(archCode) || null;
      const linkedInvoiceId = invLink ? salesInvIdByArchive.get(invLink.invArchiveNo) || `td_sayan_${fyCode}_2_12_${invLink.invArchiveNo}` : undefined;
      if (invLink) invoicedRemittancesCount++;

      remittances.push({
        id,
        remittanceNo: docNo || archCode,
        dateJalali,
        customerName: partyName,
        customerCode: partyCode,
        driverName: '',
        plateNumber: '',
        status: invLink ? 'INVOICED' : 'PENDING_INVOICE',
        items: Array.from(remItemGroups.values()),
        notes: `[حواله فروش سایان ${shamsiYear} · کد ${opCode}${whCode ? ` · انبار ${matchedWh?.name || safeTrim(h.WarehouseName) || whCode}` : ''}]${headerNoteRaw ? ` ${headerNoteRaw}` : ''}`,
        createdAt: nowTs,
        createdBy: 'SAYAN_MIRROR',
        invoiceId: linkedInvoiceId,
        sayanOrigin: true,
        sayanSourceKey: `sayan:rem:${fyCode}:${archCode}`,
        sayanDocId: headerId,
        sayanArchiveCode: archCode,
        sayanOpCode: opCode,
        sayanOpTitle: opTitle,
        sayanWarehouseCode: whCode,
        sayanWarehouseName: matchedWh?.name || safeTrim(h.WarehouseName) || '',
        linkedInvoiceNo: invLink?.invDocNo || null
      });
      continue;
    }

    if (cls.bucket === 'SALES_ORDER') {
      const id = `ord_sayan_${fyCode}_${sub}_${opCode}_${archCode}`;
      if (seenOrderIds.has(id)) continue;
      seenOrderIds.add(id);

      let lineAmountSum = 0;
      const items = [];
      for (const l of docLines) {
        const itemCode = normalizeSayanCode(l.ItemCode);
        if (!itemCode) continue;
        const matchedItem = itemByCode.get(itemCode);
        const qtyKg = round3(l.Qty);
        const lineAmt = Math.round(safeNum(l.LineAmount, 0));
        const estimatedUnitPrice = qtyKg > 0 && lineAmt > 0 ? Math.round(lineAmt / qtyKg) : 0;
        lineAmountSum += lineAmt;
        items.push({
          itemId: matchedItem?.id || itemCode,
          itemCode,
          itemName: matchedItem?.name || itemNameByCode.get(itemCode) || itemCode,
          qtyKg,
          estimatedUnitPrice
        });
      }

      const netTotalAmount = resolveStage7EffectiveNetTotal({
        payableTotal: h.PayableTotal,
        grandTotal: h.GrandTotal,
        subtotalAmount: h.SubtotalAmount,
        discountAmount: h.DiscountAmount,
        taxAmount: h.TaxAmount,
        lineAmountSum
      });
      const isConverted = convertedOrderDocIds.has(headerId);

      salesOrders.push({
        id,
        orderNo: docNo || archCode,
        orderType: cls.orderType || 'SALES_ORDER',
        dateJalali,
        partyName,
        partyCode,
        deliveryDueDate: dateJalali,
        status: isConverted ? 'CONVERTED_TO_INVOICE' : 'PENDING_CARTABLE',
        items,
        notes: `[سایان ${shamsiYear} · زیرسیستم ${sub} · کد ${opCode}] ${opTitle}${headerNoteRaw ? ` · ${headerNoteRaw}` : ''}`,
        sayanOrigin: true,
        sayanSourceKey: `sayan:ord:${fyCode}:${sub}:${opCode}:${archCode}`,
        sayanDocId: headerId,
        sayanArchiveCode: archCode,
        sayanOpCode: opCode,
        sayanOpTitle: opTitle,
        sayanSubSystem: sub,
        sayanSubtype: cls.subtype,
        netTotalAmount
      });
    }
  }

  return {
    tradeDocs,
    remittances,
    salesOrders,
    stats: {
      tradeDocsCount: tradeDocs.length,
      salesCount,
      salesReturnCount,
      purchaseCount,
      purchaseReturnCount,
      remittancesCount: remittances.length,
      invoicedRemittancesCount,
      pendingRemittancesCount: Math.max(0, remittances.length - invoicedRemittancesCount),
      salesOrdersCount: salesOrders.length,
      salesTotalAmount: Math.round(salesTotalAmount),
      purchaseTotalAmount: Math.round(purchaseTotalAmount)
    }
  };
};

export const applyStageSalesTradeCommit = (erpState, extractedResult, { confirmedBy = 'مدیر سیستم' } = {}) => {
  const manualOrders = (erpState.salesOrders || []).filter(
    (x) => x && !String(x.id || '').startsWith('ord_sayan_') && !x.sayanOrigin
  );
  const manualRems = (erpState.remittances || []).filter(
    (x) => x && !String(x.id || '').startsWith('rem_sayan_') && !x.sayanOrigin
  );
  const manualTrades = (erpState.tradeDocs || []).filter(
    (x) => x && !String(x.id || '').startsWith('td_sayan_') && !String(x.id || '').startsWith('trd_sayan_') && !x.sayanOrigin
  );

  const nextOrders = extractedResult?.salesOrders || [];
  const nextRems = extractedResult?.remittances || [];
  const nextTrades = extractedResult?.tradeDocs || [];

  erpState.salesOrders = [...manualOrders, ...nextOrders];
  erpState.remittances = [...manualRems, ...nextRems];
  erpState.tradeDocs = [...manualTrades, ...nextTrades];

  const counts = {
    salesOrders: nextOrders.length,
    remittances: nextRems.length,
    tradeDocs: nextTrades.length,
    salesCount: extractedResult?.stats?.salesCount ?? nextTrades.filter((d) => d.docType === 'SALES').length,
    salesReturnCount: extractedResult?.stats?.salesReturnCount ?? nextTrades.filter((d) => d.docType === 'SALES_RETURN').length,
    purchaseCount: extractedResult?.stats?.purchaseCount ?? nextTrades.filter((d) => d.docType === 'PURCHASE').length,
    purchaseReturnCount: extractedResult?.stats?.purchaseReturnCount ?? nextTrades.filter((d) => d.docType === 'PURCHASE_RETURN').length,
    invoicedRemittances: extractedResult?.stats?.invoicedRemittancesCount ?? nextRems.filter((r) => r.status === 'INVOICED').length,
    preservedManualTrades: manualTrades.length,
    preservedManualRemittances: manualRems.length,
    preservedManualOrders: manualOrders.length
  };

  markStageConfirmed(erpState, 'sales_orders_trade', {
    confirmedBy,
    counts
  });

  return {
    sectionKey: 'labels_warehouse',
    partialPayload: {
      companyName: erpState.companyName,
      activeFiscalYear: erpState.activeFiscalYear,
      fiscalYears: erpState.fiscalYears,
      cutoverConfig: erpState.cutoverConfig,
      salesOrders: erpState.salesOrders,
      remittances: erpState.remittances,
      tradeDocs: erpState.tradeDocs
    },
    counts
  };
};

export const buildSayanTreasuryPreviewData = ({
  bankTafsilRows = [],
  treasuryVoucherRows = [],
  dedicatedTrsRows = [],
  fyCode = 4,
  shamsiYear = '1405'
}) => {
  const banksMap = new Map();
  for (const r of bankTafsilRows || []) {
    const code = toEnDigits(safeTrim(r.Code));
    const title = safeTrim(r.Title);
    if (!code || !title || isGuidLike(title)) continue;
    const norm = normalizePersian(title);
    const accountType = norm.includes('صندوق') ? 'CASHBOX' : norm.includes('تنخواه') ? 'PETTY_CASH' : 'JARI';
    const key = `sayan:bnk:${code}`;
    banksMap.set(key, {
      id: `bnk_sayan_${code}`,
      code,
      bankName: title,
      branchName: '',
      accountNo: code,
      shebaNo: '',
      accountType,
      balanceRials: 0,
      tafziliCode: code,
      isActive: true,
      sayanOrigin: true,
      sayanSourceKey: key
    });
  }

  const treasuryDocsMap = new Map();
  const chequeBooksMap = new Map();

  for (const r of treasuryVoucherRows || []) {
    const vNo = toEnDigits(safeTrim(r.VoucherNo || r.ArchiveCode));
    const amt = Math.round(Math.max(safeNum(r.Debit, 0), safeNum(r.Credit, 0)));
    if (!vNo || amt <= 0) continue;
    const combinedDesc = `${safeTrim(r.HeaderDesc)} ${safeTrim(r.LineDesc)}`;
    const norm = normalizePersian(combinedDesc);
    const isCheque = norm.includes('چک') || norm.includes('صیاد');
    const isPayment = safeNum(r.Credit, 0) > 0 || norm.includes('پرداخت');
    const docType = isCheque
      ? isPayment ? 'PAYMENT_CHEQUE' : 'RECEIPT_CHEQUE'
      : isPayment ? 'PAYMENT_WIRE' : 'RECEIPT_CASH';

    const serialMatch = toEnDigits(combinedDesc).match(/(?:چک\s*(?:صیادی|به\s*شماره)?|شماره|صیادی|صیاد)\s*[:#]?\s*(\d{5,16})/);
    const trsKey = `sayan:trs:${fyCode}:${vNo}:${docType}`;
    if (!treasuryDocsMap.has(trsKey)) {
      treasuryDocsMap.set(trsKey, {
        id: `trs_sayan_${fyCode}_${vNo}_${docType}`,
        docNo: vNo,
        docType,
        dateJalali: gregorianToShamsiStr(r.DocDate) || `${shamsiYear}/01/01`,
        partyName: safeTrim(r.TafsilTitle) || 'طرف حساب خزانه',
        partyCode: toEnDigits(safeTrim(r.TafsilCode)),
        bankName: norm.includes('صندوق') ? 'صندوق' : 'حساب بانکی سایان',
        chequeSerial: serialMatch?.[1] || undefined,
        amountRials: amt,
        chequeStatus: isCheque ? (isPayment ? 'ISSUED' : 'IN_VAULT') : undefined,
        voucherNo: Number(vNo) || undefined,
        description: combinedDesc.slice(0, 200) || 'سند خزانه سایان',
        sayanOrigin: true,
        sayanSourceKey: trsKey
      });
    }
  }

  for (let i = 0; i < (dedicatedTrsRows || []).length; i++) {
    const row = dedicatedTrsRows[i];
    if (!row || typeof row !== 'object') continue;
    const vals = Object.values(row).map((v) => safeTrim(v)).filter(Boolean);
    const docNo = vals[0] || String(i + 1);
    const key = `sayan:trs_ded:${docNo}`;
    if (!treasuryDocsMap.has(key)) {
      treasuryDocsMap.set(key, {
        id: `trs_sayan_ded_${docNo}`,
        docNo,
        docType: 'RECEIPT_CASH',
        dateJalali: `${shamsiYear}/01/01`,
        partyName: vals[1] || 'خزانه سایان',
        partyCode: '',
        bankName: vals[2] || 'صندوق',
        amountRials: 0,
        description: vals.slice(0, 3).join(' · '),
        sayanOrigin: true,
        sayanSourceKey: key
      });
    }
  }

  const bankAccounts = Array.from(banksMap.values());
  const treasuryDocs = Array.from(treasuryDocsMap.values());
  const chequeBooks = Array.from(chequeBooksMap.values());

  return {
    bankAccounts,
    treasuryDocs,
    chequeBooks,
    stats: {
      bankAccountsCount: bankAccounts.length,
      treasuryDocsCount: treasuryDocs.length,
      chequeBooksCount: chequeBooks.length,
      chequesCount: treasuryDocs.filter((d) => d.docType.includes('CHEQUE')).length
    },
    sampleBanks: bankAccounts.slice(0, 60),
    sampleTreasuryDocs: treasuryDocs.slice(0, 80)
  };
};

export const applyStageTreasuryCommit = (erpState, previewResult, { confirmedBy = 'مدیر سیستم' } = {}) => {
  const manualBanks = (erpState.bankAccounts || []).filter((x) => x && !String(x.id || '').startsWith('bnk_sayan_') && !x.sayanOrigin);
  const manualCheques = (erpState.chequeBooks || []).filter((x) => x && !String(x.id || '').startsWith('chq_sayan_') && !x.sayanOrigin);
  const manualTrs = (erpState.treasuryDocs || []).filter((x) => x && !String(x.id || '').startsWith('trs_sayan_') && !x.sayanOrigin);

  const nextBanks = previewResult?.bankAccounts || [];
  const nextCheques = previewResult?.chequeBooks || [];
  const nextTrs = previewResult?.treasuryDocs || [];

  erpState.bankAccounts = [...manualBanks, ...nextBanks];
  erpState.chequeBooks = [...manualCheques, ...nextCheques];
  erpState.treasuryDocs = [...manualTrs, ...nextTrs];

  markStageConfirmed(erpState, 'treasury_cheques', {
    confirmedBy,
    counts: {
      bankAccounts: nextBanks.length,
      chequeBooks: nextCheques.length,
      treasuryDocs: nextTrs.length
    }
  });

  return {
    sectionKey: 'treasury',
    partialPayload: {
      companyName: erpState.companyName,
      activeFiscalYear: erpState.activeFiscalYear,
      fiscalYears: erpState.fiscalYears,
      cutoverConfig: erpState.cutoverConfig,
      bankAccounts: erpState.bankAccounts,
      chequeBooks: erpState.chequeBooks,
      treasuryDocs: erpState.treasuryDocs
    },
    counts: {
      bankAccounts: nextBanks.length,
      treasuryDocs: nextTrs.length,
      chequeBooks: nextCheques.length
    }
  };
};

export const buildSayanPayrollAssetsPreviewData = ({
  personRows = [],
  salaryVoucherRows = [],
  assetTafsilRows = [],
  fyCode = 4,
  shamsiYear = '1405'
}) => {
  const empMap = new Map();
  for (const r of personRows || []) {
    const code = toEnDigits(safeTrim(r.Code));
    const fullName = `${safeTrim(r.FirstName)} ${safeTrim(r.LastName)}`.trim() || safeTrim(r.OrgName);
    if (!code || !fullName || isGuidLike(fullName)) continue;
    const norm = normalizePersian(fullName + ' ' + code);
    const isEmployeeHint = code.startsWith('15') || norm.includes('پرسنل') || norm.includes('کارمند') || norm.includes('آقای') || norm.includes('خانم');
    if (!isEmployeeHint && empMap.size >= 80) continue;
    const key = `sayan:emp:${code}`;
    empMap.set(key, {
      id: `emp_sayan_${code}`,
      personnelCode: code,
      fullName,
      nationalId: toEnDigits(safeTrim(r.NationalId)),
      department: 'کارخانه / اداری (سایان)',
      jobTitle: 'پرسنل',
      baseSalaryRials: 0,
      housingAllowanceRials: 0,
      childAllowanceRials: 0,
      bankSheba: '',
      sayanOrigin: true,
      sayanSourceKey: key
    });
  }

  const slipsMap = new Map();
  for (const r of salaryVoucherRows || []) {
    const vNo = toEnDigits(safeTrim(r.VoucherNo));
    const dateJalali = gregorianToShamsiStr(r.DocDate) || `${shamsiYear}/01/01`;
    const ym = dateJalali.slice(0, 7) || `${shamsiYear}/01`;
    const empCode = toEnDigits(safeTrim(r.TafsilCode)) || vNo;
    const empName = safeTrim(r.TafsilTitle) || 'فیش حقوق جمعی سایان';
    const amt = Math.round(Math.max(safeNum(r.Debit, 0), safeNum(r.Credit, 0)));
    if (!vNo || amt <= 0) continue;
    const slpKey = `sayan:slp:${fyCode}:${vNo}:${empCode}`;
    if (!slipsMap.has(slpKey)) {
      slipsMap.set(slpKey, {
        id: `slp_sayan_${fyCode}_${vNo}_${empCode}`,
        yearMonth: ym,
        employeeId: `emp_sayan_${empCode}`,
        employeeName: empName,
        personnelCode: empCode,
        workedDays: 30,
        overtimeHours: 0,
        grossPayRials: amt,
        insuranceEmployeeRials: 0,
        insuranceEmployerRials: 0,
        taxRials: 0,
        netPayableRials: amt,
        voucherNo: Number(vNo) || undefined,
        sayanOrigin: true,
        sayanSourceKey: slpKey
      });
    }
  }

  const assetsMap = new Map();
  for (const r of assetTafsilRows || []) {
    const code = toEnDigits(safeTrim(r.Code));
    const title = safeTrim(r.Title);
    if (!code || !title || isGuidLike(title)) continue;
    const norm = normalizePersian(title);
    let category = 'EQUIPMENT';
    if (norm.includes('ماشین') || norm.includes('دستگاه')) category = 'MACHINERY';
    else if (norm.includes('ساختمان') || norm.includes('زمین') || norm.includes('سوله')) category = 'BUILDING';
    else if (norm.includes('خودرو') || norm.includes('وانت') || norm.includes('لیفتراک')) category = 'VEHICLE';
    const cost = Math.round(safeNum(r.TotalCost, 0));
    const key = `sayan:ast:${code}`;
    assetsMap.set(key, {
      id: `ast_sayan_${code}`,
      assetCode: code,
      title,
      category,
      purchaseDateJalali: `${shamsiYear}/01/01`,
      costRials: cost,
      salvageValueRials: 0,
      depreciationMethod: 'STRAIGHT_LINE',
      annualRatePercent: 10,
      accumulatedDepRials: 0,
      bookValueRials: cost,
      location: 'کارخانه',
      sayanOrigin: true,
      sayanSourceKey: key
    });
  }

  const employees = Array.from(empMap.values());
  const payrollSlips = Array.from(slipsMap.values());
  const fixedAssets = Array.from(assetsMap.values());

  return {
    employees,
    payrollSlips,
    fixedAssets,
    stats: {
      employeesCount: employees.length,
      payrollSlipsCount: payrollSlips.length,
      fixedAssetsCount: fixedAssets.length
    },
    sampleEmployees: employees.slice(0, 60),
    sampleFixedAssets: fixedAssets.slice(0, 60)
  };
};

export const applyStagePayrollAssetsCommit = (erpState, previewResult, { confirmedBy = 'مدیر سیستم' } = {}) => {
  const manualEmp = (erpState.employees || []).filter((x) => x && !String(x.id || '').startsWith('emp_sayan_') && !x.sayanOrigin);
  const manualSlp = (erpState.payrollSlips || []).filter((x) => x && !String(x.id || '').startsWith('slp_sayan_') && !x.sayanOrigin);
  const manualAst = (erpState.fixedAssets || []).filter((x) => x && !String(x.id || '').startsWith('ast_sayan_') && !x.sayanOrigin);

  const nextEmp = previewResult?.employees || [];
  const nextSlp = previewResult?.payrollSlips || [];
  const nextAst = previewResult?.fixedAssets || [];

  erpState.employees = [...manualEmp, ...nextEmp];
  erpState.payrollSlips = [...manualSlp, ...nextSlp];
  erpState.fixedAssets = [...manualAst, ...nextAst];

  markStageConfirmed(erpState, 'payroll_fixed_assets', {
    confirmedBy,
    counts: {
      employees: nextEmp.length,
      payrollSlips: nextSlp.length,
      fixedAssets: nextAst.length
    }
  });

  return {
    sectionKey: 'payroll_assets',
    partialPayload: {
      companyName: erpState.companyName,
      activeFiscalYear: erpState.activeFiscalYear,
      fiscalYears: erpState.fiscalYears,
      cutoverConfig: erpState.cutoverConfig,
      employees: erpState.employees,
      payrollSlips: erpState.payrollSlips,
      fixedAssets: erpState.fixedAssets
    },
    counts: {
      employees: nextEmp.length,
      payrollSlips: nextSlp.length,
      fixedAssets: nextAst.length
    }
  };
};

