import React, { useState, useEffect, useCallback } from 'react';
import {
    RefreshCw, Plus, Search, CheckCircle2, XCircle, RotateCcw,
    Loader2, AlertTriangle, Edit3, Save, X, Layers
} from 'lucide-react';
import { apiCall } from '../services/apiService';

interface DepositQueueItem {
    id: string;
    createdAt: string;
    source: string;
    senderName: string;
    docType: string;
    splitIndex: number;
    splitTotal: number;
    rawText: string;
    replyText: string;
    amountRial: number;
    dateJalali: string;
    dateValid: boolean;
    time: string;
    trackingCode: string;
    bankName: string;
    transferMethod: string;
    originIban: string;
    destinationIban: string;
    destinationIbanValid: boolean;
    destinationIbanMasked: boolean;
    payerName: string;
    recipientName: string;
    purpose: string;
    confidence: number;
    status: 'draft' | 'needs_review' | 'approved' | 'auto_posted' | 'duplicate' | 'rejected';
    voucherRef: string;
    reviewedBy: string;
}

const STATUS_TABS: Array<{ key: string; label: string }> = [
    { key: 'all', label: 'همه' },
    { key: 'draft', label: 'پیش‌نویس' },
    { key: 'needs_review', label: 'نیازمند بررسی' },
    { key: 'approved', label: 'تایید‌شده' },
    { key: 'auto_posted', label: 'ثبت خودکار' },
    { key: 'duplicate', label: 'تکراری' },
    { key: 'rejected', label: 'ردشده' }
];

const STATUS_META: Record<string, { label: string; className: string }> = {
    draft: { label: 'پیش‌نویس', className: 'text-sky-700 dark:text-sky-300' },
    needs_review: { label: 'نیازمند بررسی', className: 'text-amber-700 dark:text-amber-300' },
    approved: { label: 'تایید‌شده', className: 'text-emerald-700 dark:text-emerald-400' },
    auto_posted: { label: 'ثبت خودکار', className: 'text-emerald-700 dark:text-emerald-400' },
    duplicate: { label: 'تکراری', className: 'text-red-700 dark:text-red-400' },
    rejected: { label: 'ردشده', className: 'text-slate-500 dark:text-slate-400' }
};

const DOC_TYPE_LABELS: Record<string, string> = {
    digital_receipt: 'رسید دیجیتال',
    pos_thermal: 'رسید پوز',
    handwritten_slip: 'فیش بانکی'
};

interface Props {
    onQueueUpdated?: () => void;
}

export const DepositReceiptQueuePanel: React.FC<Props> = ({ onQueueUpdated }) => {
    const [items, setItems] = useState<DepositQueueItem[]>([]);
    const [statusFilter, setStatusFilter] = useState('all');
    const [search, setSearch] = useState('');
    const [loading, setLoading] = useState(false);
    const [syncing, setSyncing] = useState(false);
    const [busyId, setBusyId] = useState<string | null>(null);
    const [notice, setNotice] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);

    // Inline row edit state
    const [editingId, setEditingId] = useState<string | null>(null);
    const [editDraft, setEditDraft] = useState<{
        amountRial: string;
        dateJalali: string;
        trackingCode: string;
        payerName: string;
        recipientName: string;
        bankName: string;
        purpose: string;
        replyText: string;
    }>({
        amountRial: '',
        dateJalali: '',
        trackingCode: '',
        payerName: '',
        recipientName: '',
        bankName: '',
        purpose: '',
        replyText: ''
    });

    // Manual ingest / multi-receipt modal state
    const [showIngest, setShowIngest] = useState(false);
    const [manualRawText, setManualRawText] = useState('');
    const [manualReplyText, setManualReplyText] = useState('');
    const [manualDocType, setManualDocType] = useState<'digital_receipt' | 'pos_thermal' | 'handwritten_slip'>('digital_receipt');
    const [multiMode, setMultiMode] = useState(false);
    const [subRows, setSubRows] = useState<Array<{ rawText: string; replyText: string }>>([
        { rawText: '', replyText: '' },
        { rawText: '', replyText: '' }
    ]);
    const [ingesting, setIngesting] = useState(false);

    const fetchQueue = useCallback(async () => {
        setLoading(true);
        try {
            const qs = new URLSearchParams({
                status: statusFilter,
                search: search.trim(),
                limit: '100'
            });
            const res: any = await apiCall(`/api/ocr/deposit-queue?${qs.toString()}`, 'GET', undefined, 0);
            if (res?.success && Array.isArray(res.items)) {
                setItems(res.items);
            }
        } catch (err: any) {
            setNotice({ type: 'error', text: err?.message || 'خطا در بارگذاری صف رسیدهای واریزی.' });
        } finally {
            setLoading(false);
        }
    }, [statusFilter, search]);

    useEffect(() => {
        fetchQueue();
    }, [fetchQueue]);

    const handleSyncBale = async () => {
        setSyncing(true);
        setNotice(null);
        try {
            const res: any = await apiCall('/api/ocr/deposit-queue/sync-bale', 'POST', {}, 0);
            if (!res?.success) {
                setNotice({ type: 'error', text: res?.error || 'امکان خواندن گروه بله وجود ندارد.' });
            } else {
                setNotice({
                    type: 'success',
                    text: `همگام‌سازی انجام شد: ${res.fetched || 0} پیام بررسی، ${res.added || 0} رسید جدید و ${res.repliesAttached || 0} ریپلای متصل شد.`
                });
                await fetchQueue();
                onQueueUpdated?.();
            }
        } catch (err: any) {
            setNotice({ type: 'error', text: err?.message || 'خطا در همگام‌سازی گروه رسید واریزی بله.' });
        } finally {
            setSyncing(false);
        }
    };

    const startEdit = (item: DepositQueueItem) => {
        setEditingId(item.id);
        setEditDraft({
            amountRial: String(item.amountRial || ''),
            dateJalali: item.dateJalali || '',
            trackingCode: item.trackingCode || '',
            payerName: item.payerName || '',
            recipientName: item.recipientName || '',
            bankName: item.bankName || '',
            purpose: item.purpose || '',
            replyText: item.replyText || ''
        });
    };

    const handleAction = async (id: string, action: 'approve' | 'reject' | 'edit' | 'reopen', useDraft = false) => {
        setBusyId(id);
        setNotice(null);
        try {
            const patch = useDraft
                ? {
                    amountRial: Number(editDraft.amountRial) || 0,
                    dateJalali: editDraft.dateJalali,
                    trackingCode: editDraft.trackingCode,
                    payerName: editDraft.payerName,
                    recipientName: editDraft.recipientName,
                    bankName: editDraft.bankName,
                    purpose: editDraft.purpose,
                    replyText: editDraft.replyText
                }
                : {};
            const res: any = await apiCall(`/api/ocr/deposit-queue/${encodeURIComponent(id)}/action`, 'POST', { action, patch }, 0);
            if (!res?.success) {
                throw new Error(res?.error || 'عملیات انجام نشد.');
            }
            if (useDraft) setEditingId(null);
            setNotice({
                type: 'success',
                text: action === 'approve'
                    ? 'رسید تایید و برای یادگیری مدل در حافظه بازخورد ذخیره شد.'
                    : action === 'reject'
                    ? 'رسید رد شد.'
                    : 'تغییرات ذخیره شد.'
            });
            await fetchQueue();
            onQueueUpdated?.();
        } catch (err: any) {
            setNotice({ type: 'error', text: err?.message || 'خطا در ثبت عملیات روی رسید.' });
        } finally {
            setBusyId(null);
        }
    };

    const handleManualIngest = async () => {
        setIngesting(true);
        setNotice(null);
        try {
            const payload = multiMode
                ? {
                    docType: 'pos_thermal',
                    replyText: manualReplyText,
                    subReceipts: subRows
                        .filter((r) => r.rawText.trim().length > 0)
                        .map((r) => ({ rawText: r.rawText, replyText: r.replyText || manualReplyText, docType: 'pos_thermal' }))
                }
                : {
                    docType: manualDocType,
                    rawText: manualRawText,
                    replyText: manualReplyText
                };

            const res: any = await apiCall('/api/ocr/deposit-queue/ingest-manual', 'POST', payload, 0);
            if (!res?.success) {
                throw new Error(res?.error || 'ثبت دستی رسید ناموفق بود.');
            }
            setNotice({
                type: 'success',
                text: `${res.items?.length || 0} فقره رسید پردازش و به صف اضافه شد.`
            });
            setShowIngest(false);
            setManualRawText('');
            setManualReplyText('');
            setSubRows([{ rawText: '', replyText: '' }, { rawText: '', replyText: '' }]);
            await fetchQueue();
            onQueueUpdated?.();
        } catch (err: any) {
            setNotice({ type: 'error', text: err?.message || 'خطا در پردازش رسید دستی.' });
        } finally {
            setIngesting(false);
        }
    };

    return (
        <div className="space-y-3" dir="rtl">
            {/* Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1 border border-slate-200 dark:border-slate-700 rounded-lg p-0.5 bg-slate-50 dark:bg-slate-800/50">
                    {STATUS_TABS.map((tab) => (
                        <button
                            key={tab.key}
                            type="button"
                            onClick={() => setStatusFilter(tab.key)}
                            className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors ${
                                statusFilter === tab.key
                                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-600'
                                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                            }`}
                        >
                            {tab.label}
                        </button>
                    ))}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                    <div className="relative">
                        <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2" />
                        <input
                            type="text"
                            value={search}
                            onChange={(e) => setSearch(e.target.value)}
                            placeholder="جستجوی نام، مبلغ یا پیگیری..."
                            className="pr-8 pl-2.5 py-1.5 w-48 sm:w-56 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-slate-100"
                        />
                    </div>
                    <button
                        type="button"
                        onClick={handleSyncBale}
                        disabled={syncing}
                        className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-xs font-medium text-slate-800 dark:text-slate-100 flex items-center gap-1.5"
                    >
                        {syncing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                        همگام‌سازی گروه بله
                    </button>
                    <button
                        type="button"
                        onClick={() => setShowIngest((v) => !v)}
                        className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium flex items-center gap-1.5"
                    >
                        <Plus className="w-3.5 h-3.5" />
                        ثبت دستی / تست رسید
                    </button>
                </div>
            </div>

            {notice && (
                <div className={`px-3 py-2 rounded-lg border text-xs flex items-center gap-2 ${
                    notice.type === 'success'
                        ? 'border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300'
                        : notice.type === 'error'
                        ? 'border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300'
                        : 'border-sky-200 dark:border-sky-800 bg-sky-50 dark:bg-sky-950/30 text-sky-800 dark:text-sky-300'
                }`}>
                    {notice.type === 'error' ? <AlertTriangle className="w-4 h-4 shrink-0" /> : <CheckCircle2 className="w-4 h-4 shrink-0" />}
                    <span>{notice.text}</span>
                </div>
            )}

            {/* Manual Ingest / Multi-Receipt Panel */}
            {showIngest && (
                <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/40 space-y-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-bold text-slate-800 dark:text-slate-100">
                            افزودن یا آزمایش پردازش رسید واریزی (تکی یا چندرسیدی پوز)
                        </span>
                        <div className="flex items-center gap-3">
                            <label className="flex items-center gap-1.5 cursor-pointer text-slate-700 dark:text-slate-300">
                                <input
                                    type="checkbox"
                                    checked={multiMode}
                                    onChange={(e) => setMultiMode(e.target.checked)}
                                    className="rounded border-slate-300 text-emerald-600"
                                />
                                حالت چندرسیدی (مثلاً چند فیش پوز در یک عکس)
                            </label>
                            <button
                                type="button"
                                onClick={() => setShowIngest(false)}
                                className="p-1 rounded text-slate-500 hover:text-slate-800 dark:hover:text-slate-100"
                            >
                                <X className="w-4 h-4" />
                            </button>
                        </div>
                    </div>

                    {!multiMode ? (
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                            <label className="space-y-1">
                                <span className="text-slate-600 dark:text-slate-300 font-medium">متن رسید بانکی (مثلاً سپینو / ملی / ملت)</span>
                                <textarea
                                    rows={4}
                                    value={manualRawText}
                                    onChange={(e) => setManualRawText(e.target.value)}
                                    placeholder={'سپینو\nبین بانکی (پایا)\n1,250,000,000 ریال\nتاریخ: 1405/10/07\nشماره پیگیری: 305016944580'}
                                    className="w-full p-2.5 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                                />
                            </label>
                            <div className="space-y-3">
                                <label className="block space-y-1">
                                    <span className="text-slate-600 dark:text-slate-300 font-medium">متن کپشن یا ریپلای کاربر</span>
                                    <input
                                        type="text"
                                        value={manualReplyText}
                                        onChange={(e) => setManualReplyText(e.target.value)}
                                        placeholder="مثال: از مختار به کاظمی"
                                        className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                                    />
                                </label>
                                <label className="block space-y-1">
                                    <span className="text-slate-600 dark:text-slate-300 font-medium">نوع سند</span>
                                    <select
                                        value={manualDocType}
                                        onChange={(e) => setManualDocType(e.target.value as any)}
                                        className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                                    >
                                        <option value="digital_receipt">رسید دیجیتال / اسکرین‌شات موبایل‌بانک</option>
                                        <option value="pos_thermal">رسید حرارتی دستگاه پوز</option>
                                        <option value="handwritten_slip">فیش بانکی دست‌نویس / ترکیبی</option>
                                    </select>
                                </label>
                            </div>
                        </div>
                    ) : (
                        <div className="space-y-2">
                            <label className="block space-y-1">
                                <span className="text-slate-600 dark:text-slate-300 font-medium">کپشن مشترک عکس (مثال: اوجاقلو به ملت شرکتی)</span>
                                <input
                                    type="text"
                                    value={manualReplyText}
                                    onChange={(e) => setManualReplyText(e.target.value)}
                                    className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                                />
                            </label>
                            {subRows.map((row, idx) => (
                                <div key={idx} className="flex items-start gap-2">
                                    <span className="mt-2 text-[11px] text-slate-500 tabular-nums w-12 shrink-0">رسید {idx + 1}:</span>
                                    <input
                                        type="text"
                                        value={row.rawText}
                                        onChange={(e) => {
                                            const copy = [...subRows];
                                            copy[idx] = { ...copy[idx], rawText: e.target.value };
                                            setSubRows(copy);
                                        }}
                                        placeholder="مبلغ 1,000,000,000 ریال تاریخ 1405/10/07 شماره پیگیری ..."
                                        className="flex-1 px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                                    />
                                    {subRows.length > 1 && (
                                        <button
                                            type="button"
                                            onClick={() => setSubRows(subRows.filter((_, i) => i !== idx))}
                                            className="mt-1.5 p-1 text-slate-400 hover:text-red-600"
                                        >
                                            <X className="w-4 h-4" />
                                        </button>
                                    )}
                                </div>
                            ))}
                            <button
                                type="button"
                                onClick={() => setSubRows([...subRows, { rawText: '', replyText: '' }])}
                                className="text-[11px] text-emerald-700 dark:text-emerald-400 hover:underline flex items-center gap-1"
                            >
                                <Layers className="w-3.5 h-3.5" />
                                افزودن رسید دیگر از همین عکس
                            </button>
                        </div>
                    )}

                    <div className="flex justify-end gap-2">
                        <button
                            type="button"
                            onClick={() => setShowIngest(false)}
                            className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200"
                        >
                            انصراف
                        </button>
                        <button
                            type="button"
                            disabled={ingesting}
                            onClick={handleManualIngest}
                            className="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-semibold flex items-center gap-1.5"
                        >
                            {ingesting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                            تحلیل و افزودن به صف
                        </button>
                    </div>
                </div>
            )}

            {/* Table */}
            <div className="border border-slate-200 dark:border-slate-700 rounded-lg overflow-hidden bg-white dark:bg-slate-900">
                <div className="overflow-x-auto">
                    <table className="w-full text-xs text-right">
                        <thead className="bg-slate-50 dark:bg-slate-800/70 border-b border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300">
                            <tr>
                                <th className="py-2.5 px-3 font-semibold whitespace-nowrap">مبلغ (ریال)</th>
                                <th className="py-2.5 px-3 font-semibold whitespace-nowrap">تاریخ</th>
                                <th className="py-2.5 px-3 font-semibold whitespace-nowrap">پرداخت‌کننده</th>
                                <th className="py-2.5 px-3 font-semibold whitespace-nowrap">مقصد / حساب</th>
                                <th className="py-2.5 px-3 font-semibold whitespace-nowrap">بانک / پیگیری</th>
                                <th className="py-2.5 px-3 font-semibold whitespace-nowrap">وضعیت</th>
                                <th className="py-2.5 px-3 font-semibold whitespace-nowrap">عملیات</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                            {loading && items.length === 0 ? (
                                <tr>
                                    <td colSpan={7} className="py-10 text-center text-slate-500">
                                        <Loader2 className="w-5 h-5 animate-spin inline-block ml-2" />
                                        در حال بارگذاری صف رسیدها...
                                    </td>
                                </tr>
                            ) : items.length === 0 ? (
                                <tr>
                                    <td colSpan={7} className="py-10 text-center text-slate-500 dark:text-slate-400">
                                        هیچ رسیدی در این فیلتر ثبت نشده است. با دکمه «همگام‌سازی گروه بله» یا «ثبت دستی / تست رسید» شروع کنید.
                                    </td>
                                </tr>
                            ) : (
                                items.map((item) => {
                                    const isEditing = editingId === item.id;
                                    const meta = STATUS_META[item.status] || { label: item.status, className: 'text-slate-600' };
                                    return (
                                        <React.Fragment key={item.id}>
                                            <tr className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 align-top">
                                                <td className="py-2.5 px-3 tabular-nums font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                                                    {item.amountRial > 0 ? item.amountRial.toLocaleString('fa-IR') : 'نامشخص'}
                                                    <div className="text-[10px] font-normal text-slate-500 dark:text-slate-400">
                                                        {DOC_TYPE_LABELS[item.docType] || item.docType}
                                                        {item.splitTotal > 1 ? ` · ${item.splitIndex}/${item.splitTotal}` : ''}
                                                    </div>
                                                </td>
                                                <td className="py-2.5 px-3 tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                                                    {item.dateJalali || '—'}
                                                    {item.time && <div className="text-[10px] text-slate-500">{item.time}</div>}
                                                </td>
                                                <td className="py-2.5 px-3 text-slate-800 dark:text-slate-200 max-w-[170px]">
                                                    <div className="truncate font-medium">{item.payerName || '—'}</div>
                                                    {item.replyText && (
                                                        <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                                                            ریپلای: {item.replyText}
                                                        </div>
                                                    )}
                                                </td>
                                                <td className="py-2.5 px-3 text-slate-800 dark:text-slate-200 max-w-[180px]">
                                                    <div className="truncate font-medium">{item.recipientName || '—'}</div>
                                                    {item.purpose && (
                                                        <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                                                            {item.purpose}
                                                        </div>
                                                    )}
                                                </td>
                                                <td className="py-2.5 px-3 text-slate-700 dark:text-slate-300 whitespace-nowrap">
                                                    <div>{item.bankName || '—'} · {item.transferMethod || 'نامشخص'}</div>
                                                    <div className="text-[10px] text-slate-500 tabular-nums" dir="ltr">
                                                        {item.trackingCode || 'بدون کد پیگیری'}
                                                    </div>
                                                </td>
                                                <td className="py-2.5 px-3 whitespace-nowrap">
                                                    <span className={`font-semibold ${meta.className}`}>{meta.label}</span>
                                                    <div className="text-[10px] text-slate-500 tabular-nums">
                                                        اطمینان {Math.round((item.confidence || 0) * 100)}٪
                                                        {item.voucherRef ? ` · ${item.voucherRef}` : ''}
                                                    </div>
                                                </td>
                                                <td className="py-2.5 px-3 whitespace-nowrap">
                                                    <div className="flex items-center gap-1">
                                                        <button
                                                            type="button"
                                                            onClick={() => (isEditing ? setEditingId(null) : startEdit(item))}
                                                            className="p-1.5 rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                                                            title="ویرایش جزئیات"
                                                        >
                                                            <Edit3 className="w-3.5 h-3.5" />
                                                        </button>
                                                        {item.status !== 'approved' && item.status !== 'auto_posted' && item.status !== 'rejected' && (
                                                            <button
                                                                type="button"
                                                                disabled={busyId === item.id}
                                                                onClick={() => handleAction(item.id, 'approve', isEditing)}
                                                                className="p-1.5 rounded bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white"
                                                                title="تایید و ثبت در حسابداری"
                                                            >
                                                                {busyId === item.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                                                            </button>
                                                        )}
                                                        {item.status !== 'rejected' && (
                                                            <button
                                                                type="button"
                                                                disabled={busyId === item.id}
                                                                onClick={() => handleAction(item.id, 'reject')}
                                                                className="p-1.5 rounded border border-red-200 dark:border-red-800 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30"
                                                                title="رد کردن رسید"
                                                            >
                                                                <XCircle className="w-3.5 h-3.5" />
                                                            </button>
                                                        )}
                                                        {item.status === 'rejected' && (
                                                            <button
                                                                type="button"
                                                                disabled={busyId === item.id}
                                                                onClick={() => handleAction(item.id, 'reopen')}
                                                                className="p-1.5 rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                                                                title="بازگردانی به پیش‌نویس"
                                                            >
                                                                <RotateCcw className="w-3.5 h-3.5" />
                                                            </button>
                                                        )}
                                                    </div>
                                                </td>
                                            </tr>

                                            {isEditing && (
                                                <tr className="bg-slate-50 dark:bg-slate-800/50">
                                                    <td colSpan={7} className="p-3">
                                                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                                                            <input
                                                                type="text"
                                                                value={editDraft.amountRial}
                                                                onChange={(e) => setEditDraft({ ...editDraft, amountRial: e.target.value.replace(/[^\d]/g, '') })}
                                                                placeholder="مبلغ به ریال"
                                                                dir="ltr"
                                                                className="px-2 py-1.5 rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 tabular-nums"
                                                            />
                                                            <input
                                                                type="text"
                                                                value={editDraft.dateJalali}
                                                                onChange={(e) => setEditDraft({ ...editDraft, dateJalali: e.target.value })}
                                                                placeholder="تاریخ شمسی"
                                                                dir="ltr"
                                                                className="px-2 py-1.5 rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 tabular-nums"
                                                            />
                                                            <input
                                                                type="text"
                                                                value={editDraft.trackingCode}
                                                                onChange={(e) => setEditDraft({ ...editDraft, trackingCode: e.target.value })}
                                                                placeholder="شماره پیگیری"
                                                                dir="ltr"
                                                                className="px-2 py-1.5 rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 tabular-nums"
                                                            />
                                                            <input
                                                                type="text"
                                                                value={editDraft.bankName}
                                                                onChange={(e) => setEditDraft({ ...editDraft, bankName: e.target.value })}
                                                                placeholder="نام بانک"
                                                                className="px-2 py-1.5 rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900"
                                                            />
                                                            <input
                                                                type="text"
                                                                value={editDraft.payerName}
                                                                onChange={(e) => setEditDraft({ ...editDraft, payerName: e.target.value })}
                                                                placeholder="پرداخت‌کننده"
                                                                className="px-2 py-1.5 rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900"
                                                            />
                                                            <input
                                                                type="text"
                                                                value={editDraft.recipientName}
                                                                onChange={(e) => setEditDraft({ ...editDraft, recipientName: e.target.value })}
                                                                placeholder="مقصد / حساب شرکتی"
                                                                className="px-2 py-1.5 rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900"
                                                            />
                                                            <input
                                                                type="text"
                                                                value={editDraft.purpose}
                                                                onChange={(e) => setEditDraft({ ...editDraft, purpose: e.target.value })}
                                                                placeholder="بابت / شرح"
                                                                className="px-2 py-1.5 rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 sm:col-span-2"
                                                            />
                                                        </div>
                                                        <div className="flex justify-end gap-2 mt-2.5">
                                                            <button
                                                                type="button"
                                                                onClick={() => setEditingId(null)}
                                                                className="px-2.5 py-1 rounded border border-slate-300 dark:border-slate-600 text-slate-600 dark:text-slate-300"
                                                            >
                                                                بستن
                                                            </button>
                                                            <button
                                                                type="button"
                                                                disabled={busyId === item.id}
                                                                onClick={() => handleAction(item.id, 'edit', true)}
                                                                className="px-3 py-1 rounded bg-slate-800 dark:bg-slate-700 text-white flex items-center gap-1"
                                                            >
                                                                <Save className="w-3.5 h-3.5" />
                                                                ذخیره اصلاحات
                                                            </button>
                                                            <button
                                                                type="button"
                                                                disabled={busyId === item.id}
                                                                onClick={() => handleAction(item.id, 'approve', true)}
                                                                className="px-3 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white font-semibold flex items-center gap-1"
                                                            >
                                                                <CheckCircle2 className="w-3.5 h-3.5" />
                                                                ذخیره و تایید نهایی
                                                            </button>
                                                        </div>
                                                    </td>
                                                </tr>
                                            )}
                                        </React.Fragment>
                                    );
                                })
                            )}
                        </tbody>
                    </table>
                </div>
            </div>
        </div>
    );
};
