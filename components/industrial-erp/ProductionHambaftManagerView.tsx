import React, { useMemo, useState, useTransition } from 'react';
import {
  GitBranch,
  Plus,
  Search,
  ArrowLeft,
  ArrowDown,
  Edit2,
  Trash2,
  CheckCircle2,
  PauseCircle,
  PlayCircle,
  Scale,
  BookOpen,
  X,
  Package,
  Factory,
  Layers
} from 'lucide-react';
import {
  IndustrialErpState,
  ErpHambaftLot,
  ErpHambaftStage,
  ERP_HAMBAFT_STAGE_META,
  ErpSubViewId,
  getTodayJalali
} from './types';
import { normalizeHambaftKey, resolveRealHambaftCode } from './warehouseLogic';
import { SearchableItemPicker } from './SearchableItemPicker';
import { User } from '../../types';

interface ProductionHambaftManagerViewProps {
  erpState: IndustrialErpState;
  persistErpState: (nextState: IndustrialErpState, toastText?: string) => Promise<void>;
  currentUser?: User;
  showToast?: (type: 'success' | 'error', text: string) => void;
  openSubViewTab?: (subId: ErpSubViewId) => void;
  onSelectForWeighing?: (lot: ErpHambaftLot) => void;
  onOpenKardexForHambaft?: (hambaftCode: string) => void;
}

const STAGE_META_BY_ID = new Map(ERP_HAMBAFT_STAGE_META.map(s => [s.id, s]));

const STAGE_ACCENT: Record<ErpHambaftStage, string> = {
  CHIPS: 'border-r-amber-500 text-amber-800 dark:text-amber-300',
  POY: 'border-r-sky-500 text-sky-800 dark:text-sky-300',
  POLYESTER: 'border-r-indigo-500 text-indigo-800 dark:text-indigo-300',
  ELASTIC_SPANDEX: 'border-r-emerald-500 text-emerald-800 dark:text-emerald-300',
  CUSTOM: 'border-r-slate-500 text-slate-700 dark:text-slate-300'
};

const SUGGESTED_PARENT_STAGE: Partial<Record<ErpHambaftStage, ErpHambaftStage>> = {
  POY: 'CHIPS',
  POLYESTER: 'POY',
  ELASTIC_SPANDEX: 'POLYESTER'
};

const getStageLabel = (stage: ErpHambaftStage, customName?: string): string => {
  if (stage === 'CUSTOM' && customName?.trim()) return customName.trim();
  return STAGE_META_BY_ID.get(stage)?.shortLabel || stage;
};

const getStatusLabel = (status: ErpHambaftLot['status']): string => {
  if (status === 'ACTIVE') return 'فعال';
  if (status === 'COMPLETED') return 'تکمیل‌شده';
  return 'متوقف / قرنطینه';
};

export const ProductionHambaftManagerView: React.FC<ProductionHambaftManagerViewProps> = ({
  erpState,
  persistErpState,
  currentUser,
  showToast,
  openSubViewTab,
  onSelectForWeighing,
  onOpenKardexForHambaft
}) => {
  const [, startTransition] = useTransition();
  const hambaftLots = useMemo(() => erpState.hambaftLots || [], [erpState.hambaftLots]);
  const lines = useMemo(() => erpState.productionLines || [], [erpState.productionLines]);
  const items = useMemo(() => erpState.items || [], [erpState.items]);

  const [stageFilter, setStageFilter] = useState<'ALL' | ErpHambaftStage>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | ErpHambaftLot['status']>('ALL');
  const [searchText, setSearchText] = useState('');
  const [selectedLotId, setSelectedLotId] = useState<string | null>(null);
  const [showFormModal, setShowFormModal] = useState(false);
  const [editingLotId, setEditingLotId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Form state
  const [formStage, setFormStage] = useState<ErpHambaftStage>('CHIPS');
  const [formCustomStage, setFormCustomStage] = useState('');
  const [formCode, setFormCode] = useState('');
  const [formTitle, setFormTitle] = useState('');
  const [formParentIds, setFormParentIds] = useState<string[]>([]);
  const [formParentSearch, setFormParentSearch] = useState('');
  const [formItemId, setFormItemId] = useState('');
  const [formLineId, setFormLineId] = useState('');
  const [formGrade, setFormGrade] = useState<'A' | 'B' | 'C'>('A');
  const [formSupplier, setFormSupplier] = useState('');
  const [formRawBatchRef, setFormRawBatchRef] = useState('');
  const [formPlannedWeight, setFormPlannedWeight] = useState('');
  const [formStartDate, setFormStartDate] = useState(getTodayJalali());
  const [formStatus, setFormStatus] = useState<ErpHambaftLot['status']>('ACTIVE');
  const [formNotes, setFormNotes] = useState('');

  const lotById = useMemo(() => {
    const map = new Map<string, ErpHambaftLot>();
    for (const lot of hambaftLots) {
      if (lot?.id) map.set(lot.id, lot);
    }
    return map;
  }, [hambaftLots]);

  const childrenByParentId = useMemo(() => {
    const map = new Map<string, ErpHambaftLot[]>();
    for (const lot of hambaftLots) {
      for (const pid of lot.parentHambaftIds || []) {
        const arr = map.get(pid) || [];
        arr.push(lot);
        map.set(pid, arr);
      }
    }
    return map;
  }, [hambaftLots]);

  // Live stats per Hambaft code from cartons, production vouchers, and warehouse docs
  const lotStatsByNormCode = useMemo(() => {
    type LotStat = {
      cartonsTotal: number;
      inStockCartons: number;
      producedKg: number;
      inStockKg: number;
      vouchersCount: number;
      grades: Record<'A' | 'B' | 'C', { cartons: number; kg: number }>;
    };
    const map = new Map<string, LotStat>();
    const ensure = (norm: string): LotStat => {
      let s = map.get(norm);
      if (!s) {
        s = {
          cartonsTotal: 0,
          inStockCartons: 0,
          producedKg: 0,
          inStockKg: 0,
          vouchersCount: 0,
          grades: {
            A: { cartons: 0, kg: 0 },
            B: { cartons: 0, kg: 0 },
            C: { cartons: 0, kg: 0 }
          }
        };
        map.set(norm, s);
      }
      return s;
    };

    const cartons = erpState.cartonLabels || [];
    for (let i = 0; i < cartons.length; i++) {
      const c = cartons[i];
      if (!c || c.status === 'VOID') continue;
      const realCode = resolveRealHambaftCode(c.lotNumber, c.referenceCode, c.serialNumber);
      const norm = normalizeHambaftKey(realCode);
      if (!norm) continue;
      const stat = ensure(norm);
      const net = Number(c.netWeightKg || 0);
      const g = (c.grade === 'B' || c.grade === 'C' ? c.grade : 'A') as 'A' | 'B' | 'C';
      stat.cartonsTotal += 1;
      stat.producedKg = Number((stat.producedKg + net).toFixed(3));
      stat.grades[g].cartons += 1;
      stat.grades[g].kg = Number((stat.grades[g].kg + net).toFixed(3));
      if (c.status === 'IN_STOCK' || c.status === 'RETURNED' || !c.status) {
        stat.inStockCartons += 1;
        stat.inStockKg = Number((stat.inStockKg + net).toFixed(3));
      }
    }

    const vouchers = erpState.productionVouchers || [];
    for (let i = 0; i < vouchers.length; i++) {
      const v = vouchers[i];
      if (!v) continue;
      const norm = normalizeHambaftKey(v.hambaftCode);
      if (!norm) continue;
      const stat = ensure(norm);
      stat.vouchersCount += 1;
    }

    return map;
  }, [erpState.cartonLabels, erpState.productionVouchers]);

  const stageCounts = useMemo(() => {
    const counts: Record<string, number> = { ALL: hambaftLots.length };
    for (const s of ERP_HAMBAFT_STAGE_META) counts[s.id] = 0;
    for (const lot of hambaftLots) {
      counts[lot.stage] = (counts[lot.stage] || 0) + 1;
    }
    return counts;
  }, [hambaftLots]);

  const filteredLots = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return hambaftLots
      .filter(lot => {
        if (stageFilter !== 'ALL' && lot.stage !== stageFilter) return false;
        if (statusFilter !== 'ALL' && lot.status !== statusFilter) return false;
        if (!q) return true;
        const hay = `${lot.code} ${lot.title || ''} ${lot.itemCode || ''} ${lot.itemName || ''} ${lot.lineName || ''} ${lot.supplierName || ''} ${lot.rawBatchRef || ''} ${lot.notes || ''}`.toLowerCase();
        return hay.includes(q);
      })
      .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  }, [hambaftLots, stageFilter, statusFilter, searchText]);

  const selectedLot = useMemo(() => {
    if (selectedLotId && lotById.has(selectedLotId)) return lotById.get(selectedLotId)!;
    return filteredLots[0] || null;
  }, [selectedLotId, lotById, filteredLots]);

  // Compute full upstream (ancestors) and downstream (descendants) for selectedLot
  const selectedTrace = useMemo(() => {
    if (!selectedLot) return { ancestors: [] as ErpHambaftLot[][], descendants: [] as ErpHambaftLot[][] };

    // BFS upstream by depth
    const visitedUp = new Set<string>([selectedLot.id]);
    const ancestorLevels: ErpHambaftLot[][] = [];
    let frontierUp: ErpHambaftLot[] = [selectedLot];
    for (let depth = 0; depth < 8; depth++) {
      const nextLevel: ErpHambaftLot[] = [];
      for (const cur of frontierUp) {
        for (const pid of cur.parentHambaftIds || []) {
          if (visitedUp.has(pid)) continue;
          const p = lotById.get(pid);
          if (p) {
            visitedUp.add(pid);
            nextLevel.push(p);
          }
        }
      }
      if (nextLevel.length === 0) break;
      ancestorLevels.unshift(nextLevel); // oldest root stage (e.g. Chips) first!
      frontierUp = nextLevel;
    }

    // BFS downstream by depth
    const visitedDown = new Set<string>([selectedLot.id]);
    const descendantLevels: ErpHambaftLot[][] = [];
    let frontierDown: ErpHambaftLot[] = [selectedLot];
    for (let depth = 0; depth < 8; depth++) {
      const nextLevel: ErpHambaftLot[] = [];
      for (const cur of frontierDown) {
        const kids = childrenByParentId.get(cur.id) || [];
        for (const k of kids) {
          if (visitedDown.has(k.id)) continue;
          visitedDown.add(k.id);
          nextLevel.push(k);
        }
      }
      if (nextLevel.length === 0) break;
      descendantLevels.push(nextLevel);
      frontierDown = nextLevel;
    }

    return { ancestors: ancestorLevels, descendants: descendantLevels };
  }, [selectedLot, lotById, childrenByParentId]);

  const suggestNextCode = (stage: ErpHambaftStage): string => {
    const meta = STAGE_META_BY_ID.get(stage);
    const prefix = meta?.codePrefix || 'HB';
    const fy = String(erpState.activeFiscalYear || '1405').replace(/[^\d]/g, '').slice(-3) || '405';
    const existingCount = hambaftLots.filter(l => l.stage === stage).length;
    let seq = existingCount + 1;
    let candidate = `${prefix}-${fy}-${String(seq).padStart(3, '0')}`;
    const existingNorms = new Set(hambaftLots.map(l => normalizeHambaftKey(l.code)));
    while (existingNorms.has(normalizeHambaftKey(candidate))) {
      seq += 1;
      candidate = `${prefix}-${fy}-${String(seq).padStart(3, '0')}`;
    }
    return candidate;
  };

  const openCreateModal = (initialStage: ErpHambaftStage = 'CHIPS', presetParent?: ErpHambaftLot) => {
    setEditingLotId(null);
    setFormStage(initialStage);
    setFormCustomStage('');
    setFormCode(suggestNextCode(initialStage));
    setFormTitle('');
    setFormParentIds(presetParent ? [presetParent.id] : []);
    setFormParentSearch('');
    setFormItemId('');
    setFormLineId('');
    setFormGrade(presetParent?.grade || 'A');
    setFormSupplier(presetParent?.supplierName || '');
    setFormRawBatchRef('');
    setFormPlannedWeight('');
    setFormStartDate(getTodayJalali());
    setFormStatus('ACTIVE');
    setFormNotes('');
    setShowFormModal(true);
  };

  const openEditModal = (lot: ErpHambaftLot) => {
    setEditingLotId(lot.id);
    setFormStage(lot.stage);
    setFormCustomStage(lot.customStageName || '');
    setFormCode(lot.code);
    setFormTitle(lot.title || '');
    setFormParentIds(lot.parentHambaftIds || []);
    setFormParentSearch('');
    setFormItemId(lot.itemId || '');
    setFormLineId(lot.lineId || '');
    setFormGrade(lot.grade || 'A');
    setFormSupplier(lot.supplierName || '');
    setFormRawBatchRef(lot.rawBatchRef || '');
    setFormPlannedWeight(lot.plannedWeightKg ? String(lot.plannedWeightKg) : '');
    setFormStartDate(lot.startDateJalali || getTodayJalali());
    setFormStatus(lot.status || 'ACTIVE');
    setFormNotes(lot.notes || '');
    setShowFormModal(true);
  };

  const handleSaveLot = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanCode = formCode.trim();
    if (!cleanCode) {
      showToast?.('error', 'کد همبافت را وارد کنید.');
      return;
    }
    const normCode = normalizeHambaftKey(cleanCode);
    const duplicate = hambaftLots.find(
      l => l.id !== editingLotId && normalizeHambaftKey(l.code) === normCode
    );
    if (duplicate) {
      showToast?.('error', `کد همبافت «${cleanCode}» قبلاً ثبت شده است.`);
      return;
    }

    const linkedItem = items.find(it => it.id === formItemId);
    const linkedLine = lines.find(ln => ln.id === formLineId);
    const now = Date.now();
    const existing = editingLotId ? lotById.get(editingLotId) : undefined;

    const nextLot: ErpHambaftLot = {
      id: existing?.id || `hbl_${now}_${Math.random().toString(36).slice(2, 6)}`,
      code: cleanCode,
      title: formTitle.trim() || undefined,
      stage: formStage,
      customStageName: formStage === 'CUSTOM' ? formCustomStage.trim() || undefined : undefined,
      parentHambaftIds: formParentIds.filter(pid => pid !== existing?.id),
      itemId: linkedItem?.id,
      itemCode: linkedItem?.code,
      itemName: linkedItem?.name,
      lineId: linkedLine?.id,
      lineName: linkedLine?.name,
      grade: formGrade,
      supplierName: formSupplier.trim() || undefined,
      rawBatchRef: formRawBatchRef.trim() || undefined,
      plannedWeightKg: formPlannedWeight ? Math.max(0, Number(formPlannedWeight) || 0) : undefined,
      startDateJalali: formStartDate.trim() || getTodayJalali(),
      endDateJalali: formStatus === 'COMPLETED' ? existing?.endDateJalali || getTodayJalali() : undefined,
      status: formStatus,
      notes: formNotes.trim() || undefined,
      createdBy: existing?.createdBy || currentUser?.fullName || 'تولید',
      createdAt: existing?.createdAt || now,
      updatedAt: now
    };

    const nextLots = editingLotId
      ? hambaftLots.map(l => (l.id === editingLotId ? nextLot : l))
      : [nextLot, ...hambaftLots];

    setSaving(true);
    try {
      await persistErpState(
        { ...erpState, hambaftLots: nextLots },
        editingLotId ? `همبافت ${nextLot.code} بروزرسانی شد.` : `همبافت ${nextLot.code} با موفقیت ثبت شد.`
      );
      setSelectedLotId(nextLot.id);
      setShowFormModal(false);
    } finally {
      setSaving(false);
    }
  };

  const handleToggleLotStatus = async (lot: ErpHambaftLot, nextStatus: ErpHambaftLot['status']) => {
    const nextLots = hambaftLots.map(l =>
      l.id === lot.id
        ? {
            ...l,
            status: nextStatus,
            endDateJalali: nextStatus === 'COMPLETED' ? getTodayJalali() : undefined,
            updatedAt: Date.now()
          }
        : l
    );
    await persistErpState(
      { ...erpState, hambaftLots: nextLots },
      `وضعیت همبافت ${lot.code} به «${getStatusLabel(nextStatus)}» تغییر کرد.`
    );
  };

  const handleDeleteLot = async (lot: ErpHambaftLot) => {
    const kids = childrenByParentId.get(lot.id) || [];
    if (kids.length > 0) {
      showToast?.(
        'error',
        `ابتدا پیوند ${kids.length} همبافت مرحله بعدی متصل به «${lot.code}» را حذف یا تغییر دهید.`
      );
      return;
    }
    const stat = lotStatsByNormCode.get(normalizeHambaftKey(lot.code));
    if (stat && stat.cartonsTotal > 0) {
      showToast?.(
        'error',
        `برای همبافت «${lot.code}» تعداد ${stat.cartonsTotal} کارتن ثبت شده است؛ به‌جای حذف، وضعیت آن را به «تکمیل‌شده» تغییر دهید.`
      );
      return;
    }
    const nextLots = hambaftLots.filter(l => l.id !== lot.id);
    await persistErpState(
      { ...erpState, hambaftLots: nextLots },
      `همبافت ${lot.code} حذف شد.`
    );
    if (selectedLotId === lot.id) setSelectedLotId(null);
  };

  // Candidate parent lots prioritized by logical upstream stage
  const parentCandidates = useMemo(() => {
    const preferredStage = SUGGESTED_PARENT_STAGE[formStage];
    const q = formParentSearch.trim().toLowerCase();
    return hambaftLots
      .filter(l => l.id !== editingLotId)
      .filter(l => {
        if (!q) return true;
        return `${l.code} ${l.title || ''} ${l.itemName || ''} ${l.supplierName || ''}`
          .toLowerCase()
          .includes(q);
      })
      .sort((a, b) => {
        const aPref = preferredStage && a.stage === preferredStage ? 0 : 1;
        const bPref = preferredStage && b.stage === preferredStage ? 0 : 1;
        if (aPref !== bPref) return aPref - bPref;
        const aOrd = STAGE_META_BY_ID.get(a.stage)?.order || 99;
        const bOrd = STAGE_META_BY_ID.get(b.stage)?.order || 99;
        if (aOrd !== bOrd) return aOrd - bOrd;
        return (b.createdAt || 0) - (a.createdAt || 0);
      });
  }, [hambaftLots, editingLotId, formStage, formParentSearch]);

  const renderChainCard = (lot: ErpHambaftLot, isCurrent = false) => {
    const stat = lotStatsByNormCode.get(normalizeHambaftKey(lot.code));
    const stageLbl = getStageLabel(lot.stage, lot.customStageName);
    return (
      <button
        key={lot.id}
        type="button"
        onClick={() => startTransition(() => setSelectedLotId(lot.id))}
        className={`w-full text-right p-3 rounded-xl border border-r-4 transition-colors cursor-pointer ${
          STAGE_ACCENT[lot.stage]
        } ${
          isCurrent
            ? 'bg-indigo-50/70 dark:bg-indigo-950/40 border-indigo-400 dark:border-indigo-700'
            : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/70'
        }`}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-mono font-black text-sm text-slate-900 dark:text-white">{lot.code}</span>
              <span className="text-[11px] font-bold text-slate-500">· {stageLbl}</span>
              {lot.grade && (
                <span className="text-[11px] font-bold text-slate-500">· درجه {lot.grade}</span>
              )}
            </div>
            {(lot.title || lot.itemName) && (
              <div className="text-xs font-bold text-slate-700 dark:text-slate-200 mt-0.5 truncate">
                {lot.title || lot.itemName}
              </div>
            )}
            <div className="text-[11px] text-slate-500 mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span>{getStatusLabel(lot.status)}</span>
              {lot.lineName && <span>· {lot.lineName}</span>}
              {lot.supplierName && <span>· تأمین‌کننده: {lot.supplierName}</span>}
              {lot.startDateJalali && <span className="font-mono">· {lot.startDateJalali}</span>}
            </div>
          </div>
          {stat && (stat.cartonsTotal > 0 || stat.producedKg > 0) && (
            <div className="text-left shrink-0 font-mono tabular-nums text-[11px]" dir="ltr">
              <div className="font-black text-slate-900 dark:text-white">
                {stat.producedKg.toLocaleString()} Kg
              </div>
              <div className="text-slate-500">
                {stat.cartonsTotal} کارتن ({stat.inStockCartons} موجود)
              </div>
            </div>
          )}
        </div>
      </button>
    );
  };

  return (
    <div className="flex-1 min-h-0 h-full overflow-y-auto overscroll-y-contain p-3 sm:p-4 pb-24 lg:pb-10 space-y-4 custom-scrollbar">
      {/* Header */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-sm sm:text-base font-black text-slate-900 dark:text-white flex items-center gap-2">
            <GitBranch className="w-5 h-5 text-indigo-600 shrink-0" />
            <span>تعریف و رهگیری زنجیره‌ای همبافت‌های تولید</span>
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            زنجیره رهگیری مستقل از بارکد سایان: چیپس (مواد اولیه) ← نخ POY ← نخ پلی‌استر ← کش / اسپاندکس
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => openCreateModal('CHIPS')}
            className="min-h-[42px] px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black inline-flex items-center gap-1.5 cursor-pointer transition-colors"
          >
            <Plus size={15} />
            <span>تعریف همبافت جدید</span>
          </button>
          {openSubViewTab && (
            <button
              type="button"
              onClick={() => openSubViewTab('wh_kardex')}
              className="min-h-[42px] px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <BookOpen size={14} />
              <span>کاردکس انبار</span>
            </button>
          )}
        </div>
      </div>

      {/* Interactive Production Chain Stage Filter Bar */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-3 space-y-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => startTransition(() => setStageFilter('ALL'))}
            className={`min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-black cursor-pointer transition-colors ${
              stageFilter === 'ALL'
                ? 'bg-slate-900 dark:bg-indigo-600 text-white'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200/70'
            }`}
          >
            همه مراحل ({stageCounts.ALL || 0})
          </button>
          {ERP_HAMBAFT_STAGE_META.map((st, idx) => (
            <React.Fragment key={st.id}>
              {idx > 0 && idx < 4 && (
                <ArrowLeft size={13} className="text-slate-300 dark:text-slate-600 hidden sm:inline shrink-0" />
              )}
              <button
                type="button"
                onClick={() => startTransition(() => setStageFilter(st.id))}
                className={`min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer transition-colors ${
                  stageFilter === st.id
                    ? 'bg-indigo-600 text-white font-black'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200/70'
                }`}
              >
                {idx < 4 ? `${idx + 1}. ` : ''}
                {st.shortLabel} ({stageCounts[st.id] || 0})
              </button>
            </React.Fragment>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <div className="relative flex-1 min-w-[200px]">
            <Search size={14} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
            <input
              type="text"
              value={searchText}
              onChange={e => setSearchText(e.target.value)}
              placeholder="جستجو کد همبافت، نام کالا، خط تولید یا تأمین‌کننده..."
              className="w-full min-h-[40px] pr-9 pl-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
            />
          </div>
          <select
            value={statusFilter}
            onChange={e => startTransition(() => setStatusFilter(e.target.value as any))}
            className="min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
          >
            <option value="ALL">همه وضعیت‌ها</option>
            <option value="ACTIVE">فعال</option>
            <option value="COMPLETED">تکمیل‌شده</option>
            <option value="HOLD">متوقف / قرنطینه</option>
          </select>
        </div>
      </div>

      {/* Main Split: Hambaft List + Live Traceability Genealogy */}
      {hambaftLots.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-6 sm:p-8 text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-indigo-50 dark:bg-indigo-950/50 text-indigo-600 mx-auto flex items-center justify-center">
            <GitBranch size={24} />
          </div>
          <div className="space-y-1 max-w-lg mx-auto">
            <h3 className="text-sm font-black text-slate-900 dark:text-white">
              هنوز همبافتی در بخش تولید تعریف نشده است
            </h3>
            <p className="text-xs text-slate-500 leading-relaxed">
              همبافت هر پارت را از مرحله اول (مثلاً چیپس) تعریف کنید، سپس همبافت POY را به آن چیپس، همبافت پلی‌استر را به POY و همبافت کش یا اسپاندکس را به پلی‌استر وصل کنید تا در توزین، چاپ لیبل و کاردکس انبار کاملاً قابل رهگیری باشد.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => openCreateModal('CHIPS')}
              className="min-h-[42px] px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-black inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus size={14} />
              <span>۱. شروع با همبافت چیپس</span>
            </button>
            <button
              type="button"
              onClick={() => openCreateModal('POY')}
              className="min-h-[42px] px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-black inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus size={14} />
              <span>۲. همبافت نخ POY</span>
            </button>
            <button
              type="button"
              onClick={() => openCreateModal('POLYESTER')}
              className="min-h-[42px] px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus size={14} />
              <span>۳. همبافت پلی‌استر</span>
            </button>
            <button
              type="button"
              onClick={() => openCreateModal('ELASTIC_SPANDEX')}
              className="min-h-[42px] px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus size={14} />
              <span>۴. همبافت کش / اسپاندکس</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* List of Hambaft Lots */}
          <div className="lg:col-span-5 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden">
            <div className="px-4 py-2.5 border-b border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 flex items-center justify-between text-xs">
              <span className="font-black text-slate-800 dark:text-slate-100">
                فهرست همبافت‌ها ({filteredLots.length.toLocaleString('fa-IR')})
              </span>
              <span className="text-[11px] text-slate-500">برای مشاهده زنجیره روی هر ردیف کلیک کنید</span>
            </div>
            <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-[620px] overflow-y-auto custom-scrollbar">
              {filteredLots.map(lot => {
                const isSelected = selectedLot?.id === lot.id;
                const stat = lotStatsByNormCode.get(normalizeHambaftKey(lot.code));
                const parents = (lot.parentHambaftIds || [])
                  .map(pid => lotById.get(pid)?.code)
                  .filter(Boolean);
                const kidsCount = (childrenByParentId.get(lot.id) || []).length;
                return (
                  <button
                    key={lot.id}
                    type="button"
                    onClick={() => startTransition(() => setSelectedLotId(lot.id))}
                    className={`w-full text-right p-3.5 border-r-4 transition-colors cursor-pointer [content-visibility:auto] [contain-intrinsic-size:88px] ${
                      STAGE_ACCENT[lot.stage]
                    } ${
                      isSelected
                        ? 'bg-indigo-50/70 dark:bg-indigo-950/35'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-mono font-black text-sm text-slate-900 dark:text-white">
                            {lot.code}
                          </span>
                          <span className="text-[11px] font-bold text-slate-500">
                            · {getStageLabel(lot.stage, lot.customStageName)}
                          </span>
                          {lot.grade && (
                            <span className="text-[11px] font-bold text-slate-500">· درجه {lot.grade}</span>
                          )}
                        </div>
                        {(lot.title || lot.itemName) && (
                          <div className="text-xs font-bold text-slate-700 dark:text-slate-200 mt-0.5 truncate">
                            {lot.title || lot.itemName}
                          </div>
                        )}
                        <div className="text-[11px] text-slate-500 mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span>{getStatusLabel(lot.status)}</span>
                          {parents.length > 0 && (
                            <span className="font-mono text-indigo-700 dark:text-indigo-300">
                              · از: {parents.join('، ')}
                            </span>
                          )}
                          {kidsCount > 0 && (
                            <span className="text-emerald-700 dark:text-emerald-300">
                              · {kidsCount} مرحله بعدی
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="text-left shrink-0 font-mono tabular-nums text-[11px]" dir="ltr">
                        {stat && stat.cartonsTotal > 0 ? (
                          <>
                            <div className="font-black text-slate-900 dark:text-white">
                              {stat.producedKg.toLocaleString()} Kg
                            </div>
                            <div className="text-slate-500">{stat.cartonsTotal} کارتن</div>
                          </>
                        ) : (
                          <div className="text-slate-400">{lot.startDateJalali}</div>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })}
              {filteredLots.length === 0 && (
                <div className="p-8 text-center text-xs text-slate-400 font-bold">
                  همبافتی با این فیلتر یافت نشد.
                </div>
              )}
            </div>
          </div>

          {/* Right Panel: Selected Hambaft Details & End-to-End Traceability Tree */}
          <div className="lg:col-span-7 space-y-4">
            {selectedLot && (() => {
              const stat = lotStatsByNormCode.get(normalizeHambaftKey(selectedLot.code));
              const stageMeta = STAGE_META_BY_ID.get(selectedLot.stage);
              const nextStage = stageMeta?.nextStage;
              const nextStageMeta = nextStage ? STAGE_META_BY_ID.get(nextStage) : undefined;
              return (
                <>
                  {/* Selected Lot Summary & Actions */}
                  <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 space-y-4">
                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-mono text-lg font-black text-slate-900 dark:text-white">
                            {selectedLot.code}
                          </span>
                          <span className="text-xs font-bold text-indigo-700 dark:text-indigo-300">
                            · {getStageLabel(selectedLot.stage, selectedLot.customStageName)}
                          </span>
                          <span className="text-xs font-bold text-slate-500">
                            · {getStatusLabel(selectedLot.status)}
                          </span>
                        </div>
                        {(selectedLot.title || selectedLot.itemName) && (
                          <div className="text-xs font-bold text-slate-700 dark:text-slate-200">
                            {selectedLot.title}
                            {selectedLot.title && selectedLot.itemName ? ' — ' : ''}
                            {selectedLot.itemCode ? `${selectedLot.itemCode} ` : ''}
                            {selectedLot.itemName || ''}
                          </div>
                        )}
                        <div className="text-[11px] text-slate-500 flex flex-wrap items-center gap-x-2.5 gap-y-1">
                          {selectedLot.grade && <span>درجه کیفی: {selectedLot.grade}</span>}
                          {selectedLot.lineName && <span>· خط: {selectedLot.lineName}</span>}
                          {selectedLot.supplierName && <span>· تأمین‌کننده: {selectedLot.supplierName}</span>}
                          {selectedLot.rawBatchRef && (
                            <span className="font-mono">· پارت اولیه: {selectedLot.rawBatchRef}</span>
                          )}
                          <span className="font-mono">· شروع: {selectedLot.startDateJalali}</span>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => openEditModal(selectedLot)}
                          className="min-h-[38px] px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                          title="ویرایش همبافت"
                        >
                          <Edit2 size={13} />
                          <span>ویرایش</span>
                        </button>
                        {selectedLot.status === 'ACTIVE' ? (
                          <button
                            type="button"
                            onClick={() => handleToggleLotStatus(selectedLot, 'COMPLETED')}
                            className="min-h-[38px] px-2.5 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <CheckCircle2 size={13} />
                            <span>بستن</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleToggleLotStatus(selectedLot, 'ACTIVE')}
                            className="min-h-[38px] px-2.5 py-1.5 rounded-xl bg-sky-50 hover:bg-sky-100 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <PlayCircle size={13} />
                            <span>فعال‌سازی</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleDeleteLot(selectedLot)}
                          className="min-h-[38px] p-2 rounded-xl bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/40 text-rose-600 cursor-pointer"
                          title="حذف همبافت"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>

                    {/* Live Weight / Carton / Grade Metrics */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                      <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700/70">
                        <div className="text-[11px] text-slate-500 font-bold">تعداد کل کارتن</div>
                        <div className="font-mono tabular-nums font-black text-base text-slate-900 dark:text-white mt-0.5">
                          {(stat?.cartonsTotal || 0).toLocaleString('fa-IR')}
                        </div>
                        <div className="text-[10px] text-slate-500">
                          موجود در انبار: {(stat?.inStockCartons || 0).toLocaleString('fa-IR')}
                        </div>
                      </div>
                      <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700/70">
                        <div className="text-[11px] text-slate-500 font-bold">جمع وزن ثبت‌شده</div>
                        <div className="font-mono tabular-nums font-black text-base text-emerald-700 dark:text-emerald-300 mt-0.5" dir="ltr">
                          {(stat?.producedKg || 0).toLocaleString()} Kg
                        </div>
                        {selectedLot.plannedWeightKg ? (
                          <div className="text-[10px] text-slate-500 font-mono" dir="ltr">
                            برنامه: {selectedLot.plannedWeightKg.toLocaleString()} Kg
                          </div>
                        ) : (
                          <div className="text-[10px] text-slate-500 font-mono" dir="ltr">
                            موجود: {(stat?.inStockKg || 0).toLocaleString()} Kg
                          </div>
                        )}
                      </div>
                      <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700/70 col-span-2">
                        <div className="text-[11px] text-slate-500 font-bold">تفکیک درجه کیفی</div>
                        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px]">
                          {(['A', 'B', 'C'] as const).map(g => (
                            <span key={g} className="text-slate-700 dark:text-slate-200 font-bold">
                              درجه {g}: {(stat?.grades[g]?.cartons || 0)} کارتن / {(stat?.grades[g]?.kg || 0).toLocaleString()} Kg
                            </span>
                          ))}
                        </div>
                      </div>
                    </div>

                    {selectedLot.notes && (
                      <div className="text-xs text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-800/50 rounded-xl px-3 py-2">
                        {selectedLot.notes}
                      </div>
                    )}

                    {/* Action Buttons */}
                    <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-slate-100 dark:border-slate-800">
                      <button
                        type="button"
                        onClick={() => openCreateModal(nextStage || 'CUSTOM', selectedLot)}
                        className="min-h-[40px] px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Plus size={14} />
                        <span>
                          {nextStageMeta
                            ? `تعریف مرحله بعدی (${nextStageMeta.shortLabel}) از این همبافت`
                            : 'تعریف مرحله بعدی متصل به این همبافت'}
                        </span>
                      </button>

                      {onSelectForWeighing && (
                        <button
                          type="button"
                          onClick={() => onSelectForWeighing(selectedLot)}
                          className="min-h-[40px] px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <Scale size={14} />
                          <span>توزین و چاپ لیبل با این همبافت</span>
                        </button>
                      )}

                      {onOpenKardexForHambaft && (
                        <button
                          type="button"
                          onClick={() => onOpenKardexForHambaft(selectedLot.code)}
                          className="min-h-[40px] px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 text-slate-800 dark:text-slate-100 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <BookOpen size={14} />
                          <span>کاردکس و ریز گردش این همبافت</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Full Genealogy Traceability Chain (Upstream -> Current -> Downstream) */}
                  <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-xs font-black text-slate-900 dark:text-white flex items-center gap-1.5">
                        <Layers size={15} className="text-indigo-600" />
                        <span>زنجیره کامل رهگیری (از مواد اولیه تا محصول نهایی)</span>
                      </h3>
                      <span className="text-[11px] text-slate-500">
                        {selectedTrace.ancestors.flat().length} مرحله قبل · {selectedTrace.descendants.flat().length} مرحله بعد
                      </span>
                    </div>

                    <div className="space-y-2.5">
                      {/* Upstream Ancestors (e.g. Chips -> POY) */}
                      {selectedTrace.ancestors.map((level, lIdx) => (
                        <div key={`up_${lIdx}`} className="space-y-1.5">
                          <div className="text-[11px] font-bold text-slate-500">
                            منشأ مرحله قبل ({lIdx + 1})
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            {level.map(anc => renderChainCard(anc, false))}
                          </div>
                          <div className="flex justify-center text-slate-400">
                            <ArrowDown size={16} />
                          </div>
                        </div>
                      ))}

                      {/* Current Selected Lot */}
                      <div className="space-y-1.5">
                        <div className="text-[11px] font-black text-indigo-700 dark:text-indigo-300">
                          همبافت انتخاب‌شده (فعلی)
                        </div>
                        {renderChainCard(selectedLot, true)}
                      </div>

                      {/* Downstream Descendants (e.g. Polyester -> Spandex) */}
                      {selectedTrace.descendants.map((level, lIdx) => (
                        <div key={`dn_${lIdx}`} className="space-y-1.5">
                          <div className="flex justify-center text-slate-400">
                            <ArrowDown size={16} />
                          </div>
                          <div className="text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
                            محصول تولید شده در مرحله بعد ({lIdx + 1})
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            {level.map(desc => renderChainCard(desc, false))}
                          </div>
                        </div>
                      ))}

                      {selectedTrace.ancestors.length === 0 && selectedTrace.descendants.length === 0 && (
                        <div className="text-xs text-slate-500 bg-slate-50 dark:bg-slate-800/50 rounded-xl p-3">
                          این همبافت هنوز به مرحله قبلی یا بعدی متصل نشده است. با دکمه «تعریف مرحله بعدی» در بالا، محصول بعدی این همبافت را به زنجیره اضافه کنید.
                        </div>
                      )}
                    </div>
                  </div>
                </>
              );
            })()}
          </div>
        </div>
      )}

      {/* Create / Edit Hambaft Modal */}
      {showFormModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-2xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h3 className="text-sm font-black text-slate-900 dark:text-white flex items-center gap-2">
                <GitBranch size={16} className="text-indigo-600" />
                <span>{editingLotId ? 'ویرایش همبافت تولید' : 'تعریف همبافت تولید جدید'}</span>
              </h3>
              <button
                type="button"
                onClick={() => setShowFormModal(false)}
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleSaveLot} className="p-4 overflow-y-auto space-y-4 text-xs custom-scrollbar">
              {/* Stage Selector */}
              <div className="space-y-1.5">
                <label className="font-black text-slate-700 dark:text-slate-200 block">
                  مرحله تولید در زنجیره رهگیری
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5">
                  {ERP_HAMBAFT_STAGE_META.map(st => (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => {
                        setFormStage(st.id);
                        if (!editingLotId) setFormCode(suggestNextCode(st.id));
                      }}
                      className={`min-h-[40px] px-2.5 py-2 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
                        formStage === st.id
                          ? 'bg-indigo-600 text-white border-indigo-600 font-black'
                          : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                      }`}
                    >
                      {st.shortLabel}
                    </button>
                  ))}
                </div>
                {formStage === 'CUSTOM' && (
                  <input
                    type="text"
                    value={formCustomStage}
                    onChange={e => setFormCustomStage(e.target.value)}
                    placeholder="نام مرحله سفارشی (مثلاً تابندگی، رنگرزی، ساپورت...)"
                    className="w-full mt-2 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
                  />
                )}
              </div>

              {/* Code & Title */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-slate-600 dark:text-slate-400 block mb-1">
                    کد همبافت (یکتا) *
                  </label>
                  <input
                    type="text"
                    required
                    value={formCode}
                    onChange={e => setFormCode(e.target.value)}
                    placeholder="مثلاً HB-CH-405-001 یا 405-A1"
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono font-black"
                  />
                </div>
                <div>
                  <label className="font-bold text-slate-600 dark:text-slate-400 block mb-1">
                    عنوان / شرح کوتاه همبافت
                  </label>
                  <input
                    type="text"
                    value={formTitle}
                    onChange={e => setFormTitle(e.target.value)}
                    placeholder="مثلاً چیپس تندگویان پارت فروردین / POY 150 سفید"
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
                  />
                </div>
              </div>

              {/* Parent Hambaft Selector (Link to previous stage) */}
              {formStage !== 'CHIPS' && (
                <div className="space-y-1.5 bg-slate-50 dark:bg-slate-800/50 rounded-xl p-3 border border-slate-200 dark:border-slate-700">
                  <div className="flex items-center justify-between gap-2">
                    <label className="font-black text-slate-800 dark:text-slate-100">
                      همبافت مرحله قبل (منشأ / ورودی این مرحله)
                    </label>
                    <span className="text-[11px] text-slate-500">
                      {formParentIds.length} مورد انتخاب‌شده
                    </span>
                  </div>
                  <input
                    type="text"
                    value={formParentSearch}
                    onChange={e => setFormParentSearch(e.target.value)}
                    placeholder="جستجو در همبافت‌های مراحل قبل..."
                    className="w-full px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-bold"
                  />
                  <div className="max-h-36 overflow-y-auto space-y-1 custom-scrollbar">
                    {parentCandidates.length === 0 ? (
                      <div className="text-[11px] text-slate-400 py-2 text-center">
                        همبافتی در مراحل قبل ثبت نشده است (می‌توانید بعداً متصل کنید).
                      </div>
                    ) : (
                      parentCandidates.slice(0, 40).map(cand => {
                        const checked = formParentIds.includes(cand.id);
                        return (
                          <label
                            key={cand.id}
                            className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg cursor-pointer ${
                              checked
                                ? 'bg-indigo-100/80 dark:bg-indigo-950/60 text-indigo-900 dark:text-indigo-200'
                                : 'hover:bg-white dark:hover:bg-slate-900'
                            }`}
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={ev => {
                                  if (ev.target.checked) {
                                    setFormParentIds(prev => [...prev, cand.id]);
                                  } else {
                                    setFormParentIds(prev => prev.filter(id => id !== cand.id));
                                  }
                                }}
                                className="w-4 h-4 accent-indigo-600 rounded"
                              />
                              <span className="font-mono font-black">{cand.code}</span>
                              <span className="text-[11px] text-slate-500">
                                · {getStageLabel(cand.stage, cand.customStageName)}
                              </span>
                              {(cand.title || cand.itemName) && (
                                <span className="truncate text-slate-600 dark:text-slate-300">
                                  · {cand.title || cand.itemName}
                                </span>
                              )}
                            </div>
                          </label>
                        );
                      })
                    )}
                  </div>
                </div>
              )}

              {/* Linked Item & Line */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-slate-600 dark:text-slate-400 block mb-1">
                    کالا / محصول مرتبط (اختیاری)
                  </label>
                  <SearchableItemPicker
                    items={items}
                    value={formItemId}
                    onChange={setFormItemId}
                    includeAllOption
                    allOptionLabel="— بدون محدودیت کالا —"
                    placeholder="انتخاب کالا..."
                  />
                </div>
                <div>
                  <label className="font-bold text-slate-600 dark:text-slate-400 block mb-1">
                    خط تولید (اختیاری)
                  </label>
                  <select
                    value={formLineId}
                    onChange={e => setFormLineId(e.target.value)}
                    className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
                  >
                    <option value="">— انتخاب خط تولید —</option>
                    {lines.map(ln => (
                      <option key={ln.id} value={ln.id}>
                        {ln.code ? `${ln.code} — ` : ''}{ln.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Grade, Planned Weight, Start Date, Status */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="font-bold text-slate-600 dark:text-slate-400 block mb-1">درجه پیش‌فرض</label>
                  <select
                    value={formGrade}
                    onChange={e => setFormGrade(e.target.value as any)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
                  >
                    <option value="A">درجه A</option>
                    <option value="B">درجه B</option>
                    <option value="C">درجه C</option>
                  </select>
                </div>
                <div>
                  <label className="font-bold text-slate-600 dark:text-slate-400 block mb-1">وزن برنامه (Kg)</label>
                  <input
                    type="number"
                    min="0"
                    step="0.1"
                    value={formPlannedWeight}
                    onChange={e => setFormPlannedWeight(e.target.value)}
                    placeholder="مثلاً 12000"
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono font-bold"
                  />
                </div>
                <div>
                  <label className="font-bold text-slate-600 dark:text-slate-400 block mb-1">تاریخ شروع</label>
                  <input
                    type="text"
                    value={formStartDate}
                    onChange={e => setFormStartDate(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono font-bold text-center"
                  />
                </div>
                <div>
                  <label className="font-bold text-slate-600 dark:text-slate-400 block mb-1">وضعیت</label>
                  <select
                    value={formStatus}
                    onChange={e => setFormStatus(e.target.value as any)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
                  >
                    <option value="ACTIVE">فعال</option>
                    <option value="COMPLETED">تکمیل‌شده</option>
                    <option value="HOLD">متوقف / قرنطینه</option>
                  </select>
                </div>
              </div>

              {/* Supplier / Raw Batch Ref */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-slate-600 dark:text-slate-400 block mb-1">
                    تأمین‌کننده / کارخانه مواد اولیه (اختیاری)
                  </label>
                  <input
                    type="text"
                    value={formSupplier}
                    onChange={e => setFormSupplier(e.target.value)}
                    placeholder="مثلاً پتروشیمی تندگویان"
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
                  />
                </div>
                <div>
                  <label className="font-bold text-slate-600 dark:text-slate-400 block mb-1">
                    شماره پارت / گواهی آنالیز مواد (اختیاری)
                  </label>
                  <input
                    type="text"
                    value={formRawBatchRef}
                    onChange={e => setFormRawBatchRef(e.target.value)}
                    placeholder="شماره بچ یا سند خرید چیپس"
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono font-bold"
                  />
                </div>
              </div>

              <div>
                <label className="font-bold text-slate-600 dark:text-slate-400 block mb-1">توضیحات فنی / کیفی</label>
                <textarea
                  rows={2}
                  value={formNotes}
                  onChange={e => setFormNotes(e.target.value)}
                  placeholder="ویژگی‌های رنگرزی، تاب، کشش یا یادداشت کنترل کیفیت..."
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowFormModal(false)}
                  className="min-h-[40px] px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-bold cursor-pointer"
                >
                  انصراف
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="min-h-[40px] px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white font-black cursor-pointer"
                >
                  {saving ? 'در حال ذخیره...' : editingLotId ? 'ذخیره تغییرات' : 'ثبت همبافت'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
