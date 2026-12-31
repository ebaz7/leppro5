import {
  FileSpreadsheet,
  Landmark,
  ClipboardList,
  ShoppingCart,
  Boxes,
  Calculator,
  Factory,
  Users,
  Cpu,
  Sliders
} from 'lucide-react';

export interface ErpCompanySummary {
  id: string;
  name: string;
  registrationNumber: string;
  nationalId: string;
  economicCode: string;
  address: string;
  phone: string;
  logo?: string;
  activeFiscalYear: string;
  fiscalYears?: string[];
  allowedUserIds: string[];
  createdAt?: number;
  stats?: {
    warehousesCount: number;
    itemsCount: number;
    inStockCartonsCount: number;
    vouchersCount: number;
    pendingRemittancesCount: number;
    treasuryDocsCount: number;
  };
}

export interface ErpProductionLine {
  id: string;
  code: string;
  name: string;
  referencePrefix?: string;
  machineType: string;
  supervisorName: string;
  isActive: boolean;
  notes?: string;
  basisMode?: string;
  basisControl?: string;
  sayanOrigin?: boolean;
  sayanSourceTable?: string;
  sayanHeaderId?: number;
  sayanOpCodes?: string[];
  sayanDocCount?: number;
  sayanProducedKg?: number;
}

export interface ErpCommodityGroup {
  id: string;
  code: string;
  name: string;
  parentId?: string | null;
  isActive?: boolean;
  description?: string;
  levelDepth?: number;
  unitCode?: string;
  unitName?: string;
  sayanOrigin?: boolean;
}

export interface ErpWarehouseGroup {
  id: string;
  code: string;
  name: string;
  parentId?: string | null;
  isActive?: boolean;
  description?: string;
}

export interface ErpWarehouse {
  id: string;
  code: string;
  name: string;
  type: 'RAW_MATERIAL' | 'PACKAGING' | 'FINISHED_YARN' | 'PRODUCTION_FLOOR' | 'WASTE' | 'GENERAL';
  location: string;
  managerName?: string;
  isProductionFloor?: boolean;
  minStockKg?: number;
  warehouseGroupId?: string | null;
  assignedGroupIds?: string[];
  assignedItemIds?: string[];
}

export interface ErpItem {
  id: string;
  code: string;
  name: string;
  category: 'RAW_MATERIAL' | 'PACKAGING' | 'FINISHED_YARN' | 'WASTE';
  groupId?: string;
  groupCode?: string;
  groupName?: string;
  unit: string;
  unitCode?: string;
  warehouseId: string;
  stockQty: number;
  unitCost: number;
  salesPrice: number;
  yarnCount?: string;
  filament?: string;
  ply?: string;
  colorCode?: string;
  colorName?: string;
  grade?: 'A' | 'B' | 'C' | '';
  coneWeightGrams?: number;
  cartonWeightGrams?: number;
  defaultConesPerCarton?: number;
  isActive?: boolean;
  isTareLocked?: boolean;
  isSayanParts?: boolean;
  referenceCode?: string;
  barcode?: string;
  stockByWarehouse?: Record<string, number>;
  sayanOrigin?: boolean;
  sayanStockAuthoritative?: boolean;
  sayanFiscalYear?: number;
  sayanTurnover?: {
    fiscalYear?: number;
    openingQty?: number;
    inflowQty?: number;
    outflowQty?: number;
    stockQty?: number;
    docsCount?: number;
    lastMoveShamsi?: string;
    byWarehouse?: Record<
      string,
      {
        warehouseCode?: string;
        warehouseName?: string;
        openingQty?: number;
        inflowQty?: number;
        outflowQty?: number;
        stockQty?: number;
        docsCount?: number;
        lastMoveShamsi?: string;
      }
    >;
  };
}

export type ErpBomConsumptionBasis = 'PER_KG_NET' | 'PERCENT_OF_NET' | 'PER_CARTON' | 'PER_CONE';

export interface ErpBomComponent {
  id: string;
  itemId?: string;
  itemCode?: string;
  itemName: string;
  category: 'RAW_MATERIAL' | 'PACKAGING' | 'CHEMICAL' | 'AUXILIARY';
  consumptionBasis?: ErpBomConsumptionBasis;
  qtyPerKgOutput: number;
  consumptionPercent?: number;
  unit: string;
  unitCostRials?: number;
  wastePercent?: number;
  totalCostRials?: number;
  notes?: string;
  sayanFormulaExpr?: string;
  sayanSlotName?: string;
  sayanParamRef?: string;
  sayanParamTitle?: string;
  sortOrder?: number;
}

export interface ErpBomSayanParameter {
  pk?: string;
  fpCode: string;
  fpNumber?: number;
  title: string;
  defaultValue?: string;
  expr?: string;
  dataType?: number;
  isOutput?: boolean;
  isVisible?: boolean;
  role?: number;
  isSerial?: boolean;
}

export interface ErpBom {
  id: string;
  code?: string;
  title?: string;
  finishedItemId: string;
  finishedItemCode?: string;
  finishedItemName: string;
  finishedItemIds?: string[];
  finishedItemCodes?: string[];
  finishedItemNames?: string[];
  formulaGroupCode?: string;
  formulaGroupName?: string;
  rootGroupCode?: string;
  rootGroupName?: string;
  groupPath?: string;
  isGroupTemplate?: boolean;
  inheritedFromGroupCode?: string;
  linkedItemGroupPrefix?: string;
  linkedLineCodes?: string[];
  linkedCardTypeCode?: string;
  linkedOpCodes?: string[];
  sayanFormulaCode?: string;
  sayanFormulaQtyExpr?: string;
  sayanFormulaSerialExpr?: string;
  sayanSourceTable?: string;
  sayanDetailTable?: string;
  sayanParameters?: ErpBomSayanParameter[];
  sayanSlots?: Array<{ slotId: string; slotName: string; sortOrder: number }>;
  sayanLineDefaults?: {
    lineCode: string;
    lineName: string;
    serialPrefix?: string;
    netWeightExpr?: string;
    tareDefaults?: {
      bobbinWeightKg?: number | null;
      cartonOrPalletWeightKg?: number | null;
      cartonOrPalletLabel?: string;
      defaultCartonsCount?: number | null;
      sheetWeightKg?: number | null;
      capWeightKg?: number | null;
      shrinkWeightKg?: number | null;
    };
  };
  defaultConesPerCarton?: number;
  cartonWeightGrams?: number;
  coneWeightGrams?: number;
  isTareLocked?: boolean;
  version: string;
  wastePercent: number;
  directLaborPerKg: number;
  factoryOverheadPerKg: number;
  components: ErpBomComponent[];
  totalRawMaterialsCostPerKg?: number;
  totalCostPerKg?: number;
  status?: 'ACTIVE' | 'DRAFT' | 'ARCHIVED';
  updatedAt?: number;
  createdAt?: number;
  createdBy?: string;
  notes?: string;
}

export interface ErpProductionOrder {
  id: string;
  orderNo: string;
  dateJalali: string;
  machineCode: string;
  shift: string;
  supervisorName: string;
  productId: string;
  productName: string;
  lotNumber: string;
  targetQtyKg: number;
  producedQtyKg: number;
  wasteQtyKg: number;
  status: 'IN_PROGRESS' | 'COMPLETED' | 'HALTED';
}

export interface ErpCartonHistoryEvent {
  id: string;
  stage:
    | 'PRODUCTION_WEIGHING'
    | 'PRODUCTION_DELIVERY'
    | 'WAREHOUSE_RECEIPT'
    | 'INTER_WH_TRANSFER'
    | 'INTER_WH_RECEIPT'
    | 'SALES_REMITTANCE'
    | 'SALES_RETURN'
    | 'OPENING_BALANCE'
    | 'STOCK_ADJUSTMENT';
  title: string;
  dateJalali: string;
  timeExact: string;
  actor: string;
  details: string;
  docNo?: string;
  archiveCode?: string;
}

export interface ErpCartonLabel {
  id: string;
  serialNumber: string;
  referenceCode: string; // e.g. PO-01001-24.835
  qrPayload: string;
  productId: string;
  productCode: string;
  productName: string;
  yarnCount: string;
  colorName: string;
  lotNumber: string;
  hambaftId?: string;
  machineCode: string;
  shift: string;
  grade: 'A' | 'B' | 'C';
  grossWeightKg: number;
  conesCount: number;
  coneWeightGrams: number;
  cartonWeightGrams: number;
  totalTareKg: number;
  netWeightKg: number;
  unitCostPerKg: number;
  totalCostRials: number;
  warehouseId: string;
  status: 'IN_STOCK' | 'IN_TRANSIT' | 'REMITTED' | 'SOLD' | 'RETURNED' | 'ADJUSTED_OUT' | 'VOID';
  createdAt: number;
  createdDateJalali: string;
  createdTimeExact?: string;
  createdBy: string;
  productionLineId?: string;
  productionLineName?: string;
  productionVoucherNo?: string;
  productionArchiveCode?: string;
  remittanceId?: string;
  isSalesLocked?: boolean;
  lockedByDocNo?: string;
  lockedAt?: number;
  inTransitDocId?: string;
  openingDocId?: string;
  isOpeningLot?: boolean;
  sourceSystem?: 'DELKAM' | 'SAYAN';
  barcodeType?: ErpBarcodeType;
  history?: ErpCartonHistoryEvent[];
  /**
   * Delkam-only extra fields (e.g. custom fields added after initial testing).
   * STRICTLY ISOLATED: never transmitted or written to Sayan SQL Server.
   */
  delkamExtras?: Record<string, any>;
}

export interface ErpProductionConsumedLine {
  itemId: string;
  itemCode: string;
  itemName: string;
  unit: string;
  consumptionBasis: ErpBomConsumptionBasis;
  consumedQty: number;
  waccUnitCostRials: number;
  totalCostRials: number;
}

export interface ErpSayanProductionLinkedDocLine {
  itemCode: string;
  itemName: string;
  unit: string;
  qty: number;
  unitCostRials?: number;
  totalCostRials?: number;
  barcode?: string;
}

export interface ErpSayanProductionLinkedDoc {
  headerId?: number;
  fiscalYear?: number;
  archiveCode: string;
  docNo: string;
  subCode?: string;
  opCode: string;
  opTitle: string;
  opKind?: string;
  warehouseCode?: string;
  warehouseName?: string;
  dateJalali: string;
  timeExact: string;
  referenceText?: string;
  notes?: string;
  totalQty: number;
  amountRials?: number;
  lines: ErpSayanProductionLinkedDocLine[];
}

export interface ErpProductionVoucher {
  id: string;
  voucherNo: string;
  archiveCode: string;
  dateJalali: string;
  timeExact: string;
  lineId: string;
  lineName: string;
  itemId: string;
  itemCode: string;
  itemName: string;
  cartonsCount: number;
  totalGrossWeightKg: number;
  totalTareKg: number;
  totalNetWeightKg: number;
  operatorName: string;
  cartonIds: string[];
  status: 'IN_PRODUCTION_WAREHOUSE' | 'PENDING_WAREHOUSE_DELIVERY' | 'PENDING_RECEIPT' | 'DELIVERED_TO_WAREHOUSE';
  productionWarehouseId?: string;
  deliveryDocId?: string;
  deliveryDocNo?: string;
  deliveredWarehouseId?: string;
  deliveredWarehouseName?: string;
  deliveredDocNo?: string;
  bomId?: string;
  bomCode?: string;
  bomTitle?: string;
  consumptionDocId?: string;
  consumptionDocNo?: string;
  consumedMaterials?: ErpProductionConsumedLine[];
  rawMaterialsCostRials?: number;
  directLaborCostRials?: number;
  factoryOverheadCostRials?: number;
  unitCostPerKgRials?: number;
  totalProductionCostRials?: number;
  hambaftId?: string;
  hambaftCode?: string;
  notes?: string;
  // Sayan Production Conversion & Live Sync Metadata
  sayanSource?: boolean;
  sayanFiscalYear?: number;
  sayanHeaderId?: number;
  sayanProductionCardNo?: string;
  sayanSubCode?: string;
  sayanOpCode?: string;
  sayanOpTitle?: string;
  sayanDocCategory?:
    | 'UNIFIED_CARD'
    | 'DELIVERY'
    | 'WASTE'
    | 'MATERIAL_REQUEST'
    | 'STANDALONE_OUTPUT'
    | 'STANDALONE_CONSUMPTION';
  warehouseCode?: string;
  warehouseName?: string;
  referenceText?: string;
  outputLines?: Array<{
    itemId?: string;
    itemCode: string;
    itemName: string;
    unit: string;
    qty: number;
    grossWeightKg?: number;
    cartonsCount?: number;
    unitCostRials?: number;
    totalCostRials?: number;
    barcode?: string;
  }>;
  wasteLines?: Array<{
    itemId?: string;
    itemCode: string;
    itemName: string;
    unit: string;
    qty: number;
  }>;
  totalConsumedKg?: number;
  wasteQtyKg?: number;
  yieldPercent?: number;
  sayanLinkedDocs?: ErpSayanProductionLinkedDoc[];
  /** Direct Delkam -> Sayan write sync tracking (separate from Sayan-origin imported docs) */
  sayanSyncStatus?:
    | 'NOT_SYNCED'
    | 'DRY_RUN_READY'
    | 'PENDING_SCHEMA_MAPPING'
    | 'PENDING_RETRY'
    | 'SYNCED'
    | 'ERROR';
  sayanSyncMode?: 'DRY_RUN' | 'PRODUCTION_DOCS_ONLY' | 'FULL_SYNC';
  sayanPerformanceNo?: string;
  sayanCardNo?: string;
  sayanCardArchiveCode?: string;
  sayanOutputDocNo?: string;
  sayanOutputArchiveCode?: string;
  sayanConsumptionDocNo?: string;
  sayanConsumptionArchiveCode?: string;
  sayanSyncedAt?: string;
  sayanSyncError?: string;
  /**
   * Delkam-only extra fields (e.g. custom fields added after initial testing).
   * STRICTLY ISOLATED: never transmitted or written to Sayan SQL Server.
   */
  delkamExtras?: Record<string, any>;
}

export type ErpWarehouseDocType =
  | 'OPENING_BALANCE'
  | 'PRODUCTION_DELIVERY'
  | 'RECEIPT_PRODUCTION'
  | 'RECEIPT_PURCHASE'
  | 'ISSUE_PRODUCTION'
  | 'SALES_REMITTANCE'
  | 'INTER_WH_TRANSFER'
  | 'INTER_WH_RECEIPT'
  | 'SALES_RETURN'
  | 'STOCK_ADJUSTMENT_IN'
  | 'STOCK_ADJUSTMENT_OUT';

export interface ErpWarehouseDocItemLine {
  id: string;
  itemId: string;
  itemCode: string;
  itemName: string;
  grade: 'A' | 'B' | 'C';
  unit?: string;
  unitFactor?: number;
  cartonsCount: number;
  grossWeightKg: number;
  netWeightKg: number;
  unitCostRials?: number;
  totalCostRials?: number;
  referenceCode?: string;
  barcode?: string;
  hambaft?: string;
  hambaftId?: string;
  notes?: string;
}

export type ErpHambaftStage =
  | 'CHIPS'
  | 'POY'
  | 'POLYESTER'
  | 'ELASTIC_SPANDEX'
  | 'CUSTOM';

export interface ErpHambaftStageMeta {
  id: ErpHambaftStage;
  order: number;
  label: string;
  shortLabel: string;
  codePrefix: string;
  nextStage?: ErpHambaftStage;
  description: string;
}

export const ERP_HAMBAFT_STAGE_META: ErpHambaftStageMeta[] = [
  {
    id: 'CHIPS',
    order: 1,
    label: 'مواد اولیه (چیپس / گرانول)',
    shortLabel: 'چیپس',
    codePrefix: 'HB-CH',
    nextStage: 'POY',
    description: 'نقطه شروع زنجیره رهگیری — پارت مواد اولیه چیپس یا گرانول ورودی به خط ذوب‌ریسی'
  },
  {
    id: 'POY',
    order: 2,
    label: 'تولید نخ POY',
    shortLabel: 'POY',
    codePrefix: 'HB-POY',
    nextStage: 'POLYESTER',
    description: 'نخ نیمه‌آرایش‌یافته تولید شده از همبافت چیپس (مرحله دوم زنجیره)'
  },
  {
    id: 'POLYESTER',
    order: 3,
    label: 'نخ پلی‌استر (DTY / FDY / تکسچره)',
    shortLabel: 'پلی‌استر',
    codePrefix: 'HB-PLY',
    nextStage: 'ELASTIC_SPANDEX',
    description: 'نخ پلی‌استر تولید شده از همبافت POY (مرحله سوم زنجیره)'
  },
  {
    id: 'ELASTIC_SPANDEX',
    order: 4,
    label: 'کش / اسپاندکس / نخ کاور شده',
    shortLabel: 'کش / اسپاندکس',
    codePrefix: 'HB-SPX',
    description: 'محصول نهایی کش یا اسپاندکس تولید شده از همبافت پلی‌استر (مرحله چهارم زنجیره)'
  },
  {
    id: 'CUSTOM',
    order: 5,
    label: 'مرحله تولیدی سفارشی',
    shortLabel: 'سفارشی',
    codePrefix: 'HB-CST',
    description: 'سایر مراحل تولیدی (تابندگی، رنگرزی، لاکرا، ساپورت و...)'
  }
];

export interface ErpHambaftLot {
  id: string;
  code: string;
  title?: string;
  stage: ErpHambaftStage;
  customStageName?: string;
  /** Parent Hambaft IDs from previous production stage(s), e.g., POY -> [ChipsId], Polyester -> [PoyId], Spandex -> [PolyesterId] */
  parentHambaftIds: string[];
  /** Optional linked raw/output ERP item */
  itemId?: string;
  itemCode?: string;
  itemName?: string;
  /** Optional production line */
  lineId?: string;
  lineName?: string;
  /** Default/target grade for this Hambaft */
  grade?: 'A' | 'B' | 'C';
  /** Supplier / raw material lot reference for stage 1 (Chips) */
  supplierName?: string;
  rawBatchRef?: string;
  plannedWeightKg?: number;
  startDateJalali: string;
  endDateJalali?: string;
  status: 'ACTIVE' | 'COMPLETED' | 'HOLD';
  notes?: string;
  createdBy?: string;
  createdAt: number;
  updatedAt?: number;
}

export interface ErpWarehouseDocument {
  id: string;
  docNo: string;
  archiveCode: string;
  docType: ErpWarehouseDocType;
  dateJalali: string;
  timeExact: string;
  createdAtMs?: number;
  sourceWarehouseId?: string;
  sourceWarehouseName?: string;
  targetWarehouseId?: string;
  targetWarehouseName?: string;
  partyName?: string;
  partyCode?: string;
  driverName?: string;
  plateNumber?: string;
  productionVoucherId?: string;
  referenceDocId?: string;
  cartonIds: string[];
  docItems?: ErpWarehouseDocItemLine[];
  cartonsCount: number;
  totalGrossWeightKg: number;
  totalNetWeightKg: number;
  unitCostRials?: number;
  totalCostRials?: number;
  accountingVoucherNo?: number;
  adjustmentReason?: string;
  status: 'COMPLETED' | 'PENDING_RECEIPT' | 'CANCELLED';
  receiverUserName?: string;
  createdBy: string;
  notes?: string;
  // Sayan Warehouse Archive & Fiscal Year Isolation Metadata
  sayanOrigin?: boolean;
  sayanHeaderId?: number;
  sayanFiscalYear?: number;
  fiscalYearShamsi?: string;
  sayanSubSystem?: number;
  sayanOpCode?: string;
  sayanOpTitle?: string;
  sayanDirection?: number;
  periodType?: string;
  approvalStatus?: string;
  sendStatus?: string;
  subCode?: string;
  referenceText?: string;
}

export interface ErpWarehouseDoc {
  id: string;
  docNo: string;
  docType: 'RECEIPT_PURCHASE' | 'RECEIPT_PRODUCTION' | 'ISSUE_PRODUCTION' | 'ISSUE_SALES' | 'STOCKTAKING_ADJUST' | 'TRANSFER';
  dateJalali: string;
  warehouseId: string;
  warehouseName: string;
  counterpartyName: string;
  status: 'DRAFT' | 'CARTABLE' | 'FINALIZED';
  items: {
    itemId: string;
    itemCode: string;
    itemName: string;
    qty: number;
    unit: string;
    unitCost: number;
    totalCost: number;
  }[];
  notes?: string;
}

export interface ErpSalesOrder {
  id: string;
  orderNo: string;
  orderType: 'SALES_ORDER' | 'PURCHASE_ORDER';
  dateJalali: string;
  partyName: string;
  partyCode: string;
  deliveryDueDate: string;
  status: 'PENDING_CARTABLE' | 'APPROVED_FOR_WAREHOUSE' | 'CONVERTED_TO_INVOICE' | 'CANCELLED';
  items: {
    itemId: string;
    itemName: string;
    qtyKg: number;
    estimatedUnitPrice: number;
  }[];
  notes?: string;
}

export interface ErpRemittanceItem {
  productId: string;
  productName: string;
  cartonIds: string[];
  cartonsCount: number;
  grossWeightKg: number;
  netWeightKg: number;
  unitCostPerKg: number;
  unitPrice: number;
}

export interface ErpRemittance {
  id: string;
  remittanceNo: string;
  dateJalali: string;
  customerName: string;
  customerCode: string;
  driverName: string;
  plateNumber: string;
  destinationAddress?: string;
  status: 'FACTORY_EXIT_NO_PRICE' | 'PENDING_INVOICE' | 'INVOICED' | 'CANCELLED';
  items: ErpRemittanceItem[];
  notes: string;
  createdAt: number;
  createdBy: string;
  invoiceId?: string;
  exitPermitId?: string;
  exitPermitNumber?: number;
}

export interface ErpTradeDoc {
  id: string;
  docNo: string;
  docType: 'PURCHASE' | 'PURCHASE_RETURN' | 'SALES' | 'SALES_RETURN';
  dateJalali: string;
  partyName: string;
  partyCode: string;
  warehouseId: string;
  remittanceId?: string;
  items: {
    itemId: string;
    itemName: string;
    qty: number;
    unit: string;
    unitPrice: number;
    totalPrice: number;
    costPrice?: number;
  }[];
  discountAmount: number;
  taxAmount: number;
  netTotalAmount: number;
  voucherId?: string;
  notes: string;
  createdAt: number;
  createdBy: string;
}

export type ErpPartyTag =
  | 'SUPPLIER'
  | 'CUSTOMER'
  | 'PERSONNEL'
  | 'SHAREHOLDER'
  | 'OTHER'
  | 'ALL'
  | '11_CUSTOMER'
  | '12_SUPPLIER'
  | '13_SHAREHOLDER'
  | '14_CONTRACTOR'
  | '15_PERSONNEL'
  | '16_COST_CENTER';

export interface ErpParty {
  id: string;
  code: string;
  name: string;
  type: 'CUSTOMER' | 'SUPPLIER' | 'PERSONNEL' | 'COST_CENTER' | 'BANK' | 'PROJECT' | 'PRODUCT' | 'GROUP' | 'OTHER';
  nationalId: string;
  phone: string;
  city: string;
  creditLimitRials: number;
  parentId?: string | null;
  parentCode?: string;
  levelDepth?: number;
  isGroup?: boolean;
  isActive?: boolean;
  isBlacklisted?: boolean;
  description?: string;
  // Extended Master Business Partner Fields (SAP BP + Sayan/Rahkaran/Holoo Standards)
  entityType?: 'NATURAL' | 'LEGAL';
  personKind?: 'NATURAL' | 'LEGAL';
  roleTags?: ErpPartyTag[];
  tags?: ErpPartyTag[];
  firstName?: string;
  lastName?: string;
  companyTitle?: string;
  titlePrefix?: string;
  gender?: 'MALE' | 'FEMALE' | '';
  fatherName?: string;
  birthCertNo?: string;
  birthDateJalali?: string;
  nationality?: string;
  economicCode?: string;
  registrationNumber?: string;
  registrationNo?: string;
  mobile?: string;
  fax?: string;
  email?: string;
  website?: string;
  province?: string;
  address?: string;
  address2?: string;
  postalCode?: string;
  bankName?: string;
  bankBranch?: string;
  bankAccountNo?: string;
  bankCardNo?: string;
  cardNo?: string;
  bankSheba?: string;
  shebaNo?: string;
  defaultMoeinCode?: string;
  paymentTermDays?: number;
  openingBalanceRials?: number;
  openingBalanceType?: 'DEBIT' | 'CREDIT';
  openingBalanceNature?: 'DEBIT' | 'CREDIT' | 'NONE';
  tafziliCode?: string;
  tafziliAccountId?: string;
  taxSubject?: boolean;
  sayanAccountCode?: string;
  createdAt?: number;
  updatedAt?: number;
  createdBy?: string;
}

export interface ErpBankAccount {
  id: string;
  code: string;
  bankName: string;
  branchName: string;
  accountNo: string;
  shebaNo: string;
  accountType: 'JARI' | 'KOTAH_MODAT' | 'BOLAND_MODAT' | 'GHARZ' | 'ARZI' | 'CASHBOX' | 'PETTY_CASH';
  balanceRials: number;
  tafziliCode: string;
  // Extended House Bank / Cashbox / Petty Cash Fields
  title?: string;
  branchCode?: string;
  currency?: 'IRR' | 'USD' | 'EUR' | 'AED' | 'CNY';
  cardNo?: string;
  posTerminalId?: string;
  accountHolderName?: string;
  moeinCode?: string;
  moeinAccountCode?: string;
  moeinTitle?: string;
  tafziliAccountId?: string;
  openingBalanceRials?: number;
  signatories?: string;
  custodianName?: string;
  pettyCashCeilingRials?: number;
  phone?: string;
  address?: string;
  isDefault?: boolean;
  isDefaultPaymentBank?: boolean;
  isActive?: boolean;
  description?: string;
  notes?: string;
  createdAt?: number;
  updatedAt?: number;
}

export interface ErpChequeBook {
  id: string;
  bankAccountId: string;
  bankName: string;
  series: string;
  fromSerial: string;
  toSerial: string;
  leavesCount: number;
  usedLeaves: number;
  status: 'ACTIVE' | 'EXHAUSTED';
}

export interface ErpTreasuryDoc {
  id: string;
  docNo: string;
  docType: 'RECEIPT_CHEQUE' | 'RECEIPT_CASH' | 'PAYMENT_CHEQUE' | 'PAYMENT_WIRE';
  dateJalali: string;
  partyName: string;
  partyCode: string;
  bankName: string;
  sayadiId?: string;
  chequeSerial?: string;
  dueDateJalali?: string;
  amountRials: number;
  chequeStatus?: 'IN_VAULT' | 'IN_BANK_COLLECTION' | 'CLEARED' | 'BOUNCED' | 'ENDORSED' | 'ISSUED';
  voucherNo?: number;
  description: string;
}

export interface ErpEmployee {
  id: string;
  personnelCode: string;
  fullName: string;
  nationalId: string;
  department: string;
  jobTitle: string;
  baseSalaryRials: number;
  housingAllowanceRials: number;
  childAllowanceRials: number;
  bankSheba: string;
}

export interface ErpPayrollSlip {
  id: string;
  yearMonth: string;
  employeeId: string;
  employeeName: string;
  personnelCode: string;
  workedDays: number;
  overtimeHours: number;
  grossPayRials: number;
  insuranceEmployeeRials: number;
  insuranceEmployerRials: number;
  taxRials: number;
  netPayableRials: number;
  voucherNo?: number;
}

export interface ErpFixedAsset {
  id: string;
  assetCode: string;
  title: string;
  category: 'MACHINERY' | 'BUILDING' | 'VEHICLE' | 'EQUIPMENT';
  purchaseDateJalali: string;
  costRials: number;
  salvageValueRials: number;
  depreciationMethod: 'STRAIGHT_LINE' | 'DECLINING_BALANCE';
  annualRatePercent: number;
  accumulatedDepRials: number;
  bookValueRials: number;
  location: string;
}

export type ErpAccountLevel = 'GROUP' | 'KOL' | 'MOEIN' | 'TAFZILI' | 'SUB_TAFZILI';

export type ErpAccountCategory =
  | 'ASSET'
  | 'LIABILITY'
  | 'EQUITY'
  | 'REVENUE'
  | 'COGS'
  | 'EXPENSE'
  | 'DISCIPLINARY';

export interface ErpAccount {
  id: string;
  code: string;
  title: string;
  level: ErpAccountLevel;
  parentCode?: string;
  parentId?: string | null;
  layerDepth?: number;
  layerTitle?: string;
  category?: ErpAccountCategory;
  nature: 'DEBIT' | 'CREDIT' | 'BOTH';
  acceptsVoucher?: boolean;
  tafsilRequired?: boolean;
  isActive?: boolean;
  description?: string;
  systemRole?: string;
}

export interface ErpAccountLayerConfig {
  depth: number;
  title: string;
  codeLength: number;
  isTafsilLayer?: boolean;
  description?: string;
}

export interface ErpSupportingDoc {
  id: string;
  docNo: string;
  title: string;
  docType: 'INVOICE' | 'BANK_RECEIPT' | 'CONTRACT' | 'WAYBILL' | 'PAYSLIP' | 'TAX_BILL' | 'OTHER';
  dateJalali: string;
  amountRials: number;
  partyName?: string;
  linkedVoucherId?: string;
  linkedVoucherNo?: number;
  referenceNo?: string;
  notes?: string;
  createdBy?: string;
  createdAt: number;
}

export interface ErpAccountingSettings {
  chartOfAccountsCustomized?: boolean;
  layers?: ErpAccountLayerConfig[];
  allowEditFinalizedVoucher?: boolean;
  lockedFiscalYears?: string[];
  autoVoucherEnabled?: {
    sales: boolean;
    purchase: boolean;
    warehouse: boolean;
    production: boolean;
    treasury: boolean;
    payroll: boolean;
  };
  defaultAccounts?: {
    cashBank: string;
    receivable: string;
    payable: string;
    inventoryRaw: string;
    inventoryFinished: string;
    wipProduction: string;
    salesRevenue: string;
    salesReturn: string;
    cogs: string;
    directMaterial: string;
    directLabor: string;
    factoryOverhead: string;
    adminExpense: string;
    vatReceivable: string;
    vatPayable: string;
    incomeSummary: string;
    retainedEarnings: string;
    openingClosing: string;
  };
  supportingDocs?: ErpSupportingDoc[];
}

export interface ErpVoucherLine {
  id: string;
  accountId?: string;
  accountCode: string;
  accountTitle: string;
  kolCode?: string;
  moeinCode?: string;
  tafziliCode?: string;
  tafziliName: string;
  tafziliPath?: string[];
  costCenterName?: string;
  referenceCode?: string;
  trackingNo?: string;
  trackingDate?: string;
  debit: number;
  credit: number;
  description: string;
}

export type ErpVoucherType =
  | 'GENERAL'
  | 'PRODUCTION'
  | 'WAREHOUSE'
  | 'PURCHASE'
  | 'SALES'
  | 'RETURN'
  | 'TREASURY'
  | 'PAYROLL'
  | 'OPENING_CUTOVER'
  | 'CLOSING'
  | 'ADJUSTMENT'
  | 'AUTO_FINANCIAL';

export interface ErpVoucher {
  id: string;
  voucherNo: number;
  archiveCode?: string;
  subCode?: string;
  dateJalali: string;
  timeExact?: string;
  fiscalYear?: string;
  type: ErpVoucherType;
  status: 'DRAFT' | 'TEMPORARY' | 'FINALIZED';
  description: string;
  referenceId?: string;
  sourceModule?: string;
  sourceModuleLabel?: string;
  sayanVoucherTypeCode?: string;
  sayanVoucherTypeLabel?: string;
  sayanApprovalLabel?: string;
  sayanFiscalYear?: string;
  sayanHeaderId?: number;
  sayanSource?: boolean;
  autoGenerated?: boolean;
  supportingDocRef?: string;
  createdBy: string;
  createdAt: number;
  updatedAt?: number;
  updatedBy?: string;
  lines: ErpVoucherLine[];
}

export interface ErpCutoverConfig {
  stage1FactoryWarehouseActive: boolean;
  stage2TehranPricingInvoiceActive: boolean;
  stage3PaymentOrdersAutoVoucherActive: boolean;
  lastSayanBarcodeSyncAt: number | null;
  lastSayanBarcodeSyncCount: number;
  lastTrialBalanceCutoffDate: string;
  lastTrialBalanceImportAt: number | null;
  defaultPaymentBankAccountCode: string;
  defaultReceivableAccountCode: string;
  defaultPayableAccountCode: string;
  chartOfAccountsCustomized?: boolean;
  accountingSettings?: ErpAccountingSettings;
  lastSayanWarehouseStockSyncAt?: string | null;
  lastSayanWarehouseStockFy?: number | null;
  lastSayanWarehouseStockFyShamsi?: string | null;
  lastSayanWarehouseStockCount?: number;
  sayanWarehouseLiveSync?: {
    enabled?: boolean;
    companyId?: string | null;
    fiscalYear?: number | null;
    fiscalYearShamsi?: string | null;
    intervalSeconds?: number;
    lastHeaderId?: number;
    lastSyncAt?: string | null;
    warehousesSynced?: number;
    commodityGroupsSynced?: number;
    itemsSynced?: number;
    docsConverted?: number;
  };
  sayanProductionLiveSync?: {
    enabled?: boolean;
    companyId?: string | null;
    fiscalYear?: number | 'ALL' | null;
    fiscalYearShamsi?: string | null;
    intervalSeconds?: number;
    lastHeaderId?: number;
    lastSyncAt?: string | null;
    totalRawDocsConverted?: number;
    totalUnifiedVouchers?: number;
    totalDailyOrders?: number;
    totalProductionLines?: number;
    totalBoms?: number;
    discoveredOpCodes?: string[];
  };
  sayanAccountingLiveSync?: {
    enabled?: boolean;
    companyId?: string | null;
    fiscalYear?: number | 'ALL' | null;
    fiscalYearShamsi?: string | null;
    intervalSeconds?: number;
    lastHeaderId?: number;
    lastLineId?: number;
    lastSyncAt?: string | null;
    lastFreshResetAt?: string | null;
    totalVouchers?: number;
    totalVoucherLines?: number;
    totalAccounts?: number;
    kolAccountsCount?: number;
    moeinAccountsCount?: number;
    voucherTypeCounts?: Record<string, number>;
    sourceModuleCounts?: Record<string, number>;
  };
  rawEmptyReset?: boolean;
  sayanStagedMigration?: {
    resetAt?: number;
    selectedWarehouseCodes?: string[];
    schemaBlueprint?: SayanSchemaBlueprint | null;
    mappingProfiles?: Record<string, SayanStageMappingProfile>;
    questionAnswers?: Record<string, string>;
    stages?: Record<
      string,
      {
        status: 'confirmed' | 'pending';
        confirmedAt?: number;
        confirmedBy?: string;
        counts?: Record<string, any>;
      }
    >;
  };
}

export interface SayanSchemaColumnInfo {
  name: string;
  dataType: string;
  maxLength?: number;
  isNullable?: boolean;
  isIdentity?: boolean;
  sampleValues?: string[];
}

export interface SayanSchemaForeignKeyInfo {
  fkName: string;
  parentTable: string;
  parentColumn: string;
  refTable: string;
  refColumn: string;
}

export interface SayanSchemaTableInfo {
  schemaName: string;
  tableName: string;
  domain: string;
  domainTitle: string;
  rowCount: number;
  columnCount: number;
  columns: SayanSchemaColumnInfo[];
  sampleRows?: Record<string, any>[];
  delkamTargets?: string[];
  notes?: string;
}

export interface SayanFieldMappingRule {
  id: string;
  enabled: boolean;
  sayanTable: string;
  sayanColumn: string;
  sayanSample?: string;
  delkamCollection: string;
  delkamField: string;
  delkamLabel: string;
  transformRule:
    | 'direct'
    | 'jalali_date'
    | 'number_en'
    | 'lookup_group'
    | 'lookup_warehouse'
    | 'serial_tag'
    | 'debit_credit_balance'
    | 'custom_note';
  confidence: 'high' | 'medium' | 'low';
  notes?: string;
}

export interface SayanStageMappingProfile {
  stageId: string;
  updatedAt?: number;
  updatedBy?: string;
  sourceTableOverride?: string;
  activeFyOnly?: boolean;
  notes?: string;
  fieldMappings: SayanFieldMappingRule[];
}

export interface SayanDiscoveryQuestion {
  id: string;
  stageId: string;
  severity: 'info' | 'warning';
  question: string;
  suggestedAnswer: string;
  options: { value: string; label: string }[];
}

export interface SayanSchemaBlueprint {
  scannedAt: number;
  scannedBy?: string;
  fiscalYearCode: number;
  fiscalYearShamsi: string;
  totalTables: number;
  nonEmptyTables: number;
  totalRows: number;
  foreignKeysCount: number;
  tables: SayanSchemaTableInfo[];
  foreignKeys: SayanSchemaForeignKeyInfo[];
  domainSummary: Record<
    string,
    {
      domain: string;
      title: string;
      tablesCount: number;
      nonEmptyCount: number;
      totalRows: number;
      delkamTargets: string[];
    }
  >;
  delkamArchitectureSummary: {
    collection: string;
    label: string;
    sectionKey: string;
    stageId: string;
    provenanceKey: string;
  }[];
  questionsForUser: SayanDiscoveryQuestion[];
  defaultMappingProfiles: Record<string, SayanStageMappingProfile>;
}

export type ErpBarcodeType = 'LINEAR_1D' | 'QR_2D' | 'BOTH';
export type ErpBarcodeValueSource = 'referenceCode' | 'serialNumber' | 'productCode';

export interface ErpLabelTemplateFields {
  showCompanyName: boolean;
  showHeaderSubtitle: boolean;
  showProductName: boolean;
  showProductCode: boolean;
  showYarnCount: boolean;
  showColorName: boolean;
  showMachineLine: boolean;
  showShift: boolean;
  showLotNumber: boolean;
  showConesCount: boolean;
  showGrade: boolean;
  showGrossWeight: boolean;
  showTareWeight: boolean;
  showNetWeight: boolean;
  showReferenceCode: boolean;
  showSerialNumber: boolean;
  showDate: boolean;
  showTime: boolean;
  showOperator: boolean;
  showFooterNote: boolean;
}

export interface ErpLabelTemplateConfig {
  barcodeType: ErpBarcodeType;
  barcodeValueSource: ErpBarcodeValueSource;
  showBarcodeHumanText: boolean;
  linearBarcodeHeightPx: number;
  labelWidthMm: number;
  labelHeightMm: number;
  fontSizeScale: 'SMALL' | 'MEDIUM' | 'LARGE';
  borderStyle: 'SOLID' | 'DOUBLE' | 'NONE';
  headerTitle: string;
  headerSubtitle: string;
  footerNote: string;
  fields: ErpLabelTemplateFields;
}

export type ErpScaleConnectionMode = 'WEB_SERIAL' | 'LAN_BRIDGE' | 'MANUAL';

export interface ErpScaleConnectionConfig {
  mode: ErpScaleConnectionMode;
  baudRate: number;
  dataBits: 7 | 8;
  stopBits: 1 | 2;
  parity: 'none' | 'even' | 'odd';
  bridgeUrl?: string;
  useSayanSerialFormat?: boolean;
}

export interface ErpScaleConfig {
  lockTareWeightsGlobally: boolean;
  lockConesCountGlobally?: boolean;
  connection?: ErpScaleConnectionConfig;
}

export type ErpSayanProductionSyncMode = 'DRY_RUN' | 'PRODUCTION_DOCS_ONLY' | 'FULL_SYNC';

export interface ErpSayanProductionWriteConfig {
  mode: ErpSayanProductionSyncMode;
  autoSyncOnFinalize: boolean;
  fiscalYear: number | null;
  defaultWarehouseCode: string;
  defaultSubSystem: number | null;
  defaultOwnerGuid: string;
  serialPrefix: string;
  lineMappings: Record<
    string,
    {
      sayanLineCode: string;
      outputOpCode: string;
      consumptionOpCode: string;
      warehouseCode: string;
      prefix: string;
    }
  >;
  indTablesMapping: {
    verified: boolean;
    performanceHeaderTable: string;
    performanceDetailTable: string;
    cardHeaderTable: string;
    cardDetailTable: string;
    columns: Record<string, any>;
    verifiedAt: string | null;
    verifiedBy: string;
  };
  updatedAt?: string | null;
  updatedBy?: string;
}

export const DEFAULT_LABEL_TEMPLATE_CONFIG: ErpLabelTemplateConfig = {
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
    showFooterNote: false
  }
};

export interface IndustrialErpState {
  companyId?: string;
  companyName?: string;
  activeFiscalYear?: string;
  fiscalYears?: string[];
  productionLines?: ErpProductionLine[];
  hambaftLots?: ErpHambaftLot[];
  commodityGroups?: ErpCommodityGroup[];
  warehouseGroups?: ErpWarehouseGroup[];
  productionVouchers?: ErpProductionVoucher[];
  warehouseDocuments?: ErpWarehouseDocument[];
  warehouses: ErpWarehouse[];
  items: ErpItem[];
  boms: ErpBom[];
  productionOrders: ErpProductionOrder[];
  cartonLabels: ErpCartonLabel[];
  warehouseDocs: ErpWarehouseDoc[];
  salesOrders: ErpSalesOrder[];
  remittances: ErpRemittance[];
  tradeDocs: ErpTradeDoc[];
  parties: ErpParty[];
  bankAccounts: ErpBankAccount[];
  chequeBooks: ErpChequeBook[];
  treasuryDocs: ErpTreasuryDoc[];
  employees: ErpEmployee[];
  payrollSlips: ErpPayrollSlip[];
  fixedAssets: ErpFixedAsset[];
  chartOfAccounts: ErpAccount[];
  vouchers: ErpVoucher[];
  nextVoucherNo: number;
  nextSerialCounter: number;
  cutoverConfig?: ErpCutoverConfig;
  labelTemplateConfig?: ErpLabelTemplateConfig;
  scaleConfig?: ErpScaleConfig;
  _revision?: number;
  _deletedIds?: Record<string, string[]>;
}

export type ErpMainCategoryId =
  | 'FINANCE'
  | 'TREASURY'
  | 'ORDERS'
  | 'COMMERCE'
  | 'WAREHOUSE'
  | 'WAREHOUSE_ACC'
  | 'PRODUCTION'
  | 'PAYROLL'
  | 'ASSETS'
  | 'MASTER';

export type ErpSubViewId =
  | 'fin_chart'
  | 'fin_tafsili'
  | 'fin_layers'
  | 'fin_voucher_new'
  | 'fin_supporting_docs'
  | 'fin_voucher_list'
  | 'fin_ledger_review'
  | 'fin_trial_balance'
  | 'fin_financial_statements'
  | 'fin_year_end'
  | 'fin_settings'
  | 'trs_banks'
  | 'trs_chequebooks'
  | 'trs_doc_new'
  | 'trs_cheque_ops'
  | 'trs_archive'
  | 'ord_new'
  | 'ord_cartable'
  | 'com_tehran_pricing'
  | 'com_sales'
  | 'com_purchases'
  | 'com_returns'
  | 'wh_warehouses'
  | 'wh_opening_balance'
  | 'wh_production_delivery'
  | 'wh_receipt_production'
  | 'wh_sales_remittance'
  | 'wh_inter_remittance'
  | 'wh_inter_receipt'
  | 'wh_sales_return'
  | 'wh_stock_adjustment'
  | 'wh_archive'
  | 'wh_stock_report'
  | 'wh_kardex'
  | 'wh_tracking'
  | 'wh_items'
  | 'wh_weighbridge'
  | 'wh_exit_remittance'
  | 'wh_receipt_issue'
  | 'wh_cartable'
  | 'wh_stocktaking'
  | 'wacc_pricing'
  | 'wacc_riali_kardex'
  | 'prd_lines'
  | 'prd_items'
  | 'prd_hambaft'
  | 'prd_line_perf'
  | 'prd_archive'
  | 'prd_bom'
  | 'pay_employees'
  | 'pay_slips'
  | 'ast_management'
  | 'mst_persons'
  | 'mst_banks'
  | 'mst_companies'
  | 'mst_sayan_cutover';

export interface ErpSidebarGroup {
  groupTitle: string;
  items: { id: ErpSubViewId; label: string }[];
}

export interface ErpSidebarCategory {
  id: ErpMainCategoryId;
  title: string;
  icon: any;
  color: string;
  groups: ErpSidebarGroup[];
}

export const ERP_SIDEBAR_TREE: ErpSidebarCategory[] = [
  {
    id: 'PRODUCTION',
    title: 'برنامه‌ریزی و تولید',
    icon: Factory,
    color: 'text-orange-600',
    groups: [
      {
        groupTitle: 'تعاریف پایه تولید',
        items: [
          { id: 'prd_lines', label: 'تعریف خطوط تولید' },
          { id: 'prd_items', label: 'تعریف کالاها و گروه‌ها' },
          { id: 'prd_bom', label: 'تعریف فرمول تولید (BOM)' },
          { id: 'prd_hambaft', label: 'تعریف و رهگیری همبافت‌ها (چیپس تا محصول)' }
        ]
      },
      {
        groupTitle: 'عملکرد خط و باسکول',
        items: [
          { id: 'prd_line_perf', label: 'عملکرد خط تولید و توزین باسکول (چاپ لیبل)' },
          { id: 'prd_archive', label: 'بایگانی تولید' }
        ]
      }
    ]
  },
  {
    id: 'WAREHOUSE',
    title: 'انبارداری',
    icon: Boxes,
    color: 'text-teal-600',
    groups: [
      {
        groupTitle: 'تعاریف و تخصیص انبار',
        items: [
          { id: 'wh_warehouses', label: 'تعریف انبارها و تخصیص کالا و گروه' }
        ]
      },
      {
        groupTitle: 'اسناد و عملیات انبار',
        items: [
          { id: 'wh_opening_balance', label: 'ثبت موجودی ابتدای دوره انبار' },
          { id: 'wh_production_delivery', label: 'تحویل کالا از تولید به انبار مقصد' },
          { id: 'wh_receipt_production', label: 'رسید دریافت کالا از تولید' },
          { id: 'wh_sales_remittance', label: 'حواله فروش (خروج بدون فی + قفل بارکد)' },
          { id: 'wh_inter_remittance', label: 'حواله بین انبار (انتقال)' },
          { id: 'wh_inter_receipt', label: 'رسید حواله بین انبار (تایید ورود)' },
          { id: 'wh_sales_return', label: 'رسید مرجوعی از فروش' },
          { id: 'wh_stock_adjustment', label: 'اصلاح دستی مانده انبار (افزایش / کاهش)' },
          { id: 'wh_receipt_issue', label: 'رسید خرید و حواله مصرف خط تولید' },
          { id: 'wh_archive', label: 'بایگانی و چاپ اسناد انبار' }
        ]
      },
      {
        groupTitle: 'گزارش، کاردکس و رهگیری',
        items: [
          { id: 'wh_stock_report', label: 'گزارش موجودی انبار و نقطه سفارش' },
          { id: 'wh_kardex', label: 'کاردکس کالا (ورود / خروج / مانده وزن)' },
          { id: 'wh_tracking', label: 'رهگیری جامع کارتن با کد ارجاع / بارکد' }
        ]
      }
    ]
  },
  {
    id: 'FINANCE',
    title: 'مالی و حسابداری',
    icon: FileSpreadsheet,
    color: 'text-emerald-600',
    groups: [
      {
        groupTitle: 'تعریف سرفصل حساب‌ها و کدینگ',
        items: [
          { id: 'fin_chart', label: 'تعریف سرفصل حساب‌ها (درختواره کدینگ)' },
          { id: 'fin_tafsili', label: 'مدیریت سرفصل تفصیل و زیرتفصیل‌ها' }
        ]
      },
      {
        groupTitle: 'الگوها و لایه‌های حساب',
        items: [
          { id: 'fin_layers', label: 'مدیریت لایه‌های حساب و نمای کدینگ' }
        ]
      },
      {
        groupTitle: 'عملیات روزانه و بایگانی اسناد',
        items: [
          { id: 'fin_voucher_new', label: 'صدور و ویرایش سند (دوبل و اتوماتیک)' },
          { id: 'fin_supporting_docs', label: 'بایگانی و مدیریت اسناد مثبته' },
          { id: 'fin_voucher_list', label: 'بایگانی اسناد حسابداری (تفکیک نوع سند)' }
        ]
      },
      {
        groupTitle: 'مرور و گزارشات حساب‌ها',
        items: [
          { id: 'fin_ledger_review', label: 'مرور حساب‌ها، تفصیل‌ها و کارت حساب اشخاص' }
        ]
      },
      {
        groupTitle: 'گزارشات و صورت‌های مالی',
        items: [
          { id: 'fin_trial_balance', label: 'تراز آزمایشی (۲، ۴، ۶ ستونی) و دفاتر قانونی' },
          { id: 'fin_financial_statements', label: 'صورت‌های مالی (سود و زیان، ترازنامه و بهای تولید)' }
        ]
      },
      {
        groupTitle: 'عملیات پایان سال و تسهیم حساب‌ها',
        items: [
          { id: 'fin_year_end', label: 'عملیات پایان سال، بستن حساب‌ها و تسهیم سربار' }
        ]
      },
      {
        groupTitle: 'تنظیمات و دوره‌های مالی',
        items: [
          { id: 'fin_settings', label: 'مدیریت دوره‌های مالی و تنظیمات حسابداری' }
        ]
      }
    ]
  },
  {
    id: 'TREASURY',
    title: 'خزانه‌داری',
    icon: Landmark,
    color: 'text-blue-600',
    groups: [
      {
        groupTitle: 'اطلاعات پایه خزانه',
        items: [
          { id: 'trs_banks', label: 'معرفی بانک‌ها، حساب‌ها و صندوق' },
          { id: 'trs_chequebooks', label: 'معرفی دسته‌چک‌ها و برگه‌ها' }
        ]
      },
      {
        groupTitle: 'عملیات روزانه خزانه',
        items: [
          { id: 'trs_doc_new', label: 'صدور و ویرایش سند خزانه (دریافت/پرداخت)' },
          { id: 'trs_cheque_ops', label: 'عملیات چک (واگذاری/وصول/خرج/برگشت)' },
          { id: 'trs_archive', label: 'بایگانی اسناد خزانه + اتصال به دستور پرداخت دلکام' }
        ]
      }
    ]
  },
  {
    id: 'ORDERS',
    title: 'دریافت سفارشات',
    icon: ClipboardList,
    color: 'text-amber-600',
    groups: [
      {
        groupTitle: 'عملیات سفارشات',
        items: [
          { id: 'ord_new', label: 'صدور و ویرایش سند سفارشات' },
          { id: 'ord_cartable', label: 'کارتابل و لیست‌های سفارش' }
        ]
      }
    ]
  },
  {
    id: 'COMMERCE',
    title: 'خرید و فروش',
    icon: ShoppingCart,
    color: 'text-indigo-600',
    groups: [
      {
        groupTitle: 'عملیات بازرگانی و دفتر تهران',
        items: [
          { id: 'com_tehran_pricing', label: 'کارتابل دفتر تهران (تعیین فی و صدور فاکتور)' },
          { id: 'com_sales', label: 'صدور فاکتور فروش قطعی' },
          { id: 'com_purchases', label: 'صدور فاکتور خرید مواد و ملزومات' },
          { id: 'com_returns', label: 'برگشت از فروش / برگشت از خرید' }
        ]
      }
    ]
  },
  {
    id: 'WAREHOUSE_ACC',
    title: 'حسابداری انبار',
    icon: Calculator,
    color: 'text-cyan-600',
    groups: [
      {
        groupTitle: 'قیمت‌گذاری و اسناد ریالی انبار',
        items: [
          { id: 'wacc_pricing', label: 'قیمت‌گذاری اسناد انبار (میانگین موزون)' },
          { id: 'wacc_riali_kardex', label: 'کاردکس ریالی-تعدادی و صدور سند انبار' }
        ]
      }
    ]
  },
  {
    id: 'PAYROLL',
    title: 'حقوق و دستمزد',
    icon: Users,
    color: 'text-purple-600',
    groups: [
      {
        groupTitle: 'کارگزینی و محاسبه حقوق',
        items: [
          { id: 'pay_employees', label: 'پرونده پرسنل، حکم کارگزینی و مراکز هزینه' },
          { id: 'pay_slips', label: 'محاسبه فیش حقوقی، بیمه، مالیات و سند حقوق' }
        ]
      }
    ]
  },
  {
    id: 'ASSETS',
    title: 'دارایی ثابت و اموال',
    icon: Cpu,
    color: 'text-rose-600',
    groups: [
      {
        groupTitle: 'مدیریت اموال و استهلاک',
        items: [
          { id: 'ast_management', label: 'پلاک‌گذاری اموال، ماشین‌آلات و محاسبه استهلاک' }
        ]
      }
    ]
  },
  {
    id: 'MASTER',
    title: 'اطلاعات پایه و مشترک',
    icon: Sliders,
    color: 'text-slate-600',
    groups: [
      {
        groupTitle: 'اطلاعات پایه مشترک (اشخاص و بانک‌ها)',
        items: [
          { id: 'mst_persons', label: 'تعریف اشخاص و طرف‌حساب‌ها (حقیقی / حقوقی)' },
          { id: 'mst_banks', label: 'تعریف بانک‌ها، حساب‌ها، صندوق و تنخواه' }
        ]
      },
      {
        groupTitle: 'مدیریت شرکت‌ها و ارتباط با سایان/دلکام',
        items: [
          { id: 'mst_companies', label: 'مدیریت شرکت‌ها، شعب و دوره‌های مالی مستقل' },
          { id: 'mst_sayan_cutover', label: 'انتقال تراز افتتاحیه سایان و سینک بارکدها' }
        ]
      }
    ]
  }
];

export const SUBVIEW_TITLES: Record<ErpSubViewId, string> = {
  prd_lines: 'تعریف خطوط تولید',
  prd_items: 'تعریف گروه‌ها و کالاهای تولیدی',
  prd_hambaft: 'مدیریت و رهگیری زنجیره‌ای همبافت‌ها (چیپس ← POY ← پلی‌استر ← کش/اسپاندکس)',
  prd_line_perf: 'عملکرد خط تولید (توزین باسکول و چاپ لیبل کارتن)',
  prd_archive: 'بایگانی تولید',
  prd_bom: 'تعریف فرمول‌های تولید (BOM)',
  wh_warehouses: 'تعریف، ویرایش و حذف انبارها و تخصیص کالا',
  wh_opening_balance: 'ثبت موجودی ابتدای دوره انبار',
  wh_production_delivery: 'سند تحویل کالا از انبار تولید به انبار مقصد',
  wh_receipt_production: 'رسید دریافت کالا از تولید (تایید انبار مقصد)',
  wh_sales_remittance: 'حواله فروش کارخانه (خروج بدون فی + قفل بارکد)',
  wh_inter_remittance: 'حواله بین انبار (انتقال)',
  wh_inter_receipt: 'رسید حواله بین انبار (تایید ورود مقصد)',
  wh_sales_return: 'رسید مرجوعی از فروش',
  wh_stock_adjustment: 'اصلاح دستی مانده انبار (افزایش / کاهش و انبارگردانی)',
  wh_archive: 'بایگانی و چاپ اسناد انبار',
  wh_stock_report: 'گزارش موجودی انبار و نقطه سفارش',
  wh_kardex: 'کاردکس کالا (ورود، خروج و مانده وزن نهایی)',
  wh_tracking: 'رهگیری جامع کارتن با کد ارجاع / بارکد',
  wh_items: 'تعریف سرفصل کالاها و وزن دوک/کارتن',
  wh_weighbridge: 'توزین باسکول، محاسبه خالص و چاپ بارکد/QR',
  wh_exit_remittance: 'حواله خروج کارخانه (اسکن بارکد - بدون فی)',
  wh_receipt_issue: 'رسید خرید مواد و حواله مصرف خط تولید',
  wh_cartable: 'کارتابل اسناد انبار و بیجک‌های دلکام',
  wh_stocktaking: 'کنترل موجودی و انبارگردانی',
  wacc_pricing: 'قیمت‌گذاری اسناد انبار (میانگین موزون)',
  wacc_riali_kardex: 'کاردکس ریالی-تعدادی و صدور سند حسابداری انبار',
  fin_chart: 'تعریف سرفصل حساب‌ها (کدینگ درختی نامحدود)',
  fin_tafsili: 'مدیریت سرفصل تفصیل و زیرتفصیل‌های درختی',
  fin_layers: 'مدیریت لایه‌های حساب و نمای کدینگ',
  fin_voucher_new: 'صدور و ویرایش سند حسابداری (دوبل و اتوماتیک)',
  fin_supporting_docs: 'بایگانی و مدیریت اسناد مثبته',
  fin_voucher_list: 'بایگانی و مدیریت اسناد حسابداری (تفکیک نوع سند)',
  fin_ledger_review: 'مرور جامع حساب‌ها، تفصیل‌ها و کارت حساب اشخاص',
  fin_trial_balance: 'تراز آزمایشی ۲، ۴ و ۶ ستونی و دفاتر استاندارد',
  fin_financial_statements: 'صورت‌های مالی (سود و زیان، ترازنامه و بهای تمام‌شده تولید)',
  fin_year_end: 'عملیات پایان سال، بستن حساب‌ها و تسهیم سربار',
  fin_settings: 'مدیریت دوره‌های مالی و تنظیمات حسابداری',
  trs_banks: 'معرفی بانک‌ها، حساب‌ها و صندوق',
  trs_chequebooks: 'معرفی دسته‌چک‌ها و برگه‌ها',
  trs_doc_new: 'صدور و ویرایش سند خزانه',
  trs_cheque_ops: 'عملیات چک‌های دریافتی و پرداختی',
  trs_archive: 'بایگانی اسناد خزانه و دستور پرداخت‌های دلکام',
  ord_new: 'صدور و ویرایش سند سفارشات',
  ord_cartable: 'کارتابل و لیست‌های سفارش',
  com_tehran_pricing: 'کارتابل دفتر تهران (تعیین فی و صدور فاکتور)',
  com_sales: 'صدور فاکتور فروش قطعی',
  com_purchases: 'صدور فاکتور خرید مواد و ملزومات',
  com_returns: 'برگشت از فروش / برگشت از خرید',
  pay_employees: 'پرونده پرسنل و مراکز هزینه',
  pay_slips: 'محاسبه فیش حقوقی و سند حقوق',
  ast_management: 'دارایی ثابت، اموال و محاسبه استهلاک',
  mst_persons: 'تعریف اشخاص و طرف‌حساب‌ها (اطلاعات پایه مشترک)',
  mst_banks: 'تعریف بانک‌ها، حساب‌های بانکی، صندوق و تنخواه',
  mst_companies: 'مدیریت شرکت‌ها و دوره‌های مالی مستقل',
  mst_sayan_cutover: 'انتقال تراز افتتاحیه سایان و سینک بارکدها'
};

export function getTodayJalali(): string {
  try {
    return new Intl.DateTimeFormat('fa-IR-u-ca-persian', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    })
      .format(new Date())
      .replace(/[۰-۹]/g, d => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)));
  } catch {
    return '1405/08/20';
  }
}

export function getExactTimeNow(): string {
  try {
    const d = new Date();
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    const ss = String(d.getSeconds()).padStart(2, '0');
    return `${hh}:${mm}:${ss}`;
  } catch {
    return '14:30:00';
  }
}
