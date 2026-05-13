// =============================================================================
// apps/web/app/api/report/route.ts
//
// POST /api/report
// Body: { companyName, domain, region, userId? }
//
// Flow:
//   1. Validate body
//   2. Check Postgres for an existing fresh report (< 24h) → return it
//   3. Check Redis cache → return if hit
//   4. Enqueue BullMQ job → return { reportId, status: "queued" }
// =============================================================================

import { NextRequest, NextResponse } from "next/server";
import { createClient } from "redis";
import { Pool } from "pg";
import { enqueueReport } from "@/lib/queue";
import {
  CompanyReport,
  ReportStatus,
  DisambiguateRequest,
} from "@companyscore/shared-types";
import { randomUUID } from "crypto";

// ─── Singletons (reused across invocations in the same worker) ────────────────

let redis: ReturnType<typeof createClient> | null = null;
let pg: Pool | null = null;

async function getRedis() {
  if (!redis) {
    redis = createClient({ url: process.env.REDIS_URL ?? "redis://localhost:6379" });
    await redis.connect();
  }
  return redis;
}

function getPg() {
  if (!pg) pg = new Pool({ connectionString: process.env.DATABASE_URL });
  return pg;
}

// ─── Cache helpers ────────────────────────────────────────────────────────────

const CACHE_PREFIX = process.env.REDIS_KEY_PREFIX ?? "cs:";
const REPORT_TTL = Number(process.env.REDIS_REPORT_TTL ?? 86400); // 24 h

async function getCachedReport(key: string): Promise<CompanyReport | null> {
  try {
    const r = await getRedis();
    const raw = await r.get(`${CACHE_PREFIX}report:${key}`);
    return raw ? (JSON.parse(raw) as CompanyReport) : null;
  } catch {
    return null;
  }
}

// ─── Postgres lookup ──────────────────────────────────────────────────────────

async function getRecentDbReport(
  domain: string,
  region: string
): Promise<CompanyReport | null> {
  try {
    const pool = getPg();
    const { rows } = await pool.query<{ data: CompanyReport }>(
      `SELECT data FROM reports
       WHERE company_domain = $1
         AND region        = $2
         AND status        = 'completed'
         AND created_at   > now() - interval '24 hours'
       ORDER BY created_at DESC
       LIMIT 1`,
      [domain.toLowerCase(), region]
    );
    return rows[0]?.data ?? null;
  } catch {
    return null;
  }
}

// ─── Idempotency key ─────────────────────────────────────────────────────────

function makeIdempotencyKey(domain: string, region: string) {
  return `${domain.toLowerCase()}:${region}`;
}

// =============================================================================
// POST — enqueue / return cached
// =============================================================================

export async function POST(req: NextRequest) {
  let body: DisambiguateRequest;

  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const { companyName, domain, websiteUrl, region = "GLOBAL", userId } = body;

  // ── Validate ───────────────────────────────────────────────────────────────
  if (!companyName || typeof companyName !== "string" || companyName.trim().length < 1) {
    return NextResponse.json({ error: "companyName is required." }, { status: 400 });
  }
  if (!["IN", "UK", "US", "GLOBAL"].includes(region)) {
    return NextResponse.json({ error: "Invalid region." }, { status: 400 });
  }

  const cleanDomain = typeof domain === "string"
    ? domain.toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/.*$/, "").trim()
    : "";
  const cleanName   = companyName.trim().slice(0, 120);
  const idKey       = makeIdempotencyKey(cleanDomain || cleanName.toLowerCase(), region);

  // ── 1. Check Postgres (freshest source of truth) ──────────────────────────
  const dbReport = cleanDomain ? await getRecentDbReport(cleanDomain, region) : null;
  if (dbReport) {
    return NextResponse.json(
      { reportId: dbReport.id, status: ReportStatus.COMPLETED, report: dbReport, cached: true },
      { headers: { "X-Cache": "HIT:db" } }
    );
  }

  // ── 2. Check Redis ─────────────────────────────────────────────────────────
  const redisReport = await getCachedReport(idKey);
  if (redisReport) {
    return NextResponse.json(
      { reportId: redisReport.id, status: ReportStatus.COMPLETED, report: redisReport, cached: true },
      { headers: { "X-Cache": "HIT:redis" } }
    );
  }

  // ── 3. Check if job already in queue (dedup) ───────────────────────────────
  try {
    const r = await getRedis();
    const existingJobId = await r.get(`${CACHE_PREFIX}job:${idKey}`);
    if (existingJobId) {
      return NextResponse.json(
        { reportId: existingJobId, status: ReportStatus.PROCESSING, cached: false },
        { headers: { "X-Cache": "MISS", "X-Job": "existing" } }
      );
    }
  } catch {
    // Redis unavailable — proceed to enqueue
  }

  // ── 4. Enqueue new job ─────────────────────────────────────────────────────
  const reportId = randomUUID();

  try {
    await enqueueReport({
      reportId,
      companyName: cleanName,
      domain: cleanDomain || undefined,
      region: region as DisambiguateRequest["region"],
      userId,
      websiteUrl,
    });

    // Cache the job ID for dedup
    const r = await getRedis();
    await r.setEx(`${CACHE_PREFIX}job:${idKey}`, 300, reportId); // 5 min TTL

    return NextResponse.json(
      { reportId, status: ReportStatus.QUEUED, cached: false },
      {
        status: 202,
        headers: {
          "X-Cache": "MISS",
          "X-Job": "new",
          "X-Report-Id": reportId,
        },
      }
    );
  } catch (err) {
    console.error("[POST /api/report] Enqueue failed:", err);
    return NextResponse.json(
      { error: "Failed to start analysis. Please try again." },
      { status: 500 }
    );
  }
}
