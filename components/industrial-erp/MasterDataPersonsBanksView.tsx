import React, { useState, useMemo } from 'react';
import {
  Users,
  Building2,
  UserCheck,
  Search,
  Plus,
  Edit3,
  Trash2,
  CheckCircle2,
  AlertTriangle,
  Landmark,
  CreditCard,
  RefreshCw,
  FileSpreadsheet,
  Phone,
  MapPin,
  ShieldCheck,
  Wallet,
  BookOpen,
  ArrowUpRight,
  Download
} from 'lucide-react';
import { apiCall } from '../../services/apiService';
import { User } from '../../types';
import {
  ErpCompanySummary,
  IndustrialErpState,
  ErpParty,
  ErpPartyTag,
  ErpBankAccount,
  ErpAccount,
  ErpSubViewId
} from './types';

// ============================================================================
// IRANIAN FINANCIAL & TAX STANDARD HELPERS (Holoo / Sayan / Hamkaran / SAP BP)
// ============================================================================

export const PARTY_ROLE_TAGS: {
  id: ErpPartyTag;
  code: string;
  label: string;
  badgeClass: string;
  defaultType: ErpParty['type'];
}[] = [
  {
    id: '11_CUSTOMER',
    code: '11',
    label: '۱۱ - مشتریان و خریداران',
    badgeClass: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
    defaultType: 'CUSTOMER'
  },
  {
    id: '12_SUPPLIER',
    code: '12',
    label: '۱۲ - تامین‌کنندگان و فروشندگان',
    badgeClass: 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border-indigo-500/30',
    defaultType: 'SUPPLIER'
  },
  {
    id: '13_SHAREHOLDER',
    code: '13',
    label: '۱۳ - سهامداران و شرکا',
    badgeClass: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30',
    defaultType: 'OTHER'
  },
  {
    id: '14_CONTRACTOR',
    code: '14',
    label: '۱۴ - پیمانکاران و خدماتی',
    badgeClass: 'bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 border-cyan-500/30',
    defaultType: 'SUPPLIER'
  },
  {
    id: '15_PERSONNEL',
    code: '15',
    label: '۱۵ - پرسنل و تنخواه‌داران',
    badgeClass: 'bg-purple-500/15 text-purple-700 dark:text-purple-300 border-purple-500/30',
    defaultType: 'PERSONNEL'
  },
  {
    id: '16_COST_CENTER',
    code: '16',
    label: '۱۶ - مراکز هزینه و پروژه',
    badgeClass: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30',
    defaultType: 'COST_CENTER'
  }
];

export const IRANIAN_OFFICIAL_BANKS: { name: string; swiftCode: string; category: string }[] = [
  { name: 'بانک ملت', swiftCode: 'BKMTIRTH', category: 'تجاری بزرگ' },
  { name: 'بانک ملی ایران', swiftCode: 'BMJIIRTH', category: 'دولتی' },
  { name: 'بانک صادرات ایران', swiftCode: 'BSIRIRTH', category: 'تجاری بزرگ' },
  { name: 'بانک تجارت', swiftCode: 'BTEJIRTH', category: 'تجاری بزرگ' },
  { name: 'بانک سپه', swiftCode: 'SEPBIRTH', category: 'دولتی' },
  { name: 'بانک پاسارگاد', swiftCode: 'BKBPIRTH', category: 'خصوصی' },
  { name: 'بانک پارسیان', swiftCode: 'BKPAIRTH', category: 'خصوصی' },
  { name: 'بانک سامان', swiftCode: 'SABCIRTH', category: 'خصوصی' },
  { name: 'بانک اقتصاد نوین', swiftCode: 'BEGNIRTH', category: 'خصوصی' },
  { name: 'بانک صنعت و معدن', swiftCode: 'BOIMIRTH', category: 'تخصصی صنعتی' },
  { name: 'بانک کارآفرین', swiftCode: 'KBIDIRTH', category: 'خصوصی' },
  { name: 'بانک سینا', swiftCode: 'SINAIRTH', category: 'خصوصی' },
  { name: 'بانک شهر', swiftCode: 'CIYBIRTH', category: 'خصوصی' },
  { name: 'بانک خاورمیانه', swiftCode: 'MEBKIRTH', category: 'تخصصی شرکتی' },
  { name: 'بانک آینده', swiftCode: 'AYBKIRTH', category: 'خصوصی' },
  { name: 'بانک رفاه کارگران', swiftCode: 'REFAIRTH', category: 'تجاری' },
  { name: 'بانک کشاورزی', swiftCode: 'KESHIRTH', category: 'تخصصی' },
  { name: 'بانک مسکن', swiftCode: 'BKMNIRTH', category: 'تخصصی' },
  { name: 'بانک توسعه صادرات ایران', swiftCode: 'EDBIIRTH', category: 'تخصصی صادرات' },
  { name: 'بانک دی', swiftCode: 'DAYBIRTH', category: 'خصوصی' },
  { name: 'بانک گردشگری', swiftCode: 'TOSMIRTH', category: 'خصوصی' },
  { name: 'بانک ایران زمین', swiftCode: 'IRZAIRTH', category: 'خصوصی' },
  { name: 'بانک قرض‌الحسنه رسالت', swiftCode: 'RESBIRTH', category: 'قرض‌الحسنه' },
  { name: 'بانک قرض‌الحسنه مهر ایران', swiftCode: 'MEHRIRTH', category: 'قرض‌الحسنه' }
];

function normalizeDigitsToEnglish(val: string): string {
  return String(val || '')
    .replace(/[۰-۹]/g, d => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .trim();
}

function validateIranianNationalCode(raw: string, personKind: 'LEGAL' | 'NATURAL'): { valid: boolean; hint: string } {
  const clean = normalizeDigitsToEnglish(raw).replace(/\D/g, '');
  if (!clean) return { valid: true, hint: '' };
  if (personKind === 'LEGAL') {
    if (clean.length !== 11) {
      return { valid: false, hint: 'شناسه ملی اشخاص حقوقی باید دقیقاً ۱۱ رقم باشد.' };
    }
    return { valid: true, hint: 'شناسه ملی ۱۱ رقمی معتبر' };
  }
  if (clean.length !== 10) {
    return { valid: false, hint: 'کد ملی اشخاص حقیقی باید دقیقاً ۱۰ رقم باشد.' };
  }
  if (/^(\d)\1{9}$/.test(clean)) {
    return { valid: false, hint: 'کد ملی تکراری معتبر نیست.' };
  }
  const check = parseInt(clean[9], 10);
  let sum = 0;
  for (let i = 0; i < 9; i++) {
    sum += parseInt(clean[i], 10) * (10 - i);
  }
  const rem = sum % 11;
  const isValid = (rem < 2 && check === rem) || (rem >= 2 && check === 11 - rem);
  return isValid
    ? { valid: true, hint: 'کد ملی ۱۰ رقمی استاندارد' }
    : { valid: false, hint: 'رقم کنترل کد ملی نامعتبر است (استاندارد ثبت احوال).' };
}

function validateIranianSheba(raw: string): { valid: boolean; formatted: string; hint: string } {
  const clean = normalizeDigitsToEnglish(raw)
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
  if (!clean) return { valid: true, formatted: '', hint: '' };
  const withIr = clean.startsWith('IR') ? clean : `IR${clean}`;
  if (!/^IR\d{24}$/.test(withIr)) {
    return {
      valid: false,
      formatted: withIr,
      hint: 'شماره شبا باید شامل IR و دقیقاً ۲۴ رقم باشد (مجموعاً ۲۶ کاراکتر).'
    };
  }
  // ISO 7064 Mod 97-10 validation
  const rearranged = `${withIr.slice(4)}1827${withIr.slice(2, 4)}`;
  let remainder = 0;
  for (let i = 0; i < rearranged.length; i++) {
    remainder = (remainder * 10 + parseInt(rearranged[i], 10)) % 97;
  }
  return remainder === 1
    ? { valid: true, formatted: withIr, hint: 'شبا ۲۴ رقمی معتبر (کنترل بانک مرکزی ISO-7064)' }
    : { valid: false, formatted: withIr, hint: 'ارقام کنترلی شبا (Mod-97) معتبر نیست.' };
}

// ============================================================================
// 1. MASTER PERSONS VIEW (تعریف اشخاص حقیقی و حقوقی + اتصال خودکار به تفصیلی شناور)
// ============================================================================

interface MasterPersonsViewProps {
  selectedCompany: ErpCompanySummary;
  erpState: IndustrialErpState;
  persistErpState: (nextState: IndustrialErpState, toastText?: string) => Promise<void>;
  currentUser: User;
  openSubViewTab?: (subId: ErpSubViewId) => void;
}

export const MasterPersonsView: React.FC<MasterPersonsViewProps> = ({
  selectedCompany,
  erpState,
  persistErpState,
  openSubViewTab
}) => {
  const parties = useMemo(() => (erpState.parties || []).filter(p => !p.isGroup), [erpState.parties]);

  const generateNextPersonCode = (tagCode = '11') => {
    const prefix = `20${tagCode}`;
    const existingNums = parties
      .map(p => parseInt(normalizeDigitsToEnglish(p.code || p.tafziliCode || ''), 10))
      .filter(n => !isNaN(n) && String(n).startsWith(prefix));
    if (existingNums.length === 0) return `${prefix}01`;
    return String(Math.max(...existingNums) + 1);
  };

  const [selectedPartyId, setSelectedPartyId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [roleFilter, setRoleFilter] = useState<'ALL' | ErpPartyTag>('ALL');
  const [kindFilter, setKindFilter] = useState<'ALL' | 'LEGAL' | 'NATURAL'>('ALL');
  const [activeFormTab, setActiveFormTab] = useState<'IDENTITY' | 'FINANCIAL' | 'CONTACT' | 'LEDGER'>('IDENTITY');
  const [syncingSayanPersons, setSyncingSayanPersons] = useState<boolean>(false);
  const [statusFeedback, setStatusFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [pageIndex, setPageIndex] = useState<number>(0);
  const PAGE_SIZE = 40;

  const emptyForm = useMemo(
    () => ({
      code: generateNextPersonCode('11'),
      personKind: 'LEGAL' as 'LEGAL' | 'NATURAL',
      firstName: '',
      lastName: '',
      companyTitle: '',
      name: '',
      tags: ['11_CUSTOMER'] as ErpPartyTag[],
      type: 'CUSTOMER' as ErpParty['type'],
      nationalId: '',
      economicCode: '',
      registrationNo: '',
      postalCode: '',
      phone: '',
      mobile: '',
      email: '',
      province: 'تهران',
      city: 'تهران',
      address: '',
      bankName: 'بانک ملت',
      bankAccountNo: '',
      shebaNo: '',
      cardNo: '',
      defaultMoeinCode: '110201',
      creditLimitRials: 0,
      openingBalanceRials: 0,
      openingBalanceNature: 'NONE' as 'DEBIT' | 'CREDIT' | 'NONE',
      isActive: true,
      isBlacklisted: false,
      description: ''
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [parties.length]
  );

  const [form, setForm] = useState(emptyForm);

  // Calculate live debit/credit balance per party from finalized & temporary vouchers
  const partyLedgerStats = useMemo(() => {
    const map = new Map<
      string,
      { debit: number; credit: number; vouchersCount: number; recentLines: { voucherNo: number; date: string; desc: string; debit: number; credit: number }[] }
    >();
    const vouchers = erpState.vouchers || [];
    for (const v of vouchers) {
      for (const ln of v.lines || []) {
        const keyCode = (ln.tafziliCode || '').trim();
        const keyName = (ln.tafziliName || '').trim();
        if (!keyCode && !keyName) continue;
        const matched = parties.find(
          p =>
            (keyCode && (p.code === keyCode || p.tafziliCode === keyCode)) ||
            (keyName && p.name.trim() === keyName)
        );
        if (!matched) continue;
        const cur = map.get(matched.id) || { debit: 0, credit: 0, vouchersCount: 0, recentLines: [] };
        cur.debit += Number(ln.debit) || 0;
        cur.credit += Number(ln.credit) || 0;
        cur.vouchersCount += 1;
        if (cur.recentLines.length < 15) {
          cur.recentLines.push({
            voucherNo: v.voucherNo,
            date: v.dateJalali,
            desc: ln.description || v.description,
            debit: Number(ln.debit) || 0,
            credit: Number(ln.credit) || 0
          });
        }
        map.set(matched.id, cur);
      }
    }
    return map;
  }, [erpState.vouchers, parties]);

  const inferPartyTags = (p: ErpParty): ErpPartyTag[] => {
    if (Array.isArray(p.tags) && p.tags.length > 0) return p.tags;
    if (p.type === 'CUSTOMER') return ['11_CUSTOMER'];
    if (p.type === 'SUPPLIER') return ['12_SUPPLIER'];
    if (p.type === 'PERSONNEL') return ['15_PERSONNEL'];
    if (p.type === 'COST_CENTER') return ['16_COST_CENTER'];
    return ['11_CUSTOMER'];
  };

  const inferPersonKind = (p: ErpParty): 'LEGAL' | 'NATURAL' => {
    if (p.personKind) return p.personKind;
    if (/شرکت|مجتمع|کارخانه|سازمان|موسسه|بازرگانی|نساجی|تولیدی|گروه/i.test(p.name)) return 'LEGAL';
    return 'NATURAL';
  };

  const filteredParties = useMemo(() => {
    const q = normalizeDigitsToEnglish(searchQuery).toLowerCase();
    return parties.filter(p => {
      const tags = inferPartyTags(p);
      const kind = inferPersonKind(p);
      if (roleFilter !== 'ALL' && !tags.includes(roleFilter)) return false;
      if (kindFilter !== 'ALL' && kind !== kindFilter) return false;
      if (!q) return true;
      const hay = `${p.code || ''} ${p.tafziliCode || ''} ${p.name || ''} ${p.nationalId || ''} ${p.economicCode || ''} ${p.phone || ''} ${p.mobile || ''} ${p.city || ''}`
        .toLowerCase();
      return hay.includes(q);
    });
  }, [parties, searchQuery, roleFilter, kindFilter]);

  const pagedParties = useMemo(() => {
    const start = pageIndex * PAGE_SIZE;
    return filteredParties.slice(start, start + PAGE_SIZE);
  }, [filteredParties, pageIndex]);

  const handleSelectParty = (p: ErpParty) => {
    setSelectedPartyId(p.id);
    const kind = inferPersonKind(p);
    const tags = inferPartyTags(p);
    setForm({
      code: p.code || p.tafziliCode || '',
      personKind: kind,
      firstName: p.firstName || '',
      lastName: p.lastName || (kind === 'NATURAL' ? p.name : ''),
      companyTitle: p.companyTitle || (kind === 'LEGAL' ? p.name : ''),
      name: p.name || '',
      tags,
      type: p.type || 'CUSTOMER',
      nationalId: p.nationalId || '',
      economicCode: p.economicCode || '',
      registrationNo: p.registrationNo || '',
      postalCode: p.postalCode || '',
      phone: p.phone || '',
      mobile: p.mobile || '',
      email: p.email || '',
      province: p.province || 'تهران',
      city: p.city || 'تهران',
      address: p.address || '',
      bankName: p.bankName || 'بانک ملت',
      bankAccountNo: p.bankAccountNo || '',
      shebaNo: p.shebaNo || '',
      cardNo: p.cardNo || '',
      defaultMoeinCode: p.defaultMoeinCode || (p.type === 'SUPPLIER' ? '210101' : '110201'),
      creditLimitRials: Number(p.creditLimitRials) || 0,
      openingBalanceRials: Number(p.openingBalanceRials) || 0,
      openingBalanceNature: p.openingBalanceNature || 'NONE',
      isActive: p.isActive !== false,
      isBlacklisted: p.isBlacklisted === true,
      description: p.description || ''
    });
  };

  const handleResetNew = () => {
    setSelectedPartyId(null);
    setForm({
      ...emptyForm,
      code: generateNextPersonCode('11')
    });
    setActiveFormTab('IDENTITY');
  };

  const toggleTag = (tagId: ErpPartyTag) => {
    setForm(prev => {
      const exists = prev.tags.includes(tagId);
      const nextTags = exists
        ? prev.tags.filter(t => t !== tagId)
        : [...prev.tags, tagId];
      const finalTags: ErpPartyTag[] = nextTags.length > 0 ? nextTags : ['11_CUSTOMER'];
      const primaryMeta = PARTY_ROLE_TAGS.find(t => t.id === finalTags[0]);
      const nextCode =
        !selectedPartyId && String(prev.code || '').startsWith('20')
          ? generateNextPersonCode(primaryMeta?.code || '11')
          : prev.code;
      return {
        ...prev,
        tags: finalTags,
        type: primaryMeta?.defaultType || prev.type,
        defaultMoeinCode:
          primaryMeta?.defaultType === 'SUPPLIER'
            ? '210101'
            : primaryMeta?.defaultType === 'PERSONNEL'
            ? '210301'
            : '110201',
        code: nextCode
      };
    });
  };

  const computedDisplayName = useMemo(() => {
    if (form.personKind === 'LEGAL') {
      return (form.companyTitle || form.name).trim();
    }
    const combined = `${form.firstName || ''} ${form.lastName || ''}`.trim();
    return combined || form.name.trim();
  }, [form.personKind, form.companyTitle, form.firstName, form.lastName, form.name]);

  const nationalCheck = useMemo(
    () => validateIranianNationalCode(form.nationalId, form.personKind),
    [form.nationalId, form.personKind]
  );

  const shebaCheck = useMemo(() => validateIranianSheba(form.shebaNo), [form.shebaNo]);

  const handleSavePerson = async () => {
    const finalName = computedDisplayName;
    const cleanCode = normalizeDigitsToEnglish(form.code) || generateNextPersonCode('11');
    if (!finalName) {
      setStatusFeedback({
        type: 'error',
        text: form.personKind === 'LEGAL' ? 'لطفاً نام رسمی شرکت / شخص حقوقی را وارد کنید.' : 'لطفاً نام و نام خانوادگی شخص حقیقی را وارد کنید.'
      });
      return;
    }

    const duplicateCode = parties.find(
      p => p.id !== selectedPartyId && (p.code === cleanCode || p.tafziliCode === cleanCode)
    );
    if (duplicateCode) {
      setStatusFeedback({
        type: 'error',
        text: `کد تفصیلی ${cleanCode} قبلاً برای «${duplicateCode.name}» ثبت شده است.`
      });
      return;
    }

    const partyRecord: ErpParty = {
      id: selectedPartyId || `pty_${Date.now()}`,
      code: cleanCode,
      tafziliCode: cleanCode,
      name: finalName,
      personKind: form.personKind,
      firstName: form.firstName.trim(),
      lastName: form.lastName.trim(),
      companyTitle: form.companyTitle.trim(),
      tags: form.tags,
      type: form.type,
      nationalId: normalizeDigitsToEnglish(form.nationalId),
      economicCode: normalizeDigitsToEnglish(form.economicCode),
      registrationNo: normalizeDigitsToEnglish(form.registrationNo),
      postalCode: normalizeDigitsToEnglish(form.postalCode),
      phone: normalizeDigitsToEnglish(form.phone),
      mobile: normalizeDigitsToEnglish(form.mobile),
      email: form.email.trim(),
      province: form.province.trim(),
      city: form.city.trim() || 'تهران',
      address: form.address.trim(),
      bankName: form.bankName.trim(),
      bankAccountNo: normalizeDigitsToEnglish(form.bankAccountNo),
      shebaNo: shebaCheck.formatted || normalizeDigitsToEnglish(form.shebaNo),
      cardNo: normalizeDigitsToEnglish(form.cardNo),
      defaultMoeinCode: form.defaultMoeinCode,
      creditLimitRials: Number(form.creditLimitRials) || 0,
      openingBalanceRials: Number(form.openingBalanceRials) || 0,
      openingBalanceNature: form.openingBalanceNature,
      isActive: form.isActive,
      isBlacklisted: form.isBlacklisted,
      description: form.description.trim()
    };

    const nextParties = selectedPartyId
      ? (erpState.parties || []).map(p => (p.id === selectedPartyId ? { ...p, ...partyRecord } : p))
      : [partyRecord, ...(erpState.parties || [])];

    // Automatically synchronize floating Tafsil account in chartOfAccounts (Standard Iranian Accounting)
    const existingAccounts = [...(erpState.chartOfAccounts || [])];
    const tafsilIdx = existingAccounts.findIndex(
      a => a.level === 'TAFZILI' && a.code === cleanCode
    );
    const tafsilAccount: ErpAccount = {
      id: tafsilIdx >= 0 ? existingAccounts[tafsilIdx].id : `acc_taf_${cleanCode}`,
      code: cleanCode,
      title: finalName,
      level: 'TAFZILI',
      parentCode: form.defaultMoeinCode || '110201',
      layerDepth: 4,
      layerTitle: 'تفصیلی شناور اشخاص',
      category: form.type === 'SUPPLIER' ? 'LIABILITY' : 'ASSET',
      nature: form.type === 'SUPPLIER' ? 'CREDIT' : 'BOTH',
      acceptsVoucher: true,
      isActive: form.isActive,
      description: `تفصیلی شناور شخص (${form.personKind === 'LEGAL' ? 'حقوقی' : 'حقیقی'}) - کد ملی/شناسه: ${partyRecord.nationalId || '-'}`
    };

    if (tafsilIdx >= 0) {
      existingAccounts[tafsilIdx] = { ...existingAccounts[tafsilIdx], ...tafsilAccount };
    } else {
      existingAccounts.push(tafsilAccount);
    }

    await persistErpState(
      {
        ...erpState,
        parties: nextParties,
        chartOfAccounts: existingAccounts
      },
      `شخص «${finalName}» با کد تفصیلی شناور ${cleanCode} ذخیره و با درختواره حسابداری همگام شد.`
    );

    setSelectedPartyId(partyRecord.id);
    setStatusFeedback({
      type: 'success',
      text: `پرونده «${finalName}» (تفصیلی ${cleanCode}) با موفقیت ذخیره شد.`
    });
    setTimeout(() => setStatusFeedback(null), 4000);
  };

  const handleDeletePerson = async (party: ErpParty) => {
    const ledger = partyLedgerStats.get(party.id);
    if (ledger && ledger.vouchersCount > 0) {
      setStatusFeedback({
        type: 'error',
        text: `شخص «${party.name}» دارای ${ledger.vouchersCount} گردش در اسناد حسابداری است و طبق استاندارد مالی قابل حذف نیست (می‌توانید وضعیت را غیرفعال کنید).`
      });
      return;
    }
    const nextParties = (erpState.parties || []).filter(p => p.id !== party.id);
    await persistErpState(
      { ...erpState, parties: nextParties },
      `پرونده «${party.name}» حذف شد.`
    );
    if (selectedPartyId === party.id) {
      handleResetNew();
    }
  };

  const handleImportFromSayan = async () => {
    setSyncingSayanPersons(true);
    setStatusFeedback(null);
    try {
      const res = await apiCall<any>('/sayan/search-persons?q=');
      const list: any[] = Array.isArray(res) ? res : Array.isArray(res?.items) ? res.items : Array.isArray(res?.data) ? res.data : [];
      if (list.length === 0) {
        setStatusFeedback({
          type: 'error',
          text: 'در حال حاضر سرویسی از سایان پاسخ نداد یا لیستی یافت نشد. می‌توانید اشخاص را مستقیم تعریف کنید.'
        });
        return;
      }
      const existingByCode = new Set((erpState.parties || []).map(p => p.code));
      const imported: ErpParty[] = [];
      list.slice(0, 250).forEach((row, idx) => {
        const code = String(row.code || row.tafsiliCode || row.PersonCode || 201100 + idx).trim();
        const name = String(row.name || row.title || row.PersonName || '').trim();
        if (!name || existingByCode.has(code)) return;
        existingByCode.add(code);
        const isLegal = /شرکت|نساجی|بازرگانی|تولیدی|مجتمع|کارخانه/.test(name);
        imported.push({
          id: `pty_syn_${code}_${Date.now()}_${idx}`,
          code,
          tafziliCode: code,
          name,
          personKind: isLegal ? 'LEGAL' : 'NATURAL',
          companyTitle: isLegal ? name : '',
          lastName: !isLegal ? name : '',
          tags: ['11_CUSTOMER'],
          type: 'CUSTOMER',
          nationalId: String(row.nationalId || row.NationalCode || ''),
          economicCode: String(row.economicCode || ''),
          phone: String(row.phone || row.tel || ''),
          city: String(row.city || 'تهران'),
          creditLimitRials: 0,
          isActive: true
        });
      });

      if (imported.length === 0) {
        setStatusFeedback({
          type: 'success',
          text: 'کلیه اشخاص سایان از قبل در دیتابیس این شرکت موجود هستند.'
        });
        return;
      }

      await persistErpState(
        {
          ...erpState,
          parties: [...imported, ...(erpState.parties || [])]
        },
        `${imported.length} شخص جدید از دیتابیس سایان دریافت و به تفصیلی‌های شرکت اضافه شد.`
      );
      setStatusFeedback({
        type: 'success',
        text: `${imported.length} شخص از سایان با موفقیت همگام‌سازی شد.`
      });
    } catch (err: any) {
      setStatusFeedback({
        type: 'error',
        text: err?.message || 'خطا در ارتباط با وب‌سرویس اشخاص سایان'
      });
    } finally {
      setSyncingSayanPersons(false);
    }
  };

  const handleExportCsv = () => {
    const headers = ['کد تفصیلی', 'نام شخص / شرکت', 'نوع شخصیت', 'نقش‌ها', 'شناسه/کد ملی', 'کد اقتصادی', 'تلفن', 'شهر', 'شماره شبا', 'سقف اعتبار (ریال)'];
    const rows = filteredParties.map(p => [
      p.code || '',
      `"${(p.name || '').replace(/"/g, '""')}"`,
      inferPersonKind(p) === 'LEGAL' ? 'حقوقی' : 'حقیقی',
      `"${inferPartyTags(p).join(' | ')}"`,
      p.nationalId || '',
      p.economicCode || '',
      p.phone || p.mobile || '',
      p.city || '',
      p.shebaNo || '',
      String(p.creditLimitRials || 0)
    ]);
    const csv = '\uFEFF' + [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `persons_${selectedCompany.id}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // KPI Counters
  const kpiCounts = useMemo(() => {
    let customers = 0;
    let suppliers = 0;
    let legal = 0;
    let natural = 0;
    for (const p of parties) {
      const tags = inferPartyTags(p);
      if (tags.includes('11_CUSTOMER')) customers++;
      if (tags.includes('12_SUPPLIER') || tags.includes('14_CONTRACTOR')) suppliers++;
      if (inferPersonKind(p) === 'LEGAL') legal++;
      else natural++;
    }
    return { total: parties.length, customers, suppliers, legal, natural };
  }, [parties]);

  const activeLedger = selectedPartyId ? partyLedgerStats.get(selectedPartyId) : undefined;

  return (
    <div className="flex-1 min-h-0 h-full block overflow-y-auto overflow-x-hidden overscroll-y-contain touch-pan-y p-3 md:p-5 pb-24 lg:pb-10 space-y-4 custom-scrollbar">
      {/* Top Executive Summary Strip */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 flex flex-col lg:flex-row items-start lg:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-indigo-500/15 border border-indigo-500/30 flex items-center justify-center text-indigo-600 dark:text-indigo-300 shrink-0">
            <Users size={22} />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="font-black text-sm md:text-base text-slate-900 dark:text-white">
                تعریف اشخاص و طرف‌حساب‌ها (Master Business Partners)
              </h2>
              <span className="px-2 py-0.5 rounded-lg bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 text-[10px] font-black">
                سینک خودکار با تفصیلی شناور (سطح ۴ کدینگ)
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              تعریف یکپارچه مشتریان، تامین‌کنندگان، سهامداران، پیمانکاران و پرسنل در «{selectedCompany.name}» با کنترل استاندارد شناسه ملی، کد اقتصادی و شبا
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={handleResetNew}
            className="px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-black text-xs flex items-center gap-1.5 cursor-pointer shadow-xs"
          >
            <Plus size={15} />
            <span>تعریف شخص جدید</span>
          </button>
          <button
            type="button"
            onClick={handleImportFromSayan}
            disabled={syncingSayanPersons}
            className="px-3 py-2 rounded-xl bg-indigo-500/15 hover:bg-indigo-500/25 text-indigo-700 dark:text-indigo-300 border border-indigo-500/30 font-bold text-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw size={14} className={syncingSayanPersons ? 'animate-spin' : ''} />
            <span>دریافت اشخاص از سایان</span>
          </button>
          <button
            type="button"
            onClick={handleExportCsv}
            className="px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 font-bold text-xs flex items-center gap-1.5 cursor-pointer"
          >
            <Download size={14} />
            <span>خروجی اکسل (CSV)</span>
          </button>
          {openSubViewTab && (
            <button
              type="button"
              onClick={() => openSubViewTab('fin_tafsili')}
              className="px-3 py-2 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 font-bold text-xs flex items-center gap-1.5 cursor-pointer"
            >
              <ArrowUpRight size={14} />
              <span>درختواره تفصیلی‌ها</span>
            </button>
          )}
        </div>
      </div>

      {/* KPI Quick Filter Pills */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
        <button
          type="button"
          onClick={() => {
            setRoleFilter('ALL');
            setKindFilter('ALL');
            setPageIndex(0);
          }}
          className={`p-3 rounded-2xl border text-right transition cursor-pointer ${
            roleFilter === 'ALL' && kindFilter === 'ALL'
              ? 'bg-blue-600 text-white border-blue-500'
              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800'
          }`}
        >
          <div className="text-[11px] opacity-80 font-bold">کل اشخاص و تفصیلی‌ها</div>
          <div className="text-lg font-black font-mono mt-0.5">{kpiCounts.total}</div>
        </button>

        <button
          type="button"
          onClick={() => {
            setRoleFilter('11_CUSTOMER');
            setPageIndex(0);
          }}
          className={`p-3 rounded-2xl border text-right transition cursor-pointer ${
            roleFilter === '11_CUSTOMER'
              ? 'bg-blue-600 text-white border-blue-500'
              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800'
          }`}
        >
          <div className="text-[11px] opacity-80 font-bold">۱۱ - مشتریان و خریداران</div>
          <div className="text-lg font-black font-mono mt-0.5 text-emerald-600 dark:text-emerald-400">{kpiCounts.customers}</div>
        </button>

        <button
          type="button"
          onClick={() => {
            setRoleFilter('12_SUPPLIER');
            setPageIndex(0);
          }}
          className={`p-3 rounded-2xl border text-right transition cursor-pointer ${
            roleFilter === '12_SUPPLIER'
              ? 'bg-blue-600 text-white border-blue-500'
              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800'
          }`}
        >
          <div className="text-[11px] opacity-80 font-bold">۱۲ - تامین‌کنندگان و فروشندگان</div>
          <div className="text-lg font-black font-mono mt-0.5 text-indigo-600 dark:text-indigo-400">{kpiCounts.suppliers}</div>
        </button>

        <button
          type="button"
          onClick={() => {
            setKindFilter(kindFilter === 'LEGAL' ? 'ALL' : 'LEGAL');
            setPageIndex(0);
          }}
          className={`p-3 rounded-2xl border text-right transition cursor-pointer ${
            kindFilter === 'LEGAL'
              ? 'bg-blue-600 text-white border-blue-500'
              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800'
          }`}
        >
          <div className="text-[11px] opacity-80 font-bold">اشخاص حقوقی (شرکت‌ها)</div>
          <div className="text-lg font-black font-mono mt-0.5">{kpiCounts.legal}</div>
        </button>

        <button
          type="button"
          onClick={() => {
            setKindFilter(kindFilter === 'NATURAL' ? 'ALL' : 'NATURAL');
            setPageIndex(0);
          }}
          className={`p-3 rounded-2xl border text-right transition cursor-pointer ${
            kindFilter === 'NATURAL'
              ? 'bg-blue-600 text-white border-blue-500'
              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800'
          }`}
        >
          <div className="text-[11px] opacity-80 font-bold">اشخاص حقیقی</div>
          <div className="text-lg font-black font-mono mt-0.5">{kpiCounts.natural}</div>
        </button>
      </div>

      {statusFeedback && (
        <div
          className={`px-4 py-3 rounded-xl border text-xs font-bold flex items-center gap-2 ${
            statusFeedback.type === 'success'
              ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-800 dark:text-emerald-200'
              : 'bg-rose-500/15 border-rose-500/30 text-rose-800 dark:text-rose-200'
          }`}
        >
          {statusFeedback.type === 'success' ? <CheckCircle2 size={16} /> : <AlertTriangle size={16} />}
          <span>{statusFeedback.text}</span>
        </div>
      )}

      {/* Main Split Master-Detail Workspace */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        {/* RIGHT PANE (5 COLS): Master Directory & Searchable List */}
        <div className="xl:col-span-5 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-black text-xs md:text-sm text-slate-900 dark:text-white flex items-center gap-1.5">
              <BookOpen size={15} className="text-indigo-500" />
              <span>فهرست اشخاص و کدهای تفصیلی ({filteredParties.length})</span>
            </h3>
            <select
              value={roleFilter}
              onChange={e => {
                setRoleFilter(e.target.value as any);
                setPageIndex(0);
              }}
              className="px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-[11px] font-bold"
            >
              <option value="ALL">همه تگ‌های نقش (۱۱ تا ۱۶)</option>
              {PARTY_ROLE_TAGS.map(t => (
                <option key={t.id} value={t.id}>
                  {t.label}
                </option>
              ))}
            </select>
          </div>

          <div className="relative">
            <Search size={15} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={e => {
                setSearchQuery(e.target.value);
                setPageIndex(0);
              }}
              placeholder="جستجو بر اساس نام، کد تفصیلی، شناسه/کد ملی، تلفن، شهر..."
              className="w-full pr-9 pl-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-bold"
            />
          </div>

          <div className="space-y-2 max-h-[540px] overflow-y-auto pr-0.5 custom-scrollbar">
            {pagedParties.length === 0 ? (
              <div className="text-center py-10 text-xs text-slate-400 font-bold">
                هیچ شخصی با این فیلتر یافت نشد.
              </div>
            ) : (
              pagedParties.map(p => {
                const isSelected = selectedPartyId === p.id;
                const kind = inferPersonKind(p);
                const tags = inferPartyTags(p);
                const ledger = partyLedgerStats.get(p.id);
                const netBalance = (ledger?.debit || 0) - (ledger?.credit || 0);
                return (
                  <div
                    key={p.id}
                    onClick={() => handleSelectParty(p)}
                    className={`p-3 rounded-xl border transition cursor-pointer flex items-start justify-between gap-2 ${
                      isSelected
                        ? 'border-indigo-500 bg-indigo-500/10 dark:bg-indigo-500/15 shadow-xs'
                        : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                    }`}
                  >
                    <div className="space-y-1 min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="px-2 py-0.5 rounded-md bg-slate-900 text-white dark:bg-slate-800 dark:text-lime-300 font-mono font-black text-[11px]">
                          {p.code || p.tafziliCode}
                        </span>
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                            kind === 'LEGAL'
                              ? 'bg-blue-500/15 text-blue-700 dark:text-blue-300'
                              : 'bg-purple-500/15 text-purple-700 dark:text-purple-300'
                          }`}
                        >
                          {kind === 'LEGAL' ? 'حقوقی' : 'حقیقی'}
                        </span>
                        <span className="font-black text-xs text-slate-900 dark:text-white truncate">
                          {p.name}
                        </span>
                      </div>

                      <div className="flex items-center gap-1.5 flex-wrap">
                        {tags.map(tg => {
                          const meta = PARTY_ROLE_TAGS.find(m => m.id === tg);
                          if (!meta) return null;
                          return (
                            <span
                              key={tg}
                              className={`px-1.5 py-0.5 rounded border text-[10px] font-bold ${meta.badgeClass}`}
                            >
                              {meta.label}
                            </span>
                          );
                        })}
                        {p.city && (
                          <span className="text-[10px] text-slate-500 flex items-center gap-0.5">
                            <MapPin size={10} />
                            {p.city}
                          </span>
                        )}
                      </div>

                      <div className="text-[11px] text-slate-500 font-mono flex items-center gap-3 flex-wrap">
                        {p.nationalId && <span>شناسه/ملی: {p.nationalId}</span>}
                        {(p.phone || p.mobile) && <span>تلفن: {p.phone || p.mobile}</span>}
                      </div>
                    </div>

                    <div className="text-left shrink-0 flex flex-col items-end justify-between gap-1">
                      <div
                        className={`text-[11px] font-mono font-black ${
                          netBalance > 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : netBalance < 0
                            ? 'text-rose-600 dark:text-rose-400'
                            : 'text-slate-400'
                        }`}
                      >
                        {netBalance === 0
                          ? 'بی‌حساب'
                          : `${Math.abs(netBalance).toLocaleString()} ${netBalance > 0 ? 'بد' : 'بس'}`}
                      </div>
                      <button
                        type="button"
                        onClick={e => {
                          e.stopPropagation();
                          handleDeletePerson(p);
                        }}
                        className="p-1 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-500/10"
                        title="حذف شخص (در صورت نداشتن گردش سند)"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {filteredParties.length > PAGE_SIZE && (
            <div className="flex items-center justify-between pt-2 border-t border-slate-200 dark:border-slate-800 text-xs">
              <button
                type="button"
                disabled={pageIndex === 0}
                onClick={() => setPageIndex(p => Math.max(0, p - 1))}
                className="px-3 py-1 rounded-lg border disabled:opacity-40 font-bold cursor-pointer"
              >
                صفحه قبل
              </button>
              <span className="font-mono text-[11px]">
                صفحه {pageIndex + 1} از {Math.ceil(filteredParties.length / PAGE_SIZE)}
              </span>
              <button
                type="button"
                disabled={(pageIndex + 1) * PAGE_SIZE >= filteredParties.length}
                onClick={() => setPageIndex(p => p + 1)}
                className="px-3 py-1 rounded-lg border disabled:opacity-40 font-bold cursor-pointer"
              >
                صفحه بعد
              </button>
            </div>
          )}
        </div>

        {/* LEFT PANE (7 COLS): Structured Tabbed Person Form & Live Ledger */}
        <div className="xl:col-span-7 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
            <div className="flex items-center gap-2">
              <Edit3 size={17} className="text-indigo-500" />
              <h3 className="font-black text-sm md:text-base text-slate-900 dark:text-white">
                {selectedPartyId ? `ویرایش پرونده شخص: ${computedDisplayName || form.name}` : 'تعریف پرونده شخص جدید (حقیقی / حقوقی)'}
              </h3>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="text-[11px] text-slate-500">کد تفصیلی شناور:</span>
              <span className="px-2.5 py-1 rounded-lg bg-slate-900 text-white dark:bg-slate-800 dark:text-lime-300 font-mono font-black text-xs">
                {form.code}
              </span>
            </div>
          </div>

          {/* Step-by-Step Progressive Wizard Bar with Completion Indicators */}
          <div className="p-2.5 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800 space-y-2">
            <div className="flex items-center justify-between text-[11px] px-1">
              <span className="font-black text-indigo-700 dark:text-indigo-300">
                مسیر گام‌به‌گام تعریف طرف‌حساب (ثبت فوری در گام ۱ یا تکمیل پله‌ای):
              </span>
              <span className="font-bold text-slate-500">
                {activeFormTab === 'IDENTITY'
                  ? 'گام ۱ از ۴ (اطلاعات ضروری)'
                  : activeFormTab === 'FINANCIAL'
                  ? 'گام ۲ از ۴ (بانک و اعتبار)'
                  : activeFormTab === 'CONTACT'
                  ? 'گام ۳ از ۴ (تماس و کدپستی)'
                  : 'گام ۴ از ۴ (گردش دفاتر)'}
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
              {[
                {
                  id: 'IDENTITY',
                  step: 'گام ۱ (ضروری)',
                  label: 'هویت و نقش شخص',
                  done: Boolean((computedDisplayName || form.name).trim() && form.code.trim()),
                  icon: UserCheck
                },
                {
                  id: 'FINANCIAL',
                  step: 'گام ۲',
                  label: 'حساب بانکی و شبا',
                  done: Boolean(form.shebaNo.trim() || form.bankAccountNo.trim()),
                  icon: CreditCard
                },
                {
                  id: 'CONTACT',
                  step: 'گام ۳',
                  label: 'تماس و نشانی قانونی',
                  done: Boolean(form.mobile.trim() || form.phone.trim() || form.address.trim()),
                  icon: Phone
                },
                {
                  id: 'LEDGER',
                  step: 'گام ۴',
                  label: `گردش حساب (${activeLedger?.vouchersCount || 0})`,
                  done: (activeLedger?.vouchersCount || 0) > 0,
                  icon: FileSpreadsheet
                }
              ].map(tb => {
                const Icon = tb.icon;
                const isAct = activeFormTab === tb.id;
                return (
                  <button
                    key={tb.id}
                    type="button"
                    onClick={() => setActiveFormTab(tb.id as any)}
                    className={`p-2 rounded-xl border text-right transition cursor-pointer flex items-center justify-between gap-1.5 ${
                      isAct
                        ? 'bg-blue-600 text-white border-blue-500 shadow-xs ring-2 ring-blue-500/20'
                        : tb.done
                        ? 'bg-emerald-500/10 text-emerald-800 dark:text-emerald-300 border-emerald-500/30'
                        : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:opacity-90'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className={`text-[10px] font-black ${isAct ? 'text-blue-100' : 'opacity-75'}`}>
                        {tb.done ? `✓ ${tb.step}` : tb.step}
                      </div>
                      <div className="text-xs font-black truncate">{tb.label}</div>
                    </div>
                    <Icon size={15} className="shrink-0" />
                  </button>
                );
              })}
            </div>
          </div>

          {/* TAB 1: IDENTITY & MULTI-ROLE TAGS */}
          {activeFormTab === 'IDENTITY' && (
            <div className="space-y-4">
              {/* Spotlight Banner for Essential 5-Second Registration */}
              <div className="p-3 rounded-xl bg-indigo-500/10 border border-indigo-500/25 flex items-center justify-between gap-2 text-xs">
                <div className="font-bold text-indigo-950 dark:text-indigo-200">
                  <span className="font-black">نقطه تمرکز گام ۱:</span> فقط انتخاب «نوع شخصیت»، «نام طرف‌حساب» و «تگ نقش (مشتری/تامین‌کننده)» برای ایجاد فوری کد تفصیلی کافی است.
                </div>
                <span className="px-2 py-0.5 rounded-md bg-indigo-600 text-white text-[10px] font-black shrink-0">
                  ثبت سریع ۵ ثانیه‌ای
                </span>
              </div>
              {/* Legal vs Natural Switch */}
              <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-center">
                <div className="md:col-span-5">
                  <label className="block text-[11px] font-bold text-slate-500 mb-1">نوع شخصیت قانونی *</label>
                  <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                    <button
                      type="button"
                      onClick={() => setForm({ ...form, personKind: 'LEGAL' })}
                      className={`py-2 rounded-lg text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer transition ${
                        form.personKind === 'LEGAL'
                          ? 'bg-blue-600 text-white shadow-xs'
                          : 'text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      <Building2 size={14} />
                      <span>شخص حقوقی (شرکت)</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setForm({ ...form, personKind: 'NATURAL' })}
                      className={`py-2 rounded-lg text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer transition ${
                        form.personKind === 'NATURAL'
                          ? 'bg-blue-600 text-white shadow-xs'
                          : 'text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      <UserCheck size={14} />
                      <span>شخص حقیقی (فرد)</span>
                    </button>
                  </div>
                </div>

                <div className="md:col-span-3">
                  <label className="block text-[11px] font-bold text-slate-500 mb-1">کد تفصیلی شناور *</label>
                  <input
                    type="text"
                    value={form.code}
                    onChange={e => setForm({ ...form, code: e.target.value })}
                    placeholder="201101"
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono font-black text-xs"
                  />
                </div>

                <div className="md:col-span-4">
                  <label className="block text-[11px] font-bold text-slate-500 mb-1">سرفصل معین پیش‌فرض در اسناد</label>
                  <select
                    value={form.defaultMoeinCode}
                    onChange={e => setForm({ ...form, defaultMoeinCode: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-bold"
                  >
                    <option value="110201">110201 - حساب‌های دریافتنی تجاری (مشتریان)</option>
                    <option value="210101">210101 - حساب‌های پرداختنی تجاری (تامین‌کنندگان)</option>
                    <option value="110401">110401 - تنخواه‌گردان و مساعده پرسنل</option>
                    <option value="210301">210301 - سایر حساب‌های پرداختنی / سهامداران</option>
                  </select>
                </div>
              </div>

              {/* Multi-Role Tag Selector (11 Customer, 12 Supplier, 13 Shareholder, 14 Contractor, 15 Personnel, 16 Cost Center) */}
              <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-black text-slate-800 dark:text-slate-200">
                    تگ‌های ارتباط شخص با شرکت (امکان انتخاب همزمان مشتری + تامین‌کننده با یک کد تفصیلی واحد)
                  </label>
                  <span className="text-[10px] text-slate-500">استاندارد تفصیلی شناور</span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {PARTY_ROLE_TAGS.map(tag => {
                    const checked = form.tags.includes(tag.id);
                    return (
                      <button
                        key={tag.id}
                        type="button"
                        onClick={() => toggleTag(tag.id)}
                        className={`px-3 py-2 rounded-xl border text-right text-xs font-bold flex items-center justify-between transition cursor-pointer ${
                          checked
                            ? 'bg-blue-600 text-white border-blue-500 shadow-xs'
                            : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        <span className="truncate">{tag.label}</span>
                        {checked && <CheckCircle2 size={14} className="shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Dynamic Name Fields based on Legal vs Natural */}
              {form.personKind === 'LEGAL' ? (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                  <div className="md:col-span-2">
                    <label className="block text-[11px] font-bold text-slate-500 mb-1">نام رسمی شرکت / موسسه (در فاکتور و سامانه مودیان) *</label>
                    <input
                      type="text"
                      value={form.companyTitle}
                      onChange={e => setForm({ ...form, companyTitle: e.target.value, name: e.target.value })}
                      placeholder="مثلاً: شرکت نساجی و تکسچرایزینگ بهپود نخ"
                      className="w-full px-3 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-black"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-500 mb-1">شماره ثبت شرکت</label>
                    <input
                      type="text"
                      value={form.registrationNo}
                      onChange={e => setForm({ ...form, registrationNo: e.target.value })}
                      placeholder="۴۵۸۹۱۲"
                      className="w-full px-3 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono"
                    />
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-500 mb-1">نام کوچک *</label>
                    <input
                      type="text"
                      value={form.firstName}
                      onChange={e =>
                        setForm({
                          ...form,
                          firstName: e.target.value,
                          name: `${e.target.value} ${form.lastName}`.trim()
                        })
                      }
                      placeholder="مثلاً: محمد"
                      className="w-full px-3 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-500 mb-1">نام خانوادگی *</label>
                    <input
                      type="text"
                      value={form.lastName}
                      onChange={e =>
                        setForm({
                          ...form,
                          lastName: e.target.value,
                          name: `${form.firstName} ${e.target.value}`.trim()
                        })
                      }
                      placeholder="مثلاً: رضایی"
                      className="w-full px-3 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-black"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-500 mb-1">عنوان نمایشی در اسناد</label>
                    <input
                      type="text"
                      value={computedDisplayName}
                      onChange={e => setForm({ ...form, name: e.target.value })}
                      className="w-full px-3 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 font-bold"
                    />
                  </div>
                </div>
              )}

              {/* Tax & Legal Identifiers (National ID 10/11 digits + Economic Code) */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                <div>
                  <label className="block text-[11px] font-bold text-slate-500 mb-1">
                    {form.personKind === 'LEGAL' ? 'شناسه ملی شرکت (۱۱ رقم)' : 'کد ملی شخص (۱۰ رقم)'}
                  </label>
                  <input
                    type="text"
                    value={form.nationalId}
                    onChange={e => setForm({ ...form, nationalId: e.target.value })}
                    placeholder={form.personKind === 'LEGAL' ? '10103456789' : '0012345678'}
                    className={`w-full px-3 py-2 rounded-xl border font-mono font-bold ${
                      !nationalCheck.valid
                        ? 'border-amber-500 bg-amber-500/10'
                        : 'border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800'
                    }`}
                  />
                  {nationalCheck.hint && (
                    <span
                      className={`block text-[10px] mt-1 font-bold ${
                        nationalCheck.valid ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'
                      }`}
                    >
                      {nationalCheck.hint}
                    </span>
                  )}
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-500 mb-1">کد اقتصادی جدید (سامانه مودیان و فصل‌نامه)</label>
                  <input
                    type="text"
                    value={form.economicCode}
                    onChange={e => setForm({ ...form, economicCode: e.target.value })}
                    placeholder="411345678912"
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono font-bold"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-500 mb-1">وضعیت طرف‌حساب</label>
                  <div className="flex items-center gap-3 pt-1.5">
                    <label className="flex items-center gap-1.5 cursor-pointer font-bold">
                      <input
                        type="checkbox"
                        checked={form.isActive}
                        onChange={e => setForm({ ...form, isActive: e.target.checked })}
                      />
                      <span>فعال در صدور سند</span>
                    </label>
                    <label className="flex items-center gap-1.5 cursor-pointer font-bold text-rose-600 dark:text-rose-400">
                      <input
                        type="checkbox"
                        checked={form.isBlacklisted}
                        onChange={e => setForm({ ...form, isBlacklisted: e.target.checked })}
                      />
                      <span>لیست سیاه / مسدود</span>
                    </label>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: FINANCIAL, SHEBA & CREDIT LIMIT */}
          {activeFormTab === 'FINANCIAL' && (
            <div className="space-y-4 text-xs">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-500 mb-1">نام بانک طرف‌حساب (جهت حواله/پایا/ساتنا)</label>
                  <select
                    value={form.bankName}
                    onChange={e => setForm({ ...form, bankName: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
                  >
                    {IRANIAN_OFFICIAL_BANKS.map(b => (
                      <option key={b.name} value={b.name}>
                        {b.name} ({b.category})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-500 mb-1">شماره حساب بانکی شخص</label>
                  <input
                    type="text"
                    value={form.bankAccountNo}
                    onChange={e => setForm({ ...form, bankAccountNo: e.target.value })}
                    placeholder="0102345678001"
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono font-bold"
                  />
                </div>

                <div className="md:col-span-2">
                  <label className="block text-[11px] font-bold text-slate-500 mb-1">شماره شبا (۲۴ رقم با پیشوند IR — کنترل استاندارد بانک مرکزی)</label>
                  <input
                    type="text"
                    dir="ltr"
                    value={form.shebaNo}
                    onChange={e => setForm({ ...form, shebaNo: e.target.value })}
                    placeholder="IR820120000000001234567890"
                    className={`w-full px-3 py-2 rounded-xl border font-mono font-bold text-left ${
                      !shebaCheck.valid
                        ? 'border-amber-500 bg-amber-500/10'
                        : 'border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800'
                    }`}
                  />
                  {shebaCheck.hint && (
                    <span
                      className={`block text-[10px] mt-1 font-bold ${
                        shebaCheck.valid ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'
                      }`}
                    >
                      {shebaCheck.hint}
                    </span>
                  )}
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-500 mb-1">سقف اعتبار مجاز (ریال) — کنترل ریسک فروش</label>
                  <input
                    type="number"
                    value={form.creditLimitRials}
                    onChange={e => setForm({ ...form, creditLimitRials: parseFloat(e.target.value) || 0 })}
                    placeholder="0"
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono font-bold"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-500 mb-1">شماره کارت ۱۶ رقمی</label>
                  <input
                    type="text"
                    dir="ltr"
                    value={form.cardNo}
                    onChange={e => setForm({ ...form, cardNo: e.target.value })}
                    placeholder="6104337800000000"
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono text-left"
                  />
                </div>
              </div>
            </div>
          )}

          {/* TAB 3: CONTACT & LEGAL ADDRESS */}
          {activeFormTab === 'CONTACT' && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
              <div>
                <label className="block text-[11px] font-bold text-slate-500 mb-1">تلفن ثابت</label>
                <input
                  type="text"
                  value={form.phone}
                  onChange={e => setForm({ ...form, phone: e.target.value })}
                  placeholder="021-55667788"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-500 mb-1">تلفن همراه (جهت پیامک فاکتور/حواله)</label>
                <input
                  type="text"
                  value={form.mobile}
                  onChange={e => setForm({ ...form, mobile: e.target.value })}
                  placeholder="09121234567"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-500 mb-1">کد پستی ۱۰ رقمی (الزامی در فاکتور رسمی)</label>
                <input
                  type="text"
                  value={form.postalCode}
                  onChange={e => setForm({ ...form, postalCode: e.target.value })}
                  placeholder="1415567890"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-500 mb-1">استان</label>
                <input
                  type="text"
                  value={form.province}
                  onChange={e => setForm({ ...form, province: e.target.value })}
                  placeholder="تهران"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-500 mb-1">شهر</label>
                <input
                  type="text"
                  value={form.city}
                  onChange={e => setForm({ ...form, city: e.target.value })}
                  placeholder="تهران"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-500 mb-1">ایمیل</label>
                <input
                  type="email"
                  dir="ltr"
                  value={form.email}
                  onChange={e => setForm({ ...form, email: e.target.value })}
                  placeholder="info@company.ir"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono text-left"
                />
              </div>
              <div className="md:col-span-3">
                <label className="block text-[11px] font-bold text-slate-500 mb-1">نشانی کامل دفتر مرکزی / کارخانه</label>
                <input
                  type="text"
                  value={form.address}
                  onChange={e => setForm({ ...form, address: e.target.value })}
                  placeholder="تهران، بازار بزرگ، سرای آزادی، پلاک ۱۲"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                />
              </div>
              <div className="md:col-span-3">
                <label className="block text-[11px] font-bold text-slate-500 mb-1">توضیحات تکمیلی پرونده</label>
                <input
                  type="text"
                  value={form.description}
                  onChange={e => setForm({ ...form, description: e.target.value })}
                  placeholder="توضیحات شرایط تسویه، نماینده خرید و..."
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                />
              </div>
            </div>
          )}

          {/* TAB 4: LIVE VOUCHER LEDGER FOR THIS PARTY */}
          {activeFormTab === 'LEDGER' && (
            <div className="space-y-3 text-xs">
              <div className="grid grid-cols-3 gap-3">
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                  <div className="text-[10px] text-slate-500">جمع گردش بدهکار (ریال)</div>
                  <div className="font-mono font-black text-sm text-emerald-600 mt-0.5">
                    {(activeLedger?.debit || 0).toLocaleString()}
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                  <div className="text-[10px] text-slate-500">جمع گردش بستانکار (ریال)</div>
                  <div className="font-mono font-black text-sm text-rose-600 mt-0.5">
                    {(activeLedger?.credit || 0).toLocaleString()}
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                  <div className="text-[10px] text-slate-500">مانده نهایی شخص</div>
                  <div className="font-mono font-black text-sm mt-0.5">
                    {Math.abs((activeLedger?.debit || 0) - (activeLedger?.credit || 0)).toLocaleString()}{' '}
                    {(activeLedger?.debit || 0) >= (activeLedger?.credit || 0) ? 'بدهکار' : 'بستانکار'}
                  </div>
                </div>
              </div>

              {!activeLedger || activeLedger.recentLines.length === 0 ? (
                <div className="p-6 text-center text-slate-400 font-bold border border-dashed rounded-xl">
                  هنوز گردش سندی برای این کد تفصیلی در سال مالی جاری ثبت نشده است.
                </div>
              ) : (
                <div className="overflow-x-auto border rounded-xl">
                  <table className="w-full text-right text-xs">
                    <thead>
                      <tr className="border-b bg-slate-50 dark:bg-slate-800">
                        <th className="py-2 px-2.5">شماره سند</th>
                        <th className="py-2 px-2.5">تاریخ</th>
                        <th className="py-2 px-2.5">شرح آرتیکل</th>
                        <th className="py-2 px-2.5">بدهکار</th>
                        <th className="py-2 px-2.5">بستانکار</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {activeLedger.recentLines.map((ln, idx) => (
                        <tr key={idx}>
                          <td className="py-2 px-2.5 font-mono font-bold">#{ln.voucherNo}</td>
                          <td className="py-2 px-2.5 font-mono">{ln.date}</td>
                          <td className="py-2 px-2.5 truncate max-w-xs">{ln.desc}</td>
                          <td className="py-2 px-2.5 font-mono text-emerald-600">{ln.debit.toLocaleString()}</td>
                          <td className="py-2 px-2.5 font-mono text-rose-600">{ln.credit.toLocaleString()}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* Step-by-Step Action Footer */}
          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-1.5">
              {activeFormTab !== 'IDENTITY' && (
                <button
                  type="button"
                  onClick={() => {
                    const order: ('IDENTITY' | 'FINANCIAL' | 'CONTACT' | 'LEDGER')[] = ['IDENTITY', 'FINANCIAL', 'CONTACT', 'LEDGER'];
                    const idx = order.indexOf(activeFormTab);
                    if (idx > 0) setActiveFormTab(order[idx - 1]);
                  }}
                  className="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  → گام قبلی
                </button>
              )}
              {activeFormTab !== 'LEDGER' && (
                <button
                  type="button"
                  onClick={() => {
                    const order: ('IDENTITY' | 'FINANCIAL' | 'CONTACT' | 'LEDGER')[] = ['IDENTITY', 'FINANCIAL', 'CONTACT', 'LEDGER'];
                    const idx = order.indexOf(activeFormTab);
                    if (idx < order.length - 1) setActiveFormTab(order[idx + 1]);
                  }}
                  className="px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 text-slate-800 dark:text-slate-200 border border-slate-300 dark:border-slate-700 text-xs font-black cursor-pointer"
                >
                  ادامه به گام بعد ←
                </button>
              )}
            </div>
            <div className="flex items-center gap-2">
              {selectedPartyId && (
                <button
                  type="button"
                  onClick={handleResetNew}
                  className="px-4 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold cursor-pointer"
                >
                  انصراف / شخص جدید
                </button>
              )}
              <button
                type="button"
                onClick={handleSavePerson}
                className="px-6 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-black text-xs cursor-pointer shadow-sm"
              >
                {selectedPartyId ? '✓ ذخیره تغییرات پرونده شخص' : '✓ ثبت فوری شخص و ایجاد کد تفصیلی'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

// ============================================================================
// 2. MASTER BANKS & CASHBOXES VIEW (تعریف بانک‌ها، حساب‌های بانکی، صندوق و تنخواه)
//    Unified across both `mst_banks` (اطلاعات پایه مشترک) & `trs_banks` (خزانه‌داری)
// ============================================================================

interface MasterBanksViewProps {
  selectedCompany: ErpCompanySummary;
  erpState: IndustrialErpState;
  persistErpState: (nextState: IndustrialErpState, toastText?: string) => Promise<void>;
  currentUser: User;
  openSubViewTab?: (subId: ErpSubViewId) => void;
}

export const MasterBanksView: React.FC<MasterBanksViewProps> = ({
  selectedCompany,
  erpState,
  persistErpState,
  openSubViewTab
}) => {
  const bankAccounts = useMemo(() => erpState.bankAccounts || [], [erpState.bankAccounts]);

  const generateNextBankTafzili = () => {
    const nums = bankAccounts
      .map(b => parseInt(normalizeDigitsToEnglish(b.tafziliCode || ''), 10))
      .filter(n => !isNaN(n) && n >= 13000 && n < 14000);
    if (nums.length === 0) return '13001';
    return String(Math.max(...nums) + 1);
  };

  const [selectedBankId, setSelectedBankId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [typeFilter, setTypeFilter] = useState<'ALL' | ErpBankAccount['accountType']>('ALL');
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [form, setForm] = useState({
    code: `BNK-0${bankAccounts.length + 1}`,
    bankName: 'بانک ملت',
    branchName: 'شعبه مرکزی',
    branchCode: '101',
    accountNo: '',
    shebaNo: '',
    cardNo: '',
    posTerminalId: '',
    accountHolderName: selectedCompany.name,
    currency: 'IRR' as NonNullable<ErpBankAccount['currency']>,
    accountType: 'JARI' as ErpBankAccount['accountType'],
    balanceRials: 0,
    tafziliCode: generateNextBankTafzili(),
    moeinAccountCode: '110101',
    isActive: true,
    isDefaultPaymentBank: false,
    description: ''
  });

  const shebaCheck = useMemo(() => validateIranianSheba(form.shebaNo), [form.shebaNo]);

  // Compute live voucher turnover per bank tafziliCode / moeinAccountCode
  const bankLedgerTurnovers = useMemo(() => {
    const map = new Map<string, { debit: number; credit: number; count: number }>();
    for (const v of erpState.vouchers || []) {
      for (const ln of v.lines || []) {
        const matched = bankAccounts.find(
          b =>
            (ln.tafziliCode && b.tafziliCode === ln.tafziliCode) ||
            (ln.tafziliName && ln.tafziliName.includes(b.bankName))
        );
        if (!matched) continue;
        const cur = map.get(matched.id) || { debit: 0, credit: 0, count: 0 };
        cur.debit += Number(ln.debit) || 0;
        cur.credit += Number(ln.credit) || 0;
        cur.count += 1;
        map.set(matched.id, cur);
      }
    }
    return map;
  }, [erpState.vouchers, bankAccounts]);

  const filteredBanks = useMemo(() => {
    const q = normalizeDigitsToEnglish(searchQuery).toLowerCase();
    return bankAccounts.filter(b => {
      if (typeFilter !== 'ALL' && b.accountType !== typeFilter) return false;
      if (!q) return true;
      const hay = `${b.code} ${b.bankName} ${b.branchName} ${b.accountNo} ${b.shebaNo} ${b.tafziliCode}`.toLowerCase();
      return hay.includes(q);
    });
  }, [bankAccounts, searchQuery, typeFilter]);

  const handleSelectBank = (b: ErpBankAccount) => {
    setSelectedBankId(b.id);
    setForm({
      code: b.code || '',
      bankName: b.bankName || 'بانک ملت',
      branchName: b.branchName || '',
      branchCode: b.branchCode || '',
      accountNo: b.accountNo || '',
      shebaNo: b.shebaNo || '',
      cardNo: b.cardNo || '',
      posTerminalId: b.posTerminalId || '',
      accountHolderName: b.accountHolderName || selectedCompany.name,
      currency: b.currency || 'IRR',
      accountType: b.accountType || 'JARI',
      balanceRials: Number(b.balanceRials) || 0,
      tafziliCode: b.tafziliCode || '',
      moeinAccountCode:
        b.moeinAccountCode ||
        (b.accountType === 'CASHBOX' ? '110102' : b.accountType === 'PETTY_CASH' ? '110401' : '110101'),
      isActive: b.isActive !== false,
      isDefaultPaymentBank: b.isDefaultPaymentBank === true,
      description: b.description || ''
    });
  };

  const handleResetNewBank = () => {
    setSelectedBankId(null);
    setForm({
      code: `BNK-0${bankAccounts.length + 1}`,
      bankName: 'بانک ملت',
      branchName: 'شعبه مرکزی',
      branchCode: '101',
      accountNo: '',
      shebaNo: '',
      cardNo: '',
      posTerminalId: '',
      accountHolderName: selectedCompany.name,
      currency: 'IRR',
      accountType: 'JARI',
      balanceRials: 0,
      tafziliCode: generateNextBankTafzili(),
      moeinAccountCode: '110101',
      isActive: true,
      isDefaultPaymentBank: false,
      description: ''
    });
  };

  const handleSaveBank = async () => {
    if (!form.bankName.trim()) {
      setFeedback({ type: 'error', text: 'لطفاً نام بانک یا عنوان صندوق را وارد نمایید.' });
      return;
    }
    const cleanTafsil = normalizeDigitsToEnglish(form.tafziliCode) || generateNextBankTafzili();
    const record: ErpBankAccount = {
      id: selectedBankId || `bnk_${Date.now()}`,
      code: normalizeDigitsToEnglish(form.code) || `BNK-${cleanTafsil}`,
      bankName: form.bankName.trim(),
      branchName: form.branchName.trim(),
      branchCode: normalizeDigitsToEnglish(form.branchCode),
      accountNo: normalizeDigitsToEnglish(form.accountNo),
      shebaNo: shebaCheck.formatted || normalizeDigitsToEnglish(form.shebaNo),
      cardNo: normalizeDigitsToEnglish(form.cardNo),
      posTerminalId: normalizeDigitsToEnglish(form.posTerminalId),
      accountHolderName: form.accountHolderName.trim() || selectedCompany.name,
      currency: form.currency,
      accountType: form.accountType,
      balanceRials: Number(form.balanceRials) || 0,
      tafziliCode: cleanTafsil,
      moeinAccountCode: form.moeinAccountCode,
      isActive: form.isActive,
      isDefaultPaymentBank: form.isDefaultPaymentBank,
      description: form.description.trim()
    };

    const nextBanks = selectedBankId
      ? bankAccounts.map(b => (b.id === selectedBankId ? { ...b, ...record } : b))
      : [record, ...bankAccounts];

    // Auto-sync Bank Tafsil in Chart of Accounts
    const nextChart = [...(erpState.chartOfAccounts || [])];
    const tafIdx = nextChart.findIndex(a => a.level === 'TAFZILI' && a.code === cleanTafsil);
    const tafTitle =
      record.accountType === 'CASHBOX' || record.accountType === 'PETTY_CASH'
        ? record.bankName
        : `${record.bankName} - ${record.branchName || 'شعبه'} (${record.accountNo || cleanTafsil})`;

    const tafAcc: ErpAccount = {
      id: tafIdx >= 0 ? nextChart[tafIdx].id : `acc_bnk_${cleanTafsil}`,
      code: cleanTafsil,
      title: tafTitle,
      level: 'TAFZILI',
      parentCode: record.moeinAccountCode || '110101',
      layerDepth: 4,
      layerTitle: 'تفصیلی بانک و خزانه',
      category: 'ASSET',
      nature: 'DEBIT',
      acceptsVoucher: true,
      isActive: record.isActive,
      description: `تفصیلی خزانه (${record.code}) - شبا: ${record.shebaNo || '-'}`
    };

    if (tafIdx >= 0) {
      nextChart[tafIdx] = { ...nextChart[tafIdx], ...tafAcc };
    } else {
      nextChart.push(tafAcc);
    }

    await persistErpState(
      {
        ...erpState,
        bankAccounts: nextBanks,
        chartOfAccounts: nextChart
      },
      `حساب بانکی/خزانه «${tafTitle}» با کد تفصیلی ${cleanTafsil} ذخیره و در کدینگ حسابداری ثبت شد.`
    );

    setSelectedBankId(record.id);
    setFeedback({
      type: 'success',
      text: `حساب «${record.bankName}» با کد تفصیلی ${cleanTafsil} ذخیره شد.`
    });
    setTimeout(() => setFeedback(null), 4000);
  };

  const handleDeleteBank = async (bank: ErpBankAccount) => {
    const turn = bankLedgerTurnovers.get(bank.id);
    if (turn && turn.count > 0) {
      setFeedback({
        type: 'error',
        text: `حساب «${bank.bankName}» دارای ${turn.count} گردش در اسناد حسابداری است و قابل حذف نیست.`
      });
      return;
    }
    const nextBanks = bankAccounts.filter(b => b.id !== bank.id);
    await persistErpState({ ...erpState, bankAccounts: nextBanks }, `حساب «${bank.bankName}» حذف شد.`);
    if (selectedBankId === bank.id) handleResetNewBank();
  };

  const handleExportBanksCsv = () => {
    const headers = ['کد', 'نام بانک / صندوق', 'شعبه', 'نوع حساب', 'شماره حساب', 'شماره شبا', 'کد تفصیلی', 'معین متصل', 'مانده (ریال)'];
    const rows = filteredBanks.map(b => [
      b.code,
      `"${b.bankName}"`,
      `"${b.branchName || ''}"`,
      b.accountType,
      b.accountNo,
      b.shebaNo,
      b.tafziliCode,
      b.moeinAccountCode || '110101',
      String(b.balanceRials || 0)
    ]);
    const csv = '\uFEFF' + [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `banks_${selectedCompany.id}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const accountTypeLabels: Record<ErpBankAccount['accountType'], string> = {
    JARI: 'حساب جاری (چک‌دار)',
    KOTAH_MODAT: 'سپرده کوتاه‌مدت',
    BOLAND_MODAT: 'سپرده بلندمدت',
    GHARZ: 'قرض‌الحسنه',
    ARZI: 'حساب ارزی',
    CASHBOX: 'صندوق نقد شرکت',
    PETTY_CASH: 'تنخواه‌گردان'
  };

  const totalLiquidityRials = useMemo(
    () =>
      bankAccounts.reduce((acc, b) => {
        const turn = bankLedgerTurnovers.get(b.id);
        const currentBal = (Number(b.balanceRials) || 0) + ((turn?.debit || 0) - (turn?.credit || 0));
        return acc + currentBal;
      }, 0),
    [bankAccounts, bankLedgerTurnovers]
  );

  return (
    <div className="flex-1 min-h-0 h-full block overflow-y-auto overflow-x-hidden overscroll-y-contain touch-pan-y p-3 md:p-5 pb-24 lg:pb-10 space-y-4 custom-scrollbar">
      {/* Header Banner */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 flex flex-col lg:flex-row items-start lg:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-blue-500/15 border border-blue-500/30 flex items-center justify-center text-blue-600 dark:text-blue-300 shrink-0">
            <Landmark size={22} />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="font-black text-sm md:text-base text-slate-900 dark:text-white">
                تعریف بانک‌ها، حساب‌های بانکی، صندوق و تنخواه (Master Treasury & Banks)
              </h2>
              <span className="px-2 py-0.5 rounded-lg bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 text-[10px] font-black">
                متصل به خزانه‌داری، دسته‌چک صیادی و دستور پرداخت دلکام
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              مدیریت متمرکز حساب‌های جاری، سپرده، ارزی، صندوق و تنخواه‌گردان شرکت «{selectedCompany.name}» با اتصال خودکار به سرفصل معین و تفصیلی
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={handleResetNewBank}
            className="px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-black text-xs flex items-center gap-1.5 cursor-pointer shadow-xs"
          >
            <Plus size={15} />
            <span>تعریف حساب بانکی / صندوق جدید</span>
          </button>
          <button
            type="button"
            onClick={handleExportBanksCsv}
            className="px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 font-bold text-xs flex items-center gap-1.5 cursor-pointer"
          >
            <Download size={14} />
            <span>خروجی اکسل (CSV)</span>
          </button>
          {openSubViewTab && (
            <button
              type="button"
              onClick={() => openSubViewTab('trs_chequebooks')}
              className="px-3 py-2 rounded-xl bg-indigo-500/15 hover:bg-indigo-500/25 text-indigo-700 dark:text-indigo-300 border border-indigo-500/30 font-bold text-xs flex items-center gap-1.5 cursor-pointer"
            >
              <ArrowUpRight size={14} />
              <span>مدیریت دسته‌چک‌های صیادی</span>
            </button>
          )}
        </div>
      </div>

      {/* Summary Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="p-3.5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <div className="text-[11px] text-slate-500 font-bold">تعداد کل حساب‌ها و صندوق‌ها</div>
          <div className="text-lg font-black font-mono mt-0.5">{bankAccounts.length}</div>
        </div>
        <div className="p-3.5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <div className="text-[11px] text-slate-500 font-bold">حساب‌های جاری و سپرده بانکی</div>
          <div className="text-lg font-black font-mono mt-0.5 text-blue-600 dark:text-blue-400">
            {bankAccounts.filter(b => b.accountType !== 'CASHBOX' && b.accountType !== 'PETTY_CASH').length}
          </div>
        </div>
        <div className="p-3.5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <div className="text-[11px] text-slate-500 font-bold">صندوق‌ها و تنخواه‌گردان‌ها</div>
          <div className="text-lg font-black font-mono mt-0.5 text-amber-600 dark:text-amber-400">
            {bankAccounts.filter(b => b.accountType === 'CASHBOX' || b.accountType === 'PETTY_CASH').length}
          </div>
        </div>
        <div className="p-3.5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <div className="text-[11px] text-slate-500 font-bold">جمع کل موجودی نقد و بانک (ریال)</div>
          <div className="text-base font-black font-mono mt-0.5 text-emerald-600 dark:text-emerald-400">
            {totalLiquidityRials.toLocaleString()}
          </div>
        </div>
      </div>

      {feedback && (
        <div
          className={`px-4 py-3 rounded-xl border text-xs font-bold flex items-center gap-2 ${
            feedback.type === 'success'
              ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-800 dark:text-emerald-200'
              : 'bg-rose-500/15 border-rose-500/30 text-rose-800 dark:text-rose-200'
          }`}
        >
          {feedback.type === 'success' ? <CheckCircle2 size={16} /> : <AlertTriangle size={16} />}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* Master-Detail Split Layout */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        {/* RIGHT LIST (5 COLS) */}
        <div className="xl:col-span-5 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-black text-xs md:text-sm text-slate-900 dark:text-white flex items-center gap-1.5">
              <Wallet size={15} className="text-blue-500" />
              <span>لیست بانک‌ها، حساب‌ها و صندوق‌ها ({filteredBanks.length})</span>
            </h3>
            <select
              value={typeFilter}
              onChange={e => setTypeFilter(e.target.value as any)}
              className="px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-[11px] font-bold"
            >
              <option value="ALL">همه انواع حساب</option>
              {Object.entries(accountTypeLabels).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </div>

          <div className="relative">
            <Search size={15} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder="جستجو نام بانک، شعبه، شماره حساب، شبا یا کد تفصیلی..."
              className="w-full pr-9 pl-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-bold"
            />
          </div>

          <div className="space-y-2.5 max-h-[520px] overflow-y-auto pr-0.5 custom-scrollbar">
            {filteredBanks.map(b => {
              const isSelected = selectedBankId === b.id;
              const turn = bankLedgerTurnovers.get(b.id);
              const liveBalance = (Number(b.balanceRials) || 0) + ((turn?.debit || 0) - (turn?.credit || 0));
              const linkedChequebooks = (erpState.chequeBooks || []).filter(cb => cb.bankAccountId === b.id).length;
              return (
                <div
                  key={b.id}
                  onClick={() => handleSelectBank(b)}
                  className={`p-3.5 rounded-xl border transition cursor-pointer flex items-start justify-between gap-2 ${
                    isSelected
                      ? 'border-blue-500 bg-blue-500/10 dark:bg-blue-500/15 shadow-xs'
                      : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                  }`}
                >
                  <div className="space-y-1 min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="px-2 py-0.5 rounded-md bg-slate-900 text-white dark:bg-slate-800 dark:text-lime-300 font-mono font-black text-[11px]">
                        تفصیلی {b.tafziliCode}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-blue-500/15 text-blue-700 dark:text-blue-300 text-[10px] font-bold">
                        {accountTypeLabels[b.accountType] || b.accountType}
                      </span>
                      {b.isDefaultPaymentBank && (
                        <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-[10px] font-black">
                          پیش‌فرض دستور پرداخت
                        </span>
                      )}
                    </div>

                    <div className="font-black text-xs md:text-sm text-slate-900 dark:text-white">
                      {b.bankName} {b.branchName ? `— ${b.branchName}` : ''}
                    </div>

                    <div className="text-[11px] text-slate-500 font-mono flex items-center gap-3 flex-wrap">
                      {b.accountNo && <span>شماره حساب: {b.accountNo}</span>}
                      {b.shebaNo && <span>شبا: {b.shebaNo}</span>}
                      {linkedChequebooks > 0 && <span>دسته‌چک فعال: {linkedChequebooks}</span>}
                    </div>
                  </div>

                  <div className="text-left shrink-0 flex flex-col items-end justify-between gap-1">
                    <div className="font-mono font-black text-xs md:text-sm text-emerald-600 dark:text-emerald-400">
                      {liveBalance.toLocaleString()} ریال
                    </div>
                    <button
                      type="button"
                      onClick={e => {
                        e.stopPropagation();
                        handleDeleteBank(b);
                      }}
                      className="p-1 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-500/10"
                      title="حذف حساب"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* LEFT DETAIL FORM (7 COLS) */}
        <div className="xl:col-span-7 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
            <div className="flex items-center gap-2">
              <Landmark size={18} className="text-blue-500" />
              <h3 className="font-black text-sm md:text-base text-slate-900 dark:text-white">
                {selectedBankId ? `ویرایش مشخصات بانک / خزانه: ${form.bankName}` : 'تعریف حساب بانکی، صندوق یا تنخواه جدید'}
              </h3>
            </div>
            <span className="px-2.5 py-1 rounded-lg bg-slate-900 text-white dark:bg-slate-800 dark:text-lime-300 font-mono font-black text-xs">
              کد تفصیلی: {form.tafziliCode}
            </span>
          </div>

          <div className="p-3 rounded-xl bg-blue-500/10 border border-blue-500/25 flex items-center justify-between gap-2 text-xs">
            <div className="font-bold text-blue-950 dark:text-blue-200">
              <span className="font-black">گام ۱ (مشخصات اصلی حساب / خزانه):</span> نوع خزانه، نام بانک/صندوق و شماره حساب یا شبا را وارد کنید تا کد تفصیلی خزانه بلافاصله فعال شود.
            </div>
            <span className="px-2 py-0.5 rounded-md bg-blue-600 text-white text-[10px] font-black shrink-0">
              فیلدهای کلیدی جلو چشم
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
            <div>
              <label className="block text-[11px] font-bold text-slate-500 mb-1">نوع حساب / خزانه *</label>
              <select
                value={form.accountType}
                onChange={e => {
                  const nextType = e.target.value as ErpBankAccount['accountType'];
                  setForm({
                    ...form,
                    accountType: nextType,
                    moeinAccountCode:
                      nextType === 'CASHBOX' ? '110102' : nextType === 'PETTY_CASH' ? '110401' : '110101',
                    bankName:
                      nextType === 'CASHBOX'
                        ? 'صندوق مرکزی شرکت'
                        : nextType === 'PETTY_CASH'
                        ? 'تنخواه‌گردان کارخانه'
                        : form.bankName
                  });
                }}
                className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-black"
              >
                {Object.entries(accountTypeLabels).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-500 mb-1">
                {form.accountType === 'CASHBOX' || form.accountType === 'PETTY_CASH' ? 'عنوان صندوق / تنخواه *' : 'انتخاب بانک رسمی کشور *'}
              </label>
              {form.accountType === 'CASHBOX' || form.accountType === 'PETTY_CASH' ? (
                <input
                  type="text"
                  value={form.bankName}
                  onChange={e => setForm({ ...form, bankName: e.target.value })}
                  placeholder="صندوق مرکزی ریالی"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-black"
                />
              ) : (
                <select
                  value={form.bankName}
                  onChange={e => setForm({ ...form, bankName: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-black"
                >
                  {IRANIAN_OFFICIAL_BANKS.map(b => (
                    <option key={b.name} value={b.name}>
                      {b.name} ({b.category})
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-500 mb-1">کد تفصیلی حساب در کدینگ *</label>
              <input
                type="text"
                value={form.tafziliCode}
                onChange={e => setForm({ ...form, tafziliCode: e.target.value })}
                placeholder="13001"
                className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono font-black"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-500 mb-1">نام شعبه</label>
              <input
                type="text"
                value={form.branchName}
                onChange={e => setForm({ ...form, branchName: e.target.value })}
                placeholder="شعبه بازار / شهرک صنعتی"
                className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-500 mb-1">کد شعبه</label>
              <input
                type="text"
                value={form.branchCode}
                onChange={e => setForm({ ...form, branchCode: e.target.value })}
                placeholder="1045"
                className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-500 mb-1">شماره حساب بانکی</label>
              <input
                type="text"
                value={form.accountNo}
                onChange={e => setForm({ ...form, accountNo: e.target.value })}
                placeholder="0105588990004"
                className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono font-black"
              />
            </div>

            <div className="md:col-span-2">
              <label className="block text-[11px] font-bold text-slate-500 mb-1">شماره شبا (۲۴ رقم با IR — بررسی خودکار رقم کنترل ISO-7064)</label>
              <input
                type="text"
                dir="ltr"
                value={form.shebaNo}
                onChange={e => setForm({ ...form, shebaNo: e.target.value })}
                placeholder="IR820120000000001234567890"
                className={`w-full px-3 py-2 rounded-xl border font-mono font-bold text-left ${
                  !shebaCheck.valid
                    ? 'border-amber-500 bg-amber-500/10'
                    : 'border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800'
                }`}
              />
              {shebaCheck.hint && (
                <span
                  className={`block text-[10px] mt-1 font-bold ${
                    shebaCheck.valid ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'
                  }`}
                >
                  {shebaCheck.hint}
                </span>
              )}
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-500 mb-1">ارز حساب</label>
              <select
                value={form.currency}
                onChange={e => setForm({ ...form, currency: e.target.value as any })}
                className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
              >
                <option value="IRR">ریال ایران (IRR)</option>
                <option value="USD">دلار آمریکا (USD)</option>
                <option value="EUR">یورو (EUR)</option>
                <option value="AED">درهم امارات (AED)</option>
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-500 mb-1">سرفصل معین متصل در کدینگ</label>
              <select
                value={form.moeinAccountCode}
                onChange={e => setForm({ ...form, moeinAccountCode: e.target.value })}
                className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
              >
                <option value="110101">110101 - موجودی نزد بانک‌ها (ریالی)</option>
                <option value="110102">110102 - موجودی نقد صندوق شرکت</option>
                <option value="110103">110103 - موجودی ارزی نزد بانک‌ها</option>
                <option value="110401">110401 - تنخواه‌گردان‌ها</option>
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-500 mb-1">مانده اول دوره حساب (ریال)</label>
              <input
                type="number"
                value={form.balanceRials}
                onChange={e => setForm({ ...form, balanceRials: parseFloat(e.target.value) || 0 })}
                placeholder="0"
                className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono font-black"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-500 mb-1">شناسه پایانه کارتخوان (POS) / درگاه</label>
              <input
                type="text"
                value={form.posTerminalId}
                onChange={e => setForm({ ...form, posTerminalId: e.target.value })}
                placeholder="POS-88412"
                className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono"
              />
            </div>

            <div className="md:col-span-2">
              <label className="block text-[11px] font-bold text-slate-500 mb-1">نام صاحب حساب رسمی</label>
              <input
                type="text"
                value={form.accountHolderName}
                onChange={e => setForm({ ...form, accountHolderName: e.target.value })}
                className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-500 mb-1">تنظیمات پرداخت خودکار</label>
              <div className="flex flex-col gap-1.5 pt-1">
                <label className="flex items-center gap-1.5 cursor-pointer font-bold">
                  <input
                    type="checkbox"
                    checked={form.isDefaultPaymentBank}
                    onChange={e => setForm({ ...form, isDefaultPaymentBank: e.target.checked })}
                  />
                  <span>حساب پیش‌فرض دستور پرداخت دلکام</span>
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer font-bold">
                  <input
                    type="checkbox"
                    checked={form.isActive}
                    onChange={e => setForm({ ...form, isActive: e.target.checked })}
                  />
                  <span>حساب فعال در خزانه‌داری</span>
                </label>
              </div>
            </div>
          </div>

          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 flex-wrap">
            <div className="text-[11px] text-slate-500 flex items-center gap-1.5">
              <ShieldCheck size={14} className="text-emerald-500" />
              <span>این حساب بلافاصله در صدور سند خزانه، معرفی دسته‌چک صیادی و درختواره تفصیلی در دسترس قرار می‌گیرد.</span>
            </div>
            <div className="flex items-center gap-2">
              {selectedBankId && (
                <button
                  type="button"
                  onClick={handleResetNewBank}
                  className="px-4 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold cursor-pointer"
                >
                  انصراف / حساب جدید
                </button>
              )}
              <button
                type="button"
                onClick={handleSaveBank}
                className="px-6 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-black text-xs cursor-pointer shadow-sm"
              >
                {selectedBankId ? 'ذخیره تغییرات حساب بانکی / صندوق' : 'ثبت حساب و ایجاد کد تفصیلی'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
