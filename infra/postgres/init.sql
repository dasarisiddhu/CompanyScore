-- CompanyScore local database schema.

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS users (
    id                  TEXT PRIMARY KEY,
    email               TEXT UNIQUE,
    tier                TEXT NOT NULL DEFAULT 'free',
    daily_search_count  INTEGER NOT NULL DEFAULT 0,
    daily_limit_reset   DATE NOT NULL DEFAULT CURRENT_DATE,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS reports (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_name        TEXT NOT NULL,
    company_domain      TEXT NOT NULL DEFAULT '',
    region              TEXT NOT NULL DEFAULT 'GLOBAL',
    status              TEXT NOT NULL DEFAULT 'queued',
    user_id             TEXT REFERENCES users(id) ON DELETE SET NULL,
    progress            INTEGER NOT NULL DEFAULT 0,
    final_score         NUMERIC(3,1),
    data                JSONB NOT NULL DEFAULT '{}'::jsonb,
    error_msg           TEXT,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at          TIMESTAMPTZ NOT NULL DEFAULT NOW() + INTERVAL '24 hours'
);

CREATE INDEX IF NOT EXISTS idx_reports_company_name ON reports (company_name);
CREATE INDEX IF NOT EXISTS idx_reports_company_domain ON reports (company_domain);
CREATE INDEX IF NOT EXISTS idx_reports_region ON reports (region);
CREATE INDEX IF NOT EXISTS idx_reports_status ON reports (status);
CREATE INDEX IF NOT EXISTS idx_reports_expires_at ON reports (expires_at);
CREATE INDEX IF NOT EXISTS idx_reports_fresh_company
    ON reports (company_domain, region, created_at DESC)
    WHERE status = 'completed';

CREATE TABLE IF NOT EXISTS search_history (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id     TEXT REFERENCES users(id) ON DELETE CASCADE,
    query       TEXT NOT NULL,
    report_id   UUID REFERENCES reports(id) ON DELETE SET NULL,
    ip_hash     TEXT,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_search_history_user ON search_history (user_id);
CREATE INDEX IF NOT EXISTS idx_search_history_report ON search_history (report_id);

CREATE TABLE IF NOT EXISTS search_logs (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    query        TEXT NOT NULL,
    ip_hash      TEXT,
    result_count INTEGER NOT NULL DEFAULT 0,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_search_logs_created_at ON search_logs (created_at DESC);
