import React, { useState, useEffect, useCallback, useMemo } from "react";
import {
  History,
  Search,
  RefreshCw,
  Download,
  Trash2,
  ShieldAlert,
  LogIn,
  PlusCircle,
  Pencil,
  CheckCircle2,
  XCircle,
  Clock,
  User as UserIcon,
  Monitor,
  Smartphone,
  Globe,
  Filter,
  X,
  Eye,
  Calendar,
  Activity,
  ChevronLeft,
  ChevronRight,
  AlertTriangle,
  Loader2,
  Layers,
  type LucideIcon,
} from "lucide-react";
import { apiCall } from "../../services/apiService";
import { getUsers } from "../../services/authService";
import { User, SystemSettings, UserActivityLog } from "../../types";

interface UserActivityHistoryPanelProps {
  currentUser: User | null;
  settings?: SystemSettings;
}

interface ActivityLogsResponse {
  success: boolean;
  logs: UserActivityLog[];
  total: number;
  totalAll: number;
  todayShamsi: string;
  summary: {
    todayCount: number;
    sensitiveCount: number;
    activeUsersToday: number;
  };
  modules: Array<{ module: string; label: string; count: number }>;
  actors: Array<{ id: string; username: string; fullName: string; role: string }>;
  error?: string;
}

const toLatinDigits = (s: string): string =>
  String(s || "").replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)));

const getIranShamsiDateDaysAgo = (daysAgo = 0): string => {
  try {
    const dt = new Date(Date.now() - daysAgo * 86400000);
    const formatted = dt.toLocaleDateString("fa-IR-u-nu-latn", {
      timeZone: "Asia/Tehran",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    const parts = toLatinDigits(formatted).split("/");
    if (parts.length === 3) {
      return `${parts[0].padStart(4, "0")}/${parts[1].padStart(2, "0")}/${parts[2].padStart(2, "0")}`;
    }
    return toLatinDigits(formatted);
  } catch {
    return "";
  }
};

const CATEGORY_META: Record<
  UserActivityLog["actionCategory"],
  { label: string; badgeClass: string; Icon: LucideIcon }
> = {
  auth: {
    label: "ورود و خروج",
    badgeClass: "bg-sky-100 text-sky-700 border-sky-200 dark:bg-sky-900/40 dark:text-sky-300 dark:border-sky-800",
    Icon: LogIn,
  },
  create: {
    label: "ثبت جدید",
    badgeClass: "bg-emerald-100 text-emerald-700 border-emerald-200 dark:bg-emerald-900/40 dark:text-emerald-300 dark:border-emerald-800",
    Icon: PlusCircle,
  },
  update: {
    label: "ویرایش",
    badgeClass: "bg-indigo-100 text-indigo-700 border-indigo-200 dark:bg-indigo-900/40 dark:text-indigo-300 dark:border-indigo-800",
    Icon: Pencil,
  },
  approve: {
    label: "تایید و ثبت نهایی",
    badgeClass: "bg-teal-100 text-teal-800 border-teal-200 dark:bg-teal-900/40 dark:text-teal-300 dark:border-teal-800",
    Icon: CheckCircle2,
  },
  reject_cancel: {
    label: "رد / ابطال",
    badgeClass: "bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-900/40 dark:text-amber-300 dark:border-amber-800",
    Icon: XCircle,
  },
  delete: {
    label: "حذف",
    badgeClass: "bg-rose-100 text-rose-700 border-rose-200 dark:bg-rose-900/40 dark:text-rose-300 dark:border-rose-800",
    Icon: Trash2,
  },
  security_denied: {
    label: "عدم دسترسی (۴۰۳)",
    badgeClass: "bg-red-600 text-white border-red-700 shadow-xs",
    Icon: ShieldAlert,
  },
  other: {
    label: "سایر",
    badgeClass: "bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700",
    Icon: Activity,
  },
};

const PLATFORM_LABELS: Record<string, { label: string; isMobile: boolean }> = {
  android: { label: "اپ اندروید", isMobile: true },
  "android-or-mobile": { label: "اندروید / موبایل", isMobile: true },
  "mobile-web": { label: "موبایل وب", isMobile: true },
  "tauri-desktop": { label: "ویندوز (Tauri)", isMobile: false },
  tauri: { label: "ویندوز (Tauri)", isMobile: false },
  "electron-desktop": { label: "ویندوز (Electron)", isMobile: false },
  electron: { label: "ویندوز (Electron)", isMobile: false },
  "desktop-web": { label: "وب دسکتاپ", isMobile: false },
  web: { label: "وب", isMobile: false },
};

const ROLE_LABELS: Record<string, string> = {
  admin: "مدیر سیستم",
  ADMIN: "مدیر سیستم",
  ceo: "مدیرعامل",
  CEO: "مدیرعامل",
  financial: "مدیر مالی",
  FINANCIAL: "مدیر مالی",
  manager: "مدیر",
  MANAGER: "مدیر",
  sales_manager: "مدیر فروش",
  factory_manager: "مدیر کارخانه",
  warehouse_keeper: "انباردار",
  security_head: "رئیس انتظامات",
  security_guard: "نگهبان",
  user: "کاربر عادی",
  commercial: "بازرگانی",
  qc: "کنترل کیفیت",
};

const formatRoleLabel = (role?: string, customRoles?: Array<{ id: string; label?: string; name?: string }>): string => {
  if (!role) return "نامشخص";
  if (ROLE_LABELS[role]) return ROLE_LABELS[role];
  const foundCustom = (customRoles || []).find((r) => r.id === role);
  if (foundCustom) return foundCustom.label || foundCustom.name || role;
  return role;
};

const sanitizeCsvCell = (val: unknown): string => {
  let str = String(val ?? "").replace(/\r?\n/g, " ");
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  return `"${str.replace(/"/g, '""')}"`;
};

const UserActivityHistoryPanel: React.FC<UserActivityHistoryPanelProps> = ({
  currentUser,
  settings,
}) => {
  const [logs, setLogs] = useState<UserActivityLog[]>([]);
  const [total, setTotal] = useState(0);
  const [totalAll, setTotalAll] = useState(0);
  const [todayShamsi, setTodayShamsi] = useState(() => getIranShamsiDateDaysAgo(0));
  const [summary, setSummary] = useState({
    todayCount: 0,
    sensitiveCount: 0,
    activeUsersToday: 0,
  });
  const [availableModules, setAvailableModules] = useState<Array<{ module: string; label: string; count: number }>>([]);
  const [actorOptions, setActorOptions] = useState<Array<{ id: string; username: string; fullName: string; role: string }>>([]);
  const [systemUsers, setSystemUsers] = useState<User[]>([]);

  // Filters
  const [searchText, setSearchText] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [selectedUserId, setSelectedUserId] = useState("");
  const [selectedModule, setSelectedModule] = useState("");
  const [selectedCategory, setSelectedCategory] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [datePreset, setDatePreset] = useState<"all" | "today" | "7d" | "30d" | "custom">("all");
  const [pageSize, setPageSize] = useState(100);
  const [pageOffset, setPageOffset] = useState(0);

  // UI state
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [toastMsg, setToastMsg] = useState("");
  const [selectedLog, setSelectedLog] = useState<UserActivityLog | null>(null);
  const [pruneModalOpen, setPruneModalOpen] = useState(false);
  const [pruneKeepDays, setPruneKeepDays] = useState<number>(30);
  const [pruning, setPruning] = useState(false);
  const [showFiltersMobile, setShowFiltersMobile] = useState(true);

  const isAdmin = useMemo(() => {
    const roleLower = String(currentUser?.role || "").toLowerCase();
    const rolesLower = Array.isArray(currentUser?.roles)
      ? currentUser.roles.map((r) => String(r).toLowerCase())
      : [];
    return Boolean(
      (currentUser as any)?.isSuperAdmin === true ||
        roleLower === "admin" ||
        rolesLower.includes("admin")
    );
  }, [currentUser]);

  // Debounce search text
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchText.trim());
      setPageOffset(0);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchText]);

  // Load full users list once for filter selector
  useEffect(() => {
    let active = true;
    getUsers()
      .then((list) => {
        if (active && Array.isArray(list)) {
          setSystemUsers(list);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const fetchLogs = useCallback(async () => {
    setLoading(true);
    setErrorMsg("");
    try {
      const params = new URLSearchParams();
      if (selectedUserId) params.set("userId", selectedUserId);
      if (selectedModule) params.set("module", selectedModule);
      if (selectedCategory) params.set("category", selectedCategory);
      if (debouncedSearch) params.set("search", debouncedSearch);
      if (dateFrom.trim()) params.set("dateFrom", toLatinDigits(dateFrom.trim()));
      if (dateTo.trim()) params.set("dateTo", toLatinDigits(dateTo.trim()));
      params.set("limit", String(pageSize));
      params.set("offset", String(pageOffset));

      const data = await apiCall<ActivityLogsResponse>(
        `/activity-logs?${params.toString()}`,
        { method: "GET", retries: 1 }
      );
      if (!data || data.success === false) {
        throw new Error(data?.error || "خطا در دریافت تاریخچه فعالیت‌ها");
      }
      setLogs(Array.isArray(data.logs) ? data.logs : []);
      setTotal(Number(data.total || 0));
      setTotalAll(Number(data.totalAll || 0));
      if (data.todayShamsi) setTodayShamsi(data.todayShamsi);
      if (data.summary) setSummary(data.summary);
      if (Array.isArray(data.modules)) setAvailableModules(data.modules);
      if (Array.isArray(data.actors)) setActorOptions(data.actors);
    } catch (err: any) {
      setErrorMsg(err?.message || "دریافت اطلاعات با خطا مواجه شد.");
    } finally {
      setLoading(false);
    }
  }, [selectedUserId, selectedModule, selectedCategory, debouncedSearch, dateFrom, dateTo, pageSize, pageOffset]);

  useEffect(() => {
    fetchLogs();
  }, [fetchLogs]);

  const mergedUsers = useMemo(() => {
    const map = new Map<string, { value: string; label: string; sub: string }>();
    systemUsers.forEach((u) => {
      const val = String(u.id || u.username || "");
      if (!val) return;
      map.set(val, {
        value: val,
        label: u.fullName || u.username,
        sub: `@${u.username} (${formatRoleLabel(u.role, settings?.customRoles)})`,
      });
    });
    actorOptions.forEach((a) => {
      const val = String(a.id || a.username || "");
      if (!val || map.has(val)) return;
      map.set(val, {
        value: val,
        label: a.fullName || a.username || "کاربر",
        sub: a.username ? `@${a.username}` : formatRoleLabel(a.role, settings?.customRoles),
      });
    });
    return Array.from(map.values()).sort((a, b) => a.label.localeCompare(b.label, "fa"));
  }, [systemUsers, actorOptions, settings?.customRoles]);

  const applyDatePreset = (preset: "all" | "today" | "7d" | "30d") => {
    setDatePreset(preset);
    setPageOffset(0);
    if (preset === "all") {
      setDateFrom("");
      setDateTo("");
    } else if (preset === "today") {
      const t = todayShamsi || getIranShamsiDateDaysAgo(0);
      setDateFrom(t);
      setDateTo(t);
    } else if (preset === "7d") {
      setDateFrom(getIranShamsiDateDaysAgo(6));
      setDateTo(todayShamsi || getIranShamsiDateDaysAgo(0));
    } else if (preset === "30d") {
      setDateFrom(getIranShamsiDateDaysAgo(29));
      setDateTo(todayShamsi || getIranShamsiDateDaysAgo(0));
    }
  };

  const resetAllFilters = () => {
    setSearchText("");
    setDebouncedSearch("");
    setSelectedUserId("");
    setSelectedModule("");
    setSelectedCategory("");
    setDateFrom("");
    setDateTo("");
    setDatePreset("all");
    setPageOffset(0);
  };

  const handleExportCsv = async () => {
    try {
      const params = new URLSearchParams();
      if (selectedUserId) params.set("userId", selectedUserId);
      if (selectedModule) params.set("module", selectedModule);
      if (selectedCategory) params.set("category", selectedCategory);
      if (debouncedSearch) params.set("search", debouncedSearch);
      if (dateFrom.trim()) params.set("dateFrom", toLatinDigits(dateFrom.trim()));
      if (dateTo.trim()) params.set("dateTo", toLatinDigits(dateTo.trim()));
      params.set("limit", "1000");
      params.set("offset", "0");

      const data = await apiCall<ActivityLogsResponse>(
        `/activity-logs?${params.toString()}`,
        { method: "GET", retries: 1 }
      );
      const exportRows = Array.isArray(data?.logs) ? data.logs : logs;
      if (exportRows.length === 0) {
        setToastMsg("موردی برای خروجی وجود ندارد.");
        setTimeout(() => setToastMsg(""), 3000);
        return;
      }

      const headers = [
        "تاریخ شمسی",
        "ساعت (ایران)",
        "نام و نام خانوادگی",
        "نام کاربری",
        "نقش",
        "بخش / ماژول",
        "نوع عملیات",
        "شرح عملیات",
        "شناسه رکورد",
        "جزئیات",
        "کد وضعیت",
        "پلتفرم",
        "IP",
      ];

      const lines = [
        headers.map(sanitizeCsvCell).join(","),
        ...exportRows.map((row) => {
          const catLabel = CATEGORY_META[row.actionCategory]?.label || row.actionCategory;
          const platLabel = PLATFORM_LABELS[row.platform || ""]?.label || row.platform || "-";
          return [
            row.shamsiDate,
            row.shamsiTime,
            row.userFullName,
            row.username,
            formatRoleLabel(row.userRole, settings?.customRoles),
            row.moduleLabel || row.module,
            catLabel,
            row.actionLabel || row.action,
            row.targetId || "-",
            row.details || "-",
            row.statusCode,
            platLabel,
            row.ip || "-",
          ]
            .map(sanitizeCsvCell)
            .join(",");
        }),
      ];

      const csvContent = "\uFEFF" + lines.join("\n");
      const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `user-activity-history-${(todayShamsi || "log").replace(/\//g, "-")}.csv`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(() => URL.revokeObjectURL(url), 1000);

      setToastMsg(`فایل اکسل (${exportRows.length} رویداد) با موفقیت دانلود شد.`);
      setTimeout(() => setToastMsg(""), 3500);
    } catch (err: any) {
      setErrorMsg(err?.message || "خطا در تهیه خروجی اکسل");
    }
  };

  const handleConfirmPrune = async () => {
    setPruning(true);
    setErrorMsg("");
    try {
      await apiCall<{ success: boolean }>(
        `/activity-logs?keepDays=${pruneKeepDays}`,
        { method: "DELETE", retries: 0 }
      );
      setPruneModalOpen(false);
      setPageOffset(0);
      setToastMsg(
        pruneKeepDays > 0
          ? `رویدادهای قدیمی‌تر از ${pruneKeepDays} روز با موفقیت پاکسازی شدند.`
          : "کل تاریخچه فعالیت کاربران پاکسازی شد."
      );
      setTimeout(() => setToastMsg(""), 3500);
      await fetchLogs();
    } catch (err: any) {
      setErrorMsg(err?.message || "خطا در پاکسازی تاریخچه");
    } finally {
      setPruning(false);
    }
  };

  const currentPage = Math.floor(pageOffset / pageSize) + 1;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const hasActiveFilters = Boolean(
    searchText || selectedUserId || selectedModule || selectedCategory || dateFrom || dateTo
  );

  return (
    <div className="space-y-5 max-w-6xl mx-auto animate-fade-in" dir="rtl">
      {/* Header Banner */}
      <div className="bg-gradient-to-l from-slate-900 via-indigo-950 to-slate-900 text-white rounded-2xl p-4 sm:p-5 shadow-lg border border-indigo-500/20 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="flex items-start sm:items-center gap-3.5">
          <div className="w-11 h-11 rounded-2xl bg-indigo-500/25 border border-indigo-400/30 flex items-center justify-center shrink-0">
            <History size={22} className="text-indigo-200" />
          </div>
          <div>
            <h3 className="text-base sm:text-lg font-black flex items-center gap-2">
              تاریخچه فعالیت کاربران و ممیزی سیستم
            </h3>
            <p className="text-xs text-slate-300 mt-0.5 leading-relaxed">
              رهگیری دقیق اینکه هر کاربر در چه تاریخ و ساعتی (به وقت ایران) چه عملیاتی در ماژول‌های نرم‌افزار انجام داده یا با خطای دسترسی مواجه شده است.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={fetchLogs}
            disabled={loading}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-bold border border-white/15 transition-all disabled:opacity-50"
          >
            <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
            بروزرسانی
          </button>
          <button
            type="button"
            onClick={handleExportCsv}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-500/90 hover:bg-emerald-500 text-white text-xs font-bold shadow-sm transition-all"
          >
            <Download size={14} />
            خروجی اکسل
          </button>
          {isAdmin && (
            <button
              type="button"
              onClick={() => {
                setPruneKeepDays(30);
                setPruneModalOpen(true);
              }}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-rose-500/20 hover:bg-rose-500/35 text-rose-200 text-xs font-bold border border-rose-400/30 transition-all"
            >
              <Trash2 size={14} />
              پاکسازی تاریخچه
            </button>
          )}
        </div>
      </div>

      {/* KPI Summary Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white dark:bg-slate-900/80 border border-gray-200/80 dark:border-slate-800 rounded-2xl p-3.5 shadow-xs flex items-center justify-between">
          <div>
            <div className="text-[11px] font-bold text-gray-500 dark:text-slate-400">کل رویدادهای ثبت‌شده</div>
            <div className="text-xl font-black text-slate-800 dark:text-white mt-1 tabular-nums">
              {totalAll.toLocaleString("fa-IR")}
            </div>
          </div>
          <div className="w-10 h-10 rounded-xl bg-indigo-50 dark:bg-indigo-900/30 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
            <Layers size={19} />
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900/80 border border-gray-200/80 dark:border-slate-800 rounded-2xl p-3.5 shadow-xs flex items-center justify-between">
          <div>
            <div className="text-[11px] font-bold text-gray-500 dark:text-slate-400">
              فعالیت‌های امروز ({todayShamsi})
            </div>
            <div className="text-xl font-black text-emerald-600 dark:text-emerald-400 mt-1 tabular-nums">
              {summary.todayCount.toLocaleString("fa-IR")}
            </div>
          </div>
          <div className="w-10 h-10 rounded-xl bg-emerald-50 dark:bg-emerald-900/30 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
            <Activity size={19} />
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900/80 border border-gray-200/80 dark:border-slate-800 rounded-2xl p-3.5 shadow-xs flex items-center justify-between">
          <div>
            <div className="text-[11px] font-bold text-gray-500 dark:text-slate-400">کاربران فعال امروز</div>
            <div className="text-xl font-black text-sky-600 dark:text-sky-400 mt-1 tabular-nums">
              {summary.activeUsersToday.toLocaleString("fa-IR")} نفر
            </div>
          </div>
          <div className="w-10 h-10 rounded-xl bg-sky-50 dark:bg-sky-900/30 text-sky-600 dark:text-sky-400 flex items-center justify-center">
            <UserIcon size={19} />
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900/80 border border-gray-200/80 dark:border-slate-800 rounded-2xl p-3.5 shadow-xs flex items-center justify-between">
          <div>
            <div className="text-[11px] font-bold text-gray-500 dark:text-slate-400">رویدادهای حساس / مسدودی / حذف</div>
            <div className="text-xl font-black text-rose-600 dark:text-rose-400 mt-1 tabular-nums">
              {summary.sensitiveCount.toLocaleString("fa-IR")}
            </div>
          </div>
          <div className="w-10 h-10 rounded-xl bg-rose-50 dark:bg-rose-900/30 text-rose-600 dark:text-rose-400 flex items-center justify-center">
            <ShieldAlert size={19} />
          </div>
        </div>
      </div>

      {/* Filters Section */}
      <div className="bg-white dark:bg-slate-900/80 border border-gray-200/80 dark:border-slate-800 rounded-2xl p-4 shadow-xs space-y-3.5">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setShowFiltersMobile((prev) => !prev)}
            className="flex items-center gap-2 text-xs sm:text-sm font-black text-slate-700 dark:text-slate-200"
          >
            <Filter size={16} className="text-indigo-600" />
            فیلترهای جستجو و تفکیک تاریخچه
          </button>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={resetAllFilters}
              className="flex items-center gap-1 text-[11px] font-bold text-rose-600 hover:text-rose-700 bg-rose-50 dark:bg-rose-900/30 px-2.5 py-1 rounded-lg transition-colors"
            >
              <X size={13} />
              پاک کردن فیلترها
            </button>
          )}
        </div>

        {showFiltersMobile && (
          <div className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {/* Search Box */}
              <div className="relative">
                <Search size={15} className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400" />
                <input
                  type="text"
                  value={searchText}
                  onChange={(e) => setSearchText(e.target.value)}
                  placeholder="جستجو در کاربر، شماره رسید، جزئیات، IP..."
                  className="w-full pr-9 pl-3 py-2.5 text-xs bg-slate-50 dark:bg-slate-800/80 border border-gray-200 dark:border-slate-700 rounded-xl focus:outline-hidden focus:ring-2 focus:ring-indigo-500 text-slate-800 dark:text-slate-100"
                />
              </div>

              {/* User Filter */}
              <div>
                <select
                  value={selectedUserId}
                  onChange={(e) => {
                    setSelectedUserId(e.target.value);
                    setPageOffset(0);
                  }}
                  className="w-full px-3 py-2.5 text-xs bg-slate-50 dark:bg-slate-800/80 border border-gray-200 dark:border-slate-700 rounded-xl focus:outline-hidden focus:ring-2 focus:ring-indigo-500 text-slate-800 dark:text-slate-100 font-medium"
                >
                  <option value="">همه کاربران ({mergedUsers.length})</option>
                  {mergedUsers.map((u) => (
                    <option key={u.value} value={u.value}>
                      {u.label} — {u.sub}
                    </option>
                  ))}
                </select>
              </div>

              {/* Module Filter */}
              <div>
                <select
                  value={selectedModule}
                  onChange={(e) => {
                    setSelectedModule(e.target.value);
                    setPageOffset(0);
                  }}
                  className="w-full px-3 py-2.5 text-xs bg-slate-50 dark:bg-slate-800/80 border border-gray-200 dark:border-slate-700 rounded-xl focus:outline-hidden focus:ring-2 focus:ring-indigo-500 text-slate-800 dark:text-slate-100 font-medium"
                >
                  <option value="">همه بخش‌های نرم‌افزار</option>
                  {availableModules.map((m) => (
                    <option key={m.module} value={m.module}>
                      {m.label} ({m.count.toLocaleString("fa-IR")})
                    </option>
                  ))}
                </select>
              </div>

              {/* Action Category Filter */}
              <div>
                <select
                  value={selectedCategory}
                  onChange={(e) => {
                    setSelectedCategory(e.target.value);
                    setPageOffset(0);
                  }}
                  className="w-full px-3 py-2.5 text-xs bg-slate-50 dark:bg-slate-800/80 border border-gray-200 dark:border-slate-700 rounded-xl focus:outline-hidden focus:ring-2 focus:ring-indigo-500 text-slate-800 dark:text-slate-100 font-medium"
                >
                  <option value="">همه نوع عملیات</option>
                  <option value="auth">ورود و خروج</option>
                  <option value="create">ثبت جدید</option>
                  <option value="update">ویرایش</option>
                  <option value="approve">تایید و ثبت نهایی</option>
                  <option value="reject_cancel">رد و ابطال</option>
                  <option value="delete">حذف</option>
                  <option value="security_denied">مسدودی عدم دسترسی (۴۰۳)</option>
                  <option value="other">سایر عملیات</option>
                </select>
              </div>
            </div>

            {/* Date Range Row */}
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pt-2 border-t border-gray-100 dark:border-slate-800">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-bold text-gray-500 dark:text-slate-400 ml-1 flex items-center gap-1">
                  <Calendar size={13} /> بازه سریع:
                </span>
                {[
                  { id: "all", label: "همه" },
                  { id: "today", label: "امروز" },
                  { id: "7d", label: "۷ روز اخیر" },
                  { id: "30d", label: "۳۰ روز اخیر" },
                ].map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => applyDatePreset(p.id as any)}
                    className={`px-3 py-1.5 rounded-lg text-[11px] font-bold transition-all ${
                      datePreset === p.id
                        ? "bg-indigo-600 text-white shadow-xs"
                        : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700"
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-1.5">
                  <label className="text-[11px] font-bold text-gray-500 dark:text-slate-400">از تاریخ:</label>
                  <input
                    type="text"
                    dir="ltr"
                    placeholder="1405/09/01"
                    value={dateFrom}
                    onChange={(e) => {
                      setDateFrom(e.target.value);
                      setDatePreset("custom");
                      setPageOffset(0);
                    }}
                    className="w-28 px-2.5 py-1.5 text-xs font-mono text-center bg-slate-50 dark:bg-slate-800 border border-gray-200 dark:border-slate-700 rounded-lg focus:outline-hidden focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
                <div className="flex items-center gap-1.5">
                  <label className="text-[11px] font-bold text-gray-500 dark:text-slate-400">تا تاریخ:</label>
                  <input
                    type="text"
                    dir="ltr"
                    placeholder="1405/09/30"
                    value={dateTo}
                    onChange={(e) => {
                      setDateTo(e.target.value);
                      setDatePreset("custom");
                      setPageOffset(0);
                    }}
                    className="w-28 px-2.5 py-1.5 text-xs font-mono text-center bg-slate-50 dark:bg-slate-800 border border-gray-200 dark:border-slate-700 rounded-lg focus:outline-hidden focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
                <select
                  value={pageSize}
                  onChange={(e) => {
                    setPageSize(Number(e.target.value) || 100);
                    setPageOffset(0);
                  }}
                  className="px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-800 border border-gray-200 dark:border-slate-700 rounded-lg font-bold"
                  title="تعداد نمایش در هر صفحه"
                >
                  <option value={50}>۵۰ ردیف</option>
                  <option value={100}>۱۰۰ ردیف</option>
                  <option value={250}>۲۵۰ ردیف</option>
                  <option value={500}>۵۰۰ ردیف</option>
                </select>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Feedback & Errors */}
      {toastMsg && (
        <div className="bg-emerald-50 dark:bg-emerald-900/30 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 px-4 py-2.5 rounded-xl text-xs font-bold flex items-center gap-2">
          <CheckCircle2 size={16} />
          {toastMsg}
        </div>
      )}
      {errorMsg && (
        <div className="bg-rose-50 dark:bg-rose-900/30 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 px-4 py-3 rounded-xl text-xs font-bold flex items-center gap-2">
          <AlertTriangle size={16} />
          {errorMsg}
        </div>
      )}

      {/* Results Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs text-gray-500 dark:text-slate-400 font-bold">
        <div>
          نمایش{" "}
          <span className="text-slate-800 dark:text-white">
            {logs.length.toLocaleString("fa-IR")}
          </span>{" "}
          مورد از مجموع{" "}
          <span className="text-indigo-600 dark:text-indigo-400">
            {total.toLocaleString("fa-IR")}
          </span>{" "}
          رویداد یافت‌شده
        </div>
        <div>صفحه {currentPage.toLocaleString("fa-IR")} از {totalPages.toLocaleString("fa-IR")}</div>
      </div>

      {/* Loading / Empty States */}
      {loading && logs.length === 0 ? (
        <div className="bg-white dark:bg-slate-900/80 border border-gray-200 dark:border-slate-800 rounded-2xl p-12 flex flex-col items-center justify-center gap-3 text-center">
          <Loader2 size={28} className="animate-spin text-indigo-600" />
          <span className="text-xs font-bold text-gray-500">در حال بارگذاری تاریخچه فعالیت کاربران...</span>
        </div>
      ) : logs.length === 0 ? (
        <div className="bg-white dark:bg-slate-900/80 border border-dashed border-gray-300 dark:border-slate-700 rounded-2xl p-10 flex flex-col items-center justify-center gap-2 text-center">
          <History size={34} className="text-gray-300 dark:text-slate-600" />
          <p className="text-sm font-bold text-gray-600 dark:text-slate-300">
            هیچ رویدادی با فیلترهای انتخاب‌شده یافت نشد.
          </p>
          <p className="text-xs text-gray-400">
            رویدادهای جدید از این لحظه به صورت خودکار برای همه عملیات کاربران ثبت می‌شوند.
          </p>
        </div>
      ) : (
        <>
          {/* Desktop Web Table */}
          <div className="hidden md:block bg-white dark:bg-slate-900/85 border border-gray-200/90 dark:border-slate-800 rounded-2xl shadow-xs overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-right border-collapse">
                <thead>
                  <tr className="bg-slate-50 dark:bg-slate-800/90 border-b border-gray-200 dark:border-slate-700 text-[11px] font-black text-slate-600 dark:text-slate-300">
                    <th className="py-3 px-3.5 whitespace-nowrap">تاریخ و ساعت (ایران)</th>
                    <th className="py-3 px-3.5 whitespace-nowrap">کاربر انجام‌دهنده</th>
                    <th className="py-3 px-3.5 whitespace-nowrap">بخش / ماژول</th>
                    <th className="py-3 px-3.5">عملیات انجام‌شده</th>
                    <th className="py-3 px-3.5">جزئیات و شناسه</th>
                    <th className="py-3 px-3.5 whitespace-nowrap">پلتفرم / IP</th>
                    <th className="py-3 px-3 text-center whitespace-nowrap">بررسی</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 dark:divide-slate-800 text-xs">
                  {logs.map((row) => {
                    const meta = CATEGORY_META[row.actionCategory] || CATEGORY_META.other;
                    const CatIcon = meta.Icon;
                    const platInfo = PLATFORM_LABELS[row.platform || ""] || {
                      label: row.platform || "وب",
                      isMobile: false,
                    };
                    const isForbidden = row.statusCode === 403 || row.actionCategory === "security_denied";

                    return (
                      <tr
                        key={row.id}
                        onClick={() => setSelectedLog(row)}
                        className={`cursor-pointer transition-colors ${
                          isForbidden
                            ? "bg-red-50/60 dark:bg-red-950/20 hover:bg-red-100/60 dark:hover:bg-red-950/35"
                            : "hover:bg-slate-50/90 dark:hover:bg-slate-800/60"
                        }`}
                      >
                        <td className="py-2.5 px-3.5 whitespace-nowrap">
                          <div className="flex flex-col gap-0.5 font-mono" dir="ltr">
                            <span className="text-xs font-bold text-slate-800 dark:text-slate-100">
                              {row.shamsiDate}
                            </span>
                            <span className="text-[11px] text-indigo-600 dark:text-indigo-400 flex items-center gap-1 justify-end font-semibold">
                              {row.shamsiTime}
                              <Clock size={11} />
                            </span>
                          </div>
                        </td>

                        <td className="py-2.5 px-3.5 whitespace-nowrap">
                          <div className="flex flex-col">
                            <span className="font-bold text-slate-800 dark:text-slate-100">
                              {row.userFullName || "کاربر سیستم"}
                            </span>
                            <div className="flex items-center gap-1.5 text-[10px] text-gray-500 dark:text-slate-400 mt-0.5">
                              {row.username && <span dir="ltr">@{row.username}</span>}
                              {row.userRole && (
                                <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-bold">
                                  {formatRoleLabel(row.userRole, settings?.customRoles)}
                                </span>
                              )}
                            </div>
                          </div>
                        </td>

                        <td className="py-2.5 px-3.5 whitespace-nowrap">
                          <span className="inline-flex items-center px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-[11px] font-bold">
                            {row.moduleLabel || row.module}
                          </span>
                        </td>

                        <td className="py-2.5 px-3.5">
                          <div className="flex flex-col items-start gap-1">
                            <span
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[10px] font-bold ${meta.badgeClass}`}
                            >
                              <CatIcon size={11} />
                              {meta.label}
                            </span>
                            <span className="font-bold text-slate-700 dark:text-slate-200 leading-snug">
                              {row.actionLabel}
                            </span>
                          </div>
                        </td>

                        <td className="py-2.5 px-3.5 max-w-xs">
                          <div className="flex flex-col gap-0.5">
                            {row.targetId && (
                              <span
                                className="inline-block w-fit px-1.5 py-0.5 rounded bg-indigo-50 dark:bg-indigo-900/30 text-indigo-700 dark:text-indigo-300 font-mono text-[10px]"
                                dir="ltr"
                              >
                                #{row.targetId}
                              </span>
                            )}
                            {row.details ? (
                              <span className="text-[11px] text-gray-600 dark:text-slate-300 line-clamp-2">
                                {row.details}
                              </span>
                            ) : (
                              <span className="text-[11px] text-gray-400">—</span>
                            )}
                          </div>
                        </td>

                        <td className="py-2.5 px-3.5 whitespace-nowrap">
                          <div className="flex flex-col gap-0.5 text-[11px]">
                            <span className="inline-flex items-center gap-1 font-bold text-slate-700 dark:text-slate-300">
                              {platInfo.isMobile ? (
                                <Smartphone size={12} className="text-emerald-600" />
                              ) : row.platform?.includes("tauri") || row.platform?.includes("electron") ? (
                                <Monitor size={12} className="text-indigo-600" />
                              ) : (
                                <Globe size={12} className="text-sky-600" />
                              )}
                              {platInfo.label}
                            </span>
                            <span className="text-[10px] text-gray-400 font-mono" dir="ltr">
                              {row.ip || "-"}
                            </span>
                          </div>
                        </td>

                        <td className="py-2.5 px-3 text-center whitespace-nowrap">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedLog(row);
                            }}
                            className="p-1.5 rounded-lg text-indigo-600 hover:bg-indigo-50 dark:hover:bg-indigo-900/30 transition-colors"
                            title="مشاهده جزئیات کامل"
                          >
                            <Eye size={15} />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Mobile Web & Android Card View */}
          <div className="md:hidden space-y-2.5">
            {logs.map((row) => {
              const meta = CATEGORY_META[row.actionCategory] || CATEGORY_META.other;
              const CatIcon = meta.Icon;
              const platInfo = PLATFORM_LABELS[row.platform || ""] || {
                label: row.platform || "وب",
                isMobile: false,
              };
              const isForbidden = row.statusCode === 403 || row.actionCategory === "security_denied";

              return (
                <button
                  key={row.id}
                  type="button"
                  onClick={() => setSelectedLog(row)}
                  className={`w-full text-right rounded-2xl p-3.5 border shadow-xs transition-all space-y-2.5 ${
                    isForbidden
                      ? "bg-red-50/70 dark:bg-red-950/25 border-red-200 dark:border-red-900/50"
                      : "bg-white dark:bg-slate-900/85 border-gray-200/80 dark:border-slate-800"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[10px] font-bold ${meta.badgeClass}`}
                    >
                      <CatIcon size={11} />
                      {meta.label}
                    </span>
                    <div className="flex items-center gap-1.5 text-[11px] font-mono text-slate-600 dark:text-slate-300" dir="ltr">
                      <span className="font-bold">{row.shamsiDate}</span>
                      <span className="text-indigo-600 dark:text-indigo-400 font-bold">{row.shamsiTime}</span>
                    </div>
                  </div>

                  <div>
                    <div className="text-xs font-black text-slate-800 dark:text-white leading-snug">
                      {row.actionLabel}
                    </div>
                    <div className="text-[11px] text-indigo-600 dark:text-indigo-400 font-bold mt-0.5">
                      بخش: {row.moduleLabel || row.module}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-gray-100 dark:border-slate-800 text-[11px]">
                    <div className="flex items-center gap-1.5 text-slate-700 dark:text-slate-200 font-bold">
                      <UserIcon size={13} className="text-gray-400" />
                      <span>{row.userFullName || "کاربر"}</span>
                      {row.userRole && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-gray-500">
                          {formatRoleLabel(row.userRole, settings?.customRoles)}
                        </span>
                      )}
                    </div>
                    <span className="text-[10px] text-gray-500 flex items-center gap-1">
                      {platInfo.isMobile ? <Smartphone size={11} /> : <Monitor size={11} />}
                      {platInfo.label}
                    </span>
                  </div>

                  {row.details && (
                    <div className="text-[11px] text-gray-600 dark:text-slate-400 bg-slate-50 dark:bg-slate-800/60 px-2.5 py-1.5 rounded-lg line-clamp-2">
                      {row.details}
                    </div>
                  )}
                </button>
              );
            })}
          </div>

          {/* Pagination Footer */}
          {total > pageSize && (
            <div className="flex items-center justify-between gap-2 bg-white dark:bg-slate-900/80 border border-gray-200 dark:border-slate-800 rounded-2xl p-3">
              <button
                type="button"
                disabled={pageOffset === 0 || loading}
                onClick={() => setPageOffset(Math.max(0, pageOffset - pageSize))}
                className="flex items-center gap-1 px-3.5 py-2 rounded-xl text-xs font-bold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 disabled:opacity-40 transition-colors"
              >
                <ChevronRight size={15} />
                صفحه قبل
              </button>

              <span className="text-xs font-bold text-slate-600 dark:text-slate-300">
                صفحه {currentPage.toLocaleString("fa-IR")} از {totalPages.toLocaleString("fa-IR")}
              </span>

              <button
                type="button"
                disabled={pageOffset + pageSize >= total || loading}
                onClick={() => setPageOffset(pageOffset + pageSize)}
                className="flex items-center gap-1 px-3.5 py-2 rounded-xl text-xs font-bold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 disabled:opacity-40 transition-colors"
              >
                صفحه بعد
                <ChevronLeft size={15} />
              </button>
            </div>
          )}
        </>
      )}

      {/* Detail Inspection Modal */}
      {selectedLog && (
        <div
          className="fixed inset-0 z-[120] bg-black/55 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setSelectedLog(null)}
        >
          <div
            className="bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-700 rounded-2xl max-w-lg w-full p-5 shadow-2xl space-y-4 text-right max-h-[90vh] overflow-y-auto"
            dir="rtl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-gray-100 dark:border-slate-800 pb-3">
              <h4 className="text-sm sm:text-base font-black text-slate-800 dark:text-white flex items-center gap-2">
                <History size={18} className="text-indigo-600" />
                جزئیات کامل رویداد کاربر
              </h4>
              <button
                type="button"
                onClick={() => setSelectedLog(null)}
                className="p-1.5 rounded-lg text-gray-400 hover:text-gray-600 hover:bg-gray-100 dark:hover:bg-slate-800"
              >
                <X size={18} />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70">
                <div className="text-[10px] text-gray-400 font-bold">تاریخ شمسی و ساعت ایران</div>
                <div className="font-mono font-bold text-slate-800 dark:text-white mt-1" dir="ltr">
                  {selectedLog.shamsiDate} — {selectedLog.shamsiTime}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70">
                <div className="text-[10px] text-gray-400 font-bold">کاربر و نقش</div>
                <div className="font-bold text-slate-800 dark:text-white mt-1">
                  {selectedLog.userFullName}{" "}
                  {selectedLog.username ? `(@${selectedLog.username})` : ""}
                </div>
                <div className="text-[10px] text-indigo-600 dark:text-indigo-400 font-bold mt-0.5">
                  {formatRoleLabel(selectedLog.userRole, settings?.customRoles)}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70">
                <div className="text-[10px] text-gray-400 font-bold">بخش / ماژول</div>
                <div className="font-bold text-slate-800 dark:text-white mt-1">
                  {selectedLog.moduleLabel || selectedLog.module}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70">
                <div className="text-[10px] text-gray-400 font-bold">کد وضعیت و دسته‌بندی</div>
                <div className="font-bold text-slate-800 dark:text-white mt-1">
                  {CATEGORY_META[selectedLog.actionCategory]?.label || selectedLog.actionCategory} (HTTP {selectedLog.statusCode})
                </div>
              </div>
              <div className="sm:col-span-2 p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70">
                <div className="text-[10px] text-gray-400 font-bold">شرح عملیات انجام‌شده</div>
                <div className="font-bold text-slate-800 dark:text-white mt-1">
                  {selectedLog.actionLabel}
                </div>
              </div>
              {selectedLog.details && (
                <div className="sm:col-span-2 p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70">
                  <div className="text-[10px] text-gray-400 font-bold">توضیحات / جزئیات</div>
                  <div className="text-slate-700 dark:text-slate-200 mt-1 break-words leading-relaxed">
                    {selectedLog.details}
                  </div>
                </div>
              )}
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70">
                <div className="text-[10px] text-gray-400 font-bold">شناسه رکورد هدف</div>
                <div className="font-mono text-slate-700 dark:text-slate-300 mt-1" dir="ltr">
                  {selectedLog.targetId || "—"}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70">
                <div className="text-[10px] text-gray-400 font-bold">پلتفرم و آدرس IP</div>
                <div className="font-mono text-slate-700 dark:text-slate-300 mt-1" dir="ltr">
                  {PLATFORM_LABELS[selectedLog.platform || ""]?.label || selectedLog.platform || "web"} | {selectedLog.ip || "-"}
                </div>
              </div>
              <div className="sm:col-span-2 p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70">
                <div className="text-[10px] text-gray-400 font-bold">مسیر سرور و شناسه زمان دقیق</div>
                <div className="font-mono text-[11px] text-slate-600 dark:text-slate-400 mt-1 break-all" dir="ltr">
                  {selectedLog.method} {selectedLog.path} — {selectedLog.isoTimestamp}
                </div>
              </div>
            </div>

            <div className="flex justify-end pt-2">
              <button
                type="button"
                onClick={() => setSelectedLog(null)}
                className="px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold transition-colors"
              >
                بستن
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Admin Prune Confirmation Modal */}
      {pruneModalOpen && isAdmin && (
        <div
          className="fixed inset-0 z-[120] bg-black/55 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => !pruning && setPruneModalOpen(false)}
        >
          <div
            className="bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-700 rounded-2xl max-w-md w-full p-5 shadow-2xl space-y-4 text-right"
            dir="rtl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-2.5 text-rose-600">
              <AlertTriangle size={22} />
              <h4 className="text-base font-black">مدیریت و پاکسازی تاریخچه فعالیت</h4>
            </div>
            <p className="text-xs text-gray-600 dark:text-slate-300 leading-relaxed">
              لطفاً بازه پاکسازی تاریخچه را انتخاب کنید. این عملیات غیرقابل بازگشت است و خود عملیات پاکسازی نیز در گزارش ممیزی ثبت خواهد شد.
            </p>
            <div className="space-y-2">
              {[
                { days: 90, label: "نگهداری ۹۰ روز اخیر (حذف موارد قدیمی‌تر از ۳ ماه)" },
                { days: 30, label: "نگهداری ۳۰ روز اخیر (حذف موارد قدیمی‌تر از ۱ ماه)" },
                { days: 0, label: "حذف کامل تمامی سوابق تاریخچه تا این لحظه" },
              ].map((opt) => (
                <label
                  key={opt.days}
                  className={`flex items-center gap-2.5 p-3 rounded-xl border cursor-pointer text-xs font-bold transition-colors ${
                    pruneKeepDays === opt.days
                      ? "border-rose-500 bg-rose-50/70 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300"
                      : "border-gray-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
                  }`}
                >
                  <input
                    type="radio"
                    name="pruneKeepDays"
                    checked={pruneKeepDays === opt.days}
                    onChange={() => setPruneKeepDays(opt.days)}
                    className="accent-rose-600"
                  />
                  <span>{opt.label}</span>
                </label>
              ))}
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-gray-100 dark:border-slate-800">
              <button
                type="button"
                disabled={pruning}
                onClick={() => setPruneModalOpen(false)}
                className="px-4 py-2 rounded-xl bg-gray-100 dark:bg-slate-800 text-gray-700 dark:text-slate-300 text-xs font-bold hover:bg-gray-200"
              >
                انصراف
              </button>
              <button
                type="button"
                disabled={pruning}
                onClick={handleConfirmPrune}
                className="flex items-center gap-1.5 px-5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold disabled:opacity-50"
              >
                {pruning ? <Loader2 size={14} className="animate-spin" /> : <Trash2 size={14} />}
                تایید و پاکسازی
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default UserActivityHistoryPanel;
