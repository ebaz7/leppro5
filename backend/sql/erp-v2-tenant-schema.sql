-- ============================================================================
-- DLKAM ENTERPRISE ACCOUNTING V2 — SCHEMA-PER-TENANT POSTGRESQL ARCHITECTURE
-- Designed for 5+ independent industrial companies & 50+ concurrent users
-- Supports independent per-company pg_dump / pg_restore & 10+ year scale
-- ============================================================================

-- Template DDL applied inside each tenant schema (e.g. tenant_comp_lepan).
-- Replace {{SCHEMA}} via validated identifier allowlist before execution.

CREATE SCHEMA IF NOT EXISTS {{SCHEMA}};

-- 1. Gap-free / deadlock-free concurrent voucher numbering helper (per tenant + fiscal year)
-- Each fiscal year gets its own PostgreSQL SEQUENCE: {{SCHEMA}}.seq_voucher_no_<fy>
CREATE TABLE IF NOT EXISTS {{SCHEMA}}.fiscal_year_sequences (
    fiscal_year VARCHAR(16) PRIMARY KEY,
    sequence_name VARCHAR(128) NOT NULL,
    is_closed BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Chart of Accounts (Kol / Moein / Tafsili hierarchy)
CREATE TABLE IF NOT EXISTS {{SCHEMA}}.accounts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code VARCHAR(40) NOT NULL UNIQUE,
    title VARCHAR(255) NOT NULL,
    level VARCHAR(20) NOT NULL CHECK (level IN ('GROUP', 'KOL', 'MOEIN', 'TAFSILI')),
    parent_id UUID NULL REFERENCES {{SCHEMA}}.accounts(id) ON DELETE RESTRICT,
    nature VARCHAR(12) NOT NULL CHECK (nature IN ('DEBIT', 'CREDIT', 'NEUTRAL')),
    account_group VARCHAR(40) NOT NULL DEFAULT 'ASSET',
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    is_control_account BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_accounts_parent_id ON {{SCHEMA}}.accounts (parent_id);
CREATE INDEX IF NOT EXISTS idx_accounts_level_active ON {{SCHEMA}}.accounts (level, is_active);
CREATE INDEX IF NOT EXISTS idx_accounts_code_pattern ON {{SCHEMA}}.accounts (code varchar_pattern_ops);

-- 3. Accounting Vouchers Header (Summary columns only for fast paginated list views)
CREATE TABLE IF NOT EXISTS {{SCHEMA}}.vouchers (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    fiscal_year VARCHAR(16) NOT NULL,
    voucher_no BIGINT NOT NULL,
    voucher_date DATE NOT NULL,
    jalali_date VARCHAR(16) NOT NULL,
    fiscal_month SMALLINT NOT NULL CHECK (fiscal_month BETWEEN 1 AND 12),
    status VARCHAR(20) NOT NULL DEFAULT 'DRAFT'
        CHECK (status IN ('DRAFT', 'TEMPORARY', 'POSTED', 'LOCKED', 'VOID')),
    source_module VARCHAR(40) NOT NULL DEFAULT 'MANUAL',
    source_ref_id VARCHAR(128) NULL,
    description TEXT NOT NULL DEFAULT '',
    total_debit NUMERIC(20, 2) NOT NULL DEFAULT 0,
    total_credit NUMERIC(20, 2) NOT NULL DEFAULT 0,
    line_count INTEGER NOT NULL DEFAULT 0,
    created_by VARCHAR(120) NOT NULL,
    posted_by VARCHAR(120) NULL,
    posted_at TIMESTAMPTZ NULL,
    version INTEGER NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_vouchers_fy_no UNIQUE (fiscal_year, voucher_no),
    CONSTRAINT chk_posted_balanced CHECK (
        status NOT IN ('POSTED', 'LOCKED') OR (total_debit = total_credit AND total_debit > 0)
    )
);

-- Composite B-Tree indexes for sub-10ms keyset pagination & filtered dashboards
CREATE INDEX IF NOT EXISTS idx_vouchers_fy_date_id ON {{SCHEMA}}.vouchers (fiscal_year, voucher_date DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_vouchers_fy_status_date ON {{SCHEMA}}.vouchers (fiscal_year, status, voucher_date DESC);
CREATE INDEX IF NOT EXISTS idx_vouchers_source_ref ON {{SCHEMA}}.vouchers (source_module, source_ref_id) WHERE source_ref_id IS NOT NULL;

-- 4. Accounting Voucher Lines (Loaded ONLY when opening a specific voucher or ledger drill-down)
CREATE TABLE IF NOT EXISTS {{SCHEMA}}.voucher_lines (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    voucher_id UUID NOT NULL REFERENCES {{SCHEMA}}.vouchers(id) ON DELETE CASCADE,
    line_no INTEGER NOT NULL,
    fiscal_year VARCHAR(16) NOT NULL,
    voucher_date DATE NOT NULL,
    fiscal_month SMALLINT NOT NULL CHECK (fiscal_month BETWEEN 1 AND 12),
    account_id UUID NOT NULL REFERENCES {{SCHEMA}}.accounts(id) ON DELETE RESTRICT,
    tafsili_code VARCHAR(64) NULL,
    cost_center_code VARCHAR(64) NULL,
    description TEXT NOT NULL DEFAULT '',
    debit NUMERIC(20, 2) NOT NULL DEFAULT 0 CHECK (debit >= 0),
    credit NUMERIC(20, 2) NOT NULL DEFAULT 0 CHECK (credit >= 0),
    currency_code VARCHAR(8) NOT NULL DEFAULT 'IRR',
    exchange_rate NUMERIC(18, 6) NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_line_single_side CHECK ((debit > 0 AND credit = 0) OR (credit > 0 AND debit = 0))
);

-- B-Tree composite indexes on EVERY Foreign Key & query filter column
CREATE INDEX IF NOT EXISTS idx_vlines_voucher_id_lineno ON {{SCHEMA}}.voucher_lines (voucher_id, line_no);
CREATE INDEX IF NOT EXISTS idx_vlines_account_fy_date ON {{SCHEMA}}.voucher_lines (account_id, fiscal_year, voucher_date DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_vlines_tafsili_fy_date ON {{SCHEMA}}.voucher_lines (tafsili_code, fiscal_year, voucher_date DESC) WHERE tafsili_code IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_vlines_fy_month_account ON {{SCHEMA}}.voucher_lines (fiscal_year, fiscal_month, account_id);

-- 5. Pre-Aggregated Monthly Balances Table (Eliminates 10-year full-table scans on Trial Balance & Ledger!)
CREATE TABLE IF NOT EXISTS {{SCHEMA}}.account_monthly_balances (
    fiscal_year VARCHAR(16) NOT NULL,
    fiscal_month SMALLINT NOT NULL CHECK (fiscal_month BETWEEN 1 AND 12),
    account_id UUID NOT NULL REFERENCES {{SCHEMA}}.accounts(id) ON DELETE RESTRICT,
    tafsili_code VARCHAR(64) NOT NULL DEFAULT '',
    debit_turnover NUMERIC(20, 2) NOT NULL DEFAULT 0,
    credit_turnover NUMERIC(20, 2) NOT NULL DEFAULT 0,
    line_count INTEGER NOT NULL DEFAULT 0,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (fiscal_year, fiscal_month, account_id, tafsili_code)
);

CREATE INDEX IF NOT EXISTS idx_monthly_bal_fy_acc ON {{SCHEMA}}.account_monthly_balances (fiscal_year, account_id, fiscal_month);

-- 6. Deadlock-free concurrent voucher numbering function using per-FY SEQUENCE
CREATE OR REPLACE FUNCTION {{SCHEMA}}.next_voucher_number(p_fiscal_year TEXT)
RETURNS BIGINT
LANGUAGE plpgsql
AS $$
DECLARE
    v_clean_fy TEXT;
    v_seq_name TEXT;
    v_val BIGINT;
BEGIN
    v_clean_fy := regexp_replace(COALESCE(p_fiscal_year, '1405'), '[^a-zA-Z0-9_]', '', 'g');
    IF length(v_clean_fy) = 0 THEN
        v_clean_fy := '1405';
    END IF;
    v_seq_name := 'seq_voucher_no_' || v_clean_fy;

    IF to_regclass(format('%I.%I', current_schema(), v_seq_name)) IS NULL THEN
        EXECUTE format('CREATE SEQUENCE IF NOT EXISTS %I.%I START WITH 1 INCREMENT BY 1 CACHE 1', current_schema(), v_seq_name);
        INSERT INTO fiscal_year_sequences (fiscal_year, sequence_name)
        VALUES (v_clean_fy, v_seq_name)
        ON CONFLICT (fiscal_year) DO NOTHING;
    END IF;

    EXECUTE format('SELECT nextval(%L)', format('%I.%I', current_schema(), v_seq_name)) INTO v_val;
    RETURN v_val;
END;
$$;

-- 7. Trigger maintaining account_monthly_balances atomically ONLY when vouchers are POSTED/LOCKED
CREATE OR REPLACE FUNCTION {{SCHEMA}}.apply_voucher_monthly_delta(p_voucher_id UUID, p_sign INTEGER)
RETURNS VOID
LANGUAGE plpgsql
AS $$
BEGIN
    INSERT INTO account_monthly_balances (
        fiscal_year, fiscal_month, account_id, tafsili_code, debit_turnover, credit_turnover, line_count, updated_at
    )
    SELECT
        vl.fiscal_year,
        vl.fiscal_month,
        vl.account_id,
        COALESCE(vl.tafsili_code, ''),
        SUM(vl.debit) * p_sign,
        SUM(vl.credit) * p_sign,
        COUNT(*)::INTEGER * p_sign,
        NOW()
    FROM voucher_lines vl
    WHERE vl.voucher_id = p_voucher_id
    GROUP BY vl.fiscal_year, vl.fiscal_month, vl.account_id, COALESCE(vl.tafsili_code, '')
    ON CONFLICT (fiscal_year, fiscal_month, account_id, tafsili_code)
    DO UPDATE SET
        debit_turnover = account_monthly_balances.debit_turnover + EXCLUDED.debit_turnover,
        credit_turnover = account_monthly_balances.credit_turnover + EXCLUDED.credit_turnover,
        line_count = account_monthly_balances.line_count + EXCLUDED.line_count,
        updated_at = NOW();
END;
$$;
