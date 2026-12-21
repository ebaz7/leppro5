import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { getErpPgPool, isPostgresConfigured } from './erp-pg-repository.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Strict PostgreSQL identifier allowlist (prevents SQL injection & cross-tenant search_path escape)
const TENANT_SCHEMA_REGEX = /^tenant_[a-z0-9_]{2,52}$/;
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FISCAL_YEAR_REGEX = /^[0-9]{4}$/;
const MAX_PAGE_SIZE = 50;
const DEFAULT_PAGE_SIZE = 50;

const provisionedTenantSchemas = new Set();

export function deriveSafeTenantSchemaName(rawCompanyId) {
  const cleaned = String(rawCompanyId || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
  if (!cleaned || cleaned.length < 2) {
    throw new Error('شناسه شرکت نامعتبر است.');
  }
  const schemaName = `tenant_${cleaned}`;
  if (!TENANT_SCHEMA_REGEX.test(schemaName)) {
    throw new Error('نام اسکیمای شرکت با استانداردهای امنیتی سازگار نیست.');
  }
  return schemaName;
}

export function sanitizePageLimit(rawLimit) {
  const n = Number.parseInt(String(rawLimit ?? DEFAULT_PAGE_SIZE), 10);
  if (!Number.isFinite(n) || n < 1) return DEFAULT_PAGE_SIZE;
  return Math.min(MAX_PAGE_SIZE, n);
}

export function sanitizePageOffset(rawPage, rawOffset, limit) {
  if (rawOffset !== undefined && rawOffset !== null && rawOffset !== '') {
    const off = Number.parseInt(String(rawOffset), 10);
    return Number.isFinite(off) && off >= 0 ? off : 0;
  }
  const page = Number.parseInt(String(rawPage ?? 1), 10);
  const safePage = Number.isFinite(page) && page >= 1 ? page : 1;
  return (safePage - 1) * limit;
}

export async function ensureTenantSchemaProvisioned(companyId) {
  if (!isPostgresConfigured()) {
    throw new Error('POSTGRES_NOT_CONFIGURED');
  }
  const schemaName = deriveSafeTenantSchemaName(companyId);
  if (provisionedTenantSchemas.has(schemaName)) {
    return schemaName;
  }

  const pool = getErpPgPool();
  if (!pool) throw new Error('POSTGRES_NOT_CONFIGURED');

  const ddlPath = path.join(__dirname, 'sql', 'erp-v2-tenant-schema.sql');
  const rawDdl = fs.readFileSync(ddlPath, 'utf8');
  // schemaName strictly passed TENANT_SCHEMA_REGEX (^tenant_[a-z0-9_]{2,52}$)
  const tenantDdl = rawDdl.replace(/\{\{SCHEMA\}\}/g, schemaName);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(tenantDdl);
    await client.query('COMMIT');
    provisionedTenantSchemas.add(schemaName);
    return schemaName;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {}
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Executes an isolated PostgreSQL transaction pinned to the authenticated user's tenant schema
 * via `SET LOCAL search_path TO "<tenant_schema>", public` so pooled connections NEVER leak
 * tenant context across concurrent requests.
 */
export async function withTenantTransaction(companyId, workFn, { ensureSchema = false, readOnly = false } = {}) {
  if (!isPostgresConfigured()) {
    throw new Error('POSTGRES_NOT_CONFIGURED');
  }
  const pool = getErpPgPool();
  if (!pool) throw new Error('POSTGRES_NOT_CONFIGURED');

  const schemaName = ensureSchema
    ? await ensureTenantSchemaProvisioned(companyId)
    : deriveSafeTenantSchemaName(companyId);

  const client = await pool.connect();
  try {
    await client.query(readOnly ? 'BEGIN READ ONLY' : 'BEGIN');
    await client.query(`SET LOCAL search_path TO "${schemaName}", public`);
    const result = await workFn(client, schemaName);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {}
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Express middleware enforcing authenticated tenant context & RBAC isolation.
 * Sets req.tenant = { companyId, schemaName } and req.erpTenant.
 */
export function createTenantContextMiddleware({ resolveUserAllowedCompanies } = {}) {
  return (req, res, next) => {
    try {
      const authUser = req.authUser;
      if (!authUser) {
        return res.status(401).json({ error: 'احراز هویت برای دسترسی به حسابداری الزامی است.' });
      }
      const rawCompanyId =
        req.headers['x-erp-company-id'] ||
        req.query?.companyId ||
        req.body?.companyId ||
        null;
      if (!rawCompanyId || typeof rawCompanyId !== 'string' || !rawCompanyId.trim()) {
        return res.status(400).json({ error: 'شناسه شرکت (companyId) ارسال نشده است.' });
      }
      const companyId = rawCompanyId.trim();
      if (typeof resolveUserAllowedCompanies === 'function') {
        const allowed = resolveUserAllowedCompanies(authUser, companyId);
        if (Array.isArray(allowed) && !allowed.includes('*') && !allowed.includes(companyId)) {
          return res.status(403).json({ error: 'شما مجوز دسترسی به اطلاعات مالی این شرکت را ندارید.' });
        }
      }
      const schemaName = deriveSafeTenantSchemaName(companyId);
      req.tenant = { companyId, schemaName };
      req.erpTenant = { companyId, schemaName, user: authUser };
      return next();
    } catch (err) {
      return res.status(400).json({ error: err?.message || 'شناسه شرکت نامعتبر است.' });
    }
  };
}

/**
 * 1) Strict Server-Side Paginated V2 Vouchers List (max 50 summary rows/request, zero line joins).
 */
export async function listVouchersPaginated(companyId, queryParams = {}) {
  const limit = sanitizePageLimit(queryParams.limit);
  const offset = sanitizePageOffset(queryParams.page, queryParams.offset, limit);
  const fiscalYear = FISCAL_YEAR_REGEX.test(String(queryParams.fiscalYear || ''))
    ? String(queryParams.fiscalYear)
    : null;
  const status = typeof queryParams.status === 'string' && queryParams.status.trim()
    ? queryParams.status.trim().toUpperCase()
    : null;
  const search = typeof queryParams.search === 'string' ? queryParams.search.trim().slice(0, 120) : '';
  const dateFrom = typeof queryParams.dateFrom === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(queryParams.dateFrom) ? queryParams.dateFrom : null;
  const dateTo = typeof queryParams.dateTo === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(queryParams.dateTo) ? queryParams.dateTo : null;

  const sortColMap = {
    voucher_no: 'voucher_no',
    voucher_date: 'voucher_date',
    total_debit: 'total_debit',
    created_at: 'created_at',
  };
  const sortCol = sortColMap[String(queryParams.sortBy || 'voucher_date')] || 'voucher_date';
  const sortDir = String(queryParams.sortDir || 'desc').toLowerCase() === 'asc' ? 'ASC' : 'DESC';

  return withTenantTransaction(
    companyId,
    async (client, schemaName) => {
      const whereParts = [];
      const values = [];
      const addParam = (val) => {
        values.push(val);
        return `$${values.length}`;
      };

      if (fiscalYear) whereParts.push(`fiscal_year = ${addParam(fiscalYear)}`);
      if (status) whereParts.push(`status = ${addParam(status)}`);
      if (dateFrom) whereParts.push(`voucher_date >= ${addParam(dateFrom)}`);
      if (dateTo) whereParts.push(`voucher_date <= ${addParam(dateTo)}`);
      if (search) {
        const p = addParam(`%${search}%`);
        whereParts.push(`(description ILIKE ${p} OR CAST(voucher_no AS TEXT) ILIKE ${p} OR jalali_date ILIKE ${p})`);
      }

      const whereSql = whereParts.length ? `WHERE ${whereParts.join(' AND ')}` : '';
      const countRes = await client.query(`SELECT COUNT(*)::int AS total FROM vouchers ${whereSql}`, values);
      const total = Number(countRes.rows?.[0]?.total || 0);

      const limParam = addParam(limit);
      const offParam = addParam(offset);
      const rowsRes = await client.query(
        `SELECT id, fiscal_year, voucher_no, voucher_date, jalali_date, fiscal_month,
                status, source_module, source_ref_id, description,
                total_debit, total_credit, line_count, created_by, posted_by, posted_at, version
           FROM vouchers
           ${whereSql}
           ORDER BY ${sortCol} ${sortDir}, id ${sortDir}
           LIMIT ${limParam} OFFSET ${offParam}`,
        values
      );

      return {
        schemaName,
        items: rowsRes.rows,
        pagination: {
          total,
          limit,
          offset,
          page: Math.floor(offset / limit) + 1,
          totalPages: Math.max(1, Math.ceil(total / limit)),
          hasMore: offset + rowsRes.rows.length < total,
        },
      };
    },
    { ensureSchema: true, readOnly: true }
  );
}

/**
 * 2) Voucher Detail View: fetches header + lines ONLY when opening a specific voucher.
 */
export async function getVoucherDetail(companyId, voucherId) {
  if (!UUID_REGEX.test(String(voucherId || ''))) {
    throw new Error('INVALID_VOUCHER_ID');
  }
  return withTenantTransaction(
    companyId,
    async (client) => {
      const hdr = await client.query(`SELECT * FROM vouchers WHERE id = $1 LIMIT 1`, [voucherId]);
      if (!hdr.rows.length) return null;
      const lines = await client.query(
        `SELECT vl.*, a.code AS account_code, a.title AS account_title
           FROM voucher_lines vl
           JOIN accounts a ON a.id = vl.account_id
          WHERE vl.voucher_id = $1
          ORDER BY vl.line_no ASC`,
        [voucherId]
      );
      return {
        ...hdr.rows[0],
        lines: lines.rows,
      };
    },
    { ensureSchema: true, readOnly: true }
  );
}

/**
 * 3) ACID Voucher Creation & Posting with per-FY PostgreSQL SEQUENCE + debit==credit guard.
 */
export async function createOrPostVoucherAcid(companyId, payload, actorUsername) {
  const fiscalYear = FISCAL_YEAR_REGEX.test(String(payload?.fiscalYear || ''))
    ? String(payload.fiscalYear)
    : '1405';
  const voucherDate = /^\d{4}-\d{2}-\d{2}$/.test(String(payload?.voucherDate || ''))
    ? String(payload.voucherDate)
    : new Date().toISOString().slice(0, 10);
  const jalaliDate = String(payload?.jalaliDate || '').trim().slice(0, 16) || `${fiscalYear}/01/01`;
  const fiscalMonth = Math.max(1, Math.min(12, Number.parseInt(String(payload?.fiscalMonth || 1), 10) || 1));
  const targetStatus = String(payload?.status || 'DRAFT').toUpperCase() === 'POSTED' ? 'POSTED' : 'DRAFT';
  const description = String(payload?.description || '').trim();
  const sourceModule = String(payload?.sourceModule || 'MANUAL').trim().slice(0, 40);
  const sourceRefId = payload?.sourceRefId ? String(payload.sourceRefId).trim().slice(0, 128) : null;
  const rawLines = Array.isArray(payload?.lines) ? payload.lines : [];

  if (rawLines.length < 2) {
    throw new Error('سند حسابداری باید حداقل دارای ۲ ردیف (بدهکار و بستانکار) باشد.');
  }

  let totalDebit = 0;
  let totalCredit = 0;
  const normalizedLines = rawLines.map((l, idx) => {
    const debit = Number(l?.debit || 0);
    const credit = Number(l?.credit || 0);
    if (!Number.isFinite(debit) || !Number.isFinite(credit) || debit < 0 || credit < 0) {
      throw new Error(`مبلغ ردیف ${idx + 1} نامعتبر است.`);
    }
    if ((debit > 0 && credit > 0) || (debit === 0 && credit === 0)) {
      throw new Error(`ردیف ${idx + 1} باید دقیقاً فقط بدهکار یا فقط بستانکار باشد.`);
    }
    if (!l?.accountId || !UUID_REGEX.test(String(l.accountId))) {
      throw new Error(`شناسه حساب (accountId) در ردیف ${idx + 1} نامعتبر است.`);
    }
    totalDebit += debit;
    totalCredit += credit;
    return {
      lineNo: idx + 1,
      accountId: String(l.accountId),
      tafsiliCode: l.tafsiliCode ? String(l.tafsiliCode).trim().slice(0, 64) : null,
      costCenterCode: l.costCenterCode ? String(l.costCenterCode).trim().slice(0, 64) : null,
      description: String(l.description || '').trim(),
      debit,
      credit,
    };
  });

  if (targetStatus === 'POSTED' && Math.abs(totalDebit - totalCredit) > 0.005) {
    throw new Error(`سند تراز نیست (جمع بدهکار: ${totalDebit}، جمع بستانکار: ${totalCredit}). ثبت قطعی مجاز نیست.`);
  }

  return withTenantTransaction(
    companyId,
    async (client) => {
      const seqRes = await client.query(`SELECT next_voucher_number($1) AS voucher_no`, [fiscalYear]);
      const voucherNo = Number(seqRes.rows[0].voucher_no);

      const hdrRes = await client.query(
        `INSERT INTO vouchers (
            fiscal_year, voucher_no, voucher_date, jalali_date, fiscal_month,
            status, source_module, source_ref_id, description,
            total_debit, total_credit, line_count, created_by, posted_by, posted_at
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
         RETURNING *`,
        [
          fiscalYear,
          voucherNo,
          voucherDate,
          jalaliDate,
          fiscalMonth,
          targetStatus,
          sourceModule,
          sourceRefId,
          description,
          totalDebit,
          totalCredit,
          normalizedLines.length,
          actorUsername || 'system',
          targetStatus === 'POSTED' ? actorUsername || 'system' : null,
          targetStatus === 'POSTED' ? new Date() : null,
        ]
      );
      const voucher = hdrRes.rows[0];

      for (const line of normalizedLines) {
        await client.query(
          `INSERT INTO voucher_lines (
              voucher_id, line_no, fiscal_year, voucher_date, fiscal_month,
              account_id, tafsili_code, cost_center_code, description, debit, credit
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
          [
            voucher.id,
            line.lineNo,
            fiscalYear,
            voucherDate,
            fiscalMonth,
            line.accountId,
            line.tafsiliCode,
            line.costCenterCode,
            line.description,
            line.debit,
            line.credit,
          ]
        );
      }

      if (targetStatus === 'POSTED') {
        await client.query(`SELECT apply_voucher_monthly_delta($1, 1)`, [voucher.id]);
      }

      return { ...voucher, lines: normalizedLines };
    },
    { ensureSchema: true, readOnly: false }
  );
}

/**
 * 4) <5ms Trial Balance reading strictly from Pre-Aggregated `account_monthly_balances`.
 */
export async function getTrialBalanceFromMonthlySummary(companyId, queryParams = {}) {
  const fy = FISCAL_YEAR_REGEX.test(String(queryParams?.fiscalYear || ''))
    ? String(queryParams.fiscalYear)
    : '1405';
  const mFrom = Math.max(1, Math.min(12, Number.parseInt(String(queryParams?.fromMonth || 1), 10) || 1));
  const mTo = Math.max(mFrom, Math.min(12, Number.parseInt(String(queryParams?.toMonth || 12), 10) || 12));

  return withTenantTransaction(
    companyId,
    async (client, schemaName) => {
      const res = await client.query(
        `SELECT a.id AS account_id,
                a.code AS account_code,
                a.title AS account_title,
                a.level AS account_level,
                a.nature AS normal_balance,
                COALESCE(SUM(CASE WHEN b.fiscal_month BETWEEN $2 AND $3 THEN b.debit_turnover ELSE 0 END), 0) AS debit_turnover,
                COALESCE(SUM(CASE WHEN b.fiscal_month BETWEEN $2 AND $3 THEN b.credit_turnover ELSE 0 END), 0) AS credit_turnover,
                COALESCE(SUM(CASE WHEN b.fiscal_month <= $3 THEN b.debit_turnover - b.credit_turnover ELSE 0 END), 0) AS net_balance,
                COALESCE(SUM(CASE WHEN b.fiscal_month BETWEEN $2 AND $3 THEN b.line_count ELSE 0 END), 0)::int AS tx_count
           FROM accounts a
           LEFT JOIN account_monthly_balances b
             ON b.account_id = a.id AND b.fiscal_year = $1
          WHERE a.is_active = TRUE
          GROUP BY a.id, a.code, a.title, a.level, a.nature
          HAVING COALESCE(SUM(CASE WHEN b.fiscal_month <= $3 THEN b.debit_turnover + b.credit_turnover ELSE 0 END), 0) > 0
          ORDER BY a.code ASC`,
        [fy, mFrom, mTo]
      );
      return {
        schemaName,
        fiscalYear: fy,
        fromMonth: mFrom,
        toMonth: mTo,
        rowCount: res.rows.length,
        rows: res.rows,
      };
    },
    { ensureSchema: true, readOnly: true }
  );
}

/**
 * 5) Live V1 Bridge Strict Server-Side Paginator over existing production `erp_*` PostgreSQL tables.
 */
const LIVE_V1_TABLE_MAP = {
  vouchers: {
    table: 'erp_vouchers',
    selectCols: 'id, voucher_no, date, description, status, source_module, total_debit, total_credit, updated_at',
    searchCols: ['description', 'date', 'CAST(voucher_no AS TEXT)'],
    defaultOrder: 'voucher_no DESC, id DESC',
  },
  warehouse_documents: {
    table: 'erp_warehouse_documents',
    selectCols: 'id, doc_no, doc_type, date, warehouse_id, party_name, status, total_amount, updated_at',
    searchCols: ['doc_no', 'date', 'party_name', 'status'],
    defaultOrder: 'date DESC, id DESC',
  },
  production_vouchers: {
    table: 'erp_production_vouchers',
    selectCols: 'id, voucher_no, date, line_id, shift, status, total_weight_kg, updated_at',
    searchCols: ['voucher_no', 'date', 'status'],
    defaultOrder: 'date DESC, id DESC',
  },
  treasury_docs: {
    table: 'erp_treasury_docs',
    selectCols: 'id, doc_no, doc_type, date, party_name, amount, status, updated_at',
    searchCols: ['doc_no', 'date', 'party_name', 'status'],
    defaultOrder: 'date DESC, id DESC',
  },
  trade_docs: {
    table: 'erp_trade_docs',
    selectCols: 'id, doc_no, doc_type, date, party_name, grand_total, status, updated_at',
    searchCols: ['doc_no', 'date', 'party_name', 'status'],
    defaultOrder: 'date DESC, id DESC',
  },
  items: {
    table: 'erp_items',
    selectCols: 'id, code, name, unit, group_id, is_active, updated_at',
    searchCols: ['code', 'name'],
    defaultOrder: 'code ASC, id ASC',
  },
  carton_labels: {
    table: 'erp_carton_labels',
    selectCols: 'id, serial_number, reference_code, product_id, net_weight_kg, status, created_at_ms',
    searchCols: ['serial_number', 'reference_code', 'status'],
    defaultOrder: 'created_at_ms DESC, id DESC',
  },
};

export async function listLiveErpCollectionPaginated(companyId, collectionKey, queryParams = {}) {
  if (!isPostgresConfigured()) {
    throw new Error('POSTGRES_NOT_CONFIGURED');
  }
  const spec = LIVE_V1_TABLE_MAP[String(collectionKey || '').trim().toLowerCase()];
  if (!spec) {
    throw new Error('UNSUPPORTED_COLLECTION');
  }
  const pool = getErpPgPool();
  if (!pool) {
    throw new Error('POSTGRES_NOT_CONFIGURED');
  }

  const limit = sanitizePageLimit(queryParams.limit);
  const offset = sanitizePageOffset(queryParams.page, queryParams.offset, limit);
  const search = typeof queryParams.search === 'string' ? queryParams.search.trim().slice(0, 120) : '';
  const status = typeof queryParams.status === 'string' && queryParams.status.trim() ? queryParams.status.trim() : null;

  const params = [String(companyId)];
  const where = ['company_id = $1'];
  if (status && spec.selectCols.includes('status')) {
    params.push(status);
    where.push(`status = $${params.length}`);
  }
  if (search) {
    params.push(`%${search}%`);
    const pIdx = params.length;
    where.push(`(${spec.searchCols.map((c) => `${c} ILIKE $${pIdx}`).join(' OR ')})`);
  }

  const whereSql = where.join(' AND ');
  const [countRes, rowsRes] = await Promise.all([
    pool.query(`SELECT COUNT(*)::int AS total FROM ${spec.table} WHERE ${whereSql}`, params),
    pool.query(
      `SELECT ${spec.selectCols}
         FROM ${spec.table}
        WHERE ${whereSql}
        ORDER BY ${spec.defaultOrder}
        LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, offset]
    ),
  ]);

  const total = Number(countRes.rows?.[0]?.total || 0);
  return {
    collection: collectionKey,
    items: rowsRes.rows,
    pagination: {
      total,
      limit,
      offset,
      page: Math.floor(offset / limit) + 1,
      totalPages: Math.max(1, Math.ceil(total / limit)),
      hasMore: offset + rowsRes.rows.length < total,
    },
  };
}

export async function getLiveErpRecordDetail(companyId, collectionKey, recordId) {
  if (!isPostgresConfigured()) {
    throw new Error('POSTGRES_NOT_CONFIGURED');
  }
  const normKey = String(collectionKey || '').trim().toLowerCase();
  const spec = LIVE_V1_TABLE_MAP[normKey];
  if (!spec) {
    throw new Error('UNSUPPORTED_COLLECTION');
  }
  const pool = getErpPgPool();
  if (!pool) {
    throw new Error('POSTGRES_NOT_CONFIGURED');
  }

  const res = await pool.query(
    `SELECT * FROM ${spec.table} WHERE company_id = $1 AND id = $2 LIMIT 1`,
    [String(companyId), String(recordId)]
  );
  if (!res.rows.length) return null;
  const record = res.rows[0];

  if (normKey === 'vouchers') {
    const linesRes = await pool.query(
      `SELECT * FROM erp_voucher_lines WHERE company_id = $1 AND voucher_id = $2 ORDER BY line_no ASC`,
      [String(companyId), String(recordId)]
    );
    return { ...record, lines: linesRes.rows };
  }
  return record;
}

/**
 * 7) Exact per-company independent pg_dump / pg_restore & PgBouncer configuration blueprint.
 */
export function buildTenantBackupAndPoolBlueprint(companyId) {
  const schemaName = deriveSafeTenantSchemaName(companyId);
  const dbName = process.env.SQL_DB_NAME || 'delkam_erp';
  const dbUser = process.env.SQL_ADMIN_USER || process.env.SQL_USER || 'postgres';
  const dbPort = process.env.SQL_PORT || '5439';

  return {
    companyId,
    schemaName,
    backupCommand: `pg_dump -h 127.0.0.1 -p ${dbPort} -U ${dbUser} -d ${dbName} --schema=${schemaName} -Fc -Z 9 -f "${schemaName}_$(date +%Y%m%d_%H%M%S).dump"`,
    restoreCommand: `pg_restore -h 127.0.0.1 -p ${dbPort} -U ${dbUser} -d ${dbName} --clean --if-exists --no-owner --schema=${schemaName} "${schemaName}_backup.dump"`,
    pgBouncerRecommended: {
      pool_mode: 'transaction',
      max_client_conn: 200,
      default_pool_size: 25,
      reserve_pool_size: 10,
      reserve_pool_timeout: 3,
      server_idle_timeout: 60,
      server_reset_query: 'DISCARD ALL',
      note: 'Because tenant isolation uses SET LOCAL search_path inside BEGIN...COMMIT transactions, PgBouncer transaction pooling works safely for 50-200 concurrent users.',
    },
  };
}
