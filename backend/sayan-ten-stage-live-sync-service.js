import * as sayanStagedMigration from './sayan-staged-migration-service.js';

export const MIN_STAGE_INTERVAL_SECONDS = 30;
export const MAX_STAGE_INTERVAL_SECONDS = 3600;

export const TEN_STAGE_LIVE_SYNC_DEFS = [
  {
    id: 'commodity_groups',
    stepNum: 1,
    title: 'درخت گروه کالاها',
    defaultIntervalSeconds: 600,
    collections: ['commodityGroups']
  },
  {
    id: 'items',
    stepNum: 2,
    title: 'لیست کالاها و کدینگ',
    defaultIntervalSeconds: 300,
    collections: ['items']
  },
  {
    id: 'warehouses',
    stepNum: 3,
    title: 'تعریف انبارها و تخصیص',
    defaultIntervalSeconds: 600,
    collections: ['warehouses', 'warehouseGroups']
  },
  {
    id: 'warehouse_docs',
    stepNum: 4,
    title: 'اسناد و موجودی انبار',
    defaultIntervalSeconds: 120,
    collections: ['warehouseDocuments']
  },
  {
    id: 'cartons_weighbridge',
    stepNum: 5,
    title: 'سریال کارتن‌ها، بارکد و باسکول',
    defaultIntervalSeconds: 120,
    collections: ['cartonLabels']
  },
  {
    id: 'production',
    stepNum: 6,
    title: 'تولید، خطوط و BOM',
    defaultIntervalSeconds: 120,
    collections: ['productionLines', 'boms', 'productionVouchers']
  },
  {
    id: 'sales_orders_trade',
    stepNum: 7,
    title: 'سفارشات، حواله‌ها و خرید و فروش',
    defaultIntervalSeconds: 120,
    collections: ['salesOrders', 'remittances', 'tradeDocs']
  },
  {
    id: 'accounting',
    stepNum: 8,
    title: 'مالی، سرفصل‌ها و اسناد',
    defaultIntervalSeconds: 180,
    collections: ['chartOfAccounts', 'parties', 'bankAccounts', 'vouchers']
  },
  {
    id: 'treasury_cheques',
    stepNum: 9,
    title: 'خزانه‌داری، چک‌ها، صندوق و بانک',
    defaultIntervalSeconds: 120,
    collections: ['bankAccounts', 'chequeBooks', 'treasuryDocs']
  },
  {
    id: 'payroll_fixed_assets',
    stepNum: 10,
    title: 'حقوق و دستمزد و دارایی ثابت',
    defaultIntervalSeconds: 900,
    collections: ['employees', 'payrollSlips', 'fixedAssets']
  }
];

export const TEN_STAGE_DEF_BY_ID = new Map(TEN_STAGE_LIVE_SYNC_DEFS.map((d) => [d.id, d]));

const activeRunsByKey = new Map(); // `${companyId}:${stageId}` -> startedAtMs
const companyLocks = new Set(); // companyId currently executing a live sync tick

export const clampIntervalSeconds = (val, fallback = 120) => {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(MIN_STAGE_INTERVAL_SECONDS, Math.min(MAX_STAGE_INTERVAL_SECONDS, Math.round(n)));
};

export const normalizeTenStageLiveSyncConfig = (rawConfig) => {
  const rawStages = rawConfig && typeof rawConfig === 'object' && rawConfig.stages && typeof rawConfig.stages === 'object'
    ? rawConfig.stages
    : {};
  const stages = {};
  for (const def of TEN_STAGE_LIVE_SYNC_DEFS) {
    const existing = rawStages[def.id] && typeof rawStages[def.id] === 'object' ? rawStages[def.id] : {};
    stages[def.id] = {
      enabled: existing.enabled === true,
      intervalSeconds: clampIntervalSeconds(existing.intervalSeconds, def.defaultIntervalSeconds),
      writebackEnabled: existing.writebackEnabled === true,
      lastSyncAt: typeof existing.lastSyncAt === 'string' ? existing.lastSyncAt : null,
      lastDurationMs: Number.isFinite(Number(existing.lastDurationMs)) ? Number(existing.lastDurationMs) : 0,
      lastStatus: ['idle', 'running', 'ok', 'error'].includes(existing.lastStatus) ? existing.lastStatus : 'idle',
      lastAddedCount: Number.isFinite(Number(existing.lastAddedCount)) ? Number(existing.lastAddedCount) : 0,
      lastUpdatedCount: Number.isFinite(Number(existing.lastUpdatedCount)) ? Number(existing.lastUpdatedCount) : 0,
      lastTotalCount: Number.isFinite(Number(existing.lastTotalCount)) ? Number(existing.lastTotalCount) : 0,
      lastError: typeof existing.lastError === 'string' && existing.lastError ? existing.lastError : null
    };
  }
  return {
    updatedAt: typeof rawConfig?.updatedAt === 'string' ? rawConfig.updatedAt : null,
    stages
  };
};

/**
 * Preserves records edited inside Delkam (`locallyModifiedAt` truthy) so live Sayan sync
 * never overwrites user edits while writeback rules are pending or in progress.
 */
export const preserveLocallyModifiedRecords = (prevArr, nextArr) => {
  const prevList = Array.isArray(prevArr) ? prevArr : [];
  const nextList = Array.isArray(nextArr) ? nextArr : [];
  if (prevList.length === 0) return nextList;

  const modifiedById = new Map();
  for (const rec of prevList) {
    if (rec && rec.id && rec.locallyModifiedAt) {
      modifiedById.set(String(rec.id), rec);
    }
  }
  if (modifiedById.size === 0) return nextList;

  const seenIds = new Set();
  const merged = nextList.map((rec) => {
    const idStr = rec && rec.id ? String(rec.id) : '';
    if (idStr) seenIds.add(idStr);
    if (idStr && modifiedById.has(idStr)) {
      return modifiedById.get(idStr);
    }
    return rec;
  });

  // Ensure locally modified records that might not have appeared in Sayan's filtered slice stay intact
  for (const [idStr, localRec] of modifiedById.entries()) {
    if (!seenIds.has(idStr)) {
      merged.push(localRec);
    }
  }

  return merged;
};

export const computeStageCollectionDelta = (beforeCollections, afterCollections) => {
  let added = 0;
  let updated = 0;
  let total = 0;
  const keys = new Set([...Object.keys(beforeCollections || {}), ...Object.keys(afterCollections || {})]);
  for (const key of keys) {
    const prev = Array.isArray(beforeCollections?.[key]) ? beforeCollections[key] : [];
    const next = Array.isArray(afterCollections?.[key]) ? afterCollections[key] : [];
    total += next.length;
    const prevIds = new Set(prev.map((r) => (r && r.id ? String(r.id) : '')));
    for (const rec of next) {
      const id = rec && rec.id ? String(rec.id) : '';
      if (id && !prevIds.has(id)) {
        added += 1;
      }
    }
    if (added === 0 && next.length > prev.length) {
      added += next.length - prev.length;
    }
  }
  return { added, updated, total };
};

export const getTenStageLiveSyncStatusFromSummary = (companyId, summary) => {
  const cutoverConfig = summary?.cutoverConfig && typeof summary.cutoverConfig === 'object' ? summary.cutoverConfig : {};
  const config = normalizeTenStageLiveSyncConfig(cutoverConfig.sayanTenStageLiveSync);
  const collectionCounts = summary?.collectionCounts || {};
  const locallyModifiedCounts = summary?.locallyModifiedCounts || {};
  const stagedMig = cutoverConfig.sayanStagedMigration && typeof cutoverConfig.sayanStagedMigration === 'object'
    ? cutoverConfig.sayanStagedMigration
    : null;

  const stages = TEN_STAGE_LIVE_SYNC_DEFS.map((def) => {
    const st = config.stages[def.id];
    const runKey = `${companyId}:${def.id}`;
    const isRunning = activeRunsByKey.has(runKey);
    const currentCount = def.collections.reduce((sum, col) => sum + Number(collectionCounts[col] || 0), 0);
    const locallyModifiedCount = def.collections.reduce((sum, col) => sum + Number(locallyModifiedCounts[col] || 0), 0);
    return {
      id: def.id,
      stepNum: def.stepNum,
      title: def.title,
      defaultIntervalSeconds: def.defaultIntervalSeconds,
      enabled: st.enabled,
      intervalSeconds: st.intervalSeconds,
      writebackEnabled: st.writebackEnabled,
      lastSyncAt: st.lastSyncAt,
      lastDurationMs: st.lastDurationMs,
      lastStatus: isRunning ? 'running' : st.lastStatus,
      isRunning,
      lastAddedCount: st.lastAddedCount,
      lastUpdatedCount: st.lastUpdatedCount,
      lastTotalCount: st.lastTotalCount || currentCount,
      currentCount,
      locallyModifiedCount,
      lastError: st.lastError
    };
  });

  return {
    companyId,
    revision: Number(summary?.revision || 0),
    updatedAt: config.updatedAt,
    enabledCount: stages.filter((s) => s.enabled).length,
    runningCount: stages.filter((s) => s.isRunning).length,
    collectionCounts,
    stagedMigrationStages: stagedMig?.stages && typeof stagedMig.stages === 'object' ? stagedMig.stages : {},
    stages
  };
};

export const getTenStageLiveSyncStatusForState = (companyId, erpState) => {
  const collectionCounts = {};
  const locallyModifiedCounts = {};
  for (const def of TEN_STAGE_LIVE_SYNC_DEFS) {
    for (const col of def.collections) {
      if (Object.prototype.hasOwnProperty.call(collectionCounts, col)) continue;
      const arr = Array.isArray(erpState?.[col]) ? erpState[col] : [];
      collectionCounts[col] = arr.length;
      locallyModifiedCounts[col] = arr.filter((r) => Boolean(r && r.locallyModifiedAt)).length;
    }
  }
  return getTenStageLiveSyncStatusFromSummary(companyId, {
    revision: Number(erpState?._revision || 0),
    cutoverConfig: erpState?.cutoverConfig || {},
    collectionCounts,
    locallyModifiedCounts
  });
};

export const updateTenStageLiveSyncConfig = async ({
  db,
  companyId,
  stageId,
  stagesPatch,
  enabled,
  intervalSeconds,
  writebackEnabled,
  hooks
}) => {
  const loaded = await hooks.loadCompanyState(db, companyId);
  const { erpState, companyId: canonicalCompanyId, companyName, settingsCompany } = loaded;
  if (!erpState.cutoverConfig || typeof erpState.cutoverConfig !== 'object') {
    erpState.cutoverConfig = {};
  }
  const current = normalizeTenStageLiveSyncConfig(erpState.cutoverConfig.sayanTenStageLiveSync);

  const applyOne = (id, patch) => {
    const def = TEN_STAGE_DEF_BY_ID.get(id);
    if (!def || !patch || typeof patch !== 'object') return;
    const prev = current.stages[id];
    current.stages[id] = {
      ...prev,
      ...(typeof patch.enabled === 'boolean' ? { enabled: patch.enabled } : {}),
      ...(patch.intervalSeconds !== undefined
        ? { intervalSeconds: clampIntervalSeconds(patch.intervalSeconds, prev.intervalSeconds) }
        : {}),
      ...(typeof patch.writebackEnabled === 'boolean' ? { writebackEnabled: patch.writebackEnabled } : {})
    };
  };

  if (stageId) {
    if (!TEN_STAGE_DEF_BY_ID.has(stageId)) {
      throw new Error(`شناسه مرحله معتبر نیست: ${stageId}`);
    }
    applyOne(stageId, { enabled, intervalSeconds, writebackEnabled });
  }
  if (stagesPatch && typeof stagesPatch === 'object') {
    for (const [sid, patch] of Object.entries(stagesPatch)) {
      if (TEN_STAGE_DEF_BY_ID.has(sid)) {
        applyOne(sid, patch);
      }
    }
  }

  current.updatedAt = new Date().toISOString();
  erpState.cutoverConfig.sayanTenStageLiveSync = current;

  const finalState = await hooks.persistStageSection({
    db,
    companyId: canonicalCompanyId,
    companyName,
    settingsCompany,
    erpState,
    sectionKey: 'cutoverConfig',
    partialPayload: { cutoverConfig: erpState.cutoverConfig }
  });

  return {
    config: current,
    status: getTenStageLiveSyncStatusForState(canonicalCompanyId, finalState),
    state: finalState
  };
};

export const runSingleStageLiveSync = async ({
  db,
  companyId,
  stageId,
  confirmedBy = 'همگام‌سازی زنده ۱۰ مرحله‌ای سایان',
  hooks
}) => {
  const def = TEN_STAGE_DEF_BY_ID.get(stageId);
  if (!def) {
    throw new Error(`شناسه مرحله معتبر نیست: ${stageId}`);
  }
  const loaded = await hooks.loadCompanyState(db, companyId);
  const { erpState, companyId: canonicalCompanyId, companyName, settingsCompany } = loaded;
  const runKey = `${canonicalCompanyId}:${stageId}`;

  if (activeRunsByKey.has(runKey)) {
    return {
      skipped: true,
      alreadyRunning: true,
      stageId,
      companyId: canonicalCompanyId,
      status: getTenStageLiveSyncStatusForState(canonicalCompanyId, erpState)
    };
  }

  activeRunsByKey.set(runKey, Date.now());
  const startedAt = Date.now();

  // Snapshot before collections for local-edit protection & delta metrics
  const beforeCollections = {};
  for (const col of def.collections) {
    beforeCollections[col] = Array.isArray(erpState[col]) ? erpState[col] : [];
  }

  const guardedHooks = {
    loadCompanyState: async () => ({
      erpState,
      companyId: canonicalCompanyId,
      companyName,
      settingsCompany
    }),
    persistStageSection: async (params) => {
      const nextPayload = { ...(params.partialPayload || {}) };
      for (const col of def.collections) {
        if (Array.isArray(nextPayload[col])) {
          const preserved = preserveLocallyModifiedRecords(beforeCollections[col], nextPayload[col]);
          nextPayload[col] = preserved;
          params.erpState[col] = preserved;
        } else if (Array.isArray(params.erpState?.[col])) {
          params.erpState[col] = preserveLocallyModifiedRecords(beforeCollections[col], params.erpState[col]);
        }
      }

      const afterCollections = {};
      for (const col of def.collections) {
        afterCollections[col] = Array.isArray(params.erpState?.[col]) ? params.erpState[col] : [];
      }
      const delta = computeStageCollectionDelta(beforeCollections, afterCollections);
      const durationMs = Date.now() - startedAt;

      if (!params.erpState.cutoverConfig || typeof params.erpState.cutoverConfig !== 'object') {
        params.erpState.cutoverConfig = {};
      }
      const liveCfg = normalizeTenStageLiveSyncConfig(params.erpState.cutoverConfig.sayanTenStageLiveSync);
      liveCfg.updatedAt = new Date().toISOString();
      liveCfg.stages[stageId] = {
        ...liveCfg.stages[stageId],
        lastSyncAt: new Date().toISOString(),
        lastDurationMs: durationMs,
        lastStatus: 'ok',
        lastAddedCount: delta.added,
        lastUpdatedCount: delta.updated,
        lastTotalCount: delta.total,
        lastError: null
      };
      params.erpState.cutoverConfig.sayanTenStageLiveSync = liveCfg;
      nextPayload.cutoverConfig = params.erpState.cutoverConfig;

      return hooks.persistStageSection({
        ...params,
        partialPayload: nextPayload
      });
    }
  };

  try {
    // Reuse existing confirmed warehouse selection for stage 3 if present so live sync never unselects warehouses
    const existingWarehouseCodes = Array.isArray(erpState.warehouses)
      ? erpState.warehouses
          .map((w) => String(w?.sayanSource?.warehouseCode || w?.code || '').trim())
          .filter(Boolean)
      : [];
    const options = {
      incremental: true,
      liveSync: true,
      ...(stageId === 'warehouses' && existingWarehouseCodes.length > 0
        ? { selectedWarehouseCodes: existingWarehouseCodes }
        : {})
    };

    const result = await sayanStagedMigration.commitSayanStage({
      db,
      stage: stageId,
      companyId: canonicalCompanyId,
      options,
      confirmedBy,
      hooks: guardedHooks
    });

    const finalState = result?.state || erpState;
    return {
      skipped: false,
      stageId,
      companyId: canonicalCompanyId,
      durationMs: Date.now() - startedAt,
      counts: result?.counts || null,
      status: getTenStageLiveSyncStatusForState(canonicalCompanyId, finalState),
      state: finalState
    };
  } catch (err) {
    const errMsg = err?.message || 'خطا در همگام‌سازی زنده مرحله';
    try {
      if (!erpState.cutoverConfig || typeof erpState.cutoverConfig !== 'object') {
        erpState.cutoverConfig = {};
      }
      const liveCfg = normalizeTenStageLiveSyncConfig(erpState.cutoverConfig.sayanTenStageLiveSync);
      liveCfg.updatedAt = new Date().toISOString();
      liveCfg.stages[stageId] = {
        ...liveCfg.stages[stageId],
        lastSyncAt: new Date().toISOString(),
        lastDurationMs: Date.now() - startedAt,
        lastStatus: 'error',
        lastError: errMsg
      };
      erpState.cutoverConfig.sayanTenStageLiveSync = liveCfg;
      await hooks.persistStageSection({
        db,
        companyId: canonicalCompanyId,
        companyName,
        settingsCompany,
        erpState,
        sectionKey: 'cutoverConfig',
        partialPayload: { cutoverConfig: erpState.cutoverConfig }
      });
    } catch {
      // ignore secondary error while logging stage failure
    }
    throw err;
  } finally {
    activeRunsByKey.delete(runKey);
  }
};

export const isStageDueForLiveSync = (stageCfg, nowMs = Date.now()) => {
  if (!stageCfg || stageCfg.enabled !== true) return false;
  const intervalMs = clampIntervalSeconds(stageCfg.intervalSeconds, 120) * 1000;
  if (!stageCfg.lastSyncAt) return true;
  const lastMs = Date.parse(stageCfg.lastSyncAt);
  if (!Number.isFinite(lastMs)) return true;
  return nowMs - lastMs >= intervalMs;
};

/**
 * Background watchdog tick called every 15s from server.js.
 * Checks each company's 10-stage independent toggles & timers and executes due stages safely.
 */
export const runDueTenStageLiveSyncTick = async ({ db, companyIds = [], hooks, maxStagesPerCompany = 2 }) => {
  const executed = [];
  const nowMs = Date.now();

  for (const companyId of companyIds) {
    if (!companyId || companyLocks.has(companyId)) continue;
    companyLocks.add(companyId);
    try {
      // Lightweight schedule check FIRST: NEVER load all 23 ERP tables + 85k cartons
      // unless at least one stage for this company is actually enabled and due.
      let cutoverCfg = null;
      let resolvedCompanyId = companyId;
      if (typeof hooks?.loadCompanyCutoverConfig === 'function') {
        const meta = await hooks.loadCompanyCutoverConfig(db, companyId);
        if (!meta) continue;
        resolvedCompanyId = meta.companyId || companyId;
        cutoverCfg = meta.cutoverConfig && typeof meta.cutoverConfig === 'object' ? meta.cutoverConfig : null;
      } else {
        const loaded = await hooks.loadCompanyState(db, companyId);
        resolvedCompanyId = loaded?.companyId || companyId;
        cutoverCfg = loaded?.erpState?.cutoverConfig && typeof loaded.erpState.cutoverConfig === 'object'
          ? loaded.erpState.cutoverConfig
          : null;
      }

      const liveCfg = normalizeTenStageLiveSyncConfig(cutoverCfg?.sayanTenStageLiveSync);
      const dueDefs = TEN_STAGE_LIVE_SYNC_DEFS.filter((def) => isStageDueForLiveSync(liveCfg.stages[def.id], nowMs));
      if (dueDefs.length === 0) continue;

      let ranForCompany = 0;
      for (const def of dueDefs) {
        if (ranForCompany >= maxStagesPerCompany) break;
        try {
          const res = await runSingleStageLiveSync({
            db,
            companyId: resolvedCompanyId,
            stageId: def.id,
            hooks
          });
          executed.push({ companyId: resolvedCompanyId, stageId: def.id, ok: true, skipped: Boolean(res?.skipped) });
        } catch (err) {
          console.error(`[10-Stage Live Sync] Failed ${resolvedCompanyId}/${def.id}:`, err?.message || err);
          executed.push({ companyId: resolvedCompanyId, stageId: def.id, ok: false, error: err?.message || 'sync error' });
        }
        ranForCompany += 1;
      }
    } catch (err) {
      console.error(`[10-Stage Live Sync] Failed checking company ${companyId}:`, err?.message || err);
    } finally {
      companyLocks.delete(companyId);
    }
  }

  return executed;
};
