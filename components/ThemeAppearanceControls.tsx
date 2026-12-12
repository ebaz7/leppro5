import React, { useEffect, useState } from 'react';
import { Contrast, Droplets, Eye, Palette, RotateCcw, Sliders, Sparkles, Type } from 'lucide-react';
import {
  DEFAULT_THEME_APPEARANCE,
  THEME_APPEARANCE_EVENT,
  THEME_APPEARANCE_PRESETS,
  ThemeAppearanceSettings,
  applyThemeAppearanceToRoot,
  getThemeAppearanceSettings,
  isThemeAppearanceCustomized,
  resetThemeAppearanceSettings,
  saveThemeAppearanceSettings,
} from '../services/themeAppearance';

interface ThemeAppearanceControlsProps {
  compact?: boolean;
  isDarkMode?: boolean;
  lowSpecMode?: boolean;
}

export const ThemeAppearanceControls: React.FC<ThemeAppearanceControlsProps> = ({
  compact = false,
  isDarkMode,
  lowSpecMode,
}) => {
  const [settings, setSettings] = useState<ThemeAppearanceSettings>(() => getThemeAppearanceSettings());

  useEffect(() => {
    const sync = () => {
      setSettings(getThemeAppearanceSettings());
    };
    window.addEventListener(THEME_APPEARANCE_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(THEME_APPEARANCE_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  const updateField = <K extends keyof ThemeAppearanceSettings>(key: K, value: number) => {
    const saved = saveThemeAppearanceSettings({ [key]: value }, { isDarkMode, lowSpecMode });
    setSettings(saved);
  };

  const applyPreset = (presetSettings: ThemeAppearanceSettings) => {
    const saved = saveThemeAppearanceSettings(presetSettings, { isDarkMode, lowSpecMode });
    setSettings(saved);
  };

  const handleReset = () => {
    const fresh = resetThemeAppearanceSettings({ isDarkMode, lowSpecMode });
    setSettings(fresh);
  };

  const getTextToneLabel = (tone: number) => {
    if (tone <= -60) return 'خیلی تیره و پررنگ';
    if (tone <= -10) return 'تیره‌تر (خواناتر)';
    if (tone >= 60) return 'خیلی روشن';
    if (tone >= 10) return 'روشن‌تر (ملایم)';
    return 'استاندارد پیش‌فرض';
  };

  const customized = isThemeAppearanceCustomized(settings);

  return (
    <div
      className={`rounded-2xl border border-indigo-500/25 bg-gradient-to-br from-slate-50/90 via-indigo-50/40 to-cyan-50/40 dark:from-slate-900/90 dark:via-indigo-950/25 dark:to-slate-900/80 shadow-sm ${
        compact ? 'p-3.5 sm:p-4 space-y-3.5' : 'p-5 space-y-5'
      }`}
      dir="rtl"
    >
      {/* Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 border-b border-slate-200/80 dark:border-slate-800 pb-3">
        <div className="flex items-start sm:items-center gap-2.5">
          <div className="p-2 rounded-xl bg-indigo-600 text-white shadow-sm shrink-0">
            <Sliders size={18} />
          </div>
          <div>
            <h4 className="font-black text-xs sm:text-sm text-slate-900 dark:text-white flex items-center gap-2 flex-wrap">
              <span>تنظیم دقیق بلر، شفافیت شیشه، کنتراست، رنگ و متن</span>
              {customized && (
                <span className="px-2 py-0.5 rounded-md bg-indigo-600/15 text-indigo-700 dark:text-indigo-300 text-[10px] font-bold">
                  شخصی‌سازی شده
                </span>
              )}
            </h4>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
              تغییرات بلافاصله روی وب دسکتاپ، موبایل و اندروید اعمال می‌شوند (صفحات چاپ سفید و دکمه‌های اصلی محفوظ می‌مانند)
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={handleReset}
          disabled={!customized}
          className="self-end sm:self-center inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[11px] font-bold border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-45 transition-all cursor-pointer shrink-0"
        >
          <RotateCcw size={13} />
          بازگشت به پیش‌فرض
        </button>
      </div>

      {lowSpecMode && (
        <div className="px-3 py-2 rounded-xl bg-amber-500/15 border border-amber-500/30 text-[11px] font-bold text-amber-800 dark:text-amber-300">
          حالت سیستم ضعیف فعال است؛ افکت‌های بلور برای سرعت بالا موقتاً صفر شده‌اند، اما کنتراست، رنگ‌ولعاب و تیرگی/روشنی متن همچنان فعال هستند.
        </div>
      )}

      {/* Quick Presets */}
      <div className="space-y-1.5">
        <div className="text-[11px] font-bold text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
          <Sparkles size={13} className="text-indigo-500" />
          <span>حالت‌های آماده خوانایی و ظاهر:</span>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {THEME_APPEARANCE_PRESETS.map((preset) => {
            const isActive =
              settings.backdropBlurPx === preset.settings.backdropBlurPx &&
              settings.glassBlurPx === preset.settings.glassBlurPx &&
              settings.glassOpacityPct === preset.settings.glassOpacityPct &&
              settings.contrastPct === preset.settings.contrastPct &&
              settings.vibrancyPct === preset.settings.vibrancyPct &&
              settings.textTone === preset.settings.textTone;

            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => applyPreset(preset.settings)}
                className={`p-2 rounded-xl border text-right transition-all cursor-pointer ${
                  isActive
                    ? 'bg-indigo-600 text-white border-indigo-500 shadow-sm'
                    : 'bg-white/90 dark:bg-slate-900/80 text-slate-800 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:border-indigo-400'
                }`}
              >
                <div className="text-[11px] font-black leading-tight">{preset.label}</div>
                {!compact && (
                  <div className={`text-[10px] mt-0.5 leading-snug ${isActive ? 'text-indigo-100' : 'text-slate-500 dark:text-slate-400'}`}>
                    {preset.desc}
                  </div>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* 6 Organized Control Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {/* 1. Backdrop Blur */}
        <div className="p-3 rounded-xl bg-white/85 dark:bg-slate-900/80 border border-slate-200/80 dark:border-slate-800 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <label className="text-xs font-extrabold text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
              <Droplets size={14} className="text-sky-500 shrink-0" />
              <span>بلر پس‌زمینه (بک‌گراند)</span>
            </label>
            <span className="px-2 py-0.5 rounded-md bg-sky-500/15 text-sky-700 dark:text-sky-300 text-[11px] font-mono font-bold" dir="ltr">
              {settings.backdropBlurPx}px
            </span>
          </div>
          <input
            type="range"
            min={0}
            max={32}
            step={1}
            value={settings.backdropBlurPx}
            onChange={(e) => updateField('backdropBlurPx', Number(e.target.value))}
            className="w-full accent-sky-600 cursor-pointer"
          />
          <div className="flex justify-between text-[10px] text-slate-400">
            <span>بدون بلر (۰)</span>
            <span>پیش‌فرض ({DEFAULT_THEME_APPEARANCE.backdropBlurPx}px)</span>
            <span>مات عمیق (۳۲)</span>
          </div>
        </div>

        {/* 2. Glass Panel Blur */}
        <div className="p-3 rounded-xl bg-white/85 dark:bg-slate-900/80 border border-slate-200/80 dark:border-slate-800 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <label className="text-xs font-extrabold text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
              <Sparkles size={14} className="text-indigo-500 shrink-0" />
              <span>بلر شیشه‌ها و پنل‌ها</span>
            </label>
            <span className="px-2 py-0.5 rounded-md bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 text-[11px] font-mono font-bold" dir="ltr">
              {settings.glassBlurPx}px
            </span>
          </div>
          <input
            type="range"
            min={0}
            max={28}
            step={1}
            value={settings.glassBlurPx}
            onChange={(e) => updateField('glassBlurPx', Number(e.target.value))}
            className="w-full accent-indigo-600 cursor-pointer"
          />
          <div className="flex justify-between text-[10px] text-slate-400">
            <span>ساده (۰)</span>
            <span>پیش‌فرض ({DEFAULT_THEME_APPEARANCE.glassBlurPx}px)</span>
            <span>شیشه خیلی مات (۲۸)</span>
          </div>
        </div>

        {/* 3. Glass Opacity */}
        <div className="p-3 rounded-xl bg-white/85 dark:bg-slate-900/80 border border-slate-200/80 dark:border-slate-800 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <label className="text-xs font-extrabold text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
              <Eye size={14} className="text-teal-500 shrink-0" />
              <span>تراکم و شفافیت شیشه‌ها</span>
            </label>
            <span className="px-2 py-0.5 rounded-md bg-teal-500/15 text-teal-700 dark:text-teal-300 text-[11px] font-mono font-bold" dir="ltr">
              {settings.glassOpacityPct}%
            </span>
          </div>
          <input
            type="range"
            min={35}
            max={100}
            step={1}
            value={settings.glassOpacityPct}
            onChange={(e) => updateField('glassOpacityPct', Number(e.target.value))}
            className="w-full accent-teal-600 cursor-pointer"
          />
          <div className="flex justify-between text-[10px] text-slate-400">
            <span>شفاف شیشه‌ای (۳۵٪)</span>
            <span>استاندارد (۸۸٪)</span>
            <span>کاملاً توپر (۱۰۰٪)</span>
          </div>
        </div>

        {/* 4. Contrast */}
        <div className="p-3 rounded-xl bg-white/85 dark:bg-slate-900/80 border border-slate-200/80 dark:border-slate-800 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <label className="text-xs font-extrabold text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
              <Contrast size={14} className="text-amber-500 shrink-0" />
              <span>کنتراست و تفکیک کادرها</span>
            </label>
            <span className="px-2 py-0.5 rounded-md bg-amber-500/15 text-amber-700 dark:text-amber-300 text-[11px] font-mono font-bold" dir="ltr">
              {settings.contrastPct}%
            </span>
          </div>
          <input
            type="range"
            min={85}
            max={135}
            step={1}
            value={settings.contrastPct}
            onChange={(e) => updateField('contrastPct', Number(e.target.value))}
            className="w-full accent-amber-600 cursor-pointer"
          />
          <div className="flex justify-between text-[10px] text-slate-400">
            <span>ملایم (۸۵٪)</span>
            <span>استاندارد (۱۰۰٪)</span>
            <span>وضوح قوی (۱۳۵٪)</span>
          </div>
        </div>

        {/* 5. Vibrancy / Color Saturation */}
        <div className="p-3 rounded-xl bg-white/85 dark:bg-slate-900/80 border border-slate-200/80 dark:border-slate-800 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <label className="text-xs font-extrabold text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
              <Palette size={14} className="text-pink-500 shrink-0" />
              <span>رنگ و لعاب تم‌ها</span>
            </label>
            <span className="px-2 py-0.5 rounded-md bg-pink-500/15 text-pink-700 dark:text-pink-300 text-[11px] font-mono font-bold" dir="ltr">
              {settings.vibrancyPct}%
            </span>
          </div>
          <input
            type="range"
            min={65}
            max={160}
            step={1}
            value={settings.vibrancyPct}
            onChange={(e) => updateField('vibrancyPct', Number(e.target.value))}
            className="w-full accent-pink-600 cursor-pointer"
          />
          <div className="flex justify-between text-[10px] text-slate-400">
            <span>آرام و کم‌رنگ (۶۵٪)</span>
            <span>نرمال (۱۰۰٪)</span>
            <span>زنده و پررنگ (۱۶۰٪)</span>
          </div>
        </div>

        {/* 6. Text Tone (Darker <-> Lighter) */}
        <div className="p-3 rounded-xl bg-white/85 dark:bg-slate-900/80 border border-slate-200/80 dark:border-slate-800 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <label className="text-xs font-extrabold text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
              <Type size={14} className="text-emerald-600 shrink-0" />
              <span>روشنی و تیرگی رنگ متن‌ها</span>
            </label>
            <span className="px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-[10px] font-bold">
              {getTextToneLabel(settings.textTone)} ({settings.textTone > 0 ? `+${settings.textTone}` : settings.textTone})
            </span>
          </div>
          <input
            type="range"
            min={-100}
            max={100}
            step={5}
            value={settings.textTone}
            onChange={(e) => {
              const val = Number(e.target.value);
              updateField('textTone', val);
              applyThemeAppearanceToRoot({ ...settings, textTone: val }, { isDarkMode, lowSpecMode });
            }}
            className="w-full accent-emerald-600 cursor-pointer"
          />
          <div className="flex justify-between text-[10px] text-slate-400">
            <span>تیره‌تر (-۱۰۰)</span>
            <span>نرمال (۰)</span>
            <span>روشن‌تر (+۱۰۰)</span>
          </div>
        </div>
      </div>

      {/* Live Preview Strip */}
      <div
        className="rounded-xl p-3 border border-slate-200/80 dark:border-slate-700/80 flex flex-col sm:flex-row sm:items-center justify-between gap-2 transition-all"
        style={{
          backgroundColor: isDarkMode
            ? `rgba(15, 23, 42, ${Math.min(0.98, settings.glassOpacityPct / 100)})`
            : `rgba(255, 255, 255, ${settings.glassOpacityPct / 100})`,
          backdropFilter: lowSpecMode ? 'none' : `blur(${settings.glassBlurPx}px)`,
          filter: `contrast(${(settings.contrastPct / 100).toFixed(2)}) saturate(${(settings.vibrancyPct / 100).toFixed(2)})`,
        }}
      >
        <div className="space-y-0.5">
          <div
            className="text-xs font-black"
            style={{ color: 'var(--app-ink-primary, var(--text-primary))' }}
          >
            پیش‌نمایش زنده متن اصلی، عناوین و خوانایی اعداد: ۱۲,۴۵۰,۰۰۰ ریال
          </div>
          <div
            className="text-[11px]"
            style={{ color: 'var(--app-ink-secondary, var(--text-secondary))' }}
          >
            متن توضیحی فرعی روی کارت شیشه‌ای برای بررسی کنتراست و راحتی چشم
          </div>
        </div>
        <span className="px-2.5 py-1 rounded-lg bg-indigo-600 text-white text-[10px] font-bold self-start sm:self-center shrink-0">
          دکمه نمونه
        </span>
      </div>
    </div>
  );
};
