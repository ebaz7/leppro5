import React, { useState, useEffect, useRef } from 'react';
import {
  login,
  getSavedAccounts,
  saveAccountOnLoginAsync,
  removeSavedAccount,
  decodeSavedPassword,
  decodeSavedPasswordAsync,
  hydrateSavedAccountsFromDesktopDisk,
  consumeLogoutReason,
  SavedAccountEntry
} from '../services/authService';
import { getServerHost, setServerHost, apiCall, hasConfiguredServerHost, hydrateRuntimeServerHost, prewarmServerConnection } from '../services/apiService';
import { User } from '../types';
import { 
  LogIn, 
  KeyRound, 
  Loader2, 
  Settings, 
  Server, 
  Wifi, 
  WifiOff, 
  Save, 
  RefreshCw, 
  Globe, 
  CheckCircle2, 
  XCircle, 
  Database, 
  UploadCloud, 
  Sparkles,
  ShieldCheck,
  Building2,
  Lock,
  User as UserIcon,
  Sun,
  Moon,
  Eye,
  EyeOff,
  Monitor,
  Smartphone,
  ChevronDown,
  Trash2
} from 'lucide-react';
import { Capacitor } from '@capacitor/core';
import { motion, AnimatePresence } from 'motion/react';
import { isTauriDesktop, isTauriDesktopOnly, isElectronClientMode, isElectronServerMode, isClientOnlyRuntime, requiresPreLoginServerConfig, isMobileApp, isAndroidApp, isWebApp, getPlatformBadgeLabel } from '../utils/platformDetection';

interface LoginProps {
  onLogin: (user: User) => void;
}

export const Login: React.FC<LoginProps> = ({ onLogin }) => {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [rememberPassword, setRememberPassword] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [savedAccounts, setSavedAccounts] = useState<SavedAccountEntry[]>([]);
  const [showAccountsDropdown, setShowAccountsDropdown] = useState(false);
  const [isAutoFilledPassword, setIsAutoFilledPassword] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const passwordInputRef = useRef<HTMLInputElement>(null);
  const dropdownContainerRef = useRef<HTMLDivElement>(null);
  const decryptReqIdRef = useRef(0);
  const userEditedPasswordRef = useRef(false);
  const usernameRef = useRef('');
  
  // Interactive Lamp States
  const [isLampOn, setIsLampOn] = useState(true);
  const [isPulling, setIsPulling] = useState(false);
  const [hasInteracted, setHasInteracted] = useState(false);
  
  const [showServerConfig, setShowServerConfig] = useState(false);
  const [serverUrl, setServerUrl] = useState('');
  const [isNative, setIsNative] = useState(false);
  
  // Restore DB State
  const [showRestoreModal, setShowRestoreModal] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const restoreFileInputRef = useRef<HTMLInputElement>(null);
  
  // Connection Test State
  const [testStatus, setTestStatus] = useState<'idle' | 'testing' | 'success' | 'failed'>('idle');
  const [testMessage, setTestMessage] = useState('');

  const selectSavedAccount = (acc: SavedAccountEntry, focusPassIfEmpty = false) => {
    const reqId = ++decryptReqIdRef.current;
    userEditedPasswordRef.current = false;
    usernameRef.current = acc.username;
    setUsername(acc.username);
    setShowAccountsDropdown(false);
    setError('');

    if (!isMobileApp() && acc.rememberPassword && acc.encodedPassword) {
      const syncDecoded = decodeSavedPassword(acc.encodedPassword);
      if (syncDecoded) {
        setPassword(syncDecoded);
        setRememberPassword(true);
        setIsAutoFilledPassword(true);
        return;
      }

      if (acc.encodedPassword.startsWith('enc:dpapi:v1:')) {
        setPassword('');
        setRememberPassword(true);
        setIsAutoFilledPassword(false);
        decodeSavedPasswordAsync(acc.encodedPassword).then((plain) => {
          if (decryptReqIdRef.current !== reqId || userEditedPasswordRef.current) return;
          if (plain) {
            setPassword(plain);
            setRememberPassword(true);
            setIsAutoFilledPassword(true);
          } else {
            setRememberPassword(false);
            if (focusPassIfEmpty) {
              setTimeout(() => passwordInputRef.current?.focus(), 60);
            }
          }
        }).catch(() => {
          if (decryptReqIdRef.current === reqId && !userEditedPasswordRef.current) {
            setRememberPassword(false);
          }
        });
        return;
      }
    }
    setPassword('');
    setRememberPassword(false);
    setIsAutoFilledPassword(false);
    if (focusPassIfEmpty) {
      setTimeout(() => passwordInputRef.current?.focus(), 60);
    }
  };

  const handleUsernameChange = (val: string) => {
    const reqId = ++decryptReqIdRef.current;
    usernameRef.current = val;
    setUsername(val);
    const trimmed = val.trim().toLowerCase();
    const matched = savedAccounts.find(a => a.username.toLowerCase() === trimmed);

    if (matched) {
      if (!isMobileApp() && matched.rememberPassword && matched.encodedPassword) {
        const syncDecoded = decodeSavedPassword(matched.encodedPassword);
        if (syncDecoded) {
          userEditedPasswordRef.current = false;
          setPassword(syncDecoded);
          setRememberPassword(true);
          setIsAutoFilledPassword(true);
          return;
        }
        if (matched.encodedPassword.startsWith('enc:dpapi:v1:')) {
          userEditedPasswordRef.current = false;
          setRememberPassword(true);
          decodeSavedPasswordAsync(matched.encodedPassword).then((plain) => {
            if (decryptReqIdRef.current !== reqId || userEditedPasswordRef.current) return;
            if (plain) {
              setPassword(plain);
              setRememberPassword(true);
              setIsAutoFilledPassword(true);
            } else if (isAutoFilledPassword) {
              setPassword('');
              setRememberPassword(false);
              setIsAutoFilledPassword(false);
            }
          }).catch(() => {});
          return;
        }
      }
      if (isAutoFilledPassword) {
        setPassword('');
      }
      setRememberPassword(false);
      setIsAutoFilledPassword(false);
    } else if (isAutoFilledPassword) {
      setPassword('');
      setRememberPassword(false);
      setIsAutoFilledPassword(false);
    }
  };

  const handleRemoveSavedAccount = (e: React.MouseEvent, targetUsername: string) => {
    e.stopPropagation();
    const updated = removeSavedAccount(targetUsername);
    setSavedAccounts(updated);
    if (username.trim().toLowerCase() === targetUsername.trim().toLowerCase()) {
      if (updated.length > 0) {
        selectSavedAccount(updated[0], false);
      } else {
        setUsername('');
        setPassword('');
        setRememberPassword(false);
        setIsAutoFilledPassword(false);
      }
    }
  };

  useEffect(() => {
    try {
      const accounts = getSavedAccounts();
      setSavedAccounts(accounts);

      if (accounts.length > 0) {
        selectSavedAccount(accounts[0], false);
      }
      
      const native = Capacitor.isNativePlatform();
      const clientOnly = isClientOnlyRuntime();
      const needsServerPrompt = requiresPreLoginServerConfig();
      setIsNative(native || clientOnly || needsServerPrompt);

      // Load existing host immediately (defaults cleanly to https://dlkam.ir on Android & Windows Client)
      const host = getServerHost();
      setServerUrl(host || (clientOnly ? 'https://dlkam.ir' : ''));
      prewarmServerConnection();

      hydrateRuntimeServerHost().then((hydratedHost) => {
        if (hydratedHost) {
          setServerUrl(hydratedHost);
          setShowServerConfig(false);
          prewarmServerConnection();
        } else if (needsServerPrompt && !hasConfiguredServerHost()) {
          setShowServerConfig(true);
        }
      }).catch(() => {
        if (needsServerPrompt && !hasConfiguredServerHost()) {
          setShowServerConfig(true);
        }
      });

      const reason = consumeLogoutReason();
      if (reason) {
        setError(reason);
      }
    } catch(e) {
      console.error("Login Init Error", e);
    }

    const syncSavedAccountsFromDisk = async () => {
      try {
        const latest = await hydrateSavedAccountsFromDesktopDisk();
        if (latest.length > 0) {
          setSavedAccounts(latest);
          const currentUser = usernameRef.current.trim().toLowerCase();
          if (!currentUser) {
            selectSavedAccount(latest[0], false);
          } else if (!userEditedPasswordRef.current) {
            const matched = latest.find(a => a.username.toLowerCase() === currentUser);
            if (matched && matched.rememberPassword && matched.encodedPassword) {
              selectSavedAccount(matched, false);
            }
          }
        }
      } catch {}
    };

    syncSavedAccountsFromDisk();
    window.addEventListener('desktop-auto-logout', syncSavedAccountsFromDisk);
    window.addEventListener('focus', syncSavedAccountsFromDisk);
    return () => {
      window.removeEventListener('desktop-auto-logout', syncSavedAccountsFromDisk);
      window.removeEventListener('focus', syncSavedAccountsFromDisk);
    };
  }, []);

  useEffect(() => {
    const handleClickOutside = (ev: MouseEvent) => {
      if (dropdownContainerRef.current && !dropdownContainerRef.current.contains(ev.target as Node)) {
        setShowAccountsDropdown(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const toggleLamp = () => {
    setIsPulling(true);
    setHasInteracted(true);
    
    // Slight audio feedback if supported
    try {
      const ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(isLampOn ? 440 : 880, ctx.currentTime);
      gain.gain.setValueAtTime(0.08, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.08);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.08);
    } catch (e) {
      // AudioContext not allowed before user gesture or unavailable
    }

    setTimeout(() => {
      setIsLampOn(prev => !prev);
      setIsPulling(false);
    }, 180);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    
    if (requiresPreLoginServerConfig() && !hasConfiguredServerHost()) {
      setError('لطفا ابتدا آدرس سرور مرکزی را وارد و ذخیره کنید.');
      setShowServerConfig(true);
      return;
    }

    setLoading(true);
    setError('');
    
    try {
      const user = await login(username, password);
      if (user) {
        // Save username in the saved accounts list; only store DPAPI-encrypted password if rememberPassword was checked
        const updatedAccounts = await saveAccountOnLoginAsync(
          { username: user.username || username, fullName: user.fullName, role: user.role },
          password,
          !isMobileApp() && rememberPassword
        );
        setSavedAccounts(updatedAccounts);

        onLogin(user);
      }
    } catch (e: any) {
      setLoading(false);
      console.error("Login Error:", e);
      const status = typeof e?.status === 'number' ? e.status : 0;
      const rawMessage = typeof e?.message === 'string' ? e.message.trim() : '';

      if (rawMessage === "SERVER_URL_MISSING") {
        setError("آدرس سرور تنظیم نشده است.");
        setShowServerConfig(true);
      } else if (status === 401 || rawMessage.includes('401') || rawMessage.includes('نادرست')) {
        setError('نام کاربری یا کلمه عبور اشتباه است.');
      } else if (status === 429 || status === 400 || status === 403) {
        setError(rawMessage || `درخواست ورود رد شد (کد ${status}).`);
      } else if (status >= 500) {
        setError(`سرور موقتاً پاسخگو نیست (کد ${status}). لطفاً چند لحظه دیگر دوباره تلاش کنید.`);
      } else if (e?.isTimeout) {
        setError('پاسخ سرور بیش از حد طول کشید. لطفاً اتصال اینترنت یا وضعیت سرور را بررسی و دوباره تلاش کنید.');
      } else {
        setError('عدم ارتباط با سرور. لطفا آدرس سرور یا اینترنت را بررسی کنید.');
      }
    }
  };

  const testConnection = async () => {
    if (!serverUrl) return;
    let urlToTest = serverUrl.trim().replace(/\/$/, '');
    if (!urlToTest.startsWith('http://') && !urlToTest.startsWith('https://')) {
      const hostOnly = urlToTest.split('/')[0].replace(/:\d+$/, '').toLowerCase();
      const isLocal = hostOnly === 'localhost' || hostOnly === '127.0.0.1' || /^192\.168\./.test(hostOnly) || /^10\./.test(hostOnly) || /^172\.(1[6-9]|2\d|3[01])\./.test(hostOnly);
      urlToTest = `${isLocal ? 'http' : 'https'}://${urlToTest}`;
    } else if (/^http:\/\/([a-z0-9-]+\.)*dlkam\.ir(?::\d+)?(?:\/|$)/i.test(urlToTest)) {
      urlToTest = urlToTest.replace(/^http:\/\//i, 'https://').replace(/:80(?=\/|$)/, '');
    }

    setTestStatus('testing');
    setTestMessage('در حال برقراری ارتباط...');

    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 10000);

      const res = await fetch(`${urlToTest}/api/version`, { signal: controller.signal });
      clearTimeout(timeoutId);

      if (res.ok) {
        setTestStatus('success');
        setTestMessage('ارتباط با سرور موفقیت‌آمیز بود.');
        setServerUrl(urlToTest);
      } else {
        setTestStatus('failed');
        setTestMessage(`خطا از سرور: کد ${res.status}`);
      }
    } catch (err: any) {
      setTestStatus('failed');
      setTestMessage(`خطا در اتصال: ${err.message || 'Server Unreachable'}`);
    }
  };

  const handleSaveServer = (e: React.FormEvent) => {
    e.preventDefault();
    let finalUrl = serverUrl.trim().replace(/\/$/, '');

    if (!finalUrl) {
      alert("لطفا آدرس سرور را وارد کنید");
      return;
    }

    if (!finalUrl.startsWith('http://') && !finalUrl.startsWith('https://')) {
      const hostOnly = finalUrl.split('/')[0].replace(/:\d+$/, '').toLowerCase();
      const isLocal = hostOnly === 'localhost' || hostOnly === '127.0.0.1' || /^192\.168\./.test(hostOnly) || /^10\./.test(hostOnly) || /^172\.(1[6-9]|2\d|3[01])\./.test(hostOnly);
      finalUrl = `${isLocal ? 'http' : 'https'}://${finalUrl}`;
    } else if (/^http:\/\/([a-z0-9-]+\.)*dlkam\.ir(?::\d+)?(?:\/|$)/i.test(finalUrl)) {
      finalUrl = finalUrl.replace(/^http:\/\//i, 'https://').replace(/:80(?=\/|$)/, '');
    }

    setServerHost(finalUrl);
    setServerUrl(finalUrl);

    setShowServerConfig(false);
    setError('');
    setTestStatus('idle');
  };

  const handleRestoreFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!confirm('⚠️ هشدار جدی:\nآیا مطمئن هستید که می‌خواهید این فایل را بازگردانی کنید؟\nتمام اطلاعات فعلی سیستم با اطلاعات این فایل جایگزین خواهد شد و این عملیات غیرقابل بازگشت است.')) {
      e.target.value = '';
      return;
    }

    setRestoring(true);
    const reader = new FileReader();
    
    reader.onload = async (ev) => {
      const base64 = ev.target?.result as string;
      try {
        const response = await apiCall<{success: boolean}>('/emergency-restore', 'POST', { fileData: base64 });
        
        if (response.success) {
          alert('✅ دیتابیس با موفقیت بازگردانی شد.\nصفحه رفرش می‌شود.');
          window.location.reload();
        } else {
          throw new Error("Server returned false");
        }
      } catch (error: any) {
        alert('خطا در بازگردانی دیتابیس: ' + (error.message || 'Unknown Error'));
      } finally {
        setRestoring(false);
        setShowRestoreModal(false);
      }
    };
    
    reader.onerror = () => {
      alert('خطا در خواندن فایل');
      setRestoring(false);
    };

    reader.readAsDataURL(file);
  };

  return (
    <div 
      className={`min-h-screen w-full flex items-center justify-center p-4 md:p-8 relative font-sans overflow-hidden select-none transition-colors duration-700 ${
        isLampOn 
          ? 'bg-[#090d16] text-slate-100' 
          : 'bg-black text-slate-400'
      }`} 
      dir="rtl"
    >
      
      {/* --- REAL HIGH-QUALITY BACKGROUND IMAGE FROM THE PHOTO --- */}
      <motion.div 
        animate={{
          opacity: isLampOn ? 1 : 0
        }}
        transition={{ duration: 0.5, ease: 'easeInOut' }}
        className="absolute inset-0 z-0 select-none pointer-events-none"
        style={{
          backgroundImage: "url('/login-bg.jpg')",
          backgroundPosition: 'center center',
          backgroundSize: 'cover',
          backgroundRepeat: 'no-repeat'
        }}
      />

      {/* Top Floating Control Bar */}
      <div className="absolute top-6 left-6 right-6 flex items-center justify-between z-50">
        {/* Left Side: Server Config and Quick Indicators */}
        <div className="flex items-center gap-3">
          {!isWebApp() && (
            <button 
              onClick={() => setShowServerConfig(!showServerConfig)} 
              className="p-3 bg-slate-900/80 hover:bg-slate-800 text-slate-300 hover:text-amber-400 rounded-2xl border border-slate-700/60 shadow-lg shadow-black/40 backdrop-blur-md transition-all active:scale-95"
              title="تنظیمات آدرس سرور مرکزی"
            >
              <Settings size={20} />
            </button>
          )}
          
          <div className="hidden sm:flex items-center gap-2 px-3.5 py-1.5 bg-slate-900/60 border border-slate-700/50 rounded-full backdrop-blur-md text-xs font-medium text-slate-300">
            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
            <span>
              {isElectronServerMode()
                ? 'دلکام سرور آفلاین | هسته محلی فعال'
                : isElectronClientMode()
                  ? `الکترون کلاینت | ${serverUrl || 'در انتظار تنظیم سرور'}`
                  : isTauriDesktopOnly()
                    ? `تائوری کلاینت | ${serverUrl || 'در انتظار تنظیم سرور'}`
                    : isAndroidApp()
                      ? 'دلکام موبایل | متصل'
                      : isMobileApp()
                        ? 'نسخه تحت وب موبایل'
                        : 'ارتباط امن SSL / 256-Bit'}
            </span>
          </div>
        </div>

        {/* Right Side: Lamp Quick Switch & Emergency Database Restore */}
        <div className="flex items-center gap-3">
          <button 
            onClick={toggleLamp}
            className={`flex items-center gap-2 px-3.5 py-2 rounded-2xl border backdrop-blur-md transition-all text-xs font-bold shadow-lg ${
              isLampOn 
                ? 'bg-amber-500/10 border-amber-500/30 text-amber-300 hover:bg-amber-500/20' 
                : 'bg-slate-900/80 border-slate-700/60 text-slate-400 hover:text-slate-200'
            }`}
            title="کلید روشنایی میز کار"
          >
            {isLampOn ? <Sun size={16} className="text-amber-400 animate-spin-slow"/> : <Moon size={16}/>}
            <span className="hidden sm:inline">{isLampOn ? 'روشنایی فعال' : 'روشنایی خاموش'}</span>
          </button>

          {!isWebApp() && (
            <button 
              onClick={() => setShowRestoreModal(true)} 
              className="p-3 bg-slate-900/80 hover:bg-slate-800 text-amber-400/80 hover:text-amber-300 rounded-2xl border border-slate-700/60 shadow-lg shadow-black/40 backdrop-blur-md transition-all active:scale-95 hidden md:flex"
              title="بازگردانی اضطراری دیتابیس"
            >
              <Database size={20} />
            </button>
          )}
        </div>
      </div>

      {/* --- REALISTIC INTERACTIVE PULL-STRING (سیم کششی خاموش و روشن کردن چراغ) --- */}
      <div className="hidden lg:block absolute inset-0 z-30 pointer-events-none overflow-hidden">
        <div 
          className="absolute left-[67.5%] top-[37%] pointer-events-auto"
          style={{ transform: 'translateX(-50%)' }}
        >
          <motion.div 
            onClick={toggleLamp}
            animate={{ 
              y: isPulling ? 12 : 0,
              opacity: isLampOn ? 0.9 : 0.35
            }}
            whileHover={{ opacity: isLampOn ? 1 : 0.65 }}
            transition={{ 
              y: { type: 'spring', stiffness: 500, damping: 14 },
              opacity: { duration: 0.3 }
            }}
            className="h-[95px] cursor-pointer group flex flex-col items-center"
            title="برای خاموش/روشن کردن چراغ، کلیک کنید"
          >
            {/* Beaded Brass Pull Chain */}
            <div 
              className="w-[2.5px] h-[55px] bg-repeat-y group-hover:scale-x-125 transition-transform duration-500"
              style={{
                backgroundImage: isLampOn 
                  ? 'radial-gradient(circle, #fcd34d 40%, #78350f 95%)'
                  : 'radial-gradient(circle, #b45309 30%, #451a03 90%)',
                backgroundSize: '2.5px 5px'
              }}
            />
            
            {/* Weighted Solid Bronze Bell Tassel (دستگیره آویز) */}
            <div 
              className={`w-2.5 h-6 rounded-b-full rounded-t-sm border shadow-2xl flex flex-col items-center justify-end pb-0.5 group-hover:scale-110 group-active:scale-95 transition-all duration-500 ${
                isLampOn
                  ? 'bg-gradient-to-b from-[#fef3c7] via-[#d97706] to-[#78350f] border-[#fef3c7]/40 shadow-amber-500/20'
                  : 'bg-gradient-to-b from-[#b45309]/50 via-[#78350f]/60 to-[#451a03]/80 border-amber-900/30 shadow-black/80'
              }`}
            >
              <div className={`w-full h-0.5 mb-0.5 transition-all duration-500 ${isLampOn ? 'bg-[#451a03]/50' : 'bg-transparent'}`} />
              <div className={`w-1 h-1 rounded-full transition-all duration-500 ${isLampOn ? 'bg-amber-200/90' : 'bg-white/10'}`} />
            </div>
          </motion.div>
        </div>
      </div>

      {/* --- DESKTOP BRAND TEXT (دقیقاً درون هاله نور زیر چراغ هم‌راستا با محور تقارن عمودی) --- */}
      <div 
        className="hidden lg:flex absolute z-20 flex-col items-center text-center w-full max-w-[500px] px-4 pointer-events-none select-none"
        style={{
          left: '72.8%',
          top: '63%',
          transform: 'translate(-50%, -50%)'
        }}
        dir="rtl"
      >
        <motion.div 
          animate={{ 
            opacity: isLampOn ? 1 : 0.08,
            y: isLampOn ? 0 : 8
          }}
          transition={{ duration: 0.5, ease: 'easeOut' }}
          className="relative w-full flex flex-col items-center text-center"
        >
          <div className={`relative inline-flex items-center gap-2 px-3.5 py-1 rounded-full text-xs font-bold transition-all duration-500 mb-3 ${
            isLampOn
              ? 'bg-amber-500/15 text-amber-300'
              : 'bg-slate-900/40 text-slate-500'
          }`}>
            <Building2 size={14} className={isLampOn ? 'text-amber-400 animate-pulse' : 'text-slate-500'} />
            <span>سامانه یکپارچه مالی و بازرگانی</span>
          </div>
          
          <h2 className={`relative text-2xl xl:text-3xl font-black tracking-tight leading-snug transition-all duration-500 mb-2.5 ${
            isLampOn 
              ? 'text-slate-100 drop-shadow-[0_2px_12px_rgba(0,0,0,0.9)] [text-shadow:_0_0_25px_rgba(251,191,36,0.4)]' 
              : 'text-slate-500'
          }`}>
            مدیریت و کنترل هوشمند سازمانی
          </h2>
          
          <p className={`relative text-xs sm:text-[13px] max-w-sm mx-auto leading-relaxed transition-all duration-500 ${
            isLampOn ? 'text-slate-200/90 font-medium drop-shadow-[0_1px_8px_rgba(0,0,0,0.95)]' : 'text-slate-600'
          }`}>
            سیستم جامع مدیریت کارتابل دستور پرداخت، بیجک انبار، برگه‌های خروج و اسناد اعتباری
          </p>
        </motion.div>
      </div>

      {/* --- DESKTOP / MOBILE STAGE CONTAINER --- */}
      {/* dir="ltr" ensures the first column is on the LEFT (Login card) on all screens */}
      <div className="relative z-10 w-full max-w-7xl mx-auto flex flex-col lg:flex-row items-center justify-start min-h-[620px] px-6 lg:px-12" dir="ltr">
        
        {/* Modern Glass Login Panel (Strictly on the LEFT side on Desktop, Centered on Mobile) */}
        <div className="w-full max-w-md lg:w-[420px] relative z-20 mx-auto lg:mx-0 lg:ml-4 xl:ml-12" dir="rtl">
          
          <motion.div 
            animate={{
              boxShadow: isLampOn 
                ? '0 30px 70px -15px rgba(251, 191, 36, 0.12), 0 0 50px rgba(245, 158, 11, 0.04)'
                : '0 20px 40px -15px rgba(0, 0, 0, 0.8)',
              borderColor: isLampOn ? 'rgba(251, 191, 36, 0.25)' : 'rgba(255, 255, 255, 0.06)'
            }}
            transition={{ duration: 0.5 }}
            className="w-full bg-slate-950/80 backdrop-blur-xl border rounded-[2rem] p-7 sm:p-9 shadow-2xl relative overflow-hidden"
          >
            
            {/* Ambient Top Glow Border inside the Card */}
            <div className={`absolute top-0 left-0 right-0 h-[2px] transition-all duration-700 ${
              isLampOn 
                ? 'bg-gradient-to-r from-transparent via-amber-400 to-transparent opacity-100' 
                : 'bg-gradient-to-r from-transparent via-slate-600 to-transparent opacity-30'
            }`} />

            {showServerConfig ? (
              /* --- SERVER CONFIGURATION VIEW --- */
              <div className="space-y-6 animate-fade-in">
                <div className="flex flex-col items-center text-center">
                  <div className="w-16 h-16 bg-blue-500/10 border border-blue-500/30 rounded-2xl flex items-center justify-center text-blue-400 mb-3 shadow-inner">
                    <Server size={32} />
                  </div>
                  <h3 className="text-xl font-black text-slate-100">تنظیم آدرس سرور مرکزی</h3>
                  <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                    آدرس IP سرور محلی یا دامنه اختصاصی سامانه را وارد نمایید.
                  </p>
                </div>

                <form onSubmit={handleSaveServer} className="space-y-4">
                  <div className="space-y-1.5">
                    <label className="text-xs font-bold text-slate-300 block mr-1">آدرس سرور (به همراه پورت)</label>
                    <div className="relative">
                      <input 
                        type="text" 
                        value={serverUrl} 
                        onChange={(e) => { setServerUrl(e.target.value); setTestStatus('idle'); }} 
                        className="w-full bg-slate-950/80 border border-slate-700/80 rounded-xl px-4 py-3.5 pl-11 text-left dir-ltr font-mono font-bold text-sm text-slate-200 focus:border-amber-400 focus:ring-2 focus:ring-amber-400/20 outline-none transition-all" 
                        placeholder="https://dlkam.ir"
                        autoCapitalize="off"
                        autoCorrect="off"
                      />
                      <Globe size={18} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-500 pointer-events-none" />
                    </div>
                  </div>

                  <div className="space-y-2">
                    <button 
                      type="button" 
                      onClick={testConnection}
                      disabled={!serverUrl || testStatus === 'testing'}
                      className="w-full text-xs bg-slate-800/80 hover:bg-slate-700 text-slate-300 py-3 rounded-xl border border-slate-700 transition-all flex items-center justify-center gap-2 font-bold"
                    >
                      {testStatus === 'testing' ? <Loader2 size={14} className="animate-spin text-amber-400"/> : <Wifi size={14}/>}
                      بررسی وضعیت اتصال
                    </button>
                    
                    {testStatus === 'success' && (
                      <div className="bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 text-xs p-3 rounded-xl flex items-center gap-2 font-medium">
                        <CheckCircle2 size={16} className="shrink-0"/> 
                        <span>{testMessage}</span>
                      </div>
                    )}
                    
                    {testStatus === 'failed' && (
                      <div className="bg-rose-500/10 border border-rose-500/30 text-rose-400 text-xs p-3 rounded-xl flex items-center gap-2 font-medium">
                        <XCircle size={16} className="shrink-0"/> 
                        <span>{testMessage}</span>
                      </div>
                    )}
                  </div>

                  <div className="pt-2 flex gap-3">
                    {!(requiresPreLoginServerConfig() && !hasConfiguredServerHost()) && (
                      <button 
                        type="button"
                        onClick={() => setShowServerConfig(false)}
                        className="w-1/3 bg-slate-800 text-slate-300 py-3.5 rounded-xl font-bold hover:bg-slate-700 text-sm transition-all"
                      >
                        انصراف
                      </button>
                    )}
                    <button 
                      type="submit" 
                      className="w-2/3 bg-amber-500 hover:bg-amber-400 text-slate-950 py-3.5 rounded-xl font-black shadow-lg shadow-amber-500/20 text-sm flex items-center justify-center gap-2 transition-all active:scale-95"
                    >
                      <Save size={18}/>
                      ذخیره و ثبت
                    </button>
                  </div>
                </form>
              </div>
            ) : (
              /* --- PRIMARY LOGIN FORM VIEW --- */
              <div className="space-y-6">

                {/* Form Title & Login State Badge */}
                <div className="flex items-center justify-between">
                  <div>
                    <h1 className="text-xl font-black text-slate-100 flex items-center gap-1.5">
                      <span>ورود به حساب کاربری</span>
                      <Sparkles size={16} className={isLampOn ? 'text-amber-400 animate-pulse' : 'text-slate-600'} />
                    </h1>
                    <p className="text-[11px] text-slate-400 mt-0.5">مشخصات کاربری مجاز خود را وارد کنید</p>
                  </div>
                  
                  {/* Platform Badge */}
                  {(() => {
                    const badge = getPlatformBadgeLabel();
                    return (
                      <div className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[11px] font-bold border backdrop-blur-md shadow-sm ${badge.colorClass}`}>
                        {badge.iconType === 'desktop' && <Monitor size={13} className="text-emerald-400" />}
                        {badge.iconType === 'mobile' && <Smartphone size={13} className="text-purple-400" />}
                        {badge.iconType === 'web' && <Globe size={13} className="text-amber-400" />}
                        <span>{badge.title}</span>
                      </div>
                    );
                  })()}
                </div>

                {/* Error Banner */}
                {error && (
                  <motion.div 
                    initial={{ opacity: 0, y: -10 }}
                    animate={{ opacity: 1, y: 0 }}
                    className="bg-rose-500/10 border border-rose-500/30 text-rose-300 p-3.5 rounded-2xl text-xs text-center font-bold flex flex-col items-center gap-2"
                  >
                    <span>{error}</span>
                    {(error.includes('سرور') || error.includes('ارتباط')) && (
                      <button 
                        type="button" 
                        onClick={() => setShowServerConfig(true)} 
                        className="text-[11px] bg-rose-500/20 hover:bg-rose-500/30 text-rose-200 px-3 py-1 rounded-full flex items-center gap-1 transition-colors"
                      >
                        <RefreshCw size={12}/> بررسی آدرس سرور
                      </button>
                    )}
                  </motion.div>
                )}

                {/* Form Body */}
                <form onSubmit={handleSubmit} className="space-y-4">
                  
                  {/* Saved Usernames Quick Selector + Input */}
                  <div className="space-y-2" ref={dropdownContainerRef}>
                    <label className="text-xs font-bold text-slate-300 block mr-1 flex items-center justify-between">
                      <span>نام کاربری</span>
                      {savedAccounts.length > 0 ? (
                        <button
                          type="button"
                          onClick={() => setShowAccountsDropdown(prev => !prev)}
                          className="text-[11px] text-amber-400 hover:text-amber-300 font-bold flex items-center gap-1 transition-colors cursor-pointer"
                        >
                          <span>لیست کاربران ({savedAccounts.length})</span>
                          <ChevronDown size={13} className={`transition-transform ${showAccountsDropdown ? 'rotate-180' : ''}`} />
                        </button>
                      ) : (
                        <span className="text-[10px] text-slate-500">شناسه پرسنلی / ایمیل</span>
                      )}
                    </label>

                    {/* Quick Select Chips for Saved Usernames */}
                    {savedAccounts.length > 0 && (
                      <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-thin">
                        {savedAccounts.map((acc) => {
                          const isSelected = username.trim().toLowerCase() === acc.username.toLowerCase();
                          return (
                            <button
                              key={acc.username}
                              type="button"
                              onClick={() => selectSavedAccount(acc, true)}
                              className={`group inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-bold border transition-all shrink-0 cursor-pointer ${
                                isSelected
                                  ? 'bg-amber-500/20 border-amber-400/60 text-amber-300 shadow-sm shadow-amber-500/10'
                                  : 'bg-slate-900/70 border-slate-700/70 text-slate-300 hover:bg-slate-800 hover:border-slate-600'
                              }`}
                              title={acc.rememberPassword ? 'رمز عبور ذخیره شده است (کلیک برای بارگذاری)' : 'نیازمند وارد کردن رمز عبور'}
                            >
                              {acc.rememberPassword ? (
                                <KeyRound size={12} className="text-emerald-400 shrink-0" />
                              ) : (
                                <Lock size={12} className="text-slate-400 shrink-0" />
                              )}
                              <span>{acc.fullName ? `${acc.username} (${acc.fullName})` : acc.username}</span>
                              <span
                                role="button"
                                tabIndex={-1}
                                onClick={(e) => handleRemoveSavedAccount(e, acc.username)}
                                className="mr-0.5 p-0.5 rounded-md text-slate-500 hover:text-rose-400 hover:bg-rose-500/10 transition-colors"
                                title="حذف این نام کاربری از لیست"
                              >
                                <Trash2 size={11} />
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}

                    <div className="relative">
                      <input 
                        type="text" 
                        value={username} 
                        onChange={(e) => handleUsernameChange(e.target.value)}
                        onFocus={() => {
                          if (savedAccounts.length > 1) setShowAccountsDropdown(true);
                        }}
                        className="w-full bg-slate-950/70 border border-slate-700/70 rounded-2xl px-4 py-3.5 pr-11 pl-10 text-right text-sm text-slate-100 font-medium placeholder:text-slate-600 focus:border-amber-400 focus:ring-2 focus:ring-amber-400/20 outline-none transition-all" 
                        placeholder="نام کاربری خود را وارد یا از لیست انتخاب کنید"
                        autoComplete="username"
                        required 
                      />
                      <UserIcon size={18} className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-500 pointer-events-none" />
                      {savedAccounts.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setShowAccountsDropdown(prev => !prev)}
                          className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-amber-400 p-1 transition-colors cursor-pointer"
                          title="نمایش لیست نام‌های کاربری"
                        >
                          <ChevronDown size={16} className={`transition-transform ${showAccountsDropdown ? 'rotate-180 text-amber-400' : ''}`} />
                        </button>
                      )}

                      {/* Dropdown Menu of Saved Accounts */}
                      <AnimatePresence>
                        {showAccountsDropdown && savedAccounts.length > 0 && (
                          <motion.div
                            initial={{ opacity: 0, y: -6 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={{ opacity: 0, y: -6 }}
                            transition={{ duration: 0.15 }}
                            className="absolute left-0 right-0 top-full mt-1.5 z-50 bg-slate-900/95 backdrop-blur-xl border border-slate-700/80 rounded-2xl shadow-2xl overflow-hidden max-h-52 overflow-y-auto divide-y divide-slate-800/70"
                          >
                            {savedAccounts.map((acc) => {
                              const isSelected = username.trim().toLowerCase() === acc.username.toLowerCase();
                              return (
                                <div
                                  key={acc.username}
                                  onClick={() => selectSavedAccount(acc, true)}
                                  className={`flex items-center justify-between px-3.5 py-2.5 cursor-pointer transition-colors ${
                                    isSelected ? 'bg-amber-500/15 text-amber-300' : 'hover:bg-slate-800/80 text-slate-200'
                                  }`}
                                >
                                  <div className="flex items-center gap-2.5 min-w-0">
                                    <div className={`w-7 h-7 rounded-xl flex items-center justify-center shrink-0 ${
                                      acc.rememberPassword
                                        ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                                        : 'bg-slate-800 text-slate-400 border border-slate-700'
                                    }`}>
                                      {acc.rememberPassword ? <KeyRound size={14} /> : <Lock size={14} />}
                                    </div>
                                    <div className="min-w-0 text-right">
                                      <div className="text-xs font-extrabold truncate">
                                        {acc.username}
                                        {acc.fullName ? ` (${acc.fullName})` : ''}
                                      </div>
                                      <div className="text-[10px] text-slate-400">
                                        {acc.rememberPassword ? 'رمز عبور ذخیره شده • آماده ورود' : 'بدون رمز ذخیره‌شده • نیازمند وارد کردن رمز'}
                                      </div>
                                    </div>
                                  </div>

                                  <button
                                    type="button"
                                    onClick={(e) => handleRemoveSavedAccount(e, acc.username)}
                                    className="p-1.5 rounded-lg text-slate-500 hover:text-rose-400 hover:bg-rose-500/10 transition-colors shrink-0"
                                    title="حذف حساب از لیست"
                                  >
                                    <Trash2 size={14} />
                                  </button>
                                </div>
                              );
                            })}
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </div>
                  </div>

                  {/* Password Field */}
                  <div className="space-y-1.5">
                    <label className="text-xs font-bold text-slate-300 block mr-1 flex items-center justify-between">
                      <span>کلمه عبور</span>
                      <span className="text-[10px] text-slate-500">
                        {isAutoFilledPassword ? 'رمز ذخیره‌شده بارگذاری شد (دکمه ورود را بزنید)' : 'حساس به حروف بزرگ و کوچک'}
                      </span>
                    </label>
                    <div className="relative">
                      <input 
                        ref={passwordInputRef}
                        type={showPassword ? 'text' : 'password'} 
                        value={password} 
                        onChange={(e) => {
                          userEditedPasswordRef.current = true;
                          decryptReqIdRef.current++;
                          setPassword(e.target.value);
                          setIsAutoFilledPassword(false);
                        }} 
                        className="w-full bg-slate-950/70 border border-slate-700/70 rounded-2xl px-4 py-3.5 pr-11 pl-11 text-right text-sm text-slate-100 font-medium placeholder:text-slate-600 focus:border-amber-400 focus:ring-2 focus:ring-amber-400/20 outline-none transition-all" 
                        placeholder="••••••••"
                        autoComplete="current-password"
                        required 
                      />
                      <Lock size={18} className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-500 pointer-events-none" />
                      
                      <button 
                        type="button"
                        onClick={() => setShowPassword(!showPassword)}
                        className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-300 transition-colors p-1"
                        title={showPassword ? 'مخفی کردن رمز' : 'نمایش رمز'}
                      >
                        {showPassword ? <EyeOff size={16}/> : <Eye size={16}/>}
                      </button>
                    </div>
                  </div>

                  {/* Save Password Checkbox - Desktop DPAPI Secure Storage Only (Hidden on Web & Mobile for Security) */}
                  {!isMobileApp() && !isWebApp() && (
                    <div className="flex items-center justify-between pt-1 pb-1 px-1">
                      <label className="flex items-center gap-2.5 text-xs font-bold text-slate-300 cursor-pointer select-none group">
                        <input 
                          type="checkbox"
                          checked={rememberPassword}
                          onChange={(e) => setRememberPassword(e.target.checked)}
                          className="w-4 h-4 rounded border-slate-700/80 bg-slate-950 text-amber-500 focus:ring-2 focus:ring-amber-400/20 transition-all cursor-pointer accent-amber-500"
                        />
                        <span className="group-hover:text-amber-300 transition-colors">
                          ذخیره رمز عبور با رمزنگاری ویندوز (DPAPI)
                        </span>
                      </label>
                      <span className="text-[10px] text-slate-500">امنیت سیستم‌عاملی</span>
                    </div>
                  )}

                  {/* Submit Button */}
                  <button 
                    type="submit" 
                    disabled={loading} 
                    className="w-full mt-2 bg-gradient-to-r from-amber-500 via-amber-400 to-amber-500 hover:from-amber-400 hover:to-amber-300 text-slate-950 py-4 rounded-2xl font-black text-base shadow-xl shadow-amber-500/20 active:scale-[0.98] transition-all flex items-center justify-center gap-2 disabled:opacity-70 cursor-pointer"
                  >
                    {loading ? (
                      <>
                        <Loader2 className="animate-spin text-slate-950" size={20} />
                        <span>در حال بررسی اعتبار...</span>
                      </>
                    ) : (
                      <>
                        <LogIn size={20} />
                        <span>ورود به سامانه</span>
                      </>
                    )}
                  </button>

                  {/* Footer Action Badges - Always available on Login screen across all environments */}
                  <div className="pt-4 border-t border-slate-800/80 flex items-center justify-between text-[11px] text-slate-400 gap-2 flex-wrap">
                    <button 
                      type="button"
                      onClick={() => {
                        window.dispatchEvent(new CustomEvent('open-network-role-settings'));
                      }}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-blue-500/10 hover:bg-blue-500/20 text-blue-400 font-bold border border-blue-500/20 transition-all cursor-pointer"
                      title="تعیین اینکه این سیستم سرور اصلی است یا کلاینت متصل به سرور مرکزی شبکه"
                    >
                      <Server size={13} className="text-blue-400" />
                      <span>نقش شبکه (سرور/کلاینت)</span>
                    </button>
                    
                    <button 
                      type="button"
                      onClick={() => setShowRestoreModal(true)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-amber-500/10 hover:bg-amber-500/20 text-amber-400 font-bold border border-amber-500/20 transition-all cursor-pointer"
                      title="بازگردانی فایل پشتیبان ZIP یا JSON قبل از ورود"
                    >
                      <Database size={13} className="text-amber-400" />
                      <span>بازیابی دیتابیس / بکاپ</span>
                    </button>
                  </div>

                </form>
              </div>
            )}

          </motion.div>
        </div>

        {/* Mobile-only Brand Text displayed cleanly below card on mobile screens */}
        <div className="lg:hidden mt-6 text-center space-y-2 max-w-sm px-2 select-none">
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-bold bg-amber-500/15 text-amber-300">
            <Building2 size={12} className="text-amber-400" />
            <span>سامانه یکپارچه مالی و بازرگانی</span>
          </div>
          <h2 className="text-lg font-bold text-slate-200">
            مدیریت و کنترل هوشمند سازمانی
          </h2>
          <p className="text-[11px] text-slate-400 leading-relaxed">
            سیستم جامع مدیریت کارتابل دستور پرداخت، بیجک انبار و اسناد اعتباری
          </p>
        </div>

      </div>

      {/* Database Emergency Restore Modal */}
      <AnimatePresence>
        {showRestoreModal && (
          <div className="fixed inset-0 bg-black/85 z-[100] flex items-start pt-16 md:pt-24 pb-32 overflow-y-auto overflow-x-hidden justify-center p-4 backdrop-blur-md">
            <motion.div 
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.9, opacity: 0 }}
              className="bg-slate-900 border border-slate-700/80 rounded-3xl shadow-2xl w-full max-w-sm p-6 text-center text-slate-200"
            >
              <div className="w-16 h-16 bg-amber-500/10 border border-amber-500/30 rounded-2xl flex items-center justify-center mx-auto mb-4 text-amber-400">
                <Database size={32}/>
              </div>
              <h3 className="text-lg font-black text-slate-100 mb-2">بازگردانی دیتابیس و فایل‌های پشتیبان</h3>
              <p className="text-xs text-slate-400 mb-4 leading-relaxed">
                مسیر بازگردانی سرور برای جلوگیری از نفوذ با توکن امضاشده مدیر سیستم محافظت شده است.<br/>
                <span className="text-amber-400 font-bold block mt-1">
                  برای بازگردانی دیتابیس، پس از ورود با حساب مدیر سیستم به «تنظیمات ← مرکز پشتیبان‌گیری ۳گانه» بروید یا در نسخه ویندوز سرور از کنترل پنل سینی ویندوز استفاده کنید.
                </span>
              </p>
              
              <input 
                type="file" 
                ref={restoreFileInputRef} 
                className="hidden" 
                accept=".zip,.json,.txt" 
                onChange={handleRestoreFileChange}
              />
              
              <div className="space-y-3">
                <button 
                  onClick={() => restoreFileInputRef.current?.click()} 
                  disabled={restoring}
                  className="w-full bg-amber-500 hover:bg-amber-400 text-slate-950 py-3.5 rounded-xl font-bold flex items-center justify-center gap-2 shadow-lg shadow-amber-500/20 text-sm transition-all"
                >
                  {restoring ? <Loader2 size={18} className="animate-spin"/> : <UploadCloud size={18}/>}
                  {restoring ? 'در حال بازگردانی...' : 'انتخاب فایل بکاپ'}
                </button>
                <button 
                  onClick={() => setShowRestoreModal(false)} 
                  disabled={restoring}
                  className="w-full bg-slate-800 hover:bg-slate-700 text-slate-300 py-3.5 rounded-xl font-bold text-sm transition-all"
                >
                  انصراف
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* System Footer Tag */}
      <div className="absolute bottom-4 left-6 text-slate-600 text-[11px] font-mono dir-ltr opacity-60">
        {isNative ? (serverUrl || 'Native Mode') : 'Enterprise Security System'}
      </div>

    </div>
  );
};

export default Login;
