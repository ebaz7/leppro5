export interface ThemeAppearanceSettings {
  backdropBlurPx: number;
  glassBlurPx: number;
  glassOpacityPct: number;
  contrastPct: number;
  vibrancyPct: number;
  textTone: number; // -100 (darker/heavier ink) .. +100 (lighter/softer ink)
}

export const THEME_APPEARANCE_STORAGE_KEY = 'app_theme_appearance_v1';
export const THEME_APPEARANCE_EVENT = 'APP_THEME_APPEARANCE_CHANGED';

export const DEFAULT_THEME_APPEARANCE: ThemeAppearanceSettings = {
  backdropBlurPx: 8,
  glassBlurPx: 14,
  glassOpacityPct: 88,
  contrastPct: 100,
  vibrancyPct: 100,
  textTone: 0,
};

export interface ThemeAppearancePreset {
  id: string;
  label: string;
  desc: string;
  settings: ThemeAppearanceSettings;
}

export const THEME_APPEARANCE_PRESETS: ThemeAppearancePreset[] = [
  {
    id: 'balanced',
    label: 'متعادل استاندارد',
    desc: 'تنظیمات متوازن پیش‌فرض',
    settings: { ...DEFAULT_THEME_APPEARANCE },
  },
  {
    id: 'frosted_legible',
    label: 'شیشه مات و خوانا',
    desc: 'ماتی بالا و شیشه روشن‌تر برای خوانایی بهتر',
    settings: {
      backdropBlurPx: 18,
      glassBlurPx: 22,
      glassOpacityPct: 92,
      contrastPct: 108,
      vibrancyPct: 110,
      textTone: -45,
    },
  },
  {
    id: 'high_clarity',
    label: 'کنتراست و وضوح بالا',
    desc: 'متن پررنگ‌تر، شیشه متراکم‌تر و خطوط شفاف',
    settings: {
      backdropBlurPx: 14,
      glassBlurPx: 10,
      glassOpacityPct: 96,
      contrastPct: 122,
      vibrancyPct: 120,
      textTone: -80,
    },
  },
  {
    id: 'soft_glass',
    label: 'شیشه‌ای زنده و شفاف',
    desc: 'شفافیت بیشتر شیشه‌ها با رنگ‌ولعاب غنی تم',
    settings: {
      backdropBlurPx: 10,
      glassBlurPx: 20,
      glassOpacityPct: 68,
      contrastPct: 104,
      vibrancyPct: 132,
      textTone: 0,
    },
  },
];

const clamp = (val: unknown, min: number, max: number, fallback: number): number => {
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, Math.round(num)));
};

export const normalizeThemeAppearanceSettings = (
  raw?: Partial<ThemeAppearanceSettings> | null
): ThemeAppearanceSettings => ({
  backdropBlurPx: clamp(raw?.backdropBlurPx, 0, 32, DEFAULT_THEME_APPEARANCE.backdropBlurPx),
  glassBlurPx: clamp(raw?.glassBlurPx, 0, 28, DEFAULT_THEME_APPEARANCE.glassBlurPx),
  glassOpacityPct: clamp(raw?.glassOpacityPct, 35, 100, DEFAULT_THEME_APPEARANCE.glassOpacityPct),
  contrastPct: clamp(raw?.contrastPct, 85, 135, DEFAULT_THEME_APPEARANCE.contrastPct),
  vibrancyPct: clamp(raw?.vibrancyPct, 65, 160, DEFAULT_THEME_APPEARANCE.vibrancyPct),
  textTone: clamp(raw?.textTone, -100, 100, DEFAULT_THEME_APPEARANCE.textTone),
});

export const getThemeAppearanceSettings = (): ThemeAppearanceSettings => {
  try {
    const raw = localStorage.getItem(THEME_APPEARANCE_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_THEME_APPEARANCE };
    return normalizeThemeAppearanceSettings(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_THEME_APPEARANCE };
  }
};

export const isThemeAppearanceCustomized = (settings: ThemeAppearanceSettings): boolean => {
  return (
    settings.backdropBlurPx !== DEFAULT_THEME_APPEARANCE.backdropBlurPx ||
    settings.glassBlurPx !== DEFAULT_THEME_APPEARANCE.glassBlurPx ||
    settings.glassOpacityPct !== DEFAULT_THEME_APPEARANCE.glassOpacityPct ||
    settings.contrastPct !== DEFAULT_THEME_APPEARANCE.contrastPct ||
    settings.vibrancyPct !== DEFAULT_THEME_APPEARANCE.vibrancyPct ||
    settings.textTone !== DEFAULT_THEME_APPEARANCE.textTone
  );
};

const lerpChannel = (a: number, b: number, t: number): number => Math.round(a + (b - a) * t);

const lerpHex = (from: [number, number, number], to: [number, number, number], t: number): string => {
  const clampedT = Math.max(0, Math.min(1, t));
  const r = lerpChannel(from[0], to[0], clampedT);
  const g = lerpChannel(from[1], to[1], clampedT);
  const b = lerpChannel(from[2], to[2], clampedT);
  return `rgb(${r}, ${g}, ${b})`;
};

export const applyThemeAppearanceToRoot = (
  customSettings?: ThemeAppearanceSettings,
  options?: { lowSpecMode?: boolean; isDarkMode?: boolean }
): ThemeAppearanceSettings => {
  const s = normalizeThemeAppearanceSettings(customSettings ?? getThemeAppearanceSettings());
  if (typeof document === 'undefined') return s;

  const root = document.documentElement;
  const lowSpecMode =
    typeof options?.lowSpecMode === 'boolean'
      ? options.lowSpecMode
      : root.classList.contains('low-spec-mode') || localStorage.getItem('app_low_spec_mode') === 'true';
  const isDarkMode =
    typeof options?.isDarkMode === 'boolean'
      ? options.isDarkMode
      : root.classList.contains('dark') || localStorage.getItem('app_dark_mode') === 'true';

  const effectiveBackdropBlur = lowSpecMode ? 0 : s.backdropBlurPx;
  const effectiveGlassBlur = lowSpecMode ? 0 : s.glassBlurPx;
  const glassAlpha = Math.max(0.35, Math.min(1, s.glassOpacityPct / 100));
  const contrastRatio = s.contrastPct / 100;
  const vibrancyRatio = s.vibrancyPct / 100;
  const customized = isThemeAppearanceCustomized(s);

  root.style.setProperty('--app-backdrop-blur', `${effectiveBackdropBlur}px`);
  root.style.setProperty('--app-glass-blur', `${effectiveGlassBlur}px`);
  root.style.setProperty('--app-glass-opacity', glassAlpha.toFixed(2));
  root.style.setProperty('--app-glass-alpha-light', glassAlpha.toFixed(2));
  root.style.setProperty('--app-glass-alpha-dark', Math.min(0.98, glassAlpha).toFixed(2));
  root.style.setProperty('--app-ui-contrast', contrastRatio.toFixed(2));
  root.style.setProperty('--app-ui-vibrancy', vibrancyRatio.toFixed(2));
  root.style.setProperty('--app-text-tone', String(s.textTone));

  if (customized) {
    root.setAttribute('data-custom-appearance', 'true');
  } else {
    root.removeAttribute('data-custom-appearance');
  }

  // Compute readable primary, secondary, and muted ink tokens from textTone
  const toneDir = s.textTone < -6 ? 'darker' : s.textTone > 6 ? 'lighter' : 'neutral';
  root.setAttribute('data-text-tone-dir', toneDir);

  if (s.textTone !== 0) {
    const absT = Math.abs(s.textTone) / 100;
    if (isDarkMode) {
      if (s.textTone > 0) {
        // Brighter, crisper text on dark glass
        root.style.setProperty('--app-ink-primary', lerpHex([241, 245, 249], [255, 255, 255], absT));
        root.style.setProperty('--app-ink-secondary', lerpHex([203, 213, 225], [248, 250, 252], absT));
        root.style.setProperty('--app-ink-muted', lerpHex([148, 163, 184], [226, 232, 240], absT));
      } else {
        // Slightly dimmer/warmer ink on dark mode to reduce glare
        root.style.setProperty('--app-ink-primary', lerpHex([241, 245, 249], [186, 198, 214], absT));
        root.style.setProperty('--app-ink-secondary', lerpHex([203, 213, 225], [136, 150, 170], absT));
        root.style.setProperty('--app-ink-muted', lerpHex([148, 163, 184], [100, 116, 139], absT));
      }
    } else {
      if (s.textTone < 0) {
        // Darker, sharper ink on light glass
        root.style.setProperty('--app-ink-primary', lerpHex([15, 23, 42], [0, 0, 0], absT));
        root.style.setProperty('--app-ink-secondary', lerpHex([51, 65, 85], [2, 6, 23], absT));
        root.style.setProperty('--app-ink-muted', lerpHex([100, 116, 139], [15, 23, 42], absT));
      } else {
        // Lighter/softer charcoal ink in light mode
        root.style.setProperty('--app-ink-primary', lerpHex([15, 23, 42], [71, 85, 105], absT));
        root.style.setProperty('--app-ink-secondary', lerpHex([51, 65, 85], [100, 116, 139], absT));
        root.style.setProperty('--app-ink-muted', lerpHex([100, 116, 139], [148, 163, 184], absT));
      }
    }
  } else {
    root.style.removeProperty('--app-ink-primary');
    root.style.removeProperty('--app-ink-secondary');
    root.style.removeProperty('--app-ink-muted');
  }

  return s;
};

export const saveThemeAppearanceSettings = (
  next: Partial<ThemeAppearanceSettings>,
  options?: { lowSpecMode?: boolean; isDarkMode?: boolean }
): ThemeAppearanceSettings => {
  const merged = normalizeThemeAppearanceSettings({
    ...getThemeAppearanceSettings(),
    ...next,
  });
  try {
    localStorage.setItem(THEME_APPEARANCE_STORAGE_KEY, JSON.stringify(merged));
  } catch {
    // ignore quota errors
  }
  applyThemeAppearanceToRoot(merged, options);
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(THEME_APPEARANCE_EVENT, { detail: merged }));
  }
  return merged;
};

export const resetThemeAppearanceSettings = (
  options?: { lowSpecMode?: boolean; isDarkMode?: boolean }
): ThemeAppearanceSettings => {
  const fresh = { ...DEFAULT_THEME_APPEARANCE };
  try {
    localStorage.setItem(THEME_APPEARANCE_STORAGE_KEY, JSON.stringify(fresh));
  } catch {
    // ignore quota errors
  }
  applyThemeAppearanceToRoot(fresh, options);
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(THEME_APPEARANCE_EVENT, { detail: fresh }));
  }
  return fresh;
};
