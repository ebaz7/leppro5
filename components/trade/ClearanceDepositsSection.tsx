import React, { useMemo, useState } from 'react';
import {
    ClearanceData,
    ShippingDeposit,
    ShippingDepositRefund,
    ShippingGuaranteeCheque,
    TradeRecord,
    User,
} from '../../types';
import { formatCurrency, generateUUID } from '../../constants';
import FormattedNumberInput from '../FormattedNumberInput';
import { TradeDatePicker } from '../TradeDatePicker';
import {
    Anchor,
    ArrowDownLeft,
    CheckCircle2,
    Clock,
    CreditCard,
    Edit,
    Loader2,
    Plus,
    RotateCcw,
    Save,
    ShieldCheck,
    Trash2,
    X,
} from 'lucide-react';

interface ClearanceDepositsSectionProps {
    record: TradeRecord;
    clearanceData: ClearanceData;
    banks: string[];
    shippingCompanySuggestions: string[];
    currentUser: User;
    highlightedSectionId?: string | null;
    onUpdateClearance: (nextClearance: ClearanceData) => Promise<void>;
}

const emptyDepositDraft = () => ({
    shippingCompany: '',
    amount: 0,
    date: '',
    bank: '',
    part: '',
    description: '',
    includeInFinalCost: false, // پیش‌فرض تیک‌نخورده — وارد قیمت تمام‌شده نشود
});

const emptyChequeDraft = () => ({
    shippingCompany: '',
    chequeNumber: '',
    sayadId: '',
    bank: '',
    dueDate: '',
    amount: 0,
    description: '',
});

export const ClearanceDepositsSection: React.FC<ClearanceDepositsSectionProps> = ({
    record,
    clearanceData,
    banks,
    shippingCompanySuggestions,
    currentUser,
    highlightedSectionId,
    onUpdateClearance,
}) => {
    // Deposit form state
    const [depositDraft, setDepositDraft] = useState(emptyDepositDraft);
    const [editingDepositId, setEditingDepositId] = useState<string | null>(null);
    const [depositError, setDepositError] = useState('');
    const [isSavingDeposit, setIsSavingDeposit] = useState(false);

    // Deposit Refund Modal state
    const [refundTargetDeposit, setRefundTargetDeposit] = useState<ShippingDeposit | null>(null);
    const [refundAmount, setRefundAmount] = useState<number>(0);
    const [refundDate, setRefundDate] = useState<string>('');
    const [refundBank, setRefundBank] = useState<string>('');
    const [refundCustomBank, setRefundCustomBank] = useState<string>('');
    const [refundDescription, setRefundDescription] = useState<string>('');
    const [refundError, setRefundError] = useState<string>('');
    const [isSavingRefund, setIsSavingRefund] = useState(false);

    // Guarantee Cheque form state
    const [chequeDraft, setChequeDraft] = useState(emptyChequeDraft);
    const [editingChequeId, setEditingChequeId] = useState<string | null>(null);
    const [chequeError, setChequeError] = useState('');
    const [isSavingCheque, setIsSavingCheque] = useState(false);

    // Cheque Return Modal state
    const [chequeReturnTarget, setChequeReturnTarget] = useState<ShippingGuaranteeCheque | null>(null);
    const [chequeReturnDate, setChequeReturnDate] = useState<string>('');
    const [chequeReturnNote, setChequeReturnNote] = useState<string>('');
    const [isSavingChequeReturn, setIsSavingChequeReturn] = useState(false);

    const deposits = useMemo(() => clearanceData.deposits || [], [clearanceData.deposits]);
    const guaranteeCheques = useMemo(() => clearanceData.guaranteeCheques || [], [clearanceData.guaranteeCheques]);

    // Merge shipping companies from record's B/L + global suggestions
    const mergedShippingCompanies = useMemo(() => {
        const set = new Set<string>(shippingCompanySuggestions || []);
        (record.shippingDocuments || []).forEach((doc) => {
            if (doc.shippingCompany?.trim()) set.add(doc.shippingCompany.trim());
        });
        deposits.forEach((d) => {
            if (d.shippingCompany?.trim()) set.add(d.shippingCompany.trim());
        });
        guaranteeCheques.forEach((c) => {
            if (c.shippingCompany?.trim()) set.add(c.shippingCompany.trim());
        });
        return Array.from(set).sort((a, b) => a.localeCompare(b, 'fa'));
    }, [shippingCompanySuggestions, record.shippingDocuments, deposits, guaranteeCheques]);

    const handleSaveDeposit = async () => {
        setDepositError('');
        const company = depositDraft.shippingCompany.trim();
        if (!company) {
            setDepositError('لطفاً نام شرکت کشتیرانی را وارد کنید.');
            return;
        }
        if (!depositDraft.amount || Number(depositDraft.amount) <= 0) {
            setDepositError('مبلغ سپرده باید بزرگتر از صفر باشد.');
            return;
        }

        setIsSavingDeposit(true);
        try {
            let nextDeposits = [...deposits];
            if (editingDepositId) {
                nextDeposits = nextDeposits.map((d) =>
                    d.id === editingDepositId
                        ? {
                              ...d,
                              shippingCompany: company,
                              amount: Number(depositDraft.amount),
                              date: depositDraft.date || '',
                              bank: depositDraft.bank || '',
                              part: depositDraft.part || '',
                              description: depositDraft.description || '',
                              includeInFinalCost: Boolean(depositDraft.includeInFinalCost),
                          }
                        : d
                );
            } else {
                const entry: ShippingDeposit = {
                    id: generateUUID(),
                    shippingCompany: company,
                    amount: Number(depositDraft.amount),
                    date: depositDraft.date || '',
                    bank: depositDraft.bank || '',
                    part: depositDraft.part || '',
                    description: depositDraft.description || '',
                    includeInFinalCost: Boolean(depositDraft.includeInFinalCost),
                    refunds: [],
                    createdAt: Date.now(),
                    createdBy: currentUser?.fullName || currentUser?.username || '',
                };
                nextDeposits.push(entry);
            }

            await onUpdateClearance({
                ...clearanceData,
                deposits: nextDeposits,
            });
            setDepositDraft(emptyDepositDraft());
            setEditingDepositId(null);
        } finally {
            setIsSavingDeposit(false);
        }
    };

    const handleEditDeposit = (d: ShippingDeposit) => {
        setEditingDepositId(d.id);
        setDepositDraft({
            shippingCompany: d.shippingCompany || '',
            amount: Number(d.amount) || 0,
            date: d.date || '',
            bank: d.bank || '',
            part: d.part || '',
            description: d.description || '',
            includeInFinalCost: Boolean(d.includeInFinalCost),
        });
        setDepositError('');
    };

    const handleDeleteDeposit = async (id: string) => {
        if (editingDepositId === id) {
            setEditingDepositId(null);
            setDepositDraft(emptyDepositDraft());
        }
        const nextDeposits = deposits.filter((d) => d.id !== id);
        await onUpdateClearance({
            ...clearanceData,
            deposits: nextDeposits,
        });
    };

    const handleToggleIncludeInFinalCost = async (depositId: string) => {
        const nextDeposits = deposits.map((d) =>
            d.id === depositId ? { ...d, includeInFinalCost: !d.includeInFinalCost } : d
        );
        await onUpdateClearance({
            ...clearanceData,
            deposits: nextDeposits,
        });
    };

    const openRefundModal = (d: ShippingDeposit) => {
        const refundedTotal = (d.refunds || []).reduce((s, rf) => s + (Number(rf.amount) || 0), 0);
        const remaining = Math.max(0, (Number(d.amount) || 0) - refundedTotal);
        setRefundTargetDeposit(d);
        setRefundAmount(remaining > 0 ? remaining : Number(d.amount) || 0);
        setRefundDate('');
        setRefundBank(d.bank || banks[0] || '');
        setRefundCustomBank('');
        setRefundDescription('');
        setRefundError('');
    };

    const handleSaveRefund = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!refundTargetDeposit) return;
        setRefundError('');

        if (!refundAmount || Number(refundAmount) <= 0) {
            setRefundError('مبلغ دریافتی باید بزرگتر از صفر باشد.');
            return;
        }
        const effectiveBank = refundBank === '__custom__' ? refundCustomBank.trim() : refundBank.trim();
        if (!effectiveBank) {
            setRefundError('لطفاً بانک واریزشده را انتخاب یا وارد کنید.');
            return;
        }
        if (!refundDate.trim()) {
            setRefundError('لطفاً تاریخ دریافت را وارد کنید.');
            return;
        }

        const newRefund: ShippingDepositRefund = {
            id: generateUUID(),
            amount: Number(refundAmount),
            date: refundDate.trim(),
            bank: effectiveBank,
            description: refundDescription.trim() || 'دریافت / استرداد سپرده کشتیرانی',
            createdAt: Date.now(),
            createdBy: currentUser?.fullName || currentUser?.username || '',
        };

        setIsSavingRefund(true);
        try {
            const nextDeposits = deposits.map((d) =>
                d.id === refundTargetDeposit.id
                    ? { ...d, refunds: [...(d.refunds || []), newRefund] }
                    : d
            );
            await onUpdateClearance({
                ...clearanceData,
                deposits: nextDeposits,
            });
            setRefundTargetDeposit(null);
        } finally {
            setIsSavingRefund(false);
        }
    };

    const handleDeleteRefund = async (depositId: string, refundId: string) => {
        const nextDeposits = deposits.map((d) =>
            d.id === depositId
                ? { ...d, refunds: (d.refunds || []).filter((rf) => rf.id !== refundId) }
                : d
        );
        await onUpdateClearance({
            ...clearanceData,
            deposits: nextDeposits,
        });
    };

    const handleSaveCheque = async () => {
        setChequeError('');
        const company = chequeDraft.shippingCompany.trim();
        if (!company) {
            setChequeError('لطفاً نام شرکت کشتیرانی را وارد کنید.');
            return;
        }
        if (!chequeDraft.chequeNumber.trim()) {
            setChequeError('لطفاً شماره چک ضمانت را وارد کنید.');
            return;
        }
        if (!chequeDraft.amount || Number(chequeDraft.amount) <= 0) {
            setChequeError('مبلغ چک باید بزرگتر از صفر باشد.');
            return;
        }

        setIsSavingCheque(true);
        try {
            let nextCheques = [...guaranteeCheques];
            if (editingChequeId) {
                nextCheques = nextCheques.map((c) =>
                    c.id === editingChequeId
                        ? {
                              ...c,
                              shippingCompany: company,
                              chequeNumber: chequeDraft.chequeNumber.trim(),
                              sayadId: chequeDraft.sayadId.trim(),
                              bank: chequeDraft.bank,
                              dueDate: chequeDraft.dueDate,
                              amount: Number(chequeDraft.amount),
                              description: chequeDraft.description.trim(),
                          }
                        : c
                );
            } else {
                const entry: ShippingGuaranteeCheque = {
                    id: generateUUID(),
                    shippingCompany: company,
                    chequeNumber: chequeDraft.chequeNumber.trim(),
                    sayadId: chequeDraft.sayadId.trim(),
                    bank: chequeDraft.bank,
                    dueDate: chequeDraft.dueDate,
                    amount: Number(chequeDraft.amount),
                    description: chequeDraft.description.trim(),
                    isReturned: false,
                    createdAt: Date.now(),
                    createdBy: currentUser?.fullName || currentUser?.username || '',
                };
                nextCheques.push(entry);
            }

            await onUpdateClearance({
                ...clearanceData,
                guaranteeCheques: nextCheques,
            });
            setChequeDraft(emptyChequeDraft());
            setEditingChequeId(null);
        } finally {
            setIsSavingCheque(false);
        }
    };

    const handleEditCheque = (c: ShippingGuaranteeCheque) => {
        setEditingChequeId(c.id);
        setChequeDraft({
            shippingCompany: c.shippingCompany || '',
            chequeNumber: c.chequeNumber || '',
            sayadId: c.sayadId || '',
            bank: c.bank || '',
            dueDate: c.dueDate || '',
            amount: Number(c.amount) || 0,
            description: c.description || '',
        });
        setChequeError('');
    };

    const handleDeleteCheque = async (id: string) => {
        if (editingChequeId === id) {
            setEditingChequeId(null);
            setChequeDraft(emptyChequeDraft());
        }
        const nextCheques = guaranteeCheques.filter((c) => c.id !== id);
        await onUpdateClearance({
            ...clearanceData,
            guaranteeCheques: nextCheques,
        });
    };

    const openChequeReturnModal = (c: ShippingGuaranteeCheque) => {
        setChequeReturnTarget(c);
        setChequeReturnDate(c.returnedDate || '');
        setChequeReturnNote(c.returnNote || '');
    };

    const handleConfirmChequeReturn = async (markReturned: boolean) => {
        if (!chequeReturnTarget) return;
        setIsSavingChequeReturn(true);
        try {
            const nextCheques = guaranteeCheques.map((c) =>
                c.id === chequeReturnTarget.id
                    ? {
                          ...c,
                          isReturned: markReturned,
                          returnedDate: markReturned
                              ? chequeReturnDate.trim() || new Date().toLocaleDateString('fa-IR')
                              : '',
                          returnNote: markReturned ? chequeReturnNote.trim() : '',
                      }
                    : c
            );
            await onUpdateClearance({
                ...clearanceData,
                guaranteeCheques: nextCheques,
            });
            setChequeReturnTarget(null);
        } finally {
            setIsSavingChequeReturn(false);
        }
    };

    const depositTotals = useMemo(() => {
        const totalPaid = deposits.reduce((s, d) => s + (Number(d.amount) || 0), 0);
        const totalRefunded = deposits.reduce(
            (s, d) => s + (d.refunds || []).reduce((rs, rf) => rs + (Number(rf.amount) || 0), 0),
            0
        );
        const totalIncludedInCost = deposits.reduce(
            (s, d) => (d.includeInFinalCost ? s + (Number(d.amount) || 0) : s),
            0
        );
        return { totalPaid, totalRefunded, remaining: totalPaid - totalRefunded, totalIncludedInCost };
    }, [deposits]);

    return (
        <div className="space-y-4 sm:space-y-6">
            {/* Shared Datalist for Shipping Companies */}
            <datalist id="shipping-companies-datalist">
                {mergedShippingCompanies.map((sc) => (
                    <option key={sc} value={sc} />
                ))}
            </datalist>

            {/* SECTION 1: Cash Shipping Deposits (ترخیصیه و قبض انبار) */}
            <div
                id="trade-section-clearance-deposits"
                className={`glass-panel p-4 sm:p-6 rounded-xl shadow-sm border space-y-4 bg-white dark:bg-zinc-900 transition-all ${
                    highlightedSectionId === 'trade-section-clearance-deposits'
                        ? 'ring-2 ring-blue-500 border-blue-400'
                        : 'border-slate-200 dark:border-zinc-800'
                }`}
            >
                <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                        <h3 className="font-bold text-slate-900 dark:text-zinc-100 flex items-center gap-2 text-sm sm:text-base">
                            <Anchor size={19} className="text-sky-600" />
                            <span>سپرده کشتیرانی (ترخیصیه و قبض انبار)</span>
                        </h3>
                        <p className="text-xs text-slate-500 dark:text-zinc-400 mt-1">
                            به صورت پیش‌فرض مبلغ سپرده در قیمت تمام‌شده و محاسبه نهایی لحاظ نمی‌شود؛ تنها در صورت زدن تیک وارد بهای تمام‌شده خواهد شد.
                        </p>
                    </div>
                    {deposits.length > 0 && (
                        <div className="flex flex-wrap items-center gap-3 text-xs font-mono tabular-nums">
                            <span className="text-slate-600 dark:text-zinc-300">
                                کل سپرده: <strong className="text-slate-900 dark:text-zinc-100">{formatCurrency(depositTotals.totalPaid)}</strong>
                            </span>
                            <span className="text-emerald-700 dark:text-emerald-400">
                                استرداد: <strong>{formatCurrency(depositTotals.totalRefunded)}</strong>
                            </span>
                            <span className="text-amber-700 dark:text-amber-400">
                                مانده: <strong>{formatCurrency(depositTotals.remaining)}</strong>
                            </span>
                        </div>
                    )}
                </div>

                {depositError && (
                    <div className="p-2.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-red-700 dark:text-red-300 text-xs font-bold">
                        {depositError}
                    </div>
                )}

                {/* Add/Edit Deposit Form */}
                <div className="bg-sky-50/60 dark:bg-sky-950/20 p-3.5 sm:p-4 rounded-xl border border-sky-200/70 dark:border-sky-900/50 space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 items-end">
                        <div className="space-y-1 lg:col-span-2">
                            <label className="text-xs font-bold text-slate-700 dark:text-zinc-200 block">
                                نام شرکت کشتیرانی *
                            </label>
                            <input
                                type="text"
                                list="shipping-companies-datalist"
                                value={depositDraft.shippingCompany}
                                onChange={(e) =>
                                    setDepositDraft({ ...depositDraft, shippingCompany: e.target.value })
                                }
                                placeholder="مثلاً کشتیرانی جمهوری اسلامی / MSK /..."
                                className="w-full min-h-[40px] border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-slate-900 dark:text-zinc-100 rounded-lg px-3 text-sm"
                            />
                        </div>

                        <div className="space-y-1">
                            <label className="text-xs font-bold text-slate-700 dark:text-zinc-200 block">
                                مبلغ سپرده (ریال) *
                            </label>
                            <FormattedNumberInput
                                value={depositDraft.amount}
                                onChange={(val) => setDepositDraft({ ...depositDraft, amount: val })}
                                className="w-full min-h-[40px] border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-slate-900 dark:text-zinc-100 rounded-lg px-3 text-sm dir-ltr font-mono font-bold"
                                placeholder="مبلغ به ریال"
                            />
                        </div>

                        <div className="space-y-1">
                            <label className="text-xs font-bold text-slate-700 dark:text-zinc-200 block">
                                تاریخ پرداخت
                            </label>
                            <TradeDatePicker
                                value={depositDraft.date}
                                onChange={(val) => setDepositDraft({ ...depositDraft, date: val })}
                            />
                        </div>

                        <div className="space-y-1">
                            <label className="text-xs font-bold text-slate-700 dark:text-zinc-200 block">
                                بانک پرداخت‌کننده
                            </label>
                            <select
                                value={depositDraft.bank}
                                onChange={(e) => setDepositDraft({ ...depositDraft, bank: e.target.value })}
                                className="w-full min-h-[40px] border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-slate-900 dark:text-zinc-100 rounded-lg px-2.5 text-sm"
                            >
                                <option value="">انتخاب بانک</option>
                                {banks.map((b) => (
                                    <option key={b} value={b}>
                                        {b}
                                    </option>
                                ))}
                            </select>
                        </div>

                        <div className="space-y-1">
                            <label className="text-xs font-bold text-slate-700 dark:text-zinc-200 block">
                                پارت / توضیحات
                            </label>
                            <input
                                type="text"
                                value={depositDraft.description}
                                onChange={(e) =>
                                    setDepositDraft({ ...depositDraft, description: e.target.value })
                                }
                                placeholder="شرح سپرده..."
                                className="w-full min-h-[40px] border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-slate-900 dark:text-zinc-100 rounded-lg px-3 text-sm"
                            />
                        </div>
                    </div>

                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
                        {/* Default Unchecked Inclusion Toggle */}
                        <label className="min-h-[42px] inline-flex items-center gap-2.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 cursor-pointer select-none">
                            <input
                                type="checkbox"
                                checked={Boolean(depositDraft.includeInFinalCost)}
                                onChange={(e) =>
                                    setDepositDraft({ ...depositDraft, includeInFinalCost: e.target.checked })
                                }
                                className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                            />
                            <span className="text-xs sm:text-sm font-bold text-slate-800 dark:text-zinc-100">
                                اعمال در قیمت تمام‌شده و محاسبه نهایی
                            </span>
                            <span className="text-[11px] text-slate-500 dark:text-zinc-400">
                                ({depositDraft.includeInFinalCost ? 'در محاسبه نهایی می‌آید' : 'پیش‌فرض: خارج از قیمت تمام‌شده'})
                            </span>
                        </label>

                        <div className="flex items-center gap-2 justify-end">
                            {editingDepositId && (
                                <button
                                    type="button"
                                    onClick={() => {
                                        setEditingDepositId(null);
                                        setDepositDraft(emptyDepositDraft());
                                        setDepositError('');
                                    }}
                                    className="min-h-[40px] px-3 py-2 rounded-lg bg-slate-200 dark:bg-zinc-800 text-slate-700 dark:text-zinc-200 text-xs font-bold"
                                >
                                    انصراف
                                </button>
                            )}
                            <button
                                type="button"
                                disabled={isSavingDeposit}
                                onClick={handleSaveDeposit}
                                className={`min-h-[40px] px-4 py-2 rounded-lg text-white text-xs sm:text-sm font-bold flex items-center gap-1.5 shadow-sm transition-colors ${
                                    editingDepositId
                                        ? 'bg-amber-600 hover:bg-amber-700'
                                        : 'bg-sky-600 hover:bg-sky-700'
                                }`}
                            >
                                {isSavingDeposit ? (
                                    <Loader2 size={15} className="animate-spin" />
                                ) : editingDepositId ? (
                                    <Save size={15} />
                                ) : (
                                    <Plus size={16} />
                                )}
                                <span>{editingDepositId ? 'ذخیره تغییرات سپرده' : 'ثبت سپرده کشتیرانی'}</span>
                            </button>
                        </div>
                    </div>
                </div>

                {/* Deposits List */}
                {deposits.length === 0 ? (
                    <div className="text-center py-5 text-xs sm:text-sm text-slate-500 dark:text-zinc-400 border border-dashed border-slate-200 dark:border-zinc-800 rounded-xl">
                        هنوز سپرده نقدی کشتیرانی برای این پرونده ثبت نشده است.
                    </div>
                ) : (
                    <>
                        {/* Desktop Table */}
                        <div className="hidden md:block overflow-x-auto">
                            <table className="w-full text-sm text-right">
                                <thead className="bg-slate-100 dark:bg-zinc-800 text-slate-700 dark:text-zinc-200 text-xs">
                                    <tr>
                                        <th className="p-3">شرکت کشتیرانی</th>
                                        <th className="p-3">مبلغ سپرده</th>
                                        <th className="p-3">تاریخ / بانک</th>
                                        <th className="p-3">دریافت / استرداد</th>
                                        <th className="p-3">مانده نزد کشتیرانی</th>
                                        <th className="p-3 text-center">قیمت تمام‌شده</th>
                                        <th className="p-3 text-center">عملیات</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100 dark:divide-zinc-800">
                                    {deposits.map((d) => {
                                        const refunds = d.refunds || [];
                                        const refundedTotal = refunds.reduce((s, rf) => s + (Number(rf.amount) || 0), 0);
                                        const remaining = (Number(d.amount) || 0) - refundedTotal;
                                        return (
                                            <tr key={d.id} className="hover:bg-slate-50 dark:hover:bg-zinc-800/40 align-top">
                                                <td className="p-3">
                                                    <div className="font-bold text-slate-900 dark:text-zinc-100">
                                                        {d.shippingCompany}
                                                    </div>
                                                    {d.description && (
                                                        <div className="text-xs text-slate-500 mt-0.5">{d.description}</div>
                                                    )}
                                                </td>
                                                <td className="p-3 font-mono tabular-nums font-bold text-slate-900 dark:text-zinc-100">
                                                    {formatCurrency(d.amount)}
                                                </td>
                                                <td className="p-3 text-xs">
                                                    <div className="font-mono tabular-nums text-slate-700 dark:text-zinc-300">
                                                        {d.date || '---'}
                                                    </div>
                                                    <div className="text-slate-500 mt-0.5">{d.bank || '---'}</div>
                                                </td>
                                                <td className="p-3 text-xs space-y-1">
                                                    <div className="font-mono tabular-nums font-bold text-emerald-700 dark:text-emerald-400">
                                                        {formatCurrency(refundedTotal)}
                                                    </div>
                                                    {refunds.length > 0 && (
                                                        <div className="space-y-1 pt-0.5">
                                                            {refunds.map((rf) => (
                                                                <div
                                                                    key={rf.id}
                                                                    className="flex items-center justify-between gap-2 bg-emerald-50/70 dark:bg-emerald-950/30 px-2 py-1 rounded text-[11px]"
                                                                >
                                                                    <span className="font-mono tabular-nums">
                                                                        {formatCurrency(rf.amount)} · {rf.date} · {rf.bank}
                                                                    </span>
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => handleDeleteRefund(d.id, rf.id)}
                                                                        className="text-red-500 hover:text-red-700"
                                                                        title="حذف دریافت"
                                                                    >
                                                                        <X size={12} />
                                                                    </button>
                                                                </div>
                                                            ))}
                                                        </div>
                                                    )}
                                                </td>
                                                <td
                                                    className={`p-3 font-mono tabular-nums font-black ${
                                                        remaining > 0
                                                            ? 'text-amber-700 dark:text-amber-400'
                                                            : 'text-emerald-700 dark:text-emerald-400'
                                                    }`}
                                                >
                                                    {formatCurrency(remaining)}
                                                </td>
                                                <td className="p-3 text-center">
                                                    <label className="inline-flex items-center gap-1.5 text-xs cursor-pointer select-none">
                                                        <input
                                                            type="checkbox"
                                                            checked={Boolean(d.includeInFinalCost)}
                                                            onChange={() => handleToggleIncludeInFinalCost(d.id)}
                                                            className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                                                        />
                                                        <span
                                                            className={
                                                                d.includeInFinalCost
                                                                    ? 'font-bold text-blue-700 dark:text-blue-400'
                                                                    : 'text-slate-500 dark:text-zinc-400'
                                                            }
                                                        >
                                                            {d.includeInFinalCost ? 'در محاسبه نهایی' : 'خارج از بهای تمام‌شده'}
                                                        </span>
                                                    </label>
                                                </td>
                                                <td className="p-3 text-center">
                                                    <div className="flex items-center justify-center gap-1.5">
                                                        <button
                                                            type="button"
                                                            onClick={() => openRefundModal(d)}
                                                            className="px-2.5 py-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 text-xs font-bold border border-emerald-200 dark:border-emerald-800 whitespace-nowrap flex items-center gap-1"
                                                        >
                                                            <ArrowDownLeft size={13} />
                                                            <span>ثبت دریافت</span>
                                                        </button>
                                                        <button
                                                            type="button"
                                                            onClick={() => handleEditDeposit(d)}
                                                            className="p-1.5 text-amber-600 hover:bg-amber-50 rounded"
                                                            title="ویرایش"
                                                        >
                                                            <Edit size={15} />
                                                        </button>
                                                        <button
                                                            type="button"
                                                            onClick={() => handleDeleteDeposit(d.id)}
                                                            className="p-1.5 text-red-500 hover:bg-red-50 rounded"
                                                            title="حذف"
                                                        >
                                                            <Trash2 size={15} />
                                                        </button>
                                                    </div>
                                                </td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>

                        {/* Mobile / Android Cards */}
                        <div className="md:hidden space-y-3">
                            {deposits.map((d) => {
                                const refunds = d.refunds || [];
                                const refundedTotal = refunds.reduce((s, rf) => s + (Number(rf.amount) || 0), 0);
                                const remaining = (Number(d.amount) || 0) - refundedTotal;
                                return (
                                    <div
                                        key={d.id}
                                        className="border border-slate-200 dark:border-zinc-800 rounded-xl p-3.5 space-y-2.5 bg-slate-50/70 dark:bg-zinc-900"
                                    >
                                        <div className="flex items-start justify-between gap-2">
                                            <div>
                                                <div className="font-bold text-sm text-slate-900 dark:text-zinc-100">
                                                    {d.shippingCompany}
                                                </div>
                                                <div className="text-xs text-slate-500 mt-0.5">
                                                    {d.date || '---'} · {d.bank || '---'}
                                                </div>
                                            </div>
                                            <div className="flex items-center gap-1">
                                                <button
                                                    type="button"
                                                    onClick={() => handleEditDeposit(d)}
                                                    className="min-h-[38px] min-w-[38px] flex items-center justify-center text-amber-600 bg-amber-50 rounded-lg"
                                                >
                                                    <Edit size={16} />
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => handleDeleteDeposit(d.id)}
                                                    className="min-h-[38px] min-w-[38px] flex items-center justify-center text-red-600 bg-red-50 rounded-lg"
                                                >
                                                    <Trash2 size={16} />
                                                </button>
                                            </div>
                                        </div>

                                        <div className="grid grid-cols-3 gap-2 text-xs">
                                            <div className="bg-white dark:bg-zinc-800 p-2 rounded-lg">
                                                <div className="text-[11px] text-slate-500">سپرده</div>
                                                <div className="font-mono tabular-nums font-bold">{formatCurrency(d.amount)}</div>
                                            </div>
                                            <div className="bg-emerald-50 dark:bg-emerald-950/30 p-2 rounded-lg">
                                                <div className="text-[11px] text-emerald-700">استرداد</div>
                                                <div className="font-mono tabular-nums font-bold text-emerald-700">
                                                    {formatCurrency(refundedTotal)}
                                                </div>
                                            </div>
                                            <div className="bg-amber-50 dark:bg-amber-950/30 p-2 rounded-lg">
                                                <div className="text-[11px] text-amber-700">مانده</div>
                                                <div className="font-mono tabular-nums font-black text-amber-800">
                                                    {formatCurrency(remaining)}
                                                </div>
                                            </div>
                                        </div>

                                        {refunds.length > 0 && (
                                            <div className="space-y-1">
                                                {refunds.map((rf) => (
                                                    <div
                                                        key={rf.id}
                                                        className="flex items-center justify-between bg-emerald-50/70 dark:bg-emerald-950/30 px-2.5 py-1.5 rounded-lg text-xs"
                                                    >
                                                        <span className="font-mono tabular-nums">
                                                            {formatCurrency(rf.amount)} · {rf.date} · {rf.bank}
                                                        </span>
                                                        <button
                                                            type="button"
                                                            onClick={() => handleDeleteRefund(d.id, rf.id)}
                                                            className="text-red-500 p-1"
                                                        >
                                                            <X size={14} />
                                                        </button>
                                                    </div>
                                                ))}
                                            </div>
                                        )}

                                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                                            <label className="min-h-[40px] inline-flex items-center gap-2 text-xs text-slate-700 dark:text-zinc-200">
                                                <input
                                                    type="checkbox"
                                                    checked={Boolean(d.includeInFinalCost)}
                                                    onChange={() => handleToggleIncludeInFinalCost(d.id)}
                                                    className="w-4 h-4 rounded border-slate-300 text-blue-600"
                                                />
                                                <span>اعمال در قیمت تمام‌شده</span>
                                            </label>
                                            <button
                                                type="button"
                                                onClick={() => openRefundModal(d)}
                                                className="min-h-[42px] px-3.5 py-2 rounded-lg bg-emerald-600 text-white text-xs font-bold flex items-center gap-1"
                                            >
                                                <ArrowDownLeft size={14} />
                                                <span>ثبت دریافت / استرداد</span>
                                            </button>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    </>
                )}
            </div>

            {/* SECTION 2: Shipping Guarantee Cheques (چک ضمانت سپرده کشتیرانی — خارج از قیمت تمام‌شده) */}
            <div
                id="trade-section-clearance-guarantees"
                className={`glass-panel p-4 sm:p-6 rounded-xl shadow-sm border space-y-4 bg-white dark:bg-zinc-900 transition-all ${
                    highlightedSectionId === 'trade-section-clearance-guarantees'
                        ? 'ring-2 ring-blue-500 border-blue-400'
                        : 'border-slate-200 dark:border-zinc-800'
                }`}
            >
                <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                        <h3 className="font-bold text-slate-900 dark:text-zinc-100 flex items-center gap-2 text-sm sm:text-base">
                            <ShieldCheck size={19} className="text-amber-600" />
                            <span>چک ضمانت سپرده کشتیرانی</span>
                        </h3>
                        <p className="text-xs text-slate-500 dark:text-zinc-400 mt-1">
                            چک‌های ضمانت کشتیرانی به هیچ عنوان وارد قیمت تمام‌شده و محاسبه نهایی نمی‌شوند و وضعیت آن‌ها در گزارش سپرده‌های کشتیرانی قابل پیگیری است.
                        </p>
                    </div>
                    {guaranteeCheques.length > 0 && (
                        <div className="text-xs font-mono tabular-nums text-slate-600 dark:text-zinc-300">
                            نزد کشتیرانی: <strong>{guaranteeCheques.filter((c) => !c.isReturned).length}</strong> · عودت‌شده:{' '}
                            <strong className="text-emerald-700">{guaranteeCheques.filter((c) => c.isReturned).length}</strong>
                        </div>
                    )}
                </div>

                {chequeError && (
                    <div className="p-2.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-red-700 dark:text-red-300 text-xs font-bold">
                        {chequeError}
                    </div>
                )}

                <div className="bg-amber-50/60 dark:bg-amber-950/20 p-3.5 sm:p-4 rounded-xl border border-amber-200/70 dark:border-amber-900/50 space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
                        <div className="space-y-1">
                            <label className="text-xs font-bold text-slate-700 dark:text-zinc-200 block">
                                نام شرکت کشتیرانی *
                            </label>
                            <input
                                type="text"
                                list="shipping-companies-datalist"
                                value={chequeDraft.shippingCompany}
                                onChange={(e) =>
                                    setChequeDraft({ ...chequeDraft, shippingCompany: e.target.value })
                                }
                                placeholder="نام شرکت کشتیرانی..."
                                className="w-full min-h-[40px] border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-slate-900 dark:text-zinc-100 rounded-lg px-3 text-sm"
                            />
                        </div>

                        <div className="space-y-1">
                            <label className="text-xs font-bold text-slate-700 dark:text-zinc-200 block">
                                شماره چک *
                            </label>
                            <input
                                type="text"
                                value={chequeDraft.chequeNumber}
                                onChange={(e) =>
                                    setChequeDraft({ ...chequeDraft, chequeNumber: e.target.value })
                                }
                                placeholder="شماره چک..."
                                className="w-full min-h-[40px] border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-slate-900 dark:text-zinc-100 rounded-lg px-3 text-sm dir-ltr font-mono"
                            />
                        </div>

                        <div className="space-y-1">
                            <label className="text-xs font-bold text-slate-700 dark:text-zinc-200 block">
                                شناسه صیادی (اختیاری)
                            </label>
                            <input
                                type="text"
                                value={chequeDraft.sayadId}
                                onChange={(e) => setChequeDraft({ ...chequeDraft, sayadId: e.target.value })}
                                placeholder="۱۶ رقمی..."
                                className="w-full min-h-[40px] border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-slate-900 dark:text-zinc-100 rounded-lg px-3 text-sm dir-ltr font-mono"
                            />
                        </div>

                        <div className="space-y-1">
                            <label className="text-xs font-bold text-slate-700 dark:text-zinc-200 block">
                                بانک صادرکننده
                            </label>
                            <select
                                value={chequeDraft.bank}
                                onChange={(e) => setChequeDraft({ ...chequeDraft, bank: e.target.value })}
                                className="w-full min-h-[40px] border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-slate-900 dark:text-zinc-100 rounded-lg px-2.5 text-sm"
                            >
                                <option value="">انتخاب بانک</option>
                                {banks.map((b) => (
                                    <option key={b} value={b}>
                                        {b}
                                    </option>
                                ))}
                            </select>
                        </div>

                        <div className="space-y-1">
                            <label className="text-xs font-bold text-slate-700 dark:text-zinc-200 block">
                                تاریخ صدور / سررسید
                            </label>
                            <TradeDatePicker
                                value={chequeDraft.dueDate}
                                onChange={(val) => setChequeDraft({ ...chequeDraft, dueDate: val })}
                            />
                        </div>

                        <div className="space-y-1">
                            <label className="text-xs font-bold text-slate-700 dark:text-zinc-200 block">
                                مبلغ چک (ریال) *
                            </label>
                            <FormattedNumberInput
                                value={chequeDraft.amount}
                                onChange={(val) => setChequeDraft({ ...chequeDraft, amount: val })}
                                className="w-full min-h-[40px] border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-slate-900 dark:text-zinc-100 rounded-lg px-3 text-sm dir-ltr font-mono font-bold"
                                placeholder="مبلغ چک به ریال"
                            />
                        </div>

                        <div className="space-y-1 sm:col-span-2">
                            <label className="text-xs font-bold text-slate-700 dark:text-zinc-200 block">
                                توضیحات
                            </label>
                            <div className="flex gap-2">
                                <input
                                    type="text"
                                    value={chequeDraft.description}
                                    onChange={(e) =>
                                        setChequeDraft({ ...chequeDraft, description: e.target.value })
                                    }
                                    placeholder="مثلاً بابت ضمانت ترخیص کانتینرها..."
                                    className="flex-1 min-h-[40px] border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-slate-900 dark:text-zinc-100 rounded-lg px-3 text-sm"
                                />
                                {editingChequeId && (
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setEditingChequeId(null);
                                            setChequeDraft(emptyChequeDraft());
                                            setChequeError('');
                                        }}
                                        className="min-h-[40px] px-3 rounded-lg bg-slate-200 dark:bg-zinc-800 text-slate-700 dark:text-zinc-200 text-xs font-bold"
                                    >
                                        انصراف
                                    </button>
                                )}
                                <button
                                    type="button"
                                    disabled={isSavingCheque}
                                    onClick={handleSaveCheque}
                                    className={`min-h-[40px] px-4 rounded-lg text-white text-xs sm:text-sm font-bold flex items-center gap-1.5 shrink-0 ${
                                        editingChequeId
                                            ? 'bg-amber-600 hover:bg-amber-700'
                                            : 'bg-slate-800 hover:bg-slate-900'
                                    }`}
                                >
                                    {isSavingCheque ? (
                                        <Loader2 size={15} className="animate-spin" />
                                    ) : editingChequeId ? (
                                        <Save size={15} />
                                    ) : (
                                        <Plus size={16} />
                                    )}
                                    <span>{editingChequeId ? 'ذخیره' : 'ثبت چک ضمانت'}</span>
                                </button>
                            </div>
                        </div>
                    </div>
                </div>

                {/* Guarantee Cheques List */}
                {guaranteeCheques.length === 0 ? (
                    <div className="text-center py-5 text-xs sm:text-sm text-slate-500 dark:text-zinc-400 border border-dashed border-slate-200 dark:border-zinc-800 rounded-xl">
                        چک ضمانتی برای سپرده کشتیرانی در این پرونده ثبت نشده است.
                    </div>
                ) : (
                    <>
                        {/* Desktop Table */}
                        <div className="hidden md:block overflow-x-auto">
                            <table className="w-full text-sm text-right">
                                <thead className="bg-slate-100 dark:bg-zinc-800 text-slate-700 dark:text-zinc-200 text-xs">
                                    <tr>
                                        <th className="p-3">شرکت کشتیرانی</th>
                                        <th className="p-3">شماره چک / صیادی</th>
                                        <th className="p-3">بانک / تاریخ</th>
                                        <th className="p-3">مبلغ (ریال)</th>
                                        <th className="p-3">وضعیت عودت</th>
                                        <th className="p-3 text-center">عملیات</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100 dark:divide-zinc-800">
                                    {guaranteeCheques.map((c) => (
                                        <tr key={c.id} className="hover:bg-slate-50 dark:hover:bg-zinc-800/40">
                                            <td className="p-3 font-bold text-slate-900 dark:text-zinc-100">
                                                {c.shippingCompany}
                                                {c.description && (
                                                    <div className="text-xs font-normal text-slate-500 mt-0.5">
                                                        {c.description}
                                                    </div>
                                                )}
                                            </td>
                                            <td className="p-3">
                                                <div className="font-mono tabular-nums font-bold">{c.chequeNumber}</div>
                                                {c.sayadId && (
                                                    <div className="text-[11px] font-mono text-slate-500">
                                                        صیادی: {c.sayadId}
                                                    </div>
                                                )}
                                            </td>
                                            <td className="p-3 text-xs">
                                                <div>{c.bank || '---'}</div>
                                                <div className="font-mono tabular-nums text-slate-500 mt-0.5">
                                                    {c.dueDate || '---'}
                                                </div>
                                            </td>
                                            <td className="p-3 font-mono tabular-nums font-bold text-slate-900 dark:text-zinc-100">
                                                {formatCurrency(c.amount)}
                                            </td>
                                            <td className="p-3">
                                                {c.isReturned ? (
                                                    <div className="text-xs text-emerald-700 dark:text-emerald-400 font-bold">
                                                        <span className="inline-flex items-center gap-1">
                                                            <CheckCircle2 size={14} />
                                                            <span>عودت شده</span>
                                                        </span>
                                                        {c.returnedDate && (
                                                            <div className="text-[11px] font-mono text-slate-500 mt-0.5">
                                                                {c.returnedDate}
                                                            </div>
                                                        )}
                                                    </div>
                                                ) : (
                                                    <span className="inline-flex items-center gap-1 text-xs font-bold text-amber-700 dark:text-amber-400">
                                                        <Clock size={14} />
                                                        <span>نزد کشتیرانی</span>
                                                    </span>
                                                )}
                                            </td>
                                            <td className="p-3 text-center">
                                                <div className="flex items-center justify-center gap-1.5">
                                                    <button
                                                        type="button"
                                                        onClick={() => openChequeReturnModal(c)}
                                                        className={`px-2.5 py-1.5 rounded-lg text-xs font-bold border whitespace-nowrap ${
                                                            c.isReturned
                                                                ? 'bg-slate-50 hover:bg-slate-100 text-slate-700 border-slate-200'
                                                                : 'bg-amber-50 hover:bg-amber-100 text-amber-800 border-amber-200'
                                                        }`}
                                                    >
                                                        {c.isReturned ? 'ویرایش عودت' : 'ثبت عودت'}
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() => handleEditCheque(c)}
                                                        className="p-1.5 text-amber-600 hover:bg-amber-50 rounded"
                                                        title="ویرایش"
                                                    >
                                                        <Edit size={15} />
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() => handleDeleteCheque(c.id)}
                                                        className="p-1.5 text-red-500 hover:bg-red-50 rounded"
                                                        title="حذف"
                                                    >
                                                        <Trash2 size={15} />
                                                    </button>
                                                </div>
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>

                        {/* Mobile / Android Cards */}
                        <div className="md:hidden space-y-3">
                            {guaranteeCheques.map((c) => (
                                <div
                                    key={c.id}
                                    className="border border-slate-200 dark:border-zinc-800 rounded-xl p-3.5 space-y-2 bg-slate-50/70 dark:bg-zinc-900"
                                >
                                    <div className="flex items-start justify-between gap-2">
                                        <div>
                                            <div className="font-bold text-sm text-slate-900 dark:text-zinc-100">
                                                {c.shippingCompany}
                                            </div>
                                            <div className="text-xs font-mono tabular-nums text-slate-600">
                                                چک {c.chequeNumber}
                                                {c.sayadId ? ` · صیادی ${c.sayadId}` : ''}
                                            </div>
                                        </div>
                                        <div className="flex items-center gap-1">
                                            <button
                                                type="button"
                                                onClick={() => handleEditCheque(c)}
                                                className="min-h-[38px] min-w-[38px] flex items-center justify-center text-amber-600 bg-amber-50 rounded-lg"
                                            >
                                                <Edit size={16} />
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => handleDeleteCheque(c.id)}
                                                className="min-h-[38px] min-w-[38px] flex items-center justify-center text-red-600 bg-red-50 rounded-lg"
                                            >
                                                <Trash2 size={16} />
                                            </button>
                                        </div>
                                    </div>
                                    <div className="flex items-center justify-between text-xs">
                                        <span className="text-slate-500">
                                            {c.bank || '---'} · {c.dueDate || '---'}
                                        </span>
                                        <span className="font-mono tabular-nums font-black text-slate-900 dark:text-zinc-100">
                                            {formatCurrency(c.amount)} ریال
                                        </span>
                                    </div>
                                    <div className="flex items-center justify-between pt-1">
                                        <span
                                            className={`text-xs font-bold ${
                                                c.isReturned ? 'text-emerald-700' : 'text-amber-700'
                                            }`}
                                        >
                                            {c.isReturned
                                                ? `عودت شده (${c.returnedDate || 'ثبت‌شده'})`
                                                : 'نزد کشتیرانی'}
                                        </span>
                                        <button
                                            type="button"
                                            onClick={() => openChequeReturnModal(c)}
                                            className={`min-h-[40px] px-3 py-1.5 rounded-lg text-xs font-bold ${
                                                c.isReturned
                                                    ? 'bg-slate-200 text-slate-800'
                                                    : 'bg-amber-600 text-white'
                                            }`}
                                        >
                                            {c.isReturned ? 'ویرایش عودت' : 'ثبت عودت چک'}
                                        </button>
                                    </div>
                                </div>
                            ))}
                        </div>
                    </>
                )}
            </div>

            {/* Modal: Record Deposit Refund (Works even when record.isArchived === true) */}
            {refundTargetDeposit && (
                <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-3 sm:p-4">
                    <div className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl shadow-xl w-full max-w-md">
                        <div className="px-5 py-4 border-b border-slate-200 dark:border-zinc-800 flex items-center justify-between">
                            <div>
                                <h3 className="font-bold text-base text-slate-900 dark:text-zinc-100">
                                    ثبت دریافت / استرداد سپرده
                                </h3>
                                <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
                                    {refundTargetDeposit.shippingCompany} · مبلغ سپرده: {formatCurrency(refundTargetDeposit.amount)} ریال
                                </p>
                            </div>
                            <button
                                type="button"
                                onClick={() => setRefundTargetDeposit(null)}
                                className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-zinc-800 text-slate-500"
                            >
                                <X size={18} />
                            </button>
                        </div>

                        <form onSubmit={handleSaveRefund} className="p-5 space-y-4">
                            {refundError && (
                                <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-red-700 text-xs font-bold">
                                    {refundError}
                                </div>
                            )}

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                <div className="space-y-1">
                                    <label className="text-xs font-bold text-slate-700 dark:text-zinc-200 block">
                                        مبلغ دریافتی (ریال) *
                                    </label>
                                    <FormattedNumberInput
                                        value={refundAmount}
                                        onChange={(val) => setRefundAmount(val)}
                                        className="w-full min-h-[42px] border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 rounded-lg px-3 text-sm dir-ltr font-mono font-bold"
                                    />
                                </div>
                                <div className="space-y-1">
                                    <label className="text-xs font-bold text-slate-700 dark:text-zinc-200 block">
                                        تاریخ دریافت *
                                    </label>
                                    <TradeDatePicker
                                        value={refundDate}
                                        onChange={(val) => setRefundDate(val)}
                                    />
                                </div>
                            </div>

                            <div className="space-y-1">
                                <label className="text-xs font-bold text-slate-700 dark:text-zinc-200 block">
                                    بانک واریزشده *
                                </label>
                                <select
                                    value={refundBank}
                                    onChange={(e) => setRefundBank(e.target.value)}
                                    className="w-full min-h-[42px] border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 rounded-lg px-3 text-sm"
                                >
                                    <option value="">انتخاب بانک...</option>
                                    {banks.map((b) => (
                                        <option key={b} value={b}>
                                            {b}
                                        </option>
                                    ))}
                                    <option value="__custom__">ورود دستی نام بانک</option>
                                </select>
                                {refundBank === '__custom__' && (
                                    <input
                                        type="text"
                                        value={refundCustomBank}
                                        onChange={(e) => setRefundCustomBank(e.target.value)}
                                        placeholder="نام بانک..."
                                        className="w-full min-h-[40px] border border-slate-300 dark:border-zinc-700 rounded-lg px-3 text-sm mt-2"
                                    />
                                )}
                            </div>

                            <div className="space-y-1">
                                <label className="text-xs font-bold text-slate-700 dark:text-zinc-200 block">
                                    توضیحات
                                </label>
                                <input
                                    type="text"
                                    value={refundDescription}
                                    onChange={(e) => setRefundDescription(e.target.value)}
                                    placeholder="شرح استرداد سپرده..."
                                    className="w-full min-h-[42px] border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 rounded-lg px-3 text-sm"
                                />
                            </div>

                            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200 dark:border-zinc-800">
                                <button
                                    type="button"
                                    onClick={() => setRefundTargetDeposit(null)}
                                    className="min-h-[42px] px-4 py-2 rounded-lg border border-slate-300 text-xs sm:text-sm font-bold"
                                >
                                    انصراف
                                </button>
                                <button
                                    type="submit"
                                    disabled={isSavingRefund}
                                    className="min-h-[42px] px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-bold flex items-center gap-1.5"
                                >
                                    {isSavingRefund ? <Loader2 size={15} className="animate-spin" /> : <CheckCircle2 size={15} />}
                                    <span>ثبت دریافت</span>
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            {/* Modal: Mark Guarantee Cheque Returned / Active */}
            {chequeReturnTarget && (
                <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-3 sm:p-4">
                    <div className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl shadow-xl w-full max-w-md">
                        <div className="px-5 py-4 border-b border-slate-200 dark:border-zinc-800 flex items-center justify-between">
                            <div>
                                <h3 className="font-bold text-base text-slate-900 dark:text-zinc-100">
                                    وضعیت عودت چک ضمانت
                                </h3>
                                <p className="text-xs text-slate-500 mt-0.5">
                                    چک {chequeReturnTarget.chequeNumber} · {chequeReturnTarget.shippingCompany}
                                </p>
                            </div>
                            <button
                                type="button"
                                onClick={() => setChequeReturnTarget(null)}
                                className="p-2 rounded-lg hover:bg-slate-100 text-slate-500"
                            >
                                <X size={18} />
                            </button>
                        </div>

                        <div className="p-5 space-y-4">
                            <div className="space-y-1">
                                <label className="text-xs font-bold text-slate-700 dark:text-zinc-200 block">
                                    تاریخ عودت چک
                                </label>
                                <TradeDatePicker
                                    value={chequeReturnDate}
                                    onChange={(val) => setChequeReturnDate(val)}
                                />
                            </div>
                            <div className="space-y-1">
                                <label className="text-xs font-bold text-slate-700 dark:text-zinc-200 block">
                                    یادداشت عودت
                                </label>
                                <input
                                    type="text"
                                    value={chequeReturnNote}
                                    onChange={(e) => setChequeReturnNote(e.target.value)}
                                    placeholder="مثلاً دریافت و در بایگانی نگهداری شد"
                                    className="w-full min-h-[42px] border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 rounded-lg px-3 text-sm"
                                />
                            </div>
                            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-zinc-800">
                                {chequeReturnTarget.isReturned ? (
                                    <button
                                        type="button"
                                        disabled={isSavingChequeReturn}
                                        onClick={() => handleConfirmChequeReturn(false)}
                                        className="min-h-[40px] px-3 py-2 rounded-lg bg-amber-50 text-amber-800 border border-amber-200 text-xs font-bold flex items-center gap-1.5"
                                    >
                                        <RotateCcw size={14} />
                                        <span>بازگشت به «نزد کشتیرانی»</span>
                                    </button>
                                ) : (
                                    <span />
                                )}
                                <div className="flex items-center gap-2">
                                    <button
                                        type="button"
                                        onClick={() => setChequeReturnTarget(null)}
                                        className="min-h-[40px] px-4 py-2 rounded-lg border border-slate-300 text-xs font-bold"
                                    >
                                        بستن
                                    </button>
                                    <button
                                        type="button"
                                        disabled={isSavingChequeReturn}
                                        onClick={() => handleConfirmChequeReturn(true)}
                                        className="min-h-[40px] px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5"
                                    >
                                        {isSavingChequeReturn ? (
                                            <Loader2 size={14} className="animate-spin" />
                                        ) : (
                                            <CheckCircle2 size={14} />
                                        )}
                                        <span>ثبت عودت چک</span>
                                    </button>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default ClearanceDepositsSection;
