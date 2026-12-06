import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { 
  Send, Clock, Calendar, CheckCircle2, AlertCircle, RefreshCw, Plus, 
  Trash2, Edit3, Power, FileText, Download, Image, Sparkles, Layers,
  Check, X, ChevronDown, Play, MessageSquare, Bot, UserPlus, Users, Warehouse
} from 'lucide-react';
import toast from 'react-hot-toast';
import { apiCall } from '../../services/apiService';
import { getUsers } from '../../services/authService';
import { User } from '../../types';

export interface PersonalRecipient {
  id: string;
  name: string;
  userId?: string;
  telegramChatId?: string;
  baleChatId?: string;
  whatsappNumber?: string;
}

export interface ReportDeliveryJob {
  id: string;
  title: string;
  module: 'sales' | 'purchasing' | 'inventory' | 'accounting' | 'hr' | 'production';
  reportType: 'daily_sales' | 'sales_comparison' | 'production_comparison' | 'inventory_stock' | 'customer_balances' | 'cheque_alerts' | 'cheque_vault' | 'cheque_not_due' | 'cheque_overdue' | 'cheque_matured' | 'warehouse_overview' | 'production_overview' | 'daily_payment' | 'sayan_goods_turnover' | 'sales_executive' | 'custom';
  botPlatforms: ('telegram' | 'bale' | 'eitaa' | 'whatsapp')[];
  destinationGroup?: string;
  telegramGroup?: string;
  baleGroup?: string;
  whatsappGroup?: string;
  personalRecipients?: PersonalRecipient[];
  selectedWarehouses?: string[];
  onlyWithStock?: boolean;
  onlyNegative?: boolean;
  scheduleType: 'daily_custom' | 'daily_1900' | 'daily_comp_1900' | 'weekly' | 'monthly' | 'cron';
  comparisonPeriod?: 'yesterday_vs_last_year' | 'today_vs_last_year' | 'month_to_date_vs_last_year' | 'last_month_vs_last_year' | 'quarter_vs_last_year' | 'year_to_date_vs_last_year' | 'today_vs_yesterday';
  sendTime?: string; // HH:MM (e.g. 19:00, 09:00, 15:30)
  sendHour?: number;
  sendMinute?: number;
  cronExpression?: string;
  attachPdf: boolean;
  attachExcel: boolean;
  attachImage: boolean;
  includeAiAnalysis?: boolean;
  enabled: boolean;
  lastRunAt?: string;
  lastRunStatus?: 'success' | 'error';
  lastRunError?: string;
  lastSentCount?: number;
  lastTargetCount?: number;
  nextRunAt?: string;
  createdAt?: string;
}

const MODULE_OPTIONS = [
  { value: 'sales', label: 'فروش و بازاریابی (Sales)' },
  { value: 'production', label: 'تولید و کارخانه (Production)' },
  { value: 'purchasing', label: 'خرید و تدارکات (Purchasing)' },
  { value: 'inventory', label: 'انبار و انبارداری (Inventory)' },
  { value: 'accounting', label: 'حسابداری و خزانه‌داری (Accounting/Treasury)' },
  { value: 'hr', label: 'تردد و خروج نیروها (HR/Logistics)' },
];

const REPORT_TYPE_OPTIONS = [
  { value: 'daily_payment', label: '💳 گزارش روزانه پرداخت‌ها و دستورات پرداخت' },
  { value: 'daily_sales', label: 'گزارش فروش و برگشت از فروش (Sayan ERP)' },
  { value: 'sales_executive', label: '💼 گزارش خلاصه مدیریتی ارشد فروش (Sayan ERP)' },
  { value: 'sales_comparison', label: 'گزارش مقایسه‌ای فروش کارخانه (Sayan ERP)' },
  { value: 'production_comparison', label: '🏭 گزارش مقایسه‌ای آمار تولید کارخانه (Sayan ERP)' },
  { value: 'production_overview', label: '🏭 گزارش آمار کل تولید و ضایعات کارخانه (Sayan ERP)' },
  { value: 'sayan_goods_turnover', label: '📦 مرور گردش کالاهای فعال انبارها بدون انبار قطعات (Sayan ERP)' },
  { value: 'warehouse_overview', label: '📊 گزارش تراز وزنی و نمای کلی انبار (Sayan ERP)' },
  { value: 'cheque_vault', label: '🏛️ گزارش اسناد دریافتنی نزد صندوق خزانه‌داری (سال ۱۴۰۴ به بعد)' },
  { value: 'cheque_not_due', label: '⏳ گزارش اسناد دریافتنی سررسید نشده نزد صندوق (آتی)' },
  { value: 'cheque_overdue', label: '⚠️ گزارش اسناد معوق و سررسید گذشته نزد صندوق (پیگیری فوری)' },
  { value: 'cheque_matured', label: '🔔 گزارش اسناد سررسید شده امروز نزد صندوق (ارسال روزانه)' },
  { value: 'cheque_alerts', label: 'گزارش جامع سررسید چک‌ها و اسناد خزانه‌داری' },
  { value: 'customer_balances', label: 'گزارش تراز معین تفصیلی و مانده حساب مشتریان' },
  { value: 'inventory_stock', label: 'گزارش کاردکس و تراز گردش موجودی کالا' },
];

const COMPARISON_PERIOD_OPTIONS = [
  { value: 'yesterday_vs_last_year', label: '📅 دیروز با دیروز سال قبل (پیش‌فرض هوشمند روزانه)' },
  { value: 'today_vs_last_year', label: '📅 امروز با روز مشابه سال قبل' },
  { value: 'today_vs_yesterday', label: '⚡ امروز با دیروز (پایش ۲۴ ساعته)' },
  { value: 'month_to_date_vs_last_year', label: '📊 ماه جاری تا امروز با مدت مشابه سال قبل (ماه به ماه)' },
  { value: 'last_month_vs_last_year', label: '🗓️ کل ماه گذشته با ماه مشابه سال قبل' },
  { value: 'quarter_vs_last_year', label: '📈 فصل جاری با مدت مشابه فصل سال قبل' },
  { value: 'year_to_date_vs_last_year', label: '📆 از ابتدای سال جاری تا امروز با مدت مشابه سال قبل (سال به سال)' },
];

const SCHEDULE_OPTIONS = [
  { value: 'daily_custom', label: 'روزانه در ساعت مشخص دلخواه (ارسال دقیق به وقت تهران)' },
  { value: 'daily_1900', label: 'هر روز ساعت ۱۹:۰۰ (پیش‌فرض فروش)' },
  { value: 'daily_comp_1900', label: 'هر روز ساعت ۱۹:۰۰ (پایش مقایسه‌ای امروز با دیروز)' },
  { value: 'weekly', label: 'هفتگی (شنبه‌ها ساعت ۱۹:۰۰)' },
  { value: 'monthly', label: 'ماهانه (اول هر ماه شمسی ساعت ۱۹:۰۰)' },
  { value: 'cron', label: 'فرمول اختصاصی و پیشرفته کرون (Cron Expression)' },
];

export const ReportDeliveryManager: React.FC = () => {
  const [jobs, setJobs] = useState<ReportDeliveryJob[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [executingId, setExecutingId] = useState<string | null>(null);
  const [systemUsers, setSystemUsers] = useState<User[]>([]);
  const [turnoverWarehouses, setTurnoverWarehouses] = useState<{ code: string; name: string }[]>([
    { code: '11', name: 'انبار کارخانه' },
    { code: '12', name: 'انبار تولید' }
  ]);

  // Modal State
  const [isModalOpen, setIsModalOpen] = useState<boolean>(false);
  const [editingJob, setEditingJob] = useState<Partial<ReportDeliveryJob> | null>(null);
  const [newPersonName, setNewPersonName] = useState<string>('');
  const [newPersonTg, setNewPersonTg] = useState<string>('');
  const [newPersonBale, setNewPersonBale] = useState<string>('');
  const [newPersonWa, setNewPersonWa] = useState<string>('');

  useEffect(() => {
    fetchJobs();
    getUsers().then((list) => {
      if (Array.isArray(list)) setSystemUsers(list);
    }).catch(() => {});
    apiCall('/sayan/goods-turnover/warehouses').then((res: any) => {
      if (Array.isArray(res?.warehouses) && res.warehouses.length > 0) {
        setTurnoverWarehouses(res.warehouses);
      }
    }).catch(() => {});
  }, []);

  const fetchJobs = async () => {
    setIsLoading(true);
    try {
      const res = await apiCall('/report-delivery/jobs');
      if (Array.isArray(res)) {
        setJobs(res);
      }
    } catch (e: any) {
      console.error('Fetch Jobs Error:', e);
    } finally {
      setIsLoading(false);
    }
  };

  const handleOpenAddModal = () => {
    setEditingJob({
      title: '',
      module: 'sales',
      reportType: 'daily_sales',
      comparisonPeriod: 'yesterday_vs_last_year',
      botPlatforms: ['telegram', 'bale'],
      destinationGroup: '',
      telegramGroup: '',
      baleGroup: '',
      whatsappGroup: '',
      personalRecipients: [],
      selectedWarehouses: ['11', '12'],
      onlyWithStock: false,
      onlyNegative: false,
      scheduleType: 'daily_custom',
      sendTime: '19:00',
      sendHour: 19,
      sendMinute: 0,
      cronExpression: '0 19 * * *',
      attachPdf: true,
      attachExcel: true,
      attachImage: true,
      enabled: true
    });
    setNewPersonName('');
    setNewPersonTg('');
    setNewPersonBale('');
    setNewPersonWa('');
    setIsModalOpen(true);
  };

  const handleOpenEditModal = (job: ReportDeliveryJob) => {
    const timeVal = job.sendTime || (job.sendHour !== undefined ? `${String(job.sendHour).padStart(2, '0')}:${String(job.sendMinute || 0).padStart(2, '0')}` : '19:00');
    const hasPerPlatform = Boolean(job.telegramGroup?.trim() || job.baleGroup?.trim() || job.whatsappGroup?.trim());
    setEditingJob({
      ...job,
      comparisonPeriod: job.comparisonPeriod || 'yesterday_vs_last_year',
      sendTime: timeVal,
      telegramGroup: job.telegramGroup || (!hasPerPlatform && job.botPlatforms?.includes('telegram') ? job.destinationGroup || '' : ''),
      baleGroup: job.baleGroup || (!hasPerPlatform && job.botPlatforms?.includes('bale') ? job.destinationGroup || '' : ''),
      whatsappGroup: job.whatsappGroup || (!hasPerPlatform && job.botPlatforms?.includes('whatsapp') ? job.destinationGroup || '' : ''),
      personalRecipients: Array.isArray(job.personalRecipients) ? job.personalRecipients : [],
      selectedWarehouses: Array.isArray(job.selectedWarehouses) && job.selectedWarehouses.length > 0 ? job.selectedWarehouses : ['11', '12'],
    });
    setNewPersonName('');
    setNewPersonTg('');
    setNewPersonBale('');
    setNewPersonWa('');
    setIsModalOpen(true);
  };

  const handleAddSystemUserRecipient = (u: User) => {
    const tgId = String((u as any).telegramChatId || (u as any).telegramId || '').trim();
    const baleId = String((u as any).baleChatId || (u as any).baleId || '').trim();
    const waNum = String(u.phoneNumber || '').trim();
    if (!tgId && !baleId && !waNum) {
      toast.error(`برای کاربر «${u.fullName || u.username}» شناسه تلگرام، بله یا شماره تماسی ثبت نشده است.`);
      return;
    }
    setEditingJob((prev) => {
      if (!prev) return prev;
      const existing = Array.isArray(prev.personalRecipients) ? prev.personalRecipients : [];
      if (existing.some((p) => p.userId === u.id || (baleId && p.baleChatId === baleId) || (tgId && p.telegramChatId === tgId))) {
        toast('این شخص قبلاً به لیست دریافت‌کنندگان اضافه شده است.', { icon: 'ℹ️' });
        return prev;
      }
      return {
        ...prev,
        personalRecipients: [
          ...existing,
          {
            id: `usr_${u.id}_${Date.now()}`,
            userId: u.id,
            name: u.fullName || u.username,
            telegramChatId: tgId,
            baleChatId: baleId,
            whatsappNumber: waNum
          }
        ]
      };
    });
  };

  const handleAddManualPersonRecipient = () => {
    if (!newPersonName.trim()) {
      toast.error('لطفاً نام شخص را وارد نمایید.');
      return;
    }
    if (!newPersonTg.trim() && !newPersonBale.trim() && !newPersonWa.trim()) {
      toast.error('حداقل یکی از شناسه‌های تلگرام، بله یا شماره واتساپ شخص را وارد کنید.');
      return;
    }
    setEditingJob((prev) => {
      if (!prev) return prev;
      const existing = Array.isArray(prev.personalRecipients) ? prev.personalRecipients : [];
      return {
        ...prev,
        personalRecipients: [
          ...existing,
          {
            id: `person_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            name: newPersonName.trim(),
            telegramChatId: newPersonTg.trim(),
            baleChatId: newPersonBale.trim(),
            whatsappNumber: newPersonWa.trim()
          }
        ]
      };
    });
    setNewPersonName('');
    setNewPersonTg('');
    setNewPersonBale('');
    setNewPersonWa('');
  };

  const handleRemovePersonRecipient = (personId: string) => {
    setEditingJob((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        personalRecipients: (prev.personalRecipients || []).filter((p) => p.id !== personId)
      };
    });
  };

  const handleSaveJob = async () => {
    if (!editingJob?.title?.trim()) {
      toast.error('لطفاً عنوان زمان‌بندی را وارد نمایید.');
      return;
    }

    const tg = editingJob.telegramGroup?.trim() || '';
    const bale = editingJob.baleGroup?.trim() || '';
    const wa = editingJob.whatsappGroup?.trim() || '';
    const dest = editingJob.destinationGroup?.trim() || '';
    const persons = Array.isArray(editingJob.personalRecipients) ? editingJob.personalRecipients : [];
    const hasPersons = persons.some((p) => Boolean(p.telegramChatId?.trim() || p.baleChatId?.trim() || p.whatsappNumber?.trim()));

    if (!tg && !bale && !wa && !dest && !hasPersons) {
      toast.error('لطفاً حداقل یک گروه مقصد یا یک شخص دریافت‌کننده مستقیم مشخص نمایید.');
      return;
    }

    let sendHour = editingJob.sendHour;
    let sendMinute = editingJob.sendMinute;
    let cronPattern = editingJob.cronExpression || '0 19 * * *';

    if (editingJob.sendTime && editingJob.sendTime.includes(':')) {
      const normalized = editingJob.sendTime
        .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
        .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
      const parts = normalized.split(':').map(x => parseInt(x, 10) || 0);
      sendHour = Math.min(23, Math.max(0, parts[0] || 0));
      sendMinute = Math.min(59, Math.max(0, parts[1] || 0));
      if (editingJob.scheduleType === 'weekly') {
        cronPattern = `${sendMinute} ${sendHour} * * 6`;
      } else if (editingJob.scheduleType === 'monthly') {
        cronPattern = `${sendMinute} ${sendHour} 1 * *`;
      } else {
        cronPattern = `${sendMinute} ${sendHour} * * *`;
      }
    }

    const payload = {
      ...editingJob,
      sendHour,
      sendMinute,
      cronExpression: editingJob.scheduleType === 'cron' ? (editingJob.cronExpression || cronPattern) : cronPattern,
      telegramGroup: tg,
      baleGroup: bale,
      whatsappGroup: wa,
      destinationGroup: (tg || bale || wa || hasPersons) ? '' : dest,
      personalRecipients: persons,
      selectedWarehouses: editingJob.reportType === 'sayan_goods_turnover'
        ? (editingJob.selectedWarehouses && editingJob.selectedWarehouses.length > 0 ? editingJob.selectedWarehouses : ['11', '12'])
        : editingJob.selectedWarehouses
    };

    try {
      if (editingJob.id) {
        await apiCall(`/report-delivery/jobs/${editingJob.id}`, 'PUT', payload);
        toast.success('زمان‌بندی با موفقیت به‌روزرسانی شد.');
      } else {
        await apiCall('/report-delivery/jobs', 'POST', payload);
        toast.success('موتور زمان‌بندی جدید با موفقیت ثبت گردید.');
      }
      setIsModalOpen(false);
      setEditingJob(null);
      fetchJobs();
    } catch (e: any) {
      toast.error(`خطا در ذخیره زمان‌بندی: ${e?.message || e}`);
    }
  };

  const handleDeleteJob = async (id: string) => {
    if (!confirm('آیا از حذف این زمان‌بندی گزارش مطمئن هستید؟')) return;
    try {
      await apiCall(`/report-delivery/jobs/${id}`, 'DELETE');
      toast.success('زمان‌بندی گزارش با موفقیت حذف شد.');
      fetchJobs();
    } catch (e: any) {
      toast.error(`خطا در حذف: ${e?.message || e}`);
    }
  };

  const handleToggleEnable = async (job: ReportDeliveryJob) => {
    try {
      const updated = { ...job, enabled: !job.enabled };
      await apiCall(`/report-delivery/jobs/${job.id}`, 'PUT', updated);
      toast.success(updated.enabled ? 'زمان‌بندی فعال گردید.' : 'زمان‌بندی غیرفعال شد.');
      fetchJobs();
    } catch (e: any) {
      toast.error(`خطا در تغییر وضعیت: ${e?.message || e}`);
    }
  };

  const handleExecuteNow = async (job: ReportDeliveryJob) => {
    setExecutingId(job.id);
    try {
      const res: any = await apiCall('/report-delivery/execute-now', 'POST', { jobId: job.id });
      toast.success(res?.message || 'گزارش با موفقیت تولید و به بات‌ها ارسال شد.');
      fetchJobs();
    } catch (e: any) {
      toast.error(`خطا در اجرای فوری گزارش: ${e?.message || e}`);
    } finally {
      setExecutingId(null);
    }
  };

  return (
    <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 text-right dir-rtl font-sans space-y-6">
      
      {/* HEADER */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 border-b border-slate-100 pb-4">
        <div className="flex items-center gap-3">
          <div className="p-3 bg-blue-50 text-blue-600 rounded-2xl border border-blue-100">
            <Bot size={24} />
          </div>
          <div>
            <h3 className="text-base font-black text-slate-900 tracking-tight flex items-center gap-2">
              <span>موتور مرکزی زمان‌بندی و ارسال گزارشات ERP (Report Delivery Engine)</span>
              <span className="bg-emerald-500 text-slate-950 text-[10px] font-black px-2 py-0.5 rounded-full uppercase">هوشمند</span>
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              مدیریت و پیکربندی ارسال خودکار روزانه (ساعت ۱۹:۰۰)، هفتگی و درخواستی گزارشات به گروهها و چنل‌های تلگرام، بله، واتساپ
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={fetchJobs}
            disabled={isLoading}
            className="p-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl transition-colors cursor-pointer"
            title="به‌روزرسانی لیست"
          >
            <RefreshCw size={16} className={isLoading ? 'animate-spin' : ''} />
          </button>

          <button
            onClick={handleOpenAddModal}
            className="px-4 py-2.5 bg-blue-600 hover:bg-blue-700 text-white font-black text-xs rounded-xl flex items-center gap-2 shadow-md hover:shadow-blue-500/20 transition-all cursor-pointer"
          >
            <Plus size={16} />
            <span>افزودن زمان‌بندی گزارش جدید</span>
          </button>
        </div>
      </div>

      {/* JOBS LIST */}
      <div className="grid grid-cols-1 gap-4">
        {jobs.length === 0 ? (
          <div className="p-12 text-center bg-slate-50 border border-dashed border-slate-200 rounded-2xl">
            <Clock className="w-10 h-10 text-slate-400 mx-auto mb-2" />
            <p className="text-xs font-bold text-slate-700">هیچ زمان‌بندی گزارشی ثبت نشده است</p>
            <p className="text-[11px] text-slate-400 mt-1">
              با دکمه بالا می‌توانید ارسال خودکار daily ساعت ۱۹:۰۰ یا زمان‌بندی دلخواه را فعال نمایید.
            </p>
          </div>
        ) : (
          jobs.map(job => (
            <div 
              key={job.id} 
              className={`p-4 rounded-2xl border transition-all flex flex-col md:flex-row items-start md:items-center justify-between gap-4 ${
                job.enabled 
                  ? 'bg-white border-slate-200/90 shadow-2xs hover:border-blue-300' 
                  : 'bg-slate-50/70 border-slate-200/50 opacity-75'
              }`}
            >
              <div className="space-y-1.5 max-w-xl">
                <div className="flex items-center gap-2">
                  <span className={`w-2.5 h-2.5 rounded-full ${job.enabled ? 'bg-emerald-500 animate-pulse' : 'bg-slate-400'}`}></span>
                  <h4 className="font-extrabold text-sm text-slate-900">{job.title}</h4>
                  
                  <span className="bg-slate-100 text-slate-700 text-[10px] font-bold px-2 py-0.5 rounded-md border border-slate-200">
                    {MODULE_OPTIONS.find(m => m.value === job.module)?.label || job.module}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500 font-medium">
                  <span className="flex items-center gap-1 bg-blue-50 text-blue-800 font-bold px-2.5 py-1 rounded-xl border border-blue-200">
                    <Clock size={14} className="text-blue-600" />
                    <span>
                      {job.scheduleType === 'cron'
                        ? `کرون: ${job.cronExpression}`
                        : job.scheduleType === 'weekly'
                        ? `📅 هفتگی (شنبه‌ها ساعت ${job.sendTime || '19:00'} تهران)`
                        : job.scheduleType === 'monthly'
                        ? `🗓️ ماهانه (یکم ماه ساعت ${job.sendTime || '19:00'} تهران)`
                        : `⏰ ساعت ارسال روزانه: ${job.sendTime || '19:00'} (تهران)`}
                    </span>
                  </span>

                  {(job.reportType === 'production_comparison' || job.reportType === 'sales_comparison') && (
                    <span className="flex items-center gap-1 bg-purple-50 text-purple-800 font-bold px-2.5 py-1 rounded-xl border border-purple-200">
                      <Sparkles size={13} className="text-purple-600" />
                      <span>
                        مقایسه: {COMPARISON_PERIOD_OPTIONS.find(c => c.value === job.comparisonPeriod)?.label.split('(')[0].trim() || 'دیروز با دیروز سال قبل'}
                      </span>
                    </span>
                  )}

                  <span className="flex items-center gap-1">
                    <Send size={14} className="text-emerald-500" />
                    <span>پلتفرم‌ها: {job.botPlatforms.join('، ')}</span>
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-slate-600 pt-0.5">
                  {job.telegramGroup && <span className="bg-blue-50 text-blue-700 px-2 py-0.5 rounded-lg border border-blue-200">تلگرام: {job.telegramGroup}</span>}
                  {job.baleGroup && <span className="bg-emerald-50 text-emerald-700 px-2 py-0.5 rounded-lg border border-emerald-200">بله: {job.baleGroup}</span>}
                  {job.whatsappGroup && <span className="bg-green-50 text-green-700 px-2 py-0.5 rounded-lg border border-green-200">واتساپ: {job.whatsappGroup}</span>}
                  {!job.telegramGroup && !job.baleGroup && !job.whatsappGroup && job.destinationGroup && (
                    <span className="bg-slate-100 text-slate-700 px-2 py-0.5 rounded-lg border border-slate-200">مقصد: {job.destinationGroup}</span>
                  )}
                  {job.reportType === 'sayan_goods_turnover' && Array.isArray(job.selectedWarehouses) && job.selectedWarehouses.length > 0 && (
                    <span className="bg-indigo-50 text-indigo-700 px-2 py-0.5 rounded-lg border border-indigo-200 font-sans font-bold">
                      🏭 انبارها: {job.selectedWarehouses.map((c) => turnoverWarehouses.find((w) => w.code === c)?.name || `انبار ${c}`).join(' + ')}
                    </span>
                  )}
                </div>

                {Array.isArray(job.personalRecipients) && job.personalRecipients.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                    <span className="text-[10px] font-bold text-indigo-700">👤 اشخاص مستقیم:</span>
                    {job.personalRecipients.map((p) => (
                      <span key={p.id} className="inline-flex items-center gap-1 bg-indigo-50 text-indigo-800 px-2 py-0.5 rounded-lg border border-indigo-200 text-[10px] font-bold">
                        <span>{p.name}</span>
                        <span className="font-mono opacity-75">
                          ({[p.baleChatId ? `بله:${p.baleChatId}` : '', p.telegramChatId ? `تل:${p.telegramChatId}` : '', p.whatsappNumber ? `واتساپ:${p.whatsappNumber}` : ''].filter(Boolean).join(' | ')})
                        </span>
                      </span>
                    ))}
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2 text-[10px] text-slate-400 pt-1">
                  <span>پیوست‌ها:</span>
                  {job.attachPdf && <span className="px-1.5 py-0.2 bg-rose-50 text-rose-700 rounded font-bold border border-rose-200">PDF</span>}
                  {job.attachExcel && <span className="px-1.5 py-0.2 bg-emerald-50 text-emerald-700 rounded font-bold border border-emerald-200">Excel</span>}
                  {job.attachImage && <span className="px-1.5 py-0.2 bg-blue-50 text-blue-700 rounded font-bold border border-blue-200">تصویر</span>}
                  {job.includeAiAnalysis && <span className="px-1.5 py-0.2 bg-indigo-50 text-indigo-700 rounded font-bold border border-indigo-300 flex items-center gap-0.5">✨ هوش مصنوعی</span>}
                  
                  {job.lastRunAt && (
                    <span className={`mr-auto font-mono px-2 py-0.5 rounded-md border ${job.lastRunStatus === 'error' ? 'bg-rose-50 text-rose-700 border-rose-200' : 'bg-emerald-50 text-emerald-700 border-emerald-200'}`}>
                      {job.lastRunStatus === 'error' ? '⚠️ خطا در آخرین اجرا: ' : '✅ آخرین ارسال: '}{job.lastRunAt}
                    </span>
                  )}
                </div>
                {job.lastRunStatus === 'error' && job.lastRunError && (
                  <div className="mt-1.5 px-2.5 py-1.5 bg-rose-50 border border-rose-200 rounded-xl text-[11px] font-bold text-rose-700 flex items-start gap-1.5">
                    <AlertCircle size={14} className="shrink-0 mt-0.5" />
                    <span>{job.lastRunError}</span>
                  </div>
                )}
              </div>

              {/* ACTION BUTTONS */}
              <div className="flex items-center gap-2 w-full md:w-auto justify-end border-t md:border-t-0 pt-3 md:pt-0 border-slate-100">
                
                <button
                  onClick={() => handleExecuteNow(job)}
                  disabled={executingId === job.id}
                  className="px-3 py-1.5 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-xs rounded-xl flex items-center gap-1.5 shadow-sm transition-all cursor-pointer disabled:opacity-50"
                  title="اجرا و ارسال فوری همین لحظه"
                >
                  {executingId === job.id ? <RefreshCw size={14} className="animate-spin" /> : <Play size={14} />}
                  <span>ارسال آنی</span>
                </button>

                <button
                  onClick={() => handleToggleEnable(job)}
                  className={`p-2 rounded-xl border text-xs font-bold transition-all cursor-pointer ${
                    job.enabled 
                      ? 'bg-amber-50 text-amber-700 border-amber-200 hover:bg-amber-100' 
                      : 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
                  }`}
                  title={job.enabled ? 'غیرفعال‌سازی' : 'فعال‌سازی'}
                >
                  <Power size={14} />
                </button>

                <button
                  onClick={() => handleOpenEditModal(job)}
                  className="p-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl transition-colors cursor-pointer"
                  title="ویرایش پیکربندی"
                >
                  <Edit3 size={14} />
                </button>

                <button
                  onClick={() => handleDeleteJob(job.id)}
                  className="p-2 bg-rose-50 hover:bg-rose-100 text-rose-600 rounded-xl transition-colors cursor-pointer"
                  title="حذف زمان‌بندی"
                >
                  <Trash2 size={14} />
                </button>

              </div>
            </div>
          ))
        )}
      </div>

      {/* MODAL EDIT / CREATE */}
      {isModalOpen && editingJob && createPortal(
        <div className="fixed inset-0 bg-slate-900/70 backdrop-blur-sm z-[9999] flex items-center justify-center p-4">
          <div className="relative bg-white rounded-3xl max-w-lg w-full max-h-[90vh] flex flex-col shadow-2xl border border-slate-100 animate-scaleUp text-right dir-rtl font-sans z-[10000]">
            
            <div className="flex items-center justify-between border-b border-slate-100 p-5 flex-shrink-0">
              <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-2">
                <Clock className="w-5 h-5 text-blue-600" />
                <span>{editingJob.id ? 'ویرایش زمان‌بندی گزارش' : 'افزودن زمان‌بندی گزارش جدید'}</span>
              </h3>
              <button onClick={() => setIsModalOpen(false)} className="p-1 text-slate-400 hover:text-slate-600 cursor-pointer">
                <X size={18} />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto custom-scrollbar p-5 space-y-4 text-xs">
              
              <div>
                <label className="block font-bold text-slate-700 mb-1">عنوان زمان‌بندی:</label>
                <input
                  type="text"
                  value={editingJob.title || ''}
                  onChange={(e) => setEditingJob(prev => ({ ...prev, title: e.target.value }))}
                  placeholder="مثلاً: گزارش روزانه فروش مدیریت (ساعت ۱۹:۰۰)"
                  className="w-full p-2.5 border border-slate-200 rounded-xl font-bold text-slate-900 outline-none focus:border-blue-500 bg-white"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">ماژول مربوطه:</label>
                  <select
                    value={editingJob.module || 'sales'}
                    onChange={(e) => setEditingJob(prev => ({ ...prev, module: e.target.value as any }))}
                    className="w-full p-2.5 border border-slate-200 rounded-xl font-bold text-slate-900 outline-none focus:border-blue-500 bg-white"
                  >
                    {MODULE_OPTIONS.map(m => (
                      <option key={m.value} value={m.value}>{m.label}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1">نوع گزارش:</label>
                  <select
                    value={editingJob.reportType || 'daily_sales'}
                    onChange={(e) => {
                      const rt = e.target.value as any;
                      setEditingJob(prev => ({ 
                        ...prev, 
                        reportType: rt,
                        comparisonPeriod: (rt === 'production_comparison' || rt === 'sales_comparison') 
                          ? (prev?.comparisonPeriod || 'yesterday_vs_last_year') 
                          : prev?.comparisonPeriod
                      }));
                    }}
                    className="w-full p-2.5 border border-slate-200 rounded-xl font-bold text-slate-900 outline-none focus:border-blue-500 bg-white"
                  >
                    {REPORT_TYPE_OPTIONS.map(r => (
                      <option key={r.value} value={r.value}>{r.label}</option>
                    ))}
                  </select>
                </div>
              </div>

              {/* COMPARISON PERIOD OPTIONS FOR COMPARISON REPORTS */}
              {(editingJob.reportType === 'production_comparison' || editingJob.reportType === 'sales_comparison') && (
                <div className="p-3.5 bg-gradient-to-r from-purple-50 to-indigo-50/70 rounded-2xl border border-purple-200/90 space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="font-extrabold text-xs text-purple-950 flex items-center gap-1.5">
                      <Sparkles size={15} className="text-purple-600" />
                      <span>نحوه و بازه تطبیق و مقایسه دوره‌ها (Comparison Mode):</span>
                    </label>
                    <span className="text-[10px] text-purple-700 font-bold bg-purple-100 px-2 py-0.5 rounded-lg border border-purple-200">
                      پایش تحلیلی
                    </span>
                  </div>

                  <select
                    value={editingJob.comparisonPeriod || 'yesterday_vs_last_year'}
                    onChange={(e) => setEditingJob(prev => ({ ...prev, comparisonPeriod: e.target.value as any }))}
                    className="w-full p-2.5 border border-purple-300 rounded-xl font-bold text-slate-900 outline-none focus:border-purple-600 bg-white shadow-2xs"
                  >
                    {COMPARISON_PERIOD_OPTIONS.map(cp => (
                      <option key={cp.value} value={cp.value}>{cp.label}</option>
                    ))}
                  </select>

                  <div className="text-[10px] text-purple-900/80 bg-white/70 p-2 rounded-xl border border-purple-100 leading-relaxed font-medium">
                    {editingJob.comparisonPeriod === 'yesterday_vs_last_year' && '📌 ربات در زمان مشخص، آمار دیروز را استخراج کرده و با دقیقاً همان روز در سال قبل مقایسه و درصد رشد/کاهش را محاسبه می‌کند.'}
                    {editingJob.comparisonPeriod === 'today_vs_last_year' && '📌 ربات آمار امروز را با روز مشابه سال قبل تطبیق داده و گزارش تحلیلی صادر می‌کند.'}
                    {editingJob.comparisonPeriod === 'today_vs_yesterday' && '📌 ربات عملکرد ۲۴ ساعت اخیر (امروز) را با دیروز مقایسه می‌نماید.'}
                    {editingJob.comparisonPeriod === 'month_to_date_vs_last_year' && '📌 ربات از اول ماه جاری تا امروز را با مدت مشابه در سال قبل (ماه به ماه) تجمیع و مقایسه می‌کند.'}
                    {editingJob.comparisonPeriod === 'last_month_vs_last_year' && '📌 ربات کل ماه گذشته را با همان ماه در سال قبل مقایسه می‌کند.'}
                    {editingJob.comparisonPeriod === 'quarter_vs_last_year' && '📌 ربات عملکرد فصل جاری تا امروز را با مدت مشابه در فصل سال قبل مقایسه می‌کند.'}
                    {editingJob.comparisonPeriod === 'year_to_date_vs_last_year' && '📌 ربات کل سال جاری تا به امروز را با مدت مشابه سال قبل (سال به سال) مقایسه می‌نماید.'}
                    {!editingJob.comparisonPeriod && '📌 ربات در زمان مشخص، آمار دیروز را استخراج کرده و با دقیقاً همان روز در سال قبل مقایسه و درصد رشد/کاهش را محاسبه می‌کند.'}
                  </div>
                </div>
              )}

              {/* WAREHOUSE SELECTOR FOR SAYAN ACTIVE GOODS TURNOVER */}
              {editingJob.reportType === 'sayan_goods_turnover' && (
                <div className="p-3.5 bg-indigo-50/80 rounded-2xl border border-indigo-200 space-y-2.5">
                  <div className="flex items-center justify-between flex-wrap gap-1">
                    <label className="font-extrabold text-xs text-indigo-950 flex items-center gap-1.5">
                      <Warehouse size={15} className="text-indigo-600" />
                      <span>انتخاب انبارهای مشمول مرور گردش (بدون انبار قطعات):</span>
                    </label>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => setEditingJob(prev => ({ ...prev, selectedWarehouses: ['11', '12'] }))}
                        className="px-2 py-0.5 text-[10px] font-bold bg-indigo-600 text-white rounded-lg cursor-pointer"
                      >
                        کارخانه + تولید
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingJob(prev => ({ ...prev, selectedWarehouses: ['11'] }))}
                        className="px-2 py-0.5 text-[10px] font-bold bg-white border border-indigo-200 text-indigo-800 rounded-lg cursor-pointer"
                      >
                        فقط کارخانه
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingJob(prev => ({ ...prev, selectedWarehouses: ['12'] }))}
                        className="px-2 py-0.5 text-[10px] font-bold bg-white border border-indigo-200 text-indigo-800 rounded-lg cursor-pointer"
                      >
                        فقط تولید
                      </button>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {turnoverWarehouses.map((w) => {
                      const sel = editingJob.selectedWarehouses || ['11', '12'];
                      const isOn = sel.includes(w.code);
                      return (
                        <button
                          key={w.code}
                          type="button"
                          onClick={() => {
                            const next = isOn
                              ? (sel.length > 1 ? sel.filter(c => c !== w.code) : sel)
                              : [...sel, w.code].sort();
                            setEditingJob(prev => ({ ...prev, selectedWarehouses: next }));
                          }}
                          className={`px-2.5 py-1 rounded-xl text-[11px] font-bold border transition-all cursor-pointer flex items-center gap-1 ${
                            isOn ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white text-slate-700 border-slate-200'
                          }`}
                        >
                          {isOn && <Check size={12} />}
                          <span>{w.name} ({w.code})</span>
                        </button>
                      );
                    })}
                  </div>
                  <div className="flex items-center gap-4 pt-1">
                    <label className="flex items-center gap-1.5 text-[11px] font-bold text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={editingJob.onlyWithStock === true}
                        onChange={(e) => setEditingJob(prev => ({ ...prev, onlyWithStock: e.target.checked, onlyNegative: e.target.checked ? false : prev?.onlyNegative }))}
                        className="w-3.5 h-3.5 rounded text-indigo-600"
                      />
                      <span>فقط اقلام دارای موجودی</span>
                    </label>
                    <label className="flex items-center gap-1.5 text-[11px] font-bold text-rose-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={editingJob.onlyNegative === true}
                        onChange={(e) => setEditingJob(prev => ({ ...prev, onlyNegative: e.target.checked, onlyWithStock: e.target.checked ? false : prev?.onlyWithStock }))}
                        className="w-3.5 h-3.5 rounded text-rose-600"
                      />
                      <span>فقط اقلام منفی (کسری)</span>
                    </label>
                  </div>
                </div>
              )}

              {/* SEPARATE TARGET GROUPS FOR BALE, TELEGRAM, WHATSAPP */}
              <div className="space-y-2 p-3 bg-slate-50/90 rounded-2xl border border-slate-200">
                <label className="block font-extrabold text-slate-800 text-xs flex items-center gap-1.5">
                  <Users size={14} className="text-blue-600" />
                  <span>شناسه گروه‌ها / کانال‌های مقصد (به تفکیک پیام‌رسان — با ویرگول چند گروه هم قابل ثبت است):</span>
                </label>

                {/* Telegram Group */}
                <div>
                  <div className="flex items-center gap-1.5 text-xs font-bold text-blue-600 mb-1">
                    <Send size={13} />
                    <span>گروه / کانال تلگرام:</span>
                  </div>
                  <input
                    type="text"
                    value={editingJob.telegramGroup || ''}
                    onChange={(e) => setEditingJob(prev => ({ ...prev, telegramGroup: e.target.value }))}
                    placeholder="مثلاً: -100123456789 یا @my_sales_channel"
                    className="w-full p-2 border border-slate-200 rounded-xl font-mono text-xs text-slate-900 outline-none focus:border-blue-500 dir-ltr text-left bg-white"
                  />
                </div>

                {/* Bale Group */}
                <div>
                  <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-600 mb-1">
                    <MessageSquare size={13} />
                    <span>گروه / کانال بله:</span>
                  </div>
                  <input
                    type="text"
                    value={editingJob.baleGroup || ''}
                    onChange={(e) => setEditingJob(prev => ({ ...prev, baleGroup: e.target.value }))}
                    placeholder="مثلاً: -100123456789 یا bale_sales_channel"
                    className="w-full p-2 border border-slate-200 rounded-xl font-mono text-xs text-slate-900 outline-none focus:border-emerald-500 dir-ltr text-left bg-white"
                  />
                </div>

                {/* WhatsApp Group */}
                <div>
                  <div className="flex items-center gap-1.5 text-xs font-bold text-green-700 mb-1">
                    <Bot size={13} />
                    <span>گروه / شماره واتساپ:</span>
                  </div>
                  <input
                    type="text"
                    value={editingJob.whatsappGroup || ''}
                    onChange={(e) => setEditingJob(prev => ({ ...prev, whatsappGroup: e.target.value }))}
                    placeholder="مثلاً: 12036301234567890@g.us یا 09123456789"
                    className="w-full p-2 border border-slate-200 rounded-xl font-mono text-xs text-slate-900 outline-none focus:border-green-600 dir-ltr text-left bg-white"
                  />
                </div>
              </div>

              {/* MULTIPLE DIRECT PERSONAL RECIPIENTS (IN ADDITION TO GROUPS) */}
              <div className="space-y-2.5 p-3.5 bg-emerald-50/70 rounded-2xl border border-emerald-200">
                <div className="flex items-center justify-between gap-2">
                  <label className="font-extrabold text-emerald-950 text-xs flex items-center gap-1.5">
                    <UserPlus size={15} className="text-emerald-600" />
                    <span>اشخاص دریافت‌کننده مستقیم (علاوه بر گروه‌ها — ارسال پی‌وی توسط بات):</span>
                  </label>
                  <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-200">
                    {(editingJob.personalRecipients || []).length} شخص
                  </span>
                </div>

                {(editingJob.personalRecipients || []).length > 0 && (
                  <div className="flex flex-wrap gap-1.5 p-2 bg-white rounded-xl border border-emerald-200">
                    {(editingJob.personalRecipients || []).map((p) => (
                      <span
                        key={p.id}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-emerald-50 border border-emerald-300 text-emerald-950 text-[11px] font-bold"
                      >
                        <span>👤 {p.name}</span>
                        {p.baleChatId && <span className="text-[10px] font-mono text-emerald-700">بله:{p.baleChatId}</span>}
                        {p.telegramChatId && <span className="text-[10px] font-mono text-blue-700">تل:{p.telegramChatId}</span>}
                        {p.whatsappNumber && <span className="text-[10px] font-mono text-green-700">واتساپ:{p.whatsappNumber}</span>}
                        <button
                          type="button"
                          onClick={() => handleRemovePersonRecipient(p.id)}
                          className="p-0.5 text-rose-500 hover:bg-rose-100 rounded-full cursor-pointer"
                          title="حذف شخص"
                        >
                          <X size={13} />
                        </button>
                      </span>
                    ))}
                  </div>
                )}

                {systemUsers.length > 0 && (
                  <div>
                    <select
                      defaultValue=""
                      onChange={(e) => {
                        const chosen = systemUsers.find((u) => u.id === e.target.value);
                        if (chosen) handleAddSystemUserRecipient(chosen);
                        e.target.value = '';
                      }}
                      className="w-full p-2 border border-emerald-300 rounded-xl font-bold text-xs text-slate-900 bg-white outline-none focus:border-emerald-600"
                    >
                      <option value="">+ انتخاب سریع شخص از لیست کاربران سامانه (با آیدی ثبت‌شده)...</option>
                      {systemUsers.map((u) => {
                        const tags = [
                          (u as any).baleChatId || (u as any).baleId ? 'بله' : '',
                          (u as any).telegramChatId || (u as any).telegramId ? 'تلگرام' : '',
                          u.phoneNumber ? 'واتساپ' : ''
                        ].filter(Boolean);
                        return (
                          <option key={u.id} value={u.id}>
                            {u.fullName || u.username}{tags.length > 0 ? ` — [${tags.join('، ')}]` : ' (بدون آیدی)'}
                          </option>
                        );
                      })}
                    </select>
                  </div>
                )}

                <div className="bg-white/90 p-2.5 rounded-xl border border-emerald-100 space-y-2">
                  <div className="text-[11px] font-bold text-slate-600">یا افزودن مستقیم شخص دلخواه (مدیران / اشخاص خارج از لیست کاربران):</div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input
                      type="text"
                      value={newPersonName}
                      onChange={(e) => setNewPersonName(e.target.value)}
                      placeholder="نام و نام خانوادگی شخص"
                      className="p-2 border border-slate-200 rounded-xl text-xs font-bold text-slate-900 bg-white outline-none focus:border-emerald-500"
                    />
                    <input
                      type="text"
                      value={newPersonBale}
                      onChange={(e) => setNewPersonBale(e.target.value)}
                      placeholder="آیدی عددی بله شخص"
                      className="p-2 border border-slate-200 rounded-xl font-mono text-xs text-slate-900 bg-white outline-none focus:border-emerald-500 dir-ltr text-left"
                    />
                    <input
                      type="text"
                      value={newPersonTg}
                      onChange={(e) => setNewPersonTg(e.target.value)}
                      placeholder="آیدی عددی تلگرام شخص"
                      className="p-2 border border-slate-200 rounded-xl font-mono text-xs text-slate-900 bg-white outline-none focus:border-blue-500 dir-ltr text-left"
                    />
                    <div className="flex gap-1.5">
                      <input
                        type="text"
                        value={newPersonWa}
                        onChange={(e) => setNewPersonWa(e.target.value)}
                        placeholder="شماره واتساپ (اختیاری)"
                        className="flex-1 min-w-0 p-2 border border-slate-200 rounded-xl font-mono text-xs text-slate-900 bg-white outline-none focus:border-green-600 dir-ltr text-left"
                      />
                      <button
                        type="button"
                        onClick={handleAddManualPersonRecipient}
                        className="px-3 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-black rounded-xl text-xs flex items-center gap-1 shrink-0 cursor-pointer"
                      >
                        <Plus size={14} />
                        <span>افزودن</span>
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">نوع زمان‌بندی تکرار:</label>
                <select
                  value={editingJob.scheduleType || 'daily_custom'}
                  onChange={(e) => {
                    const st = e.target.value as any;
                    let defaultTime = editingJob.sendTime || '19:00';
                    if (st === 'daily_1900' || st === 'daily_comp_1900') defaultTime = '19:00';
                    setEditingJob(prev => ({ ...prev, scheduleType: st, sendTime: defaultTime }));
                  }}
                  className="w-full p-2.5 border border-slate-200 rounded-xl font-bold text-slate-900 outline-none focus:border-blue-500 bg-white"
                >
                  {SCHEDULE_OPTIONS.map(s => (
                    <option key={s.value} value={s.value}>{s.label}</option>
                  ))}
                </select>
              </div>

              {/* Exact Time Selector for Daily / Custom schedules */}
              {editingJob.scheduleType !== 'cron' ? (
                <div className="p-3 bg-blue-50/60 rounded-2xl border border-blue-200/80 space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="font-extrabold text-xs text-blue-900 flex items-center gap-1.5">
                      <Clock size={15} className="text-blue-600" />
                      <span>ساعت دقیق ارسال خودکار روزانه (به وقت تهران):</span>
                    </label>
                    <span className="text-[10px] text-blue-700 font-bold bg-blue-100 px-2 py-0.5 rounded-lg">Asia/Tehran</span>
                  </div>

                  <div className="flex items-center gap-3">
                    <input
                      type="time"
                      value={editingJob.sendTime || '19:00'}
                      onChange={(e) => setEditingJob(prev => ({ ...prev, sendTime: e.target.value }))}
                      className="p-2 border-2 border-blue-300 rounded-xl font-mono text-sm font-black text-blue-950 bg-white outline-none focus:border-blue-600 text-center w-36 shadow-xs"
                    />
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[10px] text-slate-500 font-bold">ساعات پیشنهادی:</span>
                      {['08:30', '09:00', '15:00', '17:00', '19:00', '21:00'].map(t => (
                        <button
                          key={t}
                          type="button"
                          onClick={() => setEditingJob(prev => ({ ...prev, sendTime: t }))}
                          className={`px-2 py-1 rounded-lg text-[10px] font-mono font-bold transition-all cursor-pointer ${
                            editingJob.sendTime === t
                              ? 'bg-blue-600 text-white shadow-xs'
                              : 'bg-white text-slate-700 border border-slate-200 hover:bg-blue-50'
                          }`}
                        >
                          {t}
                        </button>
                      ))}
                    </div>
                  </div>
                  <p className="text-[10px] text-slate-500 leading-normal">
                    💡 گزارش در این ساعت دقیق به صورت اتوماتیک توسط سرور به گروه‌های مشخص شده ارسال خواهد شد.
                  </p>
                </div>
              ) : (
                <div className="p-3 bg-amber-50/70 rounded-2xl border border-amber-200 space-y-2">
                  <label className="font-extrabold text-xs text-amber-900 block">
                    فرمول زمان‌بندی کرون (Cron Expression):
                  </label>
                  <input
                    type="text"
                    value={editingJob.cronExpression || '0 19 * * *'}
                    onChange={(e) => setEditingJob(prev => ({ ...prev, cronExpression: e.target.value }))}
                    placeholder="مثلاً: 0 19 * * * یا 30 15 * * *"
                    className="w-full p-2 border border-amber-300 rounded-xl font-mono text-xs text-slate-900 outline-none focus:border-amber-600 dir-ltr text-left bg-white"
                  />
                  <p className="text-[10px] text-amber-800">
                    فرمت: دقیقه ساعت روز_ماه ماه روز_هفته (به عنوان مثال <code>0 19 * * *</code> یعنی هر روز راس ۱۹:۰۰ به وقت تهران)
                  </p>
                </div>
              )}

              {/* Bot Platforms */}
              <div>
                <label className="block font-bold text-slate-700 mb-1">ربات‌های پیام‌رسان مجاز:</label>
                <div className="flex flex-wrap gap-3 p-2 bg-slate-50 rounded-xl border border-slate-200">
                  {['telegram', 'bale', 'whatsapp', 'eitaa'].map(platform => {
                    const current = editingJob.botPlatforms || [];
                    const isChecked = current.includes(platform as any);
                    return (
                      <label key={platform} className="flex items-center gap-1.5 cursor-pointer font-bold capitalize">
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setEditingJob(prev => ({ ...prev, botPlatforms: [...current, platform as any] }));
                            } else {
                              setEditingJob(prev => ({ ...prev, botPlatforms: current.filter(p => p !== platform) }));
                            }
                          }}
                          className="w-4 h-4 rounded text-blue-600"
                        />
                        <span>{platform}</span>
                      </label>
                    );
                  })}
                </div>
              </div>

              {/* Attachments */}
              <div>
                <label className="block font-bold text-slate-700 mb-1">پیوست‌های گزارش:</label>
                <div className="flex flex-wrap gap-4 p-2.5 bg-slate-50 rounded-xl border border-slate-200">
                  <label className="flex items-center gap-1.5 cursor-pointer font-bold">
                    <input
                      type="checkbox"
                      checked={editingJob.attachPdf ?? true}
                      onChange={(e) => setEditingJob(prev => ({ ...prev, attachPdf: e.target.checked }))}
                      className="w-4 h-4 rounded text-blue-600"
                    />
                    <span>فایل PDF رسمی</span>
                  </label>

                  <label className="flex items-center gap-1.5 cursor-pointer font-bold">
                    <input
                      type="checkbox"
                      checked={editingJob.attachExcel ?? true}
                      onChange={(e) => setEditingJob(prev => ({ ...prev, attachExcel: e.target.checked }))}
                      className="w-4 h-4 rounded text-blue-600"
                    />
                    <span>فایل Excel کامل</span>
                  </label>

                  <label className="flex items-center gap-1.5 cursor-pointer font-bold">
                    <input
                      type="checkbox"
                      checked={editingJob.attachImage ?? true}
                      onChange={(e) => setEditingJob(prev => ({ ...prev, attachImage: e.target.checked }))}
                      className="w-4 h-4 rounded text-blue-600"
                    />
                    <span>تصویر داشبورد</span>
                  </label>
                </div>
              </div>

              {/* AI Strategic Analysis Option */}
              <div className="p-3.5 bg-gradient-to-r from-indigo-50 via-purple-50 to-pink-50 rounded-2xl border border-indigo-200 space-y-2">
                <label className="flex items-start gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editingJob.includeAiAnalysis ?? true}
                    onChange={(e) => setEditingJob(prev => ({ ...prev, includeAiAnalysis: e.target.checked }))}
                    className="w-4 h-4 rounded text-indigo-600 mt-0.5"
                  />
                  <div>
                    <div className="flex items-center gap-1.5">
                      <Sparkles className="w-4 h-4 text-indigo-600" />
                      <span className="font-extrabold text-xs text-indigo-950">
                        فعال‌سازی تحلیل استراتژیک هوش مصنوعی (AI Analysis & Health Score)
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600 mt-1 leading-relaxed">
                      هوش مصنوعی در زمان ارسال خودکار، گزارش را تحلیل کرده و خلاصه تصمیم‌گیری مدیریتی، امتیاز سلامت و هشدارهای ریسک را به پیام و PDF پیوست می‌افزاید.
                    </p>
                  </div>
                </label>
              </div>

            </div>

            <div className="p-5 flex items-center justify-end gap-2 border-t border-slate-100 flex-shrink-0 bg-slate-50 rounded-b-3xl">
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl text-xs cursor-pointer"
              >
                انصراف
              </button>

              <button
                type="button"
                onClick={handleSaveJob}
                className="px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white font-extrabold rounded-xl text-xs flex items-center gap-2 shadow-md cursor-pointer"
              >
                <Check size={16} />
                <span>ذخیره زمان‌بندی</span>
              </button>
            </div>

          </div>
        </div>,
        document.body
      )}

    </div>
  );
};

export default ReportDeliveryManager;
