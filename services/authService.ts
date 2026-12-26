
import { User, UserRole, SystemSettings, RolePermissions } from '../types';
import { apiCall, setAuthToken, setRefreshToken, setRequestSigningKey, getEffectiveApiUrl, getActorHeaders, getAuthToken, getRefreshToken, clearCachedAppData } from './apiService';
import { isWindowsDesktopApp, isWebApp, isTauriDesktopOnly } from '../utils/platformDetection';

const CURRENT_USER_KEY = 'app_current_user';
export const DESKTOP_SESSION_ACTIVE_KEY = 'dlkam_desktop_session_active';
export const WEB_SESSION_ACTIVE_KEY = 'dlkam_web_session_active';
export const WEB_SESSION_USER_KEY = 'dlkam_web_session_user';
export const WEB_LAST_ACTIVITY_KEY = 'dlkam_web_last_activity';
export const LOGOUT_REASON_KEY = 'dlkam_logout_reason';
export const WEB_IDLE_LIMIT_MS = 60 * 60 * 1000;
export const SAVED_ACCOUNTS_STORAGE_KEY = 'dlkam_saved_accounts_v2';
const TAURI_DPAPI_PREFIX = 'enc:dpapi:v1:';
const PERSISTENT_ACCOUNT_KEYS = [SAVED_ACCOUNTS_STORAGE_KEY, 'dlkam_saved_credentials', 'saved_username'] as const;

export interface SavedAccountEntry {
    username: string;
    fullName?: string;
    role?: string;
    rememberPassword: boolean;
    encodedPassword?: string;
    lastLoginAt: number;
}

const invokeTauriSafe = async <T = any>(cmd: string, args?: Record<string, any>): Promise<T | null> => {
    try {
        if (typeof window === 'undefined' || !isTauriDesktopOnly()) return null;
        const tauriGlobal = (window as any).__TAURI__;
        if (tauriGlobal?.tauri && typeof tauriGlobal.tauri.invoke === 'function') {
            return await tauriGlobal.tauri.invoke(cmd, args);
        }
        if (tauriGlobal && typeof tauriGlobal.invoke === 'function') {
            return await tauriGlobal.invoke(cmd, args);
        }
        const { invoke } = await import('@tauri-apps/api/tauri');
        return await invoke<T>(cmd, args);
    } catch {
        return null;
    }
};

export const encodeSavedPassword = (str: string): string => {
    try {
        if (!str) return '';
        if (typeof window !== 'undefined') {
            const api = (window as any).electronAPI;
            if (api && typeof api.encryptSecretSync === 'function') {
                const enc = api.encryptSecretSync(str);
                if (typeof enc === 'string' && enc.startsWith('enc:v1:')) {
                    return enc;
                }
            }
        }
        // Outside Electron DPAPI sync bridge, never persist reversible password secrets in localStorage
        return '';
    } catch {
        return '';
    }
};

export const encodeSavedPasswordAsync = async (str: string): Promise<string> => {
    try {
        if (!str) return '';
        const electronEnc = encodeSavedPassword(str);
        if (electronEnc) return electronEnc;
        if (isTauriDesktopOnly()) {
            const tauriEnc = await invokeTauriSafe<string>('encrypt_secret', { plain: str });
            if (typeof tauriEnc === 'string' && tauriEnc.startsWith(TAURI_DPAPI_PREFIX)) {
                return tauriEnc;
            }
        }
        return '';
    } catch {
        return '';
    }
};

export const decodeSavedPassword = (str: string): string => {
    try {
        if (!str) return '';
        if (str.startsWith(TAURI_DPAPI_PREFIX)) {
            // Tauri DPAPI ciphertexts must be decrypted via decodeSavedPasswordAsync
            return '';
        }
        if (str.startsWith('enc:v1:')) {
            if (typeof window !== 'undefined') {
                const api = (window as any).electronAPI;
                if (api && typeof api.decryptSecretSync === 'function') {
                    const plain = api.decryptSecretSync(str);
                    return typeof plain === 'string' ? plain : '';
                }
            }
            return '';
        }
        // Legacy migration fallback for reading old entries once
        return decodeURIComponent(atob(str));
    } catch {
        return '';
    }
};

export const decodeSavedPasswordAsync = async (str: string): Promise<string> => {
    try {
        if (!str) return '';
        if (str.startsWith(TAURI_DPAPI_PREFIX)) {
            if (isTauriDesktopOnly()) {
                const plain = await invokeTauriSafe<string>('decrypt_secret', { cipher: str });
                return typeof plain === 'string' ? plain : '';
            }
            return '';
        }
        return decodeSavedPassword(str);
    } catch {
        return '';
    }
};

const syncElectronKV = (key: string, value: string | null): void => {
    try {
        if (typeof window === 'undefined') return;
        const api = (window as any).electronAPI;
        if (api) {
            if (value === null || value === undefined) {
                if (typeof api.removePersistentKV === 'function') {
                    api.removePersistentKV(key).catch?.(() => {});
                }
            } else if (typeof api.syncPersistentKV === 'function') {
                api.syncPersistentKV(key, String(value)).catch?.(() => {});
            }
            return;
        }
        if (isTauriDesktopOnly() && (PERSISTENT_ACCOUNT_KEYS as readonly string[]).includes(key)) {
            invokeTauriSafe('set_persistent_kv', {
                key,
                value: value === null || value === undefined ? null : String(value)
            }).catch(() => {});
        }
    } catch {}
};

const syncDesktopKVAsync = async (key: string, value: string | null): Promise<void> => {
    try {
        if (typeof window === 'undefined') return;
        const api = (window as any).electronAPI;
        if (api) {
            if (value === null || value === undefined) {
                if (typeof api.removePersistentKV === 'function') {
                    await api.removePersistentKV(key).catch(() => {});
                }
            } else if (typeof api.syncPersistentKV === 'function') {
                await api.syncPersistentKV(key, String(value)).catch(() => {});
            }
            return;
        }
        if (isTauriDesktopOnly() && (PERSISTENT_ACCOUNT_KEYS as readonly string[]).includes(key)) {
            await invokeTauriSafe('set_persistent_kv', {
                key,
                value: value === null || value === undefined ? null : String(value)
            });
        }
    } catch {}
};

const readElectronKVValue = (key: string): string | null => {
    try {
        if (typeof window === 'undefined') return null;
        const api = (window as any).electronAPI;
        if (!api || typeof api.getPersistentKVSync !== 'function') return null;
        const disk = api.getPersistentKVSync();
        if (disk && typeof disk[key] === 'string' && disk[key].trim().length > 0) {
            return disk[key];
        }
    } catch {}
    return null;
};

export const hydrateSavedAccountsFromDesktopDisk = async (): Promise<SavedAccountEntry[]> => {
    try {
        if (typeof window === 'undefined') return getSavedAccounts();
        let disk: Record<string, any> | null = null;
        const api = (window as any).electronAPI;
        if (api && typeof api.getPersistentKV === 'function') {
            disk = await api.getPersistentKV();
        } else if (isTauriDesktopOnly()) {
            disk = await invokeTauriSafe<Record<string, any>>('get_persistent_kv');
        }

        if (disk && typeof disk === 'object') {
            const localAccountsRaw = localStorage.getItem(SAVED_ACCOUNTS_STORAGE_KEY);
            const hasLocalAccounts = Boolean(localAccountsRaw && localAccountsRaw !== '[]');
            const diskAccountsRaw = disk[SAVED_ACCOUNTS_STORAGE_KEY];

            if (!hasLocalAccounts && typeof diskAccountsRaw === 'string' && diskAccountsRaw !== '[]') {
                localStorage.setItem(SAVED_ACCOUNTS_STORAGE_KEY, diskAccountsRaw);
                if (typeof disk.dlkam_saved_credentials === 'string') {
                    localStorage.setItem('dlkam_saved_credentials', disk.dlkam_saved_credentials);
                }
                if (typeof disk.saved_username === 'string') {
                    localStorage.setItem('saved_username', disk.saved_username);
                }
            } else if (hasLocalAccounts && typeof diskAccountsRaw === 'string' && diskAccountsRaw !== '[]') {
                // Heal entries missing an encrypted secret if disk backup already holds a valid DPAPI secret
                try {
                    const localList: SavedAccountEntry[] = JSON.parse(localAccountsRaw || '[]');
                    const diskList: SavedAccountEntry[] = JSON.parse(diskAccountsRaw);
                    if (Array.isArray(localList) && Array.isArray(diskList)) {
                        let changed = false;
                        const merged = localList.map((entry) => {
                            if (entry && (!entry.rememberPassword || !entry.encodedPassword)) {
                                const match = diskList.find(
                                    (d) =>
                                        d &&
                                        typeof d.username === 'string' &&
                                        d.username.toLowerCase() === String(entry.username || '').toLowerCase() &&
                                        d.rememberPassword &&
                                        Boolean(d.encodedPassword)
                                );
                                if (match) {
                                    changed = true;
                                    return {
                                        ...entry,
                                        rememberPassword: true,
                                        encodedPassword: match.encodedPassword
                                    };
                                }
                            }
                            return entry;
                        });
                        if (changed) {
                            localStorage.setItem(SAVED_ACCOUNTS_STORAGE_KEY, JSON.stringify(merged));
                        }
                    }
                } catch {}
            }
        }
    } catch {}
    return getSavedAccounts();
};

export const getSavedAccounts = (): SavedAccountEntry[] => {
    try {
        let raw = localStorage.getItem(SAVED_ACCOUNTS_STORAGE_KEY);
        if (!raw || raw === '[]') {
            const fallbackRaw = readElectronKVValue(SAVED_ACCOUNTS_STORAGE_KEY);
            if (fallbackRaw && fallbackRaw !== '[]') {
                raw = fallbackRaw;
                try { localStorage.setItem(SAVED_ACCOUNTS_STORAGE_KEY, fallbackRaw); } catch {}
            }
        }

        let list: SavedAccountEntry[] = [];
        if (raw) {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) {
                list = parsed.filter(item => item && typeof item.username === 'string' && item.username.trim().length > 0);
            }
        }

        // Migrate legacy single-account keys ('dlkam_saved_credentials' and 'saved_username') if not yet in list
        let legacyCredsRaw = localStorage.getItem('dlkam_saved_credentials');
        if (!legacyCredsRaw) {
            const fallbackCreds = readElectronKVValue('dlkam_saved_credentials');
            if (fallbackCreds) {
                legacyCredsRaw = fallbackCreds;
                try { localStorage.setItem('dlkam_saved_credentials', fallbackCreds); } catch {}
            }
        }
        if (legacyCredsRaw) {
            try {
                const legacyCreds = JSON.parse(legacyCredsRaw);
                if (legacyCreds && typeof legacyCreds.username === 'string' && legacyCreds.username.trim()) {
                    const cleanUser = legacyCreds.username.trim();
                    const exists = list.some(a => a.username.toLowerCase() === cleanUser.toLowerCase());
                    if (!exists) {
                        list.push({
                            username: cleanUser,
                            rememberPassword: Boolean(legacyCreds.password),
                            encodedPassword: legacyCreds.password || undefined,
                            lastLoginAt: Date.now()
                        });
                    }
                }
            } catch {}
        }

        let legacyUsername = localStorage.getItem('saved_username');
        if (!legacyUsername) {
            const fallbackUser = readElectronKVValue('saved_username');
            if (fallbackUser) {
                legacyUsername = fallbackUser;
                try { localStorage.setItem('saved_username', fallbackUser); } catch {}
            }
        }
        if (legacyUsername && legacyUsername.trim()) {
            const cleanUser = legacyUsername.trim();
            const exists = list.some(a => a.username.toLowerCase() === cleanUser.toLowerCase());
            if (!exists) {
                list.push({
                    username: cleanUser,
                    rememberPassword: false,
                    lastLoginAt: Date.now() - 1000
                });
            }
        }

        list.sort((a, b) => (b.lastLoginAt || 0) - (a.lastLoginAt || 0));
        return list;
    } catch {
        return [];
    }
};

const persistSavedAccountRecord = (
    user: { username: string; fullName?: string; role?: string },
    encodedSecret: string
): { updated: SavedAccountEntry[]; serializedList: string; serializedCreds: string | null; cleanUsername: string } => {
    const cleanUsername = (user.username || '').trim();
    const existing = getSavedAccounts().filter(
        a => a.username.toLowerCase() !== cleanUsername.toLowerCase()
    );
    const hasEncryptedSecret = Boolean(encodedSecret);

    const newEntry: SavedAccountEntry = {
        username: cleanUsername,
        fullName: user.fullName || undefined,
        role: user.role || undefined,
        rememberPassword: hasEncryptedSecret,
        encodedPassword: hasEncryptedSecret ? encodedSecret : undefined,
        lastLoginAt: Date.now()
    };

    const updated = [newEntry, ...existing];
    const serializedList = JSON.stringify(updated);
    localStorage.setItem(SAVED_ACCOUNTS_STORAGE_KEY, serializedList);
    localStorage.setItem('saved_username', cleanUsername);

    let serializedCreds: string | null = null;
    if (hasEncryptedSecret) {
        serializedCreds = JSON.stringify({
            username: cleanUsername,
            password: newEntry.encodedPassword
        });
        localStorage.setItem('dlkam_saved_credentials', serializedCreds);
    } else {
        localStorage.removeItem('dlkam_saved_credentials');
    }

    return { updated, serializedList, serializedCreds, cleanUsername };
};

export const saveAccountOnLogin = (
    user: { username: string; fullName?: string; role?: string },
    plainPassword: string,
    rememberPassword: boolean
): SavedAccountEntry[] => {
    try {
        const cleanUsername = (user.username || '').trim();
        if (!cleanUsername) return getSavedAccounts();

        const encodedSecret = rememberPassword ? encodeSavedPassword(plainPassword) : '';
        const { updated, serializedList, serializedCreds } = persistSavedAccountRecord(user, encodedSecret);
        syncElectronKV(SAVED_ACCOUNTS_STORAGE_KEY, serializedList);
        syncElectronKV('saved_username', cleanUsername);
        syncElectronKV('dlkam_saved_credentials', serializedCreds);

        return updated;
    } catch {
        return [];
    }
};

export const saveAccountOnLoginAsync = async (
    user: { username: string; fullName?: string; role?: string },
    plainPassword: string,
    rememberPassword: boolean
): Promise<SavedAccountEntry[]> => {
    try {
        const cleanUsername = (user.username || '').trim();
        if (!cleanUsername) return getSavedAccounts();

        const encodedSecret = rememberPassword ? await encodeSavedPasswordAsync(plainPassword) : '';
        const { updated, serializedList, serializedCreds } = persistSavedAccountRecord(user, encodedSecret);
        await Promise.all([
            syncDesktopKVAsync(SAVED_ACCOUNTS_STORAGE_KEY, serializedList),
            syncDesktopKVAsync('saved_username', cleanUsername),
            syncDesktopKVAsync('dlkam_saved_credentials', serializedCreds)
        ]);

        return updated;
    } catch {
        return [];
    }
};

export const removeSavedAccount = (username: string): SavedAccountEntry[] => {
    try {
        const clean = (username || '').trim().toLowerCase();
        const filtered = getSavedAccounts().filter(a => a.username.toLowerCase() !== clean);
        const serializedList = JSON.stringify(filtered);
        localStorage.setItem(SAVED_ACCOUNTS_STORAGE_KEY, serializedList);
        syncElectronKV(SAVED_ACCOUNTS_STORAGE_KEY, serializedList);

        const legacyUser = localStorage.getItem('saved_username');
        if (legacyUser && legacyUser.trim().toLowerCase() === clean) {
            if (filtered.length > 0) {
                localStorage.setItem('saved_username', filtered[0].username);
                syncElectronKV('saved_username', filtered[0].username);
            } else {
                localStorage.removeItem('saved_username');
                syncElectronKV('saved_username', null);
            }
        }
        const legacyCredsRaw = localStorage.getItem('dlkam_saved_credentials');
        if (legacyCredsRaw) {
            try {
                const parsed = JSON.parse(legacyCredsRaw);
                if (parsed?.username?.trim().toLowerCase() === clean) {
                    localStorage.removeItem('dlkam_saved_credentials');
                    syncElectronKV('dlkam_saved_credentials', null);
                }
            } catch {}
        }
        return filtered;
    } catch {
        return [];
    }
};

export const getUsers = async (): Promise<User[]> => {
    return await apiCall<User[]>('/users');
};

export const saveUser = async (user: User): Promise<User[]> => {
    return await apiCall<User[]>('/users', 'POST', user);
};

export const setLogoutReason = (reason: string | null): void => {
    try {
        if (typeof sessionStorage === 'undefined') return;
        if (reason) {
            sessionStorage.setItem(LOGOUT_REASON_KEY, reason);
        } else {
            sessionStorage.removeItem(LOGOUT_REASON_KEY);
        }
    } catch {}
};

export const consumeLogoutReason = (): string => {
    try {
        if (typeof sessionStorage === 'undefined') return '';
        const msg = sessionStorage.getItem(LOGOUT_REASON_KEY) || '';
        if (msg) sessionStorage.removeItem(LOGOUT_REASON_KEY);
        return msg;
    } catch {
        return '';
    }
};

export const touchWebActivity = (): number => {
    const now = Date.now();
    try {
        if (typeof sessionStorage !== 'undefined' && isWebApp()) {
            sessionStorage.setItem(WEB_LAST_ACTIVITY_KEY, String(now));
        }
    } catch {}
    return now;
};

const clearAuthStorage = (): void => {
    try {
        localStorage.removeItem(CURRENT_USER_KEY);
    } catch {}
    setAuthToken(null);
    setRefreshToken(null);
    setRequestSigningKey(null);
    clearCachedAppData();
    try {
        if (typeof sessionStorage !== 'undefined') {
            sessionStorage.removeItem(DESKTOP_SESSION_ACTIVE_KEY);
            sessionStorage.removeItem(WEB_SESSION_ACTIVE_KEY);
            sessionStorage.removeItem(WEB_SESSION_USER_KEY);
            sessionStorage.removeItem(WEB_LAST_ACTIVITY_KEY);
        }
    } catch {}
};

export const updateUser = async (user: User): Promise<User[]> => {
    const current = getCurrentUser();
    if (current && String(current.id) === String(user.id)) {
        const serialized = JSON.stringify(user);
        if (isWebApp()) {
            try {
                if (typeof sessionStorage !== 'undefined') {
                    sessionStorage.setItem(WEB_SESSION_USER_KEY, serialized);
                }
            } catch {}
        } else {
            localStorage.setItem(CURRENT_USER_KEY, serialized);
        }
        if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent('current-user-updated', { detail: user }));
        }
    }
    return await apiCall<User[]>(`/users/${user.id}`, 'PUT', user);
};

export const deleteUser = async (id: string): Promise<User[]> => {
    return await apiCall<User[]>(`/users/${id}`, 'DELETE');
};

export const login = async (username: string, password: string): Promise<User | null> => {
    clearCachedAppData();
    setRequestSigningKey(null);
    const response = await apiCall<any>('/login', 'POST', { username, password });
    const { token, refreshToken, requestSigningKey, expiresInSeconds, password: _ignoredPass, ...safeUser } = response || {};
    if (token) {
        setAuthToken(String(token));
    }
    if (refreshToken) {
        setRefreshToken(String(refreshToken));
    }
    if (requestSigningKey) {
        setRequestSigningKey(String(requestSigningKey));
    }
    const user = safeUser as User;
    setLogoutReason(null);
    if (isWebApp()) {
        // Web Security Policy: Store session ONLY in sessionStorage (never persist across browser close/reopen)
        try {
            localStorage.removeItem(CURRENT_USER_KEY);
        } catch {}
        try {
            if (typeof sessionStorage !== 'undefined') {
                sessionStorage.setItem(WEB_SESSION_USER_KEY, JSON.stringify(user));
                sessionStorage.setItem(WEB_SESSION_ACTIVE_KEY, 'true');
                sessionStorage.setItem(WEB_LAST_ACTIVITY_KEY, String(Date.now()));
            }
        } catch {}
    } else {
        localStorage.setItem(CURRENT_USER_KEY, JSON.stringify(user));
        try {
            if (typeof sessionStorage !== 'undefined') {
                sessionStorage.setItem(DESKTOP_SESSION_ACTIVE_KEY, 'true');
            }
        } catch {}
    }
    return user;
};

export const logout = (): void => {
    try {
        const user = getCurrentUser();
        if (user && typeof fetch === 'function') {
            const url = getEffectiveApiUrl('/api/activity-logs');
            const headers: Record<string, string> = {
                'Content-Type': 'application/json',
                ...getActorHeaders()
            };
            const token = getAuthToken();
            if (token) headers['Authorization'] = `Bearer ${token}`;
            fetch(url, {
                method: 'POST',
                headers,
                keepalive: true,
                body: JSON.stringify({
                    currentUser: {
                        id: user.id,
                        username: user.username,
                        fullName: user.fullName || (user as any).name,
                        role: user.role
                    },
                    module: 'auth',
                    moduleLabel: 'احراز هویت و ورود',
                    action: 'logout',
                    actionLabel: 'خروج از حساب کاربری',
                    actionCategory: 'auth',
                    path: '/logout',
                    targetId: user.id || user.username,
                    details: `خروج کاربر ${user.fullName || user.username}`
                })
            }).catch(() => {});
        }
    } catch {}
    clearAuthStorage();
};

export const getCurrentUser = (): User | null => {
    // 1. Windows Desktop Security Policy:
    // Closing the Windows Desktop app (Tauri / Electron) clears sessionStorage; require active window session.
    if (isWindowsDesktopApp()) {
        try {
            if (typeof sessionStorage !== 'undefined' && sessionStorage.getItem(DESKTOP_SESSION_ACTIVE_KEY) !== 'true') {
                clearAuthStorage();
                return null;
            }
        } catch {}
    }

    // 2. Web Browser Security Policy:
    // - Never auto-login when browser/tab is reopened (sessionStorage is empty on reopen)
    // - Strictly expire session after 1 hour (3600000 ms) of inactivity
    if (isWebApp()) {
        try {
            if (typeof sessionStorage === 'undefined' || sessionStorage.getItem(WEB_SESSION_ACTIVE_KEY) !== 'true') {
                clearAuthStorage();
                return null;
            }
            const lastActivityRaw = sessionStorage.getItem(WEB_LAST_ACTIVITY_KEY);
            const lastActivity = lastActivityRaw ? Number(lastActivityRaw) : 0;
            if (!lastActivity || isNaN(lastActivity) || (Date.now() - lastActivity >= WEB_IDLE_LIMIT_MS)) {
                clearAuthStorage();
                setLogoutReason('نشست کاربری شما در مرورگر وب به دلیل گذشت ۱ ساعت منقضی شد. لطفاً مجدداً وارد شوید.');
                return null;
            }
            const sessionUserRaw = sessionStorage.getItem(WEB_SESSION_USER_KEY);
            if (!sessionUserRaw) {
                clearAuthStorage();
                return null;
            }
            return JSON.parse(sessionUserRaw);
        } catch {
            clearAuthStorage();
            return null;
        }
    }

    // 3. Android & Active Windows Desktop:
    try {
        const stored = localStorage.getItem(CURRENT_USER_KEY);
        if (!stored) return null;
        // Require a valid signed JWT or refresh token so pre-JWT upgraded clients cleanly re-authenticate
        // instead of entering a broken 401/offline loop.
        if (!getAuthToken() && !getRefreshToken()) {
            clearAuthStorage();
            setLogoutReason('به‌روزرسانی امنیتی سرور انجام شده است. لطفاً یک‌بار مجدداً وارد حساب کاربری خود شوید.');
            return null;
        }
        return JSON.parse(stored);
    } catch {
        return null;
    }
};

export const hasPermission = (user: User | null, permissionType: string): boolean => {
  if (!user) return false;
  if (permissionType === 'manage_users') {
    return user.role === UserRole.ADMIN || (Array.isArray(user.roles) && user.roles.includes(UserRole.ADMIN));
  }
  return false;
};

// --- REWRITTEN PERMISSION LOGIC (STRICT MODE & FAILSAFE) ---
export const getRolePermissions = (userRole: string, settings: SystemSettings | null, userObject?: User): RolePermissions => {
    
    // If the user has multiple roles, compile a composite set of permissions
    if (userObject && Array.isArray(userObject.roles) && userObject.roles.length > 0) {
        // If any of the roles is ADMIN, they get everything (highest priority)
        if (userObject.roles.includes(UserRole.ADMIN)) {
            return {
                canViewAll: true, canCreatePaymentOrder: true, canViewPaymentOrders: true, canApproveFinancial: true, canApproveManager: true, canApproveCeo: true, canManageArchiveAttachments: true, canEditOwn: true, canEditAll: true, canDeleteOwn: true, canDeleteAll: true, canManageTrade: true, canManageSettings: true,
                canCreateExitPermit: true, canViewExitPermits: true, canApproveExitCeo: true, canApproveExitFactory: true, canApproveExitWarehouse: true, canApproveExitSecurity: true, canViewExitArchive: true, canEditExitArchive: true,
                canManageWarehouse: true, canViewWarehouseReports: true, canApproveBijak: true,
                canViewSecurity: true, canCreateSecurityLog: true, canApproveSecuritySupervisor: true, canManagePurchase: true,
                canViewNotifications: true, canCreateNotifications: true, canCreateAnnouncements: true,
                canViewCustomerBalances: true, canImportCustomerBalances: true,
                canViewSayan: true, canViewSayanTraz: true, canViewSayanSales: true, canViewSayanInvoices: true, canViewSayanProduction: true, canViewSayanProdReturns: true, canViewSayanCheques: true, canViewSayanRemittances: true, canViewSayanWarehouseOverview: true, canViewSayanWarehouseInventory: true, canViewSayanWarehouseWidget: true,
                canAccessSayanRegistrations: true, canSayanPreInvoices: true,
                canSayanRegisterCheque: true, canSayanEditReceipt: true, canSayanApproveAccounting: true, canSayanApproveCeo: true, canSayanDeleteReceipt: true,
                canAccessChequeReceipts: true,
                canAccessIndustrialErp: true, canErpViewWarehouse: true, canErpManageMasterData: true, canErpWeighAndLabel: true, canErpCancelLabel: true,
                canErpManageBom: true, canErpCalculateCost: true, canErpViewCostPrice: true, canErpViewFinancialAmounts: true,
                canErpCreatePurchase: true, canErpApprovePurchase: true, canErpCreateSalesFromRemittance: true, canErpApproveSales: true, canErpManageReturns: true,
                canErpManageChartOfAccounts: true, canErpCreateVoucher: true, canErpEditVoucher: true, canErpApproveVoucher: true, canErpDeleteVoucher: true,
                canErpViewLedgersAndTraz: true, canErpSyncWithSayan: true, canErpEditSyncedDocuments: true,
                canErpProductionLines: true, canErpWarehouseDocs: true, canErpTreasury: true, canErpOrders: true,
                canErpWarehouseAccounting: true, canErpFinancialStatements: true, canErpPayrollAndAssets: true, canErpManageCompanies: true,
                canAccessBarcodeToPc: true, canUseSayanBarcodeRemittance: true
            };
        }

        // Get permissions for each role
        const permissionsList = userObject.roles.map(role => 
            getRolePermissions(role, settings, { ...userObject, roles: undefined })
        );

        // Merge permissions
        const mergedPerms = { ...permissionsList[0] };
        for (let i = 1; i < permissionsList.length; i++) {
            const currentPerms = permissionsList[i];
            for (const key of Object.keys(currentPerms) as Array<keyof RolePermissions>) {
                if (currentPerms[key] === true) {
                    mergedPerms[key] = true;
                }
            }
        }
        return mergedPerms;
    }

    // 1. ADMIN GETS EVERYTHING (Hard Override)
    if (userRole === UserRole.ADMIN) {
        return {
            canViewAll: true, canCreatePaymentOrder: true, canViewPaymentOrders: true, canApproveFinancial: true, canApproveManager: true, canApproveCeo: true, canManageArchiveAttachments: true, canEditOwn: true, canEditAll: true, canDeleteOwn: true, canDeleteAll: true, canManageTrade: true, canManageSettings: true,
            canCreateExitPermit: true, canViewExitPermits: true, canApproveExitCeo: true, canApproveExitFactory: true, canApproveExitWarehouse: true, canApproveExitSecurity: true, canViewExitArchive: true, canEditExitArchive: true,
            canManageWarehouse: true, canViewWarehouseReports: true, canApproveBijak: true,
            canViewSecurity: true, canCreateSecurityLog: true, canApproveSecuritySupervisor: true, canManagePurchase: true,
            canViewNotifications: true, canCreateNotifications: true, canCreateAnnouncements: true,
            canViewCustomerBalances: true, canImportCustomerBalances: true,
            canViewSayan: true, canViewSayanTraz: true, canViewSayanSales: true, canViewSayanInvoices: true, canViewSayanProduction: true, canViewSayanProdReturns: true, canViewSayanCheques: true, canViewSayanRemittances: true, canViewSayanWarehouseOverview: true, canViewSayanWarehouseInventory: true, canViewSayanWarehouseWidget: true,
            canAccessSayanRegistrations: true, canSayanPreInvoices: true,
            canSayanRegisterCheque: true, canSayanEditReceipt: true, canSayanApproveAccounting: true, canSayanApproveCeo: true, canSayanFinalApprove: true, canSayanDeleteReceipt: true,
            canAccessChequeReceipts: true,
            canAccessDigitalCard: true,
            canManageDigitalCard: true,
            // Purchase-specific permissions hardwired for administrator:
            canView: true, canCreate: true, canApproveTechnical: true, canApproveFactory: true, canApproveCEO: true,
            canManageProformas: true, canSelectProforma: true, canRegisterEntry: true, canCheckQC: true,
            canApproveFactoryFinal: true, canWarehouseFinalize: true, canCommercialFinalize: true,
            canAccessIndustrialErp: true, canErpViewWarehouse: true, canErpManageMasterData: true, canErpWeighAndLabel: true, canErpCancelLabel: true,
            canErpManageBom: true, canErpCalculateCost: true, canErpViewCostPrice: true, canErpViewFinancialAmounts: true,
            canErpCreatePurchase: true, canErpApprovePurchase: true, canErpCreateSalesFromRemittance: true, canErpApproveSales: true, canErpManageReturns: true,
            canErpManageChartOfAccounts: true, canErpCreateVoucher: true, canErpEditVoucher: true, canErpApproveVoucher: true, canErpDeleteVoucher: true,
            canErpViewLedgersAndTraz: true, canErpSyncWithSayan: true, canErpEditSyncedDocuments: true,
            canErpProductionLines: true, canErpWarehouseDocs: true, canErpTreasury: true, canErpOrders: true,
            canErpWarehouseAccounting: true, canErpFinancialStatements: true, canErpPayrollAndAssets: true, canErpManageCompanies: true,
            canAccessBarcodeToPc: true, canUseSayanBarcodeRemittance: true
        };
    }

    // 2. DEFINE DEFAULTS (Base Permissions based on Role Type)
    // Start with all false
    let perms: RolePermissions = {
        canViewAll: false,
        canEditOwn: true, 
        canDeleteOwn: true,
        canCreatePaymentOrder: false, canViewPaymentOrders: false, canApproveFinancial: false, canApproveManager: false, canApproveCeo: false, canManageArchiveAttachments: false, canEditAll: false, canDeleteAll: false,
        canManageTrade: false, canManageSettings: false,
        canCreateExitPermit: false, canViewExitPermits: false, canApproveExitCeo: false, canApproveExitFactory: false, canApproveExitWarehouse: false, canApproveExitSecurity: false, canViewExitArchive: false, canEditExitArchive: false,
        canManageWarehouse: false, canViewWarehouseReports: false, canApproveBijak: false,
        canViewSecurity: false, canCreateSecurityLog: false, canApproveSecuritySupervisor: false,
        canViewNotifications: false, canCreateNotifications: false, canCreateAnnouncements: false,
        canViewCustomerBalances: false, canImportCustomerBalances: false,
        canViewSayan: false, canViewSayanTraz: false, canViewSayanSales: false, canViewSayanInvoices: false, canViewSayanProduction: false, canViewSayanProdReturns: false, canViewSayanCheques: false, canViewSayanRemittances: false, canViewSayanWarehouseOverview: false, canViewSayanWarehouseInventory: false, canViewSayanWarehouseWidget: false,
        canAccessSayanRegistrations: false, canSayanPreInvoices: false,
        canSayanRegisterCheque: false, canSayanEditReceipt: false, canSayanApproveAccounting: false, canSayanApproveCeo: false, canSayanFinalApprove: false, canSayanDeleteReceipt: false,
        canAccessChequeReceipts: false,
        canAccessDigitalCard: false,
        canManageDigitalCard: false,
        canAccessBarcodeToPc: false,
        canUseSayanBarcodeRemittance: false,
        canAccessIndustrialErp: false,
        canErpViewWarehouse: false,
        canErpManageMasterData: false,
        canErpWeighAndLabel: false,
        canErpCancelLabel: false,
        canErpManageBom: false,
        canErpCalculateCost: false,
        canErpViewCostPrice: false,
        canErpViewFinancialAmounts: false,
        canErpCreatePurchase: false,
        canErpApprovePurchase: false,
        canErpCreateSalesFromRemittance: false,
        canErpApproveSales: false,
        canErpManageReturns: false,
        canErpManageChartOfAccounts: false,
        canErpCreateVoucher: false,
        canErpEditVoucher: false,
        canErpApproveVoucher: false,
        canErpDeleteVoucher: false,
        canErpViewLedgersAndTraz: false,
        canErpSyncWithSayan: false,
        canErpEditSyncedDocuments: false,
        canErpProductionLines: false,
        canErpWarehouseDocs: false,
        canErpTreasury: false,
        canErpOrders: false,
        canErpWarehouseAccounting: false,
        canErpFinancialStatements: false,
        canErpPayrollAndAssets: false,
        canErpManageCompanies: false
    };

    // Apply System Defaults (Hardcoded Logic)
    switch (userRole) {
        case UserRole.CEO:
            perms.canViewAll = true;
            perms.canViewPaymentOrders = true;
            perms.canApproveCeo = true;
            perms.canManageArchiveAttachments = true;
            perms.canViewExitPermits = true;
            perms.canApproveExitCeo = true;
            perms.canManageTrade = true;
            perms.canApproveBijak = true;
            perms.canViewSecurity = true;
            perms.canViewCustomerBalances = true;
            perms.canImportCustomerBalances = true;
            perms.canManageDigitalCard = true;
            break;

        case UserRole.FINANCIAL:
            perms.canCreatePaymentOrder = true;
            perms.canViewPaymentOrders = true;
            perms.canApproveFinancial = true;
            perms.canManageArchiveAttachments = true;
            perms.canViewCustomerBalances = true;
            perms.canImportCustomerBalances = true;
            break;

        case UserRole.MANAGER:
            perms.canCreatePaymentOrder = true;
            perms.canViewPaymentOrders = true;
            perms.canApproveManager = true;
            perms.canManageArchiveAttachments = true;
            perms.canViewExitPermits = true; 
            perms.canViewCustomerBalances = true;
            perms.canManageDigitalCard = true;
            break;

        case UserRole.SALES_MANAGER:
            perms.canCreatePaymentOrder = true;
            perms.canCreateExitPermit = true; // Can create exit request
            perms.canViewExitPermits = true; // Can view status
            perms.canViewCustomerBalances = true;
            break;

        case UserRole.FACTORY_MANAGER:
            perms.canViewExitPermits = true;
            perms.canApproveExitFactory = true; // CRITICAL DEFAULT
            perms.canViewSecurity = true;
            break;

        case UserRole.WAREHOUSE_KEEPER:
            perms.canViewExitPermits = true;
            perms.canApproveExitWarehouse = true; // CRITICAL DEFAULT
            perms.canManageWarehouse = true;
            perms.canManagePurchase = true;
            perms.canManageParts = true;
            perms.canCreate = true;
            perms.canCreatePurchaseRequest = true;
            perms.canApproveWarehouseKeeper = true;
            perms.canWarehouseFinalize = true;
            break;

        case UserRole.SECURITY_HEAD:
            perms.canViewExitPermits = true;
            perms.canApproveExitSecurity = true; // CRITICAL DEFAULT
            perms.canViewSecurity = true;
            perms.canApproveSecuritySupervisor = true;
            break;
            
        case UserRole.SECURITY_GUARD:
            perms.canViewExitPermits = true;
            perms.canViewSecurity = true;
            perms.canCreateSecurityLog = true;
            break;
            
        case UserRole.USER:
            perms.canCreatePaymentOrder = true;
            break;

        case UserRole.COMMERCIAL:
            perms.canManagePurchase = true;
            perms.canViewAll = true; // Needs to view requests to see and take action
            // Assign specific default purchase-flow permissions for Commercial role
            perms.canView = true;
            perms.canCommercialFinalize = true;
            perms.canManageProformas = false; // Strictly requires explicit permission in settings
            perms.canSelectProforma = false;
            break;

        case UserRole.QC:
            perms.canView = true;
            perms.canCheckQC = true;
            break;
    }

    // 3. APPLY DATABASE SETTINGS (MERGE)
    const userRoles = Array.from(new Set([
        userRole,
        ...(userObject?.roles || []),
        ...(userObject?.role ? [userObject.role] : [])
    ])).filter(Boolean) as (UserRole | string)[];

    if (settings) {
        for (const r of userRoles) {
            if (settings.rolePermissions && settings.rolePermissions[r]) {
                perms = { ...perms, ...settings.rolePermissions[r] };
            }
            if (settings.purchaseRolePermissions && settings.purchaseRolePermissions[r]) {
                perms = { ...perms, ...settings.purchaseRolePermissions[r] };
            }
        }
    }

    // --- FIX FOR CUSTOM ROLES: ENSURE NO LEAKAGE ---
    // If not a system role, force sensitive permissions off UNLESS explicitly enabled in settings
    const systemRoleIds = Object.values(UserRole);
    if (!systemRoleIds.includes(userRole as any)) {
        const hasWarehouseRole = userRoles.some(r => r === UserRole.WAREHOUSE_KEEPER || String(r).includes('warehouse') || String(r).includes('انبار'));
        if (!settings?.rolePermissions?.[userRole]?.canManageWarehouse && !hasWarehouseRole) {
            perms.canManageWarehouse = false;
        }
        if (!settings?.rolePermissions?.[userRole]?.canAccessChequeReceipts) {
            perms.canAccessChequeReceipts = false;
        }
        if (!settings?.rolePermissions?.[userRole]?.canAccessSayanRegistrations) {
            perms.canAccessSayanRegistrations = false;
        }
        if (!settings?.rolePermissions?.[userRole]?.canSayanPreInvoices) {
            perms.canSayanPreInvoices = false;
        }
        if (!settings?.rolePermissions?.[userRole]?.canSayanRegisterCheque) {
            perms.canSayanRegisterCheque = false;
        }
        if (!settings?.rolePermissions?.[userRole]?.canSayanEditReceipt) {
            perms.canSayanEditReceipt = false;
        }
        if (!settings?.rolePermissions?.[userRole]?.canSayanDeleteReceipt) {
            perms.canSayanDeleteReceipt = false;
        }
        if (!settings?.rolePermissions?.[userRole]?.canSayanApproveAccounting) {
            perms.canSayanApproveAccounting = false;
        }
        if (!settings?.rolePermissions?.[userRole]?.canSayanApproveCeo) {
            perms.canSayanApproveCeo = false;
        }
        if (!settings?.rolePermissions?.[userRole]?.canSayanFinalApprove) {
            perms.canSayanFinalApprove = false;
        }
        if (!settings?.purchaseRolePermissions?.[userRole]?.canManageProformas && !settings?.rolePermissions?.[userRole]?.canManageProformas) {
            perms.canManageProformas = false;
        }
    }

    // 4. FORCE SYSTEM DEFAULTS AGAIN (SAFETY NET)
    // Ensure critical approvals for system roles aren't accidentally disabled by empty settings
    const hasRoleConfig = settings?.rolePermissions && settings.rolePermissions[userRole];

    if (userRole === UserRole.FACTORY_MANAGER && (!hasRoleConfig || settings.rolePermissions[userRole].canApproveExitFactory === undefined)) {
        perms.canApproveExitFactory = true;
    }
    if (userRole === UserRole.WAREHOUSE_KEEPER && (!hasRoleConfig || settings.rolePermissions[userRole].canApproveExitWarehouse === undefined)) {
        perms.canApproveExitWarehouse = true;
    }
    if (userRole === UserRole.SECURITY_HEAD && (!hasRoleConfig || settings.rolePermissions[userRole].canApproveExitSecurity === undefined)) {
        perms.canApproveExitSecurity = true;
    }
    if (userRole === UserRole.CEO) {
        if (!hasRoleConfig || settings.rolePermissions[userRole].canApproveExitCeo === undefined) {
            perms.canApproveExitCeo = true;
        }
        if (!hasRoleConfig || settings.rolePermissions[userRole].canApproveCeo === undefined) {
            perms.canApproveCeo = true;
        }
    }

    // 5. USER SPECIFIC OVERRIDES
    if (userObject) {
        if (userObject.canView !== undefined) {
            perms.canView = userObject.canView;
        }
        if (userObject.canCreate !== undefined) {
            perms.canCreate = userObject.canCreate;
        }
        if (userObject.canManageTrade !== undefined) {
            perms.canManageTrade = userObject.canManageTrade;
        }
        if (userObject.canManageSales !== undefined) {
            perms.canManageSales = userObject.canManageSales;
        }
        if (userObject.canManagePurchase !== undefined) {
            perms.canManagePurchase = userObject.canManagePurchase;
            if (userObject.canManagePurchase) perms.canView = true;
        }
        if (userObject.canManageParts !== undefined) {
            perms.canManageParts = userObject.canManageParts;
        }
        if (userObject.canCreatePurchaseRequest !== undefined) {
            perms.canCreatePurchaseRequest = userObject.canCreatePurchaseRequest;
            if (userObject.canCreatePurchaseRequest) perms.canCreate = true;
        }
        if (userObject.canApproveWarehouseKeeper !== undefined) {
            perms.canApproveWarehouseKeeper = userObject.canApproveWarehouseKeeper;
        }
        if (userObject.canWarehouseFinalize !== undefined) {
            perms.canWarehouseFinalize = userObject.canWarehouseFinalize;
        }
        if (userObject.canApproveTechnical !== undefined) {
            perms.canApproveTechnical = userObject.canApproveTechnical;
        }
        if (userObject.canApproveShiftLeader !== undefined) {
            perms.canApproveShiftLeader = userObject.canApproveShiftLeader;
        }
        if (userObject.canCheckQC !== undefined) {
            perms.canCheckQC = userObject.canCheckQC;
        }
        if (userObject.canRegisterEntry !== undefined) {
            perms.canRegisterEntry = userObject.canRegisterEntry;
        }
        if (userObject.canManageZanjanPurchasing !== undefined) {
            perms.canManageZanjanPurchasing = userObject.canManageZanjanPurchasing;
        }
        if (userObject.canExecuteBuyerZanjan !== undefined) {
            perms.canExecuteBuyerZanjan = userObject.canExecuteBuyerZanjan;
        }
        if (userObject.canApproveFactoryDecision !== undefined) {
            perms.canApproveFactoryDecision = userObject.canApproveFactoryDecision;
        }
        if (userObject.canApproveFactory !== undefined) {
            perms.canApproveFactory = userObject.canApproveFactory;
        }
        if (userObject.canApproveFactoryFinal !== undefined) {
            perms.canApproveFactoryFinal = userObject.canApproveFactoryFinal;
        }
        if (userObject.canApproveCEO !== undefined) {
            perms.canApproveCEO = userObject.canApproveCEO;
        }
        if (userObject.canApproveCommercialManager !== undefined) {
            perms.canApproveCommercialManager = userObject.canApproveCommercialManager;
        }
        if (userObject.canCommercialFinalize !== undefined) {
            perms.canCommercialFinalize = userObject.canCommercialFinalize;
        }
        if (userObject.canViewPricingAndInvoices !== undefined) {
            perms.canViewPricingAndInvoices = userObject.canViewPricingAndInvoices;
        }
        if (userObject.canManageArchiveAttachments !== undefined) {
            perms.canManageArchiveAttachments = userObject.canManageArchiveAttachments;
        }
        if (userObject.canManageProformas !== undefined) {
            perms.canManageProformas = userObject.canManageProformas;
        }
        if (userObject.canSelectProforma !== undefined) {
            perms.canSelectProforma = userObject.canSelectProforma;
        }
        if (typeof userObject.canAccessSayanRegistrations === 'boolean') {
            perms.canAccessSayanRegistrations = userObject.canAccessSayanRegistrations;
        }
        if (typeof userObject.canSayanPreInvoices === 'boolean') {
            perms.canSayanPreInvoices = userObject.canSayanPreInvoices;
        }
        if (typeof userObject.canSayanRegisterCheque === 'boolean') {
            perms.canSayanRegisterCheque = userObject.canSayanRegisterCheque;
        }
        if (typeof userObject.canSayanEditReceipt === 'boolean') {
            perms.canSayanEditReceipt = userObject.canSayanEditReceipt;
        }
        if (typeof userObject.canSayanDeleteReceipt === 'boolean') {
            perms.canSayanDeleteReceipt = userObject.canSayanDeleteReceipt;
        }
        if (typeof userObject.canSayanApproveAccounting === 'boolean') {
            perms.canSayanApproveAccounting = userObject.canSayanApproveAccounting;
        }
        if (typeof userObject.canSayanApproveCeo === 'boolean') {
            perms.canSayanApproveCeo = userObject.canSayanApproveCeo;
        }
        if (typeof userObject.canSayanFinalApprove === 'boolean') {
            perms.canSayanFinalApprove = userObject.canSayanFinalApprove;
        }
        // Check if user is explicitly listed in settings.sayanChequeFinalApprovalUserIds (case-insensitive)
        if (settings?.sayanChequeFinalApprovalUserIds && Array.isArray(settings.sayanChequeFinalApprovalUserIds)) {
            const lowerUserId = String(userObject.id || userObject._id || '').trim().toLowerCase();
            const lowerUsername = String(userObject.username || '').trim().toLowerCase();
            if (settings.sayanChequeFinalApprovalUserIds.some((uid) => {
                const candidate = String(uid || '').trim().toLowerCase();
                if (!candidate) return false;
                return (lowerUserId && candidate === lowerUserId) || (lowerUsername && candidate === lowerUsername);
            })) {
                perms.canSayanFinalApprove = true;
            }
        }
        if (userObject.canAccessChequeReceipts !== undefined) {
            perms.canAccessChequeReceipts = userObject.canAccessChequeReceipts;
        }
        if (userObject.canAccessSecretariat !== undefined) {
            perms.canAccessSecretariat = userObject.canAccessSecretariat;
        }
        if (userObject.canManageSecretariatSettings !== undefined) {
            perms.canManageSecretariatSettings = userObject.canManageSecretariatSettings;
        }
        // --- Barcode & Sayan Scanner & Invoices User Overrides ---
        if (userObject.canAccessBarcodeToPc === true) {
            perms.canAccessBarcodeToPc = true;
        }
        if (userObject.canUseSayanBarcodeRemittance === true) {
            perms.canUseSayanBarcodeRemittance = true;
        }
        if (userObject.canViewSayanInvoices === true) {
            perms.canViewSayanInvoices = true;
        }
        if (userObject.canViewSayanWarehouseInventory === true) {
            perms.canViewSayanWarehouseInventory = true;
        }
        if (userObject.canViewSayanWarehouseOverview === true) {
            perms.canViewSayanWarehouseOverview = true;
        }
        // --- Industrial ERP Granular User Overrides ---
        const erpKeys: (keyof User)[] = [
            'canAccessIndustrialErp',
            'canErpViewWarehouse',
            'canErpManageMasterData',
            'canErpWeighAndLabel',
            'canErpCancelLabel',
            'canErpManageBom',
            'canErpCalculateCost',
            'canErpViewCostPrice',
            'canErpViewFinancialAmounts',
            'canErpCreatePurchase',
            'canErpApprovePurchase',
            'canErpCreateSalesFromRemittance',
            'canErpApproveSales',
            'canErpManageReturns',
            'canErpManageChartOfAccounts',
            'canErpCreateVoucher',
            'canErpEditVoucher',
            'canErpApproveVoucher',
            'canErpDeleteVoucher',
            'canErpViewLedgersAndTraz',
            'canErpSyncWithSayan',
            'canErpEditSyncedDocuments',
            'canErpProductionLines',
            'canErpWarehouseDocs',
            'canErpTreasury',
            'canErpOrders',
            'canErpWarehouseAccounting',
            'canErpFinancialStatements',
            'canErpPayrollAndAssets',
            'canErpManageCompanies'
        ];
        for (const k of erpKeys) {
            if ((userObject as any)[k] === true) {
                (perms as any)[k] = true;
            }
        }
        // Auto-grant module entry if any sub-permission is explicitly enabled via role or user
        if (erpKeys.some(k => k !== 'canAccessIndustrialErp' && Boolean((perms as any)[k]))) {
            perms.canAccessIndustrialErp = true;
        }
    } else {
        const anyErpPerm = [
            'canErpViewWarehouse', 'canErpManageMasterData', 'canErpWeighAndLabel', 'canErpCancelLabel',
            'canErpManageBom', 'canErpCalculateCost', 'canErpCreatePurchase', 'canErpApprovePurchase',
            'canErpCreateSalesFromRemittance', 'canErpApproveSales', 'canErpManageReturns',
            'canErpManageChartOfAccounts', 'canErpCreateVoucher', 'canErpEditVoucher', 'canErpApproveVoucher',
            'canErpDeleteVoucher', 'canErpViewLedgersAndTraz', 'canErpSyncWithSayan', 'canErpEditSyncedDocuments',
            'canErpProductionLines', 'canErpWarehouseDocs', 'canErpTreasury', 'canErpOrders',
            'canErpWarehouseAccounting', 'canErpFinancialStatements', 'canErpPayrollAndAssets', 'canErpManageCompanies'
        ].some(k => Boolean((perms as any)[k]));
        if (anyErpPerm) perms.canAccessIndustrialErp = true;
    }

    // If user has permission to manage/attach files to payment archives, they inherently need view access to payments
    if (perms.canManageArchiveAttachments) {
        perms.canViewPaymentOrders = true;
    }

    return perms;
};
