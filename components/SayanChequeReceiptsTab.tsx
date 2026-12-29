import React, { useState, useEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import {
    CreditCard, Plus, Trash2, CheckCircle2, AlertCircle, Clock, ShieldCheck,
    Search, RefreshCw, Eye, Download, Upload, Calendar, Building2, User,
    FileCheck, ArrowRight, ExternalLink, X, ChevronDown, Check, Sparkles,
    Hash, Layers, ShieldAlert, ArrowUpRight, Copy, Printer, Edit3, CornerUpLeft,
    CheckSquare, FileText, ArrowLeft, Settings2, Sliders, Zap, Loader2,
    CalendarDays, ChevronRight, ChevronLeft, Filter, ArrowUpDown, ArrowUp, ArrowDown,
    RotateCcw, UserCheck, Ban, ScanLine
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import * as jalaali from 'jalaali-js';
import { UserRole } from '../types';
import { getRolePermissions } from '../services/authService';
import { ChequeItemRow, ChequeItemInput, COMMON_IRANIAN_BANKS, normalizeToAsciiDigits, toShamsiStr, fromShamsiStr, getChequeRegistrationLabel, getChequeIssuerLabel } from './sayan-cheques/ChequeItemRow';
// @ts-ignore
import DatePicker from "react-multi-date-picker";
// @ts-ignore
import persian from "react-date-object/calendars/persian";
// @ts-ignore
import persian_fa from "react-date-object/locales/persian_fa";
import { RealSayanDocumentModal } from './sayan-cheques/RealSayanDocumentModal';
import { AccountingReviewModal } from './sayan-cheques/AccountingReviewModal';
import { ChequeReceiptDetailModal } from './sayan-cheques/ChequeReceiptDetailModal';
import { A5ChequeReceiptPrintModal } from './sayan-cheques/A5ChequeReceiptPrintModal';
import { MobileAttachmentUploader, ReceiptAttachment } from './sayan-cheques/MobileAttachmentUploader';
import { ChequeWorkflowSettingsModal, ChequeWorkflowConfig } from './ChequeWorkflowSettingsModal';
import { getEffectiveApiUrl, getAuthToken, resolveImageUrl, getActorHeaders } from '../services/apiService';
import { FileViewerModal } from './FileViewerModal';
import { printChequeCartableReport, downloadChequeCartablePdfReport } from '../utils/chequeCartableReport';
import { SayadiChequeScanModal, SayadiScanApplyPayload } from './SayadiChequeScanModal';

interface SayanPerson {
    personCode: string;
    tafsiliCode?: string;
    fullName: string;
    levelCode?: string;
    nationalId?: string;
    mobile?: string;
}

interface ChequeReceiptRecord {
    id: string;
    receiptNo?: number | string;
    source: 'APP_DRAFT' | 'SAYAN_DB';
    status: 'PENDING_ACCOUNTING' | 'PENDING_CEO' | 'APPROVED' | 'REGISTERED_IN_SAYAN' | 'REGISTERED_IN_DALKAM' | 'REJECTED' | 'PENDING_APPROVAL' | 'PROCESSING_SAYAN' | 'CANCELLED';
    previousStatus?: string;
    registrationTargetMode?: 'sayan' | 'dalkam' | 'both';
    companyId?: string;
    companyName?: string;
    dalkamRegistered?: boolean;
    dalkamCompanyId?: string;
    dalkamCompanyName?: string;
    dalkamVoucherNo?: number | string;
    dalkamVoucherId?: string;
    dalkamTreasuryDocNos?: string[];
    dalkamTreasuryDocIds?: string[];
    dalkamRegisteredAt?: string;
    dalkamError?: string;
    erpVoucherNo?: number | string;
    sayanSyncStatus?: 'QUEUED' | 'PROCESSING' | 'SUCCESS' | 'SYNCED' | 'PARTIAL' | 'FAILED';
    sayanVerifiedComplete?: boolean;
    sayanLiveChequeCount?: number;
    sayanMissingChequesCount?: number;
    lastVerifiedAt?: string;
    sayanError?: string;
    fiscalYear: string;
    docNo: string | number;
    archiveCode: string | number;
    poshtNomreh: string;
    docDate: string;
    docDateShamsi?: string;
    personCode: string;
    personName: string;
    cashboxCode?: string;
    cashboxTitle?: string;
    totalAmount: number;
    description: string;
    cheques: Array<{
        id?: string;
        chequeId?: string;
        rowId?: string;
        chequeNumber: string;
        sayadId?: string;
        amount: number;
        dueDate: string;
        bankName: string;
        inNameOf: string;
        accountNo?: string;
        poshtNomreh?: string;
        description?: string;
        registrationType?: 'company' | 'person' | 'unregistered' | '';
        registeredPersonName?: string;
        isCustomerSelfIssuer?: boolean;
        rowSeq?: number;
    }>;
    attachments?: Array<{
        fileName: string;
        fileData?: string;
        url?: string;
        fileType?: string;
        fileSize?: number;
        uploadedAt?: string;
    }>;
    accountingReview?: {
        approved: boolean;
        byUserId?: string;
        byName?: string;
        date?: string;
        note?: string;
    };
    ceoApproval?: {
        approved: boolean;
        byUserId?: string;
        byName?: string;
        date?: string;
    };
    sayanDocNo?: number;
    sayanArchiveCode?: number;
    sayanRegisteredAt?: string;
    registeredAt?: string;
    createdAt?: string;
    createdByName?: string;
    createdBy?: {
        id?: string;
        name?: string;
        role?: string;
    } | null;
    cancellationInfo?: {
        id?: string;
        name?: string;
        role?: string;
        reason?: string;
        cancelledAt?: string;
    } | null;
}

interface Props {
    currentUser: any;
    fiscalYear?: string;
    settings?: any;
}

const toPersianDigits = (num: string | number | undefined | null): string => {
    if (num === undefined || num === null || num === '') return '';
    return String(num).replace(/[0-9]/g, d => '۰۱۲۳۴۵۶۷۸۹'[parseInt(d, 10)]);
};

const getTodayShamsi = (): string => {
    const now = new Date();
    const j = jalaali.toJalaali(now.getFullYear(), now.getMonth() + 1, now.getDate());
    const mm = String(j.jm).padStart(2, '0');
    const dd = String(j.jd).padStart(2, '0');
    return `${j.jy}/${mm}/${dd}`;
};

const getShamsiPlusMonths = (months: number): string => {
    const base = new Date();
    base.setMonth(base.getMonth() + months);
    const j = jalaali.toJalaali(base.getFullYear(), base.getMonth() + 1, base.getDate());
    const mm = String(j.jm).padStart(2, '0');
    const dd = String(j.jd).padStart(2, '0');
    return `${j.jy}/${mm}/${dd}`;
};

export const SayanChequeReceiptsTab: React.FC<Props> = ({
    currentUser,
    fiscalYear = '4',
    settings
}) => {
    // Current Active Tab (supports direct handoff from Dashboard Spotlight / Cartable)
    const [activeSubTab, setActiveSubTab] = useState<'NEW_RECEIPT' | 'CARTABLE' | 'CALENDAR' | 'ARCHIVE'>(() => {
        try {
            const target = sessionStorage.getItem('sayan_cheque_target_sub_tab');
            if (target === 'CARTABLE' || target === 'NEW_RECEIPT' || target === 'CALENDAR' || target === 'ARCHIVE') {
                sessionStorage.removeItem('sayan_cheque_target_sub_tab');
                return target;
            }
        } catch {}
        return 'NEW_RECEIPT';
    });

    // Calendar View States
    const [calYear, setCalYear] = useState<number>(() => {
        try {
            const now = new Date();
            const j = jalaali.toJalaali(now.getFullYear(), now.getMonth() + 1, now.getDate());
            return j.jy;
        } catch { return 1404; }
    });
    const [calMonth, setCalMonth] = useState<number>(() => {
        try {
            const now = new Date();
            const j = jalaali.toJalaali(now.getFullYear(), now.getMonth() + 1, now.getDate());
            return j.jm;
        } catch { return 7; }
    });
    const [sayanSelectedDayModal, setSayanSelectedDayModal] = useState<{ day: number; dateStr: string; items: any[] } | null>(null);
    const [showSayadiScanModal, setShowSayadiScanModal] = useState(false);
    const [scanTargetRowIndex, setScanTargetRowIndex] = useState<number | null>(null);
    const [scanInitialMode, setScanInitialMode] = useState<'camera' | 'upload' | null>(null);
    const [previewRowImage, setPreviewRowImage] = useState<{ title: string; url: string } | null>(null);

    // Workflow Configuration State, Companies & System Users List
    const [workflowConfig, setWorkflowConfig] = useState<ChequeWorkflowConfig>({
        requireCeoApproval: false,
        autoRegisterAfterAccounting: true,
        allowAccountingFinalApproval: true,
        allowedFinalApproverUserIds: [],
        allowedFinalApproverRoles: ['ADMIN', 'CEO', 'FINANCIAL', 'ACCOUNTANT'],
        registrationTargetMode: settings?.chequeReceiptRegistrationMode || 'sayan',
        defaultCompanyId: settings?.defaultChequeCompanyId || '',
        defaultCompanyName: settings?.defaultChequeCompanyName || ''
    });
    const [companiesList, setCompaniesList] = useState<Array<{ id: string; name: string; isAccountingEnabled?: boolean }>>(() => {
        const fromSettings = Array.isArray(settings?.companies)
            ? settings.companies.filter((c: any) => c && c.isAccountingEnabled !== false)
            : [];
        return fromSettings.length > 0 ? fromSettings : [{ id: 'comp_lepan', name: 'شرکت تولیدی لپان بافت', isAccountingEnabled: true }];
    });
    const [selectedCompanyId, setSelectedCompanyId] = useState<string>(() => settings?.defaultChequeCompanyId || '');
    const [systemUsersList, setSystemUsersList] = useState<Array<{ id: string; name: string; username: string; role: string; roles?: string[] }>>([]);
    const [isWorkflowModalOpen, setIsWorkflowModalOpen] = useState(false);

    const apiFetch = async (urlPath: string, options: RequestInit = {}) => {
        const url = getEffectiveApiUrl(urlPath);
        const token = getAuthToken();
        const headers: Record<string, string> = {
            ...getActorHeaders(),
            ...(options.headers as Record<string, string> || {})
        };
        if (options.body && typeof options.body === 'string' && !headers['Content-Type']) {
            headers['Content-Type'] = 'application/json';
        }
        if (token) {
            headers['Authorization'] = `Bearer ${token}`;
        }
        const method = String(options.method || 'GET').toUpperCase();
        const res = await fetch(url, { ...options, headers });
        // Retry safe GET requests once on transient gateway/proxy 500/502/503/504 HTML responses
        if (method === 'GET' && [500, 502, 503, 504].includes(res.status)) {
            const ct = String(res.headers.get('content-type') || '').toLowerCase();
            if (!ct.includes('application/json')) {
                await new Promise((r) => setTimeout(r, 1200));
                return fetch(url, { ...options, headers });
            }
        }
        return res;
    };

    const safeParseJson = async (res: Response): Promise<any> => {
        const rawText = await res.text();
        const trimmed = rawText.trim();
        if (!trimmed) {
            if (!res.ok) throw new Error(`خطای سرور (کد ${res.status})`);
            return {};
        }
        if (trimmed.startsWith('<')) {
            if (res.status === 413) {
                throw new Error('حجم اطلاعات یا فایل‌های پیوست بیش از حد مجاز سرور است. لطفاً فایل با حجم کمتر انتخاب کنید.');
            }
            if ([500, 502, 503, 504].includes(res.status)) {
                throw new Error(`ارتباط موقتی سرور یا درگاه سایان شلوغ/قطع شد (کد ${res.status}). عملیات در پس‌زمینه بررسی می‌شود؛ چند ثانیه بعد وضعیت به‌روز خواهد شد.`);
            }
            throw new Error(`سرور پاسخ نامعتبر برگرداند (کد وضعیت ${res.status || 500}). لطفاً دوباره تلاش کنید.`);
        }
        try {
            return JSON.parse(trimmed);
        } catch {
            throw new Error(`پاسخ نامعتبر از سرور دریافت شد (کد وضعیت ${res.status}).`);
        }
    };

    const fetchWorkflowConfig = async () => {
        try {
            const res = await apiFetch('/api/sayan/cheque-receipts/workflow-config');
            if (res.ok) {
                const data = await safeParseJson(res);
                if (data.success && data.config) {
                    setWorkflowConfig(data.config);
                    if (Array.isArray(data.users)) setSystemUsersList(data.users);
                    if (Array.isArray(data.companies) && data.companies.length > 0) {
                        setCompaniesList(data.companies.filter((c: any) => c.isAccountingEnabled !== false));
                    }
                    if (data.config.defaultCompanyId) {
                        setSelectedCompanyId(prev => prev || data.config.defaultCompanyId);
                    }
                }
            }
            // Fallback company list load if not supplied above
            const compRes = await apiFetch('/api/industrial-erp/companies');
            if (compRes.ok) {
                const compData = await safeParseJson(compRes);
                if (Array.isArray(compData.companies) && compData.companies.length > 0) {
                    const active = compData.companies.filter((c: any) => c.isAccountingEnabled !== false);
                    if (active.length > 0) setCompaniesList(active);
                }
            }
        } catch (e) {
            console.error("Error fetching cheque workflow config:", e);
        }
    };

    useEffect(() => {
        fetchWorkflowConfig();
    }, []);

    useEffect(() => {
        if (Array.isArray(settings?.companies) && settings.companies.length > 0) {
            const active = settings.companies.filter((c: any) => c && c.isAccountingEnabled !== false);
            if (active.length > 0) setCompaniesList(active);
        }
    }, [settings?.companies]);

    const effectiveTargetMode: 'sayan' | 'dalkam' | 'both' = (
        workflowConfig.registrationTargetMode ||
        settings?.chequeReceiptRegistrationMode ||
        'sayan'
    ) as 'sayan' | 'dalkam' | 'both';

    const configuredDefaultCompanyId = workflowConfig.defaultCompanyId || settings?.defaultChequeCompanyId || companiesList[0]?.id || '';
    const activeCompanyId = selectedCompanyId || configuredDefaultCompanyId || companiesList[0]?.id || 'comp_lepan';
    const activeCompanyObj = companiesList.find(c => c.id === activeCompanyId) || companiesList[0] || {
        id: activeCompanyId,
        name: workflowConfig.defaultCompanyName || settings?.defaultChequeCompanyName || 'شرکت تولیدی لپان بافت'
    };

    useEffect(() => {
        if (!selectedCompanyId && configuredDefaultCompanyId) {
            setSelectedCompanyId(configuredDefaultCompanyId);
        }
    }, [configuredDefaultCompanyId, selectedCompanyId]);

    // Dynamic Permissions based on Settings & Roles (Strict RBAC — never leak approval rights when requireCeoApproval is false)
    const resolvedPermissions = useMemo(() => {
        let perms: any = currentUser?.rolePermissions || {};
        if (settings) {
            try {
                perms = getRolePermissions(currentUser?.role, settings, currentUser);
            } catch (e) {
                console.error("Error resolving role permissions in SayanChequeReceiptsTab:", e);
            }
        }

        const uRoleRaw = String(currentUser?.role || '');
        const uRoleUpper = uRoleRaw.toUpperCase();
        const uRoleLower = uRoleRaw.toLowerCase();
        const uRolesUpper = Array.isArray(currentUser?.roles) ? currentUser.roles.map((r: any) => String(r).toUpperCase()) : [];
        const uRolesLower = Array.isArray(currentUser?.roles) ? currentUser.roles.map((r: any) => String(r).toLowerCase()) : [];

        const isAdmin = Boolean(
            (currentUser as any)?.isSuperAdmin === true ||
            uRoleLower === 'admin' ||
            uRolesLower.includes('admin')
        );
        const isCeo = Boolean(
            uRoleLower === 'ceo' ||
            uRolesLower.includes('ceo')
        );
        const isFinancial = Boolean(
            uRoleLower === 'financial' ||
            uRolesLower.includes('financial')
        );
        const isAccountant = Boolean(
            uRoleLower === 'accountant' ||
            uRolesLower.includes('accountant')
        );

        const canSayanApproveAccounting = Boolean(
            isAdmin ||
            perms.canSayanApproveAccounting === true
        );

        const lowerUserId = String(currentUser?.id || '').trim().toLowerCase();
        const lowerUsername = String(currentUser?.username || '').trim().toLowerCase();
        const explicitSettingsFinalUser = Boolean(
            Array.isArray(settings?.sayanChequeFinalApprovalUserIds) &&
            settings.sayanChequeFinalApprovalUserIds.some((uid: any) => {
                const candidate = String(uid || '').trim().toLowerCase();
                if (!candidate) return false;
                return (lowerUserId && candidate === lowerUserId) || (lowerUsername && candidate === lowerUsername);
            })
        );
        const explicitWorkflowFinalUser = Boolean(
            Array.isArray(workflowConfig.allowedFinalApproverUserIds) &&
            workflowConfig.allowedFinalApproverUserIds.some((uid: any) => {
                const candidate = String(uid || '').trim().toLowerCase();
                if (!candidate) return false;
                return (lowerUserId && candidate === lowerUserId) || (lowerUsername && candidate === lowerUsername);
            })
        );
        const allowedFinalRolesUpper = Array.isArray(workflowConfig.allowedFinalApproverRoles)
            ? workflowConfig.allowedFinalApproverRoles.map((r: any) => String(r || '').trim().toUpperCase()).filter(Boolean)
            : [];
        const isExplicitFinalRole = Boolean(
            allowedFinalRolesUpper.length > 0 &&
            (allowedFinalRolesUpper.includes(uRoleUpper) || uRolesUpper.some((r: string) => allowedFinalRolesUpper.includes(r)))
        );
        const isDirectFinalAllowedByRole = Boolean(
            workflowConfig.requireCeoApproval === false &&
            workflowConfig.allowAccountingFinalApproval === true &&
            isExplicitFinalRole
        );

        const canSayanApproveCeo = Boolean(
            isAdmin ||
            perms.canSayanApproveCeo === true ||
            perms.canSayanFinalApprove === true ||
            explicitSettingsFinalUser ||
            explicitWorkflowFinalUser ||
            isDirectFinalAllowedByRole
        );

        const canApproveStageOne = Boolean(
            canSayanApproveAccounting ||
            (workflowConfig.requireCeoApproval === false && canSayanApproveCeo)
        );

        return {
            canSayanRegisterCheque: isAdmin || perms.canSayanRegisterCheque === true,
            canSayanEditReceipt: isAdmin || perms.canSayanEditReceipt === true,
            canSayanApproveAccounting,
            canSayanApproveCeo,
            canApproveStageOne,
            canSayanDeleteReceipt: isAdmin || perms.canSayanDeleteReceipt === true,
            canConfigureWorkflow: isAdmin || perms.canManageSettings === true
        };
    }, [currentUser, settings, workflowConfig]);

    const isFinancialOrAdmin = resolvedPermissions.canSayanApproveAccounting;
    const isCeoOrAdmin = resolvedPermissions.canSayanApproveCeo;
    const canApproveStageOne = resolvedPermissions.canApproveStageOne;
    const canDeleteReceipt = resolvedPermissions.canSayanDeleteReceipt;
    const canEditReceipt = resolvedPermissions.canSayanEditReceipt;
    const canRegisterReceipt = resolvedPermissions.canSayanRegisterCheque;
    const canConfigureWorkflow = resolvedPermissions.canConfigureWorkflow;

    // Redirect to Cartable if registration is not allowed
    useEffect(() => {
        if (!canRegisterReceipt && activeSubTab === 'NEW_RECEIPT') {
            setActiveSubTab('CARTABLE');
        }
    }, [canRegisterReceipt, activeSubTab]);

    useEffect(() => {
        const handleSubTabChange = (e: any) => {
            if (e.detail === 'ARCHIVE' || e.detail === 'CARTABLE' || e.detail === 'NEW_RECEIPT') {
                setActiveSubTab(e.detail);
            }
        };
        window.addEventListener('CHEQUE_RECEIPTS_SUB_TAB_CHANGE', handleSubTabChange);
        return () => window.removeEventListener('CHEQUE_RECEIPTS_SUB_TAB_CHANGE', handleSubTabChange);
    }, []);

    // Form States
    const [personQuery, setPersonQuery] = useState('');
    const [selectedPerson, setSelectedPerson] = useState<SayanPerson | null>(null);
    const [personSearchResults, setPersonSearchResults] = useState<SayanPerson[]>([]);
    const [searchingPersons, setSearchingPersons] = useState(false);
    const [personDropdownOpen, setPersonDropdownOpen] = useState(false);
    const personContainerRef = useRef<HTMLDivElement>(null);

    const [poshtNomreh, setPoshtNomreh] = useState('');
    const [receiptNoInput, setReceiptNoInput] = useState('');
    const [editingReceiptNoItem, setEditingReceiptNoItem] = useState<{ id: string; currentNo: string; currentPoshtNomreh?: string } | null>(null);
    const [tempQuickReceiptNo, setTempQuickReceiptNo] = useState('');
    const [tempQuickPoshtNomreh, setTempQuickPoshtNomreh] = useState('');
    const [syncQuickPoshtNomreh, setSyncQuickPoshtNomreh] = useState(true);
    const [savingQuickReceiptNo, setSavingQuickReceiptNo] = useState(false);
    const [targetTotalAmount, setTargetTotalAmount] = useState<number | ''>('');
    const [docDateShamsi, setDocDateShamsi] = useState(getTodayShamsi());
    const [description, setDescription] = useState('');
    const [attachments, setAttachments] = useState<ReceiptAttachment[]>([]);
    const [previewFile, setPreviewFile] = useState<ReceiptAttachment | null>(null);

    // Cashbox states
    const [cashboxCode, setCashboxCode] = useState('11001');
    const [cashboxesList, setCashboxesList] = useState<Array<{ code: string; title: string }>>([
        { code: '11001', title: 'صندوق دفتر' },
        { code: '11002', title: 'صندوق سکه و کارت هدیه' },
        { code: '11003', title: 'صندوق آقای مقدم' },
        { code: '11004', title: 'صندوق ارزی' },
        { code: '11005', title: 'صندوق چک های برگشتی' }
    ]);

    const fetchCashboxes = async () => {
        try {
            const res = await apiFetch('/api/sayan/cheque-receipts/cashboxes');
            const data = await safeParseJson(res);
            if (data.success && Array.isArray(data.cashboxes) && data.cashboxes.length > 0) {
                setCashboxesList(data.cashboxes);
            }
        } catch (err) {
            console.error('Failed to fetch cashboxes', err);
        }
    };

    // Cheque Rows
    const [chequeRows, setChequeRows] = useState<ChequeItemInput[]>([
        {
            id: '1',
            chequeNumber: '',
            sayadId: '',
            amount: '',
            dueDate: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
            bankName: 'سامان',
            inNameOf: '',
            accountNo: '',
            description: '',
            registrationType: '',
            registeredPersonName: '',
            isCustomerSelfIssuer: false
        }
    ]);

    // Data lists
    const [receiptsList, setReceiptsList] = useState<ChequeReceiptRecord[]>([]);
    const [loadingReceipts, setLoadingReceipts] = useState(false);
    const [actionLoading, setActionLoading] = useState<string | null>(null);
    const [successMessage, setSuccessMessage] = useState<string | null>(null);
    const [errorMessage, setErrorMessage] = useState<string | null>(null);

    // Advanced Filters, Multi-Criteria Search & Sorting in Archive
    const [searchTerm, setSearchTerm] = useState('');
    const [statusFilter, setStatusFilter] = useState<'ALL' | 'PENDING_ACCOUNTING' | 'PENDING_CEO' | 'REGISTERED_IN_SAYAN' | 'REGISTERED_IN_DALKAM' | 'REJECTED' | 'CANCELLED'>('ALL');
    const [sayanRegFilter, setSayanRegFilter] = useState<'ALL' | 'REGISTERED' | 'DALKAM_REGISTERED' | 'UNREGISTERED' | 'PROCESSING' | 'NEEDS_REREGISTER'>('ALL');
    const [companyFilter, setCompanyFilter] = useState<string>('ALL');
    const [sayadiRegTypeFilter, setSayadiRegTypeFilter] = useState<'ALL' | 'company' | 'person' | 'unregistered' | 'unspecified'>('ALL');
    const [registeredPersonFilter, setRegisteredPersonFilter] = useState('');
    const [issuerRelationFilter, setIssuerRelationFilter] = useState<'ALL' | 'SELF' | 'THIRD_PARTY' | 'UNSPECIFIED'>('ALL');
    const [delivererFilter, setDelivererFilter] = useState('');
    const [inNameOfFilter, setInNameOfFilter] = useState('');
    const [bankFilter, setBankFilter] = useState('ALL');
    const [cashboxFilter, setCashboxFilter] = useState('ALL');
    const [dueDateFrom, setDueDateFrom] = useState('');
    const [dueDateTo, setDueDateTo] = useState('');
    const [docDateFrom, setDocDateFrom] = useState('');
    const [docDateTo, setDocDateTo] = useState('');
    const [minAmountFilter, setMinAmountFilter] = useState('');
    const [maxAmountFilter, setMaxAmountFilter] = useState('');
    const [sayadFilter, setSayadFilter] = useState<'ALL' | 'HAS_SAYAD' | 'NO_SAYAD'>('ALL');
    const [attachmentFilter, setAttachmentFilter] = useState<'ALL' | 'HAS_ATTACHMENT' | 'NO_ATTACHMENT'>('ALL');
    const [sourceFilter, setSourceFilter] = useState<'ALL' | 'APP_DRAFT' | 'SAYAN_DB'>('ALL');
    const [sortBy, setSortBy] = useState<
        'receiptNo' | 'poshtNomreh' | 'docDate' | 'nearestDueDate' | 'farthestDueDate' | 'totalAmount' | 'chequeCount' | 'personName' | 'inNameOf' | 'bankName' | 'sayadiRegType' | 'issuerRelation' | 'sayanStatus'
    >('receiptNo');
    const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
    const [showAdvancedFilters, setShowAdvancedFilters] = useState(false);
    const [printingCartableReport, setPrintingCartableReport] = useState(false);
    const [exportingCartablePdf, setExportingCartablePdf] = useState(false);

    // Modals
    const [inspectingArchiveCode, setInspectingArchiveCode] = useState<{ archiveCode: string | number; docNo?: string | number } | null>(null);
    const [reviewingReceipt, setReviewingReceipt] = useState<ChequeReceiptRecord | null>(null);
    const [selectedDetailReceipt, setSelectedDetailReceipt] = useState<ChequeReceiptRecord | null>(null);
    const [printReceipt, setPrintReceipt] = useState<any>(null);
    const [isPrintModalOpen, setIsPrintModalOpen] = useState(false);
    const [highlightedPersonIdx, setHighlightedPersonIdx] = useState(0);
    const [cancelModalReceipt, setCancelModalReceipt] = useState<{ receipt: ChequeReceiptRecord; reason: string } | null>(null);

    const sayanCalendarMonthData = useMemo(() => {
        const PERSIAN_MONTH_NAMES = ['فروردین', 'اردیبهشت', 'خرداد', 'تیر', 'مرداد', 'شهریور', 'مهر', 'آبان', 'آذر', 'دی', 'بهمن', 'اسفند'];
        let daysCount = 30;
        if (calMonth >= 1 && calMonth <= 6) daysCount = 31;
        else if (calMonth >= 7 && calMonth <= 11) daysCount = 30;
        else daysCount = jalaali.isLeapJalaaliYear(calYear) ? 30 : 29;

        let firstDayIndex = 0;
        try {
            const g = jalaali.toGregorian(calYear, calMonth, 1);
            const gDate = new Date(g.gy, g.gm - 1, g.gd);
            firstDayIndex = (gDate.getDay() + 1) % 7;
        } catch(e) {}

        const dayChequesMap: Record<number, any[]> = {};
        for (let i = 1; i <= daysCount; i++) dayChequesMap[i] = [];

        let totalMonthAmount = 0;
        let totalMonthChequesCount = 0;
        let overdueChequesCount = 0;
        let todayChequesCount = 0;

        const todayStr = getTodayShamsi();

        receiptsList.forEach(rec => {
            if (rec.status === 'CANCELLED') return;
            (rec.cheques || []).forEach(c => {
                const dueDate = c.dueDate || rec.docDate;
                if (!dueDate) return;
                const cleanDate = String(dueDate).trim().replace(/[۰-۹]/g, d => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d).toString());
                const parts = cleanDate.split(/[\/\.\-]/).map(p => parseInt(p, 10)).filter(n => !isNaN(n));
                if (parts.length === 3) {
                    let jy = parts[0] >= 1300 ? parts[0] : parts[2];
                    let jm = parts[1];
                    let jd = parts[0] >= 1300 ? parts[2] : parts[0];
                    if (jy < 100) jy += 1400;

                    if (jy === calYear && jm === calMonth && jd >= 1 && jd <= daysCount) {
                        const item = {
                            ...c,
                            receiptId: rec.id,
                            docNo: rec.docNo,
                            personName: rec.personName,
                            status: rec.status,
                            receiptRecord: rec,
                            dueDateStr: `${jy}/${String(jm).padStart(2, '0')}/${String(jd).padStart(2, '0')}`
                        };
                        dayChequesMap[jd].push(item);

                        const amt = Number(c.amount || 0);
                        totalMonthAmount += amt;
                        totalMonthChequesCount++;

                        if (item.dueDateStr < todayStr && rec.status !== 'REGISTERED_IN_SAYAN' && rec.status !== 'REGISTERED_IN_DALKAM') overdueChequesCount++;
                        if (item.dueDateStr === todayStr) todayChequesCount++;
                    }
                }
            });
        });

        return {
            monthName: PERSIAN_MONTH_NAMES[calMonth - 1] || '',
            daysCount,
            firstDayIndex,
            dayChequesMap,
            totalMonthAmount,
            totalMonthChequesCount,
            overdueChequesCount,
            todayChequesCount
        };
    }, [receiptsList, calYear, calMonth]);

    const normalizeClientFiscalYear = (fyInput: any): string => {
        const clean = normalizeToAsciiDigits(String(fyInput || '4')).replace(/[^\d]/g, '');
        if (clean === '1405' || clean === '14050' || clean === '14051') return '4';
        if (clean === '1404') return '3';
        if (clean === '1406') return '5';
        if (clean === '1403') return '2';
        if (clean === '1407') return '6';
        if (clean.length > 0 && clean.length <= 2) return clean;
        return '4';
    };

    // Helper to safely extract and validate a receipt / posht-nomreh sequence number
    const extractValidReceiptSequence = (val: any): number | null => {
        if (val === null || val === undefined) return null;
        const s = String(val).trim();
        if (!s) return null;
        if (s.startsWith('SAYAN_') || s.startsWith('RCPT_') || s.startsWith('att_')) return null;
        const clean = normalizeToAsciiDigits(s).replace(/[^\d]/g, '');
        if (!clean) return null;
        const n = parseInt(clean, 10);
        if (isNaN(n) || n <= 0) return null;
        // Reject only large Sayan internal system archive / header IDs (>= 50000)
        if (n >= 50000) return null;
        return n;
    };

    // Helper to extract the highest registered receipt sequence number strictly within the active fiscal year
    const getArchiveLatestSequence = (list: ChequeReceiptRecord[] = receiptsList, targetFy: string = fiscalYear) => {
        const normTargetFy = normalizeClientFiscalYear(targetFy);
        let maxNum = 0;
        for (const r of list) {
            if (!r || r.status === 'CANCELLED') continue;
            const recFy = normalizeClientFiscalYear((r as any).fiscalYear || '4');
            if (recFy !== normTargetFy) continue;
            if (r.source === 'SAYAN_DB' && !r.receiptNo && String(r.poshtNomreh || '') === String(r.archiveCode || '')) {
                continue;
            }
            const candidates = [r.receiptNo, r.poshtNomreh];
            if (Array.isArray(r.cheques)) {
                for (const ch of r.cheques) {
                    if (ch.poshtNomreh) candidates.push(ch.poshtNomreh);
                }
            }
            for (const val of candidates) {
                const n = extractValidReceiptSequence(val);
                if (n && n > maxNum) {
                    maxNum = n;
                }
            }
        }
        return maxNum;
    };

    const [manualMetaOverrideNext, setManualMetaOverrideNext] = useState<number | null>(null);
    const manualMetaOverrideRef = useRef<number | null>(null);
    const updateManualMetaOverride = (val: number | null) => {
        manualMetaOverrideRef.current = val;
        setManualMetaOverrideNext(val);
    };

    // Fetch Receipts
    const fetchMetaNumbers = async (overrideList?: ChequeReceiptRecord[]) => {
        const listToCheck = overrideList || receiptsList;
        const localMax = getArchiveLatestSequence(listToCheck, fiscalYear);
        try {
            const res = await apiFetch(`/api/sayan/cheque-receipts/meta?fiscalYear=${fiscalYear}`);
            const data = await safeParseJson(res);
            if (data.success) {
                const apiNextRaw = data.nextPoshtNomreh || data.nextReceiptNo || data.nextAppReceiptNo;
                const apiNext = extractValidReceiptSequence(apiNextRaw);
                if (data.manualActive && apiNext) {
                    updateManualMetaOverride(apiNext);
                    const nextStr = String(apiNext);
                    setPoshtNomreh(nextStr);
                    setReceiptNoInput(nextStr);
                    return;
                }
                updateManualMetaOverride(null);
                const computedNext = Math.max(apiNext || 0, localMax > 0 ? (localMax + 1) : 1);
                const nextStr = String(computedNext);
                setPoshtNomreh(nextStr);
                setReceiptNoInput(nextStr);
                return;
            }
        } catch (err) {
            console.error('Failed to fetch next posht nomreh', err);
        }
        const fallbackNext = manualMetaOverrideRef.current ?? (localMax > 0 ? (localMax + 1) : 1);
        setPoshtNomreh(String(fallbackNext));
        setReceiptNoInput(String(fallbackNext));
    };

    const handleUpdateQuickReceiptNo = async (receiptId: string, newNo: string, newPosht?: string, syncPosht = true) => {
        setErrorMessage(null);
        setSuccessMessage(null);
        const cleanNo = normalizeToAsciiDigits(newNo).trim();
        const cleanPosht = normalizeToAsciiDigits(newPosht ?? (syncPosht ? cleanNo : '')).trim();
        if (!cleanNo) {
            setErrorMessage('لطفاً شماره رسید را وارد کنید.');
            return;
        }
        setSavingQuickReceiptNo(true);
        try {
            const res = await apiFetch(`/api/sayan/cheque-receipts/${receiptId}/update-receipt-no`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    receiptNo: cleanNo,
                    ...(cleanPosht ? { poshtNomreh: cleanPosht } : {}),
                    syncPoshtNomreh: syncPosht,
                    currentUser: {
                        id: currentUser?.id,
                        username: currentUser?.username,
                        name: currentUser?.fullName || currentUser?.name || currentUser?.username,
                        role: currentUser?.role,
                        roles: currentUser?.roles
                    }
                })
            });
            const data = await safeParseJson(res);
            if (data.success && data.receipt) {
                const updatedList = receiptsList.map(r => r.id === receiptId ? data.receipt : r);
                setReceiptsList(updatedList);
                setSelectedDetailReceipt((prev: any) => (prev && prev.id === receiptId ? data.receipt : prev));
                setEditingReceiptNoItem(null);
                fetchMetaNumbers(updatedList);
                setSuccessMessage(`شماره رسید با موفقیت به #${toPersianDigits(data.receipt.receiptNo || cleanNo)}${data.receipt.poshtNomreh ? ` (پشت‌نمره: ${toPersianDigits(data.receipt.poshtNomreh)})` : ''} تغییر یافت.`);
                setTimeout(() => setSuccessMessage(null), 3500);
            } else {
                setErrorMessage(data.error || 'خطا در ویرایش شماره رسید');
            }
        } catch (e: any) {
            setErrorMessage(e.message || 'خطا در ارتباط با سرور');
        } finally {
            setSavingQuickReceiptNo(false);
        }
    };

    const receiptsFetchInFlightRef = useRef(false);

    const fetchReceipts = async (silent = false, forceLive = false) => {
        if (receiptsFetchInFlightRef.current && !forceLive) return;
        receiptsFetchInFlightRef.current = true;
        if (!silent) setLoadingReceipts(true);
        try {
            const res = await apiFetch(`/api/sayan/cheque-receipts?fiscalYear=${fiscalYear}${forceLive ? '&live=true' : ''}`);
            const data = await safeParseJson(res);
            if (data.success && Array.isArray(data.data)) {
                setReceiptsList(prev => {
                    if (prev.length === data.data.length && JSON.stringify(prev) === JSON.stringify(data.data)) {
                        return prev;
                    }
                    return data.data;
                });
                const maxInList = getArchiveLatestSequence(data.data, fiscalYear);
                const activeManualOverride = manualMetaOverrideRef.current;
                if (activeManualOverride) {
                    const nextStr = String(activeManualOverride);
                    const activeElId = typeof document !== 'undefined' ? document.activeElement?.id : '';
                    if (activeElId !== 'input-posht-nomreh' && !poshtNomreh) {
                        setPoshtNomreh(nextStr);
                    }
                    if (activeElId !== 'input-receipt-no' && !receiptNoInput) {
                        setReceiptNoInput(nextStr);
                    }
                } else if (maxInList > 0) {
                    const nextStr = String(maxInList + 1);
                    const activeElId = typeof document !== 'undefined' ? document.activeElement?.id : '';
                    if (activeElId !== 'input-posht-nomreh') {
                        setPoshtNomreh(prev => {
                            const parsedPrev = extractValidReceiptSequence(prev);
                            if (!prev || !parsedPrev || parsedPrev <= maxInList) {
                                return nextStr;
                            }
                            return prev;
                        });
                    }
                    if (activeElId !== 'input-receipt-no') {
                        setReceiptNoInput(prev => {
                            const parsedPrev = extractValidReceiptSequence(prev);
                            if (!prev || !parsedPrev || parsedPrev <= maxInList) {
                                return nextStr;
                            }
                            return prev;
                        });
                    }
                }
            }
        } catch (err: any) {
            console.error('Failed to fetch cheque receipts', err);
        } finally {
            receiptsFetchInFlightRef.current = false;
            if (!silent) setLoadingReceipts(false);
        }
    };

    useEffect(() => {
        updateManualMetaOverride(null);
        fetchReceipts();
        fetchMetaNumbers([]);
        fetchCashboxes();
        const interval = setInterval(() => {
            fetchReceipts(true);
        }, 30000); // 30s gentle poll
        return () => clearInterval(interval);
    }, [fiscalYear]);

    // Listen for custom navigation / open events from Global Search
    useEffect(() => {
        const handleOpenChequeReceipt = (e: any) => {
            const detail = e.detail;
            if (!detail) return;
            const targetId = detail.receiptId || detail.id || detail.receiptNumber;
            const targetSearch = detail.searchTerm;
            setActiveSubTab('ARCHIVE');
            if (targetSearch) {
                setSearchTerm(targetSearch);
            }
            if (targetId) {
                const found = receiptsList.find(r => 
                    r.id === targetId || 
                    r.receiptNo === targetId || 
                    String(r.receiptNo) === String(targetId) ||
                    r.poshtNomreh === targetId ||
                    String(r.poshtNomreh) === String(targetId)
                );
                if (found) {
                    setSelectedDetailReceipt(found);
                } else if (!targetSearch) {
                    setSearchTerm(String(targetId));
                }
            }
        };
        window.addEventListener('OPEN_CHEQUE_RECEIPT' as any, handleOpenChequeReceipt);
        window.addEventListener('NAVIGATE_CHEQUE_RECEIPT' as any, handleOpenChequeReceipt);
        return () => {
            window.removeEventListener('OPEN_CHEQUE_RECEIPT' as any, handleOpenChequeReceipt);
            window.removeEventListener('NAVIGATE_CHEQUE_RECEIPT' as any, handleOpenChequeReceipt);
        };
    }, [receiptsList]);

    // Person Search
    const [allPersonsCache, setAllPersonsCache] = useState<SayanPerson[]>([]);

    const fetchPersons = async (q: string, force = false) => {
        setSearchingPersons(true);
        try {
            const res = await apiFetch(`/api/sayan/cheque-receipts/persons?query=${encodeURIComponent(q)}&fiscalYear=${fiscalYear}${force ? '&force=true' : ''}`);
            const data = await safeParseJson(res);
            if (data.success && Array.isArray(data.persons)) {
                setPersonSearchResults(data.persons);
                if (data.persons.length > 0) {
                    setPersonDropdownOpen(true);
                }
                if (!q && data.persons.length > 0) {
                    setAllPersonsCache(data.persons);
                }
                if (force) {
                    setSuccessMessage(`استعلام زنده سایان انجام شد (${toPersianDigits(data.persons.length)} طرف حساب فعال دریافت گردید).`);
                }
            }
        } catch (err) {
            console.error('Person search error', err);
        } finally {
            setSearchingPersons(false);
        }
    };

    const normalizeSearchText = (str: string) => {
        if (!str) return '';
        return str
            .replace(/^(آقای|خانم|شرکت|فروشگاه|کارخانه|مهندس|دکتر)\s+/gi, '')
            .replace(/[\u200c\u00a0\-_]/g, ' ')
            .replace(/\u064A/g, 'ی')
            .replace(/\u0649/g, 'ی')
            .replace(/\u0643/g, 'ک')
            .replace(/[\u0622\u0623\u0625]/g, 'ا')
            .replace(/\u0629/g, 'ه')
            .trim()
            .toLowerCase();
    };

    const displayedPersonResults = useMemo(() => {
        const q = (personQuery || '').trim();
        const baseList = (personSearchResults.length > 0 ? personSearchResults : allPersonsCache);
        if (!q) return baseList;

        const normQ = normalizeSearchText(q);
        const tokens = normQ.split(/\s+/).filter(t => t.length > 0);

        const filtered = baseList.filter(p => {
            const rawName = p.fullName || '';
            const normName = normalizeSearchText(rawName);
            const rawClean = rawName.replace(/[\u200c\u00a0\-_]/g, ' ').toLowerCase();
            const code = String(p.personCode || '').toLowerCase();
            const tafsili = String(p.tafsiliCode || '').toLowerCase();

            return tokens.every(t => normName.includes(t) || rawClean.includes(t) || code.includes(t) || tafsili.includes(t));
        });

        return filtered.sort((a, b) => {
            const nameA = normalizeSearchText(a.fullName || '');
            const nameB = normalizeSearchText(b.fullName || '');
            const pCodeA = String(a.personCode || '').toLowerCase();
            const pCodeB = String(b.personCode || '').toLowerCase();

            const scoreA = (nameA === normQ || pCodeA === normQ ? 10000 : 0) + (nameA.startsWith(normQ) ? 5000 : 0) + (nameA.includes(normQ) ? 2000 : 0);
            const scoreB = (nameB === normQ || pCodeB === normQ ? 10000 : 0) + (nameB.startsWith(normQ) ? 5000 : 0) + (nameB.includes(normQ) ? 2000 : 0);
            return scoreB - scoreA;
        });
    }, [personQuery, personSearchResults, allPersonsCache]);

    useEffect(() => {
        setHighlightedPersonIdx(0);
    }, [displayedPersonResults]);

    useEffect(() => {
        if (!personQuery || personQuery.trim().length === 0) {
            fetchPersons('');
            return;
        }
        const timer = setTimeout(() => {
            fetchPersons(personQuery.trim());
        }, 150);
        return () => clearTimeout(timer);
    }, [personQuery, fiscalYear]);

    useEffect(() => {
        const handleClickOutside = (e: MouseEvent) => {
            if (personContainerRef.current && !personContainerRef.current.contains(e.target as Node)) {
                setPersonDropdownOpen(false);
            }
        };
        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, []);

    // Sum of cheque rows
    const sumChequesAmount = useMemo(() => {
        return chequeRows.reduce((sum, item) => sum + (Number(item.amount) || 0), 0);
    }, [chequeRows]);

    const amountDiff = (Number(targetTotalAmount) || 0) - sumChequesAmount;

    // Global shortcut Ctrl+Enter to submit receipt from anywhere in the form
    useEffect(() => {
        const handleGlobalKeyDown = (e: KeyboardEvent) => {
            if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                if (activeSubTab === 'NEW_RECEIPT') {
                    e.preventDefault();
                    document.getElementById('btn-submit-cheque-receipt')?.click();
                }
            }
        };
        window.addEventListener('keydown', handleGlobalKeyDown);
        return () => window.removeEventListener('keydown', handleGlobalKeyDown);
    }, [activeSubTab]);

    // Handle Keyboard Enter Navigation across fields
    const handleEnterNext = (rowIdx: number, field: string) => {
        if (field === 'person') {
            const el = document.getElementById('input-posht-nomreh') as HTMLInputElement | null;
            el?.focus();
            el?.select?.();
        } else if (field === 'poshtNomreh') {
            const el = document.getElementById('input-target-amount') as HTMLInputElement | null;
            el?.focus();
            el?.select?.();
        } else if (field === 'targetAmount') {
            const el = document.getElementById('input-doc-desc') as HTMLInputElement | null;
            el?.focus();
            el?.select?.();
        } else if (field === 'docDesc') {
            const el = document.getElementById('cheque-0-number') as HTMLInputElement | null;
            el?.focus();
            el?.select?.();
        } else if (field === 'number') {
            const el = document.getElementById(`cheque-${rowIdx}-amount`) as HTMLInputElement | null;
            el?.focus();
            el?.select?.();
        } else if (field === 'amount') {
            const el = document.getElementById(`cheque-${rowIdx}-dueDate`) as HTMLInputElement | null;
            el?.focus();
            el?.select?.();
        } else if (field === 'dueDate') {
            const el = document.getElementById(`cheque-${rowIdx}-bankName`) as HTMLInputElement | null;
            el?.focus();
            el?.select?.();
        } else if (field === 'bankName') {
            const el = document.getElementById(`cheque-${rowIdx}-inNameOf`) as HTMLInputElement | null;
            el?.focus();
            el?.select?.();
        } else if (field === 'inNameOf') {
            const el = document.getElementById(`cheque-${rowIdx}-description`) as HTMLInputElement | null;
            el?.focus();
            el?.select?.();
        } else if (field === 'description') {
            if (rowIdx === chequeRows.length - 1) {
                // If row has content, add next row; if empty, focus submit
                if (chequeRows[rowIdx]?.chequeNumber || chequeRows[rowIdx]?.amount) {
                    handleAddChequeRow(true);
                } else {
                    document.getElementById('btn-submit-cheque-receipt')?.focus();
                }
            } else {
                const el = document.getElementById(`cheque-${rowIdx + 1}-number`) as HTMLInputElement | null;
                el?.focus();
                el?.select?.();
            }
        }
    };

    // 4-Way Arrow Key Navigation across rows and columns
    const handleArrowNavigate = (rowIdx: number, field: string, direction: 'up' | 'down' | 'left' | 'right') => {
        const columns = ['number', 'amount', 'dueDate', 'bankName', 'inNameOf', 'description'];
        const colIdx = columns.indexOf(field);

        if (direction === 'up') {
            if (rowIdx > 0) {
                const prevInput = document.getElementById(`cheque-${rowIdx - 1}-${field}`) as HTMLInputElement | null;
                if (prevInput) {
                    prevInput.focus();
                    prevInput.select?.();
                }
            } else {
                // Moving up from Row 0 to Header
                if (field === 'number') {
                    const el = document.getElementById('input-posht-nomreh') as HTMLInputElement | null;
                    el?.focus();
                    el?.select?.();
                } else if (field === 'amount') {
                    const el = document.getElementById('input-target-amount') as HTMLInputElement | null;
                    el?.focus();
                    el?.select?.();
                } else if (field === 'dueDate') {
                    const el = document.getElementById('input-doc-date') as HTMLInputElement | null;
                    el?.focus();
                    el?.select?.();
                } else {
                    const el = document.getElementById('input-doc-desc') as HTMLInputElement | null;
                    el?.focus();
                    el?.select?.();
                }
            }
        } else if (direction === 'down') {
            if (rowIdx < chequeRows.length - 1) {
                const nextInput = document.getElementById(`cheque-${rowIdx + 1}-${field}`) as HTMLInputElement | null;
                if (nextInput) {
                    nextInput.focus();
                    nextInput.select?.();
                }
            } else {
                // If on last row, auto-add row if current row has data, or focus submit button
                if (chequeRows[rowIdx]?.chequeNumber || chequeRows[rowIdx]?.amount) {
                    handleAddChequeRow(false);
                    setTimeout(() => {
                        const target = document.getElementById(`cheque-${rowIdx + 1}-${field}`) as HTMLInputElement | null;
                        if (target) {
                            target.focus();
                            target.select?.();
                        }
                    }, 60);
                } else {
                    document.getElementById('btn-submit-cheque-receipt')?.focus();
                }
            }
        } else if (direction === 'left') {
            // In Persian RTL: left arrow is forward (next column)
            if (colIdx >= 0 && colIdx < columns.length - 1) {
                const nextField = columns[colIdx + 1];
                const nextEl = document.getElementById(`cheque-${rowIdx}-${nextField}`) as HTMLInputElement | null;
                if (nextEl) {
                    nextEl.focus();
                    nextEl.select?.();
                }
            } else if (colIdx === columns.length - 1) {
                if (rowIdx < chequeRows.length - 1) {
                    const nextRowEl = document.getElementById(`cheque-${rowIdx + 1}-number`) as HTMLInputElement | null;
                    if (nextRowEl) {
                        nextRowEl.focus();
                        nextRowEl.select?.();
                    }
                } else {
                    document.getElementById('btn-submit-cheque-receipt')?.focus();
                }
            }
        } else if (direction === 'right') {
            // In Persian RTL: right arrow is backward (previous column)
            if (colIdx > 0) {
                const prevField = columns[colIdx - 1];
                const prevEl = document.getElementById(`cheque-${rowIdx}-${prevField}`) as HTMLInputElement | null;
                if (prevEl) {
                    prevEl.focus();
                    prevEl.select?.();
                }
            } else if (colIdx === 0) {
                if (rowIdx > 0) {
                    const prevRowEl = document.getElementById(`cheque-${rowIdx - 1}-description`) as HTMLInputElement | null;
                    if (prevRowEl) {
                        prevRowEl.focus();
                        prevRowEl.select?.();
                    }
                } else {
                    const descEl = document.getElementById('input-doc-desc') as HTMLInputElement | null;
                    descEl?.focus();
                    descEl?.select?.();
                }
            }
        }
    };

    // Row management
    const handleChequeRowChange = (index: number, field: keyof ChequeItemInput, value: any) => {
        setChequeRows(prev => {
            const next = [...prev];
            next[index] = { ...next[index], [field]: value };
            return next;
        });
    };

    const handleAddChequeRow = (autoFocus = false) => {
        const newId = String(Date.now());
        setChequeRows(prev => [
            ...prev,
            {
                id: newId,
                chequeNumber: '',
                sayadId: '',
                amount: '',
                dueDate: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
                bankName: 'سامان',
                inNameOf: selectedPerson ? selectedPerson.fullName : '',
                accountNo: '',
                description: '',
                registrationType: '',
                registeredPersonName: '',
                isCustomerSelfIssuer: false
            }
        ]);
        if (autoFocus) {
            setTimeout(() => {
                document.getElementById(`cheque-${chequeRows.length}-number`)?.focus();
            }, 50);
        }
    };

    const handleDuplicateChequeRow = (index: number) => {
        const source = chequeRows[index];
        if (!source) return;
        const newId = String(Date.now()) + '_' + Math.random().toString(36).slice(2, 6);
        setChequeRows(prev => {
            const next = [...prev];
            next.splice(index + 1, 0, {
                ...source,
                id: newId,
                chequeNumber: '',
                sayadId: ''
            });
            return next;
        });
        setTimeout(() => {
            document.getElementById(`cheque-${index + 1}-number`)?.focus();
        }, 50);
    };

    const registeredPersonSuggestions = useMemo(() => {
        const names = new Set<string>();
        chequeRows.forEach(r => {
            if (r.registeredPersonName?.trim()) names.add(r.registeredPersonName.trim());
        });
        receiptsList.forEach(rec => {
            (rec.cheques || []).forEach(c => {
                if (c.registeredPersonName?.trim()) names.add(c.registeredPersonName.trim());
            });
        });
        allPersonsCache.forEach(p => {
            if (p.fullName?.trim()) names.add(p.fullName.trim());
        });
        return Array.from(names).slice(0, 60);
    }, [chequeRows, receiptsList, allPersonsCache]);

    const handleDeleteChequeRow = (index: number) => {
        if (chequeRows.length <= 1) return;
        setChequeRows(prev => prev.filter((_, i) => i !== index));
    };

    // File attachments handler (PDF / Images)
    const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const files = e.target.files;
        if (!files || files.length === 0) return;

        for (let i = 0; i < files.length; i++) {
            const file = files[i];
            const reader = new FileReader();
            reader.onload = async (ev) => {
                const dataUrl = ev.target?.result as string;
                if (!dataUrl) return;

                let serverUrl = '';
                try {
                    const uploadRes = await apiFetch('/api/upload', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                            fileName: file.name,
                            fileData: dataUrl
                        })
                    });
                    if (uploadRes.ok) {
                        const json = await safeParseJson(uploadRes);
                        serverUrl = json.url || '';
                    }
                } catch (err) {
                    console.warn('Upload fallback:', err);
                }

                setAttachments(prev => [
                    ...prev,
                    {
                        fileName: file.name,
                        fileData: serverUrl ? undefined : dataUrl,
                        url: serverUrl || undefined,
                        fileType: file.type,
                        fileSize: file.size,
                        uploadedAt: new Date().toISOString()
                    }
                ]);
            };
            reader.readAsDataURL(file);
        }
    };

    // Form Submission: Create Cheque Receipt
    const handleSubmitReceipt = async (e: React.FormEvent) => {
        e.preventDefault();
        setErrorMessage(null);
        setSuccessMessage(null);

        if (effectiveTargetMode !== 'dalkam' && !selectedPerson) {
            setErrorMessage('انتخاب طرف حساب از بین اشخاص معتبر سیستم سایان اجباری است. لطفاً نام یا کد شخص را جستجو کرده و از لیست پیشنهادها انتخاب کنید.');
            document.getElementById('input-person-name')?.focus();
            return;
        }

        if (effectiveTargetMode === 'dalkam' && !selectedPerson && !personQuery.trim()) {
            setErrorMessage('لطفاً نام طرف حساب / تحویل‌دهنده چک را وارد نمایید یا از لیست جستجو انتخاب کنید.');
            document.getElementById('input-person-name')?.focus();
            return;
        }

        if (chequeRows.some(r => !String(r.chequeNumber || '').trim() || !r.amount)) {
            setErrorMessage('شماره چک و مبلغ برای تمامی ردیف‌های چک الزامی است.');
            return;
        }

        for (let i = 0; i < chequeRows.length; i++) {
            const r = chequeRows[i];
            if (!r.registrationType) {
                setErrorMessage(`لطفاً وضعیت ثبت صیادی (به نام شرکت، به نام شخص یا ثبت نشده) را برای ردیف چک ${toPersianDigits(i + 1)} انتخاب نمایید.`);
                document.getElementById(`cheque-${i}-number`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                return;
            }
            if (r.registrationType === 'person' && !String(r.registeredPersonName || '').trim()) {
                setErrorMessage(`لطفاً نام شخص ثبت‌شده در صیاد را برای ردیف چک ${toPersianDigits(i + 1)} وارد نمایید.`);
                document.getElementById(`cheque-${i}-registeredPersonName`)?.focus();
                return;
            }
        }

        setActionLoading('submit_new');

        try {
            const sanitizedAttachments = (attachments || []).map(att =>
                att.url ? { ...att, fileData: undefined } : att
            );
            const resolvedDocDate = fromShamsiStr(docDateShamsi) || new Date().toISOString().slice(0, 10);
            const resolvedPersonCode = selectedPerson ? selectedPerson.personCode : '';
            const resolvedPersonName = selectedPerson ? selectedPerson.fullName : personQuery.trim();

            const cleanReceiptNoPayload = normalizeToAsciiDigits(receiptNoInput).trim();
            const cleanPoshtNomrehPayload = normalizeToAsciiDigits(poshtNomreh).trim();
            const payload = {
                fiscalYear,
                receiptNo: cleanReceiptNoPayload || undefined,
                poshtNomreh: cleanPoshtNomrehPayload || cleanReceiptNoPayload || '1',
                docDate: resolvedDocDate,
                docDateShamsi: docDateShamsi.trim(),
                personCode: resolvedPersonCode,
                personName: resolvedPersonName,
                cashboxCode,
                companyId: activeCompanyObj.id,
                companyName: activeCompanyObj.name,
                registrationTargetMode: effectiveTargetMode,
                totalAmount: sumChequesAmount,
                description: description.trim() || `رسید دریافت چک - ${resolvedPersonName}`,
                cheques: chequeRows.map((r, idx) => ({
                    id: r.id,
                    chequeNumber: String(r.chequeNumber || '').trim(),
                    sayadId: normalizeToAsciiDigits(r.sayadId || '').replace(/[^0-9]/g, '').slice(0, 16),
                    amount: Number(r.amount),
                    dueDate: r.dueDate,
                    bankName: r.bankName.trim() || 'سامان',
                    inNameOf: r.inNameOf.trim() || resolvedPersonName,
                    accountNo: String(r.accountNo || '').trim(),
                    poshtNomreh: cleanPoshtNomrehPayload || cleanReceiptNoPayload || '1',
                    rowSeq: idx + 1,
                    description: r.description?.trim() || '',
                    registrationType: r.registrationType || '',
                    registeredPersonName: r.registrationType === 'person' ? String(r.registeredPersonName || '').trim() : '',
                    isCustomerSelfIssuer: Boolean(r.isCustomerSelfIssuer)
                })),
                attachments: sanitizedAttachments,
                createdByName: currentUser?.fullName || currentUser?.name || currentUser?.username || 'کاربر سیستم',
                currentUser: {
                    id: currentUser?.id,
                    username: currentUser?.username,
                    name: currentUser?.fullName || currentUser?.name || currentUser?.username,
                    role: currentUser?.role,
                    roles: currentUser?.roles
                }
            };

            const res = await apiFetch('/api/sayan/cheque-receipts', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });

            const data = await safeParseJson(res);
            if (data.success) {
                const createdReceipt = {
                    ...(data.receipt || {}),
                    id: data.receipt?.id || data.id || data.receiptNo || String(Date.now()),
                    receiptNo: data.receipt?.receiptNo || data.receiptNo || data.id,
                    poshtNomreh: payload.poshtNomreh,
                    personCode: payload.personCode,
                    personName: payload.personName,
                    cashboxCode: payload.cashboxCode,
                    cashboxTitle: cashboxesList.find(b => b.code === cashboxCode)?.title || 'صندوق چک',
                    companyId: data.receipt?.companyId || payload.companyId,
                    companyName: data.receipt?.companyName || payload.companyName,
                    registrationTargetMode: data.receipt?.registrationTargetMode || payload.registrationTargetMode,
                    totalAmount: payload.totalAmount,
                    description: payload.description,
                    docDate: payload.docDate,
                    docDateShamsi: docDateShamsi,
                    createdAt: new Date().toISOString(),
                    cheques: data.receipt?.cheques || payload.cheques,
                    attachments: (data.receipt?.attachments && data.receipt.attachments.length > 0) ? data.receipt.attachments : payload.attachments,
                    status: data.receipt?.status || 'PENDING_ACCOUNTING',
                    createdByName: currentUser?.name || 'ثبت‌کننده'
                };

                setSuccessMessage(`رسید دریافت چک با شماره #${toPersianDigits(createdReceipt.receiptNo || createdReceipt.id)} (${createdReceipt.companyName || activeCompanyObj.name}) ثبت شد و به همراه پیوست‌ها آماده چاپ گردید.`);

                // Immediately open the A5 print & inspection modal with attachments
                setPrintReceipt(createdReceipt);
                setIsPrintModalOpen(true);

                // Reset form for next entry with automatic +1 from the newly created receipt
                const cleanSubmittedNo = normalizeToAsciiDigits(String(payload.poshtNomreh || payload.receiptNo || '')).replace(/[^\d]/g, '');
                const submittedNum = parseInt(cleanSubmittedNo, 10);
                const nextSeqNo = (submittedNum > 0 && submittedNum < 50000) ? String(submittedNum + 1) : '';

                setPersonQuery('');
                setSelectedPerson(null);
                setPoshtNomreh(nextSeqNo);
                setReceiptNoInput(nextSeqNo);
                setCashboxCode('11001');
                setSelectedCompanyId(configuredDefaultCompanyId || companiesList[0]?.id || '');
                setTargetTotalAmount('');
                setDescription('');
                setAttachments([]);
                setChequeRows([
                    {
                        id: '1',
                        chequeNumber: '',
                        sayadId: '',
                        amount: '',
                        dueDate: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
                        bankName: 'سامان',
                        inNameOf: '',
                        accountNo: '',
                        description: '',
                        registrationType: '',
                        registeredPersonName: '',
                        isCustomerSelfIssuer: false
                    }
                ]);
                fetchReceipts(true);
                fetchMetaNumbers();
            } else {
                setErrorMessage(data.error || 'خطا در ثبت رسید چک');
            }
        } catch (err: any) {
            setErrorMessage(err.message || 'خطا در ارتباط با سرور');
        } finally {
            setActionLoading(null);
        }
    };

    // Accounting Review / Pure Edit Save (returns boolean so callers can abort follow-up steps on failure)
    const handleSaveAccountingReview = async (
        receiptId: string,
        updatedData: any,
        isApproveForCEO: boolean,
        loadingKey: string = 'accounting_review'
    ): Promise<boolean> => {
        setErrorMessage(null);
        setSuccessMessage(null);
        setActionLoading(loadingKey);
        try {
            const endpoint = isApproveForCEO
                ? `/api/sayan/cheque-receipts/${receiptId}/accounting-review`
                : `/api/sayan/cheque-receipts/${receiptId}/update`;

            const res = await apiFetch(endpoint, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    ...updatedData,
                    approveForCEO: isApproveForCEO,
                    reviewerId: currentUser?.id,
                    reviewerName: currentUser?.fullName || currentUser?.name || currentUser?.username || 'کارشناس حسابداری',
                    currentUser: {
                        id: currentUser?.id,
                        username: currentUser?.username,
                        name: currentUser?.fullName || currentUser?.name || currentUser?.username,
                        role: currentUser?.role,
                        roles: currentUser?.roles
                    }
                })
            });

            const data = await safeParseJson(res);
            if (data.success) {
                const isCeoRequired = workflowConfig?.requireCeoApproval !== false;
                const isAutoRegistered = !isCeoRequired && workflowConfig?.autoRegisterAfterAccounting;
                const rMode = data.receipt?.registrationTargetMode || updatedData?.registrationTargetMode || effectiveTargetMode;
                let msg = 'تغییرات رسید در همین مرحله با موفقیت ذخیره شد.';
                if (isApproveForCEO) {
                    if (isAutoRegistered) {
                        if (rMode === 'dalkam') {
                            msg = `رسید چک با موفقیت تایید و در حسابداری دلکام (${data.receipt?.dalkamCompanyName || data.receipt?.companyName || ''}) با سند #${toPersianDigits(data.receipt?.dalkamVoucherNo || '-')} ثبت شد.`;
                        } else if (rMode === 'both') {
                            msg = `رسید چک با موفقیت در دلکام (سند #${toPersianDigits(data.receipt?.dalkamVoucherNo || '-')}) ثبت و همزمان در صف صدور سند سایان قرار گرفت.`;
                        } else {
                            msg = 'رسید چک با موفقیت تایید و مستقیماً در صف صدور سند سایان قرار گرفت.';
                        }
                    } else if (isCeoRequired) {
                        msg = 'رسید چک با موفقیت تایید و جهت تایید نهایی به کارتابل مدیرعامل ارسال گردید.';
                    } else {
                        msg = rMode === 'dalkam'
                            ? 'رسید چک با موفقیت تایید شد و آماده ثبت نهایی در حسابداری دلکام گردید.'
                            : 'رسید چک با موفقیت تایید شد و آماده ثبت نهایی گردید.';
                    }
                }
                setSuccessMessage(msg);
                setReviewingReceipt(null);
                await fetchReceipts(true);
                fetchMetaNumbers();
                return true;
            } else {
                setErrorMessage(data.error || 'خطا در ذخیره تغییرات رسید');
                return false;
            }
        } catch (err: any) {
            setErrorMessage(err.message || 'خطا در برقراری ارتباط');
            return false;
        } finally {
            setActionLoading(null);
        }
    };

    const handleQuickApproveAccounting = async (receiptId: string): Promise<boolean> => {
        const ok = await handleSaveAccountingReview(receiptId, {}, true, receiptId);
        if (ok) {
            setSelectedDetailReceipt(prev => (prev && prev.id === receiptId ? null : prev));
        }
        return ok;
    };

    // CEO Approval & Target-Mode Registration (Sayan / Dalkam / Both)
    const handleApproveByCeo = async (receiptId: string) => {
        setErrorMessage(null);
        setSuccessMessage(null);
        setActionLoading(receiptId);
        try {
            const res = await apiFetch(`/api/sayan/cheque-receipts/${receiptId}/ceo-approve`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    approverId: currentUser?.id,
                    approverName: currentUser?.fullName || currentUser?.name || currentUser?.username || 'مدیرعامل',
                    currentUser: {
                        id: currentUser?.id,
                        username: currentUser?.username,
                        name: currentUser?.fullName || currentUser?.name || currentUser?.username,
                        role: currentUser?.role,
                        roles: currentUser?.roles
                    }
                })
            });

            const data = await safeParseJson(res);
            if (data.success) {
                const tMode = data.targetMode || data.receipt?.registrationTargetMode || 'sayan';
                if (tMode === 'dalkam') {
                    setSuccessMessage(`رسید تایید شد و در حسابداری دلکام (${data.dalkamCompanyName || data.receipt?.companyName || ''}) با سند #${toPersianDigits(data.dalkamVoucherNo || data.receipt?.dalkamVoucherNo || '-')} ثبت گردید.`);
                } else if (tMode === 'both') {
                    setSuccessMessage(`رسید در حسابداری دلکام (سند #${toPersianDigits(data.dalkamVoucherNo || data.receipt?.dalkamVoucherNo || '-')}) ثبت شد و در صف صدور سند سایان نیز قرار گرفت.`);
                } else if (data.queued) {
                    setSuccessMessage(data.message || 'رسید تایید شد و در صف صدور سند سایان قرار گرفت.');
                } else {
                    setSuccessMessage(`رسید تایید شد و سند سایان با شماره ${toPersianDigits(data.sayanDocNo || data.docNo)} و کد بایگانی ${toPersianDigits(data.sayanArchiveCode || data.archiveCode)} در ERP سایان صادر گردید.`);
                }
                setSelectedDetailReceipt(null);
                fetchReceipts(true);
            } else {
                setErrorMessage(data.error || 'خطا در ثبت نهایی رسید');
            }
        } catch (err: any) {
            setErrorMessage(err.message || 'خطا در ثبت نهایی');
        } finally {
            setActionLoading(null);
        }
    };

    // Reject / Return
    const handleReject = async (receiptId: string) => {
        let reason = 'عودت جهت بررسی و اصلاح';
        try {
            const prompted = window.prompt('لطفاً دلیل عدم تایید یا عودت رسید را وارد نمایید:', reason);
            if (prompted === null) return;
            if (prompted.trim()) reason = prompted.trim();
        } catch {
            // Fallback if prompt is blocked in WebView
        }

        setErrorMessage(null);
        setSuccessMessage(null);
        setActionLoading(receiptId);
        try {
            const res = await apiFetch(`/api/sayan/cheque-receipts/${receiptId}/reject`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    rejectReason: reason,
                    rejectedBy: currentUser?.fullName || currentUser?.name || currentUser?.username || 'کاربر',
                    currentUser: {
                        id: currentUser?.id,
                        username: currentUser?.username,
                        name: currentUser?.fullName || currentUser?.name || currentUser?.username,
                        role: currentUser?.role,
                        roles: currentUser?.roles
                    }
                })
            });

            const data = await safeParseJson(res);
            if (data.success) {
                setSuccessMessage('رسید چک عودت داده شد.');
                setSelectedDetailReceipt(null);
                fetchReceipts(true);
            } else {
                setErrorMessage(data.error || 'خطا در عودت رسید');
            }
        } catch (err: any) {
            setErrorMessage(err.message || 'خطا در عودت');
        } finally {
            setActionLoading(null);
        }
    };

    // Full Draft / Receipt Delete
    const handleDeleteReceipt = async (receiptId: string) => {
        setErrorMessage(null);
        setSuccessMessage(null);
        setActionLoading(receiptId);
        try {
            const res = await apiFetch('/api/sayan/cheque-receipts/delete-draft', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    receiptId,
                    currentUser: {
                        id: currentUser?.id,
                        username: currentUser?.username,
                        name: currentUser?.fullName || currentUser?.name || currentUser?.username,
                        role: currentUser?.role,
                        roles: currentUser?.roles
                    }
                })
            });

            const data = await safeParseJson(res);
            if (data.success) {
                setSuccessMessage('رسید دریافت چک با موفقیت حذف گردید.');
                setSelectedDetailReceipt(null);
                await fetchReceipts(true);
                fetchMetaNumbers();
            } else {
                setErrorMessage(data.error || 'خطا در حذف رسید');
            }
        } catch (err: any) {
            setErrorMessage(err.message || 'خطا در برقراری ارتباط جهت حذف');
        } finally {
            setActionLoading(null);
        }
    };

    // Void / Cancel Cheque Receipt & Send to Archive (Preserves sequential receipt number)
    const handleCancelReceipt = async (receiptId: string, reason = '') => {
        setActionLoading(receiptId);
        setErrorMessage(null);
        setSuccessMessage(null);
        try {
            const res = await apiFetch(`/api/sayan/cheque-receipts/${receiptId}/cancel`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    receiptId,
                    reason,
                    currentUser: {
                        id: currentUser?.id,
                        username: currentUser?.username,
                        name: currentUser?.fullName || currentUser?.name || currentUser?.username,
                        role: currentUser?.role
                    }
                })
            });

            const data = await safeParseJson(res);
            if (data.success) {
                setSuccessMessage(data.message || 'رسید با موفقیت ابطال و به بایگانی منتقل شد.');
                setCancelModalReceipt(null);
                setSelectedDetailReceipt((prev: any) => (prev && prev.id === receiptId ? data.receipt : prev));
                await fetchReceipts(true);
                fetchMetaNumbers();
            } else {
                setErrorMessage(data.error || 'خطا در ابطال رسید');
            }
        } catch (err: any) {
            setErrorMessage(err.message || 'خطا در برقراری ارتباط جهت ابطال رسید');
        } finally {
            setActionLoading(null);
        }
    };

    // Fix invalid Sanad 1 receipts
    const [fixingSanadOne, setFixingSanadOne] = useState(false);
    const handleFixSanadOneReceipts = async () => {
        setErrorMessage(null);
        setSuccessMessage(null);
        setFixingSanadOne(true);
        try {
            const res = await apiFetch('/api/sayan/cheque-receipts/fix-invalid-sanad-one', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ fiscalYear, currentUser })
            });
            const data = await safeParseJson(res);
            if (data.success) {
                setSuccessMessage(data.message || `${data.count} رسید اصلاح و آماده ثبت مجدد در سایان گردید.`);
                fetchReceipts(true);
            } else {
                setErrorMessage(data.error || 'خطا در اصلاح اسناد سند ۱');
            }
        } catch (err: any) {
            setErrorMessage(err.message || 'خطا در ارتباط با سرور');
        } finally {
            setFixingSanadOne(false);
        }
    };

    // Re-register a single receipt into Sayan
    const handleReRegisterInSayan = async (receiptId: string) => {
        setErrorMessage(null);
        setSuccessMessage(null);
        setActionLoading(receiptId);
        try {
            const res = await apiFetch(`/api/sayan/cheque-receipts/${receiptId}/re-register`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ receiptId, currentUser })
            });
            const data = await safeParseJson(res);
            if (data.success) {
                setSuccessMessage(data.message || `رسید با موفقیت در سایان ثبت شد. شماره سند: ${toPersianDigits(data.docNo || '-')}، کد بایگانی: ${toPersianDigits(data.archiveCode || '-')}`);
                setSelectedDetailReceipt(null);
                fetchReceipts(true);
            } else {
                setErrorMessage(data.error || 'خطا در ثبت مجدد در سایان');
                fetchReceipts(true);
            }
        } catch (err: any) {
            setErrorMessage(err.message || 'خطا در ارتباط با سایان جهت ثبت مجدد');
            fetchReceipts(true);
        } finally {
            setActionLoading(null);
        }
    };

    // Audit & Idempotently Repair a registered or partial receipt in Sayan (completes missing cheques without duplicates)
    const [autoRepairingAll, setAutoRepairingAll] = useState(false);

    const handleAutoRepairAllPartials = async () => {
        setErrorMessage(null);
        setSuccessMessage(null);
        setAutoRepairingAll(true);
        try {
            const res = await apiFetch('/api/sayan/cheque-receipts/auto-repair-partials', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ maxPerRun: 20, currentUser })
            });
            const data = await safeParseJson(res);
            if (data.success) {
                setSuccessMessage(data.message || 'تکمیل خودکار رسیدهای ناقص در پس‌زمینه سرور آغاز شد.');
                fetchReceipts(true);
            } else {
                setErrorMessage(data.error || 'خطا در شروع تکمیل خودکار رسیدهای ناقص');
            }
        } catch (err: any) {
            setErrorMessage(err.message || 'خطا در ارتباط جهت تکمیل خودکار رسیدهای ناقص');
        } finally {
            setAutoRepairingAll(false);
        }
    };

    const handleVerifyAndRepairInSayan = async (receiptId: string) => {
        setErrorMessage(null);
        setSuccessMessage(null);
        setActionLoading(receiptId);
        try {
            const res = await apiFetch(`/api/sayan/cheque-receipts/${receiptId}/verify-and-repair`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ receiptId, currentUser })
            });
            const data = await safeParseJson(res);
            if (data.success) {
                setSuccessMessage(
                    data.message ||
                    (data.queued || data.inProgress
                        ? 'بررسی و تکمیل این رسید در پس‌زمینه سرور در حال انجام است و طی چند ثانیه به صورت خودکار نهایی می‌شود.'
                        : `بررسی و تکمیل چک‌های سایان با موفقیت انجام شد. سند: ${toPersianDigits(data.docNo || '-')}`)
                );
                if (data.record) {
                    setReceiptsList((prev) => prev.map((item) => (item.id === receiptId ? { ...item, ...data.record } : item)));
                    setSelectedDetailReceipt((prev: any) => (prev && prev.id === receiptId ? { ...prev, ...data.record } : prev));
                }
                fetchReceipts(true);
            } else {
                setErrorMessage(data.error || 'خطا در بررسی و تکمیل چک‌های سایان');
                fetchReceipts(true);
            }
        } catch (err: any) {
            setErrorMessage(err.message || 'خطا در ارتباط با سایان جهت بررسی و تکمیل چک‌ها');
            fetchReceipts(true);
        } finally {
            setActionLoading(null);
        }
    };

    // Safely inspect & recover a stuck PROCESSING_SAYAN receipt without creating duplicate Sayan entries
    const handleRecoverStuckReceipt = async (receiptId: string) => {
        setErrorMessage(null);
        setSuccessMessage(null);
        setActionLoading(receiptId);
        try {
            const res = await apiFetch(`/api/sayan/cheque-receipts/${receiptId}/recover-stuck`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ receiptId, currentUser })
            });
            const data = await safeParseJson(res);
            if (data.record) {
                setReceiptsList((prev) => prev.map((item) => (item.id === receiptId ? { ...item, ...data.record } : item)));
                setSelectedDetailReceipt((prev: any) => (prev && prev.id === receiptId ? { ...prev, ...data.record } : prev));
            }
            if (data.success) {
                setSuccessMessage(data.message || 'بررسی زنده و رفع گیر رسید با موفقیت انجام شد.');
                fetchReceipts(true);
            } else {
                setErrorMessage(data.error || 'خطا در رفع گیر و بررسی ثبت سایان (وضعیت به آماده ثبت بازگردانده شد).');
                fetchReceipts(true);
            }
        } catch (err: any) {
            setErrorMessage(err.message || 'خطا در برقراری ارتباط جهت رفع گیر رسید');
            fetchReceipts(true);
        } finally {
            setActionLoading(null);
        }
    };

    // Register / Retry a receipt directly in Dalkam Industrial ERP Accounting (PostgreSQL)
    const handleRegisterInDalkam = async (receiptId: string) => {
        setErrorMessage(null);
        setSuccessMessage(null);
        setActionLoading(receiptId);
        try {
            const res = await apiFetch(`/api/sayan/cheque-receipts/${receiptId}/register-dalkam`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ receiptId, currentUser })
            });
            const data = await safeParseJson(res);
            if (data.success) {
                setSuccessMessage(`رسید با موفقیت در حسابداری دلکام (${data.companyName || 'شرکت منتخب'}) ثبت گردید. شماره سند دلکام: #${toPersianDigits(data.voucherNo || '-')}`);
                if (data.record) {
                    setSelectedDetailReceipt((prev: any) => (prev && prev.id === receiptId ? data.record : prev));
                }
                fetchReceipts(true);
            } else {
                setErrorMessage(data.error || 'خطا در ثبت رسید در حسابداری دلکام');
            }
        } catch (err: any) {
            setErrorMessage(err.message || 'خطا در برقراری ارتباط جهت ثبت در دلکام');
        } finally {
            setActionLoading(null);
        }
    };

    // Filtered lists
    const pendingAccountingList = useMemo(() => {
        return receiptsList.filter(r => r.status === 'PENDING_ACCOUNTING');
    }, [receiptsList]);

    const pendingCeoList = useMemo(() => {
        return receiptsList.filter(r => r.status === 'PENDING_CEO');
    }, [receiptsList]);

    // Auto-poll to seamlessly reflect background Sayan registrations & autonomous partial auto-repairs
    useEffect(() => {
        const hasActiveBackgroundWork = receiptsList.some(r => {
            if (r.status === 'CANCELLED') return false;
            const recAny = r as any;
            if (recAny.sayanAutoRepairQueued === true) return true;
            const isDupBlocked = recAny.sayanDuplicateExcess && (recAny.sayanDuplicateDeleteBlocked || recAny.sayanDuplicateUnmatchedExtras);
            if (r.sayanSyncStatus === 'PARTIAL' && !isDupBlocked && recAny.sayanNextAutoRetryAt) return true;
            if (r.sayanSyncStatus === 'FAILED' || r.sayanSyncStatus === 'PARTIAL') return false;
            return r.status === 'PROCESSING_SAYAN' || r.sayanSyncStatus === 'QUEUED' || r.sayanSyncStatus === 'PROCESSING';
        });
        if (!hasActiveBackgroundWork) return;

        const interval = setInterval(() => {
            fetchReceipts(true);
        }, 4000);

        return () => clearInterval(interval);
    }, [receiptsList]);

    // Archive Helpers: Shamsi normalization, self-issuer resolution, simultaneous filtering & multi-parameter sorting
    const normalizeFilterShamsi = (val?: string | Date | null): string => {
        if (!val) return '';
        const shamsi = toShamsiStr(val);
        const ascii = normalizeToAsciiDigits(shamsi).trim();
        const match = ascii.match(/^(\d{4})[\/-](\d{1,2})[\/-](\d{1,2})/);
        if (match) {
            return `${match[1]}/${match[2].padStart(2, '0')}/${match[3].padStart(2, '0')}`;
        }
        return '';
    };

    const resolveChequeSelfIssuer = (_r: ChequeReceiptRecord, c: NonNullable<ChequeReceiptRecord['cheques']>[number]): boolean | null => {
        if (c.isCustomerSelfIssuer === true) return true;
        if (c.isCustomerSelfIssuer === false) return false;
        return null;
    };

    const isPartialSayan = (r: ChequeReceiptRecord): boolean => {
        if (r.status === 'CANCELLED') return false;
        return r.registrationTargetMode !== 'dalkam' && r.sayanSyncStatus === 'PARTIAL';
    };

    const isInvalidSanadOne = (r: ChequeReceiptRecord): boolean => {
        if (r.status === 'CANCELLED') return false;
        return r.registrationTargetMode !== 'dalkam' && (String(r.docNo) === '1' || String(r.archiveCode) === '1');
    };

    const isNeedsSayanReregister = (r: ChequeReceiptRecord): boolean => {
        return isInvalidSanadOne(r) || isPartialSayan(r);
    };

    const isProcessingSayan = (r: ChequeReceiptRecord): boolean => {
        if (r.status === 'CANCELLED') return false;
        if (r.sayanSyncStatus === 'FAILED' || r.sayanSyncStatus === 'PARTIAL') return false;
        return r.status === 'PROCESSING_SAYAN' || r.sayanSyncStatus === 'QUEUED' || r.sayanSyncStatus === 'PROCESSING';
    };

    const isRegisteredInSayan = (r: ChequeReceiptRecord): boolean => {
        if (r.status === 'CANCELLED') return false;
        return !isNeedsSayanReregister(r) && !isProcessingSayan(r) && (r.status === 'REGISTERED_IN_SAYAN' || r.source === 'SAYAN_DB');
    };

    const isRegisteredInDalkam = (r: ChequeReceiptRecord): boolean => {
        if (r.status === 'CANCELLED') return false;
        return r.status === 'REGISTERED_IN_DALKAM' || Boolean(r.dalkamRegistered);
    };

    const availableArchiveBanks = useMemo(() => {
        const set = new Set<string>(COMMON_IRANIAN_BANKS);
        receiptsList.forEach(r => {
            (r.cheques || []).forEach(c => {
                if (c.bankName && c.bankName.trim()) set.add(c.bankName.trim());
            });
        });
        return Array.from(set);
    }, [receiptsList]);

    const archivePersonSuggestions = useMemo(() => {
        const set = new Set<string>();
        receiptsList.forEach(r => {
            if (r.personName?.trim()) set.add(r.personName.trim());
        });
        return Array.from(set).slice(0, 120);
    }, [receiptsList]);

    const archiveInNameOfSuggestions = useMemo(() => {
        const set = new Set<string>();
        receiptsList.forEach(r => {
            (r.cheques || []).forEach(c => {
                if (c.inNameOf?.trim()) set.add(c.inNameOf.trim());
            });
        });
        return Array.from(set).slice(0, 120);
    }, [receiptsList]);

    const archiveRegisteredPersonSuggestions = useMemo(() => {
        const set = new Set<string>();
        receiptsList.forEach(r => {
            (r.cheques || []).forEach(c => {
                if (c.registeredPersonName?.trim()) set.add(c.registeredPersonName.trim());
            });
        });
        return Array.from(set).slice(0, 120);
    }, [receiptsList]);

    const activeFilterCount = useMemo(() => {
        let count = 0;
        if (searchTerm.trim()) count++;
        if (statusFilter !== 'ALL') count++;
        if (sayanRegFilter !== 'ALL') count++;
        if (companyFilter !== 'ALL') count++;
        if (sayadiRegTypeFilter !== 'ALL') count++;
        if (registeredPersonFilter.trim()) count++;
        if (issuerRelationFilter !== 'ALL') count++;
        if (delivererFilter.trim()) count++;
        if (inNameOfFilter.trim()) count++;
        if (bankFilter !== 'ALL') count++;
        if (cashboxFilter !== 'ALL') count++;
        if (dueDateFrom.trim()) count++;
        if (dueDateTo.trim()) count++;
        if (docDateFrom.trim()) count++;
        if (docDateTo.trim()) count++;
        if (minAmountFilter.trim()) count++;
        if (maxAmountFilter.trim()) count++;
        if (sayadFilter !== 'ALL') count++;
        if (attachmentFilter !== 'ALL') count++;
        if (sourceFilter !== 'ALL') count++;
        return count;
    }, [
        searchTerm, statusFilter, sayanRegFilter, companyFilter, sayadiRegTypeFilter, registeredPersonFilter,
        issuerRelationFilter, delivererFilter, inNameOfFilter, bankFilter, cashboxFilter,
        dueDateFrom, dueDateTo, docDateFrom, docDateTo, minAmountFilter, maxAmountFilter,
        sayadFilter, attachmentFilter, sourceFilter
    ]);

    const resetArchiveFilters = () => {
        setSearchTerm('');
        setStatusFilter('ALL');
        setSayanRegFilter('ALL');
        setCompanyFilter('ALL');
        setSayadiRegTypeFilter('ALL');
        setRegisteredPersonFilter('');
        setIssuerRelationFilter('ALL');
        setDelivererFilter('');
        setInNameOfFilter('');
        setBankFilter('ALL');
        setCashboxFilter('ALL');
        setDueDateFrom('');
        setDueDateTo('');
        setDocDateFrom('');
        setDocDateTo('');
        setMinAmountFilter('');
        setMaxAmountFilter('');
        setSayadFilter('ALL');
        setAttachmentFilter('ALL');
        setSourceFilter('ALL');
    };

    const archiveList = useMemo(() => {
        const qNorm = normalizeSearchText(searchTerm);
        const qAscii = normalizeToAsciiDigits(searchTerm).trim().toLowerCase();
        const delivNorm = normalizeSearchText(delivererFilter);
        const delivAscii = normalizeToAsciiDigits(delivererFilter).trim().toLowerCase();
        const inNameNorm = normalizeSearchText(inNameOfFilter);
        const regPersonNorm = normalizeSearchText(registeredPersonFilter);
        const normDueFrom = normalizeFilterShamsi(dueDateFrom);
        const normDueTo = normalizeFilterShamsi(dueDateTo);
        const normDocFrom = normalizeFilterShamsi(docDateFrom);
        const normDocTo = normalizeFilterShamsi(docDateTo);
        const minAmt = minAmountFilter.trim() ? Number(normalizeToAsciiDigits(minAmountFilter).replace(/[^\d]/g, '')) : null;
        const maxAmt = maxAmountFilter.trim() ? Number(normalizeToAsciiDigits(maxAmountFilter).replace(/[^\d]/g, '')) : null;

        const filtered = receiptsList.filter(r => {
            const cheques = Array.isArray(r.cheques) ? r.cheques : [];

            // 1. Global multi-field search
            if (qAscii || qNorm) {
                const matchHeader =
                    normalizeSearchText(r.personName || '').includes(qNorm) ||
                    normalizeSearchText(r.companyName || r.dalkamCompanyName || '').includes(qNorm) ||
                    String(r.personCode || '').toLowerCase().includes(qAscii) ||
                    normalizeToAsciiDigits(String(r.receiptNo || '')).toLowerCase().includes(qAscii) ||
                    normalizeToAsciiDigits(String(r.poshtNomreh || '')).toLowerCase().includes(qAscii) ||
                    normalizeToAsciiDigits(String(r.docNo || '')).toLowerCase().includes(qAscii) ||
                    normalizeToAsciiDigits(String(r.dalkamVoucherNo || r.erpVoucherNo || '')).toLowerCase().includes(qAscii) ||
                    normalizeToAsciiDigits(String(r.archiveCode || '')).toLowerCase().includes(qAscii) ||
                    normalizeSearchText(r.description || '').includes(qNorm) ||
                    normalizeSearchText(r.createdByName || '').includes(qNorm);

                const matchCheques = cheques.some(c =>
                    normalizeToAsciiDigits(String(c.chequeNumber || '')).toLowerCase().includes(qAscii) ||
                    normalizeToAsciiDigits(String(c.sayadId || '')).toLowerCase().includes(qAscii) ||
                    normalizeSearchText(c.bankName || '').includes(qNorm) ||
                    normalizeSearchText(c.inNameOf || '').includes(qNorm) ||
                    normalizeSearchText(c.registeredPersonName || '').includes(qNorm) ||
                    normalizeSearchText(c.description || '').includes(qNorm)
                );

                if (!matchHeader && !matchCheques) return false;
            }

            // 2. Process status filter
            if (statusFilter !== 'ALL') {
                if (statusFilter === 'REGISTERED_IN_SAYAN') {
                    if (r.status !== 'REGISTERED_IN_SAYAN' && r.status !== 'PROCESSING_SAYAN') return false;
                } else if (statusFilter === 'REGISTERED_IN_DALKAM') {
                    if (!isRegisteredInDalkam(r)) return false;
                } else if (r.status !== statusFilter) {
                    return false;
                }
            }

            // 3. Sayan / Dalkam registration status filter
            if (sayanRegFilter !== 'ALL') {
                if (sayanRegFilter === 'REGISTERED' && !isRegisteredInSayan(r)) return false;
                if (sayanRegFilter === 'DALKAM_REGISTERED' && !isRegisteredInDalkam(r)) return false;
                if (sayanRegFilter === 'UNREGISTERED' && (r.status === 'CANCELLED' || isRegisteredInSayan(r) || isRegisteredInDalkam(r) || isProcessingSayan(r))) return false;
                if (sayanRegFilter === 'PROCESSING' && !isProcessingSayan(r)) return false;
                if (sayanRegFilter === 'NEEDS_REREGISTER' && !isNeedsSayanReregister(r)) return false;
            }

            // 3b. Company filter
            if (companyFilter !== 'ALL') {
                const rCompId = String(r.dalkamCompanyId || r.companyId || '').trim();
                const rCompName = String(r.dalkamCompanyName || r.companyName || '').trim();
                const targetComp = companiesList.find(c => c.id === companyFilter);
                if (rCompId !== companyFilter && (!targetComp || rCompName !== targetComp.name)) return false;
            }

            // 4. Sayadi registration type filter (به نام شرکت / شخص / ثبت نشده / نامشخص)
            if (sayadiRegTypeFilter !== 'ALL') {
                const matchType = cheques.some(c => {
                    const rt = c.registrationType || '';
                    if (sayadiRegTypeFilter === 'unspecified') return !rt;
                    return rt === sayadiRegTypeFilter;
                });
                if (!matchType) return false;
            }

            // 5. Registered person name (نام شخص ثبت‌شده در صیاد)
            if (regPersonNorm) {
                const matchRegPerson = cheques.some(c =>
                    normalizeSearchText(c.registeredPersonName || '').includes(regPersonNorm)
                );
                if (!matchRegPerson) return false;
            }

            // 6. Customer self-issuer vs third party (صاحب چک با تحویل‌دهنده یکی است؟)
            if (issuerRelationFilter !== 'ALL') {
                const matchIssuer = cheques.some(c => {
                    const rel = resolveChequeSelfIssuer(r, c);
                    if (issuerRelationFilter === 'SELF') return rel === true;
                    if (issuerRelationFilter === 'THIRD_PARTY') return rel === false;
                    if (issuerRelationFilter === 'UNSPECIFIED') return rel === null;
                    return false;
                });
                if (!matchIssuer) return false;
            }

            // 7. Deliverer / Person name or code (نام تحویل‌دهنده چک / طرف حساب)
            if (delivNorm || delivAscii) {
                const matchDeliverer =
                    normalizeSearchText(r.personName || '').includes(delivNorm) ||
                    String(r.personCode || '').toLowerCase().includes(delivAscii);
                if (!matchDeliverer) return false;
            }

            // 8. In Name Of (صاحب چک / در وجه / صادرکننده)
            if (inNameNorm) {
                const matchInName = cheques.some(c =>
                    normalizeSearchText(c.inNameOf || '').includes(inNameNorm)
                );
                if (!matchInName) return false;
            }

            // 9. Bank filter
            if (bankFilter !== 'ALL') {
                const normTargetBank = normalizeSearchText(bankFilter);
                const matchBank = cheques.some(c => normalizeSearchText(c.bankName || '') === normTargetBank || normalizeSearchText(c.bankName || '').includes(normTargetBank));
                if (!matchBank) return false;
            }

            // 10. Cashbox filter
            if (cashboxFilter !== 'ALL') {
                if (String(r.cashboxCode || '').trim() !== cashboxFilter) return false;
            }

            // 11. Cheque Due Date range (Shamsi)
            if (normDueFrom || normDueTo) {
                const matchDue = cheques.some(c => {
                    const cShamsi = normalizeFilterShamsi(c.dueDate);
                    if (!cShamsi) return false;
                    if (normDueFrom && cShamsi < normDueFrom) return false;
                    if (normDueTo && cShamsi > normDueTo) return false;
                    return true;
                });
                if (!matchDue) return false;
            }

            // 12. Receipt Doc Date range (Shamsi)
            if (normDocFrom || normDocTo) {
                const rShamsi = normalizeFilterShamsi(r.docDateShamsi || r.docDate || r.createdAt);
                if (!rShamsi) return false;
                if (normDocFrom && rShamsi < normDocFrom) return false;
                if (normDocTo && rShamsi > normDocTo) return false;
            }

            // 13. Amount range (Rial)
            const totalAmt = Number(r.totalAmount || 0);
            if (minAmt !== null && !isNaN(minAmt) && totalAmt < minAmt) return false;
            if (maxAmt !== null && !isNaN(maxAmt) && totalAmt > maxAmt) return false;

            // 14. Sayad ID presence filter
            if (sayadFilter !== 'ALL') {
                const hasSayad = cheques.some(c => Boolean(c.sayadId && String(c.sayadId).trim().length > 0));
                if (sayadFilter === 'HAS_SAYAD' && !hasSayad) return false;
                if (sayadFilter === 'NO_SAYAD' && hasSayad) return false;
            }

            // 15. Attachments filter
            if (attachmentFilter !== 'ALL') {
                const hasAtt = Array.isArray(r.attachments) && r.attachments.length > 0;
                if (attachmentFilter === 'HAS_ATTACHMENT' && !hasAtt) return false;
                if (attachmentFilter === 'NO_ATTACHMENT' && hasAtt) return false;
            }

            // 16. Source filter (APP_DRAFT vs SAYAN_DB)
            if (sourceFilter !== 'ALL') {
                if (r.source !== sourceFilter) return false;
            }

            return true;
        });

        // Multi-parameter sorting
        const regOrder: Record<string, number> = { company: 1, person: 2, unregistered: 3 };
        const sayanStatusOrder = (rec: ChequeReceiptRecord): number => {
            if (rec.status === 'CANCELLED') return -1;
            if (isRegisteredInSayan(rec) || isRegisteredInDalkam(rec)) return 4;
            if (isProcessingSayan(rec)) return 3;
            if (isNeedsSayanReregister(rec)) return 2;
            if (rec.status === 'PENDING_CEO') return 1;
            return 0;
        };

        const getNearestDue = (rec: ChequeReceiptRecord): string => {
            const dates = (rec.cheques || []).map(c => normalizeFilterShamsi(c.dueDate)).filter(Boolean).sort();
            return dates[0] || '';
        };
        const getFarthestDue = (rec: ChequeReceiptRecord): string => {
            const dates = (rec.cheques || []).map(c => normalizeFilterShamsi(c.dueDate)).filter(Boolean).sort();
            return dates[dates.length - 1] || '';
        };
        const getNumSeq = (val: any, fallback = 0): number => {
            const clean = normalizeToAsciiDigits(String(val || '')).replace(/[^\d]/g, '');
            return clean ? parseInt(clean, 10) : fallback;
        };

        const dirMult = sortDir === 'asc' ? 1 : -1;

        return [...filtered].sort((a, b) => {
            let cmp = 0;
            switch (sortBy) {
                case 'receiptNo': {
                    const aVal = getNumSeq(a.receiptNo || a.docNo || a.archiveCode);
                    const bVal = getNumSeq(b.receiptNo || b.docNo || b.archiveCode);
                    cmp = aVal - bVal;
                    break;
                }
                case 'poshtNomreh': {
                    cmp = getNumSeq(a.poshtNomreh) - getNumSeq(b.poshtNomreh);
                    break;
                }
                case 'docDate': {
                    const aDate = normalizeFilterShamsi(a.docDateShamsi || a.docDate || a.createdAt);
                    const bDate = normalizeFilterShamsi(b.docDateShamsi || b.docDate || b.createdAt);
                    cmp = aDate.localeCompare(bDate);
                    break;
                }
                case 'nearestDueDate': {
                    const aDue = getNearestDue(a) || '9999/99/99';
                    const bDue = getNearestDue(b) || '9999/99/99';
                    cmp = aDue.localeCompare(bDue);
                    break;
                }
                case 'farthestDueDate': {
                    const aDue = getFarthestDue(a) || '0000/00/00';
                    const bDue = getFarthestDue(b) || '0000/00/00';
                    cmp = aDue.localeCompare(bDue);
                    break;
                }
                case 'totalAmount': {
                    cmp = Number(a.totalAmount || 0) - Number(b.totalAmount || 0);
                    break;
                }
                case 'chequeCount': {
                    cmp = (a.cheques?.length || 0) - (b.cheques?.length || 0);
                    break;
                }
                case 'personName': {
                    cmp = String(a.personName || '').localeCompare(String(b.personName || ''), 'fa');
                    break;
                }
                case 'inNameOf': {
                    const aIn = a.cheques?.[0]?.inNameOf || a.personName || '';
                    const bIn = b.cheques?.[0]?.inNameOf || b.personName || '';
                    cmp = String(aIn).localeCompare(String(bIn), 'fa');
                    break;
                }
                case 'bankName': {
                    const aBank = a.cheques?.[0]?.bankName || '';
                    const bBank = b.cheques?.[0]?.bankName || '';
                    cmp = String(aBank).localeCompare(String(bBank), 'fa');
                    break;
                }
                case 'sayadiRegType': {
                    const aReg = regOrder[a.cheques?.[0]?.registrationType || ''] || 99;
                    const bReg = regOrder[b.cheques?.[0]?.registrationType || ''] || 99;
                    cmp = aReg - bReg;
                    break;
                }
                case 'issuerRelation': {
                    const aRel = a.cheques?.[0] ? (resolveChequeSelfIssuer(a, a.cheques[0]) === true ? 1 : resolveChequeSelfIssuer(a, a.cheques[0]) === false ? 2 : 3) : 3;
                    const bRel = b.cheques?.[0] ? (resolveChequeSelfIssuer(b, b.cheques[0]) === true ? 1 : resolveChequeSelfIssuer(b, b.cheques[0]) === false ? 2 : 3) : 3;
                    cmp = aRel - bRel;
                    break;
                }
                case 'sayanStatus': {
                    cmp = sayanStatusOrder(a) - sayanStatusOrder(b);
                    break;
                }
            }
            if (cmp !== 0) return cmp * dirMult;
            // Secondary tie-breaker: receiptNo desc
            return (getNumSeq(b.receiptNo || b.docNo) - getNumSeq(a.receiptNo || a.docNo));
        });
    }, [
        receiptsList, searchTerm, statusFilter, sayanRegFilter, companyFilter, companiesList, sayadiRegTypeFilter,
        registeredPersonFilter, issuerRelationFilter, delivererFilter, inNameOfFilter,
        bankFilter, cashboxFilter, dueDateFrom, dueDateTo, docDateFrom, docDateTo,
        minAmountFilter, maxAmountFilter, sayadFilter, attachmentFilter, sourceFilter,
        sortBy, sortDir
    ]);

    const archiveStats = useMemo(() => {
        let totalCheques = 0;
        let totalAmount = 0;
        let registeredCount = 0;
        let unregisteredCount = 0;
        let cancelledCount = 0;
        archiveList.forEach(r => {
            totalCheques += r.cheques?.length || (r.status === 'CANCELLED' ? 0 : 1);
            totalAmount += Number(r.totalAmount || 0);
            if (r.status === 'CANCELLED') cancelledCount++;
            else if (isRegisteredInSayan(r) || isRegisteredInDalkam(r)) registeredCount++;
            else unregisteredCount++;
        });
        return {
            receiptsCount: archiveList.length,
            totalCheques,
            totalAmount,
            registeredCount,
            unregisteredCount,
            cancelledCount
        };
    }, [archiveList]);

    const activeFilterSummaryList = useMemo(() => {
        const list: string[] = [];
        if (searchTerm.trim()) list.push(`جستجو: «${searchTerm.trim()}»`);
        if (sayanRegFilter !== 'ALL') {
            const map: Record<string, string> = {
                REGISTERED: 'ثبت شده در سایان',
                DALKAM_REGISTERED: 'ثبت شده در دلکام',
                UNREGISTERED: 'ثبت نشده',
                PROCESSING: 'در حال ثبت پس‌زمینه',
                NEEDS_REREGISTER: 'سند ۱ (نیازمند ثبت مجدد)',
            };
            list.push(`وضعیت ثبت: ${map[sayanRegFilter] || sayanRegFilter}`);
        }
        if (companyFilter !== 'ALL') {
            const compObj = companiesList.find(c => c.id === companyFilter);
            list.push(`شرکت: ${compObj ? compObj.name : companyFilter}`);
        }
        if (statusFilter !== 'ALL') {
            const map: Record<string, string> = {
                PENDING_ACCOUNTING: 'منتظر تایید حسابداری',
                PENDING_CEO: workflowConfig.requireCeoApproval ? 'منتظر تایید مدیرعامل' : 'آماده ثبت نهایی',
                REGISTERED_IN_SAYAN: 'نهایی / ثبت‌شده در سایان',
                REGISTERED_IN_DALKAM: 'نهایی / ثبت‌شده در دلکام',
                REJECTED: 'عودت / رد شده',
                CANCELLED: 'ابطال شده (بایگانی)',
            };
            list.push(`مرحله کارتابل: ${map[statusFilter] || statusFilter}`);
        }
        if (sayadiRegTypeFilter !== 'ALL') {
            const map: Record<string, string> = {
                company: 'ثبت به نام شرکت',
                person: 'ثبت به نام شخص',
                unregistered: 'ثبت نشده در صیاد',
                unspecified: 'تعیین نشده (سوابق قبلی)',
            };
            list.push(`وضعیت صیادی: ${map[sayadiRegTypeFilter] || sayadiRegTypeFilter}`);
        }
        if (registeredPersonFilter.trim()) list.push(`شخص ثبت‌شده در صیاد: ${registeredPersonFilter.trim()}`);
        if (issuerRelationFilter !== 'ALL') {
            const map: Record<string, string> = {
                SELF: 'خود مشتری',
                THIRD_PARTY: 'چک شخص ثالث',
                UNSPECIFIED: 'نسبت تعیین نشده (سوابق قبلی)',
            };
            list.push(`نسبت صادرکننده: ${map[issuerRelationFilter] || issuerRelationFilter}`);
        }
        if (delivererFilter.trim()) list.push(`تحویل‌دهنده: ${delivererFilter.trim()}`);
        if (inNameOfFilter.trim()) list.push(`صاحب چک: ${inNameOfFilter.trim()}`);
        if (bankFilter !== 'ALL') list.push(`بانک: ${bankFilter}`);
        if (cashboxFilter !== 'ALL') {
            const box = cashboxesList.find(b => b.code === cashboxFilter);
            list.push(`صندوق: ${box ? box.title : cashboxFilter}`);
        }
        if (dueDateFrom.trim() || dueDateTo.trim()) {
            list.push(`سررسید چک: ${dueDateFrom.trim() || 'ابتدا'} تا ${dueDateTo.trim() || 'انتها'}`);
        }
        if (docDateFrom.trim() || docDateTo.trim()) {
            list.push(`تاریخ ثبت رسید: ${docDateFrom.trim() || 'ابتدا'} تا ${docDateTo.trim() || 'انتها'}`);
        }
        if (minAmountFilter.trim() || maxAmountFilter.trim()) {
            const minFmt = minAmountFilter.trim() ? Number(normalizeToAsciiDigits(minAmountFilter).replace(/[^\d]/g, '')).toLocaleString('fa-IR') : '۰';
            const maxFmt = maxAmountFilter.trim() ? Number(normalizeToAsciiDigits(maxAmountFilter).replace(/[^\d]/g, '')).toLocaleString('fa-IR') : 'نامحدود';
            list.push(`مبلغ: از ${toPersianDigits(minFmt)} تا ${toPersianDigits(maxFmt)} ریال`);
        }
        if (sayadFilter !== 'ALL') list.push(sayadFilter === 'HAS_SAYAD' ? 'دارای شناسه صیاد' : 'بدون شناسه صیاد');
        if (attachmentFilter !== 'ALL') list.push(attachmentFilter === 'HAS_ATTACHMENT' ? 'دارای پیوست' : 'بدون پیوست');
        if (sourceFilter !== 'ALL') list.push(`منبع: ${sourceFilter === 'APP_DRAFT' ? 'ثبت سامانه' : 'سایان ERP'}`);
        return list;
    }, [
        searchTerm, sayanRegFilter, companyFilter, companiesList, statusFilter, workflowConfig.requireCeoApproval,
        sayadiRegTypeFilter, registeredPersonFilter, issuerRelationFilter, delivererFilter,
        inNameOfFilter, bankFilter, cashboxFilter, cashboxesList, dueDateFrom, dueDateTo,
        docDateFrom, docDateTo, minAmountFilter, maxAmountFilter, sayadFilter,
        attachmentFilter, sourceFilter
    ]);

    const buildCartableReportPayload = (scope: 'ARCHIVE' | 'CARTABLE') => {
        const sortLabelMap: Record<string, string> = {
            receiptNo: 'شماره رسید',
            poshtNomreh: 'شماره پشت‌نمره',
            docDate: 'تاریخ ثبت رسید',
            nearestDueDate: 'نزدیک‌ترین سررسید چک',
            farthestDueDate: 'دورترین سررسید چک',
            totalAmount: 'مبلغ کل رسید',
            chequeCount: 'تعداد برگ چک',
            personName: 'نام تحویل‌دهنده',
            inNameOf: 'صاحب چک (در وجه)',
            bankName: 'بانک صادرکننده',
            sayadiRegType: 'وضعیت ثبت صیادی',
            issuerRelation: 'نسبت صادرکننده (خود/ثالث)',
            sayanStatus: 'وضعیت ثبت سایان',
        };
        const cashboxMap: Record<string, string> = {};
        cashboxesList.forEach(b => {
            if (b.code) cashboxMap[String(b.code).trim()] = b.title;
        });

        if (scope === 'CARTABLE') {
            const cartableReceipts = [...pendingAccountingList, ...pendingCeoList];
            return {
                reportTitle: 'گزارش مدیریتی کارتابل جاری رسیدهای چک',
                reportSubtitle: 'شامل اسناد منتظر بررسی کارشناسی حسابداری و تایید نهایی مدیرعامل جهت ثبت در سایان',
                receipts: cartableReceipts,
                totalReceiptsInSystem: receiptsList.length,
                activeFilters: [
                    `مرحله ۱ (منتظر حسابداری): ${toPersianDigits(pendingAccountingList.length)} رسید`,
                    `مرحله ۲ (${workflowConfig.requireCeoApproval ? 'منتظر مدیرعامل' : 'آماده ثبت سایان'}): ${toPersianDigits(pendingCeoList.length)} رسید`,
                ],
                sortLabel: 'اولویت کارتابل (حسابداری و مدیریت)',
                sortDirLabel: 'جاری',
                fiscalYear,
                generatedByName: currentUser?.fullName || currentUser?.name || '',
                cashboxTitleMap: cashboxMap,
                requireCeoApproval: workflowConfig.requireCeoApproval,
                companyName: 'شرکت لپان بافت',
            };
        }

        return {
            reportTitle: 'گزارش مدیریتی بایگانی و سوابق رسیدهای چک',
            reportSubtitle: 'گزارش جامع و منطبق بر فیلترها و مرتب‌سازی انتخابی کاربر در کارتابل و بایگانی چک',
            receipts: archiveList,
            totalReceiptsInSystem: receiptsList.length,
            activeFilters: activeFilterSummaryList,
            sortLabel: sortLabelMap[sortBy] || 'شماره رسید',
            sortDirLabel: sortDir === 'asc' ? 'صعودی' : 'نزولی',
            fiscalYear,
            generatedByName: currentUser?.fullName || currentUser?.name || '',
            cashboxTitleMap: cashboxMap,
            requireCeoApproval: workflowConfig.requireCeoApproval,
            companyName: 'شرکت لپان بافت',
        };
    };

    const handlePrintCartableReport = async (scope: 'ARCHIVE' | 'CARTABLE') => {
        const payload = buildCartableReportPayload(scope);
        if (!payload.receipts || payload.receipts.length === 0) {
            setErrorMessage('هیچ رسید چکی برای چاپ در حالت فعلی وجود ندارد.');
            return;
        }
        setPrintingCartableReport(true);
        setErrorMessage(null);
        try {
            await printChequeCartableReport(payload);
        } catch (err: any) {
            setErrorMessage(err?.message || 'خطا در آماده‌سازی چاپ گزارش مدیریتی');
        } finally {
            setPrintingCartableReport(false);
        }
    };

    const handleDownloadCartablePdf = async (scope: 'ARCHIVE' | 'CARTABLE') => {
        const payload = buildCartableReportPayload(scope);
        if (!payload.receipts || payload.receipts.length === 0) {
            setErrorMessage('هیچ رسید چکی برای خروجی PDF در حالت فعلی وجود ندارد.');
            return;
        }
        setExportingCartablePdf(true);
        setErrorMessage(null);
        try {
            const ok = await downloadChequeCartablePdfReport(payload);
            if (ok) {
                setSuccessMessage(`فایل PDF گزارش مدیریتی (${toPersianDigits(payload.receipts.length)} رسید) با موفقیت آماده و دریافت شد.`);
                setTimeout(() => setSuccessMessage(null), 4000);
            }
        } catch (err: any) {
            setErrorMessage(err?.message || 'خطا در تولید فایل PDF گزارش مدیریتی');
        } finally {
            setExportingCartablePdf(false);
        }
    };

    return (
        <div className="space-y-6">
            {/* Header Notifications */}
            <AnimatePresence>
                {successMessage && (
                    <motion.div
                        initial={{ opacity: 0, y: -10 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -10 }}
                        className="p-4 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 text-xs font-bold flex items-center justify-between shadow-xs"
                    >
                        <div className="flex items-center gap-2">
                            <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                            <span>{successMessage}</span>
                        </div>
                        <button type="button" onClick={() => setSuccessMessage(null)} className="p-1 hover:bg-emerald-100 rounded-lg">
                            <X className="w-4 h-4" />
                        </button>
                    </motion.div>
                )}
                {errorMessage && (
                    <motion.div
                        initial={{ opacity: 0, y: -10 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -10 }}
                        className="p-4 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-300 text-xs font-bold flex items-center justify-between shadow-xs"
                    >
                        <div className="flex items-center gap-2">
                            <AlertCircle className="w-5 h-5 text-rose-600 shrink-0" />
                            <span>{errorMessage}</span>
                        </div>
                        <button type="button" onClick={() => setErrorMessage(null)} className="p-1 hover:bg-rose-100 rounded-lg">
                            <X className="w-4 h-4" />
                        </button>
                    </motion.div>
                )}
            </AnimatePresence>

            {/* 5-Step Amanj Redesign: Calm Mint Header + Primary Task Card + 3 Compact KPIs */}
            {(() => {
                const totalCartablePending = pendingAccountingList.length + pendingCeoList.length;
                const totalRegistered = archiveStats.registeredCount;
                const totalValid = totalCartablePending + totalRegistered;
                const progressPct = totalValid > 0 ? Math.round((totalRegistered / totalValid) * 100) : 100;

                return (
                    <div className="rounded-2xl border border-zinc-200/90 dark:border-zinc-800 bg-[#f8faf9] dark:bg-zinc-900/90 overflow-hidden shadow-none">
                        {/* 1/5: Calm Mint Header Bar */}
                        <div className="bg-[#e6f4ea] dark:bg-emerald-950/35 border-b border-emerald-200/70 dark:border-emerald-900/50 px-4 sm:px-5 py-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                            <div className="flex items-center gap-2.5">
                                <CreditCard className="w-5 h-5 text-[#166534] dark:text-emerald-400 shrink-0" />
                                <div>
                                    <h2 className="text-sm sm:text-base font-black text-zinc-900 dark:text-zinc-100">
                                        ثبت و کارتابل رسید دریافت چک (خزانه‌داری سایان)
                                    </h2>
                                    <p className="text-[11px] text-zinc-600 dark:text-zinc-400 mt-0.5">
                                        {totalCartablePending > 0
                                            ? `${toPersianDigits(totalCartablePending)} رسید چک در کارتابل تایید باقی مانده است`
                                            : 'تمام رسیدهای دریافت چک تایید و تعیین‌تکلیف شده‌اند'}
                                    </p>
                                </div>
                            </div>

                            {/* Sub-tab Switcher & Actions */}
                            <div className="flex flex-wrap items-center gap-2 w-full lg:w-auto">
                                <div className="flex items-center gap-1 p-1 bg-white/85 dark:bg-zinc-900/90 rounded-xl border border-emerald-300/60 dark:border-emerald-800/70 text-xs font-bold w-full sm:w-auto overflow-x-auto">
                                    {canRegisterReceipt && (
                                        <button
                                            type="button"
                                            onClick={() => setActiveSubTab('NEW_RECEIPT')}
                                            className={`px-3 py-1.5 rounded-lg transition-all flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                                                activeSubTab === 'NEW_RECEIPT'
                                                    ? 'bg-[#166534] text-white'
                                                    : 'text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800'
                                            }`}
                                        >
                                            <Plus className="w-3.5 h-3.5" />
                                            <span>ثبت رسید جدید</span>
                                        </button>
                                    )}

                                    <button
                                        type="button"
                                        onClick={() => setActiveSubTab('CARTABLE')}
                                        className={`px-3 py-1.5 rounded-lg transition-all flex items-center gap-1.5 whitespace-nowrap relative cursor-pointer ${
                                            activeSubTab === 'CARTABLE'
                                                ? 'bg-[#166534] text-white'
                                                : 'text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800'
                                        }`}
                                    >
                                        <CheckSquare className="w-3.5 h-3.5" />
                                        <span>کارتابل تایید چک‌ها</span>
                                        {totalCartablePending > 0 && (
                                            <span className={`px-1.5 py-0.5 rounded-full font-mono text-[10px] font-black ${
                                                activeSubTab === 'CARTABLE'
                                                    ? 'bg-white text-[#166534]'
                                                    : 'bg-[#166534] text-white'
                                            }`}>
                                                {toPersianDigits(totalCartablePending)}
                                            </span>
                                        )}
                                    </button>

                                    <button
                                        type="button"
                                        onClick={() => setActiveSubTab('CALENDAR')}
                                        className={`px-3 py-1.5 rounded-lg transition-all flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                                            activeSubTab === 'CALENDAR'
                                                ? 'bg-[#166534] text-white'
                                                : 'text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800'
                                        }`}
                                    >
                                        <CalendarDays className="w-3.5 h-3.5" />
                                        <span>تقویم سررسید</span>
                                    </button>

                                    <button
                                        type="button"
                                        onClick={() => setActiveSubTab('ARCHIVE')}
                                        className={`px-3 py-1.5 rounded-lg transition-all flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                                            activeSubTab === 'ARCHIVE'
                                                ? 'bg-[#166534] text-white'
                                                : 'text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800'
                                        }`}
                                    >
                                        <FileCheck className="w-3.5 h-3.5" />
                                        <span>بایگانی اسناد ({toPersianDigits(receiptsList.length)})</span>
                                    </button>
                                </div>

                                {canConfigureWorkflow && (
                                    <button
                                        type="button"
                                        onClick={() => setIsWorkflowModalOpen(true)}
                                        className="px-2.5 py-1.5 rounded-lg bg-white/85 hover:bg-white dark:bg-zinc-900 dark:hover:bg-zinc-800 text-zinc-700 dark:text-zinc-200 border border-emerald-300/60 dark:border-emerald-800 transition-colors flex items-center gap-1.5 text-xs font-bold shrink-0 cursor-pointer"
                                        title="تنظیمات مراحل تایید و اختیارات ثبت در سایان"
                                    >
                                        <Settings2 className="w-3.5 h-3.5 text-zinc-500" />
                                        <span className="hidden md:inline">تنظیمات تایید</span>
                                    </button>
                                )}

                                <button
                                    type="button"
                                    onClick={handleFixSanadOneReceipts}
                                    disabled={fixingSanadOne}
                                    className="px-2.5 py-1.5 rounded-lg bg-white/85 hover:bg-white dark:bg-zinc-900 dark:hover:bg-zinc-800 text-zinc-700 dark:text-zinc-200 border border-emerald-300/60 dark:border-emerald-800 transition-colors flex items-center gap-1.5 text-xs font-bold shrink-0 cursor-pointer"
                                    title="بررسی اسنادی که با سند ۱ ثبت شده‌اند و بازنشانی آن‌ها جهت ثبت مجدد با سند واقعی"
                                >
                                    {fixingSanadOne ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5 text-zinc-500" />}
                                    <span>اصلاح سند ۱</span>
                                </button>
                            </div>
                        </div>

                        {/* 3/5 & 5/5: Full-Width Primary Task Card + 3 Compact Flat KPI Cards */}
                        <div className="p-3 sm:p-4 space-y-2.5">
                            <div className="bg-white dark:bg-zinc-900 rounded-xl border border-zinc-200/90 dark:border-zinc-800 p-3.5 sm:p-4 shadow-none">
                                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                                    <div>
                                        <span className="text-[11px] font-bold text-zinc-500 dark:text-zinc-400 block mb-0.5">
                                            وضعیت کارتابل خزانه‌داری چک
                                        </span>
                                        <h3 className="text-sm sm:text-lg font-black text-zinc-900 dark:text-zinc-100">
                                            {totalCartablePending > 0
                                                ? `${toPersianDigits(totalCartablePending)} رسید دریافت چک منتظر بررسی و تایید در کارتابل باقی مانده`
                                                : 'کارتابل تایید چک‌ها تسویه است؛ آماده ثبت رسید جدید'}
                                        </h3>
                                    </div>
                                    <button
                                        type="button"
                                        onClick={() => setActiveSubTab(totalCartablePending > 0 ? 'CARTABLE' : 'NEW_RECEIPT')}
                                        className="px-4 py-2 rounded-lg bg-[#166534] hover:bg-[#14532d] active:scale-[0.98] text-white text-xs font-black inline-flex items-center gap-1.5 transition-all shrink-0 cursor-pointer"
                                    >
                                        <span>{totalCartablePending > 0 ? 'ورود به کارتابل تایید چک‌ها ←' : 'ثبت رسید چک جدید ←'}</span>
                                    </button>
                                </div>
                                <div className="mt-3">
                                    <div className="w-full h-1.5 bg-zinc-100 dark:bg-zinc-800 rounded-full overflow-hidden">
                                        <div
                                            className="h-full bg-[#166534] dark:bg-emerald-500 rounded-full transition-all duration-500"
                                            style={{ width: `${Math.max(6, Math.min(100, progressPct))}%` }}
                                        />
                                    </div>
                                </div>
                            </div>

                            {/* 2/5: 3 Compact Flat KPI Cards with Simple Monochrome Icons ("بذار عدد دیده بشه") */}
                            <div className="grid grid-cols-3 gap-2.5">
                                <button
                                    type="button"
                                    onClick={() => setActiveSubTab('CARTABLE')}
                                    className="bg-white dark:bg-zinc-900 border border-zinc-200/90 dark:border-zinc-800 hover:border-zinc-300 rounded-xl p-3 text-right transition-colors cursor-pointer shadow-none flex flex-col justify-between"
                                >
                                    <div className="flex items-center justify-between gap-1.5 w-full">
                                        <span className="text-[11px] font-bold text-zinc-500 dark:text-zinc-400 truncate">منتظر تایید حسابداری</span>
                                        <Clock className="w-3.5 h-3.5 text-zinc-400 dark:text-zinc-500 shrink-0" />
                                    </div>
                                    <div className="mt-1.5 flex items-baseline gap-1.5">
                                        <span className="text-xl sm:text-2xl font-black text-zinc-900 dark:text-zinc-100 tabular-nums">
                                            {toPersianDigits(pendingAccountingList.length)}
                                        </span>
                                        <span className="text-[11px] font-bold text-zinc-500 dark:text-zinc-400">رسید</span>
                                    </div>
                                </button>

                                <button
                                    type="button"
                                    onClick={() => setActiveSubTab('CARTABLE')}
                                    className="bg-white dark:bg-zinc-900 border border-zinc-200/90 dark:border-zinc-800 hover:border-zinc-300 rounded-xl p-3 text-right transition-colors cursor-pointer shadow-none flex flex-col justify-between"
                                >
                                    <div className="flex items-center justify-between gap-1.5 w-full">
                                        <span className="text-[11px] font-bold text-zinc-500 dark:text-zinc-400 truncate">
                                            {workflowConfig.requireCeoApproval ? 'منتظر تایید مدیرعامل' : 'آماده ثبت در سایان'}
                                        </span>
                                        <CheckSquare className="w-3.5 h-3.5 text-zinc-400 dark:text-zinc-500 shrink-0" />
                                    </div>
                                    <div className="mt-1.5 flex items-baseline gap-1.5">
                                        <span className="text-xl sm:text-2xl font-black text-zinc-900 dark:text-zinc-100 tabular-nums">
                                            {toPersianDigits(pendingCeoList.length)}
                                        </span>
                                        <span className="text-[11px] font-bold text-zinc-500 dark:text-zinc-400">رسید</span>
                                    </div>
                                </button>

                                <button
                                    type="button"
                                    onClick={() => setActiveSubTab('ARCHIVE')}
                                    className="bg-white dark:bg-zinc-900 border border-zinc-200/90 dark:border-zinc-800 hover:border-zinc-300 rounded-xl p-3 text-right transition-colors cursor-pointer shadow-none flex flex-col justify-between"
                                >
                                    <div className="flex items-center justify-between gap-1.5 w-full">
                                        <span className="text-[11px] font-bold text-zinc-500 dark:text-zinc-400 truncate">ثبت‌شده نهایی</span>
                                        <FileCheck className="w-3.5 h-3.5 text-zinc-400 dark:text-zinc-500 shrink-0" />
                                    </div>
                                    <div className="mt-1.5 flex items-baseline gap-1.5">
                                        <span className="text-xl sm:text-2xl font-black text-zinc-900 dark:text-zinc-100 tabular-nums">
                                            {toPersianDigits(archiveStats.registeredCount)}
                                        </span>
                                        <span className="text-[11px] font-bold text-zinc-500 dark:text-zinc-400">سند</span>
                                    </div>
                                </button>
                            </div>
                        </div>
                    </div>
                );
            })()}

            {/* Sub-tab 1: NEW CHEQUE RECEIPT FORM */}
            {activeSubTab === 'NEW_RECEIPT' && (
                <form onSubmit={handleSubmitReceipt} className="space-y-5">
                    {/* Operation, Company, Mode & Cashbox Selector Dashboard Card */}
                    <div className="bg-gradient-to-l from-slate-50 to-emerald-50/20 dark:from-slate-900/60 dark:to-slate-900/10 p-5 rounded-3xl border border-slate-200/80 dark:border-slate-800/80 shadow-xs space-y-4">
                        <div className="flex flex-col xl:flex-row items-stretch xl:items-center justify-between gap-4">
                            
                            {/* Step Indicators + Active Registration Target Mode */}
                            <div className="flex flex-wrap items-center gap-2 text-xs">
                                <div className="flex items-center gap-1.5 bg-emerald-100/80 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 px-3 py-1.5 rounded-xl font-bold text-emerald-800 dark:text-emerald-300">
                                    <span className="w-5 h-5 rounded-full bg-emerald-600 text-white flex items-center justify-center font-black text-[10px]">۱۱</span>
                                    <span>مرحله ۱: عملیات دریافت</span>
                                </div>
                                
                                <span className="text-slate-400 font-bold">←</span>
                                
                                <div className="flex items-center gap-1.5 bg-blue-100/80 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-800 px-3 py-1.5 rounded-xl font-bold text-blue-800 dark:text-blue-300">
                                    <span className="w-5 h-5 rounded-full bg-blue-600 text-white flex items-center justify-center font-black text-[10px]">۱۲</span>
                                    <span>مرحله ۲: عامل دریافت چک</span>
                                </div>

                                <span className="text-slate-400 font-bold">←</span>

                                <div className="flex items-center gap-1.5 bg-purple-100/80 dark:bg-purple-950/60 border border-purple-200 dark:border-purple-800 px-3 py-1.5 rounded-xl font-bold text-purple-800 dark:text-purple-300">
                                    <span className="w-5 h-5 rounded-full bg-purple-600 text-white flex items-center justify-center font-black text-[10px]">۳</span>
                                    <span>مرحله ۳: صندوق و شرکت مقصد *</span>
                                </div>

                                {/* Active Target Mode Status Strip */}
                                <div className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl font-black border ${
                                    effectiveTargetMode === 'dalkam'
                                        ? 'bg-teal-100/90 dark:bg-teal-950/60 border-teal-300 dark:border-teal-800 text-teal-900 dark:text-teal-200'
                                        : effectiveTargetMode === 'both'
                                        ? 'bg-indigo-100/90 dark:bg-indigo-950/60 border-indigo-300 dark:border-indigo-800 text-indigo-900 dark:text-indigo-200'
                                        : 'bg-slate-100 dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200'
                                }`}>
                                    <Zap className="w-3.5 h-3.5 shrink-0" />
                                    <span>
                                        مقصد ثبت فعلی: {effectiveTargetMode === 'dalkam' ? 'ثبت در دلکام' : effectiveTargetMode === 'both' ? 'ثبت در دلکام و سایان' : 'ثبت در سایان (پیش‌فرض)'}
                                    </span>
                                    {canConfigureWorkflow && (
                                        <button
                                            type="button"
                                            onClick={() => setIsWorkflowModalOpen(true)}
                                            className="mr-1 px-1.5 py-0.5 rounded-lg bg-white/80 dark:bg-slate-900/70 text-[10px] hover:bg-white cursor-pointer border border-current/20"
                                            title="تغییر حالت ثبت و شرکت پیش‌فرض"
                                        >
                                            تغییر
                                        </button>
                                    )}
                                </div>
                            </div>

                            {/* Company & Cashbox Dropdowns */}
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 w-full xl:w-auto xl:min-w-[490px]">
                                <div className="relative">
                                    <label className="block text-[11px] font-black text-teal-700 dark:text-teal-300 mb-1 flex items-center justify-between gap-1">
                                        <span>شرکت مقصد (ثبت در حسابداری) *</span>
                                        {activeCompanyId === configuredDefaultCompanyId && (
                                            <span className="text-[9px] font-bold text-teal-600 dark:text-teal-400">پیش‌فرض</span>
                                        )}
                                    </label>
                                    <div className="relative font-sans">
                                        <select
                                            id="select-receipt-company"
                                            value={activeCompanyId}
                                            onChange={(e) => setSelectedCompanyId(e.target.value)}
                                            className="w-full min-h-[42px] bg-white dark:bg-slate-900 border-2 border-teal-200 dark:border-teal-900 rounded-xl px-3 py-2 text-xs font-black text-slate-800 dark:text-slate-100 outline-none focus:border-teal-500 transition-colors cursor-pointer appearance-none pr-8 text-right"
                                        >
                                            {companiesList.map(comp => (
                                                <option key={comp.id} value={comp.id}>
                                                    {comp.name}{comp.id === configuredDefaultCompanyId ? ' (پیش‌فرض)' : ''}
                                                </option>
                                            ))}
                                        </select>
                                        <ChevronDown className="w-4 h-4 text-teal-500 absolute left-2.5 top-3 pointer-events-none" />
                                    </div>
                                </div>

                                <div className="relative">
                                    <label className="block text-[11px] font-black text-purple-700 dark:text-purple-300 mb-1 flex items-center gap-1">
                                        <span>صندوق دریافت (خزانه‌داری) *</span>
                                    </label>
                                    <div className="relative font-sans">
                                        <select
                                            value={cashboxCode}
                                            onChange={(e) => setCashboxCode(e.target.value)}
                                            className="w-full min-h-[42px] bg-white dark:bg-slate-900 border-2 border-purple-200 dark:border-purple-900 rounded-xl px-3 py-2 text-xs font-black text-slate-800 dark:text-slate-100 outline-none focus:border-purple-500 transition-colors cursor-pointer appearance-none pr-8 text-right"
                                        >
                                            {cashboxesList.map(box => (
                                                <option key={box.code} value={box.code}>
                                                    {box.title} (کد: {toPersianDigits(box.code)})
                                                </option>
                                            ))}
                                        </select>
                                        <ChevronDown className="w-4 h-4 text-purple-500 absolute left-2.5 top-3 pointer-events-none" />
                                    </div>
                                </div>
                            </div>

                        </div>
                    </div>

                    {/* Top General Information Card */}
                    <div className="bg-white dark:bg-slate-900 p-5 sm:p-6 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-xs space-y-4">
                        <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
                            <div className="flex items-center gap-2">
                                <Building2 className="w-5 h-5 text-emerald-600" />
                                <h3 className="text-sm font-black text-slate-800 dark:text-slate-200">
                                    مشخصات کلی رسید و طرف حساب
                                </h3>
                            </div>
                            <span className="text-[11px] text-slate-400">
                                با زدن کلید Enter به فیلد بعدی هدایت می‌شوید
                            </span>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
                            {/* 1. Person Search Autocomplete */}
                            <div ref={personContainerRef} className="relative">
                                <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1 flex items-center justify-between">
                                    <span className="flex items-center gap-1">
                                        <span>
                                            {effectiveTargetMode === 'dalkam'
                                                ? 'طرف حساب / تحویل‌دهنده (دلکام)'
                                                : 'طرف حساب (انتخاب اجباری از سایان)'}
                                        </span>
                                        <span className="text-red-500">*</span>
                                    </span>
                                    <button
                                        type="button"
                                        onClick={() => fetchPersons(personQuery.trim(), true)}
                                        className="text-[10px] text-emerald-600 dark:text-emerald-400 hover:underline flex items-center gap-1 cursor-pointer"
                                        title="استعلام زنده از سرور سایان"
                                    >
                                        <RefreshCw className={`w-3 h-3 ${searchingPersons ? 'animate-spin' : ''}`} />
                                        <span>استعلام زنده سایان</span>
                                    </button>
                                </label>
                                <div className="relative">
                                    <input
                                        id="input-person-name"
                                        type="text"
                                        value={personQuery}
                                        onChange={(e) => {
                                            setPersonQuery(e.target.value);
                                            setPersonDropdownOpen(true);
                                            if (selectedPerson && e.target.value !== selectedPerson.fullName) {
                                                setSelectedPerson(null);
                                            }
                                        }}
                                        onFocus={() => {
                                            setPersonDropdownOpen(true);
                                            if (personSearchResults.length === 0 && allPersonsCache.length === 0) {
                                                fetchPersons('');
                                            }
                                        }}
                                        onKeyDown={(e) => {
                                            if (e.key === 'ArrowDown') {
                                                e.preventDefault();
                                                setPersonDropdownOpen(true);
                                                setHighlightedPersonIdx(prev => Math.min(prev + 1, Math.max(0, displayedPersonResults.length - 1)));
                                            } else if (e.key === 'ArrowUp') {
                                                e.preventDefault();
                                                setPersonDropdownOpen(true);
                                                setHighlightedPersonIdx(prev => Math.max(prev - 1, 0));
                                            } else if (e.key === 'Escape') {
                                                setPersonDropdownOpen(false);
                                            } else if (e.key === 'Enter') {
                                                e.preventDefault();
                                                if (personDropdownOpen && displayedPersonResults.length > 0 && effectiveTargetMode !== 'dalkam') {
                                                    const selected = displayedPersonResults[highlightedPersonIdx] || displayedPersonResults[0];
                                                    if (selected) {
                                                        setSelectedPerson(selected);
                                                        setPersonQuery(selected.fullName);
                                                        setPersonDropdownOpen(false);
                                                        setChequeRows(prev => prev.map(r => ({ ...r, inNameOf: selected.fullName })));
                                                        const nextEl = document.getElementById('input-posht-nomreh') || document.getElementById('input-receipt-no');
                                                        nextEl?.focus();
                                                    }
                                                } else if (personDropdownOpen && displayedPersonResults.length > 0 && highlightedPersonIdx > 0) {
                                                    const selected = displayedPersonResults[highlightedPersonIdx];
                                                    if (selected) {
                                                        setSelectedPerson(selected);
                                                        setPersonQuery(selected.fullName);
                                                        setPersonDropdownOpen(false);
                                                        setChequeRows(prev => prev.map(r => ({ ...r, inNameOf: selected.fullName })));
                                                        const nextEl = document.getElementById('input-posht-nomreh') || document.getElementById('input-receipt-no');
                                                        nextEl?.focus();
                                                    }
                                                } else {
                                                    setPersonDropdownOpen(false);
                                                    handleEnterNext(0, 'person');
                                                }
                                            }
                                        }}
                                        placeholder={effectiveTargetMode === 'dalkam' ? 'نام تحویل‌دهنده یا انتخاب از لیست...' : 'نام یا کد تفصیلی (جستجوی زنده در کل پایگاه سایان)...'}
                                        className={`w-full border rounded-xl px-3 py-2.5 text-xs outline-none transition-colors ${
                                            selectedPerson
                                                ? 'bg-emerald-50/50 dark:bg-emerald-950/20 border-emerald-500 text-emerald-900 dark:text-emerald-100 font-bold'
                                                : 'bg-slate-50 dark:bg-slate-800/80 border-slate-200 dark:border-slate-700 focus:border-emerald-500 focus:bg-white dark:focus:bg-slate-900'
                                        }`}
                                    />
                                    {searchingPersons && (
                                        <RefreshCw className="w-3.5 h-3.5 animate-spin absolute left-3 top-3 text-emerald-500" />
                                    )}
                                </div>

                                {selectedPerson ? (
                                    <div className="mt-1 flex items-center justify-between text-[10px] text-emerald-700 dark:text-emerald-300 font-bold bg-emerald-100/70 dark:bg-emerald-950/60 px-2 py-1 rounded-lg border border-emerald-200 dark:border-emerald-800">
                                        <span>طرف حساب معتبر</span>
                                        <span className="font-mono">کد تفصیلی: {toPersianDigits(selectedPerson.tafsiliCode || selectedPerson.personCode)}</span>
                                    </div>
                                ) : effectiveTargetMode === 'dalkam' ? (
                                    <div className="mt-1 text-[10px] text-teal-700 dark:text-teal-400">
                                        در حالت دلکام می‌توانید از پیشنهادها انتخاب کنید یا نام مشتری را مستقیم بنویسید.
                                    </div>
                                ) : (
                                    <div className="mt-1 text-[10px] text-amber-600 dark:text-amber-400">
                                        * انتخاب از میان طرف‌های حساب زنده سایان الزامی است
                                    </div>
                                )}

                                {/* Person Dropdown */}
                                {personDropdownOpen && (
                                    <div className="absolute top-full right-0 left-0 mt-1 bg-white dark:bg-slate-800 border-2 border-emerald-500/30 dark:border-emerald-500/40 rounded-2xl shadow-2xl z-50 max-h-64 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-700/60">
                                        <div className="p-2 bg-slate-50 dark:bg-slate-900/80 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between text-[10px] font-bold text-slate-500">
                                            <span>طرف‌های حساب سایان ({toPersianDigits(displayedPersonResults.length)})</span>
                                            {searchingPersons && (
                                                <span className="flex items-center gap-1 text-emerald-600">
                                                    <RefreshCw className="w-3 h-3 animate-spin" />
                                                    <span>در حال جستجو...</span>
                                                </span>
                                            )}
                                        </div>
                                        {displayedPersonResults.length > 0 ? (
                                            displayedPersonResults.map((p, pIdx) => {
                                                const isSelected = selectedPerson?.personCode === p.personCode;
                                                const isHighlighted = pIdx === highlightedPersonIdx;
                                                return (
                                                    <button
                                                        key={`${p.personCode}-${p.tafsiliCode}-${pIdx}`}
                                                        type="button"
                                                        onClick={() => {
                                                            setSelectedPerson(p);
                                                            setPersonQuery(p.fullName);
                                                            setPersonDropdownOpen(false);
                                                            setChequeRows(prev => prev.map(r => ({ ...r, inNameOf: p.fullName })));
                                                            const nextEl = document.getElementById('input-posht-nomreh') || document.getElementById('input-receipt-no');
                                                            nextEl?.focus();
                                                        }}
                                                        className={`w-full text-right p-2.5 text-xs transition-colors flex items-center justify-between group cursor-pointer ${
                                                            isHighlighted
                                                                ? 'bg-emerald-100 dark:bg-emerald-950 text-emerald-950 dark:text-emerald-100 font-bold border-r-4 border-emerald-600'
                                                                : isSelected
                                                                ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-200'
                                                                : 'hover:bg-slate-50 dark:hover:bg-slate-700/50 text-slate-800 dark:text-slate-200'
                                                        }`}
                                                    >
                                                        <div className="flex items-center gap-2">
                                                            <User className={`w-3.5 h-3.5 shrink-0 ${isHighlighted ? 'text-emerald-600' : 'text-slate-400'}`} />
                                                            <div>
                                                                <div className="flex items-center gap-1.5 font-bold text-slate-800 dark:text-slate-200 group-hover:text-emerald-700 dark:group-hover:text-emerald-400">
                                                                    <span>{p.fullName}</span>
                                                                    {p.levelCode === '11' ? (
                                                                        <span className="text-[9px] px-1.5 py-0.2 rounded bg-emerald-100 text-emerald-800 dark:bg-emerald-950/80 dark:text-emerald-300 font-normal">مشتری</span>
                                                                    ) : p.levelCode === '31' ? (
                                                                        <span className="text-[9px] px-1.5 py-0.2 rounded bg-amber-100 text-amber-800 dark:bg-amber-950/80 dark:text-amber-300 font-normal">تامین‌کننده</span>
                                                                    ) : null}
                                                                </div>
                                                                {p.nationalId && <div className="text-[10px] text-slate-400 font-mono">کدملی: {p.nationalId}</div>}
                                                            </div>
                                                        </div>
                                                        <div className="flex items-center gap-1 shrink-0">
                                                            <span className="font-mono text-xs px-2 py-0.5 rounded bg-blue-50 dark:bg-blue-950 text-blue-600 border border-blue-200">
                                                                کد: {toPersianDigits(p.personCode)}
                                                            </span>
                                                            {p.tafsiliCode && p.tafsiliCode !== p.personCode && (
                                                                <span className="font-mono text-xs px-1.5 py-0.5 rounded bg-purple-50 dark:bg-purple-950 text-purple-600 border border-purple-200">
                                                                    تفصیلی: {toPersianDigits(p.tafsiliCode)}
                                                                </span>
                                                            )}
                                                        </div>
                                                    </button>
                                                );
                                            })
                                        ) : (
                                            !searchingPersons && (
                                                <div className="p-3 text-center text-xs text-slate-400 flex flex-col items-center gap-1">
                                                    <span>هیچ حسابی در سایان با «{personQuery}» یافت نشد</span>
                                                    <button
                                                        type="button"
                                                        onClick={() => fetchPersons(personQuery.trim(), true)}
                                                        className="text-emerald-600 font-bold hover:underline mt-1 cursor-pointer"
                                                    >
                                                        استعلام مستقیم کل پایگاه اطلاعاتی سایان
                                                    </button>
                                                </div>
                                            )
                                        )}
                                    </div>
                                )}
                            </div>

                            {/* 2. Editable Receipt Number */}
                            <div>
                                <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1 flex items-center justify-between">
                                    <span className="flex items-center gap-1.5">
                                        <span>شماره رسید</span>
                                        <span className="text-[10px] text-blue-600 font-normal">
                                            (پیش‌فرض: شماره بعدی بایگانی)
                                        </span>
                                    </span>
                                    <div className="flex items-center gap-2">
                                        <button
                                            type="button"
                                            onClick={() => {
                                                const lastVal = getArchiveLatestSequence(receiptsList, fiscalYear);
                                                const nextVal = manualMetaOverrideNext ?? (lastVal > 0 ? lastVal + 1 : 1);
                                                setReceiptNoInput(String(nextVal));
                                                setPoshtNomreh(String(nextVal));
                                            }}
                                            title="تنظیم خودکار به آخرین شماره ثبت شده + ۱"
                                            className="text-[10px] text-emerald-600 dark:text-emerald-400 hover:underline flex items-center gap-1 cursor-pointer font-bold"
                                        >
                                            <RefreshCw className="w-2.5 h-2.5" />
                                            خودکار (+۱)
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => fetchMetaNumbers()}
                                            title="استعلام آخرین شماره از سیستم"
                                            className="text-[10px] text-blue-600 dark:text-blue-400 hover:underline flex items-center gap-1 cursor-pointer"
                                        >
                                            <RefreshCw className="w-2.5 h-2.5" />
                                            استعلام
                                        </button>
                                    </div>
                                </label>
                                <input
                                    id="input-receipt-no"
                                    type="text"
                                    value={receiptNoInput}
                                    onChange={(e) => {
                                        const val = e.target.value;
                                        setReceiptNoInput(val);
                                        // Also keep poshtNomreh aligned if it was previously empty or equal
                                        if (!poshtNomreh || poshtNomreh === receiptNoInput) {
                                            setPoshtNomreh(val);
                                        }
                                    }}
                                    onKeyDown={(e) => {
                                        if (e.key === 'Enter') {
                                            e.preventDefault();
                                            document.getElementById('input-posht-nomreh')?.focus();
                                        }
                                    }}
                                    placeholder="مثال: ۱ یا ۱۳۹۲"
                                    className="w-full bg-blue-50/60 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800 rounded-xl px-3 py-2.5 text-xs font-mono font-black text-blue-700 dark:text-blue-300 outline-none focus:border-blue-500 focus:bg-white dark:focus:bg-slate-900 transition-colors"
                                />
                            </div>

                            {/* 3. Posht-Nomreh */}
                            <div>
                                <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1 flex items-center justify-between">
                                    <span className="flex items-center gap-1.5">
                                        <span>شماره پشت‌نمره رسید *</span>
                                        <span className="text-[10px] text-emerald-600 font-normal">
                                            {(() => {
                                                const latest = getArchiveLatestSequence(receiptsList, fiscalYear);
                                                return latest > 0
                                                    ? `(آخرین در بایگانی این سال مالی: ${toPersianDigits(latest)})`
                                                    : '(سال مالی جدید: شروع از ۱)';
                                            })()}
                                        </span>
                                    </span>
                                    <button
                                        type="button"
                                        onClick={() => {
                                            const lastVal = getArchiveLatestSequence(receiptsList, fiscalYear);
                                            const nextVal = manualMetaOverrideNext ?? (lastVal > 0 ? lastVal + 1 : 1);
                                            setPoshtNomreh(String(nextVal));
                                            setReceiptNoInput(String(nextVal));
                                        }}
                                        className="text-[10px] text-slate-500 hover:text-emerald-600 flex items-center gap-1 cursor-pointer font-bold"
                                        title="تنظیم خودکار به آخرین شماره بایگانی + ۱"
                                    >
                                        <RefreshCw className="w-2.5 h-2.5" />
                                        تنظیم خودکار (+۱)
                                    </button>
                                </label>
                                <input
                                    id="input-posht-nomreh"
                                    type="text"
                                    value={poshtNomreh}
                                    onChange={(e) => {
                                        const val = e.target.value;
                                        setPoshtNomreh(val);
                                        // Also update receiptNoInput if empty
                                        if (!receiptNoInput) {
                                            setReceiptNoInput(val);
                                        }
                                    }}
                                    onKeyDown={(e) => {
                                        if (e.key === 'Enter') {
                                            e.preventDefault();
                                            handleEnterNext(0, 'poshtNomreh');
                                        }
                                    }}
                                    placeholder="مثال: ۸۴۸"
                                    className="w-full bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2.5 text-xs font-mono font-bold outline-none focus:border-emerald-500 focus:bg-white dark:focus:bg-slate-900 transition-colors"
                                />
                            </div>

                            {/* 4. Target Total Amount */}
                            <div>
                                <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                                    جمع چک (ریال) - کنترلی
                                </label>
                                <input
                                    id="input-target-amount"
                                    type="text"
                                    value={targetTotalAmount ? Number(targetTotalAmount).toLocaleString('en-US') : ''}
                                    onChange={(e) => {
                                        const clean = e.target.value.replace(/,/g, '').replace(/[^0-9]/g, '');
                                        setTargetTotalAmount(clean ? Number(clean) : '');
                                    }}
                                    onKeyDown={(e) => {
                                        if (e.key === 'Enter') {
                                            e.preventDefault();
                                            handleEnterNext(0, 'targetAmount');
                                        }
                                    }}
                                    placeholder="جمع اولیه چک‌ها"
                                    className="w-full bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2.5 text-xs font-mono font-black text-emerald-600 dark:text-emerald-400 outline-none focus:border-emerald-500 focus:bg-white dark:focus:bg-slate-900 transition-colors"
                                />
                            </div>

                            {/* 5. Receipt Date (Shamsi) */}
                            <div>
                                <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                                    تاریخ ثبت رسید (شمسی)
                                </label>
                                <div className="relative flex items-center">
                                    <input
                                        id="input-doc-date"
                                        type="text"
                                        value={docDateShamsi}
                                        onChange={(e) => setDocDateShamsi(normalizeToAsciiDigits(e.target.value))}
                                        className="w-full bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 rounded-xl pr-3 pl-8 py-2.5 text-xs font-mono font-bold outline-none focus:border-emerald-500 focus:bg-white dark:focus:bg-slate-900 transition-colors"
                                    />
                                    <div className="absolute left-2 top-2 z-10">
                                        <DatePicker
                                            calendar={persian}
                                            locale={persian_fa}
                                            value={docDateShamsi || undefined}
                                            onChange={(date: any) => {
                                                if (!date) return;
                                                const rawVal = date?.format?.('YYYY/MM/DD');
                                                const ascii = normalizeToAsciiDigits(rawVal);
                                                if (ascii) setDocDateShamsi(ascii);
                                            }}
                                            render={(value: any, openCalendar: any) => (
                                                <button
                                                    type="button"
                                                    onClick={openCalendar}
                                                    className="p-1 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-400 hover:text-slate-600 transition-colors"
                                                    title="انتخاب تاریخ ثبت رسید از تقویم"
                                                >
                                                    <Calendar className="w-4 h-4 text-emerald-600" />
                                                </button>
                                            )}
                                            calendarPosition="bottom-right"
                                        />
                                    </div>
                                </div>
                            </div>
                        </div>

                        {/* Description */}
                        <div className="pt-2 text-xs">
                            <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                                شرح کلی رسید و بابت
                            </label>
                            <input
                                id="input-doc-desc"
                                type="text"
                                value={description}
                                onChange={(e) => setDescription(e.target.value)}
                                onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                        e.preventDefault();
                                        handleEnterNext(0, 'docDesc');
                                    }
                                }}
                                placeholder="مثال: تسویه فاکتور فروش شماره ۵۸۰"
                                className="w-full bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2.5 text-xs outline-none focus:border-emerald-500 focus:bg-white dark:focus:bg-slate-900 transition-colors"
                            />
                        </div>

                        {/* Mobile-Optimized File Attachments */}
                        <div className="pt-1">
                            <MobileAttachmentUploader
                                attachments={attachments}
                                onChange={setAttachments}
                                label="پیوست تصویر یا فایل PDF چک‌ها (موبایل و کامپیوتر)"
                                helperText="امکان عکس‌برداری مستقیم با دوربین گوشی، انتخاب از گالری یا آپلود اسناد PDF"
                            />
                        </div>
                    </div>

                    {/* Cheque Rows Section */}
                    <div className="space-y-3">
                        <div className="flex items-center justify-between">
                            <div className="flex items-center gap-2">
                                <CreditCard className="w-5 h-5 text-emerald-600" />
                                <h3 className="text-sm font-black text-slate-800 dark:text-slate-200">
                                    اقلام و برگه‌های چک رسید ({toPersianDigits(chequeRows.length)} فقره)
                                </h3>
                            </div>

                            <div className="flex flex-wrap items-center gap-2">
                                <button
                                    type="button"
                                    onClick={() => {
                                        setScanTargetRowIndex(null);
                                        setScanInitialMode(null);
                                        setShowSayadiScanModal(true);
                                    }}
                                    className="px-3 py-1.5 rounded-xl border border-emerald-300 dark:border-emerald-700 bg-white dark:bg-slate-800 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300 font-bold text-xs flex items-center gap-1.5"
                                >
                                    <ScanLine className="w-4 h-4" />
                                    <span>اسکن چک صیادی (آفلاین)</span>
                                </button>
                                <button
                                    type="button"
                                    onClick={() => handleAddChequeRow(true)}
                                    className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs flex items-center gap-1.5 shadow-sm shadow-emerald-500/20"
                                >
                                    <Plus className="w-4 h-4" />
                                    <span>افزودن برگه چک بعدی</span>
                                </button>
                            </div>
                        </div>

                        {/* Rows */}
                        <div className="space-y-3">
                            {chequeRows.map((item, idx) => (
                                <ChequeItemRow
                                    key={item.id}
                                    index={idx}
                                    totalRows={chequeRows.length}
                                    item={item}
                                    defaultInNameOf={selectedPerson ? selectedPerson.fullName : personQuery}
                                    onChange={handleChequeRowChange}
                                    onDelete={handleDeleteChequeRow}
                                    onEnterNext={handleEnterNext}
                                    onArrowNavigate={handleArrowNavigate}
                                    onDuplicateRow={handleDuplicateChequeRow}
                                    onAddRowBelow={() => handleAddChequeRow(true)}
                                    onScanRow={(rowIdx, mode) => {
                                        setScanTargetRowIndex(rowIdx);
                                        setScanInitialMode(mode || null);
                                        setShowSayadiScanModal(true);
                                    }}
                                    onPreviewRowImage={(rowIdx) => {
                                        const r = chequeRows[rowIdx];
                                        if (r?.attachedImageData) {
                                            setPreviewRowImage({
                                                title: r.attachedImageName || `تصویر چک ردیف ${rowIdx + 1}`,
                                                url: r.attachedImageData
                                            });
                                        }
                                    }}
                                    registeredPersonSuggestions={registeredPersonSuggestions}
                                />
                            ))}
                        </div>

                        {/* Summary & Discrepancy Bar */}
                        <div className="p-4 bg-slate-50 dark:bg-slate-800/60 rounded-2xl border border-slate-200 dark:border-slate-700 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs">
                            <div className="flex flex-wrap items-center gap-4 sm:gap-6">
                                <div>
                                    <span className="text-slate-500 dark:text-slate-400 block mb-0.5 font-bold">تعداد برگ چک:</span>
                                    <span className="font-mono font-black text-base text-slate-900 dark:text-white">
                                        {toPersianDigits(chequeRows.length)} برگ
                                    </span>
                                </div>
                                <div className="h-8 w-px bg-slate-200 dark:bg-slate-700 hidden sm:block" />
                                <div>
                                    <span className="text-slate-500 dark:text-slate-400 block mb-0.5 font-bold">مجموع مبالغ کل چک‌ها:</span>
                                    <div className="flex items-baseline gap-2">
                                        <span className="font-mono font-black text-xl text-emerald-600 dark:text-emerald-400">
                                            {toPersianDigits(sumChequesAmount.toLocaleString('fa-IR'))} ریال
                                        </span>
                                        <span className="text-xs font-mono font-bold text-emerald-700 dark:text-emerald-300 bg-emerald-100 dark:bg-emerald-950/60 px-2 py-0.5 rounded-lg border border-emerald-200 dark:border-emerald-800">
                                            ({toPersianDigits(Math.floor(sumChequesAmount / 10).toLocaleString('fa-IR'))} تومان)
                                        </span>
                                    </div>
                                </div>
                                {selectedPerson && (
                                    <>
                                        <div className="h-8 w-px bg-slate-200 dark:bg-slate-700 hidden sm:block" />
                                        <div>
                                            <span className="text-slate-500 dark:text-slate-400 block mb-0.5 font-bold">طرف حساب / صادرکننده:</span>
                                            <span className="font-bold text-sm text-slate-800 dark:text-slate-200">
                                                {selectedPerson.fullName}
                                            </span>
                                        </div>
                                    </>
                                )}
                            </div>

                            {targetTotalAmount !== '' && (
                                <div className={`px-3 py-1.5 rounded-xl font-bold text-xs flex items-center gap-1.5 ${
                                    amountDiff === 0
                                        ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                                        : 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
                                }`}>
                                    {amountDiff === 0 ? (
                                        <>
                                            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                                            <span>جمع چک‌ها با مبلغ کنترلی کاملاً منطبق است.</span>
                                        </>
                                    ) : (
                                        <>
                                            <AlertCircle className="w-4 h-4 text-amber-600" />
                                            <span>
                                                مغایرت: {toPersianDigits(Math.abs(amountDiff).toLocaleString('fa-IR'))} ریال
                                                {amountDiff > 0 ? ' (کمتر از مبلغ کنترلی)' : ' (بیشتر از مبلغ کنترلی)'}
                                            </span>
                                        </>
                                    )}
                                </div>
                            )}
                        </div>
                    </div>

                    {/* Submit Button */}
                    <div className="flex items-center justify-end gap-3 pt-2">
                        <button
                            id="btn-submit-cheque-receipt"
                            type="submit"
                            disabled={actionLoading === 'submit_new'}
                            className="w-full sm:w-auto px-6 py-3 rounded-2xl bg-gradient-to-r from-emerald-600 to-teal-700 hover:from-emerald-700 hover:to-teal-800 text-white font-black text-sm flex items-center justify-center gap-2 shadow-lg shadow-emerald-500/20 cursor-pointer disabled:opacity-50"
                        >
                            <ShieldCheck className="w-5 h-5" />
                            <span>
                                {actionLoading === 'submit_new'
                                    ? 'در حال ثبت و ارسال به کارتابل حسابداری...'
                                    : 'ثبت رسید چک و ارسال به کارتابل حسابداری (مرحله ۱)'}
                            </span>
                        </button>
                    </div>
                </form>
            )}

            {/* Sub-tab 2: CARTABLE (ACCOUNTING & CEO APPROVALS) */}
            {activeSubTab === 'CARTABLE' && (
                <div className="space-y-6">
                    {/* Cartable Management Export Bar */}
                    <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 px-4 py-3 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="text-xs">
                            <span className="font-black text-slate-900 dark:text-white">گزارش کامل کارتابل جاری جهت ارائه به مدیریت</span>
                            <span className="text-slate-500 dark:text-slate-400 mr-2 font-mono">
                                ({toPersianDigits(pendingAccountingList.length + pendingCeoList.length)} رسید در جریان)
                            </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                            <button
                                type="button"
                                onClick={() => handleDownloadCartablePdf('CARTABLE')}
                                disabled={exportingCartablePdf || (pendingAccountingList.length + pendingCeoList.length === 0)}
                                className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white text-xs font-black flex items-center gap-1.5 shadow-xs transition-all cursor-pointer"
                            >
                                {exportingCartablePdf ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
                                <span>فایل PDF کارتابل</span>
                            </button>
                            <button
                                type="button"
                                onClick={() => handlePrintCartableReport('CARTABLE')}
                                disabled={printingCartableReport || (pendingAccountingList.length + pendingCeoList.length === 0)}
                                className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-black flex items-center gap-1.5 shadow-xs transition-all cursor-pointer"
                            >
                                {printingCartableReport ? <Loader2 className="w-4 h-4 animate-spin" /> : <Printer className="w-4 h-4" />}
                                <span>چاپ گزارش کارتابل</span>
                            </button>
                        </div>
                    </div>

                    {/* 1. Accounting Pending Items */}
                    <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-5 shadow-xs space-y-4">
                        <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
                            <div className="flex items-center gap-2">
                                <span className="w-8 h-8 rounded-xl bg-blue-100 dark:bg-blue-950 text-blue-600 dark:text-blue-400 flex items-center justify-center font-black text-xs font-mono">
                                    {toPersianDigits(pendingAccountingList.length)}
                                </span>
                                <div>
                                    <h3 className="text-sm font-black text-slate-900 dark:text-white">
                                        {workflowConfig.requireCeoApproval === false
                                            ? 'مرحله ۱: رسیدهای چک منتظر بررسی و تایید مستقیم حسابداری / کاربر مجاز'
                                            : 'مرحله ۱: رسیدهای چک منتظر بررسی و تایید کارشناس حسابداری'}
                                    </h3>
                                    <p className="text-[11px] text-slate-500">
                                        {workflowConfig.requireCeoApproval === false
                                            ? (workflowConfig.autoRegisterAfterAccounting
                                                ? 'تایید مدیرعامل غیرفعال است؛ تایید مرحله ۱ بلافاصله سند را در مسیر انتخابی (سایان / دلکام) ثبت می‌کند.'
                                                : 'تایید مدیرعامل غیرفعال است؛ با تایید مرحله ۱، رسید آماده ثبت نهایی می‌گردد.')
                                            : 'کارمند حسابداری می‌تواند مبالغ، اقلام و مشخصات چک‌ها را قبل از ارسال به مدیرعامل ویرایش یا تایید نماید.'}
                                    </p>
                                </div>
                            </div>
                        </div>

                        {pendingAccountingList.length === 0 ? (
                            <div className="py-8 text-center text-xs text-slate-400">
                                در حال حاضر رسیدی در انتظار تایید حسابداری وجود ندارد.
                            </div>
                        ) : (
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                {pendingAccountingList.map(rec => {
                                    const rMode = rec.registrationTargetMode || 'sayan';
                                    const stageOneApproveLabel = actionLoading === rec.id
                                        ? 'در حال تایید...'
                                        : workflowConfig.requireCeoApproval === false && workflowConfig.autoRegisterAfterAccounting
                                            ? (rMode === 'dalkam'
                                                ? 'تایید و ثبت دلکام'
                                                : rMode === 'both'
                                                    ? 'تایید و ثبت دلکام + سایان'
                                                    : 'تایید و ثبت سایان')
                                            : workflowConfig.requireCeoApproval === false
                                                ? 'تایید حسابداری'
                                                : 'تایید و ارسال به مدیرعامل';
                                    return (
                                        <div key={rec.id} className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700/80 space-y-3 hover:shadow-md transition-shadow">
                                            <div className="flex items-start justify-between">
                                                <div>
                                                    <div className="flex items-center gap-1.5 flex-wrap">
                                                        <span className="font-bold text-xs text-slate-900 dark:text-white">{rec.personName}</span>
                                                        <div className="flex items-center gap-1">
                                                            <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-300 font-bold">
                                                                #{toPersianDigits(rec.receiptNo || rec.id)}
                                                            </span>
                                                            {canEditReceipt && (
                                                                <button
                                                                    type="button"
                                                                    onClick={(e) => {
                                                                        e.stopPropagation();
                                                                        const rStr = normalizeToAsciiDigits(String(rec.receiptNo || rec.id || ''));
                                                                        const pStr = normalizeToAsciiDigits(String(rec.poshtNomreh || rStr));
                                                                        setEditingReceiptNoItem({ id: rec.id, currentNo: rStr, currentPoshtNomreh: pStr });
                                                                        setTempQuickReceiptNo(rStr);
                                                                        setTempQuickPoshtNomreh(pStr);
                                                                        setSyncQuickPoshtNomreh(!rec.poshtNomreh || pStr === rStr);
                                                                    }}
                                                                    className="p-0.5 text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 rounded transition-colors cursor-pointer"
                                                                    title="ویرایش شماره رسید"
                                                                >
                                                                    <Edit3 className="w-3 h-3" />
                                                                </button>
                                                            )}
                                                        </div>
                                                        <span className={`text-[10px] px-1.5 py-0.5 rounded font-bold ${
                                                            rMode === 'dalkam'
                                                                ? 'bg-teal-100 text-teal-800 dark:bg-teal-950 dark:text-teal-300'
                                                                : rMode === 'both'
                                                                ? 'bg-indigo-100 text-indigo-800 dark:bg-indigo-950 dark:text-indigo-300'
                                                                : 'bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-300'
                                                        }`}>
                                                            {rMode === 'dalkam' ? 'دلکام' : rMode === 'both' ? 'دلکام + سایان' : 'سایان'}
                                                        </span>
                                                    </div>
                                                    <div className="text-[11px] text-slate-400 mt-0.5 font-mono flex flex-wrap items-center gap-1.5">
                                                        <span>پشت‌نمره: {toPersianDigits(rec.poshtNomreh || '-')}</span>
                                                        <span>|</span>
                                                        <span>تاریخ: {toPersianDigits(rec.docDate)}</span>
                                                        {rec.companyName && (
                                                            <>
                                                                <span>|</span>
                                                                <span className="font-sans font-bold text-teal-700 dark:text-teal-300">{rec.companyName}</span>
                                                            </>
                                                        )}
                                                    </div>
                                                </div>
                                                <span className="font-mono font-black text-xs text-emerald-600 dark:text-emerald-400">
                                                    {toPersianDigits(Number(rec.totalAmount || 0).toLocaleString('fa-IR'))} ریال
                                                </span>
                                            </div>

                                            <div className="text-[11px] text-slate-600 dark:text-slate-300 line-clamp-1 bg-white dark:bg-slate-900 p-2 rounded-xl border border-slate-100 dark:border-slate-800">
                                                {rec.description || `${toPersianDigits(rec.cheques?.length || 1)} فقره چک`}
                                            </div>

                                            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                                                <button
                                                    type="button"
                                                    onClick={() => setSelectedDetailReceipt(rec)}
                                                    className="min-h-[36px] px-2 text-xs text-blue-600 font-bold hover:underline flex items-center gap-1 cursor-pointer"
                                                >
                                                    <Eye className="w-3.5 h-3.5" />
                                                    <span>مشاهده جزئیات</span>
                                                </button>

                                                <div className="flex items-center gap-1.5 flex-wrap">
                                                    {(isFinancialOrAdmin || isCeoOrAdmin || canEditReceipt || canDeleteReceipt || (rec.createdBy?.id && rec.createdBy.id === currentUser?.id)) && (
                                                        <button
                                                            type="button"
                                                            onClick={() => setCancelModalReceipt({
                                                                receipt: rec,
                                                                reason: (!rec.cheques || rec.cheques.length === 0) ? 'رسید خالی / رد شدن شماره رسید — ارسال به بایگانی' : ''
                                                            })}
                                                            disabled={actionLoading === rec.id}
                                                            className="min-h-[36px] px-2.5 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/30 dark:hover:bg-rose-900/40 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800 font-bold text-xs flex items-center gap-1 cursor-pointer disabled:opacity-50"
                                                            title="ابطال رسید بدون حذف شماره و ارسال به بایگانی"
                                                        >
                                                            <Ban className="w-3.5 h-3.5" />
                                                            <span>ابطال و بایگانی</span>
                                                        </button>
                                                    )}

                                                    {(canEditReceipt || canApproveStageOne) && (
                                                        <button
                                                            type="button"
                                                            onClick={() => setReviewingReceipt(rec)}
                                                            className="min-h-[36px] px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs flex items-center gap-1.5 shadow-sm shadow-amber-500/20 cursor-pointer"
                                                            title="ویرایش مشخصات و پیوست‌های رسید در همین مرحله"
                                                        >
                                                            <Edit3 className="w-3.5 h-3.5" />
                                                            <span>ویرایش اطلاعات و مدارک</span>
                                                        </button>
                                                    )}

                                                    {canApproveStageOne && (
                                                        <button
                                                            type="button"
                                                            onClick={() => handleQuickApproveAccounting(rec.id)}
                                                            disabled={actionLoading === rec.id || actionLoading === 'accounting_review'}
                                                            className={`min-h-[36px] px-3 py-1.5 rounded-xl text-white font-black text-xs flex items-center gap-1.5 shadow-md cursor-pointer disabled:opacity-50 transition-all active:scale-95 ${
                                                                rMode === 'dalkam'
                                                                    ? 'bg-teal-600 hover:bg-teal-700 shadow-teal-500/20'
                                                                    : 'bg-emerald-600 hover:bg-emerald-700 shadow-emerald-500/20'
                                                            }`}
                                                            title="تایید مرحله اول بدون نیاز به بازکردن فرم ویرایش"
                                                        >
                                                            {actionLoading === rec.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                                                            <span>{stageOneApproveLabel}</span>
                                                        </button>
                                                    )}
                                                </div>
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        )}
                    </div>

                    {/* 2. CEO Pending Items */}
                    <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-5 shadow-xs space-y-4">
                        <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
                            <div className="flex items-center gap-2">
                                <span className="w-8 h-8 rounded-xl bg-amber-100 dark:bg-amber-950 text-amber-600 dark:text-amber-400 flex items-center justify-center font-black text-xs font-mono">
                                    {toPersianDigits(pendingCeoList.length)}
                                </span>
                                <div>
                                    <h3 className="text-sm font-black text-slate-900 dark:text-white">
                                        {workflowConfig.requireCeoApproval 
                                            ? 'مرحله ۲: رسیدهای چک تایید حسابداری شده و منتظر تایید مدیرعامل و ثبت نهایی'
                                            : 'مرحله ۲: رسیدهای چک تایید حسابداری شده و آماده ثبت نهایی (تایید مستقیم)'}
                                    </h3>
                                    <p className="text-[11px] text-slate-500">
                                        {workflowConfig.requireCeoApproval
                                            ? 'پس از تایید مدیرعامل، سند بلافاصله طبق تنظیمات (سایان، دلکام یا هردو) ثبت و بایگانی می‌گردد.'
                                            : 'تایید مدیرعامل غیرفعال است؛ رسیدها با تایید حسابداری یا با فشردن دکمه ثبت زیر مستقیماً ثبت می‌شوند.'}
                                    </p>
                                </div>
                            </div>
                        </div>

                        {pendingCeoList.length === 0 ? (
                            <div className="py-8 text-center text-xs text-slate-400">
                                {workflowConfig.requireCeoApproval 
                                    ? 'در حال حاضر رسیدی در انتظار تایید مدیرعامل وجود ندارد.'
                                    : 'در حال حاضر رسیدی در انتظار ثبت وجود ندارد.'}
                            </div>
                        ) : (
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                {pendingCeoList.map(rec => {
                                    const rMode = rec.registrationTargetMode || 'sayan';
                                    const recPartial = isPartialSayan(rec);
                                    const hasSayanError = !recPartial && !!rec.sayanError && rMode !== 'dalkam';
                                    const hasDalkamError = !!rec.dalkamError && rMode !== 'sayan';
                                    const hasError = hasSayanError || hasDalkamError;
                                    const approveLabel = actionLoading === rec.id
                                        ? 'در حال ارسال...'
                                        : rMode === 'dalkam'
                                            ? (hasDalkamError ? 'تلاش مجدد ثبت دلکام' : 'تایید و ثبت در دلکام')
                                            : rMode === 'both'
                                                ? (hasError ? 'تلاش مجدد دلکام و سایان' : 'تایید و ثبت دلکام و سایان')
                                                : (hasSayanError ? 'تلاش مجدد ثبت سایان' : 'تایید و ثبت سایان');
                                    return (
                                        <div 
                                            key={rec.id} 
                                            className={`p-4 rounded-2xl border transition-all space-y-3 hover:shadow-md ${
                                                hasError 
                                                    ? 'bg-rose-50/70 dark:bg-rose-950/20 border-rose-300 dark:border-rose-800' 
                                                    : 'bg-amber-50/40 dark:bg-amber-950/20 border-amber-200/80 dark:border-amber-800/60'
                                            }`}
                                        >
                                            <div className="flex items-start justify-between">
                                                <div>
                                                    <div className="font-bold text-xs text-slate-900 dark:text-white flex items-center gap-1.5 flex-wrap">
                                                        <span>{rec.personName}</span>
                                                        <span className={`font-mono text-[10px] px-1.5 py-0.5 rounded ${
                                                            recPartial
                                                                ? 'bg-amber-100 text-amber-900 dark:bg-amber-900/60 dark:text-amber-200'
                                                                : hasError 
                                                                    ? 'bg-rose-100 text-rose-800 dark:bg-rose-900 dark:text-rose-300' 
                                                                    : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                                                        }`}>
                                                            {recPartial ? 'ثبت ناقص در سایان (نیازمند تکمیل)' : hasDalkamError ? 'خطای ثبت دلکام' : hasSayanError ? 'خطای ثبت سایان' : 'تایید حسابداری شده'}
                                                        </span>
                                                        <span className={`text-[10px] px-1.5 py-0.5 rounded font-bold ${
                                                            rMode === 'dalkam'
                                                                ? 'bg-teal-100 text-teal-800 dark:bg-teal-950 dark:text-teal-300'
                                                                : rMode === 'both'
                                                                ? 'bg-indigo-100 text-indigo-800 dark:bg-indigo-950 dark:text-indigo-300'
                                                                : 'bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-300'
                                                        }`}>
                                                            {rMode === 'dalkam' ? 'دلکام' : rMode === 'both' ? 'دلکام + سایان' : 'سایان'}
                                                        </span>
                                                        {rec.dalkamRegistered && (
                                                            <span className="text-[10px] px-1.5 py-0.5 rounded font-bold bg-teal-600 text-white font-mono">
                                                                دلکام: سند #{toPersianDigits(rec.dalkamVoucherNo || rec.erpVoucherNo || '-')}
                                                            </span>
                                                        )}
                                                    </div>
                                                    <div className="text-[11px] text-slate-400 mt-0.5 font-mono flex items-center gap-1.5 flex-wrap">
                                                        <span>پشت‌نمره: {toPersianDigits(rec.poshtNomreh || '-')}</span>
                                                        <span>|</span>
                                                        <span className="text-blue-600 dark:text-blue-400 font-bold">رسید: #{toPersianDigits(rec.receiptNo || rec.id)}</span>
                                                        {rec.companyName && (
                                                            <>
                                                                <span>|</span>
                                                                <span className="font-sans font-bold text-teal-700 dark:text-teal-300">{rec.companyName}</span>
                                                            </>
                                                        )}
                                                        {canEditReceipt && (
                                                            <button
                                                                type="button"
                                                                onClick={(e) => {
                                                                    e.stopPropagation();
                                                                    const rStr = normalizeToAsciiDigits(String(rec.receiptNo || rec.id || ''));
                                                                    const pStr = normalizeToAsciiDigits(String(rec.poshtNomreh || rStr));
                                                                    setEditingReceiptNoItem({ id: rec.id, currentNo: rStr, currentPoshtNomreh: pStr });
                                                                    setTempQuickReceiptNo(rStr);
                                                                    setTempQuickPoshtNomreh(pStr);
                                                                    setSyncQuickPoshtNomreh(!rec.poshtNomreh || pStr === rStr);
                                                                }}
                                                                className="p-0.5 text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 rounded transition-colors cursor-pointer"
                                                                title="ویرایش شماره رسید (مثلا: ۱۳۹۹)"
                                                            >
                                                                <Edit3 className="w-3 h-3" />
                                                            </button>
                                                        )}
                                                    </div>
                                                </div>
                                                <span className="font-mono font-black text-xs text-emerald-600 dark:text-emerald-400">
                                                    {toPersianDigits(Number(rec.totalAmount || 0).toLocaleString('fa-IR'))} ریال
                                                </span>
                                            </div>

                                            {hasSayanError && (
                                                <div className="text-[11px] text-rose-800 dark:text-rose-300 bg-rose-100/50 dark:bg-rose-900/30 p-2.5 rounded-xl border border-rose-200 dark:border-rose-900/50 space-y-1">
                                                    <div className="font-bold flex items-center gap-1">
                                                        <AlertCircle className="w-3.5 h-3.5 text-rose-600" />
                                                        <span>خطای بازگشتی از پایگاه‌داده ERP سایان:</span>
                                                    </div>
                                                    <p className="font-mono leading-relaxed break-all text-right select-all">{rec.sayanError}</p>
                                                </div>
                                            )}

                                            {hasDalkamError && (
                                                <div className="text-[11px] text-rose-800 dark:text-rose-300 bg-rose-100/50 dark:bg-rose-900/30 p-2.5 rounded-xl border border-rose-200 dark:border-rose-900/50 space-y-1">
                                                    <div className="font-bold flex items-center gap-1">
                                                        <AlertCircle className="w-3.5 h-3.5 text-rose-600" />
                                                        <span>خطای ثبت در حسابداری دلکام:</span>
                                                    </div>
                                                    <p className="font-mono leading-relaxed break-all text-right select-all">{rec.dalkamError}</p>
                                                </div>
                                            )}

                                            {rec.accountingReview?.note && (
                                                <div className="text-[11px] text-amber-800 dark:text-amber-300 bg-amber-100/60 dark:bg-amber-900/40 p-2 rounded-xl">
                                                    <b>تاییدیه حسابداری:</b> {rec.accountingReview.note}
                                                </div>
                                            )}

                                            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-100 dark:border-slate-800/60 pt-2">
                                                <button
                                                    type="button"
                                                    onClick={() => setSelectedDetailReceipt(rec)}
                                                    className="text-xs text-blue-600 font-bold hover:underline flex items-center gap-1"
                                                >
                                                    <Eye className="w-3.5 h-3.5" />
                                                    <span>مشاهده چک‌ها</span>
                                                </button>

                                                <div className="flex items-center gap-1.5 flex-wrap">
                                                    {/* Void / Cancel to Archive Option */}
                                                    {(isFinancialOrAdmin || isCeoOrAdmin || canEditReceipt || canDeleteReceipt || (rec.createdBy?.id && rec.createdBy.id === currentUser?.id)) && (
                                                        <button
                                                            type="button"
                                                            onClick={() => setCancelModalReceipt({
                                                                receipt: rec,
                                                                reason: (!rec.cheques || rec.cheques.length === 0) ? 'رسید خالی / رد شدن شماره رسید — ارسال به بایگانی' : ''
                                                            })}
                                                            disabled={actionLoading === rec.id}
                                                            className="px-2.5 py-1.5 rounded-xl bg-amber-50 text-amber-800 hover:bg-amber-100 dark:bg-amber-950/40 dark:text-amber-300 border border-amber-200 dark:border-amber-800 text-xs font-bold flex items-center gap-1 cursor-pointer"
                                                            title="ابطال رسید با حفظ شماره و ارسال به بایگانی"
                                                        >
                                                            <Ban className="w-3.5 h-3.5" />
                                                            <span>ابطال</span>
                                                        </button>
                                                    )}

                                                    {/* Delete Draft Option if failed or pending */}
                                                    {canDeleteReceipt && (
                                                        <button
                                                            type="button"
                                                            onClick={() => handleDeleteReceipt(rec.id)}
                                                            className="px-2.5 py-1.5 rounded-xl bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-400 text-xs font-bold"
                                                            title="حذف کامل این رسید پیش‌نویس"
                                                        >
                                                            حذف
                                                        </button>
                                                    )}

                                                    {/* Edit option for authorized users to fix the fields */}
                                                    {canEditReceipt && (
                                                        <button
                                                            type="button"
                                                            onClick={() => setReviewingReceipt(rec)}
                                                            className="px-2.5 py-1.5 rounded-xl bg-amber-100 text-amber-800 hover:bg-amber-200 text-xs font-bold"
                                                            title="اصلاح مشخصات یا مبالغ چک جهت رفع خطا"
                                                        >
                                                            اصلاح و ویرایش
                                                        </button>
                                                    )}

                                                    {isCeoOrAdmin && recPartial ? (
                                                        <button
                                                            type="button"
                                                            onClick={() => handleVerifyAndRepairInSayan(rec.id)}
                                                            disabled={actionLoading === rec.id}
                                                            className="px-3 py-1.5 rounded-xl bg-amber-100 hover:bg-amber-200 text-amber-900 border border-amber-300 font-bold text-xs flex items-center gap-1 shadow-sm"
                                                        >
                                                            {actionLoading === rec.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                                                            <span>بررسی و تکمیل ناقص</span>
                                                        </button>
                                                    ) : isCeoOrAdmin && (
                                                        <>
                                                            {!hasError && (
                                                                <button
                                                                    type="button"
                                                                    onClick={() => handleReject(rec.id)}
                                                                    className="px-2.5 py-1.5 rounded-xl bg-rose-50 text-rose-600 text-xs font-bold hover:bg-rose-100"
                                                                >
                                                                    عدم تایید
                                                                </button>
                                                            )}
                                                            <button
                                                                type="button"
                                                                onClick={() => handleApproveByCeo(rec.id)}
                                                                disabled={actionLoading === rec.id}
                                                                className={`px-3 py-1.5 rounded-xl text-white font-bold text-xs flex items-center gap-1 shadow-md ${
                                                                    rMode === 'dalkam'
                                                                        ? 'bg-teal-600 hover:bg-teal-700 shadow-teal-500/20'
                                                                        : 'bg-emerald-600 hover:bg-emerald-700 shadow-emerald-500/20'
                                                                }`}
                                                            >
                                                                <ShieldCheck className="w-3.5 h-3.5" />
                                                                <span>{approveLabel}</span>
                                                            </button>
                                                        </>
                                                    )}
                                                </div>
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        )}
                    </div>
                </div>
            )}

            {/* Sub-tab 3: PERSAN CALENDAR DUE CHEQUES VIEW */}
            {activeSubTab === 'CALENDAR' && (
                <div className="bg-white/90 dark:bg-slate-900/90 p-5 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-xl space-y-5">
                    <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 dark:border-slate-800 pb-4">
                        <div className="flex items-center gap-3">
                            <div className="w-11 h-11 rounded-2xl bg-gradient-to-tr from-amber-500 to-indigo-600 text-white flex items-center justify-center shadow-md">
                                <CalendarDays className="w-6 h-6" />
                            </div>
                            <div>
                                <h3 className="text-lg font-black text-slate-800 dark:text-slate-100">
                                    تقویم سررسید چک‌ها (سایان ERP) - {sayanCalendarMonthData.monthName} {calYear}
                                </h3>
                                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 font-bold">
                                    نمایش بصری و زمان‌بندی وصول چک‌های ثبت شده در خزانه‌داری
                                </p>
                            </div>
                        </div>

                        {/* Month / Year Selectors */}
                        <div className="flex items-center gap-2 flex-wrap">
                            <button
                                onClick={() => {
                                    if (calMonth === 1) { setCalMonth(12); setCalYear(y => y - 1); }
                                    else setCalMonth(m => m - 1);
                                }}
                                className="p-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200"
                                title="ماه قبل"
                            >
                                <ChevronRight className="w-4 h-4" />
                            </button>

                            <select
                                value={calMonth}
                                onChange={e => setCalMonth(Number(e.target.value))}
                                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-bold text-slate-800 dark:text-slate-200 focus:ring-2 focus:ring-amber-500"
                            >
                                {['فروردین', 'اردیبهشت', 'خرداد', 'تیر', 'مرداد', 'شهریور', 'مهر', 'آبان', 'آذر', 'دی', 'بهمن', 'اسفند'].map((mName, idx) => (
                                    <option key={idx} value={idx + 1}>{mName}</option>
                                ))}
                            </select>

                            <select
                                value={calYear}
                                onChange={e => setCalYear(Number(e.target.value))}
                                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-bold text-slate-800 dark:text-slate-200 focus:ring-2 focus:ring-amber-500"
                            >
                                {[1401, 1402, 1403, 1404, 1405, 1406, 1407].map(y => (
                                    <option key={y} value={y}>{y}</option>
                                ))}
                            </select>

                            <button
                                onClick={() => {
                                    if (calMonth === 12) { setCalMonth(1); setCalYear(y => y + 1); }
                                    else setCalMonth(m => m + 1);
                                }}
                                className="p-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200"
                                title="ماه بعد"
                            >
                                <ChevronLeft className="w-4 h-4" />
                            </button>

                            <button
                                onClick={() => {
                                    const todayParts = getTodayShamsi().split('/');
                                    setCalYear(parseInt(todayParts[0]) || 1404);
                                    setCalMonth(parseInt(todayParts[1]) || 7);
                                }}
                                className="px-3 py-2 rounded-xl bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 hover:bg-amber-200 text-xs font-black transition-all"
                            >
                                امروز
                            </button>
                        </div>
                    </div>

                    {/* KPI Cards */}
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                        <div className="p-3.5 rounded-2xl bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200/60 dark:border-blue-900/40">
                            <p className="text-[10px] text-blue-600 dark:text-blue-400 font-bold">تعداد چک‌های سررسید ماه</p>
                            <p className="text-lg font-black text-blue-900 dark:text-blue-200 mt-1">
                                {toPersianDigits(sayanCalendarMonthData.totalMonthChequesCount)} <span className="text-xs font-normal">فقره</span>
                            </p>
                        </div>
                        <div className="p-3.5 rounded-2xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200/60 dark:border-emerald-900/40">
                            <p className="text-[10px] text-emerald-600 dark:text-emerald-400 font-bold">مجموع مبلغ سررسید ماه</p>
                            <p className="text-lg font-black text-emerald-900 dark:text-emerald-200 mt-1">
                                {toPersianDigits(sayanCalendarMonthData.totalMonthAmount.toLocaleString('fa-IR'))} <span className="text-xs font-normal">ریال</span>
                            </p>
                        </div>
                        <div className="p-3.5 rounded-2xl bg-rose-50/70 dark:bg-rose-950/30 border border-rose-200/60 dark:border-rose-900/40">
                            <p className="text-[10px] text-rose-600 dark:text-rose-400 font-bold">چک‌های سررسید گذشته (معوق)</p>
                            <p className="text-lg font-black text-rose-900 dark:text-rose-200 mt-1">
                                {toPersianDigits(sayanCalendarMonthData.overdueChequesCount)} <span className="text-xs font-normal">فقره</span>
                            </p>
                        </div>
                        <div className="p-3.5 rounded-2xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200/60 dark:border-amber-900/40">
                            <p className="text-[10px] text-amber-600 dark:text-amber-400 font-bold">سررسید‌های امروز</p>
                            <p className="text-lg font-black text-amber-900 dark:text-amber-200 mt-1">
                                {toPersianDigits(sayanCalendarMonthData.todayChequesCount)} <span className="text-xs font-normal">فقره</span>
                            </p>
                        </div>
                    </div>

                    {/* Weekday Grid */}
                    <div className="grid grid-cols-7 gap-1.5 md:gap-2 text-center text-xs font-black text-slate-500 dark:text-slate-400 bg-slate-100/70 dark:bg-slate-800/50 p-2 rounded-2xl">
                        <span>شنبه</span>
                        <span>یکشنبه</span>
                        <span>دوشنبه</span>
                        <span>سه‌شنبه</span>
                        <span>چهارشنبه</span>
                        <span>پنج‌شنبه</span>
                        <span className="text-rose-500">جمعه</span>
                    </div>

                    {/* Days Grid */}
                    <div className="grid grid-cols-7 gap-1.5 md:gap-2">
                        {Array.from({ length: sayanCalendarMonthData.firstDayIndex }).map((_, idx) => (
                            <div key={`empty-${idx}`} className="h-24 md:h-32 rounded-2xl bg-slate-50/40 dark:bg-slate-800/10 border border-slate-100/50 dark:border-slate-800/20 opacity-30" />
                        ))}

                        {Array.from({ length: sayanCalendarMonthData.daysCount }).map((_, idx) => {
                            const dayNum = idx + 1;
                            const dayStr = `${calYear}/${String(calMonth).padStart(2, '0')}/${String(dayNum).padStart(2, '0')}`;
                            const dayCheques = sayanCalendarMonthData.dayChequesMap[dayNum] || [];
                            const isToday = dayStr === getTodayShamsi();
                            const dayTotalAmount = dayCheques.reduce((sum, item) => sum + Number(item.amount || 0), 0);

                            return (
                                <div
                                    key={`day-${dayNum}`}
                                    onClick={() => {
                                        if (dayCheques.length > 0) {
                                            setSayanSelectedDayModal({ day: dayNum, dateStr: dayStr, items: dayCheques });
                                        }
                                    }}
                                    className={`min-h-[100px] md:min-h-[120px] p-1.5 md:p-2 rounded-2xl border transition-all flex flex-col justify-between ${
                                        isToday
                                            ? 'bg-amber-50/90 dark:bg-amber-950/40 border-amber-400 dark:border-amber-600 shadow-md ring-2 ring-amber-400/50'
                                            : dayCheques.length > 0
                                            ? 'bg-white dark:bg-slate-800/90 border-blue-200 dark:border-blue-900/60 shadow-xs hover:border-blue-400 cursor-pointer'
                                            : 'bg-slate-50/50 dark:bg-slate-800/30 border-slate-100 dark:border-slate-800/40'
                                    }`}
                                >
                                    <div className="flex items-center justify-between">
                                        <span className={`w-6 h-6 rounded-lg text-xs font-black flex items-center justify-center ${
                                            isToday 
                                                ? 'bg-amber-500 text-white shadow-xs' 
                                                : 'text-slate-700 dark:text-slate-300'
                                        }`}>
                                            {toPersianDigits(dayNum)}
                                        </span>
                                        {isToday && <span className="text-[9px] font-black text-amber-600 dark:text-amber-400 bg-amber-100 dark:bg-amber-900/60 px-1 rounded">امروز</span>}
                                        {dayCheques.length > 0 && !isToday && (
                                            <span className="text-[9px] font-bold text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-900/40 px-1 rounded">
                                                {toPersianDigits(dayCheques.length)} چک
                                            </span>
                                        )}
                                    </div>

                                    {/* Day Cheque Chips */}
                                    {dayCheques.length > 0 ? (
                                        <div className="space-y-1 my-1 overflow-hidden">
                                            <div className="text-[9px] font-black text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/60 px-1 py-0.5 rounded border border-emerald-200/50 truncate">
                                                {toPersianDigits(dayTotalAmount.toLocaleString('fa-IR'))} ریال
                                            </div>
                                            {dayCheques.slice(0, 2).map((item, cIdx) => (
                                                <div 
                                                    key={cIdx} 
                                                    className="p-1 rounded-lg bg-slate-100 dark:bg-slate-700/80 border border-slate-200/60 dark:border-slate-600 text-[9px] truncate space-y-0.5 hover:bg-blue-50 dark:hover:bg-blue-950/60 transition-colors"
                                                    title={`چک ${item.chequeNumber || '-'} | ${item.bankName || '-'} | ${item.personName || '-'}`}
                                                >
                                                    <div className="font-bold text-slate-800 dark:text-slate-200 truncate flex items-center gap-1">
                                                        <span className="w-1.5 h-1.5 rounded-full bg-blue-500 shrink-0" />
                                                        {item.bankName || 'بانک'} - {toPersianDigits(item.chequeNumber || 'چک')}
                                                    </div>
                                                    <div className="text-slate-500 dark:text-slate-400 truncate">
                                                        {item.personName || 'شخص'}
                                                    </div>
                                                </div>
                                            ))}
                                            {dayCheques.length > 2 && (
                                                <p className="text-[9px] font-bold text-blue-600 dark:text-blue-400 text-center">
                                                    + {toPersianDigits(dayCheques.length - 2)} چک دیگر
                                                </p>
                                            )}
                                        </div>
                                    ) : (
                                        <div className="flex-1 flex items-center justify-center">
                                            <span className="text-[10px] text-slate-300 dark:text-slate-600">-</span>
                                        </div>
                                    )}
                                </div>
                            );
                        })}
                    </div>
                </div>
            )}

            {/* Sub-tab 4: ARCHIVE & REAL SAYAN LIVE INSPECTOR */}
            {activeSubTab === 'ARCHIVE' && (
                <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-4 sm:p-5 shadow-xs space-y-4">
                    {/* Top Row: Search + Sayan Registration Quick Filter + Advanced Filter Toggle + Sort Controls */}
                    <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-4">
                        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 flex-1">
                            <div className="relative flex-1 min-w-[240px]">
                                <input
                                    type="text"
                                    value={searchTerm}
                                    onChange={(e) => setSearchTerm(e.target.value)}
                                    placeholder="جستجوی جامع (تحویل‌دهنده، صاحب چک، شخص ثبت‌شده صیادی، شماره چک، صیاد، رسید، پشت‌نمره، سند)..."
                                    className="w-full min-h-[42px] bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl pr-9 pl-8 py-2 text-xs font-medium outline-none focus:border-emerald-500 transition-colors"
                                />
                                <Search className="w-4 h-4 absolute right-3 top-3 text-slate-400" />
                                {searchTerm && (
                                    <button
                                        type="button"
                                        onClick={() => setSearchTerm('')}
                                        className="absolute left-2.5 top-3 text-slate-400 hover:text-slate-600 cursor-pointer"
                                        title="پاک کردن جستجو"
                                    >
                                        <X className="w-4 h-4" />
                                    </button>
                                )}
                            </div>

                            <button
                                type="button"
                                onClick={() => setShowAdvancedFilters(v => !v)}
                                className={`min-h-[42px] px-3.5 py-2 rounded-xl border text-xs font-black flex items-center justify-center gap-2 transition-all cursor-pointer shrink-0 ${
                                    showAdvancedFilters || activeFilterCount > 0
                                        ? 'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-400 dark:border-emerald-700 text-emerald-700 dark:text-emerald-300'
                                        : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100'
                                }`}
                            >
                                <Filter className="w-4 h-4" />
                                <span>فیلترهای پیشرفته همزمان</span>
                                {activeFilterCount > 0 && (
                                    <span className="px-1.5 py-0.5 rounded-md bg-emerald-600 text-white font-mono text-[10px]">
                                        {toPersianDigits(activeFilterCount)}
                                    </span>
                                )}
                                <ChevronDown className={`w-3.5 h-3.5 transition-transform ${showAdvancedFilters ? 'rotate-180' : ''}`} />
                            </button>

                            {activeFilterCount > 0 && (
                                <button
                                    type="button"
                                    onClick={resetArchiveFilters}
                                    className="min-h-[42px] px-3 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer shrink-0"
                                >
                                    <RotateCcw className="w-3.5 h-3.5" />
                                    <span>پاک کردن فیلترها</span>
                                </button>
                            )}
                        </div>

                        {/* Multi-Parameter Sort Controls */}
                        <div className="flex flex-wrap items-center gap-2">
                            <div className="flex items-center gap-1.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-2.5 py-1.5 min-h-[42px] flex-1 sm:flex-initial">
                                <ArrowUpDown className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                                <span className="text-[11px] font-bold text-slate-500 shrink-0">مرتب‌سازی:</span>
                                <select
                                    value={sortBy}
                                    onChange={(e) => setSortBy(e.target.value as any)}
                                    className="bg-transparent text-xs font-black text-slate-800 dark:text-slate-100 outline-none cursor-pointer flex-1"
                                >
                                    <option value="receiptNo">شماره رسید</option>
                                    <option value="poshtNomreh">شماره پشت‌نمره</option>
                                    <option value="docDate">تاریخ ثبت رسید</option>
                                    <option value="nearestDueDate">تاریخ سررسید (نزدیک‌ترین چک)</option>
                                    <option value="farthestDueDate">تاریخ سررسید (دورترین چک)</option>
                                    <option value="totalAmount">مبلغ کل رسید</option>
                                    <option value="chequeCount">تعداد برگ چک</option>
                                    <option value="personName">نام تحویل‌دهنده (طرف حساب)</option>
                                    <option value="inNameOf">نام صاحب چک (در وجه)</option>
                                    <option value="bankName">بانک صادرکننده</option>
                                    <option value="sayadiRegType">وضعیت ثبت صیادی</option>
                                    <option value="issuerRelation">صاحب چک = تحویل‌دهنده (خود/ثالث)</option>
                                    <option value="sayanStatus">وضعیت ثبت سایان (ثبت‌شده/نشده)</option>
                                </select>
                            </div>

                            <button
                                type="button"
                                onClick={() => setSortDir(d => d === 'asc' ? 'desc' : 'asc')}
                                className="min-h-[42px] px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer shrink-0"
                                title={sortDir === 'asc' ? 'صعودی (تغییر به نزولی)' : 'نزولی (تغییر به صعودی)'}
                            >
                                {sortDir === 'asc' ? <ArrowUp className="w-4 h-4 text-emerald-600" /> : <ArrowDown className="w-4 h-4 text-blue-600" />}
                                <span>{sortDir === 'asc' ? 'صعودی' : 'نزولی'}</span>
                            </button>

                            <button
                                type="button"
                                onClick={() => handleDownloadCartablePdf('ARCHIVE')}
                                disabled={exportingCartablePdf || archiveList.length === 0}
                                className="min-h-[42px] px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white text-xs font-black flex items-center gap-1.5 shadow-xs transition-all cursor-pointer shrink-0"
                                title="خروجی فایل PDF دقیق مطابق با فیلترها و مرتب‌سازی فعلی"
                            >
                                {exportingCartablePdf ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
                                <span>فایل PDF گزارش</span>
                            </button>

                            <button
                                type="button"
                                onClick={() => handlePrintCartableReport('ARCHIVE')}
                                disabled={printingCartableReport || archiveList.length === 0}
                                className="min-h-[42px] px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-black flex items-center gap-1.5 shadow-xs transition-all cursor-pointer shrink-0"
                                title="چاپ مستقیم گزارش مدیریتی مطابق با فیلترها و مرتب‌سازی فعلی"
                            >
                                {printingCartableReport ? <Loader2 className="w-4 h-4 animate-spin" /> : <Printer className="w-4 h-4" />}
                                <span>چاپ گزارش</span>
                            </button>

                            {(() => {
                                const autoRepairableCount = receiptsList.filter(r =>
                                    r.status !== 'CANCELLED' &&
                                    r.registrationTargetMode !== 'dalkam' &&
                                    r.sayanSyncStatus === 'PARTIAL' &&
                                    !((r as any).sayanDuplicateExcess && ((r as any).sayanDuplicateDeleteBlocked || (r as any).sayanDuplicateUnmatchedExtras))
                                ).length;
                                if (autoRepairableCount === 0 || !(isCeoOrAdmin || isFinancialOrAdmin)) return null;
                                return (
                                    <button
                                        type="button"
                                        onClick={handleAutoRepairAllPartials}
                                        disabled={autoRepairingAll}
                                        className="min-h-[42px] px-3 py-2 rounded-xl bg-amber-100 hover:bg-amber-200 dark:bg-amber-950/50 dark:hover:bg-amber-900/60 text-amber-900 dark:text-amber-200 border border-amber-300 dark:border-amber-700 cursor-pointer shrink-0 flex items-center gap-1.5 text-xs font-black disabled:opacity-60"
                                        title="ارسال فوری همه رسیدهای ناقص به صف تکمیل خودکار سایان"
                                    >
                                        {autoRepairingAll ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
                                        <span>تکمیل خودکار ناقص‌ها ({toPersianDigits(autoRepairableCount)})</span>
                                    </button>
                                );
                            })()}

                            <button
                                type="button"
                                onClick={() => fetchReceipts(false, true)}
                                className="min-h-[42px] px-3 py-2 rounded-xl bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-950/40 dark:hover:bg-indigo-900/50 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 cursor-pointer shrink-0 flex items-center gap-1.5 text-xs font-black"
                                title="همگام‌سازی زنده و مستقیم از سرور سایان"
                            >
                                <RefreshCw className={`w-4 h-4 ${loadingReceipts ? 'animate-spin' : ''}`} />
                                <span className="hidden sm:inline">بروزرسانی زنده سایان</span>
                            </button>
                        </div>
                    </div>

                    {/* Quick Sayan / Dalkam Registration & Process Status Filter Strip */}
                    <div className="flex flex-wrap items-center gap-2 text-xs font-bold">
                        <button
                            type="button"
                            onClick={() => { setSayanRegFilter('ALL'); setStatusFilter('ALL'); }}
                            className={`px-3 py-1.5 rounded-xl transition-colors cursor-pointer ${
                                sayanRegFilter === 'ALL' && statusFilter === 'ALL'
                                    ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                            }`}
                        >
                            همه ({toPersianDigits(receiptsList.length)})
                        </button>
                        <button
                            type="button"
                            onClick={() => setSayanRegFilter(v => v === 'REGISTERED' ? 'ALL' : 'REGISTERED')}
                            className={`px-3 py-1.5 rounded-xl transition-colors cursor-pointer ${
                                sayanRegFilter === 'REGISTERED'
                                    ? 'bg-emerald-600 text-white shadow-xs'
                                    : 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200/60 dark:border-emerald-800/60'
                            }`}
                        >
                            ثبت شده در سایان
                        </button>
                        <button
                            type="button"
                            onClick={() => setSayanRegFilter(v => v === 'DALKAM_REGISTERED' ? 'ALL' : 'DALKAM_REGISTERED')}
                            className={`px-3 py-1.5 rounded-xl transition-colors cursor-pointer ${
                                sayanRegFilter === 'DALKAM_REGISTERED'
                                    ? 'bg-teal-600 text-white shadow-xs'
                                    : 'bg-teal-50 dark:bg-teal-950/40 text-teal-700 dark:text-teal-300 border border-teal-200/60 dark:border-teal-800/60'
                            }`}
                        >
                            ثبت شده در دلکام
                        </button>
                        <button
                            type="button"
                            onClick={() => setSayanRegFilter(v => v === 'UNREGISTERED' ? 'ALL' : 'UNREGISTERED')}
                            className={`px-3 py-1.5 rounded-xl transition-colors cursor-pointer ${
                                sayanRegFilter === 'UNREGISTERED'
                                    ? 'bg-rose-600 text-white shadow-xs'
                                    : 'bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border border-rose-200/60 dark:border-rose-800/60'
                            }`}
                        >
                            ثبت نشده
                        </button>
                        <button
                            type="button"
                            onClick={() => setStatusFilter(v => v === 'PENDING_CEO' ? 'ALL' : 'PENDING_CEO')}
                            className={`px-3 py-1.5 rounded-xl transition-colors cursor-pointer ${
                                statusFilter === 'PENDING_CEO'
                                    ? 'bg-amber-600 text-white shadow-xs'
                                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                            }`}
                        >
                            {workflowConfig.requireCeoApproval ? 'منتظر تایید مدیرعامل' : 'آماده ثبت نهایی'}
                        </button>
                        <button
                            type="button"
                            onClick={() => setStatusFilter(v => v === 'PENDING_ACCOUNTING' ? 'ALL' : 'PENDING_ACCOUNTING')}
                            className={`px-3 py-1.5 rounded-xl transition-colors cursor-pointer ${
                                statusFilter === 'PENDING_ACCOUNTING'
                                    ? 'bg-blue-600 text-white shadow-xs'
                                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                            }`}
                        >
                            منتظر تایید حسابداری
                        </button>
                        <button
                            type="button"
                            onClick={() => setStatusFilter(v => v === 'CANCELLED' ? 'ALL' : 'CANCELLED')}
                            className={`px-3 py-1.5 rounded-xl transition-colors cursor-pointer ${
                                statusFilter === 'CANCELLED'
                                    ? 'bg-rose-700 text-white shadow-xs'
                                    : 'bg-rose-50 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300 border border-rose-200/70 dark:border-rose-800/60'
                            }`}
                        >
                            ابطال شده (بایگانی)
                        </button>
                        <button
                            type="button"
                            onClick={() => setIssuerRelationFilter(v => v === 'SELF' ? 'ALL' : 'SELF')}
                            className={`px-3 py-1.5 rounded-xl transition-colors cursor-pointer ${
                                issuerRelationFilter === 'SELF'
                                    ? 'bg-teal-600 text-white shadow-xs'
                                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                            }`}
                        >
                            صاحب چک = تحویل‌دهنده
                        </button>
                        <button
                            type="button"
                            onClick={() => setIssuerRelationFilter(v => v === 'THIRD_PARTY' ? 'ALL' : 'THIRD_PARTY')}
                            className={`px-3 py-1.5 rounded-xl transition-colors cursor-pointer ${
                                issuerRelationFilter === 'THIRD_PARTY'
                                    ? 'bg-indigo-600 text-white shadow-xs'
                                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                            }`}
                        >
                            چک شخص ثالث
                        </button>
                    </div>

                    {/* Collapsible Advanced Simultaneous Multi-Filter Panel */}
                    <AnimatePresence>
                        {showAdvancedFilters && (
                            <motion.div
                                initial={{ opacity: 0, height: 0 }}
                                animate={{ opacity: 1, height: 'auto' }}
                                exit={{ opacity: 0, height: 0 }}
                                className="overflow-hidden"
                            >
                                <div className="p-4 rounded-2xl bg-slate-50/90 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700/80 space-y-4">
                                    <div className="flex items-center justify-between">
                                        <span className="text-xs font-black text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                                            <Sliders className="w-4 h-4 text-emerald-600" />
                                            <span>فیلترهای ترکیبی پیشرفته (امکان فعال‌سازی همزمان تمام فیلترها)</span>
                                        </span>
                                        <span className="text-[11px] text-slate-500">
                                            نتایج مطابق با همه شروط انتخابی نمایش داده می‌شوند
                                        </span>
                                    </div>

                                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                                        {/* 1. Sayan / Dalkam Registration Status */}
                                        <div>
                                            <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                                                وضعیت ثبت در سایان / دلکام
                                            </label>
                                            <select
                                                value={sayanRegFilter}
                                                onChange={(e) => setSayanRegFilter(e.target.value as any)}
                                                className="w-full min-h-[38px] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-2.5 py-1.5 font-bold outline-none focus:border-emerald-500"
                                            >
                                                <option value="ALL">همه وضعیت‌ها</option>
                                                <option value="REGISTERED">ثبت شده در سایان</option>
                                                <option value="DALKAM_REGISTERED">ثبت شده در دلکام</option>
                                                <option value="UNREGISTERED">ثبت نشده</option>
                                                <option value="PROCESSING">در حال ثبت پس‌زمینه</option>
                                                <option value="NEEDS_REREGISTER">سند ۱ (نیازمند اصلاح و ثبت مجدد)</option>
                                            </select>
                                        </div>

                                        {/* 2. Workflow Stage */}
                                        <div>
                                            <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                                                مرحله کارتابل و تایید
                                            </label>
                                            <select
                                                value={statusFilter}
                                                onChange={(e) => setStatusFilter(e.target.value as any)}
                                                className="w-full min-h-[38px] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-2.5 py-1.5 font-bold outline-none focus:border-emerald-500"
                                            >
                                                <option value="ALL">همه مراحل</option>
                                                <option value="PENDING_ACCOUNTING">منتظر تایید حسابداری</option>
                                                <option value="PENDING_CEO">{workflowConfig.requireCeoApproval ? 'منتظر تایید مدیرعامل' : 'آماده ثبت نهایی'}</option>
                                                <option value="REGISTERED_IN_SAYAN">نهایی / ثبت‌شده در سایان</option>
                                                <option value="REGISTERED_IN_DALKAM">نهایی / ثبت‌شده در دلکام</option>
                                                <option value="REJECTED">عودت / رد شده</option>
                                                <option value="CANCELLED">ابطال شده (بایگانی)</option>
                                            </select>
                                        </div>

                                        {/* 2b. Company Filter */}
                                        <div>
                                            <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                                                شرکت مقصد (حسابداری)
                                            </label>
                                            <select
                                                value={companyFilter}
                                                onChange={(e) => setCompanyFilter(e.target.value)}
                                                className="w-full min-h-[38px] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-2.5 py-1.5 font-bold outline-none focus:border-emerald-500"
                                            >
                                                <option value="ALL">همه شرکت‌ها</option>
                                                {companiesList.map(c => (
                                                    <option key={c.id} value={c.id}>{c.name}</option>
                                                ))}
                                            </select>
                                        </div>

                                        {/* 3. Sayadi Registration Status */}
                                        <div>
                                            <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                                                وضعیت ثبت صیادی چک
                                            </label>
                                            <select
                                                value={sayadiRegTypeFilter}
                                                onChange={(e) => setSayadiRegTypeFilter(e.target.value as any)}
                                                className="w-full min-h-[38px] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-2.5 py-1.5 font-bold outline-none focus:border-emerald-500"
                                            >
                                                <option value="ALL">همه حالت‌های صیادی</option>
                                                <option value="company">ثبت به نام شرکت</option>
                                                <option value="person">ثبت به نام شخص</option>
                                                <option value="unregistered">ثبت نشده</option>
                                                <option value="unspecified">تعیین نشده (سوابق قدیمی)</option>
                                            </select>
                                        </div>

                                        {/* 4. Registered Person Name in Sayadi */}
                                        <div>
                                            <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                                                نام شخص ثبت‌شده (در صیاد)
                                            </label>
                                            <input
                                                type="text"
                                                list="archive-registered-person-list"
                                                value={registeredPersonFilter}
                                                onChange={(e) => setRegisteredPersonFilter(e.target.value)}
                                                placeholder="نام شخصی که به نام او ثبت شده..."
                                                className="w-full min-h-[38px] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-2.5 py-1.5 font-medium outline-none focus:border-emerald-500"
                                            />
                                            <datalist id="archive-registered-person-list">
                                                {archiveRegisteredPersonSuggestions.map(n => <option key={n} value={n} />)}
                                            </datalist>
                                        </div>

                                        {/* 5. Customer Self-Issuer vs Third Party */}
                                        <div>
                                            <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                                                نسبت صاحب چک با تحویل‌دهنده
                                            </label>
                                            <select
                                                value={issuerRelationFilter}
                                                onChange={(e) => setIssuerRelationFilter(e.target.value as any)}
                                                className="w-full min-h-[38px] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-2.5 py-1.5 font-bold outline-none focus:border-emerald-500"
                                            >
                                                <option value="ALL">همه (خود مشتری، شخص ثالث و قبلی‌ها)</option>
                                                <option value="SELF">صاحب چک و تحویل‌دهنده یکی است (خود مشتری)</option>
                                                <option value="THIRD_PARTY">چک شخص ثالث (صاحب چک فرد دیگر است)</option>
                                                <option value="UNSPECIFIED">تعیین نشده (سوابق قبلی)</option>
                                            </select>
                                        </div>

                                        {/* 6. Deliverer Name / Counterparty */}
                                        <div>
                                            <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                                                نام تحویل‌دهنده چک / طرف حساب
                                            </label>
                                            <input
                                                type="text"
                                                list="archive-deliverer-list"
                                                value={delivererFilter}
                                                onChange={(e) => setDelivererFilter(e.target.value)}
                                                placeholder="نام یا کد طرف حساب تحویل‌دهنده..."
                                                className="w-full min-h-[38px] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-2.5 py-1.5 font-medium outline-none focus:border-emerald-500"
                                            />
                                            <datalist id="archive-deliverer-list">
                                                {archivePersonSuggestions.map(n => <option key={n} value={n} />)}
                                            </datalist>
                                        </div>

                                        {/* 7. Cheque Owner / In Name Of */}
                                        <div>
                                            <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                                                صاحب چک / صادرکننده (در وجه)
                                            </label>
                                            <input
                                                type="text"
                                                list="archive-innameof-list"
                                                value={inNameOfFilter}
                                                onChange={(e) => setInNameOfFilter(e.target.value)}
                                                placeholder="نام صاحب حساب روی چک..."
                                                className="w-full min-h-[38px] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-2.5 py-1.5 font-medium outline-none focus:border-emerald-500"
                                            />
                                            <datalist id="archive-innameof-list">
                                                {archiveInNameOfSuggestions.map(n => <option key={n} value={n} />)}
                                            </datalist>
                                        </div>

                                        {/* 8. Bank */}
                                        <div>
                                            <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                                                بانک صادرکننده چک
                                            </label>
                                            <select
                                                value={bankFilter}
                                                onChange={(e) => setBankFilter(e.target.value)}
                                                className="w-full min-h-[38px] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-2.5 py-1.5 font-bold outline-none focus:border-emerald-500"
                                            >
                                                <option value="ALL">همه بانک‌ها</option>
                                                {availableArchiveBanks.map(b => (
                                                    <option key={b} value={b}>بانک {b}</option>
                                                ))}
                                            </select>
                                        </div>

                                        {/* 9. Cashbox */}
                                        <div>
                                            <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                                                صندوق دریافت چک
                                            </label>
                                            <select
                                                value={cashboxFilter}
                                                onChange={(e) => setCashboxFilter(e.target.value)}
                                                className="w-full min-h-[38px] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-2.5 py-1.5 font-bold outline-none focus:border-emerald-500"
                                            >
                                                <option value="ALL">همه صندوق‌ها</option>
                                                {cashboxesList.map(box => (
                                                    <option key={box.code} value={box.code}>{box.title} ({toPersianDigits(box.code)})</option>
                                                ))}
                                            </select>
                                        </div>

                                        {/* 10. Cheque Due Date From (Shamsi) */}
                                        <div>
                                            <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                                                سررسید چک از تاریخ (شمسی)
                                            </label>
                                            <div className="relative flex items-center">
                                                <input
                                                    type="text"
                                                    value={dueDateFrom}
                                                    onChange={(e) => setDueDateFrom(normalizeToAsciiDigits(e.target.value))}
                                                    placeholder="مثلاً 1405/01/01"
                                                    className="w-full min-h-[38px] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl pr-2.5 pl-8 py-1.5 font-mono font-bold outline-none focus:border-emerald-500"
                                                />
                                                <div className="absolute left-1.5 top-1.5 z-10">
                                                    <DatePicker
                                                        calendar={persian}
                                                        locale={persian_fa}
                                                        value={dueDateFrom || undefined}
                                                        onChange={(d: any) => {
                                                            const v = normalizeToAsciiDigits(d?.format?.('YYYY/MM/DD'));
                                                            if (v) setDueDateFrom(v);
                                                        }}
                                                        render={(_v: any, openCalendar: any) => (
                                                            <button type="button" onClick={openCalendar} className="p-1 text-emerald-600 hover:bg-slate-100 rounded-lg" title="تقویم">
                                                                <Calendar className="w-3.5 h-3.5" />
                                                            </button>
                                                        )}
                                                    />
                                                </div>
                                            </div>
                                        </div>

                                        {/* 11. Cheque Due Date To (Shamsi) */}
                                        <div>
                                            <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                                                سررسید چک تا تاریخ (شمسی)
                                            </label>
                                            <div className="relative flex items-center">
                                                <input
                                                    type="text"
                                                    value={dueDateTo}
                                                    onChange={(e) => setDueDateTo(normalizeToAsciiDigits(e.target.value))}
                                                    placeholder="مثلاً 1405/12/29"
                                                    className="w-full min-h-[38px] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl pr-2.5 pl-8 py-1.5 font-mono font-bold outline-none focus:border-emerald-500"
                                                />
                                                <div className="absolute left-1.5 top-1.5 z-10">
                                                    <DatePicker
                                                        calendar={persian}
                                                        locale={persian_fa}
                                                        value={dueDateTo || undefined}
                                                        onChange={(d: any) => {
                                                            const v = normalizeToAsciiDigits(d?.format?.('YYYY/MM/DD'));
                                                            if (v) setDueDateTo(v);
                                                        }}
                                                        render={(_v: any, openCalendar: any) => (
                                                            <button type="button" onClick={openCalendar} className="p-1 text-emerald-600 hover:bg-slate-100 rounded-lg" title="تقویم">
                                                                <Calendar className="w-3.5 h-3.5" />
                                                            </button>
                                                        )}
                                                    />
                                                </div>
                                            </div>
                                        </div>

                                        {/* 12. Doc Date From (Shamsi) */}
                                        <div>
                                            <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                                                تاریخ ثبت رسید از (شمسی)
                                            </label>
                                            <div className="relative flex items-center">
                                                <input
                                                    type="text"
                                                    value={docDateFrom}
                                                    onChange={(e) => setDocDateFrom(normalizeToAsciiDigits(e.target.value))}
                                                    placeholder="مثلاً 1405/01/01"
                                                    className="w-full min-h-[38px] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl pr-2.5 pl-8 py-1.5 font-mono font-bold outline-none focus:border-emerald-500"
                                                />
                                                <div className="absolute left-1.5 top-1.5 z-10">
                                                    <DatePicker
                                                        calendar={persian}
                                                        locale={persian_fa}
                                                        value={docDateFrom || undefined}
                                                        onChange={(d: any) => {
                                                            const v = normalizeToAsciiDigits(d?.format?.('YYYY/MM/DD'));
                                                            if (v) setDocDateFrom(v);
                                                        }}
                                                        render={(_v: any, openCalendar: any) => (
                                                            <button type="button" onClick={openCalendar} className="p-1 text-blue-600 hover:bg-slate-100 rounded-lg" title="تقویم">
                                                                <Calendar className="w-3.5 h-3.5" />
                                                            </button>
                                                        )}
                                                    />
                                                </div>
                                            </div>
                                        </div>

                                        {/* 13. Doc Date To (Shamsi) */}
                                        <div>
                                            <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                                                تاریخ ثبت رسید تا (شمسی)
                                            </label>
                                            <div className="relative flex items-center">
                                                <input
                                                    type="text"
                                                    value={docDateTo}
                                                    onChange={(e) => setDocDateTo(normalizeToAsciiDigits(e.target.value))}
                                                    placeholder="مثلاً 1405/12/29"
                                                    className="w-full min-h-[38px] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl pr-2.5 pl-8 py-1.5 font-mono font-bold outline-none focus:border-emerald-500"
                                                />
                                                <div className="absolute left-1.5 top-1.5 z-10">
                                                    <DatePicker
                                                        calendar={persian}
                                                        locale={persian_fa}
                                                        value={docDateTo || undefined}
                                                        onChange={(d: any) => {
                                                            const v = normalizeToAsciiDigits(d?.format?.('YYYY/MM/DD'));
                                                            if (v) setDocDateTo(v);
                                                        }}
                                                        render={(_v: any, openCalendar: any) => (
                                                            <button type="button" onClick={openCalendar} className="p-1 text-blue-600 hover:bg-slate-100 rounded-lg" title="تقویم">
                                                                <Calendar className="w-3.5 h-3.5" />
                                                            </button>
                                                        )}
                                                    />
                                                </div>
                                            </div>
                                        </div>

                                        {/* 14. Min Amount */}
                                        <div>
                                            <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                                                حداقل مبلغ کل (ریال)
                                            </label>
                                            <input
                                                type="text"
                                                inputMode="numeric"
                                                value={minAmountFilter ? Number(normalizeToAsciiDigits(minAmountFilter).replace(/[^\d]/g, '') || 0).toLocaleString('en-US') : ''}
                                                onChange={(e) => setMinAmountFilter(normalizeToAsciiDigits(e.target.value).replace(/[^\d]/g, ''))}
                                                placeholder="از مبلغ..."
                                                className="w-full min-h-[38px] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-2.5 py-1.5 font-mono font-bold outline-none focus:border-emerald-500"
                                            />
                                        </div>

                                        {/* 15. Max Amount */}
                                        <div>
                                            <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                                                حداکثر مبلغ کل (ریال)
                                            </label>
                                            <input
                                                type="text"
                                                inputMode="numeric"
                                                value={maxAmountFilter ? Number(normalizeToAsciiDigits(maxAmountFilter).replace(/[^\d]/g, '') || 0).toLocaleString('en-US') : ''}
                                                onChange={(e) => setMaxAmountFilter(normalizeToAsciiDigits(e.target.value).replace(/[^\d]/g, ''))}
                                                placeholder="تا مبلغ..."
                                                className="w-full min-h-[38px] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-2.5 py-1.5 font-mono font-bold outline-none focus:border-emerald-500"
                                            />
                                        </div>

                                        {/* 16. Sayad ID / Attachment / Source */}
                                        <div className="grid grid-cols-3 gap-1.5 sm:col-span-2 lg:col-span-1">
                                            <div>
                                                <label className="block text-[10px] font-bold text-slate-600 dark:text-slate-300 mb-1 truncate">
                                                    شناسه صیاد
                                                </label>
                                                <select
                                                    value={sayadFilter}
                                                    onChange={(e) => setSayadFilter(e.target.value as any)}
                                                    className="w-full min-h-[38px] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-1.5 py-1.5 text-[11px] font-bold outline-none"
                                                >
                                                    <option value="ALL">همه</option>
                                                    <option value="HAS_SAYAD">دارای صیاد</option>
                                                    <option value="NO_SAYAD">بدون صیاد</option>
                                                </select>
                                            </div>
                                            <div>
                                                <label className="block text-[10px] font-bold text-slate-600 dark:text-slate-300 mb-1 truncate">
                                                    پیوست تصویر
                                                </label>
                                                <select
                                                    value={attachmentFilter}
                                                    onChange={(e) => setAttachmentFilter(e.target.value as any)}
                                                    className="w-full min-h-[38px] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-1.5 py-1.5 text-[11px] font-bold outline-none"
                                                >
                                                    <option value="ALL">همه</option>
                                                    <option value="HAS_ATTACHMENT">دارد</option>
                                                    <option value="NO_ATTACHMENT">ندارد</option>
                                                </select>
                                            </div>
                                            <div>
                                                <label className="block text-[10px] font-bold text-slate-600 dark:text-slate-300 mb-1 truncate">
                                                    منبع رکورد
                                                </label>
                                                <select
                                                    value={sourceFilter}
                                                    onChange={(e) => setSourceFilter(e.target.value as any)}
                                                    className="w-full min-h-[38px] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-1.5 py-1.5 text-[11px] font-bold outline-none"
                                                >
                                                    <option value="ALL">همه</option>
                                                    <option value="APP_DRAFT">سیستم</option>
                                                    <option value="SAYAN_DB">سایان</option>
                                                </select>
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            </motion.div>
                        )}
                    </AnimatePresence>

                    {/* Filtered Summary Strip */}
                    <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
                        <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/80 flex items-center justify-between">
                            <span className="text-slate-500 dark:text-slate-400 font-bold">رسیدهای یافت‌شده</span>
                            <span className="font-mono font-black text-sm text-slate-900 dark:text-white">
                                {toPersianDigits(archiveStats.receiptsCount)} رسید
                            </span>
                        </div>
                        <div className="p-3 rounded-2xl bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200/60 dark:border-blue-800/50 flex items-center justify-between">
                            <span className="text-blue-700 dark:text-blue-300 font-bold">مجموع برگ چک‌ها</span>
                            <span className="font-mono font-black text-sm text-blue-800 dark:text-blue-200">
                                {toPersianDigits(archiveStats.totalCheques)} فقره
                            </span>
                        </div>
                        <div className="p-3 rounded-2xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200/60 dark:border-emerald-800/50 flex items-center justify-between col-span-2 lg:col-span-2">
                            <span className="text-emerald-700 dark:text-emerald-300 font-bold">جمع کل مبلغ فیلترشده</span>
                            <div className="flex items-baseline gap-2 flex-wrap justify-end">
                                <span className="font-mono font-black text-sm text-emerald-700 dark:text-emerald-300">
                                    {toPersianDigits(archiveStats.totalAmount.toLocaleString('fa-IR'))} ریال
                                </span>
                                <span className="text-[11px] font-mono text-emerald-600/80 dark:text-emerald-400/80">
                                    ({toPersianDigits(Math.floor(archiveStats.totalAmount / 10).toLocaleString('fa-IR'))} تومان)
                                </span>
                            </div>
                        </div>
                    </div>

                    {/* Empty State */}
                    {archiveList.length === 0 ? (
                        <div className="py-12 text-center space-y-3 border border-dashed border-slate-200 dark:border-slate-700 rounded-2xl">
                            <Search className="w-8 h-8 text-slate-300 mx-auto" />
                            <p className="text-xs font-bold text-slate-500">
                                با فیلترهای انتخابی فعلی هیچ رسید یا چکی یافت نشد.
                            </p>
                            {activeFilterCount > 0 && (
                                <button
                                    type="button"
                                    onClick={resetArchiveFilters}
                                    className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                                >
                                    <RotateCcw className="w-3.5 h-3.5" />
                                    <span>نمایش همه رسیدها</span>
                                </button>
                            )}
                        </div>
                    ) : (
                        <>
                            {/* Mobile & Android Responsive Card List */}
                            <div className="md:hidden space-y-3">
                                {archiveList.map(r => {
                                    const cheques = r.cheques || [];
                                    const firstCheque = cheques[0];
                                    const selfRel = firstCheque ? resolveChequeSelfIssuer(r, firstCheque) : null;
                                    const regPartial = isPartialSayan(r);
                                    const regInvalidOne = isInvalidSanadOne(r);
                                    const regNeedsFix = isNeedsSayanReregister(r);
                                    const regProcessing = isProcessingSayan(r);
                                    const regDone = isRegisteredInSayan(r);
                                    const dalkamDone = isRegisteredInDalkam(r);
                                    const rMode = r.registrationTargetMode || 'sayan';

                                    return (
                                        <div
                                            key={r.id}
                                            className="p-3.5 rounded-2xl bg-slate-50/80 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700/80 space-y-2.5"
                                        >
                                            <div className="flex items-start justify-between gap-2">
                                                <div className="min-w-0">
                                                    <div className="flex items-center gap-1.5 flex-wrap">
                                                        <span className="font-mono font-black text-xs text-blue-600 dark:text-blue-400">
                                                            {r.receiptNo ? `#${toPersianDigits(r.receiptNo)}` : (r.docNo ? `سند ${toPersianDigits(r.docNo)}` : `#${toPersianDigits(r.id)}`)}
                                                        </span>
                                                        <span className="font-mono text-[11px] font-bold text-amber-600 bg-amber-50 dark:bg-amber-950/60 px-1.5 py-0.5 rounded">
                                                            پشت‌نمره: {toPersianDigits(r.poshtNomreh || '-')}
                                                        </span>
                                                        <span className="font-mono text-[10px] text-slate-400">
                                                            {toPersianDigits(normalizeFilterShamsi(r.docDateShamsi || r.docDate || r.createdAt) || '-')}
                                                        </span>
                                                    </div>
                                                    <div className="font-black text-xs text-slate-900 dark:text-white mt-1 truncate">
                                                        تحویل‌دهنده: {r.personName}
                                                    </div>
                                                    {(r.dalkamCompanyName || r.companyName) && (
                                                        <div className="text-[10px] font-bold text-teal-700 dark:text-teal-300 mt-0.5 truncate">
                                                            شرکت: {r.dalkamCompanyName || r.companyName}
                                                        </div>
                                                    )}
                                                </div>

                                                <div className="text-left shrink-0">
                                                    <div className="font-mono font-black text-xs text-emerald-600 dark:text-emerald-400">
                                                        {toPersianDigits(Number(r.totalAmount || 0).toLocaleString('fa-IR'))} ریال
                                                    </div>
                                                    <div className="text-[10px] text-slate-400 font-mono">
                                                        {toPersianDigits(cheques.length || 1)} برگ چک
                                                    </div>
                                                </div>
                                            </div>

                                            {/* Cheques Summary Badges */}
                                            {cheques.length > 0 && (
                                                <div className="space-y-1.5 bg-white dark:bg-slate-900/90 p-2.5 rounded-xl border border-slate-100 dark:border-slate-800 text-[11px]">
                                                    {cheques.slice(0, 2).map((c, idx) => (
                                                        <div key={idx} className="flex flex-wrap items-center justify-between gap-1.5">
                                                            <span className="font-bold text-slate-700 dark:text-slate-200">
                                                                {c.bankName || 'بانک'} • چک {toPersianDigits(c.chequeNumber || '-')}
                                                            </span>
                                                            <span className="font-mono text-slate-500">
                                                                سررسید: {toPersianDigits(normalizeFilterShamsi(c.dueDate) || '-')}
                                                            </span>
                                                            {c.inNameOf && (
                                                                <span className="text-[10px] text-slate-500 w-full truncate">
                                                                    صاحب چک: {c.inNameOf}
                                                                </span>
                                                            )}
                                                        </div>
                                                    ))}
                                                    {cheques.length > 2 && (
                                                        <div className="text-[10px] text-blue-600 font-bold">
                                                            + {toPersianDigits(cheques.length - 2)} برگ چک دیگر
                                                        </div>
                                                    )}
                                                </div>
                                            )}

                                            {/* Status & Sayadi Badges */}
                                            <div className="flex flex-wrap items-center gap-1.5">
                                                {r.status === 'CANCELLED' ? (
                                                    <span className="px-2 py-0.5 rounded-lg text-[10px] font-black bg-rose-100 text-rose-800 dark:bg-rose-950/70 dark:text-rose-300 border border-rose-300 dark:border-rose-800 inline-flex items-center gap-1">
                                                        <Ban className="w-3 h-3" />
                                                        <span>ابطال شده (بایگانی)</span>
                                                    </span>
                                                ) : regPartial ? (
                                                    <span className="px-2 py-0.5 rounded-lg text-[10px] font-black bg-amber-100 text-amber-900 dark:bg-amber-950/70 dark:text-amber-300 border border-amber-300 inline-flex items-center gap-1">
                                                        <AlertCircle className="w-3 h-3 text-amber-600" />
                                                        <span>ثبت ناقص در سایان (نیازمند تکمیل)</span>
                                                    </span>
                                                ) : regInvalidOne ? (
                                                    <span className="px-2 py-0.5 rounded-lg text-[10px] font-black bg-amber-100 text-amber-900 border border-amber-300">
                                                        سند ۱ (نیازمند ثبت مجدد)
                                                    </span>
                                                ) : regDone ? (
                                                    <span className="px-2 py-0.5 rounded-lg text-[10px] font-black bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 border border-emerald-300">
                                                        ثبت شده در سایان {r.docNo ? `(سند ${toPersianDigits(r.docNo)})` : ''}
                                                    </span>
                                                ) : dalkamDone && rMode === 'dalkam' ? (
                                                    <span className="px-2 py-0.5 rounded-lg text-[10px] font-black bg-teal-100 text-teal-800 dark:bg-teal-950 dark:text-teal-300 border border-teal-300">
                                                        ثبت شده در دلکام (سند #{toPersianDigits(r.dalkamVoucherNo || r.erpVoucherNo || '-')})
                                                    </span>
                                                ) : regProcessing ? (
                                                    <span className="px-2 py-0.5 rounded-lg text-[10px] font-black bg-indigo-100 text-indigo-800 border border-indigo-300">
                                                        در حال ثبت در سایان
                                                    </span>
                                                ) : (
                                                    <span className="px-2 py-0.5 rounded-lg text-[10px] font-black bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300 border border-rose-200">
                                                        {rMode === 'dalkam' ? 'ثبت نشده در دلکام' : 'ثبت نشده در سایان'} ({r.status === 'PENDING_CEO' ? 'آماده ثبت' : r.status === 'REJECTED' ? 'عودت / رد شده' : 'منتظر حسابداری'})
                                                    </span>
                                                )}

                                                {r.status === 'CANCELLED' && r.cancellationInfo?.reason && (
                                                    <span className="text-[10px] text-rose-700 dark:text-rose-300 font-medium w-full truncate">
                                                        دلیل ابطال: {r.cancellationInfo.reason}
                                                    </span>
                                                )}
                                                {r.sayanError && !regDone && r.status !== 'CANCELLED' && (
                                                    <span className="text-[10px] text-rose-600 dark:text-rose-400 font-medium w-full truncate" title={r.sayanError}>
                                                        {r.sayanError}
                                                    </span>
                                                )}

                                                {dalkamDone && rMode !== 'dalkam' && (
                                                    <span className="px-2 py-0.5 rounded-lg text-[10px] font-black bg-teal-100 text-teal-800 dark:bg-teal-950 dark:text-teal-300 border border-teal-300">
                                                        دلکام: سند #{toPersianDigits(r.dalkamVoucherNo || r.erpVoucherNo || '-')}
                                                    </span>
                                                )}

                                                {firstCheque?.registrationType && (
                                                    <span className="px-2 py-0.5 rounded-lg text-[10px] font-bold bg-purple-50 text-purple-700 dark:bg-purple-950/60 dark:text-purple-300 border border-purple-200">
                                                        {getChequeRegistrationLabel(firstCheque.registrationType, firstCheque.registeredPersonName)}
                                                    </span>
                                                )}

                                                {selfRel !== null ? (
                                                    <span className={`px-2 py-0.5 rounded-lg text-[10px] font-bold border ${
                                                        selfRel
                                                            ? 'bg-teal-50 text-teal-700 border-teal-200 dark:bg-teal-950/50 dark:text-teal-300'
                                                            : 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-300'
                                                    }`}>
                                                        {getChequeIssuerLabel(selfRel)}
                                                    </span>
                                                ) : (
                                                    <span className="text-[10px] text-slate-400">نسبت صادرکننده تعیین نشده</span>
                                                )}
                                            </div>

                                            {/* Mobile Action Buttons */}
                                            <div className="flex flex-wrap items-center gap-2 pt-1">
                                                <button
                                                    type="button"
                                                    onClick={() => setSelectedDetailReceipt(r)}
                                                    className="flex-1 min-h-[38px] px-3 py-1.5 rounded-xl bg-blue-600 text-white text-xs font-bold flex items-center justify-center gap-1.5"
                                                >
                                                    <Eye className="w-3.5 h-3.5" />
                                                    <span>جزئیات</span>
                                                </button>
                                                {r.status !== 'CANCELLED' && r.status !== 'REGISTERED_IN_SAYAN' && r.status !== 'REGISTERED_IN_DALKAM' && r.status !== 'PROCESSING_SAYAN' && !regDone && !dalkamDone && (isFinancialOrAdmin || isCeoOrAdmin || canEditReceipt || canDeleteReceipt || (r.createdBy?.id && r.createdBy.id === currentUser?.id)) && (
                                                    <button
                                                        type="button"
                                                        onClick={() => setCancelModalReceipt({
                                                            receipt: r,
                                                            reason: (!r.cheques || r.cheques.length === 0) ? 'رسید خالی / رد شدن شماره رسید — ارسال به بایگانی' : ''
                                                        })}
                                                        disabled={actionLoading === r.id}
                                                        className="min-h-[38px] px-3 py-1.5 rounded-xl bg-rose-50 text-rose-700 border border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800 text-xs font-bold flex items-center justify-center gap-1"
                                                    >
                                                        <Ban className="w-3.5 h-3.5" />
                                                        <span>ابطال</span>
                                                    </button>
                                                )}
                                                {isCeoOrAdmin && r.status !== 'CANCELLED' && rMode !== 'dalkam' && !regPartial && !regDone && (regInvalidOne || r.status === 'PENDING_CEO') && (
                                                    <button
                                                        type="button"
                                                        onClick={() => handleReRegisterInSayan(r.id)}
                                                        disabled={actionLoading === r.id}
                                                        className="flex-1 min-h-[38px] px-3 py-1.5 rounded-xl bg-emerald-600 text-white text-xs font-bold flex items-center justify-center gap-1"
                                                    >
                                                        {actionLoading === r.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Zap className="w-3.5 h-3.5" />}
                                                        <span>ثبت سایان</span>
                                                    </button>
                                                )}
                                                {isCeoOrAdmin && r.status !== 'CANCELLED' && (rMode !== 'sayan' && !dalkamDone && (r.status === 'PENDING_CEO' || !!r.dalkamError)) && (
                                                    <button
                                                        type="button"
                                                        onClick={() => r.status === 'PENDING_CEO' ? handleApproveByCeo(r.id) : handleRegisterInDalkam(r.id)}
                                                        disabled={actionLoading === r.id}
                                                        className="flex-1 min-h-[38px] px-3 py-1.5 rounded-xl bg-teal-600 text-white text-xs font-bold flex items-center justify-center gap-1"
                                                    >
                                                        {actionLoading === r.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ShieldCheck className="w-3.5 h-3.5" />}
                                                        <span>ثبت دلکام</span>
                                                    </button>
                                                )}
                                                {(isCeoOrAdmin || isFinancialOrAdmin) && r.status !== 'CANCELLED' && r.source !== 'SAYAN_DB' && rMode !== 'dalkam' && regPartial && (
                                                    <button
                                                        type="button"
                                                        onClick={() => handleVerifyAndRepairInSayan(r.id)}
                                                        disabled={actionLoading === r.id}
                                                        className="min-h-[44px] px-3 py-1.5 rounded-xl bg-amber-50 text-amber-800 border border-amber-300 dark:bg-amber-950/40 dark:text-amber-200 dark:border-amber-700 text-xs font-bold flex items-center justify-center gap-1"
                                                        title="بررسی زنده چک‌ها در سایان و تکمیل خودکار چک‌های جاافتاده بدون تکرار"
                                                    >
                                                        {actionLoading === r.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                                                        <span>بررسی و تکمیل ناقص</span>
                                                    </button>
                                                )}
                                                {(isCeoOrAdmin || isFinancialOrAdmin) && r.status !== 'CANCELLED' && rMode !== 'dalkam' && regProcessing && (
                                                    <button
                                                        type="button"
                                                        onClick={() => handleRecoverStuckReceipt(r.id)}
                                                        disabled={actionLoading === r.id}
                                                        className="flex-1 min-h-[44px] px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center justify-center gap-1.5 shadow-sm"
                                                        title="بررسی زنده در سایان و رفع گیر وضعیت در حال ثبت بدون ثبت تکراری"
                                                    >
                                                        {actionLoading === r.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                                                        <span>رفع گیر / ثبت سایان</span>
                                                    </button>
                                                )}
                                                {r.archiveCode && String(r.archiveCode) !== '1' && (
                                                    <button
                                                        type="button"
                                                        onClick={() => setInspectingArchiveCode({ archiveCode: r.archiveCode, docNo: r.docNo })}
                                                        className="min-h-[38px] px-3 py-1.5 rounded-xl bg-purple-100 text-purple-800 dark:bg-purple-950 dark:text-purple-200 text-xs font-bold flex items-center justify-center gap-1"
                                                    >
                                                        <Layers className="w-3.5 h-3.5" />
                                                        <span>سند سایان</span>
                                                    </button>
                                                )}
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>

                            {/* Desktop Web Enterprise Table */}
                            <div className="hidden md:block border border-slate-200 dark:border-slate-700 rounded-2xl overflow-x-auto">
                                <table className="w-full text-right text-xs">
                                    <thead className="bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 font-bold border-b border-slate-200 dark:border-slate-700">
                                        <tr>
                                            <th className="px-3 py-3">شماره رسید / تاریخ</th>
                                            <th className="px-3 py-3">پشت‌نمره</th>
                                            <th className="px-3 py-3">تحویل‌دهنده (طرف حساب) / شرکت</th>
                                            <th className="px-3 py-3">مشخصات چک‌ها (بانک / سررسید / صاحب چک)</th>
                                            <th className="px-3 py-3">ثبت صیادی و نسبت صادرکننده</th>
                                            <th className="px-3 py-3">مبلغ کل (ریال)</th>
                                            <th className="px-3 py-3">سند / وضعیت ثبت</th>
                                            <th className="px-3 py-3 text-center">عملیات و استعلام</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                                        {archiveList.map(r => {
                                            const cheques = r.cheques || [];
                                            const firstCheque = cheques[0];
                                            const selfRel = firstCheque ? resolveChequeSelfIssuer(r, firstCheque) : null;
                                            const rMode = r.registrationTargetMode || 'sayan';
                                            const dalkamDone = isRegisteredInDalkam(r);
                                            const regPartial = isPartialSayan(r);
                                            const regInvalidOne = isInvalidSanadOne(r);
                                            const regNeedsFix = isNeedsSayanReregister(r);
                                            const regProcessing = isProcessingSayan(r);
                                            const regDone = isRegisteredInSayan(r);
                                            return (
                                                <tr key={r.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40 align-top">
                                                    <td className="px-3 py-3 font-mono font-bold text-blue-600 dark:text-blue-400">
                                                        <div className="flex items-center gap-1.5">
                                                            <span>{r.receiptNo ? `#${toPersianDigits(r.receiptNo)}` : (r.docNo ? `سند ${toPersianDigits(r.docNo)}` : `#${toPersianDigits(r.id)}`)}</span>
                                                            {canEditReceipt && (
                                                                <button
                                                                    type="button"
                                                                    onClick={(e) => {
                                                                        e.stopPropagation();
                                                                        const rStr = normalizeToAsciiDigits(String(r.receiptNo || r.id || ''));
                                                                        const pStr = normalizeToAsciiDigits(String(r.poshtNomreh || rStr));
                                                                        setEditingReceiptNoItem({ id: r.id, currentNo: rStr, currentPoshtNomreh: pStr });
                                                                        setTempQuickReceiptNo(rStr);
                                                                        setTempQuickPoshtNomreh(pStr);
                                                                        setSyncQuickPoshtNomreh(!r.poshtNomreh || pStr === rStr);
                                                                    }}
                                                                    className="p-1 rounded-md text-slate-400 hover:text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-950/60 transition-colors cursor-pointer"
                                                                    title="ویرایش شماره رسید (مثلا: ۸۴۸)"
                                                                >
                                                                    <Edit3 className="w-3.5 h-3.5" />
                                                                </button>
                                                            )}
                                                        </div>
                                                        <div className="text-[10px] text-slate-400 font-normal mt-0.5">
                                                            {toPersianDigits(normalizeFilterShamsi(r.docDateShamsi || r.docDate || r.createdAt) || '-')}
                                                        </div>
                                                    </td>
                                                    <td className="px-3 py-3 font-mono font-bold text-amber-600">
                                                        {toPersianDigits(r.poshtNomreh || '-')}
                                                    </td>
                                                    <td className="px-3 py-3">
                                                        <div className="font-bold text-slate-800 dark:text-slate-200">{r.personName}</div>
                                                        {r.personCode && (
                                                            <div className="text-[10px] font-mono text-slate-400 mt-0.5">
                                                                کد: {toPersianDigits(r.personCode)}
                                                            </div>
                                                        )}
                                                        {(r.dalkamCompanyName || r.companyName) && (
                                                            <div className="text-[10px] font-bold text-teal-700 dark:text-teal-300 mt-0.5">
                                                                {r.dalkamCompanyName || r.companyName}
                                                            </div>
                                                        )}
                                                    </td>
                                                    <td className="px-3 py-3 min-w-[210px]">
                                                        {cheques.length > 0 ? (
                                                            <div className="space-y-1">
                                                                {cheques.slice(0, 2).map((c, cIdx) => (
                                                                    <div key={cIdx} className="text-[11px] bg-slate-50 dark:bg-slate-800/70 px-2 py-1 rounded-lg border border-slate-200/70 dark:border-slate-700/70">
                                                                        <div className="flex items-center justify-between gap-2">
                                                                            <span className="font-bold text-slate-700 dark:text-slate-200">
                                                                                {c.bankName || '-'} • {toPersianDigits(c.chequeNumber || '-')}
                                                                            </span>
                                                                            <span className="font-mono text-emerald-700 dark:text-emerald-400 font-bold">
                                                                                {toPersianDigits(normalizeFilterShamsi(c.dueDate) || '-')}
                                                                            </span>
                                                                        </div>
                                                                        {c.inNameOf && (
                                                                            <div className="text-[10px] text-slate-500 truncate mt-0.5">
                                                                                صاحب چک: {c.inNameOf}
                                                                            </div>
                                                                        )}
                                                                    </div>
                                                                ))}
                                                                {cheques.length > 2 && (
                                                                    <div className="text-[10px] font-bold text-blue-600">
                                                                        + {toPersianDigits(cheques.length - 2)} برگ چک دیگر ({toPersianDigits(cheques.length)} برگ)
                                                                    </div>
                                                                )}
                                                            </div>
                                                        ) : (
                                                            <span className="text-slate-400">-</span>
                                                        )}
                                                    </td>
                                                    <td className="px-3 py-3">
                                                        <div className="flex flex-col gap-1 items-start">
                                                            {firstCheque?.registrationType ? (
                                                                <span className={`px-2 py-0.5 rounded-md text-[10px] font-black border ${
                                                                    firstCheque.registrationType === 'company'
                                                                        ? 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/60 dark:text-blue-300'
                                                                        : firstCheque.registrationType === 'person'
                                                                        ? 'bg-purple-50 text-purple-700 border-purple-200 dark:bg-purple-950/60 dark:text-purple-300'
                                                                        : 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300'
                                                                }`}>
                                                                    {getChequeRegistrationLabel(firstCheque.registrationType, firstCheque.registeredPersonName)}
                                                                </span>
                                                            ) : (
                                                                <span className="text-[10px] text-slate-400">صیادی تعیین نشده</span>
                                                            )}
                                                            {selfRel !== null ? (
                                                                <span className={`px-2 py-0.5 rounded-md text-[10px] font-bold border ${
                                                                    selfRel
                                                                        ? 'bg-teal-50 text-teal-700 border-teal-200 dark:bg-teal-950/60 dark:text-teal-300'
                                                                        : 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-300'
                                                                }`}>
                                                                    {getChequeIssuerLabel(selfRel)}
                                                                </span>
                                                            ) : (
                                                                <span className="text-[10px] text-slate-400">نسبت صادرکننده تعیین نشده</span>
                                                            )}
                                                        </div>
                                                    </td>
                                                    <td className="px-3 py-3 font-mono font-black text-emerald-600 dark:text-emerald-400 whitespace-nowrap">
                                                        {toPersianDigits(Number(r.totalAmount || 0).toLocaleString('fa-IR'))}
                                                        <div className="text-[10px] font-normal text-slate-400">
                                                            {toPersianDigits(cheques.length || 1)} برگ
                                                        </div>
                                                    </td>
                                                    <td className="px-3 py-3">
                                                        <div className="space-y-1">
                                                            {r.status === 'CANCELLED' ? (
                                                                <>
                                                                    <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300 border border-rose-300 dark:border-rose-800 inline-flex items-center gap-1">
                                                                        <Ban className="w-3 h-3" />
                                                                        <span>ابطال شده (بایگانی)</span>
                                                                    </span>
                                                                    {r.cancellationInfo?.reason && (
                                                                        <div className="text-[10px] text-rose-700 dark:text-rose-300 max-w-[190px] truncate" title={r.cancellationInfo.reason}>
                                                                            {r.cancellationInfo.reason}
                                                                        </div>
                                                                    )}
                                                                </>
                                                            ) : regNeedsFix ? (
                                                                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-300 border border-amber-300 inline-flex items-center gap-1">
                                                                    <AlertCircle className="w-3 h-3 text-amber-600" />
                                                                    <span>{regPartial ? 'ثبت ناقص در سایان (نیازمند تکمیل)' : 'سند ۱ (نیازمند ثبت مجدد)'}</span>
                                                                </span>
                                                            ) : regDone ? (
                                                                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 border border-emerald-300 inline-block">
                                                                    ثبت شده در سایان
                                                                </span>
                                                            ) : dalkamDone && rMode === 'dalkam' ? (
                                                                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black bg-teal-100 text-teal-800 dark:bg-teal-950 dark:text-teal-300 border border-teal-300 inline-block">
                                                                    ثبت شده در دلکام
                                                                </span>
                                                            ) : regProcessing ? (
                                                                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black bg-indigo-100 text-indigo-800 dark:bg-indigo-950 dark:text-indigo-300 border border-indigo-300 inline-flex items-center gap-1 animate-pulse">
                                                                    <Loader2 className="w-3 h-3 animate-spin text-indigo-600" />
                                                                    <span>در حال ثبت سایان</span>
                                                                </span>
                                                            ) : r.status === 'PENDING_CEO' ? (
                                                                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300 border border-amber-300 inline-block">
                                                                    {workflowConfig.requireCeoApproval
                                                                        ? 'منتظر مدیرعامل'
                                                                        : rMode === 'dalkam'
                                                                            ? 'آماده ثبت دلکام'
                                                                            : rMode === 'both'
                                                                                ? 'آماده ثبت دلکام و سایان'
                                                                                : 'آماده ثبت سایان'}
                                                                </span>
                                                            ) : r.status === 'PENDING_ACCOUNTING' ? (
                                                                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300 border border-blue-300 inline-block">
                                                                    منتظر حسابداری
                                                                </span>
                                                            ) : (
                                                                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black bg-rose-100 text-rose-800 inline-block">
                                                                    {r.status === 'REJECTED' ? 'عودت / رد شده' : r.status}
                                                                </span>
                                                            )}
                                                            {r.sayanError && !regDone && r.status !== 'CANCELLED' && (
                                                                <div className="text-[10px] text-rose-600 dark:text-rose-400 max-w-[200px] truncate" title={r.sayanError}>
                                                                    {r.sayanError}
                                                                </div>
                                                            )}
                                                            {r.archiveCode && String(r.archiveCode) !== '1' && (
                                                                <div className="text-[10px] font-mono text-purple-600 font-bold">
                                                                    سند سایان: {toPersianDigits(r.docNo || '-')} ({toPersianDigits(r.archiveCode)})
                                                                </div>
                                                            )}
                                                            {dalkamDone && (
                                                                <div className="text-[10px] font-mono text-teal-700 dark:text-teal-300 font-bold">
                                                                    سند دلکام: #{toPersianDigits(r.dalkamVoucherNo || r.erpVoucherNo || '-')}
                                                                </div>
                                                            )}
                                                        </div>
                                                    </td>
                                                    <td className="px-3 py-3 text-center">
                                                        <div className="flex items-center justify-center gap-1.5">
                                                            <button
                                                                type="button"
                                                                onClick={() => setSelectedDetailReceipt(r)}
                                                                className="p-1.5 rounded-lg text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-950/40 cursor-pointer"
                                                                title="مشاهده جزئیات کامل رسید"
                                                            >
                                                                <Eye className="w-4 h-4" />
                                                            </button>
                                                            {r.status !== 'CANCELLED' && r.status !== 'REGISTERED_IN_SAYAN' && r.status !== 'REGISTERED_IN_DALKAM' && r.status !== 'PROCESSING_SAYAN' && !dalkamDone && (isFinancialOrAdmin || isCeoOrAdmin || canEditReceipt || canDeleteReceipt || (r.createdBy?.id && r.createdBy.id === currentUser?.id)) ? (
                                                                <button
                                                                    type="button"
                                                                    onClick={() => setCancelModalReceipt({
                                                                        receipt: r,
                                                                        reason: (!r.cheques || r.cheques.length === 0) ? 'رسید خالی / رد شدن شماره رسید — ارسال به بایگانی' : ''
                                                                    })}
                                                                    disabled={actionLoading === r.id}
                                                                    className="px-2 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/40 dark:hover:bg-rose-900/50 text-rose-700 dark:text-rose-300 font-bold text-[11px] border border-rose-200 dark:border-rose-800 flex items-center gap-1 shrink-0 cursor-pointer"
                                                                    title="ابطال رسید بدون حذف شماره و نگهداری در بایگانی"
                                                                >
                                                                    <Ban className="w-3.5 h-3.5" />
                                                                    <span>ابطال</span>
                                                                </button>
                                                            ) : null}
                                                            {isCeoOrAdmin && r.status !== 'CANCELLED' && rMode !== 'dalkam' && !regPartial && !regDone && (regInvalidOne || r.status === 'PENDING_CEO') ? (
                                                                <button
                                                                    type="button"
                                                                    onClick={() => handleReRegisterInSayan(r.id)}
                                                                    disabled={actionLoading === r.id}
                                                                    className="px-2.5 py-1 rounded-lg bg-gradient-to-r from-emerald-600 to-teal-700 text-white font-bold text-[11px] border border-emerald-500 shadow-sm flex items-center gap-1 hover:from-emerald-700 hover:to-teal-800 transition-all shrink-0 cursor-pointer"
                                                                    title="ثبت مجدد و دریافت شماره سند و بایگانی واقعی سایان"
                                                                >
                                                                    {actionLoading === r.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Zap className="w-3.5 h-3.5" />}
                                                                    <span>ثبت سایان</span>
                                                                </button>
                                                            ) : null}
                                                            {isCeoOrAdmin && r.status !== 'CANCELLED' && (rMode !== 'sayan' && !dalkamDone && (r.status === 'PENDING_CEO' || !!r.dalkamError)) ? (
                                                                <button
                                                                    type="button"
                                                                    onClick={() => r.status === 'PENDING_CEO' ? handleApproveByCeo(r.id) : handleRegisterInDalkam(r.id)}
                                                                    disabled={actionLoading === r.id}
                                                                    className="px-2.5 py-1 rounded-lg bg-teal-600 hover:bg-teal-700 text-white font-bold text-[11px] shadow-sm flex items-center gap-1 transition-all shrink-0 cursor-pointer"
                                                                    title="ثبت سند و دریافت چک در حسابداری دلکام"
                                                                >
                                                                    {actionLoading === r.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ShieldCheck className="w-3.5 h-3.5" />}
                                                                    <span>ثبت دلکام</span>
                                                                </button>
                                                            ) : null}
                                                            {(isCeoOrAdmin || isFinancialOrAdmin) && r.status !== 'CANCELLED' && r.source !== 'SAYAN_DB' && rMode !== 'dalkam' && regPartial ? (
                                                                <button
                                                                    type="button"
                                                                    onClick={() => handleVerifyAndRepairInSayan(r.id)}
                                                                    disabled={actionLoading === r.id}
                                                                    className="px-2.5 py-1 rounded-lg bg-amber-50 text-amber-800 dark:bg-amber-950/60 dark:text-amber-200 font-bold text-[11px] border border-amber-300 dark:border-amber-700 flex items-center gap-1 hover:bg-amber-100 dark:hover:bg-amber-900/50 transition-colors shrink-0 cursor-pointer"
                                                                    title="بررسی زنده چک‌ها در سایان و تکمیل خودکار چک‌های جاافتاده بدون تکرار"
                                                                >
                                                                    {actionLoading === r.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                                                                    <span>بررسی و تکمیل ناقص</span>
                                                                </button>
                                                            ) : null}
                                                            {(isCeoOrAdmin || isFinancialOrAdmin) && r.status !== 'CANCELLED' && rMode !== 'dalkam' && regProcessing ? (
                                                                <button
                                                                    type="button"
                                                                    onClick={() => handleRecoverStuckReceipt(r.id)}
                                                                    disabled={actionLoading === r.id}
                                                                    className="px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-[11px] border border-indigo-500 shadow-sm flex items-center gap-1 transition-all shrink-0 cursor-pointer"
                                                                    title="بررسی زنده در سایان و رفع گیر وضعیت در حال ثبت بدون ایجاد سند تکراری"
                                                                >
                                                                    {actionLoading === r.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                                                                    <span>رفع گیر / ثبت سایان</span>
                                                                </button>
                                                            ) : null}
                                                            {r.archiveCode && String(r.archiveCode) !== '1' ? (
                                                                <button
                                                                    type="button"
                                                                    onClick={() => setInspectingArchiveCode({ archiveCode: r.archiveCode, docNo: r.docNo })}
                                                                    className="px-2.5 py-1 rounded-lg bg-purple-50 text-purple-700 dark:bg-purple-950 dark:text-purple-300 font-bold text-[11px] border border-purple-200 dark:border-purple-800 flex items-center gap-1 hover:bg-purple-100 cursor-pointer"
                                                                    title="استعلام زنده سند واقعی از جداول سایان"
                                                                >
                                                                    <Layers className="w-3.5 h-3.5" />
                                                                    <span>سند واقعی</span>
                                                                </button>
                                                            ) : null}
                                                        </div>
                                                    </td>
                                                </tr>
                                            );
                                        })}
                                    </tbody>
                                </table>
                            </div>
                        </>
                    )}
                </div>
            )}

            {/* Modals */}
            {inspectingArchiveCode && (
                <RealSayanDocumentModal
                    archiveCode={inspectingArchiveCode.archiveCode}
                    docNo={inspectingArchiveCode.docNo}
                    fiscalYear={fiscalYear}
                    onClose={() => setInspectingArchiveCode(null)}
                />
            )}

            {reviewingReceipt && (
                <AccountingReviewModal
                    receipt={reviewingReceipt}
                    fiscalYear={fiscalYear}
                    onClose={() => setReviewingReceipt(null)}
                    onSaveReview={handleSaveAccountingReview}
                    actionLoading={actionLoading}
                    onApproveByCeo={handleApproveByCeo}
                    currentUser={currentUser}
                    isCeoOrAdmin={isCeoOrAdmin}
                    isFinancialOrAdmin={isFinancialOrAdmin}
                    workflowConfig={workflowConfig}
                    companies={companiesList}
                />
            )}

            {selectedDetailReceipt && (
                <ChequeReceiptDetailModal
                    receipt={selectedDetailReceipt}
                    currentUser={currentUser}
                    onClose={() => setSelectedDetailReceipt(null)}
                    onOpenRealSayanDoc={(arch, doc) => {
                        setSelectedDetailReceipt(null);
                        setInspectingArchiveCode({ archiveCode: arch, docNo: doc });
                    }}
                    onOpenAccountingReview={(rec) => {
                        setSelectedDetailReceipt(null);
                        setReviewingReceipt(rec);
                    }}
                    onApproveAccounting={handleQuickApproveAccounting}
                    onPrintA5={(rec) => {
                        setSelectedDetailReceipt(null);
                        setPrintReceipt(rec);
                        setIsPrintModalOpen(true);
                    }}
                    onApproveByCeo={handleApproveByCeo}
                    onVerifyAndRepairSayan={handleVerifyAndRepairInSayan}
                    onRecoverStuckSayan={handleRecoverStuckReceipt}
                    onRegisterInDalkam={handleRegisterInDalkam}
                    onReject={handleReject}
                    onCancel={handleCancelReceipt}
                    onDelete={handleDeleteReceipt}
                    actionLoading={actionLoading}
                    isFinancialOrAdmin={isFinancialOrAdmin}
                    isCeoOrAdmin={isCeoOrAdmin}
                    canDeleteReceipt={canDeleteReceipt}
                    canEditReceipt={canEditReceipt}
                    workflowConfig={workflowConfig}
                    onUpdateReceipt={async (updated) => {
                        setSelectedDetailReceipt(updated);
                        await fetchReceipts(true);
                        fetchMetaNumbers();
                    }}
                />
            )}

            {/* A5 Landscape Cheque Receipt Print & Preview Modal */}
            {isPrintModalOpen && printReceipt && (
                <A5ChequeReceiptPrintModal
                    receipt={printReceipt}
                    onClose={() => {
                        setIsPrintModalOpen(false);
                        setPrintReceipt(null);
                    }}
                />
            )}

            {/* Standard Touch-Zoomable File Viewer Modal */}
            {previewFile && (
                <FileViewerModal
                    isOpen={!!previewFile}
                    onClose={() => setPreviewFile(null)}
                    fileUrl={resolveImageUrl(previewFile.url || previewFile.fileData || '')}
                    fileName={previewFile.fileName || 'پیش‌نمایش فایل پیوست'}
                />
            )}
            {/* Cheque Workflow & Permissions Settings Modal */}
            <ChequeWorkflowSettingsModal
                isOpen={isWorkflowModalOpen}
                onClose={() => setIsWorkflowModalOpen(false)}
                currentConfig={workflowConfig}
                activeFiscalYear={fiscalYear}
                systemUsers={systemUsersList}
                companies={companiesList}
                onSaveSuccess={(updated) => {
                    setWorkflowConfig(updated);
                    if (updated.defaultCompanyId) {
                        setSelectedCompanyId(updated.defaultCompanyId);
                    }
                    fetchReceipts(true);
                    fetchMetaNumbers();
                }}
            />

            {/* Quick Edit Receipt Number Modal */}
            {editingReceiptNoItem && typeof document !== 'undefined' && createPortal(
                <div 
                    className="fixed inset-0 z-[999999] flex items-center justify-center p-4 bg-slate-950/75 backdrop-blur-xs animate-fade-in"
                    dir="rtl"
                    onClick={() => {
                        if (!savingQuickReceiptNo) setEditingReceiptNoItem(null);
                    }}
                >
                    <div 
                        className="bg-white dark:bg-slate-900 w-full max-w-md rounded-3xl p-6 shadow-2xl border border-slate-200 dark:border-slate-800 space-y-5 animate-scale-in"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3.5">
                            <div className="flex items-center gap-2.5">
                                <div className="w-10 h-10 rounded-2xl bg-blue-100 dark:bg-blue-950 text-blue-600 dark:text-blue-400 flex items-center justify-center">
                                    <Edit3 className="w-5 h-5" />
                                </div>
                                <div>
                                    <h3 className="text-sm font-black text-slate-900 dark:text-white">
                                        ویرایش دستی شماره رسید
                                    </h3>
                                    <p className="text-[11px] text-slate-500">
                                        شماره رسید مورد نظر را وارد نمایید (مثال: ۱۳۹۹)
                                    </p>
                                </div>
                            </div>
                            <button
                                type="button"
                                onClick={() => setEditingReceiptNoItem(null)}
                                disabled={savingQuickReceiptNo}
                                className="p-1.5 rounded-xl text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                            >
                                <X className="w-5 h-5" />
                            </button>
                        </div>

                        <div className="space-y-3">
                            <div>
                                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                                    شماره رسید جدید:
                                </label>
                                <input
                                    type="text"
                                    value={tempQuickReceiptNo}
                                    onChange={(e) => {
                                        const v = e.target.value;
                                        setTempQuickReceiptNo(v);
                                        if (syncQuickPoshtNomreh) {
                                            setTempQuickPoshtNomreh(v);
                                        }
                                    }}
                                    onKeyDown={(e) => {
                                        if (e.key === 'Enter') {
                                            handleUpdateQuickReceiptNo(
                                                editingReceiptNoItem.id,
                                                tempQuickReceiptNo,
                                                syncQuickPoshtNomreh ? tempQuickReceiptNo : tempQuickPoshtNomreh,
                                                syncQuickPoshtNomreh
                                            );
                                        }
                                    }}
                                    autoFocus
                                    placeholder="مثال: 1399"
                                    className="w-full bg-slate-50 dark:bg-slate-800 border-2 border-blue-400 dark:border-blue-600 rounded-2xl px-4 py-3 text-base font-mono font-black text-blue-700 dark:text-blue-300 outline-none focus:bg-white dark:focus:bg-slate-900 transition-all text-center tracking-widest"
                                />
                            </div>

                            <div className="pt-1">
                                <div className="flex items-center justify-between mb-1.5">
                                    <label className="text-xs font-bold text-slate-700 dark:text-slate-300">
                                        شماره پشت‌نمره:
                                    </label>
                                    <label className="flex items-center gap-1.5 text-[11px] font-bold text-amber-600 dark:text-amber-400 cursor-pointer select-none">
                                        <input
                                            type="checkbox"
                                            checked={syncQuickPoshtNomreh}
                                            onChange={(e) => {
                                                const checked = e.target.checked;
                                                setSyncQuickPoshtNomreh(checked);
                                                if (checked) {
                                                    setTempQuickPoshtNomreh(tempQuickReceiptNo);
                                                }
                                            }}
                                            className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                                        />
                                        <span>همگام با شماره رسید</span>
                                    </label>
                                </div>
                                <input
                                    type="text"
                                    value={syncQuickPoshtNomreh ? tempQuickReceiptNo : tempQuickPoshtNomreh}
                                    disabled={syncQuickPoshtNomreh}
                                    onChange={(e) => setTempQuickPoshtNomreh(e.target.value)}
                                    onKeyDown={(e) => {
                                        if (e.key === 'Enter') {
                                            handleUpdateQuickReceiptNo(
                                                editingReceiptNoItem.id,
                                                tempQuickReceiptNo,
                                                syncQuickPoshtNomreh ? tempQuickReceiptNo : tempQuickPoshtNomreh,
                                                syncQuickPoshtNomreh
                                            );
                                        }
                                    }}
                                    placeholder="مثال: 1399"
                                    className={`w-full rounded-2xl px-4 py-2.5 text-sm font-mono font-bold outline-none transition-all text-center tracking-widest border ${
                                        syncQuickPoshtNomreh
                                            ? 'bg-slate-100 dark:bg-slate-800/50 border-slate-200 dark:border-slate-700 text-slate-500 cursor-not-allowed'
                                            : 'bg-amber-50/60 dark:bg-amber-950/30 border-amber-400 dark:border-amber-600 text-amber-700 dark:text-amber-300 focus:bg-white dark:focus:bg-slate-900'
                                    }`}
                                />
                            </div>

                            <p className="text-[11px] text-slate-400 leading-relaxed">
                                این شماره در تمامی اسناد، گزارشات، فایل پرینت A5، شماره پشت‌نمره (در صورت انتخاب) و توالی بعدی فرم جایگزین خواهد شد.
                            </p>
                        </div>

                        <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                            <button
                                type="button"
                                onClick={() => setEditingReceiptNoItem(null)}
                                disabled={savingQuickReceiptNo}
                                className="px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 text-xs font-bold hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                            >
                                انصراف
                            </button>
                            <button
                                type="button"
                                onClick={() => handleUpdateQuickReceiptNo(
                                    editingReceiptNoItem.id,
                                    tempQuickReceiptNo,
                                    syncQuickPoshtNomreh ? tempQuickReceiptNo : tempQuickPoshtNomreh,
                                    syncQuickPoshtNomreh
                                )}
                                disabled={savingQuickReceiptNo}
                                className="px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-md shadow-blue-500/20 cursor-pointer disabled:opacity-50"
                            >
                                {savingQuickReceiptNo ? (
                                    <>
                                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                        <span>در حال ذخیره...</span>
                                    </>
                                ) : (
                                    <>
                                        <Check className="w-3.5 h-3.5" />
                                        <span>ثبت و ذخیره تغییرات</span>
                                    </>
                                )}
                            </button>
                        </div>
                    </div>
                </div>,
                document.body
            )}
            {/* Void / Cancel Receipt to Archive Modal */}
            {cancelModalReceipt && typeof document !== 'undefined' && createPortal(
                <div
                    className="fixed inset-0 z-[999999] flex items-center justify-center p-4 bg-slate-950/75 backdrop-blur-xs animate-fade-in"
                    dir="rtl"
                    onClick={() => {
                        if (actionLoading !== cancelModalReceipt.receipt.id) setCancelModalReceipt(null);
                    }}
                >
                    <div
                        className="bg-white dark:bg-slate-900 w-full max-w-lg rounded-3xl p-5 sm:p-6 shadow-2xl border border-slate-200 dark:border-slate-800 space-y-4 animate-scale-in"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3.5">
                            <div className="flex items-center gap-2.5">
                                <div className="w-10 h-10 rounded-2xl bg-rose-100 dark:bg-rose-950 text-rose-600 dark:text-rose-400 flex items-center justify-center">
                                    <Ban className="w-5 h-5" />
                                </div>
                                <div>
                                    <h3 className="text-sm font-black text-slate-900 dark:text-white">
                                        ابطال رسید #{toPersianDigits(cancelModalReceipt.receipt.receiptNo || cancelModalReceipt.receipt.id)} و ارسال به بایگانی
                                    </h3>
                                    <p className="text-[11px] text-slate-500">
                                        شماره رسید در توالی سیستم محفوظ می‌ماند و از کارتابل خارج می‌گردد
                                    </p>
                                </div>
                            </div>
                            <button
                                type="button"
                                onClick={() => setCancelModalReceipt(null)}
                                disabled={actionLoading === cancelModalReceipt.receipt.id}
                                className="p-1.5 rounded-xl text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                            >
                                <X className="w-5 h-5" />
                            </button>
                        </div>

                        <div className="p-3 rounded-2xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 space-y-1">
                            <div>
                                <b>طرف حساب:</b> {cancelModalReceipt.receipt.personName || '-'} | <b>مبلغ:</b> {toPersianDigits(Number(cancelModalReceipt.receipt.totalAmount || 0).toLocaleString('fa-IR'))} ریال
                            </div>
                            <div className="text-[11px] text-amber-700 dark:text-amber-300">
                                با ابطال این رسید، شماره #{toPersianDigits(cancelModalReceipt.receipt.receiptNo || cancelModalReceipt.receipt.id)} حذف نمی‌شود و به عنوان رسید «ابطال شده» در بایگانی باقی می‌ماند تا خلأ شماره‌گذاری ایجاد نشود.
                            </div>
                        </div>

                        <div className="space-y-2">
                            <span className="block text-xs font-bold text-slate-700 dark:text-slate-300">
                                دلیل ابطال (اختیاری):
                            </span>
                            <div className="flex flex-wrap gap-1.5">
                                {['رسید خالی / ثبت اشتباه', 'رد شدن شماره رسید و ابطال جهت بایگانی', 'تکراری / عدم تحویل چک'].map((preset) => (
                                    <button
                                        key={preset}
                                        type="button"
                                        onClick={() => setCancelModalReceipt(prev => prev ? { ...prev, reason: preset } : null)}
                                        className={`px-2.5 py-1 rounded-xl text-[11px] font-bold border transition-colors cursor-pointer ${
                                            cancelModalReceipt.reason === preset
                                                ? 'bg-rose-600 text-white border-rose-600'
                                                : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-rose-50'
                                        }`}
                                    >
                                        {preset}
                                    </button>
                                ))}
                            </div>
                            <input
                                type="text"
                                value={cancelModalReceipt.reason}
                                onChange={(e) => setCancelModalReceipt(prev => prev ? { ...prev, reason: e.target.value } : null)}
                                placeholder="توضیحات دلیل ابطال رسید..."
                                className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-2xl px-3.5 py-2.5 text-xs font-medium outline-none focus:border-rose-500 text-slate-900 dark:text-slate-100"
                            />
                        </div>

                        <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                            <button
                                type="button"
                                onClick={() => setCancelModalReceipt(null)}
                                disabled={actionLoading === cancelModalReceipt.receipt.id}
                                className="px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 text-xs font-bold hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                            >
                                انصراف
                            </button>
                            <button
                                type="button"
                                onClick={() => handleCancelReceipt(cancelModalReceipt.receipt.id, cancelModalReceipt.reason)}
                                disabled={actionLoading === cancelModalReceipt.receipt.id}
                                className="px-5 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-black flex items-center gap-1.5 shadow-md shadow-rose-500/20 cursor-pointer disabled:opacity-50"
                            >
                                {actionLoading === cancelModalReceipt.receipt.id ? (
                                    <>
                                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                        <span>در حال ابطال...</span>
                                    </>
                                ) : (
                                    <>
                                        <Ban className="w-3.5 h-3.5" />
                                        <span>تایید ابطال و انتقال به بایگانی</span>
                                    </>
                                )}
                            </button>
                        </div>
                    </div>
                </div>,
                document.body
            )}
            {/* Modal showing due cheques for selected day in Sayan Registrations */}
            {sayanSelectedDayModal && (
                <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs animate-fade-in" dir="rtl">
                    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 w-full max-w-2xl rounded-3xl shadow-2xl overflow-hidden flex flex-col max-h-[85vh]">
                        <div className="p-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between bg-gradient-to-r from-amber-500 to-indigo-600 text-white">
                            <div className="flex items-center gap-2">
                                <CalendarDays className="w-5 h-5" />
                                <h3 className="font-black text-sm md:text-base">
                                    چک‌های سررسید شده در تاریخ {sayanSelectedDayModal.dateStr} (خزانه‌داری سایان)
                                </h3>
                            </div>
                            <button 
                                onClick={() => setSayanSelectedDayModal(null)}
                                className="p-1.5 rounded-xl hover:bg-white/20 text-white transition-colors"
                            >
                                <X className="w-4 h-4" />
                            </button>
                        </div>

                        <div className="p-5 overflow-y-auto space-y-3 flex-1">
                            {sayanSelectedDayModal.items.map((item, idx) => (
                                <div key={idx} className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 flex flex-col md:flex-row md:items-center justify-between gap-3">
                                    <div className="space-y-1 min-w-0">
                                        <div className="flex items-center gap-2 flex-wrap">
                                            <span className="px-2 py-0.5 rounded-lg bg-blue-100 dark:bg-blue-900/60 text-blue-700 dark:text-blue-300 font-black text-xs">
                                                {item.bankName || 'بانک'}
                                            </span>
                                            <span className="font-mono font-black text-sm text-slate-800 dark:text-slate-100">
                                                شماره: {toPersianDigits(item.chequeNumber || '---')}
                                            </span>
                                        </div>
                                        <p className="text-xs font-bold text-slate-600 dark:text-slate-300">
                                            طرف حساب: {item.personName || 'نامشخص'}
                                        </p>
                                        <p className="text-xs text-slate-500 dark:text-slate-400">
                                            رسید/سند سایان: #{toPersianDigits(item.docNo || item.receiptId)}
                                        </p>
                                    </div>

                                    <div className="flex items-center gap-3 justify-between md:justify-end border-t md:border-t-0 pt-2 md:pt-0 border-slate-200 dark:border-slate-700">
                                        <span className="text-base font-black text-emerald-600 dark:text-emerald-400 font-mono">
                                            {toPersianDigits(Number(item.amount || 0).toLocaleString('fa-IR'))} ریال
                                        </span>
                                        {item.receiptRecord && (
                                            <button
                                                onClick={() => {
                                                    setSelectedDetailReceipt(item.receiptRecord);
                                                    setSayanSelectedDayModal(null);
                                                }}
                                                className="px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs flex items-center gap-1 shadow-sm"
                                            >
                                                <Eye className="w-3.5 h-3.5" /> جزئیات سند
                                            </button>
                                        )}
                                    </div>
                                </div>
                            ))}
                        </div>

                        <div className="p-4 border-t border-slate-100 dark:border-slate-800 flex justify-end bg-slate-50 dark:bg-slate-800/40">
                            <button
                                onClick={() => setSayanSelectedDayModal(null)}
                                className="px-5 py-2 rounded-xl bg-slate-200 dark:bg-slate-700 text-slate-800 dark:text-slate-200 font-bold text-xs"
                            >
                                بستن
                            </button>
                        </div>
                    </div>
                </div>
            )}

            <SayadiChequeScanModal
                isOpen={showSayadiScanModal}
                rowLabel={scanTargetRowIndex !== null ? `ردیف ${toPersianDigits(scanTargetRowIndex + 1)}` : undefined}
                initialOpenMode={scanInitialMode}
                onClose={() => {
                    setShowSayadiScanModal(false);
                    setScanInitialMode(null);
                    setScanTargetRowIndex(null);
                }}
                onApply={(scanned: SayadiScanApplyPayload) => {
                    const gregorianDue = scanned.dueDateJalali ? fromShamsiStr(scanned.dueDateJalali) : '';
                    const cleanBank = String(scanned.bankName || '').replace(/^بانک\s+/, '').trim();
                    const extraNotes = [
                        scanned.iban ? `شبا: ${scanned.iban}` : '',
                        scanned.qrFallbackUsed ? 'خوانش شناسه صیادی از QR (نیاز به بررسی)' : ''
                    ].filter(Boolean).join(' | ');
                    const targetIdxSnapshot = scanTargetRowIndex;
                    const rowNumLabel = targetIdxSnapshot !== null ? targetIdxSnapshot + 1 : chequeRows.length;
                    const attachFileName = scanned.fileName
                        || `cheque-row${rowNumLabel}-${scanned.serial ? scanned.serial.replace(/\//g, '-') : Date.now()}.jpg`;

                    setChequeRows(prev => {
                        const chosenIdx = (targetIdxSnapshot !== null && targetIdxSnapshot >= 0 && targetIdxSnapshot < prev.length)
                            ? targetIdxSnapshot
                            : prev.findIndex(r => !String(r.chequeNumber || '').trim() && !String(r.sayadId || '').trim() && !r.amount);

                        const baseRow: ChequeItemInput = chosenIdx >= 0
                            ? prev[chosenIdx]
                            : {
                                id: String(Date.now()),
                                chequeNumber: '',
                                sayadId: '',
                                amount: '',
                                dueDate: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
                                bankName: 'سامان',
                                inNameOf: selectedPerson ? selectedPerson.fullName : '',
                                accountNo: '',
                                description: '',
                                registrationType: '',
                                registeredPersonName: '',
                                isCustomerSelfIssuer: false
                            };
                        const updated: ChequeItemInput = {
                            ...baseRow,
                            chequeNumber: scanned.serial || baseRow.chequeNumber,
                            sayadId: scanned.sayadiId || baseRow.sayadId,
                            amount: scanned.amountRial > 0 ? scanned.amountRial : baseRow.amount,
                            dueDate: gregorianDue || baseRow.dueDate,
                            bankName: cleanBank || baseRow.bankName,
                            accountNo: scanned.accountNo || baseRow.accountNo,
                            description: extraNotes
                                ? (baseRow.description ? `${baseRow.description} | ${extraNotes}` : extraNotes)
                                : baseRow.description,
                            attachedImageData: scanned.imageDataUrl || baseRow.attachedImageData,
                            attachedImageName: scanned.imageDataUrl ? attachFileName : baseRow.attachedImageName
                        };
                        if (chosenIdx >= 0) {
                            const copy = [...prev];
                            copy[chosenIdx] = updated;
                            return copy;
                        }
                        return [...prev, updated];
                    });

                    // Also attach the upright cheque photo directly to the receipt's persisted attachments list!
                    if (scanned.imageDataUrl) {
                        const b64Part = scanned.imageDataUrl.includes(',')
                            ? scanned.imageDataUrl.slice(scanned.imageDataUrl.indexOf(',') + 1)
                            : scanned.imageDataUrl;
                        const approxSize = Math.round((b64Part.length * 3) / 4);
                        setAttachments(prev => [
                            ...prev,
                            {
                                id: `scan_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
                                fileName: attachFileName,
                                fileType: 'image/jpeg',
                                fileSize: approxSize,
                                fileData: scanned.imageDataUrl,
                                uploadedAt: new Date().toISOString()
                            }
                        ]);
                    }
                }}
            />

            {previewRowImage && (
                <div
                    className="fixed inset-0 z-[10060] bg-slate-900/75 flex items-center justify-center p-4"
                    onClick={() => setPreviewRowImage(null)}
                    dir="rtl"
                >
                    <div
                        className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-700 max-w-3xl w-full overflow-hidden"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-700 flex items-center justify-between">
                            <span className="text-xs font-bold text-slate-900 dark:text-slate-100 truncate">
                                {previewRowImage.title}
                            </span>
                            <button
                                type="button"
                                onClick={() => setPreviewRowImage(null)}
                                className="p-1 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                            >
                                <X className="w-4 h-4" />
                            </button>
                        </div>
                        <div className="p-3 bg-slate-100 dark:bg-slate-950 flex items-center justify-center">
                            <img
                                src={previewRowImage.url}
                                alt={previewRowImage.title}
                                className="max-h-[75vh] w-auto rounded"
                            />
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default SayanChequeReceiptsTab;
