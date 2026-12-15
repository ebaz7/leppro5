/**
 * Shared Sayan / Industrial ERP State Hygiene & Sanitizer
 * Zero circular dependencies — safe to import from erp-pg-repository.js,
 * erp-backup-manager.js, and sayan-full-mirror-service.js.
 *
 * Guarantees that:
 * 1. Polluted STR_TBL_008 document parameters (e.g. همبافت، ارزش افزوده) NEVER survive in warehouseGroups.
 * 2. GUID strings and bare numeric placeholders NEVER survive in items or warehouses.
 * 3. Sayan 17* inventory items misclassified as parties (PROJECT + SAYAN_MIRROR) are stripped cleanly
 *    without touching real customers whose personCode happens to start with 17xx (e.g. 111756 / 1756).
 * 4. Untouched default template seed warehouses/items (wh_main, wh_factory, PK-2001..YN-3008) are pruned
 *    once real Sayan data exists, while 100% of manual Delkam records and referenced items/warehouses stay intact.
 */

const safeTrim = (v) => (v === null || v === undefined ? '' : String(v).trim());

const normalizePersian = (s) =>
  String(s || '')
    .replace(/[\u064B-\u065F\u0670]/g, '')
    .replace(/\u064A/g, '\u06CC')
    .replace(/\u0643/g, '\u06A9')
    .replace(/\u200C/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const GUID_REGEX = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

export const isGuidLike = (val) => GUID_REGEX.test(safeTrim(val));

export const isValidSayanItemCode = (code) => {
  const c = safeTrim(code);
  if (!c || isGuidLike(c)) return false;
  if (c.length < 2) return false;
  return true;
};

export const isValidSayanItemName = (name, code = '') => {
  const n = safeTrim(name);
  if (!n || isGuidLike(n)) return false;
  if (/^\d+$/.test(n)) return false;
  if (code && n === safeTrim(code) && /^\d{1,3}$/.test(n)) return false;
  return true;
};

export const POLLUTED_STR08_PARAM_NAMES = new Set([
  'ارزش افزوده',
  'وزن ناخالص',
  'همبافت',
  'سری ساخت',
  'جهت تاب',
  'تعداد کارتن',
  'تامین کننده',
  'توضیحات',
  'تعداد دوک',
  'تعداد بوبین',
  'درجه',
  'گرید',
  'کد فرعی',
  'کد ارجاع',
  'بارکد',
  'شماره بارنامه',
  'نام راننده',
  'شماره پلاک',
  'شماره تلفن',
  'تخفیف',
  'حمل و نقل',
  'بسته بندی',
]);

export const DEFAULT_TEMPLATE_SEED_ITEM_CODES = new Set([
  'PK-2001', 'PK-2002', 'RM-1001', 'RM-1002', 'RM-1003',
  'YN-3001', 'YN-3002', 'YN-3003', 'YN-3004', 'YN-3005', 'YN-3006', 'YN-3007', 'YN-3008',
]);

export const DEFAULT_TEMPLATE_SEED_WH_IDS = new Set([
  'wh_main', 'wh_raw', 'wh_prod', 'wh_waste', 'wh_packaging',
  'wh_finished', 'wh_factory', 'wh_1', 'wh_2', 'wh_3',
]);

export const DEFAULT_TEMPLATE_SEED_PRODUCTION_LINE_CODES = new Set([
  'PL-01', 'PL-02', 'PL-03', 'PL-04',
]);

const DEFAULT_TEMPLATE_SEED_SUPERVISORS = [
  'مهندس اکبری',
  'مهندس حیدری',
  'مهندس کریمی',
];

const hasTemplateSeedSupervisor = (val) => {
  const s = normalizePersian(val || '');
  if (!s) return false;
  return DEFAULT_TEMPLATE_SEED_SUPERVISORS.some((sup) => s.includes(sup));
};

export const isDefaultTemplateSeedProductionLine = (line) => {
  if (!line || typeof line !== 'object') return false;
  const id = safeTrim(line.id).toLowerCase();
  const code = safeTrim(line.code).toUpperCase();
  const name = normalizePersian(line.name || '');
  const machineType = normalizePersian(line.machineType || '');
  const supervisor = normalizePersian(line.supervisorName || '');
  if (id.startsWith('pl_sayan_') || code.startsWith('SY-')) return false;

  // Unambiguous template seed fingerprints regardless of ID
  if (
    /tmt-01|barmag/i.test(name) ||
    machineType.includes('تکسچرایزینگ 216') ||
    machineType.includes('تکسچرایزینگ ۲۱۶') ||
    machineType.includes('تابندگی tfo') ||
    machineType.includes('وایندر دقیق') ||
    hasTemplateSeedSupervisor(supervisor)
  ) {
    return true;
  }

  if (
    /^pl_0?[1-4]$/.test(id) ||
    /^line_0?[1-4]$/.test(id) ||
    DEFAULT_TEMPLATE_SEED_PRODUCTION_LINE_CODES.has(code)
  ) {
    if (
      name.includes('تکسچره 1') ||
      name.includes('تکسچره ۱') ||
      name.includes('تابندگی') ||
      name.includes('وایندر') ||
      name.includes('بسته بندی')
    ) {
      return true;
    }
  }
  return false;
};

export const isDefaultTemplateSeedProductionVoucher = (voucher, purgedLineIds = null) => {
  if (!voucher || typeof voucher !== 'object') return false;
  const id = safeTrim(voucher.id);
  if (id.startsWith('prdv_sayan_') || voucher.sayanSource === true) return false;
  const lineId = safeTrim(voucher.lineId);
  const lineName = normalizePersian(voucher.lineName || '');
  const itemCode = safeTrim(voucher.itemCode).toUpperCase();
  const opName = normalizePersian(voucher.operatorName || '');
  if (purgedLineIds && lineId && purgedLineIds.has(lineId)) return true;
  if (/^pl_0?[1-4]$/i.test(lineId) || /^line_0?[1-4]$/i.test(lineId)) return true;
  if (/tmt-01|barmag/i.test(lineName) || lineName.includes('تکسچره 1') || lineName.includes('تکسچره ۱')) return true;
  if (hasTemplateSeedSupervisor(opName)) return true;
  if (itemCode && DEFAULT_TEMPLATE_SEED_ITEM_CODES.has(itemCode)) return true;
  return false;
};

export const isDefaultTemplateSeedProductionOrder = (order, purgedLineIds = null) => {
  if (!order || typeof order !== 'object') return false;
  const id = safeTrim(order.id);
  if (id.startsWith('prdo_sayan_') || id.startsWith('po_sayan_') || order.sayanSource === true) return false;
  const lineId = safeTrim(order.lineId);
  const machineCode = normalizePersian(order.machineCode || '');
  const supervisor = normalizePersian(order.supervisorName || '');
  const productCode = safeTrim(order.productCode).toUpperCase();
  if (purgedLineIds && lineId && purgedLineIds.has(lineId)) return true;
  if (/^pl_0?[1-4]$/i.test(lineId) || /^line_0?[1-4]$/i.test(lineId)) return true;
  if (/tmt-01|barmag/i.test(machineCode) || machineCode.includes('تکسچره 1') || machineCode.includes('تکسچره ۱')) return true;
  if (hasTemplateSeedSupervisor(supervisor)) return true;
  if (productCode && DEFAULT_TEMPLATE_SEED_ITEM_CODES.has(productCode)) return true;
  return false;
};

export const isDefaultTemplateSeedBom = (bom) => {
  if (!bom || typeof bom !== 'object') return false;
  const id = safeTrim(bom.id);
  if (id.startsWith('bom_sayan_') || bom.createdBy === 'SAYAN_PRODUCTION_SYNC' || bom.createdBy === 'SAYAN_MIRROR') return false;
  const finCode = safeTrim(bom.finishedItemCode).toUpperCase();
  if (finCode && DEFAULT_TEMPLATE_SEED_ITEM_CODES.has(finCode)) return true;
  if (Array.isArray(bom.components) && bom.components.length > 0) {
    const allSeedComps = bom.components.every((c) => DEFAULT_TEMPLATE_SEED_ITEM_CODES.has(safeTrim(c?.itemCode).toUpperCase()));
    if (allSeedComps) return true;
  }
  return false;
};

/**
 * In-place sanitizer used by Sayan conversion AND repository persistence / concurrent merge guards.
 */
export const prunePollutedAndUnusedSeedData = (erpState, opts = {}) => {
  if (!erpState || typeof erpState !== 'object') return false;

  const hasRealSayanWarehouses =
    opts.hasRealSayanWarehouses !== undefined
      ? Boolean(opts.hasRealSayanWarehouses)
      : Array.isArray(erpState.warehouses) &&
        erpState.warehouses.some((w) => String(w?.id || '').startsWith('wh_sayan_'));

  const hasRealSayanItems =
    opts.hasRealSayanItems !== undefined
      ? Boolean(opts.hasRealSayanItems)
      : Array.isArray(erpState.items) &&
        erpState.items.some((it) => String(it?.id || '').startsWith('itm_sayan_'));

  const hasRealSayanProductionLines =
    opts.hasRealSayanProductionLines !== undefined
      ? Boolean(opts.hasRealSayanProductionLines)
      : Array.isArray(erpState.productionLines) &&
        erpState.productionLines.some((l) => String(l?.id || '').startsWith('pl_sayan_') || String(l?.code || '').toUpperCase().startsWith('SY-'));

  const manualDocs = (erpState.warehouseDocuments || []).filter(
    (d) => d && !String(d.id || '').startsWith('whd_sayan_') && d.createdBy !== 'SAYAN_MIRROR'
  );
  const manualCartons = (erpState.cartonLabels || []).filter(
    (c) => c && !String(c.id || '').startsWith('lbl_sayan_') && c.sourceSystem !== 'SAYAN'
  );
  const manualProdVouchers = (erpState.productionVouchers || []).filter(
    (v) => v && !String(v.id || '').startsWith('prdv_sayan_') && v.sayanSource !== true && v.createdBy !== 'SAYAN_MIRROR'
  );
  const manualTradeDocs = (erpState.tradeDocs || []).filter(
    (t) => t && !String(t.id || '').startsWith('trd_sayan_') && t.createdBy !== 'SAYAN_MIRROR'
  );

  const referencedManualWhIds = new Set();
  const referencedManualItemIds = new Set();
  const referencedManualItemCodes = new Set();
  const referencedManualLineIds = new Set();

  for (const d of manualDocs) {
    if (d.sourceWarehouseId) referencedManualWhIds.add(String(d.sourceWarehouseId));
    if (d.targetWarehouseId) referencedManualWhIds.add(String(d.targetWarehouseId));
    for (const li of d.docItems || []) {
      if (li?.itemId) referencedManualItemIds.add(String(li.itemId));
      if (li?.itemCode) referencedManualItemCodes.add(String(li.itemCode));
    }
  }
  for (const c of manualCartons) {
    if (c.warehouseId) referencedManualWhIds.add(String(c.warehouseId));
    if (c.productId) referencedManualItemIds.add(String(c.productId));
    if (c.productCode) referencedManualItemCodes.add(String(c.productCode));
    if (c.lineId) referencedManualLineIds.add(String(c.lineId));
  }
  for (const v of manualProdVouchers) {
    if (v.productionWarehouseId) referencedManualWhIds.add(String(v.productionWarehouseId));
    if (v.itemId) referencedManualItemIds.add(String(v.itemId));
    if (v.itemCode) referencedManualItemCodes.add(String(v.itemCode));
    if (v.lineId) referencedManualLineIds.add(String(v.lineId));
  }
  for (const t of manualTradeDocs) {
    if (t.warehouseId) referencedManualWhIds.add(String(t.warehouseId));
    for (const ti of t.items || []) {
      if (ti?.itemId) referencedManualItemIds.add(String(ti.itemId));
      if (ti?.itemCode) referencedManualItemCodes.add(String(ti.itemCode));
    }
  }

  let mutated = false;

  const hasFullManualRefs =
    opts.pruneTemplateSeeds !== undefined
      ? Boolean(opts.pruneTemplateSeeds)
      : (Array.isArray(erpState.warehouseDocuments) && Array.isArray(erpState.cartonLabels));

  // 1. Purge polluted STR_TBL_008 parameter rows AND empty synthetic WHG-* groups that have zero warehouses
  if (Array.isArray(erpState.warehouseGroups)) {
    const beforeLen = erpState.warehouseGroups.length;
    const usedWhGroupIds = new Set(
      (Array.isArray(erpState.warehouses) ? erpState.warehouses : [])
        .map((w) => safeTrim(w?.warehouseGroupId))
        .filter(Boolean)
    );
    const hasWarehouseList = Array.isArray(erpState.warehouses);
    erpState.warehouseGroups = erpState.warehouseGroups.filter((g) => {
      if (!g) return false;
      const gid = String(g.id || '');
      const gCode = safeTrim(g.code).toUpperCase();
      const gNameNorm = normalizePersian(g.name || '').trim();
      const desc = String(g.description || '');
      if (desc.includes('STR_TBL_008')) return false;
      if (/^whg_sayan_\d+$/.test(gid)) return false;
      if ((gid.startsWith('whg_sayan_') || g.sayanOrigin) && POLLUTED_STR08_PARAM_NAMES.has(gNameNorm)) return false;
      const isSyntheticWhg =
        gid.startsWith('whg_sayan_') ||
        /^WHG-(FIN|RAW|PRD|WST|PKG|GEN)$/.test(gCode);
      if (isSyntheticWhg && hasWarehouseList && !usedWhGroupIds.has(gid)) {
        return false;
      }
      return true;
    });
    if (erpState.warehouseGroups.length !== beforeLen) mutated = true;
  }

  // 1B. Purge polluted flat commodityGroups (e.g. code='160 POY سفید' + name='گروه 160 POY سفید') & template seeds (GRP-01/GRP-02)
  if (Array.isArray(erpState.commodityGroups)) {
    const beforeLen = erpState.commodityGroups.length;
    const hasRealSayanGroups = erpState.commodityGroups.some(
      (g) => g && String(g.id || '').startsWith('grp_sayan_') && /^\d{1,12}$/.test(safeTrim(g.code))
    );
    erpState.commodityGroups = erpState.commodityGroups.filter((g) => {
      if (!g) return false;
      const id = safeTrim(g.id);
      const code = safeTrim(g.code);
      const name = safeTrim(g.name);
      if (isGuidLike(code) || isGuidLike(name)) return false;
      // Polluted flat group generated when IND_TBL_002 had empty Field_008 and fell back to Field_003 (Persian text as code)
      if (id.startsWith('grp_sayan_') && /[\u0600-\u06FF]/.test(code) && name.startsWith('گروه ')) {
        return false;
      }
      if (
        (hasRealSayanGroups || Boolean(opts.pruneTemplateSeeds)) &&
        !id.startsWith('grp_sayan_') &&
        /^GRP-0[1-9]$/i.test(code)
      ) {
        return false;
      }
      return true;
    });
    if (erpState.commodityGroups.length !== beforeLen) mutated = true;
  }

  // 2. Purge corrupted GUID / bare-number items & unused dummy template seed items
  if (Array.isArray(erpState.items)) {
    const beforeLen = erpState.items.length;
    erpState.items = erpState.items.filter((it) => {
      if (!it) return false;
      const id = String(it.id || '');
      const code = safeTrim(it.code);
      const name = safeTrim(it.name);
      if (isGuidLike(name) || isGuidLike(code)) return false;
      if ((id.startsWith('itm_sayan_') || it.sayanOrigin) && !isValidSayanItemName(name, code)) return false;
      if (
        hasFullManualRefs &&
        hasRealSayanItems &&
        DEFAULT_TEMPLATE_SEED_ITEM_CODES.has(code) &&
        !id.startsWith('itm_sayan_') &&
        !referencedManualItemIds.has(id) &&
        !referencedManualItemCodes.has(code)
      ) {
        return false;
      }
      return true;
    });
    if (erpState.items.length !== beforeLen) mutated = true;
  }

  // 3. Purge unused dummy template seed warehouses (including 102/آقای کریمی & WH-PRD) & GUID warehouses once real Sayan warehouses exist
  if (Array.isArray(erpState.warehouses)) {
    const beforeLen = erpState.warehouses.length;
    erpState.warehouses = erpState.warehouses.filter((w) => {
      if (!w) return false;
      const id = String(w.id || '');
      const name = safeTrim(w.name);
      const normName = normalizePersian(name);
      const code = safeTrim(w.code);
      const normLoc = normalizePersian(w.location || '');
      const normMgr = normalizePersian(w.managerName || '');
      if (isGuidLike(name) || isGuidLike(code)) return false;
      if (id.startsWith('wh_sayan_')) return true;
      if (!hasFullManualRefs && !opts.pruneTemplateSeeds) return true;
      if (!hasRealSayanWarehouses && !opts.pruneTemplateSeeds) return true;
      const isTemplate102 =
        code === '102' &&
        (normMgr.includes('اقای کریمی') || normMgr.includes('آقای کریمی') || normLoc.includes('کارخانه زنجان') || normName.includes('ملزومات بسته بندی'));
      const isTemplateWhPrd =
        (code.toUpperCase() === 'WH-PRD' || id === 'wh_production') &&
        (normLoc.includes('سالن خطوط تولید') || normName.includes('پای خط'));
      if (isTemplate102 || isTemplateWhPrd) {
        if (!referencedManualWhIds.has(id)) return false;
      }
      if (referencedManualWhIds.has(id)) return true;
      if (
        DEFAULT_TEMPLATE_SEED_WH_IDS.has(id) ||
        /^wh_default/i.test(id) ||
        /^WH-0?\d$/i.test(code)
      ) {
        return false;
      }
      return true;
    });
    if (erpState.warehouses.length !== beforeLen) mutated = true;
  }

  // 4. Purge misclassified Sayan 17* inventory items from parties (ONLY PROJECT rows created by SAYAN_MIRROR)
  if (Array.isArray(erpState.parties)) {
    const beforeLen = erpState.parties.length;
    erpState.parties = erpState.parties.filter((p) => {
      if (!p) return false;
      if (p.createdBy === 'SAYAN_MIRROR' && p.type === 'PROJECT') {
        return false;
      }
      return true;
    });
    if (erpState.parties.length !== beforeLen) mutated = true;
  }

  // 5. Purge legacy default template seed production lines (PL-01..PL-04 / TMT-01 / Barmag / مهندس اکبری...)
  //    and legacy fake template production vouchers/orders/BOMs once real Sayan production exists
  if (hasRealSayanProductionLines || Boolean(opts.pruneTemplateSeeds)) {
    const purgedSeedLineIds = new Set();
    if (Array.isArray(erpState.productionLines)) {
      const beforeLen = erpState.productionLines.length;
      erpState.productionLines = erpState.productionLines.filter((l) => {
        if (!l) return false;
        if (isDefaultTemplateSeedProductionLine(l)) {
          if (l.id) purgedSeedLineIds.add(String(l.id));
          return false;
        }
        return true;
      });
      if (erpState.productionLines.length !== beforeLen) mutated = true;
    }

    if (Array.isArray(erpState.productionVouchers)) {
      const beforeLen = erpState.productionVouchers.length;
      erpState.productionVouchers = erpState.productionVouchers.filter((v) => {
        if (!v) return false;
        if (isDefaultTemplateSeedProductionVoucher(v, purgedSeedLineIds)) return false;
        return true;
      });
      if (erpState.productionVouchers.length !== beforeLen) mutated = true;
    }

    if (Array.isArray(erpState.productionOrders)) {
      const beforeLen = erpState.productionOrders.length;
      erpState.productionOrders = erpState.productionOrders.filter((o) => {
        if (!o) return false;
        if (isDefaultTemplateSeedProductionOrder(o, purgedSeedLineIds)) return false;
        return true;
      });
      if (erpState.productionOrders.length !== beforeLen) mutated = true;
    }

    if (Array.isArray(erpState.boms)) {
      const beforeLen = erpState.boms.length;
      erpState.boms = erpState.boms.filter((b) => {
        if (!b) return false;
        if (isDefaultTemplateSeedBom(b)) return false;
        return true;
      });
      if (erpState.boms.length !== beforeLen) mutated = true;
    }
  }

  return mutated;
};

/**
 * Sanitizes an ERP state object cleanly and returns it (also strips polluted partial keys in section saves).
 */
export const sanitizeErpStateCollections = (erpState, opts = {}) => {
  if (!erpState || typeof erpState !== 'object') return erpState;
  prunePollutedAndUnusedSeedData(erpState, opts);
  return erpState;
};
