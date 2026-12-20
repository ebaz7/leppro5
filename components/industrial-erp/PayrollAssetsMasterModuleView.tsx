import React, { useState, useMemo, useDeferredValue, useEffect } from 'react';
import { Sliders, Database, ArrowLeftRight, Layers, Search, ChevronRight, ChevronLeft } from 'lucide-react';
import { User } from '../../types';
import {
  ErpCompanySummary,
  ErpSubViewId,
  IndustrialErpState,
  ErpEmployee,
  ErpPayrollSlip,
  ErpVoucher,
  ErpCutoverConfig,
  getTodayJalali
} from './types';

import { MasterPersonsView, MasterBanksView } from './MasterDataPersonsBanksView';
import { SayanFullMirrorPanel } from './SayanFullMirrorPanel';
import { SayanCutoverCommandCenter } from './SayanCutoverCommandCenter';
import { SayanStagedMigrationCenter } from './SayanStagedMigrationCenter';
import { ErpOpenDocumentRequest } from './ErpDocumentInspectorWindow';

interface PayrollAssetsMasterModuleViewProps {
  activeSubView: ErpSubViewId;
  selectedCompany: ErpCompanySummary;
  companies: ErpCompanySummary[];
  setSelectedCompany: React.Dispatch<React.SetStateAction<ErpCompanySummary | null>>;
  erpState: IndustrialErpState;
  persistErpState: (nextState: IndustrialErpState, toastText?: string) => Promise<void>;
  currentUser: User;
  cutoffDateInput: string;
  setCutoffDateInput: React.Dispatch<React.SetStateAction<string>>;
  importingTrialBalance: boolean;
  handleImportSayanTrialBalance: () => Promise<void>;
  handleToggleCutoverStage: (stageKey: keyof ErpCutoverConfig) => Promise<void>;
  openSubViewTab?: (viewId: ErpSubViewId) => void;
  onOpenDocumentWindow?: (req: ErpOpenDocumentRequest) => void;
  onForceReloadFromServer?: () => Promise<void> | void;
  onApplyAuthoritativeSyncState?: (nextState: IndustrialErpState) => void;
  onRawEmptyResetCompany?: () => Promise<void>;
  showToast?: (type: 'success' | 'error' | 'info', text: string) => void;
}

export const PayrollAssetsMasterModuleView: React.FC<PayrollAssetsMasterModuleViewProps> = ({
  activeSubView,
  selectedCompany,
  companies,
  setSelectedCompany,
  erpState,
  persistErpState,
  currentUser,
  cutoffDateInput,
  setCutoffDateInput,
  importingTrialBalance,
  handleImportSayanTrialBalance,
  handleToggleCutoverStage,
  openSubViewTab,
  onOpenDocumentWindow,
  onForceReloadFromServer,
  onApplyAuthoritativeSyncState,
  onRawEmptyResetCompany,
  showToast
}) => {
  const [sayanHubTab, setSayanHubTab] = useState<'staged' | 'mirror' | 'dual_write'>('staged');
  const [newEmployeeForm, setNewEmployeeForm] = useState({
    personnelCode: 'PRS-1005',
    fullName: '',
    nationalId: '',
    department: 'تولید و تکسچرایزینگ',
    jobTitle: 'اپراتور خط تولید',
    baseSalaryRials: 115000000,
    housingAllowanceRials: 18000000,
    childAllowanceRials: 14000000,
    bankSheba: ''
  });

  const [payrollMonth, setPayrollMonth] = useState<string>('1405/08');
  const [empSearch, setEmpSearch] = useState<string>('');
  const [empPage, setEmpPage] = useState<number>(1);
  const [slipSearch, setSlipSearch] = useState<string>('');
  const [slipPage, setSlipPage] = useState<number>(1);
  const deferredEmpSearch = useDeferredValue(empSearch);
  const deferredSlipSearch = useDeferredValue(slipSearch);
  const PAY_PAGE_SIZE = 50;

  useEffect(() => {
    setEmpPage(1);
  }, [deferredEmpSearch]);

  useEffect(() => {
    setSlipPage(1);
  }, [deferredSlipSearch]);

  const filteredEmployees = useMemo(() => {
    if (activeSubView !== 'pay_employees') return [];
    const list = erpState.employees || [];
    const q = deferredEmpSearch.trim().toLowerCase();
    if (!q) return list;
    return list.filter(emp =>
      `${emp.personnelCode || ''} ${emp.fullName || ''} ${emp.department || ''} ${emp.jobTitle || ''}`
        .toLowerCase()
        .includes(q)
    );
  }, [activeSubView, erpState.employees, deferredEmpSearch]);

  const totalEmpPages = Math.max(1, Math.ceil(filteredEmployees.length / PAY_PAGE_SIZE));
  const safeEmpPage = Math.min(empPage, totalEmpPages);
  const pagedEmployees = useMemo(() => {
    const start = (safeEmpPage - 1) * PAY_PAGE_SIZE;
    return filteredEmployees.slice(start, start + PAY_PAGE_SIZE);
  }, [filteredEmployees, safeEmpPage]);

  const filteredPayrollSlips = useMemo(() => {
    if (activeSubView !== 'pay_slips') return [];
    const list = erpState.payrollSlips || [];
    const q = deferredSlipSearch.trim().toLowerCase();
    if (!q) return list;
    return list.filter(sl =>
      `${sl.yearMonth || ''} ${sl.employeeName || ''} ${sl.personnelCode || ''} ${sl.voucherNo || ''}`
        .toLowerCase()
        .includes(q)
    );
  }, [activeSubView, erpState.payrollSlips, deferredSlipSearch]);

  const totalSlipPages = Math.max(1, Math.ceil(filteredPayrollSlips.length / PAY_PAGE_SIZE));
  const safeSlipPage = Math.min(slipPage, totalSlipPages);
  const pagedPayrollSlips = useMemo(() => {
    const start = (safeSlipPage - 1) * PAY_PAGE_SIZE;
    return filteredPayrollSlips.slice(start, start + PAY_PAGE_SIZE);
  }, [filteredPayrollSlips, safeSlipPage]);

  if (activeSubView === 'mst_persons') {
    return (
      <div className="flex-1 min-h-0 h-full overflow-hidden flex flex-col">
        <MasterPersonsView
          selectedCompany={selectedCompany}
          erpState={erpState}
          persistErpState={persistErpState}
          currentUser={currentUser}
          openSubViewTab={openSubViewTab}
        />
      </div>
    );
  }

  if (activeSubView === 'mst_banks') {
    return (
      <div className="flex-1 min-h-0 h-full overflow-hidden flex flex-col">
        <MasterBanksView
          selectedCompany={selectedCompany}
          erpState={erpState}
          persistErpState={persistErpState}
          currentUser={currentUser}
          openSubViewTab={openSubViewTab}
        />
      </div>
    );
  }

  return (
    <div className={`flex-1 min-h-0 h-full block overflow-y-auto overflow-x-hidden overscroll-y-contain touch-pan-y pb-24 lg:pb-10 custom-scrollbar ${activeSubView === 'mst_sayan_cutover' ? 'p-0 sm:p-3 md:p-4 space-y-3 sm:space-y-4' : 'p-2.5 sm:p-3 md:p-4 space-y-4'}`}>
      {/* 1. PAYROLL & HR (pay_employees & pay_slips) */}
      {(activeSubView === 'pay_employees' || activeSubView === 'pay_slips') && (
        <div className="space-y-5">
          {activeSubView === 'pay_employees' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              <div className="lg:col-span-5 bg-white dark:bg-slate-900 rounded-2xl border p-5 space-y-3">
                <h3 className="font-black text-sm">تشکیل پرونده پرسنلی و حکم کارگزینی</h3>
                <div className="grid grid-cols-2 gap-3 text-xs">
                  <input
                    type="text"
                    value={newEmployeeForm.personnelCode}
                    onChange={e => setNewEmployeeForm({ ...newEmployeeForm, personnelCode: e.target.value })}
                    placeholder="کد پرسنلی"
                    className="px-3 py-2 rounded-xl border bg-slate-50 font-mono"
                  />
                  <input
                    type="text"
                    value={newEmployeeForm.fullName}
                    onChange={e => setNewEmployeeForm({ ...newEmployeeForm, fullName: e.target.value })}
                    placeholder="نام و نام خانوادگی"
                    className="px-3 py-2 rounded-xl border bg-slate-50 font-bold"
                  />
                  <input
                    type="text"
                    value={newEmployeeForm.department}
                    onChange={e => setNewEmployeeForm({ ...newEmployeeForm, department: e.target.value })}
                    placeholder="مرکز هزینه / واحد"
                    className="px-3 py-2 rounded-xl border bg-slate-50"
                  />
                  <input
                    type="number"
                    value={newEmployeeForm.baseSalaryRials}
                    onChange={e => setNewEmployeeForm({ ...newEmployeeForm, baseSalaryRials: parseFloat(e.target.value) || 0 })}
                    placeholder="حقوق پایه (ریال)"
                    className="px-3 py-2 rounded-xl border bg-slate-50 font-mono"
                  />
                </div>
                <button
                  onClick={async () => {
                    if (!newEmployeeForm.fullName) return;
                    const emp: ErpEmployee = { id: `emp_${Date.now()}`, ...newEmployeeForm };
                    await persistErpState(
                      { ...erpState, employees: [...(erpState.employees || []), emp] },
                      `پرونده پرسنلی «${emp.fullName}» ثبت شد.`
                    );
                  }}
                  className="w-full py-2.5 rounded-xl bg-purple-600 text-white font-black text-xs cursor-pointer"
                >
                  ثبت پرونده پرسنل
                </button>
              </div>
              <div className="lg:col-span-7 bg-white dark:bg-slate-900 rounded-2xl border p-4 sm:p-5 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <h3 className="font-black text-sm">
                    لیست پرسنل و مراکز هزینه ({filteredEmployees.length.toLocaleString('fa-IR')})
                  </h3>
                  <div className="relative w-full sm:w-56">
                    <Search size={13} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input
                      type="text"
                      value={empSearch}
                      onChange={e => setEmpSearch(e.target.value)}
                      placeholder="جستجو کد یا نام پرسنل..."
                      className="w-full pr-8 pl-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-bold"
                    />
                  </div>
                </div>
                <div className="overflow-x-auto -mx-2 px-2">
                  <table className="w-full min-w-[520px] text-right text-xs">
                    <thead>
                      <tr className="border-b text-slate-500">
                        <th className="py-2 px-2">کد</th>
                        <th className="py-2 px-2">نام و نام خانوادگی</th>
                        <th className="py-2 px-2">مرکز هزینه</th>
                        <th className="py-2 px-2">حقوق پایه (ریال)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {pagedEmployees.map(emp => (
                        <tr key={emp.id}>
                          <td className="py-2 px-2 font-mono font-bold">{emp.personnelCode}</td>
                          <td className="py-2 px-2 font-bold">{emp.fullName}</td>
                          <td className="py-2 px-2">{emp.department}</td>
                          <td className="py-2 px-2 font-mono font-bold">{Number(emp.baseSalaryRials || 0).toLocaleString()}</td>
                        </tr>
                      ))}
                      {pagedEmployees.length === 0 && (
                        <tr>
                          <td colSpan={4} className="py-6 text-center text-slate-400 font-bold">
                            پرسنلی یافت نشد.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
                {totalEmpPages > 1 && (
                  <div className="flex items-center justify-between pt-2 border-t border-slate-100 dark:border-slate-800 text-xs">
                    <span className="text-slate-500 tabular-nums">
                      صفحه {safeEmpPage.toLocaleString('fa-IR')} از {totalEmpPages.toLocaleString('fa-IR')}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={safeEmpPage <= 1}
                        onClick={() => setEmpPage(p => Math.max(1, p - 1))}
                        className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 font-bold flex items-center gap-1 disabled:opacity-40 cursor-pointer"
                      >
                        <ChevronRight size={14} />
                        <span>قبلی</span>
                      </button>
                      <button
                        type="button"
                        disabled={safeEmpPage >= totalEmpPages}
                        onClick={() => setEmpPage(p => Math.min(totalEmpPages, p + 1))}
                        className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 font-bold flex items-center gap-1 disabled:opacity-40 cursor-pointer"
                      >
                        <span>بعدی</span>
                        <ChevronLeft size={14} />
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {activeSubView === 'pay_slips' && (
            <div className="bg-white dark:bg-slate-900 rounded-2xl border p-4 sm:p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <h3 className="font-black text-sm">محاسبه لیست حقوق و دستمزد ماهانه، بیمه تامین اجتماعی (۷٪ و ۲۳٪) و صدور سند حقوق</h3>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={payrollMonth}
                    onChange={e => setPayrollMonth(e.target.value)}
                    className="w-28 px-3 py-1.5 rounded-xl border font-mono text-xs text-center font-bold"
                  />
                  <button
                    onClick={async () => {
                      const voucherNo = erpState.nextVoucherNo || 1002;
                      const slips: ErpPayrollSlip[] = (erpState.employees || []).map(emp => {
                        const gross = emp.baseSalaryRials + emp.housingAllowanceRials + emp.childAllowanceRials;
                        const insEmp = Math.round(gross * 0.07);
                        const insEr = Math.round(gross * 0.23);
                        const tax = Math.round(gross * 0.03);
                        return {
                          id: `slp_${emp.id}_${Date.now()}`,
                          yearMonth: payrollMonth,
                          employeeId: emp.id,
                          employeeName: emp.fullName,
                          personnelCode: emp.personnelCode,
                          workedDays: 30,
                          overtimeHours: 15,
                          grossPayRials: gross,
                          insuranceEmployeeRials: insEmp,
                          insuranceEmployerRials: insEr,
                          taxRials: tax,
                          netPayableRials: gross - insEmp - tax,
                          voucherNo
                        };
                      });
                      const totalGross = slips.reduce((s, x) => s + x.grossPayRials, 0);
                      const totalNet = slips.reduce((s, x) => s + x.netPayableRials, 0);
                      const totalInsTax = totalGross - totalNet;
                      const vch: ErpVoucher = {
                        id: `vch_${Date.now()}`,
                        voucherNo,
                        dateJalali: getTodayJalali(),
                        type: 'PAYROLL',
                        status: 'FINALIZED',
                        description: `سند حقوق و دستمزد ماه ${payrollMonth} پرسنل کارخانه و دفتر`,
                        createdBy: currentUser.fullName,
                        createdAt: Date.now(),
                        lines: [
                          {
                            id: `vl_${Date.now()}_1`,
                            accountCode: '5102',
                            accountTitle: 'دستمزد مستقیم و حقوق کارخانه',
                            tafziliName: `لیست حقوق ${payrollMonth}`,
                            debit: totalGross,
                            credit: 0,
                            description: `ناخالص حقوق و مزایا ماه ${payrollMonth}`
                          },
                          {
                            id: `vl_${Date.now()}_2`,
                            accountCode: '210201',
                            accountTitle: 'حقوق و دستمزد پرداختنی (خالص پرسنل)',
                            tafziliName: 'پرسنل شرکت',
                            debit: 0,
                            credit: totalNet,
                            description: `خالص پرداختنی حقوق ${payrollMonth}`
                          },
                          {
                            id: `vl_${Date.now()}_3`,
                            accountCode: '210202',
                            accountTitle: 'سازمان تامین اجتماعی و مالیات حقوق',
                            tafziliName: 'بیمه و دارایی',
                            debit: 0,
                            credit: totalInsTax,
                            description: `کسور بیمه و مالیات حقوق ${payrollMonth}`
                          }
                        ]
                      };
                      await persistErpState(
                        {
                          ...erpState,
                          payrollSlips: [...slips, ...(erpState.payrollSlips || [])],
                          vouchers: [vch, ...erpState.vouchers],
                          nextVoucherNo: voucherNo + 1
                        },
                        `فیش‌های حقوقی ماه ${payrollMonth} و سند حسابداری حقوق (#${voucherNo}) صادر شد.`
                      );
                    }}
                    className="px-4 py-2 rounded-xl bg-purple-600 text-white font-black text-xs cursor-pointer"
                  >
                    محاسبه فیش‌های حقوقی و صدور اتوماتیک سند حقوق
                  </button>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="relative w-full sm:w-64">
                  <Search size={13} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={slipSearch}
                    onChange={e => setSlipSearch(e.target.value)}
                    placeholder="جستجوی ماه، نام پرسنل یا کد..."
                    className="w-full pr-8 pl-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-bold"
                  />
                </div>
                <span className="text-[11px] font-bold text-slate-500 tabular-nums">
                  {filteredPayrollSlips.length.toLocaleString('fa-IR')} فیش حقوقی · صفحه {safeSlipPage.toLocaleString('fa-IR')} از {totalSlipPages.toLocaleString('fa-IR')}
                </span>
              </div>

              <div className="overflow-x-auto -mx-2 px-2">
                <table className="w-full min-w-[600px] text-right text-xs">
                  <thead>
                    <tr className="border-b text-slate-500">
                      <th className="py-2 px-2">ماه</th>
                      <th className="py-2 px-2">نام پرسنل</th>
                      <th className="py-2 px-2">ناخالص حقوق</th>
                      <th className="py-2 px-2">بیمه سهم کارگر (۷٪)</th>
                      <th className="py-2 px-2">مالیات</th>
                      <th className="py-2 px-2">خالص پرداختنی (ریال)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {pagedPayrollSlips.map(sl => (
                      <tr
                        key={sl.id}
                        onClick={() =>
                          onOpenDocumentWindow?.({
                            docType: 'payroll_slip',
                            docId: sl.id,
                            title: `فیش حقوقی ${sl.employeeName || ''}`,
                            docNumber: sl.yearMonth
                          })
                        }
                        title="کلیک برای باز کردن و ویرایش فیش حقوقی در پنجره مستقل"
                        className="h-[42px] hover:bg-indigo-50/50 dark:hover:bg-slate-800/60 cursor-pointer transition-colors"
                      >
                        <td className="py-2 px-2 font-mono tabular-nums">{sl.yearMonth}</td>
                        <td className="py-2 px-2 font-bold">{sl.employeeName}</td>
                        <td className="py-2 px-2 font-mono tabular-nums">{Number(sl.grossPayRials || 0).toLocaleString('fa-IR')}</td>
                        <td className="py-2 px-2 font-mono tabular-nums text-amber-600">{Number(sl.insuranceEmployeeRials || 0).toLocaleString('fa-IR')}</td>
                        <td className="py-2 px-2 font-mono tabular-nums text-rose-600">{Number(sl.taxRials || 0).toLocaleString('fa-IR')}</td>
                        <td className="py-2 px-2 font-mono tabular-nums font-black text-emerald-600">{Number(sl.netPayableRials || 0).toLocaleString('fa-IR')}</td>
                      </tr>
                    ))}
                    {pagedPayrollSlips.length === 0 && (
                      <tr>
                        <td colSpan={6} className="py-8 text-center text-slate-400 font-bold">
                          فیش حقوقی یافت نشد.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
              {totalSlipPages > 1 && (
                <div className="flex items-center justify-between pt-2 border-t border-slate-100 dark:border-slate-800 text-xs">
                  <span className="text-slate-500 tabular-nums">
                    صفحه {safeSlipPage.toLocaleString('fa-IR')} از {totalSlipPages.toLocaleString('fa-IR')}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={safeSlipPage <= 1}
                      onClick={() => setSlipPage(p => Math.max(1, p - 1))}
                      className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 font-bold flex items-center gap-1 disabled:opacity-40 cursor-pointer"
                    >
                      <ChevronRight size={14} />
                      <span>قبلی</span>
                    </button>
                    <button
                      type="button"
                      disabled={safeSlipPage >= totalSlipPages}
                      onClick={() => setSlipPage(p => Math.min(totalSlipPages, p + 1))}
                      className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 font-bold flex items-center gap-1 disabled:opacity-40 cursor-pointer"
                    >
                      <span>بعدی</span>
                      <ChevronLeft size={14} />
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* 2. FIXED ASSETS & DEPRECIATION (ast_management) */}
      {activeSubView === 'ast_management' && (
        <div className="bg-white dark:bg-slate-900 rounded-2xl border p-4 sm:p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <h3 className="font-black text-sm">پلاک‌گذاری دارایی‌های ثابت، ماشین‌آلات ریسندگی و محاسبه استهلاک</h3>
            <button
              onClick={async () => {
                const voucherNo = erpState.nextVoucherNo || 1002;
                const totalDep = (erpState.fixedAssets || []).reduce(
                  (s, a) => s + Math.round((a.costRials * (a.annualRatePercent / 100)) / 12),
                  0
                );
                const vch: ErpVoucher = {
                  id: `vch_${Date.now()}`,
                  voucherNo,
                  dateJalali: getTodayJalali(),
                  type: 'GENERAL',
                  status: 'FINALIZED',
                  description: 'سند هزینه استهلاک ماهانه دارایی‌های ثابت و ماشین‌آلات تولید',
                  createdBy: currentUser.fullName,
                  createdAt: Date.now(),
                  lines: [
                    {
                      id: `vl_${Date.now()}_1`,
                      accountCode: '5103',
                      accountTitle: 'سربار ساخت - هزینه استهلاک ماشین‌آلات',
                      tafziliName: 'سالن تولید',
                      debit: totalDep,
                      credit: 0,
                      description: 'ثبت هزینه استهلاک دوره'
                    },
                    {
                      id: `vl_${Date.now()}_2`,
                      accountCode: '1202',
                      accountTitle: 'استهلاک انباشته دارایی‌های ثابت',
                      tafziliName: 'ماشین‌آلات تولید',
                      debit: 0,
                      credit: totalDep,
                      description: 'ثبت استهلاک انباشته دوره'
                    }
                  ]
                };
                await persistErpState(
                  { ...erpState, vouchers: [vch, ...erpState.vouchers], nextVoucherNo: voucherNo + 1 },
                  `سند استهلاک دارایی‌های ثابت (#${voucherNo}) صادر گردید.`
                );
              }}
              className="px-4 py-2 rounded-xl bg-rose-600 text-white font-black text-xs cursor-pointer"
            >
              محاسبه استهلاک دوره و صدور سند هزینه استهلاک
            </button>
          </div>
          <div className="overflow-x-auto -mx-2 px-2">
            <table className="w-full min-w-[640px] text-right text-xs">
              <thead>
                <tr className="border-b text-slate-500">
                  <th className="py-2 px-2">پلاک اموال</th>
                  <th className="py-2 px-2">شرح دارایی / ماشین</th>
                  <th className="py-2 px-2">مستقر در</th>
                  <th className="py-2 px-2">بهای تمام‌شده (ریال)</th>
                  <th className="py-2 px-2">نرخ استهلاک</th>
                  <th className="py-2 px-2">ارزش دفتری (ریال)</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {(erpState.fixedAssets || []).map(ast => (
                  <tr key={ast.id}>
                    <td className="py-2 px-2 font-mono font-bold text-indigo-600">{ast.assetCode}</td>
                    <td className="py-2 px-2 font-bold">{ast.title}</td>
                    <td className="py-2 px-2">{ast.location}</td>
                    <td className="py-2 px-2 font-mono">{Number(ast.costRials || 0).toLocaleString()}</td>
                    <td className="py-2 px-2 font-mono">{Number(ast.annualRatePercent || 0)}% ({ast.depreciationMethod})</td>
                    <td className="py-2 px-2 font-mono font-black text-emerald-600">{Number(ast.bookValueRials || 0).toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 3. MASTER COMPANIES & SAYAN CUTOVER (mst_companies & mst_sayan_cutover) */}
      {activeSubView === 'mst_sayan_cutover' && (
        <div className="space-y-3 sm:space-y-4">
          {/* Clean Cross-Platform 3-Tab Hub Switcher */}
          <div className="bg-white dark:bg-slate-900 sm:rounded-xl border-y sm:border border-slate-200 dark:border-slate-800 p-2 grid grid-cols-1 md:grid-cols-3 gap-2">
            <button
              type="button"
              onClick={() => setSayanHubTab('staged')}
              className={`min-h-[44px] px-3.5 py-2.5 rounded-lg text-xs font-black flex items-center justify-center gap-2 cursor-pointer transition-colors ${
                sayanHubTab === 'staged'
                  ? 'bg-teal-600 text-white'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-700'
              }`}
            >
              <Layers size={15} className="shrink-0" />
              <span>کانورت مرحله‌ای و تاییدی (۶ بخش مستقل)</span>
            </button>
            <button
              type="button"
              onClick={() => setSayanHubTab('mirror')}
              className={`min-h-[44px] px-3.5 py-2.5 rounded-lg text-xs font-black flex items-center justify-center gap-2 cursor-pointer transition-colors ${
                sayanHubTab === 'mirror'
                  ? 'bg-emerald-600 text-white'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-700'
              }`}
            >
              <Database size={15} className="shrink-0" />
              <span>کانورت یکجا و بکاپ رسمی SQL (.BAK / .MDF)</span>
            </button>
            <button
              type="button"
              onClick={() => setSayanHubTab('dual_write')}
              className={`min-h-[44px] px-3.5 py-2.5 rounded-lg text-xs font-black flex items-center justify-center gap-2 cursor-pointer transition-colors ${
                sayanHubTab === 'dual_write'
                  ? 'bg-indigo-600 text-white'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-700'
              }`}
            >
              <ArrowLeftRight size={15} className="shrink-0" />
              <span>سوییچ همزمان، صف ارسال به سایان و مغایرت‌گیری</span>
            </button>
          </div>

          {sayanHubTab === 'staged' ? (
            <SayanStagedMigrationCenter
              selectedCompany={selectedCompany}
              erpState={erpState}
              currentUser={currentUser}
              onApplyAuthoritativeState={onApplyAuthoritativeSyncState}
              onForceReloadFromServer={onForceReloadFromServer}
              onRawEmptyResetCompany={onRawEmptyResetCompany}
              openSubViewTab={openSubViewTab}
              showToast={showToast}
            />
          ) : sayanHubTab === 'dual_write' ? (
            <SayanCutoverCommandCenter
              selectedCompany={selectedCompany}
              erpState={erpState}
              currentUser={currentUser}
              openSubViewTab={openSubViewTab}
            />
          ) : (
            <>
              <SayanFullMirrorPanel
                selectedCompany={selectedCompany}
                companies={companies}
                currentUser={currentUser}
                erpState={erpState}
                onMirrorDataUpdated={onForceReloadFromServer}
                openSubViewTab={openSubViewTab}
              />
              <div className="bg-white dark:bg-slate-900 sm:rounded-xl border-y sm:border border-slate-200 dark:border-slate-800 p-3 sm:p-4 md:p-5 space-y-4">
            <h3 className="font-black text-xs sm:text-sm text-slate-900 dark:text-white flex items-center gap-2">
              <Sliders size={16} className="text-indigo-600 dark:text-indigo-400 shrink-0" />
              <span>پنل فعال‌سازی مرحله‌به‌مرحله جایگزینی سایان و انتقال تراز افتتاحیه «{selectedCompany.name}»</span>
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 sm:gap-3">
              <div
                onClick={() => handleToggleCutoverStage('stage1FactoryWarehouseActive')}
                className={`p-3.5 rounded-xl border cursor-pointer transition-colors ${
                  erpState.cutoverConfig?.stage1FactoryWarehouseActive !== false
                    ? 'border-emerald-400 dark:border-emerald-700 bg-emerald-50/60 dark:bg-emerald-950/30'
                    : 'border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/40'
                }`}
              >
                <div className="font-black text-xs text-emerald-800 dark:text-emerald-300">مرحله ۱: انبار کارخانه، باسکول و بارکدها</div>
                <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-1 leading-relaxed">
                  توزین باسکول، اسکن بارکدهای سایان و دلکام، و صدور خروج کارخانه بدون فی.
                </p>
              </div>
              <div
                onClick={() => handleToggleCutoverStage('stage2TehranPricingInvoiceActive')}
                className={`p-3.5 rounded-xl border cursor-pointer transition-colors ${
                  erpState.cutoverConfig?.stage2TehranPricingInvoiceActive !== false
                    ? 'border-indigo-400 dark:border-indigo-700 bg-indigo-50/60 dark:bg-indigo-950/30'
                    : 'border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/40'
                }`}
              >
                <div className="font-black text-xs text-indigo-800 dark:text-indigo-300">مرحله ۲: قیمت‌گذاری دفتر تهران و فاکتور نهایی</div>
                <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-1 leading-relaxed">
                  تبدیل حواله خروج بدون فی کارخانه به فاکتور نهایی و سند فروش در دفتر تهران.
                </p>
              </div>
              <div
                onClick={() => handleToggleCutoverStage('stage3PaymentOrdersAutoVoucherActive')}
                className={`p-3.5 rounded-xl border cursor-pointer transition-colors ${
                  erpState.cutoverConfig?.stage3PaymentOrdersAutoVoucherActive
                    ? 'border-amber-400 dark:border-amber-700 bg-amber-50/60 dark:bg-amber-950/30'
                    : 'border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/40'
                }`}
              >
                <div className="font-black text-xs text-amber-800 dark:text-amber-300">
                  مرحله ۳: اتصال خودکار دستور پرداخت و رسید به بانک‌ها
                </div>
                <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-1 leading-relaxed">
                  تایید نهایی دستور پرداخت یا رسید چک به‌صورت خودکار سند حسابداری صادر می‌کند.
                </p>
              </div>
            </div>

            <div className="bg-slate-50 dark:bg-slate-800/60 rounded-xl p-3.5 border border-slate-200 dark:border-slate-700 flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div className="space-y-0.5">
                <div className="font-black text-xs text-slate-900 dark:text-white">
                  انتقال تراز مانده حساب‌ها و اشخاص از سایان تا تاریخ مشخص به «{selectedCompany.name}»
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  تراز آزمایشی سایان تا تاریخ انتخابی خوانده شده و به عنوان سند افتتاحیه ثبت می‌شود.
                </p>
              </div>
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 w-full md:w-auto shrink-0">
                <input
                  type="text"
                  value={cutoffDateInput}
                  onChange={e => setCutoffDateInput(e.target.value)}
                  placeholder="1405/08/20"
                  className="w-full sm:w-32 min-h-[42px] px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white font-mono font-bold text-xs text-center"
                />
                <button
                  onClick={handleImportSayanTrialBalance}
                  disabled={importingTrialBalance}
                  className="min-h-[42px] px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white font-black text-xs cursor-pointer text-center transition-colors"
                >
                  دریافت تراز سایان و سند افتتاحیه
                </button>
              </div>
            </div>
          </div>
            </>
          )}
        </div>
      )}

      {activeSubView === 'mst_companies' && (
        <div className="bg-white dark:bg-slate-900 rounded-2xl border p-4 sm:p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <h3 className="font-black text-sm">مدیریت شرکت‌های مستقل در سامانه حسابداری و ERP</h3>
            <button
              onClick={() => setSelectedCompany(null)}
              className="px-4 py-2 rounded-xl bg-indigo-600 text-white font-black text-xs cursor-pointer self-start sm:self-auto"
            >
              بازگشت به درگاه انتخاب شرکت / افزودن شرکت جدید
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {companies.map(c => (
              <div key={c.id} className="p-4 rounded-xl border flex items-center justify-between">
                <div>
                  <div className="font-black text-sm">{c.name}</div>
                  <div className="text-xs text-slate-500 font-mono">
                    شناسه ملی: {c.nationalId} | سال مالی فعال: {c.activeFiscalYear}
                  </div>
                </div>
                <button
                  onClick={() => setSelectedCompany(c)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                    c.id === selectedCompany.id ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-700'
                  }`}
                >
                  {c.id === selectedCompany.id ? 'شرکت فعال فعلی' : 'ورود به این شرکت'}
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
