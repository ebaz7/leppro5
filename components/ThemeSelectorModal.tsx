import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { X, Check, Sparkles, LayoutGrid, Box, Feather, Zap, Image, Layers, Moon, Sun } from 'lucide-react';
import { ThemeAppearanceControls } from './ThemeAppearanceControls';

export type AppThemeMode = 'light-aurora' | 'theme-bento' | 'theme-claymorphism' | 'theme-skeuomorphism' | 'theme-minimalism' | 'theme-maximalism' | 'theme-gold-noir' | 'theme-frosted-lime';

interface ThemeSelectorModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentTheme: string;
  onSelectTheme: (theme: AppThemeMode) => void;
  isDarkMode?: boolean;
  onToggleDarkMode?: () => void;
}

export const THEME_OPTIONS: { id: AppThemeMode; name: string; desc: string; icon: any; badge: string; bgGradient: string; borderStyle: string }[] = [
  {
    id: 'theme-frosted-lime',
    name: 'شیشه مات دودی و لیمویی (Frosted Glass Lime)',
    desc: 'سایدبار و پنل‌های شیشه‌ای مات دودی با حاشیه نورانی، کپسول شناور و رنگ تاکیدی سبز لیمویی (الهام‌گرفته از Glass Sidebar UI)',
    icon: Zap,
    badge: 'جدید',
    bgGradient: 'from-[#2f2924] via-[#1c1815] to-[#12100e]',
    borderStyle: 'border-white/25 backdrop-blur-xl shadow-[0_12px_28px_rgba(0,0,0,0.55),inset_0_1px_0_rgba(255,255,255,0.22)] ring-1 ring-[#b7e835]/50',
  },
  {
    id: 'theme-gold-noir',
    name: 'طلایی و مشکی لوکس (Gold & Noir)',
    desc: 'پوسته باشکوه مشکی و طلایی متالیک سازمانی با کنتراست فوق‌العاده و خوانایی بی‌نظیر',
    icon: Sparkles,
    badge: 'جدید و محبوب',
    bgGradient: 'from-amber-400 via-amber-600 to-slate-950',
    borderStyle: 'border-amber-400/40 shadow-xl bg-slate-950 text-amber-300 font-bold',
  },
  {
    id: 'light-aurora',
    name: 'شیشه‌ای (Glassmorphism)',
    desc: 'پوسته ترنسپرنت شیشه‌ای مدرن با بلور و گرادیان‌های اورورا (پیش‌فرض با پس‌زمینه فعال)',
    icon: Sparkles,
    badge: 'دیفالت',
    bgGradient: 'from-purple-500/20 via-pink-500/20 to-blue-500/20',
    borderStyle: 'border-white/40 backdrop-blur-md shadow-lg',
  },
  {
    id: 'theme-bento',
    name: 'بنتو گرید (Bento Grid)',
    desc: 'پوسته مدرن بنتو با کارت‌های مجزا، پس‌زمینه نیلی تیره، کنتراست بالا و لبه‌های گرد',
    icon: LayoutGrid,
    badge: 'مدرن',
    bgGradient: 'from-slate-900 via-indigo-950 to-slate-900',
    borderStyle: 'border-indigo-500/30 shadow-xl text-white',
  },
  {
    id: 'theme-claymorphism',
    name: 'سفالی ۳ بعدی (Claymorphism)',
    desc: 'پوسته حجیم خمیری با سایه‌های نرم پافی و رنگ‌های پاستلی شاد',
    icon: Box,
    badge: 'سه‌بعدی',
    bgGradient: 'from-purple-100 via-indigo-100 to-blue-100',
    borderStyle: 'border-white shadow-[6px_6px_12px_rgba(163,177,198,0.5),-6px_-6px_12px_rgba(255,255,255,0.8)] rounded-2xl',
  },
  {
    id: 'theme-skeuomorphism',
    name: 'واقع‌گرایانه (Skeuomorphism)',
    desc: 'پوسته کلاسیک واقع‌گرایانه با دکمه‌های برجسته، افکت‌های نوری بیول و حس ملموس',
    icon: Layers,
    badge: 'برجسته',
    bgGradient: 'from-gray-200 via-slate-300 to-zinc-200',
    borderStyle: 'border-white/90 shadow-[inset_0_1px_2px_rgba(255,255,255,1),0_6px_12px_rgba(0,0,0,0.15)] bg-gradient-to-b from-gray-100 to-gray-300 text-slate-800',
  },
  {
    id: 'theme-minimalism',
    name: 'مینیمالیسم (Minimalism)',
    desc: 'پوسته بسیار ساده، تمیز و خلوت با خطوط ظریف و فضای تنفس زیاد',
    icon: Feather,
    badge: 'خلوت',
    bgGradient: 'from-gray-50 to-slate-100',
    borderStyle: 'border-gray-300 shadow-sm rounded-lg',
  },
  {
    id: 'theme-maximalism',
    name: 'ماکسیمالیسم / نئوبروتالیسم (Maximalism)',
    desc: 'پوسته پرانرژی با خطوط مشکی ضخیم، رنگ‌های نیون زنده و سایه پاپ-آرت',
    icon: Zap,
    badge: 'پاپ‌آرت',
    bgGradient: 'from-yellow-200 via-lime-200 to-amber-200',
    borderStyle: 'border-2 border-black shadow-[4px_4px_0px_#000] bg-[#dfff00] text-black font-black',
  },
];

export const ThemeSelectorModal: React.FC<ThemeSelectorModalProps> = ({
  isOpen,
  onClose,
  currentTheme,
  onSelectTheme,
  isDarkMode = false,
  onToggleDarkMode,
}) => {
  const [bgEnabled, setBgEnabled] = useState<boolean>(() => {
    const saved = localStorage.getItem('app_enable_bg_image');
    if (saved === 'true') return true;
    if (saved === 'false') return false;
    return currentTheme === 'light-aurora';
  });

  const [lowSpecMode, setLowSpecMode] = useState<boolean>(() => {
    return localStorage.getItem('app_low_spec_mode') === 'true';
  });

  const [fontScale, setFontScale] = useState<number>(() => {
    const saved = Number(localStorage.getItem('app_font_scale') || '100');
    return Number.isFinite(saved) && saved >= 85 && saved <= 135 ? saved : 100;
  });

  useEffect(() => {
    if (isOpen) {
      const originalOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';

      const saved = localStorage.getItem('app_enable_bg_image');
      if (saved === 'true') {
        setBgEnabled(true);
      } else if (saved === 'false') {
        setBgEnabled(false);
      } else {
        setBgEnabled(currentTheme === 'light-aurora');
      }
      setLowSpecMode(localStorage.getItem('app_low_spec_mode') === 'true');
      const savedScale = Number(localStorage.getItem('app_font_scale') || '100');
      setFontScale(Number.isFinite(savedScale) && savedScale >= 85 && savedScale <= 135 ? savedScale : 100);

      return () => {
        document.body.style.overflow = originalOverflow;
      };
    }
  }, [isOpen, currentTheme]);

  if (!isOpen) return null;

  const applyFontScale = (nextScale: number) => {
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

  const handleToggleLowSpec = () => {
    const newValue = !lowSpecMode;
    setLowSpecMode(newValue);
    localStorage.setItem('app_low_spec_mode', String(newValue));
    if (newValue) {
      document.documentElement.classList.add('low-spec-mode');
    } else {
      document.documentElement.classList.remove('low-spec-mode');
    }
    window.dispatchEvent(new CustomEvent('APP_LOW_SPEC_MODE_CHANGED', { detail: newValue }));
  };

  const handleToggleBg = () => {
    const newValue = !bgEnabled;
    setBgEnabled(newValue);
    localStorage.setItem('app_enable_bg_image', newValue ? 'true' : 'false');
    window.dispatchEvent(new Event('APP_THEME_BG_CHANGED'));
  };

  const handleSelectThemeOption = (themeId: AppThemeMode) => {
    onSelectTheme(themeId);
    // If user hasn't explicitly set bg_image preference, default it according to theme rule
    const saved = localStorage.getItem('app_enable_bg_image');
    if (!saved) {
      // Auto logic: only light-aurora gets bg image by default
      const autoBg = themeId === 'light-aurora';
      setBgEnabled(autoBg);
    }
    window.dispatchEvent(new Event('APP_THEME_BG_CHANGED'));
    onClose();
  };

  const modalContent = (
    <div 
      className="fixed inset-0 z-[9999999] flex items-center justify-center p-2 sm:p-4 bg-black/65 backdrop-blur-md animate-fadeIn" 
      dir="rtl"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div 
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl sm:rounded-3xl max-w-3xl w-full max-h-[90vh] overflow-hidden flex flex-col shadow-2xl transform transition-all"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="p-4 sm:p-5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between bg-slate-50/70 dark:bg-slate-800/70 shrink-0">
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-blue-600 text-white rounded-2xl shadow-md shrink-0">
              <Sparkles size={22} />
            </div>
            <div>
              <h3 className="text-base sm:text-lg font-black text-slate-900 dark:text-white">انتخاب پوسته و تنظیمات خوانایی و ظاهر (UI Style)</h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">پوسته، بلر پس‌زمینه، شفافیت شیشه‌ها، کنتراست، رنگ‌ولعاب و رنگ متن‌ها را شخصی‌سازی کنید</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-2 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-500 rounded-full transition-colors cursor-pointer"
          >
            <X size={20} />
          </button>
        </div>

        {/* Options & Settings */}
        <div className="p-5 overflow-y-auto space-y-4 flex-1 custom-scrollbar">
          {/* Global Font Size & Readability Control (Web + Mobile + Android) */}
          <div className="p-4 bg-emerald-500/10 dark:bg-emerald-500/15 rounded-2xl border border-emerald-500/30 flex flex-col gap-3 shadow-sm">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div>
                <span className="font-black text-sm text-slate-900 dark:text-white flex items-center gap-2">
                  <span>اندازه فونت و اعداد کل برنامه (وب، موبایل و اندروید)</span>
                  <span className="px-2 py-0.5 rounded-lg bg-emerald-600 text-white text-xs font-mono">{fontScale}%</span>
                </span>
                <span className="text-[11px] text-slate-600 dark:text-slate-300 block mt-0.5">
                  تغییر فوری اندازه نوشته‌ها، اعداد حسابداری، جداول و منوها برای جلوگیری از خستگی چشم
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => applyFontScale(fontScale - 5)}
                  className="px-3 py-1.5 rounded-xl bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-white font-black text-xs hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer"
                  title="کوچک‌تر کردن فونت (-۵٪)"
                >
                  A- کوچک‌تر
                </button>
                <button
                  type="button"
                  onClick={() => applyFontScale(100)}
                  className="px-2.5 py-1.5 rounded-xl bg-slate-200/80 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-bold text-[11px] hover:bg-slate-300 cursor-pointer"
                  title="بازگشت به اندازه استاندارد ۱۰۰٪"
                >
                  ۱۰۰٪
                </button>
                <button
                  type="button"
                  onClick={() => applyFontScale(fontScale + 5)}
                  className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-black text-xs shadow-sm cursor-pointer"
                  title="بزرگ‌تر کردن فونت (+۵٪)"
                >
                  A+ بزرگ‌تر
                </button>
              </div>
            </div>
            <div className="grid grid-cols-4 gap-2">
              {[
                { value: 92, label: 'فشرده (۹۲٪)' },
                { value: 100, label: 'استاندارد (۱۰۰٪)' },
                { value: 110, label: 'راحت و خوانا (۱۱۰٪)' },
                { value: 120, label: 'بزرگ (۱۲۰٪)' },
              ].map((preset) => (
                <button
                  key={preset.value}
                  type="button"
                  onClick={() => applyFontScale(preset.value)}
                  className={`py-2 px-2 rounded-xl text-xs font-black border transition-all cursor-pointer ${
                    fontScale === preset.value
                      ? 'bg-emerald-600 text-white border-emerald-500 shadow-sm'
                      : 'bg-white/90 dark:bg-slate-900/90 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:border-emerald-400'
                  }`}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          {/* Theme Appearance & Readability Sliders (Blur, Glass Opacity, Contrast, Vibrancy, Text Tone) */}
          <ThemeAppearanceControls compact isDarkMode={isDarkMode} lowSpecMode={lowSpecMode} />

          {/* Quick Environment Toggles (Organized Grid) */}
          <div className="space-y-2.5">
            <div className="text-xs font-black text-slate-700 dark:text-slate-200 px-1">حالت‌های نمایش و عملکرد</div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {/* Dark Mode Toggle */}
              {onToggleDarkMode && (
                <div className="p-3.5 bg-slate-100/80 dark:bg-slate-800/60 rounded-2xl border border-slate-200 dark:border-slate-700/60 flex items-center justify-between gap-3 shadow-sm">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="p-2 bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 rounded-xl shrink-0">
                      {isDarkMode ? <Moon size={18} /> : <Sun size={18} />}
                    </div>
                    <div className="min-w-0">
                      <span className="font-bold text-xs sm:text-sm text-slate-900 dark:text-white block">حالت شب / دارک مود</span>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400 block mt-0.5 truncate">
                        {isDarkMode ? 'دارک حرفه‌ای فعال است' : 'حالت روشن (Light Mode)'}
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={onToggleDarkMode}
                    className={`w-11 h-6 rounded-full transition-colors relative p-0.5 shrink-0 cursor-pointer ${isDarkMode ? 'bg-indigo-600' : 'bg-slate-300 dark:bg-slate-700'}`}
                  >
                    <div className={`w-5 h-5 rounded-full bg-white shadow-md transform transition-transform ${isDarkMode ? 'translate-x-0' : '-translate-x-5'}`} />
                  </button>
                </div>
              )}

              {/* Background Wallpaper Toggle */}
              <div className="p-3.5 bg-slate-100/80 dark:bg-slate-800/60 rounded-2xl border border-slate-200 dark:border-slate-700/60 flex items-center justify-between gap-3 shadow-sm">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="p-2 bg-purple-500/15 text-purple-600 dark:text-purple-400 rounded-xl shrink-0">
                    <Image size={18} />
                  </div>
                  <div className="min-w-0">
                    <span className="font-bold text-xs sm:text-sm text-slate-900 dark:text-white block">پس‌زمینه گرافیکی</span>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400 block mt-0.5 truncate">
                      {bgEnabled ? 'والپیپر و نورپردازی فعال' : 'پس‌زمینه ساده و تک‌رنگ'}
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleToggleBg}
                  className={`w-11 h-6 rounded-full transition-colors relative p-0.5 shrink-0 cursor-pointer ${bgEnabled ? 'bg-blue-600' : 'bg-slate-300 dark:bg-slate-700'}`}
                >
                  <div className={`w-5 h-5 rounded-full bg-white shadow-md transform transition-transform ${bgEnabled ? 'translate-x-0' : '-translate-x-5'}`} />
                </button>
              </div>
            </div>

            {/* Low-Spec / Ultra-Performance Mode Toggle */}
            <div className={`p-3.5 rounded-2xl border transition-all flex items-center justify-between gap-3 shadow-sm ${
              lowSpecMode 
                ? 'bg-amber-500/10 border-amber-500/30 dark:bg-amber-950/20 dark:border-amber-700/40' 
                : 'bg-slate-100/80 dark:bg-slate-800/60 border-slate-200 dark:border-slate-700/60'
            }`}>
              <div className="flex items-center gap-3 min-w-0">
                <div className={`p-2 rounded-xl shrink-0 ${
                  lowSpecMode 
                    ? 'bg-amber-500 text-white shadow-sm' 
                    : 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
                }`}>
                  <Zap size={18} className={lowSpecMode ? 'fill-white' : ''} />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-bold text-xs sm:text-sm text-slate-900 dark:text-white block">حالت سیستم‌های ضعیف (حذف کامل لگ)</span>
                    {lowSpecMode && (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-amber-500/20 text-amber-700 dark:text-amber-300">
                        فعال (حداکثر سرعت)
                      </span>
                    )}
                  </div>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400 block mt-0.5 leading-relaxed">
                    حذف افکت‌های بلور سنگین و انیمیشن‌ها جهت عملکرد فوق‌العاده روان روی دستگاه‌های ضعیف
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={handleToggleLowSpec}
                className={`w-11 h-6 rounded-full transition-colors relative p-0.5 shrink-0 cursor-pointer ${lowSpecMode ? 'bg-amber-500' : 'bg-slate-300 dark:bg-slate-700'}`}
                title="فعال‌سازی یا غیرفعال‌سازی حالت سیستم ضعیف"
              >
                <div className={`w-5 h-5 rounded-full bg-white shadow-md transform transition-transform ${lowSpecMode ? 'translate-x-0' : '-translate-x-5'}`} />
              </button>
            </div>
          </div>

          {/* Theme List Section */}
          <div className="space-y-2.5 pt-1">
            <div className="text-xs font-black text-slate-700 dark:text-slate-200 px-1">انتخاب پوسته سیستم (۸ سبک طراحی)</div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {THEME_OPTIONS.map((theme) => {
                const Icon = theme.icon;
                const isSelected = currentTheme === theme.id;

                return (
                  <div
                    key={theme.id}
                    onClick={() => handleSelectThemeOption(theme.id)}
                    className={`group relative p-3.5 rounded-2xl cursor-pointer transition-all duration-200 border-2 flex items-center justify-between gap-3 ${
                      isSelected
                        ? 'border-blue-600 bg-blue-50/50 dark:bg-blue-900/20 shadow-md ring-2 ring-blue-600/30'
                        : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 bg-white dark:bg-slate-900'
                    }`}
                  >
                    <div className="flex items-start gap-3 flex-1 min-w-0">
                      {/* Theme Badge Visual Preview */}
                      <div className={`w-12 h-12 rounded-2xl flex items-center justify-center bg-gradient-to-br ${theme.bgGradient} ${theme.borderStyle} shrink-0 relative overflow-hidden`}>
                        {theme.id === 'theme-frosted-lime' ? (
                          <div className="w-7 h-7 rounded-full bg-[#b7e835] flex items-center justify-center shadow-[0_0_14px_rgba(183,232,53,0.65)]">
                            <Icon size={16} className="text-[#11130e] fill-[#11130e]" />
                          </div>
                        ) : (
                          <Icon size={20} className={theme.id === 'theme-maximalism' ? 'text-black' : theme.id === 'theme-bento' ? 'text-indigo-400' : 'text-slate-800 dark:text-white'} />
                        )}
                      </div>

                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <h4 className="font-bold text-slate-900 dark:text-white text-xs sm:text-sm truncate">{theme.name}</h4>
                          <span className="text-[10px] font-extrabold px-1.5 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 shrink-0">
                            {theme.badge}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 leading-relaxed line-clamp-2">{theme.desc}</p>
                      </div>
                    </div>

                    {/* Selected Checkmark */}
                    <div className={`w-7 h-7 rounded-full flex items-center justify-center border-2 transition-all shrink-0 ${
                      isSelected ? 'bg-blue-600 border-blue-600 text-white' : 'border-slate-300 dark:border-slate-700 text-transparent'
                    }`}>
                      <Check size={14} strokeWidth={3} />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="p-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/80 flex items-center justify-between shrink-0">
          <span className="text-xs text-slate-500">تغییرات بلافاصله ذخیره می‌شود.</span>
          <button
            onClick={onClose}
            className="px-5 py-2.5 bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 font-bold rounded-xl text-xs hover:opacity-90 transition-opacity"
          >
            تایید و بستن
          </button>
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
};

