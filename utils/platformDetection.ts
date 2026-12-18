import { Capacitor } from '@capacitor/core';

export type AppPlatform = 'desktop' | 'android' | 'web';

/**
 * Checks if the current app environment is running inside Electron desktop.
 */
export const isElectronDesktop = (): boolean => {
  if (typeof window === 'undefined') return false;
  return Boolean(
    (window as any).electronAPI ||
    (window as any).electron ||
    navigator.userAgent.toLowerCase().includes('electron')
  );
};

/**
 * Checks if the current app environment is running inside Tauri or Electron (Windows / Mac / Linux desktop).
 */
export const isTauriDesktop = (): boolean => {
  if (typeof window === 'undefined') return false;
  return Boolean(
    (window as any).__TAURI__ ||
    (window as any).__TAURI_IPC__ ||
    (window as any).__TAURI_METADATA__ ||
    navigator.userAgent.toLowerCase().includes('tauri') ||
    isElectronDesktop()
  );
};

/**
 * Checks if running inside Windows Electron Server edition (embedded Node/PostgreSQL server).
 */
export const isElectronServerMode = (): boolean => {
  if (typeof window === 'undefined') return false;
  try {
    const api = (window as any).electronAPI;
    if (api && typeof api.isServerEditionSync === 'function') {
      return Boolean(api.isServerEditionSync());
    }
    if (localStorage.getItem('dlkam_electron_edition') === 'server') {
      return isElectronDesktop();
    }
  } catch {}
  return false;
};

/**
 * Checks if running inside Windows Electron Client edition (remote server connection).
 */
export const isElectronClientMode = (): boolean => {
  return isElectronDesktop() && !isElectronServerMode();
};

/**
 * Checks if running strictly inside Tauri (and NOT Electron).
 */
export const isTauriDesktopOnly = (): boolean => {
  if (typeof window === 'undefined') return false;
  if (isElectronDesktop()) return false;
  return Boolean(
    (window as any).__TAURI__ ||
    (window as any).__TAURI_IPC__ ||
    (window as any).__TAURI_METADATA__ ||
    navigator.userAgent.toLowerCase().includes('tauri')
  );
};

/**
 * True when running in a pure Client runtime that has NO embedded local database/server
 * (Android APK, Windows Tauri Client, and Windows Electron Client).
 * These runtimes ALWAYS operate in Client mode and default directly to https://dlkam.ir.
 */
export const isClientOnlyRuntime = (): boolean => {
  if (typeof window === 'undefined') return false;
  if (isElectronServerMode()) return false;
  return Boolean(
    isAndroidApp() ||
    isTauriDesktopOnly() ||
    isElectronClientMode()
  );
};

/**
 * Clients that MUST block login until a server URL is manually entered.
 * Disabled because Android, Tauri Client, and Electron Client all default directly to https://dlkam.ir
 * (while still allowing users to override the server address from Login or Settings).
 */
export const requiresPreLoginServerConfig = (): boolean => {
  return false;
};

/**
 * Returns exact client runtime flavor: 'electron' | 'tauri' | 'android' | 'web'
 */
export const getDesktopRuntime = (): 'electron' | 'tauri' | 'android' | 'web' => {
  if (isElectronDesktop()) return 'electron';
  if (isTauriDesktopOnly()) return 'tauri';
  if (isAndroidApp()) return 'android';
  return 'web';
};

/**
 * Checks if the current app environment is running on mobile (Android / iOS Capacitor).
 */
export const isMobileApp = (): boolean => {
  if (typeof window === 'undefined') return false;
  try {
    return (
      Capacitor.isNativePlatform() ||
      Boolean((window as any).Capacitor?.isNativePlatform?.()) ||
      Boolean((window as any).DlkamAndroid) ||
      Boolean((window as any).AndroidBridge) ||
      /android|iphone|ipad|ipod/i.test(navigator.userAgent)
    );
  } catch {
    return false;
  }
};

/**
 * Checks if running specifically inside the Windows desktop app (Electron, Tauri, or WebView2).
 */
export const isWindowsDesktopApp = (): boolean => {
  if (typeof window === 'undefined') return false;
  return Boolean(
    isElectronDesktop() ||
    isTauriDesktop() ||
    (window as any).electronAPI ||
    (window as any).electron ||
    (window as any).__TAURI__ ||
    (window as any).__TAURI_IPC__ ||
    (window as any).chrome?.webview ||
    /electron|tauri|delkamdesktop|lepandesktop/i.test(navigator.userAgent)
  );
};

/**
 * Checks if running specifically inside the Android native app (Capacitor APK / Native Shell).
 */
export const isAndroidApp = (): boolean => {
  if (typeof window === 'undefined') return false;
  try {
    if (Capacitor.isNativePlatform()) return true;
    if (Boolean((window as any).Capacitor?.isNativePlatform?.())) return true;
    if (Boolean((window as any).DlkamAndroid)) return true;
    if (Boolean((window as any).AndroidBridge)) return true;
    if (typeof (Capacitor as any).getPlatform === 'function' && ['android', 'ios'].includes((Capacitor as any).getPlatform())) return true;
    return false;
  } catch {
    return false;
  }
};

/**
 * Checks if the current client is an installed persistent native app (Android APK or Windows Desktop app).
 * Native installed clients NEVER have idle session timeouts or automatic timeouts.
 * Standard Web browsers (including browser-installed standalone shortcuts/PWAs) MUST enforce Web security rules.
 */
export const isPersistentClientApp = (): boolean => {
  if (typeof window === 'undefined') return false;
  if (isAndroidApp() || isWindowsDesktopApp() || Capacitor.isNativePlatform()) return true;
  if (isElectronDesktop() || isTauriDesktop()) return true;
  return false;
};

/**
 * Checks if idle session timeout (1 hour auto-logout) should be enforced.
 * Strictly applies ONLY to standard web browsers (Cloud/Web URL).
 * Android app and Windows desktop app MUST ALWAYS return false.
 */
export const shouldEnforceIdleTimeout = (): boolean => {
  return !isPersistentClientApp();
};

/**
 * Checks if running as web browser app (not Windows desktop native container and not Android native container).
 */
export const isWebApp = (): boolean => {
  return !isPersistentClientApp();
};

/**
 * True ONLY on mobile/phone devices (Android APK or Mobile Web browser).
 * Strictly false on Windows Desktop apps (Electron/Tauri) and Desktop Web browsers.
 */
export const isTouchMobileDevice = (): boolean => {
  if (typeof window === 'undefined') return false;
  if (isWindowsDesktopApp()) return false;
  return Boolean(
    isAndroidApp() ||
    isMobileApp() ||
    (window as any).DlkamAndroid
  );
};

/**
 * True ONLY on phone devices that have a system photo gallery (Android APK / Mobile Web).
 * Desktop/Windows must show "دانلود" instead of "ذخیره در گالری".
 */
export const hasPhoneGallery = (): boolean => {
  return isTouchMobileDevice();
};

/**
 * True ONLY when opened inside a phone/tablet web browser (NOT the installed native APK or desktop app).
 */
export const isMobileWebBrowser = (): boolean => {
  if (typeof window === 'undefined') return false;
  return !isPersistentClientApp() && isTouchMobileDevice();
};

/**
 * True ONLY when opened inside an Android mobile web browser (NOT the installed native APK).
 */
export const isAndroidWebBrowser = (): boolean => {
  if (typeof window === 'undefined') return false;
  return isMobileWebBrowser() && /android/i.test(navigator.userAgent || '');
};

/**
 * Get current platform key
 */
export const getPlatform = (): AppPlatform => {
  if (isWindowsDesktopApp()) return 'desktop';
  if (isAndroidApp()) return 'android';
  return 'web';
};

/**
 * Human-readable Persian platform badge title
 */
export const getPlatformBadgeLabel = (): { title: string; subtitle: string; iconType: 'desktop' | 'mobile' | 'web'; colorClass: string } => {
  if (isWindowsDesktopApp()) {
    return {
      title: 'نسخه دسکتاپ ویندوز',
      subtitle: 'دلکام کلاینت بومی',
      iconType: 'desktop',
      colorClass: 'text-emerald-400 border-emerald-500/30 bg-emerald-500/10'
    };
  }
  if (isAndroidApp()) {
    return {
      title: 'نسخه اندروید',
      subtitle: 'اپلیکیشن موبایل',
      iconType: 'mobile',
      colorClass: 'text-purple-400 border-purple-500/30 bg-purple-500/10'
    };
  }
  if (isMobileWebBrowser()) {
    return {
      title: 'نسخه تحت وب',
      subtitle: 'مرورگر موبایل',
      iconType: 'web',
      colorClass: 'text-amber-400 border-amber-500/30 bg-amber-500/10'
    };
  }
  return {
    title: 'نسخه تحت وب',
    subtitle: 'مرورگر ابری',
    iconType: 'web',
    colorClass: 'text-amber-400 border-amber-500/30 bg-amber-500/10'
  };
};
