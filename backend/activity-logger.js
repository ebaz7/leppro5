import * as jalaali from 'jalaali-js';

export const MAX_ACTIVITY_LOGS = 5000;

const SYSTEM_ROLE_IDS = new Set([
    'admin',
    'ceo',
    'financial',
    'manager',
    'sales_manager',
    'factory_manager',
    'warehouse_keeper',
    'security_head',
    'security_guard',
    'user',
    'commercial',
    'qc'
]);

const safeDecodeHeader = (val) => {
    if (!val || typeof val !== 'string') return '';
    try {
        return decodeURIComponent(val).trim();
    } catch {
        return String(val).trim();
    }
};

export const getIranDateTimeParts = (inputDate = Date.now()) => {
    const ts = typeof inputDate === 'number' ? inputDate : new Date(inputDate).getTime();
    const safeTs = Number.isFinite(ts) ? ts : Date.now();
    const d = new Date(safeTs);

    try {
        const fmt = new Intl.DateTimeFormat('en-US', {
            timeZone: 'Asia/Tehran',
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
            hour12: false
        });
        const parts = fmt.formatToParts(d);
        const map = {};
        for (const p of parts) {
            map[p.type] = p.value;
        }
        const gy = parseInt(map.year, 10);
        const gm = parseInt(map.month, 10);
        const gd = parseInt(map.day, 10);
        const hh = String(map.hour === '24' ? '00' : map.hour || '00').padStart(2, '0');
        const mm = String(map.minute || '00').padStart(2, '0');
        const ss = String(map.second || '00').padStart(2, '0');
        const j = jalaali.toJalaali(gy, gm, gd);
        const shamsiDate = `${j.jy}/${String(j.jm).padStart(2, '0')}/${String(j.jd).padStart(2, '0')}`;
        const shamsiTime = `${hh}:${mm}:${ss}`;
        return {
            timestamp: safeTs,
            isoTimestamp: d.toISOString(),
            shamsiDate,
            shamsiTime
        };
    } catch {
        // Fallback UTC+3:30
        const iranMs = safeTs + 210 * 60 * 1000;
        const id = new Date(iranMs);
        const j = jalaali.toJalaali(id.getUTCFullYear(), id.getUTCMonth() + 1, id.getUTCDate());
        const shamsiDate = `${j.jy}/${String(j.jm).padStart(2, '0')}/${String(j.jd).padStart(2, '0')}`;
        const shamsiTime = `${String(id.getUTCHours()).padStart(2, '0')}:${String(id.getUTCMinutes()).padStart(2, '0')}:${String(id.getUTCSeconds()).padStart(2, '0')}`;
        return {
            timestamp: safeTs,
            isoTimestamp: d.toISOString(),
            shamsiDate,
            shamsiTime
        };
    }
};

export const getClientIpFromReq = (req) => {
    if (!req) return '127.0.0.1';
    const rawFwd =
        req.headers?.['arvan-real-ip'] ||
        req.headers?.['x-real-ip'] ||
        req.headers?.['cf-connecting-ip'] ||
        req.headers?.['x-forwarded-for'] ||
        req.ip ||
        req.connection?.remoteAddress ||
        '';
    if (typeof rawFwd === 'string' && rawFwd.includes(',')) {
        return rawFwd.split(',')[0].trim();
    }
    return String(rawFwd).replace(/^::ffff:/, '').trim() || '127.0.0.1';
};

export const getPlatformFromReq = (req) => {
    const hdr = safeDecodeHeader(req?.headers?.['x-client-platform'] || req?.headers?.['x-client-runtime'] || '');
    if (hdr) return hdr.slice(0, 40);
    const ua = String(req?.headers?.['user-agent'] || '').toLowerCase();
    if (ua.includes('capacitor') || ua.includes('android')) return 'android-or-mobile';
    if (ua.includes('electron')) return 'electron';
    if (ua.includes('tauri')) return 'tauri';
    return 'web';
};

/**
 * Resolves the acting user from request headers, body, and database users table.
 */
export const resolveActorFromRequest = (db, req) => {
    const body = req?.body && typeof req.body === 'object' ? req.body : {};
    const bodyUser = body.currentUser && typeof body.currentUser === 'object' ? body.currentUser : null;
    const verifiedAuthUser = req?.authUser && typeof req.authUser === 'object' ? req.authUser : null;

    if (verifiedAuthUser) {
        return {
            foundUser: verifiedAuthUser,
            verified: true,
            id: String(verifiedAuthUser.id || verifiedAuthUser._id || ''),
            username: String(verifiedAuthUser.username || ''),
            fullName: String(verifiedAuthUser.fullName || verifiedAuthUser.name || verifiedAuthUser.username || ''),
            role: String(verifiedAuthUser.role || ''),
            roles: Array.isArray(verifiedAuthUser.roles) ? verifiedAuthUser.roles : []
        };
    }

    const reqUser = req?.user && typeof req.user === 'object' ? req.user : null;

    const headerId = safeDecodeHeader(req?.headers?.['x-actor-id']);
    const headerUsername = safeDecodeHeader(req?.headers?.['x-actor-username']);
    const headerName = safeDecodeHeader(req?.headers?.['x-actor-name']);
    const headerRole = safeDecodeHeader(req?.headers?.['x-actor-role']);

    const candidateId = String(
        bodyUser?.id ||
        bodyUser?._id ||
        reqUser?.id ||
        headerId ||
        body.reviewerId ||
        body.approverId ||
        body.createdById ||
        body.userId ||
        ''
    ).trim();

    const candidateUsername = String(
        bodyUser?.username ||
        reqUser?.username ||
        headerUsername ||
        body.username ||
        ''
    ).trim();

    const candidateName = String(
        bodyUser?.fullName ||
        bodyUser?.name ||
        reqUser?.fullName ||
        reqUser?.name ||
        headerName ||
        body.createdByName ||
        body.reviewerName ||
        body.approverName ||
        body.rejectedBy ||
        body.cancelledBy ||
        body.requester ||
        ''
    ).trim();

    const users = Array.isArray(db?.users) ? db.users : [];
    let foundUser = null;

    if (candidateId) {
        foundUser = users.find(u => String(u.id || u._id || '') === candidateId) || null;
    }
    if (!foundUser && candidateUsername) {
        const lowerU = candidateUsername.toLowerCase();
        foundUser = users.find(u => String(u.username || '').toLowerCase() === lowerU) || null;
    }

    if (foundUser) {
        return {
            foundUser,
            verified: false,
            id: String(foundUser.id || foundUser._id || ''),
            username: String(foundUser.username || ''),
            fullName: String(foundUser.fullName || foundUser.name || foundUser.username || ''),
            role: String(foundUser.role || ''),
            roles: Array.isArray(foundUser.roles) ? foundUser.roles : []
        };
    }

    return {
        foundUser: null,
        verified: false,
        id: candidateId,
        username: candidateUsername,
        fullName: candidateName || candidateUsername || 'کاربر ناشناس',
        role: String(bodyUser?.role || reqUser?.role || headerRole || ''),
        roles: Array.isArray(bodyUser?.roles) ? bodyUser.roles : []
    };
};

/**
 * Server-side permission resolver for Sayan Cheque Receipts (mirrors authService.getRolePermissions + workflow config).
 * Never falls back to permissive defaults for custom roles or missing role permissions.
 */
export const resolveSayanChequePermissions = (db, actor) => {
    const userObj = actor?.foundUser || null;
    if (!userObj) {
        return {
            authenticated: false,
            isAdmin: false,
            isCeo: false,
            isFinancial: false,
            canAccessChequeReceipts: false,
            canSayanRegisterCheque: false,
            canSayanEditReceipt: false,
            canSayanDeleteReceipt: false,
            canSayanApproveAccounting: false,
            canApproveStageOne: false,
            canSayanApproveCeo: false,
            canSayanFinalApprove: false,
            canConfigureWorkflow: false
        };
    }

    const userRole = String(userObj.role || '');
    const userRoles = Array.from(new Set([
        userRole,
        ...(Array.isArray(userObj.roles) ? userObj.roles : [])
    ])).filter(Boolean);

    const upperRoles = userRoles.map(r => String(r).toUpperCase());
    const lowerRoles = userRoles.map(r => String(r).toLowerCase());

    const isAdmin = Boolean(userObj.isSuperAdmin === true || lowerRoles.includes('admin'));
    const isCeo = Boolean(lowerRoles.includes('ceo'));
    const isFinancial = Boolean(lowerRoles.includes('financial'));
    const isAccountant = Boolean(lowerRoles.includes('accountant'));

    if (isAdmin) {
        return {
            authenticated: true,
            isAdmin: true,
            isCeo: true,
            isFinancial: true,
            canAccessChequeReceipts: true,
            canSayanRegisterCheque: true,
            canSayanEditReceipt: true,
            canSayanDeleteReceipt: true,
            canSayanApproveAccounting: true,
            canApproveStageOne: true,
            canSayanApproveCeo: true,
            canSayanFinalApprove: true,
            canConfigureWorkflow: true
        };
    }

    const settings = db?.settings || {};
    const rolePermsMap = settings.rolePermissions || {};
    let merged = {};

    for (const r of userRoles) {
        if (rolePermsMap[r] && typeof rolePermsMap[r] === 'object') {
            merged = { ...merged, ...rolePermsMap[r] };
        }
    }

    const hasSystemRole = lowerRoles.some(r => SYSTEM_ROLE_IDS.has(r));

    const sayanKeys = [
        'canAccessSayanRegistrations',
        'canAccessChequeReceipts',
        'canSayanRegisterCheque',
        'canSayanEditReceipt',
        'canSayanDeleteReceipt',
        'canSayanApproveAccounting',
        'canSayanApproveCeo',
        'canSayanFinalApprove'
    ];

    if (!hasSystemRole) {
        // Custom role: strictly enforce explicit true in rolePermissions
        for (const k of sayanKeys) {
            const explicitlyEnabledInAnyRole = userRoles.some(r => rolePermsMap?.[r]?.[k] === true);
            if (!explicitlyEnabledInAnyRole) {
                merged[k] = false;
            }
        }
    }

    // User-level explicit overrides
    for (const k of sayanKeys) {
        if (userObj[k] === true) {
            merged[k] = true;
        }
    }

    // Check settings.sayanChequeFinalApprovalUserIds
    const userId = String(userObj.id || userObj._id || '');
    const username = String(userObj.username || '');
    if (Array.isArray(settings.sayanChequeFinalApprovalUserIds)) {
        if ((userId && settings.sayanChequeFinalApprovalUserIds.includes(userId)) ||
            (username && settings.sayanChequeFinalApprovalUserIds.includes(username))) {
            merged.canSayanFinalApprove = true;
        }
    }

    const wfConfig = db?.sayan_cheque_workflow_config || {};
    const canSayanApproveAccounting = Boolean(
        merged.canSayanApproveAccounting === true ||
        (merged.canSayanApproveAccounting === undefined && isFinancial)
    );
    const canSayanApproveCeo = Boolean(
        isCeo ||
        merged.canSayanApproveCeo === true
    );
    const canSayanEditReceipt = Boolean(
        merged.canSayanEditReceipt === true ||
        (merged.canSayanEditReceipt === undefined && isFinancial)
    );
    const canSayanDeleteReceipt = Boolean(
        merged.canSayanDeleteReceipt === true ||
        (merged.canSayanDeleteReceipt === undefined && isFinancial)
    );
    const canSayanRegisterCheque = Boolean(
        merged.canSayanRegisterCheque === true ||
        (merged.canSayanRegisterCheque === undefined && (isCeo || isFinancial))
    );

    const lowerUserId = userId.trim().toLowerCase();
    const lowerUsername = username.trim().toLowerCase();
    const isExplicitFinalUser = Boolean(
        merged.canSayanFinalApprove === true ||
        (Array.isArray(wfConfig.allowedFinalApproverUserIds) &&
            wfConfig.allowedFinalApproverUserIds.some((uid) => {
                const candidate = String(uid || '').trim().toLowerCase();
                if (!candidate) return false;
                return (lowerUserId && candidate === lowerUserId) || (lowerUsername && candidate === lowerUsername);
            }))
    );

    const allowedFinalRolesUpper = Array.isArray(wfConfig.allowedFinalApproverRoles)
        ? wfConfig.allowedFinalApproverRoles.map(r => String(r || '').trim().toUpperCase()).filter(Boolean)
        : [];
    const isExplicitFinalRole = Boolean(
        allowedFinalRolesUpper.length > 0 &&
        upperRoles.some(r => allowedFinalRolesUpper.includes(r))
    );

    const isAllowedDirectFinalByRole = Boolean(
        wfConfig.requireCeoApproval === false &&
        wfConfig.allowAccountingFinalApproval === true &&
        (
            canSayanApproveAccounting ||
            isExplicitFinalRole ||
            ((isFinancial || isAccountant) &&
                merged.canSayanApproveAccounting !== false &&
                merged.canSayanApproveCeo !== false &&
                hasSystemRole)
        )
    );

    const canSayanFinalApprove = Boolean(
        canSayanApproveCeo ||
        isExplicitFinalUser ||
        isAllowedDirectFinalByRole
    );

    const canApproveStageOne = Boolean(
        canSayanApproveAccounting ||
        (wfConfig.requireCeoApproval === false && canSayanFinalApprove)
    );

    const canAccessChequeReceipts = Boolean(
        isCeo ||
        isFinancial ||
        merged.canAccessChequeReceipts === true ||
        canSayanRegisterCheque ||
        canSayanEditReceipt ||
        canSayanDeleteReceipt ||
        canSayanApproveAccounting ||
        canApproveStageOne ||
        canSayanFinalApprove
    );

    const canConfigureWorkflow = Boolean(
        isCeo ||
        isFinancial ||
        merged.canManageSettings === true
    );

    return {
        authenticated: true,
        isAdmin: false,
        isCeo,
        isFinancial,
        canAccessChequeReceipts,
        canSayanRegisterCheque,
        canSayanEditReceipt,
        canSayanDeleteReceipt,
        canSayanApproveAccounting,
        canApproveStageOne,
        canSayanApproveCeo: canSayanFinalApprove,
        canSayanFinalApprove,
        canConfigureWorkflow
    };
};

const sanitizeText = (val, maxLen = 300) => {
    if (val === undefined || val === null) return '';
    const str = String(val).replace(/\s+/g, ' ').trim();
    if (!str) return '';
    if (str.startsWith('data:') || str.length > maxLen * 3) {
        return str.slice(0, maxLen) + '...';
    }
    return str.slice(0, maxLen);
};

export const recordUserActivity = (dbManager, req, entry = {}, options = {}) => {
    try {
        const db = dbManager.getDb();
        if (!db || typeof db !== 'object') return null;
        if (!Array.isArray(db.userActivityLogs)) {
            db.userActivityLogs = [];
        }

        const actor = entry.actor || resolveActorFromRequest(db, req);
        const dt = getIranDateTimeParts(entry.timestamp || Date.now());

        const logEntry = {
            id: `act_${dt.timestamp}_${Math.random().toString(36).slice(2, 8)}`,
            timestamp: dt.timestamp,
            isoTimestamp: dt.isoTimestamp,
            shamsiDate: dt.shamsiDate,
            shamsiTime: dt.shamsiTime,
            userId: sanitizeText(entry.userId ?? actor?.id ?? '', 80),
            username: sanitizeText(entry.username ?? actor?.username ?? '', 80),
            userFullName: sanitizeText(entry.userFullName ?? actor?.fullName ?? 'کاربر سیستم', 120),
            userRole: sanitizeText(entry.userRole ?? actor?.role ?? '', 80),
            module: sanitizeText(entry.module || 'system', 60),
            moduleLabel: sanitizeText(entry.moduleLabel || 'سیستم', 80),
            action: sanitizeText(entry.action || 'action', 80),
            actionLabel: sanitizeText(entry.actionLabel || 'عملیات سیستمی', 140),
            actionCategory: entry.actionCategory || 'other',
            method: sanitizeText(entry.method || req?.method || 'POST', 12),
            path: sanitizeText(entry.path || req?.originalUrl?.split('?')[0] || req?.path || '', 180),
            targetId: sanitizeText(entry.targetId || '', 100),
            details: sanitizeText(entry.details || '', 360),
            statusCode: Number(entry.statusCode || 200),
            ip: sanitizeText(entry.ip || getClientIpFromReq(req), 64),
            platform: sanitizeText(entry.platform || getPlatformFromReq(req), 40)
        };

        db.userActivityLogs.unshift(logEntry);
        if (db.userActivityLogs.length > MAX_ACTIVITY_LOGS) {
            db.userActivityLogs.length = MAX_ACTIVITY_LOGS;
        }
        if (!options?.skipSave) {
            dbManager.saveDb(db);
        }
        return logEntry;
    } catch (err) {
        console.error('[Activity Logger] Failed recording activity:', err?.message || err);
        return null;
    }
};

const SKIP_AUDIT_PATH_PATTERNS = [
    /^\/api\/heartbeat/i,
    /^\/api\/activity-logs/i,
    /^\/api\/login/i,
    /^\/api\/subscribe/i,
    /^\/api\/unsubscribe/i,
    /^\/api\/chat\/read-/i,
    /^\/api\/notifications\/(ack|read)/i,
    /^\/api\/whatsapp\/diagnostics/i,
    /^\/api\/security\/ocr-plate-local/i,
    /^\/api\/sayan-proxy/i,
    /^\/api\/ai\//i,
    /^\/api\/tools\//i,
    /^\/api\/graphics\//i,
    /^\/api\/render-html-to-pdf/i,
    /^\/api\/sayan\/barcode\/lookup/i,
    /^\/api\/sayan\/sales-remittance\/(explore|lookup)/i,
    /^\/api\/industrial-erp\/lookup-any-barcode/i,
    /^\/api\/sayan\/cheque-receipts\/dry-run/i,
    /^\/api\/sayan\/test-connection/i,
    /^\/api\/telegram\/webhook/i,
    /^\/api\/bale\/webhook/i,
    /^\/api\/bot\/webhook/i
];

export const classifyApiActivity = (req, statusCode) => {
    const method = String(req.method || 'GET').toUpperCase();
    const rawPath = String(req.originalUrl || req.path || '').split('?')[0];
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const parts = rawPath.split('/').filter(Boolean); // ['api', ...]

    if (statusCode === 403) {
        return {
            module: rawPath.includes('/sayan/cheque-receipts') ? 'sayan_cheques' : 'security_access',
            moduleLabel: rawPath.includes('/sayan/cheque-receipts') ? 'ثبت‌های سایان (رسید چک)' : 'امنیت و دسترسی',
            action: 'access_denied',
            actionLabel: 'تلاش غیرمجاز بدون دسترسی کافی (مسدود شد)',
            actionCategory: 'security_denied',
            targetId: parts[parts.length - 1] || body.receiptId || body.id || '',
            details: `مسیر درخواستی: ${method} ${rawPath}`
        };
    }

    // 1. Sayan Cheque Receipts
    if (rawPath.startsWith('/api/sayan/cheque-receipts')) {
        const targetId = body.receiptId || body.id || (parts[3] && !['accounting-approve', 'approve', 'reject', 'cancel', 'delete-draft', 'workflow-config', 'register-in-sayan', 'update-receipt-no', 'fix-invalid-sanad-one', 'sync-accounting-docs', 'draft'].includes(parts[3]) ? parts[3] : '');
        const rcptNo = body.receiptNo || body.newReceiptNo || body.receipt?.receiptNo || '';
        const personName = body.personName || body.receipt?.personName || '';
        const refInfo = [rcptNo ? `رسید #${rcptNo}` : '', personName ? `طرف حساب: ${personName}` : ''].filter(Boolean).join(' | ');

        if (rawPath.includes('/workflow-config')) {
            return { module: 'sayan_cheques', moduleLabel: 'ثبت‌های سایان (رسید چک)', action: 'update_workflow_config', actionLabel: 'ویرایش تنظیمات فرآیند تایید رسید چک', actionCategory: 'update', targetId: 'workflow-config', details: `حالت ثبت: ${body.registrationTargetMode || '-'}` };
        }
        if (rawPath.includes('/delete-draft')) {
            return { module: 'sayan_cheques', moduleLabel: 'ثبت‌های سایان (رسید چک)', action: 'delete_cheque_receipt', actionLabel: 'حذف کامل رسید دریافت چک', actionCategory: 'delete', targetId, details: refInfo };
        }
        if (rawPath.includes('/cancel') || rawPath.includes('/void')) {
            return { module: 'sayan_cheques', moduleLabel: 'ثبت‌های سایان (رسید چک)', action: 'cancel_cheque_receipt', actionLabel: 'ابطال و بایگانی رسید دریافت چک', actionCategory: 'reject_cancel', targetId, details: [refInfo, body.reason ? `دلیل: ${body.reason}` : ''].filter(Boolean).join(' — ') };
        }
        if (rawPath.includes('/reject')) {
            return { module: 'sayan_cheques', moduleLabel: 'ثبت‌های سایان (رسید چک)', action: 'reject_cheque_receipt', actionLabel: 'رد / عودت رسید دریافت چک', actionCategory: 'reject_cancel', targetId, details: body.rejectReason || body.reason || refInfo };
        }
        if (rawPath.includes('/ceo-approve') || rawPath.endsWith('/approve')) {
            return { module: 'sayan_cheques', moduleLabel: 'ثبت‌های سایان (رسید چک)', action: 'ceo_approve_cheque_receipt', actionLabel: 'تایید نهایی رسید چک و صدور سند', actionCategory: 'approve', targetId, details: refInfo };
        }
        if (rawPath.includes('/re-register') || rawPath.includes('/register-in-sayan')) {
            return { module: 'sayan_cheques', moduleLabel: 'ثبت‌های سایان (رسید چک)', action: 'register_cheque_sayan', actionLabel: 'ثبت / ثبت مجدد رسید چک در سایان', actionCategory: 'approve', targetId, details: refInfo };
        }
        if (rawPath.includes('/register-dalkam')) {
            return { module: 'sayan_cheques', moduleLabel: 'ثبت‌های سایان (رسید چک)', action: 'register_cheque_dalkam', actionLabel: 'ثبت رسید چک در حسابداری دلکام', actionCategory: 'approve', targetId, details: refInfo };
        }
        if (rawPath.includes('/accounting-approve') || rawPath.includes('/accounting-review')) {
            const isApprove = body.approveForCEO === true || rawPath.includes('/accounting-approve');
            return {
                module: 'sayan_cheques',
                moduleLabel: 'ثبت‌های سایان (رسید چک)',
                action: isApprove ? 'accounting_approve_cheque_receipt' : 'edit_cheque_receipt',
                actionLabel: isApprove ? 'تایید مرحله اول (حسابداری) رسید چک' : 'ویرایش اطلاعات رسید چک',
                actionCategory: isApprove ? 'approve' : 'update',
                targetId,
                details: refInfo
            };
        }
        if (rawPath.includes('/update-receipt-no')) {
            return { module: 'sayan_cheques', moduleLabel: 'ثبت‌های سایان (رسید چک)', action: 'update_cheque_receipt_no', actionLabel: 'تغییر شماره رسید چک', actionCategory: 'update', targetId, details: `شماره جدید: ${rcptNo}` };
        }
        if (method === 'PUT') {
            return { module: 'sayan_cheques', moduleLabel: 'ثبت‌های سایان (رسید چک)', action: 'edit_cheque_receipt', actionLabel: 'ویرایش رسید دریافت چک', actionCategory: 'update', targetId, details: refInfo };
        }
        if (method === 'POST') {
            return { module: 'sayan_cheques', moduleLabel: 'ثبت‌های سایان (رسید چک)', action: 'create_cheque_receipt', actionLabel: 'ثبت رسید دریافت چک جدید', actionCategory: 'create', targetId, details: refInfo };
        }
    }

    // 2. Payment Orders
    if (rawPath.startsWith('/api/orders')) {
        const orderId = parts[2] || body.id || '';
        const tracking = body.trackingNumber ? `شماره ${body.trackingNumber}` : '';
        const payee = body.payee ? `ذینفع: ${body.payee}` : '';
        if (rawPath.includes('/archive-attachments')) {
            return { module: 'payment_orders', moduleLabel: 'دستورات پرداخت', action: method === 'DELETE' ? 'delete_order_attachment' : 'add_order_attachment', actionLabel: method === 'DELETE' ? 'حذف پیوست دستور پرداخت' : 'افزودن پیوست به دستور پرداخت', actionCategory: method === 'DELETE' ? 'delete' : 'update', targetId: orderId, details: tracking };
        }
        if (method === 'DELETE') {
            return { module: 'payment_orders', moduleLabel: 'دستورات پرداخت', action: 'delete_order', actionLabel: 'حذف دستور پرداخت', actionCategory: 'delete', targetId: orderId, details: tracking };
        }
        if (method === 'PUT') {
            const st = String(body.status || '');
            let label = 'ویرایش دستور پرداخت';
            let cat = 'update';
            if (st.includes('رد') || st === 'REJECTED') {
                label = 'رد دستور پرداخت';
                cat = 'reject_cancel';
            } else if (body.approverCeo || st.includes('مدیرعامل') || st.includes('تایید نهایی') || st === 'APPROVED_CEO') {
                label = 'تایید دستور پرداخت (مرحله مدیرعامل)';
                cat = 'approve';
            } else if (body.approverManager || st.includes('مدیریت')) {
                label = 'تایید دستور پرداخت (مرحله مدیریت)';
                cat = 'approve';
            } else if (body.approverFinancial || st.includes('مالی')) {
                label = 'تایید دستور پرداخت (مرحله مالی)';
                cat = 'approve';
            }
            return { module: 'payment_orders', moduleLabel: 'دستورات پرداخت', action: 'update_order', actionLabel: label, actionCategory: cat, targetId: orderId, details: [tracking, payee].filter(Boolean).join(' | ') };
        }
        return { module: 'payment_orders', moduleLabel: 'دستورات پرداخت', action: 'create_order', actionLabel: 'ثبت دستور پرداخت جدید', actionCategory: 'create', targetId: orderId, details: [tracking, payee].filter(Boolean).join(' | ') };
    }

    // 3. Exit Permits
    if (rawPath.startsWith('/api/exit-permits')) {
        const permitId = parts[2] || body.id || '';
        const permitNo = body.permitNumber ? `مجوز #${body.permitNumber}` : '';
        const customer = body.recipientName ? `گیرنده: ${body.recipientName}` : '';
        if (method === 'DELETE') {
            return { module: 'exit_permits', moduleLabel: 'مجوزهای خروج کالا', action: 'delete_exit_permit', actionLabel: 'حذف مجوز خروج کالا', actionCategory: 'delete', targetId: permitId, details: permitNo };
        }
        if (method === 'PUT') {
            const st = String(body.status || '');
            const isReject = st.includes('رد') || st === 'REJECTED';
            const isApprove = Boolean(body.approverCeo || body.approverFactory || body.approverWarehouse || body.approverSecurity);
            return {
                module: 'exit_permits',
                moduleLabel: 'مجوزهای خروج کالا',
                action: isReject ? 'reject_exit_permit' : (isApprove ? 'approve_exit_permit' : 'update_exit_permit'),
                actionLabel: isReject ? 'رد مجوز خروج کالا' : (isApprove ? 'تایید مرحله‌ای مجوز خروج کالا' : 'ویرایش مجوز خروج کالا'),
                actionCategory: isReject ? 'reject_cancel' : (isApprove ? 'approve' : 'update'),
                targetId: permitId,
                details: [permitNo, customer].filter(Boolean).join(' | ')
            };
        }
        return { module: 'exit_permits', moduleLabel: 'مجوزهای خروج کالا', action: 'create_exit_permit', actionLabel: 'ثبت درخواست مجوز خروج کالا', actionCategory: 'create', targetId: permitId, details: [permitNo, customer].filter(Boolean).join(' | ') };
    }

    // 4. Users Management
    if (rawPath.startsWith('/api/users')) {
        const targetId = parts[2] || body.id || '';
        const targetUser = body.fullName || body.username || '';
        if (method === 'DELETE') {
            return { module: 'users', moduleLabel: 'مدیریت کاربران', action: 'delete_user', actionLabel: 'حذف کاربر سیستم', actionCategory: 'delete', targetId, details: targetUser };
        }
        if (method === 'PUT') {
            return { module: 'users', moduleLabel: 'مدیریت کاربران', action: 'update_user', actionLabel: 'ویرایش اطلاعات یا نقش کاربر', actionCategory: 'update', targetId, details: [targetUser, body.role ? `نقش: ${body.role}` : ''].filter(Boolean).join(' | ') };
        }
        return { module: 'users', moduleLabel: 'مدیریت کاربران', action: 'create_user', actionLabel: 'ایجاد کاربر جدید', actionCategory: 'create', targetId, details: [targetUser, body.role ? `نقش: ${body.role}` : ''].filter(Boolean).join(' | ') };
    }

    // 5. System Settings
    if (rawPath.startsWith('/api/settings')) {
        return { module: 'settings', moduleLabel: 'تنظیمات سیستم', action: 'update_settings', actionLabel: 'ذخیره / بروزرسانی تنظیمات و سطوح دسترسی', actionCategory: 'update', targetId: 'system-settings', details: 'بروزرسانی پیکربندی کلی سیستم یا دسترسی نقش‌ها' };
    }

    // 6. Trade Module
    if (rawPath.startsWith('/api/trade')) {
        const targetId = parts[2] || body.id || '';
        const info = body.fileNumber ? `پرونده ${body.fileNumber}` : (body.goodsName || '');
        if (method === 'DELETE') return { module: 'trade', moduleLabel: 'بازرگانی خارجی', action: 'delete_trade', actionLabel: 'حذف پرونده بازرگانی', actionCategory: 'delete', targetId, details: info };
        if (method === 'PUT') return { module: 'trade', moduleLabel: 'بازرگانی خارجی', action: 'update_trade', actionLabel: 'ویرایش پرونده بازرگانی', actionCategory: 'update', targetId, details: info };
        return { module: 'trade', moduleLabel: 'بازرگانی خارجی', action: 'save_trade', actionLabel: 'ثبت / بروزرسانی پرونده بازرگانی', actionCategory: 'create', targetId, details: info };
    }

    // 7. Warehouse
    if (rawPath.startsWith('/api/warehouse')) {
        const targetId = parts[3] || body.id || '';
        if (method === 'DELETE') return { module: 'warehouse', moduleLabel: 'انبارداری', action: 'delete_warehouse', actionLabel: 'حذف سند یا کالای انبار', actionCategory: 'delete', targetId, details: body.number || body.name || '' };
        if (method === 'PUT') return { module: 'warehouse', moduleLabel: 'انبارداری', action: 'update_warehouse', actionLabel: 'ویرایش سند یا کالای انبار', actionCategory: 'update', targetId, details: body.number || body.name || '' };
        return { module: 'warehouse', moduleLabel: 'انبارداری', action: 'create_warehouse', actionLabel: 'ثبت تراکنش یا کالای جدید انبار', actionCategory: 'create', targetId, details: body.number || body.name || '' };
    }

    // 8. Purchase Requests
    if (rawPath.startsWith('/api/purchase-requests')) {
        const targetId = parts[2] || body.id || '';
        const num = body.requestNumber ? `درخواست #${body.requestNumber}` : '';
        if (method === 'DELETE') return { module: 'purchasing', moduleLabel: 'درخواست خرید و تدارکات', action: 'delete_purchase', actionLabel: 'حذف درخواست خرید', actionCategory: 'delete', targetId, details: num };
        if (method === 'PUT') return { module: 'purchasing', moduleLabel: 'درخواست خرید و تدارکات', action: 'update_purchase', actionLabel: 'بررسی / تایید / ویرایش درخواست خرید', actionCategory: body.status?.includes('تایید') ? 'approve' : 'update', targetId, details: num };
        return { module: 'purchasing', moduleLabel: 'درخواست خرید و تدارکات', action: 'create_purchase', actionLabel: 'ثبت درخواست خرید جدید', actionCategory: 'create', targetId, details: num };
    }

    // 9. Industrial ERP (Dalkam)
    if (rawPath.startsWith('/api/industrial-erp')) {
        return { module: 'industrial_erp', moduleLabel: 'حسابداری و تولید دلکام', action: `erp_${parts[2] || 'action'}`, actionLabel: 'عملیات در سیستم جامع دلکام', actionCategory: rawPath.includes('clear') ? 'delete' : 'update', targetId: body.companyId || '', details: rawPath.replace('/api/industrial-erp/', '') };
    }

    // 10. Secretariat & Meetings
    if (rawPath.startsWith('/api/secretariat')) {
        return { module: 'secretariat', moduleLabel: 'دبیرخانه و نامه‌ها', action: `secretariat_${method.toLowerCase()}`, actionLabel: method === 'DELETE' ? 'حذف نامه دبیرخانه' : (method === 'PUT' ? 'ویرایش نامه دبیرخانه' : 'ثبت / صدور نامه دبیرخانه'), actionCategory: method === 'DELETE' ? 'delete' : (method === 'PUT' ? 'update' : 'create'), targetId: parts[2] || body.id || '', details: body.subject || body.title || '' };
    }
    if (rawPath.startsWith('/api/meetings')) {
        return { module: 'meetings', moduleLabel: 'صورتجلسات', action: `meetings_${method.toLowerCase()}`, actionLabel: method === 'DELETE' ? 'حذف صورتجلسه' : 'ثبت / ویرایش صورتجلسه', actionCategory: method === 'DELETE' ? 'delete' : 'update', targetId: parts[2] || body.id || '', details: body.title || '' };
    }

    // 11. Tickets
    if (rawPath.startsWith('/api/tickets')) {
        return { module: 'tickets', moduleLabel: 'تیکت و پشتیبانی', action: `ticket_${method.toLowerCase()}`, actionLabel: method === 'DELETE' ? 'حذف تیکت' : (rawPath.includes('/reply') ? 'پاسخ به تیکت' : (rawPath.includes('/status') ? 'تغییر وضعیت تیکت' : 'ثبت تیکت جدید')), actionCategory: method === 'DELETE' ? 'delete' : (method === 'PUT' ? 'update' : 'create'), targetId: parts[2] || body.id || '', details: body.title || '' };
    }

    // 12. Security Guard
    if (rawPath.startsWith('/api/security')) {
        return { module: 'security', moduleLabel: 'انتظامات و نگهبانی', action: `security_${method.toLowerCase()}`, actionLabel: method === 'DELETE' ? 'حذف رکورد انتظامات' : 'ثبت / ویرایش گزارش انتظامات', actionCategory: method === 'DELETE' ? 'delete' : 'create', targetId: parts[3] || body.id || '', details: body.driverName || body.plateNumber || body.personName || '' };
    }

    // 13. Other Sayan Operations
    if (rawPath.startsWith('/api/sayan')) {
        return { module: 'sayan_erp', moduleLabel: 'عملیات و گزارشات سایان', action: `sayan_${parts[2] || 'action'}`, actionLabel: 'عملیات در ماژول سایان ERP', actionCategory: rawPath.includes('convert') || rawPath.includes('create') || rawPath.includes('register') ? 'create' : (method === 'DELETE' ? 'delete' : 'update'), targetId: body.doc53Id || body.id || '', details: rawPath.replace('/api/sayan/', '') };
    }

    // 14. Chat, Tasks, Groups, Announcements, Backups, Bot
    if (rawPath.startsWith('/api/chat') || rawPath.startsWith('/api/tasks') || rawPath.startsWith('/api/groups') || rawPath.startsWith('/api/announcements') || rawPath.startsWith('/api/notes')) {
        return { module: 'workspace', moduleLabel: 'گفتگو، وظایف و یادداشت‌ها', action: `workspace_${method.toLowerCase()}`, actionLabel: method === 'DELETE' ? 'حذف پیام / وظیفه / یادداشت' : (method === 'PUT' ? 'ویرایش پیام / وظیفه' : 'ثبت پیام / وظیفه / اطلاعیه'), actionCategory: method === 'DELETE' ? 'delete' : (method === 'PUT' ? 'update' : 'create'), targetId: parts[2] || body.id || '', details: body.title || '' };
    }
    if (rawPath.startsWith('/api/backups') || rawPath.startsWith('/api/emergency-restore') || rawPath.startsWith('/api/admin') || rawPath.startsWith('/api/version') || rawPath.startsWith('/api/whatsapp') || rawPath.includes('bot')) {
        return { module: 'system_admin', moduleLabel: 'مدیریت سیستم و پشتیبان', action: `sys_${parts[2] || 'op'}`, actionLabel: 'عملیات مدیریتی سیستم / ربات / پشتیبان', actionCategory: 'update', targetId: '', details: rawPath };
    }

    return {
        module: 'general',
        moduleLabel: 'سایر بخش‌ها',
        action: `${method.toLowerCase()}_${parts[1] || 'resource'}`,
        actionLabel: `عملیات ${method} در ${rawPath}`,
        actionCategory: method === 'DELETE' ? 'delete' : (method === 'PUT' || method === 'PATCH' ? 'update' : 'create'),
        targetId: parts[2] || body.id || '',
        details: ''
    };
};

export const createActivityAuditMiddleware = (dbManager) => {
    return (req, res, next) => {
        const method = String(req.method || 'GET').toUpperCase();
        if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
            return next();
        }

        const rawPath = String(req.originalUrl || req.path || '').split('?')[0];
        if (!rawPath.startsWith('/api/') || SKIP_AUDIT_PATH_PATTERNS.some(rx => rx.test(rawPath))) {
            return next();
        }

        const startedAt = Date.now();
        res.on('finish', () => {
            try {
                const status = Number(res.locals?.dlkamRealStatusCode || res.statusCode || 200);
                // Log successful mutations (2xx) AND unauthorized/forbidden security attempts (403)
                if ((status >= 200 && status < 300) || status === 403) {
                    const db = dbManager.getDb();
                    const actor = resolveActorFromRequest(db, req);
                    // Only log when we have an identifiable actor (or it's a 403 attempt)
                    if (!actor.id && !actor.username && actor.fullName === 'کاربر ناشناس' && status !== 403) {
                        return;
                    }
                    const classified = classifyApiActivity(req, status);
                    recordUserActivity(dbManager, req, {
                        actor,
                        ...classified,
                        method,
                        path: rawPath,
                        statusCode: status,
                        timestamp: startedAt
                    });
                }
            } catch (err) {
                console.error('[Activity Audit Middleware Error]:', err?.message || err);
            }
        });

        next();
    };
};
