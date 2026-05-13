import { Pool } from "pg";
import type { CompanyIdentity, CompanyReport } from "@companyscore/shared-types";
import { ReportStatus } from "@companyscore/shared-types";

let pool: Pool | null = null;

function getPool(): Pool {
  if (!pool) {
    pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      max: Number(process.env.PG_POOL_MAX ?? 10),
      idleTimeoutMillis: Number(process.env.PG_IDLE_MS ?? 30000),
      connectionTimeoutMillis: Number(process.env.PG_CONN_TIMEOUT_MS ?? 5000),
    });

    pool.on("error", (err) => {
      console.error("[db] Unexpected pool error:", err);
    });
  }

  return pool;
}

export async function closePool(): Promise<void> {
  if (pool) {
    await pool.end();
    pool = null;
  }
}

interface ReportRow {
  data: CompanyReport;
}

export async function createReport(params: {
  id: string;
  companyName: string;
  companyDomain?: string | null;
  region: string;
  userId?: string;
}): Promise<void> {
  const companyDomain = params.companyDomain ?? "";
  const now = new Date().toISOString();
  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

  const skeleton: Partial<CompanyReport> = {
    id: params.id,
    status: ReportStatus.QUEUED,
    company: {
      name: params.companyName,
      domain: companyDomain,
      region: params.region as CompanyIdentity["region"],
    },
    finalScore: null,
    createdAt: now,
    updatedAt: now,
    expiresAt,
  };

  try {
    await getPool().query(
      `INSERT INTO reports
         (id, company_name, company_domain, region, status, user_id, progress, data, created_at, updated_at, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, 0, $7, now(), now(), $8)
       ON CONFLICT (id) DO NOTHING`,
      [
        params.id,
        params.companyName,
        companyDomain,
        params.region,
        ReportStatus.QUEUED,
        params.userId ?? null,
        JSON.stringify(skeleton),
        expiresAt,
      ]
    );
  } catch (err) {
    console.error("[db] createReport error:", err);
  }
}

export async function updateReportStatus(
  id: string,
  status: ReportStatus,
  progressOrPatch?: number | { progress?: number; company?: CompanyIdentity }
): Promise<void> {
  const progress =
    typeof progressOrPatch === "number" ? progressOrPatch : progressOrPatch?.progress ?? null;
  const patch =
    typeof progressOrPatch === "object" && progressOrPatch.company
      ? JSON.stringify({
          company: progressOrPatch.company,
          updatedAt: new Date().toISOString(),
        })
      : null;

  try {
    await getPool().query(
      `UPDATE reports
       SET status = $2,
           progress = COALESCE($3, progress),
           data = CASE
             WHEN $4::jsonb IS NULL THEN data
             ELSE data || $4::jsonb
           END,
           updated_at = now()
       WHERE id = $1`,
      [id, status, progress, patch]
    );
  } catch (err) {
    console.error("[db] updateReportStatus error:", err);
  }
}

export async function saveReport(report: CompanyReport): Promise<void> {
  try {
    await getPool().query(
      `INSERT INTO reports
         (id, company_name, company_domain, region, status, progress, final_score, data, created_at, updated_at, expires_at)
       VALUES ($1, $2, $3, $4, $5, 100, $6, $7, now(), now(), $8)
       ON CONFLICT (id) DO UPDATE
       SET company_name = EXCLUDED.company_name,
           company_domain = EXCLUDED.company_domain,
           region = EXCLUDED.region,
           status = EXCLUDED.status,
           progress = 100,
           final_score = EXCLUDED.final_score,
           data = EXCLUDED.data,
           updated_at = now(),
           expires_at = EXCLUDED.expires_at`,
      [
        report.id,
        report.company.name,
        report.company.domain ?? "",
        report.company.region,
        ReportStatus.COMPLETED,
        report.finalScore ?? null,
        JSON.stringify(report),
        report.expiresAt,
      ]
    );
  } catch (err) {
    console.error("[db] saveReport error:", err);
  }
}

export async function getReportById(id: string): Promise<CompanyReport | null> {
  try {
    const { rows } = await getPool().query<ReportRow>(
      "SELECT data FROM reports WHERE id = $1 LIMIT 1",
      [id]
    );
    return rows[0]?.data ?? null;
  } catch (err) {
    console.error("[db] getReportById error:", err);
    return null;
  }
}

export async function getRecentReport(
  domain: string,
  region: string,
  maxAgeHours = 24
): Promise<CompanyReport | null> {
  try {
    const { rows } = await getPool().query<ReportRow>(
      `SELECT data FROM reports
       WHERE company_domain = $1
         AND region = $2
         AND status = $3
         AND created_at > now() - ($4 || ' hours')::interval
       ORDER BY created_at DESC
       LIMIT 1`,
      [domain.toLowerCase(), region, ReportStatus.COMPLETED, String(maxAgeHours)]
    );
    return rows[0]?.data ?? null;
  } catch (err) {
    console.error("[db] getRecentReport error:", err);
    return null;
  }
}

export async function markReportFailed(id: string, reason: string): Promise<void> {
  try {
    await getPool().query(
      `UPDATE reports
       SET status = $2,
           error_msg = $3,
           updated_at = now()
       WHERE id = $1`,
      [id, ReportStatus.FAILED, reason.slice(0, 500)]
    );
  } catch (err) {
    console.error("[db] markReportFailed error:", err);
  }
}

export interface ListReportsOptions {
  limit?: number;
  offset?: number;
  userId?: string;
  status?: ReportStatus;
}

export async function listReports(opts: ListReportsOptions = {}): Promise<CompanyReport[]> {
  const { limit = 20, offset = 0, userId, status } = opts;
  const conditions: string[] = [];
  const values: unknown[] = [];

  if (userId) {
    values.push(userId);
    conditions.push(`user_id = $${values.length}`);
  }
  if (status) {
    values.push(status);
    conditions.push(`status = $${values.length}`);
  }

  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  values.push(limit, offset);

  try {
    const { rows } = await getPool().query<ReportRow>(
      `SELECT data FROM reports
       ${where}
       ORDER BY created_at DESC
       LIMIT $${values.length - 1} OFFSET $${values.length}`,
      values
    );
    return rows.map((r) => r.data);
  } catch (err) {
    console.error("[db] listReports error:", err);
    return [];
  }
}

export async function logSearchHistory(params: {
  userId?: string;
  query: string;
  reportId?: string;
  ipHash?: string;
}): Promise<void> {
  try {
    await getPool().query(
      `INSERT INTO search_history (user_id, query, report_id, ip_hash, created_at)
       VALUES ($1, $2, $3, $4, now())`,
      [
        params.userId ?? null,
        params.query.slice(0, 120),
        params.reportId ?? null,
        params.ipHash ?? null,
      ]
    );
  } catch {
    // Search history should never block report generation.
  }
}
