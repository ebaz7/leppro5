import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Edit3,
  Lock,
  Plus,
  Save,
  ShieldCheck,
  Trash2,
  X
} from 'lucide-react';
import { User } from '../../types';
import { IndustrialErpState } from './types';

export type ErpDocumentWindowType =
  | 'voucher'
  | 'warehouse_doc'
  | 'trade_doc'
  | 'sales_order'
  | 'remittance'
  | 'treasury_doc'
  | 'production_voucher'
  | 'payroll_slip';

export interface ErpOpenDocumentRequest {
  docType: ErpDocumentWindowType;
  docId: string;
  title?: string;
  docNumber?: string;
  initialMode?: 'view' | 'edit';
}

interface ErpDocumentInspectorWindowProps {
  docType: ErpDocumentWindowType;
  docId: string;
  erpState: IndustrialErpState;
  currentUser: User;
  canEditSyncedDocuments: boolean;
  canViewFinancialAmounts: boolean;
  initialMode?: 'view' | 'edit';
  persistErpState: (nextState: IndustrialErpState, successToast?: string) => Promise<void>;
  showToast: (type: 'success' | 'error', text: string) => void;
  onClose: () => void;
}

const COLLECTION_KEY_BY_DOC_TYPE: Record<ErpDocumentWindowType, keyof IndustrialErpState> = {
  voucher: 'vouchers',
  warehouse_doc: 'warehouseDocuments',
  trade_doc: 'tradeDocs',
  sales_order: 'salesOrders',
  remittance: 'remittances',
  treasury_doc: 'treasuryDocs',
  production_voucher: 'productionVouchers',
  payroll_slip: 'payrollSlips'
};

const STAGE_KEY_BY_DOC_TYPE: Record<ErpDocumentWindowType, string> = {
  voucher: 'accounting',
  warehouse_doc: 'warehouse_docs',
  trade_doc: 'sales_orders_trade',
  sales_order: 'sales_orders_trade',
  remittance: 'sales_orders_trade',
  treasury_doc: 'treasury_cheques',
  production_voucher: 'production',
  payroll_slip: 'payroll_fixed_assets'
};

const DOC_TYPE_LABELS: Record<ErpDocumentWindowType, string> = {
  voucher: 'سند حسابداری',
  warehouse_doc: 'سند انبار',
  trade_doc: 'فاکتور خرید و فروش',
  sales_order: 'سفارش فروش',
  remittance: 'حواله فروش و خروج',
  treasury_doc: 'سند خزانه‌داری و چک',
  production_voucher: 'سند عملکرد خط تولید',
  payroll_slip: 'فیش حقوق و دستمزد'
};

const fmtNum = (n: any) => {
  const num = Number(n || 0);
  return Number.isFinite(num) ? num.toLocaleString('fa-IR') : '۰';
};

export const ErpDocumentInspectorWindow: React.FC<ErpDocumentInspectorWindowProps> = ({
  docType,
  docId,
  erpState,
  currentUser,
  canEditSyncedDocuments,
  canViewFinancialAmounts,
  initialMode = 'view',
  persistErpState,
  showToast,
  onClose
}) => {
  const collectionKey = COLLECTION_KEY_BY_DOC_TYPE[docType];

  const sourceDoc = useMemo<any>(() => {
    const list = (erpState as any)?.[collectionKey];
    if (!Array.isArray(list)) return null;
    return list.find((item: any) => String(item?.id) === String(docId)) || null;
  }, [erpState, collectionKey, docId]);

  const isSyncedFromSayan = useMemo(() => {
    if (!sourceDoc) return false;
    return Boolean(sourceDoc.sayanSource) || String(sourceDoc.id || '').includes('_sayan_');
  }, [sourceDoc]);

  const canEditThisDoc = isSyncedFromSayan ? canEditSyncedDocuments : true;

  const [mode, setMode] = useState<'view' | 'edit'>(() =>
    initialMode === 'edit' && canEditThisDoc ? 'edit' : 'view'
  );
  const [draft, setDraft] = useState<any>(() => (sourceDoc ? JSON.parse(JSON.stringify(sourceDoc)) : null));
  const [saving, setSaving] = useState(false);

  const stageWritebackEnabled = useMemo(() => {
    const stageKey = STAGE_KEY_BY_DOC_TYPE[docType];
    return Boolean((erpState?.cutoverConfig as any)?.sayanTenStageLiveSync?.stages?.[stageKey]?.writebackEnabled);
  }, [erpState, docType]);

  const startEditing = () => {
    if (!sourceDoc) return;
    if (!canEditThisDoc) {
      showToast('error', 'ویرایش اسناد همگام‌شده از سایان نیازمند مجوز «ویرایش اسناد سایان» است.');
      return;
    }
    setDraft(JSON.parse(JSON.stringify(sourceDoc)));
    setMode('edit');
  };

  const cancelEditing = () => {
    if (sourceDoc) setDraft(JSON.parse(JSON.stringify(sourceDoc)));
    setMode('view');
  };

  const handleSave = async () => {
    if (!sourceDoc || !draft) return;
    if (!canEditThisDoc) {
      showToast('error', 'شما مجوز ویرایش اسناد همگام‌شده از سایان را ندارید.');
      return;
    }

    // Balance validation for accounting vouchers
    if (docType === 'voucher') {
      const lines = Array.isArray(draft.lines) ? draft.lines : [];
      if (lines.length === 0) {
        showToast('error', 'سند حسابداری باید حداقل یک ردیف داشته باشد.');
        return;
      }
      const totalDebit = lines.reduce((s: number, l: any) => s + (Number(l.debit) || 0), 0);
      const totalCredit = lines.reduce((s: number, l: any) => s + (Number(l.credit) || 0), 0);
      if (Math.abs(totalDebit - totalCredit) > 1) {
        showToast('error', `سند تراز نیست! اختلاف بدهکار و بستانکار: ${fmtNum(Math.abs(totalDebit - totalCredit))} ریال`);
        return;
      }
      draft.totalDebit = totalDebit;
      draft.totalCredit = totalCredit;
    }

    // Auto-recompute totals for trade docs / warehouse docs / orders / payroll
    if (docType === 'trade_doc' && Array.isArray(draft.items)) {
      draft.items = draft.items.map((it: any) => {
        const qty = Number(it.qty ?? it.quantity ?? it.weightKg ?? 0) || 0;
        const unitPrice = Number(it.unitPrice || 0) || 0;
        return {
          ...it,
          ...(it.qty !== undefined ? { qty } : { quantity: qty }),
          totalPrice: Math.round(qty * unitPrice)
        };
      });
      const grossTotal = draft.items.reduce((s: number, it: any) => s + (Number(it.totalPrice) || 0), 0);
      const disc = Number(draft.discountAmount || 0) || 0;
      const tax = Number(draft.taxAmount || 0) || 0;
      draft.netTotalAmount = Math.max(0, grossTotal - disc + tax);
      draft.totalAmount = draft.netTotalAmount;
    }

    if (docType === 'payroll_slip') {
      const gross = Number(draft.grossPayRials ?? draft.baseSalary ?? 0);
      const ins = Number(draft.insuranceEmployeeRials ?? draft.insuranceEmployee ?? 0);
      const tax = Number(draft.taxRials ?? draft.tax ?? 0);
      const net = Math.max(0, gross - ins - tax);
      draft.grossPayRials = gross;
      draft.insuranceEmployeeRials = ins;
      draft.taxRials = tax;
      draft.netPayableRials = net;
      draft.netPayable = net;
    }

    const updatedDoc = {
      ...draft,
      locallyModifiedAt: new Date().toISOString(),
      locallyModifiedBy: currentUser.fullName || currentUser.username || 'کاربر سیستم',
      ...(isSyncedFromSayan
        ? { sayanWritebackStatus: stageWritebackEnabled ? 'QUEUED' : 'PENDING_RULE_APPROVAL' }
        : {})
    };

    const currentList = Array.isArray((erpState as any)?.[collectionKey]) ? (erpState as any)[collectionKey] : [];
    const nextList = currentList.map((rec: any) => (String(rec?.id) === String(docId) ? updatedDoc : rec));
    const nextState: IndustrialErpState = {
      ...erpState,
      [collectionKey]: nextList
    };

    try {
      setSaving(true);
      await persistErpState(
        nextState,
        isSyncedFromSayan
          ? 'تغییرات سند در دلکام ذخیره و در برابر همگام‌سازی زنده محافظت شد.'
          : 'تغییرات سند با موفقیت ذخیره شد.'
      );
      setMode('view');
    } catch {
      // persistErpState already displays error toast
    } finally {
      setSaving(false);
    }
  };

  if (!sourceDoc) {
    return (
      <div className="p-8 text-center space-y-3">
        <div className="text-sm font-black text-slate-800 dark:text-slate-100">سند مورد نظر یافت نشد</div>
        <p className="text-xs text-slate-500">احتمالاً این سند حذف شده یا در شرکت دیگری قرار دارد.</p>
        <button
          type="button"
          onClick={onClose}
          className="px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-bold cursor-pointer"
        >
          بستن پنجره
        </button>
      </div>
    );
  }

  const doc = mode === 'edit' && draft ? draft : sourceDoc;
  const docNumber =
    doc.voucherNo ||
    doc.docNo ||
    doc.docNumber ||
    doc.invoiceNo ||
    doc.orderNo ||
    doc.remittanceNo ||
    doc.slipNo ||
    doc.code ||
    String(doc.id).slice(-8);
  const docDate = doc.dateJalali || doc.date || doc.issueDateJalali || doc.yearMonth || doc.monthJalali || '—';

  return (
    <div className="flex flex-col h-full min-h-0 bg-white dark:bg-slate-900 text-right" dir="rtl">
      {/* Sub-header Action Bar */}
      <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 flex-wrap min-w-0">
          <span className="text-xs font-black text-slate-900 dark:text-white">
            {DOC_TYPE_LABELS[docType]} شماره <span className="font-mono tabular-nums">{docNumber}</span>
          </span>
          <span className="text-[11px] text-slate-400">·</span>
          <span className="text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-300">{docDate}</span>
          {isSyncedFromSayan && (
            <span className="text-[11px] font-bold text-indigo-700 dark:text-indigo-300">
              · منبع: سایان
            </span>
          )}
          {doc.locallyModifiedAt && (
            <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 dark:text-emerald-400">
              <ShieldCheck size={13} />
              <span>
                ویرایش داخلی ({doc.sayanWritebackStatus === 'QUEUED' ? 'آماده ارسال به سایان' : 'در انتظار تایید روال سایان'})
              </span>
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {mode === 'view' ? (
            canEditThisDoc ? (
              <button
                type="button"
                onClick={startEditing}
                className="min-h-[36px] px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-indigo-600 dark:hover:bg-indigo-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <Edit3 size={13} />
                <span>ویرایش سند</span>
              </button>
            ) : (
              <div
                className="min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 text-[11px] font-bold flex items-center gap-1.5"
                title="برای ویرایش اسناد همگام‌شده از سایان، مجوز «ویرایش اسناد سایان» را از مدیر سیستم دریافت کنید"
              >
                <Lock size={12} />
                <span>فقط مشاهده (ویرایش نیازمند دسترسی)</span>
              </div>
            )
          ) : (
            <>
              <button
                type="button"
                disabled={saving}
                onClick={cancelEditing}
                className="min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-bold flex items-center gap-1 cursor-pointer"
              >
                <X size={13} />
                <span>انصراف</span>
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={handleSave}
                className="min-h-[36px] px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Save size={13} />
                <span>{saving ? 'در حال ذخیره...' : 'ذخیره تغییرات'}</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Scrollable Document Body */}
      <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-5">
        {/* VOUCHER (سند حسابداری) */}
        {docType === 'voucher' && (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pb-4 border-b border-slate-100 dark:border-slate-800">
              <div>
                <label className="block text-[11px] font-bold text-slate-500 mb-1">شماره سند</label>
                {mode === 'edit' ? (
                  <input
                    value={doc.voucherNo || ''}
                    onChange={e => setDraft({ ...doc, voucherNo: e.target.value })}
                    className="w-full h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono tabular-nums"
                  />
                ) : (
                  <div className="text-sm font-black font-mono tabular-nums text-slate-900 dark:text-white">{doc.voucherNo || '—'}</div>
                )}
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-500 mb-1">تاریخ سند</label>
                {mode === 'edit' ? (
                  <input
                    value={doc.dateJalali || doc.date || ''}
                    onChange={e => setDraft({ ...doc, dateJalali: e.target.value, date: e.target.value })}
                    className="w-full h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono tabular-nums"
                  />
                ) : (
                  <div className="text-sm font-bold font-mono tabular-nums text-slate-800 dark:text-slate-100">{docDate}</div>
                )}
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-500 mb-1">وضعیت</label>
                {mode === 'edit' ? (
                  <select
                    value={doc.status || 'DRAFT'}
                    onChange={e => setDraft({ ...doc, status: e.target.value })}
                    className="w-full h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-bold"
                  >
                    <option value="DRAFT">موقت</option>
                    <option value="DEFINITIVE">قطعی</option>
                    <option value="CONFIRMED">تایید شده</option>
                  </select>
                ) : (
                  <div className="text-xs font-bold text-slate-700 dark:text-slate-200">{doc.status || 'موقت'}</div>
                )}
              </div>
              <div className="sm:col-span-3">
                <label className="block text-[11px] font-bold text-slate-500 mb-1">شرح سند</label>
                {mode === 'edit' ? (
                  <input
                    value={doc.description || ''}
                    onChange={e => setDraft({ ...doc, description: e.target.value })}
                    className="w-full h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  />
                ) : (
                  <div className="text-xs text-slate-700 dark:text-slate-200 leading-relaxed">{doc.description || '—'}</div>
                )}
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-black text-slate-800 dark:text-slate-100">
                  آرتیکل‌های سند ({Array.isArray(doc.lines) ? doc.lines.length : 0} ردیف)
                </span>
                {mode === 'edit' && (
                  <button
                    type="button"
                    onClick={() =>
                      setDraft({
                        ...doc,
                        lines: [
                          ...(Array.isArray(doc.lines) ? doc.lines : []),
                          {
                            id: `line_${Date.now()}`,
                            accountCode: '',
                            accountName: '',
                            tafsiliName: '',
                            description: doc.description || '',
                            debit: 0,
                            credit: 0
                          }
                        ]
                      })
                    }
                    className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-bold flex items-center gap-1 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <Plus size={13} />
                    <span>افزودن ردیف</span>
                  </button>
                )}
              </div>

              <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto">
                <table className="w-full text-right text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-950 text-[11px] font-bold text-slate-500 border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="px-3 py-2 w-10 text-center">#</th>
                      <th className="px-3 py-2 w-28">کد حساب</th>
                      <th className="px-3 py-2">عنوان حساب / تفصیلی</th>
                      <th className="px-3 py-2">شرح ردیف</th>
                      <th className="px-3 py-2 w-32 text-left">بدهکار (ریال)</th>
                      <th className="px-3 py-2 w-32 text-left">بستانکار (ریال)</th>
                      {mode === 'edit' && <th className="px-2 py-2 w-10"></th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {(Array.isArray(doc.lines) ? doc.lines : []).map((line: any, idx: number) => (
                      <tr key={line.id || idx} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                        <td className="px-3 py-2 text-center font-mono tabular-nums text-slate-400">{idx + 1}</td>
                        <td className="px-3 py-2 font-mono tabular-nums">
                          {mode === 'edit' ? (
                            <input
                              value={line.accountCode || ''}
                              onChange={e => {
                                const next = [...doc.lines];
                                next[idx] = { ...line, accountCode: e.target.value };
                                setDraft({ ...doc, lines: next });
                              }}
                              className="w-full h-8 px-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono"
                            />
                          ) : (
                            line.accountCode || '—'
                          )}
                        </td>
                        <td className="px-3 py-2">
                          {mode === 'edit' ? (
                            <input
                              value={line.accountName || line.accountTitle || ''}
                              onChange={e => {
                                const next = [...doc.lines];
                                next[idx] = { ...line, accountName: e.target.value, accountTitle: e.target.value };
                                setDraft({ ...doc, lines: next });
                              }}
                              className="w-full h-8 px-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                            />
                          ) : (
                            <div>
                              <div className="font-bold text-slate-800 dark:text-slate-100">{line.accountName || line.accountTitle || '—'}</div>
                              {(line.tafziliName || line.tafsiliName || line.tafsiliCode) && (
                                <div className="text-[11px] text-slate-500">
                                  تفصیلی: {line.tafziliName || line.tafsiliName || line.tafsiliCode}
                                </div>
                              )}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-2">
                          {mode === 'edit' ? (
                            <input
                              value={line.description || ''}
                              onChange={e => {
                                const next = [...doc.lines];
                                next[idx] = { ...line, description: e.target.value };
                                setDraft({ ...doc, lines: next });
                              }}
                              className="w-full h-8 px-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                            />
                          ) : (
                            <span className="text-slate-600 dark:text-slate-300">{line.description || '—'}</span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-left font-mono tabular-nums">
                          {mode === 'edit' ? (
                            <input
                              type="number"
                              value={Number(line.debit || 0)}
                              onChange={e => {
                                const next = [...doc.lines];
                                next[idx] = { ...line, debit: Number(e.target.value) || 0 };
                                setDraft({ ...doc, lines: next });
                              }}
                              className="w-full h-8 px-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono text-left"
                            />
                          ) : (
                            <span className="text-emerald-700 dark:text-emerald-400 font-bold">
                              {canViewFinancialAmounts ? fmtNum(line.debit) : '•••'}
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-left font-mono tabular-nums">
                          {mode === 'edit' ? (
                            <input
                              type="number"
                              value={Number(line.credit || 0)}
                              onChange={e => {
                                const next = [...doc.lines];
                                next[idx] = { ...line, credit: Number(e.target.value) || 0 };
                                setDraft({ ...doc, lines: next });
                              }}
                              className="w-full h-8 px-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono text-left"
                            />
                          ) : (
                            <span className="text-rose-700 dark:text-rose-400 font-bold">
                              {canViewFinancialAmounts ? fmtNum(line.credit) : '•••'}
                            </span>
                          )}
                        </td>
                        {mode === 'edit' && (
                          <td className="px-2 py-2 text-center">
                            <button
                              type="button"
                              onClick={() => {
                                const next = doc.lines.filter((_: any, i: number) => i !== idx);
                                setDraft({ ...doc, lines: next });
                              }}
                              className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                            >
                              <Trash2 size={13} />
                            </button>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="bg-slate-50 dark:bg-slate-950 border-t border-slate-200 dark:border-slate-800 font-black">
                    {(() => {
                      const td = (Array.isArray(doc.lines) ? doc.lines : []).reduce((s: number, l: any) => s + (Number(l.debit) || 0), 0);
                      const tc = (Array.isArray(doc.lines) ? doc.lines : []).reduce((s: number, l: any) => s + (Number(l.credit) || 0), 0);
                      const diff = Math.abs(td - tc);
                      return (
                        <tr>
                          <td colSpan={4} className="px-3 py-2.5 text-xs">
                            جمع کل سند
                            {diff > 1 ? (
                              <span className="mr-3 text-rose-600 font-bold">اختلاف تراز: {fmtNum(diff)}</span>
                            ) : (
                              <span className="mr-3 text-emerald-600 font-bold inline-flex items-center gap-1">
                                <CheckCircle2 size={12} /> تراز کامل
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2.5 text-left font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                            {canViewFinancialAmounts ? fmtNum(td) : '•••'}
                          </td>
                          <td className="px-3 py-2.5 text-left font-mono tabular-nums text-rose-700 dark:text-rose-400">
                            {canViewFinancialAmounts ? fmtNum(tc) : '•••'}
                          </td>
                          {mode === 'edit' && <td />}
                        </tr>
                      );
                    })()}
                  </tfoot>
                </table>
              </div>
            </div>
          </>
        )}

        {/* WAREHOUSE DOC / TRADE DOC / SALES ORDER / REMITTANCE */}
        {(docType === 'warehouse_doc' || docType === 'trade_doc' || docType === 'sales_order' || docType === 'remittance') && (() => {
          const itemArrayKey = Array.isArray(doc.docItems) ? 'docItems' : 'items';
          const docRows = Array.isArray(doc[itemArrayKey]) ? doc[itemArrayKey] : [];
          return (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pb-4 border-b border-slate-100 dark:border-slate-800">
              <div>
                <label className="block text-[11px] font-bold text-slate-500 mb-1">شماره سند</label>
                {mode === 'edit' ? (
                  <input
                    value={doc.docNo || doc.docNumber || doc.invoiceNo || doc.orderNo || doc.remittanceNo || ''}
                    onChange={e =>
                      setDraft({
                        ...doc,
                        ...(doc.docNo !== undefined ? { docNo: e.target.value } : {}),
                        ...(doc.docNumber !== undefined ? { docNumber: e.target.value } : {}),
                        ...(doc.invoiceNo !== undefined ? { invoiceNo: e.target.value } : {}),
                        ...(doc.orderNo !== undefined ? { orderNo: e.target.value } : {}),
                        ...(doc.remittanceNo !== undefined ? { remittanceNo: e.target.value } : {})
                      })
                    }
                    className="w-full h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono tabular-nums"
                  />
                ) : (
                  <div className="text-sm font-black font-mono tabular-nums text-slate-900 dark:text-white">{docNumber}</div>
                )}
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-500 mb-1">تاریخ</label>
                {mode === 'edit' ? (
                  <input
                    value={doc.dateJalali || doc.date || ''}
                    onChange={e => setDraft({ ...doc, dateJalali: e.target.value, date: e.target.value })}
                    className="w-full h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono tabular-nums"
                  />
                ) : (
                  <div className="text-sm font-bold font-mono tabular-nums text-slate-800 dark:text-slate-100">{docDate}</div>
                )}
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-500 mb-1">طرف حساب / مشتری / انبار</label>
                {mode === 'edit' ? (
                  <input
                    value={doc.partyName || doc.customerName || doc.counterpartyName || doc.sourceWarehouseName || doc.targetWarehouseName || ''}
                    onChange={e =>
                      setDraft({
                        ...doc,
                        ...(doc.partyName !== undefined ? { partyName: e.target.value } : {}),
                        ...(doc.customerName !== undefined ? { customerName: e.target.value } : {}),
                        ...(doc.counterpartyName !== undefined ? { counterpartyName: e.target.value } : { partyName: e.target.value })
                      })
                    }
                    className="w-full h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  />
                ) : (
                  <div className="text-xs font-bold text-slate-800 dark:text-slate-100">
                    {doc.partyName || doc.customerName || doc.counterpartyName || doc.sourceWarehouseName || doc.targetWarehouseName || '—'}
                  </div>
                )}
              </div>
              <div className="sm:col-span-3">
                <label className="block text-[11px] font-bold text-slate-500 mb-1">توضیحات / شرح</label>
                {mode === 'edit' ? (
                  <textarea
                    rows={2}
                    value={doc.notes || doc.description || ''}
                    onChange={e => setDraft({ ...doc, notes: e.target.value, description: e.target.value })}
                    className="w-full p-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  />
                ) : (
                  <div className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">{doc.notes || doc.description || '—'}</div>
                )}
              </div>
            </div>

            {docRows.length > 0 && (
              <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto">
                <table className="w-full text-right text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-950 text-[11px] font-bold text-slate-500 border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="px-3 py-2 w-10 text-center">#</th>
                      <th className="px-3 py-2 w-28">کد کالا</th>
                      <th className="px-3 py-2">شرح کالا</th>
                      <th className="px-3 py-2 w-28 text-center">مقدار / وزن</th>
                      {canViewFinancialAmounts && <th className="px-3 py-2 w-32 text-left">فی (ریال)</th>}
                      {canViewFinancialAmounts && <th className="px-3 py-2 w-36 text-left">مبلغ کل (ریال)</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {docRows.map((it: any, idx: number) => (
                      <tr key={it.id || idx} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                        <td className="px-3 py-2 text-center font-mono tabular-nums text-slate-400">{idx + 1}</td>
                        <td className="px-3 py-2 font-mono tabular-nums">{it.itemCode || it.code || '—'}</td>
                        <td className="px-3 py-2 font-bold text-slate-800 dark:text-slate-100">
                          {it.itemName || it.name || '—'}
                        </td>
                        <td className="px-3 py-2 text-center font-mono tabular-nums">
                          {mode === 'edit' ? (
                            <input
                              type="number"
                              step="0.01"
                              value={Number(it.qty ?? it.quantity ?? it.netWeightKg ?? it.weightKg ?? 0)}
                              onChange={e => {
                                const val = Number(e.target.value) || 0;
                                const next = [...docRows];
                                next[idx] = {
                                  ...it,
                                  ...(it.qty !== undefined ? { qty: val } : {}),
                                  ...(it.quantity !== undefined ? { quantity: val } : {}),
                                  ...(it.netWeightKg !== undefined ? { netWeightKg: val } : {}),
                                  ...(it.weightKg !== undefined ? { weightKg: val } : {}),
                                  ...(it.qty === undefined && it.quantity === undefined && it.netWeightKg === undefined && it.weightKg === undefined
                                    ? { qty: val }
                                    : {})
                                };
                                setDraft({ ...doc, [itemArrayKey]: next });
                              }}
                              className="w-24 h-8 px-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono text-center"
                            />
                          ) : (
                            fmtNum(it.qty ?? it.quantity ?? it.netWeightKg ?? it.weightKg ?? 0)
                          )}
                        </td>
                        {canViewFinancialAmounts && (
                          <td className="px-3 py-2 text-left font-mono tabular-nums">
                            {mode === 'edit' ? (
                              <input
                                type="number"
                                value={Number(it.unitPrice || 0)}
                                onChange={e => {
                                  const next = [...docRows];
                                  next[idx] = { ...it, unitPrice: Number(e.target.value) || 0 };
                                  setDraft({ ...doc, [itemArrayKey]: next });
                                }}
                                className="w-28 h-8 px-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono text-left"
                              />
                            ) : (
                              fmtNum(it.unitPrice || 0)
                            )}
                          </td>
                        )}
                        {canViewFinancialAmounts && (
                          <td className="px-3 py-2 text-left font-mono tabular-nums font-bold text-slate-900 dark:text-white">
                            {fmtNum(it.totalPrice ?? Math.round((Number(it.qty ?? it.quantity ?? it.weightKg ?? 0) || 0) * (Number(it.unitPrice) || 0)))}
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
          );
        })()}

        {/* TREASURY DOC (خزانه و چک) */}
        {docType === 'treasury_doc' && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-[11px] font-bold text-slate-500 mb-1">شماره سند خزانه</label>
              <div className="text-sm font-black font-mono tabular-nums text-slate-900 dark:text-white">{docNumber}</div>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-500 mb-1">تاریخ</label>
              {mode === 'edit' ? (
                <input
                  value={doc.dateJalali || doc.date || ''}
                  onChange={e => setDraft({ ...doc, dateJalali: e.target.value, date: e.target.value })}
                  className="w-full h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono"
                />
              ) : (
                <div className="text-sm font-bold font-mono tabular-nums">{docDate}</div>
              )}
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-500 mb-1">طرف حساب</label>
              {mode === 'edit' ? (
                <input
                  value={doc.partyName || ''}
                  onChange={e => setDraft({ ...doc, partyName: e.target.value })}
                  className="w-full h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                />
              ) : (
                <div className="text-xs font-bold text-slate-800 dark:text-slate-100">{doc.partyName || '—'}</div>
              )}
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-500 mb-1">مبلغ (ریال)</label>
              {mode === 'edit' ? (
                <input
                  type="number"
                  value={Number(doc.amountRials ?? doc.amount ?? 0)}
                  onChange={e => {
                    const v = Number(e.target.value) || 0;
                    setDraft({ ...doc, amountRials: v, amount: v });
                  }}
                  className="w-full h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono"
                />
              ) : (
                <div className="text-sm font-black font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                  {canViewFinancialAmounts ? `${fmtNum(doc.amountRials ?? doc.amount)} ریال` : '•••'}
                </div>
              )}
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-500 mb-1">شماره چک / شناسه صیادی</label>
              {mode === 'edit' ? (
                <input
                  value={doc.chequeSerial || doc.chequeNo || doc.sayadiId || ''}
                  onChange={e => setDraft({ ...doc, chequeSerial: e.target.value, chequeNo: e.target.value })}
                  className="w-full h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono"
                />
              ) : (
                <div className="text-xs font-mono tabular-nums text-slate-700 dark:text-slate-200">
                  {doc.chequeSerial || doc.chequeNo || '—'} {doc.sayadiId ? `· صیادی: ${doc.sayadiId}` : ''}
                </div>
              )}
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-500 mb-1">سررسید</label>
              {mode === 'edit' ? (
                <input
                  value={doc.dueDateJalali || doc.dueDate || ''}
                  onChange={e => setDraft({ ...doc, dueDateJalali: e.target.value, dueDate: e.target.value })}
                  className="w-full h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono"
                />
              ) : (
                <div className="text-xs font-mono tabular-nums">{doc.dueDateJalali || doc.dueDate || '—'}</div>
              )}
            </div>
            <div className="sm:col-span-2">
              <label className="block text-[11px] font-bold text-slate-500 mb-1">شرح عملیات خزانه</label>
              {mode === 'edit' ? (
                <textarea
                  rows={2}
                  value={doc.description || doc.notes || ''}
                  onChange={e => setDraft({ ...doc, description: e.target.value, notes: e.target.value })}
                  className="w-full p-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                />
              ) : (
                <div className="text-xs text-slate-600 dark:text-slate-300">{doc.description || doc.notes || '—'}</div>
              )}
            </div>
          </div>
        )}

        {/* PRODUCTION VOUCHER (سند تولید) */}
        {docType === 'production_voucher' && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-[11px] font-bold text-slate-500 mb-1">شماره سند تولید</label>
              <div className="text-sm font-black font-mono tabular-nums">{docNumber}</div>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-500 mb-1">تاریخ</label>
              <div className="text-sm font-bold font-mono tabular-nums">{docDate}</div>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-500 mb-1">خط تولید</label>
              <div className="text-xs font-bold text-slate-800 dark:text-slate-100">{doc.lineName || doc.productionLineName || '—'}</div>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-500 mb-1">وزن خالص تولید (کیلوگرم)</label>
              {mode === 'edit' ? (
                <input
                  type="number"
                  step="0.01"
                  value={Number(doc.totalNetWeightKg || doc.netWeightKg || 0)}
                  onChange={e =>
                    setDraft({
                      ...doc,
                      totalNetWeightKg: Number(e.target.value) || 0,
                      netWeightKg: Number(e.target.value) || 0
                    })
                  }
                  className="w-full h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono"
                />
              ) : (
                <div className="text-sm font-black font-mono tabular-nums text-indigo-700 dark:text-indigo-400">
                  {fmtNum(doc.totalNetWeightKg || doc.netWeightKg || 0)} کیلوگرم
                </div>
              )}
            </div>
            <div className="sm:col-span-2">
              <label className="block text-[11px] font-bold text-slate-500 mb-1">شرح سند تولید</label>
              {mode === 'edit' ? (
                <textarea
                  rows={2}
                  value={doc.notes || doc.description || ''}
                  onChange={e => setDraft({ ...doc, notes: e.target.value, description: e.target.value })}
                  className="w-full p-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                />
              ) : (
                <div className="text-xs text-slate-600 dark:text-slate-300">{doc.notes || doc.description || '—'}</div>
              )}
            </div>
          </div>
        )}

        {/* PAYROLL SLIP (فیش حقوقی) */}
        {docType === 'payroll_slip' && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-[11px] font-bold text-slate-500 mb-1">پرسنل</label>
              <div className="text-sm font-black text-slate-900 dark:text-white">{doc.employeeName || '—'}</div>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-500 mb-1">دوره / ماه</label>
              <div className="text-sm font-bold font-mono tabular-nums">{doc.yearMonth || doc.monthJalali || doc.periodTitle || docDate}</div>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-500 mb-1">ناخالص حقوق (ریال)</label>
              {mode === 'edit' ? (
                <input
                  type="number"
                  value={Number(doc.grossPayRials ?? doc.baseSalary ?? 0)}
                  onChange={e => {
                    const v = Number(e.target.value) || 0;
                    setDraft({ ...doc, grossPayRials: v, baseSalary: v });
                  }}
                  className="w-full h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono"
                />
              ) : (
                <div className="text-xs font-mono tabular-nums font-bold">{canViewFinancialAmounts ? fmtNum(doc.grossPayRials ?? doc.baseSalary) : '•••'}</div>
              )}
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-500 mb-1">خالص پرداختی (ریال)</label>
              <div className="text-sm font-black font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                {canViewFinancialAmounts ? `${fmtNum(doc.netPayableRials ?? doc.netPayable)} ریال` : '•••'}
              </div>
            </div>
            <div className="sm:col-span-2">
              <label className="block text-[11px] font-bold text-slate-500 mb-1">توضیحات فیش</label>
              {mode === 'edit' ? (
                <textarea
                  rows={2}
                  value={doc.notes || ''}
                  onChange={e => setDraft({ ...doc, notes: e.target.value })}
                  className="w-full p-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                />
              ) : (
                <div className="text-xs text-slate-600 dark:text-slate-300">{doc.notes || '—'}</div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
