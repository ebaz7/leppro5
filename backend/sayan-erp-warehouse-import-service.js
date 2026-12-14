import { getDb } from './db-manager.js';
import { querySayanDirect } from './sayan-parts-service.js';
import {
  getFyCodeForGregorianDate,
  getTodayTehranGregorian,
  gregorianToShamsiStr,
  isPackagingAuxiliaryItem,
  isPartsWarehouse
} from './sayan-goods-turnover-service.js';
import {
  sanitizeErpStateCollections,
  isGuidLike,
  isValidSayanItemCode,
  isValidSayanItemName
} from './erp-state-sanitizer.js';

/**
 * Sayan Reports -> Delkam Industrial Accounting ERP Direct Warehouse & Stock Importer
 *
 * Strictly READ-ONLY consumer of the exact proven SQL queries used in Sayan Reports
 * (`sayan-goods-turnover-service.js` & `server.js` warehouse inventory).
 * Never modifies Sayan Reports endpoints, caches, or UI.
 *
 * Guarantees 1-to-1 parity between Sayan Reports and Delkam Industrial ERP:
 * - Same active warehouses from STR_TBL_001 (11 کارخانه, 12 تولید, 13 ضایعات, 14/18 قطعات, 15 تهران, 16 تک, 17 تلاش, ...)
 * - Same active fiscal year stock formula (SubSystem=1, excluding ops 19 & 82, Opening 10/81 + s06.Field_010)
 * - Same exact item names (STR_TBL_004 -> IND_TBL_022 -> GNR_TBL_003 -> IND_TBL_021/002)
 * - Same 2-level commodity groups & units (GNR_TBL_003 + GNR_TBL_002 + Lepan standard groups)
 * - Exact signed per-warehouse stockByWarehouse & total stockQty (zero clamping of negative balances!)
 * - Active-year reference codes / barcodes (STR_TBL_011.Field_028 / Field_011 + STR_TBL_009 params 239/304/314)
 */

const MAJOR_CATEGORY_NAMES = {
  '01': 'مواد اولیه',
  '02': 'مواد کمکی و بسته‌بندی',
  '03': 'قطعات و ماشین‌آلات',
  '04': 'محصولات',
  '05': 'ضایعات',
  '06': 'عمرانی'
};

const STANDARD_GROUP_NAMES = {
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
  '0310': 'قطعات و ملزومات کارخانه',
  '0401': 'اسپاندکس (کاور)',
  '0402': 'کش',
  '0403': 'اسپاندکس جوشی (ساپورت)',
  '0405': 'پلی‌استر شوایتر',
  '0407': 'نایلون تولیدی',
  '0408': 'نخ ملت',
  '0409': 'الیاف',
  '0410': 'FDY',
  '0501': 'ضایعات POY',
  '0502': 'ضایعات تولید'
};

const PARTS_SUBGROUP_NAMES = {
  '031001': 'کاورینگ',
  '031002': 'برق و الکتریکال',
  '031003': 'استرج',
  '031004': 'تسمه و پولی',
  '031005': 'لوازم لوله‌کشی و تاسیسات',
  '031006': 'خط تولید POY',
  '031007': 'بسته‌بندی و ملزومات',
  '031008': 'قطعات شوایتر جدید',
  '031009': 'بلبرینگ و یاتاقان',
  '031010': 'کمپرسور و پنوماتیک',
  '031011': 'پولی و اتصالات دنده‌ای',
  '031012': 'قطعات لیفتراک و خودرویی',
  '031013': 'الکتروموتور، دینام و پمپ',
  '031014': 'چسب و عایق',
  '031015': 'ابزارآلات کارگاهی',
  '031016': 'تجهیزات ایمنی و HSE',
  '031017': 'حراست و انتظامات',
  '031018': 'ملزومات رفاهی و عمومی',
  '031019': 'لوازم اداری و مصرفی',
  '031020': 'فرم‌ها و اوراق',
  '031021': 'سوخت و مواد شیمیایی',
  '031022': 'وسایل رفاهی',
  '031023': 'قطعات کرکره برقی',
  '031024': 'قطعات درب و قفل',
  '031025': 'ملزومات سالن تولید',
  '031026': 'تاسیسات عمرانی و ساختمانی',
  '031027': 'خدمات و نظافت',
  '031028': 'کپسول و آتش‌نشانی',
  '031030': 'دوربین و قطعات شبکه',
  '031031': 'قطعات دیزل ژنراتور',
  '031032': 'لوازم و قطعات هوا برش',
  '031034': 'انبار قطعات و ملزومات کارخانه'
};

const WAREHOUSE_GROUP_DEFS = {
  FINISHED_YARN: { id: 'whg_sayan_finished', code: 'WHG-FIN', name: 'انبارهای کارخانه، محصول و فروش' },
  PRODUCTION_FLOOR: { id: 'whg_sayan_prod', code: 'WHG-PRD', name: 'انبارهای تولید و پای خط' },
  RAW_MATERIAL: { id: 'whg_sayan_raw', code: 'WHG-RAW', name: 'انبارهای مواد اولیه' },
  WASTE: { id: 'whg_sayan_waste', code: 'WHG-WST', name: 'انبارهای ضایعات' },
  PACKAGING: { id: 'whg_sayan_pkg', code: 'WHG-PKG', name: 'انبارهای ملزومات، قطعات و بسته‌بندی' },
  GENERAL: { id: 'whg_sayan_general', code: 'WHG-GEN', name: 'سایر انبارها' }
};

const toEnDigits = (s) =>
  String(s || '')
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));

const normalizePersian = (s) =>
  toEnDigits(String(s || ''))
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/\u200C/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

const round3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;

const inferWarehouseType = (code, name = '') => {
  const c = toEnDigits(String(code || '')).trim();
  const norm = normalizePersian(name);
  if (isPartsWarehouse(c, name) || norm.includes('کارتن') || norm.includes('دوک') || norm.includes('بسته')) {
    return 'PACKAGING';
  }
  if (c === '12' || norm.includes('تولید') || norm.includes('سالن') || norm.includes('پای خط')) {
    return 'PRODUCTION_FLOOR';
  }
  if (c === '13' || norm.includes('ضایعات')) {
    return 'WASTE';
  }
  if (norm.includes('مواد اولیه') || norm.includes('مواد')) {
    return 'RAW_MATERIAL';
  }
  return 'FINISHED_YARN';
};

const inferItemCategory = (itemCode = '', majorTitleSql = '') => {
  const c = toEnDigits(String(itemCode || '')).trim();
  if (c.startsWith('01')) return 'RAW_MATERIAL';
  if (c.startsWith('04')) return 'FINISHED_YARN';
  if (c.startsWith('05')) return 'WASTE';
  if (c.startsWith('02') || c.startsWith('03') || isPackagingAuxiliaryItem(c, c.slice(0, 4), majorTitleSql)) {
    return 'PACKAGING';
  }
  return 'FINISHED_YARN';
};

const inferItemUnit = (itemCode = '', groupCode = '', sqlUnit = '', itemName = '') => {
  const cleanSql = String(sqlUnit || '').trim();
  if (cleanSql) return cleanSql;
  if (itemCode.startsWith('03')) {
    if (/کیلو|گرم|وزن/i.test(itemName)) return 'کیلوگرم';
    if (/متر|طاقه/i.test(itemName)) return 'متر';
    if (/لیتر|گالن/i.test(itemName)) return 'لیتر';
    return 'عدد';
  }
  if (groupCode === '0203' || groupCode === '0209') return 'لیتر';
  if (groupCode === '0204' || groupCode === '0206' || groupCode === '0207') return 'کیلوگرم';
  if (isPackagingAuxiliaryItem(itemCode, groupCode)) return 'عدد';
  return 'کیلوگرم';
};

const resolveFiscalYearCode = (db, requestedFy = null) => {
  const parsedReq = parseInt(toEnDigits(String(requestedFy || '')).trim(), 10);
  if (Number.isInteger(parsedReq) && parsedReq >= 1 && parsedReq <= 30) {
    return parsedReq;
  }
  const fromSettings = parseInt(toEnDigits(String(db?.settings?.sayanActivePeriodCode || '')).trim(), 10);
  if (Number.isInteger(fromSettings) && fromSettings >= 1 && fromSettings <= 30) {
    return fromSettings;
  }
  return getFyCodeForGregorianDate(getTodayTehranGregorian());
};

/**
 * Pure deterministic mapper: applies exact Sayan Reports SQL result rows onto `erpState`.
 * Exported for direct unit testing & verification of 1-to-1 stock parity.
 */
export const applySayanReportsRowsToErpState = ({
  erpState,
  warehouseRows = [],
  turnoverRows = [],
  barcodeRows = [],
  fallbackNameMap = {},
  fyCode = 4
}) => {
  if (!erpState || typeof erpState !== 'object') {
    throw new Error('erpState نامعتبر است.');
  }

  erpState.warehouseGroups = Array.isArray(erpState.warehouseGroups) ? erpState.warehouseGroups : [];
  erpState.warehouses = Array.isArray(erpState.warehouses) ? erpState.warehouses : [];
  erpState.commodityGroups = Array.isArray(erpState.commodityGroups) ? erpState.commodityGroups : [];
  erpState.items = Array.isArray(erpState.items) ? erpState.items : [];
  erpState.cartonLabels = Array.isArray(erpState.cartonLabels) ? erpState.cartonLabels : [];

  // 1. Build authoritative warehouses & warehouseGroups from STR_TBL_001 + turnover rows
  const whByCode = new Map();
  const whGroupById = new Map();

  const ensureWhGroup = (whType) => {
    const def = WAREHOUSE_GROUP_DEFS[whType] || WAREHOUSE_GROUP_DEFS.GENERAL;
    if (!whGroupById.has(def.id)) {
      whGroupById.set(def.id, {
        id: def.id,
        code: def.code,
        name: def.name,
        parentId: null,
        isActive: true,
        description: 'گروه‌بندی انبارهای رسمی سایان (STR_TBL_001)'
      });
    }
    return def.id;
  };

  const upsertWhCode = (rawCode, rawName) => {
    const code = toEnDigits(String(rawCode || '')).trim();
    if (!code || !/^[A-Za-z0-9_-]{1,16}$/.test(code) || isGuidLike(code)) return null;
    const cleanName = String(rawName || '').trim();
    const effectiveName = cleanName && !isGuidLike(cleanName) ? cleanName : `انبار ${code}`;
    const existing = whByCode.get(code);
    if (existing) {
      if (cleanName && existing.name === `انبار ${code}`) existing.name = effectiveName;
      return existing;
    }
    const whType = inferWarehouseType(code, effectiveName);
    const wgId = ensureWhGroup(whType);
    const rec = {
      id: `wh_sayan_${code}`,
      code,
      name: effectiveName,
      type: whType,
      warehouseGroupId: wgId,
      location: 'کارخانه (سایان)',
      managerName: 'انباردار',
      assignedGroupIds: [],
      assignedItemIds: [],
      sayanOrigin: true
    };
    whByCode.set(code, rec);
    return rec;
  };

  for (const w of warehouseRows || []) {
    upsertWhCode(w.WarehouseCode ?? w.code ?? w.Field_003, w.WarehouseName ?? w.name ?? w.Field_004);
  }
  for (const r of turnoverRows || []) {
    upsertWhCode(r.WarehouseCode ?? r.warehouseCode, r.WarehouseName ?? r.warehouseName);
  }

  // Merge warehouseGroups without duplicating & preserving manual user warehouse groups
  const existingWhGroupsById = new Map(erpState.warehouseGroups.map((g) => [String(g.id || ''), g]));
  for (const wg of whGroupById.values()) {
    const prev = existingWhGroupsById.get(wg.id);
    if (prev) {
      Object.assign(prev, wg, { name: prev.name || wg.name });
    } else {
      erpState.warehouseGroups.push(wg);
      existingWhGroupsById.set(wg.id, wg);
    }
  }

  // 2. Build latest barcode/referenceCode lookup per itemCode from active-year STR_TBL_011/STR_TBL_009
  const latestBarcodeByItemCode = new Map();
  for (const b of barcodeRows || []) {
    const itemCode = toEnDigits(String(b.ItemCode || b.itemCode || '')).trim();
    const rawBc = String(b.Barcode || b.barcode || '').trim();
    if (!itemCode || !rawBc || rawBc.length < 3 || /^0+$/.test(rawBc) || isGuidLike(rawBc)) continue;
    if (!latestBarcodeByItemCode.has(itemCode)) {
      latestBarcodeByItemCode.set(itemCode, rawBc);
    }
  }

  // 3. Aggregate exact per-item & per-warehouse data from Sayan Reports Turnover rows
  const commGroupById = new Map();
  const ensureCommodityGroup = (code, name, parentCode = null) => {
    const cleanCode = toEnDigits(String(code || '')).trim();
    if (!cleanCode || isGuidLike(cleanCode)) return null;
    const id = `grp_sayan_${cleanCode}`;
    if (!commGroupById.has(id)) {
      commGroupById.set(id, {
        id,
        code: cleanCode,
        name: String(name || `گروه ${cleanCode}`).trim(),
        parentId: parentCode ? `grp_sayan_${parentCode}` : null,
        isActive: true,
        description: 'گروه کالایی همگام‌سازی‌شده از گزارشات سایان'
      });
    }
    return commGroupById.get(id);
  };

  const itemAggByCode = new Map();
  const whAssignedGroups = new Map(); // whCode -> Set<groupId>
  const whAssignedItems = new Map();  // whCode -> Set<itemId>

  for (const r of turnoverRows || []) {
    const whCode = toEnDigits(String(r.WarehouseCode ?? r.warehouseCode ?? '')).trim();
    const itemCode = toEnDigits(String(r.ItemCode ?? r.itemCode ?? '')).trim();
    if (!whCode || !isValidSayanItemCode(itemCode)) continue;

    const whRec = upsertWhCode(whCode, r.WarehouseName ?? r.warehouseName);
    const whId = whRec?.id || `wh_sayan_${whCode}`;

    const rawNameSql = String(r.ItemName ?? r.itemName ?? '').trim();
    const fb = fallbackNameMap?.[itemCode] || {};
    const resolvedName = isValidSayanItemName(rawNameSql, itemCode)
      ? rawNameSql
      : (isValidSayanItemName(fb.name, itemCode) ? String(fb.name).trim() : itemCode);

    const majorCode = itemCode.slice(0, 2);
    const groupCode4 = itemCode.slice(0, 4);
    const groupCode6 = itemCode.startsWith('0310') && itemCode.length >= 6 ? itemCode.slice(0, 6) : '';
    const majorTitleSql = String(r.MajorGroupTitleSql ?? r.majorCategoryName ?? '').trim();
    const subGroupTitleSql = String(r.SubGroupTitleSql ?? r.groupName ?? '').trim();

    const majorName = MAJOR_CATEGORY_NAMES[majorCode] || majorTitleSql || `گروه ${majorCode}`;
    const majorGrp = ensureCommodityGroup(majorCode, majorName, null);

    let leafGroup = majorGrp;
    if (groupCode6 && PARTS_SUBGROUP_NAMES[groupCode6]) {
      ensureCommodityGroup('0310', STANDARD_GROUP_NAMES['0310'], '03');
      leafGroup = ensureCommodityGroup(groupCode6, PARTS_SUBGROUP_NAMES[groupCode6], '0310');
    } else if (groupCode4 && groupCode4.length === 4) {
      const subName =
        STANDARD_GROUP_NAMES[groupCode4] ||
        subGroupTitleSql ||
        (fb.group && !isGuidLike(fb.group) ? String(fb.group).trim() : '') ||
        `گروه ${groupCode4}`;
      leafGroup = ensureCommodityGroup(groupCode4, subName, majorCode);
    }

    const openingQty = round3(r.OpeningQty ?? r.openingQty);
    const inflowQty = round3(r.InflowQty ?? r.inflowQty);
    const outflowQty = round3(r.OutflowQty ?? r.outflowQty);
    const stockQty = round3(r.StockQty ?? r.stockQty);
    const docsCount = Number(r.DocsCount ?? r.docsCount ?? 0);
    const lastPrice = Number(r.LastUnitPrice ?? r.lastUnitPrice ?? 0) || 0;
    const lastMoveShamsi = r.lastMoveShamsi || gregorianToShamsiStr(r.LastMoveDate ?? r.lastMoveDate);
    const unitName = inferItemUnit(itemCode, groupCode4, r.UnitName ?? r.unitName, resolvedName);
    const category = inferItemCategory(itemCode, majorTitleSql);

    let agg = itemAggByCode.get(itemCode);
    if (!agg) {
      agg = {
        id: `itm_sayan_${itemCode}`,
        code: itemCode,
        name: resolvedName,
        category,
        groupId: leafGroup?.id || null,
        groupName: leafGroup?.name || majorName,
        unit: unitName,
        stockQty: 0,
        stockByWarehouse: {},
        openingQty: 0,
        inflowQty: 0,
        outflowQty: 0,
        docsCount: 0,
        lastMoveShamsi: '-',
        byWarehouseTurnover: {},
        lastPrice: 0,
        primaryWhId: whId,
        primaryWhAbsWeight: -1,
        barcode: latestBarcodeByItemCode.get(itemCode) || ''
      };
      itemAggByCode.set(itemCode, agg);
    }

    if (agg.name === itemCode && resolvedName !== itemCode) {
      agg.name = resolvedName;
    }
    agg.stockByWarehouse[whId] = stockQty;
    agg.stockQty = round3(agg.stockQty + stockQty);
    agg.openingQty = round3(agg.openingQty + openingQty);
    agg.inflowQty = round3(agg.inflowQty + inflowQty);
    agg.outflowQty = round3(agg.outflowQty + outflowQty);
    agg.docsCount += docsCount;
    if (lastMoveShamsi && lastMoveShamsi !== '-' && (agg.lastMoveShamsi === '-' || lastMoveShamsi > agg.lastMoveShamsi)) {
      agg.lastMoveShamsi = lastMoveShamsi;
    }
    if (lastPrice > 0 && agg.lastPrice === 0) agg.lastPrice = lastPrice;
    agg.byWarehouseTurnover[whId] = {
      warehouseCode: whCode,
      warehouseName: whRec?.name || `انبار ${whCode}`,
      openingQty,
      inflowQty,
      outflowQty,
      stockQty,
      docsCount,
      lastMoveShamsi
    };

    const score = stockQty > 0 ? stockQty + 1000000 : Math.abs(stockQty) + Math.abs(inflowQty) + Math.abs(outflowQty);
    if (score > agg.primaryWhAbsWeight) {
      agg.primaryWhAbsWeight = score;
      agg.primaryWhId = whId;
    }

    if (!whAssignedGroups.has(whCode)) whAssignedGroups.set(whCode, new Set());
    if (!whAssignedItems.has(whCode)) whAssignedItems.set(whCode, new Set());
    if (leafGroup?.id) whAssignedGroups.get(whCode).add(leafGroup.id);
    whAssignedItems.get(whCode).add(agg.id);
  }

  // Merge commodityGroups preserving manual user groups
  const existingCommGroupsById = new Map(erpState.commodityGroups.map((g) => [String(g.id || ''), g]));
  const existingCommGroupsByCode = new Map(erpState.commodityGroups.map((g) => [String(g.code || '').trim(), g]));
  for (const grp of commGroupById.values()) {
    const prev = existingCommGroupsById.get(grp.id) || existingCommGroupsByCode.get(grp.code);
    if (prev) {
      prev.name = grp.name;
      prev.parentId = grp.parentId;
      prev.isActive = true;
    } else {
      erpState.commodityGroups.push(grp);
      existingCommGroupsById.set(grp.id, grp);
      existingCommGroupsByCode.set(grp.code, grp);
    }
  }

  // Merge warehouses preserving manual user warehouses & custom fields (e.g. minStockKg, managerName)
  const existingWhById = new Map(erpState.warehouses.map((w) => [String(w.id || ''), w]));
  const existingWhByCode = new Map(erpState.warehouses.map((w) => [toEnDigits(String(w.code || '')).trim(), w]));
  const whIdRemap = new Map(); // canonical wh_sayan_X -> actual existing wh.id if different

  for (const wh of whByCode.values()) {
    const assignedGroups = Array.from(whAssignedGroups.get(wh.code) || []);
    const assignedItems = Array.from(whAssignedItems.get(wh.code) || []);
    const prev = existingWhById.get(wh.id) || existingWhByCode.get(wh.code);
    if (prev) {
      whIdRemap.set(wh.id, prev.id);
      prev.code = wh.code;
      prev.name = wh.name;
      prev.type = prev.type || wh.type;
      prev.warehouseGroupId = prev.warehouseGroupId || wh.warehouseGroupId;
      prev.assignedGroupIds = Array.from(new Set([...(prev.assignedGroupIds || []), ...assignedGroups]));
      prev.assignedItemIds = Array.from(new Set([...(prev.assignedItemIds || []), ...assignedItems]));
      prev.sayanOrigin = true;
    } else {
      wh.assignedGroupIds = assignedGroups;
      wh.assignedItemIds = assignedItems;
      erpState.warehouses.push(wh);
      existingWhById.set(wh.id, wh);
      existingWhByCode.set(wh.code, wh);
      whIdRemap.set(wh.id, wh.id);
    }
  }

  const remapWhKey = (whId) => whIdRemap.get(whId) || whId;

  // 4. Merge authoritative items & exact per-warehouse stock balances into erpState.items
  const existingItemsByCode = new Map(erpState.items.map((it) => [toEnDigits(String(it.code || '')).trim(), it]));
  const seenSayanItemCodes = new Set();
  let addedItems = 0;
  let updatedItems = 0;

  for (const agg of itemAggByCode.values()) {
    seenSayanItemCodes.add(agg.code);
    const remappedStockByWh = {};
    for (const [wid, qty] of Object.entries(agg.stockByWarehouse)) {
      remappedStockByWh[remapWhKey(wid)] = qty;
    }
    const remappedTurnoverByWh = {};
    for (const [wid, tRec] of Object.entries(agg.byWarehouseTurnover)) {
      remappedTurnoverByWh[remapWhKey(wid)] = tRec;
    }
    const primaryWhId = remapWhKey(agg.primaryWhId);

    const sayanTurnover = {
      fiscalYear: fyCode,
      openingQty: agg.openingQty,
      inflowQty: agg.inflowQty,
      outflowQty: agg.outflowQty,
      stockQty: agg.stockQty,
      docsCount: agg.docsCount,
      lastMoveShamsi: agg.lastMoveShamsi,
      byWarehouse: remappedTurnoverByWh
    };

    const existing = existingItemsByCode.get(agg.code);
    if (existing) {
      existing.name = agg.name;
      existing.category = agg.category;
      existing.groupId = agg.groupId;
      existing.groupName = agg.groupName;
      existing.unit = agg.unit;
      existing.warehouseId = primaryWhId;
      existing.stockQty = agg.stockQty;
      existing.stockByWarehouse = remappedStockByWh;
      existing.sayanOrigin = true;
      existing.sayanStockAuthoritative = true;
      existing.sayanFiscalYear = fyCode;
      existing.sayanTurnover = sayanTurnover;
      if (agg.barcode) {
        existing.referenceCode = existing.referenceCode || agg.barcode;
        existing.barcode = existing.barcode || agg.barcode;
      }
      if (agg.lastPrice > 0 && (!existing.unitCost || existing.unitCost === 0)) {
        existing.unitCost = Math.round(agg.lastPrice);
        existing.salesPrice = existing.salesPrice || Math.round(agg.lastPrice * 1.15);
      }
      existing.isActive = true;
      updatedItems++;
    } else {
      const newItem = {
        id: agg.id,
        code: agg.code,
        name: agg.name,
        category: agg.category,
        groupId: agg.groupId,
        groupName: agg.groupName,
        unit: agg.unit,
        warehouseId: primaryWhId,
        stockQty: agg.stockQty,
        stockByWarehouse: remappedStockByWh,
        referenceCode: agg.barcode || undefined,
        barcode: agg.barcode || undefined,
        unitCost: Math.round(agg.lastPrice || 0),
        salesPrice: Math.round((agg.lastPrice || 0) * 1.15),
        yarnCount: agg.code,
        colorName: 'سایان',
        grade: 'A',
        coneWeightGrams: 110,
        cartonWeightGrams: 1450,
        defaultConesPerCarton: 6,
        isActive: true,
        sayanOrigin: true,
        sayanStockAuthoritative: true,
        sayanFiscalYear: fyCode,
        sayanTurnover
      };
      erpState.items.push(newItem);
      existingItemsByCode.set(agg.code, newItem);
      addedItems++;
    }
  }

  // Zero out previously imported Sayan items that had NO activity/stock in this active fiscal year
  // (prevents old multi-year inflated stock balances from persisting alongside exact Sayan Reports data!)
  for (const it of erpState.items) {
    const code = toEnDigits(String(it?.code || '')).trim();
    const isSayanItem = String(it?.id || '').startsWith('itm_sayan_') || it?.sayanOrigin === true;
    if (isSayanItem && !seenSayanItemCodes.has(code)) {
      it.stockQty = 0;
      it.stockByWarehouse = {};
      it.sayanStockAuthoritative = true;
      it.sayanFiscalYear = fyCode;
    }
  }

  // 5. Prune polluted STR_TBL_008 warehouseGroups, GUID rows & unused template seed data (preserving 100% of manual Delkam records)
  sanitizeErpStateCollections(erpState, {
    hasRealSayanWarehouses: whByCode.size > 0,
    hasRealSayanItems: itemAggByCode.size > 0,
    pruneTemplateSeeds: true
  });

  erpState.cutoverConfig = erpState.cutoverConfig || {};
  erpState.cutoverConfig.lastSayanWarehouseStockSyncAt = new Date().toISOString();
  erpState.cutoverConfig.lastSayanWarehouseStockFy = fyCode;
  erpState.cutoverConfig.lastSayanWarehouseStockCount = itemAggByCode.size;

  const totalNetStock = round3(Array.from(itemAggByCode.values()).reduce((s, it) => s + it.stockQty, 0));
  const positiveCount = Array.from(itemAggByCode.values()).filter((it) => it.stockQty > 0.0001).length;
  const negativeCount = Array.from(itemAggByCode.values()).filter((it) => it.stockQty < -0.0001).length;

  return {
    fiscalYear: fyCode,
    warehousesSynced: whByCode.size,
    commodityGroupsSynced: commGroupById.size,
    itemsSynced: itemAggByCode.size,
    itemsAdded: addedItems,
    itemsUpdated: updatedItems,
    barcodesMapped: latestBarcodeByItemCode.size,
    positiveItemsCount: positiveCount,
    negativeItemsCount: negativeCount,
    totalNetStock
  };
};

/**
 * Live SQL Importer: executes the EXACT proven Sayan Reports warehouse & active goods turnover SQL queries
 * (including ALL active warehouses from STR_TBL_001) and imports them directly into the target company's `erpState`.
 */
export const importSayanReportsWarehousesAndStockIntoErp = async ({
  db: dbArg = null,
  erpState,
  fiscalYear = null,
  includePartsWarehouses = true,
  includeBarcodes = true
}) => {
  const db = dbArg || getDb();
  const fyCode = resolveFiscalYearCode(db, fiscalYear);
  const todayGreg = getTodayTehranGregorian();
  const safeDateToSql = `${todayGreg}T23:59:59.000`;

  // 1. Exact active warehouses query (same as Sayan Reports STR_TBL_001)
  const warehousesSql = `
    SELECT
      RTRIM(LTRIM(CAST(Field_003 AS NVARCHAR(32)))) AS WarehouseCode,
      RTRIM(LTRIM(CAST(Field_004 AS NVARCHAR(200)))) AS WarehouseName,
      ISNULL(Field_006, 1) AS IsActive
    FROM STR_TBL_001 WITH (NOLOCK)
    WHERE (Field_006 = 1 OR Field_006 IS NULL)
    ORDER BY Field_003
  `;

  // 2. Exact Sayan Reports active goods turnover SQL per (WarehouseCode, ItemCode) for active fiscal year
  const excludePartsSql = includePartsWarehouses
    ? ''
    : `AND RTRIM(LTRIM(CAST(t10.Field_011 AS NVARCHAR(32)))) NOT IN ('14', '18') AND RTRIM(LTRIM(t11.Field_005)) NOT LIKE '03%'`;

  const turnoverSql = `
    WITH TurnoverBase AS (
      SELECT
        RTRIM(LTRIM(CAST(t10.Field_011 AS NVARCHAR(32)))) AS WarehouseCode,
        RTRIM(LTRIM(CAST(t11.Field_005 AS NVARCHAR(64)))) AS ItemCode,
        SUM(CASE
          WHEN RTRIM(LTRIM(t10.Field_009)) IN ('10', '81') THEN ISNULL(t11.Field_006, 0)
          ELSE 0
        END) AS OpeningQty,
        SUM(CASE
          WHEN RTRIM(LTRIM(t10.Field_009)) NOT IN ('10', '81')
               AND s06.Field_010 = 1
          THEN ISNULL(t11.Field_006, 0)
          ELSE 0
        END) AS InflowQty,
        SUM(CASE
          WHEN RTRIM(LTRIM(t10.Field_009)) NOT IN ('10', '81')
               AND s06.Field_010 = -1
          THEN ISNULL(t11.Field_006, 0)
          ELSE 0
        END) AS OutflowQty,
        SUM(CASE
          WHEN RTRIM(LTRIM(t10.Field_009)) IN ('10', '81') THEN ISNULL(t11.Field_006, 0)
          WHEN s06.Field_010 = 1 THEN ISNULL(t11.Field_006, 0)
          WHEN s06.Field_010 = -1 THEN -ISNULL(t11.Field_006, 0)
          ELSE 0
        END) AS StockQty,
        MAX(CASE WHEN ISNULL(t11.Field_009, 0) > 0 THEN t11.Field_009 ELSE ISNULL(t11.Field_007, 0) END) AS LastUnitPrice,
        COUNT(DISTINCT t10.Field_005) AS DocsCount,
        MAX(t10.Field_008) AS LastMoveDate
      FROM STR_TBL_011 t11 WITH (NOLOCK)
      INNER JOIN STR_TBL_010 t10 WITH (NOLOCK)
        ON t11.Field_004 = t10.Field_005
        AND t11.Field_003 = t10.Field_004
        AND t11.Field_012 = t10.Field_018
      INNER JOIN STR_TBL_006 s06 WITH (NOLOCK)
        ON RTRIM(LTRIM(t10.Field_009)) = RTRIM(LTRIM(s06.Field_003))
      WHERE t11.Field_003 = ${fyCode}
        AND t10.Field_004 = ${fyCode}
        AND t10.Field_018 = 1
        AND t11.Field_012 = 1
        AND RTRIM(LTRIM(t10.Field_009)) NOT IN ('19', '82')
        AND t10.Field_008 <= '${safeDateToSql}'
        ${excludePartsSql}
      GROUP BY
        RTRIM(LTRIM(CAST(t10.Field_011 AS NVARCHAR(32)))),
        RTRIM(LTRIM(CAST(t11.Field_005 AS NVARCHAR(64))))
      HAVING
        ABS(SUM(CASE WHEN RTRIM(LTRIM(t10.Field_009)) IN ('10', '81') THEN ISNULL(t11.Field_006, 0) ELSE 0 END)) > 0.0001
        OR ABS(SUM(CASE WHEN RTRIM(LTRIM(t10.Field_009)) NOT IN ('10', '81') AND s06.Field_010 = 1 THEN ISNULL(t11.Field_006, 0) ELSE 0 END)) > 0.0001
        OR ABS(SUM(CASE WHEN RTRIM(LTRIM(t10.Field_009)) NOT IN ('10', '81') AND s06.Field_010 = -1 THEN ISNULL(t11.Field_006, 0) ELSE 0 END)) > 0.0001
        OR ABS(SUM(CASE
          WHEN RTRIM(LTRIM(t10.Field_009)) IN ('10', '81') THEN ISNULL(t11.Field_006, 0)
          WHEN s06.Field_010 = 1 THEN ISNULL(t11.Field_006, 0)
          WHEN s06.Field_010 = -1 THEN -ISNULL(t11.Field_006, 0)
          ELSE 0
        END)) > 0.0001
    )
    SELECT
      tb.WarehouseCode,
      COALESCE(NULLIF(RTRIM(LTRIM(w.Field_004)), ''), N'انبار ' + tb.WarehouseCode) AS WarehouseName,
      tb.ItemCode,
      COALESCE(
        NULLIF(RTRIM(LTRIM(s04.Field_003)), ''),
        NULLIF(RTRIM(LTRIM(t22.Field_004)), ''),
        NULLIF(RTRIM(LTRIM(g03.Field_008)), ''),
        tb.ItemCode
      ) AS ItemName,
      RTRIM(LTRIM(CAST(grp2.Field_008 AS NVARCHAR(200)))) AS MajorGroupTitleSql,
      RTRIM(LTRIM(CAST(grp4.Field_008 AS NVARCHAR(200)))) AS SubGroupTitleSql,
      RTRIM(LTRIM(CAST(u.Field_003 AS NVARCHAR(64)))) AS UnitName,
      tb.OpeningQty,
      tb.InflowQty,
      tb.OutflowQty,
      tb.StockQty,
      tb.LastUnitPrice,
      tb.DocsCount,
      tb.LastMoveDate
    FROM TurnoverBase tb
    LEFT JOIN STR_TBL_001 w WITH (NOLOCK) ON RTRIM(LTRIM(CAST(w.Field_003 AS NVARCHAR(32)))) = tb.WarehouseCode
    LEFT JOIN STR_TBL_004 s04 WITH (NOLOCK) ON RTRIM(LTRIM(CAST(s04.Field_004 AS NVARCHAR(64)))) = tb.ItemCode
    LEFT JOIN IND_TBL_022 t22 WITH (NOLOCK) ON RTRIM(LTRIM(CAST(t22.Field_005 AS NVARCHAR(64)))) = tb.ItemCode
    LEFT JOIN GNR_TBL_003 g03 WITH (NOLOCK) ON RTRIM(LTRIM(CAST(g03.Field_003 AS NVARCHAR(64)))) = tb.ItemCode
    LEFT JOIN GNR_TBL_003 grp2 WITH (NOLOCK) ON RTRIM(LTRIM(CAST(grp2.Field_003 AS NVARCHAR(64)))) = LEFT(tb.ItemCode, 2)
    LEFT JOIN GNR_TBL_003 grp4 WITH (NOLOCK) ON RTRIM(LTRIM(CAST(grp4.Field_003 AS NVARCHAR(64)))) = LEFT(tb.ItemCode, 4)
    OUTER APPLY (
      SELECT TOP 1 u0.Field_003
      FROM GNR_TBL_002 u0 WITH (NOLOCK)
      WHERE RTRIM(LTRIM(CAST(u0.Field_006 AS NVARCHAR(32)))) = RTRIM(LTRIM(CAST(g03.Field_007 AS NVARCHAR(32))))
    ) u
    ORDER BY tb.WarehouseCode ASC, tb.StockQty DESC, tb.ItemCode ASC
  `;

  // 3. Optional fallback item names (IND_TBL_021 + IND_TBL_002) & latest barcodes/reference codes per item in active FY
  const fallbackNamesSql = `
    SELECT
      RTRIM(LTRIM(t21.Field_004)) AS ItemCode,
      RTRIM(LTRIM(t02.Field_003)) AS ItemName,
      RTRIM(LTRIM(COALESCE(t02_parent.Field_003, t02.Field_003))) AS GroupName
    FROM IND_TBL_021 t21 WITH (NOLOCK)
    INNER JOIN IND_TBL_002 t02 WITH (NOLOCK) ON RTRIM(LTRIM(t21.Field_003)) = RTRIM(LTRIM(t02.Field_008))
    LEFT JOIN IND_TBL_002 t02_parent WITH (NOLOCK) ON RTRIM(LTRIM(t02.Field_009)) = RTRIM(LTRIM(t02_parent.Field_008))
  `;

  const barcodesSql = `
    SELECT
      RTRIM(LTRIM(CAST(t11.Field_005 AS NVARCHAR(64)))) AS ItemCode,
      MAX(
        COALESCE(
          NULLIF(RTRIM(LTRIM(CAST(t11.Field_028 AS NVARCHAR(100)))), ''),
          NULLIF(RTRIM(LTRIM(CAST(t11.Field_011 AS NVARCHAR(100)))), ''),
          NULLIF(RTRIM(LTRIM(CAST(p09.Field_007 AS NVARCHAR(100)))), '')
        )
      ) AS Barcode
    FROM STR_TBL_011 t11 WITH (NOLOCK)
    LEFT JOIN STR_TBL_009 p09 WITH (NOLOCK)
      ON p09.Field_005 = t11.Field_001
      AND RTRIM(LTRIM(CAST(p09.Field_006 AS NVARCHAR(16)))) IN ('239', '304', '314')
    WHERE t11.Field_003 = ${fyCode}
      AND t11.Field_012 = 1
      AND (
        NULLIF(RTRIM(LTRIM(CAST(t11.Field_028 AS NVARCHAR(100)))), '') IS NOT NULL
        OR NULLIF(RTRIM(LTRIM(CAST(t11.Field_011 AS NVARCHAR(100)))), '') IS NOT NULL
        OR NULLIF(RTRIM(LTRIM(CAST(p09.Field_007 AS NVARCHAR(100)))), '') IS NOT NULL
      )
    GROUP BY RTRIM(LTRIM(CAST(t11.Field_005 AS NVARCHAR(64))))
  `;

  const [warehouseRows, turnoverRows, fallbackRows, barcodeRows] = await Promise.all([
    querySayanDirect(db, warehousesSql, 15000).catch(() => []),
    querySayanDirect(db, turnoverSql, 30000),
    querySayanDirect(db, fallbackNamesSql, 10000).catch(() => []),
    includeBarcodes ? querySayanDirect(db, barcodesSql, 20000).catch(() => []) : Promise.resolve([])
  ]);

  const fallbackNameMap = {};
  for (const r of fallbackRows || []) {
    const c = toEnDigits(String(r.ItemCode || '')).trim();
    if (c && !fallbackNameMap[c]) {
      fallbackNameMap[c] = { name: r.ItemName, group: r.GroupName };
    }
  }

  return applySayanReportsRowsToErpState({
    erpState,
    warehouseRows: Array.isArray(warehouseRows) ? warehouseRows : [],
    turnoverRows: Array.isArray(turnoverRows) ? turnoverRows : [],
    barcodeRows: Array.isArray(barcodeRows) ? barcodeRows : [],
    fallbackNameMap,
    fyCode
  });
};
