/**
 * Client-Side Real-Time Notification & Chat SSE Stream (سرویس کلاینت توزیع آنی و تخلیه صف نوتیفیکیشن)
 * 
 * Provides:
 * - Persistent EventSource connection with auto-reconnection and exponential backoff.
 * - Zero-latency instant reception of PV messages, group chats, and system alerts.
 * - Automatic background drain of offline/pending queue notifications upon reconnect or wake-up.
 * - Direct triggering of Android status-bar and Windows Action Center notifications.
 */

import { sendNotification, hasNotificationBeenShown, markNotificationAsShown } from './notificationService';
import { apiCall, getEffectiveApiUrl, getAuthToken } from './apiService';
import { Capacitor } from '@capacitor/core';
import { isElectronDesktop, isTauriDesktop } from '../utils/platformDetection';
import { User } from '../types';

function getClientDeviceTag(): string {
    if (Capacitor.isNativePlatform()) return 'android';
    if (isElectronDesktop()) return 'electron';
    if (isTauriDesktop()) return 'tauri';
    return 'web';
}

let eventSourceInstance: EventSource | null = null;
let reconnectTimer: any = null;
let keepAliveWatchdog: any = null;
let queueDrainTimer: any = null;
let currentConnectedUser: string | null = null;
let activeUserRef: User | null = null;
let reconnectAttempts = 0;
let isWakeListenersRegistered = false;

function registerWakeListeners() {
    if (isWakeListenersRegistered || typeof window === 'undefined') return;
    isWakeListenersRegistered = true;

    const onAppWake = () => {
        if (!activeUserRef || !activeUserRef.username) return;
        console.log('[SSE] Window focused/wake event detected. Checking stream health...');
        if (!eventSourceInstance || eventSourceInstance.readyState === EventSource.CLOSED) {
            connectSSE(activeUserRef);
        } else {
            drainOfflineQueue(activeUserRef.username);
        }
    };

    const onTokenOrHostChanged = () => {
        if (!activeUserRef || !activeUserRef.username) return;
        console.log('[SSE] Auth token refreshed or server host changed; reconnecting SSE stream...');
        if (eventSourceInstance) {
            try { eventSourceInstance.close(); } catch (_) {}
            eventSourceInstance = null;
        }
        reconnectAttempts = 0;
        connectSSE(activeUserRef);
    };

    if (typeof document !== 'undefined') {
        document.addEventListener('visibilitychange', () => {
            if (!document.hidden) onAppWake();
        });
    }
    window.addEventListener('focus', onAppWake);
    window.addEventListener('online', onAppWake);
    window.addEventListener('dlkam-auth-refreshed', onTokenOrHostChanged);
    window.addEventListener('dlkam-server-host-changed', onTokenOrHostChanged);
}

const MAX_RECONNECT_DELAY = 15000;
const KEEPALIVE_TIMEOUT_MS = 45000;
const QUEUE_DRAIN_INTERVAL_MS = 45000;

function resetWatchdog(currentUser: User) {
    if (keepAliveWatchdog) clearTimeout(keepAliveWatchdog);
    keepAliveWatchdog = setTimeout(() => {
        console.warn('[SSE] Keepalive timeout exceeded. Forcing reconnection...');
        reconnectSSE(currentUser);
    }, KEEPALIVE_TIMEOUT_MS);
}

function startQueueDrainHeartbeat(username: string) {
    if (queueDrainTimer) clearInterval(queueDrainTimer);
    queueDrainTimer = setInterval(() => {
        if (typeof document !== 'undefined' && document.hidden) return;
        // Skip redundant HTTP polling when real-time SSE stream is actively open
        if (eventSourceInstance && eventSourceInstance.readyState === EventSource.OPEN) return;
        if (activeUserRef && activeUserRef.username === username) {
            drainOfflineQueue(username);
        }
    }, QUEUE_DRAIN_INTERVAL_MS);
}

export function resolveSSEStreamUrl(username: string): string {
    const base = getEffectiveApiUrl(`/api/notifications/stream?username=${encodeURIComponent(username)}`);
    const token = getAuthToken();
    return token ? `${base}&token=${encodeURIComponent(token)}` : base;
}

export function initSSENotificationClient(currentUser: User | null | undefined) {
    registerWakeListeners();
    if (!currentUser || !currentUser.username) {
        disconnectSSENotificationClient();
        return;
    }

    activeUserRef = currentUser;
    if (currentConnectedUser === currentUser.username && eventSourceInstance && eventSourceInstance.readyState === EventSource.OPEN) {
        return; // Already actively connected for this user
    }

    disconnectSSENotificationClient();
    activeUserRef = currentUser;
    currentConnectedUser = currentUser.username;
    startQueueDrainHeartbeat(currentUser.username);
    drainOfflineQueue(currentUser.username);
    connectSSE(currentUser);
}

function connectSSE(currentUser: User) {
    if (typeof window === 'undefined' || typeof EventSource === 'undefined') {
        return;
    }

    const username = currentUser.username;
    // Resolve full server URL on Android Capacitor (https://localhost) and Desktop clients
    const streamUrl = resolveSSEStreamUrl(username);

    try {
        console.log(`[SSE] Connecting real-time notification stream for '${username}' at ${streamUrl}...`);
        eventSourceInstance = new EventSource(streamUrl);

        eventSourceInstance.onopen = () => {
            console.log(`[SSE] Real-time notification stream connected successfully for '${username}'`);
            reconnectAttempts = 0;
            resetWatchdog(currentUser);
            // Drain any pending/missed notifications from server queue
            drainOfflineQueue(username);
        };

        // Listen for ping keep-alive from server
        eventSourceInstance.addEventListener('ping', () => {
            resetWatchdog(currentUser);
        });

        eventSourceInstance.addEventListener('connected', () => {
            resetWatchdog(currentUser);
        });

        // Helper: check if the user is actively looking at a specific chat channel in foreground
        const isViewingChatUrlInForeground = (url?: string): boolean => {
            if (typeof document === 'undefined' || document.hidden || document.visibilityState !== 'visible') return false;
            if (!url) return false;
            const activeChat = typeof window !== 'undefined' ? (window as any).__dlkamActiveChat : null;
            if (!activeChat) return false;
            const clean = String(url).replace(/^\/+/, '').trim();
            if (!clean.startsWith('chat')) return false;
            const searchPart = clean.includes('?') ? clean.substring(clean.indexOf('?')) : '';
            const params = new URLSearchParams(searchPart);
            const pvParam = params.get('pv');
            const groupParam = params.get('group');
            if (pvParam) {
                return activeChat.type === 'private' && String(activeChat.id || '').toLowerCase() === pvParam.toLowerCase();
            }
            if (groupParam) {
                return (activeChat.type === 'group' || activeChat.type === 'task_group') && String(activeChat.id || '') === groupParam;
            }
            return activeChat.type === 'public';
        };

        // Listen for standard notifications
        eventSourceInstance.addEventListener('notification', async (event: MessageEvent) => {
            resetWatchdog(currentUser);
            try {
                const data = JSON.parse(event.data);
                if (!data || !data.title) return;

                const notifId = data.id || '';
                if (notifId && hasNotificationBeenShown(notifId)) {
                    return; // Avoid duplicate display
                }

                const isChatNotif = Boolean(data.type?.includes('chat') || (data.url && String(data.url).includes('chat')));
                const isLooking = isChatNotif && isViewingChatUrlInForeground(data.url);

                if (isLooking) {
                    if (notifId) markNotificationAsShown(notifId);
                } else {
                    // IMPORTANT: Do NOT call markNotificationAsShown(notifId) before sendNotification!
                    // sendNotification atomically checks hasNotificationBeenShown(id), dispatches OS notification, and marks shown.
                    await sendNotification(data.title, data.body || '', {
                        id: notifId || undefined,
                        url: data.url,
                        type: data.type,
                        tab: isChatNotif ? 'chat' : undefined,
                        priority: data.priority
                    });
                    if (notifId) markNotificationAsShown(notifId);
                }

                // Acknowledge receipt to the server queue per device
                if (data.id) {
                    apiCall('/notifications/ack', 'POST', { id: data.id, username, device: getClientDeviceTag() }).catch(() => {});
                }

                // Dispatch custom DOM event for active UI components (in-app toast/bell)
                if (typeof window !== 'undefined' && !isLooking) {
                    window.dispatchEvent(new CustomEvent('REALTIME_NOTIFICATION_RECEIVED', { detail: data }));
                }
            } catch (err) {
                console.error('[SSE] Error handling incoming notification event:', err);
            }
        });

        // Listen for real-time chat messages
        eventSourceInstance.addEventListener('chat_message', async (event: MessageEvent) => {
            resetWatchdog(currentUser);
            try {
                const msg = JSON.parse(event.data);
                if (!msg || !msg.id) return;

                const currentU = username.toLowerCase();
                const senderLower = String(msg.senderUsername || '').toLowerCase();
                const recipientLower = String(msg.recipient || '').toLowerCase();
                const isSystemMsg = senderLower === 'system' || msg.role === 'system' || msg.sender === 'سیستم';

                // Never alert the sender themselves (except explicit system notices)
                if (!isSystemMsg && senderLower === currentU) {
                    return;
                }

                // Strictly reject private messages addressed to another user
                if (recipientLower && recipientLower !== currentU) {
                    return;
                }

                // Broadcast validated message to chat views immediately
                if (typeof window !== 'undefined') {
                    window.dispatchEvent(new CustomEvent('CHAT_MESSAGE_REALTIME', { detail: msg }));
                }

                // Trigger native OS notification for direct PV (and fallback for group/public messages if not already shown)
                const isDirectPV = Boolean(!isSystemMsg && recipientLower && recipientLower === currentU);
                const isGroupMsg = Boolean(!isSystemMsg && msg.groupId);
                const isPublicMsg = !isSystemMsg && !recipientLower && !msg.groupId;

                if (isDirectPV || isGroupMsg || isPublicMsg) {
                    const notifId = isDirectPV ? `chat_pv_${msg.id}` : `chat_msg_${msg.id}`;
                    if (!hasNotificationBeenShown(notifId) && !hasNotificationBeenShown(msg.id)) {
                        const activeChat = typeof window !== 'undefined' ? (window as any).__dlkamActiveChat : null;
                        const isForeground = typeof document !== 'undefined' && !document.hidden && document.visibilityState === 'visible';
                        const isLooking = isForeground && Boolean(activeChat) && (
                            (isDirectPV && activeChat.type === 'private' && String(activeChat.id || '').toLowerCase() === String(msg.senderUsername || '').toLowerCase()) ||
                            (isGroupMsg && (activeChat.type === 'group' || activeChat.type === 'task_group') && String(activeChat.id || '') === String(msg.groupId)) ||
                            (isPublicMsg && activeChat.type === 'public')
                        );

                        if (isLooking) {
                            markNotificationAsShown(notifId);
                            markNotificationAsShown(msg.id);
                        } else if (isDirectPV) {
                            // For PV, fire immediately without pre-marking so sendNotification actually dispatches the OS notification!
                            const title = `پیام جدید از ${msg.sender || msg.senderUsername}`;
                            const body = msg.message || (msg.audioUrl ? '🎤 پیام صوتی' : '📎 فایل ضمیمه');
                            await sendNotification(title, body, {
                                id: notifId,
                                url: `/chat?pv=${msg.senderUsername}`,
                                tab: 'chat',
                                type: 'chat_pv',
                                priority: 1
                            });
                            markNotificationAsShown(msg.id);
                        }
                    }
                }
            } catch (err) {
                console.error('[SSE] Error handling chat_message event:', err);
            }
        });

        // Listen for real-time typing indicator events
        eventSourceInstance.addEventListener('chat_typing', (event: MessageEvent) => {
            resetWatchdog(currentUser);
            try {
                const payload = JSON.parse(event.data);
                if (!payload || !payload.senderUsername) return;
                if (payload.senderUsername.toLowerCase() === username.toLowerCase()) return;
                if (typeof window !== 'undefined') {
                    window.dispatchEvent(new CustomEvent('CHAT_TYPING_REALTIME', { detail: payload }));
                }
            } catch (err) {
                console.warn('[SSE] Error handling chat_typing event:', err);
            }
        });

        // Listen for Industrial ERP cross-client state updates (Web <-> Windows <-> Android)
        eventSourceInstance.addEventListener('erp_state_updated', (event: MessageEvent) => {
            resetWatchdog(currentUser);
            try {
                const payload = JSON.parse(event.data);
                if (!payload || !payload.companyId) return;
                if (typeof window !== 'undefined') {
                    window.dispatchEvent(new CustomEvent('ERP_STATE_UPDATED_REALTIME', { detail: payload }));
                }
            } catch (err) {
                console.warn('[SSE] Error handling erp_state_updated event:', err);
            }
        });

        // Listen for real-time ticket updates across Electron, Web, and Android
        eventSourceInstance.addEventListener('ticket_updated', (event: MessageEvent) => {
            resetWatchdog(currentUser);
            try {
                const payload = JSON.parse(event.data || '{}');
                if (typeof window !== 'undefined') {
                    window.dispatchEvent(new CustomEvent('TICKET_UPDATED_REALTIME', { detail: payload }));
                }
            } catch (err) {
                console.warn('[SSE] Error handling ticket_updated event:', err);
            }
        });

        eventSourceInstance.onerror = (err) => {
            console.warn('[SSE] Stream disconnected or network interrupted:', err);
            reconnectSSE(currentUser);
        };

    } catch (e) {
        console.error('[SSE] Failed to initialize EventSource:', e);
        reconnectSSE(currentUser);
    }
}

function reconnectSSE(currentUser: User) {
    if (eventSourceInstance) {
        try { eventSourceInstance.close(); } catch (_) {}
        eventSourceInstance = null;
    }
    if (keepAliveWatchdog) {
        clearTimeout(keepAliveWatchdog);
        keepAliveWatchdog = null;
    }
    if (reconnectTimer) clearTimeout(reconnectTimer);

    // Exponential backoff reconnect: 2s, 4s, 8s, up to 15s max
    const delay = Math.min(2000 * Math.pow(1.5, reconnectAttempts), MAX_RECONNECT_DELAY);
    reconnectAttempts++;

    reconnectTimer = setTimeout(() => {
        if (currentConnectedUser === currentUser.username) {
            connectSSE(currentUser);
        }
    }, delay);
}

/**
 * Drain missed notifications that were queued while offline or sleeping
 */
async function drainOfflineQueue(username: string) {
    const deviceTag = getClientDeviceTag();
    try {
        const pendingItems = await apiCall<any[]>(`/notifications/queue-pending?username=${encodeURIComponent(username)}&device=${encodeURIComponent(deviceTag)}`);
        if (Array.isArray(pendingItems) && pendingItems.length > 0) {
            console.log(`[SSE] Draining ${pendingItems.length} missed notifications from queue (${deviceTag})...`);
            for (const item of pendingItems) {
                if (item.id && !hasNotificationBeenShown(item.id)) {
                    await sendNotification(item.title, item.body || '', {
                        id: item.id,
                        url: item.url,
                        type: item.type,
                        tab: (item.type?.includes('chat') || item.url?.includes('chat')) ? 'chat' : undefined,
                        priority: item.priority
                    });
                    markNotificationAsShown(item.id);
                    if (typeof window !== 'undefined') {
                        window.dispatchEvent(new CustomEvent('REALTIME_NOTIFICATION_RECEIVED', { detail: item }));
                    }
                }
                if (item.id) {
                    apiCall('/notifications/ack', 'POST', { id: item.id, username, device: deviceTag }).catch(() => {});
                }
            }
        }
    } catch (err) {
        console.warn('[SSE] Offline queue drainage error:', err);
    }
}

export function disconnectSSENotificationClient() {
    if (queueDrainTimer) {
        clearInterval(queueDrainTimer);
        queueDrainTimer = null;
    }
    if (keepAliveWatchdog) {
        clearTimeout(keepAliveWatchdog);
        keepAliveWatchdog = null;
    }
    if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
    }
    if (eventSourceInstance) {
        try {
            eventSourceInstance.close();
        } catch (_) {}
        eventSourceInstance = null;
    }
    currentConnectedUser = null;
    activeUserRef = null;
    reconnectAttempts = 0;
}
