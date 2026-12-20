import React, { useState, useEffect, useMemo } from 'react';
import { RefreshCw, CheckCircle2, Search, ChevronLeft, ChevronRight, CreditCard, BookOpen } from 'lucide-react';
import { apiCall } from '../../services/apiService';
import { User, PaymentOrder } from '../../types';
import {
  ErpCompanySummary,
  ErpSubViewId,
  IndustrialErpState,
  ErpChequeBook,
  ErpTreasuryDoc,
  ErpVoucher,
  getTodayJalali
} from './types';

import { MasterBanksView } from './MasterDataPersonsBanksView';
import { ErpOpenDocumentRequest } from './ErpDocumentInspectorWindow';

interface TreasuryBankingModuleViewProps {
  activeSubView: ErpSubViewId;
  selectedCompany: ErpCompanySummary;
  erpState: IndustrialErpState;
  persistErpState: (nextState: IndustrialErpState, toastText?: string) => Promise<void>;
  currentUser: User;
  openSubViewTab?: (viewId: ErpSubViewId) => void;
  onOpenDocumentWindow?: (req: ErpOpenDocumentRequest) => void;
}

const TREASURY_DOC_TYPE_META: Record<string, { label: string; badge: string }> = {
  RECEIPT_CHEQUE: {
    label: 'رسید چک دریافتی',
    badge: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
  },
  RECEIPT_CASH: {
    label: 'رسید نقد / واریز',
    badge: 'bg-teal-500/15 text-teal-700 dark:text-teal-300 border-teal-500/30'
  },
  PAYMENT_CHEQUE: {
    label: 'چک پرداختی',
    badge: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30'
  },
  PAYMENT_WIRE: {
    label: 'پرداخت حواله / نقد',
    badge: 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border-indigo-500/30'
  }
};

const CHEQUE_STATUS_META: Record<string, { label: string; badge: string }> = {
  IN_VAULT: { label: 'نزد صندوق', badge: 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300' },
  IN_BANK_COLLECTION: { label: 'در جریان وصول', badge: 'bg-sky-100 dark:bg-sky-900/50 text-sky-700 dark:text-sky-300' },
  CLEARED: { label: 'وصول‌شده', badge: 'bg-emerald-100 dark:bg-emerald-900/50 text-emerald-700 dark:text-emerald-300' },
  ENDORSED: { label: 'واگذار / خرج‌شده', badge: 'bg-purple-100 dark:bg-purple-900/50 text-purple-700 dark:text-purple-300' },
  BOUNCED: { label: 'برگشتی', badge: 'bg-rose-100 dark:bg-rose-900/50 text-rose-700 dark:text-rose-300' },
  ISSUED: { label: 'صادرشده', badge: 'bg-amber-100 dark:bg-amber-900/50 text-amber-700 dark:text-amber-300' }
};

const PAGE_SIZE = 50;

export const TreasuryBankingModuleView: React.FC<TreasuryBankingModuleViewProps> = ({
  activeSubView,
  selectedCompany,
  erpState,
  persistErpState,
  currentUser,
  openSubViewTab,
  onOpenDocumentWindow
}) => {
  const bankAccounts = useMemo(() => erpState.bankAccounts || [], [erpState.bankAccounts]);
  const chequeBooks = useMemo(() => erpState.chequeBooks || [], [erpState.chequeBooks]);
  const treasuryDocs = useMemo(() => erpState.treasuryDocs || [], [erpState.treasuryDocs]);
  const parties = useMemo(() => erpState.parties || [], [erpState.parties]);

  const [newChequebookForm, setNewChequebookForm] = useState({
    bankAccountId: bankAccounts[0]?.id || '',
    series: '1405/B',
    fromSerial: '985501',
    toSerial: '985525',
    leavesCount: 25
  });
  const [chequebookSearch, setChequebookSearch] = useState('');

  useEffect(() => {
    if (!newChequebookForm.bankAccountId && bankAccounts.length > 0) {
      setNewChequebookForm(prev => ({ ...prev, bankAccountId: bankAccounts[0].id }));
    }
  }, [bankAccounts, newChequebookForm.bankAccountId]);

  const [treasuryForm, setTreasuryForm] = useState({
    docType: 'RECEIPT_CHEQUE' as ErpTreasuryDoc['docType'],
    partyName: '',
    partyCode: '',
    bankName: bankAccounts[0]?.bankName || 'بانک ملت',
    sayadiId: '',
    chequeSerial: '',
    dueDateJalali: getTodayJalali(),
    amountRials: 0,
    description: ''
  });

  // Archive search, filter & pagination (handles thousands of converted Sayan cheques/cash docs smoothly)
  const [searchQuery, setSearchQuery] = useState('');
  const [filterDocType, setFilterDocType] = useState<string>('ALL');
  const [filterChequeStatus, setFilterChequeStatus] = useState<string>('ALL');
  const [currentPage, setCurrentPage] = useState<number>(1);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, filterDocType, filterChequeStatus, activeSubView]);

  const treasurySummary = useMemo(() => {
    let totalReceipts = 0;
    let totalPayments = 0;
    let inVaultCount = 0;
    let inCollectionCount = 0;
    let bouncedCount = 0;
    for (const td of treasuryDocs) {
      const amt = Number(td.amountRials) || 0;
      if (String(td.docType || '').startsWith('RECEIPT')) {
        totalReceipts += amt;
      } else {
        totalPayments += amt;
      }
      if (td.chequeStatus === 'IN_VAULT') inVaultCount++;
      else if (td.chequeStatus === 'IN_BANK_COLLECTION') inCollectionCount++;
      else if (td.chequeStatus === 'BOUNCED') bouncedCount++;
    }
    return {
      totalCount: treasuryDocs.length,
      totalReceipts,
      totalPayments,
      inVaultCount,
      inCollectionCount,
      bouncedCount
    };
  }, [treasuryDocs]);

  const filteredTreasuryDocs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return treasuryDocs.filter(td => {
      if (activeSubView === 'trs_cheque_ops' && !String(td.docType || '').includes('CHEQUE') && !td.chequeSerial && !td.sayadiId) {
        return false;
      }
      if (filterDocType !== 'ALL' && td.docType !== filterDocType) return false;
      if (filterChequeStatus !== 'ALL' && (td.chequeStatus || 'CLEARED') !== filterChequeStatus) return false;
      if (!q) return true;
      const hay = `${td.docNo || ''} ${td.partyName || ''} ${td.partyCode || ''} ${td.bankName || ''} ${td.sayadiId || ''} ${td.chequeSerial || ''} ${td.voucherNo || ''} ${td.description || ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [treasuryDocs, searchQuery, filterDocType, filterChequeStatus, activeSubView]);

  const totalPages = Math.max(1, Math.ceil(filteredTreasuryDocs.length / PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);
  const pagedTreasuryDocs = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return filteredTreasuryDocs.slice(start, start + PAGE_SIZE);
  }, [filteredTreasuryDocs, safePage]);

  const filteredChequeBooks = useMemo(() => {
    const q = chequebookSearch.trim().toLowerCase();
    if (!q) return chequeBooks;
    return chequeBooks.filter(cb =>
      `${cb.bankName || ''} ${cb.series || ''} ${cb.fromSerial || ''} ${cb.toSerial || ''}`.toLowerCase().includes(q)
    );
  }, [chequeBooks, chequebookSearch]);

  // Live Delkam Payment Orders for cross-module bridge
  const [delkamPaymentOrders, setDelkamPaymentOrders] = useState<PaymentOrder[]>([]);
  const [loadingOrders, setLoadingOrders] = useState<boolean>(false);

  const fetchDelkamOrders = async () => {
    try {
      setLoadingOrders(true);
      const list = await apiCall<PaymentOrder[]>('/orders');
      if (Array.isArray(list)) {
        setDelkamPaymentOrders(list.slice(0, 25));
      }
    } catch {
      // ignore if user lacks permission
    } finally {
      setLoadingOrders(false);
    }
  };

  useEffect(() => {
    if (activeSubView === 'trs_archive' || activeSubView === 'trs_doc_new') {
      fetchDelkamOrders();
    }
  }, [activeSubView]);

  const handleConvertDelkamPaymentOrderToVoucher = async (order: PaymentOrder) => {
    const voucherNo = erpState.nextVoucherNo || 1002;
    const docNo = `TRS-DLK-${order.trackingNumber}`;
    const newTrs: ErpTreasuryDoc = {
      id: `trs_dlk_${order.id}_${Date.now()}`,
      docNo,
      docType: 'PAYMENT_WIRE',
      dateJalali: order.date || getTodayJalali(),
      partyName: order.payee || 'ذینفع دستور پرداخت',
      partyCode: '210101',
      bankName: order.payingCompany || selectedCompany.name,
      amountRials: Number(order.totalAmount) || 0,
      voucherNo,
      description: `سند خزانه بابت دستور پرداخت دلکام #${order.trackingNumber} — ${order.description || ''}`
    };
    const vch: ErpVoucher = {
      id: `vch_dlk_${order.id}_${Date.now()}`,
      voucherNo,
      dateJalali: getTodayJalali(),
      type: 'TREASURY',
      status: 'FINALIZED',
      description: `سند حسابداری دستور پرداخت دلکام #${order.trackingNumber} در وجه ${order.payee}`,
      referenceId: String(order.id),
      createdBy: currentUser.fullName,
      createdAt: Date.now(),
      lines: [
        {
          id: `vl_${Date.now()}_1`,
          accountCode: '210101',
          accountTitle: 'حساب‌های پرداختنی تجاری',
          tafziliName: order.payee || 'ذینفع دستور پرداخت',
          debit: Number(order.totalAmount) || 0,
          credit: 0,
          description: `تسویه بابت دستور پرداخت #${order.trackingNumber} (${order.description || ''})`
        },
        {
          id: `vl_${Date.now()}_2`,
          accountCode: '110101',
          accountTitle: 'بانک عامل پرداخت',
          tafziliName: order.payingCompany || selectedCompany.name,
          debit: 0,
          credit: Number(order.totalAmount) || 0,
          description: `پرداخت دستور پرداخت دلکام #${order.trackingNumber}`
        }
      ]
    };

    await persistErpState(
      {
        ...erpState,
        treasuryDocs: [newTrs, ...treasuryDocs],
        vouchers: [vch, ...(erpState.vouchers || [])],
        nextVoucherNo: voucherNo + 1
      },
      `دستور پرداخت دلکام #${order.trackingNumber} به سند خزانه ${docNo} و سند حسابداری #${voucherNo} تبدیل شد.`
    );
  };

  if (activeSubView === 'trs_banks') {
    return (
      <div className="flex-1 min-h-0 h-full overflow-hidden flex flex-col">
        <MasterBanksView
          selectedCompany={selectedCompany}
          erpState={erpState}
          persistErpState={persistErpState}
          currentUser={currentUser}
          openSubViewTab={openSubViewTab}
        />
      </div>
    );
  }

  return (
    <div className="flex-1 min-h-0 h-full block overflow-y-auto overflow-x-hidden overscroll-y-contain touch-pan-y p-2.5 sm:p-4 pb-24 lg:pb-10 space-y-4 custom-scrollbar">
      {activeSubView === 'trs_chequebooks' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-5 bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
            <h3 className="font-black text-sm flex items-center gap-2 text-slate-900 dark:text-white">
              <BookOpen size={16} className="text-indigo-600 shrink-0" />
              <span>معرفی دسته‌چک صیادی جدید</span>
            </h3>
            <div className="grid grid-cols-2 gap-2.5 text-xs">
              <div className="col-span-2 space-y-1">
                <label className="text-[11px] font-bold text-slate-600 dark:text-slate-400">حساب بانکی مرتبط</label>
                <select
                  value={newChequebookForm.bankAccountId}
                  onChange={e => setNewChequebookForm({ ...newChequebookForm, bankAccountId: e.target.value })}
                  className="w-full min-h-[40px] px-3 py-2 rounded-lg border bg-slate-50 dark:bg-slate-800 font-bold"
                >
                  {bankAccounts.length === 0 && <option value="">ابتدا حساب بانکی تعریف کنید</option>}
                  {bankAccounts.map(b => (
                    <option key={b.id} value={b.id}>
                      {b.bankName} {b.accountNo ? `(${b.accountNo})` : ''}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-[11px] font-bold text-slate-600 dark:text-slate-400">سری دسته‌چک</label>
                <input
                  type="text"
                  value={newChequebookForm.series}
                  onChange={e => setNewChequebookForm({ ...newChequebookForm, series: e.target.value })}
                  placeholder="مثلاً 1405/B"
                  className="w-full min-h-[40px] px-3 py-2 rounded-lg border bg-slate-50 dark:bg-slate-800 font-mono"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] font-bold text-slate-600 dark:text-slate-400">تعداد برگ</label>
                <input
                  type="number"
                  value={newChequebookForm.leavesCount}
                  onChange={e => setNewChequebookForm({ ...newChequebookForm, leavesCount: Math.max(1, parseInt(e.target.value, 10) || 25) })}
                  placeholder="25"
                  className="w-full min-h-[40px] px-3 py-2 rounded-lg border bg-slate-50 dark:bg-slate-800 font-mono"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] font-bold text-slate-600 dark:text-slate-400">از سریال</label>
                <input
                  type="text"
                  value={newChequebookForm.fromSerial}
                  onChange={e => setNewChequebookForm({ ...newChequebookForm, fromSerial: e.target.value })}
                  placeholder="از سریال"
                  className="w-full min-h-[40px] px-3 py-2 rounded-lg border bg-slate-50 dark:bg-slate-800 font-mono"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] font-bold text-slate-600 dark:text-slate-400">تا سریال</label>
                <input
                  type="text"
                  value={newChequebookForm.toSerial}
                  onChange={e => setNewChequebookForm({ ...newChequebookForm, toSerial: e.target.value })}
                  placeholder="تا سریال"
                  className="w-full min-h-[40px] px-3 py-2 rounded-lg border bg-slate-50 dark:bg-slate-800 font-mono"
                />
              </div>
            </div>
            <button
              type="button"
              onClick={async () => {
                const bnk = bankAccounts.find(b => b.id === newChequebookForm.bankAccountId);
                const cb: ErpChequeBook = {
                  id: `cb_${Date.now()}`,
                  bankAccountId: newChequebookForm.bankAccountId || bnk?.id || 'bnk_default',
                  bankName: bnk?.bankName || 'بانک عامل',
                  series: newChequebookForm.series || '1405',
                  fromSerial: newChequebookForm.fromSerial,
                  toSerial: newChequebookForm.toSerial,
                  leavesCount: Number(newChequebookForm.leavesCount) || 25,
                  usedLeaves: 0,
                  status: 'ACTIVE'
                };
                await persistErpState(
                  { ...erpState, chequeBooks: [cb, ...chequeBooks] },
                  'دسته‌چک جدید ثبت گردید.'
                );
              }}
              className="w-full min-h-[42px] py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-black text-xs cursor-pointer transition-colors"
            >
              ثبت دسته‌چک
            </button>
          </div>

          <div className="lg:col-span-7 bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <h3 className="font-black text-sm text-slate-900 dark:text-white">
                فهرست دسته‌چک‌ها ({chequeBooks.length.toLocaleString('fa-IR')})
              </h3>
              <div className="relative w-full sm:w-56">
                <Search size={14} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={chequebookSearch}
                  onChange={e => setChequebookSearch(e.target.value)}
                  placeholder="جستجوی بانک، سری، سریال..."
                  className="w-full pr-8 pl-3 py-1.5 rounded-lg border text-xs bg-slate-50 dark:bg-slate-800"
                />
              </div>
            </div>
            {filteredChequeBooks.length === 0 ? (
              <div className="text-center py-8 text-xs text-slate-500 border border-dashed rounded-xl">
                دسته‌چکی یافت نشد.
              </div>
            ) : (
              <div className="space-y-2 max-h-[520px] overflow-y-auto">
                {filteredChequeBooks.map(cb => {
                  const totalL = Number(cb.leavesCount) || 0;
                  const usedL = Number(cb.usedLeaves) || 0;
                  const remL = Math.max(0, totalL - usedL);
                  return (
                    <div key={cb.id} className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 flex flex-wrap justify-between items-center gap-2 text-xs">
                      <div className="space-y-0.5">
                        <div className="font-black text-slate-900 dark:text-white flex items-center gap-1.5">
                          <CreditCard size={13} className="text-indigo-500 shrink-0" />
                          <span>{cb.bankName} — سری {cb.series}</span>
                        </div>
                        <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                          سریال {cb.fromSerial} تا {cb.toSerial} ({totalL.toLocaleString('fa-IR')} برگی)
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <span className="px-2 py-1 rounded-lg bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 font-bold">
                          مصرف‌شده: {usedL.toLocaleString('fa-IR')}
                        </span>
                        <span className={`px-2 py-1 rounded-lg font-bold ${remL > 0 ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300' : 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-400'}`}>
                          مانده: {remL.toLocaleString('fa-IR')}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {(activeSubView === 'trs_doc_new' || activeSubView === 'trs_cheque_ops' || activeSubView === 'trs_archive') && (
        <div className="space-y-4">
          {/* KPI Summary Bar */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3">
              <div className="text-[10px] font-bold text-slate-500">کل اسناد خزانه</div>
              <div className="text-sm font-black font-mono tabular-nums text-slate-900 dark:text-white mt-0.5">
                {treasurySummary.totalCount.toLocaleString('fa-IR')}
              </div>
            </div>
            <div className="rounded-xl border border-emerald-200/70 dark:border-emerald-900/60 bg-white dark:bg-slate-900 p-3">
              <div className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400">جمع دریافتی (ریال)</div>
              <div className="text-xs sm:text-sm font-black font-mono tabular-nums text-emerald-700 dark:text-emerald-300 mt-0.5 truncate">
                {treasurySummary.totalReceipts.toLocaleString('fa-IR')}
              </div>
            </div>
            <div className="rounded-xl border border-amber-200/70 dark:border-amber-900/60 bg-white dark:bg-slate-900 p-3">
              <div className="text-[10px] font-bold text-amber-600 dark:text-amber-400">جمع پرداختی (ریال)</div>
              <div className="text-xs sm:text-sm font-black font-mono tabular-nums text-amber-700 dark:text-amber-300 mt-0.5 truncate">
                {treasurySummary.totalPayments.toLocaleString('fa-IR')}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3">
              <div className="text-[10px] font-bold text-slate-500">چک نزد صندوق</div>
              <div className="text-sm font-black font-mono tabular-nums text-slate-800 dark:text-slate-100 mt-0.5">
                {treasurySummary.inVaultCount.toLocaleString('fa-IR')}
              </div>
            </div>
            <div className="rounded-xl border border-sky-200/70 dark:border-sky-900/60 bg-white dark:bg-slate-900 p-3">
              <div className="text-[10px] font-bold text-sky-600 dark:text-sky-400">در جریان وصول</div>
              <div className="text-sm font-black font-mono tabular-nums text-sky-700 dark:text-sky-300 mt-0.5">
                {treasurySummary.inCollectionCount.toLocaleString('fa-IR')}
              </div>
            </div>
            <div className="rounded-xl border border-rose-200/70 dark:border-rose-900/60 bg-white dark:bg-slate-900 p-3">
              <div className="text-[10px] font-bold text-rose-600 dark:text-rose-400">چک برگشتی</div>
              <div className="text-sm font-black font-mono tabular-nums text-rose-700 dark:text-rose-300 mt-0.5">
                {treasurySummary.bouncedCount.toLocaleString('fa-IR')}
              </div>
            </div>
          </div>

          {activeSubView === 'trs_doc_new' && (
            <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3.5">
              <h3 className="font-black text-sm text-slate-900 dark:text-white">
                صدور سند خزانه‌داری (چک صیادی / واریز نقدی / پرداخت چک و حواله)
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
                <select
                  value={treasuryForm.docType}
                  onChange={e => setTreasuryForm({ ...treasuryForm, docType: e.target.value as any })}
                  className="min-h-[40px] px-3 py-2 rounded-lg border bg-slate-50 dark:bg-slate-800 font-bold"
                >
                  <option value="RECEIPT_CHEQUE">رسید دریافت چک از مشتری</option>
                  <option value="RECEIPT_CASH">رسید دریافت نقد / واریز بانکی</option>
                  <option value="PAYMENT_CHEQUE">صدور چک پرداختنی شرکت</option>
                  <option value="PAYMENT_WIRE">پرداخت حواله بانکی / پایا / ساتنا</option>
                </select>
                <div>
                  <input
                    type="text"
                    list="trs-parties-datalist"
                    value={treasuryForm.partyName}
                    onChange={e => {
                      const val = e.target.value;
                      const found = parties.find(p => p.name === val);
                      setTreasuryForm({
                        ...treasuryForm,
                        partyName: val,
                        partyCode: found?.code || treasuryForm.partyCode
                      });
                    }}
                    placeholder="نام طرف حساب"
                    className="w-full min-h-[40px] px-3 py-2 rounded-lg border bg-slate-50 dark:bg-slate-800 font-bold"
                  />
                  <datalist id="trs-parties-datalist">
                    {parties.slice(0, 300).map(p => (
                      <option key={p.id} value={p.name} />
                    ))}
                  </datalist>
                </div>
                <select
                  value={treasuryForm.bankName}
                  onChange={e => setTreasuryForm({ ...treasuryForm, bankName: e.target.value })}
                  className="min-h-[40px] px-3 py-2 rounded-lg border bg-slate-50 dark:bg-slate-800 font-bold"
                >
                  {bankAccounts.map(b => (
                    <option key={b.id} value={b.bankName}>
                      {b.bankName} {b.accountNo ? `(${b.accountNo})` : ''}
                    </option>
                  ))}
                  {!bankAccounts.some(b => b.bankName === treasuryForm.bankName) && (
                    <option value={treasuryForm.bankName || 'بانک ملت'}>{treasuryForm.bankName || 'بانک ملت'}</option>
                  )}
                </select>
                <input
                  type="number"
                  value={treasuryForm.amountRials || ''}
                  onChange={e => setTreasuryForm({ ...treasuryForm, amountRials: parseFloat(e.target.value) || 0 })}
                  placeholder="مبلغ (ریال)"
                  className="min-h-[40px] px-3 py-2 rounded-lg border bg-slate-50 dark:bg-slate-800 font-mono font-black text-emerald-700"
                />
                <input
                  type="text"
                  value={treasuryForm.chequeSerial}
                  onChange={e => setTreasuryForm({ ...treasuryForm, chequeSerial: e.target.value })}
                  placeholder="سریال چک / شماره فیش"
                  className="min-h-[40px] px-3 py-2 rounded-lg border bg-slate-50 dark:bg-slate-800 font-mono"
                />
                <input
                  type="text"
                  value={treasuryForm.sayadiId}
                  onChange={e => setTreasuryForm({ ...treasuryForm, sayadiId: e.target.value })}
                  placeholder="شناسه ۱۶ رقمی صیادی / پیگیری"
                  className="min-h-[40px] px-3 py-2 rounded-lg border bg-slate-50 dark:bg-slate-800 font-mono"
                />
                <input
                  type="text"
                  value={treasuryForm.dueDateJalali}
                  onChange={e => setTreasuryForm({ ...treasuryForm, dueDateJalali: e.target.value })}
                  placeholder="تاریخ سررسید (1405/09/25)"
                  className="min-h-[40px] px-3 py-2 rounded-lg border bg-slate-50 dark:bg-slate-800 font-mono"
                />
                <input
                  type="text"
                  value={treasuryForm.description}
                  onChange={e => setTreasuryForm({ ...treasuryForm, description: e.target.value })}
                  placeholder="شرح سند خزانه..."
                  className="min-h-[40px] px-3 py-2 rounded-lg border bg-slate-50 dark:bg-slate-800"
                />
              </div>
              <button
                type="button"
                disabled={!treasuryForm.partyName.trim() || treasuryForm.amountRials <= 0}
                onClick={async () => {
                  const voucherNo = erpState.nextVoucherNo || 1002;
                  const docNo = `TRS-405-${302 + treasuryDocs.length}`;
                  const isCheque = String(treasuryForm.docType || '').includes('CHEQUE');
                  const newTrs: ErpTreasuryDoc = {
                    id: `trs_${Date.now()}`,
                    docNo,
                    docType: treasuryForm.docType,
                    dateJalali: getTodayJalali(),
                    partyName: treasuryForm.partyName.trim(),
                    partyCode: treasuryForm.partyCode || '',
                    bankName: treasuryForm.bankName || 'بانک عامل',
                    sayadiId: treasuryForm.sayadiId.trim(),
                    chequeSerial: treasuryForm.chequeSerial.trim(),
                    dueDateJalali: treasuryForm.dueDateJalali || getTodayJalali(),
                    amountRials: Number(treasuryForm.amountRials) || 0,
                    chequeStatus: isCheque
                      ? treasuryForm.docType === 'RECEIPT_CHEQUE'
                        ? 'IN_VAULT'
                        : 'ISSUED'
                      : 'CLEARED',
                    voucherNo,
                    description: treasuryForm.description || `سند خزانه ${docNo} — ${treasuryForm.partyName}`
                  };
                  const isReceipt = String(treasuryForm.docType || '').startsWith('RECEIPT');
                  const vch: ErpVoucher = {
                    id: `vch_${Date.now()}`,
                    voucherNo,
                    dateJalali: getTodayJalali(),
                    type: 'TREASURY',
                    status: 'FINALIZED',
                    description: `سند اتوماتیک خزانه‌داری ${docNo} (${treasuryForm.partyName})`,
                    referenceId: newTrs.id,
                    createdBy: currentUser.fullName,
                    createdAt: Date.now(),
                    lines: [
                      {
                        id: `vl_${Date.now()}_1`,
                        accountCode: isReceipt ? (isCheque ? '110202' : '110101') : '210101',
                        accountTitle: isReceipt ? (isCheque ? 'اسناد دریافتنی نزد صندوق' : 'نقد و بانک') : 'حساب‌های پرداختنی تجاری',
                        tafziliName: isReceipt ? (isCheque ? 'صندوق اسناد دریافتنی' : treasuryForm.bankName) : treasuryForm.partyName,
                        debit: Number(treasuryForm.amountRials) || 0,
                        credit: 0,
                        description: `ثبت بدهکار خزانه ${docNo}`
                      },
                      {
                        id: `vl_${Date.now()}_2`,
                        accountCode: isReceipt ? '110201' : (isCheque ? '210102' : '110101'),
                        accountTitle: isReceipt ? 'حساب‌های دریافتنی تجاری' : (isCheque ? 'اسناد پرداختنی' : 'نقد و بانک'),
                        tafziliName: isReceipt ? treasuryForm.partyName : treasuryForm.bankName,
                        debit: 0,
                        credit: Number(treasuryForm.amountRials) || 0,
                        description: `ثبت بستانکار خزانه ${docNo}`
                      }
                    ]
                  };
                  await persistErpState(
                    {
                      ...erpState,
                      treasuryDocs: [newTrs, ...treasuryDocs],
                      vouchers: [vch, ...(erpState.vouchers || [])],
                      nextVoucherNo: voucherNo + 1
                    },
                    `سند خزانه ${docNo} و سند حسابداری #${voucherNo} صادر شد.`
                  );
                  setTreasuryForm(prev => ({ ...prev, sayadiId: '', chequeSerial: '', amountRials: 0, description: '' }));
                }}
                className="min-h-[42px] px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white font-black text-xs cursor-pointer transition-colors"
              >
                ثبت قطعی سند خزانه و صدور سند حسابداری
              </button>
            </div>
          )}

          {/* Archive / Cheque Operations Table with Search, Filter & Pagination */}
          <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
              <h3 className="font-black text-sm text-slate-900 dark:text-white">
                {activeSubView === 'trs_cheque_ops'
                  ? `عملیات چک‌های دریافتی و پرداختی (${filteredTreasuryDocs.length.toLocaleString('fa-IR')})`
                  : `بایگانی اسناد خزانه و چک‌ها (${filteredTreasuryDocs.length.toLocaleString('fa-IR')})`}
              </h3>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative flex-1 sm:flex-none sm:w-56">
                  <Search size={14} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={e => setSearchQuery(e.target.value)}
                    placeholder="جستجوی طرف‌حساب، صیادی، سریال..."
                    className="w-full min-h-[36px] pr-8 pl-3 py-1.5 rounded-lg border text-xs bg-slate-50 dark:bg-slate-800"
                  />
                </div>
                <select
                  value={filterDocType}
                  onChange={e => setFilterDocType(e.target.value)}
                  className="min-h-[36px] px-2.5 py-1.5 rounded-lg border text-xs font-bold bg-slate-50 dark:bg-slate-800"
                >
                  <option value="ALL">همه انواع سند</option>
                  <option value="RECEIPT_CHEQUE">رسید چک دریافتی</option>
                  <option value="RECEIPT_CASH">رسید نقد / واریز</option>
                  <option value="PAYMENT_CHEQUE">چک پرداختی</option>
                  <option value="PAYMENT_WIRE">پرداخت حواله / نقد</option>
                </select>
                <select
                  value={filterChequeStatus}
                  onChange={e => setFilterChequeStatus(e.target.value)}
                  className="min-h-[36px] px-2.5 py-1.5 rounded-lg border text-xs font-bold bg-slate-50 dark:bg-slate-800"
                >
                  <option value="ALL">همه وضعیت‌ها</option>
                  <option value="IN_VAULT">نزد صندوق</option>
                  <option value="IN_BANK_COLLECTION">در جریان وصول</option>
                  <option value="CLEARED">وصول‌شده</option>
                  <option value="ENDORSED">واگذار / خرج‌شده</option>
                  <option value="BOUNCED">برگشتی</option>
                  <option value="ISSUED">صادرشده</option>
                </select>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-right text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 text-[11px]">
                    <th className="py-2 px-2">شماره سند</th>
                    <th className="py-2 px-2">نوع سند</th>
                    <th className="py-2 px-2">طرف حساب</th>
                    <th className="py-2 px-2">بانک / سریال / صیادی</th>
                    <th className="py-2 px-2">تاریخ / سررسید</th>
                    <th className="py-2 px-2">مبلغ (ریال)</th>
                    <th className="py-2 px-2">وضعیت</th>
                    <th className="py-2 px-2">عملیات چک</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {pagedTreasuryDocs.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-8 text-center text-slate-500">
                        سند خزانه‌ای با این فیلتر یافت نشد.
                      </td>
                    </tr>
                  ) : (
                    pagedTreasuryDocs.map(td => {
                      const typeMeta = TREASURY_DOC_TYPE_META[td.docType] || {
                        label: td.docType || '-',
                        badge: 'bg-slate-100 text-slate-700 border-slate-200'
                      };
                      const statusMeta = CHEQUE_STATUS_META[td.chequeStatus || 'CLEARED'] || {
                        label: td.chequeStatus || 'قطعی',
                        badge: 'bg-blue-50 text-blue-700'
                      };
                      const isChequeRow = String(td.docType || '').includes('CHEQUE') || Boolean(td.chequeSerial || td.sayadiId);
                      return (
                        <tr
                          key={td.id}
                          onClick={() =>
                            onOpenDocumentWindow?.({
                              docType: 'treasury_doc',
                              docId: td.id,
                              title: typeMeta.label,
                              docNumber: td.docNo
                            })
                          }
                          title="کلیک برای باز کردن و ویرایش سند خزانه در پنجره مستقل"
                          className="h-[42px] hover:bg-indigo-50/50 dark:hover:bg-slate-800/60 cursor-pointer transition-colors"
                        >
                          <td className="py-2 px-2">
                            <div className="font-mono font-bold text-indigo-600 dark:text-indigo-400">{td.docNo}</div>
                            {td.voucherNo ? (
                              <div className="text-[10px] font-mono text-slate-500">سند #{td.voucherNo}</div>
                            ) : null}
                          </td>
                          <td className="py-2 px-2">
                            <span className={`inline-block px-2 py-0.5 rounded border text-[10px] font-bold whitespace-nowrap ${typeMeta.badge}`}>
                              {typeMeta.label}
                            </span>
                          </td>
                          <td className="py-2 px-2">
                            <div className="font-bold text-slate-900 dark:text-white">{td.partyName || '-'}</div>
                            {td.description && (
                              <div className="text-[10px] text-slate-500 truncate max-w-[200px]" title={td.description}>
                                {td.description}
                              </div>
                            )}
                          </td>
                          <td className="py-2 px-2 font-mono text-[11px]">
                            <div className="font-sans font-semibold text-slate-800 dark:text-slate-200">{td.bankName || '-'}</div>
                            {(td.chequeSerial || td.sayadiId) && (
                              <div className="text-[10px] text-slate-500">
                                {td.chequeSerial ? `سریال: ${td.chequeSerial}` : ''}
                                {td.chequeSerial && td.sayadiId ? ' | ' : ''}
                                {td.sayadiId ? `صیادی: ${td.sayadiId}` : ''}
                              </div>
                            )}
                          </td>
                          <td className="py-2 px-2 font-mono text-[11px]">
                            <div>{td.dueDateJalali || td.dateJalali || '-'}</div>
                            {td.dueDateJalali && td.dateJalali && td.dueDateJalali !== td.dateJalali && (
                              <div className="text-[10px] text-slate-400">ثبت: {td.dateJalali}</div>
                            )}
                          </td>
                          <td className="py-2 px-2 font-mono tabular-nums font-black text-emerald-600 dark:text-emerald-400">
                            {(Number(td.amountRials) || 0).toLocaleString('fa-IR')}
                          </td>
                          <td className="py-2 px-2">
                            <span className={`px-2 py-0.5 rounded text-[10px] font-bold whitespace-nowrap ${statusMeta.badge}`}>
                              {statusMeta.label}
                            </span>
                          </td>
                          <td className="py-2 px-2">
                            {isChequeRow ? (
                              <div className="flex flex-wrap gap-1">
                                {(['IN_BANK_COLLECTION', 'CLEARED', 'ENDORSED', 'BOUNCED'] as const).map(st => (
                                  <button
                                    key={st}
                                    type="button"
                                    onClick={async e => {
                                      e.stopPropagation();
                                      const nextDocs = treasuryDocs.map(x =>
                                        x.id === td.id ? { ...x, chequeStatus: st } : x
                                      );
                                      await persistErpState(
                                        { ...erpState, treasuryDocs: nextDocs },
                                        `وضعیت چک ${td.docNo} به «${CHEQUE_STATUS_META[st].label}» تغییر یافت.`
                                      );
                                    }}
                                    className={`px-2 py-1 rounded border text-[10px] font-bold cursor-pointer transition-colors ${
                                      td.chequeStatus === st
                                        ? 'bg-indigo-600 text-white border-indigo-600'
                                        : 'border-slate-200 dark:border-slate-700 hover:bg-indigo-50 dark:hover:bg-slate-800'
                                    }`}
                                  >
                                    {st === 'IN_BANK_COLLECTION'
                                      ? 'واگذاری'
                                      : st === 'CLEARED'
                                      ? 'وصول'
                                      : st === 'ENDORSED'
                                      ? 'خرج'
                                      : 'برگشت'}
                                  </button>
                                ))}
                              </div>
                            ) : (
                              <span className="text-[10px] text-slate-400">نقد / حواله</span>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {totalPages > 1 && (
              <div className="flex items-center justify-between pt-2 border-t border-slate-100 dark:border-slate-800 text-xs">
                <span className="text-slate-500">
                  صفحه {safePage.toLocaleString('fa-IR')} از {totalPages.toLocaleString('fa-IR')} ({filteredTreasuryDocs.length.toLocaleString('fa-IR')} سند)
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={safePage <= 1}
                    onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
                    className="min-h-[34px] px-2.5 py-1 rounded-lg border disabled:opacity-40 flex items-center gap-1 cursor-pointer"
                  >
                    <ChevronRight size={14} />
                    <span>قبلی</span>
                  </button>
                  <button
                    type="button"
                    disabled={safePage >= totalPages}
                    onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
                    className="min-h-[34px] px-2.5 py-1 rounded-lg border disabled:opacity-40 flex items-center gap-1 cursor-pointer"
                  >
                    <span>بعدی</span>
                    <ChevronLeft size={14} />
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* LIVE BRIDGE TO DELKAM PAYMENT ORDERS CARTABLE */}
          <div className="bg-white dark:bg-slate-900 rounded-xl border border-indigo-200/80 dark:border-indigo-900/50 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="font-black text-sm text-indigo-800 dark:text-indigo-300">
                  اتصال زنده به کارتابل دستور پرداخت‌های دلکام ({delkamPaymentOrders.length} دستور پرداخت اخیر)
                </h3>
                <p className="text-[11px] text-slate-500">
                  تبدیل مستقیم دستور پرداخت‌های تاییدشده در کارتابل دلکام به سند خزانه‌داری و سند حسابداری این شرکت
                </p>
              </div>
              <button
                type="button"
                onClick={fetchDelkamOrders}
                className="p-2 rounded-lg border hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
              >
                <RefreshCw size={14} className={loadingOrders ? 'animate-spin' : ''} />
              </button>
            </div>

            <div className="overflow-x-auto max-h-72">
              <table className="w-full min-w-[640px] text-right text-xs">
                <thead>
                  <tr className="border-b text-slate-500">
                    <th className="py-2 px-2">شماره پیگیری</th>
                    <th className="py-2 px-2">ذینفع / گیرنده وجه</th>
                    <th className="py-2 px-2">شرح پرداخت</th>
                    <th className="py-2 px-2">مبلغ کل (ریال)</th>
                    <th className="py-2 px-2">وضعیت در کارتابل دلکام</th>
                    <th className="py-2 px-2">ثبت در حسابداری</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {delkamPaymentOrders.map(ord => {
                    const alreadyIssued = (erpState.vouchers || []).some(v => v.referenceId === String(ord.id));
                    return (
                      <tr key={ord.id}>
                        <td className="py-2 px-2 font-mono font-black text-indigo-600">#{ord.trackingNumber}</td>
                        <td className="py-2 px-2 font-bold">{ord.payee}</td>
                        <td className="py-2 px-2 text-slate-500 truncate max-w-[220px]">{ord.description}</td>
                        <td className="py-2 px-2 font-mono font-black text-emerald-600">
                          {(Number(ord.totalAmount) || 0).toLocaleString('fa-IR')}
                        </td>
                        <td className="py-2 px-2">
                          <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px] font-bold">
                            {ord.status}
                          </span>
                        </td>
                        <td className="py-2 px-2">
                          {alreadyIssued ? (
                            <span className="inline-flex items-center gap-1 text-emerald-600 font-black text-[11px]">
                              <CheckCircle2 size={13} />
                              <span>سند صادر شده</span>
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => handleConvertDelkamPaymentOrderToVoucher(ord)}
                              className="px-2.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-[10px] cursor-pointer"
                            >
                              صدور سند خزانه و حسابداری
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
