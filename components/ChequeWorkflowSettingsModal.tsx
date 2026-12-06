import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { 
    X, 
    Settings2, 
    ShieldCheck, 
    CheckCircle2, 
    Users, 
    Layers, 
    Zap, 
    AlertCircle, 
    Lock, 
    UserCheck,
    Save,
    RotateCcw,
    Building2,
    Hash
} from 'lucide-react';
import { getEffectiveApiUrl, getAuthToken } from '../services/apiService';
const toPersianDigits = (n: number | string) => String(n ?? '').replace(/[0-9]/g, (d) => '۰۱۲۳۴۵۶۷۸۹'[parseInt(d, 10)]);
const toAsciiDigits = (n: number | string) =>
    String(n ?? '')
        .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
        .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));

const normalizeModalFiscalYear = (fyInput?: string): string => {
    const clean = toAsciiDigits(fyInput || '4').replace(/[^\d]/g, '');
    if (clean === '1405' || clean === '14050' || clean === '14051') return '4';
    if (clean === '1404') return '3';
    if (clean === '1406') return '5';
    if (clean === '1403') return '2';
    if (clean === '1407') return '6';
    if (clean.length > 0 && clean.length <= 2) return clean;
    return '4';
};

const MODAL_FISCAL_YEAR_OPTIONS = [
    { code: '3', label: 'سال مالی ۱۴۰۴ (کد ۳)' },
    { code: '4', label: 'سال مالی ۱۴۰۵ (کد ۴)' },
    { code: '5', label: 'سال مالی ۱۴۰۶ (کد ۵)' },
    { code: '6', label: 'سال مالی ۱۴۰۷ (کد ۶)' }
];

export type ChequeRegistrationTargetMode = 'sayan' | 'dalkam' | 'both';

export interface ManualFiscalReceiptSequence {
    nextReceiptNo: number;
    manualSetAt?: string;
    updatedAt?: string;
}

export interface ChequeWorkflowConfig {
    requireCeoApproval: boolean;
    autoRegisterAfterAccounting: boolean;
    allowAccountingFinalApproval: boolean;
    allowedFinalApproverUserIds: string[];
    allowedFinalApproverRoles: string[];
    registrationTargetMode?: ChequeRegistrationTargetMode;
    defaultCompanyId?: string;
    defaultCompanyName?: string;
    manualReceiptSequenceByFiscalYear?: Record<string, ManualFiscalReceiptSequence>;
}

interface ChequeWorkflowSettingsModalProps {
    isOpen: boolean;
    onClose: () => void;
    currentConfig: ChequeWorkflowConfig;
    activeFiscalYear?: string;
    systemUsers: Array<{ id: string; name: string; username: string; role: string; roles?: string[] }>;
    companies?: Array<{ id: string; name: string; isAccountingEnabled?: boolean }>;
    onSaveSuccess: (updated: ChequeWorkflowConfig) => void;
}

export const ChequeWorkflowSettingsModal: React.FC<ChequeWorkflowSettingsModalProps> = ({
    isOpen,
    onClose,
    currentConfig,
    activeFiscalYear = '4',
    systemUsers,
    companies: propsCompanies,
    onSaveSuccess
}) => {
    const [companiesList, setCompaniesList] = useState<Array<{ id: string; name: string }>>(() => {
        const filtered = (propsCompanies || []).filter(c => c.isAccountingEnabled !== false);
        return filtered.length > 0 ? filtered : [{ id: 'comp_lepan', name: 'شرکت تولیدی لپان بافت' }];
    });

    const [config, setConfig] = useState<ChequeWorkflowConfig>({
        requireCeoApproval: currentConfig?.requireCeoApproval ?? false,
        autoRegisterAfterAccounting: currentConfig?.autoRegisterAfterAccounting ?? true,
        allowAccountingFinalApproval: currentConfig?.allowAccountingFinalApproval ?? true,
        allowedFinalApproverUserIds: currentConfig?.allowedFinalApproverUserIds || [],
        allowedFinalApproverRoles: currentConfig?.allowedFinalApproverRoles || ['ADMIN', 'CEO', 'FINANCIAL', 'ACCOUNTANT'],
        registrationTargetMode: currentConfig?.registrationTargetMode || 'sayan',
        defaultCompanyId: currentConfig?.defaultCompanyId || companiesList[0]?.id || '',
        defaultCompanyName: currentConfig?.defaultCompanyName || companiesList[0]?.name || '',
        manualReceiptSequenceByFiscalYear: currentConfig?.manualReceiptSequenceByFiscalYear || {}
    });

    const [selectedSeqFy, setSelectedSeqFy] = useState<string>(() => normalizeModalFiscalYear(activeFiscalYear));
    const [manualNextInput, setManualNextInput] = useState<string>('');
    const [fyMetaPreview, setFyMetaPreview] = useState<{ nextReceiptNo: number; lastRegisteredReceiptNo: number; manualActive: boolean } | null>(null);
    const [loadingFyMeta, setLoadingFyMeta] = useState<boolean>(false);

    useEffect(() => {
        if (propsCompanies && propsCompanies.length > 0) {
            const filtered = propsCompanies.filter(c => c.isAccountingEnabled !== false);
            if (filtered.length > 0) setCompaniesList(filtered);
        }
    }, [propsCompanies]);

    useEffect(() => {
        if (!isOpen) return;
        setSelectedSeqFy(normalizeModalFiscalYear(activeFiscalYear));
        if (!propsCompanies || propsCompanies.length === 0) {
            const token = getAuthToken();
            const headers: Record<string, string> = {};
            if (token) headers['Authorization'] = `Bearer ${token}`;
            fetch(getEffectiveApiUrl('/api/industrial-erp/companies'), { headers })
                .then(r => r.ok ? r.json() : null)
                .then(list => {
                    if (Array.isArray(list) && list.length > 0) {
                        setCompaniesList(list.map((c: any) => ({ id: c.id, name: c.name })));
                    }
                })
                .catch(() => {});
        }
    }, [isOpen, propsCompanies, activeFiscalYear]);

    useEffect(() => {
        if (!isOpen) return;
        let cancelled = false;
        setLoadingFyMeta(true);
        const token = getAuthToken();
        const headers: Record<string, string> = {};
        if (token) headers['Authorization'] = `Bearer ${token}`;
        fetch(getEffectiveApiUrl(`/api/sayan/cheque-receipts/meta?fiscalYear=${encodeURIComponent(selectedSeqFy)}`), { headers })
            .then(r => r.ok ? r.json() : null)
            .then(data => {
                if (cancelled || !data) return;
                const nextNo = Number(data.nextReceiptNo || data.nextPoshtNomreh || 1) || 1;
                const lastNo = Number(data.lastRegisteredReceiptNo || 0) || 0;
                setFyMetaPreview({ nextReceiptNo: nextNo, lastRegisteredReceiptNo: lastNo, manualActive: Boolean(data.manualActive) });
                const configuredVal = config.manualReceiptSequenceByFiscalYear?.[selectedSeqFy]?.nextReceiptNo;
                setManualNextInput(configuredVal ? String(configuredVal) : String(nextNo));
            })
            .catch(() => {})
            .finally(() => {
                if (!cancelled) setLoadingFyMeta(false);
            });
        return () => { cancelled = true; };
    }, [isOpen, selectedSeqFy]);

    useEffect(() => {
        if (currentConfig) {
            const normFy = normalizeModalFiscalYear(activeFiscalYear);
            const map = currentConfig.manualReceiptSequenceByFiscalYear || {};
            setConfig({
                requireCeoApproval: currentConfig.requireCeoApproval ?? false,
                autoRegisterAfterAccounting: currentConfig.autoRegisterAfterAccounting ?? true,
                allowAccountingFinalApproval: currentConfig.allowAccountingFinalApproval ?? true,
                allowedFinalApproverUserIds: currentConfig.allowedFinalApproverUserIds || [],
                allowedFinalApproverRoles: currentConfig.allowedFinalApproverRoles || ['ADMIN', 'CEO', 'FINANCIAL', 'ACCOUNTANT'],
                registrationTargetMode: currentConfig.registrationTargetMode || 'sayan',
                defaultCompanyId: currentConfig.defaultCompanyId || companiesList[0]?.id || '',
                defaultCompanyName: currentConfig.defaultCompanyName || companiesList[0]?.name || '',
                manualReceiptSequenceByFiscalYear: map
            });
            if (map[normFy]?.nextReceiptNo) {
                setManualNextInput(String(map[normFy].nextReceiptNo));
            }
        }
    }, [currentConfig, isOpen]);

    const [saving, setSaving] = useState(false);
    const [savedNotice, setSavedNotice] = useState(false);
    const [errorMessage, setErrorMessage] = useState<string | null>(null);
    const [userSearchTerm, setUserSearchTerm] = useState('');

    if (!isOpen || typeof document === 'undefined') return null;

    const handleApplyManualSequenceToDraft = (explicitNext?: number, clearOverride = false) => {
        setConfig(prev => {
            const nextMap = { ...(prev.manualReceiptSequenceByFiscalYear || {}) };
            if (clearOverride) {
                (nextMap as any)[selectedSeqFy] = null;
            } else {
                const rawDigits = explicitNext ?? parseInt(toAsciiDigits(manualNextInput).replace(/[^\d]/g, ''), 10);
                if (!isNaN(rawDigits) && rawDigits > 0 && rawDigits < 50000) {
                    nextMap[selectedSeqFy] = {
                        nextReceiptNo: rawDigits,
                        manualSetAt: new Date().toISOString(),
                        updatedAt: new Date().toISOString()
                    };
                    setManualNextInput(String(rawDigits));
                }
            }
            return { ...prev, manualReceiptSequenceByFiscalYear: nextMap };
        });
    };

    const handleToggleCeoApproval = (required: boolean) => {
        setConfig(prev => ({
            ...prev,
            requireCeoApproval: required,
            // If CEO approval is disabled, default auto-register to true for instant seamless registration
            autoRegisterAfterAccounting: !required ? (prev.autoRegisterAfterAccounting ?? true) : false
        }));
    };

    const handleToggleUser = (userId: string) => {
        setConfig(prev => {
            const exists = prev.allowedFinalApproverUserIds.includes(userId);
            const nextList = exists
                ? prev.allowedFinalApproverUserIds.filter(id => id !== userId)
                : [...prev.allowedFinalApproverUserIds, userId];
            return { ...prev, allowedFinalApproverUserIds: nextList };
        });
    };

    const handleSave = async () => {
        setSaving(true);
        setErrorMessage(null);
        try {
            const payloadToSave: any = { ...config };
            const parsedManual = parseInt(toAsciiDigits(manualNextInput).replace(/[^\d]/g, ''), 10);
            const activeManualEntry = (config.manualReceiptSequenceByFiscalYear || {})[selectedSeqFy];
            if (
                activeManualEntry &&
                !isNaN(parsedManual) &&
                parsedManual > 0 &&
                parsedManual < 50000 &&
                activeManualEntry.nextReceiptNo !== parsedManual
            ) {
                payloadToSave.manualReceiptSequenceByFiscalYear = {
                    ...(config.manualReceiptSequenceByFiscalYear || {}),
                    [selectedSeqFy]: {
                        nextReceiptNo: parsedManual,
                        manualSetAt: new Date().toISOString(),
                        updatedAt: new Date().toISOString()
                    }
                };
            }

            const token = getAuthToken();
            const headers: Record<string, string> = { 'Content-Type': 'application/json' };
            if (token) headers['Authorization'] = `Bearer ${token}`;
            const res = await fetch(getEffectiveApiUrl('/api/sayan/cheque-receipts/workflow-config'), {
                method: 'POST',
                headers,
                body: JSON.stringify(payloadToSave)
            });

            let data: any = {};
            try {
                data = await res.json();
            } catch (jsonErr) {
                const text = await res.text().catch(() => '');
                throw new Error(text || `خطای سرور (${res.status})`);
            }

            if (!res.ok) {
                throw new Error(data.error || `خطای سرور (${res.status})`);
            }

            if (data.success && data.config) {
                setSavedNotice(true);
                onSaveSuccess(data.config);
                setTimeout(() => {
                    setSavedNotice(false);
                    onClose();
                }, 1000);
            } else {
                setErrorMessage(data.error || 'خطا در ذخیره تنظیمات');
            }
        } catch (err: any) {
            setErrorMessage(err.message || 'خطا در برقراری ارتباط با سرور');
        } finally {
            setSaving(false);
        }
    };

    const filteredUsers = systemUsers.filter(u => 
        u.name?.toLowerCase().includes(userSearchTerm.toLowerCase()) ||
        u.username?.toLowerCase().includes(userSearchTerm.toLowerCase()) ||
        u.role?.toLowerCase().includes(userSearchTerm.toLowerCase())
    );

    return createPortal(
        <div className="fixed inset-0 bg-slate-900/80 backdrop-blur-xs flex items-center justify-center p-4 z-[99999] overflow-y-auto">
            <div className="bg-white dark:bg-slate-900 rounded-3xl max-w-2xl w-full border border-slate-200 dark:border-slate-800 shadow-2xl flex flex-col max-h-[90vh] my-auto overflow-hidden animate-scale-in">
                
                {/* Header */}
                <div className="flex items-center justify-between p-5 border-b border-slate-100 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/40">
                    <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-2xl bg-amber-500 text-white flex items-center justify-center shadow-md shadow-amber-500/20">
                            <Settings2 className="w-5 h-5" />
                        </div>
                        <div>
                            <h3 className="text-base font-black text-slate-800 dark:text-slate-100">
                                تنظیمات جریان کار، تایید نهایی و ثبت در سایان
                            </h3>
                            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                                تعیین روال تایید مدیرعامل، ثبت خودکار و واگذاری اختیارات به کاربران عادی
                            </p>
                        </div>
                    </div>
                    <button
                        type="button"
                        onClick={onClose}
                        className="p-2 rounded-xl text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                    >
                        <X className="w-5 h-5" />
                    </button>
                </div>

                {/* Body */}
                <div className="p-6 space-y-6 overflow-y-auto text-xs">
                    
                    {savedNotice && (
                        <div className="p-3.5 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 font-bold flex items-center gap-2">
                            <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                            <span>تنظیمات با موفقیت ذخیره شد.</span>
                        </div>
                    )}

                    {errorMessage && (
                        <div className="p-3.5 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-300 font-bold flex items-center gap-2">
                            <AlertCircle className="w-5 h-5 text-rose-600 shrink-0" />
                            <span>{errorMessage}</span>
                        </div>
                    )}

                    {/* Section 0: Accounting Registration Target Mode & Default Company */}
                    <div className="p-4 rounded-2xl bg-indigo-50/50 dark:bg-indigo-950/20 border border-indigo-200/80 dark:border-indigo-900/60 space-y-3.5">
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                            <label className="font-black text-slate-900 dark:text-slate-100 text-xs flex items-center gap-2">
                                <Building2 className="w-4 h-4 text-indigo-600" />
                                <span>محل ثبت رسید دریافت چک و شرکت پیش‌فرض حسابداری:</span>
                            </label>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                            {[
                                {
                                    id: 'sayan' as const,
                                    title: '۱. ثبت در سایان (پیش‌فرض)',
                                    desc: 'فقط در پایگاه‌داده سایان ERP (روال همیشگی)'
                                },
                                {
                                    id: 'dalkam' as const,
                                    title: '۲. ثبت در دلکام',
                                    desc: 'فقط در حسابداری دلکام (شرکت منتخب)'
                                },
                                {
                                    id: 'both' as const,
                                    title: '۳. ثبت در دلکام و سایان',
                                    desc: 'ثبت همزمان در حسابداری دلکام و سایان'
                                }
                            ].map(opt => {
                                const active = (config.registrationTargetMode || 'sayan') === opt.id;
                                return (
                                    <button
                                        key={opt.id}
                                        type="button"
                                        onClick={() => setConfig(prev => ({ ...prev, registrationTargetMode: opt.id }))}
                                        className={`text-right p-3 rounded-xl border-2 cursor-pointer transition-all space-y-1 ${
                                            active
                                                ? opt.id === 'dalkam'
                                                    ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-500 text-emerald-950 dark:text-emerald-200 shadow-xs'
                                                    : opt.id === 'both'
                                                        ? 'bg-purple-50 dark:bg-purple-950/40 border-purple-500 text-purple-950 dark:text-purple-200 shadow-xs'
                                                        : 'bg-indigo-50 dark:bg-indigo-950/40 border-indigo-500 text-indigo-950 dark:text-indigo-200 shadow-xs'
                                                : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-slate-300'
                                        }`}
                                    >
                                        <div className="flex items-center justify-between gap-1.5">
                                            <span className="font-black text-xs">{opt.title}</span>
                                            <span className={`w-3.5 h-3.5 rounded-full border-2 flex items-center justify-center shrink-0 ${
                                                active ? 'border-current bg-current' : 'border-slate-300'
                                            }`}>
                                                {active && <span className="w-1.5 h-1.5 rounded-full bg-white" />}
                                            </span>
                                        </div>
                                        <p className="text-[10.5px] opacity-80 leading-relaxed font-normal">{opt.desc}</p>
                                    </button>
                                );
                            })}
                        </div>

                        <div className="pt-2 border-t border-indigo-200/60 dark:border-indigo-800/50 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                            <div>
                                <div className="font-bold text-slate-800 dark:text-slate-200 text-xs">
                                    شرکت پیش‌فرض هنگام ثبت رسید دریافت چک:
                                </div>
                                <div className="text-[10.5px] text-slate-500 dark:text-slate-400">
                                    برای ثبت سند خزانه و حسابداری در سیستم دلکام استفاده می‌شود.
                                </div>
                            </div>
                            <select
                                value={config.defaultCompanyId || companiesList[0]?.id || ''}
                                onChange={(e) => {
                                    const nextId = e.target.value;
                                    const found = companiesList.find(c => c.id === nextId);
                                    setConfig(prev => ({
                                        ...prev,
                                        defaultCompanyId: nextId,
                                        defaultCompanyName: found?.name || ''
                                    }));
                                }}
                                className="sm:min-w-[230px] bg-white dark:bg-slate-900 border border-indigo-200 dark:border-indigo-800 rounded-xl px-3 py-2 text-xs font-bold text-slate-800 dark:text-slate-100 outline-none focus:border-indigo-500"
                            >
                                {companiesList.map(c => (
                                    <option key={c.id} value={c.id}>{c.name}</option>
                                ))}
                            </select>
                        </div>
                    </div>

                    {/* Section 0B: Fiscal-Year-Scoped Receipt & Posht-Nomreh Manual Sequence */}
                    <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 space-y-3">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                            <label className="font-black text-slate-900 dark:text-slate-100 text-xs flex items-center gap-2">
                                <Hash className="w-4 h-4 text-blue-600" />
                                <span>شماره‌گذاری رسید دریافت چک و پشت‌نمره (وابسته به سال مالی):</span>
                            </label>
                            <select
                                value={selectedSeqFy}
                                onChange={(e) => setSelectedSeqFy(e.target.value)}
                                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-1.5 text-xs font-bold text-slate-800 dark:text-slate-100 outline-none focus:border-blue-500"
                            >
                                {MODAL_FISCAL_YEAR_OPTIONS.map(opt => (
                                    <option key={opt.code} value={opt.code}>{opt.label}</option>
                                ))}
                            </select>
                        </div>

                        <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                            شماره رسید و پشت‌نمره برای هر سال مالی مستقل است و در سال مالی جدید به‌صورت خودکار از <strong className="text-slate-800 dark:text-slate-200">۱</strong> آغاز می‌شود. همچنین می‌توانید شماره شروع یا شماره بعدی این سال مالی را دستی تنظیم کنید.
                        </p>

                        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
                            <div className="sm:col-span-5">
                                <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                                    شماره بعدی / شروع دستی در این سال مالی:
                                </label>
                                <input
                                    type="text"
                                    inputMode="numeric"
                                    value={manualNextInput}
                                    onChange={(e) => setManualNextInput(e.target.value)}
                                    placeholder="مثال: ۱ یا ۱۳۹۲"
                                    className="w-full bg-white dark:bg-slate-900 border border-blue-200 dark:border-blue-800 rounded-xl px-3 py-2 text-xs font-mono font-black text-blue-700 dark:text-blue-300 outline-none focus:border-blue-500 text-center tabular-nums"
                                />
                            </div>
                            <div className="sm:col-span-7 flex flex-wrap items-center gap-2">
                                <button
                                    type="button"
                                    onClick={() => handleApplyManualSequenceToDraft()}
                                    className="px-3 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-bold transition-colors cursor-pointer"
                                >
                                    اعمال شماره دستی
                                </button>
                                <button
                                    type="button"
                                    onClick={() => handleApplyManualSequenceToDraft(1)}
                                    className="px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-bold transition-colors cursor-pointer"
                                >
                                    شروع از ۱
                                </button>
                                {config.manualReceiptSequenceByFiscalYear?.[selectedSeqFy] && (
                                    <button
                                        type="button"
                                        onClick={() => {
                                            handleApplyManualSequenceToDraft(undefined, true);
                                            if (fyMetaPreview) setManualNextInput(String(fyMetaPreview.lastRegisteredReceiptNo + 1 || 1));
                                        }}
                                        className="px-2.5 py-2 rounded-xl text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-[11px] font-bold transition-colors cursor-pointer"
                                    >
                                        حذف تنظیم دستی
                                    </button>
                                )}
                            </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400 pt-1 border-t border-slate-200/70 dark:border-slate-700/70">
                            <span>
                                وضعیت فعلی سال مالی انتخابی:{' '}
                                {loadingFyMeta ? (
                                    <span>در حال بررسی...</span>
                                ) : fyMetaPreview ? (
                                    <strong className="text-slate-800 dark:text-slate-200 font-mono tabular-nums">
                                        آخرین شماره: {toPersianDigits(fyMetaPreview.lastRegisteredReceiptNo)} · بعدی: {toPersianDigits(fyMetaPreview.nextReceiptNo)}
                                    </strong>
                                ) : (
                                    <span>آماده</span>
                                )}
                            </span>
                            {config.manualReceiptSequenceByFiscalYear?.[selectedSeqFy]?.nextReceiptNo ? (
                                <span className="text-blue-700 dark:text-blue-300 font-bold tabular-nums">
                                    تنظیم دستی در پیش‌نویس: #{toPersianDigits(config.manualReceiptSequenceByFiscalYear[selectedSeqFy]!.nextReceiptNo)} (جهت اعمال نهایی «ذخیره تنظیمات» را بزنید)
                                </span>
                            ) : null}
                        </div>
                    </div>

                    {/* Section 1: Workflow Strategy Mode */}
                    <div className="space-y-3">
                        <label className="font-black text-slate-800 dark:text-slate-200 text-xs flex items-center gap-2">
                            <Layers className="w-4 h-4 text-indigo-500" />
                            <span>مراحل تایید رسید و روال ثبت:</span>
                        </label>

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                            {/* Mode A: 2-Step Approval (CEO Required) */}
                            <div 
                                onClick={() => handleToggleCeoApproval(true)}
                                className={`p-4 rounded-2xl border-2 cursor-pointer transition-all space-y-2 ${
                                    config.requireCeoApproval
                                        ? 'bg-amber-50/50 dark:bg-amber-950/30 border-amber-500 text-slate-900 dark:text-white shadow-sm'
                                        : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-500 hover:border-slate-300'
                                }`}
                            >
                                <div className="flex items-center justify-between">
                                    <div className="flex items-center gap-2">
                                        <div className={`w-4 h-4 rounded-full border-2 flex items-center justify-center ${
                                            config.requireCeoApproval ? 'border-amber-600 bg-amber-600' : 'border-slate-300'
                                        }`}>
                                            {config.requireCeoApproval && <div className="w-1.5 h-1.5 rounded-full bg-white" />}
                                        </div>
                                        <span className="font-black text-xs">تایید دو مرحله‌ای (مدیرعامل + حسابداری)</span>
                                    </div>
                                    <ShieldCheck className="w-4 h-4 text-amber-600" />
                                </div>
                                <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                                    پس از تایید اولیه حسابداری، رسید در کارتابل مدیرعامل (یا کاربران مجاز تعیین شده) قرار می‌گیرد و با تایید نهایی در سایان صادر می‌گردد.
                                </p>
                            </div>

                            {/* Mode B: 1-Step Approval (CEO Disabled) */}
                            <div 
                                onClick={() => handleToggleCeoApproval(false)}
                                className={`p-4 rounded-2xl border-2 cursor-pointer transition-all space-y-2 ${
                                    !config.requireCeoApproval
                                        ? 'bg-emerald-50/50 dark:bg-emerald-950/30 border-emerald-500 text-slate-900 dark:text-white shadow-sm'
                                        : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-500 hover:border-slate-300'
                                }`}
                            >
                                <div className="flex items-center justify-between">
                                    <div className="flex items-center gap-2">
                                        <div className={`w-4 h-4 rounded-full border-2 flex items-center justify-center ${
                                            !config.requireCeoApproval ? 'border-emerald-600 bg-emerald-600' : 'border-slate-300'
                                        }`}>
                                            {!config.requireCeoApproval && <div className="w-1.5 h-1.5 rounded-full bg-white" />}
                                        </div>
                                        <span className="font-black text-xs">غیرفعال‌سازی تایید مدیرعامل (تایید مستقیم)</span>
                                    </div>
                                    <Zap className="w-4 h-4 text-emerald-600" />
                                </div>
                                <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                                    تایید مدیرعامل حذف می‌شود؛ رسیدها بلافاصله پس از تایید حسابداری یا توسط کاربران مجاز، مستقیماً در سایان ثبت می‌شوند.
                                </p>
                            </div>
                        </div>
                    </div>

                    {/* Section 2: Automation & Accounting Final Approval Options */}
                    <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/80 space-y-4">
                        <div className="flex items-start justify-between gap-3">
                            <div>
                                <h4 className="font-bold text-slate-900 dark:text-white">
                                    ثبت خودکار در سایان بلافاصله پس از تایید حسابداری
                                </h4>
                                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                                    با فعال بودن این گزینه، به محض تایید حسابدار، رسید مستقیماً در صف صدور سند سایان قرار گرفته و نیازی به کلیک مجدد تایید نهایی نیست.
                                </p>
                            </div>
                            <input
                                type="checkbox"
                                checked={config.autoRegisterAfterAccounting}
                                onChange={e => setConfig(prev => ({ ...prev, autoRegisterAfterAccounting: e.target.checked }))}
                                className="w-5 h-5 accent-emerald-600 cursor-pointer rounded shrink-0 mt-0.5"
                            />
                        </div>

                        <div className="h-px bg-slate-200 dark:bg-slate-700" />

                        <div className="flex items-start justify-between gap-3">
                            <div>
                                <h4 className="font-bold text-slate-900 dark:text-white">
                                    مجاز بودن پرسنل حسابداری و مالی برای تایید نهایی و ثبت در سایان
                                </h4>
                                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                                    کاربران با نقش مالی/حسابداری می‌توانند علاوه بر بررسی اولیه، دکمه «تایید نهایی و ثبت در سایان» را نیز بزنند.
                                </p>
                            </div>
                            <input
                                type="checkbox"
                                checked={config.allowAccountingFinalApproval}
                                onChange={e => setConfig(prev => ({ ...prev, allowAccountingFinalApproval: e.target.checked }))}
                                className="w-5 h-5 accent-emerald-600 cursor-pointer rounded shrink-0 mt-0.5"
                            />
                        </div>
                    </div>

                    {/* Section 3: Whitelist Specific Normal Users */}
                    <div className="space-y-3">
                        <div className="flex items-center justify-between">
                            <label className="font-black text-slate-800 dark:text-slate-200 text-xs flex items-center gap-2">
                                <UserCheck className="w-4 h-4 text-emerald-600" />
                                <span>تعیین کاربران عادی مجاز جهت تایید نهایی و ثبت سایان (به جای مدیرعامل):</span>
                            </label>
                            <span className="text-[11px] font-mono text-slate-400">
                                {toPersianDigits(config.allowedFinalApproverUserIds.length)} کاربر انتخاب شده
                            </span>
                        </div>

                        <div className="relative">
                            <input
                                type="text"
                                value={userSearchTerm}
                                onChange={e => setUserSearchTerm(e.target.value)}
                                placeholder="جستجوی نام، نام کاربری یا نقش..."
                                className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs outline-none focus:border-emerald-500"
                            />
                        </div>

                        <div className="max-h-48 overflow-y-auto border border-slate-200 dark:border-slate-700 rounded-2xl divide-y divide-slate-100 dark:divide-slate-800 bg-white dark:bg-slate-900 p-1">
                            {filteredUsers.length === 0 ? (
                                <div className="p-4 text-center text-slate-400 text-xs">
                                    کاربری با این مشخصات یافت نشد.
                                </div>
                            ) : (
                                filteredUsers.map(user => {
                                    const isSelected = config.allowedFinalApproverUserIds.includes(user.id);
                                    const isDefaultCeoOrAdmin = user.role === 'ADMIN' || user.role === 'CEO' || (user.roles || []).includes('admin') || (user.roles || []).includes('ceo');

                                    return (
                                        <div
                                            key={user.id}
                                            onClick={() => handleToggleUser(user.id)}
                                            className={`flex items-center justify-between p-2.5 rounded-xl cursor-pointer transition-colors ${
                                                isSelected 
                                                    ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-200' 
                                                    : 'hover:bg-slate-50 dark:hover:bg-slate-800/60'
                                            }`}
                                        >
                                            <div className="flex items-center gap-2.5">
                                                <input
                                                    type="checkbox"
                                                    checked={isSelected}
                                                    onChange={() => {}} // handled by parent div
                                                    className="w-4 h-4 accent-emerald-600 rounded cursor-pointer"
                                                />
                                                <div>
                                                    <div className="font-bold text-xs text-slate-900 dark:text-white flex items-center gap-1.5">
                                                        <span>{user.name}</span>
                                                        <span className="font-mono text-[10px] text-slate-400 font-normal">(@{user.username})</span>
                                                    </div>
                                                    <div className="text-[10px] text-slate-400">
                                                        نقش: {user.role} {isDefaultCeoOrAdmin && '(دسترسی پیش‌فرض مدیرعامل/ادمین)'}
                                                    </div>
                                                </div>
                                            </div>

                                            {isSelected && (
                                                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-900 text-emerald-700 dark:text-emerald-300">
                                                    مجاز به تایید نهایی
                                                </span>
                                            )}
                                        </div>
                                    );
                                })
                            )}
                        </div>
                    </div>

                </div>

                {/* Footer */}
                <div className="p-4 border-t border-slate-100 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/40 flex items-center justify-between">
                    <button
                        type="button"
                        onClick={() => {
                            setConfig({
                                requireCeoApproval: true,
                                autoRegisterAfterAccounting: false,
                                allowAccountingFinalApproval: false,
                                allowedFinalApproverUserIds: [],
                                allowedFinalApproverRoles: [],
                                registrationTargetMode: 'sayan',
                                defaultCompanyId: companiesList[0]?.id || '',
                                defaultCompanyName: companiesList[0]?.name || ''
                            });
                        }}
                        className="px-3 py-2 rounded-xl text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 text-xs font-bold flex items-center gap-1.5"
                    >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>بازنشانی به حالت پیش‌فرض</span>
                    </button>

                    <div className="flex items-center gap-2">
                        <button
                            type="button"
                            onClick={onClose}
                            className="px-4 py-2 rounded-xl bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300 text-xs font-bold hover:bg-slate-300"
                        >
                            انصراف
                        </button>
                        <button
                            type="button"
                            onClick={handleSave}
                            disabled={saving}
                            className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black flex items-center gap-1.5 shadow-md shadow-emerald-500/20 disabled:opacity-50 cursor-pointer"
                        >
                            <Save className="w-4 h-4" />
                            <span>{saving ? 'در حال ذخیره‌سازی...' : 'ذخیره تنظیمات جریان کار'}</span>
                        </button>
                    </div>
                </div>

            </div>
        </div>,
        document.body
    );
};
