const CACHE_NAME = 'finance-app-v14';
const ASSETS_TO_CACHE = [
  '/manifest.json',
  '/lepan-logo.png',
  '/lepan-logo.svg',
  '/fonts/Vazirmatn-Light.woff2',
  '/fonts/Vazirmatn-Regular.woff2',
  '/fonts/Vazirmatn-Medium.woff2',
  '/fonts/Vazirmatn-SemiBold.woff2',
  '/fonts/Vazirmatn-Bold.woff2',
  '/fonts/Vazirmatn-ExtraBold.woff2',
  '/fonts/Vazirmatn-Black.woff2',
  '/fonts/Sahel.woff2',
  '/fonts/Samim.woff2',
  '/fonts/Shabnam.woff2',
  '/fonts/Tanha.woff2',
  '/fonts/Nahid.woff2',
  '/fonts/Estedad.woff2',
  '/fonts/Gandom.woff2'
];

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(ASSETS_TO_CACHE).catch(() => console.log("Assets not found yet"));
    })
  );
});

self.addEventListener('message', (event) => {
  if (!event.data) return;

  if (event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }

  if (event.data.type === 'LOGOUT') {
    // 1. Immediately close all active notifications
    self.registration.getNotifications().then((notifications) => {
      notifications.forEach((n) => n.close());
    }).catch(() => {});

    // 2. Unsubscribe push manager to stop all incoming push streams
    self.registration.pushManager.getSubscription().then((sub) => {
      if (sub) {
        sub.unsubscribe().catch(() => {});
      }
    }).catch(() => {});

    // 3. Set auth status cache to logged out
    caches.open('auth-session-v1').then((cache) => {
      cache.put(
        new Request('/auth-status'),
        new Response(JSON.stringify({ isLoggedIn: false, username: null, loggedOutAt: Date.now() }), {
          headers: { 'Content-Type': 'application/json' }
        })
      ).catch(() => {});
    }).catch(() => {});
  }

  if (event.data.type === 'LOGIN') {
    // Record logged in status
    const username = event.data.username || null;
    caches.open('auth-session-v1').then((cache) => {
      cache.put(
        new Request('/auth-status'),
        new Response(JSON.stringify({ isLoggedIn: true, username: username, loggedInAt: Date.now() }), {
          headers: { 'Content-Type': 'application/json' }
        })
      ).catch(() => {});
    }).catch(() => {});
  }
});

self.addEventListener('fetch', (event) => {
  // We only cache GET requests
  if (event.request.method !== 'GET') {
    return;
  }

  const reqUrl = event.request.url;
  let pathname = '';
  try {
    pathname = new URL(reqUrl).pathname;
  } catch {
    return;
  }

  // Never intercept API requests, dynamic Vite build chunks (/assets/*), or JS/MJS/CSS modules.
  // Content-hashed Vite bundles are cached natively by the browser via HTTP immutable headers;
  // intercepting them in SW causes stale chunk 404s and dynamic import failures after deploys.
  if (
    pathname.startsWith('/api/') ||
    pathname.startsWith('/assets/') ||
    pathname.startsWith('/@vite/') ||
    pathname.startsWith('/@fs/') ||
    pathname.startsWith('/@react-refresh') ||
    pathname.startsWith('/node_modules/') ||
    pathname.endsWith('/vapid-key') ||
    reqUrl.includes('/search-everything') ||
    /\.(js|mjs|cjs|ts|tsx|jsx|css|map)(\?.*)?$/i.test(pathname)
  ) {
    return;
  }

  // Handle page navigation strictly as fresh network HTML (never serve stale index.html when online)
  if (event.request.mode === 'navigate') {
    event.respondWith(
      fetch(event.request, {
        cache: 'no-store',
        headers: {
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
        }
      })
        .then(async (response) => {
          const contentType = (response.headers && response.headers.get('content-type')) || '';
          if (!response.ok || contentType.includes('application/json') || !contentType.includes('text/html')) {
            try {
              const htmlFallback = await fetch('/index.html', { cache: 'no-store' });
              if (htmlFallback && htmlFallback.ok) {
                return htmlFallback;
              }
            } catch (_) {}
            const cachedHtml = await caches.match('/index.html');
            if (cachedHtml) return cachedHtml;
          }

          // Store latest valid HTML only as offline fallback
          if (response.status === 200 && contentType.includes('text/html')) {
            const responseClone = response.clone();
            caches.open(CACHE_NAME).then((cache) => {
              cache.put('/index.html', responseClone);
            }).catch(() => {});
          }
          return response;
        })
        .catch(async () => {
          const cachedHtml = await caches.match('/index.html');
          return cachedHtml || Response.error();
        })
    );
    return;
  }

  // Cache-First for local fonts & static app logos/icons so legacy iOS PWAs boot instantly without waiting on network
  const isImmutableFontOrLogo =
    pathname.startsWith('/fonts/') ||
    /^\/(lepan-logo|pwa-|app-icon|favicon)/i.test(pathname);
  if (isImmutableFontOrLogo) {
    event.respondWith(
      caches.match(event.request).then((cached) => {
        if (cached) return cached;
        return fetch(event.request).then((response) => {
          const contentType = (response.headers && response.headers.get('content-type')) || '';
          if (
            response.status === 200 &&
            !contentType.includes('text/html') &&
            !contentType.includes('application/json')
          ) {
            const responseClone = response.clone();
            caches.open(CACHE_NAME).then((cache) => {
              cache.put(event.request, responseClone);
            }).catch(() => {});
          }
          return response;
        }).catch(() => Response.error());
      })
    );
    return;
  }

  // Network first with cache fallback ONLY for remaining static images/wasm
  const isCacheableMediaOrFont = /\.(woff2?|ttf|wasm|png|jpe?g|svg|ico)$/i.test(pathname);
  if (!isCacheableMediaOrFont) {
    return;
  }

  event.respondWith(
    fetch(event.request)
      .then((response) => {
        const contentType = (response.headers && response.headers.get('content-type')) || '';
        if (
          response.status === 200 &&
          !contentType.includes('text/html') &&
          !contentType.includes('application/json') &&
          !reqUrl.includes('chrome-extension')
        ) {
          const responseClone = response.clone();
          caches.open(CACHE_NAME).then((cache) => {
            cache.put(event.request, responseClone);
          }).catch(() => {});
        }
        return response;
      })
      .catch(async () => {
        const cached = await caches.match(event.request);
        return cached || Response.error();
      })
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    Promise.all([
      self.clients.claim(),
      caches.keys().then((cacheNames) => {
        return Promise.all(
          cacheNames.map((name) => {
            if (name !== CACHE_NAME && name !== 'shown-notifications-v1' && name !== 'auth-session-v1') {
              return caches.delete(name);
            }
          })
        );
      })
    ])
  );
});

// Function to mark notification as shown in CacheStorage
async function markAsShownInCache(id) {
  if (!id) return;
  try {
    const cache = await self.caches.open('shown-notifications-v1');
    await cache.put(
      new Request(`/notification-shown/${id}`),
      new Response('true', { headers: { 'Content-Type': 'text/plain' } })
    );
  } catch (e) {
    console.error('Failed to mark shown in service worker cache:', e);
  }
}

// Function to verify if a user is currently authenticated before displaying notification
async function checkIsUserLoggedIn() {
  try {
    const cache = await self.caches.open('auth-session-v1');
    const authRes = await cache.match('/auth-status');
    if (authRes) {
      const authData = await authRes.json();
      if (authData && authData.isLoggedIn === true && authData.username) {
        return true;
      }
    }
  } catch (e) {
    console.error('Failed to read auth status in SW:', e);
  }
  return false;
}

self.addEventListener('push', (event) => {
  if (!event.data) return;

  event.waitUntil(
    (async () => {
      try {
        const isAuth = await checkIsUserLoggedIn();
        const openClients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
        if (!isAuth || !openClients || openClients.length === 0) {
          console.warn('[SW Push] User is logged out or Web window is closed. Notification suppressed and unsubscribing...');
          
          // Security hardening: Automatically unsubscribe this device
          try {
            const sub = await self.registration.pushManager.getSubscription();
            if (sub) {
              await sub.unsubscribe();
              fetch('/api/unsubscribe', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ endpoint: sub.endpoint })
              }).catch(() => {});
            }
          } catch (unsubErr) {}
          return;
        }

        const data = event.data.json();
        const options = {
          body: data.body || 'اعلان جدید',
          icon: '/lepan-logo.png',
          badge: '/lepan-logo.png',
          data: {
            ...data,
            url: data.url || '/#chat',
            id: data.id,
            title: data.title || 'سامانه مالی',
            body: data.body || 'اعلان جدید'
          },
          vibrate: [200, 100, 200],
          dir: 'rtl',
          lang: 'fa-IR',
          tag: data.id || 'payment-msg',
          renotify: true
        };

        const showPromise = self.registration.showNotification(data.title || 'سامانه مالی', options);
        const savePromise = data.id ? markAsShownInCache(data.id) : Promise.resolve();

        await Promise.all([showPromise, savePromise]);
      } catch (e) {
        console.error('Push handling error:', e);
      }
    })()
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();

  const notifData = event.notification.data || {};
  const notifTitle = event.notification.title || notifData.title || '';
  const notifBody = event.notification.body || notifData.body || '';
  const rawUrl = notifData.url || notifData.targetUrl || '';

  let targetUrl = rawUrl || '/#chat';
  if (targetUrl === '/' || targetUrl === '/chat') {
    targetUrl = '/#chat';
  } else if (targetUrl.startsWith('/chat?')) {
    targetUrl = '/?' + targetUrl.substring(6) + '#chat';
  } else if (targetUrl.startsWith('/') && !targetUrl.startsWith('/?')) {
    const cleanPath = targetUrl.replace(/^\/+/, '');
    const [pathOnly, queryPart] = cleanPath.split('?');
    if (queryPart) {
      targetUrl = `/?tab=${encodeURIComponent(pathOnly)}&${queryPart}#${pathOnly}`;
    } else if (pathOnly) {
      targetUrl = `/#${pathOnly}`;
    }
  }

  if (!targetUrl.startsWith('http')) {
    targetUrl = new URL(targetUrl, self.location.origin).href;
  }

  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        if (client.url.startsWith(self.location.origin) && 'focus' in client) {
          client.focus();
          client.postMessage({
            type: 'NAVIGATE',
            url: rawUrl || targetUrl,
            targetHref: targetUrl,
            title: notifTitle,
            body: notifBody,
            data: notifData
          });
          return;
        }
      }
      if (clients.openWindow) {
        return clients.openWindow(targetUrl);
      }
    })
  );
});
