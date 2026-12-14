import React, { useMemo, useState } from 'react';
import {
    ShippingDeposit,
    ShippingDepositRefund,
    ShippingGuaranteeCheque,
    SystemSettings,
    TradeRecord,
    TradeStage,
    User,
} from '../../types';
import { formatCurrency, generateUUID } from '../../constants';
import {
    Anchor,
    ArrowDownLeft,
    ArrowUpRight,
    Archive,
    Building2,
    CheckCircle2,
    Clock,
    CreditCard,
    ExternalLink,
    Filter,
    Loader2,
    Plus,
    Receipt,
    RotateCcw,
    Search,
    ShieldCheck,
    Trash2,
    X,
} from 'lucide-react';
import FormattedNumberInput from '../FormattedNumberInput';
import { TradeDatePicker } from '../TradeDatePicker';
import {
    buildShippingCompanySummaries,
    buildShippingKardex,
    collectKnownShippingCompanies,
    computeClearanceStageCostRial,
    extractShippingDeposits,
    extractShippingGuaranteeCheques,
    FlattenedShippingCheque,
    FlattenedShippingDeposit,
    normalizeShippingCompanyName,
} from '../../utils/tradeClearanceDepositHelper';

interface ShippingDepositsReportProps {
    records: TradeRecord[];
    allRecords?: TradeRecord[];
    banks: string[];
    settings?: SystemSettings | null;
    currentUser: User;
    onUpdateRecord: (updatedRecord: TradeRecord) => Promise<void>;
    onNavigateToRecord?: (record: TradeRecord, tab?: 'clearance_docs' | 'final_calculation') => void;
}

const ShippingDepositsReport: React.FC<ShippingDepositsReportProps> = ({
    records,
    allRecords,
    banks,
    currentUser,
    onUpdateRecord,
    onNavigateToRecord,
}) => {
    const sourceRecords = useMemo(() => (allRecords && allRecords.length > 0 ? allRecords : records), [allRecords, records]);

    const [activeSubTab, setActiveSubTab] = useState<'kardex' | 'cheques'>('kardex');
    const [searchTerm, setSearchTerm] = useState('');
    const [selectedShippingCompany, setSelectedShippingCompany] = useState<string>('');
    const [archiveFilter, setArchiveFilter] = useState<'all' | 'active' | 'archived'>('all');
    const [chequeStatusFilter, setChequeStatusFilter] = useState<'all' | 'pending' | 'returned'>('all');

    // Refund Modal State
    const [refundModalOpen, setRefundModalOpen] = useState(false);
    const [refundTargetCompany, setRefundTargetCompany] = useState<string>('');
    const [refundTargetDepositKey, setRefundTargetDepositKey] = useState<string>(''); // `${recordId}::${depositId}`
    const [refundAmount, setRefundAmount] = useState<number>(0);
    const [refundDate, setRefundDate] = useState<string>('');
    const [refundBank, setRefundBank] = useState<string>('');
    const [refundCustomBank, setRefundCustomBank] = useState<string>('');
    const [refundDescription, setRefundDescription] = useState<string>('');
    const [refundError, setRefundError] = useState<string>('');
    const [isSavingRefund, setIsSavingRefund] = useState(false);

    // Cheque Return Modal State
    const [chequeReturnModal, setChequeReturnModal] = useState<FlattenedShippingCheque | null>(null);
    const [chequeReturnDate, setChequeReturnDate] = useState<string>('');
    const [chequeReturnNote, setChequeReturnNote] = useState<string>('');
    const [isSavingChequeReturn, setIsSavingChequeReturn] = useState(false);

    const allDeposits = useMemo(() => extractShippingDeposits(records), [records]);
    const allCheques = useMemo(() => extractShippingGuaranteeCheques(records), [records]);

    const shippingCompaniesList = useMemo(() => {
        const set = new Set<string>(collectKnownShippingCompanies(sourceRecords));
        allDeposits.forEach((d) => set.add(d.shippingCompany));
        allCheques.forEach((c) => set.add(c.shippingCompany));
        return Array.from(set).filter(Boolean).sort((a, b) => a.localeCompare(b, 'fa'));
    }, [sourceRecords, allDeposits, allCheques]);

    // Filter deposits and cheques by top filters (Archive status, Shipping Company, Search)
    const filteredDeposits = useMemo(() => {
        const term = searchTerm.trim().toLowerCase();
        return allDeposits.filter((d) => {
            if (archiveFilter === 'active' && d.isArchived) return false;
            if (archiveFilter === 'archived' && !d.isArchived) return false;
            if (selectedShippingCompany && d.shippingCompany !== selectedShippingCompany) return false;
            if (!term) return true;
            return (
                d.shippingCompany.toLowerCase().includes(term) ||
                d.fileNumber.toLowerCase().includes(term) ||
                d.goodsName.toLowerCase().includes(term) ||
                d.company.toLowerCase().includes(term) ||
                d.bank.toLowerCase().includes(term) ||
                d.description.toLowerCase().includes(term) ||
                d.refunds.some((rf) =>
                    (rf.bank || '').toLowerCase().includes(term) ||
                    (rf.description || '').toLowerCase().includes(term)
                )
            );
        });
    }, [allDeposits, archiveFilter, selectedShippingCompany, searchTerm]);

    const filteredCheques = useMemo(() => {
        const term = searchTerm.trim().toLowerCase();
        return allCheques.filter((c) => {
            if (archiveFilter === 'active' && c.isArchived) return false;
            if (archiveFilter === 'archived' && !c.isArchived) return false;
            if (selectedShippingCompany && c.shippingCompany !== selectedShippingCompany) return false;
            if (chequeStatusFilter === 'pending' && c.isReturned) return false;
            if (chequeStatusFilter === 'returned' && !c.isReturned) return false;
            if (!term) return true;
            return (
                c.shippingCompany.toLowerCase().includes(term) ||
                c.chequeNumber.toLowerCase().includes(term) ||
                (c.sayadId || '').toLowerCase().includes(term) ||
                c.bank.toLowerCase().includes(term) ||
                c.fileNumber.toLowerCase().includes(term) ||
                c.goodsName.toLowerCase().includes(term) ||
                c.company.toLowerCase().includes(term)
            );
        });
    }, [allCheques, archiveFilter, selectedShippingCompany, chequeStatusFilter, searchTerm]);

    // Company summaries computed across filtered deposits/cheques (ignoring shipping company filter if user wants to pick companies?
    // Actually keep company summaries respecting archiveFilter + searchTerm so clicking a company highlights its Kardex cleanly)
    const summariesSourceDeposits = useMemo(() => {
        const term = searchTerm.trim().toLowerCase();
        return allDeposits.filter((d) => {
            if (archiveFilter === 'active' && d.isArchived) return false;
            if (archiveFilter === 'archived' && !d.isArchived) return false;
            if (!term) return true;
            return (
                d.shippingCompany.toLowerCase().includes(term) ||
                d.fileNumber.toLowerCase().includes(term) ||
                d.goodsName.toLowerCase().includes(term) ||
                d.company.toLowerCase().includes(term) ||
                d.bank.toLowerCase().includes(term)
            );
        });
    }, [allDeposits, archiveFilter, searchTerm]);

    const summariesSourceCheques = useMemo(() => {
        const term = searchTerm.trim().toLowerCase();
        return allCheques.filter((c) => {
            if (archiveFilter === 'active' && c.isArchived) return false;
            if (archiveFilter === 'archived' && !c.isArchived) return false;
            if (!term) return true;
            return (
                c.shippingCompany.toLowerCase().includes(term) ||
                c.chequeNumber.toLowerCase().includes(term) ||
                (c.sayadId || '').toLowerCase().includes(term) ||
                c.fileNumber.toLowerCase().includes(term) ||
                c.goodsName.toLowerCase().includes(term)
            );
        });
    }, [allCheques, archiveFilter, searchTerm]);

    const companySummaries = useMemo(
        () => buildShippingCompanySummaries(summariesSourceDeposits, summariesSourceCheques),
        [summariesSourceDeposits, summariesSourceCheques]
    );

    const kardexRows = useMemo(
        () => buildShippingKardex(filteredDeposits, selectedShippingCompany || undefined),
        [filteredDeposits, selectedShippingCompany]
    );

    const kpis = useMemo(() => {
        const totalPaid = filteredDeposits.reduce((s, d) => s + d.amount, 0);
        const totalRefunded = filteredDeposits.reduce((s, d) => s + d.refundedTotal, 0);
        const totalRemaining = totalPaid - totalRefunded;
        const activeCheques = filteredCheques.filter((c) => !c.isReturned);
        const activeChequeAmount = activeCheques.reduce((s, c) => s + c.amount, 0);
        return {
            totalPaid,
            totalRefunded,
            totalRemaining,
            activeChequeCount: activeCheques.length,
            activeChequeAmount,
        };
    }, [filteredDeposits, filteredCheques]);

    // All deposits available for refund registration (including archived files!)
    const candidateDepositsForModal = useMemo(() => {
        const base = allDeposits.filter((d) =>
            refundTargetCompany ? d.shippingCompany === refundTargetCompany : true
        );
        return [...base].sort((a, b) => {
            // Prioritize open balance deposits first, then newest
            if ((b.remainingBalance > 0 ? 1 : 0) !== (a.remainingBalance > 0 ? 1 : 0)) {
                return (b.remainingBalance > 0 ? 1 : 0) - (a.remainingBalance > 0 ? 1 : 0);
            }
            return (b.createdAt || 0) - (a.createdAt || 0);
        });
    }, [allDeposits, refundTargetCompany]);

    const openRefundModal = (presetDeposit?: FlattenedShippingDeposit, presetCompany?: string) => {
        const company = presetDeposit?.shippingCompany || presetCompany || selectedShippingCompany || '';
        setRefundTargetCompany(company);
        if (presetDeposit) {
            setRefundTargetDepositKey(`${presetDeposit.recordId}::${presetDeposit.id}`);
            setRefundAmount(presetDeposit.remainingBalance > 0 ? presetDeposit.remainingBalance : presetDeposit.amount);
        } else {
            const firstOpen = allDeposits.find(
                (d) => (!company || d.shippingCompany === company) && d.remainingBalance > 0
            ) || allDeposits.find((d) => !company || d.shippingCompany === company);
            setRefundTargetDepositKey(firstOpen ? `${firstOpen.recordId}::${firstOpen.id}` : '');
            setRefundAmount(firstOpen && firstOpen.remainingBalance > 0 ? firstOpen.remainingBalance : 0);
        }
        setRefundDate('');
        setRefundBank(banks[0] || '');
        setRefundCustomBank('');
        setRefundDescription('');
        setRefundError('');
        setRefundModalOpen(true);
    };

    const handleDepositSelectionChange = (key: string) => {
        setRefundTargetDepositKey(key);
        const [recId, depId] = key.split('::');
        const found = allDeposits.find((d) => d.recordId === recId && d.id === depId);
        if (found) {
            setRefundTargetCompany(found.shippingCompany);
            if (found.remainingBalance > 0) {
                setRefundAmount(found.remainingBalance);
            }
        }
    };

    const handleSaveRefund = async (e: React.FormEvent) => {
        e.preventDefault();
        setRefundError('');

        if (!refundTargetDepositKey) {
            setRefundError('لطفاً سپرده / پرونده مرتبط را انتخاب کنید.');
            return;
        }
        if (!refundAmount || refundAmount <= 0) {
            setRefundError('مبلغ دریافت / استرداد باید بزرگتر از صفر باشد.');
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

        const [recId, depId] = refundTargetDepositKey.split('::');
        const targetRecord = sourceRecords.find((r) => r.id === recId) || records.find((r) => r.id === recId);
        if (!targetRecord) {
            setRefundError('پرونده تجاری مرتبط یافت نشد.');
            return;
        }

        const newRefund: ShippingDepositRefund = {
            id: generateUUID(),
            amount: Number(refundAmount),
            date: refundDate.trim(),
            bank: effectiveBank,
            description: refundDescription.trim() || 'دریافت / استرداد سپرده کشتیرانی',
            createdAt: Date.now(),
            createdBy: currentUser?.fullName || currentUser?.username || 'system',
        };

        setIsSavingRefund(true);
        try {
            const clr = targetRecord.clearanceData || { receipts: [], payments: [], deposits: [], guaranteeCheques: [] };
            let existingDeposits: ShippingDeposit[] = Array.isArray(clr.deposits) ? [...clr.deposits] : [];
            let existingPayments = Array.isArray(clr.payments) ? [...clr.payments] : [];

            const depIdx = existingDeposits.findIndex((d) => d.id === depId);
            if (depIdx >= 0) {
                const targetDep = existingDeposits[depIdx];
                existingDeposits[depIdx] = {
                    ...targetDep,
                    refunds: [...(targetDep.refunds || []), newRefund],
                };
            } else {
                // اگر سپرده قبلاً در آرایه payments ثبت شده بود، به ساختار استاندارد deposits ارتقا می‌یابد
                const legacyPay = existingPayments.find((p) => p.id === depId);
                if (!legacyPay) {
                    setRefundError('ردیف سپرده انتخاب‌شده یافت نشد.');
                    setIsSavingRefund(false);
                    return;
                }
                existingPayments = existingPayments.filter((p) => p.id !== depId);
                existingDeposits.push({
                    id: legacyPay.id,
                    shippingCompany: normalizeShippingCompanyName(legacyPay.shippingCompany || refundTargetCompany),
                    amount: Number(legacyPay.amount) || 0,
                    date: legacyPay.date || '',
                    bank: legacyPay.bank || legacyPay.payingBank || '',
                    part: legacyPay.part || '',
                    description: legacyPay.part || 'سپرده کشتیرانی',
                    includeInFinalCost: legacyPay.includeInFinalCost === true,
                    refunds: [newRefund],
                });
            }

            const nextClearance = {
                ...clr,
                payments: existingPayments,
                deposits: existingDeposits,
            };

            const nextStages = { ...(targetRecord.stages || {}) };
            const existingStage = nextStages[TradeStage.CLEARANCE_DOCS] || {
                stage: TradeStage.CLEARANCE_DOCS,
                isCompleted: Boolean(nextClearance.receipts?.length),
                description: '',
                costRial: 0,
                costCurrency: 0,
                currencyType: targetRecord.mainCurrency || 'EUR',
                attachments: [],
                updatedAt: Date.now(),
                updatedBy: currentUser?.username || '',
            };
            nextStages[TradeStage.CLEARANCE_DOCS] = {
                ...existingStage,
                costRial: computeClearanceStageCostRial(nextClearance),
                updatedAt: Date.now(),
                updatedBy: currentUser?.username || '',
            };

            const updatedRecord: TradeRecord = {
                ...targetRecord,
                clearanceData: nextClearance,
                stages: nextStages,
            };

            await onUpdateRecord(updatedRecord);
            setRefundModalOpen(false);
        } catch (err) {
            console.error('Failed to save deposit refund:', err);
            setRefundError('خطا در ذخیره دریافت سپرده. لطفاً دوباره تلاش کنید.');
        } finally {
            setIsSavingRefund(false);
        }
    };

    const handleDeleteRefund = async (row: ShippingKardexRow) => {
        if (!row.refundId) return;
        const targetRecord = sourceRecords.find((r) => r.id === row.recordId) || records.find((r) => r.id === row.recordId);
        if (!targetRecord || !targetRecord.clearanceData?.deposits) return;

        const updatedDeposits = targetRecord.clearanceData.deposits.map((d) => {
            if (d.id !== row.depositId) return d;
            return {
                ...d,
                refunds: (d.refunds || []).filter((rf) => rf.id !== row.refundId),
            };
        });

        await onUpdateRecord({
            ...targetRecord,
            clearanceData: {
                ...targetRecord.clearanceData,
                deposits: updatedDeposits,
            },
        });
    };

    const handleToggleIncludeInFinalCost = async (row: ShippingKardexRow) => {
        const targetRecord = sourceRecords.find((r) => r.id === row.recordId) || records.find((r) => r.id === row.recordId);
        if (!targetRecord || !targetRecord.clearanceData) return;

        const clr = targetRecord.clearanceData;
        const nextDeposits = (clr.deposits || []).map((d) =>
            d.id === row.depositId ? { ...d, includeInFinalCost: !d.includeInFinalCost } : d
        );
        const nextPayments = (clr.payments || []).map((p) =>
            p.id === row.depositId && p.isDeposit ? { ...p, includeInFinalCost: !p.includeInFinalCost } : p
        );

        const nextClearance = {
            ...clr,
            deposits: nextDeposits,
            payments: nextPayments,
        };

        const nextStages = { ...(targetRecord.stages || {}) };
        if (nextStages[TradeStage.CLEARANCE_DOCS]) {
            nextStages[TradeStage.CLEARANCE_DOCS] = {
                ...nextStages[TradeStage.CLEARANCE_DOCS],
                costRial: computeClearanceStageCostRial(nextClearance),
                updatedAt: Date.now(),
            };
        }

        await onUpdateRecord({
            ...targetRecord,
            clearanceData: nextClearance,
            stages: nextStages,
        });
    };

    const openChequeReturnModal = (cheque: FlattenedShippingCheque) => {
        setChequeReturnModal(cheque);
        setChequeReturnDate(cheque.returnedDate || '');
        setChequeReturnNote(cheque.returnNote || '');
    };

    const handleConfirmChequeReturn = async (markReturned: boolean) => {
        if (!chequeReturnModal) return;
        const targetRecord =
            sourceRecords.find((r) => r.id === chequeReturnModal.recordId) ||
            records.find((r) => r.id === chequeReturnModal.recordId);
        if (!targetRecord || !targetRecord.clearanceData?.guaranteeCheques) return;

        setIsSavingChequeReturn(true);
        try {
            const nextCheques: ShippingGuaranteeCheque[] = targetRecord.clearanceData.guaranteeCheques.map((c) => {
                if (c.id !== chequeReturnModal.id) return c;
                return {
                    ...c,
                    isReturned: markReturned,
                    returnedDate: markReturned ? (chequeReturnDate.trim() || new Date().toLocaleDateString('fa-IR')) : '',
                    returnNote: markReturned ? chequeReturnNote.trim() : '',
                };
            });

            await onUpdateRecord({
                ...targetRecord,
                clearanceData: {
                    ...targetRecord.clearanceData,
                    guaranteeCheques: nextCheques,
                },
            });
            setChequeReturnModal(null);
        } finally {
            setIsSavingChequeReturn(false);
        }
    };

    const openRecordInModule = (recordId: string) => {
        if (!onNavigateToRecord) return;
        const rec = sourceRecords.find((r) => r.id === recordId) || records.find((r) => r.id === recordId);
        if (rec) {
            onNavigateToRecord(rec, 'clearance_docs');
        }
    };

    return (
        <div className="space-y-4 sm:space-y-5 text-right" dir="rtl">
            {/* Top KPI Summary Strip */}
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
                <div className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-xl p-4">
                    <div className="flex items-center justify-between text-xs text-slate-500 dark:text-zinc-400 font-medium mb-1.5">
                        <span>کل سپرده‌های پرداختی (ورود)</span>
                        <ArrowUpRight size={16} className="text-blue-600 dark:text-blue-400" />
                    </div>
                    <div className="text-lg sm:text-xl font-black font-mono tabular-nums text-slate-900 dark:text-zinc-100 dir-ltr text-left">
                        {formatCurrency(kpis.totalPaid)}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-zinc-400 mt-1">
                        تعداد {filteredDeposits.length} فقره سپرده ثبت‌شده
                    </div>
                </div>

                <div className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-xl p-4">
                    <div className="flex items-center justify-between text-xs text-slate-500 dark:text-zinc-400 font-medium mb-1.5">
                        <span>کل استرداد / دریافت‌شده (خروج)</span>
                        <ArrowDownLeft size={16} className="text-emerald-600 dark:text-emerald-400" />
                    </div>
                    <div className="text-lg sm:text-xl font-black font-mono tabular-nums text-emerald-700 dark:text-emerald-400 dir-ltr text-left">
                        {formatCurrency(kpis.totalRefunded)}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-zinc-400 mt-1">
                        شامل پرونده‌های جاری و بایگانی‌شده
                    </div>
                </div>

                <div className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-xl p-4">
                    <div className="flex items-center justify-between text-xs text-slate-500 dark:text-zinc-400 font-medium mb-1.5">
                        <span>مانده فعلی نزد کشتیرانی‌ها</span>
                        <Anchor size={16} className="text-amber-600 dark:text-amber-400" />
                    </div>
                    <div
                        className={`text-lg sm:text-xl font-black font-mono tabular-nums dir-ltr text-left ${
                            kpis.totalRemaining > 0
                                ? 'text-amber-700 dark:text-amber-400'
                                : 'text-emerald-700 dark:text-emerald-400'
                        }`}
                    >
                        {formatCurrency(kpis.totalRemaining)}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-zinc-400 mt-1">
                        {kpis.totalRemaining > 0 ? 'مطالبه باز نزد شرکت‌های کشتیرانی' : 'تسویه کامل یا بدون مانده'}
                    </div>
                </div>

                <div className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-xl p-4">
                    <div className="flex items-center justify-between text-xs text-slate-500 dark:text-zinc-400 font-medium mb-1.5">
                        <span>چک‌های ضمانت نزد کشتیرانی</span>
                        <ShieldCheck size={16} className="text-slate-700 dark:text-zinc-300" />
                    </div>
                    <div className="text-lg sm:text-xl font-black font-mono tabular-nums text-slate-900 dark:text-zinc-100 dir-ltr text-left">
                        {formatCurrency(kpis.activeChequeAmount)}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-zinc-400 mt-1">
                        {kpis.activeChequeCount} فقره چک فعال (خارج از قیمت تمام‌شده)
                    </div>
                </div>
            </div>

            {/* Filter & Action Toolbar */}
            <div className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-xl p-3 sm:p-4 space-y-3">
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                    {/* Sub-tab Switcher */}
                    <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-zinc-800 rounded-lg w-full lg:w-auto">
                        <button
                            type="button"
                            onClick={() => setActiveSubTab('kardex')}
                            className={`flex-1 lg:flex-initial min-h-[40px] px-3.5 py-2 rounded-md text-xs sm:text-sm font-bold transition-colors whitespace-nowrap flex items-center justify-center gap-1.5 ${
                                activeSubTab === 'kardex'
                                    ? 'bg-white dark:bg-zinc-900 text-blue-700 dark:text-blue-400 shadow-sm'
                                    : 'text-slate-600 dark:text-zinc-300 hover:text-slate-900'
                            }`}
                        >
                            <Receipt size={16} />
                            <span>کاردکس ریالی سپرده‌ها</span>
                        </button>
                        <button
                            type="button"
                            onClick={() => setActiveSubTab('cheques')}
                            className={`flex-1 lg:flex-initial min-h-[40px] px-3.5 py-2 rounded-md text-xs sm:text-sm font-bold transition-colors whitespace-nowrap flex items-center justify-center gap-1.5 ${
                                activeSubTab === 'cheques'
                                    ? 'bg-white dark:bg-zinc-900 text-blue-700 dark:text-blue-400 shadow-sm'
                                    : 'text-slate-600 dark:text-zinc-300 hover:text-slate-900'
                            }`}
                        >
                            <CreditCard size={16} />
                            <span>گزارش چک‌های ضمانت ({filteredCheques.length})</span>
                        </button>
                    </div>

                    {/* Primary CTA: Record Refund (always active, even for archived files) */}
                    <button
                        type="button"
                        onClick={() => openRefundModal()}
                        disabled={allDeposits.length === 0}
                        className="min-h-[44px] px-4 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed text-white rounded-lg text-xs sm:text-sm font-bold flex items-center justify-center gap-2 transition-colors whitespace-nowrap shrink-0"
                    >
                        <Plus size={16} />
                        <span>ثبت دریافت / استرداد سپرده</span>
                    </button>
                </div>

                {/* Filters Row */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                    <div className="relative">
                        <input
                            type="text"
                            value={searchTerm}
                            onChange={(e) => setSearchTerm(e.target.value)}
                            placeholder="جستجو کشتیرانی، پرونده، شماره چک، بانک..."
                            className="w-full min-h-[42px] border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-slate-900 dark:text-zinc-100 rounded-lg px-3 pl-9 text-xs sm:text-sm"
                        />
                        <Search size={16} className="absolute left-3 top-3 text-slate-400" />
                    </div>

                    <select
                        value={selectedShippingCompany}
                        onChange={(e) => setSelectedShippingCompany(e.target.value)}
                        className="w-full min-h-[42px] border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-slate-900 dark:text-zinc-100 rounded-lg px-3 text-xs sm:text-sm"
                    >
                        <option value="">همه شرکت‌های کشتیرانی</option>
                        {shippingCompaniesList.map((sc) => (
                            <option key={sc} value={sc}>
                                {sc}
                            </option>
                        ))}
                    </select>

                    <select
                        value={archiveFilter}
                        onChange={(e) => setArchiveFilter(e.target.value as any)}
                        className="w-full min-h-[42px] border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-slate-900 dark:text-zinc-100 rounded-lg px-3 text-xs sm:text-sm"
                    >
                        <option value="all">همه پرونده‌ها (جاری + بایگانی)</option>
                        <option value="active">فقط پرونده‌های جاری</option>
                        <option value="archived">فقط پرونده‌های بایگانی‌شده</option>
                    </select>

                    {activeSubTab === 'cheques' ? (
                        <select
                            value={chequeStatusFilter}
                            onChange={(e) => setChequeStatusFilter(e.target.value as any)}
                            className="w-full min-h-[42px] border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-slate-900 dark:text-zinc-100 rounded-lg px-3 text-xs sm:text-sm"
                        >
                            <option value="all">همه وضعیت‌های چک</option>
                            <option value="pending">فقط چک‌های نزد کشتیرانی</option>
                            <option value="returned">فقط چک‌های عودت‌شده</option>
                        </select>
                    ) : (
                        <div className="flex items-center justify-between gap-2 px-3 min-h-[42px] rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950/60 text-xs text-slate-600 dark:text-zinc-400">
                            <span>فیلتر فعال:</span>
                            <span className="font-bold text-slate-800 dark:text-zinc-200 truncate">
                                {selectedShippingCompany || 'کل کشتیرانی‌ها'}
                            </span>
                            {selectedShippingCompany && (
                                <button
                                    type="button"
                                    onClick={() => setSelectedShippingCompany('')}
                                    className="text-blue-600 hover:underline font-bold shrink-0"
                                >
                                    حذف فیلتر
                                </button>
                            )}
                        </div>
                    )}
                </div>
            </div>

            {activeSubTab === 'kardex' && (
                <>
                    {/* Section A: Company-by-Company Summary & Balance */}
                    <div className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-xl overflow-hidden">
                        <div className="px-4 py-3 border-b border-slate-200 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-2">
                            <div>
                                <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-zinc-100 flex items-center gap-2">
                                    <Building2 size={18} className="text-blue-600" />
                                    <span>خلاصه حساب و مانده به تفکیک شرکت کشتیرانی</span>
                                </h3>
                                <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
                                    با انتخاب هر شرکت کشتیرانی، کاردکس ریز ورود و خروج همان شرکت در پایین نمایش داده می‌شود.
                                </p>
                            </div>
                            {selectedShippingCompany && (
                                <button
                                    type="button"
                                    onClick={() => setSelectedShippingCompany('')}
                                    className="min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-300 dark:border-zinc-700 text-xs font-bold text-slate-700 dark:text-zinc-200 hover:bg-slate-50 dark:hover:bg-zinc-800"
                                >
                                    نمایش همه شرکت‌ها
                                </button>
                            )}
                        </div>

                        {companySummaries.length === 0 ? (
                            <div className="p-8 text-center text-slate-500 dark:text-zinc-400 text-sm">
                                هنوز هیچ سپرده یا چک ضمانتی برای شرکت‌های کشتیرانی ثبت نشده است.
                            </div>
                        ) : (
                            <>
                                {/* Desktop Summary Table */}
                                <div className="hidden md:block overflow-x-auto">
                                    <table className="w-full text-sm text-right">
                                        <thead className="bg-slate-50 dark:bg-zinc-800/70 text-slate-600 dark:text-zinc-300 text-xs border-b border-slate-200 dark:border-zinc-800">
                                            <tr>
                                                <th className="p-3">شرکت کشتیرانی</th>
                                                <th className="p-3 text-center">تعداد سپرده</th>
                                                <th className="p-3">جمع پرداختی (ورود)</th>
                                                <th className="p-3">جمع استرداد (خروج)</th>
                                                <th className="p-3">مانده نزد کشتیرانی</th>
                                                <th className="p-3">چک‌های ضمانت فعال</th>
                                                <th className="p-3 text-center">عملیات</th>
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y divide-slate-100 dark:divide-zinc-800">
                                            {companySummaries.map((cs) => {
                                                const isSelected = selectedShippingCompany === cs.shippingCompany;
                                                return (
                                                    <tr
                                                        key={cs.shippingCompany}
                                                        onClick={() =>
                                                            setSelectedShippingCompany(isSelected ? '' : cs.shippingCompany)
                                                        }
                                                        className={`cursor-pointer transition-colors ${
                                                            isSelected
                                                                ? 'bg-blue-50/80 dark:bg-blue-950/30'
                                                                : 'hover:bg-slate-50 dark:hover:bg-zinc-800/40'
                                                        }`}
                                                    >
                                                        <td className="p-3 font-bold text-slate-900 dark:text-zinc-100">
                                                            {cs.shippingCompany}
                                                        </td>
                                                        <td className="p-3 text-center font-mono tabular-nums text-xs text-slate-600 dark:text-zinc-300">
                                                            {cs.depositCount} مورد · {cs.refundCount} دریافت
                                                        </td>
                                                        <td className="p-3 font-mono tabular-nums font-bold text-slate-800 dark:text-zinc-200">
                                                            {formatCurrency(cs.totalPaid)}
                                                        </td>
                                                        <td className="p-3 font-mono tabular-nums font-bold text-emerald-700 dark:text-emerald-400">
                                                            {formatCurrency(cs.totalRefunded)}
                                                        </td>
                                                        <td
                                                            className={`p-3 font-mono tabular-nums font-black ${
                                                                cs.remainingBalance > 0
                                                                    ? 'text-amber-700 dark:text-amber-400'
                                                                    : 'text-emerald-700 dark:text-emerald-400'
                                                            }`}
                                                        >
                                                            {formatCurrency(cs.remainingBalance)}
                                                        </td>
                                                        <td className="p-3 text-xs text-slate-600 dark:text-zinc-300">
                                                            {cs.activeChequeCount > 0 ? (
                                                                <span className="font-mono tabular-nums font-bold text-slate-800 dark:text-zinc-100">
                                                                    {cs.activeChequeCount} چک ({formatCurrency(cs.activeChequeAmount)})
                                                                </span>
                                                            ) : (
                                                                <span className="text-slate-400">ندارد</span>
                                                            )}
                                                        </td>
                                                        <td
                                                            className="p-3 text-center"
                                                            onClick={(e) => e.stopPropagation()}
                                                        >
                                                            <button
                                                                type="button"
                                                                onClick={() => openRefundModal(undefined, cs.shippingCompany)}
                                                                disabled={cs.depositCount === 0}
                                                                className="px-3 py-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/50 dark:hover:bg-emerald-900/60 text-emerald-700 dark:text-emerald-300 text-xs font-bold border border-emerald-200 dark:border-emerald-800 disabled:opacity-40 whitespace-nowrap"
                                                            >
                                                                ثبت دریافت
                                                            </button>
                                                        </td>
                                                    </tr>
                                                );
                                            })}
                                        </tbody>
                                    </table>
                                </div>

                                {/* Mobile / Android Summary Cards */}
                                <div className="md:hidden divide-y divide-slate-100 dark:divide-zinc-800">
                                    {companySummaries.map((cs) => {
                                        const isSelected = selectedShippingCompany === cs.shippingCompany;
                                        return (
                                            <div
                                                key={cs.shippingCompany}
                                                onClick={() =>
                                                    setSelectedShippingCompany(isSelected ? '' : cs.shippingCompany)
                                                }
                                                className={`p-3.5 space-y-2.5 transition-colors ${
                                                    isSelected ? 'bg-blue-50/70 dark:bg-blue-950/30' : ''
                                                }`}
                                            >
                                                <div className="flex items-start justify-between gap-2">
                                                    <div>
                                                        <div className="font-bold text-sm text-slate-900 dark:text-zinc-100">
                                                            {cs.shippingCompany}
                                                        </div>
                                                        <div className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
                                                            {cs.depositCount} سپرده · {cs.refundCount} استرداد
                                                        </div>
                                                    </div>
                                                    <button
                                                        type="button"
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            openRefundModal(undefined, cs.shippingCompany);
                                                        }}
                                                        disabled={cs.depositCount === 0}
                                                        className="min-h-[40px] px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-bold disabled:opacity-40 shrink-0"
                                                    >
                                                        ثبت دریافت
                                                    </button>
                                                </div>
                                                <div className="grid grid-cols-3 gap-2 text-xs pt-1">
                                                    <div className="bg-slate-50 dark:bg-zinc-800/60 p-2 rounded-lg">
                                                        <div className="text-[11px] text-slate-500">ورود</div>
                                                        <div className="font-mono tabular-nums font-bold text-slate-800 dark:text-zinc-100 mt-0.5">
                                                            {formatCurrency(cs.totalPaid)}
                                                        </div>
                                                    </div>
                                                    <div className="bg-emerald-50/70 dark:bg-emerald-950/30 p-2 rounded-lg">
                                                        <div className="text-[11px] text-emerald-700 dark:text-emerald-400">خروج</div>
                                                        <div className="font-mono tabular-nums font-bold text-emerald-700 dark:text-emerald-300 mt-0.5">
                                                            {formatCurrency(cs.totalRefunded)}
                                                        </div>
                                                    </div>
                                                    <div className="bg-amber-50/70 dark:bg-amber-950/30 p-2 rounded-lg">
                                                        <div className="text-[11px] text-amber-700 dark:text-amber-400">مانده</div>
                                                        <div className="font-mono tabular-nums font-black text-amber-800 dark:text-amber-300 mt-0.5">
                                                            {formatCurrency(cs.remainingBalance)}
                                                        </div>
                                                    </div>
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            </>
                        )}
                    </div>

                    {/* Section B: Detailed Rial Kardex */}
                    <div className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-xl overflow-hidden">
                        <div className="px-4 py-3 border-b border-slate-200 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-2">
                            <div>
                                <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-zinc-100 flex items-center gap-2">
                                    <Receipt size={18} className="text-emerald-600" />
                                    <span>
                                        کاردکس ریالی دقیق ورود و خروج سپرده‌ها
                                        {selectedShippingCompany ? ` — ${selectedShippingCompany}` : ''}
                                    </span>
                                </h3>
                                <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
                                    گردش زمانی سپرده‌های پرداختی و مبالغ دریافتی به همراه مانده لحظه‌ای هر شرکت کشتیرانی
                                </p>
                            </div>
                        </div>

                        {kardexRows.length === 0 ? (
                            <div className="p-8 text-center text-slate-500 dark:text-zinc-400 text-sm space-y-2">
                                <div>گردشی با فیلتر فعلی ثبت نشده است.</div>
                                <div className="text-xs">
                                    از داخل پرونده تجاری (بخش حمل و گمرک ← ترخیصیه و انبار) سپرده‌های کشتیرانی را ثبت کنید.
                                </div>
                            </div>
                        ) : (
                            <>
                                {/* Desktop Kardex Table */}
                                <div className="hidden md:block overflow-x-auto">
                                    <table className="w-full text-sm text-right">
                                        <thead className="bg-slate-50 dark:bg-zinc-800/70 text-slate-600 dark:text-zinc-300 text-xs border-b border-slate-200 dark:border-zinc-800">
                                            <tr>
                                                <th className="p-3 w-12 text-center">#</th>
                                                <th className="p-3">تاریخ</th>
                                                <th className="p-3">نوع گردش</th>
                                                <th className="p-3">شرکت کشتیرانی</th>
                                                <th className="p-3">پرونده / کالا</th>
                                                <th className="p-3">بانک / شرح</th>
                                                <th className="p-3">ورود (سپرده)</th>
                                                <th className="p-3">خروج (دریافت)</th>
                                                <th className="p-3">مانده (ریال)</th>
                                                <th className="p-3 text-center">قیمت تمام‌شده / عملیات</th>
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y divide-slate-100 dark:divide-zinc-800">
                                            {kardexRows.map((row, idx) => {
                                                const matchingDeposit = allDeposits.find(
                                                    (d) => d.recordId === row.recordId && d.id === row.depositId
                                                );
                                                return (
                                                    <tr
                                                        key={row.id}
                                                        className={
                                                            row.entryType === 'refund'
                                                                ? 'bg-emerald-50/35 dark:bg-emerald-950/15 hover:bg-emerald-50/60'
                                                                : 'hover:bg-slate-50 dark:hover:bg-zinc-800/40'
                                                        }
                                                    >
                                                        <td className="p-3 text-center font-mono tabular-nums text-xs text-slate-500">
                                                            {idx + 1}
                                                        </td>
                                                        <td className="p-3 font-mono tabular-nums text-xs text-slate-700 dark:text-zinc-300 whitespace-nowrap">
                                                            {row.date || '---'}
                                                        </td>
                                                        <td className="p-3 whitespace-nowrap">
                                                            {row.entryType === 'deposit' ? (
                                                                <span className="inline-flex items-center gap-1 text-xs font-bold text-blue-700 dark:text-blue-400">
                                                                    <ArrowUpRight size={14} />
                                                                    <span>ورود سپرده</span>
                                                                </span>
                                                            ) : (
                                                                <span className="inline-flex items-center gap-1 text-xs font-bold text-emerald-700 dark:text-emerald-400">
                                                                    <ArrowDownLeft size={14} />
                                                                    <span>خروج / استرداد</span>
                                                                </span>
                                                            )}
                                                        </td>
                                                        <td className="p-3 font-bold text-slate-800 dark:text-zinc-100">
                                                            {row.shippingCompany}
                                                        </td>
                                                        <td className="p-3">
                                                            <div className="flex items-center gap-1.5 flex-wrap">
                                                                <button
                                                                    type="button"
                                                                    onClick={() => openRecordInModule(row.recordId)}
                                                                    className="font-mono font-bold text-xs text-blue-600 hover:underline flex items-center gap-1"
                                                                >
                                                                    <span>{row.fileNumber}</span>
                                                                    <ExternalLink size={12} />
                                                                </button>
                                                                {row.isArchived && (
                                                                    <span className="text-[11px] text-amber-700 dark:text-amber-400 font-medium">
                                                                        · بایگانی‌شده
                                                                    </span>
                                                                )}
                                                            </div>
                                                            <div className="text-xs text-slate-500 dark:text-zinc-400 truncate max-w-[180px]">
                                                                {row.goodsName} · {row.company}
                                                            </div>
                                                        </td>
                                                        <td className="p-3 text-xs">
                                                            <div className="font-bold text-slate-700 dark:text-zinc-200">
                                                                {row.bank || '---'}
                                                            </div>
                                                            <div className="text-slate-500 dark:text-zinc-400 truncate max-w-[200px]">
                                                                {row.description}
                                                            </div>
                                                        </td>
                                                        <td className="p-3 font-mono tabular-nums font-bold text-blue-700 dark:text-blue-400">
                                                            {row.debit > 0 ? formatCurrency(row.debit) : '-'}
                                                        </td>
                                                        <td className="p-3 font-mono tabular-nums font-bold text-emerald-700 dark:text-emerald-400">
                                                            {row.credit > 0 ? formatCurrency(row.credit) : '-'}
                                                        </td>
                                                        <td
                                                            className={`p-3 font-mono tabular-nums font-black ${
                                                                row.runningBalance > 0
                                                                    ? 'text-amber-700 dark:text-amber-400'
                                                                    : 'text-emerald-700 dark:text-emerald-400'
                                                            }`}
                                                        >
                                                            {formatCurrency(row.runningBalance)}
                                                        </td>
                                                        <td className="p-3 text-center">
                                                            {row.entryType === 'deposit' ? (
                                                                <div className="flex items-center justify-center gap-2">
                                                                    <label className="inline-flex items-center gap-1.5 text-[11px] cursor-pointer text-slate-700 dark:text-zinc-300 select-none">
                                                                        <input
                                                                            type="checkbox"
                                                                            checked={Boolean(row.includeInFinalCost)}
                                                                            onChange={() => handleToggleIncludeInFinalCost(row)}
                                                                            className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                                                                        />
                                                                        <span>در محاسبه نهایی</span>
                                                                    </label>
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => openRefundModal(matchingDeposit)}
                                                                        className="px-2.5 py-1 rounded bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 text-xs font-bold border border-emerald-200 dark:border-emerald-800 whitespace-nowrap"
                                                                    >
                                                                        ثبت دریافت
                                                                    </button>
                                                                </div>
                                                            ) : (
                                                                <button
                                                                    type="button"
                                                                    onClick={() => handleDeleteRefund(row)}
                                                                    className="p-1.5 text-red-500 hover:text-red-700 hover:bg-red-50 dark:hover:bg-red-950/40 rounded"
                                                                    title="حذف ردیف استرداد"
                                                                >
                                                                    <Trash2 size={15} />
                                                                </button>
                                                            )}
                                                        </td>
                                                    </tr>
                                                );
                                            })}
                                        </tbody>
                                    </table>
                                </div>

                                {/* Mobile / Android Kardex Ledger Cards */}
                                <div className="md:hidden divide-y divide-slate-100 dark:divide-zinc-800">
                                    {kardexRows.map((row) => {
                                        const matchingDeposit = allDeposits.find(
                                            (d) => d.recordId === row.recordId && d.id === row.depositId
                                        );
                                        return (
                                            <div
                                                key={row.id}
                                                className={`p-3.5 space-y-2.5 ${
                                                    row.entryType === 'refund'
                                                        ? 'bg-emerald-50/35 dark:bg-emerald-950/15'
                                                        : ''
                                                }`}
                                            >
                                                <div className="flex items-start justify-between gap-2">
                                                    <div className="space-y-0.5">
                                                        <div className="flex items-center gap-2 flex-wrap">
                                                            <span
                                                                className={`text-xs font-bold ${
                                                                    row.entryType === 'deposit'
                                                                        ? 'text-blue-700 dark:text-blue-400'
                                                                        : 'text-emerald-700 dark:text-emerald-400'
                                                                }`}
                                                            >
                                                                {row.entryType === 'deposit'
                                                                    ? 'ورود سپرده'
                                                                    : 'خروج / استرداد'}
                                                            </span>
                                                            <span className="text-slate-400">·</span>
                                                            <span className="font-mono tabular-nums text-xs text-slate-600 dark:text-zinc-300">
                                                                {row.date || '---'}
                                                            </span>
                                                            {row.isArchived && (
                                                                <>
                                                                    <span className="text-slate-400">·</span>
                                                                    <span className="text-xs text-amber-700 dark:text-amber-400 font-medium">
                                                                        بایگانی‌شده
                                                                    </span>
                                                                </>
                                                            )}
                                                        </div>
                                                        <div className="font-bold text-sm text-slate-900 dark:text-zinc-100">
                                                            {row.shippingCompany}
                                                        </div>
                                                        <div className="text-xs text-slate-500 dark:text-zinc-400">
                                                            پرونده {row.fileNumber} · {row.goodsName}
                                                        </div>
                                                    </div>
                                                    <div className="text-left shrink-0">
                                                        <div
                                                            className={`font-mono tabular-nums font-black text-sm ${
                                                                row.entryType === 'deposit'
                                                                    ? 'text-blue-700 dark:text-blue-400'
                                                                    : 'text-emerald-700 dark:text-emerald-400'
                                                            }`}
                                                        >
                                                            {row.entryType === 'deposit'
                                                                ? `+${formatCurrency(row.debit)}`
                                                                : `-${formatCurrency(row.credit)}`}
                                                        </div>
                                                        <div className="text-[11px] font-mono tabular-nums text-slate-500 mt-0.5">
                                                            مانده: {formatCurrency(row.runningBalance)}
                                                        </div>
                                                    </div>
                                                </div>

                                                <div className="text-xs text-slate-600 dark:text-zinc-300">
                                                    <span>بانک: {row.bank || '---'}</span>
                                                    {row.description && (
                                                        <>
                                                            <span className="mx-1.5 text-slate-400">·</span>
                                                            <span>{row.description}</span>
                                                        </>
                                                    )}
                                                </div>

                                                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                                                    {row.entryType === 'deposit' ? (
                                                        <>
                                                            <label className="min-h-[40px] inline-flex items-center gap-2 text-xs text-slate-700 dark:text-zinc-300">
                                                                <input
                                                                    type="checkbox"
                                                                    checked={Boolean(row.includeInFinalCost)}
                                                                    onChange={() => handleToggleIncludeInFinalCost(row)}
                                                                    className="w-4 h-4 rounded border-slate-300 text-blue-600"
                                                                />
                                                                <span>محاسبه در قیمت تمام‌شده</span>
                                                            </label>
                                                            <button
                                                                type="button"
                                                                onClick={() => openRefundModal(matchingDeposit)}
                                                                className="min-h-[40px] px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-bold"
                                                            >
                                                                ثبت دریافت / استرداد
                                                            </button>
                                                        </>
                                                    ) : (
                                                        <button
                                                            type="button"
                                                            onClick={() => handleDeleteRefund(row)}
                                                            className="min-h-[40px] px-3 py-1.5 rounded-lg bg-red-50 text-red-700 text-xs font-bold flex items-center gap-1"
                                                        >
                                                            <Trash2 size={14} />
                                                            <span>حذف ردیف استرداد</span>
                                                        </button>
                                                    )}
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            </>
                        )}
                    </div>
                </>
            )}

            {activeSubTab === 'cheques' && (
                <div className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-xl overflow-hidden">
                    <div className="px-4 py-3 border-b border-slate-200 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-2">
                        <div>
                            <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-zinc-100 flex items-center gap-2">
                                <CreditCard size={18} className="text-amber-600" />
                                <span>گزارش چک‌های ضمانت سپرده کشتیرانی</span>
                            </h3>
                            <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
                                چک‌های ضمانت هرگز وارد محاسبه قیمت تمام‌شده نمی‌شوند و وضعیت نگهداری نزد کشتیرانی یا عودت آن‌ها اینجا پیگیری می‌شود.
                            </p>
                        </div>
                        <div className="flex items-center gap-3 text-xs font-mono tabular-nums">
                            <span className="text-amber-700 dark:text-amber-400 font-bold">
                                نزد کشتیرانی: {filteredCheques.filter((c) => !c.isReturned).length} فقره
                            </span>
                            <span className="text-slate-300">|</span>
                            <span className="text-emerald-700 dark:text-emerald-400 font-bold">
                                عودت‌شده: {filteredCheques.filter((c) => c.isReturned).length} فقره
                            </span>
                        </div>
                    </div>

                    {filteredCheques.length === 0 ? (
                        <div className="p-8 text-center text-slate-500 dark:text-zinc-400 text-sm">
                            چک ضمانت کشتیرانی مطابق فیلتر انتخاب‌شده یافت نشد.
                        </div>
                    ) : (
                        <>
                            {/* Desktop Cheques Table */}
                            <div className="hidden md:block overflow-x-auto">
                                <table className="w-full text-sm text-right">
                                    <thead className="bg-slate-50 dark:bg-zinc-800/70 text-slate-600 dark:text-zinc-300 text-xs border-b border-slate-200 dark:border-zinc-800">
                                        <tr>
                                            <th className="p-3">شرکت کشتیرانی</th>
                                            <th className="p-3">شماره چک / صیادی</th>
                                            <th className="p-3">پرونده / کالا</th>
                                            <th className="p-3">بانک صادرکننده</th>
                                            <th className="p-3">تاریخ سررسید / صدور</th>
                                            <th className="p-3">مبلغ چک (ریال)</th>
                                            <th className="p-3">وضعیت چک</th>
                                            <th className="p-3 text-center">عملیات</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-100 dark:divide-zinc-800">
                                        {filteredCheques.map((c) => (
                                            <tr key={`${c.recordId}_${c.id}`} className="hover:bg-slate-50 dark:hover:bg-zinc-800/40">
                                                <td className="p-3 font-bold text-slate-900 dark:text-zinc-100">
                                                    {c.shippingCompany}
                                                </td>
                                                <td className="p-3">
                                                    <div className="font-mono tabular-nums font-bold text-slate-800 dark:text-zinc-100">
                                                        {c.chequeNumber}
                                                    </div>
                                                    {c.sayadId && (
                                                        <div className="text-[11px] font-mono tabular-nums text-slate-500">
                                                            صیادی: {c.sayadId}
                                                        </div>
                                                    )}
                                                </td>
                                                <td className="p-3">
                                                    <div className="flex items-center gap-1.5 flex-wrap">
                                                        <button
                                                            type="button"
                                                            onClick={() => openRecordInModule(c.recordId)}
                                                            className="font-mono font-bold text-xs text-blue-600 hover:underline flex items-center gap-1"
                                                        >
                                                            <span>{c.fileNumber}</span>
                                                            <ExternalLink size={12} />
                                                        </button>
                                                        {c.isArchived && (
                                                            <span className="text-[11px] text-amber-700 dark:text-amber-400">
                                                                · بایگانی‌شده
                                                            </span>
                                                        )}
                                                    </div>
                                                    <div className="text-xs text-slate-500 dark:text-zinc-400 truncate max-w-[180px]">
                                                        {c.goodsName} · {c.company}
                                                    </div>
                                                </td>
                                                <td className="p-3 text-xs font-medium text-slate-700 dark:text-zinc-300">
                                                    {c.bank || '---'}
                                                </td>
                                                <td className="p-3 font-mono tabular-nums text-xs text-slate-700 dark:text-zinc-300">
                                                    {c.dueDate || '---'}
                                                </td>
                                                <td className="p-3 font-mono tabular-nums font-bold text-slate-900 dark:text-zinc-100">
                                                    {formatCurrency(c.amount)}
                                                </td>
                                                <td className="p-3">
                                                    {c.isReturned ? (
                                                        <div className="text-xs text-emerald-700 dark:text-emerald-400 font-bold">
                                                            <div className="flex items-center gap-1">
                                                                <CheckCircle2 size={14} />
                                                                <span>عودت شده</span>
                                                            </div>
                                                            {c.returnedDate && (
                                                                <div className="text-[11px] font-mono text-slate-500 mt-0.5">
                                                                    تاریخ عودت: {c.returnedDate}
                                                                </div>
                                                            )}
                                                            {c.returnNote && (
                                                                <div className="text-[11px] text-slate-500 font-normal">
                                                                    {c.returnNote}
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
                                                    <button
                                                        type="button"
                                                        onClick={() => openChequeReturnModal(c)}
                                                        className={`px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap border transition-colors ${
                                                            c.isReturned
                                                                ? 'bg-slate-50 hover:bg-slate-100 dark:bg-zinc-800 text-slate-700 dark:text-zinc-200 border-slate-200 dark:border-zinc-700'
                                                                : 'bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800'
                                                        }`}
                                                    >
                                                        {c.isReturned ? 'ویرایش / بازگردانی' : 'ثبت عودت چک'}
                                                    </button>
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>

                            {/* Mobile / Android Cheques Cards */}
                            <div className="md:hidden divide-y divide-slate-100 dark:divide-zinc-800">
                                {filteredCheques.map((c) => (
                                    <div key={`${c.recordId}_${c.id}`} className="p-3.5 space-y-2.5">
                                        <div className="flex items-start justify-between gap-2">
                                            <div>
                                                <div className="font-bold text-sm text-slate-900 dark:text-zinc-100">
                                                    {c.shippingCompany}
                                                </div>
                                                <div className="text-xs font-mono tabular-nums text-slate-600 dark:text-zinc-300 mt-0.5">
                                                    چک {c.chequeNumber}
                                                    {c.sayadId ? ` · صیادی ${c.sayadId}` : ''}
                                                </div>
                                            </div>
                                            <div className="text-left">
                                                <div className="font-mono tabular-nums font-black text-sm text-slate-900 dark:text-zinc-100">
                                                    {formatCurrency(c.amount)}
                                                </div>
                                                <div
                                                    className={`text-xs font-bold mt-0.5 ${
                                                        c.isReturned
                                                            ? 'text-emerald-700 dark:text-emerald-400'
                                                            : 'text-amber-700 dark:text-amber-400'
                                                    }`}
                                                >
                                                    {c.isReturned ? 'عودت شده' : 'نزد کشتیرانی'}
                                                </div>
                                            </div>
                                        </div>
                                        <div className="text-xs text-slate-500 dark:text-zinc-400 flex flex-wrap gap-x-2 gap-y-1">
                                            <span>پرونده {c.fileNumber}</span>
                                            <span>·</span>
                                            <span>{c.bank || '---'}</span>
                                            <span>·</span>
                                            <span className="font-mono tabular-nums">سررسید: {c.dueDate || '---'}</span>
                                            {c.isArchived && (
                                                <>
                                                    <span>·</span>
                                                    <span className="text-amber-700 dark:text-amber-400">بایگانی‌شده</span>
                                                </>
                                            )}
                                        </div>
                                        {c.isReturned && c.returnedDate && (
                                            <div className="text-xs text-emerald-700 dark:text-emerald-400">
                                                تاریخ عودت: <span className="font-mono">{c.returnedDate}</span>
                                                {c.returnNote ? ` — ${c.returnNote}` : ''}
                                            </div>
                                        )}
                                        <div className="flex justify-end pt-1">
                                            <button
                                                type="button"
                                                onClick={() => openChequeReturnModal(c)}
                                                className={`min-h-[42px] px-4 py-2 rounded-lg text-xs font-bold ${
                                                    c.isReturned
                                                        ? 'bg-slate-100 dark:bg-zinc-800 text-slate-700 dark:text-zinc-200'
                                                        : 'bg-amber-600 text-white'
                                                }`}
                                            >
                                                {c.isReturned ? 'ویرایش وضعیت عودت' : 'ثبت عودت چک'}
                                            </button>
                                        </div>
                                    </div>
                                ))}
                            </div>
                        </>
                    )}
                </div>
            )}

            {/* Modal: Register Deposit Refund (Works on Active + Archived files) */}
            {refundModalOpen && (
                <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-3 sm:p-4">
                    <div className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl shadow-xl w-full max-w-lg max-h-[92vh] overflow-y-auto">
                        <div className="px-5 py-4 border-b border-slate-200 dark:border-zinc-800 flex items-center justify-between">
                            <div>
                                <h3 className="font-bold text-base text-slate-900 dark:text-zinc-100">
                                    ثبت دریافت / استرداد سپرده کشتیرانی
                                </h3>
                                <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
                                    برای پرونده‌های جاری و حتی پرونده‌های بایگانی‌شده قابل ثبت است.
                                </p>
                            </div>
                            <button
                                type="button"
                                onClick={() => setRefundModalOpen(false)}
                                className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-zinc-800 text-slate-500"
                            >
                                <X size={18} />
                            </button>
                        </div>

                        <form onSubmit={handleSaveRefund} className="p-5 space-y-4">
                            {refundError && (
                                <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-red-700 dark:text-red-300 text-xs font-bold">
                                    {refundError}
                                </div>
                            )}

                            <div className="space-y-1.5">
                                <label className="text-xs font-bold text-slate-700 dark:text-zinc-200 block">
                                    فیلتر شرکت کشتیرانی
                                </label>
                                <select
                                    value={refundTargetCompany}
                                    onChange={(e) => {
                                        const comp = e.target.value;
                                        setRefundTargetCompany(comp);
                                        const match = allDeposits.find(
                                            (d) => (!comp || d.shippingCompany === comp) && d.remainingBalance > 0
                                        ) || allDeposits.find((d) => !comp || d.shippingCompany === comp);
                                        if (match) {
                                            setRefundTargetDepositKey(`${match.recordId}::${match.id}`);
                                            setRefundAmount(match.remainingBalance > 0 ? match.remainingBalance : match.amount);
                                        } else {
                                            setRefundTargetDepositKey('');
                                        }
                                    }}
                                    className="w-full min-h-[42px] border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-slate-900 dark:text-zinc-100 rounded-lg px-3 text-sm"
                                >
                                    <option value="">همه شرکت‌های کشتیرانی</option>
                                    {shippingCompaniesList.map((sc) => (
                                        <option key={sc} value={sc}>
                                            {sc}
                                        </option>
                                    ))}
                                </select>
                            </div>

                            <div className="space-y-1.5">
                                <label className="text-xs font-bold text-slate-700 dark:text-zinc-200 block">
                                    انتخاب سپرده / پرونده مرتبط *
                                </label>
                                <select
                                    value={refundTargetDepositKey}
                                    onChange={(e) => handleDepositSelectionChange(e.target.value)}
                                    className="w-full min-h-[42px] border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-slate-900 dark:text-zinc-100 rounded-lg px-3 text-xs sm:text-sm"
                                    required
                                >
                                    <option value="">انتخاب سپرده...</option>
                                    {candidateDepositsForModal.map((d) => (
                                        <option key={`${d.recordId}::${d.id}`} value={`${d.recordId}::${d.id}`}>
                                            {d.shippingCompany} | پرونده {d.fileNumber}
                                            {d.isArchived ? ' (بایگانی)' : ''} | مانده: {formatCurrency(d.remainingBalance)} ریال
                                        </option>
                                    ))}
                                </select>
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                <div className="space-y-1.5">
                                    <label className="text-xs font-bold text-slate-700 dark:text-zinc-200 block">
                                        مبلغ دریافتی (ریال) *
                                    </label>
                                    <FormattedNumberInput
                                        value={refundAmount}
                                        onChange={(val) => setRefundAmount(val)}
                                        className="w-full min-h-[42px] border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-slate-900 dark:text-zinc-100 rounded-lg px-3 text-sm dir-ltr font-mono font-bold"
                                        placeholder="مبلغ به ریال"
                                    />
                                </div>
                                <div className="space-y-1.5">
                                    <label className="text-xs font-bold text-slate-700 dark:text-zinc-200 block">
                                        تاریخ دریافت *
                                    </label>
                                    <TradeDatePicker
                                        value={refundDate}
                                        onChange={(val) => setRefundDate(val)}
                                        placeholder="۱۴۰۵/۰۱/۰۱"
                                    />
                                </div>
                            </div>

                            <div className="space-y-1.5">
                                <label className="text-xs font-bold text-slate-700 dark:text-zinc-200 block">
                                    بانک واریزشده *
                                </label>
                                <select
                                    value={refundBank}
                                    onChange={(e) => setRefundBank(e.target.value)}
                                    className="w-full min-h-[42px] border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-slate-900 dark:text-zinc-100 rounded-lg px-3 text-sm"
                                >
                                    <option value="">انتخاب بانک...</option>
                                    {banks.map((b) => (
                                        <option key={b} value={b}>
                                            {b}
                                        </option>
                                    ))}
                                    <option value="__custom__">سایر / ورود دستی نام بانک</option>
                                </select>
                                {refundBank === '__custom__' && (
                                    <input
                                        type="text"
                                        value={refundCustomBank}
                                        onChange={(e) => setRefundCustomBank(e.target.value)}
                                        placeholder="نام بانک را بنویسید..."
                                        className="w-full min-h-[40px] border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 rounded-lg px-3 text-sm mt-2"
                                    />
                                )}
                            </div>

                            <div className="space-y-1.5">
                                <label className="text-xs font-bold text-slate-700 dark:text-zinc-200 block">
                                    توضیحات / شماره فیش
                                </label>
                                <input
                                    type="text"
                                    value={refundDescription}
                                    onChange={(e) => setRefundDescription(e.target.value)}
                                    placeholder="مثلاً استرداد کامل سپرده کانتینر پس از عودت"
                                    className="w-full min-h-[42px] border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-slate-900 dark:text-zinc-100 rounded-lg px-3 text-sm"
                                />
                            </div>

                            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200 dark:border-zinc-800">
                                <button
                                    type="button"
                                    onClick={() => setRefundModalOpen(false)}
                                    className="min-h-[42px] px-4 py-2 rounded-lg border border-slate-300 dark:border-zinc-700 text-xs sm:text-sm font-bold text-slate-700 dark:text-zinc-300"
                                >
                                    انصراف
                                </button>
                                <button
                                    type="submit"
                                    disabled={isSavingRefund}
                                    className="min-h-[42px] px-5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-bold flex items-center gap-2 disabled:opacity-50"
                                >
                                    {isSavingRefund ? <Loader2 size={16} className="animate-spin" /> : <CheckCircle2 size={16} />}
                                    <span>ثبت دریافت سپرده</span>
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            {/* Modal: Mark Guarantee Cheque Returned / Active */}
            {chequeReturnModal && (
                <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-3 sm:p-4">
                    <div className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl shadow-xl w-full max-w-md">
                        <div className="px-5 py-4 border-b border-slate-200 dark:border-zinc-800 flex items-center justify-between">
                            <div>
                                <h3 className="font-bold text-base text-slate-900 dark:text-zinc-100">
                                    تعیین وضعیت عودت چک ضمانت کشتیرانی
                                </h3>
                                <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
                                    چک {chequeReturnModal.chequeNumber} · {chequeReturnModal.shippingCompany}
                                </p>
                            </div>
                            <button
                                type="button"
                                onClick={() => setChequeReturnModal(null)}
                                className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-zinc-800 text-slate-500"
                            >
                                <X size={18} />
                            </button>
                        </div>

                        <div className="p-5 space-y-4">
                            <div className="bg-slate-50 dark:bg-zinc-800/60 p-3 rounded-xl text-xs space-y-1">
                                <div className="flex justify-between">
                                    <span className="text-slate-500">شماره پرونده:</span>
                                    <span className="font-mono font-bold">{chequeReturnModal.fileNumber}</span>
                                </div>
                                <div className="flex justify-between">
                                    <span className="text-slate-500">مبلغ چک:</span>
                                    <span className="font-mono font-bold">{formatCurrency(chequeReturnModal.amount)} ریال</span>
                                </div>
                                <div className="flex justify-between">
                                    <span className="text-slate-500">بانک:</span>
                                    <span className="font-bold">{chequeReturnModal.bank || '---'}</span>
                                </div>
                            </div>

                            <div className="space-y-1.5">
                                <label className="text-xs font-bold text-slate-700 dark:text-zinc-200 block">
                                    تاریخ عودت چک
                                </label>
                                <TradeDatePicker
                                    value={chequeReturnDate}
                                    onChange={(val) => setChequeReturnDate(val)}
                                    placeholder="۱۴۰۵/۰۱/۰۱"
                                />
                            </div>

                            <div className="space-y-1.5">
                                <label className="text-xs font-bold text-slate-700 dark:text-zinc-200 block">
                                    توضیحات عودت (اختیاری)
                                </label>
                                <input
                                    type="text"
                                    value={chequeReturnNote}
                                    onChange={(e) => setChequeReturnNote(e.target.value)}
                                    placeholder="مثلاً تحویل گرفته شد و در پرونده بایگانی گردید"
                                    className="w-full min-h-[42px] border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 rounded-lg px-3 text-sm"
                                />
                            </div>

                            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-zinc-800">
                                {chequeReturnModal.isReturned ? (
                                    <button
                                        type="button"
                                        disabled={isSavingChequeReturn}
                                        onClick={() => handleConfirmChequeReturn(false)}
                                        className="min-h-[42px] px-3.5 py-2 rounded-lg bg-amber-50 text-amber-800 border border-amber-200 text-xs font-bold flex items-center gap-1.5"
                                    >
                                        <RotateCcw size={14} />
                                        <span>بازگشت به حالت «نزد کشتیرانی»</span>
                                    </button>
                                ) : (
                                    <span />
                                )}

                                <div className="flex items-center gap-2">
                                    <button
                                        type="button"
                                        onClick={() => setChequeReturnModal(null)}
                                        className="min-h-[42px] px-4 py-2 rounded-lg border border-slate-300 dark:border-zinc-700 text-xs sm:text-sm font-bold"
                                    >
                                        بستن
                                    </button>
                                    <button
                                        type="button"
                                        disabled={isSavingChequeReturn}
                                        onClick={() => handleConfirmChequeReturn(true)}
                                        className="min-h-[42px] px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-bold flex items-center gap-1.5"
                                    >
                                        {isSavingChequeReturn ? <Loader2 size={15} className="animate-spin" /> : <CheckCircle2 size={15} />}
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

export default ShippingDepositsReport;
