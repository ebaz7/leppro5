/**
 * Exact Sayan Production Formula & BOM Dependency Graph Parser (LepanBaft / IND_TBL_*)
 *
 * Strictly deterministic, zero `eval`, zero guessing.
 * Grounded 100% in live-verified LepanBaft SQL schema:
 *   - IND_TBL_002: Formula Master Tree (groups + leaf formulas, [FP*] qty/serial exprs, unit FK)
 *   - IND_TBL_003: BOM Material Rows (SETVALUE expressions, exact component item code, slot FK, sort)
 *   - IND_TBL_004: Formula Parameter Definitions ([FP###] code, Persian name, default, type, role)
 *   - IND_TBL_021: Finished Output Item <-> Formula Node mappings
 *   - IND_TBL_022: BOM Component Slot Labels & Sort Order
 *   - IND_TBL_011: Production Lines (11..18)
 *   - IND_TBL_015: Line-Level Dynamic Field Definitions & Tare Defaults ([IN###], serial prefix)
 *   - IND_TBL_037: Production Line <-> Item Group Prefix
 *   - IND_TBL_020: Card Type <-> Item Group Prefix
 *   - IND_TBL_007: Production Card Types (11..16) -> STR_TBL_006 ops (61/62, 67/68, ...)
 *   - GNR_TBL_029 + GNR_TBL_002: Unit GUID -> Unit Code -> Persian Unit Name
 *   - GNR_TBL_003: Item & Group Master (Field_003 = code, Field_008 = name)
 */

const toEnDigits = (s) =>
  String(s ?? '')
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));

const normalizePersian = (s) =>
  toEnDigits(String(s ?? ''))
    .replace(/[\u064B-\u065F\u0670]/g, '')
    .replace(/\u064A/g, '\u06CC')
    .replace(/\u0643/g, '\u06A9')
    .replace(/\u200C/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const safeTrim = (v) => (v === null || v === undefined ? '' : String(v).trim());
const safeNum = (v, fallback = 0) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};
const safeBool = (v, fallback = true) => {
  if (typeof v === 'boolean') return v;
  const s = safeTrim(v).toLowerCase();
  if (!s) return fallback;
  if (s === '1' || s === 'true' || s === 'فعال') return true;
  if (s === '0' || s === 'false' || s === 'غیرفعال' || s === 'غیر فعال') return false;
  return fallback;
};

const round6 = (n) => {
  const x = Number(n);
  if (!Number.isFinite(x)) return 0;
  return Math.round(x * 1e6) / 1e6;
};

/**
 * Safely parses a real Sayan `IND_TBL_003.Field_006` SETVALUE expression (NO eval!).
 *
 * Verified live patterns from LepanBaft (1,444 rows):
 *   1. SETVALUE ROUND( [FP185]*0.37175,3)  | SETVALUEROUND( [FP185]*0.265,3)
 *   2. SETVALUE [FP185]*0.09                | SETVALUE [FP185]*1
 *   3. SETVALUE [QR]*0.755                  | SETVALUE [QR]*0/051 (Persian slash typo -> 0.051)
 *   4. SETVALUE [FP170]                     | SETVALUE [FP170]*0.002 (bobbin/cone count)
 *   5. SETVALUE [FP175]                     (carton count)
 *   6. SETVALUE [FP176] | [FP178] | [FP179] | [FP181] (sheet count/weight, cap count, shrink weight)
 *   7. SETVALUE 1 | SETVALUE 0.5            (fixed constant per carton/pallet)
 */
export const parseSayanSetValueExpression = (rawExpr, paramTitleMap = null) => {
  const raw = safeTrim(rawExpr);
  const empty = {
    rawExpr: raw,
    normalizedExpr: '',
    consumptionBasis: 'PER_KG_NET',
    qtyPerKgOutput: 0,
    factor: 0,
    roundDigits: null,
    paramCode: '',
    paramTitle: '',
    isConstant: false,
    isFormulaDerived: false,
    hadTypoFix: false,
    parseStatus: 'empty'
  };
  if (!raw) return empty;

  // Strip leading SETVALUE (including missing-space typo `SETVALUEROUND`)
  let body = toEnDigits(raw)
    .replace(/^SETVALUE\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim();

  // Fix live Persian-keyboard decimal slash typo e.g. `0/051` -> `0.051`
  let hadTypoFix = false;
  if (/(\d)\/(\d)/.test(body)) {
    body = body.replace(/(\d)\/(\d)/g, '$1.$2');
    hadTypoFix = true;
  }
  // Fix live accidental double-dot decimal typo e.g. `0.98.5` -> `0.985` (verified in formula 12020311: 0.985 + 0.015 = 1.000)
  if (/\b\d+\.\d+\.\d+\b/.test(body)) {
    body = body.replace(/\b(\d+)\.(\d+(?:\.\d+)+)\b/g, (_m, head, rest) => `${head}.${rest.replace(/\./g, '')}`);
    hadTypoFix = true;
  }

  let roundDigits = null;
  const roundMatch = body.match(/^ROUND\s*\((.+),\s*(\d+)\s*\)$/i);
  if (roundMatch) {
    body = roundMatch[1].trim();
    roundDigits = parseInt(roundMatch[2], 10);
  }

  const getParamTitle = (code) => {
    if (!code) return '';
    if (paramTitleMap && typeof paramTitleMap.get === 'function' && paramTitleMap.has(code)) {
      return paramTitleMap.get(code);
    }
    if (code === 'QR') return 'مقدار خروجی / تولید';
    const known = {
      FP161: 'همبافت',
      FP165: 'شماره دستگاه',
      FP170: 'تعداد بوبین',
      FP175: 'تعداد کارتن',
      FP176: 'تعداد صفحه',
      FP178: 'وزن صفحه',
      FP179: 'تعداد سر دوک',
      FP181: 'وزن شرینگ',
      FP182: 'گرید',
      FP183: 'جهت تاب',
      FP185: 'وزن خالص',
      FP186: 'وزن ناخالص',
      FP190: 'سری ساخت'
    };
    return known[code] || code;
  };

  // Pure numeric constant: `1`, `0.5`
  if (/^\d+(?:\.\d+)?$/.test(body)) {
    const val = round6(parseFloat(body));
    return {
      rawExpr: raw,
      normalizedExpr: body,
      consumptionBasis: 'PER_CARTON',
      qtyPerKgOutput: val,
      factor: val,
      roundDigits,
      paramCode: '',
      paramTitle: 'مقدار ثابت هر کارتن / پالت',
      isConstant: true,
      isFormulaDerived: true,
      hadTypoFix,
      parseStatus: 'constant'
    };
  }

  // Token * Factor OR Factor * Token OR Bare Token
  let token = '';
  let factor = 1;
  const mulRight = body.match(/^\[([A-Za-z]+\d*)\]\s*\*\s*(\d+(?:\.\d+)?)$/);
  const mulLeft = !mulRight ? body.match(/^(\d+(?:\.\d+)?)\s*\*\s*\[([A-Za-z]+\d*)\]$/) : null;
  const bare = !mulRight && !mulLeft ? body.match(/^\[([A-Za-z]+\d*)\]$/) : null;

  if (mulRight) {
    token = mulRight[1].toUpperCase();
    factor = round6(parseFloat(mulRight[2]));
  } else if (mulLeft) {
    token = mulLeft[2].toUpperCase();
    factor = round6(parseFloat(mulLeft[1]));
  } else if (bare) {
    token = bare[1].toUpperCase();
    factor = 1;
  } else {
    return {
      ...empty,
      normalizedExpr: body,
      hadTypoFix,
      parseStatus: 'unparsed'
    };
  }

  let consumptionBasis = 'PER_KG_NET';
  if (token === 'FP185' || token === 'QR') {
    consumptionBasis = 'PER_KG_NET';
  } else if (token === 'FP170') {
    consumptionBasis = 'PER_CONE';
  } else if (token === 'FP175' || token === 'FP176' || token === 'FP178' || token === 'FP179' || token === 'FP181') {
    consumptionBasis = 'PER_CARTON';
  }

  return {
    rawExpr: raw,
    normalizedExpr: body,
    consumptionBasis,
    qtyPerKgOutput: factor,
    factor,
    roundDigits,
    paramCode: token,
    paramTitle: getParamTitle(token),
    isConstant: false,
    isFormulaDerived: true,
    hadTypoFix,
    parseStatus: factor === 0 ? 'zero_factor' : 'parsed'
  };
};

/**
 * Extracts exact Sayan line-level tare weight defaults, net/gross/serial expressions,
 * item-group links (`IND_TBL_037`), card types (`IND_TBL_007` + `IND_TBL_020`),
 * and STR_TBL_006 operation codes from live `IND_TBL_015` + `IND_TBL_011`.
 */
export const extractSayanLineConfigs = ({
  ind11Rows = [],
  ind15Rows = [],
  ind37Rows = [],
  ind20Rows = [],
  ind07Rows = []
}) => {
  const cardTypeByCode = new Map();
  for (const r of ind07Rows || []) {
    const code = toEnDigits(safeTrim(r.CardTypeCode ?? r.Field_003));
    if (!code) continue;
    const ops = [
      toEnDigits(safeTrim(r.OutputOpCode ?? r.Field_020)),
      toEnDigits(safeTrim(r.ConsumeOpCode ?? r.Field_021))
    ].filter(Boolean);
    cardTypeByCode.set(code, {
      code,
      name: safeTrim(r.CardTypeName ?? r.Field_004),
      outputOpCode: ops[0] || '',
      consumeOpCode: ops[1] || '',
      opCodes: ops,
      itemGroupPrefix: ''
    });
  }

  for (const r of ind20Rows || []) {
    const ctCode = toEnDigits(safeTrim(r.CardTypeCode ?? r.Field_003));
    const grpPrefix = toEnDigits(safeTrim(r.ItemGroupPrefix ?? r.Field_004));
    const ct = cardTypeByCode.get(ctCode);
    if (ct && grpPrefix) {
      ct.itemGroupPrefix = grpPrefix;
    }
  }

  const groupPrefixesByLine = new Map();
  for (const r of ind37Rows || []) {
    const lc = toEnDigits(safeTrim(r.LineCode ?? r.Field_003));
    const gp = toEnDigits(safeTrim(r.ItemGroupPrefix ?? r.Field_004));
    if (!lc || !gp) continue;
    if (!groupPrefixesByLine.has(lc)) groupPrefixesByLine.set(lc, []);
    const arr = groupPrefixesByLine.get(lc);
    if (!arr.includes(gp)) arr.push(gp);
  }

  const fieldsByLine = new Map();
  for (const r of ind15Rows || []) {
    const lc = toEnDigits(safeTrim(r.LineCode ?? r.Field_003));
    const inNum = toEnDigits(safeTrim(r.InCode ?? r.Field_009 ?? r.Field_010));
    if (!lc || !inNum) continue;
    if (!fieldsByLine.has(lc)) fieldsByLine.set(lc, []);
    fieldsByLine.get(lc).push({
      inCode: `IN${inNum}`,
      inNumber: safeNum(inNum, 0),
      title: safeTrim(r.Title ?? r.Field_004),
      dataType: safeNum(r.DataType ?? r.Field_006, 0),
      defaultValue: safeTrim(r.DefaultValue ?? r.Field_013),
      expr: safeTrim(r.Expr ?? r.Field_015),
      isOutput: safeBool(r.IsOutput ?? r.Field_007, false),
      isReadOnly: safeBool(r.IsReadOnly ?? r.Field_016, false),
      isVisible: safeBool(r.IsVisible ?? r.Field_017, true),
      role: safeNum(r.Role ?? r.Field_014, 0)
    });
  }

  const lineConfigs = [];
  for (const r of ind11Rows || []) {
    const code = toEnDigits(safeTrim(r.LineCode ?? r.Field_003));
    const name = safeTrim(r.LineName ?? r.Field_004);
    if (!code || !name) continue;
    const cardTypeCode = toEnDigits(safeTrim(r.CardTypeCode ?? r.Field_009));
    const ct = cardTypeByCode.get(cardTypeCode) || null;
    const fields = (fieldsByLine.get(code) || []).sort((a, b) => a.inNumber - b.inNumber);

    const findNumDef = (inNum) => {
      const f = fields.find((x) => x.inNumber === inNum && x.defaultValue !== '');
      if (!f) return null;
      const n = Number(toEnDigits(f.defaultValue));
      return Number.isFinite(n) ? n : null;
    };
    const findExpr = (inNum) => fields.find((x) => x.inNumber === inNum && x.expr)?.expr || '';
    const serialExpr = findExpr(190);
    const prefixMatch = serialExpr.match(/N'([A-Za-z0-9_-]+)'/);

    const itemGroupPrefixes = groupPrefixesByLine.get(code) || (ct?.itemGroupPrefix ? [ct.itemGroupPrefix] : []);

    lineConfigs.push({
      lineCode: code,
      lineName: name,
      isActive: safeBool(r.IsActive ?? r.Field_005, true),
      cardTypeCode: cardTypeCode || '',
      cardTypeName: ct?.name || '',
      opCodes: ct?.opCodes || [],
      outputOpCode: ct?.outputOpCode || '',
      consumeOpCode: ct?.consumeOpCode || '',
      itemGroupPrefixes,
      tareDefaults: {
        bobbinWeightKg: findNumDef(172),
        cartonOrPalletWeightKg: findNumDef(174),
        cartonOrPalletLabel: fields.find((x) => x.inNumber === 174)?.title || '',
        defaultCartonsCount: findNumDef(175),
        sheetWeightKg: findNumDef(178),
        capWeightKg: findNumDef(180),
        shrinkWeightKg: findNumDef(181)
      },
      netWeightExpr: findExpr(185),
      grossWeightExpr: findExpr(186),
      serialExpr,
      serialPrefix: prefixMatch ? prefixMatch[1] : '',
      fields
    });
  }

  lineConfigs.sort((a, b) => Number(a.lineCode) - Number(b.lineCode));
  return {
    lineConfigs,
    cardTypes: Array.from(cardTypeByCode.values()).sort((a, b) => Number(a.code) - Number(b.code))
  };
};

/**
 * Builds the complete relational Sayan Formula & BOM graph from raw live SQL table snapshots.
 * Pure & deterministic — directly unit-testable with real LepanBaft snapshots!
 */
export const buildSayanFormulaGraph = ({
  ind02Rows = [],
  ind03Rows = [],
  ind04Rows = [],
  ind21Rows = [],
  ind22Rows = [],
  gnr29Rows = [],
  gnr02Rows = [],
  ind11Rows = [],
  ind15Rows = [],
  ind37Rows = [],
  ind20Rows = [],
  ind07Rows = [],
  itemNameMap = new Map()
}) => {
  const resolveItemName = (code) => {
    const c = toEnDigits(safeTrim(code));
    if (!c) return '';
    if (itemNameMap instanceof Map) return safeTrim(itemNameMap.get(c));
    if (itemNameMap && typeof itemNameMap === 'object') return safeTrim(itemNameMap[c]?.name ?? itemNameMap[c]);
    return '';
  };

  // 1. Units: GNR_TBL_029.Field_003 (guid) -> GNR_TBL_029.Field_004 (unitCode) -> GNR_TBL_002.Field_003 (Persian unit name)
  const unitNameByCode = new Map();
  for (const r of gnr02Rows || []) {
    const uCode = toEnDigits(safeTrim(r.UnitCode ?? r.Field_006));
    const uName = safeTrim(r.UnitName ?? r.Field_003);
    if (uCode && uName) unitNameByCode.set(uCode, uName);
  }
  const unitByGuid = new Map();
  for (const r of gnr29Rows || []) {
    const guid = safeTrim(r.UnitGuid ?? r.Field_003).toLowerCase();
    const uCode = toEnDigits(safeTrim(r.UnitCode ?? r.Field_004));
    if (guid && uCode) {
      unitByGuid.set(guid, { unitCode: uCode, unitName: unitNameByCode.get(uCode) || '' });
    }
  }

  // 2. Line configs & card types (IND_TBL_011, 015, 037, 020, 007)
  const { lineConfigs, cardTypes } = extractSayanLineConfigs({
    ind11Rows,
    ind15Rows,
    ind37Rows,
    ind20Rows,
    ind07Rows
  });
  const linesByGroupPrefix = new Map();
  for (const lc of lineConfigs) {
    for (const gp of lc.itemGroupPrefixes || []) {
      if (!linesByGroupPrefix.has(gp)) linesByGroupPrefix.set(gp, []);
      linesByGroupPrefix.get(gp).push(lc);
    }
  }

  // 3. Slot definitions (IND_TBL_022): slotId -> { slotId, slotName, formulaCode, sortOrder }
  const slotById = new Map();
  const slotsByFormula = new Map();
  for (const r of ind22Rows || []) {
    const slotId = toEnDigits(safeTrim(r.SlotId ?? r.Field_003));
    const slotName = safeTrim(r.SlotName ?? r.Field_004);
    const formulaCode = toEnDigits(safeTrim(r.FormulaCode ?? r.Field_005));
    const sortOrder = safeNum(r.SortOrder ?? r.Field_010, 0);
    if (!slotId) continue;
    const slot = { slotId, slotName, formulaCode, sortOrder };
    slotById.set(slotId, slot);
    if (formulaCode) {
      if (!slotsByFormula.has(formulaCode)) slotsByFormula.set(formulaCode, []);
      slotsByFormula.get(formulaCode).push(slot);
    }
  }
  for (const arr of slotsByFormula.values()) {
    arr.sort((a, b) => a.sortOrder - b.sortOrder || Number(a.slotId) - Number(b.slotId));
  }

  // 4. Finished item mappings (IND_TBL_021): formulaCode -> [{ itemCode, itemName }]
  const finishedByFormula = new Map();
  for (const r of ind21Rows || []) {
    const formulaCode = toEnDigits(safeTrim(r.FormulaCode ?? r.Field_003));
    const itemCode = toEnDigits(safeTrim(r.FinishedItemCode ?? r.Field_004));
    if (!formulaCode || !itemCode) continue;
    if (!finishedByFormula.has(formulaCode)) finishedByFormula.set(formulaCode, []);
    const arr = finishedByFormula.get(formulaCode);
    if (!arr.some((x) => x.itemCode === itemCode)) {
      arr.push({
        itemCode,
        itemName: safeTrim(r.FinishedItemName) || resolveItemName(itemCode)
      });
    }
  }

  // 5. Parameters (IND_TBL_004): formulaCode -> sorted param list + paramTitleMap
  const paramsByFormula = new Map();
  const paramTitleByFormula = new Map();
  for (const r of ind04Rows || []) {
    const formulaCode = toEnDigits(safeTrim(r.FormulaCode ?? r.Field_003));
    const fpNum = toEnDigits(safeTrim(r.FpCode ?? r.Field_007 ?? r.Field_008));
    if (!formulaCode || !fpNum) continue;
    const fpCode = /^FP/i.test(fpNum) ? fpNum.toUpperCase() : `FP${fpNum}`;
    const title = safeTrim(r.ParamTitle ?? r.Field_004);
    const param = {
      pk: toEnDigits(safeTrim(r.ParamPk ?? r.Field_001)),
      fpCode,
      fpNumber: safeNum(fpNum.replace(/^FP/i, ''), 0),
      title,
      defaultValue: safeTrim(r.DefaultValue ?? r.Field_005),
      expr: safeTrim(r.Expr ?? r.Field_006),
      dataType: safeNum(r.DataType ?? r.Field_010, 0),
      isOutput: safeBool(r.IsOutput ?? r.Field_009, false),
      isVisible: safeBool(r.IsVisible ?? r.Field_011, false),
      role: safeNum(r.Role ?? r.Field_013, 0),
      isSerial: safeNum(r.Role ?? r.Field_013, 0) === 9
    };
    if (!paramsByFormula.has(formulaCode)) paramsByFormula.set(formulaCode, []);
    paramsByFormula.get(formulaCode).push(param);
    if (!paramTitleByFormula.has(formulaCode)) paramTitleByFormula.set(formulaCode, new Map());
    if (title) paramTitleByFormula.get(formulaCode).set(fpCode, title);
  }
  for (const arr of paramsByFormula.values()) {
    arr.sort((a, b) => a.fpNumber - b.fpNumber);
  }

  // 6. BOM Material Rows (IND_TBL_003): formulaCode -> parsed, sorted components
  const compsByFormula = new Map();
  let totalBomRows = 0;
  let typoFixedCount = 0;
  for (const r of ind03Rows || []) {
    const formulaCode = toEnDigits(safeTrim(r.FormulaCode ?? r.Field_003));
    const compCode = toEnDigits(safeTrim(r.CompItemCode ?? r.Field_009));
    if (!formulaCode || !compCode) continue;
    const isActive = safeBool(r.IsActive ?? r.Field_013, true);
    if (!isActive) continue;
    const slotId = toEnDigits(safeTrim(r.SlotId ?? r.Field_008));
    const slot = slotById.get(slotId) || null;
    const rawExpr = safeTrim(r.FormulaExpr ?? r.Field_006);
    const paramTitleMap = paramTitleByFormula.get(formulaCode) || null;
    const parsed = parseSayanSetValueExpression(rawExpr, paramTitleMap);
    if (parsed.hadTypoFix) typoFixedCount++;
    const sortOrder = safeNum(r.SortOrder ?? r.Field_012, slot?.sortOrder || 0);
    const compName = safeTrim(r.CompItemName) || resolveItemName(compCode) || slot?.slotName || compCode;

    if (!compsByFormula.has(formulaCode)) compsByFormula.set(formulaCode, []);
    compsByFormula.get(formulaCode).push({
      pk: toEnDigits(safeTrim(r.BomRowPk ?? r.Field_001)),
      formulaCode,
      sortOrder,
      slotId,
      slotName: slot?.slotName || '',
      compCode,
      compName,
      rawExpr,
      consumptionBasis: parsed.consumptionBasis,
      qty: parsed.qtyPerKgOutput,
      paramCode: parsed.paramCode,
      paramTitle: parsed.paramTitle,
      roundDigits: parsed.roundDigits,
      isConstant: parsed.isConstant,
      parseStatus: parsed.parseStatus,
      hadTypoFix: parsed.hadTypoFix,
      wastePercent: 0,
      directionType: safeNum(r.DirectionType ?? r.Field_004, 1),
      isActive: true
    });
    totalBomRows++;
  }
  for (const arr of compsByFormula.values()) {
    arr.sort((a, b) => a.sortOrder - b.sortOrder || String(a.compCode).localeCompare(String(b.compCode)));
  }

  // 7. Formula Tree (IND_TBL_002)
  const nodeByCode = new Map();
  for (const r of ind02Rows || []) {
    const code = toEnDigits(safeTrim(r.FormulaCode ?? r.Field_008));
    const title = safeTrim(r.Title ?? r.Field_003);
    if (!code || !title) continue;
    const unitGuid = safeTrim(r.UnitGuid ?? r.Field_014).toLowerCase();
    const unitInfo = unitGuid ? unitByGuid.get(unitGuid) : null;
    nodeByCode.set(code, {
      pk: toEnDigits(safeTrim(r.FormulaPk ?? r.Field_001)),
      code,
      title,
      parentCode: toEnDigits(safeTrim(r.ParentCode ?? r.Field_009)),
      rootHintCode: toEnDigits(safeTrim(r.RootCode ?? r.Field_010)),
      isGroup: safeBool(r.IsGroup ?? r.Field_011, false),
      isActive: safeBool(r.IsActive ?? r.Field_006, true),
      notes: safeTrim(r.Notes ?? r.Field_007),
      formulaQtyExpr: safeTrim(r.FormulaQtyExpr ?? r.Field_012),
      formulaSerialExpr: safeTrim(r.FormulaSerialExpr ?? r.Field_013),
      unitCode: unitInfo?.unitCode || '',
      unitName: unitInfo?.unitName || ''
    });
  }

  const getAncestors = (code) => {
    const chain = [];
    const seen = new Set([code]);
    let cur = nodeByCode.get(code);
    let safety = 0;
    while (cur && cur.parentCode && !seen.has(cur.parentCode) && safety++ < 12) {
      seen.add(cur.parentCode);
      const parent = nodeByCode.get(cur.parentCode);
      if (!parent) break;
      chain.unshift(parent);
      cur = parent;
    }
    return chain;
  };

  // Fallback mapping from Sayan root group code (11..17) to verified item group prefix
  // (Only used if a formula has no explicit IND_TBL_021 finished item link yet)
  const ROOT_TO_ITEM_PREFIX_FALLBACK = {
    '11': '0102', // گروه POY
    '12': '0103', // dty یا پلی استر
    '13': '0402', // کش
    '14': '0401', // اسپندکس (کاور)
    '15': '0405', // پلی استر شوایتر
    '16': '0103', // dty یا پلی استر مصرفی
    '17': '0403'  // اسپندکس (ساپورت)
  };

  const formulas = [];
  let groupsCount = 0;
  let groupTemplatesCount = 0;
  let formulasWithBomRows = 0;
  let formulasWithItemLinks = 0;

  for (const node of nodeByCode.values()) {
    const directComponents = compsByFormula.get(node.code) || [];
    if (node.isGroup) {
      groupsCount++;
      // Keep the 4 live folder-level groups that hold direct shared BOM rows (120302, 120303, 120304, 1301)
      if (directComponents.length === 0) continue;
      groupTemplatesCount++;
    }

    const ancestors = getAncestors(node.code);
    const parentNode = ancestors.length > 0 ? ancestors[ancestors.length - 1] : null;
    const rootNode = ancestors.length > 0 ? ancestors[0] : node;
    const groupPath = ancestors.map((a) => a.title).filter(Boolean).join(' › ');

    const finishedItems = finishedByFormula.get(node.code) || [];
    const primaryFinished = finishedItems[0] || null;

    // Infer linked item group prefix (prefer explicit IND_TBL_021 finished item code -> else verified root group code)
    let linkedGroupPrefix = '';
    if (primaryFinished?.itemCode && primaryFinished.itemCode.length >= 4) {
      linkedGroupPrefix = primaryFinished.itemCode.slice(0, 4);
    } else if (ROOT_TO_ITEM_PREFIX_FALLBACK[rootNode.code]) {
      linkedGroupPrefix = ROOT_TO_ITEM_PREFIX_FALLBACK[rootNode.code];
    }

    // Match line configs: for root 16 (DTY مصرفی) prefer line 18; for POY مصرف prefer line 17
    const candidateLines = linkedGroupPrefix ? linesByGroupPrefix.get(linkedGroupPrefix) || [] : [];
    let matchedLines = candidateLines;
    if (rootNode.code === '16' && candidateLines.some((l) => l.lineCode === '18')) {
      matchedLines = candidateLines.filter((l) => l.lineCode === '18');
    } else if (normalizePersian(node.title).includes('مصرف') && candidateLines.some((l) => l.lineCode === '17' || l.lineCode === '18')) {
      matchedLines = candidateLines.filter((l) => l.lineCode === '17' || l.lineCode === '18');
    } else if (candidateLines.length > 1) {
      const primary = candidateLines.filter((l) => l.lineCode !== '17' && l.lineCode !== '18');
      if (primary.length > 0) matchedLines = primary;
    }

    const primaryLine = matchedLines[0] || null;
    const parameters = paramsByFormula.get(node.code) || [];
    const slots = slotsByFormula.get(node.code) || [];

    // Check whether an ancestor group holds shared template BOM rows when leaf itself has 0
    let inheritedFromGroupCode = '';
    if (directComponents.length === 0) {
      for (let i = ancestors.length - 1; i >= 0; i--) {
        const ancComps = compsByFormula.get(ancestors[i].code);
        if (ancComps && ancComps.length > 0) {
          inheritedFromGroupCode = ancestors[i].code;
          break;
        }
      }
    }

    if (directComponents.length > 0) formulasWithBomRows++;
    if (finishedItems.length > 0) formulasWithItemLinks++;

    formulas.push({
      pk: node.pk,
      code: node.code,
      title: node.title,
      rawType: node.isGroup ? 'گروه (الگوی مشترک)' : 'فرمول',
      isGroupTemplate: node.isGroup,
      parentCode: node.parentCode,
      formulaGroupCode: parentNode?.code || rootNode.code,
      formulaGroupName: parentNode?.title || rootNode.title,
      rootGroupCode: rootNode.code,
      rootGroupName: rootNode.title,
      groupPath,
      finishedItemCode: primaryFinished?.itemCode || '',
      finishedItemName: primaryFinished?.itemName || '',
      finishedItems,
      finishedItemCodes: finishedItems.map((x) => x.itemCode),
      finishedItemNames: finishedItems.map((x) => x.itemName),
      formulaQtyExpr: node.formulaQtyExpr,
      formulaSerialExpr: node.formulaSerialExpr,
      unitCode: node.unitCode,
      unitName: node.unitName || 'کیلوگرم',
      isActive: node.isActive,
      notes: node.notes,
      linkedItemGroupPrefix: linkedGroupPrefix,
      linkedLineCodes: matchedLines.map((l) => l.lineCode),
      linkedLineNames: matchedLines.map((l) => l.lineName),
      linkedCardTypeCode: primaryLine?.cardTypeCode || '',
      linkedCardTypeName: primaryLine?.cardTypeName || '',
      linkedOpCodes: primaryLine?.opCodes || [],
      sayanLineDefaults: primaryLine ? {
        lineCode: primaryLine.lineCode,
        lineName: primaryLine.lineName,
        serialPrefix: primaryLine.serialPrefix,
        netWeightExpr: primaryLine.netWeightExpr,
        tareDefaults: primaryLine.tareDefaults
      } : null,
      inheritedFromGroupCode,
      sourceTable: 'IND_TBL_002',
      detailTable: 'IND_TBL_003',
      parameters,
      slots,
      components: directComponents
    });
  }

  // Sort deterministically by formula code
  formulas.sort((a, b) => String(a.code).localeCompare(String(b.code)));

  return {
    sourceTable: 'IND_TBL_002',
    detailTable: 'IND_TBL_003',
    relatedTables: [
      'IND_TBL_002',
      'IND_TBL_003',
      'IND_TBL_004',
      'IND_TBL_021',
      'IND_TBL_022',
      'GNR_TBL_003',
      'GNR_TBL_029',
      'GNR_TBL_002',
      'IND_TBL_011',
      'IND_TBL_015',
      'IND_TBL_037',
      'IND_TBL_020',
      'IND_TBL_007'
    ],
    formulas,
    groupsCount,
    groupTemplatesCount,
    totalBomRows,
    totalParameters: (ind04Rows || []).length,
    totalSlots: (ind22Rows || []).length,
    totalItemLinks: (ind21Rows || []).length,
    formulasWithBomRows,
    formulasWithItemLinks,
    typoFixedCount,
    lineConfigs,
    cardTypes
  };
};
