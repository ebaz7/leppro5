
import React, { useEffect, useState } from 'react';
import { apiCall } from '../services/apiService';
import { Capacitor } from '@capacitor/core';
import { PushNotifications } from '@capacitor/push-notifications';
import { LocalNotifications } from '@capacitor/local-notifications';
import { Share, PlusSquare, X, Bell } from 'lucide-react';
import { User, UserRole } from '../types';
import { getSettings } from '../services/storageService';
import { getRolePermissions } from '../services/authService';
import { markNotificationAsShown, hasNotificationBeenShown, syncServiceWorkerAuth, isNativeFirebasePushAvailable } from '../services/notificationService';
import { isWebApp } from '../utils/platformDetection';

interface Props {
    currentUser?: User | null;
    onNotificationClick?: (data: any) => void;
}

const NotificationController: React.FC<Props> = ({ currentUser, onNotificationClick }) => {
  const [showIOSPrompt, setShowIOSPrompt] = useState(false);
  const onNotificationClickRef = React.useRef(onNotificationClick);

  useEffect(() => {
    onNotificationClickRef.current = onNotificationClick;
  }, [onNotificationClick]);

  // Helper to convert Key
  function urlBase64ToUint8Array(base64String: string) {
      const padding = '='.repeat((4 - base64String.length % 4) % 4);
      const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
      const rawData = window.atob(base64);
      const outputArray = new Uint8Array(rawData.length);
      for (let i = 0; i < rawData.length; ++i) outputArray[i] = rawData.charCodeAt(i);
      return outputArray;
  }

  function arrayBufferToBase64(buffer: ArrayBuffer) {
      let binary = '';
      const bytes = new Uint8Array(buffer);
      for (let i = 0; i < bytes.byteLength; i++) {
          binary += String.fromCharCode(bytes[i]);
      }
      return window.btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  useEffect(() => {
    if (!currentUser) {
        syncServiceWorkerAuth(null).catch(() => {});
        return;
    }

    // Sync active logged-in user with Service Worker cache
    syncServiceWorkerAuth(currentUser).catch(() => {});

    const registerOrUpdateSubscription = async () => {
        try {
            if (Capacitor.isNativePlatform()) {
                const permStatus = await PushNotifications.checkPermissions();
                if (permStatus.receive !== 'granted') {
                    await PushNotifications.requestPermissions();
                }
                
                // Create Channels for Android 8+ (Oreo) to ensure sound, vibration, and high priority
                if (Capacitor.getPlatform() === 'android') {
                    try {
                        await PushNotifications.createChannel({
                            id: 'chat_pv_channel',
                            name: 'پیام‌های شخصی (PV)',
                            description: 'اعلان‌های فوری گفتگو و پیام‌های مستقیم',
                            importance: 5,
                            visibility: 1,
                            lights: true,
                            vibration: true,
                            sound: 'default'
                        });
                        await PushNotifications.createChannel({
                            id: 'fcm_default_channel',
                            name: 'اعلان‌های عمومی سیستم',
                            description: 'اعلان‌های کارتابل و سامانه',
                            importance: 4,
                            visibility: 1,
                            lights: true,
                            vibration: true,
                            sound: 'default' 
                        });
                        await LocalNotifications.createChannel({
                            id: 'chat_pv_channel',
                            name: 'پیام‌های شخصی (PV)',
                            description: 'اعلان‌های فوری گفتگو و پیام‌های مستقیم',
                            importance: 5,
                            visibility: 1,
                            lights: true,
                            vibration: true,
                            sound: 'default'
                        });
                        await LocalNotifications.createChannel({
                            id: 'fcm_default_channel',
                            name: 'اعلان‌های عمومی سیستم',
                            description: 'اعلان‌های کارتابل و سامانه',
                            importance: 4,
                            visibility: 1,
                            lights: true,
                            vibration: true,
                            sound: 'default'
                        });
                    } catch (_) {}
                }
                
                if (isNativeFirebasePushAvailable()) {
                    await Promise.race([
                        PushNotifications.register(),
                        new Promise((_, reject) => setTimeout(() => reject(new Error('FCM register timeout (National Internet / LAN fallback)')), 3500))
                    ]).catch(() => {});
                }
            } else {
                // Web Security Policy:
                // Never register persistent background WebPush subscriptions on Web browsers.
                // Web receives notifications ONLY while an authenticated tab is actively open (via SSE/polling).
                if (isWebApp()) {
                    try {
                        if ('serviceWorker' in navigator && 'PushManager' in window) {
                            const reg = await navigator.serviceWorker.getRegistration();
                            const existingSub = await reg?.pushManager?.getSubscription();
                            if (existingSub) {
                                const endpoint = existingSub.endpoint;
                                await existingSub.unsubscribe().catch(() => {});
                                apiCall('/unsubscribe', 'POST', {
                                    endpoint,
                                    username: currentUser.username
                                }).catch(() => {});
                            }
                        }
                        localStorage.removeItem('push_endpoint');
                    } catch (_) {}
                    return;
                }

                if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
                    console.log('WebPush not supported');
                    return;
                }

                // 1. Register SW
                const registration = await navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' });
                await navigator.serviceWorker.ready;
                
                // Ensure the SW is updated immediately
                if (registration.waiting) {
                    registration.waiting.postMessage({ type: 'SKIP_WAITING' });
                }

                // 2. Get Public Key from Server
                const { publicKey } = await apiCall<{ publicKey: string }>('/vapid-key');
                if (!publicKey) return;

                const convertedVapidKey = urlBase64ToUint8Array(publicKey);

                // 3. Check Existing Subscription
                const existingSub = await registration.pushManager.getSubscription();
                
                if (existingSub) {
                    // Always update server with current subscription details to ensure it's fresh
                    const payload = {
                        ...JSON.parse(JSON.stringify(existingSub)),
                        username: currentUser.username,
                        role: currentUser.role,
                        deviceType: 'desktop'
                    };
                    localStorage.setItem('push_endpoint', existingSub.endpoint);
                    await apiCall('/subscribe', 'POST', payload);
                } else {
                    // 4. Subscribe New (with 3.5s timeout for National Internet / LAN resilience)
                    const subscription = await Promise.race([
                        registration.pushManager.subscribe({
                            userVisibleOnly: true,
                            applicationServerKey: convertedVapidKey
                        }),
                        new Promise<PushSubscription>((_, reject) =>
                            setTimeout(() => reject(new Error('PushManager subscribe timeout')), 3500)
                        )
                    ]);

                    if (subscription) {
                        const payload = {
                            ...JSON.parse(JSON.stringify(subscription)),
                            username: currentUser.username,
                            role: currentUser.role,
                            deviceType: 'desktop'
                        };
                        localStorage.setItem('push_endpoint', subscription.endpoint);
                        await apiCall('/subscribe', 'POST', payload);
                    }
                }
            }
        } catch (error: any) {
            if (error?.message?.includes('permission') || error?.name === 'NotAllowedError') {
                console.warn('Notification permission was denied or not granted yet:', error);
            } else {
                console.warn('Notification Setup Warning:', error);
            }
            if (error?.name === 'InvalidStateError' || (error?.message && error.message.includes('subscription'))) {
                 try {
                     const reg = await navigator.serviceWorker.getRegistration();
                     const sub = await reg?.pushManager.getSubscription();
                     await sub?.unsubscribe();
                 } catch(e) {}
             }
        }
    };

    // iOS Add to Home Screen Check
    const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) && !(window as any).MSStream;
    const isStandalone = window.matchMedia('(display-mode: standalone)').matches || (navigator as any).standalone;
    if (isIOS && !isStandalone && !sessionStorage.getItem('ios_prompt_shown')) {
        setShowIOSPrompt(true);
        sessionStorage.setItem('ios_prompt_shown', 'true');
    }

    registerOrUpdateSubscription();

    const listenerHandles: Promise<{ remove: () => Promise<void> }>[] = [];
    let isDisposed = false;

    if (Capacitor.isNativePlatform()) {
        let lastPushString = '';
        let lastPushTime = 0;

        // Handle incoming notifications while app is open
        listenerHandles.push(PushNotifications.addListener('pushNotificationReceived', async (notification) => {
            if (isDisposed) return;
            console.log('Push received: ', notification);
            const notifId = notification.data?.id;
            if (notifId && hasNotificationBeenShown(notifId)) {
                console.log('Push notification ignored because it was already shown:', notifId);
                return;
            }

            const currentStr = `${notification.title}:${notification.body}`;
            const now = Date.now();
            if (currentStr === lastPushString && (now - lastPushTime < 5000)) return;
            lastPushString = currentStr;
            lastPushTime = now;
            
            if (notifId) {
                markNotificationAsShown(notifId);
            }

            try {
                const channelId = (notification.data?.type === 'chat_pv' || notification.data?.tab === 'chat') ? 'chat_pv_channel' : 'fcm_default_channel';
                const dlkamBridge = (window as any).DlkamAndroid;
                const titleText = notification.title || (notification.data && notification.data.title) || 'اعلان جدید';
                const bodyText = notification.body || (notification.data && notification.data.body) || '';
                const rawUrl = notification.data?.url || notification.data?.targetUrl || notification.data?.link || '';
                if (dlkamBridge && typeof dlkamBridge.showNativeNotification === 'function') {
                    dlkamBridge.showNativeNotification(
                        titleText,
                        bodyText,
                        notifId || `push_${now}`,
                        channelId,
                        rawUrl
                    );
                } else {
                    await LocalNotifications.schedule({
                        notifications: [
                            {
                                title: titleText,
                                body: bodyText,
                                id: Math.floor(Math.random() * 2147483647),
                                extra: {
                                    ...(notification.data || {}),
                                    title: titleText,
                                    body: bodyText,
                                    url: rawUrl
                                },
                                channelId,
                                smallIcon: 'ic_stat_dlkam',
                                largeIcon: 'ic_launcher',
                                iconColor: '#2563EB',
                                sound: 'default'
                            }
                        ]
                    });
                }
            } catch (e) {
                console.error('Local Notification foreground display failed', e);
            }
        }));

        listenerHandles.push(PushNotifications.addListener('pushNotificationActionPerformed', (action) => {
            console.log('Push action performed: ', action);
            const data = action.notification?.data || {};
            const notifId = data?.id;
            if (notifId) {
                markNotificationAsShown(notifId);
            }
            if (onNotificationClickRef.current) {
                onNotificationClickRef.current({
                    ...data,
                    title: action.notification?.title || data?.title || '',
                    body: action.notification?.body || data?.body || ''
                });
            }
        }));

        // Add LocalNotification listener as well for foreground tapped notifications
        listenerHandles.push(LocalNotifications.addListener('localNotificationActionPerformed', (action) => {
            console.log('Local action performed: ', action);
            const extra = action.notification?.extra || {};
            const notifId = extra?.id;
            if (notifId) {
                markNotificationAsShown(notifId);
            }
            if (onNotificationClickRef.current) {
                onNotificationClickRef.current({
                    ...extra,
                    title: action.notification?.title || extra?.title || '',
                    body: action.notification?.body || extra?.body || ''
                });
            }
        }));
    }

    return () => {
        isDisposed = true;
        listenerHandles.forEach((handlePromise) => {
            Promise.resolve(handlePromise)
                .then((handle) => handle?.remove?.())
                .catch(() => {});
        });
    };

  }, [currentUser?.username, currentUser?.role]);


  if (showIOSPrompt) {
      return (
        <div className="fixed inset-0 bg-black/80 z-[9999] flex flex-col justify-end pb-8 animate-fade-in backdrop-blur-sm">
            <div className="glass-panel mx-4 rounded-2xl p-6 shadow-2xl relative">
                <button onClick={() => setShowIOSPrompt(false)} className="absolute top-3 right-3 text-gray-400 hover:text-red-500"><X size={20} /></button>
                <div className="flex flex-col items-center text-center">
                    <div className="bg-blue-100 p-4 rounded-full mb-4 animate-bounce"><PlusSquare size={32} className="text-blue-600" /></div>
                    <h3 className="text-lg font-black text-gray-800 mb-2">نصب نسخه وب اپلیکیشن (PWA)</h3>
                    <p className="text-sm text-gray-600 leading-relaxed mb-4">برای دریافت <span className="font-bold text-blue-600">نوتیفیکیشن‌ها</span>، لطفاً برنامه را نصب کنید.</p>
                    <div className="w-full bg-gray-50 dark:bg-gray-900/40 text-gray-800 dark:text-gray-200 rounded-xl p-4 border border-gray-200/50 dark:border-white/10 text-right space-y-3">
                        <div className="flex items-center gap-3"><div className="glass-panel p-1.5 rounded shadow-sm"><Share size={18} className="text-blue-500"/></div><span className="text-xs font-bold text-gray-700">۱. دکمه Share را بزنید.</span></div>
                        <div className="flex items-center gap-3"><div className="glass-panel p-1.5 rounded shadow-sm"><PlusSquare size={18} className="text-blue-500"/></div><span className="text-xs font-bold text-gray-700">۲. گزینه Add to Home Screen را انتخاب کنید.</span></div>
                    </div>
                    <button onClick={() => setShowIOSPrompt(false)} className="mt-6 w-full bg-blue-600 text-white py-3 rounded-xl font-bold hover:bg-blue-700 transition-colors">متوجه شدم</button>
                </div>
            </div>
        </div>
      );
  }

  return null;
};

export default NotificationController;
