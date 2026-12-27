import { querySayanDirect } from './sayan-parts-service.js';

/**
 * Sayan Live SQL Schema Discovery & Bidirectional Blueprint Generator
 *
 * Strictly READ-ONLY against Sayan SQL Server (`WITH (NOLOCK)` SELECT queries only).
 * CRITICAL GATEWAY GUARD: The SQL keyword `TABLE` is rejected by the Sayan SQL gateway,
 * so every discovery query uses `sys.objects` (`WHERE o.type = 'U'`), `sys.columns`,
 * `sys.foreign_keys`, and `sys.dm_db_partition_stats` without ever mentioning that word.
 */

export const SAYAN_DOMAIN_DEFS = {
  commodity_groups: {
    domain: 'commodity_groups',
    title: '۱. ساختار درختی گروه کالاها',
    delkamTargets: ['commodityGroups']
  },
  items: {
    domain: 'items',
    title: '۲. کالاها، کدینگ و بارکد',
    delkamTargets: ['items']
  },
  warehouses: {
    domain: 'warehouses',
    title: '۳. انبارها و قفسه/تخصیص',
    delkamTargets: ['warehouses', 'warehouseGroups']
  },
  warehouse_docs: {
    domain: 'warehouse_docs',
    title: '۴. اسناد و موجودی انبار',
    delkamTargets: ['warehouseDocuments', 'items.stockByWarehouse']
  },
  cartons_weighbridge: {
    domain: 'cartons_weighbridge',
    title: '۵. سریال کارتن‌ها، بارکد و باسکول تولید',
    delkamTargets: ['cartonLabels', 'nextSerialCounter']
  },
  production: {
    domain: 'production',
    title: '۶. خطوط تولید، BOM و اسناد تولید',
    delkamTargets: ['productionLines', 'boms', 'productionOrders', 'productionVouchers']
  },
  sales_orders_trade: {
    domain: 'sales_orders_trade',
    title: '۷. سفارشات، حواله‌ها و فاکتورهای خرید/فروش',
    delkamTargets: ['salesOrders', 'remittances', 'tradeDocs']
  },
  accounting: {
    domain: 'accounting',
    title: '۸. سرفصل‌های حسابداری، اشخاص و اسناد مالی',
    delkamTargets: ['chartOfAccounts', 'parties', 'vouchers']
  },
  treasury_cheques: {
    domain: 'treasury_cheques',
    title: '۹. خزانه‌داری، چک‌ها، صندوق و حساب‌های بانکی',
    delkamTargets: ['bankAccounts', 'chequeBooks', 'treasuryDocs']
  },
  payroll_fixed_assets: {
    domain: 'payroll_fixed_assets',
    title: '۱۰. حقوق و دستمزد و دارایی ثابت',
    delkamTargets: ['employees', 'payrollSlips', 'fixedAssets']
  },
  unmapped_other: {
    domain: 'unmapped_other',
    title: 'سایر جداول سیستمی و کمکی سایان',
    delkamTargets: []
  }
};

export const DELKAM_ARCHITECTURE_SUMMARY = [
  {
    stageId: 'commodity_groups',
    collection: 'commodityGroups',
    label: 'گروه‌بندی درختی کالاها',
    sectionKey: 'labels_warehouse',
    provenanceKey: 'id=grp_sayan_* | sayanOrigin=true'
  },
  {
    stageId: 'items',
    collection: 'items',
    label: 'فهرست کالاها و مواد',
    sectionKey: 'labels_warehouse',
    provenanceKey: 'id=itm_sayan_* | sayanOrigin=true'
  },
  {
    stageId: 'warehouses',
    collection: 'warehouses + warehouseGroups',
    label: 'انبارها و نوع کاربری',
    sectionKey: 'labels_warehouse',
    provenanceKey: 'id=wh_sayan_* | sayanOrigin=true'
  },
  {
    stageId: 'warehouse_docs',
    collection: 'warehouseDocuments',
    label: 'اسناد انبار و موجودی ۱۴۰۵',
    sectionKey: 'labels_warehouse',
    provenanceKey: 'sayanHeaderId + sayanFiscalYear + sayanSourceKey'
  },
  {
    stageId: 'cartons_weighbridge',
    collection: 'cartonLabels',
    label: 'لیبل و سریال کارتن‌ها و باسکول',
    sectionKey: 'labels_warehouse',
    provenanceKey: 'id=crt_sayan_* | sayanSourceKey'
  },
  {
    stageId: 'production',
    collection: 'productionLines + boms + productionVouchers',
    label: 'خطوط تولید، فرمول BOM و کارکرد تولید',
    sectionKey: 'production',
    provenanceKey: 'id=line_sayan_*/bom_sayan_*/pv_sayan_*'
  },
  {
    stageId: 'sales_orders_trade',
    collection: 'salesOrders + remittances + tradeDocs',
    label: 'سفارشات، حواله‌های خروج و فاکتورها',
    sectionKey: 'labels_warehouse',
    provenanceKey: 'id=ord_sayan_*/rem_sayan_*/td_sayan_* | sayanSourceKey'
  },
  {
    stageId: 'accounting',
    collection: 'chartOfAccounts + parties + vouchers',
    label: 'سرفصل‌ها، طرف‌حساب‌ها و اسناد حسابداری ۱۴۰۵',
    sectionKey: 'accounting',
    provenanceKey: 'sayanHeaderId + sayanVoucherTypeCode + totalDebit===totalCredit'
  },
  {
    stageId: 'treasury_cheques',
    collection: 'bankAccounts + chequeBooks + treasuryDocs',
    label: 'بانک‌ها، صندوق، دسته‌چک و اسناد خزانه',
    sectionKey: 'treasury',
    provenanceKey: 'id=bnk_sayan_*/chq_sayan_*/trs_sayan_* | sayanSourceKey'
  },
  {
    stageId: 'payroll_fixed_assets',
    collection: 'employees + payrollSlips + fixedAssets',
    label: 'پرونده پرسنل، فیش حقوق و اموال ثابت',
    sectionKey: 'payroll_assets',
    provenanceKey: 'id=emp_sayan_*/slp_sayan_*/ast_sayan_* | sayanSourceKey'
  }
];

const toEnDigits = (s) =>
  String(s ?? '')
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));

const safeTrim = (v) => (v === null || v === undefined ? '' : String(v).trim());

const normalizeQueryRows = (raw) => {
  if (Array.isArray(raw)) return raw;
  if (raw && Array.isArray(raw.recordset)) return raw.recordset;
  if (raw && Array.isArray(raw.rows)) return raw.rows;
  return [];
};

const FORBIDDEN_GATEWAY_TOKENS = /\b(TABLE|INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE|EXEC|EXECUTE|MERGE|GRANT|REVOKE)\b/i;

export const assertSafeSayanReadOnlySql = (sql) => {
  const s = String(sql || '');
  if (!/^\s*(SELECT|WITH)\b/i.test(s)) {
    throw new Error('فقط کوئری‌های خواندنی SELECT مجاز هستند.');
  }
  const match = s.match(FORBIDDEN_GATEWAY_TOKENS);
  if (match) {
    throw new Error(`کلیدواژه غیرمجاز در کوئری کشف سایان (${match[1]}).`);
  }
  return true;
};

const querySayanSafe = async (db, sql, timeoutMs = 35000) => {
  assertSafeSayanReadOnlySql(sql);
  const res = await querySayanDirect(db, sql, timeoutMs);
  return normalizeQueryRows(res);
};

export const SCHEMA_DISCOVERY_SQL = {
  objects: `
    SELECT
      o.object_id AS ObjectId,
      RTRIM(LTRIM(o.name)) AS ObjName,
      SCHEMA_NAME(o.schema_id) AS SchemaName,
      ISNULL(SUM(CASE WHEN p.index_id IN (0, 1) THEN p.row_count ELSE 0 END), 0) AS RowTotal
    FROM sys.objects o WITH (NOLOCK)
    LEFT JOIN sys.dm_db_partition_stats p WITH (NOLOCK) ON p.object_id = o.object_id
    WHERE o.type = 'U' AND o.is_ms_shipped = 0
    GROUP BY o.object_id, o.name, o.schema_id
    ORDER BY o.name
  `,
  columns: `
    SELECT
      RTRIM(LTRIM(o.name)) AS ObjName,
      c.column_id AS ColOrder,
      RTRIM(LTRIM(c.name)) AS ColName,
      TYPE_NAME(c.user_type_id) AS DataType,
      c.max_length AS MaxLen,
      c.is_nullable AS IsNullable,
      c.is_identity AS IsIdentity
    FROM sys.columns c WITH (NOLOCK)
    INNER JOIN sys.objects o WITH (NOLOCK) ON o.object_id = c.object_id
    WHERE o.type = 'U' AND o.is_ms_shipped = 0
    ORDER BY o.name, c.column_id
  `,
  foreignKeys: `
    SELECT
      RTRIM(LTRIM(fk.name)) AS FkName,
      RTRIM(LTRIM(po.name)) AS ParentObj,
      RTRIM(LTRIM(pc.name)) AS ParentCol,
      RTRIM(LTRIM(ro.name)) AS RefObj,
      RTRIM(LTRIM(rc.name)) AS RefCol
    FROM sys.foreign_key_columns fkc WITH (NOLOCK)
    INNER JOIN sys.foreign_keys fk WITH (NOLOCK) ON fk.object_id = fkc.constraint_object_id
    INNER JOIN sys.objects po WITH (NOLOCK) ON po.object_id = fkc.parent_object_id
    INNER JOIN sys.columns pc WITH (NOLOCK) ON pc.object_id = fkc.parent_object_id AND pc.column_id = fkc.parent_column_id
    INNER JOIN sys.objects ro WITH (NOLOCK) ON ro.object_id = fkc.referenced_object_id
    INNER JOIN sys.columns rc WITH (NOLOCK) ON rc.object_id = fkc.referenced_object_id AND rc.column_id = fkc.referenced_column_id
    ORDER BY po.name, fk.name
  `
};

export const classifySayanObjectDomain = (objName, columnNames = [], sampleRows = []) => {
  const n = String(objName || '').toUpperCase().trim();
  const sampleText = JSON.stringify(sampleRows || []).replace(/[\u064A]/g, '\u06CC').replace(/[\u0643]/g, '\u06A9');

  // Exact known tables first (verified directly against live LepanBaft!)
  if (n === 'GNR_TBL_003' || n === 'IND_TBL_002' || n === 'GNR_TBL_004' || n === 'GNR_TBL_006' || n === 'GNR_TBL_010' || n === 'GNR_TBL_016' || n === 'GNR_TBL_017' || n === 'GNR_TBL_021') return 'commodity_groups';
  if (n === 'GNR_TBL_002' || n === 'GNR_TBL_007' || n === 'GNR_TBL_015' || n === 'GNR_TBL_019' || n === 'GNR_TBL_028' || n === 'PRC_TBL_008') return 'items';
  if (n === 'STR_TBL_001' || n === 'STR_TBL_002' || n === 'STR_TBL_003' || n === 'STR_TBL_004' || n === 'STR_TBL_007' || n === 'STR_TBL_012' || n === 'STR_TBL_023' || n === 'STR_TBL_026' || n === 'STR_TBL_027') return 'warehouses';
  if (n === 'STR_TBL_006' || n === 'STR_TBL_010' || n === 'STR_TBL_011' || n === 'STR_TBL_016' || n === 'PRC_TBL_001' || n === 'PRC_TBL_003' || n === 'PRC_TBL_005' || n === 'PRC_TBL_011') return 'warehouse_docs';
  if (n === 'IND_TBL_032' || n === 'IND_TBL_033' || n === 'IND_TBL_034') return 'cartons_weighbridge';
  if (n === 'IND_TBL_003' || n === 'IND_TBL_004' || n === 'IND_TBL_005' || n === 'IND_TBL_006' || n === 'IND_TBL_007' || n === 'IND_TBL_010' || n === 'IND_TBL_011' || n === 'IND_TBL_015' || n === 'IND_TBL_020' || n === 'IND_TBL_021' || n === 'IND_TBL_022' || n === 'IND_TBL_028' || n === 'IND_TBL_037') return 'production';
  if (n === 'COM_TBL_008' || n === 'COM_TBL_009' || n === 'COM_TBL_010' || n === 'COM_TBL_014' || n === 'COM_TBL_019') return 'sales_orders_trade';
  if (n === 'BUR_TBL_003' || n === 'BUR_TBL_005' || n === 'BUR_TBL_010' || n === 'BUR_TBL_015') return 'treasury_cheques';
  if (
    n === 'ACT_TBL_001' || n === 'ACT_TBL_002' || n === 'ACT_TBL_003' ||
    n === 'ACT_TBL_004' || n === 'ACT_TBL_005' || n === 'ACT_TBL_006' ||
    n === 'ACT_TBL_007' || n === 'ACT_TBL_008' || n === 'ACT_TBL_009' ||
    n === 'ACT_TBL_011' || n === 'ACT_TBL_013' || n === 'ACT_TBL_015' ||
    n === 'ACT_TBL_022' || n === 'ACT_TBL_023' || n === 'ACT_TBL_024' ||
    n === 'GNR_TBL_001' || n === 'TBL_005'
  ) {
    return 'accounting';
  }

  // Carton/weighbridge inspection on IND_TBL_* or STR_TBL_*
  if (
    /CARTON|BARCODE|SERIAL|LABEL|SCALE|WEIGH|BASKOOL|PACK|LOT/i.test(n) ||
    ((n.startsWith('IND_TBL_') || n.startsWith('STR_TBL_')) && /(کارتن|بارکد|باسکول|سریال|لیبل|وزن خالص|توزین)/.test(sampleText))
  ) {
    return 'cartons_weighbridge';
  }

  // Sales / Orders / Remittances / Trade prefixes
  if (/^(SLS|SLG|SAL|TRD|COM|ORD|INV)_/i.test(n) || /ORDER|INVOICE|SALES|HAVALE|REMIT/i.test(n)) {
    return 'sales_orders_trade';
  }

  // Treasury / Cheques / Bank / Cash prefixes
  if (
    /^(BUR|TRS|TRE|CHQ|BNK|CSH|FIN)_/i.test(n) ||
    /CHEQUE|CHECK|TREASURY|BANK|CASHBOX|SAYAD/i.test(n) ||
    /(صیادی|چک دریافتی|چک پرداختی|خزانه|صندوق|شبا)/.test(sampleText)
  ) {
    return 'treasury_cheques';
  }

  // Payroll & Fixed Assets prefixes
  if (
    /^(PAY|PRS|EMP|HR|AST|FIX|DEP|SALR)_/i.test(n) ||
    /PAYROLL|EMPLOYEE|PERSONNEL|ASSET|DEPREC/i.test(n) ||
    /(پرسنلی|حقوق پایه|فیش حقوق|استهلاک|اموال|دارایی ثابت)/.test(sampleText)
  ) {
    return 'payroll_fixed_assets';
  }

  // Remaining IND/PRD/MFG tables -> Production
  if (/^(IND|PRD|MFG|BOM)_/i.test(n)) {
    return 'production';
  }

  // Remaining STR tables -> Warehouse docs
  if (/^STR_/i.test(n)) {
    return 'warehouse_docs';
  }

  // Remaining ACT/ACC tables -> Accounting
  if (/^(ACT|ACC|GL)_/i.test(n)) {
    return 'accounting';
  }

  // Heuristic for generic GNR_TBL_* tables by sample text
  if (/^GNR_/i.test(n)) {
    if (/(بانک|شعبه|صندوق|حساب بانکی)/.test(sampleText)) return 'treasury_cheques';
    if (/(پرسنل|کارمند|دپارتمان)/.test(sampleText)) return 'payroll_fixed_assets';
    return 'accounting';
  }

  void columnNames;
  return 'unmapped_other';
};

const pickSampleForColumn = (sampleRows = [], colName) => {
  for (const row of sampleRows) {
    const val = safeTrim(row?.[colName]);
    if (val) return val.slice(0, 60);
  }
  return '';
};

const findTableSamples = (tables = [], objName) => {
  const t = tables.find((x) => x.tableName.toUpperCase() === String(objName || '').toUpperCase());
  return t?.sampleRows || [];
};

const mkRule = (id, sayanTable, sayanColumn, delkamCollection, delkamField, delkamLabel, transformRule = 'direct', confidence = 'high', notes = '', sampleRows = []) => ({
  id,
  enabled: true,
  sayanTable,
  sayanColumn,
  sayanSample: pickSampleForColumn(sampleRows, sayanColumn) || '',
  delkamCollection,
  delkamField,
  delkamLabel,
  transformRule,
  confidence,
  notes
});

/**
 * Generates editable default bidirectional Sayan <-> Delkam field mappings across ALL 10 stages.
 */
export const buildDefaultMappingProfiles = (tables = []) => {
  const byDomain = (d) => tables.filter((t) => t.domain === d && t.rowCount > 0).sort((a, b) => b.rowCount - a.rowCount);

  const cartonCand = byDomain('cartons_weighbridge')[0];
  const salesCand = byDomain('sales_orders_trade')[0];
  const trsCand = byDomain('treasury_cheques')[0];
  const payCand = byDomain('payroll_fixed_assets').find((t) => /^(PAY|PRS|EMP|HR)/i.test(t.tableName)) || byDomain('payroll_fixed_assets')[0];
  const astCand = byDomain('payroll_fixed_assets').find((t) => /^(AST|FIX|DEP)/i.test(t.tableName));

  const profiles = {
    commodity_groups: {
      stageId: 'commodity_groups',
      activeFyOnly: false,
      notes: 'درخت رسمی گروه کالاهای سایان (GNR_TBL_003 + IND_TBL_002). جداول پایه تکمیلی شناسایی‌شده: GNR_TBL_010 (گروه اشخاص)، GNR_TBL_004 (گروه بانک/صندوق)، GNR_TBL_006 (شعب)، GNR_TBL_021 (ارزها)، GNR_TBL_017 (کشورها) و GNR_TBL_016 (شهرها).',
      fieldMappings: [
        mkRule('cg_code', 'GNR_TBL_003 / IND_TBL_002', 'Field_003 / Field_008', 'commodityGroups', 'code', 'کد گروه کالا', 'direct', 'high', 'کد عددی سلسله‌مراتبی (پیشوند ۲/۴/۶ رقمی)', findTableSamples(tables, 'GNR_TBL_003')),
        mkRule('cg_name', 'GNR_TBL_003 / IND_TBL_002', 'Field_008 / Field_003', 'commodityGroups', 'name', 'نام گروه کالا', 'direct', 'high', 'عنوان فارسی استاندارد', findTableSamples(tables, 'GNR_TBL_003')),
        mkRule('cg_parent', 'IND_TBL_002 / ACT_TBL_007', 'Field_009 / Field_004', 'commodityGroups', 'parentId', 'والد درختی', 'lookup_group', 'high', 'حفظ درخت سرگروه و زیرگروه')
      ]
    },
    items: {
      stageId: 'items',
      activeFyOnly: false,
      notes: 'مرجع قطعی کالاها GNR_TBL_003 (بدون استفاده از STR_TBL_004 که ماتریس دسترسی کاربران است و IND_TBL_022 که نام اسلات‌های BOM است) + غنی‌سازی کدفنی (GNR_TBL_019)، واحد اختصاصی کالا (GNR_TBL_028)، بارکد (GNR_TBL_007) و بهای تمام‌شده واقعی (PRC_TBL_008 کد ۱۱). جدول ویژگی‌های سفارشی GNR_TBL_015 (۲٬۳۴۲ ردیف) نیز شناسایی شده است.',
      fieldMappings: [
        mkRule('itm_code', 'GNR_TBL_003', 'Field_003 (ISNULL(Field_010,0)=0)', 'items', 'code', 'کد کالا', 'direct', 'high', 'مرجع اصلی کالاها در سایان؛ STR_TBL_004 ماتریس مجوز کاربران است', findTableSamples(tables, 'GNR_TBL_003')),
        mkRule('itm_name', 'GNR_TBL_003', 'Field_008', 'items', 'name', 'نام کالا', 'direct', 'high', '', findTableSamples(tables, 'GNR_TBL_003')),
        mkRule('itm_unit', 'GNR_TBL_003 / GNR_TBL_028 -> GNR_TBL_002', 'Field_007 / Field_004 -> Field_003', 'items', 'unit', 'واحد سنجش', 'direct', 'high'),
        mkRule('itm_tech', 'GNR_TBL_019', 'Field_005', 'items', 'technicalCode', 'کدفنی / پارت نامبر', 'direct', 'high', '۴٬۱۹۱ ردیف کدفنی قطعات و اقلام'),
        mkRule('itm_cost', 'PRC_TBL_008 (pCode=11)', 'Field_005', 'items', 'unitCost', 'بهای تمام‌شده واحد (ریال)', 'number_en', 'high', 'مرتبط با PRC_TBL_003/005'),
        mkRule('itm_group', 'IND_TBL_021 / پیشوند کد', 'Field_003', 'items', 'groupId', 'گروه متصل (مرحله ۱)', 'lookup_group', 'high'),
        mkRule('itm_barcode', 'GNR_TBL_007', 'Field_005', 'items', 'barcode', 'بارکد پیش‌فرض کالا', 'direct', 'medium')
      ]
    },
    warehouses: {
      stageId: 'warehouses',
      activeFyOnly: false,
      notes: 'خواندن همه انبارهای واقعی STR_TBL_001 به همراه تخصیص گروه‌ها و اقلام از STR_TBL_027. جداول تکمیلی انبار شناسایی‌شده: STR_TBL_004 (ماتریس دسترسی کاربران به انبارها، ۵۵۶ ردیف)، STR_TBL_023 (بستن دوره‌های انبار، ۵۰ ردیف)، STR_TBL_002/003/007/012/026.',
      fieldMappings: [
        mkRule('wh_code', 'STR_TBL_001', 'Field_003', 'warehouses', 'code', 'کد انبار', 'direct', 'high', '', findTableSamples(tables, 'STR_TBL_001')),
        mkRule('wh_name', 'STR_TBL_001', 'Field_004', 'warehouses', 'name', 'نام انبار', 'direct', 'high', '', findTableSamples(tables, 'STR_TBL_001')),
        mkRule('wh_active', 'STR_TBL_001', 'Field_006', 'warehouses', 'isActiveInSayan', 'وضعیت فعال', 'number_en', 'high'),
        mkRule('wh_assign', 'STR_TBL_027', 'Field_004 / Field_005', 'warehouses', 'assignedItemIds', 'اقلام و گروه‌های مجاز', 'lookup_warehouse', 'medium')
      ]
    },
    warehouse_docs: {
      stageId: 'warehouse_docs',
      activeFyOnly: true,
      notes: 'ورود کامل اسناد انبار سال مالی فعال (STR_TBL_010/011/006). جداول حسابداری انبار و بها شناسایی‌شده برای فاز تکمیلی: PRC_TBL_001/003 (۸۸ دوره بهای تمام‌شده)، PRC_TBL_005 (۲٬۰۱۶٬۲۷۶ ردیف گردش ریالی‌شده انبار)، PRC_TBL_011 (۱۳ فرمول بها) و STR_TBL_016 (۱۲٬۴۹۱ ردیف).',
      fieldMappings: [
        mkRule('whd_no', 'STR_TBL_010', 'Field_006 / Field_005', 'warehouseDocuments', 'docNo', 'شماره سند و آرشیو', 'serial_tag', 'high', 'ثبت در sayanHeaderId برای جلوگیری از تکرار', findTableSamples(tables, 'STR_TBL_010')),
        mkRule('whd_date', 'STR_TBL_010', 'Field_008', 'warehouseDocuments', 'dateJalali', 'تاریخ سند (شمسی)', 'jalali_date', 'high'),
        mkRule('whd_op', 'STR_TBL_010 -> STR_TBL_006', 'Field_009 / Field_010', 'warehouseDocuments', 'docType', 'نوع سند و جهت (+/-)', 'direct', 'high'),
        mkRule('whd_qty', 'STR_TBL_011', 'Field_006', 'warehouseDocuments', 'totalNetWeightKg', 'مقدار / وزن خالص', 'number_en', 'high'),
        mkRule('whd_prov', 'STR_TBL_010', 'Field_001 + Field_004', 'warehouseDocuments', 'sayanSourceKey', 'شناسه یکتای سایان ۱۴۰۵', 'serial_tag', 'high')
      ]
    },
    cartons_weighbridge: {
      stageId: 'cartons_weighbridge',
      sourceTableOverride: cartonCand?.tableName || '',
      activeFyOnly: true,
      notes: cartonCand
        ? `جدول «${cartonCand.tableName}» (${cartonCand.rowCount} ردیف) + کل بارکدهای کارتن در STR_TBL_011 (نام کالا از GNR_TBL_003). جداول واقعی لیبل تولید کشف‌شده: IND_TBL_032 (۲۹٬۹۹۴ هدر)، IND_TBL_033 (۲۳۱٬۳۶۳ ردیف لیبل شامل تعداد/وزن بوبین، وزن کارتن، سری ساخت و گرید) و IND_TBL_034 (۲٬۹۸۹٬۰۹۸ پارامتر).`
        : 'استخراج کامل بارکدها از STR_TBL_011 (نام کالا از GNR_TBL_003) + GNR_TBL_007. جداول لیبل باسکول خط تولید: IND_TBL_032/033/034.',
      fieldMappings: [
        mkRule('crt_serial', cartonCand?.tableName || 'STR_TBL_011', 'Field_028 / Field_011 (بارکد کارتن)', 'cartonLabels', 'serialNumber', 'شماره سریال / بارکد کارتن', 'serial_tag', 'high', 'استخراج کامل تمام هزاران بارکد کارتن با شناسه یکتای crt_sayan_*', cartonCand?.sampleRows),
        mkRule('crt_item', cartonCand?.tableName || 'STR_TBL_011 + GNR_TBL_003', 'Field_005 -> Field_008', 'cartonLabels', 'productCode', 'کد و نام واقعی کالا', 'direct', 'high'),
        mkRule('crt_gross', cartonCand?.tableName || 'STR_TBL_011 / STR_TBL_009', 'Field_031 / GrossWeight', 'cartonLabels', 'grossWeightKg', 'وزن ناخالص (Kg)', 'number_en', 'high'),
        mkRule('crt_net', cartonCand?.tableName || 'STR_TBL_011', 'Field_006', 'cartonLabels', 'netWeightKg', 'وزن خالص (Kg)', 'number_en', 'high'),
        mkRule('crt_lot', cartonCand?.tableName || 'STR_TBL_011 / STR_TBL_009', 'Field_031 / Lot / همبافت', 'cartonLabels', 'lotNumber', 'سری / پارت / همبافت (Lot)', 'direct', 'high'),
        mkRule('crt_date', cartonCand?.tableName || 'STR_TBL_010', 'Field_008', 'cartonLabels', 'createdDateJalali', 'تاریخ تولید / توزین', 'jalali_date', 'high')
      ]
    },
    production: {
      stageId: 'production',
      activeFyOnly: true,
      notes: 'استخراج مستقیم و کامل درخت فرمول‌های تولید (IND_TBL_002)، لیست مواد و فرمول‌های SETVALUE (IND_TBL_003)، پارامترهای [FP*] (IND_TBL_004)، اتصال کالاهای خروجی (IND_TBL_021)، اسلات‌های مواد (IND_TBL_022)، تنظیمات خطوط (IND_TBL_011/015/037/020/007)، نام کالاها (GNR_TBL_003) و اسناد واقعی تولید (STR_TBL_010 زیرسیستم ۴، شامل کد ۸۰ مصرف کش، بدون کسری/اضافی انبار ۸۳/۸۴). جداول کارت تولید برای فاز بعدی: IND_TBL_005 (۲۹٬۹۷۵ کارت)، IND_TBL_006 (۱٬۴۶۵٬۹۵۲ ردیف)، IND_TBL_010 (۲٬۱۱۸٬۳۴۴ پارامتر) و IND_TBL_028 (۱۲ فیلد پویا).',
      fieldMappings: [
        mkRule('prd_line_code', 'IND_TBL_011 + IND_TBL_037', 'Field_003 / کد خط و گروه کالایی', 'productionLines', 'code', 'کد واقعی خط تولید (۱۱..۱۸)', 'direct', 'high', 'نگاشت خط به گروه کالایی از IND_TBL_037 و نوع کارت از IND_TBL_007/020'),
        mkRule('prd_line_name', 'IND_TBL_011 + IND_TBL_015', 'Field_004 / [IN###] وزن‌های کسر ظرف', 'productionLines', 'name', 'عنوان خط و فرمول وزن خالص/ناخالص/سری ساخت', 'direct', 'high', 'شامل پیش‌فرض وزن بوبین، کارتن، پالت، صفحه، سر دوک و شرینگ هر خط'),
        mkRule('prd_bom_fin', 'IND_TBL_002 + IND_TBL_021 + GNR_TBL_003', 'Field_008 / Field_012 / Field_013 / Field_004', 'boms', 'finishedItemCode', 'فرمول تولید و کالاهای خروجی متصل', 'direct', 'high', '۲۸۶ فرمول (۲۸۲ برگ + ۴ قالب) + ۱۴۶ گروه درختی + اتصال کالا از IND_TBL_021'),
        mkRule('prd_bom_qty', 'IND_TBL_003 + IND_TBL_022 + IND_TBL_004', 'Field_009 / Field_006 (SETVALUE) / Field_008', 'boms', 'components', 'لیست مواد BOM، عبارات SETVALUE و پارامترهای [FP*]', 'number_en', 'high', '۱٬۴۴۴ ردیف مواد مصرفی و ۲٬۴۹۰ پارامتر [FP*]'),
        mkRule('prd_vch', 'STR_TBL_010 (Field_018=4) + STR_TBL_011', 'Field_005 / Field_006 (کدهای ۶۱..۸۰)', 'productionVouchers', 'totalNetWeightKg', 'اسناد تولید واقعی خطوط (بدون ۸۳/۸۴)', 'number_en', 'high')
      ]
    },
    sales_orders_trade: {
      stageId: 'sales_orders_trade',
      sourceTableOverride: salesCand?.tableName || '',
      activeFyOnly: true,
      notes:
        'استخراج کامل اسناد خرید و فروش (STR_TBL_010 زیرسیستم ۲)، حواله‌های خروج فروش انبار (زیرسیستم ۱ کد ۲۳ + STR_TBL_021) و سفارشات بازرگانی (زیرسیستم ۳ + STR_TBL_029). جداول تکمیلی شناسایی‌شده: COM_TBL_008 (۴۷ گروه فروش مثل اسپندکس)، COM_TBL_010 (۸۳ نگاشت گروه فروش به کالا)، COM_TBL_019 (۴۰ استان)، COM_TBL_009 و COM_TBL_014.',
      fieldMappings: [
        mkRule('sls_docno', 'STR_TBL_010 (Field_018 = 2)', 'Field_006 / Field_005', 'tradeDocs', 'docNo', 'شماره فاکتور و کد بایگانی خرید/فروش', 'serial_tag', 'high', 'استخراج ۱۰۰٪ اسناد بدون سقف ۵۰۰ ردیف با کلید یکتای td_sayan_*'),
        mkRule('sls_type', 'STR_TBL_010 -> STR_TBL_006 (Field_009 + Field_018)', 'کدهای ۱۱ تا ۱۸', 'tradeDocs', 'docType', 'تفکیک سرفصل‌ها (فروش، مرجوعی، خرید، خرید قطعات)', 'direct', 'high', 'تطبیق دقیق زیرسیستم ۲ برای جلوگیری از تداخل با اسناد انبار'),
        mkRule('sls_date', 'STR_TBL_010', 'Field_008', 'tradeDocs', 'dateJalali', 'تاریخ فاکتور / حواله / سفارش (شمسی)', 'jalali_date', 'high'),
        mkRule('sls_party', 'STR_TBL_010 -> GNR_TBL_001 + ACT_TBL_007', 'Field_010', 'tradeDocs', 'partyCode', 'طرف حساب (مشتری / تأمین‌کننده)', 'direct', 'high'),
        mkRule('sls_amt', 'STR_TBL_010 (Field_024/025/026/037/040) + STR_TBL_011', 'Field_007 (مبلغ کل ردیف) + مالیات و تخفیف', 'tradeDocs', 'netTotalAmount', 'مبلغ خالص قابل پرداخت (ریال) و وضعیت رسمی/غیررسمی', 'number_en', 'high', 'شامل تخفیف، ارزش افزوده و پارامتر ۳۳۶ از STR_TBL_013'),
        mkRule('sls_rem', 'STR_TBL_010 (Field_018 = 1, Field_009 = 23) + STR_TBL_021', 'Field_006 / Field_005', 'remittances', 'remittanceNo', 'حواله‌های خروج فروش (کد ۲۳) و اتصال به فاکتور', 'serial_tag', 'high', 'تشخیص خودکار حواله‌های فاکتورشده از در انتظار قیمت‌گذاری'),
        mkRule('sls_ord', 'STR_TBL_010 (Field_018 = 3 + کد ۱۱) + STR_TBL_029', 'Field_006 / Field_009', 'salesOrders', 'orderNo', 'پیش‌فاکتورها و سفارشات / درخواست‌های خرید', 'serial_tag', 'high', 'حذف اسناد حسابداری غیرمرتبط و خواندن مستقیم سفارشات واقعی')
      ]
    },
    accounting: {
      stageId: 'accounting',
      activeFyOnly: true,
      notes: 'انتقال کامل کدینگ ۳ لایه (ACT_TBL_001/002/003)، تفصیلی و اشخاص (ACT_TBL_007 + GNR_TBL_001) و تمام اسناد متوازن (ACT_TBL_008/009). جداول تکمیلی شناسایی‌شده: ACT_TBL_011 (۳ سال مالی و وضعیت بسته/باز)، ACT_TBL_013 (۵۶۶ قانون صدور سند خودکار به معین)، ACT_TBL_015 (۲۲۳)، ACT_TBL_022 (۳۶۷ تاریخ قفل)، ACT_TBL_023/024 (اسنپ‌شات افتتاحیه/اختتامیه ۷٬۵۷۲ ردیف) و TBL_005 (تنظیمات سیستم مثل لایه دارایی ۲۰).',
      fieldMappings: [
        mkRule('acc_group', 'ACT_TBL_001', 'Field_003 / Field_004', 'chartOfAccounts', 'code', 'کد و عنوان گروه حساب', 'direct', 'high', '', findTableSamples(tables, 'ACT_TBL_001')),
        mkRule('acc_kol', 'ACT_TBL_002', 'Field_003 / Field_005', 'chartOfAccounts', 'code', 'کد و عنوان حساب کل', 'direct', 'high', '', findTableSamples(tables, 'ACT_TBL_002')),
        mkRule('acc_moein', 'ACT_TBL_003', 'Field_003 / Field_005 / Field_006', 'chartOfAccounts', 'parentCode', 'حساب معین و اتصال به کل', 'direct', 'high', '', findTableSamples(tables, 'ACT_TBL_003')),
        mkRule('acc_tafsil', 'ACT_TBL_007 + GNR_TBL_001', 'Field_003 / Field_006', 'parties', 'tafziliCode', 'تفصیلی و مشخصات اشخاص', 'direct', 'high'),
        mkRule('acc_vch', 'ACT_TBL_008 + ACT_TBL_009', 'Field_006 / Field_009 / Field_010', 'vouchers', 'lines', 'ردیف‌های بدهکار و بستانکار متوازن', 'debit_credit_balance', 'high', 'کنترل توازن totalDebit === totalCredit')
      ]
    },
    treasury_cheques: {
      stageId: 'treasury_cheques',
      sourceTableOverride: trsCand?.tableName || 'BUR_TBL_008',
      activeFyOnly: true,
      notes:
        'استخراج کامل اسناد خزانه (BUR_TBL_004/008/009)، برگه‌های چک و صیادی (BUR_TBL_012)، دسته‌چک‌ها (BUR_TBL_011)، تنخواه‌داران (BUR_TBL_013) و مانده واقعی از ACT_TBL_007/010/009. جداول تکمیلی شناسایی‌شده: BUR_TBL_015 (۱۰۴ عنوان عملیات دریافت/پرداخت)، BUR_TBL_010 (۲٬۰۲۴ لینک تسویه خزانه به فاکتور/سند)، BUR_TBL_003/005 و GNR_TBL_004 (۴۴ گروه بانک/صندوق).',
      fieldMappings: [
        mkRule('trs_docno', 'BUR_TBL_008', 'Field_005 / Field_006 (کد بایگانی و شماره سند)', 'treasuryDocs', 'docNo', 'شماره سند و کد بایگانی خزانه', 'serial_tag', 'high', 'مطابق کل بایگانی اسناد خزانه سایان بدون سقف ۴۰۰ ردیف'),
        mkRule('trs_op', 'BUR_TBL_008 -> BUR_TBL_004', 'Field_009 (کد عملیات ۱۱..۴۶)', 'treasuryDocs', 'docType', 'نوع عملیات خزانه (دریافت، پرداخت، چک، تنخواه، تسویه)', 'direct', 'high', 'شامل تمام ۱۷ عملیات واقعی خزانه سایان'),
        mkRule('trs_party', 'BUR_TBL_008 -> GNR_TBL_001 + ACT_TBL_007', 'Field_010', 'treasuryDocs', 'partyName', 'طرف حساب واقعی (شخص / تفصیلی)', 'direct', 'high'),
        mkRule('trs_cheque', 'BUR_TBL_009 -> BUR_TBL_012', 'Field_005 (سریال) / Field_018 (صیادی) / Field_006 (سررسید)', 'treasuryDocs', 'chequeSerial', 'سریال چک، شناسه صیادی، سررسید و وضعیت وصول', 'direct', 'high'),
        mkRule('trs_amt', 'BUR_TBL_008 / BUR_TBL_009 / BUR_TBL_012', 'Field_025 / Field_006 / Field_013', 'treasuryDocs', 'amountRials', 'مبلغ سند / برگه چک (ریال)', 'number_en', 'high'),
        mkRule('trs_chqbook', 'BUR_TBL_011', 'Field_003 / Field_004 / Field_006 / Field_007', 'chequeBooks', 'fromSerial', 'معرفی دسته‌چک‌ها و سریال شروع/تعداد برگ', 'direct', 'high'),
        mkRule('trs_bank', 'ACT_TBL_007 + ACT_TBL_010/009 + BUR_TBL_013', 'Field_003 / Field_006 + مانده', 'bankAccounts', 'bankName', 'بانک‌ها، صندوق‌ها و تنخواه‌داران با مانده واقعی', 'direct', 'high')
      ]
    },
    payroll_fixed_assets: {
      stageId: 'payroll_fixed_assets',
      sourceTableOverride: payCand?.tableName || 'PAY_TBL_013',
      activeFyOnly: true,
      notes:
        'استخراج کامل از ماژول حقوق و دستمزد سایان: پرسنل (PAY_TBL_007 + GNR_TBL_001 + احکام PAY_TBL_008)، کارکردهای ماهانه (PAY_TBL_009)، فیش‌های محاسبه‌شده (PAY_TBL_013 + PAY_TBL_015) و دارایی‌های ثابت (ACT_TBL_007/010/009). جداول تکمیلی شناسایی‌شده: PAY_TBL_002 (۲۰۲ تعریف آیتم حقوقی)، PAY_TBL_005/012 (جداول و پله‌های مالیاتی ۱۴۰۳–۱۴۰۵)، PAY_TBL_010 (۱۲٬۷۲۴ ردیف حکم)، PAY_TBL_014 (۴۵۰٬۱۵۷ ریز اقلام فیش)، PAY_TBL_016 (وام)، PAY_TBL_022 (شیفت‌ها)، PAY_TBL_026 (فایل بانک)، PAY_TBL_027 (۶٬۵۹۱ تردد/اضافه‌کار/مرخصی) و PAY_TBL_033 (۸ نسخه قوانین کار از جمله ۱۴۰۵).',
      fieldMappings: [
        mkRule('pay_emp_code', 'PAY_TBL_007 + GNR_TBL_001', 'Field_004 (کد پرسنلی) / Field_003 (کد شخص)', 'employees', 'personnelCode', 'کد پرسنلی، کد ملی و وضعیت فعال', 'direct', 'high', 'مطابق لیست واقعی کارمندان سایان (بدون محدودیت ۴۰۰ ردیف)'),
        mkRule('pay_emp_ruling', 'PAY_TBL_008 + PAY_TBL_001/003/004/006', 'Field_025 (حکم) / محل خدمت / شغل / بیمه', 'employees', 'baseSalaryRials', 'حکم کارگزینی، شغل، محل خدمت و دستمزد روزانه', 'number_en', 'high'),
        mkRule('pay_period', 'PAY_TBL_013 + PAY_TBL_015 + PAY_TBL_009', 'Field_014 (دوره ماهانه) + کارکرد ماه', 'payrollSlips', 'yearMonth', 'سال/ماه و کارکرد ماهانه پرسنل', 'jalali_date', 'high', 'استخراج تمام فیش‌های ماهانه تمام ماه‌های سال مالی'),
        mkRule('pay_slip_net', 'PAY_TBL_013', 'Field_006 (ناخالص) / Field_007 (کسورات) / Field_008 (خالص) / Field_015 (ریز اقلام)', 'payrollSlips', 'netPayableRials', 'ریز کامل حقوق، اضافه‌کار، کارانه، بیمه، مالیات و خالص پرداختی', 'number_en', 'high'),
        mkRule('ast_code', 'ACT_TBL_007 + TBL_005 (لایه دارایی) / ACT_TBL_004', 'Field_003 / Field_006 (حذف لایه ۱۷ قطعات)', 'fixedAssets', 'title', 'عنوان دارایی ثابت / ماشین‌آلات واقعی', 'direct', 'high'),
        mkRule('ast_cost', 'ACT_TBL_010 + ACT_TBL_009', 'Field_010 -> SUM(Field_009 / Field_010)', 'fixedAssets', 'costRials', 'بهای تمام‌شده و ارزش دفتری واقعی (ریال)', 'number_en', 'high', 'محاسبه دقیق از جدول واسط تفصیلی ACT_TBL_010')
      ]
    }
  };

  return profiles;
};

export const detectSchemaQuestions = (tables = [], foreignKeys = []) => {
  const questions = [];

  const gnr03 = tables.find((t) => t.tableName.toUpperCase() === 'GNR_TBL_003');
  const ind02 = tables.find((t) => t.tableName.toUpperCase() === 'IND_TBL_002');
  if (gnr03 && ind02 && gnr03.rowCount > 0 && ind02.rowCount > 0) {
    questions.push({
      id: 'q_group_tree_source',
      stageId: 'commodity_groups',
      severity: 'info',
      question: `در دیتابیس سایان هم جدول کدینگ کالایی GNR_TBL_003 (${gnr03.rowCount} ردیف) و هم درخت صنعتی IND_TBL_002 (${ind02.rowCount} ردیف) پر هستند؛ کدام درخت پایه مرحله ۱ باشد؟`,
      suggestedAnswer: 'auto',
      options: [
        { value: 'auto', label: 'انتخاب هوشمند بهترین درخت چندسطحی (پیشنهادی)' },
        { value: 'gnr03_coding', label: 'فقط کدینگ ۲/۴/۶ رقمی GNR_TBL_003' },
        { value: 'ind02_tree', label: 'فقط درخت صنعتی IND_TBL_002' }
      ]
    });
  }

  const trsTables = tables.filter((t) => t.domain === 'treasury_cheques' && t.rowCount > 0);
  questions.push({
    id: 'q_treasury_source',
    stageId: 'treasury_cheques',
    severity: trsTables.length > 0 ? 'info' : 'warning',
    question:
      trsTables.length > 0
        ? `در بخش خزانه جدول‌های ${trsTables.map((t) => `${t.tableName}(${t.rowCount})`).join('، ')} کشف شد؛ چک‌ها و حساب‌ها با تفصیلی مالی تطبیق داده شوند؟`
        : 'در پایگاه داده فعلی جدول مجزای خزانه (TRS_TBL_*) پر دیده نشد؛ استخراج بانک‌ها، صندوق و برگه چک از تفصیلی‌ها (ACT_TBL_007) و اسناد خزانه (ACT_TBL_008/009) انجام شود؟',
    suggestedAnswer: trsTables.length > 0 ? 'dedicated_plus_act' : 'act_derived',
    options: [
      { value: 'dedicated_plus_act', label: 'ادغام جداول اختصاصی خزانه + سرفصل‌های بانکی مالی' },
      { value: 'act_derived', label: 'استخراج خزانه و چک‌ها از تفصیلی و اسناد حسابداری ۱۴۰۵' }
    ]
  });

  const payTables = tables.filter((t) => t.domain === 'payroll_fixed_assets' && t.rowCount > 0);
  questions.push({
    id: 'q_payroll_assets_source',
    stageId: 'payroll_fixed_assets',
    severity: payTables.length > 0 ? 'info' : 'warning',
    question:
      payTables.length > 0
        ? `جداول حقوق/دارایی (${payTables.map((t) => `${t.tableName}(${t.rowCount})`).join('، ')}) شناسایی شدند؛ نحوه ورود را مشخص کنید:`
        : 'جدول اختصاصی حقوق یا دارایی پر یافت نشد؛ پرسنل از GNR_TBL_001/ACT_TBL_007 و دارایی‌های ثابت از کدینگ اموال مالی استخراج شوند؟',
    suggestedAnswer: 'hybrid_provenance',
    options: [
      { value: 'hybrid_provenance', label: 'استخراج خودکار از جداول کشف‌شده + اشخاص و اموال مالی' },
      { value: 'manual_skip', label: 'فعلاً فقط لیست پرسنل استخراج شود' }
    ]
  });

  questions.push({
    id: 'q_1405_anti_double_count',
    stageId: 'accounting',
    severity: 'info',
    question: `با توجه به ${foreignKeys.length} ارتباط کشف‌شده و قانون عدم دوباره‌شماری سال ۱۴۰۵، روش برخورد با اسناد تکراری هنگام بازتایید مراحل چیست؟`,
    suggestedAnswer: 'provenance_idempotent',
    options: [
      { value: 'provenance_idempotent', label: 'شناسه یکتای سایان (sayanSourceKey) — جایگزینی امن رکوردهای سایان و حفظ رکوردهای دستی دلکام' },
      { value: 'skip_existing', label: 'صرفاً رکوردهای جدید با شماره سند ناموجود اضافه شوند' }
    ]
  });

  return questions;
};

/**
 * Pure Blueprint Builder (exported cleanly for deterministic offline unit testing & PoC!)
 */
export const buildSayanSchemaBlueprint = ({
  objectRows = [],
  columnRows = [],
  fkRows = [],
  sampleRowsByTable = {},
  fyCode = 4,
  fiscalYearShamsi = '1405',
  scannedBy = 'مدیر سیستم'
}) => {
  const colsByTable = new Map();
  for (const c of columnRows || []) {
    const tName = safeTrim(c.ObjName);
    if (!tName) continue;
    if (!colsByTable.has(tName)) colsByTable.set(tName, []);
    colsByTable.get(tName).push({
      name: safeTrim(c.ColName),
      dataType: safeTrim(c.DataType),
      maxLength: Number(c.MaxLen || 0),
      isNullable: Boolean(c.IsNullable),
      isIdentity: Boolean(c.IsIdentity),
      sampleValues: []
    });
  }

  const tables = [];
  for (const o of objectRows || []) {
    const tableName = safeTrim(o.ObjName);
    if (!tableName) continue;
    const schemaName = safeTrim(o.SchemaName) || 'dbo';
    const rowCount = Number(o.RowTotal || 0);
    const cols = colsByTable.get(tableName) || [];
    const sampleRows = Array.isArray(sampleRowsByTable[tableName]) ? sampleRowsByTable[tableName] : [];
    const colNames = cols.map((c) => c.name);

    // Attach 1-2 concrete non-empty sample values per column
    for (const col of cols) {
      const vals = [];
      for (const sr of sampleRows) {
        const sv = safeTrim(sr?.[col.name]);
        if (sv && !vals.includes(sv)) vals.push(sv.slice(0, 50));
        if (vals.length >= 2) break;
      }
      col.sampleValues = vals;
    }

    const domain = classifySayanObjectDomain(tableName, colNames, sampleRows);
    const domDef = SAYAN_DOMAIN_DEFS[domain] || SAYAN_DOMAIN_DEFS.unmapped_other;
    tables.push({
      schemaName,
      tableName,
      domain,
      domainTitle: domDef.title,
      rowCount,
      columnCount: cols.length,
      columns: cols,
      sampleRows,
      delkamTargets: domDef.delkamTargets
    });
  }

  tables.sort((a, b) => b.rowCount - a.rowCount || a.tableName.localeCompare(b.tableName));

  const foreignKeys = (fkRows || []).map((fk) => ({
    fkName: safeTrim(fk.FkName),
    parentTable: safeTrim(fk.ParentObj),
    parentColumn: safeTrim(fk.ParentCol),
    refTable: safeTrim(fk.RefObj),
    refColumn: safeTrim(fk.RefCol)
  }));

  const domainSummary = {};
  for (const [domKey, def] of Object.entries(SAYAN_DOMAIN_DEFS)) {
    const matching = tables.filter((t) => t.domain === domKey);
    domainSummary[domKey] = {
      domain: domKey,
      title: def.title,
      tablesCount: matching.length,
      nonEmptyCount: matching.filter((t) => t.rowCount > 0).length,
      totalRows: matching.reduce((acc, t) => acc + t.rowCount, 0),
      delkamTargets: def.delkamTargets
    };
  }

  const defaultMappingProfiles = buildDefaultMappingProfiles(tables);
  const questionsForUser = detectSchemaQuestions(tables, foreignKeys);

  return {
    scannedAt: Date.now(),
    scannedBy,
    fiscalYearCode: Number(fyCode || 4),
    fiscalYearShamsi,
    totalTables: tables.length,
    nonEmptyTables: tables.filter((t) => t.rowCount > 0).length,
    totalRows: tables.reduce((acc, t) => acc + t.rowCount, 0),
    foreignKeysCount: foreignKeys.length,
    tables,
    foreignKeys,
    domainSummary,
    delkamArchitectureSummary: DELKAM_ARCHITECTURE_SUMMARY,
    questionsForUser,
    defaultMappingProfiles
  };
};

/**
 * Runs live read-only schema & sample discovery against Sayan SQL Server.
 */
export const discoverLiveSayanSchemaBlueprint = async ({
  db,
  fyCode = 4,
  fiscalYearShamsi = '1405',
  scannedBy = 'مدیر سیستم'
}) => {
  const [objectRows, columnRows, fkRows] = await Promise.all([
    querySayanSafe(db, SCHEMA_DISCOVERY_SQL.objects, 30000),
    querySayanSafe(db, SCHEMA_DISCOVERY_SQL.columns, 35000).catch(() => []),
    querySayanSafe(db, SCHEMA_DISCOVERY_SQL.foreignKeys, 25000).catch(() => [])
  ]);

  // Safely fetch TOP 3 sample rows from BOTH small lookup/master tables (e.g. 8-row IND_TBL_* lines, STR_TBL_001/006) AND high-volume transactional tables
  const allNonEmpty = (objectRows || [])
    .filter((o) => Number(o.RowTotal || 0) > 0 && /^[A-Za-z0-9_]{1,128}$/.test(safeTrim(o.ObjName)));

  const isMasterOrCoreTable = (name) =>
    /^(IND|PRD|PLN|BOM)_TBL_/i.test(name) ||
    /^(STR|ACT|GNR)_TBL_00[1-9]$/i.test(name) ||
    /^(STR|ACT|GNR)_TBL_0[12][0-9]$/i.test(name) ||
    /^(SLS|SLG|SAL|TRS|TRE|CHQ|BNK|PAY|PRS|EMP|AST|FIX)_/i.test(name);

  const masterAndDomainSmall = allNonEmpty
    .filter((o) => isMasterOrCoreTable(safeTrim(o.ObjName).toUpperCase()))
    .sort((a, b) => a.ObjName.localeCompare(b.ObjName))
    .slice(0, 100);

  const largestTables = allNonEmpty
    .slice()
    .sort((a, b) => Number(b.RowTotal || 0) - Number(a.RowTotal || 0))
    .slice(0, 30);

  const seenSampleNames = new Set();
  const nonEmpty = [];
  for (const item of [...masterAndDomainSmall, ...largestTables]) {
    const k = safeTrim(item.ObjName).toUpperCase();
    if (!seenSampleNames.has(k)) {
      seenSampleNames.add(k);
      nonEmpty.push(item);
    }
    if (nonEmpty.length >= 130) break;
  }

  const colsByName = new Map();
  for (const c of columnRows || []) {
    const tn = safeTrim(c.ObjName);
    if (!colsByName.has(tn)) colsByName.set(tn, []);
    colsByName.get(tn).push(c);
  }

  const sampleRowsByTable = {};
  for (const obj of nonEmpty) {
    const objName = safeTrim(obj.ObjName);
    const schemaName = /^[A-Za-z0-9_]{1,64}$/.test(safeTrim(obj.SchemaName)) ? safeTrim(obj.SchemaName) : 'dbo';
    const objCols = (colsByName.get(objName) || [])
      .filter((c) => !/image|varbinary|binary|xml|text/i.test(safeTrim(c.DataType)))
      .slice(0, 20);
    const colListSql =
      objCols.length > 0
        ? objCols.map((c) => `LEFT(CAST([${c.ColName.replace(/[\[\]]/g, '')}] AS NVARCHAR(120)), 80) AS [${c.ColName.replace(/[\[\]]/g, '')}]`).join(', ')
        : '*';
    try {
      const sampleSql = `SELECT TOP 3 ${colListSql} FROM [${schemaName}].[${objName}] WITH (NOLOCK)`;
      const sRows = await querySayanSafe(db, sampleSql, 10000);
      sampleRowsByTable[objName] = (sRows || []).map((row) => {
        const clean = {};
        for (const [k, v] of Object.entries(row || {})) {
          clean[k] = v === null || v === undefined ? '' : toEnDigits(String(v)).slice(0, 80);
        }
        return clean;
      });
    } catch {
      sampleRowsByTable[objName] = [];
    }
  }

  return buildSayanSchemaBlueprint({
    objectRows,
    columnRows,
    fkRows,
    sampleRowsByTable,
    fyCode,
    fiscalYearShamsi,
    scannedBy
  });
};

/**
 * Formats downloadable Blueprint Report (JSON or formatted Persian TXT/Markdown).
 */
export const formatSchemaBlueprintReport = (blueprint, format = 'txt') => {
  if (!blueprint) {
    throw new Error('هنوز اسکن ساختار دیتابیس سایان برای این شرکت انجام نشده است.');
  }
  if (format === 'json') {
    return {
      filename: `sayan-delkam-schema-blueprint-${blueprint.fiscalYearShamsi || '1405'}.json`,
      contentType: 'application/json; charset=utf-8',
      body: JSON.stringify(blueprint, null, 2)
    };
  }

  const lines = [];
  lines.push('====================================================================');
  lines.push('گزارش کشف ساختار زنده دیتابیس سایان و نقشه تطبیق دوطرفه با دلکام');
  lines.push(`تاریخ اسکن: ${new Date(blueprint.scannedAt || Date.now()).toLocaleString('fa-IR')}`);
  lines.push(`سال مالی فعال: ${blueprint.fiscalYearShamsi} (کد ${blueprint.fiscalYearCode})`);
  lines.push(`تعداد کل جداول: ${blueprint.totalTables} | دارای داده: ${blueprint.nonEmptyTables} | کل رکوردها: ${Number(blueprint.totalRows || 0).toLocaleString('en-US')} | کلیدهای خارجی: ${blueprint.foreignKeysCount}`);
  lines.push('====================================================================');
  lines.push('');
  lines.push('--- ۱. نقشه ۱۰ مرحله‌ای معماری دلکام در برابر حوزه‌های سایان ---');
  for (const dom of Object.values(blueprint.domainSummary || {})) {
    lines.push(`• ${dom.title}`);
    lines.push(`  جداول سایان: ${dom.tablesCount} (دارای داده: ${dom.nonEmptyCount}, رکورد: ${Number(dom.totalRows || 0).toLocaleString('en-US')})  -->  مقصد در دلکام: ${dom.delkamTargets.join(', ') || 'ندارد'}`);
  }
  lines.push('');
  lines.push('--- ۲. جزئیات جداول دارای داده در سایان ---');
  for (const t of (blueprint.tables || []).filter((x) => x.rowCount > 0)) {
    const colPreview = (t.columns || [])
      .slice(0, 8)
      .map((c) => `${c.name}(${c.dataType}${c.sampleValues?.[0] ? `="${c.sampleValues[0]}"` : ''})`)
      .join(', ');
    lines.push(`[${t.tableName}] (${t.domainTitle}) — ${t.rowCount} ردیف، ${t.columnCount} ستون`);
    if (colPreview) lines.push(`   ستون‌ها: ${colPreview}`);
  }
  lines.push('');
  lines.push('--- ۳. روابط کلید خارجی کشف‌شده (Foreign Keys) ---');
  if ((blueprint.foreignKeys || []).length === 0) {
    lines.push('• در دیتابیس سایان FK صریح محدودی تعریف شده و روابط بیشتر منطقی روی کدینگ Field_* است.');
  } else {
    for (const fk of blueprint.foreignKeys.slice(0, 80)) {
      lines.push(`• ${fk.parentTable}.${fk.parentColumn} -> ${fk.refTable}.${fk.refColumn} (${fk.fkName})`);
    }
  }
  lines.push('');
  lines.push('--- ۴. ابهام‌ها و سوالات تاییدی قبل از ثبت نهایی ---');
  for (const q of blueprint.questionsForUser || []) {
    lines.push(`? [${q.stageId}] ${q.question}`);
    lines.push(`  پیشنهاد سیستم: ${q.suggestedAnswer}`);
  }

  return {
    filename: `sayan-delkam-schema-blueprint-${blueprint.fiscalYearShamsi || '1405'}.txt`,
    contentType: 'text/plain; charset=utf-8',
    body: lines.join('\n')
  };
};
