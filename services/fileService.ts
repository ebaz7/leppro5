import { Capacitor } from '@capacitor/core';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { resolveImageUrl, getAuthToken } from './apiService';
import { FileOpener } from '@capacitor-community/file-opener';
import { Share } from '@capacitor/share';
import { isTauriDesktop, isElectronDesktop, isTauriDesktopOnly, hasPhoneGallery } from '../utils/platformDetection';
import toast from 'react-hot-toast';

declare global {
    interface Window {
        DlkamAndroid?: {
            hasFileInAppFolder: (fileName: string) => boolean;
            getAppFolderFilePath: (fileName: string) => string;
            readAppFolderFileBase64?: (fileName: string) => string;
            downloadFileFromUrlAsync?: (
                requestId: string,
                url: string,
                fileName: string,
                mimeType: string,
                authToken: string,
                openAfter: boolean
            ) => void;
            saveFileToAppFolder: (base64Data: string, fileName: string, mimeType: string) => boolean;
            saveFileToPublicDownloads?: (base64Data: string, fileName: string, mimeType: string) => string;
            openFileFromAppFolder: (fileName: string, mimeType: string) => boolean;
            saveImageToGallery: (base64Data: string, fileName: string, mimeType: string) => boolean;
        };
        __dlkamNativeDownloadEvent?: (payload: any) => void;
    }
}

interface NativeAndroidDownloadResult {
    ok: boolean;
    fileName?: string;
    publicFileName?: string;
    publicSaved?: boolean;
    folder?: string;
    uri?: string;
    opened?: boolean;
    error?: string;
}

const nativeDownloadHandlers = new Map<string, {
    onProgress?: (p: number) => void;
    resolve: (res: NativeAndroidDownloadResult) => void;
    timeoutId: ReturnType<typeof setTimeout>;
}>();

const ensureNativeDownloadDispatcher = () => {
    if (typeof window === 'undefined') return;
    if (typeof window.__dlkamNativeDownloadEvent === 'function') return;
    window.__dlkamNativeDownloadEvent = (payload: any) => {
        try {
            const reqId = String(payload?.requestId || '');
            if (!reqId) return;
            const entry = nativeDownloadHandlers.get(reqId);
            if (!entry) return;
            if (payload?.type === 'progress') {
                const pct = Number(payload?.progress);
                if (!Number.isNaN(pct) && entry.onProgress) {
                    entry.onProgress(Math.max(1, Math.min(99, Math.round(pct))));
                }
                return;
            }
            if (payload?.type === 'done') {
                clearTimeout(entry.timeoutId);
                nativeDownloadHandlers.delete(reqId);
                entry.resolve({
                    ok: Boolean(payload?.ok),
                    fileName: payload?.fileName,
                    publicFileName: payload?.publicFileName,
                    publicSaved: Boolean(payload?.publicSaved),
                    folder: payload?.folder,
                    uri: payload?.uri,
                    opened: Boolean(payload?.opened),
                    error: payload?.error,
                });
            }
        } catch (err) {
            console.warn('Native download event handler warning:', err);
        }
    };
};

const runNativeAndroidUrlDownload = (
    absUrl: string,
    safeName: string,
    mimeType: string,
    openAfter: boolean,
    onProgress?: (p: number) => void
): Promise<NativeAndroidDownloadResult | null> => {
    if (
        typeof window === 'undefined' ||
        !window.DlkamAndroid ||
        typeof window.DlkamAndroid.downloadFileFromUrlAsync !== 'function' ||
        !(absUrl.startsWith('http://') || absUrl.startsWith('https://'))
    ) {
        return Promise.resolve(null);
    }

    ensureNativeDownloadDispatcher();
    const reqId = `dl_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;

    return new Promise((resolve) => {
        const timeoutId = setTimeout(() => {
            nativeDownloadHandlers.delete(reqId);
            resolve({ ok: false, error: 'TIMEOUT' });
        }, 180000); // 3-minute safety timeout for large archives over mobile networks

        nativeDownloadHandlers.set(reqId, { onProgress, resolve, timeoutId });
        try {
            window.DlkamAndroid!.downloadFileFromUrlAsync!(
                reqId,
                absUrl,
                safeName,
                mimeType,
                getAuthToken() || '',
                Boolean(openAfter)
            );
        } catch (err: any) {
            clearTimeout(timeoutId);
            nativeDownloadHandlers.delete(reqId);
            resolve({ ok: false, error: String(err?.message || 'BRIDGE_CALL_ERROR') });
        }
    });
};

const SAVED_FILES_REGISTRY_KEY = 'dlkam_saved_files_v2';
const APP_SUBFOLDER = 'DlkamFiles';

const sanitizeLocalFileName = (name: string): string => {
    const fallback = `file_${Date.now()}`;
    if (!name || !name.trim()) return fallback;
    return name.replace(/[\\/:*?"<>|]/g, '_').trim();
};

const guessMimeType = (fileName: string): string => {
    const lower = (fileName || '').toLowerCase();
    if (lower.endsWith('.pdf')) return 'application/pdf';
    if (lower.endsWith('.xlsx')) return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    if (lower.endsWith('.xls')) return 'application/vnd.ms-excel';
    if (lower.endsWith('.csv')) return 'text/csv';
    if (lower.endsWith('.docx')) return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    if (lower.endsWith('.doc')) return 'application/msword';
    if (lower.endsWith('.png')) return 'image/png';
    if (lower.endsWith('.webp')) return 'image/webp';
    if (lower.endsWith('.gif')) return 'image/gif';
    if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
    if (lower.endsWith('.mp4')) return 'video/mp4';
    if (lower.endsWith('.mp3')) return 'audio/mpeg';
    if (lower.endsWith('.txt')) return 'text/plain';
    if (lower.endsWith('.zip')) return 'application/zip';
    if (lower.endsWith('.sql')) return 'application/sql';
    if (lower.endsWith('.json')) return 'application/json';
    if (lower.endsWith('.gz')) return 'application/gzip';
    return 'application/octet-stream';
};

export const getSavedFilesRegistry = (): Record<string, string> => {
    try {
        const raw = localStorage.getItem(SAVED_FILES_REGISTRY_KEY);
        return raw ? JSON.parse(raw) : {};
    } catch {
        return {};
    }
};

export const markFileAsSavedInRegistry = (fileName: string, uriOrPath: string = 'saved') => {
    try {
        const safeName = sanitizeLocalFileName(fileName);
        const reg = getSavedFilesRegistry();
        reg[safeName] = uriOrPath || 'saved';
        reg[fileName] = uriOrPath || 'saved';
        localStorage.setItem(SAVED_FILES_REGISTRY_KEY, JSON.stringify(reg));
        window.dispatchEvent(new CustomEvent('DLKAM_FILE_SAVED', { detail: { fileName, safeName, uri: uriOrPath } }));
    } catch {}
};

export const isFileMarkedSavedSync = (fileName: string): boolean => {
    if (!fileName) return false;
    const safeName = sanitizeLocalFileName(fileName);
    try {
        if (window.DlkamAndroid && typeof window.DlkamAndroid.hasFileInAppFolder === 'function') {
            if (window.DlkamAndroid.hasFileInAppFolder(safeName)) {
                return true;
            }
        }
    } catch {}
    const reg = getSavedFilesRegistry();
    return Boolean(reg[safeName] || reg[fileName]);
};

const normalizeCandidateNames = (fileNames: string | string[]): string[] => {
    const rawList = Array.isArray(fileNames) ? fileNames : [fileNames];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const item of rawList) {
        if (!item || !item.trim()) continue;
        const safe = sanitizeLocalFileName(item);
        if (!seen.has(safe)) {
            seen.add(safe);
            out.push(safe);
        }
    }
    return out;
};

/**
 * Checks if a file already exists in the app's dedicated storage folder on Android or Windows Desktop.
 */
export const checkFileExists = async (fileName: string): Promise<boolean> => {
    if (!fileName) return false;
    const safeName = sanitizeLocalFileName(fileName);

    // 1. Check Native Android Bridge (DlkamAndroid)
    if (window.DlkamAndroid && typeof window.DlkamAndroid.hasFileInAppFolder === 'function') {
        try {
            const exists = window.DlkamAndroid.hasFileInAppFolder(safeName);
            if (exists) {
                markFileAsSavedInRegistry(fileName, 'android_app_folder');
                return true;
            }
        } catch {}
    }

    // 2. Check Capacitor Filesystem (App-specific External & Data directories)
    if (Capacitor.isNativePlatform()) {
        const candidatePaths = [
            { path: `${APP_SUBFOLDER}/${safeName}`, directory: Directory.External },
            { path: `${APP_SUBFOLDER}/${safeName}`, directory: Directory.Data },
            { path: `Dlkam/${safeName}`, directory: Directory.Documents },
            { path: safeName, directory: Directory.External },
            { path: safeName, directory: Directory.Data },
            { path: safeName, directory: Directory.Documents }
        ];
        for (const cand of candidatePaths) {
            try {
                const stat = await Filesystem.stat(cand);
                if (stat && stat.uri) {
                    markFileAsSavedInRegistry(fileName, stat.uri);
                    return true;
                }
            } catch {}
        }
        return false;
    }

    // 3. Check Windows Electron Desktop Downloads Folder
    if (isElectronDesktop()) {
        const electronBridge = (window as any).electronAPI || (window as any).electron;
        if (electronBridge?.checkLocalFileExists) {
            try {
                const exists = await electronBridge.checkLocalFileExists(safeName);
                if (exists) {
                    markFileAsSavedInRegistry(fileName, 'electron_downloads');
                    return true;
                }
                return false;
            } catch {}
        }
    }

    // 4. Check Windows Tauri Desktop App Folder
    if (isTauriDesktopOnly()) {
        try {
            const { invoke } = await import('@tauri-apps/api/tauri');
            const exists = await invoke<boolean>('check_local_file_exists', { fileName: safeName });
            if (exists) {
                markFileAsSavedInRegistry(fileName, 'tauri_app_folder');
                return true;
            }
            return false;
        } catch {}
    }

    return isFileMarkedSavedSync(fileName);
};

/**
 * Opens an already-downloaded local file immediately WITHOUT re-downloading.
 * Returns { exists, opened } so callers know whether the file is on disk even if no external app can open it.
 */
export const openLocalFileIfExists = async (
    fileNames: string | string[],
    mimeHint?: string
): Promise<{ exists: boolean; opened: boolean; matchedName?: string }> => {
    const candidates = normalizeCandidateNames(fileNames);
    if (candidates.length === 0) return { exists: false, opened: false };

    // 1. Native Android Bridge (DlkamAndroid)
    if (window.DlkamAndroid && typeof window.DlkamAndroid.hasFileInAppFolder === 'function') {
        for (const safeName of candidates) {
            try {
                if (window.DlkamAndroid.hasFileInAppFolder(safeName)) {
                    const mimeType = mimeHint || guessMimeType(safeName);
                    let opened = false;
                    try {
                        opened = Boolean(window.DlkamAndroid.openFileFromAppFolder(safeName, mimeType));
                    } catch {}
                    if (!opened && Capacitor.isNativePlatform()) {
                        try {
                            const absPath = window.DlkamAndroid.getAppFolderFilePath?.(safeName);
                            if (absPath) {
                                const fileUri = absPath.startsWith('file://') ? absPath : `file://${absPath}`;
                                await FileOpener.open({ filePath: fileUri, contentType: mimeType });
                                opened = true;
                            }
                        } catch {}
                    }
                    return { exists: true, opened, matchedName: safeName };
                }
            } catch {}
        }
    }

    // 2. Capacitor Filesystem fallback
    if (Capacitor.isNativePlatform()) {
        for (const safeName of candidates) {
            const checkDirs = [
                { path: `${APP_SUBFOLDER}/${safeName}`, directory: Directory.External },
                { path: `${APP_SUBFOLDER}/${safeName}`, directory: Directory.Data },
                { path: `Dlkam/${safeName}`, directory: Directory.Documents },
                { path: safeName, directory: Directory.External },
                { path: safeName, directory: Directory.Data },
                { path: safeName, directory: Directory.Documents }
            ];
            for (const cand of checkDirs) {
                try {
                    const stat = await Filesystem.stat(cand);
                    if (stat && stat.uri) {
                        const mimeType = mimeHint || guessMimeType(safeName);
                        try {
                            await FileOpener.open({ filePath: stat.uri, contentType: mimeType });
                            return { exists: true, opened: true, matchedName: safeName };
                        } catch {
                            return { exists: true, opened: false, matchedName: safeName };
                        }
                    }
                } catch {}
            }
        }
    }

    // 3. Windows Electron Desktop
    if (isElectronDesktop()) {
        const electronBridge = (window as any).electronAPI || (window as any).electron;
        if (electronBridge?.checkLocalFileExists && electronBridge?.openLocalFile) {
            for (const safeName of candidates) {
                try {
                    const exists = await electronBridge.checkLocalFileExists(safeName);
                    if (exists) {
                        try {
                            await electronBridge.openLocalFile(safeName);
                            return { exists: true, opened: true, matchedName: safeName };
                        } catch (openErr: any) {
                            if (String(openErr?.message || '').includes('LAUNCH_FAILED') && electronBridge?.openLocalFileDir) {
                                await electronBridge.openLocalFileDir(safeName).catch(() => {});
                                return { exists: true, opened: true, matchedName: safeName };
                            }
                            return { exists: true, opened: false, matchedName: safeName };
                        }
                    }
                } catch {}
            }
        }
    }

    // 4. Windows Tauri Desktop
    if (isTauriDesktopOnly()) {
        try {
            const { invoke } = await import('@tauri-apps/api/tauri');
            for (const safeName of candidates) {
                const exists = await invoke<boolean>('check_local_file_exists', { fileName: safeName });
                if (exists) {
                    try {
                        await invoke<string>('open_local_file', { fileName: safeName });
                        return { exists: true, opened: true, matchedName: safeName };
                    } catch {
                        return { exists: true, opened: false, matchedName: safeName };
                    }
                }
            }
        } catch {}
    }

    return { exists: false, opened: false };
};

const base64StringToUint8Array = (b64: string): Uint8Array => {
    const clean = (b64.includes(',') ? b64.split(',')[1] : b64).replace(/\s+/g, '');
    const binary = atob(clean);
    const len = binary.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
        bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
};

/**
 * Reads an already-downloaded local file's raw bytes on Android (zero network traffic, CORS-immune).
 * Used by FileViewerModal to preview cached PDFs/images instantly offline or if no external PDF app is installed.
 */
export const readLocalFileBytes = async (
    fileNames: string | string[]
): Promise<{ bytes: Uint8Array; matchedName: string } | null> => {
    const candidates = normalizeCandidateNames(fileNames);
    if (candidates.length === 0) return null;

    if (
        typeof window !== 'undefined' &&
        window.DlkamAndroid &&
        typeof window.DlkamAndroid.hasFileInAppFolder === 'function' &&
        typeof window.DlkamAndroid.readAppFolderFileBase64 === 'function'
    ) {
        for (const safeName of candidates) {
            try {
                if (window.DlkamAndroid.hasFileInAppFolder(safeName)) {
                    const b64 = window.DlkamAndroid.readAppFolderFileBase64(safeName);
                    if (b64 && b64.length > 0) {
                        return { bytes: base64StringToUint8Array(b64), matchedName: safeName };
                    }
                }
            } catch (err) {
                console.warn('readLocalFileBytes native warning:', err);
            }
        }
    }

    if (Capacitor.isNativePlatform()) {
        for (const safeName of candidates) {
            const checkDirs = [
                { path: `${APP_SUBFOLDER}/${safeName}`, directory: Directory.External },
                { path: `${APP_SUBFOLDER}/${safeName}`, directory: Directory.Data },
                { path: `Dlkam/${safeName}`, directory: Directory.Documents }
            ];
            for (const cand of checkDirs) {
                try {
                    const res = await Filesystem.readFile(cand);
                    if (res && typeof res.data === 'string' && res.data.length > 0) {
                        return { bytes: base64StringToUint8Array(res.data), matchedName: safeName };
                    }
                } catch {}
            }
        }
    }

    return null;
};

/**
 * Downloads a URL directly into Android app cache via native Java HttpURLConnection (CORS-immune)
 * and returns the bytes so FileViewerModal can render PDFs even when WebView fetch is blocked by proxy CORS.
 */
export const downloadToLocalCacheAndroid = async (
    rawUrl: string,
    fileName: string,
    mimeType?: string,
    onProgress?: (p: number) => void
): Promise<{ ok: boolean; bytes?: Uint8Array; savedName?: string }> => {
    const absUrl = toAbsoluteFetchUrl(rawUrl);
    const safeName = sanitizeLocalFileName(fileName || 'document.pdf');
    const resolvedMime = mimeType || guessMimeType(safeName);

    const nativeRes = await runNativeAndroidUrlDownload(absUrl, safeName, resolvedMime, false, onProgress);
    if (!nativeRes || !nativeRes.ok) {
        return { ok: false };
    }
    const savedName = nativeRes.fileName || safeName;
    markFileAsSavedInRegistry(fileName, nativeRes.folder || 'Downloads/Dlkam');
    if (savedName !== fileName) {
        markFileAsSavedInRegistry(savedName, nativeRes.folder || 'Downloads/Dlkam');
    }
    const localData = await readLocalFileBytes([savedName, safeName]);
    return {
        ok: true,
        savedName,
        bytes: localData?.bytes,
    };
};

const toAbsoluteFetchUrl = (rawUrl: string): string => {
    const resolved = resolveImageUrl(rawUrl);
    if (!resolved) return '';
    if (/^(https?:|data:|blob:|file:)/i.test(resolved)) return resolved;
    try {
        if (typeof window !== 'undefined' && window.location?.origin && window.location.origin !== 'null') {
            return new URL(resolved, window.location.origin).href;
        }
    } catch {}
    return resolved;
};

const fetchUrlAsBlob = async (rawUrl: string, onProgress?: (p: number) => void, expectedFileName?: string): Promise<Blob> => {
    const fetchUrl = toAbsoluteFetchUrl(rawUrl);

    if (fetchUrl.startsWith('data:')) {
        if (onProgress) onProgress(50);
        const parts = fetchUrl.split(',');
        const mimeMatch = parts[0].match(/:(.*?);/);
        const mime = mimeMatch ? mimeMatch[1] : 'application/octet-stream';
        const cleanBase64 = (parts[1] || '').replace(/\s+/g, '');
        const bstr = atob(cleanBase64);
        const u8arr = new Uint8Array(bstr.length);
        for (let i = 0; i < bstr.length; i++) {
            u8arr[i] = bstr.charCodeAt(i);
        }
        if (onProgress) onProgress(85);
        return new Blob([u8arr], { type: mime });
    }

    if (onProgress) onProgress(25);
    const token = getAuthToken();
    const isApiEndpoint = fetchUrl.includes('/api/');
    const headers: Record<string, string> = {};
    if (token && !fetchUrl.startsWith('blob:')) {
        headers['Authorization'] = `Bearer ${token}`;
    }

    let response: Response | null = null;
    if (!isApiEndpoint) {
        // Static /uploads/* files: try simple GET first with ZERO custom headers (no CORS preflight!)
        try {
            response = await fetch(fetchUrl);
        } catch {
            response = null;
        }
        if (!response || !response.ok) {
            try {
                response = await fetch(fetchUrl, { headers });
            } catch {}
        }
        if (!response || !response.ok) {
            try {
                response = await fetch(fetchUrl, { headers, credentials: 'include' });
            } catch {}
        }
    } else {
        try {
            response = await fetch(fetchUrl, { headers, credentials: 'include' });
            if (!response.ok) {
                response = await fetch(fetchUrl, { headers });
            }
            if (!response.ok) {
                response = await fetch(fetchUrl);
            }
        } catch {
            response = await fetch(fetchUrl);
        }
    }

    if (!response || !response.ok) {
        throw new Error(`HTTP_${response?.status || 'NETWORK'}`);
    }

    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    const lowerExpected = (expectedFileName || '').toLowerCase();
    if (
        contentType.includes('text/html') &&
        !lowerExpected.endsWith('.html') &&
        !lowerExpected.endsWith('.htm')
    ) {
        throw new Error('UNEXPECTED_HTML_RESPONSE');
    }

    if (onProgress) onProgress(75);
    return await response.blob();
};

/**
 * Saves an image directly into the Android Gallery (Pictures/Dlkam album) or Desktop App Folder.
 */
export const saveImageToGallery = async (
    url: string,
    fileName?: string,
    onProgress?: (p: number) => void
): Promise<boolean> => {
    const safeName = sanitizeLocalFileName(fileName || `Dlkam_Image_${Date.now()}.jpg`);
    const finalImageName = /\.(jpg|jpeg|png|webp|gif)$/i.test(safeName) ? safeName : `${safeName}.jpg`;
    const mimeType = guessMimeType(finalImageName);
    const absUrl = toAbsoluteFetchUrl(url);

    try {
        // 0. Windows Electron Desktop -> Try native main-process download FIRST for HTTP(S) URLs
        // (avoids renderer CORS/mixed-content failures and immediately saves & opens/reveals in Downloads\Dlkam)
        if (isElectronDesktop()) {
            const electronBridge = (window as any).electronAPI || (window as any).electron;
            if (electronBridge?.downloadAndSaveFile && (absUrl.startsWith('http://') || absUrl.startsWith('https://'))) {
                if (onProgress) onProgress(20);
                try {
                    const savedPath = await electronBridge.downloadAndSaveFile({
                        url: absUrl,
                        fileName: finalImageName,
                        openAfter: true,
                        authToken: getAuthToken() || ''
                    });
                    if (onProgress) onProgress(100);
                    markFileAsSavedInRegistry(fileName || finalImageName, savedPath || 'electron_downloads');
                    toast.success(`تصویر ${finalImageName} در پوشه Downloads\\Dlkam ذخیره شد ✓`);
                    return true;
                } catch (streamErr: any) {
                    if (String(streamErr?.message || '').includes('LAUNCH_FAILED')) {
                        if (onProgress) onProgress(100);
                        markFileAsSavedInRegistry(fileName || finalImageName, 'electron_downloads');
                        if (electronBridge?.openLocalFileDir) {
                            await electronBridge.openLocalFileDir(finalImageName).catch(() => {});
                        }
                        toast.success(`تصویر ${finalImageName} در پوشه Downloads\\Dlkam ذخیره شد ✓`);
                        return true;
                    }
                    console.warn('Electron image stream download fallback to blob:', streamErr);
                }
            }
        }

        if (onProgress) onProgress(15);
        const blob = await fetchUrlAsBlob(absUrl, onProgress);
        const effectiveMime = blob.type && blob.type.startsWith('image/') ? blob.type : mimeType;

        // 1. Native Android Bridge -> Directly inserts into Android Gallery (Pictures/Dlkam) with Downloads/AppFolder fallbacks
        if (window.DlkamAndroid) {
            const base64data = await blobToBase64(blob);
            if (typeof window.DlkamAndroid.saveImageToGallery === 'function') {
                try {
                    const ok = window.DlkamAndroid.saveImageToGallery(base64data, finalImageName, effectiveMime);
                    if (ok) {
                        if (onProgress) onProgress(100);
                        markFileAsSavedInRegistry(fileName || finalImageName, 'gallery');
                        toast.success('تصویر با موفقیت در گالری گوشی (آلبوم Dlkam) ذخیره شد 📸');
                        return true;
                    }
                } catch (galErr) {
                    console.warn('DlkamAndroid.saveImageToGallery fallback:', galErr);
                }
            }
            if (typeof window.DlkamAndroid.saveFileToPublicDownloads === 'function') {
                try {
                    const parsed = JSON.parse(window.DlkamAndroid.saveFileToPublicDownloads(base64data, finalImageName, effectiveMime) || '{}');
                    if (parsed.ok) {
                        if (onProgress) onProgress(100);
                        const savedName = parsed.fileName || finalImageName;
                        markFileAsSavedInRegistry(fileName || finalImageName, 'android_downloads');
                        toast.success(`تصویر ${savedName} در پوشه Downloads/Dlkam ذخیره شد 📸`);
                        try { window.DlkamAndroid.openFileFromAppFolder?.(savedName, effectiveMime); } catch {}
                        return true;
                    }
                } catch (dlErr) {
                    console.warn('DlkamAndroid.saveFileToPublicDownloads image fallback:', dlErr);
                }
            }
            if (typeof window.DlkamAndroid.saveFileToAppFolder === 'function') {
                try {
                    const saved = window.DlkamAndroid.saveFileToAppFolder(base64data, finalImageName, effectiveMime);
                    if (saved) {
                        if (onProgress) onProgress(100);
                        markFileAsSavedInRegistry(fileName || finalImageName, 'android_app_folder');
                        toast.success(`تصویر ${finalImageName} در حافظه برنامه ذخیره شد 📸`);
                        try { window.DlkamAndroid.openFileFromAppFolder?.(finalImageName, effectiveMime); } catch {}
                        return true;
                    }
                } catch (appErr) {
                    console.warn('DlkamAndroid.saveFileToAppFolder image fallback:', appErr);
                }
            }
        }

        // 2. Capacitor Native Fallback (Saves in App Dedicated Folder + Media/Documents)
        if (Capacitor.isNativePlatform()) {
            const base64data = await blobToBase64(blob);
            let savedUri = '';
            const targetDirs = [Directory.External, Directory.Data];
            for (const dir of targetDirs) {
                try {
                    const res = await Filesystem.writeFile({
                        path: `${APP_SUBFOLDER}/${finalImageName}`,
                        data: base64data,
                        directory: dir,
                        recursive: true
                    });
                    if (res?.uri) {
                        savedUri = res.uri;
                        break;
                    }
                } catch {}
            }
            try {
                await Filesystem.writeFile({
                    path: `Dlkam/${finalImageName}`,
                    data: base64data,
                    directory: Directory.Documents,
                    recursive: true
                });
            } catch {}

            if (savedUri) {
                if (onProgress) onProgress(100);
                markFileAsSavedInRegistry(fileName || finalImageName, savedUri);
                toast.success('تصویر در پوشه Documents/Dlkam و حافظه برنامه ذخیره شد 📸');
                try {
                    await FileOpener.open({ filePath: savedUri, contentType: effectiveMime });
                } catch {}
                return true;
            }
        }

        // 3. Windows Electron Desktop blob fallback (for data:/blob: URLs or if stream failed)
        if (isElectronDesktop()) {
            const electronBridge = (window as any).electronAPI || (window as any).electron;
            if (electronBridge?.saveLocalFile || electronBridge?.saveAndOpenLocalFile) {
                try {
                    const arrayBuffer = await blob.arrayBuffer();
                    const bytes = Array.from(new Uint8Array(arrayBuffer));
                    const savedPath = electronBridge.saveLocalFile
                        ? await electronBridge.saveLocalFile(finalImageName, bytes, true)
                        : await electronBridge.saveAndOpenLocalFile(finalImageName, bytes);
                    if (onProgress) onProgress(100);
                    markFileAsSavedInRegistry(fileName || finalImageName, savedPath || 'electron_downloads');
                    toast.success(`تصویر ${finalImageName} در پوشه Downloads\\Dlkam ویندوز ذخیره شد ✓`);
                    return true;
                } catch (saveErr: any) {
                    if (String(saveErr?.message || '').includes('LAUNCH_FAILED')) {
                        if (onProgress) onProgress(100);
                        markFileAsSavedInRegistry(fileName || finalImageName, 'electron_downloads');
                        if (electronBridge?.openLocalFileDir) {
                            await electronBridge.openLocalFileDir(finalImageName).catch(() => {});
                        }
                        toast.success(`تصویر ${finalImageName} در پوشه Downloads\\Dlkam ویندوز ذخیره شد ✓`);
                        return true;
                    }
                    console.warn('Electron blob image save fallback failed:', saveErr);
                }
            }
        }

        // 4. Windows Tauri Desktop (Saves directly to Downloads\Dlkam folder)
        if (isTauriDesktopOnly()) {
            try {
                const { invoke } = await import('@tauri-apps/api/tauri');
                const arrayBuffer = await blob.arrayBuffer();
                const bytes = Array.from(new Uint8Array(arrayBuffer));
                const savedPath = await invoke<string>('save_and_open_local_file', {
                    fileName: finalImageName,
                    bytes,
                    openAfter: true
                });
                if (onProgress) onProgress(100);
                markFileAsSavedInRegistry(fileName || finalImageName, savedPath);
                toast.success('تصویر در پوشه Downloads\\Dlkam ویندوز ذخیره شد ✓');
                return true;
            } catch {}
        }

        // 5. Standard Web Browser fallback
        if (onProgress) onProgress(100);
        const blobUrl = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.style.display = 'none';
        a.href = blobUrl;
        a.download = finalImageName;
        document.body.appendChild(a);
        a.click();
        setTimeout(() => {
            window.URL.revokeObjectURL(blobUrl);
            try { document.body.removeChild(a); } catch {}
        }, 3000);
        markFileAsSavedInRegistry(fileName || finalImageName, 'web');
        toast.success(hasPhoneGallery() ? 'تصویر ذخیره شد' : 'تصویر با موفقیت دانلود شد ✓');
        return true;
    } catch (err) {
        console.error('saveImageToGallery error:', err);
        toast.error(hasPhoneGallery() ? 'خطا در ذخیره تصویر در گالری' : 'خطا در دانلود تصویر');
        return false;
    }
};

export interface DownloadAndOpenOptions {
    openAfter?: boolean;
    alternateNames?: string[];
    silentToast?: boolean;
}

/**
 * Downloads a file once into the app's dedicated folder on Android or Windows Desktop,
 * marks it as saved so subsequent taps open it immediately from local storage without re-downloading.
 */
export const downloadAndOpenFile = async (
    url: string,
    fileName: string,
    onProgress?: (p: number) => void,
    allowCache: boolean = true,
    options?: DownloadAndOpenOptions
): Promise<boolean> => {
    const safeName = sanitizeLocalFileName(fileName || 'document.pdf');
    const mimeType = guessMimeType(safeName);
    const isImage = /^image\//.test(mimeType);
    const openAfter = options?.openAfter !== false;
    const silentToast = Boolean(options?.silentToast);
    const allCandidateNames = normalizeCandidateNames([fileName, safeName, ...(options?.alternateNames || [])]);

    try {
        // If it's an image on Android (Capacitor or native WebView bridge), save directly to Gallery/Downloads
        if (isImage && (Capacitor.isNativePlatform() || Boolean(window.DlkamAndroid))) {
            return await saveImageToGallery(url, safeName, onProgress);
        }

        // 0. If cached locally on Android/Desktop, NEVER re-download — open immediately (if requested) and return true!
        if (allowCache && (window.DlkamAndroid || Capacitor.isNativePlatform() || isElectronDesktop() || isTauriDesktopOnly())) {
            if (!openAfter) {
                for (const cname of allCandidateNames) {
                    if (await checkFileExists(cname)) {
                        if (onProgress) onProgress(100);
                        for (const n of allCandidateNames) {
                            markFileAsSavedInRegistry(n, 'local_cache');
                        }
                        return true;
                    }
                }
            } else {
                const localCheck = await openLocalFileIfExists(allCandidateNames, mimeType);
                if (localCheck.exists) {
                    if (onProgress) onProgress(100);
                    for (const cname of allCandidateNames) {
                        markFileAsSavedInRegistry(cname, 'local_cache');
                    }
                    if (localCheck.opened) {
                        return true;
                    }
                    // File exists locally, but no external app could open it — DO NOT re-download!
                    if (!silentToast) {
                        toast.success(`فایل ${safeName} قبلاً در حافظه برنامه ذخیره شده است.`);
                    }
                    return true;
                }
            }
        }

        const absUrl = toAbsoluteFetchUrl(url);

        // 1. Android Native Bridge (DlkamAndroid) -> Prefer native Java streaming download (CORS-immune, zero Base64/OOM limit)
        if (window.DlkamAndroid && typeof window.DlkamAndroid.hasFileInAppFolder === 'function') {
            if (typeof window.DlkamAndroid.downloadFileFromUrlAsync === 'function' && (absUrl.startsWith('http://') || absUrl.startsWith('https://'))) {
                if (onProgress) onProgress(5);
                const streamRes = await runNativeAndroidUrlDownload(absUrl, safeName, mimeType, openAfter, onProgress);
                if (streamRes && streamRes.ok) {
                    if (onProgress) onProgress(100);
                    const savedFolderLabel = streamRes.publicSaved ? 'Downloads/Dlkam' : 'حافظه اختصاصی برنامه (DlkamFiles)';
                    const displayName = streamRes.publicFileName || streamRes.fileName || safeName;
                    for (const cname of allCandidateNames) {
                        markFileAsSavedInRegistry(cname, savedFolderLabel);
                    }
                    if (streamRes.fileName) {
                        markFileAsSavedInRegistry(streamRes.fileName, savedFolderLabel);
                    }
                    if (!silentToast) {
                        toast.success(`فایل ${displayName} در پوشه ${savedFolderLabel} ذخیره شد ✓`);
                    }
                    return true;
                }
                console.warn('DlkamAndroid native streaming download returned error, falling back:', streamRes?.error);
            }

            // Compatibility fallback for older APKs or data:/blob: URLs
            try {
                if (onProgress) onProgress(15);
                const blob = await fetchUrlAsBlob(absUrl, onProgress, safeName);
                const base64data = await blobToBase64(blob);
                let saved = false;
                let actualSavedName = safeName;
                let savedFolderLabel = 'Downloads/Dlkam';
                if (typeof window.DlkamAndroid.saveFileToPublicDownloads === 'function') {
                    try {
                        const parsed = JSON.parse(window.DlkamAndroid.saveFileToPublicDownloads(base64data, safeName, mimeType) || '{}');
                        saved = Boolean(parsed.ok);
                        if (parsed.fileName) actualSavedName = parsed.fileName;
                        if (!parsed.publicSaved) savedFolderLabel = 'حافظه اختصاصی برنامه (DlkamFiles)';
                    } catch {
                        saved = false;
                    }
                }
                if (!saved && typeof window.DlkamAndroid.saveFileToAppFolder === 'function') {
                    try {
                        saved = window.DlkamAndroid.saveFileToAppFolder(base64data, safeName, mimeType);
                    } catch {
                        saved = false;
                    }
                }
                if (saved) {
                    if (onProgress) onProgress(100);
                    for (const cname of allCandidateNames) {
                        markFileAsSavedInRegistry(cname, savedFolderLabel);
                    }
                    if (!silentToast) {
                        toast.success(`فایل ${actualSavedName} در پوشه ${savedFolderLabel} ذخیره شد ✓`);
                    }
                    if (openAfter) {
                        try {
                            window.DlkamAndroid.openFileFromAppFolder(safeName, mimeType);
                        } catch {}
                    }
                    return true;
                }
            } catch (androidBridgeErr) {
                console.warn('DlkamAndroid download fallback to Capacitor Filesystem:', androidBridgeErr);
            }
        }

        // 2. Capacitor Native Environment -> Write to public Documents/Dlkam AND App External storage
        if (Capacitor.isNativePlatform()) {
            let fileUri = '';

            if (onProgress) onProgress(15);
            const blob = await fetchUrlAsBlob(absUrl, onProgress, safeName);
            const base64data = await blobToBase64(blob);

            let publicDocUri = '';
            try {
                const docRes = await Filesystem.writeFile({
                    path: `Dlkam/${safeName}`,
                    data: base64data,
                    directory: Directory.Documents,
                    recursive: true
                });
                if (docRes?.uri) publicDocUri = docRes.uri;
            } catch {}

            const writeTargets = [
                { path: `${APP_SUBFOLDER}/${safeName}`, directory: Directory.External },
                { path: `${APP_SUBFOLDER}/${safeName}`, directory: Directory.Data },
                { path: safeName, directory: Directory.External },
                { path: safeName, directory: Directory.Data }
            ];

            for (const target of writeTargets) {
                try {
                    const result = await Filesystem.writeFile({
                        path: target.path,
                        data: base64data,
                        directory: target.directory,
                        recursive: true
                    });
                    if (result && result.uri) {
                        fileUri = result.uri;
                        break;
                    }
                } catch (writeErr) {
                    console.warn('Write attempt failed for target:', target.directory, writeErr);
                }
            }
            if (!fileUri && publicDocUri) {
                fileUri = publicDocUri;
            }

            if (!fileUri) {
                throw new Error('UNABLE_TO_WRITE_APP_STORAGE');
            }

            if (onProgress) onProgress(100);
            for (const cname of allCandidateNames) {
                markFileAsSavedInRegistry(cname, fileUri);
            }
            if (!silentToast) {
                toast.success(
                    publicDocUri
                        ? `فایل ${safeName} در پوشه Documents/Dlkam ذخیره شد ✓`
                        : `فایل ${safeName} در حافظه برنامه ذخیره شد ✓`
                );
            }

            if (openAfter) {
                try {
                    await FileOpener.open({ filePath: fileUri, contentType: mimeType });
                } catch (openErr) {
                    console.warn('FileOpener failed, falling back to Share:', openErr);
                    try {
                        await Share.share({
                            title: safeName,
                            url: fileUri,
                            dialogTitle: `باز کردن ${safeName}`
                        });
                    } catch {}
                }
            }
            return true;
        }

        // 3. Windows Electron Desktop - Save directly to Windows Downloads\Dlkam folder
        if (isElectronDesktop()) {
            const electronBridge = (window as any).electronAPI || (window as any).electron;
            if (electronBridge?.downloadAndSaveFile && (absUrl.startsWith('http://') || absUrl.startsWith('https://'))) {
                if (onProgress) onProgress(20);
                const unsubscribe = typeof electronBridge.onDownloadProgress === 'function'
                    ? electronBridge.onDownloadProgress((p: any) => {
                        if (p && typeof p.pct === 'number' && onProgress) {
                            onProgress(p.pct);
                        }
                    })
                    : null;
                try {
                    const savedPath = await electronBridge.downloadAndSaveFile({
                        url: absUrl,
                        fileName: safeName,
                        openAfter,
                        authToken: getAuthToken() || ''
                    });
                    if (onProgress) onProgress(100);
                    for (const cname of allCandidateNames) {
                        markFileAsSavedInRegistry(cname, savedPath || 'electron_downloads');
                    }
                    if (!silentToast) {
                        toast.success(`فایل ${safeName} در پوشه Downloads\\Dlkam ذخیره شد ✓`);
                    }
                    return true;
                } catch (streamErr: any) {
                    if (String(streamErr?.message || '').includes('LAUNCH_FAILED')) {
                        if (onProgress) onProgress(100);
                        for (const cname of allCandidateNames) {
                            markFileAsSavedInRegistry(cname, 'electron_downloads');
                        }
                        if (electronBridge?.openLocalFileDir) {
                            await electronBridge.openLocalFileDir(safeName).catch(() => {});
                        }
                        if (!silentToast) {
                            toast.success(`فایل ${safeName} در پوشه Downloads\\Dlkam ذخیره شد ✓`);
                        }
                        return true;
                    }
                    console.warn('Electron downloadAndSaveFile fallback to renderer blob:', streamErr);
                } finally {
                    if (unsubscribe) unsubscribe();
                }
            }

            if (electronBridge?.saveLocalFile || electronBridge?.saveAndOpenLocalFile) {
                try {
                    if (onProgress) onProgress(20);
                    const blob = await fetchUrlAsBlob(absUrl, onProgress, safeName);
                    const arrayBuffer = await blob.arrayBuffer();
                    const bytes = Array.from(new Uint8Array(arrayBuffer));
                    const savedPath = electronBridge.saveLocalFile
                        ? await electronBridge.saveLocalFile(safeName, bytes, openAfter)
                        : await electronBridge.saveAndOpenLocalFile(safeName, bytes);
                    if (onProgress) onProgress(100);
                    for (const cname of allCandidateNames) {
                        markFileAsSavedInRegistry(cname, savedPath || 'electron_downloads');
                    }
                    if (!silentToast) {
                        toast.success(`فایل ${safeName} در پوشه Downloads\\Dlkam ذخیره شد ✓`);
                    }
                    return true;
                } catch (saveErr: any) {
                    if (String(saveErr?.message || '').includes('LAUNCH_FAILED')) {
                        if (onProgress) onProgress(100);
                        for (const cname of allCandidateNames) {
                            markFileAsSavedInRegistry(cname, 'electron_downloads');
                        }
                        if (electronBridge?.openLocalFileDir) {
                            await electronBridge.openLocalFileDir(safeName).catch(() => {});
                        }
                        if (!silentToast) {
                            toast.success(`فایل ${safeName} در پوشه Downloads\\Dlkam ذخیره شد ✓`);
                        }
                        return true;
                    }
                    console.warn('Electron local file save fallback to web:', saveErr);
                }
            }
        }

        // 4. Windows Tauri Desktop - Save directly to Windows Downloads\Dlkam folder
        if (isTauriDesktopOnly()) {
            try {
                const { invoke } = await import('@tauri-apps/api/tauri');
                if (onProgress) onProgress(20);
                const blob = await fetchUrlAsBlob(absUrl, onProgress, safeName);
                const arrayBuffer = await blob.arrayBuffer();
                const bytes = Array.from(new Uint8Array(arrayBuffer));
                const isRawBankOrDataExt = /\.(ccti|sql|json|gz|bak|log)$/i.test(safeName);
                const shouldLaunch = openAfter && !isRawBankOrDataExt;
                let savedPath = '';
                try {
                    savedPath = await invoke<string>('save_and_open_local_file', {
                        fileName: safeName,
                        bytes,
                        openAfter: shouldLaunch
                    });
                } catch (launchErr) {
                    const existsOnDisk = await invoke<boolean>('check_local_file_exists', { fileName: safeName }).catch(() => false);
                    if (!existsOnDisk) {
                        savedPath = await invoke<string>('save_and_open_local_file', {
                            fileName: safeName,
                            bytes,
                            openAfter: false
                        });
                    } else {
                        savedPath = 'tauri_downloads';
                    }
                    await invoke('open_local_file_dir', { fileName: safeName }).catch(() => {});
                    console.warn('Tauri launch fallback (file saved & folder opened):', launchErr);
                }
                if (isRawBankOrDataExt) {
                    await invoke('open_local_file_dir', { fileName: safeName }).catch(() => {});
                }
                if (onProgress) onProgress(100);
                for (const cname of allCandidateNames) {
                    markFileAsSavedInRegistry(cname, savedPath || 'tauri_downloads');
                }
                if (!silentToast) {
                    toast.success(
                        shouldLaunch
                            ? `فایل ${safeName} در پوشه Downloads\\Dlkam ذخیره و باز شد ✓`
                            : `فایل ${safeName} در پوشه Downloads\\Dlkam ذخیره شد ✓`
                    );
                }
                return true;
            } catch (tauriErr) {
                console.warn('Tauri local file save fallback to web:', tauriErr);
            }
        }

        // 5. Web Environment & Download Fallback
        if (onProgress) onProgress(30);
        try {
            const blob = await fetchUrlAsBlob(absUrl, onProgress, safeName);
            return await saveBlobAndOpenFile(blob, safeName);
        } catch (webFetchErr) {
            console.warn('Blob fetch download fallback to direct anchor:', webFetchErr);
        }

        if (onProgress) onProgress(100);
        let fetchUrl = resolveImageUrl(url);
        const token = getAuthToken();
        if (token && fetchUrl.includes('/api/') && !fetchUrl.includes('token=')) {
            fetchUrl += (fetchUrl.includes('?') ? '&' : '?') + `token=${encodeURIComponent(token)}`;
        }
        const a = document.createElement('a');
        a.href = fetchUrl;
        a.download = safeName;
        a.rel = 'noopener';
        a.target = '_blank';
        document.body.appendChild(a);
        a.click();
        setTimeout(() => {
            try { document.body.removeChild(a); } catch {}
        }, 500);
        for (const cname of allCandidateNames) {
            markFileAsSavedInRegistry(cname, 'web');
        }
        return true;
    } catch (err) {
        console.error('Download error:', err);
        if (!silentToast) {
            toast.error('خطا در دریافت یا باز کردن فایل. لطفاً اتصال به سرور را بررسی کنید.');
        }
        return false;
    }
};

export const saveBlobAndOpenFile = async (blob: Blob, fileName: string): Promise<boolean> => {
    const safeName = sanitizeLocalFileName(fileName || `file_${Date.now()}`);
    const mimeType = blob.type || guessMimeType(safeName);

    // 1. Android Native Bridge -> Saves directly to public Downloads/Dlkam (or Pictures/Dlkam for images)
    if (window.DlkamAndroid && typeof window.DlkamAndroid.saveFileToAppFolder === 'function') {
        try {
            const base64data = await blobToBase64(blob);
            const isImg = /^image\//.test(mimeType) || /\.(jpg|jpeg|png|webp|gif)$/i.test(safeName);
            if (isImg && hasPhoneGallery()) {
                const ok = window.DlkamAndroid.saveImageToGallery(base64data, safeName, mimeType);
                if (ok) {
                    markFileAsSavedInRegistry(fileName, 'gallery');
                    toast.success('تصویر در گالری گوشی (آلبوم Pictures/Dlkam) ذخیره شد 📸');
                    return true;
                }
            } else {
                let ok = false;
                let actualSavedName = safeName;
                let savedFolderLabel = 'Downloads/Dlkam';
                if (typeof window.DlkamAndroid.saveFileToPublicDownloads === 'function') {
                    try {
                        const parsed = JSON.parse(window.DlkamAndroid.saveFileToPublicDownloads(base64data, safeName, mimeType) || '{}');
                        ok = Boolean(parsed.ok);
                        if (parsed.fileName) actualSavedName = parsed.fileName;
                        if (!parsed.publicSaved) savedFolderLabel = 'حافظه اختصاصی برنامه (DlkamFiles)';
                    } catch {
                        ok = false;
                    }
                }
                if (!ok) {
                    ok = window.DlkamAndroid.saveFileToAppFolder(base64data, safeName, mimeType);
                }
                if (ok) {
                    markFileAsSavedInRegistry(fileName, savedFolderLabel);
                    toast.success(`فایل ${actualSavedName} در پوشه ${savedFolderLabel} ذخیره شد ✓`);
                    try {
                        window.DlkamAndroid.openFileFromAppFolder(actualSavedName, mimeType);
                    } catch {}
                    return true;
                }
            }
        } catch (e) {
            console.warn('DlkamAndroid bridge blob save error:', e);
        }
    }

    // 2. Capacitor Native Environment
    if (Capacitor.isNativePlatform()) {
        try {
            const base64data = await blobToBase64(blob);
            let publicDocUri = '';
            try {
                const docRes = await Filesystem.writeFile({
                    path: `Dlkam/${safeName}`,
                    data: base64data,
                    directory: Directory.Documents,
                    recursive: true
                });
                if (docRes?.uri) publicDocUri = docRes.uri;
            } catch {}

            let savedUri = '';
            const writeTargets = [
                { path: `${APP_SUBFOLDER}/${safeName}`, directory: Directory.External },
                { path: `${APP_SUBFOLDER}/${safeName}`, directory: Directory.Data }
            ];
            for (const target of writeTargets) {
                try {
                    const result = await Filesystem.writeFile({
                        path: target.path,
                        data: base64data,
                        directory: target.directory,
                        recursive: true
                    });
                    if (result?.uri) {
                        savedUri = result.uri;
                        break;
                    }
                } catch {}
            }
            if (!savedUri && publicDocUri) {
                savedUri = publicDocUri;
            }

            if (!savedUri) {
                throw new Error('WRITE_FAILED');
            }

            markFileAsSavedInRegistry(fileName, savedUri);
            toast.success(
                publicDocUri
                    ? `فایل ${safeName} در پوشه Documents/Dlkam ذخیره شد ✓`
                    : `فایل ${safeName} در پوشه اختصاصی برنامه ذخیره شد ✓`
            );

            try {
                await FileOpener.open({ filePath: savedUri, contentType: mimeType });
            } catch {
                await Share.share({
                    title: safeName,
                    url: savedUri,
                    dialogTitle: `باز کردن ${safeName}`
                });
            }
            return true;
        } catch (err) {
            console.error('Error saving/opening blob:', err);
            toast.error('خطا در ذخیره و باز کردن فایل.');
            return false;
        }
    }

    // 3. Windows Electron Desktop - Save directly to Windows Downloads\Dlkam folder
    if (isElectronDesktop()) {
        const electronBridge = (window as any).electronAPI || (window as any).electron;
        if (electronBridge?.saveLocalFile || electronBridge?.saveAndOpenLocalFile) {
            const isRawBankOrDataExt = /\.(ccti|sql|json|gz|bak|log)$/i.test(safeName);
            try {
                const arrayBuffer = await blob.arrayBuffer();
                const bytes = new Uint8Array(arrayBuffer);
                const savedPath = electronBridge.saveLocalFile
                    ? await electronBridge.saveLocalFile(safeName, bytes, !isRawBankOrDataExt)
                    : await electronBridge.saveAndOpenLocalFile(safeName, bytes);
                if (isRawBankOrDataExt && electronBridge?.openLocalFileDir) {
                    await electronBridge.openLocalFileDir(safeName).catch(() => {});
                }
                markFileAsSavedInRegistry(fileName, savedPath || 'electron_downloads');
                toast.success(`فایل ${safeName} در پوشه Downloads\\Dlkam ذخیره شد ✓`);
                return true;
            } catch (electronSaveErr: any) {
                if (String(electronSaveErr?.message || '').includes('LAUNCH_FAILED')) {
                    markFileAsSavedInRegistry(fileName, 'electron_downloads');
                    if (electronBridge?.openLocalFileDir) {
                        await electronBridge.openLocalFileDir(safeName).catch(() => {});
                    }
                    toast.success(`فایل ${safeName} در پوشه Downloads\\Dlkam ذخیره شد ✓`);
                    return true;
                }
                console.warn('Electron blob save error, falling back to browser download:', electronSaveErr);
            }
        }
    }

    // 4. Windows Tauri Desktop - Save directly to Downloads\Dlkam folder (safe for .ccti and all extensions)
    if (isTauriDesktopOnly()) {
        try {
            let invokeFn: (<T = any>(cmd: string, args?: Record<string, any>) => Promise<T>) | null = null;
            try {
                const tauriMod = await import('@tauri-apps/api/tauri');
                if (typeof tauriMod?.invoke === 'function') {
                    invokeFn = tauriMod.invoke;
                }
            } catch {}
            if (!invokeFn) {
                const winAny = window as any;
                invokeFn =
                    winAny.__TAURI__?.tauri?.invoke ||
                    winAny.__TAURI__?.core?.invoke ||
                    winAny.__TAURI_INTERNALS__?.invoke ||
                    null;
            }
            if (!invokeFn) {
                throw new Error('TAURI_INVOKE_UNAVAILABLE');
            }

            const arrayBuffer = await blob.arrayBuffer();
            const bytes = Array.from(new Uint8Array(arrayBuffer));
            const isRawBankOrDataExt = /\.(ccti|sql|json|gz|bak|log)$/i.test(safeName);
            let savedPath = '';
            try {
                savedPath = await invokeFn<string>('save_and_open_local_file', {
                    fileName: safeName,
                    bytes,
                    openAfter: !isRawBankOrDataExt
                });
            } catch (tauriLaunchErr) {
                const existsOnDisk = await invokeFn<boolean>('check_local_file_exists', { fileName: safeName }).catch(() => false);
                if (!existsOnDisk) {
                    savedPath = await invokeFn<string>('save_and_open_local_file', {
                        fileName: safeName,
                        bytes,
                        openAfter: false
                    });
                } else {
                    savedPath = 'tauri_downloads';
                }
                console.warn('Tauri blob open fallback (saved & revealed in Explorer):', tauriLaunchErr);
            }

            // Use the actual unique filename returned by Rust (e.g., IR... (2).ccti) when revealing in Explorer
            const actualSavedName =
                savedPath && savedPath !== 'tauri_downloads'
                    ? savedPath.split(/[\\/]/).filter(Boolean).pop() || safeName
                    : safeName;

            if (isRawBankOrDataExt || !savedPath || savedPath === 'tauri_downloads') {
                await invokeFn('open_local_file_dir', { fileName: actualSavedName }).catch(async () => {
                    await invokeFn!('open_local_file_dir', { fileName: safeName }).catch(() => {});
                });
            }
            markFileAsSavedInRegistry(fileName, savedPath || 'tauri_downloads');
            toast.success(
                isRawBankOrDataExt
                    ? `فایل ${actualSavedName} در پوشه Downloads\\Dlkam ذخیره شد و پوشه باز گردید ✓`
                    : `فایل ${actualSavedName} در پوشه Downloads\\Dlkam ذخیره و باز شد ✓`
            );
            return true;
        } catch (tauriErr: any) {
            console.error('Tauri saveBlobAndOpenFile error:', tauriErr);
            toast.error(`خطا در ذخیره مستقیم فایل در ویندوز (${tauriErr?.message || 'Tauri'}). در حال تلاش برای دانلود جایگزین...`);
        }
    }

    // 5. Standard Web Browser (synchronous click preserves user-gesture activation in Chrome/Edge/WebView2)
    try {
        const isRawBankOrDataExt = /\.(ccti|sql|json|gz|bak|log)$/i.test(safeName);
        const downloadBlob = isRawBankOrDataExt
            ? new Blob([blob], { type: 'application/octet-stream' })
            : blob;
        const url = window.URL.createObjectURL(downloadBlob);
        const a = document.createElement('a');
        a.style.display = 'none';
        a.href = url;
        a.download = safeName;
        a.rel = 'noopener';
        document.body.appendChild(a);
        a.click();
        setTimeout(() => {
            try { window.URL.revokeObjectURL(url); } catch {}
            try { if (a.parentNode) document.body.removeChild(a); } catch {}
        }, 30000);
        markFileAsSavedInRegistry(fileName, 'web');
        toast.success(`فایل ${safeName} با موفقیت دانلود شد ✓`);
        return true;
    } catch (webErr: any) {
        console.error('Web download error:', webErr);
        toast.error(`خطا در دانلود فایل ${safeName}: ${webErr?.message || 'خطای مرورگر'}`);
        return false;
    }
};

/**
 * Writes a SheetJS workbook (.xlsx) via saveBlobAndOpenFile so it lands cleanly in
 * Downloads/Dlkam on Android & Windows (Electron/Tauri) instead of failing silently in WebView.
 */
export const saveWorkbookAndOpen = async (XLSXLib: any, workbook: any, fileName: string): Promise<boolean> => {
    const safeName = fileName.toLowerCase().endsWith('.xlsx') ? fileName : `${fileName}.xlsx`;
    const wbOut = XLSXLib.write(workbook, { bookType: 'xlsx', type: 'array' });
    const blob = new Blob([wbOut], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    });
    return await saveBlobAndOpenFile(blob, safeName);
};

const blobToBase64 = (blob: Blob): Promise<string> => {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = reject;
        reader.onload = () => {
            const result = reader.result as string;
            const base64Data = result.includes(',') ? result.split(',')[1] : result;
            resolve(base64Data);
        };
        reader.readAsDataURL(blob);
    });
};

const blobToDataUrl = (blob: Blob): Promise<string> => {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = reject;
        reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
        reader.readAsDataURL(blob);
    });
};

const renderImageElementToPngBlob = (img: HTMLImageElement): Promise<Blob | null> => {
    return new Promise((resolve) => {
        try {
            const w = img.naturalWidth || img.width;
            const h = img.naturalHeight || img.height;
            if (!w || !h) {
                resolve(null);
                return;
            }
            const canvas = document.createElement('canvas');
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext('2d');
            if (!ctx) {
                resolve(null);
                return;
            }
            ctx.drawImage(img, 0, 0, w, h);
            canvas.toBlob((blob) => resolve(blob), 'image/png');
        } catch {
            resolve(null);
        }
    });
};

const convertImageBlobToPngBlob = async (blob: Blob): Promise<Blob | null> => {
    if (blob.type === 'image/png') return blob;
    const objectUrl = URL.createObjectURL(blob);
    try {
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
            const el = new Image();
            el.onload = () => resolve(el);
            el.onerror = reject;
            el.src = objectUrl;
        });
        return await renderImageElementToPngBlob(img);
    } catch {
        return null;
    } finally {
        try { URL.revokeObjectURL(objectUrl); } catch {}
    }
};

/**
 * Copies an image directly to the system clipboard as PNG (no file download needed)
 * so the user can paste immediately into WhatsApp, Telegram, Word, Paint, etc.
 * Supports Electron (nativeImage + clipboard.writeImage over IPC), Tauri WebView2, and HTTPS Web.
 */
export const copyImageToClipboard = async (
    imageUrl: string,
    imgElement?: HTMLImageElement | null
): Promise<boolean> => {
    try {
        let pngBlob: Blob | null = null;

        // 1. Fast path: draw already-loaded DOM <img> directly to PNG
        if (imgElement && imgElement.complete && imgElement.naturalWidth > 0) {
            pngBlob = await renderImageElementToPngBlob(imgElement);
        }

        // 2. CORS / un-drawn fallback: fetch bytes (with auth header for protected URLs) and convert to PNG
        if (!pngBlob && imageUrl) {
            const targetUrl = resolveImageUrl(imageUrl);
            const headers: Record<string, string> = {};
            const authToken = getAuthToken();
            if (authToken && !targetUrl.startsWith('blob:') && !targetUrl.startsWith('data:')) {
                headers.Authorization = `Bearer ${authToken}`;
            }
            const res = await fetch(targetUrl, { headers });
            if (!res.ok) {
                throw new Error(`HTTP ${res.status}`);
            }
            const fetchedBlob = await res.blob();
            pngBlob = await convertImageBlobToPngBlob(fetchedBlob);
        }

        if (!pngBlob) {
            throw new Error('IMAGE_TO_PNG_FAILED');
        }

        // 3. Electron native clipboard (works even on non-HTTPS LAN IPs)
        const win = typeof window !== 'undefined' ? (window as any) : null;
        const electronBridge = win?.electronAPI || win?.electron;
        if (electronBridge && typeof electronBridge.copyImageDataUrl === 'function') {
            const dataUrl = await blobToDataUrl(pngBlob);
            if (dataUrl && dataUrl.startsWith('data:image/')) {
                const ok = await electronBridge.copyImageDataUrl(dataUrl);
                if (ok) {
                    toast.success('تصویر در حافظه کپی شد ✓ — می‌توانید Paste کنید');
                    return true;
                }
            }
        }

        // 4. WebView2 (Tauri https://tauri.localhost) & HTTPS Desktop Browsers Clipboard API
        if (
            typeof navigator !== 'undefined' &&
            navigator.clipboard &&
            typeof navigator.clipboard.write === 'function' &&
            typeof ClipboardItem !== 'undefined'
        ) {
            await navigator.clipboard.write([
                new ClipboardItem({ 'image/png': pngBlob })
            ]);
            toast.success('تصویر در حافظه کپی شد ✓ — می‌توانید Paste کنید');
            return true;
        }

        throw new Error('CLIPBOARD_IMAGE_UNSUPPORTED');
    } catch (err) {
        console.error('copyImageToClipboard error:', err);
        toast.error('امکان کپی مستقیم تصویر فعال نشد — از دکمه دانلود استفاده کنید.');
        return false;
    }
};
