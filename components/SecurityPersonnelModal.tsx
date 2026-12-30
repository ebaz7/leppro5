import React, { useMemo, useRef, useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import * as XLSX from 'xlsx';
import { SecurityPersonnelItem } from '../types';
import {
    Users,
    Upload,
    Download,
    Plus,
    Trash2,
    Edit,
    Check,
    X,
    Search,
    Loader2,
    AlertTriangle,
    CheckCircle,
    FileSpreadsheet,
} from 'lucide-react';

interface SecurityPersonnelModalProps {
    isOpen: boolean;
    onClose: () => void;
    personnelList: SecurityPersonnelItem[];
    onSave: (updated: SecurityPersonnelItem[]) => Promise<void>;
}

const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB
const MAX_IMPORT_ROWS = 5000;

const normalizePersian = (val: unknown): string => {
    if (val === null || val === undefined) return '';
    return String(val)
        .replace(/\u064A/g, '\u06CC') // Arabic ي -> Persian ی
        .replace(/\u0643/g, '\u06A9') // Arabic ك -> Persian ک
        .replace(/\u200C/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
};

const toLatinDigits = (val: string): string =>
    val
        .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
        .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));

const normalizeHeaderKey = (val: unknown): string =>
    normalizePersian(val).toLowerCase().replace(/[_\-./\\:()]+/g, ' ').replace(/\s+/g, ' ').trim();

const HEADER_MATCHERS = {
    fullName: [
        'نام و نام خانوادگی',
        'نام نام خانوادگی',
        'نام کامل',
        'نام پرسنل',
        'نام کارمند',
        'پرسنل',
        'نام',
        'full name',
        'fullname',
        'name',
        'employee name',
        'personnel name',
    ],
    firstName: ['نام کوچک', 'first name', 'firstname', 'fname'],
    lastName: ['نام خانوادگی', 'فامیلی', 'فامیل', 'last name', 'lastname', 'lname', 'surname'],
    personnelCode: [
        'کد پرسنلی',
        'شماره پرسنلی',
        'کد ملی',
        'کد',
        'شماره',
        'personnel code',
        'employee code',
        'code',
        'id',
    ],
    unit: [
        'واحد',
        'بخش',
        'واحد سازمانی',
        'دپارتمان',
        'قسمت',
        'سالن',
        'unit',
        'department',
        'dept',
        'section',
    ],
    position: [
        'سمت',
        'شغل',
        'پست',
        'مسئولیت',
        'عنوان شغلی',
        'position',
        'role',
        'title',
        'job',
    ],
    phone: [
        'تلفن',
        'موبایل',
        'شماره تماس',
        'شماره همراه',
        'شماره موبایل',
        'همراه',
        'phone',
        'mobile',
        'tel',
    ],
};

const matchHeaderRole = (rawHeader: unknown): keyof typeof HEADER_MATCHERS | null => {
    const key = normalizeHeaderKey(rawHeader);
    if (!key) return null;
    // Exact match first
    for (const [role, candidates] of Object.entries(HEADER_MATCHERS)) {
        if (candidates.some((c) => key === normalizeHeaderKey(c))) {
            return role as keyof typeof HEADER_MATCHERS;
        }
    }
    // Substring match (check lastName/fullName before generic 'نام')
    const orderedRoles: (keyof typeof HEADER_MATCHERS)[] = [
        'fullName',
        'lastName',
        'firstName',
        'personnelCode',
        'unit',
        'position',
        'phone',
    ];
    for (const role of orderedRoles) {
        for (const c of HEADER_MATCHERS[role]) {
            const nc = normalizeHeaderKey(c);
            if (nc.length >= 3 && key.includes(nc)) {
                return role;
            }
        }
    }
    return null;
};

const makeRowId = (idx: number) =>
    `sp_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 7)}`;

const makePersonKey = (item: Pick<SecurityPersonnelItem, 'personnelCode' | 'fullName'>): string => {
    const code = toLatinDigits(normalizePersian(item.personnelCode || '')).toLowerCase();
    if (code) return `code:${code}`;
    return `name:${normalizePersian(item.fullName).toLowerCase()}`;
};

export const SecurityPersonnelModal: React.FC<SecurityPersonnelModalProps> = ({
    isOpen,
    onClose,
    personnelList,
    onSave,
}) => {
    const fileInputRef = useRef<HTMLInputElement>(null);
    const [draftList, setDraftList] = useState<SecurityPersonnelItem[]>([]);
    const [isDirty, setIsDirty] = useState(false);
    const [searchQuery, setSearchQuery] = useState('');
    const [importMode, setImportMode] = useState<'merge' | 'replace'>('merge');
    const [isParsing, setIsParsing] = useState(false);
    const [isSaving, setIsSaving] = useState(false);
    const [errorMsg, setErrorMsg] = useState('');
    const [successMsg, setSuccessMsg] = useState('');
    const [newEntry, setNewEntry] = useState({
        personnelCode: '',
        fullName: '',
        unit: '',
        position: '',
        phone: '',
    });
    const [editingRowId, setEditingRowId] = useState<string | null>(null);
    const [editingDraft, setEditingDraft] = useState<SecurityPersonnelItem | null>(null);

    useEffect(() => {
        if (isOpen) {
            setDraftList(Array.isArray(personnelList) ? personnelList.map((p) => ({ ...p })) : []);
            setIsDirty(false);
            setErrorMsg('');
            setSuccessMsg('');
            setSearchQuery('');
            setEditingRowId(null);
            setEditingDraft(null);
            setNewEntry({ personnelCode: '', fullName: '', unit: '', position: '', phone: '' });
        }
    }, [isOpen, personnelList]);

    const filteredList = useMemo(() => {
        const q = normalizePersian(searchQuery).toLowerCase();
        if (!q) return draftList;
        return draftList.filter((item) => {
            const hay = normalizePersian(
                `${item.personnelCode || ''} ${item.fullName || ''} ${item.unit || ''} ${item.position || ''} ${item.phone || ''}`
            ).toLowerCase();
            return hay.includes(q);
        });
    }, [draftList, searchQuery]);

    if (!isOpen || typeof document === 'undefined') return null;

    const handleDownloadTemplate = () => {
        const sampleRows = [
            {
                'کد پرسنلی': '1001',
                'نام و نام خانوادگی': 'علی رضایی',
                'واحد': 'تولید',
                'سمت': 'اپراتور',
                'شماره تماس': '09120000001',
            },
            {
                'کد پرسنلی': '1002',
                'نام و نام خانوادگی': 'حسین محمدی',
                'واحد': 'انبار',
                'سمت': 'انباردار',
                'شماره تماس': '09120000002',
            },
        ];
        const ws = XLSX.utils.json_to_sheet(sampleRows);
        ws['!cols'] = [{ wch: 14 }, { wch: 24 }, { wch: 16 }, { wch: 16 }, { wch: 16 }];
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, 'لیست پرسنل');
        XLSX.writeFile(wb, 'نمونه_لیست_پرسنل_انتظامات.xlsx');
    };

    const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file) return;

        setErrorMsg('');
        setSuccessMsg('');

        if (file.size > MAX_FILE_SIZE_BYTES) {
            setErrorMsg('حجم فایل اکسل بیشتر از ۱۰ مگابایت است.');
            return;
        }
        const lowerName = file.name.toLowerCase();
        if (!lowerName.endsWith('.xlsx') && !lowerName.endsWith('.xls') && !lowerName.endsWith('.csv')) {
            setErrorMsg('فرمت فایل پشتیبانی نمی‌شود. فقط فایل‌های Excel (.xlsx / .xls) یا CSV مجاز هستند.');
            return;
        }

        setIsParsing(true);
        try {
            const buffer = await file.arrayBuffer();
            const wb = XLSX.read(buffer, { type: 'array' });
            const firstSheetName = wb.SheetNames[0];
            if (!firstSheetName) {
                setErrorMsg('فایل اکسل خالی است و هیچ شیتی ندارد.');
                return;
            }
            const sheet = wb.Sheets[firstSheetName];
            const matrix: unknown[][] = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });
            if (!matrix || matrix.length === 0) {
                setErrorMsg('هیچ داده‌ای در فایل اکسل یافت نشد.');
                return;
            }

            // Find header row within first 10 rows
            let headerRowIdx = -1;
            const roleToCol: Partial<Record<keyof typeof HEADER_MATCHERS, number>> = {};

            for (let r = 0; r < Math.min(matrix.length, 10); r++) {
                const row = matrix[r];
                if (!Array.isArray(row)) continue;
                const tempMap: Partial<Record<keyof typeof HEADER_MATCHERS, number>> = {};
                let matches = 0;
                row.forEach((cell, cIdx) => {
                    const role = matchHeaderRole(cell);
                    if (role && tempMap[role] === undefined) {
                        tempMap[role] = cIdx;
                        matches++;
                    }
                });
                if (matches >= 1 && (tempMap.fullName !== undefined || tempMap.lastName !== undefined || tempMap.firstName !== undefined)) {
                    headerRowIdx = r;
                    Object.assign(roleToCol, tempMap);
                    break;
                }
            }

            // Fallback: no recognized headers -> assume col 0 = fullName, col 1 = unit, col 2 = code
            let startDataRow = headerRowIdx + 1;
            if (headerRowIdx === -1) {
                const firstRow = matrix[0] || [];
                if (firstRow.length >= 2) {
                    const c0 = normalizePersian(firstRow[0]);
                    const c0IsCode = /^\d+$/.test(toLatinDigits(c0));
                    if (c0IsCode) {
                        roleToCol.personnelCode = 0;
                        roleToCol.fullName = 1;
                        if (firstRow.length >= 3) roleToCol.unit = 2;
                        if (firstRow.length >= 4) roleToCol.position = 3;
                        if (firstRow.length >= 5) roleToCol.phone = 4;
                    } else {
                        roleToCol.fullName = 0;
                        roleToCol.unit = 1;
                        if (firstRow.length >= 3) roleToCol.personnelCode = 2;
                        if (firstRow.length >= 4) roleToCol.position = 3;
                        if (firstRow.length >= 5) roleToCol.phone = 4;
                    }
                } else {
                    roleToCol.fullName = 0;
                }
                startDataRow = 0;
            }

            const imported: SecurityPersonnelItem[] = [];
            for (let r = startDataRow; r < matrix.length; r++) {
                const row = matrix[r];
                if (!Array.isArray(row)) continue;

                const rawFull = roleToCol.fullName !== undefined ? normalizePersian(row[roleToCol.fullName]) : '';
                const rawFirst = roleToCol.firstName !== undefined ? normalizePersian(row[roleToCol.firstName]) : '';
                const rawLast = roleToCol.lastName !== undefined ? normalizePersian(row[roleToCol.lastName]) : '';
                const fullName = rawFull || [rawFirst, rawLast].filter(Boolean).join(' ').trim();

                if (!fullName) continue;
                // Skip repeated header lines
                if (headerRowIdx === -1 && r === 0 && matchHeaderRole(fullName) === 'fullName') continue;

                const personnelCode =
                    roleToCol.personnelCode !== undefined
                        ? toLatinDigits(normalizePersian(row[roleToCol.personnelCode]))
                        : '';
                const unit = roleToCol.unit !== undefined ? normalizePersian(row[roleToCol.unit]) : '';
                const position = roleToCol.position !== undefined ? normalizePersian(row[roleToCol.position]) : '';
                const phone =
                    roleToCol.phone !== undefined ? toLatinDigits(normalizePersian(row[roleToCol.phone])) : '';

                imported.push({
                    id: makeRowId(r),
                    personnelCode,
                    fullName,
                    unit,
                    position,
                    phone,
                });

                if (imported.length >= MAX_IMPORT_ROWS) break;
            }

            if (imported.length === 0) {
                setErrorMsg('هیچ نام پرسنل معتبری در فایل اکسل پیدا نشد. لطفاً ستون «نام و نام خانوادگی» را بررسی کنید.');
                return;
            }

            if (importMode === 'replace') {
                setDraftList(imported);
                setSuccessMsg(`${imported.length} نفر از فایل اکسل خوانده شد (حالت جایگزینی کامل). برای ثبت نهایی دکمه «ذخیره لیست پرسنل» را بزنید.`);
            } else {
                const mergedMap = new Map<string, SecurityPersonnelItem>();
                draftList.forEach((p) => mergedMap.set(makePersonKey(p), { ...p }));
                let addedCount = 0;
                let updatedCount = 0;
                imported.forEach((p) => {
                    const key = makePersonKey(p);
                    if (mergedMap.has(key)) {
                        const existing = mergedMap.get(key)!;
                        mergedMap.set(key, {
                            ...existing,
                            personnelCode: p.personnelCode || existing.personnelCode,
                            fullName: p.fullName || existing.fullName,
                            unit: p.unit || existing.unit,
                            position: p.position || existing.position,
                            phone: p.phone || existing.phone,
                        });
                        updatedCount++;
                    } else {
                        mergedMap.set(key, p);
                        addedCount++;
                    }
                });
                const nextList = Array.from(mergedMap.values());
                setDraftList(nextList);
                setSuccessMsg(`${addedCount} نفر جدید اضافه و ${updatedCount} نفر بروزرسانی شدند (جمع: ${nextList.length} نفر). برای ثبت نهایی دکمه «ذخیره لیست پرسنل» را بزنید.`);
            }
            setIsDirty(true);
        } catch (err: any) {
            console.error('Excel personnel import error:', err);
            setErrorMsg(err?.message ? `خطا در خواندن فایل اکسل: ${err.message}` : 'خطا در پردازش فایل اکسل.');
        } finally {
            setIsParsing(false);
        }
    };

    const handleAddManual = () => {
        setErrorMsg('');
        setSuccessMsg('');
        const fullName = normalizePersian(newEntry.fullName);
        if (!fullName) {
            setErrorMsg('لطفاً نام و نام خانوادگی پرسنل را وارد کنید.');
            return;
        }
        const item: SecurityPersonnelItem = {
            id: makeRowId(draftList.length),
            personnelCode: toLatinDigits(normalizePersian(newEntry.personnelCode)),
            fullName,
            unit: normalizePersian(newEntry.unit),
            position: normalizePersian(newEntry.position),
            phone: toLatinDigits(normalizePersian(newEntry.phone)),
        };
        setDraftList((prev) => [item, ...prev]);
        setNewEntry({ personnelCode: '', fullName: '', unit: '', position: '', phone: '' });
        setIsDirty(true);
        setSuccessMsg(`«${fullName}» به لیست اضافه شد. برای ذخیره دائمی، دکمه «ذخیره لیست پرسنل» را بزنید.`);
    };

    const handleSaveEditRow = () => {
        if (!editingDraft) return;
        const fullName = normalizePersian(editingDraft.fullName);
        if (!fullName) {
            setErrorMsg('نام و نام خانوادگی نمی‌تواند خالی باشد.');
            return;
        }
        setDraftList((prev) =>
            prev.map((p) =>
                p.id === editingDraft.id
                    ? {
                          ...editingDraft,
                          fullName,
                          personnelCode: toLatinDigits(normalizePersian(editingDraft.personnelCode || '')),
                          unit: normalizePersian(editingDraft.unit || ''),
                          position: normalizePersian(editingDraft.position || ''),
                          phone: toLatinDigits(normalizePersian(editingDraft.phone || '')),
                      }
                    : p
            )
        );
        setEditingRowId(null);
        setEditingDraft(null);
        setIsDirty(true);
        setErrorMsg('');
    };

    const handleDeleteRow = (id: string) => {
        setDraftList((prev) => prev.filter((p) => p.id !== id));
        setIsDirty(true);
    };

    const handleClearAll = () => {
        if (draftList.length === 0) return;
        if (!confirm(`آیا از پاک کردن کل ${draftList.length} نفر از لیست مطمئن هستید؟`)) return;
        setDraftList([]);
        setIsDirty(true);
        setSuccessMsg('لیست پاک شد. برای اعمال نهایی روی سرور دکمه «ذخیره لیست پرسنل» را بزنید.');
    };

    const handleCommitSave = async () => {
        setErrorMsg('');
        setSuccessMsg('');
        setIsSaving(true);
        try {
            await onSave(draftList);
            setIsDirty(false);
            onClose();
        } catch (err: any) {
            console.error('Failed to save security personnel list:', err);
            setErrorMsg(err?.message || 'خطا در ذخیره لیست پرسنل روی سرور. لطفاً دوباره تلاش کنید.');
        } finally {
            setIsSaving(false);
        }
    };

    return createPortal(
        <div
            className="fixed inset-0 bg-black/75 backdrop-blur-xs z-[100000] flex items-end sm:items-center justify-center p-0 sm:p-4 pt-10 sm:pt-4 animate-fade-in touch-manipulation"
            dir="rtl"
        >
            <div className="bg-white dark:bg-zinc-900 rounded-t-3xl sm:rounded-2xl shadow-2xl w-full max-w-4xl flex flex-col max-h-[calc(100dvh-2.5rem)] sm:max-h-[90dvh] overflow-hidden border border-gray-200 dark:border-zinc-800">
                {/* Header */}
                <div className="flex justify-between items-center px-4 py-3.5 sm:px-6 sm:py-4 border-b border-gray-200 dark:border-zinc-800 bg-gradient-to-l from-emerald-50 to-white dark:from-emerald-950/30 dark:to-zinc-900 shrink-0 gap-2">
                    <div className="flex items-center gap-2.5">
                        <div className="w-9 h-9 rounded-xl bg-emerald-100 dark:bg-emerald-900/50 text-emerald-700 dark:text-emerald-300 flex items-center justify-center">
                            <Users size={19} />
                        </div>
                        <div>
                            <h3 className="font-black text-sm sm:text-base text-gray-900 dark:text-gray-100">
                                مدیریت و ورود لیست پرسنل (اکسل مجزا)
                            </h3>
                            <p className="text-[11px] text-gray-500 dark:text-gray-400">
                                {draftList.length} نفر در لیست — استفاده خودکار در تاخیر، اضافه کار و شیفت نگهبانی
                            </p>
                        </div>
                    </div>
                    <button
                        type="button"
                        onClick={onClose}
                        className="p-2 rounded-xl bg-gray-100 hover:bg-gray-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-gray-600 dark:text-gray-300 cursor-pointer"
                        aria-label="بستن"
                    >
                        <X size={20} />
                    </button>
                </div>

                {/* Body */}
                <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4 min-h-0">
                    {/* Feedback messages */}
                    {errorMsg && (
                        <div className="bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300 rounded-xl px-3.5 py-2.5 text-xs font-bold flex items-center gap-2">
                            <AlertTriangle size={15} className="shrink-0" />
                            <span>{errorMsg}</span>
                        </div>
                    )}
                    {successMsg && (
                        <div className="bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200 rounded-xl px-3.5 py-2.5 text-xs font-bold flex items-center gap-2">
                            <CheckCircle size={15} className="shrink-0" />
                            <span>{successMsg}</span>
                        </div>
                    )}

                    {/* Excel Import Box */}
                    <div className="rounded-2xl border border-emerald-200 dark:border-emerald-800/60 bg-emerald-50/50 dark:bg-emerald-950/20 p-3.5 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2 text-xs font-black text-emerald-900 dark:text-emerald-200">
                                <FileSpreadsheet size={16} />
                                <span>ورود از فایل اکسل (.xlsx / .xls / .csv)</span>
                            </div>
                            <button
                                type="button"
                                onClick={handleDownloadTemplate}
                                className="px-2.5 py-1.5 rounded-lg bg-white dark:bg-zinc-800 border border-emerald-300 dark:border-emerald-700 text-emerald-700 dark:text-emerald-300 text-[11px] font-bold flex items-center gap-1 hover:bg-emerald-50 cursor-pointer"
                            >
                                <Download size={13} />
                                <span>دانلود نمونه اکسل</span>
                            </button>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2.5">
                            <div className="flex items-center gap-2 text-[11px]">
                                <label className="flex items-center gap-1.5 cursor-pointer bg-white dark:bg-zinc-800 border border-gray-200 dark:border-zinc-700 px-2.5 py-1.5 rounded-lg font-bold">
                                    <input
                                        type="radio"
                                        name="personnelImportMode"
                                        checked={importMode === 'merge'}
                                        onChange={() => setImportMode('merge')}
                                    />
                                    <span>ادغام با لیست قبلی</span>
                                </label>
                                <label className="flex items-center gap-1.5 cursor-pointer bg-white dark:bg-zinc-800 border border-gray-200 dark:border-zinc-700 px-2.5 py-1.5 rounded-lg font-bold">
                                    <input
                                        type="radio"
                                        name="personnelImportMode"
                                        checked={importMode === 'replace'}
                                        onChange={() => setImportMode('replace')}
                                    />
                                    <span>جایگزینی کامل</span>
                                </label>
                            </div>

                            <div>
                                <input
                                    ref={fileInputRef}
                                    type="file"
                                    accept=".xlsx,.xls,.csv"
                                    onChange={handleFileSelect}
                                    className="hidden"
                                />
                                <button
                                    type="button"
                                    disabled={isParsing}
                                    onClick={() => fileInputRef.current?.click()}
                                    className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black flex items-center gap-1.5 shadow-sm cursor-pointer disabled:opacity-60"
                                >
                                    {isParsing ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />}
                                    <span>انتخاب و ورود فایل اکسل</span>
                                </button>
                            </div>
                        </div>

                        <p className="text-[11px] text-emerald-800/80 dark:text-emerald-300/80">
                            ستون‌های قابل تشخیص خودکار: <strong>نام و نام خانوادگی</strong> (یا نام + نام خانوادگی)، <strong>کد پرسنلی</strong>، <strong>واحد/بخش</strong>، <strong>سمت</strong> و <strong>شماره تماس</strong>.
                        </p>
                    </div>

                    {/* Manual Add Row */}
                    <div className="rounded-2xl border border-gray-200 dark:border-zinc-800 bg-gray-50/70 dark:bg-zinc-800/40 p-3.5 space-y-2.5">
                        <div className="text-xs font-black text-gray-800 dark:text-gray-200 flex items-center gap-1.5">
                            <Plus size={14} className="text-blue-600" />
                            <span>افزودن دستی پرسنل</span>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2">
                            <input
                                className="lg:col-span-2 border border-gray-300 dark:border-zinc-700 rounded-lg px-2.5 py-1.5 text-xs bg-white dark:bg-zinc-800"
                                placeholder="نام و نام خانوادگی *"
                                value={newEntry.fullName}
                                onChange={(e) => setNewEntry({ ...newEntry, fullName: e.target.value })}
                            />
                            <input
                                className="border border-gray-300 dark:border-zinc-700 rounded-lg px-2.5 py-1.5 text-xs bg-white dark:bg-zinc-800"
                                placeholder="واحد / بخش"
                                value={newEntry.unit}
                                onChange={(e) => setNewEntry({ ...newEntry, unit: e.target.value })}
                            />
                            <input
                                className="border border-gray-300 dark:border-zinc-700 rounded-lg px-2.5 py-1.5 text-xs bg-white dark:bg-zinc-800 font-mono"
                                placeholder="کد پرسنلی"
                                value={newEntry.personnelCode}
                                onChange={(e) => setNewEntry({ ...newEntry, personnelCode: e.target.value })}
                            />
                            <input
                                className="border border-gray-300 dark:border-zinc-700 rounded-lg px-2.5 py-1.5 text-xs bg-white dark:bg-zinc-800"
                                placeholder="سمت"
                                value={newEntry.position}
                                onChange={(e) => setNewEntry({ ...newEntry, position: e.target.value })}
                            />
                            <button
                                type="button"
                                onClick={handleAddManual}
                                className="bg-blue-600 hover:bg-blue-700 text-white rounded-lg px-3 py-1.5 text-xs font-bold flex items-center justify-center gap-1 cursor-pointer"
                            >
                                <Plus size={14} />
                                <span>افزودن</span>
                            </button>
                        </div>
                    </div>

                    {/* Search & Actions */}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="relative flex-1 min-w-[200px]">
                            <Search size={14} className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400" />
                            <input
                                className="w-full border border-gray-300 dark:border-zinc-700 rounded-xl pr-8 pl-3 py-2 text-xs bg-white dark:bg-zinc-800"
                                placeholder="جستجو بر اساس نام، کد پرسنلی، واحد..."
                                value={searchQuery}
                                onChange={(e) => setSearchQuery(e.target.value)}
                            />
                        </div>
                        {draftList.length > 0 && (
                            <button
                                type="button"
                                onClick={handleClearAll}
                                className="px-3 py-2 rounded-xl border border-red-200 dark:border-red-900/50 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 text-xs font-bold flex items-center gap-1 cursor-pointer"
                            >
                                <Trash2 size={13} />
                                <span>پاک کردن همه</span>
                            </button>
                        )}
                    </div>

                    {/* Table */}
                    <div className="border border-gray-200 dark:border-zinc-800 rounded-2xl overflow-hidden">
                        <div className="max-h-[300px] overflow-auto">
                            <table className="w-full text-xs text-center border-collapse">
                                <thead className="bg-gray-100 dark:bg-zinc-800 text-gray-600 dark:text-gray-300 font-black sticky top-0 z-10">
                                    <tr>
                                        <th className="p-2.5 border-b border-gray-200 dark:border-zinc-700 w-10">#</th>
                                        <th className="p-2.5 border-b border-gray-200 dark:border-zinc-700">کد پرسنلی</th>
                                        <th className="p-2.5 border-b border-gray-200 dark:border-zinc-700 text-right">نام و نام خانوادگی</th>
                                        <th className="p-2.5 border-b border-gray-200 dark:border-zinc-700">واحد / بخش</th>
                                        <th className="p-2.5 border-b border-gray-200 dark:border-zinc-700 hidden sm:table-cell">سمت</th>
                                        <th className="p-2.5 border-b border-gray-200 dark:border-zinc-700 hidden sm:table-cell">شماره تماس</th>
                                        <th className="p-2.5 border-b border-gray-200 dark:border-zinc-700 w-20">عملیات</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-gray-100 dark:divide-zinc-800">
                                    {filteredList.length === 0 ? (
                                        <tr>
                                            <td colSpan={7} className="p-8 text-gray-400">
                                                {draftList.length === 0
                                                    ? 'هنوز پرسنلی وارد نشده است. فایل اکسل را انتخاب کنید یا دستی بیفزایید.'
                                                    : 'نتیجه‌ای مطابق جستجو پیدا نشد.'}
                                            </td>
                                        </tr>
                                    ) : (
                                        filteredList.map((p, idx) => {
                                            const isRowEditing = editingRowId === p.id && editingDraft;
                                            return (
                                                <tr key={p.id} className="hover:bg-gray-50 dark:hover:bg-zinc-800/40">
                                                    <td className="p-2 text-gray-400 font-mono">{idx + 1}</td>
                                                    <td className="p-2 font-mono">
                                                        {isRowEditing ? (
                                                            <input
                                                                className="w-20 border rounded px-1.5 py-1 text-center bg-white dark:bg-zinc-800"
                                                                value={editingDraft.personnelCode || ''}
                                                                onChange={(e) =>
                                                                    setEditingDraft({ ...editingDraft, personnelCode: e.target.value })
                                                                }
                                                            />
                                                        ) : (
                                                            p.personnelCode || '—'
                                                        )}
                                                    </td>
                                                    <td className="p-2 text-right font-bold">
                                                        {isRowEditing ? (
                                                            <input
                                                                className="w-full border rounded px-2 py-1 bg-white dark:bg-zinc-800"
                                                                value={editingDraft.fullName}
                                                                onChange={(e) =>
                                                                    setEditingDraft({ ...editingDraft, fullName: e.target.value })
                                                                }
                                                            />
                                                        ) : (
                                                            p.fullName
                                                        )}
                                                    </td>
                                                    <td className="p-2">
                                                        {isRowEditing ? (
                                                            <input
                                                                className="w-24 border rounded px-1.5 py-1 text-center bg-white dark:bg-zinc-800"
                                                                value={editingDraft.unit || ''}
                                                                onChange={(e) =>
                                                                    setEditingDraft({ ...editingDraft, unit: e.target.value })
                                                                }
                                                            />
                                                        ) : (
                                                            p.unit || '—'
                                                        )}
                                                    </td>
                                                    <td className="p-2 hidden sm:table-cell">
                                                        {isRowEditing ? (
                                                            <input
                                                                className="w-24 border rounded px-1.5 py-1 text-center bg-white dark:bg-zinc-800"
                                                                value={editingDraft.position || ''}
                                                                onChange={(e) =>
                                                                    setEditingDraft({ ...editingDraft, position: e.target.value })
                                                                }
                                                            />
                                                        ) : (
                                                            p.position || '—'
                                                        )}
                                                    </td>
                                                    <td className="p-2 hidden sm:table-cell font-mono" dir="ltr">
                                                        {isRowEditing ? (
                                                            <input
                                                                className="w-28 border rounded px-1.5 py-1 text-center bg-white dark:bg-zinc-800"
                                                                value={editingDraft.phone || ''}
                                                                onChange={(e) =>
                                                                    setEditingDraft({ ...editingDraft, phone: e.target.value })
                                                                }
                                                            />
                                                        ) : (
                                                            p.phone || '—'
                                                        )}
                                                    </td>
                                                    <td className="p-2">
                                                        <div className="flex items-center justify-center gap-1">
                                                            {isRowEditing ? (
                                                                <>
                                                                    <button
                                                                        type="button"
                                                                        onClick={handleSaveEditRow}
                                                                        className="text-emerald-600 hover:bg-emerald-50 p-1 rounded cursor-pointer"
                                                                        title="تایید ویرایش"
                                                                    >
                                                                        <Check size={14} />
                                                                    </button>
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => {
                                                                            setEditingRowId(null);
                                                                            setEditingDraft(null);
                                                                        }}
                                                                        className="text-gray-500 hover:bg-gray-100 p-1 rounded cursor-pointer"
                                                                        title="لغو"
                                                                    >
                                                                        <X size={14} />
                                                                    </button>
                                                                </>
                                                            ) : (
                                                                <>
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => {
                                                                            setEditingRowId(p.id);
                                                                            setEditingDraft({ ...p });
                                                                        }}
                                                                        className="text-amber-500 hover:bg-amber-50 p-1 rounded cursor-pointer"
                                                                        title="ویرایش"
                                                                    >
                                                                        <Edit size={14} />
                                                                    </button>
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => handleDeleteRow(p.id)}
                                                                        className="text-red-500 hover:bg-red-50 p-1 rounded cursor-pointer"
                                                                        title="حذف"
                                                                    >
                                                                        <Trash2 size={14} />
                                                                    </button>
                                                                </>
                                                            )}
                                                        </div>
                                                    </td>
                                                </tr>
                                            );
                                        })
                                    )}
                                </tbody>
                            </table>
                        </div>
                    </div>
                </div>

                {/* Footer */}
                <div className="px-4 py-3 sm:px-6 sm:py-3.5 border-t border-gray-200 dark:border-zinc-800 bg-gray-50 dark:bg-zinc-900 flex items-center justify-between gap-2.5 shrink-0 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
                    <button
                        type="button"
                        onClick={onClose}
                        disabled={isSaving}
                        className="px-4 py-2.5 rounded-xl border border-gray-300 dark:border-zinc-700 text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-zinc-800 text-xs sm:text-sm font-bold cursor-pointer disabled:opacity-50"
                    >
                        انصراف
                    </button>
                    <button
                        type="button"
                        disabled={isSaving}
                        onClick={handleCommitSave}
                        className="flex-1 sm:flex-none sm:min-w-[200px] bg-emerald-600 hover:bg-emerald-700 text-white py-2.5 px-5 rounded-xl text-xs sm:text-sm font-black shadow-md flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                    >
                        {isSaving ? <Loader2 size={16} className="animate-spin" /> : <CheckCircle size={16} />}
                        <span>{isDirty ? `ذخیره لیست پرسنل (${draftList.length} نفر)` : `ذخیره و بستن (${draftList.length} نفر)`}</span>
                    </button>
                </div>
            </div>
        </div>,
        document.body
    );
};
