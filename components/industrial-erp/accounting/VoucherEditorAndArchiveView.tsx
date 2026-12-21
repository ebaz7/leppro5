import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  ArrowDown,
  ArrowUp,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Edit3,
  Eye,
  FilePlus2,
  Filter,
  Keyboard,
  Paperclip,
  Plus,
  Printer,
  Scale,
  Search,
  Sparkles,
  Trash2,
  Wand2,
  X,
  Zap
} from 'lucide-react';
import { User } from '../../../types';
import {
  ErpCompanySummary,
  ErpParty,
  ErpSubViewId,
  ErpSupportingDoc,
  ErpVoucher,
  ErpVoucherLine,
  ErpVoucherType,
  IndustrialErpState,
  getTodayJalali
} from '../types';
import { matchesSearchQuery } from '../erpCodeUtils';
import {
  AutoVoucherCandidate,
  KolAccountSummary,
  PARTY_TYPE_META,
  PostableAccountOption,
  QuickAutoTemplateId,
  STANDARD_IRANIAN_INDUSTRIAL_COA,
  SUPPORTING_DOC_TYPE_META,
  VOUCHER_STATUS_META,
  VOUCHER_TYPE_META,
  buildQuickAutoTemplate,
  exportRowsToCsv,
  filterTafsilsForAccount,
  formatRials,
  formatTomanSubtitle,
  getEffectiveAccountingSettings,
  getKolAccountsForVoucher,
  getPostableAccountsForVoucher,
  getRecommendedTafsilTypesForAccount,
  getTafsilFullPath,
  printVoucherDocument,
  scanPendingAutoVoucherCandidates,
  suggestNextTafsilCode
} from './accountingUtils';
import { ErpOpenDocumentRequest } from '../ErpDocumentInspectorWindow';

interface VoucherEditorAndArchiveViewProps {
  activeSubView: ErpSubViewId;
  selectedCompany: ErpCompanySummary;
  erpState: IndustrialErpState;
  persistErpState: (nextState: IndustrialErpState, toastText?: string) => Promise<void>;
  currentUser: User;
  showToast: (type: 'success' | 'error', text: string) => void;
  editingVoucherId: string | null;
  onStartEditVoucher: (voucherId: string) => void;
  onClearEditingVoucher: () => void;
  openSubViewTab?: (id: ErpSubViewId) => void;
  onOpenDocumentWindow?: (req: ErpOpenDocumentRequest) => void;
}

const VOUCHER_TYPES_ORDER: ErpVoucherType[] = [
  'GENERAL',
  'AUTO_FINANCIAL',
  'PRODUCTION',
  'WAREHOUSE',
  'SALES',
  'PURCHASE',
  'TREASURY',
  'PAYROLL',
  'RETURN',
  'OPENING_CUTOVER',
  'CLOSING',
  'ADJUSTMENT'
];

const QUICK_TEMPLATES: { id: QuickAutoTemplateId; title: string; subtitle: string; hasVat: boolean }[] = [
  { id: 'PURCHASE_RAW_VAT', title: 'خرید مواد اولیه + ارزش افزوده', subtitle: 'بدهکار: موجودی مواد و اعتبار مالیاتی | بستانکار: پرداختنی', hasVat: true },
  { id: 'SALES_PRODUCT_VAT', title: 'فروش محصول + ارزش افزوده', subtitle: 'بدهکار: دریافتنی مشتریان | بستانکار: فروش و مالیات فروش', hasVat: true },
  { id: 'PRODUCTION_ABSORPTION', title: 'جذب بهای تمام‌شده تولید', subtitle: 'بدهکار: کالای ساخته‌شده | بستانکار: مواد، دستمزد و سربار', hasVat: false },
  { id: 'BANK_RECEIPT', title: 'دریافت وجه / واریز بانکی', subtitle: 'بدهکار: نقد و بانک | بستانکار: حساب دریافتنی مشتری', hasVat: false },
  { id: 'BANK_PAYMENT', title: 'پرداخت وجه به تامین‌کننده', subtitle: 'بدهکار: حساب پرداختنی | بستانکار: نقد و بانک', hasVat: false },
  { id: 'OVERHEAD_EXPENSE', title: 'ثبت هزینه سربار و عملیاتی', subtitle: 'بدهکار: سربار ساخت / هزینه | بستانکار: بانک / تنخواه', hasVat: false }
];

function parseNumericInput(raw: string): number {
  const normalized = String(raw || '')
    .replace(/[۰-۹]/g, d => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[^0-9]/g, '');
  return normalized ? Math.max(0, Number(normalized) || 0) : 0;
}

function formatThousandsEn(val: number | undefined | null): string {
  const n = Math.round(Number(val) || 0);
  if (n <= 0) return '';
  return n.toLocaleString('en-US');
}

function createEmptyLine(defaultAccCode = '1101', defaultAccTitle = 'موجودی نقد و بانک‌ها'): ErpVoucherLine {
  return {
    id: `vl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    accountCode: defaultAccCode,
    accountTitle: defaultAccTitle,
    tafziliCode: '',
    tafziliName: '',
    tafziliPath: [],
    debit: 0,
    credit: 0,
    description: ''
  };
}

export const VoucherEditorAndArchiveView: React.FC<VoucherEditorAndArchiveViewProps> = ({
  activeSubView,
  selectedCompany,
  erpState,
  persistErpState,
  currentUser,
  showToast,
  editingVoucherId,
  onStartEditVoucher,
  onClearEditingVoucher,
  openSubViewTab,
  onOpenDocumentWindow
}) => {
  const settings = useMemo(() => getEffectiveAccountingSettings(erpState), [erpState]);
  const activeFiscalYear = erpState.activeFiscalYear || selectedCompany.activeFiscalYear || '1405';
  const isYearLocked = settings.lockedFiscalYears.includes(activeFiscalYear);

  const accounts = useMemo(
    () =>
      [...(erpState.chartOfAccounts || [])].sort((a, b) =>
        String(a.code || '').localeCompare(String(b.code || ''), 'en', { numeric: true })
      ),
    [erpState.chartOfAccounts]
  );

  // Standard Accounting Rule: Leaf postable accounts (Moein + leaf Kol accounts without children) appear in Voucher dropdown, grouped under their General (KOL) account headers!
  const postableAccountOptions = useMemo<PostableAccountOption[]>(
    () => getPostableAccountsForVoucher(accounts),
    [accounts]
  );

  const kolAccountsList = useMemo<KolAccountSummary[]>(
    () => getKolAccountsForVoucher(accounts),
    [accounts]
  );

  const [selectedKolFilter, setSelectedKolFilter] = useState<string>('ALL');

  const postableAccounts = useMemo(
    () => postableAccountOptions.map(o => o.account),
    [postableAccountOptions]
  );

  const postableOptionByCode = useMemo(() => {
    const map = new Map<string, PostableAccountOption>();
    for (const opt of postableAccountOptions) {
      map.set(opt.code, opt);
    }
    return map;
  }, [postableAccountOptions]);

  const handleCompleteStandardKolAndMoein = async () => {
    const existingCodes = new Set(accounts.map(a => String(a.code || '').trim()));
    const missing = STANDARD_IRANIAN_INDUSTRIAL_COA.filter(
      std => !existingCodes.has(String(std.code || '').trim())
    );
    if (missing.length === 0) {
      showToast('success', 'تمام سرفصل‌های گروه، کل و معین استاندارد در این شرکت کامل هستند.');
      return;
    }
    const nextAccounts = [...accounts, ...missing.map(m => ({ ...m }))];
    await persistErpState(
      { ...erpState, chartOfAccounts: nextAccounts },
      `${missing.length} سرفصل گروه، کل و معین استاندارد به کدینگ شرکت اضافه شد.`
    );
  };

  const parties = useMemo(
    () =>
      [...(erpState.parties || [])].sort((a, b) =>
        String(a.code || '').localeCompare(String(b.code || ''), 'en', { numeric: true })
      ),
    [erpState.parties]
  );

  const vouchers = useMemo(() => erpState.vouchers || [], [erpState.vouchers]);

  // --- Voucher Editor State ---
  const [voucherNoInput, setVoucherNoInput] = useState<number>(erpState.nextVoucherNo || 1001);
  const [voucherDate, setVoucherDate] = useState<string>(getTodayJalali());
  const [voucherType, setVoucherType] = useState<ErpVoucherType>('GENERAL');
  const [voucherStatus, setVoucherStatus] = useState<ErpVoucher['status']>('FINALIZED');
  const [archiveCode, setArchiveCode] = useState<string>('');
  const [voucherDesc, setVoucherDesc] = useState<string>('');
  const [voucherRefId, setVoucherRefId] = useState<string>('');
  const [voucherAutoFlag, setVoucherAutoFlag] = useState<boolean>(false);
  const [lines, setLines] = useState<ErpVoucherLine[]>(() => {
    const firstAcc = postableAccounts[0];
    const secondAcc = postableAccounts[1] || firstAcc;
    return [
      createEmptyLine(firstAcc?.code || '1101', firstAcc?.title || 'موجودی نقد و بانک'),
      createEmptyLine(secondAcc?.code || '1102', secondAcc?.title || 'حساب‌های دریافتنی')
    ];
  });
  const [savingVoucher, setSavingVoucher] = useState(false);

  // --- Keyboard-First Single-Screen Combobox & Focus State ---
  const [activeRowIndex, setActiveRowIndex] = useState<number>(0);
  const [openAccountDropdownRow, setOpenAccountDropdownRow] = useState<number | null>(null);
  const [accountQueryByRow, setAccountQueryByRow] = useState<Record<number, string>>({});
  const [accountHighlightIdx, setAccountHighlightIdx] = useState<number>(0);

  const [openTafsilDropdownRow, setOpenTafsilDropdownRow] = useState<number | null>(null);
  const [tafsilQueryByRow, setTafsilQueryByRow] = useState<Record<number, string>>({});
  const [tafsilHighlightIdx, setTafsilHighlightIdx] = useState<number>(0);
  const [showAllTafsilTypesByRow, setShowAllTafsilTypesByRow] = useState<Record<number, boolean>>({});

  // Quick Inline Tafsil Creator Modal/Popover for a specific row
  const [quickTafsilRowIdx, setQuickTafsilRowIdx] = useState<number | null>(null);
  const [quickTafsilName, setQuickTafsilName] = useState<string>('');
  const [quickTafsilType, setQuickTafsilType] = useState<ErpParty['type']>('COST_CENTER');
  const [savingQuickTafsil, setSavingQuickTafsil] = useState<boolean>(false);

  const gridContainerRef = useRef<HTMLDivElement | null>(null);

  const focusField = (fieldId: string) => {
    window.requestAnimationFrame(() => {
      const el = document.getElementById(fieldId) as HTMLInputElement | HTMLSelectElement | null;
      if (el) {
        el.focus();
        if ('select' in el && typeof el.select === 'function' && el.tagName === 'INPUT') {
          el.select();
        }
      }
    });
  };

  // --- Auto-Voucher Panel State (Collapsed by default so Double-Entry Grid is 100% front-and-center on 1 screen) ---
  const [showAutoPanel, setShowAutoPanel] = useState<boolean>(false);
  const [autoPanelTab, setAutoPanelTab] = useState<'PENDING' | 'TEMPLATES'>('PENDING');
  const [tplId, setTplId] = useState<QuickAutoTemplateId>('PURCHASE_RAW_VAT');
  const [tplAmount, setTplAmount] = useState<string>('');
  const [tplVat, setTplVat] = useState<string>('10');
  const [tplParty, setTplParty] = useState<string>('');
  const [tplRef, setTplRef] = useState<string>('');
  const [tplNote, setTplNote] = useState<string>('');

  // --- Archive Filter State ---
  const [archiveTypeFilter, setArchiveTypeFilter] = useState<'ALL' | ErpVoucherType>('ALL');
  const [archiveStatusFilter, setArchiveStatusFilter] = useState<'ALL' | ErpVoucher['status']>('ALL');
  const [archiveSourceFilter, setArchiveSourceFilter] = useState<string>('ALL');
  const [archiveSearch, setArchiveSearch] = useState<string>('');
  const [archiveDateFrom, setArchiveDateFrom] = useState<string>('');
  const [archiveDateTo, setArchiveDateTo] = useState<string>('');
  const [expandedVoucherIds, setExpandedVoucherIds] = useState<Set<string>>(new Set());
  const [confirmDeleteVoucherId, setConfirmDeleteVoucherId] = useState<string | null>(null);
  const [archivePage, setArchivePage] = useState<number>(1);
  const ARCHIVE_PAGE_SIZE = 50;

  // --- Supporting Docs State ---
  const [supSearch, setSupSearch] = useState('');
  const [supTypeFilter, setSupTypeFilter] = useState<'ALL' | ErpSupportingDoc['docType']>('ALL');
  const [supPage, setSupPage] = useState<number>(1);
  const SUP_PAGE_SIZE = 40;
  const [confirmDeleteSupId, setConfirmDeleteSupId] = useState<string | null>(null);

  useEffect(() => {
    setArchivePage(1);
  }, [archiveTypeFilter, archiveStatusFilter, archiveSearch, archiveDateFrom, archiveDateTo, selectedCompany.id]);

  useEffect(() => {
    setSupPage(1);
  }, [supSearch, supTypeFilter, selectedCompany.id]);
  const [supForm, setSupForm] = useState<{
    editingId: string | null;
    docNo: string;
    title: string;
    docType: ErpSupportingDoc['docType'];
    dateJalali: string;
    amountRials: string;
    partyName: string;
    linkedVoucherId: string;
    referenceNo: string;
    notes: string;
  }>({
    editingId: null,
    docNo: '',
    title: '',
    docType: 'INVOICE',
    dateJalali: getTodayJalali(),
    amountRials: '',
    partyName: '',
    linkedVoucherId: '',
    referenceNo: '',
    notes: ''
  });

  // Sync editing voucher when editingVoucherId changes
  useEffect(() => {
    if (!editingVoucherId) {
      setVoucherNoInput(erpState.nextVoucherNo || 1001);
      return;
    }
    const target = vouchers.find(v => v.id === editingVoucherId);
    if (!target) return;
    setVoucherNoInput(target.voucherNo);
    setVoucherDate(target.dateJalali || getTodayJalali());
    setVoucherType(target.type || 'GENERAL');
    setVoucherStatus(target.status || 'FINALIZED');
    setArchiveCode(target.archiveCode || target.supportingDocRef || '');
    setVoucherDesc(target.description || '');
    setVoucherRefId(target.referenceId || '');
    setVoucherAutoFlag(Boolean(target.autoGenerated));
    setLines(
      (target.lines || []).length > 0
        ? target.lines.map(l => ({ ...l }))
        : [createEmptyLine(), createEmptyLine()]
    );
    setAccountQueryByRow({});
    setTafsilQueryByRow({});
  }, [editingVoucherId, vouchers, erpState.nextVoucherNo]);

  // Close open combobox dropdowns when clicking outside
  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      if (gridContainerRef.current && !gridContainerRef.current.contains(e.target as Node)) {
        setOpenAccountDropdownRow(null);
        setOpenTafsilDropdownRow(null);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, []);

  const pendingAutoCandidates = useMemo(
    () => (activeSubView === 'fin_voucher_new' && showAutoPanel ? scanPendingAutoVoucherCandidates(erpState) : []),
    [activeSubView, showAutoPanel, erpState]
  );

  const totals = useMemo(() => {
    const debit = lines.reduce((s, l) => s + (Number(l.debit) || 0), 0);
    const credit = lines.reduce((s, l) => s + (Number(l.credit) || 0), 0);
    const diff = debit - credit;
    return { debit, credit, diff, isBalanced: debit > 0 && Math.abs(diff) < 0.01 };
  }, [lines]);

  const resetEditorForNew = (nextNo?: number) => {
    onClearEditingVoucher();
    setVoucherNoInput(nextNo || erpState.nextVoucherNo || 1001);
    setVoucherDate(getTodayJalali());
    setVoucherType('GENERAL');
    setVoucherStatus('FINALIZED');
    setArchiveCode('');
    setVoucherDesc('');
    setVoucherRefId('');
    setVoucherAutoFlag(false);
    const firstAcc = postableAccounts[0];
    const secondAcc = postableAccounts[1] || firstAcc;
    setLines([
      createEmptyLine(firstAcc?.code || '1101', firstAcc?.title || 'موجودی نقد و بانک'),
      createEmptyLine(secondAcc?.code || '1102', secondAcc?.title || 'حساب‌های دریافتنی')
    ]);
    setAccountQueryByRow({});
    setTafsilQueryByRow({});
    setOpenAccountDropdownRow(null);
    setOpenTafsilDropdownRow(null);
  };

  // --- Voucher Editor Line Helpers ---
  const updateLine = (idx: number, patch: Partial<ErpVoucherLine>) => {
    setLines(prev => prev.map((l, i) => (i === idx ? { ...l, ...patch } : l)));
  };

  const handleAutoBalanceLine = (idx: number) => {
    const otherDebit = lines.reduce((s, l, i) => (i === idx ? s : s + (Number(l.debit) || 0)), 0);
    const otherCredit = lines.reduce((s, l, i) => (i === idx ? s : s + (Number(l.credit) || 0)), 0);
    const diff = otherDebit - otherCredit;
    if (diff > 0) {
      updateLine(idx, { debit: 0, credit: Math.round(diff) });
    } else if (diff < 0) {
      updateLine(idx, { debit: Math.round(Math.abs(diff)), credit: 0 });
    }
  };

  const handleMoveLine = (idx: number, dir: -1 | 1) => {
    const targetIdx = idx + dir;
    if (targetIdx < 0 || targetIdx >= lines.length) return;
    setLines(prev => {
      const next = [...prev];
      const temp = next[idx];
      next[idx] = next[targetIdx];
      next[targetIdx] = temp;
      return next;
    });
  };

  const handleAddRowAndFocus = (afterIndex?: number, inheritDesc?: string) => {
    const defaultAcc = postableAccounts[0];
    const newLine: ErpVoucherLine = {
      ...createEmptyLine(defaultAcc?.code || '1101', defaultAcc?.title || 'موجودی نقد و بانک'),
      description: inheritDesc ?? ''
    };
    const nextRowIdx = typeof afterIndex === 'number' ? afterIndex + 1 : lines.length;
    setLines(prev => {
      if (typeof afterIndex === 'number' && afterIndex < prev.length - 1) {
        const copy = [...prev];
        copy.splice(afterIndex + 1, 0, newLine);
        return copy;
      }
      return [...prev, newLine];
    });
    setActiveRowIndex(nextRowIdx);
    setTimeout(() => {
      focusField(`vch-row-${nextRowIdx}-acc`);
    }, 30);
  };

  const handleSelectAccountForRow = (rowIdx: number, opt: PostableAccountOption) => {
    const currentLine = lines[rowIdx];
    const currentParty = parties.find(
      p => (currentLine?.tafziliCode && p.code === currentLine.tafziliCode) || p.name === currentLine?.tafziliName
    );
    const nextAllowedTypes = new Set(opt.recommendedTafsilMeta.types);
    const shouldClearIncompatibleTafsil =
      currentParty && !showAllTafsilTypesByRow[rowIdx] && !nextAllowedTypes.has(currentParty.type);

    updateLine(rowIdx, {
      accountId: opt.account.id,
      accountCode: opt.code,
      accountTitle: opt.title,
      ...(shouldClearIncompatibleTafsil
        ? { tafziliCode: '', tafziliName: '', tafziliPath: [] }
        : {})
    });
    setAccountQueryByRow(prev => ({ ...prev, [rowIdx]: '' }));
    setOpenAccountDropdownRow(null);
    focusField(`vch-row-${rowIdx}-tafsil`);
  };

  const handleSelectTafsilForRow = (rowIdx: number, party: ErpParty | null, manualName?: string) => {
    if (!party) {
      updateLine(rowIdx, {
        tafziliCode: '',
        tafziliName: manualName !== undefined ? manualName : '',
        tafziliPath: []
      });
    } else {
      const fullPath = getTafsilFullPath(party, parties);
      updateLine(rowIdx, {
        tafziliCode: party.code,
        tafziliName: party.name,
        tafziliPath: fullPath.split(' / '),
        ...(party.type === 'COST_CENTER' ? { costCenterName: party.name } : {})
      });
    }
    setTafsilQueryByRow(prev => ({ ...prev, [rowIdx]: '' }));
    setOpenTafsilDropdownRow(null);
    focusField(`vch-row-${rowIdx}-desc`);
  };

  const handleQuickCreateTafsilForRow = async () => {
    if (quickTafsilRowIdx === null) return;
    const trimmedName = quickTafsilName.trim();
    if (!trimmedName) {
      showToast('error', 'لطفاً نام تفصیل جدید را وارد کنید.');
      return;
    }
    setSavingQuickTafsil(true);
    try {
      const newCode = suggestNextTafsilCode(null, parties);
      const created: ErpParty = {
        id: `pty_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        code: newCode,
        name: trimmedName,
        type: quickTafsilType,
        parentId: null,
        levelDepth: 1,
        isGroup: false,
        isActive: true,
        nationalId: '',
        phone: '',
        city: '',
        creditLimitRials: 0
      };
      const nextParties = [...parties, created];
      await persistErpState(
        { ...erpState, parties: nextParties },
        `تفصیل «${created.code} — ${created.name}» (${PARTY_TYPE_META[created.type]?.label}) تعریف و در ردیف سند انتخاب شد.`
      );
      const targetRow = quickTafsilRowIdx;
      updateLine(targetRow, {
        tafziliCode: created.code,
        tafziliName: created.name,
        tafziliPath: [created.name],
        ...(created.type === 'COST_CENTER' ? { costCenterName: created.name } : {})
      });
      setQuickTafsilRowIdx(null);
      setQuickTafsilName('');
      setOpenTafsilDropdownRow(null);
      focusField(`vch-row-${targetRow}-desc`);
    } finally {
      setSavingQuickTafsil(false);
    }
  };

  const handleSaveVoucher = async (overrideStatus?: ErpVoucher['status']) => {
    if (isYearLocked) {
      showToast('error', `دوره مالی «${activeFiscalYear}» قفل شده است. برای ثبت یا ویرایش، قفل دوره را در تنظیمات باز کنید.`);
      return;
    }

    const statusToSave = overrideStatus || voucherStatus;
    const cleanedLines = lines.filter(
      l => l.accountCode.trim() && ((Number(l.debit) || 0) > 0 || (Number(l.credit) || 0) > 0)
    );

    if (cleanedLines.length < 2) {
      showToast('error', 'سند دوبل باید حداقل شامل ۲ ردیف آرتیکل دارای مبلغ بدهکار یا بستانکار باشد.');
      return;
    }

    // Validate that no Group/Parent account with children was forced in
    for (let i = 0; i < cleanedLines.length; i++) {
      const ln = cleanedLines[i];
      const accObj = accounts.find(a => a.code === ln.accountCode);
      if (accObj && (accObj.level === 'GROUP' || accObj.layerDepth === 1)) {
        showToast(
          'error',
          `ردیف ${i + 1}: سرفصل «${accObj.code} — ${accObj.title}» یک گروه حساب است و طبق اصول حسابداری نمی‌تواند مستقیم در سند ثبت شود. لطفاً حساب معین انتخاب کنید.`
        );
        return;
      }
      if (accObj?.tafsilRequired && !ln.tafziliName?.trim() && !ln.tafziliCode?.trim()) {
        showToast(
          'error',
          `ردیف ${i + 1}: برای حساب «${accObj.code} — ${accObj.title}» انتخاب تفصیل الزامی است.`
        );
        focusField(`vch-row-${i}-tafsil`);
        return;
      }
    }

    const sumD = cleanedLines.reduce((s, l) => s + (Number(l.debit) || 0), 0);
    const sumC = cleanedLines.reduce((s, l) => s + (Number(l.credit) || 0), 0);
    if (statusToSave !== 'DRAFT' && (sumD <= 0 || Math.abs(sumD - sumC) > 0.01)) {
      showToast(
        'error',
        `سند نامتوازن است (اختلاف: ${formatRials(Math.abs(sumD - sumC))} ریال). برای ثبت موقت یا قطعی، جمع بدهکار و بستانکار باید برابر باشند.`
      );
      return;
    }

    const finalNo = Number(voucherNoInput) || erpState.nextVoucherNo || 1001;
    const dupNo = vouchers.find(v => v.voucherNo === finalNo && v.id !== editingVoucherId);
    if (dupNo) {
      showToast('error', `شماره سند #${finalNo} قبلاً در بایگانی ثبت شده است. لطفاً شماره دیگری انتخاب کنید.`);
      return;
    }

    setSavingVoucher(true);
    try {
      if (editingVoucherId) {
        const existing = vouchers.find(v => v.id === editingVoucherId);
        if (!existing) return;
        const updated: ErpVoucher = {
          ...existing,
          voucherNo: finalNo,
          dateJalali: voucherDate.trim() || getTodayJalali(),
          fiscalYear: existing.fiscalYear || activeFiscalYear,
          type: voucherType,
          status: statusToSave,
          archiveCode: archiveCode.trim() || undefined,
          description: voucherDesc.trim() || cleanedLines[0]?.description || `سند حسابداری #${finalNo}`,
          referenceId: voucherRefId || existing.referenceId,
          autoGenerated: voucherAutoFlag,
          updatedAt: Date.now(),
          updatedBy: currentUser.fullName,
          lines: cleanedLines
        };
        const nextVouchers = vouchers.map(v => (v.id === existing.id ? updated : v));
        const nextNo = Math.max(erpState.nextVoucherNo || 1001, finalNo + 1);
        await persistErpState(
          { ...erpState, vouchers: nextVouchers, nextVoucherNo: nextNo },
          `سند حسابداری #${finalNo} با موفقیت ویرایش شد.`
        );
        resetEditorForNew(nextNo);
      } else {
        const created: ErpVoucher = {
          id: `vch_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          voucherNo: finalNo,
          archiveCode: archiveCode.trim() || undefined,
          dateJalali: voucherDate.trim() || getTodayJalali(),
          fiscalYear: activeFiscalYear,
          type: voucherType,
          status: statusToSave,
          description: voucherDesc.trim() || cleanedLines[0]?.description || `سند حسابداری #${finalNo}`,
          referenceId: voucherRefId || undefined,
          autoGenerated: voucherAutoFlag,
          createdBy: currentUser.fullName,
          createdAt: Date.now(),
          lines: cleanedLines
        };
        const nextNo = Math.max(erpState.nextVoucherNo || 1001, finalNo + 1);
        await persistErpState(
          { ...erpState, vouchers: [created, ...vouchers], nextVoucherNo: nextNo },
          `سند حسابداری #${finalNo} (${VOUCHER_STATUS_META[statusToSave].label}) ثبت شد.`
        );
        resetEditorForNew(nextNo);
      }
    } finally {
      setSavingVoucher(false);
    }
  };

  // --- Auto-Voucher Actions ---
  const handleLoadCandidateIntoEditor = (cand: AutoVoucherCandidate) => {
    onClearEditingVoucher();
    setVoucherNoInput(erpState.nextVoucherNo || 1001);
    setVoucherDate(cand.dateJalali || getTodayJalali());
    setVoucherType(cand.voucherType);
    setVoucherStatus('FINALIZED');
    setArchiveCode(cand.sourceDocNo);
    setVoucherDesc(cand.title);
    setVoucherRefId(cand.sourceId);
    setVoucherAutoFlag(true);
    setLines(cand.lines.map(l => ({ ...l })));
    setShowAutoPanel(false);
    showToast('success', `آرتیکل‌های دوبل «${cand.title}» جهت بررسی در فرم سند بارگذاری شد.`);
  };

  const handlePostSingleCandidate = async (cand: AutoVoucherCandidate) => {
    if (isYearLocked) {
      showToast('error', `دوره مالی «${activeFiscalYear}» قفل است.`);
      return;
    }
    const vNo = erpState.nextVoucherNo || 1001;
    const created: ErpVoucher = {
      id: `vch_auto_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      voucherNo: vNo,
      archiveCode: cand.sourceDocNo,
      dateJalali: cand.dateJalali || getTodayJalali(),
      fiscalYear: activeFiscalYear,
      type: cand.voucherType,
      status: 'FINALIZED',
      description: cand.title,
      referenceId: cand.sourceId,
      sourceModule: cand.sourceModule,
      autoGenerated: true,
      createdBy: currentUser.fullName,
      createdAt: Date.now(),
      lines: cand.lines
    };
    await persistErpState(
      { ...erpState, vouchers: [created, ...vouchers], nextVoucherNo: vNo + 1 },
      `سند اتوماتیک #${vNo} بابت «${cand.sourceDocNo}» صادر و در بایگانی ثبت شد.`
    );
  };

  const handlePostAllPendingCandidates = async () => {
    if (isYearLocked) {
      showToast('error', `دوره مالی «${activeFiscalYear}» قفل است.`);
      return;
    }
    if (pendingAutoCandidates.length === 0) return;
    let nextNo = erpState.nextVoucherNo || 1001;
    const createdList: ErpVoucher[] = pendingAutoCandidates.map((cand, idx) => {
      const vNo = nextNo++;
      return {
        id: `vch_auto_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 4)}`,
        voucherNo: vNo,
        archiveCode: cand.sourceDocNo,
        dateJalali: cand.dateJalali || getTodayJalali(),
        fiscalYear: activeFiscalYear,
        type: cand.voucherType,
        status: 'FINALIZED',
        description: cand.title,
        referenceId: cand.sourceId,
        sourceModule: cand.sourceModule,
        autoGenerated: true,
        createdBy: currentUser.fullName,
        createdAt: Date.now() + idx,
        lines: cand.lines
      };
    });

    await persistErpState(
      { ...erpState, vouchers: [...createdList.reverse(), ...vouchers], nextVoucherNo: nextNo },
      `${createdList.length} سند اتوماتیک مالی به‌صورت یکجا صادر و ثبت شد.`
    );
  };

  const handleApplyQuickTemplate = () => {
    const amt = Number(tplAmount) || 0;
    if (amt <= 0) {
      showToast('error', 'لطفاً مبلغ پایه سند را بزرگ‌تر از صفر وارد کنید.');
      return;
    }
    const built = buildQuickAutoTemplate(
      tplId,
      {
        amount: amt,
        vatPercent: Number(tplVat) || 0,
        partyName: tplParty,
        bankOrLineName: tplRef,
        note: tplNote
      },
      erpState
    );
    onClearEditingVoucher();
    setVoucherType(built.type);
    setVoucherDesc(built.description);
    setVoucherAutoFlag(true);
    setLines(built.lines);
    setShowAutoPanel(false);
    showToast('success', 'آرتیکل‌های دوبل از الگوی اتوماتیک تولید و تراز شدند.');
  };

  // --- Archive Actions ---
  const voucherCountsByType = useMemo(() => {
    const map: Record<string, number> = { ALL: vouchers.length };
    for (const v of vouchers) {
      map[v.type] = (map[v.type] || 0) + 1;
    }
    return map;
  }, [vouchers]);

  const availableSourceModules = useMemo(() => {
    const map = new Map<string, number>();
    for (const v of vouchers) {
      const lbl = (v.sourceModuleLabel || '').trim();
      if (lbl) map.set(lbl, (map.get(lbl) || 0) + 1);
    }
    return Array.from(map.entries())
      .map(([label, count]) => ({ label, count }))
      .sort((a, b) => b.count - a.count);
  }, [vouchers]);

  const filteredVouchers = useMemo(() => {
    const q = archiveSearch.trim();
    return [...vouchers]
      .filter(v => {
        if (archiveTypeFilter !== 'ALL' && v.type !== archiveTypeFilter) return false;
        if (archiveStatusFilter !== 'ALL' && v.status !== archiveStatusFilter) return false;
        if (archiveSourceFilter !== 'ALL' && (v.sourceModuleLabel || '') !== archiveSourceFilter) return false;
        if (archiveDateFrom && v.dateJalali && v.dateJalali < archiveDateFrom) return false;
        if (archiveDateTo && v.dateJalali && v.dateJalali > archiveDateTo) return false;
        if (q) {
          const lineFields = (v.lines || []).flatMap(l => [
            l.accountCode,
            l.accountTitle,
            l.tafziliName,
            l.trackingNo,
            l.description
          ]);
          return matchesSearchQuery(q, [
            v.voucherNo,
            v.description,
            v.archiveCode,
            v.subCode,
            v.dateJalali,
            v.sourceModuleLabel,
            v.sayanVoucherTypeLabel,
            v.createdBy,
            ...lineFields
          ]);
        }
        return true;
      })
      .sort((a, b) => (b.voucherNo || 0) - (a.voucherNo || 0));
  }, [vouchers, archiveTypeFilter, archiveStatusFilter, archiveSourceFilter, archiveDateFrom, archiveDateTo, archiveSearch]);

  const archiveSummary = useMemo(() => {
    let totalDebit = 0;
    let totalCredit = 0;
    let autoCount = 0;
    for (const v of filteredVouchers) {
      if (v.autoGenerated || v.type === 'AUTO_FINANCIAL') autoCount++;
      for (const l of v.lines || []) {
        totalDebit += Number(l.debit) || 0;
        totalCredit += Number(l.credit) || 0;
      }
    }
    return { count: filteredVouchers.length, totalDebit, totalCredit, autoCount };
  }, [filteredVouchers]);

  const handleChangeVoucherStatus = async (voucher: ErpVoucher, nextStatus: ErpVoucher['status']) => {
    if (isYearLocked) {
      showToast('error', `دوره مالی «${activeFiscalYear}» قفل است.`);
      return;
    }
    if (nextStatus !== 'DRAFT') {
      const sumD = (voucher.lines || []).reduce((s, l) => s + (Number(l.debit) || 0), 0);
      const sumC = (voucher.lines || []).reduce((s, l) => s + (Number(l.credit) || 0), 0);
      if (sumD <= 0 || Math.abs(sumD - sumC) > 0.01) {
        showToast('error', 'سند نامتوازن را نمی‌توان به وضعیت موقت یا قطعی تغییر داد.');
        return;
      }
    }
    const nextVouchers = vouchers.map(v =>
      v.id === voucher.id
        ? { ...v, status: nextStatus, updatedAt: Date.now(), updatedBy: currentUser.fullName }
        : v
    );
    await persistErpState(
      { ...erpState, vouchers: nextVouchers },
      `وضعیت سند #${voucher.voucherNo} به «${VOUCHER_STATUS_META[nextStatus].label}» تغییر یافت.`
    );
  };

  const handleDuplicateVoucher = (voucher: ErpVoucher) => {
    onClearEditingVoucher();
    setVoucherNoInput(erpState.nextVoucherNo || 1001);
    setVoucherDate(getTodayJalali());
    setVoucherType(voucher.type);
    setVoucherStatus('TEMPORARY');
    setArchiveCode('');
    setVoucherDesc(`کپی از سند #${voucher.voucherNo} — ${voucher.description}`);
    setVoucherRefId('');
    setVoucherAutoFlag(false);
    setLines(
      (voucher.lines || []).map((l, idx) => ({
        ...l,
        id: `vl_dup_${Date.now()}_${idx}`
      }))
    );
    if (openSubViewTab) openSubViewTab('fin_voucher_new');
    showToast('success', `سند #${voucher.voucherNo} جهت ویرایش و ثبت جدید کپی شد.`);
  };

  const handleDeleteVoucher = async (voucher: ErpVoucher) => {
    if (isYearLocked) {
      showToast('error', `دوره مالی «${activeFiscalYear}» قفل است و امکان حذف سند وجود ندارد.`);
      return;
    }
    if (voucher.status === 'FINALIZED' && !settings.allowEditFinalizedVoucher) {
      showToast('error', 'طبق تنظیمات حسابداری، حذف سند قطعی مسدود است. ابتدا سند را به موقت تغییر دهید یا تنظیمات را باز کنید.');
      return;
    }
    const nextVouchers = vouchers.filter(v => v.id !== voucher.id);
    await persistErpState(
      { ...erpState, vouchers: nextVouchers },
      `سند حسابداری #${voucher.voucherNo} از بایگانی حذف شد.`
    );
    setConfirmDeleteVoucherId(null);
    if (editingVoucherId === voucher.id) onClearEditingVoucher();
  };

  // --- Supporting Docs CRUD ---
  const supportingDocs = settings.supportingDocs || [];

  const filteredSupportingDocs = useMemo(() => {
    const q = supSearch.trim();
    return supportingDocs
      .filter(d => {
        if (supTypeFilter !== 'ALL' && d.docType !== supTypeFilter) return false;
        if (q) {
          return matchesSearchQuery(q, [
            d.docNo,
            d.title,
            d.partyName,
            d.referenceNo,
            d.linkedVoucherNo,
            d.notes
          ]);
        }
        return true;
      })
      .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  }, [supportingDocs, supTypeFilter, supSearch]);

  const persistSupportingDocs = async (nextDocs: ErpSupportingDoc[], toastText: string) => {
    await persistErpState(
      {
        ...erpState,
        cutoverConfig: {
          ...(erpState.cutoverConfig || {
            stage1FactoryWarehouseActive: true,
            stage2TehranPricingInvoiceActive: true,
            stage3PaymentOrdersAutoVoucherActive: false,
            lastSayanBarcodeSyncAt: null,
            lastSayanBarcodeSyncCount: 0,
            lastTrialBalanceCutoffDate: '',
            lastTrialBalanceImportAt: null,
            defaultPaymentBankAccountCode: '110101',
            defaultReceivableAccountCode: '110201',
            defaultPayableAccountCode: '210101'
          }),
          accountingSettings: {
            ...settings,
            supportingDocs: nextDocs
          }
        }
      },
      toastText
    );
  };

  const handleSaveSupportingDoc = async () => {
    if (!supForm.title.trim()) {
      showToast('error', 'عنوان سند مثبته الزامی است.');
      return;
    }
    const linked = supForm.linkedVoucherId
      ? vouchers.find(v => v.id === supForm.linkedVoucherId)
      : undefined;

    if (supForm.editingId) {
      const nextDocs = supportingDocs.map(d =>
        d.id === supForm.editingId
          ? {
              ...d,
              docNo: supForm.docNo.trim() || d.docNo,
              title: supForm.title.trim(),
              docType: supForm.docType,
              dateJalali: supForm.dateJalali.trim() || getTodayJalali(),
              amountRials: Number(supForm.amountRials) || 0,
              partyName: supForm.partyName.trim() || undefined,
              linkedVoucherId: linked?.id,
              linkedVoucherNo: linked?.voucherNo,
              referenceNo: supForm.referenceNo.trim() || undefined,
              notes: supForm.notes.trim() || undefined
            }
          : d
      );
      await persistSupportingDocs(nextDocs, 'سند مثبته با موفقیت ویرایش شد.');
    } else {
      const created: ErpSupportingDoc = {
        id: `sdoc_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
        docNo: supForm.docNo.trim() || `SD-${supportingDocs.length + 101}`,
        title: supForm.title.trim(),
        docType: supForm.docType,
        dateJalali: supForm.dateJalali.trim() || getTodayJalali(),
        amountRials: Number(supForm.amountRials) || 0,
        partyName: supForm.partyName.trim() || undefined,
        linkedVoucherId: linked?.id,
        linkedVoucherNo: linked?.voucherNo,
        referenceNo: supForm.referenceNo.trim() || undefined,
        notes: supForm.notes.trim() || undefined,
        createdBy: currentUser.fullName,
        createdAt: Date.now()
      };
      await persistSupportingDocs([created, ...supportingDocs], `سند مثبته «${created.title}» ثبت شد.`);
    }
    setSupForm({
      editingId: null,
      docNo: '',
      title: '',
      docType: 'INVOICE',
      dateJalali: getTodayJalali(),
      amountRials: '',
      partyName: '',
      linkedVoucherId: '',
      referenceNo: '',
      notes: ''
    });
  };

  // =========================================================================
  // VIEW 1: fin_voucher_new (Single-Screen Keyboard-First Voucher Workstation)
  // =========================================================================
  if (activeSubView === 'fin_voucher_new') {
    const selectedTemplateMeta = QUICK_TEMPLATES.find(t => t.id === tplId);

    const handleGlobalVoucherKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (e.key === 'F2' || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's')) {
        e.preventDefault();
        handleSaveVoucher(voucherStatus === 'DRAFT' ? 'FINALIZED' : voucherStatus);
        return;
      }
      if (e.key === 'Insert' || (e.altKey && e.key.toLowerCase() === 'n')) {
        e.preventDefault();
        handleAddRowAndFocus(activeRowIndex, lines[activeRowIndex]?.description || voucherDesc);
        return;
      }
    };

    return (
      <div
        ref={gridContainerRef}
        onKeyDown={handleGlobalVoucherKeyDown}
        className="space-y-3"
      >
        {isYearLocked && (
          <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 flex items-center gap-2 font-bold">
            <AlertTriangle size={16} className="shrink-0" />
            <span>دوره مالی «{activeFiscalYear}» قفل شده است؛ جهت ثبت یا تغییر سند، قفل دوره را از تنظیمات حسابداری باز کنید.</span>
          </div>
        )}

        {/* Single-Screen Double-Entry Voucher Workstation Card */}
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-300 dark:border-slate-700 shadow-sm overflow-visible">
          {/* Top Bar: Title + Keyboard Shortcuts Guide + Auto-Voucher Toggle + Archive Link */}
          <div className="px-4 py-3 bg-slate-100/95 dark:bg-slate-800/95 border-b border-slate-200 dark:border-slate-700 rounded-t-2xl flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-2.5 flex-wrap">
              <div className="flex items-center gap-2">
                <FilePlus2 size={20} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
                <h2 className="text-base sm:text-lg font-black text-slate-900 dark:text-white">
                  {editingVoucherId
                    ? `ویرایش سند حسابداری #${voucherNoInput}`
                    : `میزکار ثبت سریع سند حسابداری دوبل — «${selectedCompany.name}»`}
                </h2>
              </div>
              <span className="px-2.5 py-1 rounded-lg bg-amber-100 text-amber-950 dark:bg-amber-950/70 dark:text-amber-200 border border-amber-300 dark:border-amber-700 text-xs font-black">
                سرفصل‌های کل ({kolAccountsList.length} کل) + معین ({postableAccountOptions.length} حساب) + تفصیل هوشمند
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleCompleteStandardKolAndMoein}
                className="min-h-[36px] px-3 py-1.5 rounded-xl border border-amber-400/70 bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200 text-xs font-black flex items-center gap-1.5 cursor-pointer hover:bg-amber-100"
                title="افزودن خودکار سرفصل‌های گروه، کل و معین استاندارد در صورت کسری در کدینگ"
              >
                <Sparkles size={14} className="text-amber-600 dark:text-amber-400" />
                <span>تکمیل سرفصل‌های کل و معین استاندارد</span>
              </button>

              {openSubViewTab && (
                <button
                  type="button"
                  onClick={() => openSubViewTab('fin_chart')}
                  className="min-h-[36px] px-3 py-1.5 rounded-xl border border-emerald-400/70 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-200 text-xs font-black flex items-center gap-1.5 cursor-pointer hover:bg-emerald-100"
                  title="مشاهده و تعریف سرفصل‌های گروه، کل و معین در درخت حساب‌ها"
                >
                  <Plus size={14} />
                  <span>تعریف سرفصل کل / معین جدید</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setShowAutoPanel(v => !v)}
                className={`min-h-[36px] px-3.5 py-1.5 rounded-xl border text-xs font-black flex items-center gap-1.5 cursor-pointer transition-colors ${
                  showAutoPanel
                    ? 'border-indigo-500 bg-indigo-600 text-white'
                    : 'border-indigo-300 dark:border-indigo-700 bg-indigo-50 dark:bg-indigo-950/40 text-indigo-800 dark:text-indigo-200 hover:bg-indigo-100'
                }`}
              >
                <Zap size={14} />
                <span>الگوها و اسناد اتوماتیک</span>
                {pendingAutoCandidates.length > 0 && (
                  <span className="px-1.5 py-0.5 rounded bg-amber-400 text-slate-950 font-mono text-[11px] font-black">
                    {pendingAutoCandidates.length}
                  </span>
                )}
              </button>

              {editingVoucherId && (
                <button
                  type="button"
                  onClick={() => resetEditorForNew()}
                  className="min-h-[36px] px-3 py-1.5 rounded-xl border border-amber-300 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200 text-xs font-bold flex items-center gap-1 cursor-pointer"
                >
                  <X size={14} />
                  <span>سند جدید</span>
                </button>
              )}

              {openSubViewTab && (
                <button
                  type="button"
                  onClick={() => openSubViewTab('fin_voucher_list')}
                  className="min-h-[36px] px-3.5 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-black text-slate-800 dark:text-slate-100 flex items-center gap-1.5 cursor-pointer hover:bg-slate-50"
                >
                  <Archive size={14} />
                  <span>بایگانی اسناد ({vouchers.length})</span>
                </button>
              )}
            </div>
          </div>

          {/* Keyboard Navigation Shortcuts Strip (Zero-Mouse Accounting Standard) */}
          <div className="px-4 py-2 bg-amber-50/80 dark:bg-slate-800/70 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-2 text-slate-800 dark:text-slate-200 font-semibold">
              <span className="flex items-center gap-1.5 font-black text-indigo-700 dark:text-amber-300">
                <Keyboard size={15} />
                <span>ثبت ۱۰۰٪ با کیبورد (بدون موس):</span>
              </span>
              <span className="px-2 py-0.5 rounded-md bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 font-mono font-black text-slate-900 dark:text-white">
                Enter
              </span>
              <span>حرکت خودکار به فیلد بعدی</span>
              <span className="text-slate-300 dark:text-slate-600">|</span>
              <span className="px-2 py-0.5 rounded-md bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 font-mono font-black text-slate-900 dark:text-white">
                ↑ / ↓
              </span>
              <span>انتخاب سرفصل کل/معین یا تفصیل</span>
              <span className="text-slate-300 dark:text-slate-600">|</span>
              <span className="px-2 py-0.5 rounded-md bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 font-mono font-black text-slate-900 dark:text-white">
                F4
              </span>
              <span>تراز خودکار مبلغ ردیف</span>
              <span className="text-slate-300 dark:text-slate-600">|</span>
              <span className="px-2 py-0.5 rounded-md bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 font-mono font-black text-slate-900 dark:text-white">
                F3
              </span>
              <span>کپی شرح ردیف بالا</span>
              <span className="text-slate-300 dark:text-slate-600">|</span>
              <span className="px-2 py-0.5 rounded-md bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 font-mono font-black text-slate-900 dark:text-white">
                Insert / Alt+N
              </span>
              <span>افزودن سطر جدید</span>
              <span className="text-slate-300 dark:text-slate-600">|</span>
              <span className="px-2 py-0.5 rounded-md bg-emerald-100 dark:bg-emerald-950 border border-emerald-400 dark:border-emerald-700 text-emerald-900 dark:text-emerald-200 font-mono font-black">
                F2 / Ctrl+S
              </span>
              <span>ثبت نهایی سند</span>
            </div>
          </div>

          {/* Collapsible Auto-Voucher Drawer */}
          {showAutoPanel && (
            <div className="p-3.5 bg-indigo-50/40 dark:bg-indigo-950/20 border-b border-indigo-200 dark:border-indigo-900/60 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setAutoPanelTab('PENDING')}
                    className={`min-h-[34px] px-3 py-1 rounded-lg text-xs font-bold cursor-pointer ${
                      autoPanelTab === 'PENDING'
                        ? 'bg-indigo-600 text-white'
                        : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    اسناد عملیاتی آماده صدور ({pendingAutoCandidates.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setAutoPanelTab('TEMPLATES')}
                    className={`min-h-[34px] px-3 py-1 rounded-lg text-xs font-bold cursor-pointer ${
                      autoPanelTab === 'TEMPLATES'
                        ? 'bg-indigo-600 text-white'
                        : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    الگوهای سریع سند دوبل
                  </button>
                </div>

                {autoPanelTab === 'PENDING' && pendingAutoCandidates.length > 0 && (
                  <button
                    type="button"
                    onClick={handlePostAllPendingCandidates}
                    className="min-h-[34px] px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black flex items-center gap-1.5 cursor-pointer"
                  >
                    <Sparkles size={13} />
                    <span>صدور دسته‌ای همه ({pendingAutoCandidates.length} سند)</span>
                  </button>
                )}
              </div>

              {autoPanelTab === 'PENDING' ? (
                pendingAutoCandidates.length === 0 ? (
                  <div className="p-2.5 rounded-xl bg-white dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 flex items-center gap-2">
                    <CheckCircle2 size={15} className="text-emerald-600 shrink-0" />
                    <span>تمام اسناد عملیاتی (تولید، انبار، فروش، خرید و خزانه) هم‌اکنون سند حسابداری دارند.</span>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2 max-h-48 overflow-y-auto custom-scrollbar">
                    {pendingAutoCandidates.map(cand => (
                      <div
                        key={cand.key}
                        className="p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="font-black text-slate-900 dark:text-white truncate">{cand.title}</div>
                          <div className="text-[11px] text-slate-500">
                            {VOUCHER_TYPE_META[cand.voucherType]?.shortLabel} • {cand.dateJalali} • {formatRials(cand.amountRials)} ریال
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleLoadCandidateIntoEditor(cand)}
                            className="px-2.5 py-1 rounded-lg border border-indigo-200 dark:border-indigo-700 text-indigo-700 dark:text-indigo-300 font-bold text-[11px] cursor-pointer"
                          >
                            بارگذاری در جدول
                          </button>
                          <button
                            type="button"
                            onClick={() => handlePostSingleCandidate(cand)}
                            className="px-2.5 py-1 rounded-lg bg-indigo-600 text-white font-bold text-[11px] cursor-pointer"
                          >
                            ثبت فوری
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )
              ) : (
                <div className="space-y-2.5">
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-1.5">
                    {QUICK_TEMPLATES.map(t => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setTplId(t.id)}
                        className={`p-2 rounded-xl border text-right transition-colors cursor-pointer ${
                          tplId === t.id
                            ? 'border-indigo-600 bg-indigo-100/80 dark:bg-indigo-950/70'
                            : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800'
                        }`}
                      >
                        <div className="font-black text-xs text-slate-900 dark:text-white">{t.title}</div>
                      </button>
                    ))}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2 text-xs items-end">
                    <div className="lg:col-span-2">
                      <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">مبلغ پایه (ریال) *</label>
                      <input
                        type="number"
                        value={tplAmount}
                        onChange={e => setTplAmount(e.target.value)}
                        placeholder="250000000"
                        className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono font-bold text-sm"
                      />
                    </div>
                    {selectedTemplateMeta?.hasVat && (
                      <div>
                        <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">ارزش افزوده (٪)</label>
                        <input
                          type="number"
                          value={tplVat}
                          onChange={e => setTplVat(e.target.value)}
                          className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono font-bold text-center text-sm"
                        />
                      </div>
                    )}
                    <div>
                      <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">طرف حساب / تفصیل</label>
                      <input
                        type="text"
                        value={tplParty}
                        onChange={e => setTplParty(e.target.value)}
                        placeholder="نام شخص / مرکز هزینه"
                        className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">بانک / خط تولید</label>
                      <input
                        type="text"
                        value={tplRef}
                        onChange={e => setTplRef(e.target.value)}
                        placeholder="بانک ملت / خط ۱"
                        className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm"
                      />
                    </div>
                    <div className={selectedTemplateMeta?.hasVat ? '' : 'lg:col-span-2'}>
                      <button
                        type="button"
                        onClick={handleApplyQuickTemplate}
                        className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-black text-xs flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <Wand2 size={14} />
                        <span>درج در جدول سند</span>
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Compact Single-Row Voucher Header (Larger, Eye-Comfort Typography, Enter-to-Next enabled) */}
          <div className="p-3.5 sm:p-4 bg-slate-50/80 dark:bg-slate-900/80 border-b border-slate-200 dark:border-slate-800">
            <div className="grid grid-cols-2 sm:grid-cols-6 lg:grid-cols-12 gap-3 text-xs sm:text-sm items-end">
              <div className="col-span-1 lg:col-span-1">
                <label className="block font-black text-slate-800 dark:text-slate-200 mb-1.5 text-xs">شماره سند</label>
                <input
                  id="vch-hdr-no"
                  type="number"
                  value={voucherNoInput}
                  onChange={e => setVoucherNoInput(Number(e.target.value) || 0)}
                  onKeyDown={e => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      focusField('vch-hdr-date');
                    }
                  }}
                  className="w-full min-h-[42px] px-2.5 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono tabular-nums font-black text-base text-amber-700 dark:text-amber-300 text-center focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                />
              </div>

              <div className="col-span-1 lg:col-span-2">
                <label className="block font-black text-slate-800 dark:text-slate-200 mb-1.5 text-xs">تاریخ سند (شمسی)</label>
                <input
                  id="vch-hdr-date"
                  type="text"
                  value={voucherDate}
                  onChange={e => setVoucherDate(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      focusField('vch-hdr-type');
                    }
                  }}
                  placeholder="1405/09/17"
                  className="w-full min-h-[42px] px-2.5 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono tabular-nums font-black text-sm sm:text-base text-slate-900 dark:text-white text-center focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                />
              </div>

              <div className="col-span-2 lg:col-span-2">
                <label className="block font-black text-slate-800 dark:text-slate-200 mb-1.5 text-xs">نوع سند</label>
                <select
                  id="vch-hdr-type"
                  value={voucherType}
                  onChange={e => setVoucherType(e.target.value as ErpVoucherType)}
                  onKeyDown={e => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      focusField('vch-hdr-status');
                    }
                  }}
                  className="w-full min-h-[42px] px-2.5 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-black text-xs sm:text-sm text-slate-900 dark:text-white focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                >
                  {VOUCHER_TYPES_ORDER.map(t => (
                    <option key={t} value={t}>
                      {VOUCHER_TYPE_META[t].label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="col-span-1 lg:col-span-2">
                <label className="block font-black text-slate-800 dark:text-slate-200 mb-1.5 text-xs">وضعیت سند</label>
                <select
                  id="vch-hdr-status"
                  value={voucherStatus}
                  onChange={e => setVoucherStatus(e.target.value as ErpVoucher['status'])}
                  onKeyDown={e => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      focusField('vch-hdr-ref');
                    }
                  }}
                  className="w-full min-h-[42px] px-2.5 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-black text-xs sm:text-sm text-slate-900 dark:text-white focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                >
                  <option value="FINALIZED">قطعی (تراز اجباری)</option>
                  <option value="TEMPORARY">موقت (تراز اجباری)</option>
                  <option value="DRAFT">پیش‌نویس (یادداشت)</option>
                </select>
              </div>

              <div className="col-span-1 lg:col-span-2">
                <label className="block font-black text-slate-800 dark:text-slate-200 mb-1.5 text-xs">شماره عطف / مدرک</label>
                <input
                  id="vch-hdr-ref"
                  type="text"
                  value={archiveCode}
                  onChange={e => setArchiveCode(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      focusField('vch-hdr-desc');
                    }
                  }}
                  placeholder="فاکتور / فیش..."
                  className="w-full min-h-[42px] px-2.5 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono font-bold text-sm text-slate-900 dark:text-white focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                />
              </div>

              <div className="col-span-2 sm:col-span-6 lg:col-span-3">
                <label className="block font-black text-slate-800 dark:text-slate-200 mb-1.5 text-xs">
                  شرح کلی سند (با Enter وارد ردیف اول شوید)
                </label>
                <input
                  id="vch-hdr-desc"
                  type="text"
                  value={voucherDesc}
                  onChange={e => setVoucherDesc(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      if (voucherDesc.trim() && !lines[0]?.description) {
                        updateLine(0, { description: voucherDesc.trim() });
                      }
                      focusField('vch-row-0-acc');
                    }
                  }}
                  placeholder="بابت ..."
                  className="w-full min-h-[42px] px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-bold text-sm text-slate-900 dark:text-white focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                />
              </div>
            </div>
          </div>

          {/* General Accounts (سرفصل کل ها) Quick Filter & Overview Bar */}
          <div className="px-4 py-2.5 bg-amber-500/10 dark:bg-amber-500/10 border-b border-amber-500/25 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 custom-scrollbar flex-1 min-w-0">
              <span className="text-xs font-black text-amber-900 dark:text-amber-300 whitespace-nowrap ml-1">
                سرفصل‌های کل (فیلتر سریع حساب کل):
              </span>
              <button
                type="button"
                onClick={() => setSelectedKolFilter('ALL')}
                className={`px-2.5 py-1 rounded-lg text-xs font-black whitespace-nowrap transition-all cursor-pointer border ${
                  selectedKolFilter === 'ALL'
                    ? 'bg-amber-500 text-slate-950 border-amber-400 shadow-xs'
                    : 'bg-white/90 dark:bg-slate-900/90 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-700 hover:border-amber-400'
                }`}
              >
                همه سرفصل‌های کل ({kolAccountsList.length} کل / {postableAccountOptions.length} معین)
              </button>
              {kolAccountsList.map(kol => {
                const isSelectedKol = selectedKolFilter === kol.code;
                return (
                  <button
                    key={kol.kolAccount.id}
                    type="button"
                    onClick={() => setSelectedKolFilter(isSelectedKol ? 'ALL' : kol.code)}
                    className={`px-2.5 py-1 rounded-lg text-xs font-black whitespace-nowrap transition-all cursor-pointer border flex items-center gap-1 ${
                      isSelectedKol
                        ? 'bg-amber-500 text-slate-950 border-amber-400 shadow-xs'
                        : 'bg-white/90 dark:bg-slate-900/90 text-slate-800 dark:text-slate-100 border-slate-300 dark:border-slate-700 hover:border-amber-400'
                    }`}
                    title={`فیلتر سرفصل‌های معین زیرمجموعه حساب کل ${kol.code} — ${kol.title}`}
                  >
                    <span className="font-mono">{kol.code}</span>
                    <span>— {kol.title}</span>
                    <span className={`px-1.5 py-0.2 rounded text-[10px] font-mono ${isSelectedKol ? 'bg-slate-950/20 text-slate-950' : 'bg-amber-500/20 text-amber-800 dark:text-amber-300'}`}>
                      {kol.moeinCount > 0 ? `${kol.moeinCount} معین` : 'سندپذیر'}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Eye-Friendly Financial Ledger Grid */}
          <div className="p-3 sm:p-4 space-y-2.5">
            {/* Desktop Ledger Column Headers with Distinct Eye-Friendly Color Coding */}
            <div className="hidden lg:grid lg:grid-cols-12 gap-3 px-3.5 py-3 rounded-xl bg-slate-800 dark:bg-slate-950 text-white text-xs sm:text-[13px] font-black items-center border border-slate-700">
              <div className="col-span-3 flex items-center justify-between">
                <span className="text-amber-300">ردیف، سرفصل کل و حساب معین</span>
                <span className="text-[11px] font-bold text-slate-300">تایپ کد/نام + Enter</span>
              </div>
              <div className="col-span-3 flex items-center justify-between">
                <span className="text-teal-300">تفصیل / مرکز هزینه / شخص (هوشمند)</span>
                <span className="text-[11px] font-bold text-teal-200">متناسب با ماهیت حساب</span>
              </div>
              <div className="col-span-2 flex items-center justify-between">
                <span className="text-slate-100">شرح آرتیکل</span>
                <span className="text-[11px] font-bold text-slate-300">F3: کپی بالا</span>
              </div>
              <div className="col-span-2 text-emerald-300 flex items-center justify-between">
                <span>بدهکار (ریال و معادل تومان)</span>
                <span className="text-[11px] font-bold text-emerald-200">F4: تراز</span>
              </div>
              <div className="col-span-2 text-sky-300 flex items-center justify-between">
                <span>بستانکار (ریال و معادل تومان)</span>
                <span className="text-[11px] font-bold text-sky-200">Enter: سطر بعد</span>
              </div>
            </div>

            {/* Voucher Rows */}
            <div className="space-y-3">
              {lines.map((line, idx) => {
                const currentAccObj = accounts.find(a => a.code === line.accountCode);
                const currentPostableOpt = postableOptionByCode.get(line.accountCode);
                const recommendedMeta =
                  currentPostableOpt?.recommendedTafsilMeta ||
                  getRecommendedTafsilTypesForAccount(currentAccObj);

                // Account Combobox Filtering (by selectedKolFilter AND search query, matching Kol code/title or Moein code/title)
                const accQuery = (accountQueryByRow[idx] ?? '').trim();
                const baseAccountOptions =
                  selectedKolFilter === 'ALL'
                    ? postableAccountOptions
                    : postableAccountOptions.filter(
                        opt =>
                          opt.kolCode === selectedKolFilter ||
                          opt.code === selectedKolFilter ||
                          String(opt.code || '').startsWith(String(selectedKolFilter || ''))
                      );

                const matchingAccountOptions = accQuery
                  ? baseAccountOptions.filter(opt =>
                      matchesSearchQuery(accQuery, [
                        opt.code,
                        opt.title,
                        opt.kolCode,
                        opt.kolTitle,
                        opt.groupCode,
                        opt.groupTitle,
                        opt.account.description
                      ])
                    )
                  : baseAccountOptions;

                // Smart Tafsil Filtering by Account Nature
                const showAllForThisRow = Boolean(showAllTafsilTypesByRow[idx]);
                const tafsilFilterResult = filterTafsilsForAccount(
                  currentAccObj,
                  parties,
                  showAllForThisRow
                );
                const tafsilQuery = (tafsilQueryByRow[idx] ?? '').trim();
                const matchingTafsilOptions = tafsilQuery
                  ? tafsilFilterResult.matchedParties.filter(p =>
                      matchesSearchQuery(tafsilQuery, [
                        p.code,
                        p.name,
                        PARTY_TYPE_META[p.type]?.label,
                        p.city
                      ])
                    )
                  : tafsilFilterResult.matchedParties;

                const isRowActive = activeRowIndex === idx;
                const isAccountDropdownOpen = openAccountDropdownRow === idx;
                const isTafsilDropdownOpen = openTafsilDropdownRow === idx;

                return (
                  <div
                    key={line.id}
                    onFocusCapture={() => setActiveRowIndex(idx)}
                    className={`p-3 sm:p-3.5 rounded-2xl border transition-all grid grid-cols-1 lg:grid-cols-12 gap-3 items-start text-xs sm:text-sm ${
                      isRowActive
                        ? 'border-emerald-500 dark:border-emerald-400 bg-emerald-50/30 dark:bg-emerald-950/25 ring-2 ring-emerald-500/20 shadow-xs'
                        : idx % 2 === 0
                        ? 'border-slate-200 dark:border-slate-700/80 bg-white dark:bg-slate-900'
                        : 'border-slate-200 dark:border-slate-700/80 bg-slate-50/80 dark:bg-slate-800/50'
                    }`}
                  >
                    {/* 1. General (سرفصل کل) + Moein (سرفصل معین) Searchable Combobox (3 cols) */}
                    <div className="lg:col-span-3 relative">
                      <div className="flex items-center justify-between mb-1.5 gap-1.5 flex-wrap">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="w-6 h-6 rounded-lg bg-emerald-600 text-white font-mono text-xs font-black flex items-center justify-center shrink-0">
                            {idx + 1}
                          </span>
                          {currentPostableOpt?.kolTitle ? (
                            <span
                              onClick={() => focusField(`vch-row-${idx}-acc`)}
                              className="px-2 py-0.5 rounded-md bg-amber-500/15 text-amber-900 dark:text-amber-300 border border-amber-500/35 text-xs font-black truncate cursor-pointer"
                              title={`سرفصل کل: ${currentPostableOpt.kolCode} — ${currentPostableOpt.kolTitle}`}
                            >
                              سرفصل کل: {currentPostableOpt.kolCode} — {currentPostableOpt.kolTitle}
                            </span>
                          ) : (
                            <span className="text-xs font-black text-slate-700 dark:text-slate-200">
                              انتخاب سرفصل کل و معین
                            </span>
                          )}
                        </div>
                        {currentAccObj?.tafsilRequired && (
                          <span className="text-[11px] font-black px-2 py-0.5 rounded-md bg-amber-100 text-amber-900 dark:bg-amber-950/70 dark:text-amber-300 border border-amber-300 dark:border-amber-700">
                            تفصیل الزامی
                          </span>
                        )}
                      </div>

                      <div className="relative">
                        <input
                          id={`vch-row-${idx}-acc`}
                          type="text"
                          value={
                            isAccountDropdownOpen
                              ? accountQueryByRow[idx] ?? ''
                              : currentPostableOpt?.kolCode && currentPostableOpt.kolCode !== line.accountCode
                              ? `[کل ${currentPostableOpt.kolCode}] ${line.accountCode} — ${currentAccObj?.title || line.accountTitle || ''}`
                              : `${line.accountCode} — ${currentAccObj?.title || line.accountTitle || ''}`
                          }
                          placeholder="جستجوی کد یا نام سرفصل کل یا معین..."
                          onFocus={() => {
                            setOpenAccountDropdownRow(idx);
                            setOpenTafsilDropdownRow(null);
                            setAccountQueryByRow(prev => ({ ...prev, [idx]: '' }));
                            const currIdx = matchingAccountOptions.findIndex(o => o.code === line.accountCode);
                            setAccountHighlightIdx(currIdx >= 0 ? currIdx : 0);
                          }}
                          onChange={e => {
                            setOpenAccountDropdownRow(idx);
                            setAccountQueryByRow(prev => ({ ...prev, [idx]: e.target.value }));
                            setAccountHighlightIdx(0);
                          }}
                          onKeyDown={e => {
                            if (e.key === 'F4') {
                              e.preventDefault();
                              handleAutoBalanceLine(idx);
                              return;
                            }
                            if (e.key === 'ArrowDown') {
                              e.preventDefault();
                              setOpenAccountDropdownRow(idx);
                              setAccountHighlightIdx(prev =>
                                Math.min(matchingAccountOptions.length - 1, prev + 1)
                              );
                              return;
                            }
                            if (e.key === 'ArrowUp') {
                              e.preventDefault();
                              setOpenAccountDropdownRow(idx);
                              setAccountHighlightIdx(prev => Math.max(0, prev - 1));
                              return;
                            }
                            if (e.key === 'Escape') {
                              e.preventDefault();
                              setOpenAccountDropdownRow(null);
                              return;
                            }
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              const picked =
                                matchingAccountOptions[accountHighlightIdx] ||
                                matchingAccountOptions[0] ||
                                currentPostableOpt;
                              if (picked) {
                                handleSelectAccountForRow(idx, picked);
                              } else {
                                setOpenAccountDropdownRow(null);
                                focusField(`vch-row-${idx}-tafsil`);
                              }
                            }
                          }}
                          className="w-full min-h-[44px] pl-8 pr-3 py-2 rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-950 font-black text-sm sm:text-[15px] text-slate-900 dark:text-white focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500 focus:outline-none"
                        />
                        <button
                          type="button"
                          tabIndex={-1}
                          onClick={() => {
                            if (isAccountDropdownOpen) {
                              setOpenAccountDropdownRow(null);
                            } else {
                              focusField(`vch-row-${idx}-acc`);
                            }
                          }}
                          className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                        >
                          <ChevronDown size={16} />
                        </button>
                      </div>

                      {/* Account Dropdown List with General Account (سرفصل کل) Pills & Grouped Section Headers */}
                      {isAccountDropdownOpen && (
                        <div className="absolute z-40 right-0 left-0 sm:w-[430px] mt-1.5 rounded-2xl border-2 border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 shadow-2xl max-h-80 overflow-y-auto custom-scrollbar divide-y divide-slate-100 dark:divide-slate-800">
                          {/* Sticky Header + Kol Filter Strip Inside Dropdown */}
                          <div className="p-2.5 bg-slate-100 dark:bg-slate-800 sticky top-0 z-10 space-y-2 border-b border-slate-200 dark:border-slate-700">
                            <div className="flex items-center justify-between text-xs font-black text-slate-800 dark:text-slate-100">
                              <span>
                                سرفصل‌های کل ({kolAccountsList.length}) و معین ({matchingAccountOptions.length} حساب)
                              </span>
                              <span className="text-[11px] font-mono text-amber-700 dark:text-amber-300">
                                ↑↓ و Enter
                              </span>
                            </div>
                            <div className="flex items-center gap-1 overflow-x-auto pb-1 custom-scrollbar">
                              <button
                                type="button"
                                onMouseDown={e => {
                                  e.preventDefault();
                                  setSelectedKolFilter('ALL');
                                  setAccountHighlightIdx(0);
                                }}
                                className={`px-2 py-1 rounded-lg text-[11px] font-black whitespace-nowrap cursor-pointer ${
                                  selectedKolFilter === 'ALL'
                                    ? 'bg-amber-500 text-slate-950'
                                    : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700'
                                }`}
                              >
                                همه کل‌ها ({kolAccountsList.length})
                              </button>
                              {kolAccountsList.map(kol => (
                                <button
                                  key={kol.kolAccount.id}
                                  type="button"
                                  onMouseDown={e => {
                                    e.preventDefault();
                                    setSelectedKolFilter(selectedKolFilter === kol.code ? 'ALL' : kol.code);
                                    setAccountHighlightIdx(0);
                                  }}
                                  className={`px-2 py-1 rounded-lg text-[11px] font-black whitespace-nowrap cursor-pointer ${
                                    selectedKolFilter === kol.code
                                      ? 'bg-amber-500 text-slate-950'
                                      : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700'
                                  }`}
                                >
                                  کل {kol.code}: {kol.title}
                                </button>
                              ))}
                            </div>
                          </div>

                          {matchingAccountOptions.length === 0 ? (
                            <div className="p-4 text-center text-xs sm:text-sm text-slate-500 space-y-2">
                              <div>سرفصل کل یا معینی با این عبارت یافت نشد.</div>
                              {selectedKolFilter !== 'ALL' && (
                                <button
                                  type="button"
                                  onMouseDown={e => {
                                    e.preventDefault();
                                    setSelectedKolFilter('ALL');
                                  }}
                                  className="px-3 py-1.5 rounded-lg bg-amber-500 text-slate-950 font-black text-xs cursor-pointer"
                                >
                                  نمایش همه سرفصل‌های کل و معین
                                </button>
                              )}
                            </div>
                          ) : (
                            matchingAccountOptions.map((opt, optIdx) => {
                              const isHighlighted = optIdx === accountHighlightIdx;
                              const isSelected = opt.code === line.accountCode;
                              const prevOpt = optIdx > 0 ? matchingAccountOptions[optIdx - 1] : null;
                              const showKolSectionHeader =
                                !prevOpt || prevOpt.kolCode !== opt.kolCode;

                              return (
                                <React.Fragment key={opt.account.id}>
                                  {showKolSectionHeader && (
                                    <div className="px-3 py-1.5 bg-amber-500/15 dark:bg-amber-500/20 text-amber-950 dark:text-amber-200 text-xs font-black flex items-center justify-between">
                                      <span>
                                        📁 سرفصل کل {opt.kolCode || '—'}: {opt.kolTitle || 'سرفصل اصلی'}
                                      </span>
                                      {opt.groupTitle && (
                                        <span className="text-[11px] font-bold opacity-80">
                                          {opt.groupTitle}
                                        </span>
                                      )}
                                    </div>
                                  )}
                                  <button
                                    type="button"
                                    onMouseDown={e => {
                                      e.preventDefault();
                                      handleSelectAccountForRow(idx, opt);
                                    }}
                                    onMouseEnter={() => setAccountHighlightIdx(optIdx)}
                                    className={`w-full px-3.5 py-2.5 text-right flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                                      isHighlighted
                                        ? 'bg-emerald-600 text-white'
                                        : isSelected
                                        ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-950 dark:text-emerald-200'
                                        : 'hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-900 dark:text-slate-100'
                                    }`}
                                  >
                                    <div className="min-w-0 flex-1">
                                      <div className="flex items-center gap-2">
                                        <span
                                          className={`font-mono tabular-nums font-black text-sm px-1.5 py-0.5 rounded ${
                                            isHighlighted
                                              ? 'bg-black/25 text-amber-300'
                                              : 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300'
                                          }`}
                                        >
                                          {opt.code}
                                        </span>
                                        <span className="font-black text-sm truncate">{opt.title}</span>
                                      </div>
                                      {opt.kolTitle && (
                                        <div
                                          className={`text-xs font-bold truncate mt-1 ${
                                            isHighlighted ? 'text-amber-200' : 'text-amber-800 dark:text-amber-300/90'
                                          }`}
                                        >
                                          سرفصل کل: {opt.kolCode} — {opt.kolTitle}
                                        </div>
                                      )}
                                    </div>
                                    <span
                                      className={`px-2 py-0.5 rounded-md text-[11px] font-black shrink-0 ${
                                        isHighlighted
                                          ? 'bg-white/20 text-white'
                                          : opt.recommendedTafsilMeta.badgeClass
                                      }`}
                                    >
                                      {opt.recommendedTafsilMeta.shortLabel}
                                    </span>
                                  </button>
                                </React.Fragment>
                              );
                            })
                          )}
                        </div>
                      )}
                    </div>

                    {/* 2. Smart Context-Aware Tafsil Combobox (3 cols) */}
                    <div className="lg:col-span-3 relative">
                      <div className="flex items-center justify-between mb-1.5 gap-1">
                        <span className={`px-2 py-0.5 rounded-md text-xs font-black truncate ${recommendedMeta.badgeClass}`}>
                          {recommendedMeta.shortLabel} ({tafsilFilterResult.matchedParties.length})
                        </span>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            tabIndex={-1}
                            onClick={() =>
                              setShowAllTafsilTypesByRow(prev => ({
                                ...prev,
                                [idx]: !prev[idx]
                              }))
                            }
                            title="تغییر بین تفصیل‌های مرتبط با ماهیت حساب و کل تفصیل‌ها"
                            className={`px-2 py-0.5 rounded-md text-[11px] font-black border cursor-pointer ${
                              showAllForThisRow
                                ? 'bg-indigo-600 text-white border-indigo-600'
                                : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-700'
                            }`}
                          >
                            {showAllForThisRow ? 'همه تفصیل‌ها' : 'فقط مرتبط'}
                          </button>
                          <button
                            type="button"
                            tabIndex={-1}
                            onClick={() => {
                              setQuickTafsilRowIdx(quickTafsilRowIdx === idx ? null : idx);
                              setQuickTafsilType(recommendedMeta.defaultNewType);
                              setQuickTafsilName('');
                            }}
                            title="تعریف سریع تفصیل جدید متناسب با این حساب"
                            className="px-2 py-0.5 rounded-md text-[11px] font-black bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-700 cursor-pointer"
                          >
                            + تفصیل جدید
                          </button>
                        </div>
                      </div>

                      <div className="relative">
                        <input
                          id={`vch-row-${idx}-tafsil`}
                          type="text"
                          value={
                            isTafsilDropdownOpen
                              ? tafsilQueryByRow[idx] ?? line.tafziliName ?? ''
                              : line.tafziliCode
                              ? `${line.tafziliCode} — ${line.tafziliName}`
                              : line.tafziliName || ''
                          }
                          placeholder={`انتخاب یا تایپ ${recommendedMeta.shortLabel}...`}
                          onFocus={() => {
                            setOpenTafsilDropdownRow(idx);
                            setOpenAccountDropdownRow(null);
                            setTafsilQueryByRow(prev => ({ ...prev, [idx]: '' }));
                            const currIdx = matchingTafsilOptions.findIndex(
                              p => p.code === line.tafziliCode || p.name === line.tafziliName
                            );
                            setTafsilHighlightIdx(currIdx >= 0 ? currIdx : 0);
                          }}
                          onChange={e => {
                            const val = e.target.value;
                            setOpenTafsilDropdownRow(idx);
                            setTafsilQueryByRow(prev => ({ ...prev, [idx]: val }));
                            updateLine(idx, { tafziliName: val, tafziliCode: '' });
                            setTafsilHighlightIdx(0);
                          }}
                          onKeyDown={e => {
                            if (e.key === 'F4') {
                              e.preventDefault();
                              handleAutoBalanceLine(idx);
                              return;
                            }
                            if (e.key === 'ArrowDown') {
                              e.preventDefault();
                              setOpenTafsilDropdownRow(idx);
                              setTafsilHighlightIdx(prev =>
                                Math.min(matchingTafsilOptions.length - 1, prev + 1)
                              );
                              return;
                            }
                            if (e.key === 'ArrowUp') {
                              e.preventDefault();
                              setOpenTafsilDropdownRow(idx);
                              setTafsilHighlightIdx(prev => Math.max(0, prev - 1));
                              return;
                            }
                            if (e.key === 'Escape') {
                              e.preventDefault();
                              setOpenTafsilDropdownRow(null);
                              return;
                            }
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              const typed = (tafsilQueryByRow[idx] ?? '').trim();
                              const highlighted = matchingTafsilOptions[tafsilHighlightIdx];
                              if (highlighted && (typed || !line.tafziliName)) {
                                handleSelectTafsilForRow(idx, highlighted);
                              } else {
                                setOpenTafsilDropdownRow(null);
                                focusField(`vch-row-${idx}-desc`);
                              }
                            }
                          }}
                          className="w-full min-h-[44px] pl-12 pr-3 py-2 rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-950 font-black text-sm sm:text-[15px] text-slate-900 dark:text-white focus:ring-2 focus:ring-teal-500 focus:border-teal-500 focus:outline-none"
                        />
                        <div className="absolute left-2.5 top-1/2 -translate-y-1/2 flex items-center gap-1">
                          {(line.tafziliName || line.tafziliCode) && (
                            <button
                              type="button"
                              tabIndex={-1}
                              onClick={() => updateLine(idx, { tafziliCode: '', tafziliName: '', tafziliPath: [] })}
                              title="پاک کردن تفصیل"
                              className="text-slate-400 hover:text-rose-600 cursor-pointer"
                            >
                              <X size={14} />
                            </button>
                          )}
                          <button
                            type="button"
                            tabIndex={-1}
                            onClick={() => {
                              if (isTafsilDropdownOpen) {
                                setOpenTafsilDropdownRow(null);
                              } else {
                                focusField(`vch-row-${idx}-tafsil`);
                              }
                            }}
                            className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                          >
                            <ChevronDown size={16} />
                          </button>
                        </div>
                      </div>

                      {/* Inline Quick Create Tafsil Popover */}
                      {quickTafsilRowIdx === idx && (
                        <div className="mt-1.5 p-3 rounded-xl border border-emerald-300 dark:border-emerald-800 bg-emerald-50/95 dark:bg-emerald-950/90 space-y-2 shadow-lg">
                          <div className="flex items-center justify-between text-xs font-black text-emerald-900 dark:text-emerald-200">
                            <span>تعریف سریع تفصیل برای «{currentAccObj?.title}»</span>
                            <button
                              type="button"
                              onClick={() => setQuickTafsilRowIdx(null)}
                              className="text-slate-500 hover:text-rose-600 cursor-pointer"
                            >
                              <X size={14} />
                            </button>
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5">
                            <select
                              value={quickTafsilType}
                              onChange={e => setQuickTafsilType(e.target.value as ErpParty['type'])}
                              className="min-h-[36px] px-2 py-1 rounded-lg border border-emerald-300 dark:border-emerald-700 bg-white dark:bg-slate-900 text-xs font-bold"
                            >
                              {(Object.keys(PARTY_TYPE_META) as Array<ErpParty['type']>)
                                .filter(t => t !== 'GROUP')
                                .map(t => (
                                  <option key={t} value={t}>
                                    {PARTY_TYPE_META[t].label}
                                  </option>
                                ))}
                            </select>
                            <input
                              type="text"
                              value={quickTafsilName}
                              onChange={e => setQuickTafsilName(e.target.value)}
                              onKeyDown={e => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  handleQuickCreateTafsilForRow();
                                }
                              }}
                              placeholder="نام مرکز هزینه / شخص / بانک..."
                              className="sm:col-span-2 min-h-[36px] px-2.5 py-1 rounded-lg border border-emerald-300 dark:border-emerald-700 bg-white dark:bg-slate-900 text-xs sm:text-sm font-bold"
                            />
                          </div>
                          <button
                            type="button"
                            disabled={savingQuickTafsil}
                            onClick={handleQuickCreateTafsilForRow}
                            className="w-full min-h-[34px] py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs cursor-pointer"
                          >
                            ثبت تفصیل و انتخاب در این ردیف
                          </button>
                        </div>
                      )}

                      {/* Smart Tafsil Dropdown List */}
                      {isTafsilDropdownOpen && (
                        <div className="absolute z-40 right-0 left-0 sm:w-[400px] mt-1.5 rounded-2xl border-2 border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 shadow-2xl max-h-72 overflow-y-auto custom-scrollbar divide-y divide-slate-100 dark:divide-slate-800">
                          <div className="px-3 py-2 bg-slate-100 dark:bg-slate-800 text-xs font-black text-slate-800 dark:text-slate-100 flex items-center justify-between gap-2 sticky top-0 z-10">
                            <span className="flex items-center gap-1.5 truncate">
                              <Filter size={13} className="text-teal-600 dark:text-teal-400 shrink-0" />
                              <span>
                                {showAllForThisRow
                                  ? `نمایش کل تفصیل‌ها (${matchingTafsilOptions.length})`
                                  : recommendedMeta.label}
                              </span>
                            </span>
                            <button
                              type="button"
                              onMouseDown={e => {
                                e.preventDefault();
                                setShowAllTafsilTypesByRow(prev => ({ ...prev, [idx]: !prev[idx] }));
                              }}
                              className="text-teal-700 dark:text-teal-300 underline whitespace-nowrap cursor-pointer"
                            >
                              {showAllForThisRow ? 'فقط تفصیل مرتبط' : 'نمایش همه تفصیل‌ها'}
                            </button>
                          </div>

                          <button
                            type="button"
                            onMouseDown={e => {
                              e.preventDefault();
                              handleSelectTafsilForRow(idx, null, '');
                            }}
                            className="w-full px-3.5 py-2 text-right text-xs font-bold text-slate-500 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                          >
                            — بدون تفصیل (رد شدن با Enter) —
                          </button>

                          {matchingTafsilOptions.length === 0 ? (
                            <div className="p-3.5 text-center space-y-2.5">
                              <div className="text-xs sm:text-sm text-slate-500">
                                تفصیلی در دسته «{recommendedMeta.shortLabel}» یافت نشد.
                              </div>
                              <div className="flex items-center justify-center gap-2">
                                {!showAllForThisRow && (
                                  <button
                                    type="button"
                                    onMouseDown={e => {
                                      e.preventDefault();
                                      setShowAllTafsilTypesByRow(prev => ({ ...prev, [idx]: true }));
                                    }}
                                    className="px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs font-bold text-slate-700 dark:text-slate-200 cursor-pointer"
                                  >
                                    نمایش همه تفصیل‌ها ({tafsilFilterResult.totalSelectableCount})
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onMouseDown={e => {
                                    e.preventDefault();
                                    setOpenTafsilDropdownRow(null);
                                    setQuickTafsilRowIdx(idx);
                                    setQuickTafsilType(recommendedMeta.defaultNewType);
                                    setQuickTafsilName(tafsilQuery);
                                  }}
                                  className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-black cursor-pointer"
                                >
                                  + تعریف سریع «{recommendedMeta.shortLabel}»
                                </button>
                              </div>
                            </div>
                          ) : (
                            matchingTafsilOptions.map((p, pIdx) => {
                              const isHighlighted = pIdx === tafsilHighlightIdx;
                              const isSelected = p.code === line.tafziliCode || p.name === line.tafziliName;
                              const fullPath = getTafsilFullPath(p, parties);
                              return (
                                <button
                                  key={p.id}
                                  type="button"
                                  onMouseDown={e => {
                                    e.preventDefault();
                                    handleSelectTafsilForRow(idx, p);
                                  }}
                                  onMouseEnter={() => setTafsilHighlightIdx(pIdx)}
                                  className={`w-full px-3.5 py-2.5 text-right flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                                    isHighlighted
                                      ? 'bg-teal-600 text-white'
                                      : isSelected
                                      ? 'bg-teal-50 dark:bg-teal-950/60 text-teal-950 dark:text-teal-200'
                                      : 'hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-900 dark:text-slate-100'
                                  }`}
                                >
                                  <div className="min-w-0 flex-1">
                                    <div className="flex items-center gap-2">
                                      <span
                                        className={`font-mono tabular-nums font-black text-sm px-1.5 py-0.5 rounded ${
                                          isHighlighted
                                            ? 'bg-black/25 text-amber-300'
                                            : 'bg-teal-500/15 text-teal-800 dark:text-teal-300'
                                        }`}
                                      >
                                        {p.code}
                                      </span>
                                      <span className="font-black text-sm truncate">{fullPath}</span>
                                    </div>
                                  </div>
                                  <span
                                    className={`px-2 py-0.5 rounded-md text-[11px] font-black shrink-0 ${
                                      isHighlighted
                                        ? 'bg-white/20 text-white'
                                        : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200'
                                    }`}
                                  >
                                    {PARTY_TYPE_META[p.type]?.label || p.type}
                                  </span>
                                </button>
                              );
                            })
                          )}
                        </div>
                      )}
                    </div>

                    {/* 3. Line Description Input (2 cols) */}
                    <div className="lg:col-span-2">
                      <div className="flex items-center justify-between mb-1.5">
                        <span className="text-xs font-black text-slate-700 dark:text-slate-300">شرح آرتیکل</span>
                        <button
                          type="button"
                          tabIndex={-1}
                          onClick={() => {
                            const prevDesc = idx > 0 ? lines[idx - 1]?.description : voucherDesc;
                            if (prevDesc) updateLine(idx, { description: prevDesc });
                          }}
                          title="کپی شرح از ردیف بالا یا شرح کلی سند (کلید F3)"
                          className="text-[11px] font-black text-indigo-600 dark:text-amber-300 hover:underline cursor-pointer mr-auto"
                        >
                          کپی شرح (F3)
                        </button>
                      </div>
                      <input
                        id={`vch-row-${idx}-desc`}
                        type="text"
                        value={line.description}
                        onFocus={() => {
                          setOpenAccountDropdownRow(null);
                          setOpenTafsilDropdownRow(null);
                        }}
                        onChange={e => updateLine(idx, { description: e.target.value })}
                        onKeyDown={e => {
                          if (e.key === 'F3') {
                            e.preventDefault();
                            const prevDesc = idx > 0 ? lines[idx - 1]?.description : voucherDesc;
                            if (prevDesc) updateLine(idx, { description: prevDesc });
                            return;
                          }
                          if (e.key === 'F4') {
                            e.preventDefault();
                            handleAutoBalanceLine(idx);
                            return;
                          }
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            if (!line.description.trim() && (idx > 0 ? lines[idx - 1]?.description : voucherDesc)) {
                              updateLine(idx, {
                                description: (idx > 0 ? lines[idx - 1]?.description : voucherDesc) || ''
                              });
                            }
                            focusField(`vch-row-${idx}-debit`);
                          }
                        }}
                        placeholder="شرح دقیق آرتیکل..."
                        className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-950 font-bold text-sm sm:text-[15px] text-slate-900 dark:text-white focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                      />
                    </div>

                    {/* 4. Debit Input with Live Comma Formatting & Toman Subtitle (2 cols) */}
                    <div className="lg:col-span-2">
                      <div className="flex items-center justify-between mb-1.5">
                        <span className="text-xs font-black text-emerald-700 dark:text-emerald-300">
                          بدهکار (ریال)
                        </span>
                        {line.debit > 0 && (
                          <span className="text-[11px] font-black text-emerald-700 dark:text-emerald-300">
                            {formatTomanSubtitle(line.debit)}
                          </span>
                        )}
                      </div>
                      <input
                        id={`vch-row-${idx}-debit`}
                        type="text"
                        inputMode="numeric"
                        dir="ltr"
                        value={formatThousandsEn(line.debit)}
                        onFocus={() => {
                          setOpenAccountDropdownRow(null);
                          setOpenTafsilDropdownRow(null);
                        }}
                        onChange={e => {
                          const val = parseNumericInput(e.target.value);
                          updateLine(idx, { debit: val, credit: val > 0 ? 0 : line.credit });
                        }}
                        onKeyDown={e => {
                          if (e.key === 'F4') {
                            e.preventDefault();
                            handleAutoBalanceLine(idx);
                            return;
                          }
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            if ((Number(line.debit) || 0) > 0) {
                              if (idx < lines.length - 1) {
                                focusField(`vch-row-${idx + 1}-acc`);
                              } else {
                                handleAddRowAndFocus(idx, line.description || voucherDesc);
                              }
                            } else {
                              focusField(`vch-row-${idx}-credit`);
                            }
                          }
                        }}
                        placeholder="0"
                        className={`w-full min-h-[44px] px-3 py-2 rounded-xl border font-mono tabular-nums font-black text-base sm:text-[17px] tracking-wide text-left focus:ring-2 focus:ring-emerald-500 focus:outline-none ${
                          line.debit > 0
                            ? 'border-emerald-500 bg-emerald-500/15 text-emerald-900 dark:text-emerald-200'
                            : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200'
                        }`}
                      />
                    </div>

                    {/* 5. Credit Input with Live Comma Formatting, Toman Subtitle + Quick Row Controls (2 cols) */}
                    <div className="lg:col-span-2">
                      <div className="flex items-center justify-between mb-1.5 gap-1">
                        <span className="text-xs font-black text-sky-700 dark:text-sky-300">
                          بستانکار (ریال)
                        </span>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            tabIndex={-1}
                            onClick={() => handleAutoBalanceLine(idx)}
                            title="تراز خودکار این ردیف با مابه‌التفات سند (کلید F4)"
                            className="px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/40 text-[11px] font-black text-emerald-800 dark:text-emerald-300 hover:bg-emerald-500/25 cursor-pointer"
                          >
                            تراز (F4)
                          </button>
                          <button
                            type="button"
                            tabIndex={-1}
                            onClick={() => handleMoveLine(idx, -1)}
                            disabled={idx === 0}
                            title="انتقال ردیف به بالا"
                            className="p-1 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 disabled:opacity-30 cursor-pointer"
                          >
                            <ArrowUp size={12} />
                          </button>
                          <button
                            type="button"
                            tabIndex={-1}
                            onClick={() => handleMoveLine(idx, 1)}
                            disabled={idx === lines.length - 1}
                            title="انتقال ردیف به پایین"
                            className="p-1 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 disabled:opacity-30 cursor-pointer"
                          >
                            <ArrowDown size={12} />
                          </button>
                          {lines.length > 2 && (
                            <button
                              type="button"
                              tabIndex={-1}
                              onClick={() => setLines(prev => prev.filter((_, i) => i !== idx))}
                              title="حذف این ردیف"
                              className="p-1 rounded-md border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/50 text-rose-600 dark:text-rose-300 cursor-pointer"
                            >
                              <Trash2 size={12} />
                            </button>
                          )}
                        </div>
                      </div>
                      <input
                        id={`vch-row-${idx}-credit`}
                        type="text"
                        inputMode="numeric"
                        dir="ltr"
                        value={formatThousandsEn(line.credit)}
                        onFocus={() => {
                          setOpenAccountDropdownRow(null);
                          setOpenTafsilDropdownRow(null);
                        }}
                        onChange={e => {
                          const val = parseNumericInput(e.target.value);
                          updateLine(idx, { credit: val, debit: val > 0 ? 0 : line.debit });
                        }}
                        onKeyDown={e => {
                          if (e.key === 'F4') {
                            e.preventDefault();
                            handleAutoBalanceLine(idx);
                            return;
                          }
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            if (idx < lines.length - 1) {
                              focusField(`vch-row-${idx + 1}-acc`);
                            } else if (!totals.isBalanced) {
                              handleAddRowAndFocus(idx, line.description || voucherDesc);
                            } else {
                              focusField('vch-submit-btn');
                            }
                          }
                        }}
                        placeholder="0"
                        className={`w-full min-h-[44px] px-3 py-2 rounded-xl border font-mono tabular-nums font-black text-base sm:text-[17px] tracking-wide text-left focus:ring-2 focus:ring-sky-500 focus:outline-none ${
                          line.credit > 0
                            ? 'border-sky-500 bg-sky-500/15 text-sky-900 dark:text-sky-200'
                            : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200'
                        }`}
                      />
                      {line.credit > 0 && (
                        <div className="mt-1 text-[11px] font-black text-sky-700 dark:text-sky-300 text-left">
                          {formatTomanSubtitle(line.credit)}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Sticky Bottom Double-Entry Balance Bar & Actions */}
          <div className="p-4 bg-slate-100 dark:bg-slate-800/95 border-t border-slate-200 dark:border-slate-700 rounded-b-2xl flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3 sm:gap-4 text-xs sm:text-sm">
              <div className="px-3.5 py-2 rounded-xl bg-emerald-500/15 border border-emerald-500/40">
                <span className="text-slate-800 dark:text-slate-200 ml-2 font-black">جمع بدهکار:</span>
                <span className="font-mono tabular-nums font-black text-base text-emerald-800 dark:text-emerald-300">
                  {formatRials(totals.debit)} ریال
                </span>
                {totals.debit > 0 && (
                  <span className="mr-2 text-xs font-bold text-emerald-700 dark:text-emerald-300">
                    ({formatTomanSubtitle(totals.debit)})
                  </span>
                )}
              </div>
              <div className="px-3.5 py-2 rounded-xl bg-sky-500/15 border border-sky-500/40">
                <span className="text-slate-800 dark:text-slate-200 ml-2 font-black">جمع بستانکار:</span>
                <span className="font-mono tabular-nums font-black text-base text-sky-800 dark:text-sky-300">
                  {formatRials(totals.credit)} ریال
                </span>
                {totals.credit > 0 && (
                  <span className="mr-2 text-xs font-bold text-sky-700 dark:text-sky-300">
                    ({formatTomanSubtitle(totals.credit)})
                  </span>
                )}
              </div>
              <div
                className={`px-3.5 py-2 rounded-xl border flex items-center gap-2 font-black ${
                  totals.isBalanced
                    ? 'bg-emerald-500/20 border-emerald-500 text-emerald-950 dark:text-emerald-200'
                    : 'bg-rose-500/15 border-rose-500/50 text-rose-800 dark:text-rose-200'
                }`}
              >
                <Scale size={16} />
                {totals.isBalanced ? (
                  <span>سند تراز و آماده ثبت است (اختلاف: ۰)</span>
                ) : (
                  <span className="font-mono tabular-nums">
                    اختلاف تراز: {formatRials(Math.abs(totals.diff))} ریال ({totals.diff > 0 ? 'کمبود بستانکار' : 'کمبود بدهکار'})
                  </span>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => handleAddRowAndFocus(lines.length - 1, lines[lines.length - 1]?.description || voucherDesc)}
                className="min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-xs sm:text-sm font-black text-slate-800 dark:text-slate-100 flex items-center gap-1.5 cursor-pointer hover:bg-slate-50"
              >
                <Plus size={15} />
                <span>افزودن ردیف (Insert)</span>
              </button>

              {!totals.isBalanced && Math.abs(totals.diff) > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    const lastIdx = lines.length - 1;
                    if (lines[lastIdx] && !lines[lastIdx].debit && !lines[lastIdx].credit) {
                      handleAutoBalanceLine(lastIdx);
                    } else {
                      const acc = postableAccounts[0];
                      setLines(prev => [
                        ...prev,
                        {
                          ...createEmptyLine(acc?.code || '1101', acc?.title || 'حساب تراز'),
                          debit: totals.diff < 0 ? Math.round(Math.abs(totals.diff)) : 0,
                          credit: totals.diff > 0 ? Math.round(totals.diff) : 0,
                          description: voucherDesc || lines[0]?.description || 'ردیف تراز سند'
                        }
                      ]);
                    }
                  }}
                  className="min-h-[42px] px-3.5 py-2 rounded-xl border border-indigo-400 dark:border-indigo-600 bg-indigo-50 dark:bg-indigo-950/50 text-indigo-800 dark:text-indigo-200 text-xs sm:text-sm font-black cursor-pointer"
                >
                  تراز خودکار سند (F4)
                </button>
              )}

              <button
                type="button"
                disabled={savingVoucher}
                onClick={() => handleSaveVoucher('DRAFT')}
                className="min-h-[42px] px-4 py-2 rounded-xl border border-amber-400 dark:border-amber-600 bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200 text-xs sm:text-sm font-black cursor-pointer"
              >
                ذخیره پیش‌نویس
              </button>

              <button
                id="vch-submit-btn"
                type="button"
                disabled={savingVoucher}
                onClick={() => handleSaveVoucher(voucherStatus === 'DRAFT' ? 'FINALIZED' : voucherStatus)}
                className="min-h-[42px] px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 focus:ring-4 focus:ring-emerald-400 text-white font-black text-xs sm:text-sm flex items-center gap-1.5 cursor-pointer shadow-md"
              >
                <Check size={16} />
                <span>{editingVoucherId ? 'ذخیره ویرایش سند (F2)' : 'ثبت نهایی سند دوبل (F2)'}</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // =========================================================================
  // VIEW 2: fin_voucher_list (Categorized Voucher Archive with Edit & Delete)
  // =========================================================================
  if (activeSubView === 'fin_voucher_list') {
    return (
      <div className="space-y-4">
        {/* Top Bar & KPIs */}
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div>
              <h2 className="text-sm sm:text-base font-black text-slate-900 dark:text-white flex items-center gap-2">
                <Archive size={18} className="text-indigo-600 shrink-0" />
                <span>بایگانی جامع اسناد حسابداری (تفکیک نوع سند، ویرایش و حذف) — «{selectedCompany.name}»</span>
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                فیلتر تفکیکی بر اساس نوع سند (عمومی، اتوماتیک، تولید، انبار، فروش، خرید، خزانه، افتتاحیه، اختتامیه و ...) با چاپ، کپی، ویرایش و حذف ایمن.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {openSubViewTab && (
                <button
                  type="button"
                  onClick={() => {
                    onClearEditingVoucher();
                    openSubViewTab('fin_voucher_new');
                  }}
                  className="min-h-[40px] px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black flex items-center gap-1.5 cursor-pointer"
                >
                  <Plus size={15} />
                  <span>صدور سند جدید</span>
                </button>
              )}
              <button
                type="button"
                onClick={() =>
                  exportRowsToCsv(
                    `بایگانی_اسناد_${selectedCompany.name}`,
                    ['شماره سند', 'تاریخ', 'نوع سند', 'وضعیت', 'کد عطف', 'شرح سند', 'بدهکار (ریال)', 'بستانکار (ریال)', 'تنظیم‌کننده'],
                    filteredVouchers.map(v => [
                      v.voucherNo,
                      v.dateJalali,
                      VOUCHER_TYPE_META[v.type]?.label || v.type,
                      VOUCHER_STATUS_META[v.status]?.label || v.status,
                      v.archiveCode || '-',
                      v.description,
                      (v.lines || []).reduce((s, l) => s + (Number(l.debit) || 0), 0),
                      (v.lines || []).reduce((s, l) => s + (Number(l.credit) || 0), 0),
                      v.createdBy || '-'
                    ])
                  )
                }
                className="min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1.5 cursor-pointer"
              >
                <Download size={14} />
                <span>خروجی CSV</span>
              </button>
            </div>
          </div>

          {/* Categorized Document Type Filter Strip */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1 custom-scrollbar">
            <button
              type="button"
              onClick={() => setArchiveTypeFilter('ALL')}
              className={`min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap cursor-pointer ${
                archiveTypeFilter === 'ALL'
                  ? 'bg-slate-900 dark:bg-indigo-600 text-white'
                  : 'border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
              }`}
            >
              همه اسناد ({voucherCountsByType.ALL || 0})
            </button>
            {VOUCHER_TYPES_ORDER.map(t => {
              const cnt = voucherCountsByType[t] || 0;
              return (
                <button
                  key={t}
                  type="button"
                  onClick={() => setArchiveTypeFilter(t)}
                  className={`min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap cursor-pointer ${
                    archiveTypeFilter === t
                      ? 'bg-slate-900 dark:bg-indigo-600 text-white'
                      : 'border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  {VOUCHER_TYPE_META[t].shortLabel} ({cnt})
                </button>
              );
            })}
          </div>

          {/* Secondary Search, Status, Source Module & Date Filters */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2.5 text-xs">
            <div className="lg:col-span-4 relative">
              <Search size={15} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={archiveSearch}
                onChange={e => setArchiveSearch(e.target.value)}
                placeholder="جستجوی شماره سند، کد بایگانی، شرح، کد معین یا تفصیلی..."
                className="w-full min-h-[40px] pr-9 pl-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
              />
            </div>
            <div className="lg:col-span-2">
              <select
                value={archiveStatusFilter}
                onChange={e => setArchiveStatusFilter(e.target.value as any)}
                className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
              >
                <option value="ALL">همه وضعیت‌ها</option>
                <option value="FINALIZED">فقط قطعی / تاییدشده</option>
                <option value="TEMPORARY">فقط موقت</option>
                <option value="DRAFT">فقط پیش‌نویس</option>
              </select>
            </div>
            <div className="lg:col-span-2">
              <select
                value={archiveSourceFilter}
                onChange={e => setArchiveSourceFilter(e.target.value)}
                className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
              >
                <option value="ALL">صادر شده از: همه</option>
                {availableSourceModules.map(src => (
                  <option key={src.label} value={src.label}>
                    {src.label} ({src.count.toLocaleString('fa-IR')})
                  </option>
                ))}
              </select>
            </div>
            <div className="lg:col-span-2">
              <input
                type="text"
                value={archiveDateFrom}
                onChange={e => setArchiveDateFrom(e.target.value)}
                placeholder="از تاریخ 1405/01/01"
                className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono text-center"
              />
            </div>
            <div className="lg:col-span-2">
              <input
                type="text"
                value={archiveDateTo}
                onChange={e => setArchiveDateTo(e.target.value)}
                placeholder="تا تاریخ 1405/12/29"
                className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono text-center"
              />
            </div>
          </div>

          {/* Summary Row */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 pt-1 text-xs">
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800">
              <div className="text-[11px] text-slate-500">اسناد نمایش‌داده‌شده</div>
              <div className="font-mono tabular-nums font-black text-base text-slate-900 dark:text-white mt-0.5">
                {archiveSummary.count.toLocaleString('fa-IR')} سند
              </div>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800">
              <div className="text-[11px] text-slate-500">جمع بدهکار فیلترشده</div>
              <div className="font-mono tabular-nums font-black text-base text-emerald-700 dark:text-emerald-300 mt-0.5">
                {formatRials(archiveSummary.totalDebit)} ریال
              </div>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800">
              <div className="text-[11px] text-slate-500">جمع بستانکار فیلترشده</div>
              <div className="font-mono tabular-nums font-black text-base text-indigo-700 dark:text-indigo-300 mt-0.5">
                {formatRials(archiveSummary.totalCredit)} ریال
              </div>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800">
              <div className="text-[11px] text-slate-500">اسناد اتوماتیک سیستمی</div>
              <div className="font-mono tabular-nums font-black text-base text-slate-900 dark:text-white mt-0.5">
                {archiveSummary.autoCount.toLocaleString('fa-IR')} سند
              </div>
            </div>
          </div>
        </div>

        {/* Vouchers List (Paginated 50/page to prevent freeze + Prev/Next navigation) */}
        {(() => {
          const totalArchivePages = Math.max(1, Math.ceil(filteredVouchers.length / ARCHIVE_PAGE_SIZE));
          const safeArchivePage = Math.min(Math.max(1, archivePage), totalArchivePages);
          const pagedVouchers = filteredVouchers.slice(
            (safeArchivePage - 1) * ARCHIVE_PAGE_SIZE,
            safeArchivePage * ARCHIVE_PAGE_SIZE
          );
          const archivePager = totalArchivePages > 1 ? (
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-bold text-slate-700 dark:text-slate-200">
                نمایش {(safeArchivePage - 1) * ARCHIVE_PAGE_SIZE + 1} تا {Math.min(safeArchivePage * ARCHIVE_PAGE_SIZE, filteredVouchers.length)} از {filteredVouchers.length.toLocaleString('fa-IR')} سند حسابداری
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={safeArchivePage <= 1}
                  onClick={() => setArchivePage(1)}
                  className="min-h-[34px] px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-800 font-bold disabled:opacity-40 cursor-pointer"
                >
                  ابتدا
                </button>
                <button
                  type="button"
                  disabled={safeArchivePage <= 1}
                  onClick={() => setArchivePage(p => Math.max(1, p - 1))}
                  className="min-h-[34px] px-3 py-1 rounded-lg border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-800 font-bold disabled:opacity-40 flex items-center gap-1 cursor-pointer"
                >
                  <ChevronRight size={14} />
                  <span>صفحه قبل</span>
                </button>
                <span className="px-2.5 py-1 rounded-lg bg-indigo-600 text-white font-mono font-black">
                  {safeArchivePage} / {totalArchivePages}
                </span>
                <button
                  type="button"
                  disabled={safeArchivePage >= totalArchivePages}
                  onClick={() => setArchivePage(p => Math.min(totalArchivePages, p + 1))}
                  className="min-h-[34px] px-3 py-1 rounded-lg border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-800 font-bold disabled:opacity-40 flex items-center gap-1 cursor-pointer"
                >
                  <span>صفحه بعد</span>
                  <ChevronLeft size={14} />
                </button>
                <button
                  type="button"
                  disabled={safeArchivePage >= totalArchivePages}
                  onClick={() => setArchivePage(totalArchivePages)}
                  className="min-h-[34px] px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-800 font-bold disabled:opacity-40 cursor-pointer"
                >
                  انتها
                </button>
              </div>
            </div>
          ) : null;

          return (
        <div className="space-y-3">
          {archivePager}
          {pagedVouchers.length === 0 ? (
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-10 text-center text-xs text-slate-500">
              هیچ سندی با فیلتر انتخابی در بایگانی یافت نشد.
            </div>
          ) : (
            pagedVouchers.map(v => {
              const vDebit = (v.lines || []).reduce((s, l) => s + (Number(l.debit) || 0), 0);
              const vCredit = (v.lines || []).reduce((s, l) => s + (Number(l.credit) || 0), 0);
              const isExpanded = expandedVoucherIds.has(v.id);
              const isConfirmingDelete = confirmDeleteVoucherId === v.id;
              const typeMeta = VOUCHER_TYPE_META[v.type] || { label: v.type, shortLabel: v.type, accent: 'text-slate-600' };
              const statusMeta = VOUCHER_STATUS_META[v.status] || { label: v.status, textClass: 'text-slate-600' };

              return (
                <div
                  key={v.id}
                  className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden"
                >
                  <div className="p-3.5 sm:p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                    <div
                      onClick={() =>
                        setExpandedVoucherIds(prev => {
                          const next = new Set(prev);
                          if (next.has(v.id)) next.delete(v.id);
                          else next.add(v.id);
                          return next;
                        })
                      }
                      className="flex-1 min-w-0 cursor-pointer space-y-1"
                    >
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="px-2.5 py-1 rounded-lg bg-slate-900 dark:bg-indigo-600 text-white font-mono tabular-nums font-black">
                          سند #{v.voucherNo}
                        </span>
                        <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400 font-bold">
                          {v.dateJalali}{v.timeExact ? ` — ${v.timeExact}` : ''}
                        </span>
                        <span className={`font-bold ${typeMeta.accent}`}>
                          {v.sayanVoucherTypeLabel || typeMeta.shortLabel}
                        </span>
                        <span className="text-slate-300 dark:text-slate-700">|</span>
                        <span className={`font-bold ${statusMeta.textClass}`}>
                          {v.sayanApprovalLabel || statusMeta.label}
                        </span>
                        {v.sourceModuleLabel && (
                          <span className="text-[11px] font-bold px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200/70 dark:border-emerald-900/60">
                            {v.sourceModuleLabel}
                          </span>
                        )}
                        {v.autoGenerated && !v.sourceModuleLabel && (
                          <span className="text-[11px] font-bold text-indigo-600 dark:text-indigo-400">
                            • اتوماتیک
                          </span>
                        )}
                        {(v.archiveCode || v.supportingDocRef) && (
                          <span className="font-mono text-[11px] text-slate-500">
                            بایگانی: {v.archiveCode || v.supportingDocRef}
                          </span>
                        )}
                        {v.archiveCode && v.supportingDocRef && v.supportingDocRef !== v.archiveCode && (
                          <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                            پشتیبان: {v.supportingDocRef}
                          </span>
                        )}
                      </div>
                      <div className="font-bold text-xs sm:text-sm text-slate-900 dark:text-white truncate">
                        {v.description}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-3">
                        <span>{(v.lines || []).length} آرتیکل</span>
                        <span className="font-mono tabular-nums font-bold text-emerald-700 dark:text-emerald-300">
                          بدهکار: {formatRials(vDebit)} ریال
                        </span>
                        <span className="font-mono tabular-nums font-bold text-indigo-700 dark:text-indigo-300">
                          بستانکار: {formatRials(vCredit)} ریال
                        </span>
                        <span>ثبت‌کننده: {v.createdBy || '-'}</span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      {onOpenDocumentWindow && (
                        <button
                          type="button"
                          onClick={() =>
                            onOpenDocumentWindow({
                              docType: 'voucher',
                              docId: v.id,
                              title: 'سند حسابداری',
                              docNumber: String(v.voucherNo || '')
                            })
                          }
                          className="min-h-[36px] px-2.5 py-1.5 rounded-lg border border-indigo-200 dark:border-indigo-800 bg-indigo-50/70 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                          title="باز کردن سند در پنجره شناور (قابل کوچک و تمام‌صفحه کردن)"
                        >
                          <Eye size={13} />
                          <span>پنجره سند</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => printVoucherDocument(v, selectedCompany.name)}
                        className="min-h-[36px] px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                      >
                        <Printer size={13} />
                        <span>چاپ</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (v.status === 'FINALIZED' && !settings.allowEditFinalizedVoucher) {
                            showToast('error', 'ویرایش سند قطعی در تنظیمات حسابداری مسدود است.');
                            return;
                          }
                          onStartEditVoucher(v.id);
                        }}
                        className="min-h-[36px] px-2.5 py-1.5 rounded-lg border border-indigo-200 dark:border-indigo-800 bg-indigo-50/70 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                      >
                        <Edit3 size={13} />
                        <span>ویرایش</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDuplicateVoucher(v)}
                        className="min-h-[36px] px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                      >
                        <Copy size={13} />
                        <span>کپی</span>
                      </button>
                      <select
                        value={v.status}
                        onChange={e => handleChangeVoucherStatus(v, e.target.value as ErpVoucher['status'])}
                        aria-label="تغییر وضعیت سند"
                        className="min-h-[36px] px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-[11px] font-bold"
                      >
                        <option value="DRAFT">پیش‌نویس</option>
                        <option value="TEMPORARY">موقت</option>
                        <option value="FINALIZED">قطعی</option>
                      </select>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteVoucherId(isConfirmingDelete ? null : v.id)}
                        className="min-h-[36px] px-2.5 py-1.5 rounded-lg border border-rose-200 dark:border-rose-900 bg-rose-50/70 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                      >
                        <Trash2 size={13} />
                        <span>حذف</span>
                      </button>
                    </div>
                  </div>

                  {isConfirmingDelete && (
                    <div className="px-4 py-3 bg-rose-50 dark:bg-rose-950/40 border-t border-rose-200 dark:border-rose-900 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-bold text-rose-800 dark:text-rose-200">
                        آیا از حذف دائمی سند حسابداری #{v.voucherNo} ({v.description}) اطمینان دارید؟
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleDeleteVoucher(v)}
                          className="min-h-[36px] px-3.5 py-1.5 rounded-lg bg-rose-600 text-white font-bold cursor-pointer"
                        >
                          تایید و حذف سند
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteVoucherId(null)}
                          className="min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 font-bold cursor-pointer"
                        >
                          انصراف
                        </button>
                      </div>
                    </div>
                  )}

                  {isExpanded && (
                    <div className="border-t border-slate-100 dark:border-slate-800 overflow-x-auto bg-slate-50/50 dark:bg-slate-950/30 p-3">
                      <table className="w-full text-right text-xs min-w-[640px]">
                        <thead>
                          <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 text-[11px]">
                            <th className="py-1.5 px-2 w-10">#</th>
                            <th className="py-1.5 px-2 w-24">کد حساب</th>
                            <th className="py-1.5 px-2">عنوان حساب</th>
                            <th className="py-1.5 px-2">تفصیل / مرکز هزینه</th>
                            <th className="py-1.5 px-2">شرح آرتیکل / پیگیری</th>
                            <th className="py-1.5 px-2 w-32">بدهکار</th>
                            <th className="py-1.5 px-2 w-32">بستانکار</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                          {(v.lines || []).map((l, idx) => (
                            <tr key={l.id || idx}>
                              <td className="py-1.5 px-2 font-mono text-slate-400">{idx + 1}</td>
                              <td className="py-1.5 px-2 font-mono tabular-nums font-bold text-indigo-700 dark:text-indigo-300">
                                {l.accountCode}
                              </td>
                              <td className="py-1.5 px-2 font-semibold text-slate-900 dark:text-white">
                                {l.accountTitle}
                              </td>
                              <td className="py-1.5 px-2 text-slate-600 dark:text-slate-300">
                                <div>{l.tafziliPath?.length ? l.tafziliPath.join(' / ') : l.tafziliName || '-'}</div>
                                {l.costCenterName && (
                                  <div className="text-[10px] font-bold text-rose-700 dark:text-rose-300 mt-0.5">
                                    مرکز هزینه: {l.costCenterName}
                                  </div>
                                )}
                              </td>
                              <td className="py-1.5 px-2 text-slate-600 dark:text-slate-400">
                                <div>{l.description || '-'}</div>
                                {(l.trackingNo || l.trackingDate) && (
                                  <div className="text-[10px] font-mono text-indigo-600 dark:text-indigo-400 mt-0.5">
                                    {l.trackingNo ? `پیگیری: ${l.trackingNo}` : ''}
                                    {l.trackingNo && l.trackingDate ? ' • ' : ''}
                                    {l.trackingDate ? `تاریخ پیگیری: ${l.trackingDate}` : ''}
                                  </div>
                                )}
                              </td>
                              <td className="py-1.5 px-2 font-mono tabular-nums font-bold text-emerald-700 dark:text-emerald-300">
                                {formatRials(l.debit)}
                              </td>
                              <td className="py-1.5 px-2 font-mono tabular-nums font-bold text-indigo-700 dark:text-indigo-300">
                                {formatRials(l.credit)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              );
            })
          )}
          {archivePager}
        </div>
          );
        })()}
      </div>
    );
  }

  // =========================================================================
  // VIEW 3: fin_supporting_docs (Supporting Documents Archive)
  // =========================================================================
  return (
    <div className="space-y-4">
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-sm sm:text-base font-black text-slate-900 dark:text-white flex items-center gap-2">
            <Paperclip size={18} className="text-indigo-600" />
            <span>بایگانی و مدیریت اسناد مثبته — «{selectedCompany.name}»</span>
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            ثبت، ویرایش، حذف و پیوند مستندات مثبته (فاکتور، فیش بانکی، قرارداد، بارنامه، قبض مالیاتی) به اسناد حسابداری.
          </p>
        </div>
        <button
          type="button"
          onClick={() =>
            exportRowsToCsv(
              `بایگانی_اسناد_مثبته_${selectedCompany.name}`,
              ['شماره مدرک', 'عنوان', 'نوع', 'تاریخ', 'مبلغ (ریال)', 'طرف حساب', 'سند مرتبط', 'شماره پیگیری'],
              filteredSupportingDocs.map(d => [
                d.docNo,
                d.title,
                SUPPORTING_DOC_TYPE_META[d.docType]?.label || d.docType,
                d.dateJalali,
                d.amountRials,
                d.partyName || '-',
                d.linkedVoucherNo ? `#${d.linkedVoucherNo}` : '-',
                d.referenceNo || '-'
              ])
            )
          }
          className="min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1.5 cursor-pointer"
        >
          <Download size={14} />
          <span>خروجی CSV</span>
        </button>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        {/* Form (5 cols) */}
        <div className="xl:col-span-5 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 sm:p-5 space-y-3 text-xs">
          <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-2.5">
            <h3 className="font-black text-sm text-slate-900 dark:text-white">
              {supForm.editingId ? 'ویرایش سند مثبته' : 'ثبت سند مثبته جدید در بایگانی'}
            </h3>
            {supForm.editingId && (
              <button
                type="button"
                onClick={() =>
                  setSupForm({
                    editingId: null,
                    docNo: '',
                    title: '',
                    docType: 'INVOICE',
                    dateJalali: getTodayJalali(),
                    amountRials: '',
                    partyName: '',
                    linkedVoucherId: '',
                    referenceNo: '',
                    notes: ''
                  })
                }
                className="text-xs font-bold text-slate-500 cursor-pointer"
              >
                انصراف
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-bold mb-1">شماره مدرک</label>
              <input
                type="text"
                value={supForm.docNo}
                onChange={e => setSupForm(p => ({ ...p, docNo: e.target.value }))}
                placeholder="خودکار یا دستی"
                className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono"
              />
            </div>
            <div>
              <label className="block font-bold mb-1">نوع سند مثبته</label>
              <select
                value={supForm.docType}
                onChange={e => setSupForm(p => ({ ...p, docType: e.target.value as ErpSupportingDoc['docType'] }))}
                className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
              >
                {(Object.keys(SUPPORTING_DOC_TYPE_META) as ErpSupportingDoc['docType'][]).map(k => (
                  <option key={k} value={k}>
                    {SUPPORTING_DOC_TYPE_META[k].label}
                  </option>
                ))}
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className="block font-bold mb-1">عنوان / شرح سند مثبته *</label>
              <input
                type="text"
                value={supForm.title}
                onChange={e => setSupForm(p => ({ ...p, title: e.target.value }))}
                placeholder="مثلاً فاکتور خرید چیپس پلی‌استر - شرکت پتروشیمی"
                className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
              />
            </div>
            <div>
              <label className="block font-bold mb-1">تاریخ مدرک</label>
              <input
                type="text"
                value={supForm.dateJalali}
                onChange={e => setSupForm(p => ({ ...p, dateJalali: e.target.value }))}
                className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono text-center"
              />
            </div>
            <div>
              <label className="block font-bold mb-1">مبلغ مدرک (ریال)</label>
              <input
                type="number"
                value={supForm.amountRials}
                onChange={e => setSupForm(p => ({ ...p, amountRials: e.target.value }))}
                className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono tabular-nums font-bold"
              />
            </div>
            <div>
              <label className="block font-bold mb-1">طرف حساب</label>
              <input
                type="text"
                value={supForm.partyName}
                onChange={e => setSupForm(p => ({ ...p, partyName: e.target.value }))}
                className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
              />
            </div>
            <div>
              <label className="block font-bold mb-1">شماره پیگیری / صیادی / عطف</label>
              <input
                type="text"
                value={supForm.referenceNo}
                onChange={e => setSupForm(p => ({ ...p, referenceNo: e.target.value }))}
                className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block font-bold mb-1">اتصال به سند حسابداری (اختیاری)</label>
              <select
                value={supForm.linkedVoucherId}
                onChange={e => setSupForm(p => ({ ...p, linkedVoucherId: e.target.value }))}
                className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
              >
                <option value="">— بدون اتصال فعلی —</option>
                {vouchers.slice(0, 300).map(v => (
                  <option key={v.id} value={v.id}>
                    سند #{v.voucherNo} ({v.dateJalali}) — {v.description}
                  </option>
                ))}
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className="block font-bold mb-1">یادداشت / محل فیزیکی زونکن</label>
              <input
                type="text"
                value={supForm.notes}
                onChange={e => setSupForm(p => ({ ...p, notes: e.target.value }))}
                placeholder="مثلاً زونکن خرید آبان - برگ ۴۲"
                className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
              />
            </div>
          </div>

          <button
            type="button"
            onClick={handleSaveSupportingDoc}
            className="w-full min-h-[44px] py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-black text-xs cursor-pointer"
          >
            {supForm.editingId ? 'ذخیره تغییرات سند مثبته' : 'ثبت سند مثبته در بایگانی'}
          </button>
        </div>

        {/* List (7 cols) */}
        <div className="xl:col-span-7 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
          <div className="flex flex-col sm:flex-row gap-2 text-xs">
            <div className="relative flex-1">
              <Search size={14} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={supSearch}
                onChange={e => setSupSearch(e.target.value)}
                placeholder="جستجو در شماره، عنوان، طرف حساب یا سند مرتبط..."
                className="w-full min-h-[40px] pr-8 pl-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
              />
            </div>
            <select
              value={supTypeFilter}
              onChange={e => setSupTypeFilter(e.target.value as any)}
              className="min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
            >
              <option value="ALL">همه انواع ({supportingDocs.length})</option>
              {(Object.keys(SUPPORTING_DOC_TYPE_META) as ErpSupportingDoc['docType'][]).map(k => (
                <option key={k} value={k}>
                  {SUPPORTING_DOC_TYPE_META[k].label}
                </option>
              ))}
            </select>
          </div>

          {(() => {
            const totalSupPages = Math.max(1, Math.ceil(filteredSupportingDocs.length / SUP_PAGE_SIZE));
            const safeSupPage = Math.min(Math.max(1, supPage), totalSupPages);
            const pagedSupDocs = filteredSupportingDocs.slice(
              (safeSupPage - 1) * SUP_PAGE_SIZE,
              safeSupPage * SUP_PAGE_SIZE
            );
            const supPager = totalSupPages > 1 ? (
              <div className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-bold text-slate-700 dark:text-slate-200">
                  صفحه {safeSupPage} از {totalSupPages} ({filteredSupportingDocs.length.toLocaleString('fa-IR')} مدرک)
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={safeSupPage <= 1}
                    onClick={() => setSupPage(p => Math.max(1, p - 1))}
                    className="min-h-[34px] px-3 py-1 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 font-bold disabled:opacity-40 cursor-pointer"
                  >
                    صفحه قبل
                  </button>
                  <button
                    type="button"
                    disabled={safeSupPage >= totalSupPages}
                    onClick={() => setSupPage(p => Math.min(totalSupPages, p + 1))}
                    className="min-h-[34px] px-3 py-1 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 font-bold disabled:opacity-40 cursor-pointer"
                  >
                    صفحه بعد
                  </button>
                </div>
              </div>
            ) : null;

            return (
            <>
          {supPager}
          <div className="space-y-2.5 max-h-[580px] overflow-y-auto overscroll-y-contain touch-pan-y custom-scrollbar">
            {pagedSupDocs.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                سند مثبته‌ای ثبت یا یافت نشد.
              </div>
            ) : (
              pagedSupDocs.map(doc => (
                <div
                  key={doc.id}
                  className="p-3 rounded-xl border border-slate-200 dark:border-slate-700/80 bg-slate-50/50 dark:bg-slate-800/40 space-y-2 text-xs"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono font-black text-indigo-700 dark:text-indigo-300">{doc.docNo}</span>
                        <span className="font-bold text-slate-900 dark:text-white">{doc.title}</span>
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5 flex flex-wrap items-center gap-2">
                        <span>{SUPPORTING_DOC_TYPE_META[doc.docType]?.label}</span>
                        <span>• {doc.dateJalali}</span>
                        {doc.partyName && <span>• {doc.partyName}</span>}
                        {doc.linkedVoucherNo && (
                          <button
                            type="button"
                            onClick={() => {
                              if (doc.linkedVoucherId) onStartEditVoucher(doc.linkedVoucherId);
                            }}
                            className="font-mono font-bold text-emerald-700 dark:text-emerald-300 underline cursor-pointer"
                          >
                            سند مرتبط #{doc.linkedVoucherNo}
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono tabular-nums font-black text-slate-900 dark:text-white ml-2">
                        {formatRials(doc.amountRials)} ریال
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setSupForm({
                            editingId: doc.id,
                            docNo: doc.docNo,
                            title: doc.title,
                            docType: doc.docType,
                            dateJalali: doc.dateJalali,
                            amountRials: String(doc.amountRials || ''),
                            partyName: doc.partyName || '',
                            linkedVoucherId: doc.linkedVoucherId || '',
                            referenceNo: doc.referenceNo || '',
                            notes: doc.notes || ''
                          })
                        }
                        className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 cursor-pointer"
                      >
                        <Edit3 size={13} />
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteSupId(confirmDeleteSupId === doc.id ? null : doc.id)}
                        className="p-2 rounded-lg border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/30 text-rose-600 cursor-pointer"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                  {confirmDeleteSupId === doc.id && (
                    <div className="pt-2 border-t border-rose-200 dark:border-rose-900 flex items-center justify-between gap-2">
                      <span className="font-bold text-rose-700 dark:text-rose-300">حذف این سند مثبته تایید شود؟</span>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={async () => {
                            await persistSupportingDocs(
                              supportingDocs.filter(x => x.id !== doc.id),
                              `سند مثبته «${doc.title}» حذف شد.`
                            );
                            setConfirmDeleteSupId(null);
                          }}
                          className="px-3 py-1 rounded-lg bg-rose-600 text-white font-bold cursor-pointer"
                        >
                          حذف قطعی
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteSupId(null)}
                          className="px-3 py-1 rounded-lg border border-slate-300 bg-white dark:bg-slate-800 font-bold cursor-pointer"
                        >
                          انصراف
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
          {supPager}
            </>
            );
          })()}
        </div>
      </div>
    </div>
  );
};
