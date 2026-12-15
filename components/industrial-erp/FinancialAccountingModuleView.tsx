import React, { useEffect, useState } from 'react';
import { User } from '../../types';
import {
  ErpCompanySummary,
  ErpCutoverConfig,
  ErpSubViewId,
  IndustrialErpState
} from './types';
import { ChartOfAccountsTreeView } from './accounting/ChartOfAccountsTreeView';
import { VoucherEditorAndArchiveView } from './accounting/VoucherEditorAndArchiveView';
import { FinancialReportsAndYearEndView } from './accounting/FinancialReportsAndYearEndView';

interface FinancialAccountingModuleViewProps {
  activeSubView: ErpSubViewId;
  selectedCompany: ErpCompanySummary;
  erpState: IndustrialErpState;
  persistErpState: (nextState: IndustrialErpState, toastText?: string) => Promise<void>;
  currentUser: User;
  showToast: (type: 'success' | 'error', text: string) => void;
  cutoffDateInput: string;
  setCutoffDateInput: React.Dispatch<React.SetStateAction<string>>;
  importingTrialBalance: boolean;
  handleImportSayanTrialBalance: () => Promise<void>;
  handleToggleCutoverStage: (stageKey: keyof ErpCutoverConfig) => Promise<void>;
  openSubViewTab?: (id: ErpSubViewId) => void;
  canAccessSubView?: (id: ErpSubViewId) => boolean;
}

const FINANCE_QUICK_TABS: { id: ErpSubViewId; label: string }[] = [
  { id: 'fin_chart', label: 'کدینگ درختی حساب‌ها (گروه، کل، معین)' },
  { id: 'fin_tafsili', label: 'درخت تفصیل و زیرتفصیل' },
  { id: 'fin_layers', label: 'لایه‌ها و نمای حساب' },
  { id: 'fin_voucher_new', label: 'سند دوبل و اتوماتیک' },
  { id: 'fin_voucher_list', label: 'بایگانی اسناد (تفکیکی)' },
  { id: 'fin_supporting_docs', label: 'اسناد مثبته' },
  { id: 'fin_ledger_review', label: 'مرور و کارت حساب' },
  { id: 'fin_trial_balance', label: 'تراز و دفاتر' },
  { id: 'fin_financial_statements', label: 'صورت‌های مالی' },
  { id: 'fin_year_end', label: 'پایان سال و تسهیم' },
  { id: 'fin_settings', label: 'دوره‌ها و تنظیمات' }
];

export const FinancialAccountingModuleView: React.FC<FinancialAccountingModuleViewProps> = ({
  activeSubView,
  selectedCompany,
  erpState,
  persistErpState,
  currentUser,
  showToast,
  cutoffDateInput,
  setCutoffDateInput,
  importingTrialBalance,
  handleImportSayanTrialBalance,
  handleToggleCutoverStage,
  openSubViewTab,
  canAccessSubView
}) => {
  const [editingVoucherId, setEditingVoucherId] = useState<string | null>(null);
  const [fontScale, setFontScale] = useState<number>(() => {
    const saved = Number(localStorage.getItem('app_font_scale') || '100');
    return Number.isFinite(saved) && saved >= 85 && saved <= 135 ? saved : 100;
  });

  useEffect(() => {
    const onScaleChanged = (e: Event) => {
      const detail = Number((e as CustomEvent).detail);
      if (Number.isFinite(detail) && detail >= 85 && detail <= 135) {
        setFontScale(detail);
      }
    };
    window.addEventListener('APP_FONT_SCALE_CHANGED', onScaleChanged);
    return () => window.removeEventListener('APP_FONT_SCALE_CHANGED', onScaleChanged);
  }, []);

  const changeGlobalFontScale = (nextScale: number) => {
    const clamped = Math.max(85, Math.min(135, Math.round(nextScale)));
    setFontScale(clamped);
    const fn = (window as any).__applyAppFontScale;
    if (typeof fn === 'function') {
      fn(clamped, true);
    } else {
      localStorage.setItem('app_font_scale', String(clamped));
      document.documentElement.style.setProperty('--app-font-scale', String(Number((clamped / 100).toFixed(2))));
      document.documentElement.setAttribute('data-font-scale', String(clamped));
      document.documentElement.setAttribute('data-user-font-scale', 'true');
      window.dispatchEvent(new CustomEvent('APP_FONT_SCALE_CHANGED', { detail: clamped }));
    }
  };

  const visibleFinanceTabs = canAccessSubView
    ? FINANCE_QUICK_TABS.filter(tab => canAccessSubView(tab.id))
    : FINANCE_QUICK_TABS;

  const handleStartEditVoucher = (voucherId: string) => {
    setEditingVoucherId(voucherId);
    if (openSubViewTab) {
      openSubViewTab('fin_voucher_new');
    }
  };

  const isCodingView =
    activeSubView === 'fin_chart' ||
    activeSubView === 'fin_tafsili' ||
    activeSubView === 'fin_layers';

  const isVoucherView =
    activeSubView === 'fin_voucher_new' ||
    activeSubView === 'fin_voucher_list' ||
    activeSubView === 'fin_supporting_docs';

  const isReportsView =
    activeSubView === 'fin_ledger_review' ||
    activeSubView === 'fin_trial_balance' ||
    activeSubView === 'fin_financial_statements' ||
    activeSubView === 'fin_year_end' ||
    activeSubView === 'fin_settings';

  return (
    <div className="flex-1 min-h-0 h-full block overflow-y-auto overflow-x-hidden overscroll-y-contain touch-pan-y p-3 sm:p-5 pb-24 lg:pb-10 space-y-4 custom-scrollbar">
      {/* Top Bar: Eye-Comfort Finance Navigation Tabs + Instant Global Font Size Control */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-white/90 dark:bg-slate-900/90 p-2.5 rounded-2xl border border-slate-200/80 dark:border-slate-700/80 shadow-xs">
        {openSubViewTab && visibleFinanceTabs.length > 0 && (
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 custom-scrollbar flex-1 min-w-0">
            {visibleFinanceTabs.map(tab => {
              const active = activeSubView === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => openSubViewTab(tab.id)}
                  className={`min-h-[38px] px-3.5 py-1.5 rounded-xl text-xs sm:text-[13px] font-black whitespace-nowrap transition-all cursor-pointer shrink-0 ${
                    active
                      ? 'bg-emerald-600 text-white shadow-sm ring-2 ring-emerald-500/30'
                      : 'bg-slate-100/90 dark:bg-slate-800/90 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 hover:border-emerald-400'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        )}

        {/* Instant Font & Number Size Bar (Desktop, Mobile Web & Android) */}
        <div className="flex items-center gap-1.5 bg-emerald-500/10 dark:bg-emerald-500/15 border border-emerald-500/30 px-2.5 py-1 rounded-xl shrink-0">
          <span className="text-[11px] font-black text-emerald-900 dark:text-emerald-200 whitespace-nowrap">
            اندازه فونت و اعداد:
          </span>
          <button
            type="button"
            onClick={() => changeGlobalFontScale(fontScale - 5)}
            className="px-2 py-1 rounded-lg bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-white text-xs font-black hover:bg-slate-100 cursor-pointer"
            title="کوچک‌تر کردن اندازه نوشته‌ها و اعداد کل برنامه"
          >
            A-
          </button>
          <button
            type="button"
            onClick={() => changeGlobalFontScale(fontScale === 100 ? 110 : 100)}
            className="px-2 py-1 rounded-lg bg-emerald-600 text-white text-xs font-mono font-black cursor-pointer"
            title="کلیک جهت تغییر سریع بین ۱۰۰٪ و ۱۱۰٪ (خوانایی راحت)"
          >
            {fontScale}%
          </button>
          <button
            type="button"
            onClick={() => changeGlobalFontScale(fontScale + 5)}
            className="px-2 py-1 rounded-lg bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-white text-xs font-black hover:bg-slate-100 cursor-pointer"
            title="بزرگ‌تر کردن اندازه نوشته‌ها و اعداد کل برنامه"
          >
            A+
          </button>
        </div>
      </div>

      {isCodingView && (
        <ChartOfAccountsTreeView
          activeSubView={activeSubView}
          selectedCompany={selectedCompany}
          erpState={erpState}
          persistErpState={persistErpState}
          showToast={showToast}
        />
      )}

      {isVoucherView && (
        <VoucherEditorAndArchiveView
          activeSubView={activeSubView}
          selectedCompany={selectedCompany}
          erpState={erpState}
          persistErpState={persistErpState}
          currentUser={currentUser}
          showToast={showToast}
          editingVoucherId={editingVoucherId}
          onStartEditVoucher={handleStartEditVoucher}
          onClearEditingVoucher={() => setEditingVoucherId(null)}
          openSubViewTab={openSubViewTab}
        />
      )}

      {isReportsView && (
        <FinancialReportsAndYearEndView
          activeSubView={activeSubView}
          selectedCompany={selectedCompany}
          erpState={erpState}
          persistErpState={persistErpState}
          currentUser={currentUser}
          showToast={showToast}
          cutoffDateInput={cutoffDateInput}
          setCutoffDateInput={setCutoffDateInput}
          importingTrialBalance={importingTrialBalance}
          handleImportSayanTrialBalance={handleImportSayanTrialBalance}
          handleToggleCutoverStage={handleToggleCutoverStage}
        />
      )}
    </div>
  );
};

