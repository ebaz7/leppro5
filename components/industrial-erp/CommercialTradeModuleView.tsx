import React, { useState, useMemo, useEffect } from 'react';
import { ShoppingCart, X, Search, ChevronLeft, ChevronRight } from 'lucide-react';
import { apiCall } from '../../services/apiService';
import { User } from '../../types';
import {
  ErpCompanySummary,
  ErpSubViewId,
  IndustrialErpState,
  ErpRemittance,
  ErpSalesOrder,
  ErpTradeDoc,
  ErpVoucher,
  getTodayJalali
} from './types';
import { SearchableItemPicker } from './SearchableItemPicker';
import { ErpOpenDocumentRequest } from './ErpDocumentInspectorWindow';

interface CommercialTradeModuleViewProps {
  activeSubView: ErpSubViewId;
  selectedCompany: ErpCompanySummary;
  erpState: IndustrialErpState;
  setErpState: React.Dispatch<React.SetStateAction<IndustrialErpState | null>>;
  persistErpState: (nextState: IndustrialErpState, toastText?: string) => Promise<void>;
  currentUser: User;
  showToast: (type: 'success' | 'error', text: string) => void;
  onOpenDocumentWindow?: (req: ErpOpenDocumentRequest) => void;
  canCreateSalesFromRemittance: boolean;
  canViewFinancialAmounts: boolean;
}

const TRADE_DOC_TYPE_META: Record<string, { label: string; badge: string }> = {
  SALES: { label: 'فاکتور فروش', badge: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30' },
  PURCHASE: { label: 'فاکتور خرید', badge: 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border-indigo-500/30' },
  SALES_RETURN: { label: 'برگشت از فروش', badge: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30' },
  PURCHASE_RETURN: { label: 'برگشت از خرید', badge: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30' }
};

const ORDER_STATUS_META: Record<string, { label: string; badge: string }> = {
  PENDING_CARTABLE: { label: 'در انتظار تایید', badge: 'bg-amber-100 dark:bg-amber-900/50 text-amber-700 dark:text-amber-300' },
  APPROVED_FOR_WAREHOUSE: { label: 'تاییدشده برای انبار', badge: 'bg-sky-100 dark:bg-sky-900/50 text-sky-700 dark:text-sky-300' },
  CONVERTED_TO_INVOICE: { label: 'تبدیل به فاکتور', badge: 'bg-emerald-100 dark:bg-emerald-900/50 text-emerald-700 dark:text-emerald-300' },
  CANCELLED: { label: 'ابطال‌شده', badge: 'bg-rose-100 dark:bg-rose-900/50 text-rose-700 dark:text-rose-300' }
};

const PAGE_SIZE = 50;

export const CommercialTradeModuleView: React.FC<CommercialTradeModuleViewProps> = ({
  activeSubView,
  selectedCompany,
  erpState,
  setErpState,
  persistErpState,
  currentUser,
  showToast,
  onOpenDocumentWindow,
  canCreateSalesFromRemittance,
  canViewFinancialAmounts
}) => {
  const items = useMemo(() => erpState.items || [], [erpState.items]);
  const parties = useMemo(() => erpState.parties || [], [erpState.parties]);
  const remittances = useMemo(() => erpState.remittances || [], [erpState.remittances]);
  const salesOrders = useMemo(() => erpState.salesOrders || [], [erpState.salesOrders]);
  const tradeDocs = useMemo(() => erpState.tradeDocs || [], [erpState.tradeDocs]);

  // Tehran Pricing state
  const [selectedRemittanceForTehran, setSelectedRemittanceForTehran] = useState<ErpRemittance | null>(null);
  const [tehranPricesMap, setTehranPricesMap] = useState<Record<string, number>>({});
  const [savingLocal, setSavingLocal] = useState(false);

  // Sales & Purchase Orders state
  const [orderForm, setOrderForm] = useState({
    orderType: 'SALES_ORDER' as 'SALES_ORDER' | 'PURCHASE_ORDER',
    partyName: '',
    partyCode: '',
    deliveryDueDate: getTodayJalali(),
    itemId: items[0]?.id || '',
    qtyKg: 500,
    estimatedUnitPrice: 0,
    notes: ''
  });
  const [orderSearch, setOrderSearch] = useState('');
  const [orderTypeFilter, setOrderTypeFilter] = useState<string>('ALL');
  const [orderStatusFilter, setOrderStatusFilter] = useState<string>('ALL');
  const [orderPage, setOrderPage] = useState(1);

  // Direct Trade Docs state (with Discount & VAT)
  const [tradeDocType, setTradeDocType] = useState<'PURCHASE' | 'PURCHASE_RETURN' | 'SALES' | 'SALES_RETURN'>('SALES');
  const [tradePartyName, setTradePartyName] = useState<string>('');
  const [tradePartyCode, setTradePartyCode] = useState<string>('');
  const [tradeSelectedItemId, setTradeSelectedItemId] = useState<string>(items[0]?.id || '');
  const [tradeQty, setTradeQty] = useState<number>(100);
  const [tradeUnitPrice, setTradeUnitPrice] = useState<number>(0);
  const [tradeDiscount, setTradeDiscount] = useState<number>(0);
  const [tradeTax, setTradeTax] = useState<number>(0);

  // Trade Docs Search/Filter/Pagination
  const [tradeSearch, setTradeSearch] = useState('');
  const [tradeFilterType, setTradeFilterType] = useState<string>('ALL');
  const [tradePage, setTradePage] = useState(1);

  useEffect(() => {
    if (!orderForm.itemId && items.length > 0) {
      setOrderForm(prev => ({ ...prev, itemId: items[0].id }));
    }
    if (!tradeSelectedItemId && items.length > 0) {
      setTradeSelectedItemId(items[0].id);
    }
  }, [items, orderForm.itemId, tradeSelectedItemId]);

  useEffect(() => {
    if (activeSubView === 'com_sales') {
      setTradeDocType('SALES');
      setTradeFilterType('ALL');
    } else if (activeSubView === 'com_purchases') {
      setTradeDocType('PURCHASE');
      setTradeFilterType('ALL');
    } else if (activeSubView === 'com_returns') {
      setTradeDocType('SALES_RETURN');
      setTradeFilterType('ALL');
    }
    setTradePage(1);
    setOrderPage(1);
  }, [activeSubView]);

  const filteredOrders = useMemo(() => {
    const q = orderSearch.trim().toLowerCase();
    return salesOrders.filter(so => {
      if (orderTypeFilter !== 'ALL' && so.orderType !== orderTypeFilter) return false;
      if (orderStatusFilter !== 'ALL' && so.status !== orderStatusFilter) return false;
      if (!q) return true;
      const itemsText = (so.items || []).map(i => i.itemName || '').join(' ');
      return `${so.orderNo || ''} ${so.partyName || ''} ${so.partyCode || ''} ${so.dateJalali || ''} ${itemsText}`.toLowerCase().includes(q);
    });
  }, [salesOrders, orderSearch, orderTypeFilter, orderStatusFilter]);

  const orderTotalPages = Math.max(1, Math.ceil(filteredOrders.length / PAGE_SIZE));
  const safeOrderPage = Math.min(orderPage, orderTotalPages);
  const pagedOrders = useMemo(() => {
    const start = (safeOrderPage - 1) * PAGE_SIZE;
    return filteredOrders.slice(start, start + PAGE_SIZE);
  }, [filteredOrders, safeOrderPage]);

  const filteredTradeDocs = useMemo(() => {
    const q = tradeSearch.trim().toLowerCase();
    return tradeDocs.filter(doc => {
      if (tradeFilterType !== 'ALL' && doc.docType !== tradeFilterType) return false;
      if (!q) return true;
      const itemsText = (doc.items || []).map(i => `${i.itemName || ''} ${(i as any).itemCode || ''}`).join(' ');
      return `${doc.docNo || ''} ${doc.partyName || ''} ${doc.partyCode || ''} ${doc.dateJalali || ''} ${itemsText}`.toLowerCase().includes(q);
    });
  }, [tradeDocs, tradeSearch, tradeFilterType]);

  const tradeTotalPages = Math.max(1, Math.ceil(filteredTradeDocs.length / PAGE_SIZE));
  const safeTradePage = Math.min(tradePage, tradeTotalPages);
  const pagedTradeDocs = useMemo(() => {
    const start = (safeTradePage - 1) * PAGE_SIZE;
    return filteredTradeDocs.slice(start, start + PAGE_SIZE);
  }, [filteredTradeDocs, safeTradePage]);

  const handleOpenTehranPricingModal = (rem: ErpRemittance) => {
    if (!canCreateSalesFromRemittance) {
      showToast('error', 'شما مجوز قیمت‌گذاری دفتر تهران و صدور فاکتور فروش را ندارید.');
      return;
    }
    const initPrices: Record<string, number> = {};
    for (const it of rem.items || []) {
      const prod = items.find(p => p.id === it.productId);
      initPrices[it.productId] = it.unitPrice > 0 ? it.unitPrice : prod?.salesPrice || 2180000;
    }
    setTehranPricesMap(initPrices);
    setSelectedRemittanceForTehran(rem);
  };

  const handleConfirmTehranPriceAndInvoice = async () => {
    if (!selectedRemittanceForTehran) return;
    try {
      setSavingLocal(true);
      const res = await apiCall<any>('/industrial-erp/tehran-price-and-invoice', 'POST', {
        companyId: selectedCompany.id,
        remittanceId: selectedRemittanceForTehran.id,
        itemPrices: tehranPricesMap,
        issuedBy: currentUser.fullName
      });
      if (res?.state) setErpState(res.state);
      setSelectedRemittanceForTehran(null);
      showToast('success', res?.message || 'فاکتور نهایی فروش و سند حسابداری در دفتر تهران صادر گردید.');
    } catch (err: any) {
      showToast('error', err?.message || 'خطا در ثبت فی و صدور فاکتور نهایی');
    } finally {
      setSavingLocal(false);
    }
  };

  return (
    <div className="flex-1 min-h-0 h-full block overflow-y-auto overflow-x-hidden overscroll-y-contain touch-pan-y p-2.5 sm:p-4 pb-24 lg:pb-10 space-y-4 custom-scrollbar">
      {/* 1. TEHRAN OFFICE PRICING & INVOICING (com_tehran_pricing) */}
      {activeSubView === 'com_tehran_pricing' && (
        <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
            <div>
              <h3 className="font-black text-sm text-slate-900 dark:text-white">
                کارتابل دفتر مرکزی تهران — تعیین فی روی حواله‌های خروج کارخانه و تبدیل به فاکتور نهایی
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                حواله‌هایی که کارخانه بدون فی خارج کرده است در این کارتابل قرار می‌گیرند تا پس از ثبت فی، به فاکتور فروش و سند حسابداری تبدیل شوند.
              </p>
            </div>
          </div>

          <div className="space-y-3">
            {remittances.length === 0 ? (
              <div className="text-center py-8 text-xs text-slate-500 border border-dashed rounded-xl">
                حواله خروجی در کارتابل دفتر تهران ثبت نشده است.
              </div>
            ) : (
              remittances.map(rem => (
                <div
                  key={rem.id}
                  className="border border-slate-200 dark:border-slate-800 rounded-xl p-3.5 flex flex-col md:flex-row items-start md:items-center justify-between gap-3"
                >
                  <div className="space-y-1.5 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono font-black text-xs text-indigo-600">{rem.remittanceNo}</span>
                      {rem.exitPermitNumber && (
                        <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-[10px] font-mono font-bold">
                          مجوز خروج کارخانه #{rem.exitPermitNumber}
                        </span>
                      )}
                      <span className="font-black text-sm text-slate-900 dark:text-white">{rem.customerName}</span>
                      <span className="text-xs text-slate-400">({rem.dateJalali})</span>
                    </div>
                    {(rem.items || []).map((it, idx) => (
                      <div key={idx} className="text-xs text-slate-600 dark:text-slate-300 flex flex-wrap items-center gap-3">
                        <span className="font-bold">{it.productName}</span>
                        <span className="font-mono">{it.cartonsCount} کارتن ({it.netWeightKg} Kg خالص)</span>
                        {canViewFinancialAmounts && Number(it.unitPrice) > 0 && (
                          <span className="font-mono font-bold text-indigo-600">
                            فی: {(Number(it.unitPrice) || 0).toLocaleString('fa-IR')} ریال
                          </span>
                        )}
                      </div>
                    ))}
                  </div>

                  {rem.status !== 'INVOICED' ? (
                    <button
                      type="button"
                      onClick={() => handleOpenTehranPricingModal(rem)}
                      className="min-h-[40px] px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs flex items-center gap-2 cursor-pointer shrink-0"
                    >
                      <ShoppingCart size={15} />
                      <span>ثبت فی در دفتر تهران و تبدیل به فاکتور نهایی</span>
                    </button>
                  ) : (
                    <span className="px-3 py-1.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 font-black text-xs border border-emerald-200 dark:border-emerald-800">
                      فاکتور نهایی و سند صادر شد
                    </span>
                  )}
                </div>
              ))
            )}
          </div>

          {selectedRemittanceForTehran && (
            <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
              <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 max-w-xl w-full p-5 shadow-2xl space-y-4">
                <div className="flex items-center justify-between border-b pb-3">
                  <h3 className="font-black text-sm">
                    تعیین فی فروش در دفتر تهران — حواله {selectedRemittanceForTehran.remittanceNo} ({selectedRemittanceForTehran.customerName})
                  </h3>
                  <button type="button" onClick={() => setSelectedRemittanceForTehran(null)} className="cursor-pointer">
                    <X size={18} />
                  </button>
                </div>
                <div className="space-y-3">
                  {(selectedRemittanceForTehran.items || []).map(it => {
                    const p = Number(tehranPricesMap[it.productId] || 0);
                    return (
                      <div key={it.productId} className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800 border space-y-2 text-xs">
                        <div className="flex justify-between font-bold">
                          <span>{it.productName}</span>
                          <span className="font-mono text-emerald-600">{it.netWeightKg} Kg خالص</span>
                        </div>
                        <div className="grid grid-cols-2 gap-3 items-center">
                          <div>
                            <label className="text-[11px] font-bold block mb-1">فی واحد فروش (ریال)</label>
                            <input
                              type="number"
                              value={p}
                              onChange={e =>
                                setTehranPricesMap(prev => ({
                                  ...prev,
                                  [it.productId]: parseFloat(e.target.value) || 0
                                }))
                              }
                              className="w-full px-3 py-1.5 rounded-lg border bg-white font-mono font-black text-indigo-700"
                            />
                          </div>
                          <div>
                            <span className="text-[11px] text-slate-500 block">مبلغ کل ردیف:</span>
                            <span className="font-mono font-black text-sm text-emerald-600">
                              {Math.round((Number(it.netWeightKg) || 0) * p).toLocaleString('fa-IR')} ریال
                            </span>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setSelectedRemittanceForTehran(null)}
                    className="px-4 py-2 rounded-xl border text-xs font-bold cursor-pointer"
                  >
                    انصراف
                  </button>
                  <button
                    type="button"
                    onClick={handleConfirmTehranPriceAndInvoice}
                    disabled={savingLocal}
                    className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black cursor-pointer"
                  >
                    ثبت قطعی فی، صدور فاکتور نهایی و سند حسابداری
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 2. ORDERS & COMMERCE (ord_new, ord_cartable, com_sales, com_purchases, com_returns) */}
      {(activeSubView === 'ord_new' ||
        activeSubView === 'ord_cartable' ||
        activeSubView === 'com_sales' ||
        activeSubView === 'com_purchases' ||
        activeSubView === 'com_returns') && (
        <div className="space-y-4">
          {(activeSubView === 'ord_new' || activeSubView === 'ord_cartable') && (
            <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-4">
              <h3 className="font-black text-sm text-slate-900 dark:text-white">
                مدیریت و ثبت سفارشات فروش و خرید ({salesOrders.length.toLocaleString('fa-IR')} سفارش)
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5 text-xs">
                <select
                  value={orderForm.orderType}
                  onChange={e => setOrderForm({ ...orderForm, orderType: e.target.value as any })}
                  className="min-h-[40px] px-3 py-2 rounded-lg border bg-slate-50 dark:bg-slate-800 font-bold"
                >
                  <option value="SALES_ORDER">پیش‌فاکتور / سفارش فروش</option>
                  <option value="PURCHASE_ORDER">سفارش خرید مواد اولیه</option>
                </select>
                <div>
                  <input
                    type="text"
                    list="com-parties-list"
                    value={orderForm.partyName}
                    onChange={e => {
                      const val = e.target.value;
                      const found = parties.find(p => p.name === val);
                      setOrderForm({ ...orderForm, partyName: val, partyCode: found?.code || orderForm.partyCode });
                    }}
                    placeholder="نام مشتری / تامین‌کننده"
                    className="w-full min-h-[40px] px-3 py-2 rounded-lg border bg-slate-50 dark:bg-slate-800 font-bold"
                  />
                  <datalist id="com-parties-list">
                    {parties.slice(0, 300).map(p => (
                      <option key={p.id} value={p.name} />
                    ))}
                  </datalist>
                </div>
                <SearchableItemPicker
                  items={items}
                  value={orderForm.itemId}
                  onChange={nextId => setOrderForm({ ...orderForm, itemId: nextId })}
                  showStockBadge
                  placeholder="جستجو و انتخاب کالا..."
                />
                <input
                  type="number"
                  value={orderForm.qtyKg || ''}
                  onChange={e => setOrderForm({ ...orderForm, qtyKg: parseFloat(e.target.value) || 0 })}
                  placeholder="مقدار سفارش (Kg)"
                  className="min-h-[40px] px-3 py-2 rounded-lg border bg-slate-50 dark:bg-slate-800 font-mono font-bold"
                />
                <input
                  type="number"
                  value={orderForm.estimatedUnitPrice || ''}
                  onChange={e => setOrderForm({ ...orderForm, estimatedUnitPrice: parseFloat(e.target.value) || 0 })}
                  placeholder="فی برآوردی (ریال)"
                  className="min-h-[40px] px-3 py-2 rounded-lg border bg-slate-50 dark:bg-slate-800 font-mono font-bold"
                />
                <button
                  type="button"
                  disabled={!orderForm.partyName.trim() || orderForm.qtyKg <= 0}
                  onClick={async () => {
                    const itm = items.find(i => i.id === orderForm.itemId);
                    const newOrd: ErpSalesOrder = {
                      id: `so_${Date.now()}`,
                      orderNo: `ORD-405-${202 + salesOrders.length}`,
                      orderType: orderForm.orderType,
                      dateJalali: getTodayJalali(),
                      partyName: orderForm.partyName.trim(),
                      partyCode: orderForm.partyCode,
                      deliveryDueDate: orderForm.deliveryDueDate,
                      status: 'APPROVED_FOR_WAREHOUSE',
                      items: [
                        {
                          itemId: itm?.id || '',
                          itemName: itm?.name || '',
                          qtyKg: orderForm.qtyKg,
                          estimatedUnitPrice: orderForm.estimatedUnitPrice
                        }
                      ]
                    };
                    await persistErpState(
                      { ...erpState, salesOrders: [newOrd, ...salesOrders] },
                      `سفارش ${newOrd.orderNo} ثبت و به کارتابل انبار ارسال شد.`
                    );
                  }}
                  className="min-h-[40px] py-2 rounded-lg bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white font-black text-xs cursor-pointer"
                >
                  ثبت سفارش در کارتابل
                </button>
              </div>

              {/* Search & Filter Orders */}
              <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <div className="relative flex-1 min-w-[200px]">
                  <Search size={14} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={orderSearch}
                    onChange={e => { setOrderSearch(e.target.value); setOrderPage(1); }}
                    placeholder="جستجوی شماره سفارش، مشتری، کالا..."
                    className="w-full min-h-[36px] pr-8 pl-3 py-1.5 rounded-lg border text-xs bg-slate-50 dark:bg-slate-800"
                  />
                </div>
                <select
                  value={orderTypeFilter}
                  onChange={e => { setOrderTypeFilter(e.target.value); setOrderPage(1); }}
                  className="min-h-[36px] px-2.5 py-1.5 rounded-lg border text-xs font-bold bg-slate-50 dark:bg-slate-800"
                >
                  <option value="ALL">همه نوع سفارش</option>
                  <option value="SALES_ORDER">سفارش فروش</option>
                  <option value="PURCHASE_ORDER">سفارش خرید</option>
                </select>
                <select
                  value={orderStatusFilter}
                  onChange={e => { setOrderStatusFilter(e.target.value); setOrderPage(1); }}
                  className="min-h-[36px] px-2.5 py-1.5 rounded-lg border text-xs font-bold bg-slate-50 dark:bg-slate-800"
                >
                  <option value="ALL">همه وضعیت‌ها</option>
                  <option value="PENDING_CARTABLE">در انتظار تایید</option>
                  <option value="APPROVED_FOR_WAREHOUSE">تاییدشده برای انبار</option>
                  <option value="CONVERTED_TO_INVOICE">تبدیل به فاکتور</option>
                  <option value="CANCELLED">ابطال‌شده</option>
                </select>
              </div>

              <div className="space-y-2">
                {pagedOrders.length === 0 ? (
                  <div className="text-center py-8 text-xs text-slate-500 border border-dashed rounded-xl">
                    سفارشی یافت نشد.
                  </div>
                ) : (
                  pagedOrders.map(so => {
                    const stMeta = ORDER_STATUS_META[so.status] || { label: so.status || '-', badge: 'bg-slate-100 text-slate-700' };
                    const totalQty = (so.items || []).reduce((acc, i) => acc + (Number(i.qtyKg) || 0), 0);
                    return (
                      <div key={so.id} className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                        <div className="space-y-0.5 min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-mono font-black text-indigo-600 dark:text-indigo-400">{so.orderNo}</span>
                            <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${so.orderType === 'PURCHASE_ORDER' ? 'bg-indigo-100 text-indigo-700 dark:bg-indigo-900/50 dark:text-indigo-300' : 'bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-200'}`}>
                              {so.orderType === 'PURCHASE_ORDER' ? 'سفارش خرید' : 'سفارش فروش'}
                            </span>
                            <span className="font-bold text-slate-900 dark:text-white">{so.partyName}</span>
                            <span className="text-slate-400 font-mono">({so.dateJalali})</span>
                          </div>
                          <div className="text-[11px] text-slate-600 dark:text-slate-300 truncate">
                            {(so.items || []).slice(0, 3).map(i => `${i.itemName}: ${(Number(i.qtyKg) || 0).toLocaleString('fa-IR')}`).join(' ، ')}
                            {(so.items || []).length > 3 ? ` (+${(so.items || []).length - 3} قلم دیگر)` : ''}
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="font-mono font-bold text-slate-700 dark:text-slate-200">
                            جمع: {totalQty.toLocaleString('fa-IR')}
                          </span>
                          <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${stMeta.badge}`}>
                            {stMeta.label}
                          </span>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              {orderTotalPages > 1 && (
                <div className="flex items-center justify-between pt-2 border-t border-slate-100 dark:border-slate-800 text-xs">
                  <span className="text-slate-500">
                    صفحه {safeOrderPage.toLocaleString('fa-IR')} از {orderTotalPages.toLocaleString('fa-IR')} ({filteredOrders.length.toLocaleString('fa-IR')} سفارش)
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button type="button" disabled={safeOrderPage <= 1} onClick={() => setOrderPage(p => Math.max(1, p - 1))} className="min-h-[34px] px-2.5 py-1 rounded-lg border disabled:opacity-40 flex items-center gap-1 cursor-pointer">
                      <ChevronRight size={14} /><span>قبلی</span>
                    </button>
                    <button type="button" disabled={safeOrderPage >= orderTotalPages} onClick={() => setOrderPage(p => Math.min(orderTotalPages, p + 1))} className="min-h-[34px] px-2.5 py-1 rounded-lg border disabled:opacity-40 flex items-center gap-1 cursor-pointer">
                      <span>بعدی</span><ChevronLeft size={14} />
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {(activeSubView === 'com_sales' || activeSubView === 'com_purchases' || activeSubView === 'com_returns') && (
            <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-4">
              <h3 className="font-black text-sm text-slate-900 dark:text-white">
                صدور مستقیم فاکتور خرید، فروش و برگشتی (با تخفیف، ارزش‌افزوده و سند اتوماتیک)
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
                <select
                  value={tradeDocType}
                  onChange={e => setTradeDocType(e.target.value as any)}
                  className="min-h-[40px] px-3 py-2 rounded-lg border bg-slate-50 dark:bg-slate-800 font-bold"
                >
                  <option value="SALES">فاکتور فروش قطعی</option>
                  <option value="PURCHASE">فاکتور خرید مواد و ملزومات</option>
                  <option value="SALES_RETURN">فاکتور برگشت از فروش</option>
                  <option value="PURCHASE_RETURN">فاکتور برگشت از خرید</option>
                </select>
                <input
                  type="text"
                  list="com-parties-list-2"
                  value={tradePartyName}
                  onChange={e => {
                    const val = e.target.value;
                    const found = parties.find(p => p.name === val);
                    setTradePartyName(val);
                    if (found?.code) setTradePartyCode(found.code);
                  }}
                  placeholder="نام طرف حساب"
                  className="min-h-[40px] px-3 py-2 rounded-lg border bg-slate-50 dark:bg-slate-800 font-bold"
                />
                <datalist id="com-parties-list-2">
                  {parties.slice(0, 300).map(p => (
                    <option key={p.id} value={p.name} />
                  ))}
                </datalist>
                <SearchableItemPicker
                  items={items}
                  value={tradeSelectedItemId}
                  onChange={setTradeSelectedItemId}
                  showStockBadge
                  placeholder="جستجو و انتخاب کالا..."
                />
                <input
                  type="number"
                  value={tradeQty || ''}
                  onChange={e => setTradeQty(parseFloat(e.target.value) || 0)}
                  placeholder="مقدار"
                  className="min-h-[40px] px-3 py-2 rounded-lg border bg-slate-50 dark:bg-slate-800 font-mono font-bold"
                />
                <input
                  type="number"
                  value={tradeUnitPrice || ''}
                  onChange={e => setTradeUnitPrice(parseFloat(e.target.value) || 0)}
                  placeholder="فی واحد (ریال)"
                  className="min-h-[40px] px-3 py-2 rounded-lg border bg-slate-50 dark:bg-slate-800 font-mono font-bold"
                />
                <input
                  type="number"
                  value={tradeDiscount || ''}
                  onChange={e => setTradeDiscount(Math.max(0, parseFloat(e.target.value) || 0))}
                  placeholder="تخفیف (ریال)"
                  className="min-h-[40px] px-3 py-2 rounded-lg border bg-slate-50 dark:bg-slate-800 font-mono"
                />
                <input
                  type="number"
                  value={tradeTax || ''}
                  onChange={e => setTradeTax(Math.max(0, parseFloat(e.target.value) || 0))}
                  placeholder="مالیات ارزش‌افزوده (ریال)"
                  className="min-h-[40px] px-3 py-2 rounded-lg border bg-slate-50 dark:bg-slate-800 font-mono"
                />
                <button
                  type="button"
                  disabled={!tradePartyName.trim() || tradeQty <= 0 || tradeUnitPrice <= 0}
                  onClick={async () => {
                    const item = items.find(i => i.id === tradeSelectedItemId);
                    if (!item || tradeQty <= 0) return;
                    const gross = Math.round(tradeQty * tradeUnitPrice);
                    const disc = Math.max(0, Math.round(tradeDiscount));
                    const tax = Math.max(0, Math.round(tradeTax));
                    const net = Math.max(0, gross - disc + tax);
                    const voucherNo = erpState.nextVoucherNo || 1002;
                    const docNo = `INV-405-${202 + tradeDocs.length}`;
                    const newDoc: ErpTradeDoc = {
                      id: `trd_${Date.now()}`,
                      docNo,
                      docType: tradeDocType,
                      dateJalali: getTodayJalali(),
                      partyName: tradePartyName.trim(),
                      partyCode: tradePartyCode,
                      warehouseId: item.warehouseId,
                      items: [
                        {
                          itemId: item.id,
                          itemName: item.name,
                          qty: tradeQty,
                          unit: item.unit,
                          unitPrice: tradeUnitPrice,
                          totalPrice: gross,
                          costPrice: item.unitCost
                        }
                      ],
                      discountAmount: disc,
                      taxAmount: tax,
                      netTotalAmount: net,
                      notes: '',
                      createdAt: Date.now(),
                      createdBy: currentUser.fullName
                    };
                    const isSales = tradeDocType === 'SALES';
                    const isPurchase = tradeDocType === 'PURCHASE';
                    const netWithoutTax = Math.max(0, gross - disc);
                    const vchLines: ErpVoucher['lines'] = [];
                    if (isSales) {
                      vchLines.push({
                        id: `vl_${Date.now()}_1`,
                        accountCode: '110201',
                        accountTitle: 'حساب‌های دریافتنی تجاری',
                        tafziliName: tradePartyName.trim(),
                        debit: net,
                        credit: 0,
                        description: `بدهکار فاکتور فروش ${docNo}`
                      });
                      vchLines.push({
                        id: `vl_${Date.now()}_2`,
                        accountCode: '4101',
                        accountTitle: 'فروش محصول نهایی',
                        tafziliName: item.name,
                        debit: 0,
                        credit: netWithoutTax,
                        description: `فروش خالص فاکتور ${docNo}`
                      });
                      if (tax > 0) {
                        vchLines.push({
                          id: `vl_${Date.now()}_3`,
                          accountCode: '210401',
                          accountTitle: 'مالیات ارزش افزوده فروش',
                          tafziliName: tradePartyName.trim(),
                          debit: 0,
                          credit: tax,
                          description: `ارزش افزوده فاکتور ${docNo}`
                        });
                      }
                    } else if (isPurchase) {
                      vchLines.push({
                        id: `vl_${Date.now()}_1`,
                        accountCode: '110401',
                        accountTitle: 'موجودی مواد و کالا',
                        tafziliName: item.name,
                        debit: netWithoutTax,
                        credit: 0,
                        description: `خرید خالص فاکتور ${docNo}`
                      });
                      if (tax > 0) {
                        vchLines.push({
                          id: `vl_${Date.now()}_2`,
                          accountCode: '110501',
                          accountTitle: 'مالیات ارزش افزوده خرید',
                          tafziliName: tradePartyName.trim(),
                          debit: tax,
                          credit: 0,
                          description: `اعتبار مالیاتی فاکتور ${docNo}`
                        });
                      }
                      vchLines.push({
                        id: `vl_${Date.now()}_3`,
                        accountCode: '210101',
                        accountTitle: 'حساب‌های پرداختنی تجاری',
                        tafziliName: tradePartyName.trim(),
                        debit: 0,
                        credit: net,
                        description: `بستانکار فاکتور خرید ${docNo}`
                      });
                    } else {
                      vchLines.push({
                        id: `vl_${Date.now()}_1`,
                        accountCode: tradeDocType === 'SALES_RETURN' ? '4102' : '210101',
                        accountTitle: tradeDocType === 'SALES_RETURN' ? 'برگشت از فروش' : 'حساب‌های پرداختنی تجاری',
                        tafziliName: tradePartyName.trim(),
                        debit: net,
                        credit: 0,
                        description: `ثبت بدهکار برگشتی ${docNo}`
                      });
                      vchLines.push({
                        id: `vl_${Date.now()}_2`,
                        accountCode: tradeDocType === 'SALES_RETURN' ? '110201' : '110401',
                        accountTitle: tradeDocType === 'SALES_RETURN' ? 'حساب‌های دریافتنی تجاری' : 'موجودی انبار',
                        tafziliName: item.name,
                        debit: 0,
                        credit: net,
                        description: `ثبت بستانکار برگشتی ${docNo}`
                      });
                    }

                    const newVoucher: ErpVoucher = {
                      id: `vch_${Date.now()}`,
                      voucherNo,
                      dateJalali: getTodayJalali(),
                      type: tradeDocType.includes('RETURN') ? 'RETURN' : isPurchase ? 'PURCHASE' : 'SALES',
                      status: 'FINALIZED',
                      description: `سند اتوماتیک ${docNo} — ${tradePartyName} (${item.name})`,
                      referenceId: newDoc.id,
                      createdBy: currentUser.fullName,
                      createdAt: Date.now(),
                      lines: vchLines
                    };
                    await persistErpState(
                      {
                        ...erpState,
                        tradeDocs: [newDoc, ...tradeDocs],
                        vouchers: [newVoucher, ...(erpState.vouchers || [])],
                        nextVoucherNo: voucherNo + 1
                      },
                      `فاکتور ${docNo} و سند حسابداری #${voucherNo} ثبت گردید.`
                    );
                    setTradeDiscount(0);
                    setTradeTax(0);
                  }}
                  className="min-h-[40px] py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white font-black text-xs cursor-pointer"
                >
                  صدور فاکتور و سند
                </button>
              </div>

              {/* Search & Filter Trade Docs */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <div className="relative flex-1 min-w-[200px]">
                  <Search size={14} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={tradeSearch}
                    onChange={e => { setTradeSearch(e.target.value); setTradePage(1); }}
                    placeholder="جستجوی شماره فاکتور، طرف‌حساب، کالا..."
                    className="w-full min-h-[36px] pr-8 pl-3 py-1.5 rounded-lg border text-xs bg-slate-50 dark:bg-slate-800"
                  />
                </div>
                <select
                  value={tradeFilterType}
                  onChange={e => { setTradeFilterType(e.target.value); setTradePage(1); }}
                  className="min-h-[36px] px-2.5 py-1.5 rounded-lg border text-xs font-bold bg-slate-50 dark:bg-slate-800"
                >
                  <option value="ALL">همه فاکتورها ({tradeDocs.length.toLocaleString('fa-IR')})</option>
                  <option value="SALES">فروش</option>
                  <option value="PURCHASE">خرید</option>
                  <option value="SALES_RETURN">برگشت از فروش</option>
                  <option value="PURCHASE_RETURN">برگشت از خرید</option>
                </select>
              </div>

              {/* Mobile & Android Card View for Trade Docs */}
              <div className="md:hidden space-y-2.5">
                {pagedTradeDocs.length === 0 ? (
                  <div className="py-8 text-center text-xs text-slate-500 border border-dashed rounded-xl">
                    فاکتوری یافت نشد.
                  </div>
                ) : (
                  pagedTradeDocs.map(doc => {
                    const meta = TRADE_DOC_TYPE_META[doc.docType] || {
                      label: doc.docType || '-',
                      badge: 'bg-slate-100 text-slate-700 border-slate-200'
                    };
                    return (
                      <div
                        key={doc.id}
                        onClick={() =>
                          onOpenDocumentWindow?.({
                            docType: 'trade_doc',
                            docId: doc.id,
                            title: meta.label,
                            docNumber: doc.docNo
                          })
                        }
                        className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 hover:border-indigo-400 space-y-2 text-xs cursor-pointer transition-colors"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="font-mono font-black text-indigo-600 dark:text-indigo-400">{doc.docNo}</span>
                            <span className={`px-2 py-0.5 rounded border text-[10px] font-bold whitespace-nowrap ${meta.badge}`}>
                              {meta.label}
                            </span>
                          </div>
                          <span className="font-mono text-[11px] text-slate-500 shrink-0">{doc.dateJalali || '-'}</span>
                        </div>
                        <div className="font-black text-slate-900 dark:text-white truncate">{doc.partyName || '-'}</div>
                        <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-200/70 dark:border-slate-700/70">
                          <span className="text-[11px] text-slate-500 font-mono">
                            {(doc.items || []).length.toLocaleString('fa-IR')} قلم
                            {canViewFinancialAmounts && (Number(doc.taxAmount) > 0 || Number(doc.discountAmount) > 0)
                              ? ` · تخفیف ${(Number(doc.discountAmount) || 0).toLocaleString('fa-IR')}`
                              : ''}
                          </span>
                          <span className="font-mono tabular-nums font-black text-emerald-600 dark:text-emerald-400">
                            {canViewFinancialAmounts ? `${(Number(doc.netTotalAmount) || 0).toLocaleString('fa-IR')} ریال` : 'محرمانه'}
                          </span>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              {/* Desktop Table View for Trade Docs */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full min-w-[720px] text-right text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 text-[11px]">
                      <th className="py-2 px-2">شماره فاکتور</th>
                      <th className="py-2 px-2">نوع</th>
                      <th className="py-2 px-2">طرف حساب</th>
                      <th className="py-2 px-2">تاریخ</th>
                      <th className="py-2 px-2">اقلام</th>
                      <th className="py-2 px-2">تخفیف</th>
                      <th className="py-2 px-2">ارزش‌افزوده</th>
                      <th className="py-2 px-2">مبلغ خالص (ریال)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {pagedTradeDocs.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="py-8 text-center text-slate-500">
                          فاکتوری یافت نشد.
                        </td>
                      </tr>
                    ) : (
                      pagedTradeDocs.map(doc => {
                        const meta = TRADE_DOC_TYPE_META[doc.docType] || {
                          label: doc.docType || '-',
                          badge: 'bg-slate-100 text-slate-700 border-slate-200'
                        };
                        return (
                          <tr
                            key={doc.id}
                            onClick={() =>
                              onOpenDocumentWindow?.({
                                docType: 'trade_doc',
                                docId: doc.id,
                                title: meta.label,
                                docNumber: doc.docNo
                              })
                            }
                            title="کلیک برای باز کردن و ویرایش فاکتور در پنجره مستقل"
                            className="h-[42px] hover:bg-indigo-50/50 dark:hover:bg-slate-800/60 cursor-pointer transition-colors"
                          >
                            <td className="py-2 px-2 font-mono font-bold text-indigo-600 dark:text-indigo-400">{doc.docNo}</td>
                            <td className="py-2 px-2">
                              <span className={`inline-block px-2 py-0.5 rounded border text-[10px] font-bold whitespace-nowrap ${meta.badge}`}>
                                {meta.label}
                              </span>
                            </td>
                            <td className="py-2 px-2 font-bold text-slate-900 dark:text-white">{doc.partyName || '-'}</td>
                            <td className="py-2 px-2 font-mono">{doc.dateJalali || '-'}</td>
                            <td className="py-2 px-2 font-mono text-slate-600 dark:text-slate-300">
                              {(doc.items || []).length.toLocaleString('fa-IR')} قلم
                            </td>
                            <td className="py-2 px-2 font-mono tabular-nums text-amber-700 dark:text-amber-300">
                              {canViewFinancialAmounts ? (Number(doc.discountAmount) || 0).toLocaleString('fa-IR') : '—'}
                            </td>
                            <td className="py-2 px-2 font-mono tabular-nums text-sky-700 dark:text-sky-300">
                              {canViewFinancialAmounts ? (Number(doc.taxAmount) || 0).toLocaleString('fa-IR') : '—'}
                            </td>
                            <td className="py-2 px-2 font-mono tabular-nums font-black text-emerald-600 dark:text-emerald-400">
                              {canViewFinancialAmounts ? (Number(doc.netTotalAmount) || 0).toLocaleString('fa-IR') : 'محرمانه'}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>

              {tradeTotalPages > 1 && (
                <div className="flex items-center justify-between pt-2 border-t border-slate-100 dark:border-slate-800 text-xs">
                  <span className="text-slate-500">
                    صفحه {safeTradePage.toLocaleString('fa-IR')} از {tradeTotalPages.toLocaleString('fa-IR')} ({filteredTradeDocs.length.toLocaleString('fa-IR')} فاکتور)
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button type="button" disabled={safeTradePage <= 1} onClick={() => setTradePage(p => Math.max(1, p - 1))} className="min-h-[34px] px-2.5 py-1 rounded-lg border disabled:opacity-40 flex items-center gap-1 cursor-pointer">
                      <ChevronRight size={14} /><span>قبلی</span>
                    </button>
                    <button type="button" disabled={safeTradePage >= tradeTotalPages} onClick={() => setTradePage(p => Math.min(tradeTotalPages, p + 1))} className="min-h-[34px] px-2.5 py-1 rounded-lg border disabled:opacity-40 flex items-center gap-1 cursor-pointer">
                      <span>بعدی</span><ChevronLeft size={14} />
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
