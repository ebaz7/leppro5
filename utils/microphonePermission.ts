import {
  isAndroidApp,
  isElectronDesktop,
  isTauriDesktopOnly,
  isWindowsDesktopApp
} from './platformDetection';

export type MicrophoneRuntime = 'android' | 'electron' | 'tauri' | 'web';

export type MicrophoneErrorCode =
  | 'PERMISSION_DENIED'
  | 'ANDROID_DENIED'
  | 'NO_MICROPHONE'
  | 'DEVICE_BUSY'
  | 'INSECURE_CONTEXT'
  | 'UNSUPPORTED'
  | 'UNKNOWN';

export interface MicrophonePermissionDetails {
  code: MicrophoneErrorCode;
  runtime: MicrophoneRuntime;
  title: string;
  message: string;
  steps: string[];
  canOpenSettings: boolean;
}

export class MicrophonePermissionError extends Error {
  public readonly details: MicrophonePermissionDetails;

  constructor(details: MicrophonePermissionDetails) {
    super(details.message);
    this.name = 'MicrophonePermissionError';
    this.details = details;
  }
}

export const getMicrophoneRuntime = (): MicrophoneRuntime => {
  if (typeof window !== 'undefined' && (window as any).DlkamAndroid) return 'android';
  if (isAndroidApp()) return 'android';
  if (isElectronDesktop()) return 'electron';
  if (isTauriDesktopOnly()) return 'tauri';
  if (isWindowsDesktopApp()) return 'tauri';
  return 'web';
};

export const stopMediaStreamTracks = (stream: MediaStream | null | undefined): void => {
  if (!stream) return;
  try {
    stream.getTracks().forEach((track) => {
      try {
        track.stop();
      } catch {}
    });
  } catch {}
};

export const canOpenNativeMicrophoneSettings = (): boolean => {
  if (typeof window === 'undefined') return false;
  const win = window as any;
  if (win.DlkamAndroid && typeof win.DlkamAndroid.openAppSettings === 'function') return true;
  if (win.electronAPI && typeof win.electronAPI.openMicrophoneSettings === 'function') return true;
  if (win.__TAURI__?.tauri?.invoke || win.__TAURI__?.invoke || isTauriDesktopOnly()) return true;
  return false;
};

export const openNativeMicrophoneSettings = async (): Promise<boolean> => {
  if (typeof window === 'undefined') return false;
  const win = window as any;

  try {
    if (win.DlkamAndroid && typeof win.DlkamAndroid.openAppSettings === 'function') {
      return Boolean(win.DlkamAndroid.openAppSettings());
    }
  } catch {}

  try {
    const electronApi = win.electronAPI || win.electron;
    if (electronApi && typeof electronApi.openMicrophoneSettings === 'function') {
      return Boolean(await electronApi.openMicrophoneSettings());
    }
  } catch {}

  try {
    const tauriInvoke = win.__TAURI__?.tauri?.invoke || win.__TAURI__?.invoke;
    if (typeof tauriInvoke === 'function') {
      return Boolean(await tauriInvoke('open_microphone_settings'));
    }
  } catch {}

  return false;
};

/**
 * Queries current permission state cleanly without triggering any popup.
 */
export const queryMicrophonePermissionState = async (): Promise<'granted' | 'denied' | 'prompt' | 'unknown'> => {
  if (typeof window === 'undefined') return 'unknown';

  const bridge = (window as any).DlkamAndroid;
  if (bridge && typeof bridge.hasMicrophonePermission === 'function') {
    try {
      if (!bridge.hasMicrophonePermission()) {
        return 'prompt';
      }
    } catch {}
  }

  try {
    if (navigator?.permissions && typeof navigator.permissions.query === 'function') {
      const status = await navigator.permissions.query({ name: 'microphone' as PermissionName });
      if (status?.state === 'granted' || status?.state === 'denied' || status?.state === 'prompt') {
        return status.state;
      }
    }
  } catch {}

  return 'unknown';
};

/**
 * Requests Android native runtime RECORD_AUDIO permission via DlkamAndroid bridge
 * before calling WebView getUserMedia so Android 6-15+ shows the OS prompt reliably.
 */
export const ensureAndroidMicrophonePermission = async (): Promise<{ granted: boolean; prompted: boolean }> => {
  if (typeof window === 'undefined') return { granted: true, prompted: false };
  const bridge = (window as any).DlkamAndroid;
  if (!bridge || typeof bridge.requestMicrophonePermission !== 'function') {
    return { granted: true, prompted: false };
  }

  try {
    if (typeof bridge.hasMicrophonePermission === 'function' && bridge.hasMicrophonePermission()) {
      return { granted: true, prompted: false };
    }

    const alreadyGranted = bridge.requestMicrophonePermission();
    if (alreadyGranted) {
      return { granted: true, prompted: false };
    }

    const granted = await new Promise<boolean>((resolve) => {
      let settled = false;
      const done = (val: boolean) => {
        if (settled) return;
        settled = true;
        window.removeEventListener('dlkam-microphone-permission', onResult as EventListener);
        window.clearTimeout(timer);
        resolve(val);
      };
      const onResult = (ev: CustomEvent<{ granted?: boolean }>) => {
        done(Boolean(ev?.detail?.granted));
      };
      window.addEventListener('dlkam-microphone-permission', onResult as EventListener);
      const timer = window.setTimeout(() => {
        try {
          if (typeof bridge.hasMicrophonePermission === 'function') {
            done(Boolean(bridge.hasMicrophonePermission()));
            return;
          }
        } catch {}
        done(false);
      }, 15000);
    });

    return { granted, prompted: true };
  } catch {
    return { granted: true, prompted: false };
  }
};

const getAudioGetUserMediaFn = (): ((constraints: MediaStreamConstraints) => Promise<MediaStream>) | null => {
  if (typeof navigator === 'undefined') return null;
  if (navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === 'function') {
    return navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  }
  const legacy =
    (navigator as any).getUserMedia ||
    (navigator as any).webkitGetUserMedia ||
    (navigator as any).mozGetUserMedia;
  if (typeof legacy === 'function') {
    return (constraints: MediaStreamConstraints) =>
      new Promise<MediaStream>((resolve, reject) => {
        legacy.call(navigator, constraints, resolve, reject);
      });
  }
  return null;
};

const buildPermissionDetails = (
  code: MicrophoneErrorCode,
  runtime: MicrophoneRuntime
): MicrophonePermissionDetails => {
  const settingsAvailable = canOpenNativeMicrophoneSettings();

  if (code === 'INSECURE_CONTEXT') {
    return {
      code,
      runtime,
      title: 'نیاز به اتصال امن HTTPS برای ضبط صدا',
      message: 'مرورگر به دلیل باز بودن سایت با آدرس غیر HTTPS، دسترسی به میکروفون را مسدود کرده است.',
      steps: [
        'سایت را با آدرس امن https:// باز کنید یا از اپلیکیشن ویندوز / اندروید استفاده نمایید.'
      ],
      canOpenSettings: false
    };
  }

  if (code === 'NO_MICROPHONE') {
    return {
      code,
      runtime,
      title: 'میکروفون شناسایی نشد',
      message: 'هیچ دستگاه ورودی صدا (میکروفون یا هدست) روی این سیستم فعال یا متصل نیست.',
      steps:
        runtime === 'electron' || runtime === 'tauri'
          ? [
              'اتصال میکروفون یا هدست را به سیستم بررسی کنید.',
              'در تنظیمات صدای ویندوز (Sound Settings) مطمئن شوید میکروفون فعال (Enable) است.'
            ]
          : ['اتصال هدست یا فعال بودن میکروفون دستگاه را بررسی کرده و دوباره تلاش کنید.'],
      canOpenSettings: settingsAvailable
    };
  }

  if (code === 'DEVICE_BUSY') {
    return {
      code,
      runtime,
      title: 'میکروفون در اختیار برنامه دیگر یا مسدود است',
      message:
        runtime === 'electron' || runtime === 'tauri'
          ? 'میکروفون توسط برنامه دیگری در حال استفاده است یا دسترسی آن در حریم خصوصی ویندوز بسته شده است.'
          : 'میکروفون در حال استفاده توسط برنامه دیگری است. آن را ببندید و دوباره تلاش کنید.',
      steps:
        runtime === 'electron' || runtime === 'tauri'
          ? [
              'برنامه‌هایی مانند تلگرام، واتساپ، زوم یا ضبط صدا را موقتاً ببندید.',
              'در تنظیمات حریم خصوصی ویندوز، گزینه «Microphone access» و «Let desktop apps access your microphone» را روشن کنید.'
            ]
          : ['سایر برنامه‌هایی که از میکروفون استفاده می‌کنند را ببندید و مجدداً تلاش کنید.'],
      canOpenSettings: settingsAvailable
    };
  }

  if (code === 'UNSUPPORTED') {
    return {
      code,
      runtime,
      title: 'ضبط صدا پشتیبانی نمی‌شود',
      message: 'مرورگر یا WebView این دستگاه از ضبط مستقیم صدا پشتیبانی نمی‌کند.',
      steps: ['مرورگر را به‌روزرسانی کنید یا از نسخه جدید برنامه اندروید / ویندوز استفاده کنید.'],
      canOpenSettings: false
    };
  }

  if (runtime === 'android') {
    return {
      code: 'ANDROID_DENIED',
      runtime,
      title: 'نیاز به مجوز میکروفون در اندروید',
      message: 'برای ضبط و ارسال پیام صوتی، باید دسترسی میکروفون (Microphone) برای برنامه دلکام فعال باشد.',
      steps: [
        'روی «تلاش مجدد» بزنید و در پنجره سیستم گزینه Allow (اجازه دادن) را انتخاب کنید.',
        'اگر پنجره ظاهر نشد، دکمه «باز کردن تنظیمات برنامه» را بزنید و در بخش Permissions، گزینه Microphone را روی Allow بگذارید.'
      ],
      canOpenSettings: settingsAvailable
    };
  }

  if (runtime === 'electron' || runtime === 'tauri') {
    return {
      code: 'PERMISSION_DENIED',
      runtime,
      title: 'نیاز به دسترسی میکروفون در ویندوز',
      message: 'دسترسی برنامه به میکروفون در ویندوز یا پنجره امنیتی مسدود شده است.',
      steps: [
        'روی دکمه «باز کردن تنظیمات میکروفون ویندوز» کلیک کنید.',
        'گزینه‌های Microphone access و Let desktop apps access your microphone را روشن (On) کنید و سپس «تلاش مجدد» را بزنید.'
      ],
      canOpenSettings: settingsAvailable
    };
  }

  return {
    code: 'PERMISSION_DENIED',
    runtime,
    title: 'مجوز میکروفون در مرورگر مسدود است',
    message: 'مرورگر اجازه دسترسی به میکروفون را صادر نکرده است.',
    steps: [
      'روی آیکون قفل یا تنظیمات کنار نوار آدرس مرورگر (بالای صفحه) کلیک کنید.',
      'گزینه Microphone (میکروفون) را روی حالت Allow (اجازه) بگذارید و سپس دکمه «بررسی و تلاش مجدد» را بزنید.'
    ],
    canOpenSettings: false
  };
};

export interface AcquireMicrophoneResult {
  stream: MediaStream | null;
  prompted: boolean;
}

/**
 * Actively requests OS + WebView/Browser microphone permission if not already granted,
 * and returns a live audio MediaStream (or stops it immediately when requestOnly = true).
 */
export const requestAndAcquireMicrophoneStream = async (options?: {
  requestOnly?: boolean;
}): Promise<AcquireMicrophoneResult> => {
  const requestOnly = Boolean(options?.requestOnly);
  const runtime = getMicrophoneRuntime();

  if (typeof navigator === 'undefined') {
    throw new MicrophonePermissionError(buildPermissionDetails('UNSUPPORTED', runtime));
  }

  // 1. Android APK native runtime permission request first
  let androidPrompted = false;
  if (runtime === 'android') {
    const androidPerm = await ensureAndroidMicrophonePermission();
    androidPrompted = androidPerm.prompted;
    if (!androidPerm.granted) {
      throw new MicrophonePermissionError(buildPermissionDetails('ANDROID_DENIED', runtime));
    }
  }

  // 2. Desktop Electron Windows/macOS OS check if exposed
  if (runtime === 'electron') {
    try {
      const electronApi = (window as any).electronAPI || (window as any).electron;
      if (electronApi && typeof electronApi.requestMicrophonePermission === 'function') {
        const res = await electronApi.requestMicrophonePermission();
        if (res && res.granted === false) {
          throw new MicrophonePermissionError(buildPermissionDetails('PERMISSION_DENIED', runtime));
        }
      }
    } catch (err) {
      if (err instanceof MicrophonePermissionError) throw err;
    }
  }

  // 3. Validate Web secure context & media API support
  const getUserMediaFn = getAudioGetUserMediaFn();
  if (!getUserMediaFn) {
    const isSecure =
      typeof window !== 'undefined' &&
      (window.isSecureContext ||
        window.location.protocol === 'https:' ||
        window.location.hostname === 'localhost' ||
        window.location.hostname === '127.0.0.1');
    if (!isSecure && runtime === 'web') {
      throw new MicrophonePermissionError(buildPermissionDetails('INSECURE_CONTEXT', runtime));
    }
    throw new MicrophonePermissionError(buildPermissionDetails('UNSUPPORTED', runtime));
  }

  const preState = await queryMicrophonePermissionState();
  const startedAt = Date.now();

  try {
    const stream = await getUserMediaFn({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true
      }
    });

    const elapsedMs = Date.now() - startedAt;
    const prompted = androidPrompted || preState === 'prompt' || (preState === 'unknown' && elapsedMs > 450);

    if (requestOnly) {
      stopMediaStreamTracks(stream);
      return { stream: null, prompted };
    }

    return { stream, prompted };
  } catch (err: any) {
    // Fallback to simplest { audio: true } in case strict audio constraints failed on older driver/Android WebView
    const errName = String(err?.name || '');
    if (errName === 'OverconstrainedError' || errName === 'ConstraintNotSatisfiedError') {
      try {
        const fallbackStream = await getUserMediaFn({ audio: true });
        const elapsedMs = Date.now() - startedAt;
        const prompted = androidPrompted || preState === 'prompt' || (preState === 'unknown' && elapsedMs > 450);
        if (requestOnly) {
          stopMediaStreamTracks(fallbackStream);
          return { stream: null, prompted };
        }
        return { stream: fallbackStream, prompted };
      } catch (fallbackErr: any) {
        err = fallbackErr;
      }
    }

    const finalName = String(err?.name || '');
    if (finalName === 'NotAllowedError' || finalName === 'PermissionDeniedError' || finalName === 'SecurityError') {
      throw new MicrophonePermissionError(
        buildPermissionDetails(runtime === 'android' ? 'ANDROID_DENIED' : 'PERMISSION_DENIED', runtime)
      );
    }
    if (finalName === 'NotFoundError' || finalName === 'DevicesNotFoundError') {
      throw new MicrophonePermissionError(buildPermissionDetails('NO_MICROPHONE', runtime));
    }
    if (finalName === 'NotReadableError' || finalName === 'TrackStartError' || finalName === 'AbortError') {
      throw new MicrophonePermissionError(buildPermissionDetails('DEVICE_BUSY', runtime));
    }

    throw new MicrophonePermissionError(
      buildPermissionDetails(runtime === 'android' ? 'ANDROID_DENIED' : 'PERMISSION_DENIED', runtime)
    );
  }
};
