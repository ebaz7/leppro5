/**
 * Server-side strict Purchase Request approval & workflow transition guard.
 *
 * Mirrors `/utils/purchasePermissions.ts` identically:
 * - System Admin (`admin`) retains full access (separate from role-cartable restrictions).
 * - ALL non-admin roles (including `ceo`) are strictly limited to their own stage(s):
 *   each stage can ONLY be approved / transitioned / returned / rejected by a user
 *   whose Settings Tab 1 user list OR Settings Tab 2 role matrix grants that exact stage.
 * - Non-status updates (comments, attachments, Sayan stock enrichment, AI inquiry metadata,
 *   line-item edits keeping the same status) are never blocked.
 */

export const PURCHASE_STATUS = {
  PENDING_SHIFT_LEADER: 'در انتظار تایید سرپرست خط',
  PENDING_TECHNICAL: 'در انتظار تایید فنی واحد نت',
  PENDING_REPAIR_INSPECTION: 'در انتظار بررسی واحد نت/تعمیرات',
  PENDING_WAREHOUSE_KEEPER: 'در انتظار بررسی انباردار کارخانه',
  PENDING_WAREHOUSE_CHECK: 'در انتظار بررسی موجودی انبار (سرشیفت)',
  PENDING_FACTORY: 'در انتظار مدیر کارخانه',
  PENDING_FACTORY_DECISION: 'در انتظار تصمیم مدیر کارخانه (تعیین مسیر خرید)',
  PENDING_COMMERCIAL_DECISION: 'در انتظار تعیین مسیر خرید (مدیر کارخانه)',

  // Tehran Branch
  PENDING_TEHRAN_PURCHASING: 'در انتظار مسئول خرید تهران',
  PENDING_CEO_INITIAL: 'در انتظار تایید اولیه مدیرعامل (تهران)',
  PENDING_TEHRAN_PROFORMA: 'در انتظار ثبت پیش‌فاکتور (بازرگانی تهران)',
  PENDING_COMMERCIAL_MANAGER: 'در انتظار بررسی و انتخاب مدیر بازرگانی',
  PENDING_CEO_SELECTION: 'در انتظار انتخاب پیش‌فاکتور (مدیرعامل)',

  // Factory / Zanjan Branch
  PENDING_ZANJAN_PURCHASING: 'در انتظار مسئول خرید و نت (زنجان)',
  PENDING_FACTORY_PURCHASING: 'در انتظار مسئول خرید و نت (زنجان)',
  PENDING_FACTORY_PROFORMA: 'در انتظار ثبت پیش‌فاکتور (زنجان/کارخانه)',
  PENDING_FACTORY_MANAGER_SELECTION: 'در انتظار انتخاب پیش‌فاکتور (مدیر کارخانه)',
  PENDING_FACTORY_MANAGER_APPROVAL: 'در انتظار تایید سفارش (مدیر کارخانه)',
  PENDING_BUYER_EXECUTION: 'در انتظار انجام خرید توسط کارپرداز',

  // Common Arrival & Finalization
  PENDING_TECHNICAL_APPROVAL: 'در انتظار تایید فنی و کنترل کیفیت',
  PENDING_FACTORY_ENTRY_APPROVAL: 'در انتظار تایید ورود کالا (مدیر کارخانه)',
  PENDING_SECURITY_ENTRY: 'در انتظار ورود کالا (انتظامات)',
  PENDING_QC: 'در انتظار کنترل کیفی',
  PENDING_FACTORY_FINAL_APPROVE: 'در انتظار تایید نهایی مدیر کارخانه',
  PENDING_WAREHOUSE_RECEIPT: 'در انتظار شمارش و صدور رسید انبار',
  PENDING_FACTORY_FINAL_SIGN: 'در انتظار امضا و بایگانی نهایی (مدیر کارخانه)',

  // Terminal
  DELIVERED_FROM_WAREHOUSE: 'تحویل شده از انبار (تکمیل بدون خرید)',
  RETURNED_FOR_CORRECTION: 'عودت داده شده جهت اصلاح',
  COMPLETED: 'تکمیل و بایگانی شده',
  REJECTED: 'رد شده / متوقف شده',
};

const APPROVER_LIST_BY_PERM = {
  canApproveShiftLeader: 'purchaseLineSupervisorApproverUserIds',
  canApproveTechnical: 'purchaseTechnicalApproverUserIds',
  canApproveWarehouseKeeper: 'purchaseWarehouseApproverUserIds',
  canApproveCEO: 'purchaseTehranCeoApproverUserIds',
  canApproveCommercialManager: 'purchaseTehranCommercialApproverUserIds',
  canManageProformas: 'purchaseTehranProformaUserIds',
  canSelectProforma: 'purchaseTehranSelectionUserIds',
  canCommercialFinalize: 'purchaseTehranFinalUserIds',
  canApproveFactoryDecision: 'purchaseZanjanDecisionApproverUserIds',
  canManageZanjanPurchasing: 'purchaseZanjanPurchasingUserIds',
  canApproveFactory: 'purchaseZanjanManagerApproverUserIds',
  canExecuteBuyerZanjan: 'purchaseZanjanBuyerUserIds',
  canApproveFactoryFinal: 'purchaseZanjanFinalApproverUserIds',
};

export function isAdminPurchaseUser(user) {
  if (!user) return false;
  const primary = String(user.role || '').trim().toLowerCase();
  if (primary === 'admin') return true;
  if (Array.isArray(user.roles)) {
    return user.roles.some((r) => String(r || '').trim().toLowerCase() === 'admin');
  }
  return false;
}

const isUserInSettingsList = (user, list) => {
  if (!user || !Array.isArray(list) || list.length === 0) return false;
  const uId = String(user.id || user._id || '').trim().toLowerCase();
  const uName = String(user.username || '').trim().toLowerCase();
  return list.some((entry) => {
    const candidate = String(entry || '').trim().toLowerCase();
    if (!candidate) return false;
    return (uId && candidate === uId) || (uName && candidate === uName);
  });
};

const collectNormalizedUserRoles = (user, settings) => {
  const rolesList = [];
  const addRole = (val) => {
    if (!val) return;
    const trimmed = String(val).trim();
    if (!trimmed) return;
    if (!rolesList.includes(trimmed)) rolesList.push(trimmed);
    const lower = trimmed.toLowerCase();
    if (!rolesList.includes(lower)) rolesList.push(lower);
  };

  addRole(user?.role);
  if (Array.isArray(user?.roles)) {
    user.roles.forEach((r) => addRole(r));
  }

  if (Array.isArray(settings?.customRoles)) {
    settings.customRoles.forEach((cr) => {
      if (!cr?.id) return;
      const crIdLower = String(cr.id).trim().toLowerCase();
      const crLabelLower = String(cr.label || '').trim().toLowerCase();
      const crNameLower = String(cr.name || '').trim().toLowerCase();
      const matches = rolesList.some((r) => {
        const rl = r.toLowerCase();
        return rl === crIdLower || (crLabelLower && rl === crLabelLower) || (crNameLower && rl === crNameLower);
      });
      if (matches) {
        addRole(cr.id);
        addRole(cr.label);
        addRole(cr.name);
      }
    });
  }

  return rolesList;
};

const findRoleRecord = (store, roleKey) => {
  if (!store || typeof store !== 'object') return undefined;
  if (store[roleKey] && typeof store[roleKey] === 'object') return store[roleKey];
  const target = roleKey.toLowerCase();
  for (const [k, v] of Object.entries(store)) {
    if (k.toLowerCase() === target && v && typeof v === 'object') return v;
  }
  return undefined;
};

export function normalizePurchaseStatus(status) {
  if (!status) return '';
  const s = String(status).trim();
  if (
    s === PURCHASE_STATUS.PENDING_SHIFT_LEADER ||
    s === 'در انتظار تایید سرپرست خط' ||
    s === 'در انتظار تایید سرشیفت' ||
    s === 'در انتظار تایید سرپرست' ||
    s === 'PENDING_SHIFT_LEADER'
  ) {
    return PURCHASE_STATUS.PENDING_SHIFT_LEADER;
  }
  if (
    s === PURCHASE_STATUS.PENDING_TECHNICAL ||
    s === PURCHASE_STATUS.PENDING_REPAIR_INSPECTION ||
    s === 'در انتظار تایید فنی واحد نت' ||
    s === 'در انتظار بررسی واحد نت/تعمیرات' ||
    s === 'در انتظار تایید فنی نت' ||
    s === 'PENDING_TECHNICAL' ||
    s === 'PENDING_REPAIR_INSPECTION'
  ) {
    return PURCHASE_STATUS.PENDING_TECHNICAL;
  }
  if (
    s === PURCHASE_STATUS.PENDING_WAREHOUSE_KEEPER ||
    s === PURCHASE_STATUS.PENDING_WAREHOUSE_CHECK ||
    s === PURCHASE_STATUS.PENDING_FACTORY ||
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
    return PURCHASE_STATUS.PENDING_WAREHOUSE_KEEPER;
  }
  if (
    s === PURCHASE_STATUS.PENDING_COMMERCIAL_DECISION ||
    s === PURCHASE_STATUS.PENDING_FACTORY_DECISION ||
    s === 'در انتظار تعیین مسیر خرید (مدیر کارخانه)' ||
    s === 'در انتظار تصمیم مدیر کارخانه (تعیین مسیر خرید)' ||
    s === 'PENDING_COMMERCIAL_DECISION' ||
    s === 'PENDING_FACTORY_DECISION'
  ) {
    return PURCHASE_STATUS.PENDING_COMMERCIAL_DECISION;
  }
  return s;
}

export function isInitialPhasePurchaseStatus(status) {
  const norm = normalizePurchaseStatus(status);
  return (
    norm === PURCHASE_STATUS.PENDING_SHIFT_LEADER ||
    norm === PURCHASE_STATUS.PENDING_TECHNICAL ||
    norm === PURCHASE_STATUS.PENDING_WAREHOUSE_KEEPER ||
    norm === PURCHASE_STATUS.PENDING_COMMERCIAL_DECISION
  );
}

export function isTehranBranchPurchaseStatus(status) {
  const norm = normalizePurchaseStatus(status);
  return (
    norm === PURCHASE_STATUS.PENDING_CEO_INITIAL ||
    norm === PURCHASE_STATUS.PENDING_TEHRAN_PURCHASING ||
    norm === PURCHASE_STATUS.PENDING_TEHRAN_PROFORMA ||
    norm === PURCHASE_STATUS.PENDING_COMMERCIAL_MANAGER ||
    norm === PURCHASE_STATUS.PENDING_CEO_SELECTION
  );
}

export function isZanjanBranchPurchaseStatus(status) {
  const norm = normalizePurchaseStatus(status);
  return (
    norm === PURCHASE_STATUS.PENDING_ZANJAN_PURCHASING ||
    norm === PURCHASE_STATUS.PENDING_FACTORY_PURCHASING ||
    norm === PURCHASE_STATUS.PENDING_FACTORY_PROFORMA ||
    norm === PURCHASE_STATUS.PENDING_FACTORY_MANAGER_APPROVAL ||
    norm === PURCHASE_STATUS.PENDING_FACTORY_MANAGER_SELECTION ||
    norm === PURCHASE_STATUS.PENDING_BUYER_EXECUTION
  );
}

export function isTehranRequest(request) {
  if (!request) return false;
  if (isInitialPhasePurchaseStatus(request.status)) return false;
  return request.location === 'Tehran' || isTehranBranchPurchaseStatus(request.status);
}

export function isTerminalPurchaseStatus(status) {
  const norm = normalizePurchaseStatus(status);
  return (
    norm === PURCHASE_STATUS.COMPLETED ||
    norm === PURCHASE_STATUS.REJECTED ||
    norm === PURCHASE_STATUS.DELIVERED_FROM_WAREHOUSE
  );
}

/**
 * Strictly checks a single workflow approval/stage-action permission from Settings.
 * System Admin (`admin`) retains full access; all non-admin roles (including `ceo`)
 * are strictly limited to their own Settings-configured stage(s).
 */
export function checkPurchaseStageApprovalPermission(user, permKey, settings) {
  if (!user || !permKey) return false;
  if (isAdminPurchaseUser(user)) return true;

  const settingsListKey = APPROVER_LIST_BY_PERM[permKey];
  if (settingsListKey && isUserInSettingsList(user, settings?.[settingsListKey])) {
    return true;
  }

  const rolesList = collectNormalizedUserRoles(user, settings);
  for (const r of rolesList) {
    const gPerms = findRoleRecord(settings?.rolePermissions, r);
    const pPerms = findRoleRecord(settings?.purchaseRolePermissions, r);
    const merged = { ...(gPerms || {}), ...(pPerms || {}) };
    if (merged[permKey] === true) {
      return true;
    }
  }

  return false;
}

export function getPurchaseStageRoleLabel(status, request) {
  const norm = normalizePurchaseStatus(status);
  switch (norm) {
    case PURCHASE_STATUS.PENDING_SHIFT_LEADER:
      return 'سرپرست خط';
    case PURCHASE_STATUS.PENDING_TECHNICAL:
    case PURCHASE_STATUS.PENDING_TECHNICAL_APPROVAL:
      return 'واحد فنی و نت';
    case PURCHASE_STATUS.PENDING_WAREHOUSE_KEEPER:
      return 'انباردار کارخانه';
    case PURCHASE_STATUS.PENDING_COMMERCIAL_DECISION:
      return 'مدیر کارخانه (تعیین مسیر خرید)';
    case PURCHASE_STATUS.PENDING_CEO_INITIAL:
    case PURCHASE_STATUS.PENDING_CEO_SELECTION:
      return 'مدیرعامل';
    case PURCHASE_STATUS.PENDING_TEHRAN_PURCHASING:
    case PURCHASE_STATUS.PENDING_TEHRAN_PROFORMA:
      return 'تدارکات بازرگانی تهران';
    case PURCHASE_STATUS.PENDING_COMMERCIAL_MANAGER:
      return 'مدیر بازرگانی تهران';
    case PURCHASE_STATUS.PENDING_ZANJAN_PURCHASING:
    case PURCHASE_STATUS.PENDING_FACTORY_PURCHASING:
    case PURCHASE_STATUS.PENDING_FACTORY_PROFORMA:
      return 'تدارکات کارخانه زنجان';
    case PURCHASE_STATUS.PENDING_FACTORY_MANAGER_APPROVAL:
    case PURCHASE_STATUS.PENDING_FACTORY_MANAGER_SELECTION:
    case PURCHASE_STATUS.PENDING_FACTORY_ENTRY_APPROVAL:
    case PURCHASE_STATUS.PENDING_FACTORY_FINAL_APPROVE:
      return 'مدیر کارخانه زنجان';
    case PURCHASE_STATUS.PENDING_BUYER_EXECUTION:
      return 'کارپرداز زنجان';
    case PURCHASE_STATUS.PENDING_SECURITY_ENTRY:
      return 'انتظامات';
    case PURCHASE_STATUS.PENDING_QC:
      return 'کنترل کیفیت (QC)';
    case PURCHASE_STATUS.PENDING_WAREHOUSE_RECEIPT:
      return 'انباردار کارخانه (صدور رسید)';
    case PURCHASE_STATUS.PENDING_FACTORY_FINAL_SIGN:
      return isTehranRequest(request) ? 'مدیر کارخانه / مدیر بازرگانی تهران' : 'مدیر کارخانه';
    default:
      return 'مسئول مرحله';
  }
}

const normalizeFaText = (val) =>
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

const isTechnicalLabelOrRole = (value) => {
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

export function isTechnicalUnitPurchaseRequest(request) {
  if (!request) return false;
  if (isTechnicalLabelOrRole(request.requestingUnit)) return true;
  if (isTechnicalLabelOrRole(request.createdByRole)) return true;
  if (Array.isArray(request.createdByRoles) && request.createdByRoles.some((r) => isTechnicalLabelOrRole(r))) {
    return true;
  }
  if (Array.isArray(request.auditLogs) && request.auditLogs.length > 0) {
    const firstLog = request.auditLogs[0];
    if (isTechnicalLabelOrRole(firstLog?.role)) return true;
  }
  return false;
}

export function isPurchaseRequestCreator(user, request) {
  if (!user || !request) return false;
  const uId = normalizeFaText(user.id || user._id);
  const uName = normalizeFaText(user.username);
  const uFull = normalizeFaText(user.fullName);

  const reqCreatedId = normalizeFaText(request.createdByUserId || request.createdById);
  const reqCreatedUsername = normalizeFaText(request.createdByUsername);
  const reqCreatedFull = normalizeFaText(request.createdByFullName);

  // When server-stamped creator identity exists, rely on it authoritatively
  if (reqCreatedId || reqCreatedUsername) {
    if (uId && reqCreatedId && uId === reqCreatedId) return true;
    if (uName && reqCreatedUsername && uName === reqCreatedUsername) return true;
    if (uFull && reqCreatedFull && uFull === reqCreatedFull) return true;
    return false;
  }

  // Legacy fallback for older requests without immutable creator IDs
  const reqName = normalizeFaText(request.requester);
  const firstActor = normalizeFaText(request.auditLogs?.[0]?.performedBy);
  if (uFull && ((reqName && uFull === reqName) || (firstActor && uFull === firstActor))) return true;
  if (uName && ((reqName && uName === reqName) || (firstActor && uName === firstActor))) return true;
  return false;
}

export function isTechnicalSelfApprovalBlocked(user, request, settings = null) {
  if (!user || !request) return false;
  if (!isTechnicalUnitPurchaseRequest(request)) return false;
  if (!isPurchaseRequestCreator(user, request)) return false;

  const norm = normalizePurchaseStatus(request.status);
  const isTechnicalStage =
    norm === PURCHASE_STATUS.PENDING_TECHNICAL ||
    norm === PURCHASE_STATUS.PENDING_TECHNICAL_APPROVAL;
  if (
    isTechnicalStage &&
    (isAdminPurchaseUser(user) || checkPurchaseStageApprovalPermission(user, 'canApproveTechnical', settings))
  ) {
    return false;
  }

  return true;
}

export function canUserApprovePurchaseStatus(user, status, settings, request) {
  if (!user || !status) return false;
  if (isTerminalPurchaseStatus(status)) return false;
  if (request && isTechnicalSelfApprovalBlocked(user, request, settings)) return false;
  if (isAdminPurchaseUser(user)) return true;

  const norm = normalizePurchaseStatus(status);
  const has = (perm) => checkPurchaseStageApprovalPermission(user, perm, settings);

  // Enforce branch scope lock strictly on branch-specific stages
  if (isTehranBranchPurchaseStatus(norm) && has('scopeZanjanOnly')) return false;
  if (isZanjanBranchPurchaseStatus(norm) && has('scopeTehranOnly')) return false;

  switch (norm) {
    // Initial Factory Stages
    case PURCHASE_STATUS.PENDING_SHIFT_LEADER:
      return has('canApproveShiftLeader');
    case PURCHASE_STATUS.PENDING_TECHNICAL:
      return has('canApproveTechnical');
    case PURCHASE_STATUS.PENDING_WAREHOUSE_KEEPER:
      return has('canApproveWarehouseKeeper');
    case PURCHASE_STATUS.PENDING_COMMERCIAL_DECISION:
      return has('canApproveFactoryDecision');

    // Tehran Commercial Branch
    case PURCHASE_STATUS.PENDING_CEO_INITIAL:
      return has('canApproveCEO');
    case PURCHASE_STATUS.PENDING_TEHRAN_PURCHASING:
    case PURCHASE_STATUS.PENDING_TEHRAN_PROFORMA:
      return has('canManageProformas');
    case PURCHASE_STATUS.PENDING_COMMERCIAL_MANAGER:
      return has('canApproveCommercialManager');
    case PURCHASE_STATUS.PENDING_CEO_SELECTION:
      return has('canSelectProforma');

    // Zanjan Factory Branch
    case PURCHASE_STATUS.PENDING_ZANJAN_PURCHASING:
    case PURCHASE_STATUS.PENDING_FACTORY_PURCHASING:
    case PURCHASE_STATUS.PENDING_FACTORY_PROFORMA:
      return has('canManageZanjanPurchasing');
    case PURCHASE_STATUS.PENDING_FACTORY_MANAGER_APPROVAL:
    case PURCHASE_STATUS.PENDING_FACTORY_MANAGER_SELECTION:
      return has('canApproveFactory');
    case PURCHASE_STATUS.PENDING_BUYER_EXECUTION:
      return has('canExecuteBuyerZanjan');

    // Common Arrival & Finalization Stages
    case PURCHASE_STATUS.PENDING_TECHNICAL_APPROVAL:
      return has('canApproveTechnical');
    case PURCHASE_STATUS.PENDING_FACTORY_ENTRY_APPROVAL:
      return has('canApproveFactory');
    case PURCHASE_STATUS.PENDING_SECURITY_ENTRY:
      return has('canRegisterEntry');
    case PURCHASE_STATUS.PENDING_QC:
      return has('canCheckQC');
    case PURCHASE_STATUS.PENDING_FACTORY_FINAL_APPROVE:
      return has('canApproveFactoryFinal');
    case PURCHASE_STATUS.PENDING_WAREHOUSE_RECEIPT:
      return has('canWarehouseFinalize');
    case PURCHASE_STATUS.PENDING_FACTORY_FINAL_SIGN:
      if (request && isTehranRequest(request)) {
        return has('canApproveFactoryFinal') || has('canCommercialFinalize');
      }
      return has('canApproveFactoryFinal');

    default:
      return false;
  }
}

const PROFORMA_SELECTION_STAGES = new Set([
  PURCHASE_STATUS.PENDING_COMMERCIAL_MANAGER,
  PURCHASE_STATUS.PENDING_CEO_SELECTION,
  PURCHASE_STATUS.PENDING_FACTORY_MANAGER_APPROVAL,
  PURCHASE_STATUS.PENDING_FACTORY_MANAGER_SELECTION,
]);

const PROFORMA_EDIT_STAGES = new Set([
  PURCHASE_STATUS.PENDING_TEHRAN_PROFORMA,
  PURCHASE_STATUS.PENDING_TEHRAN_PURCHASING,
  PURCHASE_STATUS.PENDING_FACTORY_PROFORMA,
  PURCHASE_STATUS.PENDING_ZANJAN_PURCHASING,
  PURCHASE_STATUS.PENDING_FACTORY_PURCHASING,
]);

function didProformaSelectionChange(prevProformas, nextProformas) {
  if (!Array.isArray(nextProformas)) return false;
  const prevMap = new Map();
  (Array.isArray(prevProformas) ? prevProformas : []).forEach((p) => {
    if (p && p.id) prevMap.set(String(p.id), Boolean(p.isChosen));
  });
  for (const p of nextProformas) {
    if (!p || !p.id) continue;
    const id = String(p.id);
    const prevChosen = prevMap.has(id) ? prevMap.get(id) : false;
    if (Boolean(p.isChosen) !== prevChosen) {
      return true;
    }
  }
  return false;
}

function didProformaListContentChange(prevProformas, nextProformas) {
  if (!Array.isArray(nextProformas)) return false;
  const prevArr = Array.isArray(prevProformas) ? prevProformas : [];
  if (nextProformas.length !== prevArr.length) return true;
  const prevById = new Map(prevArr.map((p) => [String(p?.id || ''), p]));
  for (const p of nextProformas) {
    const old = prevById.get(String(p?.id || ''));
    if (!old) return true;
    if (
      String(old.vendorName || '') !== String(p.vendorName || '') ||
      Number(old.totalAmount || 0) !== Number(p.totalAmount || 0) ||
      String(old.number || '') !== String(p.number || '')
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Validates whether `authUser` is allowed to perform the requested update on `existing`.
 * - Non-status/non-proforma-approval updates (e.g., comments, AI inquiry, Sayan stock) pass freely.
 * - Status transitions (approve / advance / return / reject) strictly require stage ownership.
 * - Changing `proformas[].isChosen` strictly requires ownership of a proforma selection stage.
 */
export function validatePurchaseTransitionAuthorization({ authUser, existing, nextBody, settings }) {
  if (!existing) {
    return { allowed: true };
  }

  const hasStatusField = Object.prototype.hasOwnProperty.call(nextBody || {}, 'status') && nextBody.status !== undefined && nextBody.status !== null && String(nextBody.status).trim() !== '';
  const prevNorm = normalizePurchaseStatus(existing.status);
  const nextNorm = hasStatusField ? normalizePurchaseStatus(nextBody.status) : prevNorm;
  const isNonApprovalReset =
    nextNorm === PURCHASE_STATUS.RETURNED_FOR_CORRECTION ||
    nextNorm === PURCHASE_STATUS.REJECTED;

  // Strict Segregation of Duties: Technical Unit creator CANNOT approve/advance their own request
  // (applies even if the creator holds approval permissions or admin role).
  if (
    authUser &&
    isTechnicalSelfApprovalBlocked(authUser, existing, settings) &&
    ((nextNorm !== prevNorm && !isNonApprovalReset) ||
      didProformaSelectionChange(existing.proformas, nextBody?.proformas))
  ) {
    return {
      allowed: false,
      status: 403,
      code: 'PURCHASE_SELF_APPROVAL_FORBIDDEN',
      error: 'ثبت‌کننده درخواست خرید واحد فنی مجاز به تأیید درخواست خودش نیست. تأیید این درخواست باید توسط کاربر مجاز دیگری انجام شود.',
    };
  }

  // System Admin retains full access across all workflow stages and edits (except self-approval above)
  if (isAdminPurchaseUser(authUser)) {
    return { allowed: true };
  }

  if (nextNorm !== prevNorm) {
    if (!authUser) {
      return {
        allowed: false,
        status: 401,
        error: 'نشست کاربری معتبر نیست. لطفاً مجدداً وارد شوید.',
      };
    }

    if (isTerminalPurchaseStatus(prevNorm)) {
      return {
        allowed: false,
        status: 403,
        error: 'این درخواست در وضعیت پایانی قرار دارد و تغییر مرحله آن مجاز نیست.',
      };
    }

    const authorized = canUserApprovePurchaseStatus(authUser, existing.status, settings, existing);
    if (!authorized) {
      const roleLabel = getPurchaseStageRoleLabel(existing.status, existing);
      return {
        allowed: false,
        status: 403,
        code: 'PURCHASE_STAGE_FORBIDDEN',
        requiredRole: roleLabel,
        error: `تایید یا تغییر وضعیت این مرحله فقط در کارتابل «${roleLabel}» مجاز است. هیچ نقش دیگری (حتی مدیرعامل) امکان تایید به جای این جایگاه را ندارد.`,
      };
    }
    return { allowed: true };
  }

  // Same status: guard proforma selection toggle (`isChosen`)
  if (didProformaSelectionChange(existing.proformas, nextBody?.proformas)) {
    if (!authUser) {
      return {
        allowed: false,
        status: 401,
        error: 'نشست کاربری معتبر نیست. لطفاً مجدداً وارد شوید.',
      };
    }
    if (!PROFORMA_SELECTION_STAGES.has(prevNorm) || !canUserApprovePurchaseStatus(authUser, existing.status, settings, existing)) {
      const roleLabel = getPurchaseStageRoleLabel(existing.status, existing);
      return {
        allowed: false,
        status: 403,
        code: 'PURCHASE_PROFORMA_SELECTION_FORBIDDEN',
        requiredRole: roleLabel,
        error: `انتخاب پیش‌فاکتور منتخب فقط در کارتابل «${roleLabel}» و در مرحله بررسی/انتخاب پیش‌فاکتور مجاز است.`,
      };
    }
  }

  // Same status: guard adding/editing proformas directly on proforma-entry stages
  if (didProformaListContentChange(existing.proformas, nextBody?.proformas)) {
    if (!authUser) {
      return {
        allowed: false,
        status: 401,
        error: 'نشست کاربری معتبر نیست. لطفاً مجدداً وارد شوید.',
      };
    }
    if (!PROFORMA_EDIT_STAGES.has(prevNorm) || !canUserApprovePurchaseStatus(authUser, existing.status, settings, existing)) {
      const roleLabel = getPurchaseStageRoleLabel(existing.status, existing);
      return {
        allowed: false,
        status: 403,
        code: 'PURCHASE_PROFORMA_EDIT_FORBIDDEN',
        requiredRole: roleLabel,
        error: `ثبت یا ویرایش پیش‌فاکتور در این مرحله فقط در کارتابل «${roleLabel}» مجاز است.`,
      };
    }
  }

  return { allowed: true };
}
