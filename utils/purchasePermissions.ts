import { PurchaseRequest, PurchaseRequestStatus, SystemSettings, User, UserRole } from '../types';

/**
 * Single Source of Truth for ALL Purchase Request permissions & workflow approvals.
 *
 * Strictly governed by Settings -> «دسترسی‌ها و نقش‌ها»:
 *   1. System Admin (`UserRole.ADMIN`) always has full access (separate from role restrictions).
 *   2. Tab 1 («تاییدهای خرید: تفکیک تهران و زنجان» — PurchaseWorkflowApproversSettings)
 *      selected user lists per stage/branch.
 *   3. Tab 2 («ماتریس دسترسی نقش‌ها» — RolePermissionsEditor)
 *      role checkboxes (`purchaseRolePermissions` overriding `rolePermissions`,
 *      identical to how RolePermissionsEditor renders each checkbox).
 *
 * For ALL non-admin roles (including CEO), NO cross-role approval bypasses,
 * NO stale ManageUsers user-object overrides, and NO cross-bleeding between
 * unrelated stage checkboxes.
 */

export const ALL_PURCHASE_PERM_KEYS = [
    // Tehran Branch
    'canApproveCEO',
    'canManageProformas',
    'canApproveCommercialManager',
    'canSelectProforma',
    'canCommercialFinalize',
    'scopeTehranOnly',
    // Zanjan / Factory Branch
    'canApproveFactoryDecision',
    'canManageZanjanPurchasing',
    'canApproveFactory',
    'canExecuteBuyerZanjan',
    'canApproveFactoryFinal',
    'scopeZanjanOnly',
    // Common & General
    'canView',
    'canCreate',
    'canApproveShiftLeader',
    'canApproveTechnical',
    'canApproveWarehouseKeeper',
    'canRegisterEntry',
    'canCheckQC',
    'canWarehouseFinalize',
    'canManageParts',
    'canViewPricingAndInvoices',
] as const;

export type PurchasePermissionKey = (typeof ALL_PURCHASE_PERM_KEYS)[number];

/**
 * Workflow approval & stage-action permission keys.
 * Strictly evaluated per user/role from Settings for all non-admin users (including CEO).
 * System Admin (`UserRole.ADMIN`) retains full access.
 */
export const PURCHASE_STAGE_APPROVAL_PERM_KEYS = new Set<string>([
    'canApproveShiftLeader',
    'canApproveTechnical',
    'canApproveWarehouseKeeper',
    'canApproveFactoryDecision',
    'canApproveCEO',
    'canManageProformas',
    'canApproveCommercialManager',
    'canSelectProforma',
    'canCommercialFinalize',
    'canManageZanjanPurchasing',
    'canApproveFactory',
    'canExecuteBuyerZanjan',
    'canApproveFactoryFinal',
    'canRegisterEntry',
    'canCheckQC',
    'canWarehouseFinalize',
]);

export const ALL_PURCHASE_APPROVER_SETTINGS_KEYS: (keyof SystemSettings)[] = [
    'purchaseLineSupervisorApproverUserIds',
    'purchaseTechnicalApproverUserIds',
    'purchaseWarehouseApproverUserIds',
    'purchaseTehranAllowedUserIds',
    'purchaseTehranCeoApproverUserIds',
    'purchaseTehranCommercialApproverUserIds',
    'purchaseTehranProformaUserIds',
    'purchaseTehranSelectionUserIds',
    'purchaseTehranFinalUserIds',
    'purchaseZanjanAllowedUserIds',
    'purchaseZanjanDecisionApproverUserIds',
    'purchaseZanjanPurchasingUserIds',
    'purchaseZanjanManagerApproverUserIds',
    'purchaseZanjanBuyerUserIds',
    'purchaseZanjanFinalApproverUserIds',
];

export const isAdminPurchaseUser = (user?: User | null): boolean => {
    if (!user) return false;
    const primary = String(user.role || '').trim().toLowerCase();
    if (primary === UserRole.ADMIN || primary === 'admin') return true;
    if (Array.isArray(user.roles)) {
        return user.roles.some((r) => {
            const norm = String(r || '').trim().toLowerCase();
            return norm === UserRole.ADMIN || norm === 'admin';
        });
    }
    return false;
};

const isUserInSettingsList = (user: User, list?: string[] | null): boolean => {
    if (!Array.isArray(list) || list.length === 0) return false;
    const uId = String(user.id || (user as any)._id || '').trim().toLowerCase();
    const uName = String(user.username || '').trim().toLowerCase();
    return list.some((entry) => {
        const candidate = String(entry || '').trim().toLowerCase();
        if (!candidate) return false;
        return (uId && candidate === uId) || (uName && candidate === uName);
    });
};

const collectNormalizedUserRoles = (user: User, settings?: SystemSettings | null): string[] => {
    const rolesList: string[] = [];
    const addRole = (val?: string | null) => {
        if (!val) return;
        const trimmed = String(val).trim();
        if (!trimmed) return;
        if (!rolesList.includes(trimmed)) rolesList.push(trimmed);
        const lower = trimmed.toLowerCase();
        if (!rolesList.includes(lower)) rolesList.push(lower);
    };

    addRole(user.role);
    if (Array.isArray(user.roles)) {
        user.roles.forEach((r) => addRole(r));
    }

    if (Array.isArray(settings?.customRoles)) {
        settings!.customRoles.forEach((cr) => {
            if (!cr?.id) return;
            const crIdLower = String(cr.id).trim().toLowerCase();
            const crLabelLower = String(cr.label || '').trim().toLowerCase();
            const crNameLower = String((cr as any).name || '').trim().toLowerCase();
            const matches = rolesList.some((r) => {
                const rl = r.toLowerCase();
                return rl === crIdLower || (crLabelLower && rl === crLabelLower) || (crNameLower && rl === crNameLower);
            });
            if (matches) {
                addRole(cr.id);
                addRole(cr.label);
                addRole((cr as any).name);
            }
        });
    }

    return rolesList;
};

const findRoleRecord = (
    store: Record<string, any> | undefined,
    roleKey: string
): Record<string, any> | undefined => {
    if (!store) return undefined;
    if (store[roleKey] && typeof store[roleKey] === 'object') return store[roleKey];
    const target = roleKey.toLowerCase();
    for (const [k, v] of Object.entries(store)) {
        if (k.toLowerCase() === target && v && typeof v === 'object') {
            return v;
        }
    }
    return undefined;
};

export const normalizePurchaseStatus = (status: any): PurchaseRequestStatus | string => {
    if (!status) return '';
    const s = String(status).trim();
    if (
        s === PurchaseRequestStatus.PENDING_SHIFT_LEADER ||
        s === 'در انتظار تایید سرپرست خط' ||
        s === 'در انتظار تایید سرشیفت' ||
        s === 'در انتظار تایید سرپرست' ||
        s === 'PENDING_SHIFT_LEADER'
    ) {
        return PurchaseRequestStatus.PENDING_SHIFT_LEADER;
    }
    if (
        s === PurchaseRequestStatus.PENDING_TECHNICAL ||
        s === PurchaseRequestStatus.PENDING_REPAIR_INSPECTION ||
        s === 'در انتظار تایید فنی واحد نت' ||
        s === 'در انتظار بررسی واحد نت/تعمیرات' ||
        s === 'در انتظار تایید فنی نت' ||
        s === 'PENDING_TECHNICAL' ||
        s === 'PENDING_REPAIR_INSPECTION'
    ) {
        return PurchaseRequestStatus.PENDING_TECHNICAL;
    }
    if (
        s === PurchaseRequestStatus.PENDING_WAREHOUSE_KEEPER ||
        s === PurchaseRequestStatus.PENDING_WAREHOUSE_CHECK ||
        s === PurchaseRequestStatus.PENDING_FACTORY ||
        s === 'در انتظار بررسی انباردار کارخانه' ||
        s === 'در انتظار بررسی موجودی انباردار کارخانه' ||
        s === 'در انتظار بررسی موجودی انبار (سرشیفت)' ||
        s === 'در انتظار بررسی انباردار' ||
        s === 'در انتظار بررسی موجودی' ||
        s === 'در انتظار مدیر کارخانه' ||
        s === 'PENDING_WAREHOUSE_KEEPER' ||
        s === 'PENDING_WAREHOUSE_CHECK' ||
        s === 'PENDING_FACTORY'
    ) {
        return PurchaseRequestStatus.PENDING_WAREHOUSE_KEEPER;
    }
    if (
        s === PurchaseRequestStatus.PENDING_COMMERCIAL_DECISION ||
        s === PurchaseRequestStatus.PENDING_FACTORY_DECISION ||
        s === 'در انتظار تعیین مسیر خرید (مدیر کارخانه)' ||
        s === 'در انتظار تصمیم مدیر کارخانه (تعیین مسیر خرید)' ||
        s === 'PENDING_COMMERCIAL_DECISION' ||
        s === 'PENDING_FACTORY_DECISION'
    ) {
        return PurchaseRequestStatus.PENDING_COMMERCIAL_DECISION;
    }
    return s;
};

export const isInitialPhasePurchaseStatus = (status: any): boolean => {
    const norm = normalizePurchaseStatus(status);
    return (
        norm === PurchaseRequestStatus.PENDING_SHIFT_LEADER ||
        norm === PurchaseRequestStatus.PENDING_TECHNICAL ||
        norm === PurchaseRequestStatus.PENDING_WAREHOUSE_KEEPER ||
        norm === PurchaseRequestStatus.PENDING_COMMERCIAL_DECISION
    );
};

export const isTehranBranchPurchaseStatus = (status: any): boolean => {
    const norm = normalizePurchaseStatus(status);
    return (
        norm === PurchaseRequestStatus.PENDING_CEO_INITIAL ||
        norm === PurchaseRequestStatus.PENDING_TEHRAN_PURCHASING ||
        norm === PurchaseRequestStatus.PENDING_TEHRAN_PROFORMA ||
        norm === PurchaseRequestStatus.PENDING_COMMERCIAL_MANAGER ||
        norm === PurchaseRequestStatus.PENDING_CEO_SELECTION
    );
};

export const isZanjanBranchPurchaseStatus = (status: any): boolean => {
    const norm = normalizePurchaseStatus(status);
    return (
        norm === PurchaseRequestStatus.PENDING_ZANJAN_PURCHASING ||
        norm === PurchaseRequestStatus.PENDING_FACTORY_PURCHASING ||
        norm === PurchaseRequestStatus.PENDING_FACTORY_PROFORMA ||
        norm === PurchaseRequestStatus.PENDING_FACTORY_MANAGER_APPROVAL ||
        norm === PurchaseRequestStatus.PENDING_FACTORY_MANAGER_SELECTION ||
        norm === PurchaseRequestStatus.PENDING_BUYER_EXECUTION
    );
};

export const isCommonArrivalPurchaseStatus = (status: any): boolean => {
    const norm = normalizePurchaseStatus(status);
    return (
        norm === PurchaseRequestStatus.PENDING_TECHNICAL_APPROVAL ||
        norm === PurchaseRequestStatus.PENDING_FACTORY_ENTRY_APPROVAL ||
        norm === PurchaseRequestStatus.PENDING_SECURITY_ENTRY ||
        norm === PurchaseRequestStatus.PENDING_QC ||
        norm === PurchaseRequestStatus.PENDING_FACTORY_FINAL_APPROVE ||
        norm === PurchaseRequestStatus.PENDING_WAREHOUSE_RECEIPT ||
        norm === PurchaseRequestStatus.PENDING_FACTORY_FINAL_SIGN
    );
};

export const isTehranRequest = (request?: PurchaseRequest | null): boolean => {
    if (!request) return false;
    if (isInitialPhasePurchaseStatus(request.status)) return false;
    return request.location === 'Tehran' || isTehranBranchPurchaseStatus(request.status);
};

export const isZanjanRequest = (request?: PurchaseRequest | null): boolean => {
    if (!request) return false;
    if (isInitialPhasePurchaseStatus(request.status)) return false;
    return (
        request.location === 'Factory' ||
        request.location === 'Zanjan' ||
        isZanjanBranchPurchaseStatus(request.status)
    );
};

/**
 * Evaluates a single Purchase permission key strictly from Settings:
 *   1. Admin -> true (except scope restrictions: scopeTehranOnly / scopeZanjanOnly -> false for Admin)
 *   2. Tab 1 selected user lists (PurchaseWorkflowApproversSettings)
 *   3. Tab 2 Role Permissions matrix (RolePermissionsEditor: purchaseRolePermissions overrides rolePermissions)
 */
export const checkPurchasePermission = (
    user: User | null | undefined,
    permKey: string,
    settings?: SystemSettings | null,
    _request?: PurchaseRequest | null
): boolean => {
    if (!user) return false;

    const isScopeRestriction = permKey === 'scopeTehranOnly' || permKey === 'scopeZanjanOnly';
    if (isAdminPurchaseUser(user)) {
        return !isScopeRestriction;
    }

    // 1. Settings Tab 1: «تاییدهای خرید: تفکیک تهران و زنجان» (per-stage selected users)
    const approverListByPerm: Record<string, string[] | undefined> = {
        canApproveShiftLeader: settings?.purchaseLineSupervisorApproverUserIds,
        canApproveTechnical: settings?.purchaseTechnicalApproverUserIds,
        canApproveWarehouseKeeper: settings?.purchaseWarehouseApproverUserIds,
        canApproveCEO: settings?.purchaseTehranCeoApproverUserIds,
        canApproveCommercialManager: settings?.purchaseTehranCommercialApproverUserIds,
        canManageProformas: settings?.purchaseTehranProformaUserIds,
        canSelectProforma: settings?.purchaseTehranSelectionUserIds,
        canCommercialFinalize: settings?.purchaseTehranFinalUserIds,
        canApproveFactoryDecision: settings?.purchaseZanjanDecisionApproverUserIds,
        canManageZanjanPurchasing: settings?.purchaseZanjanPurchasingUserIds,
        canApproveFactory: settings?.purchaseZanjanManagerApproverUserIds,
        canExecuteBuyerZanjan: settings?.purchaseZanjanBuyerUserIds,
        canApproveFactoryFinal: settings?.purchaseZanjanFinalApproverUserIds,
    };

    if (approverListByPerm[permKey] && isUserInSettingsList(user, approverListByPerm[permKey])) {
        return true;
    }

    if (permKey === 'canView') {
        if (
            isUserInSettingsList(user, settings?.purchaseTehranAllowedUserIds) ||
            isUserInSettingsList(user, settings?.purchaseZanjanAllowedUserIds) ||
            ALL_PURCHASE_APPROVER_SETTINGS_KEYS.some((k) =>
                isUserInSettingsList(user, settings?.[k] as string[] | undefined)
            )
        ) {
            return true;
        }
    }

    // 2. Settings Tab 2: «ماتریس دسترسی نقش‌ها (Role Permissions)»
    // Matches RolePermissionsEditor.tsx exact merge order: purchaseRolePermissions overrides rolePermissions.
    const rolesList = collectNormalizedUserRoles(user, settings);
    for (const r of rolesList) {
        const gPerms = findRoleRecord(settings?.rolePermissions as any, r);
        const pPerms = findRoleRecord(settings?.purchaseRolePermissions as any, r);
        const merged = { ...(gPerms || {}), ...(pPerms || {}) };
        if (merged[permKey] === true) {
            return true;
        }
    }

    return false;
};

/**
 * Strictly checks a single workflow stage approval/action permission from Settings.
 * System Admin (`UserRole.ADMIN`) retains full access; all other roles (including CEO)
 * are strictly limited to their own Settings-assigned stage(s).
 */
export const checkPurchaseStageApprovalPermission = (
    user: User | null | undefined,
    permKey: PurchasePermissionKey | string,
    settings?: SystemSettings | null,
    _request?: PurchaseRequest | null
): boolean => {
    if (!user || !permKey) return false;
    if (isAdminPurchaseUser(user)) return true;

    const approverListByPerm: Record<string, string[] | undefined> = {
        canApproveShiftLeader: settings?.purchaseLineSupervisorApproverUserIds,
        canApproveTechnical: settings?.purchaseTechnicalApproverUserIds,
        canApproveWarehouseKeeper: settings?.purchaseWarehouseApproverUserIds,
        canApproveCEO: settings?.purchaseTehranCeoApproverUserIds,
        canApproveCommercialManager: settings?.purchaseTehranCommercialApproverUserIds,
        canManageProformas: settings?.purchaseTehranProformaUserIds,
        canSelectProforma: settings?.purchaseTehranSelectionUserIds,
        canCommercialFinalize: settings?.purchaseTehranFinalUserIds,
        canApproveFactoryDecision: settings?.purchaseZanjanDecisionApproverUserIds,
        canManageZanjanPurchasing: settings?.purchaseZanjanPurchasingUserIds,
        canApproveFactory: settings?.purchaseZanjanManagerApproverUserIds,
        canExecuteBuyerZanjan: settings?.purchaseZanjanBuyerUserIds,
        canApproveFactoryFinal: settings?.purchaseZanjanFinalApproverUserIds,
    };

    if (approverListByPerm[permKey] && isUserInSettingsList(user, approverListByPerm[permKey])) {
        return true;
    }

    const rolesList = collectNormalizedUserRoles(user, settings);
    for (const r of rolesList) {
        const gPerms = findRoleRecord(settings?.rolePermissions as any, r);
        const pPerms = findRoleRecord(settings?.purchaseRolePermissions as any, r);
        const merged = { ...(gPerms || {}), ...(pPerms || {}) };
        if (merged[permKey] === true) {
            return true;
        }
    }

    return false;
};

/**
 * True if the user should see the Purchase module in Sidebar / Dashboard
 * strictly according to Settings (Admin, any checked purchase role tick, or any Tab 1 user list).
 */
export const canUserAccessPurchaseModule = (
    user: User | null | undefined,
    settings?: SystemSettings | null
): boolean => {
    if (!user) return false;
    if (isAdminPurchaseUser(user)) return true;

    for (const key of ALL_PURCHASE_PERM_KEYS) {
        if (key === 'scopeTehranOnly' || key === 'scopeZanjanOnly') continue;
        if (checkPurchasePermission(user, key, settings)) {
            return true;
        }
    }
    return false;
};

export const canUserAccessTehranBranch = (
    user: User | null | undefined,
    settings?: SystemSettings | null
): boolean => {
    if (!user) return false;
    if (isAdminPurchaseUser(user)) return true;

    if (checkPurchasePermission(user, 'scopeZanjanOnly', settings)) return false;
    if (checkPurchasePermission(user, 'scopeTehranOnly', settings)) return true;

    if (isUserInSettingsList(user, settings?.purchaseTehranAllowedUserIds)) return true;

    return (
        checkPurchasePermission(user, 'canApproveCEO', settings) ||
        checkPurchasePermission(user, 'canApproveCommercialManager', settings) ||
        checkPurchasePermission(user, 'canManageProformas', settings) ||
        checkPurchasePermission(user, 'canSelectProforma', settings) ||
        checkPurchasePermission(user, 'canCommercialFinalize', settings) ||
        checkPurchasePermission(user, 'canViewPricingAndInvoices', settings)
    );
};

export const canUserAccessZanjanBranch = (
    user: User | null | undefined,
    settings?: SystemSettings | null
): boolean => {
    if (!user) return false;
    if (isAdminPurchaseUser(user)) return true;

    if (checkPurchasePermission(user, 'scopeTehranOnly', settings)) return false;
    if (checkPurchasePermission(user, 'scopeZanjanOnly', settings)) return true;

    if (isUserInSettingsList(user, settings?.purchaseZanjanAllowedUserIds)) return true;

    return (
        checkPurchasePermission(user, 'canApproveFactoryDecision', settings) ||
        checkPurchasePermission(user, 'canManageZanjanPurchasing', settings) ||
        checkPurchasePermission(user, 'canApproveFactory', settings) ||
        checkPurchasePermission(user, 'canExecuteBuyerZanjan', settings) ||
        checkPurchasePermission(user, 'canApproveFactoryFinal', settings) ||
        checkPurchasePermission(user, 'canApproveWarehouseKeeper', settings) ||
        checkPurchasePermission(user, 'canWarehouseFinalize', settings) ||
        checkPurchasePermission(user, 'canApproveTechnical', settings) ||
        checkPurchasePermission(user, 'canApproveShiftLeader', settings) ||
        checkPurchasePermission(user, 'canCheckQC', settings) ||
        checkPurchasePermission(user, 'canRegisterEntry', settings) ||
        checkPurchasePermission(user, 'canManageParts', settings) ||
        checkPurchasePermission(user, 'canCreate', settings) ||
        checkPurchasePermission(user, 'canView', settings)
    );
};

/**
 * Access Control for Proformas & Financial Quotes strictly according to Settings ticks & user lists.
 */
export const canUserViewProformas = (
    user: User | null | undefined,
    request?: PurchaseRequest | null,
    settings?: SystemSettings | null
): boolean => {
    if (!user) return false;
    if (isAdminPurchaseUser(user)) return true;

    if (checkPurchasePermission(user, 'canViewPricingAndInvoices', settings)) {
        return true;
    }

    const factoryScoped = !request || isZanjanRequest(request);
    const tehranScoped = !request || isTehranRequest(request);

    if (factoryScoped && !checkPurchasePermission(user, 'scopeTehranOnly', settings)) {
        if (
            checkPurchasePermission(user, 'canManageZanjanPurchasing', settings) ||
            checkPurchasePermission(user, 'canApproveFactory', settings) ||
            checkPurchasePermission(user, 'canExecuteBuyerZanjan', settings) ||
            checkPurchasePermission(user, 'canApproveFactoryFinal', settings)
        ) {
            return true;
        }
    }

    if (tehranScoped && !checkPurchasePermission(user, 'scopeZanjanOnly', settings)) {
        if (
            checkPurchasePermission(user, 'canManageProformas', settings) ||
            checkPurchasePermission(user, 'canApproveCommercialManager', settings) ||
            checkPurchasePermission(user, 'canSelectProforma', settings) ||
            checkPurchasePermission(user, 'canApproveCEO', settings) ||
            checkPurchasePermission(user, 'canCommercialFinalize', settings)
        ) {
            return true;
        }
    }

    return false;
};

/**
 * Exact 1-to-1 workflow stage approval check strictly mapped to Settings checkboxes & Tab 1 user lists.
 * Used identically across Dashboard counts, PurchaseDashboard myTasks, PurchaseRequestsTab isMyTurn,
 * RequestDetailsModal action buttons, and ReceiptsTab.
 */
const normalizeFaText = (val?: string | null): string =>
    String(val || '')
        .trim()
        .toLowerCase()
        .replace(/ي/g, 'ی')
        .replace(/ك/g, 'ک')
        .replace(/\u200c/g, ' ')
        .replace(/\s+/g, ' ');

const TECHNICAL_UNIT_KEYWORDS = [
    'واحد فنی',
    'واحد نت',
    'فنی و نت',
    'نت و فنی',
    'فنی',
    'نت',
    'تعمیرات',
    'نگهداری',
    'technical',
    'maintenance',
    'engineering',
];

const isTechnicalLabelOrRole = (value?: string | null): boolean => {
    const norm = normalizeFaText(value);
    if (!norm) return false;
    if (norm === 'net' || norm === 'technical' || norm === 'maintenance' || norm === 'qc_net') {
        return true;
    }
    return TECHNICAL_UNIT_KEYWORDS.some((kw) => {
        const nkw = normalizeFaText(kw);
        if (nkw.length <= 2) {
            return new RegExp(`(?:^|[\\s/\\-_().,])${nkw}(?:$|[\\s/\\-_().,])`, 'i').test(norm);
        }
        return norm.includes(nkw);
    });
};

export const isTechnicalUnitPurchaseRequest = (request?: PurchaseRequest | null): boolean => {
    if (!request) return false;
    if (isTechnicalLabelOrRole(request.requestingUnit)) return true;
    if (isTechnicalLabelOrRole(request.createdByRole)) return true;
    if (Array.isArray(request.createdByRoles) && request.createdByRoles.some((r) => isTechnicalLabelOrRole(r))) {
        return true;
    }
    if (Array.isArray(request.auditLogs) && request.auditLogs.length > 0) {
        if (isTechnicalLabelOrRole(request.auditLogs[0]?.role)) return true;
    }
    return false;
};

export const isPurchaseRequestCreator = (user?: User | null, request?: PurchaseRequest | null): boolean => {
    if (!user || !request) return false;
    const uId = normalizeFaText(user.id || (user as any)._id);
    const uName = normalizeFaText(user.username);
    const uFull = normalizeFaText(user.fullName);

    const reqCreatedId = normalizeFaText(request.createdByUserId || (request as any).createdById);
    const reqCreatedUsername = normalizeFaText(request.createdByUsername);
    const reqCreatedFull = normalizeFaText(request.createdByFullName);

    if (reqCreatedId || reqCreatedUsername) {
        if (uId && reqCreatedId && uId === reqCreatedId) return true;
        if (uName && reqCreatedUsername && uName === reqCreatedUsername) return true;
        if (uFull && reqCreatedFull && uFull === reqCreatedFull) return true;
        return false;
    }

    const reqName = normalizeFaText(request.requester);
    const firstActor = normalizeFaText(request.auditLogs?.[0]?.performedBy);
    if (uFull && ((reqName && uFull === reqName) || (firstActor && uFull === firstActor))) return true;
    if (uName && ((reqName && uName === reqName) || (firstActor && uName === firstActor))) return true;
    return false;
};

export const isTechnicalSelfApprovalBlocked = (
    user?: User | null,
    request?: PurchaseRequest | null,
    settings?: SystemSettings | null
): boolean => {
    if (!user || !request) return false;
    if (!isTechnicalUnitPurchaseRequest(request)) return false;
    if (!isPurchaseRequestCreator(user, request)) return false;

    const norm = normalizePurchaseStatus(request.status);
    const isTechnicalStage =
        norm === PurchaseRequestStatus.PENDING_TECHNICAL ||
        norm === PurchaseRequestStatus.PENDING_TECHNICAL_APPROVAL;
    if (
        isTechnicalStage &&
        (isAdminPurchaseUser(user) || checkPurchaseStageApprovalPermission(user, 'canApproveTechnical', settings, request))
    ) {
        return false;
    }

    return true;
};

export const canUserApprovePurchaseStatus = (
    user: User | null | undefined,
    status: PurchaseRequestStatus | string | undefined,
    settings?: SystemSettings | null,
    request?: PurchaseRequest | null
): boolean => {
    if (!user || !status) return false;
    if (
        status === PurchaseRequestStatus.COMPLETED ||
        status === PurchaseRequestStatus.REJECTED ||
        status === PurchaseRequestStatus.DELIVERED_FROM_WAREHOUSE
    ) {
        return false;
    }
    if (request && isTechnicalSelfApprovalBlocked(user, request, settings)) return false;
    if (isAdminPurchaseUser(user)) return true;

    const norm = normalizePurchaseStatus(status);
    const has = (perm: PurchasePermissionKey) => checkPurchaseStageApprovalPermission(user, perm, settings, request);

    // Enforce branch scope lock strictly on branch-specific stages (never blocks initial or common arrival stages)
    if (isTehranBranchPurchaseStatus(norm) && has('scopeZanjanOnly')) return false;
    if (isZanjanBranchPurchaseStatus(norm) && has('scopeTehranOnly')) return false;

    switch (norm) {
        // --- Initial Factory Stages (0) ---
        case PurchaseRequestStatus.PENDING_SHIFT_LEADER:
            return has('canApproveShiftLeader');
        case PurchaseRequestStatus.PENDING_TECHNICAL:
            return has('canApproveTechnical');
        case PurchaseRequestStatus.PENDING_WAREHOUSE_KEEPER:
            return has('canApproveWarehouseKeeper');
        case PurchaseRequestStatus.PENDING_COMMERCIAL_DECISION:
            return has('canApproveFactoryDecision');

        // --- Tehran Commercial Branch Stages (1) ---
        case PurchaseRequestStatus.PENDING_CEO_INITIAL:
            return has('canApproveCEO');
        case PurchaseRequestStatus.PENDING_TEHRAN_PURCHASING:
        case PurchaseRequestStatus.PENDING_TEHRAN_PROFORMA:
            return has('canManageProformas');
        case PurchaseRequestStatus.PENDING_COMMERCIAL_MANAGER:
            return has('canApproveCommercialManager');
        case PurchaseRequestStatus.PENDING_CEO_SELECTION:
            return has('canSelectProforma');

        // --- Zanjan Factory Branch Stages (2) ---
        case PurchaseRequestStatus.PENDING_ZANJAN_PURCHASING:
        case PurchaseRequestStatus.PENDING_FACTORY_PURCHASING:
        case PurchaseRequestStatus.PENDING_FACTORY_PROFORMA:
            return has('canManageZanjanPurchasing');
        case PurchaseRequestStatus.PENDING_FACTORY_MANAGER_APPROVAL:
        case PurchaseRequestStatus.PENDING_FACTORY_MANAGER_SELECTION:
            return has('canApproveFactory');
        case PurchaseRequestStatus.PENDING_BUYER_EXECUTION:
            return has('canExecuteBuyerZanjan');

        // --- Common Arrival & Finalization Stages ---
        case PurchaseRequestStatus.PENDING_TECHNICAL_APPROVAL:
            return has('canApproveTechnical');
        case PurchaseRequestStatus.PENDING_FACTORY_ENTRY_APPROVAL:
            return has('canApproveFactory');
        case PurchaseRequestStatus.PENDING_SECURITY_ENTRY:
            return has('canRegisterEntry');
        case PurchaseRequestStatus.PENDING_QC:
            return has('canCheckQC');
        case PurchaseRequestStatus.PENDING_FACTORY_FINAL_APPROVE:
            return has('canApproveFactoryFinal');
        case PurchaseRequestStatus.PENDING_WAREHOUSE_RECEIPT:
            return has('canWarehouseFinalize');
        case PurchaseRequestStatus.PENDING_FACTORY_FINAL_SIGN:
            if (request && isTehranRequest(request)) {
                return has('canApproveFactoryFinal') || has('canCommercialFinalize');
            }
            return has('canApproveFactoryFinal');

        default:
            return false;
    }
};

export const getPurchaseStageRoleLabel = (
    status: PurchaseRequestStatus | string | undefined,
    request?: PurchaseRequest | null
): string => {
    const norm = normalizePurchaseStatus(status);
    switch (norm) {
        case PurchaseRequestStatus.PENDING_SHIFT_LEADER:
            return 'سرپرست خط';
        case PurchaseRequestStatus.PENDING_TECHNICAL:
        case PurchaseRequestStatus.PENDING_TECHNICAL_APPROVAL:
            return 'واحد فنی و نت';
        case PurchaseRequestStatus.PENDING_WAREHOUSE_KEEPER:
            return 'انباردار کارخانه';
        case PurchaseRequestStatus.PENDING_COMMERCIAL_DECISION:
            return 'مدیر کارخانه (تعیین مسیر خرید)';
        case PurchaseRequestStatus.PENDING_CEO_INITIAL:
        case PurchaseRequestStatus.PENDING_CEO_SELECTION:
            return 'مدیرعامل';
        case PurchaseRequestStatus.PENDING_TEHRAN_PURCHASING:
        case PurchaseRequestStatus.PENDING_TEHRAN_PROFORMA:
            return 'تدارکات بازرگانی تهران';
        case PurchaseRequestStatus.PENDING_COMMERCIAL_MANAGER:
            return 'مدیر بازرگانی تهران';
        case PurchaseRequestStatus.PENDING_ZANJAN_PURCHASING:
        case PurchaseRequestStatus.PENDING_FACTORY_PURCHASING:
        case PurchaseRequestStatus.PENDING_FACTORY_PROFORMA:
            return 'تدارکات کارخانه زنجان';
        case PurchaseRequestStatus.PENDING_FACTORY_MANAGER_APPROVAL:
        case PurchaseRequestStatus.PENDING_FACTORY_MANAGER_SELECTION:
        case PurchaseRequestStatus.PENDING_FACTORY_ENTRY_APPROVAL:
        case PurchaseRequestStatus.PENDING_FACTORY_FINAL_APPROVE:
            return 'مدیر کارخانه زنجان';
        case PurchaseRequestStatus.PENDING_BUYER_EXECUTION:
            return 'کارپرداز زنجان';
        case PurchaseRequestStatus.PENDING_SECURITY_ENTRY:
            return 'انتظامات';
        case PurchaseRequestStatus.PENDING_QC:
            return 'کنترل کیفیت (QC)';
        case PurchaseRequestStatus.PENDING_WAREHOUSE_RECEIPT:
            return 'انباردار کارخانه (صدور رسید)';
        case PurchaseRequestStatus.PENDING_FACTORY_FINAL_SIGN:
            return isTehranRequest(request) ? 'مدیر کارخانه / مدیر بازرگانی تهران' : 'مدیر کارخانه';
        default:
            return 'مسئول مرحله';
    }
};

export const getUserPurchaseCartableLabels = (
    user: User | null | undefined,
    settings?: SystemSettings | null
): string[] => {
    if (!user) return [];
    const has = (perm: PurchasePermissionKey) => checkPurchaseStageApprovalPermission(user, perm, settings);
    const labels: string[] = [];
    if (has('canApproveShiftLeader')) labels.push('سرپرست خط');
    if (has('canApproveTechnical')) labels.push('واحد فنی و نت');
    if (has('canApproveWarehouseKeeper')) labels.push('انباردار کارخانه');
    if (has('canApproveFactoryDecision')) labels.push('مدیر کارخانه (تعیین مسیر)');
    if (has('canApproveCEO') || has('canSelectProforma')) labels.push('مدیرعامل');
    if (has('canManageProformas')) labels.push('تدارکات بازرگانی تهران');
    if (has('canApproveCommercialManager')) labels.push('مدیر بازرگانی تهران');
    if (has('canCommercialFinalize')) labels.push('بایگانی بازرگانی تهران');
    if (has('canManageZanjanPurchasing')) labels.push('تدارکات زنجان');
    if (has('canApproveFactory')) labels.push('مدیر کارخانه زنجان');
    if (has('canExecuteBuyerZanjan')) labels.push('کارپرداز زنجان');
    if (has('canRegisterEntry')) labels.push('انتظامات');
    if (has('canCheckQC')) labels.push('کنترل کیفیت (QC)');
    if (has('canWarehouseFinalize')) labels.push('صدور رسید انبار');
    if (has('canApproveFactoryFinal')) labels.push('تایید و امضای نهایی کارخانه');
    return labels;
};

export const canUserEditPurchaseProformas = (
    user: User | null | undefined,
    request: PurchaseRequest | null | undefined,
    settings?: SystemSettings | null
): boolean => {
    if (!user || !request) return false;
    const norm = normalizePurchaseStatus(request.status);
    const isProformaStage =
        norm === PurchaseRequestStatus.PENDING_TEHRAN_PROFORMA ||
        norm === PurchaseRequestStatus.PENDING_TEHRAN_PURCHASING ||
        norm === PurchaseRequestStatus.PENDING_FACTORY_PROFORMA ||
        norm === PurchaseRequestStatus.PENDING_ZANJAN_PURCHASING ||
        norm === PurchaseRequestStatus.PENDING_FACTORY_PURCHASING;
    if (!isProformaStage) return false;
    return canUserApprovePurchaseStatus(user, request.status, settings, request);
};

export const canUserChoosePurchaseProforma = (
    user: User | null | undefined,
    request: PurchaseRequest | null | undefined,
    settings?: SystemSettings | null
): boolean => {
    if (!user || !request) return false;
    const norm = normalizePurchaseStatus(request.status);
    const isSelectionStage =
        norm === PurchaseRequestStatus.PENDING_COMMERCIAL_MANAGER ||
        norm === PurchaseRequestStatus.PENDING_CEO_SELECTION ||
        norm === PurchaseRequestStatus.PENDING_FACTORY_MANAGER_APPROVAL ||
        norm === PurchaseRequestStatus.PENDING_FACTORY_MANAGER_SELECTION;
    if (!isSelectionStage) return false;
    return canUserApprovePurchaseStatus(user, request.status, settings, request);
};
