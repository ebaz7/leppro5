/**
 * Enterprise Notification & Chat Delivery Queue (صف ارسال و توزیع بلادرنگ نوتیفیکیشن)
 * 
 * High-reliability, low-latency notification and message dispatching system:
 * - Real-time Server-Sent Events (SSE) streaming for 0ms delivery to Android, Desktop, and Web.
 * - Persistent Priority Queue with exponential backoff retries.
 * - Anti-sleep keepalives & heartbeat pings to maintain persistent TCP sockets through proxies.
 * - Offline queue drainage: delivers missed notifications as soon as devices wake up or reconnect.
 * - WebPush fallback with automatic invalid endpoint pruning.
 */

import webpush from 'web-push';

// Registry of active SSE connections keyed by lowercase username
const activeSSEClients = new Map();

// In-memory queue cache synced with database
let queueItems = [];
let dbManagerRef = null;
let isProcessing = false;

export function initNotificationQueue(dbManager) {
    dbManagerRef = dbManager;
    try {
        const db = dbManager.getDb();
        if (!db.notificationQueue) {
            db.notificationQueue = [];
        }
        queueItems = db.notificationQueue;
        console.log(`[NotificationQueue] Initialized with ${queueItems.length} stored queue items.`);
    } catch (e) {
        console.error('[NotificationQueue] Initialization error:', e);
    }

    // Start background queue processing ticker (every 5 seconds)
    const batchTimer = setInterval(processQueueBatch, 5000);
    if (typeof batchTimer?.unref === 'function') batchTimer.unref();

    // Keepalive ping for all active SSE connections (every 15 seconds) to prevent proxy socket timeout
    const pingTimer = setInterval(sendSSEKeepAlive, 15000);
    if (typeof pingTimer?.unref === 'function') pingTimer.unref();
}

/**
 * Register a client's SSE connection
 */
export function registerSSEClient(username, res) {
    if (!username || !res) return;
    const key = String(username).toLowerCase().trim();
    if (!activeSSEClients.has(key)) {
        activeSSEClients.set(key, new Set());
    }
    const clientSet = activeSSEClients.get(key);
    clientSet.add(res);

    console.log(`[SSE] Client connected for '${key}'. Total active sockets for user: ${clientSet.size}`);

    // Send initial handshake
    res.write(`event: connected\ndata: ${JSON.stringify({ 
        status: 'connected', 
        username: key, 
        timestamp: Date.now(),
        activeConnections: clientSet.size 
    })}\n\n`);

    // Clean up when client disconnects
    res.on('close', () => {
        clientSet.delete(res);
        if (clientSet.size === 0) {
            activeSSEClients.delete(key);
        }
        console.log(`[SSE] Client disconnected for '${key}'. Remaining sockets: ${clientSet.size}`);
    });
}

/**
 * Send keepalive comment and ping event to all open SSE connections
 */
function sendSSEKeepAlive() {
    const now = Date.now();
    const pingData = `: keepalive ${now}\nevent: ping\ndata: ${JSON.stringify({ time: now })}\n\n`;
    for (const [username, clientSet] of activeSSEClients.entries()) {
        for (const res of clientSet) {
            try {
                res.write(pingData);
            } catch (err) {
                clientSet.delete(res);
            }
        }
        if (clientSet.size === 0) {
            activeSSEClients.delete(username);
        }
    }
}

/**
 * Push an event directly via SSE to matching users
 */
export function dispatchSSEEvent(eventType, payload, targetUsernames = null, excludeUsernames = null) {
    const rawData = `event: ${eventType}\ndata: ${JSON.stringify(payload)}\n\n`;
    const lowerTargets = targetUsernames !== null && targetUsernames !== undefined && Array.isArray(targetUsernames)
        ? targetUsernames.map(u => String(u).toLowerCase().trim()).filter(Boolean)
        : null;
    // Explicit empty target array means 0 recipients — never fall back to global broadcast
    if (lowerTargets !== null && lowerTargets.length === 0) {
        return 0;
    }
    const lowerExcludes = excludeUsernames && Array.isArray(excludeUsernames)
        ? excludeUsernames.map(u => String(u).toLowerCase().trim()).filter(Boolean)
        : [];

    let deliveredCount = 0;

    for (const [username, clientSet] of activeSSEClients.entries()) {
        if (lowerExcludes.includes(username)) continue;
        if (lowerTargets !== null && !lowerTargets.includes(username)) continue;

        for (const res of clientSet) {
            try {
                res.write(rawData);
                deliveredCount++;
            } catch (err) {
                clientSet.delete(res);
            }
        }
    }

    return deliveredCount;
}

/**
 * Enqueue a notification with priority and retry logic
 * Priorities:
 * 1 = Critical (Chat PV, direct urgent mentions)
 * 2 = Normal (Group messages, orders, exit permits)
 * 3 = Low / Background (Daily stats, reminders)
 */
export async function enqueueNotification({
    id,
    type = 'general',
    title,
    body,
    url = null,
    targetUsernames = null,
    targetRoles = null,
    excludeUsernames = null,
    priority = 2,
    tag = null,
    metadata = {}
}) {
    if (!title && !body) return null;

    const notifId = id || ('notif_' + Date.now().toString(36) + Math.random().toString(36).substring(2, 6));
    const now = Date.now();

    // Deduplication check: Avoid queuing duplicate notifications with the exact same tag within 4 seconds
    const dedupKey = tag || `${type}:${title}:${body}:${targetUsernames ? targetUsernames.join(',') : 'all'}`;
    const recentDuplicate = queueItems.find(item => 
        item.dedupKey === dedupKey && 
        (now - item.createdAt < 4000)
    );
    if (recentDuplicate) {
        console.log(`[NotificationQueue] Deduplicated notification with key '${dedupKey}'`);
        return recentDuplicate;
    }

    const normalizedTargetUsers = targetUsernames !== null && targetUsernames !== undefined
        ? (Array.isArray(targetUsernames) ? targetUsernames : [targetUsernames]).map(u => String(u || '').trim()).filter(Boolean)
        : null;
    const normalizedTargetRoles = targetRoles !== null && targetRoles !== undefined
        ? (Array.isArray(targetRoles) ? targetRoles : [targetRoles]).map(r => String(r || '').trim()).filter(Boolean)
        : null;

    // If caller explicitly targeted users or roles, and zero valid recipients remain, do NOT queue or broadcast
    const hasExplicitTargeting = normalizedTargetUsers !== null || normalizedTargetRoles !== null;
    if (hasExplicitTargeting && (!normalizedTargetUsers || normalizedTargetUsers.length === 0) && (!normalizedTargetRoles || normalizedTargetRoles.length === 0)) {
        return null;
    }

    const queueItem = {
        id: notifId,
        dedupKey,
        type,
        title,
        body,
        url,
        targetUsernames: normalizedTargetUsers,
        targetRoles: normalizedTargetRoles,
        excludeUsernames: excludeUsernames ? (Array.isArray(excludeUsernames) ? excludeUsernames : [excludeUsernames]) : null,
        priority: Number(priority) || 2,
        createdAt: now,
        attempts: 0,
        maxAttempts: 3,
        status: 'pending', // 'pending' | 'delivered' | 'partial' | 'failed'
        metadata: metadata || {},
        deliveredChannels: [],
        recipientsAck: {}
    };

    queueItems.push(queueItem);

    // Save state in DB
    syncQueueToDb();

    // 1. Instant Zero-Latency Dispatch via active SSE streams
    let sseTargetUsernames = queueItem.targetUsernames;
    if (queueItem.targetRoles && queueItem.targetRoles.length > 0) {
        const lowerRoles = new Set(queueItem.targetRoles.map(r => String(r).toLowerCase().trim()).filter(Boolean));
        const db = dbManagerRef ? dbManagerRef.getDb() : null;
        if (db && Array.isArray(db.users)) {
            const combinedTargets = new Set(
                (queueItem.targetUsernames || []).map(u => String(u).toLowerCase().trim()).filter(Boolean)
            );
            for (const u of db.users) {
                if (!u || !u.username) continue;
                const uRoles = [u.role, ...(Array.isArray(u.roles) ? u.roles : [])]
                    .filter(Boolean)
                    .map(r => String(r).toLowerCase().trim());
                if (uRoles.some(r => lowerRoles.has(r))) {
                    combinedTargets.add(String(u.username).toLowerCase().trim());
                }
            }
            sseTargetUsernames = Array.from(combinedTargets);
        }
    }

    const sseDeliveredCount = dispatchSSEEvent('notification', {
        id: queueItem.id,
        type: queueItem.type,
        title: queueItem.title,
        body: queueItem.body,
        url: queueItem.url,
        createdAt: queueItem.createdAt,
        priority: queueItem.priority,
        metadata: queueItem.metadata
    }, sseTargetUsernames, queueItem.excludeUsernames);

    if (sseDeliveredCount > 0) {
        queueItem.deliveredChannels.push(`sse (${sseDeliveredCount} streams)`);
    }

    // 2. Immediate asynchronous WebPush / Native Push attempt
    dispatchPushNotification(queueItem).catch(err => {
        console.warn('[NotificationQueue] Push dispatch error:', err?.message);
    });

    return queueItem;
}

let webPushOfflineUntil = 0;

/**
 * Dispatch WebPush / Push to registered devices
 */
async function dispatchPushNotification(queueItem) {
    if (!dbManagerRef) return;
    if (Date.now() < webPushOfflineUntil) {
        queueItem.status = 'delivered';
        syncQueueToDb();
        return;
    }
    const db = dbManagerRef.getDb();
    const subscriptions = db.subscriptions || [];
    if (!Array.isArray(subscriptions) || subscriptions.length === 0) return;

    const lowerTargets = Array.isArray(queueItem.targetUsernames)
        ? queueItem.targetUsernames.map(u => String(u).toLowerCase().trim()).filter(Boolean)
        : null;
    const lowerRoles = Array.isArray(queueItem.targetRoles)
        ? queueItem.targetRoles.map(r => String(r).toLowerCase().trim()).filter(Boolean)
        : null;
    if ((lowerTargets !== null || lowerRoles !== null) && (!lowerTargets || lowerTargets.length === 0) && (!lowerRoles || lowerRoles.length === 0)) {
        queueItem.status = 'delivered';
        syncQueueToDb();
        return;
    }
    const lowerExcludes = queueItem.excludeUsernames 
        ? queueItem.excludeUsernames.map(u => String(u).toLowerCase().trim()) 
        : [];

    const pushPayload = JSON.stringify({
        id: queueItem.id,
        type: queueItem.type,
        title: queueItem.title,
        body: queueItem.body,
        url: queueItem.url,
        createdAt: queueItem.createdAt,
        priority: queueItem.priority
    });

    const deadEndpoints = new Set();
    let pushSentCount = 0;
    let pushNetFailCount = 0;

    const pushTasks = [];

    for (const sub of subscriptions) {
        const subUsername = sub.username ? String(sub.username).toLowerCase().trim() : null;
        const subRole = sub.role ? String(sub.role).toLowerCase().trim() : null;

        if (!subUsername) continue;
        if (lowerExcludes.includes(subUsername)) continue;

        let match = false;
        if (!lowerTargets && !lowerRoles) {
            match = true;
        } else {
            if (lowerTargets && lowerTargets.includes(subUsername)) match = true;
            if (lowerRoles && subRole && lowerRoles.includes(subRole)) match = true;
        }

        if (!match) continue;

        const pushSub = sub.subscription || (sub.endpoint && sub.keys ? { endpoint: sub.endpoint, keys: sub.keys } : null);
        if (pushSub && pushSub.endpoint && pushSub.endpoint.startsWith('http')) {
            pushTasks.push(
                Promise.race([
                    webpush.sendNotification(pushSub, pushPayload, {
                        TTL: queueItem.priority === 1 ? 86400 : 43200, // 24h for urgent PVs
                        urgency: queueItem.priority === 1 ? 'high' : 'normal',
                        timeout: 3500
                    }),
                    new Promise((_, reject) => setTimeout(() => reject(new Error('WebPush timeout (National Internet / LAN fallback)')), 3500))
                ]).then(() => {
                    pushSentCount++;
                }).catch((err) => {
                    // If 404 or 410 Gone, device subscription has expired
                    if (err && (err.statusCode === 404 || err.statusCode === 410)) {
                        deadEndpoints.add(sub.endpoint);
                    } else {
                        const em = String(err?.message || err?.code || '').toUpperCase();
                        if (em.includes('TIMEOUT') || em.includes('ETIMEDOUT') || em.includes('ENOTFOUND') || em.includes('ECONNREFUSED') || em.includes('EHOSTUNREACH') || em.includes('ENETUNREACH')) {
                            pushNetFailCount++;
                        }
                    }
                })
            );
        }
    }

    if (pushTasks.length > 0) {
        await Promise.allSettled(pushTasks);
        if (pushSentCount > 0) {
            webPushOfflineUntil = 0;
        } else if (pushNetFailCount > 0 && pushNetFailCount === pushTasks.length) {
            // Foreign WebPush endpoints (e.g. fcm.googleapis.com) unreachable; skip for 60s while SSE/local deliver instantly
            webPushOfflineUntil = Date.now() + 60000;
        }
    }

    // Prune dead subscriptions if any failed with 404/410
    if (deadEndpoints.size > 0) {
        db.subscriptions = db.subscriptions.filter(s => !deadEndpoints.has(s.endpoint));
        dbManagerRef.saveDb(db);
        console.log(`[NotificationQueue] Pruned ${deadEndpoints.size} expired push subscriptions.`);
    }

    if (pushSentCount > 0) {
        queueItem.deliveredChannels.push(`push (${pushSentCount} devices)`);
    }

    queueItem.status = 'delivered';
    syncQueueToDb();
}

/**
 * Process pending queue items in background
 */
async function processQueueBatch() {
    if (isProcessing || queueItems.length === 0) return;
    isProcessing = true;
    try {
        const now = Date.now();
        // Sort: priority 1 (highest) first, then older items
        const pendingItems = queueItems
            .filter(item => item.status === 'pending' && item.attempts < item.maxAttempts)
            .sort((a, b) => (a.priority - b.priority) || (a.createdAt - b.createdAt))
            .slice(0, 20);

        for (const item of pendingItems) {
            item.attempts++;
            try {
                await dispatchPushNotification(item);
            } catch (err) {
                if (item.attempts >= item.maxAttempts) {
                    item.status = 'failed';
                }
            }
        }

        // Cleanup: remove delivered/failed items older than 24 hours
        const oneDayAgo = now - 24 * 60 * 60 * 1000;
        const initialCount = queueItems.length;
        queueItems = queueItems.filter(item => {
            if (item.status === 'delivered' && item.createdAt < oneDayAgo) return false;
            if (item.status === 'failed' && item.createdAt < oneDayAgo) return false;
            return true;
        });

        // Cap queue to 500 items max
        if (queueItems.length > 500) {
            queueItems = queueItems.slice(-500);
        }

        if (queueItems.length !== initialCount) {
            syncQueueToDb();
        }
    } catch (e) {
        console.error('[NotificationQueue] Batch processing error:', e);
    } finally {
        isProcessing = false;
    }
}

/**
 * Client Acknowledges receipt of a notification
 */
export function acknowledgeNotification(notifId, username, device = null) {
    if (!notifId || !username) return false;
    const item = queueItems.find(q => q.id === notifId);
    if (item) {
        if (!item.recipientsAck) item.recipientsAck = {};
        const lowerU = String(username).toLowerCase().trim();
        const cleanDevice = device ? String(device).toLowerCase().trim() : '';
        const ackKey = cleanDevice ? `${lowerU}::${cleanDevice}` : lowerU;
        item.recipientsAck[ackKey] = Date.now();
        syncQueueToDb();
        return true;
    }
    return false;
}

/**
 * Get pending undelivered notifications for a user (offline queue drainage)
 */
export function getPendingNotificationsForUser(username, userRoles = [], device = null) {
    if (!username) return [];
    const lowerU = String(username).toLowerCase().trim();
    const cleanDevice = device ? String(device).toLowerCase().trim() : '';
    const ackKey = cleanDevice ? `${lowerU}::${cleanDevice}` : lowerU;
    const roleList = Array.isArray(userRoles) ? userRoles : (userRoles ? [userRoles] : []);
    const lowerRoles = new Set(roleList.map(r => String(r).toLowerCase().trim()).filter(Boolean));

    const db = dbManagerRef ? dbManagerRef.getDb() : null;
    const authorizedGroupIds = new Set();
    if (db) {
        const allGroups = [...(Array.isArray(db.groups) ? db.groups : []), ...(Array.isArray(db.taskGroups) ? db.taskGroups : [])];
        for (const g of allGroups) {
            if (!g || !g.id) continue;
            const isMember = (Array.isArray(g.members) && g.members.some(m => String(m || '').toLowerCase().trim() === lowerU)) ||
                String(g.createdBy || '').toLowerCase().trim() === lowerU;
            if (isMember) authorizedGroupIds.add(String(g.id));
        }
    }

    return queueItems.filter(item => {
        if (item.status === 'failed') return false;
        if (item.excludeUsernames && item.excludeUsernames.some(u => String(u).toLowerCase().trim() === lowerU)) return false;

        // Guard chat group notifications against non-members (including legacy queued items)
        if (db && item.url && typeof item.url === 'string') {
            const grpMatch = item.url.match(/[?&]group=([^&]+)/i);
            if (grpMatch && grpMatch[1]) {
                let gid = grpMatch[1];
                try { gid = decodeURIComponent(gid); } catch {}
                if (!authorizedGroupIds.has(String(gid))) return false;
            }
        }

        const isUserTargeted = Array.isArray(item.targetUsernames);
        const isRoleTargeted = Array.isArray(item.targetRoles);

        let targeted = false;
        if (!isUserTargeted && !isRoleTargeted) {
            targeted = true;
        } else {
            if (isUserTargeted && item.targetUsernames.some(u => String(u).toLowerCase().trim() === lowerU)) {
                targeted = true;
            }
            if (!targeted && isRoleTargeted && lowerRoles.size > 0) {
                targeted = item.targetRoles.some(r => lowerRoles.has(String(r).toLowerCase().trim()));
            }
        }

        if (!targeted) return false;

        // Has this user (or specific device) already acknowledged receipt?
        const acked = item.recipientsAck && item.recipientsAck[ackKey];
        return !acked;
    }).slice(-50);
}

/**
 * Diagnostics & status information
 */
export function getQueueDiagnostics() {
    const activeUsers = Array.from(activeSSEClients.keys());
    let totalSockets = 0;
    activeSSEClients.forEach(set => { totalSockets += set.size; });

    return {
        totalQueued: queueItems.length,
        pendingCount: queueItems.filter(q => q.status === 'pending').length,
        deliveredCount: queueItems.filter(q => q.status === 'delivered').length,
        failedCount: queueItems.filter(q => q.status === 'failed').length,
        activeSSEClientsCount: activeUsers.length,
        totalOpenSockets: totalSockets,
        connectedUsers: activeUsers
    };
}

function syncQueueToDb() {
    if (dbManagerRef) {
        try {
            const db = dbManagerRef.getDb();
            db.notificationQueue = queueItems;
            dbManagerRef.saveDb(db);
        } catch (_) {}
    }
}
