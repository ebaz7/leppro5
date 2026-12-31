import zlib from 'zlib';
import { sanitizeErpStateCollections, prunePollutedAndUnusedSeedData } from './erp-state-sanitizer.js';
import { recordDbError, recordSlowDbQuery } from './diagnostic-logger.js';

const resolveFastPgHost = (rawHost) => {
  const h = String(rawHost || '').trim();
  return h.toLowerCase() === 'localhost' ? '127.0.0.1' : h;
};

let Pool = null;
let drizzle = null;
let eq, and, inArray, drizzleSql, desc;
let bigint, boolean, doublePrecision, integer, jsonb, pgTable, primaryKey, text, timestamp;
let pgModulesLoaded = false;

try {
  const pgMod = await import('pg');
  const drizzleNodeMod = await import('drizzle-orm/node-postgres');
  const drizzleOrmMod = await import('drizzle-orm');
  const pgCoreMod = await import('drizzle-orm/pg-core');
  Pool = pgMod.Pool || pgMod.default?.Pool;
  drizzle = drizzleNodeMod.drizzle;
  eq = drizzleOrmMod.eq;
  and = drizzleOrmMod.and;
  inArray = drizzleOrmMod.inArray;
  drizzleSql = drizzleOrmMod.sql;
  desc = drizzleOrmMod.desc;
  bigint = pgCoreMod.bigint;
  boolean = pgCoreMod.boolean;
  doublePrecision = pgCoreMod.doublePrecision;
  integer = pgCoreMod.integer;
  jsonb = pgCoreMod.jsonb;
  pgTable = pgCoreMod.pgTable;
  primaryKey = pgCoreMod.primaryKey;
  text = pgCoreMod.text;
  timestamp = pgCoreMod.timestamp;
  pgModulesLoaded = Boolean(Pool && drizzle && pgTable);
} catch {
  pgModulesLoaded = false;
}

const noopTable = () => null;
const defTable = (...args) => (pgTable ? pgTable(...args) : noopTable());

// Mirror exact PostgreSQL tables from src/db/schema.ts for native Node ESM runtime
export const erpCompanies = pgModulesLoaded
  ? pgTable('erp_companies', {
      companyId: text('company_id').primaryKey(),
      companyName: text('company_name').notNull(),
      activeFiscalYear: text('active_fiscal_year').notNull().default('1405'),
      fiscalYears: jsonb('fiscal_years').notNull().default(['1405', '1404', '1403']),
      nextCartonSeq: integer('next_carton_seq').notNull().default(10001),
      nextVoucherNo: integer('next_voucher_no').notNull().default(1),
      cutoverConfig: jsonb('cutover_config').notNull().default({}),
      labelTemplateConfig: jsonb('label_template_config').notNull().default({}),
      scaleConfig: jsonb('scale_config').notNull().default({}),
      revision: integer('revision').notNull().default(1),
      updatedAt: timestamp('updated_at').defaultNow().notNull(),
    })
  : null;

export const erpProductionLines = pgModulesLoaded
  ? pgTable(
      'erp_production_lines',
      {
        companyId: text('company_id').notNull(),
        id: text('id').notNull(),
        code: text('code').notNull().default(''),
        name: text('name').notNull(),
        machineType: text('machine_type').notNull().default(''),
        supervisorName: text('supervisor_name').notNull().default(''),
        isActive: boolean('is_active').notNull().default(true),
        notes: text('notes').notNull().default(''),
        extra: jsonb('extra').notNull().default({}),
        updatedAt: timestamp('updated_at').defaultNow().notNull(),
      },
      (t) => [primaryKey({ columns: [t.companyId, t.id] })]
    )
  : null;

export const erpCommodityGroups = pgModulesLoaded
  ? pgTable(
      'erp_commodity_groups',
      {
        companyId: text('company_id').notNull(),
        id: text('id').notNull(),
        code: text('code').notNull().default(''),
        name: text('name').notNull(),
        parentId: text('parent_id'),
        isActive: boolean('is_active').notNull().default(true),
        description: text('description').notNull().default(''),
        extra: jsonb('extra').notNull().default({}),
        updatedAt: timestamp('updated_at').defaultNow().notNull(),
      },
      (t) => [primaryKey({ columns: [t.companyId, t.id] })]
    )
  : null;

export const erpWarehouses = pgModulesLoaded
  ? pgTable(
      'erp_warehouses',
      {
        companyId: text('company_id').notNull(),
        id: text('id').notNull(),
        code: text('code').notNull().default(''),
        name: text('name').notNull(),
        warehouseType: text('warehouse_type').notNull().default('GENERAL'),
        location: text('location').notNull().default(''),
        managerName: text('manager_name').notNull().default(''),
        assignedGroupIds: jsonb('assigned_group_ids').notNull().default([]),
        assignedItemIds: jsonb('assigned_item_ids').notNull().default([]),
        extra: jsonb('extra').notNull().default({}),
        updatedAt: timestamp('updated_at').defaultNow().notNull(),
      },
      (t) => [primaryKey({ columns: [t.companyId, t.id] })]
    )
  : null;

export const erpItems = pgModulesLoaded
  ? pgTable(
      'erp_items',
      {
        companyId: text('company_id').notNull(),
        id: text('id').notNull(),
        code: text('code').notNull().default(''),
        name: text('name').notNull(),
        category: text('category').notNull().default('FINISHED_YARN'),
        groupId: text('group_id'),
        groupName: text('group_name').notNull().default(''),
        unit: text('unit').notNull().default('کیلوگرم'),
        warehouseId: text('warehouse_id').notNull().default(''),
        stockQty: doublePrecision('stock_qty').notNull().default(0),
        unitCost: doublePrecision('unit_cost').notNull().default(0),
        salesPrice: doublePrecision('sales_price').notNull().default(0),
        yarnCount: text('yarn_count').notNull().default(''),
        colorCode: text('color_code').notNull().default(''),
        colorName: text('color_name').notNull().default(''),
        grade: text('grade').notNull().default('A'),
        coneWeightGrams: doublePrecision('cone_weight_grams').notNull().default(110),
        cartonWeightGrams: doublePrecision('carton_weight_grams').notNull().default(1450),
        defaultConesPerCarton: integer('default_cones_per_carton').notNull().default(6),
        isActive: boolean('is_active').notNull().default(true),
        isTareLocked: boolean('is_tare_locked').notNull().default(false),
        extra: jsonb('extra').notNull().default({}),
        updatedAt: timestamp('updated_at').defaultNow().notNull(),
      },
      (t) => [primaryKey({ columns: [t.companyId, t.id] })]
    )
  : null;

export const erpBoms = pgModulesLoaded
  ? pgTable(
      'erp_boms',
      {
        companyId: text('company_id').notNull(),
        id: text('id').notNull(),
        code: text('code').notNull().default(''),
        title: text('title').notNull().default(''),
        finishedItemId: text('finished_item_id').notNull().default(''),
        finishedItemCode: text('finished_item_code').notNull().default(''),
        finishedItemName: text('finished_item_name').notNull().default(''),
        version: text('version').notNull().default('1.0'),
        wastePercent: doublePrecision('waste_percent').notNull().default(0),
        directLaborPerKg: doublePrecision('direct_labor_per_kg').notNull().default(0),
        factoryOverheadPerKg: doublePrecision('factory_overhead_per_kg').notNull().default(0),
        components: jsonb('components').notNull().default([]),
        status: text('status').notNull().default('ACTIVE'),
        totalCostPerKg: doublePrecision('total_cost_per_kg').notNull().default(0),
        extra: jsonb('extra').notNull().default({}),
        updatedAt: timestamp('updated_at').defaultNow().notNull(),
      },
      (t) => [primaryKey({ columns: [t.companyId, t.id] })]
    )
  : null;

export const erpProductionOrders = pgModulesLoaded
  ? pgTable(
      'erp_production_orders',
      {
        companyId: text('company_id').notNull(),
        id: text('id').notNull(),
        orderNo: text('order_no').notNull().default(''),
        dateJalali: text('date_jalali').notNull().default(''),
        machineCode: text('machine_code').notNull().default(''),
        shift: text('shift').notNull().default(''),
        supervisorName: text('supervisor_name').notNull().default(''),
        productId: text('product_id').notNull().default(''),
        productName: text('product_name').notNull().default(''),
        lotNumber: text('lot_number').notNull().default(''),
        targetQtyKg: doublePrecision('target_qty_kg').notNull().default(0),
        producedQtyKg: doublePrecision('produced_qty_kg').notNull().default(0),
        wasteQtyKg: doublePrecision('waste_qty_kg').notNull().default(0),
        status: text('status').notNull().default('IN_PROGRESS'),
        extra: jsonb('extra').notNull().default({}),
        updatedAt: timestamp('updated_at').defaultNow().notNull(),
      },
      (t) => [primaryKey({ columns: [t.companyId, t.id] })]
    )
  : null;

export const erpCartonLabels = pgModulesLoaded
  ? pgTable(
      'erp_carton_labels',
      {
        companyId: text('company_id').notNull(),
        id: text('id').notNull(),
        serialNumber: text('serial_number').notNull().default(''),
        referenceCode: text('reference_code').notNull().default(''),
        qrPayload: text('qr_payload').notNull().default(''),
        productId: text('product_id').notNull().default(''),
        productCode: text('product_code').notNull().default(''),
        productName: text('product_name').notNull().default(''),
        yarnCount: text('yarn_count').notNull().default(''),
        colorName: text('color_name').notNull().default(''),
        lotNumber: text('lot_number').notNull().default(''),
        machineCode: text('machine_code').notNull().default(''),
        shift: text('shift').notNull().default(''),
        grade: text('grade').notNull().default('A'),
        grossWeightKg: doublePrecision('gross_weight_kg').notNull().default(0),
        conesCount: integer('cones_count').notNull().default(6),
        coneWeightGrams: doublePrecision('cone_weight_grams').notNull().default(110),
        cartonWeightGrams: doublePrecision('carton_weight_grams').notNull().default(1450),
        totalTareKg: doublePrecision('total_tare_kg').notNull().default(0),
        netWeightKg: doublePrecision('net_weight_kg').notNull().default(0),
        unitCostPerKg: doublePrecision('unit_cost_per_kg').notNull().default(0),
        totalCostRials: doublePrecision('total_cost_rials').notNull().default(0),
        warehouseId: text('warehouse_id').notNull().default(''),
        status: text('status').notNull().default('IN_STOCK'),
        createdAtMs: bigint('created_at_ms', { mode: 'number' }).notNull().default(0),
        createdDateJalali: text('created_date_jalali').notNull().default(''),
        createdTimeExact: text('created_time_exact').notNull().default(''),
        createdBy: text('created_by').notNull().default(''),
        productionLineId: text('production_line_id'),
        productionVoucherNo: text('production_voucher_no'),
        productionArchiveCode: text('production_archive_code'),
        remittanceId: text('remittance_id'),
        sourceSystem: text('source_system').notNull().default('DELKAM'),
        extra: jsonb('extra').notNull().default({}),
        updatedAt: timestamp('updated_at').defaultNow().notNull(),
      },
      (t) => [primaryKey({ columns: [t.companyId, t.id] })]
    )
  : null;

export const erpProductionVouchers = pgModulesLoaded
  ? pgTable(
      'erp_production_vouchers',
      {
        companyId: text('company_id').notNull(),
        id: text('id').notNull(),
        voucherNo: text('voucher_no').notNull().default(''),
        archiveCode: text('archive_code').notNull().default(''),
        dateJalali: text('date_jalali').notNull().default(''),
        timeExact: text('time_exact').notNull().default(''),
        lineId: text('line_id').notNull().default(''),
        lineName: text('line_name').notNull().default(''),
        itemId: text('item_id').notNull().default(''),
        itemCode: text('item_code').notNull().default(''),
        itemName: text('item_name').notNull().default(''),
        cartonsCount: integer('cartons_count').notNull().default(0),
        totalGrossWeightKg: doublePrecision('total_gross_weight_kg').notNull().default(0),
        totalTareKg: doublePrecision('total_tare_kg').notNull().default(0),
        totalNetWeightKg: doublePrecision('total_net_weight_kg').notNull().default(0),
        operatorName: text('operator_name').notNull().default(''),
        cartonIds: jsonb('carton_ids').notNull().default([]),
        status: text('status').notNull().default('PENDING_WAREHOUSE_DELIVERY'),
        deliveredWarehouseId: text('delivered_warehouse_id'),
        deliveredWarehouseName: text('delivered_warehouse_name'),
        deliveredDocNo: text('delivered_doc_no'),
        notes: text('notes').notNull().default(''),
        extra: jsonb('extra').notNull().default({}),
        updatedAt: timestamp('updated_at').defaultNow().notNull(),
      },
      (t) => [primaryKey({ columns: [t.companyId, t.id] })]
    )
  : null;

export const erpWarehouseDocuments = pgModulesLoaded
  ? pgTable(
      'erp_warehouse_documents',
      {
        companyId: text('company_id').notNull(),
        id: text('id').notNull(),
        docNo: text('doc_no').notNull().default(''),
        archiveCode: text('archive_code').notNull().default(''),
        docType: text('doc_type').notNull().default('RECEIPT_PRODUCTION'),
        dateJalali: text('date_jalali').notNull().default(''),
        timeExact: text('time_exact').notNull().default(''),
        sourceWarehouseId: text('source_warehouse_id'),
        sourceWarehouseName: text('source_warehouse_name'),
        targetWarehouseId: text('target_warehouse_id'),
        targetWarehouseName: text('target_warehouse_name'),
        partyName: text('party_name'),
        partyCode: text('party_code'),
        driverName: text('driver_name'),
        plateNumber: text('plate_number'),
        productionVoucherId: text('production_voucher_id'),
        referenceDocId: text('reference_doc_id'),
        cartonIds: jsonb('carton_ids').notNull().default([]),
        cartonsCount: integer('cartons_count').notNull().default(0),
        totalGrossWeightKg: doublePrecision('total_gross_weight_kg').notNull().default(0),
        totalNetWeightKg: doublePrecision('total_net_weight_kg').notNull().default(0),
        status: text('status').notNull().default('COMPLETED'),
        receiverUserName: text('receiver_user_name'),
        createdBy: text('created_by').notNull().default(''),
        notes: text('notes').notNull().default(''),
        extra: jsonb('extra').notNull().default({}),
        updatedAt: timestamp('updated_at').defaultNow().notNull(),
      },
      (t) => [primaryKey({ columns: [t.companyId, t.id] })]
    )
  : null;

export const erpWarehouseLegacyDocs = pgModulesLoaded
  ? pgTable(
      'erp_warehouse_legacy_docs',
      {
        companyId: text('company_id').notNull(),
        id: text('id').notNull(),
        docNo: text('doc_no').notNull().default(''),
        docType: text('doc_type').notNull().default('RECEIPT_PRODUCTION'),
        dateJalali: text('date_jalali').notNull().default(''),
        warehouseId: text('warehouse_id').notNull().default(''),
        status: text('status').notNull().default('FINALIZED'),
        data: jsonb('data').notNull().default({}),
        updatedAt: timestamp('updated_at').defaultNow().notNull(),
      },
      (t) => [primaryKey({ columns: [t.companyId, t.id] })]
    )
  : null;

export const erpSalesOrders = pgModulesLoaded
  ? pgTable(
      'erp_sales_orders',
      {
        companyId: text('company_id').notNull(),
        id: text('id').notNull(),
        orderNo: text('order_no').notNull().default(''),
        orderType: text('order_type').notNull().default('SALES_ORDER'),
        dateJalali: text('date_jalali').notNull().default(''),
        partyName: text('party_name').notNull().default(''),
        partyCode: text('party_code').notNull().default(''),
        deliveryDueDate: text('delivery_due_date').notNull().default(''),
        status: text('status').notNull().default('PENDING_CARTABLE'),
        items: jsonb('items').notNull().default([]),
        notes: text('notes').notNull().default(''),
        extra: jsonb('extra').notNull().default({}),
        updatedAt: timestamp('updated_at').defaultNow().notNull(),
      },
      (t) => [primaryKey({ columns: [t.companyId, t.id] })]
    )
  : null;

export const erpRemittances = pgModulesLoaded
  ? pgTable(
      'erp_remittances',
      {
        companyId: text('company_id').notNull(),
        id: text('id').notNull(),
        remittanceNo: text('remittance_no').notNull().default(''),
        dateJalali: text('date_jalali').notNull().default(''),
        customerName: text('customer_name').notNull().default(''),
        customerCode: text('customer_code').notNull().default(''),
        driverName: text('driver_name').notNull().default(''),
        plateNumber: text('plate_number').notNull().default(''),
        status: text('status').notNull().default('PENDING_TEHRAN_PRICING'),
        items: jsonb('items').notNull().default([]),
        notes: text('notes').notNull().default(''),
        createdAtMs: bigint('created_at_ms', { mode: 'number' }).notNull().default(0),
        createdBy: text('created_by').notNull().default(''),
        invoiceId: text('invoice_id'),
        exitPermitId: text('exit_permit_id'),
        exitPermitNumber: integer('exit_permit_number'),
        extra: jsonb('extra').notNull().default({}),
        updatedAt: timestamp('updated_at').defaultNow().notNull(),
      },
      (t) => [primaryKey({ columns: [t.companyId, t.id] })]
    )
  : null;

export const erpTradeDocs = pgModulesLoaded
  ? pgTable(
      'erp_trade_docs',
      {
        companyId: text('company_id').notNull(),
        id: text('id').notNull(),
        docNo: text('doc_no').notNull().default(''),
        docType: text('doc_type').notNull().default('SALES'),
        dateJalali: text('date_jalali').notNull().default(''),
        partyName: text('party_name').notNull().default(''),
        partyCode: text('party_code').notNull().default(''),
        warehouseId: text('warehouse_id').notNull().default(''),
        remittanceId: text('remittance_id'),
        items: jsonb('items').notNull().default([]),
        discountAmount: doublePrecision('discount_amount').notNull().default(0),
        taxAmount: doublePrecision('tax_amount').notNull().default(0),
        netTotalAmount: doublePrecision('net_total_amount').notNull().default(0),
        voucherId: text('voucher_id'),
        notes: text('notes').notNull().default(''),
        createdAtMs: bigint('created_at_ms', { mode: 'number' }).notNull().default(0),
        createdBy: text('created_by').notNull().default(''),
        extra: jsonb('extra').notNull().default({}),
        updatedAt: timestamp('updated_at').defaultNow().notNull(),
      },
      (t) => [primaryKey({ columns: [t.companyId, t.id] })]
    )
  : null;

export const erpParties = pgModulesLoaded
  ? pgTable(
      'erp_parties',
      {
        companyId: text('company_id').notNull(),
        id: text('id').notNull(),
        code: text('code').notNull().default(''),
        name: text('name').notNull(),
        partyType: text('party_type').notNull().default('CUSTOMER'),
        nationalId: text('national_id').notNull().default(''),
        phone: text('phone').notNull().default(''),
        city: text('city').notNull().default(''),
        creditLimitRials: doublePrecision('credit_limit_rials').notNull().default(0),
        extra: jsonb('extra').notNull().default({}),
        updatedAt: timestamp('updated_at').defaultNow().notNull(),
      },
      (t) => [primaryKey({ columns: [t.companyId, t.id] })]
    )
  : null;

export const erpBankAccounts = pgModulesLoaded
  ? pgTable(
      'erp_bank_accounts',
      {
        companyId: text('company_id').notNull(),
        id: text('id').notNull(),
        code: text('code').notNull().default(''),
        bankName: text('bank_name').notNull(),
        branchName: text('branch_name').notNull().default(''),
        accountNo: text('account_no').notNull().default(''),
        shebaNo: text('sheba_no').notNull().default(''),
        accountType: text('account_type').notNull().default('JARI'),
        balanceRials: doublePrecision('balance_rials').notNull().default(0),
        tafziliCode: text('tafzili_code').notNull().default(''),
        extra: jsonb('extra').notNull().default({}),
        updatedAt: timestamp('updated_at').defaultNow().notNull(),
      },
      (t) => [primaryKey({ columns: [t.companyId, t.id] })]
    )
  : null;

export const erpChequeBooks = pgModulesLoaded
  ? pgTable(
      'erp_cheque_books',
      {
        companyId: text('company_id').notNull(),
        id: text('id').notNull(),
        bankAccountId: text('bank_account_id').notNull().default(''),
        bankName: text('bank_name').notNull().default(''),
        series: text('series').notNull().default(''),
        fromSerial: text('from_serial').notNull().default(''),
        toSerial: text('to_serial').notNull().default(''),
        leavesCount: integer('leaves_count').notNull().default(0),
        usedLeaves: integer('used_leaves').notNull().default(0),
        status: text('status').notNull().default('ACTIVE'),
        extra: jsonb('extra').notNull().default({}),
        updatedAt: timestamp('updated_at').defaultNow().notNull(),
      },
      (t) => [primaryKey({ columns: [t.companyId, t.id] })]
    )
  : null;

export const erpTreasuryDocs = pgModulesLoaded
  ? pgTable(
      'erp_treasury_docs',
      {
        companyId: text('company_id').notNull(),
        id: text('id').notNull(),
        docNo: text('doc_no').notNull().default(''),
        docType: text('doc_type').notNull().default('RECEIPT_CASH'),
        dateJalali: text('date_jalali').notNull().default(''),
        partyName: text('party_name').notNull().default(''),
        partyCode: text('party_code').notNull().default(''),
        bankName: text('bank_name').notNull().default(''),
        sayadiId: text('sayadi_id'),
        chequeSerial: text('cheque_serial'),
        dueDateJalali: text('due_date_jalali'),
        amountRials: doublePrecision('amount_rials').notNull().default(0),
        chequeStatus: text('cheque_status'),
        voucherNo: integer('voucher_no'),
        description: text('description').notNull().default(''),
        extra: jsonb('extra').notNull().default({}),
        updatedAt: timestamp('updated_at').defaultNow().notNull(),
      },
      (t) => [primaryKey({ columns: [t.companyId, t.id] })]
    )
  : null;

export const erpEmployees = pgModulesLoaded
  ? pgTable(
      'erp_employees',
      {
        companyId: text('company_id').notNull(),
        id: text('id').notNull(),
        personnelCode: text('personnel_code').notNull().default(''),
        fullName: text('full_name').notNull(),
        nationalId: text('national_id').notNull().default(''),
        department: text('department').notNull().default(''),
        jobTitle: text('job_title').notNull().default(''),
        baseSalaryRials: doublePrecision('base_salary_rials').notNull().default(0),
        housingAllowanceRials: doublePrecision('housing_allowance_rials').notNull().default(0),
        childAllowanceRials: doublePrecision('child_allowance_rials').notNull().default(0),
        bankSheba: text('bank_sheba').notNull().default(''),
        extra: jsonb('extra').notNull().default({}),
        updatedAt: timestamp('updated_at').defaultNow().notNull(),
      },
      (t) => [primaryKey({ columns: [t.companyId, t.id] })]
    )
  : null;

export const erpPayrollSlips = pgModulesLoaded
  ? pgTable(
      'erp_payroll_slips',
      {
        companyId: text('company_id').notNull(),
        id: text('id').notNull(),
        yearMonth: text('year_month').notNull().default(''),
        employeeId: text('employee_id').notNull().default(''),
        employeeName: text('employee_name').notNull().default(''),
        personnelCode: text('personnel_code').notNull().default(''),
        workedDays: integer('worked_days').notNull().default(30),
        overtimeHours: doublePrecision('overtime_hours').notNull().default(0),
        grossPayRials: doublePrecision('gross_pay_rials').notNull().default(0),
        insuranceEmployeeRials: doublePrecision('insurance_employee_rials').notNull().default(0),
        insuranceEmployerRials: doublePrecision('insurance_employer_rials').notNull().default(0),
        taxRials: doublePrecision('tax_rials').notNull().default(0),
        netPayableRials: doublePrecision('net_payable_rials').notNull().default(0),
        voucherNo: integer('voucher_no'),
        extra: jsonb('extra').notNull().default({}),
        updatedAt: timestamp('updated_at').defaultNow().notNull(),
      },
      (t) => [primaryKey({ columns: [t.companyId, t.id] })]
    )
  : null;

export const erpFixedAssets = pgModulesLoaded
  ? pgTable(
      'erp_fixed_assets',
      {
        companyId: text('company_id').notNull(),
        id: text('id').notNull(),
        assetCode: text('asset_code').notNull().default(''),
        title: text('title').notNull(),
        category: text('category').notNull().default('MACHINERY'),
        purchaseDateJalali: text('purchase_date_jalali').notNull().default(''),
        costRials: doublePrecision('cost_rials').notNull().default(0),
        salvageValueRials: doublePrecision('salvage_value_rials').notNull().default(0),
        depreciationMethod: text('depreciation_method').notNull().default('STRAIGHT_LINE'),
        annualRatePercent: doublePrecision('annual_rate_percent').notNull().default(10),
        accumulatedDepRials: doublePrecision('accumulated_dep_rials').notNull().default(0),
        bookValueRials: doublePrecision('book_value_rials').notNull().default(0),
        location: text('location').notNull().default(''),
        extra: jsonb('extra').notNull().default({}),
        updatedAt: timestamp('updated_at').defaultNow().notNull(),
      },
      (t) => [primaryKey({ columns: [t.companyId, t.id] })]
    )
  : null;

export const erpChartOfAccounts = pgModulesLoaded
  ? pgTable(
      'erp_chart_of_accounts',
      {
        companyId: text('company_id').notNull(),
        id: text('id').notNull(),
        code: text('code').notNull(),
        title: text('title').notNull(),
        level: text('level').notNull().default('MOEIN'),
        parentCode: text('parent_code'),
        nature: text('nature').notNull().default('DEBIT'),
        systemRole: text('system_role'),
        extra: jsonb('extra').notNull().default({}),
        updatedAt: timestamp('updated_at').defaultNow().notNull(),
      },
      (t) => [primaryKey({ columns: [t.companyId, t.id] })]
    )
  : null;

export const erpVouchers = pgModulesLoaded
  ? pgTable(
      'erp_vouchers',
      {
        companyId: text('company_id').notNull(),
        id: text('id').notNull(),
        voucherNo: integer('voucher_no').notNull().default(1),
        dateJalali: text('date_jalali').notNull().default(''),
        voucherType: text('voucher_type').notNull().default('GENERAL'),
        status: text('status').notNull().default('FINALIZED'),
        description: text('description').notNull().default(''),
        referenceId: text('reference_id'),
        createdBy: text('created_by').notNull().default(''),
        createdAtMs: bigint('created_at_ms', { mode: 'number' }).notNull().default(0),
        extra: jsonb('extra').notNull().default({}),
        updatedAt: timestamp('updated_at').defaultNow().notNull(),
      },
      (t) => [primaryKey({ columns: [t.companyId, t.id] })]
    )
  : null;

export const erpVoucherLines = pgModulesLoaded
  ? pgTable(
      'erp_voucher_lines',
      {
        companyId: text('company_id').notNull(),
        voucherId: text('voucher_id').notNull(),
        id: text('id').notNull(),
        lineOrder: integer('line_order').notNull().default(0),
        accountCode: text('account_code').notNull().default(''),
        accountTitle: text('account_title').notNull().default(''),
        tafziliName: text('tafzili_name').notNull().default(''),
        debit: doublePrecision('debit').notNull().default(0),
        credit: doublePrecision('credit').notNull().default(0),
        description: text('description').notNull().default(''),
        extra: jsonb('extra').notNull().default({}),
      },
      (t) => [primaryKey({ columns: [t.companyId, t.voucherId, t.id] })]
    )
  : null;

export const erpCompanyBackups = pgModulesLoaded
  ? pgTable('erp_company_backups', {
      id: text('id').primaryKey(),
      companyId: text('company_id').notNull(),
      companyName: text('company_name').notNull(),
      fileName: text('file_name').notNull(),
      format: text('format').notNull().default('json.gz'),
      backupKind: text('backup_kind').notNull().default('manual'),
      sizeBytes: integer('size_bytes').notNull().default(0),
      compressedSizeBytes: integer('compressed_size_bytes').notNull().default(0),
      recordCounts: jsonb('record_counts').notNull().default({}),
      checksumSha256: text('checksum_sha256').notNull().default(''),
      createdBy: text('created_by').notNull().default('system'),
      createdAtMs: bigint('created_at_ms', { mode: 'number' }).notNull().default(0),
      createdDateJalali: text('created_date_jalali').notNull().default(''),
    })
  : null;

const schemaBundle = pgModulesLoaded
  ? {
      erpCompanies,
      erpProductionLines,
      erpCommodityGroups,
      erpWarehouses,
      erpItems,
      erpBoms,
      erpProductionOrders,
      erpCartonLabels,
      erpProductionVouchers,
      erpWarehouseDocuments,
      erpWarehouseLegacyDocs,
      erpSalesOrders,
      erpRemittances,
      erpTradeDocs,
      erpParties,
      erpBankAccounts,
      erpChequeBooks,
      erpTreasuryDocs,
      erpEmployees,
      erpPayrollSlips,
      erpFixedAssets,
      erpChartOfAccounts,
      erpVouchers,
      erpVoucherLines,
      erpCompanyBackups,
    }
  : {};

export const isPostgresConfigured = () =>
  Boolean(pgModulesLoaded && process.env.SQL_HOST && process.env.SQL_DB_NAME && process.env.SQL_USER);

export const normalizeErpCompanyName = (name) => {
  if (!name) return '';
  return String(name)
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/ة/g, 'ه')
    .replace(/\u200c/g, ' ')
    .replace(/^شرکت\s+تولیدی\s+/i, '')
    .replace(/^شرکت\s+/i, '')
    .replace(/\s+/g, ' ')
    .trim();
};

const makeStableHashId = (nameStr) => {
  const clean = String(nameStr || '').trim();
  let hash = 0;
  for (let i = 0; i < clean.length; i++) {
    hash = ((hash << 5) - hash) + clean.charCodeAt(i);
    hash |= 0;
  }
  return 'comp_' + Math.abs(hash).toString(36);
};

export const getCompanyLegacyAliasIds = (companyId, companyName) => {
  const aliases = new Set();
  const cleanName = String(companyName || '')
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .trim();
  const norm = normalizeErpCompanyName(cleanName);
  if (cleanName.includes('لپان') || cleanName.includes('لیان')) {
    aliases.add('comp_lepan');
    aliases.add(makeStableHashId('شرکت لپان بافت'));
    aliases.add(makeStableHashId('شرکت تولیدی لپان بافت'));
  } else if (cleanName.includes('پارس')) {
    aliases.add('comp_pars');
  } else if (cleanName.includes('آریان')) {
    aliases.add('comp_arian');
  }
  if (cleanName) {
    aliases.add(`comp_${cleanName.replace(/\s+/g, '_')}`);
    aliases.add(makeStableHashId(cleanName));
  }
  if (norm) {
    aliases.add(makeStableHashId(norm));
    aliases.add(makeStableHashId(`شرکت ${norm}`));
    aliases.add(makeStableHashId(`شرکت تولیدی ${norm}`));
  }
  if (companyId) {
    aliases.delete(String(companyId).trim());
  }
  return Array.from(aliases);
};

const isTransientPgConnectionError = (error) => {
  const msg = String(error?.message || error || '').toLowerCase();
  const code = String(error?.code || '').toUpperCase();
  return (
    code === 'ECONNREFUSED' ||
    code === 'ETIMEDOUT' ||
    code === 'ENOTFOUND' ||
    code === 'EHOSTUNREACH' ||
    code === 'ENETUNREACH' ||
    code === '57P01' ||
    msg.includes('timeout') ||
    msg.includes('connection terminated') ||
    msg.includes('connect econnrefused') ||
    msg.includes('connection ended unexpectedly')
  );
};

const markErpPgFailure = (contextLabel, error) => {
  const msg = error?.message || String(error || 'خطای اتصال PostgreSQL');
  globalThis._erpPgSchemaReady = false;
  globalThis._erpPgLastFailedAt = Date.now();
  globalThis._erpPgHealth = {
    ...(globalThis._erpPgHealth || {}),
    configured: true,
    connected: false,
    schemaReady: false,
    lastError: msg,
    lastCheckedAt: Date.now(),
  };
  recordDbError(`ErpPG:${contextLabel}`, error);
  if (isTransientPgConnectionError(error)) {
    console.warn(`[ERP PostgreSQL] ${contextLabel} (falling back to JSON storage):`, msg);
  } else {
    console.error(`[ERP PostgreSQL] ${contextLabel}:`, msg);
  }
};

// Lazy pg.Pool creation strictly using Object Method
export const getErpPgPool = () => {
  if (!isPostgresConfigured()) return null;
  const fastHost = resolveFastPgHost(process.env.SQL_HOST);
  const sig = `${fastHost}|${process.env.SQL_PORT || ''}|${process.env.SQL_DB_NAME}|${process.env.SQL_USER}`;
  if (globalThis._erpPostgresPool && globalThis._erpPostgresPoolSig !== sig) {
    try {
      globalThis._erpPostgresPool.end().catch(() => {});
    } catch {}
    globalThis._erpPostgresPool = null;
    globalThis._erpDrizzleDb = null;
    globalThis._erpPgSchemaReady = false;
  }
  if (!globalThis._erpPostgresPool) {
    globalThis._erpPostgresPoolSig = sig;
    globalThis._erpPostgresPool = new Pool({
      host: fastHost,
      user: process.env.SQL_USER,
      password: process.env.SQL_PASSWORD,
      database: process.env.SQL_DB_NAME,
      ...(process.env.SQL_PORT ? { port: Number(process.env.SQL_PORT) } : {}),
      max: 24,
      idleTimeoutMillis: 120000,
      connectionTimeoutMillis: 15000,
      keepAlive: true,
      keepAliveInitialDelayMillis: 10000,
      allowExitOnIdle: false,
      query_timeout: 240000,
      statement_timeout: 240000,
    });
    globalThis._erpPostgresPool.on('error', (err) => {
      markErpPgFailure('Unexpected error on idle pool client', err);
    });
  }
  return globalThis._erpPostgresPool;
};

export const getErpPgAdminPool = () => {
  if (!isPostgresConfigured()) return null;
  const adminUser = process.env.SQL_ADMIN_USER || process.env.SQL_USER;
  const adminPassword = process.env.SQL_ADMIN_USER
    ? process.env.SQL_ADMIN_PASSWORD
    : process.env.SQL_PASSWORD;
  if (!process.env.SQL_ADMIN_USER || adminUser === process.env.SQL_USER) {
    return getErpPgPool();
  }
  const fastHost = resolveFastPgHost(process.env.SQL_HOST);
  const sig = `${fastHost}|${process.env.SQL_PORT || ''}|${process.env.SQL_DB_NAME}|${adminUser}`;
  if (globalThis._erpPostgresAdminPool && globalThis._erpPostgresAdminPoolSig !== sig) {
    try {
      globalThis._erpPostgresAdminPool.end().catch(() => {});
    } catch {}
    globalThis._erpPostgresAdminPool = null;
  }
  if (!globalThis._erpPostgresAdminPool) {
    globalThis._erpPostgresAdminPoolSig = sig;
    globalThis._erpPostgresAdminPool = new Pool({
      host: fastHost,
      user: adminUser,
      password: adminPassword,
      database: process.env.SQL_DB_NAME,
      ...(process.env.SQL_PORT ? { port: Number(process.env.SQL_PORT) } : {}),
      max: 4,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 15000,
      keepAlive: true,
      keepAliveInitialDelayMillis: 10000,
      query_timeout: 240000,
      statement_timeout: 240000,
    });
    globalThis._erpPostgresAdminPool.on('error', (err) => {
      markErpPgFailure('Unexpected error on idle admin pool client', err);
    });
  }
  return globalThis._erpPostgresAdminPool;
};

export const getErpPgDb = () => {
  const pool = getErpPgPool();
  if (!pool) return null;
  if (!globalThis._erpDrizzleDb) {
    globalThis._erpDrizzleDb = drizzle(pool, { schema: schemaBundle });
  }
  return globalThis._erpDrizzleDb;
};

export async function ensureErpPostgresSchemaReady(forceRetry = false) {
  if (!isPostgresConfigured()) {
    globalThis._erpPgHealth = {
      configured: false,
      connected: false,
      schemaReady: false,
      lastError: null,
      lastCheckedAt: Date.now(),
    };
    return false;
  }

  if (globalThis._erpPgSchemaReady && !forceRetry) {
    return true;
  }

  // Fast 3s recovery cooldown so reconnect after DB restart is near-instant without hammering offline DB
  if (
    !forceRetry &&
    globalThis._erpPgLastFailedAt &&
    Date.now() - globalThis._erpPgLastFailedAt < 3000
  ) {
    return false;
  }

  if (globalThis._erpPgSchemaInitInFlight) {
    return globalThis._erpPgSchemaInitInFlight;
  }

  globalThis._erpPgSchemaInitInFlight = (async () => {
    const startMs = Date.now();
    const adminPool = getErpPgAdminPool();
    const appPool = getErpPgPool();
    if (!appPool) return false;

    try {
      // Fast-path (<3ms): check if ERP tables already exist before running full idempotent DDL
      let tablesAlreadyPresent = false;
      try {
        const regCheck = await appPool.query(
          "SELECT to_regclass('public.erp_companies') AS c, to_regclass('public.erp_vouchers') AS v, to_regclass('public.erp_warehouse_documents') AS w, to_regclass('public.erp_carton_labels') AS cl"
        );
        const row = regCheck?.rows?.[0];
        if (row && row.c && row.v && row.w && row.cl) {
          tablesAlreadyPresent = true;
        }
      } catch (_) {}

      if (tablesAlreadyPresent) {
        if (!globalThis._erpPgBgDdlScheduled && process.env.BACKGROUND_WORKERS_ENABLED !== 'false') {
          globalThis._erpPgBgDdlScheduled = true;
          setTimeout(() => {
            import('../scripts/setup-local-postgres-schema.mjs')
              .then((m) => m.applyIdempotentErpSchema(adminPool || appPool, process.env.SQL_USER))
              .catch(() => {});
          }, 6000).unref?.();
        }
      } else {
        const schemaMod = await import('../scripts/setup-local-postgres-schema.mjs');
        try {
          await schemaMod.applyIdempotentErpSchema(adminPool || appPool, process.env.SQL_USER);
        } catch (ddlErr) {
          // If DDL failed due to non-admin privileges, verify if required tables already exist and are readable
          await appPool.query('SELECT company_id FROM erp_companies LIMIT 1');
          await appPool.query('SELECT id FROM erp_warehouse_documents LIMIT 1');
        }
      }

      recordSlowDbQuery('ensureErpPostgresSchemaReady', Date.now() - startMs);
      globalThis._erpPgSchemaReady = true;
      globalThis._erpPgLastFailedAt = 0;
      globalThis._erpPgHealth = {
        configured: true,
        connected: true,
        schemaReady: true,
        lastError: null,
        lastCheckedAt: Date.now(),
      };
      return true;
    } catch (err) {
      markErpPgFailure('Schema/connection check warning', err);
      return false;
    } finally {
      globalThis._erpPgSchemaInitInFlight = null;
    }
  })();

  return globalThis._erpPgSchemaInitInFlight;
}

export async function warmErpPgPool() {
  const pool = getErpPgPool();
  if (!pool) return false;
  try {
    await pool.query('SELECT 1');
    return true;
  } catch {
    return false;
  }
}

export function getErpPostgresHealth() {
  const configured = isPostgresConfigured();
  const h = globalThis._erpPgHealth || {};
  const connected = Boolean(configured && (globalThis._erpPgSchemaReady || h.connected));
  return {
    configured,
    connected,
    schemaReady: Boolean(globalThis._erpPgSchemaReady),
    storageEngine: connected ? 'postgresql' : 'json',
    host: process.env.SQL_HOST || null,
    port: process.env.SQL_PORT ? Number(process.env.SQL_PORT) : 5432,
    database: process.env.SQL_DB_NAME || null,
    user: process.env.SQL_USER || null,
    lastError: h.lastError || null,
    lastCheckedAt: h.lastCheckedAt || null,
  };
}

export async function probeErpPostgresHealth() {
  const ok = await ensureErpPostgresSchemaReady(true);
  const base = getErpPostgresHealth();
  if (!ok) return base;
  try {
    const pool = getErpPgPool();
    const [tablesRes, compsRes] = await Promise.all([
      pool.query(
        "SELECT count(*)::int AS cnt FROM information_schema.tables WHERE table_schema = 'public' AND table_name LIKE 'erp_%'"
      ),
      pool.query('SELECT count(*)::int AS cnt FROM erp_companies'),
    ]);
    return {
      ...base,
      connected: true,
      tablesCount: Number(tablesRes.rows?.[0]?.cnt || 0),
      companiesCount: Number(compsRes.rows?.[0]?.cnt || 0),
    };
  } catch (err) {
    return {
      ...base,
      connected: false,
      lastError: err?.message || base.lastError,
    };
  }
}

export const DEFAULT_ERP_CHART_OF_ACCOUNTS = [
  { id: 'acc_10', code: '10', title: 'دارایی‌های جاری', level: 'KOL', nature: 'DEBIT' },
  { id: 'acc_1101', code: '1101', title: 'موجودی نقد و بانک‌ها', level: 'MOEIN', parentCode: '10', nature: 'DEBIT' },
  { id: 'acc_1102', code: '1102', title: 'حساب‌ها و اسناد دریافتنی تجاری', level: 'MOEIN', parentCode: '10', nature: 'DEBIT' },
  { id: 'acc_1103', code: '1103', title: 'موجودی مواد و کالا', level: 'MOEIN', parentCode: '10', nature: 'DEBIT' },
  { id: 'acc_1104', code: '1104', title: 'پیش‌پرداخت‌ها و سفارشات', level: 'MOEIN', parentCode: '10', nature: 'DEBIT' },
  { id: 'acc_12', code: '12', title: 'دارایی‌های غیرجاری (ثابت)', level: 'KOL', nature: 'DEBIT' },
  { id: 'acc_1201', code: '1201', title: 'ماشین‌آلات و تجهیزات تولید', level: 'MOEIN', parentCode: '12', nature: 'DEBIT' },
  { id: 'acc_20', code: '20', title: 'بدهی‌های جاری', level: 'KOL', nature: 'CREDIT' },
  { id: 'acc_2101', code: '2101', title: 'حساب‌ها و اسناد پرداختنی تجاری', level: 'MOEIN', parentCode: '20', nature: 'CREDIT' },
  { id: 'acc_2102', code: '2102', title: 'سایر حساب‌های پرداختنی و ذخایر', level: 'MOEIN', parentCode: '20', nature: 'CREDIT' },
  { id: 'acc_30', code: '30', title: 'حقوق صاحبان سهام و سرمایه', level: 'KOL', nature: 'CREDIT' },
  { id: 'acc_3101', code: '3101', title: 'سرمایه ثبت‌شده شرکت', level: 'MOEIN', parentCode: '30', nature: 'CREDIT' },
  { id: 'acc_3102', code: '3102', title: 'سود (زیان) انباشته', level: 'MOEIN', parentCode: '30', nature: 'BOTH' },
  { id: 'acc_50', code: '50', title: 'درآمدها و فروش', level: 'KOL', nature: 'CREDIT' },
  { id: 'acc_5101', code: '5101', title: 'فروش ناخالص محصولات تولیدی', level: 'MOEIN', parentCode: '50', nature: 'CREDIT' },
  { id: 'acc_5102', code: '5102', title: 'برگشت از فروش و تخفیفات', level: 'MOEIN', parentCode: '50', nature: 'DEBIT' },
  { id: 'acc_60', code: '60', title: 'بهای تمام‌شده کالای فروش‌رفته', level: 'KOL', nature: 'DEBIT' },
  { id: 'acc_6101', code: '6101', title: 'مواد اولیه مستقیم مصرفی', level: 'MOEIN', parentCode: '60', nature: 'DEBIT' },
  { id: 'acc_6102', code: '6102', title: 'دستمزد مستقیم خطوط تولید', level: 'MOEIN', parentCode: '60', nature: 'DEBIT' },
  { id: 'acc_6103', code: '6103', title: 'سربار ساخت و تولید کارخانه', level: 'MOEIN', parentCode: '60', nature: 'DEBIT' },
  { id: 'acc_70', code: '70', title: 'هزینه‌های اداری، عمومی و فروش', level: 'KOL', nature: 'DEBIT' },
];

export const DEFAULT_CUTOVER_CONFIG = {
  stage1FactoryWarehouseActive: true,
  stage2TehranPricingInvoiceActive: true,
  stage3PaymentOrdersAutoVoucherActive: false,
  lastSayanBarcodeSyncAt: null,
  lastSayanBarcodeSyncCount: 0,
  lastTrialBalanceCutoffDate: '1405/08/20',
  lastTrialBalanceImportAt: null,
  defaultPaymentBankAccountCode: '110101',
  defaultReceivableAccountCode: '110201',
  defaultPayableAccountCode: '210101',
};

export const DEFAULT_LABEL_TEMPLATE_CONFIG = {
  barcodeType: 'LINEAR_1D',
  barcodeValueSource: 'referenceCode',
  showBarcodeHumanText: true,
  linearBarcodeHeightPx: 44,
  labelWidthMm: 100,
  labelHeightMm: 70,
  fontSizeScale: 'MEDIUM',
  borderStyle: 'SOLID',
  headerTitle: '',
  headerSubtitle: 'لیبل شناسنامه کارتن نخ صنعتی',
  footerNote: '',
  fields: {
    showCompanyName: true,
    showHeaderSubtitle: true,
    showProductName: true,
    showProductCode: true,
    showYarnCount: true,
    showColorName: true,
    showMachineLine: true,
    showShift: true,
    showLotNumber: true,
    showConesCount: true,
    showGrade: true,
    showGrossWeight: true,
    showTareWeight: true,
    showNetWeight: true,
    showReferenceCode: true,
    showSerialNumber: false,
    showDate: true,
    showTime: true,
    showOperator: false,
    showFooterNote: false,
  },
};

export const DEFAULT_SCALE_CONFIG = {
  lockTareWeightsGlobally: false,
  lockConesCountGlobally: false,
};

const stripPgNullBytes = (str) =>
  String(str)
    .replace(/\u0000/g, '')
    .replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '');

const sanitizePgJson = (val, depth = 0) => {
  if (val == null) return val;
  if (depth > 16) return null;
  const t = typeof val;
  if (t === 'string') return stripPgNullBytes(val);
  if (t === 'number') return Number.isFinite(val) ? val : 0;
  if (t === 'boolean') return val;
  if (val instanceof Date) return Number.isNaN(val.getTime()) ? null : val.toISOString();
  if (Array.isArray(val)) {
    return val.map((item) => sanitizePgJson(item, depth + 1));
  }
  if (t === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(val)) {
      if (v === undefined || typeof v === 'function' || typeof v === 'symbol') continue;
      out[stripPgNullBytes(k)] = sanitizePgJson(v, depth + 1);
    }
    return out;
  }
  return null;
};

const pickExtra = (obj, knownKeys) => {
  const extra = {};
  if (!obj || typeof obj !== 'object') return extra;
  for (const [k, v] of Object.entries(obj)) {
    if (!knownKeys.has(k) && v !== undefined && typeof v !== 'function' && typeof v !== 'symbol') {
      extra[stripPgNullBytes(k)] = sanitizePgJson(v, 1);
    }
  }
  return extra;
};

const safeStr = (val, fallback = '') => (val == null ? fallback : stripPgNullBytes(val));
const safeNum = (val, fallback = 0) => {
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
};
const PG_INT32_MAX = 2147483647;
const PG_INT32_MIN = -2147483647;
const safeInt = (val, fallback = 0) => {
  const n = Math.trunc(safeNum(val, fallback));
  if (n > PG_INT32_MAX) return PG_INT32_MAX;
  if (n < PG_INT32_MIN) return PG_INT32_MIN;
  return n;
};
const safeBigInt = (val, fallback = 0) => {
  const n = Math.trunc(safeNum(val, fallback));
  return Number.isSafeInteger(n) ? n : Math.trunc(safeNum(fallback, 0));
};
const ensureId = (row, prefix, idx) =>
  row?.id ? stripPgNullBytes(row.id) : `${prefix}_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`;

const SAYAN_PROTECTED_ID_PREFIXES = [
  'wh_sayan_',
  'whg_sayan_',
  'itm_sayan_',
  'grp_sayan_',
  'whd_sayan_',
  'prdv_sayan_',
  'prdo_sayan_',
  'po_sayan_',
  'bom_sayan_',
  'pl_sayan_',
  'lbl_sayan_',
  'trd_sayan_',
  'vch_sayan_',
  'pty_sayan_',
  'coa_sayan_',
  'acc_sayan_',
  'syp_sayan_',
  'bnk_sayan_',
  'tr_sayan_',
];

const isSayanProtectedRecord = (rec) => {
  if (!rec || typeof rec !== 'object') return false;
  if (rec.sayanOrigin === true || rec.sayanSource === true || rec.createdBy === 'SAYAN_MIRROR') return true;
  if (rec.sourceSystem === 'SAYAN' || rec.source === 'SAYAN_LIVE') return true;
  const id = String(rec.id || '');
  return SAYAN_PROTECTED_ID_PREFIXES.some((pfx) => id.startsWith(pfx));
};

// Concurrent collection merge: preserves records inserted concurrently by another operator
// unless explicitly marked in deletedIds[collectionKey].
// Also enforces an Enterprise Sayan Anti-Wipe Guard so stale browser tabs/caches can NEVER
// wipe Sayan-converted production/warehouse/master records even when baseRevision is missing or equal.
export const mergeConcurrentErpStates = (serverState, incomingState, baseRevision, currentRevision) => {
  if (!serverState) {
    return sanitizeErpStateCollections(incomingState);
  }

  const deletedMap = incomingState?._deletedIds || {};
  const isStaleBase = baseRevision == null || Number(baseRevision) < Number(currentRevision);
  const merged = { ...serverState, ...incomingState };

  // Preserve server-side Sayan sync metadata unless incoming explicitly carries newer metadata
  if (serverState.cutoverConfig && typeof serverState.cutoverConfig === 'object') {
    const srvCut = serverState.cutoverConfig;
    const incCut = (incomingState && typeof incomingState.cutoverConfig === 'object') ? incomingState.cutoverConfig : {};
    merged.cutoverConfig = {
      ...srvCut,
      ...incCut,
      ...(!incCut.sayanWarehouseLiveSync && srvCut.sayanWarehouseLiveSync
        ? { sayanWarehouseLiveSync: srvCut.sayanWarehouseLiveSync }
        : {}),
      ...(!incCut.sayanProductionLiveSync && srvCut.sayanProductionLiveSync
        ? { sayanProductionLiveSync: srvCut.sayanProductionLiveSync }
        : {}),
      ...(!incCut.sayanAccountingLiveSync && srvCut.sayanAccountingLiveSync
        ? { sayanAccountingLiveSync: srvCut.sayanAccountingLiveSync }
        : {}),
      ...(!incCut.sayanMirrorLastRun && srvCut.sayanMirrorLastRun
        ? { sayanMirrorLastRun: srvCut.sayanMirrorLastRun }
        : {}),
    };
  }

  const arrayKeys = [
    'productionLines',
    'commodityGroups',
    'warehouseGroups',
    'warehouses',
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
    'vouchers',
  ];

  for (const key of arrayKeys) {
    const srvArr = Array.isArray(serverState[key]) ? serverState[key] : [];
    const incArr = Array.isArray(incomingState[key]) ? incomingState[key] : [];
    const deletedSet = new Set(Array.isArray(deletedMap[key]) ? deletedMap[key].map(String) : []);

    const incById = new Map();
    for (const item of incArr) {
      if (item && item.id) incById.set(String(item.id), item);
    }

    const resultList = [...incArr];
    for (const srvItem of srvArr) {
      if (!srvItem || !srvItem.id) continue;
      const sid = String(srvItem.id);
      if (incById.has(sid) || deletedSet.has(sid)) continue;

      // Keep server record if incoming revision is older/unknown OR if record is a Sayan-converted record
      // (a client save without explicit _deletedIds must NEVER silently wipe converted Sayan data)
      if (isStaleBase || isSayanProtectedRecord(srvItem)) {
        resultList.push(srvItem);
      }
    }
    merged[key] = resultList;
  }

  merged.nextCartonSeq = Math.max(safeInt(serverState.nextCartonSeq, 10001), safeInt(incomingState.nextCartonSeq, 10001));
  merged.nextSerialCounter = Math.max(safeInt(serverState.nextSerialCounter, 10001), safeInt(incomingState.nextSerialCounter, 10001), merged.nextCartonSeq);
  merged.nextVoucherNo = Math.max(safeInt(serverState.nextVoucherNo, 1), safeInt(incomingState.nextVoucherNo, 1));
  delete merged._deletedIds;
  const hasRealSayanProd =
    (Array.isArray(merged.productionLines) && merged.productionLines.some((l) => String(l?.id || '').startsWith('pl_sayan_') || String(l?.code || '').toUpperCase().startsWith('SY-'))) ||
    (Array.isArray(merged.productionVouchers) && merged.productionVouchers.some((v) => String(v?.id || '').startsWith('prdv_sayan_') || v?.sayanSource === true));
  sanitizeErpStateCollections(merged, { pruneTemplateSeeds: hasRealSayanProd });
  return merged;
};

const syncSettingsBanksIntoAccounts = (bankAccounts, settingsCompany) => {
  const list = Array.isArray(bankAccounts) ? [...bankAccounts] : [];
  if (settingsCompany && Array.isArray(settingsCompany.banks)) {
    settingsCompany.banks.forEach((b, idx) => {
      if (!b || !b.bankName) return;
      const bankId = b.id || `settings_bank_${idx}`;
      const exists = list.some(
        (eb) =>
          eb.id === bankId ||
          (eb.bankName === b.bankName && (eb.accountNo || eb.accountNumber || '') === (b.accountNumber || ''))
      );
      if (!exists) {
        list.push({
          id: bankId,
          code: `1101${String(list.length + 1).padStart(2, '0')}`,
          bankName: b.bankName,
          branchName: 'مرکزی',
          accountNo: b.accountNumber || '-',
          shebaNo: b.sheba || '-',
          accountType: 'JARI',
          balanceRials: 0,
          tafziliCode: '110101',
        });
      }
    });
  }
  return list;
};

const hydrateChartOfAccounts = (coa, cutoverConfig = null) => {
  const isRawEmptyReset = Boolean(cutoverConfig?.rawEmptyReset);
  const isCustomized = Boolean(
    cutoverConfig?.chartOfAccountsCustomized ||
      cutoverConfig?.accountingSettings?.chartOfAccountsCustomized ||
      isRawEmptyReset
  );
  if (Array.isArray(coa)) {
    if (isCustomized || coa.length > 0) {
      return [...coa];
    }
  }
  if (isRawEmptyReset) return [];
  return DEFAULT_ERP_CHART_OF_ACCOUNTS.map((acc) => ({ ...acc }));
};

// ============================================================================
// SERVER-SIDE REVISION-KEYED MEMORY & PRE-COMPRESSED GZIP CACHE (OOM-SAFE)
// Bounded LRU + gzip-only buffer retention + Single-Flight request coalescing.
// Prevents 2GB V8 heap exhaustion and thundering-herd PG pool saturation.
// ============================================================================
const ERP_STATE_CACHE_MAX_COMPANIES = 3;
const ERP_MAX_CACHED_ZONES_PER_COMPANY = 2;
const ERP_GZIP_BUFFER_MAX_TOTAL_BYTES = 64 * 1024 * 1024; // 64 MB external Buffer budget (outside V8 heap)
const ERP_CARTON_CACHE_TTL_MS = 120 * 1000; // Auto-expire massive carton arrays after 2 minutes
const ERP_CORE_RECENT_CARTONS_LIMIT = 400;

const getErpStateCacheMap = () => {
  if (!globalThis._erpPgStateCache) {
    globalThis._erpPgStateCache = new Map();
  }
  return globalThis._erpPgStateCache;
};

const getErpInFlightMap = () => {
  if (!globalThis._erpPgInFlightLoads) {
    globalThis._erpPgInFlightLoads = new Map();
  }
  return globalThis._erpPgInFlightLoads;
};

const runErpSingleFlight = (flightKey, fn) => {
  const map = getErpInFlightMap();
  const existing = map.get(flightKey);
  if (existing) return existing;
  const p = Promise.resolve()
    .then(fn)
    .finally(() => {
      if (map.get(flightKey) === p) {
        map.delete(flightKey);
      }
    });
  map.set(flightKey, p);
  return p;
};

const pruneGzipBufferBudget = () => {
  const cache = getErpStateCacheMap();
  let totalBytes = 0;
  const refs = [];
  for (const [compKey, entry] of cache.entries()) {
    if (!entry) continue;
    if (Buffer.isBuffer(entry.fullGzipBuf)) {
      totalBytes += entry.fullGzipBuf.length;
      refs.push({ compKey, field: 'fullGzipBuf', size: entry.fullGzipBuf.length, at: entry.cachedAt || 0 });
    }
    if (Buffer.isBuffer(entry.coreGzipBuf)) {
      totalBytes += entry.coreGzipBuf.length;
      refs.push({ compKey, field: 'coreGzipBuf', size: entry.coreGzipBuf.length, at: entry.cachedAt || 0 });
    }
    if (Buffer.isBuffer(entry.cartonsGzipBuf)) {
      totalBytes += entry.cartonsGzipBuf.length;
      refs.push({ compKey, field: 'cartonsGzipBuf', size: entry.cartonsGzipBuf.length, at: entry.cachedAt || 0 });
    }
    if (entry.zoneBuffers && typeof entry.zoneBuffers === 'object') {
      for (const [zk, zb] of Object.entries(entry.zoneBuffers)) {
        const gz = zb?.gzipBuf;
        if (Buffer.isBuffer(gz)) {
          totalBytes += gz.length;
          refs.push({ compKey, zoneKey: zk, size: gz.length, at: zb.cachedAt || entry.cachedAt || 0 });
        }
      }
    }
  }
  if (totalBytes <= ERP_GZIP_BUFFER_MAX_TOTAL_BYTES) return;
  refs.sort((a, b) => a.at - b.at);
  for (const r of refs) {
    if (totalBytes <= ERP_GZIP_BUFFER_MAX_TOTAL_BYTES) break;
    const entry = cache.get(r.compKey);
    if (!entry) continue;
    if (r.zoneKey && entry.zoneBuffers) {
      delete entry.zoneBuffers[r.zoneKey];
      totalBytes -= r.size;
    } else if (r.field && entry[r.field]) {
      entry[r.field] = null;
      totalBytes -= r.size;
    }
  }
};

const gzipBufferAsync = (buf) =>
  new Promise((resolve, reject) => {
    zlib.gzip(buf, { level: 1 }, (err, out) => {
      if (err) reject(err);
      else resolve(out);
    });
  });

let companyStatsCacheEntry = null;
let companyStatsInFlightPromise = null;
const COMPANY_STATS_CACHE_TTL_MS = 30000;

export function invalidateCompanyErpCache(companyId, aliasIds = []) {
  companyStatsCacheEntry = null;
  const cache = getErpStateCacheMap();
  if (companyId) cache.delete(String(companyId));
  if (Array.isArray(aliasIds)) {
    for (const aid of aliasIds) {
      if (aid) cache.delete(String(aid));
    }
  }
}

export function clearAllErpStateCache() {
  companyStatsCacheEntry = null;
  getErpStateCacheMap().clear();
}

function setCompanyErpCacheEntry(companyId, entryPatch) {
  if (!companyId) return null;
  const key = String(companyId);
  const cache = getErpStateCacheMap();
  const prev = cache.get(key);
  const nextRev = Number(entryPatch.revision ?? prev?.revision ?? 0);
  const nextClearedAt = Number(entryPatch.lastClearedAt ?? prev?.lastClearedAt ?? 0);
  const sameVersion = Boolean(prev && prev.revision === nextRev && prev.lastClearedAt === nextClearedAt);

  // Guard V8 heap: avoid pinning massive 20,000+ carton arrays in fullState/cartonLabels long-term
  const rawFull = entryPatch.fullState !== undefined ? entryPatch.fullState : sameVersion ? prev.fullState : null;
  const fullCartonsCount = Array.isArray(rawFull?.cartonLabels) ? rawFull.cartonLabels.length : 0;
  const safeFullState = fullCartonsCount > 8000 ? null : rawFull;

  const rawCartons = entryPatch.cartonLabels !== undefined ? entryPatch.cartonLabels : sameVersion ? prev.cartonLabels : null;
  const cartonsExpired = prev?.cartonsCachedAt && Date.now() - prev.cartonsCachedAt > ERP_CARTON_CACHE_TTL_MS;
  const safeCartons = Array.isArray(rawCartons) && rawCartons.length <= 15000 && (!cartonsExpired || entryPatch.cartonLabels !== undefined)
    ? rawCartons
    : null;

  const nextEntry = {
    companyId: key,
    revision: nextRev,
    lastClearedAt: nextClearedAt,
    fullState: safeFullState,
    coreState: entryPatch.coreState !== undefined ? entryPatch.coreState : sameVersion ? prev.coreState : null,
    cartonLabels: safeCartons,
    cartonsCachedAt: safeCartons ? (entryPatch.cartonLabels !== undefined ? Date.now() : (prev?.cartonsCachedAt || Date.now())) : 0,
    // Store ONLY compact gzip buffers (never pin 60-120MB raw uncompressed JSON buffers in RAM!)
    fullGzipBuf: sameVersion ? prev.fullGzipBuf : null,
    coreGzipBuf: sameVersion ? prev.coreGzipBuf : null,
    cartonsGzipBuf: sameVersion ? prev.cartonsGzipBuf : null,
    zoneStates: sameVersion && prev.zoneStates ? prev.zoneStates : {},
    zoneBuffers: sameVersion && prev.zoneBuffers ? prev.zoneBuffers : {},
    cachedAt: Date.now(),
  };

  // Cap cached zoneStates per company to prevent RAM duplication across all 6 zones
  const zoneKeys = Object.keys(nextEntry.zoneStates || {});
  while (zoneKeys.length > ERP_MAX_CACHED_ZONES_PER_COMPANY) {
    const oldestZone = zoneKeys.shift();
    if (oldestZone) delete nextEntry.zoneStates[oldestZone];
  }

  // LRU refresh
  cache.delete(key);
  cache.set(key, nextEntry);
  while (cache.size > ERP_STATE_CACHE_MAX_COMPANIES) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey === undefined) break;
    cache.delete(oldestKey);
  }
  pruneGzipBufferBudget();
  return nextEntry;
}

// ============================================================================
// GTA6-STYLE ACCOUNTING ZONE STREAMING ARCHITECTURE
// Loads ONLY the active zone + strictly linked cross-module dependencies
// ============================================================================
const SHARED_META_COLLECTIONS = [
  'productionLines',
  'commodityGroups',
  'warehouses',
  'parties',
  'bankAccounts',
  'chartOfAccounts',
];

export const ERP_ZONE_COLLECTIONS = {
  finance: [...SHARED_META_COLLECTIONS, 'vouchers', 'treasuryDocs'],
  treasury: [...SHARED_META_COLLECTIONS, 'chequeBooks', 'treasuryDocs', 'vouchers'],
  warehouse: [...SHARED_META_COLLECTIONS, 'items', 'warehouseDocuments', 'remittances', 'cartonLabels'],
  production: [...SHARED_META_COLLECTIONS, 'items', 'boms', 'productionOrders', 'productionVouchers'],
  commercial: [...SHARED_META_COLLECTIONS, 'items', 'salesOrders', 'remittances', 'tradeDocs'],
  payroll_master: [...SHARED_META_COLLECTIONS, 'employees', 'payrollSlips', 'fixedAssets'],
};

export function normalizeErpZoneName(rawZone) {
  const z = String(rawZone || '').trim().toLowerCase();
  if (z && Object.prototype.hasOwnProperty.call(ERP_ZONE_COLLECTIONS, z)) {
    return z;
  }
  return null;
}

function compactWarehouseDocForZone(doc) {
  if (!doc || typeof doc !== 'object') return doc;
  const isSayanDoc =
    doc.sayanOrigin === true ||
    String(doc.id || '').startsWith('whd_sayan_') ||
    String(doc.createdBy || '') === 'SAYAN_MIRROR';
  if (!isSayanDoc || !Array.isArray(doc.docItems) || doc.docItems.length <= 1) {
    return doc;
  }
  const seen = new Set();
  const itemIds = [];
  for (let i = 0; i < doc.docItems.length; i++) {
    const ln = doc.docItems[i];
    if (!ln || typeof ln !== 'object') continue;
    const key = String(ln.itemId || ln.itemCode || '').trim();
    if (key && !seen.has(key)) {
      seen.add(key);
      itemIds.push(key);
    }
  }
  const first = doc.docItems[0];
  return {
    ...doc,
    docItems: first ? [first] : [],
    docItemsCount: doc.docItems.length,
    itemIds,
    _docItemsDeferred: true,
  };
}

export function restoreDeferredWarehouseDocItems(incomingDocs, existingDocs) {
  if (!Array.isArray(incomingDocs) || incomingDocs.length === 0) return incomingDocs;
  let hasDeferred = false;
  for (let i = 0; i < incomingDocs.length; i++) {
    if (incomingDocs[i] && incomingDocs[i]._docItemsDeferred === true) {
      hasDeferred = true;
      break;
    }
  }
  if (!hasDeferred) return incomingDocs;
  const existingMap = new Map();
  if (Array.isArray(existingDocs)) {
    for (let i = 0; i < existingDocs.length; i++) {
      const ex = existingDocs[i];
      if (ex && ex.id) existingMap.set(String(ex.id), ex);
    }
  }
  return incomingDocs.map((doc) => {
    if (!doc || doc._docItemsDeferred !== true) return doc;
    const existing = doc.id ? existingMap.get(String(doc.id)) : null;
    const cleanDoc = { ...doc };
    delete cleanDoc._docItemsDeferred;
    delete cleanDoc.itemIds;
    delete cleanDoc.docItemsCount;
    if (existing && Array.isArray(existing.docItems) && existing.docItems.length > 0) {
      cleanDoc.docItems = existing.docItems;
    }
    return cleanDoc;
  });
}

export function buildZoneStateSlice(fullState, zone, recentCartonsLimit = ERP_CORE_RECENT_CARTONS_LIMIT) {
  const normZone = normalizeErpZoneName(zone);
  if (!normZone || !fullState || typeof fullState !== 'object') {
    return buildCoreStateSlice(fullState, recentCartonsLimit);
  }
  const cols = ERP_ZONE_COLLECTIONS[normZone];
  const colSet = new Set(cols);
  const allCartons = Array.isArray(fullState.cartonLabels) ? fullState.cartonLabels : [];
  const totalCartons = Math.max(allCartons.length, Number(fullState._cartonLabelsTotalCount || 0));
  const includeCartons = colSet.has('cartonLabels');
  const slicedCartons = includeCartons
    ? (totalCartons > recentCartonsLimit ? allCartons.slice(0, recentCartonsLimit) : allCartons)
    : [];

  const slice = {
    companyId: fullState.companyId,
    companyName: fullState.companyName,
    activeFiscalYear: fullState.activeFiscalYear,
    fiscalYears: fullState.fiscalYears,
    nextCartonSeq: fullState.nextCartonSeq,
    nextVoucherNo: fullState.nextVoucherNo,
    cutoverConfig: fullState.cutoverConfig,
    labelTemplateConfig: fullState.labelTemplateConfig,
    scaleConfig: fullState.scaleConfig,
    warehouseGroups: Array.isArray(fullState.warehouseGroups) ? fullState.warehouseGroups : [],
    hambaftLots: Array.isArray(fullState.hambaftLots) ? fullState.hambaftLots : [],
    _revision: fullState._revision,
    _zone: normZone,
    _loadedZones: [normZone],
    _zoneCollections: cols,
    _cartonLabelsTotalCount: totalCartons,
    _cartonLabelsDeferred: !includeCartons || totalCartons > recentCartonsLimit,
  };

  for (const col of cols) {
    if (col === 'cartonLabels') {
      slice.cartonLabels = slicedCartons;
    } else if (col === 'warehouseDocuments' && normZone === 'warehouse') {
      const compactedDocs = (Array.isArray(fullState[col]) ? fullState[col] : []).map(compactWarehouseDocForZone);
      slice.warehouseDocuments = compactedDocs;
      slice._warehouseDocsSummaryOnly = compactedDocs.some((d) => Boolean(d && d._docItemsDeferred));
    } else {
      slice[col] = Array.isArray(fullState[col]) ? fullState[col] : [];
    }
  }
  if (normZone === 'warehouse') {
    slice.warehouseDocs = [];
  }
  return slice;
}

export function buildCoreStateSlice(fullState, recentLimit = ERP_CORE_RECENT_CARTONS_LIMIT) {
  if (!fullState || typeof fullState !== 'object') return fullState;
  const allCartons = Array.isArray(fullState.cartonLabels) ? fullState.cartonLabels : [];
  const totalCartons = Math.max(allCartons.length, Number(fullState._cartonLabelsTotalCount || 0));
  const deferred = totalCartons > recentLimit;
  return {
    ...fullState,
    cartonLabels: deferred ? allCartons.slice(0, recentLimit) : allCartons,
    _cartonLabelsTotalCount: totalCartons,
    _cartonLabelsDeferred: deferred,
  };
}

export function getSerializedErpStateBuffers(companyId, mode, payloadObj, meta = {}) {
  const cache = getErpStateCacheMap();
  const key = String(companyId || '');
  const rev = Number(payloadObj?._revision || 0);
  const clearedAt = Number(payloadObj?.cutoverConfig?.lastClearedAt || 0);
  let entry = cache.get(key);
  if (!entry || entry.revision !== rev || entry.lastClearedAt !== clearedAt) {
    entry = setCompanyErpCacheEntry(key, { revision: rev, lastClearedAt: clearedAt });
  }

  const wrapPayload = (isCartons) =>
    isCartons
      ? payloadObj
      : {
          ...payloadObj,
          ...(meta.storageEngine ? { _storageEngine: meta.storageEngine } : {}),
          ...(meta.pgConnected !== undefined ? { _pgConnected: meta.pgConnected } : {}),
        };

  // Per-zone pre-gzipped RAM buffer cache (NEVER retains huge uncompressed jsonBuf in RAM!)
  if (typeof mode === 'string' && mode.startsWith('zone:')) {
    if (!entry.zoneBuffers) entry.zoneBuffers = {};
    let zb = entry.zoneBuffers[mode];
    if (!zb || !Buffer.isBuffer(zb.gzipBuf)) {
      const jsonBuf = Buffer.from(JSON.stringify(wrapPayload(false)), 'utf8');
      const gzipBuf = zlib.gzipSync(jsonBuf, { level: 1 });
      entry.zoneBuffers[mode] = { gzipBuf, cachedAt: Date.now() };
      pruneGzipBufferBudget();
      return { jsonBuf, gzipBuf, revision: rev, lastClearedAt: clearedAt };
    }
    zb.cachedAt = Date.now();
    return { jsonBuf: null, gzipBuf: zb.gzipBuf, revision: rev, lastClearedAt: clearedAt };
  }

  const isCore = mode === 'core';
  const isCartons = mode === 'cartons';
  const gzField = isCore ? 'coreGzipBuf' : isCartons ? 'cartonsGzipBuf' : 'fullGzipBuf';

  if (Buffer.isBuffer(entry[gzField])) {
    entry.cachedAt = Date.now();
    return { jsonBuf: null, gzipBuf: entry[gzField], revision: rev, lastClearedAt: clearedAt };
  }

  const jsonBuf = Buffer.from(JSON.stringify(wrapPayload(isCartons)), 'utf8');
  const gzipBuf = zlib.gzipSync(jsonBuf, { level: 1 });
  entry[gzField] = gzipBuf;
  entry.cachedAt = Date.now();
  pruneGzipBufferBudget();
  return { jsonBuf, gzipBuf, revision: rev, lastClearedAt: clearedAt };
}

export function getCachedErpGzipBufferByRevision(companyId, mode, revInfo) {
  if (!companyId || !mode || !revInfo) return null;
  const cache = getErpStateCacheMap();
  const entry = cache.get(String(companyId));
  if (!entry) return null;
  if (entry.revision !== Number(revInfo.revision || 0) || entry.lastClearedAt !== Number(revInfo.lastClearedAt || 0)) {
    return null;
  }
  const isZone = typeof mode === 'string' && mode.startsWith('zone:');
  if (isZone) {
    const zb = entry.zoneBuffers?.[mode];
    if (zb && Buffer.isBuffer(zb.gzipBuf)) {
      zb.cachedAt = Date.now();
      entry.cachedAt = Date.now();
      return { gzipBuf: zb.gzipBuf, revision: entry.revision, lastClearedAt: entry.lastClearedAt };
    }
    return null;
  }
  const gzField = mode === 'core' ? 'coreGzipBuf' : mode === 'cartons' ? 'cartonsGzipBuf' : 'fullGzipBuf';
  if (Buffer.isBuffer(entry[gzField])) {
    entry.cachedAt = Date.now();
    return { gzipBuf: entry[gzField], revision: entry.revision, lastClearedAt: entry.lastClearedAt };
  }
  return null;
}

// Non-blocking worker-pool gzip serialization with single-flight coalescing (prevents event-loop stalls & OOM spikes)
export async function getSerializedErpStateBuffersAsync(companyId, mode, payloadObj, meta = {}) {
  const cache = getErpStateCacheMap();
  const key = String(companyId || '');
  const rev = Number(payloadObj?._revision || 0);
  const clearedAt = Number(payloadObj?.cutoverConfig?.lastClearedAt || 0);
  let entry = cache.get(key);
  if (!entry || entry.revision !== rev || entry.lastClearedAt !== clearedAt) {
    entry = setCompanyErpCacheEntry(key, { revision: rev, lastClearedAt: clearedAt });
  }

  const isZone = typeof mode === 'string' && mode.startsWith('zone:');
  const isCore = mode === 'core';
  const isCartons = mode === 'cartons';
  const gzField = isCore ? 'coreGzipBuf' : isCartons ? 'cartonsGzipBuf' : 'fullGzipBuf';

  if (isZone) {
    const zb = entry?.zoneBuffers?.[mode];
    if (zb && Buffer.isBuffer(zb.gzipBuf)) {
      zb.cachedAt = Date.now();
      return { gzipBuf: zb.gzipBuf, jsonBuf: null, revision: rev, lastClearedAt: clearedAt };
    }
  } else if (entry && Buffer.isBuffer(entry[gzField])) {
    entry.cachedAt = Date.now();
    return { gzipBuf: entry[gzField], jsonBuf: null, revision: rev, lastClearedAt: clearedAt };
  }

  const flightKey = `ser:${key}:${mode}:${rev}:${clearedAt}`;
  return runErpSingleFlight(flightKey, async () => {
    const wrapped = isCartons
      ? payloadObj
      : {
          ...payloadObj,
          ...(meta.storageEngine ? { _storageEngine: meta.storageEngine } : {}),
          ...(meta.pgConnected !== undefined ? { _pgConnected: meta.pgConnected } : {}),
        };
    const jsonBuf = Buffer.from(JSON.stringify(wrapped), 'utf8');
    const gzipBuf = await gzipBufferAsync(jsonBuf);
    const curEntry = cache.get(key);
    if (curEntry && curEntry.revision === rev && curEntry.lastClearedAt === clearedAt) {
      if (isZone) {
        if (!curEntry.zoneBuffers) curEntry.zoneBuffers = {};
        curEntry.zoneBuffers[mode] = { gzipBuf, cachedAt: Date.now() };
        // Release the giant raw JS object graph from V8 heap once its compact ~3MB gzip Buffer is cached!
        const zoneName = mode.slice('zone:'.length);
        if (curEntry.zoneStates && curEntry.zoneStates[zoneName]) {
          delete curEntry.zoneStates[zoneName];
        }
      } else {
        curEntry[gzField] = gzipBuf;
        // Release massive raw JS object graphs once their compact gzip Buffer is cached outside V8 heap
        if (isCartons) curEntry.cartonLabels = null;
        if (isCore) curEntry.coreState = null;
        if (!isCore && !isCartons) curEntry.fullState = null;
      }
      curEntry.cachedAt = Date.now();
      pruneGzipBufferBudget();
    }
    return { gzipBuf, jsonBuf: null, revision: rev, lastClearedAt: clearedAt };
  });
}

export async function getCompanyErpRevisionFromPg(companyId) {
  const ready = await ensureErpPostgresSchemaReady();
  if (!ready || !companyId) return null;
  const db = getErpPgDb();
  if (!db) return null;
  try {
    const [row] = await db
      .select({
        companyId: erpCompanies.companyId,
        companyName: erpCompanies.companyName,
        revision: erpCompanies.revision,
        cutoverConfig: erpCompanies.cutoverConfig,
      })
      .from(erpCompanies)
      .where(eq(erpCompanies.companyId, companyId))
      .limit(1);
    if (!row) return null;
    return {
      companyId: row.companyId,
      companyName: row.companyName,
      revision: safeInt(row.revision, 1),
      lastClearedAt: Number(row.cutoverConfig?.lastClearedAt || 0),
    };
  } catch (error) {
    if (isTransientPgConnectionError(error)) {
      markErpPgFailure(`Failed checking revision for ${companyId}`, error);
    }
    return null;
  }
}

function mapCartonRowFromPg(r) {
  return {
    ...(r.extra || {}),
    id: r.id,
    serialNumber: r.serialNumber,
    referenceCode: r.referenceCode,
    qrPayload: r.qrPayload,
    productId: r.productId,
    productCode: r.productCode,
    productName: r.productName,
    yarnCount: r.yarnCount,
    colorName: r.colorName,
    lotNumber: r.lotNumber,
    machineCode: r.machineCode,
    shift: r.shift,
    grade: r.grade,
    grossWeightKg: r.grossWeightKg,
    conesCount: r.conesCount,
    coneWeightGrams: r.coneWeightGrams,
    cartonWeightGrams: r.cartonWeightGrams,
    totalTareKg: r.totalTareKg,
    netWeightKg: r.netWeightKg,
    unitCostPerKg: r.unitCostPerKg,
    totalCostRials: r.totalCostRials,
    warehouseId: r.warehouseId,
    status: r.status,
    createdAt: r.createdAtMs,
    createdDateJalali: r.createdDateJalali,
    createdTimeExact: r.createdTimeExact,
    createdBy: r.createdBy,
    productionLineId: r.productionLineId || undefined,
    productionVoucherNo: r.productionVoucherNo || undefined,
    productionArchiveCode: r.productionArchiveCode || undefined,
    remittanceId: r.remittanceId || undefined,
    sourceSystem: r.sourceSystem,
  };
}

function hydrateCompanyStateFromRows(compRow, rows, opts = {}) {
  const {
    productionLinesRows = [],
    commodityGroupsRows = [],
    warehousesRows = [],
    itemsRows = [],
    bomsRows = [],
    productionOrdersRows = [],
    cartonLabelsRows = [],
    productionVouchersRows = [],
    warehouseDocumentsRows = [],
    warehouseLegacyRows = [],
    salesOrdersRows = [],
    remittancesRows = [],
    tradeDocsRows = [],
    partiesRows = [],
    bankAccountsRows = [],
    chequeBooksRows = [],
    treasuryDocsRows = [],
    employeesRows = [],
    payrollSlipsRows = [],
    fixedAssetsRows = [],
    chartRows = [],
    vouchersRows = [],
    voucherLinesRows = [],
    cartonLabelsTotalCount = null,
  } = rows;

  const linesByVoucher = new Map();
  for (const vl of voucherLinesRows) {
    if (!linesByVoucher.has(vl.voucherId)) linesByVoucher.set(vl.voucherId, []);
    linesByVoucher.get(vl.voucherId).push({
      ...(vl.extra || {}),
      id: vl.id,
      accountCode: vl.accountCode,
      accountTitle: vl.accountTitle,
      tafziliName: vl.tafziliName,
      debit: vl.debit,
      credit: vl.credit,
      description: vl.description,
      _order: vl.lineOrder,
    });
  }
  for (const arr of linesByVoucher.values()) {
    arr.sort((a, b) => (a._order ?? 0) - (b._order ?? 0));
    arr.forEach((x) => delete x._order);
  }

  const nextSeq = Math.max(safeInt(compRow.nextCartonSeq, 10001), 10001);
  const rawCutoverConfig = { ...DEFAULT_CUTOVER_CONFIG, ...(compRow.cutoverConfig || {}) };
  const hydratedWarehouseGroups = Array.isArray(rawCutoverConfig._warehouseGroups)
    ? rawCutoverConfig._warehouseGroups
    : [];
  delete rawCutoverConfig._warehouseGroups;
  const hydratedHambaftLots = Array.isArray(rawCutoverConfig._hambaftLots)
    ? rawCutoverConfig._hambaftLots
    : [];
  delete rawCutoverConfig._hambaftLots;

  const mappedCartons = cartonLabelsRows
    .map(mapCartonRowFromPg)
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  const totalCartons = cartonLabelsTotalCount != null ? Number(cartonLabelsTotalCount) : mappedCartons.length;
  const isDeferred = Boolean(opts.coreOnly && totalCartons > mappedCartons.length);

  return {
    companyId: compRow.companyId,
    companyName: compRow.companyName,
    activeFiscalYear: compRow.activeFiscalYear || '1405',
    fiscalYears: Array.isArray(compRow.fiscalYears) ? compRow.fiscalYears : ['1405', '1404', '1403'],
    nextCartonSeq: nextSeq,
    nextSerialCounter: nextSeq,
    nextVoucherNo: safeInt(compRow.nextVoucherNo, 1),
    _revision: safeInt(compRow.revision, 1),
    ...(opts.coreOnly
      ? {
          _cartonLabelsTotalCount: totalCartons,
          _cartonLabelsDeferred: isDeferred,
        }
      : {
          _cartonLabelsTotalCount: totalCartons,
          _cartonLabelsDeferred: false,
        }),
    warehouseGroups: hydratedWarehouseGroups,
    hambaftLots: hydratedHambaftLots,
    cutoverConfig: rawCutoverConfig,
    labelTemplateConfig: {
      ...DEFAULT_LABEL_TEMPLATE_CONFIG,
      ...(compRow.labelTemplateConfig || {}),
      fields: {
        ...DEFAULT_LABEL_TEMPLATE_CONFIG.fields,
        ...((compRow.labelTemplateConfig && compRow.labelTemplateConfig.fields) || {}),
      },
    },
    scaleConfig: { ...DEFAULT_SCALE_CONFIG, ...(compRow.scaleConfig || {}) },
    productionLines: productionLinesRows.map((r) => ({
      ...(r.extra || {}),
      id: r.id,
      code: r.code,
      name: r.name,
      machineType: r.machineType,
      supervisorName: r.supervisorName,
      isActive: r.isActive,
      notes: r.notes,
    })),
    commodityGroups: commodityGroupsRows.map((r) => ({
      ...(r.extra || {}),
      id: r.id,
      code: r.code,
      name: r.name,
      parentId: r.parentId,
      isActive: r.isActive,
      description: r.description,
    })),
    warehouses: warehousesRows.map((r) => ({
      ...(r.extra || {}),
      id: r.id,
      code: r.code,
      name: r.name,
      type: r.warehouseType,
      location: r.location,
      managerName: r.managerName,
      assignedGroupIds: Array.isArray(r.assignedGroupIds) ? r.assignedGroupIds : [],
      assignedItemIds: Array.isArray(r.assignedItemIds) ? r.assignedItemIds : [],
    })),
    items: itemsRows.map((r) => ({
      ...(r.extra || {}),
      id: r.id,
      code: r.code,
      name: r.name,
      category: r.category,
      groupId: r.groupId || undefined,
      groupName: r.groupName,
      unit: r.unit,
      warehouseId: r.warehouseId,
      stockQty: r.stockQty,
      unitCost: r.unitCost,
      salesPrice: r.salesPrice,
      yarnCount: r.yarnCount,
      colorCode: r.colorCode,
      colorName: r.colorName,
      grade: r.grade || '',
      coneWeightGrams: r.coneWeightGrams,
      cartonWeightGrams: r.cartonWeightGrams,
      defaultConesPerCarton: r.defaultConesPerCarton,
      isActive: r.isActive,
      isTareLocked: r.isTareLocked,
    })),
    boms: bomsRows.map((r) => ({
      ...(r.extra || {}),
      id: r.id,
      code: r.code,
      title: r.title,
      finishedItemId: r.finishedItemId,
      finishedItemCode: r.finishedItemCode,
      finishedItemName: r.finishedItemName,
      finishedItemIds:
        Array.isArray(r.extra?.finishedItemIds) && r.extra.finishedItemIds.length > 0
          ? r.extra.finishedItemIds
          : r.finishedItemId
          ? [r.finishedItemId]
          : [],
      version: r.version,
      wastePercent: r.wastePercent,
      directLaborPerKg: r.directLaborPerKg,
      factoryOverheadPerKg: r.factoryOverheadPerKg,
      components: Array.isArray(r.components) ? r.components : [],
      status: r.status,
      totalCostPerKg: r.totalCostPerKg,
    })),
    productionOrders: productionOrdersRows.map((r) => ({
      ...(r.extra || {}),
      id: r.id,
      orderNo: r.orderNo,
      dateJalali: r.dateJalali,
      machineCode: r.machineCode,
      shift: r.shift,
      supervisorName: r.supervisorName,
      productId: r.productId,
      productName: r.productName,
      lotNumber: r.lotNumber,
      targetQtyKg: r.targetQtyKg,
      producedQtyKg: r.producedQtyKg,
      wasteQtyKg: r.wasteQtyKg,
      status: r.status,
    })),
    cartonLabels: mappedCartons,
    productionVouchers: productionVouchersRows.map((r) => ({
      ...(r.extra || {}),
      id: r.id,
      voucherNo: r.voucherNo,
      archiveCode: r.archiveCode,
      dateJalali: r.dateJalali,
      timeExact: r.timeExact,
      lineId: r.lineId,
      lineName: r.lineName,
      itemId: r.itemId,
      itemCode: r.itemCode,
      itemName: r.itemName,
      cartonsCount: r.cartonsCount,
      totalGrossWeightKg: r.totalGrossWeightKg,
      totalTareKg: r.totalTareKg,
      totalNetWeightKg: r.totalNetWeightKg,
      operatorName: r.operatorName,
      cartonIds: Array.isArray(r.cartonIds) ? r.cartonIds : [],
      status: r.status,
      deliveredWarehouseId: r.deliveredWarehouseId || undefined,
      deliveredWarehouseName: r.deliveredWarehouseName || undefined,
      deliveredDocNo: r.deliveredDocNo || undefined,
      notes: r.notes,
    })),
    warehouseDocuments: warehouseDocumentsRows.map((r) => ({
      ...(r.extra || {}),
      id: r.id,
      docNo: r.docNo,
      archiveCode: r.archiveCode,
      docType: r.docType,
      dateJalali: r.dateJalali,
      timeExact: r.timeExact,
      sourceWarehouseId: r.sourceWarehouseId || undefined,
      sourceWarehouseName: r.sourceWarehouseName || undefined,
      targetWarehouseId: r.targetWarehouseId || undefined,
      targetWarehouseName: r.targetWarehouseName || undefined,
      partyName: r.partyName || undefined,
      partyCode: r.partyCode || undefined,
      driverName: r.driverName || undefined,
      plateNumber: r.plateNumber || undefined,
      productionVoucherId: r.productionVoucherId || undefined,
      referenceDocId: r.referenceDocId || undefined,
      cartonIds: Array.isArray(r.cartonIds) ? r.cartonIds : [],
      cartonsCount: r.cartonsCount,
      totalGrossWeightKg: r.totalGrossWeightKg,
      totalNetWeightKg: r.totalNetWeightKg,
      status: r.status,
      receiverUserName: r.receiverUserName || undefined,
      createdBy: r.createdBy,
      notes: r.notes,
    })),
    warehouseDocs: warehouseLegacyRows.map((r) => ({
      ...(r.data || {}),
      id: r.id,
      docNo: r.docNo,
      docType: r.docType,
      dateJalali: r.dateJalali,
      warehouseId: r.warehouseId,
      status: r.status,
    })),
    salesOrders: salesOrdersRows.map((r) => ({
      ...(r.extra || {}),
      id: r.id,
      orderNo: r.orderNo,
      orderType: r.orderType,
      dateJalali: r.dateJalali,
      partyName: r.partyName,
      partyCode: r.partyCode,
      deliveryDueDate: r.deliveryDueDate,
      status: r.status,
      items: Array.isArray(r.items) ? r.items : [],
      notes: r.notes,
    })),
    remittances: remittancesRows
      .map((r) => ({
        ...(r.extra || {}),
        id: r.id,
        remittanceNo: r.remittanceNo,
        dateJalali: r.dateJalali,
        customerName: r.customerName,
        customerCode: r.customerCode,
        driverName: r.driverName,
        plateNumber: r.plateNumber,
        status: r.status,
        items: Array.isArray(r.items) ? r.items : [],
        notes: r.notes,
        createdAt: r.createdAtMs,
        createdBy: r.createdBy,
        invoiceId: r.invoiceId || undefined,
        exitPermitId: r.exitPermitId || undefined,
        exitPermitNumber: r.exitPermitNumber || undefined,
      }))
      .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)),
    tradeDocs: tradeDocsRows
      .map((r) => ({
        ...(r.extra || {}),
        id: r.id,
        docNo: r.docNo,
        docType: r.docType,
        dateJalali: r.dateJalali,
        partyName: r.partyName,
        partyCode: r.partyCode,
        warehouseId: r.warehouseId,
        remittanceId: r.remittanceId || undefined,
        items: Array.isArray(r.items) ? r.items : [],
        discountAmount: r.discountAmount,
        taxAmount: r.taxAmount,
        netTotalAmount: r.netTotalAmount,
        voucherId: r.voucherId || undefined,
        notes: r.notes,
        createdAt: r.createdAtMs,
        createdBy: r.createdBy,
      }))
      .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)),
    parties: partiesRows.map((r) => ({
      ...(r.extra || {}),
      id: r.id,
      code: r.code,
      name: r.name,
      type: r.partyType,
      nationalId: r.nationalId,
      phone: r.phone,
      city: r.city,
      creditLimitRials: r.creditLimitRials,
    })),
    bankAccounts: bankAccountsRows.map((r) => ({
      ...(r.extra || {}),
      id: r.id,
      code: r.code,
      bankName: r.bankName,
      branchName: r.branchName,
      accountNo: r.accountNo,
      shebaNo: r.shebaNo,
      accountType: r.accountType,
      balanceRials: r.balanceRials,
      tafziliCode: r.tafziliCode,
    })),
    chequeBooks: chequeBooksRows.map((r) => ({
      ...(r.extra || {}),
      id: r.id,
      bankAccountId: r.bankAccountId,
      bankName: r.bankName,
      series: r.series,
      fromSerial: r.fromSerial,
      toSerial: r.toSerial,
      leavesCount: r.leavesCount,
      usedLeaves: r.usedLeaves,
      status: r.status,
    })),
    treasuryDocs: treasuryDocsRows.map((r) => ({
      ...(r.extra || {}),
      id: r.id,
      docNo: r.docNo,
      docType: r.docType,
      dateJalali: r.dateJalali,
      partyName: r.partyName,
      partyCode: r.partyCode,
      bankName: r.bankName,
      sayadiId: r.sayadiId || undefined,
      chequeSerial: r.chequeSerial || undefined,
      dueDateJalali: r.dueDateJalali || undefined,
      amountRials: r.amountRials,
      chequeStatus: r.chequeStatus || undefined,
      voucherNo: r.voucherNo ?? undefined,
      description: r.description,
    })),
    employees: employeesRows.map((r) => ({
      ...(r.extra || {}),
      id: r.id,
      personnelCode: r.personnelCode,
      fullName: r.fullName,
      nationalId: r.nationalId,
      department: r.department,
      jobTitle: r.jobTitle,
      baseSalaryRials: r.baseSalaryRials,
      housingAllowanceRials: r.housingAllowanceRials,
      childAllowanceRials: r.childAllowanceRials,
      bankSheba: r.bankSheba,
    })),
    payrollSlips: payrollSlipsRows.map((r) => ({
      ...(r.extra || {}),
      id: r.id,
      yearMonth: r.yearMonth,
      employeeId: r.employeeId,
      employeeName: r.employeeName,
      personnelCode: r.personnelCode,
      workedDays: r.workedDays,
      overtimeHours: r.overtimeHours,
      grossPayRials: r.grossPayRials,
      insuranceEmployeeRials: r.insuranceEmployeeRials,
      insuranceEmployerRials: r.insuranceEmployerRials,
      taxRials: r.taxRials,
      netPayableRials: r.netPayableRials,
      voucherNo: r.voucherNo ?? undefined,
    })),
    fixedAssets: fixedAssetsRows.map((r) => ({
      ...(r.extra || {}),
      id: r.id,
      assetCode: r.assetCode,
      title: r.title,
      category: r.category,
      purchaseDateJalali: r.purchaseDateJalali,
      costRials: r.costRials,
      salvageValueRials: r.salvageValueRials,
      depreciationMethod: r.depreciationMethod,
      annualRatePercent: r.annualRatePercent,
      accumulatedDepRials: r.accumulatedDepRials,
      bookValueRials: r.bookValueRials,
      location: r.location,
    })),
    chartOfAccounts: hydrateChartOfAccounts(
      chartRows.map((r) => ({
        ...(r.extra || {}),
        id: r.id,
        code: r.code,
        title: r.title,
        level: r.level,
        parentCode: r.parentCode || undefined,
        nature: r.nature,
        systemRole: r.systemRole || undefined,
      })),
      compRow.cutoverConfig
    ),
    vouchers: vouchersRows
      .map((r) => ({
        ...(r.extra || {}),
        id: r.id,
        voucherNo: r.voucherNo,
        dateJalali: r.dateJalali,
        type: r.voucherType,
        status: r.status,
        description: r.description,
        referenceId: r.referenceId || undefined,
        createdBy: r.createdBy,
        createdAt: r.createdAtMs,
        lines: linesByVoucher.get(r.id) || [],
      }))
      .sort((a, b) => (b.voucherNo || 0) - (a.voucherNo || 0)),
  };
}

// Parallel multi-connection reader: executes the 23 ERP table reads concurrently in bounded waves
// and verifies revision consistency before & after (fallback to REPEATABLE READ tx only on mid-read write).
async function readCompanyStateParallel(db, companyId, { coreOnly = false, recentCartonsLimit = ERP_CORE_RECENT_CARTONS_LIMIT } = {}) {
  const [compRow] = await db
    .select()
    .from(erpCompanies)
    .where(eq(erpCompanies.companyId, companyId))
    .limit(1);
  if (!compRow) return null;
  const revBefore = safeInt(compRow.revision, 1);

  const [
    productionLinesRows,
    commodityGroupsRows,
    warehousesRows,
    itemsRows,
    bomsRows,
    productionOrdersRows,
    partiesRows,
    bankAccountsRows,
    productionVouchersRows,
    warehouseDocumentsRows,
    warehouseLegacyRows,
    salesOrdersRows,
    remittancesRows,
    tradeDocsRows,
    chequeBooksRows,
    treasuryDocsRows,
    employeesRows,
    payrollSlipsRows,
    fixedAssetsRows,
    chartRows,
    vouchersRows,
    voucherLinesRows,
    cartonResult,
  ] = await Promise.all([
    db.select().from(erpProductionLines).where(eq(erpProductionLines.companyId, companyId)),
    db.select().from(erpCommodityGroups).where(eq(erpCommodityGroups.companyId, companyId)),
    db.select().from(erpWarehouses).where(eq(erpWarehouses.companyId, companyId)),
    db.select().from(erpItems).where(eq(erpItems.companyId, companyId)),
    db.select().from(erpBoms).where(eq(erpBoms.companyId, companyId)),
    db.select().from(erpProductionOrders).where(eq(erpProductionOrders.companyId, companyId)),
    db.select().from(erpParties).where(eq(erpParties.companyId, companyId)),
    db.select().from(erpBankAccounts).where(eq(erpBankAccounts.companyId, companyId)),
    db.select().from(erpProductionVouchers).where(eq(erpProductionVouchers.companyId, companyId)),
    db.select().from(erpWarehouseDocuments).where(eq(erpWarehouseDocuments.companyId, companyId)),
    db.select().from(erpWarehouseLegacyDocs).where(eq(erpWarehouseLegacyDocs.companyId, companyId)),
    db.select().from(erpSalesOrders).where(eq(erpSalesOrders.companyId, companyId)),
    db.select().from(erpRemittances).where(eq(erpRemittances.companyId, companyId)),
    db.select().from(erpTradeDocs).where(eq(erpTradeDocs.companyId, companyId)),
    db.select().from(erpChequeBooks).where(eq(erpChequeBooks.companyId, companyId)),
    db.select().from(erpTreasuryDocs).where(eq(erpTreasuryDocs.companyId, companyId)),
    db.select().from(erpEmployees).where(eq(erpEmployees.companyId, companyId)),
    db.select().from(erpPayrollSlips).where(eq(erpPayrollSlips.companyId, companyId)),
    db.select().from(erpFixedAssets).where(eq(erpFixedAssets.companyId, companyId)),
    db.select().from(erpChartOfAccounts).where(eq(erpChartOfAccounts.companyId, companyId)),
    db.select().from(erpVouchers).where(eq(erpVouchers.companyId, companyId)),
    db.select().from(erpVoucherLines).where(eq(erpVoucherLines.companyId, companyId)),
    coreOnly
      ? Promise.all([
          db
            .select()
            .from(erpCartonLabels)
            .where(eq(erpCartonLabels.companyId, companyId))
            .orderBy(desc(erpCartonLabels.createdAtMs))
            .limit(recentCartonsLimit),
          db
            .select({ cnt: drizzleSql`count(*)::int` })
            .from(erpCartonLabels)
            .where(eq(erpCartonLabels.companyId, companyId)),
        ])
      : db.select().from(erpCartonLabels).where(eq(erpCartonLabels.companyId, companyId)),
  ]);

  const [compAfter] = await db
    .select({ revision: erpCompanies.revision })
    .from(erpCompanies)
    .where(eq(erpCompanies.companyId, companyId))
    .limit(1);
  if (compAfter && safeInt(compAfter.revision, 1) !== revBefore) {
    // Concurrent write occurred mid-read; fall back to strict MVCC snapshot read
    return await db.transaction(async (tx) => {
      await tx.execute(drizzleSql`SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY`);
      const fullSnap = await readCompanyStateInsideTx(tx, companyId);
      return coreOnly ? buildCoreStateSlice(fullSnap, recentCartonsLimit) : fullSnap;
    });
  }

  const cartonLabelsRows = coreOnly ? cartonResult[0] : cartonResult;
  const cartonLabelsTotalCount = coreOnly ? Number(cartonResult[1]?.[0]?.cnt || cartonLabelsRows.length) : cartonLabelsRows.length;

  return hydrateCompanyStateFromRows(
    compRow,
    {
      productionLinesRows,
      commodityGroupsRows,
      warehousesRows,
      itemsRows,
      bomsRows,
      productionOrdersRows,
      cartonLabelsRows,
      cartonLabelsTotalCount,
      productionVouchersRows,
      warehouseDocumentsRows,
      warehouseLegacyRows,
      salesOrdersRows,
      remittancesRows,
      tradeDocsRows,
      partiesRows,
      bankAccountsRows,
      chequeBooksRows,
      treasuryDocsRows,
      employeesRows,
      payrollSlipsRows,
      fixedAssetsRows,
      chartRows,
      vouchersRows,
      voucherLinesRows,
    },
    { coreOnly }
  );
}

async function readCompanyStateInsideTx(tx, companyId) {
  const [compRow] = await tx
    .select()
    .from(erpCompanies)
    .where(eq(erpCompanies.companyId, companyId))
    .limit(1);

  if (!compRow) return null;

  const productionLinesRows = await tx.select().from(erpProductionLines).where(eq(erpProductionLines.companyId, companyId));
  const commodityGroupsRows = await tx.select().from(erpCommodityGroups).where(eq(erpCommodityGroups.companyId, companyId));
  const warehousesRows = await tx.select().from(erpWarehouses).where(eq(erpWarehouses.companyId, companyId));
  const itemsRows = await tx.select().from(erpItems).where(eq(erpItems.companyId, companyId));
  const bomsRows = await tx.select().from(erpBoms).where(eq(erpBoms.companyId, companyId));
  const productionOrdersRows = await tx.select().from(erpProductionOrders).where(eq(erpProductionOrders.companyId, companyId));
  const cartonLabelsRows = await tx.select().from(erpCartonLabels).where(eq(erpCartonLabels.companyId, companyId));
  const productionVouchersRows = await tx.select().from(erpProductionVouchers).where(eq(erpProductionVouchers.companyId, companyId));
  const warehouseDocumentsRows = await tx.select().from(erpWarehouseDocuments).where(eq(erpWarehouseDocuments.companyId, companyId));
  const warehouseLegacyRows = await tx.select().from(erpWarehouseLegacyDocs).where(eq(erpWarehouseLegacyDocs.companyId, companyId));
  const salesOrdersRows = await tx.select().from(erpSalesOrders).where(eq(erpSalesOrders.companyId, companyId));
  const remittancesRows = await tx.select().from(erpRemittances).where(eq(erpRemittances.companyId, companyId));
  const tradeDocsRows = await tx.select().from(erpTradeDocs).where(eq(erpTradeDocs.companyId, companyId));
  const partiesRows = await tx.select().from(erpParties).where(eq(erpParties.companyId, companyId));
  const bankAccountsRows = await tx.select().from(erpBankAccounts).where(eq(erpBankAccounts.companyId, companyId));
  const chequeBooksRows = await tx.select().from(erpChequeBooks).where(eq(erpChequeBooks.companyId, companyId));
  const treasuryDocsRows = await tx.select().from(erpTreasuryDocs).where(eq(erpTreasuryDocs.companyId, companyId));
  const employeesRows = await tx.select().from(erpEmployees).where(eq(erpEmployees.companyId, companyId));
  const payrollSlipsRows = await tx.select().from(erpPayrollSlips).where(eq(erpPayrollSlips.companyId, companyId));
  const fixedAssetsRows = await tx.select().from(erpFixedAssets).where(eq(erpFixedAssets.companyId, companyId));
  const chartRows = await tx.select().from(erpChartOfAccounts).where(eq(erpChartOfAccounts.companyId, companyId));
  const vouchersRows = await tx.select().from(erpVouchers).where(eq(erpVouchers.companyId, companyId));
  const voucherLinesRows = await tx.select().from(erpVoucherLines).where(eq(erpVoucherLines.companyId, companyId));

  return hydrateCompanyStateFromRows(
    compRow,
    {
      productionLinesRows,
      commodityGroupsRows,
      warehousesRows,
      itemsRows,
      bomsRows,
      productionOrdersRows,
      cartonLabelsRows,
      productionVouchersRows,
      warehouseDocumentsRows,
      warehouseLegacyRows,
      salesOrdersRows,
      remittancesRows,
      tradeDocsRows,
      partiesRows,
      bankAccountsRows,
      chequeBooksRows,
      treasuryDocsRows,
      employeesRows,
      payrollSlipsRows,
      fixedAssetsRows,
      chartRows,
      vouchersRows,
      voucherLinesRows,
    },
    { coreOnly: false }
  );
}

const KNOWN_KEYS = {
  productionLines: new Set(['id', 'code', 'name', 'machineType', 'supervisorName', 'isActive', 'notes']),
  commodityGroups: new Set(['id', 'code', 'name', 'parentId', 'isActive', 'description']),
  warehouses: new Set(['id', 'code', 'name', 'type', 'warehouseType', 'location', 'managerName', 'assignedGroupIds', 'assignedItemIds']),
  items: new Set([
    'id', 'code', 'name', 'category', 'groupId', 'groupName', 'unit', 'warehouseId', 'stockQty',
    'unitCost', 'salesPrice', 'yarnCount', 'colorCode', 'colorName', 'grade', 'coneWeightGrams',
    'cartonWeightGrams', 'defaultConesPerCarton', 'isActive', 'isTareLocked',
  ]),
  boms: new Set([
    'id', 'code', 'title', 'finishedItemId', 'finishedItemCode', 'finishedItemName', 'version',
    'wastePercent', 'directLaborPerKg', 'factoryOverheadPerKg', 'components', 'status', 'totalCostPerKg',
  ]),
  productionOrders: new Set([
    'id', 'orderNo', 'dateJalali', 'machineCode', 'shift', 'supervisorName', 'productId',
    'productName', 'lotNumber', 'targetQtyKg', 'producedQtyKg', 'wasteQtyKg', 'status',
  ]),
  cartonLabels: new Set([
    'id', 'serialNumber', 'referenceCode', 'qrPayload', 'productId', 'productCode', 'productName',
    'yarnCount', 'colorName', 'lotNumber', 'machineCode', 'shift', 'grade', 'grossWeightKg',
    'conesCount', 'coneWeightGrams', 'cartonWeightGrams', 'totalTareKg', 'netWeightKg',
    'unitCostPerKg', 'totalCostRials', 'warehouseId', 'status', 'createdAt', 'createdDateJalali',
    'createdTimeExact', 'createdBy', 'productionLineId', 'productionVoucherNo',
    'productionArchiveCode', 'remittanceId', 'sourceSystem',
  ]),
  productionVouchers: new Set([
    'id', 'voucherNo', 'archiveCode', 'dateJalali', 'timeExact', 'lineId', 'lineName', 'itemId',
    'itemCode', 'itemName', 'cartonsCount', 'totalGrossWeightKg', 'totalTareKg', 'totalNetWeightKg',
    'operatorName', 'cartonIds', 'status', 'deliveredWarehouseId', 'deliveredWarehouseName',
    'deliveredDocNo', 'notes',
  ]),
  warehouseDocuments: new Set([
    'id', 'docNo', 'archiveCode', 'docType', 'dateJalali', 'timeExact', 'sourceWarehouseId',
    'sourceWarehouseName', 'targetWarehouseId', 'targetWarehouseName', 'partyName', 'partyCode',
    'driverName', 'plateNumber', 'productionVoucherId', 'referenceDocId', 'cartonIds',
    'cartonsCount', 'totalGrossWeightKg', 'totalNetWeightKg', 'status', 'receiverUserName',
    'createdBy', 'notes',
  ]),
  salesOrders: new Set([
    'id', 'orderNo', 'orderType', 'dateJalali', 'partyName', 'partyCode', 'deliveryDueDate',
    'status', 'items', 'notes',
  ]),
  remittances: new Set([
    'id', 'remittanceNo', 'dateJalali', 'customerName', 'customerCode', 'driverName', 'plateNumber',
    'status', 'items', 'notes', 'createdAt', 'createdBy', 'invoiceId', 'exitPermitId', 'exitPermitNumber',
  ]),
  tradeDocs: new Set([
    'id', 'docNo', 'docType', 'dateJalali', 'partyName', 'partyCode', 'warehouseId', 'remittanceId',
    'items', 'discountAmount', 'taxAmount', 'netTotalAmount', 'voucherId', 'notes', 'createdAt', 'createdBy',
  ]),
  parties: new Set(['id', 'code', 'name', 'type', 'partyType', 'nationalId', 'phone', 'city', 'creditLimitRials']),
  bankAccounts: new Set(['id', 'code', 'bankName', 'branchName', 'accountNo', 'shebaNo', 'accountType', 'balanceRials', 'tafziliCode']),
  chequeBooks: new Set(['id', 'bankAccountId', 'bankName', 'series', 'fromSerial', 'toSerial', 'leavesCount', 'usedLeaves', 'status']),
  treasuryDocs: new Set([
    'id', 'docNo', 'docType', 'dateJalali', 'partyName', 'partyCode', 'bankName', 'sayadiId',
    'chequeSerial', 'dueDateJalali', 'amountRials', 'chequeStatus', 'voucherNo', 'description',
  ]),
  employees: new Set([
    'id', 'personnelCode', 'fullName', 'nationalId', 'department', 'jobTitle', 'baseSalaryRials',
    'housingAllowanceRials', 'childAllowanceRials', 'bankSheba',
  ]),
  payrollSlips: new Set([
    'id', 'yearMonth', 'employeeId', 'employeeName', 'personnelCode', 'workedDays', 'overtimeHours',
    'grossPayRials', 'insuranceEmployeeRials', 'insuranceEmployerRials', 'taxRials', 'netPayableRials', 'voucherNo',
  ]),
  fixedAssets: new Set([
    'id', 'assetCode', 'title', 'category', 'purchaseDateJalali', 'costRials', 'salvageValueRials',
    'depreciationMethod', 'annualRatePercent', 'accumulatedDepRials', 'bookValueRials', 'location',
  ]),
  chartOfAccounts: new Set(['id', 'code', 'title', 'level', 'parentCode', 'nature', 'systemRole']),
  vouchers: new Set([
    'id', 'voucherNo', 'dateJalali', 'type', 'voucherType', 'status', 'description', 'referenceId',
    'createdBy', 'createdAt', 'lines',
  ]),
  voucherLines: new Set(['id', 'accountCode', 'accountTitle', 'tafziliName', 'debit', 'credit', 'description']),
};

function sanitizeRowForPgInsert(row) {
  if (!row || typeof row !== 'object') return row;
  const clean = {};
  for (const [k, v] of Object.entries(row)) {
    if (v === undefined) continue;
    if (v === null || typeof v === 'boolean' || v instanceof Date) {
      clean[k] = v;
    } else if (typeof v === 'string') {
      clean[k] = stripPgNullBytes(v);
    } else if (typeof v === 'number') {
      clean[k] = Number.isFinite(v) ? v : 0;
    } else if (typeof v === 'object') {
      clean[k] = sanitizePgJson(v, 0);
    } else {
      clean[k] = v;
    }
  }
  return clean;
}

async function insertBatched(tx, table, rows, chunkSize = 500) {
  if (!rows || rows.length === 0) return;
  // Deduplicate by primary key (companyId + id) keeping the latest version, and strip PG-invalid \u0000 bytes
  const deduped = [];
  const keyToIdx = new Map();
  for (const rawRow of rows) {
    if (!rawRow || typeof rawRow !== 'object') continue;
    const cleanRow = sanitizeRowForPgInsert(rawRow);
    if (cleanRow.id != null) {
      const pkKey = `${cleanRow.companyId ?? ''}::${cleanRow.voucherId ?? ''}::${String(cleanRow.id)}`;
      if (keyToIdx.has(pkKey)) {
        deduped[keyToIdx.get(pkKey)] = cleanRow;
      } else {
        keyToIdx.set(pkKey, deduped.length);
        deduped.push(cleanRow);
      }
    } else {
      deduped.push(cleanRow);
    }
  }

  for (let i = 0; i < deduped.length; i += chunkSize) {
    const chunk = deduped.slice(i, i + chunkSize);
    await tx.insert(table).values(chunk).onConflictDoNothing();
  }
}

function mapCartonLabelRowForPg(companyId, r, i) {
  return {
    companyId,
    id: ensureId(r, 'lbl', i),
    serialNumber: safeStr(r.serialNumber),
    referenceCode: safeStr(r.referenceCode),
    qrPayload: safeStr(r.qrPayload),
    productId: safeStr(r.productId),
    productCode: safeStr(r.productCode),
    productName: safeStr(r.productName),
    yarnCount: safeStr(r.yarnCount),
    colorName: safeStr(r.colorName),
    lotNumber: safeStr(r.lotNumber),
    machineCode: safeStr(r.machineCode),
    shift: safeStr(r.shift),
    grade: safeStr(r.grade, 'A'),
    grossWeightKg: safeNum(r.grossWeightKg, 0),
    conesCount: safeInt(r.conesCount, 6),
    coneWeightGrams: safeNum(r.coneWeightGrams, 110),
    cartonWeightGrams: safeNum(r.cartonWeightGrams, 1450),
    totalTareKg: safeNum(r.totalTareKg, 0),
    netWeightKg: safeNum(r.netWeightKg, 0),
    unitCostPerKg: safeNum(r.unitCostPerKg, 0),
    totalCostRials: safeNum(r.totalCostRials, 0),
    warehouseId: safeStr(r.warehouseId),
    status: safeStr(r.status, 'IN_STOCK'),
    createdAtMs: safeBigInt(r.createdAt, Date.now()),
    createdDateJalali: safeStr(r.createdDateJalali),
    createdTimeExact: safeStr(r.createdTimeExact),
    createdBy: safeStr(r.createdBy),
    productionLineId: r.productionLineId ? String(r.productionLineId) : null,
    productionVoucherNo: r.productionVoucherNo ? String(r.productionVoucherNo) : null,
    productionArchiveCode: r.productionArchiveCode ? String(r.productionArchiveCode) : null,
    remittanceId: r.remittanceId ? String(r.remittanceId) : null,
    sourceSystem: safeStr(r.sourceSystem || r.source, 'DELKAM'),
    extra: pickExtra(r, KNOWN_KEYS.cartonLabels),
  };
}

// Memory-safe chunked insert for very large tables (e.g. 85,000+ erp_carton_labels rows).
// Keeps only a lightweight PK->index Map during deduplication, then maps & sanitizes one chunk
// at a time so V8 heap stays flat and PG bind params stay safely below 65,535.
async function insertRowsStreamingDeduped(
  tx,
  table,
  companyId,
  sourceRows,
  mapRowFn,
  { chunkSize = 1000, onProgress = null, label = 'رکورد' } = {}
) {
  if (!Array.isArray(sourceRows) || sourceRows.length === 0) return 0;
  const safeChunkSize = Math.max(50, Math.min(1500, Math.floor(chunkSize)));
  const lastIdxById = new Map();
  const nullIdIndices = [];
  for (let i = 0; i < sourceRows.length; i++) {
    const raw = sourceRows[i];
    if (!raw || typeof raw !== 'object') continue;
    const idStr = raw.id != null ? String(raw.id) : null;
    if (idStr) {
      lastIdxById.set(idStr, i);
    } else {
      nullIdIndices.push(i);
    }
  }
  const uniqueIndices = [];
  for (const idx of lastIdxById.values()) uniqueIndices.push(idx);
  for (const idx of nullIdIndices) uniqueIndices.push(idx);
  uniqueIndices.sort((a, b) => a - b);

  const total = uniqueIndices.length;
  let inserted = 0;
  let chunk = [];
  for (let pos = 0; pos < total; pos++) {
    const idx = uniqueIndices[pos];
    const mapped = mapRowFn(companyId, sourceRows[idx], idx);
    chunk.push(sanitizeRowForPgInsert(mapped));
    if (chunk.length >= safeChunkSize || pos === total - 1) {
      await tx.insert(table).values(chunk).onConflictDoNothing();
      inserted += chunk.length;
      chunk = [];
      if (typeof onProgress === 'function' && (inserted === total || inserted % (safeChunkSize * 5) === 0 || total <= safeChunkSize * 5)) {
        try {
          onProgress(`در حال ذخیره ${inserted.toLocaleString('fa-IR')} از ${total.toLocaleString('fa-IR')} ${label} در دیتابیس مرکزی PostgreSQL...`);
        } catch {}
      }
    }
  }
  return inserted;
}

async function copyCartonLabelsBetweenCompaniesInTx(tx, sourceCompanyId, targetCompanyId) {
  await tx.delete(erpCartonLabels).where(eq(erpCartonLabels.companyId, targetCompanyId));
  await tx.execute(drizzleSql`
    INSERT INTO erp_carton_labels (
      company_id, id, serial_number, reference_code, qr_payload,
      product_id, product_code, product_name, yarn_count, color_name,
      lot_number, machine_code, shift, grade, gross_weight_kg,
      cones_count, cone_weight_grams, carton_weight_grams, total_tare_kg,
      net_weight_kg, unit_cost_per_kg, total_cost_rials, warehouse_id,
      status, created_at_ms, created_date_jalali, created_time_exact,
      created_by, production_line_id, production_voucher_no,
      production_archive_code, remittance_id, source_system, extra
    )
    SELECT
      ${targetCompanyId}, id, serial_number, reference_code, qr_payload,
      product_id, product_code, product_name, yarn_count, color_name,
      lot_number, machine_code, shift, grade, gross_weight_kg,
      cones_count, cone_weight_grams, carton_weight_grams, total_tare_kg,
      net_weight_kg, unit_cost_per_kg, total_cost_rials, warehouse_id,
      status, created_at_ms, created_date_jalali, created_time_exact,
      created_by, production_line_id, production_voucher_no,
      production_archive_code, remittance_id, source_system, extra
    FROM erp_carton_labels
    WHERE company_id = ${sourceCompanyId}
    ON CONFLICT DO NOTHING
  `);
}

// Fast collection equality check so untouched tables (especially 85,000+ erp_carton_labels)
// are NEVER deleted and re-inserted when posting an accounting voucher, cheque, invoice, or warehouse doc.
function areCollectionArraysIdentical(prevArr, nextArr) {
  if (prevArr === nextArr) return true;
  const a = Array.isArray(prevArr) ? prevArr : [];
  const b = Array.isArray(nextArr) ? nextArr : [];
  if (a.length !== b.length) return false;
  if (a.length === 0) return true;
  for (let i = 0; i < a.length; i++) {
    const x = a[i];
    const y = b[i];
    if (x === y) continue;
    if (!x || !y) return false;
    if (x.id !== y.id) return false;
    if (JSON.stringify(x) !== JSON.stringify(y)) return false;
  }
  return true;
}

// Compute surgical row-level delta (added/modified rows + deleted IDs) for very large collections
function computeRowDelta(prevArr, nextArr) {
  const prevList = Array.isArray(prevArr) ? prevArr : [];
  const nextList = Array.isArray(nextArr) ? nextArr : [];
  const prevById = new Map();
  for (const r of prevList) {
    if (r && r.id != null) prevById.set(String(r.id), r);
  }
  const nextIds = new Set();
  const upserts = [];
  for (let i = 0; i < nextList.length; i++) {
    const r = nextList[i];
    if (!r || typeof r !== 'object') continue;
    const idStr = r.id != null ? String(r.id) : null;
    if (idStr) {
      nextIds.add(idStr);
      const prev = prevById.get(idStr);
      if (prev === r) continue;
      if (prev && JSON.stringify(prev) === JSON.stringify(r)) continue;
    }
    upserts.push(r);
  }
  const deletedIds = [];
  for (const idStr of prevById.keys()) {
    if (!nextIds.has(idStr)) deletedIds.push(idStr);
  }
  return { upserts, deletedIds };
}

async function deleteByIdsInChunks(tx, table, idColumn, companyId, ids, chunkSize = 500) {
  if (!Array.isArray(ids) || ids.length === 0) return;
  for (let i = 0; i < ids.length; i += chunkSize) {
    const slice = ids.slice(i, i + chunkSize);
    await tx.delete(table).where(and(eq(table.companyId, companyId), inArray(idColumn, slice)));
  }
}

async function writeCompanyStateInsideTx(tx, companyId, state, nextRevision, prevState = null, opts = {}) {
  const onlySet = Array.isArray(opts?.onlyCollections) ? new Set(opts.onlyCollections) : null;
  const shouldWrite = (colKey, prevVal, nextVal) => {
    if (onlySet) return onlySet.has(colKey);
    if (!prevState) return true;
    return !areCollectionArraysIdentical(prevVal, nextVal);
  };

  const cartonChanged = shouldWrite('cartonLabels', prevState?.cartonLabels, state?.cartonLabels);
  const cartonCount = cartonChanged && Array.isArray(state?.cartonLabels) ? state.cartonLabels.length : 0;
  await tx.execute(
    cartonCount > 5000
      ? drizzleSql`SET LOCAL statement_timeout = '600000'`
      : drizzleSql`SET LOCAL statement_timeout = '240000'`
  );
  const companyName = safeStr(state.companyName, 'شرکت تولیدی');
  const nextSeq = Math.max(
    safeInt(state.nextCartonSeq, 10001),
    safeInt(state.nextSerialCounter, 10001),
    10001
  );
  const nextVoucherNo = Math.max(safeInt(state.nextVoucherNo, 1), 1);

  const cutoverToStore = sanitizePgJson({
    ...(state.cutoverConfig || DEFAULT_CUTOVER_CONFIG),
    ...(Array.isArray(state.warehouseGroups) ? { _warehouseGroups: state.warehouseGroups } : {}),
    ...(Array.isArray(state.hambaftLots) ? { _hambaftLots: state.hambaftLots } : {}),
  });
  const fiscalYearsSafe = sanitizePgJson(
    Array.isArray(state.fiscalYears) ? state.fiscalYears : ['1405', '1404', '1403']
  );
  const labelTplSafe = sanitizePgJson(state.labelTemplateConfig || DEFAULT_LABEL_TEMPLATE_CONFIG);
  const scaleCfgSafe = sanitizePgJson(state.scaleConfig || DEFAULT_SCALE_CONFIG);

  await tx
    .insert(erpCompanies)
    .values({
      companyId,
      companyName,
      activeFiscalYear: safeStr(state.activeFiscalYear, '1405'),
      fiscalYears: fiscalYearsSafe,
      nextCartonSeq: nextSeq,
      nextVoucherNo,
      cutoverConfig: cutoverToStore,
      labelTemplateConfig: labelTplSafe,
      scaleConfig: scaleCfgSafe,
      revision: nextRevision,
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: erpCompanies.companyId,
      set: {
        companyName,
        activeFiscalYear: safeStr(state.activeFiscalYear, '1405'),
        fiscalYears: fiscalYearsSafe,
        nextCartonSeq: nextSeq,
        nextVoucherNo,
        cutoverConfig: cutoverToStore,
        labelTemplateConfig: labelTplSafe,
        scaleConfig: scaleCfgSafe,
        revision: nextRevision,
        updatedAt: new Date(),
      },
    });

  // Only delete & re-write tables that ACTUALLY changed (never wipe 85,000 cartons on an unrelated save!)
  const writeProductionLines = shouldWrite('productionLines', prevState?.productionLines, state?.productionLines);
  const writeCommodityGroups = shouldWrite('commodityGroups', prevState?.commodityGroups, state?.commodityGroups);
  const writeWarehouses = shouldWrite('warehouses', prevState?.warehouses, state?.warehouses);
  const writeItems = shouldWrite('items', prevState?.items, state?.items);
  const writeBoms = shouldWrite('boms', prevState?.boms, state?.boms);
  const writeProductionOrders = shouldWrite('productionOrders', prevState?.productionOrders, state?.productionOrders);
  const writeProductionVouchers = shouldWrite('productionVouchers', prevState?.productionVouchers, state?.productionVouchers);
  const writeWarehouseDocuments = shouldWrite('warehouseDocuments', prevState?.warehouseDocuments, state?.warehouseDocuments);
  const writeWarehouseDocs = shouldWrite('warehouseDocs', prevState?.warehouseDocs, state?.warehouseDocs);
  const writeSalesOrders = shouldWrite('salesOrders', prevState?.salesOrders, state?.salesOrders);
  const writeRemittances = shouldWrite('remittances', prevState?.remittances, state?.remittances);
  const writeTradeDocs = shouldWrite('tradeDocs', prevState?.tradeDocs, state?.tradeDocs);
  const writeParties = shouldWrite('parties', prevState?.parties, state?.parties);
  const writeBankAccounts = shouldWrite('bankAccounts', prevState?.bankAccounts, state?.bankAccounts);
  const writeChequeBooks = shouldWrite('chequeBooks', prevState?.chequeBooks, state?.chequeBooks);
  const writeTreasuryDocs = shouldWrite('treasuryDocs', prevState?.treasuryDocs, state?.treasuryDocs);
  const prevEmpSource = Array.isArray(prevState?.employees) && prevState.employees.length > 0
    ? prevState.employees
    : (Array.isArray(prevState?.payrollEmployees) ? prevState.payrollEmployees : []);
  const empSource = Array.isArray(state.employees) && state.employees.length > 0
    ? state.employees
    : (Array.isArray(state.payrollEmployees) ? state.payrollEmployees : []);
  const writeEmployees = shouldWrite('employees', prevEmpSource, empSource);
  const writePayrollSlips = shouldWrite('payrollSlips', prevState?.payrollSlips, state?.payrollSlips);
  const writeFixedAssets = shouldWrite('fixedAssets', prevState?.fixedAssets, state?.fixedAssets);
  const writeChartOfAccounts = shouldWrite('chartOfAccounts', prevState?.chartOfAccounts, state?.chartOfAccounts);
  const writeVouchers = shouldWrite('vouchers', prevState?.vouchers, state?.vouchers);

  if (writeProductionLines) {
    await tx.delete(erpProductionLines).where(eq(erpProductionLines.companyId, companyId));
    await insertBatched(
      tx,
      erpProductionLines,
      (state.productionLines || []).map((r, i) => ({
        companyId,
        id: ensureId(r, 'line', i),
        code: safeStr(r.code),
        name: safeStr(r.name, 'خط تولید'),
        machineType: safeStr(r.machineType),
        supervisorName: safeStr(r.supervisorName),
        isActive: r.isActive !== false,
        notes: safeStr(r.notes),
        extra: pickExtra(r, KNOWN_KEYS.productionLines),
      }))
    );
  }

  if (writeCommodityGroups) {
    await tx.delete(erpCommodityGroups).where(eq(erpCommodityGroups.companyId, companyId));
    await insertBatched(
      tx,
      erpCommodityGroups,
      (state.commodityGroups || []).map((r, i) => ({
        companyId,
        id: ensureId(r, 'grp', i),
        code: safeStr(r.code),
        name: safeStr(r.name, 'گروه کالا'),
        parentId: r.parentId ? String(r.parentId) : null,
        isActive: r.isActive !== false,
        description: safeStr(r.description),
        extra: pickExtra(r, KNOWN_KEYS.commodityGroups),
      }))
    );
  }

  if (writeWarehouses) {
    await tx.delete(erpWarehouses).where(eq(erpWarehouses.companyId, companyId));
    await insertBatched(
      tx,
      erpWarehouses,
      (state.warehouses || []).map((r, i) => ({
        companyId,
        id: ensureId(r, 'wh', i),
        code: safeStr(r.code),
        name: safeStr(r.name, 'انبار'),
        warehouseType: safeStr(r.type || r.warehouseType, 'GENERAL'),
        location: safeStr(r.location),
        managerName: safeStr(r.managerName),
        assignedGroupIds: Array.isArray(r.assignedGroupIds) ? r.assignedGroupIds : [],
        assignedItemIds: Array.isArray(r.assignedItemIds) ? r.assignedItemIds : [],
        extra: pickExtra(r, KNOWN_KEYS.warehouses),
      }))
    );
  }

  if (writeItems) {
    await tx.delete(erpItems).where(eq(erpItems.companyId, companyId));
    await insertBatched(
      tx,
      erpItems,
      (state.items || []).map((r, i) => ({
        companyId,
        id: ensureId(r, 'itm', i),
        code: safeStr(r.code),
        name: safeStr(r.name, 'کالا'),
        category: safeStr(r.category, 'FINISHED_YARN'),
        groupId: r.groupId ? String(r.groupId) : null,
        groupName: safeStr(r.groupName),
        unit: safeStr(r.unit, 'کیلوگرم'),
        warehouseId: safeStr(r.warehouseId),
        stockQty: safeNum(r.stockQty, 0),
        unitCost: safeNum(r.unitCost, 0),
        salesPrice: safeNum(r.salesPrice, 0),
        yarnCount: safeStr(r.yarnCount),
        colorCode: safeStr(r.colorCode),
        colorName: safeStr(r.colorName),
        grade: safeStr(r.grade, ''),
        coneWeightGrams: safeNum(r.coneWeightGrams, 110),
        cartonWeightGrams: safeNum(r.cartonWeightGrams, 1450),
        defaultConesPerCarton: safeInt(r.defaultConesPerCarton, 6),
        isActive: r.isActive !== false,
        isTareLocked: Boolean(r.isTareLocked),
        extra: pickExtra(r, KNOWN_KEYS.items),
      }))
    );
  }

  if (writeBoms) {
    await tx.delete(erpBoms).where(eq(erpBoms.companyId, companyId));
    await insertBatched(
      tx,
      erpBoms,
      (state.boms || []).map((r, i) => ({
        companyId,
        id: ensureId(r, 'bom', i),
        code: safeStr(r.code),
        title: safeStr(r.title),
        finishedItemId: safeStr(r.finishedItemId),
        finishedItemCode: safeStr(r.finishedItemCode),
        finishedItemName: safeStr(r.finishedItemName),
        version: safeStr(r.version, '1.0'),
        wastePercent: safeNum(r.wastePercent, 0),
        directLaborPerKg: safeNum(r.directLaborPerKg, 0),
        factoryOverheadPerKg: safeNum(r.factoryOverheadPerKg, 0),
        components: Array.isArray(r.components) ? r.components : [],
        status: safeStr(r.status, 'ACTIVE'),
        totalCostPerKg: safeNum(r.totalCostPerKg, 0),
        extra: pickExtra(r, KNOWN_KEYS.boms),
      }))
    );
  }

  if (writeProductionOrders) {
    await tx.delete(erpProductionOrders).where(eq(erpProductionOrders.companyId, companyId));
    await insertBatched(
      tx,
      erpProductionOrders,
      (state.productionOrders || []).map((r, i) => ({
        companyId,
        id: ensureId(r, 'po', i),
        orderNo: safeStr(r.orderNo),
        dateJalali: safeStr(r.dateJalali),
        machineCode: safeStr(r.machineCode),
        shift: safeStr(r.shift),
        supervisorName: safeStr(r.supervisorName),
        productId: safeStr(r.productId),
        productName: safeStr(r.productName),
        lotNumber: safeStr(r.lotNumber),
        targetQtyKg: safeNum(r.targetQtyKg, 0),
        producedQtyKg: safeNum(r.producedQtyKg, 0),
        wasteQtyKg: safeNum(r.wasteQtyKg, 0),
        status: safeStr(r.status, 'IN_PROGRESS'),
        extra: pickExtra(r, KNOWN_KEYS.productionOrders),
      }))
    );
  }

  if (cartonChanged) {
    const prevCartons = prevState?.cartonLabels;
    const nextCartons = state.cartonLabels || [];
    let usedSurgicalCartonDelta = false;
    if (prevState && Array.isArray(prevCartons) && prevCartons.length > 500) {
      const { upserts, deletedIds } = computeRowDelta(prevCartons, nextCartons);
      if (upserts.length + deletedIds.length <= 500) {
        const idsToRemove = [...deletedIds, ...upserts.map((r) => r?.id).filter(Boolean).map(String)];
        await deleteByIdsInChunks(tx, erpCartonLabels, erpCartonLabels.id, companyId, idsToRemove);
        if (upserts.length > 0) {
          await insertRowsStreamingDeduped(
            tx,
            erpCartonLabels,
            companyId,
            upserts,
            mapCartonLabelRowForPg,
            { chunkSize: 500, label: 'بارکد کارتن' }
          );
        }
        usedSurgicalCartonDelta = true;
      }
    }
    if (!usedSurgicalCartonDelta) {
      await tx.delete(erpCartonLabels).where(eq(erpCartonLabels.companyId, companyId));
      await insertRowsStreamingDeduped(
        tx,
        erpCartonLabels,
        companyId,
        nextCartons,
        mapCartonLabelRowForPg,
        { chunkSize: 1000, label: 'بارکد کارتن' }
      );
    }
  }

  if (writeProductionVouchers) {
    await tx.delete(erpProductionVouchers).where(eq(erpProductionVouchers.companyId, companyId));
    await insertBatched(
      tx,
      erpProductionVouchers,
      (state.productionVouchers || []).map((r, i) => ({
        companyId,
        id: ensureId(r, 'pv', i),
        voucherNo: safeStr(r.voucherNo),
        archiveCode: safeStr(r.archiveCode),
        dateJalali: safeStr(r.dateJalali),
        timeExact: safeStr(r.timeExact),
        lineId: safeStr(r.lineId),
        lineName: safeStr(r.lineName),
        itemId: safeStr(r.itemId),
        itemCode: safeStr(r.itemCode),
        itemName: safeStr(r.itemName),
        cartonsCount: safeInt(r.cartonsCount, 0),
        totalGrossWeightKg: safeNum(r.totalGrossWeightKg, 0),
        totalTareKg: safeNum(r.totalTareKg, 0),
        totalNetWeightKg: safeNum(r.totalNetWeightKg, 0),
        operatorName: safeStr(r.operatorName),
        cartonIds: Array.isArray(r.cartonIds) ? r.cartonIds : [],
        status: safeStr(r.status, 'PENDING_WAREHOUSE_DELIVERY'),
        deliveredWarehouseId: r.deliveredWarehouseId ? String(r.deliveredWarehouseId) : null,
        deliveredWarehouseName: r.deliveredWarehouseName ? String(r.deliveredWarehouseName) : null,
        deliveredDocNo: r.deliveredDocNo ? String(r.deliveredDocNo) : null,
        notes: safeStr(r.notes),
        extra: pickExtra(r, KNOWN_KEYS.productionVouchers),
      }))
    );
  }

  if (writeWarehouseDocuments) {
    await tx.delete(erpWarehouseDocuments).where(eq(erpWarehouseDocuments.companyId, companyId));
    await insertBatched(
      tx,
      erpWarehouseDocuments,
      (state.warehouseDocuments || []).map((r, i) => ({
        companyId,
        id: ensureId(r, 'whd', i),
        docNo: safeStr(r.docNo),
        archiveCode: safeStr(r.archiveCode),
        docType: safeStr(r.docType, 'RECEIPT_PRODUCTION'),
        dateJalali: safeStr(r.dateJalali),
        timeExact: safeStr(r.timeExact),
        sourceWarehouseId: r.sourceWarehouseId ? String(r.sourceWarehouseId) : null,
        sourceWarehouseName: r.sourceWarehouseName ? String(r.sourceWarehouseName) : null,
        targetWarehouseId: r.targetWarehouseId ? String(r.targetWarehouseId) : null,
        targetWarehouseName: r.targetWarehouseName ? String(r.targetWarehouseName) : null,
        partyName: r.partyName ? String(r.partyName) : null,
        partyCode: r.partyCode ? String(r.partyCode) : null,
        driverName: r.driverName ? String(r.driverName) : null,
        plateNumber: r.plateNumber ? String(r.plateNumber) : null,
        productionVoucherId: r.productionVoucherId ? String(r.productionVoucherId) : null,
        referenceDocId: r.referenceDocId ? String(r.referenceDocId) : null,
        cartonIds: Array.isArray(r.cartonIds) ? r.cartonIds : [],
        cartonsCount: safeInt(r.cartonsCount, 0),
        totalGrossWeightKg: safeNum(r.totalGrossWeightKg, 0),
        totalNetWeightKg: safeNum(r.totalNetWeightKg, 0),
        status: safeStr(r.status, 'COMPLETED'),
        receiverUserName: r.receiverUserName ? String(r.receiverUserName) : null,
        createdBy: safeStr(r.createdBy),
        notes: safeStr(r.notes),
        extra: pickExtra(r, KNOWN_KEYS.warehouseDocuments),
      }))
    );
  }

  if (writeWarehouseDocs) {
    await tx.delete(erpWarehouseLegacyDocs).where(eq(erpWarehouseLegacyDocs.companyId, companyId));
    await insertBatched(
      tx,
      erpWarehouseLegacyDocs,
      (state.warehouseDocs || []).map((r, i) => ({
        companyId,
        id: ensureId(r, 'wld', i),
        docNo: safeStr(r.docNo),
        docType: safeStr(r.docType, 'RECEIPT_PRODUCTION'),
        dateJalali: safeStr(r.dateJalali),
        warehouseId: safeStr(r.warehouseId),
        status: safeStr(r.status, 'FINALIZED'),
        data: r || {},
      }))
    );
  }

  if (writeSalesOrders) {
    await tx.delete(erpSalesOrders).where(eq(erpSalesOrders.companyId, companyId));
    await insertBatched(
      tx,
      erpSalesOrders,
      (state.salesOrders || []).map((r, i) => ({
        companyId,
        id: ensureId(r, 'ord', i),
        orderNo: safeStr(r.orderNo),
        orderType: safeStr(r.orderType, 'SALES_ORDER'),
        dateJalali: safeStr(r.dateJalali),
        partyName: safeStr(r.partyName),
        partyCode: safeStr(r.partyCode),
        deliveryDueDate: safeStr(r.deliveryDueDate),
        status: safeStr(r.status, 'PENDING_CARTABLE'),
        items: Array.isArray(r.items) ? r.items : [],
        notes: safeStr(r.notes),
        extra: pickExtra(r, KNOWN_KEYS.salesOrders),
      }))
    );
  }

  if (writeRemittances) {
    await tx.delete(erpRemittances).where(eq(erpRemittances.companyId, companyId));
    await insertBatched(
      tx,
      erpRemittances,
      (state.remittances || []).map((r, i) => ({
        companyId,
        id: ensureId(r, 'rem', i),
        remittanceNo: safeStr(r.remittanceNo),
        dateJalali: safeStr(r.dateJalali),
        customerName: safeStr(r.customerName),
        customerCode: safeStr(r.customerCode),
        driverName: safeStr(r.driverName),
        plateNumber: safeStr(r.plateNumber),
        status: safeStr(r.status, 'PENDING_TEHRAN_PRICING'),
        items: Array.isArray(r.items) ? r.items : [],
        notes: safeStr(r.notes),
        createdAtMs: safeBigInt(r.createdAt, Date.now()),
        createdBy: safeStr(r.createdBy),
        invoiceId: r.invoiceId ? String(r.invoiceId) : null,
        exitPermitId: r.exitPermitId ? String(r.exitPermitId) : null,
        exitPermitNumber: r.exitPermitNumber != null ? safeInt(r.exitPermitNumber) : null,
        extra: pickExtra(r, KNOWN_KEYS.remittances),
      }))
    );
  }

  if (writeTradeDocs) {
    await tx.delete(erpTradeDocs).where(eq(erpTradeDocs.companyId, companyId));
    await insertBatched(
      tx,
      erpTradeDocs,
      (state.tradeDocs || []).map((r, i) => ({
        companyId,
        id: ensureId(r, 'td', i),
        docNo: safeStr(r.docNo),
        docType: safeStr(r.docType || r.type, 'SALES'),
        dateJalali: safeStr(r.dateJalali),
        partyName: safeStr(r.partyName),
        partyCode: safeStr(r.partyCode),
        warehouseId: safeStr(r.warehouseId),
        remittanceId: r.remittanceId ? String(r.remittanceId) : null,
        items: Array.isArray(r.items) ? r.items : [],
        discountAmount: safeNum(r.discountAmount, 0),
        taxAmount: safeNum(r.taxAmount, 0),
        netTotalAmount: safeNum(r.netTotalAmount ?? r.totalAmount, 0),
        voucherId: r.voucherId ? String(r.voucherId) : null,
        notes: safeStr(r.notes),
        createdAtMs: safeBigInt(r.createdAt, Date.now()),
        createdBy: safeStr(r.createdBy),
        extra: pickExtra(r, KNOWN_KEYS.tradeDocs),
      }))
    );
  }

  if (writeParties) {
    await tx.delete(erpParties).where(eq(erpParties.companyId, companyId));
    await insertBatched(
      tx,
      erpParties,
      (state.parties || []).map((r, i) => ({
        companyId,
        id: ensureId(r, 'prt', i),
        code: safeStr(r.code),
        name: safeStr(r.name, 'طرف حساب'),
        partyType: safeStr(r.type || r.partyType, 'CUSTOMER'),
        nationalId: safeStr(r.nationalId),
        phone: safeStr(r.phone),
        city: safeStr(r.city),
        creditLimitRials: safeNum(r.creditLimitRials, 0),
        extra: pickExtra(r, KNOWN_KEYS.parties),
      }))
    );
  }

  if (writeBankAccounts) {
    await tx.delete(erpBankAccounts).where(eq(erpBankAccounts.companyId, companyId));
    await insertBatched(
      tx,
      erpBankAccounts,
      (state.bankAccounts || []).map((r, i) => ({
        companyId,
        id: ensureId(r, 'bnk', i),
        code: safeStr(r.code),
        bankName: safeStr(r.bankName, 'بانک'),
        branchName: safeStr(r.branchName),
        accountNo: safeStr(r.accountNo || r.accountNumber),
        shebaNo: safeStr(r.shebaNo || r.sheba),
        accountType: safeStr(r.accountType, 'JARI'),
        balanceRials: safeNum(r.balanceRials ?? r.balance, 0),
        tafziliCode: safeStr(r.tafziliCode || r.accountingCode),
        extra: pickExtra(r, KNOWN_KEYS.bankAccounts),
      }))
    );
  }

  if (writeChequeBooks) {
    await tx.delete(erpChequeBooks).where(eq(erpChequeBooks.companyId, companyId));
    await insertBatched(
      tx,
      erpChequeBooks,
      (state.chequeBooks || []).map((r, i) => ({
        companyId,
        id: ensureId(r, 'chq', i),
        bankAccountId: safeStr(r.bankAccountId),
        bankName: safeStr(r.bankName),
        series: safeStr(r.series),
        fromSerial: safeStr(r.fromSerial),
        toSerial: safeStr(r.toSerial),
        leavesCount: safeInt(r.leavesCount, 0),
        usedLeaves: safeInt(r.usedLeaves, 0),
        status: safeStr(r.status, 'ACTIVE'),
        extra: pickExtra(r, KNOWN_KEYS.chequeBooks),
      }))
    );
  }

  if (writeTreasuryDocs) {
    await tx.delete(erpTreasuryDocs).where(eq(erpTreasuryDocs.companyId, companyId));
    await insertBatched(
      tx,
      erpTreasuryDocs,
      (state.treasuryDocs || []).map((r, i) => ({
        companyId,
        id: ensureId(r, 'trs', i),
        docNo: safeStr(r.docNo),
        docType: safeStr(r.docType, 'RECEIPT_CASH'),
        dateJalali: safeStr(r.dateJalali),
        partyName: safeStr(r.partyName),
        partyCode: safeStr(r.partyCode),
        bankName: safeStr(r.bankName),
        sayadiId: r.sayadiId ? String(r.sayadiId) : null,
        chequeSerial: r.chequeSerial ? String(r.chequeSerial) : null,
        dueDateJalali: r.dueDateJalali ? String(r.dueDateJalali) : null,
        amountRials: safeNum(r.amountRials, 0),
        chequeStatus: r.chequeStatus ? String(r.chequeStatus) : null,
        voucherNo: r.voucherNo != null ? safeInt(r.voucherNo) : null,
        description: safeStr(r.description),
        extra: pickExtra(r, KNOWN_KEYS.treasuryDocs),
      }))
    );
  }

  if (writeEmployees) {
    await tx.delete(erpEmployees).where(eq(erpEmployees.companyId, companyId));
    await insertBatched(
      tx,
      erpEmployees,
      empSource.map((r, i) => ({
        companyId,
        id: ensureId(r, 'emp', i),
        personnelCode: safeStr(r.personnelCode),
        fullName: safeStr(r.fullName, 'پرسنل'),
        nationalId: safeStr(r.nationalId),
        department: safeStr(r.department),
        jobTitle: safeStr(r.jobTitle),
        baseSalaryRials: safeNum(r.baseSalaryRials, 0),
        housingAllowanceRials: safeNum(r.housingAllowanceRials, 0),
        childAllowanceRials: safeNum(r.childAllowanceRials, 0),
        bankSheba: safeStr(r.bankSheba),
        extra: pickExtra(r, KNOWN_KEYS.employees),
      }))
    );
  }

  if (writePayrollSlips) {
    await tx.delete(erpPayrollSlips).where(eq(erpPayrollSlips.companyId, companyId));
    await insertBatched(
      tx,
      erpPayrollSlips,
      (state.payrollSlips || []).map((r, i) => ({
        companyId,
        id: ensureId(r, 'slp', i),
        yearMonth: safeStr(r.yearMonth),
        employeeId: safeStr(r.employeeId),
        employeeName: safeStr(r.employeeName),
        personnelCode: safeStr(r.personnelCode),
        workedDays: safeInt(r.workedDays, 30),
        overtimeHours: safeNum(r.overtimeHours, 0),
        grossPayRials: safeNum(r.grossPayRials, 0),
        insuranceEmployeeRials: safeNum(r.insuranceEmployeeRials, 0),
        insuranceEmployerRials: safeNum(r.insuranceEmployerRials, 0),
        taxRials: safeNum(r.taxRials, 0),
        netPayableRials: safeNum(r.netPayableRials, 0),
        voucherNo: r.voucherNo != null ? safeInt(r.voucherNo) : null,
        extra: pickExtra(r, KNOWN_KEYS.payrollSlips),
      }))
    );
  }

  if (writeFixedAssets) {
    await tx.delete(erpFixedAssets).where(eq(erpFixedAssets.companyId, companyId));
    await insertBatched(
      tx,
      erpFixedAssets,
      (state.fixedAssets || []).map((r, i) => ({
        companyId,
        id: ensureId(r, 'ast', i),
        assetCode: safeStr(r.assetCode),
        title: safeStr(r.title, 'دارایی'),
        category: safeStr(r.category, 'MACHINERY'),
        purchaseDateJalali: safeStr(r.purchaseDateJalali),
        costRials: safeNum(r.costRials, 0),
        salvageValueRials: safeNum(r.salvageValueRials, 0),
        depreciationMethod: safeStr(r.depreciationMethod, 'STRAIGHT_LINE'),
        annualRatePercent: safeNum(r.annualRatePercent, 10),
        accumulatedDepRials: safeNum(r.accumulatedDepRials, 0),
        bookValueRials: safeNum(r.bookValueRials, 0),
        location: safeStr(r.location),
        extra: pickExtra(r, KNOWN_KEYS.fixedAssets),
      }))
    );
  }

  if (writeChartOfAccounts) {
    const hydratedCoa = hydrateChartOfAccounts(state.chartOfAccounts || [], state.cutoverConfig);
    await tx.delete(erpChartOfAccounts).where(eq(erpChartOfAccounts.companyId, companyId));
    await insertBatched(
      tx,
      erpChartOfAccounts,
      hydratedCoa.map((r, i) => ({
        companyId,
        id: ensureId(r, 'acc', i),
        code: safeStr(r.code, String(i)),
        title: safeStr(r.title, 'سرفصل'),
        level: safeStr(r.level, 'MOEIN'),
        parentCode: r.parentCode ? String(r.parentCode) : null,
        nature: safeStr(r.nature, 'DEBIT'),
        systemRole: r.systemRole ? String(r.systemRole) : null,
        extra: pickExtra(r, KNOWN_KEYS.chartOfAccounts),
      }))
    );
  }

  if (writeVouchers) {
    const mapVouchersAndLines = (vList) => {
      const vRows = [];
      const vlRows = [];
      vList.forEach((v, vIdx) => {
        const vid = ensureId(v, 'vch', vIdx);
        vRows.push({
          companyId,
          id: vid,
          voucherNo: safeInt(v.voucherNo, vIdx + 1),
          dateJalali: safeStr(v.dateJalali),
          voucherType: safeStr(v.type || v.voucherType, 'GENERAL'),
          status: safeStr(v.status, 'FINALIZED'),
          description: safeStr(v.description),
          referenceId: v.referenceId ? String(v.referenceId) : null,
          createdBy: safeStr(v.createdBy),
          createdAtMs: safeBigInt(v.createdAt, Date.now()),
          extra: pickExtra(v, KNOWN_KEYS.vouchers),
        });
        const lines = Array.isArray(v.lines) ? v.lines : [];
        lines.forEach((l, lIdx) => {
          vlRows.push({
            companyId,
            voucherId: vid,
            id: ensureId(l, `vl_${vid}`, lIdx),
            lineOrder: lIdx,
            accountCode: safeStr(l.accountCode),
            accountTitle: safeStr(l.accountTitle),
            tafziliName: safeStr(l.tafziliName),
            debit: safeNum(l.debit, 0),
            credit: safeNum(l.credit, 0),
            description: safeStr(l.description),
            extra: pickExtra(l, KNOWN_KEYS.voucherLines),
          });
        });
      });
      return { vRows, vlRows };
    };

    let usedSurgicalVoucherDelta = false;
    if (prevState && Array.isArray(prevState.vouchers) && prevState.vouchers.length > 50) {
      const { upserts, deletedIds } = computeRowDelta(prevState.vouchers, state.vouchers || []);
      if (upserts.length + deletedIds.length <= 200) {
        const affectedIds = [...deletedIds, ...upserts.map((v) => v?.id).filter(Boolean).map(String)];
        await deleteByIdsInChunks(tx, erpVoucherLines, erpVoucherLines.voucherId, companyId, affectedIds);
        await deleteByIdsInChunks(tx, erpVouchers, erpVouchers.id, companyId, affectedIds);
        if (upserts.length > 0) {
          const { vRows, vlRows } = mapVouchersAndLines(upserts);
          await insertBatched(tx, erpVouchers, vRows);
          await insertBatched(tx, erpVoucherLines, vlRows);
        }
        usedSurgicalVoucherDelta = true;
      }
    }
    if (!usedSurgicalVoucherDelta) {
      await tx.delete(erpVoucherLines).where(eq(erpVoucherLines.companyId, companyId));
      await tx.delete(erpVouchers).where(eq(erpVouchers.companyId, companyId));
      const { vRows, vlRows } = mapVouchersAndLines(state.vouchers || []);
      await insertBatched(tx, erpVouchers, vRows);
      await insertBatched(tx, erpVoucherLines, vlRows);
    }
  }
}

const CRITICAL_COLLECTIONS_FOR_RECONCILIATION = [
  'productionVouchers',
  'cartonLabels',
  'warehouseDocuments',
  'warehouseDocs',
  'salesOrders',
  'remittances',
  'tradeDocs',
  'treasuryDocs',
  'vouchers',
  'payrollSlips',
  'fixedAssets',
  'chequeBooks',
  'parties',
  'boms',
  'items',
  'warehouses',
  'productionLines',
  'commodityGroups',
];

function stateHasMissingRecordsFromCandidate(targetState, candidateState) {
  if (!candidateState || typeof candidateState !== 'object') return false;
  if (!targetState || typeof targetState !== 'object') return true;
  for (const col of CRITICAL_COLLECTIONS_FOR_RECONCILIATION) {
    const candArr = Array.isArray(candidateState[col]) ? candidateState[col] : [];
    if (candArr.length === 0) continue;
    const targArr = Array.isArray(targetState[col]) ? targetState[col] : [];
    const targIds = new Set(targArr.map((x) => x?.id).filter(Boolean));
    for (const item of candArr) {
      if (item?.id && !targIds.has(item.id)) {
        return true;
      }
    }
  }
  return false;
}

async function findMatchingAliasCompanyIdsInTx(tx, companyId, companyName) {
  const allRows = await tx
    .select({ companyId: erpCompanies.companyId, companyName: erpCompanies.companyName })
    .from(erpCompanies);
  const normTarget = normalizeErpCompanyName(companyName);
  const knownAliases = new Set(getCompanyLegacyAliasIds(companyId, companyName));
  const matchedIds = [];

  for (const row of allRows) {
    if (!row.companyId || row.companyId === companyId) continue;
    const normRow = normalizeErpCompanyName(row.companyName);
    if (
      knownAliases.has(row.companyId) ||
      (normTarget && normRow && (normTarget === normRow || normTarget.includes(normRow) || normRow.includes(normTarget)))
    ) {
      matchedIds.push(row.companyId);
    }
  }
  return matchedIds;
}

export async function getCompanyErpStateFromPg(
  companyId,
  companyName = 'شرکت تولیدی',
  settingsCompany = null,
  legacyFallbackState = null,
  options = {}
) {
  const ready = await ensureErpPostgresSchemaReady();
  if (!ready) return null;
  const db = getErpPgDb();
  if (!db) return null;

  const coreOnly = Boolean(options?.coreOnly);
  const recentCartonsLimit = Math.max(50, Math.min(2000, Number(options?.recentCartonsLimit || ERP_CORE_RECENT_CARTONS_LIMIT)));

  const hasMissingSettingsBanks = (existingBanks, comp) => {
    if (!comp || !Array.isArray(comp.banks) || comp.banks.length === 0) return false;
    const synced = syncSettingsBanksIntoAccounts(existingBanks, comp);
    return synced.length !== (Array.isArray(existingBanks) ? existingBanks.length : 0);
  };

  const flightKey = `state:${String(companyId)}:${coreOnly ? 'core' : 'full'}:${recentCartonsLimit}`;
  return runErpSingleFlight(flightKey, async () => {
  try {
    // 0. Ultra-fast <2ms revision-verified server-side memory cache hit!
    const revInfo = await getCompanyErpRevisionFromPg(companyId);
    if (revInfo) {
      const cached = getErpStateCacheMap().get(String(companyId));
      if (cached && cached.revision === revInfo.revision && cached.lastClearedAt === revInfo.lastClearedAt) {
        if (coreOnly) {
          const hitCore = cached.coreState || (cached.fullState ? buildCoreStateSlice(cached.fullState, recentCartonsLimit) : null);
          if (hitCore && !hasMissingSettingsBanks(hitCore.bankAccounts, settingsCompany)) {
            if (!cached.coreState) setCompanyErpCacheEntry(companyId, { revision: revInfo.revision, lastClearedAt: revInfo.lastClearedAt, coreState: hitCore });
            return hitCore;
          }
        } else if (cached.fullState && !hasMissingSettingsBanks(cached.fullState.bankAccounts, settingsCompany)) {
          return cached.fullState;
        }
      }
    }

    // 1. Fast LOCK-FREE PARALLEL reader across pooled connections!
    // Cuts cold PostgreSQL load latency by ~6x-10x and avoids blocking behind Sayan syncs.
    const fastState = await readCompanyStateParallel(db, companyId, { coreOnly, recentCartonsLimit });

    if (fastState) {
      const fastClearedAt = Number(fastState?.cutoverConfig?.lastClearedAt || 0);
      const fastRev = safeInt(fastState._revision, 1);
      if ((fastClearedAt > 0 || fastRev > 1) && !hasMissingSettingsBanks(fastState.bankAccounts, settingsCompany)) {
        if (coreOnly) {
          setCompanyErpCacheEntry(companyId, {
            revision: fastRev,
            lastClearedAt: fastClearedAt,
            coreState: fastState,
            ...(fastState._cartonLabelsDeferred ? {} : { fullState: fastState }),
          });
        } else {
          setCompanyErpCacheEntry(companyId, {
            revision: fastRev,
            lastClearedAt: fastClearedAt,
            fullState: fastState,
            coreState: buildCoreStateSlice(fastState, recentCartonsLimit),
          });
        }
        return fastState;
      }
    }

    // 2. Write-capable transaction (only for brand-new company bootstrap, first-time alias/legacy migration, or new settings banks)
    const bootedState = await db.transaction(async (tx) => {
      await tx.execute(drizzleSql`SELECT pg_advisory_xact_lock(hashtext(${companyId}))`);
      let state = await readCompanyStateInsideTx(tx, companyId);
      const effectiveCompanyName =
        companyName || state?.companyName || legacyFallbackState?.companyName || 'شرکت تولیدی';

      const stateClearedAt = Number(state?.cutoverConfig?.lastClearedAt || 0);

      const aliasIds = await findMatchingAliasCompanyIdsInTx(tx, companyId, effectiveCompanyName);
      let aliasMergedState = null;
      for (const aliasId of aliasIds) {
        const aliasSt = await readCompanyStateInsideTx(tx, aliasId);
        if (aliasSt) {
          const aliasClearedAt = Number(aliasSt?.cutoverConfig?.lastClearedAt || 0);
          if (stateClearedAt > 0 && aliasClearedAt <= stateClearedAt) continue;
          aliasMergedState = aliasMergedState
            ? mergeConcurrentErpStates(aliasMergedState, aliasSt, 0, safeInt(aliasSt._revision, 1))
            : aliasSt;
        }
      }

      if (!state) {
        const legacyClearedAt = Number(legacyFallbackState?.cutoverConfig?.lastClearedAt || 0);
        const aliasClearedAt = Number(aliasMergedState?.cutoverConfig?.lastClearedAt || 0);
        let initial = legacyFallbackState
          ? {
              ...legacyFallbackState,
              companyId,
              companyName: effectiveCompanyName,
            }
          : {
              companyId,
              companyName: effectiveCompanyName,
              activeFiscalYear: '1405',
              fiscalYears: ['1405', '1404', '1403'],
              nextCartonSeq: 10001,
              nextSerialCounter: 10001,
              nextVoucherNo: 1,
              cutoverConfig: DEFAULT_CUTOVER_CONFIG,
              labelTemplateConfig: DEFAULT_LABEL_TEMPLATE_CONFIG,
              scaleConfig: DEFAULT_SCALE_CONFIG,
              chartOfAccounts: DEFAULT_ERP_CHART_OF_ACCOUNTS,
            };

        if (aliasMergedState && !(legacyClearedAt > 0 && aliasClearedAt <= legacyClearedAt)) {
          initial = mergeConcurrentErpStates(
            aliasMergedState,
            initial,
            0,
            Math.max(safeInt(aliasMergedState._revision, 1), safeInt(initial._revision, 1))
          );
          initial.companyId = companyId;
          initial.companyName = effectiveCompanyName;
        }

        initial.bankAccounts = syncSettingsBanksIntoAccounts(initial.bankAccounts, settingsCompany);
        initial.chartOfAccounts = hydrateChartOfAccounts(initial.chartOfAccounts, initial.cutoverConfig);
        const startRev = Math.max(
          safeInt(initial._revision, 1),
          safeInt(aliasMergedState?._revision, 1),
          1
        );
        await writeCompanyStateInsideTx(tx, companyId, initial, startRev);
        state = await readCompanyStateInsideTx(tx, companyId);
      } else {
        let needsWrite = false;
        let workingState = { ...state };
        const legacyClearedAt = Number(legacyFallbackState?.cutoverConfig?.lastClearedAt || 0);
        const allowLegacyOrAliasBackfill = stateClearedAt === 0;

        if (allowLegacyOrAliasBackfill && aliasMergedState && stateHasMissingRecordsFromCandidate(workingState, aliasMergedState)) {
          workingState = mergeConcurrentErpStates(
            workingState,
            aliasMergedState,
            0,
            safeInt(workingState._revision, 1)
          );
          workingState.companyId = companyId;
          workingState.companyName = effectiveCompanyName;
          needsWrite = true;
        }

        if (
          allowLegacyOrAliasBackfill &&
          legacyFallbackState &&
          !(legacyClearedAt > 0 && stateClearedAt >= legacyClearedAt) &&
          stateHasMissingRecordsFromCandidate(workingState, legacyFallbackState)
        ) {
          workingState = mergeConcurrentErpStates(
            workingState,
            legacyFallbackState,
            0,
            safeInt(workingState._revision, 1)
          );
          workingState.companyId = companyId;
          workingState.companyName = effectiveCompanyName;
          needsWrite = true;
        }

        if (settingsCompany) {
          const syncedBanks = syncSettingsBanksIntoAccounts(workingState.bankAccounts, settingsCompany);
          if (syncedBanks.length !== (workingState.bankAccounts || []).length) {
            workingState.bankAccounts = syncedBanks;
            needsWrite = true;
          }
        }

        if (prunePollutedAndUnusedSeedData(workingState)) {
          needsWrite = true;
        }

        if (needsWrite) {
          workingState.chartOfAccounts = hydrateChartOfAccounts(workingState.chartOfAccounts, workingState.cutoverConfig);
          const nextRev = safeInt(workingState._revision, 1) + 1;
          await writeCompanyStateInsideTx(tx, companyId, workingState, nextRev);
          for (const aliasId of aliasIds) {
            await writeCompanyStateInsideTx(
              tx,
              aliasId,
              { ...workingState, companyId: aliasId },
              nextRev
            );
          }
          state = await readCompanyStateInsideTx(tx, companyId);
        }
      }

      return state;
    });
    if (bootedState) {
      const bootRev = safeInt(bootedState._revision, 1);
      const bootClearedAt = Number(bootedState?.cutoverConfig?.lastClearedAt || 0);
      setCompanyErpCacheEntry(companyId, {
        revision: bootRev,
        lastClearedAt: bootClearedAt,
        fullState: bootedState,
        coreState: buildCoreStateSlice(bootedState, recentCartonsLimit),
      });
      return coreOnly ? buildCoreStateSlice(bootedState, recentCartonsLimit) : bootedState;
    }
    return null;
  } catch (error) {
    markErpPgFailure(`Failed loading state for company ${companyId}`, error);
    return null;
  }
  });
}

export async function getCompanyErpCoreStateFromPg(
  companyId,
  companyName = 'شرکت تولیدی',
  settingsCompany = null,
  legacyFallbackState = null,
  recentCartonsLimit = ERP_CORE_RECENT_CARTONS_LIMIT
) {
  return getCompanyErpStateFromPg(companyId, companyName, settingsCompany, legacyFallbackState, {
    coreOnly: true,
    recentCartonsLimit,
  });
}

// GTA6-Style Zone Reader: queries PostgreSQL ONLY for the requested zone's tables + shared metadata
async function readCompanyZoneStateParallel(db, companyId, normZone, recentCartonsLimit = ERP_CORE_RECENT_CARTONS_LIMIT) {
  const startMs = Date.now();
  const [compRow] = await db
    .select()
    .from(erpCompanies)
    .where(eq(erpCompanies.companyId, companyId))
    .limit(1);
  if (!compRow) return null;

  const cols = new Set(ERP_ZONE_COLLECTIONS[normZone] || []);
  const need = (col) => cols.has(col);
  const emptyPromise = Promise.resolve([]);

  const [
    productionLinesRows,
    commodityGroupsRows,
    warehousesRows,
    itemsRows,
    bomsRows,
    productionOrdersRows,
    partiesRows,
    bankAccountsRows,
    productionVouchersRows,
    warehouseDocumentsRows,
    warehouseLegacyRows,
    salesOrdersRows,
    remittancesRows,
    tradeDocsRows,
    chequeBooksRows,
    treasuryDocsRows,
    employeesRows,
    payrollSlipsRows,
    fixedAssetsRows,
    chartRows,
    vouchersRows,
    voucherLinesRows,
    cartonResult,
  ] = await Promise.all([
    need('productionLines') ? db.select().from(erpProductionLines).where(eq(erpProductionLines.companyId, companyId)) : emptyPromise,
    need('commodityGroups') ? db.select().from(erpCommodityGroups).where(eq(erpCommodityGroups.companyId, companyId)) : emptyPromise,
    need('warehouses') ? db.select().from(erpWarehouses).where(eq(erpWarehouses.companyId, companyId)) : emptyPromise,
    need('items') ? db.select().from(erpItems).where(eq(erpItems.companyId, companyId)) : emptyPromise,
    need('boms') ? db.select().from(erpBoms).where(eq(erpBoms.companyId, companyId)) : emptyPromise,
    need('productionOrders') ? db.select().from(erpProductionOrders).where(eq(erpProductionOrders.companyId, companyId)) : emptyPromise,
    need('parties') ? db.select().from(erpParties).where(eq(erpParties.companyId, companyId)) : emptyPromise,
    need('bankAccounts') ? db.select().from(erpBankAccounts).where(eq(erpBankAccounts.companyId, companyId)) : emptyPromise,
    need('productionVouchers') ? db.select().from(erpProductionVouchers).where(eq(erpProductionVouchers.companyId, companyId)) : emptyPromise,
    need('warehouseDocuments') ? db.select().from(erpWarehouseDocuments).where(eq(erpWarehouseDocuments.companyId, companyId)) : emptyPromise,
    need('warehouseDocs') ? db.select().from(erpWarehouseLegacyDocs).where(eq(erpWarehouseLegacyDocs.companyId, companyId)) : emptyPromise,
    need('salesOrders') ? db.select().from(erpSalesOrders).where(eq(erpSalesOrders.companyId, companyId)) : emptyPromise,
    need('remittances') ? db.select().from(erpRemittances).where(eq(erpRemittances.companyId, companyId)) : emptyPromise,
    need('tradeDocs') ? db.select().from(erpTradeDocs).where(eq(erpTradeDocs.companyId, companyId)) : emptyPromise,
    need('chequeBooks') ? db.select().from(erpChequeBooks).where(eq(erpChequeBooks.companyId, companyId)) : emptyPromise,
    need('treasuryDocs') ? db.select().from(erpTreasuryDocs).where(eq(erpTreasuryDocs.companyId, companyId)) : emptyPromise,
    need('employees') ? db.select().from(erpEmployees).where(eq(erpEmployees.companyId, companyId)) : emptyPromise,
    need('payrollSlips') ? db.select().from(erpPayrollSlips).where(eq(erpPayrollSlips.companyId, companyId)) : emptyPromise,
    need('fixedAssets') ? db.select().from(erpFixedAssets).where(eq(erpFixedAssets.companyId, companyId)) : emptyPromise,
    need('chartOfAccounts') ? db.select().from(erpChartOfAccounts).where(eq(erpChartOfAccounts.companyId, companyId)) : emptyPromise,
    need('vouchers') ? db.select().from(erpVouchers).where(eq(erpVouchers.companyId, companyId)) : emptyPromise,
    need('vouchers') ? db.select().from(erpVoucherLines).where(eq(erpVoucherLines.companyId, companyId)) : emptyPromise,
    need('cartonLabels')
      ? Promise.all([
          db
            .select()
            .from(erpCartonLabels)
            .where(eq(erpCartonLabels.companyId, companyId))
            .orderBy(desc(erpCartonLabels.createdAtMs))
            .limit(recentCartonsLimit),
          db
            .select({ cnt: drizzleSql`count(*)::int` })
            .from(erpCartonLabels)
            .where(eq(erpCartonLabels.companyId, companyId)),
        ])
      : Promise.resolve([[], [{ cnt: 0 }]]),
  ]);

  recordSlowDbQuery(`readCompanyZoneStateParallel(${normZone})`, Date.now() - startMs, { companyId, zone: normZone });

  const cartonLabelsRows = Array.isArray(cartonResult?.[0]) ? cartonResult[0] : [];
  const cartonLabelsTotalCount = Number(cartonResult?.[1]?.[0]?.cnt || cartonLabelsRows.length);

  const hydrated = hydrateCompanyStateFromRows(
    compRow,
    {
      productionLinesRows,
      commodityGroupsRows,
      warehousesRows,
      itemsRows,
      bomsRows,
      productionOrdersRows,
      cartonLabelsRows,
      cartonLabelsTotalCount,
      productionVouchersRows,
      warehouseDocumentsRows,
      warehouseLegacyRows,
      salesOrdersRows,
      remittancesRows,
      tradeDocsRows,
      partiesRows,
      bankAccountsRows,
      chequeBooksRows,
      treasuryDocsRows,
      employeesRows,
      payrollSlipsRows,
      fixedAssetsRows,
      chartRows,
      vouchersRows,
      voucherLinesRows,
    },
    { cartonsDeferred: !need('cartonLabels') || cartonLabelsTotalCount > recentCartonsLimit }
  );

  return buildZoneStateSlice(hydrated, normZone, recentCartonsLimit);
}

export async function getCompanyErpZoneStateFromPg(
  companyId,
  zone,
  companyName = 'شرکت تولیدی',
  settingsCompany = null,
  legacyFallbackState = null,
  options = {}
) {
  const normZone = normalizeErpZoneName(zone);
  if (!normZone) {
    return getCompanyErpCoreStateFromPg(companyId, companyName, settingsCompany, legacyFallbackState);
  }
  const ready = await ensureErpPostgresSchemaReady();
  if (!ready) return null;
  const db = getErpPgDb();
  if (!db) return null;

  const recentCartonsLimit = Math.max(50, Math.min(2000, Number(options?.recentCartonsLimit || ERP_CORE_RECENT_CARTONS_LIMIT)));

  const hasMissingSettingsBanks = (existingBanks, comp) => {
    if (!comp || !Array.isArray(comp.banks) || comp.banks.length === 0) return false;
    const synced = syncSettingsBanksIntoAccounts(existingBanks, comp);
    return synced.length !== (Array.isArray(existingBanks) ? existingBanks.length : 0);
  };

  const zoneFlightKey = `zone:${String(companyId)}:${normZone}:${recentCartonsLimit}`;
  return runErpSingleFlight(zoneFlightKey, async () => {
  try {
    // 0. <2ms RAM cache hit (checks per-zone cache, coreState, or fullState)
    const revInfo = await getCompanyErpRevisionFromPg(companyId);
    if (revInfo) {
      const cached = getErpStateCacheMap().get(String(companyId));
      if (cached && cached.revision === revInfo.revision && cached.lastClearedAt === revInfo.lastClearedAt) {
        if (cached.zoneStates?.[normZone] && !hasMissingSettingsBanks(cached.zoneStates[normZone].bankAccounts, settingsCompany)) {
          return cached.zoneStates[normZone];
        }
        const sourceFull = cached.fullState || cached.coreState;
        if (sourceFull && !hasMissingSettingsBanks(sourceFull.bankAccounts, settingsCompany)) {
          return buildZoneStateSlice(sourceFull, normZone, recentCartonsLimit);
        }
      }
    }

    // 1. Direct zone-only parallel PostgreSQL read (queries only 8-11 tables instead of all 23!)
    const zoneSlice = await readCompanyZoneStateParallel(db, companyId, normZone, recentCartonsLimit);
    if (zoneSlice) {
      const rev = safeInt(zoneSlice._revision, 1);
      const clearedAt = Number(zoneSlice?.cutoverConfig?.lastClearedAt || 0);
      if (clearedAt > 0 || rev > 1) {
        // Merge any newly added settings banks in-memory without throwing away a heavy PG zone read!
        if (settingsCompany && hasMissingSettingsBanks(zoneSlice.bankAccounts, settingsCompany)) {
          zoneSlice.bankAccounts = syncSettingsBanksIntoAccounts(zoneSlice.bankAccounts, settingsCompany);
        }
        setCompanyErpCacheEntry(companyId, { revision: rev, lastClearedAt: clearedAt });
        return zoneSlice;
      }
    }

    // 2. Fallback for brand-new company bootstrap (runs full state init once, then returns requested zone slice)
    const bootedCore = await getCompanyErpCoreStateFromPg(
      companyId,
      companyName,
      settingsCompany,
      legacyFallbackState,
      recentCartonsLimit
    );
    return bootedCore ? buildZoneStateSlice(bootedCore, normZone, recentCartonsLimit) : null;
  } catch (error) {
    markErpPgFailure(`Failed loading zone "${normZone}" for company ${companyId}`, error);
    return null;
  }
  });
}

export async function getCompanyCartonLabelsFromPg(companyId) {
  const ready = await ensureErpPostgresSchemaReady();
  if (!ready || !companyId) return null;
  const db = getErpPgDb();
  if (!db) return null;

  const cartonFlightKey = `cartons:${String(companyId)}`;
  return runErpSingleFlight(cartonFlightKey, async () => {
  try {
    const revInfo = await getCompanyErpRevisionFromPg(companyId);
    if (!revInfo) return null;
    const cached = getErpStateCacheMap().get(String(companyId));
    if (
      cached &&
      cached.revision === revInfo.revision &&
      cached.lastClearedAt === revInfo.lastClearedAt &&
      Array.isArray(cached.cartonLabels) &&
      (!cached.cartonsCachedAt || Date.now() - cached.cartonsCachedAt <= ERP_CARTON_CACHE_TTL_MS)
    ) {
      return {
        companyId: revInfo.companyId,
        revision: revInfo.revision,
        lastClearedAt: revInfo.lastClearedAt,
        cartonLabels: cached.cartonLabels,
        totalCount: cached.cartonLabels.length,
      };
    }

    const rows = await db
      .select()
      .from(erpCartonLabels)
      .where(eq(erpCartonLabels.companyId, companyId))
      .orderBy(desc(erpCartonLabels.createdAtMs));
    const mapped = rows.map(mapCartonRowFromPg);

    setCompanyErpCacheEntry(companyId, {
      revision: revInfo.revision,
      lastClearedAt: revInfo.lastClearedAt,
      cartonLabels: mapped,
    });

    return {
      companyId: revInfo.companyId,
      revision: revInfo.revision,
      lastClearedAt: revInfo.lastClearedAt,
      cartonLabels: mapped,
      totalCount: mapped.length,
    };
  } catch (error) {
    markErpPgFailure(`Failed loading carton labels for company ${companyId}`, error);
    return null;
  }
  });
}

export async function saveCompanyErpStateToPg(
  companyId,
  incomingState,
  companyName = 'شرکت تولیدی',
  options = {}
) {
  const ready = await ensureErpPostgresSchemaReady();
  if (!ready) return null;
  const db = getErpPgDb();
  if (!db) return null;

  const { forceReplace = false, settingsCompany = null, legacyFallbackState = null } = options;

  try {
    return await db.transaction(async (tx) => {
      await tx.execute(drizzleSql`SELECT pg_advisory_xact_lock(hashtext(${companyId}))`);
      let currentServerState = await readCompanyStateInsideTx(tx, companyId);
      const effectiveCompanyName =
        companyName || incomingState?.companyName || currentServerState?.companyName || 'شرکت تولیدی';

      const aliasIds = await findMatchingAliasCompanyIdsInTx(tx, companyId, effectiveCompanyName);
      const serverClearedAt = Number(currentServerState?.cutoverConfig?.lastClearedAt || 0);
      if (!forceReplace && serverClearedAt === 0) {
        for (const aliasId of aliasIds) {
          const aliasSt = await readCompanyStateInsideTx(tx, aliasId);
          if (aliasSt && (!currentServerState || stateHasMissingRecordsFromCandidate(currentServerState, aliasSt))) {
            const aliasClearedAt = Number(aliasSt?.cutoverConfig?.lastClearedAt || 0);
            if (aliasClearedAt > 0 && serverClearedAt === 0) continue;
            currentServerState = currentServerState
              ? mergeConcurrentErpStates(currentServerState, aliasSt, 0, safeInt(currentServerState._revision, 1))
              : { ...aliasSt, companyId };
          }
        }
      }

      const currentRevision = currentServerState ? safeInt(currentServerState._revision, 1) : 0;
      const clientBaseRevision =
        incomingState && incomingState._revision != null ? safeInt(incomingState._revision, 0) : null;
      const incomingClearedAt = Number(incomingState?.cutoverConfig?.lastClearedAt || 0);

      if (!forceReplace && currentServerState && serverClearedAt > 0 && incomingClearedAt < serverClearedAt) {
        return {
          state: currentServerState,
          revision: currentRevision,
          mergedConcurrently: true,
          rejectedStalePreClear: true,
        };
      }

      const safeIncomingState =
        incomingState && Array.isArray(incomingState.warehouseDocuments) && Array.isArray(currentServerState?.warehouseDocuments)
          ? {
              ...incomingState,
              warehouseDocuments: restoreDeferredWarehouseDocItems(
                incomingState.warehouseDocuments,
                currentServerState.warehouseDocuments
              ),
            }
          : incomingState;

      let stateToPersist;
      if (forceReplace || !currentServerState) {
        const base = legacyFallbackState && !currentServerState ? { ...legacyFallbackState } : {};
        stateToPersist = {
          ...base,
          ...safeIncomingState,
          companyId,
          companyName: effectiveCompanyName,
        };
      } else {
        stateToPersist = mergeConcurrentErpStates(
          currentServerState,
          {
            ...safeIncomingState,
            companyId,
            companyName: effectiveCompanyName,
          },
          clientBaseRevision,
          currentRevision
        );
      }

      if (settingsCompany) {
        stateToPersist.bankAccounts = syncSettingsBanksIntoAccounts(stateToPersist.bankAccounts, settingsCompany);
      }
      stateToPersist.chartOfAccounts = hydrateChartOfAccounts(stateToPersist.chartOfAccounts, stateToPersist.cutoverConfig);
      sanitizeErpStateCollections(stateToPersist);

      const nextRevision = currentRevision + 1;
      const diffBase = forceReplace ? null : currentServerState;
      await writeCompanyStateInsideTx(tx, companyId, stateToPersist, nextRevision, diffBase);
      // Keep any legacy alias company rows synchronized so deletions or updates never diverge
      for (const aliasId of aliasIds) {
        await writeCompanyStateInsideTx(
          tx,
          aliasId,
          { ...stateToPersist, companyId: aliasId },
          nextRevision,
          diffBase
        );
      }

      const savedState = {
        ...stateToPersist,
        companyId,
        companyName: effectiveCompanyName,
        _revision: nextRevision,
        _cartonLabelsTotalCount: Array.isArray(stateToPersist.cartonLabels) ? stateToPersist.cartonLabels.length : 0,
        _cartonLabelsDeferred: false,
      };
      invalidateCompanyErpCache(companyId, aliasIds);
      setCompanyErpCacheEntry(companyId, {
        revision: nextRevision,
        lastClearedAt: Number(savedState?.cutoverConfig?.lastClearedAt || 0),
        fullState: savedState,
        coreState: buildCoreStateSlice(savedState),
        cartonLabels: Array.isArray(savedState.cartonLabels) ? savedState.cartonLabels : [],
      });

      return {
        state: savedState,
        revision: nextRevision,
        mergedConcurrently: Boolean(
          !forceReplace && currentServerState && clientBaseRevision != null && currentRevision > clientBaseRevision
        ),
      };
    });
  } catch (error) {
    markErpPgFailure(`Failed saving state for company ${companyId}`, error);
    return null;
  }
}

// ============================================================================
// SURGICAL DELTA SAVE (POST /api/industrial-erp/save-patch)
// Saves ONLY the collections actually modified by the user (e.g., 1 new voucher,
// 1 warehouse doc, 1 invoice, 1 cheque) in <100ms without uploading or rewriting
// 85,000+ untouched carton labels or unrelated tables!
// ============================================================================
const PATCHABLE_ERP_COLLECTIONS = new Set([
  'productionLines',
  'commodityGroups',
  'warehouseGroups',
  'warehouses',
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
  'vouchers',
]);

export async function saveCompanyErpPatchToPg(
  companyId,
  patchPayload,
  companyName = 'شرکت تولیدی',
  options = {}
) {
  const ready = await ensureErpPostgresSchemaReady();
  if (!ready) return null;
  const db = getErpPgDb();
  if (!db) return null;

  const { settingsCompany = null } = options;
  const changedColsRaw = patchPayload?.changedCollections && typeof patchPayload.changedCollections === 'object'
    ? patchPayload.changedCollections
    : {};
  const changedKeys = Object.keys(changedColsRaw).filter((k) => PATCHABLE_ERP_COLLECTIONS.has(k));
  const headerPatch = patchPayload?.headerPatch && typeof patchPayload.headerPatch === 'object'
    ? patchPayload.headerPatch
    : {};
  const deletedMap = patchPayload?._deletedIds && typeof patchPayload._deletedIds === 'object'
    ? patchPayload._deletedIds
    : {};

  try {
    return await db.transaction(async (tx) => {
      await tx.execute(drizzleSql`SELECT pg_advisory_xact_lock(hashtext(${companyId}))`);

      // Prefer warm cached state if revision matches DB header, else read inside tx
      const [compRow] = await tx
        .select()
        .from(erpCompanies)
        .where(eq(erpCompanies.companyId, companyId))
        .limit(1);
      if (!compRow) return null;

      const currentRevision = safeInt(compRow.revision, 1);
      const serverClearedAt = Number(compRow.cutoverConfig?.lastClearedAt || 0);
      const clientBaseRevision = patchPayload?._baseRevision != null ? safeInt(patchPayload._baseRevision, 0) : null;
      const incomingClearedAt = Number(headerPatch?.cutoverConfig?.lastClearedAt || patchPayload?._clientClearedAt || 0);

      if (serverClearedAt > 0 && incomingClearedAt < serverClearedAt) {
        const fresh = await readCompanyStateInsideTx(tx, companyId);
        return {
          ok: true,
          companyId,
          revision: currentRevision,
          mergedConcurrently: true,
          rejectedStalePreClear: true,
          state: fresh,
        };
      }

      const cached = getErpStateCacheMap().get(String(companyId));
      let currentServerState =
        cached && cached.revision === currentRevision && cached.lastClearedAt === serverClearedAt && cached.fullState
          ? cached.fullState
          : await readCompanyStateInsideTx(tx, companyId);

      const effectiveCompanyName =
        companyName || headerPatch?.companyName || currentServerState?.companyName || 'شرکت تولیدی';

      const incomingMergedPartial = {
        ...currentServerState,
        ...headerPatch,
        companyId,
        companyName: effectiveCompanyName,
        _deletedIds: deletedMap,
      };
      const isPartialCartons = Boolean(patchPayload?._partialCartons);
      for (const col of changedKeys) {
        if (Array.isArray(changedColsRaw[col])) {
          if (col === 'cartonLabels' && isPartialCartons && Array.isArray(currentServerState?.cartonLabels)) {
            const deletedCartonSet = new Set(
              Array.isArray(deletedMap.cartonLabels) ? deletedMap.cartonLabels.map((id) => String(id)) : []
            );
            const mergedById = new Map();
            for (const existingCarton of currentServerState.cartonLabels) {
              if (!existingCarton || !existingCarton.id) continue;
              const cid = String(existingCarton.id);
              if (deletedCartonSet.has(cid)) continue;
              mergedById.set(cid, existingCarton);
            }
            for (const incomingCarton of changedColsRaw.cartonLabels) {
              if (!incomingCarton || !incomingCarton.id) continue;
              const cid = String(incomingCarton.id);
              if (deletedCartonSet.has(cid)) continue;
              mergedById.set(cid, incomingCarton);
            }
            incomingMergedPartial.cartonLabels = Array.from(mergedById.values());
          } else if (col === 'warehouseDocuments') {
            incomingMergedPartial.warehouseDocuments = restoreDeferredWarehouseDocItems(
              changedColsRaw.warehouseDocuments,
              currentServerState?.warehouseDocuments
            );
          } else {
            incomingMergedPartial[col] = changedColsRaw[col];
          }
        }
      }

      const stateToPersist = mergeConcurrentErpStates(
        currentServerState,
        incomingMergedPartial,
        clientBaseRevision,
        currentRevision
      );
      if (settingsCompany && changedKeys.includes('bankAccounts')) {
        stateToPersist.bankAccounts = syncSettingsBanksIntoAccounts(stateToPersist.bankAccounts, settingsCompany);
      }
      if (changedKeys.includes('chartOfAccounts')) {
        stateToPersist.chartOfAccounts = hydrateChartOfAccounts(stateToPersist.chartOfAccounts, stateToPersist.cutoverConfig);
      }
      sanitizeErpStateCollections(stateToPersist);

      const nextRevision = currentRevision + 1;
      const aliasIds = await findMatchingAliasCompanyIdsInTx(tx, companyId, effectiveCompanyName);

      // Write ONLY the changed collections (never touch untouched tables!)
      const tableColsToWrite = changedKeys.filter((k) => k !== 'warehouseGroups');
      await writeCompanyStateInsideTx(tx, companyId, stateToPersist, nextRevision, currentServerState, {
        onlyCollections: tableColsToWrite,
      });
      for (const aliasId of aliasIds) {
        await writeCompanyStateInsideTx(
          tx,
          aliasId,
          { ...stateToPersist, companyId: aliasId },
          nextRevision,
          currentServerState,
          { onlyCollections: tableColsToWrite }
        );
      }

      const committedState = {
        ...stateToPersist,
        companyId,
        companyName: effectiveCompanyName,
        _revision: nextRevision,
        _cartonLabelsTotalCount: Array.isArray(stateToPersist.cartonLabels) ? stateToPersist.cartonLabels.length : 0,
        _cartonLabelsDeferred: false,
      };
      invalidateCompanyErpCache(companyId, aliasIds);
      setCompanyErpCacheEntry(companyId, {
        revision: nextRevision,
        lastClearedAt: Number(committedState?.cutoverConfig?.lastClearedAt || 0),
        fullState: committedState,
        coreState: buildCoreStateSlice(committedState),
        cartonLabels: Array.isArray(committedState.cartonLabels) ? committedState.cartonLabels : [],
      });

      const mergedConcurrently = Boolean(clientBaseRevision != null && currentRevision > clientBaseRevision);
      const updatedCollections = {};
      if (mergedConcurrently) {
        for (const col of changedKeys) {
          updatedCollections[col] = committedState[col];
        }
      }

      return {
        ok: true,
        companyId,
        companyName: effectiveCompanyName,
        revision: nextRevision,
        mergedConcurrently,
        updatedCollections,
        prevState: currentServerState,
        state: committedState,
      };
    });
  } catch (error) {
    markErpPgFailure(`Failed patch saving state for company ${companyId}`, error);
    return null;
  }
}

const VALID_ERP_SECTIONS = new Set([
  'master',
  'parties',
  'labels_warehouse',
  'production',
  'accounting',
  'treasury',
  'payroll_assets',
  'cutoverConfig',
  'cutover_config',
]);

async function writeCompanySectionInsideTx(tx, companyId, sectionKey, partialState, nextRevision, existingHeader, options = {}) {
  const largeSectionCount =
    (Array.isArray(partialState?.cartonLabels) ? partialState.cartonLabels.length : 0) +
    (Array.isArray(partialState?.warehouseDocuments) ? partialState.warehouseDocuments.length : 0) +
    (Array.isArray(partialState?.tradeDocs) ? partialState.tradeDocs.length : 0) +
    (Array.isArray(partialState?.remittances) ? partialState.remittances.length : 0) +
    (Array.isArray(partialState?.salesOrders) ? partialState.salesOrders.length : 0) +
    (Array.isArray(partialState?.treasuryDocs) ? partialState.treasuryDocs.length : 0) +
    (Array.isArray(partialState?.payrollSlips) ? partialState.payrollSlips.length : 0) +
    (Array.isArray(partialState?.vouchers) ? partialState.vouchers.length : 0);
  await tx.execute(
    largeSectionCount > 800
      ? drizzleSql`SET LOCAL statement_timeout = '600000'`
      : drizzleSql`SET LOCAL statement_timeout = '240000'`
  );
  const companyName = safeStr(partialState?.companyName || existingHeader?.companyName, 'شرکت تولیدی');
  const nextSeq = Math.max(
    safeInt(partialState?.nextCartonSeq ?? partialState?.nextSerialCounter ?? existingHeader?.nextCartonSeq, 10001),
    10001
  );
  const nextVoucherNo = Math.max(
    safeInt(partialState?.nextVoucherNo ?? existingHeader?.nextVoucherNo, 1),
    1
  );
  const fiscalYears = Array.isArray(partialState?.fiscalYears)
    ? partialState.fiscalYears
    : Array.isArray(existingHeader?.fiscalYears)
    ? existingHeader.fiscalYears
    : ['1405', '1404', '1403'];

  const baseCutoverConfig = partialState?.cutoverConfig || existingHeader?.cutoverConfig || DEFAULT_CUTOVER_CONFIG;
  const cutoverToStore = sanitizePgJson({
    ...(existingHeader?.cutoverConfig || {}),
    ...baseCutoverConfig,
    ...(Array.isArray(partialState?.warehouseGroups)
      ? { _warehouseGroups: partialState.warehouseGroups }
      : Array.isArray(existingHeader?.cutoverConfig?._warehouseGroups)
      ? { _warehouseGroups: existingHeader.cutoverConfig._warehouseGroups }
      : {}),
    ...(Array.isArray(partialState?.hambaftLots)
      ? { _hambaftLots: partialState.hambaftLots }
      : Array.isArray(existingHeader?.cutoverConfig?._hambaftLots)
      ? { _hambaftLots: existingHeader.cutoverConfig._hambaftLots }
      : {}),
  });
  const fiscalYearsSafe = sanitizePgJson(fiscalYears);
  const labelTplSafe = sanitizePgJson(
    partialState?.labelTemplateConfig || existingHeader?.labelTemplateConfig || DEFAULT_LABEL_TEMPLATE_CONFIG
  );
  const scaleCfgSafe = sanitizePgJson(
    partialState?.scaleConfig || existingHeader?.scaleConfig || DEFAULT_SCALE_CONFIG
  );

  await tx
    .insert(erpCompanies)
    .values({
      companyId,
      companyName,
      activeFiscalYear: safeStr(partialState?.activeFiscalYear || existingHeader?.activeFiscalYear, '1405'),
      fiscalYears: fiscalYearsSafe,
      nextCartonSeq: nextSeq,
      nextVoucherNo,
      cutoverConfig: cutoverToStore,
      labelTemplateConfig: labelTplSafe,
      scaleConfig: scaleCfgSafe,
      revision: nextRevision,
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: erpCompanies.companyId,
      set: {
        companyName,
        activeFiscalYear: safeStr(partialState?.activeFiscalYear || existingHeader?.activeFiscalYear, '1405'),
        fiscalYears: fiscalYearsSafe,
        nextCartonSeq: nextSeq,
        nextVoucherNo,
        cutoverConfig: cutoverToStore,
        revision: nextRevision,
        updatedAt: new Date(),
      },
    });

  const savedCounts = {};

  if (sectionKey === 'master') {
    if (Array.isArray(partialState.productionLines)) {
      await tx.delete(erpProductionLines).where(eq(erpProductionLines.companyId, companyId));
      await insertBatched(
        tx,
        erpProductionLines,
        partialState.productionLines.map((r, i) => ({
          companyId,
          id: ensureId(r, 'line', i),
          code: safeStr(r.code),
          name: safeStr(r.name, 'خط تولید'),
          machineType: safeStr(r.machineType),
          supervisorName: safeStr(r.supervisorName),
          isActive: r.isActive !== false,
          notes: safeStr(r.notes),
          extra: pickExtra(r, KNOWN_KEYS.productionLines),
        }))
      );
      savedCounts.productionLines = partialState.productionLines.length;
    }

    if (Array.isArray(partialState.commodityGroups)) {
      await tx.delete(erpCommodityGroups).where(eq(erpCommodityGroups.companyId, companyId));
      await insertBatched(
        tx,
        erpCommodityGroups,
        partialState.commodityGroups.map((r, i) => ({
          companyId,
          id: ensureId(r, 'grp', i),
          code: safeStr(r.code),
          name: safeStr(r.name, 'گروه کالا'),
          parentId: r.parentId ? String(r.parentId) : null,
          isActive: r.isActive !== false,
          description: safeStr(r.description),
          extra: pickExtra(r, KNOWN_KEYS.commodityGroups),
        }))
      );
      savedCounts.commodityGroups = partialState.commodityGroups.length;
    }

    if (Array.isArray(partialState.warehouses)) {
      await tx.delete(erpWarehouses).where(eq(erpWarehouses.companyId, companyId));
      await insertBatched(
        tx,
        erpWarehouses,
        partialState.warehouses.map((r, i) => ({
          companyId,
          id: ensureId(r, 'wh', i),
          code: safeStr(r.code),
          name: safeStr(r.name, 'انبار'),
          warehouseType: safeStr(r.type || r.warehouseType, 'GENERAL'),
          location: safeStr(r.location),
          managerName: safeStr(r.managerName),
          assignedGroupIds: Array.isArray(r.assignedGroupIds) ? r.assignedGroupIds : [],
          assignedItemIds: Array.isArray(r.assignedItemIds) ? r.assignedItemIds : [],
          extra: pickExtra(r, KNOWN_KEYS.warehouses),
        }))
      );
      savedCounts.warehouses = partialState.warehouses.length;
    }

    if (Array.isArray(partialState.items)) {
      await tx.delete(erpItems).where(eq(erpItems.companyId, companyId));
      await insertBatched(
        tx,
        erpItems,
        partialState.items.map((r, i) => ({
          companyId,
          id: ensureId(r, 'itm', i),
          code: safeStr(r.code),
          name: safeStr(r.name, 'کالا'),
          category: safeStr(r.category, 'FINISHED_YARN'),
          groupId: r.groupId ? String(r.groupId) : null,
          groupName: safeStr(r.groupName),
          unit: safeStr(r.unit, 'کیلوگرم'),
          warehouseId: safeStr(r.warehouseId),
          stockQty: safeNum(r.stockQty, 0),
          unitCost: safeNum(r.unitCost, 0),
          salesPrice: safeNum(r.salesPrice, 0),
          yarnCount: safeStr(r.yarnCount),
          colorCode: safeStr(r.colorCode),
          colorName: safeStr(r.colorName),
          grade: safeStr(r.grade, ''),
          coneWeightGrams: safeNum(r.coneWeightGrams, 110),
          cartonWeightGrams: safeNum(r.cartonWeightGrams, 1450),
          defaultConesPerCarton: safeInt(r.defaultConesPerCarton, 6),
          isActive: r.isActive !== false,
          isTareLocked: Boolean(r.isTareLocked),
          extra: pickExtra(r, KNOWN_KEYS.items),
        }))
      );
      savedCounts.items = partialState.items.length;
    }

    if (Array.isArray(partialState.boms)) {
      await tx.delete(erpBoms).where(eq(erpBoms.companyId, companyId));
      await insertBatched(
        tx,
        erpBoms,
        partialState.boms.map((r, i) => ({
          companyId,
          id: ensureId(r, 'bom', i),
          code: safeStr(r.code),
          title: safeStr(r.title),
          finishedItemId: safeStr(r.finishedItemId),
          finishedItemCode: safeStr(r.finishedItemCode),
          finishedItemName: safeStr(r.finishedItemName),
          version: safeStr(r.version, '1.0'),
          wastePercent: safeNum(r.wastePercent, 0),
          directLaborPerKg: safeNum(r.directLaborPerKg, 0),
          factoryOverheadPerKg: safeNum(r.factoryOverheadPerKg, 0),
          components: Array.isArray(r.components) ? r.components : [],
          status: safeStr(r.status, 'ACTIVE'),
          totalCostPerKg: safeNum(r.totalCostPerKg, 0),
          extra: pickExtra(r, KNOWN_KEYS.boms),
        }))
      );
      savedCounts.boms = partialState.boms.length;
    }
  } else if (sectionKey === 'parties') {
    if (Array.isArray(partialState.parties)) {
      await tx.delete(erpParties).where(eq(erpParties.companyId, companyId));
      await insertBatched(
        tx,
        erpParties,
        partialState.parties.map((r, i) => ({
          companyId,
          id: ensureId(r, 'prt', i),
          code: safeStr(r.code),
          name: safeStr(r.name, 'طرف حساب'),
          partyType: safeStr(r.type || r.partyType, 'CUSTOMER'),
          nationalId: safeStr(r.nationalId),
          phone: safeStr(r.phone),
          city: safeStr(r.city),
          creditLimitRials: safeNum(r.creditLimitRials, 0),
          extra: pickExtra(r, KNOWN_KEYS.parties),
        }))
      );
      savedCounts.parties = partialState.parties.length;
    }

    if (Array.isArray(partialState.bankAccounts)) {
      await tx.delete(erpBankAccounts).where(eq(erpBankAccounts.companyId, companyId));
      await insertBatched(
        tx,
        erpBankAccounts,
        partialState.bankAccounts.map((r, i) => ({
          companyId,
          id: ensureId(r, 'bnk', i),
          code: safeStr(r.code),
          bankName: safeStr(r.bankName, 'بانک'),
          branchName: safeStr(r.branchName),
          accountNo: safeStr(r.accountNo || r.accountNumber),
          shebaNo: safeStr(r.shebaNo || r.sheba),
          accountType: safeStr(r.accountType, 'JARI'),
          balanceRials: safeNum(r.balanceRials ?? r.balance, 0),
          tafziliCode: safeStr(r.tafziliCode || r.accountingCode),
          extra: pickExtra(r, KNOWN_KEYS.bankAccounts),
        }))
      );
      savedCounts.bankAccounts = partialState.bankAccounts.length;
    }
  } else if (sectionKey === 'labels_warehouse') {
    if (Array.isArray(partialState.commodityGroups)) {
      await tx.delete(erpCommodityGroups).where(eq(erpCommodityGroups.companyId, companyId));
      await insertBatched(
        tx,
        erpCommodityGroups,
        partialState.commodityGroups.map((r, i) => ({
          companyId,
          id: ensureId(r, 'grp', i),
          code: safeStr(r.code),
          name: safeStr(r.name, 'گروه کالا'),
          parentId: r.parentId ? String(r.parentId) : null,
          isActive: r.isActive !== false,
          description: safeStr(r.description),
          extra: pickExtra(r, KNOWN_KEYS.commodityGroups),
        }))
      );
      savedCounts.commodityGroups = partialState.commodityGroups.length;
    }

    if (
      Array.isArray(partialState.warehouses) &&
      (partialState.warehouses.length > 0 || options?.allowEmptyWarehouses === true)
    ) {
      await tx.delete(erpWarehouses).where(eq(erpWarehouses.companyId, companyId));
      await insertBatched(
        tx,
        erpWarehouses,
        partialState.warehouses.map((r, i) => ({
          companyId,
          id: ensureId(r, 'wh', i),
          code: safeStr(r.code),
          name: safeStr(r.name, 'انبار'),
          warehouseType: safeStr(r.type || r.warehouseType, 'GENERAL'),
          location: safeStr(r.location),
          managerName: safeStr(r.managerName),
          assignedGroupIds: Array.isArray(r.assignedGroupIds) ? r.assignedGroupIds : [],
          assignedItemIds: Array.isArray(r.assignedItemIds) ? r.assignedItemIds : [],
          extra: pickExtra(r, KNOWN_KEYS.warehouses),
        }))
      );
      savedCounts.warehouses = partialState.warehouses.length;
    }

    if (Array.isArray(partialState.items)) {
      await tx.delete(erpItems).where(eq(erpItems.companyId, companyId));
      await insertBatched(
        tx,
        erpItems,
        partialState.items.map((r, i) => ({
          companyId,
          id: ensureId(r, 'itm', i),
          code: safeStr(r.code),
          name: safeStr(r.name, 'کالا'),
          category: safeStr(r.category, 'FINISHED_YARN'),
          groupId: r.groupId ? String(r.groupId) : null,
          groupName: safeStr(r.groupName),
          unit: safeStr(r.unit, 'کیلوگرم'),
          warehouseId: safeStr(r.warehouseId),
          stockQty: safeNum(r.stockQty, 0),
          unitCost: safeNum(r.unitCost, 0),
          salesPrice: safeNum(r.salesPrice, 0),
          yarnCount: safeStr(r.yarnCount),
          colorCode: safeStr(r.colorCode),
          colorName: safeStr(r.colorName),
          grade: safeStr(r.grade, ''),
          coneWeightGrams: safeNum(r.coneWeightGrams, 110),
          cartonWeightGrams: safeNum(r.cartonWeightGrams, 1450),
          defaultConesPerCarton: safeInt(r.defaultConesPerCarton, 6),
          isActive: r.isActive !== false,
          isTareLocked: Boolean(r.isTareLocked),
          extra: pickExtra(r, KNOWN_KEYS.items),
        })),
        150
      );
      savedCounts.items = partialState.items.length;
    }

    if (Array.isArray(partialState.cartonLabels)) {
      await tx.delete(erpCartonLabels).where(eq(erpCartonLabels.companyId, companyId));
      // 34 columns per row -> 1,000 rows = 34,000 bind params (safely below PG 65,535 limit; ~6.6x faster than 150)
      await insertRowsStreamingDeduped(
        tx,
        erpCartonLabels,
        companyId,
        partialState.cartonLabels,
        mapCartonLabelRowForPg,
        {
          chunkSize: 1000,
          onProgress: options?.skipCartonProgress ? null : options?.onProgress,
          label: 'بارکد کارتن',
        }
      );
      savedCounts.cartonLabels = partialState.cartonLabels.length;
    }

    if (Array.isArray(partialState.warehouseDocuments)) {
      await tx.delete(erpWarehouseDocuments).where(eq(erpWarehouseDocuments.companyId, companyId));
      await insertBatched(
        tx,
        erpWarehouseDocuments,
        partialState.warehouseDocuments.map((r, i) => ({
          companyId,
          id: ensureId(r, 'whd', i),
          docNo: safeStr(r.docNo),
          archiveCode: safeStr(r.archiveCode),
          docType: safeStr(r.docType, 'RECEIPT_PRODUCTION'),
          dateJalali: safeStr(r.dateJalali),
          timeExact: safeStr(r.timeExact),
          sourceWarehouseId: r.sourceWarehouseId ? String(r.sourceWarehouseId) : null,
          sourceWarehouseName: r.sourceWarehouseName ? String(r.sourceWarehouseName) : null,
          targetWarehouseId: r.targetWarehouseId ? String(r.targetWarehouseId) : null,
          targetWarehouseName: r.targetWarehouseName ? String(r.targetWarehouseName) : null,
          partyName: r.partyName ? String(r.partyName) : null,
          partyCode: r.partyCode ? String(r.partyCode) : null,
          driverName: r.driverName ? String(r.driverName) : null,
          plateNumber: r.plateNumber ? String(r.plateNumber) : null,
          productionVoucherId: r.productionVoucherId ? String(r.productionVoucherId) : null,
          referenceDocId: r.referenceDocId ? String(r.referenceDocId) : null,
          cartonIds: Array.isArray(r.cartonIds) ? r.cartonIds : [],
          cartonsCount: safeInt(r.cartonsCount, 0),
          totalGrossWeightKg: safeNum(r.totalGrossWeightKg, 0),
          totalNetWeightKg: safeNum(r.totalNetWeightKg, 0),
          status: safeStr(r.status, 'COMPLETED'),
          receiverUserName: r.receiverUserName ? String(r.receiverUserName) : null,
          createdBy: safeStr(r.createdBy),
          notes: safeStr(r.notes),
          extra: pickExtra(r, KNOWN_KEYS.warehouseDocuments),
        })),
        150
      );
      savedCounts.warehouseDocuments = partialState.warehouseDocuments.length;
    }

    if (Array.isArray(partialState.tradeDocs)) {
      if (typeof options?.onProgress === 'function' && partialState.tradeDocs.length > 0) {
        options.onProgress(`در حال ذخیره ${partialState.tradeDocs.length.toLocaleString('fa-IR')} فاکتور خرید و فروش در PostgreSQL...`);
      }
      await tx.delete(erpTradeDocs).where(eq(erpTradeDocs.companyId, companyId));
      await insertBatched(
        tx,
        erpTradeDocs,
        partialState.tradeDocs.map((r, i) => ({
          companyId,
          id: ensureId(r, 'td', i),
          docNo: safeStr(r.docNo),
          docType: safeStr(r.docType || r.type, 'SALES'),
          dateJalali: safeStr(r.dateJalali),
          partyName: safeStr(r.partyName),
          partyCode: safeStr(r.partyCode),
          warehouseId: safeStr(r.warehouseId),
          remittanceId: r.remittanceId ? String(r.remittanceId) : null,
          items: Array.isArray(r.items) ? r.items : [],
          discountAmount: safeNum(r.discountAmount, 0),
          taxAmount: safeNum(r.taxAmount, 0),
          netTotalAmount: safeNum(r.netTotalAmount ?? r.totalAmount, 0),
          voucherId: r.voucherId ? String(r.voucherId) : null,
          notes: safeStr(r.notes),
          createdAtMs: safeBigInt(r.createdAt, Date.now()),
          createdBy: safeStr(r.createdBy),
          extra: pickExtra(r, KNOWN_KEYS.tradeDocs),
        })),
        200
      );
      savedCounts.tradeDocs = partialState.tradeDocs.length;
    }

    if (Array.isArray(partialState.remittances)) {
      if (typeof options?.onProgress === 'function' && partialState.remittances.length > 0) {
        options.onProgress(`در حال ذخیره ${partialState.remittances.length.toLocaleString('fa-IR')} حواله خروج فروش در PostgreSQL...`);
      }
      await tx.delete(erpRemittances).where(eq(erpRemittances.companyId, companyId));
      await insertBatched(
        tx,
        erpRemittances,
        partialState.remittances.map((r, i) => ({
          companyId,
          id: ensureId(r, 'rem', i),
          remittanceNo: safeStr(r.remittanceNo),
          dateJalali: safeStr(r.dateJalali),
          customerName: safeStr(r.customerName),
          customerCode: safeStr(r.customerCode),
          driverName: safeStr(r.driverName),
          plateNumber: safeStr(r.plateNumber),
          status: safeStr(r.status, 'PENDING_TEHRAN_PRICING'),
          items: Array.isArray(r.items) ? r.items : [],
          notes: safeStr(r.notes),
          createdAtMs: safeBigInt(r.createdAt, Date.now()),
          createdBy: safeStr(r.createdBy),
          invoiceId: r.invoiceId ? String(r.invoiceId) : null,
          exitPermitId: r.exitPermitId ? String(r.exitPermitId) : null,
          exitPermitNumber: r.exitPermitNumber != null ? safeInt(r.exitPermitNumber) : null,
          extra: pickExtra(r, KNOWN_KEYS.remittances),
        })),
        200
      );
      savedCounts.remittances = partialState.remittances.length;
    }

    if (Array.isArray(partialState.salesOrders)) {
      if (typeof options?.onProgress === 'function' && partialState.salesOrders.length > 0) {
        options.onProgress(`در حال ذخیره ${partialState.salesOrders.length.toLocaleString('fa-IR')} پیش‌فاکتور و سفارش بازرگانی در PostgreSQL...`);
      }
      await tx.delete(erpSalesOrders).where(eq(erpSalesOrders.companyId, companyId));
      await insertBatched(
        tx,
        erpSalesOrders,
        partialState.salesOrders.map((r, i) => ({
          companyId,
          id: ensureId(r, 'ord', i),
          orderNo: safeStr(r.orderNo),
          orderType: safeStr(r.orderType, 'SALES_ORDER'),
          dateJalali: safeStr(r.dateJalali),
          partyName: safeStr(r.partyName),
          partyCode: safeStr(r.partyCode),
          deliveryDueDate: safeStr(r.deliveryDueDate),
          status: safeStr(r.status, 'PENDING_CARTABLE'),
          items: Array.isArray(r.items) ? r.items : [],
          notes: safeStr(r.notes),
          extra: pickExtra(r, KNOWN_KEYS.salesOrders),
        })),
        200
      );
      savedCounts.salesOrders = partialState.salesOrders.length;
    }
  } else if (sectionKey === 'accounting') {
    if (Array.isArray(partialState.chartOfAccounts)) {
      await tx.delete(erpChartOfAccounts).where(eq(erpChartOfAccounts.companyId, companyId));
      const hydratedCoa = hydrateChartOfAccounts(partialState.chartOfAccounts, partialState.cutoverConfig || existingHeader?.cutoverConfig);
      await insertBatched(
        tx,
        erpChartOfAccounts,
        hydratedCoa.map((r, i) => ({
          companyId,
          id: ensureId(r, 'acc', i),
          code: safeStr(r.code, String(i)),
          title: safeStr(r.title, 'سرفصل'),
          level: safeStr(r.level, 'MOEIN'),
          parentCode: r.parentCode ? String(r.parentCode) : null,
          nature: safeStr(r.nature, 'DEBIT'),
          systemRole: r.systemRole ? String(r.systemRole) : null,
          extra: pickExtra(r, KNOWN_KEYS.chartOfAccounts),
        }))
      );
      savedCounts.chartOfAccounts = hydratedCoa.length;
    }

    if (Array.isArray(partialState.vouchers)) {
      await tx.delete(erpVoucherLines).where(eq(erpVoucherLines.companyId, companyId));
      await tx.delete(erpVouchers).where(eq(erpVouchers.companyId, companyId));

      const voucherRows = [];
      const voucherLineRows = [];
      partialState.vouchers.forEach((v, vIdx) => {
        const vid = ensureId(v, 'vch', vIdx);
        voucherRows.push({
          companyId,
          id: vid,
          voucherNo: safeInt(v.voucherNo, vIdx + 1),
          dateJalali: safeStr(v.dateJalali),
          voucherType: safeStr(v.type || v.voucherType, 'GENERAL'),
          status: safeStr(v.status, 'FINALIZED'),
          description: safeStr(v.description),
          referenceId: v.referenceId ? String(v.referenceId) : null,
          createdBy: safeStr(v.createdBy),
          createdAtMs: safeBigInt(v.createdAt, Date.now()),
          extra: pickExtra(v, KNOWN_KEYS.vouchers),
        });
        const lines = Array.isArray(v.lines) ? v.lines : [];
        lines.forEach((l, lIdx) => {
          voucherLineRows.push({
            companyId,
            voucherId: vid,
            id: ensureId(l, `vl_${vid}`, lIdx),
            lineOrder: lIdx,
            accountCode: safeStr(l.accountCode),
            accountTitle: safeStr(l.accountTitle),
            tafziliName: safeStr(l.tafziliName),
            debit: safeNum(l.debit, 0),
            credit: safeNum(l.credit, 0),
            description: safeStr(l.description),
            extra: pickExtra(l, KNOWN_KEYS.voucherLines),
          });
        });
      });

      await insertBatched(tx, erpVouchers, voucherRows);
      await insertBatched(tx, erpVoucherLines, voucherLineRows);
      savedCounts.vouchers = voucherRows.length;
      savedCounts.voucherLines = voucherLineRows.length;
    }
  } else if (sectionKey === 'treasury') {
    if (Array.isArray(partialState.bankAccounts)) {
      await tx.delete(erpBankAccounts).where(eq(erpBankAccounts.companyId, companyId));
      await insertBatched(
        tx,
        erpBankAccounts,
        partialState.bankAccounts.map((r, i) => ({
          companyId,
          id: ensureId(r, 'bnk', i),
          code: safeStr(r.code),
          bankName: safeStr(r.bankName, 'بانک'),
          branchName: safeStr(r.branchName),
          accountNo: safeStr(r.accountNo || r.accountNumber),
          shebaNo: safeStr(r.shebaNo || r.sheba),
          accountType: safeStr(r.accountType, 'JARI'),
          balanceRials: safeNum(r.balanceRials ?? r.balance, 0),
          tafziliCode: safeStr(r.tafziliCode || r.accountingCode),
          extra: pickExtra(r, KNOWN_KEYS.bankAccounts),
        }))
      );
      savedCounts.bankAccounts = partialState.bankAccounts.length;
    }

    if (Array.isArray(partialState.treasuryDocs)) {
      if (typeof options?.onProgress === 'function' && partialState.treasuryDocs.length > 0) {
        options.onProgress(`در حال ذخیره ${partialState.treasuryDocs.length.toLocaleString('fa-IR')} سند خزانه و برگه چک در PostgreSQL...`, 88);
      }
      await tx.delete(erpTreasuryDocs).where(eq(erpTreasuryDocs.companyId, companyId));
      await insertBatched(
        tx,
        erpTreasuryDocs,
        partialState.treasuryDocs.map((r, i) => ({
          companyId,
          id: ensureId(r, 'trs', i),
          docNo: safeStr(r.docNo),
          docType: safeStr(r.docType, 'RECEIPT_CASH'),
          dateJalali: safeStr(r.dateJalali),
          partyName: safeStr(r.partyName),
          partyCode: safeStr(r.partyCode),
          bankName: safeStr(r.bankName),
          sayadiId: r.sayadiId ? String(r.sayadiId) : null,
          chequeSerial: r.chequeSerial ? String(r.chequeSerial) : null,
          dueDateJalali: r.dueDateJalali ? String(r.dueDateJalali) : null,
          amountRials: safeNum(r.amountRials, 0),
          chequeStatus: r.chequeStatus ? String(r.chequeStatus) : null,
          voucherNo: r.voucherNo != null ? safeInt(r.voucherNo) : null,
          description: safeStr(r.description),
          extra: pickExtra(r, KNOWN_KEYS.treasuryDocs),
        })),
        200
      );
      savedCounts.treasuryDocs = partialState.treasuryDocs.length;
    }

    if (Array.isArray(partialState.chequeBooks)) {
      await tx.delete(erpChequeBooks).where(eq(erpChequeBooks.companyId, companyId));
      await insertBatched(
        tx,
        erpChequeBooks,
        partialState.chequeBooks.map((r, i) => ({
          companyId,
          id: ensureId(r, 'chq', i),
          bankAccountId: safeStr(r.bankAccountId),
          bankName: safeStr(r.bankName),
          series: safeStr(r.series),
          fromSerial: safeStr(r.fromSerial),
          toSerial: safeStr(r.toSerial),
          leavesCount: safeInt(r.leavesCount, 0),
          usedLeaves: safeInt(r.usedLeaves, 0),
          status: safeStr(r.status, 'ACTIVE'),
          extra: pickExtra(r, KNOWN_KEYS.chequeBooks),
        }))
      );
      savedCounts.chequeBooks = partialState.chequeBooks.length;
    }
  } else if (sectionKey === 'payroll_assets') {
    if (Array.isArray(partialState.employees)) {
      await tx.delete(erpEmployees).where(eq(erpEmployees.companyId, companyId));
      await insertBatched(
        tx,
        erpEmployees,
        partialState.employees.map((r, i) => ({
          companyId,
          id: ensureId(r, 'emp', i),
          personnelCode: safeStr(r.personnelCode),
          fullName: safeStr(r.fullName, 'پرسنل'),
          nationalId: safeStr(r.nationalId),
          department: safeStr(r.department),
          jobTitle: safeStr(r.jobTitle),
          baseSalaryRials: safeNum(r.baseSalaryRials, 0),
          housingAllowanceRials: safeNum(r.housingAllowanceRials, 0),
          childAllowanceRials: safeNum(r.childAllowanceRials, 0),
          bankSheba: safeStr(r.bankSheba),
          extra: pickExtra(r, KNOWN_KEYS.employees),
        }))
      );
      savedCounts.employees = partialState.employees.length;
    }

    if (Array.isArray(partialState.payrollSlips)) {
      if (typeof options?.onProgress === 'function' && partialState.payrollSlips.length > 0) {
        options.onProgress(`در حال ذخیره ${partialState.payrollSlips.length.toLocaleString('fa-IR')} فیش حقوق و کارکرد ماهانه در PostgreSQL...`, 90);
      }
      await tx.delete(erpPayrollSlips).where(eq(erpPayrollSlips.companyId, companyId));
      await insertBatched(
        tx,
        erpPayrollSlips,
        partialState.payrollSlips.map((r, i) => ({
          companyId,
          id: ensureId(r, 'slp', i),
          yearMonth: safeStr(r.yearMonth),
          employeeId: safeStr(r.employeeId),
          employeeName: safeStr(r.employeeName),
          personnelCode: safeStr(r.personnelCode),
          workedDays: safeInt(r.workedDays, 30),
          overtimeHours: safeNum(r.overtimeHours, 0),
          grossPayRials: safeNum(r.grossPayRials, 0),
          insuranceEmployeeRials: safeNum(r.insuranceEmployeeRials, 0),
          insuranceEmployerRials: safeNum(r.insuranceEmployerRials, 0),
          taxRials: safeNum(r.taxRials, 0),
          netPayableRials: safeNum(r.netPayableRials, 0),
          voucherNo: r.voucherNo != null ? safeInt(r.voucherNo) : null,
          extra: pickExtra(r, KNOWN_KEYS.payrollSlips),
        })),
        200
      );
      savedCounts.payrollSlips = partialState.payrollSlips.length;
    }

    if (Array.isArray(partialState.fixedAssets)) {
      await tx.delete(erpFixedAssets).where(eq(erpFixedAssets.companyId, companyId));
      await insertBatched(
        tx,
        erpFixedAssets,
        partialState.fixedAssets.map((r, i) => ({
          companyId,
          id: ensureId(r, 'ast', i),
          assetCode: safeStr(r.assetCode),
          title: safeStr(r.title, 'دارایی'),
          category: safeStr(r.category, 'MACHINERY'),
          purchaseDateJalali: safeStr(r.purchaseDateJalali),
          costRials: safeNum(r.costRials, 0),
          salvageValueRials: safeNum(r.salvageValueRials, 0),
          depreciationMethod: safeStr(r.depreciationMethod, 'STRAIGHT_LINE'),
          annualRatePercent: safeNum(r.annualRatePercent, 10),
          accumulatedDepRials: safeNum(r.accumulatedDepRials, 0),
          bookValueRials: safeNum(r.bookValueRials, 0),
          location: safeStr(r.location),
          extra: pickExtra(r, KNOWN_KEYS.fixedAssets),
        }))
      );
      savedCounts.fixedAssets = partialState.fixedAssets.length;
    }
  } else if (sectionKey === 'production') {
    if (Array.isArray(partialState.productionLines)) {
      await tx.delete(erpProductionLines).where(eq(erpProductionLines.companyId, companyId));
      await insertBatched(
        tx,
        erpProductionLines,
        partialState.productionLines.map((r, i) => ({
          companyId,
          id: ensureId(r, 'line', i),
          code: safeStr(r.code),
          name: safeStr(r.name, 'خط تولید'),
          machineType: safeStr(r.machineType),
          supervisorName: safeStr(r.supervisorName),
          isActive: r.isActive !== false,
          notes: safeStr(r.notes),
          extra: pickExtra(r, KNOWN_KEYS.productionLines),
        }))
      );
      savedCounts.productionLines = partialState.productionLines.length;
    }

    if (Array.isArray(partialState.boms)) {
      await tx.delete(erpBoms).where(eq(erpBoms.companyId, companyId));
      await insertBatched(
        tx,
        erpBoms,
        partialState.boms.map((r, i) => ({
          companyId,
          id: ensureId(r, 'bom', i),
          code: safeStr(r.code),
          title: safeStr(r.title),
          finishedItemId: safeStr(r.finishedItemId),
          finishedItemCode: safeStr(r.finishedItemCode),
          finishedItemName: safeStr(r.finishedItemName),
          version: safeStr(r.version, '1.0'),
          wastePercent: safeNum(r.wastePercent, 0),
          directLaborPerKg: safeNum(r.directLaborPerKg, 0),
          factoryOverheadPerKg: safeNum(r.factoryOverheadPerKg, 0),
          components: Array.isArray(r.components) ? r.components : [],
          status: safeStr(r.status, 'ACTIVE'),
          totalCostPerKg: safeNum(r.totalCostPerKg, 0),
          extra: pickExtra(r, KNOWN_KEYS.boms),
        }))
      );
      savedCounts.boms = partialState.boms.length;
    }

    if (Array.isArray(partialState.productionOrders)) {
      await tx.delete(erpProductionOrders).where(eq(erpProductionOrders.companyId, companyId));
      await insertBatched(
        tx,
        erpProductionOrders,
        partialState.productionOrders.map((r, i) => ({
          companyId,
          id: ensureId(r, 'po', i),
          orderNo: safeStr(r.orderNo),
          dateJalali: safeStr(r.dateJalali),
          machineCode: safeStr(r.machineCode),
          shift: safeStr(r.shift),
          supervisorName: safeStr(r.supervisorName),
          productId: safeStr(r.productId),
          productName: safeStr(r.productName),
          lotNumber: safeStr(r.lotNumber),
          targetQtyKg: safeNum(r.targetQtyKg, 0),
          producedQtyKg: safeNum(r.producedQtyKg, 0),
          wasteQtyKg: safeNum(r.wasteQtyKg, 0),
          status: safeStr(r.status, 'COMPLETED'),
          extra: pickExtra(r, KNOWN_KEYS.productionOrders),
        }))
      );
      savedCounts.productionOrders = partialState.productionOrders.length;
    }

    if (Array.isArray(partialState.productionVouchers)) {
      await tx.delete(erpProductionVouchers).where(eq(erpProductionVouchers.companyId, companyId));
      await insertBatched(
        tx,
        erpProductionVouchers,
        partialState.productionVouchers.map((r, i) => ({
          companyId,
          id: ensureId(r, 'pv', i),
          voucherNo: safeStr(r.voucherNo),
          archiveCode: safeStr(r.archiveCode),
          dateJalali: safeStr(r.dateJalali),
          timeExact: safeStr(r.timeExact),
          lineId: safeStr(r.lineId),
          lineName: safeStr(r.lineName),
          itemId: safeStr(r.itemId),
          itemCode: safeStr(r.itemCode),
          itemName: safeStr(r.itemName),
          cartonsCount: safeInt(r.cartonsCount, 0),
          totalGrossWeightKg: safeNum(r.totalGrossWeightKg, 0),
          totalTareKg: safeNum(r.totalTareKg, 0),
          totalNetWeightKg: safeNum(r.totalNetWeightKg, 0),
          operatorName: safeStr(r.operatorName),
          cartonIds: Array.isArray(r.cartonIds) ? r.cartonIds : [],
          status: safeStr(r.status, 'IN_PRODUCTION_WAREHOUSE'),
          deliveredWarehouseId: r.deliveredWarehouseId ? String(r.deliveredWarehouseId) : null,
          deliveredWarehouseName: r.deliveredWarehouseName ? String(r.deliveredWarehouseName) : null,
          deliveredDocNo: r.deliveredDocNo ? String(r.deliveredDocNo) : null,
          notes: safeStr(r.notes),
          extra: pickExtra(r, KNOWN_KEYS.productionVouchers),
        }))
      );
      savedCounts.productionVouchers = partialState.productionVouchers.length;
    }

    if (Array.isArray(partialState.warehouses) && partialState.warehouses.length > 0) {
      await tx.delete(erpWarehouses).where(eq(erpWarehouses.companyId, companyId));
      await insertBatched(
        tx,
        erpWarehouses,
        partialState.warehouses.map((r, i) => ({
          companyId,
          id: ensureId(r, 'wh', i),
          code: safeStr(r.code),
          name: safeStr(r.name, 'انبار'),
          warehouseType: safeStr(r.type || r.warehouseType, 'GENERAL'),
          location: safeStr(r.location),
          managerName: safeStr(r.managerName),
          assignedGroupIds: Array.isArray(r.assignedGroupIds) ? r.assignedGroupIds : [],
          assignedItemIds: Array.isArray(r.assignedItemIds) ? r.assignedItemIds : [],
          extra: pickExtra(r, KNOWN_KEYS.warehouses),
        }))
      );
      savedCounts.warehouses = partialState.warehouses.length;
    }

    if (Array.isArray(partialState.items) && partialState.items.length > 0) {
      await tx.delete(erpItems).where(eq(erpItems.companyId, companyId));
      await insertBatched(
        tx,
        erpItems,
        partialState.items.map((r, i) => ({
          companyId,
          id: ensureId(r, 'itm', i),
          code: safeStr(r.code),
          name: safeStr(r.name, 'کالا'),
          category: safeStr(r.category, 'FINISHED_YARN'),
          groupId: r.groupId ? String(r.groupId) : null,
          groupName: safeStr(r.groupName),
          unit: safeStr(r.unit, 'کیلوگرم'),
          warehouseId: safeStr(r.warehouseId),
          stockQty: safeNum(r.stockQty, 0),
          unitCost: safeNum(r.unitCost, 0),
          salesPrice: safeNum(r.salesPrice, 0),
          yarnCount: safeStr(r.yarnCount),
          colorCode: safeStr(r.colorCode),
          colorName: safeStr(r.colorName),
          grade: safeStr(r.grade, ''),
          coneWeightGrams: safeNum(r.coneWeightGrams, 110),
          cartonWeightGrams: safeNum(r.cartonWeightGrams, 1450),
          defaultConesPerCarton: safeInt(r.defaultConesPerCarton, 6),
          isActive: r.isActive !== false,
          isTareLocked: Boolean(r.isTareLocked),
          extra: pickExtra(r, KNOWN_KEYS.items),
        }))
      );
      savedCounts.items = partialState.items.length;
    }
  }

  return savedCounts;
}

export async function saveCompanyErpSectionToPg(
  companyId,
  sectionKey,
  partialState,
  companyName = 'شرکت تولیدی',
  options = {}
) {
  if (!VALID_ERP_SECTIONS.has(sectionKey)) {
    throw new Error(`Invalid ERP section key: ${sectionKey}`);
  }
  const ready = await ensureErpPostgresSchemaReady();
  if (!ready) return null;
  const db = getErpPgDb();
  if (!db) return null;

  const { settingsCompany = null } = options;

  const isLargeCartonSave = Array.isArray(partialState?.cartonLabels) && partialState.cartonLabels.length > 5000;
  try {
    return await db.transaction(async (tx) => {
      await tx.execute(
        isLargeCartonSave
          ? drizzleSql`SET LOCAL statement_timeout = '600000'`
          : drizzleSql`SET LOCAL statement_timeout = '240000'`
      );
      await tx.execute(drizzleSql`SELECT pg_advisory_xact_lock(hashtext(${companyId}))`);

      const existingRows = await tx
        .select()
        .from(erpCompanies)
        .where(eq(erpCompanies.companyId, companyId))
        .limit(1);
      const existingHeader = existingRows[0] || null;
      const effectiveCompanyName =
        companyName || partialState?.companyName || existingHeader?.companyName || 'شرکت تولیدی';

      const preparedPartial = { ...(partialState || {}), companyId, companyName: effectiveCompanyName };
      sanitizeErpStateCollections(preparedPartial, { pruneTemplateSeeds: Boolean(options?.pruneTemplateSeeds) });
      if (sectionKey === 'parties' && settingsCompany && Array.isArray(preparedPartial.bankAccounts)) {
        preparedPartial.bankAccounts = syncSettingsBanksIntoAccounts(preparedPartial.bankAccounts, settingsCompany);
      }

      const nextRevision = (existingHeader ? safeInt(existingHeader.revision, 1) : 0) + 1;
      const savedCounts = await writeCompanySectionInsideTx(
        tx,
        companyId,
        sectionKey,
        preparedPartial,
        nextRevision,
        existingHeader,
        options
      );

      const aliasIds = await findMatchingAliasCompanyIdsInTx(tx, companyId, effectiveCompanyName);
      const useServerSideCartonCopy =
        sectionKey === 'labels_warehouse' &&
        Array.isArray(preparedPartial.cartonLabels) &&
        preparedPartial.cartonLabels.length > 500;
      for (const aliasId of aliasIds) {
        const aliasRows = await tx
          .select()
          .from(erpCompanies)
          .where(eq(erpCompanies.companyId, aliasId))
          .limit(1);
        const aliasPayload = useServerSideCartonCopy
          ? { ...preparedPartial, companyId: aliasId, cartonLabels: undefined }
          : { ...preparedPartial, companyId: aliasId };
        await writeCompanySectionInsideTx(
          tx,
          aliasId,
          sectionKey,
          aliasPayload,
          nextRevision,
          aliasRows[0] || existingHeader,
          { ...options, skipCartonProgress: true }
        );
        if (useServerSideCartonCopy) {
          if (typeof options?.onProgress === 'function') {
            try {
              options.onProgress('در حال همگام‌سازی داخلی بارکدها برای شناسه‌های هم‌نام شرکت در PostgreSQL...');
            } catch {}
          }
          await copyCartonLabelsBetweenCompaniesInTx(tx, companyId, aliasId);
        }
      }

      invalidateCompanyErpCache(companyId, aliasIds);

      return {
        ok: true,
        companyId,
        companyName: effectiveCompanyName,
        section: sectionKey,
        revision: nextRevision,
        savedCounts,
      };
    });
  } catch (error) {
    const pgCause = error?.cause || error;
    const errMsg = [pgCause?.message || error?.message, pgCause?.detail, pgCause?.table ? `table=${pgCause.table}` : '', pgCause?.column ? `col=${pgCause.column}` : '']
      .filter(Boolean)
      .join(' | ');
    console.error(`[ERP-PG] saveCompanyErpSectionToPg(${sectionKey}, ${companyId}) FAILED:`, errMsg);
    markErpPgFailure(`Failed saving section ${sectionKey} for company ${companyId}: ${errMsg}`, error);
    return {
      ok: false,
      companyId,
      section: sectionKey,
      error: errMsg || 'خطا در ذخیره‌سازی بخش در دیتابیس PostgreSQL',
      pgCode: pgCause?.code || error?.code || null,
    };
  }
}

export async function mutateCompanyErpTransactionally(
  companyId,
  companyName,
  settingsCompany,
  legacyFallbackState,
  mutatorFn
) {
  const ready = await ensureErpPostgresSchemaReady();
  if (!ready) return null;
  const db = getErpPgDb();
  if (!db) return null;

  try {
    return await db.transaction(async (tx) => {
      await tx.execute(drizzleSql`SELECT pg_advisory_xact_lock(hashtext(${companyId}))`);
      let current = await readCompanyStateInsideTx(tx, companyId);
      const aliasIds = await findMatchingAliasCompanyIdsInTx(tx, companyId, companyName);
      if (!current) {
        const seed = legacyFallbackState
          ? { ...legacyFallbackState, companyId, companyName }
          : {
              companyId,
              companyName,
              activeFiscalYear: '1405',
              fiscalYears: ['1405', '1404', '1403'],
              nextCartonSeq: 10001,
              nextSerialCounter: 10001,
              nextVoucherNo: 1,
              cutoverConfig: DEFAULT_CUTOVER_CONFIG,
              labelTemplateConfig: DEFAULT_LABEL_TEMPLATE_CONFIG,
              scaleConfig: DEFAULT_SCALE_CONFIG,
              chartOfAccounts: DEFAULT_ERP_CHART_OF_ACCOUNTS,
            };
        await writeCompanyStateInsideTx(tx, companyId, seed, 1);
        current = await readCompanyStateInsideTx(tx, companyId);
      }

      const mutationResult = await mutatorFn(current);
      if (mutationResult && mutationResult.abortResponse) {
        return { aborted: true, ...mutationResult };
      }

      const nextState = mutationResult?.state || current;
      const nextRev = safeInt(current._revision, 1) + 1;
      await writeCompanyStateInsideTx(tx, companyId, nextState, nextRev, current);
      for (const aliasId of aliasIds) {
        await writeCompanyStateInsideTx(tx, aliasId, { ...nextState, companyId: aliasId }, nextRev, current);
      }
      const committed = {
        ...nextState,
        companyId,
        _revision: nextRev,
      };
      invalidateCompanyErpCache(companyId, aliasIds);
      setCompanyErpCacheEntry(companyId, {
        revision: nextRev,
        lastClearedAt: Number(committed?.cutoverConfig?.lastClearedAt || 0),
        fullState: committed,
        coreState: buildCoreStateSlice(committed),
        cartonLabels: Array.isArray(committed.cartonLabels) ? committed.cartonLabels : [],
      });
      return { aborted: false, ...mutationResult, state: committed };
    });
  } catch (error) {
    markErpPgFailure(`Transactional mutation failed for ${companyId}`, error);
    return null;
  }
}

export async function resetCompanyErpStateInPg(companyId, companyName, freshState) {
  const ready = await ensureErpPostgresSchemaReady();
  if (!ready) return null;
  const db = getErpPgDb();
  if (!db) return null;

  try {
    return await db.transaction(async (tx) => {
      await tx.execute(drizzleSql`SELECT pg_advisory_xact_lock(hashtext(${companyId}))`);
      const existing = await readCompanyStateInsideTx(tx, companyId);
      const aliasIds = await findMatchingAliasCompanyIdsInTx(tx, companyId, companyName);
      let maxRev = Math.max(existing ? safeInt(existing._revision, 1) : 1, safeInt(freshState?._revision, 1), 1);
      for (const aliasId of aliasIds) {
        const aliasSt = await readCompanyStateInsideTx(tx, aliasId);
        if (aliasSt) {
          maxRev = Math.max(maxRev, safeInt(aliasSt._revision, 1));
        }
      }
      const nextRev = maxRev + 5;
      const clearedAt = Number(freshState?.cutoverConfig?.lastClearedAt || Date.now());
      const isRawEmpty = Boolean(freshState?.cutoverConfig?.rawEmptyReset);
      const normalizedFresh = {
        ...freshState,
        companyId,
        companyName,
        warehouseGroups: Array.isArray(freshState?.warehouseGroups) ? freshState.warehouseGroups : [],
        chartOfAccounts: isRawEmpty
          ? []
          : Array.isArray(freshState?.chartOfAccounts)
          ? freshState.chartOfAccounts
          : [],
        _revision: nextRev,
        cutoverConfig: {
          ...(freshState?.cutoverConfig || DEFAULT_CUTOVER_CONFIG),
          rawEmptyReset: isRawEmpty,
          chartOfAccountsCustomized: isRawEmpty ? true : Boolean(freshState?.cutoverConfig?.chartOfAccountsCustomized),
          lastClearedAt: clearedAt,
          _warehouseGroups: [],
          sayanWarehouseLiveSync: { enabled: false, lastHeaderId: 0, lastSyncAt: null },
          sayanProductionLiveSync: { enabled: false, lastHeaderId: 0, lastSyncAt: null },
          sayanAccountingLiveSync: { enabled: false, lastVoucherId: 0, lastSyncAt: null },
          sayanStagedMigration: {
            resetAt: clearedAt,
            stages: {},
            selectedWarehouseCodes: [],
          },
        },
      };
      await writeCompanyStateInsideTx(tx, companyId, normalizedFresh, nextRev);
      for (const aliasId of aliasIds) {
        await writeCompanyStateInsideTx(tx, aliasId, { ...normalizedFresh, companyId: aliasId, companyName }, nextRev);
      }
      const resetState = await readCompanyStateInsideTx(tx, companyId);
      invalidateCompanyErpCache(companyId, aliasIds);
      if (resetState) {
        setCompanyErpCacheEntry(companyId, {
          revision: nextRev,
          lastClearedAt: clearedAt,
          fullState: resetState,
          coreState: buildCoreStateSlice(resetState),
          cartonLabels: Array.isArray(resetState.cartonLabels) ? resetState.cartonLabels : [],
        });
      }
      return resetState;
    });
  } catch (error) {
    markErpPgFailure(`Reset failed for ${companyId}`, error);
    return null;
  }
}

export async function getAllCompanyStatsFromPg(options = {}) {
  const force = options && options.force === true;
  if (
    !force &&
    companyStatsCacheEntry &&
    Date.now() - companyStatsCacheEntry.cachedAt < COMPANY_STATS_CACHE_TTL_MS
  ) {
    return companyStatsCacheEntry.data;
  }
  if (!force && companyStatsInFlightPromise) {
    return companyStatsInFlightPromise;
  }

  const ready = await ensureErpPostgresSchemaReady();
  if (!ready) return null;
  const db = getErpPgDb();
  if (!db) return null;

  const task = (async () => {
    try {
      const [companiesRows, voucherCounts, cartonCounts, itemCounts, remittanceCounts, tradeCounts, whCounts] =
        await Promise.all([
          db.select().from(erpCompanies),
          db
            .select({ companyId: erpVouchers.companyId, cnt: drizzleSql`count(*)::int` })
            .from(erpVouchers)
            .groupBy(erpVouchers.companyId),
          db
            .select({ companyId: erpCartonLabels.companyId, cnt: drizzleSql`count(*)::int` })
            .from(erpCartonLabels)
            .where(eq(erpCartonLabels.status, 'IN_STOCK'))
            .groupBy(erpCartonLabels.companyId),
          db
            .select({ companyId: erpItems.companyId, cnt: drizzleSql`count(*)::int` })
            .from(erpItems)
            .groupBy(erpItems.companyId),
          db
            .select({ companyId: erpRemittances.companyId, cnt: drizzleSql`count(*)::int` })
            .from(erpRemittances)
            .where(eq(erpRemittances.status, 'PENDING_TEHRAN_PRICING'))
            .groupBy(erpRemittances.companyId),
          db
            .select({ companyId: erpTradeDocs.companyId, cnt: drizzleSql`count(*)::int` })
            .from(erpTradeDocs)
            .groupBy(erpTradeDocs.companyId),
          db
            .select({ companyId: erpWarehouses.companyId, cnt: drizzleSql`count(*)::int` })
            .from(erpWarehouses)
            .groupBy(erpWarehouses.companyId),
        ]);

      const mapFrom = (rows) => new Map(rows.map((r) => [r.companyId, Number(r.cnt) || 0]));
      const vMap = mapFrom(voucherCounts);
      const cMap = mapFrom(cartonCounts);
      const iMap = mapFrom(itemCounts);
      const rMap = mapFrom(remittanceCounts);
      const tMap = mapFrom(tradeCounts);
      const wMap = mapFrom(whCounts);

      const statsByCompany = new Map();
      for (const c of companiesRows) {
        statsByCompany.set(c.companyId, {
          companyName: c.companyName,
          activeFiscalYear: c.activeFiscalYear,
          fiscalYears: Array.isArray(c.fiscalYears) ? c.fiscalYears : ['1405', '1404'],
          stats: {
            vouchersCount: vMap.get(c.companyId) || 0,
            inStockCartonsCount: cMap.get(c.companyId) || 0,
            itemsCount: iMap.get(c.companyId) || 0,
            pendingRemittancesCount: rMap.get(c.companyId) || 0,
            invoicesCount: tMap.get(c.companyId) || 0,
            warehousesCount: wMap.get(c.companyId) || 0,
          },
        });
      }
      companyStatsCacheEntry = { cachedAt: Date.now(), data: statsByCompany };
      return statsByCompany;
    } catch (error) {
      markErpPgFailure('Failed loading stats', error);
      return null;
    } finally {
      companyStatsInFlightPromise = null;
    }
  })();

  companyStatsInFlightPromise = task;
  return task;
}

export async function recordCompanyBackupMetadataInPg(record) {
  const ready = await ensureErpPostgresSchemaReady();
  if (!ready) return null;
  const db = getErpPgDb();
  if (!db) return null;
  try {
    await db
      .insert(erpCompanyBackups)
      .values(record)
      .onConflictDoUpdate({
        target: erpCompanyBackups.id,
        set: record,
      });
    return record;
  } catch (error) {
    console.warn('[ERP PostgreSQL] Backup metadata insert warning:', error.message);
    return null;
  }
}

export async function listCompanyBackupsFromPg(companyId) {
  const ready = await ensureErpPostgresSchemaReady();
  if (!ready) return [];
  const db = getErpPgDb();
  if (!db) return [];
  try {
    return await db
      .select()
      .from(erpCompanyBackups)
      .where(eq(erpCompanyBackups.companyId, companyId))
      .orderBy(desc(erpCompanyBackups.createdAtMs))
      .limit(30);
  } catch (error) {
    console.warn('[ERP PostgreSQL] Backup metadata query warning:', error.message);
    return [];
  }
}

export async function getCompanyCutoverConfigFromPg(companyId) {
  if (!companyId || !isPostgresConfigured()) return null;
  const ready = await ensureErpPostgresSchemaReady();
  if (!ready) return null;
  const pool = getErpPgPool();
  if (!pool) return null;
  try {
    const res = await pool.query(
      'SELECT company_id, company_name, cutover_config FROM erp_companies WHERE company_id = $1 LIMIT 1',
      [String(companyId)]
    );
    const row = res?.rows?.[0];
    if (!row) return null;
    return {
      companyId: row.company_id,
      companyName: row.company_name || '',
      cutoverConfig: row.cutover_config && typeof row.cutover_config === 'object' ? row.cutover_config : {}
    };
  } catch (error) {
    console.warn('[ERP PostgreSQL] Lightweight cutover_config query warning:', error.message);
    return null;
  }
}

export async function getTenStageLiveSyncSummaryFromPg(companyId) {
  if (!companyId || !isPostgresConfigured()) return null;
  const ready = await ensureErpPostgresSchemaReady();
  if (!ready) return null;
  const pool = getErpPgPool();
  if (!pool) return null;
  const cid = String(companyId);
  try {
    const metaRes = await pool.query(
      'SELECT company_id, company_name, revision, cutover_config FROM erp_companies WHERE company_id = $1 LIMIT 1',
      [cid]
    );
    const meta = metaRes?.rows?.[0];
    if (!meta) return null;

    // Single SQL round-trip returning exact row counts & locallyModifiedAt counts per table
    // without transferring megabytes of JSONB payloads over the wire.
    const countsRes = await pool.query(
      `
      SELECT 'commodityGroups' AS col, COUNT(*)::int AS cnt, COUNT(*) FILTER (WHERE NULLIF(extra->>'locallyModifiedAt', '') IS NOT NULL)::int AS mod_cnt FROM erp_commodity_groups WHERE company_id = $1
      UNION ALL SELECT 'items', COUNT(*)::int, COUNT(*) FILTER (WHERE NULLIF(extra->>'locallyModifiedAt', '') IS NOT NULL)::int FROM erp_items WHERE company_id = $1
      UNION ALL SELECT 'warehouses', COUNT(*)::int, COUNT(*) FILTER (WHERE NULLIF(extra->>'locallyModifiedAt', '') IS NOT NULL)::int FROM erp_warehouses WHERE company_id = $1
      UNION ALL SELECT 'warehouseDocuments', COUNT(*)::int, COUNT(*) FILTER (WHERE NULLIF(extra->>'locallyModifiedAt', '') IS NOT NULL)::int FROM erp_warehouse_documents WHERE company_id = $1
      UNION ALL SELECT 'cartonLabels', COUNT(*)::int, COUNT(*) FILTER (WHERE NULLIF(extra->>'locallyModifiedAt', '') IS NOT NULL)::int FROM erp_carton_labels WHERE company_id = $1
      UNION ALL SELECT 'productionLines', COUNT(*)::int, COUNT(*) FILTER (WHERE NULLIF(extra->>'locallyModifiedAt', '') IS NOT NULL)::int FROM erp_production_lines WHERE company_id = $1
      UNION ALL SELECT 'boms', COUNT(*)::int, COUNT(*) FILTER (WHERE NULLIF(extra->>'locallyModifiedAt', '') IS NOT NULL)::int FROM erp_boms WHERE company_id = $1
      UNION ALL SELECT 'productionVouchers', COUNT(*)::int, COUNT(*) FILTER (WHERE NULLIF(extra->>'locallyModifiedAt', '') IS NOT NULL)::int FROM erp_production_vouchers WHERE company_id = $1
      UNION ALL SELECT 'salesOrders', COUNT(*)::int, COUNT(*) FILTER (WHERE NULLIF(extra->>'locallyModifiedAt', '') IS NOT NULL)::int FROM erp_sales_orders WHERE company_id = $1
      UNION ALL SELECT 'remittances', COUNT(*)::int, COUNT(*) FILTER (WHERE NULLIF(extra->>'locallyModifiedAt', '') IS NOT NULL)::int FROM erp_remittances WHERE company_id = $1
      UNION ALL SELECT 'tradeDocs', COUNT(*)::int, COUNT(*) FILTER (WHERE NULLIF(extra->>'locallyModifiedAt', '') IS NOT NULL)::int FROM erp_trade_docs WHERE company_id = $1
      UNION ALL SELECT 'chartOfAccounts', COUNT(*)::int, COUNT(*) FILTER (WHERE NULLIF(extra->>'locallyModifiedAt', '') IS NOT NULL)::int FROM erp_chart_of_accounts WHERE company_id = $1
      UNION ALL SELECT 'parties', COUNT(*)::int, COUNT(*) FILTER (WHERE NULLIF(extra->>'locallyModifiedAt', '') IS NOT NULL)::int FROM erp_parties WHERE company_id = $1
      UNION ALL SELECT 'bankAccounts', COUNT(*)::int, COUNT(*) FILTER (WHERE NULLIF(extra->>'locallyModifiedAt', '') IS NOT NULL)::int FROM erp_bank_accounts WHERE company_id = $1
      UNION ALL SELECT 'vouchers', COUNT(*)::int, COUNT(*) FILTER (WHERE NULLIF(extra->>'locallyModifiedAt', '') IS NOT NULL)::int FROM erp_vouchers WHERE company_id = $1
      UNION ALL SELECT 'chequeBooks', COUNT(*)::int, COUNT(*) FILTER (WHERE NULLIF(extra->>'locallyModifiedAt', '') IS NOT NULL)::int FROM erp_cheque_books WHERE company_id = $1
      UNION ALL SELECT 'treasuryDocs', COUNT(*)::int, COUNT(*) FILTER (WHERE NULLIF(extra->>'locallyModifiedAt', '') IS NOT NULL)::int FROM erp_treasury_docs WHERE company_id = $1
      UNION ALL SELECT 'employees', COUNT(*)::int, COUNT(*) FILTER (WHERE NULLIF(extra->>'locallyModifiedAt', '') IS NOT NULL)::int FROM erp_employees WHERE company_id = $1
      UNION ALL SELECT 'payrollSlips', COUNT(*)::int, COUNT(*) FILTER (WHERE NULLIF(extra->>'locallyModifiedAt', '') IS NOT NULL)::int FROM erp_payroll_slips WHERE company_id = $1
      UNION ALL SELECT 'fixedAssets', COUNT(*)::int, COUNT(*) FILTER (WHERE NULLIF(extra->>'locallyModifiedAt', '') IS NOT NULL)::int FROM erp_fixed_assets WHERE company_id = $1
      `,
      [cid]
    );

    const collectionCounts = {};
    const locallyModifiedCounts = {};
    for (const r of countsRes?.rows || []) {
      collectionCounts[r.col] = Number(r.cnt || 0);
      locallyModifiedCounts[r.col] = Number(r.mod_cnt || 0);
    }

    return {
      companyId: meta.company_id,
      companyName: meta.company_name || '',
      revision: safeInt(meta.revision, 1),
      cutoverConfig: meta.cutover_config && typeof meta.cutover_config === 'object' ? meta.cutover_config : {},
      collectionCounts,
      locallyModifiedCounts
    };
  } catch (error) {
    console.warn('[ERP PostgreSQL] Fast ten-stage live-sync summary warning:', error.message);
    return null;
  }
}

function mapPgWarehouseDocRawRow(r) {
  const extra = r?.extra && typeof r.extra === 'object' ? r.extra : {};
  return {
    ...extra,
    id: r.id,
    docNo: r.doc_no || '',
    archiveCode: r.archive_code || '',
    docType: r.doc_type || 'RECEIPT_PRODUCTION',
    dateJalali: r.date_jalali || '',
    timeExact: r.time_exact || '',
    sourceWarehouseId: r.source_warehouse_id || undefined,
    sourceWarehouseName: r.source_warehouse_name || undefined,
    targetWarehouseId: r.target_warehouse_id || undefined,
    targetWarehouseName: r.target_warehouse_name || undefined,
    partyName: r.party_name || undefined,
    partyCode: r.party_code || undefined,
    driverName: r.driver_name || undefined,
    plateNumber: r.plate_number || undefined,
    productionVoucherId: r.production_voucher_id || undefined,
    referenceDocId: r.reference_doc_id || undefined,
    cartonIds: Array.isArray(r.carton_ids) ? r.carton_ids : [],
    cartonsCount: Number(r.cartons_count || 0),
    totalGrossWeightKg: Number(r.total_gross_weight_kg || 0),
    totalNetWeightKg: Number(r.total_net_weight_kg || 0),
    status: r.status || 'COMPLETED',
    receiverUserName: r.receiver_user_name || undefined,
    createdBy: r.created_by || '',
    notes: r.notes || '',
  };
}

function mapPgCartonRawRow(r) {
  const extra = r?.extra && typeof r.extra === 'object' ? r.extra : {};
  return {
    ...extra,
    id: r.id,
    serialNumber: r.serial_number || '',
    referenceCode: r.reference_code || '',
    qrPayload: r.qr_payload || '',
    productId: r.product_id || '',
    productCode: r.product_code || '',
    productName: r.product_name || '',
    yarnCount: r.yarn_count || '',
    colorName: r.color_name || '',
    lotNumber: r.lot_number || '',
    machineCode: r.machine_code || '',
    shift: r.shift || '',
    grade: r.grade || 'A',
    grossWeightKg: Number(r.gross_weight_kg || 0),
    conesCount: Number(r.cones_count || 6),
    coneWeightGrams: Number(r.cone_weight_grams || 110),
    cartonWeightGrams: Number(r.carton_weight_grams || 1450),
    totalTareKg: Number(r.total_tare_kg || 0),
    netWeightKg: Number(r.net_weight_kg || 0),
    unitCostPerKg: Number(r.unit_cost_per_kg || 0),
    totalCostRials: Number(r.total_cost_rials || 0),
    warehouseId: r.warehouse_id || '',
    status: r.status || 'IN_STOCK',
    createdAt: Number(r.created_at_ms || 0),
    createdDateJalali: r.created_date_jalali || '',
    createdTimeExact: r.created_time_exact || '',
    createdBy: r.created_by || '',
    productionLineId: r.production_line_id || undefined,
    productionVoucherNo: r.production_voucher_no || undefined,
    productionArchiveCode: r.production_archive_code || undefined,
    remittanceId: r.remittance_id || undefined,
    sourceSystem: r.source_system || 'DELKAM',
  };
}

function mapPgProductionVoucherRawRow(r) {
  const extra = r?.extra && typeof r.extra === 'object' ? r.extra : {};
  return {
    ...extra,
    id: r.id,
    voucherNo: r.voucher_no || '',
    archiveCode: r.archive_code || '',
    dateJalali: r.date_jalali || '',
    timeExact: r.time_exact || '',
    lineId: r.line_id || '',
    lineName: r.line_name || '',
    itemId: r.item_id || '',
    itemCode: r.item_code || '',
    itemName: r.item_name || '',
    cartonsCount: Number(r.cartons_count || 0),
    totalGrossWeightKg: Number(r.total_gross_weight_kg || 0),
    totalTareKg: Number(r.total_tare_kg || 0),
    totalNetWeightKg: Number(r.total_net_weight_kg || 0),
    operatorName: r.operator_name || '',
    cartonIds: Array.isArray(r.carton_ids) ? r.carton_ids : [],
    status: r.status || 'PENDING_WAREHOUSE_DELIVERY',
    deliveredWarehouseId: r.delivered_warehouse_id || undefined,
    deliveredWarehouseName: r.delivered_warehouse_name || undefined,
    deliveredDocNo: r.delivered_doc_no || undefined,
    notes: r.notes || '',
  };
}

function normalizeHambaftText(val) {
  return String(val || '')
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();
}

export async function getItemKardexDataFromPg(companyId, { itemId = '', itemCode = '', hambaft = '' } = {}) {
  const cid = String(companyId || '').trim();
  const targetItemId = String(itemId || '').trim();
  const targetItemCode = String(itemCode || '').trim();
  const targetHambaft = String(hambaft || '').trim();
  const targetHambaftNorm = normalizeHambaftText(targetHambaft);
  if (!cid || (!targetItemId && !targetItemCode && !targetHambaftNorm)) return null;
  if (!isPostgresConfigured()) return null;
  const ready = await ensureErpPostgresSchemaReady();
  if (!ready) return null;
  const pool = getErpPgPool();
  if (!pool) return null;

  const startMs = Date.now();
  try {
    const revInfo = await getCompanyErpRevisionFromPg(cid);
    const cached = getErpStateCacheMap().get(cid);
    if (
      revInfo &&
      cached &&
      cached.revision === revInfo.revision &&
      cached.lastClearedAt === revInfo.lastClearedAt &&
      cached.fullState
    ) {
      const full = cached.fullState;
      const matchesItem = (idVal, codeVal) => {
        if (!targetItemId && !targetItemCode) return true;
        return Boolean(
          (targetItemId && idVal === targetItemId) ||
            (targetItemCode && String(codeVal || '').trim() === targetItemCode)
        );
      };
      const isBarcodeLike = (val, refVal) => {
        const n = normalizeHambaftText(val);
        if (!n) return true;
        if (/^(SAYAN-LOT|LOT-\d+|FY\d{2,4}-\d+|SN-\d+-\d+|0+|-+)$/i.test(n)) return true;
        if (/^[A-Z]{1,4}\d?-[A-Z0-9]{1,4}-\d{3,}-\d+(?:-\d+(?:\.\d+)?)?$/i.test(n)) return true;
        const r = normalizeHambaftText(refVal);
        if (r && n === r) return true;
        return false;
      };
      const matchesHambaft = (hVal, refVal) => {
        if (!targetHambaftNorm) return true;
        if (isBarcodeLike(hVal, refVal)) return false;
        return normalizeHambaftText(hVal) === targetHambaftNorm;
      };
      const cartons = (full.cartonLabels || []).filter(
        (c) => c && matchesItem(c.productId, c.productCode) && matchesHambaft(c.lotNumber, c.referenceCode)
      );
      const cartonIdSet = new Set(cartons.map((c) => String(c.id)));
      const docs = (full.warehouseDocuments || []).filter((d) => {
        if (!d) return false;
        if (Array.isArray(d.docItems)) {
          for (let i = 0; i < d.docItems.length; i++) {
            const ln = d.docItems[i];
            if (!ln) continue;
            if (matchesItem(ln.itemId, ln.itemCode) && matchesHambaft(ln.hambaft || ln.lotNumber, ln.referenceCode || ln.barcode)) {
              return true;
            }
          }
        }
        if (cartonIdSet.size > 0 && Array.isArray(d.cartonIds)) {
          for (let i = 0; i < d.cartonIds.length; i++) {
            if (cartonIdSet.has(String(d.cartonIds[i]))) return true;
          }
        }
        return false;
      });
      const productionVouchers = (full.productionVouchers || []).filter(
        (v) => v && matchesItem(v.itemId, v.itemCode)
      );
      return {
        companyId: cid,
        revision: revInfo.revision,
        warehouseDocuments: docs,
        cartonLabels: cartons,
        productionVouchers,
        source: 'ram_cache',
      };
    }

    const hasItemFilter = Boolean(targetItemId || targetItemCode);
    const hasHambaftFilter = Boolean(targetHambaftNorm);

    const [docsRes, cartonsRes, prodRes] = await Promise.all([
      pool.query(
        `
        SELECT *
        FROM erp_warehouse_documents d
        WHERE d.company_id = $1
          AND (
            (
              d.extra ? 'docItems'
              AND jsonb_typeof(d.extra->'docItems') = 'array'
              AND EXISTS (
                SELECT 1
                FROM jsonb_array_elements(d.extra->'docItems') elem
                WHERE (
                  NOT $4::boolean
                  OR ($2 <> '' AND elem->>'itemId' = $2)
                  OR ($3 <> '' AND btrim(COALESCE(elem->>'itemCode', '')) = $3)
                )
                AND (
                  NOT $6::boolean
                  OR (
                    (
                      upper(btrim(translate(COALESCE(elem->>'hambaft', ''), '۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩', '01234567890123456789'))) = $5
                      OR upper(btrim(translate(COALESCE(elem->>'lotNumber', ''), '۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩', '01234567890123456789'))) = $5
                    )
                    AND upper(btrim(translate(COALESCE(elem->>'referenceCode', ''), '۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩', '01234567890123456789'))) <> $5
                  )
                )
              )
            )
            OR (
              jsonb_typeof(d.carton_ids) = 'array'
              AND jsonb_array_length(d.carton_ids) > 0
              AND EXISTS (
                SELECT 1
                FROM erp_carton_labels c
                WHERE c.company_id = $1
                  AND (
                    NOT $4::boolean
                    OR ($2 <> '' AND c.product_id = $2)
                    OR ($3 <> '' AND btrim(c.product_code) = $3)
                  )
                  AND (
                    NOT $6::boolean
                    OR (
                      upper(btrim(translate(COALESCE(c.lot_number, ''), '۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩', '01234567890123456789'))) = $5
                      AND upper(btrim(translate(COALESCE(c.reference_code, ''), '۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩', '01234567890123456789'))) <> $5
                    )
                  )
                  AND d.carton_ids ? c.id
              )
            )
          )
        `,
        [cid, targetItemId, targetItemCode, hasItemFilter, targetHambaftNorm, hasHambaftFilter]
      ),
      pool.query(
        `
        SELECT *
        FROM erp_carton_labels
        WHERE company_id = $1
          AND (
            NOT $4::boolean
            OR ($2 <> '' AND product_id = $2)
            OR ($3 <> '' AND btrim(product_code) = $3)
          )
          AND (
            NOT $6::boolean
            OR (
              upper(btrim(translate(COALESCE(lot_number, ''), '۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩', '01234567890123456789'))) = $5
              AND upper(btrim(translate(COALESCE(reference_code, ''), '۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩', '01234567890123456789'))) <> $5
            )
          )
        ORDER BY created_at_ms DESC
        `,
        [cid, targetItemId, targetItemCode, hasItemFilter, targetHambaftNorm, hasHambaftFilter]
      ),
      hasItemFilter
        ? pool.query(
            `
            SELECT *
            FROM erp_production_vouchers
            WHERE company_id = $1
              AND (($2 <> '' AND item_id = $2) OR ($3 <> '' AND btrim(item_code) = $3))
            `,
            [cid, targetItemId, targetItemCode]
          )
        : Promise.resolve({ rows: [] }),
    ]);

    recordSlowDbQuery('getItemKardexDataFromPg', Date.now() - startMs, {
      companyId: cid,
      itemId: targetItemId,
      hambaft: targetHambaftNorm,
      docsCount: docsRes?.rows?.length || 0,
    });

    return {
      companyId: cid,
      revision: revInfo?.revision || 1,
      warehouseDocuments: (docsRes?.rows || []).map(mapPgWarehouseDocRawRow),
      cartonLabels: (cartonsRes?.rows || []).map(mapPgCartonRawRow),
      productionVouchers: (prodRes?.rows || []).map(mapPgProductionVoucherRawRow),
      source: 'postgresql',
    };
  } catch (error) {
    console.warn('[ERP PostgreSQL] getItemKardexDataFromPg warning:', error.message);
    return null;
  }
}

export async function getWarehouseHambaftListFromPg(companyId) {
  const cid = String(companyId || '').trim();
  if (!cid || !isPostgresConfigured()) return null;
  const ready = await ensureErpPostgresSchemaReady();
  if (!ready) return null;
  const pool = getErpPgPool();
  if (!pool) return null;

  const isBarcodeLike = (val, refVal) => {
    const n = normalizeHambaftText(val);
    if (!n) return true;
    if (/^(SAYAN-LOT|LOT-\d+|FY\d{2,4}-\d+|SN-\d+-\d+|0+|-+)$/i.test(n)) return true;
    if (/^[A-Z]{1,4}\d?-[A-Z0-9]{1,4}-\d{3,}-\d+(?:-\d+(?:\.\d+)?)?$/i.test(n)) return true;
    const r = normalizeHambaftText(refVal);
    if (r && n === r) return true;
    return false;
  };

  try {
    const revInfo = await getCompanyErpRevisionFromPg(cid);
    const [compRes, docHambaftRes, cartonLotRes] = await Promise.all([
      pool.query('SELECT cutover_config FROM erp_companies WHERE company_id = $1 LIMIT 1', [cid]),
      pool.query(
        `
        SELECT
          btrim(COALESCE(NULLIF(elem->>'hambaft', ''), NULLIF(elem->>'lotNumber', ''))) AS hambaft,
          COUNT(*)::int AS lines_count,
          COALESCE(SUM(COALESCE((elem->>'cartonsCount')::double precision, 0)), 0)::double precision AS cartons_sum,
          COALESCE(SUM(COALESCE((elem->>'netWeightKg')::double precision, 0)), 0)::double precision AS weight_sum
        FROM erp_warehouse_documents d,
             LATERAL jsonb_array_elements(
               CASE WHEN d.extra ? 'docItems' AND jsonb_typeof(d.extra->'docItems') = 'array'
                    THEN d.extra->'docItems'
                    ELSE '[]'::jsonb
               END
             ) elem
        WHERE d.company_id = $1
          AND d.status <> 'CANCELLED'
          AND btrim(COALESCE(NULLIF(elem->>'hambaft', ''), NULLIF(elem->>'lotNumber', ''))) <> ''
          AND upper(btrim(COALESCE(NULLIF(elem->>'hambaft', ''), NULLIF(elem->>'lotNumber', '')))) <> upper(btrim(COALESCE(elem->>'referenceCode', '')))
          AND upper(btrim(COALESCE(NULLIF(elem->>'hambaft', ''), NULLIF(elem->>'lotNumber', '')))) <> upper(btrim(COALESCE(elem->>'barcode', '')))
        GROUP BY 1
        ORDER BY COUNT(*) DESC
        LIMIT 500
        `,
        [cid]
      ),
      pool.query(
        `
        SELECT
          btrim(lot_number) AS hambaft,
          COUNT(*)::int AS cartons_count,
          COUNT(*) FILTER (WHERE status IN ('IN_STOCK', 'RETURNED') OR status = '')::int AS in_stock_cartons,
          COALESCE(SUM(CASE WHEN status IN ('IN_STOCK', 'RETURNED') OR status = '' THEN net_weight_kg ELSE 0 END), 0)::double precision AS in_stock_kg
        FROM erp_carton_labels
        WHERE company_id = $1
          AND btrim(COALESCE(lot_number, '')) <> ''
          AND upper(btrim(lot_number)) <> upper(btrim(COALESCE(reference_code, '')))
        GROUP BY 1
        ORDER BY COUNT(*) DESC
        LIMIT 500
        `,
        [cid]
      ),
    ]);

    const merged = new Map();
    const registeredLots = Array.isArray(compRes?.rows?.[0]?.cutover_config?._hambaftLots)
      ? compRes.rows[0].cutover_config._hambaftLots
      : [];
    for (const lot of registeredLots) {
      const label = String(lot?.code || '').trim();
      const norm = normalizeHambaftText(label);
      if (!norm) continue;
      merged.set(norm, {
        hambaft: label,
        stage: lot.stage || null,
        title: lot.title || lot.itemName || null,
        registered: true,
        linesCount: 0,
        cartonsCount: 0,
        inStockCartons: 0,
        inStockKg: 0,
      });
    }
    for (const r of docHambaftRes?.rows || []) {
      const label = String(r.hambaft || '').trim();
      if (isBarcodeLike(label, '')) continue;
      const norm = normalizeHambaftText(label);
      if (!norm) continue;
      const prev = merged.get(norm) || { hambaft: label, linesCount: 0, cartonsCount: 0, inStockCartons: 0, inStockKg: 0 };
      prev.linesCount += Number(r.lines_count || 0);
      merged.set(norm, prev);
    }
    for (const r of cartonLotRes?.rows || []) {
      const label = String(r.hambaft || '').trim();
      if (isBarcodeLike(label, '')) continue;
      const norm = normalizeHambaftText(label);
      if (!norm) continue;
      const prev = merged.get(norm) || { hambaft: label, linesCount: 0, cartonsCount: 0, inStockCartons: 0, inStockKg: 0 };
      prev.cartonsCount += Number(r.cartons_count || 0);
      prev.inStockCartons += Number(r.in_stock_cartons || 0);
      prev.inStockKg = Number((prev.inStockKg + Number(r.in_stock_kg || 0)).toFixed(3));
      merged.set(norm, prev);
    }

    const list = Array.from(merged.values()).sort(
      (a, b) =>
        (b.registered ? 1 : 0) - (a.registered ? 1 : 0) ||
        (b.inStockCartons + b.linesCount) - (a.inStockCartons + a.linesCount) ||
        a.hambaft.localeCompare(b.hambaft)
    );

    return {
      companyId: cid,
      revision: revInfo?.revision || 1,
      hambafts: list,
    };
  } catch (error) {
    console.warn('[ERP PostgreSQL] getWarehouseHambaftListFromPg warning:', error.message);
    return null;
  }
}

export async function getWarehouseDocumentDetailFromPg(companyId, docId) {
  const cid = String(companyId || '').trim();
  const did = String(docId || '').trim();
  if (!cid || !did || !isPostgresConfigured()) return null;
  const ready = await ensureErpPostgresSchemaReady();
  if (!ready) return null;
  const pool = getErpPgPool();
  if (!pool) return null;

  try {
    const docRes = await pool.query(
      'SELECT * FROM erp_warehouse_documents WHERE company_id = $1 AND id = $2 LIMIT 1',
      [cid, did]
    );
    const row = docRes?.rows?.[0];
    if (!row) return null;
    const document = mapPgWarehouseDocRawRow(row);
    let cartonLabels = [];
    if (Array.isArray(document.cartonIds) && document.cartonIds.length > 0) {
      const cartonsRes = await pool.query(
        'SELECT * FROM erp_carton_labels WHERE company_id = $1 AND id = ANY($2::text[])',
        [cid, document.cartonIds.map(String)]
      );
      cartonLabels = (cartonsRes?.rows || []).map(mapPgCartonRawRow);
    }
    return { companyId: cid, document, cartonLabels };
  } catch (error) {
    console.warn('[ERP PostgreSQL] getWarehouseDocumentDetailFromPg warning:', error.message);
    return null;
  }
}

export async function closeErpPgPools() {
  try {
    if (globalThis._erpPostgresPool) {
      await globalThis._erpPostgresPool.end();
      globalThis._erpPostgresPool = null;
      globalThis._erpDrizzleDb = null;
    }
  } catch {}
  try {
    if (globalThis._erpPostgresAdminPool) {
      await globalThis._erpPostgresAdminPool.end();
      globalThis._erpPostgresAdminPool = null;
    }
  } catch {}
}


